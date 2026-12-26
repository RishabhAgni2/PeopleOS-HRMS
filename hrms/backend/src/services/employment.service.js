const { createHash } = require('crypto');
const { AppError } = require('../utils/errors');
const { assertManagerEligible, assertNoManagerCycle } = require('./employee.service');

async function rehireEmployee(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const employee = await transaction.employee.findFirst({
        where: { id: input.employeeId, companyId: input.companyId },
        select: { id: true, status: true, managerId: true },
      });
      if (!employee) throw new AppError(404, 'Employee not found in this company.');
      if (employee.status !== 'INACTIVE') throw new AppError(409, 'Only an inactive employee profile can be rehired.');

      const [lastPeriod, completedCase, openCase, membership, invitation, adminMembership] = await Promise.all([
        transaction.employmentPeriod.findFirst({
          where: { companyId: input.companyId, employeeId: employee.id },
          orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        }),
        transaction.offboardingCase.findFirst({
          where: { companyId: input.companyId, employeeId: employee.id, status: 'COMPLETED' },
          orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
          select: { id: true, lastWorkingDate: true },
        }),
        transaction.offboardingCase.findFirst({
          where: { companyId: input.companyId, employeeId: employee.id, status: 'OPEN' },
          select: { id: true },
        }),
        transaction.membership.findFirst({
          where: { companyId: input.companyId, employeeId: employee.id },
          select: { id: true, role: true },
        }),
        transaction.employeeInvite.findUnique({
          where: { employeeId: employee.id },
          select: { id: true, role: true },
        }),
        transaction.membership.findFirst({
          where: { companyId: input.companyId, employeeId: employee.id, role: 'ADMIN' },
          select: { id: true },
        }),
      ]);
      if (adminMembership) throw new AppError(409, 'Company administrator accounts cannot be rehired through an employee profile.');
      if (openCase) throw new AppError(409, 'Cancel or complete the open offboarding case before rehiring this employee.');
      if (lastPeriod && lastPeriod.endDate === null) throw new AppError(409, 'An active employment period already exists for this employee. Contact an administrator.');

      const previousEndDate = [lastPeriod?.endDate, completedCase?.lastWorkingDate]
        .filter(Boolean)
        .sort((left, right) => right.getTime() - left.getTime())[0];
      if (previousEndDate && input.startDate <= previousEndDate) {
        throw new AppError(400, 'The rehire date must be after the previous last working date.');
      }

      const role = input.role || membership?.role || invitation?.role || 'EMPLOYEE';
      if (!['EMPLOYEE', 'MANAGER'].includes(role)) throw new AppError(400, 'Rehire role must be EMPLOYEE or MANAGER.');
      if (employee.managerId) await assertManagerEligible(transaction, input.companyId, employee.managerId);
      if (role === 'EMPLOYEE') {
        const reportCount = await transaction.employee.count({
          where: { companyId: input.companyId, managerId: employee.id, status: 'ACTIVE' },
        });
        if (reportCount > 0) throw new AppError(409, 'Reassign this manager’s active direct reports before rehiring them as an employee.');
      }
      if (employee.managerId) await assertNoManagerCycle(transaction, input.companyId, employee.id, employee.managerId);

      const employmentPeriod = await transaction.employmentPeriod.create({
        data: {
          companyId: input.companyId,
          employeeId: employee.id,
          activeEmployeeId: employee.id,
          startDate: input.startDate,
          startReason: 'REHIRE',
          reason: input.reason,
          startedByUserId: input.actorUserId,
        },
      });
      const updatedEmployee = await transaction.employee.update({
        where: { id: employee.id },
        data: { status: 'ACTIVE', joiningDate: input.startDate },
      });

      if (membership) {
        await transaction.membership.update({ where: { id: membership.id }, data: { role } });
      } else {
        const expiresAt = new Date(input.now.getTime() + 7 * 24 * 60 * 60 * 1000);
        await transaction.employeeInvite.upsert({
          where: { employeeId: employee.id },
          create: {
            companyId: input.companyId,
            employeeId: employee.id,
            codeHash: createHash('sha256').update(input.inviteCode).digest('hex'),
            role,
            expiresAt,
          },
          update: {
            codeHash: createHash('sha256').update(input.inviteCode).digest('hex'),
            role,
            expiresAt,
            usedAt: null,
          },
        });
      }

      return {
        employee: updatedEmployee,
        employmentPeriodId: employmentPeriod.id,
        role,
        inviteCode: membership ? null : input.inviteCode,
        previousOffboardingCaseId: completedCase?.id || null,
      };
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'An active employment period already exists. Reload the employee and try again.');
    if (error.code === 'P2034') throw new AppError(409, 'Employment or membership data changed during rehire. Reload and try again.');
    throw error;
  }
}

module.exports = { rehireEmployee };
