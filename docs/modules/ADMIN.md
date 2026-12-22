# ADMIN (manager / super-admin) — TrackMe Backend

Manager and super-admin endpoints: manager accounts and organizations (super-admin), the
manager's fleet, drivers, vehicle requests and their approval, dashboards, and the audit log.
Shuttle assignment, enrolment approval, custom-route review and attendance have their own docs
(§2 points to them).

**Status:** `SHIPPED`

**Consumed by:** `web-admin` only — [`DASHBOARD.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/DASHBOARD.md),
[`ACCOUNTS.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/ACCOUNTS.md), [`BUSES.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/BUSES.md),
[`OPERATIONS.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/OPERATIONS.md), [`SETTINGS.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/SETTINGS.md).

---

## 1. Purpose

Two roles share one portal: a **manager** (role `admin`, `Manager` collection) runs their own
fleet and drivers; a **super-admin** (`SuperAdmin`) creates managers and organizations, approves
vehicle requests and sees every manager's operations. The hard rule: **every manager endpoint
scopes to the caller's own resources** (`managerId === req.user._id`, or the manager's
organization); another manager's resource reads as 403/404, and hiding a control in the UI is
never the access rule.

## 2. API surface

`/api/manager` (`src/routes/managerRoutes.js`) — `router.use(protect, requireManager)`:

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/dashboard` | `managerController.getManagerDashboard` | Fleet counts, pending requests, distinct drivers. No booking figures (removed 2026-12-22). |
| `GET` | `/vehicles` | `getManagerVehicles` | Own fleet; `dropRouteName` per vehicle. |
| `GET` | `/vehicles/live` | `liveLocationController.getManagerFleetLive` | [`REALTIME.md`](REALTIME.md) §8. |
| `GET` / `PUT` | `/vehicles/:vehicleId` | `getManagerVehicleById` / `updateManagerVehicle` | Takes `organizationId`, not `serviceType` (see below). |
| `POST` | `/vehicles/:vehicleId/delete-request` | `requestVehicleDelete` | Creates a `DELETE_VEHICLE` request for the super-admin. |
| `POST` | `/vehicle-accounts` | `createManagerVehicle` | The one way a vehicle is created; the first is immediate, later ones become a `CREATE_VEHICLE_ACCOUNT` request. |
| `PATCH` | `/vehicle-accounts/:vehicleId/reset-password` | `resetVehicleAccountPassword` | Resets the vehicle's driver password. |
| `GET` | `/requests` | `getMyRequests` | The manager's own vehicle requests. |
| `GET` | `/routes` | `getManagerAssignableRoutes` | Routes the manager may assign. |
| `GET` / `POST` | `/organizations` | `managerDriversController.getOrganizationsForManager` / `createOrganizationForManager` | |
| `GET` / `POST` / `PUT` / `DELETE` | `/drivers`, `/drivers/:driverId` | `getManagerDrivers` / `createManagerDriver` / `updateManagerDriver` / `deleteManagerDriver` | `riders: { active, pending }` per driver. Create no longer assigns a vehicle. |
| `GET` / `PUT` | `/drivers/:driverId/password` | `getManagerDriverPassword` / `resetManagerDriverPassword` | Read needs `DRIVER_PASSWORD_KEY` (503 without); every read audited. |
| `GET`, `POST …/rotate`, `POST …/revert` | `/drivers/:driverId/enrollment-key` | `getDriverEnrollmentKey` / `rotate…` / `revert…` | Legacy driver key ([`ENROLLMENTS.md`](ENROLLMENTS.md)). |
| — | `/shuttles*`, `/vehicles/:initialVehicleId/assignment` | `managerShuttlesController` | [`SHUTTLES.md`](SHUTTLES.md). |
| — | `/enrollment-requests*`, `/organization/enrollment-schema` | `managerEnrollmentsController`, `organizationEnrollmentController` | [`ENROLLMENTS.md`](ENROLLMENTS.md). |
| — | `/custom-routes*` | `managerCustomRoutesController` | [`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md). |
| — | `/attendance`, `/routes/:routeId/qr` | `managerAttendanceController`, `managerController.updateRouteQr` | [`QR_ATTENDANCE.md`](QR_ATTENDANCE.md). |

`/api/super-admin` (`src/routes/superAdminRoutes.js`) — `router.use(protect, requireSuperAdmin)`,
all in `superAdminController` unless noted:

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/dashboard` | `getSuperAdminDashboard` | Fleet-wide counts. |
| `GET` | `/operations` | `getOperationsOverview` | One row per manager; opt-in pagination. |
| `GET` | `/operations/:managerId` | `getManagerVehicleDetails` | One manager's vehicles. |
| `GET` | `/vehicle-requests` | `getPendingVehicleRequests` | `?managerId=`. |
| `PATCH` | `/vehicle-requests/:requestId/review` | `reviewVehicleRequest` | Approve / reject create and delete requests. |
| `GET` | `/audit-logs` | `getAuditLogs` | `?managerId=`. |
| `GET` / `POST` | `/organizations` | `getOrganizations` / `createOrganization` | |
| `GET` / `PUT` | `/organizations/:organizationId/enrollment-schema` | `organizationEnrollmentController` | [`ENROLLMENTS.md`](ENROLLMENTS.md). |
| `POST` / `GET` | `/managers` | `createManager` / `getManagers` | The super-admin sets the password directly (no invite links). Opt-in pagination. |
| `GET` / `PUT` / `DELETE` | `/managers/:managerId` | `getManagerById` / `updateManager` / `deleteManager` | Delete only a deactivated manager; their vehicles are unassigned. |
| `PATCH` | `/managers/:managerId/status` | `updateManagerStatus` | Deactivating ends the manager's sessions. |
| `PATCH` | `/managers/:managerId/reset-password` | `resetManagerPassword` | |
| `PATCH` | `/managers/:managerId/assign-vehicles` | `assignVehiclesToManager` | |
| `GET` | `/custom-routes/:routeId/integrity` | `superAdminDiagnosticsController.getCustomRouteIntegrity` | [`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md). |
| `GET` | `/google-usage` | `superAdminDiagnosticsController.getGoogleUsage` | [`ETA_TRANSIT.md`](ETA_TRANSIT.md). |

Every path validates ids with `validateManagerId` / `validateVehicleRequestId` /
`validateManagerIdQuery` (`middleware/validators.js`) where it takes one.

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/managerRoutes.js`, `src/routes/superAdminRoutes.js` | Route tables; one `router.use` guard each. |
| `src/controllers/managerController.js` | Dashboard, fleet, vehicle create/update/delete request, route QR flag. |
| `src/controllers/managerDriversController.js` | Organizations, drivers, driver password and key. |
| `src/controllers/superAdminController.js` | Managers, organizations, operations, vehicle requests, audit log. |
| `src/controllers/superAdminDiagnosticsController.js` | Google usage, custom-route integrity. |
| `src/models/Manager.js`, `SuperAdmin.js` | Role profiles (shared account fields, `identityId`). |
| `src/models/ManagerVehicleRequest.js` | `CREATE_VEHICLE_ACCOUNT` / `DELETE_VEHICLE` requests. |
| `src/models/ManagerAuditLog.js`, `src/utils/managerAudit.js` | Audit trail. |
| `src/models/Organization.js`, `src/utils/organizations.js` | Organizations and their public shape. |
| `src/utils/vehicleOrganization.js` | Vehicle owns the organization (below). |
| `src/utils/recoverablePassword.js` | Encrypted driver password copy. |
| `src/utils/idValidation.js` | `allRequestedIdsFound` — duplicate-tolerant check that every requested id exists (vehicle assignment). |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Manager` | shared account fields (`identityId`, `isActive`, …), `phoneNumber`, `province`, `serviceType`, `organization`, `invitedAt`, `activatedAt` | identity rules in [`AUTH.md`](AUTH.md) |
| `ManagerVehicleRequest` | `managerId`, `type` (`CREATE_VEHICLE_ACCOUNT`/`DELETE_VEHICLE`), `status` (`PENDING`/`APPROVED`/`REJECTED`), `vehicleId`, `reason`, `payload` (`driver: null` on new requests), `decisionBy`, `decisionNote`, `decidedAt` | `{managerId, status, createdAt}`; a second pending create is caught by plate in the controller |
| `ManagerAuditLog` | `managerId`, `actorId`, `actorRole`, `action`, `entityType`, `entityId`, `metadata` | append-only |
| `Organization` | `name`, `serviceType` (its category), `isActive`, `isDeleted`, `createdBy`, `enrollmentConfig` (`schemaVersion`, `fields[]`) | see `src/models/Organization.js` |

## 5. Request flow

```mermaid
flowchart TD
  A[web-admin manager] --> B[protect + requireManager] --> C[query scoped to req.user._id] --> D[(Mongo)]
  E[later vehicle] --> F[(ManagerVehicleRequest PENDING)] --> G[super-admin review] --> D
```

## 6. Authorization & security rules

- `requireManager` admits only role `admin`; `requireSuperAdmin` only `super-admin`. Neither
  admits the other.
- Ownership is checked on every manager read and write; a foreign id is 403/404 and is covered
  by integration tests (`authz-ownership`, `manager-vehicle-scoping`, `assign-vehicles-scope`).
- Deactivating an account or changing its password with a query-style update must clear
  `refreshToken` in the same update ([`AUTH.md`](AUTH.md)).

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Audit log | vehicle, driver, route, request and status changes | `ManagerAuditLog` |
| Socket | enrolment removal, shuttle changes | see [`ENROLLMENTS.md`](ENROLLMENTS.md), [`SHUTTLES.md`](SHUTTLES.md) |
| Session end | vehicle-removal approval, manager deactivation | driver's / manager's `refreshToken` cleared |

## 8. Not visible in the API surface

> **The vehicle owns the organization; one way to create vehicles and drivers** (2026-12-11).
> `src/utils/vehicleOrganization.js` holds the rule:
> - `Vehicle.organization` is the only input. `Vehicle.serviceType` is never chosen on its own:
>   it is the organization's category, or PUBLIC with none (`serviceTypeFor`).
> - `Driver.organization` is a **copy** of the organization of the vehicle they drive, or null.
>   Only `refreshDriverOrganizations` writes it, after any write that moves a vehicle's
>   organization or driver. The enrollment, roster and messaging readers keep reading the copy.
> - A manager whose own `serviceType` is not PUBLIC only runs vehicles for their own
>   `organization`; with no `organizationId` sent they get it by default, any other is a 400.
>
> What that means per endpoint:
> - **`POST /api/manager/vehicle-accounts`** is the one way a vehicle is created. The
>   `vehicleId` is generated from the plate (`src/utils/vehicleId.js`, `VEH-<plate>-<4>`); a typed
>   one is ignored. `serviceType` and every driver field are ignored. The body takes
>   `organizationId` (and optionally `organizationCategory` as a cross-check). A second pending
>   request is caught by **plate**. Requests now carry `payload.driver: null`.
> - **`PUT /api/manager/vehicles/:vehicleId`** takes `organizationId` (null for none) instead of
>   `serviceType`; a `serviceType` an older form still sends is ignored, not refused. An organization
>   whose service the vehicle's current route does not run is a 400 ("Change the route first").
> - **`POST /api/manager/drivers`** no longer creates vehicles or organizations, and since
>   2026-12-22 (Viz Hunter's `feat/custom-route-pickup-drop`) it assigns none either: a non-blank
>   `vehicleNumber` is a 400 ("Create the driver separately, then assign them from Vehicles") and
>   creates nothing; `isPrivate` is no longer read. Organization fields are ignored. A driver is
>   paired with a vehicle by **`PUT /api/manager/vehicles/:initialVehicleId/assignment`** (vehicle
>   Mongo `_id`; body `{ vehicleId, driverId, expectedVersions, enrollmentMode }`), which creates
>   the vehicle's shuttle and key on the first pairing. **`POST /api/manager/shuttles`** is retired
>   (404). Both pairing routes answer 503 in production unless `SHUTTLE_ASSIGNMENTS_ENABLED=true`;
>   see [`../processes/SHUTTLE_ROLLOUT.md`](../processes/SHUTTLE_ROLLOUT.md) for the migration that comes first ([`SHUTTLES.md`](SHUTTLES.md)). **`PUT /api/manager/drivers/:driverId`** refuses a different
>   organization (400) and lets the same one through, for older edit forms.
> - **`PATCH /api/super-admin/vehicle-requests/:id/review`**, CREATE_VEHICLE_ACCOUNT: a request with
>   no driver creates the vehicle alone (before this, approval tried to provision a driver from an
>   empty payload and failed). An older request that still carries a driver provisions it as before.
>   The service type is taken from the organization, whatever the request stored. DELETE_VEHICLE
>   approval clears the driver's copy.
>
> Data written before this can disagree: `npm run reconcile:vehicle-orgs` (dry run; `--apply` to
> write, `:sandbox` for the sandbox) fixes service types and drivers' copies and only lists what a
> person must decide. See `scripts/reconcile-vehicle-organizations.js`.

> **Approving a vehicle removal ends the driver's session** (web-admin #143). The approval switches
> the driver off with `findByIdAndUpdate`, which skips the account schema's `pre('save')` hook, so
> the same update clears `refreshToken`. Any other query-style write that deactivates an account or
> changes its password must do the same ([`AUTH.md`](AUTH.md)). See
> `tests/integration/session-lifetime.test.js`.

> `src/controllers/managerEnrollmentsController.js`'s passenger payload (`requestSummary`) (the approval queue row). It resolves who a request is for from the enrolment's
> **`studentId`** (a `RiderProfile`), falling back to the deprecated `userId` only for rows the
> legacy `/redeem` path wrote — resolving by `userId` alone showed `passenger: null` for every
> request the current app makes, because `createEnrollment` writes that field as null. The
> payload carries the rider's `name`, `riderCode`, `contactPhone`, `isManagedProfile` (true when
> the rider is not the account holder's own row), `account` (the owning account's name/email/phone)
> and `organizationValues` — the answers the rider gave that organization's enrolment form, which
> is what the manager is being asked to approve. Each row also carries `organization`
> (`{_id, name, serviceType}`, from the rider's organization profile, falling back to the driver's
> own organization for a legacy row) and `passenger.organizationDetails` — the same answers as an
> ordered `{key, label, value}` list, labelled through `normalizedEnrollmentConfig()` so an
> organization that never opened the form builder still gets the catalog's "Grade" rather than the
> storage key "grade". `organizationValues` stays as the raw map for anything reading by key. See
> [`PROFILES.md`](PROFILES.md) §6 and `tests/integration/manager-enrollments-managed-profile.test.js`.

> **The enrolled roster** (same controller). `status` on
> `GET /api/manager/enrollment-requests` has always accepted `PENDING|ACTIVE|REJECTED`, but only
> `PENDING` was ever asked for, which left managers unable to see who actually rides with their
> drivers: a rider redeeming a **non-private** driver's key is written straight to `ACTIVE`
> (`enrollmentController`: `status = requiredApproval ? 'PENDING' : 'ACTIVE'`) and so never
> reaches the queue at all. Three pieces close that:
> - an optional **`driverId`** query narrows the list to one driver. It is filtered against the
>   drivers this manager owns, and an id outside that set returns **404**, not 403, so the endpoint
>   cannot be used to probe for another manager's driver ids. Compared as strings, so a malformed
>   id takes the same 404 instead of raising a cast error.
> - **`GET /api/manager/drivers`** carries `riders: { active, pending }` per driver
>   (`managerDriversController`), from a single `DriverEnrollment.aggregate` for the whole page
>   rather than a count per row.
> - **`DELETE /api/manager/enrollment-requests/:id`** removes an enrolled rider. Ownership is
>   checked through `findOwnedEnrollment` (the driver, never the denormalised `managerId`).
>   **`ACTIVE` only**: a `PENDING` row 409s, because declining it keeps the `decidedBy`/`decidedAt`
>   trail that deleting would throw away. It emits the same `vehicle:access-revoked` a rider's own
>   leave does (see [`REALTIME.md`](REALTIME.md)) so a live map open on that vehicle is dropped at
>   once, and writes the rider a `ROUTE_ACCESS_REVOKED` notification best-effort. Removal and
>   `enrollmentController.leaveEnrollment` are now the two ways a rider comes off `ACTIVE`.
>
> See `tests/integration/manager-enrollment-roster.test.js`.

### Response envelope convention (superAdminController)

Issue #61 found this controller's list endpoints returning three different shapes. Standardized
on:

- **List endpoints** (`getManagers`, `getOperationsOverview`, `getPendingVehicleRequests`,
  `getAuditLogs`, `getOrganizations`) always return `{ success, count, data }`, where `count` is
  `data.length` for the page returned — **not** the total across all pages. `getManagers` and
  `getOperationsOverview` additionally paginate: `pagination: { page, limit, total, pages }` is
  present only when the caller passes `page` and/or `limit` (opt-in — same convention as
  `vehicleController.getAllRoutes`); with neither, the full unbounded list is returned and
  `pagination` is omitted, unchanged from before this fix.
- **Single-resource endpoints** (`getManagerById`, `getManagerVehicleDetails`) return a bare
  `{ success, data }` — `data` is one object, not a page of a list, so there is nothing to count
  or paginate.

See `tests/unit/superadmin-envelope-shape.test.js`. This is additive only (no field was removed
or renamed), so no consuming app needed a change to keep working — verified by reading
`TrackMe-WebAdmin/src/hooks/use-managers.js` and `use-operations.js`, which only ever read `.data`
off these responses.

### Removed

- **Booking and review figures (2026-12-22).** Seat bookings (`/api/bookings`, the `Booking`
  model, `Vehicle.bookingEnabled`) and vehicle reviews were removed because no app used them, so
  the dashboards carry fleet counts only: `GET /api/manager/dashboard` dropped `bookings` and
  `fleet.bookingEnabledVehicles`; `GET /api/super-admin/dashboard` dropped `bookings` and
  `reviews`; each row of `GET /api/super-admin/operations` dropped `bookings` and `reviews`;
  `GET /api/super-admin/managers/:managerId` dropped `bookingKpis` and `reviewKpis`; each vehicle
  of `GET /api/super-admin/operations/:managerId` dropped `bookingMetrics` and `reviewMetrics`.
  `src/utils/vehicleManagerRollup.js` went with them. Old rows may remain in the `bookings`
  collection; rider account deletion still removes a deleted rider's rows.
- **Manager invite links (2026-12-22).** `POST /api/auth/account-setup/*` and
  `Manager.accountSetup` are gone; `invitedAt` stays only so an older invite still shows `INVITED`.
- **Private routes (2026-08-04).** Room keys / PINs, hidden routes, join requests and route
  membership were removed; riders reach a private service through an enrollment key
  ([`ENROLLMENTS.md`](ENROLLMENTS.md)).

## 9. Known gotchas / regressions

- Nothing sets `Manager.activatedAt` on an existing manager any more, so a manager invited before
  invite links were removed keeps reading `INVITED` until it is set by hand.
- List envelopes: `count` is the page length, not the total (see §8).

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/superadmin-envelope-shape.test.js` | list / single envelopes |
| Smoke | `tests/manager-workflow.smoke.test.js` | handlers exported, routes load |
| Integration | `tests/integration/manager-*.test.js` | dashboard, drivers, driver password, vehicles, scoping, organizations, provisioning, deletion, audit |
| Integration | `tests/integration/superadmin-*.test.js`, `super-admin-diagnostics.test.js` | reads, id validation, pagination, diagnostics |
| Integration | `tests/integration/review-vehicle-request-*.test.js`, `vehicle-create-approval.test.js` | request approval branches, concurrency, whitelist |
| Integration | `tests/integration/assign-vehicles-scope.test.js`, `reset-vehicle-account-password.test.js`, `authz-ownership.test.js` | scoping and cross-owner refusals |

Rows live in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md) ("Manager and Super Admin").

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md). Every new manager
endpoint ships with its wrong-owner test; every response the web admin reads is a contract with
its module docs above.
