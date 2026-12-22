# CRUD Edge Cases & Test Guidance

This document lists edge-case tests worth writing for the main CRUD surfaces (Auth, Vehicles, Routes, Notifications, Transit/Places). It is **guidance**, not the current contract: today an error response is `{ success: false, message, code? }` (see `src/middleware/errorHandler.js`), and only some endpoints set a machine `code`. Assert what the endpoint actually returns, and build fixtures with `tests/integration/factories.js`.

Principles
- Always assert shape: JSON response includes `code` (string), `message` (human), and optional `details` (object/array) on errors.
- Map failure classes to HTTP codes and verify both code and message in tests: 400/422 for validation, 401 for auth, 403 for permission, 404 for not found, 409 for conflicts, 429 for rate-limits, 500/503 for server/db failures.
- For each CRUD operation include: valid success, invalid input (field missing/type), unauthorized, forbidden (role), not-found, duplicate/conflict, large/payload boundary, malformed JSON, concurrent updates, and simulated DB errors.

Per-resource Edge Cases (integration + unit + E2E pointers)

Auth / Login
- Success: valid credentials -> 200 + token
- Invalid credentials: 401 + code `AUTH_INVALID_CREDENTIALS`
- Missing fields: 400 + `AUTH_MISSING_FIELDS` (verify which fields)
- Malformed JSON: 400 + `MALFORMED_JSON`
- Rate limit: 429 + `AUTH_RATE_LIMIT`
- Token expiry: 401 when using expired token (E2E simulate clock skew / short-lived token)
- Server crash / DB down: 503 + `SERVICE_UNAVAILABLE`
- Tests: unit test controller validation; integration test full login flow and token usage; E2E test UI login, token persistence, token expiry handling.

Vehicles
- Create/update: invalid routeId -> 422 or 400
- Read list: pagination edge (page=0, page>max) -> 400/empty list
- Tests: validate schema enforcement, broadcast side-effects (socket events) on updates.

Routes
- Create: duplicate name -> 409
- Read: geo/stop arrays empty -> 422

Notifications
- Create: missing recipient -> 400
- Fetch single: not found -> 404

Transit / Places (Google proxy)
- Missing or too-short input -> 400, no upstream call
- Upstream timeout or missing key -> 503; tests must stub the Google call

Common Edge Cases Across CRUD
- Malformed JSON payload -> 400 + `MALFORMED_JSON`
- Missing/extra fields -> 400 with validation details
- Invalid IDs (wrong format) -> 400
- Not found -> 404 with `RESOURCE_NOT_FOUND`
- Permission checks -> 403 with `FORBIDDEN`
- Conflict/duplicate -> 409 with `CONFLICT`
- Rate limits -> 429 with `RATE_LIMITED`
- Simulated DB failure -> 500/503 with `SERVICE_UNAVAILABLE`
- Ensure tests assert both HTTP status and structured error `code` and `message`.

Test Implementation Notes
- Build fixtures with `tests/integration/factories.js`; the suites clear the test DB between tests (`tests/integration/db.js`).
- Integration tests (Jest + supertest): spin a test server, stub external dependencies (maps, routing), assert DB state after operations, and verify socket broadcasts with `socket.io-client` when relevant.
- Unit tests: mock DB models (Mongoose) and test controllers/services in isolation; assert thrown errors map to standard error responses.
- E2E (Playwright): assert UI maps API error `code` -> shown user message; test token expiry/refresh and retry flows.
- Stress tests: run high-concurrency flows (e.g. QR boarding scans, live location) using load tools (k6 or artillery). Validate DB cleanup post-run.

Assertions expected in every test
- HTTP status
- Response body includes `code` (machine token), `message` (human), and optional `details`
- DB side-effects (record created/updated/deleted) or absence thereof on failures
- Socket emissions (when applicable)

How to extend
- When adding new endpoints, append the endpoint and the CRUD edge-case rows to this file and to `docs/testing/TEST_PLAN_INTEGRATION.md` so the integration matrix stays authoritative.
