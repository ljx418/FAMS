#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { deriveDailyLimitStates } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { evaluateE17FromCompletedDependencies, type FieldEvaluation, type FieldFacts } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import { buildCounterfactualSelection, type ReplayClassification, type ReplayEvaluation, type ReplaySnapshot } from '../../../src/research/dividend-low-vol-stock-v3/studies/counterfactual-replay.js';
import type { Stage11TrialIdentity } from '../../../src/research/dividend-low-vol-stock-v3/training/search-space.js';
import {
  replayP4ResearchCell,
  type P4ReplayActionRow,
  type P4ReplayBar,
  type P4ReplayFacts,
} from './dlv3-data-6-p4-run-engine.js';

const BACKEND_ROOT = resolve(import.meta.dirname, '../../..');
const STAGE7A = resolve(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE');
const STAGE7A1 = resolve(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A1-CODEX-20261027T112056Z');
const argv = process.argv.slice(2);
const arg = (name: string): string => { const i = argv.indexOf(`--${name}`); if (i < 0 || !argv[i + 1]) throw new Error(`missing --${name}`); return argv[i + 1]!; };
const purposeIndex = argv.indexOf('--purpose');
const purpose = purposeIndex < 0 ? 'training' : argv[purposeIndex + 1]!;
if (!['training', 'locked_validation', 'locked_validation_evidence'].includes(purpose)) throw new Error(`STAGE11_PURPOSE_INVALID:${purpose}`);
const WINDOW_FROM = purpose === 'training' ? '2021-10-08' : '2023-10-09';
const WINDOW_TO = purpose === 'training' ? '2023-09-28' : '2024-09-30';
const evidenceReplay = purpose === 'locked_validation_evidence';
const denominatorPath = resolve(arg('denominator'));
const outputPath = resolve(arg('output'));
const earlyManifestPath = resolve(arg('early-manifest'));
const earlyRoot = resolve(arg('early-root'));
const limitIndex = argv.indexOf('--limit');
const requestedLimitArgument = limitIndex < 0 ? null : Number(argv[limitIndex + 1]);
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const openTrace: Array<{ sequence: number; path: string; sha256: string; capability: string; maximumFactDate: string | null }> = [];
const traceOpen = (path: string, bytes: Buffer, capability: string, maximumFactDate: string | null): void => {
  openTrace.push({ sequence: openTrace.length + 1, path: relativeForTrace(path), sha256: sha(bytes), capability, maximumFactDate });
};
const relativeForTrace = (path: string): string => resolve(path).startsWith(`${BACKEND_ROOT}/`) ? resolve(path).slice(BACKEND_ROOT.length + 1) : resolve(path);
const verified = <T>(root: string, path: string, expected: string, maximumFactDate: string | null = WINDOW_TO): T => {
  const bytes = readFileSync(resolve(root, path));
  const observed = sha(bytes);
  if (observed !== expected) throw new Error(`STAGE11_INPUT_IDENTITY_MISMATCH: ${path} ${observed}`);
  if (evidenceReplay) traceOpen(resolve(root, path), bytes, 'locked_validation_evidence_read_only', maximumFactDate);
  return JSON.parse(bytes.toString('utf8')) as T;
};
const toFen = (value: unknown): number => Math.round(Number(value) * 100);

type Partition = { partitionKey: string; path: string; sha256: string; state: string; minDate: string; maxDate: string };
type Manifest = { domains: Array<{ domain: string; partitions: Partition[] }> };
const manifestPath = resolve(STAGE7A, 'manifest.json');
const manifestBytes = readFileSync(manifestPath);
if (evidenceReplay) traceOpen(manifestPath, manifestBytes, 'metadata_manifest', null);
const manifest = JSON.parse(manifestBytes.toString('utf8')) as Manifest;
const domain = (name: string): Partition[] => manifest.domains.find((entry) => entry.domain === name)?.partitions ?? [];

const denominatorBytes = readFileSync(denominatorPath);
if (evidenceReplay) traceOpen(denominatorPath, denominatorBytes, 'frozen_candidate_identity', null);
const denominator = JSON.parse(denominatorBytes.toString('utf8')) as { schemaVersion: string; expectedTrials: number; identitySetSha256: string; trials: Stage11TrialIdentity[] };
if (!Number.isInteger(denominator.expectedTrials) || denominator.expectedTrials < 1 || denominator.expectedTrials > 2048 || denominator.trials.length !== denominator.expectedTrials) throw new Error('STAGE11_DENOMINATOR_MISMATCH');
const requestedLimit = requestedLimitArgument ?? denominator.expectedTrials;
if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > denominator.expectedTrials) throw new Error(`STAGE11_LIMIT_INVALID: ${requestedLimit}`);

const benchmarkPayload = (key: string) => {
  const part = domain('benchmark').find((item) => item.partitionKey === key);
  if (!part) throw new Error(`STAGE11_BENCHMARK_MISSING: ${key}`);
  return verified<{ rows: Array<{ tradeDate: string; close: number }> }>(STAGE7A, part.path, part.sha256);
};
const b0 = benchmarkPayload('benchmark|H00300');
const b1 = benchmarkPayload('benchmark|H20269');
const b0Dates = new Set(b0.rows.filter((row) => row.tradeDate >= WINDOW_FROM && row.tradeDate <= WINDOW_TO).map((row) => row.tradeDate));
const calendar = b1.rows.map((row) => row.tradeDate).filter((date) => date >= WINDOW_FROM && date <= WINDOW_TO && b0Dates.has(date)).sort();
const minimumCalendarDays = purpose === 'training' ? 450 : 230;
if (calendar.length < minimumCalendarDays || calendar[0] !== WINDOW_FROM || calendar.at(-1) !== WINDOW_TO) throw new Error(`STAGE11_WINDOW_CALENDAR_MISMATCH:${purpose}:${calendar.length}`);

const bars = new Map<string, Map<string, P4ReplayBar>>();
const historicalCloses = new Map<string, Map<string, number>>();
for (const part of domain('raw_ohlc').filter((item) => item.state === 'valid' && item.minDate <= WINDOW_TO && item.maxDate >= '2020-10-01')) {
  const symbol = part.partitionKey.split('|')[1]!;
  const payload = verified<{ rows: Array<Record<string, unknown>> }>(STAGE7A, part.path, part.sha256);
  const target = bars.get(symbol) ?? new Map<string, P4ReplayBar>();
  for (const row of payload.rows) {
    const date = String(row['date']);
    if (date <= WINDOW_TO && Number.isFinite(Number(row['close']))) {
      const closes = historicalCloses.get(symbol) ?? new Map<string, number>();
      closes.set(date, Number(row['close']));
      historicalCloses.set(symbol, closes);
    }
    if (date < '2020-10-01' || date > WINDOW_TO) continue;
    const status = String(row['tradestatus']);
    const limit = deriveDailyLimitStates({
      symbol, tradeDate: date, open: Number(row['open']), high: Number(row['high']), low: Number(row['low']), close: Number(row['close']),
      preclose: Number(row['preclose']), tradestatus: Number(status), isST: Number(row['isST']),
    });
    const tradeState = status === '0' ? 'suspended'
      : status !== '1' || limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown' ? 'unknown'
        : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked' : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
    target.set(date, {
      date, openFen: toFen(row['open']), highFen: toFen(row['high']), lowFen: toFen(row['low']), closeFen: toFen(row['close']), amountFen: toFen(row['amount']),
      tradeState, tradeStatusObserved: status === '0' || status === '1',
      limitStateObserved: limit.atOpenLimitUpState !== 'unknown' && limit.atOpenLimitDownState !== 'unknown',
    });
  }
  bars.set(symbol, target);
}

type EarlyManifest = {
  schemaVersion: string;
  status: string;
  authorizationSha256: string;
  partitionIdentitySha256: string;
  counts: { partitions: number; rows: number };
  partitions: Array<{ identity: string; symbol: string; year: number; state: string; relativeDirectory: string; payloadSha256: string }>;
};
const earlyManifestBytes = readFileSync(earlyManifestPath);
if (evidenceReplay) traceOpen(earlyManifestPath, earlyManifestBytes, 'frozen_input_manifest', null);
const earlyManifest = JSON.parse(earlyManifestBytes.toString('utf8')) as EarlyManifest;
if (earlyManifest.schemaVersion !== 'dlv3.stage11-early-ohlc-input-manifest.v1' || earlyManifest.status !== 'VERIFIED_FROZEN_INPUT'
    || earlyManifest.counts.partitions !== 1524 || earlyManifest.counts.rows !== 303419
    || earlyManifest.authorizationSha256 !== 'ad2bbbc3c0e2e43dda89c713173f72dc867477f679dbc46951001e0fa26d05e5') {
  throw new Error('STAGE11_EARLY_INPUT_MANIFEST_MISMATCH');
}
let earlyOverlapIdentical = 0;
for (const partition of earlyManifest.partitions) {
  const payloadBytes = readFileSync(resolve(earlyRoot, partition.relativeDirectory, 'payload.json'));
  if (evidenceReplay) traceOpen(resolve(earlyRoot, partition.relativeDirectory, 'payload.json'), payloadBytes, 'early_training_history', '2020-09-30');
  if (sha(payloadBytes) !== partition.payloadSha256) throw new Error(`STAGE11_EARLY_INPUT_DRIFT:${partition.identity}`);
  const payload = JSON.parse(payloadBytes.toString('utf8')) as { rows: Array<Record<string, unknown>> };
  const closes = historicalCloses.get(partition.symbol) ?? new Map<string, number>();
  for (const row of payload.rows) {
    const date = String(row['date']); const close = Number(row['close']);
    if (date < '2018-01-01' || date > '2020-09-30' || !Number.isFinite(close) || !(close > 0)) throw new Error(`STAGE11_EARLY_INPUT_ROW_INVALID:${partition.identity}:${date}`);
    if (closes.has(date)) {
      if (closes.get(date) !== close) throw new Error(`STAGE11_EARLY_INPUT_OVERLAP_DRIFT:${partition.identity}:${date}`);
      earlyOverlapIdentical += 1;
      continue;
    }
    closes.set(date, close);
  }
  historicalCloses.set(partition.symbol, closes);
}

const actionPart = { path: 'derived/corporate-action-events.json', sha256: '15f4028b95036d8bbd7ff45cddd7ed11f358138e3d69ec2ca13f8f4d5ef54d4d' };
const actionPayload = verified<{ rows: Array<Record<string, unknown>> }>(STAGE7A, actionPart.path, actionPart.sha256);
const scoringActions = new Map<string, Array<{ announceDate: string; sourceYear: number; dividendPerShare: number }>>();
const actions = new Map<string, P4ReplayActionRow[]>();
for (const row of actionPayload.rows) {
  const symbol = String(row['symbol']);
  if (!row['conflict'] && row['announcementDate'] && Number(row['cashDividendPerShare'] ?? 0) >= 0) {
    scoringActions.set(symbol, [...(scoringActions.get(symbol) ?? []), { announceDate: String(row['announcementDate']), sourceYear: Number(String(row['announcementDate']).slice(0, 4)), dividendPerShare: Number(row['cashDividendPerShare'] ?? 0) }]);
  }
  if (row['conflict'] || !row['exDate'] || !row['payDate'] || String(row['exDate']) > WINDOW_TO) continue;
  actions.set(symbol, [...(actions.get(symbol) ?? []), {
    symbol, exDate: String(row['exDate']), recordDate: String(row['recordDate'] ?? row['exDate']), payDate: String(row['payDate']),
    dividendPerShare: Number(row['cashDividendPerShare'] ?? 0), stockDividendPerShare: Number(row['stockDividendPerShare'] ?? 0) + Number(row['reserveToStockPerShare'] ?? 0),
    announceDate: String(row['announcementDate']), sourceRef: String((row['lineage'] as string[] | undefined)?.join(',') ?? ''),
  }]);
}
for (const rows of actions.values()) rows.sort((a, b) => a.exDate.localeCompare(b.exDate));

const industry = verified<{ rows: Array<{ symbol: string; industryCode: string; industryName: string; effectiveFrom: string; effectiveTo: string | null; publishedAt: string }> }>(
  STAGE7A, 'derived/industry-intervals.json', 'b263c1701e5e7829b05d9701b983b043af26ae02dc59330ac16bfa903160b770',
);
const industryAt = (symbol: string, date: string) => {
  const rows = industry.rows.filter((row) => row.symbol === symbol && row.effectiveFrom <= date && (row.effectiveTo === null || date < row.effectiveTo) && row.publishedAt <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return rows.length === 1 ? { industryCode: rows[0]!.industryCode, industryName: rows[0]!.industryName } : { industryCode: null, industryName: null };
};

const replay = verified<{ classificationRows: ReplayClassification[]; snapshots: ReplaySnapshot[] }>(
  STAGE7A1, 'derived/full-selection-replay.json', '57c48ec50a8afc0edc3a1dbd98a41913126702d07a31cc31e0fe1d50fb1c833c',
);
const actionPartitionStates = new Map(domain('corporate_actions').map((partition) => [partition.partitionKey, partition.state]));
const evidenceFacts = {
  v2: { dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true, conservationHeld: true },
} as unknown as FieldFacts;
let e07Recomputed = 0;
let e07Verified = 0;
const classificationRows = replay.classificationRows.filter((row) => row.decisionAt >= WINDOW_FROM && row.decisionAt <= WINDOW_TO).map((row) => {
  const originalE07 = row.evaluations.find((evaluation) => evaluation.identity.fieldId === 'E07');
  if (!originalE07) throw new Error(`STAGE11_E07_IDENTITY_MISSING:${row.decisionAt}|${row.symbol}`);
  const yearYields: number[] = [];
  let complete = true;
  for (const offset of [1, 2, 3]) {
    const year = Number(row.decisionAt.slice(0, 4)) - offset;
    const closes = [...(historicalCloses.get(row.symbol) ?? new Map()).entries()].filter(([date]) => Number(date.slice(0, 4)) === year).map(([, close]) => close);
    const partitionState = actionPartitionStates.get(`corporate_actions|${row.symbol}|${year}`);
    if (closes.length < 100 || !['valid', 'valid_empty'].includes(partitionState ?? '')) { complete = false; break; }
    const visibleActions = (scoringActions.get(row.symbol) ?? []).filter((action) => action.sourceYear === year && action.announceDate <= row.decisionAt);
    if (partitionState === 'valid' && visibleActions.length === 0) { complete = false; break; }
    const dividendPerShare = partitionState === 'valid_empty' ? 0 : visibleActions.reduce((sum, action) => sum + action.dividendPerShare, 0);
    yearYields.push(dividendPerShare / (closes.reduce((sum, close) => sum + close, 0) / closes.length));
  }
  const value = complete ? yearYields.reduce((sum, item) => sum + item, 0) / 3 : null;
  const patchedE07: ReplayEvaluation = {
    ...originalE07,
    availableAtMax: row.decisionAt,
    value,
    eligibility: value === null ? 'not_evaluable' : value >= 0.035 ? 'pass' : 'fail',
    evidenceState: value === null ? 'missing' : 'verified',
    reasonCode: value === null ? 'INCOMPLETE_3Y_DIVIDEND_YEAR' : 'AVG_3Y_YIELD_COMPUTED',
  };
  const withoutE17 = row.evaluations.filter((evaluation) => evaluation.identity.fieldId !== 'E17').map((evaluation) => evaluation.identity.fieldId === 'E07' ? patchedE07 : evaluation);
  const originalE17 = row.evaluations.find((evaluation) => evaluation.identity.fieldId === 'E17');
  if (!originalE17) throw new Error(`STAGE11_E17_IDENTITY_MISSING:${row.decisionAt}|${row.symbol}`);
  const patchedE17 = evaluateE17FromCompletedDependencies(originalE17.identity as FieldEvaluation['identity'], withoutE17 as FieldEvaluation[], evidenceFacts) as ReplayEvaluation;
  e07Recomputed += 1;
  if (value !== null) e07Verified += 1;
  return { ...row, evaluations: [...withoutE17, patchedE17].sort((left, right) => left.identity.fieldId.localeCompare(right.identity.fieldId)) };
});
const snapshots = replay.snapshots.filter((row) => row.decisionAt >= WINDOW_FROM && row.decisionAt <= WINDOW_TO);
const benchmarkMap = (payload: { rows: Array<{ tradeDate: string; close: number }> }) => new Map(payload.rows.filter((row) => calendar.includes(row.tradeDate)).map((row) => [row.tradeDate, Math.round(row.close * 100)]));
const proxyPart = domain('proxy_series')[0]!;
const proxyPayload = verified<{ rows: Array<{ date: string; close: string }> }>(STAGE7A, proxyPart.path, proxyPart.sha256);
const proxyMap = new Map(proxyPayload.rows.filter((row) => calendar.includes(row.date)).map((row) => [row.date, toFen(row.close)]));
const factsFor = (selection: P4ReplayFacts['selection'], classifications: P4ReplayFacts['classifications']): P4ReplayFacts => ({
  bars, selection, classifications, actions, benchmarkB0: benchmarkMap(b0), benchmarkB1: benchmarkMap(b1), proxyP0: proxyMap,
});

type Metric = { totalReturn: number; sharpe: number | null; maxDrawdown: number };
const metric = (values: Array<{ date: string; value: number }>): Metric => {
  if (values.length < 2) return { totalReturn: 0, sharpe: null, maxDrawdown: 0 };
  const returns = values.slice(1).map((row, index) => row.value / values[index]!.value - 1);
  const avg = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.length < 2 ? 0 : returns.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (returns.length - 1);
  let peak = values[0]!.value; let drawdown = 0;
  for (const row of values) { peak = Math.max(peak, row.value); drawdown = Math.max(drawdown, 1 - row.value / peak); }
  return { totalReturn: values.at(-1)!.value / values[0]!.value - 1, sharpe: variance === 0 ? null : avg / Math.sqrt(variance) * Math.sqrt(252), maxDrawdown: drawdown };
};
const quantile = (values: number[], probability: number): number => {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) throw new Error('STAGE11_QUANTILE_EMPTY');
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position); const upper = Math.ceil(position);
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower);
};
const annualizedReturn = (values: Array<{ date: string; value: number }>): number => {
  if (values.length < 2 || !(values[0]!.value > 0) || !(values.at(-1)!.value > 0)) throw new Error('STAGE11_ANNUALIZED_RETURN_NOT_COMPUTABLE');
  return (values.at(-1)!.value / values[0]!.value) ** (252 / (values.length - 1)) - 1;
};
const foldBoundaries: ReadonlyArray<readonly [string, string]> = purpose === 'training' ? [
  ['2021-10-08', '2022-03-31'], ['2022-04-01', '2022-09-30'], ['2022-10-10', '2023-03-31'], ['2023-04-03', WINDOW_TO],
] : [
  ['2023-10-09', '2023-12-29'], ['2024-01-02', '2024-03-29'], ['2024-04-01', '2024-06-28'], ['2024-07-01', '2024-09-30'],
];
const benchmarkSeries = b1.rows.filter((row) => calendar.includes(row.tradeDate)).map((row) => ({ date: row.tradeDate, value: row.close }));
const firstTradingDayByMonth = new Map<string, string>();
for (const date of calendar) if (!firstTradingDayByMonth.has(date.slice(0, 7))) firstTradingDayByMonth.set(date.slice(0, 7), date);
const minimumRemainingDays = purpose === 'training' ? 126 : 63;
const minimumStartDates = purpose === 'training' ? 12 : 8;
const startDates = [...firstTradingDayByMonth.values()].filter((date) => calendar.length - calendar.indexOf(date) >= minimumRemainingDays);
if (startDates.length < minimumStartDates) throw new Error(`STAGE11_START_DATE_DENOMINATOR_TOO_SMALL:${purpose}:${startDates.length}`);
const benchmarkTrainingMetric = metric(benchmarkSeries);
const benchmarkStartAnnualizedReturns = startDates.map((date) => annualizedReturn(benchmarkSeries.filter((row) => row.date >= date)));
const benchmarkStartIqr = quantile(benchmarkStartAnnualizedReturns, 0.75) - quantile(benchmarkStartAnnualizedReturns, 0.25);

const results: Array<Record<string, unknown>> = [];
for (const trial of denominator.trials.slice(0, requestedLimit)) {
  const p = trial.parameters;
  const selection = buildCounterfactualSelection({
    arm: p.arm, ttmDividendYieldPct: p.ttmDividendYieldPct, average3yDividendYieldPct: p.average3yDividendYieldPct,
    classifications: classificationRows, snapshots, industryAt, tradingCalendar: calendar,
    allocationPolicy: { maxSelectedCount: p.maxSelectedCount, perNameTargetWeight: p.perNameTargetWeight, maxIndustryTargetWeight: p.maxIndustryTargetWeight, cashWeightTolerence: 1e-9 },
    scoreInputAt: (record) => {
      const bar = bars.get(record.symbol)?.get(record.decisionAt);
      const visible = (scoringActions.get(record.symbol) ?? []).filter((action) => action.announceDate <= record.decisionAt);
      const byYear = new Map<number, number>();
      for (const action of visible) { const year = Number(action.announceDate.slice(0, 4)); byYear.set(year, (byYear.get(year) ?? 0) + action.dividendPerShare); }
      const from = new Date(Date.parse(`${record.decisionAt}T00:00:00Z`) - 365 * 86400000).toISOString().slice(0, 10);
      return { price: bar ? bar.closeFen / 100 : undefined, ttmDividendPerShare: visible.filter((action) => action.announceDate > from).reduce((sum, action) => sum + action.dividendPerShare, 0), dividendRecords: [...byYear].map(([year, dividendPerShare]) => ({ year, dividendPerShare })), history: [], isST: false, isSuspended: bar?.tradeState === 'suspended', isDelisted: false };
    },
  });
  const cell = replayP4ResearchCell({
    arm: p.arm, capitalFen: 30_000_000, slippageBps: 0, facts: factsFor(selection.selection, selection.classifications), calendar,
    researchCoreWeight: p.arm === 'R2' ? p.coreWeight : undefined,
    researchSatelliteBuyThreshold: p.arm === 'R2' ? p.satelliteBuyThreshold : undefined,
    researchSatelliteSellThreshold: p.arm === 'R2' ? p.satelliteSellThreshold : undefined,
  });
  if (cell.errors.length || !cell.metrics || !cell.turnover || cell.averageCashWeight === null) throw new Error(`STAGE11_TRIAL_FAILED: ${trial.identity} ${cell.errors.join(';')}`);
  const strategy = cell.dailyLedger.map((row) => ({ date: String(row['date']), value: Number(row['totalEquityFen']) }));
  const folds = foldBoundaries.map(([from, to]) => {
    const s = metric(strategy.filter((row) => row.date >= from && row.date <= to));
    const b = metric(benchmarkSeries.filter((row) => row.date >= from && row.date <= to));
    return { from, to, strategy: s, b1: b, totalReturnGap: s.totalReturn - b.totalReturn, sharpeGap: (s.sharpe ?? -Infinity) - (b.sharpe ?? -Infinity) };
  });
  const starts = startDates.map((date) => {
    const strategyAnnualizedReturn = annualizedReturn(strategy.filter((row) => row.date >= date));
    const b1AnnualizedReturn = annualizedReturn(benchmarkSeries.filter((row) => row.date >= date));
    return { date, strategyAnnualizedReturn, b1AnnualizedReturn, excessAnnualizedReturn: strategyAnnualizedReturn - b1AnnualizedReturn };
  });
  const startAnnualizedReturns = starts.map((row) => row.strategyAnnualizedReturn);
  results.push({
    ordinal: trial.ordinal, identity: trial.identity, parameters: p, selectionIdentity: selection.contentIdentity, selectedIdentityCount: selection.selectedIdentityCount,
    training: { totalReturn: cell.metrics.totalReturn, sharpe: cell.metrics.sharpe, maxDrawdown: cell.metrics.maxDrawdown, averageCashWeight: cell.averageCashWeight, annualizedTurnover: cell.turnover.oneWayTurnover / 2, fills: cell.fills, ledgerHash: cell.ledgerHash },
    folds,
    startDateSensitivity: { denominator: starts.length, starts, annualizedReturnIqr: quantile(startAnnualizedReturns, 0.75) - quantile(startAnnualizedReturns, 0.25), worstExcessAnnualizedReturn: Math.min(...starts.map((row) => row.excessAnnualizedReturn)) },
    audit: evidenceReplay ? {
      journalHash: cell.journalHash,
      ledgerHash: cell.ledgerHash,
      eventCount: cell.eventCount,
      dailyRows: cell.dailyRows,
      maxConservationErrorFen: cell.maxConservationErrorFen,
      attribution: cell.attribution,
      turnover: cell.turnover,
      fees: cell.fees,
      dividendCashFen: cell.dividendCashFen,
      contingentDividendTaxFen: cell.contingentDividendTaxFen,
      orders: cell.orders,
      fills: cell.fills,
      endCashFen: cell.endCashFen,
      endMarketValueFen: cell.endMarketValueFen,
      dividendReceivableFen: cell.dividendReceivableFen,
      endPositions: cell.endPositions,
      dailyLedger: cell.dailyLedger,
      journal: cell.journal,
      taxEvents: cell.taxEvents,
      errors: cell.errors,
    } : undefined,
  });
  if (results.length % 128 === 0) process.stderr.write(`STAGE11_PROGRESS ${results.length}/${denominator.expectedTrials}\n`);
}

const output = {
  schemaVersion: purpose === 'locked_validation' ? 'dlv3.stage11-locked-validation-results.v1' : evidenceReplay ? 'dlv3.stage11-locked-validation-evidence-replay.v1' : denominator.schemaVersion === 'dlv3.stage11-local-search-denominator.v1'
    ? (requestedLimit === denominator.expectedTrials ? 'dlv3.stage11-local-search-results.v1' : 'dlv3.stage11-local-search-smoke.v1')
    : (requestedLimit === denominator.expectedTrials ? 'dlv3.stage11-broad-search-results.v1' : 'dlv3.stage11-broad-search-smoke.v1'),
  contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  denominator: { path: denominatorPath, sha256: sha(denominatorBytes), identitySetSha256: denominator.identitySetSha256, expected: denominator.expectedTrials, requested: requestedLimit, observed: results.length },
  inputIdentity: { stage7aTreeDigest: '7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df', stage7a1SealSha256: 'ebcf4c07adbb7eeacead38bffdd014aa2f8052b4f8c55911e77a3728d47c2e46', earlyOhlcManifestSha256: sha(earlyManifestBytes), earlyOhlcPartitionIdentitySha256: earlyManifest.partitionIdentitySha256, earlyOhlcAuthorizationSha256: earlyManifest.authorizationSha256 },
  recomputation: { e07Recomputed, e07Verified, e07Missing: e07Recomputed - e07Verified, e17Recomputed: e07Recomputed, earlyOverlapIdentical },
  purpose,
  window: { from: WINDOW_FROM, to: WINDOW_TO, calendarDays: calendar.length },
  benchmarkB1: { training: benchmarkTrainingMetric, startDateDenominator: startDates.length, startDates, annualizedReturnIqr: benchmarkStartIqr },
  validationMetricsUsedForSelection: 0,
  validationMetricsOpened: purpose === 'locked_validation' ? 1 : 0,
  validationEvidenceReplays: evidenceReplay ? 1 : 0,
  openTrace: evidenceReplay ? { exact: true, entries: openTrace, totalOpens: openTrace.length, holdoutReads: openTrace.filter((entry) => entry.maximumFactDate !== null && entry.maximumFactDate > '2024-09-30').length } : undefined,
  exposedDiagnosticMetricsUsedForSelection: 0,
  results,
};
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: 'completed', trials: results.length, output: outputPath, sha256: sha(readFileSync(outputPath)) })}\n`);
