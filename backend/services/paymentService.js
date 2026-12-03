/**
 * Razorpay payment business logic (TEST MODE).
 *
 * Both the checkout callback (/api/payments/razorpay/verify) and the webhook
 * (/api/payments/webhook) call finalizeSuccessfulPayment(). The function
 * locks the order and payment rows with SELECT ... FOR UPDATE. A second call
 * for the same payment finds payment_status = 'completed' and changes
 * nothing. This prevents duplicate payment rows and double stock deduction.
 */
const { withTransaction, pool } = require('../config/postgresql');
const razorpayConfig = require('../config/razorpay');
const inventoryService = require('./inventoryService');
const Product = require('../models/mongo/Product');
const { AppError } = require('../middleware/errorHandler');

const toPaise = (rupees) => Math.round(parseFloat(rupees) * 100);

function requireGateway() {
  if (!razorpayConfig.isConfigured) {
    throw new AppError(503, `Payment gateway is not configured: ${razorpayConfig.configError}`, 'GATEWAY_NOT_CONFIGURED');
  }
  return razorpayConfig.razorpay;
}

/**
 * Keeps only non-sensitive gateway fields. Card numbers, CVV, VPA, e-mail
 * and phone are never stored.
 */
function sanitizeGatewayPayment(p) {
  if (!p) return null;
  return {
    id: p.id,
    entity: p.entity,
    order_id: p.order_id,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    method: p.method,
    captured: p.captured,
    bank: p.bank || null,
    wallet: p.wallet || null,
    card: p.card ? { network: p.card.network, type: p.card.type, issuer: p.card.issuer || null, international: p.card.international } : null,
    acquirer_data: p.acquirer_data ? { rrn: p.acquirer_data.rrn || null, upi_transaction_id: p.acquirer_data.upi_transaction_id || null } : null,
    fee: p.fee ?? null,
    tax: p.tax ?? null,
    error_code: p.error_code || null,
    error_description: p.error_description || null,
    error_reason: p.error_reason || null,
    created_at: p.created_at,
  };
}

async function fetchGatewayPayment(razorpayPaymentId) {
  const rz = requireGateway();
  try {
    return await rz.payments.fetch(razorpayPaymentId);
  } catch (err) {
    const status = err.statusCode === 400 || err.statusCode === 404 ? 400 : 502;
    throw new AppError(status, `Razorpay could not confirm payment ${razorpayPaymentId}: ${err.error?.description || err.message}`, 'GATEWAY_LOOKUP_FAILED');
  }
}

/** Captures an authorized payment. Razorpay accounts normally auto-capture. */
async function ensureCaptured(gatewayPayment) {
  if (gatewayPayment.status === 'captured') return gatewayPayment;
  if (gatewayPayment.status !== 'authorized') {
    throw new AppError(400, `Payment status at Razorpay is "${gatewayPayment.status}", not captured`, 'PAYMENT_NOT_CAPTURED');
  }
  const rz = requireGateway();
  try {
    return await rz.payments.capture(gatewayPayment.id, gatewayPayment.amount, gatewayPayment.currency);
  } catch (err) {
    // A parallel request (for example the webhook) may have captured it already.
    const latest = await fetchGatewayPayment(gatewayPayment.id);
    if (latest.status === 'captured') return latest;
    throw new AppError(502, `Razorpay capture failed: ${err.error?.description || err.message}`, 'CAPTURE_FAILED');
  }
}

async function lockOrderAndPayment(client, { orderId, razorpayOrderId }) {
  let paymentRow;
  if (orderId) {
    ({ rows: [paymentRow] } = await client.query('SELECT * FROM payments WHERE order_id = $1 FOR UPDATE', [orderId]));
  } else {
    ({ rows: [paymentRow] } = await client.query('SELECT * FROM payments WHERE razorpay_order_id = $1 FOR UPDATE', [razorpayOrderId]));
  }
  if (!paymentRow) throw new AppError(404, 'No payment record exists for this order', 'PAYMENT_NOT_FOUND');
  const { rows: [order] } = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [paymentRow.order_id]);
  return { order, paymentRow };
}

/**
 * Marks a payment as completed after verification.
 * gatewayPayment must come from Razorpay (API fetch or signed webhook).
 * verifiedBy = 'checkout_signature' or 'webhook_signature'.
 */
async function finalizeSuccessfulPayment({ orderId, razorpayOrderId, gatewayPayment, signature, verifiedBy }) {
  const result = await withTransaction(async (client) => {
    const { order, paymentRow } = await lockOrderAndPayment(client, { orderId, razorpayOrderId });

    if (paymentRow.payment_status === 'completed') {
      if (paymentRow.razorpay_payment_id !== gatewayPayment.id) {
        // A second captured payment for an order that is already paid.
        console.error(`Order ${order.order_id} is already paid by ${paymentRow.razorpay_payment_id}. Extra payment ${gatewayPayment.id} needs a manual refund.`);
      }
      return { alreadyProcessed: true, order, payment: paymentRow };
    }

    // Cross-checks: the payment must belong to this Razorpay order and amount.
    if (!paymentRow.razorpay_order_id || paymentRow.razorpay_order_id !== gatewayPayment.order_id) {
      throw new AppError(400, 'Payment does not belong to this order', 'ORDER_MISMATCH');
    }
    if (razorpayOrderId && razorpayOrderId !== paymentRow.razorpay_order_id) {
      throw new AppError(400, 'Razorpay order id does not match the stored order', 'ORDER_MISMATCH');
    }
    if (gatewayPayment.amount !== toPaise(order.total_amount) || gatewayPayment.currency !== (paymentRow.currency || 'INR')) {
      throw new AppError(400, 'Paid amount does not match the order total', 'AMOUNT_MISMATCH');
    }
    if (gatewayPayment.status !== 'captured') {
      throw new AppError(400, `Payment is "${gatewayPayment.status}", not captured`, 'PAYMENT_NOT_CAPTURED');
    }

    const stock = await inventoryService.commitOrderStock(client, order);
    const needsRefund = !stock.committed;

    await client.query(
      `UPDATE payments SET
          payment_status      = 'completed',
          razorpay_payment_id = $2,
          razorpay_signature  = COALESCE($3, razorpay_signature),
          payment_reference   = $2,
          payment_method      = $4,
          signature_verified  = TRUE,
          verified_at         = CURRENT_TIMESTAMP,
          payment_date        = CURRENT_TIMESTAMP,
          failure_reason      = $5,
          gateway_response    = $6,
          metadata            = COALESCE(metadata, '{}'::jsonb) || $7::jsonb
        WHERE payment_id = $1`,
      [
        paymentRow.payment_id,
        gatewayPayment.id,
        signature || null,
        gatewayPayment.method || null,
        needsRefund ? `Stock unavailable after late payment: ${stock.shortfall.join(', ')}. Manual refund required.` : null,
        JSON.stringify(sanitizeGatewayPayment(gatewayPayment)),
        JSON.stringify({ verified_by: verifiedBy }),
      ]
    );

    await client.query(
      `UPDATE orders SET status = $2, payment_status = 'paid',
              notes = CASE WHEN $3::text IS NULL THEN notes ELSE $3::text END
        WHERE order_id = $1`,
      [order.order_id, needsRefund ? 'cancelled' : 'processing', needsRefund ? 'Paid after the reservation expired. Stock not available. Refund required.' : null]
    );

    // The customer bought these products. Remove them from the cart.
    const { rows: items } = await client.query('SELECT product_id, quantity FROM order_items WHERE order_id = $1', [order.order_id]);
    await client.query(
      'DELETE FROM cart_items WHERE customer_id = $1 AND product_id = ANY($2::varchar[])',
      [order.customer_id, items.map((i) => i.product_id)]
    );

    return { alreadyProcessed: false, order, items, needsRefund };
  });

  if (!result.alreadyProcessed && !result.needsRefund) {
    // Popularity counter in MongoDB. PostgreSQL stays the source of truth,
    // so a failure here is logged and does not undo the payment.
    try {
      await Product.bulkWrite(result.items.map((i) => ({
        updateOne: { filter: { product_id: i.product_id }, update: { $inc: { sold_count: i.quantity } } },
      })));
    } catch (err) {
      console.error(`sold_count update failed for order ${result.order.order_id}:`, err.message);
    }
  }
  return result;
}

/** Records a failed attempt. The order stays pending so that the customer can retry. */
async function recordPaymentFailure({ orderId, razorpayOrderId, gatewayPayment, reason }) {
  return withTransaction(async (client) => {
    const { order, paymentRow } = await lockOrderAndPayment(client, { orderId, razorpayOrderId });
    if (paymentRow.payment_status === 'completed') return { ignored: true, reason: 'already completed' };
    if (gatewayPayment && paymentRow.razorpay_order_id !== gatewayPayment.order_id) {
      throw new AppError(400, 'Payment does not belong to this order', 'ORDER_MISMATCH');
    }
    await client.query(
      `UPDATE payments SET payment_status = 'failed', failure_reason = $2,
              gateway_response = COALESCE($3::jsonb, gateway_response)
        WHERE payment_id = $1`,
      [paymentRow.payment_id, String(reason || 'Payment failed').slice(0, 500), gatewayPayment ? JSON.stringify(sanitizeGatewayPayment(gatewayPayment)) : null]
    );
    if (order.status === 'pending') {
      await client.query(`UPDATE orders SET payment_status = 'failed' WHERE order_id = $1`, [order.order_id]);
    }
    return { ignored: false };
  });
}

/**
 * Looks for a captured payment on the Razorpay order before a cancel or an
 * expiry. Returns the captured payment, or null.
 */
async function findCapturedGatewayPayment(razorpayOrderId) {
  if (!razorpayOrderId || !razorpayConfig.isConfigured) return null;
  const list = await razorpayConfig.razorpay.orders.fetchPayments(razorpayOrderId);
  const items = (list && list.items) || [];
  return items.find((p) => p.status === 'captured') || items.find((p) => p.status === 'authorized') || null;
}

/**
 * Cancels an unpaid order and releases its stock.
 * customerId = null means a system call (expiry job or admin).
 */
async function cancelUnpaidOrder({ orderId, customerId, reason }) {
  // 1. Ask Razorpay first. A payment can succeed after the modal closes.
  const { rows: [pre] } = await pool.query(
    `SELECT o.order_id, o.customer_id, p.razorpay_order_id, p.payment_status
       FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id WHERE o.order_id = $1`,
    [orderId]
  );
  if (!pre || (customerId !== null && pre.customer_id !== customerId)) throw new AppError(404, 'Order not found');
  if (pre.payment_status !== 'completed' && pre.razorpay_order_id) {
    const captured = await findCapturedGatewayPayment(pre.razorpay_order_id);
    if (captured) {
      const ready = await ensureCaptured(captured);
      await finalizeSuccessfulPayment({ orderId, gatewayPayment: ready, verifiedBy: 'gateway_reconciliation' });
      return { cancelled: false, paid: true };
    }
  }

  // 2. No captured payment. Cancel and release stock in one transaction.
  return withTransaction(async (client) => {
    const { rows: [order] } = await client.query('SELECT * FROM orders WHERE order_id = $1 FOR UPDATE', [orderId]);
    const { rows: [payment] } = await client.query('SELECT * FROM payments WHERE order_id = $1 FOR UPDATE', [orderId]);
    if (payment && payment.payment_status === 'completed') {
      throw new AppError(409, 'This order is paid. A paid order cannot be cancelled here.', 'ALREADY_PAID');
    }
    if (order.status === 'cancelled') return { cancelled: true, alreadyCancelled: true };
    if (order.status !== 'pending') {
      throw new AppError(409, `An order with status "${order.status}" cannot be cancelled`, 'INVALID_STATUS');
    }
    await inventoryService.releaseOrderStock(client, order, reason);
    await client.query(
      `UPDATE orders SET status = 'cancelled', payment_status = 'cancelled', notes = $2 WHERE order_id = $1`,
      [orderId, reason]
    );
    if (payment) {
      await client.query(
        `UPDATE payments SET payment_status = 'cancelled', failure_reason = COALESCE(failure_reason, $2) WHERE payment_id = $1`,
        [payment.payment_id, reason]
      );
    }
    return { cancelled: true };
  });
}

/** Cancels reserved orders whose payment window has passed. */
async function expireStaleOrders() {
  const { rows } = await pool.query(
    `SELECT order_id FROM orders
      WHERE stock_state = 'reserved' AND status = 'pending'
        AND expires_at IS NOT NULL AND expires_at < CURRENT_TIMESTAMP
      ORDER BY order_id LIMIT 50`
  );
  for (const { order_id: orderId } of rows) {
    try {
      const r = await cancelUnpaidOrder({ orderId, customerId: null, reason: 'Payment window expired. Reserved stock released.' });
      console.log(`Order ${orderId}: ${r.paid ? 'payment found at Razorpay, order confirmed' : 'expired and released'}`);
    } catch (err) {
      console.error(`Expiry check for order ${orderId} failed:`, err.message);
    }
  }
  return rows.length;
}

module.exports = {
  toPaise,
  requireGateway,
  sanitizeGatewayPayment,
  fetchGatewayPayment,
  ensureCaptured,
  finalizeSuccessfulPayment,
  recordPaymentFailure,
  cancelUnpaidOrder,
  expireStaleOrders,
};
