async function createNotification(transaction, data) {
  const notification = await transaction.notification.create({ data });
  const devices = await transaction.pushDevice.findMany({
    where: { userId: data.userId, active: true },
    select: { id: true },
  });

  if (devices.length) {
    await transaction.notificationPushOutbox.createMany({
      data: devices.map(({ id: deviceId }) => ({
        companyId: data.companyId,
        userId: data.userId,
        notificationId: notification.id,
        deviceId,
      })),
      skipDuplicates: true,
    });
  }

  return notification;
}

async function createNotifications(transaction, notifications) {
  const created = [];
  for (const notification of notifications) {
    created.push(await createNotification(transaction, notification));
  }
  return created;
}

module.exports = { createNotification, createNotifications };
