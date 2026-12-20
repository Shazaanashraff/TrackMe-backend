const mongoose = require('mongoose');
const Shuttle = require('../models/Shuttle');
const Booking = require('../models/Booking');
const Vehicle = require('../models/Vehicle');
const Driver = require('../models/Driver');
const Route = require('../models/Route');
const DriverEnrollment = require('../models/DriverEnrollment');
const VehicleLiveLocation = require('../models/VehicleLiveLocation');
const ManagerAuditLog = require('../models/ManagerAuditLog');
const DriverEnrollmentKey = require('../models/DriverEnrollmentKey');
const { resolveVehicleOrganization } = require('../utils/vehicleOrganization');
const {
  ensureShuttleKey,
  getShuttleEnrollmentKeyState,
  rotateShuttleEnrollmentKey,
  revertShuttleEnrollmentKey
} = require('../utils/shuttleEnrollmentKey');

const id = (value) => value ? String(value) : null;
const fail = (status, message) => Object.assign(new Error(message), { status });
const isObjectId = (value) => value === null || mongoose.isValidObjectId(value);
const assignmentsEnabled = () => process.env.NODE_ENV !== 'production'
  || process.env.SHUTTLE_ASSIGNMENTS_ENABLED === 'true';

async function owned(req) {
  if (!mongoose.isValidObjectId(req.params.shuttleId)) return null;
  return Shuttle.findOne({ _id: req.params.shuttleId, managerId: req.user._id });
}

function publicShuttle(shuttle) {
  const vehicle = shuttle.currentVehicleId;
  const driver = shuttle.currentDriverId;
  const vehicleReady = Boolean(vehicle && vehicle.isActive !== false && vehicle.maintenanceStatus === 'ACTIVE');
  const driverReady = Boolean(driver && driver.isActive !== false);
  return {
    _id: shuttle._id,
    name: shuttle.name,
    managerId: shuttle.managerId,
    organization: shuttle.organization,
    serviceType: shuttle.serviceType,
    routeId: shuttle.routeId,
    dropRouteId: shuttle.dropRouteId,
    enrollmentMode: shuttle.enrollmentMode,
    status: shuttle.status,
    assignmentVersion: shuttle.assignmentVersion,
    currentVehicle: vehicle || null,
    currentDriver: driver || null,
    ready: shuttle.status === 'ACTIVE' && vehicleReady && driverReady
  };
}

const populate = (query) => query
  .populate('organization', 'name serviceType')
  .populate('currentVehicleId', 'vehicleId vehicleName numberPlate isActive maintenanceStatus')
  .populate('currentDriverId', 'name driverCode isActive');

exports.getManagerShuttles = async (req, res, next) => {
  try {
    const shuttles = await populate(Shuttle.find({ managerId: req.user._id, status: { $ne: 'ARCHIVED' } })
      .sort({ createdAt: -1 })).lean();
    const counts = shuttles.length ? await DriverEnrollment.aggregate([
      { $match: { shuttleId: { $in: shuttles.map((s) => s._id) }, status: { $in: ['ACTIVE', 'PENDING'] } } },
      { $group: {
        _id: '$shuttleId',
        riderCount: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
        pendingCount: { $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] } }
      } }
    ]) : [];
    const byId = new Map(counts.map((row) => [id(row._id), row]));
    return res.json({ success: true, assignmentEnabled: assignmentsEnabled(), data: shuttles.map((shuttle) => ({
      ...publicShuttle(shuttle),
      riderCount: byId.get(id(shuttle._id))?.riderCount || 0,
      pendingCount: byId.get(id(shuttle._id))?.pendingCount || 0
    })) });
  } catch (error) { next(error); }
};

exports.updateManagerShuttle = async (req, res, next) => {
  if (!assignmentsEnabled()) return res.status(503).json({ success: false, message: 'Shuttles are not enabled for this deployment' });
  const input = req.body || {};
  if (!mongoose.isValidObjectId(req.params.shuttleId)) {
    return res.status(404).json({ success: false, message: 'Service not found' });
  }
  const allowed = ['name', 'organizationId', 'organizationCategory', 'routeId', 'enrollmentMode', 'status', 'expectedVersion'];
  if (Object.keys(input).some((key) => !allowed.includes(key))) {
    return res.status(400).json({ success: false, message: 'Unsupported shuttle field' });
  }
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const shuttle = await Shuttle.findOne({ _id: req.params.shuttleId, managerId: req.user._id,
        status: { $ne: 'ARCHIVED' } }).session(session);
      if (!shuttle) throw fail(404, 'Service not found');
      if (Number(input.expectedVersion) !== shuttle.assignmentVersion) throw fail(409, 'Service changed. Refresh and try again.');
      const previous = { name: shuttle.name, organization: id(shuttle.organization),
        routeId: shuttle.routeId, enrollmentMode: shuttle.enrollmentMode, status: shuttle.status };
      if (input.name !== undefined) {
        shuttle.name = String(input.name).trim();
        if (!shuttle.name) throw fail(400, 'Shuttle name is required');
      }
      if (input.enrollmentMode !== undefined) {
        if (!['AUTOMATIC', 'APPROVAL'].includes(input.enrollmentMode)) throw fail(400, 'Invalid enrollment mode');
        shuttle.enrollmentMode = input.enrollmentMode;
      }
      if (input.status !== undefined) {
        if (!['ACTIVE', 'PAUSED'].includes(input.status)) throw fail(400, 'Invalid shuttle status');
        shuttle.status = input.status;
      }
      if (input.organizationId !== undefined) {
        const org = await resolveVehicleOrganization(input, req.user);
        if (org.error) throw fail(org.error.status, org.error.message);
        if (id(org.organizationId) !== id(shuttle.organization)
          && await DriverEnrollment.exists({ shuttleId: shuttle._id, status: { $in: ['ACTIVE', 'PENDING'] } }).session(session)) {
          throw fail(409, 'Move or close current rider enrollments before changing this shuttle’s organization');
        }
        shuttle.organization = org.organizationId;
        shuttle.serviceType = org.serviceType;
      }
      if (input.routeId !== undefined) shuttle.routeId = String(input.routeId || '').trim();
      if (shuttle.routeId) {
        const route = await Route.findOne({ routeId: shuttle.routeId, isDeleted: false,
          $or: [{ managerId: null }, { managerId: req.user._id }] }).select('serviceType').session(session);
        if (!route || (route.serviceType && route.serviceType !== shuttle.serviceType)) {
          throw fail(400, 'Route does not match this shuttle service');
        }
      }
      const changedService = previous.organization !== id(shuttle.organization)
        || previous.routeId !== shuttle.routeId || previous.status !== shuttle.status;
      if (changedService && shuttle.currentVehicleId) {
        const vehicle = await Vehicle.findById(shuttle.currentVehicleId).session(session);
        if (vehicle && await VehicleLiveLocation.exists({ vehicleId: vehicle.vehicleId, live: true }).session(session)) {
          throw fail(409, 'End the live journey before changing service settings');
        }
        if (vehicle) await Vehicle.updateOne({ _id: vehicle._id }, { $set: {
          organization: shuttle.organization, serviceType: shuttle.serviceType,
          routeId: shuttle.routeId, dropRouteId: shuttle.dropRouteId
        } }, { session });
      }
      if (changedService && shuttle.currentDriverId) {
        await Driver.updateOne({ _id: shuttle.currentDriverId }, { $set: {
          organization: shuttle.organization
        } }, { session });
      }
      shuttle.assignmentVersion += 1;
      await shuttle.save({ session });
      await ManagerAuditLog.create([{
        managerId: req.user._id, actorId: req.user._id, actorRole: 'admin',
        action: 'SHUTTLE_SETTINGS_CHANGED', entityType: 'SHUTTLE', entityId: id(shuttle._id),
        metadata: { before: previous, after: { name: shuttle.name, organization: id(shuttle.organization),
          routeId: shuttle.routeId, enrollmentMode: shuttle.enrollmentMode, status: shuttle.status } }
      }], { session });
      result = shuttle;
    });
    req.app.get('io')?.to(`shuttle:${result._id}`).emit('shuttle:assignment', {
      shuttleId: id(result._id), vehicleId: id(result.currentVehicleId),
      driverId: id(result.currentDriverId), version: result.assignmentVersion
    });
    const updated = await populate(Shuttle.findById(result._id)).lean();
    return res.json({ success: true, data: publicShuttle(updated) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    next(error);
  } finally { await session.endSession(); }
};

exports.updateShuttleAssignment = async (req, res, next) => {
  if (!assignmentsEnabled()) return res.status(503).json({
    success: false, message: 'Shuttle assignment changes are not enabled for this deployment'
  });
  const { vehicleId, driverId, expectedVersions, reason, swap = false, enrollmentMode = 'AUTOMATIC' } = req.body || {};
  if (vehicleId === undefined || driverId === undefined || !isObjectId(vehicleId) || !isObjectId(driverId)) {
    return res.status(400).json({ success: false, message: 'Provide a vehicle and driver ID, or null to unassign' });
  }
  if (!expectedVersions || typeof expectedVersions !== 'object') {
    return res.status(400).json({ success: false, message: 'Current assignment versions are required' });
  }
  const session = await mongoose.startSession();
  let changed = [];
  let vacatedVehicleNumbers = [];
  let notifyDriverIds = [];
  let revokedDriverRooms = [];
  try {
    await session.withTransaction(async () => {
      const initial = req.params.initialVehicleId;
      if (initial && (initial !== vehicleId || !driverId || swap || !['AUTOMATIC', 'APPROVAL'].includes(enrollmentMode))) {
        throw fail(400, 'Choose an available vehicle, driver and enrollment policy');
      }
      if (!initial && !mongoose.isValidObjectId(req.params.shuttleId)) throw fail(404, 'Service not found');
      let target = initial ? null : await Shuttle.findOne({
        _id: req.params.shuttleId, managerId: req.user._id, status: { $ne: 'ARCHIVED' }
      }).session(session);
      if (!initial && !target) throw fail(404, 'Service not found');

      const vehicle = vehicleId
        ? await Vehicle.findOne({ _id: vehicleId, managerId: req.user._id, isDeleted: false }).session(session)
        : null;
      const driver = driverId
        ? await Driver.findOne({ _id: driverId, managerId: req.user._id, retiredAt: null }).session(session)
        : null;
      if (vehicleId && !vehicle) throw fail(404, 'Vehicle not found in your fleet');
      if (driverId && !driver) throw fail(404, 'Driver not found in your team');
      if (vehicle && (vehicle.isActive === false || vehicle.maintenanceStatus !== 'ACTIVE')) {
        throw fail(409, 'This vehicle is unavailable');
      }
      if (driver && driver.isActive === false) throw fail(409, 'This driver is disabled');

      if (initial) {
        if (vehicle.driverId || await Shuttle.exists({ currentVehicleId: vehicle._id }).session(session)) {
          throw fail(409, 'This vehicle already has an assignment. Refresh the fleet.');
        }
        target = new Shuttle({
          managerId: req.user._id, name: vehicle.vehicleName || vehicle.numberPlate,
          serviceType: vehicle.serviceType, organization: vehicle.organization,
          routeId: vehicle.routeId, dropRouteId: vehicle.dropRouteId, enrollmentMode
        });
      }
      const collisionFilters = [
        ...(vehicle ? [{ currentVehicleId: vehicle._id }] : []),
        ...(driver ? [{ currentDriverId: driver._id }] : [])
      ];
      const collisions = collisionFilters.length ? await Shuttle.find({
        managerId: req.user._id,
        _id: { $ne: target._id },
        $or: collisionFilters
      }).session(session) : [];
      if (initial && collisions.length) throw fail(409, 'Select an unassigned driver');
      if (swap && (collisions.length !== 1 || !target.currentVehicleId || !target.currentDriverId
        || !vehicle || !driver || !collisions[0].currentVehicleId || !collisions[0].currentDriverId
        || (id(target.currentVehicleId) !== vehicleId && id(target.currentDriverId) !== driverId))) {
        throw fail(409, 'Swap only one driver or vehicle between two complete services');
      }
      const touched = [target, ...collisions];
      if (vehicle?.driverId && !touched.some((shuttle) =>
        id(shuttle.currentVehicleId) === id(vehicle._id))) {
        throw fail(409, 'This vehicle still has a legacy driver assignment. Migrate it before moving.');
      }
      if (driver) {
        const legacyVehicle = await Vehicle.findOne({ driverId: driver._id, isDeleted: false }).session(session);
        if (legacyVehicle && !touched.some((shuttle) =>
          id(shuttle.currentVehicleId) === id(legacyVehicle._id))) {
          throw fail(409, 'This driver still has a legacy vehicle assignment. Migrate it before moving.');
        }
      }
      for (const shuttle of touched) {
        if (!initial && Number(expectedVersions[id(shuttle._id)]) !== shuttle.assignmentVersion) {
          throw fail(409, 'Assignments changed. Refresh and review the proposed move again.');
        }
      }

      const old = new Map(touched.map((shuttle) => [id(shuttle._id), {
        vehicleId: id(shuttle.currentVehicleId), driverId: id(shuttle.currentDriverId)
      }]));
      const affectedVehicleIds = [...new Set([
        ...touched.map((shuttle) => id(shuttle.currentVehicleId)), id(vehicle?._id)
      ].filter(Boolean))];
      const affectedVehicles = affectedVehicleIds.length
        ? await Vehicle.find({ _id: { $in: affectedVehicleIds } }).session(session)
        : [];
      if (affectedVehicles.length) {
        const live = await VehicleLiveLocation.exists({
          vehicleId: { $in: affectedVehicles.map((v) => v.vehicleId) }, live: true
        }).session(session);
        if (live) throw fail(409, 'End the live journey before changing an assignment');
      }

      const changingVehicle = !initial && id(target.currentVehicleId) !== id(vehicle?._id);
      if (changingVehicle) {
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        if (await Booking.exists({ vehicleId: { $in: affectedVehicleIds },
          status: { $in: ['PENDING_PAYMENT', 'CONFIRMED'] }, journeyDate: { $gte: today } }).session(session)) {
          throw fail(409, 'Resolve upcoming seat bookings before changing vehicles');
        }
      }
      if (swap) {
        const previousVehicle = affectedVehicles.find((v) => id(v._id) === id(target.currentVehicleId));
        if (!previousVehicle || previousVehicle.isDeleted || previousVehicle.isActive === false
          || previousVehicle.maintenanceStatus !== 'ACTIVE' || !await Driver.exists({
            _id: target.currentDriverId, managerId: req.user._id, isActive: true, retiredAt: null
          }).session(session)) throw fail(409, 'Both assignments must be available to swap');
      }

      // Free occupied assets first so the unique indexes can accept the new pair.
      for (const shuttle of collisions) {
        if (vehicle && id(shuttle.currentVehicleId) === id(vehicle._id)) shuttle.currentVehicleId = null;
        if (driver && id(shuttle.currentDriverId) === id(driver._id)) shuttle.currentDriverId = null;
        shuttle.assignmentVersion += 1;
        await shuttle.save({ session });
      }
      target.currentVehicleId = vehicle?._id || null;
      target.currentDriverId = driver?._id || null;
      target.assignmentVersion += 1;
      await target.save({ session });

      if (swap) {
        const other = collisions[0];
        const previous = old.get(id(target._id));
        if (changingVehicle) other.currentVehicleId = previous.vehicleId;
        else other.currentDriverId = previous.driverId;
        await other.save({ session });
      }
      for (const service of touched) {
        const assigned = affectedVehicles.find((v) => id(v._id) === id(service.currentVehicleId));
        if (assigned && assigned.seatCapacity && id(assigned._id) !== old.get(id(service._id)).vehicleId) {
          const riders = await DriverEnrollment.countDocuments({ shuttleId: service._id, status: 'ACTIVE' }).session(session);
          if (riders > assigned.seatCapacity) throw fail(409, 'The replacement vehicle has too few seats');
        }
        if (service.currentDriverId && service.currentVehicleId) await ensureShuttleKey(service._id, session);
      }
      const after = new Map(touched.map((shuttle) => [id(shuttle._id), {
        vehicleId: id(shuttle.currentVehicleId), driverId: id(shuttle.currentDriverId), version: shuttle.assignmentVersion
      }]));
      revokedDriverRooms = touched.flatMap((shuttle) => {
        const before = old.get(id(shuttle._id));
        if (!before?.driverId || before.driverId === id(shuttle.currentDriverId)) return [];
        const vehicleNumber = affectedVehicles.find((asset) => id(asset._id) === before.vehicleId)?.vehicleId;
        return [{ driverId: before.driverId, shuttleId: id(shuttle._id), vehicleNumber }];
      });
      vacatedVehicleNumbers = touched.flatMap((shuttle) => {
        const beforeVehicleId = old.get(id(shuttle._id))?.vehicleId;
        if (!beforeVehicleId || beforeVehicleId === id(shuttle.currentVehicleId)) return [];
        const asset = affectedVehicles.find((vehicle) => id(vehicle._id) === beforeVehicleId);
        return asset ? [asset.vehicleId] : [];
      });
      // Existing driver and vehicle clients still read these fields. They are
      // mirrors of the Shuttle assignment until those clients are retired.
      for (const asset of affectedVehicles) {
        const assigned = touched.find((shuttle) => id(shuttle.currentVehicleId) === id(asset._id));
        await Vehicle.updateOne({ _id: asset._id }, { $set: {
          driverId: assigned?.currentDriverId || null,
          customRouteEnabled: assigned ? Boolean(affectedVehicles.find((source) =>
            id(source._id) === (old.get(id(assigned._id)).vehicleId || id(asset._id)))?.customRouteEnabled) : false,
          organization: assigned?.organization || null,
          serviceType: assigned?.serviceType || 'PUBLIC',
          routeId: assigned?.routeId || '',
          dropRouteId: assigned?.dropRouteId || ''
        } }, { session });
      }
      const affectedDriverIds = [...new Set([
        ...touched.map((shuttle) => old.get(id(shuttle._id))?.driverId), id(driver?._id)
      ].filter(Boolean))];
      notifyDriverIds = affectedDriverIds;
      for (const personId of affectedDriverIds) {
        const assigned = touched.find((shuttle) => id(shuttle.currentDriverId) === personId);
        await Driver.updateOne({ _id: personId }, { $set: {
          organization: assigned?.organization || null
        } }, { session });
      }
      // A driver key issued before this shuttle existed becomes a fixed alias
      // for the first shuttle it served. Moving the driver never moves that key.
      if (driver) await DriverEnrollmentKey.updateOne({ driverId: driver._id, shuttleId: null }, {
        $set: { shuttleId: target._id }
      }, { session });
      // Existing boarding, roster, and notification paths still query the
      // driver snapshot. Keep it in step while shuttleId remains the durable
      // membership owner. An unassigned shuttle keeps its riders with null.
      for (const shuttle of touched) {
        await DriverEnrollment.updateMany({ shuttleId: shuttle._id }, {
          $set: { driverId: shuttle.currentDriverId || null }
        }, { session });
      }
      await ManagerAuditLog.create(touched.map((shuttle) => ({
        managerId: req.user._id, actorId: req.user._id, actorRole: 'admin',
        action: 'SHUTTLE_ASSIGNMENT_CHANGED', entityType: 'SHUTTLE', entityId: id(shuttle._id),
        metadata: { before: old.get(id(shuttle._id)), after: after.get(id(shuttle._id)), reason: String(reason || '').trim() }
      })), { session, ordered: true });
      changed = touched.map((shuttle) => ({ shuttleId: id(shuttle._id), ...after.get(id(shuttle._id)) }));
    });

    const io = req.app.get('io');
    for (const vehicleNumber of vacatedVehicleNumbers) {
      io?.to(`vehicle:${vehicleNumber}`).emit('vehicle:status', {
        vehicleId: vehicleNumber, live: false, reason: 'ASSIGNMENT_CHANGED'
      });
      // Previously authorized vehicle-room subscribers must not receive the
      // replacement shuttle's fixes after this vehicle changes service.
      io?.in(`vehicle:${vehicleNumber}`).socketsLeave(`vehicle:${vehicleNumber}`);
    }
    // A replaced driver may still have a socket in the old shuttle and vehicle
    // rooms. Remove those subscriptions before the replacement starts tracking.
    for (const row of revokedDriverRooms) {
      io?.in(`driver:${row.driverId}`).socketsLeave(`shuttle:${row.shuttleId}`);
      if (row.vehicleNumber) io?.in(`driver:${row.driverId}`).socketsLeave(`vehicle:${row.vehicleNumber}`);
    }
    for (const row of changed) io?.to(`shuttle:${row.shuttleId}`).emit('shuttle:assignment', row);
    for (const driverId of notifyDriverIds) io?.to(`driver:${driverId}`).emit('driver:assignment', {
      changedShuttles: changed.map((row) => row.shuttleId)
    });
    return res.json({ success: true, data: changed });
  } catch (error) {
    if (error.status || error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(error.status || 409).json({ success: false, message: error.status
        ? error.message : 'Assignments changed. Refresh and try again.' });
    }
    return next(error);
  } finally {
    await session.endSession();
  }
};

async function withOwnedShuttle(req, res, next, action) {
  try {
    const shuttle = await owned(req);
    if (!shuttle || shuttle.status === 'ARCHIVED') return res.status(404).json({ success: false, message: 'Service not found' });
    return await action(shuttle);
  } catch (error) { return next(error); }
}

async function keyReady(shuttle) {
  if (shuttle.status !== 'ACTIVE' || !shuttle.currentVehicleId || !shuttle.currentDriverId) return false;
  const vehicle = await Vehicle.findOne({ _id: shuttle.currentVehicleId, isDeleted: false, isActive: true,
    maintenanceStatus: 'ACTIVE' }).select('_id').lean();
  const driver = await Driver.findOne({ _id: shuttle.currentDriverId, isActive: true }).select('_id').lean();
  return Boolean(vehicle && driver);
}

exports.getShuttleKey = (req, res, next) => withOwnedShuttle(req, res, next, async (shuttle) => {
  if (!assignmentsEnabled()) {
    return res.status(503).json({ success: false, message: 'Shuttles are not enabled for this deployment' });
  }
  if (!await keyReady(shuttle)) {
    return res.status(409).json({ success: false, message: 'Assign an active vehicle and driver before sharing the key' });
  }
  const data = await getShuttleEnrollmentKeyState(shuttle._id);
  return res.json({ success: true, data });
});
exports.rotateShuttleKey = (req, res, next) => withOwnedShuttle(req, res, next, async (shuttle) => {
  if (!assignmentsEnabled()) {
    return res.status(503).json({ success: false, message: 'Shuttles are not enabled for this deployment' });
  }
  if (!await keyReady(shuttle)) {
    return res.status(409).json({ success: false, message: 'Assign an active vehicle and driver before sharing the key' });
  }
  const enrollmentKey = await rotateShuttleEnrollmentKey(shuttle._id);
  return res.json({ success: true, data: { enrollmentKey, canRevert: true } });
});
exports.revertShuttleKey = (req, res, next) => withOwnedShuttle(req, res, next, async (shuttle) => {
  if (!assignmentsEnabled()) {
    return res.status(503).json({ success: false, message: 'Shuttles are not enabled for this deployment' });
  }
  if (!await keyReady(shuttle)) {
    return res.status(409).json({ success: false, message: 'Assign an active vehicle and driver before sharing the key' });
  }
  const enrollmentKey = await revertShuttleEnrollmentKey(shuttle._id);
  if (!enrollmentKey) return res.status(409).json({ success: false, message: 'No previous key to restore' });
  return res.json({ success: true, data: { enrollmentKey, canRevert: false } });
});
