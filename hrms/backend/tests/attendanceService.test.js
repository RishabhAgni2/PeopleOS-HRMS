const test = require('node:test');
const assert = require('node:assert/strict');
const { recordPunchIn, recordPunchOut, runIdempotentPunch } = require('../src/services/attendance.service');

const punch = {
  companyId: 'company-a',
  employeeId: 'employee-a',
  workDate: new Date('2026-12-16T00:00:00.000Z'),
  checkIn: new Date('2026-12-16T03:30:00.000Z'),
  status: 'PRESENT',
  latitude: 12,
  longitude: 77,
  accuracyMeters: 10,
};

test('first punch creates the unique employee workday record', async () => {
  const attendance = { id: 'attendance-a', ...punch };
  const database = {
    attendance: {
      createMany: async () => ({ count: 1 }),
      findUnique: async () => ({ id: 'attendance-a', ...punch }),
    },
  };
  const result = await recordPunchIn(database, punch);
  assert.equal(result.created, true);
  assert.deepEqual(result.attendance, attendance);
});

test('an existing blank workday is claimed with a conditional update', async () => {
  const existing = { id: 'attendance-a', companyId: 'company-a', employeeId: 'employee-a', workDate: punch.workDate, checkIn: null, checkOut: null, status: 'PRESENT' };
  let updateQuery;
  const database = {
    attendance: {
      createMany: async () => ({ count: 0 }),
      findUnique: async () => existing,
      updateMany: async (query) => { updateQuery = query; return { count: 1 }; },
    },
  };
  const result = await recordPunchIn(database, punch);
  assert.equal(result.created, false);
  assert.equal(updateQuery.where.checkIn, null);
  assert.equal(updateQuery.where.checkOut, null);
  assert.equal(updateQuery.where.companyId, 'company-a');
});

test('competing punch-in requests cannot both claim one attendance row', async () => {
  const database = {
    attendance: {
      createMany: async () => ({ count: 0 }),
      findUnique: async () => ({ id: 'attendance-a', checkIn: null, checkOut: null, status: 'PRESENT' }),
      updateMany: async () => ({ count: 0 }),
    },
  };
  await assert.rejects(recordPunchIn(database, punch), { statusCode: 409 });
});

test('punch-in cannot overwrite a leave or other pre-existing day status', async () => {
  const database = {
    attendance: {
      createMany: async () => ({ count: 0 }),
      findUnique: async () => ({ id: 'attendance-a', checkIn: null, checkOut: null, status: 'LEAVE' }),
    },
  };
  await assert.rejects(recordPunchIn(database, punch), { statusCode: 409 });
});

test('only one concurrent punch-out can close an open session', async () => {
  let query;
  const database = {
    attendance: {
      updateMany: async (args) => { query = args; return { count: 1 }; },
      findUnique: async () => ({ id: 'attendance-a', checkOut: new Date() }),
    },
  };
  const result = await recordPunchOut(database, 'attendance-a', 'company-a', 'employee-a', { checkOut: new Date() });
  assert.equal(query.where.checkOut, null);
  assert.equal(query.where.companyId, 'company-a');
  assert.equal(result.id, 'attendance-a');
});

test('punch-out reports a conflict if another request already closed the session', async () => {
  const database = { attendance: { updateMany: async () => ({ count: 0 }) } };
  await assert.rejects(recordPunchOut(database, 'attendance-a', 'company-a', 'employee-a', { checkOut: new Date() }), { statusCode: 409 });
});

test('successful punch event and replay response are saved inside the punch transaction', async () => {
  let savedResponse;
  let savedEvent;
  const transaction = {
    punchIdempotency: {
      create: async () => ({ id: 'key-a' }),
      update: async ({ data }) => { savedResponse = data; return {}; },
    },
    punchEvent: { create: async ({ data }) => { savedEvent = data; return { id: 'event-a' }; } },
  };
  const database = { $transaction: async (work) => work(transaction) };
  const command = {
    companyId: 'company-a', employeeId: 'employee-a', operation: 'PUNCH_IN', key: 'request-a',
    requestPayload: { latitude: 12, longitude: 77, accuracyMeters: 10, locationId: null },
    occurredAt: new Date('2026-12-16T03:30:00.000Z'),
    location: { latitude: 12, longitude: 77, accuracyMeters: 10 },
  };

  const result = await runIdempotentPunch(database, command, async () => ({
    attendance: { id: 'attendance-a', checkIn: command.occurredAt },
    statusCode: 201,
  }));

  assert.equal(result.replayed, false);
  assert.equal(result.statusCode, 201);
  assert.equal(result.eventId, 'event-a');
  assert.equal(savedEvent.idempotencyId, 'key-a');
  assert.equal(savedEvent.operation, 'PUNCH_IN');
  assert.equal(savedResponse.responseStatus, 201);
  assert.equal(savedResponse.responseBody.id, 'attendance-a');
});

test('retrying a committed punch request returns the saved response without another punch', async () => {
  const duplicate = new Error('unique constraint');
  duplicate.code = 'P2002';
  let punchAttempted = false;
  const payload = { latitude: 12, longitude: 77, accuracyMeters: 10, locationId: null };
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const database = {
    $transaction: async (work) => work({
      punchIdempotency: { create: async () => { throw duplicate; } },
    }),
    punchIdempotency: {
      findUnique: async () => ({
        requestHash: hash,
        responseStatus: 201,
        responseBody: { id: 'attendance-a' },
        event: { id: 'event-a' },
      }),
    },
  };
  const result = await runIdempotentPunch(database, {
    companyId: 'company-a', employeeId: 'employee-a', operation: 'PUNCH_IN', key: 'request-a',
    requestPayload: payload, occurredAt: new Date(), location: payload,
  }, async () => { punchAttempted = true; return {}; });

  assert.equal(result.replayed, true);
  assert.deepEqual(result.attendance, { id: 'attendance-a' });
  assert.equal(result.statusCode, 201);
  assert.equal(punchAttempted, false);
});
