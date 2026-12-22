// Manager-facing driver directory. A driver belongs to exactly one manager
// (Driver.managerId), so every handler here scopes by req.user._id. A manager
// can never read or edit another manager's drivers.
const Driver = require('../models/Driver');
const Vehicle = require('../models/Vehicle');
const Shuttle = require('../models/Shuttle');
const Organization = require('../models/Organization');
const DriverEnrollment = require('../models/DriverEnrollment');
const { isEmailRegistered } = require('../utils/accountRegistry');
const {
  getDriverEnrollmentKeyState,
  rotateDriverEnrollmentKey,
  revertDriverEnrollmentKey
} = require('../utils/enrollmentKey');
const { generateUniqueDriverCode } = require('../utils/driverCode');
const {
  encryptPassword,
  decryptPassword,
  isRecoveryEnabled
} = require('../utils/recoverablePassword');
const { writeAuditLog } = require('../utils/managerAudit');
const { isValidPhone, PHONE_FORMAT_MESSAGE } = require('../utils/phoneNumber');
const {
  createOrganization,
  listOrganizations,
  publicOrganization
} = require('../utils/organizations');
const {
  getShuttleEnrollmentKeyState, rotateShuttleEnrollmentKey, revertShuttleEnrollmentKey
} = require('../utils/shuttleEnrollmentKey');

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sanitizeDriver = (driver, vehicle, organization) => ({
  _id: driver._id,
  // The permanent sign-in ID. Drivers created before it existed have none
  // until the backfill runs, so it can be null.
  driverCode: driver.driverCode || null,
  name: driver.name,
  email: driver.email || '',
  organization: publicOrganization(organization),
  phoneNumber: driver.phoneNumber || '',
  nicNumber: driver.nicNumber || '',
  licenseCardNumber: driver.licenseCardNumber || '',
  isActive: driver.isActive !== false,
  // Whether redeeming this driver's enrollment key needs the manager's approval.
  isPrivate: driver.isPrivate === true,
  // Denormalised for the directory table: the driver's currently assigned
  // vehicle, or null when they have not been given one yet.
  vehicle: vehicle
    ? { _id: vehicle._id, vehicleId: vehicle.vehicleId, numberPlate: vehicle.numberPlate }
    : null,
  createdAt: driver.createdAt,
  updatedAt: driver.updatedAt
});

// A driver is only fully usable once they have contact details and a vehicle;
// the directory surfaces that as "setup required" rather than "active".
const isSetupComplete = (driver, vehicle) => Boolean(driver.phoneNumber && vehicle);

const findOwnedDriver = (managerId, driverId) =>
  Driver.findOne({ _id: driverId, managerId, retiredAt: null });

exports.getOrganizationsForManager = async (req, res, next) => {
  try {
    const organizations = await listOrganizations(req.query.serviceType);
    return res.status(200).json({ success: true, count: organizations.length, data: organizations });
  } catch (error) {
    next(error);
  }
};

exports.createOrganizationForManager = async (req, res, next) => {
  try {
    const result = await createOrganization({
      name: req.body?.name,
      serviceType: req.body?.serviceType,
      createdBy: req.user?._id || null
    });

    if (result.error) {
      return res.status(result.error.status).json({ success: false, message: result.error.message });
    }

    return res.status(201).json({
      success: true,
      message: 'Organization created successfully',
      data: publicOrganization(result.organization)
    });
  } catch (error) {
    next(error);
  }
};

exports.getManagerDrivers = async (req, res, next) => {
  try {
    const drivers = await Driver.find({ managerId: req.user._id, retiredAt: null })
      .sort({ createdAt: -1 })
      .lean();

    const vehicles = await Vehicle.find({
      managerId: req.user._id,
      isDeleted: false,
      driverId: { $ne: null }
    })
      .select('vehicleId numberPlate driverId')
      .lean();

    const vehicleByDriver = new Map(vehicles.map((v) => [String(v.driverId), v]));

    // One lookup for the whole page rather than a populate per driver.
    const organizationIds = [...new Set(
      drivers.map((d) => d.organization).filter(Boolean).map(String)
    )];
    const organizations = organizationIds.length
      ? await Organization.find({ _id: { $in: organizationIds } })
        .select('name serviceType')
        .lean()
      : [];
    const organizationById = new Map(organizations.map((o) => [String(o._id), o]));

    // How many people have actually enrolled with each driver, in one aggregate
    // for the whole page rather than a count per row. The directory is the only
    // place this can be seen: a rider who redeems a NON-private driver's key is
    // written straight to ACTIVE (enrollmentController) and so never appears in
    // the approval queue at all.
    const enrollmentCounts = drivers.length
      ? await DriverEnrollment.aggregate([
        {
          $match: {
            driverId: { $in: drivers.map((d) => d._id) },
            status: { $in: ['ACTIVE', 'PENDING'] }
          }
        },
        { $group: { _id: { driverId: '$driverId', status: '$status' }, count: { $sum: 1 } } }
      ])
      : [];

    const ridersByDriver = new Map(
      drivers.map((d) => [String(d._id), { active: 0, pending: 0 }])
    );
    for (const row of enrollmentCounts) {
      const entry = ridersByDriver.get(String(row._id.driverId));
      if (!entry) continue;
      if (row._id.status === 'ACTIVE') entry.active = row.count;
      else entry.pending = row.count;
    }

    const data = drivers.map((driver) => {
      const vehicle = vehicleByDriver.get(String(driver._id)) || null;
      const organization = driver.organization
        ? organizationById.get(String(driver.organization)) || null
        : null;
      return {
        ...sanitizeDriver(driver, vehicle, organization),
        setupComplete: isSetupComplete(driver, vehicle),
        riders: ridersByDriver.get(String(driver._id)) || { active: 0, pending: 0 }
      };
    });

    return res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    next(error);
  }
};

exports.createManagerDriver = async (req, res, next) => {
  try {
    const {
      name, email, password, phoneNumber, nicNumber, licenseCardNumber, vehicleNumber
    } = req.body || {};

    // Email is optional, because the driver always gets a driver code to sign
    // in with, and many drivers have no work email at all.
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!String(name || '').trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'name and password are required'
      });
    }

    if (String(password).length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters'
      });
    }

    if (normalizedEmail && !emailRegex.test(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    const normalizedPhone = String(phoneNumber || '').trim();
    if (normalizedPhone && !isValidPhone(normalizedPhone)) {
      return res.status(400).json({ success: false, message: PHONE_FORMAT_MESSAGE });
    }

    if (normalizedEmail && await isEmailRegistered(normalizedEmail)) {
      return res.status(409).json({
        success: false,
        message: 'This email is already registered to a different account type.'
      });
    }

    if (String(vehicleNumber || '').trim()) {
      return res.status(400).json({ success: false,
        message: 'Create the driver separately, then assign them from Vehicles.' });
    }

    const driver = await Driver.create({
      name: String(name).trim(),
      // Left off entirely rather than stored blank, so the sparse unique index
      // does not treat two email-less drivers as duplicates.
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
      driverCode: await generateUniqueDriverCode(Driver),
      password,
      // Readable copy for the manager's "view password" action. Null when the
      // feature is off — see utils/recoverablePassword.js.
      passwordRecoverable: encryptPassword(password),
      // A copy of the vehicle's organization, set by refreshDriverOrganizations
      // once the vehicle is theirs; never chosen for the driver directly.
      organization: null,
      phoneNumber: normalizedPhone,
      nicNumber: String(nicNumber || '').trim(),
      licenseCardNumber: String(licenseCardNumber || '').trim(),
      isActive: true,
      // Nothing to verify without an email, and a manager-created account is
      // already vouched for.
      isEmailVerified: true,
      managerId: req.user._id
    });

    return res.status(201).json({
      success: true,
      message: 'Driver created. Assign a vehicle when ready.',
      data: sanitizeDriver(driver, null, null)
    });
  } catch (error) {
    next(error);
  }
};

exports.updateManagerDriver = async (req, res, next) => {
  try {
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    const {
      name, email, phoneNumber, nicNumber, licenseCardNumber, isActive, isPrivate
    } = req.body || {};

    if (email !== undefined) {
      const normalizedEmail = String(email).trim().toLowerCase();
      if (normalizedEmail !== (driver.email || '')) {
        if (normalizedEmail && !emailRegex.test(normalizedEmail)) {
          return res.status(400).json({ success: false, message: 'Enter a valid email address' });
        }
        if (normalizedEmail) {
          const taken = await isEmailRegistered(normalizedEmail, {
            excludeId: driver._id,
            excludeRole: 'driver'
          });
          if (taken) {
            return res.status(409).json({
              success: false,
              message: 'Email already in use by another account'
            });
          }
        }
        // Removing the email has to unset the field, not blank it, because a blank
        // would sit in the sparse unique index and collide with the next one.
        driver.set('email', normalizedEmail || undefined);
      }
    }

    // A driver's organization is their vehicle's (utils/vehicleOrganization.js),
    // so it is changed on the vehicle, never here. An older edit form still sends
    // the organization it was opened with; that is let through as long as it is
    // not an attempt to change it.
    const sentOrganizationId = req.body.organizationId === undefined
      ? undefined
      : String(req.body.organizationId || '');
    const changesOrganization = (sentOrganizationId !== undefined
        && sentOrganizationId !== String(driver.organization || ''))
      || Boolean(String(req.body.organizationName || '').trim());
    if (changesOrganization) {
      return res.status(400).json({
        success: false,
        message: 'A driver\'s organization comes from their vehicle. Change it on the Vehicles page.'
      });
    }

    if (name !== undefined) driver.name = String(name).trim();
    if (phoneNumber !== undefined) {
      const trimmedPhone = String(phoneNumber).trim();
      if (trimmedPhone && !isValidPhone(trimmedPhone)) {
        return res.status(400).json({ success: false, message: PHONE_FORMAT_MESSAGE });
      }
      driver.phoneNumber = trimmedPhone;
    }
    if (nicNumber !== undefined) driver.nicNumber = String(nicNumber).trim();
    if (licenseCardNumber !== undefined) driver.licenseCardNumber = String(licenseCardNumber).trim();
    if (isActive !== undefined) driver.isActive = Boolean(isActive);
    // Flipping this only changes what happens to future redemptions. Passengers
    // already enrolled keep their place, and requests already queued keep theirs.
    if (isPrivate !== undefined) driver.isPrivate = Boolean(isPrivate);

    await driver.save();

    const vehicle = await Vehicle.findOne({
      driverId: driver._id,
      managerId: req.user._id,
      isDeleted: false
    })
      .select('vehicleId numberPlate')
      .lean();

    const organization = driver.organization
      ? await Organization.findById(driver.organization).select('name serviceType').lean()
      : null;

    return res.status(200).json({
      success: true,
      message: 'Driver updated successfully',
      data: sanitizeDriver(driver, vehicle, organization)
    });
  } catch (error) {
    next(error);
  }
};

exports.resetManagerDriverPassword = async (req, res, next) => {
  try {
    const { password } = req.body || {};

    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    driver.password = password;
    // Keep the readable copy in step with the hash. Without this a reset would
    // leave the manager viewing a password that no longer signs anyone in.
    driver.passwordRecoverable = encryptPassword(password);
    await driver.save();

    return res.status(200).json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    next(error);
  }
};

// @route GET /api/manager/drivers/:driverId/password
//
// Returns a driver's password in the clear to the manager who owns them. This
// is the deliberate exception to "credentials are unrecoverable" — see
// utils/recoverablePassword.js for the reasoning and the limits.
//
// Every read is audit-logged. That is the point: the trail is what makes an
// otherwise invisible capability reviewable after the fact.
exports.getManagerDriverPassword = async (req, res, next) => {
  try {
    if (!isRecoveryEnabled()) {
      return res.status(503).json({
        success: false,
        code: 'PASSWORD_RECOVERY_DISABLED',
        message: 'Viewing driver passwords is not enabled on this server.'
      });
    }

    // findOwnedDriver is the authorization boundary — a manager can only ever
    // reach their own drivers, exactly as with every other handler here.
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    // Deliberate second query: passwordRecoverable is select:false so it cannot
    // ride along on an ordinary read.
    const withSecret = await Driver.findById(driver._id).select('+passwordRecoverable').lean();
    const password = decryptPassword(withSecret?.passwordRecoverable);

    if (!password) {
      // A driver created before this feature, or whose row was written under a
      // different key. Nothing is recoverable; a reset is the way forward.
      return res.status(404).json({
        success: false,
        code: 'PASSWORD_NOT_RECOVERABLE',
        message: 'No stored password for this driver. Reset it to set a new one.'
      });
    }

    await writeAuditLog({
      managerId: req.user._id,
      actorId: req.user._id,
      actorRole: 'admin',
      action: 'DRIVER_PASSWORD_VIEWED',
      entityType: 'DRIVER',
      entityId: String(driver._id),
      metadata: { driverCode: driver.driverCode || null }
    });

    return res.status(200).json({ success: true, data: { password } });
  } catch (error) {
    next(error);
  }
};

// Older clients address a service by driver. A paused shuttle must never
// fall through to legacy key issuance just because it is no longer active.
async function driverKeyTarget(driver) {
  if (driver.isActive === false) return { error: 'This driver is disabled' };
  const shuttle = await Shuttle.findOne({ currentDriverId: driver._id });
  const readyVehicle = { driverId: driver._id, managerId: driver.managerId,
    isDeleted: false, isActive: true, maintenanceStatus: 'ACTIVE' };
  if (shuttle) {
    if (shuttle.status !== 'ACTIVE' || String(shuttle.managerId) !== String(driver.managerId)
      || !shuttle.currentVehicleId || !await Vehicle.exists({ ...readyVehicle, _id: shuttle.currentVehicleId })) {
      return { error: 'This shuttle is not ready to share its key' };
    }
    return { shuttle };
  }
  if (!await Vehicle.exists(readyVehicle)) {
    return { error: 'Assign the driver to a shuttle before sharing a key' };
  }
  return { shuttle: null };
}

exports.getDriverEnrollmentKey = async (req, res, next) => {
  try {
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    const { shuttle, error } = await driverKeyTarget(driver);
    if (error) return res.status(409).json({ success: false, message: error });
    const state = shuttle?.currentVehicleId
      ? await getShuttleEnrollmentKeyState(shuttle._id)
      : await getDriverEnrollmentKeyState(driver._id);
    return res.status(200).json({ success: true, data: state });
  } catch (error) {
    next(error);
  }
};

exports.rotateDriverEnrollmentKey = async (req, res, next) => {
  try {
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    const { shuttle, error } = await driverKeyTarget(driver);
    if (error) return res.status(409).json({ success: false, message: error });
    const enrollmentKey = shuttle?.currentVehicleId
      ? await rotateShuttleEnrollmentKey(shuttle._id)
      : await rotateDriverEnrollmentKey(driver._id);
    return res.status(200).json({
      success: true,
      message: 'Enrollment key replaced. The old key no longer works.',
      data: { enrollmentKey, canRevert: true }
    });
  } catch (error) {
    next(error);
  }
};

// Undo for the endpoint above, available once per rotation. Restores the key
// passengers were already given, so a mistaken rotation does not force a
// manager to re-issue the key to a whole vehicle's worth of people.
exports.revertDriverEnrollmentKey = async (req, res, next) => {
  try {
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    const { shuttle, error } = await driverKeyTarget(driver);
    if (error) return res.status(409).json({ success: false, message: error });
    const enrollmentKey = shuttle?.currentVehicleId
      ? await revertShuttleEnrollmentKey(shuttle._id)
      : await revertDriverEnrollmentKey(driver._id);
    if (!enrollmentKey) {
      return res.status(409).json({
        success: false,
        message: 'There is no previous enrollment key to restore'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Previous enrollment key restored. The replacement no longer works.',
      data: { enrollmentKey, canRevert: false }
    });
  } catch (error) {
    next(error);
  }
};

exports.deleteManagerDriver = async (req, res, next) => {
  try {
    const driver = await findOwnedDriver(req.user._id, req.params.driverId);
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found for this manager' });
    }

    // A driver still behind the wheel would leave a vehicle driverless, so the
    // assignment has to be cleared before the account can go.
    const assignedVehicle = await Vehicle.findOne({
      driverId: driver._id,
      isDeleted: false
    }).select('vehicleId');

    if (assignedVehicle) {
      return res.status(409).json({
        success: false,
        message: `Unassign this driver from vehicle ${assignedVehicle.vehicleId} before deleting`
      });
    }
    if (await Shuttle.exists({ currentDriverId: driver._id })) {
      return res.status(409).json({ success: false, message: 'Unassign this driver from their vehicle before retirement' });
    }
    if (await DriverEnrollment.exists({ driverId: driver._id, shuttleId: null,
      status: { $in: ['ACTIVE', 'PENDING'] } })) {
      return res.status(409).json({ success: false, message: 'Migrate this driver’s passenger enrollments before retirement' });
    }
    driver.isActive = false;
    driver.retiredAt = new Date();
    await driver.save();
    return res.status(200).json({ success: true, message: 'Driver retired. Trip history is preserved.' });
  } catch (error) {
    next(error);
  }
};
