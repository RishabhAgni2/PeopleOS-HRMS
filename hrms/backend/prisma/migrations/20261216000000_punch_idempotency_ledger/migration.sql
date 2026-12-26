CREATE TYPE "PunchOperation" AS ENUM ('PUNCH_IN', 'PUNCH_OUT');

CREATE TABLE "PunchIdempotency" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "operation" "PunchOperation" NOT NULL,
  "key" VARCHAR(128) NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "responseStatus" INTEGER,
  "responseBody" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PunchIdempotency_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PunchIdempotency_response_pair_check" CHECK (("responseStatus" IS NULL) = ("responseBody" IS NULL))
);

CREATE TABLE "PunchEvent" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "attendanceId" TEXT NOT NULL,
  "idempotencyId" TEXT NOT NULL,
  "operation" "PunchOperation" NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "accuracyMeters" DOUBLE PRECISION,
  CONSTRAINT "PunchEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PunchIdempotency_companyId_employeeId_operation_key_key"
  ON "PunchIdempotency"("companyId", "employeeId", "operation", "key");
CREATE INDEX "PunchIdempotency_createdAt_idx" ON "PunchIdempotency"("createdAt");
CREATE UNIQUE INDEX "PunchEvent_idempotencyId_key" ON "PunchEvent"("idempotencyId");
CREATE INDEX "PunchEvent_companyId_employeeId_occurredAt_idx"
  ON "PunchEvent"("companyId", "employeeId", "occurredAt");
CREATE INDEX "PunchEvent_attendanceId_occurredAt_idx" ON "PunchEvent"("attendanceId", "occurredAt");

ALTER TABLE "PunchIdempotency"
  ADD CONSTRAINT "PunchIdempotency_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PunchIdempotency"
  ADD CONSTRAINT "PunchIdempotency_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PunchEvent"
  ADD CONSTRAINT "PunchEvent_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PunchEvent"
  ADD CONSTRAINT "PunchEvent_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PunchEvent"
  ADD CONSTRAINT "PunchEvent_attendanceId_fkey"
  FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PunchEvent"
  ADD CONSTRAINT "PunchEvent_idempotencyId_fkey"
  FOREIGN KEY ("idempotencyId") REFERENCES "PunchIdempotency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "peopleos_reject_punch_event_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PunchEvent rows are append-only';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PunchEvent_no_update"
  BEFORE UPDATE ON "PunchEvent"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_punch_event_mutation"();
CREATE TRIGGER "PunchEvent_no_delete"
  BEFORE DELETE ON "PunchEvent"
  FOR EACH ROW EXECUTE FUNCTION "peopleos_reject_punch_event_mutation"();
