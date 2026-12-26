CREATE TYPE "AuditOutboxStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'RETRY',
  'SENT'
);

CREATE TABLE "AuditEventOutbox" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" VARCHAR(120) NOT NULL,
  "entity" VARCHAR(100) NOT NULL,
  "entityId" VARCHAR(200),
  "eventTimestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "metadata" JSONB,
  "status" "AuditOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "leaseId" VARCHAR(64),
  "lastErrorCode" VARCHAR(100),
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuditEventOutbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuditEventOutbox_attemptCount_check" CHECK ("attemptCount" >= 0)
);

CREATE INDEX "AuditEventOutbox_status_nextAttemptAt_createdAt_idx"
  ON "AuditEventOutbox"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "AuditEventOutbox_status_lockedUntil_idx"
  ON "AuditEventOutbox"("status", "lockedUntil");
CREATE INDEX "AuditEventOutbox_status_sentAt_idx"
  ON "AuditEventOutbox"("status", "sentAt");
CREATE INDEX "AuditEventOutbox_companyId_createdAt_idx"
  ON "AuditEventOutbox"("companyId", "createdAt");
