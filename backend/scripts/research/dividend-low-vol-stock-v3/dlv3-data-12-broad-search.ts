#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { allocateStructuralTargets } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/portfolio.js';
import { scoreStructuralCandidates, type StructuralCandidate } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/scoring.js';
import { stage12ParameterIdentity, type Stage12Parameters } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.js';

const BACKEND = resolve(import.meta.dirname, '../../..');
const DEFAULT_STAGE7A = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE');
const DEFAULT_STAGE7A1 = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A1-CODEX-20261027T112056Z');
const WINDOW_FROM = '2021-10-08'; const WINDOW_TO = '2024-09-30';
const argv = process.argv.slice(2); const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const denominatorPath = resolve(arg('denominator')); const earlyManifestPath = resolve(arg('early-manifest')); const earlyRoot = resolve(arg('early-root')); const outputPath = resolve(arg('output')); const actionPath = resolve(arg('actions')); const actionReceiptPath = resolve(arg('action-receipt'));
const optionalArg = (name: string): string | null => { const index = argv.indexOf(`--${name}`); return index < 0 || !argv[index + 1] ? null : resolve(argv[index + 1]!); };
const STAGE7A = optionalArg('stage7a-root') ?? DEFAULT_STAGE7A;
const replayOverride = optionalArg('replay');
const faultOverlayPath = optionalArg('fault-overlay');
const limitIndex = argv.indexOf('--limit'); const limit = limitIndex < 0 ? null : Number(argv[limitIndex + 1]);
const detailIndex = argv.indexOf('--detail-identity'); const detailIdentity = detailIndex < 0 ? null : String(argv[detailIndex + 1] ?? '');
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const stablePath = (path: string): string => resolve(path).startsWith(`${BACKEND}/`) ? resolve(path).slice(BACKEND.length + 1) : resolve(path);
const openTrace: Array<{ sequence: number; path: string; sha256: string; purpose: string; maximumFactDate: string | null }> = [];
const trace = (path: string, bytes: Buffer, purpose: string, maximumFactDate: string | null): void => { openTrace.push({ sequence: openTrace.length + 1, path: stablePath(path), sha256: sha(bytes), purpose, maximumFactDate }); };
const openJson = <T>(path: string, purpose: string, maximumFactDate: string | null, expectedSha?: string): T => { const bytes = readFileSync(path); if (expectedSha && sha(bytes) !== expectedSha) throw new Error(`STAGE12_INPUT_HASH_MISMATCH:${path}`); trace(path, bytes, purpose, maximumFactDate); return JSON.parse(bytes.toString('utf8')) as T; };

type Partition = { partitionKey: string; path: string; sha256: string; state: string; minDate: string; maxDate: string };
type Manifest = { domains: Array<{ domain: string; partitions: Partition[] }> };
const manifest = openJson<Manifest>(resolve(STAGE7A, 'manifest.json'), 'accepted_input_manifest', null);
const domain = (name: string): Partition[] => manifest.domains.find((entry) => entry.domain === name)?.partitions ?? [];
const denominatorBytes = readFileSync(denominatorPath); trace(denominatorPath, denominatorBytes, 'frozen_trial_denominator', null);
const denominator = JSON.parse(denominatorBytes.toString('utf8')) as { expectedTrials: number; identitySetSha256: string; trials: Array<{ ordinal: number; identity: string; parameters: Stage12Parameters }> };
const requested = limit ?? denominator.expectedTrials;
const denominatorKind = denominator.expectedTrials === 768 ? 'broad' : denominator.expectedTrials === 192 ? 'local' : null;
if (denominatorKind === null || denominator.trials.length !== denominator.expectedTrials || !Number.isInteger(requested) || requested < 1 || requested > denominator.expectedTrials) throw new Error('STAGE12_DENOMINATOR_INVALID');
for (const trial of denominator.trials) if (stage12ParameterIdentity(trial.parameters) !== trial.identity) throw new Error('STAGE12_DENOMINATOR_IDENTITY_MISMATCH');
const observedIdentitySet = sha(denominator.trials.map((trial) => trial.identity).sort().join('\n') + (denominatorKind === 'broad' ? '\n' : ''));
if (observedIdentitySet !== denominator.identitySetSha256) throw new Error('STAGE12_DENOMINATOR_IDENTITY_SET_MISMATCH');

type FaultOverlay = { maximumFactDate: string; missingPriceDate?: string; allocationFault?: 'per_name' | 'industry' | 'cash'; costBps?: number[] };
let faultOverlay: FaultOverlay | null = null;
if (faultOverlayPath !== null) {
  if (process.env['DLV3_STAGE12_FAULT_INJECTION'] !== '1') throw new Error('STAGE12_FAULT_OVERLAY_FORBIDDEN');
  faultOverlay = openJson<FaultOverlay>(faultOverlayPath, 'falsification_input_overlay', WINDOW_TO);
  if (faultOverlay.maximumFactDate > WINDOW_TO) throw new Error('STAGE12_FAULT_OVERLAY_DATE_BOUNDARY');
}
const costGrid = faultOverlay?.costBps ?? [0, 5, 10];
if (JSON.stringify(costGrid) !== JSON.stringify([0, 5, 10])) throw new Error('STAGE12_COST_DIRECTION_INVALID');

type Action = { symbol: string; announcementDate: string | null; recordDate: string | null; exDate: string; reportPeriod: string | null; noticeDate: string | null; cashDividendPerShare: number; stockDividendPerShare: number; reserveToStockPerShare: number };
const actionReceiptBytes = readFileSync(actionReceiptPath); trace(actionReceiptPath, actionReceiptBytes, 'bounded_action_receipt', null); const actionReceipt = JSON.parse(actionReceiptBytes.toString('utf8')) as { payloadSha256: string; universeCount: number; allPersistedDateFieldsWithinCeiling: boolean };
if (actionReceipt.universeCount !== 508 || !actionReceipt.allPersistedDateFieldsWithinCeiling) throw new Error('STAGE12_ACTION_RECEIPT_INVALID');
const actionPayload = openJson<{ schemaVersion: string; serverBounded: boolean; ceiling: string; universeCount: number; rows: Action[] }>(actionPath, 'physically_bounded_corporate_actions', WINDOW_TO, actionReceipt.payloadSha256);
if (actionPayload.schemaVersion !== 'dlv3.stage12-bounded-actions.v1' || !actionPayload.serverBounded || actionPayload.ceiling !== WINDOW_TO || actionPayload.universeCount !== 508) throw new Error('STAGE12_ACTION_PAYLOAD_INVALID');
const actionIdentity = (row: Action): string => `${row.symbol}|${row.exDate}|${row.cashDividendPerShare}|${row.stockDividendPerShare}|${row.reserveToStockPerShare}`;
if (new Set(actionPayload.rows.map(actionIdentity)).size !== actionPayload.rows.length) throw new Error('STAGE12_ACTION_DUPLICATE_IDENTITY');
for (const row of actionPayload.rows) for (const value of [row.announcementDate, row.recordDate, row.exDate, row.reportPeriod, row.noticeDate]) if (value !== null && value > WINDOW_TO) throw new Error('STAGE12_ACTION_DATE_BOUNDARY');
const actionByDate = new Map<string, Action[]>(); for (const action of actionPayload.rows) actionByDate.set(action.exDate, [...(actionByDate.get(action.exDate) ?? []), action]);

const benchmarkPart = domain('benchmark').find((partition) => partition.partitionKey === 'benchmark|H20269'); if (!benchmarkPart) throw new Error('STAGE12_B1_MISSING');
const benchmark = openJson<{ rows: Array<{ tradeDate: string; close: number }> }>(resolve(STAGE7A, benchmarkPart.path), 'b1_total_return', WINDOW_TO, benchmarkPart.sha256);
const calendar = benchmark.rows.filter((row) => row.tradeDate >= WINDOW_FROM && row.tradeDate <= WINDOW_TO).map((row) => row.tradeDate).sort();
if (calendar.length < 700 || calendar[0] !== WINDOW_FROM || calendar.at(-1) !== WINDOW_TO) throw new Error(`STAGE12_CALENDAR_INVALID:${calendar.length}`);
const b1 = new Map(benchmark.rows.filter((row) => calendar.includes(row.tradeDate)).map((row) => [row.tradeDate, row.close]));

const closes = new Map<string, Map<string, number>>(); const tradeStates = new Map<string, { verified: boolean; tradable: boolean }>();
for (const partition of domain('raw_ohlc').filter((entry) => entry.state === 'valid' && entry.minDate <= WINDOW_TO && entry.maxDate >= '2020-10-01')) {
  const symbol = partition.partitionKey.split('|')[1]!; const payload = openJson<{ rows: Array<Record<string, unknown>> }>(resolve(STAGE7A, partition.path), 'development_raw_ohlc', partition.maxDate, partition.sha256);
  const series = closes.get(symbol) ?? new Map<string, number>();
  for (const row of payload.rows) {
    const date = String(row['date']); const close = Number(row['close']); if (date <= WINDOW_TO && Number.isFinite(close) && close > 0) series.set(date, close);
    if (date >= WINDOW_FROM && date <= WINDOW_TO) { const verified = ['0', '1'].includes(String(row['tradestatus'])) && ['0', '1'].includes(String(row['isST'])); tradeStates.set(`${symbol}|${date}`, { verified, tradable: verified && String(row['tradestatus']) === '1' }); }
  }
  closes.set(symbol, series);
}

type EarlyManifest = { schemaVersion: string; status: string; partitions: Array<{ symbol: string; identity: string; relativeDirectory: string; payloadSha256: string }> };
const earlyManifestBytes = readFileSync(earlyManifestPath); trace(earlyManifestPath, earlyManifestBytes, 'verified_early_input_manifest', null);
const earlyManifest = JSON.parse(earlyManifestBytes.toString('utf8')) as EarlyManifest;
if (earlyManifest.schemaVersion !== 'dlv3.stage11-early-ohlc-input-manifest.v1' || earlyManifest.status !== 'VERIFIED_FROZEN_INPUT') throw new Error('STAGE12_EARLY_MANIFEST_INVALID');
for (const partition of earlyManifest.partitions) {
  const path = resolve(earlyRoot, partition.relativeDirectory, 'payload.json'); const payload = openJson<{ rows: Array<Record<string, unknown>> }>(path, 'early_history_for_pit_features', '2020-09-30', partition.payloadSha256);
  const series = closes.get(partition.symbol) ?? new Map<string, number>();
  for (const row of payload.rows) { const date = String(row['date']); const close = Number(row['close']); if (date <= '2020-09-30' && Number.isFinite(close) && close > 0 && !series.has(date)) series.set(date, close); }
  closes.set(partition.symbol, series);
}
if (faultOverlay?.missingPriceDate) { let removed = 0; for (const series of closes.values()) if (series.delete(faultOverlay.missingPriceDate)) removed += 1; if (removed === 0) throw new Error('STAGE12_MISSING_PRICE_FAULT_NOT_APPLIED'); }

const industry = openJson<{ rows: Array<{ symbol: string; industryCode: string; effectiveFrom: string; effectiveTo: string | null; publishedAt: string }> }>(resolve(STAGE7A, 'derived/industry-intervals.json'), 'pit_industry', WINDOW_TO, 'b263c1701e5e7829b05d9701b983b043af26ae02dc59330ac16bfa903160b770');
const industryAt = (symbol: string, date: string): string | null => { const rows = industry.rows.filter((row) => row.symbol === symbol && row.effectiveFrom <= date && (row.effectiveTo === null || date < row.effectiveTo) && row.publishedAt <= date).sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom)); return rows.length === 1 ? rows[0]!.industryCode : null; };
type Evaluation = { identity: { fieldId: string }; value: unknown; eligibility: string; evidenceState: string; reasonCode: string };
type Classification = { decisionAt: string; symbol: string; evaluations: Evaluation[] };
const replayPath = replayOverride ?? resolve(DEFAULT_STAGE7A1, 'derived/full-selection-replay.json');
const replay = openJson<{ classificationRows: Classification[] }>(replayPath, 'accepted_pit_evaluations', WINDOW_TO, replayOverride === null ? '57c48ec50a8afc0edc3a1dbd98a41913126702d07a31cc31e0fe1d50fb1c833c' : undefined);
const rows = replay.classificationRows.filter((row) => row.decisionAt >= WINDOW_FROM && row.decisionAt <= WINDOW_TO);

const trailingInverseVolatility = (symbol: string, decisionAt: string): number | null => { const values = [...(closes.get(symbol) ?? [])].filter(([date]) => date <= decisionAt).sort(([left], [right]) => left.localeCompare(right)).slice(-61).map(([, close]) => close); if (values.length < 40) return null; const returns = values.slice(1).map((value, index) => value / values[index]! - 1); const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length; const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1); return variance > 0 ? 1 / Math.sqrt(variance) : null; };
const byDecision = new Map<string, Classification[]>(); for (const row of rows) byDecision.set(row.decisionAt, [...(byDecision.get(row.decisionAt) ?? []), row]);
const economicValues = new Map<string, { values: Record<string, number | null>; neutral: string[]; safety: boolean; e17Verified: boolean; industry: string | null; inverseVolatility: number | null }>();
for (const row of rows) {
  const evaluations = new Map(row.evaluations.map((evaluation) => [evaluation.identity.fieldId, evaluation]));
  const safety = ['E01', 'E02', 'E03', 'E04', 'E09', 'E10'].every((field) => evaluations.get(field)?.eligibility === 'pass' && evaluations.get(field)?.evidenceState === 'verified');
  const values: Record<string, number | null> = {};
  for (const field of ['E06', 'E07', 'E08', 'E11', 'E12', 'E13', 'E14', 'E15', 'E16', 'E17']) { const value = evaluations.get(field)?.value; values[field] = typeof value === 'number' && Number.isFinite(value) ? value : null; }
  const neutral = evaluations.get('E13')?.reasonCode.includes('FINANCIAL_EXEMPT') ? ['E13'] : [];
  economicValues.set(`${row.decisionAt}|${row.symbol}`, { values, neutral, safety, e17Verified: evaluations.get('E17')?.evidenceState === 'verified', industry: industryAt(row.symbol, row.decisionAt), inverseVolatility: trailingInverseVolatility(row.symbol, row.decisionAt) });
}

const decisions = [...byDecision.keys()].sort(); const nextCalendar = (date: string): string | null => calendar.find((candidate) => candidate > date) ?? null;
type Target = { symbol: string; industryCode: string; weight: number; score: number };
const targetCache = new Map<string, { targets: Map<string, Target[]>; breadths: number[] }>();
const targetsFor = (parameters: Stage12Parameters): { targets: Map<string, Target[]>; breadths: number[] } => {
  const key = JSON.stringify({ ...parameters, rebalanceBand: undefined }); const prior = targetCache.get(key); if (prior) return prior;
  const targets = new Map<string, Target[]>(); const breadths: number[] = [];
  for (const decisionAt of decisions) {
    const candidates: StructuralCandidate[] = [];
    for (const row of byDecision.get(decisionAt) ?? []) { const item = economicValues.get(`${decisionAt}|${row.symbol}`)!; const evidence = item.values['E17']; const close = closes.get(row.symbol)?.get(decisionAt); if (!item.safety || !item.e17Verified || evidence === null || evidence / 100 < parameters.minimumEvidenceQuality || !item.industry || close === undefined) continue; candidates.push({ symbol: row.symbol, industryCode: item.industry, values: item.values, neutralFields: item.neutral, inverseVolatility: item.inverseVolatility }); }
    const scored = scoreStructuralCandidates(candidates, parameters.scoreFamily); const allocation = allocateStructuralTargets(scored, parameters); const mutated = allocation.allocations.map((row) => ({ ...row }));
    if (faultOverlay?.allocationFault === 'per_name' && mutated[0]) mutated[0].weight = parameters.perNameCap + .01;
    if (faultOverlay?.allocationFault === 'industry' && mutated.length >= 2) for (const row of mutated) row.industryCode = mutated[0]!.industryCode;
    if (faultOverlay?.allocationFault === 'cash' && mutated[0]) mutated[0].weight += .01;
    const invested = mutated.reduce((sum, row) => sum + row.weight, 0); const industryWeights = new Map<string, number>(); for (const row of mutated) industryWeights.set(row.industryCode, (industryWeights.get(row.industryCode) ?? 0) + row.weight);
    if (faultOverlay?.allocationFault === 'cash' && (invested > parameters.targetEquityExposure + 1e-9 || 1 - invested < -1e-9)) throw new Error('STAGE12_WEIGHT_CASH_CONSERVATION');
    if (mutated.some((row) => row.weight > parameters.perNameCap + 1e-9)) throw new Error('STAGE12_PER_NAME_CAP');
    if ([...industryWeights.values()].some((weight) => weight > parameters.industryCap + 1e-9)) throw new Error('STAGE12_INDUSTRY_CAP');
    if (invested > parameters.targetEquityExposure + 1e-9 || 1 - invested < -1e-9 || Math.abs(invested + (1 - invested) - 1) > 1e-12) throw new Error('STAGE12_WEIGHT_CASH_CONSERVATION');
    const effective = nextCalendar(decisionAt); if (effective) targets.set(effective, mutated); breadths.push(mutated.length);
  }
  const result = { targets, breadths }; targetCache.set(key, result); return result;
};

type Simulation = { series: Array<{ date: string; value: number; cashWeight: number }>; turnover: number; averageEquityExposure: number; coverageFindings: number; actionCash: number; stockActionValue: number; pricePnl: number; transactionCost: number; execution: { submittedOrderDays: number; verifiedOrderDays: number; terminalOrderDays: number; verifiedRatio: number; terminalRatio: number; terminalEvidence: string; status: string } };
const simulate = (targets: Map<string, Target[]>, band: number, costBps: number, startDate = WINDOW_FROM): Simulation => {
  let cash = 30_000_000; const units = new Map<string, number>(); const marks = new Map<string, number>(); let grossTurnover = 0; let transactionCost = 0; let actionCash = 0; let stockActionValue = 0; let pricePnl = 0; let coverageFindings = 0; let submittedOrderDays = 0; let verifiedOrderDays = 0; let terminalOrderDays = 0; const series: Simulation['series'] = [];
  for (const date of calendar.filter((value) => value >= startDate)) {
    for (const [symbol, quantity] of [...units]) { const close = closes.get(symbol)?.get(date); if (close !== undefined) { const prior = marks.get(symbol); if (prior !== undefined) pricePnl += quantity * (close - prior); marks.set(symbol, close); } else if (quantity > 0) coverageFindings += 1; }
    for (const action of actionByDate.get(date) ?? []) { const quantity = units.get(action.symbol) ?? 0; if (quantity <= 0) continue; if (action.cashDividendPerShare > 0) { const received = quantity * action.cashDividendPerShare; cash += received; actionCash += received; } const stock = action.stockDividendPerShare + action.reserveToStockPerShare; if (stock > 0) { stockActionValue += quantity * stock * (marks.get(action.symbol) ?? 0); units.set(action.symbol, quantity * (1 + stock)); } }
    const targetRows = targets.get(date);
    if (targetRows) {
      const marketBefore = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const equityBefore = cash + marketBefore; const currentValues = new Map([...units].map(([symbol, quantity]) => [symbol, quantity * (marks.get(symbol) ?? 0)])); const targetMap = new Map(targetRows.filter((row) => closes.get(row.symbol)?.get(date) !== undefined).map((row) => [row.symbol, row]));
      const allSymbols = new Set([...currentValues.keys(), ...targetMap.keys()]); let traded = 0;
      const desired = new Map<string, number>();
      for (const symbol of allSymbols) { const currentValue = currentValues.get(symbol) ?? 0; const currentWeight = equityBefore > 0 ? currentValue / equityBefore : 0; const targetWeight = targetMap.get(symbol)?.weight ?? 0; const hasIntent = Math.abs(currentWeight - targetWeight) > band; const desiredValue = hasIntent ? equityBefore * targetWeight : currentValue; desired.set(symbol, desiredValue); traded += Math.abs(desiredValue - currentValue); if (hasIntent) { submittedOrderDays += 1; const state = tradeStates.get(`${symbol}|${date}`); if (state?.verified) verifiedOrderDays += 1; } }
      const cost = traded * costBps / 10_000; const desiredTotal = [...desired.values()].reduce((sum, value) => sum + value, 0); const scale = desiredTotal + cost > equityBefore && desiredTotal > 0 ? (equityBefore - cost) / desiredTotal : 1;
      units.clear(); for (const [symbol, value] of desired) { const close = closes.get(symbol)?.get(date); const scaled = value * scale; if (close !== undefined && scaled > 1e-9) { units.set(symbol, scaled / close); marks.set(symbol, close); } }
      cash = equityBefore - [...units].reduce((sum, [symbol, quantity]) => sum + quantity * marks.get(symbol)!, 0) - cost; grossTurnover += traded / Math.max(equityBefore, 1); transactionCost += cost;
    }
    const marketValue = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const equity = cash + marketValue; series.push({ date, value: equity, cashWeight: equity > 0 ? cash / equity : 1 });
  }
  const verifiedRatio = submittedOrderDays === 0 ? 0 : verifiedOrderDays / submittedOrderDays; const terminalRatio = submittedOrderDays === 0 ? 0 : terminalOrderDays / submittedOrderDays;
  return { series, turnover: grossTurnover / 2 / 3, averageEquityExposure: 1 - series.reduce((sum, row) => sum + row.cashWeight, 0) / series.length, coverageFindings, actionCash, stockActionValue, pricePnl, transactionCost, execution: { submittedOrderDays, verifiedOrderDays, terminalOrderDays, verifiedRatio, terminalRatio, terminalEvidence: 'NOT_REPLAYED_NEXT_OPEN_T1_LIMIT_STATE', status: 'BLOCKED_EXECUTION_DATA' } };
};

type Metric = { totalReturn: number; sharpe: number | null; maxDrawdown: number };
const metric = (series: Array<{ value: number }>): Metric => { if (series.length < 2) return { totalReturn: 0, sharpe: null, maxDrawdown: 0 }; const returns = series.slice(1).map((row, index) => row.value / series[index]!.value - 1); const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length; const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1); let peak = series[0]!.value; let drawdown = 0; for (const row of series) { peak = Math.max(peak, row.value); drawdown = Math.max(drawdown, 1 - row.value / peak); } return { totalReturn: series.at(-1)!.value / series[0]!.value - 1, sharpe: variance > 0 ? mean / Math.sqrt(variance) * Math.sqrt(252) : null, maxDrawdown: drawdown }; };
const benchmarkSeries = calendar.map((date) => ({ date, value: b1.get(date)! })); const b1Metric = metric(benchmarkSeries);
const folds = [['2021-10-08', '2022-06-30'], ['2022-07-01', '2023-03-31'], ['2023-04-03', '2023-12-29'], ['2024-01-02', '2024-09-30']] as const;
const firstByMonth = new Map<string, string>(); for (const date of calendar) if (!firstByMonth.has(date.slice(0, 7))) firstByMonth.set(date.slice(0, 7), date); const startDates = [...firstByMonth.values()].filter((date) => calendar.length - calendar.indexOf(date) >= 126);
const annualized = (series: Array<{ value: number }>): number => (series.at(-1)!.value / series[0]!.value) ** (252 / (series.length - 1)) - 1;
const quantile = (values: number[], p: number): number => { const sorted = [...values].sort((a, b) => a - b); const position = (sorted.length - 1) * p; const low = Math.floor(position); const high = Math.ceil(position); return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low); };
const median = (values: number[]): number => quantile(values, 0.5);
const results: Array<Record<string, unknown>> = [];
let candidateDetail: Record<string, unknown> | null = null;
for (const trial of denominator.trials.slice(0, requested)) {
  const target = targetsFor(trial.parameters); const simulations = new Map(costGrid.map((bps) => [bps, simulate(target.targets, trial.parameters.rebalanceBand, bps)])); const main = simulations.get(5)!; const strategyMetric = metric(main.series); const foldResults = folds.map(([from, to]) => { const strategy = metric(main.series.filter((row) => row.date >= from && row.date <= to)); const benchmarkFold = metric(benchmarkSeries.filter((row) => row.date >= from && row.date <= to)); return { from, to, strategy, b1: benchmarkFold, returnGap: strategy.totalReturn - benchmarkFold.totalReturn, returnCapture: benchmarkFold.totalReturn > 0 ? strategy.totalReturn / benchmarkFold.totalReturn : null, sharpeGap: strategy.sharpe === null || benchmarkFold.sharpe === null ? null : strategy.sharpe - benchmarkFold.sharpe }; });
  const breadthMedian = median(target.breadths); const feasible = main.averageEquityExposure >= 0.8 - 1e-9 && main.averageEquityExposure <= 1 + 1e-9 && breadthMedian >= 10 && main.turnover <= 4 && strategyMetric.maxDrawdown <= b1Metric.maxDrawdown && main.coverageFindings === 0;
  const starts = feasible ? startDates.map((date) => { const restarted = simulate(target.targets, trial.parameters.rebalanceBand, 5, date); const strategy = annualized(restarted.series); const benchmarkStart = annualized(benchmarkSeries.filter((row) => row.date >= date)); return { date, strategy, b1: benchmarkStart, excess: strategy - benchmarkStart, capture: benchmarkStart > 0 ? strategy / benchmarkStart : null }; }) : []; const strategyStartReturns = starts.map((row) => row.strategy);
  const endMinusStart = main.series.at(-1)!.value - main.series[0]!.value; const explained = main.pricePnl + main.actionCash + main.stockActionValue - main.transactionCost;
  results.push({ ordinal: trial.ordinal, identity: trial.identity, parameters: trial.parameters, feasible, metrics: strategyMetric, benchmarkB1: b1Metric, averageEquityExposure: main.averageEquityExposure, annualizedTurnover: main.turnover, medianBreadth: breadthMedian, coverageFindings: main.coverageFindings, transactionCost: main.transactionCost, actionCash: main.actionCash, executionEvidence: main.execution, returnDecomposition: { endMinusStart, pricePnl: main.pricePnl, cashActions: main.actionCash, stockActions: main.stockActionValue, transactionCost: main.transactionCost, explained, residual: endMinusStart - explained }, folds: foldResults, startDateSensitivity: feasible ? { denominator: starts.length, annualizedReturnIqr: quantile(strategyStartReturns, 0.75) - quantile(strategyStartReturns, 0.25), b1AnnualizedReturnIqr: quantile(starts.map((row) => row.b1), 0.75) - quantile(starts.map((row) => row.b1), 0.25), medianPositiveB1Capture: median(starts.filter((row) => row.capture !== null).map((row) => row.capture!)), worstExcess: Math.min(...starts.map((row) => row.excess)), starts } : null, costSensitivity: [...simulations].map(([bps, simulation]) => ({ bps, metrics: metric(simulation.series), transactionCost: simulation.transactionCost })) });
  if (detailIdentity === trial.identity) candidateDetail = { identity: trial.identity, parameters: trial.parameters, targets: [...target.targets].map(([date, allocations]) => ({ date, allocations })), seriesAt5Bps: main.series, transactionCost: main.transactionCost, actionCash: main.actionCash, executionEvidence: main.execution, returnDecomposition: { endMinusStart, pricePnl: main.pricePnl, cashActions: main.actionCash, stockActions: main.stockActionValue, transactionCost: main.transactionCost, explained, residual: endMinusStart - explained } };
  if (results.length % 96 === 0) process.stderr.write(`STAGE12_PROGRESS ${results.length}/${requested}\n`);
}
if (detailIdentity !== null && candidateDetail === null) throw new Error('STAGE12_DETAIL_IDENTITY_NOT_IN_DENOMINATOR');
const output = { schemaVersion: requested === denominator.expectedTrials ? `dlv3.stage12-${denominatorKind}-results.v2` : `dlv3.stage12-${denominatorKind}-smoke.v2`, contractSha256: '781cbf796ff1fd33071f6f81eb7dbf339971b361a9ab4a1c467fb7b866064190', denominator: { kind: denominatorKind, path: stablePath(denominatorPath), sha256: sha(denominatorBytes), identitySetSha256: denominator.identitySetSha256, expected: denominator.expectedTrials, observed: results.length }, window: { from: WINDOW_FROM, to: WINDOW_TO, calendarDays: calendar.length, independentValidation: false }, benchmarkB1: b1Metric, actionInput: { payloadSha256: actionReceipt.payloadSha256, universeCount: actionReceipt.universeCount, rows: actionPayload.rows.length, maximumDate: WINDOW_TO, duplicates: 0 }, openTrace: { totalOpens: openTrace.length, holdoutReads: openTrace.filter((entry) => entry.maximumFactDate !== null && entry.maximumFactDate > WINDOW_TO).length, entries: openTrace }, finalHoldoutReads: 0, exposedDiagnosticReads: 0, candidateDetail, results };
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8'); process.stdout.write(`${JSON.stringify({ trials: results.length, feasible: results.filter((row) => row.feasible).length, outputSha256: sha(readFileSync(outputPath)) })}\n`);
