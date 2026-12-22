# PROFILES — TrackMe Backend

Multiple rider profiles under one account — an account holder plus the riders they manage (a
parent's children, an office's staff). One `User` collection, no per-category tables; the
"Student" / "Employee" tag is derived, never stored.

**Status:** `SHIPPED`

**Consumed by:** `user-app` (the profile switcher, `docs/modules/RIDER_PROFILES.md`) and
`web-admin` (the manager's enrollment-request queue shows the owning account for a managed
profile — `docs/modules/ACCOUNTS.md`).

---

## 1. Purpose

Extend the [`AUTH.md`](AUTH.md) identity model so one `Identity` (one email, one login) may hold
**several `User` profiles**, not just one. Every other account type (`Driver`, `Manager`,
`SuperAdmin`) stays one-per-identity — this is a `User`-only exception. The account holder's own
profile is `profileKind: 'PRIMARY'`; everyone they add is `'MANAGED'` — a rider with no login,
email, or credentials of its own, reached only by switching the active session to it.

The hard constraint: **`profileKind` must decide the login deterministically.** Before this
module, `identityRegistry.findProfilesForIdentity` resolved a person's `User` profile with
`model.findOne({ identityId })` and no sort — safe when at most one existed. The moment a second
profile can share an `identityId`, that lookup becomes non-deterministic (MongoDB natural order),
which could hand a parent their child's session. `accountRegistry.loginFilterForRole('user')`
(`{ profileKind: { $ne: 'MANAGED' } }`) is what makes it deterministic again, and it shipped
*before* the schema change that made it necessary — see §9.

## 2. API surface

All under `/api/profiles` (`src/routes/profileRoutes.js`), `protect, requireUser` throughout.

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `GET` | `/` | `requireUser` | `listProfiles` | Every profile on the caller's identity + an `account` block (email, primary's phone/name). |
| `GET` | `/:id/avatar` | `requireOwnProfile` | `getProfileAvatar` | Off the list response — see §8. |
| `POST` | `/` | `requirePrimaryProfile` | `createProfile` | `{name, relation?, phoneNumber?, avatarUrl?}`. Only the account holder adds a profile. |
| `PATCH` | `/:id` | `requireOwnProfile` | `updateProfileById` | `{name?, relation?, avatarUrl?}` — **not** `phoneNumber`, see §6. |
| `DELETE` | `/:id` | `requirePrimaryProfile` + `requireOwnProfile` | `removeProfile` | Soft delete. 409 `CANNOT_DELETE_PRIMARY` on the account holder's own profile. |
| `POST` | `/:id/switch` | `requireOwnProfile` | `switchProfile` | Issues a fresh token pair for the target profile. 403 if it's deactivated. |
| `GET` | `/household/enrollments` | `requireUser` | `enrollmentController.getHouseholdEnrollments` | Every profile's own `DriverEnrollment` rows, each carrying a derived `riderTag`. |

The rider records the passenger app actually edits are a different collection, under
`/api/riders` (`src/routes/riderRoutes.js`, `controllers/studentController.js`, `protect,
requireUser`), with `/api/students` kept as a byte-identical legacy alias.

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/api/riders` | `listRiders` | Creates the account holder's own rider row on first call (`utils/riders.js` `ensureLegacyRider`) if registration did not. Each row carries `category`, `details`, `isSelf`, and `hasAvatar` + `avatarVersion` — **never the picture itself**. |
| `GET` | `/api/riders/:riderId/avatar` | `getRiderAvatar` | One rider's picture as a data URL, plus its version. Its own request on purpose — see §8. |
| `POST` | `/api/riders` | `createRider` | `fullName`, `contactPhone`, optional `category` + `details`, default places. |
| `PATCH` | `/api/riders/:riderId` | `updateRider` | Same fields, plus `avatarUrl` (a data URL, or `''` to clear). **On the `isSelf` row it also writes `name` / `phoneNumber` to the `User` account** — see §8. |
| `DELETE` | `/api/riders/:riderId` | `archiveRider` | Soft delete. Any rider may go, the `isSelf` row included. 409 while an ACTIVE or PENDING enrolment exists; 409 `LAST_RIDER` when it is the only active rider on the account, so an account always keeps at least one. |

Saved pickup / drop-off places for a household live under `/api/household/places`
(`src/routes/householdPlaceRoutes.js`, `controllers/householdPlaceController.js`, `protect,
requireUser`), scoped to the caller's account (`accountId`):

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/api/household/places` | `listPlaces` | Active places, by label. |
| `POST` | `/api/household/places` | `createPlace` | `{label, address, placeId?, coordinates: {lat, lng}}`; 400 without a label, address or valid coordinates. |
| `PATCH` | `/api/household/places/:placeId` | `updatePlace` | Same body; 404 for another account's place. |
| `DELETE` | `/api/household/places/:placeId` | `archivePlace` | Soft delete (`isActive: false`). |

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/profileRoutes.js` | Route table + guard wiring. |
| `src/controllers/profileController.js` | list/create/update/delete/switch. |
| `src/controllers/enrollmentController.js` | `getHouseholdEnrollments` + the shared `loadEnrollmentsByProfile` batch loader (also used by `getMyEnrollments`). |
| `src/models/User.js` | `profileKind`, `relation`, `deletedAt`, and the PRIMARY-scoped unique index — see §4. |
| `src/models/shared/accountFields.js` | The `multiplePerIdentity` option `User` alone passes. |
| `src/middleware/auth.js` | `req.identityId` (set by `protect`/`optionalAuth`), `requireOwnProfile`, `requirePrimaryProfile`. |
| `src/utils/identityRegistry.js` | `findHouseholdProfiles` — every profile on an identity, PRIMARY first. |
| `src/utils/accountRegistry.js` | `loginFilterForRole` — the fix described in §1. |
| `src/utils/riderTag.js` | `riderTagForServiceType` — `SCHOOL`/`UNIVERSITY` → `STUDENT`, `OFFICE` → `EMPLOYEE`, else `PASSENGER`. |
| `src/utils/pushHelper.js` | `resolvePushTokensForRider` — unions push tokens across a household so a boarding push for a MANAGED profile reaches the account holder's device. |
| `src/utils/avatar.js` | Shared base64 data-URL validation (regex + byte-length), reused by the MANAGED-profile 512 KB cap here and the PRIMARY 2 MB cap in `authController`. |
| `src/utils/tokens.js`, `src/utils/accountPayload.js` | `issueTokensForUser` / `userPayload` — shared with `authController` so `switchProfile`'s response is byte-for-byte the same shape login already returns. |
| `src/controllers/studentController.js`, `src/routes/riderRoutes.js`, `src/routes/studentRoutes.js` | `/api/riders` (and the `/api/students` alias). |
| `src/controllers/householdPlaceController.js`, `src/models/HouseholdPlace.js` | Saved household places (`{accountId, isActive, label}` index). |
| `scripts/migrate-rider-profiles.js` | Backfills `profileKind` on pre-existing `User` documents and rebuilds the indexes — see §8. |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `User` | `profileKind: 'PRIMARY' \| 'MANAGED'` (default `'PRIMARY'`), `relation` (free text, e.g. "Daughter", "Staff" — no enum, not school-specific), `deletedAt` | `identityId_1_primary_unique`: unique, `partialFilterExpression: { identityId: {$type:'objectId'}, profileKind:'PRIMARY' }` — at most one account holder per identity. A second plain `identityId_1` index (non-unique) backs the household lookups. `email`: sparse-unique — a PRIMARY carries the mirrored `Identity.email`; a MANAGED carries none. |

Two invariants enforced by a `pre('validate')` hook on `User` (not a path validator — a path
validator only runs when the field already has a value, so it would never catch a PRIMARY created
with *no* email at all):
- A `PRIMARY` profile **must** carry an email.
- A `MANAGED` profile **must not**.

**The sparse-index null trap.** `sparse: true` skips *missing* fields but still indexes an
explicit `null` — two MANAGED profiles both written with `email: null` would collide. Every write
here uses `$unset`, never `$set: { email: null }`; the Mongoose setter on `email` (accountFields.js)
turns `''` into `undefined` for the same reason.

## 5. Request flow

```mermaid
flowchart TD
  A[protect] --> B["req.identityId = account.doc.identityId || null"]
  B --> C[requireOwnProfile: User.findById target, same identityId?]
  C -->|no match, either side null| D[404]
  C -->|match| E[req.targetProfile]
  E --> F[controller]
  F --> G["switchProfile: issueTokensForUser(target, 'user')"]
```

## 6. Authorization & security rules

- `requireOwnProfile` compares `String(target.identityId) !== String(req.identityId)` **after**
  an explicit `Boolean(req.identityId)` check — never a bare equality. `String(undefined) ===
  String(undefined)` is `'undefined' === 'undefined'`, true, which would let two pre-migration
  accounts (neither with an `identityId`) read each other's profiles. Locked directly by
  `tests/integration/require-own-profile.test.js`'s "never matches on two missing identityIds"
  case — the same discipline is repeated at every other place this module touches an authz
  decision by identity (attendance, the shared-email guard).
- 404, not 403, for "not yours" — matches `enrollmentController.leaveEnrollment`'s existing
  convention; a profile id is opaque to the caller either way.
- `requirePrimaryProfile` gates `POST /` and `DELETE /:id` — only the account holder reshapes the
  household. `PATCH /:id` does **not** require it: a MANAGED profile editing itself once switched
  in, or the PRIMARY editing any member from its own session, are both legitimate.
- `PATCH /:id` deliberately excludes `phoneNumber`. That field is set once at creation
  (`POST /`) and from then on only `PUT /api/auth/profile` changes it — and only for whichever
  profile is currently *active*, and `authController.updateProfile` ignores the field outright
  when `req.user.profileKind === 'MANAGED'`. One field, one route, so there's no way for two
  differently-validated write paths to disagree about what a MANAGED profile's phone is allowed
  to be.
- `attendanceController.getStudentAttendance` grants access to `isSelf`, a manager who manages
  the rider's fleet, **or** anyone sharing the target's `identityId` — the same
  `Boolean(req.identityId) &&` discipline as `requireOwnProfile`.
- `notificationController`'s reads are household-scoped by default (`resolveScopedUserIds`),
  narrowable via `?profileId=` — which is checked against the household, never trusted from the
  client outright.
- `socket/socketHandler.js` auto-joins `student:<id>` for **every** profile in a `role: 'user'`
  connection's household, not just the token's own profile, so an attendance event for a
  switched-out MANAGED profile still reaches the connection.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Push | boarding scan (`boardingController`) | `pushHelper.resolvePushTokensForRider` unions tokens across the scanned rider's whole household — a MANAGED profile has no device of its own. |
| Notification | `POST /device-token` | Always writes to the identity's **PRIMARY** profile, never whichever profile is currently active — see §6. |
| Cascade | `DELETE /:id` | Soft delete (`isActive:false`, `deletedAt`, `qrTokenVersion` bumped to revoke any issued QR pass) + `DriverEnrollment.deleteMany({userId})`. **Never** touches `BoardingEvent` — attendance is a record, not a UI convenience. |

## 8. Not visible in the API surface

- **Avatars are capped tighter for MANAGED profiles: 512 KB, not the PRIMARY's 2 MB.**
  `GET /api/profiles` returns `hasAvatar: boolean` only — a household of six profiles inlining
  full 2 MB avatars would be a double-digit-MB response on mobile. The avatar itself is a
  separate `GET /:id/avatar` call.
- **Editing your own rider row edits the account.** The account holder's rider is created with
  `_id: account._id`, so `isSelfRider` (`utils/riders.js`) answers "is this me?" without a field
  to keep in step. `updateRider` uses it to mirror `fullName` and the contact phone onto the
  `User`, and to store that phone on the account rather than as a `guardianPhoneOverride`. This
  exists because the passenger app used to offer two forms for the same person, one writing
  `PUT /api/auth/profile` and one writing `PATCH /api/riders/:id`, which drifted apart the
  moment either was used. The app now has one editor; this keeps the two documents honest for
  any caller that still uses the other route.
- **A rider's picture is not in the rider list.** `publicRider` returns `hasAvatar` and
  `avatarVersion`; the image comes from `GET /api/riders/:riderId/avatar`, once, and the apps cache
  it against that version. Twenty riders with a 512 KB picture each would otherwise put ten
  megabytes into every list load, which is the same reasoning that keeps a MANAGED profile's avatar
  off `/api/profiles`. Writes go through `validateAvatarDataUrl` (`utils/avatar.js`) at the same
  512 KB ceiling managed profiles use, and every write bumps `avatarVersion`, including a clear —
  that bump is what invalidates a client's cached copy.
- **`hasAvatar` is answered by aggregation, not by reading the field.** `RiderProfile.avatarUrl`
  is `select: false` (audit, 2026-08-23), so a document from `find()` carries no `avatarUrl` and
  `Boolean(rider.avatarUrl)` reads false for everyone. `utils/riders.js` `riderAvatarFlags` projects
  the flag inside MongoDB (the same trick the driver roster uses, `services/communications.js`
  `avatarFlags`); `publicRiders` applies it to a list, and `publicRider` takes the flag as an
  argument, falling back to the in-memory field only on a document that was just written with it.
  `GET /api/riders/:riderId/avatar` opts back in with `findOwnedRider(..., { withAvatar: true })`.
  Between the audit and 2026-09-11 both paths were broken: every list said `hasAvatar: false` and
  the avatar endpoint answered `""`, so the passenger app showed initials for riders with pictures.
- **A household is capped at 20 profiles** (`HOUSEHOLD_LIMIT` in `profileController.js`) — a
  sanity ceiling against a scripted caller, comfortably above any real family or small office.
- **`scripts/migrate-rider-profiles.js`** is a real migration, not just a schema change: every
  pre-existing `User` document predates `profileKind` and needs `PRIMARY` backfilled before the
  new indexes can be built. Dry-run by default; `--apply` commits; `--verify` re-checks. Must be
  runnable against the sandbox database — see [`SANDBOX.md`](SANDBOX.md), which seeds two MANAGED
  profiles under the sandbox rider for exactly this reason.
- **The Student/Employee tag is computed, never stored.** `riderTagForServiceType` reads the
  *enrolled driver's* `Organization.serviceType` at read time — storing it on the profile would
  duplicate a fact that already lives on the `Organization` and go stale the moment a rider moves
  from a school shuttle to an office one.
- **The signup `category` is not that tag.** `RiderProfile.category` (`SCHOOL` / `UNIVERSITY` /
  `OFFICE`) is what the rider said about themselves while creating the account, with
  `RiderProfile.details` holding whatever that category asks for — today a school's `grade`.
  It shapes the app's copy and prefills the organization's enrolment form; it never overrides
  `riderTag`, and the two legitimately disagree for a university student who rides an office
  shuttle. Both are validated by `validateSignupDetails` (`utils/enrollmentSchema.js`), which
  keys `details` to the same field catalog the enrolment form uses — that shared vocabulary is
  the whole reason a grade given at signup can prefill a school's `grade` field.

## 9. Known gotchas / regressions

- **The login-determinism fix (`loginFilterForRole`) shipped as its own commit, before the schema
  change that made it necessary**, specifically so it could be proven a no-op against the
  single-profile-per-identity suites that existed at the time (`auth.test.js`,
  `account-registry.test.js` pass unchanged). If you're chasing a bug where the wrong profile
  seems to be signing in, check this filter first — it's `{ profileKind: { $ne: 'MANAGED' } }`,
  not `{ profileKind: 'PRIMARY' }`, deliberately, so it also matches documents written before the
  field existed (pre-migration, or pre-`--apply`).
- **Live vehicle tracking has no backend producer right now** (see `REALTIME.md`) — the household
  read this module adds (`GET /household/enrollments`) is real and returns real enrollment data,
  but there is no live position to attach to it yet. `user-app`'s map screen has the plumbing
  (`lib/profileColors.ts`) but nothing to render.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/account-login-filter.test.js` | `loginFilterForRole`. |
| Unit | `tests/unit/migrate-rider-profiles.test.js` | The migration's pure planning helpers. |
| Integration | `tests/integration/user-profile-schema.test.js` | The six schema invariants (PRIMARY uniqueness, email required/forbidden by kind, MANAGED profiles coexisting). |
| Integration | `tests/integration/migrate-rider-profiles.test.js` | A live run of the migration against a hand-built legacy index shape — dry-run vs `--apply`, index rebuild, idempotency, `--verify` catching a corrupted duplicate PRIMARY. |
| Integration | `tests/integration/require-own-profile.test.js` | `requireOwnProfile` / `requirePrimaryProfile`, including the null-equality regression directly. |
| Integration | `tests/integration/auth-managed-profile.test.js` | A hand-signed MANAGED-profile token proves `getMe`/`updateProfile`/`updateAvatar`/`refresh-token` all report the account holder's email and that `updateProfile` ignores `phoneNumber`. |
| Integration | `tests/integration/profiles.test.js` | The full `/api/profiles` CRUD + switch + household-enrollments surface, happy paths and authz failures. |
| Integration | `tests/integration/push-helper-household.test.js` | `resolvePushTokensForRider` reaching the account holder for a MANAGED scan. |
| Integration | `tests/integration/notifications-household.test.js` | Household-scoped reads, `?profileId=`, device-token landing on PRIMARY. |
| Integration | `tests/integration/attendance-household.test.js` | Cross-profile attendance access + its own null-equality regression case. |
| Integration | `tests/integration/manager-enrollments-managed-profile.test.js` | The manager queue resolves the passenger from `studentId`, names the rider (never `null`), marks an added rider as managed while the account holder's own row is not, carries the owning account's email/phone and the rider's own contact number, and surfaces that organization's answers. |
| Integration | `tests/integration/manager-shared-identity-email.test.js` | Confirms MANAGED profiles never inflate `superAdminController`'s shared-email guard. |
| WS | `tests/integration/ws/household-socket.test.js` | A PRIMARY connection auto-joins every household profile's `student:<id>` room. |

Canonical matrix: [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md).

## 11. Change protocol

See [`../processes/templates/MODULE_TEMPLATE.md`](../processes/templates/MODULE_TEMPLATE.md) §11. This module's response shapes are
consumed by `user-app` (`docs/modules/RIDER_PROFILES.md`) and `web-admin`
(`docs/modules/ACCOUNTS.md`) — a shape change here updates both in the same PR.
