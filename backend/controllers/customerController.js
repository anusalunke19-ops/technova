/**
 * Customer profile, address and password (PostgreSQL "customers").
 */
const bcrypt = require('bcryptjs');
const { pool } = require('../config/postgresql');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const v = require('../utils/validate');

const PUBLIC_FIELDS = 'customer_id, name, email, phone, address, city, state, zip_code, country, role, created_at';

exports.getProfile = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${PUBLIC_FIELDS},
            (SELECT COUNT(*)::int FROM orders o WHERE o.customer_id = c.customer_id) AS order_count,
            (SELECT COALESCE(SUM(total_amount),0) FROM orders o WHERE o.customer_id = c.customer_id AND o.payment_status = 'paid') AS total_spent
       FROM customers c WHERE customer_id = $1`,
    [req.user.customer_id]
  );
  if (rows.length === 0) throw new AppError(404, 'Profile not found');
  res.json({ success: true, customer: rows[0] });
});

exports.updateProfile = asyncHandler(async (req, res) => {
  const b = req.body;
  const name = v.text(b.name, 'Full name', { min: 2, max: 80 });
  const phone = v.phone(b.phone);
  const address = v.text(b.address, 'Address', { required: false, max: 500 });
  const city = v.text(b.city, 'City', { required: false, max: 100 });
  const state = v.text(b.state, 'State', { required: false, max: 100 });
  const zip = b.zip_code ? v.pincode(b.zip_code) : null;
  const country = v.text(b.country, 'Country', { required: false, max: 100 }) || 'India';

  const { rows } = await pool.query(
    `UPDATE customers SET name=$1, phone=$2, address=$3, city=$4, state=$5, zip_code=$6, country=$7
      WHERE customer_id=$8 RETURNING ${PUBLIC_FIELDS}`,
    [name, phone, address, city, state, zip, country, req.user.customer_id]
  );
  if (rows.length === 0) throw new AppError(404, 'Profile not found');
  res.json({ success: true, customer: rows[0], message: 'Profile updated' });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  if (!currentPassword) throw new AppError(400, 'Current password is required');
  v.password(newPassword, 'New password');
  if (confirmPassword !== undefined && confirmPassword !== newPassword) throw new AppError(400, 'New passwords do not match');

  const { rows } = await pool.query('SELECT password_hash FROM customers WHERE customer_id = $1', [req.user.customer_id]);
  if (rows.length === 0) throw new AppError(404, 'Account not found');
  if (!(await bcrypt.compare(String(currentPassword), rows[0].password_hash))) {
    throw new AppError(400, 'Current password is incorrect');
  }
  const hash = await bcrypt.hash(newPassword, 12);
  await pool.query('UPDATE customers SET password_hash = $1 WHERE customer_id = $2', [hash, req.user.customer_id]);
  res.json({ success: true, message: 'Password changed' });
});
