const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/server');
const Manager = require('../../src/models/Manager');
const Driver = require('../../src/models/Driver');
const Vehicle = require('../../src/models/Vehicle');
const ManagerVehicleRequest = require('../../src/models/ManagerVehicleRequest');
const { hashToken } = require('../../src/utils/tokens');
const { connectTestDb, clearTestDb, closeTestDb } = require('./db');
const {
  createManager, createDriver, createSuperAdmin, authHeader
} = require('./factories');

// Issue web-admin #143: how long a session lasts, what Remember me changes, and
// everything that has to end one.

const DAY = 24 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const signIn = (account, extra = {}) =>
  request(app)
    .post('/api/auth/login')
    .send({ email: account.email, password: account.password, ...extra });

const refresh = (refreshToken) =>
  request(app).post('/api/auth/refresh-token').send({ refreshToken });

const lifetimeOf = (token) => {
  const { exp, iat } = jwt.decode(token);
  return exp - iat;
};

const newManager = () => createManager({ signIn: false });

// A remember-me refresh token whose password sign-in happened `age` seconds ago,
// stored on the profile as if the server had issued it.
const plantRememberedSession = async (managerId, age) => {
  const token = jwt.sign(
    { id: managerId, role: 'admin', tokenType: 'refresh', rm: true, si: nowSeconds() - age },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
  await Manager.updateOne(
    { _id: managerId },
    { $set: { refreshToken: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } } }
  );
  return token;
};

beforeAll(async () => {
  await connectTestDb();
  await clearTestDb();
});

afterAll(async () => {
  await clearTestDb();
  await closeTestDb();
});

describe('session length at sign-in', () => {
  it('gives a remember-me session the 30 day window', async () => {
    const res = await signIn(await newManager(), { rememberMe: true });

    expect(res.status).toBe(200);
    expect(lifetimeOf(res.body.refreshToken)).toBe(30 * DAY);
    expect(res.body.refreshTokenExpiresIn).toBe('30d');
    expect(lifetimeOf(res.body.accessToken)).toBeLessThan(30 * DAY);
  });

  it.each([
    ['is not sent', {}],
    ['is false', { rememberMe: false }],
    ['is a string rather than a boolean', { rememberMe: 'true' }]
  ])('keeps the short session when rememberMe %s', async (_label, extra) => {
    const res = await signIn(await newManager(), extra);

    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.refreshToken).rm).toBeUndefined();
    expect(lifetimeOf(res.body.refreshToken)).toBeLessThan(30 * DAY);
  });
});

describe('remember-me sliding window and absolute cap', () => {
  it('stays remembered across a refresh, counting from the original sign-in', async () => {
    const first = (await signIn(await newManager(), { rememberMe: true })).body.refreshToken;

    const res = await refresh(first);

    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.refreshToken)).toMatchObject({ rm: true, si: jwt.decode(first).si });
    expect(lifetimeOf(res.body.refreshToken)).toBe(30 * DAY);
  });

  it('never extends a session past 90 days from the password sign-in', async () => {
    const manager = await newManager();
    const old = await plantRememberedSession(manager.id, 85 * DAY);

    const res = await refresh(old);

    expect(res.status).toBe(200);
    const remaining = jwt.decode(res.body.refreshToken).exp - nowSeconds();
    expect(remaining).toBeLessThanOrEqual(5 * DAY);
    expect(remaining).toBeGreaterThan(5 * DAY - 60);
  });

  it('does not let the access token outlive the cap either', async () => {
    const manager = await newManager();
    const old = await plantRememberedSession(manager.id, 90 * DAY - 30);

    const res = await refresh(old);

    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.accessToken).exp - nowSeconds()).toBeLessThanOrEqual(30);
  });

  it('asks for the password again once the cap has passed', async () => {
    const manager = await newManager();
    const old = await plantRememberedSession(manager.id, 90 * DAY + 1);

    const res = await refresh(old);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Session expired. Please sign in again.');
  });

  it('refuses a session left idle past its stored expiry', async () => {
    const manager = await newManager();
    const token = (await signIn(manager, { rememberMe: true })).body.refreshToken;
    await Manager.updateOne({ _id: manager.id }, { $set: { 'refreshToken.expiresAt': new Date(Date.now() - 1000) } });

    expect((await refresh(token)).status).toBe(401);
  });
});

describe('refresh tokens are single use', () => {
  it('replaces the token, even within the same second, and refuses the old one', async () => {
    const first = (await signIn(await newManager(), { rememberMe: true })).body.refreshToken;

    const rotated = await refresh(first);

    expect(rotated.body.refreshToken).not.toBe(first);
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(rotated.body.refreshToken)).status).toBe(200);
  });

  it('lets only one of several simultaneous uses succeed', async () => {
    const token = (await signIn(await newManager(), { rememberMe: true })).body.refreshToken;

    const results = await Promise.all([refresh(token), refresh(token), refresh(token)]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 401, 401]);
    const winner = results.find((res) => res.status === 200);
    expect((await refresh(winner.body.refreshToken)).status).toBe(200);
  });
});

describe('what ends a session', () => {
  it('logout', async () => {
    const { body } = await signIn(await newManager(), { rememberMe: true });

    await request(app).post('/api/auth/logout').set(...authHeader(body.accessToken)).expect(200);

    expect((await refresh(body.refreshToken)).status).toBe(401);
  });

  it('deactivation, and reactivating does not bring the session back', async () => {
    const manager = await newManager();
    const admin = await createSuperAdmin();
    const token = (await signIn(manager, { rememberMe: true })).body.refreshToken;
    const setActive = (isActive) =>
      request(app)
        .patch(`/api/super-admin/managers/${manager.id}/status`)
        .set(...authHeader(admin.token))
        .send({ isActive })
        .expect(200);

    await setActive(false);
    expect((await refresh(token)).status).toBe(401);

    await setActive(true);
    expect((await refresh(token)).status).toBe(401);
  });

  it('an account switched off without going through the app', async () => {
    const manager = await newManager();
    const token = (await signIn(manager, { rememberMe: true })).body.refreshToken;
    await Manager.updateOne({ _id: manager.id }, { $set: { isActive: false } });

    const res = await refresh(token);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Account has been deactivated. Contact super admin.');
  });

  it('a manager resetting their driver\'s password', async () => {
    const manager = await createManager();
    const driver = await createDriver({ signIn: false, fields: { managerId: manager.id } });
    const token = (await signIn(driver, { audience: 'driver' })).body.refreshToken;

    await request(app)
      .put(`/api/manager/drivers/${driver.id}/password`)
      .set(...authHeader(manager.token))
      .send({ password: 'BrandNewPass1!' })
      .expect(200);

    expect((await refresh(token)).status).toBe(401);
  });

  it('but not an unrelated change to the account', async () => {
    const manager = await newManager();
    const token = (await signIn(manager, { rememberMe: true })).body.refreshToken;
    const doc = await Manager.findById(manager.id);
    doc.name = 'Renamed Manager';
    await doc.save();

    expect((await refresh(token)).status).toBe(200);
  });

  it('approval of a vehicle removal, which switches the driver off', async () => {
    const manager = await newManager();
    const admin = await createSuperAdmin();
    const driver = await createDriver({ signIn: false, fields: { managerId: manager.id } });
    const token = (await signIn(driver, { audience: 'driver' })).body.refreshToken;
    const stamp = Date.now();
    await Vehicle.create({
      vehicleId: `SESS-${stamp}`,
      vehicleName: 'Shuttle',
      registrationNumber: `SESS-REG-${stamp}`,
      numberPlate: `SESS-NP-${stamp}`,
      routeId: 'R-1',
      driverId: driver.id,
      managerId: manager.id
    });
    const removal = await ManagerVehicleRequest.create({
      type: 'DELETE_VEHICLE', managerId: manager.id, vehicleId: `SESS-${stamp}`
    });

    await request(app)
      .patch(`/api/super-admin/vehicle-requests/${removal._id}/review`)
      .set(...authHeader(admin.token))
      .send({ decision: 'APPROVE' })
      .expect(200);

    expect((await Driver.findById(driver.id)).isActive).toBe(false);
    const stored = await Driver.findById(driver.id).select('+refreshToken.tokenHash');
    expect(stored.refreshToken.tokenHash).toBeNull();
    expect((await refresh(token)).status).toBe(401);
  });
});
