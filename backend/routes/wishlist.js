const express = require('express');
const c = require('../controllers/wishlistController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);
router.get('/', c.getWishlist);
router.post('/', c.addToWishlist);
router.post('/:productId/move-to-cart', c.moveToCart);
router.delete('/:productId', c.removeFromWishlist);
module.exports = router;
