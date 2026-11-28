// Super-admin diagnostics: where the Google Maps Platform bill comes from, and whether a
// custom route's recorded journeys were saved properly. Mounted under /api/super-admin
// (protect + requireSuperAdmin, applied by the router). Read-only.

const Route = require('../models/Route');
const RouteRecordingRun = require('../models/RouteRecordingRun');
const VehicleLiveLocation = require('../models/VehicleLiveLocation');
const usage = require('../utils/googleApiUsage');
const { analyzeCustomRoute } = require('../utils/journeyIntegrity');

const NOTES = [
  'Counts are requests THIS SERVER sent to Google (places, geocoding, routes). It does not see Maps JavaScript map loads from the web apps - those are billed per page load; see Cloud Console > APIs & Services > Metrics.',
  'estUsd is list price before each SKU\'s free monthly cap and before any discount. The authoritative figure is Cloud Console > Billing > Reports, grouped by SKU.',
  'Days are UTC. One rider transit search is 2 upstream calls (default + LESS_WALKING).',
  'Custom-route recording and map matching use OpenStreetMap (OSRM) and make no Google calls.'
];

const byStatus = (rows) => Object.fromEntries(rows.map((r) => [r._id || 'UNKNOWN', r.n]));

// GET /api/super-admin/google-usage?days=7&recent=50&window=5
exports.getGoogleUsage = async (req, res) => {
  try {
    const days = parseInt(req.query.days, 10) || 7;
    const recent = Math.min(Math.max(parseInt(req.query.recent, 10) || 50, 0), 500);
    const windowMin = Math.min(Math.max(parseInt(req.query.window, 10) || 5, 1), 60);

    const [report, liveVehicles, routeStatus, runStatus] = await Promise.all([
      usage.summary(days),
      VehicleLiveLocation.countDocuments({ live: true }),
      Route.aggregate([
        { $match: { origin: 'RECORDED', isDeleted: false } },
        { $group: { _id: '$status', n: { $sum: 1 } } }
      ]),
      RouteRecordingRun.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])
    ]);

    res.status(200).json({
      success: true,
      data: {
        generatedAt: new Date().toISOString(),
        ...report,
        // What is happening now (this server process only; resets on restart).
        active: usage.activity(windowMin * 60 * 1000),
        recent: usage.recentEvents(recent),
        // Context for "how many are active": vehicles broadcasting right now, and the
        // custom routes / recording rides in the system.
        system: {
          liveVehicles,
          customRoutesByStatus: byStatus(routeStatus),
          recordingRunsByStatus: byStatus(runStatus)
        },
        notes: NOTES
      }
    });
  } catch (err) {
    console.error('[google-usage] error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to build the Google usage report.' });
  }
};

// GET /api/super-admin/custom-routes/:routeId/integrity
// Were the recorded journeys saved properly? Per ride: points saved, timing gaps, GPS
// jumps, accuracy, stops vs the driven line, the map-matched line - plus the route's final line.
exports.getCustomRouteIntegrity = async (req, res) => {
  try {
    const routeId = String(req.params.routeId || '').trim().toUpperCase();
    const route = await Route.findOne({ routeId, origin: 'RECORDED', isDeleted: false }).lean();
    if (!route) return res.status(404).json({ success: false, message: 'Custom route not found.' });
    const runs = await RouteRecordingRun.find({ routeId }).lean();
    res.status(200).json({ success: true, data: analyzeCustomRoute(route, runs) });
  } catch (err) {
    console.error('[custom-route-integrity] error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to check the custom route.' });
  }
};
