import { createHash } from 'node:crypto';

export class Long25ArtifactError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'Long25ArtifactError'; }
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = (condition: unknown, code: string): void => { if (!condition) throw new Long25ArtifactError(code); };

export function validateLong25ReplayArtifact(replay: any): void {
  fail(replay?.window?.replayFrom === '2006-11-01' && replay?.window?.replayThrough === '2026-10-28', 'LONG25_WINDOW_IDENTITY');
  fail(replay?.window?.excludedPrefix?.promotionEligible === false, 'LONG25_PREOFFICIAL_PROMOTION_FORBIDDEN');
  const calendar = replay?.inputSurface?.calendar as string[];
  fail(Array.isArray(calendar) && calendar.length === replay.denominators.tradingDays && new Set(calendar).size === calendar.length && calendar.every((date, index) => index === 0 || date > calendar[index - 1]!), 'LONG25_CALENDAR_IDENTITY');
  fail(!calendar.includes('2010-01-01'), 'LONG25_NON_TRADING_CALENDAR_ROW');
  const targets = replay.targetSurface as Array<{ date: string }>;
  const lineage = replay.targetLineage as Array<{ effectiveDate: string; decisionAt: string }>;
  fail(Array.isArray(targets) && Array.isArray(lineage) && targets.length === 240 && lineage.length === targets.length && new Set(targets.map((row) => row.date)).size === targets.length, 'LONG25_TARGET_IDENTITY');
  fail(lineage.every((row) => row.decisionAt < row.effectiveDate), 'LONG25_FUTURE_FACT');
  const expectedMonths: string[] = []; for (let year = 2006, month = 10; year < 2026 || (year === 2026 && month <= 9);) { expectedMonths.push(`${year}-${String(month).padStart(2, '0')}`); month += 1; if (month === 13) { year += 1; month = 1; } }
  fail(JSON.stringify(lineage.map((row) => row.decisionAt.slice(0, 7))) === JSON.stringify(expectedMonths), 'LONG25_MONTHLY_DECISION_GAP');
  fail(replay.contentHashes.targetSurface === digest(replay.targetSurface), 'LONG25_TARGET_HASH_DRIFT');
  fail(replay.contentHashes.targetLineage === digest(replay.targetLineage), 'LONG25_LINEAGE_HASH_DRIFT');
  fail(replay.contentHashes.dailyLedger === digest(replay.full.records), 'LONG25_LEDGER_HASH_DRIFT');
  fail(replay.contentHashes.inputSurface === digest(replay.inputSurface), 'LONG25_INPUT_HASH_DRIFT');
  fail(replay.contentHashes.annualResults === digest(replay.full.annualResults), 'LONG25_ANNUAL_HASH_DRIFT');
  fail(replay.contentHashes.riskSeries === digest(replay.full.riskSeries), 'LONG25_RISK_HASH_DRIFT');
  fail(replay.contentHashes.returnBlocks === digest(replay.full.returnBlocks), 'LONG25_BLOCK_HASH_DRIFT');
  fail(replay.contentHashes.grossContributions === digest(replay.full.grossContributions), 'LONG25_CONTRIBUTION_HASH_DRIFT');
  fail(replay.frozenStrategy?.parameterSearches === 0 && replay.frozenStrategy?.futureFactsUsed === 0, 'LONG25_RESEARCH_BOUNDARY');
}
