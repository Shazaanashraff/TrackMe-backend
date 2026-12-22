# ROUTES — TrackMe Backend

The route catalogue: route CRUD with stops, the public route lists and stop search, journey
matching, and the stored road line a map draws.

**Status:** `SHIPPED`

**Consumed by:** `web-admin` (Routes catalogue —
[`ROUTES.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/ROUTES.md)),
`user-app` (Home / Explore and route detail —
[`ROUTES_BROWSE.md`](https://github.com/Shazaanashraff/TrackMe-UserApp/blob/main/docs/modules/ROUTES_BROWSE.md)),
`driver-app` (the assigned vehicle's route).

---

## 1. Purpose

A `Route` is a named line with ordered stops (`routeId` like `WP-138`). Super-admins and managers
write them; everyone can read the public catalogue without signing in. One hard rule shapes the
reads: a **driver-recorded custom route** (`origin: 'RECORDED'`) is never part of the public
catalogue — it answers only to the people it belongs to (see [`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md) §6).

## 2. API surface

`/api/routes` (`src/routes/routeRoutes.js`, `routeController`):

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `POST` | `/api/routes` | `protect` + `requireManagerOrAbove` | `createRoute` | `validateCreateRoute`. Stops are renumbered `order: 1..n`. A manager becomes the route's `managerId`; a super-admin route has no manager owner. Duplicate `routeId` ⇒ 400. Audit `ROUTE_CREATED` (manager routes only). |
| `GET` | `/api/routes` | public | `getAllRoutes` | `?isActive=true\|false`, `?serviceType=`. No `stops` / polylines in the list. Excludes `RECORDED` routes. |
| `GET` | `/api/routes/:routeId` | `optionalAuth` | `getRouteById` | Full route. A `RECORDED` route: 404 to anyone it does not belong to; an enrolled rider of a trial-run route gets the record with stops and line blanked (`trial: true`). |
| `PUT` | `/api/routes/:routeId` | `protect` + `requireManagerOrAbove` | `updateRoute` | Owner only (`isRouteOwner`): a manager edits only routes with their `managerId`; a super-admin edits any. Else 403. |
| `PATCH` | `/api/routes/:routeId/toggle` | `protect` + `requireManagerOrAbove` | `toggleRouteStatus` | Flips `isActive`. Owner only. |
| `DELETE` | `/api/routes/:routeId` | `protect` + `requireManagerOrAbove` | `deleteRoute` | Soft delete (`isDeleted`, `isActive: false`) and clears `routeId` on every vehicle still pointing at it; returns `unassignedVehicles`. Owner only. |

Route reads under `/api/vehicle` (`src/routes/vehicleRoutes.js`):

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `GET` | `/api/vehicle/routes` | public | `vehicleController.getAllRoutes` | Active, non-`RECORDED` routes **with stops**. Pagination is opt-in (`page`/`limit`, `limit` capped at 100). |
| `GET` | `/api/vehicle/stops` | public | `vehicleController.getStops` | Flat, de-duplicated stop list for From/To search. |
| `GET` | `/api/vehicle/routes/plan` | public | `vehicleController.planJourney` | Direct routes that serve a from → to trip (nearest stops, `utils/geo.js`). |
| `GET` | `/api/vehicle/routes/:routeId/path` | `optionalAuth` | `routeGeometryController.getRoutePath` | The stored road line; Google cost and caching in [`ETA_TRANSIT.md`](ETA_TRANSIT.md). |
| `GET` | `/api/vehicle/route/:routeId` | `optionalAuth` | `vehicleController.getVehiclesByRoute` | Vehicles on a route — see [`BUSES.md`](BUSES.md). |

Managers also read `GET /api/manager/routes` (routes they may assign to a vehicle) and set the QR
flag with `PATCH /api/manager/routes/:routeId/qr` ([`QR_ATTENDANCE.md`](QR_ATTENDANCE.md)).

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/routeRoutes.js` | `/api/routes` table and guards. |
| `src/controllers/routeController.js` | CRUD, `isRouteOwner`, `listableRouteFilter`, route audit log. |
| `src/controllers/routeGeometryController.js` | Stored / fetched road line (`getRoutePath`). |
| `src/controllers/vehicleController.js` | Public route list, stop list, journey plan. |
| `src/models/Route.js` | Schema and indexes. |
| `src/utils/customRoute.js` | `canViewCustomRoute`, `isEnrolledPassengerOfRoute`. |
| `src/utils/geo.js` | Nearest-stop and distance helpers for the planner. |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Route` | `routeId` (unique), `routeName`, `source`, `destination`, `province`, `distance`, `estimatedTime`, `fare`, `serviceType` (`PUBLIC`/`SCHOOL`/`UNIVERSITY`/`OFFICE`), `stops[] {stopName, lat, lng, order}`, `stopsCount`, `pathPolyline`, `pathPolylineReturn`, `isActive`, `isDeleted`, `createdBy`, `managerId`, `qrEnabled`; custom-route fields `origin`, `status`, `direction`, `pairedRouteId`, `recordedMeta`, `recording` | unique `routeId`; `{isActive, isDeleted}`, `{serviceType, isActive, isDeleted}`, `{managerId, origin, status, isDeleted}`, `{managerId, status, isDeleted}`, `{province}`. Deletes are soft. |

## 5. Request flow

```mermaid
flowchart TD
  A[web-admin] -->|POST/PUT/PATCH/DELETE| B[protect + requireManagerOrAbove + validator]
  B --> C{isRouteOwner?}
  C -->|no| X[403]
  C -->|yes| D[(Route)] --> E[ManagerAuditLog when managerId set]
  F[user-app, no token] -->|GET lists| G[listableRouteFilter: origin != RECORDED] --> D
```

## 6. Authorization & security rules

- Writes need `requireManagerOrAbove` **and** ownership: a manager only touches routes whose
  `managerId` is theirs; a route with no `managerId` is super-admin only.
- Public lists (`/api/routes`, `/api/vehicle/routes`, `/api/vehicle/stops`, the planner) never
  include `RECORDED` routes, at any status.
- `GET /api/routes/:routeId` answers 404 (not 403) for a custom route the caller may not see, so
  its id cannot be probed.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Audit log | create, update, toggle, delete of a manager-owned route | `ManagerAuditLog` `ROUTE_*` with `entityType: 'ROUTE'`. |
| Vehicle write | delete | `Vehicle.routeId` cleared on every vehicle on the deleted route. |

## 8. Not visible in the API surface

- Seed scripts: `npm run seed:wp` (25 Western Province routes), `npm run seed:routes` (wider Sri
  Lankan set), `scripts/seed-all-sl-routes.js`; `npm run snap:stops` snaps stops onto real bus
  stops (needs the Places key). Geometry repair: `scripts/backfill-route-geometry.js`,
  `backfill-return-geometry.js`, `fix-geometry-derived-fields.js`, `verify-route-geometry.js`.
- `routeController.getRoutesPaginated` is exported but **not mounted** on any path.

## 9. Known gotchas / regressions

- Two "all routes" reads exist with different shapes: `/api/routes` (no stops, has `isActive`
  filter) and `/api/vehicle/routes` (active only, with stops). Clients pick one on purpose.
- Removed 2026-12-22: `GET /api/routes/stats/overview` (no app called it); it answers 404.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Integration | `tests/integration/routes-creation.test.js` | create contract and guards |
| Integration | `tests/integration/delete-route-orphan-vehicle.test.js` | delete clears vehicles' `routeId` |
| Integration | `tests/integration/route-path.test.js` | stored line, custom-route visibility |
| Integration | `tests/integration/journey-plan.test.js` | `/api/vehicle/routes/plan` |
| Integration | `tests/integration/list-pagination-cap.test.js` | opt-in pagination cap |
| Integration | `tests/integration/custom-routes.test.js` | `RECORDED` routes hidden from public reads |

Rows live in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md): tests incl. the
owner/role failures, update this doc and the TESTING_GUIDE row, a `CHANGES.md` entry, and the
web-admin / user-app module docs if a response shape moves.
