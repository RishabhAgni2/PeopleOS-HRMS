const test = require('node:test');
const assert = require('node:assert/strict');
const { hasPermission } = require('../src/policies/permissions');
const { requirePermission } = require('../src/middleware/requirePermission');

test('legacy roles map to least-privilege business permissions', () => {
  assert.equal(hasPermission('ADMIN', 'employees:manage'), true);
  assert.equal(hasPermission('MANAGER', 'employees:read'), true);
  assert.equal(hasPermission('MANAGER', 'employees:manage'), false);
  assert.equal(hasPermission('EMPLOYEE', 'attendance:self'), true);
  assert.equal(hasPermission('EMPLOYEE', 'reports:read:company'), false);
  assert.equal(hasPermission('ADMIN', 'payroll:manage'), true);
  assert.equal(hasPermission('MANAGER', 'payroll:manage'), false);
  assert.equal(hasPermission('EMPLOYEE', 'payroll:manage'), false);
  assert.equal(hasPermission('MANAGER', 'requests:decide'), true);
  assert.equal(hasPermission('ADMIN', 'requests:decide'), true);
  assert.equal(hasPermission('EMPLOYEE', 'requests:decide'), false);
  assert.equal(hasPermission('ADMIN', 'attendance:company'), true);
  assert.equal(hasPermission('MANAGER', 'attendance:company'), false);
  assert.equal(hasPermission('EMPLOYEE', 'attendance:company'), false);
  assert.equal(hasPermission('UNKNOWN', 'employees:read'), false);
});

test('permission middleware rejects missing and insufficient memberships', async () => {
  const middleware = requirePermission('employees:manage');
  const call = (membership) => new Promise((resolve) => {
    middleware({ membership }, {}, (error) => resolve(error));
  });
  assert.equal((await call(null)).statusCode, 403);
  assert.equal((await call({ role: 'MANAGER' })).statusCode, 403);
  assert.equal(await call({ role: 'ADMIN' }), undefined);
});
