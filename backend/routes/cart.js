const express = require('express');
const c = require('../controllers/cartController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);
router.get('/', c.getCart);
router.post('/', c.addToCart);
router.post('/merge', c.mergeCart);
router.put('/:productId', c.updateCartItem);
router.delete('/:productId', c.removeFromCart);
router.delete('/', c.clearCart);
module.exports = router;
