const mongoose = require('mongoose');

// A driver acts on the manager's behalf in one place: creating a vehicle's custom route
// (CUSTOM_ROUTE_CREATED_BY_DRIVER, see docs/modules/CUSTOM_ROUTES.md).
const ACTOR_MODEL_BY_ROLE = { admin: 'Manager', 'super-admin': 'SuperAdmin', driver: 'Driver' };

const managerAuditLogSchema = new mongoose.Schema({
  managerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Manager',
    required: true,
    index: true
  },
  action: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  entityType: {
    type: String,
    enum: ['VEHICLE', 'VEHICLE_REQUEST', 'VEHICLE_ACCOUNT', 'DRIVER', 'ROUTE', 'ROUTE_CHANGE_REQUEST', 'ROUTE_JOIN_REQUEST', 'ROUTE_MEMBERSHIP', 'SHUTTLE'],
    required: true
  },
  entityId: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  actorRole: {
    type: String,
    enum: ['admin', 'super-admin', 'driver'],
    required: true
  },
  // Derived from actorRole (see pre-validate hook below) so actorId can be
  // populated correctly even though it points to different collections
  // depending on who the actor was.
  actorModel: {
    type: String,
    enum: ['Manager', 'SuperAdmin', 'Driver']
  },
  actorId: {
    type: mongoose.Schema.Types.ObjectId,
    refPath: 'actorModel',
    required: true
  }
}, {
  timestamps: true
});

managerAuditLogSchema.pre('validate', function deriveActorModel(next) {
  this.actorModel = ACTOR_MODEL_BY_ROLE[this.actorRole] || this.actorModel;
  next();
});

managerAuditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('ManagerAuditLog', managerAuditLogSchema);
