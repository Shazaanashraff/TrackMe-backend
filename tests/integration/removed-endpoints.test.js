const request = require('supertest');
const app = require('../../src/server');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const {
  createRider, createDriver, createManager, createSuperAdmin, authHeader
} = require('./factories');

// Endpoints removed on 2026-12-22 because no app called them (see docs/CHANGES.md):
// bookings, vehicle reviews, driver trip history, the manager invite/reset link,
// three stats/list reads and the notification cleanup. Each call below must now
// land on a 404 — and, for the role each one used to serve, never on a 2xx — so a
// stray old client gets a clear "not found" rather than silently doing something.

let riderToken, driverToken, managerToken, superAdminToken;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  ({ token: riderToken } = await createRider({ name: 'Removed Rider' }));
  ({ token: driverToken } = await createDriver({ name: 'Removed Driver' }));
  ({ token: managerToken } = await createManager({ name: 'Removed Manager' }));
  ({ token: superAdminToken } = await createSuperAdmin({ name: 'Removed Admin' }));
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

const FAKE_ID = '507f1f77bcf86cd799439011';

describe('removed endpoints answer 404', () => {
  const cases = () => [
    ['POST', '/api/bookings', riderToken],
    ['GET', '/api/bookings/user/my-bookings', riderToken],
    ['GET', `/api/bookings/${FAKE_ID}`, riderToken],
    ['GET', '/api/bookings/admin/overview', superAdminToken],
    ['POST', '/api/vehicle-reviews', riderToken],
    ['GET', `/api/vehicle-reviews/vehicle/${FAKE_ID}`, riderToken],
    ['GET', '/api/driver/trips', driverToken],
    ['POST', '/api/driver/trips/log', driverToken],
    ['GET', `/api/driver/trips/${FAKE_ID}`, driverToken],
    ['POST', '/api/auth/account-setup/validate', null],
    ['POST', '/api/auth/account-setup/complete', null],
    ['GET', '/api/routes/stats/overview', null],
    ['GET', '/api/vehicle/stats/overview', null],
    ['GET', '/api/vehicle/list/all', null],
    ['DELETE', '/api/notifications/admin/cleanup', managerToken]
  ];

  it('every removed path returns 404 for the role it used to serve', async () => {
    for (const [method, path, token] of cases()) {
      let call = request(app)[method.toLowerCase()](path);
      if (token) call = call.set(...authHeader(token));
      if (method === 'POST') call = call.send({ token: 'abc', password: 'P@ssw0rd!1' });
      // eslint-disable-next-line no-await-in-loop
      const res = await call;
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 404 });
    }
  });
});
