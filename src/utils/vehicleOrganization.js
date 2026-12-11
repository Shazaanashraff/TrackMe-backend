// The vehicle is the one place that says which organization (school, university
// or office) a vehicle and its driver serve:
//   - `Vehicle.organization` is the only input.
//   - `Vehicle.serviceType` is never chosen on its own; it is the organization's
//     category, or PUBLIC when there is no organization.
//   - `Driver.organization` is a copy of their vehicle's, kept here and nowhere
//     else, so the enrollment, roster and messaging code that reads it needs no
//     second lookup and can never disagree with the vehicle.
const Organization = require('../models/Organization');
const Vehicle = require('../models/Vehicle');
const Driver = require('../models/Driver');

const serviceTypeFor = (organization) => organization?.serviceType || 'PUBLIC';

const idOf = (value) => (value && value._id ? value._id : value) || null;

// A manager who runs an organization only runs that organization's vehicles. A
// PUBLIC manager may run vehicles for any organization, or none.
const managerOrganizationId = (manager) =>
  (manager && manager.serviceType && manager.serviceType !== 'PUBLIC' ? idOf(manager.organization) : null);

// Reads `organizationId` (and the optional `organizationCategory` the forms send
// alongside it) off a request body. Returns { organizationId, serviceType } or
// { error: { status, message } }. A manager tied to an organization gets theirs
// when the body names none, and is refused any other.
async function resolveVehicleOrganization(body, manager = null) {
  const { organizationCategory } = body || {};
  const ownOrganizationId = managerOrganizationId(manager);
  const requestedId = body?.organizationId || ownOrganizationId || null;

  if (ownOrganizationId && String(requestedId) !== String(ownOrganizationId)) {
    return { error: { status: 400, message: 'Your vehicles belong to your own organization' } };
  }

  if (!requestedId) {
    if (organizationCategory && String(organizationCategory).toUpperCase() !== 'PUBLIC') {
      return { error: { status: 400, message: 'Choose an organization for this category' } };
    }
    return { organizationId: null, serviceType: 'PUBLIC' };
  }

  const organization = await Organization.findOne({ _id: requestedId, isDeleted: false }).lean();
  if (!organization) {
    return { error: { status: 400, message: 'Organization not found' } };
  }

  if (organizationCategory
    && String(organizationCategory).toUpperCase() !== organization.serviceType) {
    return { error: { status: 400, message: 'Organization does not match the selected category' } };
  }

  return { organizationId: organization._id, serviceType: serviceTypeFor(organization) };
}

// Sets each driver's organization to the one on the vehicle they drive, or null
// when they have none. Call it with every driver a write may have touched: the
// vehicle's current driver and, on a reassignment, the one it came from.
async function refreshDriverOrganizations(driverIds) {
  const ids = [...new Set((driverIds || []).filter(Boolean).map(String))];
  await Promise.all(ids.map(async (driverId) => {
    const vehicle = await Vehicle.findOne({ driverId, isDeleted: false })
      .sort({ updatedAt: -1 })
      .select('organization')
      .lean();
    await Driver.updateOne({ _id: driverId }, { $set: { organization: vehicle?.organization || null } });
  }));
}

module.exports = {
  serviceTypeFor,
  managerOrganizationId,
  resolveVehicleOrganization,
  refreshDriverOrganizations
};
