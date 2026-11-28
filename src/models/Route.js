const mongoose = require('mongoose');

const SERVICE_TYPES = ['PUBLIC', 'SCHOOL', 'UNIVERSITY', 'OFFICE'];
const ORIGIN_TYPES = ['SYSTEM', 'RECORDED'];
// RECORDING = custom route still collecting its recording rides; PENDING_REVIEW = rides
// merged, waiting for the manager to confirm; ACTIVE = live. Public routes are always ACTIVE.
const ROUTE_STATUSES = ['ACTIVE', 'RECORDING', 'PENDING_REVIEW'];
// Which journey a custom route is: the morning pickup (homes -> school) or the
// afternoon drop (school -> homes). The two take different roads and stops, so each
// is its own route, linked through pairedRouteId. See docs/modules/CUSTOM_ROUTES.md.
const ROUTE_DIRECTIONS = ['PICKUP', 'DROP'];

const routeSchema = new mongoose.Schema({
  routeId: {
    type: String,
    required: [true, 'Route ID is required'],
    unique: true,
    trim: true,
    uppercase: true
  },
  routeName: {
    type: String,
    required: [true, 'Route name is required'],
    trim: true
  },
  source: {
    type: String,
    required: [true, 'Source is required'],
    trim: true
  },
  destination: {
    type: String,
    required: [true, 'Destination is required'],
    trim: true
  },
  // Sri Lanka province this route operates in, derived from its stop coordinates.
  // Used to route ownership to the matching province manager account.
  province: {
    type: String,
    default: ''
  },
  distance: {
    type: Number,
    required: [true, 'Distance is required'],
    min: [0, 'Distance must be greater than 0']
  },
  estimatedTime: {
    type: Number,
    default: 0,
    min: [0, 'Estimated time must be at least 0']
  },
  fare: {
    type: Number,
    required: [true, 'Fare is required'],
    min: [0, 'Fare must be greater than 0']
  },
  serviceType: {
    type: String,
    enum: SERVICE_TYPES,
    default: 'PUBLIC',
    uppercase: true
  },
  stopsCount: {
    type: Number,
    default: 0,
    min: [0, 'Stops count must be at least 0']
  },
  stops: [
    {
      stopName: String,
      order: Number,
      lat: Number,
      lng: Number
    }
  ],
  // Real road geometry for the route, stored as a Google-encoded polyline. Filled
  // by scripts/backfill-route-geometry.js from a matched Google Transit line, so the
  // map draws an accurate, stable line without a live API call. Empty = no accurate
  // geometry available (we never store an invented/guessed line here).
  pathPolyline: {
    type: String,
    default: ''
  },
  // Return-direction geometry (destination -> origin). Many routes take a slightly
  // different road on the way back (one-way sections/loops); drawing both gives the
  // full there-and-back shape. Empty when the return path isn't available/different.
  pathPolylineReturn: {
    type: String,
    default: ''
  },
  isActive: {
    type: Boolean,
    default: true
  },
  isDeleted: {
    type: Boolean,
    default: false
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Manager'
  },
  managerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Manager',
    default: null
  },
  origin: {
    type: String,
    enum: ORIGIN_TYPES,
    default: 'SYSTEM'
  },
  // Custom (driver-recorded) routes move RECORDING -> PENDING_REVIEW -> ACTIVE and are
  // hidden from riders until ACTIVE. See docs/modules/CUSTOM_ROUTES.md.
  status: {
    type: String,
    enum: ROUTE_STATUSES,
    default: 'ACTIVE'
  },
  // Custom routes only. Existing custom routes are pickup routes.
  direction: {
    type: String,
    enum: ROUTE_DIRECTIONS,
    default: 'PICKUP'
  },
  // The routeId of the other journey of the same vehicle (pickup <-> drop), or ''.
  pairedRouteId: {
    type: String,
    default: '',
    trim: true,
    uppercase: true
  },
  recordedMeta: {
    recordedByDriverId: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver', default: null },
    recordedByVehicleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', default: null },
    recordedAt: { type: Date, default: null },
    rawPointCount: { type: Number, default: 0 },
    snapped: { type: Boolean, default: false }
  },
  // Progress and result of the recording rides for a custom route.
  recording: {
    requiredRuns: { type: Number, default: 5 },
    acceptedRuns: { type: Number, default: 0 },
    confidence: { type: Number, default: null },
    // '' or 'RUNS_DISAGREE' (the rides did not agree well enough to trust blindly)
    warning: { type: String, default: '' },
    builtAt: { type: Date, default: null },
    // Candidate geometry while a live route is being re-recorded: it replaces the
    // live line only when the manager confirms, so a live route is never blanked.
    candidate: {
      pathPolyline: { type: String, default: '' },
      stops: [{ stopName: String, order: Number, lat: Number, lng: Number }],
      distance: { type: Number, default: 0 },
      estimatedTime: { type: Number, default: 0 }
    }
  },
  // QR Attendance (see docs/features/qr-attendance/QR_SYSTEM.md). Manager-owned toggle —
  // when true, a driver's vehicle on this route may record BOARD/ALIGHT scans.
  qrEnabled: { type: Boolean, default: false }
}, {
  timestamps: true
});

// Index for faster queries
// Note: routeId already has a unique index from `unique: true` on the field.
routeSchema.index({ isActive: 1, isDeleted: 1 });
routeSchema.index({ managerId: 1, origin: 1, status: 1, isDeleted: 1 });
routeSchema.index({ serviceType: 1, isActive: 1, isDeleted: 1 });
routeSchema.index({ managerId: 1, status: 1, isDeleted: 1 });
routeSchema.index({ province: 1 });

routeSchema.statics.DIRECTIONS = ROUTE_DIRECTIONS;

module.exports = mongoose.model('Route', routeSchema);
