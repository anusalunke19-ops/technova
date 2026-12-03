const express = require('express');
const c = require('../controllers/adminController');
const inv = require('../controllers/inventoryController');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

// Every route in this file needs a signed-in customer with role = 'admin'.
const router = express.Router();
router.use(authenticateToken, requireAdmin);

router.get('/stats', c.getStats);
router.get('/consistency', c.consistencyReport);

router.get('/products', c.listProducts);
router.post('/products', c.createProduct);
router.put('/products/:productId', c.updateProduct);
router.delete('/products/:productId', c.deactivateProduct);

router.get('/categories', c.listCategories);
router.post('/categories', c.upsertCategory);
router.put('/categories/:slug', c.upsertCategory);

router.get('/orders', c.listOrders);
router.put('/orders/:id/status', c.updateOrderStatus);
router.get('/customers', c.listCustomers);
router.get('/payments', c.listPayments);
router.get('/tickets', c.listTickets);

router.get('/inventory', inv.getInventory);
router.put('/inventory/:productId', inv.updateInventory);
router.get('/inventory/:productId/movements', inv.getStockMovements);
router.get('/alerts', inv.getLowStockAlerts);
module.exports = router;
