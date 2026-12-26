function dateForCompany(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});

  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
}

function workDateForPunch(now, timeZone, shift) {
  const calendarDate = dateForCompany(now, timeZone);
  if (!shift || shift.endTime > shift.startTime) return calendarDate;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  const currentMinute = Number(parts.hour) * 60 + Number(parts.minute);
  const [endHour, endMinute] = shift.endTime.split(':').map(Number);
  const shiftEndMinute = endHour * 60 + endMinute;

  if (currentMinute <= shiftEndMinute) {
    return new Date(calendarDate.getTime() - 24 * 60 * 60 * 1000);
  }
  return calendarDate;
}

function dateAtShiftTime(day, time, timeZone) {
  const localDate = day.toISOString().slice(0, 10);
  const assumedUtc = new Date(`${localDate}T${time}:00.000Z`);
  const localParts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(assumedUtc).reduce((parts, item) => {
    parts[item.type] = item.value;
    return parts;
  }, {});

  const formattedAsUtc = Date.UTC(
    Number(localParts.year), Number(localParts.month) - 1, Number(localParts.day),
    Number(localParts.hour), Number(localParts.minute), Number(localParts.second),
  );
  return new Date(assumedUtc.getTime() - (formattedAsUtc - assumedUtc.getTime()));
}

function getShiftMinutes(shift) {
  const [startHour, startMinute] = shift.startTime.split(':').map(Number);
  const [endHour, endMinute] = shift.endTime.split(':').map(Number);
  const start = startHour * 60 + startMinute;
  let end = endHour * 60 + endMinute;
  if (end <= start) end += 24 * 60;
  return Math.max(0, end - start - shift.breakMinutes);
}

function monthRangeForCompany(now, timeZone) {
  const companyToday = dateForCompany(now, timeZone);
  const start = new Date(Date.UTC(companyToday.getUTCFullYear(), companyToday.getUTCMonth(), 1));
  const end = new Date(Date.UTC(companyToday.getUTCFullYear(), companyToday.getUTCMonth() + 1, 1));
  return { start, end };
}

module.exports = { dateForCompany, workDateForPunch, dateAtShiftTime, getShiftMinutes, monthRangeForCompany };
