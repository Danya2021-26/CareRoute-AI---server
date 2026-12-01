const mongoose = require('mongoose');

let isConnected = false;
let isFallbackMemory = false;
let lastDbError = '';

// Fallback in-memory store if MongoDB Atlas is not yet configured or offline
const memoryStore = {
  users: [],
  doctors: [],
  patients: [],
  visits: [],
  observations: [],
  followups: [],
  chatMessages: [],
  auditLogs: []
};

let listenersAttached = false;

const attachConnectionListeners = () => {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    isConnected = true;
    isFallbackMemory = false;
    lastDbError = '';
  });

  mongoose.connection.on('reconnected', () => {
    isConnected = true;
    isFallbackMemory = false;
    lastDbError = '';
    console.log('>>> [CareRoute AI] Reconnected to MongoDB Atlas.');
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    isFallbackMemory = true;
    console.warn('[CareRoute AI] MongoDB connection lost — using safe fallback until reconnected.');
  });

  mongoose.connection.on('error', (err) => {
    lastDbError = err?.message || 'MongoDB connection error';
    console.error('[CareRoute AI] MongoDB error:', lastDbError);
  });
};

const connectDB = async () => {
  const uri = process.env.MONGODB_URI;
  attachConnectionListeners();

  if (uri && uri.trim() !== '') {
    try {
      console.log('Connecting to MongoDB Atlas at:', uri.split('@')[1] ? '...@' + uri.split('@')[1] : uri);
      await mongoose.connect(uri.trim(), {
        serverSelectionTimeoutMS: 5000
      });
      isConnected = mongoose.connection.readyState === 1;
      isFallbackMemory = !isConnected;
      lastDbError = '';
      console.log('>>> [CareRoute AI] Successfully connected to MongoDB Atlas! <<<');
      return true;
    } catch (err) {
      lastDbError = err.message;
      console.warn('MongoDB Atlas connection attempt failed:', err.message);
      console.warn('Falling back to localized persistence store for offline-first readiness.');
    }
  } else {
    console.log('[Notice] MONGODB_URI not provided in .env - running in zero-friction Localized Mode with MongoDB schema compatibility.');
  }

  isConnected = false;
  isFallbackMemory = true;
  return false;
};

module.exports = {
  connectDB,
  getStatus: () => ({
    isConnected: isConnected && mongoose.connection.readyState === 1,
    isFallbackMemory: !(isConnected && mongoose.connection.readyState === 1),
    dbConfigured: Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim()),
    lastDbError
  }),
  memoryStore
};
