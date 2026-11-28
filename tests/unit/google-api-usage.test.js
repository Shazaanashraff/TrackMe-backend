// utils/googleApiUsage: counting, flushing, cost estimate. The GoogleApiUsage model is
// replaced with an in-memory stand-in that applies $inc / $max, so no database is needed.

const mockStore = new Map();
let mockFailNextWrite = false;

jest.mock('../../src/models/GoogleApiUsage', () => ({
  updateOne: jest.fn(async (filter, update) => {
    if (mockFailNextWrite) { mockFailNextWrite = false; throw new Error('mongo down'); }
    const key = `${filter.day}|${filter.service}`;
    const doc = mockStore.get(key) || { ...filter, calls: 0, failures: 0, cacheHits: 0, totalMs: 0, maxMs: 0, hours: {}, statuses: {} };
    for (const [path, n] of Object.entries(update.$inc)) {
      const [head, tail] = path.split('.');
      if (tail) doc[head][tail] = (doc[head][tail] || 0) + n; else doc[head] += n;
    }
    for (const [path, n] of Object.entries(update.$max || {})) doc[path] = Math.max(doc[path], n);
    mockStore.set(key, doc);
  }),
  find: jest.fn(() => ({
    lean: async () => [...mockStore.values()].map((d) => JSON.parse(JSON.stringify(d)))
  }))
}));

const usage = require('../../src/utils/googleApiUsage');

const okResponse = (status = 200) => ({ ok: status < 400, status, json: async () => ({}) });
const today = () => new Date().toISOString().slice(0, 10);

beforeEach(() => {
  mockStore.clear();
  mockFailNextWrite = false;
  usage._reset();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.GOOGLE_API_RATES;
  delete process.env.GOOGLE_API_LOG;
});

describe('trackedFetch', () => {
  it('returns the upstream response untouched and counts one call', async () => {
    const res = okResponse(200);
    jest.spyOn(global, 'fetch').mockResolvedValue(res);
    const out = await usage.trackedFetch('geocode.reverse', 'https://maps.googleapis.com/x?key=SECRET', undefined, {});
    expect(out).toBe(res);
    await usage.flush();
    const doc = mockStore.get(`${today()}|geocode.reverse`);
    expect(doc.calls).toBe(1);
    expect(doc.failures).toBe(0);
    expect(doc.statuses['200']).toBe(1);
  });

  it('counts a non-2xx status as an error and still returns the response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse(403));
    const out = await usage.trackedFetch('routes.walk', 'https://routes.googleapis.com/x', {}, {});
    expect(out.status).toBe(403);
    await usage.flush();
    const doc = mockStore.get(`${today()}|routes.walk`);
    expect(doc).toMatchObject({ calls: 1, failures: 1 });
    expect(doc.statuses['403']).toBe(1);
  });

  it('counts a network failure as an error and rethrows it', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNRESET'));
    await expect(usage.trackedFetch('places.details', 'https://places.googleapis.com/x', {}, {}))
      .rejects.toThrow('ECONNRESET');
    await usage.flush();
    const doc = mockStore.get(`${today()}|places.details`);
    expect(doc).toMatchObject({ calls: 1, failures: 1 });
    expect(doc.statuses.ERR).toBe(1);
  });

  it('treats a minimal { ok: true } stand-in (no status) as a success', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    await usage.flush();
    expect(mockStore.get(`${today()}|geocode.reverse`)).toMatchObject({ calls: 1, failures: 0 });
  });

  it('never writes the URL, key or coordinates to the log or the recent list', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    await usage.trackedFetch('geocode.reverse', 'https://maps.googleapis.com/x?latlng=6.9,79.8&key=SECRET-KEY', undefined, {});
    const logged = console.log.mock.calls.flat().join(' ');
    expect(logged).toContain('[google-api]');
    expect(logged).toContain('service=geocode.reverse');
    expect(logged).not.toMatch(/SECRET-KEY|6\.9|79\.8|googleapis/);
    expect(JSON.stringify(usage.recentEvents())).not.toMatch(/SECRET-KEY|6\.9|79\.8|googleapis/);
  });

  it('is silent when GOOGLE_API_LOG=off but still counts', async () => {
    process.env.GOOGLE_API_LOG = 'off';
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    await usage.trackedFetch('routes.walk', 'https://x', {}, {});
    expect(console.log).not.toHaveBeenCalled();
    await usage.flush();
    expect(mockStore.get(`${today()}|routes.walk`).calls).toBe(1);
  });
});

describe('recordCacheHit', () => {
  it('counts an avoided call without counting an upstream call', async () => {
    usage.recordCacheHit('routes.path', { note: 'stored' });
    usage.recordCacheHit('routes.path', { note: 'memory' });
    await usage.flush();
    const doc = mockStore.get(`${today()}|routes.path`);
    expect(doc).toMatchObject({ calls: 0, cacheHits: 2, failures: 0 });
  });
});

describe('flush', () => {
  it('batches many calls into one write per service and accumulates across flushes', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    for (let i = 0; i < 5; i += 1) await usage.trackedFetch('routes.transit', 'https://x', {}, {});
    const GoogleApiUsage = require('../../src/models/GoogleApiUsage');
    GoogleApiUsage.updateOne.mockClear();
    expect((await usage.flush()).written).toBe(1);
    expect(GoogleApiUsage.updateOne).toHaveBeenCalledTimes(1);
    await usage.trackedFetch('routes.transit', 'https://x', {}, {});
    await usage.flush();
    expect(mockStore.get(`${today()}|routes.transit`).calls).toBe(6);
  });

  it('keeps the counts when the database write fails, and writes them next time', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    mockFailNextWrite = true;
    await usage.flush();
    expect(mockStore.size).toBe(0);
    await usage.flush();
    expect(mockStore.get(`${today()}|geocode.reverse`).calls).toBe(2);
  });

  it('does nothing when there is nothing pending', async () => {
    expect(await usage.flush()).toEqual({ written: 0 });
  });
});

describe('summary', () => {
  it('prices calls per service, ranks by cost and reports the cache hit rate', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    for (let i = 0; i < 4; i += 1) await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    await usage.trackedFetch('routes.transit', 'https://x', {}, {});
    usage.recordCacheHit('routes.path');
    usage.recordCacheHit('routes.path');
    usage.recordCacheHit('routes.path');
    await usage.trackedFetch('routes.path', 'https://x', {}, {});

    const r = await usage.summary(7);
    const geo = r.byService.find((s) => s.service === 'geocode.reverse');
    const path = r.byService.find((s) => s.service === 'routes.path');
    expect(geo).toMatchObject({ calls: 4, ratePer1000: 5 });
    expect(geo.estUsd).toBeCloseTo(0.02, 5);
    expect(path).toMatchObject({ calls: 1, cacheHits: 3, cacheHitRate: 0.75 });
    expect(r.totals.calls).toBe(6);
    expect(r.totals.cacheHits).toBe(3);
    expect(r.byDay[0].day).toBe(today());
    expect(r.byDay[0].calls).toBe(6);
    // Most expensive first.
    expect(r.byService[0].estUsd).toBeGreaterThanOrEqual(r.byService[r.byService.length - 1].estUsd);
  });

  it('lets a rate be overridden from GOOGLE_API_RATES and ignores a malformed value', () => {
    expect(usage.ratePer1000('routes.transit')).toBe(10);
    process.env.GOOGLE_API_RATES = '{"routes.transit":15}';
    expect(usage.ratePer1000('routes.transit')).toBe(15);
    process.env.GOOGLE_API_RATES = 'not json';
    expect(usage.ratePer1000('routes.transit')).toBe(10);
    expect(usage.ratePer1000('unknown.service')).toBe(0);
  });

  it('clamps an absurd days value instead of querying everything', async () => {
    expect((await usage.summary(100000)).days).toBe(90);
    expect((await usage.summary(-5)).days).toBe(1);
  });
});

describe('activity', () => {
  it('counts calls and distinct callers inside the window only', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(okResponse());
    await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    await usage.trackedFetch('geocode.reverse', 'https://x', undefined, {});
    usage.recordCacheHit('geocode.reverse');
    const now = usage.activity(5 * 60 * 1000);
    expect(now).toMatchObject({ calls: 2, cacheHits: 1, windowMinutes: 5 });
    expect(now.byService['geocode.reverse']).toEqual({ calls: 2, cacheHits: 1 });
    // Looking from 10 minutes in the future, nothing is inside a 5 minute window.
    expect(usage.activity(5 * 60 * 1000, Date.now() + 10 * 60 * 1000)).toMatchObject({ calls: 0, cacheHits: 0, distinctCallers: 0 });
  });

  it('keeps only the most recent events in the ring buffer', () => {
    for (let i = 0; i < 520; i += 1) usage.recordCacheHit('routes.path', { note: String(i) });
    const events = usage.recentEvents(1000);
    expect(events).toHaveLength(500);
    expect(events[0].note).toBe('519'); // newest first
  });
});
