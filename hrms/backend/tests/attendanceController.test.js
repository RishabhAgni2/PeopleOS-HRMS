const test = require('node:test');
const assert = require('node:assert/strict');

function loadController(database) {
  const databasePath = require.resolve('../src/config/database');
  require.cache[databasePath] = { id: databasePath, filename: databasePath, loaded: true, exports: database };
  delete require.cache[require.resolve('../src/controllers/attendance.controller')];
  return require('../src/controllers/attendance.controller');
}

test('monthly summary uses bounded company-month aggregation instead of loading every attendance row', async () => {
  let aggregateQuery;
  let response;
  const controller = loadController({
    company: { findUniqueOrThrow: async () => ({ timezone: 'Asia/Kolkata' }) },
    attendance: {
      groupBy: async (query) => {
        aggregateQuery = query;
        return [
          { status: 'PRESENT', _count: { _all: 4 }, _sum: { totalMinutes: 1920, overtimeMinutes: 60 } },
          { status: 'HALF_DAY', _count: { _all: 1 }, _sum: { totalMinutes: 120, overtimeMinutes: 0 } },
        ];
      },
    },
  });

  await controller.getMonthlySummary({
    companyId: 'company-a',
    membership: { employeeId: 'employee-a' },
  }, { json: (body) => { response = body; } });

  assert.deepEqual(aggregateQuery.by, ['status']);
  assert.deepEqual(aggregateQuery.where.companyId, 'company-a');
  assert.equal(aggregateQuery.where.employeeId, 'employee-a');
  assert.ok(aggregateQuery.where.workDate.gte < aggregateQuery.where.workDate.lt);
  assert.equal(response.present, 4);
  assert.equal(response.halfDay, 1);
  assert.equal(response.hours, 34);
  assert.equal(response.overtime, 1);
});
