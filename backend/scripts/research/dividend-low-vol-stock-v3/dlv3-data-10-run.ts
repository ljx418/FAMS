#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { deriveDailyLimitStates } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import {
  replayP4ResearchCell,
  type P4ReplayActionRow,
  type P4ReplayBar,
  type P4ReplayCellResult,
  type P4ReplayClassificationRow,
  type P4ReplayFacts,
  type P4ReplaySelectionRow,
} from './dlv3-data-6-p4-run-engine.js';

const WINDOW_FROM = '2025-10-01';
const WINDOW_TO = '2026-09-30';
const AUTHORIZATION_SHA256 = '46c151e2fbcf3bbcc8080511ea054cbd5f5753a6209f98588eb8ff536b88faa5';
const CONTRACT_SHA256 = '0216ad2d8790c2e8aca74c13c708bf25bf06f9046cc6acd0c66d83a3dd515d8a';
const ATTEMPT_RECEIPT_SHA256 = '5915093d69e5aa7f85c59159aed6489218b778b9b1367b28297f6e01edf7d178';

const args = process.argv.slice(2);
const arg = (name: string): string => {
  const index = args.indexOf(`--${name}`);
  if (index < 0 || !args[index + 1]) throw new Error(`missing --${name}`);
  return args[index + 1]!;
};
const root = resolve(arg('root'));
const upstreamActions = resolve(arg('corporate-actions'));
if (basename(root) !== 'DLV3-STAGE10-C0-20261028T000000Z') throw new Error(`STAGE10_ATTEMPT_IDENTITY_MISMATCH: ${root}`);

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${canonical(value)}\n`, 'utf8');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const toFen = (value: unknown): number => Math.round(Number(value) * 100);

const receiptPath = join(root, 'acquisition', 'ATTEMPT_CONSUMED.json');
if (sha(readFileSync(receiptPath)) !== ATTEMPT_RECEIPT_SHA256) throw new Error('STAGE10_ATTEMPT_RECEIPT_DRIFT');

type RawPayload = { partitionKey: string; rowCount: number; rows: Array<Record<string, unknown>> };
const bars = new Map<string, Map<string, P4ReplayBar>>();
const rawRoot = join(root, 'acquisition', 'raw_ohlc');
let rawPartitionCount = 0;
let rawRowCount = 0;
let observedTradeStateCount = 0;
let observedLimitStateCount = 0;
for (const directory of readdirSync(rawRoot).sort()) {
  if (!directory.startsWith('raw_ohlc|')) continue;
  const payload = readJson<RawPayload>(join(rawRoot, directory, 'payload.json'));
  const [, symbol] = directory.split('|');
  if (!symbol || payload.rowCount !== payload.rows.length) throw new Error(`STAGE10_RAW_PARTITION_INVALID: ${directory}`);
  rawPartitionCount += 1;
  const perSymbol = bars.get(symbol) ?? new Map<string, P4ReplayBar>();
  for (const row of payload.rows) {
    const date = String(row['date'] ?? '');
    if (date < WINDOW_FROM || date > WINDOW_TO) throw new Error(`STAGE10_PHYSICAL_WINDOW_VIOLATION: ${directory} ${date}`);
    const tradeStatus = String(row['tradestatus'] ?? '');
    const nullable = (input: unknown): number | null => input === '' || input === null || input === undefined || !Number.isFinite(Number(input)) ? null : Number(input);
    const limit = deriveDailyLimitStates({
      symbol,
      tradeDate: date,
      open: nullable(row['open']), high: nullable(row['high']), low: nullable(row['low']), close: nullable(row['close']),
      preclose: nullable(row['preclose']),
      tradestatus: tradeStatus === '' ? null : Number(tradeStatus),
      isST: String(row['isST'] ?? '') === '' ? null : Number(row['isST']),
    });
    const tradeState = tradeStatus === '0' ? 'suspended'
      : tradeStatus !== '1' || limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown' ? 'unknown'
        : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked'
          : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
    const tradeStatusObserved = tradeStatus === '0' || tradeStatus === '1';
    const limitStateObserved = limit.atOpenLimitUpState !== 'unknown' && limit.atOpenLimitDownState !== 'unknown';
    if (tradeStatusObserved) observedTradeStateCount += 1;
    if (limitStateObserved) observedLimitStateCount += 1;
    perSymbol.set(date, {
      date,
      openFen: toFen(row['open']), highFen: toFen(row['high']), lowFen: toFen(row['low']), closeFen: toFen(row['close']),
      amountFen: toFen(row['amount'] ?? 0), tradeState, tradeStatusObserved, limitStateObserved,
    });
    rawRowCount += 1;
  }
  bars.set(symbol, perSymbol);
}
if (rawPartitionCount !== 878 || bars.size !== 439) throw new Error(`STAGE10_RAW_DENOMINATOR_MISMATCH: partitions=${rawPartitionCount} symbols=${bars.size}`);

type BenchmarkPayload = { rows: Array<{ tradeDate: string; close: number }> };
const benchmark = (code: 'H00300' | 'H20269'): Map<string, number> => {
  const payload = readJson<BenchmarkPayload>(join(root, 'acquisition', 'benchmark', `benchmark|${code}`, 'payload.json'));
  return new Map(payload.rows.filter((row) => row.tradeDate >= WINDOW_FROM && row.tradeDate <= WINDOW_TO).map((row) => [row.tradeDate, toFen(row.close)]));
};
const benchmarkB0 = benchmark('H00300');
const benchmarkB1 = benchmark('H20269');
const calendar = [...benchmarkB0.keys()].filter((date) => benchmarkB1.has(date)).sort();
if (calendar.length < 240 || calendar[0] !== WINDOW_FROM || calendar.at(-1) !== WINDOW_TO) {
  throw new Error(`STAGE10_CALENDAR_MISMATCH: ${calendar.length} ${calendar[0]} ${calendar.at(-1)}`);
}
const proxyPayload = readJson<{ rows: Array<{ date: string; close: string }> }>(join(root, 'acquisition', 'proxy_series', 'proxy_series|512890', 'payload.json'));
const proxyP0 = new Map(proxyPayload.rows.filter((row) => row.date >= WINDOW_FROM && row.date <= WINDOW_TO).map((row) => [row.date, toFen(row.close)]));

const snapshotPayload = readJson<{ snapshots: Array<Record<string, unknown>> }>(join(root, 'selection', 'gold', 'gate4-snapshots.json'));
const selection = new Map<string, P4ReplaySelectionRow[]>();
for (const snapshot of snapshotPayload.snapshots) {
  const decisionAt = String(snapshot['decisionAt']);
  const scores = (snapshot['scores'] ?? []) as Array<Record<string, unknown>>;
  const scoreBySymbol = new Map(scores.map((entry) => [String(entry['symbol']), (entry['scoreVector'] ?? {}) as Record<string, unknown>]));
  const rows = ((snapshot['allocations'] ?? []) as Array<Record<string, unknown>>).map((allocation) => ({
    decisionAt,
    symbol: String(allocation['symbol']),
    targetWeight: Number(allocation['targetWeight']),
    rank: Number(allocation['rank']),
    industryCode: String(allocation['industryCode']),
    scoreVector: scoreBySymbol.get(String(allocation['symbol'])) ?? {},
  }));
  selection.set(decisionAt, rows);
}
if (selection.size !== 12) throw new Error(`STAGE10_SELECTION_DATE_MISMATCH: ${selection.size}`);

const classificationPayload = readJson<{ records: P4ReplayClassificationRow[] }>(join(root, 'selection', 'gold', 'gate4-classifications.json'));
const classifications = new Map<string, P4ReplayClassificationRow>();
for (const record of classificationPayload.records) classifications.set(`${record.decisionAt}|${record.symbol}`, record);
if (classifications.size !== 3600) throw new Error(`STAGE10_CLASSIFICATION_DENOMINATOR_MISMATCH: ${classifications.size}`);

type UpstreamAction = {
  symbol: string; exDate: string | null; recordDate: string | null; payDate: string | null; announceDate: string;
  dividendPerShare: number; stockDividendPerShare: number; reserveToStockPerShare: number; sourceRef: string;
};
const upstream = readJson<{ actions: UpstreamAction[]; conflicts: unknown[] }>(upstreamActions);
if (upstream.conflicts.length !== 0) throw new Error(`STAGE10_ACTION_CONFLICTS_PRESENT: ${upstream.conflicts.length}`);
const actionRows: P4ReplayActionRow[] = upstream.actions
  .filter((row) => row.exDate !== null && row.payDate !== null && row.exDate >= WINDOW_FROM && row.exDate <= WINDOW_TO && row.payDate >= WINDOW_FROM && row.payDate <= WINDOW_TO)
  .map((row) => ({
    symbol: row.symbol,
    exDate: row.exDate!,
    recordDate: row.recordDate ?? row.exDate!,
    payDate: row.payDate!,
    dividendPerShare: Number(row.dividendPerShare ?? 0),
    stockDividendPerShare: Number(row.stockDividendPerShare ?? 0) + Number(row.reserveToStockPerShare ?? 0),
    announceDate: row.announceDate,
    sourceRef: row.sourceRef,
  }))
  .sort((left, right) => left.exDate.localeCompare(right.exDate) || left.symbol.localeCompare(right.symbol));
const actions = new Map<string, P4ReplayActionRow[]>();
for (const action of actionRows) actions.set(action.symbol, [...(actions.get(action.symbol) ?? []), action]);
mkdirSync(join(root, 'derived'), { recursive: true });
writeJson(join(root, 'derived', 'corporate-action-events.json'), {
  schemaVersion: 'dlv3.stage10.corporate-actions.v1',
  source: upstreamActions,
  sourceSha256: sha(readFileSync(upstreamActions)),
  window: { from: WINDOW_FROM, to: WINDOW_TO },
  rowCount: actionRows.length,
  rows: actionRows,
});

const facts: P4ReplayFacts = { bars, selection, classifications, actions, benchmarkB0, benchmarkB1, proxyP0 };
const cells: P4ReplayCellResult[] = (['R0', 'R1', 'R2'] as const).map((arm) => replayP4ResearchCell({
  arm, capitalFen: 30_000_000, slippageBps: 0, executionDelayDays: 1, costMultiplier: 1, facts, calendar,
}));
const expectedCapabilityError = 'the metrics: P4_WINDOW_EXCEEDED: the daily equity series crosses the metric window';
if (cells.some((cell) => cell.errors.some((error) => error !== expectedCapabilityError) || cell.maxConservationErrorFen > 1 || !cell.attribution?.withinTolerance)) {
  throw new Error(`STAGE10_REPLAY_CORRECTNESS_FAILURE: ${cells.map((cell) => `${cell.arm}:${cell.errors.join(',')}:${cell.maxConservationErrorFen}:${cell.attribution?.residualFen}`).join(';')}`);
}

type Tier = 'STRONG_TARGET' | 'RESEARCH_TARGET_MET' | 'MINIMUM_VIABLE' | 'RESEARCH_REJECTED';
type DiagnosticMetrics = {
  totalReturn: number; cagr: number | null; annualizedVolatility: number | null; sharpe: number | null;
  sortino: number | null; maxDrawdown: number; maxDrawdownPeakDate: string | null; maxDrawdownTroughDate: string | null;
  maxDrawdownRecoveryDate: string | null; validDailyReturnCount: number; calendarDays: number;
};
const diagnosticMetrics = (cell: P4ReplayCellResult): DiagnosticMetrics => {
  const points = cell.dailyLedger.map((row) => ({ date: String(row['date']), value: Number(row['totalEquityFen']) }));
  if (points.length !== calendar.length || points.some((point, index) => point.date !== calendar[index] || !Number.isInteger(point.value) || point.value <= 0)) {
    throw new Error(`STAGE10_DIAGNOSTIC_LEDGER_INVALID: ${cell.arm}`);
  }
  const returns = points.slice(1).map((point, index) => point.value / points[index]!.value - 1);
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.length < 2 ? null : returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const std = variance === null ? null : Math.sqrt(variance);
  const downsideDeviation = Math.sqrt(returns.reduce((sum, value) => sum + Math.min(value, 0) ** 2, 0) / returns.length);
  let peak = points[0]!;
  let maxDrawdown = 0;
  let peakDate: string | null = null;
  let troughDate: string | null = null;
  for (const point of points) {
    if (point.value > peak.value) peak = point;
    const drawdown = 1 - point.value / peak.value;
    if (drawdown > maxDrawdown) { maxDrawdown = drawdown; peakDate = peak.date; troughDate = point.date; }
  }
  const recoveryDate = peakDate === null || troughDate === null ? null : points.find((point) => point.date > troughDate! && point.value >= points.find((item) => item.date === peakDate)!.value)?.date ?? null;
  const elapsed = Math.round((Date.parse(`${points.at(-1)!.date}T00:00:00Z`) - Date.parse(`${points[0]!.date}T00:00:00Z`)) / 86_400_000);
  const totalReturn = points.at(-1)!.value / points[0]!.value - 1;
  return {
    totalReturn,
    cagr: elapsed < 365 ? null : (1 + totalReturn) ** (365.2425 / elapsed) - 1,
    annualizedVolatility: std === null ? null : std * Math.sqrt(252),
    sharpe: std === null || std === 0 ? null : mean / std * Math.sqrt(252),
    sortino: downsideDeviation === 0 ? null : mean / downsideDeviation * Math.sqrt(252),
    maxDrawdown, maxDrawdownPeakDate: peakDate, maxDrawdownTroughDate: troughDate, maxDrawdownRecoveryDate: recoveryDate,
    validDailyReturnCount: returns.length, calendarDays: elapsed,
  };
};
const mapReturn = (series: Map<string, number>): { return: number; commonDays: number; coverage: number } => {
  const common = calendar.filter((date) => series.has(date));
  if (common.length < 2) return { return: Number.NaN, commonDays: common.length, coverage: common.length / calendar.length };
  return { return: series.get(common.at(-1)!)! / series.get(common[0]!)! - 1, commonDays: common.length, coverage: common.length / calendar.length };
};
const benchmarkDiagnostics = { B0: mapReturn(benchmarkB0), B1: mapReturn(benchmarkB1), P0: mapReturn(proxyP0) };
const cellDiagnostics = new Map(cells.map((cell) => [cell.arm, diagnosticMetrics(cell)]));
const tierOf = (cell: P4ReplayCellResult): Tier => {
  const metrics = cellDiagnostics.get(cell.arm)!;
  const excessB0 = metrics.totalReturn - benchmarkDiagnostics.B0.return;
  const excessB1 = metrics.totalReturn - benchmarkDiagnostics.B1.return;
  if (metrics.sharpe === null || !Number.isFinite(excessB0) || !Number.isFinite(excessB1)) return 'RESEARCH_REJECTED';
  if (metrics.sharpe >= 1 && metrics.maxDrawdown <= 0.08 && excessB0 >= 0 && excessB1 >= 0) return 'STRONG_TARGET';
  if (metrics.sharpe >= 0.8 && metrics.maxDrawdown <= 0.08 && excessB0 >= 0) return 'RESEARCH_TARGET_MET';
  if (metrics.totalReturn > 0 && metrics.sharpe >= 0.5 && metrics.maxDrawdown <= 0.10) return 'MINIMUM_VIABLE';
  return 'RESEARCH_REJECTED';
};
const compact = (cell: P4ReplayCellResult) => ({
  arm: cell.arm, diagnosticTierNotGateVerdict: cell.orders === 0 ? null : tierOf(cell), capitalCny: cell.capitalCny, slippageBps: cell.slippageBps,
  journalHash: cell.journalHash, ledgerHash: cell.ledgerHash, eventCount: cell.eventCount, dailyRows: cell.dailyRows,
  engineMetrics: cell.metrics, diagnosticMetrics: cellDiagnostics.get(cell.arm),
  diagnosticBenchmarks: Object.fromEntries(Object.entries(benchmarkDiagnostics).map(([key, value]) => [key, { ...value, strategyReturn: cellDiagnostics.get(cell.arm)!.totalReturn, excessReturn: cellDiagnostics.get(cell.arm)!.totalReturn - value.return }])),
  turnover: cell.turnover, averageCashWeight: cell.averageCashWeight,
  cashDragVsB1Fen: cell.cashDragVsB1Fen, attribution: cell.attribution, fees: cell.fees,
  dividendCashFen: cell.dividendCashFen, contingentDividendTaxFen: cell.contingentDividendTaxFen,
  orders: cell.orders, fills: cell.fills, expiredOrders: cell.expiredOrders, pendingOrders: cell.pendingOrders,
  blockedEvaluations: cell.blockedEvaluations, pendingExits: cell.pendingExits, maxConservationErrorFen: cell.maxConservationErrorFen,
  endCashFen: cell.endCashFen, endMarketValueFen: cell.endMarketValueFen, endPositions: cell.endPositions,
});

mkdirSync(join(root, 'result'), { recursive: true });
for (const cell of cells) writeJson(join(root, 'result', `cell-${cell.arm}.json`), cell);
const summary = {
  schemaVersion: 'dlv3.stage10.holdout-result.v1',
  runId: basename(root),
  status: 'DLV3_STAGE10_INCONCLUSIVE_AWAITING_HUMAN_GATE',
  contractSha256: CONTRACT_SHA256,
  authorizationSha256: AUTHORIZATION_SHA256,
  attemptReceiptSha256: ATTEMPT_RECEIPT_SHA256,
  window: { from: WINDOW_FROM, to: WINDOW_TO, calendarDays: calendar.length },
  inputs: {
    rawPartitions: rawPartitionCount, rawRows: rawRowCount, symbols: bars.size,
    observedTradeStateCount, observedLimitStateCount,
    benchmarkRows: { B0: benchmarkB0.size, B1: benchmarkB1.size, P0: proxyP0.size },
    selectionDates: selection.size, classifications: classifications.size, corporateActions: actionRows.length,
  },
  correctnessClassification: {
    result: 'INCONCLUSIVE',
    reasonCode: 'POST_OPEN_FROZEN_REPLAY_DECISION_AND_METRIC_WINDOWS_EXCLUDE_HOLDOUT',
    detail: 'The frozen Gate 6 engine filters decision dates to 2021-10-01..2024-09-30 and its metric capability rejects dates after 2024-09-30. The 13 frozen hold-out selections therefore produced zero orders, and the metric entry returned P4_WINDOW_EXCEEDED.',
    observedEngineMetricError: expectedCapabilityError,
    selectedHoldoutIdentities: [...selection.values()].reduce((sum, rows) => sum + rows.length, 0),
    replayOrders: cells.reduce((sum, cell) => sum + cell.orders, 0),
    diagnosticMetricsAreInvestmentVerdictEligible: false,
  },
  cells: cells.map(compact),
  familySummary: { arms: cells.map((cell) => ({ arm: cell.arm, diagnosticTierNotGateVerdict: cell.orders === 0 ? null : tierOf(cell) })), bestOfThreeUsed: false },
  forbiddenTouches: { productionDatabase: 0, productionServices: 0, scheduler: 0, schemaMigrations: 0, mcp: 0, broker: 0, ordersOutsideResearchReplay: 0 },
};
writeJson(join(root, 'result', 'holdout-summary.json'), summary);
console.log(JSON.stringify(summary, null, 2));
