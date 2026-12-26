const { AppError } = require('./errors');

function requireText(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new AppError(400, `${field} is required and must be under ${maxLength} characters.`);
  }
  return value.trim();
}

function requireDate(value, field) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new AppError(400, `${field} must be a valid date.`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, `${field} must be a real calendar date.`);
  }
  return date;
}

function requireTimezone(value, field = 'timezone') {
  const timezone = requireText(value, field, 80);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw new AppError(400, `${field} must be a valid IANA time zone.`);
  }
  return timezone;
}

function requireNumber(value, field, min = -Infinity, max = Infinity) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new AppError(400, `${field} must be a number between ${min} and ${max}.`);
  }
  return number;
}

function requireInteger(value, field, min = -Infinity, max = Infinity) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') {
    throw new AppError(400, `${field} must be a whole number between ${min} and ${max}.`);
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new AppError(400, `${field} must be a whole number between ${min} and ${max}.`);
  }
  return number;
}

function requireOneOf(value, field, choices) {
  if (!choices.includes(value)) throw new AppError(400, `${field} must be one of: ${choices.join(', ')}.`);
  return value;
}

function requireBoolean(value, field) {
  if (typeof value !== 'boolean') throw new AppError(400, `${field} must be true or false.`);
  return value;
}

module.exports = { requireText, requireDate, requireTimezone, requireNumber, requireInteger, requireOneOf, requireBoolean };
