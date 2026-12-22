# backend — TrackMe Bus Tracking API

Express + Mongoose + Socket.IO service. Single API for **all three clients**: `user-app`
(passenger), `driver-app`, and `web-admin` (manager / super-admin).

**This file is a router, not a manual.** It gives you the shape of the service and points you at
the one doc you need. Deep detail lives in [`docs/README.md`](docs/README.md) — do not duplicate it here.

---

## Session start

1. Check claude-mem for prior context (`/mem-search <topic>`) before re-reading files.
2. Open [`docs/README.md`](docs/README.md) — the documentation map.
3. Doing feature / test / release work? Go straight to the matching guide:
   - **Adding a feature** → [`docs/processes/ADDING_A_FEATURE.md`](docs/processes/ADDING_A_FEATURE.md)
   - **Adding a test** → [`docs/testing/ADDING_A_TEST.md`](docs/testing/ADDING_A_TEST.md)
   - **Cutting a release** → [`docs/processes/RELEASING.md`](docs/processes/RELEASING.md)
   - **Working a GitHub issue** (agent routine/schedule or manual "finish up #N") →
     [`docs/processes/WORKING_AN_ISSUE.md`](docs/processes/WORKING_AN_ISSUE.md)
   - **Branch / PR / merge** → [`docs/processes/BRANCHING_AND_PRS.md`](docs/processes/BRANCHING_AND_PRS.md)
4. Before you push, update the docs your change touches (see "Every change updates its docs"
   below) and append an entry to [`docs/CHANGES.md`](docs/CHANGES.md).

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
| The whole service at a glance (stack, layers, API → module map, error rules) | [`docs/overview/ARCHITECTURE.md`](docs/overview/ARCHITECTURE.md) |
| Sign-up / login / JWT / refresh / roles | [`docs/modules/AUTH.md`](docs/modules/AUTH.md) |
| Rider profiles (a parent's children, an office's staff), household places and reads | [`docs/modules/PROFILES.md`](docs/modules/PROFILES.md) |
| Enrollment keys, joining a shuttle, approval queue, enrolment forms | [`docs/modules/ENROLLMENTS.md`](docs/modules/ENROLLMENTS.md) |
| Shuttles: vehicle/driver assignment, shuttle keys | [`docs/modules/SHUTTLES.md`](docs/modules/SHUTTLES.md) |
| Routes CRUD, stops, public lists, journey matching | [`docs/modules/ROUTES.md`](docs/modules/ROUTES.md) |
| Driver-recorded custom routes + road snapping | [`docs/modules/CUSTOM_ROUTES.md`](docs/modules/CUSTOM_ROUTES.md) |
| QR passes + boarding/attendance events | [`docs/modules/QR_ATTENDANCE.md`](docs/modules/QR_ATTENDANCE.md) |
| Socket.IO: live locations, rooms, auth, every event | [`docs/modules/REALTIME.md`](docs/modules/REALTIME.md) |
| Notifications + push delivery | [`docs/modules/NOTIFICATIONS.md`](docs/modules/NOTIFICATIONS.md) |
| Rider–driver messages, broadcasts, absences | [`docs/modules/COMMUNICATIONS.md`](docs/modules/COMMUNICATIONS.md) |
| Vehicles | [`docs/modules/BUSES.md`](docs/modules/BUSES.md) |
| Manager / super-admin accounts, fleet, vehicle requests, organizations, audit log | [`docs/modules/ADMIN.md`](docs/modules/ADMIN.md) |
| Driver accounts, driver codes, the driver's own enrollment key | [`docs/modules/DRIVER.md`](docs/modules/DRIVER.md) |
| Transit planning, places, walking paths, Google usage | [`docs/modules/ETA_TRANSIT.md`](docs/modules/ETA_TRANSIT.md) |
| Mobile app update check + super-admin release publishing | [`docs/modules/APP_RELEASES.md`](docs/modules/APP_RELEASES.md) |
| Sandbox backend + database for Developer Mode | [`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md) |
| Local setup + environment variables | [`docs/processes/SETUP.md`](docs/processes/SETUP.md) |
| Which doc to update for which change | [`docs/processes/DOCS_RULES.md`](docs/processes/DOCS_RULES.md) |
| Every test folder + the command that runs it | [`docs/testing/README.md`](docs/testing/README.md) |
| Test coverage + traceability | [`docs/testing/TESTING_GUIDE.md`](docs/testing/TESTING_GUIDE.md) |
| Shuttle migration runbook | [`docs/processes/SHUTTLE_ROLLOUT.md`](docs/processes/SHUTTLE_ROLLOUT.md) |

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
  failure cases**, plus a [`docs/testing/TESTING_GUIDE.md`](docs/testing/TESTING_GUIDE.md) row.
- **Contract changes are cross-repo.** Update the consuming app's module doc too.
- **Schema and CRUD changes must work in sandbox.** A new model, field, or endpoint ships with
  its `scripts/seed-sandbox.js` fixture updated in the same change. Any migration must be runnable
  against the sandbox database — see [`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md).

### Every change updates its docs

In the same change, update (details: [`docs/processes/DOCS_RULES.md`](docs/processes/DOCS_RULES.md)):
1. the **module doc** of every module it touches — a new module gets a new doc from
   [`docs/processes/templates/MODULE_TEMPLATE.md`](docs/processes/templates/MODULE_TEMPLATE.md)
   (and a row in the map above and in `scripts/check-docs.mjs`);
2. a **[`docs/CHANGES.md`](docs/CHANGES.md) entry** before every push;
3. a **[`docs/testing/TESTING_GUIDE.md`](docs/testing/TESTING_GUIDE.md) row** for every new or
   changed test;
4. the **[`docs/processes/`](docs/processes/) doc** when a process changes (setup, env vars,
   branching, release, deploy);
5. the **[`docs/README.md`](docs/README.md) map** when a doc is added, moved or removed.

---

## Running

```bash
npm run dev              # nodemon
npm start                # node src/server.js
npm run dev:sandbox      # nodemon against .env.sandbox — second process, :5001, own database
npm run seed:sandbox     # wipe + reseed the sandbox database (see docs/modules/SANDBOX.md)
npm test                 # node --test smoke suite (what CI runs)
npm run test:integration # jest: unit + integration (needs MONGODB_TEST_URI)
```

Two `node --test` files sit outside both commands (`tests/googleShortName.test.js`,
`tests/shuttle-assignment.integration.test.js`) — how to run them:
[`docs/testing/README.md`](docs/testing/README.md).

Seed/simulation helpers live in `scripts/` (`npm run seed:routes`, `seed:wp`,
`seed:start-journeys`, `snap:stops`, plus one-off `migrate:*` / `reconcile:*` scripts). The
scripts that used to seed demo managers/drivers/vehicles were removed — they created
`Manager`/`Driver` documents directly with no `identityId`, which the identity model (see
[`docs/modules/AUTH.md`](docs/modules/AUTH.md)) requires to log in. A replacement that goes
through `createIdentityWithProfile` has not been written yet **for the dev database** —
`scripts/seed-sandbox.js` is that replacement, but scoped to the sandbox database only (see
[`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md)).
Environment + deploy config: [`docs/processes/SETUP.md`](docs/processes/SETUP.md), `render.yaml`, and
[`docs/processes/RELEASING.md`](docs/processes/RELEASING.md).
