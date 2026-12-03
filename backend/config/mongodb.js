/**
 * MongoDB connection (product catalogue: categories, products,
 * specifications, images, reviews).
 *
 * There is no file-based substitute. If MongoDB is not available, product
 * APIs return HTTP 503.
 */
const mongoose = require('mongoose');

// Do not queue queries while the connection is down. Fail fast instead.
mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

async function connectMongoDB() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/technova';
  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: parseInt(process.env.MONGO_CONNECT_TIMEOUT_MS, 10) || 5000,
    maxPoolSize: parseInt(process.env.MONGO_POOL_MAX, 10) || 10,
  });
  console.log(`MongoDB connected: ${conn.connection.host}:${conn.connection.port}/${conn.connection.name}`);
  return conn;
}

mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected.'));
mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected.'));
mongoose.connection.on('error', (err) => console.error('MongoDB error:', err.message));

async function closeMongoDB() {
  await mongoose.connection.close();
}

module.exports = {
  connectMongoDB,
  closeMongoDB,
  mongoose,
  isMongoConnected: () => mongoose.connection.readyState === 1,
};
