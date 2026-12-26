CREATE TYPE "LeaveAccrualMode" AS ENUM ('UPFRONT', 'MONTHLY');

ALTER TYPE "LeaveBalanceAction" ADD VALUE IF NOT EXISTS 'ACCRUE';
ALTER TYPE "LeaveBalanceAction" ADD VALUE IF NOT EXISTS 'CARRY_FORWARD';

ALTER TABLE "LeaveType"
  ADD COLUMN "accrualMode" "LeaveAccrualMode" NOT NULL DEFAULT 'UPFRONT',
  ADD COLUMN "monthlyAccrualUnits" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "carryForwardLimitUnits" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LeaveType"
  ADD CONSTRAINT "LeaveType_accrual_policy_check" CHECK (
    "annualAllowanceUnits" >= 0
    AND "monthlyAccrualUnits" >= 0
    AND "carryForwardLimitUnits" >= 0
    AND (
      ("accrualMode" = 'UPFRONT' AND "monthlyAccrualUnits" = 0)
      OR
      ("accrualMode" = 'MONTHLY' AND "monthlyAccrualUnits" > 0 AND "monthlyAccrualUnits" * 12 <= "annualAllowanceUnits")
    )
  );
