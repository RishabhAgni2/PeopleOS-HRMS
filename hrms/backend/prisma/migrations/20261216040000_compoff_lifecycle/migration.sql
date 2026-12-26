ALTER TYPE "AttendanceStatus" ADD VALUE 'COMP_OFF';
ALTER TABLE "Company" ALTER COLUMN "policyJson" SET DEFAULT '{"graceMinutes":10,"halfDayHours":4,"fullDayHours":8,"requireLocation":false,"requireSelfie":false,"compOffValidityDays":90}'::jsonb;
UPDATE "Company"
SET "policyJson" = jsonb_set("policyJson", '{compOffValidityDays}', '90'::jsonb, true)
WHERE NOT ("policyJson" ? 'compOffValidityDays');

CREATE TYPE "CompOffRequestType" AS ENUM ('EARN', 'REDEEM');
CREATE TYPE "CompOffBalanceAction" AS ENUM ('GRANT', 'RESERVE', 'RELEASE', 'CONSUME', 'RESTORE', 'EXPIRE');
CREATE TYPE "CompOffAllocationStatus" AS ENUM ('RESERVED', 'CONSUMED', 'RELEASED', 'RESTORED');

CREATE TABLE "CompOffRequest" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "requestType" "CompOffRequestType" NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "units" INTEGER NOT NULL DEFAULT 2,
  "reason" VARCHAR(500) NOT NULL,
  "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
  "approverId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompOffRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompOffRequest_full_day_check" CHECK ("units" = 2),
  CONSTRAINT "CompOffRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CompOffRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CompOffCredit" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "sourceRequestId" TEXT NOT NULL,
  "earnedDate" TIMESTAMP(3) NOT NULL,
  "grantedUnits" INTEGER NOT NULL,
  "availableUnits" INTEGER NOT NULL DEFAULT 0,
  "reservedUnits" INTEGER NOT NULL DEFAULT 0,
  "usedUnits" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompOffCredit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompOffCredit_unit_balance_check" CHECK (
    "grantedUnits" = 2 AND "availableUnits" >= 0 AND "reservedUnits" >= 0 AND "usedUnits" >= 0
    AND "availableUnits" + "reservedUnits" + "usedUnits" <= "grantedUnits"
  ),
  CONSTRAINT "CompOffCredit_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompOffCredit_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompOffCredit_sourceRequestId_fkey" FOREIGN KEY ("sourceRequestId") REFERENCES "CompOffRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "CompOffAllocation" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "creditId" TEXT NOT NULL,
  "units" INTEGER NOT NULL,
  "status" "CompOffAllocationStatus" NOT NULL DEFAULT 'RESERVED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompOffAllocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompOffAllocation_positive_units_check" CHECK ("units" > 0),
  CONSTRAINT "CompOffAllocation_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CompOffRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompOffAllocation_creditId_fkey" FOREIGN KEY ("creditId") REFERENCES "CompOffCredit"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "CompOffLedgerEntry" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "creditId" TEXT NOT NULL,
  "requestId" TEXT,
  "action" "CompOffBalanceAction" NOT NULL,
  "deltaAvailableUnits" INTEGER NOT NULL DEFAULT 0,
  "deltaReservedUnits" INTEGER NOT NULL DEFAULT 0,
  "deltaUsedUnits" INTEGER NOT NULL DEFAULT 0,
  "actorUserId" TEXT,
  "reason" VARCHAR(240) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompOffLedgerEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompOffLedgerEntry_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompOffLedgerEntry_creditId_fkey" FOREIGN KEY ("creditId") REFERENCES "CompOffCredit"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CompOffLedgerEntry_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CompOffRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CompOffCredit_sourceRequestId_key" ON "CompOffCredit"("sourceRequestId");
CREATE UNIQUE INDEX "CompOffCredit_employeeId_earnedDate_key" ON "CompOffCredit"("employeeId", "earnedDate");
CREATE UNIQUE INDEX "CompOffAllocation_requestId_creditId_key" ON "CompOffAllocation"("requestId", "creditId");
CREATE INDEX "CompOffRequest_companyId_status_createdAt_idx" ON "CompOffRequest"("companyId", "status", "createdAt");
CREATE INDEX "CompOffRequest_employeeId_requestType_date_idx" ON "CompOffRequest"("employeeId", "requestType", "date");
CREATE INDEX "CompOffCredit_companyId_employeeId_expiresAt_idx" ON "CompOffCredit"("companyId", "employeeId", "expiresAt");
CREATE INDEX "CompOffAllocation_creditId_status_idx" ON "CompOffAllocation"("creditId", "status");
CREATE INDEX "CompOffLedgerEntry_companyId_createdAt_idx" ON "CompOffLedgerEntry"("companyId", "createdAt");
CREATE INDEX "CompOffLedgerEntry_creditId_createdAt_idx" ON "CompOffLedgerEntry"("creditId", "createdAt");
CREATE INDEX "CompOffLedgerEntry_requestId_idx" ON "CompOffLedgerEntry"("requestId");

CREATE FUNCTION "validate_compoff_request_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Comp-off request employee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CompOffRequest_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId" ON "CompOffRequest"
  FOR EACH ROW EXECUTE FUNCTION "validate_compoff_request_company_scope"();

CREATE FUNCTION "validate_compoff_credit_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId")
    OR NOT EXISTS (SELECT 1 FROM "CompOffRequest" WHERE "id" = NEW."sourceRequestId" AND "companyId" = NEW."companyId" AND "employeeId" = NEW."employeeId" AND "requestType" = 'EARN' AND "status" = 'APPROVED') THEN
    RAISE EXCEPTION 'Comp-off credit must match an approved earning request for the same company and employee';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CompOffCredit_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId", "sourceRequestId" ON "CompOffCredit"
  FOR EACH ROW EXECUTE FUNCTION "validate_compoff_credit_company_scope"();

CREATE FUNCTION "validate_compoff_allocation_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "CompOffRequest" AS request
    JOIN "CompOffCredit" AS credit ON credit."id" = NEW."creditId"
    WHERE request."id" = NEW."requestId" AND request."companyId" = credit."companyId"
      AND request."employeeId" = credit."employeeId" AND request."requestType" = 'REDEEM'
  ) THEN
    RAISE EXCEPTION 'Comp-off allocation request and credit must belong to the same employee and company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CompOffAllocation_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "requestId", "creditId" ON "CompOffAllocation"
  FOR EACH ROW EXECUTE FUNCTION "validate_compoff_allocation_company_scope"();

CREATE FUNCTION "validate_compoff_ledger_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "CompOffCredit" WHERE "id" = NEW."creditId" AND "companyId" = NEW."companyId")
    OR (NEW."requestId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "CompOffRequest" AS request
      JOIN "CompOffCredit" AS credit ON credit."id" = NEW."creditId"
      WHERE request."id" = NEW."requestId" AND request."companyId" = NEW."companyId" AND request."employeeId" = credit."employeeId"
    )) THEN
    RAISE EXCEPTION 'Comp-off ledger request and credit must belong to the selected company and employee';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CompOffLedgerEntry_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "creditId", "requestId" ON "CompOffLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "validate_compoff_ledger_company_scope"();

CREATE FUNCTION "prevent_compoff_ledger_mutation"() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Comp-off ledger entries are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CompOffLedgerEntry_append_only_trigger"
  BEFORE UPDATE OR DELETE ON "CompOffLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "prevent_compoff_ledger_mutation"();
