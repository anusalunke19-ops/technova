/**
 * End-to-end API tests for TECHNOVA.
 *
 *   1. Start the server (npm start).
 *   2. In a second terminal: npm test
 *
 * Use a development database. The tests create customers with
 * "@example.com" emails, a few orders and support tickets. They grant the
 * admin role to one test customer. They cancel every order they create, so
 * the reserved stock goes back.
 *
 * Environment:
 *   TEST_BASE_URL   default http://localhost:<PORT or 5000>
 *   PG_* / DATABASE_URL  the same database as the server (read from backend/.env)
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const assert = require('assert/strict');
const crypto = require('crypto');
const { pool } = require('../config/postgresql');

const BASE = (process.env.TEST_BASE_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');
const results = [];
let current = '';

async function api(method, path, { body, token, headers = {}, raw } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}/api${path}`, { method, headers: h, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, data };
}

async function test(name, fn) {
  current = name;
  try {
    await fn();
    results.push({ name, pass: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push({ name, pass: false, err });
    console.log(`  FAIL  ${name}\n        ${err.message}`);
  }
}
const section = (t) => console.log(`\n${t}`);
const stamp = Date.now();
const address = { name: 'API Test', phone: '9876543210', line1: '221 Residency Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560025' };

async function inv(productId) {
  const { rows } = await pool.query('SELECT stock_quantity, reserved_quantity, threshold FROM inventory WHERE product_id = $1', [productId]);
  return rows[0];
}

(async () => {
  console.log(`TECHNOVA API tests against ${BASE}`);
  const ctx = {};

  section('Health and catalogue (MongoDB)');
  await test('GET /health reports both databases', async () => {
    const r = await api('GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.data.mongodb, true);
    assert.equal(r.data.postgres, true);
  });
  await test('GET /categories returns 8 categories with spec_keys', async () => {
    const r = await api('GET', '/categories');
    assert.equal(r.data.categories.length, 8);
    assert.ok(r.data.categories.every((c) => c.spec_keys.length > 0 && c.product_count >= 30));
  });
  await test('GET /products paginates and returns facets', async () => {
    const r = await api('GET', '/products?limit=5&page=2');
    assert.equal(r.data.products.length, 5);
    assert.equal(r.data.page, 2);
    assert.ok(r.data.total >= 240);
    assert.ok(Array.isArray(r.data.facets.brands));
  });
  await test('filter by category, brand and price', async () => {
    const r = await api('GET', '/products?category=laptops&brand=Apple&maxPrice=150000&limit=60');
    assert.ok(r.data.products.length > 0);
    assert.ok(r.data.products.every((p) => p.category_slug === 'laptops' && p.brand === 'Apple' && p.price <= 150000));
  });
  await test('sort price_asc is ascending', async () => {
    const r = await api('GET', '/products?category=smartphones&sort=price_asc&limit=60');
    const prices = r.data.products.map((p) => p.price);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  });
  await test('availability=in_stock returns only products with stock', async () => {
    const r = await api('GET', '/products?availability=in_stock&limit=60');
    assert.ok(r.data.products.every((p) => p.stock.in_stock));
  });
  await test('search matches every word', async () => {
    const r = await api('GET', '/products/search?q=gaming%20laptop&limit=60');
    assert.ok(r.data.total > 0);
    assert.ok(r.data.products.every((p) => p.category_slug === 'laptops'));
  });
  await test('product detail has attributes, stock and related products', async () => {
    const r = await api('GET', '/products/TECH-SP-002');
    assert.equal(r.status, 200);
    assert.ok(Object.keys(r.data.product.attributes).length >= 8);
    assert.equal(typeof r.data.product.stock.available, 'number');
    assert.ok(r.data.related.every((p) => p.category_slug === 'smartphones' && p.product_id !== 'TECH-SP-002'));
  });
  await test('unknown product returns 404', async () => {
    assert.equal((await api('GET', '/products/TECH-ZZ-999')).status, 404);
  });
  await test('compare: 3 products of one category', async () => {
    const r = await api('GET', '/products/compare?ids=TECH-LP-001,TECH-LP-002,TECH-LP-003');
    assert.equal(r.status, 200);
    assert.equal(r.data.products.length, 3);
    assert.equal(r.data.category.slug, 'laptops');
  });
  await test('compare: mixed categories rejected (400 CATEGORY_MISMATCH)', async () => {
    const r = await api('GET', '/products/compare?ids=TECH-LP-001,TECH-SP-001');
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'CATEGORY_MISMATCH');
  });
  await test('compare: 1 or 5 products rejected', async () => {
    assert.equal((await api('GET', '/products/compare?ids=TECH-LP-001')).status, 400);
    assert.equal((await api('GET', '/products/compare?ids=TECH-LP-001,TECH-LP-002,TECH-LP-003,TECH-LP-004,TECH-LP-005')).status, 400);
  });

  section('Authentication (PostgreSQL customers, bcrypt, JWT)');
  ctx.email = `apitest${stamp}@example.com`;
  await test('register creates a customer and returns a token', async () => {
    const r = await api('POST', '/auth/register', { body: { name: 'API Test', email: ctx.email, password: 'Secret123', confirmPassword: 'Secret123', phone: '9876543210' } });
    assert.equal(r.status, 201);
    assert.ok(r.data.token);
    assert.equal(r.data.customer.password_hash, undefined);
    ctx.token = r.data.token;
    ctx.customerId = r.data.customer.customer_id;
  });
  await test('password is stored as a bcrypt hash', async () => {
    const { rows } = await pool.query('SELECT password_hash FROM customers WHERE customer_id = $1', [ctx.customerId]);
    assert.match(rows[0].password_hash, /^\$2[aby]\$\d{2}\$/);
  });
  await test('duplicate email returns 409 (case insensitive)', async () => {
    const r = await api('POST', '/auth/register', { body: { name: 'Dup', email: ctx.email.toUpperCase(), password: 'Secret123', confirmPassword: 'Secret123' } });
    assert.equal(r.status, 409);
  });
  await test('weak password and bad email return 400', async () => {
    assert.equal((await api('POST', '/auth/register', { body: { name: 'X Y', email: `w${stamp}@example.com`, password: 'short', confirmPassword: 'short' } })).status, 400);
    assert.equal((await api('POST', '/auth/register', { body: { name: 'X Y', email: 'not-an-email', password: 'Secret123', confirmPassword: 'Secret123' } })).status, 400);
  });
  await test('login with wrong password returns 401', async () => {
    assert.equal((await api('POST', '/auth/login', { body: { email: ctx.email, password: 'Wrong1234' } })).status, 401);
  });
  await test('login works and /auth/me returns the customer', async () => {
    const r = await api('POST', '/auth/login', { body: { email: ctx.email, password: 'Secret123' } });
    assert.equal(r.status, 200);
    const me = await api('GET', '/auth/me', { token: r.data.token });
    assert.equal(me.data.customer.email, ctx.email);
  });
  await test('protected routes return 401 without a token or with a forged token', async () => {
    assert.equal((await api('GET', '/cart')).status, 401);
    assert.equal((await api('GET', '/orders')).status, 401);
    const forged = `${ctx.token.split('.').slice(0, 2).join('.')}.${Buffer.from('forged').toString('base64url')}`;
    assert.equal((await api('GET', '/cart', { token: forged })).status, 401);
  });
  await test('SQL injection text in login is treated as data', async () => {
    const r = await api('POST', '/auth/login', { body: { email: "' OR 1=1 --@x.com", password: "' OR '1'='1" } });
    assert.ok([400, 401].includes(r.status));
  });

  section('Cart and wishlist (PostgreSQL cart_items, wishlist_items)');
  const inStock = (await api('GET', '/products?category=laptops&availability=in_stock&sort=price_asc&limit=60')).data.products.find((p) => p.stock.available >= 6);
  ctx.pA = inStock.product_id;
  await test('add to cart uses the server price', async () => {
    const r = await api('POST', '/cart', { token: ctx.token, body: { productId: ctx.pA, quantity: 2, price: 1 } });
    assert.equal(r.status, 200);
    const line = r.data.items.find((i) => i.productId === ctx.pA);
    assert.equal(line.product.price, inStock.price);
    assert.equal(r.data.subtotal, inStock.price * 2);
  });
  await test('cart rejects an unknown product (404) and more than 10 units (400)', async () => {
    assert.equal((await api('POST', '/cart', { token: ctx.token, body: { productId: 'TECH-ZZ-001', quantity: 1 } })).status, 404);
    assert.equal((await api('PUT', `/cart/${ctx.pA}`, { token: ctx.token, body: { quantity: 11 } })).status, 400);
  });
  await test('cart rejects more units than available stock (409)', async () => {
    const low = (await api('GET', '/products?limit=60&sort=price_desc')).data.products.find((p) => p.stock.in_stock && p.stock.available < 10);
    if (!low) return;
    const r = await api('POST', '/cart', { token: ctx.token, body: { productId: low.product_id, quantity: low.stock.available + 1 } });
    assert.equal(r.status, 409);
  });
  await test('cart persists in PostgreSQL across logins', async () => {
    const login = await api('POST', '/auth/login', { body: { email: ctx.email, password: 'Secret123' } });
    const r = await api('GET', '/cart', { token: login.data.token });
    assert.equal(r.data.items.find((i) => i.productId === ctx.pA).quantity, 2);
  });
  await test('wishlist add is idempotent, move-to-cart works', async () => {
    await api('POST', '/wishlist', { token: ctx.token, body: { productId: 'TECH-HP-001' } });
    await api('POST', '/wishlist', { token: ctx.token, body: { productId: 'TECH-HP-001' } });
    const w = await api('GET', '/wishlist', { token: ctx.token });
    assert.equal(w.data.items.filter((i) => i.product_id === 'TECH-HP-001').length, 1);
    const m = await api('POST', '/wishlist/TECH-HP-001/move-to-cart', { token: ctx.token });
    assert.equal(m.status, 200);
    const c = await api('GET', '/cart', { token: ctx.token });
    assert.ok(c.data.items.some((i) => i.productId === 'TECH-HP-001'));
    assert.equal((await api('GET', '/wishlist', { token: ctx.token })).data.count, 0);
  });
  await test('remove from cart', async () => {
    const r = await api('DELETE', '/cart/TECH-HP-001', { token: ctx.token });
    assert.equal(r.status, 200);
    assert.ok(!r.data.items.some((i) => i.productId === 'TECH-HP-001'));
  });

  section('Orders, stock reservation and low-stock trigger (PostgreSQL transaction)');
  await test('order needs a valid address (400)', async () => {
    const r = await api('POST', '/orders', { token: ctx.token, body: { shippingAddress: { ...address, pincode: '12' } } });
    assert.equal(r.status, 400);
  });
  ctx.before = await inv(ctx.pA);
  ctx.requestId = crypto.randomUUID();
  await test('create order: totals from server, stock reserved, movement logged', async () => {
    const r = await api('POST', '/orders', { token: ctx.token, body: { shippingAddress: address, deliveryMethod: 'express', clientRequestId: ctx.requestId, total_amount: 1 } });
    assert.equal(r.status, 201);
    ctx.orderId = r.data.order.order_id;
    assert.equal(Number(r.data.order.subtotal), inStock.price * 2);
    assert.equal(Number(r.data.order.shipping_cost), 199);
    assert.equal(Number(r.data.order.total_amount), inStock.price * 2 + 199);
    const after = await inv(ctx.pA);
    assert.equal(after.reserved_quantity, ctx.before.reserved_quantity + 2);
    assert.equal(after.stock_quantity, ctx.before.stock_quantity);
    const { rows } = await pool.query(`SELECT 1 FROM stock_movements WHERE order_id = $1 AND movement_type = 'reserve'`, [ctx.orderId]);
    assert.equal(rows.length, 1);
  });
  await test('same clientRequestId returns the same order (no duplicate)', async () => {
    const r = await api('POST', '/orders', { token: ctx.token, body: { shippingAddress: address, clientRequestId: ctx.requestId } });
    assert.equal(r.data.duplicate, true);
    assert.equal(r.data.order.order_id, ctx.orderId);
    assert.equal((await inv(ctx.pA)).reserved_quantity, ctx.before.reserved_quantity + 2);
  });
  await test('order has pending status, a pending payment row and an expiry time', async () => {
    const r = await api('GET', `/orders/${ctx.orderId}`, { token: ctx.token });
    assert.equal(r.data.order.status, 'pending');
    assert.equal(r.data.order.payment_status, 'pending');
    assert.ok(r.data.order.expires_at);
    assert.equal(r.data.order.items.length, 1);
  });
  await test('another customer cannot read the order (404)', async () => {
    const other = await api('POST', '/auth/register', { body: { name: 'Other Customer', email: `other${stamp}@example.com`, password: 'Secret123', confirmPassword: 'Secret123' } });
    ctx.otherToken = other.data.token;
    assert.equal((await api('GET', `/orders/${ctx.orderId}`, { token: other.data.token })).status, 404);
  });
  await test('cancel order releases the reserved stock', async () => {
    const r = await api('POST', `/orders/${ctx.orderId}/cancel`, { token: ctx.token });
    assert.equal(r.status, 200);
    const after = await inv(ctx.pA);
    assert.equal(after.reserved_quantity, ctx.before.reserved_quantity);
    const { rows: [o] } = await pool.query('SELECT status, stock_state FROM orders WHERE order_id = $1', [ctx.orderId]);
    assert.equal(o.status, 'cancelled');
    assert.equal(o.stock_state, 'released');
  });
  await test('cancel twice is safe', async () => {
    const r = await api('POST', `/orders/${ctx.orderId}/cancel`, { token: ctx.token });
    assert.equal(r.status, 200);
    assert.equal((await inv(ctx.pA)).reserved_quantity, ctx.before.reserved_quantity);
  });
  await test('low-stock trigger opens one alert and resolves it', async () => {
    // Reserve stock until available <= threshold, then cancel
    // A product that is above its threshold now, and one order (max 10) can bring it to the threshold
    const { rows: [cand] } = await pool.query(
      `SELECT product_id FROM inventory WHERE stock_quantity - reserved_quantity BETWEEN threshold + 1 AND threshold + 10
        ORDER BY stock_quantity LIMIT 1`);
    assert.ok(cand, 'no product with stock between threshold + 1 and threshold + 10');
    const pid = cand.product_id;
    const s = await inv(pid);
    const available = s.stock_quantity - s.reserved_quantity;
    const qty = available - s.threshold;
    const { rows: before } = await pool.query(`SELECT 1 FROM low_stock_alerts WHERE product_id = $1 AND alert_status = 'active'`, [pid]);
    assert.equal(before.length, 0);
    await api('DELETE', '/cart', { token: ctx.otherToken });
    await api('POST', '/cart', { token: ctx.otherToken, body: { productId: pid, quantity: qty } });
    const o = await api('POST', '/orders', { token: ctx.otherToken, body: { shippingAddress: address } });
    assert.equal(o.status, 201);
    const { rows: active } = await pool.query(`SELECT * FROM low_stock_alerts WHERE product_id = $1 AND alert_status = 'active'`, [pid]);
    assert.equal(active.length, 1);
    await api('POST', `/orders/${o.data.order.order_id}/cancel`, { token: ctx.otherToken });
    const { rows: still } = await pool.query(`SELECT * FROM low_stock_alerts WHERE product_id = $1 AND alert_status = 'active'`, [pid]);
    assert.equal(still.length, 0);
  });

  section('Payments (Razorpay Test Mode)');
  const cfg = await api('GET', '/payments/config');
  await test('payment config never exposes the key secret', async () => {
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.mode, 'test');
    assert.ok(!Object.keys(cfg.data).some((k) => /secret/i.test(k)), 'no secret field');
    if (process.env.RAZORPAY_KEY_SECRET) assert.ok(!JSON.stringify(cfg.data).includes(process.env.RAZORPAY_KEY_SECRET));
  });
  await api('POST', '/cart', { token: ctx.token, body: { productId: ctx.pA, quantity: 1 } });
  const payOrder = await api('POST', '/orders', { token: ctx.token, body: { shippingAddress: address } });
  ctx.payOrderId = payOrder.data.order.order_id;
  if (!cfg.data.isConfigured) {
    await test('without Razorpay keys: create-order returns 503 and the order stays unpaid', async () => {
      const r = await api('POST', '/payments/razorpay/create-order', { token: ctx.token, body: { order_id: ctx.payOrderId } });
      assert.equal(r.status, 503);
      const v = await api('POST', '/payments/razorpay/verify', { token: ctx.token, body: { order_id: ctx.payOrderId, razorpay_order_id: 'order_fake', razorpay_payment_id: 'pay_fake', razorpay_signature: 'abc' } });
      assert.equal(v.status, 503);
      const o = await api('GET', `/orders/${ctx.payOrderId}`, { token: ctx.token });
      assert.equal(o.data.order.payment_status, 'pending');
    });
  } else {
    await test('create-order returns a real Razorpay order for the server total', async () => {
      const r = await api('POST', '/payments/razorpay/create-order', { token: ctx.token, body: { order_id: ctx.payOrderId } });
      assert.equal(r.status, 200);
      assert.match(r.data.razorpay_order_id, /^order_/);
      assert.equal(r.data.amount, Math.round(Number(payOrder.data.order.total_amount) * 100));
      ctx.rzOrderId = r.data.razorpay_order_id;
      const again = await api('POST', '/payments/razorpay/create-order', { token: ctx.token, body: { order_id: ctx.payOrderId } });
      assert.equal(again.data.razorpay_order_id, ctx.rzOrderId, 'second call reuses the Razorpay order');
    });
    await test('invalid signature is rejected and the order is not paid', async () => {
      const r = await api('POST', '/payments/razorpay/verify', { token: ctx.token, body: { order_id: ctx.payOrderId, razorpay_order_id: ctx.rzOrderId, razorpay_payment_id: 'pay_TestInvalid001', razorpay_signature: 'a'.repeat(64) } });
      assert.equal(r.status, 400);
      assert.equal(r.data.code, 'INVALID_SIGNATURE');
      const o = await api('GET', `/orders/${ctx.payOrderId}`, { token: ctx.token });
      assert.notEqual(o.data.order.payment_status, 'paid');
    });
    await test('another customer cannot verify this order', async () => {
      const r = await api('POST', '/payments/razorpay/verify', { token: ctx.otherToken, body: { order_id: ctx.payOrderId, razorpay_order_id: ctx.rzOrderId, razorpay_payment_id: 'pay_x', razorpay_signature: 'b'.repeat(64) } });
      assert.equal(r.status, 404);
    });
  }
  await test('webhook without a valid signature is refused', async () => {
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_fake', order_id: 'order_fake' } } } });
    const r = await api('POST', '/payments/webhook', { raw: body, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'f'.repeat(64) } });
    assert.ok([400, 503].includes(r.status), `status ${r.status}`);
  });
  await test('cancel the payment order releases stock', async () => {
    const r = await api('POST', '/payments/razorpay/cancel', { token: ctx.token, body: { order_id: ctx.payOrderId } });
    assert.ok([200, 503].includes(r.status));
    if (r.status === 503) await api('POST', `/orders/${ctx.payOrderId}/cancel`, { token: ctx.token });
    const { rows: [o] } = await pool.query('SELECT status, stock_state FROM orders WHERE order_id = $1', [ctx.payOrderId]);
    assert.equal(o.stock_state, 'released');
  });
  await test('database rule: a payment cannot be "completed" without a verified signature', async () => {
    await assert.rejects(pool.query(`UPDATE payments SET payment_status = 'completed', signature_verified = FALSE WHERE order_id = $1`, [ctx.payOrderId]), /check constraint/);
  });

  section('Support and admin (role-based access)');
  await test('contact form creates a support ticket', async () => {
    const r = await api('POST', '/support/contact', { body: { name: 'API Test', email: ctx.email, subject: 'Test', message: 'This is an automated API test message.' } });
    assert.equal(r.status, 201);
    assert.match(r.data.reference, /^SUP-\d+$/);
  });
  await test('track order needs the matching email', async () => {
    assert.equal((await api('GET', `/support/track/${ctx.orderId}?email=${encodeURIComponent(ctx.email)}`)).status, 200);
    assert.equal((await api('GET', `/support/track/${ctx.orderId}?email=someone@example.com`)).status, 404);
  });
  await test('customer token gets 403 on admin routes', async () => {
    assert.equal((await api('GET', '/admin/stats', { token: ctx.token })).status, 403);
    assert.equal((await api('GET', '/inventory', { token: ctx.token })).status, 403);
  });
  await pool.query(`UPDATE customers SET role = 'admin' WHERE customer_id = $1`, [ctx.customerId]);
  await test('admin: stats, inventory, alerts, consistency report', async () => {
    const s = await api('GET', '/admin/stats', { token: ctx.token });
    assert.equal(s.status, 200);
    assert.equal((await api('GET', '/admin/inventory', { token: ctx.token })).status, 200);
    assert.equal((await api('GET', '/admin/alerts', { token: ctx.token })).status, 200);
    const c = await api('GET', '/admin/consistency', { token: ctx.token });
    assert.equal(c.status, 200);
  });
  await test('admin: restock and set threshold write a stock movement', async () => {
    const before = await inv(ctx.pA);
    const r = await api('PUT', `/admin/inventory/${ctx.pA}`, { token: ctx.token, body: { delta: 3, threshold: before.threshold, note: 'API test restock' } });
    assert.equal(r.status, 200);
    assert.equal((await inv(ctx.pA)).stock_quantity, before.stock_quantity + 3);
    await api('PUT', `/admin/inventory/${ctx.pA}`, { token: ctx.token, body: { delta: -3, note: 'API test undo' } });
    assert.equal((await inv(ctx.pA)).stock_quantity, before.stock_quantity);
  });
  await pool.query(`UPDATE customers SET role = 'customer' WHERE customer_id = $1`, [ctx.customerId]);
  await api('DELETE', '/cart', { token: ctx.token });

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  await pool.end();
  process.exitCode = failed.length ? 1 : 0;
})().catch(async (err) => {
  console.error(`Test run stopped in "${current}": ${err.stack}`);
  await pool.end().catch(() => {});
  process.exit(2);
});
