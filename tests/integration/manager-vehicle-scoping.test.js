const request = require('supertest');
const app = require('../../src/server');
const Driver = require('../../src/models/Driver');
const Vehicle = require('../../src/models/Vehicle');
const Route = require('../../src/models/Route');
const Organization = require('../../src/models/Organization');
const ManagerVehicleRequest = require('../../src/models/ManagerVehicleRequest');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { createManager, authHeader } = require('./factories');

// Issue #73: managerController's per-vehicle endpoints (getManagerVehicleById,
// updateManagerVehicle, requestVehicleDelete, resetVehicleAccountPassword) all
// scope through the same getManagedVehicleByVehicleId(managerId, vehicleId)
// helper, which already returns 404 for a vehicle outside the caller's fleet —
// but nothing exercised that branch with real HTTP requests before this file.
// The old smoke test only asserted `typeof managerController[key] === 'function'`.

let managerAToken, managerAId;
let managerBToken;
let routeId;
let vehicleId, driverId;
let school;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';
  await Driver.syncIndexes();

  const route = await Route.create({
    routeId: `SCOPE-R-${Date.now()}`,
    routeName: 'Scoping Route',
    source: 'Colombo',
    destination: 'Matara',
    distance: 160,
    fare: 300,
    estimatedTime: 150
  });
  routeId = route.routeId;

  // Fresh, vehicle-less managers so vehicle creation stays on the
  // immediate-creation (bootstrap) path rather than the request/approval one.
  const managerA = await createManager({ name: 'Scoping Owner' });
  managerAToken = managerA.token;
  managerAId = managerA.id;

  const managerB = await createManager({ name: 'Scoping Other' });
  managerBToken = managerB.token;

  school = await Organization.create({ name: `Scoping School ${Date.now()}`, serviceType: 'SCHOOL' });

  // The vehicle on the Vehicles page, then its driver on the Drivers page: the
  // one way each is created. A driver can no longer be put on a vehicle while
  // being created, so the pairing these endpoints read (vehicle.driverId, the
  // legacy link live data still has until the shuttle migration) is set directly.
  const numberPlate = `CAB-${9000 + Math.floor(Math.random() * 999)}`;
  const createRes = await request(app).post('/api/manager/vehicle-accounts')
    .set(...authHeader(managerAToken))
    .send({ vehicleName: 'Owner Only Bus', numberPlate, routeId });
  vehicleId = createRes.body.data.vehicle.vehicleId;

  const driverRes = await request(app).post('/api/manager/drivers')
    .set(...authHeader(managerAToken))
    .send({ name: 'Owner Only Driver', password: 'DriverPass1!' });
  expect(driverRes.status).toBe(201);
  driverId = driverRes.body.data._id;
  await Vehicle.updateOne({ vehicleId, managerId: managerAId }, { $set: { driverId } });
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('Manager per-vehicle endpoint scoping (issue #73)', () => {
  it('GET /api/manager/vehicles/:vehicleId — 404s for a vehicle outside the caller\'s fleet', async () => {
    const res = await request(app).get(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerBToken));

    expect(res.status).toBe(404);
  });

  it('GET /api/manager/vehicles/:vehicleId — 200s for the owning manager', async () => {
    const res = await request(app).get(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerAToken));

    expect(res.status).toBe(200);
    expect(res.body.data.vehicleId).toBe(vehicleId);
  });

  it('PUT /api/manager/vehicles/:vehicleId — 404s and leaves the vehicle unchanged for a non-owning manager', async () => {
    const res = await request(app).put(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerBToken))
      .send({ vehicleName: 'Hijacked' });

    expect(res.status).toBe(404);

    const stillOwned = await Vehicle.findOne({ vehicleId });
    expect(stillOwned.vehicleName).toBe('Owner Only Bus');
    expect(String(stillOwned.managerId)).toBe(String(managerAId));
  });

  it('PUT /api/manager/vehicles/:vehicleId — lets the owning manager edit', async () => {
    const res = await request(app).put(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerAToken))
      .send({ vehicleName: 'Renamed By Owner' });

    expect(res.status).toBe(200);
    expect(res.body.data.vehicleName).toBe('Renamed By Owner');
  });

  it('PUT /api/manager/vehicles/:vehicleId: 404s an organization change from a non-owning manager', async () => {
    const res = await request(app).put(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerBToken))
      .send({ organizationId: String(school._id) });

    expect(res.status).toBe(404);
    expect((await Vehicle.findOne({ vehicleId }).lean()).organization).toBeNull();
    expect((await Driver.findById(driverId).lean()).organization).toBeNull();
  });

  it('PUT /api/manager/vehicles/:vehicleId: refuses an organization whose service the current route does not run', async () => {
    // The route is PUBLIC; a school vehicle would no longer match it.
    const res = await request(app).put(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerAToken))
      .send({ organizationId: String(school._id) });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/change the route first/i);
    const vehicle = await Vehicle.findOne({ vehicleId }).lean();
    expect(vehicle.organization).toBeNull();
    expect(vehicle.serviceType).toBe('PUBLIC');
  });

  it('PUT /api/manager/vehicles/:vehicleId: ignores a service type an older form still sends', async () => {
    const res = await request(app).put(`/api/manager/vehicles/${vehicleId}`)
      .set(...authHeader(managerAToken))
      .send({ vehicleName: 'Owner Only Bus', serviceType: 'OFFICE' });

    expect(res.status).toBe(200);
    expect((await Vehicle.findOne({ vehicleId }).lean()).serviceType).toBe('PUBLIC');
  });

  it('POST /api/manager/vehicles/:vehicleId/delete-request — 404s and raises no request for a non-owning manager', async () => {
    const res = await request(app).post(`/api/manager/vehicles/${vehicleId}/delete-request`)
      .set(...authHeader(managerBToken))
      .send({ reason: 'Not mine to delete' });

    expect(res.status).toBe(404);
    expect(await ManagerVehicleRequest.countDocuments({ vehicleId, type: 'DELETE_VEHICLE' })).toBe(0);
  });

  it('PATCH /api/manager/vehicle-accounts/:vehicleId/reset-password — 404s and leaves the driver\'s password unchanged for a non-owning manager', async () => {
    const before = await Driver.findById(driverId).select('+password');

    const res = await request(app).patch(`/api/manager/vehicle-accounts/${vehicleId}/reset-password`)
      .set(...authHeader(managerBToken))
      .send({ password: 'HijackedPass1!' });

    expect(res.status).toBe(404);

    const after = await Driver.findById(driverId).select('+password');
    expect(after.password).toBe(before.password);
  });

  it('PATCH /api/manager/vehicle-accounts/:vehicleId/reset-password — lets the owning manager reset it', async () => {
    const res = await request(app).patch(`/api/manager/vehicle-accounts/${vehicleId}/reset-password`)
      .set(...authHeader(managerAToken))
      .send({ password: 'NewDriverPass1!' });

    expect(res.status).toBe(200);
  });
});
