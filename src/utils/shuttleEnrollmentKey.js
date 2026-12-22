const crypto = require('crypto');
const ShuttleEnrollmentKey = require('../models/ShuttleEnrollmentKey');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SECRET_FIELDS = '+lookupHash +ciphertext +iv +authTag +previous';

function secret(purpose) {
  const master = process.env.DRIVER_ENROLLMENT_KEY_SECRET || process.env.JWT_SECRET;
  if (!master) throw new Error('An enrollment key secret is required');
  return crypto.createHmac('sha256', master).update(`trackme:shuttle:${purpose}`).digest();
}

function normalize(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.startsWith('TMS') ? raw : `TMS${raw}`;
}

function hash(value) {
  return crypto.createHmac('sha256', secret('lookup')).update(normalize(value)).digest('hex');
}

function createDisplayKey() {
  const bytes = crypto.randomBytes(12);
  const blocks = [0, 4, 8].map((start) => Array.from(bytes.subarray(start, start + 4),
    (byte) => ALPHABET[byte % ALPHABET.length]).join(''));
  return `TMS-${blocks.join('-')}`;
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret('encryption'), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64')
  };
}

function decrypt(record) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', secret('encryption'), Buffer.from(record.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

const load = (shuttleId) => ShuttleEnrollmentKey.findOne({ shuttleId }).select(SECRET_FIELDS);

async function issue(shuttleId, replaced = null) {
  const previous = replaced ? {
    lookupHash: replaced.lookupHash,
    ciphertext: replaced.ciphertext,
    iv: replaced.iv,
    authTag: replaced.authTag,
    replacedAt: new Date()
  } : null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const key = createDisplayKey();
    try {
      await ShuttleEnrollmentKey.findOneAndUpdate({ shuttleId }, previous
        ? { $set: { shuttleId, lookupHash: hash(key), ...encrypt(key), previous, rotatedAt: new Date() } }
        : { $set: { shuttleId, lookupHash: hash(key), ...encrypt(key), rotatedAt: new Date() }, $unset: { previous: '' } },
      { upsert: true, new: true, setDefaultsOnInsert: true });
      return key;
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  throw new Error('Could not issue a unique shuttle enrollment key');
}

// A concurrent first reveal must never rotate a key already handed out.
async function ensureShuttleKey(shuttleId, session = null) {
  const key = createDisplayKey();
  try {
    return await ShuttleEnrollmentKey.findOneAndUpdate({ shuttleId }, {
      $setOnInsert: { shuttleId, lookupHash: hash(key), ...encrypt(key) }
    }, { upsert: true, new: true, session }).select(SECRET_FIELDS);
  } catch (error) {
    if (session || error.code !== 11000) throw error;
    const existing = await load(shuttleId);
    if (!existing) throw error;
    return existing;
  }
}

async function getShuttleEnrollmentKeyState(shuttleId) {
  const record = await load(shuttleId);
  return record
    ? { enrollmentKey: decrypt(record), canRevert: Boolean(record.previous) }
    : { enrollmentKey: decrypt(await ensureShuttleKey(shuttleId)), canRevert: false };
}

async function rotateShuttleEnrollmentKey(shuttleId) {
  return issue(shuttleId, await load(shuttleId));
}

async function revertShuttleEnrollmentKey(shuttleId) {
  const record = await load(shuttleId);
  if (!record?.previous) return null;
  const { lookupHash, ciphertext, iv, authTag } = record.previous;
  await ShuttleEnrollmentKey.updateOne({ shuttleId }, {
    $set: { lookupHash, ciphertext, iv, authTag, rotatedAt: new Date() },
    $unset: { previous: '' }
  });
  return decrypt(record.previous);
}

async function findShuttleIdByEnrollmentKey(value) {
  // Distinct prefix keeps an old driver key from accidentally matching a new
  // shuttle key even though both use the same user-facing redemption form.
  if (!String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith('TMS')) return null;
  const record = await ShuttleEnrollmentKey.findOne({ lookupHash: hash(value) }).select('shuttleId');
  return record?.shuttleId || null;
}

module.exports = {
  ensureShuttleKey,
  getShuttleEnrollmentKeyState,
  rotateShuttleEnrollmentKey,
  revertShuttleEnrollmentKey,
  findShuttleIdByEnrollmentKey
};
