const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireInteger, requireNumber, requireText } = require('../utils/validation');
const { dateForCompany } = require('../policies/attendance');
const { parseWorkDate } = require('../services/punchRequest.service');

function validateTime(value, field) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new AppError(400, `${field} must use 24-hour time, such as 09:00.`);
  }
  return value;
}

async function listShifts(req, res) {
  const shifts = await prisma.shift.findMany({
    where: { companyId: req.companyId },
    include: { _count: { select: { employees: true } } },
    orderBy: { name: 'asc' },
  });
  res.json(shifts);
}

async function createShift(req, res) {
  const weeklyOffs = req.body.weeklyOffs || [];
  if (!Array.isArray(weeklyOffs) || weeklyOffs.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new AppError(400, 'weeklyOffs must contain weekday numbers from 0 through 6.');
  }

  const shift = await prisma.shift.create({
    data: {
      companyId: req.companyId,
      name: requireText(req.body.name, 'name', 60),
      startTime: validateTime(req.body.startTime, 'startTime'),
      endTime: validateTime(req.body.endTime, 'endTime'),
      weeklyOffs,
      breakMinutes: req.body.breakMinutes === undefined ? 60 : requireNumber(req.body.breakMinutes, 'breakMinutes', 0, 240),
    },
  });

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'shift.created', entity: 'Shift', entityId: shift.id });
  res.status(201).json(shift);
}

async function updateRoster(req, res) {
  const employee = await prisma.employee.findFirst({
    where: { id: req.body.employeeId, companyId: req.companyId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!employee) throw new AppError(404, 'Employee not found.');

  const date = parseWorkDate(req.body.date);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true } });
  const today = dateForCompany(new Date(), company.timezone);
  const latestDate = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000);
  if (date < today || date > latestDate) throw new AppError(400, 'Roster overrides can only be set from today through the next 90 days.');

  if (req.body.shiftId) {
    const shift = await prisma.shift.findFirst({ where: { id: req.body.shiftId, companyId: req.companyId } });
    if (!shift) throw new AppError(404, 'Shift not found.');
  }

  if (req.body.isOff !== undefined && typeof req.body.isOff !== 'boolean') {
    throw new AppError(400, 'isOff must be true or false.');
  }
  const isOff = req.body.isOff === true;
  const roster = await prisma.rosterOverride.upsert({
    where: { employeeId_date: { employeeId: employee.id, date } },
    create: { employeeId: employee.id, date, shiftId: req.body.shiftId || null, isOff },
    update: { shiftId: req.body.shiftId || null, isOff },
  });

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'roster.updated', entity: 'RosterOverride', entityId: roster.id });
  res.json(roster);
}

async function listRoster(req, res) {
  const from = parseWorkDate(req.query.from);
  const to = new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000);
  const limit = req.query.limit === undefined ? 50 : requireInteger(req.query.limit, 'limit', 1, 100);
  const cursor = req.query.cursor === undefined ? null : requireText(req.query.cursor, 'cursor', 100);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true } });
  if (!company) throw new AppError(404, 'Company not found.');
  const companyToday = dateForCompany(new Date(), company.timezone);
  const today = companyToday.toISOString().slice(0, 10);
  const latestRosterDate = new Date(companyToday.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const employeeWhere = { companyId: req.companyId, status: 'ACTIVE' };
  if (req.membership.role === 'MANAGER') {
    if (!req.membership.employeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
    employeeWhere.managerId = req.membership.employeeId;
  } else if (req.membership.role === 'EMPLOYEE') {
    if (cursor) throw new AppError(400, 'Cursor pagination is not available for the self roster.');
    employeeWhere.id = req.membership.employeeId || 'no-linked-employee';
  }
  if (cursor) employeeWhere.id = { gt: cursor };

  const [employees, total, shifts] = await Promise.all([
    prisma.employee.findMany({ where: employeeWhere, select: { id: true, employeeCode: true, firstName: true, lastName: true, shiftId: true, shift: { select: { name: true } } }, orderBy: { id: 'asc' }, take: limit }),
    prisma.employee.count({ where: employeeWhere }),
    prisma.shift.findMany({ where: { companyId: req.companyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const employeeIds = employees.map(({ id }) => id);
  const overrides = employeeIds.length
    ? await prisma.rosterOverride.findMany({ where: { employeeId: { in: employeeIds }, date: { gte: from, lt: to }, employee: { companyId: req.companyId } }, include: { shift: { select: { id: true, name: true } } }, orderBy: [{ date: 'asc' }, { employeeId: 'asc' }] })
    : [];
  res.json({
    from,
    today,
    latestRosterDate,
    days: 7,
    shifts,
    employees,
    overrides,
    meta: { limit, total, nextCursor: employees.length === limit ? employees[employees.length - 1].id : null },
  });
}

module.exports = { listShifts, createShift, updateRoster, listRoster };
