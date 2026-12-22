const request = require('supertest');
const app = require('../../src/server');
const Route = require('../../src/models/Route');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');

// Covers the page-size cap on a previously-unbounded list endpoint (issue #6):
// GET /api/vehicle/routes. It seeds 101 records so an oversized requested limit can be
// proven capped at 100, not just "returned everything we happened to seed".
// (GET /api/vehicle/list/all and GET /api/vehicle-reviews/vehicle/:id were covered here
// too until both endpoints were removed on 2026-12-22: no app called them.)

const MAX_LIMIT = 100;
const SEED_COUNT = MAX_LIMIT + 1;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();

  await Route.insertMany(
    Array.from({ length: SEED_COUNT }, (_, i) => ({
      routeId: `PAGE-R-${i}`,
      routeName: `Pagination Route ${i}`,
      source: 'Origin',
      destination: 'Destination',
      distance: 10,
      fare: 50,
      serviceType: 'PUBLIC',
      stops: []
    }))
  );
});

afterAll(async () => {
  await closeTestDb();
});

describe('List endpoint page-size caps', () => {
  it('GET /api/vehicle/routes clamps an oversized limit to 100', async () => {
    const res = await request(app).get('/api/vehicle/routes?limit=999999');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(MAX_LIMIT);
  });

  it('GET /api/vehicle/routes with no limit/page param still returns the full list (unchanged default)', async () => {
    const res = await request(app).get('/api/vehicle/routes');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(SEED_COUNT);
  });
});
