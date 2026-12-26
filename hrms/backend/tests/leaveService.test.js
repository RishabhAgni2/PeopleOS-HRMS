const test = require('node:test');
const assert = require('node:assert/strict');
const { getWorkUnits, createLeaveRequest, decideLeaveRequest, unitsForDays } = require('../src/services/leave.service');

test('working-day calculation excludes shift weekly offs and company holidays', () => {
  const units = getWorkUnits(
    new Date('2026-12-21T00:00:00.000Z'),
    new Date('2026-12-25T00:00:00.000Z'),
    [0, 6],
    [new Date('2026-12-23T00:00:00.000Z')],
    false,
  );
  assert.equal(units, 8);
});

test('per-day roster overrides and half-day requests affect billable units', () => {
  const start = new Date('2026-12-21T00:00:00.000Z');
  const end = new Date('2026-12-25T00:00:00.000Z');
  const roster = [
    { date: new Date('2026-12-22T00:00:00.000Z'), isOff: true, shift: null },
    { date: new Date('2026-12-24T00:00:00.000Z'), isOff: false, shift: { weeklyOffs: [4] } },
  ];

  assert.equal(getWorkUnits(start, end, [0, 6], [], false, roster), 6);
  assert.equal(getWorkUnits(start, start, [0, 6], [], true), 1);
  assert.throws(() => getWorkUnits(start, end, [0, 6], [], true), { statusCode: 400 });
  assert.equal(unitsForDays(1.5), 3);
});

test('leave submission reserves balance and records the request and ledger entry atomically', async () => {
  let balanceUpdate;
  let requestData;
  let entryData;
  const balance = { id: 'balance-a', availableUnits: 36, reservedUnits: 0 };
  const transaction = {
    leaveType: { findFirst: async () => ({ id: 'leave-type-a', name: 'Annual leave', annualAllowanceUnits: 36 }) },
    compOffRequest: { findFirst: async () => null },
    attendance: { findFirst: async () => null },
    leaveBalance: {
      findUnique: async () => balance,
      createMany: async () => ({ count: 1 }),
      updateMany: async (query) => { balanceUpdate = query; return { count: 1 }; },
    },
    leaveBalanceEntry: { create: async ({ data }) => { entryData = data; return { id: 'entry-a' }; } },
    leaveRequest: { create: async ({ data }) => { requestData = data; return { id: 'request-a', ...data }; } },
    notification: { create: async () => ({ id: 'notification-a' }) },
    pushDevice: { findMany: async () => [] },
    membership: { findMany: async () => [] },
  };
  const database = {
    employee: {
      findFirst: async () => ({
        id: 'employee-a', firstName: 'Demo', lastName: 'Person', shift: { weeklyOffs: [0, 6] }, manager: null,
      }),
    },
    leaveType: { findFirst: async () => ({ id: 'leave-type-a', name: 'Annual leave', annualAllowanceUnits: 36 }) },
    holiday: { findMany: async () => [] },
    rosterOverride: { findMany: async () => [] },
    $transaction: async (work) => work(transaction),
  };

  const result = await createLeaveRequest(database, {
    companyId: 'company-a',
    employeeId: 'employee-a',
    leaveTypeId: 'leave-type-a',
    startDate: new Date('2026-12-21T00:00:00.000Z'),
    endDate: new Date('2026-12-22T00:00:00.000Z'),
    today: new Date('2026-12-01T00:00:00.000Z'),
    halfDay: false,
    reason: 'Family event',
    actorUserId: 'user-a',
  });

  assert.equal(result.id, 'request-a');
  assert.equal(requestData.days, 2);
  assert.equal(balanceUpdate.where.availableUnits.gte, 4);
  assert.equal(balanceUpdate.data.availableUnits.decrement, 4);
  assert.equal(balanceUpdate.data.reservedUnits.increment, 4);
  assert.equal(entryData.action, 'RESERVE');
  assert.equal(entryData.deltaReservedUnits, 4);
});

test('leave request fails without creating a request when available balance is insufficient', async () => {
  let createdRequest = false;
  const transaction = {
    leaveType: { findFirst: async () => ({ id: 'leave-type-a', name: 'Annual leave', annualAllowanceUnits: 0 }) },
    compOffRequest: { findFirst: async () => null },
    attendance: { findFirst: async () => null },
    leaveBalance: {
      findUnique: async () => ({ id: 'balance-a', availableUnits: 0 }),
      createMany: async () => ({ count: 0 }),
      updateMany: async () => ({ count: 0 }),
    },
    leaveBalanceEntry: { create: async () => ({}) },
    leaveRequest: { create: async () => { createdRequest = true; return {}; } },
    notification: { create: async () => ({}) },
  };
  const database = {
    employee: { findFirst: async () => ({ id: 'employee-a', shift: null, manager: null }) },
    leaveType: { findFirst: async () => ({ id: 'leave-type-a', name: 'Annual leave', annualAllowanceUnits: 0 }) },
    holiday: { findMany: async () => [] },
    rosterOverride: { findMany: async () => [] },
    $transaction: async (work) => work(transaction),
  };

  await assert.rejects(createLeaveRequest(database, {
    companyId: 'company-a', employeeId: 'employee-a', leaveTypeId: 'leave-type-a',
    startDate: new Date('2026-12-21T00:00:00.000Z'), endDate: new Date('2026-12-21T00:00:00.000Z'),
    today: new Date('2026-12-01T00:00:00.000Z'), halfDay: false, reason: 'Time off', actorUserId: 'user-a',
  }), { statusCode: 409 });
  assert.equal(createdRequest, false);
});

test('approval atomically moves reserved leave to used and appends a decision action', async () => {
  let balanceUpdate;
  let entry;
  let action;
  const request = {
    id: 'request-a', companyId: 'company-a', employeeId: 'employee-a',
    leaveTypeId: 'type-a', balanceYear: 2026, days: 1, type: 'Annual leave', status: 'PENDING',
    employee: { membership: { userId: 'employee-user' } },
  };
  const transaction = {
    leaveRequest: {
      findFirst: async () => request,
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({ ...request, status: 'APPROVED' }),
    },
    employee: { findFirst: async () => ({ id: 'employee-a' }) },
    leaveBalance: {
      findUnique: async () => ({ id: 'balance-a', reservedUnits: 2 }),
      updateMany: async (query) => { balanceUpdate = query; return { count: 1 }; },
    },
    leaveBalanceEntry: { create: async ({ data }) => { entry = data; return {}; } },
    leaveApprovalAction: { create: async ({ data }) => { action = data; return {}; } },
    notification: { create: async () => ({}) },
    pushDevice: { findMany: async () => [] },
  };
  const database = { $transaction: async (work) => work(transaction) };

  const result = await decideLeaveRequest(database, {
    companyId: 'company-a', requestId: 'request-a', actorUserId: 'admin-user',
    actorEmployeeId: null, role: 'ADMIN', status: 'APPROVED', note: 'Approved',
  });

  assert.equal(result.status, 'APPROVED');
  assert.equal(balanceUpdate.where.reservedUnits.gte, 2);
  assert.equal(balanceUpdate.data.reservedUnits.decrement, 2);
  assert.equal(balanceUpdate.data.usedUnits.increment, 2);
  assert.equal(entry.action, 'CONSUME');
  assert.equal(action.actorUserId, 'admin-user');
});

test('manager cannot decide a leave request outside the direct-report hierarchy', async () => {
  const request = {
    id: 'request-a', employeeId: 'employee-a', status: 'PENDING',
    employee: { membership: null },
  };
  const transaction = {
    leaveRequest: { findFirst: async () => request },
    employee: { findFirst: async () => null },
  };
  const database = { $transaction: async (work) => work(transaction) };

  await assert.rejects(decideLeaveRequest(database, {
    companyId: 'company-a', requestId: 'request-a', actorUserId: 'manager-user',
    actorEmployeeId: 'manager-a', role: 'MANAGER', status: 'APPROVED',
  }), { statusCode: 403 });
});
