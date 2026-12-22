const request = require('supertest');
const app = require('../../src/server');
const Driver = require('../../src/models/Driver');
const Vehicle = require('../../src/models/Vehicle');
const Route = require('../../src/models/Route');
const Organization = require('../../src/models/Organization');
const ManagerVehicleRequest = require('../../src/models/ManagerVehicleRequest');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { createManager, authHeader } = require('./factories');

// A manager's first vehicle is created outright, so POST /api/manager/vehicle-accounts
// creates the vehicle immediately for a fleet that is still empty. Every vehicle
// after the first goes through a super-admin-approved request instead (see
// vehicle-create-approval.test.js), so every test in this file uses a brand new,
// vehicle-less manager to keep exercising the immediate-creation path.
//
// This is the only way a vehicle is created. Its ID is generated, its service
// type follows from its organization, and it carries no driver: drivers are
// added on the Drivers page (manager-drivers.test.js).

let managerToken;
let managerId;
let routeId;
let schoolRouteId;
let school;
let office;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';
  await Driver.syncIndexes();

  const route = await Route.create({
    routeId: `VEH-R-${Date.now()}`,
    routeName: 'Fleet Route',
    source: 'Colombo',
    destination: 'Galle',
    distance: 116,
    fare: 200,
    estimatedTime: 90
  });
  routeId = route.routeId;

  const schoolRoute = await Route.create({
    routeId: `VEH-SR-${Date.now()}`,
    routeName: 'School Route',
    source: 'Kandy',
    destination: 'Peradeniya',
    distance: 6,
    fare: 100,
    estimatedTime: 20,
    serviceType: 'SCHOOL'
  });
  schoolRouteId = schoolRoute.routeId;

  school = await Organization.create({ name: `Royal College ${Date.now()}`, serviceType: 'SCHOOL' });
  office = await Organization.create({ name: `Head Office ${Date.now()}`, serviceType: 'OFFICE' });
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

beforeEach(async () => {
  const manager = await createManager({ name: 'Fleet Owner' });
  managerId = manager.id;
  managerToken = manager.token;
});

const auth = () => authHeader(managerToken);

let seq = 0;
const newVehicle = (overrides = {}) => ({
  vehicleName: 'Shuttle One',
  numberPlate: `CAB-${1000 + seq++}`,
  routeId,
  ...overrides
});

const create = (body = {}) =>
  request(app).post('/api/manager/vehicle-accounts').set(...auth()).send(newVehicle(body));

describe('POST /api/manager/vehicle-accounts', () => {
  it('creates the vehicle straight away, with no request to approve', async () => {
    const res = await create();

    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/vehicle created/i);

    const vehicle = await Vehicle.findById(res.body.data.vehicle._id).lean();
    expect(vehicle).not.toBeNull();
    expect(String(vehicle.managerId)).toBe(String(managerId));
    expect(vehicle.isActive).toBe(true);

    expect(await ManagerVehicleRequest.countDocuments({ managerId })).toBe(0);
  });

  it('generates the vehicle ID from the plate', async () => {
    const res = await create({ numberPlate: 'PF-2327' });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.vehicleId).toMatch(/^VEH-PF2327-[A-HJ-NP-Z2-9]{4}$/);
  });

  it('ignores a vehicle ID typed by the caller', async () => {
    const res = await create({ vehicleId: 'MY-OWN-ID' });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.vehicleId).not.toBe('MY-OWN-ID');
    expect(await Vehicle.exists({ vehicleId: 'MY-OWN-ID' })).toBeNull();
  });

  it('ignores driver fields: drivers are added on the Drivers page', async () => {
    const before = await Driver.countDocuments({});
    const res = await create({
      driverName: 'Not Created', driverEmail: `not-created-${Date.now()}@t.com`, password: 'DriverPass1!'
    });

    expect(res.status).toBe(201);
    expect(res.body.data.driver).toBeNull();
    expect(res.body.enrollmentKey).toBeNull();
    expect(res.body.message).toMatch(/add a driver/i);
    expect(res.body.data.vehicle.driverId).toBeNull();
    expect(await Driver.countDocuments({})).toBe(before);
  });

  it('lists the new vehicle in the manager fleet', async () => {
    const res = await create();

    const list = await request(app).get('/api/manager/vehicles').set(...auth());
    expect(list.status).toBe(200);
    expect(list.body.data.some((v) => v.vehicleId === res.body.data.vehicle.vehicleId)).toBe(true);
  });

  // Issue #18 (web-admin): the manager portal's vehicles table needs the assigned
  // route's name so it isn't forced to always fetch the full assignable-routes list
  // just to render it. Resolved here from Vehicle.routeId (a plain string code, not
  // a Mongoose ref) rather than a populate.
  it('resolves the assigned route\'s name inline on each listed vehicle', async () => {
    const res = await create();

    const list = await request(app).get('/api/manager/vehicles').set(...auth());
    const vehicle = list.body.data.find((v) => v.vehicleId === res.body.data.vehicle.vehicleId);
    expect(vehicle.routeName).toBe('Fleet Route');
  });

  it('reports a null routeName for a vehicle with no route assigned yet', async () => {
    const res = await create({ routeId: '' });

    const list = await request(app).get('/api/manager/vehicles').set(...auth());
    const vehicle = list.body.data.find((v) => v.vehicleId === res.body.data.vehicle.vehicleId);
    expect(vehicle.routeName).toBeNull();
    expect(vehicle.dropRouteName).toBeNull();
  });

  it('leaves the new vehicle unassigned, ready to pair from Vehicles', async () => {
    const res = await create({ numberPlate: 'PF-2343' });

    // Drivers are created on their own; the Drivers form no longer takes a vehicle.
    const driver = await request(app).post('/api/manager/drivers').set(...auth()).send({
      name: 'Second Driver', password: 'DriverPass1!'
    });

    expect(driver.status).toBe(201);
    const stored = await Vehicle.findOne({ vehicleId: res.body.data.vehicle.vehicleId }).lean();
    expect(stored.driverId ?? null).toBeNull();
  });

  it('refuses a plate already in use', async () => {
    const body = newVehicle();
    await request(app).post('/api/manager/vehicle-accounts').set(...auth()).send(body);

    const again = await request(app).post('/api/manager/vehicle-accounts').set(...auth()).send(body);
    expect(again.status).toBe(409);
  });

  it('requires a number plate', async () => {
    const res = await request(app).post('/api/manager/vehicle-accounts').set(...auth())
      .send({ vehicleName: 'No Plate' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/number plate/i);
  });

  it('refuses a plate that belonged to a deleted vehicle, and creates nothing', async () => {
    await Vehicle.create({
      vehicleId: `BURIED-${Date.now()}`,
      vehicleName: 'Buried',
      numberPlate: 'CAB-9911',
      registrationNumber: `REG-BURIED-${Date.now()}`,
      managerId,
      isDeleted: true
    });

    const res = await create({ numberPlate: 'CAB-9911' });

    expect(res.status).toBe(409);
    expect(await Vehicle.countDocuments({ managerId, isDeleted: false })).toBe(0);
  });

  it('creates a vehicle with no route or seat capacity, to be filled in later', async () => {
    const res = await create({ routeId: undefined });

    expect(res.status).toBe(201);
    const vehicle = await Vehicle.findById(res.body.data.vehicle._id).lean();
    expect(vehicle.routeId).toBe('');
    expect(vehicle.seatCapacity).toBeNull();
  });

  it('names the vehicle after its plate when no name is given', async () => {
    const res = await create({ vehicleName: undefined, numberPlate: 'CAB-7777' });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.vehicleName).toBe('CAB-7777');
  });
});

describe('POST /api/manager/vehicle-accounts: the organization decides the service type', () => {
  it('makes a vehicle with no organization PUBLIC, whatever service type is sent', async () => {
    const res = await create({ serviceType: 'SCHOOL' });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.serviceType).toBe('PUBLIC');
    expect(res.body.data.vehicle.organization).toBeNull();
  });

  it('takes the service type from the organization, whatever service type is sent', async () => {
    const res = await create({ routeId: schoolRouteId, organizationId: String(school._id), serviceType: 'PUBLIC' });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.serviceType).toBe('SCHOOL');
    expect(String(res.body.data.vehicle.organization)).toBe(String(school._id));
  });

  it('refuses an organization that does not match the category sent with it', async () => {
    const res = await create({ organizationId: String(office._id), organizationCategory: 'SCHOOL' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/does not match/i);
  });

  it('refuses a category with no organization chosen', async () => {
    const res = await create({ organizationCategory: 'SCHOOL' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/choose an organization/i);
  });

  it('refuses an organization that does not exist', async () => {
    const res = await create({ organizationId: '507f1f77bcf86cd799439011' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/organization not found/i);
  });

  it('refuses a route for a different service', async () => {
    const res = await create({ routeId, organizationId: String(school._id) });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/service type must match/i);
  });

  it('gives an organization\'s manager their own organization by default', async () => {
    const orgManager = await createManager({
      name: 'School Manager',
      fields: { serviceType: 'SCHOOL', organization: school._id }
    });

    const res = await request(app).post('/api/manager/vehicle-accounts')
      .set(...authHeader(orgManager.token)).send(newVehicle({ routeId: schoolRouteId }));

    expect(res.status).toBe(201);
    expect(String(res.body.data.vehicle.organization)).toBe(String(school._id));
    expect(res.body.data.vehicle.serviceType).toBe('SCHOOL');
  });

  it('refuses an organization\'s manager a vehicle for another organization', async () => {
    const orgManager = await createManager({
      name: 'School Manager',
      fields: { serviceType: 'SCHOOL', organization: school._id }
    });

    const res = await request(app).post('/api/manager/vehicle-accounts')
      .set(...authHeader(orgManager.token))
      .send(newVehicle({ routeId: '', organizationId: String(office._id) }));

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/your own organization/i);
    expect(await Vehicle.countDocuments({ managerId: orgManager.id })).toBe(0);
  });

  it('refuses a request with no token', async () => {
    const res = await request(app).post('/api/manager/vehicle-accounts').send(newVehicle());

    expect(res.status).toBe(401);
  });
});
