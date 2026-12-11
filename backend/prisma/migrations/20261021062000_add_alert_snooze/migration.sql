CREATE TABLE "AlertSnooze" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "alertId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "expiresAt" DATETIME NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" DATETIME
);

CREATE INDEX "AlertSnooze_alertId_revokedAt_expiresAt_idx" ON "AlertSnooze"("alertId", "revokedAt", "expiresAt");
CREATE INDEX "AlertSnooze_userId_expiresAt_idx" ON "AlertSnooze"("userId", "expiresAt");
