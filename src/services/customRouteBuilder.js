// The super-admin's "create route" step for a custom route.
//
// A route whose rides are all in waits as PENDING_APPROVAL. When a super-admin starts it
// (startBuild), the route becomes PROCESSING and, in the background (runBuild), every
// ride is fitted to the road network, the rides are merged into one line with its stops,
// and the route goes to the manager as PENDING_REVIEW. Anything that stops it short puts
// the route back to PENDING_APPROVAL with the reason in recording.buildError so it can be
// started again; a ride that is not on any road is dropped and, if that leaves too few
// rides, the route goes back to RECORDING for the driver to record more.
//
// Fitting rides to roads can take a while, so it never runs inside the request: the
// endpoint answers at once (202) and the page polls the route's status. It survives a
// restart too: a build interrupted by one is put back by recoverInterruptedBuilds().

const Route = require('../models/Route');
const RouteRecordingRun = require('../models/RouteRecordingRun');
const { MatchUnavailable } = require('../utils/mapMatch');
const {
  COUNTED_RUN_STATUSES,
  matchRun,
  buildRouteFromRuns
} = require('../utils/customRoute');

const jobs = new Set(); // promises of builds running in this process

const noError = { code: '', message: '', at: null };

/**
 * Claim a route for building: PENDING_APPROVAL -> PROCESSING. Only one caller wins.
 * Returns the updated route, or null when the route is not waiting for approval.
 */
async function startBuild(routeId, superAdminId) {
  return Route.findOneAndUpdate(
    { routeId, origin: 'RECORDED', isDeleted: false, status: 'PENDING_APPROVAL' },
    {
      $set: {
        status: 'PROCESSING',
        'recording.processingStartedAt': new Date(),
        'recording.processingStartedBy': superAdminId || null,
        'recording.processingFinishedAt': null,
        'recording.buildError': noError
      }
    },
    { new: true }
  );
}

async function failBuild(routeId, code, message) {
  await Route.updateOne(
    { routeId, status: 'PROCESSING' },
    {
      $set: {
        status: 'PENDING_APPROVAL',
        'recording.processingFinishedAt': new Date(),
        'recording.buildError': { code, message, at: new Date() }
      }
    }
  );
}

/** Do the work for a route that is PROCESSING. Never throws; the outcome is on the route. */
async function runBuild(routeId) {
  try {
    const runs = await RouteRecordingRun.find({ routeId, status: { $in: COUNTED_RUN_STATUSES } }).sort({ runNumber: 1 });

    // Rides matched by an earlier attempt keep their line; only the rest are matched now.
    for (const run of runs) {
      if (run.status === 'ACCEPTED' && run.matched?.polyline) continue;
      // eslint-disable-next-line no-await-in-loop
      await matchRun(run);
    }

    const route = await Route.findOne({ routeId, status: 'PROCESSING' });
    if (!route) return; // taken over (e.g. the manager's route was deleted)

    const matched = await RouteRecordingRun.find({ routeId, status: 'ACCEPTED' }).sort({ runNumber: 1 });
    const needed = route.recording?.requiredRuns ?? 5;

    if (matched.length < needed) {
      // Some rides were not on any road. Close the numbering gap and ask for more rides.
      for (let i = 0; i < matched.length; i += 1) {
        if (matched[i].runNumber !== i + 1) {
          matched[i].runNumber = i + 1;
          // eslint-disable-next-line no-await-in-loop
          await matched[i].save();
        }
      }
      const missing = needed - matched.length;
      const removed = runs.length - matched.length;
      await Route.updateOne(
        { routeId, status: 'PROCESSING' },
        {
          $set: {
            status: 'RECORDING',
            'recording.acceptedRuns': matched.length,
            'recording.processingFinishedAt': new Date(),
            'recording.buildError': {
              code: 'TOO_FEW_MATCHED',
              message: `${removed} ${removed === 1 ? 'ride was' : 'rides were'} not on any road and ${removed === 1 ? 'was' : 'were'} removed. The driver needs to record ${missing} more ${missing === 1 ? 'ride' : 'rides'}.`,
              at: new Date()
            }
          }
        }
      );
      return;
    }

    await buildRouteFromRuns(route);
    await Route.updateOne(
      { routeId, status: 'PROCESSING' },
      {
        $set: {
          status: 'PENDING_REVIEW',
          'recording.acceptedRuns': matched.length,
          'recording.processingFinishedAt': new Date(),
          'recording.buildError': noError
        }
      }
    );
  } catch (error) {
    const unavailable = error instanceof MatchUnavailable;
    console.error(`Custom route build ${routeId} failed:`, error?.message || error);
    await failBuild(
      routeId,
      unavailable ? 'MATCHER_UNAVAILABLE' : 'FAILED',
      unavailable
        ? 'The road matcher is not available right now. Try again in a few minutes.'
        : 'The route could not be created. Try again, and if it keeps failing, check the server log.'
    ).catch((e) => console.error('Could not record build failure:', e?.message || e));
  }
}

/** Run a build in the background (not awaited by the request that started it). */
function launch(routeId) {
  const job = new Promise((resolve) => setImmediate(resolve))
    .then(() => runBuild(routeId))
    .finally(() => jobs.delete(job));
  jobs.add(job);
  return job;
}

/** Resolves when every build running in this process has finished (used by tests). */
function whenIdle() {
  return Promise.all([...jobs]);
}

/**
 * Builds that were running when the server stopped are not running any more. Put them back
 * so a super-admin can start them again. Safe at boot: this deployment is one process.
 */
async function recoverInterruptedBuilds() {
  const result = await Route.updateMany(
    { origin: 'RECORDED', status: 'PROCESSING' },
    {
      $set: {
        status: 'PENDING_APPROVAL',
        'recording.processingFinishedAt': new Date(),
        'recording.buildError': {
          code: 'INTERRUPTED',
          message: 'The server restarted while this route was being created. Start it again.',
          at: new Date()
        }
      }
    }
  );
  return result.modifiedCount || 0;
}

module.exports = { startBuild, runBuild, launch, whenIdle, recoverInterruptedBuilds };
