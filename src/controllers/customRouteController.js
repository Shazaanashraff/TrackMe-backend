// Driver side of custom routes: create the vehicle's Pickup / Drop route, report
// progress and upload recording rides. Mounted at /api/driver/custom-routes
// (protect + requireDriver). Manager side (review / confirm) lives in
// managerCustomRoutesController.js.
//
// A vehicle has up to two custom routes: `Vehicle.routeId` is the PICKUP journey and
// `Vehicle.dropRouteId` the DROP journey. Each records its own rides and stops.

const Vehicle = require('../models/Vehicle');
const Route = require('../models/Route');
const RouteRecordingRun = require('../models/RouteRecordingRun');
const { haversineKm } = require('../utils/geo');
const { writeAuditLog } = require('../utils/managerAudit');
const {
  sanitizeRunInput,
  checkRunQuality,
  retryPendingMatches,
  refreshRouteProgress,
  customRoutesAllowed,
  createVehicleLeg
} = require('../utils/customRoute');

const DIRECTIONS = Route.DIRECTIONS;

// The driver's vehicle and its custom routes. A driver is only ever allowed to touch
// the routes of the vehicle assigned to them.
async function findDriverLegs(driverId) {
  const vehicle = await Vehicle.findOne({ driverId, isDeleted: false });
  if (!vehicle) return { vehicle: null, pickup: null, drop: null };
  const ids = [vehicle.routeId, vehicle.dropRouteId].filter(Boolean);
  const routes = ids.length
    ? await Route.find({ routeId: { $in: ids }, origin: 'RECORDED', isDeleted: false })
    : [];
  const byId = new Map(routes.map((r) => [r.routeId, r]));
  return {
    vehicle,
    pickup: byId.get(vehicle.routeId) || null,
    drop: (vehicle.dropRouteId && byId.get(vehicle.dropRouteId)) || null
  };
}

// The route a ride goes to: the one the app names (it must be one of this vehicle's
// routes), else the pickup route - what apps built before the drop journey send.
function pickLeg(legs, routeId) {
  const wanted = String(routeId || '').trim().toUpperCase();
  if (!wanted) return legs.pickup || legs.drop;
  return [legs.pickup, legs.drop].find((r) => r && r.routeId === wanted) || null;
}

const routeSummary = (route) => ({
  routeId: route.routeId,
  direction: route.direction || 'PICKUP',
  pairedRouteId: route.pairedRouteId || '',
  status: route.status,
  requiredRuns: route.recording?.requiredRuns ?? 5,
  acceptedRuns: route.recording?.acceptedRuns ?? 0
});

const runSummary = (run) => ({
  id: String(run._id),
  clientRunId: run.clientRunId,
  runNumber: run.runNumber,
  status: run.status,
  rejectReason: run.rejectReason || '',
  distanceM: Math.round(run.distanceM || 0),
  startedAt: run.startedAt
});

// Progress of one route plus its counted rides. A ride saved while the matcher was
// down is re-tried whenever the app asks.
async function legProgress(route) {
  let fresh = route;
  if (route.status === 'RECORDING') {
    const retried = await retryPendingMatches(route.routeId);
    if (retried > 0) fresh = (await refreshRouteProgress(route.routeId)) || route;
  }
  const runs = await RouteRecordingRun.find({
    routeId: fresh.routeId,
    status: { $in: ['ACCEPTED', 'PENDING_MATCH'] }
  }).select('-points -stops -matched').sort({ createdAt: 1 });
  return { ...routeSummary(fresh), runs: runs.map(runSummary) };
}

// @desc    Progress of this driver's custom routes ("Pickup 2 of 3 · Drop 1 of 3")
// @route   GET /api/driver/custom-routes/current
// `data` is null for a driver whose vehicle has no custom route and cannot create one.
// The top-level fields describe the pickup route (else the drop route), as they did
// before the drop journey existed; `legs` holds both, `canCreate` which ones the driver
// may still add.
exports.getCurrent = async (req, res, next) => {
  try {
    const legs = await findDriverLegs(req.user._id);
    const allowed = await customRoutesAllowed(legs.vehicle);
    if (!legs.pickup && !legs.drop && !allowed) return res.status(200).json({ success: true, data: null });

    const pickup = legs.pickup ? await legProgress(legs.pickup) : null;
    const drop = legs.drop ? await legProgress(legs.drop) : null;
    const primary = pickup || drop;

    return res.status(200).json({
      success: true,
      data: {
        ...(primary || { routeId: null, status: null, runs: [] }),
        legs: { pickup, drop },
        canCreate: {
          pickup: allowed && !legs.vehicle.routeId,
          drop: allowed && !legs.vehicle.dropRouteId
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create this vehicle's Pickup or Drop route (the driver chooses once)
// @route   POST /api/driver/custom-routes   body: { direction: 'PICKUP' | 'DROP' }
// 201 created · 200 when a parallel request already created it · 403 NOT_ALLOWED when the
// vehicle is not set up for custom routes · 409 ROUTE_EXISTS when that journey has a route.
exports.createLeg = async (req, res, next) => {
  try {
    const direction = String(req.body?.direction || '').trim().toUpperCase();
    if (!DIRECTIONS.includes(direction)) {
      return res.status(400).json({ success: false, message: 'direction must be PICKUP or DROP' });
    }

    const vehicle = await Vehicle.findOne({ driverId: req.user._id, isDeleted: false });
    if (!vehicle) {
      return res.status(404).json({ success: false, message: 'You have no vehicle assigned' });
    }

    const result = await createVehicleLeg(vehicle, direction);
    if (result.error === 'NOT_ALLOWED') {
      return res.status(403).json({
        success: false,
        code: 'NOT_ALLOWED',
        message: 'Your manager has not set this vehicle up for custom routes'
      });
    }
    if (result.error === 'ROUTE_EXISTS') {
      return res.status(409).json({
        success: false,
        code: 'ROUTE_EXISTS',
        message: direction === 'PICKUP'
          ? 'This vehicle already has a pickup route'
          : 'This vehicle already has a drop route'
      });
    }

    if (result.created) {
      await writeAuditLog({
        managerId: result.route.managerId,
        actorId: req.user._id,
        actorRole: 'driver',
        action: 'CUSTOM_ROUTE_CREATED_BY_DRIVER',
        entityType: 'ROUTE',
        entityId: result.route.routeId,
        metadata: { direction, vehicleId: vehicle.vehicleId, pairedRouteId: result.route.pairedRouteId || '' }
      });
    }

    return res.status(result.created ? 201 : 200).json({
      success: true,
      data: { ...routeSummary(result.route), runs: [] }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Upload one recording ride
// @route   POST /api/driver/custom-routes/runs   body: { routeId?, clientRunId, points, stops, ... }
// `routeId` picks the journey (one of the vehicle's routes; omitted = the pickup route).
// Idempotent on `clientRunId`: re-sending the same ride returns the same answer.
// A ride that runs the way the vehicle's other journey does is REJECTED with
// rejectReason WRONG_DIRECTION plus `suggestedRouteId`, so the app can offer to send it there.
exports.submitRun = async (req, res, next) => {
  try {
    const clientRunId = String(req.body?.clientRunId || '').trim();
    if (!clientRunId || clientRunId.length > 100) {
      return res.status(400).json({ success: false, message: 'clientRunId is required' });
    }

    const legs = await findDriverLegs(req.user._id);
    const { vehicle } = legs;
    const route = pickLeg(legs, req.body?.routeId);
    if (!route) {
      return res.status(404).json({ success: false, message: 'Your vehicle is not on that custom route' });
    }
    if (route.status !== 'RECORDING') {
      return res.status(409).json({
        success: false,
        code: 'NOT_RECORDING',
        message: 'This route is not collecting rides right now'
      });
    }
    const other = route === legs.pickup ? legs.drop : legs.pickup;

    const existing = await RouteRecordingRun.findOne({ routeId: route.routeId, clientRunId });
    if (existing) {
      return res.status(200).json({ success: true, data: { run: runSummary(existing), route: routeSummary(route) } });
    }

    const { points, stops } = sanitizeRunInput(req.body);
    const startedAt = req.body.startedAt ? new Date(req.body.startedAt) : null;
    const endedAt = req.body.endedAt ? new Date(req.body.endedAt) : null;
    const validDates = startedAt && endedAt && !Number.isNaN(startedAt) && !Number.isNaN(endedAt);
    const durationSec = validDates ? Math.max(0, Math.round((endedAt - startedAt) / 1000)) : 0;

    let distanceM = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      distanceM += haversineKm(points[i].lat, points[i].lng, points[i + 1].lat, points[i + 1].lng) * 1000;
    }

    const base = {
      routeId: route.routeId,
      direction: route.direction || 'PICKUP',
      vehicleId: vehicle._id,
      driverId: req.user._id,
      managerId: route.managerId || null,
      clientRunId,
      startedAt: validDates ? startedAt : null,
      endedAt: validDates ? endedAt : null,
      durationSec,
      distanceM
    };

    const rejectReason = points.length === 0
      ? 'TOO_FEW_POINTS'
      : await checkRunQuality(route.routeId, points, { pairedRouteId: route.pairedRouteId || '' });

    let run;
    try {
      run = await RouteRecordingRun.create(
        rejectReason
          // A rejected ride keeps no track: it will never be used.
          ? { ...base, status: 'REJECTED', rejectReason, points: [], stops: [] }
          : { ...base, status: 'PENDING_MATCH', points, stops }
      );
    } catch (error) {
      if (error?.code === 11000) {
        const duplicate = await RouteRecordingRun.findOne({ routeId: route.routeId, clientRunId });
        return res.status(200).json({ success: true, data: { run: runSummary(duplicate), route: routeSummary(route) } });
      }
      throw error;
    }

    let freshRoute = route;
    if (run.status === 'PENDING_MATCH') {
      // One pass matches everything waiting - rides left over from an earlier outage
      // first, then this one - so numbering stays in ride order and the matcher is
      // called once per ride.
      await retryPendingMatches(route.routeId);
      run = (await RouteRecordingRun.findById(run._id)) || run;
      freshRoute = (await refreshRouteProgress(route.routeId)) || route;
    }

    const data = { run: runSummary(run), route: routeSummary(freshRoute) };
    // Where this ride belongs instead. The same points can be sent there with a new clientRunId.
    if (run.rejectReason === 'WRONG_DIRECTION') {
      data.suggestedRouteId = other ? other.routeId : null;
      data.suggestedDirection = (route.direction || 'PICKUP') === 'PICKUP' ? 'DROP' : 'PICKUP';
    }
    return res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

// @desc    Discard one of this driver's rides so it does not count
// @route   DELETE /api/driver/custom-routes/runs/:runId
exports.discardRun = async (req, res, next) => {
  try {
    const legs = await findDriverLegs(req.user._id);
    const routes = [legs.pickup, legs.drop].filter(Boolean);
    if (routes.length === 0) {
      return res.status(404).json({ success: false, message: 'Your vehicle is not on a custom route' });
    }

    const run = await RouteRecordingRun.findOne({
      _id: req.params.runId,
      routeId: { $in: routes.map((r) => r.routeId) },
      driverId: req.user._id
    });
    if (!run || run.status === 'DISCARDED') {
      return res.status(404).json({ success: false, message: 'Ride not found' });
    }
    const route = routes.find((r) => r.routeId === run.routeId);
    if (route.status !== 'RECORDING') {
      return res.status(409).json({ success: false, code: 'NOT_RECORDING', message: 'This route is not collecting rides right now' });
    }

    run.status = 'DISCARDED';
    await run.save();

    // Close the gap so the remaining rides are numbered 1..n again.
    const remaining = await RouteRecordingRun.find({ routeId: route.routeId, status: 'ACCEPTED' }).sort({ runNumber: 1 });
    for (let i = 0; i < remaining.length; i += 1) {
      if (remaining[i].runNumber !== i + 1) {
        remaining[i].runNumber = i + 1;
        // eslint-disable-next-line no-await-in-loop
        await remaining[i].save();
      }
    }
    const fresh = (await refreshRouteProgress(route.routeId)) || route;

    return res.status(200).json({ success: true, data: { route: routeSummary(fresh) } });
  } catch (error) {
    next(error);
  }
};
