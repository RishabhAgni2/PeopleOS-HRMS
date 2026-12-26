CREATE TYPE "ShiftSwapStatus" AS ENUM (
  'PENDING_PARTNER',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED'
);

CREATE TABLE "ShiftSwapRequest" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "requesterEmployeeId" TEXT NOT NULL,
  "partnerEmployeeId" TEXT NOT NULL,
  "requesterDate" TIMESTAMP(3) NOT NULL,
  "partnerDate" TIMESTAMP(3) NOT NULL,
  "requesterShiftId" TEXT NOT NULL,
  "partnerShiftId" TEXT NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "status" "ShiftSwapStatus" NOT NULL DEFAULT 'PENDING_PARTNER',
  "partnerRespondedAt" TIMESTAMP(3),
  "approverId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShiftSwapRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShiftSwapRequest_distinct_employees_check" CHECK ("requesterEmployeeId" <> "partnerEmployeeId"),
  CONSTRAINT "ShiftSwapRequest_distinct_dates_check" CHECK ("requesterDate" <> "partnerDate"),
  CONSTRAINT "ShiftSwapRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftSwapRequest_requesterEmployeeId_fkey" FOREIGN KEY ("requesterEmployeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftSwapRequest_partnerEmployeeId_fkey" FOREIGN KEY ("partnerEmployeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShiftSwapRequest_requesterShiftId_fkey" FOREIGN KEY ("requesterShiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShiftSwapRequest_partnerShiftId_fkey" FOREIGN KEY ("partnerShiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ShiftSwapRequest_companyId_status_createdAt_idx"
  ON "ShiftSwapRequest"("companyId", "status", "createdAt");
CREATE INDEX "ShiftSwapRequest_requesterEmployeeId_requesterDate_idx"
  ON "ShiftSwapRequest"("requesterEmployeeId", "requesterDate");
CREATE INDEX "ShiftSwapRequest_partnerEmployeeId_partnerDate_idx"
  ON "ShiftSwapRequest"("partnerEmployeeId", "partnerDate");

CREATE FUNCTION "validate_shift_swap_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."requesterEmployeeId" AND "companyId" = NEW."companyId")
    OR NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."partnerEmployeeId" AND "companyId" = NEW."companyId")
    OR NOT EXISTS (SELECT 1 FROM "Shift" WHERE "id" = NEW."requesterShiftId" AND "companyId" = NEW."companyId")
    OR NOT EXISTS (SELECT 1 FROM "Shift" WHERE "id" = NEW."partnerShiftId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Shift swap employees and shifts must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ShiftSwapRequest_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "requesterEmployeeId", "partnerEmployeeId", "requesterShiftId", "partnerShiftId"
  ON "ShiftSwapRequest"
  FOR EACH ROW EXECUTE FUNCTION "validate_shift_swap_company_scope"();
