# Backend Integration Test Plan

## Test Harness
- Runner: Jest + supertest
- DB: dedicated test database via MONGODB_TEST_URI (local or in-memory Mongo; never a shared one — suites wipe it)
- Websocket: socket.io-client against in-process server
- Cleanup: clear collections per suite and afterAll

## Coverage Matrix (CRUD + Auth + WS)
Each row requires: happy path, invalid input, unauthorized/wrong role, not found, empty/missing fields where applicable.

### Auth and Profile
| Endpoint | Cases |
|---|---|
| POST /api/auth/register | create user, invalid payload, duplicate email |
| POST /api/auth/verify-email | valid otp, invalid otp, expired otp |
| POST /api/auth/resend-verification-otp | resend allowed, invalid email |
| POST /api/auth/login | valid login, wrong password, unverified user |
| POST /api/auth/google | valid idToken, invalid idToken |
| POST /api/auth/refresh-token | valid refresh, expired/invalid refresh |
| POST /api/auth/forgot-password/request-otp | valid email, unknown email |
| POST /api/auth/forgot-password/verify-otp | valid otp, invalid otp |
| POST /api/auth/forgot-password/reset | valid reset, invalid token |
| POST /api/auth/logout | valid token, invalid token |
| PUT /api/auth/profile | update profile, invalid fields |
| GET /api/auth/me, PUT /api/auth/avatar | read self, avatar upload |
| POST /api/auth/change-password, /account-code, /delete-account | password change, account code, delete + cancel |

### User App Endpoints
| Endpoint | Cases |
|---|---|
| GET /api/vehicle/routes | list routes, filter serviceType |
| GET /api/vehicle/route/:routeId | list vehicles by route |
| GET /api/vehicle/:vehicleId | read vehicle by id |
| GET /api/vehicle/:vehicleId/live | live position, access rules |
| GET /api/vehicle/stops, GET /api/vehicle/routes/plan | stop list, journey matching |
| GET /api/vehicle/routes/:routeId/path, GET /api/vehicle/walk | stored line, walking path |
| GET /api/notifications | list, pagination |
| GET /api/notifications/count/unread | count |
| GET /api/notifications/:notificationId | fetch one notification |
| PUT /api/notifications/:id/read | mark read |
| PUT /api/notifications/read-all | mark all |
| DELETE /api/notifications/:id | delete |

### Rider enrolment, riders and places
| Endpoint | Cases |
|---|---|
| POST /api/enrollments/resolve-key, POST /api/enrollments/riders/:riderId | valid key, unknown key, unavailable shuttle, throttle, form validation, contact phone |
| POST /api/enrollments/redeem | legacy enrol, pending repeat, rejected re-request |
| GET /api/enrollments/mine, DELETE /api/enrollments/:id | list, leave, other account's row |
| /api/profiles/*, /api/riders/* | household CRUD, ownership, avatar reads |
| /api/household/places/* | create, update, archive, other account's place |

### Driver App Endpoints
| Endpoint | Cases |
|---|---|
| GET /api/vehicle/my-vehicle | driver's assigned vehicle |
| GET /api/driver/enrollment-key | driver's own enrollment key |

### Web Admin Endpoints
| Endpoint | Cases |
|---|---|
| GET /api/routes | read routes with filters |
| GET /api/routes/:routeId | route details |
| POST /api/routes | create route (admin) |
| PUT /api/routes/:routeId | update route |
| PATCH /api/routes/:routeId/toggle | toggle active |
| DELETE /api/routes/:routeId | delete route |
| GET /api/super-admin/dashboard | dashboard data |
| GET /api/super-admin/operations | overview |
| GET /api/super-admin/operations/:managerId | manager details |
| GET /api/super-admin/vehicle-requests | list requests |
| PATCH /api/super-admin/vehicle-requests/:requestId/review | approve/reject |
| GET /api/super-admin/audit-logs | audit listing |
| GET/POST /api/super-admin/organizations | list/create organizations |
| POST /api/super-admin/managers | create manager |
| GET /api/super-admin/managers | list managers |
| GET /api/super-admin/managers/:managerId | manager details |
| PUT /api/super-admin/managers/:managerId | update manager |
| PATCH /api/super-admin/managers/:managerId/status | toggle status |
| DELETE /api/super-admin/managers/:managerId | delete manager |
| PATCH /api/super-admin/managers/:managerId/reset-password | reset password |
| PATCH /api/super-admin/managers/:managerId/assign-vehicles | assign vehicles |
| GET /api/manager/dashboard | manager dashboard |
| GET /api/manager/vehicles | manager vehicles |
| GET /api/manager/vehicles/live | live fleet positions |
| GET /api/manager/vehicles/:vehicleId | manager vehicle detail |
| PUT /api/manager/vehicles/:vehicleId | update manager vehicle |
| POST /api/manager/vehicle-accounts | create vehicle + driver account |
| PATCH /api/manager/vehicle-accounts/:vehicleId/reset-password | reset vehicle account password |
| POST /api/manager/vehicles/:vehicleId/delete-request | request delete |
| GET /api/manager/requests | list manager requests |
| /api/manager/drivers/* | driver CRUD, password view/reset, enrollment key rotate/revert |
| /api/manager/enrollment-requests/* | list, count, approve, reject, remove |
| /api/manager/shuttles/*, PUT /api/manager/vehicles/:initialVehicleId/assignment | list, update, first pairing, assignment/swap, enrollment key (covered by `node --test tests/shuttle-assignment.integration.test.js`; needs a replica set) |
| /api/manager/custom-routes/* | list, detail, confirm, record more, re-record |
| GET /api/manager/attendance, PATCH /api/manager/routes/:routeId/qr | attendance rollup, QR toggle |
| PUT /api/vehicle/:vehicleId | update vehicle (refuses vehicleId/serviceType/organization in the body) |
| PATCH /api/vehicle/:vehicleId/maintenance | maintenance toggle |
| DELETE /api/vehicle/:vehicleId | delete vehicle |

### Websocket Coverage
| Flow | Cases |
|---|---|
| driver:start-tracking | marks vehicle live, joins room |
| driver:location | valid coords saved + broadcast as vehicle:update, invalid coords rejected |
| driver:set-direction | switches pickup/drop journey, emits vehicle:direction |
| driver:stop-tracking | marks vehicle offline, broadcasts vehicle:status |
| vehicle:subscribe / vehicle:unsubscribe | rider enrolment and manager ownership gating, seeds current position |
| shuttle:subscribe / shuttle:unsubscribe | rider enrolment, manager and driver ownership gating |
| join-route / leave-route | QR attendance rooms |
| cross-actor | driver update received by rider and manager |
| connection lifecycle | connection-success, auth rejection, disconnect grace + stale sweep |
