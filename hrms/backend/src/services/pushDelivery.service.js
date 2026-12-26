const { randomUUID } = require('node:crypto');
const { getMessaging } = require('firebase-admin/messaging');
const { getFirebaseApp } = require('../config/firebase');
const { recordNotificationDeliveryLog } = require('./audit.service');

const MAX_ATTEMPTS = 8;
const LEASE_MILLISECONDS = 5 * 60 * 1000;

function retryAt(attempt, now = new Date()) {
  const delayMilliseconds = Math.min(15_000 * (2 ** Math.max(0, attempt - 1)), 60 * 60 * 1000);
  return new Date(now.getTime() + delayMilliseconds);
}

function isInvalidTokenError(code) {
  return [
    'messaging/invalid-registration-token',
    'messaging/registration-token-not-registered',
  ].includes(code);
}

function isReadyForRetry(record, errorCode) {
  return !isInvalidTokenError(errorCode) && record.attemptCount < MAX_ATTEMPTS;
}

async function claimBatch(database, now, limit) {
  await database.notificationPushOutbox.updateMany({
    where: {
      status: 'PROCESSING',
      lockedUntil: { lt: now },
      attemptCount: { gte: MAX_ATTEMPTS },
    },
    data: {
      status: 'FAILED',
      lockedUntil: null,
      leaseId: null,
      lastErrorCode: 'messaging/attempt-limit-reached',
    },
  });

  const candidates = await database.notificationPushOutbox.findMany({
    where: {
      OR: [
        { status: { in: ['PENDING', 'RETRY'] }, nextAttemptAt: { lte: now } },
        { status: 'PROCESSING', lockedUntil: { lt: now }, attemptCount: { lt: MAX_ATTEMPTS } },
      ],
    },
    include: {
      device: { select: { id: true, userId: true, token: true, active: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  const claimed = [];

  for (const record of candidates) {
    const leaseId = randomUUID();
    const claimFilter = record.status === 'PROCESSING'
      ? { status: 'PROCESSING', lockedUntil: { lt: now }, attemptCount: { lt: MAX_ATTEMPTS } }
      : { status: record.status, nextAttemptAt: { lte: now } };
    const result = await database.notificationPushOutbox.updateMany({
      where: { id: record.id, ...claimFilter },
      data: {
        status: 'PROCESSING',
        lockedUntil: new Date(now.getTime() + LEASE_MILLISECONDS),
        leaseId,
        attemptCount: { increment: 1 },
      },
    });
    if (result.count === 1) claimed.push({ ...record, leaseId, attemptCount: record.attemptCount + 1 });
  }

  return claimed;
}

async function finishDelivery(database, record, { status, errorCode = null, providerMessageId = null, now = new Date() }) {
  const data = {
    status,
    lockedUntil: null,
    leaseId: null,
    lastErrorCode: errorCode ? String(errorCode).slice(0, 100) : null,
    ...(status === 'SENT' ? { sentAt: now } : {}),
    ...(status === 'RETRY' ? { nextAttemptAt: retryAt(record.attemptCount, now) } : {}),
  };
  await database.notificationPushOutbox.updateMany({
    where: { id: record.id, status: 'PROCESSING', leaseId: record.leaseId },
    data,
  });
  await recordNotificationDeliveryLog({
    outboxId: record.id,
    companyId: record.companyId,
    userId: record.userId,
    notificationId: record.notificationId,
    deviceId: record.deviceId,
    channel: 'PUSH',
    status,
    attempt: record.attemptCount,
    ...(errorCode ? { errorCode: String(errorCode).slice(0, 100) } : {}),
    ...(providerMessageId ? { providerMessageId } : {}),
  });
}

async function dispatchPending(database, { limit = 25, now = new Date() } = {}) {
  const records = await claimBatch(database, now, limit);
  const summary = { claimed: records.length, sent: 0, retried: 0, failed: 0, skipped: 0 };
  if (records.length === 0) return summary;

  const activeRecords = [];
  for (const record of records) {
    if (record.device.active && record.device.userId === record.userId) {
      activeRecords.push(record);
      continue;
    }
    const skipped = await database.notificationPushOutbox.updateMany({
      where: { id: record.id, status: 'PROCESSING', leaseId: record.leaseId },
      data: { status: 'SKIPPED', lockedUntil: null, leaseId: null },
    });
    if (skipped.count !== 1) continue;

    await recordNotificationDeliveryLog({
      outboxId: record.id,
      companyId: record.companyId,
      userId: record.userId,
      notificationId: record.notificationId,
      deviceId: record.deviceId,
      channel: 'PUSH',
      status: 'SKIPPED',
      attempt: record.attemptCount,
      errorCode: 'push/device-unavailable',
    });
    summary.skipped += 1;
  }

  if (activeRecords.length === 0) return summary;

  let response;
  try {
    const messages = activeRecords.map((record) => ({
      token: record.device.token,
      data: {
        title: 'PeopleOS update',
        body: 'You have a new notification. Sign in to PeopleOS to review it.',
      },
    }));
    response = await getMessaging(getFirebaseApp()).sendEach(messages);
  } catch (error) {
    const errorCode = error.code || 'messaging/provider-unavailable';
    for (const record of activeRecords) {
      const status = isReadyForRetry(record, errorCode) ? 'RETRY' : 'FAILED';
      await finishDelivery(database, record, { status, errorCode, now });
      summary[status === 'RETRY' ? 'retried' : 'failed'] += 1;
    }
    return summary;
  }

  for (let index = 0; index < activeRecords.length; index += 1) {
    const record = activeRecords[index];
    const result = response.responses[index];
    if (result.success) {
      await finishDelivery(database, record, { status: 'SENT', providerMessageId: result.messageId, now });
      summary.sent += 1;
      continue;
    }

    const errorCode = result.error?.code || 'messaging/unknown-error';
    if (isInvalidTokenError(errorCode)) {
      await database.pushDevice.updateMany({ where: { id: record.deviceId }, data: { active: false } });
    }
    const status = isReadyForRetry(record, errorCode) ? 'RETRY' : 'FAILED';
    await finishDelivery(database, record, { status, errorCode, now });
    summary[status === 'RETRY' ? 'retried' : 'failed'] += 1;
  }

  return summary;
}

module.exports = { dispatchPending };
