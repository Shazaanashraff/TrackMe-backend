const mongoose = require('mongoose');
const Vehicle = require('../models/Vehicle');
const Shuttle = require('../models/Shuttle');
const Route = require('../models/Route');
const ManagerAuditLog = require('../models/ManagerAuditLog');
const { nearestStop, segmentDistanceKm } = require('../utils/geo');
const { canViewCustomRoute, isEnrolledPassengerOfRoute } = require('../utils/customRoute');
const { resolveVehicleOrganization, refreshDriverOrganizations } = require('../utils/vehicleOrganization');

const SERVICE_TYPES = ['PUBLIC', 'SCHOOL', 'UNIVERSITY', 'OFFICE'];

// These fields transfer/erase fleet ownership rather than edit the vehicle's own
// details. Only a super-admin may set them through the shared updateVehicle path —
// a driver or manager (even the vehicle's own owner) reassigning managerId/driverId,
// or clearing isDeleted, would let them hijack or orphan fleet ownership.
const OWNERSHIP_FIELDS = ['managerId', 'driverId', 'isDeleted'];

// Never written straight from a request body, by anyone: see updateVehicle.
const DERIVED_FIELDS = ['vehicleId', 'serviceType', 'organization'];

const parseBooleanQuery = (value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

// Drivers no longer register vehicles themselves (the Driver App dropped that
// screen on 2026-10-06): a vehicle is only created on the manager's Vehicles
// page, through managerController.createManagerVehicle.

// @desc    Get vehicles by route
// @route   GET /api/vehicle/route/:routeId
exports.getVehiclesByRoute = async (req, res, next) => {
  try {
    const { routeId } = req.params;
    const { serviceType, bookingEnabled } = req.query;

    // Build filter supporting both business routeId and MongoDB ObjectId
    const filter = { isDeleted: false };
    const routeFilters = [{ routeId }];
    if (mongoose.Types.ObjectId.isValid(routeId)) {
      routeFilters.push({ routeId: routeId }); // In case routeId is stored as raw ObjectId string
    }

    // Try to find route by routeId (business code) or Mongo ObjectId
    const route = await Route.findOne({
      $or: [{ routeId }, ...(mongoose.Types.ObjectId.isValid(routeId) ? [{ _id: routeId }] : [])]
    });

    // A driver-recorded custom route: its vehicle and driver are only visible to the
    // people the route belongs to, plus riders enrolled with its driver (so a trial-run
    // shuttle still shows on their map); anyone else sees an empty route.
    if (route && route.origin === 'RECORDED' && !(await canViewCustomRoute(req.user, route))
      && !(await isEnrolledPassengerOfRoute(req.user, route))) {
      return res.status(200).json({ success: true, count: 0, data: [] });
    }

    // Filter vehicles by effective route lookup
    if (route && route.origin === 'RECORDED') {
      // A custom route can be a vehicle's pickup route or its drop route.
      filter.$or = [{ routeId: route.routeId }, { dropRouteId: route.routeId }];
    } else if (route) {
      filter.routeId = route.routeId;
    } else {
      // Fallback: accept the input routeId string as-is
      filter.routeId = routeId;
    }

    if (serviceType && SERVICE_TYPES.includes(String(serviceType).toUpperCase())) {
      filter.serviceType = String(serviceType).toUpperCase();
    }

    const parsedBookingEnabled = parseBooleanQuery(bookingEnabled);
    if (parsedBookingEnabled !== undefined) {
      filter.bookingEnabled = parsedBookingEnabled;
    }

    const vehicles = await Vehicle.find(filter)
      .populate('driverId', 'name email')
      .select('vehicleId vehicleName seatCapacity vehicleType serviceType bookingEnabled isActive maintenanceStatus');

    res.status(200).json({
      success: true,
      count: vehicles.length,
      data: vehicles
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all routes (distinct routeIds)
// @route   GET /api/vehicle/routes
exports.getAllRoutes = async (req, res, next) => {
  try {
    const { serviceType } = req.query;
    // Unauthenticated endpoint — never surface a manager's PRIVATE custom route.
    const filter = { isDeleted: false, isActive: true, origin: { $ne: 'RECORDED' } };

    if (serviceType && SERVICE_TYPES.includes(String(serviceType).toUpperCase())) {
      filter.serviceType = String(serviceType).toUpperCase();
    }

    let query = Route.find(filter)
      .select('routeId routeName source destination fare estimatedTime serviceType distance stopsCount stops');

    // Pagination is opt-in — callers that don't pass page/limit keep getting the
    // full list, same as before. A caller that does ask for a page gets one
    // capped at MAX_LIMIT, so a huge requested page size can't force the server
    // to load an unbounded amount of data.
    const MAX_LIMIT = 100;
    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(parseInt(req.query.page) || 1, 1);
      const limit = Math.min(parseInt(req.query.limit) || MAX_LIMIT, MAX_LIMIT);
      query = query.skip((page - 1) * limit).limit(limit);
    }

    const routes = await query;

    res.status(200).json({
      success: true,
      count: routes.length,
      data: routes
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Flat list of every unique stop (for From/To autocomplete + snapping)
// @route   GET /api/vehicle/stops
exports.getStops = async (req, res, next) => {
  try {
    // Unauthenticated endpoint — never leak a manager's PRIVATE custom-route stops.
    const routes = await Route.find({ isDeleted: false, isActive: true, origin: { $ne: 'RECORDED' } }).select('stops');

    // Dedupe by stop name (case-insensitive); first coordinates win.
    const seen = new Map();
    for (const route of routes) {
      for (const stop of route.stops || []) {
        if (!stop?.stopName || typeof stop.lat !== 'number' || typeof stop.lng !== 'number') continue;
        const key = stop.stopName.trim().toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, { stopName: stop.stopName.trim(), lat: stop.lat, lng: stop.lng });
        }
      }
    }

    const stops = [...seen.values()].sort((a, b) => a.stopName.localeCompare(b.stopName));
    res.status(200).json({ success: true, count: stops.length, data: stops });
  } catch (error) {
    next(error);
  }
};

// @desc    Plan a trip: which direct routes carry a rider from -> to
// @route   GET /api/vehicle/routes/plan?fromLat&fromLng&toLat&toLng[&maxWalkKm&serviceType]
exports.planJourney = async (req, res, next) => {
  try {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);

    const coords = [fromLat, fromLng, toLat, toLng];
    if (coords.some((n) => !Number.isFinite(n))) {
      return res.status(400).json({
        success: false,
        message: 'fromLat, fromLng, toLat and toLng are required numeric query params',
      });
    }

    // How far a rider is willing to walk to/from a stop (km). Clamp to a sane range.
    const maxWalkKm = Math.min(Math.max(Number(req.query.maxWalkKm) || 2, 0.1), 20);

    // Unauthenticated endpoint — journey planning must never surface a manager's
    // PRIVATE custom route.
    const filter = { isDeleted: false, isActive: true, origin: { $ne: 'RECORDED' } };
    if (req.query.serviceType && SERVICE_TYPES.includes(String(req.query.serviceType).toUpperCase())) {
      filter.serviceType = String(req.query.serviceType).toUpperCase();
    }

    const routes = await Route.find(filter)
      .select('routeId routeName source destination fare estimatedTime serviceType distance stopsCount stops');

    const matches = [];
    for (const route of routes) {
      const stops = (route.stops || [])
        .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      if (stops.length < 2) continue;

      const origin = nearestStop(stops, fromLat, fromLng);
      const dest = nearestStop(stops, toLat, toLng);
      if (!origin || !dest) continue;
      if (origin.distanceKm > maxWalkKm || dest.distanceKm > maxWalkKm) continue;
      // Direction matters: board stop must come BEFORE alight stop on the route.
      if (origin.index >= dest.index) continue;

      const rideKm = segmentDistanceKm(stops, origin.index, dest.index);
      const totalKm = route.distance || segmentDistanceKm(stops, 0, stops.length - 1);
      // Prorate the route fare by the portion of the route actually ridden.
      const fareEstimate =
        totalKm > 0 && route.fare ? Math.round((route.fare * rideKm) / totalKm) : route.fare || null;

      matches.push({
        routeId: route.routeId,
        routeName: route.routeName,
        source: route.source,
        destination: route.destination,
        serviceType: route.serviceType,
        boardStop: { stopName: origin.stop.stopName, lat: origin.stop.lat, lng: origin.stop.lng },
        alightStop: { stopName: dest.stop.stopName, lat: dest.stop.lat, lng: dest.stop.lng },
        stopsBetween: dest.index - origin.index,
        rideDistanceKm: Math.round(rideKm * 10) / 10,
        walkToBoardKm: Math.round(origin.distanceKm * 100) / 100,
        walkFromAlightKm: Math.round(dest.distanceKm * 100) / 100,
        fareEstimate,
      });
    }

    // Best first: least total walking, then fewest stops on the vehicle.
    matches.sort((a, b) => {
      const walkA = a.walkToBoardKm + a.walkFromAlightKm;
      const walkB = b.walkToBoardKm + b.walkFromAlightKm;
      if (walkA !== walkB) return walkA - walkB;
      return a.stopsBetween - b.stopsBetween;
    });

    res.status(200).json({ success: true, count: matches.length, data: matches });
  } catch (error) {
    next(error);
  }
};

// @desc    Get driver's vehicle
// @route   GET /api/vehicle/my-vehicle
exports.getMyVehicle = async (req, res, next) => {
  try {
    const vehicle = await Vehicle.findOne({ driverId: req.user._id, isDeleted: false })
      .populate('driverId', 'name email isPrivate');

    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: 'No vehicle assigned to this driver'
      });
    }

    const shuttle = await Shuttle.findOne({ currentVehicleId: vehicle._id, currentDriverId: req.user._id })
      .select('_id name status assignmentVersion').lean();
    res.status(200).json({
      success: true,
      data: { ...vehicle.toObject(), shuttle: shuttle ? {
        _id: shuttle._id, name: shuttle.name, status: shuttle.status,
        assignmentVersion: shuttle.assignmentVersion
      } : null }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single vehicle by ID
// @route   GET /api/vehicle/:vehicleId
exports.getVehicleById = async (req, res, next) => {
  try {
    const { vehicleId } = req.params;

    const vehicle = await Vehicle.findOne({ vehicleId, isDeleted: false })
      .populate('driverId', 'name email');

    if (!vehicle) {
      return res.status(404).json({ 
        success: false, 
        message: 'Vehicle not found' 
      });
    }

    res.status(200).json({
      success: true,
      data: vehicle
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update vehicle details (admin/driver only)
// @route   PUT /api/vehicle/:vehicleId
exports.updateVehicle = async (req, res, next) => {
  try {
    const { vehicleId } = req.params;
    const updateData = { ...req.body };

    const vehicle = await Vehicle.findOne({ vehicleId, isDeleted: false });
    if (!vehicle) {
      return res.status(404).json({ 
        success: false, 
        message: 'Vehicle not found' 
      });
    }

    // Driver can update own vehicle, manager can update assigned vehicles, super-admin can update all.
    if (
      vehicle.driverId.toString() !== req.user._id.toString() &&
      !(req.user.role === 'admin' && vehicle.managerId && vehicle.managerId.toString() === req.user._id.toString()) &&
      req.user.role !== 'super-admin'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this vehicle'
      });
    }

    if (req.user.role !== 'super-admin') {
      OWNERSHIP_FIELDS.forEach((field) => delete updateData[field]);
    }

    // The ID is generated and never changes; the service type follows from the
    // organization; and the organization only moves through the one helper that
    // also keeps the driver's copy in step (utils/vehicleOrganization.js). A super
    // admin moves it with `organizationId`; nobody else moves it here at all.
    const blocked = DERIVED_FIELDS.find((field) => updateData[field] !== undefined);
    if (blocked) {
      return res.status(400).json({
        success: false,
        message: `Field '${blocked}' cannot be set directly`
      });
    }
    const changingOrganization = updateData.organizationId !== undefined;
    if (changingOrganization) {
      if (req.user.role !== 'super-admin') {
        return res.status(403).json({ success: false, message: 'Change the organization from the Vehicles page' });
      }
      const org = await resolveVehicleOrganization({
        organizationId: updateData.organizationId || null,
        organizationCategory: updateData.organizationCategory
      });
      if (org.error) {
        return res.status(org.error.status).json({ success: false, message: org.error.message });
      }
      updateData.organization = org.organizationId;
      updateData.serviceType = org.serviceType;
    }
    delete updateData.organizationId;
    delete updateData.organizationCategory;

    if (updateData.routeId) {
      // A PRIVATE custom route may only be assigned by its owning manager
      // (driver self-service and other managers are limited to PUBLIC routes).
      const route = await Route.findOne({
        routeId: updateData.routeId,
        isDeleted: false
      });
      if (!route) {
        return res.status(400).json({
          success: false,
          message: 'Invalid route ID'
        });
      }

      const incomingServiceType = updateData.serviceType || vehicle.serviceType;
      if (route.serviceType && route.serviceType !== incomingServiceType) {
        return res.status(400).json({
          success: false,
          message: 'Vehicle service type must match route service type'
        });
      }
    } else if (changingOrganization && updateData.serviceType !== vehicle.serviceType && vehicle.routeId) {
      const currentRoute = await Route.findOne({ routeId: vehicle.routeId, isDeleted: false })
        .select('serviceType')
        .lean();
      if (currentRoute?.serviceType && currentRoute.serviceType !== updateData.serviceType) {
        return res.status(400).json({
          success: false,
          message: 'This vehicle\'s route is for a different service. Change the route first.'
        });
      }
    }

    const previousDriverId = vehicle.driverId;
    Object.assign(vehicle, updateData);
    await vehicle.save();
    if (changingOrganization || updateData.driverId !== undefined) {
      await refreshDriverOrganizations([vehicle.driverId, previousDriverId]);
    }

    if ((req.user.role === 'admin' || req.user.role === 'super-admin') && vehicle.managerId) {
      await ManagerAuditLog.create({
        managerId: vehicle.managerId,
        actorId: req.user._id,
        actorRole: req.user.role,
        action: 'VEHICLE_EDITED',
        entityType: 'VEHICLE',
        entityId: vehicle.vehicleId,
        metadata: { fields: Object.keys(updateData) }
      });
    }

    res.status(200).json({
      success: true,
      message: 'Vehicle updated successfully',
      data: vehicle
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete vehicle (soft delete)
// @route   DELETE /api/vehicle/:vehicleId
exports.deleteVehicle = async (req, res, next) => {
  try {
    const { vehicleId } = req.params;

    const vehicle = await Vehicle.findOne({ vehicleId, isDeleted: false });
    if (!vehicle) {
      return res.status(404).json({ 
        success: false, 
        message: 'Vehicle not found' 
      });
    }

    const isOwnerDriver = vehicle.driverId.toString() === req.user._id.toString();
    const isAssignedManager = req.user.role === 'admin' && vehicle.managerId && vehicle.managerId.toString() === req.user._id.toString();
    const isSuperAdmin = req.user.role === 'super-admin';

    if (!isOwnerDriver && !isAssignedManager && !isSuperAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this vehicle'
      });
    }

    vehicle.isDeleted = true;
    vehicle.isActive = false;
    await vehicle.save();

    res.status(200).json({
      success: true,
      message: 'Vehicle deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all vehicles with pagination
// @route   GET /api/vehicle/list/all
exports.getAllVehicles = async (req, res, next) => {
  try {
    const MAX_LIMIT = 100;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 10, MAX_LIMIT);
    const skip = (page - 1) * limit;

    const filter = { isDeleted: false };
    if (req.query.routeId) filter.routeId = req.query.routeId;
    if (req.query.maintenanceStatus) filter.maintenanceStatus = req.query.maintenanceStatus;
    if (req.query.serviceType && SERVICE_TYPES.includes(String(req.query.serviceType).toUpperCase())) {
      filter.serviceType = String(req.query.serviceType).toUpperCase();
    }

    const parsedBookingEnabled = parseBooleanQuery(req.query.bookingEnabled);
    if (parsedBookingEnabled !== undefined) {
      filter.bookingEnabled = parsedBookingEnabled;
    }

    const vehicles = await Vehicle.find(filter)
      .populate('driverId', 'name email')
      .skip(skip)
      .limit(limit)
      .sort({ createdAt: -1 });

    const total = await Vehicle.countDocuments(filter);

    res.status(200).json({
      success: true,
      data: vehicles,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update vehicle maintenance status
// @route   PATCH /api/vehicle/:vehicleId/maintenance
exports.updateMaintenanceStatus = async (req, res, next) => {
  try {
    const { vehicleId } = req.params;
    const { maintenanceStatus, nextServiceDate } = req.body;

    const vehicle = await Vehicle.findOne({ vehicleId, isDeleted: false });
    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: 'Vehicle not found'
      });
    }

    // Same ownership rule as updateVehicle: driver own vehicle, manager assigned
    // vehicles, super-admin all — this endpoint had no check at all before.
    if (
      String(vehicle.driverId) !== String(req.user._id) &&
      !(req.user.role === 'admin' && vehicle.managerId && String(vehicle.managerId) === String(req.user._id)) &&
      req.user.role !== 'super-admin'
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this vehicle'
      });
    }

    vehicle.maintenanceStatus = maintenanceStatus;
    if (maintenanceStatus === 'MAINTENANCE' && !vehicle.lastServiceDate) {
      vehicle.lastServiceDate = new Date();
    }
    if (nextServiceDate) {
      vehicle.nextServiceDate = nextServiceDate;
    }

    await vehicle.save();

    res.status(200).json({
      success: true,
      message: 'Maintenance status updated',
      data: vehicle
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get vehicles statistics
// @route   GET /api/vehicle/stats/overview
exports.getVehiclesStats = async (req, res, next) => {
  try {
    const totalVehicles = await Vehicle.countDocuments({ isDeleted: false });
    const activeVehicles = await Vehicle.countDocuments({ isDeleted: false, isActive: true });
    const maintenanceVehicles = await Vehicle.countDocuments({ isDeleted: false, maintenanceStatus: 'MAINTENANCE' });

    const totalCapacity = await Vehicle.aggregate([
      { $match: { isDeleted: false } },
      { $group: { _id: null, total: { $sum: '$seatCapacity' } } }
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalVehicles,
        activeVehicles,
        maintenanceVehicles,
        totalCapacity: totalCapacity[0]?.total || 0
      }
    });
  } catch (error) {
    next(error);
  }
};
