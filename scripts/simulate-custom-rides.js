#!/usr/bin/env node
// Record custom-route rides without driving: log in as a driver and upload N simulated rides
// (noisy GPS along a real road) to POST /api/driver/custom-routes/runs, exactly as the driver
// app does when a ride ends.
//
// Needs the driver's vehicle to be on a custom route that is still RECORDING.
//
// Usage:
//   DRIVER_ID=DRV-XXXX-XXXX DRIVER_PASSWORD=... node scripts/simulate-custom-rides.js \
//     [--rides 3] [--from lat,lng] [--to lat,lng] [--api http://localhost:5000] [--seed 11]
//     [--stops "Name A,Name B,Name C"]
//
// The road comes from OSRM (MAP_MATCH_URL, default the public demo server) - development only.

const geo = require('../src/utils/geo');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const point = (text) => {
  const [lat, lng] = text.split(',').map(Number);
  return { lat, lng };
};

const API = arg('api', 'http://localhost:5000').replace(/\/$/, '');
const OSRM = (process.env.MAP_MATCH_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const RIDES = Number(arg('rides', 3));
// Bambalapitiya -> Fort along Galle Road, about 5 km.
const FROM = point(arg('from', '6.8905,79.8553'));
const TO = point(arg('to', '6.9344,79.8428'));
const STOP_NAMES = arg('stops', 'Bambalapitiya,Kollupitiya,Galle Face,Fort').split(',').map((s) => s.trim());
let seed = Number(arg('seed', 11));

const { DRIVER_ID, DRIVER_PASSWORD } = process.env;
if (!DRIVER_ID || !DRIVER_PASSWORD) {
  console.error('Set DRIVER_ID and DRIVER_PASSWORD in the environment.');
  process.exit(1);
}

const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const M = 111320;
const lngScale = (lat) => Math.cos((lat * Math.PI) / 180);
const jitter = (p, metres) => ({
  lat: p.lat + (gauss() * metres) / M,
  lng: p.lng + (gauss() * metres) / (M * lngScale(p.lat))
});

async function json(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options?.method || 'GET'} ${url} -> ${res.status} ${body.message || ''}`);
  return body;
}

async function drivableRoad() {
  const url = `${OSRM}/route/v1/driving/${FROM.lng},${FROM.lat};${TO.lng},${TO.lat}?geometries=geojson&overview=full`;
  const body = await json(url);
  if (body.code !== 'Ok') throw new Error(`route: ${body.code}`);
  return body.routes[0].geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
}

// One ride: a fix every ~15 m with phone-like error, one per second at ~54 km/h... close enough.
function simulateRide(road, rideIndex) {
  const spaced = geo.resamplePolyline(road, 15);
  const startedAt = Date.now() - (RIDES - rideIndex) * 86_400_000; // one ride per "day"
  let biasN = 0;
  let biasE = 0;
  const points = spaced.map((p, i) => {
    biasN = biasN * 0.97 + gauss() * 0.7;
    biasE = biasE * 0.97 + gauss() * 0.7;
    return {
      lat: p.lat + (gauss() * 3 + biasN) / M,
      lng: p.lng + (gauss() * 3 + biasE) / (M * lngScale(p.lat)),
      t: startedAt + i * 1000,
      acc: Math.round(5 + rnd() * 10)
    };
  });
  // The driver taps "Add stop" at evenly spaced places along the road and names each one.
  const stops = STOP_NAMES.map((name, k) => {
    const idx = Math.round(((k + 0.5) / STOP_NAMES.length) * (spaced.length - 1));
    return { ...jitter(spaced[idx], 3), t: startedAt + idx * 1000, name };
  });
  return { points, stops, startedAt, endedAt: startedAt + points.length * 1000 };
}

(async () => {
  const login = await json(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: DRIVER_ID, password: DRIVER_PASSWORD })
  });
  const auth = { authorization: `Bearer ${login.accessToken}`, 'content-type': 'application/json' };

  const current = await json(`${API}/api/driver/custom-routes/current`, { headers: auth });
  if (!current.data) throw new Error('This driver is not on a custom route');
  console.log(`Route ${current.data.routeId}: ${current.data.status}, ${current.data.acceptedRuns}/${current.data.requiredRuns} rides`);
  if (current.data.status !== 'RECORDING') throw new Error(`Route is ${current.data.status}, not RECORDING`);

  const road = await drivableRoad();
  const remaining = Math.min(RIDES, current.data.requiredRuns - current.data.acceptedRuns);
  console.log(`Road: ${road.length} points. Submitting ${remaining} ride(s).`);

  for (let i = 0; i < remaining; i += 1) {
    const ride = simulateRide(road, i);
    const clientRunId = `sim-${Date.now()}-${i}`;
    // eslint-disable-next-line no-await-in-loop
    const res = await json(`${API}/api/driver/custom-routes/runs`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ clientRunId, ...ride })
    });
    console.log(`Ride ${i + 1}: ${res.data.run.status}${res.data.run.rejectReason ? ` (${res.data.run.rejectReason})` : ''}`
      + ` | route ${res.data.route.status} ${res.data.route.acceptedRuns}/${res.data.route.requiredRuns}`);
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
