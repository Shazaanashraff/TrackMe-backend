const mongoose = require('mongoose');

// One document per (UTC day, Google service): how many upstream requests the server
// made to Google, how many were answered from our own cache instead, and how long they
// took. Written in batches by utils/googleApiUsage.js (never one write per request) and
// read by the super-admin "Google API usage" report. Counters only - no coordinates, no
// user ids - so it can be kept indefinitely and costs a few dozen bytes per day.
const googleApiUsageSchema = new mongoose.Schema({
  day: { type: String, required: true },      // 'YYYY-MM-DD' (UTC)
  service: { type: String, required: true },  // e.g. 'geocode.reverse'
  calls: { type: Number, default: 0 },        // upstream requests sent to Google
  failures: { type: Number, default: 0 },     // non-2xx or network failures
  cacheHits: { type: Number, default: 0 },    // requests we answered without calling Google
  totalMs: { type: Number, default: 0 },      // sum of upstream latency
  maxMs: { type: Number, default: 0 },
  // Upstream calls per UTC hour ('0'..'23') - shows when the load happens.
  hours: { type: Map, of: Number, default: {} },
  // Upstream calls per HTTP status ('200', '403', 'ERR' for a network failure).
  statuses: { type: Map, of: Number, default: {} }
}, { timestamps: true });

googleApiUsageSchema.index({ day: 1, service: 1 }, { unique: true });

module.exports = mongoose.model('GoogleApiUsage', googleApiUsageSchema);
