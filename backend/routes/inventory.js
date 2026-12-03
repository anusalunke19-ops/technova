const express = require('express');
const c = require('../controllers/inventoryController');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const admin = [authenticateToken, requireAdmin];
router.get('/', admin, c.getInventory);
router.get('/alerts', admin, c.getLowStockAlerts);
router.get('/:productId/movements', admin, c.getStockMovements);
router.put('/:productId', admin, c.updateInventory);
router.get('/:productId', c.getInventoryByProductId);
module.exports = router;
