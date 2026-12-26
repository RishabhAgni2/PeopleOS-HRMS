const { AppError } = require('../utils/errors');
const { dateForCompany } = require('../policies/attendance');
const { createNotification, createNotifications } = require('./notification.service');

async function notifyCompanyAdmins(transaction, { companyId, title, body, exceptUserId }) {
  const admins = await transaction.membership.findMany({
    where: {
      companyId,
      role: 'ADMIN',
      ...(exceptUserId ? { userId: { not: exceptUserId } } : {}),
    },
    select: { userId: true },
  });
  if (admins.length === 0) return;

  await createNotifications(transaction, admins.map(({ userId }) => ({
    companyId,
    userId,
    title,
    body,
  })));
}

async function withSerializableRetry(database, operation) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await database.$transaction(operation, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error.code !== 'P2034' || attempt === 3) {
        if (error.code === 'P2034') {
          throw new AppError(409, 'Leave balances changed during this operation. Retry shortly.');
        }
        throw error;
      }
    }
  }
}

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function unitsForDays(days) {
  return Math.round(days * 2);
}

function getWorkUnits(startDate, endDate, weeklyOffs, holidays, halfDay, rosterOverrides = []) {
  const holidayDates = new Set(holidays.map(dayKey));
  const rosterByDate = new Map(rosterOverrides.map((override) => [dayKey(override.date), override]));
  let workDays = 0;

  for (let day = new Date(startDate); day <= endDate; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = new Date(day);
    const roster = rosterByDate.get(dayKey(date));
    const dayWeeklyOffs = roster?.shift ? roster.shift.weeklyOffs : weeklyOffs;
    if (roster?.isOff || dayWeeklyOffs.includes(date.getUTCDay()) || holidayDates.has(dayKey(date))) continue;
    workDays += 1;
  }

  if (halfDay) {
    if (startDate.getTime() !== endDate.getTime() || workDays !== 1) {
      throw new AppError(400, 'A half-day request must be for one working day.');
    }
    return 1;
  }

  if (workDays === 0) throw new AppError(400, 'The selected dates contain no working days.');
  return workDays * 2;
}

function monthsThrough(asOfDate, year) {
  if (asOfDate.getUTCFullYear() < year) return 0;
  return asOfDate.getUTCFullYear() > year ? 12 : asOfDate.getUTCMonth() + 1;
}

async function accrueMonthlyBalance(transaction, { balance, leaveType, asOfDate }) {
  if (leaveType.accrualMode !== 'MONTHLY' || leaveType.monthlyAccrualUnits <= 0) return 0;

  const monthCount = monthsThrough(asOfDate, balance.year);
  if (monthCount === 0) return 0;

  const monthKeys = Array.from({ length: monthCount }, (_, index) =>
    `accrual:${balance.id}:${balance.year}-${String(index + 1).padStart(2, '0')}`);
  const [existing, accrued] = await Promise.all([
    transaction.leaveBalanceEntry.findMany({
      where: { entryKey: { in: monthKeys } },
      select: { entryKey: true },
    }),
    transaction.leaveBalanceEntry.aggregate({
      where: { balanceId: balance.id, action: 'ACCRUE' },
      _sum: { deltaAllocatedUnits: true },
    }),
  ]);
  const existingKeys = new Set(existing.map(({ entryKey }) => entryKey));
  let remainingUnits = Math.max(0, leaveType.annualAllowanceUnits - (accrued._sum.deltaAllocatedUnits || 0));
  const entries = [];
  for (const entryKey of monthKeys) {
    if (existingKeys.has(entryKey) || remainingUnits <= 0) continue;
    const units = Math.min(leaveType.monthlyAccrualUnits, remainingUnits);
    entries.push({
      companyId: balance.companyId,
      balanceId: balance.id,
      entryKey,
      action: 'ACCRUE',
      deltaAllocatedUnits: units,
      deltaAvailableUnits: units,
      reason: `Monthly leave accrual for ${entryKey.slice(-7)}`,
    });
    remainingUnits -= units;
  }
  if (entries.length === 0) return 0;

  const created = await transaction.leaveBalanceEntry.createMany({ data: entries, skipDuplicates: true });
  if (created.count !== entries.length) {
    throw new AppError(409, 'Leave accrual was processed concurrently. Retry this operation.');
  }
  const creditedUnits = entries.reduce((total, entry) => total + entry.deltaAllocatedUnits, 0);
  await transaction.leaveBalance.update({
    where: { id: balance.id },
    data: {
      allocatedUnits: { increment: creditedUnits },
      availableUnits: { increment: creditedUnits },
    },
  });
  return creditedUnits;
}

async function findOrCreateBalance(transaction, {
  companyId,
  employeeId,
  leaveType,
  year,
  actorUserId,
  asOfDate = new Date(),
}) {
  const where = { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: leaveType.id, year } };
  let balance = await transaction.leaveBalance.findUnique({ where });
  if (!balance) {
    let previousBalance = leaveType.carryForwardLimitUnits > 0
      ? await transaction.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: leaveType.id, year: year - 1 } },
      })
      : null;
    if (previousBalance) {
      await accrueMonthlyBalance(transaction, {
        balance: previousBalance,
        leaveType,
        asOfDate: new Date(Date.UTC(year - 1, 11, 31)),
      });
      previousBalance = await transaction.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: leaveType.id, year: year - 1 } },
      });
    }
    const carryForwardUnits = Math.min(previousBalance?.availableUnits || 0, leaveType.carryForwardLimitUnits);
    const upfrontUnits = leaveType.accrualMode === 'UPFRONT' ? leaveType.annualAllowanceUnits : 0;
    const created = await transaction.leaveBalance.createMany({
      data: [{
        companyId,
        employeeId,
        leaveTypeId: leaveType.id,
        year,
        allocatedUnits: upfrontUnits + carryForwardUnits,
        availableUnits: upfrontUnits + carryForwardUnits,
        updatedAt: new Date(),
      }],
      skipDuplicates: true,
    });

    balance = await transaction.leaveBalance.findUnique({ where });
    if (!balance) throw new AppError(409, 'Leave balance changed while this request was being processed. Retry.');

    if (created.count === 1 && upfrontUnits > 0) {
      await transaction.leaveBalanceEntry.create({
        data: {
          companyId,
          balanceId: balance.id,
          entryKey: `initial:${balance.id}`,
          action: 'ALLOCATE',
          deltaAllocatedUnits: upfrontUnits,
          deltaAvailableUnits: upfrontUnits,
          actorUserId,
          reason: 'Initial annual leave allocation',
        },
      });
    }
    if (created.count === 1 && carryForwardUnits > 0) {
      await transaction.leaveBalanceEntry.create({
        data: {
          companyId,
          balanceId: balance.id,
          entryKey: `carry:${balance.id}`,
          action: 'CARRY_FORWARD',
          deltaAllocatedUnits: carryForwardUnits,
          deltaAvailableUnits: carryForwardUnits,
          actorUserId,
          reason: `Unused leave carried forward from ${year - 1}`,
        },
      });
    }
  }

  await accrueMonthlyBalance(transaction, { balance, leaveType, asOfDate });
  balance = await transaction.leaveBalance.findUnique({ where });
  return balance;
}

function validateAccrualPolicy({ annualAllowanceUnits, accrualMode, monthlyAccrualUnits, carryForwardLimitUnits }) {
  if (!Number.isInteger(annualAllowanceUnits) || annualAllowanceUnits < 0
      || !Number.isInteger(monthlyAccrualUnits) || monthlyAccrualUnits < 0
      || !Number.isInteger(carryForwardLimitUnits) || carryForwardLimitUnits < 0) {
    throw new AppError(400, 'Leave allowance, monthly accrual and carry-forward values must use half-day units.');
  }
  if (accrualMode === 'UPFRONT' && monthlyAccrualUnits !== 0) {
    throw new AppError(400, 'Upfront leave policies cannot also have a monthly accrual amount.');
  }
  if (accrualMode === 'MONTHLY'
      && (monthlyAccrualUnits <= 0 || monthlyAccrualUnits * 12 > annualAllowanceUnits)) {
    throw new AppError(400, 'Monthly accrual must be positive and cannot exceed the annual allowance.');
  }
}

async function createLeaveType(database, {
  companyId, code, name, annualAllowanceUnits,
  accrualMode = 'UPFRONT', monthlyAccrualUnits = 0, carryForwardLimitUnits = 0,
}) {
  validateAccrualPolicy({ annualAllowanceUnits, accrualMode, monthlyAccrualUnits, carryForwardLimitUnits });
  try {
    return await database.leaveType.create({
      data: {
        companyId,
        code,
        name,
        annualAllowanceUnits,
        accrualMode,
        monthlyAccrualUnits,
        carryForwardLimitUnits,
      },
    });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'A leave type with this code already exists in the company.');
    throw error;
  }
}

async function updateLeaveType(database, { companyId, leaveTypeId, data }) {
  try {
    return await database.$transaction(async (transaction) => {
      const existing = await transaction.leaveType.findFirst({ where: { id: leaveTypeId, companyId } });
      if (!existing) throw new AppError(404, 'Leave type not found.');
      const policyFields = ['annualAllowanceUnits', 'accrualMode', 'monthlyAccrualUnits', 'carryForwardLimitUnits'];
      const changesPolicy = policyFields.some((field) => data[field] !== undefined && data[field] !== existing[field]);
      if (changesPolicy) {
        const balanceCount = await transaction.leaveBalance.count({ where: { leaveTypeId } });
        if (balanceCount > 0) {
          throw new AppError(409, 'This leave policy already has balances. Create a new leave type to change its accrual policy.');
        }
      }
      validateAccrualPolicy({ ...existing, ...data });
      return transaction.leaveType.update({ where: { id: existing.id }, data });
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Leave type changed during this update. Reload and retry.');
    throw error;
  }
}

async function listLeaveTypes(database, companyId, includeInactive = false) {
  return database.leaveType.findMany({
    where: { companyId, ...(includeInactive ? {} : { active: true }) },
    orderBy: { name: 'asc' },
  });
}

async function initializeEmployeeBalances(database, {
  companyId,
  employeeId,
  employeeIds = [],
  year,
  asOfDate = new Date(),
}) {
  return withSerializableRetry(database, async (transaction) => {
    const requestedEmployeeIds = employeeId ? [employeeId] : employeeIds;
    if (requestedEmployeeIds.length === 0) return;
    const [employee, leaveTypes] = await Promise.all([
      transaction.employee.findMany({
        where: { id: { in: requestedEmployeeIds }, companyId, status: 'ACTIVE' },
        select: { id: true },
      }),
      transaction.leaveType.findMany({ where: { companyId, active: true } }),
    ]);
    if (employee.length !== requestedEmployeeIds.length) throw new AppError(404, 'An active employee profile was not found.');

    if (leaveTypes.length === 0) return { balances: 0, accruedUnits: 0 };

    const previousBalances = leaveTypes.some(({ carryForwardLimitUnits }) => carryForwardLimitUnits > 0)
      ? await transaction.leaveBalance.findMany({
        where: {
          companyId,
          employeeId: { in: requestedEmployeeIds },
          leaveTypeId: {
            in: leaveTypes
              .filter(({ carryForwardLimitUnits }) => carryForwardLimitUnits > 0)
              .map(({ id }) => id),
          },
          year: year - 1,
        },
        select: { id: true, companyId: true, employeeId: true, leaveTypeId: true, year: true, availableUnits: true },
      })
      : [];
    const typesById = new Map(leaveTypes.map((leaveType) => [leaveType.id, leaveType]));
    for (const previousBalance of previousBalances) {
      await accrueMonthlyBalance(transaction, {
        balance: previousBalance,
        leaveType: typesById.get(previousBalance.leaveTypeId),
        asOfDate: new Date(Date.UTC(year - 1, 11, 31)),
      });
    }
    const refreshedPreviousBalances = previousBalances.length
      ? await transaction.leaveBalance.findMany({
        where: { id: { in: previousBalances.map(({ id }) => id) } },
        select: { employeeId: true, leaveTypeId: true, availableUnits: true },
      })
      : [];
    const previousByKey = new Map(refreshedPreviousBalances.map((balance) => [`${balance.employeeId}:${balance.leaveTypeId}`, balance.availableUnits]));
    const balancesToCreate = employee.flatMap(({ id: targetEmployeeId }) => leaveTypes.map((leaveType) => {
      const upfrontUnits = leaveType.accrualMode === 'UPFRONT' ? leaveType.annualAllowanceUnits : 0;
      const carryUnits = Math.min(previousByKey.get(`${targetEmployeeId}:${leaveType.id}`) || 0, leaveType.carryForwardLimitUnits);
      return {
        companyId,
        employeeId: targetEmployeeId,
        leaveTypeId: leaveType.id,
        year,
        allocatedUnits: upfrontUnits + carryUnits,
        availableUnits: upfrontUnits + carryUnits,
        updatedAt: new Date(),
      };
    }));

    await transaction.leaveBalance.createMany({ data: balancesToCreate, skipDuplicates: true });
    const balances = await transaction.leaveBalance.findMany({
      where: {
        companyId,
        employeeId: { in: requestedEmployeeIds },
        leaveTypeId: { in: leaveTypes.map(({ id }) => id) },
        year,
      },
    });
    const initialEntries = [];
    const carryEntries = [];
    for (const balance of balances) {
      const leaveType = typesById.get(balance.leaveTypeId);
      if (leaveType.accrualMode === 'UPFRONT' && leaveType.annualAllowanceUnits > 0) {
        initialEntries.push({
          companyId,
          balanceId: balance.id,
          entryKey: `initial:${balance.id}`,
          action: 'ALLOCATE',
          deltaAllocatedUnits: leaveType.annualAllowanceUnits,
          deltaAvailableUnits: leaveType.annualAllowanceUnits,
          reason: 'Initial annual leave allocation',
        });
      }
      const carryUnits = Math.min(previousByKey.get(`${balance.employeeId}:${balance.leaveTypeId}`) || 0, leaveType.carryForwardLimitUnits);
      if (carryUnits > 0) {
        carryEntries.push({
          companyId,
          balanceId: balance.id,
          entryKey: `carry:${balance.id}`,
          action: 'CARRY_FORWARD',
          deltaAllocatedUnits: carryUnits,
          deltaAvailableUnits: carryUnits,
          reason: `Unused leave carried forward from ${year - 1}`,
        });
      }
    }
    if (initialEntries.length) await transaction.leaveBalanceEntry.createMany({ data: initialEntries, skipDuplicates: true });
    if (carryEntries.length) await transaction.leaveBalanceEntry.createMany({ data: carryEntries, skipDuplicates: true });

    let accruedUnits = 0;
    for (const balance of balances) {
      accruedUnits += await accrueMonthlyBalance(transaction, {
        balance,
        leaveType: typesById.get(balance.leaveTypeId),
        asOfDate,
      });
    }
    return { balances: balances.length, accruedUnits };
  });
}

async function runLeaveAccrual(database, { now = new Date(), batchSize = 100 } = {}) {
  const companies = await database.company.findMany({
    orderBy: { id: 'asc' },
    select: { id: true, timezone: true },
  });
  const summary = { companies: companies.length, employees: 0, balances: 0, accruedUnits: 0 };

  for (const company of companies) {
    const asOfDate = dateForCompany(now, company.timezone);
    let afterId;
    while (true) {
      const employees = await database.employee.findMany({
        where: {
          companyId: company.id,
          status: 'ACTIVE',
          ...(afterId ? { id: { gt: afterId } } : {}),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true },
      });
      if (employees.length === 0) break;

      const result = await initializeEmployeeBalances(database, {
        companyId: company.id,
        employeeIds: employees.map(({ id }) => id),
        year: asOfDate.getUTCFullYear(),
        asOfDate,
      });
      summary.employees += employees.length;
      summary.balances += result?.balances || 0;
      summary.accruedUnits += result?.accruedUnits || 0;
      afterId = employees[employees.length - 1].id;
    }
  }

  return summary;
}

async function listLeaveBalances(database, { where, skip, take }) {
  return database.leaveBalance.findMany({
    where,
    include: {
      leaveType: { select: { id: true, code: true, name: true } },
      employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
    },
    orderBy: [{ employeeId: 'asc' }, { leaveType: { name: 'asc' } }],
    skip,
    take,
  });
}

async function adjustLeaveBalance(database, {
  companyId,
  employeeId,
  leaveTypeId,
  year,
  units,
  actorUserId,
  reason,
  asOfDate = new Date(),
}) {
  return withSerializableRetry(database, async (transaction) => {
    const [employee, leaveType] = await Promise.all([
      transaction.employee.findFirst({ where: { id: employeeId, companyId, status: 'ACTIVE' }, select: { id: true } }),
      transaction.leaveType.findFirst({ where: { id: leaveTypeId, companyId } }),
    ]);
    if (!employee || !leaveType) throw new AppError(404, 'Employee or leave type not found in this company.');

    const balance = await findOrCreateBalance(transaction, {
      companyId, employeeId, leaveType, year, actorUserId, asOfDate,
    });
    const positiveAdjustment = units > 0;
    const result = await transaction.leaveBalance.updateMany({
      where: {
        id: balance.id,
        ...(positiveAdjustment ? {} : { availableUnits: { gte: Math.abs(units) } }),
      },
      data: {
        allocatedUnits: positiveAdjustment ? { increment: units } : { decrement: Math.abs(units) },
        availableUnits: positiveAdjustment ? { increment: units } : { decrement: Math.abs(units) },
      },
    });
    if (result.count !== 1) throw new AppError(409, 'Adjustment exceeds the employee available leave balance.');

    await transaction.leaveBalanceEntry.create({
      data: {
        companyId,
        balanceId: balance.id,
        action: 'ADJUST',
        deltaAllocatedUnits: units,
        deltaAvailableUnits: units,
        actorUserId,
        reason,
      },
    });

    return transaction.leaveBalance.findUnique({
      where: { id: balance.id },
      include: { leaveType: { select: { id: true, code: true, name: true } } },
    });
  });
}

async function createLeaveRequest(database, input) {
  if (input.startDate < input.today) throw new AppError(400, 'Leave requests must start today or on a future date.');
  const employee = await database.employee.findFirst({
    where: { id: input.employeeId, companyId: input.companyId, status: 'ACTIVE' },
    include: { shift: true, manager: { include: { membership: true } } },
  });
  if (!employee) throw new AppError(404, 'Active employee profile not found.');

  const leaveType = await database.leaveType.findFirst({
    where: { id: input.leaveTypeId, companyId: input.companyId, active: true },
  });
  if (!leaveType) throw new AppError(400, 'Select an active leave type for this company.');

  const startYear = input.startDate.getUTCFullYear();
  if (startYear !== input.endDate.getUTCFullYear()) {
    throw new AppError(400, 'A leave request must stay within one calendar year. Split requests across years.');
  }
  const rangeDays = (input.endDate.getTime() - input.startDate.getTime()) / 86_400_000 + 1;
  if (rangeDays > 366) throw new AppError(400, 'A leave request cannot exceed 366 calendar days.');

  const holidays = await database.holiday.findMany({
    where: { companyId: input.companyId, date: { gte: input.startDate, lte: input.endDate } },
    select: { date: true },
  });
  const rosterOverrides = await database.rosterOverride.findMany({
    where: { employeeId: employee.id, date: { gte: input.startDate, lte: input.endDate } },
    include: { shift: true },
  });
  const weeklyOffs = employee.shift?.weeklyOffs || [0, 6];
  const units = getWorkUnits(
    input.startDate,
    input.endDate,
    weeklyOffs,
    holidays.map(({ date }) => date),
    input.halfDay,
    rosterOverrides,
  );
  const days = units / 2;
  const approvalMode = input.approvalMode === 'MANAGER_THEN_ADMIN' ? 'MANAGER_THEN_ADMIN' : 'SINGLE';
  const hasManagerAccount = Boolean(employee.manager?.membership?.userId);
  const approvalStep = approvalMode === 'MANAGER_THEN_ADMIN' && !hasManagerAccount ? 1 : 0;

  try {
    return await database.$transaction(async (transaction) => {
      const currentLeaveType = await transaction.leaveType.findFirst({
        where: { id: input.leaveTypeId, companyId: input.companyId, active: true },
      });
      if (!currentLeaveType) throw new AppError(400, 'This leave type is no longer active. Refresh and retry.');

      const [compOffRequest, compOffAttendance] = await Promise.all([
        transaction.compOffRequest.findFirst({
          where: { companyId: input.companyId, employeeId: input.employeeId, requestType: 'REDEEM', status: { in: ['PENDING', 'APPROVED'] }, date: { gte: input.startDate, lte: input.endDate } },
          select: { id: true },
        }),
        transaction.attendance.findFirst({
          where: { companyId: input.companyId, employeeId: input.employeeId, status: 'COMP_OFF', workDate: { gte: input.startDate, lte: input.endDate } },
          select: { id: true },
        }),
      ]);
      if (compOffRequest || compOffAttendance) {
        throw new AppError(409, 'This date overlaps a pending or approved comp-off day. Cancel or resolve it before requesting leave.');
      }

      const balance = await findOrCreateBalance(transaction, {
        companyId: input.companyId,
        employeeId: input.employeeId,
        leaveType: currentLeaveType,
        year: startYear,
        actorUserId: input.actorUserId,
        asOfDate: input.today,
      });
    const reservation = await transaction.leaveBalance.updateMany({
      where: { id: balance.id, availableUnits: { gte: units } },
      data: { availableUnits: { decrement: units }, reservedUnits: { increment: units } },
    });
    if (reservation.count !== 1) throw new AppError(409, 'Not enough available leave balance for these dates.');

    const request = await transaction.leaveRequest.create({
      data: {
        companyId: input.companyId,
        employeeId: input.employeeId,
        leaveTypeId: currentLeaveType.id,
        balanceYear: startYear,
        type: currentLeaveType.name,
        startDate: input.startDate,
        endDate: input.endDate,
        halfDay: input.halfDay,
        days,
        reason: input.reason,
        approvalMode,
        approvalStep,
      },
      include: { leaveType: true },
    });

    await transaction.leaveBalanceEntry.create({
      data: {
        companyId: input.companyId,
        balanceId: balance.id,
        leaveRequestId: request.id,
        action: 'RESERVE',
        deltaAvailableUnits: -units,
        deltaReservedUnits: units,
        actorUserId: input.actorUserId,
        reason: 'Leave request submitted',
      },
    });

    if (approvalMode === 'MANAGER_THEN_ADMIN' && approvalStep === 0) {
      await createNotification(transaction, {
        companyId: input.companyId,
        userId: employee.manager.membership.userId,
        title: 'Leave request needs manager review',
        body: `${employee.firstName} ${employee.lastName} requested ${days} day(s) of ${currentLeaveType.name}.`,
      });
    } else if (approvalMode === 'MANAGER_THEN_ADMIN' || !hasManagerAccount) {
      await notifyCompanyAdmins(transaction, {
        companyId: input.companyId,
        title: approvalStep === 1 ? 'Leave request needs admin review' : 'Leave request needs review',
        body: `${employee.firstName} ${employee.lastName} requested ${days} day(s) of ${currentLeaveType.name}.`,
      });
    } else {
      await createNotification(transaction, {
        companyId: input.companyId,
        userId: employee.manager.membership.userId,
        title: 'Leave request needs review',
        body: `${employee.firstName} ${employee.lastName} requested ${days} day(s) of ${currentLeaveType.name}.`,
      });
    }

      return request;
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Leave policy changed while this request was being processed. Refresh and retry.');
    throw error;
  }
}

async function decideLeaveRequest(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.findFirst({
        where: { id: input.requestId, companyId: input.companyId },
        include: { employee: { include: { membership: true } } },
      });
      if (!request) throw new AppError(404, 'Leave request not found.');
      if (request.status !== 'PENDING') throw new AppError(409, 'This request already has a decision.');
      if (request.employeeId === input.actorEmployeeId) throw new AppError(403, 'You cannot approve your own leave request.');

      if (input.role === 'MANAGER') {
        if (!input.actorEmployeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
        const managerCheck = await transaction.employee.findFirst({
          where: { id: request.employeeId, companyId: input.companyId, managerId: input.actorEmployeeId },
          select: { id: true },
        });
        if (!managerCheck) throw new AppError(403, 'This request is not from one of your direct reports.');
        if (request.approvalMode === 'MANAGER_THEN_ADMIN' && request.approvalStep !== 0) {
          throw new AppError(403, 'This request is waiting for an administrator.');
        }
      }

      const managerApproval = request.approvalMode === 'MANAGER_THEN_ADMIN'
        && request.approvalStep === 0
        && input.role === 'MANAGER'
        && input.status === 'APPROVED';
      const nextStep = managerApproval ? 1 : request.approvalStep;
      const transition = await transaction.leaveRequest.updateMany({
        where: {
          id: request.id,
          companyId: input.companyId,
          status: 'PENDING',
          approvalStep: request.approvalStep,
        },
        data: managerApproval
          ? { approvalStep: nextStep }
          : { status: input.status, approverId: input.actorUserId, decidedAt: new Date() },
      });
      if (transition.count !== 1) throw new AppError(409, 'This request already changed. Refresh and retry.');

      await transaction.leaveApprovalAction.create({
        data: {
          companyId: input.companyId,
          leaveRequestId: request.id,
          actorUserId: input.actorUserId,
          approverRole: input.role,
          approvalStep: request.approvalStep,
          decision: input.status,
          note: input.note,
        },
      });

      if (managerApproval) {
        await notifyCompanyAdmins(transaction, {
          companyId: input.companyId,
          exceptUserId: input.actorUserId,
          title: 'Leave request needs admin review',
          body: `${request.employee.firstName} ${request.employee.lastName}'s leave request was approved by their manager and needs final review.`,
        });
      } else {
        if (request.leaveTypeId && request.balanceYear !== null) {
          const units = unitsForDays(request.days);
          const balance = await transaction.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: request.employeeId,
                leaveTypeId: request.leaveTypeId,
                year: request.balanceYear,
              },
            },
          });
          if (!balance) throw new AppError(409, 'The reserved leave balance was not found. Contact an administrator.');

          const approved = input.status === 'APPROVED';
          const balanceTransition = await transaction.leaveBalance.updateMany({
            where: { id: balance.id, reservedUnits: { gte: units } },
            data: approved
              ? { reservedUnits: { decrement: units }, usedUnits: { increment: units } }
              : { reservedUnits: { decrement: units }, availableUnits: { increment: units } },
          });
          if (balanceTransition.count !== 1) throw new AppError(409, 'Reserved leave balance does not match this request.');

          await transaction.leaveBalanceEntry.create({
            data: {
              companyId: input.companyId,
              balanceId: balance.id,
              leaveRequestId: request.id,
              action: approved ? 'CONSUME' : 'RELEASE',
              deltaAvailableUnits: approved ? 0 : units,
              deltaReservedUnits: -units,
              deltaUsedUnits: approved ? units : 0,
              actorUserId: input.actorUserId,
              reason: approved ? 'Leave request approved' : 'Leave request rejected',
            },
          });
        }

        if (request.employee.membership?.userId) {
          await createNotification(transaction, {
            companyId: input.companyId,
            userId: request.employee.membership.userId,
            title: `Leave request ${input.status.toLowerCase()}`,
            body: `Your ${request.type} request for ${request.days} day(s) was ${input.status.toLowerCase()}.`,
          });
        }
      }

      return transaction.leaveRequest.findUnique({
        where: { id: request.id },
        include: {
          leaveType: true,
          approvalActions: { orderBy: { createdAt: 'asc' } },
        },
      });
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'This approval changed concurrently. Reload and retry.');
    throw error;
  }
}

async function cancelLeaveRequest(database, input) {
  return database.$transaction(async (transaction) => {
    const request = await transaction.leaveRequest.findFirst({
      where: { id: input.requestId, companyId: input.companyId, employeeId: input.employeeId },
    });
    if (!request) throw new AppError(404, 'Leave request not found.');
    if (!['PENDING', 'APPROVED'].includes(request.status)) {
      throw new AppError(409, 'This leave request can no longer be cancelled.');
    }
    if (request.startDate <= input.today) {
      throw new AppError(409, 'Leave cannot be cancelled after its start date. Contact an administrator.');
    }

    const oldStatus = request.status;
    const transition = await transaction.leaveRequest.updateMany({
      where: { id: request.id, companyId: input.companyId, employeeId: input.employeeId, status: oldStatus },
      data: { status: 'CANCELLED', approverId: input.actorUserId, decidedAt: new Date() },
    });
    if (transition.count !== 1) throw new AppError(409, 'This request changed while cancellation was being processed.');

    if (request.leaveTypeId && request.balanceYear !== null) {
      const units = unitsForDays(request.days);
      const balance = await transaction.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: request.employeeId,
            leaveTypeId: request.leaveTypeId,
            year: request.balanceYear,
          },
        },
      });
      if (!balance) throw new AppError(409, 'The leave balance for this request was not found.');

      const wasApproved = oldStatus === 'APPROVED';
      const balanceTransition = await transaction.leaveBalance.updateMany({
        where: {
          id: balance.id,
          [wasApproved ? 'usedUnits' : 'reservedUnits']: { gte: units },
        },
        data: wasApproved
          ? { usedUnits: { decrement: units }, availableUnits: { increment: units } }
          : { reservedUnits: { decrement: units }, availableUnits: { increment: units } },
      });
      if (balanceTransition.count !== 1) throw new AppError(409, 'The leave balance no longer matches this request.');

      await transaction.leaveBalanceEntry.create({
        data: {
          companyId: input.companyId,
          balanceId: balance.id,
          leaveRequestId: request.id,
          action: wasApproved ? 'RESTORE' : 'RELEASE',
          deltaAvailableUnits: units,
          deltaReservedUnits: wasApproved ? 0 : -units,
          deltaUsedUnits: wasApproved ? -units : 0,
          actorUserId: input.actorUserId,
          reason: wasApproved ? 'Approved leave cancelled' : 'Pending leave cancelled',
        },
      });
    }

    await transaction.leaveApprovalAction.create({
      data: {
        companyId: input.companyId,
        leaveRequestId: request.id,
        actorUserId: input.actorUserId,
        approverRole: 'EMPLOYEE',
        approvalStep: request.approvalStep || 0,
        decision: 'CANCELLED',
        note: input.note || 'Cancelled by employee',
      },
    });

    return transaction.leaveRequest.findUnique({
      where: { id: request.id },
      include: { approvalActions: { orderBy: { createdAt: 'asc' } } },
    });
  });
}

module.exports = {
  createLeaveType,
  updateLeaveType,
  listLeaveTypes,
  initializeEmployeeBalances,
  runLeaveAccrual,
  listLeaveBalances,
  adjustLeaveBalance,
  createLeaveRequest,
  decideLeaveRequest,
  cancelLeaveRequest,
  getWorkUnits,
  unitsForDays,
};
