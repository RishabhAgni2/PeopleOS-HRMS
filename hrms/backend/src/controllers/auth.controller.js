const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireText, requireTimezone } = require('../utils/validation');

async function getCurrentUser(req, res) {
  const memberships = await prisma.membership.findMany({
    where: {
      userId: req.user.id,
    },
    include: { company: true, employee: true },
  });

  res.json({
    user: req.user,
    companies: memberships
      .filter(({ companyId, employee }) => !employee || (employee.companyId === companyId && employee.status === 'ACTIVE'))
      .map(({ company, role, employeeId }) => ({
        id: company.id,
        name: company.name,
        slug: company.slug,
        role,
        employeeId,
      })),
  });
}

async function createCompany(req, res) {
  const name = requireText(req.body.companyName, 'companyName', 100);
  const slug = requireText(req.body.slug, 'slug', 40);
  const timezone = requireTimezone(req.body.timezone);

  if (!/^[a-z0-9-]{3,40}$/.test(slug)) {
    throw new AppError(400, 'Company URL name must use lowercase letters, numbers, and hyphens.');
  }

  const existing = await prisma.company.findUnique({ where: { slug } });
  if (existing) throw new AppError(409, 'That company URL name is already taken.');

  let result;
  try {
    result = await prisma.$transaction(async (transaction) => {
      const company = await transaction.company.create({
        data: { name, slug, timezone },
      });

      await transaction.membership.create({
        data: {
          companyId: company.id,
          userId: req.user.id,
          role: 'ADMIN',
        },
      });

      return company;
    });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'That company URL name is already taken.');
    throw error;
  }

  await recordAuditEvent({
    companyId: result.id,
    actorId: req.user.id,
    action: 'company.created',
    entity: 'Company',
    entityId: result.id,
  });

  res.status(201).json({ company: result, role: 'ADMIN' });
}

module.exports = { getCurrentUser, createCompany };
