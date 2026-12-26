const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const compOffService = require('../services/compoff.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireOneOf, requireText } = require('../utils/validation');
const { parseWorkDate } = require('../services/punchRequest.service');

async function getEmployeeScope(req) {
  if (req.membership.role === 'EMPLOYEE') {
    return req.membership.employeeId ? [req.membership.employeeId] : [];
  }
  if (req.membership.role === 'MANAGER') {
    if (!req.membership.employeeId) return [];
    const reports = await prisma.employee.findMany({
      where: { companyId: req.companyId, managerId: req.membership.employeeId },
      select: { id: true },
    });
    return reports.map(({ id }) => id);
  }
  return undefined;
}

async function listCompOff(req, res) {
  const status = req.query.status === undefined
    ? 'ALL'
    : requireOneOf(req.query.status, 'status', ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']);
  const [company, employeeIds] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } }),
    getEmployeeScope(req),
  ]);
  const today = dateForCompany(new Date(), company.timezone);
  const [requests, myBalance] = await Promise.all([
    compOffService.listRequests(prisma, { companyId: req.companyId, employeeIds, status }),
    req.membership.employeeId
      ? compOffService.getEmployeeBalance(prisma, { companyId: req.companyId, employeeId: req.membership.employeeId, today })
      : Promise.resolve({ balance: { availableUnits: 0, reservedUnits: 0, usedUnits: 0 }, credits: [], requests: [] }),
  ]);
  const myRequests = myBalance.requests.map((request) => ({
    ...request,
    canCancel: request.status === 'PENDING'
      || (request.status === 'APPROVED' && request.requestType === 'REDEEM' && request.date > today),
  }));
  res.json({
    requests,
    balance: myBalance.balance,
    credits: myBalance.credits,
    myRequests,
    canRequest: Boolean(req.membership.employeeId),
  });
}

async function createEarnRequest(req, res) {
  if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const date = parseWorkDate(req.body.date);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const request = await compOffService.createEarnRequest(prisma, {
    companyId: req.companyId,
    employeeId: req.membership.employeeId,
    date,
    today: dateForCompany(new Date(), company.timezone),
    reason: requireText(req.body.reason, 'reason', 500),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'comp_off.earning_requested',
    entity: 'CompOffRequest',
    entityId: request.id,
    metadata: { date: req.body.date, units: request.units },
  });
  res.status(201).json(request);
}

async function createRedeemRequest(req, res) {
  if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const date = parseWorkDate(req.body.date);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const request = await compOffService.createRedeemRequest(prisma, {
    companyId: req.companyId,
    employeeId: req.membership.employeeId,
    actorUserId: req.user.id,
    date,
    today: dateForCompany(new Date(), company.timezone),
    reason: requireText(req.body.reason, 'reason', 500),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'comp_off.redemption_requested',
    entity: 'CompOffRequest',
    entityId: request.id,
    metadata: { date: req.body.date, units: request.units },
  });
  res.status(201).json(request);
}

async function decideCompOffRequest(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['APPROVED', 'REJECTED']);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const request = await compOffService.decideRequest(prisma, {
    companyId: req.companyId,
    requestId: requireText(req.params.requestId, 'requestId', 100),
    actorUserId: req.user.id,
    actorEmployeeId: req.membership.employeeId,
    role: req.membership.role,
    status,
    today: dateForCompany(new Date(), company.timezone),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: `comp_off.${status.toLowerCase()}`,
    entity: 'CompOffRequest',
    entityId: request.id,
    metadata: { requestType: request.requestType, date: request.date.toISOString().slice(0, 10), units: request.units },
  });
  res.json(request);
}

async function cancelCompOffRequest(req, res) {
  if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const request = await compOffService.cancelRequest(prisma, {
    companyId: req.companyId,
    requestId: requireText(req.params.requestId, 'requestId', 100),
    employeeId: req.membership.employeeId,
    actorUserId: req.user.id,
    today: dateForCompany(new Date(), company.timezone),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'comp_off.cancelled',
    entity: 'CompOffRequest',
    entityId: request.id,
    metadata: { requestType: request.requestType, date: request.date.toISOString().slice(0, 10) },
  });
  res.json(request);
}

module.exports = { listCompOff, createEarnRequest, createRedeemRequest, decideCompOffRequest, cancelCompOffRequest };
