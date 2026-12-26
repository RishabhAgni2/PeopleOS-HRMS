const test = require('node:test');
const assert = require('node:assert/strict');
const { dateForCompany, workDateForPunch, dateAtShiftTime, getShiftMinutes, monthRangeForCompany } = require('../src/policies/attendance');

test('company work date uses the company time zone around UTC midnight', () => {
  const workDate = dateForCompany(new Date('2026-12-15T19:00:00.000Z'), 'Asia/Kolkata');
  assert.equal(workDate.toISOString(), '2026-12-16T00:00:00.000Z');
});

test('shift start is converted from company local time to UTC', () => {
  const day = new Date('2026-12-16T00:00:00.000Z');
  assert.equal(dateAtShiftTime(day, '09:00', 'Asia/Kolkata').toISOString(), '2026-12-16T03:30:00.000Z');
});

test('overnight punch after midnight remains attached to the shift start work date', () => {
  const now = new Date('2026-12-16T20:00:00.000Z'); // 01:30 next day in Kolkata
  const workDate = workDateForPunch(now, 'Asia/Kolkata', { startTime: '22:00', endTime: '06:00' });
  assert.equal(workDate.toISOString(), '2026-12-16T00:00:00.000Z');
});

test('day shift uses the current company calendar date', () => {
  const now = new Date('2026-12-15T19:00:00.000Z');
  const workDate = workDateForPunch(now, 'Asia/Kolkata', { startTime: '09:00', endTime: '17:00' });
  assert.equal(workDate.toISOString(), '2026-12-16T00:00:00.000Z');
});

test('overnight shift duration crosses midnight and subtracts the unpaid break', () => {
  assert.equal(getShiftMinutes({ startTime: '22:00', endTime: '06:00', breakMinutes: 60 }), 420);
});

test('monthly range ends at the next month boundary in company calendar time', () => {
  const range = monthRangeForCompany(new Date('2026-12-15T19:00:00.000Z'), 'Asia/Kolkata');
  assert.equal(range.start.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(range.end.toISOString(), '2027-01-01T00:00:00.000Z');
});
