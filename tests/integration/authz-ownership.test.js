const request = require('supertest');
const app = require('../../src/server');

const Driver = require('../../src/models/Driver');
const User = require('../../src/models/User');
const Manager = require('../../src/models/Manager');

const Route = require('../../src/models/Route');
const Vehicle = require('../../src/models/Vehicle');
const Organization = require('../../src/models/Organization');
const Booking = require('../../src/models/Booking');
const BoardingEvent = require('../../src/models/BoardingEvent');
const ManagerAuditLog = require('../../src/models/ManagerAuditLog');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const {
  createManager, createDriver, createRider, createSuperAdmin
} = require('./factories');

// Ownership/authorization boundaries with no regression coverage before this
// (issue #17). Two of these (route edit/toggle, vehicle maintenance) turned out
// to have no ownership check at all in the controller — fixed alongside these
// tests rather than filed separately, per the issue's own instructions.

let managerAToken, managerAId, managerBToken, managerBId;
let driverAToken, driverAId, driverBToken, driverBId;
let superAdminToken;
let riderAToken, riderBToken, riderAId;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';

  // Every account here signs in, so all of them go through the factory: the
  // password lives on the Identity, and a directly-created profile cannot log in.
  const managerA = await createManager({ name: 'Owner Manager' });
  managerAId = managerA.id;
  managerAToken = managerA.token;

  const managerB = await createManager({ name: 'Other Manager' });
  managerBId = managerB.id;
  managerBToken = managerB.token;

  const driverA = await createDriver({ name: 'Driver A' });
  driverAId = driverA.id;
  driverAToken = driverA.token;

  const driverB = await createDriver({ name: 'Driver B' });
  driverBId = driverB.id;
  driverBToken = driverB.token;

  ({ token: superAdminToken } = await createSuperAdmin({ name: 'Root Admin' }));

  const riderA = await createRider({ name: 'Rider A' });
  riderAId = riderA.id;
  riderAToken = riderA.token;

  ({ token: riderBToken } = await createRider({ name: 'Rider B' }));
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('Route edit ownership', () => {
  let ownRouteId;

  beforeAll(async () => {
    const res = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({
        routeId: `AUTHZ-EDIT-${Date.now()}`, routeName: 'Owned Route',
        source: 'Colombo', destination: 'Kandy', distance: 100, fare: 200, estimatedTime: 120
      });
    ownRouteId = res.body.data.routeId;
  });

  it('lets the owning manager edit their own route and writes an audit log entry', async () => {
    const res = await request(app).put(`/api/routes/${ownRouteId}`)
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({ routeName: 'Renamed By Owner' });

    expect(res.status).toBe(200);
    expect(res.body.data.routeName).toBe('Renamed By Owner');

    const log = await ManagerAuditLog.findOne({ entityType: 'ROUTE', entityId: ownRouteId, action: 'ROUTE_UPDATED' });
    expect(log).not.toBeNull();
  });

  it('refuses a different manager editing it (403)', async () => {
    const managerB = await createManager({ name: 'Editor B' });
    const managerBToken = managerB.token;

    const res = await request(app).put(`/api/routes/${ownRouteId}`)
      .set('Authorization', `Bearer ${managerBToken}`)
      .send({ routeName: 'Hijacked' });

    expect(res.status).toBe(403);

    const stillOwned = await Route.findOne({ routeId: ownRouteId });
    expect(stillOwned.routeName).toBe('Renamed By Owner');
  });

  it('lets a super-admin edit any route', async () => {
    const res = await request(app).put(`/api/routes/${ownRouteId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ routeName: 'Renamed By SuperAdmin' });

    expect(res.status).toBe(200);
    expect(res.body.data.routeName).toBe('Renamed By SuperAdmin');
  });
});

describe('Route toggle ownership', () => {
  let ownRouteId, otherRouteId;

  beforeAll(async () => {
    const res = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({
        routeId: `AUTHZ-TOGGLE-${Date.now()}`, routeName: 'Toggle Route',
        source: 'Colombo', destination: 'Galle', distance: 100, fare: 200, estimatedTime: 120
      });
    ownRouteId = res.body.data.routeId;

    const managerB = await createManager({ name: 'Toggle B' });
    const managerBToken = managerB.token;
    const other = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${managerBToken}`)
      .send({
        routeId: `AUTHZ-TOGGLE-OTHER-${Date.now()}`, routeName: 'Other Toggle Route',
        source: 'Colombo', destination: 'Matara', distance: 100, fare: 200, estimatedTime: 120
      });
    otherRouteId = other.body.data.routeId;
  });

  it('refuses a manager toggling a route they do not own', async () => {
    const before = await Route.findOne({ routeId: otherRouteId });

    const res = await request(app).patch(`/api/routes/${otherRouteId}/toggle`)
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(403);
    const after = await Route.findOne({ routeId: otherRouteId });
    expect(after.isActive).toBe(before.isActive);
  });

  it('lets the owning manager toggle their own route and writes an audit log entry', async () => {
    const before = await Route.findOne({ routeId: ownRouteId });

    const res = await request(app).patch(`/api/routes/${ownRouteId}/toggle`)
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(!before.isActive);

    const log = await ManagerAuditLog.findOne({ entityType: 'ROUTE', entityId: ownRouteId, action: 'ROUTE_STATUS_TOGGLED' });
    expect(log).not.toBeNull();
  });
});

describe('Route delete ownership', () => {
  let ownRouteId, otherRouteId;

  beforeAll(async () => {
    const res = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({
        routeId: `AUTHZ-DELETE-${Date.now()}`, routeName: 'Delete Route',
        source: 'Colombo', destination: 'Jaffna', distance: 100, fare: 200, estimatedTime: 120
      });
    ownRouteId = res.body.data.routeId;

    const managerB = await createManager({ name: 'Delete B' });
    const managerBToken = managerB.token;
    const other = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${managerBToken}`)
      .send({
        routeId: `AUTHZ-DELETE-OTHER-${Date.now()}`, routeName: 'Other Delete Route',
        source: 'Colombo', destination: 'Trincomalee', distance: 100, fare: 200, estimatedTime: 120
      });
    otherRouteId = other.body.data.routeId;
  });

  it('refuses a different manager deleting a route they do not own (403)', async () => {
    const res = await request(app).delete(`/api/routes/${otherRouteId}`)
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(403);
    const stillThere = await Route.findOne({ routeId: otherRouteId });
    expect(stillThere.isDeleted).toBe(false);
  });

  it('lets the owning manager delete their own route and writes an audit log entry', async () => {
    const res = await request(app).delete(`/api/routes/${ownRouteId}`)
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(200);
    const deleted = await Route.findOne({ routeId: ownRouteId });
    expect(deleted.isDeleted).toBe(true);

    const log = await ManagerAuditLog.findOne({ entityType: 'ROUTE', entityId: ownRouteId, action: 'ROUTE_DELETED' });
    expect(log).not.toBeNull();
  });
});

describe('Bus (vehicle) edit ownership', () => {
  let routeId, vehicleId;

  beforeAll(async () => {
    const route = await Route.create({
      routeId: `AUTHZ-VEH-R-${Date.now()}`, routeName: 'Vehicle Authz Route',
      source: 'Colombo', destination: 'Negombo', distance: 40, fare: 80, estimatedTime: 50, serviceType: 'PUBLIC'
    });
    routeId = route.routeId;

    // Driver-owned and unmanaged, as the removed self-registration left them.
    const vehicle = await Vehicle.create({
      vehicleId: `AUTHZ-VEH-${Date.now()}`, vehicleName: 'Owned Bus',
      registrationNumber: `REGV-${Date.now()}`, numberPlate: `CAB-${2000 + Math.floor(Math.random() * 999)}`,
      routeId, seatCapacity: 40, driverId: driverAId
    });
    vehicleId = vehicle.vehicleId;
  });

  it('refuses a different driver editing another driver\'s bus (403)', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${driverBToken}`)
      .send({ vehicleName: 'Hijacked Bus' });

    expect(res.status).toBe(403);

    const stillOwned = await Vehicle.findOne({ vehicleId });
    expect(stillOwned.vehicleName).toBe('Owned Bus');
  });

  it('refuses a rider (role: user) at the route middleware layer, not just controller logic (issue #37)', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${riderAToken}`)
      .send({ vehicleName: 'Rider Should Never See This' });

    expect(res.status).toBe(403);

    const stillOwned = await Vehicle.findOne({ vehicleId });
    expect(stillOwned.vehicleName).toBe('Owned Bus');
  });

  it('lets the owning driver edit their own bus', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ vehicleName: 'Renamed By Owner' });

    expect(res.status).toBe(200);
    expect(res.body.data.vehicleName).toBe('Renamed By Owner');
  });

  it('strips managerId/driverId/isDeleted from the owning driver\'s own update', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ vehicleName: 'Still Mine', managerId: managerBId, driverId: driverBId, isDeleted: true });

    expect(res.status).toBe(200);
    expect(res.body.data.vehicleName).toBe('Still Mine');

    const stored = await Vehicle.findOne({ vehicleId });
    expect(stored.managerId).toBeNull();
    expect(stored.driverId.toString()).toBe(driverAId.toString());
    expect(stored.isDeleted).toBe(false);
  });

  it('refuses an unrelated manager claiming an orphaned (managerId: null) bus', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${managerBToken}`)
      .send({ managerId: managerBId });

    expect(res.status).toBe(403);
    const stored = await Vehicle.findOne({ vehicleId });
    expect(stored.managerId).toBeNull();
  });

  it('strips managerId from the owning manager\'s own update and writes an audit log entry', async () => {
    const managerOwned = await Vehicle.create({
      vehicleId: `AUTHZ-VEH-MGR-${Date.now()}`, vehicleName: 'Manager Owned Bus',
      registrationNumber: `REGVM-${Date.now()}`, numberPlate: `CAB-${4000 + Math.floor(Math.random() * 999)}`,
      routeId, driverId: driverBId, managerId: managerAId
    });

    const res = await request(app).put(`/api/vehicle/${managerOwned.vehicleId}`)
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({ vehicleName: 'Still Owned By A', managerId: managerBId });

    expect(res.status).toBe(200);
    const stored = await Vehicle.findOne({ vehicleId: managerOwned.vehicleId });
    expect(stored.vehicleName).toBe('Still Owned By A');
    expect(stored.managerId.toString()).toBe(managerAId.toString());

    const log = await ManagerAuditLog.findOne({ entityType: 'VEHICLE', entityId: managerOwned.vehicleId, action: 'VEHICLE_EDITED' });
    expect(log).not.toBeNull();
  });

  // The ID is generated, the service type follows from the organization, and the
  // organization only moves through the helper that keeps the driver's copy in
  // step, so none of the three is written straight from a body, by anyone.
  it.each(['vehicleId', 'serviceType', 'organization'])('refuses %s set directly, even by the owning driver', async (field) => {
    const before = await Vehicle.findOne({ vehicleId }).lean();
    const value = field === 'organization' ? '507f1f77bcf86cd799439011' : (field === 'serviceType' ? 'SCHOOL' : 'NEW-ID');

    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ [field]: value });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot be set directly/i);
    const after = await Vehicle.findOne({ vehicleId }).lean();
    expect(after.serviceType).toBe(before.serviceType);
    expect(after.organization || null).toEqual(before.organization || null);
  });

  it('refuses an organization change from anyone but a super admin', async () => {
    const res = await request(app).put(`/api/vehicle/${vehicleId}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ organizationId: '507f1f77bcf86cd799439011' });

    expect(res.status).toBe(403);
  });

  it('lets a super admin change the organization, which sets the service type and the driver\'s copy', async () => {
    const office = await Organization.create({ name: `Authz Office ${Date.now()}`, serviceType: 'OFFICE' });
    const unrouted = await Vehicle.create({
      vehicleId: `AUTHZ-ORG-${Date.now()}`, vehicleName: 'Org Bus',
      registrationNumber: `REGO-${Date.now()}`, numberPlate: `CAB-${8000 + Math.floor(Math.random() * 999)}`,
      driverId: driverBId, managerId: managerAId
    });

    const res = await request(app).put(`/api/vehicle/${unrouted.vehicleId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ organizationId: String(office._id) });

    expect(res.status).toBe(200);
    expect(res.body.data.serviceType).toBe('OFFICE');
    expect(String((await Driver.findById(driverBId).lean()).organization)).toBe(String(office._id));
  });
});

describe('Bus maintenance-flag ownership', () => {
  let routeId, vehicleId;

  beforeAll(async () => {
    const route = await Route.create({
      routeId: `AUTHZ-MAINT-R-${Date.now()}`, routeName: 'Maintenance Authz Route',
      source: 'Colombo', destination: 'Kalutara', distance: 40, fare: 80, estimatedTime: 50, serviceType: 'PUBLIC'
    });
    routeId = route.routeId;

    const vehicle = await Vehicle.create({
      vehicleId: `AUTHZ-MAINT-${Date.now()}`, vehicleName: 'Maint Bus',
      registrationNumber: `REGM-${Date.now()}`, numberPlate: `CAB-${3000 + Math.floor(Math.random() * 999)}`,
      routeId, seatCapacity: 40, driverId: driverAId
    });
    vehicleId = vehicle.vehicleId;
  });

  it('refuses a driver who does not own the bus (403)', async () => {
    const res = await request(app).patch(`/api/vehicle/${vehicleId}/maintenance`)
      .set('Authorization', `Bearer ${driverBToken}`)
      .send({ maintenanceStatus: 'MAINTENANCE' });

    expect(res.status).toBe(403);

    const stillActive = await Vehicle.findOne({ vehicleId });
    expect(stillActive.maintenanceStatus).not.toBe('MAINTENANCE');
  });

  it('refuses an unrelated manager (403)', async () => {
    const res = await request(app).patch(`/api/vehicle/${vehicleId}/maintenance`)
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({ maintenanceStatus: 'MAINTENANCE' });

    expect(res.status).toBe(403);
  });

  it('lets the owning driver set maintenance status', async () => {
    const res = await request(app).patch(`/api/vehicle/${vehicleId}/maintenance`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ maintenanceStatus: 'MAINTENANCE' });

    expect(res.status).toBe(200);
    expect(res.body.data.maintenanceStatus).toBe('MAINTENANCE');
  });
});

describe('Booking read ownership', () => {
  let bookingId;

  beforeAll(async () => {
    const route = await Route.create({
      routeId: `AUTHZ-BOOK-R-${Date.now()}`, routeName: 'Booking Authz Route',
      source: 'Colombo', destination: 'Panadura', distance: 30, fare: 60, estimatedTime: 40, serviceType: 'PUBLIC'
    });
    const vehicle = await Vehicle.create({
      vehicleId: `AUTHZ-BOOK-V-${Date.now()}`, vehicleName: 'Booking Bus',
      registrationNumber: `REGB-${Date.now()}`, numberPlate: `CAB-${4000 + Math.floor(Math.random() * 999)}`,
      routeId: route.routeId, driverId: driverBId
    });
    const booking = await Booking.create({
      userId: riderAId,
      vehicleId: vehicle._id,
      routeId: route._id,
      seatNumbers: [1],
      totalPassengers: 1,
      pricePerSeat: 60,
      totalPrice: 60,
      journeyDate: new Date('2030-01-01')
    });
    bookingId = booking._id;
  });

  it('refuses a different rider reading the booking', async () => {
    const res = await request(app).get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${riderBToken}`);

    expect([403, 404]).toContain(res.status);
  });

  it('lets the owning rider read their own booking', async () => {
    const res = await request(app).get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${riderAToken}`);

    expect(res.status).toBe(200);
    expect(String(res.body._id || res.body.booking?._id)).toBe(String(bookingId));
  });
});

describe('Cross-manager attendance access', () => {
  let managerBToken, managerBRouteId, riderOnBRouteId;

  beforeAll(async () => {
    const managerB = await createManager({ name: 'Attendance B' });
    managerBToken = managerB.token;

    const routeB = await Route.create({
      routeId: `AUTHZ-ATT-B-${Date.now()}`, routeName: 'B Route',
      source: 'Colombo', destination: 'Ja-Ela', distance: 20, fare: 40, estimatedTime: 30,
      serviceType: 'PUBLIC', managerId: managerB.id
    });
    managerBRouteId = routeB.routeId;

    const riderOnBRoute = await User.create({
      name: 'Rider On B', email: `riderB2-authz-${Date.now()}@t.com`, password: 'P@ssw0rd!',
      role: 'user', isEmailVerified: true, isActive: true
    });
    riderOnBRouteId = riderOnBRoute._id;

    await BoardingEvent.create({
      studentId: riderOnBRouteId,
      vehicleId: `SOME-VEH-${Date.now()}`,
      routeId: managerBRouteId,
      driverId: driverBId,
      type: 'BOARD'
    });
  });

  it('does not surface a rider who only rode another manager\'s route', async () => {
    const res = await request(app).get('/api/manager/attendance')
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(200);
    const ids = res.body.data.map((row) => String(row.studentId));
    expect(ids).not.toContain(String(riderOnBRouteId));
  });

  it('refuses an explicit request for a route the manager does not own', async () => {
    const res = await request(app).get(`/api/manager/attendance?routeId=${managerBRouteId}`)
      .set('Authorization', `Bearer ${managerAToken}`);

    expect(res.status).toBe(403);
  });

  it('lets manager B see the rider on their own route', async () => {
    const res = await request(app).get('/api/manager/attendance')
      .set('Authorization', `Bearer ${managerBToken}`);

    expect(res.status).toBe(200);
    const ids = res.body.data.map((row) => String(row.studentId));
    expect(ids).toContain(String(riderOnBRouteId));
  });
});

// A manager-created route (POST /api/routes) was assignable by every other
// manager — the assignable-routes list and both vehicle-route assignment paths
// had no managerId scoping at all (issue #49). Fresh, vehicle-less managers
// throughout so vehicle creation stays on the immediate-creation (bootstrap)
// path rather than the request/approval one.
describe('Route assignment ownership (issue #49)', () => {
  let routeOwnerToken, otherManagerToken, ownedRouteId;

  beforeAll(async () => {
    const routeOwner = await createManager({ name: 'Route Owner' });
    routeOwnerToken = routeOwner.token;

    const other = await createManager({ name: 'Other Assigner' });
    otherManagerToken = other.token;

    const res = await request(app).post('/api/routes')
      .set('Authorization', `Bearer ${routeOwnerToken}`)
      .send({
        routeId: `AUTHZ-ASSIGN-${Date.now()}`, routeName: 'Owner-Only Route',
        source: 'Colombo', destination: 'Kurunegala', distance: 100, fare: 200, estimatedTime: 120
      });
    ownedRouteId = res.body.data.routeId;
  });

  it('writes an audit log entry for the owning manager on create', async () => {
    const log = await ManagerAuditLog.findOne({ entityType: 'ROUTE', entityId: ownedRouteId, action: 'ROUTE_CREATED' });
    expect(log).not.toBeNull();
  });

  it('does not list another manager\'s route as assignable', async () => {
    const res = await request(app).get('/api/manager/routes')
      .set('Authorization', `Bearer ${otherManagerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.map((route) => route.routeId)).not.toContain(ownedRouteId);
  });

  it('lists the route for its owning manager', async () => {
    const res = await request(app).get('/api/manager/routes')
      .set('Authorization', `Bearer ${routeOwnerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.map((route) => route.routeId)).toContain(ownedRouteId);
  });

  it('refuses a different manager assigning it to a new vehicle', async () => {
    const res = await request(app).post('/api/manager/vehicle-accounts')
      .set('Authorization', `Bearer ${otherManagerToken}`)
      .send({
        vehicleId: `AUTHZ-ASSIGN-VEH-${Date.now()}`,
        numberPlate: `CAB-${5000 + Math.floor(Math.random() * 999)}`,
        routeId: ownedRouteId
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/invalid route/i);

    const created = await Vehicle.findOne({ routeId: ownedRouteId });
    expect(created).toBeNull();
  });

  it('refuses a different manager reassigning their existing vehicle to it', async () => {
    const create = await request(app).post('/api/manager/vehicle-accounts')
      .set('Authorization', `Bearer ${otherManagerToken}`)
      .send({
        vehicleId: `AUTHZ-REASSIGN-VEH-${Date.now()}`,
        numberPlate: `CAB-${6000 + Math.floor(Math.random() * 999)}`
      });
    expect(create.status).toBe(201);

    const res = await request(app).put(`/api/manager/vehicles/${create.body.data.vehicle.vehicleId}`)
      .set('Authorization', `Bearer ${otherManagerToken}`)
      .send({ routeId: ownedRouteId });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/invalid route/i);
  });

  it('lets the owning manager assign their own route to a new vehicle', async () => {
    const res = await request(app).post('/api/manager/vehicle-accounts')
      .set('Authorization', `Bearer ${routeOwnerToken}`)
      .send({
        vehicleId: `AUTHZ-ASSIGN-OK-${Date.now()}`,
        numberPlate: `CAB-${7000 + Math.floor(Math.random() * 999)}`,
        routeId: ownedRouteId
      });

    expect(res.status).toBe(201);
    expect(res.body.data.vehicle.routeId).toBe(ownedRouteId);
  });
});

// Cross-repo: TrackMe-WebAdmin#25 asked whether the Manager/Super-Admin role
// boundary actually holds server-side (web-admin's own e2e suite only mocks
// the backend via page.route(), so it can assert the UI's behavior given a
// response but can never prove real enforcement — that proof has to live
// here). Both routers gate on an EXACT role match via requireRoles, applied
// once via router.use() rather than per-route, so there's no route-by-route
// gap to find — but that was untested until now.
describe('Manager / Super-Admin role boundary (cross-repo: TrackMe-WebAdmin#25)', () => {
  it('refuses a Manager token on every /api/super-admin/* route tried (403, not silently allowed)', async () => {
    const list = await request(app).get('/api/super-admin/managers')
      .set('Authorization', `Bearer ${managerAToken}`);
    expect(list.status).toBe(403);

    const dashboard = await request(app).get('/api/super-admin/dashboard')
      .set('Authorization', `Bearer ${managerAToken}`);
    expect(dashboard.status).toBe(403);
  });

  it('a Manager cannot create a new manager account via the Super-Admin-only endpoint', async () => {
    const before = await Manager.countDocuments({});

    const res = await request(app).post('/api/super-admin/managers')
      .set('Authorization', `Bearer ${managerAToken}`)
      .send({
        name: 'Forged Manager', email: `forged-${Date.now()}@test.com`, password: 'P@ssw0rd!'
      });

    expect(res.status).toBe(403);
    expect(await Manager.countDocuments({})).toBe(before);
  });

  it('lets the Super-Admin token through on the same route a Manager was refused', async () => {
    const res = await request(app).get('/api/super-admin/managers')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('refuses a Super-Admin token on /api/manager/* — the reverse direction (issue #25)', async () => {
    const res = await request(app).get('/api/manager/dashboard')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(403);
  });

  it('refuses a Driver or a Rider token on /api/super-admin/* the same way', async () => {
    const asDriver = await request(app).get('/api/super-admin/managers')
      .set('Authorization', `Bearer ${driverAToken}`);
    expect(asDriver.status).toBe(403);

    const asRider = await request(app).get('/api/super-admin/managers')
      .set('Authorization', `Bearer ${riderAToken}`);
    expect(asRider.status).toBe(403);
  });
});
