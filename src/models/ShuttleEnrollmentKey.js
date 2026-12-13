const mongoose = require('mongoose');

const secretFields = new mongoose.Schema({
  lookupHash: { type: String, required: true },
  ciphertext: { type: String, required: true },
  iv: { type: String, required: true },
  authTag: { type: String, required: true },
  replacedAt: { type: Date, default: Date.now }
}, { _id: false });

const schema = new mongoose.Schema({
  shuttleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Shuttle', required: true, unique: true },
  lookupHash: { type: String, required: true, unique: true, select: false },
  ciphertext: { type: String, required: true, select: false },
  iv: { type: String, required: true, select: false },
  authTag: { type: String, required: true, select: false },
  rotatedAt: { type: Date, default: Date.now },
  previous: { type: secretFields, select: false }
}, { timestamps: true });

module.exports = mongoose.model('ShuttleEnrollmentKey', schema);
