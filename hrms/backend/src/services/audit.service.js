const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const prisma = require('../config/database');

const auditSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true },
    companyId: { type: String, required: true, index: true },
    actorId: { type: String, required: true, index: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: String,
    timestamp: { type: Date, default: Date.now, index: true },
    metadata: mongoose.Schema.Types.Mixed,
  },
  {
    collection: 'audit_events',
    versionKey: false,
    strict: true,
  },
);

auditSchema.index({ eventId: 1 }, { unique: true, sparse: true });
const AuditEvent = mongoose.model('AuditEvent', auditSchema);

const notificationDeliverySchema = new mongoose.Schema(
  {
    outboxId: { type: String, required: true },
    companyId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    notificationId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true },
    channel: { type: String, enum: ['PUSH'], required: true },
    status: { type: String, enum: ['SENT', 'RETRY', 'FAILED', 'SKIPPED'], required: true },
    attempt: { type: Number, required: true },
    errorCode: String,
    providerMessageId: String,
    timestamp: { type: Date, default: Date.now, index: true },
  },
  {
    collection: 'notification_delivery_logs',
    versionKey: false,
    strict: true,
  },
);
notificationDeliverySchema.index({ outboxId: 1, attempt: 1 }, { unique: true });

const NotificationDeliveryLog = mongoose.model('NotificationDeliveryLog', notificationDeliverySchema);

let mongoConnectTask;
let lastMongoConnectAttempt = 0;
let lastAuditOutboxCleanupAt = 0;
let mongoModelsReady = false;
let warnedMongoMissing = false;
let warnedAuditOutboxMissing = false;

function retryAt(attempt, now = new Date()) {
  const delayMilliseconds = Math.min(15_000 * (2 ** Math.max(0, attempt - 1)), 60 * 60 * 1000);
  return new Date(now.getTime() + delayMilliseconds);
}

function handleMissingAuditOutbox(error) {
  if (error.code !== 'P2021') return false;
  if (!warnedAuditOutboxMissing) {
    console.warn('Audit delivery migration is not applied; using best-effort Mongo fallback.');
  }
  warnedAuditOutboxMissing = true;
  return true;
}

async function connectAuditDatabase() {
  if (!process.env.MONGODB_URI || process.env.MONGODB_URI.trim().toLowerCase() === 'disabled') {
    if (!warnedMongoMissing) console.warn('MongoDB audit delivery is disabled. Audit events will stay queued in PostgreSQL.');
    warnedMongoMissing = true;
    return false;
  }
  warnedMongoMissing = false;
  if (mongoose.connection.readyState === 1 && mongoModelsReady) return true;
  if (mongoConnectTask) return mongoConnectTask;
  if (Date.now() - lastMongoConnectAttempt < 30_000) return false;

  lastMongoConnectAttempt = Date.now();
  mongoConnectTask = (async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 4000,
      });
    }
    await Promise.all([AuditEvent.init(), NotificationDeliveryLog.init()]);
    mongoModelsReady = true;
    lastMongoConnectAttempt = 0;
    console.log('MongoDB audit database connected.');
    return true;
  })()
    .catch(() => {
      console.error('MongoDB audit database is unavailable.');
      return false;
    })
    .finally(() => { mongoConnectTask = null; });
  return mongoConnectTask;
}

async function disconnectAuditDatabase() {
  if (mongoConnectTask) await mongoConnectTask;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  mongoModelsReady = false;
}

async function persistAuditEvent(event) {
  try {
    await AuditEvent.create({
      eventId: event.eventId,
      companyId: event.companyId,
      actorId: event.actorId,
      action: event.action,
      entity: event.entity,
      ...(event.entityId ? { entityId: event.entityId } : {}),
      timestamp: event.eventTimestamp,
      ...(event.metadata === undefined || event.metadata === null ? {} : { metadata: event.metadata }),
    });
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
}

async function recordAuditEvent(event, database = prisma) {
  const eventId = randomUUID();
  const eventTimestamp = event.timestamp ? new Date(event.timestamp) : new Date();
  const outboxEvent = { ...event, eventId, eventTimestamp };

  try {
    await database.auditEventOutbox.create({
      data: {
        id: eventId,
        companyId: event.companyId,
        actorId: event.actorId,
        action: event.action,
        entity: event.entity,
        entityId: event.entityId || null,
        eventTimestamp,
        ...(event.metadata === undefined ? {} : { metadata: event.metadata }),
      },
    });
    warnedAuditOutboxMissing = false;
    return eventId;
  } catch (error) {
    if (!handleMissingAuditOutbox(error)) console.error('Could not queue audit event.');
    if (mongoose.connection.readyState === 1 && mongoModelsReady) {
      try {
        await persistAuditEvent(outboxEvent);
      } catch {
        console.error('Could not save audit event.');
      }
    }
    return null;
  }
}

async function dispatchPendingAuditEvents(database = prisma, { limit = 25, now = new Date() } = {}) {
  const summary = { claimed: 0, sent: 0, retried: 0 };

  if (now.getTime() - lastAuditOutboxCleanupAt >= 60 * 60 * 1000) {
    const retentionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    try {
      const expired = await database.auditEventOutbox.findMany({
        where: { status: 'SENT', sentAt: { lt: retentionCutoff } },
        select: { id: true },
        orderBy: { sentAt: 'asc' },
        take: 500,
      });
      if (expired.length) {
        await database.auditEventOutbox.deleteMany({
          where: { id: { in: expired.map(({ id }) => id) }, status: 'SENT' },
        });
      }
      lastAuditOutboxCleanupAt = now.getTime();
      warnedAuditOutboxMissing = false;
    } catch (error) {
      if (handleMissingAuditOutbox(error)) return summary;
      throw error;
    }
  }

  if (mongoose.connection.readyState !== 1 || !mongoModelsReady) return summary;

  let candidates;
  try {
    candidates = await database.auditEventOutbox.findMany({
      where: {
        OR: [
          { status: { in: ['PENDING', 'RETRY'] }, nextAttemptAt: { lte: now } },
          { status: 'PROCESSING', lockedUntil: { lt: now } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
  } catch (error) {
    if (handleMissingAuditOutbox(error)) return summary;
    throw error;
  }
  const claimed = [];

  for (const event of candidates) {
    const leaseId = randomUUID();
    const claimFilter = event.status === 'PROCESSING'
      ? { status: 'PROCESSING', lockedUntil: { lt: now } }
      : { status: event.status, nextAttemptAt: { lte: now } };
    const result = await database.auditEventOutbox.updateMany({
      where: { id: event.id, ...claimFilter },
      data: {
        status: 'PROCESSING',
        lockedUntil: new Date(now.getTime() + 5 * 60 * 1000),
        leaseId,
        attemptCount: { increment: 1 },
      },
    });
    if (result.count === 1) claimed.push({ ...event, leaseId, attemptCount: event.attemptCount + 1 });
  }
  summary.claimed = claimed.length;

  for (const event of claimed) {
    try {
      await persistAuditEvent(event);
      const result = await database.auditEventOutbox.updateMany({
        where: { id: event.id, status: 'PROCESSING', leaseId: event.leaseId },
        data: { status: 'SENT', lockedUntil: null, leaseId: null, lastErrorCode: null, sentAt: new Date() },
      });
      if (result.count === 1) summary.sent += 1;
    } catch {
      const result = await database.auditEventOutbox.updateMany({
        where: { id: event.id, status: 'PROCESSING', leaseId: event.leaseId },
        data: {
          status: 'RETRY',
          lockedUntil: null,
          leaseId: null,
          lastErrorCode: 'mongodb/write-failed',
          nextAttemptAt: retryAt(event.attemptCount, now),
        },
      });
      if (result.count === 1) summary.retried += 1;
    }
  }

  return summary;
}

async function recordNotificationDeliveryLog(event) {
  if (mongoose.connection.readyState !== 1 || !mongoModelsReady) return;

  try {
    await NotificationDeliveryLog.create({ ...event, timestamp: new Date() });
  } catch {
    console.error('Could not save notification delivery log.');
  }
}

module.exports = {
  connectAuditDatabase,
  disconnectAuditDatabase,
  recordAuditEvent,
  dispatchPendingAuditEvents,
  recordNotificationDeliveryLog,
};
