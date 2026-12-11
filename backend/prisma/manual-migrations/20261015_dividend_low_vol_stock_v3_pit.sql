PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;

-- DLV3-DATA-101: normalized point-in-time entities for
-- dividend_low_vol_stock_v3. Additive only: no existing table, column,
-- index or constraint is renamed, dropped or altered.
--
-- Three-state columns are closed-set TEXT ('true' | 'false' | 'unknown').
-- They are never BOOLEAN so that "unknown" cannot silently become false.

CREATE TABLE IF NOT EXISTS "Dlv3IndexMembershipInterval" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "indexCode" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "effectiveFrom" DATETIME NOT NULL,
  "effectiveTo" DATETIME,
  "observedAt" DATETIME NOT NULL,
  "provider" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "evidenceGrade" TEXT NOT NULL DEFAULT 'research_only',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3IndexMembershipInterval_evidenceGrade_chk"
    CHECK ("evidenceGrade" IN ('authoritative','cross_checked','research_only','insufficient')),
  CONSTRAINT "Dlv3IndexMembershipInterval_range_chk"
    CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom"),
  CONSTRAINT "Dlv3IndexMembershipInterval_payloadHash_chk"
    CHECK (length("payloadHash") = 64)
);

CREATE UNIQUE INDEX IF NOT EXISTS "Dlv3IndexMembershipInterval_identity_key"
  ON "Dlv3IndexMembershipInterval"("indexCode","symbol","effectiveFrom","provider","payloadHash");
CREATE INDEX IF NOT EXISTS "Dlv3IndexMembershipInterval_indexCode_effectiveFrom_effectiveTo_idx"
  ON "Dlv3IndexMembershipInterval"("indexCode","effectiveFrom","effectiveTo");
CREATE INDEX IF NOT EXISTS "Dlv3IndexMembershipInterval_symbol_effectiveFrom_effectiveTo_idx"
  ON "Dlv3IndexMembershipInterval"("symbol","effectiveFrom","effectiveTo");

CREATE TABLE IF NOT EXISTS "Dlv3SecurityDailyState" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "symbol" TEXT NOT NULL,
  "tradeDate" DATETIME NOT NULL,
  "listedState" TEXT NOT NULL DEFAULT 'unknown',
  "delistedState" TEXT NOT NULL DEFAULT 'unknown',
  "isStState" TEXT NOT NULL DEFAULT 'unknown',
  "suspendedState" TEXT NOT NULL DEFAULT 'unknown',
  "touchedLimitUpState" TEXT NOT NULL DEFAULT 'unknown',
  "touchedLimitDownState" TEXT NOT NULL DEFAULT 'unknown',
  "closedLimitUpState" TEXT NOT NULL DEFAULT 'unknown',
  "closedLimitDownState" TEXT NOT NULL DEFAULT 'unknown',
  "atOpenLimitUpState" TEXT NOT NULL DEFAULT 'unknown',
  "atOpenLimitDownState" TEXT NOT NULL DEFAULT 'unknown',
  "tradableAtOpenState" TEXT NOT NULL DEFAULT 'unknown',
  "boardRule" TEXT NOT NULL DEFAULT 'unknown',
  "observedAt" DATETIME NOT NULL,
  "provider" TEXT NOT NULL,
  "sourceRefsJson" TEXT NOT NULL DEFAULT '[]',
  "payloadHash" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3SecurityDailyState_tristate_chk" CHECK (
      "listedState" IN ('true','false','unknown')
  AND "delistedState" IN ('true','false','unknown')
  AND "isStState" IN ('true','false','unknown')
  AND "suspendedState" IN ('true','false','unknown')
  AND "touchedLimitUpState" IN ('true','false','unknown')
  AND "touchedLimitDownState" IN ('true','false','unknown')
  AND "closedLimitUpState" IN ('true','false','unknown')
  AND "closedLimitDownState" IN ('true','false','unknown')
  AND "atOpenLimitUpState" IN ('true','false','unknown')
  AND "atOpenLimitDownState" IN ('true','false','unknown')
  AND "tradableAtOpenState" IN ('true','false','unknown')
  ),
  CONSTRAINT "Dlv3SecurityDailyState_payloadHash_chk"
    CHECK (length("payloadHash") = 64)
);

CREATE UNIQUE INDEX IF NOT EXISTS "Dlv3SecurityDailyState_identity_key"
  ON "Dlv3SecurityDailyState"("symbol","tradeDate","provider","payloadHash");
CREATE INDEX IF NOT EXISTS "Dlv3SecurityDailyState_symbol_tradeDate_idx"
  ON "Dlv3SecurityDailyState"("symbol","tradeDate");
CREATE INDEX IF NOT EXISTS "Dlv3SecurityDailyState_tradeDate_tradableAtOpenState_idx"
  ON "Dlv3SecurityDailyState"("tradeDate","tradableAtOpenState");

CREATE TABLE IF NOT EXISTS "Dlv3PointInTimeFundamentalFact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "symbol" TEXT NOT NULL,
  "fieldName" TEXT NOT NULL,
  "valueText" TEXT,
  "unit" TEXT,
  "reportPeriod" TEXT NOT NULL,
  "announcementDate" DATETIME NOT NULL,
  "actualAnnouncementDate" DATETIME,
  "availableAt" DATETIME NOT NULL,
  "revisionId" TEXT NOT NULL DEFAULT 'r0',
  "validFrom" DATETIME,
  "validTo" DATETIME,
  "observedAt" DATETIME NOT NULL,
  "provider" TEXT NOT NULL,
  "sourceRefsJson" TEXT NOT NULL DEFAULT '[]',
  "payloadHash" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3PointInTimeFundamentalFact_availableAt_chk"
    CHECK ("availableAt" IS NOT NULL),
  CONSTRAINT "Dlv3PointInTimeFundamentalFact_payloadHash_chk"
    CHECK (length("payloadHash") = 64)
);

CREATE UNIQUE INDEX IF NOT EXISTS "Dlv3PointInTimeFundamentalFact_identity_key"
  ON "Dlv3PointInTimeFundamentalFact"("symbol","fieldName","reportPeriod","revisionId","provider","payloadHash");
CREATE INDEX IF NOT EXISTS "Dlv3PointInTimeFundamentalFact_symbol_fieldName_availableAt_idx"
  ON "Dlv3PointInTimeFundamentalFact"("symbol","fieldName","availableAt");
CREATE INDEX IF NOT EXISTS "Dlv3PointInTimeFundamentalFact_reportPeriod_availableAt_idx"
  ON "Dlv3PointInTimeFundamentalFact"("reportPeriod","availableAt");

CREATE TABLE IF NOT EXISTS "Dlv3CorporateActionFact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "symbol" TEXT NOT NULL,
  "actionIdentity" TEXT NOT NULL,
  "announcementDate" DATETIME,
  "recordDate" DATETIME,
  "exDate" DATETIME,
  "payoutDate" DATETIME,
  "actionType" TEXT NOT NULL DEFAULT 'cash_dividend',
  "grossCashPerShare" REAL,
  "bonusSharesPerShare" REAL,
  "splitRatio" REAL,
  "rightsRatio" REAL,
  "subscriptionPrice" REAL,
  "currency" TEXT NOT NULL DEFAULT 'CNY',
  "observedAt" DATETIME NOT NULL,
  "provider" TEXT NOT NULL,
  "sourceRefsJson" TEXT NOT NULL DEFAULT '[]',
  "payloadHash" TEXT NOT NULL,
  "verificationStatus" TEXT NOT NULL DEFAULT 'unverified',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3CorporateActionFact_verificationStatus_chk"
    CHECK ("verificationStatus" IN ('unverified','verified','fail_closed')),
  CONSTRAINT "Dlv3CorporateActionFact_payloadHash_chk"
    CHECK (length("payloadHash") = 64)
);

CREATE UNIQUE INDEX IF NOT EXISTS "Dlv3CorporateActionFact_identity_key"
  ON "Dlv3CorporateActionFact"("symbol","actionIdentity","provider","payloadHash");
CREATE INDEX IF NOT EXISTS "Dlv3CorporateActionFact_symbol_announcementDate_idx"
  ON "Dlv3CorporateActionFact"("symbol","announcementDate");
CREATE INDEX IF NOT EXISTS "Dlv3CorporateActionFact_symbol_recordDate_exDate_payoutDate_idx"
  ON "Dlv3CorporateActionFact"("symbol","recordDate","exDate","payoutDate");

CREATE TABLE IF NOT EXISTS "Dlv3ResearchRunManifest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "protocolHash" TEXT NOT NULL,
  "codeHash" TEXT,
  "datasetHash" TEXT,
  "sourceManifestHash" TEXT,
  "startedAt" DATETIME NOT NULL,
  "completedAt" DATETIME,
  "status" TEXT NOT NULL DEFAULT 'running',
  "artifactHashesJson" TEXT NOT NULL DEFAULT '[]',
  "warningsJson" TEXT NOT NULL DEFAULT '[]',
  "blockersJson" TEXT NOT NULL DEFAULT '[]',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3ResearchRunManifest_runId_key" UNIQUE ("runId"),
  CONSTRAINT "Dlv3ResearchRunManifest_status_chk"
    CHECK ("status" IN ('planned','running','candidate','accepted','rejected','failed','blocked'))
);

CREATE INDEX IF NOT EXISTS "Dlv3ResearchRunManifest_protocolHash_startedAt_idx"
  ON "Dlv3ResearchRunManifest"("protocolHash","startedAt");
CREATE INDEX IF NOT EXISTS "Dlv3ResearchRunManifest_datasetHash_status_idx"
  ON "Dlv3ResearchRunManifest"("datasetHash","status");

-- Historical industry intervals remain a blocker (no qualified PIT source
-- selected). The table exists so the gap is represented as data, not as a
-- silently absent concept; it stays empty until a qualified source exists.
CREATE TABLE IF NOT EXISTS "Dlv3HistoricalIndustryInterval" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "symbol" TEXT NOT NULL,
  "industryCode" TEXT NOT NULL,
  "industryName" TEXT NOT NULL,
  "classificationScheme" TEXT NOT NULL,
  "effectiveFrom" DATETIME NOT NULL,
  "effectiveTo" DATETIME,
  "observedAt" DATETIME NOT NULL,
  "provider" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "evidenceGrade" TEXT NOT NULL DEFAULT 'insufficient',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Dlv3HistoricalIndustryInterval_evidenceGrade_chk"
    CHECK ("evidenceGrade" IN ('authoritative','cross_checked','research_only','insufficient'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "Dlv3HistoricalIndustryInterval_identity_key"
  ON "Dlv3HistoricalIndustryInterval"("symbol","classificationScheme","industryCode","effectiveFrom","provider","payloadHash");
CREATE INDEX IF NOT EXISTS "Dlv3HistoricalIndustryInterval_symbol_effectiveFrom_effectiveTo_idx"
  ON "Dlv3HistoricalIndustryInterval"("symbol","effectiveFrom","effectiveTo");

CREATE TABLE IF NOT EXISTS "_FamsManualMigration" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "appliedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "detailsJson" TEXT NOT NULL DEFAULT '{}'
);
INSERT OR IGNORE INTO "_FamsManualMigration"("id","detailsJson") VALUES (
  '20261015_dividend_low_vol_stock_v3_pit',
  '{"schemaVersion":"fams.dlv3-pit.v1","scoped":true,"additive":true,"entities":["Dlv3IndexMembershipInterval","Dlv3SecurityDailyState","Dlv3PointInTimeFundamentalFact","Dlv3CorporateActionFact","Dlv3ResearchRunManifest","Dlv3HistoricalIndustryInterval"]}'
);

COMMIT;
PRAGMA foreign_keys=ON;
PRAGMA foreign_key_check;
PRAGMA integrity_check;
