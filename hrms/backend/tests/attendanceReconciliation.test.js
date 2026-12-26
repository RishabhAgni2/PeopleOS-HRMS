const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAbsentAttendanceRows } = require('../src/services/attendanceReconciliation.service');

test('reconciliation inserts only scheduled employees without attendance or approved leave', () => {
  const workDate = new Date('2026-12-14T00:00:00.000Z'); // Monday
  const employees = [
    { id: 'e1', shift: { weeklyOffs: [0, 6] } },
    { id: 'e2', shift: { weeklyOffs: [0, 6] } },
    { id: 'e3', shift: { weeklyOffs: [0, 6] } },
    { id: 'e4', shift: { weeklyOffs: [0, 6] } },
  ];
  const result = buildAbsentAttendanceRows({
    companyId: 'company-1',
    workDate,
    employees,
    rosters: [{ employeeId: 'e3', isOff: true, shift: null }],
    approvedLeaves: [{ employeeId: 'e2', halfDay: false }],
    holiday: false,
    existingAttendance: [{ employeeId: 'e4' }],
  });

  assert.deepEqual(result.rows, [{ companyId: 'company-1', employeeId: 'e1', workDate, status: 'ABSENT' }]);
  assert.deepEqual(result.summary, { alreadyRecorded: 1, weeklyOff: 1, onLeave: 1, holiday: 0, absentCandidates: 1 });
});

test('reconciliation skips company holidays and uses roster shift weekly offs', () => {
  const monday = new Date('2026-12-14T00:00:00.000Z');
  const employees = [{ id: 'e1', shift: { weeklyOffs: [0, 6] } }, { id: 'e2', shift: { weeklyOffs: [0, 6] } }];
  const holiday = buildAbsentAttendanceRows({ companyId: 'c', workDate: monday, employees, rosters: [], approvedLeaves: [], holiday: true, existingAttendance: [] });
  assert.equal(holiday.rows.length, 0);
  assert.equal(holiday.summary.holiday, 2);

  const sunday = new Date('2026-12-20T00:00:00.000Z');
  const rosteredWork = buildAbsentAttendanceRows({ companyId: 'c', workDate: sunday, employees: [{ id: 'e1', shift: { weeklyOffs: [0, 6] } }], rosters: [{ employeeId: 'e1', isOff: false, shift: { weeklyOffs: [0] } }], approvedLeaves: [], holiday: false, existingAttendance: [] });
  assert.equal(rosteredWork.summary.weeklyOff, 1);
});

test('reconciliation does not overwrite recorded absence or punch records', () => {
  const workDate = new Date('2026-12-14T00:00:00.000Z');
  const result = buildAbsentAttendanceRows({
    companyId: 'c',
    workDate,
    employees: [{ id: 'already-absent', shift: { weeklyOffs: [] } }, { id: 'punched', shift: { weeklyOffs: [] } }],
    rosters: [],
    approvedLeaves: [],
    holiday: false,
    existingAttendance: [{ employeeId: 'already-absent' }, { employeeId: 'punched' }],
  });
  assert.equal(result.rows.length, 0);
  assert.equal(result.summary.alreadyRecorded, 2);
});
