const test = require('node:test');
const assert = require('node:assert/strict');
const { assertNoManagerCycle } = require('../src/services/employee.service');
const { assertManagerEligible } = require('../src/services/employee.service');

function databaseFor(managerById) {
  return {
    employee: {
      findFirst: async ({ where }) => (Object.hasOwn(managerById, where.id) ? { managerId: managerById[where.id] } : null),
    },
    membership: { findFirst: async () => null },
    employeeInvite: { findFirst: async () => null },
  };
}

test('reporting assignment rejects a chain that would loop back to the employee', async () => {
  await assert.rejects(
    assertNoManagerCycle(databaseFor({ managerA: 'employeeA' }), 'companyA', 'employeeA', 'managerA'),
    { statusCode: 400 },
  );
});

test('reporting assignment accepts a valid same-company chain', async () => {
  await assert.doesNotReject(
    assertNoManagerCycle(databaseFor({ managerA: 'managerB', managerB: null }), 'companyA', 'employeeA', 'managerA'),
  );
});

test('reporting assignment rejects a manager reference missing from the selected company', async () => {
  await assert.rejects(
    assertNoManagerCycle(databaseFor({}), 'companyA', 'employeeA', 'managerFromOtherCompany'),
    { statusCode: 400 },
  );
});

test('manager eligibility is checked against the same company membership', async () => {
  let membershipQuery;
  const database = {
    employee: { findFirst: async () => ({ id: 'managerA' }) },
    membership: { findFirst: async (query) => { membershipQuery = query; return null; } },
    employeeInvite: { findFirst: async () => null },
  };
  await assert.rejects(assertManagerEligible(database, 'companyA', 'managerA'), { statusCode: 400 });
  assert.deepEqual(membershipQuery.where, { companyId: 'companyA', employeeId: 'managerA', role: 'MANAGER' });
});
