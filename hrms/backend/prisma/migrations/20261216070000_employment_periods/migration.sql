CREATE TYPE "EmploymentStartReason" AS ENUM ('HIRE', 'REHIRE');
CREATE TYPE "EmploymentEndReason" AS ENUM ('OFFBOARDING');

CREATE TABLE "EmploymentPeriod" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "activeEmployeeId" TEXT,
  "startDate" DATE NOT NULL,
  "endDate" DATE,
  "startReason" "EmploymentStartReason" NOT NULL,
  "endReason" "EmploymentEndReason",
  "reason" VARCHAR(500),
  "startedByUserId" TEXT,
  "endedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmploymentPeriod_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmploymentPeriod_state_check" CHECK (
    ("endDate" IS NULL AND "activeEmployeeId" = "employeeId" AND "endReason" IS NULL AND "endedByUserId" IS NULL)
    OR ("endDate" IS NOT NULL AND "activeEmployeeId" IS NULL AND "endReason" IS NOT NULL AND "endedByUserId" IS NOT NULL)
  ),
  CONSTRAINT "EmploymentPeriod_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmploymentPeriod_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EmploymentPeriod_activeEmployeeId_key" ON "EmploymentPeriod"("activeEmployeeId");
CREATE INDEX "EmploymentPeriod_companyId_employeeId_startDate_idx" ON "EmploymentPeriod"("companyId", "employeeId", "startDate");
CREATE INDEX "EmploymentPeriod_employeeId_endDate_idx" ON "EmploymentPeriod"("employeeId", "endDate");

INSERT INTO "EmploymentPeriod" (
  "id", "companyId", "employeeId", "activeEmployeeId", "startDate", "endDate",
  "startReason", "endReason", "reason", "startedByUserId", "endedByUserId", "createdAt"
)
SELECT
  'legacy-employment-' || md5(employee."id"),
  employee."companyId",
  employee."id",
  CASE WHEN employee."status" = 'ACTIVE' AND exit_case."id" IS NULL THEN employee."id" ELSE NULL END,
  COALESCE(employee."joiningDate"::date, employee."createdAt"::date),
  exit_case."lastWorkingDate"::date,
  'HIRE'::"EmploymentStartReason",
  CASE WHEN exit_case."id" IS NULL THEN NULL ELSE 'OFFBOARDING'::"EmploymentEndReason" END,
  NULL,
  NULL,
  exit_case."completedByUserId",
  CURRENT_TIMESTAMP
FROM "Employee" employee
LEFT JOIN LATERAL (
  SELECT "id", "lastWorkingDate", "completedByUserId"
  FROM "OffboardingCase"
  WHERE "companyId" = employee."companyId"
    AND "employeeId" = employee."id"
    AND "status" = 'COMPLETED'
  ORDER BY "completedAt" DESC, "createdAt" DESC
  LIMIT 1
) exit_case ON TRUE
WHERE employee."status" = 'ACTIVE' OR exit_case."id" IS NOT NULL;

CREATE FUNCTION "validate_employment_period_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Employment period employee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "EmploymentPeriod_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId"
  ON "EmploymentPeriod"
  FOR EACH ROW EXECUTE FUNCTION "validate_employment_period_company_scope"();
