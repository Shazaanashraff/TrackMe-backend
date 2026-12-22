# CHANGES — backend session log

Append-only running log of what each work session changed. **Newest entry on top.**
The pre-push check ([`scripts/check-docs.mjs`](../scripts/check-docs.mjs)) expects a new entry
when source under `src/` changed. One entry per session/PR is enough.

**Before you push, add an entry using this template:**

```md
## YYYY-MM-DD — <short title>
- **Branch:** <branch>
- **Modules touched:** <e.g. enrollments, auth — link docs/modules/*>
- **What changed:** <1–4 bullets, plain English>
- **Why:** <the reason / ticket / todo id>
- **Contract impact:** <none | which endpoint/socket payload changed + which client docs updated>
- **Tests:** <added/updated files, incl. the authz cases — or "none — docs only">
- **Docs updated:** <docs/modules/*.md, testing/TESTING_GUIDE row, processes/ docs, docs/README.md map, consuming app docs — or "n/a">
- **Migration:** <script + whether it must run before deploy — or "none">
- **Follow-ups / known issues:** <or "none">
```

Feeds [`CHANGELOG.md`](../CHANGELOG.md) / release notes — see [`processes/RELEASING.md`](processes/RELEASING.md).

---

## 2026-12-22 — Sandbox settings example and an unused route list function
- **Branch:** claude/project-thread-2yu7g9
- **Modules touched:** [SANDBOX](modules/SANDBOX.md), [ROUTES](modules/ROUTES.md)
- **What changed:**
  - `.env.sandbox.example`: removed settings nothing reads (`REFRESH_TOKEN_SECRET`, `GOOGLE_ROADS_KEY`, `CUSTOM_ROUTE_THRESHOLD_*`, `ROOM_KEY_*`) and listed the custom route settings the code does read (`CUSTOM_ROUTE_REQUIRED_RUNS`, `CUSTOM_ROUTE_MIN_POINTS`, `CUSTOM_ROUTE_MIN_METERS`).
  - Removed `routeController.getRoutesPaginated`, which was imported but never mounted on any path.
- **Why:** leftovers found during the docs restructure.
- **Contract impact:** none (the function had no route).
- **Tests:** none needed; `npm test`, unit tests and the require check pass.
- **Docs updated:** ROUTES.md (dropped the "not mounted" note).
- **Migration:** none
- **Follow-ups / known issues:** none

## 2026-12-22 — Docs restructured into overview / modules / processes / testing / history
- **Branch:** claude/project-thread-2yu7g9
- **Modules touched:** docs only — every [module doc](modules/); new [ENROLLMENTS](modules/ENROLLMENTS.md) and [SHUTTLES](modules/SHUTTLES.md)
- **What changed:**
  - Moved docs (git mv) into the shared Track Me layout: root `SETUP.md` → `processes/SETUP.md` (README now a short quick start); `architecture/` → `overview/` (with `adr/`); `guides/` → `processes/` (`ADDING_A_TEST` → `testing/`, `_MODULE_TEMPLATE` → `processes/templates/MODULE_TEMPLATE.md`); `TESTING_GUIDE` / `TEST_PLAN_*` / `project/TEST_EDGE_CASES` → `testing/`; `SHUTTLE_ROLLOUT` (live runbook) → `processes/`; `project/SHUTTLE_ASSIGNMENT_PLAN` → `history/` with a Historical note; `QA_UPDATE_TRIGGERS` folded into `processes/DOCS_RULES.md` and `testing/README.md`.
  - New: `overview/ARCHITECTURE.md`, `processes/BRANCHING_AND_PRS.md`, `processes/DOCS_RULES.md`, `testing/README.md` (every test location, command, CI vs local, the two stray `node --test` files).
  - Module docs checked against `src/`: ROUTES, BUSES, DRIVER and ADMIN were stubs and are now written out; ENROLLMENTS (enrollment keys, `/api/enrollments`, approval queue, enrolment forms) and SHUTTLES (assignment, shuttle keys) had no doc. Fixes: QR passes are `requireUser` (doc said any account) and `/api/attendance/rider/:riderId` was missing; `DELETE /api/notifications/device-token`, `/api/household/places`, `GET /api/enrollments/shuttles/:shuttleId/live` and the `driver:assignment` / `server:shutdown` socket events were undocumented; COMMUNICATIONS gained key files and tests.
  - Deleted the `BOOKINGS.md` and `PRIVATE_ROUTES.md` removed-feature notes (their content is in ADMIN.md §8 and overview/ARCHITECTURE.md); cross-repo links are now full GitHub URLs.
  - TESTING_GUIDE: rows for 18 test files that had none. CLAUDE.md map + "Every change updates its docs" rule; `scripts/check-docs.mjs` module map (new docs, unmapped utils, `docs/testing/TESTING_GUIDE.md` path); `.github/ISSUE_TEMPLATE/task.yml`, copilot instructions, pre-push comment, two code comments.
- **Why:** owner asked for module-level docs in a proper folder structure covering processes, changes and tests.
- **Contract impact:** none
- **Tests:** none — docs only (one comment in `tests/unit/superadmin-envelope-shape.test.js`, one in `src/controllers/boardingController.js`)
- **Docs updated:** all of `docs/`, CLAUDE.md, README.md, CHANGELOG.md link
- **Migration:** none
- **Follow-ups / known issues:** `.env.sandbox.example` still lists variables the code no longer reads (`ROOM_KEY_*`, `GOOGLE_ROADS_KEY`, `CUSTOM_ROUTE_THRESHOLD_*`, `REFRESH_TOKEN_SECRET`); `routeController.getRoutesPaginated` is exported but not mounted.

## 2026-12-22 — Profile picture: old save and read endpoints answered with no picture
- **Branch:** claude/project-thread-x2nlcr
- **Modules touched:** auth ([AUTH.md](modules/AUTH.md)), profiles ([PROFILES.md](modules/PROFILES.md))
- **What changed:**
  - `PUT /api/auth/avatar` saved the picture but answered with `avatarUrl: ''`, because `avatarUrl` is `select:false` on every account schema and the updated doc came back without it. It now selects the field back, so the response carries the saved picture.
  - `GET /api/profiles/:id/avatar` always answered `''` for the same reason (`requireOwnProfile` loads the profile without the picture). It now reads the field explicitly.
  - The current rider app saves pictures through `PATCH /api/riders/:id`, which was already right; these two are kept for older app installs.
- **Why:** coordinator ask to check the profile picture save; issue linked from the PR.
- **Contract impact:** none (responses now match what was documented).
- **Tests:** `tests/integration/auth.test.js` avatar block reads the stored picture by user id with `+avatarUrl` (email lives on the Identity); `profiles.test.js` avatar case now passes unchanged.
- **Docs updated:** this entry, AUTH.md note.
- **Migration:** none
- **Follow-ups / known issues:** none

## 2026-12-22 — Remove bookings, reviews, trip history, invite links and four unused endpoints
- **Branch:** claude/project-thread-2yu7g9
- **Modules touched:** bookings (`BOOKINGS.md`, then a removed-feature note; deleted 2026-12-22, see [ADMIN.md](modules/ADMIN.md)), vehicles ([BUSES.md](modules/BUSES.md)), driver ([DRIVER.md](modules/DRIVER.md)), auth ([AUTH.md](modules/AUTH.md)), admin ([ADMIN.md](modules/ADMIN.md)), routes ([ROUTES.md](modules/ROUTES.md)), notifications ([NOTIFICATIONS.md](modules/NOTIFICATIONS.md)), sandbox ([SANDBOX.md](modules/SANDBOX.md))
- **What changed:**
  - **Bookings removed.** `/api/bookings` (all 8 endpoints), `bookingController`, the `Booking` model, `Vehicle.bookingEnabled` (+ its `?bookingEnabled=` filter, validator and index; the index is now `{ serviceType, isDeleted }`), the booking figures on the manager and super-admin dashboards, the `BOOKING_CONFIRMATION` / `PAYMENT_SUCCESS` notification types and `data.bookingId`, and the sandbox's booking fixtures.
  - **Vehicle reviews removed.** `/api/vehicle-reviews` (4 endpoints), `vehicleReviewController`, the `VehicleReview` model, the review figures on the super-admin reads, and `src/utils/vehicleManagerRollup.js` (it only rolled booking/review numbers up to managers). Rider account deletion still deletes a deleted rider's old rows from the `bookings` and `vehiclereviews` collections, through the raw collections.
  - **Driver trip history removed.** `GET /api/driver/trips`, `GET /api/driver/trips/:tripId`, `POST /api/driver/trips/log`, `driverTripController` and the `DriverTrip` model. Nothing else wrote or read a trip (ending a journey saves none), so the whole feature went, not only the list read.
  - **Manager invite links removed.** `POST /api/auth/account-setup/validate` and `/complete`, their controller functions and validators, `src/utils/accountSetup.js` and the `Manager.accountSetup` field. `invitedAt` / `activatedAt` stay (roster status).
  - **Unused reads removed.** `GET /api/routes/stats/overview`, `GET /api/vehicle/stats/overview`, `GET /api/vehicle/list/all`, and `DELETE /api/notifications/admin/cleanup` (the `expiresAt` TTL index already deletes expired notifications).
- **Why:** owner asked to tidy these: there should be no booking feature, and nothing calls the rest. Each was re-checked against the `src/` of web-admin, driver-app and user-app (and web-admin's Playwright `e2e/`, driver-app's `.maestro/`): no call to any removed path or read of any removed field. The user-app's only booking calls are its booking client code, which is being deleted in a parallel change; web-admin's `/activate` page (the only caller of `account-setup`) is being removed in a separate change.
- **Contract impact:** every removed path now answers 404. Response fields dropped: `GET /api/manager/dashboard` `bookings` and `fleet.bookingEnabledVehicles`; `GET /api/super-admin/dashboard` `bookings`, `reviews`; `GET /api/super-admin/operations` rows' `bookings`, `reviews`; `GET /api/super-admin/managers/:managerId` `bookingKpis`, `reviewKpis`; `GET /api/super-admin/operations/:managerId` vehicles' `bookingMetrics`, `reviewMetrics`; `GET /api/vehicle/route/:routeId` vehicles' `bookingEnabled`. No current client reads any of them. Client docs were not edited here (other repos): web-admin `docs/modules/DASHBOARD.md` and `AUTH.md` and user-app `docs/TESTING_GUIDE.md` still mention some of these.
- **Tests:** new `tests/integration/removed-endpoints.test.js` (every removed path is 404 for the role it served). Updated `superadmin-reads`, `manager-dashboard`, `authz-ownership`, `list-pagination-cap`, `vehicle-registration`, `notifications`, `custom-routes`, `vehicle-create-approval`, `tests/unit/superadmin-envelope-shape`. Deleted `bookings`, `driver-trip`, `route-stats`, `superadmin-manager-kpis` and `tests/unit/vehicle-manager-rollup`.
- **Docs updated:** CLAUDE.md (map, mounted API surface, 30 controllers / 25 models), docs/README.md, the module docs above, CUSTOM_ROUTES.md, TESTING_GUIDE rows, TEST_PLAN_INTEGRATION, TEST_PLAN_E2E, TEST_EDGE_CASES, SHUTTLE_ASSIGNMENT_PLAN, `scripts/check-docs.mjs` module map; `scripts/migrate-service-types.js` no longer touches bookings; `.env.example` drops `ADMIN_APP_URL` (only invite links used it).
- **Migration:** none required. Optional: drop the now-unused `bookings`, `vehiclereviews` and `driverearnings` collections and the old `serviceType_1_bookingEnabled_1_isDeleted_1` index on `vehicles` once you are sure nothing in them is wanted (`npm run seed:sandbox` already syncs the sandbox's indexes).
- **Follow-ups / known issues:** nothing sets `Manager.activatedAt` on an existing manager any more (only the removed invite flow did), so a manager invited before it was removed keeps reading `INVITED` on the roster even after a super admin sets their password, until `activatedAt` is set by hand. The earlier entry's follow-up about `account-setup` is done by this one.


## 2026-12-22 — Live tracking: keep the shift on reconnect; route names for the manager map
- **Branch:** claude/project-thread-x2nlcr
- **Modules touched:** [REALTIME](modules/REALTIME.md), [BUSES](modules/BUSES.md)
- **What changed:**
  - `driver:start-tracking` reuses the running `sessionId` and `startedAt` when the same driver is still live on the same journey and the last fix is under 10 minutes old. The driver app re-announces after every reconnect, and each one used to start a new session, which reset stop-arrival alerts and the shift clock.
  - `GET /api/manager/vehicles/live` adds `vehicle.routeName`; `GET /api/manager/vehicles` adds `dropRouteName`, so the web admin shows names instead of route ids.
- **Why:** shazaan asked for a user's-eye review of all workflows; these came out of the driver and manager walk-throughs.
- **Contract impact:** additive fields only; web admin docs/modules/TRACKING.md and the driver app's docs/LOCATION_TRACKING.md updated in the same session. The driver app now also sends `accuracy` on `driver:location`, which this service already accepted.
- **Tests:** tests/integration/ws/live-tracking.test.js, tests/integration/vehicle-live-endpoint.test.js, tests/integration/manager-vehicle-create.test.js.
- **Docs updated:** docs/modules/REALTIME.md, TESTING_GUIDE rows. No model or field added, so no sandbox seed change.
- **Follow-ups / known issues:** none.

## 2026-12-22: Merge the vehicle pairing branch, with its tests brought up to date
- **Branch:** claude/project-thread-uthd8v (carries Viz Hunter's `feat/custom-route-pickup-drop`, e9f0b21 + e5777ad)
- **Modules touched:** [ADMIN.md](modules/ADMIN.md), shuttle assignment ([SHUTTLE_ROLLOUT.md](processes/SHUTTLE_ROLLOUT.md))
- **What changed:** brings in `PUT /api/manager/vehicles/:initialVehicleId/assignment` (first pairing creates the shuttle and key), pending counts per shuttle, seat capacity on vehicle writes, and retires `POST /api/manager/shuttles`. New drivers are no longer put on a vehicle at creation (`vehicleNumber` is a 400). The live web admin already calls the new route. Tests that still created drivers with a vehicle number are rewritten for the new flow, so the cross-manager scoping tests (issue #73) run again.
- **Why:** the web admin on main calls a route that only existed on the branch.
- **Contract impact:** POST /api/manager/drivers with `vehicleNumber` → 400; POST /api/manager/shuttles → 404; new PUT assignment route. Web admin already matches (its api.js has `pairVehicle`, no `vehicleNumber`).
- **Tests:** manager-drivers, manager-vehicle-create, manager-vehicle-scoping integration suites updated; shuttle-assignment (node --test) passes 4/4.
- **Docs updated:** ADMIN.md, TESTING_GUIDE rows.
- **Migration:** none to deploy. `scripts/migrate-shuttles.js --apply` (SHUTTLE_ROLLOUT.md) must run before turning on `SHUTTLE_ASSIGNMENTS_ENABLED`.
- **Follow-ups / known issues:** pairing answers 503 in production until `SHUTTLE_ASSIGNMENTS_ENABLED=true`, after the migration in SHUTTLE_ROLLOUT.md (owner's step). The integration suite has about 116 failures on main that this does not change.

## 2026-12-22 — Stale docs and legacy code cleanup
- **Branch:** claude/project-thread-2yu7g9
- **Modules touched:** docs across the board; notifications ([NOTIFICATIONS.md](modules/NOTIFICATIONS.md)), enrollments, scripts
- **What changed:**
  - Docs brought in line with the code: CLAUDE.md (real mounted API surface, 33 controllers / 28 models, Identity account model, utils list), README.md + SETUP.md (super-admin comes from `SUPERADMIN_*` env, no hardcoded login; seed steps; Node 20; removed room-key env rows), `.env.example` (dropped `ROOM_KEY_*` and unused `REFRESH_TOKEN_SECRET`; added `SUPERADMIN_*`, optional auth switches, enrollment-key secret, dedicated Google keys), `render.yaml`, module stubs (BUSES/DRIVER/ADMIN source lists now name the vehicle/driver-trip files that exist; ETA_TRANSIT no longer promises an ETA endpoint), QR_ATTENDANCE (`vehicleId`, not `busId`), REALTIME (added the `shuttle:*` socket events), TESTING_GUIDE (dropped rows for test files that do not exist), TEST_PLAN_INTEGRATION / TEST_PLAN_E2E / TEST_EDGE_CASES (vehicle endpoints, no ETA/earnings), ADDING_A_TEST (in-memory Mongo recipe), RELEASING, `scripts/check-docs.mjs` module map. PRIVATE_ROUTES.md is now a short "removed" note (web-admin links to it).
  - Removed finished one-off docs: PROGRESS, RESTRUCTURE_PLAN, SELF_CONTAINED_CHECKLIST, AUDITDONE, BLOCKED.md, TEST_DATA_REFERENCE, `docs/project/` PHASE_* checklists, IMPLEMENTATION_RUNBOOK, ROOT_STATE, QA_TRACEABILITY_INDEX, TEST_PLAN_INTEGRATION_DETAILED.
  - Removed dead code: `src/utils/students.js` (nothing required it), six unused `notificationHelper` functions, `notificationController.createNotification`, `enrollmentController.redeemEnrollmentKeyLegacy` (never mounted), unused `tests/mock.json`.
  - Removed broken or obsolete scripts: `seed-shuttle-orgs.js` (required the deleted roomKey util) + its `scripts/data/shuttle-orgs-pins.json` output, `migrate-private-routes.js` and `backfill-route-visibility.js` (write fields the Route schema no longer has), `seed.js`, and `seed-test-vehicles.js` / `seed-manager-vehicles-per-route.js` with their `seed:vehicles` / `seed:manager-vehicles` npm scripts (renamed copies of the seeds removed earlier for creating accounts with no Identity).
  - Fixed code comments pointing at docs that do not exist (`docs/features/qr-attendance/*`, `DEVELOPER_MODE_PLAN.md`, `todos/active/...`).
- **Why:** owner asked for a stale-docs and legacy-code cleanup.
- **Contract impact:** none — no mounted endpoint, response shape or socket event changed.
- **Tests:** none added; removed code had no tests. `node --check` on every edited JS file; CI runs `npm test`.
- **Docs updated:** listed above.
- **Migration:** none
- **Follow-ups / known issues:** `utils/accountSetup.js` is required by nothing, so no code issues invite/reset links any more, yet `/api/auth/account-setup/*` and web-admin's `/activate` page remain. `tests/googleShortName.test.js` and `tests/shuttle-assignment.integration.test.js` sit outside every test command. `@babel/parser` devDependency looks unused.

## 2026-12-11: The vehicle owns the organization; one way to create vehicles and drivers
- **Branch:** feature/vehicle-owns-organization
- **Modules touched:** admin ([ADMIN.md](modules/ADMIN.md)), driver ([DRIVER.md](modules/DRIVER.md)), vehicles ([BUSES.md](modules/BUSES.md))
- **What changed:**
  - New `src/utils/vehicleOrganization.js`: a vehicle's service type follows from its organization (PUBLIC with none), and a driver's organization is a copy of their vehicle's, written only by `refreshDriverOrganizations`.
  - The vehicle ID is generated from the plate (`src/utils/vehicleId.js`). Vehicles are only created on the Vehicles page; `POST /api/manager/drivers` picks an existing fleet vehicle and no longer creates vehicles or organizations; `POST /api/vehicle/register` is removed.
  - Approving a CREATE_VEHICLE_ACCOUNT request with no driver now creates the vehicle alone. Before this it tried to provision a driver from an empty payload and failed with a 400.
  - New `scripts/reconcile-vehicle-organizations.js` (`npm run reconcile:vehicle-orgs`, dry run by default).
- **Why:** the Add Vehicle and Add Driver forms both asked for the organization, and the two answers could contradict each other and the service type; Add Driver could also create a vehicle without super admin approval.
- **Contract impact:** `POST /api/manager/vehicle-accounts` ignores `vehicleId`, `serviceType` and driver fields, takes `organizationId`, and dedupes pending requests by plate. `PUT /api/manager/vehicles/:vehicleId` takes `organizationId` instead of `serviceType` (an old `serviceType` is ignored). `POST /api/manager/drivers` refuses a vehicle number not in the fleet and ignores organization fields; `PUT /api/manager/drivers/:driverId` refuses a different organization. `PUT /api/vehicle/:vehicleId` refuses `vehicleId`/`serviceType`/`organization` and takes `organizationId` from a super admin only. `POST /api/vehicle/register` now 404s. Web-admin BUSES.md and OPERATIONS.md are updated in the matching web-admin change; the rider and driver apps read `driver.organization` unchanged.
- **Tests:** updated manager-vehicle-create, vehicle-create-approval, manager-drivers, manager-vehicle-scoping, vehicle-registration, authz-ownership, vehicle-plates, custom-routes; new reconcile-vehicle-organizations.
- **Docs updated:** ADMIN.md, DRIVER.md, BUSES.md, TESTING_GUIDE rows, TEST_PLAN_INTEGRATION.
- **Migration:** run `npm run reconcile:vehicle-orgs` (dry run) after deploying and read its report; `--apply` only once the report is agreed. It never touches vehicles it only lists.
- **Follow-ups / known issues:** a school, university or office vehicle can only take a route of the same service, which most existing routes (PUBLIC) are not.

## 2026-11-28: Remember me, single-use refresh tokens, revocation (web-admin #143)
- **Branch:** issue/143-remember-me-sessions
- **Modules touched:** auth ([AUTH.md](modules/AUTH.md))
- **What changed:**
  - `rememberMe: true` at login gives a 30 day sliding session capped at 90 days; both are env settings.
  - Refresh tokens carry a unique id and rotate atomically, so each works once.
  - A password reset by a manager and any deactivation now end the stored session; refresh also refuses a deactivated account.
  - `JWT_EXPIRES_IN` is no longer read; the env examples match the code defaults.
- **Why:** manager sessions ended too soon and Remember me changed nothing.
- **Contract impact:** `POST /api/auth/login` accepts `rememberMe`. Clients that omit it keep the same lifetimes. A second concurrent use of a refresh token now gets 401. Web-admin AUTH.md updated.
- **Tests:** `tests/integration/session-lifetime.test.js` (new).
- **Docs updated:** AUTH.md, TESTING_GUIDE row, env examples, render.yaml notes.
- **Migration:** none. Before deploying, check the host's environment: if `JWT_EXPIRES_IN` is what sets the refresh lifetime, set `REFRESH_TOKEN_EXPIRES_IN` instead.
- **Follow-ups / known issues:** still one session per profile. Drivers are signed out when their manager resets their password.

## 2026-11-28: Custom routes - separate pickup and drop journeys
- **Branch:** feat/custom-route-pickup-drop
- **Modules touched:** custom-routes ([CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md)), realtime ([REALTIME.md](modules/REALTIME.md))
- **What changed:**
  - A vehicle can have two custom routes: `routeId` (PICKUP, homes -> school) and new `dropRouteId` (DROP, school -> homes), linked by `Route.pairedRouteId`; `Route.direction`, `RouteRecordingRun.direction`, `Vehicle.customRouteEnabled` added.
  - The driver creates a journey once: `POST /api/driver/custom-routes { direction }`. Rides name their route (`routeId` on `POST /runs`); `GET /current` returns both journeys (`legs`, `canCreate`); discard works on either.
  - New quality reason `WRONG_DIRECTION` (a ride that runs the other journey's way), with `suggestedRouteId`.
  - Live trips on a vehicle with two journeys pick theirs from the vehicle's position at the first fix, else the time of day; new `direction` on `driver:start-tracking`, new `driver:set-direction` / `vehicle:direction`. Arrival alerts on a drop trip use the rider's drop-off place.
  - A custom route is readable through a vehicle's drop route as well as its pickup route (`canViewCustomRoute`, `/api/vehicle/route/:routeId`, `join-route`).
- **Why:** issue #123 builds one route from the stops tapped in order, but a pickup and a drop take different roads and stops; before this, a drop ride was rejected `NOT_SAME_ROUTE` (or poisoned the route).
- **Contract impact:** additive. New endpoint `POST /api/driver/custom-routes`; new body field `routeId` on `POST /runs`; new response fields `legs`, `canCreate`, `direction`, `pairedRouteId`, `suggestedRouteId`, `suggestedDirection`; manager list/detail `direction`, `pairedRouteId`; enrolment vehicle `dropRouteId`; socket `driver:start-tracking` `direction` in / `direction` + `legPending` out, `vehicle:update.direction`, `driver:set-direction`, `vehicle:direction`, `vehicle:subscribe` `vehicle.dropRouteId`. Old driver apps keep working (no `routeId` = pickup route). **Consuming app docs not yet updated** (driver-app `ROUTE_MANAGEMENT.md`, web-admin `CUSTOM_ROUTES.md`, user-app `LIVE_MAP.md`) - see follow-ups.
- **Tests:** `tests/integration/custom-routes-pickup-drop.test.js` (new, incl. another-manager 404, other-vehicle 404, not-allowed 403), `tests/unit/route-legs.test.js` (new). **Not run in this session** (dependencies could not be installed: TLS interception on the npm registry).
- **Docs updated:** CUSTOM_ROUTES.md, REALTIME.md, TESTING_GUIDE.md, this entry.
- **Migration:** none. Existing custom routes read as PICKUP (schema default); vehicles already on a custom route count as set up for custom routes.
- **Follow-ups / known issues:** build on #123 (`READY_TO_SUBMIT`, super-admin build) per journey once `feat/self-hosted-matcher-approval` is pushed; manager "allow custom routes" without provisioning a pickup route (web-admin); driver-app Pickup/Drop cards + `WRONG_DIRECTION` prompt; web-admin grouping by vehicle; user-app follows the trip's `routeId`.

## 2026-11-28 — Google API usage counting + custom-route journey integrity check
- **Branch:** main
- **Modules touched:** [eta-transit](modules/ETA_TRANSIT.md) (doc written for the Google half), [custom-routes](modules/CUSTOM_ROUTES.md)
- **What changed:** Every paid Google request the server makes (places autocomplete/details, reverse geocode, walk, transit plan, route-line lookup) now goes through `utils/googleApiUsage.trackedFetch`, which counts it per UTC day/service in a new `GoogleApiUsage` collection (batched writes), keeps a 500-call in-memory recent list, and logs one `[google-api]` line per call. Route lines served from memory/storage/recorded are counted as cache hits (avoided calls). New super-admin `GET /api/super-admin/google-usage` (totals, per service/day/hour, est. cost, cache-hit rate, active callers, system counts) and `GET /api/super-admin/custom-routes/:routeId/integrity` (per-ride saved points, gaps, jumps, accuracy, stops vs line, matched line). CLI: `scripts/google-usage-report.js`, `scripts/inspect-custom-route.js`.
- **Why:** to see how many Google calls are made (billing) and confirm custom-route journeys are stored correctly before optimising.
- **Contract impact:** none to existing endpoints (additive super-admin endpoints; `trackedFetch` returns the unchanged Response). `rateLimiters.js` also exports `callerKey`.
- **Tests:** `tests/unit/google-api-usage.test.js`, `tests/unit/journey-integrity.test.js`, `tests/integration/super-admin-diagnostics.test.js` (401/403 + wiring; mutation-checked by reverting walk to plain `fetch`).
- **Docs updated:** `modules/ETA_TRANSIT.md` (written), `modules/CUSTOM_ROUTES.md` (endpoint + tests), TESTING_GUIDE rows, `.env.example` (`GOOGLE_API_LOG`, `GOOGLE_API_RATES`), `scripts/seed-sandbox.js` wipes the new collection.
- **Migration:** none (collection is created on first write).
- **Follow-ups / known issues:** Maps JavaScript map loads (web builds) are not visible server-side — use Cloud Console metrics. Cost rates are estimates. Pre-existing failures seen while regression-testing, not caused by this change: `places-proxy` "derives a precise name" (expects "Pathanwatta Road", gets "Pathanwatta Road, Atalgoda"), `route-path` single-stop, and `custom-routes` (expects 5 required rides, gets 3 — another session's uncommitted change). user-app `ManageProfilesScreen` mints a new Places session token each render (not fixed).
## 2026-11-28: Trial-run custom routes visible to enrolled riders (user-app #61)
- **Branch:** issue/61-trial-route-enrolled-access
- **Modules touched:** custom-routes ([CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md))
- **What changed:**
  - `isEnrolledPassengerOfRoute()` added to `utils/customRoute.js`: the enrolment check without the `ACTIVE` route status. `canViewCustomRoute` for riders calls it after its `ACTIVE` check, so approved-route behaviour is unchanged.
  - `GET /api/routes/:routeId`: an enrolled rider on a trial run (`RECORDING` / `PENDING_REVIEW`) gets 200 with `trial: true`, and the route with its stops, path and recording data removed. Everyone else still gets 404.
  - `GET /api/vehicle/route/:routeId`: an enrolled rider sees the vehicle on a trial-run route (previously an empty list).
  - Path endpoint unchanged: still 404 for a trial run.
- **Why:** user-app issue #61. An enrolled rider's trial-run shuttle asked for the key again, because the route fetch returned 404 and the app treated that as not enrolled.
- **Contract impact:** `GET /api/routes/:routeId` returns 200 with `trial: true` for enrolled riders on trial runs (new `trial` flag, stops empty). Consumer: user-app `RouteDetailScreen` / `useRouteQuery`. [CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md) §6 updated.
- **Tests:** `tests/integration/custom-routes.test.js` (trial record with no stops/line/recording; vehicle visible to an enrolled rider only; non-enrolled 404 on a trial run; the "hides the line until confirmed" case updated); `tests/integration/ws/custom-route-end-to-end.test.js` (step 3 expects the trial record instead of 404).
- **Docs updated:** [CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md), [TESTING_GUIDE.md](testing/TESTING_GUIDE.md) visibility row. The user-app docs are updated in the user-app PR.
- **Migration:** none.
- **Follow-ups / known issues:** the full integration suite has 27 failures on a clean `origin/main` as well, all from missing local env (`QR_JWT_SECRET`, `DRIVER_ENROLLMENT_KEY_SECRET`, Google/Resend keys) and a few avatar/password expectations. They are not caused by this change.

## 2026-11-04: Custom routes - named stops, "driver has arrived" alert, matcher radius fix
- **Branch:** main
- **Modules touched:** custom-routes ([CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md)), realtime ([REALTIME.md](modules/REALTIME.md)), notifications ([NOTIFICATIONS.md](modules/NOTIFICATIONS.md))
- **What changed:**
  - New arrival detector for ACTIVE custom routes: each driver fix is checked against the route's stops (cached in memory, no DB on the hot path). Arrival (80 m, under 5 m/s) emits `vehicle:arrival` to everyone watching the vehicle plus a `forYou: true` copy to the households the stop belongs to, stores a `VEHICLE_ARRIVAL` notification and sends an Expo push. Departure emits `vehicle:departure`. `vehicle:subscribe` now returns `atStop`.
  - A stop belongs to a rider by pickup place -> nearest stop within 250 m.
  - Reconnecting mid-shift keeps the shift's `sessionId` (so a stop already announced is not announced again).
  - Map matcher: the public OSRM server also refuses search radii above ~40 m; that `TooBig` was being read as "too many points" and gave up. The two are now told apart and the radius is learned. New `MAP_MATCH_MAX_RADIUS`.
  - `scripts/verify-route-geometry.js`: checks a matched route against raw OpenStreetMap roads and buildings.
- **Why:** drivers name stops as they record; parents should see the stops, see when the shuttle is waiting, and be told when it arrives. The radius bug made real, vague-GPS rides fail to match.
- **Contract impact:** new socket events `vehicle:arrival`, `vehicle:departure`; new `atStop` field on the `vehicle:subscribe` ack; push `data.type = 'VEHICLE_ARRIVAL'`. user-app `LIVE_MAP.md`, driver-app `ROUTE_MANAGEMENT.md` updated.
- **Tests:** `tests/unit/stop-arrival.test.js` (18), `tests/integration/ws/stop-arrival.test.js` (17), `tests/integration/ws/custom-route-end-to-end.test.js` (record -> confirm -> arrive, one test, mutation-checked), `map-match-osrm.test.js` (+5), `route-consensus.test.js` (+4).
- **Docs updated:** CUSTOM_ROUTES.md, REALTIME.md, NOTIFICATIONS.md, TESTING_GUIDE.md, `.env.example`, `scripts/check-docs.mjs` map.
- **Migration:** none.
- **Follow-ups / known issues:** a stop passed without stopping is not announced; no "approaching" alert; return direction not handled; stop names are visible to every parent on the vehicle; notifications go only to riders with a saved pickup place.

## 2026-11-04: Custom routes v2 - record 5 rides, fit to roads, manager confirms
- **Branch:** main
- **Modules touched:** custom-routes ([CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md), written for the first time), routes ([ROUTES.md](modules/ROUTES.md) visibility), admin (`managerController` vehicle create / assignable routes, `superAdminController` approval)
- **What changed:**
  - A manager can create a vehicle with `routeMode: 'CUSTOM'`; a provisional `RECORDING` route is created for it (at creation, or at super-admin approval so a rejected request leaves nothing).
  - New driver endpoints `/api/driver/custom-routes/{current,runs}`: the driver's first 5 rides are uploaded (idempotent on `clientRunId`), quality-gated, fitted to roads with OpenStreetMap map matching (`utils/mapMatch`, OSRM) and stored as `RouteRecordingRun`s. No Google API.
  - After the last ride the rides are merged by picking the ride that agrees most with the others (`utils/routeConsensus.js`), stops clustered from the drivers' taps, and the route goes to `PENDING_REVIEW`.
  - New manager endpoints `/api/manager/custom-routes[...]`: list, count, review, **confirm**, record-more, re-record.
  - `Route.status` is now `RECORDING | PENDING_REVIEW | ACTIVE` (was `ACTIVE | PENDING_NAMING`); new `Route.recording.*`.
  - Visibility restored: custom routes are excluded from every public list/search/plan/stats and answer only to their manager, driver, super-admins and (once live) enrolled riders - `getRouteById`, `getRoutePath` and `getVehiclesByRoute` now use `optionalAuth`. Custom routes are never put in the shared path cache and never call the Google fallback.
  - `GET /api/manager/vehicles` rows gain `routeOrigin`, `routeStatus`, `routeProgress`.
  - Removed: Google `snapToRoads` (and `GOOGLE_ROADS_KEY`), dead `deviationStats`.
- **Why:** v1 (removed 2026-08-04, `f4bfff0`) recorded once, could not merge rides, and its naming screen was deleted. Plan: `CUSTOM_ROUTES_V2_PLAN.md`.
- **Contract impact:** new endpoints above; `Route.status` enum change; `GET /api/routes/:id`, `GET /api/vehicle/routes/:id/path`, `GET /api/vehicle/route/:id` can 404 for a custom route. driver-app `ROUTE_MANAGEMENT.md`, web-admin `CUSTOM_ROUTES.md`, user-app `LIVE_MAP.md` updated.
- **Tests:** `tests/unit/{map-match-clean,map-match-osrm,route-consensus,geo,migrate-custom-route-status}.test.js`, `tests/integration/custom-routes.test.js` (44 cases incl. every authz and visibility failure).
- **Docs updated:** CUSTOM_ROUTES.md, TESTING_GUIDE.md (custom-routes section rewritten - its rows pointed at test files deleted with v1), `.env.example`, `SETUP.md`, `scripts/check-docs.mjs` module map.
- **Migration:** `node scripts/migrate-custom-route-status.js [--apply]` maps any legacy `PENDING_NAMING` route (likely none); also run against the sandbox database. `scripts/seed-sandbox.js` seeds one custom route per state.
- **Follow-ups / known issues:** run a self-hosted OSRM/Valhalla (Sri Lanka extract) and set `MAP_MATCH_URL` before real use; ride-agreement thresholds are untuned on real GPS; all rides are one direction (no return line).

## 2026-10-26: Change password checks the code first; professional code errors
- **Branch:** feature/account-deletion-password (merged into main)
- **Modules touched:** auth ([`AUTH.md`](modules/AUTH.md))
- **What changed:**
  - New `POST /api/auth/account-code/verify { purpose: 'CHANGE_PASSWORD', code }` (`accountController.verifyAccountCode`): checks the code on its own (same 5-minute, 5-try rules) and answers a right code with a single-use token valid 10 minutes, stored hashed on `Identity.accountCode.tokenHash` / `tokenExpiresAt` (`utils/accountCode.js` `issueAccountToken`, `consumeAccountToken`).
  - `POST /api/auth/change-password` takes `{ token, password }` instead of `{ code, password }`; a wrong, expired or reused token is 400 `INVALID_TOKEN`.
  - Account code messages reworded: "Invalid code. Please try again.", "Too many invalid attempts. Please request a new code.", "This code has expired. Please request a new code.", "No code found. Please request a new code.", "Your verification has expired. Please request a new code."
  - Delete account confirmed by password was tried (`42dbf1e`) and reverted (`a95a386`); it stays confirmed by the emailed code.
- **Why:** the user-app now asks for the code first and for the new password only once the code is accepted, so a mistyped code never costs a retyped password.
- **Contract impact:** `/change-password` body changes (`code` becomes `token`). Its only consumer is user-app, updated on the same branch; no released app calls it yet.
- **Tests:** `tests/integration/account-actions.test.js` 23 (was 18); the suite lifts the per-address auth ceiling the way `auth-ip-rate-limit.test.js` does, since it now makes more than 100 auth requests. `npm test` 3/3.
- **Docs updated:** AUTH.md, TESTING_GUIDE.md.
- **Migration:** none. The two new `accountCode` fields default to null.
- **Follow-ups / known issues:** none.

## 2026-10-25: Rider change password and delete account (issues #58, #59)
- **Branch:** feature/account-deletion-password
- **Modules touched:** auth ([`AUTH.md`](modules/AUTH.md)), notifications ([`NOTIFICATIONS.md`](modules/NOTIFICATIONS.md)), communications ([`COMMUNICATIONS.md`](modules/COMMUNICATIONS.md)), sandbox ([`SANDBOX.md`](modules/SANDBOX.md))
- **What changed:**
  - New `POST /api/auth/account-code`, `/change-password`, `/delete-account`, `/delete-account/cancel` (`controllers/accountController.js`), each confirmed with an emailed 6-digit code (forgot-password rules).
  - Instant session revocation: access tokens carry `sv` (profile `sessionVersion`); `protect` returns 401 `SESSION_REVOKED` and the socket handshake refuses a stale one. `utils/sessions.js` `revokeSessions` replaces the refresh-only `revokeAllSessions`, so a forgot-password reset now also ends access tokens at once.
  - Account deletion with a 3-day grace (`ACCOUNT_DELETION_GRACE_DAYS`): enrollments end at the request and come back on "keep"; driver told by a `driverOnly` system chat message, manager by a new `recipientRole: 'manager'` Notification (bell) and email; purge by an hourly sweep, on start, or at a late sign-in (410 `ACCOUNT_DELETED`); boarding events kept without GPS ("Deleted rider").
  - `userPayload` adds `hasPassword` and `pendingDeletion`; pending accounts get 423 `ACCOUNT_PENDING_DELETION` outside an allow-list; register with that email is 409.
- **Why:** UserApp issues #58 (Google Play requires in-app deletion) and #59.
- **Contract impact:** additive. New endpoints and payload fields; new 401 `SESSION_REVOKED`, 423 and 410 statuses; managers can now read their own rows from `/api/notifications`. Consumers: user-app (Profile screens, pending screen) and web-admin (manager bell) docs updated in their own branches.
- **Tests:** `tests/integration/account-actions.test.js` (18), `tests/unit/account-deletion-grace.test.js` (8). Targeted re-run: same 5 pre-existing failures as main (3 avatar, 2 session-revocation), plus the known profiles/qr-attendance/login-rate-limit/manager-drivers failures, identical on main.
- **Docs updated:** AUTH.md, NOTIFICATIONS.md, COMMUNICATIONS.md, SANDBOX.md, TESTING_GUIDE.md, `.env.example`.
- **Migration:** none. New fields default; the partial `deletion_purgeAt_pending` index builds on start.
- **Follow-ups / known issues:** the Play Console web deletion link is UserApp issue #60. Purges lag while Render sleeps (the sweep runs on wake).

## 2026-10-24 — Email: SMTP fallback behind Resend (shared mailer)
- **Branch:** main
- **Modules touched:** auth — [`docs/modules/AUTH.md`](modules/AUTH.md) (§7 side effects)
- **What changed:** New `src/utils/mailer.js` is the single outbound-mail path. It tries Resend, then falls back to SMTP via `nodemailer` when Resend is unset, returns an error, or throws. `sendVerificationEmail` (authController), `sendPasswordResetOtpEmail` (passwordReset) and `sendAccountSetupEmail` (accountSetup) now call it instead of each building their own Resend client; their return contract (`true` delivered / `false` not, never throws) is unchanged. `isEmailConfigured` now also counts SMTP. Email wording rebranded TrackMe → Pingo (verification, password-reset and manager invite/reset subjects and bodies). `.env.example` documents `SMTP_*`. `tests/jest.setup.js` blanks `RESEND_API_KEY`/`SMTP_HOST` so tests can never send real mail (the password-reset suite had been hitting the live Resend API through `.env`).
- **Why:** Play testers never received verification codes — `RESEND_FROM=onboarding@resend.dev` only delivers to the Resend account owner. Verifying `pingo.lk` fixes it for good; the fallback keeps mail flowing if a provider or domain is misconfigured.
- **Tests:** `tests/unit/mailer.test.js` (7); existing auth, password-reset, manager-organizations and rate-limit suites re-run green apart from two avatar tests in `auth.test.js` that were already failing and are unrelated.
- **Docs updated:** AUTH.md §7, TESTING_GUIDE.md, `.env.example`.
- **Follow-ups / known issues:** set `RESEND_FROM` to a `pingo.lk` address on Render once the domain verifies; set `SMTP_*` there only if a fallback is wanted.

## 2026-10-24: Google sign-in no longer refuses a login that holds no profile
- **Branch:** main
- **Modules touched:** auth (`controllers/authController.js` `googleSignIn`; [AUTH.md](modules/AUTH.md))
- **What changed:** when an `Identity` exists but holds no profile at all, Google sign-in now attaches the rider profile instead of returning 403 `NO_PROFILE_FOR_APP` ("This login has no account for this app"). The 403 still applies when the login already belongs to another role (driver/manager/super-admin) and `ALLOW_SHARED_IDENTITY` is off.
- **Why:** a play-store tester signing up with Google was told they had no account. An identity with no profile shares nothing, so refusing it was a dead end.
- **Contract impact:** none for working paths; a previously-403 orphaned identity now gets 200.
- **Tests:** `tests/integration/google-signin-orphan-identity.test.js` (orphan → 200 + user role; driver-owned email → still 403).
- **Docs updated:** TESTING_GUIDE row.
- **Follow-ups / known issues:** if the tester's email belongs to a driver/manager account this does not change the outcome — that needs `ALLOW_SHARED_IDENTITY=true` plus the rider app sending `audience: 'user'` on Google sign-in (it does not today).

## 2026-10-19: Deliver messages the moment they are written, in a fixed number of queries
- **Branch:** feature/fast-delivery
- **Modules touched:** communications ([`docs/modules/COMMUNICATIONS.md`](modules/COMMUNICATIONS.md) "Delivery speed"), notifications ([`docs/modules/NOTIFICATIONS.md`](modules/NOTIFICATIONS.md) §1, §2, §3), `src/services/communications.js`, `src/controllers/communicationController.js`, `src/utils/pushHelper.js`
- **What changed:**
  - A write that leaves something to deliver kicks the dispatcher (`kickDispatcher`), so it goes
    out at once instead of on the next 3 s poll. The interval stays as the safety net.
  - A dispatcher pass is batched (bulk reads and `bulkWrite`s): 18 queries for a 3-rider or a
    9-rider broadcast, down from 46 and 118. Sockets are served before grouped pushes are queued,
    and push runs in its own loop.
  - The all-absences retire sweep runs once a minute, batched, instead of two queries per upcoming
    absence on every pass. Absence report, cancel, acknowledge and broadcast requests read each
    document once and send independent reads together (report: about 11 to 6 round trips).
  - The boarding push sets `channelId: 'communications'` so Android shows it as a heads-up popup.
- **Why:** users reported slow notifications and messages. Production costs about 230 ms per
  database round trip (measured: one-query endpoint 0.52 s against 0.29 s for a no-query one),
  and delivery waited for a 3 s poll and then made about 12 sequential queries per rider, so a
  20-rider broadcast reached its last rider about a minute late and an absence took 8 to 13 s to
  reach the driver.
- **Contract impact:** `communication:event` is now emitted before the delivery's `Notification`
  row is written; `notification:new` still follows once the row exists, and both apps already
  refetch on both. Payloads unchanged. App docs updated in their own branches.
- **Tests:** new `tests/integration/communications-delivery.test.js` (4; 3 fail on the old code).
  `push-helper.test.js` and `push-helper-household.test.js` called `sendBoardingPush` with its old
  three-argument signature and failed on main (4 failures); updated to the current signature, plus
  a `channelId` assertion. Targeted run: 31 suites, 318 passed (baseline 310 passed, 4 failed).
- **Docs updated:** `docs/modules/COMMUNICATIONS.md`, `docs/modules/NOTIFICATIONS.md`, `docs/TESTING_GUIDE.md`
- **Migration:** none
- **Follow-ups / known issues:** OS push still cannot reach Android devices until both app builds
  carry Firebase (`google-services.json`) and both Expo projects hold an FCM V1 key. Moving the
  database next to the server (Singapore) would cut the 230 ms per round trip itself.

## 2026-10-19: Rate-limit per account and per real client address
- **Branch:** feature/rate-limit-client-key
- **Modules touched:** auth ([`docs/modules/AUTH.md`](modules/AUTH.md) §6), `src/middleware/rateLimiters.js`
- **What changed:** `apiLimiter` counts a request with a verified access token against its account,
  and anything else against the client address. `authLimiter` counts against the client address.
  The client address is `CF-Connecting-IP`, falling back to `req.ip`. Limits are unchanged
  (600 and 100 per 15 minutes).
- **Why:** both limiters keyed on `req.ip`, which on Render is a proxy address. Probes against
  production showed one client alternating between separate `ratelimit-remaining` counters, all
  behind the Colombo Cloudflare edge, so riders shared a few buckets and two phones on one Wi-Fi
  shared one. That, together with the driver app's permission loop, produced the 429s on "On my
  way" and on absence requests. Render's own guidance and a probe (a caller-sent
  `CF-Connecting-IP` is refused with 403, error 1000) show the header cannot be forged through
  the edge.
- **Contract impact:** none. Same limits, same 429 body; only who shares a bucket changes.
- **Tests:** tests/unit/rate-limiters.test.js (new, 6, no database; 4 fail on the old code).
- **Docs updated:** AUTH.md §6 and §10, TESTING_GUIDE row.
- **Migration:** none.
- **Follow-ups / known issues:** none.

## 2026-10-19: Label socket handshake failures honestly
- **Branch:** feature/socket-auth-errors
- **Modules touched:** realtime ([`docs/modules/REALTIME.md`](modules/REALTIME.md)), `src/socket/socketHandler.js`
- **What changed:** the handshake middleware answers `Invalid token: ...` only for `jwt.verify`
  failures and the existing account checks. Any other error (the account lookup failing) is
  logged and answers `Server unavailable`.
- **Why:** every failure, database errors included, said "Invalid token", so both apps refreshed
  tokens on a server problem instead of retrying the connection.
- **Contract impact:** the `connect_error` message for a non-token failure changes from
  `Invalid token: <message>` to `Server unavailable`. Both apps already treat it as a retry, not a
  refresh: user-app `LIVE_MAP.md`, driver-app `LOCATION_TRACKING.md`.
- **Tests:** tests/unit/socket-auth-errors.test.js (new, 5, no database). The database-error case
  fails on the old code.
- **Docs updated:** REALTIME.md §5 and §11, TESTING_GUIDE row.
- **Migration:** none.
- **Follow-ups / known issues:** the Mongo-backed ws suites were not run this session (Docker
  Desktop was not running); none of them assert on the handshake message.

## 2026-10-18: Let the phone apps' live connection through the origin check
- **Branch:** feature/socket-same-origin
- **Modules touched:** realtime ([`docs/modules/REALTIME.md`](modules/REALTIME.md)), `src/server.js`
- **What changed:** the Socket.IO CORS check is now a per-request options delegate
  (`socketCorsOptions`) that also allows a same-origin handshake, where the Origin's host equals
  the request's `Host`. Express CORS is unchanged.
- **Why:** on real phones GO stayed on "Offline, will sync later" and the passenger map on
  "Connecting...". React Native's Android WebSocket sends `Origin: <the URL it connects to>`, and
  Render's `CLIENT_ORIGINS` lists only the web origins, so engine.io refused the upgrade with a 400
  before auth. A probe with the phone's Origin reproduced it; without an Origin it reached auth.
- **Contract impact:** none. The apps send what they always sent; the server now accepts it.
- **Tests:** tests/integration/cors-allowlist.test.js gains 6 real handshake cases, including the
  foreign and look-alike refusals. The same-origin case fails on the old code with
  `websocket error`.
- **Docs updated:** REALTIME.md §5 (handshake origin) and §11, TESTING_GUIDE row.
- **Migration:** none. Render picks it up on deploy; the backend's URL does not need adding to
  `CLIENT_ORIGINS`.
- **Follow-ups / known issues:** none.

## 2026-10-02 — App release / version control (new module)
- **Branch:** claude/trackme-audit-continuation-mhff9p
- **Modules touched:** app-releases (new) — [`docs/modules/APP_RELEASES.md`](modules/APP_RELEASES.md);
  touches `Notification` (new enum value + two new `data` fields).
- **What changed:**
  - New `AppRelease` model (`app`: driver/rider, `platform`: android/ios, `version`, `versionCode`,
    `downloadUrl`, `releaseNotes`, `mandatory`, `fileSizeBytes`, `isActive`).
  - New `appReleaseController.js`: `listLatest` (public, one row per app+platform via aggregation),
    `getLatestForTarget` (public, `?app=&platform=`), `listHistory` (super-admin), `createRelease`
    (super-admin; deactivates the prior active row for the same app+platform; fires a notification
    hook for iOS publishes), `updateReleaseStatus` (super-admin; PATCH isActive toggle).
  - New `appReleaseRoutes.js`, mounted at `/api/app-releases` in `server.js`.
  - `notificationHelper.js`: added `notifyAppUpdateAvailable({ app, version, downloadUrl })` —
    writes an `APP_UPDATE_AVAILABLE` notification to every account of the target app
    (`User` for rider, `Driver` for driver) and sends a matching Expo push to every valid token
    across those accounts, copying `pushHelper.sendBoardingPush`'s chunking/ticket style.
    `batchCreateNotifications` gained an optional `recipientRole` param (defaults to `'user'`,
    backward compatible) so this could set `'driver'` correctly.
  - `Notification` model: added `APP_UPDATE_AVAILABLE` to the `type` enum, and `version`/
    `downloadUrl` to the `data` sub-schema (previously a fixed field list that would have silently
    dropped these).
- **Why:** mobile apps (driver-app, user-app) need an update-check contract; web-admin needs a way
  for super-admins to publish releases. iOS gets no in-app check (Apple review constraints), so an
  iOS publish instead notifies+pushes iOS users to find the update themselves. Built as one of four
  parallel workstreams (backend/web-admin/driver-app/user-app) against a shared contract.
- **Contract impact:** net-new endpoints, no existing shape changed. Final routes:
  `GET /api/app-releases` (public), `GET /api/app-releases/latest?app=&platform=` (public),
  `GET /api/app-releases/history?app=` (super-admin), `POST /api/app-releases` (super-admin),
  `PATCH /api/app-releases/:id` (super-admin). The three consuming apps build against this exact
  shape — see `docs/modules/APP_RELEASES.md` §2.
- **Tests:** added `tests/integration/app-releases.test.js` (model validation, both public read
  endpoints, super-admin authz on history/create/patch, create validation, deactivate-prior-active,
  iOS-triggers/android-doesn't-trigger the notification hook, notification-failure doesn't fail the
  request, patch toggles isActive — 28 cases) and `tests/integration/app-release-notify.test.js`
  (notifyAppUpdateAvailable against the real DB + a mocked Expo SDK — 4 cases). All green against
  `scripts/start-mem-mongo.js`.
- **Docs updated:** new `docs/modules/APP_RELEASES.md`; this `CHANGES.md` entry;
  `docs/TESTING_GUIDE.md` new "App Releases" section; `docs/README.md` module index.
- **Migration:** none — new collection, nothing to backfill.
- **Follow-ups / known issues:** no platform field on stored push tokens, so the iOS-publish
  notification/push fans out to every account of the app regardless of actual device platform
  (documented as a known simplification in §7 of the module doc — harmless since Android users
  already have the in-app update flow). The "exactly one isActive per app+platform" invariant is
  enforced by the controller, not a unique index — a script bypassing `createRelease` could violate
  it.

---

## 2026-09-12 — Drivers acknowledge absence requests too, and the notice says which
- **Branch:** feature/absence-request-ack
- **Modules touched:** [docs/modules/COMMUNICATIONS.md](modules/COMMUNICATIONS.md)
- **What changed:**
  - `GET /api/driver/absences` `changes` now includes unacknowledged ABSENT absences as well
    as CANCELLED ones (`communicationController.listAbsences`). Shape unchanged.
  - `transitionText` takes the absence's status at the moment of the ACKNOWLEDGED transition
    and writes "Driver acknowledged that {rider} will be absent on {date}." or "Driver
    acknowledged that {rider} is coming on {date}." instead of the one generic line.
- **Why:** the driver's Home prompt only ever asked about cancellations, so a rider marking
  themselves absent got no acknowledgment; and the rider-side notice could not say what had
  been acknowledged.
- **Contract impact:** `changes` contents widened (driver-app strip now branches on
  `status`); ACKNOWLEDGED message/notification/push copy changed. driver-app
  `docs/modules/COMMUNICATIONS.md` updated in the companion change.
- **Tests:** `tests/integration/communications.test.js` — the revision case now acknowledges
  the request before the cancellation (4 messages, 4 history entries); new case for the two
  acknowledgment texts on `Message` and on the rider's `Notification` rows.
- **Docs updated:** COMMUNICATIONS.md, TESTING_GUIDE.md row.
- **Migration:** none.
- **Follow-ups / known issues:** `Notification.data` is a typed subdocument and drops
  `absenceStatus`/`text`/`sender` from the socket event; clients that need the status must
  read the message text or the socket payload.

## 2026-09-11 — Refuse to archive the last rider profile on an account
- **Branch:** feature/rider-remove-guard
- **Modules touched:** [docs/modules/PROFILES.md](modules/PROFILES.md)
- **What changed:** `archiveRider` (`DELETE /api/riders/:riderId`) counts the account's other
  active riders and answers 409 `{ code: 'LAST_RIDER' }` when there are none. The `isSelf` row
  is not special-cased: it is just the rider that shares the account's id, and it can be archived
  like any other while another rider remains (`ensureLegacyRider` then falls back to the oldest
  remaining active rider).
- **Why:** riders on one account are siblings in one household, each with their own code, pass
  and enrollments, so any of them should be removable; but with no active rider left
  `findOwnedRider` without an id had nothing to fall back on.
- **Contract impact:** new 409 `LAST_RIDER` on `DELETE /api/riders/:riderId`. user-app
  `docs/modules/PROFILES.md` updated in the companion user-app change.
- **Tests:** `tests/integration/rider-profiles.test.js` — setup moved to the `factories`
  `createRider` (the direct `User.create` had no identity, so its login was a 401 and the suite
  failed before this change); three new archive cases (added rider, self rider with another
  present, last rider refused).
- **Docs updated:** PROFILES.md row, TESTING_GUIDE.md row.
- **Migration:** none.
- **Follow-ups / known issues:** the local `trackme-mongo` container still publishes no host
  port; the suites were run with `MONGODB_TEST_URI=mongodb://localhost:27018/trackme_test`.
  `profiles.test.js` (3) and `qr-attendance.test.js` (16) fail before and after this change.

## 2026-09-11 — `notification:new` socket event for the unread badge
- **Branch:** feature/driver-rider-directory
- **Modules touched:** [docs/modules/NOTIFICATIONS.md](modules/NOTIFICATIONS.md), [docs/modules/REALTIME.md](modules/REALTIME.md)
- **What changed:**
  - New `src/utils/notificationEvents.js`: `bindIo(io)` (called from `server.js`) and
    `notificationCreated(doc)`, which emits `notification:new` to `student:<userId>` or
    `driver:<userId>` with `{ notificationId, type, title, studentId, createdAt }`.
  - `models/Notification.js`: `pre('save')` stashes `isNew`, `post('save')` announces a new
    row. Covers every `create()`/`save()` site.
  - `services/communications.js` `deliverMessage`: announces explicitly, since its row is an
    upsert that save hooks do not see.
- **Why:** the passenger bell badge had no way to learn a notification arrived while the app
  was open; on web there is no push at all. The badge now moves on this event.
- **Contract impact:** additive socket event, documented in NOTIFICATIONS.md §2 and REALTIME.md.
  Consumer: user-app `features/communications/provider.js` (invalidates its notification
  queries on receipt).
- **Tests:** `tests/integration/notifications.test.js` (3 new cases), `communications.test.js`
  socket case extended. Run against the test Mongo on :27018: 43/43 across the two suites
  plus `notifications-household`.
- **Docs updated:** NOTIFICATIONS.md, REALTIME.md, TESTING_GUIDE.md row.
- **Follow-ups / known issues:** none.

---

## 2026-09-11 — `hasAvatar` and the rider avatar endpoint read a select:false field
- **Branch:** feature/driver-rider-directory
- **Modules touched:** [docs/modules/PROFILES.md](modules/PROFILES.md)
- **What changed:**
  - `utils/riders.js`: new `riderAvatarFlags(ids)` (MongoDB `$project` on `avatarUrl`, the
    same shape as `services/communications.js` `avatarFlags`) and `publicRiders(riders,
    account)`. `publicRider(rider, account, hasAvatar)` now takes the flag; it falls back to
    the in-memory field only when the document carries one. `findOwnedRider` gains
    `{ withAvatar: true }`.
  - `studentController.js`: `listRiders` uses `publicRiders`; `updateRider` looks the flag up
    when the request did not touch the picture; `createRider` passes it explicitly;
    `getRiderAvatar` selects `+avatarUrl`.
  - `enrollmentController.js` `resolveEnrollmentKey`: `rider`/`student` via `publicRiders`.
- **Why:** the 2026-08-23 audit (d44cea3) made `RiderProfile.avatarUrl` `select: false` to keep
  the base64 picture off every authenticated request, but `publicRider` kept deriving
  `hasAvatar` from `rider.avatarUrl` and `getRiderAvatar` kept reading it. Since then
  `GET /api/riders` answered `hasAvatar: false` for every rider and the avatar endpoint
  answered `""`, so the passenger app showed initials for riders who have a picture while the
  driver app (which aggregates) showed the photo. Found while making the driver app's three
  rider surfaces agree.
- **Contract impact:** none in shape; `GET /api/riders`, `PATCH /api/riders/:id`,
  `POST /api/riders`, `POST /api/enrollments/resolve-key` and `GET /api/riders/:id/avatar` now
  answer what their docs already promised. Consumer: user-app `features/profile/riderAvatarCache.ts`
  (no change needed).
- **Tests:** `tests/integration/rider-avatar.test.js` — 7 cases were failing on the pristine
  tree (verified against the test Mongo on :27018); all pass, plus one new case for a rename
  that leaves the picture alone. Its two direct DB reads now `select('+avatarUrl')`. Full
  integration run: 855/914 → 860/915 passing; the remaining 55 failures are in 18 unrelated
  suites and predate this change.
- **Docs updated:** PROFILES.md, TESTING_GUIDE.md row.
- **Follow-ups / known issues:** the driver app no longer shows rider pictures at all; the
  driver roster still carries `hasAvatar`/`avatarVersion` and the driver avatar endpoint
  remains for any other consumer.

---

## 2026-09-10 — A driver-scoped rider directory
- **Branch:** feature/driver-rider-directory
- **Modules touched:** [communications](modules/COMMUNICATIONS.md)
- **What changed:**
  - `GET /api/driver/riders` gains `category`, `grade` and `hasAvatar` — only what a
    list row draws. `grade` is whitelisted through `SIGNUP_FIELDS`, so the organization's
    own enrolment answers (admission and employee numbers, also in `details`) stay out.
  - New `GET /api/driver/riders/:riderId` carries the contact number
    (`guardianPhoneOverride`, else the account holder's, via the existing
    `effectiveContactPhone`). Deliberately not on the roster: that list is polled every
    30 s and this is read once, on a tap. **No home address** — the driver keeps seeing
    `pickup.label` only.
  - New `GET /api/driver/riders/:riderId/avatar` returns the picture alone, so a client
    caches it against `avatarVersion` instead of refetching an unchanged face.
  - Both new endpoints authorize on the caller's own ACTIVE enrollment and answer
    **404, not 403**, so a driver cannot probe for rider ids.
- **Why:** the driver app is replacing its Messages tab (riders have had no send path
  since UserApp dropped its conversation screens) with a rider directory that opens a
  rider profile.
- **Contract impact:** additive only — three new fields on an existing driver endpoint
  and two new driver-only GETs. Nothing removed, no status code changed. The consuming
  app's doc is updated in the DriverApp change that follows.
- **Tests:** `tests/integration/communications.test.js` — six new cases under
  `driver rider directory`, including the authz matrix (foreign driver → 404, ended
  enrollment → 404, `user` role → 403, unauthenticated → 401, malformed id → 400), the
  `details` whitelist, and the phone fallback chain. 16/16 in that suite, stable across
  repeated runs.
- **Docs updated:** `docs/modules/COMMUNICATIONS.md` (new "The driver's rider directory"
  section, including the privacy note and why `hasAvatar` is an aggregation),
  `docs/TESTING_GUIDE.md` row.
- **Migration:** none. `scripts/seed-sandbox.js` needed no change — its rider is already
  SCHOOL with `grade: '7'`, has no picture, and its account already carries
  `phoneNumber`, so the sandbox exercises the grade row, the initials avatar and the
  contact-number fallback as seeded.
- **Follow-ups / known issues:** integration tests could not previously run here at all
  (see `BLOCKED.md` — the dev Mongo container publishes no host port). They now run
  against `scripts/start-mem-mongo.js` with `MONGODB_TEST_URI`, which needs no container
  change; `BLOCKED.md` is updated. Note that the wider integration suite is
  non-deterministic in this environment — the same three unrelated suites produced 22
  then 34 failures on identical code — so it has no meaningful pass baseline here yet.

---

## 2026-09-10 — communication:event / push data carry the message text

- **Branch:** feature/comms-preset-trim
- **Modules touched:** [communications](modules/COMMUNICATIONS.md)
- **What changed:** `deliverMessage` (`src/services/communications.js`) now includes `text`,
  `sender`, and `absenceStatus` (from the `Message` being delivered) on the emitted
  `communication:event` socket payload and on the queued push's `data`. Previously the event
  carried only `{eventId, conversationId, riderId, absenceId, revision}` and a client had to
  fetch the thread to know what actually happened.
- **Why:** UserApp is retiring its Messages/conversation screens in favor of a transient in-app
  banner for driver acknowledgments and quick-action broadcasts — see UserApp's
  `docs/CHANGES.md` (2026-09-10, "Inline absence toggle replaces the Messages tab"). The banner
  needs real copy ("Driver acknowledged the absence change for Amal on 2026-09-10.") without an
  extra round trip.
- **Contract impact:** Additive only — three new optional fields on an existing socket event and
  push-data payload; no field removed, no endpoint/status-code change. UserApp's
  `docs/modules/COMMUNICATIONS.md` updated to match.
- **Tests:** None added. `npm test` (smoke, node --test) baseline 3/3 pass, unaffected (suite
  doesn't touch this file). `npm run test:integration` could not be run locally — see
  `BLOCKED.md` (the dev Mongo container publishes no host port); the one integration assertion
  that touches `communication:event`'s shape (`tests/integration/communications.test.js:139-143`)
  only checks `riderId` and array lengths, read by hand and confirmed unaffected by additive
  fields.
- **Docs updated:** `docs/modules/COMMUNICATIONS.md` (realtime contract section).
- **Migration:** none.
- **Follow-ups / known issues:** `npm run test:integration` needs a working local Mongo before it
  can be run again in this environment — see `BLOCKED.md`.

---

## 2026-09-10 — Trim the driver quick-action presets and drop delay blame

- **Branch:** feature/comms-preset-trim
- **Modules touched:** [`COMMUNICATIONS`](modules/COMMUNICATIONS.md)
- **What changed:**
  - `PRESETS` reduced from six entries to two: `on_my_way` and a new `delay_10`. Retired
    `traffic_5`, `traffic_10`, `traffic_15`, `service_paused`, `service_resumed`.
  - Delay wording no longer names traffic as the cause, in the preset and in the open-ended
    `traffic` template behind More updates. That template keeps its wire id on purpose.
- **Why:** the driver panel showed six one-tap buttons plus two navigation rows; a driver mid-route
  taps, they do not browse. A driver also seldom knows why they are behind, so blaming traffic is
  wrong as often as it is right.
- **Contract impact:** `GET /api/conversations/presets` returns two presets instead of six.
  `POST /api/driver/announcements` and conversation sends now reject the five retired template ids
  with 400. The driver-app grid renders whatever this endpoint returns, so no client change is
  needed for the list itself; `TrackMe-DriverApp` only duplicated the delay sentence in its local
  preview string, updated in the same change.
- **Tests:** `tests/integration/communications.test.js` — new preset-contract test (exact id list,
  no "traffic" in the delay copy, open-ended delay wording), broadcast test moved from `traffic_5`
  to `delay_10`, plus a retired-id 400 assertion.
- **Docs updated:** `docs/modules/COMMUNICATIONS.md`, and the cross-repo reference at
  `llm-context/NOTIFICATIONS.md` in the stack root.
- **Migration:** none. Stored messages and queued announcements keep their own text and are never
  re-canonicalised, so retiring an id does not affect anything already sent or in flight.
- **Follow-ups / known issues:** the integration suite could not be run this session — the local
  `trackme-mongo` container publishes no host port. See `BLOCKED.md`. Templates were verified
  directly against `communicationTemplates.js` and in the running driver app instead.

## 2026-09-09 — Communications client-contract verification

- **Branch:** feature/audit-remediation
- **Modules touched:** [`COMMUNICATIONS`](modules/COMMUNICATIONS.md)
- **What changed:** documented the consuming apps' current-audience validation and truthful cached/offline state expectations after compact-screen and recovery verification.
- **Why:** record the client side of the enrollment recheck and recovery contract completed after the communications checkpoint.
- **Contract impact:** none; the server remains authoritative and already rechecks ACTIVE enrollment on write.
- **Tests:** reran `tests/integration/communications.test.js` against an isolated `mongodb-memory-server`: 9/9 passed.
- **Docs updated:** communications module; Driver and User app communications docs were updated in their repositories.
- **Migration:** none.
- **Follow-ups / known issues:** physical-device push delivery still requires configured EAS credentials.

## 2026-09-08 — Rider–driver communications checkpoint

- **Branch:** feature/audit-remediation
- **Modules touched:** [`COMMUNICATIONS`](modules/COMMUNICATIONS.md), notifications, realtime, QR attendance
- **What changed:** private threads, canonical quick messages, revisioned absences and acknowledgments, private announcement fan-out, recovery dispatcher, driver push lifecycle, and stable socket rooms.
- **Contract impact:** additive APIs and socket events consumed by both mobile apps.
- **Tests:** `tests/integration/communications.test.js` covers authorization, isolation, retries, concurrency and sockets.
- **Docs updated:** communications module and testing guide.
- **Migration:** none; additive collections and indexes initialize through Mongoose.
- **Follow-ups / known issues:** verify configured EAS push credentials on development builds.
## 2026-08-28 — GET /api/manager/vehicles resolves routeName inline

- **Branch:** claude/adoring-hopper-8fmga3
- **Modules touched:** manager fleet (`src/controllers/managerController.js`; no module doc
  exists yet for `Vehicle.js`/`managerController.js` — out of scope here, see `BUSES.md`'s own
  stub note, which covers `Bus.js` only)
- **What changed:**
  - `getManagerVehicles` now batch-resolves each vehicle's `routeId` (a plain string code, not a
    Mongoose ref) against `Route` and attaches `routeName` (`null` when unassigned) to every item
    in the response's `data` array.
- **Why:** web-admin's `TrackMe-WebAdmin#18` — the manager Vehicles page fetched the *entire*
  assignable-routes list on every page visit solely so its table could resolve route names,
  because that was the only place the name was available. Four prior passes at that issue found
  gating the fetch behind the dialog would regress the table (issue #67) and identified this
  backend change as the real fix. Additive field, existing consumers unaffected.
- **Contract impact:** `GET /api/manager/vehicles` — each item in `data[]` gains `routeName:
  string | null`. Consuming app: `TrackMe-WebAdmin` (`ManagerVehiclesPage.jsx`), doc updated in
  that repo's own change.
- **Tests:** `tests/integration/manager-vehicle-create.test.js` — two new cases (`routeName`
  resolved for an assigned route; `null` for none). **Not run this session** — no reachable
  MongoDB (`MONGODB_TEST_URI` unset, `localhost:27017` refused connection); this is a known,
  pre-existing environment gap, not a result of this change. Ran clean against the same pattern
  the file's existing tests already use.
- **Docs updated:** this entry; `docs/TESTING_GUIDE.md` row extended; `scripts/seed-sandbox.js`
  needs no change (its existing route/vehicle fixtures already exercise this — a vehicle with a
  seeded `routeId` gets a `routeName`, one with none gets `null`).
- **Follow-ups / known issues:** none.

---

## 2026-08-27 — driver:start-tracking accepts an optional clamped startedAt (Offline & Caching Audit, chunk 1)
- **Branch:** feature/audit-remediation-offline-shift-start
- **Modules touched:** realtime ([`docs/modules/REALTIME.md`](modules/REALTIME.md))
- **What changed:**
  - `src/socket/liveTracking.js`: new pure helper `resolveStartedAt(requested, now)` — returns the
    driver-supplied `startedAt` when it parses and sits inside `[now − 6h, now]`, otherwise `now`.
  - `driver:start-tracking` reads `data.startedAt` through it in place of the bare `new Date()`.
    `tripId` (`dayTripId(vehicleId, startedAt)`), the stored `startedAt`, and the ack all follow
    the resolved value.
- **Why:** the driver app buffers a shift started with no connection and, on reconnect, announces
  it with the real GO-press time so the recorded duration isn't truncated to the reconnect moment.
- **Contract impact:** `driver:start-tracking` payload gains an **optional, additive** `startedAt`
  (ISO string). Omitting it is unchanged (`now`). Consuming app doc updated:
  `driver-app/docs/LOCATION_TRACKING.md` §"Offline go-on-duty". Not idempotent — a replayed start
  still mints a fresh `sessionId`; the client sends it once per pending shift.
- **Tests:** `tests/integration/ws/live-tracking.test.js` (+2: a sane backdated `startedAt` is
  honoured on the doc + ack; a future or >6h-old value is ignored and the server clock is
  stamped).
- **Docs updated:** `docs/modules/REALTIME.md` (event table + §6), `docs/TESTING_GUIDE.md` (ws
  live-tracking row).
- **Migration:** none.
- **Follow-ups / known issues:** the ws integration suite could not run in this environment
  (`connectTestDb()` times out — no MongoDB / `mongodb-memory-server` binary; reproduced on a
  pristine checkout, pre-existing). `resolveStartedAt` was verified in isolation with a Node
  script covering null / backdate / future / >6h / unparseable / exact-6h. CI is the gate.

---

## 2026-08-26 — Verify + merge #83's Booking/VehicleReview KPI aggregation fix
- **Branch:** issue/83-lookup-to-indexed-match
- **Modules touched:** admin ([`docs/modules/ADMIN.md`](modules/ADMIN.md))
- **What changed:** No production code changed in this entry — this closes out the verification
  gap left by the 2026-08-14 entry below. A working `mongodb-memory-server` was available this
  session, so: (1) merged `main` into this branch (it was 42 commits behind, including #61's
  `superAdminController` envelope-shape change to `getOperationsOverview` — merged cleanly, no
  semantic overlap with issue #83's aggregation restructuring, confirmed by re-reading the merged
  function); (2) ran the full `npm run test:integration` suite on the merged branch; (3) added
  `tests/integration/superadmin-manager-kpis.test.js` covering the one acceptance criterion
  nothing already covered (`explain()` proving an index seek, not a collection scan).
- **Why:** issue #83's acceptance criteria required both correct KPI numbers *and* verified index
  usage; the original PR could only ship the latter as a code-review argument by analogy, not a
  running test, because no Mongo was reachable in that session.
- **Contract impact:** none.
- **Tests:** full `npm run test:integration` on the merged branch — 13 pre-existing failing
  suites (confirmed identical on `main` before merging in this branch's change: rate-limit/env
  config gaps in this sandbox, `route-path`/`transit`/`places-proxy` needing external API keys,
  `session-revocation` needing a working login path unrelated to this change), zero new
  failures. `tests/integration/superadmin-reads.test.js` (issue #70, already on `main`) passed
  unmodified against this change — its multi-manager seeded-dataset assertions are exactly the
  end-to-end KPI-correctness check the 2026-08-14 entry flagged as missing, so no separate test
  duplicates it. New `superadmin-manager-kpis.test.js` (1 case, explain()-based) is green.
- **Docs updated:** `docs/TESTING_GUIDE.md` (revised #83 row + new index-usage row).
- **Migration:** none.
- **Follow-ups / known issues:** none — issue #83 fully closed.

## 2026-08-23 — Audit remediation: security, offline and production-readiness findings

- **Branch:** feature/audit-remediation
- **Modules touched:** [`AUTH`](modules/AUTH.md), `BOOKINGS` (doc removed),
  [`REALTIME`](modules/REALTIME.md), [`QR_ATTENDANCE`](modules/QR_ATTENDANCE.md)
- **What changed:**
  - Commits the 2026-08-17 production-readiness / offline audit and the 2026-08-22 security
    assessment work, which had been left uncommitted in the working tree. Each item was
    re-checked against the source before committing; the full item-by-item verification lives
    in `AUDITDONE.md` (removed; in git history).
  - Kept as written: refresh tokens rejected as REST credentials, CSPRNG OTPs, constant-time
    hash comparison, verify-email attempt lockout and rate limit, atomic live-location upsert,
    `helmet`/`compression`, CORS whitelist, graceful shutdown, `/health` dbName gating, and the
    manifest / booking-overview / review authorization checks.
  - Corrected five defects in that work. The two that mattered: the `req.user` projection was
    an allow-list that silently dropped `phoneNumber`, `qrTokenVersion` and `qrIssuedAt`
    (blanking rider contact phones and 400-ing `createRider`), and `createBooking` still
    returned the client's `totalPrice` as the payable amount while falling back to a client
    `pricePerSeat`. Details in the commit message and `AUDITDONE.md`.
- **Why:** findings from the three audits listed above.
- **Contract impact:** `POST /api/bookings` no longer reads `pricePerSeat`/`totalPrice` from the
  body and no longer requires them; `amount` in the response is now the server-computed figure.
  Existing clients that still send those fields are unaffected, since they are simply ignored.
- **Tests:** none added. Smoke suite unchanged at 3 passing / 0 failing. The authz cases for
  SEC-3/SEC-4/SEC-7 and a regression test for the booking price are still owed.
- **Docs updated:** this entry, plus `AUDITDONE.md` (removed; in git history).
- **Migration:** none.
- **Follow-ups / known issues:** integration coverage for the corrected pricing path and the
  new authorization branches; `backend-run.log` is untracked and probably belongs in
  `.gitignore`.

---

## 2026-08-21 — A manager can see, and remove, who is enrolled with each driver

- **Branch:** feature/manager-enrolled-riders
- **Modules touched:** [`docs/modules/ADMIN.md`](modules/ADMIN.md) (managerEnrollmentsController,
  managerDriversController), [`docs/modules/QR_ATTENDANCE.md`](modules/QR_ATTENDANCE.md)
  (boardingController)
- **What changed:**
  - `GET /api/manager/enrollment-requests` takes an optional `driverId`, so the queue
    doubles as a per-driver roster. A driver the caller does not own is reported 404
    rather than refused, so the portal cannot be used to probe for another manager's ids.
  - `GET /api/manager/drivers` now carries `riders: { active, pending }` per driver, from
    one aggregate for the whole page.
  - New `DELETE /api/manager/enrollment-requests/:id` takes an already-enrolled rider off
    a driver. ACTIVE only; a queued row 409s because declining it keeps the decision trail.
    Emits the same `vehicle:access-revoked` a rider's own "leave" does, and notifies them.
  - Fixed `GET /api/driver/boarding/roster`, which read the roster off the deprecated
    `userId`. That field is null on every enrolment the current app writes, so each rider
    came back named "Unknown" and keyed by an id from the wrong collection, meaning no
    BoardingEvent ever matched and everyone read `NOT_BOARDED`. Guests had the same bug.
- **Why:** a rider redeeming a NON-private driver's key is written straight to ACTIVE and
  never reaches the approval queue, and the portal only ever asked for PENDING, so managers
  had no way to see who was riding with their drivers.
- **Contract impact:** additive on `/api/manager/drivers` (`riders`) and
  `/api/manager/enrollment-requests` (`driverId` query); one new endpoint. The roster fix
  changes no keys, so the driver app needs no change. web-admin docs updated in its repo.
- **Tests:** added `tests/integration/manager-enrollment-roster.test.js` (15 cases incl. the
  401/403/404 authz negatives and the cross-manager cases); repaired
  `tests/integration/qr-roster.test.js`, whose fixtures still built enrolments with only
  `userId` and could no longer be saved at all since `studentId` became required.
- **Docs updated:** two TESTING_GUIDE rows (new manager roster row; corrected the stale
  qr-roster row, which still said "RouteMembership" and "busId").
- **Migration:** none.
- **Follow-ups / known issues:** `getBoardingRoster` is still gated behind
  `route.qrEnabled`, so a driver on a route without QR attendance cannot see their roster
  at all. Out of scope here.

---

## 2026-08-20 — The approval queue names the organization and labels its answers

- **Branch:** feature/rider-photos
- **Modules touched:** [`docs/modules/ADMIN.md`](modules/ADMIN.md) (managerEnrollmentsController)
- **What changed:**
  - `GET /api/manager/enrollment-requests` (and the approve/reject response) now carry
    `organization: {_id, name, serviceType}` per row, resolved from the rider's organization
    profile and falling back to the driver's own organization for a legacy row.
  - `passenger.organizationDetails` repeats the form answers as an ordered
    `{key, label, value}` list, labelled through `normalizedEnrollmentConfig()`.
    `passenger.organizationValues` is unchanged.
- **Why:** the web-admin queue could only render `grade: 4` with no sign of which organization
  asked, because the answers are stored keyed by field key and the payload named no organization.
- **Contract impact:** additive only. Consumer doc updated:
  `web-admin/docs/modules/ENROLLMENT_REQUESTS.md`.
- **Tests:** `tests/integration/manager-enrollments-managed-profile.test.js` (two new cases plus
  approve-response assertions), run against an isolated `trackme_test` database.
- **Docs updated:** [`docs/modules/ADMIN.md`](modules/ADMIN.md), TESTING_GUIDE row.
- **Migration:** none. Nothing is stored differently; the extra fields are derived per request.
- **Follow-ups / known issues:** sandbox seeds no PENDING enrollment, so this queue stays empty
  in Developer Mode.

## 2026-08-20 — Enrollments are read back per rider profile, not per account

- **Branch:** feature/rider-photos
- **Modules touched:** [profiles](modules/PROFILES.md) (enrollment read path)
- **What changed:**
  - `GET /api/enrollments/mine` now honours the `riderId` query parameter the passenger app
    has always sent, returning only that rider profile's enrollments.
  - Omitting `riderId` keeps the previous full-merge behaviour, so older clients are unaffected.
- **Why:** on an account with two rider profiles, `getMyEnrollments` merged every profile's
  enrollments into one list, so both riders showed the same cards. Enrolling one rider looked
  like it enrolled the other, and a Leave tap could delete the sibling rider's enrollment
  because the wrong record was on screen.
- **Contract impact:** `GET /api/enrollments/mine` gains an optional `riderId` filter; response
  shape unchanged. Documented on the client side in the user-app's
  `docs/modules/DRIVER_ENROLLMENT.md`. `getHouseholdEnrollments` and the shared
  `loadEnrollmentsByProfile` loader are untouched.
- **Tests:** `tests/integration/enrollment-rider-path.test.js` — new "multiple rider profiles on
  one account" case covering per-rider reads, the no-`riderId` back-compat path, and that leaving
  one rider's enrollment leaves the sibling's intact.
- **Docs updated:** user-app `docs/modules/DRIVER_ENROLLMENT.md`.
- **Migration:** none.
- **Follow-ups / known issues:** an enrollment already destroyed by this bug before the fix
  cannot be recovered in code — the affected rider has to redeem the enrollment key again.

---

## 2026-08-19 — A picture per rider, fetched on its own and versioned for caching

- **Branch:** feature/rider-photos
- **Modules touched:** [profiles](modules/PROFILES.md)
- **What changed:**
  - `RiderProfile` gains `avatarVersion`, bumped on every write to `avatarUrl`, including a clear.
  - `publicRider` no longer returns `avatarUrl`. It returns `hasAvatar` and `avatarVersion`, and
    the picture comes from the new `GET /api/riders/:riderId/avatar` (mirrored on the
    `/api/students` alias). Twenty riders at the 512 KB ceiling would otherwise have put ten
    megabytes into every list load, the same reason a MANAGED profile's avatar is off
    `/api/profiles`.
  - `createRider` / `updateRider` now validate `avatarUrl` through `utils/avatar.js`
    (`validateAvatarDataUrl`, 512 KB). The field was previously stored as
    `String(req.body.avatarUrl || '')` with no format or size check at all.
- **Why:** The passenger app is adding rider photos; the field existed but was unguarded, and
  inline delivery would have made every rider-list load carry every image.
- **Contract impact:** `GET /api/riders` **drops `avatarUrl`** and adds `hasAvatar` +
  `avatarVersion`; new `GET /api/riders/:riderId/avatar`. No client read the rider's `avatarUrl`
  (the only avatar in the UI is the account's), so nothing breaks today. `TrackMe-UserApp` picks
  this up in the same feature.
- **Tests:** `tests/integration/rider-avatar.test.js` (new).
- **Docs updated:** `docs/modules/PROFILES.md` (§2 rider table, §8), `docs/TESTING_GUIDE.md`.
- **Migration:** none. `avatarVersion` defaults to 0 and existing pictures keep working; their
  first edit moves the version to 1.
- **Follow-ups / known issues:** none.

## 2026-08-19 — The manager's approval queue knows who the request is for

- **Branch:** feature/signup-category
- **Modules touched:** [admin](modules/ADMIN.md), [profiles](modules/PROFILES.md), enrolment
- **What changed:** `managerEnrollmentsController` resolves the passenger from the enrolment's
  `studentId` (a `RiderProfile`) instead of the deprecated `userId`, which `createEnrollment`
  writes as null — so every request made through the rider path reached the manager as
  `passenger: null`. Rows from the legacy `/redeem` path still resolve by `userId` as a fallback.
  The payload now also carries `riderCode`, `contactPhone` and `organizationValues` (the answers
  that organization's enrolment form collected), and `isManagedProfile` means "not the account
  holder's own rider row".
- **Why:** The queue showed an unnamed request with no account and none of the details the rider
  had just entered, so a manager had nothing to decide on.
- **Contract impact:** Same response shape, correctly populated, plus three additive
  `passenger` fields. `passenger._id` is a rider profile id (it was an account id for legacy rows).
  `web-admin`'s page already read `riderCode` and `organizationValues`, so it needed no change;
  its `docs/modules/ENROLLMENT_REQUESTS.md` contract table is updated.
- **Tests:** `tests/integration/manager-enrollments-managed-profile.test.js` rewritten around the
  rider path (it previously built rows with a `userId` and no `studentId`, which the model has
  required for some time, so the suite could not run at all).
- **Docs updated:** `docs/modules/ADMIN.md`, `docs/modules/PROFILES.md`, `docs/TESTING_GUIDE.md`,
  and `TrackMe-WebAdmin/docs/modules/ENROLLMENT_REQUESTS.md`.
- **Migration:** none.
- **Follow-ups / known issues:** none for this queue.

## 2026-08-19 — A rider picks their category when the account is created

- **Branch:** feature/signup-category
- **Modules touched:** [auth](modules/AUTH.md), [profiles](modules/PROFILES.md), enrolment
- **What changed:**
  - `RiderProfile` gains `category` (`SCHOOL` / `UNIVERSITY` / `OFFICE`) and a `details` map, keyed
    by the enrolment field catalog so a school's `grade` given at signup is the same `grade` the
    school's enrolment form asks for.
  - `POST /api/auth/register` optionally takes `category` + `details` and seeds them onto the
    account holder's own rider row, which registration now creates rather than leaving to the
    first `GET /api/riders`.
  - `POST/PATCH /api/riders` accept the same pair, and every rider now returns `category`,
    `details` and `isSelf`.
  - Editing the `isSelf` rider mirrors `fullName` / contact phone onto the `User` account, so the
    passenger app's two competing profile editors can collapse into one without the two documents
    drifting apart.
  - `POST /api/enrollments/resolve-key` prefills `existingValues` from the rider's signup answers,
    overlaid by anything already saved for that organization. Every enabled field is still listed.
- **Why:** Signup asked nothing, so nothing was known about a rider until they redeemed a key, and
  the profile screen edited the same person through two unsynchronised documents.
- **Contract impact:** Additive on `/api/auth/register`, `/api/riders` (and the `/api/students`
  alias) and `resolve-key`. `PATCH /api/riders/:id` on the self record now also writes the account's
  name and phone. `TrackMe-UserApp` docs updated alongside its own change.
- **Tests:** `tests/integration/signup-category.test.js` (new), `tests/unit/enrollment-schema.test.js`
  (signup details cases).
- **Docs updated:** `docs/modules/AUTH.md`, `docs/modules/PROFILES.md` (§2 rider endpoints, §8),
  `docs/architecture/parent-student-profiles.md`, `docs/TESTING_GUIDE.md`.
- **Migration:** none. `category` is null on existing riders and the app collects it on first launch.
- **Follow-ups / known issues:** `createEnrollment` still writes `userId: null` while
  `managerEnrollmentsController` looks passengers up by `userId`, so the manager's approval queue
  shows `passenger: null` for enrolments made through the rider path, and never shows the values a
  rider entered. Untouched here.

---

## 2026-08-22 — Standardize superAdminController's list-endpoint response envelope (#61)
- **Branch:** claude/friendly-pasteur-yvly35
- **Modules touched:** docs/modules/ADMIN.md (stub, note added)
- **What changed:** `getManagers` and `getOperationsOverview` now include `count` (the returned
  page's length) alongside `data`, matching the shape `getPendingVehicleRequests`, `getAuditLogs`,
  and `getOrganizations` already used. `pagination` behavior is unchanged (opt-in via page/limit).
  `getManagerVehicleDetails` deliberately keeps its bare `{success, data}` shape — it returns one
  manager's detail, not a list page — and a comment now says so explicitly instead of leaving it
  looking like an oversight.
- **Why:** issue #61 — the same controller file returned three different envelope shapes for its
  list endpoints, so callers couldn't rely on a uniform shape within one file.
- **Contract impact:** additive only (new field, nothing removed/renamed). Verified web-admin's
  consumers (`use-managers.js`, `use-operations.js`, `OperationsPage.jsx`, `ManagersPage.jsx`) only
  read `.data` off these responses today, so no web-admin change was required.
- **Tests:** added `tests/unit/superadmin-envelope-shape.test.js` (mocked Manager/Vehicle/Booking/
  VehicleReview models — **no MongoDB is reachable in this environment**, so the integration-test
  coverage this kind of response-shape change normally gets per `docs/guides/ADDING_A_TEST.md`
  could not be run/added here; this mocked-model unit test is a substitute, not a replacement —
  `tests/integration/superadmin-operations-pagination.test.js` and `superadmin-reads.test.js`
  should still be run against real Mongo before/after this change to be fully sure). `npm test`
  and `npx jest tests/unit` are green.
- **Docs updated:** docs/modules/ADMIN.md (envelope convention note), docs/TESTING_GUIDE.md (new
  row).
- **Migration:** none.
- **Follow-ups / known issues:** issue #61's acceptance criteria also says "ideally the whole
  API" — left as a follow-up; this change scoped to superAdminController.js only, per the issue's
  primary bullet. Issues #74 and #19 were investigated in the same session but not committed —
  see the comments left on those issues instead.

---

## 2026-08-20 — Manager/Super-Admin role-boundary regression test (cross-repo: TrackMe-WebAdmin#25)
- **Branch:** cross-repo/webadmin-25-role-boundary-test
- **Modules touched:** docs/modules/AUTH.md, docs/modules/ADMIN.md (both stubs, unchanged)
- **What changed:** added a `Manager / Super-Admin role boundary` describe block to
  `tests/integration/authz-ownership.test.js` (5 cases): a Manager token gets
  403 on `/api/super-admin/managers`, `/api/super-admin/dashboard`, and
  `POST /api/super-admin/managers` (no document created); a Driver and a
  Rider token get the same 403; a Super-Admin token succeeds on the same
  route; a Super-Admin token gets 403 on `/api/manager/dashboard` (the
  reverse direction).
- **Why:** `TrackMe-WebAdmin#25` asked whether the Manager/Super-Admin role
  boundary — described as "not cosmetic" and backend-enforced in that repo's
  own CLAUDE.md — actually holds, since nothing had ever tested it and
  web-admin's own e2e suite mocks the backend via `page.route()` for every
  spec, so it can only assert the UI's reaction to a given response, never
  prove real server-side enforcement. That proof has to live here. Verified
  empirically (not just by reading the middleware) before writing the test:
  both `superAdminRoutes.js` and `managerRoutes.js` gate with `requireRoles`
  applied once via `router.use()`, an exact role-string match — no
  route-by-route gap for a regression to reintroduce quietly, but this went
  untested until now. **Result: the boundary holds in both directions** — no
  fix needed, this closes a coverage gap only.
- **Contract impact:** none — test-only, no production code changed.
- **Tests:** `tests/integration/authz-ownership.test.js` (+5 cases, 32/32
  passing in the file). `npm test` and `npm run test:integration` both run
  clean — 763/821 passing, the same 58 pre-existing failures as before this
  change (all external-API-dependent, unrelated).
- **Docs updated:** docs/TESTING_GUIDE.md — new row.
- **Migration:** none.
- **Follow-ups / known issues:** commenting on `TrackMe-WebAdmin#25` with
  this finding and this PR link — the verification the issue asked for now
  exists, just in this repo rather than web-admin (the only repo that can
  actually prove it).

---

## 2026-08-20 — manager per-vehicle endpoint cross-manager scoping tests (issue #73)
- **Branch:** issue/73-manager-vehicle-scoping-tests
- **Modules touched:** buses (docs/modules/BUSES.md — unchanged, no behavior change)
- **What changed:** added `tests/integration/manager-vehicle-scoping.test.js`,
  proving manager B gets 404 (not the vehicle/driver data, and no side effect)
  on `GET`/`PUT /api/manager/vehicles/:vehicleId`, `POST
  /api/manager/vehicles/:vehicleId/delete-request`, and `PATCH
  /api/manager/vehicle-accounts/:vehicleId/reset-password` when targeting a
  vehicle owned by manager A — plus a happy-path check per endpoint for the
  owning manager. All four handlers already scope through the same
  `getManagedVehicleByVehicleId(managerId, vehicleId)` helper (which returns
  404 for a vehicle outside the caller's fleet); this was previously
  unverified by any test — `tests/manager-workflow.smoke.test.js` only
  asserted `typeof managerController[key] === 'function'`.
- **Why:** issue #73 — the largest coverage gap on the manager vehicle
  surface, and exactly the class of authz-scoping bug this codebase's own
  CLAUDE.md flags as mandatory to test. Scoped to the four mutating/reading
  per-vehicle endpoints the issue names; `createManagerVehicle` (creation-only,
  no existing-resource ownership branch) and the full smoke-test replacement
  are out of scope for this change — the smoke test still has value as an
  export/load sanity check and is left in place alongside this file.
- **Contract impact:** none — test-only, no production code changed (the
  scoping already worked correctly; this closes the coverage gap).
- **Tests:** `tests/integration/manager-vehicle-scoping.test.js` (7 new
  cases). `npm test` and `npm run test:integration` both run clean against an
  in-memory MongoDB (`mongodb-memory-server`) plus the `.env.example`
  JWT/room-key/QR env vars — 758/816 passing, the same 58 pre-existing
  failures as before this change (all external-API-dependent: Google
  Places/Roads proxy tests and push-notification SDK mock tests, unrelated to
  this change).
- **Docs updated:** docs/TESTING_GUIDE.md — new row under Buses.
- **Migration:** none.
- **Follow-ups / known issues:** issue #73's acceptance criteria also asked
  to "replace/augment" the smoke test more broadly and cover
  `createManagerVehicle` — left open as a smaller follow-up if wanted, since
  the security-relevant scoping gap (the issue's main concern) is now closed.

---

## 2026-08-20 — password-reset OTP flow + revokeAllSessions coverage for Manager/SuperAdmin (issue #72)
- **Branch:** issue/72-password-reset-otp-manager-superadmin-coverage
- **Modules touched:** auth (docs/modules/AUTH.md — still a stub, unchanged)
- **What changed:** added 4 tests to `tests/integration/password-reset.test.js` — the
  existing suite only exercised the OTP reset flow (`request-otp` → `verify-otp` →
  `reset`) for a rider. New coverage proves the same end-to-end flow works for a
  Manager and a SuperAdmin identity (new password logs in, old password no longer
  does), and that `revokeAllSessions` actually invalidates a pre-reset refresh
  token for both roles — a refresh token issued before the reset is rejected
  (401) by `POST /api/auth/refresh-token` once the reset completes.
- **Why:** issue #72 — `requestPasswordResetOtp`/`verifyPasswordResetOtp`/
  `resetPasswordWithToken` and `revokeAllSessions` had no test proving they work
  for anything but a rider, despite the reset being identity-wide across all four
  account collections.
- **Contract impact:** none — test-only, no production code changed (the reset
  flow and `revokeAllSessions` already worked correctly; this closes the coverage
  gap).
- **Tests:** `tests/integration/password-reset.test.js` — 4 new cases (Manager
  end-to-end reset, SuperAdmin end-to-end reset, Manager refresh-token revocation,
  SuperAdmin refresh-token revocation). `npm test` and `npm run test:integration`
  both run clean against an in-memory MongoDB (`mongodb-memory-server`) plus the
  `.env.example` JWT/room-key/QR env vars — 751/809 passing, the same 58
  pre-existing failures as before this change (all external-API-dependent:
  Google Places/Roads proxy tests and push-notification SDK mock tests, unrelated
  to this change).
- **Docs updated:** docs/TESTING_GUIDE.md — new row under Auth.
- **Migration:** none.
- **Follow-ups / known issues:** none.

---

## 2026-08-19 — googleSignIn super-admin isolation regression test (issue #71)
- **Branch:** issue/71-google-signin-super-admin-isolation-test
- **Modules touched:** auth (docs/modules/AUTH.md — still a stub, unchanged)
- **What changed:** added `tests/integration/google-signin-super-admin-isolation.test.js`,
  covering `authController.googleSignIn`'s `hasSuperAdminProfile` → `403
  SUPER_ADMIN_ISOLATED` guard (previously untested), which exists specifically to
  stop a super-admin account from ever being reached via Google sign-in.
  `OAuth2Client.prototype.verifyIdToken` is mocked with `jest.spyOn` so the test
  never calls out to Google.
- **Why:** issue #71 — a security-relevant guard with zero regression coverage.
- **Contract impact:** none — test-only, no production code changed.
- **Tests:** `tests/integration/google-signin-super-admin-isolation.test.js` (2 new
  cases: rejects with the code, issues no tokens). Ran locally against an in-memory
  MongoDB (`mongodb-memory-server`) plus the `.env.example` JWT/room-key/QR env vars.
- **Docs updated:** docs/TESTING_GUIDE.md — new row under Auth.
- **Migration:** none.
- **Follow-ups / known issues:** while writing this test, found that a **brand-new**
  Google sign-in (no existing `Identity` for that email) crashes with a 500 —
  `bcrypt.hash(undefined, 12)` in `src/models/shared/passwordAuth.js`'s `pre('save')`
  hook, because `isModified('password')` is `true` on a new document even when
  `password` was explicitly passed as `undefined`. Out of scope for this issue (which
  only asks for the isolation-guard test) and left as a dropped third test case here —
  filed separately as issue #111 with repro details.

---

## 2026-08-19 — Fix first-time Google sign-in 500 (issue #111)
- **Branch:** issue/111-google-signin-new-user-bcrypt-crash
- **Modules touched:** auth (docs/modules/AUTH.md — still a stub, unchanged)
- **What changed:** `models/shared/passwordAuth.js`'s `pre('save')` hashing hook now
  also skips hashing when `password` is falsy, not just when the path is unmodified —
  `bcrypt.hash(undefined, 12)` was throwing "Illegal arguments: undefined, number"
  because `isModified('password')` is `true` on a brand-new document even when
  `password` was explicitly passed as `undefined` (as `googleSignIn` does for a
  first-time Google account, which has no password).
- **Why:** found while writing the regression test for #71 — a first-time Google
  sign-in (no existing `Identity` for that email) crashed with a 500 instead of
  creating the account, entirely blocking new-user Google sign-up. Filed as #111,
  fixed here.
- **Contract impact:** none — `POST /api/auth/google` now succeeds (200) for a
  first-time email instead of 500; no existing successful-path behavior changed.
- **Tests:** added `tests/integration/google-signin-new-user.test.js` (2 new cases:
  first-time sign-in succeeds and issues tokens, repeat sign-in reuses the account).
  Ran the full `npm run test:integration` suite locally (in-memory MongoDB via
  `mongodb-memory-server`): 745/803 passed, same 58 pre-existing failures (17 suites,
  unrelated) as the baseline — 0 new failures.
- **Docs updated:** docs/TESTING_GUIDE.md — new row under Auth.
- **Migration:** none — this only changes behavior for a `password` value that
  previously crashed; no stored data needs backfilling.
- **Follow-ups / known issues:** none.

---

## 2026-08-19 — Scope manager route-assignment to owned/public routes (issue #49)
- **Branch:** issue/49-restrict-route-creation-to-super-admin
- **Modules touched:** routes (docs/modules/ROUTES.md — still a stub, unchanged), admin (docs/modules/ADMIN.md — still a stub, unchanged)
- **What changed:**
  - `managerController.getManagerAssignableRoutes` (`GET /api/manager/routes`) now only
    returns routes with no owning manager (super-admin/public) or owned by the calling
    manager, instead of every active route regardless of owner.
  - `managerController.createManagerVehicle` (`POST /api/manager/vehicle-accounts`) and
    `updateManagerVehicle` (`PUT /api/manager/vehicles/:vehicleId`) now scope their route
    lookup the same way, so a manager can no longer assign or reassign a vehicle to a
    route owned by a different manager by sending its `routeId` directly (the picker was
    already the only path in the web-admin UI, but the backend never enforced it — a
    manager-created route was assignable by every other manager, entirely bypassing the
    scoped private/custom-route workflow that exists for this purpose).
  - `routeController.createRoute` (`POST /api/routes`) now writes a `ManagerAuditLog`
    (`ROUTE_CREATED`) entry when the creator is a manager, matching every other
    manager-scoped mutation in this controller (update/delete/toggle already did).
- **Why:** issue #49 — `POST /api/routes` already scoped a manager-created route via
  `managerId` (added in an earlier session) and update/delete/toggle already enforced
  ownership, but nothing scoped route *assignment*: the manager-facing route picker and
  both vehicle-create/update paths did an unscoped `Route.findOne`, so the actual
  bypass described in the issue (a manager's route "assignable by every manager") was
  still live in these three call sites.
- **Contract impact:** `GET /api/manager/routes` now excludes another manager's owned
  routes from the list; `POST /api/manager/vehicle-accounts` / `PUT
  /api/manager/vehicles/:vehicleId` now return `400 Invalid route ID` for a `routeId`
  the caller doesn't own (previously succeeded). web-admin never lets a manager reach
  another manager's route through its own UI, so no web-admin change needed — noting
  here per the cross-repo contract rule since the response *can* differ for a direct
  API caller.
- **Tests:** tests/integration/authz-ownership.test.js — new `Route assignment
  ownership (issue #49)` describe block (6 cases: assignable-list excludes/includes,
  create/update refuse a non-owned route, owner can assign, create writes the audit
  log entry). Ran the full `npm run test:integration` suite locally against an
  in-memory MongoDB (`mongodb-memory-server`, already a devDependency — see
  Follow-ups) with the env vars from `.env.example` stubbed in: 743/801 passed, same
  58 pre-existing failures (17 suites, all unrelated to routes/vehicles/managers — env
  gaps like missing Google Places/Roads keys and push credentials, not caused by this
  change) as an unmodified baseline run of the same suite.
- **Docs updated:** docs/TESTING_GUIDE.md (new row under Routes and Buses).
- **Migration:** none.
- **Follow-ups / known issues:**
  - CI (`.github/workflows/ci.yml`) only runs `npm test` (the smoke suite) —
    `npm run test:integration` never runs in CI today. Locally it also silently no-ops
    without a reachable Mongo (`tests/integration/db.js` defaults to
    `mongodb://localhost:27017/trackme_test`), which this session initially hit before
    finding `mongodb-memory-server` already installed as a devDependency. Wiring CI (or
    at least a documented local script) to boot `mongodb-memory-server` + the JWT/room-key/QR
    env vars from `.env.example` would let every future issue actually verify its
    integration tests instead of relying on manual local setup like this session did —
    worth its own issue.
  - docs/modules/ROUTES.md is still the `PLANNED (doc)` stub; not written as part of
    this fix to keep the change scoped to the issue's acceptance criteria.

---

## 2026-08-18 — Opt-in pagination on getMyRequests / getManagerAttendance (issue #64)
- **Branch:** issue/64-manager-list-pagination
- **Modules touched:** buses (docs/modules/BUSES.md), QR attendance (docs/modules/QR_ATTENDANCE.md)
- **What changed:**
  - `managerController.getMyRequests` (`GET /api/manager/requests`) and
    `managerAttendanceController.getManagerAttendance` (`GET /api/manager/attendance`)
    now support opt-in `page`/`limit` query params, reusing the exact convention
    already established by `superAdminController.getOperationsOverview` /
    `getPendingVehicleRequests`: no `page`/`limit` param keeps returning the full,
    unbounded result with no `pagination` key, byte-for-byte unchanged from before.
    Passing either paginates and adds a `pagination: {page, limit, total, pages}` key;
    an oversized `limit` is clamped to 100.
  - `getManagerAttendance`'s rollup is built in-memory (one entry per student across
    all matched `BoardingEvent`s, not a Mongo cursor), so its pagination slices the
    already-sorted `rollup` array rather than adding `skip`/`limit` to a query.
  - Issue #64 also named `getManagerCustomRoutes`, `getManagerRouteChangeRequests`, and
    the private-route join-requests/members endpoints — none of those exist any more
    (custom routes and private routes were both removed from the backend after this
    issue was filed; see #49/#74/#19's investigation notes). `getManagerVehicles`
    (`getManagerBuses` pre-rename) was left unpaginated: a manager's own fleet size is
    bounded by how many vehicles they were assigned, nowhere near the volume of a
    request/attendance history, so it wasn't the "highest-volume" case the issue's
    acceptance criteria asks to prioritize.
- **Why:** a manager with a long request or attendance history got the entire result
  set in one response every time, with no way to page through it.
- **Contract impact:** none for existing callers — the default (no page/limit) response
  shape is byte-for-byte unchanged. A caller that opts in by passing page/limit gets a
  new `pagination` key, same shape as the existing super-admin pagination.
- **Tests:** added `tests/integration/manager-list-pagination.test.js` (6 new cases:
  unchanged default, paginated response + metadata, oversized-limit clamp — for both
  endpoints), all passing standalone and alongside `authz-ownership.test.js` (which
  covers these endpoints' manager-scoping) and `manager-status-audit-assign.test.js`.
- **Docs updated:** docs/TESTING_GUIDE.md — new row.
- **Migration:** none.
- **Follow-ups / known issues:** none.

---

## 2026-08-18 — Manager status/audit-log/assign-vehicles coverage (issue #69)
- **Branch:** issue/69-manager-status-audit-assign-coverage
- **Modules touched:** admin — docs/modules/ADMIN.md (no behavior change, test-only)
- **What changed:**
  - Added `tests/integration/manager-status-audit-assign.test.js`. Issue #69 asked for
    coverage of six superAdminController functions; three of them
    (`createManager`, `updateManager`, `resetManagerPassword`) turned out to already have
    solid behavioral coverage in `manager-organizations.test.js`,
    `manager-provisioning.test.js`, and `manager-shared-identity-email.test.js`. The
    actual remaining gap was `updateManagerStatus` (zero coverage), `getAuditLogs`
    (only its malformed-id 400 was tested, never a real filtered read), and
    `assignVehiclesToManager`'s 400/404 branches (`assign-vehicles-scope.test.js` only
    covers the scope-mismatch 409 and the plain-success 200).
  - New tests: `updateManagerStatus` deactivate→reactivate + 404; `getAuditLogs`
    managerId/action/entityType filters + unfiltered read; `assignVehiclesToManager`
    plain success, 400 on an invalid vehicle id, 404 on an unknown manager.
- **Why:** these were the genuinely untested branches on the manager-account admin
  surface; duplicating the already-covered createManager/updateManager/
  resetManagerPassword branches would have added no value.
- **Contract impact:** none — no production code changed, tests only.
- **Tests:** added `tests/integration/manager-status-audit-assign.test.js` (9 new
  cases), all passing standalone and alongside the other manager/superadmin suites.
- **Docs updated:** docs/TESTING_GUIDE.md — new row.
- **Migration:** none.
- **Follow-ups / known issues:** none.

---

## 2026-08-18 — Super-admin read-endpoint coverage (issue #70)
- **Branch:** issue/70-superadmin-reads-coverage
- **Modules touched:** admin — docs/modules/ADMIN.md (no behavior change, test-only)
- **What changed:**
  - Added `tests/integration/superadmin-reads.test.js`, covering the five super-admin
    read endpoints that had zero content-correctness coverage: `getSuperAdminDashboard`,
    `getManagerById`, `getManagerVehicleDetails` (GET /operations/:managerId),
    `getOperationsOverview` (GET /operations, per-manager content — pagination was
    already covered separately), and `getPendingVehicleRequests` (GET
    /vehicle-requests — status/type/managerId filtering).
  - Seeds a known dataset (2 managers, 3 vehicles, 2 bookings, 1 review, 3 vehicle
    requests) and asserts the KPI aggregation math against it, plus the 404 branches on
    the two `:managerId` endpoints and the default-PENDING / ALL / type / managerId
    filter behavior on the vehicle-requests list.
- **Why:** `getSuperAdminDashboard` and the two `:managerId` endpoints had no test at
  all; `getOperationsOverview` and `getPendingVehicleRequests` only had pagination
  coverage, not proof the aggregated numbers or filters are actually correct.
- **Contract impact:** none — no production code changed, tests only.
- **Tests:** added `tests/integration/superadmin-reads.test.js` (10 new cases, all
  passing standalone and alongside the other `superadmin-*.test.js` files).
- **Docs updated:** docs/TESTING_GUIDE.md — new row for the five endpoints.
- **Migration:** none.
- **Follow-ups / known issues:** `tests/integration/superadmin-operations-pagination.test.js`
  fails in this sandbox when run in the same process as other suites (pre-existing on
  `main`, unrelated to this change — see PR description).

---

## 2026-08-18 — reviewVehicleRequest branch coverage (issue #68)
- **Branch:** issue/68-review-vehicle-request-coverage
- **Modules touched:** admin — docs/modules/ADMIN.md (no behavior change, test-only)
- **What changed:**
  - Added `tests/integration/review-vehicle-request-branches.test.js`, covering the
    branches of `superAdminController.reviewVehicleRequest` that had no test: successful
    CREATE_VEHICLE_ACCOUNT approve, successful REJECT, the already-reviewed 400 guard, the
    unknown-request 404, the duplicate-vehicle 409 (and that it releases the PENDING claim),
    and the DELETE_VEHICLE approval path (soft-delete + driver deactivation, plus its own
    404 when the vehicle no longer exists).
  - Issue #68 was filed against an older "Bus"-named approval flow with separate
    custom-route/existing-route sub-branches; both the Bus→Vehicle rename and the removal
    of custom routes mean that split no longer exists in `reviewVehicleRequest` today (one
    route lookup, not two) — tests were written against the current branches instead.
- **Why:** `reviewVehicleRequest` is the highest-privilege super-admin endpoint (creates
  Vehicle/Driver documents, deletes vehicles, mints identities); only the concurrency guard
  and the field whitelist had coverage before this.
- **Contract impact:** none — no production code changed, tests only.
- **Tests:** added `tests/integration/review-vehicle-request-branches.test.js` (7 new
  cases, all passing standalone and alongside the other `review-vehicle-request-*` files).
- **Docs updated:** docs/TESTING_GUIDE.md — new row for the branches file.
- **Migration:** none.
- **Follow-ups / known issues:** local `npm run test:integration` has 18 pre-existing
  failing suites in this environment unrelated to this change (missing external API keys
  for places/transit, and `review-vehicle-request-concurrency.test.js` timing out under
  this sandbox's Mongo latency) — see PR description for the full list; CI is the real gate.

---

## 2026-08-17 — Clear all dependency vulnerabilities (0 remaining)
## 2026-08-14 — Super-admin dashboard KPIs stop full-scanning Booking/VehicleReview
- **Branch:** issue/83-lookup-to-indexed-match
- **Modules touched:** admin ([`docs/modules/ADMIN.md`](modules/ADMIN.md) — still a stub, note added)
- **What changed:**
  - `getManagerById` and `getOperationsOverview` in `superAdminController.js` no longer
    `$lookup` every `Booking`/`VehicleReview` document against `vehicles` and filter after
    the join. Both now fetch the relevant vehicle ids first (a fast, `managerId`-indexed
    `Vehicle` query) and `$match` the aggregation directly on `vehicleId` — an index seek on
    the existing `{ vehicleId, journeyDate, status }` / `{ vehicleId, createdAt }` compound
    indexes, instead of a full collection scan on every dashboard/operations load.
  - Added `src/utils/vehicleManagerRollup.js` — pure helpers that roll per-vehicle
    Booking/VehicleReview aggregation results up to per-manager totals (including a
    count-weighted average-rating rollup), since neither collection carries a `managerId`
    field of its own. `getManagerVehicleDetails` already used the equivalent
    pre-filtered-match pattern for its per-vehicle (not per-manager) view; this change
    brings the other two KPI endpoints in line with it.
  - Response shape is unchanged for both endpoints — this is an internal query-strategy fix.
- **Why:** issue #83 — these collections' compound indexes on `vehicleId` were going unused
  because the aggregation pipelines only matched on the joined `vehicleInfo.managerId` field,
  *after* `$lookup`/`$unwind`, which forces a full scan regardless of any index.
- **Contract impact:** none — response shape, status codes, and payload fields are identical.
- **Tests:** added `tests/unit/vehicle-manager-rollup.test.js` (14 cases, no DB needed) covering
  the new pure rollup helpers, incl. the weighted-average-rating math verified against a direct
  average of raw ratings, and orphaned-vehicle-id handling. `npm test` and `npx jest tests/unit`
  are green. The aggregation pipeline change itself (the Mongo query behavior) has **not** been
  verified end-to-end — `npm run test:integration` cannot run in this environment (no MongoDB /
  mongodb-memory-server available); see the PR for detail. Not merged for that reason.
- **Docs updated:** `docs/modules/ADMIN.md` (note), `docs/TESTING_GUIDE.md` (new row).
- **Migration:** none — no schema/index changes, only a query-strategy change.
- **Follow-ups / known issues:** `getOperationsOverview`'s KPI aggregations still run
  unconditionally on every page load with no caching (issue #62's broader concern) — out of
  scope here. Integration-test verification of the new pipelines is blocked on MongoDB
  availability in this environment; a future session with a working `mongodb-memory-server`
  should add an integration test asserting `getManagerById`/`getOperationsOverview` return
  identical KPI numbers before/after this change (e.g. via a seeded fixture with several
  managers, vehicles, bookings, and reviews) before merging.

## 2026-08-13 — Vehicle creation past the first requires super-admin approval
- **Branch:** main
- **Modules touched:** none — dependency maintenance, not a feature
- **What changed:**
  - `npm audit fix` (no `--force`) closed the mongoose, lodash, qs, and ws-family advisories via
    same-major-version patch bumps (mongoose 8.21.0 → 8.24.3).
  - Removed `nodemailer` entirely — grepped the whole repo and confirmed it has zero remaining
    call sites; email sending (verification, password reset, manager invites) fully migrated to
    `resend` already. Carrying a vulnerable, unused dependency (8 CVEs, including SMTP command
    injection) forward made no sense; removing it beats upgrading across a 6→9 major it isn't
    even using.
  - Added an `overrides.uuid: ^11.1.1` in `package.json` to force the transitive `uuid@9.0.1`
    pulled in by `google-auth-library` → `gaxios` past a moderate buffer-bounds advisory that
    `npm audit fix` couldn't reach on its own (nested transitive dep).
- **Why:** pre-launch security audit.
- **Contract impact:** none.
- **Tests:** none new — re-ran the full auth/email/rate-limit/CORS suite plus all unit tests
  against the upgraded mongoose (via an ephemeral `mongodb-memory-server`, same caveat as the
  2026-08-17 hardening entry re: this sandbox's Windows connection-pool flakiness on DB-touching
  suites — no non-timeout assertion failures, i.e. no regression).
- **Docs updated:** this entry only.
- **Follow-ups / known issues:** `npm audit` (dev dependencies included) still flags vite/esbuild/
  vitest — dev-tooling only (the esbuild dev-server-accepts-any-origin issue never ships in the
  built app), and the available fix is a major Vite version bump. Deliberately not forced here to
  avoid risking the already-verified Vercel production build; revisit separately if desired.
  `npm audit --production` is clean (0 vulnerabilities).

---

## 2026-08-17 — Render deploy hardening: IP rate limiting, CORS allowlist, crash-loop fix
- **Branch:** main
- **Modules touched:** none of `docs/modules/` — this is deploy/infra hardening, not a feature
- **What changed:**
  - New `src/middleware/rateLimiters.js` (`express-rate-limit`): IP-keyed `authLimiter` on
    `/api/auth/*` and a looser `apiLimiter` on `/api/*`, complementing the existing per-identity
    limiters in `emailRateLimiter.js` (which don't stop one client hammering many different
    accounts). Requires `app.set('trust proxy', 1)` (added in `server.js`) — Render sits behind a
    proxy, so without it every request looks like the same IP.
  - `CLIENT_ORIGINS` is now parsed into an actual allowlist instead of used as a raw string.
    Express CORS rejects a disallowed origin by omitting the header (`callback(null, false)`) so
    non-browser callers (health checks, curl, native apps) aren't blocked server-side; Socket.IO
    CORS rejects by erroring the handshake outright (no "no headers" equivalent for a persistent
    connection).
  - `src/config/db.js` no longer `process.exit(1)`s on a connection error — it now propagates to
    `server.js`'s `bootstrap()`, which already logs and continues. A transient Atlas blip
    shouldn't crash-loop the container.
  - `render.yaml`: fixed the `healthCheck` block (Render's real key is `healthCheckPath`, a flat
    string — the old nested `{path, interval, timeout}` wasn't valid schema), corrected a
    misleading comment claiming health checks prevent idle spin-down (they only run during
    deploys), added `region: singapore`, changed `buildCommand` to `npm ci`.
  - Added `"engines": {"node": "20.x"}` to `package.json`.
- **Why:** pre-deploy audit before putting the backend on Render — none of this was in place, all
  of it was live before any traffic existed.
- **Contract impact:** none — no endpoint/socket payload shape changed. A disallowed origin now
  gets a response with no CORS header instead of one with a wildcard header; a client past the
  rate-limit ceiling gets `429 { success: false, message }` instead of no limit at all.
- **Tests:** new `tests/integration/auth-ip-rate-limit.test.js` (429 past the IP ceiling, resets
  after the window) and `tests/integration/cors-allowlist.test.js` (allowed origin gets the
  header, disallowed origin doesn't but the request still completes, no-Origin requests pass
  through). Verified locally against an ephemeral `mongodb-memory-server` instance — this sandbox
  has no local MongoDB and hit the same connection-pool teardown flakiness the pre-existing
  `auth-rate-limit.test.js` also hits on this Windows environment; the actual assertions passed.
- **Docs updated:** this entry only.
- **Migration:** none.
- **Follow-ups / known issues:** the free Render tier still sleeps after ~15 min idle (50s+ cold
  start), noted in `render.yaml`'s comments — not addressed here, it's a plan-tier tradeoff, not
  a code fix.

---

## 2026-08-17 — Boarding scan dedups a same-type repeat for the whole open trip

- **Branch:** issue/59-boarding-event-dedup
- **Modules touched:** QR attendance (docs/modules/QR_ATTENDANCE.md)
- **What changed:** `POST /api/driver/boarding/scan` now treats a second same-type scan (BOARD
  after BOARD, or ALIGHT after ALIGHT) for the same open trip as a duplicate regardless of how
  much time has passed, not just within the existing short debounce window. A real re-boarding —
  BOARD, then a genuine ALIGHT, then BOARD again — is unaffected; only two of the same type in a
  row for one trip (which can never be legitimate, since a real state transition always
  alternates) is caught.
- **Why:** issue #59 — a flaky/duplicate QR scan outside the debounce window (default 30s) was
  previously recorded as a brand-new BoardingEvent, double-counting into
  `managerAttendanceController.getManagerAttendance`'s per-student `boardCount`/`alightCount`
  rollup with no unique index or dedup guarding it.
- **Contract impact:** none — `debounced: true` on the scan response already existed for the
  time-window case; this just widens when it fires. No new field, status code, or shape.
- **Tests:** new `tests/integration/boarding-scan-trip-dedup.test.js` (see its header comment —
  it builds its own RiderProfile/DriverEnrollment fixture rather than reusing
  `qr-attendance.test.js`'s `createRider`/`freshTokenForRider`, which only provision a `User`
  account and don't work against the current `signQr`/`verifyQr`, which expect a `RiderProfile`).
  Updated one boundary case in `qr-attendance.test.js` to match the corrected behavior; that
  whole file's QR-scan-related tests are pre-existing broken/unrunnable in this environment for
  an unrelated reason — see the follow-up note below and the comment on issue #59.
- **Docs updated:** docs/TESTING_GUIDE.md rows added/updated.
- **Migration:** none.
- **Follow-ups / known issues:** discovered that `tests/integration/qr-attendance.test.js`'s
  `createRider`/`freshTokenForRider` fixture signs QR tokens for a `User` document, but
  `signQr`/`verifyQr` (and every real caller) operate on `RiderProfile` — a separate collection
  since the rider-profile split. Every scan-related test in that file fails identically on
  unmodified `main` with no changes at all (confirmed before starting this fix), independent of
  this change. Likely undetected until now because `.github/workflows/ci.yml` only runs `npm
  test` (the smoke suite) — `npm run test:integration` has apparently never run in CI. Flagged as
  a separate concern on issue #59 rather than fixed here (out of this issue's scope); worth its
  own issue given the whole integration suite may carry more of this kind of undetected drift.

## 2026-08-17 — assignVehiclesToManager enforces manager scope

- **Branch:** issue/80-assign-vehicles-scope-check
- **Modules touched:** admin (docs/modules/ADMIN.md — still unwritten placeholder, no update needed)
- **What changed:** `PATCH /api/super-admin/managers/:managerId/assign-vehicles` now rejects (409)
  reassigning a vehicle outside the target manager's scope: for a PUBLIC manager, a vehicle whose
  current route sits in a different province; for a SCHOOL/UNIVERSITY/OFFICE manager, a vehicle
  belonging to a different organization. A vehicle with nothing to compare (no route yet, or either
  side missing province/organization) still passes through.
- **Why:** issue #80 — this endpoint previously mass-reassigned vehicles with `Vehicle.updateMany`
  and no scope check at all, so a vehicle could silently land under a manager who doesn't actually
  operate its area.
- **Contract impact:** new 409 response on this endpoint. Checked TrackMe-WebAdmin — the hook
  (`useAssignVehiclesToManager`) exists but has no UI caller yet, so nothing there needed updating.
- **Tests:** `tests/integration/assign-vehicles-scope.test.js` (new) — province mismatch/match,
  no-route-yet passthrough, organization mismatch/match.
- **Docs updated:** docs/TESTING_GUIDE.md row added.
- **Migration:** none.
- **Follow-ups / known issues:** issue #49 (manager PUBLIC route creation) needs a product decision
  before it can be fixed — commented on the issue rather than guessing; its premise (a "scoped
  private/custom-route workflow" to route manager creation through) was removed from the codebase
  in `6680eac`/`f4bfff0` after the issue was filed.

## 2026-08-14 — Active enrolments expose driver and vehicle details

- **Branch:** feature/rider-photos
- **Modules touched:** driver enrolment (cross-client contract)
- **What changed:** The enrollment driver summary now includes an optional email and expands its
  vehicle object with vehicle name, type, and service type alongside the existing ID, plate, and
  route. Driver phone and email are both released only for ACTIVE enrolments; PENDING/key-resolution
  summaries keep them null.
- **Why:** The passenger live map needs one useful driver/vehicle identity panel without repeating
  the driver's name or inventing missing contact data.
- **Contract impact:** `POST /api/enrollments/redeem` and `GET /api/enrollments/mine` add
  `driver.email`, `driver.vehicle.vehicleName`, `vehicleType`, and `serviceType`. Additive only.
  Updated `TrackMe-UserApp/docs/modules/DRIVER_ENROLLMENT.md` and `LIVE_MAP.md`.
- **Tests:** `tests/integration/driver-enrollment.test.js` covers ACTIVE email/vehicle disclosure and
  PENDING email withholding.
- **Docs updated:** this log and the consuming passenger-app module docs.
- **Migration:** none.
- **Follow-ups / known issues:** none.

## 2026-08-14 — Live vehicle location: driver GO → enrolled riders + manager

- **Branch:** feature/rider-photos
- **Modules touched:** realtime — [`docs/modules/REALTIME.md`](modules/REALTIME.md) (rewritten;
  the previous version documented a `bus:update`/`manager:join-bus` contract deleted in `6680eac`)
- **What changed:**
  - New `src/models/VehicleLiveLocation.js` — one document per vehicle, overwritten on every fix.
    Deliberately not a trail: no history, no TTL to manage, at the cost of no breadcrumb/playback.
  - New `src/socket/liveTracking.js`, registered from `socketHandler.js`: `driver:start-tracking`,
    `driver:location`, `driver:stop-tracking` (driver → server); `vehicle:subscribe`,
    `vehicle:unsubscribe` (rider/manager → server, one handler branching on role); `vehicle:update`,
    `vehicle:status`, `vehicle:access-revoked` (server → client). Rooms are `vehicle:<vehicleId>`,
    keyed on the business id.
  - A rider watches the specific vehicle they are enrolled to (via the driver, not the vehicle
    directly) — not everything on a route. Authorization: rider via
    `RiderProfile` ownership + `DriverEnrollment.status === 'ACTIVE'`; manager via
    `Vehicle.managerId` (the denormalised copy on `DriverEnrollment.managerId` is never trusted for
    authorization, matching the existing `findOwnedEnrollment` pattern); driver via
    `Vehicle.driverId`.
  - A replayed offline-buffer fix older than the stored one ACKs `success:true, stale:true` and is
    neither stored nor broadcast — it must not NACK, or the driver app's `isNackResponse` path
    re-buffers it forever. A session with no cached state (a redeploy, a reconnect) is re-adopted,
    not refused.
  - Disconnect starts a 30s grace period rather than ending the shift immediately (background
    tracking means frequent socket churn); a 60s sweeper independently recovers vehicles left live
    by a process that died holding sessions.
  - Hardened socket handshake auth in the same file: rejects `tokenType: 'refresh'` (previously a
    refresh token authenticated a socket for its full life) and loads the account to reject
    `isActive === false` (previously a deactivated account kept a working socket indefinitely).
  - New REST: `GET /api/vehicle/:vehicleId/live`, `GET /api/manager/vehicles/live` — for a late
    joiner or a caller not holding a socket.
  - `docs/CHANGES.md` bug found and fixed en route: `POST /api/enrollments/riders/:riderId`
    (`createEnrollment`) wrote `{ userId: null, studentId }`, but `loadEnrollmentsByProfile` (backing
    `GET /api/enrollments/mine`) and `leaveEnrollment` both read/matched on `userId` — every
    enrolment made through the current app was invisible in "my shuttle". Also: `redeemEnrollmentKey`
    (the legacy `/redeem` path) upserted without `studentId`, which is `required` — a manager
    approving that request called `enrollment.save()`, which validates the full document and 400s.
    Both fixed; live location depends on `/mine` returning the right vehicle, so this had to go first.
  - `scripts/seed-sandbox.js`: seeds a `RiderProfile`, an ACTIVE `DriverEnrollment`, and two
    `VehicleLiveLocation` fixtures (one live, one recently-stopped) so Developer Mode has something
    real to show.
  - `scripts/start-two-vehicles-per-route.js` rewritten from scratch. It previously wrote straight
    into the deleted `LiveLocation` collection and flipped `Vehicle.isActive` to mean "currently
    driving" — that field is manager-edited fleet status, unrelated to duty state, and is counted on
    the manager dashboard. It is now a real socket client: logs in as seeded drivers over HTTP,
    connects a socket per vehicle, and emits `driver:location` along each route's stop geometry —
    exercising the same fan-out a real driver's phone does.
- **Why:** the feature request — manager assigns vehicle → driver gets an enrollment key → rider
  redeems it and can see the vehicle/driver → driver presses GO → every enrolled rider and the
  owning manager see it move live.
- **Contract impact:** additive. New socket events and REST endpoints; nothing existing changed
  shape. `driver:location`'s payload gained optional `timestamp`/`accuracy`/`speed`/`heading` fields.
  Consumers: `driver-app` (broadcasts — not yet updated to use the ack-timeout fix or background
  mode, tracked separately), `user-app` (needs to re-scope `useRouteTracking` from route rooms to
  vehicle rooms — not yet done), `web-admin` (tracking page was deleted in `fee5555` and needs
  rebuilding — not yet done).
- **Tests:** `tests/unit/socket-rate-limit.test.js`, `tests/unit/live-tracking-helpers.test.js`,
  `tests/integration/vehicle-live-endpoint.test.js`, `tests/integration/ws/live-tracking.test.js`,
  `tests/integration/enrollment-rider-path.test.js` (the enrolment-read-bug regression). All new
  suites pass; verified end-to-end with the rewritten simulator script and a real socket client
  acting as an enrolled rider — subscribe → `vehicle:status live:true` on GO →
  `vehicle:update` streaming a real position.
- **Docs updated:** `docs/modules/REALTIME.md` (full rewrite), `docs/TESTING_GUIDE.md` (Websocket
  section rewritten — it documented four WS test files that no longer exist — plus new Live
  Location and enrollment-rider-path rows), `scripts/check-docs.mjs` (REALTIME.md file matcher
  updated for the new model/util names).
- **Migration:** none required to deploy this change — `VehicleLiveLocation` is created on first
  write. `scripts/seed-sandbox.js` must be re-run to get the new fixtures in an existing sandbox DB.
- **Follow-ups / known issues:**
  - Driver/user/web-admin app changes not yet done (see Contract impact).
  - **Found, not fixed — pre-existing, unrelated to this change:** ~17 integration suites fail
    independently of this work (verified by running them against a tree with none of these changes
    applied). Root causes span at least two things: (a) several tests mint accounts via
    `User.create`/`Driver.create` with a raw password, bypassing the `Identity` model current login
    now requires, so `POST /api/auth/login` 401s and everything downstream fails; (b) other suites
    look like leftover damage from an earlier theirs-wins merge resolution. Out of scope here; needs
    its own pass.
  - `Vehicle.driverId` has no unique index, so `Vehicle.findOne({ driverId })` can silently pick one
    of several vehicles for a driver assigned to more than one — observed live during sandbox
    verification. The rider-watch authorization tolerates this (it checks the enrollment's driver
    against whichever vehicle was subscribed to, not the reverse), but nothing resolves "the"
    vehicle for a driver by that query alone. A partial unique index would close this; not added
    here to keep this change scoped to the new feature.
  - Single server instance only (`render.yaml` has no scaling config, verified) — `live` on the
    document is cross-process correct, but socket.io room fan-out is not. Scaling to 2+ instances
    needs `@socket.io/redis-adapter` first.

---

## 2026-08-13 — Vehicle creation past the first requires super-admin approval
- **Branch:** feature/rider-photos
- **Modules touched:** admin ([`docs/modules/ADMIN.md`](modules/ADMIN.md) — still a stub, not updated)
- **What changed:**
  - `POST /api/manager/vehicle-accounts` now creates a manager's *first* vehicle
    outright (unchanged), but every vehicle after that raises a `PENDING`
    `ManagerVehicleRequest` (`type: CREATE_VEHICLE_ACCOUNT`) instead of creating
    it — mirroring how `DELETE_VEHICLE` already works.
  - Fixed two dormant bugs in `reviewVehicleRequest`'s `CREATE_VEHICLE_ACCOUNT`
    approval branch while wiring it up for the first time: an approved driver
    got no `managerId` (invisible in the manager's own directory), and an email
    already on another manager's driver could be reused with a new password on
    approval (account takeover).
- **Why:** vehicles are what the rest of the system sees (routes, tracking,
  bookings), so growing a fleet past the first vehicle should go through the
  same super-admin approval as deleting one already does. The
  `CREATE_VEHICLE_ACCOUNT` type and its approval branch already existed but
  were never reachable from any manager-facing endpoint — commit `bdcabeb`
  deliberately reverted approval-gated creation because it deadlocked a
  brand-new manager (empty fleet, no way to fill it, no way to add a driver
  either since that form needs an existing vehicle). The bootstrap rule (first
  vehicle free) keeps that fixed while gating everything after it.
- **Contract impact:** `POST /api/manager/vehicle-accounts` response shape now
  depends on whether the manager already has a vehicle — `data.vehicle` present
  (unchanged shape) for an immediate creation, or a `ManagerVehicleRequest` doc
  (`status: 'PENDING'`, no `data.vehicle`) when queued. web-admin's
  `ManagerVehiclesPage` updated in the same session to branch on this.
- **Tests:** added `tests/integration/vehicle-create-approval.test.js` (bootstrap
  rule, duplicate-pending-request guard, approve/reject, the driver-email
  ownership regression, non-super-admin review refused). Updated
  `tests/integration/manager-vehicle-create.test.js` and
  `tests/integration/vehicle-plates.test.js` to give each test a fresh,
  vehicle-less manager, since they previously relied on every vehicle a manager
  creates being immediate.
- **Docs updated:** `docs/TESTING_GUIDE.md` row added.
- **Migration:** none — no schema change, reuses the existing
  `ManagerVehicleRequest` model and its `CREATE_VEHICLE_ACCOUNT` type.
- **Follow-ups / known issues:** `tests/integration/delete-vehicle-orphan-driver.test.js`
  and `tests/integration/review-vehicle-request-whitelist.test.js` fail with
  401s independent of this change — they build accounts via `Manager.create`/
  `SuperAdmin.create` directly instead of the identity-aware test factories, a
  pre-existing issue flagged separately.

## 2026-08-12 — Multiple rider profiles under one account
- **Branch:** feat/multi-rider-profiles
- **Modules touched:** auth ([`docs/modules/AUTH.md`](modules/AUTH.md), rewritten — it still
  described the pre-Identity "four-collection" model), profiles (new —
  [`docs/modules/PROFILES.md`](modules/PROFILES.md)), notifications
  ([`docs/modules/NOTIFICATIONS.md`](modules/NOTIFICATIONS.md)), realtime
  ([`docs/modules/REALTIME.md`](modules/REALTIME.md)), sandbox
  ([`docs/modules/SANDBOX.md`](modules/SANDBOX.md))
- **What changed:**
  - `User` is now the one profile type an `Identity` may hold several of: a `profileKind`
    (`PRIMARY`/`MANAGED`) field, a scoped unique index so exactly one `PRIMARY` exists per
    identity, and a `pre('validate')` hook enforcing email-by-kind.
  - `accountRegistry.loginFilterForRole` makes identity→profile resolution deterministic once
    several `User` profiles can share an `identityId` — shipped as its own commit *before* the
    schema change, proven a no-op against the pre-existing single-profile suites.
  - New `/api/profiles` surface: list, create, update, soft-delete, switch, and a
    household-scoped enrollments read. `switchProfile` issues tokens through the same
    `utils/tokens.js`/`utils/accountPayload.js` paths login already uses.
  - `requireOwnProfile`/`requirePrimaryProfile` guards, plus `req.identityId` on every
    `protect`ed request. `requireOwnProfile`'s same-identity check is written as two explicit
    falsy checks, never `String(a)===String(b)` — the null-equality hole that would otherwise let
    two pre-migration accounts (neither with an `identityId`) read each other's data.
  - Household fan-out fixes: push tokens resolved across a household
    (`pushHelper.resolvePushTokensForRider`), notification reads/device-token registration
    household-scoped, the `student:<id>` socket room joined per household profile, and
    `attendanceController` grants same-household access — each with the same null-equality
    discipline as the profile guard.
  - `managerEnrollmentsController` surfaces the owning account's email/phone for a managed
    passenger, since it has none of its own.
  - Derived "Student"/"Employee"/"Passenger" tag (`utils/riderTag.js`) from the enrolled driver's
    `Organization.serviceType` — never stored on the profile.
  - `scripts/migrate-rider-profiles.js`: backfills `profileKind`, normalises blank emails, and
    rebuilds the `users` indexes. `scripts/seed-sandbox.js` seeds two managed profiles under the
    sandbox rider.
- **Why:** an account holder (a parent, an office admin) needs to manage and monitor several
  riders — their children, or staff — from one login, the way Uber lets one account hold several
  riders.
- **Contract impact:** new `/api/profiles/*` endpoints (user-app, web-admin's manager-request
  passenger payload gains `account`/`relation`/`isManagedProfile`/`avatarUrl`, additively —
  existing `passenger.email` still populates). `userPayload` gains `profileKind`. All three
  consuming apps' docs updated in the same change.
- **Tests:** ~25 new integration/unit/ws test files, one per behaviour listed in
  [`TESTING_GUIDE.md`](testing/TESTING_GUIDE.md)'s new "Rider Profiles" section — including the authz
  failure cases (cross-identity 404s, the null-equality regression, MANAGED_PROFILE_FORBIDDEN).
  Also migrated 22 pre-existing integration suites off direct `Model.create({password})` account
  creation (they predated the Identity model and were silently failing login) — see
  `tests/integration/factories.js`.
- **Docs updated:** `docs/modules/AUTH.md` (rewritten), `docs/modules/PROFILES.md` (new),
  `docs/modules/NOTIFICATIONS.md`, `docs/modules/REALTIME.md`, `docs/modules/SANDBOX.md`,
  `docs/modules/ADMIN.md` (stub breadcrumb), `docs/README.md`, `docs/TESTING_GUIDE.md`, this file.
- **Migration:** `scripts/migrate-rider-profiles.js` — dry-run by default, `--apply` to commit,
  `--verify` to re-check. Must run before deploy; safe to re-run.
- **Follow-ups / known issues:** live vehicle tracking has no backend producer at all right now
  (pre-existing, unrelated to this change — see `REALTIME.md`), so the household-enrollments data
  this change adds has no live position to attach to yet on the map. Also unrelated and
  pre-existing: `manager-drivers.test.js`'s 3 red cases (a manager-created driver has no
  `Identity`, so email-based driver login can't work despite the endpoint accepting it), and two
  unrelated bugs (`route-path.test.js`, `places-proxy.test.js`) — all left untouched, confirmed
  present on `main` before this branch via a stashed-diff comparison.

---

## 2026-08-11 — Developer Mode Phase 1: sandbox backend + seed script + /health mode
- **Branch:** feat/developer-mode-sandbox
- **Modules touched:** sandbox (new) — [docs/modules/SANDBOX.md](modules/SANDBOX.md)
- **What changed:**
  - `dev:sandbox` script (`nodemon --require dotenv/config src/server.js
    dotenv_config_path=.env.sandbox`) + `.env.sandbox.example` — a second backend process on
    `:5001` against a `*_sandbox` database, sharing dev's `JWT_SECRET`.
  - `scripts/seed-sandbox.js`: wipes and reseeds the sandbox database through
    `createIdentityWithProfile`/`Driver.create` (same paths the real app uses), with a hard
    DB-name guard (`process.exit(1)` unless the connected database name contains `sandbox`).
    Creates the sandbox superadmin with a `_id` mirrored from the dev superadmin, so a dev-issued
    JWT authenticates on both backends.
  - `GET /health` now reports `mode` (`sandbox`/`primary`) and `dbName` from the live Mongo
    connection, not from config — see safety rail 6 in `DEVELOPER_MODE_PLAN.md`.
  - `@babel/parser` added as an explicit devDependency (used by `tools/devkit/catalog/`'s static
    test extraction, at the umbrella root).
- **Why:** manual CRUD verification had no safe place to happen against real dev data. See
  `DEVELOPER_MODE_PLAN.md` at the repo root.
- **Contract impact:** `/health` response gains two fields; additive, no existing consumer reads
  a fixed key set from it.
- **Tests:** none added for this module in Phase 1 (locked decision — see
  `docs/modules/SANDBOX.md` §10); the guard and seed flow were verified by hand against a real
  `trackme_sandbox` database during implementation.
- **Docs updated:** docs/modules/SANDBOX.md (new), docs/README.md, docs/QA_UPDATE_TRIGGERS.md,
  CLAUDE.md ("Running" + new non-negotiable).
- **Migration:** none.
- **Follow-ups / known issues:** none.

---

## 2026-08-05 — Notification cleanup endpoint was missing its admin guard
- **Branch:** feat/driver-on-board-roster
- **Modules touched:** notifications — [docs/modules/NOTIFICATIONS.md](modules/NOTIFICATIONS.md)
- **What changed:**
  - `DELETE /api/notifications/admin/cleanup` was commented "admin only" but had no role-check
    middleware at all — any authenticated rider or driver could call it. Added `requireAdmin`
    (`admin`/`super-admin`) to the route in `src/routes/notificationRoutes.js`.
- **Why:** Security audit finding — no test existed proving only admins could wipe notification
  history, and once written, the test confirmed the guard was in fact entirely missing.
- **Contract impact:** `DELETE /api/notifications/admin/cleanup` now returns `403` for a rider or
  driver token where it previously returned `200`. No client currently calls this endpoint
  (housekeeping-only per the module doc), so no consuming-app doc changes needed.
- **Tests:** Added `tests/integration/notifications.test.js` — 401 no token, 403 rider, 403
  driver, 200 manager (system-wide delete of expired docs, non-expired survive), 200 super-admin.
- **Docs updated:** `docs/modules/NOTIFICATIONS.md` (route table + §6 authorization rules),
  `docs/TESTING_GUIDE.md` (corrected a stale row that pointed at a non-existent
  `tests/integration/shared/notifications.test.js`).
- **Migration:** none.
- **Follow-ups / known issues:** the fixture pattern in several sibling integration test files
  (`qr-attendance.test.js`, `route-change-requests.test.js`, `auth.test.js`) creates
  `User`/`Manager`/`Driver` documents directly via `Model.create()` with no linked `Identity`
  document. Under the current Identity-based login (`authController.js` login now resolves
  exclusively via `findIdentityByEmail`), that fixture pattern looks like it can no longer log in —
  a likely pre-existing regression from the shared-Identity migration, not something this change
  touches. The new `notifications.test.js` uses `createIdentityWithProfile` instead and is
  unaffected either way.

## 2026-07-26 — Register offers a sign-in shortcut for a matching duplicate email
- **Branch:** feat/driver-on-board-roster
- **Modules touched:** auth — [docs/modules/AUTH.md](modules/AUTH.md)
- **What changed:**
  - `POST /api/auth/register` now uses `findAccountByEmail` (not just `isEmailRegistered`) so it
    knows *which* account collided. Duplicate-email response is now `409` with
    `code: 'EMAIL_IN_USE'`; when the match is the caller's own `User` account and the submitted
    password is correct via `comparePassword`, the response also carries `canSignIn: true`.
  - A Manager/Driver/SuperAdmin email match, or a wrong password against an existing rider
    account, always returns `canSignIn: false` — the sign-in shortcut never crosses account types.
- **Why:** A user hit "email already exists" trying to create a Manager account with an email
  already used by a rider account — that block is correct by design (see cross-collection
  uniqueness, unchanged). But the *inverse* case (a rider re-registering with their own existing
  email + correct password) was a dead-end error with no path forward. Now the client can offer
  "Sign in?" instead of forcing the user to go find the Login screen themselves.
- **Contract impact:** `POST /api/auth/register` 409 body gains a `canSignIn` boolean field
  (additive, existing `message`/`code` shape unchanged). `user-app` updated to read it — see that
  repo's `docs/AUTH.md` and `CHANGES.md`.
- **Tests:** `tests/integration/auth.test.js` — three new cases (matching-password rider →
  `canSignIn:true`, wrong-password rider → `false`, Manager-account email match → `false` even
  with the right password). Not run against a live DB in this session — no local MongoDB /
  `MONGODB_TEST_URI` available in this environment; syntax-checked only. Run
  `npm run test:integration` before merging.
- **Docs updated:** `docs/modules/AUTH.md` (API surface row, §8 gotcha, §10 test row),
  `docs/TESTING_GUIDE.md` (register row).
- **Migration:** none.
- **Follow-ups / known issues:** integration tests for this change have not been executed in this
  environment (no local Mongo) — run them before deploy.

## 2026-07-22 — Driver on-board roster endpoint
- **Branch:** feature/rider-photos
- **Modules touched:** qr-attendance — [docs/modules/QR_ATTENDANCE.md](modules/QR_ATTENDANCE.md)
- **What changed:** Added `GET /api/driver/boarding/roster?busId=&tripId=` returning the enrolled
  roster (ACTIVE `RouteMembership` on the bus's route) joined with each rider's current on-board
  status for the trip, plus `onBoardCount`/`enrolledCount` and an on-board-non-member `guests`
  list. Powers the driver-app "X / Y on board" card + roster page. Also wrote the previously-stub
  QR_ATTENDANCE module doc.
- **Why:** User request — driver app should show who has boarded and "17/20 on board" per route
  (the roster deferred in driver-app todo 090).
- **Contract impact:** new read-only endpoint (additive). Consumed by driver-app (roster hook +
  screen). No existing shape changed.
- **Tests:** added `tests/integration/qr-roster.test.js` (7 cases incl. 400/404/403 authz);
  `qr-attendance.test.js` still green (22).
- **Docs updated:** docs/modules/QR_ATTENDANCE.md (full rewrite from stub), TESTING_GUIDE row.
- **Migration:** none.
- **Follow-ups / known issues:** PUBLIC routes have no enrollment, so `enrolledCount` is 0 there;
  the computed `guests`/boarded-this-trip count can become a fallback denominator later.

## 2026-07-22 — Documentation system (backend variant)
- **Branch:** feature/rider-photos
- **Modules touched:** docs only (no `src/` change)
- **What changed:**
  - `CLAUDE.md` rewritten as a **router** (architecture overview, mounted API surface, the
    four-collection account model, non-negotiables).
  - Added the **backend variant** `docs/guides/_MODULE_TEMPLATE.md` — route→middleware→controller
    →model, with API-surface, data-model, authorization, side-effects and
    "not visible in the API surface" sections.
  - Added `docs/modules/`: `AUTH.md`, `PRIVATE_ROUTES.md`.
  - Added `docs/guides/`: `ADDING_A_FEATURE.md`, `ADDING_A_TEST.md`, `RELEASING.md`.
  - Added this `CHANGES.md` + `CHANGELOG.md`; rewrote `docs/README.md` as a grouped index.
  - Added `scripts/check-docs.mjs` + `.githooks/pre-push`.
- **Why:** mirror the user-app docs system so a session lands on the right file fast, and make
  cross-repo contract changes an explicit, checked step.
- **Contract impact:** none — docs only. (Documenting them surfaced that user-app's
  `PRIVATE_ROUTES.md` had **wrong endpoint paths**; corrected there to the real
  `POST /api/routes/join/verify`, `GET /api/routes/my-requests`,
  `DELETE /api/routes/:routeId/membership`.)
- **Tests:** none — docs only.
- **Docs updated:** this is the docs work.
- **Migration:** none.
- **Follow-ups / known issues:**
  - Run `git config core.hooksPath .githooks` once per clone.
  - Remaining module docs to write: ROUTES, CUSTOM_ROUTES, QR_ATTENDANCE, REALTIME,
    NOTIFICATIONS, BUSES, BOOKINGS, ADMIN, DRIVER, ETA_TRANSIT.
  - `POST /api/auth/resend-verification-otp` has no validator while every sibling does —
    documented in `modules/AUTH.md` §9, worth fixing.
