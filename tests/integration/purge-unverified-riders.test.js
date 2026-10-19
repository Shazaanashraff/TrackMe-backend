// The sweep behind scripts/purge-unverified-riders.js: clears unverified rider
// accounts left by the pre-atomic sign-up, and nothing else.

const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const Identity = require('../../src/models/Identity');
const User = require('../../src/models/User');
const RiderProfile = require('../../src/models/RiderProfile');
const { createIdentityWithProfile } = require('../../src/utils/identityRegistry');
const { ensureLegacyRider } = require('../../src/utils/riders');
const { purgeStaleUnverifiedRiders } = require('../../src/utils/pendingRegistration');
const { uniqueEmail, createRider, createDriver } = require('./factories');

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

const DAY = 24 * 60 * 60 * 1000;

const makeUnverified = async ({ ageMs = 2 * DAY, googleId } = {}) => {
  const email = uniqueEmail('unv');
  const created = await createIdentityWithProfile({
    email, password: 'P@ssw0rd!', googleId, isEmailVerified: false, role: 'user', fields: { name: 'Unverified' }
  });
  await ensureLegacyRider(created.doc);
  await Identity.collection.updateOne({ _id: created.identity._id }, { $set: { createdAt: new Date(Date.now() - ageMs) } });
  return { email, ...created };
};

describe('purgeStaleUnverifiedRiders', () => {
  test('a dry run reports the stale unverified rider and deletes nothing', async () => {
    const stale = await makeUnverified();
    const result = await purgeStaleUnverifiedRiders({ dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.emails).toContain(stale.email);
    expect(await Identity.findOne({ email: stale.email })).not.toBeNull();
    expect(await User.findOne({ email: stale.email })).not.toBeNull();
  });

  test('applied, it removes the login, profile and rider row together', async () => {
    const stale = await makeUnverified();
    const result = await purgeStaleUnverifiedRiders({ dryRun: false });

    expect(result.emails).toContain(stale.email);
    expect(await Identity.findOne({ email: stale.email })).toBeNull();
    expect(await User.findOne({ email: stale.email })).toBeNull();
    expect(await RiderProfile.countDocuments({ accountId: stale.doc._id })).toBe(0);
  });

  test('leaves a recent sign-up, a verified rider, a Google rider and a driver login alone', async () => {
    const recent = await makeUnverified({ ageMs: 60 * 1000 });
    const google = await makeUnverified({ googleId: `g-${Date.now()}` });
    const verified = await createRider({ name: 'Verified' });
    const driver = await createDriver({ name: 'A Driver' });

    const result = await purgeStaleUnverifiedRiders({ dryRun: false });

    expect(result.emails).not.toContain(recent.email);
    expect(result.emails).not.toContain(google.email);
    expect(await Identity.findOne({ email: recent.email })).not.toBeNull();
    expect(await Identity.findOne({ email: google.email })).not.toBeNull();
    expect(await User.findById(verified.id)).not.toBeNull();
    expect(await Identity.findOne({ email: driver.email })).not.toBeNull();
  });

  test('leaves an unverified login that also holds a driver role alone', async () => {
    const shared = await makeUnverified();
    const Driver = require('../../src/models/Driver');
    await Driver.collection.insertOne({
      name: 'Dual', email: shared.email, identityId: shared.identity._id, driverCode: `DRV-${Date.now() % 100000}`
    });

    const result = await purgeStaleUnverifiedRiders({ dryRun: false });
    expect(result.emails).not.toContain(shared.email);
    expect(await Identity.findOne({ email: shared.email })).not.toBeNull();
  });
});
