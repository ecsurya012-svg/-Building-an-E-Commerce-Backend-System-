const Product = require('../models/product');
const Order = require('../models/order');
const User = require('../models/user');
const AppError = require('../utils/AppError');
const { parsePositiveInt, assertValidId } = require('../utils/validate');
const { getRecommendations } = require('../services/recommendationService');

/**
 * GET /api/analytics/recommendations   (optional auth — guests get popular picks)
 * GET /api/analytics/recommendations?productId=<id>&limit=<n>
 * Personalised when a token is sent; falls back to the RapidMiner scoring
 * service when RAPIDMINER_API_URL is configured (see recommendationService).
 */
exports.getRecommendations = async (req, res, next) => {
  try {
    const userId = req.user ? req.user._id : null;
    const results = await getRecommendations(userId, {
      limit: req.query.limit || 5,
      productId: req.query.productId || null,
    });
    res.status(200).json({
      success: true,
      engine: results[0]?.engine || 'local-rapidminer-style',
      personalized: Boolean(userId || req.query.productId),
      count: results.length,
      data: results.map((r) => ({
        product: r.product,
        score: r.score,
        reasons: r.reasons,
        engine: r.engine,
      })),
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/analytics/recommendations/:productId — "customers also viewed" for one product. */
exports.getRecommendationsForProduct = async (req, res, next) => {
  try {
    assertValidId(req.params.productId, 'Product');
    const results = await getRecommendations(req.user ? req.user._id : null, {
      limit: req.query.limit || 5,
      productId: req.params.productId,
    });
    res.status(200).json({
      success: true,
      engine: results[0]?.engine || 'local-rapidminer-style',
      basedOn: req.params.productId,
      count: results.length,
      data: results.map((r) => ({ product: r.product, score: r.score, reasons: r.reasons, engine: r.engine })),
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/analytics/popular — best sellers by units sold, then rating. */
exports.getPopular = async (req, res, next) => {
  try {
    const limit = Math.min(parsePositiveInt(req.query.limit, 5), 20);
    const orders = await Order.find({ status: { $ne: 'Cancelled' } }).lean();
    const units = new Map();
    for (const o of orders) for (const i of o.items) units.set(i.product.toString(), (units.get(i.product.toString()) || 0) + i.quantity);

    const products = await Product.find().lean();
    const ranked = products
      .map((p) => ({ product: p, unitsSold: units.get(p._id.toString()) || 0 }))
      .sort((a, b) => b.unitsSold - a.unitsSold || b.product.rating - a.product.rating)
      .slice(0, limit);

    res.status(200).json({ success: true, count: ranked.length, data: ranked });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/analytics/insights  (admin) — store-level predictive/business summary.
 * Revenue excludes cancelled orders; includes sales by category built from
 * order history — the same aggregates a RapidMiner process would chart.
 */
exports.getInsights = async (req, res, next) => {
  try {
    const [products, orders, userCount] = await Promise.all([
      Product.find().lean(),
      Order.find().lean(),
      User.countDocuments(),
    ]);

    const byId = new Map(products.map((p) => [p._id.toString(), p]));
    let revenue = 0;
    const ordersByStatus = {};
    const salesByCategory = {};
    const unitsSold = new Map();

    for (const order of orders) {
      ordersByStatus[order.status] = (ordersByStatus[order.status] || 0) + 1;
      if (order.status === 'Cancelled') continue;
      revenue += order.totalPrice;
      for (const item of order.items) {
        const p = byId.get(item.product.toString());
        const cat = p ? p.category : 'Unknown';
        salesByCategory[cat] = (salesByCategory[cat] || 0) + item.price * item.quantity;
        unitsSold.set(item.product.toString(), (unitsSold.get(item.product.toString()) || 0) + item.quantity);
      }
    }

    const topProducts = [...unitsSold.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, units]) => ({ product: byId.get(id) || id, unitsSold: units }));

    res.status(200).json({
      success: true,
      data: {
        totalRevenue: Math.round(revenue * 100) / 100,
        totalOrders: orders.length,
        totalUsers: userCount,
        totalProducts: products.length,
        outOfStockProducts: products.filter((p) => p.stock === 0).length,
        ordersByStatus,
        salesByCategory,
        topProducts,
      },
    });
  } catch (err) {
    next(err);
  }
};

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * GET /api/analytics/dataset.csv  (admin)
 * Exports the interaction dataset (one row per order line) in the exact shape
 * used to train the recommendation model in RapidMiner Studio:
 *   userId, productId, productName, category, price, rating, quantity, orderStatus, createdAt
 * Import it in RapidMiner (see README "Predictive Analytics" section), build a
 * collaborative-filtering / kNN recommendation process, deploy it as a scoring
 * service and set RAPIDMINER_API_URL — the API then calls that model directly.
 */
exports.exportDataset = async (req, res, next) => {
  try {
    const [products, orders] = await Promise.all([
      Product.find().lean(),
      Order.find().sort('createdAt').lean(),
    ]);
    const byId = new Map(products.map((p) => [p._id.toString(), p]));

    const header = 'userId,productId,productName,category,price,rating,quantity,orderStatus,createdAt';
    const rows = [];
    for (const order of orders) {
      for (const item of order.items) {
        const p = byId.get(item.product.toString());
        rows.push([
          order.user.toString(),
          item.product.toString(),
          p ? p.name : '',
          p ? p.category : '',
          item.price,
          p ? p.rating : 0,
          item.quantity,
          order.status,
          new Date(order.createdAt).toISOString(),
        ].map(csvCell).join(','));
      }
    }

    res
      .status(200)
      .set('Content-Type', 'text/csv')
      .set('Content-Disposition', 'attachment; filename="ecommerce-interactions.csv"')
      .send([header, ...rows].join('\n'));
  } catch (err) {
    next(err);
  }
};
