const mongoose = require('mongoose');
const applyAccountFields = require('./shared/accountFields');

const managerSchema = applyAccountFields(new mongoose.Schema({
  phoneNumber: {
    type: String,
    trim: true,
    default: ''
  },
  // Scopes which province's routes/vehicles this manager manages (checked when a
  // super admin assigns vehicles — see superAdminController).
  province: {
    type: String,
    trim: true,
    default: ''
  },
  // Which transport service this manager is responsible for. PUBLIC managers
  // oversee public routes (scoped by province); SCHOOL/UNIVERSITY/OFFICE
  // managers belong to a specific `organization` below.
  serviceType: {
    type: String,
    enum: ['PUBLIC', 'SCHOOL', 'UNIVERSITY', 'OFFICE'],
    default: 'PUBLIC'
  },
  // The school/university/office this manager runs, for non-PUBLIC service types.
  // Null for PUBLIC managers.
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    default: null
  },
  // `invitedAt` is left over from the removed invite-by-email flow (managers who
  // were invited before it went keep it); `activatedAt` is stamped when a super
  // admin creates the manager with a password. Together they drive the roster's
  // Invited vs Active status.
  invitedAt: {
    type: Date,
    default: null
  },
  activatedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true }));

module.exports = mongoose.model('Manager', managerSchema);
