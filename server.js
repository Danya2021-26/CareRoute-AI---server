const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const { connectDB, getStatus } = require('./db');
const { seedAllData } = require('./data/seedData');
const { backfillDoctorIds } = require('./utils/doctorId');
const { JWT_SECRET } = require('./middleware/auth');
const { findPatient, authorizePatientAccess } = require('./middleware/patientAccess');
const { getGeminiConfig } = require('./services/geminiService');

const authRoutes = require('./routes/auth');
const locationsRoutes = require('./routes/locations');
const patientsRoutes = require('./routes/patients');
const doctorsRoutes = require('./routes/doctors');
const analyticsRoutes = require('./routes/analytics');
const chatRoutes = require('./routes/chat');
const ocrRoutes = require('./routes/ocr');
const aiRoutes = require('./routes/ai');

const app = express();
const server = http.createServer(app);

// ---------------------------------------------------------------
// Allowed origins for BOTH REST (cors) and Socket.IO
// Replace the prod URL with your real deployed frontend URL.
// ---------------------------------------------------------------
const ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  'https://careroute-ai-frontend-new.onrender.com',
  'https://careroute-ai-client.onrender.com'   // ← change to your real frontend
];

// Socket.io for Real-Time Doctor <-> Patient Healthcare Chat
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      // Allow server-to-server / tools with no Origin header
      if (!origin) return callback(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      return callback(new Error(`Socket.IO CORS blocked: ${origin}`));
    },
    methods: ['GET', 'POST'],
    credentials: true
  }
});

app.set('io', io);

io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication required.'));
  try {
    socket.data.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    next(new Error('Invalid or expired session.'));
  }
});

// ---------------------------------------------------------------
// Express CORS — MUST be registered before any routes
// ---------------------------------------------------------------
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // curl / Postman / SSR
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    return callback(new Error(`REST CORS blocked: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors()); // preflight

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/locations', locationsRoutes);
app.use('/api/patients', patientsRoutes);
app.use('/api/doctors', doctorsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/ocr', ocrRoutes);
app.use('/api/ai', aiRoutes);

// System health check
app.get('/api/health', (req, res) => {
  const dbStatus = getStatus();
  const geminiCfg = getGeminiConfig();
  res.json({
    status: 'online',
    app: 'CareRoute AI v2',
    problemStatementId: 'DL-SJBIT-HK26-SSF010',
    timestamp: new Date(),
    database: dbStatus.isConnected ? 'mongodb' : 'memory_fallback',
    geminiConfigured: geminiCfg.configured,
    geminiModel: geminiCfg.configured ? geminiCfg.model : null,
    architecture: 'Offline-First React PWA + Node/Express + MongoDB Atlas + Google Gemini'
  });
});

// Socket.io Connection Logic
io.on('connection', (socket) => {
  console.log('>>> [Socket.io] Real-time client connected:', socket.id);

  socket.on('join_conversation', async (conversationId) => {
    const match = typeof conversationId === 'string' && /^conv_([a-f\d]{24})_/i.exec(conversationId);
    const patient = match && await findPatient(match[1]);
    const request = { user: socket.data.user };
    const authorized = patient && await authorizePatientAccess(request, patient);
    const ownerId = request.user.role === 'doctor'
      ? request.doctorProfile?._id
      : patient?.assignedDoctorId || 'doc';
    if (!authorized || conversationId !== `conv_${patient._id}_${ownerId}`) {
      socket.emit('access_denied', { error: 'Access denied to this conversation.' });
      return;
    }
    socket.join(conversationId);
    console.log(`[Socket.io] Client ${socket.id} joined an authorized conversation.`);
  });

  socket.on('leave_conversation', (conversationId) => {
    socket.leave(conversationId);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Serve frontend in production if built
const clientDist = path.join(__dirname, '../client/dist');
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  if (req.url.startsWith('/api')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) {
      res.status(200).send('CareRoute AI API Server running. Start Vite dev server for frontend.');
    }
  });
});

const PORT = process.env.PORT || 5000;

// Start Server and connect database
async function startServer() {
  await connectDB();
  await seedAllData();
  try {
    const assigned = await backfillDoctorIds();
    if (assigned > 0) console.log(`[Doctor IDs] Assigned IDs to ${assigned} existing doctor account(s).`);
  } catch (err) {
    console.error('[Doctor IDs] Backfill failed:', err.message);
  }

  server.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`  CareRoute AI v2 Platform Server Running!`);
    console.log(`  Port: http://localhost:${PORT}`);
    console.log(`  Mode: Full Rural Circuit Longitudinal Care with AI`);
    console.log(`  Database: MongoDB Atlas (Fallback Memory Active if needed)`);
    console.log(`=======================================================`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { app, server, startServer };