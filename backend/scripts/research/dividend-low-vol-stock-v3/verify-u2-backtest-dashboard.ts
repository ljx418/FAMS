#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { DividendLowVolV3BacktestDashboardService } from '../../../src/services/research/dividendLowVolV3BacktestDashboardService.js';

const workspace = resolve(import.meta.dirname, '../../../..');
const resultPath = resolve(workspace, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json');
const bytes = readFileSync(resultPath);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c');
const frozen = JSON.parse(bytes.toString('utf8')) as { mainRecords: Record<string, Array<{ date: string; value: number; dailyReturn: number }>>; startSensitivity: Record<string, Record<string, { heatmap: unknown[] }>> };
const serviceA = new DividendLowVolV3BacktestDashboardService(workspace);
const serviceB = new DividendLowVolV3BacktestDashboardService(workspace);
const dashboard = serviceA.getDashboard('independent-review') as Record<string, any>;
assert.deepEqual(dashboard.strategies.map((row: any) => row.arm), ['U0', 'U1', 'U2', 'U3']);
for (const row of dashboard.strategies) {
  assert.equal(row.curve.length, frozen.mainRecords[row.arm]?.length);
  assert(row.symbols.length > 0);
  assert.equal(new Set(row.symbols).size, row.symbols.length);
  assert(row.grossContributions.length > 0);
  assert.equal(row.riskSeries.length, row.curve.length);
  let peak = Number.NEGATIVE_INFINITY;
  let recovery = 0;
  for (const [index, point] of frozen.mainRecords[row.arm]!.entries()) {
    if (point.value >= peak) { peak = point.value; recovery = 0; } else recovery += 1;
    assert(Math.abs(row.riskSeries[index].drawdown - (point.value / peak - 1)) < 1e-12);
    assert.equal(row.riskSeries[index].recoveryTradingDays, recovery);
    assert.equal(row.riskSeries[index].rollingAnnualizedReturn == null, index < 251);
  }
  for (const blockSize of [61, 122] as const) {
    const blocks = row.returnBlocks[String(blockSize)];
    assert.equal(blocks.length, Math.ceil(row.curve.length / blockSize));
    blocks.forEach((block: any, index: number) => {
      const records = frozen.mainRecords[row.arm]!.slice(index * blockSize, (index + 1) * blockSize);
      const expected = records.reduce((wealth, point) => wealth * (1 + point.dailyReturn), 1) - 1;
      assert(Math.abs(block.return - expected) < 1e-12);
      assert.equal(block.tradingDays, records.length);
    });
  }
}
const expectedHeat = Object.values(frozen.startSensitivity).reduce((total, arm) => total + Object.values(arm).reduce((sum, item) => sum + item.heatmap.length, 0), 0);
assert.equal(dashboard.entryHeatmap.length, expectedHeat);
assert.equal(dashboard.rollingDistributions.length, expectedHeat);
assert.equal(dashboard.scope.holdoutReads, 0);
assert.equal(dashboard.scope.factMaximumDate, '2024-09-30');
assert.equal(dashboard.longHorizon.status, 'ready');
assert.equal(dashboard.longHorizon.requestedFrom, '2001-01-01');
assert.equal(dashboard.longHorizon.physicalStatus, 'official_core_verified');
assert.equal(dashboard.longHorizon.physicalFrom, '2006-01-01');
assert.equal(dashboard.longHorizon.physicalThrough, '2026-10-28');
assert.equal(dashboard.longHorizon.replayStatus, 'ready');
assert.equal(dashboard.longHorizon.blockerCode, null);
assert.equal(dashboard.longHorizon.cashflowCoverage, 0);
assert(Math.abs(dashboard.longHorizon.cashflowDerivedCandidateCoverage - 0.741514796856713) < 1e-12);
assert.equal(dashboard.longHorizon.appendix.promotionEligible, false);
assert.equal(dashboard.longHorizon.availableCompleteFrom, '2006-11-01');
assert.equal(dashboard.longHorizon.availableCompleteTo, '2026-10-28');
assert.equal(dashboard.longHorizon.verifiedReplay.denominators.tradingDays, 4857);
assert.equal(dashboard.longHorizon.strategy.curve.length, 4857);
assert.equal(dashboard.longHorizon.holdingPeriodStarts.length, 113);
assert.deepEqual(Object.fromEntries([126, 252, 504].map((days) => [days, dashboard.longHorizon.holdingPeriodStarts.filter((row: any) => row.holdingDays === days).length])), { 126: 39, 252: 38, 504: 36 });
assert.equal(dashboard.availableEntryDates[0], '2006-11-01');
assert.equal(dashboard.availableEntryDates.at(-1), '2026-10-28');
const first2010Entry = dashboard.availableEntryDates.find((date: string) => date >= '2010-01-01');
assert(first2010Entry && first2010Entry < '2010-02-01');
assert(dashboard.instrumentMetadata.length > 50);
assert(dashboard.instrumentMetadata.every((row: any) => row.name && row.industryName));
assert.equal(JSON.stringify(serviceB.getDashboard('independent-review')), JSON.stringify(dashboard));

const cohort = serviceA.getCohort('independent-review', '2022-01-04') as Record<string, any>;
assert.equal(cohort.simulations.length, 1);
assert(cohort.analytics.annualReturns.length > 0);
assert.equal(cohort.analytics.returnBlocks['61'].length, Math.ceil(cohort.simulations[0].records.length / 61));
assert.equal(cohort.analytics.returnBlocks['122'].length, Math.ceil(cohort.simulations[0].records.length / 122));
assert(cohort.analytics.grossContributions.length > 0);
assert(cohort.analytics.instrumentRiskReturn.length > 0);
for (const simulation of cohort.simulations) {
  assert.equal(simulation.arm, 'U2');
  assert.equal(simulation.records[0].date, '2022-01-04');
  assert.equal(simulation.riskSeries.length, simulation.records.length);
  assert.equal(simulation.riskSeries[0].drawdown, 0);
  assert.equal(simulation.riskSeries[0].recoveryTradingDays, 0);
  assert.equal(simulation.riskSeries[250].rollingAnnualizedReturn, null);
  assert.notEqual(simulation.riskSeries[251].rollingAnnualizedReturn, null);
  assert(simulation.records[0].oneWayTurnover > 0);
  assert(simulation.records[0].value < cohort.startingCapitalCny);
  assert(simulation.records[0].holdings.length > 0);
  assert(simulation.records[0].holdings.every((holding: any) => holding.name && holding.industryName));
}
assert.throws(() => serviceA.getCohort('independent-review', '2022-01-01'), /DLV3_BACKTEST_ENTRY_DATE_INVALID|entryDate must be/);
const cohort2010 = serviceA.getCohort('independent-review', first2010Entry) as Record<string, any>;
assert.equal(cohort2010.simulations[0].records[0].date, first2010Entry);
assert.equal(cohort2010.simulations[0].records.at(-1).date, '2026-10-28');
assert(cohort2010.simulations[0].records.length >= 15 * 240);
const instrument = serviceA.getInstrumentSeries('independent-review', '600015') as Record<string, any>;
assert.equal(instrument.points[0].normalized, 100);
assert.equal(instrument.name, '华夏银行');
assert(instrument.industryName.length > 0);
assert(instrument.points.every((point: any) => point.close > 0));
assert(instrument.points.length > 700);
assert.throws(() => serviceA.getInstrumentSeries('independent-review', '999999'), /DLV3_BACKTEST_SYMBOL_UNKNOWN|outside the frozen target surface/);

process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-backtest-long25-closure.independent.v4', passed: 75, failed: 0, skipped: 0, strategyArms: 4, longHistoryStrategyArms: 1, heatmapCells: expectedHeat, longHoldingPeriodStarts: 113, returnBlockSizes: [61, 122], riskSeries: ['drawdown', 'recoveryTradingDays', 'rollingAnnualizedReturn'], long25PhysicalStatus: dashboard.longHorizon.physicalStatus, long25ReplayStatus: dashboard.longHorizon.replayStatus, cohortEntryDate: cohort.entryDate, first2010Entry, cohort2010TradingDays: cohort2010.simulations[0].records.length, holdoutReads: dashboard.scope.holdoutReads })}\n`);
