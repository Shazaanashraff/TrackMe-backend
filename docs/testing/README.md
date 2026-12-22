# Testing — where the tests are and how to run them

Every test location in this repo, what it covers, the exact command, and whether CI runs it.
Which test to write for a change: [`ADDING_A_TEST.md`](ADDING_A_TEST.md). Which behaviour each test
locks: [`TESTING_GUIDE.md`](TESTING_GUIDE.md).

## At a glance

| Location | Runner | Needs a database? | Command | Runs in CI? |
|---|---|---|---|---|
| `tests/manager-workflow.smoke.test.js` | `node --test` | no | `npm test` | **yes** — the only suite `.github/workflows/ci.yml` runs |
| `tests/unit/` (32 files) | jest | no | `npx jest tests/unit` | no (part of `npm run test:integration`) |
| `tests/integration/` (82 files) | jest + supertest | **yes** — `MONGODB_TEST_URI` | `npm run test:integration` | no — run locally before a PR |
| `tests/integration/ws/` (5 files) | jest + socket.io-client | **yes** — `MONGODB_TEST_URI` | `npm run test:integration` (or `npx jest tests/integration/ws`) | no |
| `tests/googleShortName.test.js` | `node --test` | no | `node --test tests/googleShortName.test.js` | **no** — outside every npm script |
| `tests/shuttle-assignment.integration.test.js` | `node --test` | starts its own in-memory replica set | `node --test tests/shuttle-assignment.integration.test.js` | **no** — outside every npm script |

There are no end-to-end tests in this repo. The cross-app flows the backend must support are
asserted by the client apps' E2E suites, listed in [`TEST_PLAN_E2E.md`](TEST_PLAN_E2E.md).

## The smoke suite — `npm test`

`package.json` runs `node --test tests/manager-workflow.smoke.test.js`: it checks that the manager
and super-admin controllers export their handlers and the manager routes load. No database, a
few seconds. This is what CI runs on every push and pull request (`NODE_ENV=test`), so it is the
floor, not proof that a change works.

## Jest — `npm run test:integration`

`npm run test:integration` is plain `jest`. `jest.config.js` matches
`tests/unit/**/*.test.js` **and** `tests/integration/**/*.test.js` (ws included), runs serially
(`maxWorkers: 1`, one shared Mongo), with a 30 s timeout, `forceExit`, and
`tests/jest.setup.js` as a setup file (turns on the dev-OTP echo for tests and blanks the mail
credentials so a test never sends real mail). **A test file anywhere else under `tests/` is not
picked up by jest.**

### Unit — `tests/unit/`

Pure helpers, middleware and script planning logic; no database. Run them alone with:

```bash
npx jest tests/unit
```

### Integration — `tests/integration/` and `tests/integration/ws/`

The Express app through supertest (and a real Socket.IO server for `ws/`) against a real MongoDB.
Helpers: `tests/integration/db.js` (`connectTestDb`, `clearTestDb`, `closeTestDb`) and
`tests/integration/factories.js` (`createRider`, `createDriver`, `createManager`, `createSuperAdmin`, `login`, `loginWithDriverCode`, `authHeader`).

They need a Mongo at `MONGODB_TEST_URI` (default `mongodb://localhost:27017/trackme_test`).
`clearTestDb()` deletes every document in every collection, so **never** point it at a shared or
real database. Options:

```bash
# local Mongo (Docker)
docker run -d --name trackme-mongo -p 27017:27017 mongo:7
npm run test:integration

# no local Mongo: a throwaway in-memory one
node scripts/start-mem-mongo.js &          # prints MONGO_URI=mongodb://127.0.0.1:<port>/
MONGODB_TEST_URI="mongodb://127.0.0.1:<port>/trackme_test" npm run test:integration
```

One file: `npx jest tests/integration/auth.test.js`.

## The two stray files (outside every command)

Both use `node:test`, not jest, and live directly under `tests/`, so neither `npm test` nor jest
runs them. Run them by hand when you touch what they cover:

| File | Covers | Run |
|---|---|---|
| `tests/googleShortName.test.js` | `placesController`'s reverse-geocode short name ("Road, Suburb") — [`ETA_TRANSIT.md`](../modules/ETA_TRANSIT.md) | `node --test tests/googleShortName.test.js` (no database) |
| `tests/shuttle-assignment.integration.test.js` | shuttle assignment transactions, keys and the shuttle migration — [`SHUTTLES.md`](../modules/SHUTTLES.md) | `node --test tests/shuttle-assignment.integration.test.js` |

The shuttle test needs MongoDB **transactions**, so it starts its own one-node replica set with
`mongodb-memory-server` (MongoDB 8.2.6). The first run downloads that `mongod` binary, so it needs
network access (or `MONGOMS_SYSTEM_BINARY` pointing at a local `mongod` 8.x). It does not use
`MONGODB_TEST_URI`.

## What to run before a PR

```bash
npm test                   # what CI checks
npm run test:integration   # unit + integration, needs MONGODB_TEST_URI
# plus the stray file for the area you touched, if any
```

## When a change needs a test update

(Moved here from the old `QA_UPDATE_TRIGGERS.md`.) Update tests **and** the
[`TESTING_GUIDE.md`](TESTING_GUIDE.md) rows when:

- an API route path, method or response shape changes;
- validation rules change for any request payload;
- auth or role gating rules change (add the 401/403 and wrong-owner cases);
- socket event names, payloads or broadcast rules change;
- environment variables are introduced or renamed;
- error handling or status codes change.

Then: update the tests that cover the behaviour, add/adjust the TESTING_GUIDE row, and update
[`TEST_PLAN_INTEGRATION.md`](TEST_PLAN_INTEGRATION.md) if the coverage scope changed. A new model,
field or endpoint also updates its `scripts/seed-sandbox.js` fixture in the same change
([`../modules/SANDBOX.md`](../modules/SANDBOX.md)).

## Files in this folder

| File | What it is |
|---|---|
| [`TESTING_GUIDE.md`](TESTING_GUIDE.md) | Traceability: behaviour ↔ test file ↔ cases ↔ when to update. |
| [`ADDING_A_TEST.md`](ADDING_A_TEST.md) | Which layer to write, recipes, registering it. |
| [`TEST_PLAN_UNIT.md`](TEST_PLAN_UNIT.md) · [`TEST_PLAN_INTEGRATION.md`](TEST_PLAN_INTEGRATION.md) · [`TEST_PLAN_E2E.md`](TEST_PLAN_E2E.md) | Per-layer coverage plans. |
| [`TEST_EDGE_CASES.md`](TEST_EDGE_CASES.md) | Edge cases worth locking per resource. |
