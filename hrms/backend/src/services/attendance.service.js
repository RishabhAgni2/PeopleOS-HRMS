const { AppError } = require('../utils/errors');
const { createHash } = require('node:crypto');

function stableRequestHash(requestPayload) {
  return createHash('sha256').update(JSON.stringify(requestPayload)).digest('hex');
}

async function findPunchReplay(database, command) {
  const requestHash = stableRequestHash(command.requestPayload);
  const existing = await database.punchIdempotency.findUnique({
    where: {
      companyId_employeeId_operation_key: {
        companyId: command.companyId,
        employeeId: command.employeeId,
        operation: command.operation,
        key: command.key,
      },
    },
    include: { event: true },
  });

  if (!existing) return null;
  if (existing.requestHash !== requestHash) {
    throw new AppError(409, 'This idempotency key was already used with a different punch request.');
  }
  if (!existing.responseBody || !existing.responseStatus || !existing.event) {
    throw new AppError(409, 'This punch request is still being processed. Retry with the same key.');
  }

  return {
    attendance: existing.responseBody,
    statusCode: existing.responseStatus,
    eventId: existing.event.id,
    replayed: true,
  };
}

async function recordPunchIn(database, data) {
  const inserted = await database.attendance.createMany({ data: [data], skipDuplicates: true });
  if (inserted.count === 1) {
    const attendance = await database.attendance.findUnique({
      where: { employeeId_workDate: { employeeId: data.employeeId, workDate: data.workDate } },
    });
    return { attendance, created: true };
  }

  const existing = await database.attendance.findUnique({
    where: { employeeId_workDate: { employeeId: data.employeeId, workDate: data.workDate } },
  });
  if (!existing) throw new AppError(409, 'Attendance changed while this punch was being processed. Retry with the same key.');
  if (existing.checkIn || existing.checkOut) throw new AppError(409, 'You have already punched in for this workday.');
  if (existing.status !== 'PRESENT') {
    throw new AppError(409, 'This workday already has an attendance status. Contact your manager before punching in.');
  }

  const result = await database.attendance.updateMany({
    where: { id: existing.id, companyId: data.companyId, employeeId: data.employeeId, checkIn: null, checkOut: null, status: 'PRESENT' },
    data: {
      checkIn: data.checkIn,
      status: data.status,
      latitude: data.latitude,
      longitude: data.longitude,
      accuracyMeters: data.accuracyMeters,
    },
  });
  if (result.count !== 1) throw new AppError(409, 'Another punch request changed this attendance record. Retry with the same key.');

  const attendance = await database.attendance.findUnique({ where: { id: existing.id } });
  return { attendance, created: false };
}

async function recordPunchOut(database, attendanceId, companyId, employeeId, data) {
  const result = await database.attendance.updateMany({
    where: { id: attendanceId, companyId, employeeId, checkIn: { not: null }, checkOut: null },
    data,
  });
  if (result.count !== 1) throw new AppError(409, 'This attendance session has already been closed. Refresh the page.');
  return database.attendance.findUnique({ where: { id: attendanceId } });
}

async function runIdempotentPunch(database, command, performPunch) {
  const requestHash = stableRequestHash(command.requestPayload);

  try {
    return await database.$transaction(async (transaction) => {
      let idempotencyRecord;
      try {
        idempotencyRecord = await transaction.punchIdempotency.create({
          data: {
            companyId: command.companyId,
            employeeId: command.employeeId,
            operation: command.operation,
            key: command.key,
            requestHash,
          },
        });
      } catch (error) {
        if (error.code === 'P2002') error.isPunchIdempotencyConflict = true;
        throw error;
      }

      const result = await performPunch(transaction);
      const event = await transaction.punchEvent.create({
        data: {
          companyId: command.companyId,
          employeeId: command.employeeId,
          attendanceId: result.attendance.id,
          idempotencyId: idempotencyRecord.id,
          operation: command.operation,
          occurredAt: command.occurredAt,
          latitude: command.location.latitude,
          longitude: command.location.longitude,
          accuracyMeters: command.location.accuracyMeters,
        },
      });

      const responseBody = JSON.parse(JSON.stringify(result.attendance));
      await transaction.punchIdempotency.update({
        where: { id: idempotencyRecord.id },
        data: { responseStatus: result.statusCode, responseBody },
      });

      return {
        attendance: result.attendance,
        statusCode: result.statusCode,
        eventId: event.id,
        replayed: false,
      };
    });
  } catch (error) {
    if (!error.isPunchIdempotencyConflict) throw error;
    const replay = await findPunchReplay(database, command);
    if (!replay) throw error;
    return replay;
  }
}

module.exports = { recordPunchIn, recordPunchOut, findPunchReplay, runIdempotentPunch };
