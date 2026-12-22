# BUSES (vehicles) — TrackMe Backend

Vehicle records. The code calls them *vehicles* (`/api/vehicle`); the file keeps its old name
because the client repos link to it.

**Status:** `PLANNED (doc)` — the code is shipped; **this document is not yet written**.
Do not treat its absence as "no such feature". Read the source below, then fill this file in
from [`../guides/_MODULE_TEMPLATE.md`](../guides/_MODULE_TEMPLATE.md) (backend variant) as part
of your next change here — that is the change protocol, not optional extra work.

## Source of truth until this doc exists

`src/routes/vehicleRoutes.js`, `src/controllers/vehicleController.js`, `src/models/Vehicle.js`, `src/utils/vehicleOrganization.js`, `src/utils/vehiclePlateGuard.js`, `src/utils/numberPlate.js`

> **Vehicle writes on `vehicleController`** (2026-12-11). `POST /api/vehicle/register` (a driver
> registering a vehicle themselves) is removed; vehicles are only created through
> `POST /api/manager/vehicle-accounts` (see [`ADMIN.md`](ADMIN.md)). `PUT /api/vehicle/:vehicleId`
> refuses `vehicleId`, `serviceType` and `organization` in the body for every role (400); a super
> admin moves the organization with `organizationId`, which sets the service type and the driver's
> copy (`src/utils/vehicleOrganization.js`). Anyone else sending `organizationId` gets 403.

> **Removed, 2026-12-22: rider reviews and two fleet-wide reads.** No app called them.
> `/api/vehicle-reviews` (create, list per vehicle, update, delete), `vehicleReviewController` and
> the `VehicleReview` model are gone, and so are the review figures in the super-admin reads
> (`reviews`, `reviewKpis`, `reviewMetrics`). `GET /api/vehicle/stats/overview` (fleet counts and
> seat capacity) and `GET /api/vehicle/list/all` (a public, paginated list of every vehicle) were
> deleted too; both now answer 404. The `Vehicle.bookingEnabled` flag went with bookings (see
> [`BOOKINGS.md`](BOOKINGS.md)). Old rows may remain in the `vehiclereviews` collection; rider
> account deletion still removes a deleted rider's rows through the raw collection.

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
