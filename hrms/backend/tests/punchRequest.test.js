const test = require('node:test');
const assert = require('node:assert/strict');
const { AppError } = require('../src/utils/errors');
const { parseWorkDate, parsePunchTime, validateRegularization, calculateAttendance, mergePunchTimes, isScheduledWorkday } = require('../src/services/punchRequest.service');

test('regularization accepts a company-local overnight shift across midnight', () => {
  const parsed = validateRegularization({
    date: '2026-12-15',
    proposedCheckIn: '2026-12-15T20:00:00+05:30',
    proposedCheckOut: '2026-12-16T05:00:00+05:30',
  }, 'Asia/Kolkata', new Date('2026-12-16T06:00:00Z'));
  assert.equal(parsed.workDate.toISOString(), '2026-12-15T00:00:00.000Z');
  assert.equal((parsed.checkOut - parsed.checkIn) / 3_600_000, 9);
});

test('regularization rejects future, stale, malformed, and timezone-ambiguous times', () => {
  assert.throws(() => parseWorkDate('2026-02-30'), AppError);
  assert.throws(() => parsePunchTime('2026-12-15T09:00', 'proposedCheckIn'), AppError);
  assert.throws(() => validateRegularization({ date: '2026-12-17', proposedCheckIn: '2026-12-17T09:00:00Z', proposedCheckOut: '2026-12-17T18:00:00Z' }, 'UTC', new Date('2026-12-16T12:00:00Z')), AppError);
  assert.throws(() => validateRegularization({ date: '2026-11-01', proposedCheckIn: '2026-11-01T09:00:00Z', proposedCheckOut: '2026-11-01T18:00:00Z' }, 'UTC', new Date('2026-12-16T12:00:00Z')), AppError);
});

test('regularization requires a complete valid shift and only fills missing times', () => {
  const onePunch = validateRegularization({ date: '2026-12-15', proposedCheckIn: '2026-12-15T09:00:00Z' }, 'UTC', new Date('2026-12-16T12:00:00Z'));
  assert.throws(() => mergePunchTimes(null, onePunch), AppError);
  assert.throws(() => mergePunchTimes({ checkIn: new Date('2026-12-15T09:00:00Z'), checkOut: null }, { checkIn: new Date('2026-12-15T10:00:00Z'), checkOut: new Date('2026-12-15T18:00:00Z') }), AppError);
  const times = mergePunchTimes({ checkIn: new Date('2026-12-15T09:00:00Z'), checkOut: null }, { checkIn: null, checkOut: new Date('2026-12-15T18:00:00Z') });
  assert.equal(calculateAttendance(times.checkIn, times.checkOut, { startTime: '09:00', endTime: '18:00', breakMinutes: 60 }).totalMinutes, 480);
  assert.equal(calculateAttendance(times.checkIn, times.checkOut, { startTime: '09:00', endTime: '18:00', breakMinutes: 60 }, {}, 'LATE').status, 'LATE');
});

test('regularization respects company holidays, weekly offs and roster overrides', () => {
  const monday = parseWorkDate('2026-12-14');
  const saturday = parseWorkDate('2026-12-19');
  assert.equal(isScheduledWorkday(monday, { weeklyOffs: [0, 6] }, null, false), true);
  assert.equal(isScheduledWorkday(saturday, { weeklyOffs: [0, 6] }, null, false), false);
  assert.equal(isScheduledWorkday(monday, { weeklyOffs: [0, 6] }, { isOff: true }, false), false);
  assert.equal(isScheduledWorkday(saturday, { weeklyOffs: [0, 6] }, { isOff: false, shift: { weeklyOffs: [0] } }, false), true);
  assert.equal(isScheduledWorkday(monday, { weeklyOffs: [0, 6] }, null, true), false);
});
