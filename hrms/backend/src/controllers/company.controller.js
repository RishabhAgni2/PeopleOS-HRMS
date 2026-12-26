const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireText, requireDate, requireTimezone, requireNumber, requireInteger, requireBoolean, requireOneOf } = require('../utils/validation');

async function listCompanies(req, res) {
  const memberships = await prisma.membership.findMany({
    where: {
      userId: req.user.id,
    },
    include: { company: true, employee: true },
  });
  res.json(memberships
    .filter(({ companyId, employee }) => !employee || (employee.companyId === companyId && employee.status === 'ACTIVE'))
    .map(({ company, role }) => ({ ...company, role })));
}

async function getSettings(req, res) {
  const company = await prisma.company.findUnique({ where: { id: req.companyId } });
  res.json(company);
}

async function updateSettings(req, res) {
  const current = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const currentPolicy = current.policyJson || {};
  const changes = req.body;
  const updates = {};

  if (changes.name !== undefined) updates.name = requireText(changes.name, 'name', 80);
  if (changes.timezone !== undefined) updates.timezone = requireTimezone(changes.timezone);

  const policyFields = ['graceMinutes', 'halfDayHours', 'fullDayHours', 'requireLocation', 'requireSelfie', 'compOffValidityDays', 'leaveApprovalMode'];
  if (changes.requireSelfie === true) {
    throw new AppError(400, 'Selfie attendance is unavailable until secure image upload is configured.');
  }
  if (policyFields.some((field) => changes[field] !== undefined)) {
    updates.policyJson = {
      ...currentPolicy,
      ...(changes.graceMinutes !== undefined && { graceMinutes: requireNumber(changes.graceMinutes, 'graceMinutes', 0, 180) }),
      ...(changes.halfDayHours !== undefined && { halfDayHours: requireNumber(changes.halfDayHours, 'halfDayHours', 1, 12) }),
      ...(changes.fullDayHours !== undefined && { fullDayHours: requireNumber(changes.fullDayHours, 'fullDayHours', 1, 16) }),
      ...(changes.requireLocation !== undefined && { requireLocation: requireBoolean(changes.requireLocation, 'requireLocation') }),
      ...(changes.requireSelfie !== undefined && { requireSelfie: requireBoolean(changes.requireSelfie, 'requireSelfie') }),
      ...(changes.compOffValidityDays !== undefined && { compOffValidityDays: requireInteger(changes.compOffValidityDays, 'compOffValidityDays', 30, 365) }),
      ...(changes.leaveApprovalMode !== undefined && { leaveApprovalMode: requireOneOf(changes.leaveApprovalMode, 'leaveApprovalMode', ['SINGLE', 'MANAGER_THEN_ADMIN']) }),
    };
  }

  const company = await prisma.company.update({ where: { id: req.companyId }, data: updates });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'company.settings.updated', entity: 'Company', entityId: company.id });
  res.json(company);
}

async function listDepartments(req, res) {
  const departments = await prisma.department.findMany({
    where: { companyId: req.companyId },
    include: { _count: { select: { employees: true } } },
    orderBy: { name: 'asc' },
  });
  res.json(departments);
}

async function createDepartment(req, res) {
  const name = requireText(req.body.name, 'name', 60);
  const department = await prisma.department.create({ data: { companyId: req.companyId, name } });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'department.created', entity: 'Department', entityId: department.id });
  res.status(201).json(department);
}

async function listLocations(req, res) {
  const locations = await prisma.workLocation.findMany({
    where: { companyId: req.companyId, active: true },
    orderBy: { name: 'asc' },
  });
  res.json(locations);
}

async function createLocation(req, res) {
  const location = await prisma.workLocation.create({
    data: {
      companyId: req.companyId,
      name: requireText(req.body.name, 'name', 80),
      latitude: requireNumber(req.body.latitude, 'latitude', -90, 90),
      longitude: requireNumber(req.body.longitude, 'longitude', -180, 180),
      radiusMeters: req.body.radiusMeters === undefined ? 150 : requireNumber(req.body.radiusMeters, 'radiusMeters', 20, 5000),
    },
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'location.created', entity: 'WorkLocation', entityId: location.id });
  res.status(201).json(location);
}

async function listHolidays(req, res) {
  const holidays = await prisma.holiday.findMany({ where: { companyId: req.companyId }, orderBy: { date: 'asc' } });
  res.json(holidays);
}

async function createHoliday(req, res) {
  const holiday = await prisma.holiday.create({
    data: {
      companyId: req.companyId,
      name: requireText(req.body.name, 'name', 80),
      date: requireDate(req.body.date, 'date'),
    },
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'holiday.created', entity: 'Holiday', entityId: holiday.id });
  res.status(201).json(holiday);
}

module.exports = { listCompanies, getSettings, updateSettings, listDepartments, createDepartment, listLocations, createLocation, listHolidays, createHoliday };
