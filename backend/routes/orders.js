const express = require('express');
const c = require('../controllers/orderController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);
router.post('/', c.createOrder);
router.get('/', c.getMyOrders);
router.get('/:id', c.getOrderById);
router.post('/:id/cancel', c.cancelOrder);
module.exports = router;
