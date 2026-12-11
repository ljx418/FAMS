CREATE TABLE IF NOT EXISTS "PortfolioAllocationPlanVersion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "planKey" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "schemaVersion" TEXT NOT NULL,
  "planJson" TEXT NOT NULL,
  "planHash" TEXT NOT NULL,
  "sourceOperationId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL,
  "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_userId_planKey_version_key"
  ON "PortfolioAllocationPlanVersion"("userId", "planKey", "version");
CREATE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_active_idx"
  ON "PortfolioAllocationPlanVersion"("userId", "planKey", "status");
CREATE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_hash_idx"
  ON "PortfolioAllocationPlanVersion"("userId", "planKey", "planHash");

