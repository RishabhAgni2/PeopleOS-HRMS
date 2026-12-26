require('dotenv').config();

const { validateProductionConfig } = require('./config/runtimeConfig');
validateProductionConfig();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const prisma = require('./config/database');
const {
  connectAuditDatabase,
  disconnectAuditDatabase,
  dispatchPendingAuditEvents,
} = require('./services/audit.service');
const pushDeliveryService = require('./services/pushDelivery.service');
const { requestContext } = require('./middleware/requestContext');
const { errorHandler, AppError } = require('./utils/errors');

const app = express();
const port = Number(process.env.PORT || 4000);
let httpServer;
let pushDispatchTimer;
let pushDispatchTask;
let shuttingDown = false;
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim());

app.set('trust proxy', 1);
app.use(helmet());
app.use(requestContext);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    callback(new AppError(403, 'This website is not allowed to access the API.'));
  },
  allowedHeaders: [
    'Authorization', 'Content-Type', 'X-Company-Id', 'Idempotency-Key',
    ...(process.env.AUTH_DEV_BYPASS === 'true' && process.env.NODE_ENV === 'development' ? ['X-Dev-Uid'] : []),
  ],
  exposedHeaders: ['X-Request-Id'],
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'peopleos-api' }));
app.get('/api/ready', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, service: 'peopleos-api', database: 'ready' });
  } catch {
    res.status(503).json({ ok: false, message: 'Primary database is not ready.' });
  }
});
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/company', require('./routes/company.routes'));
app.use('/api/employees', require('./routes/employee.routes'));
app.use('/api/offboarding', require('./routes/offboarding.routes'));
app.use('/api/assets', require('./routes/asset.routes'));
app.use('/api/notifications', require('./routes/notification.routes'));
app.use('/api/expenses', require('./routes/expense.routes'));
app.use('/api/helpdesk', require('./routes/helpdesk.routes'));
app.use('/api/surveys', require('./routes/survey.routes'));
app.use('/api/attendance', require('./routes/attendance.routes'));
app.use('/api/shifts', require('./routes/shift.routes'));
app.use('/api/requests', require('./routes/request.routes'));
app.use('/api/compoff', require('./routes/compoff.routes'));
app.use('/api/reports', require('./routes/report.routes'));
app.use('/api/payroll', require('./routes/payroll.routes'));

app.use((req, res, next) => next(new AppError(404, 'API route not found.')));
app.use(errorHandler);

async function start() {
  await prisma.$connect();
  connectAuditDatabase();
  httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`PeopleOS API listening on port ${port}.`);
    schedulePushDispatcher();
  });
}

function schedulePushDispatcher() {
  if (shuttingDown) return;
  pushDispatchTimer = setTimeout(async () => {
    pushDispatchTask = (async () => {
      await connectAuditDatabase();
      await Promise.all([
        pushDeliveryService.dispatchPending(prisma),
        dispatchPendingAuditEvents(prisma),
      ]);
    })().catch(() => {
      console.error('Background notification or audit dispatch failed.');
    });
    await pushDispatchTask;
    pushDispatchTask = null;
    schedulePushDispatcher();
  }, 10_000);
  pushDispatchTimer.unref();
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(pushDispatchTimer);
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();

  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  await Promise.allSettled([pushDispatchTask, prisma.$disconnect(), disconnectAuditDatabase()]);
  clearTimeout(forceExit);
  process.exitCode = 0;
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start().catch((error) => {
  console.error('Could not start PeopleOS API:', error);
  process.exit(1);
});
