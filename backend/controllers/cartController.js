/**
 * Shopping cart. Rows live in PostgreSQL "cart_items" (one row for each
 * customer and product). Prices and totals always come from MongoDB on the
 * server. The client never sends a price.
 */
const { pool } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const { findProductByIdOrSku, findProductsByIdsOrSkus, toSummary, isValidProductId } = require('../utils/productLookup');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

const MAX_PER_ITEM = 10;
const FREE_SHIPPING_FROM = 5000; // INR
const SHIPPING = { standard: 99, express: 199 };

/** Computes the cart from PostgreSQL rows, MongoDB prices and PostgreSQL stock. */
async function buildCart(customerId) {
  const { rows } = await pool.query(
    'SELECT product_id, quantity, added_at FROM cart_items WHERE customer_id = $1 ORDER BY added_at',
    [customerId]
  );
  const ids = rows.map((r) => r.product_id);
  const [products, stock] = await Promise.all([
    findProductsByIdsOrSkus(ids),
    inventoryService.getAvailability(pool, ids),
  ]);

  const items = [];
  const issues = [];
  for (const r of rows) {
    const p = products.get(r.product_id);
    const available = Math.max(0, stock.get(r.product_id)?.available ?? 0);
    if (!p) {
      issues.push({ product_id: r.product_id, message: 'This product is no longer available' });
      continue;
    }
    if (available < r.quantity) {
      issues.push({ product_id: r.product_id, message: available === 0 ? `${p.name} is out of stock` : `Only ${available} unit(s) of ${p.name} are available` });
    }
    items.push({
      productId: p.product_id,
      quantity: r.quantity,
      available,
      line_total: Math.round(p.price * r.quantity * 100) / 100,
      product: toSummary(p),
    });
  }
  const subtotal = Math.round(items.reduce((s, i) => s + i.line_total, 0) * 100) / 100;
  return {
    items,
    issues,
    count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal,
    total: subtotal,
    shipping_options: {
      standard: subtotal >= FREE_SHIPPING_FROM || subtotal === 0 ? 0 : SHIPPING.standard,
      express: SHIPPING.express,
    },
    free_shipping_from: FREE_SHIPPING_FROM,
    can_checkout: items.length > 0 && issues.length === 0,
  };
}

async function setQuantity(customerId, productId, quantity, { add = false } = {}) {
  if (!isValidProductId(productId)) throw new AppError(400, 'Invalid product id');
  const product = await findProductByIdOrSku(productId);
  if (!product) throw new AppError(404, 'Product not found');

  const [{ rows: current }, stock] = await Promise.all([
    pool.query('SELECT quantity FROM cart_items WHERE customer_id = $1 AND product_id = $2', [customerId, productId]),
    inventoryService.getAvailability(pool, [productId]),
  ]);
  const available = Math.max(0, stock.get(productId)?.available ?? 0);
  const target = add ? (current[0]?.quantity || 0) + quantity : quantity;

  if (available === 0) throw new AppError(409, `${product.name} is out of stock`, 'OUT_OF_STOCK');
  if (target > available) throw new AppError(409, `Only ${available} unit(s) of ${product.name} are available`, 'INSUFFICIENT_STOCK');
  if (target > MAX_PER_ITEM) throw new AppError(400, `You can buy at most ${MAX_PER_ITEM} units of one product`);

  await pool.query(
    `INSERT INTO cart_items (customer_id, product_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (customer_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
    [customerId, productId, target]
  );
  return product;
}

exports.getCart = asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await buildCart(req.user.customer_id)) });
});

exports.addToCart = asyncHandler(async (req, res) => {
  const quantity = v.int(req.body.quantity ?? 1, 'Quantity', { min: 1, max: MAX_PER_ITEM });
  const product = await setQuantity(req.user.customer_id, String(req.body.productId || ''), quantity, { add: true });
  const cart = await buildCart(req.user.customer_id);
  res.json({ success: true, message: `${product.name} added to cart`, cartCount: cart.count, ...cart });
});

exports.updateCartItem = asyncHandler(async (req, res) => {
  const quantity = v.int(req.body.quantity, 'Quantity', { min: 0, max: MAX_PER_ITEM });
  const { productId } = req.params;
  if (quantity === 0) {
    await pool.query('DELETE FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, productId]);
  } else {
    const { rowCount } = await pool.query('SELECT 1 FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, productId]);
    if (rowCount === 0) throw new AppError(404, 'This product is not in your cart');
    await setQuantity(req.user.customer_id, productId, quantity);
  }
  const cart = await buildCart(req.user.customer_id);
  res.json({ success: true, message: 'Cart updated', cartCount: cart.count, ...cart });
});

exports.removeFromCart = asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, req.params.productId]);
  const cart = await buildCart(req.user.customer_id);
  res.json({ success: true, message: 'Item removed', cartCount: cart.count, ...cart });
});

exports.clearCart = asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM cart_items WHERE customer_id = $1', [req.user.customer_id]);
  res.json({ success: true, message: 'Cart cleared', cartCount: 0 });
});

/**
 * POST /api/cart/merge  { items: [{ productId, quantity }] }
 * Moves a guest cart (browser storage) into the account after sign-in.
 * Items that are not valid or not in stock are skipped and reported.
 */
exports.mergeCart = asyncHandler(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 50) : [];
  const skipped = [];
  for (const it of items) {
    const qty = Math.min(MAX_PER_ITEM, Math.max(1, parseInt(it.quantity, 10) || 1));
    try {
      await setQuantity(req.user.customer_id, String(it.productId || ''), qty, { add: true });
    } catch (err) {
      skipped.push({ productId: it.productId, message: err.message });
    }
  }
  const cart = await buildCart(req.user.customer_id);
  res.json({ success: true, skipped, cartCount: cart.count, ...cart });
});

exports.buildCart = buildCart;
exports.SHIPPING = SHIPPING;
exports.FREE_SHIPPING_FROM = FREE_SHIPPING_FROM;
