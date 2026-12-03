/**
 * Inventory operations in PostgreSQL.
 *
 * Reservation strategy:
 *   1. Place order      -> reserved_quantity += qty      (stock_state = 'reserved')
 *   2. Payment verified -> stock_quantity    -= qty
 *                          reserved_quantity -= qty      (stock_state = 'committed')
 *   3. Cancel / expire  -> reserved_quantity -= qty      (stock_state = 'released')
 *
 * Every function takes a client that is already inside a transaction.
 * Every change writes one row in stock_movements.
 * The trigger trg_low_stock creates or resolves low-stock alerts.
 */
const { AppError } = require('../middleware/errorHandler');

function sortByProduct(items) {
  // A fixed lock order prevents deadlocks between two concurrent orders.
  return [...items].sort((a, b) => a.product_id.localeCompare(b.product_id));
}

async function logMovement(client, productId, orderId, type, quantity, note) {
  await client.query(
    `INSERT INTO stock_movements (product_id, order_id, movement_type, quantity, note)
     VALUES ($1, $2, $3, $4, $5)`,
    [productId, orderId, type, quantity, note || null]
  );
}

/** Returns Map(product_id -> { stock, reserved, available, threshold }). */
async function getAvailability(db, productIds) {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const { rows } = await db.query(
    `SELECT product_id, stock_quantity, reserved_quantity, threshold
       FROM inventory WHERE product_id = ANY($1::varchar[])`,
    [ids]
  );
  return new Map(rows.map((r) => [r.product_id, {
    stock: r.stock_quantity,
    reserved: r.reserved_quantity,
    available: r.stock_quantity - r.reserved_quantity,
    threshold: r.threshold,
  }]));
}

/**
 * Holds stock for a new order. The UPDATE has a WHERE condition on the
 * available quantity, so two concurrent orders cannot both take the last unit.
 */
async function reserveItems(client, orderId, items, names = new Map()) {
  for (const item of sortByProduct(items)) {
    const res = await client.query(
      `UPDATE inventory
          SET reserved_quantity = reserved_quantity + $2
        WHERE product_id = $1 AND stock_quantity - reserved_quantity >= $2
        RETURNING inventory_id`,
      [item.product_id, item.quantity]
    );
    if (res.rowCount === 0) {
      const { rows } = await client.query(
        'SELECT stock_quantity - reserved_quantity AS available FROM inventory WHERE product_id = $1',
        [item.product_id]
      );
      const available = rows.length ? Math.max(0, rows[0].available) : 0;
      const name = names.get(item.product_id) || item.product_id;
      throw new AppError(409, `Only ${available} unit(s) of ${name} are available.`, 'INSUFFICIENT_STOCK');
    }
    await logMovement(client, item.product_id, orderId, 'reserve', item.quantity, 'Order placed, payment pending');
  }
}

async function getOrderItems(client, orderId) {
  const { rows } = await client.query(
    'SELECT product_id, quantity FROM order_items WHERE order_id = $1',
    [orderId]
  );
  return sortByProduct(rows);
}

/**
 * Converts the reservation of a paid order into a sale.
 * Returns { committed: true } or { committed: false, shortfall: [...] }.
 * The caller must hold a row lock on the order (SELECT ... FOR UPDATE).
 */
async function commitOrderStock(client, order) {
  if (order.stock_state === 'committed') return { committed: true, alreadyCommitted: true };
  const items = await getOrderItems(client, order.order_id);

  if (order.stock_state === 'reserved') {
    for (const item of items) {
      await client.query(
        `UPDATE inventory
            SET stock_quantity = stock_quantity - $2,
                reserved_quantity = reserved_quantity - $2
          WHERE product_id = $1`,
        [item.product_id, item.quantity]
      );
      await logMovement(client, item.product_id, order.order_id, 'sale', -item.quantity, 'Payment verified');
    }
  } else {
    // stock_state = 'released': the order expired or was cancelled, but the
    // gateway reports a captured payment. Take stock again if it is there.
    const shortfall = [];
    for (const item of items) {
      const res = await client.query(
        `UPDATE inventory SET stock_quantity = stock_quantity - $2
          WHERE product_id = $1 AND stock_quantity - reserved_quantity >= $2`,
        [item.product_id, item.quantity]
      );
      if (res.rowCount === 0) shortfall.push(item.product_id);
      else await logMovement(client, item.product_id, order.order_id, 'sale', -item.quantity, 'Late payment after release');
    }
    if (shortfall.length) return { committed: false, shortfall };
  }
  await client.query(`UPDATE orders SET stock_state = 'committed' WHERE order_id = $1`, [order.order_id]);
  return { committed: true };
}

/**
 * Gives back the stock of an unpaid order.
 * 'reserved'  -> reserved_quantity -= qty
 * 'committed' -> stock_quantity += qty (only for old unpaid orders that an
 *                older version deducted at creation time)
 * 'released'  -> nothing to do
 */
async function releaseOrderStock(client, order, note) {
  if (order.stock_state === 'released') return;
  const items = await getOrderItems(client, order.order_id);
  for (const item of items) {
    if (order.stock_state === 'reserved') {
      await client.query(
        `UPDATE inventory SET reserved_quantity = GREATEST(reserved_quantity - $2, 0) WHERE product_id = $1`,
        [item.product_id, item.quantity]
      );
    } else {
      await client.query(
        'UPDATE inventory SET stock_quantity = stock_quantity + $2 WHERE product_id = $1',
        [item.product_id, item.quantity]
      );
    }
    await logMovement(client, item.product_id, order.order_id, 'release', item.quantity, note);
  }
  await client.query(`UPDATE orders SET stock_state = 'released' WHERE order_id = $1`, [order.order_id]);
}

/** Admin stock change. delta > 0 is a restock, delta < 0 is an adjustment. */
async function adjustStock(client, productId, delta, note) {
  const res = await client.query(
    `UPDATE inventory SET stock_quantity = stock_quantity + $2
      WHERE product_id = $1 AND stock_quantity + $2 >= reserved_quantity
      RETURNING *`,
    [productId, delta]
  );
  if (res.rowCount === 0) {
    throw new AppError(409, 'Stock cannot go below the reserved quantity or the product has no inventory row');
  }
  await logMovement(client, productId, null, delta >= 0 ? 'restock' : 'adjustment', delta, note);
  return res.rows[0];
}

module.exports = { getAvailability, reserveItems, commitOrderStock, releaseOrderStock, adjustStock, logMovement };
