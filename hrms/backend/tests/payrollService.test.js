const test = require('node:test');
const assert = require('node:assert/strict');
const { Prisma } = require('@prisma/client');
const { createPayrollRun, transitionPayrollRun } = require('../src/services/payroll.service');

function employee(id, compensation = {}) {
  return {
    id,
    employeeCode: `EMP-${id}`,
    firstName: 'Demo',
    lastName: 'Worker',
    compensation: {
      employeeId: id,
      currency: 'INR',
      monthlyBasePay: new Prisma.Decimal('10000.10'),
      monthlyFixedAllowances: new Prisma.Decimal('250.25'),
      monthlyDeductions: new Prisma.Decimal('100.35'),
      ...compensation,
    },
  };
}

test('payroll snapshot calculates net pay with decimal-safe cents and stores a fixed employee snapshot', async () => {
  let lineData;
  const run = { id: 'run-a', status: 'DRAFT' };
  const transaction = {
    payrollRun: {
      create: async ({ data }) => ({ ...run, ...data }),
      findUnique: async () => ({ ...run, _count: { lines: 1 } }),
    },
    payrollLine: { createMany: async ({ data }) => { lineData = data; return { count: data.length }; } },
  };
  const database = {
    employee: { findMany: async () => [employee('a')] },
    employeeCompensation: { findMany: async () => [employee('a').compensation] },
    $transaction: async (work) => work(transaction),
  };

  const result = await createPayrollRun(database, {
    companyId: 'company-a',
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
    periodEnd: new Date('2026-12-31T00:00:00.000Z'),
    earliestPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
    createdByUserId: 'admin-user',
  });

  assert.equal(result.status, 'DRAFT');
  assert.equal(lineData[0].basePay, '10000.10');
  assert.equal(lineData[0].fixedAllowances, '250.25');
  assert.equal(lineData[0].grossPay, '10250.35');
  assert.equal(lineData[0].netPay, '10150.00');
});

test('payroll run cannot be created until every active employee has compensation', async () => {
  let transactionStarted = false;
  const database = {
    employee: { findMany: async () => [{ id: 'a', employeeCode: 'EMP-A', compensation: null }] },
    employeeCompensation: { findMany: async () => [] },
    $transaction: async () => { transactionStarted = true; },
  };

  await assert.rejects(createPayrollRun(database, {
    companyId: 'company-a',
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
    periodEnd: new Date('2026-12-31T00:00:00.000Z'),
    earliestPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
    createdByUserId: 'admin-user',
  }), { statusCode: 409 });
  assert.equal(transactionStarted, false);
});

test('payroll run rejects mixed currencies in one company snapshot', async () => {
  const database = {
    employee: { findMany: async () => [employee('a'), employee('b')] },
    employeeCompensation: { findMany: async () => [employee('a').compensation, employee('b', { currency: 'USD' }).compensation] },
    $transaction: async () => { throw new Error('must not create mixed currency run'); },
  };

  await assert.rejects(createPayrollRun(database, {
    companyId: 'company-a',
    periodStart: new Date('2026-12-01T00:00:00.000Z'),
    periodEnd: new Date('2026-12-31T00:00:00.000Z'),
    earliestPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
    createdByUserId: 'admin-user',
  }), { statusCode: 409 });
});

test('payroll review and finalization use conditional status transitions', async () => {
  let updateQuery;
  let updateData;
  const database = {
    payrollRun: {
      findFirst: async () => ({ id: 'run-a', status: 'DRAFT' }),
      updateMany: async ({ where, data }) => { updateQuery = where; updateData = data; return { count: 1 }; },
    },
  };

  await transitionPayrollRun(database, {
    companyId: 'company-a', runId: 'run-a', actorUserId: 'admin-user', nextStatus: 'REVIEWED',
  });
  assert.equal(updateQuery.companyId, 'company-a');
  assert.equal(updateQuery.status, 'DRAFT');
  assert.equal(updateData.status, 'REVIEWED');
  assert.equal(updateData.reviewedByUserId, 'admin-user');
});
