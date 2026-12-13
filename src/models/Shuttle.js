const mongoose = require('mongoose');

// The continuing rider service. Physical vehicles and people can change without
// changing the enrollment, route, organization, or key passengers were given.
const shuttleSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  managerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Manager', required: true, index: true },
  organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', default: null },
  serviceType: { type: String, enum: ['PUBLIC', 'SCHOOL', 'UNIVERSITY', 'OFFICE'], default: 'PUBLIC' },
  routeId: { type: String, default: '' },
  dropRouteId: { type: String, default: '' },
  enrollmentMode: { type: String, enum: ['AUTOMATIC', 'APPROVAL'], default: 'AUTOMATIC' },
  status: { type: String, enum: ['ACTIVE', 'PAUSED', 'ARCHIVED'], default: 'ACTIVE', index: true },
  currentVehicleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', default: null },
  currentDriverId: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver', default: null },
  assignmentVersion: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

shuttleSchema.index({ managerId: 1, status: 1, createdAt: -1 });
// Archived shuttles clear their assignments. These indexes guard the active
// pairing even if two manager requests race before either UI refreshes.
shuttleSchema.index({ currentVehicleId: 1 }, {
  unique: true,
  partialFilterExpression: { currentVehicleId: { $type: 'objectId' } }
});
shuttleSchema.index({ currentDriverId: 1 }, {
  unique: true,
  partialFilterExpression: { currentDriverId: { $type: 'objectId' } }
});

module.exports = mongoose.model('Shuttle', shuttleSchema);
