const crypto = require('crypto');
const Identity = require('../models/Identity');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Manager = require('../models/Manager');
const SuperAdmin = require('../models/SuperAdmin');
const RiderProfile = require('../models/RiderProfile');
const HouseholdPlace = require('../models/HouseholdPlace');
const PendingRegistration = require('../models/PendingRegistration');
const { hashToken } = require('./tokens');
const { createIdentityWithProfile } = require('./identityRegistry');
const { ensureLegacyRider } = require('./riders');

// Atomic sign-up: nothing that can sign in exists until the email is verified.
// See models/PendingRegistration.js and docs/modules/AUTH.md §8.

const OTP_EXPIRY_MS = 10 * 60 * 1000;

// Read per call, not at require time, so a test (or an ops change) can move it
// without re-requiring the module.
const resendCooldownMs = () => {
  const raw = process.env.AUTH_RESEND_COOLDOWN_MS;
  const parsed = raw === undefined || raw === '' ? NaN : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60 * 1000;
};

// How long an abandoned sign-up (and its resendable code) survives before Mongo's
// TTL monitor removes it. Much longer than the 10-minute OTP so "login → please
// verify → Resend" keeps working for a returning user, short enough that an
// abandoned email address is freed within the day.
const pendingTtlMs = () => {
  const parsed = Number(process.env.PENDING_REGISTRATION_TTL_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24 * 60 * 60 * 1000;
};

// Whole seconds before another code may be sent, 0 when one may go now.
const cooldownRemainingSeconds = (lastSentAt, now = Date.now()) => {
  if (!lastSentAt) return 0;
  const remainingMs = new Date(lastSentAt).getTime() + resendCooldownMs() - now;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
};

const generateOtp = () => String(crypto.randomInt(100000, 1000000));

// The verification state for a freshly generated code.
const otpState = (otp) => ({
  otpHash: hashToken(otp),
  expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
  attempts: 0
});

// Create the pending row, or replace the one already there for this email (the
// newest submission wins — nobody has proved they own the address yet, and it is
// what makes "register again" a valid way to get a fresh code). Returns the
// document and the plain OTP, which the caller emails and must not store.
const upsertPendingRegistration = async ({ email, name, password, category, details }) => {
  const otp = generateOtp();
  const now = new Date();
  const doc = (await PendingRegistration.findOne({ email })) || new PendingRegistration({ email });

  doc.name = name;
  doc.password = password;
  doc.category = category || null;
  doc.details = details && Object.keys(details).length ? details : undefined;
  doc.emailVerification = otpState(otp);
  doc.lastSentAt = now;
  doc.expiresAt = new Date(now.getTime() + pendingTtlMs());
  await doc.save();

  return { doc, otp };
};

// Issue a replacement code for an existing pending row.
const rotatePendingOtp = async (doc) => {
  const otp = generateOtp();
  const now = new Date();
  doc.emailVerification = otpState(otp);
  doc.lastSentAt = now;
  doc.expiresAt = new Date(now.getTime() + pendingTtlMs());
  await doc.save();
  return otp;
};

// An unverified rider login created before sign-up became atomic: an Identity +
// User + RiderProfile that has never been used. It proves nothing about who owns
// the address, exactly like a pending row, so a new registration may replace it.
// Anything with a Google link, a verified flag, or any role beyond one rider is not
// this and is never touched.
const isStaleUnverifiedRider = (identity, profileRoles) =>
  !identity.isEmailVerified &&
  !identity.googleId &&
  profileRoles.length === 1 &&
  profileRoles[0] === 'user';

// Remove an unverified legacy rider completely: profile(s), the rider row (and its
// avatar), household places, and the login. Order is children first so a crash
// part-way leaves a still-purgeable parent rather than an orphaned child.
const purgeUnverifiedRider = async (identity) => {
  const users = await User.find({ identityId: identity._id }).select('_id');
  const userIds = users.map((u) => u._id);

  if (userIds.length) {
    await RiderProfile.deleteMany({ accountId: { $in: userIds } });
    await HouseholdPlace.deleteMany({ accountId: { $in: userIds } });
    await User.deleteMany({ _id: { $in: userIds } });
  }
  await Identity.deleteOne({ _id: identity._id });
  return { users: userIds.length };
};

// One-off / periodic sweep for unverified rider accounts left by the pre-atomic
// sign-up that nobody ever finished. Same safety rule as the lazy purge in
// `register` (unverified, no Google link, exactly one rider profile), plus an age
// floor so a sign-up that is still in progress is never swept. `dryRun` (the
// default) only reports. See scripts/purge-unverified-riders.js.
const purgeStaleUnverifiedRiders = async ({ olderThanMs = 24 * 60 * 60 * 1000, dryRun = true } = {}) => {
  const cutoff = new Date(Date.now() - olderThanMs);
  const candidates = await Identity.find({
    isEmailVerified: false,
    googleId: null,
    isProvisional: { $ne: true },
    createdAt: { $lt: cutoff }
  }).select('_id email');

  const swept = [];
  for (const identity of candidates) {
    const households = await User.find({ identityId: identity._id }).select('profileKind');
    const hasOtherRoles = await Promise.all(
      [Driver, Manager, SuperAdmin].map((model) => model.exists({ identityId: identity._id }))
    );
    const onlyOneRider = households.length === 1 && households[0].profileKind !== 'MANAGED';
    if (!onlyOneRider || hasOtherRoles.some(Boolean)) continue;

    if (!dryRun) await purgeUnverifiedRider(identity);
    swept.push(identity.email);
  }
  return { dryRun, count: swept.length, emails: swept };
};

// Turn a verified pending row into the real account. Rolls back whatever it wrote
// if any step fails, leaving the pending row so the person can simply try again.
const promotePendingRegistration = async (pendingWithPassword) => {
  let created = null;
  try {
    created = await createIdentityWithProfile({
      email: pendingWithPassword.email,
      password: pendingWithPassword.password,
      passwordAlreadyHashed: true,
      isEmailVerified: true,
      role: 'user',
      fields: { name: pendingWithPassword.name }
    });
    await ensureLegacyRider(created.doc, {
      category: pendingWithPassword.category,
      details: pendingWithPassword.details
    });
  } catch (error) {
    if (created) {
      await RiderProfile.deleteMany({ accountId: created.doc._id });
      await User.deleteOne({ _id: created.doc._id });
      await Identity.deleteOne({ _id: created.identity._id });
    }
    throw error;
  }

  await PendingRegistration.deleteOne({ _id: pendingWithPassword._id });
  return created;
};

module.exports = {
  OTP_EXPIRY_MS,
  resendCooldownMs,
  pendingTtlMs,
  cooldownRemainingSeconds,
  generateOtp,
  otpState,
  upsertPendingRegistration,
  rotatePendingOtp,
  isStaleUnverifiedRider,
  purgeUnverifiedRider,
  purgeStaleUnverifiedRiders,
  promotePendingRegistration
};
