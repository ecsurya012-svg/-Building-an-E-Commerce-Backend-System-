const express = require('express');
const router = express.Router();
const {
  updateMyProfile,
  getMyProfile,
  getAllUsers,
  getUserById,
  createUser,
  updateUser,
  deleteUser,
} = require('../controllers/userProfile');
const { protect, restrictTo } = require('../middleware/authMiddleware');

// Own-profile routes must be registered BEFORE /:id so "profile" is not parsed as an id
router.get('/profile/me', protect, getMyProfile);
router.put('/profile/me', protect, updateMyProfile);

// Admin-only collection routes
router.get('/', protect, restrictTo('admin'), getAllUsers);
router.post('/', protect, restrictTo('admin'), createUser);

// Individual user (admin, or self — enforced in the controller)
router.get('/:id', protect, getUserById);
router.put('/:id', protect, updateUser);
router.delete('/:id', protect, restrictTo('admin'), deleteUser);

module.exports = router;
