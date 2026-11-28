const Route = require('../models/Route');
const Vehicle = require('../models/Vehicle');
const ManagerAuditLog = require('../models/ManagerAuditLog');
const { canViewCustomRoute, isEnrolledPassengerOfRoute } = require('../utils/customRoute');

const SERVICE_TYPES = ['PUBLIC', 'SCHOOL', 'UNIVERSITY', 'OFFICE'];

// A super-admin may edit any route. A manager may only edit a route they own
// (managerId set on create) — a route with no manager owner (super-admin
// created) is super-admin-only.
const isRouteOwner = (user, route) =>
  user.role === 'super-admin' ||
  (user.role === 'admin' && !!route.managerId && route.managerId.toString() === user._id.toString());

// A route with no manager owner (super-admin created) has no manager audit
// trail to attach to — only log when an owning manager exists.
const writeRouteAuditLog = async ({ user, route, action, metadata }) => {
  if (!route.managerId) return;
  await ManagerAuditLog.create({
    managerId: route.managerId,
    actorId: user._id,
    actorRole: user.role,
    action,
    entityType: 'ROUTE',
    entityId: route.routeId,
    metadata
  });
};

// @desc    Create a new route (admin only)
// @route   POST /api/routes
exports.createRoute = async (req, res, next) => {
  try {
    const { routeId, routeName, source, destination, distance, estimatedTime, fare, serviceType, stops, qrEnabled } = req.body;

    const normalizedStops = Array.isArray(stops)
      ? stops.map((stop, index) => ({
        stopName: stop.stopName,
        lat: stop.lat,
        lng: stop.lng,
        order: index + 1
      }))
      : [];

    // Check if route already exists
    const routeExists = await Route.findOne({ routeId, isDeleted: false });
    if (routeExists) {
      return res.status(400).json({ success: false, message: 'Route already exists' });
    }

    const route = await Route.create({
      routeId,
      routeName,
      source,
      destination,
      distance,
      estimatedTime: Number.isFinite(Number(estimatedTime)) ? Number(estimatedTime) : 0,
      fare,
      serviceType: serviceType || 'PUBLIC',
      stopsCount: normalizedStops.length,
      stops: normalizedStops,
      qrEnabled: !!qrEnabled,
      createdBy: req.user._id,
      // Only a Manager account owns a route; a super-admin-created route has no
      // single manager owner and stays editable by any super-admin only.
      managerId: req.user.role === 'admin' ? req.user._id : null
    });

    await writeRouteAuditLog({
      user: req.user,
      route,
      action: 'ROUTE_CREATED',
      metadata: { serviceType: route.serviceType }
    });

    res.status(201).json({
      success: true,
      message: 'Route created successfully',
      data: route
    });
  } catch (error) {
    next(error);
  }
};

// Public lists never include a driver-recorded custom route, at any status: those are
// reached through the vehicle a rider is enrolled with, never by browsing. Geometry
// is also trimmed from list responses to keep them small.
const listableRouteFilter = () => ({ origin: { $ne: 'RECORDED' } });

const projectListedRoute = (route) => {
  const plain = route.toObject ? route.toObject() : route;
  const { stops, pathPolyline, pathPolylineReturn, ...rest } = plain;
  return rest;
};

// @desc    Get all routes
// @route   GET /api/routes
exports.getAllRoutes = async (req, res, next) => {
  try {
    const { isActive, serviceType } = req.query;
    // Unauthenticated endpoint (user-app search, public listings). Private-route
    // manager custom routes (and hidden Private Routes) must never surface here.
    const filter = { isDeleted: false, ...listableRouteFilter() };

    if (isActive === 'true') {
      filter.isActive = true;
    } else if (isActive === 'false') {
      filter.isActive = false;
    }

    if (serviceType && SERVICE_TYPES.includes(String(serviceType).toUpperCase())) {
      filter.serviceType = String(serviceType).toUpperCase();
    }

    const routes = await Route.find(filter)
      .select('routeId routeName source destination distance estimatedTime fare serviceType stopsCount isActive province createdBy createdAt');

    res.status(200).json({
      success: true,
      count: routes.length,
      data: routes.map(projectListedRoute)
    });
  } catch (error) {
    next(error);
  }
};

// What an enrolled rider may see of a trial-run custom route: its identity and status,
// with no stops, path or recording data (the candidate line is never shown before approval).
const trialRouteView = (route) => {
  const data = route.toObject();
  delete data.recording;
  data.stops = [];
  data.stopsCount = 0;
  data.pathPolyline = '';
  data.pathPolylineReturn = '';
  data.trial = true;
  return data;
};

// @desc    Get single route by ID
// @route   GET /api/routes/:routeId
exports.getRouteById = async (req, res, next) => {
  try {
    const { routeId } = req.params;

    const route = await Route.findOne({ routeId, isDeleted: false });
    if (!route) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }
    // A custom route is only readable by the people it belongs to; anyone else is
    // told it does not exist (a 404, not a 403, so its id cannot be probed).
    if (route.origin === 'RECORDED' && !(await canViewCustomRoute(req.user, route))) {
      // A rider enrolled with a driver on a trial run (not yet approved) still gets the
      // route record, so their shuttle can open and its vehicle shows on the live map.
      // The path, stops and recording data stay hidden until the manager approves it.
      if (!(await isEnrolledPassengerOfRoute(req.user, route))) {
        return res.status(404).json({ success: false, message: 'Route not found' });
      }
      return res.status(200).json({ success: true, data: trialRouteView(route) });
    }

    res.status(200).json({
      success: true,
      data: route
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a route (admin only)
// @route   PUT /api/routes/:routeId
exports.updateRoute = async (req, res, next) => {
  try {
    const { routeId } = req.params;
    const updateData = { ...req.body };

    if (Array.isArray(updateData.stops)) {
      updateData.stops = updateData.stops.map((stop, index) => ({
        stopName: stop.stopName,
        lat: stop.lat,
        lng: stop.lng,
        order: index + 1
      }));
      updateData.stopsCount = updateData.stops.length;
    }

    if (updateData.estimatedTime === undefined || updateData.estimatedTime === null || updateData.estimatedTime === '') {
      delete updateData.estimatedTime;
    }

    const existing = await Route.findOne({ routeId, isDeleted: false });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }
    if (!isRouteOwner(req.user, existing)) {
      return res.status(403).json({ success: false, message: 'Route not found or not owned by this manager' });
    }

    const route = await Route.findOneAndUpdate(
      { routeId, isDeleted: false },
      { ...updateData },
      { new: true, runValidators: true }
    );

    await writeRouteAuditLog({
      user: req.user,
      route,
      action: 'ROUTE_UPDATED',
      metadata: { fields: Object.keys(updateData) }
    });

    res.status(200).json({
      success: true,
      message: 'Route updated successfully',
      data: route
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Soft delete a route (admin only)
// @route   DELETE /api/routes/:routeId
exports.deleteRoute = async (req, res, next) => {
  try {
    const { routeId } = req.params;

    const existing = await Route.findOne({ routeId, isDeleted: false });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }
    if (!isRouteOwner(req.user, existing)) {
      return res.status(403).json({ success: false, message: 'Route not found or not owned by this manager' });
    }

    const route = await Route.findOneAndUpdate(
      { routeId, isDeleted: false },
      { isDeleted: true, isActive: false },
      { new: true }
    );

    if (!route) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }

    // A deleted route can't stay pointed-at — unassign it from any vehicle still
    // referencing it (same "clear the dangling reference" pattern deleteManager
    // uses for a deleted manager's vehicles), rather than leaving a dashboard
    // showing a vehicle "assigned" to a route that no longer effectively exists.
    const { modifiedCount } = await Vehicle.updateMany(
      { routeId: route.routeId, isDeleted: false },
      { $set: { routeId: '' } }
    );

    await writeRouteAuditLog({
      user: req.user,
      route,
      action: 'ROUTE_DELETED',
      metadata: { unassignedVehicles: modifiedCount }
    });

    res.status(200).json({
      success: true,
      message: 'Route deleted successfully',
      data: route,
      unassignedVehicles: modifiedCount
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get routes with pagination
// @route   GET /api/routes/list/paginated
exports.getRoutesPaginated = async (req, res, next) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    // Unauthenticated endpoint — never surface a hidden/custom PRIVATE route.
    const filter = { isDeleted: false, ...listableRouteFilter() };
    if (req.query.isActive) {
      filter.isActive = req.query.isActive === 'true';
    }
    if (req.query.serviceType && SERVICE_TYPES.includes(String(req.query.serviceType).toUpperCase())) {
      filter.serviceType = String(req.query.serviceType).toUpperCase();
    }

    const routes = await Route.find(filter)
      .select('-stops -pathPolyline -pathPolylineReturn')
      .skip(skip)
      .limit(limit)
      .sort({ createdAt: -1 });

    const total = await Route.countDocuments(filter);

    res.status(200).json({
      success: true,
      data: routes.map(projectListedRoute),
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

// @desc    Toggle route active status
// @route   PATCH /api/routes/:routeId/toggle
exports.toggleRouteStatus = async (req, res, next) => {
  try {
    const { routeId } = req.params;

    const route = await Route.findOne({ routeId, isDeleted: false });
    if (!route) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }
    if (!isRouteOwner(req.user, route)) {
      return res.status(403).json({ success: false, message: 'Route not found or not owned by this manager' });
    }

    route.isActive = !route.isActive;
    await route.save();

    await writeRouteAuditLog({
      user: req.user,
      route,
      action: 'ROUTE_STATUS_TOGGLED',
      metadata: { isActive: route.isActive }
    });

    res.status(200).json({
      success: true,
      message: `Route is now ${route.isActive ? 'active' : 'inactive'}`,
      data: route
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get routes statistics
// @route   GET /api/routes/stats/overview
exports.getRoutesStats = async (req, res, next) => {
  try {
    // Unauthenticated endpoint — stats only cover PUBLIC routes, never a manager's private ones.
    const [stats] = await Route.aggregate([
      { $match: { isDeleted: false, origin: { $ne: 'RECORDED' } } },
      {
        $facet: {
          total: [{ $count: 'count' }],
          active: [{ $match: { isActive: true } }, { $count: 'count' }],
          averages: [
            { $group: { _id: null, avgDistance: { $avg: '$distance' }, avgEstimatedTime: { $avg: '$estimatedTime' } } }
          ]
        }
      }
    ]);

    const totalRoutes = stats.total[0]?.count || 0;
    const activeRoutes = stats.active[0]?.count || 0;
    const inactiveRoutes = totalRoutes - activeRoutes;

    res.status(200).json({
      success: true,
      data: {
        totalRoutes,
        activeRoutes,
        inactiveRoutes,
        avgDistance: stats.averages[0]?.avgDistance || 0,
        avgEstimatedTime: stats.averages[0]?.avgEstimatedTime || 0
      }
    });
  } catch (error) {
    next(error);
  }
};
