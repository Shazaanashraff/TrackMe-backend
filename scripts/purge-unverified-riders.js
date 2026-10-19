// Sweeps unverified rider accounts left behind by the pre-atomic sign-up (the old
// POST /register created an Identity + User + RiderProfile before the email was
// verified). New sign-ups no longer create these; this clears the backlog.
//
// Only touches an Identity that is unverified, has no Google link, holds exactly one
// non-managed rider profile and no other role, and is older than --older-than-hours
// (default 24) so a sign-up in progress is never swept. Its rider row, household
// places, user profile and login are deleted together. Re-registering the same
// email does the same cleanup lazily for that one address, so running this is
// optional housekeeping.
//
// Usage:
//   node scripts/purge-unverified-riders.js                          (dry run — lists, no writes)
//   node scripts/purge-unverified-riders.js --apply                  (deletes)
//   node scripts/purge-unverified-riders.js --older-than-hours=72
//
// Sandbox: run with MONGODB_URI pointing at the sandbox database like the other scripts.

require('dotenv').config();
const mongoose = require('mongoose');
const { purgeStaleUnverifiedRiders } = require('../src/utils/pendingRegistration');

const APPLY = process.argv.includes('--apply');
const hoursArg = process.argv.find((arg) => arg.startsWith('--older-than-hours='));
const olderThanHours = hoursArg ? Number(hoursArg.split('=')[1]) : 24;

(async () => {
  if (!Number.isFinite(olderThanHours) || olderThanHours < 0) {
    console.error('--older-than-hours must be a non-negative number');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGODB_URI);
  const result = await purgeStaleUnverifiedRiders({
    olderThanMs: olderThanHours * 60 * 60 * 1000,
    dryRun: !APPLY
  });

  console.log(`${APPLY ? 'Purged' : 'Would purge'} ${result.count} unverified rider account(s) older than ${olderThanHours}h`);
  result.emails.forEach((email) => console.log(`  - ${email}`));
  if (!APPLY && result.count) console.log('Dry run — re-run with --apply to delete.');

  await mongoose.disconnect();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
