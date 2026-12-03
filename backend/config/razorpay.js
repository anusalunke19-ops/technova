/**
 * Razorpay configuration (TEST MODE ONLY).
 *
 * The key secret and the webhook secret stay on the server. The frontend
 * receives only the public key id.
 */
const Razorpay = require('razorpay');
const crypto = require('crypto');

const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const currency = process.env.RAZORPAY_CURRENCY || 'INR';

const PLACEHOLDER = /your|placeholder|here|xxxx/i;

let configError = null;
if (!keyId || !keySecret) {
  configError = 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not set in backend/.env';
} else if (PLACEHOLDER.test(keyId) || PLACEHOLDER.test(keySecret)) {
  configError = 'RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET still contains a placeholder value';
} else if (!keyId.startsWith('rzp_test_')) {
  // This project accepts only Test Mode keys. No real money can move.
  configError = 'RAZORPAY_KEY_ID must be a Test Mode key (it must start with "rzp_test_")';
}

const isConfigured = configError === null;
const razorpay = isConfigured ? new Razorpay({ key_id: keyId, key_secret: keySecret }) : null;

if (isConfigured) {
  console.log(`Razorpay SDK ready in TEST mode (key ${keyId.slice(0, 12)}...).`);
} else {
  console.warn(`Razorpay is not configured: ${configError}. Payment routes return HTTP 503.`);
}

function safeEqualHex(expectedHex, receivedHex) {
  const a = Buffer.from(String(expectedHex), 'utf8');
  const b = Buffer.from(String(receivedHex || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Checkout signature check.
 * signature = HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, key_secret)
 */
function verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (!keySecret) throw new Error('Razorpay key secret is not configured on the server');
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');
  return safeEqualHex(expected, razorpay_signature);
}

/**
 * Webhook signature check.
 * signature = HMAC_SHA256(raw request body, webhook_secret)
 */
function verifyWebhookSignature(rawBody, signature) {
  if (!webhookSecret) throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured on the server');
  if (!rawBody || !signature) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

module.exports = {
  razorpay,
  isConfigured,
  configError,
  hasWebhookSecret: Boolean(webhookSecret) && !PLACEHOLDER.test(webhookSecret),
  getKeyId: () => keyId,
  getCurrency: () => currency,
  getMode: () => 'test',
  verifyPaymentSignature,
  verifyWebhookSignature,
};
