const test = require('node:test');
const assert = require('node:assert/strict');

function loadController(database) {
  const databasePath = require.resolve('../src/config/database');
  require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: database };
  delete require.cache[require.resolve('../src/controllers/employee.controller')];
  return require('../src/controllers/employee.controller');
}

test('employee directory paginates and scopes manager results before querying', async () => {
  let findArgs;
  let countArgs;
  const controller = loadController({
    employee: {
      findMany: async (args) => { findArgs = args; return []; },
      count: async (args) => { countArgs = args; return 37; },
    },
    membership: { findMany: async () => [] },
    employeeInvite: { findMany: async () => [] },
    department: { findFirst: async () => ({ id: 'dept-a' }) },
  });
  let response;

  await controller.listEmployees({
    companyId: 'company-a',
    membership: { role: 'MANAGER', employeeId: 'manager-a' },
    query: { page: '2', limit: '10', status: 'ACTIVE', q: 'sam', departmentId: 'dept-a' },
  }, { json: (body) => { response = body; } });

  assert.equal(findArgs.where.companyId, 'company-a');
  assert.equal(findArgs.where.managerId, 'manager-a');
  assert.equal(findArgs.where.departmentId, 'dept-a');
  assert.equal(findArgs.where.status, 'ACTIVE');
  assert.deepEqual(findArgs.where.AND[0].OR[0], { firstName: { contains: 'sam', mode: 'insensitive' } });
  assert.equal(findArgs.skip, 10);
  assert.equal(findArgs.take, 10);
  assert.deepEqual(countArgs.where, findArgs.where);
  assert.deepEqual(response.meta, { page: 2, limit: 10, total: 37, pageCount: 4 });
});

test('employee directory hides all other records from an employee membership', async () => {
  let findArgs;
  const controller = loadController({
    employee: {
      findMany: async (args) => { findArgs = args; return []; },
      count: async () => 0,
    },
    membership: { findMany: async () => [] },
    employeeInvite: { findMany: async () => [] },
    department: { findFirst: async () => null },
  });

  await controller.listEmployees({
    companyId: 'company-a',
    membership: { role: 'EMPLOYEE', employeeId: 'employee-a' },
    query: {},
  }, { json: () => {} });

  assert.equal(findArgs.where.companyId, 'company-a');
  assert.equal(findArgs.where.id, 'employee-a');
  assert.equal(findArgs.where.status, undefined);
});

test('pending invitation listing never selects the stored invitation hash', async () => {
  let query;
  let response;
  const row = {
    id: 'invite-1', employeeId: 'employee-1', role: 'EMPLOYEE',
    expiresAt: new Date('2026-12-20T00:00:00Z'), usedAt: null,
    createdAt: new Date('2026-12-10T00:00:00Z'),
    employee: { id: 'employee-1', firstName: 'Demo', lastName: 'User', employeeCode: 'E-1', status: 'ACTIVE' },
  };
  const controller = loadController({
    employeeInvite: {
      findMany: async (args) => { query = args; return [row]; },
      count: async () => 1,
    },
  });

  await controller.listInvitations({
    companyId: 'company-a', membership: { role: 'ADMIN' }, query: { status: 'PENDING' },
  }, { json: (body) => { response = body; } });

  assert.equal(query.where.companyId, 'company-a');
  assert.equal(Object.hasOwn(query.select, 'codeHash'), false);
  assert.equal(Object.hasOwn(response.data[0], 'codeHash'), false);
});

test('employee profile update rejects a department from another company', async () => {
  let departmentQuery;
  const controller = loadController({
    employee: { findFirst: async () => ({ id: 'employee-a', managerId: null }) },
    department: { findFirst: async (query) => { departmentQuery = query; return null; } },
  });

  await assert.rejects(controller.updateEmployee({
    companyId: 'company-a',
    user: { id: 'admin-a' },
    membership: { role: 'ADMIN', employeeId: null },
    params: { id: 'employee-a' },
    body: { departmentId: 'dept-from-b' },
  }, { json: () => {} }), { statusCode: 400 });

  assert.deepEqual(departmentQuery.where, { id: 'dept-from-b', companyId: 'company-a' });
});

test('employee role endpoint cannot downgrade a company administrator', async () => {
  const controller = loadController({
    employee: { findFirst: async () => ({ id: 'employee-admin' }) },
    $transaction: async (callback) => callback({
      membership: { findFirst: async () => ({ id: 'membership-admin', role: 'ADMIN' }) },
      employeeInvite: { findFirst: async () => null },
    }),
  });

  await assert.rejects(controller.updateEmployeeRole({
    companyId: 'company-a',
    user: { id: 'actor-admin' },
    membership: { role: 'ADMIN', employeeId: null },
    params: { id: 'employee-admin' },
    body: { role: 'EMPLOYEE' },
  }, { json: () => {} }), { statusCode: 403 });
});
