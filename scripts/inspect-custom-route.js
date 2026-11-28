/**
 * Check that a custom route's recorded journeys were saved properly.
 *
 * For each recording ride prints: points saved, time between fixes (median / worst gap),
 * GPS jumps, accuracy, stops and how far each is from the driven line, and the map-matched
 * road line. Then the route's final stored line. Flags anything suspect.
 *
 * Run:  node scripts/inspect-custom-route.js <ROUTE-ID>
 *       node scripts/inspect-custom-route.js --list        (recorded routes, newest first)
 *       add --json for machine-readable output
 */
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const Route = require('../src/models/Route');
const RouteRecordingRun = require('../src/models/RouteRecordingRun');
const { analyzeCustomRoute } = require('../src/utils/journeyIntegrity');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const positional = args.filter((a) => !a.startsWith('--'));

const mark = (level) => (level === 'warn' ? '!!' : ' i');

function print(report) {
  const { route, runs, summary } = report;
  console.log(`\nRoute ${route.routeId}  status=${route.status}  rides accepted ${route.recording.acceptedRuns}/${route.recording.requiredRuns}`);
  console.log(`Final line: ${route.line.points} points, ${route.line.lengthM} m${route.line.returnPoints ? `, return line ${route.line.returnPoints} points` : ''}`);
  console.log(`Stops (${route.stops.length}): ${route.stops.map((s) => s.name || '(unnamed)').join(' -> ') || 'none yet'}`);
  for (const f of route.flags) console.log(`  [${mark(f.level)}] ${f.message}`);

  for (const r of runs) {
    console.log(`\n--- Ride #${r.runNumber ?? '?'}  ${r.status}${r.rejectReason ? ` (${r.rejectReason})` : ''}  ${r.startedAt ? new Date(r.startedAt).toISOString() : ''}`);
    console.log(`  points saved ${r.points.saved}   span ${r.timing.spanSec ?? '?'}s   median gap ${r.timing.medianIntervalSec ?? '?'}s   worst gap ${r.timing.maxGapSec}s`);
    console.log(`  distance ${r.distance.recomputedM} m (stored ${r.distance.storedM} m)   top speed ${r.distance.maxSpeedKmh} km/h   accuracy median ${r.accuracy.medianM ?? '?'} m, worst ${r.accuracy.worstM ?? '?'} m`);
    console.log(`  matched line ${r.matched.points} points, ${r.matched.lengthM} m   confidence ${r.matched.confidence ?? '-'}   provider ${r.matched.provider || '-'}`);
    if (r.points.first) console.log(`  start ${r.points.first.lat.toFixed(5)}, ${r.points.first.lng.toFixed(5)}   end ${r.points.last.lat.toFixed(5)}, ${r.points.last.lng.toFixed(5)}`);
    for (const s of r.stops) console.log(`  stop "${s.name || '(unnamed)'}" ${s.offTrackM ?? '?'} m from the driven line`);
    for (const f of r.flags) console.log(`  [${mark(f.level)}] ${f.message}`);
  }
  console.log(`\n${summary.runs} ride(s), ${summary.totalPointsSaved} points saved in total, ${summary.runWarnings + summary.routeWarnings} warning(s) -> ${summary.looksHealthy ? 'looks healthy' : 'LOOK AT THE FLAGS ABOVE'}\n`);
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/trackme');
  try {
    if (args.includes('--list') || positional.length === 0) {
      const routes = await Route.find({ origin: 'RECORDED', isDeleted: false })
        .sort({ createdAt: -1 }).limit(30).select('routeId status recording').lean();
      console.log('\nRecorded routes (newest first):');
      for (const r of routes) console.log(`  ${r.routeId}  ${r.status}  ${r.recording?.acceptedRuns ?? 0}/${r.recording?.requiredRuns ?? 0} rides`);
      console.log('\nUsage: node scripts/inspect-custom-route.js <ROUTE-ID>\n');
      return;
    }
    const routeId = positional[0].trim().toUpperCase();
    const route = await Route.findOne({ routeId, origin: 'RECORDED', isDeleted: false }).lean();
    if (!route) throw new Error(`No recorded route ${routeId}`);
    const runs = await RouteRecordingRun.find({ routeId }).lean();
    const report = analyzeCustomRoute(route, runs);
    if (asJson) console.log(JSON.stringify(report, null, 2)); else print(report);
  } finally {
    await mongoose.connection.close();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
