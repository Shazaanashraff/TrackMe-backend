const Vehicle = require('../models/Vehicle');
const Shuttle = require('../models/Shuttle');
const RiderProfile = require('../models/RiderProfile');

// What has to happen after a rider's enrollment row is deleted, whoever deleted
// it: the rider leaving (enrollmentController.leaveEnrollment) or their account
// being scheduled for deletion (services/accountDeletion.js).
//
// Their upcoming absence notices are retired, and if they were ACTIVE, a
// live-tracking socket they had open on the vehicle is told to leave the room
// now rather than when it next disconnects.
const afterEnrollmentRemoved = async (enrollment, io) => {
  // Lazy: services/communications requires models that require this file's
  // callers, and only this path needs it.
  await require('../services/communications').retireAbsences({ enrollmentId: enrollment._id });

  if (enrollment.status !== 'ACTIVE') return;
  const shuttle = enrollment.shuttleId ? await Shuttle.findById(enrollment.shuttleId)
    .select('currentVehicleId').lean() : null;
  if (shuttle) {
    io?.to(`shuttle:${enrollment.shuttleId}`).emit('shuttle:access-revoked', {
      shuttleId: String(enrollment.shuttleId), riderId: String(enrollment.studentId || '')
    });
  }
  const vehicle = shuttle?.currentVehicleId
    ? await Vehicle.findById(shuttle.currentVehicleId).select('vehicleId').lean()
    : enrollment.driverId
      ? await Vehicle.findOne({ driverId: enrollment.driverId, isDeleted: false }).select('vehicleId').lean()
      : null;
  if (vehicle) {
    io?.to(`vehicle:${vehicle.vehicleId}`).emit('vehicle:access-revoked', {
      vehicleId: vehicle.vehicleId,
      riderId: String(enrollment.studentId || '')
    });
  }
  // A client may ignore the revocation event. Remove its account sockets from
  // both rooms on the server; another rider in that household can subscribe
  // again with their own active enrollment.
  const rider = await RiderProfile.findById(enrollment.studentId).select('accountId').lean();
  const accountId = rider?.accountId || enrollment.userId;
  if (accountId) {
    const sockets = io?.in(`account:${accountId}`);
    if (shuttle) sockets?.socketsLeave(`shuttle:${enrollment.shuttleId}`);
    if (vehicle) sockets?.socketsLeave(`vehicle:${vehicle.vehicleId}`);
  }
};

module.exports = { afterEnrollmentRemoved };
