const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { buildAbsentAttendanceRows } = require('../services/attendanceReconciliation.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireInteger, requireText } = require('../utils/validation');
const { parseWorkDate } = require('../services/punchRequest.service');

async function reconcileCompanyDay(req, res) {
  if (req.membership.role !== 'ADMIN') throw new AppError(403, 'Only company admins can reconcile attendance.');
  const workDate = parseWorkDate(req.body.date);
  const cursor = req.body.cursor === undefined || req.body.cursor === '' ? null : requireText(req.body.cursor, 'cursor', 100);
  const limit = req.body.limit === undefined ? 250 : requireInteger(req.body.limit, 'limit', 1, 500);
  const company = await prisma.company.findUnique({ where: { id: req.companyId }, select: { timezone: true } });
  if (!company) throw new AppError(404, 'Company not found.');
  const today = dateForCompany(new Date(), company.timezone);
  const latestEligibleDate = new Date(today.getTime() - 2 * 24 * 60 * 60 * 1000);
  if (workDate > latestEligibleDate) throw new AppError(400, 'The work date must be at least two company-local calendar days old so overnight shifts have ended.');

  const result = await prisma.$transaction(async (transaction) => {
    const employees = await transaction.employee.findMany({
      where: {
        companyId: req.companyId,
        status: 'ACTIVE',
        ...(cursor ? { id: { gt: cursor } } : {}),
        AND: [{ OR: [{ joiningDate: null }, { joiningDate: { lte: workDate } }] }],
      },
      select: { id: true, shift: { select: { weeklyOffs: true } } },
      orderBy: { id: 'asc' },
      take: limit,
    });
    if (!employees.length) return { workDate, processedEmployees: 0, createdAbsent: 0, nextCursor: null, complete: true, summary: { alreadyRecorded: 0, weeklyOff: 0, onLeave: 0, holiday: 0, absentCandidates: 0 } };

    const employeeIds = employees.map(({ id }) => id);
    const [rosters, approvedLeaves, holiday, existingAttendance] = await Promise.all([
      transaction.rosterOverride.findMany({
        where: { employeeId: { in: employeeIds }, date: workDate },
        include: { shift: { select: { weeklyOffs: true } } },
      }),
      transaction.leaveRequest.findMany({
        where: { companyId: req.companyId, employeeId: { in: employeeIds }, status: 'APPROVED', startDate: { lte: workDate }, endDate: { gte: workDate } },
        select: { employeeId: true, halfDay: true },
      }),
      transaction.holiday.findFirst({ where: { companyId: req.companyId, date: workDate }, select: { id: true } }),
      transaction.attendance.findMany({
        where: { companyId: req.companyId, employeeId: { in: employeeIds }, workDate },
        select: { employeeId: true },
      }),
    ]);
    const batch = buildAbsentAttendanceRows({ companyId: req.companyId, workDate, employees, rosters, approvedLeaves, holiday: Boolean(holiday), existingAttendance });
    const created = batch.rows.length
      ? await transaction.attendance.createMany({ data: batch.rows, skipDuplicates: true })
      : { count: 0 };
    return {
      workDate,
      processedEmployees: employees.length,
      createdAbsent: created.count,
      raceSkipped: batch.rows.length - created.count,
      summary: batch.summary,
      nextCursor: employees.length === limit ? employees[employees.length - 1].id : null,
      complete: employees.length < limit,
    };
  }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });

  if (result.processedEmployees) {
    await recordAuditEvent({
      companyId: req.companyId,
      actorId: req.user.id,
      action: 'attendance.day.reconciled',
      entity: 'Attendance',
      metadata: { workDate: workDate.toISOString().slice(0, 10), processedEmployees: result.processedEmployees, createdAbsent: result.createdAbsent, raceSkipped: result.raceSkipped, nextCursor: result.nextCursor },
    });
  }
  res.json(result);
}

module.exports = { reconcileCompanyDay };
