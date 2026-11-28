const request = require('supertest');
const app = require('../../src/server');
const Driver = require('../../src/models/Driver');
const Vehicle = require('../../src/models/Vehicle');
const Route = require('../../src/models/Route');
const RouteRecordingRun = require('../../src/models/RouteRecordingRun');
const DriverEnrollment = require('../../src/models/DriverEnrollment');
const RiderProfile = require('../../src/models/RiderProfile');
const HouseholdPlace = require('../../src/models/HouseholdPlace');
const { createProvisionalRoute, requiredRuns } = require('../../src/utils/customRoute');
const { resolveTripLeg } = require('../../src/socket/liveTracking');
const { loadPickups } = require('../../src/services/stopArrivalNotifier');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const {
  createManager, createDriver, createRider, authHeader
} = require('./factories');

// Pickup and drop journeys. A shuttle's morning pickup (homes -> school) and afternoon
// drop (school -> homes) take different roads and stops, so each is its own custom route:
// Vehicle.routeId is the pickup route, Vehicle.dropRouteId the drop route, linked through
// Route.pairedRouteId. The driver creates a journey's route once; rides recorded on it
// build only that route. The map matcher is mocked (external service).

jest.mock('../../src/utils/mapMatch', () => {
  class MatchUnavailable extends Error {}
  return {
    MatchUnavailable,
    cleanTrace: (p) => p,
    matchRawTrace: jest.fn(async (points) => ({
      coords: points.map((p) => ({ lat: p.lat, lng: p.lng })),
      confidence: 0.9,
      provider: 'osrm',
      cleanedCount: points.length
    }))
  };
});

let seq = 0;
const stamp = Date.now();
const N = 60;
const HOMES_LAT = 6.9;
const SCHOOL_LAT = 6.92;

const track = (fromLat, toLat, lng) => Array.from({ length: N }, (_, i) => ({
  lat: fromLat + ((toLat - fromLat) * i) / (N - 1),
  lng,
  t: 1_700_000_000_000 + i * 5000,
  acc: 8
}));

const rideBody = (points, stops) => ({
  clientRunId: `pd-${stamp}-${seq++}`,
  startedAt: new Date(1_700_000_000_000).toISOString(),
  endedAt: new Date(1_700_000_000_000 + 1_500_000).toISOString(),
  points,
  stops
});

// Morning: homes (south) -> school (north), with the homes' stops.
const pickupRide = (dLng = 0) => rideBody(track(HOMES_LAT, SCHOOL_LAT, 79.85 + dLng), [
  { lat: 6.905, lng: 79.85 + dLng, name: 'Nimal house' },
  { lat: 6.912, lng: 79.85 + dLng, name: 'Temple junction' }
]);
// Afternoon: school -> homes, on a road ~330 m east, with its own stops.
const DROP_LNG = 79.853;
const dropRide = (dLng = 0) => rideBody(track(SCHOOL_LAT, HOMES_LAT, DROP_LNG + dLng), [
  { lat: 6.915, lng: DROP_LNG + dLng, name: 'Bakery corner' },
  { lat: 6.903, lng: DROP_LNG + dLng, name: 'Bus halt' }
]);
const OFFSETS = [0, 0.00003, -0.00003, 0.00002, -0.00002, 0.00001];

// A manager with one custom-route vehicle (pickup route provisioned, as the manager's
// "custom route" vehicle setup does today) and its driver.
async function setupFleet({ provision = true, enabled = true } = {}) {
  seq += 1;
  const manager = await createManager({ name: `PD Owner ${seq}` });
  const driver = await createDriver({ name: `PD Driver ${seq}`, fields: { managerId: manager.id } });
  const route = provision ? await createProvisionalRoute({ managerId: manager.id, serviceType: 'PUBLIC' }) : null;
  const vehicle = await Vehicle.create({
    vehicleId: `PD-V-${stamp}-${seq}`,
    vehicleName: `PD Shuttle ${seq}`,
    registrationNumber: `PD-REG-${stamp}-${seq}`,
    numberPlate: `PDA-${4000 + seq}`,
    driverId: driver.id,
    managerId: manager.id,
    routeId: route ? route.routeId : '',
    customRouteEnabled: enabled,
    serviceType: 'PUBLIC',
    isActive: true,
    isDeleted: false
  });
  return {
    manager, driver, route, vehicle,
    asManager: () => authHeader(manager.token),
    asDriver: () => authHeader(driver.token)
  };
}

const createLeg = (fleet, direction) =>
  request(app).post('/api/driver/custom-routes').set(...fleet.asDriver()).send({ direction });
const postRun = (fleet, body, routeId) =>
  request(app).post('/api/driver/custom-routes/runs').set(...fleet.asDriver())
    .send(routeId ? { ...body, routeId } : body);
const current = (fleet) => request(app).get('/api/driver/custom-routes/current').set(...fleet.asDriver());

// Records n more rides. Starts at OFFSETS[1]: the first ride of each journey was sent
// with offset 0, and an identical track is rightly rejected as DUPLICATE.
async function record(fleet, make, routeId, n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    out.push(await postRun(fleet, make(OFFSETS[(i + 1) % OFFSETS.length]), routeId));
  }
  return out;
}

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';
  await Driver.syncIndexes();
  await RouteRecordingRun.syncIndexes();
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('POST /api/driver/custom-routes (driver creates a journey once)', () => {
  it('creates the drop route, puts it on the vehicle and links both journeys', async () => {
    const fleet = await setupFleet();
    const res = await createLeg(fleet, 'DROP');

    expect(res.status).toBe(201);
    expect(res.body.data.direction).toBe('DROP');
    expect(res.body.data.status).toBe('RECORDING');
    expect(res.body.data.pairedRouteId).toBe(fleet.route.routeId);

    const vehicle = await Vehicle.findById(fleet.vehicle._id).lean();
    expect(vehicle.dropRouteId).toBe(res.body.data.routeId);
    expect(vehicle.routeId).toBe(fleet.route.routeId);

    const drop = await Route.findOne({ routeId: vehicle.dropRouteId }).lean();
    expect(drop.origin).toBe('RECORDED');
    expect(String(drop.managerId)).toBe(String(fleet.manager.id));
    const pickup = await Route.findOne({ routeId: fleet.route.routeId }).lean();
    expect(pickup.direction).toBe('PICKUP');
    expect(pickup.pairedRouteId).toBe(drop.routeId);
  });

  it('refuses a second route for the same journey (409 ROUTE_EXISTS)', async () => {
    const fleet = await setupFleet();
    expect((await createLeg(fleet, 'DROP')).status).toBe(201);
    const again = await createLeg(fleet, 'DROP');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ROUTE_EXISTS');
    const pickup = await createLeg(fleet, 'PICKUP');
    expect(pickup.status).toBe(409);
    expect(pickup.body.code).toBe('ROUTE_EXISTS');
  });

  it('creates one route when the driver taps twice at once', async () => {
    const fleet = await setupFleet();
    const [a, b] = await Promise.all([createLeg(fleet, 'DROP'), createLeg(fleet, 'DROP')]);
    // Overlapping requests: the loser answers 200 with the winner's route. A request that
    // only starts after the first finished sees the route and answers 409.
    const statuses = [a.status, b.status].sort();
    expect([[200, 201], [201, 409]]).toContainEqual(statuses);
    const drops = await Route.countDocuments({ managerId: fleet.manager.id, direction: 'DROP' });
    expect(drops).toBe(1);
  });

  it('lets the driver create the pickup route on a vehicle set up for custom routes', async () => {
    const fleet = await setupFleet({ provision: false, enabled: true });
    const res = await createLeg(fleet, 'PICKUP');
    expect(res.status).toBe(201);
    expect(res.body.data.direction).toBe('PICKUP');
    expect((await Vehicle.findById(fleet.vehicle._id).lean()).routeId).toBe(res.body.data.routeId);
  });

  it('is 403 NOT_ALLOWED on a vehicle the manager has not set up for custom routes', async () => {
    const fleet = await setupFleet({ provision: false, enabled: false });
    for (const direction of ['PICKUP', 'DROP']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await createLeg(fleet, direction);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('NOT_ALLOWED');
    }
    expect(await Route.countDocuments({ managerId: fleet.manager.id })).toBe(0);
  });

  it('is 403 on a vehicle that runs an ordinary public route', async () => {
    const fleet = await setupFleet({ provision: false, enabled: false });
    await Route.create({
      routeId: `PD-PUB-${stamp}`, routeName: 'Public', source: 'A', destination: 'B', distance: 1, fare: 1
    });
    await Vehicle.updateOne({ _id: fleet.vehicle._id }, { $set: { routeId: `PD-PUB-${stamp}` } });
    expect((await createLeg(fleet, 'DROP')).status).toBe(403);
  });

  it('rejects an unknown direction, and anyone who is not a driver', async () => {
    const fleet = await setupFleet();
    expect((await createLeg(fleet, 'SIDEWAYS')).status).toBe(400);
    expect((await request(app).post('/api/driver/custom-routes').send({ direction: 'DROP' })).status).toBe(401);
    expect((await request(app).post('/api/driver/custom-routes').set(...fleet.asManager())
      .send({ direction: 'DROP' })).status).toBe(403);
  });
});

describe('recording both journeys', () => {
  let fleet;
  let dropId;

  beforeAll(async () => {
    fleet = await setupFleet();
    dropId = (await createLeg(fleet, 'DROP')).body.data.routeId;
  });

  it('counts a drop ride on the drop route only', async () => {
    const res = await postRun(fleet, dropRide(), dropId);
    expect(res.status).toBe(201);
    expect(res.body.data.run.status).toBe('ACCEPTED');
    expect(res.body.data.route.routeId).toBe(dropId);
    expect(res.body.data.route.acceptedRuns).toBe(1);

    const run = await RouteRecordingRun.findOne({ routeId: dropId }).lean();
    expect(run.direction).toBe('DROP');
    expect(await RouteRecordingRun.countDocuments({ routeId: fleet.route.routeId })).toBe(0);
  });

  it('sends a ride with no routeId to the pickup route (apps built before the drop journey)', async () => {
    const res = await postRun(fleet, pickupRide());
    expect(res.status).toBe(201);
    expect(res.body.data.run.status).toBe('ACCEPTED');
    expect(res.body.data.route.routeId).toBe(fleet.route.routeId);
  });

  it('rejects a drop ride recorded on the pickup route as WRONG_DIRECTION, pointing at the drop route', async () => {
    const res = await postRun(fleet, dropRide(0.00001), fleet.route.routeId);
    expect(res.status).toBe(201);
    expect(res.body.data.run.status).toBe('REJECTED');
    expect(res.body.data.run.rejectReason).toBe('WRONG_DIRECTION');
    expect(res.body.data.suggestedRouteId).toBe(dropId);
    expect(res.body.data.suggestedDirection).toBe('DROP');
  });

  it('rejects a pickup ride recorded on the drop route as WRONG_DIRECTION', async () => {
    const res = await postRun(fleet, pickupRide(0.00001), dropId);
    expect(res.body.data.run.rejectReason).toBe('WRONG_DIRECTION');
    expect(res.body.data.suggestedRouteId).toBe(fleet.route.routeId);
    expect(res.body.data.suggestedDirection).toBe('PICKUP');
  });

  it('still calls an unrelated ride NOT_SAME_ROUTE', async () => {
    const elsewhere = rideBody(track(7.0, 7.02, 80.0), []);
    const res = await postRun(fleet, elsewhere, dropId);
    expect(res.body.data.run.rejectReason).toBe('NOT_SAME_ROUTE');
  });

  it('is a 404 for another vehicle\'s route id', async () => {
    const other = await setupFleet();
    const res = await postRun(fleet, dropRide(), other.route.routeId);
    expect(res.status).toBe(404);
  });

  it('reports both journeys on GET /current, the pickup one at the top level', async () => {
    const res = await current(fleet);
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(data.routeId).toBe(fleet.route.routeId);
    expect(data.direction).toBe('PICKUP');
    expect(data.legs.pickup.routeId).toBe(fleet.route.routeId);
    expect(data.legs.pickup.acceptedRuns).toBe(1);
    expect(data.legs.drop.routeId).toBe(dropId);
    expect(data.legs.drop.acceptedRuns).toBe(1);
    expect(data.legs.drop.runs).toHaveLength(1);
    expect(data.canCreate).toEqual({ pickup: false, drop: false });
  });

  it('offers to create the missing journey on GET /current', async () => {
    const solo = await setupFleet();
    const res = await current(solo);
    expect(res.body.data.legs.drop).toBeNull();
    expect(res.body.data.canCreate).toEqual({ pickup: false, drop: true });
  });

  it('builds each journey from its own rides: own line, own stops, own order', async () => {
    const need = requiredRuns();
    await record(fleet, pickupRide, fleet.route.routeId, need - 1);
    await record(fleet, dropRide, dropId, need - 1);

    const pickup = await Route.findOne({ routeId: fleet.route.routeId }).lean();
    const drop = await Route.findOne({ routeId: dropId }).lean();
    expect(pickup.status).toBe('PENDING_REVIEW');
    expect(drop.status).toBe('PENDING_REVIEW');

    expect(pickup.stops.map((s) => s.stopName)).toEqual(['Nimal house', 'Temple junction']);
    expect(drop.stops.map((s) => s.stopName)).toEqual(['Bakery corner', 'Bus halt']);
    // The drop line runs north -> south, on its own road.
    expect(drop.stops[0].lat).toBeGreaterThan(drop.stops[1].lat);
    expect(drop.stops.every((s) => Math.abs(s.lng - DROP_LNG) < 0.0005)).toBe(true);
    expect(pickup.pathPolyline).not.toBe(drop.pathPolyline);
  });

  it('confirms each journey on its own', async () => {
    const confirm = (routeId, routeName) => request(app)
      .patch(`/api/manager/custom-routes/${routeId}/confirm`).set(...fleet.asManager()).send({ routeName });
    expect((await confirm(dropId, 'Green Lane – Drop')).status).toBe(200);
    expect((await Route.findOne({ routeId: dropId }).lean()).status).toBe('ACTIVE');
    expect((await Route.findOne({ routeId: fleet.route.routeId }).lean()).status).toBe('PENDING_REVIEW');
    expect((await confirm(fleet.route.routeId, 'Green Lane – Pickup')).status).toBe(200);
  });

  it('shows the manager both journeys with their direction, pair and vehicle', async () => {
    const res = await request(app).get('/api/manager/custom-routes').set(...fleet.asManager());
    expect(res.status).toBe(200);
    const byId = new Map(res.body.data.map((r) => [r.routeId, r]));
    expect(byId.get(dropId).direction).toBe('DROP');
    expect(byId.get(dropId).pairedRouteId).toBe(fleet.route.routeId);
    expect(byId.get(dropId).vehicle.vehicleId).toBe(fleet.vehicle.vehicleId);
    expect(byId.get(fleet.route.routeId).direction).toBe('PICKUP');

    const detail = await request(app).get(`/api/manager/custom-routes/${dropId}`).set(...fleet.asManager());
    expect(detail.body.data.direction).toBe('DROP');
    expect(detail.body.data.vehicle.vehicleId).toBe(fleet.vehicle.vehicleId);
  });

  it('is a 404 on the drop route for another manager', async () => {
    const other = await setupFleet();
    const res = await request(app).get(`/api/manager/custom-routes/${dropId}`).set(...other.asManager());
    expect(res.status).toBe(404);
    const confirm = await request(app).patch(`/api/manager/custom-routes/${dropId}/confirm`)
      .set(...other.asManager()).send({ routeName: 'Stolen' });
    expect(confirm.status).toBe(404);
  });

  describe('visibility of the live drop route', () => {
    let rider;
    let outsider;

    beforeAll(async () => {
      rider = await createRider({ name: 'Drop Rider' });
      const created = await request(app).post('/api/riders').set(...authHeader(rider.token))
        .send({ fullName: 'Kasun', contactPhone: '0771234560' });
      await DriverEnrollment.create({
        studentId: created.body.data._id, driverId: fleet.driver.id, managerId: fleet.manager.id, status: 'ACTIVE'
      });
      outsider = await createRider({ name: 'Drop Outsider' });
    });

    it('is readable by the driver and an enrolled rider, and nobody else', async () => {
      const url = `/api/vehicle/routes/${dropId}/path`;
      expect((await request(app).get(url).set(...fleet.asDriver())).status).toBe(200);
      expect((await request(app).get(url).set(...authHeader(rider.token))).status).toBe(200);
      expect((await request(app).get(url).set(...authHeader(outsider.token))).status).toBe(404);
      expect((await request(app).get(url)).status).toBe(404);
      const otherDriver = await setupFleet();
      expect((await request(app).get(url).set(...otherDriver.asDriver())).status).toBe(404);
    });

    it('lists the vehicle under its drop route for the enrolled rider', async () => {
      const res = await request(app).get(`/api/vehicle/route/${dropId}`).set(...authHeader(rider.token));
      expect(res.status).toBe(200);
      expect(res.body.data.map((v) => v.vehicleId)).toContain(fleet.vehicle.vehicleId);
    });

    it('never appears in the public route list', async () => {
      const res = await request(app).get('/api/routes');
      expect(JSON.stringify(res.body)).not.toContain(dropId);
    });
  });

  describe('live trips choose the journey', () => {
    it('picks the drop route for a trip that the driver says is a drop', async () => {
      const vehicle = await Vehicle.findById(fleet.vehicle._id);
      const trip = await resolveTripLeg(vehicle, { direction: 'DROP' });
      expect(trip).toMatchObject({ routeId: dropId, direction: 'DROP', legPending: false });
      expect(trip.legs).toHaveLength(2);
    });

    it('keeps the journey a running shift is on after a reconnect', async () => {
      const vehicle = await Vehicle.findById(fleet.vehicle._id);
      const trip = await resolveTripLeg(vehicle, { runningRouteId: dropId });
      expect(trip).toMatchObject({ routeId: dropId, legPending: false });
    });

    it('guesses by time of day and waits for the first fix when nothing else decides', async () => {
      const vehicle = await Vehicle.findById(fleet.vehicle._id);
      const trip = await resolveTripLeg(vehicle, {});
      expect(trip.legPending).toBe(true);
      expect([dropId, fleet.route.routeId]).toContain(trip.routeId);
    });

    it('still chooses between journeys while the drop one is being recorded (no pickup alerts on a drop trip)', async () => {
      const half = await setupFleet();
      await Route.updateOne({ routeId: half.route.routeId }, { $set: { status: 'ACTIVE' } });
      const recordingDrop = (await createLeg(half, 'DROP')).body.data.routeId;
      const vehicle = await Vehicle.findById(half.vehicle._id);
      const asDrop = await resolveTripLeg(vehicle, { direction: 'DROP' });
      expect(asDrop).toMatchObject({ routeId: recordingDrop, direction: 'DROP' });
      const guessed = await resolveTripLeg(vehicle, {});
      expect(guessed.legs).toHaveLength(2);
      expect(guessed.legPending).toBe(true);
    });

    it('is the plain vehicle route for a vehicle with one journey', async () => {
      const solo = await setupFleet();
      const trip = await resolveTripLeg(await Vehicle.findById(solo.vehicle._id), {});
      expect(trip).toMatchObject({ routeId: solo.route.routeId, direction: null, legPending: false, legs: [] });
    });
  });
});

describe('arrival alerts on a drop trip use the drop-off place', () => {
  it('matches riders by drop-off place on DROP, pickup place on PICKUP, pickup as the fallback', async () => {
    const fleet = await setupFleet();
    const place = (accountId, lat) => HouseholdPlace.create({
      accountId, label: 'Place', address: 'Somewhere', coordinates: { lat, lng: 79.85 }
    });
    const makeRider = async (name, pickupLat, dropLat) => {
      const account = await createRider({ name });
      const profile = await RiderProfile.create({
        _id: account.id, accountId: account.id, riderCode: `TMR-PD-${seq++}`, fullName: name
      });
      const pickupPlace = await place(account.id, pickupLat);
      const dropPlace = dropLat ? await place(account.id, dropLat) : null;
      await DriverEnrollment.create({
        studentId: profile._id,
        driverId: fleet.driver.id,
        managerId: fleet.manager.id,
        status: 'ACTIVE',
        pickupPlaceId: pickupPlace._id,
        dropoffPlaceId: dropPlace ? dropPlace._id : null
      });
      return profile;
    };
    const both = await makeRider('Both Places', 6.901, 6.911);
    const pickupOnly = await makeRider('Pickup Only', 6.905);

    const byId = (list) => new Map(list.map((p) => [p.studentId, p]));
    const onPickup = byId(await loadPickups(fleet.driver.id, 'PICKUP'));
    const onDrop = byId(await loadPickups(fleet.driver.id, 'DROP'));

    expect(onPickup.get(String(both._id)).lat).toBeCloseTo(6.901, 5);
    expect(onDrop.get(String(both._id)).lat).toBeCloseTo(6.911, 5);
    expect(onDrop.get(String(pickupOnly._id)).lat).toBeCloseTo(6.905, 5);
  });
});
