// One entry point for map matching, so the provider can change without touching callers.
//
// MAP_MATCH_PROVIDER:
//   'auto'  (default) the self-hosted matcher when its road network has been built
//           (scripts/build-osrm-data.js), otherwise the OSRM server at MAP_MATCH_URL
//   'local' only the self-hosted matcher (fails with MatchUnavailable if it is not built)
//   'osrm'  only the OSRM server at MAP_MATCH_URL (the public demo server by default,
//           development only)

const { cleanTrace } = require('./clean');
const osrm = require('./osrm');
const local = require('./localOsrm');

function provider() {
  const name = String(process.env.MAP_MATCH_PROVIDER || 'auto').toLowerCase();
  if (name === 'osrm') return osrm;
  if (name === 'local') return local;
  return local.available() ? local : osrm;
}

/**
 * Clean a raw GPS trace and fit it to the road network.
 * Returns { coords, confidence, provider, cleanedCount }.
 * Throws MatchUnavailable when the matcher cannot be reached.
 */
async function matchRawTrace(rawPoints, options) {
  const cleaned = cleanTrace(rawPoints, options);
  const result = await provider().matchTrace(cleaned);
  return { ...result, cleanedCount: cleaned.length };
}

module.exports = { matchRawTrace, cleanTrace, MatchUnavailable: osrm.MatchUnavailable, provider };
