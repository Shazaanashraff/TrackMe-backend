# BUSES (vehicles) — TrackMe Backend

Vehicle records: the shared `/api/vehicle` reads and writes. The code calls them *vehicles*; the
file keeps its old name because the client repos link to it. Creating a vehicle, the manager's
fleet views and vehicle removal requests are manager endpoints — see [`ADMIN.md`](ADMIN.md).

**Status:** `SHIPPED`

**Consumed by:** `driver-app` (`GET /api/vehicle/my-vehicle` — Home vehicle card,
[`DASHBOARD.md`](https://github.com/Shazaanashraff/TrackMe-DriverApp/blob/main/docs/modules/DASHBOARD.md)),
`user-app` (vehicles on a route, live map), `web-admin` (vehicle edit / maintenance —
[`BUSES.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/BUSES.md)).

---

## 1. Purpose

A `Vehicle` is a physical asset with a plate, owned by one manager (`managerId`), optionally
driven by one driver (`driverId`) and assigned a pickup route (`routeId`) and drop route
(`dropRouteId`). The hard rule: **ownership and derived fields never come from a request body** —
the vehicle id is generated from the plate, the service type follows the organization, and only
a super-admin moves the organization.

## 2. API surface

All under `/api/vehicle` (`src/routes/vehicleRoutes.js`, `vehicleController` unless noted).

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `GET` | `/my-vehicle` | `protect` + `requireDriver` | `getMyVehicle` | The caller's own vehicle plus `shuttle: {_id, name, status, assignmentVersion}` when it is the current pair of a shuttle (else `null`); 404 with no vehicle. |
| `GET` | `/route/:routeId` | `optionalAuth` | `getVehiclesByRoute` | Accepts a `routeId` or a route `_id`. A custom route matches pickup **or** drop vehicles and is empty for anyone it does not belong to. `?serviceType=` filter. |
| `GET` | `/:vehicleId/live` | `protect` | `liveLocationController.getVehicleLive` | Current position; rules in [`REALTIME.md`](REALTIME.md) §8. Declared above `/:vehicleId`. |
| `GET` | `/:vehicleId` | public | `getVehicleById` | `validateVehicleId`. |
| `PUT` | `/:vehicleId` | `protect` + `requireRoles('driver','admin','super-admin')` | `updateVehicle` | Driver: own vehicle. Manager: own fleet. Super-admin: any. Else 403. `vehicleId`, `serviceType`, `organization` in the body ⇒ 400 for everyone; `managerId`, `driverId`, `isDeleted` are dropped unless super-admin. `organizationId` (super-admin only, else 403) moves the organization through `utils/vehicleOrganization.js`. A custom route may only be assigned by its owning manager. Audit log on manager/super-admin edits. |
| `PATCH` | `/:vehicleId/maintenance` | `protect` | `updateMaintenanceStatus` | Same ownership rule as `PUT`. |
| `DELETE` | `/:vehicleId` | `protect` | `deleteVehicle` | Soft delete. Owning manager or super-admin only. |

Route reads that also live in `vehicleRoutes.js` (`/routes`, `/stops`, `/routes/plan`,
`/routes/:routeId/path`, `/walk`) are documented in [`ROUTES.md`](ROUTES.md) and
[`ETA_TRANSIT.md`](ETA_TRANSIT.md).

There is **no** `POST /api/vehicle/register`: a vehicle is only created through
`POST /api/manager/vehicle-accounts` ([`ADMIN.md`](ADMIN.md)).

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/vehicleRoutes.js` | Route table; literal paths above `/:vehicleId`. |
| `src/controllers/vehicleController.js` | Reads, update, maintenance, soft delete; `OWNERSHIP_FIELDS` / `DERIVED_FIELDS`. |
| `src/models/Vehicle.js` | Schema and indexes. |
| `src/utils/vehicleOrganization.js` | `resolveVehicleOrganization`, `serviceTypeFor`, `refreshDriverOrganizations` — the organization rule. |
| `src/utils/vehicleId.js` | `VEH-<plate>-<4>` id generation. |
| `src/utils/numberPlate.js`, `src/utils/vehiclePlateGuard.js` | Plate normalisation and the duplicate-plate guard. |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Vehicle` | `vehicleId`, `vehicleName`, `registrationNumber`, `numberPlate`, `plateKey`, `routeId`, `dropRouteId`, `customRouteEnabled`, `driverId`, `managerId`, `organization`, `seatCapacity`, `vehicleType`, `serviceType`, `isActive`, `isDeleted`, `maintenanceStatus`, service / registration / insurance dates | unique `vehicleId`, `registrationNumber`, `numberPlate`, `plateKey` (the plate without its province prefix, so one registration cannot exist twice); `{routeId, isDeleted}`, `{dropRouteId, isDeleted}`, `{driverId}`, `{managerId}`, `{isActive, maintenanceStatus}`, `{serviceType, isDeleted}`. |

`driverId` and the route fields are kept in step with the vehicle's shuttle as compatibility
mirrors ([`SHUTTLES.md`](SHUTTLES.md)). `Driver.organization` is a copy of the vehicle's.

## 5. Request flow

```mermaid
flowchart TD
  A[PUT /api/vehicle/:id] --> B[protect + requireRoles + validateUpdateVehicle]
  B --> C{owner? driver own / manager fleet / super-admin}
  C -->|no| X[403]
  C -->|yes| D{derived field in body?}
  D -->|yes| Y[400]
  D -->|no| E[strip ownership fields unless super-admin] --> F[(Vehicle)]
  F --> G[refreshDriverOrganizations + ManagerAuditLog]
```

## 6. Authorization & security rules

- Role check at the route (`requireRoles`) is a backstop; ownership is checked in the controller
  for every write.
- `managerId`, `driverId`, `isDeleted` are super-admin only; `vehicleId`, `serviceType`,
  `organization` are never written from a body.
- A rider never gets a vehicle of a custom route they are not enrolled on (empty list, not 403).

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Audit log | manager / super-admin update | `ManagerAuditLog` on the owning manager. |
| Driver copy | organization or driver change | `refreshDriverOrganizations` rewrites `Driver.organization`. |

## 8. Not visible in the API surface

- Migrations: `scripts/migrate-vehicle-plates.js` (plate keys), `npm run reconcile:vehicle-orgs`
  (service types and drivers' organization copies; dry run, `--apply` to write, `:sandbox`).
- Removed 2026-12-22 (no app called them): `/api/vehicle-reviews` and the `VehicleReview` model,
  `GET /api/vehicle/stats/overview`, `GET /api/vehicle/list/all`, and `Vehicle.bookingEnabled`
  with all of bookings. Old rows may remain in the `vehiclereviews` and `bookings` collections;
  rider account deletion still removes a deleted rider's rows through the raw collections.

## 9. Known gotchas / regressions

- `GET /api/vehicle/:vehicleId` is public; do not add private fields to its projection.
- `/:vehicleId/live` must stay declared above `/:vehicleId`.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/number-plate.test.js` | plate normalisation |
| Integration | `tests/integration/vehicle-registration.test.js` | update rules, refused body fields |
| Integration | `tests/integration/vehicle-plates.test.js` | plate uniqueness |
| Integration | `tests/integration/driver-my-vehicle.test.js` | `GET /my-vehicle` |
| Integration | `tests/integration/delete-vehicle-orphan-driver.test.js` | delete and the driver link |
| Integration | `tests/integration/authz-ownership.test.js` | cross-owner refusals |
| Integration | `tests/integration/vehicle-live-endpoint.test.js` | `/:vehicleId/live` |

Rows live in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md); a field the
driver-app or web-admin reads by name is a cross-repo contract.
