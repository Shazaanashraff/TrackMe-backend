# Backend E2E Plan

Backend behavior is validated through integration tests and frontend E2E flows.
This file tracks cross-service expectations that must be asserted in frontend E2E specs.

| Flow | Frontend E2E spec | Backend expectation |
|---|---|---|
| Booking flow | user-app `e2e/bookings.spec.ts` | booking create, seat validation, confirmation |
| Live tracking | user-app `e2e/live-map.spec.ts` | `vehicle:update` broadcasts reach the watcher |
| QR boarding | driver-app `.maestro/qr-scan.yaml`, `.maestro/on-board-roster.yaml` | scan records BOARD/ALIGHT, roster counts update |
| Custom routes | web-admin `e2e/custom-routes.spec.ts` | review + confirm a driver-recorded route |
| Enrollment | web-admin `e2e/enrollment-tabs.spec.ts` | approve/reject enrolment requests |
