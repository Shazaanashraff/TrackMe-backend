# ETA & TRANSIT — TrackMe Backend

Transit journey planning, Google Places proxying, and walking paths. The Google keys live here so they never ship in a client.

**Status:** `SHIPPED` — places, transit, walk, route line and **usage counting** are documented below.
The old ETA endpoints (`etaRoutes.js` / `etaController.js`, `/api/eta`) were removed on 2026-08-04
along with the old live-location model; the file name keeps "ETA" because client repos link to it.

**Consumed by:** user-app (`services/api/routes.ts`, `hooks/routes/*`, `features/route-selection/*`),
driver-app (`services/api/places.ts` — reverse geocode; currently no production caller), web-admin (none).

---

## 1. Purpose

Proxy the paid Google Maps Platform web-service APIs so the key stays server-side, and **account for
every request** so the bill can be explained. The hard constraint is cost: every endpoint below is a
paid upstream call, so each is counted in [`utils/googleApiUsage.js`](../../src/utils/googleApiUsage.js).

Custom-route recording and map matching do **not** use Google (OpenStreetMap / OSRM) — see
[`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md).

## 2. API surface

| Method | Path | Auth | Controller fn | Upstream Google calls | Usage key |
|---|---|---|---|---|---|
| `GET` | `/api/places/autocomplete` | public | `placesController.placesAutocomplete` | 1 (none if `input` < 2 chars) | `places.autocomplete` |
| `GET` | `/api/places/details` | public | `placesController.placeDetails` | 1 | `places.details` |
| `GET` | `/api/places/reverse` | public | `placesController.reverseGeocode` | 1 Geocoding, then free OSM Nominatim if Google has no answer | `geocode.reverse` |
| `GET` | `/api/transit/plan` | public | `transitController.planTransit` | **2** (default + `LESS_WALKING`) | `routes.transit` |
| `GET` | `/api/vehicle/walk` | public | `walkController.getWalkPath` | 1 | `routes.walk` |
| `GET` | `/api/vehicle/routes/:routeId/path` | `optionalAuth` | `routeGeometryController.getRoutePath` | 0 normally; **2** once for a seeded route with no stored line, then stored | `routes.path` |
| `GET` | `/api/super-admin/google-usage` | `protect` + `requireSuperAdmin` | `superAdminDiagnosticsController.getGoogleUsage` | 0 | — |

> The public endpoints are public by design (a rider picks a place before signing in) and are protected
> only by the global `apiLimiter` (600 req / 15 min per client). They are therefore the cost-abuse surface.

## 3. Key files (one job each)

- `src/utils/googleApiUsage.js` — `trackedFetch` (drop-in `fetch` that counts), `recordCacheHit`, batched flush, `summary`, `activity`.
- `src/models/GoogleApiUsage.js` — one doc per (UTC day, service): calls, failures, cacheHits, latency, per-hour and per-status counts.
- `src/controllers/superAdminDiagnosticsController.js` — the usage report and the custom-route integrity check.
- `src/middleware/rateLimiters.js` — `callerKey`, the identity shown in the "recent calls" list.
- `scripts/google-usage-report.js` — the same report in a terminal.

## 4. Data model

`GoogleApiUsage` — unique index `{day, service}`. Counters only: **no coordinates, no user ids, no URLs, no keys.**
Safe to keep indefinitely (~6 docs per day). The field is `failures`, not `errors` (`errors` is a reserved
Mongoose path); the API reports it as `errors`.

## 5. Request flow — Google usage report

1. A call site uses `trackedFetch('<service>', url, init, { req })` instead of `fetch`. It returns the real `Response`.
2. Each call increments an in-memory bucket, pushes onto a 500-entry ring buffer, and logs
   `[google-api] service=… status=… ms=…` (no URL, no key, no coordinates).
3. Buckets are written to Mongo with `$inc` every 30 s and on SIGTERM/SIGINT (best-effort; a failed write is retried next flush).
4. Where a request is answered from our own storage (`routes.path` served from memory / a stored polyline / a recorded route) the code calls `recordCacheHit`, so the report shows **calls avoided** and a cache-hit rate.
5. `GET /api/super-admin/google-usage?days=7&recent=50&window=5` flushes, then returns: totals, per-service
   (calls, errors, cache hits, hit rate, avg/max latency, estimated USD, status codes), per-day, calls per UTC hour,
   `active` (calls and distinct callers in the last N minutes — this process only), `recent` (last calls — this
   process only), and `system` (vehicles broadcasting now, custom routes and recording rides by status).

## 6. Authorization & security rules

- The usage endpoint is super-admin only (router-level `protect, requireSuperAdmin`). Managers and riders get 403, anonymous 401.
- The key is never logged, stored or returned; the report contains no coordinates (tested).
- `recent[].caller` is the verified account (`account:<role>:<id>`) or the client address (`ip:…`), **in memory only, never persisted**.

## 7. Side effects

Outbound HTTPS to `places.googleapis.com`, `maps.googleapis.com/maps/api/geocode`, `routes.googleapis.com`, and
`nominatim.openstreetmap.org` (free fallback). One Mongo upsert per (service, day) per flush.

## 8. Not visible in the API surface

- **Maps JavaScript API map loads are not counted here.** The web builds of user-app (`LiveMapScreen.web.js`, `LocationPickerMap.web.js`) and web-admin (`ManagerTrackingPage.jsx`) load Google Maps in the browser with a *browser* key; that is billed per map load and only visible in Cloud Console → APIs & Services → Metrics. Native user-app maps use `PROVIDER_DEFAULT` (Google Maps SDK on Android, free; Apple Maps on iOS).
- `estUsd` is **list price before free monthly caps** and the SKU rates are assumptions (see `SERVICES` in `googleApiUsage.js`; override with `GOOGLE_API_RATES`). The authoritative number is Cloud Console → Billing → Reports by SKU.
- The `routes.path` lazy fallback persists the polyline on first view, so each seeded route costs at most 2 calls ever.
- Counters survive a restart (they are in Mongo); `active` and `recent` do not.

## 9. Known gotchas

- A rider transit search is **2** upstream calls; the usage count is requests, not user actions.
- Reverse geocode falls back to OSM Nominatim (policy: ≤ 1 req/s, identify the app). That fallback is not counted as Google.
- user-app `ManageProfilesScreen` passes `sessionToken={`household-${Date.now()}`}`, a new token on every render, so those searches are probably billed per request, not per session. Not fixed (client change).

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/google-api-usage.test.js` | counting success/non-2xx/network error, `{ok}` stand-in, cache hits, batched flush, retry after failed write, cost + hit-rate summary, rate override, days clamp, activity window, ring-buffer cap, no URL/key/coords in log |
| Integration | `tests/integration/super-admin-diagnostics.test.js` | 401/403 on the usage endpoint; real calls through places/walk/transit are counted (transit = 2); stored route line = avoided call, zero fetches; totals survive a restart; no key/coords in the body |
| Integration | `tests/integration/places-proxy.test.js` | proxy guards, 503 no-key, no key leak, reverse name derivation |
| Unit (node --test, outside every npm script) | `tests/googleShortName.test.js` | reverse-geocode short name: road segment over a nearby address, "Road, Suburb" over a POI, no Plus Code. Run `node --test tests/googleShortName.test.js` |
| Integration | `tests/integration/transit.test.js`, `tests/integration/route-path.test.js` | transit plan; stored route line |

## 11. Change protocol

Adding or changing a Google call → use `trackedFetch` with a key in `SERVICES`, add its rate, add a row to §2, and extend the usage tests. Never `fetch` a Google URL directly.
