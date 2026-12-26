CREATE TYPE "OffboardingStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED');
CREATE TYPE "OffboardingTaskType" AS ENUM (
  'PENDING_REQUESTS',
  'ACCESS_REVOCATION',
  'ASSET_RETURN',
  'KNOWLEDGE_TRANSFER',
  'FINAL_PAYROLL',
  'EXIT_DOCUMENTS'
);
CREATE TYPE "OffboardingTaskStatus" AS ENUM ('PENDING', 'COMPLETED', 'NOT_APPLICABLE');

CREATE TABLE "OffboardingCase" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "openEmployeeId" TEXT,
  "lastWorkingDate" TIMESTAMP(3) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "status" "OffboardingStatus" NOT NULL DEFAULT 'OPEN',
  "initiatedByUserId" TEXT NOT NULL,
  "completedByUserId" TEXT,
  "completedAt" TIMESTAMP(3),
  "cancelledByUserId" TEXT,
  "cancelledAt" TIMESTAMP(3),
  "cancellationReason" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OffboardingCase_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OffboardingCase_terminal_state_check" CHECK (
    ("status" = 'OPEN' AND "openEmployeeId" = "employeeId" AND "completedByUserId" IS NULL AND "completedAt" IS NULL AND "cancelledByUserId" IS NULL AND "cancelledAt" IS NULL)
    OR ("status" = 'COMPLETED' AND "openEmployeeId" IS NULL AND "completedByUserId" IS NOT NULL AND "completedAt" IS NOT NULL AND "cancelledByUserId" IS NULL AND "cancelledAt" IS NULL)
    OR ("status" = 'CANCELLED' AND "openEmployeeId" IS NULL AND "cancelledByUserId" IS NOT NULL AND "cancelledAt" IS NOT NULL AND "completedByUserId" IS NULL AND "completedAt" IS NULL)
  ),
  CONSTRAINT "OffboardingCase_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OffboardingCase_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "OffboardingTask" (
  "id" TEXT NOT NULL,
  "caseId" TEXT NOT NULL,
  "taskType" "OffboardingTaskType" NOT NULL,
  "status" "OffboardingTaskStatus" NOT NULL DEFAULT 'PENDING',
  "notes" VARCHAR(500),
  "completedByUserId" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OffboardingTask_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OffboardingTask_status_fields_check" CHECK (
    ("status" = 'PENDING' AND "completedByUserId" IS NULL AND "completedAt" IS NULL)
    OR ("status" <> 'PENDING' AND "completedByUserId" IS NOT NULL AND "completedAt" IS NOT NULL)
  ),
  CONSTRAINT "OffboardingTask_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "OffboardingCase"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OffboardingTask_caseId_taskType_key" ON "OffboardingTask"("caseId", "taskType");
CREATE UNIQUE INDEX "OffboardingCase_openEmployeeId_key" ON "OffboardingCase"("openEmployeeId");
CREATE INDEX "OffboardingCase_companyId_status_createdAt_idx" ON "OffboardingCase"("companyId", "status", "createdAt");
CREATE INDEX "OffboardingCase_employeeId_status_idx" ON "OffboardingCase"("employeeId", "status");
CREATE INDEX "OffboardingTask_caseId_status_idx" ON "OffboardingTask"("caseId", "status");

CREATE FUNCTION "validate_offboarding_case_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Offboarding employee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "OffboardingCase_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId" ON "OffboardingCase"
  FOR EACH ROW EXECUTE FUNCTION "validate_offboarding_case_company_scope"();
