const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireNumber, requireOneOf, requireText } = require('../utils/validation');
const { dateForCompany, workDateForPunch, dateAtShiftTime, getShiftMinutes, monthRangeForCompany } = require('../policies/attendance');
const { recordPunchIn, recordPunchOut, findPunchReplay, runIdempotentPunch } = require('../services/attendance.service');
const { createNotification, createNotifications } = require('../services/notification.service');

function distanceMeters(lat1, lon1, lat2, lon2) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDifference = radians(lat2 - lat1);
  const longitudeDifference = radians(lon2 - lon1);
  const arc = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(longitudeDifference / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function validatePunchLocation(body, policy) {
  const latitude = requireNumber(body.latitude, 'latitude', -90, 90);
  const longitude = requireNumber(body.longitude, 'longitude', -180, 180);
  const maxAccuracy = Number(process.env.MAX_PUNCH_ACCURACY_METERS || 100);
  if (!Number.isFinite(maxAccuracy) || maxAccuracy <= 0) {
    throw new AppError(500, 'Attendance GPS accuracy configuration is invalid.');
  }
  const accuracyMeters = body.accuracyMeters === undefined
    ? undefined
    : requireNumber(body.accuracyMeters, 'accuracyMeters', 0, maxAccuracy);

  if (policy.requireSelfie) {
    throw new AppError(400, 'Selfie attendance is required by company policy, but selfie upload is not enabled.');
  }
  if (policy.requireLocation && accuracyMeters === undefined) {
    throw new AppError(400, 'GPS accuracy is required by company policy.');
  }

  return { latitude, longitude, accuracyMeters };
}

function requestedLocationId(body) {
  return body.locationId === undefined ? undefined : requireText(body.locationId, 'locationId', 100);
}

function requireIdempotencyKey(req) {
  return requireText(req.get('Idempotency-Key'), 'Idempotency-Key', 128);
}

function punchRequestPayload(location, locationId, clientOccurredAt) {
  const requestTime = clientOccurredAt === undefined
    ? undefined
    : parseClientTimestamp(clientOccurredAt, 'clientOccurredAt');
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    accuracyMeters: location.accuracyMeters ?? null,
    locationId: locationId ?? null,
    ...(requestTime ? { clientOccurredAt: requestTime } : {}),
  };
}

function parseClientTimestamp(value, field) {
  const timestamp = requireText(value, field, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(timestamp)) {
    throw new AppError(400, `${field} must be an ISO timestamp with an explicit time zone.`);
  }
  const date = new Date(timestamp);
  const localDate = new Date(`${timestamp.slice(0, 19)}Z`);
  if (Number.isNaN(date.getTime()) || localDate.toISOString().slice(0, 19) !== timestamp.slice(0, 19)) {
    throw new AppError(400, `${field} must be a real calendar timestamp.`);
  }
  return timestamp;
}

function parseOfflineTimestamp(value, now, index) {
  const field = `events[${index}].occurredAt`;
  const timestamp = parseClientTimestamp(value, field);
  const date = new Date(timestamp);
  if (date.getTime() < now.getTime() - 36 * 60 * 60_000) {
    throw new AppError(400, `${field} is older than the 36-hour offline sync window. Submit a correction request instead.`);
  }
  if (date.getTime() > now.getTime() + 5 * 60_000) {
    throw new AppError(400, `${field} cannot be more than five minutes in the future.`);
  }
  return date;
}

function parseOfflineEvent(event, index, now) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new AppError(400, `events[${index}] must be an object.`);
  }
  const operation = requireOneOf(event.operation, `events[${index}].operation`, ['PUNCH_IN', 'PUNCH_OUT']);
  const key = requireText(event.idempotencyKey, `events[${index}].idempotencyKey`, 128);
  const occurredAt = parseOfflineTimestamp(event.occurredAt, now, index);
  if (event.clientOccurredAt !== undefined && event.clientOccurredAt !== event.occurredAt) {
    throw new AppError(400, `events[${index}].clientOccurredAt must match occurredAt.`);
  }
  return {
    index,
    operation,
    key,
    occurredAt,
    body: event,
  };
}

function offlineResultMessage(error) {
  if (error.statusCode && error.statusCode < 500) return error.message;
  return 'This punch could not be synced yet. It will be retried while it remains in the offline queue.';
}

async function notifyOfflineAttendanceReview(transaction, companyId, employee, workDate) {
  const body = `${employee.firstName} ${employee.lastName} has an offline attendance punch for ${workDate.toISOString().slice(0, 10)} that needs review.`;
  const managerUserId = employee.manager?.membership?.userId;
  if (managerUserId) {
    await createNotification(transaction, {
      companyId,
      userId: managerUserId,
      title: 'Offline attendance needs review',
      body,
    });
    return;
  }

  const admins = await transaction.membership.findMany({
    where: { companyId, role: 'ADMIN' },
    select: { userId: true },
  });
  await createNotifications(transaction, admins.map(({ userId }) => ({
    companyId,
    userId,
    title: 'Offline attendance needs review',
    body,
  })));
}

function sendPunchResult(res, result) {
  return res.status(result.statusCode).json(result.attendance);
}

function isAtAssignedLocation(punch, locations, requestedLocationId) {
  return locations.some(({ locationId, location }) => (
    location.active
    && (!requestedLocationId || requestedLocationId === locationId)
    && distanceMeters(punch.latitude, punch.longitude, location.latitude, location.longitude) <= location.radiusMeters
  ));
}

async function getToday(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const employee = await prisma.employee.findFirstOrThrow({
    where: { id: req.membership.employeeId, companyId: req.companyId, status: 'ACTIVE' },
    include: { shift: true, department: true },
  });
  const workDate = workDateForPunch(new Date(), company.timezone, employee.shift);
  const attendance = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId: req.membership.employeeId, workDate } },
  });

  res.json({ date: workDate.toISOString().slice(0, 10), attendance, employee });
}

async function punchIn(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');

  const [company, employee] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: req.companyId } }),
    prisma.employee.findFirstOrThrow({
      where: { id: employeeId, companyId: req.companyId, status: 'ACTIVE' },
      include: {
        shift: true,
        locations: { where: { location: { companyId: req.companyId, active: true } }, include: { location: true } },
      },
    }),
  ]);

  const policy = company.policyJson || {};
  const location = validatePunchLocation(req.body, policy);
  const locationId = requestedLocationId(req.body);
  if (policy.requireLocation && !isAtAssignedLocation(location, employee.locations, locationId)) {
    throw new AppError(400, 'You are outside your assigned work location.');
  }

  const now = new Date();
  const workDate = workDateForPunch(now, company.timezone, employee.shift);
  const shiftStart = employee.shift ? employee.shift.startTime : '09:00';
  const gracePeriod = Number(policy.graceMinutes ?? 10);
  const lateAfter = dateAtShiftTime(workDate, shiftStart, company.timezone).getTime() + gracePeriod * 60_000;
  const status = now.getTime() > lateAfter ? 'LATE' : 'PRESENT';
  const command = {
    companyId: req.companyId,
    employeeId,
    operation: 'PUNCH_IN',
    key: requireIdempotencyKey(req),
    requestPayload: punchRequestPayload(location, locationId, req.body.clientOccurredAt),
    occurredAt: now,
    location,
  };
  const replay = await findPunchReplay(prisma, command);
  if (replay) return sendPunchResult(res, replay);

  const result = await runIdempotentPunch(prisma, command, async (transaction) => {
    const punch = await recordPunchIn(transaction, {
      companyId: req.companyId,
      employeeId,
      workDate,
      checkIn: now,
      status,
      ...location,
    });
    return { attendance: punch.attendance, statusCode: punch.created ? 201 : 200 };
  });

  if (!result.replayed) {
    await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'attendance.punched_in', entity: 'PunchEvent', entityId: result.eventId });
  }
  return sendPunchResult(res, result);
}

async function punchOut(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');

  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const policy = company.policyJson || {};
  const location = validatePunchLocation(req.body, policy);
  const locationId = requestedLocationId(req.body);
  const now = new Date();
  const command = {
    companyId: req.companyId,
    employeeId,
    operation: 'PUNCH_OUT',
    key: requireIdempotencyKey(req),
    requestPayload: punchRequestPayload(location, locationId, req.body.clientOccurredAt),
    occurredAt: now,
    location,
  };
  const replay = await findPunchReplay(prisma, command);
  if (replay) return sendPunchResult(res, replay);

  const today = dateForCompany(new Date(), company.timezone);
  const openAttendance = await prisma.attendance.findFirst({
    where: {
      companyId: req.companyId,
      employeeId,
      workDate: { gte: new Date(today.getTime() - 24 * 60 * 60 * 1000) },
      checkIn: { not: null },
      checkOut: null,
    },
    orderBy: { checkIn: 'desc' },
    include: {
      employee: {
        include: {
          shift: true,
          locations: { where: { location: { companyId: req.companyId, active: true } }, include: { location: true } },
        },
      },
    },
  });

  if (!openAttendance) throw new AppError(400, 'Punch in before punching out.');
  if (policy.requireLocation && !isAtAssignedLocation(location, openAttendance.employee.locations, locationId)) {
    throw new AppError(400, 'You are outside your assigned work location.');
  }

  const shift = openAttendance.employee.shift;
  const breakMinutes = shift ? shift.breakMinutes : 60;
  const workedMinutes = Math.max(0, Math.floor((now - openAttendance.checkIn) / 60_000) - breakMinutes);
  const expectedMinutes = shift ? getShiftMinutes(shift) : 8 * 60;
  const halfDayMinutes = Number(policy.halfDayHours ?? 4) * 60;
  const status = workedMinutes < halfDayMinutes ? 'HALF_DAY' : openAttendance.status;

  const result = await runIdempotentPunch(prisma, command, async (transaction) => {
    const attendance = await recordPunchOut(transaction, openAttendance.id, req.companyId, employeeId, {
      checkOut: now,
      totalMinutes: workedMinutes,
      overtimeMinutes: Math.max(0, workedMinutes - expectedMinutes),
      status,
      latitude: location.latitude,
      longitude: location.longitude,
      accuracyMeters: location.accuracyMeters,
    });
    return { attendance, statusCode: 200 };
  });

  if (!result.replayed) {
    await recordAuditEvent({
      companyId: req.companyId,
      actorId: req.user.id,
      action: 'attendance.punched_out',
      entity: 'PunchEvent',
      entityId: result.eventId,
      metadata: { totalMinutes: workedMinutes },
    });
  }

  return sendPunchResult(res, result);
}

async function syncOfflinePunches(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  if (!Array.isArray(req.body.events) || req.body.events.length < 1 || req.body.events.length > 20) {
    throw new AppError(400, 'events must contain between 1 and 20 offline punches.');
  }

  const now = new Date();
  const results = new Array(req.body.events.length);
  const parsedEvents = [];
  const keyCounts = new Map();
  for (let index = 0; index < req.body.events.length; index += 1) {
    try {
      const event = parseOfflineEvent(req.body.events[index], index, now);
      const eventKey = `${event.operation}:${event.key}`;
      keyCounts.set(eventKey, (keyCounts.get(eventKey) || 0) + 1);
      parsedEvents.push(event);
    } catch (error) {
      results[index] = { index, status: 'REJECTED', message: offlineResultMessage(error) };
    }
  }

  for (const event of parsedEvents) {
    if (keyCounts.get(`${event.operation}:${event.key}`) > 1) {
      results[event.index] = {
        index: event.index,
        idempotencyKey: event.key,
        status: 'REJECTED',
        message: 'Each punch in this batch must have a unique operation and idempotency key.',
      };
    }
  }

  const events = parsedEvents
    .filter((event) => keyCounts.get(`${event.operation}:${event.key}`) === 1)
    .sort((left, right) => left.occurredAt - right.occurredAt || left.index - right.index);
  const [company, employee] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: req.companyId } }),
    prisma.employee.findFirst({
      where: { id: employeeId, companyId: req.companyId, status: 'ACTIVE' },
      include: {
        shift: true,
        manager: { include: { membership: true } },
        locations: { where: { location: { companyId: req.companyId, active: true } }, include: { location: true } },
      },
    }),
  ]);
  if (!employee) throw new AppError(404, 'Active employee profile not found.');

  for (const event of events) {
    try {
      const policy = company.policyJson || {};
      const location = validatePunchLocation(event.body, policy);
      const locationId = requestedLocationId(event.body);
      if (policy.requireLocation && !isAtAssignedLocation(location, employee.locations, locationId)) {
        throw new AppError(400, 'You are outside your assigned work location.');
      }

      const command = {
        companyId: req.companyId,
        employeeId,
        operation: event.operation,
        key: event.key,
        requestPayload: punchRequestPayload(location, locationId, event.body.clientOccurredAt),
        occurredAt: event.occurredAt,
        location,
      };
      const replay = await findPunchReplay(prisma, command);
      const result = replay || await runIdempotentPunch(prisma, command, async (transaction) => {
        const workDate = workDateForPunch(event.occurredAt, company.timezone, employee.shift);
        if (event.operation === 'PUNCH_IN') {
          const shiftStart = employee.shift ? employee.shift.startTime : '09:00';
          const gracePeriod = Number(policy.graceMinutes ?? 10);
          const lateAfter = dateAtShiftTime(workDate, shiftStart, company.timezone).getTime() + gracePeriod * 60_000;
          const punch = await recordPunchIn(transaction, {
            companyId: req.companyId,
            employeeId,
            workDate,
            checkIn: event.occurredAt,
            status: event.occurredAt.getTime() > lateAfter ? 'LATE' : 'PRESENT',
            flaggedOffline: true,
            ...location,
          });
          await notifyOfflineAttendanceReview(transaction, req.companyId, employee, workDate);
          return { attendance: punch.attendance, statusCode: punch.created ? 201 : 200 };
        }

        const openAttendance = await transaction.attendance.findFirst({
          where: {
            companyId: req.companyId,
            employeeId,
            workDate: { gte: new Date(workDate.getTime() - 24 * 60 * 60_000), lte: workDate },
            checkIn: { not: null, lte: event.occurredAt },
            checkOut: null,
          },
          orderBy: { checkIn: 'desc' },
        });
        if (!openAttendance) {
          throw new AppError(400, 'No open work session was found for this offline punch-out. Submit a missed-punch request.');
        }

        const workedSpan = event.occurredAt.getTime() - openAttendance.checkIn.getTime();
        if (workedSpan <= 0 || workedSpan > 24 * 60 * 60_000) {
          throw new AppError(400, 'The offline punch-out must follow its punch-in and be within 24 hours. Submit a correction request instead.');
        }
        const shift = employee.shift;
        const breakMinutes = shift ? shift.breakMinutes : 60;
        const workedMinutes = Math.max(0, Math.floor(workedSpan / 60_000) - breakMinutes);
        const expectedMinutes = shift ? getShiftMinutes(shift) : 8 * 60;
        const halfDayMinutes = Number(policy.halfDayHours ?? 4) * 60;
        const status = workedMinutes < halfDayMinutes ? 'HALF_DAY' : openAttendance.status;
        const attendance = await recordPunchOut(transaction, openAttendance.id, req.companyId, employeeId, {
          checkOut: event.occurredAt,
          totalMinutes: workedMinutes,
          overtimeMinutes: Math.max(0, workedMinutes - expectedMinutes),
          status,
          flaggedOffline: true,
          latitude: location.latitude,
          longitude: location.longitude,
          accuracyMeters: location.accuracyMeters,
        });
        await notifyOfflineAttendanceReview(transaction, req.companyId, employee, workDate);
        return { attendance, statusCode: 200 };
      });

      if (!result.replayed) {
        await recordAuditEvent({
          companyId: req.companyId,
          actorId: req.user.id,
          action: 'attendance.offline_punch.synced',
          entity: 'PunchEvent',
          entityId: result.eventId,
          metadata: { operation: event.operation, flaggedOffline: true },
        });
      }
      results[event.index] = {
        index: event.index,
        idempotencyKey: event.key,
        status: 'SYNCED',
        flaggedOffline: Boolean(result.attendance.flaggedOffline),
        attendance: result.attendance,
      };
    } catch (error) {
      results[event.index] = {
        index: event.index,
        idempotencyKey: event.key,
        status: error.statusCode && error.statusCode < 500 ? 'REJECTED' : 'RETRY',
        message: offlineResultMessage(error),
      };
    }
  }

  res.json({
    synced: results.filter((result) => result?.status === 'SYNCED').length,
    rejected: results.filter((result) => result?.status === 'REJECTED').length,
    retry: results.filter((result) => result?.status === 'RETRY').length,
    results,
  });
}

async function getHistory(req, res) {
  const attendance = await prisma.attendance.findMany({
    where: { companyId: req.companyId, employeeId: req.membership.employeeId },
    orderBy: { workDate: 'desc' },
    take: 90,
  });
  res.json(attendance);
}

async function getMonthlySummary(req, res) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: req.companyId } });
  const { start, end } = monthRangeForCompany(new Date(), company.timezone);
  const rows = await prisma.attendance.groupBy({
    by: ['status'],
    where: { companyId: req.companyId, employeeId: req.membership.employeeId, workDate: { gte: start, lt: end } },
    _count: { _all: true },
    _sum: { totalMinutes: true, overtimeMinutes: true },
  });

  const summary = {
    present: 0, late: 0, halfDay: 0, absent: 0,
    weeklyOff: 0, leave: 0, compOff: 0, hours: 0, overtime: 0,
  };

  for (const row of rows) {
    const key = row.status.toLowerCase().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    if (Object.hasOwn(summary, key)) summary[key] = row._count._all;
    summary.hours += (row._sum.totalMinutes || 0) / 60;
    summary.overtime += (row._sum.overtimeMinutes || 0) / 60;
  }

  res.json(summary);
}

module.exports = { getToday, punchIn, punchOut, syncOfflinePunches, getHistory, getMonthlySummary };
