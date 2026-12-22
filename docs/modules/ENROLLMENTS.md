# ENROLLMENTS — TrackMe Backend

How a rider joins a shuttle: enrollment keys (per shuttle, plus the older per-driver keys), the
rider-facing enrol / list / leave endpoints, the organization enrolment form, and the
`DriverEnrollment` rows every other module reads to decide who rides with whom.

**Status:** `SHIPPED`

**Consumed by:** `user-app` (enrolment wizard and My Shuttle —
[`DRIVER_ENROLLMENT.md`](https://github.com/Shazaanashraff/TrackMe-UserApp/blob/main/docs/modules/DRIVER_ENROLLMENT.md),
[`MY_SHUTTLE.md`](https://github.com/Shazaanashraff/TrackMe-UserApp/blob/main/docs/modules/MY_SHUTTLE.md)),
`web-admin` (approval queue and form builder —
[`ENROLLMENT_REQUESTS.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/ENROLLMENT_REQUESTS.md)),
`driver-app` (shows the key — [`DRIVER.md`](DRIVER.md)).

---

## 1. Purpose

A rider (a `RiderProfile` the caller owns) types a key the driver shared. The key resolves to a
**shuttle** (`TMS…`, [`SHUTTLES.md`](SHUTTLES.md)) or, for accounts not yet moved to shuttles, to
a **driver** (`TMD…`). The resolved service decides whether the enrolment is `ACTIVE` at once or
`PENDING` until the manager approves. The hard rule: a key is a bearer credential, so every
reason a key fails returns the **same** 404 message, and failed guesses are rate limited.

## 2. API surface

Rider side, `/api/enrollments` (`src/routes/enrollmentRoutes.js`), all `protect` + `requireUser`:

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `POST` | `/resolve-key` | `enrollmentController.resolveEnrollmentKey` | `{ key, riderId }` → organization, its enabled form `fields` prefilled from the rider's signup answers and saved organization values, whether a contact phone is still needed, the route, and an existing enrolment. 404 `That enrollment key is not valid`; 409 when the shuttle has no ready vehicle/driver; 429 after 8 wrong keys in 10 minutes. |
| `POST` | `/riders/:riderId` | `enrollRider` | Creates the rider's enrolment (`ACTIVE`, or `PENDING` when approval is required) after validating the organization's answers (`validateEnrollmentResponses`), pickup/drop places owned by the caller, and a contact phone. |
| `POST` | `/students/:studentId` | `enrollStudent` | Same function; alias for older app builds. |
| `POST` | `/redeem` | `redeemEnrollmentKey` | Legacy, account-scoped (no rider chosen): enrols the account holder's own rider. A key mapped to a shuttle goes through the shuttle path. A repeat while `PENDING` is a 200 no-op. |
| `GET` | `/mine` | `getMyEnrollments` | `ACTIVE` and `PENDING` rows for the caller's rider; `REJECTED` is left out. |
| `GET` | `/shuttles/:shuttleId/live` | `liveLocationController.getShuttleLive` | Live position for an enrolled rider ([`REALTIME.md`](REALTIME.md) §8). |
| `DELETE` | `/:id` | `leaveEnrollment` | Leave, or cancel a pending request. Scoped to riders the caller owns. Runs `afterEnrollmentRemoved`. |

The household view (`GET /api/profiles/household/enrollments`) is in [`PROFILES.md`](PROFILES.md).

Manager / super-admin side:

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `GET` | `/api/manager/enrollment-requests` | `protect` + `requireManager` | `managerEnrollmentsController.getManagerEnrollmentRequests` | `?status=PENDING\|ACTIVE\|REJECTED`, optional `?driverId=` (404 if not the manager's). Payload in [`ADMIN.md`](ADMIN.md). |
| `GET` | `/api/manager/enrollment-requests/count` | same | `getManagerEnrollmentRequestCount` | Nav badge. |
| `POST` | `/api/manager/enrollment-requests/:id/approve` \| `/reject` | same | `approve…` / `reject…` | Sets `decidedBy` / `decidedAt`. |
| `DELETE` | `/api/manager/enrollment-requests/:id` | same | `removeManagerEnrollment` | `ACTIVE` only (a `PENDING` row 409s). Emits `vehicle:access-revoked`. |
| `GET`/`PUT` | `/api/manager/organization/enrollment-schema` | same | `organizationEnrollmentController.getManagerEnrollmentSchema` / `updateManagerEnrollmentSchema` | The manager's own organization's form. |
| `GET`/`PUT` | `/api/super-admin/organizations/:organizationId/enrollment-schema` | `protect` + `requireSuperAdmin` | `getSuperAdminEnrollmentSchema` / `updateSuperAdminEnrollmentSchema` | Any organization. |
| `GET`, `POST …/rotate`, `POST …/revert` | `/api/manager/drivers/:driverId/enrollment-key` | `protect` + `requireManager` | `managerDriversController` | Legacy driver key. Shuttle keys: [`SHUTTLES.md`](SHUTTLES.md). |

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/enrollmentRoutes.js` | Rider routes and guards. |
| `src/controllers/enrollmentController.js` | Resolve, enrol, redeem, list, leave; failed-key counter (`MAX_FAILED_ATTEMPTS = 8` per 10 min, in memory). |
| `src/controllers/managerEnrollmentsController.js` | Approval queue, roster, removal. |
| `src/controllers/organizationEnrollmentController.js` | Read/save an organization's form; marks incomplete rider answers `needsUpdate`. |
| `src/utils/enrollmentKey.js` | `TMD` keys: HMAC lookup hash + AES-256-GCM ciphertext, rotate/revert, legacy alias to a shuttle. |
| `src/utils/shuttleEnrollmentKey.js` | `TMS` keys, same scheme. |
| `src/utils/enrollmentSchema.js` | Field catalogue per category, `normalizedEnrollmentConfig`, `validateEnrollmentResponses`, `SIGNUP_FIELDS`. |
| `src/utils/enrollmentExit.js` | `afterEnrollmentRemoved`: retire absences, revoke live access. |
| `src/utils/riderRole.js`, `src/utils/riderTag.js` | Student / Employee / Passenger derived from the service type, never stored. |
| `src/models/DriverEnrollment.js`, `DriverEnrollmentKey.js`, `ShuttleEnrollmentKey.js`, `StudentOrganizationProfile.js` | See §4. |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `DriverEnrollment` | `studentId` (the `RiderProfile`), `userId` (deprecated, legacy rows), `driverId`, `shuttleId`, `managerId`, `status` (`PENDING`/`ACTIVE`/`REJECTED`), `requiredApproval`, `organizationProfileId`, `pickupPlaceId`, `dropoffPlaceId`, `decidedBy`, `decidedAt` | unique `{studentId, shuttleId}` when `shuttleId` is set; unique `{studentId, driverId}` for driver-only rows (`shuttleId: null`); `{managerId, status, createdAt}`. |
| `DriverEnrollmentKey` | `driverId`, `shuttleId` (alias target), `lookupHash`, `ciphertext`, `iv`, `authTag`, `rotatedAt`, `previous[]` | unique `lookupHash`; secrets `select: false`. |
| `ShuttleEnrollmentKey` | `shuttleId`, secret fields, `rotatedAt`, `previous` | unique `shuttleId`, unique `lookupHash`. |
| `StudentOrganizationProfile` | one rider's answers for one organization, schema version, `needsUpdate` | — |

The plaintext key is never stored. `driverId` on a shuttle enrolment is a snapshot of the current
driver, kept in step by the shuttle assignment so boarding, roster and messaging keep working.

## 5. Request flow

```mermaid
flowchart TD
  A[user-app wizard] --> B[POST /resolve-key] --> C{TMS key? else TMD key?}
  C -->|unknown / inactive driver| X[404 same message, counter +1]
  C -->|shuttle not ready| Y[409]
  C -->|ok| D[form fields + prefill]
  D --> E[POST /riders/:riderId] --> F{approval required?}
  F -->|yes| G[(DriverEnrollment PENDING)] --> H[manager approves / rejects]
  F -->|no| I[(DriverEnrollment ACTIVE)]
```

## 6. Authorization & security rules

- Riders only act on rider profiles their identity owns (`findOwnedRider`); places must be theirs.
- One message for every bad key (unknown, inactive driver, private driver) so keys and drivers
  cannot be probed; 8 failures per 10 minutes per caller ⇒ 429 (counter is per process).
- Driver contact details are released only once an enrolment is `ACTIVE`.
- Managers see and decide only enrolments of drivers / shuttles they own (`findOwnedEnrollment`),
  never by the denormalised `managerId` alone.
- Organization answers are validated against the catalogue; unknown keys are rejected.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Socket | rider leaves / manager removes an `ACTIVE` row | `vehicle:access-revoked` to the vehicle room ([`REALTIME.md`](REALTIME.md)). |
| Notification | manager approves, rejects or removes | `ENROLLMENT_APPROVED` / `ENROLLMENT_REJECTED` / `ROUTE_ACCESS_REVOKED`, best effort ([`NOTIFICATIONS.md`](NOTIFICATIONS.md)). |
| Communications | enrolment ends | upcoming absences retired ([`COMMUNICATIONS.md`](COMMUNICATIONS.md)). |

## 8. Not visible in the API surface

- `DRIVER_ENROLLMENT_KEY_SECRET` (falls back to `JWT_SECRET`) derives both key schemes; rotating
  it voids every distributed key.
- Migrations: `scripts/backfill-enrollment-riders.js` (fills `studentId` on legacy rows),
  `scripts/drop-stale-enrollment-index.js`, `npm run migrate:shuttles` (driver keys become fixed
  aliases of their first shuttle — runbook [`../processes/SHUTTLE_ROLLOUT.md`](../processes/SHUTTLE_ROLLOUT.md)).

## 9. Known gotchas / regressions

- `/redeem` and `/students/:studentId` exist only for older app builds; new clients use
  `/resolve-key` + `/riders/:riderId`.
- Rows written by `/redeem` before rider profiles may have `userId` and no `studentId`; the
  manager payload falls back to `userId` for them.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/enrollment-schema.test.js` | field catalogue and answer validation |
| Unit | `tests/unit/backfill-enrollment-riders.test.js` | legacy backfill |
| Integration | `tests/integration/driver-enrollment.test.js` | resolve, redeem, approval, leave, key rotation |
| Integration | `tests/integration/enrollment-rider-path.test.js` | rider-profile enrolment |
| Integration | `tests/integration/enrollment-contact-phone.test.js` | contact phone rule |
| Integration | `tests/integration/manager-enrollment-roster.test.js` | roster, `driverId` filter, removal |
| Integration | `tests/integration/manager-enrollments-managed-profile.test.js` | manager payload for managed riders |
| node --test | `tests/shuttle-assignment.integration.test.js` | shuttle keys and membership across reassignment |

Rows live in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md). The `/mine` and
`/resolve-key` shapes are read by the user-app wizard and My Shuttle; update their docs with any
change.
