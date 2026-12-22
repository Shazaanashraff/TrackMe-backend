# backend — TrackMe Bus Tracking API

Express + Mongoose + Socket.IO service. Single API for **all three clients**: `user-app`
(passenger), `driver-app`, and `web-admin` (manager / super-admin).

**This file is a router, not a manual.** It gives you the shape of the service and points you at
the one doc you need. Deep detail lives in [`docs/`](docs/README.md) — do not duplicate it here.

---

## Session start

1. Check claude-mem for prior context (`/mem-search <topic>`) before re-reading files.
2. Open [`docs/README.md`](docs/README.md) — the documentation map.
3. Doing feature / test / release work? Go straight to the matching guide:
   - **Adding a feature** → [`docs/guides/ADDING_A_FEATURE.md`](docs/guides/ADDING_A_FEATURE.md)
   - **Adding a test** → [`docs/guides/ADDING_A_TEST.md`](docs/guides/ADDING_A_TEST.md)
   - **Cutting a release** → [`docs/guides/RELEASING.md`](docs/guides/RELEASING.md)
   - **Working a GitHub issue** (agent routine/schedule or manual "finish up #N") →
     [`docs/guides/WORKING_AN_ISSUE.md`](docs/guides/WORKING_AN_ISSUE.md)
4. Before you push, append an entry to [`docs/CHANGES.md`](docs/CHANGES.md).

**One-time setup per clone** (enables the pre-push docs check):
```bash
git config core.hooksPath .githooks
```

> **This service is a contract for three apps.** Changing a response shape, status code, or socket
> payload is never backend-only — update the consuming app's module doc in the same change.

---

## Where to look (the map)

| I need to… | Read |
|---|---|
| Sign-up / login / JWT / refresh / roles | [`docs/modules/AUTH.md`](docs/modules/AUTH.md) |
| Routes CRUD, geometry, stops | [`docs/modules/ROUTES.md`](docs/modules/ROUTES.md) |
| Rider profiles (a parent's children, an office's staff), household reads | [`docs/modules/PROFILES.md`](docs/modules/PROFILES.md) |
| Driver-recorded custom routes + road snapping | [`docs/modules/CUSTOM_ROUTES.md`](docs/modules/CUSTOM_ROUTES.md) |
| QR passes + boarding/attendance events | [`docs/modules/QR_ATTENDANCE.md`](docs/modules/QR_ATTENDANCE.md) |
| Socket.IO: live locations, rooms, auth | [`docs/modules/REALTIME.md`](docs/modules/REALTIME.md) |
| Notifications + push delivery | [`docs/modules/NOTIFICATIONS.md`](docs/modules/NOTIFICATIONS.md) |
| Rider–driver messages, broadcasts, absences | [`docs/modules/COMMUNICATIONS.md`](docs/modules/COMMUNICATIONS.md) |
| Vehicles | [`docs/modules/BUSES.md`](docs/modules/BUSES.md) |
| Manager / super-admin accounts, shuttles, enrolment approvals, audit log | [`docs/modules/ADMIN.md`](docs/modules/ADMIN.md) |
| Driver accounts, enrollment key | [`docs/modules/DRIVER.md`](docs/modules/DRIVER.md) |
| Transit planning, places, walking paths, Google usage | [`docs/modules/ETA_TRANSIT.md`](docs/modules/ETA_TRANSIT.md) |
| Mobile app update check + super-admin release publishing | [`docs/modules/APP_RELEASES.md`](docs/modules/APP_RELEASES.md) |
| Sandbox backend + database for Developer Mode | [`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md) |
| Test coverage + traceability | [`docs/TESTING_GUIDE.md`](docs/TESTING_GUIDE.md) |
| What triggers a doc/test update | [`docs/QA_UPDATE_TRIGGERS.md`](docs/QA_UPDATE_TRIGGERS.md) |

---

## Architecture at a glance

```
src/
  server.js         Express app + HTTP server + Socket.IO. Mounts every /api/* router,
                    sets app.set('io', io) so controllers emit without importing io.
  config/db.js      Mongo connection (non-blocking startup).
  routes/*Routes.js Route tables only — path + middleware + controller fn.
  middleware/
    auth.js         protect, optionalAuth, requireRoles, requireDriver, requireUser,
                    requireManagerOrAbove, requireManager, requireSuperAdmin,
                    requireOwnProfile, requirePrimaryProfile
    validators.js   Request validation
    rateLimiters.js, emailRateLimiter.js   HTTP + per-email limits
    errorHandler.js Central error → HTTP mapping
  controllers/      Request handling + orchestration (30 controllers, grouped by domain)
  models/           Mongoose schemas (25 models; shared/ holds the common account fields)
  services/         Background work: communications dispatcher, account-deletion sweeper,
                    stop-arrival notifier, push delivery
  socket/
    socketHandler.js  Connection auth, QR-attendance rooms (join-route / leave-route)
    liveTracking.js   Driver GPS in, vehicle:* and shuttle:* fan-out, staleness sweep
  utils/            accountRegistry + identityRegistry, tokens, sessions, qrToken, enrollmentKey,
                    roadSnap + mapMatch/, geo, pushHelper, notificationHelper,
                    vehicleOrganization, ensureSuperAdminAccount, …
```

### Mounted API surface (`server.js`)

`/api/auth` · `/api/vehicle` · `/api/routes` · `/api/notifications` · `/api/conversations`
· `/api/absences` · `/api/enrollments` · `/api/profiles` · `/api/riders`
· `/api/students` (old-client alias) · `/api/household/places` · `/api/super-admin`
· `/api/manager` · `/api/places` · `/api/transit` · `/api/qr`
· `/api/attendance` · `/api/app-releases` · `/api/driver` (boarding, custom-routes,
messages, enrollment key). Health: `GET /health`, readiness: `GET /ready`.
There is no bookings, vehicle-review or driver trip-history API: all three were removed on
2026-12-22 because no app called them (see [`docs/CHANGES.md`](docs/CHANGES.md)).

### One login, four role collections

A person's login is an `Identity` (email + password). Their role profiles live in four separate
collections — `User` (riders; one identity may hold several rider profiles), `Driver`, `Manager`,
`SuperAdmin` — linked by `identityId` and resolved through `utils/accountRegistry.js`
(`findAccountById`) and `utils/identityRegistry.js`. `protect` uses them to hydrate `req.user`
regardless of account type — see [`docs/modules/AUTH.md`](docs/modules/AUTH.md).

---

## The non-negotiables

- **Routes contain no business logic.** route → middleware → controller → model.
- **Authorization is server-side, always.** A client hiding a control is UX, not security.
  Every manager endpoint must scope to the caller's own resources.
- **No untested code.** Behaviour changes ship with integration tests **including the authz
  failure cases**, plus a [`docs/TESTING_GUIDE.md`](docs/TESTING_GUIDE.md) row.
- **No undocumented module.** Update the [`docs/modules/`](docs/modules/) doc, starting from
  [`docs/guides/_MODULE_TEMPLATE.md`](docs/guides/_MODULE_TEMPLATE.md).
- **Contract changes are cross-repo.** Update the consuming app's module doc too.
- **Schema and CRUD changes must work in sandbox.** A new model, field, or endpoint ships with
  its `scripts/seed-sandbox.js` fixture updated in the same change. Any migration must be runnable
  against the sandbox database — see [`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md).
- **Log the session.** Append to [`docs/CHANGES.md`](docs/CHANGES.md) before every push.

---

## Running

```bash
npm run dev              # nodemon
npm start                # node src/server.js
npm run dev:sandbox      # nodemon against .env.sandbox — second process, :5001, own database
npm run seed:sandbox     # wipe + reseed the sandbox database (see docs/modules/SANDBOX.md)
npm test                 # node --test smoke suite
npm run test:integration # jest integration suite
```

Seed/simulation helpers live in `scripts/` (`npm run seed:routes`, `seed:wp`,
`seed:start-journeys`, `snap:stops`, plus one-off `migrate:*` / `reconcile:*` scripts). The
scripts that used to seed demo managers/drivers/vehicles were removed — they created
`Manager`/`Driver` documents directly with no `identityId`, which the identity model (see
[`docs/modules/AUTH.md`](docs/modules/AUTH.md)) requires to log in. A replacement that goes
through `createIdentityWithProfile` has not been written yet **for the dev database** —
`scripts/seed-sandbox.js` is that replacement, but scoped to the sandbox database only (see
[`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md)).
Environment + deploy config: [`SETUP.md`](SETUP.md), `render.yaml`, and
[`docs/guides/RELEASING.md`](docs/guides/RELEASING.md).
