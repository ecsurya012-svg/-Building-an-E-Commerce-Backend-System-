/**
 * End-to-end smoke test against a RUNNING server.
 *
 *   Terminal 1:  npm run dev
 *   Terminal 2:  npm test
 *
 * Covers: auth (register/login/JWT), RBAC, validation, product
 * filter/search/sort, order placement + stock handling, profile updates,
 * recommendations, admin insights and the RapidMiner dataset export.
 * Exits non-zero if any check fails.
 */
const BASE = process.env.API_BASE || 'http://localhost:5000';

let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; console.log(`  FAIL  ${name} ${extra}`); }
};

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* CSV responses */ }
  return { status: res.status, json, text };
}

(async () => {
  console.log(`Testing ${BASE}\n`);

  // Health + guest product browsing
  let r = await api('/api/health');
  check('health endpoint', r.status === 200 && r.json.status === 'ok');

  r = await api('/api/products');
  check('guest can list products (seeded = 10)', r.status === 200 && r.json.total === 10, JSON.stringify(r.json).slice(0, 200));
  const firstProduct = r.json.data[0];

  r = await api('/api/products?search=programming');
  check('search by keyword', r.status === 200 && r.json.data.length >= 2 && r.json.data.every((p) => /program|node/i.test(p.name + ' ' + p.description)));

  r = await api('/api/products?category=Electronics&sort=price_asc');
  check('filter by category + sort price asc', r.status === 200 && r.json.data.length === 3
    && r.json.data.every((p) => p.category === 'Electronics')
    && r.json.data[0].price <= r.json.data[1].price);

  r = await api('/api/products?minPrice=100&maxPrice=150');
  check('filter by price range', r.status === 200 && r.json.data.every((p) => p.price >= 100 && p.price <= 150));

  r = await api('/api/products?minPrice=999&maxPrice=1');
  check('invalid price range rejected (400)', r.status === 400);

  r = await api('/api/products/not-a-valid-id');
  check('invalid product id -> 404', r.status === 404);

  // Validation + registration rules
  r = await api('/api/auth/register', { method: 'POST', body: { name: 'Shorty', email: 'shorty@test.com', password: '123' } });
  check('short password rejected (400)', r.status === 400);

  r = await api('/api/auth/register', { method: 'POST', body: { name: 'Bad Admin', email: 'bad@test.com', password: 'Secret1', role: 'admin' } });
  check('public admin self-registration blocked (403)', r.status === 403);

  r = await api('/api/auth/register', { method: 'POST', body: { name: 'Tester', email: 'tester@test.com', password: 'Tester123!' } });
  check('register new user', r.status === 201 && r.json.user.role === 'user', JSON.stringify(r.json));
  const testerToken = r.json.token;
  const testerId = r.json.user.id;

  r = await api('/api/auth/register', { method: 'POST', body: { name: 'Tester2', email: 'tester@test.com', password: 'Tester123!' } });
  check('duplicate email rejected (409)', r.status === 409);

  r = await api('/api/auth/login', { method: 'POST', body: { email: 'tester@test.com', password: 'wrong-password' } });
  check('wrong password -> 401', r.status === 401);

  r = await api('/api/auth/login', { method: 'POST', body: { email: 'tester@test.com', password: 'Tester123!' } });
  check('login issues JWT', r.status === 200 && Boolean(r.json.token));

  r = await api('/api/auth/me', { token: 'garbage.token.value' });
  check('invalid token -> 401', r.status === 401);

  // RBAC on product creation
  r = await api('/api/products', { method: 'POST', token: testerToken, body: { name: 'Nope', description: 'Nope', price: 1, category: 'Books' } });
  check('normal user cannot create product (403)', r.status === 403);

  r = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@ecommerce.com', password: 'Admin123!' } });
  const adminToken = r.json.token;
  check('admin login', r.status === 200 && r.json.user.role === 'admin');

  r = await api('/api/products', { method: 'POST', token: adminToken, body: { name: 'Smoke Test Widget', description: 'Created by smoke test', price: 10, category: 'Books', stock: 5, rating: 4, tags: ['test'] } });
  check('admin creates product', r.status === 201, JSON.stringify(r.json));
  const widget = r.json.data;

  r = await api(`/api/products/${widget._id}`, { method: 'PUT', token: adminToken, body: { price: 12.5 } });
  check('admin updates product price', r.status === 200 && r.json.data.price === 12.5);

  // Orders: stock, server-side total, ownership, status, cancel-restock
  r = await api('/api/orders', { method: 'POST', body: { items: [{ product: widget._id, quantity: 1 }] } });
  check('guest cannot place order (401)', r.status === 401);

  r = await api('/api/orders', { method: 'POST', token: testerToken, body: { items: [{ product: widget._id, quantity: 99 }] } });
  check('insufficient stock rejected (400)', r.status === 400);

  r = await api('/api/orders', { method: 'POST', token: testerToken, body: { items: [{ product: widget._id, quantity: 2 }], totalPrice: 0.01 } });
  check('order placed; client-sent total ignored (2 x 12.5 = 25)', r.status === 201 && r.json.data.totalPrice === 25, JSON.stringify(r.json));
  const orderId = r.json.data._id;

  r = await api(`/api/products/${widget._id}`);
  check('stock decremented 5 -> 3', r.json.data.stock === 3);

  r = await api(`/api/orders/${orderId}`, { token: adminToken });
  check('admin can view any order', r.status === 200);

  r = await api('/api/auth/login', { method: 'POST', body: { email: 'user@ecommerce.com', password: 'User123!' } });
  const otherToken = r.json.token;
  r = await api(`/api/orders/${orderId}`, { token: otherToken });
  check('other user cannot view order (403)', r.status === 403);

  r = await api(`/api/orders/${orderId}/status`, { method: 'PATCH', token: testerToken, body: { status: 'Shipped' } });
  check('user cannot change order status (403)', r.status === 403);

  r = await api(`/api/orders/${orderId}/status`, { method: 'PATCH', token: adminToken, body: { status: 'Shipped' } });
  check('admin updates order status', r.status === 200 && r.json.data.status === 'Shipped');

  r = await api('/api/orders', { method: 'POST', token: testerToken, body: { items: [{ product: widget._id, quantity: 1 }] } });
  const cancelOrderId = r.json.data._id;
  r = await api(`/api/orders/${cancelOrderId}/cancel`, { method: 'PATCH', token: testerToken });
  check('user cancels own pending order', r.status === 200 && r.json.data.status === 'Cancelled');

  // Stock math: 5 - 2 (first order) - 1 (second order) + 1 (cancel restock) = 3
  r = await api(`/api/products/${widget._id}`);
  check('stock restored after cancel (2 -> 3)', r.json.data.stock === 3, `stock=${r.json.data.stock}`);

  // Profile + role-escalation guard
  r = await api('/api/users/profile/me', { token: testerToken });
  check('get my profile', r.status === 200 && r.json.user.id === testerId);

  r = await api('/api/users/profile/me', { method: 'PUT', token: testerToken, body: { role: 'admin' } });
  check('self role-escalation blocked (403)', r.status === 403);

  r = await api('/api/users/profile/me', { method: 'PUT', token: testerToken, body: { phone: '9999999999' } });
  check('update own profile', r.status === 200 && r.json.user.phone === '9999999999');

  r = await api('/api/users', { token: testerToken });
  check('user cannot list all users (403)', r.status === 403);

  r = await api('/api/users', { token: adminToken });
  check('admin lists users', r.status === 200 && r.json.total >= 4);

  // Recommendations + analytics
  r = await api('/api/analytics/recommendations');
  check('guest recommendations (popular fallback)', r.status === 200 && Array.isArray(r.json.data) && r.json.data.length > 0);

  r = await api('/api/analytics/recommendations', { token: testerToken });
  check('personalised recommendations for user', r.status === 200 && r.json.personalized === true && r.json.data.length > 0);

  r = await api(`/api/analytics/recommendations/${firstProduct._id}`);
  check('product-based recommendations', r.status === 200 && r.json.basedOn === firstProduct._id);

  r = await api('/api/analytics/popular?limit=3');
  check('popular products endpoint', r.status === 200 && r.json.data.length === 3 && typeof r.json.data[0].unitsSold === 'number');

  r = await api('/api/analytics/insights', { token: testerToken });
  check('insights admin-only (403 for user)', r.status === 403);

  r = await api('/api/analytics/insights', { token: adminToken });
  check('admin insights', r.status === 200 && r.json.data.totalProducts >= 11 && r.json.data.totalUsers >= 4 && r.json.data.salesByCategory);

  r = await api('/api/analytics/dataset.csv', { token: adminToken });
  check('RapidMiner dataset.csv export', r.status === 200 && r.text.startsWith('userId,productId,productName,category'));

  // Cleanup: remove the smoke-test product
  r = await api(`/api/products/${widget._id}`, { method: 'DELETE', token: adminToken });
  check('admin deletes product', r.status === 200);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exit(1);
});
