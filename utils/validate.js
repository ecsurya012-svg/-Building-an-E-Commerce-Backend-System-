const mongoose = require('mongoose');
const AppError = require('./AppError');

/**
 * Small, dependency-free validation + sanitization helpers.
 * Kept in one place so every controller validates input the same way
 * (assignment requirement: validation & input sanitization).
 */

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());

const requireFields = (body, fields) => {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === '');
  if (missing.length) {
    throw new AppError(400, `Missing required field(s): ${missing.join(', ')}`);
  }
};

const validatePassword = (password) => {
  if (!password || String(password).length < 6) {
    throw new AppError(400, 'Password must be at least 6 characters long');
  }
};

/** Escape a user-supplied string so it can be used safely inside a RegExp. */
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Trim strings and drop keys that could enable NoSQL injection ($ / dotted keys). */
const sanitize = (value) => {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      clean[key] = sanitize(val);
    }
    return clean;
  }
  if (typeof value === 'string') return value.trim();
  return value;
};

const assertValidId = (id, resource = 'Resource') => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(404, `${resource} not found`);
  }
};

const parsePositiveInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

module.exports = {
  isValidEmail,
  requireFields,
  validatePassword,
  escapeRegExp,
  sanitize,
  assertValidId,
  parsePositiveInt,
};
