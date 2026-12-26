const prisma = require('../config/database');
const { AppError } = require('../utils/errors');

async function requireCompany(req, res, next) {
  try {
    const companyId = req.header('X-Company-Id');
    if (!companyId) throw new AppError(400, 'The X-Company-Id header is required.');

    const membership = await prisma.membership.findUnique({
      where: {
        companyId_userId: {
          companyId,
          userId: req.user.id,
        },
      },
      include: { employee: true },
    });

    if (!membership || (membership.employee && membership.employee.companyId !== companyId)) {
      throw new AppError(403, 'You do not belong to this company.');
    }
    if (membership.employee && membership.employee.status !== 'ACTIVE') {
      throw new AppError(403, 'This employee profile is inactive for the selected company.');
    }

    req.companyId = companyId;
    req.membership = membership;
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { requireCompany };
