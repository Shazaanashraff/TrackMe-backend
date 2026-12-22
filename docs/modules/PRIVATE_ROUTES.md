# PRIVATE ROUTES — TrackMe Backend (removed)

**Status:** `REMOVED` (2026-08-04, commit `6680eac`). The room-key / PIN, hidden routes, join
requests and per-route membership no longer exist in the backend. Every route is simply a route.

What went with it: `RouteMembership`, `RouteJoinRequest` and `RouteKeyAttempt` models,
`src/utils/roomKey.js`, `routeAccessController`, `managerPrivateRoutesController`, the rider
`/api/routes/join/verify`, `/my-private`, `/my-requests` and `/:routeId/membership` endpoints, the
manager join-request endpoints, the `ROOM_KEY_*` env vars, and `Route.visibility` / `isHidden` /
`joinApprovalRequired` / `roomKey`. Riders now reach a private driver through the driver's
**enrollment key** (see [`PROFILES.md`](PROFILES.md) and `src/controllers/enrollmentController.js`).
The full design is in git history if it ever comes back.

This file is kept only because other repos link to it (web-admin's `CLAUDE.md` points at §6).

## 6. Authorization & security rules (still true, for every manager endpoint)

- **Manager scope:** every manager endpoint scopes its queries to the caller's own resources
  (`managerId === req.user._id`, or the manager's organization); cross-manager access returns
  403/404 and is covered by integration tests. See [`ADMIN.md`](ADMIN.md).
- **Authorization is server-side.** A client hiding or showing a control changes nothing about
  access.
