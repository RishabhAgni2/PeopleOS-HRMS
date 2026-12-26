CREATE TYPE "LeaveBalanceAction" AS ENUM ('ALLOCATE', 'RESERVE', 'RELEASE', 'CONSUME', 'RESTORE', 'ADJUST');

ALTER TABLE "LeaveRequest"
  ADD COLUMN "leaveTypeId" TEXT,
  ADD COLUMN "balanceYear" INTEGER,
  ADD COLUMN "halfDay" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "LeaveType" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "annualAllowanceUnits" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveType_annualAllowanceUnits_check" CHECK ("annualAllowanceUnits" >= 0)
);

CREATE TABLE "LeaveBalance" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "leaveTypeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "allocatedUnits" INTEGER NOT NULL DEFAULT 0,
  "availableUnits" INTEGER NOT NULL DEFAULT 0,
  "reservedUnits" INTEGER NOT NULL DEFAULT 0,
  "usedUnits" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeaveBalance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveBalance_units_check" CHECK (
    "allocatedUnits" >= 0 AND "availableUnits" >= 0 AND "reservedUnits" >= 0 AND "usedUnits" >= 0
    AND "allocatedUnits" = "availableUnits" + "reservedUnits" + "usedUnits"
  )
);

CREATE TABLE "LeaveBalanceEntry" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "balanceId" TEXT NOT NULL,
  "leaveRequestId" TEXT,
  "entryKey" VARCHAR(140),
  "action" "LeaveBalanceAction" NOT NULL,
  "deltaAllocatedUnits" INTEGER NOT NULL DEFAULT 0,
  "deltaAvailableUnits" INTEGER NOT NULL DEFAULT 0,
  "deltaReservedUnits" INTEGER NOT NULL DEFAULT 0,
  "deltaUsedUnits" INTEGER NOT NULL DEFAULT 0,
  "actorUserId" TEXT,
  "reason" VARCHAR(240) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveBalanceEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LeaveApprovalAction" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "leaveRequestId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "decision" "RequestStatus" NOT NULL,
  "note" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveApprovalAction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeaveType_companyId_code_key" ON "LeaveType"("companyId", "code");
CREATE INDEX "LeaveType_companyId_active_idx" ON "LeaveType"("companyId", "active");
CREATE UNIQUE INDEX "LeaveBalance_employeeId_leaveTypeId_year_key" ON "LeaveBalance"("employeeId", "leaveTypeId", "year");
CREATE INDEX "LeaveBalance_companyId_year_idx" ON "LeaveBalance"("companyId", "year");
CREATE INDEX "LeaveBalanceEntry_companyId_createdAt_idx" ON "LeaveBalanceEntry"("companyId", "createdAt");
CREATE INDEX "LeaveBalanceEntry_balanceId_createdAt_idx" ON "LeaveBalanceEntry"("balanceId", "createdAt");
CREATE INDEX "LeaveBalanceEntry_leaveRequestId_idx" ON "LeaveBalanceEntry"("leaveRequestId");
CREATE UNIQUE INDEX "LeaveBalanceEntry_entryKey_key" ON "LeaveBalanceEntry"("entryKey");
CREATE INDEX "LeaveApprovalAction_companyId_createdAt_idx" ON "LeaveApprovalAction"("companyId", "createdAt");
CREATE INDEX "LeaveApprovalAction_leaveRequestId_createdAt_idx" ON "LeaveApprovalAction"("leaveRequestId", "createdAt");

ALTER TABLE "LeaveType"
  ADD CONSTRAINT "LeaveType_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance"
  ADD CONSTRAINT "LeaveBalance_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance"
  ADD CONSTRAINT "LeaveBalance_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveBalance"
  ADD CONSTRAINT "LeaveBalance_leaveTypeId_fkey"
  FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceEntry"
  ADD CONSTRAINT "LeaveBalanceEntry_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceEntry"
  ADD CONSTRAINT "LeaveBalanceEntry_balanceId_fkey"
  FOREIGN KEY ("balanceId") REFERENCES "LeaveBalance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceEntry"
  ADD CONSTRAINT "LeaveBalanceEntry_leaveRequestId_fkey"
  FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveRequest"
  ADD CONSTRAINT "LeaveRequest_leaveTypeId_fkey"
  FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeaveApprovalAction"
  ADD CONSTRAINT "LeaveApprovalAction_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveApprovalAction"
  ADD CONSTRAINT "LeaveApprovalAction_leaveRequestId_fkey"
  FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "peopleos_reject_leave_history_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Leave ledger and approval history rows are append-only';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LeaveBalanceEntry_no_update"
  BEFORE UPDATE ON "LeaveBalanceEntry"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_leave_history_mutation"();
CREATE TRIGGER "LeaveBalanceEntry_no_delete"
  BEFORE DELETE ON "LeaveBalanceEntry"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_leave_history_mutation"();
CREATE TRIGGER "LeaveApprovalAction_no_update"
  BEFORE UPDATE ON "LeaveApprovalAction"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_leave_history_mutation"();
CREATE TRIGGER "LeaveApprovalAction_no_delete"
  BEFORE DELETE ON "LeaveApprovalAction"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_leave_history_mutation"();
