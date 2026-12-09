const jwt = require('jsonwebtoken');
const User = require('../models/user');
const AppError = require('../utils/AppError');

/**
 * Verify the JWT sent as `Authorization: Bearer <token>`.
 * Used on every sensitive route. Sets req.user (without password).
 */
const protect = async (req, res, next) => {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return next(new AppError(401, 'Not authorized — no token provided'));
    }

    let decoded;
    try {
      decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') return next(new AppError(401, 'Token expired — please log in again'));
      return next(new AppError(401, 'Invalid token'));
    }

    const user = await User.findById(decoded.id);
    if (!user || !user.isActive) {
      return next(new AppError(401, 'User belonging to this token no longer exists'));
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

/**
 * Optional auth: attaches req.user when a valid token is present,
 * but lets guests (no token) through. Used for product browsing and
 * recommendations so the `guest` role can use them too.
 */
const optionalAuth = async (req, res, next) => {
  try {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
      const user = await User.findById(decoded.id);
      if (user && user.isActive) req.user = user;
    }
  } catch (err) {
    // Invalid/expired token on a public route => treat the caller as guest.
    req.user = undefined;
  }
  next();
};

/**
 * Role-based access control. Usage: restrictTo('admin') or restrictTo('user', 'admin').
 * Must run after `protect`.
 */
const restrictTo = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(
      new AppError(403, `Forbidden — this route is restricted to: ${roles.join(', ')}`)
    );
  }
  next();
};

module.exports = { protect, optionalAuth, restrictTo };
