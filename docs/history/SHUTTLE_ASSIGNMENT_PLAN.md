> **Historical:** kept for the record of how stable shuttles were designed (December 2026); it may
> not match the code. The shipped behaviour is in [`../modules/SHUTTLES.md`](../modules/SHUTTLES.md) and the
> migration runbook in [`../processes/SHUTTLE_ROLLOUT.md`](../processes/SHUTTLE_ROLLOUT.md).

# Stable shuttles and fleet assignment plan

Status: implementation in progress, 2026-12-13. Scope: TrackMe backend, WebAdmin, UserApp, and DriverApp. Code is present locally. Production assignment changes remain disabled unless `SHUTTLE_ASSIGNMENTS_ENABLED=true`; no database migration or deployment has been applied.

## Implementation checkpoint

- Implemented: stable Shuttle records and keys; dry-run migration with an ambiguity audit; transactional assign, unassign, and occupied-asset moves with version checks, live-journey guards, compatibility mirrors, audit records, and socket updates; manager Shuttle page and unassigned filters; passenger enrollment and live tracking by Shuttle; both legacy and Shuttle key entry; route browsing with a choice when several shuttles share one route; driver assignment refresh; QR boarding and event snapshots. Replaced drivers and removed riders are evicted from their old live socket rooms.
- Verified locally: backend smoke tests, focused manager tests, WebAdmin production build, UserApp typecheck and map tests, and DriverApp dashboard tests. The backend integration test requires a working MongoDB replica set. The bundled Windows `mongod` in this workspace did not start, so the transactional integration path remains unverified locally.
- Still required before production activation: run the transaction integration test against an isolated replica set; convert communications, absence notices, announcements, and custom-route ownership to stable Shuttle IDs; finish Shuttle archival and rider closure; move service fields out of the vehicle asset form; and verify older supported mobile builds after reassignment. Do not turn on the production flag or run `--apply` until these checks pass.

## Goal and terms

A passenger joins one ongoing **shuttle** and keeps that membership when its driver or physical vehicle changes. A shuttle is one manager-operated rider group/run, not a route, an organization, a service type, a driver account, or a number plate. Several shuttles may use the same route. For this iteration, a shuttle has at most one current driver and one current vehicle, either of which may be null; a driver or vehicle serves at most one shuttle at a time. Supporting simultaneous or scheduled multi-shuttle shifts is a separate decision. The stored lifecycle status is `ACTIVE`, `PAUSED`, or `ARCHIVED`; `Needs driver`, `Needs vehicle`, `Ready`, and `Live` are derived display states.

| Record | Owns | Changes when |
| --- | --- | --- |
| Shuttle | Stable ID, manager, organization, service type, route/pickup/drop configuration, enrollment policy and key, lifecycle status, current assignments | The operating service changes |
| Vehicle | Physical asset, plate, type, maintenance/availability, manager | A vehicle is added or retired |
| Driver | Person, sign-in account, contact and licence details, manager, availability | A person is added or retired |
| ShuttleEnrollment | Rider, shuttle, pending/active/rejected decision, pickup/drop preferences | A rider joins or leaves the service |
| Trip/session | Shuttle, vehicle, driver, route and assignment version captured at start | A shift starts; history never changes when assignments change later |

The shuttle is the source of truth for the *current* driver, vehicle, organization and route. This deliberately moves organization and route ownership from the recent local Vehicle form to the stable shuttle. The existing `Vehicle.driverId`, route and organization fields can be compatibility mirrors during rollout, then removed or made read-only. Avoid two independently editable owners of an assignment.

## Current gaps this plan closes

- The manager's vehicle and driver tables display `Unassigned`, but have no assignment, unassignment, reassignment or dedicated unassigned filter. Driver creation requires a vehicle in WebAdmin even though the backend permits an unassigned driver.
- Creating a new driver can silently displace an existing driver from a vehicle. The previous driver's rider enrollments remain with that driver. An existing driver cannot be moved through manager APIs. Deleting an assigned driver asks the manager to unassign first, but no such action exists.
- Approved vehicle deletion disables its driver. That couples removal of an asset to removal of a person's access.
- Enrollment keys, enrollment rows, passenger live authorization, QR boarding, roster, and several messaging/absence paths use `driverId`. Passenger map subscriptions use `vehicleId`. Assignment changes cannot be made safe by changing only the manager forms.
- Driver tracking caches vehicle/driver details for the session, so assignment changes during an active shift must be blocked and stale location packets must be rejected.

## Manager flow

1. **Add vehicle.** Enter plate and physical details. Keep the existing first-vehicle-immediate / later-vehicles-need-super-admin-approval rule. An approved vehicle enters the asset pool as `Unassigned`; adding an asset does not automatically create a rider service. A pending approval is shown separately from an available vehicle.
2. **Add driver.** Enter the person's details and credentials. `Assign later` is a valid choice. No vehicle or organization is created in this form. A new unassigned driver is visible in the directory with `Needs assignment`; `Disabled` remains a separate account state.
3. **Create shuttle.** Name the rider-facing service, choose its organization and route or custom-route setup, and choose automatic enrollment or manager approval. It may remain in setup until an approved vehicle and eligible driver are assigned. Issue/share its enrollment key only when it is ready. The organization and route belong here; a change to either must be validated together. Keep the existing super-admin approval on vehicle additions; creating a draft shuttle adds no new approval path.
4. **Assign or change.** The Shuttle page has `Assign vehicle`, `Assign driver`, `Change`, and `Unassign`. Vehicle and Driver row actions open the same assignment dialog with the target preselected. The dialog shows the present and proposed pair, any other shuttle that would lose an asset/person, rider count, and live status. Occupied targets require an explicit `Move` or `Replace` confirmation; never take them as a side effect of `Add Driver`.
5. **Unassign.** This only changes the current pairing. It does not delete the driver, vehicle, shuttle, enrollment key, rider memberships, or trip history. The shuttle displays `Needs driver` or `Needs vehicle`; passengers see `Service temporarily unavailable` with their membership intact. Starting a shift and new key redemptions are blocked until the shuttle is ready. A driver may still sign in to see that no shuttle is assigned, but cannot broadcast or scan boarding QR codes.
6. **Delete or retire.** These are separate actions from unassigning. Driver retirement requires an ended shift and no assignment; it revokes access while retaining historical trip/attendance authorship. Vehicle deletion remains an approval request and requires the vehicle to be unassigned first; approval must not silently disable the driver. Shuttle archival shows the number of active riders, closes/archives memberships explicitly, revokes its key, and notifies riders. No hard delete of a current membership as an incidental effect of deleting a driver.

The Vehicles and Drivers directories need `All / Assigned / Unassigned` filters with counts, clear links to the paired shuttle, and actions whose labels say `Assign`, `Change`, `Unassign`, `Disable`, or `Request deletion`. `Active account`, `ready for service`, and `live journey` are distinct states.

## Assignment command and invariants

Use one manager-scoped command, for example `PUT /api/manager/shuttles/:shuttleId/assignment` with `{ vehicleId: ObjectId|null, driverId: ObjectId|null, expectedVersions: { [shuttleId]: number }, reason?: string }`. Include the displayed version of every shuttle that would be changed, including any shuttle losing an occupied target. The server returns each changed assignment and its new version. The client shows a human-readable impact preview from current directory data; the server rechecks it and returns a conflict if it changed. Do not expose a separate driver-to-vehicle write path that bypasses this command.

The command must atomically verify manager ownership, approval/active status, route and organization compatibility, one-current-shuttle-per-driver and per-vehicle, and the expected version. It must reject an active journey on any affected shuttle or vehicle with a clear `End the journey first` error. Use a MongoDB transaction and partial unique indexes for assigned, non-archived shuttles; a UI check alone cannot prevent two simultaneous assignments. Increment `assignmentVersion`, update compatibility mirrors, write an audit record with old/new IDs and reason, invalidate affected queries, and notify connected clients. If an occupied target is intentionally moved, update both affected shuttles in that transaction and show both outcomes in the confirmation.

At shift start, capture `shuttleId`, `vehicleId`, `driverId`, `assignmentVersion` and `sessionId`. Location writes must match that captured assignment; late buffered fixes from an old shift cannot make a replacement vehicle appear live. Publish current state to a stable `shuttle:<id>` room. On unassignment or vehicle replacement, clear the old live position and emit a status change before a new vehicle can go live. Historical attendance records keep the vehicle and driver actually used on that date.

## Enrollment and client contract

- Add `shuttleId` to enrollment rows and enforce one current membership per `(riderId, shuttleId)`. Keep the existing pending/active/rejected flow and pickup/drop preferences. The manager's approval queue is scoped by shuttle/manager, not by the current driver.
- Create a shuttle-owned enrollment key. A key lookup resolves to one stable shuttle. Changing drivers or vehicles never changes the key or membership. Key rotation is explicit. The DriverApp can display the key for the currently assigned shuttle without owning it.
- Passenger `GET /enrollments/mine` returns the stable shuttle ID, membership status, current driver/vehicle, service readiness and live state. The UserApp's My Shuttle and map watch the shuttle ID. A new assignment refreshes those details in place; a missing driver/vehicle shows an unavailable state instead of removing the card.
- Rider socket/REST authorization checks active membership of the shuttle. Driver socket/REST and QR boarding checks use the current shuttle assignment and captured session version. Route subscription authorization follows shuttle membership. Roster and stop-arrival queries use the shuttle's riders, so a substitute driver sees the correct passengers.
- Communications, absence notices, and announcements must address the shuttle membership while recording which person authored each message. Existing driver-specific conversations remain readable as history; new service messages follow the shuttle through a driver change. Custom pickup/drop routes use the shuttle as their current service reference, while dated events retain asset/person snapshots.

## Migration and safe release

1. **Inventory and decision record.** Run a read-only audit for drivers on zero or multiple vehicles, unassigned assets, active and pending enrollments, duplicate rider memberships that would map to one shuttle, active journeys, and driver keys already shared. Resolve ambiguous cases with the manager; never guess a passenger's shuttle. Record the one-pair-per-shuttle assumption and the enrollment-ownership decision.
2. **Additive backend.** Add Shuttle and shuttle-owned key models, `shuttleId` on enrollments/trips/live payloads, new read APIs, and indexes. Keep old fields and endpoints working. Backfill one shuttle per current in-service vehicle and copy its manager, organization and routes; leave spare unassigned vehicles in the asset pool. Make the script dry-run and idempotent, with count/reconciliation output and a rollback mapping.
3. **Vertical slice in a sandbox.** One manager creates a shuttle, one rider joins, one driver starts a shift, then the manager ends the shift and changes the driver and vehicle. Verify that the same rider, key and shuttle ID remain, the new driver can broadcast/scan, and the old driver cannot. Prove this path before migrating all ancillary features.
4. **Finish integrations.** Convert enrollment approval, My Shuttle, live map, DriverApp assignment/key/roster, QR boarding, route tracking, custom routes, communications, absence and notification paths. Continue returning legacy driver/vehicle fields for older clients during the transition. Old driver keys become aliases fixed to their mapped shuttle for a measured grace period; they must not follow a driver who moves. Dual-write the legacy driver ID where possible until older clients are retired.
5. **Manager UI.** Add Shuttle management and directory filters/actions. Remove automatic displacement from driver creation. Keep the assignment mutation behind a feature flag until the backend, mobile clients and migration are ready together.
6. **Cutover.** Back up the database, run the migration in production with a dry run first, reconcile row counts and ambiguous cases, deploy backend before clients, then enable assignment actions. Smoke-test a real changed assignment with test accounts. Monitor denied subscriptions, invalid keys, stale location writes, unassigned services and failed assignment conflicts. Keep old fields and a feature-flag rollback through the compatibility window; remove them only after old app builds are no longer supported.

## Acceptance checks

- Changing a driver leaves the rider's shuttle enrollment and key intact; the replacement can track and board that rider, and the old driver cannot.
- Changing a vehicle leaves the same shuttle card and membership intact; the map moves to the new asset only after its first valid fix. Old trip/attendance history still names the old asset.
- Unassigning either side makes the shuttle unavailable without deleting riders or credentials. Reassigning restores it. An unassigned driver and vehicle are discoverable in filtered lists.
- Assigning an occupied, foreign-manager, unapproved, inactive or already-live resource is rejected or requires the explicit approved move path. Concurrent stale submissions return a conflict, and unique indexes prevent double assignment.
- Driver retirement does not remove shuttle memberships; vehicle deletion does not silently disable a driver. Shuttle archival states its rider impact before confirmation.
- Pending approvals, automatic/approval-gated key redemption, pickup/drop preferences, route recording, QR scans, older supported app builds and offline location replay still behave correctly after an assignment change.

## Scope and trade-off

This adds one durable `Shuttle` concept because both drivers and vehicles are replaceable today. It stays inside the existing Node/Mongoose backend and current apps; no new service or event platform is required. The cost is a cross-app data migration and a compatibility period. A simpler vehicle-owned enrollment would solve driver replacement but would lose continuity on vehicle replacement, so it does not meet the agreed passenger experience.

The plan assumes one current vehicle and one current driver per shuttle. If a single shuttle must run two vehicles at once, or one driver must serve two shuttles concurrently, that changes the assignment cardinality and must be decided before building the unique indexes and manager dialog.
