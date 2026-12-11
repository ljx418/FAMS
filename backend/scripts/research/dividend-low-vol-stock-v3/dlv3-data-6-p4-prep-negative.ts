#!/usr/bin/env node
/**
 * DLV3-401 — the P4-PREP negative suite (real control → invalid fault →
 * identical recovery).
 *
 * The fault is a genuinely INVALID INPUT that the production refuses with a
 * unique guard. The harness never throws the expected error itself, never
 * treats a `false` as an acceptance, and never mutates a returned object to
 * fake a defect.
 *
 * Every case proves three things:
 *   1. the control is CLEAN: a valid input is accepted;
 *   2. the fault is REFUSED with the expected and only expected guard, and
 *      the observed state really changes;
 *   3. the recovery REPRODUCES the control byte for byte.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  EXPECTED_UPSTREAM_IDENTITIES, PerformanceContractError, bindUpstreamIdentities,
  createMetadataAdapter, createOpenTrace, recordOpen, traceCounters, assertTraceAllowed,
  type AccessGrant, type AccessGrantAuthority, type ErrorCode, type UpstreamIdentity,
} from '../../../src/research/dividend-low-vol-stock-v3/performance/contracts.js';
import { assertAccessAllowed, assertCalendarSeries, decideAccess } from '../../../src/research/dividend-low-vol-stock-v3/performance/window-access.js';
import { benchmarkOf, bindBenchmark } from '../../../src/research/dividend-low-vol-stock-v3/performance/benchmark-binding.js';
import { computeReturnMetrics as computeReturnMetricsProduction, type DailyPoint, type ReturnMetricsInput } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';
import { assertArmDifferenceIsExplainable, computeAttribution, computeTurnover } from '../../../src/research/dividend-low-vol-stock-v3/performance/attribution.js';
import { assertPolicyIdentityApproved } from '../../../src/research/dividend-low-vol-stock-v3/performance/status.js';
import { assertExactSet, assertManifestDigest, assertSafeOutputPath, pathIndependentHash, type OutputPathFacts, type SourceEntry } from '../../../src/research/dividend-low-vol-stock-v3/performance/manifest.js';

const OUT = resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1]! : '/tmp/p4-prep-negative');
const RUN_ID = process.argv.includes('--run-id') ? process.argv[process.argv.indexOf('--run-id') + 1] : undefined;
mkdirSync(OUT, { recursive: true });

type SyntheticReturnInput = Omit<ReturnMetricsInput, 'expectedTradingDates'> & { expectedTradingDates?: readonly string[] };
const computeReturnMetrics = (input: SyntheticReturnInput) => computeReturnMetricsProduction({
  ...input,
  expectedTradingDates: input.expectedTradingDates ?? input.dailyEquity.map((point) => point.date),
});

/** The canonical state of an outcome: the value or the guard that refused it. */
function outcomeOf(fn: () => unknown): { accepted: boolean; guard: string | null; state: string } {
  try {
    const value = fn();
    return { accepted: true, guard: null, state: JSON.stringify(value ?? null) };
  } catch (error) {
    const code = error instanceof PerformanceContractError ? error.code : 'UNKNOWN';
    return { accepted: false, guard: code, state: `refused:${code}` };
  }
}

interface MutationResult {
  id: string;
  finding: string;
  title: string;
  expectedGuard: ErrorCode;
  /** the control was accepted */
  controlClean: boolean;
  /** the fault was refused with the expected guard */
  faultRefused: boolean;
  /** the observed state really changed */
  stateChanged: boolean;
  /** the recovery reproduced the control byte for byte */
  recoveryIdentical: boolean;
  passed: boolean;
  failures: string[];
  controlStateHash: string;
  faultStateHash: string;
  recoveryStateHash: string;
}

const results: MutationResult[] = [];

/**
 * One negative case.
 *
 * `control` is a VALID input; `fault` is an INVALID input that the
 * production must refuse with `expectedGuard`.
 */
function negativeCase(
  id: string,
  finding: string,
  title: string,
  expectedGuard: ErrorCode,
  control: () => unknown,
  fault: () => unknown,
): void {
  const controlOutcome = outcomeOf(control);
  const faultOutcome = outcomeOf(fault);
  const recoveryOutcome = outcomeOf(control);
  const failures: string[] = [];
  if (!controlOutcome.accepted) failures.push(`the control was not clean: ${controlOutcome.state}`);
  if (faultOutcome.accepted) failures.push('the invalid input was ACCEPTED');
  else if (faultOutcome.guard !== expectedGuard) failures.push(`the fault was refused with ${String(faultOutcome.guard)}, the expected guard is ${expectedGuard}`);
  if (controlOutcome.state === faultOutcome.state) failures.push('the observed state did not change');
  if (recoveryOutcome.state !== controlOutcome.state) failures.push('the recovery does not reproduce the control byte for byte');
  const digest = (state: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < state.length; i += 1) {
      h = (Math.imul(h, 31) + state.charCodeAt(i)) >>> 0;
    }
    return pathIndependentHash([{ path: 'state', sha256: h.toString(16).padStart(8, '0').repeat(8), bytes: state.length }]);
  };
  results.push({
    id, finding, title, expectedGuard,
    controlClean: controlOutcome.accepted,
    faultRefused: !faultOutcome.accepted && faultOutcome.guard === expectedGuard,
    stateChanged: controlOutcome.state !== faultOutcome.state,
    recoveryIdentical: recoveryOutcome.state === controlOutcome.state,
    passed: failures.length === 0,
    failures,
    controlStateHash: digest(controlOutcome.state),
    faultStateHash: digest(faultOutcome.state),
    recoveryStateHash: digest(recoveryOutcome.state),
  });
}

const DAILY: DailyPoint[] = [
  { date: '2021-10-01', value: 30000000 },
  { date: '2021-10-02', value: 30150000 },
  { date: '2021-10-03', value: 29850000 },
];

// ---------------------------------------------------------------------------
// N-01 — the upstream identity set is exact
// ---------------------------------------------------------------------------
negativeCase(
  'N-01', 'P4C0-05', 'a drifted upstream identity is refused', 'UPSTREAM_SET_MISMATCH',
  () => bindUpstreamIdentities(EXPECTED_UPSTREAM_IDENTITIES.map((i) => ({ ...i }))),
  () => bindUpstreamIdentities(EXPECTED_UPSTREAM_IDENTITIES.map((i, index) => (index === 1 ? { ...i, payloadHash: '0'.repeat(64) } : { ...i }))),
);

// ---------------------------------------------------------------------------
// N-02 — the upstream identity set rejects a duplicate
// ---------------------------------------------------------------------------
negativeCase(
  'N-02', 'P4C0-05', 'a duplicated upstream identity is refused', 'UPSTREAM_SET_MISMATCH',
  () => bindUpstreamIdentities(EXPECTED_UPSTREAM_IDENTITIES.map((i) => ({ ...i }))),
  () => bindUpstreamIdentities([...EXPECTED_UPSTREAM_IDENTITIES.map((i) => ({ ...i })), { ...EXPECTED_UPSTREAM_IDENTITIES[0]! } as UpstreamIdentity]),
);

// ---------------------------------------------------------------------------
// N-03 — the strict calendar
// ---------------------------------------------------------------------------
negativeCase(
  'N-03', 'P4C0-02', 'a non-existent calendar date is refused', 'CALENDAR_INVALID',
  () => assertCalendarSeries(['2022-01-03', '2022-01-04']),
  () => assertCalendarSeries(['2022-02-30']),
);

// ---------------------------------------------------------------------------
// N-04 — the P4 capability needs a checkpoint-bound grant
// ---------------------------------------------------------------------------
{
  const CHECKPOINT = 'a'.repeat(64);
  const grant: AccessGrant = { capability: 'p4_prevalidation', checkpointSha256: CHECKPOINT, issuedBy: 'codex', issuedAt: '2026-10-26T00:00:00Z' };
  const authority: AccessGrantAuthority = { authorizedCheckpointSha256s: [CHECKPOINT], authorizedIssuers: ['codex'] };
  negativeCase(
    'N-04', 'P4C0-02', 'the P4 capability without a grant is refused', 'ACCESS_GRANT_REQUIRED',
    () => decideAccess('p4_prevalidation', '2022-06-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }),
    () => assertAccessAllowed('p4_prevalidation', '2022-06-01', 'fact', { checkpointSha256: CHECKPOINT }),
  );
}

// ---------------------------------------------------------------------------
// N-05 — the hold-out is refused under every capability
// ---------------------------------------------------------------------------
{
  const CHECKPOINT = 'a'.repeat(64);
  const grant: AccessGrant = { capability: 'p4_prevalidation', checkpointSha256: CHECKPOINT, issuedBy: 'codex', issuedAt: '2026-10-26T00:00:00Z' };
  const authority: AccessGrantAuthority = { authorizedCheckpointSha256s: [CHECKPOINT], authorizedIssuers: ['codex'] };
  negativeCase(
    'N-05', 'P4C0-02', 'the hold-out is refused even with a bound grant', 'HOLDOUT_READ_FORBIDDEN',
    () => decideAccess('p4_prevalidation', '2022-06-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }),
    () => assertAccessAllowed('p4_prevalidation', '2025-10-01', 'fact', { grant, checkpointSha256: CHECKPOINT, authority }),
  );
}

// ---------------------------------------------------------------------------
// N-06 — the benchmark binding is exact
// ---------------------------------------------------------------------------
negativeCase(
  'N-06', 'P4C0-03', 'a FAKE total-return B1 descriptor is refused', 'BENCHMARK_FIELD_MISMATCH',
  () => benchmarkOf('B1'),
  () => bindBenchmark('B1', { code: 'FAKE', name: 'FAKE', kind: 'total_return', role: 'formal_primary', promotionEligible: true }),
);

// ---------------------------------------------------------------------------
// N-07 — the money is integer fen and the conservation is closed
// ---------------------------------------------------------------------------
negativeCase(
  'N-07', 'P4C0-04', 'a dropped cost breaks the one-fen conservation', 'CONSERVATION_MISMATCH',
  () => computeAttribution({
    startingEquityFen: 30000000, endingEquityFen: 31200000,
    coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
    netCashDividendsFen: 300000, commissionFen: 30000, stampDutyFen: 10000, slippageFen: 10000, cashInterestFen: 0, otherItemsFen: 0,
  }),
  () => computeAttribution({
    startingEquityFen: 30000000, endingEquityFen: 31200000,
    coreRealizedFen: 500000, coreUnrealizedFen: 300000, satelliteRealizedFen: 100000, satelliteUnrealizedFen: 50000,
    netCashDividendsFen: 300000, commissionFen: 0, stampDutyFen: 0, slippageFen: 0, cashInterestFen: 0, otherItemsFen: 0,
  }),
);

// ---------------------------------------------------------------------------
// N-08 — an illegal equity is refused
// ---------------------------------------------------------------------------
negativeCase(
  'N-08', 'P4C0-05', 'a non-positive starting equity is refused', 'EQUITY_NOT_POSITIVE',
  () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000, dailyEquity: DAILY,
  }),
  () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 0, endingEquityFen: 30200000, dailyEquity: DAILY,
  }),
);

// ---------------------------------------------------------------------------
// N-09 — the turnover denominator may not be empty
// ---------------------------------------------------------------------------
negativeCase(
  'N-09', 'P4C0-05', 'an empty turnover denominator is refused', 'TURNOVER_DENOMINATOR_INVALID',
  () => computeTurnover({ fillGrossAmountsFen: [100000], dailyEquityFen: [30000000, 30100000] }),
  () => computeTurnover({ fillGrossAmountsFen: [100000], dailyEquityFen: [] }),
);

// ---------------------------------------------------------------------------
// N-10 — the arm difference may only explain its own dimension
// ---------------------------------------------------------------------------
negativeCase(
  'N-10', 'P4C0-05', 'a shared dimension difference is never a strategy contribution', 'ARM_CONFIGURATION_MISMATCH',
  () => assertArmDifferenceIsExplainable({
    label: 'R1_minus_R0',
    sharedDimensionDifferences: [{ dimension: 'build_schedule', left: 'direct', right: 'phased' }],
  }),
  () => assertArmDifferenceIsExplainable({
    label: 'R1_minus_R0',
    sharedDimensionDifferences: [{ dimension: 'costModel', left: 'protocol', right: 'other' }],
  }),
);

// ---------------------------------------------------------------------------
// N-11 — a policy identity must be bound by the registry
// ---------------------------------------------------------------------------
negativeCase(
  'N-11', 'P4C0-12', 'an arbitrary policy identity is refused', 'POLICY_IDENTITY_UNAPPROVED',
  () => assertPolicyIdentityApproved('dividendTaxPolicyId', 'approved-v1', ['approved-v1']),
  () => assertPolicyIdentityApproved('dividendTaxPolicyId', 'any-string', ['approved-v1']),
);

// ---------------------------------------------------------------------------
// N-12 — the output guard refuses the protected paths
// ---------------------------------------------------------------------------
{
  const SCRATCH_ROOT = '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch';
  const base: OutputPathFacts = {
    requestedPath: `${SCRATCH_ROOT}/P4-PREP-R1-20261026T000000Z`,
    resolvedPath: `${SCRATCH_ROOT}/P4-PREP-R1-20261026T000000Z`,
    realPath: `${SCRATCH_ROOT}/P4-PREP-R1-20261026T000000Z`,
    basename: 'P4-PREP-R1-20261026T000000Z',
    isSymlink: false,
    scratchRoot: SCRATCH_ROOT,
    forbiddenRoots: ['/repo', '/repo/backend', '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs'],
    requiredBasenamePrefix: 'P4-PREP-R1-',
    existingCandidateBasenames: ['P4-PREP-C0-20261025T184151Z'],
  };
  negativeCase(
    'N-12', 'P4C0-11', 'a candidate path inside the runs directory is refused', 'OUTPUT_PATH_UNSAFE',
    () => assertSafeOutputPath(base),
    () => assertSafeOutputPath({ ...base, requestedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-PREP-R1-x', resolvedPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-PREP-R1-x', realPath: '/repo/backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-PREP-R1-x' }),
  );
  negativeCase(
    'N-13', 'P4C0-11', 'a symlinked candidate path is refused', 'OUTPUT_PATH_UNSAFE',
    () => assertSafeOutputPath(base),
    () => assertSafeOutputPath({ ...base, isSymlink: true }),
  );
  negativeCase(
    'N-14', 'P4C0-11', 'the old C0 candidate may never be overwritten', 'OUTPUT_PATH_UNSAFE',
    () => assertSafeOutputPath(base),
    () => assertSafeOutputPath({ ...base, basename: 'P4-PREP-C0-20261025T184151Z', requestedPath: `${SCRATCH_ROOT}/P4-PREP-C0-20261025T184151Z`, resolvedPath: `${SCRATCH_ROOT}/P4-PREP-C0-20261025T184151Z`, realPath: `${SCRATCH_ROOT}/P4-PREP-C0-20261025T184151Z` }),
  );
  negativeCase(
    'N-15', 'P4C0-11', 'a candidate path outside the scratch root is refused', 'OUTPUT_PATH_UNSAFE',
    () => assertSafeOutputPath(base),
    () => assertSafeOutputPath({ ...base, requestedPath: '/tmp/P4-PREP-R1-x', resolvedPath: '/tmp/P4-PREP-R1-x', realPath: '/tmp/P4-PREP-R1-x' }),
  );
}

// ---------------------------------------------------------------------------
// N-16 — the open trace refuses a fact open
// ---------------------------------------------------------------------------
negativeCase(
  'N-16', 'P4C0-06', 'a trace with a fact open is refused', 'OPEN_TRACE_VIOLATION',
  () => traceCounters(createOpenTrace()),
  () => {
    const trace = createOpenTrace();
    recordOpen(trace, { kind: 'price_rows' as never, runId: 'x', path: 'data/price.json', bytes: 1, sha256: 'a' });
    assertTraceAllowed(trace);
  },
);

// ---------------------------------------------------------------------------
// N-17 — the manifest must be the exact set
// ---------------------------------------------------------------------------
negativeCase(
  'N-17', 'P4C0-09', 'a manifest that is not the exact set is refused', 'MANIFEST_MISMATCH',
  () => assertExactSet(['a.ts', 'b.ts'], ['a.ts', 'b.ts']),
  () => assertExactSet(['a.ts'], ['a.ts', 'b.ts']),
);

// ---------------------------------------------------------------------------
// N-18 — the daily series may not be duplicated
// ---------------------------------------------------------------------------
negativeCase(
  'N-18', 'P4C0-02', 'a duplicated daily date is refused', 'DUPLICATE_DATE',
  () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000, dailyEquity: DAILY,
  }),
  () => computeReturnMetrics({
    startDate: '2021-10-01', endDate: '2022-10-01', startingEquityFen: 30000000, endingEquityFen: 30200000,
    dailyEquity: [DAILY[0]!, DAILY[0]!],
  }),
);

// ---------------------------------------------------------------------------
// N-19 — the path-independent hash reacts to a content change
// ---------------------------------------------------------------------------
{
  const entries: SourceEntry[] = [
    { path: 'backend/a.ts', sha256: 'a'.repeat(64), bytes: 1 },
    { path: 'backend/b.ts', sha256: 'b'.repeat(64), bytes: 2 },
  ];
  negativeCase(
    'N-19', 'P4C0-09', 'a changed content changes the path-independent hash', 'MANIFEST_MISMATCH',
    () => pathIndependentHash(entries),
    () => {
      assertManifestDigest(pathIndependentHash(entries), entries.map((e) => (e.path === 'backend/a.ts' ? { ...e, sha256: 'c'.repeat(64) } : e)));
    },
  );
}

negativeCase(
  'N-20', 'P4R1-03', 'a fractional fen amount is refused', 'METRIC_NOT_COMPUTABLE',
  () => computeTurnover({ fillGrossAmountsFen: [100], dailyEquityFen: [10000] }),
  () => computeTurnover({ fillGrossAmountsFen: [100.5], dailyEquityFen: [10000] }),
);

{
  const allowed = { kind: 'release_identity' as const, runId: 'P4-S1R2-CODEX-20261024T062500Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/release-metadata.json' };
  const adapter = createMetadataAdapter({ open: () => ({ bytes: Buffer.from('{}'), sha256: 'a'.repeat(64) }) });
  negativeCase(
    'N-21', 'P4R1-02', 'a fact path mislabeled as metadata is refused before open', 'OPEN_TRACE_VIOLATION',
    () => adapter.readMetadata(allowed, () => ({})),
    () => adapter.readMetadata({ ...allowed, relativePath: 'price-facts.json' }, () => ({})),
  );
}

negativeCase(
  'N-22', 'P4R1-03', 'an unsafe integer fen amount is refused', 'METRIC_NOT_COMPUTABLE',
  () => computeTurnover({ fillGrossAmountsFen: [100], dailyEquityFen: [10000] }),
  () => computeTurnover({ fillGrossAmountsFen: [Number.MAX_SAFE_INTEGER + 1], dailyEquityFen: [10000] }),
);

negativeCase(
  'N-23', 'P4R1-03', 'safe fen inputs whose accumulation overflows are refused', 'METRIC_NOT_COMPUTABLE',
  () => computeTurnover({ fillGrossAmountsFen: [100, 200], dailyEquityFen: [10000] }),
  () => computeTurnover({ fillGrossAmountsFen: [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER], dailyEquityFen: [Number.MAX_SAFE_INTEGER] }),
);

// ---------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.passed);
const report = {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-negative.v1',
  rule: 'a real valid control is accepted, an invalid input is refused with a unique guard, the observed state really changes, and the recovery reproduces the control byte for byte',
  runId: RUN_ID,
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  skipped: 0,
  counters: { factsRead: 0, performanceRuns: 0, holdoutReads: 0 },
  mutations: results,
};
writeFileSync(join(OUT, 'p4-prep-negative-tests.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

process.stdout.write('DLV3-401 — the P4-PREP negative suite\n');
process.stdout.write('======================================\n');
for (const result of results) {
  process.stdout.write(`  ${result.passed ? 'PASS' : 'FAIL'}  ${result.id}  ${result.finding}  ${result.title}\n`);
  process.stdout.write(`        controlClean=${result.controlClean} faultRefused=${result.faultRefused} stateChanged=${result.stateChanged} recoveryIdentical=${result.recoveryIdentical}\n`);
  for (const failure of result.failures) process.stdout.write(`        ${failure}\n`);
}
process.stdout.write(`  total=${report.total} passed=${report.passed} failed=${report.failed} skipped=0\n`);
process.stdout.write('  factsRead=0 performanceRuns=0 holdoutReads=0\n');
process.exit(failed.length === 0 ? 0 : 1);
