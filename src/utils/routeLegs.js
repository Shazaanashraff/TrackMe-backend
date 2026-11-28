// Which of a vehicle's journeys (PICKUP / DROP custom route) a live trip is driving.
//
// Pure: no database, no sockets. The driver presses GO as usual; the trip is the
// journey whose start the vehicle is at. When that does not decide it (both starts
// are close together, or the vehicle is near neither), the time of day does:
// before noon is the pickup, after it the drop. The driver can still switch it.

const { decodePolyline } = require('./roadSnap');
const { metersBetween } = require('./stopArrival');

// How close the vehicle must be to a journey's start for the trip to be that journey.
const LEG_START_RADIUS_M = 500;
// Local time for the before/after-noon fallback. The service runs in Sri Lanka.
const LOCAL_TIME_ZONE = process.env.LOCAL_TIME_ZONE || 'Asia/Colombo';

/** Where a route's journey starts: the first point of its line, else its first stop. */
function legStart(route) {
  if (route?.pathPolyline) {
    try {
      const coords = decodePolyline(route.pathPolyline);
      if (coords.length) return { lat: coords[0].lat, lng: coords[0].lng };
    } catch {
      // fall through to the stops
    }
  }
  const first = [...(route?.stops || [])]
    .filter((s) => Number.isFinite(s?.lat) && Number.isFinite(s?.lng))
    .sort((a, b) => (a.order || 0) - (b.order || 0))[0];
  return first ? { lat: first.lat, lng: first.lng } : null;
}

/** A route as a live-trip option: { routeId, direction, start }. */
const toLeg = (route) => ({
  routeId: route.routeId,
  direction: route.direction || 'PICKUP',
  start: legStart(route)
});

function localHour(now, timeZone = LOCAL_TIME_ZONE) {
  try {
    const hour = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone })
      .format(now);
    return parseInt(hour, 10);
  } catch {
    return now.getHours();
  }
}

/** The journey expected at this time of day: PICKUP before noon, DROP after. */
const directionByTime = (now = new Date()) => (localHour(now) < 12 ? 'PICKUP' : 'DROP');

/**
 * Pick the journey for a trip.
 * @param {Array<{routeId, direction, start}>} legs the vehicle's live journeys
 * @param {{lat:number,lng:number}|null} fix the vehicle's position, if known
 * @returns {{leg: object|null, by: 'ONLY'|'START'|'TIME'|null}}
 */
function chooseLeg(legs, fix, now = new Date()) {
  const options = (legs || []).filter(Boolean);
  if (options.length === 0) return { leg: null, by: null };
  if (options.length === 1) return { leg: options[0], by: 'ONLY' };

  if (fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lng)) {
    const atStart = options.filter((leg) => leg.start
      && metersBetween(leg.start.lat, leg.start.lng, fix.lat, fix.lng) <= LEG_START_RADIUS_M);
    if (atStart.length === 1) return { leg: atStart[0], by: 'START' };
  }

  const expected = directionByTime(now);
  return { leg: options.find((leg) => leg.direction === expected) || options[0], by: 'TIME' };
}

module.exports = {
  LEG_START_RADIUS_M,
  legStart,
  toLeg,
  directionByTime,
  chooseLeg
};
