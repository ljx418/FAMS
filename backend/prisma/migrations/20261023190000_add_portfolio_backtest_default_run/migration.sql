CREATE TABLE "PortfolioBacktestDefaultRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "workflowKey" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "pinnedBy" TEXT NOT NULL,
  "pinnedAt" DATETIME NOT NULL,
  "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "PortfolioBacktestDefaultRun_userId_workflowKey_key"
  ON "PortfolioBacktestDefaultRun"("userId", "workflowKey");

CREATE INDEX "PortfolioBacktestDefaultRun_operationId_idx"
  ON "PortfolioBacktestDefaultRun"("operationId");
