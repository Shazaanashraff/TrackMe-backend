const mongoose = require('mongoose');
const applyPasswordAuth = require('./passwordAuth');

// Common fields shared by every account type (SuperAdmin, Manager, Driver, User).
// Composed into each model's own schema instead of a base Mongoose model, since
// each account type needs to live in its own collection.
//
// These four models are *profiles*: one person (an `Identity`) may hold several of
// them — a rider who also drives. Credentials normally live on the Identity, not
// here — the credential fields below (`password`, `emailVerification`,
// `passwordReset`) are **dormant** on an identity-linked profile so a rollback
// stays possible; they are dropped once the identity model is settled in
// production. See docs/modules/AUTH.md.
//
// Drivers are the one exception: a driver signs in with a permanent driver code
// and has no Identity at all, so their `password` field is their real, live
// credential rather than a dormant mirror. `emailOptional` exists for exactly
// this case — an account type with another way to sign in. The index then has to
// be sparse, since a plain unique index counts every missing email as the same
// null and would allow only one email-less account.
//
// `email` on an identity-linked profile is deliberately kept as a denormalised
// mirror of `Identity.email` — it is never user-editable (updateProfile touches
// name + phone only), so it cannot drift. Its `unique` index is per-collection,
// which is what lets one email hold a rider profile and a driver profile at the
// same time.
//
// `multiplePerIdentity` is the second exception, held only by `User`: one
// identity may hold several rider profiles (the account holder plus the
// dependants/employees they manage). Everywhere else in this file "profile"
// still means "at most one per identity" — see User.js for how the rider
// profile marks which one is the actual login.
const applyAccountFields = (schema, { emailOptional = false, multiplePerIdentity = false } = {}) => {
  schema.add({
    // The person this profile belongs to. The uniqueness constraint is declared as
    // a partial index below rather than `unique + sparse` here: a sparse unique
    // index skips *missing* fields but still treats explicit `null` as a value, so
    // two profiles written with `identityId: null` would collide.
    identityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Identity'
    },
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true
    },
    email: emailOptional ? {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      // Blank means "no email", not an empty-string email that would collide
      // with every other blank one.
      set: (value) => {
        const trimmed = String(value ?? '').trim();
        return trimmed === '' ? undefined : trimmed;
      }
    } : {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      index: true
    },
    // Dormant on identity-linked profiles (`Identity.password` is the real
    // credential there) but live for driver-code drivers, who have no Identity.
    // Deliberately NOT required either way: `attachProfile` adds a second role to
    // an existing person and must be able to create a profile with no password of
    // its own.
    password: {
      type: String,
      minlength: 8,
      select: false
    },
    avatarUrl: {
      type: String,
      default: '',
      select: false
    },
    isActive: {
      type: Boolean,
      default: true
    },
    isEmailVerified: {
      type: Boolean,
      default: false
    },
    emailVerification: {
      otpHash: { type: String, default: null, select: false },
      expiresAt: { type: Date, default: null, select: false }
    },
    passwordReset: {
      otpHash: { type: String, default: null, select: false },
      expiresAt: { type: Date, default: null, select: false },
      attempts: { type: Number, default: 0, select: false },
      resetTokenHash: { type: String, default: null, select: false },
      resetTokenExpiresAt: { type: Date, default: null, select: false }
    },
    refreshToken: {
      tokenHash: { type: String, default: null, select: false },
      expiresAt: { type: Date, default: null, select: false }
    },
    // Stamped into every access token as `sv` (utils/tokens.js). Bumping it
    // (utils/sessions.js) makes every token issued before the bump fail in
    // `protect` and at the socket handshake on its very next use, instead of
    // living out its 15 minutes. Kept on the profile, which `protect` already
    // loads, so the check costs no extra query.
    sessionVersion: {
      type: Number,
      default: 0
    }
  });

  if (!multiplePerIdentity) {
    // At most one profile of this role per identity, while leaving pre-migration
    // documents (no `identityId` at all) and any explicit nulls out of the index.
    schema.index(
      { identityId: 1 },
      { unique: true, partialFilterExpression: { identityId: { $type: 'objectId' } } }
    );
  } else {
    // A role that allows several profiles per identity (rider profiles: the
    // account holder plus everyone they manage) declares its own uniqueness
    // scoped to the field that marks which one is the login — see User.js. This
    // is still a plain (non-unique) index: every household read filters on
    // identityId, and it would be a full collection scan without one.
    schema.index({ identityId: 1 });
  }

  applyPasswordAuth(schema);

  // A new password or a deactivation ends the stored session, whichever
  // endpoint made the change. Only `save()` runs this: a query-style update that
  // does either must clear `refreshToken` itself.
  schema.pre('save', function endStoredSession(next) {
    const deactivated = this.isModified('isActive') && this.isActive === false;
    if (!this.isNew && (deactivated || this.isModified('password'))) {
      this.refreshToken = { tokenHash: null, expiresAt: null };
    }
    next();
  });

  return schema;
};

module.exports = applyAccountFields;
