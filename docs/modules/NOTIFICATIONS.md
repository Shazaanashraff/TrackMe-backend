# NOTIFICATIONS — TrackMe Backend

Stored notification records, unread counts, device-token registration, and Expo push delivery.

**Status:** `SHIPPED` — with one important asymmetry: **there are two channels, and only one of
them pushes.** See §1.

**Consumed by:** `user-app`
([`NOTIFICATIONS.md`](https://github.com/Shazaanashraff/TrackMe-UserApp/blob/main/docs/modules/NOTIFICATIONS.md)), `driver-app`.

> Mined from the retired umbrella doc `docs/project/NOTIFICATIONS_DOCUMENTATION.md` and
> **re-verified against `src/`**. That doc was badly stale — it described three notification types
> where the model defines ten, and implied general push delivery that does not exist.

---

## 1. Purpose — and the two channels

Two things are called "notifications" here and they are **not the same pipeline**:

| Channel | What it is | Types | Reaches the device? |
|---|---|---|---|
| **Stored notifications** | `Notification` documents, read over REST, shown in the app's notification list + unread badge | **10** (see §4) | Only when the app fetches. No push. |
| **Expo push** | `utils/pushHelper.js` (boarding, `sendArrivalPush`) and `services/communicationPush.js` (messages, absences, broadcasts) → Expo push service | `BOARDING_EVENT`, `VEHICLE_ARRIVAL`, `COMMUNICATION` | Yes, OS-level |

Two senders push, and nothing else does (corrected 2026-10-19: this section used to say
`pushHelper.js` was the only one). So a `ROUTE_ACCESS_APPROVED` notification is written to the
database and appears in the list next time the rider opens the app; it does **not** buzz their
phone. If you are asked "why didn't the user get notified", this asymmetry is almost always the
answer. Both senders set `channelId: 'communications'`, the high-importance Android channel the
apps create; without it Android shows no heads-up popup. On Android, no push reaches a device until
the app build carries Firebase (`google-services.json`) and the Expo project holds an FCM V1 key.

## 2. API surface

All under `/api/notifications` (`src/routes/notificationRoutes.js`), all authenticated.

| Method | Path | Controller fn | Notes |
|---|---|---|---|
| `GET` | `/` | `getUserNotifications` | Paged list for the caller. |
| `GET` | `/count/unread` | `getUnreadCount` | Drives the bell badge. **Note the path shape** — not `/unread-count`. |
| `GET` | `/:notificationId` | `getNotificationById` | Single record. Not used by user-app today. |
| `POST` | `/device-token` | `registerDeviceToken` | Registers an Expo push token onto the account. |
| `DELETE` | `/device-token` | `removeDeviceToken` | Body `{ token }` (400 without it); removes that push token, e.g. on sign-out. |
| `PUT` | `/:notificationId/read` | `markAsRead` | **PUT**, not PATCH. |
| `PUT` | `/read-all` | `markAllAsRead` | **PUT**, not PATCH. |
| `DELETE` | `/:notificationId` | `deleteNotification` | |

> `/read-all` is declared **after** `/:notificationId/read` but is a distinct literal path; keep
> literal routes ordered so `:notificationId` can't swallow them.

> **Removed, 2026-12-22:** `DELETE /admin/cleanup` (`cleanupOldNotifications`), which deleted
> expired notifications system-wide for a manager or super admin. No app called it, and the TTL
> index on `expiresAt` (`expireAfterSeconds: 0`) already has MongoDB delete expired rows on its
> own. The path now answers 404.

### Socket: `notification:new` (2026-09-11)

Every newly stored `Notification` row is announced to its recipient's room so an open client can
move its unread badge at once, without a push (web has none) or a foreground refetch:

| Event | Emitted to | Payload |
|---|---|---|
| `notification:new` | `student:<userId>` for a rider (the same profile-id room every household socket joins), `driver:<userId>` for a driver, `account:<managerId>` for a manager (`recipientRole: 'manager'`, since 2026-10-25) | `{ notificationId, type, title, studentId, createdAt }` |

**Manager notices (2026-10-25).** `recipientRole: 'manager'` rows (`userId` = the Manager id) feed
web-admin's notification bell through the same `GET /api/notifications`, `GET
/api/notifications/count/unread`, `PUT /:id/read` and `PUT /read-all` routes: for role `admin`,
`resolveScopedUserIds` returns the caller's own id. Types so far: `RIDER_ACCOUNT_DELETED`,
`RIDER_ACCOUNT_RESTORED` (written by `services/accountDeletion.js`, see [`AUTH.md`](AUTH.md) §8).

The emit lives in `src/utils/notificationEvents.js` (`bindIo(io)` from `server.js`,
`notificationCreated(doc)`). A `pre/post('save')` pair on the model calls it for every
`create()`/`save()` — so none of the five creation sites had to change and a sixth cannot forget —
and `services/communications.js` `deliverMessages` calls it explicitly for each row its
`bulkWrite` upsert inserted, because save hooks never see a bulk write. Reads (`markAsRead`,
`markAllAsRead`) use `findOneAndUpdate`/`updateMany` and emit nothing; a client decrements its own
badge optimistically and the count endpoint remains the truth.

## 3. Key files

| File | Responsibility |
|---|---|
| `src/routes/notificationRoutes.js` | Route table. |
| `src/controllers/notificationController.js` | List, unread count, read/read-all, delete, device-token. |
| `src/models/Notification.js` | Schema + the type enum + priority. |
| `src/utils/notificationHelper.js` | `batchCreateNotifications` and `notifyAppUpdateAvailable` (the iOS release notice). Most features write `Notification` rows directly with `Notification.create` (boarding, enrolment decisions, communications, stop arrivals). |
| `src/utils/pushHelper.js` | `sendBoardingPush`: Expo token filtering, chunking, ticket collection, `channelId: 'communications'`. |
| `src/services/communicationPush.js` | Communication push jobs: leases, retries, receipts, token pruning. |
| `src/controllers/boardingController.js` | The one caller of `sendBoardingPush`. |

## 4. Data model

`Notification.type` enum (16):

| Group | Types |
|---|---|
| Journey | `VEHICLE_ARRIVAL`, `VEHICLE_DEPARTURE`, `ROUTE_UPDATE` |
| Enrolment | `ENROLLMENT_APPROVED`, `ENROLLMENT_REJECTED` |
| Boarding / messages | `BOARDING_EVENT`, `COMMUNICATION` |
| Account | `RIDER_ACCOUNT_DELETED`, `RIDER_ACCOUNT_RESTORED`, `APP_UPDATE_AVAILABLE` |
| Route access | `ROUTE_ACCESS_REVOKED` (a manager removed the rider's enrolment); `ROUTE_ACCESS_REQUEST`, `ROUTE_ACCESS_APPROVED`, `ROUTE_ACCESS_REJECTED` are left from the removed private routes and nothing writes them now |
| System | `SYSTEM_ALERT` |

`BOOKING_CONFIRMATION` and `PAYMENT_SUCCESS` (and `data.bookingId`) were removed with bookings on
2026-12-22; nothing ever created them.

Priority: `HIGH` / `MEDIUM` (default). Push tokens live on the account as **`user.pushTokens`
(an array)** — a user may have several devices. Under multiple rider profiles ([`PROFILES.md`](PROFILES.md)),
tokens are only ever registered on the **PRIMARY** profile; `pushHelper.resolvePushTokensForRider`
unions tokens across a whole household when sending, since a MANAGED profile has no device of
its own.

> **`BOARDING_EVENT` is not in this enum.** It exists only as `data.type` on the push payload.
> Don't look for it in the database.

## 5. Request / delivery flow

```mermaid
flowchart TD
  A[Controller or service does something notable] --> B[Notification doc]
  B --> C[(MongoDB)]
  C --> D["GET /api/notifications (client polls/fetches)"]
  E[Driver scans a QR pass] --> F[boardingController]
  F --> G["sendBoardingPush(user, event, busName)"]
  G --> H{"user.pushTokens valid?"}
  H -->|none| I["{ sent: 0, skipped: 'NO_TOKENS' }"]
  H -->|yes| J[Expo.chunkPushNotifications → sendPushNotificationsAsync]
  F --> K["socket 'attendance:event'"]
```

## 6. Authorization & security rules

- Every endpoint is authenticated; a caller reads/mutates their **household's** notifications, not
  just the currently-active profile's — see [`PROFILES.md`](PROFILES.md). `resolveScopedUserIds`
  defaults to every profile on the caller's identity, narrowable via `?profileId=` (checked
  against the household, never trusted from the client outright).
- `POST /device-token` always writes to the identity's **PRIMARY** profile, regardless of which
  profile is currently active — a MANAGED profile has no device of its own, and writing to
  whichever profile happens to be active would move the token off the account holder's record the
  next time someone switches.

## 7. Side effects

| Effect | Trigger | Detail |
|---|---|---|
| Expo push | boarding/alighting scan | `sendBoardingPush`; `data.type = 'BOARDING_EVENT'` plus `eventId`, `boardingType`, `routeId`, `vehicleId`. |
| Socket | boarding/alighting scan | `attendance:event` — see [`REALTIME.md`](REALTIME.md). |
| Notification doc | various controllers and services | written directly (`Notification.create`), or via `notificationHelper` for app-release notices. |

## 8. Not visible in the API surface

- **Tokens are validated and chunked.** `Expo.isExpoPushToken` filters invalid entries, then
  `chunkPushNotifications` batches — Expo rejects oversized batches. Don't hand-roll the send.
- **Push failures are swallowed.** `sendBoardingPush` catches, logs, and returns
  `{ sent: 0, error }`; it never throws into the boarding flow — a dead push service must not
  block recording attendance. The flip side: **a silent push failure looks like success**
  to the caller.
- **`{ sent: 0, skipped: 'NO_TOKENS' }`** is the normal result for a rider who never granted
  notification permission. Not an error.
- **Expo tickets are returned but not reconciled.** Nobody polls Expo receipts, so permanently
  invalid tokens are never pruned from `user.pushTokens`.

## 9. Known gotchas / regressions

- **The `ROUTE_ACCESS_*` family is stored-only.** A rider whose join request is approved or
  revoked gets a database row, not a push. If those should buzz, `pushHelper` needs a second
  sender — it currently has none.
- **`data.type` is a cross-repo contract.** user-app's `getNavigationTarget` switches on it and
  handles `VEHICLE_ARRIVAL`, `VEHICLE_DEPARTURE`, `BOARDING_EVENT`; anything else
  falls through to the notification list. Adding a push type without a client case routes the tap
  nowhere useful.
- `PUT` (not `PATCH`) for both read endpoints, and `/count/unread` (not `/unread-count`) — both
  have been mis-documented before.

## 10. Tests covering this module

| Layer | File | What it locks |
|---|---|---|
| Integration | `tests/integration/push-helper.test.js` | token filtering, chunking, `NO_TOKENS` skip, error swallow |
| Integration | `tests/integration/push-helper-household.test.js` | `resolvePushTokensForRider` reaching the account holder for a MANAGED scan, de-duplicated across the household |
| Integration | `tests/integration/notifications.test.js` | list/unread/read/read-all/delete contracts + per-user scoping |
| Integration | `tests/integration/notifications-household.test.js` | household-scoped reads, `?profileId=`, device-token landing on PRIMARY |

## 11. Change protocol

See [`../processes/templates/MODULE_TEMPLATE.md`](../processes/templates/MODULE_TEMPLATE.md) §11. Adding a **push** type requires a
matching case in user-app's `getNavigationTarget` **and** a test, in the same change.

## Stop arrival alert (`VEHICLE_ARRIVAL`, 2026-11-04)

When a custom route's shuttle pulls up to a stop, `services/stopArrivalNotifier.js` writes one `Notification`
per rider whose pickup place belongs to that stop (`type: 'VEHICLE_ARRIVAL'`, `priority: HIGH`,
`data.{studentId, vehicleId, routeId}`, `eventId = arrival:<sessionId>:<stopOrder>:<riderId>` so a repeat is a
no-op), emits `notification:new`, and sends an Expo push to the household's devices via
`pushHelper.sendArrivalPush` (`data.type = 'VEHICLE_ARRIVAL'`, `channelId: 'communications'`). Tapping it opens the live
map for the route (the app already routes `VEHICLE_ARRIVAL`). Full rules in [`CUSTOM_ROUTES.md`](CUSTOM_ROUTES.md).
