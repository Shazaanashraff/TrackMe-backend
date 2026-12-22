# TrackMe — Backend

Express + Mongoose + Socket.IO service: the REST API and real-time bus-location server for the
Track Me bus and shuttle tracking platform (Sri Lanka). It is the single API for the passenger
app ([TrackMe-UserApp](https://github.com/Shazaanashraff/TrackMe-UserApp)), the driver app
([TrackMe-DriverApp](https://github.com/Shazaanashraff/TrackMe-DriverApp)) and the manager /
super-admin portal ([TrackMe-WebAdmin](https://github.com/Shazaanashraff/TrackMe-WebAdmin)).

## Quick start

Needs Node 20 and a MongoDB (`docker run -d --name trackme-mongo -p 27017:27017 mongo:7`).

```bash
npm install
cp .env.example .env                  # fill in values — see docs/processes/SETUP.md
git config core.hooksPath .githooks   # once per clone: pre-push docs check
npm run dev                           # http://localhost:5000  (health: GET /health)
```

Seed a sign-in-ready sandbox (`npm run seed:sandbox` + `npm run dev:sandbox`) or the route
catalogue (`npm run seed:wp`). Full setup, environment variables, seeding, test accounts and
running all four repos together: **[docs/processes/SETUP.md](docs/processes/SETUP.md)**.

## Tests

```bash
npm test                   # node --test smoke suite (what CI runs)
npm run test:integration   # jest: unit + integration, needs MONGODB_TEST_URI
```

Every test location and how to run it: [docs/testing/README.md](docs/testing/README.md).

## Documentation

Start at **[docs/README.md](docs/README.md)** — the map of every doc:

- [docs/overview/ARCHITECTURE.md](docs/overview/ARCHITECTURE.md) — how the service fits together
- [docs/modules/](docs/modules/) — one doc per feature area (auth, routes, vehicles, shuttles,
  enrolments, realtime, …)
- [docs/processes/](docs/processes/) — setup, adding a feature, branching and PRs, releasing
- [docs/testing/](docs/testing/) — test guide, plans, how to add a test
- [docs/CHANGES.md](docs/CHANGES.md) — per-change session log · [CHANGELOG.md](CHANGELOG.md) — releases

Contributors and agents: read [CLAUDE.md](CLAUDE.md) first.
