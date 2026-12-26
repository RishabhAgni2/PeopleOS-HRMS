const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { createNotification, createNotifications } = require('../services/notification.service');
const { dateForCompany } = require('../policies/attendance');
const { AppError } = require('../utils/errors');
const { requireInteger, requireOneOf, requireText } = require('../utils/validation');

const EXPENSE_CATEGORIES = ['TRANSPORT', 'MEALS', 'LODGING', 'SUPPLIES', 'COMMUNICATION', 'OTHER'];
const EXPENSE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
const MAX_CLAIM_AMOUNT_CENTS = 100_000_000n;

function parseAmount(value) {
  if (typeof value !== 'string' || !/^([1-9]\d{0,6}|0)(\.\d{1,2})?$/.test(value)) {
    throw new AppError(400, 'amount must be a positive decimal with no more than two decimal places.');
  }

  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents <= 0n || cents > MAX_CLAIM_AMOUNT_CENTS) {
    throw new AppError(400, 'amount must be greater than zero and no more than 1,000,000.00.');
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function parseExpenseDate(value, timezone) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, 'expenseDate must use YYYY-MM-DD format.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, 'expenseDate must be a real calendar date.');
  }

  const today = dateForCompany(new Date(), timezone);
  const todayText = today.toISOString().slice(0, 10);
  const earliestDate = new Date(`${todayText}T00:00:00.000Z`);
  earliestDate.setUTCDate(earliestDate.getUTCDate() - 180);
  if (value > todayText) throw new AppError(400, 'Future expenses cannot be submitted.');
  if (date < earliestDate) throw new AppError(400, 'Expenses must be submitted within 180 days of the purchase date.');
  return date;
}

function optionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === '') return null;
  return requireText(value, field, maxLength);
}

function pagination(query) {
  const page = query.page === undefined ? 1 : requireInteger(query.page, 'page', 1, 1_000_000);
  const limit = query.limit === undefined ? 25 : requireInteger(query.limit, 'limit', 1, 100);
  return { page, limit, skip: (page - 1) * limit };
}

function canReviewClaim(role, employeeId, userId, claim) {
  if (claim.employee.membership?.userId === userId) return false;
  if (role === 'ADMIN') return true;
  return role === 'MANAGER' && employeeId && claim.employee.managerId === employeeId;
}

async function listClaims(req, res) {
  const { page, limit, skip } = pagination(req.query);
  const where = { companyId: req.companyId };
  if (req.query.status !== undefined) {
    where.status = requireOneOf(req.query.status, 'status', EXPENSE_STATUSES);
  }
  const reviewable = req.query.reviewable === undefined
    ? false
    : requireOneOf(req.query.reviewable, 'reviewable', ['true', 'false']) === 'true';

  if (reviewable) {
    if (where.status && where.status !== 'PENDING') {
      throw new AppError(400, 'reviewable=true can only be combined with status=PENDING.');
    }
    where.status = 'PENDING';
    if (req.membership.role === 'ADMIN') {
      if (req.membership.employeeId) where.employeeId = { not: req.membership.employeeId };
    } else if (req.membership.role === 'MANAGER') {
      if (!req.membership.employeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
      where.employee = { is: { managerId: req.membership.employeeId } };
    } else {
      throw new AppError(403, 'You do not have expense claims to review.');
    }
  } else if (req.membership.role === 'EMPLOYEE') {
    if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
    where.employeeId = req.membership.employeeId;
  } else if (req.membership.role === 'MANAGER') {
    if (!req.membership.employeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
    where.OR = [
      { employeeId: req.membership.employeeId },
      { employee: { is: { managerId: req.membership.employeeId } } },
    ];
  }

  const [total, claims] = await Promise.all([
    prisma.expenseClaim.count({ where }),
    prisma.expenseClaim.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            managerId: true,
            membership: { select: { userId: true } },
          },
        },
        reviewedBy: { select: { displayName: true } },
      },
    }),
  ]);

  res.json({
    data: claims.map((claim) => ({
      ...claim,
      canCancel: req.membership.employeeId === claim.employeeId && claim.status === 'PENDING',
      canDecide: claim.status === 'PENDING'
        && canReviewClaim(req.membership.role, req.membership.employeeId, req.user.id, claim),
    })),
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

async function createClaim(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');

  const amount = parseAmount(req.body?.amount);
  const currency = requireText(req.body?.currency, 'currency', 3);
  if (!/^[A-Z]{3}$/.test(currency)) throw new AppError(400, 'currency must be a three-letter uppercase code such as INR or USD.');
  const category = requireOneOf(req.body?.category, 'category', EXPENSE_CATEGORIES);
  const description = requireText(req.body?.description, 'description', 1200);
  const merchant = optionalText(req.body?.merchant, 'merchant', 120);
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const expenseDate = parseExpenseDate(req.body?.expenseDate, company.timezone);

  const claim = await prisma.$transaction(async (transaction) => {
    const employee = await transaction.employee.findFirst({
      where: { id: employeeId, companyId: req.companyId, status: 'ACTIVE' },
      select: {
        firstName: true,
        lastName: true,
        manager: { select: { membership: { select: { userId: true } } } },
      },
    });
    if (!employee) throw new AppError(403, 'An active employee profile is required to submit expense claims.');
    const created = await transaction.expenseClaim.create({
      data: {
        companyId: req.companyId,
        employeeId,
        amount,
        currency,
        category,
        expenseDate,
        merchant,
        description,
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    });

    const managerUserId = employee.manager?.membership?.userId;
    const notification = {
      companyId: req.companyId,
      title: 'Expense claim needs review',
      body: `${employee.firstName} ${employee.lastName} submitted a ${category.toLowerCase()} expense for ${expenseDate.toISOString().slice(0, 10)}.`,
    };
    if (managerUserId && managerUserId !== req.user.id) {
      await createNotification(transaction, { ...notification, userId: managerUserId });
    } else {
      const admins = await transaction.membership.findMany({
        where: { companyId: req.companyId, role: 'ADMIN' },
        select: { userId: true },
      });
      const independentAdmins = admins.filter(({ userId }) => userId !== req.user.id);
      if (independentAdmins.length === 0) {
        throw new AppError(409, 'An independent manager or another company admin must be available to review this claim.');
      }
      await createNotifications(transaction, independentAdmins.map(({ userId }) => ({ ...notification, userId })));
    }
    return created;
  });

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'expense.claimed',
    entity: 'ExpenseClaim',
    entityId: claim.id,
    metadata: { category, currency },
  });
  res.status(201).json(claim);
}

async function cancelClaim(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const claimId = requireText(req.params.claimId, 'claimId', 100);
  const result = await prisma.expenseClaim.updateMany({
    where: {
      id: claimId,
      companyId: req.companyId,
      employeeId,
      status: 'PENDING',
    },
    data: { status: 'CANCELLED', decisionNote: 'Cancelled by employee.' },
  });
  if (result.count !== 1) throw new AppError(409, 'This expense claim is no longer pending or does not belong to you.');

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'expense.cancelled',
    entity: 'ExpenseClaim',
    entityId: claimId,
  });
  res.json(await prisma.expenseClaim.findFirst({ where: { id: claimId, companyId: req.companyId } }));
}

async function decideClaim(req, res) {
  if (req.membership.role === 'MANAGER' && !req.membership.employeeId) {
    throw new AppError(403, 'Your manager account is not linked to an employee profile.');
  }
  const claimId = requireText(req.params.claimId, 'claimId', 100);
  const decision = requireOneOf(req.body?.decision, 'decision', ['APPROVE', 'REJECT']);
  const note = optionalText(req.body?.decisionNote, 'decisionNote', 500);
  if (decision === 'REJECT' && !note) throw new AppError(400, 'decisionNote is required when rejecting an expense claim.');

  const claim = await prisma.$transaction(async (transaction) => {
    const pendingClaim = await transaction.expenseClaim.findFirst({
      where: { id: claimId, companyId: req.companyId, status: 'PENDING' },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            managerId: true,
            membership: { select: { userId: true } },
          },
        },
      },
    });
    if (!pendingClaim) throw new AppError(404, 'Pending expense claim not found.');
    if (pendingClaim.employee.membership?.userId === req.user.id) {
      throw new AppError(403, 'You cannot approve or reject your own expense claim.');
    }
    if (req.membership.role === 'MANAGER' && pendingClaim.employee.managerId !== req.membership.employeeId) {
      throw new AppError(403, 'Managers can only decide expenses submitted by direct reports.');
    }

    const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const where = { id: claimId, companyId: req.companyId, status: 'PENDING' };
    if (req.membership.role === 'MANAGER') {
      where.employee = { is: { managerId: req.membership.employeeId, companyId: req.companyId } };
    }
    const update = await transaction.expenseClaim.updateMany({
      where,
      data: {
        status: nextStatus,
        reviewedByUserId: req.user.id,
        reviewedAt: new Date(),
        decisionNote: note,
      },
    });
    if (update.count !== 1) throw new AppError(409, 'This expense claim changed while you were reviewing it. Refresh and try again.');

    await createNotification(transaction, {
      companyId: req.companyId,
      userId: pendingClaim.employee.membership.userId,
      title: `Expense claim ${nextStatus.toLowerCase()}`,
      body: note || `Your expense claim was ${nextStatus.toLowerCase()}.`,
    });
    return transaction.expenseClaim.findFirst({
      where: { id: claimId, companyId: req.companyId },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        reviewedBy: { select: { displayName: true } },
      },
    });
  }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 }).catch((error) => {
    if (error.code === 'P2034') {
      throw new AppError(409, 'This expense claim changed while you were reviewing it. Refresh and try again.');
    }
    throw error;
  });

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: `expense.${claim.status.toLowerCase()}`,
    entity: 'ExpenseClaim',
    entityId: claimId,
    metadata: { status: claim.status },
  });
  res.json(claim);
}

module.exports = { listClaims, createClaim, cancelClaim, decideClaim };
