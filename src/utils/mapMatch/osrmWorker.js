// The map matcher's helper process. It loads the road network (built by
// scripts/build-osrm-data.js) and answers match requests from its parent over IPC.
//
// It runs as a separate process on purpose: the road network is memory-mapped native data
// and a match is CPU-heavy, so keeping it out of the API server means a slow or crashing
// match can never stall requests or take the server down, and its memory goes back to the
// machine the moment it exits (the parent stops it when idle). See localOsrm.js.
//
// Protocol (process.send / process.on('message')):
//   child -> parent  { ready: true }                        road network loaded
//                    { fatal: '<why>' }                     could not start; process exits
//                    { id, ok: true, matchings: [{ coords: [{lat,lng}], confidence }] }
//                    { id, ok: false, code: 'NOMATCH' | 'ERROR', message }
//   parent -> child  { id, points: [{lat,lng}], radiuses: [m] }

const fs = require('fs');

const basePath = process.env.OSRM_BASE_PATH;

async function main() {
  if (!process.send) throw new Error('osrmWorker must be started with child_process.fork');
  if (!basePath || !fs.existsSync(`${basePath}.mldgr`)) throw new Error(`no road network at ${basePath}`);

  const { default: OSRM } = await import('@project-osrm/osrm');
  // mmap: the network is read from disk on demand instead of being copied into memory.
  const osrm = new OSRM({ path: basePath, algorithm: 'MLD', mmap_memory: true });

  process.on('message', (message) => {
    const { id, points, radiuses } = message || {};
    try {
      osrm.match({
        coordinates: points.map((p) => [p.lng, p.lat]),
        radiuses,
        geometries: 'geojson',
        overview: 'full',
        gaps: 'split',
        tidy: true
      }, (error, result) => {
        if (error) {
          // 'NoMatch' / 'NoSegment' is a real answer (this stretch is not on any road).
          const noMatch = /NoMatch|NoSegment/i.test(String(error.message || error));
          process.send({ id, ok: false, code: noMatch ? 'NOMATCH' : 'ERROR', message: String(error.message || error) });
          return;
        }
        process.send({
          id,
          ok: true,
          matchings: (result.matchings || []).map((m) => ({
            coords: (m.geometry?.coordinates || []).map(([lng, lat]) => ({ lat, lng })),
            confidence: Number.isFinite(m.confidence) ? m.confidence : 0
          }))
        });
      });
    } catch (error) {
      process.send({ id, ok: false, code: 'ERROR', message: String(error.message || error) });
    }
  });

  process.send({ ready: true });
}

main().catch((error) => {
  if (process.send) process.send({ fatal: String(error.message || error) });
  process.exit(1);
});
