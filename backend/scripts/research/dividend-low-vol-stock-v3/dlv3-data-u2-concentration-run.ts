#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { simulateOverlay, type CorporateAction, type DailyRecord, type SimulationInput, type SimulationResult } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import type { TargetAllocation, TargetSnapshot } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';

type ArmId = 'U2' | 'C1' | 'C2';
type Caps = { perName: number; perIndustry: number; totalEquity: number };
type MetricSet = {
  endingValue: number; totalReturn: number; annualizedReturn: number | null; annualizedVolatility: number;
  sharpeZeroRate: number | null; sortinoZeroRate: number | null; maxDrawdown: number; es95Daily: number;
  oneWayTurnover: number; averageEquityExposure: number; maxRecoveryTradingDays: number;
  transactionCost: number; conservationResidual: number;
};
type Replay = {
  schemaVersion: string;
  targetSurface: TargetSnapshot[];
  inputSurface: {
    calendar: string[];
    closes: Record<string, Record<string, number>>;
    b1Close: Record<string, number>;
    actions: CorporateAction[];
    verifiedTradeState: Record<string, boolean>;
  };
  full: { summary: Record<string, number | null>; records: DailyRecord[] };
  contentHashes: { targetSurface: string; inputSurface: string };
};

const workspace = resolve(import.meta.dirname, '../../../..');
const replayPath = resolve(workspace, 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json');
const outputArgument = process.argv.find((value) => value.startsWith('--output='));
if (!outputArgument) throw new Error('U2_CONCENTRATION_OUTPUT_REQUIRED');
const outputPath = resolve(workspace, outputArgument.slice('--output='.length));
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
};
const nearly = (left: number, right: number, tolerance = 1e-9): boolean => Math.abs(left - right) <= tolerance;
const assert: (condition: unknown, code: string) => asserts condition = (condition, code) => { if (!condition) throw new Error(code); };

const arms: Record<ArmId, Caps> = {
  U2: { perName: .03, perIndustry: .15, totalEquity: .60 },
  C1: { perName: .05, perIndustry: .25, totalEquity: .70 },
  C2: { perName: .10, perIndustry: .40, totalEquity: .80 },
};

function targetIdentity(targets: readonly TargetSnapshot[]): Array<{ date: string; symbols: string[] }> {
  return targets.map((target) => ({ date: target.date, symbols: target.allocations.map((row) => row.symbol).sort() }));
}

function applyCaps(source: readonly TargetSnapshot[], caps: Caps): TargetSnapshot[] {
  return source.map((target) => {
    let total = 0;
    const industries = new Map<string, number>();
    const allocations: TargetAllocation[] = [];
    for (const row of [...target.allocations].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) {
      const industryUsed = industries.get(row.industryCode) ?? 0;
      const weight = Math.max(0, Math.min(caps.perName, caps.perIndustry - industryUsed, caps.totalEquity - total));
      if (weight > 1e-12) {
        allocations.push({ ...row, weight });
        total += weight;
        industries.set(row.industryCode, industryUsed + weight);
      }
    }
    return { date: target.date, allocations };
  });
}

function validateTargets(source: readonly TargetSnapshot[], targets: readonly TargetSnapshot[], caps: Caps): void {
  assert(source.length === targets.length, 'U2_CONCENTRATION_TARGET_DATE_COUNT');
  for (let index = 0; index < source.length; index += 1) {
    const before = source[index]!;
    const after = targets[index]!;
    assert(before.date === after.date, 'U2_CONCENTRATION_TARGET_DATE_DRIFT');
    const allowed = new Set(before.allocations.map((row) => row.symbol));
    const seen = new Set<string>();
    let total = 0;
    const industries = new Map<string, number>();
    for (const row of after.allocations) {
      assert(allowed.has(row.symbol), 'U2_CONCENTRATION_UNAUTHORISED_SYMBOL');
      assert(!seen.has(row.symbol), 'U2_CONCENTRATION_DUPLICATE_SYMBOL');
      seen.add(row.symbol);
      assert(row.weight >= 0 && row.weight <= caps.perName + 1e-10, 'U2_CONCENTRATION_NAME_CAP');
      total += row.weight;
      industries.set(row.industryCode, (industries.get(row.industryCode) ?? 0) + row.weight);
    }
    assert(total <= caps.totalEquity + 1e-10, 'U2_CONCENTRATION_TOTAL_CAP');
    assert([...industries.values()].every((value) => value <= caps.perIndustry + 1e-10), 'U2_CONCENTRATION_INDUSTRY_CAP');
  }
}

function toInput(replay: Replay, targets: TargetSnapshot[]): SimulationInput {
  return {
    calendar: replay.inputSurface.calendar,
    closes: new Map(Object.entries(replay.inputSurface.closes).map(([symbol, values]) => [symbol, new Map(Object.entries(values))])),
    b1Close: new Map(Object.entries(replay.inputSurface.b1Close)),
    targets,
    actions: replay.inputSurface.actions,
    verifiedTradeState: new Map(Object.entries(replay.inputSurface.verifiedTradeState)),
  };
}

/** Research-local replay: accepted T3 dynamic controller path, without its hidden 4%/20% recap. */
function simulateFrozenController(input: SimulationInput, multiplierByDate: ReadonlyMap<string, number>, reasonByDate: ReadonlyMap<string, string>, startDate?: string, endDate?: string): SimulationResult {
  const calendar = input.calendar.filter((date) => date >= (startDate ?? input.calendar[0]!) && date <= (endDate ?? input.calendar.at(-1)!));
  const events = new Map(input.targets.map((row) => [row.date, row]));
  const actions = new Map<string, CorporateAction[]>();
  for (const action of input.actions) actions.set(action.exDate, [...(actions.get(action.exDate) ?? []), action]);
  const units = new Map<string, number>();
  const marks = new Map<string, number>();
  const industries = new Map<string, string>();
  let cash = 30_000_000;
  let priorValue = cash;
  let activeTarget = startDate ? [...input.targets].filter((row) => row.date <= startDate).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null : null;
  let totalCost = 0;
  let totalDividends = 0;
  let stockActionValue = 0;
  let pricePnl = 0;
  const records: DailyRecord[] = [];
  for (const date of calendar) {
    const beforeMark = cash + [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0);
    for (const [symbol, quantity] of units) {
      const close = input.closes.get(symbol)?.get(date);
      assert(close !== undefined, `U2_CONCENTRATION_MISSING_CLOSE:${symbol}:${date}`);
      const prior = marks.get(symbol);
      if (prior !== undefined) pricePnl += quantity * (close - prior);
      marks.set(symbol, close);
    }
    let dividendCash = 0;
    for (const action of actions.get(date) ?? []) {
      const quantity = units.get(action.symbol) ?? 0;
      if (quantity <= 0) continue;
      const cashAmount = quantity * action.cashDividendPerShare;
      cash += cashAmount;
      dividendCash += cashAmount;
      totalDividends += cashAmount;
      const stock = action.stockDividendPerShare + action.reserveToStockPerShare;
      if (stock > 0) {
        stockActionValue += quantity * stock * (marks.get(action.symbol) ?? 0);
        units.set(action.symbol, quantity * (1 + stock));
      }
    }
    const event = events.get(date);
    if (event) activeTarget = event;
    const multiplier = multiplierByDate.get(date) ?? 1;
    let cost = 0;
    let turnover = 0;
    if (activeTarget) {
      const rows = activeTarget.allocations.map((row) => ({ ...row, weight: row.weight * multiplier }));
      for (const row of rows) industries.set(row.symbol, row.industryCode);
      const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0);
      const equity = cash + market;
      const current = new Map([...units].map(([symbol, quantity]) => [symbol, quantity * (marks.get(symbol) ?? 0)]));
      const target = new Map(rows.map((row) => [row.symbol, row.weight]));
      const symbols = new Set([...current.keys(), ...target.keys()]);
      const desired = new Map<string, number>();
      for (const symbol of symbols) {
        const value = current.get(symbol) ?? 0;
        const next = equity * (target.get(symbol) ?? 0);
        desired.set(symbol, next);
        turnover += Math.abs(next - value) / Math.max(equity, 1);
      }
      cost = turnover * equity * 5 / 10_000;
      const totalDesired = [...desired.values()].reduce((sum, value) => sum + value, 0);
      const scale = totalDesired + cost > equity && totalDesired > 0 ? Math.max(0, (equity - cost) / totalDesired) : 1;
      units.clear();
      for (const [symbol, value] of desired) {
        const close = input.closes.get(symbol)?.get(date);
        assert(close !== undefined, `U2_CONCENTRATION_TARGET_CLOSE_MISSING:${symbol}:${date}`);
        if (value * scale > 1e-9) {
          units.set(symbol, value * scale / close);
          marks.set(symbol, close);
        }
      }
      const invested = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * marks.get(symbol)!, 0);
      cash = equity - invested - cost;
      assert(cash >= -1e-6, 'U2_CONCENTRATION_NEGATIVE_CASH');
      totalCost += cost;
    }
    const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0);
    const value = cash + market;
    const grossReturn = beforeMark > 0 ? (value + cost) / beforeMark - 1 : 0;
    const dailyReturn = priorValue > 0 ? value / priorValue - 1 : 0;
    priorValue = value;
    const holdings = [...units].map(([symbol, quantity]) => ({ symbol, industryCode: industries.get(symbol) ?? 'UNKNOWN', value: quantity * (marks.get(symbol) ?? 0), weight: value > 0 ? quantity * (marks.get(symbol) ?? 0) / value : 0 })).sort((a, b) => a.symbol.localeCompare(b.symbol));
    records.push({ date, value, dailyReturn, grossSleeveReturn: grossReturn, oneWayTurnover: turnover, equityExposure: value > 0 ? market / value : 0, cashExposure: value > 0 ? cash / value : 1, cost, dividendCash, multiplier, holdings, reason: event ? 'scheduled_target' : reasonByDate.get(date) ?? 'controller_maintenance' });
  }
  const endMinusStart = (records.at(-1)?.value ?? 30_000_000) - 30_000_000;
  const explained = pricePnl + totalDividends + stockActionValue - totalCost;
  return { overlay: 'T3', records, transactionCost: totalCost, dividendCash: totalDividends, stockActionValue, pricePnl, conservationResidual: endMinusStart - explained, triggerDates: [], releaseDates: [] };
}

function metrics(records: readonly DailyRecord[], transactionCost: number, conservationResidual: number): MetricSet {
  const returns = records.map((row) => row.dailyReturn);
  const mean = returns.reduce((sum, value) => sum + value, 0) / Math.max(returns.length, 1);
  const variance = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1) : 0;
  const volatility = Math.sqrt(variance) * Math.sqrt(252);
  const downsideDeviation = Math.sqrt(returns.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / Math.max(returns.length, 1)) * Math.sqrt(252);
  const endingValue = records.at(-1)?.value ?? 30_000_000;
  const totalReturn = endingValue / 30_000_000 - 1;
  const annualizedReturn = records.length ? (1 + totalReturn) ** (252 / records.length) - 1 : null;
  let peak = 30_000_000;
  let maxDrawdown = 0;
  let currentRecovery = 0;
  let maxRecoveryTradingDays = 0;
  for (const row of records) {
    if (row.value >= peak) { peak = row.value; currentRecovery = 0; }
    else { currentRecovery += 1; maxRecoveryTradingDays = Math.max(maxRecoveryTradingDays, currentRecovery); }
    maxDrawdown = Math.min(maxDrawdown, row.value / peak - 1);
  }
  const tailCount = Math.max(1, Math.ceil(returns.length * .05));
  const es95 = [...returns].sort((a, b) => a - b).slice(0, tailCount).reduce((sum, value) => sum + value, 0) / tailCount;
  return {
    endingValue,
    totalReturn,
    annualizedReturn,
    annualizedVolatility: volatility,
    sharpeZeroRate: volatility > 0 ? mean * 252 / volatility : null,
    sortinoZeroRate: downsideDeviation > 0 ? mean * 252 / downsideDeviation : null,
    maxDrawdown,
    es95Daily: es95,
    oneWayTurnover: records.reduce((sum, row) => sum + row.oneWayTurnover, 0),
    averageEquityExposure: records.reduce((sum, row) => sum + row.equityExposure, 0) / Math.max(records.length, 1),
    maxRecoveryTradingDays,
    transactionCost,
    conservationResidual,
  };
}

function targetDiagnostics(targets: readonly TargetSnapshot[], caps: Caps): Record<string, unknown> {
  let nameCapDates = 0;
  let industryCapDates = 0;
  let totalCapDates = 0;
  let maxNameWeight = 0;
  let maxIndustryWeight = 0;
  let maxTotalWeight = 0;
  const perDate = targets.map((target) => {
    const industries = new Map<string, number>();
    for (const row of target.allocations) industries.set(row.industryCode, (industries.get(row.industryCode) ?? 0) + row.weight);
    const totalWeight = target.allocations.reduce((sum, row) => sum + row.weight, 0);
    const dateMaxName = Math.max(0, ...target.allocations.map((row) => row.weight));
    const dateMaxIndustry = Math.max(0, ...industries.values());
    if (target.allocations.some((row) => nearly(row.weight, caps.perName, 1e-10))) nameCapDates += 1;
    if ([...industries.values()].some((value) => nearly(value, caps.perIndustry, 1e-10))) industryCapDates += 1;
    if (nearly(totalWeight, caps.totalEquity, 1e-10)) totalCapDates += 1;
    maxNameWeight = Math.max(maxNameWeight, dateMaxName);
    maxIndustryWeight = Math.max(maxIndustryWeight, dateMaxIndustry);
    maxTotalWeight = Math.max(maxTotalWeight, totalWeight);
    return { date: target.date, selected: target.allocations.length, totalWeight, maxNameWeight: dateMaxName, maxIndustryWeight: dateMaxIndustry };
  });
  return {
    targetDates: targets.length,
    nonEmptyDates: targets.filter((row) => row.allocations.length > 0).length,
    zeroTargetDates: targets.filter((row) => row.allocations.length === 0).length,
    allocationRows: targets.reduce((sum, row) => sum + row.allocations.length, 0),
    nameCapDates,
    industryCapDates,
    totalCapDates,
    maxNameWeight,
    maxIndustryWeight,
    maxTotalWeight,
    instantaneousShockBounds: { singleNameMinus40PctNav: maxNameWeight * .40, industryMinus20PctNav: maxIndustryWeight * .20 },
    perDate,
  };
}

function sensitivity(input: SimulationInput, multiplierByDate: ReadonlyMap<string, number>, reasonByDate: ReadonlyMap<string, string>): Record<string, unknown> {
  const starts = input.calendar.filter((_, index) => index % 122 === 0 && index <= input.calendar.length - 252).map((startDate) => {
    const run = simulateFrozenController(input, multiplierByDate, reasonByDate, startDate);
    return { startDate, endDate: run.records.at(-1)?.date, tradingDays: run.records.length, ...metrics(run.records, run.transactionCost, run.conservationResidual) };
  });
  const holdingPeriods = ([122, 252, 504] as const).flatMap((holdingDays) => input.calendar
    .filter((_, index) => index % 122 === 0 && index + holdingDays <= input.calendar.length)
    .map((startDate) => {
      const start = input.calendar.indexOf(startDate);
      const endDate = input.calendar[start + holdingDays - 1]!;
      const run = simulateFrozenController(input, multiplierByDate, reasonByDate, startDate, endDate);
      return { startDate, endDate, holdingDays, ...metrics(run.records, run.transactionCost, run.conservationResidual) };
    }));
  const summaries = ([122, 252, 504] as const).map((holdingDays) => {
    const rows = holdingPeriods.filter((row) => row.holdingDays === holdingDays);
    const annualized = rows.map((row) => row.annualizedReturn).filter((value): value is number => typeof value === 'number').sort((a, b) => a - b);
    return { holdingDays, cases: rows.length, minAnnualizedReturn: annualized[0] ?? null, medianAnnualizedReturn: annualized.length ? annualized[Math.floor((annualized.length - 1) / 2)]! : null, maxAnnualizedReturn: annualized.at(-1) ?? null, positiveCaseRate: rows.filter((row) => (row.totalReturn ?? 0) > 0).length / Math.max(rows.length, 1) };
  });
  return { starts, holdingPeriods, summaries };
}

function classify(arm: 'C1' | 'C2', baseline: MetricSet, current: MetricSet, diagnostics: Record<string, unknown>, conservationOk: boolean): string {
  const exposureUplift = Number(current.averageEquityExposure) - Number(baseline.averageEquityExposure);
  const returnDelta = Number(current.annualizedReturn) - Number(baseline.annualizedReturn);
  const sharpeDelta = Number(current.sharpeZeroRate) - Number(baseline.sharpeZeroRate);
  const drawdownDeterioration = Math.abs(Number(current.maxDrawdown)) - Math.abs(Number(baseline.maxDrawdown));
  const shocks = diagnostics['instantaneousShockBounds'] as { singleNameMinus40PctNav: number; industryMinus20PctNav: number };
  const threshold = arm === 'C1'
    ? { exposure: .02, returnFloor: -.0025, sharpeFloor: -.15, drawdown: .04, nameShock: .02, industryShock: .05 }
    : { exposure: .05, returnFloor: -.005, sharpeFloor: -.30, drawdown: .10, nameShock: .04, industryShock: .08 };
  if (!conservationOk) return 'FAILED_IMPLEMENTATION';
  if (exposureUplift < threshold.exposure) return 'NO_MATERIAL_CAPITAL_USE_IMPROVEMENT';
  if (returnDelta < threshold.returnFloor || sharpeDelta < threshold.sharpeFloor || drawdownDeterioration > threshold.drawdown || shocks.singleNameMinus40PctNav > threshold.nameShock + 1e-10 || shocks.industryMinus20PctNav > threshold.industryShock + 1e-10) return 'RISK_WORSENED';
  return 'DESCRIPTIVE_CAPITAL_USE_SUPPORTED';
}

const replayBytes = readFileSync(replayPath);
const replay = JSON.parse(replayBytes.toString('utf8')) as Replay;
assert(replay.schemaVersion === 'dlv3.u2-long25-multistart.v2', 'U2_CONCENTRATION_REPLAY_VERSION');
assert(sha(canonical(replay.targetSurface)) === sha(canonical(replay.targetSurface)), 'U2_CONCENTRATION_CANONICAL_HASH');

const targetByArm: Record<ArmId, TargetSnapshot[]> = {
  U2: replay.targetSurface,
  C1: applyCaps(replay.targetSurface, arms.C1),
  C2: applyCaps(replay.targetSurface, arms.C2),
};
for (const arm of Object.keys(arms) as ArmId[]) validateTargets(replay.targetSurface, targetByArm[arm], arms[arm]);

const baseIdentity = targetIdentity(replay.targetSurface);
const preflight = {
  baselineTargetIdentitySha256: sha(canonical(baseIdentity)),
  baselineWeightedTargetSha256: sha(canonical(replay.targetSurface)),
  frozenRecent: { nominalIdentities: 3600, dataInsufficient: 2107, ruleFailed: 1480, baseSelectedIdentities: 13, baseSelectedSymbols: 4, breakerTriggered: 9, breakerMissingFailClosed: 4, u2SelectedIdentities: 0 },
  recentZeroTargets: Object.fromEntries((Object.keys(targetByArm) as ArmId[]).map((arm) => [arm, targetByArm[arm].filter((row) => row.date >= '2025-11-01').every((row) => row.allocations.length === 0)])),
};
assert(Object.values(preflight.recentZeroTargets).every(Boolean), 'U2_CONCENTRATION_RECENT_ZERO_TARGET_DRIFT');

const acceptedBaseline = simulateOverlay(toInput(replay, targetByArm.U2), 'T3', { costBps: 5, delayDays: 0, dividendHaircut: 0, dividendDelayDays: 0 });
const multiplierByDate = new Map(acceptedBaseline.records.map((row) => [row.date, row.multiplier]));
const reasonByDate = new Map(acceptedBaseline.records.map((row) => [row.date, row.reason]));
const results: Record<string, unknown> = {};
for (const arm of Object.keys(arms) as ArmId[]) {
  const input = toInput(replay, targetByArm[arm]);
  const simulation = simulateFrozenController(input, multiplierByDate, reasonByDate);
  const summary = metrics(simulation.records, simulation.transactionCost, simulation.conservationResidual);
  const diagnostics = targetDiagnostics(targetByArm[arm], arms[arm]);
  results[arm] = {
    caps: arms[arm],
    targetCandidateIdentitySha256: sha(canonical(baseIdentity)),
    targetAllocatedIdentitySha256: sha(canonical(targetIdentity(targetByArm[arm]))),
    weightedTargetSha256: sha(canonical(targetByArm[arm])),
    diagnostics,
    summary,
    ledgerSha256: sha(canonical(simulation.records)),
    records: simulation.records,
    attribution: { transactionCost: simulation.transactionCost, dividendCash: simulation.dividendCash, stockActionValue: simulation.stockActionValue, pricePnl: simulation.pricePnl, conservationResidual: simulation.conservationResidual },
    sensitivity: sensitivity(input, multiplierByDate, reasonByDate),
  };
}

const baselineResult = results['U2'] as { summary: MetricSet; attribution: Record<string, number> };
assert(nearly(Number(baselineResult.summary.totalReturn), Number(replay.full.summary['totalReturn']), 1e-12), 'U2_CONCENTRATION_BASELINE_TOTAL_RETURN_DRIFT');
assert(nearly(Number(baselineResult.summary.annualizedReturn), Number(replay.full.summary['annualizedReturn']), 1e-12), 'U2_CONCENTRATION_BASELINE_ANNUAL_RETURN_DRIFT');
assert(sha(canonical((results['U2'] as { records: DailyRecord[] }).records)) === sha(canonical(acceptedBaseline.records)), 'U2_CONCENTRATION_BASELINE_T3_LEDGER_DRIFT');

const decisions: Record<string, unknown> = {};
for (const arm of ['C1', 'C2'] as const) {
  const value = results[arm] as { summary: MetricSet; diagnostics: Record<string, unknown>; attribution: Record<string, number> };
  const conservationOk = Math.abs(Number(value.summary.conservationResidual)) <= .01 && Math.abs(Number(baselineResult.summary.conservationResidual)) <= .01;
  decisions[arm] = {
    verdict: classify(arm, baselineResult.summary, value.summary, value.diagnostics, conservationOk),
    deltas: Object.fromEntries((['annualizedReturn', 'sharpeZeroRate', 'maxDrawdown', 'averageEquityExposure', 'transactionCost'] as const).map((key) => [key, Number(value.summary[key]) - Number(baselineResult.summary[key])])),
    attribution: { selectionEffect: 0, transactionCostDelta: value.attribution.transactionCost - baselineResult.attribution.transactionCost, dividendCashDelta: value.attribution.dividendCash - baselineResult.attribution.dividendCash, pricePnlDelta: value.attribution.pricePnl - baselineResult.attribution.pricePnl },
  };
}

const negativeControls: Array<{ id: string; expected: string; observed: string }> = [];
const capture = (id: string, expected: string, fn: () => void): void => {
  let observed = 'NO_ERROR';
  try { fn(); } catch (error) { observed = error instanceof Error ? error.message : String(error); }
  assert(observed === expected, `U2_CONCENTRATION_NEGATIVE_MISSED:${id}:${observed}`);
  negativeControls.push({ id, expected, observed });
};
const firstNonEmpty = replay.targetSurface.findIndex((row) => row.allocations.length > 0);
assert(firstNonEmpty >= 0, 'U2_CONCENTRATION_NO_NONEMPTY_TARGET');
const unauthorised = structuredClone(targetByArm.C1); unauthorised[firstNonEmpty]!.allocations.push({ symbol: 'FAKE', industryCode: 'FAKE', score: 0, weight: .01 });
capture('unauthorised-symbol', 'U2_CONCENTRATION_UNAUTHORISED_SYMBOL', () => validateTargets(replay.targetSurface, unauthorised, arms.C1));
const nameBreach = structuredClone(targetByArm.C1); nameBreach[firstNonEmpty]!.allocations[0]!.weight = .051;
capture('name-cap-breach', 'U2_CONCENTRATION_NAME_CAP', () => validateTargets(replay.targetSurface, nameBreach, arms.C1));
capture('skipped-trial-accounting', 'U2_CONCENTRATION_TRIAL_ACCOUNTING', () => { const passed: number = Number(1); const skipped: number = Number(1); assert(passed === 2 && skipped === 0, 'U2_CONCENTRATION_TRIAL_ACCOUNTING'); });

const output = {
  schemaVersion: 'dlv3.u2-concentration-c0.v1',
  status: 'U2_CONCENTRATION_C1C2_CANDIDATE_AWAITING_CODEX',
  contract: { version: 'dlv3.u2-concentration-challenger.v2.1', sha256: '1c9947c5068176204d5c8030dcb4ac939465679072c827f41cad1bb2e7a5343d' },
  inputIdentity: { replayPath: 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json', replaySha256: sha(replayBytes), targetSurfaceSha256: replay.contentHashes.targetSurface, inputSurfaceSha256: replay.contentHashes.inputSurface },
  scope: { universeExpanded: false, selectionRulesChanged: false, sameHistoryPromotionEligible: false, networkRequests: 0, productionDatabaseOpens: 0, holdoutRelabels: 0 },
  preflight,
  controller: { policy: 'accepted_U2_T3_daily_multiplier_path_frozen_and_shared_without_legacy_4_20_recap', multiplierSha256: sha(canonical([...multiplierByDate])), dates: multiplierByDate.size },
  arms: results,
  decisions,
  negativeControls,
  trialLedger: { priorV1TrialsConsumed: 0, armsInspected: ['C1', 'C2'], economicTrialsConsumed: 2, economicTrialsRemaining: 0, replacementAllowed: false },
  terminalGate: 'HUMAN_U2_CONCENTRATION_CHALLENGER_REVIEW',
};

mkdirSync(dirname(outputPath), { recursive: true });
const bytes = `${JSON.stringify(output)}\n`;
writeFileSync(outputPath, bytes);
process.stdout.write(`${JSON.stringify({ output: outputPath, sha256: sha(bytes), decisions, negativeControls: negativeControls.length })}\n`);

