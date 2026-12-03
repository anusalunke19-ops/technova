/**
 * Request validation helpers. Each helper returns a clean value or throws
 * AppError(400) with a message for the customer.
 */
const { AppError } = require('../middleware/errorHandler');

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_IN = /^[6-9]\d{9}$/;          // Indian mobile number, 10 digits
const PINCODE_IN = /^[1-9]\d{5}$/;        // Indian PIN code, 6 digits

function text(value, field, { required = true, min = 1, max = 255 } = {}) {
  const v = typeof value === 'string' ? value.trim() : (value == null ? '' : String(value).trim());
  if (!v) {
    if (required) throw new AppError(400, `${field} is required`);
    return null;
  }
  if (v.length < min) throw new AppError(400, `${field} must have at least ${min} characters`);
  if (v.length > max) throw new AppError(400, `${field} must have at most ${max} characters`);
  return v;
}

function email(value) {
  const v = text(value, 'Email', { max: 255 }).toLowerCase();
  if (!EMAIL.test(v)) throw new AppError(400, 'Enter a valid email address');
  return v;
}

function phone(value, { required = false } = {}) {
  const raw = value == null ? '' : String(value).replace(/[\s-]/g, '').replace(/^\+91/, '');
  if (!raw) {
    if (required) throw new AppError(400, 'Phone number is required');
    return null;
  }
  if (!PHONE_IN.test(raw)) throw new AppError(400, 'Enter a valid 10-digit Indian mobile number');
  return raw;
}

function pincode(value) {
  const v = text(value, 'PIN code', { max: 6 });
  if (!PINCODE_IN.test(v)) throw new AppError(400, 'Enter a valid 6-digit PIN code');
  return v;
}

function password(value, field = 'Password') {
  if (typeof value !== 'string' || value.length < 8) throw new AppError(400, `${field} must have at least 8 characters`);
  if (value.length > 72) throw new AppError(400, `${field} must have at most 72 characters`);
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) throw new AppError(400, `${field} must contain a letter and a number`);
  return value;
}

function int(value, field, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new AppError(400, `${field} must be a whole number`);
  if (n < min || n > max) throw new AppError(400, `${field} must be between ${min} and ${max}`);
  return n;
}

function positiveId(value, field = 'id') {
  return int(value, field, { min: 1, max: 2147483647 });
}

module.exports = { text, email, phone, pincode, password, int, positiveId };
