# Backend Docs Index

The documentation map for the TrackMe API. [`../CLAUDE.md`](../CLAUDE.md) routes you here.
**Modules** = "how does domain X work". **Guides** = "how do I do task Y". Everything else is
cross-cutting reference.

> New module docs start from [`guides/_MODULE_TEMPLATE.md`](guides/_MODULE_TEMPLATE.md) — the
> **backend variant** (route → middleware → controller → model), not the client-app one.
> [`modules/AUTH.md`](modules/AUTH.md) and [`modules/REALTIME.md`](modules/REALTIME.md)
> are the reference examples.

## Modules (per domain — start here)
- **[modules/AUTH.md](modules/AUTH.md)** — register/verify/login/Google, JWT + refresh, password
  reset, profile/avatar, the Identity + role-profile account model and role guards.
- **[modules/PROFILES.md](modules/PROFILES.md)** — multiple rider profiles under one account (a
  parent's children, an office's staff): profileKind, the household reads, and the authz guards
  a multi-profile identity needs.
- **[modules/SANDBOX.md](modules/SANDBOX.md)** — Developer Mode's second backend process +
  disposable database, seed script, `/health` mode reporting.
- **[modules/APP_RELEASES.md](modules/APP_RELEASES.md)** — mobile app update check (driver-app,
  user-app) + super-admin publish/history from web-admin; iOS notification-only fallback.
- **[modules/REALTIME.md](modules/REALTIME.md)** — Socket.IO auth, rooms, driver live location,
  vehicle and shuttle watching.
- **[modules/CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md)** — driver-recorded routes, map matching,
  manager confirmation, stop arrivals.
- **[modules/QR_ATTENDANCE.md](modules/QR_ATTENDANCE.md)** — QR passes, boarding/alighting scans,
  attendance rollups.
- **[modules/NOTIFICATIONS.md](modules/NOTIFICATIONS.md)** / **[modules/COMMUNICATIONS.md](modules/COMMUNICATIONS.md)**
  — stored notifications + push; rider–driver messages, broadcasts, absences.
- **[modules/ETA_TRANSIT.md](modules/ETA_TRANSIT.md)** — Google Places / Routes proxy, transit
  planning, walking paths, Google usage counting.
- [modules/PRIVATE_ROUTES.md](modules/PRIVATE_ROUTES.md) — **removed feature**; kept only as a
  pointer (other repos link to it).
- [modules/BOOKINGS.md](modules/BOOKINGS.md) — **removed feature** (2026-12-22); kept only as a
  pointer (other repos link to it).

The rest exist as **stubs** — the code ships, the doc doesn't yet. Each names its source files
and must be filled in from the template as part of the next change touching it:
[ROUTES](modules/ROUTES.md) · [BUSES (vehicles)](modules/BUSES.md) ·
[ADMIN](modules/ADMIN.md) · [DRIVER](modules/DRIVER.md)

## Guides (how to do a task)
- **[guides/ADDING_A_FEATURE.md](guides/ADDING_A_FEATURE.md)** — the ship-an-endpoint loop,
  including the cross-repo contract step.
- **[guides/ADDING_A_TEST.md](guides/ADDING_A_TEST.md)** — which layer, the serial-Mongo rules,
  and the mandatory authz cases.
- **[guides/RELEASING.md](guides/RELEASING.md)** — Render auto-deploy, migrations, tags, rollback.
- **[guides/WORKING_AN_ISSUE.md](guides/WORKING_AN_ISSUE.md)** — issue → regression tests → PR →
  merge, for agents and manual sessions alike.
- **[guides/_MODULE_TEMPLATE.md](guides/_MODULE_TEMPLATE.md)** — copy to start a module doc.

## Testing
- **[TESTING_GUIDE.md](TESTING_GUIDE.md)** — traceability table.
- **[QA_UPDATE_TRIGGERS.md](QA_UPDATE_TRIGGERS.md)** — when to update tests + docs.
- **[TEST_PLAN_UNIT.md](TEST_PLAN_UNIT.md)** / **[TEST_PLAN_INTEGRATION.md](TEST_PLAN_INTEGRATION.md)**
  / **[TEST_PLAN_E2E.md](TEST_PLAN_E2E.md)** — per-layer coverage plans.
- **[project/TEST_EDGE_CASES.md](project/TEST_EDGE_CASES.md)** — edge cases worth locking.

> `TEST_PLAN_INTEGRATION.md` is the canonical integration/CRUD matrix cited by the client apps.

## Status & log
- **[CHANGES.md](CHANGES.md)** — append-only session log (write before every push).
- **[../CHANGELOG.md](../CHANGELOG.md)** — release history; breaking contract changes called out.
- **Enforcement:** [`../scripts/check-docs.mjs`](../scripts/check-docs.mjs) + `.githooks/pre-push`.
  Enable with `git config core.hooksPath .githooks`.

## Plans and architecture
- **[project/SHUTTLE_ASSIGNMENT_PLAN.md](project/SHUTTLE_ASSIGNMENT_PLAN.md)** — the stable-shuttle
  assignment model (in progress).
- **[architecture/parent-student-profiles.md](architecture/parent-student-profiles.md)** and
  [`architecture/adr/`](architecture/adr/) — the parent/student identity decision.

Finished one-off plans (the restructure phases, the 2026-08 audit record, progress checklists)
were removed in December 2026; they are in git history.
