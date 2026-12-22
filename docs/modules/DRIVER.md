# DRIVER — TrackMe Backend

Driver accounts as the backend stores them, driver codes, and the signed-in driver's own
enrollment key. Everything else a driver does has its own module doc (see §2).

**Status:** `SHIPPED`

**Consumed by:** `driver-app` (Profile enrollment-key card —
[`PROFILE.md`](https://github.com/Shazaanashraff/TrackMe-DriverApp/blob/main/docs/modules/PROFILE.md),
sign-in — [`AUTH.md`](https://github.com/Shazaanashraff/TrackMe-DriverApp/blob/main/docs/modules/AUTH.md)),
`web-admin` (Drivers directory —
[`ACCOUNTS.md`](https://github.com/Shazaanashraff/TrackMe-WebAdmin/blob/main/docs/modules/ACCOUNTS.md)).

---

## 1. Purpose

A `Driver` is a role profile owned by one manager. Managers create and manage drivers
([`ADMIN.md`](ADMIN.md)); a driver signs in with a generated **driver code** (`DRV-XXXX-XXXX`) or an
email ([`AUTH.md`](AUTH.md)). The one hard rule here: a driver only ever reads **their own**
enrollment key — the driver id comes from the token, never the request.

## 2. API surface

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `GET` | `/api/driver/enrollment-key` | `protect` + `requireDriver` | `driverAccountController.getMyEnrollmentKey` | If the driver is the current driver of an `ACTIVE` shuttle: the shuttle's `TMS` key, `isPrivate` (= `enrollmentMode === 'APPROVAL'`) and `shuttleId`; 409 when that shuttle has no ready vehicle. Otherwise the legacy per-driver `TMD` key and `Driver.isPrivate`, 409 when the driver has no active vehicle. 404 if the driver is gone. |

Other `/api/driver/*` endpoints belong to other modules:

| Path | Doc |
|---|---|
| `/api/driver/boarding/*` (scan, roster) | [`QR_ATTENDANCE.md`](QR_ATTENDANCE.md) |
| `/api/driver/custom-routes/*` | [`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md) |
| `/api/driver/riders*`, `/api/driver/absences`, `/api/driver/announcements*` | [`COMMUNICATIONS.md`](COMMUNICATIONS.md) |
| `GET /api/vehicle/my-vehicle` | [`BUSES.md`](BUSES.md) |
| `/api/manager/drivers/*` (create, edit, password, key rotate/revert, delete) | [`ADMIN.md`](ADMIN.md) |
| Live GPS (`driver:*` socket events) | [`REALTIME.md`](REALTIME.md) |

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/driverAccountRoutes.js` | `/api/driver/enrollment-key`, mounted last under `/api/driver`. |
| `src/controllers/driverAccountController.js` | `getMyEnrollmentKey`. |
| `src/models/Driver.js` | Driver profile schema. |
| `src/utils/driverCode.js` | Generate, normalise and recognise driver codes. |
| `src/utils/enrollmentKey.js` | Legacy per-driver `TMD` keys ([`ENROLLMENTS.md`](ENROLLMENTS.md)). |
| `src/utils/shuttleEnrollmentKey.js` | Shuttle `TMS` keys ([`SHUTTLES.md`](SHUTTLES.md)). |
| `src/utils/recoverablePassword.js` | Encrypted copy of a driver's password for the owning manager. |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Driver` | shared account fields (`models/shared/accountFields.js`, email optional), `identityId`, `driverCode`, `organization`, `phoneNumber`, `nicNumber`, `licenseCardNumber`, `managerId`, `retiredAt`, `isPrivate`, `passwordRecoverable` (`select: false`), `pushTokens` | unique sparse `driverCode`; `isPrivate` indexed. |

- `Driver.organization` is a **copy** of the organization of the vehicle the driver drives, or
  null. Only `refreshDriverOrganizations` (`src/utils/vehicleOrganization.js`) writes it.
- `isPrivate` decides whether redeeming the legacy driver key needs manager approval. For a
  driver on a shuttle the shuttle's `enrollmentMode` decides instead.

## 5. Request flow

```mermaid
flowchart TD
  A[driver-app] --> B[protect + requireDriver] --> C{current driver of an ACTIVE shuttle?}
  C -->|yes| D{vehicle ready?} -->|yes| E[TMS key + shuttleId]
  D -->|no| X[409]
  C -->|no| F{active vehicle?} -->|yes| G[TMD key]
  F -->|no| Y[409]
```

## 6. Authorization & security rules

- Only role `driver` passes `requireDriver`; the key returned is always the caller's.
- `passwordRecoverable` never leaves the database except through the manager password read in
  [`ADMIN.md`](ADMIN.md); sign-in only checks the bcrypt hash.

## 7. Side effects

None. The endpoint may create a legacy driver key on first read (`ensureDriverEnrollmentKey`).

## 8. Not visible in the API surface

- `scripts/migrate-driver-codes.js` backfilled driver codes.
- Removed: earnings and payouts (2026-08-07); trip history on 2026-12-22 (`/api/driver/trips*`,
  `driverTripController`, the `DriverTrip` model) because nothing wrote a trip when a journey
  ended. Old rows may remain in the `driverearnings` collection; nothing reads them.
- `DRIVER_PASSWORD_KEY` encrypts `passwordRecoverable`; rotating it makes stored copies unreadable
  (sign-in unaffected). See [`../processes/RELEASING.md`](../processes/RELEASING.md).

## 9. Known gotchas / regressions

- `driverAccountRoutes` is mounted **after** the communications `/api/driver` router in
  `server.js`; keep its paths distinct from the communications paths.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/driver-code.test.js` | driver-code shape and normalisation |
| Unit | `tests/unit/recoverable-password.test.js` | password encryption round trip |
| Integration | `tests/integration/driver-enrollment-key-self.test.js` | own key only, 409 without a vehicle |
| Integration | `tests/integration/manager-drivers.test.js` | driver-code sign-in, manager driver CRUD |
| Integration | `tests/integration/manager-driver-password.test.js` | manager password read / reset |

Rows live in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).

## 11. Change protocol

Follow [`../processes/ADDING_A_FEATURE.md`](../processes/ADDING_A_FEATURE.md); the key response is
read by driver-app's Profile card.
