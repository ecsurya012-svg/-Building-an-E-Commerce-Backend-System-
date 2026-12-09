const User = require('../models/user');
const AppError = require('../utils/AppError');
const generateToken = require('../utils/generateToken');
const {
  isValidEmail,
  validatePassword,
  sanitize,
  assertValidId,
  escapeRegExp,
  parsePositiveInt,
} = require('../utils/validate');

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  phone: user.phone,
  address: user.address,
  isActive: user.isActive,
  createdAt: user.createdAt,
});

const ROLES = ['admin', 'user', 'guest'];

/** Only admins can change roles — a user must never escalate themselves. */
const assertCanChangeRole = (req, nextRole) => {
  if (nextRole !== undefined && nextRole !== req.user.role && req.user.role !== 'admin') {
    throw new AppError(403, 'Only an admin can change a user role');
  }
  if (nextRole !== undefined && !ROLES.includes(nextRole)) {
    throw new AppError(400, `Role must be one of: ${ROLES.join(', ')}`);
  }
};

/**
 * PUT /api/users/profile/me  (protected: user / guest / admin editing own profile)
 * Name, phone and address are editable. Password change is hashed by the
 * model's pre-save hook because we load + save the document here.
 */
exports.updateMyProfile = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    if (body.role !== undefined && body.role !== req.user.role) {
      throw new AppError(403, 'You cannot change your own role');
    }

    const user = await User.findById(req.user._id).select('+password');
    if (body.name !== undefined) user.name = body.name;
    if (body.phone !== undefined) user.phone = body.phone;
    if (body.address !== undefined) user.address = { ...user.address.toObject(), ...body.address };
    if (body.email !== undefined) {
      if (!isValidEmail(body.email)) throw new AppError(400, 'Please provide a valid email address');
      const taken = await User.findOne({ email: String(body.email).toLowerCase(), _id: { $ne: user._id } });
      if (taken) throw new AppError(409, 'An account with this email already exists');
      user.email = String(body.email).toLowerCase();
    }
    if (body.password !== undefined) {
      validatePassword(body.password);
      user.password = body.password; // hashed in pre-save hook
    }

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated',
      token: generateToken(user), // fresh token in case role/email payload changed
      user: publicUser(user),
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/users/profile/me (protected) */
exports.getMyProfile = async (req, res) => {
  res.status(200).json({ success: true, user: publicUser(req.user) });
};

/** GET /api/users  (admin only) — list/search users with pagination. */
exports.getAllUsers = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.role) {
      if (!ROLES.includes(req.query.role)) throw new AppError(400, `Role must be one of: ${ROLES.join(', ')}`);
      filter.role = req.query.role;
    }
    if (req.query.search) {
      const rx = new RegExp(escapeRegExp(req.query.search), 'i');
      filter.$or = [{ name: rx }, { email: rx }];
    }

    const page = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(parsePositiveInt(req.query.limit, 20), 100);
    const total = await User.countDocuments(filter);
    const users = await User.find(filter)
      .sort('-createdAt')
      .skip((page - 1) * limit)
      .limit(limit);

    res.status(200).json({
      success: true,
      count: users.length,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      data: users.map(publicUser),
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/users/:id  (admin, or the user themselves) */
exports.getUserById = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'User');
    if (req.user.role !== 'admin' && req.user._id.toString() !== req.params.id) {
      throw new AppError(403, 'You can only view your own profile');
    }
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, 'User not found');
    res.status(200).json({ success: true, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/users  (admin only) — admin creates any account, including admins.
 * This is the legitimate path seed.js mirrors for the very first admin.
 */
exports.createUser = async (req, res, next) => {
  try {
    const body = sanitize(req.body || {});
    if (!body.name || !body.email || !body.password) {
      throw new AppError(400, 'name, email and password are required');
    }
    if (!isValidEmail(body.email)) throw new AppError(400, 'Please provide a valid email address');
    validatePassword(body.password);
    const role = body.role || 'user';
    if (!ROLES.includes(role)) throw new AppError(400, `Role must be one of: ${ROLES.join(', ')}`);

    const existing = await User.findOne({ email: String(body.email).toLowerCase() });
    if (existing) throw new AppError(409, 'An account with this email already exists');

    const user = await User.create({
      name: body.name,
      email: String(body.email).toLowerCase(),
      password: body.password, // hashed by pre-save hook
      role,
      phone: body.phone || '',
      address: body.address || {},
    });

    res.status(201).json({ success: true, message: 'User created', user: publicUser(user) });
  } catch (err) {
    next(err);
  }
};

/** PUT /api/users/:id  (admin, or self — role changes are admin-only) */
exports.updateUser = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'User');
    const isSelf = req.user._id.toString() === req.params.id;
    if (req.user.role !== 'admin' && !isSelf) {
      throw new AppError(403, 'You can only update your own profile');
    }

    const body = sanitize(req.body || {});
    assertCanChangeRole(req, body.role);

    const user = await User.findById(req.params.id).select('+password');
    if (!user) throw new AppError(404, 'User not found');

    if (body.name !== undefined) user.name = body.name;
    if (body.phone !== undefined) user.phone = body.phone;
    if (body.address !== undefined) user.address = { ...user.address.toObject(), ...body.address };
    if (body.role !== undefined) user.role = body.role;
    if (body.isActive !== undefined && req.user.role === 'admin') user.isActive = Boolean(body.isActive);
    if (body.email !== undefined) {
      if (!isValidEmail(body.email)) throw new AppError(400, 'Please provide a valid email address');
      const taken = await User.findOne({ email: String(body.email).toLowerCase(), _id: { $ne: user._id } });
      if (taken) throw new AppError(409, 'An account with this email already exists');
      user.email = String(body.email).toLowerCase();
    }
    if (body.password !== undefined) {
      validatePassword(body.password);
      user.password = body.password; // hashed by pre-save hook
    }

    await user.save();
    res.status(200).json({ success: true, message: 'User updated', user: publicUser(user) });
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/users/:id  (admin only) — cannot delete yourself or the last admin. */
exports.deleteUser = async (req, res, next) => {
  try {
    assertValidId(req.params.id, 'User');
    if (req.user._id.toString() === req.params.id) {
      throw new AppError(400, 'You cannot delete your own account from this endpoint');
    }
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, 'User not found');
    if (user.role === 'admin') {
      const adminCount = await User.countDocuments({ role: 'admin', isActive: true });
      if (adminCount <= 1) throw new AppError(400, 'Cannot delete the last admin account');
    }
    await user.deleteOne();
    res.status(200).json({ success: true, message: 'User deleted' });
  } catch (err) {
    next(err);
  }
};
