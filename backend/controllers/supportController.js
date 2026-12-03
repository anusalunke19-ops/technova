/**
 * Help centre: contact messages, return requests and order tracking.
 * Messages and return requests are stored in PostgreSQL "support_tickets".
 */
const { pool } = require('../config/postgresql');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

exports.submitSupport = asyncHandler(async (req, res) => {
  const name = v.text(req.body.name, 'Name', { required: false, max: 80 });
  const email = v.email(req.body.email);
  const subject = v.text(req.body.subject, 'Subject', { required: false, max: 200 });
  const message = v.text(req.body.message, 'Message', { min: 10, max: 4000 });
  const { rows: [t] } = await pool.query(
    `INSERT INTO support_tickets (customer_id, ticket_type, name, email, subject, message)
     VALUES ($1, 'contact', $2, $3, $4, $5) RETURNING ticket_id, created_at`,
    [req.user?.customer_id || null, name, email, subject, message]
  );
  res.status(201).json({ success: true, message: 'Message received. Ticket created.', reference: `SUP-${t.ticket_id}` });
});

/** Return request. The customer must be signed in and own a delivered or shipped order. */
exports.submitReturn = asyncHandler(async (req, res) => {
  if (!req.user) throw new AppError(401, 'Sign in to request a return');
  const orderId = v.positiveId(req.body.order_id, 'Order id');
  const reason = v.text(req.body.reason, 'Reason', { max: 200 });
  const details = v.text(req.body.details, 'Details', { required: false, max: 2000 });

  const { rows } = await pool.query(
    'SELECT o.status, c.email, c.name FROM orders o JOIN customers c ON c.customer_id = o.customer_id WHERE o.order_id = $1 AND o.customer_id = $2',
    [orderId, req.user.customer_id]
  );
  if (rows.length === 0) throw new AppError(404, 'Order not found in your account');
  if (!['delivered', 'shipped'].includes(rows[0].status)) {
    throw new AppError(409, `A return needs a shipped or delivered order. This order is ${rows[0].status}.`);
  }
  const { rows: [t] } = await pool.query(
    `INSERT INTO support_tickets (customer_id, order_id, ticket_type, name, email, subject, message)
     VALUES ($1, $2, 'return', $3, $4, $5, $6) RETURNING ticket_id`,
    [req.user.customer_id, orderId, rows[0].name, rows[0].email, reason, details || reason]
  );
  res.status(201).json({ success: true, message: 'Return request submitted.', reference: `RET-${t.ticket_id}` });
});

/** GET /api/support/track/:orderId?email=...  The email must match the order. */
exports.trackOrder = asyncHandler(async (req, res) => {
  const orderId = v.positiveId(req.params.orderId, 'Order id');
  const email = v.email(req.query.email);
  const { rows } = await pool.query(
    `SELECT o.order_id, o.status, o.payment_status, o.order_date, o.updated_at, o.total_amount, o.delivery_method
       FROM orders o JOIN customers c ON c.customer_id = o.customer_id
      WHERE o.order_id = $1 AND LOWER(c.email) = $2`,
    [orderId, email]
  );
  if (rows.length === 0) throw new AppError(404, 'No order matches this order number and email');
  res.json({ success: true, order: rows[0] });
});
