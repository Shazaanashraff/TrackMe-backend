# Adding a test — backend

Which layer to write, how to run it, and where to register it. Authoritative coverage plans:
[`TEST_PLAN_UNIT.md`](TEST_PLAN_UNIT.md),
[`TEST_PLAN_INTEGRATION.md`](TEST_PLAN_INTEGRATION.md),
[`TEST_PLAN_E2E.md`](TEST_PLAN_E2E.md), traceability in
[`TESTING_GUIDE.md`](TESTING_GUIDE.md), every test location, its command and the update triggers in
[`README.md`](README.md).

**Policy:** no untested code. For this service that specifically includes **authorization failure
cases** — a passing happy path proves nothing about who else could have called it.

## Which layer?

| If you changed… | Write a… |
|---|---|
| a pure util (`utils/geo`, `qrToken`, `roadSnap`, `mapMatch`) | **unit** test under `tests/unit/` (no database) |
| an endpoint (path, body, status, response shape) | **integration** test |
| a guard / role / ownership rule | **integration** test asserting **403 and 401**, not just 200 |
| a Mongoose schema index or invariant | **integration** test that tries to violate it |
| a socket event, room, or its auth | **ws integration** test under `tests/integration/ws/` |

## Running

```bash
npm test                  # node --test smoke suite (tests/manager-workflow.smoke.test.js) — what CI runs
npm run test:integration  # jest — testMatch: tests/unit/**/*.test.js + tests/integration/**/*.test.js
```

A test file anywhere else under `tests/` is **not** picked up by jest — two such `node --test`
files exist today and are run by hand (see [`README.md`](README.md)). Put new tests under
`tests/unit/` or `tests/integration/`. Integration suites need a
Mongo at `MONGODB_TEST_URI` (default `trackme_test` on localhost). No local Mongo? Start a
throwaway in-memory one:

```bash
node scripts/start-mem-mongo.js &          # prints MONGO_URI=mongodb://127.0.0.1:<port>/
MONGODB_TEST_URI="mongodb://127.0.0.1:<port>/trackme_test" npx jest
```

**Never** point `MONGODB_TEST_URI` at a shared or real database — `clearTestDb()` deletes every
document in every collection.

Jest config that matters (`jest.config.js`): `testEnvironment: node`, `testTimeout: 30000`,
**`maxWorkers: 1`** and `forceExit: true`. Integration tests share **one MongoDB**, so they run
**serially** — never add `test.concurrent`, and never assume an empty database: set up and tear
down your own fixtures. Shared helpers live in `tests/integration/db.js` and
`tests/integration/factories.js`.

## Integration test recipe

1. Seed only what the case needs, via `tests/integration/factories.js` (`createManager`,
   `createRider`, `createDriver`, `createSuperAdmin`, …).
2. Hit the real route through the Express app (guards included — do **not** bypass `protect`).
3. Assert **status code first**, then body shape, then persisted state.
4. Add the negative cases in the same file: wrong role, right role + wrong owner, missing token,
   malformed body, and the concurrency retry if the endpoint has an invariant.

Existing files are the pattern to copy — e.g. `authz-ownership.test.js` (cross-owner refusals),
`manager-vehicle-scoping.test.js` (manager scope), `auth.test.js`, `account-registry.test.js`,
`qr-attendance.test.js`, `custom-routes.test.js`.

## WS test recipe

Under `tests/integration/ws/`. Connect with a real token, then assert that a client **without**
the right to watch is refused — e.g. a rider with no ACTIVE enrolment on `vehicle:subscribe`, or
another manager's vehicle (`ws/live-tracking.test.js` is the pattern). Socket authorization is
enforced independently of REST — test it independently too.

---

## Register it (don't skip)

1. Add the row in [`TESTING_GUIDE.md`](TESTING_GUIDE.md): behaviour ↔ file ↔ layer ↔ trigger.
2. Add new coverage areas to the matching `TEST_PLAN_*` doc.
3. Keep both suites green before marking work done.
