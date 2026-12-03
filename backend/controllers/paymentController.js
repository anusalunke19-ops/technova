/**
 * Razorpay Test Mode payment API.
 *
 * Flow:
 *  1. POST /api/orders                       -> PostgreSQL order (pending, stock reserved)
 *  2. POST /api/payments/razorpay/create-order -> Razorpay order (Node SDK), amount from PostgreSQL
 *  3. Browser opens Razorpay Checkout and the customer pays with a test method
 *  4. POST /api/payments/razorpay/verify     -> HMAC SHA256 signature check
 *                                              + payment fetched from the Razorpay API
 *                                              + one transaction: payment, order, inventory
 *  5. POST /api/payments/webhook             -> the same finalisation for server-to-server events
 */
const { pool } = require('../config/postgresql');
const razorpayConfig = require('../config/razorpay');
const paymentService = require('../services/paymentService');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

/** GET /api/payments/config  (public key id only, never the secret) */
exports.getPaymentConfig = (req, res) => {
  res.json({
    success: true,
    key_id: razorpayConfig.isConfigured ? razorpayConfig.getKeyId() : null,
    currency: razorpayConfig.getCurrency(),
    mode: 'test',
    isConfigured: razorpayConfig.isConfigured,
    message: razorpayConfig.isConfigured ? 'Razorpay Test Mode' : razorpayConfig.configError,
  });
};

async function loadOwnedOrder(orderId, customerId) {
  const { rows } = await pool.query(
    `SELECT o.*, p.payment_id, p.razorpay_order_id, p.payment_status AS gateway_status, p.currency
       FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id
      WHERE o.order_id = $1 AND o.customer_id = $2`,
    [orderId, customerId]
  );
  if (rows.length === 0) throw new AppError(404, 'Order not found');
  return rows[0];
}

/** POST /api/payments/razorpay/create-order  { order_id } */
exports.createRazorpayOrder = asyncHandler(async (req, res) => {
  const rz = paymentService.requireGateway();
  const orderId = v.positiveId(req.body.order_id, 'Order id');
  const order = await loadOwnedOrder(orderId, req.user.customer_id);

  if (order.payment_status === 'paid') throw new AppError(409, 'This order is already paid', 'ALREADY_PAID');
  if (order.status !== 'pending') throw new AppError(409, `This order is ${order.status}. It cannot be paid.`, 'INVALID_STATUS');
  if (order.expires_at && new Date(order.expires_at) < new Date()) {
    await paymentService.cancelUnpaidOrder({ orderId, customerId: null, reason: 'Payment window expired. Reserved stock released.' });
    throw new AppError(410, 'The payment window for this order has expired. Place the order again.', 'ORDER_EXPIRED');
  }

  const amount = paymentService.toPaise(order.total_amount);
  const currency = order.currency || razorpayConfig.getCurrency();

  // Reuse the Razorpay order if one exists. A second click must not create a second gateway order.
  let razorpayOrderId = order.razorpay_order_id;
  if (!razorpayOrderId) {
    let rzOrder;
    try {
      rzOrder = await rz.orders.create({
        amount,
        currency,
        receipt: `TN-ORDER-${order.order_id}`,
        notes: { technova_order_id: String(order.order_id), customer_id: String(req.user.customer_id) },
      });
    } catch (err) {
      throw new AppError(502, `Razorpay order creation failed: ${err.error?.description || err.message}`, 'GATEWAY_ERROR');
    }
    // Store it only if no other request stored one first.
    const { rows } = await pool.query(
      `UPDATE payments SET razorpay_order_id = $2, payment_status = 'created', payment_method = 'razorpay',
              gateway_response = $3
        WHERE order_id = $1 AND razorpay_order_id IS NULL
        RETURNING razorpay_order_id`,
      [order.order_id, rzOrder.id, JSON.stringify({ order: { id: rzOrder.id, amount: rzOrder.amount, currency: rzOrder.currency, receipt: rzOrder.receipt, status: rzOrder.status, created_at: rzOrder.created_at } })]
    );
    if (rows.length) {
      razorpayOrderId = rzOrder.id;
    } else {
      const { rows: [p] } = await pool.query('SELECT razorpay_order_id FROM payments WHERE order_id = $1', [order.order_id]);
      razorpayOrderId = p.razorpay_order_id;
    }
  }

  const { rows: [customer] } = await pool.query('SELECT name, email, phone FROM customers WHERE customer_id = $1', [req.user.customer_id]);
  const secondsLeft = order.expires_at ? Math.floor((new Date(order.expires_at) - Date.now()) / 1000) : 900;
  res.json({
    success: true,
    order_id: order.order_id,
    razorpay_order_id: razorpayOrderId,
    amount,
    currency,
    key_id: razorpayConfig.getKeyId(),
    // Close Checkout before the stock reservation ends (Razorpay minimum is 120 s)
    timeout: Math.max(120, Math.min(900, secondsLeft - 60)),
    prefill: { name: customer?.name || '', email: customer?.email || '', contact: customer?.phone || '' },
  });
});

/** POST /api/payments/razorpay/verify */
exports.verifyRazorpayPayment = asyncHandler(async (req, res) => {
  paymentService.requireGateway();
  const orderId = v.positiveId(req.body.order_id, 'Order id');
  const { razorpay_order_id: rzOrderId, razorpay_payment_id: rzPaymentId, razorpay_signature: signature } = req.body;
  if (!rzOrderId || !rzPaymentId || !signature) throw new AppError(400, 'razorpay_order_id, razorpay_payment_id and razorpay_signature are required');

  const order = await loadOwnedOrder(orderId, req.user.customer_id);
  if (order.razorpay_order_id !== rzOrderId) throw new AppError(400, 'This Razorpay order does not belong to this TECHNOVA order', 'ORDER_MISMATCH');

  // Duplicate callback for a payment that is already verified
  const { rows: [existing] } = await pool.query('SELECT payment_status, razorpay_payment_id FROM payments WHERE order_id = $1', [orderId]);
  if (existing.payment_status === 'completed' && existing.razorpay_payment_id === rzPaymentId) {
    return res.json({ success: true, duplicate: true, message: 'Payment already verified', order_id: orderId, payment_id: rzPaymentId, status: 'completed' });
  }

  // 1. Signature check (HMAC SHA256 with the key secret)
  if (!razorpayConfig.verifyPaymentSignature({ razorpay_order_id: rzOrderId, razorpay_payment_id: rzPaymentId, razorpay_signature: signature })) {
    await pool.query(
      `UPDATE payments SET failure_reason = 'Invalid checkout signature', signature_verified = FALSE,
              payment_status = CASE WHEN payment_status = 'completed' THEN payment_status ELSE 'failed' END,
              metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('last_invalid_signature_at', NOW())
        WHERE order_id = $1`,
      [orderId]
    );
    await pool.query(`UPDATE orders SET payment_status = 'failed' WHERE order_id = $1 AND payment_status = 'pending'`, [orderId]);
    throw new AppError(400, 'Payment signature is not valid. The payment was not accepted.', 'INVALID_SIGNATURE');
  }

  // 2. Ask Razorpay for the payment. The browser could lie about it.
  let gatewayPayment = await paymentService.fetchGatewayPayment(rzPaymentId);
  if (gatewayPayment.order_id !== rzOrderId) throw new AppError(400, 'Payment does not belong to this order', 'ORDER_MISMATCH');
  if (gatewayPayment.status === 'failed') {
    await paymentService.recordPaymentFailure({ orderId, gatewayPayment, reason: gatewayPayment.error_description || 'Payment failed' });
    throw new AppError(402, gatewayPayment.error_description || 'Payment failed at Razorpay', 'PAYMENT_FAILED');
  }
  gatewayPayment = await paymentService.ensureCaptured(gatewayPayment);

  // 3. One transaction: payment row, order status, inventory, cart
  const result = await paymentService.finalizeSuccessfulPayment({
    orderId, razorpayOrderId: rzOrderId, gatewayPayment, signature, verifiedBy: 'checkout_signature',
  });

  res.json({
    success: true,
    duplicate: result.alreadyProcessed,
    message: result.needsRefund
      ? 'Payment received, but the stock was released before payment. The order needs a refund.'
      : 'Payment verified. Your order is confirmed.',
    order_id: orderId,
    payment_id: rzPaymentId,
    method: gatewayPayment.method,
    status: 'completed',
  });
});

/**
 * POST /api/payments/razorpay/failure
 * The Checkout "payment.failed" event. The order stays pending, so the
 * customer can try again in the same Checkout window.
 */
exports.reportPaymentFailure = asyncHandler(async (req, res) => {
  const orderId = v.positiveId(req.body.order_id, 'Order id');
  const order = await loadOwnedOrder(orderId, req.user.customer_id);
  let gatewayPayment = null;
  const paymentId = req.body.razorpay_payment_id;
  if (paymentId && razorpayConfig.isConfigured) {
    // Confirm the failure with Razorpay. Do not trust the browser.
    gatewayPayment = await paymentService.fetchGatewayPayment(String(paymentId));
    if (gatewayPayment.order_id !== order.razorpay_order_id) throw new AppError(400, 'Payment does not belong to this order', 'ORDER_MISMATCH');
    if (gatewayPayment.status !== 'failed') return res.json({ success: true, recorded: false, message: `Razorpay status is "${gatewayPayment.status}"` });
  }
  const reason = gatewayPayment?.error_description || v.text(req.body.reason, 'Reason', { required: false, max: 300 }) || 'Payment failed';
  const r = await paymentService.recordPaymentFailure({ orderId, gatewayPayment, reason });
  res.json({ success: true, recorded: !r.ignored, message: 'Payment failure recorded. You can try again.' });
});

/** POST /api/payments/razorpay/cancel  (Checkout closed without payment) */
exports.cancelRazorpayPayment = asyncHandler(async (req, res) => {
  const orderId = v.positiveId(req.body.order_id, 'Order id');
  const result = await paymentService.cancelUnpaidOrder({ orderId, customerId: req.user.customer_id, reason: 'Checkout closed by customer' });
  if (result.paid) return res.json({ success: true, paid: true, message: 'Razorpay reports a successful payment. Your order is confirmed.' });
  res.json({ success: true, cancelled: true, message: 'Payment cancelled. The reserved stock was released.' });
});

/**
 * POST /api/payments/webhook
 * Razorpay calls this URL. The X-Razorpay-Signature header is an HMAC of
 * the raw body with RAZORPAY_WEBHOOK_SECRET. The X-Razorpay-Event-Id
 * header makes a repeated delivery a no-op.
 */
exports.handleRazorpayWebhook = asyncHandler(async (req, res) => {
  if (!razorpayConfig.hasWebhookSecret) {
    return res.status(503).json({ success: false, message: 'RAZORPAY_WEBHOOK_SECRET is not configured' });
  }
  const signature = req.headers['x-razorpay-signature'];
  if (!razorpayConfig.verifyWebhookSignature(req.rawBody, signature)) {
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
  }

  const event = req.body.event;
  const paymentEntity = req.body.payload?.payment?.entity;
  const rzOrderId = paymentEntity?.order_id || req.body.payload?.order?.entity?.id || null;
  const eventId = req.headers['x-razorpay-event-id'] || `${event}:${paymentEntity?.id || rzOrderId}`;

  const { rowCount } = await pool.query(
    `INSERT INTO payment_webhook_events (event_id, event_type, razorpay_order_id) VALUES ($1, $2, $3)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, event, rzOrderId]
  );
  if (rowCount === 0) return res.json({ status: 'duplicate' });

  const { rows: [known] } = rzOrderId
    ? await pool.query('SELECT order_id FROM payments WHERE razorpay_order_id = $1', [rzOrderId])
    : { rows: [] };
  if (!known) return res.json({ status: 'ignored', reason: 'unknown order' });

  try {
    if ((event === 'payment.captured' || event === 'order.paid') && paymentEntity) {
      await paymentService.finalizeSuccessfulPayment({ orderId: known.order_id, razorpayOrderId: rzOrderId, gatewayPayment: paymentEntity, verifiedBy: 'webhook_signature' });
    } else if (event === 'payment.authorized' && paymentEntity) {
      const captured = await paymentService.ensureCaptured(paymentEntity);
      await paymentService.finalizeSuccessfulPayment({ orderId: known.order_id, razorpayOrderId: rzOrderId, gatewayPayment: captured, verifiedBy: 'webhook_signature' });
    } else if (event === 'payment.failed' && paymentEntity) {
      await paymentService.recordPaymentFailure({ orderId: known.order_id, gatewayPayment: paymentEntity, reason: paymentEntity.error_description });
    }
  } catch (err) {
    // Remove the event row, so that the next Razorpay retry runs again.
    await pool.query('DELETE FROM payment_webhook_events WHERE event_id = $1', [eventId]);
    throw err;
  }
  res.json({ status: 'ok' });
});

/** GET /api/payments  -> payment history of the signed-in customer */
exports.getMyPayments = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.payment_id, p.order_id, p.razorpay_order_id, p.razorpay_payment_id, p.amount, p.currency,
            p.payment_method, p.payment_status, p.signature_verified, p.failure_reason, p.verified_at, p.created_at,
            o.status AS order_status
       FROM payments p JOIN orders o ON o.order_id = p.order_id
      WHERE o.customer_id = $1
      ORDER BY p.created_at DESC LIMIT 100`,
    [req.user.customer_id]
  );
  res.json({ success: true, payments: rows });
});

/** GET /api/payments/:orderId */
exports.getPaymentByOrderId = asyncHandler(async (req, res) => {
  const orderId = v.positiveId(req.params.orderId, 'Order id');
  const { rows } = await pool.query(
    `SELECT p.payment_id, p.order_id, p.razorpay_order_id, p.razorpay_payment_id, p.amount, p.currency,
            p.payment_method, p.payment_status, p.signature_verified, p.failure_reason, p.verified_at, p.created_at
       FROM payments p JOIN orders o ON o.order_id = p.order_id
      WHERE p.order_id = $1 AND o.customer_id = $2`,
    [orderId, req.user.customer_id]
  );
  if (rows.length === 0) throw new AppError(404, 'Payment record not found');
  res.json({ success: true, payment: rows[0] });
});
