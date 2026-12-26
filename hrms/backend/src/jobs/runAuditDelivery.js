require('dotenv').config();

const prisma = require('../config/database');
const {
  connectAuditDatabase,
  disconnectAuditDatabase,
  dispatchPendingAuditEvents,
} = require('../services/audit.service');

async function runAuditDelivery() {
  let exitCode = 0;

  try {
    await prisma.$connect();
    const connected = await connectAuditDatabase();
    if (!connected) throw new Error('MongoDB is not connected.');

    const summary = await dispatchPendingAuditEvents(prisma, { limit: 100 });
    console.log(JSON.stringify({ event: 'audit_delivery_batch', ...summary }));
  } catch {
    console.error('Could not process the audit event batch.');
    exitCode = 1;
  } finally {
    await Promise.allSettled([prisma.$disconnect(), disconnectAuditDatabase()]);
  }

  process.exitCode = exitCode;
}

runAuditDelivery();
