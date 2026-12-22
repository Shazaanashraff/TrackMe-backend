# BOOKINGS — TrackMe Backend (removed)

**Status:** `REMOVED` (2026-12-22, branch `claude/project-thread-2yu7g9`). There is no seat
booking in the product: no app created a booking (the passenger app's booking screens were never
mounted and its booking client code is being deleted), the web admin showed no booking figures,
and the driver app never called it.

What went with it:

- the whole `/api/bookings` API (`POST /`, `GET /:bookingId`, `GET /user/my-bookings`,
  `GET /vehicle/:vehicleId/available-seats`, `GET /vehicle/:vehicleId/bookings`,
  `GET /admin/overview`, `PATCH /:bookingId/confirm-payment`, `PATCH /:bookingId/cancel`);
- `src/routes/bookingRoutes.js`, `src/controllers/bookingController.js`, `src/models/Booking.js`;
- the `Vehicle.bookingEnabled` flag (and the `?bookingEnabled=` filter on
  `GET /api/vehicle/route/:routeId`);
- the booking figures in `GET /api/manager/dashboard` (`bookings`, `fleet.bookingEnabledVehicles`)
  and in the super-admin reads (`bookings` on the dashboard and on each operations row,
  `bookingKpis` on a manager, `bookingMetrics` on each vehicle);
- the `BOOKING_CONFIRMATION` and `PAYMENT_SUCCESS` notification types and `data.bookingId`;
- the sandbox's 12 booking fixtures.

Rows an older build wrote may still sit in the `bookings` collection. Nothing reads them;
rider account deletion (`src/services/accountDeletion.js`) still deletes a deleted rider's rows
through the raw collection, and `npm run seed:sandbox` empties it in the sandbox. The old design is
in git history if it ever comes back.

This file is kept only because other repos link to it (web-admin's `docs/modules/DASHBOARD.md`).
