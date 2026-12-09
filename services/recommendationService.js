const Order = require('../models/order');
const Product = require('../models/product');
const AppError = require('../utils/AppError');

/**
 * Predictive analytics / product recommendation service (RapidMiner integration).
 *
 * How it works
 * ------------
 * 1. Features are built from real behaviour stored in this backend:
 *    - every order line becomes a (user, product, category, price, rating)
 *      interaction row — the exact dataset exported by
 *      GET /api/analytics/dataset.csv for training in RapidMiner Studio.
 * 2. If RAPIDMINER_API_URL is configured, the feature payload is POSTed to the
 *    deployed RapidMiner scoring service (RapidMiner AI Hub deployment).
 *    Returned product ids/scores are used directly (engine: "rapidminer").
 * 3. Otherwise (no RapidMiner deployment configured — the normal coursework
 *    situation) a local scoring engine applies the same signals a RapidMiner
 *    recommendation process would use:
 *      - content-based: same category / shared tags as the user's purchases
 *                        (or as the reference product, when productId is given)
 *      - collaborative: products frequently bought together with the user's
 *                        products in *other* users' orders (co-purchase graph)
 *      - popularity:    units sold across all (non-cancelled) orders
 *      - quality/price: product rating and closeness to the user's
 *                        average purchase price
 *    Every recommendation carries its score + human-readable reasons.
 */

const toPlain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc);

async function buildFeatures() {
  const [products, orders] = await Promise.all([
    Product.find().lean(),
    Order.find({ status: { $ne: 'Cancelled' } }).lean(),
  ]);

  const unitsSold = new Map(); // productId -> units
  const coPurchase = new Map(); // productId -> Map(otherProductId -> count)

  for (const order of orders) {
    const ids = order.items.map((i) => i.product.toString());
    for (const id of ids) {
      const qty = order.items.find((i) => i.product.toString() === id).quantity;
      unitsSold.set(id, (unitsSold.get(id) || 0) + qty);
    }
    for (const a of ids) {
      if (!coPurchase.has(a)) coPurchase.set(a, new Map());
      for (const b of ids) {
        if (a !== b) coPurchase.get(a).set(b, (coPurchase.get(a).get(b) || 0) + 1);
      }
    }
  }

  return { products, orders, unitsSold, coPurchase };
}

/** Try the deployed RapidMiner scoring service. Returns null on any failure. */
async function scoreWithRapidMiner(payload) {
  const url = process.env.RAPIDMINER_API_URL;
  if (!url) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.RAPIDMINER_API_KEY
          ? { Authorization: `Bearer ${process.env.RAPIDMINER_API_KEY}` }
          : {}),
      },
      body: JSON.stringify(payload),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const list = data.recommendations || data.data || data;
    if (!Array.isArray(list)) return null;
    return list
      .map((r) => ({ productId: String(r.productId || r._id || r.id), score: Number(r.score) || 0, reasons: r.reasons || ['Recommended by RapidMiner model'] }))
      .filter((r) => r.productId);
  } catch (err) {
    return null; // fall back to the local engine — recommendations must not break the store
  }
}

/**
 * Recommend products.
 * @param {string|null} userId        logged-in user (null for guests)
 * @param {object} opts { limit, productId }  productId => "customers also viewed" mode
 */
async function getRecommendations(userId, { limit = 5, productId = null } = {}) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 20);
  const { products, orders, unitsSold, coPurchase } = await buildFeatures();
  const byId = new Map(products.map((p) => [p._id.toString(), p]));

  let reference = null;
  if (productId) {
    reference = byId.get(productId.toString());
    if (!reference) throw new AppError(404, 'Reference product not found');
  }

  const userOrders = userId ? orders.filter((o) => o.user.toString() === userId.toString()) : [];
  const purchasedIds = new Set(userOrders.flatMap((o) => o.items.map((i) => i.product.toString())));
  const categoryAffinity = new Map();
  const tagAffinity = new Set();
  let priceTotal = 0;
  let priceCount = 0;
  for (const order of userOrders) {
    for (const item of order.items) {
      const p = byId.get(item.product.toString());
      if (!p) continue;
      categoryAffinity.set(p.category, (categoryAffinity.get(p.category) || 0) + item.quantity);
      (p.tags || []).forEach((t) => tagAffinity.add(t));
      priceTotal += p.price * item.quantity;
      priceCount += item.quantity;
    }
  }
  const avgPrice = priceCount ? priceTotal / priceCount : null;

  const payload = {
    userId: userId ? userId.toString() : null,
    referenceProductId: reference ? reference._id.toString() : null,
    limit: safeLimit,
    features: products.map((p) => ({
      productId: p._id.toString(),
      category: p.category,
      price: p.price,
      rating: p.rating,
      tags: p.tags || [],
      unitsSold: unitsSold.get(p._id.toString()) || 0,
    })),
    interactions: orders.flatMap((o) =>
      o.items.map((i) => ({ userId: o.user.toString(), productId: i.product.toString(), quantity: i.quantity }))
    ),
  };

  const external = await scoreWithRapidMiner(payload);
  if (external) {
    const merged = external
      .filter((r) => byId.has(r.productId) && !purchasedIds.has(r.productId) && r.productId !== productId?.toString())
      .slice(0, safeLimit)
      .map((r) => ({ product: byId.get(r.productId), score: r.score, reasons: r.reasons, engine: 'rapidminer' }));
    if (merged.length) return merged;
  }

  // ---- Local scoring engine (RapidMiner-style feature scoring) ----
  const anchorCategories = new Set(categoryAffinity.keys());
  const anchorTags = new Set(tagAffinity);
  if (reference) {
    anchorCategories.add(reference.category);
    (reference.tags || []).forEach((t) => anchorTags.add(t));
  }
  const coPurchaseScoreFor = (candidateId) => {
    let score = 0;
    const anchors = reference ? [reference._id.toString()] : [...purchasedIds];
    for (const anchorId of anchors) {
      score += coPurchase.get(anchorId)?.get(candidateId) || 0;
      score += coPurchase.get(candidateId)?.get(anchorId) || 0;
    }
    return score;
  };

  const scored = products
    .filter((p) => !purchasedIds.has(p._id.toString()) && p._id.toString() !== productId?.toString() && p.stock > 0)
    .map((p) => {
      const reasons = [];
      let score = 0;

      const affinity = categoryAffinity.get(p.category) || 0;
      if (affinity > 0) { score += affinity * 3; reasons.push(`Matches your interest in ${p.category}`); }
      if (reference && p.category === reference.category) { score += 4; reasons.push(`Same category as the viewed product (${p.category})`); }

      const sharedTags = (p.tags || []).filter((t) => anchorTags.has(t));
      if (sharedTags.length) { score += sharedTags.length * 2; reasons.push(`Shares tags: ${sharedTags.join(', ')}`); }

      const co = coPurchaseScoreFor(p._id.toString());
      if (co > 0) { score += co * 2.5; reasons.push('Frequently bought together with your products'); }

      const sold = unitsSold.get(p._id.toString()) || 0;
      if (sold > 0) { score += Math.min(sold, 10); reasons.push(`${sold} unit(s) sold`); }

      if (p.rating >= 4) { score += p.rating; reasons.push(`Highly rated (${p.rating}/5)`); }
      else score += (p.rating || 0) * 0.5;

      if (avgPrice) {
        const closeness = 1 - Math.min(Math.abs(p.price - avgPrice) / avgPrice, 1);
        score += closeness * 2;
        if (closeness > 0.7) reasons.push('Similar price range to your purchases');
      }

      if (!reasons.length) reasons.push('Popular in the store right now');
      return { product: p, score: Math.round(score * 100) / 100, reasons, engine: 'local-rapidminer-style' };
    })
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, safeLimit);
}

module.exports = { getRecommendations, buildFeatures, toPlain };
