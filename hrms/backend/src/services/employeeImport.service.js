const { createHash, randomBytes } = require('crypto');
const prisma = require('../config/database');
const { AppError } = require('../utils/errors');
const { requireDate, requireOneOf, requireText } = require('../utils/validation');
const { assertManagerEligible } = require('./employee.service');
const { dateForCompany } = require('../policies/attendance');

const COLUMNS = ['firstName', 'lastName', 'employeeCode', 'workEmail', 'phone', 'departmentId', 'managerEmployeeCode', 'shiftId', 'joiningDate', 'role'];
const MAX_ROWS = 100;
const MAX_CSV_BYTES = 256 * 1024;

function parseCsv(input) {
  if (typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > MAX_CSV_BYTES) {
    throw new AppError(400, 'CSV must be text smaller than 256 KB.');
  }
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') {
      if (value.length) throw new AppError(400, 'CSV has a quote in an unquoted value.');
      quoted = true;
    } else if (character === ',') { row.push(value.trim()); value = ''; }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      row.push(value.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = []; value = '';
    } else value += character;
  }
  if (quoted) throw new AppError(400, 'CSV contains an unclosed quoted value.');
  row.push(value.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  if (rows.length < 2) throw new AppError(400, 'CSV needs a header row and at least one employee row.');
  const headers = rows.shift().map((header) => header.replace(/^\uFEFF/, ''));
  if (headers.length !== COLUMNS.length || headers.some((header, index) => header !== COLUMNS[index])) {
    throw new AppError(400, `CSV columns must be exactly: ${COLUMNS.join(', ')}.`);
  }
  if (rows.length > MAX_ROWS) throw new AppError(400, `CSV may contain at most ${MAX_ROWS} employees.`);
  if (rows.some((cells) => cells.length !== COLUMNS.length)) throw new AppError(400, 'Every CSV row must contain all 10 columns.');
  return rows.map((cells, index) => ({ rowNumber: index + 2, ...Object.fromEntries(COLUMNS.map((key, column) => [key, cells[column]])) }));
}

function validateRow(row) {
  const data = {
    firstName: requireText(row.firstName, 'firstName', 60),
    lastName: requireText(row.lastName, 'lastName', 60),
    employeeCode: requireText(row.employeeCode, 'employeeCode', 32),
    workEmail: row.workEmail ? requireText(row.workEmail, 'workEmail', 254).toLowerCase() : null,
    phone: row.phone ? requireText(row.phone, 'phone', 32) : null,
    departmentId: row.departmentId ? requireText(row.departmentId, 'departmentId', 100) : null,
    managerEmployeeCode: row.managerEmployeeCode ? requireText(row.managerEmployeeCode, 'managerEmployeeCode', 32) : null,
    shiftId: row.shiftId ? requireText(row.shiftId, 'shiftId', 100) : null,
    joiningDate: row.joiningDate ? requireDate(row.joiningDate, 'joiningDate') : null,
    role: row.role ? requireOneOf(row.role.toUpperCase(), 'role', ['EMPLOYEE', 'MANAGER']) : 'EMPLOYEE',
  };
  if (data.workEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.workEmail)) throw new AppError(400, 'workEmail must be a valid email address.');
  return data;
}

async function importEmployees(companyId, rawRows, actorUserId) {
  const rows = rawRows.map((row) => ({ ...row, data: validateRow(row) }));
  const seen = new Set();
  for (const row of rows) {
    const code = row.data.employeeCode.toLocaleLowerCase();
    if (seen.has(code)) throw new AppError(400, `Duplicate employeeCode '${row.data.employeeCode}' appears in the CSV.`);
    seen.add(code);
  }
  const codes = rows.map(({ data }) => data.employeeCode);
  const [existing, departments, shifts, company] = await Promise.all([
    prisma.employee.findMany({ where: { companyId, employeeCode: { in: codes } }, select: { employeeCode: true } }),
    prisma.department.findMany({ where: { companyId }, select: { id: true } }),
    prisma.shift.findMany({ where: { companyId }, select: { id: true } }),
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } }),
  ]);
  if (existing.length) throw new AppError(409, `Employee code already exists: ${existing.map(({ employeeCode }) => employeeCode).join(', ')}.`);
  const departmentIds = new Set(departments.map(({ id }) => id));
  const shiftIds = new Set(shifts.map(({ id }) => id));
  const today = dateForCompany(new Date(), company.timezone);
  for (const { data } of rows) {
    if (!data.joiningDate) data.joiningDate = today;
    if (data.departmentId && !departmentIds.has(data.departmentId)) throw new AppError(400, `Department '${data.departmentId}' does not belong to this company.`);
    if (data.shiftId && !shiftIds.has(data.shiftId)) throw new AppError(400, `Shift '${data.shiftId}' does not belong to this company.`);
  }
  const inviteCodes = new Map(rows.map(({ data }) => [data.employeeCode, randomBytes(24).toString('base64url')]));
  try {
    const employees = await prisma.$transaction(async (transaction) => {
      const created = [];
      for (const { data, rowNumber } of rows) {
        let managerId = null;
        if (data.managerEmployeeCode) {
          if (codes.some((code) => code.toLocaleLowerCase() === data.managerEmployeeCode.toLocaleLowerCase())) {
            throw new AppError(400, `CSV row ${rowNumber}: managers must already exist in the company before this import.`);
          }
          const manager = await transaction.employee.findFirst({ where: { companyId, employeeCode: data.managerEmployeeCode }, select: { id: true } });
          if (!manager) throw new AppError(400, `CSV row ${rowNumber}: manager employee code was not found.`);
          await assertManagerEligible(transaction, companyId, manager.id);
          managerId = manager.id;
        }
        const employee = await transaction.employee.create({
          data: {
            companyId,
            firstName: data.firstName,
            lastName: data.lastName,
            employeeCode: data.employeeCode,
            workEmail: data.workEmail,
            phone: data.phone,
            departmentId: data.departmentId,
            shiftId: data.shiftId,
            joiningDate: data.joiningDate,
            managerId,
            invites: { create: { companyId, codeHash: createHash('sha256').update(inviteCodes.get(data.employeeCode)).digest('hex'), role: data.role, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) } },
          },
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        });
        await transaction.employmentPeriod.create({
          data: {
            companyId,
            employeeId: employee.id,
            activeEmployeeId: employee.id,
            startDate: data.joiningDate,
            startReason: 'HIRE',
            startedByUserId: actorUserId,
          },
        });
        const inviteCode = inviteCodes.get(data.employeeCode);
        created.push({ ...employee, role: data.role, inviteCode });
      }
      return created;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 20000 });
    return employees;
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'An employee code is already in use. Refresh the directory and retry the import.');
    if (error.code === 'P2034') throw new AppError(409, 'Company employee data changed during import. Refresh and retry.');
    throw error;
  }
}

module.exports = { COLUMNS, MAX_ROWS, parseCsv, validateRow, importEmployees };
