// Super-admin side of custom routes. When a driver has recorded all the rides for a
// route, the manager's route is sent here for approval; the super-admin starts "create
// route", the rides are fitted to roads in the background, and the finished route goes
// back to the manager to confirm. Mounted under /api/super-admin (protect +
// requireSuperAdmin, applied by the router).

const Route = require('../models/Route');
const Vehicle = require('../models/Vehicle');
const Driver = require('../models/Driver');
const Manager = require('../models/Manager');
const RouteRecordingRun = require('../models/RouteRecordingRun');
const { writeAuditLog } = require('../utils/managerAudit');
const { encodePolyline, downsample } = require('../utils/roadSnap');
const { COUNTED_RUN_STATUSES } = require('../utils/customRoute');
const builder = require('../services/customRouteBuilder');

const STATUSES = ['RECORDING', 'PENDING_APPROVAL', 'PROCESSING', 'PENDING_REVIEW', 'ACTIVE'];
// The queue a super-admin works from unless they ask for something else.
const DEFAULT_STATUSES = ['PENDING_APPROVAL', 'PROCESSING'];
const RAW_LINE_MAX_POINTS = 400;

const base = (routeId) => ({ routeId, origin: 'RECORDED', isDeleted: false });

const listItem = (route, extra = {}) => ({
  routeId: route.routeId,
  routeName: route.routeName,
  status: route.status,
  requiredRuns: route.recording?.requiredRuns ?? 5,
  acceptedRuns: route.recording?.acceptedRuns ?? 0,
  submittedAt: route.recording?.submittedAt || null,
  processingStartedAt: route.recording?.processingStartedAt || null,
  processingFinishedAt: route.recording?.processingFinishedAt || null,
  buildError: route.recording?.buildError?.code
    ? { code: route.recording.buildError.code, message: route.recording.buildError.message, at: route.recording.buildError.at }
    : null,
  confidence: route.recording?.confidence ?? null,
  warning: route.recording?.warning || '',
  distance: route.distance,
  stopsCount: route.stopsCount,
  createdAt: route.createdAt,
  ...extra
});

// Manager, vehicle and driver names for a set of routes, in as few queries as possible.
async function people(routes) {
  const routeIds = routes.map((r) => r.routeId);
  const managerIds = [...new Set(routes.map((r) => String(r.managerId || '')).filter(Boolean))];
  const [managers, vehicles] = await Promise.all([
    Manager.find({ _id: { $in: managerIds } }).select('name email').lean(),
    Vehicle.find({ routeId: { $in: routeIds }, isDeleted: false }).select('vehicleId vehicleName numberPlate routeId driverId').lean()
  ]);
  const drivers = await Driver.find({ _id: { $in: vehicles.map((v) => v.driverId).filter(Boolean) } }).select('name').lean();
  const managerById = new Map(managers.map((m) => [String(m._id), m]));
  const driverById = new Map(drivers.map((d) => [String(d._id), d]));
  const vehicleByRoute = new Map(vehicles.map((v) => [v.routeId, v]));
  return (route) => {
    const manager = managerById.get(String(route.managerId || ''));
    const vehicle = vehicleByRoute.get(route.routeId);
    const driver = vehicle ? driverById.get(String(vehicle.driverId || '')) : null;
    return {
      manager: manager ? { name: manager.name, email: manager.email } : null,
      vehicle: vehicle ? { vehicleId: vehicle.vehicleId, vehicleName: vehicle.vehicleName, numberPlate: vehicle.numberPlate } : null,
      driver: driver ? { name: driver.name } : null
    };
  };
}

// Ride count, GPS points and distance per route, for the queue table.
async function rideTotals(routeIds) {
  const rows = await RouteRecordingRun.aggregate([
    { $match: { routeId: { $in: routeIds }, status: { $in: COUNTED_RUN_STATUSES } } },
    { $group: { _id: '$routeId', rides: { $sum: 1 }, points: { $sum: { $size: '$points' } }, distanceM: { $sum: '$distanceM' } } }
  ]);
  return new Map(rows.map((r) => [r._id, r]));
}

// @desc    Custom routes for the super-admin: the approval queue by default
// @route   GET /api/super-admin/custom-routes?status=PENDING_APPROVAL,PROCESSING
exports.listCustomRoutes = async (req, res, next) => {
  try {
    const wanted = req.query.status
      ? String(req.query.status).toUpperCase().split(',').map((s) => s.trim()).filter(Boolean)
      : DEFAULT_STATUSES;
    if (wanted.some((s) => !STATUSES.includes(s))) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const routes = await Route.find({ origin: 'RECORDED', isDeleted: false, status: { $in: wanted } })
      .select('-pathPolyline -pathPolylineReturn -stops -recording.candidate')
      .sort({ 'recording.submittedAt': 1, createdAt: 1 })
      .lean();
    const [whois, totals] = await Promise.all([people(routes), rideTotals(routes.map((r) => r.routeId))]);

    const data = routes.map((route) => {
      const t = totals.get(route.routeId);
      return listItem(route, {
        ...whois(route),
        rides: t ? { count: t.rides, points: t.points, distanceM: Math.round(t.distanceM) } : { count: 0, points: 0, distanceM: 0 }
      });
    });
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    next(error);
  }
};

// @desc    How many custom routes are waiting for / in the middle of creation (nav badge)
// @route   GET /api/super-admin/custom-routes/count
exports.countCustomRoutes = async (req, res, next) => {
  try {
    const [pendingApproval, processing] = await Promise.all([
      Route.countDocuments({ origin: 'RECORDED', isDeleted: false, status: 'PENDING_APPROVAL' }),
      Route.countDocuments({ origin: 'RECORDED', isDeleted: false, status: 'PROCESSING' })
    ]);
    return res.status(200).json({ success: true, data: { pendingApproval, processing } });
  } catch (error) {
    next(error);
  }
};

// @desc    One custom route with every recorded ride (raw GPS and, once made, its road line)
// @route   GET /api/super-admin/custom-routes/:routeId
exports.getCustomRoute = async (req, res, next) => {
  try {
    const route = await Route.findOne(base(req.params.routeId)).lean();
    if (!route) return res.status(404).json({ success: false, message: 'Custom route not found' });

    const runs = await RouteRecordingRun.find({ routeId: route.routeId, status: { $in: [...COUNTED_RUN_STATUSES, 'REJECTED'] } })
      .sort({ runNumber: 1, createdAt: 1 })
      .lean();
    const whois = await people([route]);

    const candidate = route.recording?.candidate;
    const hasCandidate = Boolean(candidate && candidate.pathPolyline);
    const shown = hasCandidate ? candidate : route;

    return res.status(200).json({
      success: true,
      data: {
        ...listItem(route, whois(route)),
        pathPolyline: shown.pathPolyline || '',
        stops: (shown.stops || []).map((s) => ({ stopName: s.stopName, order: s.order, lat: s.lat, lng: s.lng })),
        runs: runs.map((run) => ({
          runNumber: run.runNumber,
          status: run.status,
          rejectReason: run.rejectReason || '',
          distanceM: Math.round(run.distanceM || 0),
          durationSec: run.durationSec,
          startedAt: run.startedAt,
          pointCount: run.points?.length || 0,
          stopCount: run.stops?.length || 0,
          // The driver's raw track, thinned so the page stays light.
          rawPolyline: run.points?.length ? encodePolyline(thin(run.points)) : '',
          matchedPolyline: run.matched?.polyline || ''
        }))
      }
    });
  } catch (error) {
    next(error);
  }
};

// Keep at most RAW_LINE_MAX_POINTS of a ride's points, evenly spread.
function thin(points) {
  const all = points.map((p) => ({ lat: p.lat, lng: p.lng }));
  const spaced = downsample(all, 8);
  if (spaced.length <= RAW_LINE_MAX_POINTS) return spaced;
  const step = spaced.length / RAW_LINE_MAX_POINTS;
  const out = [];
  for (let i = 0; i < RAW_LINE_MAX_POINTS; i += 1) out.push(spaced[Math.floor(i * step)]);
  out.push(spaced[spaced.length - 1]);
  return out;
}

// @desc    Create the route from its recorded rides (starts the background build)
// @route   POST /api/super-admin/custom-routes/:routeId/create
exports.createRoute = async (req, res, next) => {
  try {
    const existing = await Route.findOne(base(req.params.routeId)).select('routeId status managerId').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Custom route not found' });

    const claimed = await builder.startBuild(existing.routeId, req.user._id);
    if (!claimed) {
      // Someone else started it, or it is not at the approval step.
      return res.status(409).json({
        success: false,
        code: existing.status === 'PROCESSING' ? 'ALREADY_PROCESSING' : 'NOT_PENDING_APPROVAL',
        message: existing.status === 'PROCESSING'
          ? 'This route is already being created'
          : 'This route is not waiting for approval'
      });
    }

    await writeAuditLog({
      managerId: claimed.managerId,
      actorId: req.user._id,
      actorRole: 'super-admin',
      action: 'CUSTOM_ROUTE_BUILD_STARTED',
      entityType: 'ROUTE',
      entityId: claimed.routeId,
      metadata: { rides: claimed.recording?.acceptedRuns ?? null }
    }).catch((error) => console.error('Audit log failed:', error?.message || error));

    // Fitting rides to roads runs in the background; the page polls the route's status.
    builder.launch(claimed.routeId);

    return res.status(202).json({ success: true, message: 'Creating the route', data: listItem(claimed) });
  } catch (error) {
    next(error);
  }
};
