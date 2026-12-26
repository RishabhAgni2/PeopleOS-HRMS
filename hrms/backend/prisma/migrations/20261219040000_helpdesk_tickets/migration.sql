CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED', 'CLOSED');
CREATE TYPE "SupportTicketCategory" AS ENUM ('ATTENDANCE', 'PAYROLL', 'LEAVE', 'ACCESS', 'WORKPLACE', 'OTHER');
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

CREATE TABLE "SupportTicket" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "subject" VARCHAR(160) NOT NULL,
  "description" VARCHAR(4000) NOT NULL,
  "category" "SupportTicketCategory" NOT NULL DEFAULT 'OTHER',
  "priority" "SupportTicketPriority" NOT NULL DEFAULT 'NORMAL',
  "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
  "assignedToUserId" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportTicket_state_check" CHECK (
    (("status" IN ('RESOLVED', 'CLOSED')) = ("resolvedAt" IS NOT NULL))
    AND (("status" = 'CLOSED') = ("closedAt" IS NOT NULL))
  ),
  CONSTRAINT "SupportTicket_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "SupportTicketMessage" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "body" VARCHAR(4000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportTicketMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportTicketMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportTicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportTicketMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "SupportTicket_companyId_updatedAt_id_idx" ON "SupportTicket"("companyId", "updatedAt", "id");
CREATE INDEX "SupportTicket_companyId_status_updatedAt_id_idx" ON "SupportTicket"("companyId", "status", "updatedAt", "id");
CREATE INDEX "SupportTicket_companyId_employeeId_updatedAt_id_idx" ON "SupportTicket"("companyId", "employeeId", "updatedAt", "id");
CREATE INDEX "SupportTicketMessage_companyId_ticketId_createdAt_id_idx" ON "SupportTicketMessage"("companyId", "ticketId", "createdAt", "id");
CREATE INDEX "SupportTicketMessage_authorUserId_createdAt_idx" ON "SupportTicketMessage"("authorUserId", "createdAt");

CREATE FUNCTION "validate_support_ticket_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Helpdesk ticket employee must belong to the selected company';
  END IF;
  IF NEW."assignedToUserId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Membership" WHERE "companyId" = NEW."companyId" AND "userId" = NEW."assignedToUserId"
  ) THEN
    RAISE EXCEPTION 'Helpdesk assignee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupportTicket_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "employeeId", "assignedToUserId" ON "SupportTicket"
  FOR EACH ROW EXECUTE FUNCTION "validate_support_ticket_company_scope"();

CREATE FUNCTION "validate_support_ticket_message_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "SupportTicket" WHERE "id" = NEW."ticketId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Helpdesk message ticket must belong to the selected company';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Membership" WHERE "companyId" = NEW."companyId" AND "userId" = NEW."authorUserId") THEN
    RAISE EXCEPTION 'Helpdesk message author must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupportTicketMessage_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "ticketId", "authorUserId" ON "SupportTicketMessage"
  FOR EACH ROW EXECUTE FUNCTION "validate_support_ticket_message_company_scope"();
