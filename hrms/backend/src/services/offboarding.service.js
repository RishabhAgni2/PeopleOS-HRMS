const { AppError } = require('../utils/errors');
const { createNotifications } = require('./notification.service');

const TASK_TYPES = [
  'PENDING_REQUESTS',
  'ACCESS_REVOCATION',
  'ASSET_RETURN',
  'KNOWLEDGE_TRANSFER',
  'FINAL_PAYROLL',
  'EXIT_DOCUMENTS',
];

const CASE_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      workEmail: true,
      status: true,
      managerId: true,
      department: { select: { name: true } },
      manager: { select: { firstName: true, lastName: true } },
    },
  },
  tasks: { orderBy: { taskType: 'asc' } },
};

async function createCase(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const employee = await transaction.employee.findFirst({
        where: { id: input.employeeId, companyId: input.companyId, status: 'ACTIVE' },
        select: { id: true, firstName: true, lastName: true },
      });
      if (!employee) throw new AppError(404, 'Active employee not found in this company.');

      const adminMembership = await transaction.membership.findFirst({
        where: { companyId: input.companyId, employeeId: employee.id, role: 'ADMIN' },
        select: { id: true },
      });
      if (adminMembership) throw new AppError(409, 'Transfer company administrator access before starting offboarding.');

      const existing = await transaction.offboardingCase.findFirst({
        where: { companyId: input.companyId, employeeId: employee.id, status: 'OPEN' },
        select: { id: true },
      });
      if (existing) throw new AppError(409, 'An open offboarding case already exists for this employee.');

      const created = await transaction.offboardingCase.create({
        data: {
          companyId: input.companyId,
          employeeId: employee.id,
          openEmployeeId: employee.id,
          lastWorkingDate: input.lastWorkingDate,
          reason: input.reason,
          initiatedByUserId: input.actorUserId,
          tasks: { create: TASK_TYPES.map((taskType) => ({ taskType })) },
        },
        include: CASE_INCLUDE,
      });
      return created;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Employee status changed while offboarding was being started. Reload and retry.');
    if (error.code === 'P2002') throw new AppError(409, 'An open offboarding case already exists for this employee.');
    throw error;
  }
}

async function listCases(database, { companyId, status, today }) {
  const cases = await database.offboardingCase.findMany({
    where: { companyId, ...(status !== 'ALL' ? { status } : {}) },
    include: CASE_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 100,
  });
  return cases.map((item) => ({
    ...item,
    canComplete: item.status === 'OPEN'
      && item.lastWorkingDate <= today
      && item.tasks.every((task) => task.status !== 'PENDING'),
  }));
}

async function updateTask(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const offboardingCase = await transaction.offboardingCase.findFirst({
        where: { id: input.caseId, companyId: input.companyId, status: 'OPEN' },
        select: { id: true },
      });
      if (!offboardingCase) throw new AppError(404, 'Open offboarding case not found in this company.');

      const task = await transaction.offboardingTask.findFirst({
        where: { id: input.taskId, caseId: offboardingCase.id },
        select: { id: true },
      });
      if (!task) throw new AppError(404, 'Offboarding checklist item not found.');

      const now = input.status === 'PENDING' ? null : new Date();
      return transaction.offboardingTask.update({
        where: { id: task.id },
        data: {
          status: input.status,
          notes: input.notes || null,
          completedByUserId: now ? input.actorUserId : null,
          completedAt: now,
        },
      });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Offboarding case changed while the checklist was being updated. Reload and retry.');
    throw error;
  }
}

async function countPendingWork(transaction, companyId, employeeId) {
  const pendingShiftStatuses = ['PENDING_PARTNER', 'PENDING_APPROVAL'];
  const [leaveRequests, punchRequests, compOffRequests, shiftSwaps, openPunchSessions] = await Promise.all([
    transaction.leaveRequest.count({ where: { companyId, employeeId, status: 'PENDING' } }),
    transaction.punchRequest.count({ where: { companyId, employeeId, status: 'PENDING' } }),
    transaction.compOffRequest.count({ where: { companyId, employeeId, status: 'PENDING' } }),
    transaction.shiftSwapRequest.count({
      where: {
        companyId,
        status: { in: pendingShiftStatuses },
        OR: [{ requesterEmployeeId: employeeId }, { partnerEmployeeId: employeeId }],
      },
    }),
    transaction.attendance.count({
      where: { companyId, employeeId, checkIn: { not: null }, checkOut: null },
    }),
  ]);
  return { leaveRequests, punchRequests, compOffRequests, shiftSwaps, openPunchSessions };
}

async function completeCase(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const offboardingCase = await transaction.offboardingCase.findFirst({
        where: { id: input.caseId, companyId: input.companyId },
        include: { tasks: true, employee: { select: { id: true, status: true, managerId: true } } },
      });
      if (!offboardingCase) throw new AppError(404, 'Offboarding case not found in this company.');
      if (offboardingCase.status !== 'OPEN') throw new AppError(409, 'This offboarding case is already closed.');
      if (offboardingCase.lastWorkingDate > input.today) throw new AppError(409, 'The last working date has not arrived yet.');
      if (offboardingCase.tasks.some((task) => task.status === 'PENDING')) {
        throw new AppError(409, 'Complete or mark not applicable every offboarding checklist item before closing the case.');
      }
      if (offboardingCase.employee.status !== 'ACTIVE') throw new AppError(409, 'The employee is already inactive.');

      const [adminMembership, activeReports, pendingWork, activeAssets] = await Promise.all([
        transaction.membership.findFirst({
          where: { companyId: input.companyId, employeeId: offboardingCase.employeeId, role: 'ADMIN' },
          select: { id: true },
        }),
        transaction.employee.count({
          where: { companyId: input.companyId, managerId: offboardingCase.employeeId, status: 'ACTIVE' },
        }),
        countPendingWork(transaction, input.companyId, offboardingCase.employeeId),
        transaction.assetAssignment.count({
          where: { companyId: input.companyId, employeeId: offboardingCase.employeeId, returnedAt: null },
        }),
      ]);
      const [futureApprovedLeave, futureApprovedCompOff] = await Promise.all([
        transaction.leaveRequest.count({
          where: { companyId: input.companyId, employeeId: offboardingCase.employeeId, status: 'APPROVED', endDate: { gt: offboardingCase.lastWorkingDate } },
        }),
        transaction.compOffRequest.count({
          where: { companyId: input.companyId, employeeId: offboardingCase.employeeId, requestType: 'REDEEM', status: 'APPROVED', date: { gt: offboardingCase.lastWorkingDate } },
        }),
      ]);
      if (adminMembership) throw new AppError(409, 'Transfer company administrator access before completing offboarding.');
      if (activeReports) throw new AppError(409, 'Reassign this manager’s active direct reports before completing offboarding.');
      if (pendingWork.leaveRequests || pendingWork.punchRequests || pendingWork.compOffRequests) {
        throw new AppError(409, 'Resolve the employee’s pending leave, missed-punch and comp-off requests before completing offboarding.');
      }
      if (pendingWork.openPunchSessions) throw new AppError(409, 'Close or regularize the employee’s open attendance session before completing offboarding.');
      if (activeAssets) throw new AppError(409, 'Record the return of all company assets assigned to this employee before completing offboarding.');
      if (futureApprovedLeave || futureApprovedCompOff) {
        throw new AppError(409, 'Cancel approved leave or comp-off scheduled after the last working date before completing offboarding.');
      }

      const now = new Date();
      const pendingSwaps = await transaction.shiftSwapRequest.findMany({
        where: {
          companyId: input.companyId,
          status: { in: ['PENDING_PARTNER', 'PENDING_APPROVAL'] },
          OR: [{ requesterEmployeeId: offboardingCase.employeeId }, { partnerEmployeeId: offboardingCase.employeeId }],
        },
        select: { id: true, requesterEmployeeId: true, partnerEmployeeId: true },
      });
      const cancelledSwaps = pendingSwaps.length
        ? await transaction.shiftSwapRequest.updateMany({
          where: { companyId: input.companyId, id: { in: pendingSwaps.map(({ id }) => id) }, status: { in: ['PENDING_PARTNER', 'PENDING_APPROVAL'] } },
          data: { status: 'CANCELLED', approverId: input.actorUserId, decidedAt: now },
        })
        : { count: 0 };
      if (cancelledSwaps.count !== pendingSwaps.length) {
        throw new AppError(409, 'A pending shift swap changed while offboarding was being completed. Reload and retry.');
      }
      const otherEmployeeIds = [...new Set(pendingSwaps.flatMap(({ requesterEmployeeId, partnerEmployeeId }) => [requesterEmployeeId, partnerEmployeeId]).filter((id) => id !== offboardingCase.employeeId))];
      if (otherEmployeeIds.length) {
        const recipients = await transaction.membership.findMany({
          where: { companyId: input.companyId, employeeId: { in: otherEmployeeIds } },
          select: { userId: true },
        });
        if (recipients.length) {
          await createNotifications(transaction, recipients.map(({ userId }) => ({
              companyId: input.companyId,
              userId,
              title: 'Shift swap cancelled',
              body: 'A pending shift swap was cancelled as part of an employee offboarding.',
            })));
        }
      }

      const periodClosed = await transaction.employmentPeriod.updateMany({
        where: {
          companyId: input.companyId,
          employeeId: offboardingCase.employeeId,
          activeEmployeeId: offboardingCase.employeeId,
          endDate: null,
        },
        data: {
          activeEmployeeId: null,
          endDate: offboardingCase.lastWorkingDate,
          endReason: 'OFFBOARDING',
          endedByUserId: input.actorUserId,
        },
      });
      if (periodClosed.count !== 1) {
        throw new AppError(409, 'An active employment period is missing or already closed. Review the employee history before completing offboarding.');
      }

      const employeeUpdate = await transaction.employee.updateMany({
        where: { id: offboardingCase.employeeId, companyId: input.companyId, status: 'ACTIVE' },
        data: { status: 'INACTIVE' },
      });
      if (employeeUpdate.count !== 1) throw new AppError(409, 'Employee status changed while offboarding was being completed. Reload and retry.');

      await transaction.employeeInvite.updateMany({
        where: { companyId: input.companyId, employeeId: offboardingCase.employeeId, usedAt: null, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });
      await transaction.offboardingCase.update({
        where: { id: offboardingCase.id },
        data: { status: 'COMPLETED', openEmployeeId: null, completedByUserId: input.actorUserId, completedAt: now },
      });

      const completedCase = await transaction.offboardingCase.findUnique({ where: { id: offboardingCase.id }, include: CASE_INCLUDE });
      return {
        ...completedCase,
        cancelledShiftSwapCount: cancelledSwaps.count,
        cancelledShiftSwapIds: pendingSwaps.map(({ id }) => id),
      };
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Employee requests or status changed while offboarding was being completed. Reload and retry.');
    throw error;
  }
}

async function cancelCase(database, input) {
  const offboardingCase = await database.offboardingCase.findFirst({
    where: { id: input.caseId, companyId: input.companyId, status: 'OPEN' },
    select: { id: true },
  });
  if (!offboardingCase) throw new AppError(404, 'Open offboarding case not found in this company.');

  const changed = await database.offboardingCase.updateMany({
    where: { id: offboardingCase.id, companyId: input.companyId, status: 'OPEN' },
    data: {
      status: 'CANCELLED',
      openEmployeeId: null,
      cancelledByUserId: input.actorUserId,
      cancelledAt: new Date(),
      cancellationReason: input.reason || null,
    },
  });
  if (changed.count !== 1) throw new AppError(409, 'This offboarding case changed while cancellation was being processed.');
  return database.offboardingCase.findUnique({ where: { id: offboardingCase.id }, include: CASE_INCLUDE });
}

module.exports = { TASK_TYPES, createCase, listCases, updateTask, completeCase, cancelCase };
