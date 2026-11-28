// utils/journeyIntegrity: flags on recorded rides and custom routes. Pure functions, no DB.

const { analyzeRun, analyzeRoute, analyzeCustomRoute } = require('../../src/utils/journeyIntegrity');
const { encodePolyline } = require('../../src/utils/roadSnap');

// A straight drive north from Colombo Fort at ~10 m/s, one fix every 3 s.
const START = { lat: 6.9344, lng: 79.8428 };
const T0 = Date.parse('2026-11-20T08:00:00Z');
const M_PER_DEG_LAT = 111195;

function drive(n = 60, { stepSec = 3, mps = 10, acc = 8 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    lat: START.lat + (i * stepSec * mps) / M_PER_DEG_LAT,
    lng: START.lng,
    t: T0 + i * stepSec * 1000,
    acc
  }));
}

const lineOf = (points) => encodePolyline(points.map((p) => ({ lat: p.lat, lng: p.lng })));

function cleanRun(overrides = {}) {
  const points = drive();
  return {
    runNumber: 1,
    clientRunId: 'r1',
    status: 'ACCEPTED',
    startedAt: new Date(T0),
    endedAt: new Date(points[points.length - 1].t),
    durationSec: 177,
    distanceM: 1770,
    points,
    stops: [{ lat: points[20].lat, lng: points[20].lng, name: 'Fort' }],
    matched: { polyline: lineOf(points), confidence: 0.9, provider: 'osrm', matchedAt: new Date(T0) },
    ...overrides
  };
}

const codes = (report) => report.flags.map((f) => f.code);

describe('analyzeRun', () => {
  it('finds nothing to warn about on a clean ride', () => {
    const r = analyzeRun(cleanRun());
    expect(r.flags.filter((f) => f.level === 'warn')).toEqual([]);
    expect(r.points).toMatchObject({ saved: 60, valid: 60 });
    expect(r.timing.medianIntervalSec).toBe(3);
    expect(r.timing.maxGapSec).toBe(3);
    expect(r.timing.spanSec).toBe(177);
    expect(r.distance.recomputedM).toBeGreaterThan(1700);
    expect(r.distance.maxSpeedKmh).toBeGreaterThan(30);
    expect(r.stops[0].offTrackM).toBeLessThan(5);
    expect(r.matched.points).toBe(60);
  });

  it('flags a long hole in the fixes', () => {
    const points = drive();
    for (let i = 30; i < points.length; i += 1) points[i].t += 120 * 1000; // 2 min gap before fix 30
    const r = analyzeRun(cleanRun({ points, durationSec: 297 }));
    expect(codes(r)).toContain('GAPS');
    expect(r.timing.gapsOverLimit).toBe(1);
    expect(r.timing.maxGapSec).toBe(123);
  });

  it('flags a GPS teleport', () => {
    const points = drive();
    points[30] = { ...points[30], lat: points[30].lat + 0.05 }; // ~5.5 km sideways in 3 s
    expect(codes(analyzeRun(cleanRun({ points })))).toContain('JUMPS');
  });

  it('flags timestamps that run backwards', () => {
    const points = drive();
    points[10].t = points[8].t - 1000;
    const r = analyzeRun(cleanRun({ points }));
    expect(codes(r)).toContain('OUT_OF_ORDER');
    expect(r.timing.outOfOrder).toBeGreaterThan(0);
  });

  it('flags a ride whose fixes carry no timestamps', () => {
    const points = drive().map(({ t, ...p }) => p);
    expect(codes(analyzeRun(cleanRun({ points, durationSec: 0 })))).toContain('NO_TIMESTAMPS');
  });

  it('counts invalid coordinates and does not crash on them', () => {
    const points = drive();
    points[5] = { lat: 999, lng: 79.8, t: points[5].t };
    points[6] = { lat: null, lng: null, t: points[6].t };
    const r = analyzeRun(cleanRun({ points }));
    expect(codes(r)).toContain('INVALID_COORDS');
    expect(r.points).toMatchObject({ saved: 60, valid: 58 });
  });

  it('reports poor accuracy as information, not a warning', () => {
    const points = drive().map((p, i) => (i % 2 ? { ...p, acc: 120 } : p));
    const r = analyzeRun(cleanRun({ points }));
    const f = r.flags.find((x) => x.code === 'POOR_ACCURACY');
    expect(f.level).toBe('info');
    expect(r.accuracy).toMatchObject({ poorCount: 30, worstM: 120 });
  });

  it('flags a stop that is not on the driven line, and unnamed stops', () => {
    const points = drive();
    const r = analyzeRun(cleanRun({
      stops: [
        { lat: points[20].lat, lng: points[20].lng + 0.01, name: 'Far away' }, // ~1.1 km east
        { lat: points[40].lat, lng: points[40].lng, name: '  ' }
      ]
    }));
    expect(codes(r)).toEqual(expect.arrayContaining(['STOP_OFF_TRACK', 'UNNAMED_STOPS']));
    expect(r.stops[0].offTrackM).toBeGreaterThan(900);
  });

  it('flags an accepted ride with no matched road line', () => {
    expect(codes(analyzeRun(cleanRun({ matched: { polyline: '' } })))).toContain('NO_MATCHED_LINE');
    // A rejected ride is not expected to have one.
    const rejected = analyzeRun(cleanRun({ status: 'REJECTED', rejectReason: 'TOO_SHORT', matched: { polyline: '' } }));
    expect(codes(rejected)).not.toContain('NO_MATCHED_LINE');
    expect(codes(rejected)).toContain('REJECTED');
  });

  it('flags a matched line far longer or shorter than the driven track', () => {
    const points = drive();
    const short = points.slice(0, 10);
    expect(codes(analyzeRun(cleanRun({ points, matched: { polyline: lineOf(short) } })))).toContain('MATCH_LENGTH');
  });

  it('flags a stored duration that disagrees with the fixes', () => {
    expect(codes(analyzeRun(cleanRun({ durationSec: 900 })))).toContain('DURATION_DIFFERS');
  });

  it('copes with a ride that has no points at all', () => {
    const r = analyzeRun(cleanRun({ points: [], stops: [], matched: {}, distanceM: 0, durationSec: 0 }));
    expect(r.points).toMatchObject({ saved: 0, valid: 0, first: null, last: null });
    expect(codes(r)).toContain('NO_MATCHED_LINE');
  });
});

describe('analyzeRoute', () => {
  const points = drive();
  const route = (extra = {}) => ({
    routeId: 'CUST-AB12-FFFFFF',
    status: 'ACTIVE',
    origin: 'RECORDED',
    recording: { acceptedRuns: 5, requiredRuns: 5, confidence: 0.9 },
    pathPolyline: lineOf(points),
    stops: [
      { stopName: 'Second', order: 2, lat: points[40].lat, lng: points[40].lng },
      { stopName: 'First', order: 1, lat: points[10].lat, lng: points[10].lng }
    ],
    ...extra
  });

  it('reports the line, orders the stops and finds nothing wrong', () => {
    const r = analyzeRoute(route());
    expect(r.flags).toEqual([]);
    expect(r.line.points).toBe(60);
    expect(r.stops.map((s) => s.name)).toEqual(['First', 'Second']);
  });

  it('flags an ACTIVE route with no line, but not one still being recorded', () => {
    expect(analyzeRoute(route({ pathPolyline: '' })).flags.map((f) => f.code)).toContain('NO_ROUTE_LINE');
    expect(analyzeRoute(route({ pathPolyline: '', status: 'RECORDING' })).flags).toEqual([]);
  });

  it('flags a stop that is off the stored line', () => {
    const r = analyzeRoute(route({ stops: [{ stopName: 'Off', order: 1, lat: points[10].lat, lng: points[10].lng + 0.01 }] }));
    expect(r.flags.map((f) => f.code)).toContain('ROUTE_STOP_OFF_LINE');
  });
});

describe('analyzeCustomRoute', () => {
  it('orders rides by number and summarises; healthy only when nothing warns', () => {
    const route = {
      routeId: 'CUST-AB12-FFFFFF', status: 'ACTIVE', origin: 'RECORDED',
      recording: { acceptedRuns: 2, requiredRuns: 5 },
      pathPolyline: lineOf(drive()), stops: []
    };
    const good = analyzeCustomRoute(route, [cleanRun({ runNumber: 2 }), cleanRun({ runNumber: 1 })]);
    expect(good.runs.map((r) => r.runNumber)).toEqual([1, 2]);
    expect(good.summary).toMatchObject({ runs: 2, accepted: 2, totalPointsSaved: 120, runWarnings: 0, looksHealthy: true });

    const bad = analyzeCustomRoute(route, [cleanRun({ matched: { polyline: '' } })]);
    expect(bad.summary.looksHealthy).toBe(false);
    expect(bad.summary.runWarnings).toBeGreaterThan(0);
  });
});
