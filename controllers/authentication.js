const User = require('../models/user');
const generateToken = require('../utils/generateToken');
const AppError = require('../utils/AppError');
const { isValidEmail, requireFields, validatePassword, sanitize } = require('../utils/validate');

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  phone: user.phone,
  address: user.address,
});

/**
 * POST /api/auth/register
 * Public registration creates a `user` (or `guest`) account only.
 * Admin accounts are created by an existing admin (POST /api/users)
 * or by scripts/seed.js — never self-service, so RBAC cannot be bypassed.
 * Password is hashed by the User model's pre-save hook (bcryptjs).
 */
exports.register = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    requireFields(body, ['name', 'email', 'password']);
    if (!isValidEmail(body.email)) throw new AppError(400, 'Please provide a valid email address');
    validatePassword(body.password);

    let role = 'user';
    if (body.role !== undefined) {
      if (body.role === 'admin') {
        throw new AppError(403, 'Admin accounts cannot be created through public registration');
      }
      if (!['user', 'guest'].includes(body.role)) {
        throw new AppError(400, "Role must be 'user' or 'guest'");
      }
      role = body.role;
    }

    const existing = await User.findOne({ email: String(body.email).toLowerCase() });
    if (existing) throw new AppError(409, 'An account with this email already exists');

    const user = await User.create({
      name: body.name,
      email: String(body.email).toLowerCase(),
      password: body.password,
      role,
      phone: body.phone || '',
      address: body.address || {},
    });

    res.status(201).json({
      success: true,
      message: 'Registration successful',
      token: generateToken(user),
      user: publicUser(user),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/login
 * Verifies the password against the bcrypt hash and issues a JWT.
 */
exports.login = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    requireFields(body, ['email', 'password']);

    const user = await User.findOne({ email: String(body.email).toLowerCase() }).select('+password');
    if (!user || !user.isActive) throw new AppError(401, 'Invalid email or password');

    const matches = await user.matchPassword(body.password);
    if (!matches) throw new AppError(401, 'Invalid email or password');

    res.status(200).json({
      success: true,
      message: 'Login successful',
      token: generateToken(user),
      user: publicUser(user),
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/auth/me  (protected) — current logged-in user from the token. */
exports.getMe = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, user: publicUser(req.user) });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/logout
 * JWT is stateless: the client discards the token. This endpoint is provided
 * so clients have a clear logout call; token invalidation (allow-list /
 * refresh-token rotation) can be layered on without changing routes.
 */
exports.logout = async (req, res) => {
  res.status(200).json({ success: true, message: 'Logged out — please discard your token' });
};
