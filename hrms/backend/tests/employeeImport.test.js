const test = require('node:test');
const assert = require('node:assert/strict');
const { COLUMNS, parseCsv, validateRow } = require('../src/services/employeeImport.service');
const { AppError } = require('../src/utils/errors');

function csvRow(values) {
  return values.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',');
}

test('employee CSV parser accepts the documented column order and escaped commas', () => {
  const csv = `${COLUMNS.join(',')}\r\n${csvRow(['Asha', 'Sharma', 'E-1', 'asha@example.com', '', '', '', '', '2026-12-16', 'EMPLOYEE'])}`;
  assert.equal(parseCsv(csv)[0].employeeCode, 'E-1');
  assert.equal(parseCsv(`${COLUMNS.join(',')}\n${csvRow(['Asha, R', 'Sharma', 'E-2', '', '', '', '', '', '', 'MANAGER'])}`)[0].firstName, 'Asha, R');
});

test('employee CSV parser rejects unexpected headers, malformed quoting and oversized batches', () => {
  assert.throws(() => parseCsv('name,email\nAsha,asha@example.com'), AppError);
  assert.throws(() => parseCsv(`${COLUMNS.join(',')}\n"Asha,${'x'.repeat(12)}`), AppError);
  const rows = Array.from({ length: 101 }, () => csvRow(['A', 'B', 'C', '', '', '', '', '', '', 'EMPLOYEE']));
  assert.throws(() => parseCsv(`${COLUMNS.join(',')}\n${rows.join('\n')}`), /at most 100/);
});

test('employee CSV row validation enforces role, email and real calendar dates', () => {
  const base = { firstName: ' Asha ', lastName: 'Sharma', employeeCode: 'E-1', workEmail: 'ASHA@example.com', phone: '', departmentId: '', managerEmployeeCode: '', shiftId: '', joiningDate: '2026-12-16', role: 'manager' };
  assert.equal(validateRow(base).role, 'MANAGER');
  assert.equal(validateRow(base).workEmail, 'asha@example.com');
  assert.throws(() => validateRow({ ...base, role: 'ADMIN' }), AppError);
  assert.throws(() => validateRow({ ...base, workEmail: 'not-an-email' }), AppError);
  assert.throws(() => validateRow({ ...base, joiningDate: '2026-02-30' }), AppError);
});
