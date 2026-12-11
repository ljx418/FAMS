-- FSI-2: read-only virtual execution and cross-session NAV ledger.
--
-- Additive only. These tables are deliberately isolated from Position, Order,
-- Transaction and Operation. Applying this migration cannot place or submit a trade.

CREATE TABLE IF NOT EXISTS "ForwardShadowPortfolio" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "strategyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "costScenarioBps" INTEGER NOT NULL,
    "initialEquity" REAL NOT NULL,
    "cash" REAL NOT NULL,
    "marketValue" REAL NOT NULL DEFAULT 0,
    "equity" REAL NOT NULL,
    "peakEquity" REAL NOT NULL,
    "cumulativeFees" REAL NOT NULL DEFAULT 0,
    "cumulativeTurnover" REAL NOT NULL DEFAULT 0,
    "stateAsOf" TEXT NOT NULL,
    "positionsJson" TEXT NOT NULL DEFAULT '[]',
    "riskStateJson" TEXT NOT NULL DEFAULT '{}',
    "inputHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ForwardShadowPortfolio_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ForwardShadowPortfolio_identity_key"
    ON "ForwardShadowPortfolio"("userId", "accountKey", "basketId", "strategyId", "candidateId", "costScenarioBps");
CREATE INDEX IF NOT EXISTS "ForwardShadowPortfolio_lookup_idx"
    ON "ForwardShadowPortfolio"("userId", "strategyId", "stateAsOf");

CREATE TABLE IF NOT EXISTS "ForwardShadowVirtualExecution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "portfolioId" TEXT NOT NULL,
    "sourceRunId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "strategyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "costScenarioBps" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "decisionDate" TEXT NOT NULL,
    "executionDate" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "blockedReason" TEXT,
    "targetWeight" REAL NOT NULL,
    "beforeQuantity" REAL NOT NULL,
    "requestedQuantity" REAL NOT NULL,
    "filledQuantity" REAL NOT NULL,
    "afterQuantity" REAL NOT NULL,
    "rawExecutionPrice" REAL,
    "adjustedFillPrice" REAL,
    "grossAmount" REAL NOT NULL DEFAULT 0,
    "feeAmount" REAL NOT NULL DEFAULT 0,
    "evidenceJson" TEXT NOT NULL DEFAULT '{}',
    "inputHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ForwardShadowVirtualExecution_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "ForwardShadowPortfolio" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ForwardShadowVirtualExecution_sourceRunId_fkey" FOREIGN KEY ("sourceRunId") REFERENCES "ForwardShadowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ForwardShadowVirtualExecution_identity_key"
    ON "ForwardShadowVirtualExecution"("portfolioId", "sourceRunId", "symbol");
CREATE INDEX IF NOT EXISTS "ForwardShadowVirtualExecution_lookup_idx"
    ON "ForwardShadowVirtualExecution"("userId", "strategyId", "executionDate");
CREATE INDEX IF NOT EXISTS "ForwardShadowVirtualExecution_sourceRunId_idx"
    ON "ForwardShadowVirtualExecution"("sourceRunId");

CREATE TABLE IF NOT EXISTS "ForwardShadowNavSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "portfolioId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "strategyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "costScenarioBps" INTEGER NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "cash" REAL NOT NULL,
    "marketValue" REAL NOT NULL,
    "equity" REAL NOT NULL,
    "peakEquity" REAL NOT NULL,
    "dailyReturn" REAL NOT NULL,
    "cumulativeReturn" REAL NOT NULL,
    "drawdown" REAL NOT NULL,
    "turnover" REAL NOT NULL,
    "feeAmount" REAL NOT NULL,
    "positionsJson" TEXT NOT NULL DEFAULT '[]',
    "completeness" TEXT NOT NULL,
    "blockedReasonsJson" TEXT NOT NULL DEFAULT '[]',
    "inputHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ForwardShadowNavSnapshot_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "ForwardShadowPortfolio" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ForwardShadowNavSnapshot_identity_key"
    ON "ForwardShadowNavSnapshot"("portfolioId", "tradingDate");
CREATE INDEX IF NOT EXISTS "ForwardShadowNavSnapshot_lookup_idx"
    ON "ForwardShadowNavSnapshot"("userId", "strategyId", "tradingDate");
