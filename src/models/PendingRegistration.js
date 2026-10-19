const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// A sign-up that has not yet proved it owns its email address.
//
// Registration used to create the Identity + User + RiderProfile immediately and
// flag them unverified, so anyone who never opened the email left a usable-looking
// account (and a squatted email) behind. Now `POST /register` writes only this row;
// the real Identity/User/RiderProfile are created by `POST /verify-email`, in
// `utils/pendingRegistration.js#promotePendingRegistration`, and not before.
//
// Holds nothing but what the sign-up form carried: no avatar, no tokens, no
// profile. The password is bcrypt-hashed here (same cost as Identity) and handed
// across to Identity as-is on promotion — see the `passwordAlreadyHashed` note in
// models/shared/passwordAuth.js. `expiresAt` drives a Mongo TTL index, so an
// abandoned sign-up deletes itself with no cleanup job.
const pendingRegistrationSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  name: { type: String, required: true, trim: true },
  password: { type: String, required: true, select: false },
  // Seeds for the account holder's rider, applied on promotion (see ensureLegacyRider).
  category: { type: String, default: null },
  details: { type: mongoose.Schema.Types.Mixed, default: undefined },
  emailVerification: {
    otpHash: { type: String, default: null, select: false },
    expiresAt: { type: Date, default: null, select: false },
    attempts: { type: Number, default: 0, select: false }
  },
  // When a code last went out — the resend cooldown is measured from here.
  lastSentAt: { type: Date, default: null },
  // TTL anchor: pushed forward every time a code is (re)sent.
  expiresAt: { type: Date, required: true }
}, { timestamps: true });

pendingRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

pendingRegistrationSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password') || !this.password) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

pendingRegistrationSchema.methods.comparePassword = async function comparePassword(candidate) {
  if (!this.password) return false;
  return bcrypt.compare(candidate, this.password);
};

module.exports = mongoose.model('PendingRegistration', pendingRegistrationSchema);
