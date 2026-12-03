/**
 * Authentication and authorization middleware (JWT bearer tokens).
 */
const jwt = require('jsonwebtoken');
const { pool } = require('../config/postgresql');

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set in backend/.env');
  return secret;
}

function readToken(req) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/** Requires a valid token. Sets req.user = { customer_id, email, name, role }. */
const authenticateToken = (req, res, next) => {
  const token = readToken(req);
  if (!token) {
    return res.status(401).json({ success: false, message: 'Sign in to continue. Access token required.' });
  }
  try {
    req.user = jwt.verify(token, getSecret());
    return next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Your session has expired. Sign in again.' });
  }
};

/** Reads the token when present. Never rejects the request. */
const optionalAuth = (req, res, next) => {
  const token = readToken(req);
  if (token) {
    try { req.user = jwt.verify(token, getSecret()); } catch (e) { /* guest request */ }
  }
  next();
};

/**
 * Allows only customers with role = 'admin'.
 * The role is read again from PostgreSQL, so a demoted admin loses access
 * at once, even with an old token.
 */
const requireAdmin = async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT role FROM customers WHERE customer_id = $1', [req.user.customer_id]);
    if (rows.length === 0 || rows[0].role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

function signToken(customer) {
  return jwt.sign(
    { customer_id: customer.customer_id, email: customer.email, name: customer.name, role: customer.role || 'customer' },
    getSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

module.exports = { authenticateToken, optionalAuth, requireAdmin, signToken };
