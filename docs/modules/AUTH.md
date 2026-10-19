# AUTH — TrackMe Backend

Registration, email verification, login (password + Google), JWT access/refresh, password reset,
profile/avatar, and the **Identity + role-profile model** with role-based guards.

**Status:** `SHIPPED`

**Consumed by:** all three clients — `user-app` ([`docs/AUTH.md`](../../../user-app/docs/AUTH.md)),
`driver-app`, `web-admin`.

---

## 1. Purpose

Own identity for every actor in the system. **One person's login is an `Identity`** — email,
password, verification/reset state — separate from the **role profile(s)** that person holds.
`User`, `Driver`, `Manager`, `SuperAdmin` are profile collections, each pointing at an `Identity`
via `identityId`; a rider who also drives holds two profiles under one `Identity` and signs into
both apps with the same password. The one exception: **`Driver` may have no `Identity` at all** —
a driver's permanent `driverCode` + password can be its sole, live credential. See
[`PROFILES.md`](PROFILES.md) for the further exception this made room for: **`User` is the one
profile type a single `Identity` may hold *several* of** — an account holder plus the riders
they manage.

## 2. API surface

All under `/api/auth` (`src/routes/authRoutes.js`). Every public endpoint runs a validator from
`middleware/validators.js` followed by `handleValidationErrors`.

| Method | Path | Auth | Controller fn | Notes |
|---|---|---|---|---|
| `POST` | `/register` | public | `register` | `validateRegister`. **Atomic: writes only a `PendingRegistration` and emails an OTP.** No `Identity`, `User` or `RiderProfile` exists until `/verify-email` succeeds (§8). Returns `201 { requiresVerification, email, resendAvailableInSeconds }`, with no `user` and no tokens. Registering again while pending replaces the pending details and sends a fresh code (inside the resend cooldown it is a no-op). Optionally takes `category` (`SCHOOL`/`UNIVERSITY`/`OFFICE`) and `details` (what that category asks for, e.g. `{ grade }`), validated by `validateSignupDetails` and seeded onto that rider — see [`PROFILES.md`](PROFILES.md) §8. Both optional, so a client released before they existed still registers; Google sign-in never carries them and the app collects them on first launch. Duplicate email ⇒ 409 `code: 'EMAIL_IN_USE'`; if the match is the caller's own `User` profile and the submitted password is correct, adds `canSignIn: true`. |
| `POST` | `/verify-email` | public | `verifyEmail` | 6-digit OTP. For a pending sign-up this **creates** the `Identity` (verified) + `User` + `RiderProfile` and signs the person in (`200` + tokens + `user`). Errors: `404 REGISTRATION_NOT_FOUND` (expired or never registered), `400 OTP_EXPIRED` / `OTP_UNAVAILABLE`, `400 ALREADY_VERIFIED`, `429` after 5 wrong codes, `409 EMAIL_IN_USE`. Also verifies a legacy unverified `Identity`. |
| `POST` | `/resend-verification-otp` | public | `resendVerificationOtp` | **No validator** — see §9. Issues a new code for a pending sign-up (or a legacy unverified `Identity`). Cooldown `AUTH_RESEND_COOLDOWN_MS` (default 60 s): inside it `429 { code: 'RESEND_COOLDOWN', retryAfterSeconds }` + `Retry-After`. Success is `200 { resendAvailableInSeconds }` (plus `developmentOtp` only under the dev echo flag). Verified email ⇒ `200 { alreadyVerified: true }`. Unknown email ⇒ the same generic `200` as a real pending one (no probing). Still behind the per-email 3 / 10 min limiter. |
| `POST` | `/login` | public | `login` | Accepts `identifier`/`email` + `password` (+ optional `audience`). Unverified ⇒ 403 `requiresVerification` (+ `email`, `resendAvailableInSeconds`), not a generic failure. This includes a **pending sign-up that has no account yet** when the correct password is sent (a wrong password stays a plain 401, so nothing is revealed to a stranger). A driver code as `identifier` bypasses `Identity` entirely — see §4. |
| `POST` | `/google` | public | `googleSignIn` | `validateGoogleSignIn`. |
| `POST` | `/refresh-token` | public | `refreshAccessToken` | Rotates the pair. |
| `POST` | `/forgot-password/request-otp` | public | `requestPasswordResetOtp` | |
| `POST` | `/forgot-password/verify-otp` | public | `verifyPasswordResetOtp` | Returns a short-lived reset token. |
| `POST` | `/forgot-password/reset` | public | `resetPasswordWithToken` | |
| `POST` | `/logout` | `protect` | `logout` | |
| `GET` | `/me` | `protect` | `getMe` | Re-reads the caller's own profile — see `user-app`'s `AUTH.md`. |
| `PUT` | `/profile` | `protect` | `updateProfile` | name, phoneNumber. `phoneNumber` is silently ignored for a `MANAGED` rider profile — see [`PROFILES.md`](PROFILES.md). |
| `PUT` | `/avatar` | `protect` | `updateAvatar` | base64 data URL; size re-checked in controller. |

## 3. Key files (one job each)

| File | Responsibility |
|---|---|
| `src/routes/authRoutes.js` | Route table + validator/guard wiring. |
| `src/controllers/authController.js` | All auth flows above. |
| `src/middleware/auth.js` | `protect`, `optionalAuth`, `requireRoles(...)`, the derived `requireDriver` / `requireUser` / `requireManagerOrAbove` / `requireManager` / `requireSuperAdmin`, and (for [`PROFILES.md`](PROFILES.md)) `requireOwnProfile` / `requirePrimaryProfile`. |
| `src/middleware/validators.js` | Per-endpoint request validation. |
| `src/middleware/errorHandler.js` | `handleValidationErrors` + central error → HTTP mapping. |
| `src/utils/accountRegistry.js` | `ACCOUNTS` (role → model), `modelForRole`, `loginFilterForRole`, `findAccountById`, `findAccountByDriverCode`, `isEmailRegistered` (a cross-collection email scan — used where a driver-code account, which has no `Identity`, must also be checked). |
| `src/utils/identityRegistry.js` | The `Identity`-centric operations: `findIdentityByEmail`, `findProfilesForIdentity`, `findHouseholdProfiles`, `resolveProfileForAudience`, `attachProfile`, `createIdentityWithProfile`, `isEmailRegistered` (single-`Identity` lookup — the one to reach for once you already know you're identity-linked). |
| `src/utils/tokens.js` | `issueTokensForUser`, `hashToken`, token-expiry config — shared by login, refresh, and `PROFILES.md`'s profile-switch endpoint. |
| `src/utils/accountPayload.js` | `userPayload` (the client-facing account shape) + `hydrateIdentity` — shared by every response that hands back an account. |
| `src/utils/ensureSuperAdminAccount.js` | Bootstraps the super-admin on startup. |
| `src/models/PendingRegistration.js` | A sign-up awaiting its email code: email, name, bcrypt-hashed password, category/details seed, OTP state, `lastSentAt`, TTL `expiresAt`. See §8. |
| `src/utils/pendingRegistration.js` | `upsertPendingRegistration`, `rotatePendingOtp`, `promotePendingRegistration` (pending → Identity + User + Rider, with rollback), `cooldownRemainingSeconds`, and the legacy cleanup (`purgeUnverifiedRider`, `purgeStaleUnverifiedRiders`). |
| `src/models/Identity.js` | The login: email, password, verification/reset state. |
| `src/models/{User,Driver,Manager,SuperAdmin}.js` | The four profile collections. |
| `src/models/shared/accountFields.js` | The field set + indexes shared by all four profile collections, including the `multiplePerIdentity` option `User` alone uses — see [`PROFILES.md`](PROFILES.md). |

## 4. Data model

| Model | Key fields | Indexes / invariants |
|---|---|---|
| `Identity` | `email` (unique, global), `password` (bcrypt, `select:false`), `googleId`, `isEmailVerified`, `isProvisional`, `emailVerification.*`, `passwordReset.*` | `email` unique across the whole collection — this is where cross-role email uniqueness actually lives. |
| `User` / `Driver` / `Manager` / `SuperAdmin` | `identityId` (ref `Identity`), `name`, `email` (mirrored from `Identity.email`), `avatarUrl`, `isActive` | `email` unique **per collection**, so one `Identity` can hold a `User` and a `Driver` profile with the same mirrored email without colliding. `identityId` unique per collection too — **except `User`**, which allows several profiles per identity; see [`PROFILES.md`](PROFILES.md) for the exact index shape. |
| `Driver` | `driverCode` (permanent, sparse-unique) | May have **no** `identityId` — a driver-code driver's `password` field is its live credential, not a dormant mirror. |

`Identity.email` is the single source of email uniqueness; a profile's own `email` field is a
denormalised, never-user-editable mirror (`updateProfile` only ever touches `name`/`phoneNumber`).

Roles used by `requireRoles`: `'admin'` (manager), `'super-admin'`, `'driver'`, `'user'`.
Note `requireManager = requireRoles('admin')` — the manager role string is **`admin`**.

## 5. Request flow

```mermaid
flowchart TD
  A[Request] --> B[validator + handleValidationErrors]
  B --> C[controller]
  C --> D["identityRegistry: findIdentityByEmail / resolveProfileForAudience"]
  D --> E[(Identity)] --> F[(User | Driver | Manager | SuperAdmin)]
  G[Driver-code login] -.bypasses Identity.-> F
  H[Protected request] --> I["protect: verify JWT"]
  I --> J["accountRegistry.findAccountById(id, role)"] --> K[req.user hydrated]
  K --> L["requireRoles(...) guard"] --> M[controller]
  N[401 from client] --> O["POST /refresh-token"] --> P[new access+refresh pair]
```

## 6. Authorization & security rules

- `protect` verifies the JWT then **re-loads the profile document** via `accountRegistry` — a
  token alone is never trusted as the identity record.
- `optionalAuth` hydrates `req.user` when a token is present but does not reject anonymous callers.
- `requireRoles(...roles)` is the single role gate; the named exports are thin wrappers. Manager
  endpoints must **additionally** scope to owned resources (see
  [`PRIVATE_ROUTES.md`](PRIVATE_ROUTES.md) §6) — a role check alone is not authorization.
- `protect` also sets `req.identityId` (the profile's own `identityId`, or `null`) — what
  [`PROFILES.md`](PROFILES.md)'s `requireOwnProfile` guards against a household-hijack with.
- Login on an unverified account returns **403 `requiresVerification`**, deliberately distinct from
  bad credentials, so clients can route to the OTP screen.
- The JSON body limit is **3 MB** app-wide (`server.js`), which is what makes base64 avatars viable.
- **HTTP rate limits** (`middleware/rateLimiters.js`, mounted in `server.js`). `apiLimiter` on
  `/api/*`: 600 per 15 minutes, counted per account for a request with a verified access token
  (`account:<role>:<id>`), otherwise per client address. `authLimiter` on `/api/auth/*`: 100 per 15
  minutes per client address only. The client address is `CF-Connecting-IP`, falling back to
  `req.ip` (local, tests). Since 2026-10-19: before that both keyed on `req.ip`, which on Render is
  a Cloudflare/Render proxy address even with `trust proxy` 1. One phone was counted in several
  rotating buckets, every rider on the same Cloudflare edge (Colombo) shared them, and two phones
  on one Wi-Fi shared one allowance. Cloudflare writes `CF-Connecting-IP` on every request to a
  Render web service and refuses a caller's own copy (403, error 1000), so it cannot be forged
  through the edge. A forged or refresh token never picks the account bucket: it is verified, and
  counts against the address. The per-identity limiters (`emailRateLimiter.js`) are unchanged.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Email | register / resend / forgot-password | OTP delivery. |
| Account bootstrap | server start | `ensureSuperAdminAccount` creates the super-admin if absent. |

## 8. Not visible in the API surface

- **One `Identity`, several profiles.** A person may hold a `User` and a `Driver` profile under
  the same `Identity` and sign into both apps with one password — see
  `utils/identityRegistry.js`'s `attachProfile`/`createIdentityWithProfile`. A `super-admin`
  `Identity` may never hold any other role (`assertShareable`).
- **Driver-code sign-in bypasses `Identity` entirely.** A driver may have no email at all; the
  `driverCode` + password live directly on the `Driver` document. `accountRegistry.isEmailRegistered`
  (a cross-collection scan) exists specifically because a driver-code driver has no `Identity` for
  the identity-scoped `isEmailRegistered` to find.
- **A driver's password is stored twice, on purpose, and one copy is reversible.** Alongside the
  bcrypt hash, `Driver.passwordRecoverable` holds an AES-256-GCM ciphertext so the owning manager
  can read the password back (`GET /api/manager/drivers/:driverId/password`) and relay it to a
  driver who has no email. **This is the only recoverable credential in the system** and it is a
  deliberate exception, not a pattern to copy — it is the opposite of the 2026-07-08 decision that
  stopped super-admins seeing manager passwords. Limits that keep it contained:
  - **Authentication never reads it.** `comparePassword` still uses the bcrypt hash, so a corrupt,
    absent, or tampered ciphertext can never let anyone in.
  - **Off unless `DRIVER_PASSWORD_KEY` is set.** No key ⇒ nothing is written and the endpoint
    returns `503 PASSWORD_RECOVERY_DISABLED`. Leave it unset in production to disable entirely.
  - The key lives only in the environment, so a database leak alone does not decrypt it. A leak of
    **both** is a plaintext credential dump.
  - `select: false` on the field, so it cannot ride along on an ordinary driver query; the one
    endpoint allowed to read it opts in explicitly.
  - Every successful read writes a `DRIVER_PASSWORD_VIEWED` `ManagerAuditLog` entry (which never
    contains the password itself). See `utils/recoverablePassword.js`.
- **Avatars are base64 in Mongo, not object storage** — a deliberate, documented trade-off; the
  3 MB body limit is the practical ceiling. See the user-app `AUTH.md`.
- **Password policy** (8–64, upper/lower/digit/special) lives in `validators.js`, so a client can
  never relax it.
- OTPs carry expiry; the password-reset token is separate from and shorter-lived than an access
  token.
- **A password reset revokes every profile's session**, not just the one being reset from —
  `authController.revokeAllSessions(identityId)` clears `refreshToken` on every profile sharing
  that `Identity`, `MANAGED` rider profiles included.

- **Sign-up is atomic (pending registration).** `POST /register` stores a `PendingRegistration`
  (not an `Identity`/`User`/`RiderProfile`); `POST /verify-email` promotes it. Consequences:
  - **No half-created accounts.** Abandoning sign-up leaves only the pending row, which a Mongo TTL
    index deletes at `expiresAt` (24 h after the last code was sent, `PENDING_REGISTRATION_TTL_MS`).
    No identity-registry row, rider row or avatar data is written before verification, so there is
    nothing else to clean, and the email is not squatted (nothing in `Identity` holds it).
  - **Promotion carries the bcrypt hash across** (`createIdentityWithProfile({ passwordAlreadyHashed })`
    sets `$locals.passwordAlreadyHashed`, which `passwordAuth.js` honours), never re-hashing it. If
    creating the user or rider fails, everything created is deleted and the pending row stays, so the
    person retries with the same code. `createIdentityWithProfile` now also deletes its own `Identity`
    if the profile insert fails (this helps Google sign-up and the admin paths too).
  - **Google sign-in** for an address with a pending row deletes the pending row.
  - **Re-register** while pending: the newest submission wins (nobody has proved ownership yet)
    *after* the resend cooldown; inside the cooldown it changes nothing, so a replay cannot swap the
    password under a code already in flight. Accepted residual risk: someone who knows a victim's
    address could re-register it after the cooldown with their own password; they still cannot verify
    without the code emailed to the address owner, who would ignore a code they did not ask for.
  - **Existing unverified accounts** (created before this change) keep working (login → 403
    `requiresVerification`, resend, verify) and are removed outright (profile, rider, places, login)
    when the same email registers again (`isStaleUnverifiedRider` + `purgeUnverifiedRider`:
    unverified, no Google link, exactly one rider profile, no other role). For a bulk sweep run
    `node scripts/purge-unverified-riders.js` (dry run by default, `--apply` to delete,
    `--older-than-hours=N`, default 24). Running it is optional housekeeping, not required.
  - **Config:** `AUTH_RESEND_COOLDOWN_MS` (default `60000`), `PENDING_REGISTRATION_TTL_MS`
    (default 24 h). The OTP itself still expires after 10 min.

## 9. Known gotchas / regressions

- **`/resend-verification-otp` has no validator** while every sibling endpoint does. It reads
  `email` straight from the body — validate defensively in the controller, and treat this as the
  known asymmetry when adding endpoints.
- `requireManager` maps to the role string **`'admin'`**, and `requireManagerOrAbove` accepts
  `'admin'` *or* `'super-admin'`. Easy to invert; the names do not read the way the strings do.
- New account types must be registered in `accountRegistry.js`'s `ACCOUNTS` list **and** given a
  role string that the guards expect.
- `protect` costs a DB read per request by design (fresh account state). Don't "optimise" it into
  trusting token claims.
- A `Driver` created by `managerDriversController` has **no `Identity`** — email-based driver
  login (as opposed to driver-code login) therefore cannot work for a manager-created driver
  despite the login endpoint accepting an email `identifier` for drivers. Tracked, not yet fixed
  (see `tests/integration/manager-drivers.test.js`'s three deliberately-red cases).

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Unit | `tests/unit/rate-limiters.test.js` | `apiLimiter` per account (two accounts on one address apart, one account across addresses together), per `CF-Connecting-IP` without a token, forged/refresh tokens on the address, `req.ip` fallback; `authLimiter` per address only. |
| Integration | `tests/integration/auth-ip-rate-limit.test.js` | `authLimiter` throttles `/api/auth/*` after its max and resets after the window. |
| Unit | `tests/unit/account-login-filter.test.js` | `loginFilterForRole` — the account/profile precedence multiple rider profiles depend on. |
| Unit | `tests/unit/recoverable-password.test.js` | AES-GCM round trip, the feature gate, a fresh IV per record, and refusal (not garbage, not a throw) on a wrong key, a tampered tag, an unknown version, or malformed input. |
| Integration | `tests/integration/manager-driver-password.test.js` | Viewing a driver password: the cross-manager refusal, unauthenticated refusal, the audit entry (and that it never contains the password), 404 for a pre-feature driver, 503 with the feature off, ciphertext absent from ordinary reads, and that storage is encrypted while `password` stays bcrypt. |
| Integration | `tests/integration/auth-pending-registration.test.js` | Atomic sign-up: pending-only register, TTL index, promotion (hash carried across, rider seeded, pending removed), wrong/expired/burned codes, rollback when user/rider creation fails, double verify, re-register inside/after the cooldown, unverified login → 403 (right password only), resend cooldown 429 / restart / already-verified / unknown email, legacy unverified purge-on-re-register and legacy login → resend → verify, verified account never purged, Google over a pending row. |
| Integration | `tests/integration/purge-unverified-riders.test.js` | The bulk sweep: a dry run deletes nothing; applied, it removes login + profile + rider; it spares recent, verified, Google-linked and multi-role logins. |
| Integration | `tests/integration/auth.test.js`, `identity-registry.test.js`, `account-registry.test.js` | register→verify→login, unverified 403 `requiresVerification`, refresh rotation, forgot/reset chain, profile + avatar (incl. oversize rejection), role-guard 401/403 matrix, duplicate-email register (`canSignIn`). |

Canonical matrix: [`../TEST_PLAN_INTEGRATION.md`](../TEST_PLAN_INTEGRATION.md) and
[`../project/TEST_EDGE_CASES.md`](../project/TEST_EDGE_CASES.md).

## 11. Change protocol

See [`_MODULE_TEMPLATE.md`](../guides/_MODULE_TEMPLATE.md) §11. Auth touches **all three clients** —
a token/response-shape change must update every consuming app's auth doc in the same change.
