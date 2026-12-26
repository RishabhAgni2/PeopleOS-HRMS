CREATE TYPE "AssetStatus" AS ENUM ('AVAILABLE', 'ASSIGNED', 'RETIRED');

CREATE TABLE "CompanyAsset" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "assetCode" VARCHAR(60) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "category" VARCHAR(60) NOT NULL,
  "serialNumber" VARCHAR(120),
  "notes" VARCHAR(500),
  "status" "AssetStatus" NOT NULL DEFAULT 'AVAILABLE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CompanyAsset_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompanyAsset_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AssetAssignment" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "assetId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "activeAssetId" TEXT,
  "assignedByUserId" TEXT NOT NULL,
  "returnedByUserId" TEXT,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "returnedAt" TIMESTAMP(3),
  "notes" VARCHAR(500),
  "returnNotes" VARCHAR(500),
  CONSTRAINT "AssetAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AssetAssignment_active_return_state_check" CHECK (
    ("returnedAt" IS NULL AND "activeAssetId" = "assetId" AND "returnedByUserId" IS NULL)
    OR ("returnedAt" IS NOT NULL AND "activeAssetId" IS NULL AND "returnedByUserId" IS NOT NULL)
  ),
  CONSTRAINT "AssetAssignment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AssetAssignment_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "CompanyAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AssetAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CompanyAsset_companyId_assetCode_key" ON "CompanyAsset"("companyId", "assetCode");
CREATE UNIQUE INDEX "CompanyAsset_companyId_serialNumber_key" ON "CompanyAsset"("companyId", "serialNumber");
CREATE INDEX "CompanyAsset_companyId_status_createdAt_idx" ON "CompanyAsset"("companyId", "status", "createdAt");
CREATE UNIQUE INDEX "AssetAssignment_activeAssetId_key" ON "AssetAssignment"("activeAssetId");
CREATE INDEX "AssetAssignment_companyId_employeeId_returnedAt_assignedAt_idx" ON "AssetAssignment"("companyId", "employeeId", "returnedAt", "assignedAt");
CREATE INDEX "AssetAssignment_assetId_returnedAt_idx" ON "AssetAssignment"("assetId", "returnedAt");

CREATE FUNCTION "validate_asset_assignment_company_scope"() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "CompanyAsset" WHERE "id" = NEW."assetId" AND "companyId" = NEW."companyId")
    OR NOT EXISTS (SELECT 1 FROM "Employee" WHERE "id" = NEW."employeeId" AND "companyId" = NEW."companyId") THEN
    RAISE EXCEPTION 'Asset and employee must belong to the selected company';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AssetAssignment_company_scope_trigger"
  BEFORE INSERT OR UPDATE OF "companyId", "assetId", "employeeId"
  ON "AssetAssignment"
  FOR EACH ROW EXECUTE FUNCTION "validate_asset_assignment_company_scope"();
