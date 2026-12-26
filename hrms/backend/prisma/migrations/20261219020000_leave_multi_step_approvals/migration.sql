CREATE TYPE "LeaveApprovalMode" AS ENUM ('SINGLE', 'MANAGER_THEN_ADMIN');

ALTER TABLE "LeaveRequest"
  ADD COLUMN "approvalMode" "LeaveApprovalMode" NOT NULL DEFAULT 'SINGLE',
  ADD COLUMN "approvalStep" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LeaveRequest"
  ADD CONSTRAINT "LeaveRequest_approval_step_check"
  CHECK (
    ("approvalMode" = 'SINGLE' AND "approvalStep" = 0)
    OR ("approvalMode" = 'MANAGER_THEN_ADMIN' AND "approvalStep" IN (0, 1))
  );

CREATE INDEX "LeaveRequest_companyId_status_approvalStep_idx"
  ON "LeaveRequest"("companyId", "status", "approvalStep");

ALTER TABLE "LeaveApprovalAction"
  ADD COLUMN "approverRole" "Role",
  ADD COLUMN "approvalStep" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LeaveApprovalAction"
  ADD CONSTRAINT "LeaveApprovalAction_approval_step_check"
  CHECK ("approvalStep" IN (0, 1));
