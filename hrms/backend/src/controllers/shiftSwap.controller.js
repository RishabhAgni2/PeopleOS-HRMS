const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { createNotification, createNotifications } = require('../services/notification.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireBoolean, requireInteger, requireOneOf, requireText } = require('../utils/validation');
const { parseWorkDate } = require('../services/punchRequest.service');
const { validateSwapWindow, assertNoSwapOverlap, validateSwapAssignments, applyShiftSwap } = require('../services/shiftSwap.service');

const swapInclude = {
  requester: { select: { id: true, employeeCode: true, firstName: true, lastName: true, managerId: true } },
  partner: { select: { id: true, employeeCode: true, firstName: true, lastName: true, managerId: true } },
  requesterShift: { select: { id: true, name: true, startTime: true, endTime: true } },
  partnerShift: { select: { id: true, name: true, startTime: true, endTime: true } },
};

async function listPartners(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  if (!req.membership.employee || req.membership.employee.status !== 'ACTIVE') throw new AppError(403, 'Your employee profile is not active.');
  const page = req.query.page === undefined ? 1 : requireInteger(req.query.page, 'page', 1, 10000);
  const limit = req.query.limit === undefined ? 25 : requireInteger(req.query.limit, 'limit', 1, 100);
  const where = { companyId: req.companyId, status: 'ACTIVE', id: { not: employeeId }, departmentId: req.membership.employee.departmentId, membership: { is: { companyId: req.companyId } } };
  const [data, total] = await Promise.all([
    prisma.employee.findMany({ where, select: { id: true, employeeCode: true, firstName: true, lastName: true, shift: { select: { name: true } } }, orderBy: [{ firstName: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
    prisma.employee.count({ where }),
  ]);
  res.json({ data, meta: { page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function listSwaps(req, res) {
  const page = req.query.page === undefined ? 1 : requireInteger(req.query.page, 'page', 1, 10000);
  const limit = req.query.limit === undefined ? 25 : requireInteger(req.query.limit, 'limit', 1, 100);
  const status = req.query.status === undefined ? 'ALL' : requireOneOf(req.query.status, 'status', ['PENDING_PARTNER', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']);
  const where = { companyId: req.companyId };
  if (req.membership.role === 'EMPLOYEE') {
    const employeeId = req.membership.employeeId || 'no-linked-employee';
    where.OR = [{ requesterEmployeeId: employeeId }, { partnerEmployeeId: employeeId }];
  } else if (req.membership.role === 'MANAGER') {
    const employeeIds = [req.membership.employeeId].filter(Boolean);
    if (req.membership.employeeId) {
      const reports = await prisma.employee.findMany({ where: { companyId: req.companyId, managerId: req.membership.employeeId }, select: { id: true } });
      employeeIds.push(...reports.map(({ id }) => id));
    }
    where.OR = [{ requesterEmployeeId: { in: employeeIds.length ? employeeIds : ['no-linked-employee'] } }, { partnerEmployeeId: { in: employeeIds.length ? employeeIds : ['no-linked-employee'] } }];
  }
  if (status !== 'ALL') where.status = status;
  const [data, total] = await Promise.all([
    prisma.shiftSwapRequest.findMany({ where, include: swapInclude, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
    prisma.shiftSwapRequest.count({ where }),
  ]);
  const employeeId = req.membership.employeeId;
  res.json({
    data: data.map((request) => ({
      ...request,
      isRequester: request.requesterEmployeeId === employeeId,
      isPartner: request.partnerEmployeeId === employeeId,
    })),
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

async function createSwap(req, res) {
  const requesterEmployeeId = req.membership.employeeId;
  if (!requesterEmployeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const partnerEmployeeId = requireText(req.body.partnerEmployeeId, 'partnerEmployeeId', 100);
  if (partnerEmployeeId === requesterEmployeeId) throw new AppError(400, 'You cannot swap a shift with yourself.');
  const requesterDate = parseWorkDate(req.body.requesterDate);
  const partnerDate = parseWorkDate(req.body.partnerDate);
  const reason = requireText(req.body.reason, 'reason', 500);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true } });
  if (!company) throw new AppError(404, 'Company not found.');
  validateSwapWindow(requesterDate, partnerDate, dateForCompany(new Date(), company.timezone));

  let request;
  try {
    request = await prisma.$transaction(async (transaction) => {
      const assignments = [
        { employeeId: requesterEmployeeId, date: requesterDate },
        { employeeId: partnerEmployeeId, date: partnerDate },
      ];
      await assertNoSwapOverlap(transaction, req.companyId, assignments);
      const eligible = await validateSwapAssignments(transaction, req.companyId, assignments);
      const partnerMembership = await transaction.membership.findFirst({ where: { companyId: req.companyId, employeeId: partnerEmployeeId }, select: { userId: true } });
      if (!partnerMembership) throw new AppError(409, 'Your swap partner must have joined this company account before they can accept.');
      const created = await transaction.shiftSwapRequest.create({
        data: {
          companyId: req.companyId,
          requesterEmployeeId,
          partnerEmployeeId,
          requesterDate,
          partnerDate,
          requesterShiftId: eligible[0].shift.id,
          partnerShiftId: eligible[1].shift.id,
          reason,
        },
        include: swapInclude,
      });
      await createNotification(transaction, {
        companyId: req.companyId,
        userId: partnerMembership.userId,
        title: 'Shift swap needs your response',
        body: `${eligible[0].employee.firstName} ${eligible[0].employee.lastName} asked to swap scheduled shifts with you.`,
      });
      return created;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Schedule changed while this swap was being submitted. Refresh and retry.');
    throw error;
  }
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'shift_swap.requested', entity: 'ShiftSwapRequest', entityId: request.id, metadata: { partnerEmployeeId, requesterDate: req.body.requesterDate, partnerDate: req.body.partnerDate } });
  res.status(201).json(request);
}

async function respondAsPartner(req, res) {
  const accept = requireBoolean(req.body.accept, 'accept');
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const outcome = await prisma.$transaction(async (transaction) => {
    const request = await transaction.shiftSwapRequest.findFirst({ where: { id: req.params.requestId, companyId: req.companyId, partnerEmployeeId: employeeId }, include: swapInclude });
    if (!request) throw new AppError(404, 'Shift swap request not found.');
    if (request.status !== 'PENDING_PARTNER') throw new AppError(409, 'This shift swap is no longer waiting for your response.');
    const status = accept ? 'PENDING_APPROVAL' : 'REJECTED';
    const now = new Date();
    const changed = await transaction.shiftSwapRequest.updateMany({ where: { id: request.id, companyId: req.companyId, partnerEmployeeId: employeeId, status: 'PENDING_PARTNER' }, data: { status, partnerRespondedAt: now } });
    if (changed.count !== 1) throw new AppError(409, 'Another response already changed this shift swap.');

    const recipientIds = new Set();
    const requesterMembership = await transaction.membership.findFirst({ where: { companyId: req.companyId, employeeId: request.requesterEmployeeId }, select: { userId: true } });
    if (requesterMembership) recipientIds.add(requesterMembership.userId);
    if (accept) {
      const managerIds = [request.requester.managerId, request.partner.managerId].filter(Boolean);
      if (managerIds.length) {
        const managers = await transaction.membership.findMany({ where: { companyId: req.companyId, employeeId: { in: managerIds }, role: 'MANAGER' }, select: { userId: true } });
        for (const manager of managers) recipientIds.add(manager.userId);
      }
    }
    if (recipientIds.size) {
      await createNotifications(transaction, [...recipientIds].map((userId) => ({
        companyId: req.companyId,
        userId,
        title: accept ? 'Shift swap ready for approval' : 'Shift swap declined',
        body: `${request.partner.firstName} ${request.partner.lastName} ${accept ? 'accepted' : 'declined'} the proposed shift swap.`,
      })));
    }
    return { ...request, status, partnerRespondedAt: now };
  }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: `shift_swap.partner_${accept ? 'accepted' : 'rejected'}`, entity: 'ShiftSwapRequest', entityId: outcome.id });
  res.json(outcome);
}

async function decideSwap(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['APPROVED', 'REJECTED']);
  const outcome = await prisma.$transaction(async (transaction) => {
    const request = await transaction.shiftSwapRequest.findFirst({ where: { id: req.params.requestId, companyId: req.companyId }, include: swapInclude });
    if (!request) throw new AppError(404, 'Shift swap request not found.');
    if (request.status !== 'PENDING_APPROVAL') throw new AppError(409, 'Both employees must accept before a manager or admin decides this request.');
    if (req.membership.employeeId && [request.requesterEmployeeId, request.partnerEmployeeId].includes(req.membership.employeeId)) {
      throw new AppError(403, 'A swap participant cannot approve their own request.');
    }
    if (req.membership.role === 'MANAGER'
      && request.requester.managerId !== req.membership.employeeId
      && request.partner.managerId !== req.membership.employeeId) {
      throw new AppError(403, 'This shift swap is outside your direct-report scope.');
    }

    if (status === 'APPROVED') {
      const assignments = [
        { employeeId: request.requesterEmployeeId, date: request.requesterDate },
        { employeeId: request.partnerEmployeeId, date: request.partnerDate },
      ];
      await assertNoSwapOverlap(transaction, req.companyId, assignments, request.id);
      await validateSwapAssignments(transaction, req.companyId, assignments, [request.requesterShiftId, request.partnerShiftId]);
      await applyShiftSwap(transaction, req.companyId, request);
    }
    const decidedAt = new Date();
    const changed = await transaction.shiftSwapRequest.updateMany({ where: { id: request.id, companyId: req.companyId, status: 'PENDING_APPROVAL' }, data: { status, approverId: req.membership.employeeId || null, decidedAt } });
    if (changed.count !== 1) throw new AppError(409, 'Another approver already decided this shift swap.');
    const memberships = await transaction.membership.findMany({ where: { companyId: req.companyId, employeeId: { in: [request.requesterEmployeeId, request.partnerEmployeeId] } }, select: { userId: true } });
    const uniqueUsers = [...new Set(memberships.map(({ userId }) => userId))];
    if (uniqueUsers.length) {
      await createNotifications(transaction, uniqueUsers.map((userId) => ({
        companyId: req.companyId,
        userId,
        title: `Shift swap ${status.toLowerCase()}`,
        body: `Your proposed shift swap was ${status.toLowerCase()}.`,
      })));
    }
    return { ...request, status, approverId: req.membership.employeeId || null, decidedAt };
  }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: `shift_swap.${status.toLowerCase()}`, entity: 'ShiftSwapRequest', entityId: outcome.id, metadata: { requesterDate: outcome.requesterDate.toISOString().slice(0, 10), partnerDate: outcome.partnerDate.toISOString().slice(0, 10) } });
  res.json(outcome);
}

async function cancelSwap(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  await prisma.$transaction(async (transaction) => {
    const request = await transaction.shiftSwapRequest.findFirst({ where: { id: req.params.requestId, companyId: req.companyId, requesterEmployeeId: employeeId }, select: { id: true, partnerEmployeeId: true } });
    if (!request) throw new AppError(404, 'Shift swap request not found.');
    const result = await transaction.shiftSwapRequest.updateMany({
      where: { id: request.id, companyId: req.companyId, status: { in: ['PENDING_PARTNER', 'PENDING_APPROVAL'] } },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    });
    if (result.count !== 1) throw new AppError(409, 'Only a pending shift swap request can be cancelled.');
    const partnerMembership = await transaction.membership.findFirst({ where: { companyId: req.companyId, employeeId: request.partnerEmployeeId }, select: { userId: true } });
    if (partnerMembership) {
      await createNotification(transaction, {
        companyId: req.companyId,
        userId: partnerMembership.userId,
        title: 'Shift swap cancelled',
        body: 'The employee who requested the shift swap cancelled it.',
      });
    }
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'shift_swap.cancelled', entity: 'ShiftSwapRequest', entityId: req.params.requestId });
  res.json({ ok: true });
}

module.exports = { listPartners, listSwaps, createSwap, respondAsPartner, decideSwap, cancelSwap };
