# BUSES (vehicles) — TrackMe Backend

Vehicle records and rider reviews. The code calls them *vehicles* (`/api/vehicle`,
`/api/vehicle-reviews`); the file keeps its old name because the client repos link to it.

**Status:** `PLANNED (doc)` — the code is shipped; **this document is not yet written**.
Do not treat its absence as "no such feature". Read the source below, then fill this file in
from [`../guides/_MODULE_TEMPLATE.md`](../guides/_MODULE_TEMPLATE.md) (backend variant) as part
of your next change here — that is the change protocol, not optional extra work.

## Source of truth until this doc exists

`src/routes/vehicleRoutes.js`, `src/routes/vehicleReviewRoutes.js`, `src/controllers/vehicleController.js`, `src/controllers/vehicleReviewController.js`, `src/models/Vehicle.js`, `src/models/VehicleReview.js`, `src/utils/vehicleOrganization.js`, `src/utils/vehiclePlateGuard.js`, `src/utils/numberPlate.js`

> **Vehicle writes on `vehicleController`** (2026-12-11). `POST /api/vehicle/register` (a driver
> registering a vehicle themselves) is removed; vehicles are only created through
> `POST /api/manager/vehicle-accounts` (see [`ADMIN.md`](ADMIN.md)). `PUT /api/vehicle/:vehicleId`
> refuses `vehicleId`, `serviceType` and `organization` in the body for every role (400); a super
> admin moves the organization with `organizationId`, which sets the service type and the driver's
> copy (`src/utils/vehicleOrganization.js`). Anyone else sending `organizationId` gets 403.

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
