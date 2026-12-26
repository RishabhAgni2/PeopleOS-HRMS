CREATE TYPE "ExpenseStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "ExpenseCategory" AS ENUM ('TRANSPORT', 'MEALS', 'LODGING', 'SUPPLIES', 'COMMUNICATION', 'OTHER');

CREATE TABLE "ExpenseClaim" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "category" "ExpenseCategory" NOT NULL,
  "expenseDate" DATE NOT NULL,
  "merchant" VARCHAR(120),
  "description" VARCHAR(1200) NOT NULL,
  "status" "ExpenseStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "decisionNote" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExpenseClaim_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ExpenseClaim_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "ExpenseClaim_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "ExpenseClaim_review_state_check" CHECK (
    ("status" = 'PENDING' AND "reviewedAt" IS NULL AND "reviewedByUserId" IS NULL AND "decisionNote" IS NULL)
    OR ("status" IN ('APPROVED', 'REJECTED') AND "reviewedAt" IS NOT NULL AND "reviewedByUserId" IS NOT NULL
      AND ("status" <> 'REJECTED' OR NULLIF(BTRIM("decisionNote"), '') IS NOT NULL))
    OR ("status" = 'CANCELLED' AND "reviewedAt" IS NULL AND "reviewedByUserId" IS NULL)
  ),
  CONSTRAINT "ExpenseClaim_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ExpenseClaim_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ExpenseClaim_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ExpenseClaim_companyId_createdAt_id_idx"
  ON "ExpenseClaim"("companyId", "createdAt", "id");
CREATE INDEX "ExpenseClaim_companyId_status_createdAt_id_idx"
  ON "ExpenseClaim"("companyId", "status", "createdAt", "id");
CREATE INDEX "ExpenseClaim_companyId_employeeId_expenseDate_idx"
  ON "ExpenseClaim"("companyId", "employeeId", "expenseDate");
CREATE INDEX "ExpenseClaim_companyId_employeeId_createdAt_id_idx"
  ON "ExpenseClaim"("companyId", "employeeId", "createdAt", "id");
CREATE INDEX "ExpenseClaim_companyId_employeeId_status_createdAt_id_idx"
  ON "ExpenseClaim"("companyId", "employeeId", "status", "createdAt", "id");

CREATE FUNCTION "validate_expense_claim_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId"
  ) THEN
    RAISE EXCEPTION 'Expense employee must belong to the selected company';
  END IF;

  IF NEW."reviewedByUserId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Membership"
    WHERE "companyId" = NEW."companyId" AND "userId" = NEW."reviewedByUserId"
  ) THEN
    RAISE EXCEPTION 'Expense reviewer must belong to the selected company';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ExpenseClaim_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId", "reviewedByUserId"
  ON "ExpenseClaim"
  FOR EACH ROW EXECUTE FUNCTION "validate_expense_claim_company_scope"();
