const crypto = require('crypto');
const mongoose = require('mongoose');
const Vehicle = require('../models/Vehicle');
const Driver = require('../models/Driver');
const DriverEnrollment = require('../models/DriverEnrollment');
const Shuttle = require('../models/Shuttle');
const RiderProfile = require('../models/RiderProfile');
const VehicleLiveLocation = require('../models/VehicleLiveLocation');
const Route = require('../models/Route');
const { toLeg, chooseLeg } = require('../utils/routeLegs');
const rateLimit = require('../utils/socketRateLimit');
const liveVehicles = require('../utils/liveVehicles');
const { dayTripId } = require('../utils/tripId');
const stopArrivals = require('../services/stopArrivalNotifier');

// Live vehicle location: the driver broadcasts, enrolled riders and the owning
// manager watch.
//
// Everything fans out through one room per vehicle, `vehicle:<vehicleId>`, keyed
// on the *business* id (Vehicle.vehicleId, "VH-001") rather than the ObjectId.
// The server resolves whatever a client sends to that id before joining or
// emitting — a driver sending an _id and a rider sending a vehicleId would
// otherwise sit in two different rooms and never see each other.

const MAX_SUBSCRIPTIONS_PER_SOCKET = 25;
// A device clock further out than this is not believable, so its timestamp is
// discarded in favour of the server's.
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
// How far back a driver-supplied shift start may be dated. A driver who pressed
// GO with no signal reconnects and sends the real press time so the shift's
// duration is honest; anything older than this (or in the future) is treated as
// a bad clock and the server stamps `now` instead.
const MAX_BACKDATED_START_MS = 6 * 60 * 60 * 1000;

// How long after its last fix a live shift can still be picked up again by the
// same driver's re-announce (a reconnect), instead of starting a new session.
const RESUME_WINDOW_MS = 10 * 60 * 1000;

// The moment the shift began: the driver-supplied `startedAt` when it is a sane
// backdate (offline GO that has just reconnected), otherwise the server clock.
function resolveStartedAt(requested, now = new Date()) {
  if (requested == null) return now;
  const value = new Date(requested);
  if (Number.isNaN(value.getTime())) return now;
  if (value > now) return now;
  if (value < new Date(now.getTime() - MAX_BACKDATED_START_MS)) return now;
  return value;
}

const roomFor = (vehicleId) => `vehicle:${vehicleId}`;

const fail = (code, error) => ({ success: false, code, error });

const debug = process.env.SOCKET_DEBUG === '1'
  ? (...args) => console.log(...args)
  : () => {};

function validCoord(lat, lng) {
  return (
    Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90
    && lng >= -180 && lng <= 180
    // (0,0) is in the Atlantic and is what a failed fix serialises to far more
    // often than it is a real position for a shuttle.
    && !(lat === 0 && lng === 0)
  );
}

// Trusts the device clock only when it is plausible; otherwise the server's.
function resolveRecordedAt(timestamp, now = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value)) return new Date(now);
  if (Math.abs(value - now) > CLOCK_SKEW_TOLERANCE_MS) return new Date(now);
  return new Date(value);
}

function locationPayload(doc) {
  if (!doc || doc.lat === null || doc.lng === null) return null;
  return {
    lat: doc.lat,
    lng: doc.lng,
    accuracy: doc.accuracy ?? null,
    speed: doc.speed ?? null,
    heading: doc.heading ?? null,
    recordedAt: doc.recordedAt || doc.receivedAt,
    receivedAt: doc.receivedAt
  };
}

function vehicleSummary(vehicle) {
  return {
    vehicleId: vehicle.vehicleId,
    vehicleName: vehicle.vehicleName || '',
    numberPlate: vehicle.numberPlate || '',
    routeId: vehicle.routeId || '',
    dropRouteId: vehicle.dropRouteId || '',
    serviceType: vehicle.serviceType || null
  };
}

// Resolves the vehicle a driver is allowed to broadcast for. Accepts either id
// form from the client but always answers with the canonical document.
async function driverVehicle(vehicleIdOrRef, driverId) {
  const byBusinessId = await Vehicle.findOne({
    vehicleId: vehicleIdOrRef,
    driverId,
    isDeleted: false
  });
  if (byBusinessId) return byBusinessId;

  if (!/^[a-f\d]{24}$/i.test(String(vehicleIdOrRef || ''))) return null;
  return Vehicle.findOne({ _id: vehicleIdOrRef, driverId, isDeleted: false });
}

async function findVehicle(vehicleIdOrRef) {
  const byBusinessId = await Vehicle.findOne({ vehicleId: vehicleIdOrRef, isDeleted: false });
  if (byBusinessId) return byBusinessId;
  if (!/^[a-f\d]{24}$/i.test(String(vehicleIdOrRef || ''))) return null;
  return Vehicle.findOne({ _id: vehicleIdOrRef, isDeleted: false });
}

// May this socket watch this vehicle? Returns null when allowed, or the ack to
// send back when not.
async function watchRefusal(socket, vehicle, riderId) {
  const role = socket.userRole;

  if (role === 'user') {
    if (!riderId) return fail('INVALID_INPUT', 'A rider is required');
    const owned = await RiderProfile.exists({
      _id: riderId,
      accountId: socket.userId,
      isActive: { $ne: false }
    });
    if (!owned) return fail('RIDER_NOT_FOUND', 'Rider not found');

    if (!vehicle.driverId) return fail('NOT_ENROLLED', 'This vehicle has no driver assigned');

    // Enrolment is to a driver; the vehicle's driver is the join. Checking the
    // driver rather than the vehicle keeps this correct when a manager moves a
    // driver between vehicles mid-term.
    const enrolled = await DriverEnrollment.exists({
      studentId: riderId,
      driverId: vehicle.driverId,
      status: 'ACTIVE'
    });
    if (!enrolled) return fail('NOT_ENROLLED', 'This rider is not enrolled with this shuttle');
    return null;
  }

  if (role === 'admin') {
    // Vehicle.managerId is the authoritative assignment (unlike the
    // denormalised copy on DriverEnrollment), so it is safe to scope on here.
    if (String(vehicle.managerId || '') !== String(socket.userId)) {
      return fail('FORBIDDEN', 'This vehicle belongs to another manager');
    }
    return null;
  }

  if (role === 'super-admin') return null;

  if (role === 'driver') {
    if (String(vehicle.driverId || '') !== String(socket.userId)) {
      return fail('FORBIDDEN', 'This is not your vehicle');
    }
    return null;
  }

  return fail('FORBIDDEN', 'Not allowed to watch this vehicle');
}

// A vehicle with both a PICKUP and a DROP custom route drives one of them per trip.
// Returns both journeys as trip options (any status), or [] for every other vehicle.
// A journey still being recorded is an option too: an afternoon trip while only the
// pickup route is live must not be watched against the pickup stops. Such a journey has
// no confirmed line (its start is unknown, so the time of day decides) and no ACTIVE
// stops, so the arrival detector stays quiet on it.
async function vehicleLegs(vehicle) {
  if (!vehicle?.dropRouteId) return [];
  const routes = await Route.find({
    routeId: { $in: [vehicle.routeId, vehicle.dropRouteId].filter(Boolean) },
    origin: 'RECORDED',
    isDeleted: false
  }).select('routeId direction status pathPolyline stops').lean();
  return routes.map((route) => toLeg(route.status === 'ACTIVE' ? route : { ...route, pathPolyline: '', stops: [] }));
}

const DIRECTIONS = ['PICKUP', 'DROP'];

/**
 * Which route this trip runs. A vehicle with one journey runs `vehicle.routeId`, as
 * always. With two journeys: the one the driver asked for, else the one an
 * already-running shift is on (a reconnect), else a provisional guess by time of day
 * that the first GPS fix settles (`legPending`).
 */
async function resolveTripLeg(vehicle, { direction, runningRouteId } = {}) {
  const legs = await vehicleLegs(vehicle);
  const fallback = { routeId: vehicle.routeId || '', direction: null, legs, legPending: false };
  if (legs.length === 0) return fallback;

  const asked = DIRECTIONS.includes(String(direction || '').toUpperCase())
    ? legs.find((leg) => leg.direction === String(direction).toUpperCase())
    : null;
  const running = runningRouteId ? legs.find((leg) => leg.routeId === runningRouteId) : null;
  const fixed = asked || running || (legs.length === 1 ? legs[0] : null);
  if (fixed) return { routeId: fixed.routeId, direction: fixed.direction, legs, legPending: false };

  const { leg } = chooseLeg(legs, null);
  return { routeId: leg.routeId, direction: leg.direction, legs, legPending: true };
}

function registerLiveTracking(io, socket) {
  const emitStatus = async (vehicleId, live, reason) => {
    if (!live) stopArrivals.endTrip(io, vehicleId);
    io.to(roomFor(vehicleId)).emit('vehicle:status', {
      vehicleId,
      live,
      reason,
      at: new Date().toISOString()
    });
    const vehicle = await Vehicle.findOne({ vehicleId, isDeleted: false }).select('_id').lean();
    const shuttle = vehicle ? await Shuttle.findOne({ currentVehicleId: vehicle._id }).select('_id').lean() : null;
    if (shuttle) io.to(`shuttle:${shuttle._id}`).emit('shuttle:status', {
      shuttleId: String(shuttle._id), vehicleId, live, reason, at: new Date().toISOString()
    });
  };

  socket.on('driver:start-tracking', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'driver:start-tracking')) {
        return callback?.(fail('RATE_LIMITED', 'Slow down'));
      }
      if (socket.userRole !== 'driver') {
        return callback?.(fail('FORBIDDEN_ROLE', 'Only a driver can start tracking'));
      }

      const requested = data?.vehicleId;
      if (!requested || typeof requested !== 'string') {
        return callback?.(fail('INVALID_INPUT', 'A vehicle is required'));
      }

      const vehicle = await driverVehicle(requested, socket.userId);
      // One code for "no such vehicle" and "not yours" — distinguishing them
      // would let a driver enumerate the fleet.
      if (!vehicle) return callback?.(fail('VEHICLE_NOT_FOUND', 'Vehicle not found'));

      const shuttle = await Shuttle.findOne({ currentVehicleId: vehicle._id }).select('_id currentDriverId status assignmentVersion').lean();
      if (shuttle && (shuttle.status !== 'ACTIVE' || String(shuttle.currentDriverId) !== String(socket.userId))) {
        return callback?.(fail('SHUTTLE_UNAVAILABLE', 'This shuttle is not ready for a journey'));
      }

      const vehicleId = vehicle.vehicleId;
      const trip = await resolveTripLeg(vehicle, { direction: data?.direction });
      // A driver app re-announces its shift after every reconnect. When the same
      // driver is still live on the same journey, keep the running session and
      // start time: a new session id reset the stop-arrival dedupe (parents got
      // repeat "arriving" alerts) and restarted the shift clock managers see.
      const running = await VehicleLiveLocation.findOne({ vehicleId })
        .select('live driverId routeId sessionId startedAt receivedAt')
        .lean();
      const resumable = Boolean(
        running?.live && running.sessionId && running.startedAt
        && String(running.driverId) === String(vehicle.driverId)
        && (running.routeId || '') === (trip.routeId || '')
        && Date.now() - new Date(running.receivedAt || running.startedAt).getTime() < RESUME_WINDOW_MS
      );
      const startedAt = resumable ? new Date(running.startedAt) : resolveStartedAt(data?.startedAt);
      const sessionId = resumable ? running.sessionId : crypto.randomUUID();

      // Cached so the per-fix path does no vehicle lookup at all — the previous
      // implementation read Vehicle and Route on every ping.
      socket.data.trackedVehicles = socket.data.trackedVehicles || new Map();
      socket.data.trackedVehicles.set(vehicleId, {
        vehicleId,
        vehicleRef: vehicle._id,
        shuttleId: shuttle?._id || null,
        assignmentVersion: shuttle?.assignmentVersion ?? null,
        driverId: vehicle.driverId,
        managerId: vehicle.managerId || null,
        routeId: trip.routeId,
        direction: trip.direction,
        legs: trip.legs,
        legPending: trip.legPending,
        vehicleName: vehicle.vehicleName || '',
        numberPlate: vehicle.numberPlate || '',
        serviceType: vehicle.serviceType || null,
        sessionId
      });

      liveVehicles.adopt(socket.id, vehicleId);

      await VehicleLiveLocation.findOneAndUpdate(
        { vehicleId },
        {
          $set: {
            vehicleRef: vehicle._id,
            shuttleId: shuttle?._id || null,
            assignmentVersion: shuttle?.assignmentVersion ?? null,
            driverId: vehicle.driverId,
            managerId: vehicle.managerId || null,
            routeId: trip.routeId,
            live: true,
            sessionId,
            tripId: dayTripId(vehicleId, startedAt),
            startedAt,
            endedAt: null,
            endedReason: null,
            receivedAt: startedAt
          }
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );

      socket.join(roomFor(vehicleId));
      await emitStatus(vehicleId, true, 'DRIVER_STARTED');
      debug(`🟢 ${vehicleId} live (driver ${socket.userId})`);

      return callback?.({
        success: true,
        data: {
          vehicleId,
          routeId: trip.routeId,
          // PICKUP / DROP for a vehicle with two journeys (null otherwise). `legPending`:
          // a guess by time of day that the first GPS fix will confirm or change.
          direction: trip.direction,
          legPending: trip.legPending,
          vehicleName: vehicle.vehicleName || '',
          numberPlate: vehicle.numberPlate || '',
          sessionId,
          startedAt: startedAt.toISOString()
        }
      });
    } catch (error) {
      console.error('driver:start-tracking failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not start tracking'));
    }
  });

  socket.on('driver:location', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'driver:location')) {
        return callback?.(fail('RATE_LIMITED', 'Too many updates'));
      }
      if (socket.userRole !== 'driver') {
        return callback?.(fail('FORBIDDEN_ROLE', 'Only a driver can send a location'));
      }

      const requested = data?.vehicleId;
      const lat = Number(data?.lat);
      const lng = Number(data?.lng);

      if (!requested || typeof requested !== 'string') {
        return callback?.(fail('INVALID_INPUT', 'A vehicle is required'));
      }
      if (!validCoord(lat, lng)) {
        return callback?.(fail('INVALID_COORDS', 'Latitude and longitude are out of range'));
      }

      // A fix can outlive its session: a redeploy drops every socket, and the
      // driver app replays its buffer on reconnect. Re-adopting is the correct
      // response — refusing would silently end a shift that is plainly running.
      let session = socket.data.trackedVehicles?.get(requested);
      if (!session) {
        const vehicle = await driverVehicle(requested, socket.userId);
        if (!vehicle) return callback?.(fail('VEHICLE_NOT_FOUND', 'Vehicle not found'));
        const shuttle = await Shuttle.findOne({ currentVehicleId: vehicle._id }).select('_id currentDriverId status assignmentVersion').lean();
        if (shuttle && (shuttle.status !== 'ACTIVE' || String(shuttle.currentDriverId) !== String(socket.userId))) {
          return callback?.(fail('SHUTTLE_UNAVAILABLE', 'This shuttle is not ready for a journey'));
        }
        // A reconnect mid-shift keeps the shift's session id, so the stops already
        // announced to parents on this trip are not announced a second time.
        const running = await VehicleLiveLocation.findOne({ vehicleId: vehicle.vehicleId, live: true })
          .select('sessionId routeId')
          .lean();
        const trip = await resolveTripLeg(vehicle, { runningRouteId: running?.routeId });
        session = {
          vehicleId: vehicle.vehicleId,
          vehicleRef: vehicle._id,
          shuttleId: shuttle?._id || null,
          assignmentVersion: shuttle?.assignmentVersion ?? null,
          driverId: vehicle.driverId,
          managerId: vehicle.managerId || null,
          routeId: trip.routeId,
          direction: trip.direction,
          legs: trip.legs,
          legPending: trip.legPending,
          vehicleName: vehicle.vehicleName || '',
          numberPlate: vehicle.numberPlate || '',
          serviceType: vehicle.serviceType || null,
          sessionId: running?.sessionId || crypto.randomUUID()
        };
        socket.data.trackedVehicles = socket.data.trackedVehicles || new Map();
        socket.data.trackedVehicles.set(session.vehicleId, session);
        socket.join(roomFor(session.vehicleId));
        await emitStatus(session.vehicleId, true, 'DRIVER_STARTED');
      }

      const { vehicleId } = session;
      if (session.shuttleId && !await Shuttle.exists({
        _id: session.shuttleId,
        currentVehicleId: session.vehicleRef,
        currentDriverId: session.driverId,
        assignmentVersion: session.assignmentVersion,
        status: 'ACTIVE'
      })) {
        return callback?.(fail('ASSIGNMENT_CHANGED', 'Your shuttle assignment changed. End this journey and refresh.'));
      }
      liveVehicles.adopt(socket.id, vehicleId);

      // Two live journeys and no choice yet: the first usable fix decides (the journey
      // whose start the vehicle is at, else the time of day).
      const fixAccuracy = Number(data?.accuracy);
      if (session.legPending && !(Number.isFinite(fixAccuracy) && fixAccuracy > 60)) {
        const { leg } = chooseLeg(session.legs, { lat, lng });
        if (leg) {
          session.routeId = leg.routeId;
          session.direction = leg.direction;
        }
        session.legPending = false;
      }

      const now = Date.now();
      const recordedAt = resolveRecordedAt(data?.timestamp, now);
      const receivedAt = new Date(now);

      const update = {
        vehicleRef: session.vehicleRef,
        driverId: session.driverId,
        managerId: session.managerId,
        // A vehicle with two journeys reports the one this trip runs, never the app's.
        routeId: session.legs?.length ? session.routeId : (data?.routeId || session.routeId || ''),
        lat,
        lng,
        accuracy: Number.isFinite(Number(data?.accuracy)) ? Number(data.accuracy) : null,
        speed: Number.isFinite(Number(data?.speed)) ? Number(data.speed) : null,
        heading: Number.isFinite(Number(data?.heading)) ? Number(data.heading) : null,
        recordedAt,
        receivedAt,
        live: true,
        sessionId: session.sessionId,
        tripId: dayTripId(vehicleId, receivedAt),
        endedAt: null,
        endedReason: null
      };

      try {
        const result = await VehicleLiveLocation.updateOne(
          {
            vehicleId,
            $or: [{ recordedAt: null }, { recordedAt: { $lte: recordedAt } }]
          },
          { $set: update },
          { upsert: true, setDefaultsOnInsert: true }
        );

        if (result.matchedCount === 0 && result.upsertedCount === 0) {
          // A newer fix is already in the database, so this older buffered fix is
          // safely dropped.
          return callback?.({ success: true, data: { acceptedAt: receivedAt.toISOString(), stale: true } });
        }
      } catch (err) {
        // Duplicate-key error on concurrent upsert race means a concurrent write won
        if (err.code === 11000) {
          return callback?.({ success: true, data: { acceptedAt: receivedAt.toISOString(), stale: true } });
        }
        throw err;
      }

      const locationEvent = {
        vehicleId,
        routeId: update.routeId,
        vehicleName: session.vehicleName,
        numberPlate: session.numberPlate,
        serviceType: session.serviceType,
        lat,
        lng,
        accuracy: update.accuracy,
        speed: update.speed,
        heading: update.heading,
        recordedAt: recordedAt.toISOString(),
        receivedAt: receivedAt.toISOString(),
        // Alias kept so builds already in the field, which read `timestamp`,
        // keep working against the new payload.
        timestamp: recordedAt.toISOString(),
        driverId: String(session.driverId || ''),
        sessionId: session.sessionId,
        direction: session.direction || null,
        live: true
      };
      io.to(roomFor(vehicleId)).emit('vehicle:update', locationEvent);
      if (session.shuttleId) io.to(`shuttle:${session.shuttleId}`).emit('shuttle:update', {
        ...locationEvent, shuttleId: String(session.shuttleId)
      });

      // Off the ack path: the driver's app must not wait on parent notifications.
      stopArrivals
        // The vehicle's assigned route, never the client-supplied one: a made-up routeId
        // must not be able to make the server cache or query arbitrary routes.
        .handleFix(io, session, {
          lat, lng, speed: update.speed, accuracy: update.accuracy
        })
        .catch((error) => console.error('stop arrival check failed:', error?.message || error));

      return callback?.({ success: true, data: { acceptedAt: receivedAt.toISOString() } });
    } catch (error) {
      console.error('driver:location failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not record location'));
    }
  });

  // The driver switches this trip between the vehicle's PICKUP and DROP journeys (the
  // automatic choice was wrong). Only for a trip this socket is running.
  socket.on('driver:set-direction', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'driver:set-direction')) {
        return callback?.(fail('RATE_LIMITED', 'Slow down'));
      }
      if (socket.userRole !== 'driver') {
        return callback?.(fail('FORBIDDEN_ROLE', 'Only a driver can change the trip'));
      }
      const session = socket.data.trackedVehicles?.get(data?.vehicleId);
      if (!session) return callback?.(fail('NOT_TRACKING', 'Start the trip first'));

      const direction = String(data?.direction || '').toUpperCase();
      const leg = (session.legs || []).find((l) => l.direction === direction);
      if (!leg) return callback?.(fail('INVALID_INPUT', 'This vehicle has no route for that trip'));

      session.routeId = leg.routeId;
      session.direction = leg.direction;
      session.legPending = false;
      await VehicleLiveLocation.updateOne({ vehicleId: session.vehicleId }, { $set: { routeId: leg.routeId } });
      io.to(roomFor(session.vehicleId)).emit('vehicle:direction', {
        vehicleId: session.vehicleId,
        routeId: leg.routeId,
        direction: leg.direction,
        at: new Date().toISOString()
      });
      return callback?.({ success: true, data: { routeId: leg.routeId, direction: leg.direction } });
    } catch (error) {
      console.error('driver:set-direction failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not change the trip'));
    }
  });

  socket.on('driver:stop-tracking', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'driver:stop-tracking')) {
        return callback?.(fail('RATE_LIMITED', 'Slow down'));
      }
      if (socket.userRole !== 'driver') {
        return callback?.(fail('FORBIDDEN_ROLE', 'Only a driver can stop tracking'));
      }

      const requested = data?.vehicleId;
      if (!requested || typeof requested !== 'string') {
        return callback?.(fail('INVALID_INPUT', 'A vehicle is required'));
      }

      const session = socket.data.trackedVehicles?.get(requested);
      const vehicle = session ? null : await driverVehicle(requested, socket.userId);
      if (!session && !vehicle) return callback?.(fail('VEHICLE_NOT_FOUND', 'Vehicle not found'));

      const vehicleId = session?.vehicleId || vehicle.vehicleId;

      // Explicit stop is immediate — the grace period exists for connections
      // that drop, not for a driver who has said they are finished.
      liveVehicles.cancelGrace(vehicleId);
      liveVehicles.release(socket.id, vehicleId);
      socket.data.trackedVehicles?.delete(vehicleId);

      await liveVehicles.endSession(vehicleId, 'DRIVER_STOPPED');
      await emitStatus(vehicleId, false, 'DRIVER_STOPPED');
      socket.leave(roomFor(vehicleId));
      debug(`🔴 ${vehicleId} offline (driver stopped)`);

      return callback?.({ success: true });
    } catch (error) {
      console.error('driver:stop-tracking failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not stop tracking'));
    }
  });

  socket.on('shuttle:subscribe', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'vehicle:subscribe')) return callback?.(fail('RATE_LIMITED', 'Slow down'));
      const shuttleId = data?.shuttleId;
      const riderId = data?.riderId || data?.studentId;
      if (!mongoose.isValidObjectId(shuttleId)) return callback?.(fail('INVALID_INPUT', 'A shuttle is required'));
      socket.data.watchingShuttles = socket.data.watchingShuttles || new Set();
      if (socket.data.watchingShuttles.size >= MAX_SUBSCRIPTIONS_PER_SOCKET
        && !socket.data.watchingShuttles.has(shuttleId)) {
        return callback?.(fail('TOO_MANY_SUBSCRIPTIONS', 'Too many shuttles watched at once'));
      }
      const shuttle = await Shuttle.findOne({ _id: shuttleId, status: { $ne: 'ARCHIVED' } });
      if (!shuttle) return callback?.(fail('SHUTTLE_NOT_FOUND', 'Shuttle not found'));
      if (socket.userRole === 'user') {
        const owned = riderId && await RiderProfile.exists({
          _id: riderId, accountId: socket.userId, isActive: { $ne: false }
        });
        if (!owned) return callback?.(fail('RIDER_NOT_FOUND', 'Rider not found'));
        const enrolled = await DriverEnrollment.exists({
          studentId: riderId, shuttleId: shuttle._id, status: 'ACTIVE'
        });
        if (!enrolled) return callback?.(fail('NOT_ENROLLED', 'This rider is not enrolled with this shuttle'));
      } else if (socket.userRole === 'admin') {
        if (String(shuttle.managerId) !== String(socket.userId)) return callback?.(fail('FORBIDDEN', 'This shuttle belongs to another manager'));
      } else if (socket.userRole === 'driver') {
        if (String(shuttle.currentDriverId || '') !== String(socket.userId)) return callback?.(fail('FORBIDDEN', 'This is not your shuttle'));
      } else if (socket.userRole !== 'super-admin') {
        return callback?.(fail('FORBIDDEN', 'Not allowed to watch this shuttle'));
      }

      const [vehicle, driver] = await Promise.all([
        shuttle.currentVehicleId ? Vehicle.findById(shuttle.currentVehicleId).lean() : null,
        shuttle.currentDriverId ? Driver.findById(shuttle.currentDriverId).select('name isActive').lean() : null
      ]);
      const current = vehicle ? await VehicleLiveLocation.findOne({ vehicleId: vehicle.vehicleId }).lean() : null;
      socket.join(`shuttle:${shuttleId}`);
      socket.data.watchingShuttles.add(shuttleId);
      const ready = Boolean(shuttle.status === 'ACTIVE' && vehicle?.isActive !== false
        && vehicle?.maintenanceStatus === 'ACTIVE' && driver?.isActive !== false && vehicle && driver);
      return callback?.({ success: true, data: {
        shuttleId, name: shuttle.name, status: shuttle.status,
        assignmentVersion: shuttle.assignmentVersion,
        ready,
        vehicleId: vehicle?.vehicleId || null,
        vehicle: vehicle ? vehicleSummary(vehicle) : null,
        driver: driver ? { _id: String(driver._id), name: driver.name } : null,
        live: Boolean(ready && current?.live), location: ready && current?.live ? locationPayload(current) : null
      } });
    } catch (error) {
      console.error('shuttle:subscribe failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not subscribe'));
    }
  });

  socket.on('shuttle:unsubscribe', (data, callback) => {
    const shuttleId = data?.shuttleId;
    if (!mongoose.isValidObjectId(shuttleId)) return callback?.(fail('INVALID_INPUT', 'A shuttle is required'));
    socket.leave(`shuttle:${shuttleId}`);
    socket.data.watchingShuttles?.delete(shuttleId);
    return callback?.({ success: true });
  });

  socket.on('vehicle:subscribe', async (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'vehicle:subscribe')) {
        return callback?.(fail('RATE_LIMITED', 'Slow down'));
      }

      const requested = data?.vehicleId;
      const riderId = data?.riderId || data?.studentId;
      if (!requested || typeof requested !== 'string') {
        return callback?.(fail('INVALID_INPUT', 'A vehicle is required'));
      }

      socket.data.watching = socket.data.watching || new Set();
      if (socket.data.watching.size >= MAX_SUBSCRIPTIONS_PER_SOCKET
        && !socket.data.watching.has(requested)) {
        return callback?.(fail('TOO_MANY_SUBSCRIPTIONS', 'Too many vehicles watched at once'));
      }

      const vehicle = await findVehicle(requested);
      if (!vehicle) return callback?.(fail('VEHICLE_NOT_FOUND', 'Vehicle not found'));

      const refusal = await watchRefusal(socket, vehicle, riderId);
      if (refusal) return callback?.(refusal);

      const vehicleId = vehicle.vehicleId;
      socket.join(roomFor(vehicleId));
      socket.data.watching.add(vehicleId);

      const [current, driver] = await Promise.all([
        VehicleLiveLocation.findOne({ vehicleId }).lean(),
        vehicle.driverId ? Driver.findById(vehicle.driverId).select('name').lean() : null
      ]);

      return callback?.({
        success: true,
        data: {
          vehicleId,
          live: Boolean(current?.live),
          location: locationPayload(current),
          vehicle: vehicleSummary(vehicle),
          atStop: stopArrivals.currentStop(vehicleId, riderId),
          driver: driver ? { _id: String(driver._id), name: driver.name } : null
        }
      });
    } catch (error) {
      console.error('vehicle:subscribe failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not subscribe'));
    }
  });

  socket.on('vehicle:unsubscribe', (data, callback) => {
    try {
      if (!rateLimit.check(socket.id, 'vehicle:unsubscribe')) {
        return callback?.(fail('RATE_LIMITED', 'Slow down'));
      }
      const vehicleId = data?.vehicleId;
      if (!vehicleId) return callback?.(fail('INVALID_INPUT', 'A vehicle is required'));

      socket.leave(roomFor(vehicleId));
      socket.data.watching?.delete(vehicleId);
      return callback?.({ success: true });
    } catch (error) {
      console.error('vehicle:unsubscribe failed:', error);
      return callback?.(fail('SERVER_ERROR', 'Could not unsubscribe'));
    }
  });

  socket.on('disconnect', () => {
    rateLimit.forget(socket.id);
    for (const vehicleId of liveVehicles.ownedBy(socket.id)) {
      liveVehicles.release(socket.id, vehicleId);
      liveVehicles.scheduleGrace(vehicleId, async (id) => {
        await emitStatus(id, false, 'DRIVER_DISCONNECTED');
        debug(`🔴 ${id} offline (disconnect grace expired)`);
      });
    }
  });
}

module.exports = {
  registerLiveTracking,
  resolveTripLeg,
  roomFor,
  validCoord,
  resolveRecordedAt,
  resolveStartedAt,
  MAX_BACKDATED_START_MS,
  MAX_SUBSCRIPTIONS_PER_SOCKET
};
