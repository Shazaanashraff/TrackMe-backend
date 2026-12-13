const express = require('express');
const router = express.Router();
const {
  redeemEnrollmentKey,
  resolveEnrollmentKey,
  enrollRider,
  enrollStudent,
  getMyEnrollments,
  leaveEnrollment
} = require('../controllers/enrollmentController');
const { protect, requireUser } = require('../middleware/auth');
const { getShuttleLive } = require('../controllers/liveLocationController');

// Passenger-facing. Managers manage enrollment requests through /api/manager.
// The household view lives on /api/profiles/household/enrollments.
router.use(protect, requireUser);

router.post('/redeem', redeemEnrollmentKey);
router.post('/resolve-key', resolveEnrollmentKey);
router.post('/riders/:riderId', enrollRider);
// Compatibility for clients released before rider-neutral terminology.
router.post('/students/:studentId', enrollStudent);
router.get('/mine', getMyEnrollments);
router.get('/shuttles/:shuttleId/live', getShuttleLive);
router.delete('/:id', leaveEnrollment);

module.exports = router;
