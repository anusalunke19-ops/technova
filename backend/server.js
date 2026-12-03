/**
 * TECHNOVA backend entry point.
 *
 * Start order:
 *   1. Check required environment variables.
 *   2. Connect to MongoDB and PostgreSQL. Stop with a clear message if one fails.
 *   3. Apply the PostgreSQL schema (idempotent).
 *   4. Start the HTTP server and the job that expires unpaid orders.
 * SIGINT/SIGTERM close the server and both database pools.
 */
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const path = require('path');
const express = require('express');
const cors = require('cors');

const { connectMongoDB, closeMongoDB, isMongoConnected } = require('./config/mongodb');
const { connectPostgres, applySchema, closePostgres, pool } = require('./config/postgresql');
const razorpayConfig = require('./config/razorpay');
const { errorHandler } = require('./middleware/errorHandler');
const paymentService = require('./services/paymentService');

const app = express();
app.disable('x-powered-by');

// ---------- CORS ----------
const allowedOrigins = new Set([
  `http://localhost:${process.env.PORT || 5000}`,
  `http://127.0.0.1:${process.env.PORT || 5000}`,
  ...(process.env.FRONTEND_URL || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
app.use(cors({
  origin: (origin, cb) => {
    // Same-origin requests and tools such as curl send no Origin header.
    if (!origin || allowedOrigins.has(origin)) return cb(null, true);
    // Allow any localhost/127.0.0.1 port (e.g. VS Code Live Server on 5500) and null (file://) in development
    if (process.env.NODE_ENV !== 'production') {
      if (origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
    }
    return cb(null, false);
  },
}));

// ---------- Basic security headers ----------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// rawBody is needed for the Razorpay webhook HMAC check
app.use(express.json({ limit: '200kb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));

// ---------- Health check ----------
app.get('/api/health', async (req, res) => {
  let postgres = false;
  try { await pool.query('SELECT 1'); postgres = true; } catch (e) { postgres = false; }
  const mongodb = isMongoConnected();
  res.status(postgres && mongodb ? 200 : 503).json({
    success: postgres && mongodb,
    mongodb, postgres,
    razorpay: razorpayConfig.isConfigured ? 'test mode' : `not configured: ${razorpayConfig.configError}`,
  });
});

// ---------- API ----------
app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/cart', require('./routes/cart'));
app.use('/api/wishlist', require('./routes/wishlist'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/customers', require('./routes/customers'));
app.use('/api/support', require('./routes/support'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', (req, res) => res.status(404).json({ success: false, message: `No API route for ${req.method} ${req.originalUrl}` }));

// ---------- Frontend ----------
const FRONTEND_DIR = path.join(__dirname, '../frontend');
app.use(express.static(FRONTEND_DIR, { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.use((req, res) => res.status(404).sendFile(path.join(FRONTEND_DIR, '404.html')));

app.use(errorHandler);

// ---------- Startup ----------
const PORT = parseInt(process.env.PORT, 10) || 5000;
let server;
let expiryTimer;

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
    console.error('JWT_SECRET is missing or shorter than 16 characters. Set it in backend/.env.');
    process.exit(1);
  }
  try {
    await connectMongoDB();
  } catch (err) {
    console.error(`Cannot connect to MongoDB (${process.env.MONGODB_URI || 'mongodb://localhost:27017/technova'}): ${err.message}`);
    console.error('Start the MongoDB service, or correct MONGODB_URI in backend/.env.');
    process.exit(1);
  }
  try {
    await connectPostgres();
    if (process.env.PG_AUTO_MIGRATE !== 'false') await applySchema();
  } catch (err) {
    console.warn(`PostgreSQL is not connected (${err.message}).`);
    console.warn('User accounts, orders, and cart will be disabled until PostgreSQL is running.');
  }

  server = app.listen(PORT, () => {
    console.log(`TECHNOVA server: http://localhost:${PORT}`);
  });

  // Release stock of orders that were not paid in time (every 2 minutes)
  expiryTimer = setInterval(() => {
    paymentService.expireStaleOrders().catch((err) => console.error('Order expiry job failed:', err.message));
  }, 2 * 60 * 1000);
  expiryTimer.unref();
}

async function shutdown(signal) {
  console.log(`${signal} received. Closing the server.`);
  clearInterval(expiryTimer);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  if (server) await new Promise((resolve) => server.close(resolve));
  await Promise.allSettled([closeMongoDB(), closePostgres()]);
  console.log('Database connections closed.');
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (require.main === module) start();

module.exports = app;
