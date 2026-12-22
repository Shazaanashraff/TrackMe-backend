# Moving existing vehicle and driver assignments to shuttles

Runbook for `scripts/migrate-shuttles.js` and turning on `SHUTTLE_ASSIGNMENTS_ENABLED` in
production. What shuttles are and their endpoints: [`../modules/SHUTTLES.md`](../modules/SHUTTLES.md).

This migration operates on the entire database, across all managers. A manager login does not grant database access. Use an authorized database session with the intended MONGODB_URI configured. The migration otherwise loads the backend .env file. Never put a connection string in a ticket or commit.

## Before making changes

1. Verify the database host and name against the deployment configuration. Verify that the deployment supports MongoDB transactions and that a recent snapshot can be restored.
2. Run `node scripts/migrate-shuttles.js` from the backend root. Without `--apply` this only reports the proposed changes. Keep its output private.
3. Review every candidate against its manager, driver, route, enrollment policy, active and pending rider counts, and any existing shuttle. Stop on ambiguous drivers, mismatched managers, unmapped enrollments, duplicate memberships, live journeys, or conflicting existing shuttle or key links. Resolve discrepancies with the service owner.
4. The script creates one shuttle per legacy pairing. It does not fill an empty shuttle. For the test manager, verify that TST-0004 keeps School Live Driver and TST-0003 keeps Test School Driver. Do not reassign them during migration.

## Apply in an approved maintenance window

1. Suspend application writes and end live journeys. Record a fresh restorable backup including indexes. Repeat the audit.
2. Run `node scripts/migrate-shuttles.js --apply` once. Save the output securely. The script commits each vehicle separately and updates membership indexes. If it fails, keep writes paused and inspect the committed records before deciding whether to restore the backup. Never delete a driver link to bypass the migration guard.
3. Repeat the dry run. Expect zero candidates and unchanged active and pending enrollment counts. Compare every new shuttle with its original pairing and check that previous keys still resolve to their original services. Existing TMD keys remain aliases even after replacing a TMS key.
4. Deploy the tested backend and WebAdmin changes together. Verify the production setting SHUTTLE_ASSIGNMENTS_ENABLED=true before reopening assignments. Confirm that the manager can see the migrated services and that existing riders stayed enrolled. Test a real move only with approval from the affected service owner.

## Manager workflow

Open Drivers to register an account, then Vehicles to register a vehicle or select an existing one. The first vehicle is created immediately. Later vehicles become assignable after approval. Leave vehicles unassigned as spares. Choose Assign driver and select the passenger enrollment policy. The first complete pair creates its internal service and key in one transaction.

Use Manage on a vehicle to edit the service, show its key, inspect riders or change its assignment. An occupied replacement requires a confirmed swap. Use Needs a vehicle to recover a service whose vehicle was released. Keep driver credentials separate from passenger keys. Old manager bookmarks redirect to Vehicles.

The updated UI requires the backend with PUT /api/manager/vehicles/:initialVehicleId/assignment. The route uses the vehicle MongoDB ID. POST /api/manager/shuttles has been retired. Deploy both components in the same maintenance window and refresh existing manager tabs.

## Local verification

Run `node --test tests/shuttle-assignment.integration.test.js` from the backend. It uses a disposable replica set. The local Docker rehearsal uses port 27019 with a separate shuttle_rehearsal database. The restored local trackme copy is available at `mongodb://127.0.0.1:27019/trackme?directConnection=true`. The original standalone database remains on port 27017. The copies do not synchronize.
