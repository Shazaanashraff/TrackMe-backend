// The self-hosted map matcher: OSRM running inside this deployment, no external server.
//
// OSRM loads the road network (data/osrm, built by scripts/build-osrm-data.js) in a helper
// process (osrmWorker.js). The helper starts the first time a ride is matched, keeps the
// network loaded while a batch of rides is processed, and exits after an idle period so the
// memory is given back. The API server itself never loads the network.
//
// Same contract as osrm.js (the HTTP provider): matchTrace(points) ->
// { coords, confidence, provider }, throwing MatchUnavailable when it cannot answer.

const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');
const { MatchUnavailable, stitch } = require('./osrm');

const BASENAME = 'sri-lanka';
const MIN_RADIUS = 15;
const MAX_RADIUS = 50;

const dataDir = () => path.resolve(process.env.OSRM_DATA_DIR || path.join(__dirname, '..', '..', '..', 'data', 'osrm'));
const basePath = () => path.join(dataDir(), `${BASENAME}.osrm`);
const workerFile = () => process.env.MAP_MATCH_LOCAL_WORKER || path.join(__dirname, 'osrmWorker.js');
const idleMs = () => Number(process.env.MAP_MATCH_LOCAL_IDLE_MS) || 90_000;
const requestTimeoutMs = () => Number(process.env.MAP_MATCH_LOCAL_TIMEOUT_MS) || 120_000;
const startTimeoutMs = () => Number(process.env.MAP_MATCH_LOCAL_START_TIMEOUT_MS) || 60_000;

/** True when a finished road network is on disk (so this provider can be used). */
function available() {
  if (process.env.MAP_MATCH_LOCAL_WORKER) return true; // tests point at a stand-in worker
  return fs.existsSync(path.join(dataDir(), 'READY.json')) && fs.existsSync(`${basePath()}.mldgr`);
}

// A wider search for a vaguer fix, the same rule the HTTP provider uses.
const radiusFor = (p) => {
  const acc = Number.isFinite(p.acc) ? p.acc : 15;
  return Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, Math.round(acc * 2)));
};

let child = null;
let starting = null;
let idleTimer = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject, timer }

function failAll(error) {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pending.clear();
}

function stopWorker() {
  clearTimeout(idleTimer);
  idleTimer = null;
  const current = child;
  child = null;
  starting = null;
  if (current && !current.killed) current.kill();
}

function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size === 0) stopWorker();
    else armIdle();
  }, idleMs());
  if (idleTimer.unref) idleTimer.unref();
}

function startWorker() {
  if (starting) return starting;
  starting = new Promise((resolve, reject) => {
    let settled = false;
    const proc = fork(workerFile(), [], {
      env: { ...process.env, OSRM_BASE_PATH: basePath() },
      // The road network is native, memory-mapped data; only the JavaScript heap is capped.
      execArgv: ['--max-old-space-size=96'],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc']
    });
    child = proc;

    const startTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopWorker();
      reject(new MatchUnavailable('Map matcher unavailable: the road network took too long to load'));
    }, startTimeoutMs());

    proc.on('message', (message) => {
      if (message?.ready && !settled) {
        settled = true;
        clearTimeout(startTimer);
        resolve(proc);
        return;
      }
      if (message?.fatal && !settled) {
        settled = true;
        clearTimeout(startTimer);
        reject(new MatchUnavailable(`Map matcher unavailable: ${message.fatal}`));
        return;
      }
      const entry = pending.get(message?.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      entry.resolve(message);
    });

    const onGone = (reason) => {
      clearTimeout(startTimer);
      const wasCurrent = child === proc;
      if (wasCurrent) {
        child = null;
        starting = null;
      }
      const error = new MatchUnavailable(`Map matcher unavailable: helper process ${reason}`);
      if (!settled) {
        settled = true;
        reject(error);
      }
      if (wasCurrent) failAll(error);
    };
    proc.on('exit', (code, signal) => onGone(`exited (${signal || code})`));
    proc.on('error', (error) => onGone(`failed: ${error.message}`));
  });
  starting.catch(() => {}); // surfaced to the caller below; do not leave it unhandled
  return starting;
}

function ask(proc, points) {
  return new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new MatchUnavailable('Map matcher unavailable: the match timed out'));
      // A helper stuck on one request is not trusted with the next.
      stopWorker();
    }, requestTimeoutMs());
    pending.set(id, { resolve, reject, timer });
    proc.send({ id, points: points.map((p) => ({ lat: p.lat, lng: p.lng })), radiuses: points.map(radiusFor) }, (error) => {
      if (error && pending.has(id)) {
        pending.delete(id);
        clearTimeout(timer);
        reject(new MatchUnavailable(`Map matcher unavailable: ${error.message}`));
      }
    });
  });
}

/**
 * Match `points` ({lat,lng,acc?}) to roads.
 * Returns { coords: [{lat,lng}], confidence: 0..1, provider: 'osrm-local' }.
 */
async function matchTrace(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return { coords: [], confidence: 0, provider: 'osrm-local' };
  }
  if (!available()) {
    throw new MatchUnavailable('Map matcher unavailable: no road network has been built (run scripts/build-osrm-data.js)');
  }

  const proc = await startWorker();
  armIdle();
  const answer = await ask(proc, points);
  armIdle();

  if (!answer.ok) {
    if (answer.code === 'NOMATCH') return { coords: [], confidence: 0, provider: 'osrm-local' };
    throw new MatchUnavailable(`Map matcher unavailable: ${answer.message}`);
  }

  const matchings = answer.matchings.filter((m) => m.coords.length >= 2);
  if (matchings.length === 0) return { coords: [], confidence: 0, provider: 'osrm-local' };
  const confidence = matchings.reduce((sum, m) => sum + m.confidence, 0) / matchings.length;
  return { coords: stitch(matchings.map((m) => m.coords)), confidence, provider: 'osrm-local' };
}

module.exports = { matchTrace, available, stopWorker, dataDir, basePath, MatchUnavailable };
