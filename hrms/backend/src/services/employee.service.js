const { AppError } = require('../utils/errors');

async function assertManagerEligible(database, companyId, managerId) {
  if (!managerId) return;

  const manager = await database.employee.findFirst({
    where: { id: managerId, companyId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!manager) throw new AppError(400, 'Select an active employee who has the manager role.');

  const [membership, invitation] = await Promise.all([
    database.membership.findFirst({ where: { companyId, employeeId: managerId, role: 'MANAGER' }, select: { id: true } }),
    database.employeeInvite.findFirst({
      where: { companyId, employeeId: managerId, role: 'MANAGER', usedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    }),
  ]);

  if (!membership && !invitation) throw new AppError(400, 'Select an active employee who has the manager role.');
}

async function assertNoManagerCycle(database, companyId, employeeId, proposedManagerId) {
  if (!proposedManagerId) return;
  if (proposedManagerId === employeeId) throw new AppError(400, 'An employee cannot report to themselves.');

  const visited = new Set();
  let currentId = proposedManagerId;

  for (let depth = 0; currentId && depth < 1000; depth += 1) {
    if (currentId === employeeId) throw new AppError(400, 'This reporting change would create a manager hierarchy cycle.');
    if (visited.has(currentId)) throw new AppError(409, 'The existing manager hierarchy contains a cycle and must be corrected first.');
    visited.add(currentId);

    const manager = await database.employee.findFirst({
      where: { id: currentId, companyId },
      select: { managerId: true },
    });
    if (!manager) throw new AppError(400, 'The selected manager hierarchy is outside this company.');
    currentId = manager.managerId;
  }

  if (currentId) throw new AppError(400, 'The reporting hierarchy is too deep to validate safely.');
}

module.exports = { assertManagerEligible, assertNoManagerCycle };
