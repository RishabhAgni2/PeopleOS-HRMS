CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'REVIEWED', 'FINALIZED');

CREATE TABLE "EmployeeCompensation" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "monthlyBasePay" DECIMAL(12,2) NOT NULL,
  "monthlyFixedAllowances" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "monthlyDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeCompensation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeCompensation_amounts_check" CHECK (
    "monthlyBasePay" >= 0 AND "monthlyFixedAllowances" >= 0
    AND "monthlyDeductions" >= 0
    AND "monthlyDeductions" <= "monthlyBasePay" + "monthlyFixedAllowances"
  )
);

CREATE TABLE "PayrollRun" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
  "createdByUserId" TEXT NOT NULL,
  "reviewedByUserId" TEXT,
  "finalizedByUserId" TEXT,
  "finalizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PayrollRun_period_check" CHECK ("periodEnd" >= "periodStart")
);

CREATE TABLE "PayrollLine" (
  "id" TEXT NOT NULL,
  "payrollRunId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "employeeCode" TEXT NOT NULL,
  "employeeName" TEXT NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "basePay" DECIMAL(12,2) NOT NULL,
  "fixedAllowances" DECIMAL(12,2) NOT NULL,
  "deductions" DECIMAL(12,2) NOT NULL,
  "grossPay" DECIMAL(12,2) NOT NULL,
  "netPay" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PayrollLine_amounts_check" CHECK (
    "basePay" >= 0 AND "fixedAllowances" >= 0 AND "deductions" >= 0
    AND "grossPay" = "basePay" + "fixedAllowances"
    AND "netPay" = "grossPay" - "deductions"
  )
);

CREATE UNIQUE INDEX "EmployeeCompensation_employeeId_key" ON "EmployeeCompensation"("employeeId");
CREATE INDEX "EmployeeCompensation_companyId_effectiveFrom_idx" ON "EmployeeCompensation"("companyId", "effectiveFrom");
CREATE UNIQUE INDEX "PayrollRun_companyId_periodStart_key" ON "PayrollRun"("companyId", "periodStart");
CREATE INDEX "PayrollRun_companyId_status_periodStart_idx" ON "PayrollRun"("companyId", "status", "periodStart");
CREATE UNIQUE INDEX "PayrollLine_payrollRunId_employeeId_key" ON "PayrollLine"("payrollRunId", "employeeId");
CREATE INDEX "PayrollLine_employeeId_createdAt_idx" ON "PayrollLine"("employeeId", "createdAt");

ALTER TABLE "EmployeeCompensation"
  ADD CONSTRAINT "EmployeeCompensation_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeCompensation"
  ADD CONSTRAINT "EmployeeCompensation_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayrollRun"
  ADD CONSTRAINT "PayrollRun_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollLine"
  ADD CONSTRAINT "PayrollLine_payrollRunId_fkey"
  FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollLine"
  ADD CONSTRAINT "PayrollLine_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "peopleos_reject_payroll_line_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PayrollLine snapshots are immutable';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PayrollLine_no_update"
  BEFORE UPDATE ON "PayrollLine"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_payroll_line_mutation"();
CREATE TRIGGER "PayrollLine_no_delete"
  BEFORE DELETE ON "PayrollLine"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_payroll_line_mutation"();
