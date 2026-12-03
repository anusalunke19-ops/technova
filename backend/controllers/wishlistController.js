/**
 * Wishlist. Rows live in PostgreSQL "wishlist_items". The UNIQUE
 * (customer_id, product_id) constraint prevents duplicate entries.
 */
const { pool } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const { findProductByIdOrSku, findProductsByIdsOrSkus, toSummary, isValidProductId } = require('../utils/productLookup');
const { AppError, asyncHandler } = require('../middleware/errorHandler');

async function buildWishlist(customerId) {
  const { rows } = await pool.query(
    'SELECT product_id, added_at FROM wishlist_items WHERE customer_id = $1 ORDER BY added_at DESC',
    [customerId]
  );
  const ids = rows.map((r) => r.product_id);
  const [products, stock] = await Promise.all([findProductsByIdsOrSkus(ids), inventoryService.getAvailability(pool, ids)]);
  return rows
    .filter((r) => products.has(r.product_id))
    .map((r) => {
      const available = Math.max(0, stock.get(r.product_id)?.available ?? 0);
      return { ...toSummary(products.get(r.product_id)), _id: r.product_id, added_at: r.added_at, available, in_stock: available > 0 };
    });
}

exports.getWishlist = asyncHandler(async (req, res) => {
  const items = await buildWishlist(req.user.customer_id);
  res.json({ success: true, items, count: items.length });
});

exports.addToWishlist = asyncHandler(async (req, res) => {
  const productId = String(req.body.productId || '');
  if (!isValidProductId(productId)) throw new AppError(400, 'Invalid product id');
  const product = await findProductByIdOrSku(productId);
  if (!product) throw new AppError(404, 'Product not found');

  const { rowCount } = await pool.query(
    `INSERT INTO wishlist_items (customer_id, product_id) VALUES ($1, $2)
     ON CONFLICT (customer_id, product_id) DO NOTHING`,
    [req.user.customer_id, productId]
  );
  const { rows: [{ count }] } = await pool.query('SELECT COUNT(*)::int AS count FROM wishlist_items WHERE customer_id = $1', [req.user.customer_id]);
  res.status(rowCount ? 201 : 200).json({
    success: true,
    added: rowCount > 0,
    message: rowCount ? `${product.name} added to wishlist` : `${product.name} is already in your wishlist`,
    wishlistCount: count,
  });
});

exports.removeFromWishlist = asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM wishlist_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, req.params.productId]);
  const { rows: [{ count }] } = await pool.query('SELECT COUNT(*)::int AS count FROM wishlist_items WHERE customer_id = $1', [req.user.customer_id]);
  res.json({ success: true, message: 'Removed from wishlist', wishlistCount: count });
});

/** POST /api/wishlist/:productId/move-to-cart */
exports.moveToCart = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  const product = await findProductByIdOrSku(productId);
  if (!product) throw new AppError(404, 'Product not found');
  const stock = await inventoryService.getAvailability(pool, [productId]);
  const available = Math.max(0, stock.get(productId)?.available ?? 0);

  const { rows } = await pool.query('SELECT quantity FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, productId]);
  const target = (rows[0]?.quantity || 0) + 1;
  if (target > available) throw new AppError(409, available === 0 ? `${product.name} is out of stock` : `Only ${available} unit(s) of ${product.name} are available`, 'INSUFFICIENT_STOCK');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO cart_items (customer_id, product_id, quantity) VALUES ($1, $2, 1)
       ON CONFLICT (customer_id, product_id) DO UPDATE SET quantity = LEAST(cart_items.quantity + 1, 10)`,
      [req.user.customer_id, productId]
    );
    await client.query('DELETE FROM wishlist_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, productId]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  res.json({ success: true, message: `${product.name} moved to cart` });
});
