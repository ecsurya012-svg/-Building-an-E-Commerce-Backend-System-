const jwt = require('jsonwebtoken');

/**
 * Issue a JWT for a user. Payload carries only the id + role (RBAC),
 * expiry is configurable via JWT_EXPIRES_IN (default 7d).
 */
const generateToken = (user) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not set in .env');
  }
  return jwt.sign({ id: user._id.toString(), role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

module.exports = generateToken;
