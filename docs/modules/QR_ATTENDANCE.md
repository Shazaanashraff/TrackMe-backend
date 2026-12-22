# QR ATTENDANCE — TrackMe Backend

Account-scoped QR passes, driver scanning, BOARD/ALIGHT attendance events, and the driver-facing
on-board roster. The QR pass is **account-scoped** (one pass per rider, valid on every route);
the manager's per-route `qrEnabled` flag is the only gate on whether a driver's scan is accepted.

**Status:** shipped. This doc is the contract for `driver-app` (scanner + on-board roster) and
`user-app` (QR display) — a change to any response shape/status code here updates their module docs
too.

## Purpose

- Riders carry a reusable QR pass (a signed JWT) tied to their own account.
- A driver scans the pass in the vehicle to record a BOARD or ALIGHT event.
- The driver app shows a live "**X / Y on board**" count and a roster of who is aboard, where
  Y = riders enrolled with that driver.

## API surface

| Method | Path | Auth | Controller |
|---|---|---|---|
| POST | `/api/qr/issue` | `protect, requireUser` | `qrController.issueQr` |
| POST | `/api/qr/rotate` | `protect, requireUser` (self) | `qrController.rotateQr` |
| POST | `/api/driver/boarding/scan` | `protect, requireDriver` | `boardingController.scanBoarding` |
| GET | `/api/driver/boarding/roster` | `protect, requireDriver` | `boardingController.getBoardingRoster` |
| GET | `/api/attendance/rider/:riderId` | `protect` (self or managing admin) | `attendanceController.getRiderAttendance` |
| GET | `/api/attendance/student/:studentId` | `protect` | `attendanceController.getStudentAttendance` — same read, alias for older app builds |
| GET | `/api/manager/attendance` | `protect, requireManager` | `managerAttendanceController.getManagerAttendance` |
| PATCH | `/api/manager/routes/:routeId/qr` | `protect, requireManager` (owner) | `managerController.updateRouteQr` |

### GET /api/driver/boarding/roster

Query: `vehicleId` (required), `tripId` (optional; defaults to `${vehicleId}#YYYY-MM-DD`).

Returns the roster of the driver's currently-assigned vehicle for the trip:

```json
{
  "success": true,
  "data": {
    "vehicleId": "VEH-1",
    "routeId": "ROUTE-1",
    "tripId": "VEH-1#2026-07-22",
    "enrolledCount": 20,
    "onBoardCount": 17,
    "roster": [
      { "studentId": "...", "studentName": "Anna", "status": "ON",  "lastEventAt": "2026-07-22T08:01:00Z" },
      { "studentId": "...", "studentName": "Cara", "status": "NOT_BOARDED", "lastEventAt": null },
      { "studentId": "...", "studentName": "Ben",  "status": "OFF", "lastEventAt": "2026-07-22T08:10:00Z" }
    ],
    "guests": [
      { "studentId": "...", "studentName": "Zed", "lastEventAt": "2026-07-22T08:05:00Z" }
    ]
  }
}
```

- **Enrollment (the `/Y`)** = `DriverEnrollment` with `status:'ACTIVE'` for the requesting driver.
  Enrollment is driver-scoped, not route-scoped: a passenger enrols with a specific driver by
  redeeming their enrollment key. A driver nobody has enrolled with returns `enrolledCount: 0`
  and an empty `roster`.
- **Rider identity** comes from the enrolment's **`studentId`** (a `RiderProfile`), which is the
  same id a `BoardingEvent` carries, so the roster and the events line up. `userId` is the
  deprecated account-level owner and is null on every enrolment the current app writes; reading
  the roster off it named every rider "Unknown" *and* keyed them by an id from the wrong
  collection, so no event ever matched and everyone read `NOT_BOARDED`. It survives only as a
  fallback for legacy rows. Guests are named from `RiderProfile` for the same reason.
- **Deleted riders (2026-10-25).** Purging an account removes its `RiderProfile` but keeps its
  `BoardingEvent`s for the operator (with `lat`/`lng` cleared, see `AUTH.md` "Account deletion").
  A guest row whose profile is gone is named `"Deleted rider"` (was `"Unknown"`). Enrolled roster
  rows are unaffected: the purge deletes the rider's enrollments, so they drop off the roster.
- **status** is derived from each rider's *latest* `BoardingEvent` in the trip: latest `BOARD` ⇒
  `ON`, latest `ALIGHT` ⇒ `OFF`, no event ⇒ `NOT_BOARDED`.
- **onBoardCount** counts only enrolled members currently `ON`.
- **guests** = riders currently on board (latest event `BOARD`) who are *not* enrolled members;
  surfaced separately so the `onBoardCount / enrolledCount` headline stays clean.
- Roster is sorted `ON → NOT_BOARDED → OFF`, then by name.
- Errors: 400 missing `vehicleId`; 404 vehicle not assigned to the caller; 403 route
  `qrEnabled:false`.

## Key files

- `src/controllers/boardingController.js` — `scanBoarding`, `getBoardingRoster`, `dayTripId`.
- `src/controllers/{qr,attendance,managerAttendance}Controller.js`.
- `src/routes/{qrRoutes,driverBoardingRoutes,attendanceRoutes}.js`.
- `src/models/BoardingEvent.js`, `src/models/DriverEnrollment.js` (enrollment source),
  `src/models/Route.js` (`qrEnabled`), `src/models/RiderProfile.js` / `src/models/User.js` (`qrTokenVersion`).
- `src/utils/qrToken.js` (sign/verify), `src/utils/pushHelper.js` (boarding push),
  `src/utils/dateRange.js` (the attendance reads' `from`/`to`: explicit offset required, malformed ⇒ 400).

## Data model (BoardingEvent)

One row per scan: `{ studentId(ref RiderProfile), vehicleId, routeId, driverId(ref Driver), type:
BOARD|ALIGHT, timestamp, lat?, lng?, tripId, source:'QR' }`. No formal "trip" entity yet — `tripId`
defaults to `${vehicleId}#YYYY-MM-DD` so BOARD/ALIGHT toggling has a stable per-vehicle-per-day
scope. Indexes support latest-event-per-student lookups (`{studentId,tripId,timestamp}`) and the
roster aggregation (match `tripId`, sort `timestamp desc`, group by `studentId` → latest type).

**Duplicate-scan dedup** (issue #59): two same-type events in a row for the same student+trip is
never legitimate — a real re-boarding is always preceded by an ALIGHT — so `scanBoarding` treats a
same-type repeat as a duplicate (`debounced: true`, no new row) regardless of elapsed time, on top
of the separate short (`QR_SCAN_DEBOUNCE_SECONDS`, default 30s) vehicle-scoped debounce for a
same-type resend within that window.

## Authorization & security rules

- Every driver endpoint re-checks vehicle ownership server-side:
  `Vehicle.findOne({ vehicleId, driverId: req.user._id, isDeleted:false })` → 404 otherwise.
- The roster exposes enrolled rider names to that driver only — scoped strictly to the caller's own
  assigned vehicle.
- `qrEnabled` gates both scan and roster (403 when false).
- `GET /api/attendance/student/:studentId` additionally grants access to anyone sharing the
  target's `identityId` — the account holder reading a managed child's attendance, or vice versa —
  on top of the existing self/managing-manager rules. Same null-equality discipline as
  [`PROFILES.md`](PROFILES.md)'s `requireOwnProfile`: a caller with no `identityId` never matches
  a target with none either.

## Side effects

- On a successful scan the controller emits `attendance:event` to `route:<routeId>` and
  `student:<studentId>` rooms and fires a best-effort boarding push (never fails the response).
- The roster endpoint is read-only (no emits/writes).

## Tests

- `tests/integration/qr-attendance.test.js` — token utils, issue/rotate, scan (gate/toggle/
  debounce/push), manager QR toggle, attendance reads, device-token.
- `tests/integration/qr-roster.test.js` — roster status derivation, counts, guests, authz.
- `tests/integration/ws/qr-attendance-socket.test.js` — `student:<id>` auto-join.
- `tests/integration/attendance-household.test.js` — cross-profile attendance access for a
  shared identity, plus the null-equality regression case (see [`PROFILES.md`](PROFILES.md)).
- `tests/integration/ws/household-socket.test.js` — the `student:<id>` auto-join extended to
  every profile in a connection's household.
- Traceability rows in [`../testing/TESTING_GUIDE.md`](../testing/TESTING_GUIDE.md) §QR Attendance and
  §Rider Profiles.

## Change protocol

Changing any response shape/status here is a cross-repo change: update `driver-app`'s
`docs/modules` (scanner + roster) and `user-app`'s QR module doc in the same PR, add/adjust the
integration test, and append `docs/CHANGES.md`.
