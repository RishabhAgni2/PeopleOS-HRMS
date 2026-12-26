require('dotenv').config();

const prisma = require('../config/database');
const { connectAuditDatabase, disconnectAuditDatabase } = require('../services/audit.service');
const { dispatchPending } = require('../services/pushDelivery.service');

async function runPushDelivery() {
  let exitCode = 0;

  try {
    await prisma.$connect();
    await connectAuditDatabase();
    const summary = await dispatchPending(prisma, { limit: 100 });
    console.log(JSON.stringify({ event: 'push_delivery_batch', ...summary }));
  } catch {
    console.error('Could not process the push notification batch.');
    exitCode = 1;
  } finally {
    await Promise.allSettled([prisma.$disconnect(), disconnectAuditDatabase()]);
  }

  process.exitCode = exitCode;
}

runPushDelivery();
