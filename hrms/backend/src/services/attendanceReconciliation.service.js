const { isScheduledWorkday } = require('./punchRequest.service');

function buildAbsentAttendanceRows({ companyId, workDate, employees, rosters, approvedLeaves, holiday, existingAttendance }) {
  const rosterByEmployee = new Map(rosters.map((item) => [item.employeeId, item]));
  const leaveByEmployee = new Map(approvedLeaves.map((item) => [item.employeeId, item]));
  const existingByEmployee = new Set(existingAttendance.map((item) => item.employeeId));
  const rows = [];
  const summary = { alreadyRecorded: 0, weeklyOff: 0, onLeave: 0, holiday: 0, absentCandidates: 0 };

  for (const employee of employees) {
    if (existingByEmployee.has(employee.id)) {
      summary.alreadyRecorded += 1;
      continue;
    }
    const roster = rosterByEmployee.get(employee.id);
    if (!isScheduledWorkday(workDate, employee.shift, roster, holiday)) {
      if (holiday) summary.holiday += 1;
      else summary.weeklyOff += 1;
      continue;
    }
    if (leaveByEmployee.has(employee.id)) {
      summary.onLeave += 1;
      continue;
    }
    rows.push({ companyId, employeeId: employee.id, workDate, status: 'ABSENT' });
    summary.absentCandidates += 1;
  }

  return { rows, summary };
}

module.exports = { buildAbsentAttendanceRows };
