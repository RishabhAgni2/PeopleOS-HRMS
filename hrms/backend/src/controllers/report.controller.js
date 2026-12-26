const prisma = require('../config/database');
const { AppError } = require('../utils/errors');
const { requireDate, requireInteger, requireText } = require('../utils/validation');
const { dateForCompany } = require('../policies/attendance');

function getCompanyDay(timeZone) {
  const start = dateForCompany(new Date(), timeZone);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

function ensureManagerProfile(req) {
  if (req.membership.role === 'MANAGER' && !req.membership.employeeId) {
    throw new AppError(403, 'Your manager account is not linked to an employee profile.');
  }
}

function teamFilter(req) {
  return req.membership.role === 'MANAGER'
    ? { managerId: req.membership.employeeId }
    : undefined;
}

function parseMonth(value, timeZone) {
  const currentMonth = dateForCompany(new Date(), timeZone).toISOString().slice(0, 7);
  const month = value === undefined ? currentMonth : requireText(value, 'month', 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new AppError(400, 'month must use YYYY-MM format.');
  }

  const [year, monthNumber] = month.split('-').map(Number);
  if (year < 2000 || year > 2100) throw new AppError(400, 'month must be between 2000 and 2100.');
  if (month > currentMonth) throw new AppError(400, 'Reports are available only through the current company month.');
  return {
    month,
    start: new Date(Date.UTC(year, monthNumber - 1, 1)),
    end: new Date(Date.UTC(year, monthNumber, 1)),
  };
}

function parseDateOnly(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, `${field} must use YYYY-MM-DD format.`);
  }
  return requireDate(value, field);
}

async function getDateRange(req, timeZone) {
  const today = dateForCompany(new Date(), timeZone);
  const defaultStart = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
  const start = req.query.from === undefined ? defaultStart : parseDateOnly(req.query.from, 'from');
  const lastDay = req.query.to === undefined ? today : parseDateOnly(req.query.to, 'to');
  if (lastDay < start) throw new AppError(400, 'to must be on or after from.');
  if ((lastDay.getTime() - start.getTime()) / 86_400_000 >= 31) {
    throw new AppError(400, 'Report date range cannot exceed 31 days.');
  }
  return { start, end: new Date(lastDay.getTime() + 86_400_000) };
}

function emptySummary(employee) {
  return {
    employeeId: employee.id,
    employeeCode: employee.employeeCode,
    firstName: employee.firstName,
    lastName: employee.lastName,
    department: employee.department?.name || 'Unassigned',
    present: 0,
    late: 0,
    halfDay: 0,
    absent: 0,
    weeklyOff: 0,
    leaveDays: 0,
    compOff: 0,
    hoursWorked: 0,
    overtimeHours: 0,
  };
}

function addAttendanceGroup(summary, group) {
  const count = group._count._all;
  const countField = {
    PRESENT: 'present',
    LATE: 'late',
    HALF_DAY: 'halfDay',
    ABSENT: 'absent',
    COMP_OFF: 'compOff',
  }[group.status];
  if (countField) summary[countField] += count;
  summary.hoursWorked += group._sum.totalMinutes || 0;
  summary.overtimeHours += group._sum.overtimeMinutes || 0;
}

async function aggregateAttendance(companyId, employeeIds, start, end, employeeScope) {
  if (employeeIds && employeeIds.length === 0) return [];
  const where = { companyId, workDate: { gte: start, lt: end } };
  if (employeeIds) where.employeeId = { in: employeeIds };
  else if (employeeScope) where.employee = employeeScope;
  return prisma.attendance.groupBy({
    by: ['employeeId', 'status'],
    where,
    _count: { _all: true },
    _sum: { totalMinutes: true, overtimeMinutes: true },
  });
}

async function getMonthlyScheduleSummary(companyId, employees, start, end, employeeScope) {
  if (employees.length === 0) return new Map();
  const employeeIds = employees.map(({ id }) => id);
  const employeeWhere = employeeScope ? { employee: employeeScope } : { employeeId: { in: employeeIds } };
  const [requests, holidays, overrides] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        companyId,
        ...employeeWhere,
        status: 'APPROVED',
        startDate: { lt: end },
        endDate: { gte: start },
      },
      select: {
        employeeId: true,
        startDate: true,
        endDate: true,
        halfDay: true,
        employee: { select: { shift: { select: { weeklyOffs: true } } } },
      },
    }),
    prisma.holiday.findMany({
      where: { companyId, date: { gte: start, lt: end } },
      select: { date: true },
    }),
    prisma.rosterOverride.findMany({
      where: { ...employeeWhere, date: { gte: start, lt: end } },
      include: { shift: { select: { weeklyOffs: true } } },
    }),
  ]);

  const holidayKeys = new Set(holidays.map(({ date }) => date.toISOString().slice(0, 10)));
  const rosterByEmployee = new Map();
  for (const override of overrides) {
    if (!rosterByEmployee.has(override.employeeId)) rosterByEmployee.set(override.employeeId, new Map());
    rosterByEmployee.get(override.employeeId).set(override.date.toISOString().slice(0, 10), override);
  }

  const schedule = new Map(employees.map(({ id }) => [id, { leaveDays: 0, weeklyOff: 0 }]));
  for (const employee of employees) {
    const roster = rosterByEmployee.get(employee.id) || new Map();
    const weeklyOffs = employee.shift?.weeklyOffs || [0, 6];
    for (let date = new Date(start); date < end; date.setUTCDate(date.getUTCDate() + 1)) {
      const dateKey = date.toISOString().slice(0, 10);
      if (holidayKeys.has(dateKey)) continue;
      const override = roster.get(dateKey);
      const dayOffs = override?.shift?.weeklyOffs || weeklyOffs;
      if (override?.isOff || dayOffs.includes(date.getUTCDay())) schedule.get(employee.id).weeklyOff += 1;
    }
  }

  for (const request of requests) {
    const requestStart = request.startDate > start ? request.startDate : start;
    const requestEnd = request.endDate < end ? request.endDate : new Date(end.getTime() - 86_400_000);
    let days = 0;
    if (request.halfDay) {
      if (request.startDate >= start && request.startDate < end) days = 0.5;
    } else {
      const roster = rosterByEmployee.get(request.employeeId) || new Map();
      const weeklyOffs = request.employee.shift?.weeklyOffs || [0, 6];
      for (let date = new Date(requestStart); date <= requestEnd; date.setUTCDate(date.getUTCDate() + 1)) {
        const dateKey = date.toISOString().slice(0, 10);
        const override = roster.get(dateKey);
        const dayOffs = override?.shift?.weeklyOffs || weeklyOffs;
        if (override?.isOff || dayOffs.includes(date.getUTCDay()) || holidayKeys.has(dateKey)) continue;
        days += 1;
      }
    }
    schedule.get(request.employeeId).leaveDays += days;
  }
  return schedule;
}

function roundHours(minutes) {
  return Math.round((minutes / 60) * 100) / 100;
}

async function getMonthlyContext(req) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const range = parseMonth(req.query.month, company.timezone);
  const today = dateForCompany(new Date(), company.timezone);
  const endOfToday = new Date(today.getTime() + 86_400_000);
  return { company, ...range, end: range.end < endOfToday ? range.end : endOfToday };
}

async function getMonthlySummary(req, res) {
  if (req.membership.role === 'EMPLOYEE') throw new AppError(403, 'Manager or admin access is required.');
  ensureManagerProfile(req);
  const { month, start, end } = await getMonthlyContext(req);
  const page = requireInteger(req.query.page ?? 1, 'page', 1, 100000);
  const limit = requireInteger(req.query.limit ?? 100, 'limit', 1, 100);
  const employeeWhere = { companyId: req.companyId, status: 'ACTIVE', ...teamFilter(req) };

  if (req.query.departmentId !== undefined) {
    const departmentId = requireText(req.query.departmentId, 'departmentId', 100);
    const department = await prisma.department.findFirst({ where: { id: departmentId, companyId: req.companyId }, select: { id: true } });
    if (!department) throw new AppError(400, 'departmentId must belong to this company.');
    employeeWhere.departmentId = department.id;
  }

  const [total, employees] = await Promise.all([
    prisma.employee.count({ where: employeeWhere }),
    prisma.employee.findMany({
      where: employeeWhere,
      select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } }, shift: { select: { weeklyOffs: true } } },
      orderBy: { employeeCode: 'asc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  const [groups, leaveDays] = await Promise.all([
    aggregateAttendance(req.companyId, employees.map(({ id }) => id), start, end),
    getMonthlyScheduleSummary(req.companyId, employees, start, end),
  ]);

  const summaries = new Map(employees.map((employee) => [employee.id, emptySummary(employee)]));
  for (const group of groups) {
    const summary = summaries.get(group.employeeId);
    if (summary) addAttendanceGroup(summary, group);
  }
  for (const [employeeId, counts] of leaveDays) {
    const summary = summaries.get(employeeId);
    if (summary) {
      summary.leaveDays = counts.leaveDays;
      summary.weeklyOff = counts.weeklyOff;
    }
  }
  const data = [...summaries.values()].map((summary) => ({
    ...summary,
    hoursWorked: roundHours(summary.hoursWorked),
    overtimeHours: roundHours(summary.overtimeHours),
  }));

  res.json({ data, meta: { month, page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function getDepartmentSummary(req, res) {
  if (req.membership.role === 'EMPLOYEE') throw new AppError(403, 'Manager or admin access is required.');
  ensureManagerProfile(req);
  const { month, start, end } = await getMonthlyContext(req);
  const employees = await prisma.employee.findMany({
    where: { companyId: req.companyId, status: 'ACTIVE', ...teamFilter(req) },
    select: { id: true, departmentId: true, department: { select: { name: true } }, shift: { select: { weeklyOffs: true } } },
  });
  const employeeScope = { companyId: req.companyId, status: 'ACTIVE', ...teamFilter(req) };
  const [groups, leaveDays] = await Promise.all([
    aggregateAttendance(req.companyId, null, start, end, employeeScope),
    getMonthlyScheduleSummary(req.companyId, employees, start, end, employeeScope),
  ]);
  const departments = new Map();
  const employeeDepartment = new Map();
  for (const employee of employees) {
    const id = employee.departmentId || 'unassigned';
    employeeDepartment.set(employee.id, id);
    if (!departments.has(id)) {
      departments.set(id, {
        departmentId: employee.departmentId,
        department: employee.department?.name || 'Unassigned',
        employees: 0,
        present: 0,
        late: 0,
        halfDay: 0,
        absent: 0,
        weeklyOff: 0,
        leaveDays: 0,
        compOff: 0,
        hoursWorked: 0,
        overtimeHours: 0,
      });
    }
    departments.get(id).employees += 1;
  }
  for (const group of groups) {
    const id = employeeDepartment.get(group.employeeId);
    if (id) addAttendanceGroup(departments.get(id), group);
  }
  for (const [employeeId, counts] of leaveDays) {
    const id = employeeDepartment.get(employeeId);
    if (id) {
      departments.get(id).leaveDays += counts.leaveDays;
      departments.get(id).weeklyOff += counts.weeklyOff;
    }
  }
  const data = [...departments.values()].map((summary) => ({
    ...summary,
    hoursWorked: roundHours(summary.hoursWorked),
    overtimeHours: roundHours(summary.overtimeHours),
  })).sort((left, right) => left.department.localeCompare(right.department));

  res.json({ data, meta: { month, total: data.length } });
}

async function getLateArrivals(req, res) {
  if (req.membership.role === 'EMPLOYEE') throw new AppError(403, 'Manager or admin access is required.');
  ensureManagerProfile(req);
  const { start, end } = await getMonthlyContext(req);
  const limit = requireInteger(req.query.limit ?? 100, 'limit', 1, 100);
  const attendance = await prisma.attendance.findMany({
    where: { companyId: req.companyId, status: 'LATE', workDate: { gte: start, lt: end }, employee: teamFilter(req) },
    include: { employee: { select: { employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } } },
    orderBy: [{ workDate: 'desc' }, { checkIn: 'desc' }],
    take: limit,
  });
  res.json({ data: attendance, meta: { month: start.toISOString().slice(0, 7), limit } });
}

async function getOverview(req, res) {
  if (req.membership.role === 'EMPLOYEE') throw new AppError(403, 'Manager or admin access is required.');
  ensureManagerProfile(req);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const { start, end } = getCompanyDay(company.timezone);
  const employeeFilter = teamFilter(req);

  const [employees, present, late, leaveEmployees, compOff] = await Promise.all([
    prisma.employee.count({ where: { companyId: req.companyId, status: 'ACTIVE', managerId: employeeFilter?.managerId } }),
    prisma.attendance.count({
      where: {
        companyId: req.companyId,
        workDate: { gte: start, lt: end },
        status: { in: ['PRESENT', 'LATE', 'HALF_DAY'] },
        employee: employeeFilter,
      },
    }),
    prisma.attendance.count({
      where: { companyId: req.companyId, workDate: { gte: start, lt: end }, status: 'LATE', employee: employeeFilter },
    }),
    prisma.leaveRequest.findMany({
      where: {
        companyId: req.companyId,
        status: 'APPROVED',
        startDate: { lt: end },
        endDate: { gte: start },
        employee: employeeFilter,
      },
      select: { employeeId: true },
      distinct: ['employeeId'],
    }),
    prisma.attendance.count({
      where: { companyId: req.companyId, workDate: { gte: start, lt: end }, status: 'COMP_OFF', employee: employeeFilter },
    }),
  ]);

  res.json({
    employees,
    present,
    late,
    onLeave: leaveEmployees.length,
    compOff,
    notIn: Math.max(0, employees - present - leaveEmployees.length - compOff),
    attendanceRate: employees ? Math.round((present / employees) * 1000) / 10 : 0,
  });
}

async function getAttendanceReport(req, res) {
  if (req.membership.role === 'EMPLOYEE') throw new AppError(403, 'Manager or admin access is required.');
  ensureManagerProfile(req);

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const { start, end } = await getDateRange(req, company.timezone);
  const limit = requireInteger(req.query.limit ?? 300, 'limit', 1, 1000);
  const attendance = await prisma.attendance.findMany({
    where: {
      companyId: req.companyId,
      workDate: { gte: start, lt: end },
      employee: teamFilter(req),
    },
    include: {
      employee: {
        select: {
          employeeCode: true,
          firstName: true,
          lastName: true,
          department: { select: { name: true } },
        },
      },
    },
    orderBy: { workDate: 'desc' },
    take: limit,
  });

  res.json(attendance);
}

module.exports = { getOverview, getAttendanceReport, getMonthlySummary, getDepartmentSummary, getLateArrivals };
