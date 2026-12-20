#!/usr/bin/env node
// Dry-run by default. --apply backfills one stable shuttle for each currently
// assigned vehicle. Ambiguous driver assignments or enrollments stop the write.
// Run during a maintenance window after a database backup; never against an
// unknown environment. --sandbox loads .env.sandbox.
const path = require('node:path');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
require('dotenv').config({ path: path.resolve(__dirname, process.argv.includes('--sandbox') ? '../.env.sandbox' : '../.env') });

const Vehicle = require('../src/models/Vehicle');
const Driver = require('../src/models/Driver');
const DriverEnrollment = require('../src/models/DriverEnrollment');
const DriverEnrollmentKey = require('../src/models/DriverEnrollmentKey');
const VehicleLiveLocation = require('../src/models/VehicleLiveLocation');
const Shuttle = require('../src/models/Shuttle');

const id = (value) => String(value || '');

async function audit() {
  const [vehicles, drivers, enrollments, live] = await Promise.all([
    Vehicle.find({ isDeleted: false, managerId: { $ne: null } }).lean(),
    Driver.find({ managerId: { $ne: null } }).select('_id managerId isPrivate').lean(),
    DriverEnrollment.find({ status: { $in: ['ACTIVE', 'PENDING'] } }).select('studentId driverId shuttleId status').lean(),
    VehicleLiveLocation.find({ live: true }).select('vehicleId').lean()
  ]);
  const byDriver = new Map();
  for (const vehicle of vehicles) {
    if (!vehicle.driverId) continue;
    const key = id(vehicle.driverId);
    byDriver.set(key, [...(byDriver.get(key) || []), vehicle]);
  }
  const ambiguousDrivers = [...byDriver].filter(([, rows]) => rows.length > 1)
    .map(([driverId, rows]) => ({ driverId, vehicles: rows.map((v) => v.vehicleId) }));
  const driverOwners = new Map(drivers.map((driver) => [id(driver._id), id(driver.managerId)]));
  const driverById = new Map(drivers.map((driver) => [id(driver._id), driver]));
  const crossManager = vehicles.filter((v) => v.driverId && driverOwners.get(id(v.driverId)) !== id(v.managerId))
    .map((v) => ({ vehicleId: v.vehicleId, driverId: id(v.driverId) }));
  const unmappedEnrollments = enrollments.filter((e) => !e.shuttleId && (!e.driverId || !byDriver.has(id(e.driverId))))
    .map((e) => ({ enrollmentId: id(e._id), driverId: id(e.driverId) }));
  const membershipRows = new Map();
  for (const enrollment of enrollments) {
    const key = `${id(enrollment.studentId)}:${id(enrollment.shuttleId) || id(enrollment.driverId)}`;
    membershipRows.set(key, [...(membershipRows.get(key) || []), id(enrollment._id)]);
  }
  const duplicateMemberships = [...membershipRows].filter(([, rows]) => rows.length > 1)
    .map(([membership, rows]) => ({ membership, enrollmentIds: rows }));
  const existingShuttles = await Shuttle.find({ currentVehicleId: { $ne: null } }).select('currentVehicleId').lean();
  const migratedVehicles = new Set(existingShuttles.map((s) => id(s.currentVehicleId)));
  const candidates = vehicles.filter((v) => v.driverId && !migratedVehicles.has(id(v._id)));
  return {
    vehicles: vehicles.length,
    assignedVehicles: vehicles.filter((v) => v.driverId).length,
    spareVehicles: vehicles.filter((v) => !v.driverId).map((v) => v.vehicleId),
    existingShuttles: existingShuttles.length,
    candidates: candidates.map((v) => ({ vehicleId: v.vehicleId, driverId: id(v.driverId) })),
    ambiguousDrivers,
    crossManager,
    unmappedEnrollments,
    duplicateMemberships,
    activeEnrollments: enrollments.filter((e) => e.status === 'ACTIVE').length,
    pendingEnrollments: enrollments.filter((e) => e.status === 'PENDING').length,
    liveVehicles: live.map((v) => v.vehicleId),
    driverById,
    rows: candidates
  };
}

async function apply(report) {
  if (report.ambiguousDrivers.length || report.crossManager.length || report.unmappedEnrollments.length
    || report.duplicateMemberships.length || report.liveVehicles.length) {
    throw new Error('Resolve ambiguous assignments/enrollments and end live journeys before --apply');
  }
  await Shuttle.createIndexes();
  const rollbackMapping = [];
  for (const vehicle of report.rows) {
    const session = await mongoose.startSession();
    let createdShuttleId = null;
    try {
      await session.withTransaction(async () => {
        if (await Shuttle.exists({ currentVehicleId: vehicle._id }).session(session)) return;
        const [shuttle] = await Shuttle.create([{
          name: vehicle.vehicleName || vehicle.numberPlate,
          managerId: vehicle.managerId,
          organization: vehicle.organization || null,
          serviceType: vehicle.serviceType || 'PUBLIC',
          routeId: vehicle.routeId || '',
          dropRouteId: vehicle.dropRouteId || '',
          enrollmentMode: report.driverById.get(id(vehicle.driverId))?.isPrivate ? 'APPROVAL' : 'AUTOMATIC',
          currentVehicleId: vehicle._id,
          currentDriverId: vehicle.driverId,
          assignmentVersion: 0
        }], { session });
        createdShuttleId = id(shuttle._id);
        await DriverEnrollment.updateMany({ driverId: vehicle.driverId, shuttleId: null }, {
          $set: { shuttleId: shuttle._id, managerId: vehicle.managerId }
        }, { session });
        await DriverEnrollmentKey.updateOne({ driverId: vehicle.driverId, shuttleId: null }, {
          $set: { shuttleId: shuttle._id }
        }, { session });
      });
      if (createdShuttleId) rollbackMapping.push({ vehicleId: vehicle.vehicleId,
        shuttleId: createdShuttleId, driverId: id(vehicle.driverId) });
    } finally { await session.endSession(); }
  }
  // The old unique index treats every null driver as the same assignment. The
  // new partial index only protects legacy memberships; shuttle membership has
  // its own unique (rider, shuttle) index. Keep this step after backfill.
  const indexes = await DriverEnrollment.collection.indexes();
  if (indexes.some((index) => index.name === 'studentId_1_driverId_1')) {
    await DriverEnrollment.collection.dropIndex('studentId_1_driverId_1');
  }
  await DriverEnrollment.collection.createIndex({ studentId: 1, driverId: 1 }, {
    name: 'legacy_driver_membership', unique: true,
    partialFilterExpression: { shuttleId: null, driverId: { $type: 'objectId' } }
  });
  await DriverEnrollment.collection.createIndex({ studentId: 1, shuttleId: 1 }, {
    name: 'student_shuttle_membership', unique: true,
    partialFilterExpression: { shuttleId: { $type: 'objectId' } }
  });
  return rollbackMapping;
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI);
  const report = await audit();
  console.log(JSON.stringify({ ...report, rows: undefined, driverById: undefined }, null, 2));
  if (process.argv.includes('--apply')) {
    const rollbackMapping = await apply(report);
    console.log(JSON.stringify({ createdShuttles: rollbackMapping.length, rollbackMapping }, null, 2));
    console.log('Shuttle backfill complete. Re-run without --apply to verify counts.');
  } else {
    console.log('Dry run only. Pass --apply after resolving every reported ambiguity.');
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
