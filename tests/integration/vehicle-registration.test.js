const request = require('supertest');
const app = require('../../src/server');
const Vehicle = require('../../src/models/Vehicle');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { createDriver } = require('./factories');

// POST /api/vehicle/register let a driver register a vehicle themselves. The
// Driver App dropped that screen on 2026-10-06, and on 2026-12-11 the endpoint
// went too: a vehicle is only created on the manager's Vehicles page
// (manager-vehicle-create.test.js), with a generated ID and its service type
// taken from its organization. Also covers GET /api/vehicle/list/all?serviceType=.

let driverToken;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  process.env.NODE_ENV = 'test';

  ({ token: driverToken } = await createDriver({ name: 'Reg Driver' }));
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('POST /api/vehicle/register (removed)', () => {
  it('no longer exists, and creates nothing', async () => {
    const res = await request(app).post('/api/vehicle/register')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleId: 'SELF-REG-1',
        vehicleName: 'Self Registered',
        registrationNumber: 'REG-SELF-1',
        numberPlate: 'CAB-4455',
        routeId: 'R-1'
      });

    expect(res.status).toBe(404);
    expect(await Vehicle.exists({ vehicleId: 'SELF-REG-1' })).toBeNull();
  });
});

describe('GET /api/vehicle/list/all?serviceType=', () => {
  beforeAll(async () => {
    const stamp = Date.now();
    await Vehicle.create([
      {
        vehicleId: `LIST-SCHOOL-${stamp}`, vehicleName: 'School Shuttle',
        registrationNumber: `REG-LS-${stamp}`, numberPlate: 'CAB-1101', serviceType: 'SCHOOL'
      },
      {
        vehicleId: `LIST-PUBLIC-${stamp}`, vehicleName: 'Public Shuttle',
        registrationNumber: `REG-LP-${stamp}`, numberPlate: 'CAB-1102', serviceType: 'PUBLIC'
      }
    ]);
  });

  it('filters vehicles by serviceType', async () => {
    const res = await request(app).get('/api/vehicle/list/all?serviceType=SCHOOL');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.every((v) => v.serviceType === 'SCHOOL')).toBe(true);
  });

  it('ignores an invalid serviceType filter (returns unfiltered results)', async () => {
    const res = await request(app).get('/api/vehicle/list/all?serviceType=NOT_A_TYPE');

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(1);
  });
});
