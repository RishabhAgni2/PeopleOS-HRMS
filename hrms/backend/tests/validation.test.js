const test = require('node:test');
const assert = require('node:assert/strict');
const { requireText, requireDate, requireTimezone, requireNumber, requireInteger, requireOneOf } = require('../src/utils/validation');

test('requireText trims accepted text and rejects blank or oversized values', () => {
  assert.equal(requireText('  PeopleOS  ', 'name', 20), 'PeopleOS');
  assert.throws(() => requireText('  ', 'name'), { statusCode: 400 });
  assert.throws(() => requireText('longer than limit', 'name', 4), { statusCode: 400 });
});

test('requireDate rejects invalid calendar dates', () => {
  assert.equal(requireDate('2026-12-14', 'date').toISOString(), '2026-12-14T00:00:00.000Z');
  assert.throws(() => requireDate('2026-02-30', 'date'), { statusCode: 400 });
});

test('requireTimezone accepts IANA zones and rejects invalid values', () => {
  assert.equal(requireTimezone('Asia/Kolkata'), 'Asia/Kolkata');
  assert.throws(() => requireTimezone('Mars/Olympus'), { statusCode: 400 });
});

test('requireNumber and requireOneOf enforce caller-supplied bounds', () => {
  assert.equal(requireNumber(5, 'count', 1, 10), 5);
  assert.throws(() => requireNumber(11, 'count', 1, 10), { statusCode: 400 });
  assert.equal(requireOneOf('MANAGER', 'role', ['EMPLOYEE', 'MANAGER']), 'MANAGER');
  assert.throws(() => requireOneOf('ADMIN', 'role', ['EMPLOYEE', 'MANAGER']), { statusCode: 400 });
});

test('requireInteger accepts bounded whole-number query values only', () => {
  assert.equal(requireInteger('25', 'limit', 1, 100), 25);
  assert.throws(() => requireInteger('2.5', 'limit', 1, 100), { statusCode: 400 });
  assert.throws(() => requireInteger('101', 'limit', 1, 100), { statusCode: 400 });
});
