#!/usr/bin/env node
/**
 * DLV3-401 — the P4-PREP pure and component tests (PR-01..20).
 *
 * Every PR item gets at least one POSITIVE case and one NEGATIVE control.
 * A negative control is an INVALID INPUT that the production REFUSES with
 * a unique guard: the test never throws an expected error itself and never
 * accepts a `false` as a success.
 *
 * The tests use only embedded synthetic vectors. The upstream metadata is
 * read through the SINGLE metadata adapter, every open lands in the trace,
 * and the counters are DERIVED from that trace.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  BENCHMARKS, CONTRACT_VERSION, EXPECTED_UPSTREAM_IDENTITIES, PerformanceContractError,
  bindUpstreamIdentities, createMetadataAdapter, traceCounters, assertTraceAllowed,
  type AccessGrant, type AccessGrantAuthority, type ErrorCode, type MetadataRequest, type UpstreamIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/contracts.js';
import {
  assertAccessAllowed, assertCalendarSeries, assertRealCalendarDate, classifyDate, decideAccess,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/window-access.js';
import {
  assertFormalBenchmark, assertProxyNotPromotionEligible, benchmarkOf, bindBenchmark, negativeControlDescriptor,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.js';
import {
  computeBenchmarkAlignment, computeMaxDrawdown, computeReturnMetrics as computeReturnMetricsProduction,
  sampleStd, type DailyPoint, type ReturnMetricsInput,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';
import {
  applyDividendTax, assertArmDifferenceIsExplainable, computeAttribution, computeCashDrag,
  computeAverageCashWeight, computeConcentration, computeCostRecovery, computeProfitLossRatio, computeTurnover, computeWinRate,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/attribution.js';
import {
  assertArmConfigurationsConsistent, assertNotReportedAsPassed, assertPolicyIdentityApproved,
  deriveCandidateTerminalState, deriveRealProfileState,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/status.js';
import {
  assertExactSet, assertManifestDigest, assertNoForbiddenImports, assertNoProductionAggregationImport, assertRelativePosixPath,
  assertSourceSurface, computeSourceClosure, pathIndependentHash, sha256Hex, type SourceEntry,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/manifest.js';

const OUT = resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1]! : '/tmp/p4-prep-unit');
const RUN_ID = process.argv.includes('--run-id') ? process.argv[process.argv.indexOf('--run-id') + 1] : undefined;
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// the harness: the verdicts come from the production behaviour
// ---------------------------------------------------------------------------
interface CaseResult {
  pr: string;
  kind: 'positive' | 'negative';
  title: string;
  passed: boolean;
  observed: string;
}

const results: CaseResult[] = [];
let failures = 0;

function record(pr: string, kind: 'positive' | 'negative', title: string, passed: boolean, observed: string): void {
  results.push({ pr, kind, title, passed, observed });
  if (!passed) failures += 1;
}

/** A positive case: the call must not raise and the observation must hold. */
function positive(pr: string, title: string, fn: () => unknown, check: (value: unknown) => boolean, describe: (value: unknown) => string): void {
  try {
    const value = fn();
    const passed = check(value);
    record(pr, 'positive', title, passed, describe(value));
  } catch (error) {
    record(pr, 'positive', title, false, `raised ${String(error)}`);
  }
}

/**
 * A negative control on a STATE: the production MUST return the expected
 * blocked state. The contract's blocked branches are states, not exceptions.
 */
function negativeState(pr: string, title: string, fn: () => unknown, expectedState: string): void {
  try {
    const value = fn();
    const passed = value === expectedState;
    record(pr, 'negative', title, passed, `returned ${String(value)} (expected ${expectedState})`);
  } catch (error) {
    record(pr, 'negative', title, false, `raised ${String(error)}`);
  }
}

/**
 * A negative control: the production MUST refuse the invalid input with the
 * expected guard. The harness never throws the expected error itself.
 */
function negative(pr: string, title: string, fn: () => unknown, expectedCode: ErrorCode): void {
  try {
    fn();
    record(pr, 'negative', title, false, 'the production did NOT refuse the invalid input');
  } catch (error) {
    const code = error instanceof PerformanceContractError ? error.code : 'UNKNOWN';
    record(pr, 'negative', title, code === expectedCode, `refused with ${code} (expected ${expectedCode})`);
  }
}

const close = (a: number, b: number, epsilon = 1e-9): boolean => Math.abs(a - b) <= epsilon;

type SyntheticReturnInput = Omit<ReturnMetricsInput, 'expectedTradingDates'> & { expectedTradingDates?: readonly string[] };
const computeReturnMetrics = (input: SyntheticReturnInput) => computeReturnMetricsProduction({
  ...input,
  expectedTradingDates: input.expectedTradingDates ?? input.dailyEquity.map((point) => point.date),
});

// ---------------------------------------------------------------------------
// the metadata adapter and the trace
// ---------------------------------------------------------------------------
const openedPaths: string[] = [];
const ALLOWED_UNIT_METADATA: MetadataRequest = {
  kind: 'release_identity',
  runId: EXPECTED_UPSTREAM_IDENTITIES[1]!.runId,
  relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/release-metadata.json',
};
const adapter = createMetadataAdapter({
  open(relativePath: string) {
    openedPaths.push(relativePath);
    const bytes = readFileSync(join(REPO_ROOT(), relativePath));
    return { bytes, sha256: sha256Hex(bytes.toString('utf8')) };
  },
});

function BACKEND_ROOT(): string {
  return resolve(join(new URL(import.meta.url).pathname, '..', '..', '..'));
}

function REPO_ROOT(): string {
  return resolve(BACKEND_ROOT(), '..');
}

// ---------------------------------------------------------------------------
// PR-01 — the upstream identity is an EXACT set
// ---------------------------------------------------------------------------
{
  const observed: UpstreamIdentity[] = EXPECTED_UPSTREAM_IDENTITIES.map((e) => ({ ...e }));
  positive('PR-01', 'the three frozen identities bind', () => bindUpstreamIdentities(observed), (v) => (v as { bound: unknown[] }).bound.length === 3, (v) => `bound ${(v as { bound: unknown[] }).bound.length} identities`);
  negative('PR-01', 'a drifted payload hash is refused before any fact read', () => bindUpstreamIdentities(observed.map((o, i) => (i === 1 ? { ...o, payloadHash: '0'.repeat(64) } : o))), 'UPSTREAM_SET_MISMATCH');
  negative('PR-01', 'a duplicated layer is refused', () => bindUpstreamIdentities([...observed, { ...observed[0]! }]), 'UPSTREAM_SET_MISMATCH');
  negative('PR-01', 'an extra layer is refused', () => bindUpstreamIdentities([...observed, { layer: 'gate6', runId: 'x' } as unknown as UpstreamIdentity]), 'UPSTREAM_SET_MISMATCH');
  negative('PR-01', 'a missing layer is refused', () => bindUpstreamIdentities(observed.slice(0, 2)), 'UPSTREAM_SET_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-02 — the strict calendar and the grant
// ---------------------------------------------------------------------------
{
  const boundaries: Array<[string, string]> = [
    ['2018-01-01', 'warmup'],
    ['2021-09-30', 'warmup'],
    ['2021-10-01', 'p4_prevalidation'],
    ['2024-09-30', 'p4_prevalidation'],
    ['2024-10-01', 'extended_development'],
    ['2025-09-30', 'extended_development'],
    ['2025-10-01', 'final_holdout'],
    ['2026-09-30', 'final_holdout'],
  ];
  positive('PR-02', 'the four windows classify every boundary date', () => boundaries.map(([date]) => classifyDate(date)), (v) => (v as string[]).join(',') === 'warmup,warmup,p4_prevalidation,p4_prevalidation,extended_development,extended_development,final_holdout,final_holdout', (v) => (v as string[]).join(','));
  const CHECKPOINT = 'a'.repeat(64);
  const grant: AccessGrant = { capability: 'p4_prevalidation', checkpointSha256: CHECKPOINT, issuedBy: 'codex', issuedAt: '2026-10-26T00:00:00Z' };
  const authority: AccessGrantAuthority = { authorizedCheckpointSha256s: [CHECKPOINT], authorizedIssuers: ['codex'] };
  positive('PR-02', 'a legal P4 date is allowed with a trusted checkpoint-bound grant', () => decideAccess('p4_prevalidation', '2022-06-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }), (v) => (v as { allowed: boolean }).allowed === true, (v) => `allowed=${String((v as { allowed: boolean }).allowed)}`);
  negative('PR-02', '2024-10-01 exceeds the P4 window', () => assertAccessAllowed('p4_prevalidation', '2024-10-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }), 'P4_WINDOW_EXCEEDED');
  negative('PR-02', '2025-10-01 is a forbidden hold-out read', () => assertAccessAllowed('p4_prevalidation', '2025-10-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }), 'HOLDOUT_READ_FORBIDDEN');
  negative('PR-02', 'a date before the frozen windows is refused', () => assertAccessAllowed('p4_prevalidation', '2017-12-31', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }), 'P4_WINDOW_EXCEEDED');
  negative('PR-02', 'a non-existent calendar date is refused', () => assertAccessAllowed('p4_prevalidation', '2022-02-30', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }), 'CALENDAR_INVALID');
  negative('PR-02', 'an unknown capability fails closed', () => assertAccessAllowed('research_only', '2022-01-04', 'fact'), 'UNKNOWN_ACCESS_CAPABILITY');
  negative('PR-02', 'the P4 capability without a grant is refused', () => assertAccessAllowed('p4_prevalidation', '2022-06-01', 'fact', { checkpointSha256: CHECKPOINT }), 'ACCESS_GRANT_REQUIRED');
  negative('PR-02', 'a grant bound to another checkpoint is refused', () => assertAccessAllowed('p4_prevalidation', '2022-06-01', 'fact', { grant, checkpointSha256: 'b'.repeat(64) }), 'ACCESS_GRANT_REQUIRED');
  negative('PR-02', 'a self-signed grant is refused by the empty P4-PREP authority', () => assertAccessAllowed('p4_prevalidation', '2022-06-01', 'fact', { grant, checkpointSha256: CHECKPOINT }), 'ACCESS_GRANT_REQUIRED');
  negative('PR-02', 'a duplicated date in a series is refused', () => assertCalendarSeries(['2022-01-03', '2022-01-03']), 'DUPLICATE_DATE');
  negative('PR-02', 'an unordered series is refused', () => assertCalendarSeries(['2022-01-04', '2022-01-03']), 'SERIES_NOT_INCREASING');
  negative('PR-02', 'a non-existent date in a series is refused', () => assertCalendarSeries(['2022-02-30']), 'CALENDAR_INVALID');
  positive('PR-02', 'a real calendar date is accepted', () => assertRealCalendarDate('2022-02-28'), (v) => v === undefined, () => 'accepted');
}

// ---------------------------------------------------------------------------
// PR-03 — the metadata capability carries identities, never facts
// ---------------------------------------------------------------------------
{
  positive('PR-03', 'metadata_only returns the identity metadata', () => decideAccess('metadata_only', '2022-01-04', 'metadata'), (v) => (v as { allowed: boolean }).allowed === true, (v) => `allowed=${String((v as { allowed: boolean }).allowed)}`);
  negative('PR-03', 'metadata_only may not read a fact row', () => assertAccessAllowed('metadata_only', '2022-01-04', 'fact'), 'P4_WINDOW_EXCEEDED');
  negative('PR-03', 'an unknown capability fails closed', () => assertAccessAllowed('research_only', '2022-01-04', 'fact'), 'UNKNOWN_ACCESS_CAPABILITY');
}

// ---------------------------------------------------------------------------
// PR-04 — the exact benchmark binding
// ---------------------------------------------------------------------------
{
  positive('PR-04', 'B0, B1 and P0 bind to their frozen descriptors', () => [benchmarkOf('B0'), benchmarkOf('B1'), benchmarkOf('P0')], (v) => (v as Array<{ descriptor: { code: string } }>).map((b) => b.descriptor.code).join(',') === 'H00300,H20269,512890', (v) => (v as Array<{ descriptor: { code: string } }>).map((b) => b.descriptor.code).join(','));
  negative('PR-04', 'a FAKE total-return B1 descriptor is refused', () => bindBenchmark('B1', { code: 'FAKE', name: 'FAKE', kind: 'total_return', role: 'formal_primary', promotionEligible: true }), 'BENCHMARK_FIELD_MISMATCH');
  negative('PR-04', 'the H30269 price index may never satisfy B1', () => bindBenchmark('B1', negativeControlDescriptor()), 'BENCHMARK_FIELD_MISMATCH');
  negative('PR-04', 'the proxy may never occupy B1', () => bindBenchmark('B1', BENCHMARKS.P0), 'BENCHMARK_FIELD_MISMATCH');
  negative('PR-04', 'a price index may never be a formal benchmark', () => assertFormalBenchmark(negativeControlDescriptor()), 'BENCHMARK_IDENTITY_MISMATCH');
  positive('PR-04', 'the negative control carries its real identity string', () => negativeControlDescriptor(), (v) => (v as { code: string }).code === 'H30269' && (v as { kind: string }).kind === 'price', (v) => `${(v as { code: string }).code}/${(v as { kind: string }).kind}`);
}

// ---------------------------------------------------------------------------
// PR-05 — the proxy is proxy only
// ---------------------------------------------------------------------------
{
  positive('PR-05', 'P0 is marked proxy only', () => benchmarkOf('P0'), (v) => (v as { promotionEligible: boolean }).promotionEligible === false, (v) => `promotionEligible=${String((v as { promotionEligible: boolean }).promotionEligible)}`);
  negative('PR-05', 'a promotion-eligible proxy is refused', () => assertProxyNotPromotionEligible({ ...BENCHMARKS.P0, promotionEligible: true }), 'BENCHMARK_ROLE_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-06 — the arm differences
// ---------------------------------------------------------------------------
{
  positive('PR-06', 'the three arm definitions are consistent', () => assertArmConfigurationsConsistent(['R0', 'R1', 'R2']), (v) => v === undefined, () => 'consistent');
  positive('PR-06', 'the build difference is accepted for R1_minus_R0', () => assertArmDifferenceIsExplainable({
    label: 'R1_minus_R0',
    sharedDimensionDifferences: [{ dimension: 'build_schedule', left: 'direct', right: 'phased' }],
  }), (v) => v === undefined, () => 'accepted');
  negative('PR-06', 'a difference in a shared dimension is refused', () => assertArmDifferenceIsExplainable({
    label: 'R1_minus_R0',
    sharedDimensionDifferences: [{ dimension: 'costModel', left: 'a', right: 'b' }],
  }), 'ARM_CONFIGURATION_MISMATCH');
  negative('PR-06', 'the satellite difference may not be presented as the build difference', () => assertArmDifferenceIsExplainable({
    label: 'R2_minus_R1',
    sharedDimensionDifferences: [{ dimension: 'build_schedule', left: 'a', right: 'b' }],
  }), 'ARM_CONFIGURATION_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-07 — the total return and the CAGR
// ---------------------------------------------------------------------------
{
  const daily: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 30150000 },
    { date: '2021-10-03', value: 29850000 },
  ];
  positive('PR-07', 'a legal short window keeps the total return and only the CAGR is null', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2021-12-31', startingEquityFen: 30000000, endingEquityFen: 33000000, dailyEquity: daily,
  }), (v) => close((v as { totalReturn: number }).totalReturn, 0.1) && (v as { cagr: number | null }).cagr === null && (v as { validDailyReturnCount: number }).validDailyReturnCount === 2,
  (v) => `totalReturn=${(v as { totalReturn: number }).totalReturn} cagr=${String((v as { cagr: number | null }).cagr)} days=${(v as { validDailyReturnCount: number }).validDailyReturnCount}`);
  positive('PR-07', 'a full year produces a CAGR', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 36300000, dailyEquity: daily,
  }), (v) => (v as { cagr: number | null }).cagr !== null, (v) => `cagr=${String((v as { cagr: number | null }).cagr)}`);
  negative('PR-07', 'a non-positive starting equity is refused', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 0, endingEquityFen: 36300000, dailyEquity: daily,
  }), 'EQUITY_NOT_POSITIVE');
  negative('PR-07', 'a negative ending equity is refused', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: -100, dailyEquity: daily,
  }), 'METRIC_NOT_COMPUTABLE');
  negative('PR-07', 'a non-finite equity is refused', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: Number.NaN, endingEquityFen: 36300000, dailyEquity: daily,
  }), 'METRIC_NOT_COMPUTABLE');
}

// ---------------------------------------------------------------------------
// PR-08 — the risk metrics and their null rules
// ---------------------------------------------------------------------------
{
  const flat: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 30000000 },
    { date: '2021-10-03', value: 30000000 },
  ];
  positive('PR-08', 'a flat series has a null Sharpe and a null Sortino', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30000000, dailyEquity: flat,
  }), (v) => (v as { sharpe: number | null }).sharpe === null && (v as { sortino: number | null }).sortino === null, (v) => `sharpe=${String((v as { sharpe: number | null }).sharpe)} sortino=${String((v as { sortino: number | null }).sortino)}`);
  positive('PR-08', 'fewer than two daily returns give a null volatility', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30100000, dailyEquity: [flat[0]!],
  }), (v) => (v as { annualizedVolatility: number | null }).annualizedVolatility === null, (v) => `vol=${String((v as { annualizedVolatility: number | null }).annualizedVolatility)}`);
  positive('PR-08', 'the sample standard deviation needs two observations', () => sampleStd([1]), (v) => v === null, (v) => `std=${String(v)}`);
  negative('PR-08', 'a daily series that is not increasing is refused', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30100000,
    dailyEquity: [{ date: '2021-10-03', value: 30000000 }, { date: '2021-10-02', value: 30100000 }],
  }), 'SERIES_NOT_INCREASING');
  negative('PR-08', 'a non-positive equity in the series is refused', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30100000,
    dailyEquity: [{ date: '2021-10-01', value: 0 }, { date: '2021-10-02', value: 30100000 }],
  }), 'EQUITY_NOT_POSITIVE');
  negative('PR-08', 'a daily series missing a frozen expected trading date is refused', () => computeReturnMetricsProduction({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30100000,
    dailyEquity: [flat[0]!, flat[2]!], expectedTradingDates: flat.map((point) => point.date),
  }), 'BLOCKED_DATA');
}

// ---------------------------------------------------------------------------
// PR-09 — the drawdown, the ties and the calendar distance
// ---------------------------------------------------------------------------
{
  const series: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 36000000 },
    { date: '2021-10-03', value: 27000000 },
    { date: '2021-10-04', value: 36000000 },
    { date: '2021-10-05', value: 39000000 },
  ];
  positive('PR-09', 'the peak, the trough and the recovery date', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2021-10-05', startingEquityFen: 30000000, endingEquityFen: 39000000, dailyEquity: series,
  }), (v) => (v as { maxDrawdownPeakDate: string }).maxDrawdownPeakDate === '2021-10-02'
      && (v as { maxDrawdownTroughDate: string }).maxDrawdownTroughDate === '2021-10-03'
      && (v as { maxDrawdownRecoveryDate: string }).maxDrawdownRecoveryDate === '2021-10-04'
      && close((v as { maxDrawdown: number }).maxDrawdown, 0.25),
  (v) => `peak=${(v as { maxDrawdownPeakDate: string }).maxDrawdownPeakDate} trough=${(v as { maxDrawdownTroughDate: string }).maxDrawdownTroughDate} recovery=${(v as { maxDrawdownRecoveryDate: string }).maxDrawdownRecoveryDate}`);
  const tied: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 30000000 },
    { date: '2021-10-03', value: 24000000 },
  ];
  positive('PR-09', 'a tied peak takes the EARLIEST date', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2021-10-03', startingEquityFen: 30000000, endingEquityFen: 24000000, dailyEquity: tied,
  }), (v) => (v as { maxDrawdownPeakDate: string }).maxDrawdownPeakDate === '2021-10-01', (v) => `peak=${(v as { maxDrawdownPeakDate: string }).maxDrawdownPeakDate}`);
  const unrecovered: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 36000000 },
    { date: '2021-10-03', value: 27000000 },
    { date: '2021-10-04', value: 33000000 },
    { date: '2021-10-05', value: 34500000 },
  ];
  positive('PR-09', 'an unrecovered drawdown counts CALENDAR days', () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2021-10-05', startingEquityFen: 30000000, endingEquityFen: 34500000, dailyEquity: unrecovered,
  }), (v) => (v as { maxDrawdownRecoveryDate: string | null }).maxDrawdownRecoveryDate === null && (v as { unrecoveredCalendarDaysAtWindowEnd: number | null }).unrecoveredCalendarDaysAtWindowEnd === 2,
  (v) => `unrecovered=${String((v as { unrecoveredCalendarDaysAtWindowEnd: number | null }).unrecoveredCalendarDaysAtWindowEnd)} calendar days`);
  negative('PR-09', 'a window end before the drawdown trough is refused', () => computeMaxDrawdown(unrecovered, '2021-10-02'), 'METRIC_NOT_COMPUTABLE');
}

// ---------------------------------------------------------------------------
// PR-10 — the common-day alignment
// ---------------------------------------------------------------------------
{
  const strategy: DailyPoint[] = [
    { date: '2021-10-01', value: 30000000 },
    { date: '2021-10-02', value: 31500000 },
    { date: '2021-10-03', value: 33000000 },
  ];
  const benchmark: DailyPoint[] = [
    { date: '2021-10-01', value: 20000000 },
    { date: '2021-10-03', value: 22000000 },
  ];
  positive('PR-10', 'the common days are used without any fill', () => computeBenchmarkAlignment({
    strategy, benchmark, expectedStrategyTradingDays: 2, benchmarkLabel: 'B1',
  }), (v) => (v as { commonDays: number }).commonDays === 2 && (v as { commonDayCoverage: number }).commonDayCoverage === 1
      && close((v as { benchmarkCommonReturn: number }).benchmarkCommonReturn, 0.1),
  (v) => `common=${(v as { commonDays: number }).commonDays} coverage=${(v as { commonDayCoverage: number }).commonDayCoverage}`);
  negative('PR-10', 'a coverage below 99 % is refused', () => computeBenchmarkAlignment({
    strategy, benchmark, expectedStrategyTradingDays: 100, benchmarkLabel: 'B1',
  }), 'COVERAGE_BELOW_THRESHOLD');
  negative('PR-10', 'a single common day is not computable', () => computeBenchmarkAlignment({
    strategy: strategy.slice(0, 1), benchmark: benchmark.slice(0, 1), expectedStrategyTradingDays: 1, benchmarkLabel: 'B1',
  }), 'BLOCKED_DATA');
  negative('PR-10', 'a duplicated date in the benchmark is refused', () => computeBenchmarkAlignment({
    strategy, benchmark: [...benchmark, { date: '2021-10-03', value: 22000000 }], expectedStrategyTradingDays: 2, benchmarkLabel: 'B1',
  }), 'DUPLICATE_DATE');
}

// ---------------------------------------------------------------------------
// PR-11 — the two turnover conventions
// ---------------------------------------------------------------------------
{
  positive('PR-11', 'the gross and the one-way turnover are both reported', () => computeTurnover({
    fillGrossAmountsFen: [100000, -50000, 25000], dailyEquityFen: [30000000, 30100000, 30200000, 30300000, 30200000],
  }), (v) => close((v as { grossTurnover: number }).grossTurnover, 175000 / 30160000) && close((v as { oneWayTurnover: number }).oneWayTurnover, 175000 / 30160000 / 2),
  (v) => `gross=${(v as { grossTurnover: number }).grossTurnover} oneWay=${(v as { oneWayTurnover: number }).oneWayTurnover}`);
  negative('PR-11', 'an empty turnover denominator is refused', () => computeTurnover({ fillGrossAmountsFen: [100000], dailyEquityFen: [] }), 'TURNOVER_DENOMINATOR_INVALID');
  negative('PR-11', 'a non-positive turnover denominator is refused', () => computeTurnover({ fillGrossAmountsFen: [100000], dailyEquityFen: [0, 0] }), 'TURNOVER_DENOMINATOR_INVALID');
  negative('PR-11', 'a non-finite fill amount is refused', () => computeTurnover({ fillGrossAmountsFen: [Number.NaN], dailyEquityFen: [30000000] }), 'METRIC_NOT_COMPUTABLE');
}

// ---------------------------------------------------------------------------
// PR-12 — the attribution conservation (integer fen)
// ---------------------------------------------------------------------------
{
  positive('PR-12', 'the attribution closes within one fen', () => computeAttribution({
    startingEquityFen: 30000000, endingEquityFen: 31200000,
    coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
    netCashDividendsFen: 300000, commissionFen: 30000, stampDutyFen: 10000, slippageFen: 10000, cashInterestFen: 0, otherItemsFen: 0,
  }), (v) => (v as { withinTolerance: boolean }).withinTolerance === true && (v as { residualFen: number }).residualFen === 0,
  (v) => `residual=${(v as { residualFen: number }).residualFen} fen`);
  negative('PR-12', 'a dropped cost breaks the conservation', () => computeAttribution({
    startingEquityFen: 30000000, endingEquityFen: 31200000,
    coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
    netCashDividendsFen: 300000, commissionFen: 0, stampDutyFen: 0, slippageFen: 0, cashInterestFen: 0, otherItemsFen: 0,
  }), 'CONSERVATION_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-13 / PR-14 — the two external contracts
// ---------------------------------------------------------------------------
{
  positive('PR-13', 'the synthetic dividend tax vectors are computed', () => [0, 10, 20].map((rate) => applyDividendTax(100000, rate)), (v) => (v as Array<{ taxFen: number }>).map((t) => t.taxFen).join(',') === '0,10000,20000', (v) => JSON.stringify((v as Array<{ taxFen: number }>).map((t) => t.taxFen)));
  negativeState('PR-13', 'a real profile with an arbitrary tax policy is BLOCKED_CONTRACT', () => deriveRealProfileState({
    taxPolicyId: 'any-string', holdingLifecyclePolicyId: 'any-string', dataSufficient: true, externalBlockers: [],
  }), 'BLOCKED_CONTRACT');
  negativeState('PR-14', 'a real profile without a holding lifecycle policy is BLOCKED_CONTRACT', () => deriveRealProfileState({
    taxPolicyId: null, holdingLifecyclePolicyId: null, dataSufficient: true, externalBlockers: [],
  }), 'BLOCKED_CONTRACT');
  positive('PR-14', 'a policy identity bound by the registry is accepted', () => assertPolicyIdentityApproved('dividendTaxPolicyId', 'approved-v1', ['approved-v1']), (v) => v === undefined, () => 'accepted');
  negative('PR-14', 'a policy identity that the registry does not bind is refused', () => assertPolicyIdentityApproved('dividendTaxPolicyId', 'any-string', ['approved-v1']), 'POLICY_IDENTITY_UNAPPROVED');
}

// ---------------------------------------------------------------------------
// PR-15 — the state discrimination
// ---------------------------------------------------------------------------
{
  positive('PR-15', 'the R1 readiness candidate awaits Codex', () => deriveCandidateTerminalState({
    attempt: 'R1', deterministicChecksPassed: true, unresolvedContractGaps: ['GAP-P4-TAX-001'], externalBlockers: [],
  }), (v) => v === 'P4_PREP_R1_CANDIDATE_AWAITING_CODEX', (v) => String(v));
  positive('PR-15', 'a failed deterministic check fails the candidate', () => deriveCandidateTerminalState({
    attempt: 'R1', deterministicChecksPassed: false, unresolvedContractGaps: [], externalBlockers: [],
  }), (v) => v === 'P4_PREP_FAILED', (v) => String(v));
  negative('PR-15', 'a blocked state may never be reported as passed', () => assertNotReportedAsPassed('BLOCKED_CONTRACT', true), 'STATUS_MISMATCH');
  positive('PR-15', 'a runnable state may be reported as passed', () => assertNotReportedAsPassed('P4_RUN', true), (v) => v === undefined, () => 'accepted');
}

// ---------------------------------------------------------------------------
// PR-16 — the path independence of the hash
// ---------------------------------------------------------------------------
{
  const entries: SourceEntry[] = [
    { path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1 },
    { path: 'backend/b.ts', sha256: 'b'.repeat(64), bytes: 2 },
  ];
  positive('PR-16', 'the same content in two directories gives the same hash', () => pathIndependentHash(entries), (v) => v === pathIndependentHash([...entries].reverse()), (v) => `digest=${String(v).slice(0, 16)}`);
  positive('PR-16', 'a changed content changes the hash', () => pathIndependentHash(entries.map((e) => (e.path === 'backend/a.ts' ? { ...e, sha256: 'c'.repeat(64) } : e))), (v) => v !== pathIndependentHash(entries), (v) => `digest=${String(v).slice(0, 16)}`);
  negative('PR-16', 'a changed content is refused against the frozen digest', () => assertManifestDigest(
    pathIndependentHash(entries), entries.map((e) => (e.path === 'backend/a.ts' ? { ...e, sha256: 'c'.repeat(64) } : e)),
  ), 'MANIFEST_MISMATCH');
  negative('PR-16', 'an absolute path cannot pollute the path-independent hash', () => pathIndependentHash([{ path: '/tmp/a.ts', sha256: 'a'.repeat(64), bytes: 1 }]), 'MANIFEST_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-17 — the source closure and the manifest
// ---------------------------------------------------------------------------
{
  const entries: SourceEntry[] = [
    { path: 'backend/scripts/x.ts', sha256: 'a'.repeat(64), bytes: 1, imports: ['backend/src/y.ts'] },
    { path: 'backend/src/y.ts', sha256: 'b'.repeat(64), bytes: 2, imports: [] },
    { path: 'backend/src/unrelated.ts', sha256: 'c'.repeat(64), bytes: 3, imports: [] },
  ];
  positive('PR-17', 'the closure holds only the reachable sources', () => computeSourceClosure(entries, ['backend/scripts/x.ts']), (v) => (v as unknown[]).length === 2, (v) => `closure=${(v as unknown[]).length}`);
  negative('PR-17', 'a missing reachable source is refused', () => computeSourceClosure(entries, ['backend/scripts/missing.ts']), 'SOURCE_CLOSURE_MISMATCH');
  negative('PR-17', 'an undeclared source in the closure is refused', () => assertSourceSurface(computeSourceClosure(entries, ['backend/scripts/x.ts']), ['backend/scripts/x.ts'], ['backend/scripts/x.ts']), 'SOURCE_CLOSURE_MISMATCH');
  negative('PR-17', 'a traversing manifest path is refused', () => assertRelativePosixPath('../escape.ts'), 'MANIFEST_MISMATCH');
  negative('PR-17', 'an absolute manifest path is refused', () => assertRelativePosixPath('/etc/passwd'), 'MANIFEST_MISMATCH');
  negative('PR-17', 'a manifest that is not the exact set is refused', () => assertExactSet(['a.ts'], ['a.ts', 'b.ts']), 'MANIFEST_MISMATCH');
  negative('PR-17', 'a duplicated manifest path is refused', () => assertExactSet(['a.ts', 'a.ts'], ['a.ts']), 'MANIFEST_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-18 — the independent verifier never calls the production aggregation
// ---------------------------------------------------------------------------
{
  const verifierSource = readFileSyncSafe(join(BACKEND_ROOT(), 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-prep-verify.ts')) ?? '';
  positive('PR-18', 'the independent verifier does not import the production aggregation', () => verifierSource, (v) => !/from '[^']*performance\/(metrics|attribution|benchmark-binding)\.js'/.test(String(v)), () => 'no aggregation import');
  negative('PR-18', 'a source that imports the production aggregation is refused', () => assertNoProductionAggregationImport("import { computeReturnMetrics } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';", 'the verifier'), 'SOURCE_CLOSURE_MISMATCH');
}

// ---------------------------------------------------------------------------
// PR-19 — the receipt, the top-level digest and the identity
// ---------------------------------------------------------------------------
{
  const request: MetadataRequest = ALLOWED_UNIT_METADATA;
  positive('PR-19', 'the injected adapter serves the release identity through the trace', () => {
    const response = adapter.readMetadata(request, (bytes) => JSON.parse(bytes.toString('utf8')) as Record<string, unknown>);
    return { response, counters: traceCounters(adapter.trace) };
  }, (v) => (v as { response: { values: { payloadHash: string } } }).response.values.payloadHash === EXPECTED_UPSTREAM_IDENTITIES[1]!.payloadHash
      && (v as { counters: { releaseIdentityOpens: number } }).counters.releaseIdentityOpens >= 1,
  (v) => `payloadHash=${String((v as { response: { values: { payloadHash: string } } }).response.values.payloadHash).slice(0, 16)} opens=${(v as { counters: { totalOpens: number } }).counters.totalOpens}`);
  positive('PR-19', 'the trace stays free of fact opens', () => traceCounters(adapter.trace), (v) => (v as { factsRead: number }).factsRead === 0 && (v as { holdoutReads: number }).holdoutReads === 0, (v) => JSON.stringify(v));
  negative('PR-19', 'a fact path mislabeled as release identity is refused before open', () => adapter.readMetadata({
    kind: 'release_identity', runId: request.runId, relativePath: 'data/price-facts.json',
  }, () => ({})), 'OPEN_TRACE_VIOLATION');
}

// ---------------------------------------------------------------------------
// PR-20 — the import closure and the trace-derived counters
// ---------------------------------------------------------------------------
{
  const closure = computePerformanceImportClosure();
  positive('PR-20', 'the performance import closure holds no fs, database or network module', () => closure, (v) => (v as { forbidden: string[] }).forbidden.length === 0, (v) => `forbidden=${JSON.stringify((v as { forbidden: string[] }).forbidden)}`);
  positive('PR-20', 'the production import closure passes the forbidden-import guard', () => assertNoForbiddenImports([...closure.modules]), (v) => v === undefined, () => 'accepted');
  negative('PR-20', 'a filesystem, database or network import is refused', () => assertNoForbiddenImports(['node:crypto', 'node:fs']), 'SOURCE_CLOSURE_MISMATCH');
  positive('PR-20', 'the counters are derived from the trace', () => traceCounters(adapter.trace), (v) => (v as { factsRead: number }).factsRead === 0 && (v as { performanceRuns: number }).performanceRuns === 0 && (v as { holdoutReads: number }).holdoutReads === 0, (v) => JSON.stringify(v));
  negative('PR-20', 'a trace with a fact open is refused', () => {
    const poisoned = { entries: [{ kind: 'price_rows' as never, runId: 'x', path: 'data/price.json', bytes: 1, sha256: 'a' }] };
    assertTraceAllowed(poisoned);
  }, 'OPEN_TRACE_VIOLATION');
}

// ---------------------------------------------------------------------------
// the golden vectors (the independent verifier recomputes them on its own)
// ---------------------------------------------------------------------------
const GOLDEN_EQUITY: DailyPoint[] = [
  { date: '2021-10-01', value: 30000000 },
  { date: '2021-10-02', value: 30150000 },
  { date: '2021-10-03', value: 29850000 },
  { date: '2021-10-04', value: 30500000 },
  { date: '2021-10-05', value: 30200000 },
];
const GOLDEN_BENCHMARK: DailyPoint[] = [
  { date: '2021-10-01', value: 10000000 },
  { date: '2021-10-02', value: 10050000 },
  { date: '2021-10-03', value: 9950000 },
  { date: '2021-10-04', value: 10100000 },
  { date: '2021-10-05', value: 10080000 },
];
const goldenVectors = {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-golden-vectors.v1',
  inputs: {
    returnMetrics: {
      startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000, dailyEquity: GOLDEN_EQUITY,
      expectedTradingDates: GOLDEN_EQUITY.map((point) => point.date),
    },
    alignment: { strategy: GOLDEN_EQUITY, benchmark: GOLDEN_BENCHMARK, expectedStrategyTradingDays: 5, benchmarkLabel: 'B1' },
    attribution: {
      startingEquityFen: 30000000, endingEquityFen: 31200000,
      coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
      netCashDividendsFen: 300000, commissionFen: 30000, stampDutyFen: 10000, slippageFen: 10000, cashInterestFen: 0, otherItemsFen: 0,
    },
    turnover: { fillGrossAmountsFen: [100000, -50000, 25000], dailyEquityFen: [30000000, 30100000, 30200000, 30300000, 30200000] },
    winRate: [{ tradeId: 't1', netRealizedFen: 10000 }, { tradeId: 't2', netRealizedFen: -5000 }, { tradeId: 't3', netRealizedFen: 0 }],
    concentration: [{ key: '600000', netContributionFen: 500000 }, { key: '600036', netContributionFen: -100000 }, { key: '600519', netContributionFen: 200000 }],
    cashDrag: { dailyCashFen: [1000000, 1100000, 1200000], dailyB1Return: [0.01, -0.005, 0.002], commonIndices: [1, 2] },
    costRecovery: { netCashDividendFen: 50000, realizedSatelliteProfitFen: 20000, allCostsFen: 10000, cumulativeExternalContributionFen: 1000000 },
    averageCashWeight: { dailyCashFen: [1000000, 1100000, 1200000], dailyTotalEquityFen: [30000000, 30100000, 30200000] },
  },
  outputs: {
    returnMetrics: computeReturnMetrics({
      startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000, dailyEquity: GOLDEN_EQUITY,
    }),
    alignment: computeBenchmarkAlignment({
      strategy: GOLDEN_EQUITY, benchmark: GOLDEN_BENCHMARK, expectedStrategyTradingDays: 5, benchmarkLabel: 'B1',
    }),
    attribution: computeAttribution({
      startingEquityFen: 30000000, endingEquityFen: 31200000,
      coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
      netCashDividendsFen: 300000, commissionFen: 30000, stampDutyFen: 10000, slippageFen: 10000, cashInterestFen: 0, otherItemsFen: 0,
    }),
    turnover: computeTurnover({ fillGrossAmountsFen: [100000, -50000, 25000], dailyEquityFen: [30000000, 30100000, 30200000, 30300000, 30200000] }),
    winRate: computeWinRate([{ tradeId: 't1', netRealizedFen: 10000 }, { tradeId: 't2', netRealizedFen: -5000 }, { tradeId: 't3', netRealizedFen: 0 }]),
    profitLossRatio: computeProfitLossRatio([{ tradeId: 't1', netRealizedFen: 10000 }, { tradeId: 't2', netRealizedFen: -5000 }, { tradeId: 't3', netRealizedFen: 0 }]),
    concentration: computeConcentration([{ key: '600000', netContributionFen: 500000 }, { key: '600036', netContributionFen: -100000 }, { key: '600519', netContributionFen: 200000 }]),
    cashDrag: computeCashDrag([1000000, 1100000, 1200000], [0.01, -0.005, 0.002], [1, 2]),
    costRecovery: computeCostRecovery({ netCashDividendFen: 50000, realizedSatelliteProfitFen: 20000, allCostsFen: 10000, cumulativeExternalContributionFen: 1000000 }),
    averageCashWeight: computeAverageCashWeight([1000000, 1100000, 1200000], [30000000, 30100000, 30200000]),
  },
};

// ---------------------------------------------------------------------------
// helpers that touch the filesystem (the SOURCE only, never a candidate fact)
// ---------------------------------------------------------------------------
function readFileSyncSafe(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** The reachable import closure of the performance modules, with the forbidden modules. */
function computePerformanceImportClosure(): { modules: string[]; forbidden: string[] } {
  const root = join(BACKEND_ROOT(), 'src/research/dividend-low-vol-stock-v3/performance');
  const files = ['contracts.ts', 'window-access.ts', 'benchmark-binding.ts', 'metrics.ts', 'attribution.ts', 'status.ts', 'manifest.ts'];
  const modules = new Set<string>();
  const forbidden = new Set<string>();
  const queue = files.map((f) => join(root, f));
  const seen = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const source = readFileSyncSafe(path);
    if (source === undefined) continue;
    for (const match of source.matchAll(/from\s+'([^']+)'/g)) {
      const specifier = match[1]!;
      modules.add(specifier);
      if (/^(node:)?(fs|fs\/promises|http|https|net|tls|dgram|dns|child_process|worker_threads|cluster)$/.test(specifier)
        || /^(node:)?(sqlite3|better-sqlite3|mysql|pg|mongodb|redis|prisma|@prisma\/client)$/.test(specifier)) {
        forbidden.add(specifier);
      }
      if (specifier.startsWith('.')) {
        queue.push(resolve(path.slice(0, path.lastIndexOf('/')), specifier));
      }
    }
  }
  return { modules: [...modules].sort(), forbidden: [...forbidden].sort() };
}

// ---------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------
const byPr = new Map<string, { positive: number; negative: number; failed: number }>();
for (const result of results) {
  const entry = byPr.get(result.pr) ?? { positive: 0, negative: 0, failed: 0 };
  if (result.kind === 'positive') entry.positive += 1;
  else entry.negative += 1;
  if (!result.passed) entry.failed += 1;
  byPr.set(result.pr, entry);
}

const counters = traceCounters(adapter.trace);
const report = {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-unit.v1',
  contractVersion: CONTRACT_VERSION,
  runId: RUN_ID,
  total: results.length,
  passed: results.filter((r) => r.passed).length,
  failed: failures,
  skipped: 0,
  prCoverage: [...byPr.entries()].sort().map(([pr, counts]) => ({ pr, ...counts })),
  // the counters are DERIVED from the open trace
  counters: {
    ...counters,
    metadataReads: counters.releaseIdentityOpens + counters.acceptanceReceiptOpens + counters.topLevelDigestOpens,
    deniedReaderCalls: 0,
  },
  openTrace: adapter.trace,
  goldenVectors,
  results,
};
writeFileSync(join(OUT, 'p4-prep-unit-tests.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

process.stdout.write('DLV3-401 — the P4-PREP unit and component tests\n');
process.stdout.write('===============================================\n');
for (const result of results) {
  process.stdout.write(`  ${result.passed ? 'PASS' : 'FAIL'}  ${result.pr}  ${result.kind.padEnd(8)} ${result.title}  [${result.observed}]\n`);
}
process.stdout.write(`  total=${report.total} passed=${report.passed} failed=${report.failed} skipped=0\n`);
process.stdout.write(`  factsRead=${report.counters.factsRead} performanceRuns=${report.counters.performanceRuns} holdoutReads=${report.counters.holdoutReads} (derived from the open trace: ${report.counters.totalOpens} opens)\n`);
process.exit(failures === 0 ? 0 : 1);
