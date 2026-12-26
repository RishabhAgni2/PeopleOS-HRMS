const { createHash } = require('node:crypto');
const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireText } = require('../utils/validation');

const MAX_ANNOUNCEMENT_RECIPIENTS = 5000;

async function listNotifications(req, res) {
  const notifications = await prisma.notification.findMany({
    where: { companyId: req.companyId, userId: req.user.id },
    orderBy: [{ readAt: 'asc' }, { createdAt: 'desc' }],
    take: 30,
  });
  res.json(notifications);
}

async function publishAnnouncement(req, res) {
  const title = requireText(req.body?.title, 'title', 120);
  const body = requireText(req.body?.body, 'body', 1200);
  const recipients = await prisma.membership.findMany({
    where: {
      companyId: req.companyId,
      OR: [
        { employeeId: null },
        { employee: { is: { status: 'ACTIVE' } } },
      ],
    },
    select: { userId: true },
    take: MAX_ANNOUNCEMENT_RECIPIENTS + 1,
  });

  if (recipients.length > MAX_ANNOUNCEMENT_RECIPIENTS) {
    throw new AppError(409, 'This company has more than 5,000 active accounts. Contact support to publish a large announcement.');
  }
  if (recipients.length === 0) throw new AppError(409, 'There are no active company members to notify.');

  await prisma.notification.createMany({
    data: recipients.map(({ userId }) => ({
      companyId: req.companyId,
      userId,
      title,
      body,
    })),
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'announcement.published',
    entity: 'Notification',
    metadata: { recipientCount: recipients.length, titleLength: title.length, bodyLength: body.length },
  });

  res.status(201).json({ published: true, recipientCount: recipients.length });
}

async function markNotificationRead(req, res) {
  const notificationId = requireText(req.params.notificationId, 'notificationId', 100);
  const result = await prisma.notification.updateMany({
    where: { id: notificationId, companyId: req.companyId, userId: req.user.id },
    data: { readAt: new Date() },
  });
  if (result.count !== 1) throw new AppError(404, 'Notification not found.');

  res.json(await prisma.notification.findUnique({ where: { id: notificationId } }));
}

async function listPushDevices(req, res) {
  const activeDevices = await prisma.pushDevice.count({ where: { userId: req.user.id, active: true } });
  res.json({ enabled: activeDevices > 0, activeDevices });
}

async function registerPushDevice(req, res) {
  const token = requireText(req.body?.token, 'token', 4096);
  const tokenHash = createHash('sha256').update(token).digest('hex');

  try {
    await prisma.$transaction(async (transaction) => {
      const existingDevice = await transaction.pushDevice.findUnique({ where: { tokenHash } });
      if (existingDevice && existingDevice.userId !== req.user.id) {
        throw new AppError(409, 'This browser push token is already registered to another account. Disable push there first.');
      }

      if (!existingDevice?.active) {
        const activeDevices = await transaction.pushDevice.count({ where: { userId: req.user.id, active: true } });
        if (activeDevices >= 10) throw new AppError(409, 'A maximum of 10 active push devices is allowed per account.');
      }

      if (existingDevice) {
        await transaction.pushDevice.updateMany({
          where: { id: existingDevice.id, userId: req.user.id },
          data: { active: true, platform: 'WEB' },
        });
        return;
      }

      await transaction.pushDevice.create({
        data: { userId: req.user.id, token, tokenHash, platform: 'WEB' },
      });
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error.code === 'P2034') {
      throw new AppError(409, 'Push devices changed at the same time. Please retry.');
    }
    if (error.code === 'P2002') {
      throw new AppError(409, 'This browser push token is already registered to another account. Disable push there first.');
    }
    throw error;
  }
  res.json({ registered: true });
}

async function removePushDevice(req, res) {
  const token = requireText(req.body?.token, 'token', 4096);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await prisma.pushDevice.updateMany({
    where: { userId: req.user.id, tokenHash, active: true },
    data: { active: false },
  });
  res.json({ registered: false });
}

module.exports = {
  listNotifications,
  publishAnnouncement,
  markNotificationRead,
  listPushDevices,
  registerPushDevice,
  removePushDevice,
};
