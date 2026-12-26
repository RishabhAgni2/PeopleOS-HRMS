const { AppError } = require('../utils/errors');
const { dateForCompany, getShiftMinutes } = require('../policies/attendance');

function parseWorkDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, 'date must use YYYY-MM-DD format.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, 'date must be a real calendar date.');
  }
  return parsed;
}

function parsePunchTime(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new AppError(400, `${field} must be an ISO timestamp with an explicit time zone.`);
  }
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw new AppError(400, `${field} must be a valid timestamp.`);
  return time;
}

function localDate(value, timezone) {
  return dateForCompany(value, timezone).toISOString().slice(0, 10);
}

function validateRegularization(input, timezone, now = new Date()) {
  const workDate = parseWorkDate(input.date);
  const dateText = workDate.toISOString().slice(0, 10);
  const today = localDate(now, timezone);
  const oldest = new Date(`${today}T00:00:00.000Z`);
  oldest.setUTCDate(oldest.getUTCDate() - 30);
  if (dateText > today || workDate < oldest) throw new AppError(400, 'Regularization is available only for the last 30 calendar days.');

  const checkIn = parsePunchTime(input.proposedCheckIn, 'proposedCheckIn');
  const checkOut = parsePunchTime(input.proposedCheckOut, 'proposedCheckOut');
  if (!checkIn && !checkOut) throw new AppError(400, 'Provide a missed check-in, check-out, or both.');
  if (checkIn && localDate(checkIn, timezone) !== dateText) throw new AppError(400, 'proposedCheckIn must fall on the requested company work date.');
  if (checkOut) {
    const nextDate = new Date(workDate.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const checkOutDate = localDate(checkOut, timezone);
    if (checkOutDate !== dateText && checkOutDate !== nextDate) throw new AppError(400, 'proposedCheckOut must fall on the requested date or following local date for overnight shifts.');
  }
  if (checkIn && checkOut) validateDuration(checkIn, checkOut);
  return { workDate, checkIn, checkOut };
}

function validateDuration(checkIn, checkOut) {
  const duration = checkOut.getTime() - checkIn.getTime();
  if (duration <= 0 || duration > 18 * 60 * 60 * 1000) {
    throw new AppError(400, 'Check-out must be after check-in and the session cannot exceed 18 hours.');
  }
}

function calculateAttendance(checkIn, checkOut, shift, policy = {}, previousStatus = 'PRESENT') {
  validateDuration(checkIn, checkOut);
  const breakMinutes = shift ? shift.breakMinutes : 60;
  const totalMinutes = Math.max(0, Math.floor((checkOut - checkIn) / 60_000) - breakMinutes);
  const expectedMinutes = shift ? getShiftMinutes(shift) : 8 * 60;
  const halfDayMinutes = Number(policy.halfDayHours ?? 4) * 60;
  return {
    totalMinutes,
    overtimeMinutes: Math.max(0, totalMinutes - expectedMinutes),
    status: totalMinutes < halfDayMinutes ? 'HALF_DAY' : (previousStatus === 'LATE' ? 'LATE' : 'PRESENT'),
  };
}

function mergePunchTimes(existing, proposed) {
  const checkIn = existing?.checkIn || proposed.checkIn;
  const checkOut = existing?.checkOut || proposed.checkOut;
  if (proposed.checkIn && existing?.checkIn && existing.checkIn.getTime() !== proposed.checkIn.getTime()) {
    throw new AppError(409, 'Existing check-in is already recorded and cannot be replaced by regularization.');
  }
  if (proposed.checkOut && existing?.checkOut && existing.checkOut.getTime() !== proposed.checkOut.getTime()) {
    throw new AppError(409, 'Existing check-out is already recorded and cannot be replaced by regularization.');
  }
  if (!checkIn || !checkOut) throw new AppError(400, 'A regularization must result in both check-in and check-out times.');
  validateDuration(checkIn, checkOut);
  return { checkIn, checkOut };
}

function isScheduledWorkday(workDate, shift, rosterOverride, isHoliday) {
  if (isHoliday || rosterOverride?.isOff) return false;
  const weeklyOffs = rosterOverride?.shift?.weeklyOffs || shift?.weeklyOffs || [0, 6];
  return !weeklyOffs.includes(workDate.getUTCDay());
}

module.exports = { parseWorkDate, parsePunchTime, validateRegularization, validateDuration, calculateAttendance, mergePunchTimes, isScheduledWorkday };
