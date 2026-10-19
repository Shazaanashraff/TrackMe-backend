// Atomic sign-up + resendable verification code.
//
// Registering writes only a PendingRegistration; the Identity, User and RiderProfile
// are created when the emailed code is verified. Covers promotion, expiry, the resend
// cooldown, already-verified, re-register-while-pending, the unverified-login path,
// and the cleanup of unverified accounts left by the pre-atomic sign-up.

const request = require('supertest');
const { OAuth2Client } = require('google-auth-library');

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: {
      send: jest.fn().mockResolvedValue({ data: null, error: { message: 'mocked in tests' } })
    }
  }))
}));

const app = require('../../src/server');
const Identity = require('../../src/models/Identity');
const User = require('../../src/models/User');
const RiderProfile = require('../../src/models/RiderProfile');
const PendingRegistration = require('../../src/models/PendingRegistration');
const { createIdentityWithProfile } = require('../../src/utils/identityRegistry');
const { ensureLegacyRider } = require('../../src/utils/riders');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const { uniqueEmail } = require('./factories');

const PASSWORD = 'P@ssw0rd!';

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
  await PendingRegistration.syncIndexes();
  process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-google-client-id';
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

const register = (email, extra = {}) =>
  request(app).post('/api/auth/register').send({ name: 'Pending Person', email, password: PASSWORD, ...extra });
const verify = (email, otp) => request(app).post('/api/auth/verify-email').send({ email, otp });
const resend = (email) => request(app).post('/api/auth/resend-verification-otp').send({ email });
const login = (email, password = PASSWORD) =>
  request(app).post('/api/auth/login').send({ email, password });

// Pretend the last code went out `ms` ago, so the cooldown has elapsed.
const ageLastSend = (email, ms = 61 * 1000) =>
  PendingRegistration.updateOne({ email }, { lastSentAt: new Date(Date.now() - ms) });

const nothingExistsFor = async (email) => {
  expect(await Identity.findOne({ email })).toBeNull();
  expect(await User.findOne({ email })).toBeNull();
};

describe('register is atomic', () => {
  test('creates only a pending row — no identity, user, rider or session', async () => {
    const email = uniqueEmail('atomic');
    const res = await register(email);

    expect(res.status).toBe(201);
    expect(res.body.requiresVerification).toBe(true);
    expect(res.body.accessToken).toBeUndefined();
    expect(res.body.user).toBeUndefined();
    expect(res.body.resendAvailableInSeconds).toBeGreaterThan(0);
    await nothingExistsFor(email);
    expect(await RiderProfile.countDocuments({ fullName: 'Pending Person' })).toBe(0);

    const pending = await PendingRegistration.findOne({ email }).select('+password');
    expect(pending.expiresAt.getTime()).toBeGreaterThan(Date.now());
    // Never the plain password.
    expect(pending.password).not.toBe(PASSWORD);
    expect(await pending.comparePassword(PASSWORD)).toBe(true);
  });

  test('the pending row carries a TTL index so abandoned sign-ups expire on their own', async () => {
    const indexes = await PendingRegistration.collection.indexes();
    const ttl = indexes.find((index) => index.key.expiresAt === 1);
    expect(ttl).toBeDefined();
    expect(ttl.expireAfterSeconds).toBe(0);
  });

  test('an abandoned sign-up leaves nothing behind once its row has expired', async () => {
    const email = uniqueEmail('abandon');
    await register(email);
    await PendingRegistration.deleteOne({ email }); // what the TTL monitor does at expiresAt

    await nothingExistsFor(email);
    const res = await verify(email, '123456');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REGISTRATION_NOT_FOUND');
    // ...and the person can simply start again.
    expect((await register(email)).status).toBe(201);
  });
});

describe('verify-email promotes the pending row', () => {
  test('creates identity + user + rider (seeded from sign-up), signs in, and removes the pending row', async () => {
    const email = uniqueEmail('promote');
    const reg = await register(email, { category: 'SCHOOL', details: { grade: '7' } });
    const res = await verify(email, reg.body.developmentOtp);

    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.user.isEmailVerified).toBe(true);
    expect(res.body.user.email).toBe(email);

    const identity = await Identity.findOne({ email });
    expect(identity.isEmailVerified).toBe(true);
    const user = await User.findOne({ email });
    expect(String(user.identityId)).toBe(String(identity._id));
    const rider = await RiderProfile.findOne({ accountId: user._id });
    expect(rider.category).toBe('SCHOOL');
    expect(rider.details.get('grade')).toBe('7');
    expect(await PendingRegistration.findOne({ email })).toBeNull();
  });

  test('the password chosen at sign-up works at login (hash carried across, not re-hashed)', async () => {
    const email = uniqueEmail('hash');
    const reg = await register(email);
    await verify(email, reg.body.developmentOtp);

    expect((await login(email)).status).toBe(200);
    expect((await login(email, 'Wr0ng-Password!')).status).toBe(401);
  });

  test('a wrong code is refused and keeps the pending row; the right code then works', async () => {
    const email = uniqueEmail('wrong');
    const reg = await register(email);

    const bad = await verify(email, '000000');
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/invalid otp/i);
    await nothingExistsFor(email);
    expect(await PendingRegistration.findOne({ email })).not.toBeNull();

    expect((await verify(email, reg.body.developmentOtp)).status).toBe(200);
  });

  test('five wrong codes burn the code; a resend gives a working one', async () => {
    const email = uniqueEmail('burn');
    const reg = await register(email);
    for (let i = 0; i < 4; i += 1) expect((await verify(email, '000000')).status).toBe(400);
    expect((await verify(email, '000000')).status).toBe(429);
    // Even the right code no longer works.
    expect((await verify(email, reg.body.developmentOtp)).status).toBe(400);
    await nothingExistsFor(email);

    await ageLastSend(email);
    const fresh = await resend(email);
    expect(fresh.status).toBe(200);
    expect((await verify(email, fresh.body.developmentOtp)).status).toBe(200);
  });

  test('an expired code is refused and nothing is created', async () => {
    const email = uniqueEmail('expired');
    const reg = await register(email);
    await PendingRegistration.updateOne({ email }, { 'emailVerification.expiresAt': new Date(Date.now() - 1000) });

    const res = await verify(email, reg.body.developmentOtp);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('OTP_EXPIRED');
    await nothingExistsFor(email);
  });

  test('a failure creating the rider rolls identity + user back and keeps the pending row', async () => {
    const email = uniqueEmail('rollback-rider');
    const reg = await register(email);

    const spy = jest.spyOn(RiderProfile, 'create').mockRejectedValueOnce(new Error('boom'));
    const res = await verify(email, reg.body.developmentOtp);
    spy.mockRestore();

    expect(res.status).toBe(500);
    await nothingExistsFor(email);
    expect(await PendingRegistration.findOne({ email })).not.toBeNull();

    // Retrying with the same code now succeeds.
    expect((await verify(email, reg.body.developmentOtp)).status).toBe(200);
  });

  test('a failure creating the user profile leaves no identity behind', async () => {
    const email = uniqueEmail('rollback-user');
    const reg = await register(email);

    const spy = jest.spyOn(User, 'create').mockRejectedValueOnce(new Error('boom'));
    const res = await verify(email, reg.body.developmentOtp);
    spy.mockRestore();

    expect(res.status).toBe(500);
    await nothingExistsFor(email);
    expect(await PendingRegistration.findOne({ email })).not.toBeNull();
  });

  test('verifying twice does not create two accounts (the second call is already verified)', async () => {
    const email = uniqueEmail('twice');
    const reg = await register(email);
    expect((await verify(email, reg.body.developmentOtp)).status).toBe(200);

    const again = await verify(email, reg.body.developmentOtp);
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('ALREADY_VERIFIED');
    expect(await User.countDocuments({ email })).toBe(1);
  });
});

describe('re-registering the same email while pending', () => {
  test('inside the cooldown it is a no-op: no new code, nothing overwritten', async () => {
    const email = uniqueEmail('rereg-fast');
    const first = await register(email);
    const second = await register(email, { password: 'Another-P4ss!' });

    expect(second.status).toBe(201);
    expect(second.body.requiresVerification).toBe(true);
    expect(second.body.developmentOtp).toBeUndefined();
    expect(second.body.resendAvailableInSeconds).toBeGreaterThan(0);
    expect(await PendingRegistration.countDocuments({ email })).toBe(1);

    // The first code still works, and the first password is the one that stuck.
    expect((await verify(email, first.body.developmentOtp)).status).toBe(200);
    expect((await login(email)).status).toBe(200);
  });

  test('after the cooldown it replaces the details, issues a new code, and the old code dies', async () => {
    const email = uniqueEmail('rereg-slow');
    const first = await register(email);
    await ageLastSend(email);
    const second = await register(email, { name: 'Renamed Person', password: 'Another-P4ss!' });

    expect(second.status).toBe(201);
    expect(typeof second.body.developmentOtp).toBe('string');
    expect(second.body.developmentOtp).not.toBe(first.body.developmentOtp);
    expect(await PendingRegistration.countDocuments({ email })).toBe(1);

    expect((await verify(email, first.body.developmentOtp)).status).toBe(400);
    expect((await verify(email, second.body.developmentOtp)).status).toBe(200);
    expect((await login(email, 'Another-P4ss!')).status).toBe(200);
    expect((await User.findOne({ email })).name).toBe('Renamed Person');
  });

  test('a verified email still answers 409 EMAIL_IN_USE', async () => {
    const email = uniqueEmail('inuse');
    const reg = await register(email);
    await verify(email, reg.body.developmentOtp);

    const res = await register(email);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EMAIL_IN_USE');
    expect(res.body.canSignIn).toBe(true);
  });
});

describe('login for an unverified sign-up', () => {
  test('the right password gets 403 requiresVerification with the cooldown, and no account is created', async () => {
    const email = uniqueEmail('login-unv');
    await register(email);

    const res = await login(email);
    expect(res.status).toBe(403);
    expect(res.body.requiresVerification).toBe(true);
    expect(res.body.email).toBe(email);
    expect(res.body.resendAvailableInSeconds).toBeGreaterThan(0);
    expect(res.body.accessToken).toBeUndefined();
    await nothingExistsFor(email);
  });

  test('the wrong password is a plain 401, so a stranger learns nothing', async () => {
    const email = uniqueEmail('login-unv-bad');
    await register(email);

    const res = await login(email, 'Wr0ng-Password!');
    expect(res.status).toBe(401);
    expect(res.body.requiresVerification).toBeUndefined();
  });

  test('an unknown email is a plain 401', async () => {
    expect((await login(uniqueEmail('nobody'))).status).toBe(401);
  });

  test('a driver audience is never told about a pending rider sign-up', async () => {
    const email = uniqueEmail('login-aud');
    await register(email);
    const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD, audience: 'driver' });
    expect(res.status).toBe(401);
  });
});

describe('POST /resend-verification-otp', () => {
  test('inside the cooldown it answers 429 RESEND_COOLDOWN with retryAfterSeconds', async () => {
    const email = uniqueEmail('cool');
    await register(email);

    const res = await resend(email);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RESEND_COOLDOWN');
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.body.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(Number(res.headers['retry-after'])).toBe(res.body.retryAfterSeconds);
  });

  test('after the cooldown it sends a new code that replaces the old one', async () => {
    const email = uniqueEmail('resend');
    const first = await register(email);
    await ageLastSend(email);

    const res = await resend(email);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.resendAvailableInSeconds).toBeGreaterThan(0);
    expect(res.body.developmentOtp).not.toBe(first.body.developmentOtp);

    expect((await verify(email, first.body.developmentOtp)).status).toBe(400);
    expect((await verify(email, res.body.developmentOtp)).status).toBe(200);
  });

  test('the cooldown restarts after each resend', async () => {
    const email = uniqueEmail('restart');
    await register(email);
    await ageLastSend(email);
    expect((await resend(email)).status).toBe(200);
    expect((await resend(email)).status).toBe(429);
  });

  test('an already-verified email answers alreadyVerified and sends nothing', async () => {
    const email = uniqueEmail('verified');
    const reg = await register(email);
    await verify(email, reg.body.developmentOtp);

    const res = await resend(email);
    expect(res.status).toBe(200);
    expect(res.body.alreadyVerified).toBe(true);
    expect(res.body.developmentOtp).toBeUndefined();
  });

  test('an unknown email gets the generic reply with no code, and nothing is created', async () => {
    const email = uniqueEmail('ghost');
    const res = await resend(email);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.alreadyVerified).toBeUndefined();
    expect(res.body.developmentOtp).toBeUndefined();
    expect(await PendingRegistration.findOne({ email })).toBeNull();
    await nothingExistsFor(email);
  });
});

describe('unverified accounts left over from before sign-up was atomic', () => {
  const makeLegacy = async (email) => {
    const created = await createIdentityWithProfile({
      email, password: PASSWORD, isEmailVerified: false, role: 'user', fields: { name: 'Legacy Person' }
    });
    await ensureLegacyRider(created.doc);
    return created;
  };

  test('registering again replaces the stale account completely, then follows the pending flow', async () => {
    const email = uniqueEmail('legacy');
    const legacy = await makeLegacy(email);
    expect(await RiderProfile.countDocuments({ accountId: legacy.doc._id })).toBe(1);

    const res = await register(email);
    expect(res.status).toBe(201);
    await nothingExistsFor(email);
    expect(await RiderProfile.countDocuments({ accountId: legacy.doc._id })).toBe(0);
    expect(await PendingRegistration.findOne({ email })).not.toBeNull();

    expect((await verify(email, res.body.developmentOtp)).status).toBe(200);
  });

  test('a legacy unverified account can still log in → verify → resend as before', async () => {
    const email = uniqueEmail('legacy-login');
    await makeLegacy(email);

    const blocked = await login(email);
    expect(blocked.status).toBe(403);
    expect(blocked.body.requiresVerification).toBe(true);

    const sent = await resend(email);
    expect(sent.status).toBe(200);
    expect(typeof sent.body.developmentOtp).toBe('string');
    expect((await resend(email)).status).toBe(429);

    expect((await verify(email, sent.body.developmentOtp)).status).toBe(200);
    expect((await Identity.findOne({ email })).isEmailVerified).toBe(true);
  });

  test('a verified account is never purged by a re-register', async () => {
    const email = uniqueEmail('legacy-keep');
    const created = await createIdentityWithProfile({
      email, password: PASSWORD, isEmailVerified: true, role: 'user', fields: { name: 'Keeper' }
    });
    await ensureLegacyRider(created.doc);

    expect((await register(email)).status).toBe(409);
    expect(await User.findOne({ email })).not.toBeNull();
  });
});

describe('Google sign-in over a pending sign-up', () => {
  test('clears the pending row so it can never promote into a duplicate login', async () => {
    const email = uniqueEmail('google-pending');
    await register(email);

    const spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({ email, email_verified: true, sub: `google-sub-${email}`, name: 'G User' })
    });
    const res = await request(app).post('/api/auth/google').send({ idToken: 'fake-id-token' });
    spy.mockRestore();

    expect(res.status).toBe(200);
    expect(await PendingRegistration.findOne({ email })).toBeNull();
    expect(await User.countDocuments({ email })).toBe(1);
  });
});
