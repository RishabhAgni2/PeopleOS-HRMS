const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const assetService = require('../services/asset.service');
const { AppError } = require('../utils/errors');
const { requireInteger, requireOneOf, requireText } = require('../utils/validation');

function optionalText(value, field, maxLength = 500) {
  if (value === undefined || value === null || value === '') return undefined;
  return requireText(value, field, maxLength);
}

async function listAssets(req, res) {
  const page = requireInteger(req.query.page === undefined ? '1' : req.query.page, 'page', 1, 1000000);
  const limit = requireInteger(req.query.limit === undefined ? '25' : req.query.limit, 'limit', 1, 100);
  const status = req.query.status === undefined ? 'ALL' : requireOneOf(req.query.status, 'status', ['ALL', 'AVAILABLE', 'ASSIGNED', 'RETIRED']);
  const query = optionalText(req.query.q, 'q', 100);
  const where = {
    companyId: req.companyId,
    ...(status === 'ALL' ? {} : { status }),
    ...(query ? { OR: [
      { assetCode: { contains: query, mode: 'insensitive' } },
      { name: { contains: query, mode: 'insensitive' } },
      { category: { contains: query, mode: 'insensitive' } },
      { serialNumber: { contains: query, mode: 'insensitive' } },
    ] } : {}),
  };

  if (req.membership.role !== 'ADMIN') {
    const employeeId = req.membership.employeeId;
    if (!employeeId) throw new AppError(403, 'An employee profile is required to view assigned assets.');
    where.assignments = req.membership.role === 'MANAGER'
      ? { some: { returnedAt: null, employee: { is: { OR: [{ id: employeeId }, { managerId: employeeId }] } } } }
      : { some: { returnedAt: null, employeeId } };
  }

  const [total, assets] = await Promise.all([
    prisma.companyAsset.count({ where }),
    prisma.companyAsset.findMany({
      where,
      include: {
        assignments: {
          orderBy: { assignedAt: 'desc' },
          take: 5,
          include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
        },
      },
      orderBy: [{ status: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ data: assets, meta: { page, limit, total, pageCount: Math.ceil(total / limit) } });
}

async function createAsset(req, res) {
  const asset = await assetService.createAsset(prisma, {
    companyId: req.companyId,
    assetCode: requireText(req.body.assetCode, 'assetCode', 60),
    name: requireText(req.body.name, 'name', 120),
    category: requireText(req.body.category, 'category', 60),
    serialNumber: optionalText(req.body.serialNumber, 'serialNumber', 120),
    notes: optionalText(req.body.notes, 'notes'),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'asset.created',
    entity: 'CompanyAsset',
    entityId: asset.id,
    metadata: { assetCode: asset.assetCode, category: asset.category },
  });
  res.status(201).json(asset);
}

async function assignAsset(req, res) {
  const assignment = await assetService.assignAsset(prisma, {
    companyId: req.companyId,
    assetId: requireText(req.params.assetId, 'assetId', 100),
    employeeId: requireText(req.body.employeeId, 'employeeId', 100),
    notes: optionalText(req.body.notes, 'notes'),
    actorUserId: req.user.id,
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'asset.assigned',
    entity: 'AssetAssignment',
    entityId: assignment.id,
    metadata: { assetId: assignment.assetId, employeeId: assignment.employeeId },
  });
  res.status(201).json(assignment);
}

async function returnAsset(req, res) {
  const assignment = await assetService.returnAsset(prisma, {
    companyId: req.companyId,
    assignmentId: requireText(req.params.assignmentId, 'assignmentId', 100),
    returnNotes: optionalText(req.body.returnNotes, 'returnNotes'),
    actorUserId: req.user.id,
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'asset.returned',
    entity: 'AssetAssignment',
    entityId: assignment.id,
    metadata: { assetId: assignment.assetId, employeeId: assignment.employeeId },
  });
  res.json(assignment);
}

async function retireAsset(req, res) {
  const asset = await assetService.retireAsset(prisma, {
    companyId: req.companyId,
    assetId: requireText(req.params.assetId, 'assetId', 100),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'asset.retired',
    entity: 'CompanyAsset',
    entityId: asset.id,
    metadata: { assetCode: asset.assetCode },
  });
  res.json(asset);
}

module.exports = { listAssets, createAsset, assignAsset, returnAsset, retireAsset };
