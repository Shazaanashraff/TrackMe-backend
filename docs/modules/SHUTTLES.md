# SHUTTLES — TrackMe Backend

A **shuttle** is one manager-run rider service with a stable id, its own enrollment key, and at
most one current vehicle and one current driver. Riders join the shuttle, so they keep their
membership when its driver or vehicle changes.

**Status:** `SHIPPED` behind a flag — in production every assignment and shuttle-key endpoint
answers 503 unless `SHUTTLE_ASSIGNMENTS_ENABLED=true`. Turning it on comes after the data
migration in [`../processes/SHUTTLE_ROLLOUT.md`](../processes/SHUTTLE_ROLLOUT.md). The design and
its open items are recorded in [`../history/SHUTTLE_ASSIGNMENT_PLAN.md`](../history/SHUTTLE_ASSIGNMENT_PLAN.md).

**Consumed by:** `web-admin` (Vehicles / Drivers assignment dialog —
[`BUSES.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/BUSES.md)),
`user-app` (My Shuttle, live map by shuttle), `driver-app` (`driver:assignment`, shuttle key).

---

## 1. Purpose

The shuttle is the source of truth for the **current** vehicle/driver pair, its route(s),
organization and enrolment policy. `Vehicle.driverId`, the vehicle's routes and
`DriverEnrollment.driverId` are kept as compatibility mirrors for older paths. The hard rule:
every assignment change is **one transaction** with version checks, so two managers (or two tabs)
cannot double-assign a vehicle or driver, and a live journey blocks any change.

## 2. API surface

All `protect` + `requireManager` (`src/routes/managerRoutes.js`, `managerShuttlesController`).

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/api/manager/shuttles` | `getManagerShuttles` | The caller's shuttles with current vehicle/driver and a derived `ready`. |
| `PUT` | `/api/manager/vehicles/:initialVehicleId/assignment` | `updateShuttleAssignment` | First pairing for a vehicle (its Mongo `_id`): body `{ vehicleId, driverId, expectedVersions, enrollmentMode }`; creates the shuttle and its key. |
| `PUT` | `/api/manager/shuttles/:shuttleId/assignment` | `updateShuttleAssignment` | Assign / change / unassign (`null`) / swap with another complete shuttle. `expectedVersions` maps every touched shuttle to its displayed `assignmentVersion`; a mismatch ⇒ 409. |
| `PATCH` | `/api/manager/shuttles/:shuttleId` | `updateManagerShuttle` | `name`, `enrollmentMode` (`AUTOMATIC`/`APPROVAL`), `status` (`ACTIVE`/`PAUSED`), organization, routes; needs `expectedVersion`. |
| `GET` | `/api/manager/shuttles/:shuttleId/enrollment-key` | `getShuttleKey` | 409 until an active vehicle and driver are assigned. |
| `POST` | `/api/manager/shuttles/:shuttleId/enrollment-key/rotate` \| `/revert` | `rotateShuttleKey` / `revertShuttleKey` | Revert restores the previous key; 409 with none. |

`POST /api/manager/shuttles` is retired (404). Riders read a shuttle's live position through
`GET /api/enrollments/shuttles/:shuttleId/live` ([`ENROLLMENTS.md`](ENROLLMENTS.md)).

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/controllers/managerShuttlesController.js` | List, edit, assignment transaction, key endpoints, the `SHUTTLE_ASSIGNMENTS_ENABLED` gate. |
| `src/models/Shuttle.js` | Schema and the one-shuttle-per-vehicle / per-driver indexes. |
| `src/models/ShuttleEnrollmentKey.js`, `src/utils/shuttleEnrollmentKey.js` | `TMS` keys (HMAC lookup + AES-GCM, rotate/revert). |
| `src/utils/vehicleOrganization.js` | Organization / service type checks on an edit. |
| `scripts/migrate-shuttles.js` | One shuttle per existing vehicle/driver pair (dry run; `--apply`). |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Shuttle` | `name`, `managerId`, `organization`, `serviceType`, `routeId`, `dropRouteId`, `enrollmentMode`, `status` (`ACTIVE`/`PAUSED`/`ARCHIVED`), `currentVehicleId`, `currentDriverId`, `assignmentVersion` | unique partial `currentVehicleId` and unique partial `currentDriverId` (only when set) — a vehicle or driver serves one shuttle at a time; `{managerId, status, createdAt}`. |

`Needs driver`, `Needs vehicle`, `Ready` and `Live` are derived, never stored.

## 5. Request flow

```mermaid
flowchart TD
  A[web-admin dialog] --> B[protect + requireManager] --> C{flag on?}
  C -->|no, production| X[503]
  C -->|yes| D[transaction: ownership, versions, availability, live-journey check]
  D -->|conflict| Y[409]
  D -->|ok| E[update shuttles + mirrors + key alias + audit]
  E --> F[emit shuttle:assignment, driver:assignment, vehicle:status; evict old room members]
```

## 6. Authorization & security rules

- Every shuttle, vehicle and driver must belong to the caller (`managerId`); others read as 404.
- Rejected (409): a disabled driver, an unavailable vehicle, an occupied target without an
  explicit swap, a stale `expectedVersions`, a live journey on any touched shuttle or vehicle, a
  replacement vehicle with fewer seats than active riders, and legacy pairings not yet migrated.
- A replaced driver or removed rider is removed from the old `shuttle:` / `vehicle:` socket rooms
  before the new pair can go live.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Socket | assignment / edit | `shuttle:assignment` → `shuttle:<id>`; `driver:assignment` → `driver:<id>`; `vehicle:status` → `vehicle:<vehicleId>` ([`REALTIME.md`](REALTIME.md)). |
| Audit log | every change | `ManagerAuditLog` row per touched shuttle. |
| Mirrors | assignment | `Vehicle.driverId` / routes and `DriverEnrollment.driverId` follow the shuttle; a driver's old `TMD` key becomes a fixed alias of the first shuttle it served. |

## 8. Not visible in the API surface

- `SHUTTLE_ASSIGNMENTS_ENABLED` (production only; any non-production `NODE_ENV` allows it).
- Needs a MongoDB deployment with transactions (a replica set).

## 9. Known gotchas / regressions

- The integration test for this module needs a replica set, so it is a separate `node --test`
  file outside `npm test` and jest — see [`../testing/README.md`](../testing/README.md).
- Communications, absences and custom-route ownership still key on the driver, not the shuttle
  (open item in the plan).

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| node --test (in-memory replica set) | `tests/shuttle-assignment.integration.test.js` | first pairing, swaps, version conflicts, live-journey guard, keys and memberships kept across reassignment |
| Integration | `tests/integration/manager-drivers.test.js` | driver create no longer assigns a vehicle |

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md). Socket payloads
here are read by all three apps; update [`REALTIME.md`](REALTIME.md) and the app docs with them.
