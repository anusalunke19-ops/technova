const express = require('express');
const c = require('../controllers/paymentController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
// Public: Razorpay key id only (never the secret)
router.get('/config', c.getPaymentConfig);
// Public: Razorpay server-to-server calls, protected by the webhook HMAC signature
router.post('/webhook', c.handleRazorpayWebhook);

router.post('/razorpay/create-order', authenticateToken, c.createRazorpayOrder);
router.post('/razorpay/verify', authenticateToken, c.verifyRazorpayPayment);
router.post('/razorpay/failure', authenticateToken, c.reportPaymentFailure);
router.post('/razorpay/cancel', authenticateToken, c.cancelRazorpayPayment);
router.get('/', authenticateToken, c.getMyPayments);
router.get('/:orderId', authenticateToken, c.getPaymentByOrderId);
module.exports = router;
