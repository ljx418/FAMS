CREATE TABLE "FundExposureSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "assetId" TEXT NOT NULL,
    "reportDate" DATETIME NOT NULL,
    "publishedAt" DATETIME NOT NULL,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "exposureType" TEXT NOT NULL,
    "sourceProvider" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "rawStockPct" REAL,
    "rawBondPct" REAL,
    "rawGoldPct" REAL,
    "rawCashPct" REAL,
    "rawOtherPct" REAL,
    "normalizedStockPct" REAL NOT NULL,
    "normalizedBondPct" REAL NOT NULL,
    "normalizedGoldPct" REAL NOT NULL,
    "recognizedRiskPct" REAL NOT NULL,
    "normalizationMethod" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "uncertaintyPctPoint" REAL NOT NULL,
    "minimumTargetExposurePct" REAL,
    "schemaVersion" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "evidenceRefsJson" TEXT NOT NULL DEFAULT '[]',
    "supersedesId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FundExposureSnapshot_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FundExposureSnapshot_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "FundExposureSnapshot" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FundExposureSnapshot_assetId_reportDate_sourceHash_key" ON "FundExposureSnapshot"("assetId", "reportDate", "sourceHash");
CREATE INDEX "FundExposureSnapshot_assetId_publishedAt_reportDate_idx" ON "FundExposureSnapshot"("assetId", "publishedAt", "reportDate");
CREATE INDEX "FundExposureSnapshot_sourceProvider_sourceHash_idx" ON "FundExposureSnapshot"("sourceProvider", "sourceHash");

CREATE TABLE "PortfolioExposureSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "operationId" TEXT,
    "positionSnapshotRef" TEXT,
    "accountTotal" REAL NOT NULL,
    "positionMarketValueTotal" REAL NOT NULL,
    "unreconciledAccountValue" REAL NOT NULL,
    "calculationMode" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "policyHash" TEXT NOT NULL,
    "asOf" DATETIME NOT NULL,
    "directAllocationJson" TEXT NOT NULL,
    "effectiveExposureJson" TEXT NOT NULL,
    "positionContributionsJson" TEXT NOT NULL,
    "fundExposureInputsJson" TEXT NOT NULL,
    "dataQualityJson" TEXT NOT NULL,
    "blockerCodesJson" TEXT NOT NULL DEFAULT '[]',
    "warningCodesJson" TEXT NOT NULL DEFAULT '[]',
    "inputHash" TEXT NOT NULL,
    "schemaVersion" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PortfolioExposureSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PortfolioExposureSnapshot_userId_inputHash_key" ON "PortfolioExposureSnapshot"("userId", "inputHash");
CREATE INDEX "PortfolioExposureSnapshot_userId_asOf_idx" ON "PortfolioExposureSnapshot"("userId", "asOf");
CREATE INDEX "PortfolioExposureSnapshot_operationId_idx" ON "PortfolioExposureSnapshot"("operationId");

ALTER TABLE "DailyReviewRun" ADD COLUMN "portfolioExposureSnapshotId" TEXT;
CREATE INDEX "DailyReviewRun_portfolioExposureSnapshotId_idx" ON "DailyReviewRun"("portfolioExposureSnapshotId");
