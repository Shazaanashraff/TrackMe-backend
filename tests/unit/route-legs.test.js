const { chooseLeg, directionByTime, legStart, LEG_START_RADIUS_M } = require('../../src/utils/routeLegs');
const { encodePolyline } = require('../../src/utils/roadSnap');

// A vehicle with two journeys: pickup starts at the homes (south), drop starts at the
// school (north, ~2.2 km away).
const HOMES = { lat: 6.9, lng: 79.85 };
const SCHOOL = { lat: 6.92, lng: 79.85 };
const pickup = { routeId: 'CUST-P', direction: 'PICKUP', start: HOMES };
const drop = { routeId: 'CUST-D', direction: 'DROP', start: SCHOOL };

// 08:00 and 15:00 in Colombo (UTC+5:30).
const MORNING = new Date('2026-11-30T02:30:00Z');
const AFTERNOON = new Date('2026-11-30T09:30:00Z');

describe('directionByTime', () => {
  it('is PICKUP before noon and DROP after, in Colombo time', () => {
    expect(directionByTime(MORNING)).toBe('PICKUP');
    expect(directionByTime(AFTERNOON)).toBe('DROP');
    // 06:00 UTC is 11:30 in Colombo: still the morning.
    expect(directionByTime(new Date('2026-11-30T06:00:00Z'))).toBe('PICKUP');
    // 07:00 UTC is 12:30 in Colombo.
    expect(directionByTime(new Date('2026-11-30T07:00:00Z'))).toBe('DROP');
  });
});

describe('chooseLeg', () => {
  it('has nothing to choose without journeys, and takes the only one there is', () => {
    expect(chooseLeg([], HOMES)).toEqual({ leg: null, by: null });
    expect(chooseLeg([drop], HOMES, MORNING)).toEqual({ leg: drop, by: 'ONLY' });
  });

  it('takes the journey whose start the vehicle is at, whatever the time', () => {
    expect(chooseLeg([pickup, drop], SCHOOL, MORNING)).toEqual({ leg: drop, by: 'START' });
    expect(chooseLeg([pickup, drop], HOMES, AFTERNOON)).toEqual({ leg: pickup, by: 'START' });
  });

  it('falls back to the time of day when the vehicle is near neither start', () => {
    const elsewhere = { lat: 7.0, lng: 80.0 };
    expect(chooseLeg([pickup, drop], elsewhere, MORNING)).toEqual({ leg: pickup, by: 'TIME' });
    expect(chooseLeg([pickup, drop], elsewhere, AFTERNOON)).toEqual({ leg: drop, by: 'TIME' });
  });

  it('falls back to the time of day when both starts are close (a loop route)', () => {
    const loopDrop = { ...drop, start: { lat: HOMES.lat + 0.001, lng: HOMES.lng } };
    expect(chooseLeg([pickup, loopDrop], HOMES, AFTERNOON)).toEqual({ leg: loopDrop, by: 'TIME' });
  });

  it('falls back to the time of day with no fix yet', () => {
    expect(chooseLeg([pickup, drop], null, AFTERNOON).by).toBe('TIME');
  });

  it('uses a radius of a few hundred metres', () => {
    expect(LEG_START_RADIUS_M).toBe(500);
    const justInside = { lat: SCHOOL.lat - 0.004, lng: SCHOOL.lng }; // ~445 m
    expect(chooseLeg([pickup, drop], justInside, MORNING).leg).toBe(drop);
  });
});

describe('legStart', () => {
  it('is the first point of the line, else the first stop by order, else null', () => {
    const start = legStart({ pathPolyline: encodePolyline([SCHOOL, HOMES]) });
    expect(start.lat).toBeCloseTo(SCHOOL.lat, 5);
    expect(start.lng).toBeCloseTo(SCHOOL.lng, 5);
    expect(legStart({
      pathPolyline: '',
      stops: [{ order: 2, lat: 1, lng: 1 }, { order: 1, lat: 2, lng: 2 }]
    })).toEqual({ lat: 2, lng: 2 });
    expect(legStart({ pathPolyline: '', stops: [] })).toBeNull();
  });
});
