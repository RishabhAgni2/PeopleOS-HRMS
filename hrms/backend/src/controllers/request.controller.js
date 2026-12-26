const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const leaveService = require('../services/leave.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireBoolean, requireDate, requireInteger, requireNumber, requireOneOf, requireText } = require('../utils/validation');

function requireDateOnly(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, `${field} must use YYYY-MM-DD format.`);
  }
  return requireDate(value, field);
}

function optionalNote(value) {
  if (value === undefined || value === null || value === '') return undefined;
  return requireText(value, 'note', 500);
}

function parseMonthRange(value) {
  const month = requireText(value, 'month', 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError(400, 'month must use YYYY-MM format.');
  const [year, monthNumber] = month.split('-').map(Number);
  if (year < 2000 || year > 2100) throw new AppError(400, 'month must be between 2000 and 2100.');
  return {
    start: new Date(Date.UTC(year, monthNumber - 1, 1)),
    end: new Date(Date.UTC(year, monthNumber, 1)),
  };
}

async function resolveLeaveTypeId(req) {
  if (req.body.leaveTypeId) return requireText(req.body.leaveTypeId, 'leaveTypeId', 100);

  // Keep the former {type: "name"} payload usable during a client rollout.
  const legacyType = requireText(req.body.type, 'leaveType', 80);
  const leaveType = await prisma.leaveType.findFirst({
    where: {
      companyId: req.companyId,
      active: true,
      OR: [
        { code: legacyType.toUpperCase() },
        { name: { equals: legacyType, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });
  if (!leaveType) throw new AppError(400, 'Select an active leave type configured by your company.');
  return leaveType.id;
}

async function createLeaveRequest(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');

  const startDate = requireDateOnly(req.body.startDate, 'startDate');
  const endDate = requireDateOnly(req.body.endDate, 'endDate');
  if (endDate < startDate) throw new AppError(400, 'endDate must be on or after startDate.');
  const halfDay = req.body.halfDay === undefined ? false : requireBoolean(req.body.halfDay, 'halfDay');
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });

  const request = await leaveService.createLeaveRequest(prisma, {
    companyId: req.companyId,
    employeeId,
    leaveTypeId: await resolveLeaveTypeId(req),
    startDate,
    endDate,
    today: dateForCompany(new Date(), company.timezone),
    halfDay,
    reason: requireText(req.body.reason, 'reason', 500),
    approvalMode: company.policyJson?.leaveApprovalMode || 'SINGLE',
    actorUserId: req.user.id,
  });

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'leave.requested',
    entity: 'LeaveRequest',
    entityId: request.id,
    metadata: { days: request.days, leaveTypeId: request.leaveTypeId },
  });
  res.status(201).json(request);
}

async function listRequests(req, res) {
  const where = { companyId: req.companyId };
  if (req.query.month !== undefined) {
    const range = parseMonthRange(req.query.month);
    where.startDate = { lt: range.end };
    where.endDate = { gte: range.start };
  }
  if (req.membership.role === 'EMPLOYEE') {
    where.employeeId = req.membership.employeeId || 'no-linked-employee';
  } else if (req.membership.role === 'MANAGER') {
    if (!req.membership.employeeId) return res.json([]);
    const reports = await prisma.employee.findMany({
      where: { companyId: req.companyId, managerId: req.membership.employeeId },
      select: { id: true },
    });
    where.employeeId = { in: reports.map(({ id }) => id) };
    where.AND = [{
      OR: [
        { status: { not: 'PENDING' } },
        {
          status: 'PENDING',
          OR: [
            { approvalMode: 'SINGLE' },
            { approvalMode: 'MANAGER_THEN_ADMIN', approvalStep: 0 },
          ],
        },
      ],
    }];
  }

  const requests = await prisma.leaveRequest.findMany({
    where,
    include: {
      employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      leaveType: { select: { id: true, code: true, name: true } },
      approvalActions: { orderBy: { createdAt: 'asc' } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json(requests);
}

async function listLeaveTypes(req, res) {
  res.json(await leaveService.listLeaveTypes(prisma, req.companyId, req.membership.role === 'ADMIN'));
}

async function createLeaveType(req, res) {
  const code = requireText(req.body.code, 'code', 40).toUpperCase();
  if (!/^[A-Z0-9_-]+$/.test(code)) throw new AppError(400, 'code may contain only letters, numbers, hyphens and underscores.');
  const allowanceDays = requireNumber(req.body.annualAllowanceDays, 'annualAllowanceDays', 0, 366);
  if (!Number.isInteger(allowanceDays * 2)) throw new AppError(400, 'annualAllowanceDays must use half-day increments.');
  const accrualMode = requireOneOf(req.body.accrualMode ?? 'UPFRONT', 'accrualMode', ['UPFRONT', 'MONTHLY']);
  const monthlyAccrualDays = accrualMode === 'MONTHLY'
    ? requireNumber(req.body.monthlyAccrualDays, 'monthlyAccrualDays', 0.5, 30)
    : 0;
  const carryForwardLimitDays = req.body.carryForwardLimitDays === undefined
    ? 0
    : requireNumber(req.body.carryForwardLimitDays, 'carryForwardLimitDays', 0, 366);
  if (!Number.isInteger(monthlyAccrualDays * 2) || !Number.isInteger(carryForwardLimitDays * 2)) {
    throw new AppError(400, 'Monthly accrual and carry-forward must use half-day increments.');
  }

  const leaveType = await leaveService.createLeaveType(prisma, {
    companyId: req.companyId,
    code,
    name: requireText(req.body.name, 'name', 80),
    annualAllowanceUnits: Math.round(allowanceDays * 2),
    accrualMode,
    monthlyAccrualUnits: Math.round(monthlyAccrualDays * 2),
    carryForwardLimitUnits: Math.round(carryForwardLimitDays * 2),
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'leave.type_created', entity: 'LeaveType', entityId: leaveType.id });
  res.status(201).json(leaveType);
}

async function updateLeaveType(req, res) {
  const data = {};
  if (req.body.name !== undefined) data.name = requireText(req.body.name, 'name', 80);
  if (req.body.active !== undefined) data.active = requireBoolean(req.body.active, 'active');
  if (req.body.annualAllowanceDays !== undefined) {
    const days = requireNumber(req.body.annualAllowanceDays, 'annualAllowanceDays', 0, 366);
    if (!Number.isInteger(days * 2)) throw new AppError(400, 'annualAllowanceDays must use half-day increments.');
    data.annualAllowanceUnits = Math.round(days * 2);
  }
  if (req.body.accrualMode !== undefined) {
    data.accrualMode = requireOneOf(req.body.accrualMode, 'accrualMode', ['UPFRONT', 'MONTHLY']);
  }
  if (req.body.monthlyAccrualDays !== undefined) {
    const days = requireNumber(req.body.monthlyAccrualDays, 'monthlyAccrualDays', 0, 30);
    if (!Number.isInteger(days * 2)) throw new AppError(400, 'monthlyAccrualDays must use half-day increments.');
    data.monthlyAccrualUnits = Math.round(days * 2);
  }
  if (req.body.carryForwardLimitDays !== undefined) {
    const days = requireNumber(req.body.carryForwardLimitDays, 'carryForwardLimitDays', 0, 366);
    if (!Number.isInteger(days * 2)) throw new AppError(400, 'carryForwardLimitDays must use half-day increments.');
    data.carryForwardLimitUnits = Math.round(days * 2);
  }
  if (Object.keys(data).length === 0) throw new AppError(400, 'Provide at least one leave type field to update.');

  const leaveType = await leaveService.updateLeaveType(prisma, {
    companyId: req.companyId,
    leaveTypeId: requireText(req.params.leaveTypeId, 'leaveTypeId', 100),
    data,
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'leave.type_updated', entity: 'LeaveType', entityId: leaveType.id });
  res.json(leaveType);
}

async function listLeaveBalances(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const year = req.query.year === undefined
    ? dateForCompany(new Date(), company.timezone).getUTCFullYear()
    : requireInteger(req.query.year, 'year', 2000, 2100);
  const page = requireInteger(req.query.page ?? '1', 'page', 1, 1_000_000);
  const limit = requireInteger(req.query.limit ?? '25', 'limit', 1, 100);
  const asOfDate = dateForCompany(new Date(), company.timezone);
  let employeeId;

  if (req.membership.role === 'EMPLOYEE') {
    employeeId = req.membership.employeeId || 'no-linked-employee';
  } else if (req.query.employeeId) {
    employeeId = requireText(req.query.employeeId, 'employeeId', 100);
    const employee = await prisma.employee.findFirst({ where: { id: employeeId, companyId: req.companyId }, select: { managerId: true } });
    if (!employee) throw new AppError(404, 'Employee not found in this company.');
    if (req.membership.role === 'MANAGER' && employee.managerId !== req.membership.employeeId) {
      throw new AppError(403, 'You can only view leave balances for your direct reports.');
    }
  }

  let employeeIds;
  if (req.membership.role === 'MANAGER' && !employeeId) {
    if (!req.membership.employeeId) {
      return res.json({ data: [], meta: { page, limit, total: 0, pageCount: 0 } });
    }
    const reports = await prisma.employee.findMany({
      where: { companyId: req.companyId, managerId: req.membership.employeeId },
      select: { id: true },
    });
    employeeIds = reports.map(({ id }) => id);
  }

  if (employeeId && employeeId !== 'no-linked-employee') {
    await leaveService.initializeEmployeeBalances(prisma, {
      companyId: req.companyId,
      employeeId,
      year,
      asOfDate,
    });
  } else if (employeeIds?.length) {
    employeeIds.sort((left, right) => left.localeCompare(right));
    const pageEmployeeIds = employeeIds.slice((page - 1) * limit, page * limit);
    await leaveService.initializeEmployeeBalances(prisma, {
      companyId: req.companyId,
      employeeIds: pageEmployeeIds,
      year,
      asOfDate,
    });
  }

  const where = {
    companyId: req.companyId,
    year,
    ...(employeeId ? { employeeId } : {}),
    ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
  };
  const [balances, total] = await Promise.all([
    leaveService.listLeaveBalances(prisma, { where, skip: (page - 1) * limit, take: limit }),
    prisma.leaveBalance.count({ where }),
  ]);
  res.json({ data: balances, meta: { page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function adjustLeaveBalance(req, res) {
  const days = requireNumber(req.body.days, 'days', -366, 366);
  if (days === 0 || !Number.isInteger(days * 2)) throw new AppError(400, 'days must be a nonzero half-day increment.');
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const balance = await leaveService.adjustLeaveBalance(prisma, {
    companyId: req.companyId,
    employeeId: requireText(req.body.employeeId, 'employeeId', 100),
    leaveTypeId: requireText(req.body.leaveTypeId, 'leaveTypeId', 100),
    year: requireInteger(req.body.year, 'year', 2000, 2100),
    units: Math.round(days * 2),
    actorUserId: req.user.id,
    reason: requireText(req.body.reason, 'reason', 240),
    asOfDate: dateForCompany(new Date(), company.timezone),
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'leave.balance_adjusted', entity: 'LeaveBalance', entityId: balance.id, metadata: { days } });
  res.json(balance);
}

async function decideLeaveRequest(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['APPROVED', 'REJECTED']);
  const updated = await leaveService.decideLeaveRequest(prisma, {
    companyId: req.companyId,
    requestId: requireText(req.params.requestId, 'requestId', 100),
    actorUserId: req.user.id,
    actorEmployeeId: req.membership.employeeId,
    role: req.membership.role,
    status,
    note: optionalNote(req.body.note),
  });
  const managerStepApproved = status === 'APPROVED'
    && updated.status === 'PENDING'
    && updated.approvalMode === 'MANAGER_THEN_ADMIN';
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: managerStepApproved ? 'leave.manager_approved' : `leave.${status.toLowerCase()}`,
    entity: 'LeaveRequest',
    entityId: updated.id,
    metadata: {
      approvalMode: updated.approvalMode,
      approvalStep: managerStepApproved ? 0 : updated.approvalStep,
    },
  });
  res.json(updated);
}

async function cancelLeaveRequest(req, res) {
  if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const updated = await leaveService.cancelLeaveRequest(prisma, {
    companyId: req.companyId,
    requestId: requireText(req.params.requestId, 'requestId', 100),
    employeeId: req.membership.employeeId,
    actorUserId: req.user.id,
    today: dateForCompany(new Date(), company.timezone),
    note: optionalNote(req.body?.note),
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'leave.cancelled', entity: 'LeaveRequest', entityId: updated.id });
  res.json(updated);
}

module.exports = {
  createLeaveRequest,
  listRequests,
  listLeaveTypes,
  createLeaveType,
  updateLeaveType,
  listLeaveBalances,
  adjustLeaveBalance,
  decideLeaveRequest,
  cancelLeaveRequest,
};
