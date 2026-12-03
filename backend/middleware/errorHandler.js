/**
 * Central error handling.
 *
 * Controllers throw AppError(status, message) for expected problems.
 * Database connection problems become HTTP 503. Other errors become 500
 * and the server log keeps the stack trace.
 */
class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Wraps an async route handler so that a rejected promise reaches next(). */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const PG_CONNECTION_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '57P03', '08006', '08001', '08003', '3D000', '28P01']);

function isDatabaseUnavailable(err) {
  if (!err) return false;
  if (PG_CONNECTION_CODES.has(err.code)) return true;
  const name = err.name || '';
  if (name === 'MongooseServerSelectionError' || name === 'MongoNetworkError' || name === 'MongoNotConnectedError') return true;
  const msg = String(err.message || '');
  return /Connection terminated|timeout exceeded when trying to connect|buffering timed out|Client must be connected|before initial connection is complete/i.test(msg);
}

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, message: err.message, code: err.code });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Request body is not valid JSON' });
  }
  if (isDatabaseUnavailable(err)) {
    console.error(`Database unavailable on ${req.method} ${req.originalUrl}:`, err.message);
    return res.status(503).json({ success: false, message: 'A database is not available. Try again in a moment.', code: 'DB_UNAVAILABLE' });
  }
  // PostgreSQL constraint errors
  if (err.code === '23505') {
    return res.status(409).json({ success: false, message: 'This record already exists', code: 'DUPLICATE' });
  }
  if (err.code === '23514' || err.code === '23503' || err.code === '22P02') {
    return res.status(400).json({ success: false, message: 'The request breaks a database rule', code: 'CONSTRAINT' });
  }
  // MongoDB errors
  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors).map((e) => e.message).join(', ');
    return res.status(400).json({ success: false, message });
  }
  if (err.code === 11000) {
    return res.status(409).json({ success: false, message: `${Object.keys(err.keyValue || {})[0] || 'Value'} already exists` });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ success: false, message: 'Invalid identifier' });
  }
  console.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({ success: false, message: 'Internal server error' });
};

module.exports = { errorHandler, AppError, asyncHandler, isDatabaseUnavailable };
