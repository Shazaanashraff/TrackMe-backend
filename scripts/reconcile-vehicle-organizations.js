#!/usr/bin/env node
/**
 * Reconcile: the vehicle owns the organization (2026-12-11)
 *
 * Since 2026-12-11 the vehicle is the one place that says which organization a
 * vehicle and its driver serve (src/utils/vehicleOrganization.js):
 *   - a vehicle's service type is its organization's category, or PUBLIC;
 *   - a driver's organization is a copy of their vehicle's, or none.
 * Data written before that can disagree. This script finds it.
 *
 * What it fixes (only with --apply):
 *   - a vehicle whose service type differs from its organization's category;
 *   - a driver whose organization differs from their vehicle's.
 *
 * What it only lists, for a person to decide on (never written):
 *   - a vehicle with no organization but a non-PUBLIC service type: which
 *     organization it serves is not something a script can guess;
 *   - a vehicle whose organization no longer exists;
 *   - a vehicle whose route runs a different service than its organization:
 *     fixing the vehicle would make it clash with its route instead.
 *
 * Dry run by default. Safe to re-run.
 *
 *   node scripts/reconcile-vehicle-organizations.js             # .env, dry run
 *   node scripts/reconcile-vehicle-organizations.js --sandbox   # .env.sandbox, dry run
 *   node scripts/reconcile-vehicle-organizations.js --sandbox --apply
 */

const path = require('node:path');
const mongoose = require('mongoose');

const Vehicle = require('../src/models/Vehicle');
const Driver = require('../src/models/Driver');
const Route = require('../src/models/Route');
const Organization = require('../src/models/Organization');
const { serviceTypeFor } = require('../src/utils/vehicleOrganization');

const label = (vehicle) => `${vehicle.vehicleId} (${vehicle.numberPlate || 'no plate'})`;
const sameId = (a, b) => String(a || '') === String(b || '');

async function reconcileVehicleOrganizations({ apply = false } = {}) {
  const report = {
    applied: apply,
    vehiclesChecked: 0,
    driversChecked: 0,
    serviceTypeFixes: [],
    driverFixes: [],
    noOrganization: [],
    missingOrganization: [],
    routeClashes: []
  };

  const vehicles = await Vehicle.find({ isDeleted: false })
    .select('vehicleId numberPlate organization serviceType routeId driverId updatedAt')
    .lean();
  report.vehiclesChecked = vehicles.length;

  const organizationIds = [...new Set(vehicles.map((v) => v.organization).filter(Boolean).map(String))];
  const organizations = new Map(
    (await Organization.find({ _id: { $in: organizationIds } }).select('name serviceType isDeleted').lean())
      .map((org) => [String(org._id), org])
  );
  const routeIds = [...new Set(vehicles.map((v) => v.routeId).filter(Boolean))];
  const routes = new Map(
    (await Route.find({ routeId: { $in: routeIds }, isDeleted: false }).select('routeId serviceType').lean())
      .map((route) => [route.routeId, route])
  );

  for (const vehicle of vehicles) {
    if (!vehicle.organization) {
      if (vehicle.serviceType && vehicle.serviceType !== 'PUBLIC') {
        report.noOrganization.push({ vehicle: label(vehicle), serviceType: vehicle.serviceType });
      }
      continue;
    }

    const organization = organizations.get(String(vehicle.organization));
    if (!organization || organization.isDeleted) {
      report.missingOrganization.push({ vehicle: label(vehicle), organization: String(vehicle.organization) });
      continue;
    }

    const expected = serviceTypeFor(organization);
    if (vehicle.serviceType === expected) continue;

    const route = routes.get(vehicle.routeId);
    if (route?.serviceType && route.serviceType !== expected) {
      report.routeClashes.push({
        vehicle: label(vehicle),
        organization: organization.name,
        organizationServiceType: expected,
        routeId: vehicle.routeId,
        routeServiceType: route.serviceType
      });
      continue;
    }

    report.serviceTypeFixes.push({ vehicle: label(vehicle), from: vehicle.serviceType, to: expected });
    if (apply) await Vehicle.updateOne({ _id: vehicle._id }, { $set: { serviceType: expected } });
  }

  // Each driver's copy follows the vehicle they drive, the most recently changed
  // one if there are several, exactly as refreshDriverOrganizations sets it.
  const vehicleOfDriver = new Map();
  for (const vehicle of vehicles) {
    if (!vehicle.driverId) continue;
    const key = String(vehicle.driverId);
    const current = vehicleOfDriver.get(key);
    if (!current || new Date(vehicle.updatedAt) > new Date(current.updatedAt)) vehicleOfDriver.set(key, vehicle);
  }

  const drivers = await Driver.find({}).select('name driverCode organization').lean();
  report.driversChecked = drivers.length;
  for (const driver of drivers) {
    const vehicle = vehicleOfDriver.get(String(driver._id));
    const expected = vehicle?.organization || null;
    if (sameId(driver.organization, expected)) continue;

    report.driverFixes.push({
      driver: `${driver.name} (${driver.driverCode || driver._id})`,
      from: driver.organization ? String(driver.organization) : null,
      to: expected ? String(expected) : null,
      vehicle: vehicle ? label(vehicle) : null
    });
    if (apply) await Driver.updateOne({ _id: driver._id }, { $set: { organization: expected } });
  }

  return report;
}

function printReport(report, dbName) {
  const list = (title, rows, line) => {
    console.log(`\n${title}: ${rows.length}`);
    rows.forEach((row) => console.log(`   ${line(row)}`));
  };

  console.log(`Database: ${dbName}`);
  console.log(report.applied ? 'Mode: APPLY (changes written)' : 'Mode: dry run (nothing written; add --apply to write)');
  console.log(`Checked ${report.vehiclesChecked} vehicle(s) and ${report.driversChecked} driver(s).`);

  list(report.applied ? 'Vehicle service types fixed' : 'Vehicle service types to fix', report.serviceTypeFixes,
    (r) => `${r.vehicle}: ${r.from} -> ${r.to}`);
  list(report.applied ? 'Driver organizations fixed' : 'Driver organizations to fix', report.driverFixes,
    (r) => `${r.driver}: ${r.from || 'None'} -> ${r.to || 'None'}${r.vehicle ? ` (vehicle ${r.vehicle})` : ' (no vehicle)'}`);

  console.log('\nLeft for a person to decide (never written by this script):');
  list('  No organization, but not PUBLIC', report.noOrganization,
    (r) => `${r.vehicle}: ${r.serviceType}. Choose its organization on the Vehicles page.`);
  list('  Organization no longer exists', report.missingOrganization,
    (r) => `${r.vehicle}: organization ${r.organization}`);
  list('  Route runs a different service', report.routeClashes,
    (r) => `${r.vehicle}: ${r.organization} is ${r.organizationServiceType}, route ${r.routeId} is ${r.routeServiceType}`);
}

async function main() {
  const args = process.argv.slice(2);
  const envFile = args.includes('--sandbox') ? '.env.sandbox' : '.env';
  require('dotenv').config({ path: path.resolve(__dirname, '..', envFile) });

  const uri = process.env.MONGODB_URI || process.env.MONGOURI;
  if (!uri) {
    console.error(`No MONGODB_URI in ${envFile}`);
    process.exit(1);
  }

  await mongoose.connect(uri);
  try {
    const report = await reconcileVehicleOrganizations({ apply: args.includes('--apply') });
    printReport(report, mongoose.connection.db.databaseName);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Reconcile failed:', error);
    process.exit(1);
  });
}

module.exports = { reconcileVehicleOrganizations };
