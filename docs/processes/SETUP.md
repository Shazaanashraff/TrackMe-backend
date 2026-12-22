# Local setup — backend and the whole Track Me system

Get the API running on a new machine, then (optionally) the three apps against it. Deploy
configuration is in [`RELEASING.md`](RELEASING.md); tests in [`../testing/README.md`](../testing/README.md).

## 1. Repos

The platform is four repos, cloned side by side:

| Repo | Stack | Purpose | Local URL |
|---|---|---|---|
| [TrackMe-backend](https://github.com/Shazaanashraff/TrackMe-backend) | Node + Express + Mongoose + Socket.IO | REST API + realtime server | http://localhost:5000 |
| [TrackMe-WebAdmin](https://github.com/Shazaanashraff/TrackMe-WebAdmin) | React 18 + Vite | Manager / super-admin portal | http://localhost:5173 |
| [TrackMe-UserApp](https://github.com/Shazaanashraff/TrackMe-UserApp) | Expo (React Native, SDK 54) | Passenger app | http://localhost:8081 (web) |
| [TrackMe-DriverApp](https://github.com/Shazaanashraff/TrackMe-DriverApp) | Expo (React Native) | Driver app | Expo Go / emulator |

```
TrackMe/
  ├─ TrackMe-backend/
  ├─ TrackMe-WebAdmin/
  ├─ TrackMe-UserApp/
  └─ TrackMe-DriverApp/
```

## 2. Prerequisites

- **Node.js 20** (`package.json` `engines` and CI use it).
- **MongoDB**: `docker run -d --name trackme-mongo -p 27017:27017 mongo:7` (or a local `mongod`,
  or an Atlas URI).
- **Google Cloud keys** for the journey planner and maps (§4). Email/password sign-in works
  without them.
- For headless web testing of the UserApp: `npx playwright install chromium`.

## 3. Backend

```bash
cd TrackMe-backend
npm install
cp .env.example .env          # fill in the values — §4
git config core.hooksPath .githooks   # once per clone: pre-push docs check
npm run dev                   # nodemon, http://localhost:5000
```

Health check: http://localhost:5000/health → `{ "status": "ok", "isReady": true, "mode": "primary", … }`
(`/ready` answers 202 `starting` until start-up finishes, then 200). On first boot, if no super-admin exists, one is
created from `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` (leave them unset to skip).

## 4. Environment variables

`.env` files are gitignored; never commit one. Get keys from the project owner through a password
manager (not email or chat), or create your own Google Cloud project. `.env.example` lists every
variable with a comment; the ones that matter most:

| Variable | Needed for | Notes |
|---|---|---|
| `MONGODB_URI`, `PORT` | everything | `.env.example`: `mongodb://localhost:27017/trackme`, `5000` |
| `JWT_SECRET` | sign-in | also the fallback secret for enrollment keys |
| `ACCESS_TOKEN_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `REMEMBER_ME_*` | session lengths | `ACCESS_TOKEN_EXPIRES_IN=7d` locally keeps the socket from dropping |
| `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | the first super-admin | created on boot if none exists |
| `CLIENT_ORIGINS` | CORS | comma list of allowed origins; `*` (the example's value) allows all, for development |
| `GOOGLE_PLACES_KEY` | places search, transit plan, route lines | server-side only; Places API (New) + Routes API |
| `GOOGLE_GEOCODING_KEY` | drag-pin reverse geocode | needs billing; falls back to `GOOGLE_PLACES_KEY`, then free OpenStreetMap |
| `GOOGLE_CLIENT_ID` | Google sign-in | |
| `MAP_MATCH_URL`, `MAP_MATCH_PROVIDER`, `MAP_MATCH_TIMEOUT_MS`, `CUSTOM_ROUTE_REQUIRED_RUNS`, `CUSTOM_ROUTE_MIN_POINTS`, `CUSTOM_ROUTE_MIN_METERS` | driver-recorded custom routes | OSRM map matching (no Google); the default public demo server is for development only |
| `QR_JWT_SECRET`, `QR_TOKEN_TTL`, `QR_SCAN_DEBOUNCE_SECONDS` | QR passes | rotating `QR_JWT_SECRET` voids every pass |
| `RESEND_API_KEY`, `RESEND_FROM`, `SMTP_*` | email codes | Resend first, SMTP fallback; with neither set, `ENABLE_DEV_OTP_ECHO=true` returns codes in responses (never in production) |
| `DRIVER_PASSWORD_KEY` | managers reading a driver's password | off when unset |
| `DRIVER_ENROLLMENT_KEY_SECRET` | enrollment keys | falls back to `JWT_SECRET` |
| `SHUTTLE_ASSIGNMENTS_ENABLED` | shuttle assignment in production | see [`SHUTTLE_ROLLOUT.md`](SHUTTLE_ROLLOUT.md) |
| `ACCOUNT_DELETION_GRACE_DAYS` | rider account deletion | default 3 |
| `SOCKET_DEBUG=1` | verbose Socket.IO logs | |

UserApp needs `EXPO_PUBLIC_GOOGLE_MAPS_KEY` (Maps JavaScript API; a browser key that ships in the
bundle — restrict it to `http://localhost:8081/*`). Without it the map shows "Map unavailable".
WebAdmin and DriverApp need no `.env` locally (WebAdmin defaults to http://localhost:5000).

## 5. Seed data

The easiest complete dataset (managers, drivers, vehicles and riders that can all sign in) is the
**sandbox** database — [`../modules/SANDBOX.md`](../modules/SANDBOX.md):

```bash
cp .env.sandbox.example .env.sandbox   # same JWT_SECRET as .env
npm run seed:sandbox                   # wipe + reseed the sandbox database
npm run dev:sandbox                    # second backend on :5001 against it
```

Route catalogue only, in your dev database:

```bash
npm run seed:wp        # 25 Western Province routes
npm run seed:routes    # the wider Sri Lankan route set
npm run snap:stops     # snap stops onto real bus stops (needs the Places key)
```

There is no dev-database seed for managers, drivers or vehicles (the old ones wrote accounts with
no `Identity`, which cannot sign in — [`../modules/AUTH.md`](../modules/AUTH.md)). Create them in
WebAdmin, or use the sandbox. To simulate drivers on duty over the socket (backend running, drivers
and vehicles from the sandbox seed): `npm run seed:start-journeys`.

## 6. Test accounts

| Role | How to get one |
|---|---|
| Super-admin | Created on first boot from `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD`. |
| Manager | WebAdmin → Managers, signed in as the super-admin. |
| Driver | WebAdmin, as a manager; drivers sign in with their driver code. |
| Passenger | Sign up in the UserApp (`ENABLE_DEV_OTP_ECHO=true` locally if no mail service is set). |

## 7. Run the whole system (4 terminals)

```bash
docker start trackme-mongo                                    # 0. MongoDB
cd TrackMe-backend && npm run dev                             # 1. API, :5000
cd TrackMe-backend && npm run seed:wp                         # 2. once — §5
cd TrackMe-WebAdmin && npm install && npm run dev             # 3. :5173
cd TrackMe-UserApp && npm install && npx expo start --web --port 8081   # 4. :8081 (--clear after .env changes)
```

In the UserApp: hard-refresh, onboarding → Sign In → pick a route → Track Live.

## 8. Notes

- After restarting the backend, sign in again in the browser (stale stored tokens).
- Run `git pull` before starting work — several people push to these repos.
- Tests: `npm test` (smoke) and `npm run test:integration` (needs `MONGODB_TEST_URI`) — see
  [`../testing/README.md`](../testing/README.md).
