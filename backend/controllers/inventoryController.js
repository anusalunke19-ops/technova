/**
 * Inventory API (PostgreSQL "inventory", "stock_movements", "low_stock_alerts").
 * Customers can read the availability of one product. Other routes are admin-only.
 */
const { pool, withTransaction } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const { findProductsByIdsOrSkus, isValidProductId } = require('../utils/productLookup');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

/** GET /api/inventory/:productId  (public) */
exports.getInventoryByProductId = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!isValidProductId(productId)) throw new AppError(400, 'Invalid product id');
  const stock = (await inventoryService.getAvailability(pool, [productId])).get(productId);
  if (!stock) throw new AppError(404, 'No inventory record for this product');
  const available = Math.max(0, stock.available);
  res.json({
    success: true,
    inventory: { product_id: productId, available, in_stock: available > 0, low_stock: available > 0 && available <= stock.threshold },
  });
});

/** GET /api/inventory  (admin) -> stock levels with product names from MongoDB */
exports.getInventory = asyncHandler(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.low === 'true') where = 'WHERE stock_quantity - reserved_quantity <= threshold';
  const { rows } = await pool.query(
    `SELECT inventory_id, product_id, stock_quantity, reserved_quantity,
            stock_quantity - reserved_quantity AS available, threshold, updated_at
       FROM inventory ${where} ORDER BY available ASC, product_id LIMIT 500`,
    params
  );
  const products = await findProductsByIdsOrSkus(rows.map((r) => r.product_id));
  res.json({
    success: true,
    inventory: rows.map((r) => ({ ...r, product_name: products.get(r.product_id)?.name || null, brand: products.get(r.product_id)?.brand || null })),
  });
});

/**
 * PUT /api/inventory/:productId  (admin)
 * Body: { delta, note } to restock or adjust, and/or { threshold }.
 */
exports.updateInventory = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!isValidProductId(productId)) throw new AppError(400, 'Invalid product id');
  const result = await withTransaction(async (client) => {
    let row = null;
    if (req.body.delta !== undefined) {
      const delta = v.int(req.body.delta, 'delta', { min: -100000, max: 100000 });
      if (delta === 0) throw new AppError(400, 'delta must not be 0');
      row = await inventoryService.adjustStock(client, productId, delta, v.text(req.body.note, 'note', { required: false, max: 200 }) || 'Admin stock update');
    }
    if (req.body.threshold !== undefined) {
      const threshold = v.int(req.body.threshold, 'threshold', { min: 0, max: 100000 });
      const r = await client.query('UPDATE inventory SET threshold = $2 WHERE product_id = $1 RETURNING *', [productId, threshold]);
      if (r.rowCount === 0) throw new AppError(404, 'Inventory record not found');
      row = r.rows[0];
    }
    if (!row) throw new AppError(400, 'Send delta and/or threshold');
    return row;
  });
  res.json({ success: true, inventory: result });
});

/** GET /api/inventory/alerts  (admin) */
exports.getLowStockAlerts = asyncHandler(async (req, res) => {
  const status = req.query.status === 'resolved' ? 'resolved' : (req.query.status === 'all' ? null : 'active');
  const { rows } = await pool.query(
    `SELECT a.alert_id, a.product_id, a.current_stock, a.threshold, a.alert_status, a.created_at, a.resolved_at,
            i.stock_quantity, i.reserved_quantity
       FROM low_stock_alerts a JOIN inventory i ON i.inventory_id = a.inventory_id
      WHERE ($1::text IS NULL OR a.alert_status = $1)
      ORDER BY a.created_at DESC LIMIT 200`,
    [status]
  );
  const products = await findProductsByIdsOrSkus(rows.map((r) => r.product_id));
  res.json({ success: true, alerts: rows.map((r) => ({ ...r, product_name: products.get(r.product_id)?.name || null })) });
});

/** GET /api/inventory/:productId/movements  (admin) */
exports.getStockMovements = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT movement_id, order_id, movement_type, quantity, note, created_at
       FROM stock_movements WHERE product_id = $1 ORDER BY movement_id DESC LIMIT 200`,
    [req.params.productId]
  );
  res.json({ success: true, movements: rows });
});
