const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const payrollService = require('../services/payroll.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireDate, requireInteger, requireText } = require('../utils/validation');

function dateOnly(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, `${field} must use YYYY-MM-DD format.`);
  }
  return requireDate(value, field);
}

function money(value, field) {
  const amount = requireText(String(value ?? ''), field, 20);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) {
    throw new AppError(400, `${field} must be a non-negative amount with up to two decimals.`);
  }
  return amount;
}

async function listCompensation(req, res) {
  const page = requireInteger(req.query.page ?? '1', 'page', 1, 1_000_000);
  const limit = requireInteger(req.query.limit ?? '50', 'limit', 1, 100);
  const result = await payrollService.listCompensation(prisma, {
    companyId: req.companyId,
    skip: (page - 1) * limit,
    take: limit,
  });
  res.json({
    data: result.data,
    meta: { page, limit, total: result.total, pageCount: Math.ceil(result.total / limit) },
  });
}

async function setCompensation(req, res) {
  const currency = requireText(req.body.currency, 'currency', 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new AppError(400, 'currency must be a three-letter ISO-style code.');
  const compensation = await payrollService.setCompensation(prisma, {
    companyId: req.companyId,
    employeeId: requireText(req.params.employeeId, 'employeeId', 100),
    currency,
    monthlyBasePay: money(req.body.monthlyBasePay, 'monthlyBasePay'),
    monthlyFixedAllowances: money(req.body.monthlyFixedAllowances ?? '0', 'monthlyFixedAllowances'),
    monthlyDeductions: money(req.body.monthlyDeductions ?? '0', 'monthlyDeductions'),
    effectiveFrom: dateOnly(req.body.effectiveFrom, 'effectiveFrom'),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'payroll.compensation_updated',
    entity: 'EmployeeCompensation',
    entityId: compensation.employeeId,
  });
  res.json(compensation);
}

async function createPayrollRun(req, res) {
  const periodStart = dateOnly(req.body.periodStart, 'periodStart');
  if (periodStart.getUTCDate() !== 1) throw new AppError(400, 'Payroll periodStart must be the first day of a month.');
  const periodEnd = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + 1, 0));
  if (req.body.periodEnd !== undefined && dateOnly(req.body.periodEnd, 'periodEnd').getTime() !== periodEnd.getTime()) {
    throw new AppError(400, 'Payroll periodEnd must be the last day of the selected month.');
  }

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const today = dateForCompany(new Date(), company.timezone);
  const earliestPeriodStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const latestPeriodStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 1));
  if (periodStart >= latestPeriodStart) throw new AppError(400, 'Payroll can be prepared for the current or next calendar month.');

  const run = await payrollService.createPayrollRun(prisma, {
    companyId: req.companyId,
    periodStart,
    periodEnd,
    earliestPeriodStart,
    createdByUserId: req.user.id,
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'payroll.run_created', entity: 'PayrollRun', entityId: run.id });
  res.status(201).json(run);
}

async function listPayrollRuns(req, res) {
  res.json(await payrollService.listPayrollRuns(prisma, req.companyId));
}

async function getPayrollRun(req, res) {
  res.json(await payrollService.getPayrollRun(prisma, {
    companyId: req.companyId,
    runId: requireText(req.params.runId, 'runId', 100),
  }));
}

async function reviewPayrollRun(req, res) {
  const run = await payrollService.transitionPayrollRun(prisma, {
    companyId: req.companyId,
    runId: requireText(req.params.runId, 'runId', 100),
    actorUserId: req.user.id,
    nextStatus: 'REVIEWED',
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'payroll.run_reviewed', entity: 'PayrollRun', entityId: run.id });
  res.json(run);
}

async function finalizePayrollRun(req, res) {
  const run = await payrollService.transitionPayrollRun(prisma, {
    companyId: req.companyId,
    runId: requireText(req.params.runId, 'runId', 100),
    actorUserId: req.user.id,
    nextStatus: 'FINALIZED',
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'payroll.run_finalized', entity: 'PayrollRun', entityId: run.id });
  res.json(run);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

async function exportPayrollRun(req, res) {
  const run = await payrollService.getPayrollRun(prisma, {
    companyId: req.companyId,
    runId: requireText(req.params.runId, 'runId', 100),
  });
  if (run.status !== 'FINALIZED') throw new AppError(409, 'Payroll CSV is available after finalization.');
  const rows = [
    ['Employee code', 'Employee', 'Currency', 'Base pay', 'Allowances', 'Deductions', 'Gross pay', 'Net pay'],
    ...run.lines.map((line) => [line.employeeCode, line.employeeName, line.currency, line.basePay, line.fixedAllowances, line.deductions, line.grossPay, line.netPay]),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const month = run.periodStart.toISOString().slice(0, 7);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="payroll-${month}.csv"`);
  res.send(csv);
}

module.exports = {
  listCompensation,
  setCompensation,
  createPayrollRun,
  listPayrollRuns,
  getPayrollRun,
  reviewPayrollRun,
  finalizePayrollRun,
  exportPayrollRun,
};
