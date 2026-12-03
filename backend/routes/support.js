const express = require('express');
const c = require('../controllers/supportController');
const { optionalAuth } = require('../middleware/auth');

const router = express.Router();
router.post('/contact', optionalAuth, c.submitSupport);
router.post('/returns', optionalAuth, c.submitReturn);
router.get('/track/:orderId', c.trackOrder);
module.exports = router;
