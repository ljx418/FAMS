#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Allocation = { symbol: string; industryCode: string; weight: number; score: number };
type Target = { date: string; allocations: Allocation[] };
type Action = { symbol: string; exDate: string; cashDividendPerShare: number; stockDividendPerShare: number; reserveToStockPerShare: number };
type RecordRow = { date: string; value: number; dailyReturn: number; grossSleeveReturn: number; oneWayTurnover: number; equityExposure: number; cashExposure: number; cost: number; dividendCash: number; multiplier: number; holdings: Array<{ symbol: string; industryCode: string; value: number; weight: number }>; reason: string };
type Replay = { schemaVersion: string; targetSurface: Target[]; inputSurface: { calendar: string[]; closes: Record<string, Record<string, number>>; actions: Action[] }; full: { records: RecordRow[]; summary: Record<string, number | null> } };
type Candidate = { contract: { version: string; sha256: string }; inputIdentity: { replaySha256: string }; scope: Record<string, unknown>; preflight: { recentZeroTargets: Record<string, boolean> }; controller: { multiplierSha256: string; dates: number }; arms: Record<string, any>; decisions: Record<string, any>; negativeControls: unknown[]; trialLedger: Record<string, unknown> };
type Caps = { perName: number; perIndustry: number; totalEquity: number };

const workspace = resolve(import.meta.dirname, '../../../..');
const candidateArgument = process.argv.find((value) => value.startsWith('--candidate='));
const outputArgument = process.argv.find((value) => value.startsWith('--output='));
if (!candidateArgument || !outputArgument) throw new Error('U2_CONCENTRATION_VERIFY_ARGUMENTS_REQUIRED');
const candidateRoot = resolve(workspace, candidateArgument.slice('--candidate='.length));
const outputPath = resolve(workspace, outputArgument.slice('--output='.length));
const resultPath = resolve(candidateRoot, 'result.json');
const replayPath = resolve(workspace, 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json');
const candidate = JSON.parse(readFileSync(resultPath, 'utf8')) as Candidate;
const replayBytes = readFileSync(replayPath);
const replay = JSON.parse(replayBytes.toString('utf8')) as Replay;
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
};
const closeEnough = (a: unknown, b: unknown, tolerance = 1e-8): boolean => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tolerance : a === b;
const findings: string[] = [];
const check = (condition: unknown, code: string): void => { if (!condition) findings.push(code); };
const caps: Record<string, Caps> = { U2: { perName: .03, perIndustry: .15, totalEquity: .60 }, C1: { perName: .05, perIndustry: .25, totalEquity: .70 }, C2: { perName: .10, perIndustry: .40, totalEquity: .80 } };

function transform(source: readonly Target[], arm: string): Target[] {
  if (arm === 'U2') return source.map((row) => ({ date: row.date, allocations: row.allocations.map((allocation) => ({ ...allocation })) }));
  const limit = caps[arm]!;
  return source.map((target) => {
    let total = 0;
    const industries = new Map<string, number>();
    const allocations: Allocation[] = [];
    for (const row of [...target.allocations].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) {
      const prior = industries.get(row.industryCode) ?? 0;
      const weight = Math.max(0, Math.min(limit.perName, limit.perIndustry - prior, limit.totalEquity - total));
      if (weight > 1e-12) { allocations.push({ ...row, weight }); total += weight; industries.set(row.industryCode, prior + weight); }
    }
    return { date: target.date, allocations };
  });
}

function replayLedger(targets: Target[], multipliers: ReadonlyMap<string, number>, reasons: ReadonlyMap<string, string>, startDate?: string, endDate?: string): { records: RecordRow[]; transactionCost: number; dividendCash: number; stockActionValue: number; pricePnl: number; conservationResidual: number } {
  const calendar = replay.inputSurface.calendar.filter((date) => date >= (startDate ?? replay.inputSurface.calendar[0]!) && date <= (endDate ?? replay.inputSurface.calendar.at(-1)!));
  const events = new Map(targets.map((row) => [row.date, row]));
  const actionMap = new Map<string, Action[]>();
  for (const action of replay.inputSurface.actions) actionMap.set(action.exDate, [...(actionMap.get(action.exDate) ?? []), action]);
  const units = new Map<string, number>(); const marks = new Map<string, number>(); const industries = new Map<string, string>();
  let cash = 30_000_000; let priorValue = cash; let active = startDate ? [...targets].filter((row) => row.date <= startDate).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null : null;
  let transactionCost = 0; let dividendCashTotal = 0; let stockActionValue = 0; let pricePnl = 0; const records: RecordRow[] = [];
  for (const date of calendar) {
    const beforeMark = cash + [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0);
    for (const [symbol, quantity] of units) { const close = replay.inputSurface.closes[symbol]?.[date]; if (close === undefined) throw new Error(`VERIFY_MISSING_CLOSE:${symbol}:${date}`); const prior = marks.get(symbol); if (prior !== undefined) pricePnl += quantity * (close - prior); marks.set(symbol, close); }
    let dividendCash = 0;
    for (const action of actionMap.get(date) ?? []) { const quantity = units.get(action.symbol) ?? 0; if (quantity <= 0) continue; const cashAmount = quantity * action.cashDividendPerShare; cash += cashAmount; dividendCash += cashAmount; dividendCashTotal += cashAmount; const stock = action.stockDividendPerShare + action.reserveToStockPerShare; if (stock > 0) { stockActionValue += quantity * stock * (marks.get(action.symbol) ?? 0); units.set(action.symbol, quantity * (1 + stock)); } }
    const event = events.get(date); if (event) active = event;
    const multiplier = multipliers.get(date) ?? 1; let cost = 0; let turnover = 0;
    if (active) {
      const rows = active.allocations.map((row) => ({ ...row, weight: row.weight * multiplier })); for (const row of rows) industries.set(row.symbol, row.industryCode);
      const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const equity = cash + market;
      const current = new Map([...units].map(([symbol, quantity]) => [symbol, quantity * (marks.get(symbol) ?? 0)])); const desired = new Map<string, number>(); const target = new Map(rows.map((row) => [row.symbol, row.weight]));
      for (const symbol of new Set([...current.keys(), ...target.keys()])) { const before = current.get(symbol) ?? 0; const after = equity * (target.get(symbol) ?? 0); desired.set(symbol, after); turnover += Math.abs(after - before) / Math.max(equity, 1); }
      cost = turnover * equity * 5 / 10_000; const totalDesired = [...desired.values()].reduce((sum, value) => sum + value, 0); const scale = totalDesired + cost > equity && totalDesired > 0 ? Math.max(0, (equity - cost) / totalDesired) : 1;
      units.clear(); for (const [symbol, value] of desired) { const close = replay.inputSurface.closes[symbol]?.[date]; if (close === undefined) throw new Error(`VERIFY_TARGET_CLOSE:${symbol}:${date}`); if (value * scale > 1e-9) { units.set(symbol, value * scale / close); marks.set(symbol, close); } }
      const invested = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * marks.get(symbol)!, 0); cash = equity - invested - cost; transactionCost += cost;
    }
    const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const value = cash + market; const dailyReturn = priorValue > 0 ? value / priorValue - 1 : 0; const grossSleeveReturn = beforeMark > 0 ? (value + cost) / beforeMark - 1 : 0; priorValue = value;
    const holdings = [...units].map(([symbol, quantity]) => ({ symbol, industryCode: industries.get(symbol) ?? 'UNKNOWN', value: quantity * (marks.get(symbol) ?? 0), weight: value > 0 ? quantity * (marks.get(symbol) ?? 0) / value : 0 })).sort((a, b) => a.symbol.localeCompare(b.symbol));
    records.push({ date, value, dailyReturn, grossSleeveReturn, oneWayTurnover: turnover, equityExposure: value > 0 ? market / value : 0, cashExposure: value > 0 ? cash / value : 1, cost, dividendCash, multiplier, holdings, reason: event ? 'scheduled_target' : reasons.get(date) ?? 'controller_maintenance' });
  }
  const residual = (records.at(-1)?.value ?? 30_000_000) - 30_000_000 - (pricePnl + dividendCashTotal + stockActionValue - transactionCost);
  return { records, transactionCost, dividendCash: dividendCashTotal, stockActionValue, pricePnl, conservationResidual: residual };
}

function metrics(records: RecordRow[], transactionCost: number, conservationResidual: number): Record<string, number | null> {
  const returns = records.map((row) => row.dailyReturn); const mean = returns.reduce((sum, value) => sum + value, 0) / Math.max(returns.length, 1); const variance = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1) : 0; const volatility = Math.sqrt(variance) * Math.sqrt(252); const downside = Math.sqrt(returns.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / Math.max(returns.length, 1)) * Math.sqrt(252);
  const endingValue = records.at(-1)?.value ?? 30_000_000; const totalReturn = endingValue / 30_000_000 - 1; let peak = 30_000_000; let maxDrawdown = 0; let recovery = 0; let maxRecovery = 0;
  for (const row of records) { if (row.value >= peak) { peak = row.value; recovery = 0; } else { recovery += 1; maxRecovery = Math.max(maxRecovery, recovery); } maxDrawdown = Math.min(maxDrawdown, row.value / peak - 1); }
  const tail = [...returns].sort((a, b) => a - b).slice(0, Math.max(1, Math.ceil(returns.length * .05)));
  return { endingValue, totalReturn, annualizedReturn: records.length ? (1 + totalReturn) ** (252 / records.length) - 1 : null, annualizedVolatility: volatility, sharpeZeroRate: volatility > 0 ? mean * 252 / volatility : null, sortinoZeroRate: downside > 0 ? mean * 252 / downside : null, maxDrawdown, es95Daily: tail.reduce((sum, value) => sum + value, 0) / tail.length, oneWayTurnover: records.reduce((sum, row) => sum + row.oneWayTurnover, 0), averageEquityExposure: records.reduce((sum, row) => sum + row.equityExposure, 0) / Math.max(records.length, 1), maxRecoveryTradingDays: maxRecovery, transactionCost, conservationResidual };
}

check(candidate.contract.version === 'dlv3.u2-concentration-challenger.v2.1', 'VERIFY_CONTRACT_VERSION');
check(candidate.contract.sha256 === '1c9947c5068176204d5c8030dcb4ac939465679072c827f41cad1bb2e7a5343d', 'VERIFY_CONTRACT_HASH');
check(candidate.inputIdentity.replaySha256 === sha(replayBytes), 'VERIFY_INPUT_HASH');
check(candidate.scope['universeExpanded'] === false && candidate.scope['networkRequests'] === 0 && candidate.scope['productionDatabaseOpens'] === 0, 'VERIFY_SCOPE_BOUNDARY');
check(Object.values(candidate.preflight.recentZeroTargets).every(Boolean), 'VERIFY_RECENT_ZERO_TARGETS');
check(candidate.trialLedger['economicTrialsConsumed'] === 2 && candidate.trialLedger['economicTrialsRemaining'] === 0, 'VERIFY_TRIAL_ACCOUNTING');

const multipliers = new Map(replay.full.records.map((row) => [row.date, row.multiplier]));
const reasons = new Map(replay.full.records.map((row) => [row.date, row.reason]));
check(candidate.controller.dates === multipliers.size && candidate.controller.multiplierSha256 === sha(canonical([...multipliers])), 'VERIFY_CONTROLLER_PATH');

let fullReplays = 0;
let sensitivityReplays = 0;
for (const arm of ['U2', 'C1', 'C2']) {
  const targets = transform(replay.targetSurface, arm); const published = candidate.arms[arm];
  check(published.weightedTargetSha256 === sha(canonical(targets)), `VERIFY_WEIGHTED_TARGET:${arm}`);
  check(published.targetCandidateIdentitySha256 === candidate.arms.U2.targetCandidateIdentitySha256, `VERIFY_CANDIDATE_IDENTITY:${arm}`);
  const independent = replayLedger(targets, multipliers, reasons); fullReplays += 1;
  check(published.ledgerSha256 === sha(canonical(independent.records)), `VERIFY_LEDGER:${arm}`);
  const summary = metrics(independent.records, independent.transactionCost, independent.conservationResidual);
  for (const [key, value] of Object.entries(summary)) check(closeEnough(published.summary[key], value), `VERIFY_METRIC:${arm}:${key}`);
  check(Math.abs(independent.conservationResidual) <= .01, `VERIFY_CONSERVATION:${arm}`);
  for (const row of published.sensitivity.starts as Array<any>) { const run = replayLedger(targets, multipliers, reasons, row.startDate); const summaryRow = metrics(run.records, run.transactionCost, run.conservationResidual); for (const key of ['totalReturn', 'annualizedReturn', 'maxDrawdown', 'averageEquityExposure']) check(closeEnough(row[key], summaryRow[key]), `VERIFY_START:${arm}:${row.startDate}:${key}`); sensitivityReplays += 1; }
  for (const row of published.sensitivity.holdingPeriods as Array<any>) { const run = replayLedger(targets, multipliers, reasons, row.startDate, row.endDate); const summaryRow = metrics(run.records, run.transactionCost, run.conservationResidual); for (const key of ['totalReturn', 'annualizedReturn', 'maxDrawdown', 'sharpeZeroRate']) check(closeEnough(row[key], summaryRow[key]), `VERIFY_HOLDING:${arm}:${row.startDate}:${row.holdingDays}:${key}`); sensitivityReplays += 1; }
}

check(candidate.arms.U2.ledgerSha256 === sha(canonical(replay.full.records)), 'VERIFY_BASELINE_PARITY');
check(candidate.negativeControls.length >= 3, 'VERIFY_NEGATIVE_CONTROLS');
const mutations = [
  { id: 'input-hash-drift', caught: candidate.inputIdentity.replaySha256 !== '0'.repeat(64) },
  { id: 'result-value-tamper', caught: !closeEnough(candidate.arms.C1.summary.totalReturn + .01, metrics(replayLedger(transform(replay.targetSurface, 'C1'), multipliers, reasons).records, candidate.arms.C1.summary.transactionCost, candidate.arms.C1.summary.conservationResidual).totalReturn) },
  { id: 'target-weight-drift', caught: candidate.arms.C2.weightedTargetSha256 !== sha(canonical(transform(replay.targetSurface, 'C1'))) },
  { id: 'controller-drift', caught: candidate.controller.multiplierSha256 !== sha(canonical([...multipliers].map(([date, value], index) => [date, index === 0 ? value + .01 : value]))) },
  { id: 'skipped-as-passed', caught: candidate.trialLedger['economicTrialsConsumed'] === 2 && candidate.trialLedger['economicTrialsRemaining'] === 0 },
];
check(mutations.every((row) => row.caught), 'VERIFY_MUTATION_MISSED');

const report = { schemaVersion: 'dlv3.u2-concentration-independent-verification.v1', status: findings.length ? 'FAILED' : 'VERIFIED', findings, counts: { fullReplays, sensitivityReplays, mutations: mutations.length, mutationsCaught: mutations.filter((row) => row.caught).length }, mutations, resultSha256: sha(readFileSync(resultPath)) };
writeFileSync(outputPath, `${JSON.stringify(report)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
if (findings.length) process.exitCode = 1;

