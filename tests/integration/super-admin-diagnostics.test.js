process.env.AUTH_IP_RATE_LIMIT_MAX = '1000';
process.env.API_RATE_LIMIT_MAX = '10000';

const request = require('supertest');
const app = require('../../src/server');
const Route = require('../../src/models/Route');
const RouteRecordingRun = require('../../src/models/RouteRecordingRun');
const GoogleApiUsage = require('../../src/models/GoogleApiUsage');
const usage = require('../../src/utils/googleApiUsage');
const { _pathCache } = require('../../src/controllers/routeGeometryController');
const { encodePolyline } = require('../../src/utils/roadSnap');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { createManager, createRider, createSuperAdmin, authHeader } = require('./factories');

jest.setTimeout(30000);

// Super-admin diagnostics: the Google API usage report and the custom-route integrity
// check. Google itself is never called - global fetch is mocked where a controller would.

let superAdmin;
let manager;
let rider;

const T0 = Date.parse('2026-11-20T08:00:00Z');
const drive = (n = 40) => Array.from({ length: n }, (_, i) => ({
  lat: 6.9344 + (i * 30) / 111195, lng: 79.8428, t: T0 + i * 3000, acc: 8
}));

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  superAdmin = await createSuperAdmin({ name: 'Diagnostics Admin' });
  manager = await createManager({ name: 'Diagnostics Manager' });
  rider = await createRider({ name: 'Diagnostics Rider' });
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  usage._reset();
  await GoogleApiUsage.deleteMany({});
  _pathCache.clear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GET /api/super-admin/google-usage', () => {
  it('rejects anonymous callers, managers and riders', async () => {
    expect((await request(app).get('/api/super-admin/google-usage')).status).toBe(401);
    expect((await request(app).get('/api/super-admin/google-usage').set(...authHeader(manager.token))).status).toBe(403);
    expect((await request(app).get('/api/super-admin/google-usage').set(...authHeader(rider.token))).status).toBe(403);
  });

  it('returns an empty report before anything has been called', async () => {
    const res = await request(app).get('/api/super-admin/google-usage').set(...authHeader(superAdmin.token));
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toMatchObject({ calls: 0, cacheHits: 0, estUsd: 0 });
    expect(res.body.data.byService).toEqual([]);
    expect(res.body.data.system).toEqual(expect.objectContaining({ liveVehicles: 0 }));
    expect(res.body.data.notes.length).toBeGreaterThan(0);
  });

  it('counts real calls made through the places, walk and transit endpoints', async () => {
    const original = process.env.GOOGLE_PLACES_KEY;
    process.env.GOOGLE_PLACES_KEY = 'test-key-never-returned';
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('maps.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ status: 'OK', results: [{ place_id: 'g', formatted_address: 'Fort, Colombo', address_components: [] }] }) };
      }
      // Routes API (walk + both transit variants)
      return { ok: true, status: 200, json: async () => ({ routes: [] }) };
    });
    try {
      await request(app).get('/api/places/reverse?lat=6.9&lng=79.9');
      await request(app).get('/api/places/reverse?lat=6.91&lng=79.91');
      await request(app).get('/api/vehicle/walk?fromLat=6.9&fromLng=79.8&toLat=6.91&toLng=79.81');
      await request(app).get('/api/transit/plan?fromLat=6.9&fromLng=79.8&toLat=6.95&toLng=79.9');

      const res = await request(app).get('/api/super-admin/google-usage?days=1').set(...authHeader(superAdmin.token));
      expect(res.status).toBe(200);
      const by = Object.fromEntries(res.body.data.byService.map((s) => [s.service, s]));
      expect(by['geocode.reverse'].calls).toBe(2);
      expect(by['routes.walk'].calls).toBe(1);
      expect(by['routes.transit'].calls).toBe(2); // one rider search = 2 upstream variants
      expect(res.body.data.totals.calls).toBe(5);
      expect(res.body.data.totals.estUsd).toBeGreaterThan(0);
      expect(res.body.data.active.calls).toBe(5);
      expect(res.body.data.recent).toHaveLength(5);
      // Neither the key nor a coordinate may appear anywhere in the report.
      expect(JSON.stringify(res.body)).not.toContain('test-key-never-returned');
      expect(JSON.stringify(res.body)).not.toMatch(/6\.9|79\.9/);
    } finally {
      if (original === undefined) delete process.env.GOOGLE_PLACES_KEY; else process.env.GOOGLE_PLACES_KEY = original;
    }
  });

  it('counts a route line served from storage as an avoided call, not a Google call', async () => {
    const original = process.env.GOOGLE_PLACES_KEY;
    process.env.GOOGLE_PLACES_KEY = 'test-key';
    const fetchSpy = jest.spyOn(global, 'fetch');
    const pts = drive();
    await Route.create({
      routeId: 'TEST-STORED', routeName: 'Stored', source: 'A', destination: 'B', distance: 1, fare: 10,
      stops: [{ stopName: 'A', order: 1, lat: pts[0].lat, lng: pts[0].lng }, { stopName: 'B', order: 2, lat: pts[39].lat, lng: pts[39].lng }],
      pathPolyline: encodePolyline(pts)
    });
    try {
      await request(app).get('/api/vehicle/routes/TEST-STORED/path'); // from the stored polyline
      await request(app).get('/api/vehicle/routes/TEST-STORED/path'); // from memory
      expect(fetchSpy).not.toHaveBeenCalled();

      const res = await request(app).get('/api/super-admin/google-usage').set(...authHeader(superAdmin.token));
      const path = res.body.data.byService.find((s) => s.service === 'routes.path');
      expect(path).toMatchObject({ calls: 0, cacheHits: 2, cacheHitRate: 1 });
    } finally {
      if (original === undefined) delete process.env.GOOGLE_PLACES_KEY; else process.env.GOOGLE_PLACES_KEY = original;
    }
  });

  it('keeps the totals across a restart (counters persist in the database)', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => ({ routes: [] }) });
    process.env.GOOGLE_PLACES_KEY = process.env.GOOGLE_PLACES_KEY || 'k';
    await request(app).get('/api/vehicle/walk?fromLat=6.9&fromLng=79.8&toLat=6.91&toLng=79.81');
    await usage.flush();
    usage._reset(); // a restarted process knows nothing in memory
    const res = await request(app).get('/api/super-admin/google-usage').set(...authHeader(superAdmin.token));
    expect(res.body.data.byService.find((s) => s.service === 'routes.walk').calls).toBe(1);
    expect(res.body.data.active.calls).toBe(0);
  });
});

describe('GET /api/super-admin/custom-routes/:routeId/integrity', () => {
  const url = (id) => `/api/super-admin/custom-routes/${id}/integrity`;

  it('rejects anonymous callers and managers', async () => {
    expect((await request(app).get(url('CUST-X'))).status).toBe(401);
    expect((await request(app).get(url('CUST-X')).set(...authHeader(manager.token))).status).toBe(403);
  });

  it('404s for an unknown route and for a normal (non-recorded) route', async () => {
    await Route.create({ routeId: 'NORMAL-1', routeName: 'N', source: 'A', destination: 'B', distance: 1, fare: 1 });
    expect((await request(app).get(url('CUST-NOPE')).set(...authHeader(superAdmin.token))).status).toBe(404);
    expect((await request(app).get(url('NORMAL-1')).set(...authHeader(superAdmin.token))).status).toBe(404);
  });

  it('reports each ride and flags a broken one', async () => {
    const good = drive();
    const gappy = drive().map((p, i) => (i >= 20 ? { ...p, t: p.t + 120000 } : p));
    await Route.create({
      routeId: 'CUST-DIAG-000001', routeName: 'Diag', source: 'A', destination: 'B', distance: 1, fare: 0,
      origin: 'RECORDED', status: 'ACTIVE', managerId: manager.id,
      recording: { requiredRuns: 2, acceptedRuns: 2 },
      stops: [{ stopName: 'A', order: 1, lat: good[0].lat, lng: good[0].lng }],
      pathPolyline: encodePolyline(good)
    });
    const base = {
      routeId: 'CUST-DIAG-000001', vehicleId: manager.id, driverId: manager.id, managerId: manager.id,
      status: 'ACCEPTED', durationSec: 117, distanceM: 1170, stops: [],
      matched: { polyline: encodePolyline(good), confidence: 0.9, provider: 'osrm' }
    };
    await RouteRecordingRun.create({ ...base, clientRunId: 'a', runNumber: 1, points: good });
    await RouteRecordingRun.create({ ...base, clientRunId: 'b', runNumber: 2, points: gappy, durationSec: 237 });

    const res = await request(app).get(url('cust-diag-000001')).set(...authHeader(superAdmin.token));
    expect(res.status).toBe(200);
    const { route, runs, summary } = res.body.data;
    expect(route.line.points).toBe(40);
    expect(runs.map((r) => r.runNumber)).toEqual([1, 2]);
    expect(runs[0].points.saved).toBe(40);
    expect(runs[0].flags.filter((f) => f.level === 'warn')).toEqual([]);
    expect(runs[1].flags.map((f) => f.code)).toContain('GAPS');
    expect(summary).toMatchObject({ runs: 2, accepted: 2, totalPointsSaved: 80, looksHealthy: false });
  });
});
