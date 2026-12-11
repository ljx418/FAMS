-- FSI-1 rework: ARC-1 C4 forward shadow ledger.
--
-- Generated from backend/prisma/schema.prisma. NOT applied to any production database:
-- the runtime and transport suites build a throwaway database from the same schema, and
-- prisma/dev.db is asserted byte-identical before and after every run.
--
-- Additive only. It creates three tables and their indexes; it drops and alters nothing.

CREATE TABLE IF NOT EXISTS "AssetStrategyAssignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "symbol" TEXT NOT NULL DEFAULT '',
    "strategyId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'user_configured',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AssetStrategyAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AssetStrategyAssignment_identity_key"
    ON "AssetStrategyAssignment"("userId", "scope", "accountKey", "basketId", "symbol");
CREATE INDEX IF NOT EXISTS "AssetStrategyAssignment_userId_strategyId_idx"
    ON "AssetStrategyAssignment"("userId", "strategyId");

CREATE TABLE IF NOT EXISTS "ForwardShadowRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "strategyId" TEXT NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decisionDate" TEXT NOT NULL,
    "intendedExecutionDate" TEXT,
    "sessionFinality" TEXT NOT NULL,
    "expectedSymbolsJson" TEXT NOT NULL DEFAULT '[]',
    "expectedSymbolCount" INTEGER NOT NULL DEFAULT 0,
    "writtenSymbolCount" INTEGER NOT NULL DEFAULT 0,
    "blockedSymbolCount" INTEGER NOT NULL DEFAULT 0,
    "portfolioDecisionJson" TEXT NOT NULL DEFAULT '{}',
    "blockedReasonsJson" TEXT NOT NULL DEFAULT '[]',
    "inputHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL DEFAULT '',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    CONSTRAINT "ForwardShadowRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- One run identity. A concurrent second call for the same identity joins this row instead
-- of creating a duplicate or failing on a unique violation.
CREATE UNIQUE INDEX IF NOT EXISTS "ForwardShadowRun_identity_key"
    ON "ForwardShadowRun"("userId", "accountKey", "basketId", "strategyId", "tradingDate", "runKey");
CREATE INDEX IF NOT EXISTS "ForwardShadowRun_lookup_idx"
    ON "ForwardShadowRun"("userId", "strategyId", "tradingDate");

CREATE TABLE IF NOT EXISTS "ForwardShadowObservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountKey" TEXT NOT NULL DEFAULT '',
    "basketId" TEXT NOT NULL DEFAULT '',
    "symbol" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "baselineCandidateId" TEXT NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "decisionDate" TEXT NOT NULL,
    "intendedExecutionDate" TEXT,
    "signalAsOf" TEXT NOT NULL,
    "groupId" TEXT,
    "inFrozenUniverse" BOOLEAN NOT NULL DEFAULT false,
    "selectedByCandidate" BOOLEAN NOT NULL DEFAULT false,
    "selectedByBaseline" BOOLEAN NOT NULL DEFAULT false,
    "sessionFinality" TEXT NOT NULL,
    "qfqCloseOnDecision" REAL,
    "rawReferencePrice" REAL,
    -- Always NULL: the shadow never fills.
    "actualShadowFill" REAL,
    "actualShadowFillDate" TEXT,
    "candidateTargetWeight" REAL,
    "baselineTargetWeight" REAL,
    "candidateHeldWeight" REAL,
    "tradeBand" REAL,
    "tradeBandBreached" BOOLEAN NOT NULL DEFAULT false,
    "signalJson" TEXT NOT NULL DEFAULT '{}',
    "inputHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL,
    "completeness" TEXT NOT NULL,
    "blockedReason" TEXT,
    "runKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ForwardShadowObservation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ForwardShadowRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ForwardShadowObservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Append-only per instrument. A completed record is never silently overwritten.
CREATE UNIQUE INDEX IF NOT EXISTS "ForwardShadowObservation_identity_key"
    ON "ForwardShadowObservation"("userId", "accountKey", "basketId", "strategyId", "symbol", "tradingDate", "runKey");
CREATE INDEX IF NOT EXISTS "ForwardShadowObservation_lookup_idx"
    ON "ForwardShadowObservation"("userId", "strategyId", "tradingDate");
CREATE INDEX IF NOT EXISTS "ForwardShadowObservation_runId_idx"
    ON "ForwardShadowObservation"("runId");
