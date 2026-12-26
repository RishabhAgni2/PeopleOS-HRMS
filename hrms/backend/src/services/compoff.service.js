const { AppError } = require('../utils/errors');
const { isScheduledWorkday } = require('./punchRequest.service');
const { createNotification, createNotifications } = require('./notification.service');

const ACTIVE_REQUEST_STATUSES = ['PENDING', 'APPROVED'];
const REQUEST_INCLUDE = {
  employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, managerId: true } },
  credit: true,
  allocations: { include: { credit: true }, orderBy: { createdAt: 'asc' } },
};

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function dateOffset(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function getExpiryDate(earnedDate, validityDays) {
  return dateOffset(earnedDate, validityDays);
}

function getValidityDays(policy = {}) {
  const value = Number(policy.compOffValidityDays ?? 90);
  return Number.isInteger(value) && value >= 30 && value <= 365 ? value : 90;
}

async function getWorkContext(transaction, companyId, employeeId, date, excludeRequestId = undefined) {
  const employee = await transaction.employee.findFirst({
    where: { id: employeeId, companyId, status: 'ACTIVE' },
    select: { id: true, firstName: true, lastName: true, managerId: true, shift: true },
  });
  if (!employee) throw new AppError(404, 'Active employee profile not found in this company.');

  const [roster, holiday, attendance, leave, activeRequest] = await Promise.all([
    transaction.rosterOverride.findUnique({ where: { employeeId_date: { employeeId, date } }, include: { shift: true } }),
    transaction.holiday.findFirst({ where: { companyId, date }, select: { id: true } }),
    transaction.attendance.findUnique({ where: { employeeId_workDate: { employeeId, workDate: date } } }),
    transaction.leaveRequest.findFirst({
      where: { companyId, employeeId, status: { in: ACTIVE_REQUEST_STATUSES }, startDate: { lte: date }, endDate: { gte: date } },
      select: { id: true },
    }),
    transaction.compOffRequest.findFirst({
      where: { companyId, employeeId, date, status: { in: ACTIVE_REQUEST_STATUSES }, ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) },
      select: { id: true, requestType: true },
    }),
  ]);
  const shift = roster?.shift || employee.shift;
  const scheduledWorkday = isScheduledWorkday(date, shift, roster, Boolean(holiday));
  return { employee, shift, roster, holiday, attendance, leave, activeRequest, scheduledWorkday };
}

async function assertEarnEligibility(transaction, companyId, employeeId, date, excludeRequestId) {
  const context = await getWorkContext(transaction, companyId, employeeId, date, excludeRequestId);
  if (context.scheduledWorkday) {
    throw new AppError(409, 'Comp-off can only be earned for a company holiday, weekly off, or rostered day off.');
  }
  if (context.leave) throw new AppError(409, 'A date with an active leave request cannot earn comp-off.');
  if (context.activeRequest) throw new AppError(409, 'A comp-off request already exists for this employee and date.');
  if (!context.attendance?.checkIn || !context.attendance?.checkOut) {
    throw new AppError(409, 'Completed punch-in and punch-out records are required to earn comp-off.');
  }

  const company = await transaction.company.findUnique({ where: { id: companyId }, select: { policyJson: true } });
  const configuredHours = Number(company?.policyJson?.fullDayHours ?? 8);
  const fullDayHours = Number.isFinite(configuredHours) && configuredHours >= 1 && configuredHours <= 16 ? configuredHours : 8;
  if (context.attendance.totalMinutes < fullDayHours * 60) {
    throw new AppError(409, `At least ${fullDayHours} recorded work hours are required to earn one comp-off day.`);
  }
  const existingCredit = await transaction.compOffCredit.findUnique({
    where: { employeeId_earnedDate: { employeeId, earnedDate: date } },
    select: { id: true },
  });
  if (existingCredit) throw new AppError(409, 'A comp-off credit has already been granted for this date.');
  return context;
}

async function assertRedeemEligibility(transaction, companyId, employeeId, date, excludeRequestId) {
  const context = await getWorkContext(transaction, companyId, employeeId, date, excludeRequestId);
  if (!context.scheduledWorkday || !context.shift) {
    throw new AppError(409, 'Comp-off redemption must be on a scheduled workday with an assigned shift.');
  }
  if (context.leave) throw new AppError(409, 'This date overlaps an active leave request.');
  if (context.attendance) throw new AppError(409, 'Attendance already exists for this date.');
  if (context.activeRequest) throw new AppError(409, 'An active comp-off request already exists for this date.');
  return context;
}

function assertEarnWindow(date, today) {
  const oldest = dateOffset(today, -29);
  if (date < oldest || date > today) {
    throw new AppError(400, 'Comp-off earning requests are available for work completed within the last 30 company-local days.');
  }
}

function assertRedeemWindow(date, today) {
  const latest = dateOffset(today, 90);
  if (date <= today || date > latest) {
    throw new AppError(400, 'Comp-off can be booked from tomorrow through the next 90 company-local days.');
  }
}

async function notifyApprovers(transaction, companyId, employee, message) {
  let recipients = [];
  if (employee.managerId) {
    recipients = await transaction.membership.findMany({
      where: { companyId, employeeId: employee.managerId, role: 'MANAGER' },
      select: { userId: true },
    });
  }
  if (!recipients.length) {
    recipients = await transaction.membership.findMany({ where: { companyId, role: 'ADMIN' }, select: { userId: true } });
  }
  if (!recipients.length) return;
  await createNotifications(transaction, recipients.map(({ userId }) => ({
      companyId,
      userId,
      title: 'Comp-off request needs review',
      body: message,
    })));
}

async function writeLedger(transaction, data) {
  return transaction.compOffLedgerEntry.create({ data });
}

async function expireAvailableCredits(transaction, companyId, employeeId, today) {
  const expired = await transaction.compOffCredit.findMany({
    where: { companyId, employeeId, expiresAt: { lt: today }, availableUnits: { gt: 0 } },
    select: { id: true, availableUnits: true },
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    take: 250,
  });
  for (const credit of expired) {
    const changed = await transaction.compOffCredit.updateMany({
      where: { id: credit.id, availableUnits: credit.availableUnits },
      data: { availableUnits: 0 },
    });
    if (changed.count !== 1) continue;
    await writeLedger(transaction, {
      companyId,
      creditId: credit.id,
      action: 'EXPIRE',
      deltaAvailableUnits: -credit.availableUnits,
      reason: 'Unused comp-off credit expired',
    });
  }
  return expired.length;
}

async function expireCompanyCredits(database, { companyId, today, employeeBatchSize = 100 }) {
  let expiredCredits = 0;

  while (true) {
    const employees = await database.compOffCredit.groupBy({
      by: ['employeeId'],
      where: { companyId, expiresAt: { lt: today }, availableUnits: { gt: 0 } },
      orderBy: { employeeId: 'asc' },
      take: employeeBatchSize,
    });
    if (employees.length === 0) break;

    for (const { employeeId } of employees) {
      while (true) {
        const count = await database.$transaction((transaction) =>
          expireAvailableCredits(transaction, companyId, employeeId, today),
        );
        expiredCredits += count;
        if (count < 250) break;
      }
    }
  }

  return expiredCredits;
}

async function createEarnRequest(database, input) {
  assertEarnWindow(input.date, input.today);
  try {
    return await database.$transaction(async (transaction) => {
      const context = await assertEarnEligibility(transaction, input.companyId, input.employeeId, input.date);
      const request = await transaction.compOffRequest.create({
        data: {
          companyId: input.companyId,
          employeeId: input.employeeId,
          requestType: 'EARN',
          date: input.date,
          units: 2,
          reason: input.reason,
        },
        include: REQUEST_INCLUDE,
      });
      await notifyApprovers(
        transaction,
        input.companyId,
        context.employee,
        `${context.employee.firstName} ${context.employee.lastName} requested one comp-off day for ${dayKey(input.date)}.`,
      );
      return request;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Comp-off eligibility changed while this request was being submitted. Refresh and retry.');
    if (error.code === 'P2002') throw new AppError(409, 'A comp-off request already exists for this work date.');
    throw error;
  }
}

async function createRedeemRequest(database, input) {
  assertRedeemWindow(input.date, input.today);
  try {
    return await database.$transaction(async (transaction) => {
      const context = await assertRedeemEligibility(transaction, input.companyId, input.employeeId, input.date);
      await expireAvailableCredits(transaction, input.companyId, input.employeeId, input.today);

      const credits = await transaction.compOffCredit.findMany({
        where: {
          companyId: input.companyId,
          employeeId: input.employeeId,
          expiresAt: { gte: input.date },
          availableUnits: { gt: 0 },
        },
        orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      let remainingUnits = 2;
      const allocationPlan = [];
      for (const credit of credits) {
        if (remainingUnits === 0) break;
        const units = Math.min(remainingUnits, credit.availableUnits);
        allocationPlan.push({ credit, units });
        remainingUnits -= units;
      }
      if (remainingUnits > 0) throw new AppError(409, 'Not enough unexpired comp-off balance for a full day.');

      const request = await transaction.compOffRequest.create({
        data: {
          companyId: input.companyId,
          employeeId: input.employeeId,
          requestType: 'REDEEM',
          date: input.date,
          units: 2,
          reason: input.reason,
        },
      });
      for (const { credit, units } of allocationPlan) {
        const reserved = await transaction.compOffCredit.updateMany({
          where: { id: credit.id, availableUnits: { gte: units }, expiresAt: { gte: input.date } },
          data: { availableUnits: { decrement: units }, reservedUnits: { increment: units } },
        });
        if (reserved.count !== 1) throw new AppError(409, 'Comp-off balance changed while this request was submitted. Refresh and retry.');
        await transaction.compOffAllocation.create({ data: { requestId: request.id, creditId: credit.id, units } });
        await writeLedger(transaction, {
          companyId: input.companyId,
          creditId: credit.id,
          requestId: request.id,
          action: 'RESERVE',
          deltaAvailableUnits: -units,
          deltaReservedUnits: units,
          actorUserId: input.actorUserId,
          reason: 'Comp-off redemption submitted',
        });
      }
      await notifyApprovers(
        transaction,
        input.companyId,
        context.employee,
        `${context.employee.firstName} ${context.employee.lastName} requested comp-off leave for ${dayKey(input.date)}.`,
      );
      return transaction.compOffRequest.findUnique({ where: { id: request.id }, include: REQUEST_INCLUDE });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Comp-off balance or schedule changed while this request was being submitted. Refresh and retry.');
    throw error;
  }
}

async function releaseRequestAllocations(transaction, companyId, request, actorUserId, reason) {
  const allocations = await transaction.compOffAllocation.findMany({
    where: { requestId: request.id, status: 'RESERVED' },
    include: { credit: true },
  });
  for (const allocation of allocations) {
    const restored = await transaction.compOffCredit.updateMany({
      where: { id: allocation.creditId, reservedUnits: { gte: allocation.units } },
      data: { reservedUnits: { decrement: allocation.units }, availableUnits: { increment: allocation.units } },
    });
    if (restored.count !== 1) throw new AppError(409, 'Reserved comp-off balance no longer matches this request.');
    await transaction.compOffAllocation.update({ where: { id: allocation.id }, data: { status: 'RELEASED' } });
    await writeLedger(transaction, {
      companyId,
      creditId: allocation.creditId,
      requestId: request.id,
      action: 'RELEASE',
      deltaAvailableUnits: allocation.units,
      deltaReservedUnits: -allocation.units,
      actorUserId,
      reason,
    });
  }
}

async function consumeRequestAllocations(transaction, companyId, request, actorUserId) {
  const allocations = await transaction.compOffAllocation.findMany({
    where: { requestId: request.id, status: 'RESERVED' },
    include: { credit: true },
  });
  if (!allocations.length) throw new AppError(409, 'Reserved comp-off credits were not found for this request.');
  for (const allocation of allocations) {
    if (allocation.credit.expiresAt < request.date) throw new AppError(409, 'A reserved comp-off credit expires before this leave date.');
    const consumed = await transaction.compOffCredit.updateMany({
      where: { id: allocation.creditId, reservedUnits: { gte: allocation.units } },
      data: { reservedUnits: { decrement: allocation.units }, usedUnits: { increment: allocation.units } },
    });
    if (consumed.count !== 1) throw new AppError(409, 'Reserved comp-off balance no longer matches this request.');
    await transaction.compOffAllocation.update({ where: { id: allocation.id }, data: { status: 'CONSUMED' } });
    await writeLedger(transaction, {
      companyId,
      creditId: allocation.creditId,
      requestId: request.id,
      action: 'CONSUME',
      deltaReservedUnits: -allocation.units,
      deltaUsedUnits: allocation.units,
      actorUserId,
      reason: 'Comp-off leave approved',
    });
  }
}

async function decideRequest(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const request = await transaction.compOffRequest.findFirst({
        where: { id: input.requestId, companyId: input.companyId },
        include: { ...REQUEST_INCLUDE, employee: { include: { membership: true, shift: true } } },
      });
      if (!request) throw new AppError(404, 'Comp-off request not found in this company.');
      if (request.status !== 'PENDING') throw new AppError(409, 'This comp-off request already has a decision.');
      if (request.employeeId === input.actorEmployeeId) throw new AppError(403, 'You cannot approve your own comp-off request.');

      if (input.role === 'MANAGER') {
        if (!input.actorEmployeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
        const directReport = await transaction.employee.findFirst({
          where: { id: request.employeeId, companyId: input.companyId, managerId: input.actorEmployeeId },
          select: { id: true },
        });
        if (!directReport) throw new AppError(403, 'This request is not from one of your direct reports.');
      }

      if (request.requestType === 'EARN' && input.status === 'APPROVED') {
        await assertEarnEligibility(transaction, input.companyId, request.employeeId, request.date, request.id);
      }
      if (request.requestType === 'REDEEM' && input.status === 'APPROVED') {
        if (request.date <= input.today) throw new AppError(409, 'Comp-off leave can only be approved before its scheduled date.');
        await assertRedeemEligibility(transaction, input.companyId, request.employeeId, request.date, request.id);
      }

      const now = new Date();
      const transition = await transaction.compOffRequest.updateMany({
        where: { id: request.id, companyId: input.companyId, status: 'PENDING' },
        data: { status: input.status, approverId: input.actorUserId, decidedAt: now },
      });
      if (transition.count !== 1) throw new AppError(409, 'This comp-off request already has a decision.');

      if (request.requestType === 'EARN' && input.status === 'APPROVED') {
        const company = await transaction.company.findUnique({ where: { id: input.companyId }, select: { policyJson: true } });
        const validityDays = getValidityDays(company?.policyJson || {});
        const credit = await transaction.compOffCredit.create({
          data: {
            companyId: input.companyId,
            employeeId: request.employeeId,
            sourceRequestId: request.id,
            earnedDate: request.date,
            grantedUnits: 2,
            availableUnits: 2,
            expiresAt: getExpiryDate(request.date, validityDays),
          },
        });
        await writeLedger(transaction, {
          companyId: input.companyId,
          creditId: credit.id,
          requestId: request.id,
          action: 'GRANT',
          deltaAvailableUnits: 2,
          actorUserId: input.actorUserId,
          reason: 'Off-day work approved for comp-off',
        });
      }

      if (request.requestType === 'REDEEM') {
        if (input.status === 'APPROVED') {
          await consumeRequestAllocations(transaction, input.companyId, request, input.actorUserId);
          await transaction.attendance.create({
            data: { companyId: input.companyId, employeeId: request.employeeId, workDate: request.date, status: 'COMP_OFF' },
          });
        } else {
          await releaseRequestAllocations(transaction, input.companyId, request, input.actorUserId, 'Comp-off redemption rejected');
          await expireAvailableCredits(transaction, input.companyId, request.employeeId, input.today);
        }
      }

      if (request.employee.membership?.userId) {
        await createNotification(transaction, {
            companyId: input.companyId,
            userId: request.employee.membership.userId,
            title: `Comp-off request ${input.status.toLowerCase()}`,
            body: `Your ${request.requestType.toLowerCase()} request for ${dayKey(request.date)} was ${input.status.toLowerCase()}.`,
        });
      }
      return transaction.compOffRequest.findUnique({ where: { id: request.id }, include: REQUEST_INCLUDE });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Comp-off request changed while this decision was being saved. Reload and retry.');
    if (error.code === 'P2002') throw new AppError(409, 'A comp-off credit or attendance record conflicts with this request. Refresh and retry.');
    throw error;
  }
}

async function cancelRequest(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const request = await transaction.compOffRequest.findFirst({
        where: { id: input.requestId, companyId: input.companyId, employeeId: input.employeeId },
        include: REQUEST_INCLUDE,
      });
      if (!request) throw new AppError(404, 'Comp-off request not found.');
      const canCancelPending = request.status === 'PENDING';
      const canCancelApprovedRedemption = request.status === 'APPROVED' && request.requestType === 'REDEEM';
      if (!canCancelPending && !canCancelApprovedRedemption) {
        throw new AppError(409, 'This comp-off request can no longer be cancelled.');
      }
      if (canCancelApprovedRedemption && request.date <= input.today) {
        throw new AppError(409, 'Approved comp-off leave cannot be cancelled on or after its scheduled date.');
      }

      const changed = await transaction.compOffRequest.updateMany({
        where: { id: request.id, companyId: input.companyId, employeeId: input.employeeId, status: request.status },
        data: { status: 'CANCELLED', approverId: input.actorUserId, decidedAt: new Date() },
      });
      if (changed.count !== 1) throw new AppError(409, 'This comp-off request changed while cancellation was being processed.');

      if (request.requestType === 'REDEEM') {
        if (canCancelPending) {
          await releaseRequestAllocations(transaction, input.companyId, request, input.actorUserId, 'Comp-off redemption cancelled by employee');
          await expireAvailableCredits(transaction, input.companyId, input.employeeId, input.today);
        } else {
          const allocations = await transaction.compOffAllocation.findMany({
            where: { requestId: request.id, status: 'CONSUMED' },
            include: { credit: true },
          });
          if (!allocations.length) throw new AppError(409, 'Consumed comp-off credits were not found for this request.');
          for (const allocation of allocations) {
            if (allocation.credit.expiresAt < input.today) {
              throw new AppError(409, 'An expired comp-off credit cannot be restored. Contact an administrator.');
            }
            const restored = await transaction.compOffCredit.updateMany({
              where: { id: allocation.creditId, usedUnits: { gte: allocation.units } },
              data: { usedUnits: { decrement: allocation.units }, availableUnits: { increment: allocation.units } },
            });
            if (restored.count !== 1) throw new AppError(409, 'Consumed comp-off balance no longer matches this request.');
            await transaction.compOffAllocation.update({ where: { id: allocation.id }, data: { status: 'RESTORED' } });
            await writeLedger(transaction, {
              companyId: input.companyId,
              creditId: allocation.creditId,
              requestId: request.id,
              action: 'RESTORE',
              deltaAvailableUnits: allocation.units,
              deltaUsedUnits: -allocation.units,
              actorUserId: input.actorUserId,
              reason: 'Approved future comp-off leave cancelled by employee',
            });
          }
          const removedAttendance = await transaction.attendance.deleteMany({
            where: { companyId: input.companyId, employeeId: input.employeeId, workDate: request.date, status: 'COMP_OFF', checkIn: null, checkOut: null },
          });
          if (removedAttendance.count !== 1) throw new AppError(409, 'The future comp-off attendance record changed; reload before retrying.');
        }
      }

      return transaction.compOffRequest.findUnique({ where: { id: request.id }, include: REQUEST_INCLUDE });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Comp-off request changed while cancellation was being processed. Reload and retry.');
    throw error;
  }
}

async function listRequests(database, { companyId, employeeIds, status = 'ALL' }) {
  return database.compOffRequest.findMany({
    where: {
      companyId,
      ...(employeeIds ? { employeeId: { in: employeeIds.length ? employeeIds : ['no-linked-employee'] } } : {}),
      ...(status !== 'ALL' ? { status } : {}),
    },
    include: REQUEST_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 100,
  });
}

async function getEmployeeBalance(database, { companyId, employeeId, today }) {
  await database.$transaction(async (transaction) => {
    await expireAvailableCredits(transaction, companyId, employeeId, today);
  });
  const [credits, requests, activeTotals, usedTotals] = await Promise.all([
    database.compOffCredit.findMany({
      where: { companyId, employeeId },
      include: { entries: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
      take: 100,
    }),
    database.compOffRequest.findMany({
      where: { companyId, employeeId },
      include: REQUEST_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 100,
    }),
    database.compOffCredit.aggregate({
      where: { companyId, employeeId, expiresAt: { gte: today } },
      _sum: { availableUnits: true, reservedUnits: true },
    }),
    database.compOffCredit.aggregate({
      where: { companyId, employeeId },
      _sum: { usedUnits: true },
    }),
  ]);
  return {
    balance: {
      availableUnits: activeTotals._sum.availableUnits || 0,
      reservedUnits: activeTotals._sum.reservedUnits || 0,
      usedUnits: usedTotals._sum.usedUnits || 0,
    },
    credits,
    requests,
  };
}

module.exports = {
  createEarnRequest,
  createRedeemRequest,
  decideRequest,
  cancelRequest,
  listRequests,
  getEmployeeBalance,
  expireCompanyCredits,
};
