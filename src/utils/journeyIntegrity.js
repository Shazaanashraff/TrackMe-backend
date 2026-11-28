// Answers "were this custom route's journeys saved properly?" from what is in the database.
// Pure functions over plain objects (lean RouteRecordingRun / Route documents), so they are
// tested without a database and reused by the super-admin endpoint and the CLI script.
//
// Nothing here is a verdict on the DRIVER - each finding is a flag a person should look at:
// `warn` = the data is suspect (a gap, a jump, a stop off the road), `info` = worth knowing.

const { haversineKm, polylineLengthMeters, minDistanceToPolylineMeters } = require('./geo');
const { decodePolyline } = require('./roadSnap');

const GAP_WARN_S = 30;          // fixes arrive every ~3 s while driving; 30 s+ is a hole
const JUMP_MPS = 40;            // 144 km/h between two consecutive fixes = a GPS teleport
const JUMP_NO_TIME_M = 500;     // a big move with no timestamps to judge by
const ACC_WARN_M = 50;          // a fix that uncertain should not shape the road
const STOP_OFF_TRACK_M = 60;    // a named stop this far from the driven line is suspect
const DISTANCE_MISMATCH = 0.1;  // stored distance vs recomputed, 10 %

const meters = (a, b) => haversineKm(a.lat, a.lng, b.lat, b.lng) * 1000;
const round = (n, p = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** p) / 10 ** p : null);

function percentile(sorted, q) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i];
}

const isCoord = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)
  && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

function analyzeRun(run) {
  const flags = [];
  const flag = (level, code, message) => flags.push({ level, code, message });

  const points = Array.isArray(run.points) ? run.points : [];
  const valid = points.filter(isCoord);
  if (valid.length !== points.length) {
    flag('warn', 'INVALID_COORDS', `${points.length - valid.length} point(s) are not valid coordinates`);
  }

  // Time between fixes, and whether time ever runs backwards.
  const intervals = [];
  let outOfOrder = 0;
  let gaps = 0;
  let maxGapSec = 0;
  let jumps = 0;
  let maxSpeedMps = 0;
  let distanceM = 0;
  let stationary = 0;
  for (let i = 1; i < valid.length; i += 1) {
    const a = valid[i - 1];
    const b = valid[i];
    const d = meters(a, b);
    distanceM += d;
    if (d < 0.5) stationary += 1;
    if (Number.isFinite(a.t) && Number.isFinite(b.t)) {
      const dt = (b.t - a.t) / 1000;
      if (dt < 0) { outOfOrder += 1; continue; }
      intervals.push(dt);
      if (dt > GAP_WARN_S) gaps += 1;
      if (dt > maxGapSec) maxGapSec = dt;
      if (dt > 0) {
        const v = d / dt;
        if (v > maxSpeedMps) maxSpeedMps = v;
        if (v > JUMP_MPS) jumps += 1;
      }
    } else if (d > JUMP_NO_TIME_M) {
      jumps += 1;
    }
  }
  const sortedIntervals = [...intervals].sort((x, y) => x - y);
  const accs = valid.map((p) => p.acc).filter(Number.isFinite).sort((x, y) => x - y);
  const poorAccuracy = accs.filter((a) => a > ACC_WARN_M).length;

  if (outOfOrder) flag('warn', 'OUT_OF_ORDER', `${outOfOrder} fix(es) have a timestamp earlier than the one before`);
  if (gaps) flag('warn', 'GAPS', `${gaps} gap(s) longer than ${GAP_WARN_S}s (longest ${round(maxGapSec, 0)}s) - the line there is a straight guess`);
  if (jumps) flag('warn', 'JUMPS', `${jumps} jump(s) faster than ${Math.round(JUMP_MPS * 3.6)} km/h between two fixes`);
  if (poorAccuracy) flag('info', 'POOR_ACCURACY', `${poorAccuracy} fix(es) report accuracy worse than ${ACC_WARN_M} m`);
  if (valid.length > 0 && !valid.some((p) => Number.isFinite(p.t))) {
    flag('warn', 'NO_TIMESTAMPS', 'no fix carries a timestamp, so gaps and speed cannot be checked');
  }

  // Stored summary vs what the points say.
  const timed = valid.filter((p) => Number.isFinite(p.t));
  const spanSec = timed.length > 1 ? (timed[timed.length - 1].t - timed[0].t) / 1000 : null;
  if (run.distanceM > 0 && distanceM > 0
    && Math.abs(run.distanceM - distanceM) / Math.max(run.distanceM, distanceM) > DISTANCE_MISMATCH) {
    flag('info', 'DISTANCE_DIFFERS', `stored distance ${Math.round(run.distanceM)} m vs ${Math.round(distanceM)} m from the saved points (the stored value may come from cleaned points)`);
  }
  if (run.durationSec > 0 && spanSec != null
    && Math.abs(run.durationSec - spanSec) > Math.max(30, run.durationSec * 0.1)) {
    flag('warn', 'DURATION_DIFFERS', `stored duration ${Math.round(run.durationSec)}s vs ${Math.round(spanSec)}s between first and last fix`);
  }

  // Stops: do they sit on the road the driver actually drove?
  const stops = Array.isArray(run.stops) ? run.stops : [];
  const trace = valid.map((p) => ({ lat: p.lat, lng: p.lng }));
  const stopReport = stops.map((s) => {
    const off = isCoord(s) ? minDistanceToPolylineMeters(s, trace) : Infinity;
    return { name: s.name || '', lat: s.lat, lng: s.lng, offTrackM: Number.isFinite(off) ? round(off, 0) : null };
  });
  const offTrack = stopReport.filter((s) => s.offTrackM == null || s.offTrackM > STOP_OFF_TRACK_M);
  if (offTrack.length) {
    flag('warn', 'STOP_OFF_TRACK', `${offTrack.length} stop(s) are more than ${STOP_OFF_TRACK_M} m from the driven line`);
  }
  const unnamed = stops.filter((s) => !String(s.name || '').trim()).length;
  if (unnamed) flag('info', 'UNNAMED_STOPS', `${unnamed} stop(s) have no name`);

  // Map-matched line: is it there, and does it follow the raw track?
  const matchedCoords = run.matched?.polyline ? decodePolyline(run.matched.polyline) : [];
  const matchedLengthM = polylineLengthMeters(matchedCoords);
  if (run.status === 'ACCEPTED' && matchedCoords.length < 2) {
    flag('warn', 'NO_MATCHED_LINE', 'accepted run has no map-matched road line');
  }
  if (matchedCoords.length >= 2 && distanceM > 0) {
    const ratio = matchedLengthM / distanceM;
    if (ratio < 0.7 || ratio > 1.4) {
      flag('warn', 'MATCH_LENGTH', `matched line is ${round(matchedLengthM, 0)} m vs ${round(distanceM, 0)} m driven (ratio ${round(ratio, 2)})`);
    }
  }
  if (run.status === 'REJECTED' && run.rejectReason) flag('info', 'REJECTED', `rejected: ${run.rejectReason}`);

  const first = valid[0];
  const last = valid[valid.length - 1];
  return {
    runNumber: run.runNumber ?? null,
    clientRunId: run.clientRunId || '',
    status: run.status,
    rejectReason: run.rejectReason || '',
    startedAt: run.startedAt || null,
    endedAt: run.endedAt || null,
    points: {
      saved: points.length,
      valid: valid.length,
      first: first ? { lat: first.lat, lng: first.lng } : null,
      last: last ? { lat: last.lat, lng: last.lng } : null,
      stationaryRepeats: stationary
    },
    timing: {
      spanSec: round(spanSec, 0),
      storedDurationSec: run.durationSec ?? 0,
      medianIntervalSec: round(percentile(sortedIntervals, 0.5)),
      p95IntervalSec: round(percentile(sortedIntervals, 0.95)),
      maxGapSec: round(maxGapSec),
      gapsOverLimit: gaps,
      outOfOrder
    },
    distance: {
      recomputedM: round(distanceM, 0),
      storedM: run.distanceM ?? 0,
      maxSpeedKmh: round(maxSpeedMps * 3.6, 0)
    },
    accuracy: {
      medianM: round(percentile(accs, 0.5)),
      worstM: accs.length ? round(accs[accs.length - 1]) : null,
      poorCount: poorAccuracy
    },
    stops: stopReport,
    matched: {
      points: matchedCoords.length,
      lengthM: round(matchedLengthM, 0),
      confidence: run.matched?.confidence ?? null,
      provider: run.matched?.provider || '',
      matchedAt: run.matched?.matchedAt || null
    },
    flags
  };
}

/** The route's stored (final) line: is it present and does it join the stops? */
function analyzeRoute(route) {
  const flags = [];
  const coords = route.pathPolyline ? decodePolyline(route.pathPolyline) : [];
  const returnCoords = route.pathPolylineReturn ? decodePolyline(route.pathPolylineReturn) : [];
  const stops = (route.stops || [])
    .filter(isCoord)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  if (route.status === 'ACTIVE' && coords.length < 2) {
    flags.push({ level: 'warn', code: 'NO_ROUTE_LINE', message: 'route is ACTIVE but has no stored road line' });
  }
  const offTrack = coords.length >= 2
    ? stops.filter((s) => minDistanceToPolylineMeters(s, coords) > STOP_OFF_TRACK_M)
    : [];
  if (offTrack.length) {
    flags.push({ level: 'warn', code: 'ROUTE_STOP_OFF_LINE', message: `${offTrack.length} stop(s) are more than ${STOP_OFF_TRACK_M} m from the route line` });
  }
  const accepted = route.recording?.acceptedRuns ?? 0;
  const required = route.recording?.requiredRuns ?? 0;
  return {
    routeId: route.routeId,
    status: route.status,
    origin: route.origin,
    recording: { acceptedRuns: accepted, requiredRuns: required, confidence: route.recording?.confidence ?? null, note: route.recording?.note || '' },
    line: { points: coords.length, lengthM: round(polylineLengthMeters(coords), 0), returnPoints: returnCoords.length },
    stops: stops.map((s) => ({ order: s.order ?? null, name: s.stopName || s.name || '', lat: s.lat, lng: s.lng })),
    flags
  };
}

function analyzeCustomRoute(route, runs) {
  const reports = (runs || [])
    .slice()
    .sort((a, b) => (a.runNumber ?? 1e9) - (b.runNumber ?? 1e9) || String(a.startedAt).localeCompare(String(b.startedAt)))
    .map(analyzeRun);
  const warnings = reports.reduce((n, r) => n + r.flags.filter((f) => f.level === 'warn').length, 0);
  const routeReport = analyzeRoute(route);
  return {
    route: routeReport,
    runs: reports,
    summary: {
      runs: reports.length,
      accepted: reports.filter((r) => r.status === 'ACCEPTED').length,
      totalPointsSaved: reports.reduce((n, r) => n + r.points.saved, 0),
      runWarnings: warnings,
      routeWarnings: routeReport.flags.filter((f) => f.level === 'warn').length,
      looksHealthy: warnings === 0 && routeReport.flags.every((f) => f.level !== 'warn')
    }
  };
}

module.exports = { analyzeRun, analyzeRoute, analyzeCustomRoute };
