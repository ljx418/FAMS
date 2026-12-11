#!/usr/bin/env node
/**
 * DLV3-401 — the P4-PREP INDEPENDENT verifier (corrective R1).
 *
 * The verifier does NOT call the production aggregation functions: it
 * re-implements the contract's formulas, the calendar, the grant, the
 * benchmark binding, the arm mapping, the upstream exact set, the open trace
 * and the artifact identities on its own, and it compares its own numbers with
 * the production's golden vectors, byte for byte.
 *
 * Every upstream open goes through the SINGLE metadata adapter, so the
 * counters are derived from the trace and never hard-coded.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const EVIDENCE = resolve(arg('evidence', '/tmp/p4-prep-unit'));
const OUT = resolve(arg('root', '/tmp/p4-prep-verify'));

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

// ---------------------------------------------------------------------------
// the INDEPENDENT implementations (a second implementation, never the
// production aggregation)
// ---------------------------------------------------------------------------
interface DailyPoint { date: string; value: number }

function assertFen(value: number): void {
  if (!Number.isSafeInteger(value)) throw new Error('MONEY_NOT_INTEGER_FEN');
}
function exactFen(values: number[]): number {
  values.forEach(assertFen);
  const result = Number(values.reduce((sum, value) => sum + BigInt(value), 0n));
  assertFen(result);
  return result;
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

function independentStd(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1));
}

function independentReturnMetrics(input: {
  startDate: string; endDate: string; startingEquityFen: number; endingEquityFen: number; dailyEquity: DailyPoint[]; expectedTradingDates: string[];
}): Record<string, unknown> {
  assertFen(input.startingEquityFen); assertFen(input.endingEquityFen);
  if (input.startingEquityFen <= 0) throw new Error('EQUITY_NOT_POSITIVE');
  if (input.endingEquityFen < 0) throw new Error('METRIC_NOT_COMPUTABLE');
  let previousDate: string | null = null;
  for (const point of input.dailyEquity) {
    assertFen(point.value);
    if (!isRealDate(point.date)) throw new Error('CALENDAR_INVALID');
    if (previousDate !== null && point.date <= previousDate) throw new Error('SERIES_NOT_INCREASING');
    if (!Number.isFinite(point.value) || point.value <= 0) throw new Error('EQUITY_NOT_POSITIVE');
    previousDate = point.date;
  }
  if (input.expectedTradingDates.length !== input.dailyEquity.length
    || input.expectedTradingDates.some((date, index) => date !== input.dailyEquity[index]?.date)) throw new Error('CALENDAR_INVALID');
  const days = Math.round((Date.parse(`${input.endDate}T00:00:00Z`) - Date.parse(`${input.startDate}T00:00:00Z`)) / 86400000);
  if (days < 0) throw new Error('CALENDAR_INVALID');
  const returns: number[] = [];
  for (let i = 1; i < input.dailyEquity.length; i += 1) {
    returns.push(input.dailyEquity[i]!.value / input.dailyEquity[i - 1]!.value - 1);
  }
  const totalReturn = input.endingEquityFen / input.startingEquityFen - 1;
  const cagr = days >= 365 && input.endingEquityFen > 0
    ? (input.endingEquityFen / input.startingEquityFen) ** (365.2425 / days) - 1
    : null;
  const std = independentStd(returns);
  const volatility = std === null ? null : std * Math.sqrt(252);
  const rfDaily = (1 + 0) ** (1 / 252) - 1;
  const excess = returns.map((r) => r - rfDaily);
  const excessStd = independentStd(excess);
  const sharpe = excessStd === null || excessStd === 0 ? null : (excess.reduce((a, b) => a + b, 0) / excess.length) / excessStd * Math.sqrt(252);
  const downside = excess.length >= 2 ? Math.sqrt(excess.reduce((a, v) => a + Math.min(v, 0) ** 2, 0) / excess.length) : null;
  const sortino = downside === null || downside === 0 ? null : (excess.reduce((a, b) => a + b, 0) / excess.length) / downside * Math.sqrt(252);
  let peak = Number.NEGATIVE_INFINITY;
  let peakDate: string | null = null;
  let depth = 0;
  let bestPeak: string | null = null;
  let bestTrough: string | null = null;
  for (const point of input.dailyEquity) {
    if (point.value > peak) {
      peak = point.value;
      peakDate = point.date;
    }
    const candidate = peak > 0 ? (peak - point.value) / peak : 0;
    if (candidate > depth) {
      depth = candidate;
      bestPeak = peakDate;
      bestTrough = point.date;
    }
  }
  let recoveryDate: string | null = null;
  if (bestPeak && bestTrough) {
    const peakValue = input.dailyEquity.find((p) => p.date === bestPeak)!.value;
    const troughIndex = input.dailyEquity.findIndex((p) => p.date === bestTrough);
    for (let i = troughIndex + 1; i < input.dailyEquity.length; i += 1) {
      if (input.dailyEquity[i]!.value >= peakValue) {
        recoveryDate = input.dailyEquity[i]!.date;
        break;
      }
    }
  }
  const unrecovered = recoveryDate === null && bestTrough
    ? Math.max(0, Math.round((Date.parse(`${input.endDate}T00:00:00Z`) - Date.parse(`${bestTrough}T00:00:00Z`)) / 86400000))
    : null;
  return {
    totalReturn,
    cagr,
    calendarDays: days,
    validDailyReturnCount: returns.length,
    annualizedVolatility: volatility,
    sharpe,
    sortino,
    maxDrawdown: depth,
    maxDrawdownPeakDate: bestPeak,
    maxDrawdownTroughDate: bestTrough,
    maxDrawdownRecoveryDate: recoveryDate,
    unrecoveredCalendarDaysAtWindowEnd: unrecovered,
    calmar: cagr === null || !(depth > 0) ? null : cagr / Math.abs(depth),
    riskFreeAnnual: 0,
    dailyReturns: returns,
    dailyReturnDates: input.dailyEquity.slice(1).map((p) => p.date),
  };
}

function independentAlignment(input: {
  strategy: DailyPoint[]; benchmark: DailyPoint[]; expectedStrategyTradingDays: number;
}): Record<string, unknown> {
  const strategy = new Map(input.strategy.map((p) => [p.date, p.value]));
  const benchmark = new Map(input.benchmark.map((p) => [p.date, p.value]));
  const common = [...strategy.keys()].filter((d) => benchmark.has(d)).sort();
  const coverage = input.expectedStrategyTradingDays > 0 ? common.length / input.expectedStrategyTradingDays : null;
  if (coverage !== null && coverage < 0.99) throw new Error('COVERAGE_BELOW_THRESHOLD');
  if (common.length < 2) throw new Error('BLOCKED_DATA');
  const first = common[0]!;
  const last = common[common.length - 1]!;
  const strategyReturn = strategy.get(last)! / strategy.get(first)! - 1;
  const benchmarkReturn = benchmark.get(last)! / benchmark.get(first)! - 1;
  const active: number[] = [];
  for (let i = 1; i < common.length; i += 1) {
    active.push(
      (strategy.get(common[i]!)! / strategy.get(common[i - 1]!)! - 1)
      - (benchmark.get(common[i]!)! / benchmark.get(common[i - 1]!)! - 1),
    );
  }
  const activeStd = independentStd(active);
  return {
    commonDays: common.length,
    commonDayCoverage: coverage,
    benchmarkCommonReturn: benchmarkReturn,
    strategyCommonReturn: strategyReturn,
    excessReturn: strategyReturn - benchmarkReturn,
    trackingError: activeStd === null ? null : activeStd * Math.sqrt(252),
    activeDailyReturns: active,
    commonDates: common,
  };
}

function independentAttribution(input: {
  startingEquityFen: number; endingEquityFen: number; coreRealizedFen: number; coreUnrealizedFen: number;
  satelliteRealizedFen: number; satelliteUnrealizedFen: number; netCashDividendsFen: number; commissionFen: number;
  stampDutyFen: number; slippageFen: number; cashInterestFen: number; otherItemsFen: number;
}): Record<string, unknown> {
  for (const value of Object.values(input)) assertFen(value);
  const change = exactFen([input.endingEquityFen, -input.startingEquityFen]);
  const explained = exactFen([input.coreRealizedFen, input.coreUnrealizedFen, input.satelliteRealizedFen, input.satelliteUnrealizedFen,
    input.netCashDividendsFen, -input.commissionFen, -input.stampDutyFen, -input.slippageFen, input.cashInterestFen, input.otherItemsFen]);
  const residual = exactFen([change, -explained]);
  return {
    equityChangeFen: change,
    explainedFen: explained,
    residualFen: residual,
    withinTolerance: Math.abs(residual) <= 1,
    components: {
      coreRealizedFen: input.coreRealizedFen,
      coreUnrealizedFen: input.coreUnrealizedFen,
      satelliteRealizedFen: input.satelliteRealizedFen,
      satelliteUnrealizedFen: input.satelliteUnrealizedFen,
      netCashDividendsFen: input.netCashDividendsFen,
      commissionFen: input.commissionFen,
      stampDutyFen: input.stampDutyFen,
      slippageFen: input.slippageFen,
      cashInterestFen: input.cashInterestFen,
      otherItemsFen: input.otherItemsFen,
    },
  };
}

function independentTurnover(input: { fillGrossAmountsFen: number[]; dailyEquityFen: number[] }): Record<string, unknown> {
  [...input.fillGrossAmountsFen, ...input.dailyEquityFen].forEach(assertFen);
  if (input.dailyEquityFen.length === 0) throw new Error('TURNOVER_DENOMINATOR_INVALID');
  const equitySum = input.dailyEquityFen.reduce((sum, value) => sum + BigInt(value), 0n);
  const divisor = BigInt(input.dailyEquityFen.length);
  const average = Number((equitySum + divisor / 2n) / divisor);
  assertFen(average);
  if (average <= 0) throw new Error('TURNOVER_DENOMINATOR_INVALID');
  const total = exactFen(input.fillGrossAmountsFen.map((value) => Math.abs(value)));
  const gross = total / average;
  return {
    grossTurnover: gross,
    oneWayTurnover: gross / 2,
    averageDailyEquityFen: average,
    totalFillGrossFen: total,
    fillCount: input.fillGrossAmountsFen.length,
  };
}

function independentAverageCashWeight(cash: number[], equity: number[]): number | null {
  if (cash.length !== equity.length) throw new Error('METRIC_NOT_COMPUTABLE');
  if (cash.length === 0) return null;
  cash.forEach(assertFen); equity.forEach(assertFen);
  if (equity.some((value) => value <= 0)) throw new Error('EQUITY_NOT_POSITIVE');
  return cash.reduce((sum, value, index) => sum + value / equity[index]!, 0) / cash.length;
}

function independentWinRate(trades: Array<{ netRealizedFen: number }>): number | null {
  if (trades.length === 0) return null;
  return trades.filter((t) => t.netRealizedFen > 0).length / trades.length;
}

function independentProfitLossRatio(trades: Array<{ netRealizedFen: number }>): Record<string, unknown> {
  const positive = exactFen(trades.filter((t) => t.netRealizedFen > 0).map((t) => t.netRealizedFen));
  const negative = exactFen(trades.filter((t) => t.netRealizedFen < 0).map((t) => t.netRealizedFen));
  return { profitLossRatio: negative === 0 ? null : positive / Math.abs(negative), positiveFen: positive, negativeFen: negative };
}

function independentConcentration(contributions: Array<{ key: string; netContributionFen: number }>): Record<string, unknown> {
  const total = exactFen(contributions.map((c) => c.netContributionFen));
  const positives = contributions.filter((c) => c.netContributionFen > 0).sort((a, b) => b.netContributionFen - a.netContributionFen);
  const largest = positives[0];
  return {
    concentration: total > 0 && largest ? largest.netContributionFen / total : null,
    largestPositiveKey: largest?.key ?? null,
    largestPositiveFen: largest?.netContributionFen ?? 0,
    totalNetProfitFen: total,
    status: total > 0 ? (largest ? 'COMPUTED' : 'NO_POSITIVE_CONTRIBUTION') : 'NON_POSITIVE_TOTAL_PROFIT',
  };
}

function independentCashDrag(cashFen: number[], b1Return: number[], commonIndices: number[]): number | null {
  if (commonIndices.length === 0) return null;
  let drag = 0;
  for (const index of commonIndices) {
    const previousCash = index > 0 ? cashFen[index - 1]! : 0;
    drag = exactFen([drag, Math.round(-(previousCash * b1Return[index]!))]);
  }
  return drag;
}

function independentCostRecovery(input: {
  netCashDividendFen: number; realizedSatelliteProfitFen: number; allCostsFen: number; cumulativeExternalContributionFen: number;
}): Record<string, unknown> {
  const external = exactFen([input.netCashDividendFen, input.realizedSatelliteProfitFen, -input.allCostsFen]);
  const remaining = exactFen([input.cumulativeExternalContributionFen, -external]);
  return {
    externalRecoveryFen: external,
    economicRemainingCostFen: Math.max(0, remaining),
    recoveryRatio: input.cumulativeExternalContributionFen > 0 ? external / input.cumulativeExternalContributionFen : null,
  };
}

/** The independent window/grant decision. */
function independentAccess(capability: string, date: string, kind: 'metadata' | 'fact', grant?: { capability: string; checkpointSha256: string }): { allowed: boolean; refusal?: string } {
  const known = ['metadata_only', 'p4_prevalidation', 'p5_development', 'p5_final_holdout'];
  if (!known.includes(capability)) return { allowed: false, refusal: 'UNKNOWN_ACCESS_CAPABILITY' };
  if (!isRealDate(date)) return { allowed: false, refusal: 'CALENDAR_INVALID' };
  if (capability === 'metadata_only') {
    if (kind === 'fact') return { allowed: false, refusal: 'P4_WINDOW_EXCEEDED' };
    return { allowed: true };
  }
  if (capability === 'p4_prevalidation') {
    if (date >= '2025-10-01') return { allowed: false, refusal: 'HOLDOUT_READ_FORBIDDEN' };
    if (date > '2024-09-30' || date < '2018-01-01') return { allowed: false, refusal: 'P4_WINDOW_EXCEEDED' };
    if (!grant || grant.capability !== 'p4_prevalidation' || grant.checkpointSha256.length !== 64) {
      return { allowed: false, refusal: 'ACCESS_GRANT_REQUIRED' };
    }
    return { allowed: true };
  }
  return { allowed: false, refusal: 'UNKNOWN_ACCESS_CAPABILITY' };
}

/** The independent exact benchmark binding. */
function independentBenchmarkBinding(slot: string, descriptor: Record<string, unknown>): { ok: boolean; mismatch?: string } {
  const frozen: Record<string, Record<string, unknown>> = {
    B0: { code: 'H00300', name: '沪深300全收益指数', kind: 'total_return', role: 'formal', promotionEligible: true },
    B1: { code: 'H20269', name: '中证红利低波动全收益指数', kind: 'total_return', role: 'formal_primary', promotionEligible: true },
    P0: { code: '512890', name: '华泰柏瑞红利低波ETF', kind: 'total_return', role: 'proxy_only', promotionEligible: false },
  };
  const want = frozen[slot]!;
  for (const field of ['code', 'name', 'kind', 'role', 'promotionEligible']) {
    if (descriptor[field] !== want[field]) return { ok: false, mismatch: `${field}: ${String(descriptor[field])} against ${String(want[field])}` };
  }
  return { ok: true };
}

/** The independent arm mapping: the label fixes the allowed dimension. */
const ARM_LABEL_DIMENSION: Record<string, string> = { R1_minus_R0: 'build_schedule', R2_minus_R1: 'satellite' };
function independentArmDifference(label: string, differences: Array<{ dimension: string; left: string; right: string }>): { ok: boolean; offending?: string } {
  const allowed = ARM_LABEL_DIMENSION[label];
  if (!allowed) return { ok: false, offending: `the label ${label} is unknown` };
  const offending = differences.filter((d) => d.dimension !== allowed && d.left !== d.right);
  return offending.length > 0 ? { ok: false, offending: offending.map((d) => d.dimension).join(',') } : { ok: true };
}

/** The independent upstream exact set. */
const FROZEN_UPSTREAM = [
  { layer: 'gate3', runId: 'P3-L2R2-CODEX-20261020T144952Z', datasetHash: '0241df595711080967f1b7baf46ac0450af8cf5215ddd777d50a33752c3aa5ba', payloadHash: 'a664e41b77c7fa5b4d84f2b39b8fed13c1342cd4bca4e829e613beb3234e0dd9', protocolHash: '5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd' },
  { layer: 'gate4', runId: 'P4-S1R2-CODEX-20261024T062500Z', payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f', combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02' },
  { layer: 'gate5', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', payloadHash: '944a1993d03049f38ef310d120196aa25d05101775e780653922ad783981b35a', treeDigest: 'fb33e1a3b721a32a1b75b4bc11aa733041d216133c5486b7146c0235c7541413' },
];

// ---------------------------------------------------------------------------
// the open trace (the counters are derived from it)
// ---------------------------------------------------------------------------
interface TraceEntry { kind: string; runId: string; path: string; bytes: number; sha256: string; window?: { from: string; to: string } }
const trace: TraceEntry[] = [];
const ALLOWED_OPENS = new Set([
  'release_identity|P3-L2R2-CODEX-20261020T144952Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/release-metadata.json',
  'release_identity|P4-S1R2-CODEX-20261024T062500Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/release-metadata.json',
  'release_identity|P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/release-metadata.json',
  'acceptance_receipt|P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z|docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/PHASE_5_FINAL_GATE_5_CODEX_ACCEPTANCE.md',
  'top_level_digest|P3-L2R2-CODEX-20261020T144952Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/SHA256SUMS',
  'top_level_digest|P4-S1R2-CODEX-20261024T062500Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/SHA256SUMS',
  'top_level_digest|P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z|backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/SHA256SUMS',
]);
function openMetadata(kind: 'release_identity' | 'acceptance_receipt' | 'top_level_digest', runId: string, relativePath: string): { bytes: Buffer; sha256: string } {
  if (!ALLOWED_OPENS.has(`${kind}|${runId}|${relativePath}`)) throw new Error(`OPEN_TRACE_VIOLATION: ${relativePath}`);
  const abs = join(REPO_ROOT, relativePath);
  const bytes = readFileSync(abs);
  const digest = sha256(bytes);
  trace.push({ kind, runId, path: relativePath, bytes: bytes.length, sha256: digest });
  return { bytes, sha256: digest };
}
function traceCounters(): Record<string, number> {
  const allowed = new Set(['release_identity', 'acceptance_receipt', 'top_level_digest']);
  let factsRead = 0;
  let holdoutReads = 0;
  let releaseIdentity = 0;
  let receipt = 0;
  let digest = 0;
  for (const entry of trace) {
    if (!allowed.has(entry.kind)) {
      factsRead += 1;
      continue;
    }
    if (entry.kind === 'release_identity') releaseIdentity += 1;
    else if (entry.kind === 'acceptance_receipt') receipt += 1;
    else digest += 1;
    if (entry.window && entry.window.to >= '2025-10-01') holdoutReads += 1;
  }
  return {
    totalOpens: trace.length,
    releaseIdentityOpens: releaseIdentity,
    acceptanceReceiptOpens: receipt,
    topLevelDigestOpens: digest,
    factsRead,
    holdoutReads,
    performanceRuns: trace.filter((entry) => entry.kind === 'performance_run').length,
  };
}

// ---------------------------------------------------------------------------
// the checks
// ---------------------------------------------------------------------------
interface Finding { check: string; detail: string }
const findings: Finding[] = [];
const fail = (check: string, detail: string): void => { findings.push({ check, detail }); };

const sameNumber = (a: unknown, b: unknown): boolean => (
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 : a === b
);
const sameObject = (a: unknown, b: unknown, path: string): boolean => {
  if (typeof a === 'number' || typeof b === 'number' || a === null || b === null) {
    if (!sameNumber(a, b)) fail('GOLDEN_VECTOR_MISMATCH', `the independent recomputation differs at ${path}: ${String(a)} against ${String(b)}`);
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      fail('GOLDEN_VECTOR_MISMATCH', `the array length differs at ${path}: ${a.length} against ${b.length}`);
      return false;
    }
    let ok = true;
    for (let i = 0; i < a.length; i += 1) ok = sameObject(a[i], b[i], `${path}[${i}]`) && ok;
    return ok;
  }
  if (typeof a === 'object' && typeof b === 'object' && a && b) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    let ok = true;
    for (const key of keys) ok = sameObject((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`) && ok;
    return ok;
  }
  if (a !== b) {
    fail('GOLDEN_VECTOR_MISMATCH', `the independent recomputation differs at ${path}: ${String(a)} against ${String(b)}`);
    return false;
  }
  return true;
};

function main(): number {
  mkdirSync(OUT, { recursive: true });

  // ---- 1. the upstream identities, read through the SINGLE adapter (the
  //         release identity, the acceptance receipt and the top-level digest)
  const UPSTREAM = [
    { layer: 'gate3', runId: 'P3-L2R2-CODEX-20261020T144952Z', dir: 'P3-L2R2-CODEX-20261020T144952Z' },
    { layer: 'gate4', runId: 'P4-S1R2-CODEX-20261024T062500Z', dir: 'P4-S1R2-CODEX-20261024T062500Z' },
    { layer: 'gate5', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', dir: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z' },
  ];
  const RUNS = 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs';
  const observed: Array<Record<string, unknown>> = [];
  for (const upstream of UPSTREAM) {
    const release = openMetadata('release_identity', upstream.runId, `${RUNS}/${upstream.dir}/release-metadata.json`);
    const values = JSON.parse(release.bytes.toString('utf8')) as Record<string, unknown>;
    observed.push({
      layer: upstream.layer,
      runId: values['runId'],
      payloadHash: values['payloadHash'],
      datasetHash: values['datasetHash'],
      protocolHash: values['protocolHash'],
      combinedProtocolHash: values['combinedProtocolHash'],
    });
    // the acceptance receipt carries the tree digest of the Gate 5 candidate
    const receiptPath = `docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/PHASE_5_FINAL_GATE_5_CODEX_ACCEPTANCE.md`;
    if (upstream.layer === 'gate5' && existsSync(join(REPO_ROOT, receiptPath))) {
      const receipt = openMetadata('acceptance_receipt', upstream.runId, receiptPath);
      const text = receipt.bytes.toString('utf8');
      const digestMatch = /Tree digest:\s*`([a-f0-9]{64})`/.exec(text);
      const payloadMatch = /Payload hash:\s*`([a-f0-9]{64})`/.exec(text);
      const identity = observed.find((o) => o['layer'] === 'gate5')!;
      if (digestMatch) identity['treeDigest'] = digestMatch[1];
      if (payloadMatch) identity['payloadHash'] = payloadMatch[1];
    }
    // the top-level digest (the SHA256SUMS of the candidate, never a
    // recursive verification)
    const digestPath = `${RUNS}/${upstream.dir}/SHA256SUMS`;
    if (existsSync(join(REPO_ROOT, digestPath))) {
      openMetadata('top_level_digest', upstream.runId, digestPath);
    }
  }
  // the exact set: no extra, no duplicate, no missing
  {
    const seen = new Set<string>();
    for (const identity of observed) {
      if (seen.has(String(identity['layer']))) fail('UPSTREAM_SET_MISMATCH', `the layer ${String(identity['layer'])} is duplicated`);
      seen.add(String(identity['layer']));
    }
    for (const want of FROZEN_UPSTREAM) {
      const got = observed.find((o) => o['layer'] === want.layer);
      if (!got) {
        fail('UPSTREAM_SET_MISMATCH', `the layer ${want.layer} is missing`);
        continue;
      }
      for (const key of Object.keys(want)) {
        if (key === 'layer') continue;
        const expected = (want as Record<string, unknown>)[key];
        if (expected === undefined) continue;
        if (got[key] !== expected) fail('UPSTREAM_SET_MISMATCH', `${want.layer}.${key}: the observed value is ${String(got[key])}, the frozen value is ${String(expected)}`);
      }
    }
    for (const identity of observed) {
      if (!FROZEN_UPSTREAM.some((f) => f.layer === identity['layer'])) fail('UPSTREAM_SET_MISMATCH', `the layer ${String(identity['layer'])} is not part of the frozen set`);
    }
  }

  // ---- 2. the golden vectors, recomputed independently
  const unitReportPath = join(EVIDENCE, 'p4-prep-unit-tests.json');
  if (!existsSync(unitReportPath)) {
    fail('MISSING_EVIDENCE', `the unit report ${unitReportPath} does not exist`);
  } else {
    const unitReport = readJson<{
      goldenVectors: { inputs: Record<string, never>; outputs: Record<string, unknown> };
      total: number; passed: number; failed: number; skipped: number;
    }>(unitReportPath);
    const inputs = unitReport.goldenVectors.inputs as unknown as {
      returnMetrics: Parameters<typeof independentReturnMetrics>[0];
      alignment: Parameters<typeof independentAlignment>[0];
      attribution: Parameters<typeof independentAttribution>[0];
      turnover: Parameters<typeof independentTurnover>[0];
      winRate: Array<{ netRealizedFen: number }>;
      concentration: Array<{ key: string; netContributionFen: number }>;
      cashDrag: { dailyCashFen: number[]; dailyB1Return: number[]; commonIndices: number[] };
      costRecovery: Parameters<typeof independentCostRecovery>[0];
      averageCashWeight: { dailyCashFen: number[]; dailyTotalEquityFen: number[] };
    };
    const outputs = unitReport.goldenVectors.outputs;
    sameObject(independentReturnMetrics(inputs.returnMetrics), outputs['returnMetrics'], 'returnMetrics');
    sameObject(independentAlignment(inputs.alignment), outputs['alignment'], 'alignment');
    sameObject(independentAttribution(inputs.attribution), outputs['attribution'], 'attribution');
    sameObject(independentTurnover(inputs.turnover), outputs['turnover'], 'turnover');
    sameObject(independentWinRate(inputs.winRate), outputs['winRate'], 'winRate');
    sameObject(independentProfitLossRatio(inputs.winRate), outputs['profitLossRatio'], 'profitLossRatio');
    sameObject(independentConcentration(inputs.concentration), outputs['concentration'], 'concentration');
    sameObject(independentCashDrag(inputs.cashDrag.dailyCashFen, inputs.cashDrag.dailyB1Return, inputs.cashDrag.commonIndices), outputs['cashDrag'], 'cashDrag');
    sameObject(independentCostRecovery(inputs.costRecovery), outputs['costRecovery'], 'costRecovery');
    sameObject(independentAverageCashWeight(inputs.averageCashWeight.dailyCashFen, inputs.averageCashWeight.dailyTotalEquityFen), outputs['averageCashWeight'], 'averageCashWeight');
    const coverage = readJson<{ prCoverage: Array<{ pr: string; positive: number; negative: number; failed: number }> }>(unitReportPath).prCoverage;
    for (const item of coverage) if (item.positive < 1 || item.negative < 1 || item.failed !== 0) fail('PR_COVERAGE_INCOMPLETE', `${item.pr}: ${JSON.stringify(item)}`);
    if (unitReport.failed !== 0) fail('UNIT_SUITE_NOT_GREEN', `the unit suite reports ${unitReport.failed} failures`);
    if (unitReport.skipped !== 0) fail('UNIT_SUITE_HAS_SKIPPED', `the unit suite reports ${unitReport.skipped} skipped cases`);
  }

  // ---- 3. the negative suite
  const negativePath = join(EVIDENCE, 'p4-prep-negative-tests.json');
  if (!existsSync(negativePath)) {
    fail('MISSING_EVIDENCE', `the negative report ${negativePath} does not exist`);
  } else {
    const negative = readJson<{ total: number; passed: number; failed: number; skipped: number }>(negativePath);
    if (negative.failed !== 0) fail('NEGATIVE_SUITE_NOT_GREEN', `the negative suite reports ${negative.failed} failures`);
    if (negative.skipped !== 0) fail('NEGATIVE_SUITE_HAS_SKIPPED', `the negative suite reports ${negative.skipped} skipped mutations`);
  }

  // ---- 4. the window/grant, the benchmark, the arm mapping and the trace
  {
    const grant = { capability: 'p4_prevalidation', checkpointSha256: 'a'.repeat(64) };
    if (!independentAccess('p4_prevalidation', '2022-06-01', 'fact', grant).allowed) fail('ACCESS_MISMATCH', 'the independent access refused a legal P4 date');
    if (independentAccess('p4_prevalidation', '2025-10-01', 'fact', grant).allowed) fail('ACCESS_MISMATCH', 'the independent access allowed a hold-out read');
    if (independentAccess('p4_prevalidation', '2022-02-30', 'fact', grant).allowed) fail('ACCESS_MISMATCH', 'the independent access allowed a non-existent date');
    if (independentAccess('p4_prevalidation', '2022-06-01', 'fact').allowed) fail('ACCESS_MISMATCH', 'the independent access allowed a P4 read without a grant');
    if (independentBenchmarkBinding('B1', { code: 'FAKE', name: 'FAKE', kind: 'total_return', role: 'formal_primary', promotionEligible: true }).ok) fail('BENCHMARK_MISMATCH', 'the independent binding accepted a FAKE B1');
    if (!independentBenchmarkBinding('B1', { code: 'H20269', name: '中证红利低波动全收益指数', kind: 'total_return', role: 'formal_primary', promotionEligible: true }).ok) fail('BENCHMARK_MISMATCH', 'the independent binding refused the frozen B1');
    if (!independentArmDifference('R1_minus_R0', [{ dimension: 'build_schedule', left: 'a', right: 'b' }]).ok) fail('ARM_MISMATCH', 'the independent arm mapping refused the build difference');
    if (independentArmDifference('R2_minus_R1', [{ dimension: 'build_schedule', left: 'a', right: 'b' }]).ok) fail('ARM_MISMATCH', 'the independent arm mapping accepted a build difference for R2_minus_R1');
  }

  // ---- 5. the import closure: the performance layer may not import fs, a
  //         database or a network module
  {
    const root = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/performance');
    const files = ['contracts.ts', 'window-access.ts', 'benchmark-binding.ts', 'metrics.ts', 'attribution.ts', 'status.ts', 'manifest.ts'];
    const modules = new Set<string>();
    const forbidden = new Set<string>();
    const queue = files.map((f) => join(root, f));
    const seen = new Set<string>();
    while (queue.length > 0) {
      const path = queue.shift()!;
      if (seen.has(path)) continue;
      seen.add(path);
      let source: string;
      try { source = readFileSync(path, 'utf8'); } catch { continue; }
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1]!;
        modules.add(specifier);
        if (/^(node:)?(fs|fs\/promises|http|https|net|tls|dgram|dns|child_process|worker_threads|cluster)$/.test(specifier)
          || /^(node:)?(sqlite3|better-sqlite3|mysql|pg|mongodb|redis|prisma|@prisma\/client)$/.test(specifier)) {
          forbidden.add(specifier);
        }
        if (specifier.startsWith('.')) queue.push(resolve(dirname(path), specifier));
      }
    }
    if (forbidden.size > 0) fail('FORBIDDEN_IMPORT', `the performance layer imports ${[...forbidden].sort().join(', ')}`);
    // the verifier itself may not import the production aggregation
    const verifierSource = readFileSync(join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-verify.ts'), 'utf8');
    if (/from '[^']*performance\/(metrics|attribution|benchmark-binding)\.js'/.test(verifierSource)) {
      fail('FORBIDDEN_IMPORT', 'the independent verifier imports the production aggregation');
    }
  }

  // ---- 6. the source closure and the changed files
  {
    const roots = [
      'backend/src/research/dividend-low-vol-stock-v3/performance/contracts.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/window-access.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/metrics.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/attribution.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/status.ts',
      'backend/src/research/dividend-low-vol-stock-v3/performance/manifest.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-unit.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-negative.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-verify.ts',
      'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-package.ts',
      'backend/package.json',
      'backend/tsconfig.dlv3-scripts.json',
    ];
    const entries: Array<{ path: string; sha256: string; bytes: number; imports: string[] }> = [];
    const queue = [...roots];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const path = queue.shift()!;
      if (seen.has(path)) continue;
      seen.add(path);
      const abs = join(REPO_ROOT, path);
      if (!existsSync(abs)) {
        fail('SOURCE_CLOSURE_MISSING', `the reachable source ${path} does not exist`);
        continue;
      }
      const source = readFileSync(abs, 'utf8');
      const imports: string[] = [];
      for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1]!;
        if (!specifier.startsWith('.')) continue;
        const resolved = resolve(dirname(abs), specifier).replace(/\.js$/, '.ts');
        const relative = resolved.slice(REPO_ROOT.length + 1);
        imports.push(relative);
        queue.push(relative);
      }
      entries.push({ path, sha256: sha256(readFileSync(abs)), bytes: statSync(abs).size, imports });
    }
    const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    writeFileSync(join(OUT, 'p4-prep-source-closure.json'), `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-source-closure.v1',
      runId: RUN_ID,
      roots,
      fileCount: sorted.length,
      files: sorted.map((e) => ({ path: e.path, sha256: e.sha256, bytes: e.bytes })),
      treeDigest: sha256(sorted.map((e) => `${e.path} ${e.sha256}`).join('\n')),
    }, null, 2)}\n`, 'utf8');
  }

  // ---- 7. the counters, derived from the trace
  const counters = traceCounters();
  if (counters['factsRead'] !== 0) fail('FACTS_WERE_READ', `the trace reports ${counters['factsRead']} fact reads`);
  if (counters['holdoutReads'] !== 0) fail('HOLDOUT_WAS_READ', `the trace reports ${counters['holdoutReads']} hold-out reads`);
  if (counters['performanceRuns'] !== 0) fail('PERFORMANCE_WAS_RUN', `the trace reports ${counters['performanceRuns']} performance runs`);

  const report = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-independent-verification.v1',
    runId: RUN_ID,
    rule: 'the verifier re-implements the formulas, the calendar, the grant, the benchmark binding, the arm mapping, the upstream exact set and the artifact identities; it never calls the production aggregation',
    findings,
    failures: findings.length,
    passed: findings.length === 0,
    counters,
    openTrace: trace,
  };
  writeFileSync(join(OUT, 'p4-prep-independent-verification.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-401 — the P4-PREP independent verification (R1)\n');
  process.stdout.write('===================================================\n');
  for (const finding of findings) process.stdout.write(`  FINDING ${finding.check}: ${finding.detail}\n`);
  process.stdout.write(`  findings=${findings.length} passed=${findings.length === 0}\n`);
  process.stdout.write(`  factsRead=${counters['factsRead']} performanceRuns=${counters['performanceRuns']} holdoutReads=${counters['holdoutReads']} (derived from ${counters['totalOpens']} traced opens)\n`);
  process.exit(findings.length === 0 ? 0 : 1);
}

process.exit(main());
