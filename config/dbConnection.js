const mongoose = require('mongoose');

let memoryServer = null;

/**
 * Connect to MongoDB.
 *
 * - If MONGO_URI is set  -> connect to that real database (local MongoDB or
 *   MongoDB Atlas). This is the production path.
 * - If MONGO_URI is unset -> fall back to an in-memory MongoDB
 *   (mongodb-memory-server) so the project runs end-to-end with zero setup.
 *   Data lives only while the server process is running.
 */
const connectDB = async () => {
  const uri = process.env.MONGO_URI;

  if (uri && uri.trim() !== '') {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB connected: ${conn.connection.host} / ${conn.connection.name}`);
    return conn;
  }

  // Zero-setup demo mode
  const { MongoMemoryServer } = require('mongodb-memory-server');
  memoryServer = await MongoMemoryServer.create();
  const memoryUri = memoryServer.getUri('ecommerce-backend');
  const conn = await mongoose.connect(memoryUri);
  console.log('MongoDB connected (in-memory demo mode — set MONGO_URI in .env for persistent storage)');
  return conn;
};

const disconnectDB = async () => {
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
};

module.exports = { connectDB, disconnectDB };
