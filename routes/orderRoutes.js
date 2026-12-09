const express = require('express');
const router = express.Router();
const {
  createOrder,
  getMyOrders,
  getAllOrders,
  getOrderById,
  updateOrder,
  updateOrderStatus,
  cancelOrder,
  deleteOrder,
} = require('../controllers/orderController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

// Placing and tracking orders: signed-in customers (user) and admins. Guests must log in first.
router.post('/', protect, restrictTo('user', 'admin'), createOrder);
router.get('/my', protect, restrictTo('user', 'admin'), getMyOrders);

// Admin order management
router.get('/', protect, restrictTo('admin'), getAllOrders);
router.patch('/:id/status', protect, restrictTo('admin'), updateOrderStatus);
router.delete('/:id', protect, restrictTo('admin'), deleteOrder);

// Single-order routes (ownership enforced in the controller)
router.get('/:id', protect, getOrderById);
router.put('/:id', protect, updateOrder);
router.patch('/:id/cancel', protect, restrictTo('user', 'admin'), cancelOrder);

module.exports = router;
