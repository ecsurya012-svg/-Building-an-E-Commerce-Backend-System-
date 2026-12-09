const Product = require('../models/product');
const AppError = require('../utils/AppError');
const {
  requireFields,
  sanitize,
  assertValidId,
  escapeRegExp,
  parsePositiveInt,
} = require('../utils/validate');

const SORTS = {
  price: 'price',
  price_asc: 'price',
  '-price': '-price',
  price_desc: '-price',
  rating: '-rating',
  '-rating': '-rating',
  rating_asc: 'rating',
  name: 'name',
  '-name': '-name',
  newest: '-createdAt',
  '-createdAt': '-createdAt',
  createdAt: 'createdAt',
};

const validateProductBody = (body, { partial = false } = {}) => {
  if (!partial) requireFields(body, ['name', 'description', 'price', 'category']);
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0) throw new AppError(400, 'Price must be a number >= 0');
  }
  if (body.stock !== undefined) {
    const stock = Number(body.stock);
    if (!Number.isFinite(stock) || stock < 0 || !Number.isInteger(stock)) {
      throw new AppError(400, 'Stock must be a non-negative integer');
    }
  }
  if (body.rating !== undefined) {
    const rating = Number(body.rating);
    if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
      throw new AppError(400, 'Rating must be between 0 and 5');
    }
  }
  if (body.tags !== undefined && !Array.isArray(body.tags)) {
    throw new AppError(400, 'Tags must be an array of strings');
  }
};

/**
 * GET /api/products  (public — guests included)
 * Filtering, searching, sorting & pagination:
 *   ?search=<name/description>  ?category=<category>
 *   ?minPrice=<n>&maxPrice=<n>  ?minRating=<0-5>
 *   ?sort=price_asc|price_desc|rating|name|newest
 *   ?page=<n>&limit=<n>
 */
exports.getProducts = async (req, res, next) => {
  try {
    const filter = {};

    if (req.query.search) {
      const rx = new RegExp(escapeRegExp(req.query.search), 'i');
      filter.$or = [{ name: rx }, { description: rx }, { category: rx }, { tags: rx }];
    }
    if (req.query.category) {
      filter.category = new RegExp(`^${escapeRegExp(req.query.category)}$`, 'i');
    }
    if (req.query.minPrice !== undefined || req.query.maxPrice !== undefined) {
      filter.price = {};
      if (req.query.minPrice !== undefined) {
        const min = Number(req.query.minPrice);
        if (!Number.isFinite(min) || min < 0) throw new AppError(400, 'minPrice must be a number >= 0');
        filter.price.$gte = min;
      }
      if (req.query.maxPrice !== undefined) {
        const max = Number(req.query.maxPrice);
        if (!Number.isFinite(max) || max < 0) throw new AppError(400, 'maxPrice must be a number >= 0');
        filter.price.$lte = max;
      }
      if (filter.price.$gte !== undefined && filter.price.$lte !== undefined && filter.price.$gte > filter.price.$lte) {
        throw new AppError(400, 'minPrice cannot be greater than maxPrice');
      }
    }
    if (req.query.minRating !== undefined) {
      const rating = Number(req.query.minRating);
      if (!Number.isFinite(rating) || rating < 0 || rating > 5) {
        throw new AppError(400, 'minRating must be between 0 and 5');
      }
      filter.rating = { $gte: rating };
    }

    const sortKey = req.query.sort || 'newest';
    const sort = SORTS[sortKey];
    if (!sort) {
      throw new AppError(400, `Invalid sort value. Allowed: ${Object.keys(SORTS).join(', ')}`);
    }

    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(parsePositiveInt(req.query.limit, 20), 100);

    const total = await Product.countDocuments(filter);
    const products = await Product.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit);

    res.status(200).json({
      success: true,
      count: products.length,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      data: products,
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/products/:id  (public) */
exports.getProductById = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Product');
    const product = await Product.findById(req.params.id);
    if (!product) throw new AppError(404, 'Product not found');
    res.status(200).json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};

/** POST /api/products  (admin only) */
exports.createProduct = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    validateProductBody(body);

    const product = await Product.create({
      name: body.name,
      description: body.description,
      price: Number(body.price),
      category: body.category,
      stock: body.stock !== undefined ? Number(body.stock) : 0,
      image: body.image || '',
      rating: body.rating !== undefined ? Number(body.rating) : 0,
      numReviews: body.numReviews !== undefined ? Number(body.numReviews) : 0,
      tags: body.tags || [],
      createdBy: req.user._id,
    });

    res.status(201).json({ success: true, message: 'Product created', data: product });
  } catch (err) {
    next(err);
  }
};

/** PUT /api/products/:id  (admin only) */
exports.updateProduct = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Product');
    const body = sanitize(req.body || {});
    validateProductBody(body, { partial: true });
    if (Object.keys(body).length === 0) throw new AppError(400, 'No updatable fields provided');

    const product = await Product.findById(req.params.id);
    if (!product) throw new AppError(404, 'Product not found');

    const allowed = ['name', 'description', 'price', 'category', 'stock', 'image', 'rating', 'numReviews', 'tags'];
    for (const field of allowed) {
      if (body[field] !== undefined) product[field] = body[field];
    }
    await product.save();

    res.status(200).json({ success: true, message: 'Product updated', data: product });
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/products/:id  (admin only) */
exports.deleteProduct = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'Product');
    const product = await Product.findById(req.params.id);
    if (!product) throw new AppError(404, 'Product not found');
    await product.deleteOne();
    res.status(200).json({ success: true, message: 'Product deleted' });
  } catch (err) {
    next(err);
  }
};
