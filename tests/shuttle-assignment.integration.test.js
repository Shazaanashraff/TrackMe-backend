const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

mongoose.set('autoIndex', false);
process.env.JWT_SECRET = 'shuttle-assignment-test-secret-only';

const Shuttle = require('../src/models/Shuttle');
const Vehicle = require('../src/models/Vehicle');
const Driver = require('../src/models/Driver');
const DriverEnrollment = require('../src/models/DriverEnrollment');
const VehicleLiveLocation = require('../src/models/VehicleLiveLocation');
const ShuttleEnrollmentKey = require('../src/models/ShuttleEnrollmentKey');
const { getShuttleEnrollmentKeyState } = require('../src/utils/shuttleEnrollmentKey');
const { updateShuttleAssignment } = require('../src/controllers/managerShuttlesController');

let database;
before(async () => {
  database = await MongoMemoryReplSet.create({
    binary: { version: '8.2.6' }, replSet: { count: 1 },
    instanceOpts: [{ launchTimeout: 60000 }]
  });
  await mongoose.connect(database.getUri());
  await Promise.all([Shuttle.createIndexes(), DriverEnrollment.createIndexes(), ShuttleEnrollmentKey.createIndexes()]);
});
after(async () => { await mongoose.disconnect(); await database?.stop(); });

const oid = () => new mongoose.Types.ObjectId();
async function callAssignment(managerId, shuttleId, body) {
  const response = { statusCode: 200 };
  response.status = (code) => { response.statusCode = code; return response; };
  response.json = (payload) => { response.body = payload; return response; };
  await updateShuttleAssignment({
    user: { _id: managerId }, params: { shuttleId: String(shuttleId) }, body,
    app: { get: () => ({ to: () => ({ emit: () => {} }), in: () => ({ socketsLeave: () => {} }) }) }
  }, response, (error) => { throw error; });
  return response;
}

test('moving a driver and vehicle keeps each rider on the original shuttle', async () => {
  const managerId = oid();
  const driver1 = oid(); const driver2 = oid();
  const vehicle1 = oid(); const vehicle2 = oid();
  const rider1 = oid(); const rider2 = oid();
  await Driver.collection.insertMany([
    { _id: driver1, name: 'First driver', managerId, isActive: true },
    { _id: driver2, name: 'Second driver', managerId, isActive: true }
  ]);
  await Vehicle.collection.insertMany([
    { _id: vehicle1, vehicleId: 'VH-ONE', vehicleName: 'One', numberPlate: 'ABC-1111',
      registrationNumber: 'ABC-1111', managerId, driverId: driver1, isActive: true,
      isDeleted: false, maintenanceStatus: 'ACTIVE', serviceType: 'PUBLIC' },
    { _id: vehicle2, vehicleId: 'VH-TWO', vehicleName: 'Two', numberPlate: 'ABC-2222',
      registrationNumber: 'ABC-2222', managerId, driverId: driver2, isActive: true,
      isDeleted: false, maintenanceStatus: 'ACTIVE', serviceType: 'PUBLIC' }
  ]);
  const shuttle1 = await Shuttle.create({ name: 'Morning', managerId, currentVehicleId: vehicle1,
    currentDriverId: driver1 });
  const shuttle2 = await Shuttle.create({ name: 'Afternoon', managerId, currentVehicleId: vehicle2,
    currentDriverId: driver2 });
  await DriverEnrollment.collection.insertMany([
    { studentId: rider1, shuttleId: shuttle1._id, driverId: driver1, managerId, status: 'ACTIVE' },
    { studentId: rider2, shuttleId: shuttle2._id, driverId: driver2, managerId, status: 'ACTIVE' }
  ]);
  const keyBefore = (await getShuttleEnrollmentKeyState(shuttle1._id)).enrollmentKey;

  const movedDriver = await callAssignment(managerId, shuttle1._id, {
    vehicleId: vehicle1, driverId: driver2,
    expectedVersions: { [shuttle1._id]: 0, [shuttle2._id]: 0 }, reason: 'Substitute driver'
  });
  assert.equal(movedDriver.statusCode, 200, JSON.stringify(movedDriver.body));
  assert.equal(String((await Shuttle.findById(shuttle1._id)).currentDriverId), String(driver2));
  assert.equal((await Shuttle.findById(shuttle2._id)).currentDriverId, null);
  assert.equal(String((await DriverEnrollment.findOne({ studentId: rider1 })).shuttleId), String(shuttle1._id));
  assert.equal(String((await DriverEnrollment.findOne({ studentId: rider1 })).driverId), String(driver2));
  assert.equal((await DriverEnrollment.findOne({ studentId: rider2 })).driverId, null);
  assert.equal((await getShuttleEnrollmentKeyState(shuttle1._id)).enrollmentKey, keyBefore);

  const stale = await callAssignment(managerId, shuttle1._id, {
    vehicleId: vehicle2, driverId: driver2,
    expectedVersions: { [shuttle1._id]: 0, [shuttle2._id]: 0 }
  });
  assert.equal(stale.statusCode, 409);

  const movedVehicle = await callAssignment(managerId, shuttle1._id, {
    vehicleId: vehicle2, driverId: driver2,
    expectedVersions: { [shuttle1._id]: 1, [shuttle2._id]: 1 }, reason: 'Replacement vehicle'
  });
  assert.equal(movedVehicle.statusCode, 200, JSON.stringify(movedVehicle.body));
  assert.equal(String((await Shuttle.findById(shuttle1._id)).currentVehicleId), String(vehicle2));
  assert.equal((await Vehicle.findById(vehicle1)).driverId, null);
  assert.equal(String((await Vehicle.findById(vehicle2)).driverId), String(driver2));
  assert.equal((await getShuttleEnrollmentKeyState(shuttle1._id)).enrollmentKey, keyBefore);

  await VehicleLiveLocation.create({ vehicleId: 'VH-TWO', live: true });
  const whileLive = await callAssignment(managerId, shuttle1._id, {
    vehicleId: null, driverId: null, expectedVersions: { [shuttle1._id]: 2 }
  });
  assert.equal(whileLive.statusCode, 409);
  assert.equal(String((await Shuttle.findById(shuttle1._id)).currentVehicleId), String(vehicle2));
});
