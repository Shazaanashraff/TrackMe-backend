require('dotenv').config();
const express = require('express');
const http = require('http');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const connectDB = require('./config/db');
const setupSocket = require('./socket/socketHandler');
const { bindIo } = require('./utils/notificationEvents');
const { errorHandler } = require('./middleware/errorHandler');
const { authLimiter, apiLimiter } = require('./middleware/rateLimiters');
const ensureSuperAdminAccount = require('./utils/ensureSuperAdminAccount');

// Route imports
const authRoutes = require('./routes/authRoutes');
const vehicleRoutes = require('./routes/vehicleRoutes');
const routeRoutes = require('./routes/routeRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const enrollmentRoutes = require('./routes/enrollmentRoutes');
const profileRoutes = require('./routes/profileRoutes');
const driverTripRoutes = require('./routes/driverTripRoutes');
const superAdminRoutes = require('./routes/superAdminRoutes');
const managerRoutes = require('./routes/managerRoutes');
const vehicleReviewRoutes = require('./routes/vehicleReviewRoutes');
const placesRoutes = require('./routes/placesRoutes');
const transitRoutes = require('./routes/transitRoutes');
const qrRoutes = require('./routes/qrRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const driverBoardingRoutes = require('./routes/driverBoardingRoutes');
const driverAccountRoutes = require('./routes/driverAccountRoutes');
const customRouteRoutes = require('./routes/customRouteRoutes');
const studentRoutes = require('./routes/studentRoutes');
const riderRoutes = require('./routes/riderRoutes');
const householdPlaceRoutes = require('./routes/householdPlaceRoutes');
const communicationRoutes = require('./routes/communicationRoutes');
const appReleaseRoutes = require('./routes/appReleaseRoutes');

// Initialize Express app
const app = express();
const server = http.createServer(app);

// '*' (dev default) allows every origin; a comma-separated list is parsed into
// an allowlist checked against the request's actual Origin header. Both checks
// below share this parsed list so the two layers can't drift.
const rawClientOrigins = process.env.CLIENT_ORIGINS || '*';
const allowAllOrigins = rawClientOrigins.trim() === '*';
const allowedOrigins = allowAllOrigins
  ? null
  : rawClientOrigins.split(',').map((origin) => origin.trim()).filter(Boolean);
if (process.env.NODE_ENV === 'production' && allowAllOrigins) {
  console.warn('⚠️  WARNING: Running in production without explicit CLIENT_ORIGINS whitelist.');
}
// The production web domain is always allowed (apex + any subdomain, https only) so a
// CLIENT_ORIGINS that forgets it can't lock the deployed web-admin out.
const PINGO_ORIGIN_PATTERN = /^https:\/\/([a-z0-9-]+\.)*pingo\.lk$/i;
const isOriginAllowed = (origin) =>
  allowAllOrigins || !origin || PINGO_ORIGIN_PATTERN.test(origin) || allowedOrigins.includes(origin);

// No Origin header (server-to-server, curl, native apps) is let through either
// way — only browser-sent cross-origin requests carry Origin, and this
// allowlist exists to constrain those.

// Express: reject by omitting the CORS header (callback(null, false)) rather
// than erroring — the request still completes normally for non-browser
// callers (health checks, curl, native apps); a browser just can't read the
// response cross-origin, which is the actual enforcement point (SOP).
const expressCorsOriginCheck = (origin, callback) => callback(null, isOriginAllowed(origin));

// Socket.IO: reject by erroring the handshake outright — there's no
// "let it through without headers" equivalent for a persistent connection.
//
// A same-origin handshake is always allowed. React Native's Android WebSocket
// adds `Origin: <the URL it connects to>` by itself (WebSocketModule.kt), so the
// passenger and driver apps arrive carrying this server's own origin. That is
// not a cross-origin request and no page on another site can send it, so it
// passes whatever CLIENT_ORIGINS lists. Without this, Render refused both apps
// with a 400 before auth while allowlisted browsers connected fine.
const isSameOrigin = (origin, host) => {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
};

// The cors package accepts a per-request options delegate, which is what lets
// this check see the Host header; engine.io runs it on the WebSocket upgrade.
const socketCorsOptions = (req, callback) => {
  const { origin, host } = req.headers;
  if (isOriginAllowed(origin) || isSameOrigin(origin, host)) {
    return callback(null, { origin: true, methods: ['GET', 'POST'] });
  }
  return callback(new Error(`Origin not allowed: ${origin}`));
};

// Render sits behind a reverse proxy — without this every request appears to
// come from the same IP, which breaks IP-based rate limiting below.
app.set('trust proxy', 1);

// Initialize Socket.IO with CORS
const io = new Server(server, {
  cors: socketCorsOptions
});

// Startup state tracking for non-blocking initialization
const startupState = {
  httpReady: false,
  dbConnected: false,
  bootstrapComplete: false,
  startTime: Date.now()
};

// Connect to MongoDB and bootstrap required auth accounts (runs in background).
const bootstrap = async () => {
  try {
    console.log(`⏱️  [${new Date().toISOString()}] Starting DB connection...`);
    await connectDB();
    startupState.dbConnected = true;
    require('./services/communications').startDispatcher(io);
    require('./services/accountDeletion').startDeletionSweeper();
    // A custom route being created when the server last stopped is not being created now.
    require('./services/customRouteBuilder').recoverInterruptedBuilds()
      .then((n) => { if (n) console.log(`${n} custom route build(s) interrupted by the restart were put back for approval`); })
      .catch((e) => console.error('Could not recover interrupted route builds:', e.message));
    console.log(`✅ [${new Date().toISOString()}] DB connected (${Date.now() - startupState.startTime}ms)`);

    console.log(`⏱️  [${new Date().toISOString()}] Ensuring super admin account...`);
    await ensureSuperAdminAccount();
    startupState.bootstrapComplete = true;
    console.log(`✅ [${new Date().toISOString()}] Bootstrap complete (${Date.now() - startupState.startTime}ms)`);
  } catch (error) {
    console.error('❌ Bootstrap failed:', error.message);
    console.error('⚠️  Server will continue running, but DB-dependent features may fail');
  }
};

// Exposed so route handlers (e.g. revoking a private-route member) can emit
// socket events without importing the io instance directly.
app.set('io', io);
bindIo(io);

// Security & Performance Middleware
app.use(helmet({
  crossOriginResourcePolicy: false
}));
app.use(compression({
  threshold: 1024
}));
// `credentials: true` is only legal alongside an explicit origin. A browser
// rejects any credentialed response that answers with `Access-Control-Allow-Origin: *`.
// Auth travels as a Bearer header, so the wildcard (dev) case needs no credentials.
app.use(cors(
  allowAllOrigins
    ? { origin: expressCorsOriginCheck }
    : { origin: expressCorsOriginCheck, credentials: true }
));

// 3 MB accommodates base64 profile-picture data URLs (capped to ~2 MB decoded in
// authController.updateAvatar); every other endpoint sends small JSON well under this.
app.use(express.json({ limit: '3mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting (complements the per-identity limiters already inside
// authRoutes). apiLimiter covers everything, per signed-in account or else per
// client address; authLimiter adds a tighter per-address ceiling specifically
// on the auth surface. See middleware/rateLimiters.js.
app.use('/api/', apiLimiter);
app.use('/api/auth', authLimiter);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/vehicle', vehicleRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/conversations', communicationRoutes.conversations);
app.use('/api/absences', communicationRoutes.absences);
app.use('/api/driver', communicationRoutes.driver);
app.use('/api/bookings', bookingRoutes);
app.use('/api/enrollments', enrollmentRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/riders', riderRoutes);
// Compatibility for clients released before rider-neutral terminology.
app.use('/api/students', studentRoutes);
app.use('/api/household/places', householdPlaceRoutes);
app.use('/api/driver/trips', driverTripRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/manager', managerRoutes);
app.use('/api/vehicle-reviews', vehicleReviewRoutes);
app.use('/api/places', placesRoutes);
app.use('/api/transit', transitRoutes);
// QR Attendance (see docs/features/qr-attendance/QR_ATTENDANCE_PLAN.md)
app.use('/api/qr', qrRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/driver/boarding', driverBoardingRoutes);
app.use('/api/driver/custom-routes', customRouteRoutes);
// Mounted after the more specific driver routers above; this one owns what is
// left under /api/driver, so a new sub-router must be added before it.
app.use('/api/driver', driverAccountRoutes);
app.use('/api/app-releases', appReleaseRoutes);

// Health check endpoint (services receiving requests = keep-alive friendly).
// mode/dbName let the Developer page's sandbox badge reflect what the server actually
// connected to, rather than trusting the client-side toggle (see DEVELOPER_MODE_PLAN.md
// safety rail 6) — a client-side bug can never make prod look like sandbox this way.
app.get('/health', (req, res) => {
  const dbName = mongoose.connection?.name || null;
  const mode = dbName && dbName.toLowerCase().includes('sandbox') ? 'sandbox' : 'primary';

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    isReady: startupState.bootstrapComplete,
    mode,
    ...(process.env.NODE_ENV !== 'production' ? { dbName } : {})
  });
});

// Readiness check endpoint (all services ready including DB)
app.get('/ready', (req, res) => {
  if (startupState.bootstrapComplete) {
    return res.status(200).json({
      status: 'ready',
      message: 'All services initialized',
      timestamp: new Date().toISOString(),
      startupTimeMs: Date.now() - startupState.startTime
    });
  }
  
  res.status(202).json({
    status: 'starting',
    message: 'Services are initializing',
    dbConnected: startupState.dbConnected,
    bootstrapComplete: startupState.bootstrapComplete,
    uptime: process.uptime()
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found'
  });
});

// Setup Socket.IO
setupSocket(io);

// Centralized error handling middleware (must be last)
app.use(errorHandler);

// Start server - HTTP server listens immediately, bootstrap runs in background
const PORT = process.env.PORT || 5000;
const startServer = () => {
  try {
    const httpStartTime = Date.now();
    server.listen(PORT, () => {
      startupState.httpReady = true;
      const httpStartupTime = Date.now() - httpStartTime;
      console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
      console.log(`✅ HTTP Server listening on port ${PORT} (${httpStartupTime}ms)`);
      console.log(`🔌 Socket.IO server ready`);
      console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`⏱️  Startup timestamp: ${new Date().toISOString()}`);
      console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);
      console.log(`⏱️  Bootstrap running in background...\n`);
    });

    // Start bootstrap in the background (non-blocking)
    bootstrap();
  } catch (error) {
    console.error('❌ Server startup failed:', error.message);
    process.exit(1);
  }
};

// Only start listening when run directly (node src/server.js).
// When imported by tests (require('../../src/server')), export the app/server
// instead so supertest can drive it without spawning a real listener.
if (require.main === module) {
  startServer();

  // Handle unhandled promise rejections
  process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err);
    process.exit(1);
  });

  const gracefulShutdown = (signal) => {
    console.log(`\n🛑 Received ${signal}, starting graceful shutdown...`);
    // Tell watchers first: once server.close() has run, the sockets carrying this
    // notice are already going away and the clients never see it.
    io.emit('server:shutdown', { timestamp: new Date().toISOString() });
    server.close(async () => {
      console.log('HTTP server closed.');
      try {
        await require('./utils/googleApiUsage').flush();
        await mongoose.connection.close(false);
        console.log('MongoDB connection closed.');
        process.exit(0);
      } catch (err) {
        console.error('Error during shutdown:', err);
        process.exit(1);
      }
    });

    // Force shutdown after 10s if hanging
    setTimeout(() => {
      console.error('Could not close connections in time, forcefully shutting down');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

module.exports = app;
module.exports.app = app;
module.exports.server = server;
module.exports.startServer = startServer;
