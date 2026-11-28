// Creates the two Google Play review accounts (one passenger, one driver) in whatever
// database MONGODB_URI points at. NOT a sandbox script — it is meant for the real database,
// so it is deliberately cautious:
//   * it prints the target database name and does nothing until you pass --yes
//   * it is idempotent: re-running leaves existing accounts alone (use --reset-passwords to rotate)
//   * the generated passwords are written to a git-ignored file, never printed to the console
//
//   node scripts/seed-play-reviewers.js            # dry run: shows the target DB, changes nothing
//   node scripts/seed-play-reviewers.js --yes      # create the accounts
//   node scripts/seed-play-reviewers.js --yes --reset-passwords
//
// Goes through the same code paths as the API: createIdentityWithProfile + ensureLegacyRider for
// the passenger (what POST /api/auth/register does, minus the e-mail OTP), and Driver.create +
// ensureDriverEnrollmentKey for the driver (what the manager's "create driver" endpoint does,
// minus the manager). See docs/modules/AUTH.md and docs/modules/DRIVER.md.

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Driver = require('../src/models/Driver');
const { findIdentityByEmail } = require('../src/utils/identityRegistry');
const { createIdentityWithProfile } = require('../src/utils/identityRegistry');
const { ensureLegacyRider } = require('../src/utils/riders');
const { generateUniqueDriverCode } = require('../src/utils/driverCode');
const { ensureDriverEnrollmentKey } = require('../src/utils/enrollmentKey');
const { encryptPassword } = require('../src/utils/recoverablePassword');

const ARGS = new Set(process.argv.slice(2));
const APPLY = ARGS.has('--yes');
const RESET = ARGS.has('--reset-passwords');

const RIDER_EMAIL = 'play.reviewer@pingo.example';
const RIDER_NAME = 'Play Reviewer';
const DRIVER_NAME = 'Play Reviewer Driver';
const OUT_FILE = path.resolve(__dirname, '..', '.play-reviewer-credentials.txt');

// 16 chars, mixed classes, no look-alikes — satisfies the >=8 rule and survives being typed on a phone.
const makePassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const body = Array.from({ length: 13 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  return `${body}#7a`;
};

async function seedRider() {
  const existing = await findIdentityByEmail(RIDER_EMAIL, { select: '+password' });
  if (existing && !RESET) return { email: RIDER_EMAIL, password: null, note: 'already existed — password unchanged' };

  const password = makePassword();
  if (existing) {
    existing.password = password; // pre-save hook hashes it
    existing.isEmailVerified = true;
    await existing.save();
    return { email: RIDER_EMAIL, password, note: 'password rotated' };
  }

  const { doc } = await createIdentityWithProfile({
    email: RIDER_EMAIL,
    password,
    isEmailVerified: true,
    role: 'user',
    fields: { name: RIDER_NAME, isActive: true, isEmailVerified: true }
  });
  await ensureLegacyRider(doc, {});
  return { email: RIDER_EMAIL, password, note: 'created' };
}

async function seedDriver() {
  const existing = await Driver.findOne({ name: DRIVER_NAME }).select('+password');
  if (existing) {
    const key = await ensureDriverEnrollmentKey(existing._id);
    if (!RESET) {
      return { driverCode: existing.driverCode, password: null, enrollmentKey: key?.key || key?.code || key, note: 'already existed — password unchanged' };
    }
    const password = makePassword();
    existing.password = password;
    existing.passwordRecoverable = encryptPassword(password);
    await existing.save();
    return { driverCode: existing.driverCode, password, enrollmentKey: key?.key || key?.code || key, note: 'password rotated' };
  }

  const password = makePassword();
  const driver = await Driver.create({
    name: DRIVER_NAME,
    driverCode: await generateUniqueDriverCode(Driver),
    password,
    passwordRecoverable: encryptPassword(password),
    phoneNumber: '',
    isActive: true,
    isEmailVerified: true,
    isPrivate: false
  });
  const key = await ensureDriverEnrollmentKey(driver._id);
  return { driverCode: driver.driverCode, password, enrollmentKey: key?.key || key?.code || key, note: 'created' };
}

(async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 20000 });
  const dbName = mongoose.connection.name;
  console.log(`Target database: "${dbName}"`);

  if (!APPLY) {
    console.log('Dry run — nothing written. Re-run with --yes to create the Play review accounts there.');
    await mongoose.disconnect();
    return;
  }

  const rider = await seedRider();
  const driver = await seedDriver();

  const lines = [
    `Pingo — Google Play review accounts (database: ${dbName}, generated ${new Date().toISOString()})`,
    '',
    'PASSENGER APP (com.pingo.userapp)',
    `  Email:    ${rider.email}`,
    `  Password: ${rider.password || '(unchanged — rerun with --reset-passwords to rotate)'}`,
    `  [${rider.note}]`,
    '',
    'DRIVER APP (com.pingo.driverapp)',
    `  Driver ID: ${driver.driverCode}`,
    `  Password:  ${driver.password || '(unchanged — rerun with --reset-passwords to rotate)'}`,
    `  Enrollment key (passenger enters it under "My shuttle"): ${driver.enrollmentKey}`,
    `  [${driver.note}]`,
    ''
  ];
  fs.writeFileSync(OUT_FILE, lines.join('\n'), { mode: 0o600 });
  console.log(`Done. Rider: ${rider.note}. Driver: ${driver.note}.`);
  console.log(`Credentials written to ${OUT_FILE} (git-ignored; delete after pasting into Play Console).`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error('Seed failed:', err.message);
  try { await mongoose.disconnect(); } catch (_) { /* ignore */ }
  process.exit(1);
});
