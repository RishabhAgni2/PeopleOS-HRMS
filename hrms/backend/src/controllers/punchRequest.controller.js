const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { createNotification, createNotifications } = require('../services/notification.service');
const { AppError } = require('../utils/errors');
const { requireInteger, requireOneOf, requireText } = require('../utils/validation');
const { validateRegularization, calculateAttendance, mergePunchTimes, isScheduledWorkday } = require('../services/punchRequest.service');

async function assertCanRegularizeWorkday(transaction, companyId, employeeId, workDate, shift) {
  const [roster, holiday, approvedLeave] = await Promise.all([
    transaction.rosterOverride.findUnique({ where: { employeeId_date: { employeeId, date: workDate } }, include: { shift: { select: { weeklyOffs: true } } } }),
    transaction.holiday.findFirst({ where: { companyId, date: workDate }, select: { id: true } }),
    transaction.leaveRequest.findFirst({ where: { companyId, employeeId, status: 'APPROVED', startDate: { lte: workDate }, endDate: { gte: workDate } }, select: { id: true } }),
  ]);
  if (!isScheduledWorkday(workDate, shift, roster, Boolean(holiday)) || approvedLeave) {
    throw new AppError(409, 'This date is a holiday, weekly off, or approved leave day and cannot be regularized.');
  }
}

async function listRegularizations(req, res) {
  const page = req.query.page === undefined ? 1 : requireInteger(req.query.page, 'page', 1, 10000);
  const limit = req.query.limit === undefined ? 25 : requireInteger(req.query.limit, 'limit', 1, 100);
  const status = req.query.status === undefined ? 'ALL' : requireOneOf(req.query.status, 'status', ['PENDING', 'APPROVED', 'REJECTED', 'ALL']);
  const where = { companyId: req.companyId };
  if (req.membership.role === 'EMPLOYEE') where.employeeId = req.membership.employeeId;
  if (req.membership.role === 'MANAGER') {
    where.OR = [
      { employeeId: req.membership.employeeId },
      { employee: { is: { companyId: req.companyId, managerId: req.membership.employeeId } } },
    ];
  }
  if (status !== 'ALL') where.status = status;

  const [data, total] = await Promise.all([
    prisma.punchRequest.findMany({
      where,
      include: { employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, managerId: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.punchRequest.count({ where }),
  ]);
  res.json({ data, meta: { page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function createRegularization(req, res) {
  if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const reason = requireText(req.body.reason, 'reason', 500);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true } });
  if (!company) throw new AppError(404, 'Company not found.');
  const proposed = validateRegularization(req.body, company.timezone);

  let request;
  try {
    request = await prisma.$transaction(async (transaction) => {
      const employee = await transaction.employee.findFirst({
        where: { id: req.membership.employeeId, companyId: req.companyId, status: 'ACTIVE' },
        include: { manager: { select: { id: true } }, shift: { select: { weeklyOffs: true } } },
      });
      if (!employee) throw new AppError(403, 'Your employee profile is not active in this company.');
      await assertCanRegularizeWorkday(transaction, req.companyId, employee.id, proposed.workDate, employee.shift);
      const [existingAttendance, pending] = await Promise.all([
        transaction.attendance.findUnique({ where: { employeeId_workDate: { employeeId: employee.id, workDate: proposed.workDate } } }),
        transaction.punchRequest.findFirst({ where: { companyId: req.companyId, employeeId: employee.id, date: proposed.workDate, status: 'PENDING' }, select: { id: true } }),
      ]);
      if (pending) throw new AppError(409, 'A regularization request is already pending for this work date.');
      if (existingAttendance && !['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT'].includes(existingAttendance.status)) {
        throw new AppError(409, 'Attendance for this date already has a leave, holiday, or weekly-off status.');
      }
      if (existingAttendance?.checkIn && existingAttendance?.checkOut) throw new AppError(409, 'Attendance already has both punch times recorded.');
      mergePunchTimes(existingAttendance, proposed);
      const created = await transaction.punchRequest.create({
        data: {
          companyId: req.companyId,
          employeeId: employee.id,
          date: proposed.workDate,
          reason,
          proposedCheckIn: proposed.checkIn,
          proposedCheckOut: proposed.checkOut,
        },
      });

      const managerMembership = employee.manager
        ? await transaction.membership.findFirst({ where: { companyId: req.companyId, employeeId: employee.manager.id, role: 'MANAGER' }, select: { userId: true } })
        : null;
      if (managerMembership) {
        await createNotification(transaction, {
          companyId: req.companyId,
          userId: managerMembership.userId,
          title: 'Attendance correction needs review',
          body: `${employee.firstName} ${employee.lastName} submitted a missed-punch request.`,
        });
      } else {
        const admins = await transaction.membership.findMany({ where: { companyId: req.companyId, role: 'ADMIN' }, select: { userId: true } });
        if (admins.length) {
          await createNotifications(transaction, admins.map(({ userId }) => ({
            companyId: req.companyId,
            userId,
            title: 'Attendance correction needs review',
            body: `${employee.firstName} ${employee.lastName} submitted a missed-punch request.`,
          })));
        }
      }
      return created;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Attendance changed while this request was being submitted. Refresh and retry.');
    throw error;
  }
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'attendance.regularization.requested', entity: 'PunchRequest', entityId: request.id, metadata: { workDate: request.date.toISOString().slice(0, 10) } });
  res.status(201).json(request);
}

async function decideRegularization(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['APPROVED', 'REJECTED']);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true, policyJson: true } });
  if (!company) throw new AppError(404, 'Company not found.');
  let outcome;
  try {
    outcome = await prisma.$transaction(async (transaction) => {
      const request = await transaction.punchRequest.findFirst({
        where: { id: req.params.requestId, companyId: req.companyId },
        include: { employee: { include: { shift: true, membership: { select: { userId: true } } } } },
      });
      if (!request) throw new AppError(404, 'Regularization request not found.');
      if (request.status !== 'PENDING') throw new AppError(409, 'This regularization request has already been decided.');
      if (req.membership.role === 'MANAGER' && request.employee.managerId !== req.membership.employeeId) {
        throw new AppError(403, 'This employee is outside your direct-report scope.');
      }

      let attendance = null;
      if (status === 'APPROVED') {
        await assertCanRegularizeWorkday(transaction, req.companyId, request.employeeId, request.date, request.employee.shift);
        const existing = await transaction.attendance.findUnique({ where: { employeeId_workDate: { employeeId: request.employeeId, workDate: request.date } } });
        if (existing && !['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT'].includes(existing.status)) throw new AppError(409, 'Attendance status changed to leave, holiday, or weekly off.');
        const proposed = { checkIn: request.proposedCheckIn, checkOut: request.proposedCheckOut };
        const times = mergePunchTimes(existing, proposed);
        const totals = calculateAttendance(times.checkIn, times.checkOut, request.employee.shift, company.policyJson || {}, existing?.status || 'PRESENT');
        if (!existing) {
          await transaction.attendance.createMany({ data: [{ companyId: req.companyId, employeeId: request.employeeId, workDate: request.date, status: 'PRESENT' }], skipDuplicates: true });
        }
        const current = existing || await transaction.attendance.findUnique({ where: { employeeId_workDate: { employeeId: request.employeeId, workDate: request.date } } });
        if (!current) throw new AppError(409, 'Attendance row changed while approval was being processed.');
        const changed = await transaction.attendance.updateMany({
          where: { id: current.id, companyId: req.companyId, status: current.status, checkIn: current.checkIn, checkOut: current.checkOut },
          data: { checkIn: times.checkIn, checkOut: times.checkOut, totalMinutes: totals.totalMinutes, overtimeMinutes: totals.overtimeMinutes, status: totals.status },
        });
        if (changed.count !== 1) throw new AppError(409, 'Attendance was changed by another request. Refresh and review again.');
        attendance = await transaction.attendance.findUnique({ where: { id: current.id } });
      }

      const decidedAt = new Date();
      const updated = await transaction.punchRequest.updateMany({
        where: { id: request.id, companyId: req.companyId, status: 'PENDING' },
        data: { status, approverId: req.membership.employeeId || null, decidedAt },
      });
      if (updated.count !== 1) throw new AppError(409, 'This regularization request was decided by another approver.');
      if (request.employee.membership?.userId) {
        await createNotification(transaction, {
          companyId: req.companyId,
          userId: request.employee.membership.userId,
          title: `Attendance correction ${status.toLowerCase()}`,
          body: `Your missed-punch request for ${request.date.toISOString().slice(0, 10)} was ${status.toLowerCase()}.`,
        });
      }
      return { request: { ...request, status, approverId: req.membership.employeeId || null, decidedAt }, attendance };
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Attendance changed during this decision. Refresh and try again.');
    throw error;
  }
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: `attendance.regularization.${status.toLowerCase()}`, entity: 'PunchRequest', entityId: req.params.requestId, metadata: { attendanceId: outcome.attendance?.id || null } });
  res.json(outcome);
}

module.exports = { listRegularizations, createRegularization, decideRegularization };
