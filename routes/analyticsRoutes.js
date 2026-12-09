const express = require('express');
const router = express.Router();
const {
  getRecommendations,
  getRecommendationsForProduct,
  getPopular,
  getInsights,
  exportDataset,
} = require('../controllers/analyticsController');
const { protect, optionalAuth, restrictTo } = require('../middleware/authMiddleware');

// Recommendations & popularity work for guests too; a token personalises them
router.get('/recommendations', optionalAuth, getRecommendations);
router.get('/recommendations/:productId', optionalAuth, getRecommendationsForProduct);
router.get('/popular', getPopular);

// Admin-only analytics / RapidMiner dataset export
router.get('/insights', protect, restrictTo('admin'), getInsights);
router.get('/dataset.csv', protect, restrictTo('admin'), exportDataset);

module.exports = router;
