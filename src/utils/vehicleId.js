// A vehicle's ID is generated, never typed: managers know a vehicle by its name
// and number plate, and the ID is only the key the rest of the system uses.
const crypto = require('crypto');
const Vehicle = require('../models/Vehicle');

// No 0/O or 1/I, so an ID read out over the phone is not misheard.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const randomTail = (length = 4) =>
  Array.from({ length }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

// Readable back to a person (it carries the plate), with a short random tail so
// a plate that belonged to a deleted vehicle does not collide.
const vehicleIdFromPlate = (plate) =>
  `VEH-${String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}-${randomTail()}`;

// The unique index on vehicleId covers deleted vehicles too, so the check does.
async function generateVehicleId(plate, { attempts = 5 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    const vehicleId = vehicleIdFromPlate(plate);
    if (!(await Vehicle.exists({ vehicleId }))) return vehicleId;
  }
  throw new Error('Could not generate a unique vehicle ID');
}

module.exports = { generateVehicleId, vehicleIdFromPlate };
