# Architecture — TrackMe backend

How the API fits together. Per-feature detail lives in the [module docs](../modules/); this page
is the map and the cross-cutting rules.

## What it is

One Express + Mongoose + Socket.IO service, deployed on Render (`render.yaml`, service
`bus-tracking-backend`), backed by MongoDB. It is the only API for three clients:

| Client | Repo | Uses |
|---|---|---|
| Passenger app (`user-app`) | [TrackMe-UserApp](https://github.com/Shazaanashraff/TrackMe-UserApp) | sign-in, riders, routes, enrolment, live map, QR pass, notifications, messages |
| Driver app (`driver-app`) | [TrackMe-DriverApp](https://github.com/Shazaanashraff/TrackMe-DriverApp) | sign-in by driver code, GPS broadcast, QR scanning, custom-route recording, rider messages |
| Web admin (`web-admin`) | [TrackMe-WebAdmin](https://github.com/Shazaanashraff/TrackMe-WebAdmin) | manager and super-admin portal: fleet, drivers, routes, shuttles, approvals, live map |

**Stack:** Node 20, Express 4, Mongoose 8, Socket.IO 4, `jsonwebtoken`, `bcryptjs`,
`express-validator`, `helmet`, `compression`, `express-rate-limit`, `expo-server-sdk` (push),
Resend / `nodemailer` (mail), `google-auth-library` (Google sign-in). Tests: `node --test`, Jest,
supertest, `mongodb-memory-server` ([`../testing/README.md`](../testing/README.md)).

## Folder map

```
src/
  server.js           Express app + HTTP server + Socket.IO; mounts every /api/* router,
                      app.set('io', io); /health and /ready; starts background services
  config/db.js        Mongo connection (non-blocking startup)
  routes/             *Routes.js — path + middleware + controller function, nothing else
  middleware/         auth (protect, role guards, profile guards), validators, rateLimiters,
                      emailRateLimiter, errorHandler
  controllers/        request handling + orchestration, grouped by domain
  models/             Mongoose schemas; shared/ holds the common account fields + password plugin
  services/           background work: communications dispatcher + push loop, account-deletion
                      sweeper, stop-arrival notifier
  socket/             socketHandler (auth, rooms, QR attendance), liveTracking (driver GPS in,
                      vehicle:* / shuttle:* out, staleness sweep)
  utils/              pure helpers: account/identity registries, tokens, sessions, keys, geo,
                      map matching, push, notifications, organizations, …
scripts/              seeds, migrations (dry run by default), diagnostics, check-docs.mjs
tests/                unit/, integration/ (+ ws/), smoke and two node --test files
docs/                 this documentation (map: ../README.md)
```

## Layers

**route → middleware → controller → model.** Routes hold no business logic. Validation runs in
`middleware/validators.js` + `handleValidationErrors`; guards come from `middleware/auth.js`.
Controllers emit socket events through `req.app.get('io')`, never by importing `io`. Pure logic
(crypto, geo, keys) lives in `utils/`. Invariants that must hold under concurrency are Mongoose
indexes (unique / partial unique), not controller checks alone.

## Mounted API surface

| Prefix | Module doc |
|---|---|
| `/api/auth` | [AUTH](../modules/AUTH.md) |
| `/api/profiles`, `/api/riders`, `/api/students` (alias), `/api/household/places` | [PROFILES](../modules/PROFILES.md) |
| `/api/enrollments` | [ENROLLMENTS](../modules/ENROLLMENTS.md) |
| `/api/routes` | [ROUTES](../modules/ROUTES.md) |
| `/api/vehicle` | [BUSES](../modules/BUSES.md), [ROUTES](../modules/ROUTES.md), [ETA_TRANSIT](../modules/ETA_TRANSIT.md) |
| `/api/manager` | [ADMIN](../modules/ADMIN.md), [SHUTTLES](../modules/SHUTTLES.md), [ENROLLMENTS](../modules/ENROLLMENTS.md), [CUSTOM_ROUTES](../modules/CUSTOM_ROUTES.md), [QR_ATTENDANCE](../modules/QR_ATTENDANCE.md) |
| `/api/super-admin` | [ADMIN](../modules/ADMIN.md) |
| `/api/driver` (account key, boarding, custom routes, riders, absences, announcements) | [DRIVER](../modules/DRIVER.md), [QR_ATTENDANCE](../modules/QR_ATTENDANCE.md), [CUSTOM_ROUTES](../modules/CUSTOM_ROUTES.md), [COMMUNICATIONS](../modules/COMMUNICATIONS.md) |
| `/api/conversations`, `/api/absences` | [COMMUNICATIONS](../modules/COMMUNICATIONS.md) |
| `/api/notifications` | [NOTIFICATIONS](../modules/NOTIFICATIONS.md) |
| `/api/qr`, `/api/attendance` | [QR_ATTENDANCE](../modules/QR_ATTENDANCE.md) |
| `/api/places`, `/api/transit` | [ETA_TRANSIT](../modules/ETA_TRANSIT.md) |
| `/api/app-releases` | [APP_RELEASES](../modules/APP_RELEASES.md) |
| Socket.IO | [REALTIME](../modules/REALTIME.md) |
| `GET /health`, `GET /ready` | [SANDBOX](../modules/SANDBOX.md) (`mode`, `dbName`) |

## One login, four role collections

A login is an `Identity` (email + password). Role profiles live in `User` (riders; one identity
may hold several rider profiles), `Driver`, `Manager` and `SuperAdmin`, linked by `identityId`
and resolved by `utils/accountRegistry.js` and `utils/identityRegistry.js`. `protect` uses them
to load `req.user` for any account type. Roles on the token: `user`, `driver`, `admin` (manager),
`super-admin`. Details: [AUTH](../modules/AUTH.md), [PROFILES](../modules/PROFILES.md); the
rider-identity decision: [`parent-student-profiles.md`](parent-student-profiles.md) and
[`adr/`](adr/).

## Cross-cutting rules

- **Errors.** Every failure is `{ success: false, message, code? }`. Validation failures are 400
  with `errors: [{ field, message }]`. `middleware/errorHandler.js` maps Mongoose validation and
  cast errors to 400 and masks unexpected 500 messages in production; an `ApiError` (status < 500)
  keeps its message. Ownership failures on probe-able ids answer 404, not 403.
- **Envelopes.** Successes are `{ success: true, data, … }`; lists add `count` (page length) and,
  when the caller asks for a page, `pagination`.
- **Rate limits.** `apiLimiter` on `/api/*` (per account, else per client address; 600 / 15 min by
  default), `authLimiter` on `/api/auth` (per address; 100 / 15 min), plus per-email / per-identifier
  limiters inside the auth routes (`emailRateLimiter.js`). Limits are env-tunable.
- **Authorization is server-side.** Manager endpoints scope to the caller; socket subscriptions
  are authorized separately from REST ([REALTIME](../modules/REALTIME.md)).
- **Contracts.** A response shape, status code or socket payload change is never backend-only:
  update the consuming app's module doc in the same change. Prefer additive changes; old mobile
  builds stay installed.
- **Sandbox.** Every model / field / endpoint change keeps `scripts/seed-sandbox.js` working
  ([SANDBOX](../modules/SANDBOX.md)).

## Background work (started in `server.js`)

| Service | What |
|---|---|
| `services/communications.startDispatcher` | message / absence / broadcast delivery passes + push loop |
| `services/accountDeletion.startDeletionSweeper` | purges accounts whose deletion grace period ended |
| `utils/liveVehicles` sweeper (`socket/socketHandler.js`) | marks vehicles offline when GPS goes stale |
| `services/stopArrivalNotifier` | custom-route stop arrival / departure alerts |
| `utils/ensureSuperAdminAccount` | creates the first super-admin from env on boot, if none |

## Removed features

Kept here so a search finds them; details in git history and [`../CHANGES.md`](../CHANGES.md):
private routes / room keys (2026-08-04), the old ETA endpoints (2026-08-04), driver earnings
(2026-08-07), and on 2026-12-22 seat bookings, vehicle reviews, driver trip history, manager
invite links and four unused reads ([ADMIN](../modules/ADMIN.md) §8, [BUSES](../modules/BUSES.md),
[DRIVER](../modules/DRIVER.md)).
