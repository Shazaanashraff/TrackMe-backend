// JWT issuance + the generic token-hashing helper, extracted out of
// authController.js so profileController's switchProfile can issue a token
// pair through the exact same path login does, rather than a second copy of
// this security-sensitive logic that could drift from it.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const accessTokenExpiresIn = process.env.ACCESS_TOKEN_EXPIRES_IN || '15m';
const refreshTokenExpiresIn = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
// Remember me: the session lasts this long from its latest refresh...
const rememberMeIdleExpiresIn = process.env.REMEMBER_ME_IDLE_EXPIRES_IN || '30d';
// ...but never past this, counted from the password sign-in.
const rememberMeMaxExpiresIn = process.env.REMEMBER_ME_MAX_EXPIRES_IN || '90d';

const toMillis = (expiresIn) => {
  const match = String(expiresIn).trim().match(/^(\d+)([smhd])$/i);
  if (!match) return 7 * 24 * 60 * 60 * 1000;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') return value * 1000;
  if (unit === 'm') return value * 60 * 1000;
  if (unit === 'h') return value * 60 * 60 * 1000;
  if (unit === 'd') return value * 24 * 60 * 60 * 1000;

  return 7 * 24 * 60 * 60 * 1000;
};

// Generic — used for refresh tokens, OTP hashes, password-reset tokens, and
// account-setup tokens alike. Never reversed, only compared.
const hashToken = (value) => crypto.createHash('sha256').update(value).digest('hex');

const toSeconds = (expiresIn) => Math.floor(toMillis(expiresIn) / 1000);
const nowSeconds = () => Math.floor(Date.now() / 1000);

// Seconds before a remember-me session that began at `signedInAt` hits its cap.
const rememberMeSecondsLeft = (signedInAt) =>
  signedInAt + toSeconds(rememberMeMaxExpiresIn) - nowSeconds();

// A configured lifetime, shortened to what is left before the cap.
const capLifetime = (expiresIn, secondsLeft) =>
  (toSeconds(expiresIn) <= secondsLeft ? expiresIn : `${secondsLeft}s`);

// Issues an access+refresh pair for a profile document and persists the
// refresh token's hash on it. `user` is any of the four account-profile
// documents (User/Driver/Manager/SuperAdmin) — whichever one is signing in,
// or, for a rider, whichever one is being switched to.
//
// `sv` is the profile's sessionVersion at issue time. `protect` and the socket
// handshake refuse a token whose `sv` no longer matches, which is how revoking
// sessions (utils/sessions.js) takes effect at once. The caller must pass a
// document that was read after any bump, or the new token is stale on arrival.
//
// `rememberMe` picks the long lifetimes. It travels inside the refresh token
// (`rm`, with the sign-in time `si`), so a refresh carries it forward.
//
// `replacing` is the stored hash a refresh is spending. The new token is written
// only if that hash is still stored, so a token works once even when several
// requests present it together (or a revoke lands in between). Returns null
// when it lost.
const issueTokensForUser = async (user, role, { rememberMe = false, signedInAt, replacing } = {}) => {
  const startedAt = signedInAt || nowSeconds();
  let accessLifetime = accessTokenExpiresIn;
  let refreshLifetime = refreshTokenExpiresIn;

  if (rememberMe) {
    const secondsLeft = Math.max(rememberMeSecondsLeft(startedAt), 1);
    accessLifetime = capLifetime(accessTokenExpiresIn, secondsLeft);
    refreshLifetime = capLifetime(rememberMeIdleExpiresIn, secondsLeft);
  }

  const accessToken = jwt.sign({ id: user._id, role, tokenType: 'access', sv: user.sessionVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: accessLifetime
  });

  const refreshToken = jwt.sign({
    id: user._id,
    role,
    tokenType: 'refresh',
    // Without it, two tokens issued in the same second would be identical and
    // "rotating" would hand the spent token straight back.
    jti: crypto.randomUUID(),
    ...(rememberMe ? { rm: true, si: startedAt } : {})
  }, process.env.JWT_SECRET, {
    expiresIn: refreshLifetime
  });

  const session = {
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + toMillis(refreshLifetime))
  };

  if (replacing) {
    const { modifiedCount } = await user.constructor.updateOne(
      { _id: user._id, 'refreshToken.tokenHash': replacing },
      { $set: { refreshToken: session } }
    );
    if (!modifiedCount) return null;
  } else {
    user.refreshToken = session;
    await user.save();
  }

  return {
    accessToken,
    refreshToken,
    accessTokenExpiresIn: accessLifetime,
    refreshTokenExpiresIn: refreshLifetime
  };
};

// Constant-time comparison helper to protect against timing attacks on token hashes
const safeCompare = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

module.exports = {
  accessTokenExpiresIn,
  refreshTokenExpiresIn,
  rememberMeIdleExpiresIn,
  rememberMeMaxExpiresIn,
  rememberMeSecondsLeft,
  toMillis,
  hashToken,
  safeCompare,
  issueTokensForUser
};
