# TrackMe — Backend & Full Local Setup

Express + Mongoose + Socket.IO service: REST API + real-time bus-location server
for the TrackMe bus-tracking platform (Western Province, Sri Lanka).

This README also documents how to bring up the **whole system** locally so a new
machine can run it the same way. The platform is split across four repos:

| Repo | Stack | Purpose | Default URL |
|------|-------|---------|-------------|
| **TrackMe-backend** | Node + Express + Mongoose + Socket.IO | REST API + realtime server | http://localhost:5000 |
| **TrackMe-WebAdmin** | React 18 + Vite + MUI | Manager / super-admin portal | http://localhost:5173 |
| **TrackMe-UserApp** | Expo (React Native, SDK 54) | Passenger app (track buses live) | http://localhost:8081 (web) |
| **TrackMe-DriverApp** | Expo (React Native) | Driver app (broadcast location) | Expo Go / emulator |

- https://github.com/Shazaanashraff/TrackMe-backend
- https://github.com/Shazaanashraff/TrackMe-WebAdmin
- https://github.com/Shazaanashraff/TrackMe-UserApp
- https://github.com/Shazaanashraff/TrackMe-DriverApp

Clone all four side by side:

```
TrackMe/
  ├─ TrackMe-backend/
  ├─ TrackMe-WebAdmin/
  ├─ TrackMe-UserApp/
  └─ TrackMe-DriverApp/
```

---

## 1. Prerequisites

- **Node.js** 20 (the version `package.json` `engines` and CI use)
- **MongoDB** — Docker is easiest:
  `docker run -d --name trackme-mongo -p 27017:27017 mongo:7`
  (or a local `mongod`, or a MongoDB Atlas URI)
- **Google Cloud API keys** (see §3) — required for the journey planner & maps
- For headless web testing of the UserApp: `npx playwright install chromium`

---

## 2. Backend setup

```bash
cd TrackMe-backend
npm install
cp .env.example .env      # then fill in the values — see §3
npm run dev               # nodemon, auto-reload, http://localhost:5000
```

Health check: http://localhost:5000/health → `{ "status": "ok", "isReady": true, "mode": "primary", … }`.

On first boot, if no super-admin exists, one is created from `SUPERADMIN_EMAIL` /
`SUPERADMIN_PASSWORD` in your `.env` (nothing is hardcoded — leave them unset to skip).

---

## 3. Environment & API keys

Copy `.env.example` → `.env` in **both** `TrackMe-backend` and `TrackMe-UserApp`
and fill in the values. `.env` files are gitignored and must **never** be committed.

API keys are **not** in the repo — get them one of two ways:
- **Use the team's keys** — ask the project owner to share them securely (password
  manager / Signal, not email or chat). For the browser key (UserApp) and OAuth
  client IDs, your `localhost` origin must be added to their HTTP-referrer /
  authorized-origins allow-list, or calls will be rejected.
- **Make your own** — create a Google Cloud project (with billing enabled) and
  generate the keys yourself.

Google Cloud APIs that must be enabled:
- **Backend** `GOOGLE_PLACES_KEY` (server-side, never shipped to client): Places API
  (New), Routes API, and Geocoding API (Geocoding is optional — the drag-pin reverse
  lookup falls back to free OpenStreetMap when it's absent/disabled).
- **UserApp** `EXPO_PUBLIC_GOOGLE_MAPS_KEY` (browser key, ships in the bundle — lock
  it down with HTTP-referrer restrictions): Maps JavaScript API.

Without a Maps key the UserApp map shows "Map unavailable"; email/password login
still works without the Google OAuth client IDs.

---

## 4. Seed dummy data

The easiest complete dataset (managers, drivers, vehicles, riders that can all sign in) is the
**sandbox** database — see [`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md):

```bash
cd TrackMe-backend
cp .env.sandbox.example .env.sandbox   # same JWT_SECRET as .env
npm run seed:sandbox                    # wipe + reseed the sandbox database
npm run dev:sandbox                     # second backend on :5001 against it
```

Route catalogue only, in your dev database:

```bash
npm run seed:wp               # 25 Western Province routes (2020 WP dataset)
npm run seed:routes           # the wider Sri Lankan route set
```

> There is no dev-database seed for managers, drivers or vehicles: the old ones wrote
> `Manager`/`Driver` documents directly with no `Identity`, which the identity model
> (see `docs/modules/AUTH.md`) needs for sign-in, so they were removed. Create them in
> WebAdmin, or use the sandbox seed above.

To simulate drivers on duty (logs in as seeded drivers and broadcasts GPS over the socket, the
same way the driver app does — needs the backend running and drivers/vehicles from the sandbox
seed or equivalent):

```bash
npm run seed:start-journeys
```

The DB is not in git — re-run these after resetting the database. To snap stops
onto real bus stops (needs the Places key): `npm run snap:stops`.

---

## 5. Test accounts

| Role | How to get one |
|------|----------------|
| Super-admin | Created on first boot from `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` (see `docs/modules/AUTH.md`). |
| Manager | Create from WebAdmin's Managers page (signed in as the super-admin). |
| Driver | Create from WebAdmin as a manager; drivers sign in with their driver code. |
| Passenger | Sign up in the UserApp. With no email service configured locally, set `ENABLE_DEV_OTP_ECHO=true` so the verification code comes back in the response. |

The sandbox seed (`npm run seed:sandbox`) creates sign-in-ready managers, drivers and riders — see
[`docs/modules/SANDBOX.md`](docs/modules/SANDBOX.md).

---

## 6. Run the whole system (4 terminals)

```bash
# 0. MongoDB
docker run -d --name trackme-mongo -p 27017:27017 mongo:7   # or: docker start trackme-mongo

# 1. Backend                (http://localhost:5000)
cd TrackMe-backend && npm install && npm run dev

# 2. Seed data (once, after backend is up) — see step 4
cd TrackMe-backend && npm run seed:wp

# 3. WebAdmin               (http://localhost:5173)
cd TrackMe-WebAdmin && npm install && npm run dev

# 4. UserApp (web)          (http://localhost:8081)
cd TrackMe-UserApp && npm install && npx expo start --web --port 8081
```

In the UserApp: hard-refresh (Ctrl+Shift+R), onboarding → Sign In → log in as the
passenger → pick a route → Track Live. WebAdmin needs no `.env` (defaults to
http://localhost:5000).

---

## 7. Tests

```bash
cd TrackMe-backend
npm test                   # node --test smoke tests
npm run test:integration   # jest + supertest against a dedicated trackme_test DB
```

Integration tests use a separate `trackme_test` database (override with
`MONGODB_TEST_URI`) and wipe it between tests, so never point it at a shared database. No
local Mongo? `node scripts/start-mem-mongo.js` starts a throwaway in-memory one — see
[`docs/guides/ADDING_A_TEST.md`](docs/guides/ADDING_A_TEST.md).

---

## 8. Notes

- After restarting, log in fresh in the browser (stale localStorage tokens).
  `ACCESS_TOKEN_EXPIRES_IN=7d` locally keeps the live socket from dropping.
- `SOCKET_DEBUG=1` on the backend enables verbose Socket.IO logs.
- Run `git pull` before starting work — multiple people push to these repos.
