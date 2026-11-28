#!/usr/bin/env node
// Builds the road network the self-hosted map matcher drives on, from OpenStreetMap.
//
//   node scripts/build-osrm-data.js [--soft] [--force] [--url <archive>] [--pbf <file>]
//   node scripts/build-osrm-data.js --pack <out.tar.gz>
//
// Two ways to get the road network into data/osrm/ (OSRM_DATA_DIR):
//
//   A. DOWNLOAD a finished one (OSRM_DATA_URL or --url): a ~200 MB .tar.gz made once with
//      --pack. Takes seconds and needs almost no memory. This is what a small server
//      (Render's free plan has 512 MB) should use.
//   B. BUILD it from OpenStreetMap (no URL set): downloads the Sri Lanka extract from
//      Geofabrik (or uses --pbf / OSRM_PBF_URL) and runs OSRM's extract -> partition ->
//      customize with the car profile. About 5-10 minutes and **1.5 GB of memory** at its
//      peak, so do it on a developer machine or a build machine, then --pack the result.
//
// The matcher (src/utils/mapMatch/localOsrm.js) loads these files; when they are
// missing it falls back to the public OSRM server (MAP_MATCH_URL).
//
// --soft: never fail. A deploy must not be broken because a map download or the build
//         failed; the matcher just stays on its fallback and the log says why.
// --force: rebuild even if data/osrm already holds a finished build.
//
// Environment: OSRM_DATA_DIR, OSRM_DATA_URL, OSRM_PBF_URL, OSRM_BUILD_THREADS (default 2).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const DEFAULT_PBF_URL = 'https://download.geofabrik.de/asia/sri-lanka-latest.osm.pbf';
const BASENAME = 'sri-lanka';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 ? argv[i + 1] : undefined;
};

const soft = flag('soft');
const dataDir = path.resolve(process.env.OSRM_DATA_DIR || path.join(__dirname, '..', 'data', 'osrm'));
const target = path.join(dataDir, `${BASENAME}.osrm`);
const marker = path.join(dataDir, 'READY.json');
const threads = String(parseInt(process.env.OSRM_BUILD_THREADS, 10) || 2);

const log = (message) => console.log(`[osrm-data] ${message}`);

function locateOsrm() {
  let pkgJson;
  try {
    pkgJson = require.resolve('@project-osrm/osrm/package.json');
  } catch {
    throw new Error('@project-osrm/osrm is not installed (its binary may not exist for this platform)');
  }
  const root = path.dirname(pkgJson);
  const bin = path.join(root, 'lib', 'binding_napi_v8');
  const exe = (name) => path.join(bin, process.platform === 'win32' ? `${name}.exe` : name);
  const tools = { extract: exe('osrm-extract'), partition: exe('osrm-partition'), customize: exe('osrm-customize') };
  for (const file of Object.values(tools)) {
    if (!fs.existsSync(file)) throw new Error(`OSRM tool missing: ${file}`);
  }
  return { tools, profile: path.join(root, 'profiles', 'car.lua') };
}

async function download(url, to) {
  log(`downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(to));
  log(`downloaded ${(fs.statSync(to).size / 1e6).toFixed(0)} MB`);
}

function run(label, file, args) {
  const started = Date.now();
  log(`${label}...`);
  const result = spawnSync(file, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status})`);
  log(`${label} done in ${Math.round((Date.now() - started) / 1000)} s`);
}

// Download a packed network (see --pack) and unpack it into dataDir.
async function installArchive(url) {
  fs.mkdirSync(dataDir, { recursive: true });
  const archive = path.join(dataDir, 'network.tar.gz');
  await download(url, archive);
  log('unpacking...');
  const result = spawnSync('tar', ['-xzf', archive, '-C', dataDir], { stdio: 'inherit' });
  fs.unlinkSync(archive);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`unpacking failed (tar exit ${result.status})`);
  if (!fs.existsSync(`${target}.mldgr`) || !fs.existsSync(marker)) {
    throw new Error('the downloaded archive does not hold a finished road network');
  }
  log(`ready: installed from ${url}`);
}

// Pack a finished network into one .tar.gz for OSRM_DATA_URL.
function pack(out) {
  if (!fs.existsSync(marker)) throw new Error(`nothing to pack: no finished network in ${dataDir}`);
  const files = ['READY.json', ...fs.readdirSync(dataDir).filter((f) => f.startsWith(`${BASENAME}.osrm`))];
  const result = spawnSync('tar', ['-czf', path.resolve(out), '-C', dataDir, ...files], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`packing failed (tar exit ${result.status})`);
  log(`packed ${files.length} files -> ${path.resolve(out)} (${(fs.statSync(out).size / 1e6).toFixed(0)} MB)`);
}

async function main() {
  if (option('pack')) {
    pack(option('pack'));
    return;
  }

  if (!flag('force') && fs.existsSync(marker) && fs.existsSync(`${target}.mldgr`)) {
    log(`already built (${marker}); use --force to rebuild`);
    return;
  }

  const archiveUrl = option('url') || process.env.OSRM_DATA_URL;
  if (archiveUrl && !option('pbf')) {
    await installArchive(archiveUrl);
    return;
  }

  const { tools, profile } = locateOsrm();
  fs.mkdirSync(dataDir, { recursive: true });

  let pbf = option('pbf');
  let downloaded = false;
  if (!pbf) {
    pbf = path.join(dataDir, `${BASENAME}.osm.pbf`);
    await download(process.env.OSRM_PBF_URL || DEFAULT_PBF_URL, pbf);
    downloaded = true;
  }

  // extract writes next to its input, so work on a copy named for the target.
  const work = path.join(dataDir, `${BASENAME}.osm.pbf`);
  if (path.resolve(pbf) !== work) fs.copyFileSync(pbf, work);

  run('extract', tools.extract, ['-p', profile, '--threads', threads, work]);
  run('partition', tools.partition, ['--threads', threads, target]);
  run('customize', tools.customize, ['--threads', threads, target]);

  // The raw download is no longer needed and is the biggest file.
  if (fs.existsSync(work)) fs.unlinkSync(work);

  const size = fs.readdirSync(dataDir)
    .filter((f) => f.startsWith(`${BASENAME}.osrm`))
    .reduce((sum, f) => sum + fs.statSync(path.join(dataDir, f)).size, 0);
  fs.writeFileSync(marker, JSON.stringify({
    builtAt: new Date().toISOString(),
    source: downloaded ? (process.env.OSRM_PBF_URL || DEFAULT_PBF_URL) : pbf,
    algorithm: 'MLD',
    bytes: size
  }, null, 2));
  log(`ready: ${(size / 1e6).toFixed(0)} MB in ${dataDir}`);
}

main().catch((error) => {
  console.error(`[osrm-data] ${soft ? 'skipped' : 'FAILED'}: ${error.message}`);
  process.exit(soft ? 0 : 1);
});
