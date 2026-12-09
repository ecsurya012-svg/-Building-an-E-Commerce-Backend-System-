require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { connectDB } = require('./config/dbConnection');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { seedIfEmpty } = require('./utils/seedData');

const authenticationRoutes = require('./routes/authenticationRoutes');
const userProfileRoutes = require('./routes/userProfileRoutes');
const productRoutes = require('./routes/productRoutes');
const orderRoutes = require('./routes/orderRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');

const app = express();

// ---- Global middleware -------------------------------------------------
app.use(cors({ origin: process.env.CLIENT_URL || '*' }));
app.use(express.json({ limit: '100kb' }));

// Minimal security headers (no extra dependency needed)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// ---- Routes ------------------------------------------------------------
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'E-Commerce Backend API — Secure REST API with JWT Authentication, Role-Based Access Control, Product Management, Orders & Recommendations',
    endpoints: {
      health: 'GET /api/health',
      auth: 'POST /api/auth/register | POST /api/auth/login | GET /api/auth/me',
      products: 'GET/POST /api/products | GET/PUT/DELETE /api/products/:id',
      users: 'GET/PUT /api/users/profile/me | GET/POST /api/users (admin) | GET/PUT/DELETE /api/users/:id',
      orders: 'POST/GET /api/orders | GET /api/orders/my | GET/PUT/DELETE /api/orders/:id | PATCH /api/orders/:id/status | PATCH /api/orders/:id/cancel',
      analytics: 'GET /api/analytics/recommendations | GET /api/analytics/recommendations/:productId | GET /api/analytics/popular | GET /api/analytics/insights (admin) | GET /api/analytics/dataset.csv (admin)',
    },
  });
});

app.get('/api/health', (req, res) => {
  res.status(200).json({ success: true, status: 'ok', uptime: process.uptime() });
});

app.use('/api/auth', authenticationRoutes);
app.use('/api/users', userProfileRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/analytics', analyticsRoutes);

// ---- Error handling ------------------------------------------------------
app.use(notFound);
app.use(errorHandler);

// ---- Start ---------------------------------------------------------------
const PORT = process.env.PORT || 5000;

(async () => {
  try {
    await connectDB();
    if (process.env.SEED_SAMPLE_DATA !== 'false') {
      await seedIfEmpty();
    }
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT} (Mode: ${process.env.NODE_ENV || 'development'})`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
})();

module.exports = app;
