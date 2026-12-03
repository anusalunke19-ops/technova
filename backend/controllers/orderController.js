/**
 * Orders (PostgreSQL "orders" + "order_items" + "payments").
 *
 * POST /api/orders builds the order from the customer's server-side cart.
 * The server reads every price from MongoDB and every stock level from
 * PostgreSQL. The request body cannot change a price or a total.
 *
 * One transaction does all of these steps, or none of them:
 *   INSERT orders -> INSERT order_items -> INSERT payments (pending)
 *   -> reserve inventory (+ stock_movements, + low-stock trigger)
 */
const { pool, withTransaction } = require('../config/postgresql');
const inventoryService = require('../services/inventoryService');
const paymentService = require('../services/paymentService');
const { buildCart, SHIPPING } = require('./cartController');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

const PAYMENT_WINDOW_MINUTES = parseInt(process.env.ORDER_PAYMENT_WINDOW_MINUTES, 10) || 30;

function parseShippingAddress(a) {
  if (!a || typeof a !== 'object') throw new AppError(400, 'Shipping address is required');
  return {
    name: v.text(a.name || a.fullName, 'Recipient name', { min: 2, max: 80 }),
    phone: v.phone(a.phone, { required: true }),
    email: a.email ? v.email(a.email) : null,
    line1: v.text(a.line1 || a.address, 'Address line 1', { min: 5, max: 200 }),
    line2: v.text(a.line2 || a.apartment, 'Address line 2', { required: false, max: 200 }),
    city: v.text(a.city, 'City', { max: 100 }),
    state: v.text(a.state, 'State', { max: 100 }),
    pincode: v.pincode(a.pincode || a.zip || a.zip_code),
    country: 'India',
  };
}

exports.createOrder = asyncHandler(async (req, res) => {
  const customerId = req.user.customer_id;
  const shippingAddress = parseShippingAddress(req.body.shippingAddress);
  const deliveryMethod = req.body.deliveryMethod === 'express' ? 'express' : 'standard';
  const requestId = req.body.clientRequestId ? v.text(req.body.clientRequestId, 'clientRequestId', { max: 64 }) : null;

  // Repeated request (double click or network retry): return the first order.
  if (requestId) {
    const { rows } = await pool.query('SELECT * FROM orders WHERE customer_id = $1 AND client_request_id = $2', [customerId, requestId]);
    if (rows.length) return res.status(200).json({ success: true, duplicate: true, order: rows[0] });
  }

  const cart = await buildCart(customerId);
  if (cart.items.length === 0) throw new AppError(400, 'Your cart is empty');
  if (cart.issues.length) throw new AppError(409, cart.issues.map((i) => i.message).join('. '), 'CART_NOT_READY');

  const subtotal = cart.subtotal;
  const shippingCost = deliveryMethod === 'express' ? SHIPPING.express : cart.shipping_options.standard;
  const totalAmount = Math.round((subtotal + shippingCost) * 100) / 100;
  const names = new Map(cart.items.map((i) => [i.productId, i.product.name]));

  let order;
  try {
    order = await withTransaction(async (client) => {
      const { rows: [created] } = await client.query(
        `INSERT INTO orders (customer_id, status, payment_status, stock_state, total_amount, subtotal, shipping_cost,
                             tax_amount, shipping_address, delivery_method, notes, expires_at, client_request_id)
         VALUES ($1, 'pending', 'pending', 'reserved', $2, $3, $4, 0, $5, $6, $7,
                 CURRENT_TIMESTAMP + ($8 || ' minutes')::interval, $9)
         RETURNING *`,
        [customerId, totalAmount, subtotal, shippingCost, JSON.stringify(shippingAddress), deliveryMethod,
          'Prices include GST', String(PAYMENT_WINDOW_MINUTES), requestId]
      );
      for (const item of cart.items) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price) VALUES ($1, $2, $3, $4, $5)`,
          [created.order_id, item.productId, item.product.name, item.quantity, item.product.price]
        );
      }
      await client.query(
        `INSERT INTO payments (order_id, amount, currency, payment_status) VALUES ($1, $2, 'INR', 'pending')`,
        [created.order_id, totalAmount]
      );
      await inventoryService.reserveItems(
        client, created.order_id,
        cart.items.map((i) => ({ product_id: i.productId, quantity: i.quantity })),
        names
      );
      return created;
    });
  } catch (err) {
    // Two parallel requests with one clientRequestId: the unique index stops the second.
    if (err.code === '23505' && requestId) {
      const { rows } = await pool.query('SELECT * FROM orders WHERE customer_id = $1 AND client_request_id = $2', [customerId, requestId]);
      if (rows.length) return res.status(200).json({ success: true, duplicate: true, order: rows[0] });
    }
    throw err;
  }

  res.status(201).json({
    success: true,
    message: `Order created. Complete the payment within ${PAYMENT_WINDOW_MINUTES} minutes.`,
    order: { ...order, items: cart.items.map((i) => ({ product_id: i.productId, product_name: i.product.name, quantity: i.quantity, unit_price: i.product.price })) },
  });
});

const ORDER_SELECT = `
  SELECT o.order_id, o.order_date, o.status, o.payment_status, o.total_amount, o.subtotal, o.shipping_cost,
         o.tax_amount, o.shipping_address, o.delivery_method, o.notes, o.expires_at, o.updated_at,
         p.payment_id, p.razorpay_order_id, p.razorpay_payment_id, p.payment_method,
         p.payment_status AS gateway_status, p.signature_verified, p.verified_at, p.failure_reason, p.currency
    FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id`;

async function attachItems(orders) {
  if (orders.length === 0) return orders;
  const { rows } = await pool.query(
    `SELECT order_id, product_id, product_name, quantity, unit_price, total_price
       FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY order_item_id`,
    [orders.map((o) => o.order_id)]
  );
  const byOrder = new Map();
  rows.forEach((r) => { if (!byOrder.has(r.order_id)) byOrder.set(r.order_id, []); byOrder.get(r.order_id).push(r); });
  return orders.map((o) => ({ ...o, items: byOrder.get(o.order_id) || [] }));
}

exports.getMyOrders = asyncHandler(async (req, res) => {
  const params = [req.user.customer_id];
  let sql = `${ORDER_SELECT} WHERE o.customer_id = $1`;
  if (req.query.status && req.query.status !== 'all') {
    params.push(String(req.query.status));
    sql += ` AND o.status = $${params.length}`;
  }
  sql += ' ORDER BY o.order_date DESC LIMIT 100';
  const { rows } = await pool.query(sql, params);
  res.json({ success: true, orders: await attachItems(rows) });
});

exports.getOrderById = asyncHandler(async (req, res) => {
  const id = v.positiveId(req.params.id, 'Order id');
  const { rows } = await pool.query(`${ORDER_SELECT} WHERE o.order_id = $1 AND o.customer_id = $2`, [id, req.user.customer_id]);
  if (rows.length === 0) throw new AppError(404, 'Order not found');
  const [order] = await attachItems(rows);
  res.json({ success: true, order });
});

/** POST /api/orders/:id/cancel  (unpaid orders only) */
exports.cancelOrder = asyncHandler(async (req, res) => {
  const id = v.positiveId(req.params.id, 'Order id');
  const result = await paymentService.cancelUnpaidOrder({ orderId: id, customerId: req.user.customer_id, reason: 'Cancelled by customer' });
  if (result.paid) return res.json({ success: true, paid: true, message: 'Razorpay reports this order as paid. The order is confirmed.' });
  res.json({ success: true, message: result.alreadyCancelled ? 'Order was already cancelled' : 'Order cancelled and stock released' });
});

exports.parseShippingAddress = parseShippingAddress;
