#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { evaluateDividendBreakers, type CashflowRow, type DividendRow, type ProfitRow, type SelectionRow } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/breakers.js';
import { applyRiskBudgets } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/targets.js';
import { simulateOverlay, type CorporateAction, type SimulationInput } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import type { TargetSnapshot } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';
import { loadStage13Input, STAGE7A } from './dlv3-data-13-common.js';

const workspace = resolve(import.meta.dirname, '../../../..');
const backend = resolve(workspace, 'backend');
const long25 = resolve(backend, 'data/research/dividend-low-vol-stock-v3/long25');
const earlyPhysical = resolve(long25, 'official-physical-staging-v2');
const stage17Physical = resolve(backend, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-staging');
const stage11Early = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE11-C0-CODEX-20261028T160000Z/input-enhancement/early-raw-ohlc');
const stage14Result = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json');
const stage7Manifest = resolve(STAGE7A, 'manifest.json');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const normalizeDate = (value: string): string => /^\d{8}$/u.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value.slice(0, 10);

type EarlySnapshot = { decisionAt: string; allocations: Array<{ symbol: string; selected: boolean; targetWeight: number; industryCode: string }>; scores: Array<{ symbol: string; score: number }> };
type EarlyReplay = { decisionDates: string[]; snapshots: EarlySnapshot[]; classificationRows: SelectionRow[]; breakerInputs: { cashflows: CashflowRow[]; profits: ProfitRow[]; dividends: DividendRow[] } };
type MidReplay = { decisionDates: string[]; targetSurfaceAtDecision: TargetSnapshot[]; sourceSurface: { exactSetSha256: string }; counts: Record<string, number> };
type PartitionEnvelope = { value: { fields: string[]; rows: string[][] } };
type Continuation = { targetSurfaces: { gap: TargetSnapshot[]; exposed: TargetSnapshot[] }; targetDecisionLineage: Array<{ effectiveDate: string; decisionAt: string; source: string }>; calendar: string[]; b1: Record<string, number>; selectedPrices: Record<string, Record<string, { close: number; tradable: boolean }>>; actions: CorporateAction[]; counts: Record<string, number> };

const earlyPath = resolve(long25, 'replay-work/early-selection-2006-2017.json');
const early = json<EarlyReplay>(earlyPath);
const midPath = resolve(long25, 'replay-work/mid-selection-2018-2021.json');
const mid = json<MidReplay>(midPath);
const taintedDecisionDates = new Set(early.classificationRows.filter((row) => row.evaluations.some((evaluation) => evaluation.availableAtMax !== null && evaluation.availableAtMax > row.decisionAt)).map((row) => row.decisionAt));
const validEarlySnapshots = early.snapshots.filter((row) => !taintedDecisionDates.has(row.decisionAt));
const validEarlyDecisionDates = early.decisionDates.filter((date) => !taintedDecisionDates.has(date));
const scoreFor = (snapshot: EarlySnapshot, symbol: string): number => snapshot.scores.find((row) => row.symbol === symbol)?.score ?? 0;
const earlyBase: TargetSnapshot[] = validEarlySnapshots.map((snapshot) => ({ date: snapshot.decisionAt, allocations: snapshot.allocations.filter((row) => row.selected).map((row) => ({ symbol: row.symbol, industryCode: row.industryCode, weight: row.targetWeight, score: scoreFor(snapshot, row.symbol) })) }));
const earlyBreaker = evaluateDividendBreakers({ targets: earlyBase, decisionDates: validEarlyDecisionDates, ...early.breakerInputs, classifications: early.classificationRows.filter((row) => !taintedDecisionDates.has(row.decisionAt)), enforceAggregateCoverage: false });
const earlyU2AtDecision = applyRiskBudgets(earlyBreaker.targets);

const stage14 = json<{ targetSurfaces: { U2: TargetSnapshot[] }; inputs: Record<string, string>; breaker: { evidence: Array<{ decisionDate: string; targetDate: string }> } }>(stage14Result);
const acceptedU2 = stage14.targetSurfaces.U2;
if (!acceptedU2.length) throw new Error('LONG25_STAGE14_U2_EMPTY');
const continuationPath = resolve(long25, 'replay-work/continuation-u2-2024-2026.json'); const continuation = json<Continuation>(continuationPath); const continuationTargets = [...continuation.targetSurfaces.gap, ...continuation.targetSurfaces.exposed];

const closes = new Map<string, Map<string, number>>();
const verifiedTradeState = new Map<string, boolean>();
const physicalTradingDates = new Set<string>();
const putPrice = (symbol: string, date: string, close: unknown, tradestatus: unknown, isST: unknown): void => {
  const value = finite(close); if (!(value !== null && value > 0)) return;
  const map = closes.get(symbol) ?? new Map<string, number>(); map.set(date, value); closes.set(symbol, map);
  const trade = String(tradestatus ?? '1'); const st = String(isST ?? '0');
  verifiedTradeState.set(`${symbol}|${date}`, trade !== '0' && st !== '1');
  if (trade !== '0') physicalTradingDates.add(date);
};
const readPhysicalPrice = (root: string, symbol: string, year: number): void => {
  const path = resolve(root, `prices_raw__${symbol}__${year}`, 'partition.json');
  if (!existsSync(path)) return;
  const value = json<PartitionEnvelope>(path).value; const field = Object.fromEntries(value.fields.map((name, index) => [name, index]));
  for (const row of value.rows) putPrice(symbol, row[field['date']!]!, row[field['close']!], row[field['tradestatus']!], row[field['isST']!]);
};
const readStage11Price = (symbol: string, year: number): void => {
  const path = resolve(stage11Early, `raw_ohlc|${symbol}|${year}`, 'payload.json');
  if (!existsSync(path)) return;
  const payload = json<{ rows: Array<Record<string, unknown>> }>(path);
  for (const row of payload.rows) putPrice(symbol, String(row['date']), row['close'], row['tradestatus'], row['isST']);
};

const earlySymbols = new Set(earlyU2AtDecision.flatMap((target) => target.allocations.map((row) => row.symbol)));
for (const symbol of earlySymbols) {
  for (let year = 2006; year <= 2009; year += 1) readPhysicalPrice(earlyPhysical, symbol, year);
  for (let year = 2010; year <= 2017; year += 1) readPhysicalPrice(stage17Physical, symbol, year);
  readStage11Price(symbol, 2018);
}

const benchmarkRows = [
  ...[2006, 2007, 2008, 2009].flatMap((year) => json<{ value: Array<{ tradeDate: string; close: number }> }>(resolve(earlyPhysical, `benchmark_total_return__H20269__${year}`, 'partition.json')).value),
  ...json<{ value: Array<{ tradeDate: string; close: number }> }>(resolve(stage17Physical, 'benchmark_total_return__B1__H20269', 'partition.json')).value,
].map((row) => ({ ...row, tradeDate: normalizeDate(row.tradeDate) })).filter((row) => row.tradeDate >= '2006-01-04');
const stage7 = json<{ domains: Array<{ domain: string; partitions: Array<{ partitionKey: string; path: string }> }> }>(stage7Manifest);
const b1Part = stage7.domains.find((row) => row.domain === 'benchmark')?.partitions.find((row) => row.partitionKey === 'benchmark|H20269');
if (!b1Part) throw new Error('LONG25_B1_PARTITION_MISSING');
const stage7B1 = json<{ rows: Array<{ tradeDate: string; close: number }> }>(resolve(STAGE7A, b1Part.path)).rows;
benchmarkRows.push(...stage7B1.filter((row) => row.tradeDate >= '2020-10-01' && row.tradeDate <= '2024-09-30'));
const continuationCalendar = new Set(continuation.calendar);
benchmarkRows.push(...Object.entries(continuation.b1)
  .filter(([tradeDate]) => continuationCalendar.has(tradeDate))
  .map(([tradeDate, close]) => ({ tradeDate, close })));

const stage11CalendarPayload = json<{ rows: Array<Record<string, unknown>> }>(resolve(stage11Early, 'raw_ohlc|000001|2018', 'payload.json')).rows;
for (const year of [2019, 2020]) stage11CalendarPayload.push(...json<{ rows: Array<Record<string, unknown>> }>(resolve(stage11Early, `raw_ohlc|000001|${year}`, 'payload.json')).rows);
const stage13 = loadStage13Input();
const fullCalendar = [...new Set([
  ...benchmarkRows.filter((row) => row.tradeDate >= '2020-10-01' || physicalTradingDates.has(row.tradeDate)).map((row) => row.tradeDate),
  ...stage11CalendarPayload.filter((row) => String(row['tradestatus'] ?? '1') !== '0' && (finite(row['close']) ?? 0) > 0).map((row) => String(row['date'])),
  ...stage13.input.calendar,
  ...continuation.calendar,
].filter((date) => date >= '2006-01-01' && date <= '2026-10-28'))].sort();
const nextTradingDay = (date: string): string | null => fullCalendar.find((row) => row > date) ?? null;
const earlyU2 = earlyU2AtDecision.flatMap((target) => { const date = nextTradingDay(target.date); return date ? [{ ...target, date }] : []; });
const midU2 = mid.targetSurfaceAtDecision.flatMap((target) => { const date = nextTradingDay(target.date); return date ? [{ ...target, date }] : []; });
const replayStart = earlyU2[0]?.date; if (!replayStart) throw new Error('LONG25_VALID_REPLAY_START_MISSING');
const calendar = fullCalendar.filter((date) => date >= replayStart);
if (calendar[0] !== replayStart || calendar.at(-1) !== '2026-10-28') throw new Error(`LONG25_CALENDAR_BOUNDARY:${calendar[0]}:${calendar.at(-1)}`);
const targets: TargetSnapshot[] = [...earlyU2, ...midU2, ...acceptedU2, ...continuationTargets].sort((a, b) => a.date.localeCompare(b.date));
if (new Set(targets.map((row) => row.date)).size !== targets.length) throw new Error('LONG25_TARGET_DATE_DUPLICATE');

for (const [symbol, series] of stage13.input.closes) { const map = closes.get(symbol) ?? new Map<string, number>(); for (const [date, value] of series) map.set(date, value); closes.set(symbol, map); }
for (const [identity, state] of stage13.input.verifiedTradeState) verifiedTradeState.set(identity, state);
for (const [symbol, rows] of Object.entries(continuation.selectedPrices)) { const map = closes.get(symbol) ?? new Map<string, number>(); for (const [date, row] of Object.entries(rows)) { map.set(date, row.close); verifiedTradeState.set(`${symbol}|${date}`, row.tradable); } closes.set(symbol, map); }
for (const target of targets) for (const row of target.allocations) {
  const close = closes.get(row.symbol)?.get(target.date); if (!(close && close > 0)) throw new Error(`LONG25_TARGET_CLOSE_MISSING:${row.symbol}:${target.date}`);
  if (verifiedTradeState.get(`${row.symbol}|${target.date}`) !== true) throw new Error(`LONG25_TARGET_NOT_TRADABLE:${row.symbol}:${target.date}`);
}

const actions: CorporateAction[] = [
  ...early.breakerInputs.dividends.map((row) => ({ symbol: row.symbol, exDate: row.exDate, cashDividendPerShare: row.cashDividendPerShare ?? 0, stockDividendPerShare: row.stockDividendPerShare ?? 0, reserveToStockPerShare: row.reserveToStockPerShare ?? 0 })),
  ...stage13.input.actions,
  ...continuation.actions,
];
const actionByIdentity = new Map<string, CorporateAction>();
for (const action of actions) actionByIdentity.set(`${action.symbol}|${action.exDate}|${action.cashDividendPerShare}|${action.stockDividendPerShare}|${action.reserveToStockPerShare}`, action);
const input: SimulationInput = { calendar, closes, b1Close: new Map(benchmarkRows.map((row) => [row.tradeDate, row.close])), targets, actions: [...actionByIdentity.values()].filter((row) => row.exDate >= calendar[0]! && row.exDate <= calendar.at(-1)!), verifiedTradeState };

const full = simulateOverlay(input, 'T3', { costBps: 5, delayDays: 0, dividendHaircut: 0, dividendDelayDays: 0 });
const fullReturns = full.records.map((row) => row.dailyReturn); const meanReturn = fullReturns.reduce((sum, value) => sum + value, 0) / fullReturns.length;
const sampleVariance = fullReturns.length > 1 ? fullReturns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / (fullReturns.length - 1) : 0;
const annualizedVolatility = Math.sqrt(sampleVariance) * Math.sqrt(252); let peak = 30_000_000; let maxDrawdown = 0;
for (const row of full.records) { peak = Math.max(peak, row.value); maxDrawdown = Math.min(maxDrawdown, row.value / peak - 1); }
const endingValue = full.records.at(-1)?.value ?? 30_000_000; const totalReturn = endingValue / 30_000_000 - 1; const annualizedReturn = (endingValue / 30_000_000) ** (252 / full.records.length) - 1;
const compound = (returns: number[]): number => returns.reduce((wealth, value) => wealth * (1 + value), 1) - 1;
const annualResults = [...new Set(full.records.map((row) => row.date.slice(0, 4)))].map((year) => ({ year, return: compound(full.records.filter((row) => row.date.startsWith(year)).map((row) => row.dailyReturn)) }));
let riskPeak = Number.NEGATIVE_INFINITY; let recoveryTradingDays = 0;
const riskSeries = full.records.map((row, index) => { if (row.value >= riskPeak) { riskPeak = row.value; recoveryTradingDays = 0; } else recoveryTradingDays += 1; const window = full.records.slice(Math.max(0, index - 251), index + 1); return { date: row.date, drawdown: row.value / riskPeak - 1, recoveryTradingDays, rollingAnnualizedReturn: window.length === 252 ? (1 + compound(window.map((item) => item.dailyReturn))) ** (252 / window.length) - 1 : null }; });
const buildBlocks = (blockSize: 61 | 122): Array<{ from: string; to: string; tradingDays: number; return: number }> => { const rows = []; for (let index = 0; index < full.records.length; index += blockSize) { const block = full.records.slice(index, index + blockSize); if (block.length) rows.push({ from: block[0]!.date, to: block.at(-1)!.date, tradingDays: block.length, return: compound(block.map((row) => row.dailyReturn)) }); } return rows; };
const contributionTotals = new Map<string, { price: number; dividend: number; stock: number }>(); const actionMap = new Map(input.actions.map((row) => [`${row.symbol}|${row.exDate}`, row]));
for (let index = 1; index < full.records.length; index += 1) { const prior = full.records[index - 1]!; const current = full.records[index]!; for (const holding of prior.holdings) { const priorClose = input.closes.get(holding.symbol)?.get(prior.date); const currentClose = input.closes.get(holding.symbol)?.get(current.date); if (!priorClose || !currentClose) continue; const units = holding.value / priorClose; const action = actionMap.get(`${holding.symbol}|${current.date}`); const value = contributionTotals.get(holding.symbol) ?? { price: 0, dividend: 0, stock: 0 }; value.price += units * (currentClose - priorClose); if (action) { value.dividend += units * action.cashDividendPerShare; value.stock += units * (action.stockDividendPerShare + action.reserveToStockPerShare) * currentClose; } contributionTotals.set(holding.symbol, value); } }
const grossContributions = [...contributionTotals].map(([symbol, value]) => ({ symbol, grossContribution: value.price + value.dividend + value.stock, priceContribution: value.price, dividendContribution: value.dividend, stockActionContribution: value.stock })).sort((a, b) => Math.abs(b.grossContribution) - Math.abs(a.grossContribution));
const returnBlocks = { 61: buildBlocks(61), 122: buildBlocks(122) };
const startDates = calendar.filter((_, index) => index % 122 === 0 && index <= calendar.length - 252);
const starts = startDates.map((startDate) => {
  const simulation = simulateOverlay(input, 'T3', { costBps: 5, delayDays: 0, dividendHaircut: 0, dividendDelayDays: 0, startDate, acquireLatestTargetAtStart: true });
  const startingValue = 30_000_000; const last = simulation.records.at(-1)?.value ?? startingValue; const years = simulation.records.length / 252;
  return { startDate, endDate: simulation.records.at(-1)?.date ?? startDate, tradingDays: simulation.records.length, startingValue, totalReturn: last / startingValue - 1, annualizedReturn: years > 0 ? (last / startingValue) ** (1 / years) - 1 : null, maxConservationResidual: Math.abs(simulation.conservationResidual), endingValue: last };
});
const holdingPeriodStarts = ([126, 252, 504] as const).flatMap((holdingDays) => calendar
  .filter((_, index) => index % 122 === 0 && index + holdingDays <= calendar.length)
  .map((startDate) => {
    const startIndex = calendar.indexOf(startDate); const endDate = calendar[startIndex + holdingDays - 1]!;
    const simulation = simulateOverlay(input, 'T3', { costBps: 5, delayDays: 0, dividendHaircut: 0, dividendDelayDays: 0, startDate, endDate, acquireLatestTargetAtStart: true });
    const returns = simulation.records.map((row) => row.dailyReturn); const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1) : 0; const volatility = Math.sqrt(variance) * Math.sqrt(252);
    let localPeak = 30_000_000; let localDrawdown = 0; for (const row of simulation.records) { localPeak = Math.max(localPeak, row.value); localDrawdown = Math.min(localDrawdown, row.value / localPeak - 1); }
    const last = simulation.records.at(-1)?.value ?? 30_000_000; const total = last / 30_000_000 - 1;
    return { startDate, endDate, holdingDays, totalReturn: total, annualizedReturn: (1 + total) ** (252 / holdingDays) - 1, annualizedVolatility: volatility, sharpeZeroRate: volatility > 0 ? mean * 252 / volatility : null, maxDrawdown: localDrawdown, endingValue: last, conservationResidual: simulation.conservationResidual };
  }));
const replaySymbols = [...new Set(targets.flatMap((target) => target.allocations.map((row) => row.symbol)))].sort();
const inputSurface = {
  calendar,
  closes: Object.fromEntries(replaySymbols.map((symbol) => [symbol, Object.fromEntries([...(closes.get(symbol) ?? [])].filter(([date]) => date >= calendar[0]! && date <= calendar.at(-1)!))])),
  b1Close: Object.fromEntries(calendar.flatMap((date) => input.b1Close.has(date) ? [[date, input.b1Close.get(date)!] as const] : [])),
  actions: input.actions,
  verifiedTradeState: Object.fromEntries([...verifiedTradeState].filter(([identity]) => { const [symbol, date] = identity.split('|'); return replaySymbols.includes(symbol!) && date! >= calendar[0]! && date! <= calendar.at(-1)!; })),
};
const output = {
  schemaVersion: 'dlv3.u2-long25-multistart.v2',
  status: 'DESCRIPTIVE_REPLAY_THROUGH_2026_10_28',
  window: { requestedFrom: '2006-01-01', replayFrom: calendar[0], replayThrough: calendar.at(-1), excludedPrefix: { from: '2006-01-01', through: '2006-10-31', reason: 'historical_membership_contains_pre_listing_symbol_600018', promotionEligible: false, affectedDecisionDates: [...taintedDecisionDates].sort() }, exposedDiagnosticWindow: '2025-10-01..2026-09-30', sealedCurrentWindow: '2026-10-01..2026-10-28', currentWindowPending: '2026-10-29..2026-10-30' },
  frozenStrategy: { arm: 'U2', overlay: 'T3', costBps: 5, parameterSearches: 0, futureFactsUsed: 0 },
  identities: { earlyReplaySha256: sha(readFileSync(earlyPath)), midReplaySha256: sha(readFileSync(midPath)), midSourceExactSetSha256: mid.sourceSurface.exactSetSha256, stage14ResultSha256: sha(readFileSync(stage14Result)), stage7ManifestSha256: sha(readFileSync(stage7Manifest)), continuationSha256: sha(readFileSync(continuationPath)) },
  denominators: { tradingDays: calendar.length, targets: targets.length, earlyTargets: earlyU2.length, midTargets: midU2.length, acceptedStage14Targets: acceptedU2.length, continuationTargets: continuationTargets.length, startCases: starts.length, earlyBreakerCoverage: earlyBreaker.coverage, earlyBreakerTriggered: earlyBreaker.triggeredCount, earlyBreakerMissingFailClosed: earlyBreaker.missingFailClosedCount },
  targetSurface: targets,
  targetLineage: [
    ...earlyU2.map((target, index) => ({ effectiveDate: target.date, decisionAt: earlyU2AtDecision[index]!.date, source: 'long25_pit_replay' })),
    ...midU2.map((target, index) => ({ effectiveDate: target.date, decisionAt: mid.targetSurfaceAtDecision[index]!.date, source: 'stage7a_stage11_monthly_pit_replay' })),
    ...acceptedU2.map((target) => ({ effectiveDate: target.date, decisionAt: stage14.breaker.evidence.find((row) => row.targetDate === target.date)?.decisionDate ?? null, source: 'accepted_stage14_u2' })),
    ...continuation.targetDecisionLineage,
  ].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)),
  inputSurface,
  full: { records: full.records, transactionCost: full.transactionCost, dividendCash: full.dividendCash, stockActionValue: full.stockActionValue, pricePnl: full.pricePnl, conservationResidual: full.conservationResidual, endingValue, summary: { totalReturn, annualizedReturn, annualizedVolatility, sharpeZeroRate: annualizedVolatility > 0 ? meanReturn * 252 / annualizedVolatility : null, maxDrawdown, averageEquityExposure: full.records.reduce((sum, row) => sum + row.equityExposure, 0) / full.records.length }, annualResults, riskSeries, returnBlocks, grossContributions },
  starts,
  holdingPeriodStarts,
  contentHashes: {
    targetSurface: sha(JSON.stringify(targets)),
    targetLineage: sha(JSON.stringify([
      ...earlyU2.map((target, index) => ({ effectiveDate: target.date, decisionAt: earlyU2AtDecision[index]!.date, source: 'long25_pit_replay' })),
      ...midU2.map((target, index) => ({ effectiveDate: target.date, decisionAt: mid.targetSurfaceAtDecision[index]!.date, source: 'stage7a_stage11_monthly_pit_replay' })),
      ...acceptedU2.map((target) => ({ effectiveDate: target.date, decisionAt: stage14.breaker.evidence.find((row) => row.targetDate === target.date)?.decisionDate ?? null, source: 'accepted_stage14_u2' })),
      ...continuation.targetDecisionLineage,
    ].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)))),
    dailyLedger: sha(JSON.stringify(full.records)),
    summary: sha(JSON.stringify({ totalReturn, annualizedReturn, annualizedVolatility, sharpeZeroRate: annualizedVolatility > 0 ? meanReturn * 252 / annualizedVolatility : null, maxDrawdown, averageEquityExposure: full.records.reduce((sum, row) => sum + row.equityExposure, 0) / full.records.length })),
    starts: sha(JSON.stringify(starts)),
    holdingPeriodStarts: sha(JSON.stringify(holdingPeriodStarts)),
    annualResults: sha(JSON.stringify(annualResults)),
    riskSeries: sha(JSON.stringify(riskSeries)),
    returnBlocks: sha(JSON.stringify(returnBlocks)),
    grossContributions: sha(JSON.stringify(grossContributions)),
    inputSurface: sha(JSON.stringify(inputSurface)),
  },
  counters: { holdoutPromotionUses: 0, productionDatabaseOpens: 0, networkRequests: 0 },
};
const outputPath = resolve(long25, 'replay-work/u2-multistart-2006-2026.json'); mkdirSync(dirname(outputPath), { recursive: true }); const bytes = `${JSON.stringify(output)}\n`; writeFileSync(outputPath, bytes);
process.stdout.write(`${JSON.stringify({ output: outputPath, sha256: sha(bytes), tradingDays: calendar.length, targets: targets.length, startCases: starts.length, endingValue: output.full.endingValue, conservationResidual: full.conservationResidual, earlyBreaker: earlyBreaker.coverage })}\n`);
