const express = require('express');
const c = require('../controllers/productController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.get('/', c.getProducts);
router.get('/search', c.searchProducts);
router.get('/home', c.getHomeSections);
router.get('/featured', c.getFeaturedProducts);
router.get('/compare', c.compareProducts);
router.get('/category/:slug', c.getProductsByCategory);
router.get('/:id', c.getProductById);
router.post('/:id/reviews', authenticateToken, c.addReview);
module.exports = router;
