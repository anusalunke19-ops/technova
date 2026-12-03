const express = require('express');
const c = require('../controllers/customerController');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);
router.get('/profile', c.getProfile);
router.put('/profile', c.updateProfile);
router.put('/password', c.changePassword);
module.exports = router;
