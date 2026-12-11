CREATE TABLE "ManagedStrategyConfigVersion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "strategyKey" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "schemaVersion" TEXT NOT NULL,
  "configJson" TEXT NOT NULL,
  "configHash" TEXT NOT NULL,
  "reason" TEXT,
  "createdBy" TEXT NOT NULL,
  "activatedBy" TEXT,
  "activatedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "ManagedStrategyConfigVersion_userId_strategyKey_version_key"
  ON "ManagedStrategyConfigVersion"("userId", "strategyKey", "version");
CREATE INDEX "ManagedStrategyConfigVersion_userId_strategyKey_status_idx"
  ON "ManagedStrategyConfigVersion"("userId", "strategyKey", "status");
