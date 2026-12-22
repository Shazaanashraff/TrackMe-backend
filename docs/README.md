# Backend docs — the map

Every doc in `docs/`, one line each. [`../CLAUDE.md`](../CLAUDE.md) routes you here; the root
[`../README.md`](../README.md) has the quick start. Rules for keeping these docs current:
[`processes/DOCS_RULES.md`](processes/DOCS_RULES.md).

- **[CHANGES.md](CHANGES.md)** — per-change session log, newest on top. Add an entry before every
  push (the pre-push check looks for it). Release notes: [`../CHANGELOG.md`](../CHANGELOG.md).

## overview/ — how the service fits together

- **[overview/ARCHITECTURE.md](overview/ARCHITECTURE.md)** — stack, folder map, layers, mounted API
  surface → module docs, account model, error/envelope/rate-limit rules, background work, removed
  features.
- [overview/parent-student-profiles.md](overview/parent-student-profiles.md) — the decision to
  separate the login from the riders it manages.
- [overview/adr/001-separate-parent-and-student-identity.md](overview/adr/001-separate-parent-and-student-identity.md)
  — the first ADR behind it (superseded).

## modules/ — one doc per feature area

All follow [`processes/templates/MODULE_TEMPLATE.md`](processes/templates/MODULE_TEMPLATE.md).

- **[modules/AUTH.md](modules/AUTH.md)** — register, verify, login (password, driver code, Google),
  JWT + refresh, password reset, account actions, Identity + role profiles, role guards.
- **[modules/PROFILES.md](modules/PROFILES.md)** — several riders under one account, rider
  records (`/api/riders`), household places, household reads.
- **[modules/ENROLLMENTS.md](modules/ENROLLMENTS.md)** — enrollment keys, joining a shuttle,
  approval queue, organization enrolment forms.
- **[modules/SHUTTLES.md](modules/SHUTTLES.md)** — stable shuttles, vehicle/driver assignment,
  shuttle keys (behind `SHUTTLE_ASSIGNMENTS_ENABLED`).
- **[modules/ROUTES.md](modules/ROUTES.md)** — route catalogue CRUD, public lists, stop search,
  journey matching.
- **[modules/BUSES.md](modules/BUSES.md)** — vehicles (`/api/vehicle`): reads, edit, maintenance,
  delete; the organization rule.
- **[modules/DRIVER.md](modules/DRIVER.md)** — driver accounts, driver codes, the driver's own key.
- **[modules/ADMIN.md](modules/ADMIN.md)** — manager and super-admin endpoints: fleet, drivers,
  vehicle requests, managers, organizations, dashboards, audit log.
- **[modules/CUSTOM_ROUTES.md](modules/CUSTOM_ROUTES.md)** — driver-recorded routes, map matching,
  manager confirmation, stop arrivals.
- **[modules/QR_ATTENDANCE.md](modules/QR_ATTENDANCE.md)** — QR passes, boarding scans, roster,
  attendance.
- **[modules/REALTIME.md](modules/REALTIME.md)** — Socket.IO auth, rooms, live location, every
  event.
- **[modules/NOTIFICATIONS.md](modules/NOTIFICATIONS.md)** — stored notifications, device tokens,
  push.
- **[modules/COMMUNICATIONS.md](modules/COMMUNICATIONS.md)** — rider–driver messages, absences,
  broadcasts.
- **[modules/ETA_TRANSIT.md](modules/ETA_TRANSIT.md)** — Google Places / Routes proxy, transit
  planning, walking paths, Google usage counting.
- **[modules/APP_RELEASES.md](modules/APP_RELEASES.md)** — mobile app update check and
  super-admin release publishing.
- **[modules/SANDBOX.md](modules/SANDBOX.md)** — Developer Mode's second backend process and
  disposable database.

## processes/ — how work gets done

- **[processes/SETUP.md](processes/SETUP.md)** — local setup, environment variables, seeding,
  test accounts, running all four repos.
- **[processes/ADDING_A_FEATURE.md](processes/ADDING_A_FEATURE.md)** — the ship-an-endpoint loop,
  including the cross-repo contract step.
- **[processes/WORKING_AN_ISSUE.md](processes/WORKING_AN_ISSUE.md)** — issue → regression tests →
  PR → merge, for agents and people alike.
- **[processes/BRANCHING_AND_PRS.md](processes/BRANCHING_AND_PRS.md)** — branch names, one PR per
  change, PR description, required checks, who merges.
- **[processes/RELEASING.md](processes/RELEASING.md)** — Render auto-deploy, migrations, tags,
  rollback, secrets.
- **[processes/DOCS_RULES.md](processes/DOCS_RULES.md)** — which doc to update for which change.
- [processes/SHUTTLE_ROLLOUT.md](processes/SHUTTLE_ROLLOUT.md) — runbook: migrate existing
  vehicle/driver pairs to shuttles and enable assignments in production.
- [processes/templates/MODULE_TEMPLATE.md](processes/templates/MODULE_TEMPLATE.md) — copy to start
  a module doc.

## testing/ — tests

- **[testing/README.md](testing/README.md)** — every test folder, what it covers, the exact
  command, what CI runs, and when a change needs a test update.
- **[testing/TESTING_GUIDE.md](testing/TESTING_GUIDE.md)** — traceability: behaviour ↔ test file.
- **[testing/ADDING_A_TEST.md](testing/ADDING_A_TEST.md)** — which layer, the serial-Mongo rules,
  the mandatory authz cases.
- [testing/TEST_PLAN_UNIT.md](testing/TEST_PLAN_UNIT.md) ·
  [testing/TEST_PLAN_INTEGRATION.md](testing/TEST_PLAN_INTEGRATION.md) (the canonical
  integration/CRUD matrix the client apps cite) ·
  [testing/TEST_PLAN_E2E.md](testing/TEST_PLAN_E2E.md) — per-layer coverage plans.
- [testing/TEST_EDGE_CASES.md](testing/TEST_EDGE_CASES.md) — edge cases worth locking.

## history/ — finished plans, kept for the record

- [history/SHUTTLE_ASSIGNMENT_PLAN.md](history/SHUTTLE_ASSIGNMENT_PLAN.md) — the stable-shuttle
  design plan (December 2026).

Earlier finished plans (the restructure phases, the 2026-08 audit, progress checklists) were
deleted in December 2026 and are in git history.

## Outside docs/

- [`../todos/`](../todos/) — the separate routine/todo system (its own `CLAUDE.md` and
  `ROUTINE.md`); not part of this map.
- Enforcement: [`../scripts/check-docs.mjs`](../scripts/check-docs.mjs) via `.githooks/pre-push`
  (`git config core.hooksPath .githooks`).
- The backend has no design docs; design lives in the app repos.
