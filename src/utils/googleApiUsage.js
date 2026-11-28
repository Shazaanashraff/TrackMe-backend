// Counts every request this server makes to a paid Google Maps Platform API, so the
// bill can be explained and the savings from a cache or a smarter client can be seen.
//
//   const res = await trackedFetch('geocode.reverse', url, init, { req });
//
// is a drop-in for fetch(url, init): same Response, plus one counted call, its latency
// and status. Places where we answer from our own cache call recordCacheHit() so the
// report shows calls AVOIDED as well as calls made.
//
// What is kept:
//   - a per-day, per-service counter in Mongo (models/GoogleApiUsage), flushed in batches
//     every FLUSH_MS and on shutdown - survives restarts, a few dozen bytes a day;
//   - a ring buffer of the last RECENT_MAX calls in memory (who, what, how long) for the
//     "what is happening right now" view - lost on restart, never persisted;
//   - one log line per call (set GOOGLE_API_LOG=off to silence it).
// The Google key is never logged and request URLs/bodies are never stored (they hold
// coordinates and the key).

const GoogleApiUsage = require('../models/GoogleApiUsage');

// List-price estimates in USD per 1,000 requests, past each SKU's monthly free cap. They
// are ESTIMATES for ranking what is expensive - the real bill is in Cloud Console >
// Billing > Reports, grouped by SKU. Google re-prices SKUs and moves features between
// tiers, so each is overridable: GOOGLE_API_RATES='{"routes.transit":15}'.
const SERVICES = {
  'places.autocomplete': { label: 'Places - Autocomplete', ratePer1000: 2.83 },
  // The field mask asks for displayName, which is a Pro-tier Place Details field.
  'places.details': { label: 'Places - Place Details', ratePer1000: 17 },
  'geocode.reverse': { label: 'Geocoding - reverse (dragged pin)', ratePer1000: 5 },
  'routes.walk': { label: 'Routes - walking path', ratePer1000: 5 },
  // TRANSIT is not in the Essentials tier; priced as Pro here. One rider search = 2 calls.
  'routes.transit': { label: 'Routes - transit plan (rider search)', ratePer1000: 10 },
  'routes.path': { label: 'Routes - transit lookup for a route line', ratePer1000: 10 }
};

const FLUSH_MS = 30 * 1000;
const RECENT_MAX = 500;

let pending = new Map();   // `${day}|${service}` -> counters not yet written to Mongo
const recent = [];         // newest last
let flushTimer = null;

const nowDay = (d = new Date()) => d.toISOString().slice(0, 10);

function rateOverrides() {
  try {
    const parsed = JSON.parse(process.env.GOOGLE_API_RATES || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function ratePer1000(service) {
  const override = Number(rateOverrides()[service]);
  if (Number.isFinite(override) && override >= 0) return override;
  return SERVICES[service]?.ratePer1000 ?? 0;
}

const labelOf = (service) => SERVICES[service]?.label || service;

// Who made the request, for the in-memory recent list only: the verified account if a
// token came with it, else the client address (the same identity the rate limiter uses).
function callerOf(req) {
  if (!req) return 'system';
  try {
    const { callerKey } = require('../middleware/rateLimiters');
    return callerKey(req);
  } catch {
    return 'anon';
  }
}

function bucket(day, service) {
  const key = `${day}|${service}`;
  let b = pending.get(key);
  if (!b) {
    b = { day, service, calls: 0, errors: 0, cacheHits: 0, totalMs: 0, maxMs: 0, hours: {}, statuses: {} };
    pending.set(key, b);
  }
  return b;
}

function ensureFlusher() {
  if (flushTimer) return;
  flushTimer = setInterval(() => { flush().catch(() => {}); }, FLUSH_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function pushRecent(event) {
  recent.push(event);
  if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
}

function logLine(event) {
  if (String(process.env.GOOGLE_API_LOG || '').toLowerCase() === 'off') return;
  const parts = [`service=${event.service}`, `status=${event.status}`, `ms=${event.ms}`];
  if (event.cached) parts.push('cache=hit');
  if (event.note) parts.push(`note=${event.note}`);
  console.log(`[google-api] ${parts.join(' ')}`);
}

function record({ service, status, ms, cached = false, ctx = {} }) {
  const at = new Date();
  const b = bucket(nowDay(at), service);
  if (cached) {
    b.cacheHits += 1;
  } else {
    b.calls += 1;
    if (!(status >= 200 && status < 300)) b.errors += 1;
    b.totalMs += ms;
    if (ms > b.maxMs) b.maxMs = ms;
    const h = String(at.getUTCHours());
    b.hours[h] = (b.hours[h] || 0) + 1;
    const s = String(status);
    b.statuses[s] = (b.statuses[s] || 0) + 1;
  }
  const event = {
    at: at.toISOString(),
    service,
    status: cached ? 'cache' : status,
    ms: cached ? 0 : ms,
    cached,
    caller: callerOf(ctx.req),
    note: ctx.note || ''
  };
  pushRecent(event);
  logLine(event);
  ensureFlusher();
  return event;
}

/**
 * fetch() with accounting. `service` must be a key of SERVICES (an unknown one is still
 * counted, it just has no price). A network failure is counted as an error and rethrown,
 * exactly as fetch would have thrown it.
 */
async function trackedFetch(service, url, init, ctx = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, init);
    // A real Response always has a status; tolerate a minimal { ok } stand-in too.
    const status = Number.isFinite(res?.status) ? res.status : (res?.ok ? 200 : 0);
    record({ service, status, ms: Date.now() - started, ctx });
    return res;
  } catch (err) {
    record({ service, status: 'ERR', ms: Date.now() - started, ctx });
    throw err;
  }
}

/** Count a request that was answered from our own cache / storage instead of Google. */
function recordCacheHit(service, ctx = {}) {
  return record({ service, status: 'cache', ms: 0, cached: true, ctx });
}

/** Write the in-memory counters to Mongo. Safe to call any time; never throws. */
async function flush() {
  if (pending.size === 0) return { written: 0 };
  const batch = pending;
  pending = new Map();
  let written = 0;
  for (const b of batch.values()) {
    const inc = { calls: b.calls, failures: b.errors, cacheHits: b.cacheHits, totalMs: b.totalMs };
    for (const [h, n] of Object.entries(b.hours)) inc[`hours.${h}`] = n;
    for (const [s, n] of Object.entries(b.statuses)) inc[`statuses.${s}`] = n;
    try {
      await GoogleApiUsage.updateOne(
        { day: b.day, service: b.service },
        { $inc: inc, $max: { maxMs: b.maxMs } },
        { upsert: true }
      );
      written += 1;
    } catch (err) {
      // Keep the counts for the next flush rather than losing them.
      const again = bucket(b.day, b.service);
      again.calls += b.calls; again.errors += b.errors; again.cacheHits += b.cacheHits;
      again.totalMs += b.totalMs; again.maxMs = Math.max(again.maxMs, b.maxMs);
      for (const [h, n] of Object.entries(b.hours)) again.hours[h] = (again.hours[h] || 0) + n;
      for (const [s, n] of Object.entries(b.statuses)) again.statuses[s] = (again.statuses[s] || 0) + n;
      console.warn('[google-api] usage flush failed:', err.message);
    }
  }
  return { written };
}

/** Calls seen in the last `windowMs`, from the in-memory ring buffer. */
function activity(windowMs = 5 * 60 * 1000, now = Date.now()) {
  const cutoff = now - windowMs;
  const inWindow = recent.filter((e) => Date.parse(e.at) >= cutoff);
  const upstream = inWindow.filter((e) => !e.cached);
  const byService = {};
  for (const e of inWindow) {
    const s = (byService[e.service] ||= { calls: 0, cacheHits: 0 });
    if (e.cached) s.cacheHits += 1; else s.calls += 1;
  }
  return {
    windowMinutes: Math.round(windowMs / 60000),
    calls: upstream.length,
    cacheHits: inWindow.length - upstream.length,
    distinctCallers: new Set(upstream.map((e) => e.caller)).size,
    byService
  };
}

const recentEvents = (limit = 50) => recent.slice(-limit).reverse();

/**
 * Per-service and per-day totals for the last `days` UTC days (today included). Flushes
 * first so the numbers include calls not yet written. Falls back to the in-memory counters
 * when Mongo is not connected.
 */
async function summary(days = 7) {
  await flush();
  const span = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
  const since = nowDay(new Date(Date.now() - (span - 1) * 24 * 3600 * 1000));
  const rows = await GoogleApiUsage.find({ day: { $gte: since } }).lean();

  const services = {};
  const byDay = {};
  const hours = {};
  for (const r of rows) {
    const s = (services[r.service] ||= { service: r.service, label: labelOf(r.service), calls: 0, errors: 0, cacheHits: 0, totalMs: 0, maxMs: 0, statuses: {} });
    s.calls += r.calls; s.errors += r.failures; s.cacheHits += r.cacheHits; s.totalMs += r.totalMs;
    s.maxMs = Math.max(s.maxMs, r.maxMs);
    for (const [code, n] of Object.entries(r.statuses || {})) s.statuses[code] = (s.statuses[code] || 0) + n;
    for (const [h, n] of Object.entries(r.hours || {})) hours[h] = (hours[h] || 0) + n;
    const d = (byDay[r.day] ||= { day: r.day, calls: 0, cacheHits: 0, estUsd: 0, services: {} });
    d.calls += r.calls; d.cacheHits += r.cacheHits;
    d.services[r.service] = r.calls;
    d.estUsd += (r.calls / 1000) * ratePer1000(r.service);
  }

  const byService = Object.values(services).map((s) => {
    const answered = s.calls + s.cacheHits;
    return {
      ...s,
      ratePer1000: ratePer1000(s.service),
      estUsd: round((s.calls / 1000) * ratePer1000(s.service)),
      avgMs: s.calls ? Math.round(s.totalMs / s.calls) : 0,
      cacheHitRate: answered ? round(s.cacheHits / answered, 3) : 0
    };
  }).sort((a, b) => b.estUsd - a.estUsd || b.calls - a.calls);

  const totals = byService.reduce((t, s) => ({
    calls: t.calls + s.calls, errors: t.errors + s.errors,
    cacheHits: t.cacheHits + s.cacheHits, estUsd: t.estUsd + s.estUsd
  }), { calls: 0, errors: 0, cacheHits: 0, estUsd: 0 });
  totals.estUsd = round(totals.estUsd);

  return {
    days: span,
    since,
    totals,
    byService,
    byDay: Object.values(byDay).sort((a, b) => (a.day < b.day ? 1 : -1)).map((d) => ({ ...d, estUsd: round(d.estUsd) })),
    callsByUtcHour: hours
  };
}

function round(n, places = 2) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

// Test hook: forget everything held in memory.
function _reset() {
  pending = new Map();
  recent.length = 0;
  if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
}

module.exports = {
  SERVICES,
  trackedFetch,
  recordCacheHit,
  flush,
  summary,
  activity,
  recentEvents,
  ratePer1000,
  _reset
};
