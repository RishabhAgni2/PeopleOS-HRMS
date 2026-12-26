CREATE TYPE "NotificationPushStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'RETRY',
  'SENT',
  'FAILED',
  'SKIPPED'
);

CREATE TABLE "PushDevice" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "tokenHash" VARCHAR(64) NOT NULL,
  "platform" VARCHAR(20) NOT NULL DEFAULT 'WEB',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "NotificationPushOutbox" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "status" "NotificationPushStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "leaseId" VARCHAR(64),
  "lastErrorCode" VARCHAR(100),
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NotificationPushOutbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NotificationPushOutbox_attemptCount_check" CHECK ("attemptCount" >= 0)
);

CREATE UNIQUE INDEX "PushDevice_tokenHash_key" ON "PushDevice"("tokenHash");
CREATE INDEX "PushDevice_userId_active_idx" ON "PushDevice"("userId", "active");
CREATE UNIQUE INDEX "NotificationPushOutbox_notificationId_deviceId_key"
  ON "NotificationPushOutbox"("notificationId", "deviceId");
CREATE INDEX "NotificationPushOutbox_status_nextAttemptAt_createdAt_idx"
  ON "NotificationPushOutbox"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "NotificationPushOutbox_status_lockedUntil_idx"
  ON "NotificationPushOutbox"("status", "lockedUntil");
CREATE INDEX "NotificationPushOutbox_companyId_createdAt_idx"
  ON "NotificationPushOutbox"("companyId", "createdAt");

ALTER TABLE "PushDevice"
  ADD CONSTRAINT "PushDevice_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationPushOutbox"
  ADD CONSTRAINT "NotificationPushOutbox_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationPushOutbox"
  ADD CONSTRAINT "NotificationPushOutbox_notificationId_fkey"
  FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationPushOutbox"
  ADD CONSTRAINT "NotificationPushOutbox_deviceId_fkey"
  FOREIGN KEY ("deviceId") REFERENCES "PushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
