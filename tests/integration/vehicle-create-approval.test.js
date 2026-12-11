const request = require('supertest');
const app = require('../../src/server');
const Driver = require('../../src/models/Driver');
const Vehicle = require('../../src/models/Vehicle');
const Route = require('../../src/models/Route');
const Organization = require('../../src/models/Organization');
const ManagerVehicleRequest = require('../../src/models/ManagerVehicleRequest');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { createManager, createSuperAdmin, authHeader } = require('./factories');

// A manager's first vehicle is still created outright (see
// manager-vehicle-create.test.js) — a brand new manager must never be stuck with
// an empty fleet and no way to fill it. Every vehicle after that now raises a
// CREATE_VEHICLE_ACCOUNT request a super admin must approve, mirroring how
// DELETE_VEHICLE already works. The approval branch itself pre-dates this
// change but was never reachable from any manager-facing endpoint, and had two
// bugs fixed here as part of wiring it up: an approved driver got no managerId
// (invisible in the manager's own directory), and an email already on another
// manager's driver could be reused with a new password (account hijack).
//
// Since 2026-12-11 a request carries no driver (drivers are added on the Drivers
// page) and its vehicle ID is generated; approving one with no driver creates
// the vehicle alone.

let superAdminToken;
let routeId;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';

  const superAdmin = await createSuperAdmin({ name: 'Vehicle Approval Admin' });
  superAdminToken = superAdmin.token;

  const route = await Route.create({
    routeId: `VCA-R-${Date.now()}`,
    routeName: 'Approval Test Route',
    source: 'Colombo',
    destination: 'Matara',
    distance: 160,
    fare: 300,
    estimatedTime: 150
  });
  routeId = route.routeId;
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

let seq = 0;
const vehicleBody = (overrides = {}) => ({
  vehicleName: 'Approval Shuttle',
  numberPlate: `CAB-${6000 + seq++}`,
  routeId,
  seatCapacity: 30,
  ...overrides
});

// Gets a manager past the bootstrap slot: their first vehicle is created
// immediately, so every test below that needs to exercise the request/approval
// path starts from a manager who already owns one.
async function managerWithOneVehicle() {
  const manager = await createManager({ name: 'Fleet Grower' });
  const auth = authHeader(manager.token);
  const first = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(vehicleBody());
  expect(first.status).toBe(201);
  expect(first.body.data.vehicle).toBeTruthy();
  return { managerId: manager.id, managerToken: manager.token, auth };
}

describe('POST /api/manager/vehicle-accounts — bootstrap rule', () => {
  it('creates a brand new manager\'s first vehicle immediately, no request raised', async () => {
    const manager = await createManager({ name: 'Brand New Owner' });
    const body = vehicleBody();

    const res = await request(app).post('/api/manager/vehicle-accounts')
      .set(...authHeader(manager.token)).send(body);

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.numberPlate).toBe(body.numberPlate);
    expect(await ManagerVehicleRequest.countDocuments({ managerId: manager.id })).toBe(0);
  });

  it('raises a pending CREATE_VEHICLE_ACCOUNT request for a second vehicle instead of creating it', async () => {
    const { auth, managerId } = await managerWithOneVehicle();
    const body = vehicleBody({ driverName: 'Second Vehicle Driver', password: 'DriverPass1!' });

    const res = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(body);

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle).toBeUndefined();
    expect(res.body.data.type).toBe('CREATE_VEHICLE_ACCOUNT');
    expect(res.body.data.status).toBe('PENDING');
    expect(String(res.body.data.managerId)).toBe(String(managerId));
    // The ID is generated now too, so the super admin sees what it will be.
    expect(res.body.data.vehicleId).toMatch(/^VEH-CAB\d+-[A-HJ-NP-Z2-9]{4}$/);
    // Driver fields are ignored: drivers are added on the Drivers page.
    expect(res.body.data.payload.driver).toBeNull();

    expect(await Vehicle.findOne({ numberPlate: body.numberPlate })).toBeNull();
  });

  it('refuses a second pending request for the same number plate', async () => {
    const { auth } = await managerWithOneVehicle();
    const body = vehicleBody();

    const first = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(body);
    expect(first.status).toBe(201);
    expect(first.body.data.status).toBe('PENDING');

    // Typed differently, still the same plate.
    const again = await request(app).post('/api/manager/vehicle-accounts').set(...auth)
      .send({ ...body, numberPlate: body.numberPlate.replace('-', ' ').toLowerCase() });
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already waiting/i);
  });
});

// Requests raised before vehicles stopped carrying a driver can still be sitting
// in the queue. The form can no longer produce one, so these build it directly.
async function legacyRequestWithDriver(managerId, driver, vehicleOverrides = {}) {
  const plate = `CAB-${6000 + seq++}`;
  const vehicleId = `VEH-LEGACY-${Date.now()}-${seq}`;
  const doc = await ManagerVehicleRequest.create({
    type: 'CREATE_VEHICLE_ACCOUNT',
    managerId,
    vehicleId,
    payload: {
      vehicle: {
        vehicleId,
        vehicleName: 'Legacy Shuttle',
        numberPlate: plate,
        registrationNumber: `AUTO-${vehicleId}`,
        routeId,
        vehicleType: 'AC',
        serviceType: 'PUBLIC',
        bookingEnabled: true,
        ...vehicleOverrides
      },
      driver
    }
  });
  return { requestId: String(doc._id), vehicleId };
}

describe('PATCH /api/super-admin/vehicle-requests/:id/review — CREATE_VEHICLE_ACCOUNT', () => {
  it('creates the vehicle and a correctly-owned driver for an older request that carries one', async () => {
    const { auth, managerId } = await managerWithOneVehicle();
    const driverEmail = `vca-drv-${Date.now()}@t.com`;
    const { requestId, vehicleId } = await legacyRequestWithDriver(managerId, {
      name: 'Approved Driver', email: driverEmail, password: 'DriverPass1!'
    });

    const reviewRes = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...authHeader(superAdminToken))
      .send({ decision: 'APPROVE' });
    expect(reviewRes.status).toBe(200);

    const vehicle = await Vehicle.findOne({ vehicleId });
    expect(vehicle).not.toBeNull();
    expect(String(vehicle.managerId)).toBe(String(managerId));

    const driver = await Driver.findById(vehicle.driverId);
    expect(driver).not.toBeNull();
    // Without this the approved driver would never show up in the manager's
    // own directory — the bug the dormant approval branch had before this fix.
    expect(String(driver.managerId)).toBe(String(managerId));

    const list = await request(app).get('/api/manager/drivers').set(...auth);
    expect(list.body.data.some((d) => String(d._id) === String(driver._id))).toBe(true);
  });

  // The Add Vehicle form sends no driver: drivers are added on the Drivers page.
  // Approving such a request must create the vehicle on its own, not try to
  // provision a driver out of an empty payload.
  it('creates the vehicle with no driver when the request carries none', async () => {
    const { auth, managerId } = await managerWithOneVehicle();
    const body = vehicleBody();

    const reqRes = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(body);
    expect(reqRes.status).toBe(201);
    const requestId = reqRes.body.data._id;
    const driversBefore = await Driver.countDocuments({});

    const reviewRes = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...authHeader(superAdminToken))
      .send({ decision: 'APPROVE' });
    expect(reviewRes.status).toBe(200);

    const vehicle = await Vehicle.findOne({ numberPlate: body.numberPlate, isDeleted: false });
    expect(vehicle).not.toBeNull();
    expect(String(vehicle.managerId)).toBe(String(managerId));
    expect(vehicle.driverId).toBeNull();
    expect(await Driver.countDocuments({})).toBe(driversBefore);
  });

  it('gives the vehicle its organization\'s service type, and the driver a copy of the organization', async () => {
    const { managerId } = await managerWithOneVehicle();
    const school = await Organization.create({ name: `Approval School ${Date.now()}`, serviceType: 'SCHOOL' });
    // Stored as PUBLIC by an older client; the organization wins.
    const { requestId, vehicleId } = await legacyRequestWithDriver(managerId, {
      name: 'School Driver', email: `vca-school-${Date.now()}@t.com`, password: 'DriverPass1!'
    }, { organization: school._id, serviceType: 'PUBLIC', routeId: '' });

    const reviewRes = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...authHeader(superAdminToken))
      .send({ decision: 'APPROVE' });
    expect(reviewRes.status).toBe(200);

    const vehicle = await Vehicle.findOne({ vehicleId }).lean();
    expect(vehicle.serviceType).toBe('SCHOOL');
    expect(String(vehicle.organization)).toBe(String(school._id));
    const driver = await Driver.findById(vehicle.driverId).lean();
    expect(String(driver.organization)).toBe(String(school._id));
  });

  it('leaves the vehicle uncreated when the request is rejected', async () => {
    const { auth } = await managerWithOneVehicle();
    const body = vehicleBody();

    const reqRes = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(body);
    const requestId = reqRes.body.data._id;

    const reviewRes = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...authHeader(superAdminToken))
      .send({ decision: 'REJECT', note: 'Not needed yet' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.status).toBe('REJECTED');

    expect(await Vehicle.findOne({ numberPlate: body.numberPlate })).toBeNull();
  });

  it('refuses to approve a request whose driver email was claimed by another manager after it was submitted (regression)', async () => {
    // An older request carrying a driver whose email is free when it is raised
    // and only claimed by another manager afterward, before a super admin
    // reviews it. The approval branch's own guard has to catch it.
    const driverEmail = `vca-toctou-${Date.now()}@t.com`;
    const { managerId } = await managerWithOneVehicle();
    const { requestId, vehicleId } = await legacyRequestWithDriver(managerId, {
      name: 'Hijack Attempt', email: driverEmail, password: 'NewPass1!'
    });

    const other = await createManager({ name: 'Other Fleet Owner', signIn: false });
    const theirs = await Driver.create({
      name: 'Theirs', email: driverEmail, password: 'OriginalPass1!', managerId: other.id
    });

    const reviewRes = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...authHeader(superAdminToken))
      .send({ decision: 'APPROVE' });

    expect(reviewRes.status).toBe(409);
    expect(await Vehicle.findOne({ vehicleId })).toBeNull();

    const reloadedTheirs = await Driver.findById(theirs._id).select('+password');
    expect(String(reloadedTheirs.managerId)).toBe(String(other.id));
    expect(await reloadedTheirs.comparePassword('OriginalPass1!')).toBe(true);

    // The claim is released so the request stays reviewable, not stuck mid-review.
    const reloadedRequest = await ManagerVehicleRequest.findById(requestId);
    expect(reloadedRequest.status).toBe('PENDING');
  });

  it('refuses a manager (not a super admin) reviewing a request', async () => {
    const { auth } = await managerWithOneVehicle();
    const body = vehicleBody();
    const reqRes = await request(app).post('/api/manager/vehicle-accounts').set(...auth).send(body);
    const requestId = reqRes.body.data._id;

    const res = await request(app)
      .patch(`/api/super-admin/vehicle-requests/${requestId}/review`)
      .set(...auth)
      .send({ decision: 'APPROVE' });

    expect(res.status).toBe(403);
  });
});
