/**
 * Customer registration and login. Customer rows live in PostgreSQL.
 * Passwords are hashed with bcrypt (cost 12). Sessions are JWT bearer tokens.
 */
const bcrypt = require('bcryptjs');
const { pool } = require('../config/postgresql');
const { signToken } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

const PUBLIC_FIELDS = 'customer_id, name, email, phone, address, city, state, zip_code, country, role, created_at';

exports.register = asyncHandler(async (req, res) => {
  const { firstName, lastName, first_name: fName, last_name: lName, confirmPassword, confirm_password: confirm2 } = req.body;
  const rawName = req.body.name || [firstName || fName, lastName || lName].filter(Boolean).join(' ');
  const name = v.text(rawName, 'Full name', { min: 2, max: 80 });
  const email = v.email(req.body.email);
  const phone = v.phone(req.body.phone);
  const password = v.password(req.body.password);
  const confirmation = confirmPassword ?? confirm2;
  if (confirmation !== undefined && confirmation !== password) {
    throw new AppError(400, 'Password and confirm password do not match');
  }

  const existing = await pool.query('SELECT 1 FROM customers WHERE LOWER(email) = $1', [email]);
  if (existing.rowCount > 0) {
    throw new AppError(409, 'An account with this email already exists. Sign in instead.', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  let customer;
  try {
    ({ rows: [customer] } = await pool.query(
      `INSERT INTO customers (name, email, password_hash, phone) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC_FIELDS}`,
      [name, email, passwordHash, phone]
    ));
  } catch (err) {
    // Two parallel registrations with the same email: the unique index wins.
    if (err.code === '23505') throw new AppError(409, 'An account with this email already exists. Sign in instead.', 'EMAIL_EXISTS');
    throw err;
  }
  res.status(201).json({ success: true, token: signToken(customer), customer });
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) throw new AppError(400, 'Email and password are required');

  const { rows } = await pool.query(
    `SELECT ${PUBLIC_FIELDS}, password_hash FROM customers WHERE LOWER(email) = LOWER($1)`,
    [String(email).trim()]
  );
  // The same message for an unknown email and a wrong password does not
  // tell an attacker which emails are registered.
  const customer = rows[0];
  const ok = customer ? await bcrypt.compare(String(password), customer.password_hash) : false;
  if (!ok) throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');

  delete customer.password_hash;
  res.json({ success: true, token: signToken(customer), customer });
});

// JWTs are stateless. The client deletes its token. The server has no session to remove.
exports.logout = (req, res) => res.json({ success: true, message: 'Signed out' });

exports.getMe = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${PUBLIC_FIELDS} FROM customers WHERE customer_id = $1`, [req.user.customer_id]);
  if (rows.length === 0) throw new AppError(404, 'Account not found');
  res.json({ success: true, customer: rows[0] });
});
