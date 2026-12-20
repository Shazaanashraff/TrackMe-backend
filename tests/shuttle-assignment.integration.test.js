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
    user: { _id: managerId }, params: shuttleId ? { shuttleId: String(shuttleId) } : { initialVehicleId: body.vehicleId }, body,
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

test('migration preserves riders and keys, and a paused shuttle cannot issue a driver key', async () => {
  const { promisify } = require('node:util');
  const exec = promisify(require('node:child_process').execFile);
  const keys = require('../src/controllers/managerDriversController');
  const { ensureDriverEnrollmentKey, findLegacyEnrollmentTarget } = require('../src/utils/enrollmentKey');
  const managerId = oid();
  const driverId = oid();
  const vehicleId = oid();
  const studentId = oid();
  await VehicleLiveLocation.updateMany({ live: true }, { $set: { live: false } });
  await Driver.collection.insertOne({ _id: driverId, managerId, isActive: true, isPrivate: true });
  await Vehicle.collection.insertOne({ _id: vehicleId, managerId, driverId, vehicleId: 'VH-OLD',
    numberPlate: 'TST-0004', isActive: true, maintenanceStatus: 'ACTIVE', isDeleted: false });
  await DriverEnrollment.collection.insertOne({ studentId, driverId, status: 'ACTIVE' });
  const legacyKey = await ensureDriverEnrollmentKey(driverId);
  const empty = await Shuttle.create({ managerId, name: 'Empty' });
  const beforeMove = await callAssignment(managerId, empty._id, {
    vehicleId, driverId, expectedVersions: { [empty._id]: 0 }
  });
  assert.equal(beforeMove.statusCode, 409);
  const migrate = (...args) => exec(process.execPath, [require.resolve('../scripts/migrate-shuttles'), ...args],
    { env: { ...process.env, MONGODB_URI: database.getUri() } });
  await migrate();
  assert.equal(await Shuttle.countDocuments({ managerId }), 1);
  await migrate('--apply');
  await migrate('--apply');
  assert.equal(await Shuttle.countDocuments({ managerId }), 2);
  const service = await Shuttle.findOne({ currentVehicleId: vehicleId });
  assert.equal(service.enrollmentMode, 'APPROVAL');
  assert.ok(await DriverEnrollment.exists({ studentId, shuttleId: service._id, driverId }));
  assert.equal(String((await findLegacyEnrollmentTarget(legacyKey)).shuttleId), String(service._id));
  const req = { user: { _id: managerId }, params: { driverId } };
  const res = { status(code) { this.code = code; return this; }, json(data) { this.body = data; } };
  const fail = (error) => { throw error; };
  await keys.getDriverEnrollmentKey(req, res, fail);
  assert.equal(res.code, 200);
  assert.match(res.body.data.enrollmentKey, /^TMS-/);
  await Shuttle.updateOne({ _id: service._id }, { status: 'PAUSED' });
  for (const handler of [keys.getDriverEnrollmentKey, keys.rotateDriverEnrollmentKey, keys.revertDriverEnrollmentKey]) {
    res.code = null;
    await handler(req, res, fail);
    assert.equal(res.code, 409);
  }
});

test('first pairing creates a key once, then exchanges assignments without moving riders', async () => {
  const managerId = oid();
  const services = [];
  for (const numberPlate of ['AAA-1234', 'BBB-1234']) {
    const driverId = oid();
    const vehicleId = oid();
    await Driver.collection.insertOne({ _id: driverId, managerId, isActive: true });
    await Vehicle.collection.insertOne({ _id: vehicleId, managerId, numberPlate, vehicleId: numberPlate,
      isActive: true, isDeleted: false, maintenanceStatus: 'ACTIVE', seatCapacity: 12 });
    const body = { vehicleId: String(vehicleId), driverId: String(driverId), expectedVersions: {}, enrollmentMode: 'APPROVAL' };
    const result = await callAssignment(managerId, null, body);
    assert.equal(result.statusCode, 200, JSON.stringify(result.body));
    assert.equal((await callAssignment(managerId, null, body)).statusCode, 409);
    const service = await Shuttle.findOne({ currentVehicleId: vehicleId });
    assert.equal(service.enrollmentMode, 'APPROVAL');
    assert.ok(await ShuttleEnrollmentKey.exists({ shuttleId: service._id }));
    await DriverEnrollment.collection.insertOne({ studentId: oid(), managerId, driverId, shuttleId: service._id, status: 'ACTIVE' });
    services.push(service);
  }
  const [a, b] = services;
  const key = await getShuttleEnrollmentKeyState(a._id);
  const swap = (vehicleId, driverId, version) => callAssignment(managerId, a._id, {
    vehicleId: String(vehicleId), driverId: String(driverId), swap: true,
    expectedVersions: { [a._id]: version, [b._id]: version }
  });
  const first = await swap(a.currentVehicleId, b.currentDriverId, 1);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.ok(await DriverEnrollment.exists({ shuttleId: b._id, driverId: a.currentDriverId }));
  const second = await swap(b.currentVehicleId, b.currentDriverId, 2);
  assert.equal(second.statusCode, 200, JSON.stringify(second.body));
  assert.ok(await Shuttle.exists({ _id: b._id, currentVehicleId: a.currentVehicleId, currentDriverId: a.currentDriverId }));
  assert.deepEqual(await getShuttleEnrollmentKeyState(a._id), key);
  await mongoose.model('Booking').collection.insertOne({ vehicleId: a.currentVehicleId,
    status: 'CONFIRMED', journeyDate: new Date(Date.now() + 86400000) });
  assert.equal((await swap(a.currentVehicleId, b.currentDriverId, 3)).statusCode, 409);
});

test('manager HTTP onboarding creates a driver and a vehicle before pairing through Vehicles', async () => {
  const express = require('express');
  const request = require('supertest');
  const jwt = require('jsonwebtoken');
  const app = express();
  app.use(express.json());
  app.use('/api/manager', require('../src/routes/managerRoutes'));
  const managerId = oid();
  await require('../src/models/Manager').collection.insertOne({
    _id: managerId, name: 'Fleet Manager', serviceType: 'PUBLIC', isActive: true, isEmailVerified: true
  });
  const token = jwt.sign({ id: String(managerId), role: 'admin' }, process.env.JWT_SECRET);
  const call = (method, path) => request(app)[method]('/api/manager' + path).set('Authorization', 'Bearer ' + token);
  const created = await call('post', '/drivers').send({
    name: 'New driver', phoneNumber: '0771234567', password: 'Example-Only-2026'
  }).expect(201);
  const driverId = created.body.data._id;
  assert.ok(created.body.data.driverCode);
  const vehicle = await call('post', '/vehicle-accounts').send({ numberPlate: 'NC-7826',
    seatCapacity: 20, vehicleType: 'AC' }).expect(201);
  const vehicleId = vehicle.body.data.vehicle._id;
  assert.equal(vehicle.body.data.vehicle.seatCapacity, 20);
  assert.equal(await Shuttle.countDocuments({ managerId }), 0);
  await call('put', '/vehicles/' + vehicleId + '/assignment').send({
    vehicleId, driverId, expectedVersions: {}, enrollmentMode: 'APPROVAL'
  }).expect(200);
  const { body } = await call('get', '/shuttles').expect(200);
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].ready, true);
  assert.equal(body.data[0].pendingCount, 0);
  const shuttleId = new mongoose.Types.ObjectId(body.data[0]._id);
  await DriverEnrollment.collection.insertMany(['ACTIVE', 'PENDING', 'PENDING', 'REJECTED'].map(status => ({
    shuttleId, studentId: oid(), status
  })));
  const counts = (await call('get', '/shuttles').expect(200)).body.data[0];
  assert.equal(counts.riderCount, 1);
  assert.equal(counts.pendingCount, 2);
  const key = await call('get', '/shuttles/' + body.data[0]._id + '/enrollment-key').expect(200);
  assert.match(key.body.data.enrollmentKey, /^TMS-/);
  await call('post', '/shuttles').send({ name: 'Manual service' }).expect(404);
});
