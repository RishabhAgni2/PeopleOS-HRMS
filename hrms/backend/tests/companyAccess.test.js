const test = require('node:test');
const assert = require('node:assert/strict');

function loadMiddlewareWithMembership(result) {
  const databasePath = require.resolve('../src/config/database');
  require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: { membership: { findUnique: async () => result } },
  };
  delete require.cache[require.resolve('../src/middleware/companyAccess')];
  return require('../src/middleware/companyAccess');
}

function invoke(middleware, req) {
  return new Promise((resolve) => {
    middleware(req, {}, (error) => resolve({ error, req }));
  });
}

test('company access rejects a company without a matching database membership', async () => {
  const { requireCompany } = loadMiddlewareWithMembership(null);
  const { error } = await invoke(requireCompany, {
    header: () => 'another-company',
    user: { id: 'user-1' },
  });
  assert.equal(error.statusCode, 403);
});

test('company access resolves the requested company only through the signed-in user membership', async () => {
  const membership = { companyId: 'company-1', userId: 'user-1', role: 'EMPLOYEE', employeeId: 'employee-1' };
  const { requireCompany } = loadMiddlewareWithMembership(membership);
  const { error, req } = await invoke(requireCompany, {
    header: () => 'company-1',
    user: { id: 'user-1' },
  });
  assert.equal(error, undefined);
  assert.equal(req.companyId, 'company-1');
  assert.equal(req.membership, membership);
});

test('company selection is required before membership resolution', async () => {
  const { requireCompany } = loadMiddlewareWithMembership(null);
  const { error } = await invoke(requireCompany, {
    header: () => null,
    user: { id: 'user-1' },
  });
  assert.equal(error.statusCode, 400);
});

test('inactive employee memberships cannot access company APIs', async () => {
  const membership = { employee: { status: 'INACTIVE' }, role: 'EMPLOYEE' };
  const { requireCompany } = loadMiddlewareWithMembership(membership);
  const { error } = await invoke(requireCompany, {
    header: () => 'company-1',
    user: { id: 'user-1' },
  });
  assert.equal(error.statusCode, 403);
});

test('a membership pointing at another company’s employee record is rejected', async () => {
  const membership = { employee: { status: 'ACTIVE', companyId: 'company-b' }, role: 'MANAGER' };
  const { requireCompany } = loadMiddlewareWithMembership(membership);
  const { error } = await invoke(requireCompany, {
    header: () => 'company-a',
    user: { id: 'user-1' },
  });
  assert.equal(error.statusCode, 403);
});
