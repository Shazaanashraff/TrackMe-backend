const Vehicle = require('../../src/models/Vehicle');
const Driver = require('../../src/models/Driver');
const Route = require('../../src/models/Route');
const Organization = require('../../src/models/Organization');
const { reconcileVehicleOrganizations } = require('../../scripts/reconcile-vehicle-organizations');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');

// scripts/reconcile-vehicle-organizations.js brings data written before the
// vehicle owned the organization (2026-12-11) in line with that rule: it fixes
// what follows mechanically and only lists what a person has to decide.

let school;
let office;
let goneOrg;
let stamp = Date.now();

const vehicle = (overrides) => Vehicle.create({
  vehicleId: `REC-${stamp}-${Math.random().toString(36).slice(2, 7)}`,
  vehicleName: 'Reconcile Shuttle',
  registrationNumber: `REG-REC-${stamp}-${Math.random().toString(36).slice(2, 7)}`,
  numberPlate: `CAB-${1000 + Math.floor(Math.random() * 8999)}`,
  ...overrides
});

const driver = (overrides = {}) => Driver.create({
  name: 'Reconcile Driver',
  password: 'DriverPass1!',
  ...overrides
});

let fixtures;

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  stamp = Date.now();

  school = await Organization.create({ name: `Rec School ${stamp}`, serviceType: 'SCHOOL' });
  office = await Organization.create({ name: `Rec Office ${stamp}`, serviceType: 'OFFICE' });
  goneOrg = await Organization.create({ name: `Rec Gone ${stamp}`, serviceType: 'SCHOOL', isDeleted: true });
  const publicRoute = await Route.create({
    routeId: `REC-PUB-${stamp}`, routeName: 'Public', source: 'A', destination: 'B', distance: 5, fare: 50, serviceType: 'PUBLIC'
  });

  const driftedDriver = await driver({ name: 'Drifted', organization: office._id });
  const strandedDriver = await driver({ name: 'Stranded', organization: school._id });
  const fineDriver = await driver({ name: 'Fine', organization: school._id });

  fixtures = {
    // Says PUBLIC, belongs to a school: the service type is fixed.
    wrongType: await vehicle({ organization: school._id, serviceType: 'PUBLIC', driverId: driftedDriver._id }),
    // Consistent already.
    fine: await vehicle({ organization: school._id, serviceType: 'SCHOOL', driverId: fineDriver._id }),
    // No organization but SCHOOL: only listed.
    noOrg: await vehicle({ organization: null, serviceType: 'SCHOOL' }),
    // Organization deleted: only listed.
    missing: await vehicle({ organization: goneOrg._id, serviceType: 'SCHOOL' }),
    // Office vehicle on a PUBLIC route: fixing it would clash with the route, so only listed.
    clash: await vehicle({ organization: office._id, serviceType: 'PUBLIC', routeId: publicRoute.routeId }),
    driftedDriver,
    strandedDriver,
    fineDriver
  };
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('reconcile-vehicle-organizations', () => {
  it('writes nothing on a dry run, and reports what it would fix and what it leaves', async () => {
    const report = await reconcileVehicleOrganizations();

    expect(report.applied).toBe(false);
    expect(report.serviceTypeFixes.map((r) => r.vehicle)).toEqual([expect.stringContaining(fixtures.wrongType.vehicleId)]);
    expect(report.noOrganization.map((r) => r.vehicle)).toEqual([expect.stringContaining(fixtures.noOrg.vehicleId)]);
    expect(report.missingOrganization.map((r) => r.vehicle)).toEqual([expect.stringContaining(fixtures.missing.vehicleId)]);
    expect(report.routeClashes.map((r) => r.vehicle)).toEqual([expect.stringContaining(fixtures.clash.vehicleId)]);

    const fixedDrivers = report.driverFixes.map((r) => r.driver);
    expect(fixedDrivers).toEqual(expect.arrayContaining([
      expect.stringContaining('Drifted'),
      expect.stringContaining('Stranded')
    ]));
    expect(fixedDrivers.some((d) => d.includes('Fine'))).toBe(false);

    expect((await Vehicle.findById(fixtures.wrongType._id).lean()).serviceType).toBe('PUBLIC');
    expect(String((await Driver.findById(fixtures.driftedDriver._id).lean()).organization)).toBe(String(office._id));
  });

  it('with apply, fixes the service type and the drivers\' copies, and leaves the listed vehicles alone', async () => {
    await reconcileVehicleOrganizations({ apply: true });

    expect((await Vehicle.findById(fixtures.wrongType._id).lean()).serviceType).toBe('SCHOOL');
    expect(String((await Driver.findById(fixtures.driftedDriver._id).lean()).organization)).toBe(String(school._id));
    expect((await Driver.findById(fixtures.strandedDriver._id).lean()).organization).toBeNull();
    expect(String((await Driver.findById(fixtures.fineDriver._id).lean()).organization)).toBe(String(school._id));

    expect((await Vehicle.findById(fixtures.noOrg._id).lean()).serviceType).toBe('SCHOOL');
    expect((await Vehicle.findById(fixtures.missing._id).lean()).serviceType).toBe('SCHOOL');
    expect((await Vehicle.findById(fixtures.clash._id).lean()).serviceType).toBe('PUBLIC');
  });

  it('finds nothing more to fix on a second run', async () => {
    const report = await reconcileVehicleOrganizations({ apply: true });

    expect(report.serviceTypeFixes).toEqual([]);
    expect(report.driverFixes).toEqual([]);
  });
});
