const { Prisma } = require('@prisma/client');
const { AppError } = require('../utils/errors');

function moneyToCents(value) {
  return BigInt(new Prisma.Decimal(value).mul(100).toFixed(0));
}

function centsToDecimalString(value) {
  const decimal = new Prisma.Decimal(value.toString()).div(100).toDecimalPlaces(2);
  return decimal.toFixed(2);
}

function serializeCompensation(compensation) {
  return {
    currency: compensation.currency,
    monthlyBasePay: compensation.monthlyBasePay.toFixed(2),
    monthlyFixedAllowances: compensation.monthlyFixedAllowances.toFixed(2),
    monthlyDeductions: compensation.monthlyDeductions.toFixed(2),
    effectiveFrom: compensation.effectiveFrom,
  };
}

async function setCompensation(database, { companyId, employeeId, currency, monthlyBasePay, monthlyFixedAllowances, monthlyDeductions, effectiveFrom }) {
  const employee = await database.employee.findFirst({
    where: { id: employeeId, companyId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!employee) throw new AppError(404, 'Active employee not found in this company.');
  const grossPay = new Prisma.Decimal(monthlyBasePay).plus(monthlyFixedAllowances);
  if (new Prisma.Decimal(monthlyDeductions).greaterThan(grossPay)) {
    throw new AppError(400, 'Monthly deductions cannot exceed base pay plus fixed allowances.');
  }
  const previous = await database.employeeCompensation.findUnique({ where: { employeeId } });
  if (previous && previous.companyId !== companyId) throw new AppError(404, 'Employee compensation not found in this company.');

  try {
    const compensation = await database.employeeCompensation.upsert({
      where: { employeeId },
      create: {
        companyId,
        employeeId,
        currency,
        monthlyBasePay,
        monthlyFixedAllowances,
        monthlyDeductions,
        effectiveFrom,
      },
      update: { currency, monthlyBasePay, monthlyFixedAllowances, monthlyDeductions, effectiveFrom },
    });
    return { employeeId, ...serializeCompensation(compensation) };
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'This employee compensation record conflicts with another company record.');
    throw error;
  }
}

async function listCompensation(database, { companyId, skip, take }) {
  const [employees, total] = await Promise.all([
    database.employee.findMany({
      where: { companyId, status: 'ACTIVE' },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      skip,
      take,
    }),
    database.employee.count({ where: { companyId, status: 'ACTIVE' } }),
  ]);
  const compensations = employees.length === 0 ? [] : await database.employeeCompensation.findMany({
    where: { companyId, employeeId: { in: employees.map(({ id }) => id) } },
  });
  const compensationByEmployee = new Map(compensations.map((compensation) => [compensation.employeeId, compensation]));
  return {
    data: employees.map((employee) => ({
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
      compensation: compensationByEmployee.has(employee.id)
        ? serializeCompensation(compensationByEmployee.get(employee.id))
        : null,
    })),
    total,
  };
}

async function createPayrollRun(database, { companyId, periodStart, periodEnd, createdByUserId, earliestPeriodStart }) {
  const employees = await database.employee.findMany({
    where: { companyId, status: 'ACTIVE' },
    orderBy: [{ employeeCode: 'asc' }],
  });
  if (employees.length === 0) throw new AppError(409, 'There are no active employees for this payroll period.');

  const compensations = await database.employeeCompensation.findMany({
    where: {
      companyId,
      employeeId: { in: employees.map(({ id }) => id) },
      effectiveFrom: { lte: periodStart },
    },
  });
  const compensationByEmployee = new Map(compensations.map((compensation) => [compensation.employeeId, compensation]));
  const employeesWithCompensation = employees.map((employee) => ({
    ...employee,
    compensation: compensationByEmployee.get(employee.id),
  }));

  const missing = employeesWithCompensation.filter((employee) => !employee.compensation);
  if (missing.length > 0) {
    const employeeCodes = missing.slice(0, 10).map(({ employeeCode }) => employeeCode).join(', ');
    throw new AppError(409, `Set compensation effective by the period start for every active employee. Missing: ${employeeCodes}.`);
  }
  if (periodStart < earliestPeriodStart) {
    throw new AppError(400, 'Payroll snapshots cannot be created for periods before the current company month.');
  }

  const currencies = new Set(employeesWithCompensation.map(({ compensation }) => compensation.currency));
  if (currencies.size !== 1) throw new AppError(409, 'All employees in one payroll run must use the same currency.');

  const lines = employeesWithCompensation.map((employee) => {
    const compensation = employee.compensation;
    const baseCents = moneyToCents(compensation.monthlyBasePay);
    const allowanceCents = moneyToCents(compensation.monthlyFixedAllowances);
    const deductionCents = moneyToCents(compensation.monthlyDeductions);
    const grossCents = baseCents + allowanceCents;
    if (deductionCents > grossCents) {
      throw new AppError(409, `Deductions exceed gross monthly pay for employee ${employee.employeeCode}.`);
    }

    return {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: `${employee.firstName} ${employee.lastName}`,
      currency: compensation.currency,
      basePay: centsToDecimalString(baseCents),
      fixedAllowances: centsToDecimalString(allowanceCents),
      deductions: centsToDecimalString(deductionCents),
      grossPay: centsToDecimalString(grossCents),
      netPay: centsToDecimalString(grossCents - deductionCents),
    };
  });

  try {
    return await database.$transaction(async (transaction) => {
      const run = await transaction.payrollRun.create({
        data: { companyId, periodStart, periodEnd, createdByUserId },
      });
      await transaction.payrollLine.createMany({
        data: lines.map((line) => ({ payrollRunId: run.id, ...line })),
      });
      return transaction.payrollRun.findUnique({
        where: { id: run.id },
        include: { _count: { select: { lines: true } } },
      });
    });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'A payroll run already exists for this company and month.');
    throw error;
  }
}

async function listPayrollRuns(database, companyId) {
  return database.payrollRun.findMany({
    where: { companyId },
    include: { _count: { select: { lines: true } } },
    orderBy: { periodStart: 'desc' },
    take: 36,
  });
}

async function getPayrollRun(database, { companyId, runId }) {
  const run = await database.payrollRun.findFirst({
    where: { id: runId, companyId },
    include: { lines: { orderBy: { employeeCode: 'asc' } } },
  });
  if (!run) throw new AppError(404, 'Payroll run not found.');
  return run;
}

async function transitionPayrollRun(database, { companyId, runId, actorUserId, nextStatus }) {
  const expectedStatus = nextStatus === 'REVIEWED' ? 'DRAFT' : 'REVIEWED';
  const run = await database.payrollRun.findFirst({ where: { id: runId, companyId } });
  if (!run) throw new AppError(404, 'Payroll run not found.');

  const changed = await database.payrollRun.updateMany({
    where: { id: runId, companyId, status: expectedStatus },
    data: nextStatus === 'REVIEWED'
      ? { status: 'REVIEWED', reviewedByUserId: actorUserId }
      : { status: 'FINALIZED', finalizedByUserId: actorUserId, finalizedAt: new Date() },
  });
  if (changed.count !== 1) throw new AppError(409, `Payroll run must be ${expectedStatus.toLowerCase()} before this action.`);
  return getPayrollRun(database, { companyId, runId });
}

module.exports = {
  setCompensation,
  listCompensation,
  createPayrollRun,
  listPayrollRuns,
  getPayrollRun,
  transitionPayrollRun,
};
