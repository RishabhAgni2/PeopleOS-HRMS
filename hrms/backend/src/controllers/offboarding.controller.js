const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const offboardingService = require('../services/offboarding.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireOneOf, requireText } = require('../utils/validation');
const { parseWorkDate } = require('../services/punchRequest.service');

function optionalText(value, field, maxLength = 500) {
  if (value === undefined || value === null || value === '') return undefined;
  return requireText(value, field, maxLength);
}

async function listCases(req, res) {
  const status = req.query.status === undefined
    ? 'ALL'
    : requireOneOf(req.query.status, 'status', ['OPEN', 'COMPLETED', 'CANCELLED', 'ALL']);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const cases = await offboardingService.listCases(prisma, {
    companyId: req.companyId,
    status,
    today: dateForCompany(new Date(), company.timezone),
  });
  res.json(cases);
}

async function createCase(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const lastWorkingDate = parseWorkDate(req.body.lastWorkingDate);
  const today = dateForCompany(new Date(), company.timezone);
  if (lastWorkingDate < today) throw new AppError(400, 'Last working date must be today or a future company-local date.');

  const offboardingCase = await offboardingService.createCase(prisma, {
    companyId: req.companyId,
    employeeId: requireText(req.body.employeeId, 'employeeId', 100),
    lastWorkingDate,
    reason: requireText(req.body.reason, 'reason', 500),
    actorUserId: req.user.id,
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'offboarding.started',
    entity: 'OffboardingCase',
    entityId: offboardingCase.id,
    metadata: { employeeId: offboardingCase.employeeId, lastWorkingDate: req.body.lastWorkingDate },
  });
  res.status(201).json(offboardingCase);
}

async function updateTask(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['PENDING', 'COMPLETED', 'NOT_APPLICABLE']);
  const task = await offboardingService.updateTask(prisma, {
    companyId: req.companyId,
    caseId: requireText(req.params.caseId, 'caseId', 100),
    taskId: requireText(req.params.taskId, 'taskId', 100),
    status,
    notes: optionalText(req.body.notes, 'notes'),
    actorUserId: req.user.id,
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'offboarding.task_updated',
    entity: 'OffboardingTask',
    entityId: task.id,
    metadata: { taskType: task.taskType, status: task.status },
  });
  res.json(task);
}

async function completeCase(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const offboardingCase = await offboardingService.completeCase(prisma, {
    companyId: req.companyId,
    caseId: requireText(req.params.caseId, 'caseId', 100),
    today: dateForCompany(new Date(), company.timezone),
    actorUserId: req.user.id,
  });
  const { cancelledShiftSwapCount, cancelledShiftSwapIds, ...response } = offboardingCase;
  await Promise.all([
    recordAuditEvent({
      companyId: req.companyId,
      actorId: req.user.id,
      action: 'offboarding.completed',
      entity: 'OffboardingCase',
      entityId: offboardingCase.id,
      metadata: {
        employeeId: offboardingCase.employeeId,
        lastWorkingDate: offboardingCase.lastWorkingDate.toISOString().slice(0, 10),
        cancelledShiftSwapCount,
      },
    }),
    ...cancelledShiftSwapIds.map((shiftSwapId) => recordAuditEvent({
      companyId: req.companyId,
      actorId: req.user.id,
      action: 'shift_swap.cancelled_by_offboarding',
      entity: 'ShiftSwapRequest',
      entityId: shiftSwapId,
      metadata: { offboardingCaseId: offboardingCase.id },
    })),
  ]);
  res.json(response);
}

async function cancelCase(req, res) {
  const offboardingCase = await offboardingService.cancelCase(prisma, {
    companyId: req.companyId,
    caseId: requireText(req.params.caseId, 'caseId', 100),
    actorUserId: req.user.id,
    reason: optionalText(req.body?.reason, 'reason'),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'offboarding.cancelled',
    entity: 'OffboardingCase',
    entityId: offboardingCase.id,
    metadata: { employeeId: offboardingCase.employeeId },
  });
  res.json(offboardingCase);
}

module.exports = { listCases, createCase, updateTask, completeCase, cancelCase };
