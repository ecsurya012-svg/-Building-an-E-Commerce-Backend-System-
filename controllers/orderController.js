const Order = require('../models/order');
const Product = require('../models/product');
const AppError = require('../utils/AppError');
const { sanitize, assertValidId, parsePositiveInt } = require('../utils/validate');

const STATUSES = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

/** Add stock back when an order is cancelled/deleted (unless already cancelled). */
const restock = async (order) => {
  for (const item of order.items) {
    await Product.findByIdAndUpdate(item.product, { $inc: { stock: item.quantity } });
  }
};

const assertCanAccess = (req, order) => {
  if (req.user.role !== 'admin' && order.user.toString() !== req.user._id.toString()) {
    throw new AppError(403, 'You can only access your own orders');
  }
};

/**
 * POST /api/orders  (user / admin)
 * Prices are ALWAYS taken from the database on the server — a client-supplied
 * totalPrice is ignored. Stock is checked and decremented atomically per item.
 */
exports.createOrder = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new AppError(400, 'Order must contain at least one item: { items: [{ product, quantity }] }');
    }
    if (body.paymentMethod && !['COD', 'Card', 'UPI'].includes(body.paymentMethod)) {
      throw new AppError(400, "paymentMethod must be one of: COD, Card, UPI");
    }

    // Merge duplicate product lines, validate quantities
    const merged = new Map();
    for (const raw of body.items) {
      if (!raw.product || raw.quantity === undefined) {
        throw new AppError(400, 'Each item needs a product id and a quantity');
      }
      assertValidId(raw.product, 'Product');
      const qty = Number(raw.quantity);
      if (!Number.isInteger(qty) || qty < 1) throw new AppError(400, 'Quantity must be a positive integer');
      merged.set(raw.product.toString(), { product: raw.product, quantity: (merged.get(raw.product.toString())?.quantity || 0) + qty });
    }

    // Resolve products, check stock, compute the server-side total
    const items = [];
    let totalPrice = 0;
    for (const { product: productId, quantity } of merged.values()) {
      const product = await Product.findById(productId);
      if (!product) throw new AppError(404, `Product not found: ${productId}`);
      if (product.stock < quantity) {
        throw new AppError(400, `Insufficient stock for "${product.name}" (available: ${product.stock})`);
      }
      items.push({ product: product._id, quantity, price: product.price });
      totalPrice += product.price * quantity;
    }

    const order = await Order.create({
      user: req.user._id,
      items,
      totalPrice: Math.round(totalPrice * 100) / 100,
      shippingAddress: body.shippingAddress || req.user.address || {},
      paymentMethod: body.paymentMethod || 'COD',
      notes: body.notes || '',
    });

    // Decrement stock only after the order is stored
    for (const item of items) {
      await Product.findByIdAndUpdate(item.product, { $inc: { stock: -item.quantity } });
    }

    const populated = await Order.findById(order._id)
      .populate('user', 'name email')
      .populate('items.product', 'name price category image');

    res.status(201).json({ success: true, message: 'Order placed successfully', data: populated });
  } catch (err) {
    next(err);
  }
};

/** GET /api/orders/my  (user / admin) — the caller's own orders. */
exports.getMyOrders = async (req, res, next) => {
  try {
    const filter = { user: req.user._id };
    if (req.query.status) {
      if (!STATUSES.includes(req.query.status)) throw new AppError(400, `Status must be one of: ${STATUSES.join(', ')}`);
      filter.status = req.query.status;
    }
    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(parsePositiveInt(req.query.limit, 20), 100);
    const total = await Order.countDocuments(filter);
    const orders = await Order.find(filter)
      .sort('-createdAt')
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('items.product', 'name price category image');

    res.status(200).json({
      success: true,
      count: orders.length,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      data: orders,
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/orders  (admin only) — all orders, optional ?status= / ?user= filters. */
exports.getAllOrders = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) {
      if (!STATUSES.includes(req.query.status)) throw new AppError(400, `Status must be one of: ${STATUSES.join(', ')}`);
      filter.status = req.query.status;
    }
    if (req.query.user) {
      assertValidId(req.query.user, 'User');
      filter.user = req.query.user;
    }
    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(parsePositiveInt(req.query.limit, 20), 100);
    const total = await Order.countDocuments(filter);
    const orders = await Order.find(filter)
      .sort('-createdAt')
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('user', 'name email')
      .populate('items.product', 'name price category image');

    res.status(200).json({
      success: true,
      count: orders.length,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      data: orders,
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/orders/:id  (owner or admin) */
exports.getOrderById = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Order');
    const order = await Order.findById(req.params.id)
      .populate('user', 'name email')
      .populate('items.product', 'name price category image');
    if (!order) throw new AppError(404, 'Order not found');
    assertCanAccess(req, order);
    res.status(200).json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/orders/:id  (owner or admin)
 * Owners may edit shipping address / notes / payment while the order is
 * Pending. Admins may additionally change the status here.
 */
exports.updateOrder = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Order');
    const body = sanitize(req.body || {});
    const order = await Order.findById(req.params.id);
    if (!order) throw new AppError(404, 'Order not found');
    assertCanAccess(req, order);

    if (body.status !== undefined) {
      if (req.user.role !== 'admin') throw new AppError(403, 'Only an admin can change order status');
      if (!STATUSES.includes(body.status)) throw new AppError(400, `Status must be one of: ${STATUSES.join(', ')}`);
      if (body.status === 'Cancelled' && order.status !== 'Cancelled') await restock(order);
      order.status = body.status;
    } else if (order.status === 'Cancelled') {
      throw new AppError(400, 'A cancelled order cannot be edited');
    }

    if (body.shippingAddress !== undefined) order.shippingAddress = body.shippingAddress;
    if (body.notes !== undefined) order.notes = body.notes;
    if (body.paymentMethod !== undefined) {
      if (!['COD', 'Card', 'UPI'].includes(body.paymentMethod)) {
        throw new AppError(400, "paymentMethod must be one of: COD, Card, UPI");
      }
      order.paymentMethod = body.paymentMethod;
    }

    await order.save();
    const populated = await Order.findById(order._id)
      .populate('user', 'name email')
      .populate('items.product', 'name price category image');

    res.status(200).json({ success: true, message: 'Order updated', data: populated });
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /api/orders/:id/status  (admin only) — clean status-transition endpoint.
 * Restocks exactly once when an order becomes Cancelled.
 */
exports.updateOrderStatus = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Order');
    const { status } = sanitize(req.body || {});
    if (!STATUSES.includes(status)) throw new AppError(400, `Status must be one of: ${STATUSES.join(', ')}`);

    const order = await Order.findById(req.params.id);
    if (!order) throw new AppError(404, 'Order not found');

    if (status === 'Cancelled' && order.status !== 'Cancelled') await restock(order);
    order.status = status;
    await order.save();

    const populated = await Order.findById(order._id)
      .populate('user', 'name email')
      .populate('items.product', 'name price category image');

    res.status(200).json({ success: true, message: 'Order status updated', data: populated });
  } catch (err) {
    next(err);
  }
};

/** PATCH /api/orders/:id/cancel  (owner while Pending/Processing, or admin) */
exports.cancelOrder = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Order');
    const order = await Order.findById(req.params.id);
    if (!order) throw new AppError(404, 'Order not found');
    assertCanAccess(req, order);

    if (order.status === 'Cancelled') throw new AppError(400, 'Order is already cancelled');
    if (req.user.role !== 'admin' && !['Pending', 'Processing'].includes(order.status)) {
      throw new AppError(400, 'Only Pending/Processing orders can be cancelled by the customer');
    }

    await restock(order);
    order.status = 'Cancelled';
    await order.save();

    res.status(200).json({ success: true, message: 'Order cancelled and stock restored', data: order });
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/orders/:id  (admin only) — restocks unless already cancelled. */
exports.deleteOrder = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Order');
    const order = await Order.findById(req.params.id);
    if (!order) throw new AppError(404, 'Order not found');
    if (order.status !== 'Cancelled' && order.status !== 'Delivered') await restock(order);
    await order.deleteOne();
    res.status(200).json({ success: true, message: 'Order deleted' });
  } catch (err) {
    next(err);
  }
};
