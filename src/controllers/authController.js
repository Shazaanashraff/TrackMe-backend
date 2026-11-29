const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { sendMail } = require('../utils/mailer');
const { OAuth2Client } = require('google-auth-library');
const Manager = require('../models/Manager');
const { findAccountById, findAccountByDriverCode, modelForRole } = require('../utils/accountRegistry');
const {
  accessTokenExpiresIn,
  refreshTokenExpiresIn,
  hashToken,
  safeCompare,
  rememberMeSecondsLeft,
  issueTokensForUser
} = require('../utils/tokens');
const { userPayload, hydrateIdentity } = require('../utils/accountPayload');
const {
  findIdentityByEmail,
  findProfilesForIdentity,
  rolesForIdentity,
  resolveProfileForAudience,
  hasSuperAdminProfile,
  attachProfile,
  createIdentityWithProfile,
  selectRoleForAudience,
  VALID_AUDIENCES
} = require('../utils/identityRegistry');
const { sendPasswordResetOtpEmail } = require('../utils/passwordReset');
const { looksLikeDriverCode, normalizeDriverCode } = require('../utils/driverCode');
const { validateSignupDetails } = require('../utils/enrollmentSchema');
const { ensureLegacyRider } = require('../utils/riders');
const { revokeSessions } = require('../utils/sessions');
const accountDeletion = require('../services/accountDeletion');
const { formatWhen } = require('../utils/accountEmails');

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// --- Identity rollout flags (see docs/modules/AUTH.md) ---
//
// While ALLOW_SHARED_IDENTITY is off, an email may still only hold one role: the
// behaviour is bit-for-bit what it was before the identity model landed. Turn it on
// only after every app has shipped its role gate, otherwise an old rider-app build
// (which sends no `audience`) could be handed a driver session for someone who is
// both — the legacy fallback prefers the higher-privilege role.
const ALLOW_SHARED_IDENTITY = process.env.ALLOW_SHARED_IDENTITY === 'true';
// Once every client sends an `audience`, flip this to stop honouring the legacy
// first-match fallback at all.
const AUTH_REQUIRE_AUDIENCE = process.env.AUTH_REQUIRE_AUDIENCE === 'true';

// Which app is asking. Absent (old build) ⇒ null ⇒ legacy first-match precedence.
const readAudience = (req) => {
  const raw = String(req.body?.audience || '').trim().toLowerCase();
  if (!raw) return null;
  return VALID_AUDIENCES.includes(raw) ? raw : undefined; // undefined = invalid
};

// Echoing an OTP in the response body is a dev/test convenience with no email
// provider — it must never fire from a bare misconfiguration (NODE_ENV unset in a
// staging/prod-like deploy), so it needs an explicit opt-in on top of the
// non-production check, not the absence of a production flag alone.
const shouldEchoDevOtp = () =>
  process.env.ENABLE_DEV_OTP_ECHO === 'true' && process.env.NODE_ENV !== 'production';

// Password reset enables full account takeover if intercepted, so its OTP window
// is shorter than email verification's — a defense-in-depth control on top of the
// attempt lockout (see verifyPasswordResetOtp).
const PASSWORD_RESET_OTP_EXPIRY_MS = 5 * 60 * 1000;
const EMAIL_VERIFICATION_OTP_EXPIRY_MS = 10 * 60 * 1000;

const sendVerificationEmail = async (to, otp) => {
  return sendMail({
    to,
    subject: 'Verify your Pingo account',
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 500px; margin: 0 auto; padding: 20px; }
          .header { margin-bottom: 30px; }
          .code-box { background: #f5f5f5; padding: 15px; border-left: 3px solid #333; margin: 20px 0; }
          .code { font-size: 24px; font-weight: bold; letter-spacing: 2px; font-family: monospace; }
          .footer { color: #666; font-size: 12px; margin-top: 30px; border-top: 1px solid #eee; padding-top: 20px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <p>Welcome to Pingo! Please verify your email address to finish setting up your account.</p>
          </div>

          <p>Use this code to verify your email (valid for 10 minutes):</p>

          <div class="code-box">
            <div class="code">${otp}</div>
          </div>

          <p><strong>Or copy and paste this code in the verification screen.</strong></p>

          <div class="footer">
            <p>Did not create a Pingo account? You can safely ignore this email.</p>
            <p>Pingo © 2026</p>
          </div>
        </div>
      </body>
      </html>
    `
  }, 'sendVerificationEmail');
};

// Email verification is only enforced for riders. Every other role is created by an
// admin (a manager provisioning a driver, a super-admin adding a manager), which
// vouches for the address. Enforcing it for them would also mean that attaching a
// driver profile to an unverified rider identity had to silently mark that rider
// verified — which would be a real hole.
const requiresEmailVerification = (role) => role === 'user';

// Signing in after the deletion grace period purges the account on the spot
// (services/accountDeletion.js) and answers with this, so nobody is handed back
// an account they asked to delete.
const ACCOUNT_DELETED_RESPONSE = {
  success: false,
  code: 'ACCOUNT_DELETED',
  message: 'This account was deleted. You can create a new account with this email.'
};

// End the session on EVERY profile this person holds. Used when the password
// changes: the password is now identity-wide, so leaving another app's session alive
// after a reset would defeat the point of the reset. See utils/sessions.js.
const revokeAllSessions = (identityId, io) => revokeSessions(identityId, { io });

const PHONE_NUMBER_REGEX = /^[0-9+()\-\s]{7,20}$/;

// Profile pictures are stored inline as base64 data URLs. Cap the decoded size so a
// single document can't bloat the collection; ~2 MB of image is plenty for an avatar.
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_DATA_URL_REGEX = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

// Returns the decoded byte length of a base64 string without allocating a Buffer copy.
const base64ByteLength = (b64) => {
  const len = b64.length;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return (len * 3) / 4 - padding;
};

// @desc    Register new user
// @route   POST /api/auth/register
exports.register = async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    // The category the rider picked while creating the account, plus whatever that
    // category asks for (a school's grade). Optional, so a client released before
    // this shipped still registers; the app collects it on first launch instead.
    const signup = validateSignupDetails(req.body?.category, req.body?.details);
    if (!signup.valid) {
      return res.status(400).json({
        success: false,
        message: 'Complete the details for the category you picked',
        errors: signup.errors
      });
    }
    const riderSeed = { category: signup.category, details: signup.values };

    const derivedName = (name && name.trim()) || normalizedEmail.split('@')[0];
    let existingIdentity = await findIdentityByEmail(normalizedEmail, { select: '+password' });

    // An account waiting to be deleted keeps its email until it is purged: the
    // owner can still keep it by signing in. Once the grace period is over it is
    // purged here, and the sign-up carries on as if the email were new.
    if (existingIdentity) {
      const primary = await accountDeletion.findPrimary(existingIdentity._id);
      if (primary?.deletion?.purgeAt) {
        if (!accountDeletion.isDue(primary)) {
          return res.status(409).json({
            success: false,
            code: 'ACCOUNT_PENDING_DELETION',
            purgeAt: primary.deletion.purgeAt,
            message: `This email has an account that will be deleted on ${formatWhen(primary.deletion.purgeAt)}. Sign in to keep it, or try again after that.`
          });
        }
        await accountDeletion.purgeAccount(primary);
        existingIdentity = await findIdentityByEmail(normalizedEmail, { select: '+password' });
      }
    }

    if (existingIdentity) {
      const passwordMatches = await existingIdentity.comparePassword(password);
      const profiles = await findProfilesForIdentity(existingIdentity._id);
      const roles = profiles.map((p) => p.role);
      const riderProfile = profiles.find((p) => p.role === 'user');

      // A super-admin login never takes on another role, and never advertises that it
      // exists by offering a sign-in shortcut.
      if (roles.includes('super-admin')) {
        return res.status(409).json({
          success: false,
          code: 'EMAIL_IN_USE',
          canSignIn: false,
          message: 'Email already registered'
        });
      }

      // Already a rider — nothing to create. Offer the shortcut only when they proved
      // they know the password, so this never confirms a password to a stranger.
      if (riderProfile) {
        return res.status(409).json({
          success: false,
          code: 'EMAIL_IN_USE',
          canSignIn: passwordMatches,
          message: passwordMatches ? 'Account already registered' : 'Email already registered'
        });
      }

      // This person exists (as a driver or a manager) but has no rider profile. With
      // the correct password they have proved the login is theirs, so give them the
      // passenger side of the app — this is the "I drive, and I also want to ride" path.
      if (passwordMatches && ALLOW_SHARED_IDENTITY) {
        const { doc: newRider } = await attachProfile({
          identityId: existingIdentity._id,
          role: 'user',
          fields: { name: derivedName }
        });
        await ensureLegacyRider(newRider, riderSeed);

        const tokens = await issueTokensForUser(newRider, 'user');
        return res.status(200).json({
          success: true,
          message: 'Passenger access added to your existing TrackMe account',
          attachedToExistingIdentity: true,
          ...tokens,
          user: userPayload(newRider, 'user', existingIdentity)
        });
      }

      return res.status(409).json({
        success: false,
        code: 'EMAIL_IN_USE',
        canSignIn: false,
        message: 'Email already registered'
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashToken(otp);

    const { identity, doc: user } = await createIdentityWithProfile({
      email: normalizedEmail,
      password,
      isEmailVerified: false,
      role: 'user',
      fields: { name: derivedName }
    });
    // Seeded here rather than lazily on the first GET /api/riders, so the category
    // answered at signup is on the rider before anything can read it.
    await ensureLegacyRider(user, riderSeed);

    identity.emailVerification = {
      otpHash,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_OTP_EXPIRY_MS),
      attempts: 0
    };
    await identity.save();

    let emailSent = false;
    try {
      emailSent = await sendVerificationEmail(normalizedEmail, otp);
    } catch (mailError) {
      emailSent = false;
    }

    const response = {
      success: true,
      message: emailSent
        ? 'Registration successful. Please verify your email with OTP.'
        : 'Registration successful. Email service unavailable, use development OTP.',
      requiresVerification: true,
      email: normalizedEmail,
      user: userPayload(user, 'user', identity)
    };

    if (!emailSent && shouldEchoDevOtp()) {
      response.developmentOtp = otp;
    }

    res.status(201).json(response);
  } catch (error) {
    next(error);
  }
};

// @desc    Verify user email with OTP
// @route   POST /api/auth/verify-email
exports.verifyEmail = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    const identity = await findIdentityByEmail(normalizedEmail, {
      select: '+emailVerification.otpHash +emailVerification.expiresAt +emailVerification.attempts'
    });
    if (!identity) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (identity.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: 'Email already verified'
      });
    }

    if (!identity.emailVerification?.otpHash || !identity.emailVerification?.expiresAt) {
      return res.status(400).json({
        success: false,
        message: 'Verification OTP is not available. Please register again.'
      });
    }

    if (identity.emailVerification.expiresAt.getTime() < Date.now()) {
      return res.status(400).json({
        success: false,
        message: 'OTP expired. Please request a new verification code.'
      });
    }

    const MAX_VERIFY_ATTEMPTS = 5;
    if ((identity.emailVerification.attempts || 0) >= MAX_VERIFY_ATTEMPTS) {
      identity.emailVerification = { otpHash: null, expiresAt: null, attempts: 0 };
      await identity.save();
      return res.status(429).json({
        success: false,
        message: 'Too many failed attempts. Please request a new verification code.'
      });
    }

    if (!safeCompare(hashToken(otp), identity.emailVerification.otpHash)) {
      const attempts = (identity.emailVerification.attempts || 0) + 1;
      if (attempts >= MAX_VERIFY_ATTEMPTS) {
        identity.emailVerification = { otpHash: null, expiresAt: null, attempts: 0 };
        await identity.save();
        return res.status(429).json({
          success: false,
          message: 'Too many failed attempts. Please request a new verification code.'
        });
      }
      identity.emailVerification.attempts = attempts;
      await identity.save();
      return res.status(400).json({
        success: false,
        message: `Invalid OTP code. ${MAX_VERIFY_ATTEMPTS - attempts} attempt(s) remaining.`
      });
    }

    // Verification is a property of the person, so it covers every role they hold.
    identity.isEmailVerified = true;
    identity.emailVerification = { otpHash: null, expiresAt: null, attempts: 0 };
    await identity.save();

    // Only riders ever reach this endpoint (every other role is admin-provisioned and
    // pre-verified), but resolve by audience anyway rather than assuming.
    const profile = await resolveProfileForAudience(identity._id, readAudience(req) || 'user');
    if (!profile) {
      return res.status(403).json({
        success: false,
        code: 'NO_PROFILE_FOR_APP',
        message: 'This login has no account for this app'
      });
    }

    const tokens = await issueTokensForUser(profile.doc, profile.role);

    res.status(200).json({
      success: true,
      message: 'Email verified successfully',
      ...tokens,
      user: userPayload(profile.doc, profile.role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Login user
// @route   POST /api/auth/login
exports.login = async (req, res, next) => {
  try {
    // Drivers sign in with either their driver code or an email, so the field is
    // an identifier. `email` is still accepted for every existing caller.
    const { email, identifier, password } = req.body;
    // Only a real boolean asks for the long session; apps that send nothing keep the short one.
    const rememberMe = req.body.rememberMe === true;
    const rawIdentifier = String(identifier ?? email ?? '').trim();
    const isDriverCode = looksLikeDriverCode(rawIdentifier);
    const normalizedIdentifier = isDriverCode
      ? normalizeDriverCode(rawIdentifier)
      : rawIdentifier.toLowerCase();

    if (!normalizedIdentifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide an email or driver ID and a password'
      });
    }

    const badCredentials = isDriverCode
      ? 'Invalid driver ID or password'
      : 'Invalid email or password';

    // Driver-code sign-in bypasses the Identity system entirely: the driver code
    // and password live directly on the Driver document, since a driver may have
    // no email at all. See accountFields.js / docs/modules/AUTH.md.
    if (isDriverCode) {
      const account = await findAccountByDriverCode(normalizedIdentifier, { select: '+password' });
      if (!account) {
        return res.status(401).json({ success: false, message: badCredentials });
      }
      const { doc: user, role } = account;

      const isMatch = await user.comparePassword(password);
      if (!isMatch) {
        return res.status(401).json({ success: false, message: badCredentials });
      }

      if (user.isActive === false) {
        return res.status(403).json({
          success: false,
          message: 'Account has been deactivated. Contact super admin.'
        });
      }

      const tokens = await issueTokensForUser(user, role, { rememberMe });

      return res.status(200).json({
        success: true,
        message: 'Login successful',
        ...tokens,
        user: userPayload(user, role)
      });
    }

    const audience = readAudience(req);
    if (audience === undefined) {
      return res.status(400).json({ success: false, message: 'Unknown audience' });
    }
    if (AUTH_REQUIRE_AUDIENCE && !audience) {
      return res.status(400).json({ success: false, message: 'audience is required' });
    }

    const identity = await findIdentityByEmail(normalizedIdentifier, { select: '+password' });

    if (!identity) {
      return res.status(401).json({
        success: false,
        message: badCredentials
      });
    }

    if (!identity.password) {
      return res.status(400).json({
        success: false,
        message: 'This account uses Google Sign-In. Please continue with Google.'
      });
    }

    // Password is checked against the Identity — once, for whichever app is asking.
    const isMatch = await identity.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: badCredentials
      });
    }

    const profile = await resolveProfileForAudience(identity._id, audience);
    if (!profile) {
      // Deliberately distinct from a bad password: this login is valid, it just has no
      // profile for this app ("you have no driver account"). Only reachable after the
      // password check, so it leaks nothing to someone who is guessing.
      return res.status(403).json({
        success: false,
        code: 'NO_PROFILE_FOR_APP',
        message: 'This login has no account for this app'
      });
    }
    const { doc: user, role } = profile;

    if (role === 'user' && accountDeletion.isDue(user)) {
      await accountDeletion.purgeAccount(user);
      return res.status(410).json(ACCOUNT_DELETED_RESPONSE);
    }

    // Per-role deactivation: switching off someone's driver profile must leave their
    // rider login working, so this is checked on the profile, not the identity.
    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Account has been deactivated. Contact super admin.'
      });
    }

    if (!identity.isEmailVerified && requiresEmailVerification(role)) {
      return res.status(403).json({
        success: false,
        message: 'Please verify your email before logging in',
        requiresVerification: true,
        email: user.email
      });
    }

    // The person has now used this login themselves, so it stops being an
    // admin-provisioned placeholder and admins can no longer overwrite its password.
    if (identity.isProvisional) {
      identity.isProvisional = false;
      await identity.save();
    }

    const tokens = await issueTokensForUser(user, role, { rememberMe });

    res.status(200).json({
      success: true,
      message: 'Login successful',
      ...tokens,
      user: userPayload(user, role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Sign in with Google idToken
// @route   POST /api/auth/google
exports.googleSignIn = async (req, res, next) => {
  try {
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({
        success: false,
        message: 'Google auth is not configured on server'
      });
    }

    const { idToken } = req.body;

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID
    });

    const payload = ticket.getPayload();
    const email = payload?.email?.toLowerCase();

    if (!email || !payload?.email_verified) {
      return res.status(401).json({
        success: false,
        message: 'Google account email is not verified'
      });
    }

    const audience = readAudience(req);
    if (audience === undefined) {
      return res.status(400).json({ success: false, message: 'Unknown audience' });
    }
    const derivedName = payload.name || email.split('@')[0];

    let identity = await findIdentityByEmail(email, { select: '+password' });
    let profile;

    if (!identity) {
      // Google gives us a verified address, so the new identity starts verified.
      const created = await createIdentityWithProfile({
        email,
        googleId: payload.sub,
        isEmailVerified: true,
        role: 'user',
        fields: { name: derivedName, googleId: payload.sub }
      });
      identity = created.identity;
      profile = { doc: created.doc, role: created.role };
    } else {
      // Never let Google sign-in reach a super-admin login.
      if (await hasSuperAdminProfile(identity._id)) {
        return res.status(403).json({
          success: false,
          code: 'SUPER_ADMIN_ISOLATED',
          message: 'This email belongs to a super-admin account. Sign in with a password.'
        });
      }

      if (!identity.googleId) identity.googleId = payload.sub;
      if (!identity.isEmailVerified) identity.isEmailVerified = true;
      await identity.save();

      profile = await resolveProfileForAudience(identity._id, audience || 'user');

      // Only the passenger app may create a profile on the fly. A driver or manager
      // profile is always provisioned by an admin, so Google sign-in must not mint one.
      if (!profile) {
        const wantsRider = !audience || selectRoleForAudience(['user'], audience) === 'user';
        // A login that holds no profile at all (a sign-up that stopped after creating the
        // Identity) shares nothing with anyone, so it is simply finished here rather than
        // refused. Only a login that already belongs to another role needs the sharing flag.
        const holdsAnyProfile = (await rolesForIdentity(identity._id)).length > 0;
        if (!wantsRider || (holdsAnyProfile && !ALLOW_SHARED_IDENTITY)) {
          return res.status(403).json({
            success: false,
            code: 'NO_PROFILE_FOR_APP',
            message: 'This login has no account for this app'
          });
        }

        const attached = await attachProfile({
          identityId: identity._id,
          role: 'user',
          fields: { name: derivedName, googleId: payload.sub }
        });
        profile = { doc: attached.doc, role: attached.role };
      }

      if (!profile.doc.name && derivedName) {
        profile.doc.name = derivedName;
        await profile.doc.save();
      }
    }

    if (profile.role === 'user' && accountDeletion.isDue(profile.doc)) {
      await accountDeletion.purgeAccount(profile.doc);
      return res.status(410).json(ACCOUNT_DELETED_RESPONSE);
    }

    if (profile.doc.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Account has been deactivated. Contact super admin.'
      });
    }

    if (identity.isProvisional) {
      identity.isProvisional = false;
      await identity.save();
    }

    const tokens = await issueTokensForUser(profile.doc, profile.role);

    res.status(200).json({
      success: true,
      message: 'Google sign-in successful',
      ...tokens,
      user: userPayload(profile.doc, profile.role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Refresh access token
// @route   POST /api/auth/refresh-token
exports.refreshAccessToken = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    if (decoded.tokenType !== 'refresh') {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token type'
      });
    }

    const account = await findAccountById(decoded.id, decoded.role, {
      select: '+refreshToken.tokenHash +refreshToken.expiresAt'
    });
    if (!account || !account.doc.refreshToken?.tokenHash) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token'
      });
    }
    const { doc: user, role } = account;

    if (user.refreshToken.expiresAt && user.refreshToken.expiresAt.getTime() < Date.now()) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token expired'
      });
    }

    if (!safeCompare(hashToken(refreshToken), user.refreshToken.tokenHash)) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token'
      });
    }

    // Deactivating through the app clears the stored token. This also covers an
    // account switched off any other way.
    if (user.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Account has been deactivated. Contact super admin.'
      });
    }

    const rememberMe = decoded.rm === true;
    if (rememberMe && rememberMeSecondsLeft(decoded.si) <= 0) {
      return res.status(401).json({
        success: false,
        message: 'Session expired. Please sign in again.'
      });
    }

    const tokens = await issueTokensForUser(user, role, {
      rememberMe,
      signedInAt: decoded.si,
      replacing: user.refreshToken.tokenHash
    });
    // Another request spent this token, or it was revoked, since we read it.
    if (!tokens) {
      return res.status(401).json({
        success: false,
        message: 'Invalid refresh token'
      });
    }
    const identity = await hydrateIdentity(user);

    res.status(200).json({
      success: true,
      message: 'Token refreshed successfully',
      ...tokens,
      user: userPayload(user, role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Logout user and invalidate refresh token
// @route   POST /api/auth/logout
exports.logout = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const account = await findAccountById(req.user._id, req.user.role, {
      select: '+refreshToken.tokenHash +refreshToken.expiresAt'
    });
    if (account) {
      account.doc.refreshToken = {
        tokenHash: null,
        expiresAt: null
      };
      await account.doc.save();
    }

    res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Request forgot-password OTP
// @route   POST /api/auth/forgot-password/request-otp
exports.requestPasswordResetOtp = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();

    const identity = await findIdentityByEmail(normalizedEmail, {
      select: '+passwordReset.otpHash +passwordReset.expiresAt +passwordReset.resetTokenHash +passwordReset.resetTokenExpiresAt'
    });

    const genericSuccess = {
      success: true,
      message: 'If this email is registered, an OTP has been sent.'
    };

    if (!identity) {
      return res.status(200).json(genericSuccess);
    }

    // The password is identity-wide, so a reset is only pointless if the person has no
    // usable role left at all — one deactivated role must not block it.
    const profiles = await findProfilesForIdentity(identity._id);
    if (!profiles.some((p) => p.doc.isActive !== false)) {
      return res.status(200).json(genericSuccess);
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    identity.passwordReset = {
      otpHash: hashToken(otp),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_OTP_EXPIRY_MS),
      attempts: 0,
      resetTokenHash: null,
      resetTokenExpiresAt: null
    };

    await identity.save();

    let emailSent = false;
    try {
      emailSent = await sendPasswordResetOtpEmail(normalizedEmail, otp);
    } catch (mailError) {
      emailSent = false;
    }

    if (emailSent) {
      return res.status(200).json({
        success: true,
        message: 'If this email is registered, an OTP has been sent.'
      });
    }

    if (shouldEchoDevOtp()) {
      // Dev/test fallback — no email provider configured, but the flow must
      // still be completable, so hand back the OTP directly.
      return res.status(200).json({
        success: true,
        message: 'Email service unavailable. Use development OTP in non-production environments.',
        developmentOtp: otp
      });
    }

    // Production and the email genuinely failed to send, with no fallback
    // available — the client needs to know this didn't work rather than sit
    // waiting for an email that's never coming.
    return res.status(502).json({
      success: false,
      message: 'We could not send the reset email right now. Please try again shortly.'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Verify forgot-password OTP
// @route   POST /api/auth/forgot-password/verify-otp
exports.verifyPasswordResetOtp = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const otp = String(req.body.otp || '').trim();

    const identity = await findIdentityByEmail(normalizedEmail, {
      select: '+passwordReset.otpHash +passwordReset.expiresAt +passwordReset.attempts +passwordReset.resetTokenHash +passwordReset.resetTokenExpiresAt'
    });

    if (!identity || !identity.passwordReset?.otpHash || !identity.passwordReset?.expiresAt) {
      return res.status(400).json({
        success: false,
        message: 'OTP is invalid or not requested.'
      });
    }

    if (identity.passwordReset.expiresAt.getTime() < Date.now()) {
      return res.status(400).json({
        success: false,
        message: 'OTP expired. Please request a new one.'
      });
    }

    const MAX_OTP_ATTEMPTS = 5;

    if (!safeCompare(hashToken(otp), identity.passwordReset.otpHash)) {
      const attempts = (identity.passwordReset.attempts || 0) + 1;

      if (attempts >= MAX_OTP_ATTEMPTS) {
        // Too many wrong guesses — invalidate the code outright so further
        // attempts fail even though it hasn't expired yet.
        identity.passwordReset = {
          otpHash: null,
          expiresAt: null,
          attempts: 0,
          resetTokenHash: null,
          resetTokenExpiresAt: null
        };
      } else {
        identity.passwordReset.attempts = attempts;
      }
      await identity.save();

      return res.status(400).json({
        success: false,
        message: 'Invalid OTP code'
      });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    identity.passwordReset = {
      otpHash: null,
      expiresAt: null,
      attempts: 0,
      resetTokenHash: hashToken(resetToken),
      resetTokenExpiresAt: new Date(Date.now() + 10 * 60 * 1000)
    };

    await identity.save();

    // `resetToken` is a short-lived (10-min) bearer secret that resetPasswordWithToken
    // accepts in place of a password — treat it with the same care as a password.
    // Never log this response body (or this request's — resetPasswordWithToken's
    // `resetToken` param) in request/response logging, error tracking, or analytics
    // middleware. This service has no such middleware today (no morgan/winston/pino,
    // and no request-logging in src/middleware/) — if one is added later, make sure
    // it excludes or redacts these two endpoints' bodies before shipping it.
    return res.status(200).json({
      success: true,
      message: 'OTP verified successfully',
      resetToken,
      email: normalizedEmail
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Reset password after OTP verification
// @route   POST /api/auth/forgot-password/reset
exports.resetPasswordWithToken = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();
    const { resetToken, password } = req.body;

    const identity = await findIdentityByEmail(normalizedEmail, {
      select: '+password +passwordReset.resetTokenHash +passwordReset.resetTokenExpiresAt'
    });

    if (!identity || !identity.passwordReset?.resetTokenHash || !identity.passwordReset?.resetTokenExpiresAt) {
      return res.status(400).json({
        success: false,
        message: 'Password reset session is invalid or expired.'
      });
    }

    if (identity.passwordReset.resetTokenExpiresAt.getTime() < Date.now()) {
      return res.status(400).json({
        success: false,
        message: 'Password reset session expired. Please verify OTP again.'
      });
    }

    if (!safeCompare(hashToken(String(resetToken)), identity.passwordReset.resetTokenHash)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid password reset session.'
      });
    }

    identity.password = password;
    identity.passwordReset = {
      otpHash: null,
      expiresAt: null,
      resetTokenHash: null,
      resetTokenExpiresAt: null
    };
    // Choosing their own password makes this login theirs: admins can no longer
    // overwrite it (see the isProvisional gate on the admin reset endpoints).
    identity.isProvisional = false;

    await identity.save();

    // The new password unlocks every role this person holds, so every existing session
    // must die — not just the one whose app happened to run the reset.
    await revokeAllSessions(identity._id, req.app.get('io'));

    return res.status(200).json({
      success: true,
      message: 'Password reset successful. Please login with your new password.'
    });
  } catch (error) {
    next(error);
  }
};

// Look up an account by its (raw) invite/reset token, enforcing expiry. Returns
// the user with the setup + password fields selected, or null if the token is
// unknown/expired. Shared by the validate + complete endpoints below.
const findUserBySetupToken = async (rawToken, extraSelect = '') => {
  const token = String(rawToken || '').trim();
  if (!token) return null;

  const user = await Manager.findOne({ 'accountSetup.tokenHash': hashToken(token) }).select(
    `+accountSetup.tokenHash +accountSetup.expiresAt${extraSelect ? ` ${extraSelect}` : ''}`
  );

  if (!user || !user.accountSetup?.expiresAt) return null;
  if (user.accountSetup.expiresAt.getTime() < Date.now()) return null;
  return user;
};

// @desc    Validate an invite/reset link and reveal whose account it's for
// @route   POST /api/auth/account-setup/validate
exports.validateAccountSetup = async (req, res, next) => {
  try {
    const user = await findUserBySetupToken(req.body.token);
    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'This link is invalid or has expired. Ask your super admin to resend it.'
      });
    }

    return res.status(200).json({
      success: true,
      email: user.email,
      name: user.name,
      // INVITE = never set a password yet; RESET = already active, changing it.
      purpose: user.activatedAt ? 'RESET' : 'INVITE'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Set a password via an invite/reset link (manager chooses their own)
// @route   POST /api/auth/account-setup/complete
exports.completeAccountSetup = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    const user = await findUserBySetupToken(
      token,
      '+password +refreshToken.tokenHash +refreshToken.expiresAt'
    );
    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'This link is invalid or has expired. Ask your super admin to resend it.'
      });
    }

    user.password = password;
    if (!user.activatedAt) user.activatedAt = new Date();
    // Consume the token and drop any existing sessions so the new password is the
    // only way in.
    user.accountSetup = { tokenHash: null, expiresAt: null };
    user.refreshToken = { tokenHash: null, expiresAt: null };

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password set successfully. You can now sign in.'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Read the signed-in account
// @route   GET /api/auth/me
// @access  Private
// Details like a driver's phone number are set by their manager, on another
// device, so the copy a client stored at sign-in goes stale with no event to
// tell it. This lets a client re-read itself rather than making people sign out
// and back in to see their own record.
exports.getMe = async (req, res, next) => {
  try {
    // `protect` has already loaded the account document and stamped its role,
    // so this is the same shape login hands back, from the same source.
    const identity = await hydrateIdentity(req.user);

    return res.status(200).json({
      success: true,
      user: userPayload(req.user, req.user.role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
exports.updateProfile = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { name, phoneNumber } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Name is required'
      });
    }

    const update = { name: name.trim() };

    // A managed rider profile has no phone number of its own — it belongs to
    // the account holder. Ignored rather than rejected: the UI simply hides
    // the field for a managed profile, so a stale value in the body should
    // not turn an otherwise-valid name change into an error.
    const isManagedProfile = req.user.role === 'user' && req.user.profileKind === 'MANAGED';

    if (phoneNumber !== undefined && !isManagedProfile) {
      const trimmedPhone = String(phoneNumber).trim();
      if (trimmedPhone && !PHONE_NUMBER_REGEX.test(trimmedPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid phone number'
        });
      }
      update.phoneNumber = trimmedPhone;
    }

    const model = modelForRole(req.user.role);
    const user = await model.findByIdAndUpdate(
      userId,
      update,
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const identity = await hydrateIdentity(user);

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: userPayload(user, req.user.role, identity)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update (or clear) the user's profile picture
// @route   PUT /api/auth/avatar
// @access  Private
exports.updateAvatar = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { avatar } = req.body;
    const model = modelForRole(req.user.role);

    // An empty string / null clears the current avatar.
    if (avatar === '' || avatar === null || avatar === undefined) {
      const cleared = await model.findByIdAndUpdate(
        userId,
        { avatarUrl: '' },
        { new: true }
      );
      if (!cleared) {
        return res.status(404).json({ success: false, message: 'User not found' });
      }
      return res.status(200).json({
        success: true,
        message: 'Profile picture removed',
        user: userPayload(cleared, req.user.role, await hydrateIdentity(cleared))
      });
    }

    if (typeof avatar !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Invalid image format'
      });
    }

    const match = AVATAR_DATA_URL_REGEX.exec(avatar);
    if (!match) {
      return res.status(400).json({
        success: false,
        message: 'Profile picture must be a PNG, JPEG, or WebP image'
      });
    }

    if (base64ByteLength(match[2]) > MAX_AVATAR_BYTES) {
      return res.status(413).json({
        success: false,
        message: 'Profile picture is too large (max 2 MB)'
      });
    }

    const user = await model.findByIdAndUpdate(
      userId,
      { avatarUrl: avatar },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    return res.status(200).json({
      success: true,
      message: 'Profile picture updated',
      user: userPayload(user, req.user.role, await hydrateIdentity(user))
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Resend email verification OTP
// @route   POST /api/auth/resend-verification-otp
exports.resendVerificationOtp = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || '').trim().toLowerCase();

    const identity = await findIdentityByEmail(normalizedEmail, {
      select: '+emailVerification.otpHash +emailVerification.expiresAt'
    });

    if (!identity || identity.isEmailVerified) {
      return res.status(200).json({ success: true, message: 'If unverified, a new code has been sent.' });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    identity.emailVerification = {
      otpHash: hashToken(otp),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_OTP_EXPIRY_MS),
      attempts: 0
    };
    await identity.save();

    let emailSent = false;
    try {
      emailSent = await sendVerificationEmail(normalizedEmail, otp);
    } catch (_) {}

    const response = { success: true, message: 'If unverified, a new code has been sent.' };
    if (!emailSent && shouldEchoDevOtp()) {
      response.developmentOtp = otp;
    }

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
};
