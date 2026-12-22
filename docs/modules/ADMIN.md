# ADMIN (manager / super-admin) — TrackMe Backend

Manager and super-admin account management, vehicle requests, and the audit log. Every manager endpoint must scope to the caller's own resources.

**Status:** `PLANNED (doc)` — the code is shipped; **this document is not yet written**.
Do not treat its absence as "no such feature". Read the source below, then fill this file in
from [`../guides/_MODULE_TEMPLATE.md`](../guides/_MODULE_TEMPLATE.md) (backend variant) as part
of your next change here — that is the change protocol, not optional extra work.

## Source of truth until this doc exists

`src/routes/managerRoutes.js`, `src/routes/superAdminRoutes.js`, `src/controllers/managerController.js`, `src/controllers/managerDriversController.js`, `src/controllers/managerEnrollmentsController.js`, `src/controllers/managerShuttlesController.js`, `src/controllers/superAdminController.js`, `src/controllers/superAdminDiagnosticsController.js`, `src/models/ManagerAuditLog.js`, `src/models/ManagerVehicleRequest.js`, `src/models/Organization.js`, `src/models/Shuttle.js`

> **No booking or review figures (2026-12-22).** Bookings and vehicle reviews were removed (see
> [`BOOKINGS.md`](BOOKINGS.md), [`BUSES.md`](BUSES.md)), so these reads carry fleet counts only:
> `GET /api/manager/dashboard` dropped `bookings` and `fleet.bookingEnabledVehicles`;
> `GET /api/super-admin/dashboard` dropped `bookings` and `reviews`; each row of
> `GET /api/super-admin/operations` dropped `bookings` and `reviews`;
> `GET /api/super-admin/managers/:managerId` dropped `bookingKpis` and `reviewKpis`; and each
> vehicle of `GET /api/super-admin/operations/:managerId` dropped `bookingMetrics` and
> `reviewMetrics`. The web admin read none of these (its dashboards say so in code comments).
> `src/utils/vehicleManagerRollup.js`, which rolled per-vehicle booking/review numbers up to
> managers (issue #83), went with them; the operations read is now one `Vehicle` aggregation
> grouped by `managerId`. Manager vehicle create/update no longer takes `bookingEnabled`.

> **No manager invite links (2026-12-22).** The super admin sets a manager's password directly;
> the old invite / reset-by-link flow (`POST /api/auth/account-setup/*`, `Manager.accountSetup`)
> is gone — see [`AUTH.md`](AUTH.md). `Manager.invitedAt` stays only so a manager invited before
> then still shows as `INVITED` on the roster; `activatedAt` is set when a manager is created.

> `src/controllers/managerEnrollmentsController.js`'s passenger payload (`requestSummary`) also
> belongs in this doc once written. It resolves who a request is for from the enrolment's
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

## Response envelope convention (superAdminController)

Issue #61 found this controller's list endpoints returning three different shapes. Standardized
on (this file remains a stub otherwise — see below, fill in the rest from the template):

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

> **The enrolled roster** (same controller) also belongs here once written. `status` on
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

> **Approving a vehicle removal ends the driver's session** (web-admin #143). The approval switches
> the driver off with `findByIdAndUpdate`, which skips the account schema's `pre('save')` hook, so
> the same update clears `refreshToken`. Any other query-style write that deactivates an account or
> changes its password must do the same ([`AUTH.md`](AUTH.md)). See
> `tests/integration/session-lifetime.test.js`.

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
>   see `docs/SHUTTLE_ROLLOUT.md` for the migration that comes first. **`PUT /api/manager/drivers/:driverId`** refuses a different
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

## What this doc must cover

Follow the template's section order: Purpose · API surface (method/path/auth/controller) ·
Key files · Data model (indexes + invariants) · Request flow · **Authorization & security rules**
· Side effects (socket/push/external) · **Not visible in the API surface** · Gotchas ·
Tests · Change protocol.

Pay particular attention to:
- the **auth middleware** guarding each endpoint (`src/middleware/auth.js`), and ownership
  scoping beyond the role check;
- which **client apps consume it**, so a contract change updates their module docs too;
- any invariant enforced by a **Mongoose index** rather than controller code.
