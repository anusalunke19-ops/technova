/**
 * Admin management API. Every route uses authenticateToken + requireAdmin.
 * Responses never include password hashes or payment signatures.
 */
const Product = require('../models/mongo/Product');
const Category = require('../models/mongo/Category');
const { pool, withTransaction } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const paymentService = require('../services/paymentService');
const { findProductsByIdsOrSkus, isValidProductId } = require('../utils/productLookup');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

/** GET /api/admin/stats */
exports.getStats = asyncHandler(async (req, res) => {
  const [{ rows: [pg] }, products, categories] = await Promise.all([
    pool.query(`SELECT
        (SELECT COUNT(*)::int FROM customers WHERE role = 'customer') AS customers,
        (SELECT COUNT(*)::int FROM orders) AS orders,
        (SELECT COUNT(*)::int FROM orders WHERE payment_status = 'paid') AS paid_orders,
        (SELECT COALESCE(SUM(total_amount),0) FROM orders WHERE payment_status = 'paid') AS revenue,
        (SELECT COUNT(*)::int FROM payments WHERE payment_status = 'completed') AS verified_payments,
        (SELECT COUNT(*)::int FROM low_stock_alerts WHERE alert_status = 'active') AS active_alerts,
        (SELECT COUNT(*)::int FROM inventory WHERE stock_quantity - reserved_quantity = 0) AS out_of_stock`),
    Product.countDocuments({ is_active: true }),
    Category.countDocuments({ is_active: true }),
  ]);
  res.json({ success: true, stats: { ...pg, products, categories } });
});

// ---------------- Products (MongoDB) ----------------

exports.listProducts = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.category) filter.category_slug = String(req.query.category);
  if (req.query.active === 'false') filter.is_active = false;
  const products = await Product.find(filter).select('-reviews').sort({ product_id: 1 }).lean({ flattenMaps: true });
  res.json({ success: true, count: products.length, products });
});

function productPayload(body, { partial }) {
  const out = {};
  const set = (k, val) => { if (val !== undefined) out[k] = val; };
  if (!partial || body.name !== undefined) set('name', v.text(body.name, 'name', { max: 200 }));
  if (!partial || body.brand !== undefined) set('brand', v.text(body.brand, 'brand', { max: 80 }));
  if (!partial || body.price !== undefined) {
    const price = Number(body.price);
    if (!(price > 0)) throw new AppError(400, 'price must be a positive number (INR)');
    set('price', price);
  }
  if (body.original_price !== undefined) {
    const op = Number(body.original_price);
    if (!(op > 0)) throw new AppError(400, 'original_price must be a positive number');
    set('original_price', op);
  }
  if (body.description !== undefined) set('description', v.text(body.description, 'description', { required: false, max: 4000 }));
  if (body.images !== undefined) {
    if (!Array.isArray(body.images)) throw new AppError(400, 'images must be an array of URLs');
    set('images', body.images.map((u) => v.text(u, 'image URL', { max: 500 })));
  }
  if (body.attributes !== undefined) {
    if (typeof body.attributes !== 'object' || Array.isArray(body.attributes)) throw new AppError(400, 'attributes must be an object');
    set('attributes', body.attributes);
  }
  if (body.tags !== undefined) set('tags', (Array.isArray(body.tags) ? body.tags : String(body.tags).split(',')).map((t) => String(t).trim().toLowerCase()).filter(Boolean));
  if (body.warranty !== undefined) set('warranty', v.text(body.warranty, 'warranty', { required: false, max: 120 }));
  if (body.is_active !== undefined) set('is_active', Boolean(body.is_active));
  if (body.is_featured !== undefined) set('is_featured', Boolean(body.is_featured));
  return out;
}

/** POST /api/admin/products  -> MongoDB product + PostgreSQL inventory row */
exports.createProduct = asyncHandler(async (req, res) => {
  const productId = String(req.body.product_id || '');
  if (!isValidProductId(productId)) throw new AppError(400, 'product_id must look like TECH-SP-041');
  const category = await Category.findOne({ slug: String(req.body.category_slug || '') });
  if (!category) throw new AppError(400, 'category_slug does not match a category');
  const initialStock = v.int(req.body.stock_quantity ?? 0, 'stock_quantity', { min: 0, max: 100000 });
  const threshold = v.int(req.body.threshold ?? 5, 'threshold', { min: 0, max: 100000 });

  const doc = await Product.create({
    ...productPayload(req.body, { partial: false }),
    product_id: productId, category_id: category._id, category_slug: category.slug,
  });
  try {
    await withTransaction(async (client) => {
      await client.query('INSERT INTO inventory (product_id, stock_quantity, threshold) VALUES ($1, $2, $3)', [productId, initialStock, threshold]);
      await inventoryService.logMovement(client, productId, null, 'initial', initialStock, 'Product created by admin');
    });
  } catch (err) {
    // Keep the two databases consistent: undo the MongoDB insert.
    await Product.deleteOne({ product_id: productId });
    throw err;
  }
  res.status(201).json({ success: true, product: doc });
});

exports.updateProduct = asyncHandler(async (req, res) => {
  const update = productPayload(req.body, { partial: true });
  const doc = await Product.findOneAndUpdate({ product_id: req.params.productId }, { $set: update }, { new: true, runValidators: true });
  if (!doc) throw new AppError(404, 'Product not found');
  res.json({ success: true, product: doc });
});

/** DELETE /api/admin/products/:id  -> soft delete (is_active = false). Order history keeps its rows. */
exports.deactivateProduct = asyncHandler(async (req, res) => {
  const doc = await Product.findOneAndUpdate({ product_id: req.params.productId }, { $set: { is_active: false } }, { new: true });
  if (!doc) throw new AppError(404, 'Product not found');
  res.json({ success: true, message: `${doc.name} is now hidden from the store` });
});

// ---------------- Categories (MongoDB) ----------------

exports.listCategories = asyncHandler(async (req, res) => {
  res.json({ success: true, categories: await Category.find().sort({ display_order: 1 }).lean() });
});

exports.upsertCategory = asyncHandler(async (req, res) => {
  const slug = v.text(req.body.slug || req.params.slug, 'slug', { max: 60 }).toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) throw new AppError(400, 'slug may contain only a-z, 0-9 and -');
  const update = {};
  if (req.body.category_name !== undefined) update.category_name = v.text(req.body.category_name, 'category_name', { max: 80 });
  if (req.body.description !== undefined) update.description = v.text(req.body.description, 'description', { required: false, max: 500 });
  if (req.body.image !== undefined) update.image = v.text(req.body.image, 'image', { required: false, max: 500 });
  if (req.body.is_active !== undefined) update.is_active = Boolean(req.body.is_active);
  if (req.body.spec_keys !== undefined) update.spec_keys = req.body.spec_keys;
  const existing = await Category.findOne({ slug });
  if (!existing && !update.category_name) throw new AppError(400, 'category_name is required for a new category');
  const doc = await Category.findOneAndUpdate({ slug }, { $set: { slug, ...update } }, { upsert: true, new: true, runValidators: true });
  res.status(existing ? 200 : 201).json({ success: true, category: doc });
});

// ---------------- Orders, customers, payments (PostgreSQL) ----------------

exports.listOrders = asyncHandler(async (req, res) => {
  const params = [];
  let where = 'WHERE 1=1';
  if (req.query.status) { params.push(String(req.query.status)); where += ` AND o.status = $${params.length}`; }
  if (req.query.payment_status) { params.push(String(req.query.payment_status)); where += ` AND o.payment_status = $${params.length}`; }
  const { rows } = await pool.query(
    `SELECT o.order_id, o.order_date, o.status, o.payment_status, o.stock_state, o.total_amount, o.delivery_method,
            c.customer_id, c.name AS customer_name, c.email,
            p.razorpay_order_id, p.razorpay_payment_id, p.payment_method, p.signature_verified,
            (SELECT COUNT(*)::int FROM order_items oi WHERE oi.order_id = o.order_id) AS item_count
       FROM orders o
       LEFT JOIN customers c ON c.customer_id = o.customer_id
       LEFT JOIN payments p ON p.order_id = o.order_id
       ${where} ORDER BY o.order_date DESC LIMIT 200`,
    params
  );
  res.json({ success: true, orders: rows });
});

const NEXT_STATUS = { processing: ['shipped'], shipped: ['delivered'] };

/** PUT /api/admin/orders/:id/status  { status } */
exports.updateOrderStatus = asyncHandler(async (req, res) => {
  const orderId = v.positiveId(req.params.id, 'Order id');
  const target = String(req.body.status || '');
  if (target === 'cancelled') {
    const r = await paymentService.cancelUnpaidOrder({ orderId, customerId: null, reason: 'Cancelled by admin' });
    return res.json({ success: true, ...r });
  }
  const { rows: [order] } = await pool.query('SELECT status, payment_status FROM orders WHERE order_id = $1', [orderId]);
  if (!order) throw new AppError(404, 'Order not found');
  if (order.payment_status !== 'paid') throw new AppError(409, 'Only a paid order can move to shipped or delivered');
  if (!(NEXT_STATUS[order.status] || []).includes(target)) {
    throw new AppError(409, `Status cannot change from "${order.status}" to "${target}". Allowed: ${(NEXT_STATUS[order.status] || []).join(', ') || 'none'}`);
  }
  const { rows: [updated] } = await pool.query('UPDATE orders SET status = $2 WHERE order_id = $1 RETURNING order_id, status, updated_at', [orderId, target]);
  res.json({ success: true, order: updated });
});

exports.listCustomers = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.customer_id, c.name, c.email, c.phone, c.city, c.state, c.role, c.created_at,
            COUNT(o.order_id)::int AS order_count,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.payment_status = 'paid'), 0) AS total_spent
       FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id
      GROUP BY c.customer_id ORDER BY c.created_at DESC LIMIT 500`
  );
  res.json({ success: true, customers: rows });
});

exports.listPayments = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.payment_id, p.order_id, p.razorpay_order_id, p.razorpay_payment_id, p.amount, p.currency,
            p.payment_method, p.payment_status, p.signature_verified, p.failure_reason, p.verified_at, p.created_at,
            p.metadata->>'verified_by' AS verified_by
       FROM payments p ORDER BY p.created_at DESC LIMIT 500`
  );
  res.json({ success: true, payments: rows });
});

exports.listTickets = asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 200');
  res.json({ success: true, tickets: rows });
});

/** GET /api/admin/consistency -> cross-database check of product ids */
exports.consistencyReport = asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT product_id FROM inventory');
  const pgIds = rows.map((r) => r.product_id);
  const mongoIds = (await Product.find().select('product_id').lean()).map((p) => p.product_id);
  const mongoSet = new Set(mongoIds);
  const pgSet = new Set(pgIds);
  const active = await findProductsByIdsOrSkus(mongoIds);
  res.json({
    success: true,
    mongo_products: mongoIds.length,
    active_products: active.size,
    inventory_rows: pgIds.length,
    inventory_without_product: pgIds.filter((id) => !mongoSet.has(id)),
    products_without_inventory: mongoIds.filter((id) => !pgSet.has(id)),
  });
});
