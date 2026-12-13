const Driver = require('../models/Driver');
const Shuttle = require('../models/Shuttle');
const Vehicle = require('../models/Vehicle');
const { ensureDriverEnrollmentKey } = require('../utils/enrollmentKey');
const { getShuttleEnrollmentKeyState } = require('../utils/shuttleEnrollmentKey');

// @desc    The signed-in driver's own enrollment key
// @route   GET /api/driver/enrollment-key
// @access  Private (driver)
// The key was readable only by the owning manager, so a driver had to be told
// their own key out of band before they could pass it to a passenger. This
// hands a driver the key for their own account and nobody else's: the id comes
// from the token, never from the request, so there is no driver to enumerate.
exports.getMyEnrollmentKey = async (req, res, next) => {
  try {
    // Read privacy back rather than trusting the token's copy: whether redeeming
    // needs approval is the manager's to change, and the card tells the driver
    // what will happen when someone uses this key.
    const driver = await Driver.findById(req.user._id).select('isPrivate');
    if (!driver) {
      return res.status(404).json({ success: false, message: 'Driver not found' });
    }

    const shuttle = await Shuttle.findOne({ currentDriverId: driver._id, status: 'ACTIVE' })
      .select('_id enrollmentMode currentVehicleId').lean();
    if (shuttle) {
      const readyVehicle = shuttle.currentVehicleId && await Vehicle.exists({ _id: shuttle.currentVehicleId,
        isDeleted: false, isActive: true, maintenanceStatus: 'ACTIVE' });
      if (!readyVehicle) {
        return res.status(409).json({ success: false, message: 'This shuttle needs a vehicle before its key can be shared' });
      }
      const key = await getShuttleEnrollmentKeyState(shuttle._id);
      return res.status(200).json({
        success: true,
        data: { enrollmentKey: key.enrollmentKey, isPrivate: shuttle.enrollmentMode === 'APPROVAL', shuttleId: shuttle._id }
      });
    }

    // Old clients keep using their driver key until their manager migrates
    // this account to a shuttle. Existing distributed keys remain valid.
    const hasLegacyVehicle = await Vehicle.exists({ driverId: driver._id, isDeleted: false,
      isActive: true, maintenanceStatus: 'ACTIVE' });
    if (!hasLegacyVehicle) return res.status(409).json({
      success: false, message: 'No shuttle assigned. Ask your manager to assign one before sharing a key.'
    });
    const enrollmentKey = await ensureDriverEnrollmentKey(driver._id);

    return res.status(200).json({
      success: true,
      data: { enrollmentKey, isPrivate: driver.isPrivate === true }
    });
  } catch (error) {
    next(error);
  }
};
