const { AppError } = require('../utils/errors');
const { isScheduledWorkday } = require('./punchRequest.service');

const ACTIVE_SWAP_STATUSES = ['PENDING_PARTNER', 'PENDING_APPROVAL', 'APPROVED'];

function validateSwapWindow(requesterDate, partnerDate, today) {
  if (requesterDate.getTime() === partnerDate.getTime()) throw new AppError(400, 'Choose two different work dates to swap.');
  const latest = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000);
  if (requesterDate <= today || partnerDate <= today || requesterDate > latest || partnerDate > latest) {
    throw new AppError(400, 'Both shift dates must be from tomorrow through the next 90 company-local days.');
  }
}

function overlapConditions(assignments) {
  return assignments.flatMap(({ employeeId, date }) => [
    { requesterEmployeeId: employeeId, requesterDate: date },
    { partnerEmployeeId: employeeId, partnerDate: date },
  ]);
}

async function assertNoSwapOverlap(transaction, companyId, assignments, excludeRequestId) {
  const conflict = await transaction.shiftSwapRequest.findFirst({
    where: {
      companyId,
      status: { in: ACTIVE_SWAP_STATUSES },
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
      OR: overlapConditions(assignments),
    },
    select: { id: true },
  });
  if (conflict) throw new AppError(409, 'One of these employees already has a pending or approved shift swap for that date.');
}

async function loadEligibleAssignment(transaction, companyId, employeeId, date) {
  const employee = await transaction.employee.findFirst({
    where: { id: employeeId, companyId, status: 'ACTIVE' },
    select: { id: true, firstName: true, lastName: true, managerId: true, shift: true },
  });
  if (!employee) throw new AppError(404, 'An active employee in this company could not be found.');

  const [roster, holiday, leave, attendance] = await Promise.all([
    transaction.rosterOverride.findUnique({ where: { employeeId_date: { employeeId, date } }, include: { shift: true } }),
    transaction.holiday.findFirst({ where: { companyId, date }, select: { id: true } }),
    transaction.leaveRequest.findFirst({ where: { companyId, employeeId, status: 'APPROVED', startDate: { lte: date }, endDate: { gte: date } }, select: { id: true } }),
    transaction.attendance.findUnique({ where: { employeeId_workDate: { employeeId, workDate: date } }, select: { id: true } }),
  ]);
  const shift = roster?.shift || employee.shift;
  if (!isScheduledWorkday(date, shift, roster, Boolean(holiday)) || leave || attendance || !shift) {
    throw new AppError(409, `${employee.firstName} ${employee.lastName} is not available for a shift swap on ${date.toISOString().slice(0, 10)}.`);
  }
  return { employee, shift };
}

async function validateSwapAssignments(transaction, companyId, assignments, expectedShiftIds = null) {
  const loaded = [];
  for (let index = 0; index < assignments.length; index += 1) {
    const assignment = assignments[index];
    const item = await loadEligibleAssignment(transaction, companyId, assignment.employeeId, assignment.date);
    if (expectedShiftIds && item.shift.id !== expectedShiftIds[index]) {
      throw new AppError(409, 'A shift assignment changed after this request was submitted. Cancel it and create a new swap.');
    }
    loaded.push({ ...assignment, ...item });
  }
  return loaded;
}

async function applyShiftSwap(transaction, companyId, request) {
  await transaction.rosterOverride.upsert({
    where: { employeeId_date: { employeeId: request.requesterEmployeeId, date: request.requesterDate } },
    create: { employeeId: request.requesterEmployeeId, date: request.requesterDate, shiftId: request.partnerShiftId, isOff: false },
    update: { shiftId: request.partnerShiftId, isOff: false },
  });
  await transaction.rosterOverride.upsert({
    where: { employeeId_date: { employeeId: request.partnerEmployeeId, date: request.partnerDate } },
    create: { employeeId: request.partnerEmployeeId, date: request.partnerDate, shiftId: request.requesterShiftId, isOff: false },
    update: { shiftId: request.requesterShiftId, isOff: false },
  });
  return { companyId, requesterShiftId: request.requesterShiftId, partnerShiftId: request.partnerShiftId };
}

module.exports = { ACTIVE_SWAP_STATUSES, validateSwapWindow, overlapConditions, assertNoSwapOverlap, loadEligibleAssignment, validateSwapAssignments, applyShiftSwap };
