/**
 * Print how many requests this server sent to paid Google APIs, per service and per day,
 * with an estimated cost and how many requests our own caches answered instead.
 *
 * Reads the GoogleApiUsage counters from the database in MONGODB_URI (point it at the
 * database your server writes to). Counters are written every 30 s and on shutdown.
 *
 * Run:  node scripts/google-usage-report.js [days=7]
 */
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const { summary, SERVICES } = require('../src/utils/googleApiUsage');

const pad = (v, n) => String(v).padEnd(n);
const num = (v, n) => String(v).padStart(n);

async function main() {
  const days = Number(process.argv[2]) || 7;
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/trackme');
  const r = await summary(days);
  await mongoose.connection.close();

  console.log(`\nGoogle API usage - last ${r.days} UTC day(s), since ${r.since}\n`);
  if (!r.byService.length) {
    console.log('No calls recorded in this window (or this database is not the one your server writes to).\n');
    return;
  }
  console.log(`${pad('service', 22)}${num('calls', 8)}${num('errors', 8)}${num('cache', 8)}${num('hit%', 7)}${num('avg ms', 8)}${num('est $', 9)}`);
  for (const s of r.byService) {
    console.log(`${pad(s.service, 22)}${num(s.calls, 8)}${num(s.errors, 8)}${num(s.cacheHits, 8)}${num(Math.round(s.cacheHitRate * 100), 7)}${num(s.avgMs, 8)}${num(s.estUsd.toFixed(2), 9)}`);
  }
  console.log(`${pad('TOTAL', 22)}${num(r.totals.calls, 8)}${num(r.totals.errors, 8)}${num(r.totals.cacheHits, 8)}${num('', 7)}${num('', 8)}${num(r.totals.estUsd.toFixed(2), 9)}`);

  console.log('\nPer day (calls | est $):');
  for (const d of r.byDay) {
    const parts = Object.entries(d.services).map(([k, v]) => `${k}=${v}`).join('  ');
    console.log(`  ${d.day}  ${num(d.calls, 6)} | ${num(d.estUsd.toFixed(2), 7)}   ${parts}`);
  }

  const hours = Object.entries(r.callsByUtcHour).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (hours.length) console.log(`\nBusiest UTC hours: ${hours.map(([h, n]) => `${h.padStart(2, '0')}:00 (${n})`).join(', ')}`);
  console.log('\nest $ is list price before free monthly caps - real bill: Cloud Console > Billing > Reports.');
  console.log(`Known services: ${Object.keys(SERVICES).join(', ')}\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
