const { AppError } = require('../utils/errors');

async function createAsset(database, input) {
  try {
    return await database.companyAsset.create({
      data: {
        companyId: input.companyId,
        assetCode: input.assetCode,
        name: input.name,
        category: input.category,
        serialNumber: input.serialNumber || null,
        notes: input.notes || null,
      },
    });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'An asset with this code or serial number already exists in this company.');
    throw error;
  }
}

async function assignAsset(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const employee = await transaction.employee.findFirst({
        where: { id: input.employeeId, companyId: input.companyId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!employee) throw new AppError(404, 'Active employee not found in this company.');

      const available = await transaction.companyAsset.updateMany({
        where: { id: input.assetId, companyId: input.companyId, status: 'AVAILABLE' },
        data: { status: 'ASSIGNED' },
      });
      if (available.count !== 1) throw new AppError(409, 'This asset is unavailable or already assigned.');

      const assignment = await transaction.assetAssignment.create({
        data: {
          companyId: input.companyId,
          assetId: input.assetId,
          employeeId: employee.id,
          activeAssetId: input.assetId,
          assignedByUserId: input.actorUserId,
          notes: input.notes || null,
        },
        include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
      });
      return assignment;
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'This asset has already been assigned. Reload and try again.');
    if (error.code === 'P2034') throw new AppError(409, 'This asset changed while it was being assigned. Reload and try again.');
    throw error;
  }
}

async function returnAsset(database, input) {
  try {
    return await database.$transaction(async (transaction) => {
      const assignment = await transaction.assetAssignment.findFirst({
        where: { id: input.assignmentId, companyId: input.companyId, returnedAt: null },
        select: { id: true, assetId: true },
      });
      if (!assignment) throw new AppError(404, 'Active asset assignment not found in this company.');

      const returnedAt = new Date();
      const updated = await transaction.assetAssignment.updateMany({
        where: { id: assignment.id, companyId: input.companyId, returnedAt: null },
        data: {
          activeAssetId: null,
          returnedAt,
          returnedByUserId: input.actorUserId,
          returnNotes: input.returnNotes || null,
        },
      });
      if (updated.count !== 1) throw new AppError(409, 'This asset was returned by another admin. Reload the page.');

      const available = await transaction.companyAsset.updateMany({
        where: { id: assignment.assetId, companyId: input.companyId, status: 'ASSIGNED' },
        data: { status: 'AVAILABLE' },
      });
      if (available.count !== 1) throw new AppError(409, 'Asset availability changed while it was being returned. Reload and try again.');

      return transaction.assetAssignment.findUnique({
        where: { id: assignment.id },
        include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
      });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2034') throw new AppError(409, 'Asset assignment changed while it was being returned. Reload and try again.');
    throw error;
  }
}

async function retireAsset(database, input) {
  const result = await database.companyAsset.updateMany({
    where: { id: input.assetId, companyId: input.companyId, status: 'AVAILABLE' },
    data: { status: 'RETIRED' },
  });
  if (result.count !== 1) throw new AppError(409, 'Only an available asset can be retired. Return it first if it is assigned.');
  return database.companyAsset.findFirst({ where: { id: input.assetId, companyId: input.companyId } });
}

module.exports = { createAsset, assignAsset, returnAsset, retireAsset };
