const { createHash, randomBytes } = require('crypto');
const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { assertManagerEligible, assertNoManagerCycle } = require('../services/employee.service');
const { parseCsv, importEmployees } = require('../services/employeeImport.service');
const employmentService = require('../services/employment.service');
const { dateForCompany } = require('../policies/attendance');
const { parseWorkDate } = require('../services/punchRequest.service');
const { AppError } = require('../utils/errors');
const { requireDate, requireInteger, requireOneOf, requireText } = require('../utils/validation');

async function listEmployees(req, res) {
  const page = req.query.page === undefined ? 1 : requireInteger(req.query.page, 'page', 1, 10000);
  const limit = req.query.limit === undefined ? 25 : requireInteger(req.query.limit, 'limit', 1, 100);
  const status = req.query.status === undefined
    ? (req.membership.role === 'EMPLOYEE' ? 'ALL' : 'ACTIVE')
    : requireOneOf(req.query.status, 'status', ['ACTIVE', 'INACTIVE', 'ALL']);
  const search = req.query.q === undefined || req.query.q === '' ? null : requireText(req.query.q, 'q', 100);
  const assignmentRole = req.query.assignmentRole === undefined
    ? null
    : requireOneOf(req.query.assignmentRole, 'assignmentRole', ['MANAGER', 'EMPLOYEE']);
  const where = { companyId: req.companyId };

  if (req.membership.role === 'EMPLOYEE') {
    where.id = req.membership.employeeId || 'no-linked-employee';
  }
  if (req.membership.role === 'MANAGER') {
    where.managerId = req.membership.employeeId || 'no-linked-manager';
  }
  if (status !== 'ALL') where.status = status;

  const filters = [];
  if (search) {
    filters.push({
      OR: ['firstName', 'lastName', 'employeeCode', 'workEmail'].map((field) => ({
        [field]: { contains: search, mode: 'insensitive' },
      })),
    });
  }
  if (req.query.departmentId) {
    const departmentId = requireText(req.query.departmentId, 'departmentId', 100);
    const department = await prisma.department.findFirst({
      where: { id: departmentId, companyId: req.companyId },
      select: { id: true },
    });
    if (!department) throw new AppError(400, 'The selected department does not belong to this company.');
    where.departmentId = department.id;
  }
  if (assignmentRole) {
    if (req.membership.role !== 'ADMIN') throw new AppError(403, 'Only admins can filter employee roles.');
    const now = new Date();
    filters.push({
      OR: [
        { membership: { is: { companyId: req.companyId, role: assignmentRole } } },
        { invites: { some: { companyId: req.companyId, role: assignmentRole, usedAt: null, expiresAt: { gt: now } } } },
      ],
    });
  }
  if (filters.length) where.AND = filters;

  const [employees, total] = await Promise.all([
    prisma.employee.findMany({
      where,
      include: {
        department: true,
        shift: true,
        ...(req.membership.role === 'ADMIN' ? {
          employmentPeriods: {
            orderBy: { startDate: 'desc' },
            select: { id: true, startDate: true, endDate: true, startReason: true, endReason: true },
          },
        } : {}),
      },
      orderBy: [{ firstName: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.employee.count({ where }),
  ]);

  const employeeIds = employees.map(({ id }) => id);
  const managerIds = [...new Set(employees.map(({ managerId }) => managerId).filter(Boolean))];
  const [memberships, pendingInvites] = employeeIds.length
    ? await Promise.all([
      prisma.membership.findMany({
        where: { companyId: req.companyId, employeeId: { in: employeeIds } },
        select: { employeeId: true, role: true },
      }),
      prisma.employeeInvite.findMany({
        where: { companyId: req.companyId, employeeId: { in: employeeIds }, usedAt: null, expiresAt: { gt: new Date() } },
        select: { employeeId: true, role: true },
      }),
    ])
    : [[], []];
  const managers = managerIds.length
    ? await prisma.employee.findMany({
      where: { companyId: req.companyId, id: { in: managerIds } },
      select: { id: true, firstName: true, lastName: true },
    })
    : [];
  const membershipRoles = new Map(memberships.map(({ employeeId, role }) => [employeeId, role]));
  const inviteRoles = new Map(pendingInvites.map(({ employeeId, role }) => [employeeId, role]));
  const managerRecords = new Map(managers.map((manager) => [manager.id, manager]));

  res.json({
    data: employees.map((employee) => {
      const manager = managerRecords.get(employee.managerId);
      return {
        ...employee,
        managerId: manager ? manager.id : null,
        manager: manager ? { firstName: manager.firstName, lastName: manager.lastName } : null,
        assignmentRole: membershipRoles.get(employee.id) || inviteRoles.get(employee.id) || 'EMPLOYEE',
      };
    }),
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

async function createEmployee(req, res) {
  const role = req.body.role ? requireOneOf(req.body.role, 'role', ['EMPLOYEE', 'MANAGER']) : 'EMPLOYEE';
  const firstName = requireText(req.body.firstName, 'firstName', 60);
  const lastName = requireText(req.body.lastName, 'lastName', 60);
  const employeeCode = requireText(req.body.employeeCode, 'employeeCode', 32);
  const workEmail = req.body.workEmail ? requireText(req.body.workEmail, 'workEmail', 254) : null;
  const phone = req.body.phone ? requireText(req.body.phone, 'phone', 32) : null;
  const departmentId = req.body.departmentId ? requireText(req.body.departmentId, 'departmentId', 100) : null;
  const managerId = req.body.managerId ? requireText(req.body.managerId, 'managerId', 100) : null;
  const shiftId = req.body.shiftId ? requireText(req.body.shiftId, 'shiftId', 100) : null;
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const joiningDate = req.body.joiningDate
    ? requireDate(req.body.joiningDate, 'joiningDate')
    : dateForCompany(new Date(), company.timezone);

  if (workEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) {
    throw new AppError(400, 'workEmail must be a valid email address.');
  }

  if (departmentId) {
    const department = await prisma.department.findFirst({ where: { id: departmentId, companyId: req.companyId } });
    if (!department) throw new AppError(400, 'The selected department does not belong to this company.');
  }
  if (shiftId) {
    const shift = await prisma.shift.findFirst({ where: { id: shiftId, companyId: req.companyId } });
    if (!shift) throw new AppError(400, 'The selected shift does not belong to this company.');
  }

  const locationIds = req.body.locationIds === undefined ? [] : req.body.locationIds;
  if (!Array.isArray(locationIds) || locationIds.length > 50 || locationIds.some((id) => typeof id !== 'string')) {
    throw new AppError(400, 'locationIds must be an array of up to 50 location IDs.');
  }
  const uniqueLocationIds = [...new Set(locationIds.map((id) => requireText(id, 'locationId', 100)))];
  const locations = await prisma.workLocation.findMany({
    where: { id: { in: uniqueLocationIds }, companyId: req.companyId, active: true },
    select: { id: true },
  });
  if (locations.length !== uniqueLocationIds.length) {
    throw new AppError(400, 'A selected location is invalid or inactive.');
  }

  const inviteCode = randomBytes(24).toString('base64url');
  const createRecord = async (transaction) => {
    if (managerId) await assertManagerEligible(transaction, req.companyId, managerId);
    const created = await transaction.employee.create({
      data: {
        companyId: req.companyId,
        firstName,
        lastName,
        employeeCode,
        workEmail,
        phone,
        departmentId,
        managerId,
        shiftId,
        joiningDate,
      },
    });

    await transaction.employmentPeriod.create({
      data: {
        companyId: req.companyId,
        employeeId: created.id,
        activeEmployeeId: created.id,
        startDate: joiningDate,
        startReason: 'HIRE',
        startedByUserId: req.user.id,
      },
    });

    await transaction.employeeInvite.create({
      data: {
        companyId: req.companyId,
        employeeId: created.id,
        codeHash: createHash('sha256').update(inviteCode).digest('hex'),
        role,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    if (locations.length) {
      await transaction.employeeLocation.createMany({
        data: locations.map(({ id }) => ({ employeeId: created.id, locationId: id })),
      });
    }

    return created;
  };
  let employee;
  try {
    employee = managerId
      ? await prisma.$transaction(createRecord, { isolationLevel: 'Serializable' })
      : await prisma.$transaction(createRecord);
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'The manager role changed during employee creation. Reload and try again.');
    throw error;
  }

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'employee.created',
    entity: 'Employee',
    entityId: employee.id,
    metadata: { role, departmentId: employee.departmentId, managerId: employee.managerId, shiftId: employee.shiftId, locationCount: locations.length },
  });

  res.status(201).json({ employee, inviteCode, expiresInDays: 7 });
}

async function claimInvitation(req, res) {
  const companySlug = requireText(req.body.companySlug, 'companySlug', 40);
  const inviteCode = requireText(req.body.code, 'code', 100);
  const company = await prisma.company.findUnique({ where: { slug: companySlug } });
  if (!company) throw new AppError(404, 'Company not found.');

  const codeHash = createHash('sha256').update(inviteCode).digest('hex');
  const invitation = await prisma.employeeInvite.findFirst({
    where: {
      companyId: company.id,
      employee: { is: { companyId: company.id, status: 'ACTIVE' } },
      codeHash,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  if (!invitation) throw new AppError(400, 'Invitation is invalid, expired, or already used.');

  const existingMembership = await prisma.membership.findUnique({
    where: { companyId_userId: { companyId: company.id, userId: req.user.id } },
  });
  if (existingMembership) throw new AppError(409, 'This account already belongs to the company.');

  const membership = await prisma.$transaction(async (transaction) => {
    const claim = await transaction.employeeInvite.updateMany({
      where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claim.count !== 1) throw new AppError(409, 'This invitation has already been claimed.');

    return transaction.membership.create({
      data: {
        companyId: company.id,
        userId: req.user.id,
        employeeId: invitation.employeeId,
        role: invitation.role,
      },
    });
  });

  await recordAuditEvent({ companyId: company.id, actorId: req.user.id, action: 'employee.invitation.claimed', entity: 'Membership', entityId: membership.id });
  res.json({ ok: true, role: membership.role, employeeId: membership.employeeId });
}

async function updateEmployeeStatus(req, res) {
  const status = requireOneOf(req.body.status, 'status', ['ACTIVE', 'INACTIVE']);
  const employee = await prisma.employee.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
  if (!employee) throw new AppError(404, 'Employee not found.');
  if (employee.id === req.membership.employeeId) throw new AppError(403, 'You cannot change your own employment status.');
  if (employee.status === status) return res.json(employee);
  if (status === 'INACTIVE') {
    throw new AppError(409, 'Use the formal offboarding workflow to deactivate an employee and preserve the exit checklist.');
  }
  throw new AppError(409, 'Use the formal rehire workflow to reactivate an employee and record a new employment period.');
}

async function rehireEmployee(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId }, select: { timezone: true } });
  const startDate = parseWorkDate(req.body.startDate);
  const today = dateForCompany(new Date(), company.timezone);
  if (startDate > today) throw new AppError(400, 'Rehire start date cannot be in the future.');
  const role = req.body.role === undefined ? undefined : requireOneOf(req.body.role, 'role', ['EMPLOYEE', 'MANAGER']);
  const inviteCode = randomBytes(24).toString('base64url');
  const result = await employmentService.rehireEmployee(prisma, {
    companyId: req.companyId,
    employeeId: requireText(req.params.id, 'employeeId', 100),
    startDate,
    reason: requireText(req.body.reason, 'reason', 500),
    role,
    inviteCode,
    now: new Date(),
    actorUserId: req.user.id,
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'employee.rehired',
    entity: 'EmploymentPeriod',
    entityId: result.employmentPeriodId,
    metadata: { employeeId: result.employee.id, startDate: req.body.startDate, role: result.role },
  });
  res.json(result);
}

async function updateEmployee(req, res) {
  const allowedFields = new Set(['firstName', 'lastName', 'workEmail', 'phone', 'departmentId', 'managerId', 'shiftId', 'joiningDate', 'locationIds']);
  const submittedFields = Object.keys(req.body || {});
  if (!submittedFields.length || submittedFields.some((field) => !allowedFields.has(field))) {
    throw new AppError(400, 'Provide one or more supported employee profile fields.');
  }

  const employee = await prisma.employee.findFirst({
    where: { id: req.params.id, companyId: req.companyId },
    select: { id: true, managerId: true, status: true },
  });
  if (!employee) throw new AppError(404, 'Employee not found.');

  const data = {};
  for (const field of ['firstName', 'lastName']) {
    if (req.body[field] !== undefined) data[field] = requireText(req.body[field], field, 60);
  }
  if (req.body.workEmail !== undefined) {
    if (req.body.workEmail === null || req.body.workEmail === '') data.workEmail = null;
    else {
      const email = requireText(req.body.workEmail, 'workEmail', 254);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'workEmail must be a valid email address.');
      data.workEmail = email;
    }
  }
  if (req.body.phone !== undefined) {
    data.phone = req.body.phone === null || req.body.phone === '' ? null : requireText(req.body.phone, 'phone', 32);
  }
  for (const field of ['departmentId', 'shiftId']) {
    if (req.body[field] === undefined) continue;
    if (req.body[field] === null || req.body[field] === '') {
      data[field] = null;
      continue;
    }
    const recordId = requireText(req.body[field], field, 100);
    const model = field === 'departmentId' ? prisma.department : prisma.shift;
    const record = await model.findFirst({ where: { id: recordId, companyId: req.companyId }, select: { id: true } });
    if (!record) throw new AppError(400, `The selected ${field} does not belong to this company.`);
    data[field] = record.id;
  }
  if (req.body.managerId !== undefined) {
    if (req.body.managerId === null || req.body.managerId === '') data.managerId = null;
    else {
      const managerId = requireText(req.body.managerId, 'managerId', 100);
      data.managerId = managerId;
    }
  }
  if (req.body.joiningDate !== undefined) {
    data.joiningDate = req.body.joiningDate === null || req.body.joiningDate === ''
      ? null
      : requireDate(req.body.joiningDate, 'joiningDate');
  }

  let locations;
  if (req.body.locationIds !== undefined) {
    const locationIds = req.body.locationIds;
    if (!Array.isArray(locationIds) || locationIds.length > 50 || locationIds.some((id) => typeof id !== 'string')) {
      throw new AppError(400, 'locationIds must be an array of up to 50 location IDs.');
    }
    const uniqueLocationIds = [...new Set(locationIds)];
    locations = await prisma.workLocation.findMany({
      where: { id: { in: uniqueLocationIds }, companyId: req.companyId, active: true },
      select: { id: true },
    });
    if (locations.length !== uniqueLocationIds.length) throw new AppError(400, 'A selected location is invalid or inactive.');
  }

  const saveProfile = async (transaction) => {
    if (Object.hasOwn(data, 'joiningDate')) {
      if (!data.joiningDate || employee.status !== 'ACTIVE') {
        throw new AppError(400, 'An active employee joining date is required and cannot be cleared.');
      }
      const [activePeriod, previousPeriod] = await Promise.all([
        transaction.employmentPeriod.findFirst({
          where: { companyId: req.companyId, employeeId: employee.id, activeEmployeeId: employee.id },
          select: { id: true },
        }),
        transaction.employmentPeriod.findFirst({
          where: { companyId: req.companyId, employeeId: employee.id, endDate: { not: null } },
          orderBy: { endDate: 'desc' },
          select: { endDate: true },
        }),
      ]);
      if (!activePeriod) throw new AppError(409, 'The employee has no active employment period. Review their employment history before changing the joining date.');
      if (previousPeriod && data.joiningDate <= previousPeriod.endDate) {
        throw new AppError(400, 'The current joining date must be after the previous employment period.');
      }
      const periodUpdate = await transaction.employmentPeriod.updateMany({
        where: { id: activePeriod.id, activeEmployeeId: employee.id, endDate: null },
        data: { startDate: data.joiningDate },
      });
      if (periodUpdate.count !== 1) throw new AppError(409, 'The employment period changed during this update. Reload and try again.');
    }
    if (Object.hasOwn(data, 'managerId') && data.managerId) {
      await assertManagerEligible(transaction, req.companyId, data.managerId);
      await assertNoManagerCycle(transaction, req.companyId, employee.id, data.managerId);
    }
    const saved = await transaction.employee.update({ where: { id: employee.id }, data });
    if (locations) {
      await transaction.employeeLocation.deleteMany({ where: { employeeId: employee.id } });
      if (locations.length) {
        await transaction.employeeLocation.createMany({
          data: locations.map(({ id }) => ({ employeeId: employee.id, locationId: id })),
        });
      }
    }
    return saved;
  };

  let updated;
  try {
    updated = Object.hasOwn(data, 'managerId')
      ? await prisma.$transaction(saveProfile, { isolationLevel: 'Serializable' })
      : await prisma.$transaction(saveProfile);
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'The reporting hierarchy changed during this update. Reload and try again.');
    throw error;
  }
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'employee.profile.updated',
    entity: 'Employee',
    entityId: employee.id,
    metadata: { fields: [...Object.keys(data), ...(locations ? ['locations'] : [])] },
  });
  res.json(updated);
}

async function updateEmployeeRole(req, res) {
  const role = requireOneOf(req.body.role, 'role', ['EMPLOYEE', 'MANAGER']);
  const employee = await prisma.employee.findFirst({
    where: { id: req.params.id, companyId: req.companyId },
    select: { id: true },
  });
  if (!employee) throw new AppError(404, 'Employee not found.');
  if (employee.id === req.membership.employeeId) throw new AppError(403, 'You cannot change your own company role.');
  try {
    await prisma.$transaction(async (transaction) => {
      const [employeeMembership, pendingInvite] = await Promise.all([
        transaction.membership.findFirst({ where: { employeeId: employee.id, companyId: req.companyId }, select: { id: true, role: true } }),
        transaction.employeeInvite.findFirst({
          where: { employeeId: employee.id, companyId: req.companyId, usedAt: null },
        }),
      ]);
      if (!employeeMembership && !pendingInvite) {
        throw new AppError(409, 'This employee has no active membership or unclaimed invitation to update.');
      }
      if (employeeMembership?.role === 'ADMIN') {
        throw new AppError(403, 'Company administrator access cannot be changed from an employee profile.');
      }
      if (employeeMembership?.role === 'MANAGER' && role === 'EMPLOYEE') {
        const reportCount = await transaction.employee.count({ where: { companyId: req.companyId, managerId: employee.id } });
        if (reportCount > 0) throw new AppError(409, 'Reassign this manager’s reports before changing their role.');
      }
      if (employeeMembership) {
        await transaction.membership.update({ where: { id: employeeMembership.id }, data: { role } });
      }
      if (pendingInvite) {
        await transaction.employeeInvite.update({ where: { id: pendingInvite.id }, data: { role } });
      }
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'The employee reporting or role data changed during this update. Reload and try again.');
    throw error;
  }

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'employee.role.updated', entity: 'Employee', entityId: employee.id, metadata: { role } });
  res.json({ employeeId: employee.id, role });
}

async function listInvitations(req, res) {
  const page = req.query.page === undefined ? 1 : requireInteger(req.query.page, 'page', 1, 10000);
  const limit = req.query.limit === undefined ? 25 : requireInteger(req.query.limit, 'limit', 1, 100);
  const status = req.query.status === undefined ? 'PENDING' : requireOneOf(req.query.status, 'status', ['PENDING', 'EXPIRED', 'CLAIMED', 'ALL']);
  const now = new Date();
  const where = { companyId: req.companyId, employee: { is: { companyId: req.companyId } } };
  if (status === 'PENDING') Object.assign(where, { usedAt: null, expiresAt: { gt: now } });
  if (status === 'EXPIRED') Object.assign(where, { usedAt: null, expiresAt: { lte: now } });
  if (status === 'CLAIMED') where.usedAt = { not: null };

  const [invitations, total] = await Promise.all([
    prisma.employeeInvite.findMany({
      where,
      select: {
        id: true,
        employeeId: true,
        role: true,
        expiresAt: true,
        usedAt: true,
        createdAt: true,
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.employeeInvite.count({ where }),
  ]);

  res.json({ data: invitations, meta: { page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function regenerateInvitation(req, res) {
  const invitation = await prisma.employeeInvite.findFirst({
    where: { id: req.params.invitationId, companyId: req.companyId },
  });
  if (!invitation) throw new AppError(404, 'Invitation not found.');
  if (invitation.usedAt) throw new AppError(409, 'A claimed invitation cannot be regenerated.');

  const inviteCode = randomBytes(24).toString('base64url');
  const updated = await prisma.employeeInvite.updateMany({
    where: { id: invitation.id, companyId: req.companyId, usedAt: null },
    data: {
      codeHash: createHash('sha256').update(inviteCode).digest('hex'),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  if (updated.count !== 1) throw new AppError(409, 'This invitation was claimed while it was being regenerated.');

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'employee.invitation.regenerated', entity: 'EmployeeInvite', entityId: invitation.id });
  res.json({ inviteCode, expiresInDays: 7 });
}

async function revokeInvitation(req, res) {
  const invitation = await prisma.employeeInvite.findFirst({
    where: { id: req.params.invitationId, companyId: req.companyId },
  });
  if (!invitation) throw new AppError(404, 'Invitation not found.');
  const result = await prisma.employeeInvite.updateMany({
    where: { id: invitation.id, companyId: req.companyId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date() },
  });
  if (result.count !== 1) throw new AppError(409, 'Only an unclaimed, unexpired invitation can be revoked.');

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'employee.invitation.revoked', entity: 'EmployeeInvite', entityId: invitation.id });
  res.json({ ok: true });
}

async function assignLocations(req, res) {
  const locationIds = req.body.locationIds;
  if (!Array.isArray(locationIds) || locationIds.length > 50 || locationIds.some((id) => typeof id !== 'string')) {
    throw new AppError(400, 'locationIds must be an array of up to 50 location IDs.');
  }
  const uniqueLocationIds = [...new Set(locationIds.map((id) => requireText(id, 'locationId', 100)))];

  const employee = await prisma.employee.findFirst({ where: { id: req.params.id, companyId: req.companyId } });
  if (!employee) throw new AppError(404, 'Employee not found.');

  const locations = await prisma.workLocation.findMany({
    where: { id: { in: uniqueLocationIds }, companyId: req.companyId, active: true },
    select: { id: true },
  });
  if (locations.length !== uniqueLocationIds.length) {
    throw new AppError(400, 'A selected location is invalid or inactive.');
  }

  await prisma.$transaction(async (transaction) => {
    await transaction.employeeLocation.deleteMany({ where: { employeeId: employee.id } });
    if (locations.length) {
      await transaction.employeeLocation.createMany({
        data: locations.map(({ id }) => ({ employeeId: employee.id, locationId: id })),
      });
    }
  });

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'employee.locations.updated',
    entity: 'Employee',
    entityId: employee.id,
    metadata: { locationIds: locations.map(({ id }) => id) },
  });

  res.json({ employeeId: employee.id, locationIds: locations.map(({ id }) => id) });
}

async function getEmployeeLocations(req, res) {
  const employee = await prisma.employee.findFirst({
    where: { id: req.params.id, companyId: req.companyId },
    select: { id: true, managerId: true },
  });
  if (!employee) throw new AppError(404, 'Employee not found.');
  if (req.membership.role === 'EMPLOYEE' && employee.id !== req.membership.employeeId) {
    throw new AppError(403, 'You can only view your own work locations.');
  }
  if (req.membership.role === 'MANAGER'
    && employee.id !== req.membership.employeeId
    && employee.managerId !== req.membership.employeeId) {
    throw new AppError(403, 'This employee is outside your reporting scope.');
  }

  const assignments = await prisma.employeeLocation.findMany({
    where: { employeeId: employee.id, location: { companyId: req.companyId } },
    select: { locationId: true },
  });
  res.json(assignments.map(({ locationId }) => locationId));
}

async function importEmployeeCsv(req, res) {
  if (typeof req.body.csv !== 'string') throw new AppError(400, 'Send CSV text in the csv field.');
  const rows = parseCsv(req.body.csv);
  const imported = await importEmployees(req.companyId, rows, req.user.id);
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'employee.bulk_imported',
    entity: 'Employee',
    metadata: { count: imported.length },
  });
  res.status(201).json({
    importedCount: imported.length,
    invitations: imported.map(({ inviteCode, ...employee }) => ({ ...employee, inviteCode })),
    message: 'Save these one-time invite codes now. They are shown only in this response and expire in seven days.',
  });
}

module.exports = {
  listEmployees,
  createEmployee,
  claimInvitation,
  updateEmployee,
  updateEmployeeRole,
  updateEmployeeStatus,
  rehireEmployee,
  listInvitations,
  regenerateInvitation,
  revokeInvitation,
  assignLocations,
  getEmployeeLocations,
  importEmployeeCsv,
};
