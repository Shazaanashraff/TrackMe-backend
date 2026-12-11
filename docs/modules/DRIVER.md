# DRIVER — TrackMe Backend

Driver accounts and earnings.

**Status:** `PLANNED (doc)` — the code is shipped; **this document is not yet written**.
Do not treat its absence as "no such feature". Read the source below, then fill this file in
from [`../guides/_MODULE_TEMPLATE.md`](../guides/_MODULE_TEMPLATE.md) (backend variant) as part
of your next change here — that is the change protocol, not optional extra work.

## Source of truth until this doc exists

`src/routes/driverEarningsRoutes.js`, `src/controllers/driverEarningsController.js`, `src/models/Driver.js`, `src/models/DriverEarnings.js`

> **`Driver.organization` is a copy** (2026-12-11). It always equals the organization of the
> vehicle the driver drives, or null with no vehicle. It is never set from a request: only
> `refreshDriverOrganizations` in `src/utils/vehicleOrganization.js` writes it, after a write that
> moves a vehicle's organization or driver. Change a driver's organization by changing their
> vehicle's. See [`ADMIN.md`](ADMIN.md).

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
