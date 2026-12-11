/**
 * DLV3-401 — the P4-PREP contracts (pure functions, no fs, no DB, no network).
 *
 * The CLOSED vocabularies of the plan `dlv3.p4-prevalidation-plan.v1.1`:
 * the strategy arms, the benchmarks, the state machine, the access
 * capabilities, the metric schema and the error codes.
 *
 * Every MONEY amount is an integer number of FEN (`Fen`). A ratio may be a
 * `number`; a CNY amount never is. The 0.01 CNY tolerance of the contract is
 * exactly one fen.
 */

export const CONTRACT_VERSION = 'dlv3.p4-prevalidation-plan.v1.1';

/** The frozen date windows of the plan (§3). */
export const WINDOWS = Object.freeze({
  warmup: Object.freeze({ id: 'warmup', from: '2018-01-01', to: '2021-09-30' }),
  p4Prevalidation: Object.freeze({ id: 'p4_prevalidation', from: '2021-10-01', to: '2024-09-30' }),
  extendedDevelopment: Object.freeze({ id: 'extended_development', from: '2024-10-01', to: '2025-09-30' }),
  finalHoldout: Object.freeze({ id: 'final_holdout', from: '2025-10-01', to: '2026-09-30' }),
});

/** The last date a P4 capability may ever read. */
export const P4_MAX_READABLE_DATE = WINDOWS.p4Prevalidation.to;
/** The first date the P4 capability may read (the warm-up). */
export const P4_MIN_READABLE_DATE = WINDOWS.warmup.from;

// ---------------------------------------------------------------------------
// money: integer fen
// ---------------------------------------------------------------------------
/** An integer number of fen (1 CNY = 100 fen). */
export type Fen = number;

/** The one-fen tolerance of the contract (0.01 CNY). */
export const ONE_FEN_CNY = 0.01;

/** Convert an exact CNY amount to fen; the amount must be an exact decimal. */
export function toFen(cny: number): Fen {
  if (!Number.isFinite(cny)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the amount ${String(cny)} is not finite`, { cny });
  }
  const scaled = cny * 100;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-9 || !Number.isSafeInteger(rounded)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the amount ${cny} CNY is not a whole number of fen`, { cny, scaled });
  }
  return rounded;
}

/** Convert fen to CNY (the presentation layer only). */
export function fenToCny(fen: Fen): number {
  return fen / 100;
}

/** Assert that a value is an integer number of fen. */
export function assertFen(value: unknown, label: string): Fen {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the amount ${label} is not a whole number of fen: ${String(value)}`, { label, value });
  }
  return value;
}

// ---------------------------------------------------------------------------
// the closed strategy arms
// ---------------------------------------------------------------------------
export const STRATEGY_ARMS = Object.freeze(['R0', 'R1', 'R2'] as const);
export type StrategyArm = (typeof STRATEGY_ARMS)[number];

export const ARM_DEFINITIONS: Readonly<Record<StrategyArm, {
  buildSchedule: 'direct_target_core' | 'forty_thirty_thirty';
  satelliteEnabled: boolean;
  coreWeightOfCompletedTarget: number | null;
  satelliteWeightOfCompletedTarget: number | null;
  selectionInput: 'shared';
  exitRules: 'shared';
}>> = Object.freeze({
  R0: { buildSchedule: 'direct_target_core', satelliteEnabled: false, coreWeightOfCompletedTarget: null, satelliteWeightOfCompletedTarget: null, selectionInput: 'shared', exitRules: 'shared' },
  R1: { buildSchedule: 'forty_thirty_thirty', satelliteEnabled: false, coreWeightOfCompletedTarget: null, satelliteWeightOfCompletedTarget: null, selectionInput: 'shared', exitRules: 'shared' },
  R2: { buildSchedule: 'forty_thirty_thirty', satelliteEnabled: true, coreWeightOfCompletedTarget: 0.7, satelliteWeightOfCompletedTarget: 0.3, selectionInput: 'shared', exitRules: 'shared' },
});

/** The dimensions the arms MUST share: only the arm itself may differ. */
export const SHARED_ARM_DIMENSIONS = Object.freeze([
  'dataVersion',
  'decisionDates',
  'executionModel',
  'corporateActions',
  'costModel',
  'taxPolicyId',
  'holdingLifecyclePolicyId',
] as const);
export type SharedArmDimension = (typeof SHARED_ARM_DIMENSIONS)[number];

/**
 * The arm difference labels and the dimension each one may explain.
 *
 * The mapping is FIXED INSIDE the label: a caller may not pass the allowed
 * dimension, so a satellite difference can never be presented as the build
 * difference.
 */
export const ARM_DIFFERENCE_LABELS = Object.freeze({
  R1_minus_R0: 'build_schedule',
  R2_minus_R1: 'satellite',
} as const);
export type ArmDifferenceLabel = keyof typeof ARM_DIFFERENCE_LABELS;

// ---------------------------------------------------------------------------
// the closed benchmark identities
// ---------------------------------------------------------------------------
export const BENCHMARK_ROLES = Object.freeze(['formal', 'formal_primary', 'proxy_only'] as const);
export type BenchmarkRole = (typeof BENCHMARK_ROLES)[number];

export interface BenchmarkDescriptor {
  /** the authoritative index code */
  code: string;
  /** the authoritative index name */
  name: string;
  /** total_return | price */
  kind: 'total_return' | 'price';
  role: BenchmarkRole;
  /** the proxy may never decide a promotion */
  promotionEligible: boolean;
}

export const BENCHMARKS: Readonly<Record<'B0' | 'B1' | 'P0', BenchmarkDescriptor>> = Object.freeze({
  B0: { code: 'H00300', name: '沪深300全收益指数', kind: 'total_return', role: 'formal', promotionEligible: true },
  B1: { code: 'H20269', name: '中证红利低波动全收益指数', kind: 'total_return', role: 'formal_primary', promotionEligible: true },
  P0: { code: '512890', name: '华泰柏瑞红利低波ETF', kind: 'total_return', role: 'proxy_only', promotionEligible: false },
});

/** The NEGATIVE CONTROL: `H30269` is a PRICE index and may never satisfy B1. */
export const H30269_NEGATIVE_CONTROL: Readonly<BenchmarkDescriptor> = Object.freeze({
  code: 'H30269',
  name: '中证红利低波动价格指数',
  kind: 'price',
  role: 'proxy_only',
  promotionEligible: false,
});

// ---------------------------------------------------------------------------
// the closed access capabilities and the grant
// ---------------------------------------------------------------------------
export const ACCESS_CAPABILITIES = Object.freeze([
  'metadata_only',
  'p4_prevalidation',
  'p5_development',
  'p5_final_holdout',
] as const);
export type AccessCapability = (typeof ACCESS_CAPABILITIES)[number];

/**
 * An access grant.
 *
 * The `p4_prevalidation` capability may NEVER be used on the strength of the
 * capability string alone: it requires a grant that is bound to the identity
 * of the checkpoint that issued it. P4-PREP never issues this grant.
 */
export interface AccessGrant {
  capability: 'p4_prevalidation';
  /** the identity (hash) of the checkpoint that issued the grant */
  checkpointSha256: string;
  /** who issued it */
  issuedBy: string;
  /** the ISO instant of the issue */
  issuedAt: string;
}

/** The trusted authority that may validate a P4 access grant. */
export interface AccessGrantAuthority {
  authorizedCheckpointSha256s: readonly string[];
  authorizedIssuers: readonly string[];
}

/** P4-PREP issues no value-bearing grant. */
export const P4_PREP_GRANT_AUTHORITY: Readonly<AccessGrantAuthority> = Object.freeze({
  authorizedCheckpointSha256s: Object.freeze([]),
  authorizedIssuers: Object.freeze([]),
});

/** The capabilities this contract actually issues: metadata only. */
export const IMPLEMENTED_CAPABILITIES: ReadonlySet<AccessCapability> = new Set<AccessCapability>(['metadata_only']);

// ---------------------------------------------------------------------------
// the closed states
// ---------------------------------------------------------------------------
export const CLOSED_STATES = Object.freeze([
  'PLANNING_AUTHORIZED',
  'CONTRACT_FROZEN',
  'AWAITING_CLAUDECODE_P4_PREP_AUTHORIZATION',
  'C0_IMPLEMENTING',
  'ENGINE_READINESS_CANDIDATE',
  'CODEX_REVIEW',
  'CORRECTIVE_R1',
  'FINAL_REVIEW',
  'READINESS_ACCEPTED_AWAITING_P4_RUN_AUTHORIZATION',
  'P4_RUN',
  'GATE_6_CORRECTNESS_REVIEW',
  'PREVALIDATION_COMPLETED_AWAITING_USER_DECISION',
  'FAILED_CORRECTNESS',
  'BLOCKED_DATA',
  'BLOCKED_CONTRACT',
  'BLOCKED_EXTERNAL',
  'REJECTED',
] as const);
export type ClosedState = (typeof CLOSED_STATES)[number];

export const CANDIDATE_TERMINAL_STATES = Object.freeze([
  'P4_PREP_C0_CANDIDATE_AWAITING_CODEX',
  'P4_PREP_R1_CANDIDATE_AWAITING_CODEX',
  'P4_PREP_BLOCKED_CONTRACT',
  'P4_PREP_BLOCKED_EXTERNAL',
  'P4_PREP_FAILED',
] as const);
export type CandidateTerminalState = (typeof CANDIDATE_TERMINAL_STATES)[number];

export const ERROR_CODES = Object.freeze([
  'UPSTREAM_IDENTITY_MISMATCH',
  'UPSTREAM_SET_MISMATCH',
  'UNKNOWN_ACCESS_CAPABILITY',
  'ACCESS_GRANT_REQUIRED',
  'HOLDOUT_READ_FORBIDDEN',
  'P4_WINDOW_EXCEEDED',
  'CALENDAR_INVALID',
  'SERIES_NOT_INCREASING',
  'DUPLICATE_DATE',
  'EQUITY_NOT_POSITIVE',
  'TURNOVER_DENOMINATOR_INVALID',
  'BENCHMARK_IDENTITY_MISMATCH',
  'BENCHMARK_ROLE_MISMATCH',
  'BENCHMARK_FIELD_MISMATCH',
  'ARM_CONFIGURATION_MISMATCH',
  'CONSERVATION_MISMATCH',
  'COVERAGE_BELOW_THRESHOLD',
  'DIVIDEND_TAX_POLICY_MISSING',
  'HOLDING_LIFECYCLE_POLICY_MISSING',
  'POLICY_IDENTITY_UNAPPROVED',
  'STATUS_MISMATCH',
  'CONTRACT_GAP_UNRESOLVED',
  'MANIFEST_MISMATCH',
  'SOURCE_CLOSURE_MISMATCH',
  'OUTPUT_PATH_UNSAFE',
  'METRIC_NOT_COMPUTABLE',
  'OPEN_TRACE_VIOLATION',
  'BLOCKED_DATA',
] as const);
export type ErrorCode = (typeof ERROR_CODES)[number];

/** The contract error: it carries a CLOSED code and never a free text verdict. */
export class PerformanceContractError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'PerformanceContractError';
    this.code = code;
    this.details = details;
  }
}

export const METRIC_SCHEMA = Object.freeze([
  { name: 'totalReturn', unit: 'ratio', nullable: false },
  { name: 'cagr', unit: 'ratio', nullable: true },
  { name: 'calendarDays', unit: 'days', nullable: false },
  { name: 'validDailyReturnCount', unit: 'count', nullable: false },
  { name: 'annualizedVolatility', unit: 'ratio', nullable: true },
  { name: 'sharpe', unit: 'ratio', nullable: true },
  { name: 'sortino', unit: 'ratio', nullable: true },
  { name: 'maxDrawdown', unit: 'ratio', nullable: false },
  { name: 'maxDrawdownPeakDate', unit: 'date', nullable: true },
  { name: 'maxDrawdownTroughDate', unit: 'date', nullable: true },
  { name: 'maxDrawdownRecoveryDate', unit: 'date', nullable: true },
  { name: 'unrecoveredCalendarDaysAtWindowEnd', unit: 'days', nullable: true },
  { name: 'calmar', unit: 'ratio', nullable: true },
  { name: 'commonDayCount', unit: 'count', nullable: false },
  { name: 'commonDayCoverage', unit: 'ratio', nullable: true },
  { name: 'benchmarkCommonReturn', unit: 'ratio', nullable: true },
  { name: 'strategyCommonReturn', unit: 'ratio', nullable: true },
  { name: 'excessReturn', unit: 'ratio', nullable: true },
  { name: 'trackingError', unit: 'ratio', nullable: true },
  { name: 'grossTurnover', unit: 'ratio', nullable: false },
  { name: 'oneWayTurnover', unit: 'ratio', nullable: false },
  { name: 'winRate', unit: 'ratio', nullable: true },
  { name: 'profitLossRatio', unit: 'ratio', nullable: true },
  { name: 'averageCashWeight', unit: 'ratio', nullable: true },
  { name: 'cashDragVsB1Fen', unit: 'fen', nullable: true },
  { name: 'externalRecoveryFen', unit: 'fen', nullable: false },
  { name: 'economicRemainingCostFen', unit: 'fen', nullable: false },
  { name: 'recoveryRatio', unit: 'ratio', nullable: true },
  { name: 'concentration', unit: 'ratio', nullable: true },
  { name: 'attributionResidualFen', unit: 'fen', nullable: false },
] as const);
export type MetricName = (typeof METRIC_SCHEMA)[number]['name'];

export interface UpstreamIdentity {
  layer: 'gate3' | 'gate4' | 'gate5';
  runId: string;
  payloadHash?: string;
  datasetHash?: string;
  protocolHash?: string;
  combinedProtocolHash?: string;
  treeDigest?: string;
}

/** The identity the frozen contract binds (contract §2). */
export const EXPECTED_UPSTREAM_IDENTITIES: readonly UpstreamIdentity[] = Object.freeze([
  { layer: 'gate3', runId: 'P3-L2R2-CODEX-20261020T144952Z', datasetHash: '0241df595711080967f1b7baf46ac0450af8cf5215ddd777d50a33752c3aa5ba', payloadHash: 'a664e41b77c7fa5b4d84f2b39b8fed13c1342cd4bca4e829e613beb3234e0dd9', protocolHash: '5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd' },
  { layer: 'gate4', runId: 'P4-S1R2-CODEX-20261024T062500Z', payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f', combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02' },
  { layer: 'gate5', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', payloadHash: '944a1993d03049f38ef310d120196aa25d05101775e780653922ad783981b35a', treeDigest: 'fb33e1a3b721a32a1b75b4bc11aa733041d216133c5486b7146c0235c7541413' },
]);

/**
 * Bind the observed upstream identities against the frozen ones.
 *
 * The observed set must be EXACTLY the frozen set: an extra layer, a
 * duplicate layer and a missing layer are all refused. The binder fails
 * closed, before any fact file is opened.
 */
export function bindUpstreamIdentities(
  observed: readonly UpstreamIdentity[],
  expected: readonly UpstreamIdentity[] = EXPECTED_UPSTREAM_IDENTITIES,
): { ok: true; bound: UpstreamIdentity[] } {
  const mismatches: string[] = [];
  const seen = new Set<string>();
  for (const identity of observed) {
    if (seen.has(identity.layer)) mismatches.push(`${identity.layer}: the observed identity is duplicated`);
    seen.add(identity.layer);
  }
  for (const want of expected) {
    if (!seen.has(want.layer)) {
      mismatches.push(`${want.layer}: the observed identity is missing`);
      continue;
    }
    const got = observed.find((o) => o.layer === want.layer)!;
    for (const key of Object.keys(want) as Array<keyof UpstreamIdentity>) {
      if (key === 'layer') continue;
      const expectedValue = want[key];
      if (expectedValue === undefined) continue;
      if (got[key] !== expectedValue) {
        mismatches.push(`${want.layer}.${String(key)}: the observed value is ${String(got[key])}, the frozen value is ${String(expectedValue)}`);
      }
    }
  }
  for (const identity of observed) {
    if (!expected.some((e) => e.layer === identity.layer)) {
      mismatches.push(`${identity.layer}: the observed identity is not part of the frozen set`);
    }
  }
  if (mismatches.length > 0) {
    throw new PerformanceContractError('UPSTREAM_SET_MISMATCH', `the upstream identity set does not match the frozen set: ${mismatches.join('; ')}`, { mismatches });
  }
  return { ok: true, bound: [...expected] };
}

export const METADATA_KINDS = Object.freeze([
  'release_identity',
  'acceptance_receipt',
  'top_level_digest',
] as const);
export type MetadataKind = (typeof METADATA_KINDS)[number];

export interface OpenTraceEntry {
  kind: MetadataKind | 'fact' | 'performance_run';
  /** the run the open targets */
  runId: string;
  /** the repository-relative POSIX path that was opened */
  path: string;
  bytes: number;
  sha256: string;
  /**
   * The DATA WINDOW the opened file covers, when it covers one. A metadata
   * file covers none: the hold-out counter is about the DATA, never about a
   * date that happens to appear in a path.
   */
  window?: { from: string; to: string };
}

export interface OpenTrace {
  entries: OpenTraceEntry[];
}

export function createOpenTrace(): OpenTrace {
  return { entries: [] };
}

export function recordOpen(trace: OpenTrace, entry: OpenTraceEntry): OpenTrace {
  trace.entries.push(entry);
  return trace;
}

export interface TraceCounters {
  totalOpens: number;
  releaseIdentityOpens: number;
  acceptanceReceiptOpens: number;
  topLevelDigestOpens: number;
  factsRead: number;
  holdoutReads: number;
  performanceRuns: number;
}

/** Derive the counters from the trace (never hard-coded). */
export function traceCounters(trace: OpenTrace): TraceCounters {
  const allowed = new Set<string>(METADATA_KINDS);
  let releaseIdentityOpens = 0;
  let acceptanceReceiptOpens = 0;
  let topLevelDigestOpens = 0;
  let factsRead = 0;
  let holdoutReads = 0;
  let performanceRuns = 0;
  for (const entry of trace.entries) {
    if (entry.window && entry.window.to >= WINDOWS.finalHoldout.from) holdoutReads += 1;
    if (entry.kind === 'performance_run') {
      performanceRuns += 1;
      continue;
    }
    if (!allowed.has(entry.kind)) {
      factsRead += 1;
      continue;
    }
    if (entry.kind === 'release_identity') releaseIdentityOpens += 1;
    else if (entry.kind === 'acceptance_receipt') acceptanceReceiptOpens += 1;
    else topLevelDigestOpens += 1;
  }
  return {
    totalOpens: trace.entries.length,
    releaseIdentityOpens,
    acceptanceReceiptOpens,
    topLevelDigestOpens,
    factsRead,
    holdoutReads,
    performanceRuns,
  };
}

export function assertTraceAllowed(trace: OpenTrace): void {
  const counters = traceCounters(trace);
  const allowedKeys = new Set(P4_PREP_METADATA_ALLOWLIST.map((allowance) => `${allowance.kind}\0${allowance.runId}\0${allowance.relativePath}`));
  const poisoned = trace.entries.filter((entry) => entry.kind !== 'performance_run'
    && !allowedKeys.has(`${entry.kind}\0${entry.runId}\0${entry.path}`));
  if (poisoned.length > 0) {
    throw new PerformanceContractError('OPEN_TRACE_VIOLATION', 'the open trace carries an entry outside the frozen metadata allowlist', { poisoned });
  }
  if (counters.factsRead > 0) {
    throw new PerformanceContractError('OPEN_TRACE_VIOLATION', `the open trace carries ${counters.factsRead} non-metadata open(s)`, { counters });
  }
  if (counters.holdoutReads > 0) {
    throw new PerformanceContractError('OPEN_TRACE_VIOLATION', `the open trace carries ${counters.holdoutReads} hold-out open(s)`, { counters });
  }
}

export interface UpstreamOpener {
  open(relativePath: string): { bytes: Buffer; sha256: string };
}

export interface MetadataRequest {
  kind: MetadataKind;
  runId: string;
  relativePath: string;
}

export interface MetadataAllowance extends MetadataRequest {}

/**
 * The only metadata objects P4-PREP may open. This set is part of the
 * production contract, not an authority delegated to a caller.
 */
export const P4_PREP_METADATA_ALLOWLIST: readonly MetadataAllowance[] = Object.freeze([
  { kind: 'release_identity', runId: 'P3-L2R2-CODEX-20261020T144952Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/release-metadata.json' },
  { kind: 'release_identity', runId: 'P4-S1R2-CODEX-20261024T062500Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/release-metadata.json' },
  { kind: 'release_identity', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/release-metadata.json' },
  { kind: 'acceptance_receipt', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', relativePath: '../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/PHASE_5_FINAL_GATE_5_CODEX_ACCEPTANCE.md' },
  { kind: 'top_level_digest', runId: 'P3-L2R2-CODEX-20261020T144952Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/SHA256SUMS' },
  { kind: 'top_level_digest', runId: 'P4-S1R2-CODEX-20261024T062500Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/SHA256SUMS' },
  { kind: 'top_level_digest', runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', relativePath: 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/SHA256SUMS' },
]);

export interface MetadataResponse {
  kind: MetadataKind;
  runId: string;
  relativePath: string;
  sha256: string;
  bytes: number;
  values: Record<string, unknown>;
}

/**
 * The SINGLE upstream metadata adapter.
 *
 * Every actual upstream open goes through it, and every open is written to
 * the trace. The counters of the candidate are derived from that trace.
 */
export function createMetadataAdapter(opener: UpstreamOpener): {
  readMetadata(request: MetadataRequest, parse: (bytes: Buffer) => Record<string, unknown>): MetadataResponse;
  trace: OpenTrace;
} {
  const trace = createOpenTrace();
  const allowanceKeys = new Set<string>();
  for (const allowance of P4_PREP_METADATA_ALLOWLIST) {
    const key = `${allowance.kind}\0${allowance.runId}\0${allowance.relativePath}`;
    if (allowanceKeys.has(key)) {
      throw new PerformanceContractError('OPEN_TRACE_VIOLATION', `the metadata allowlist duplicates ${allowance.relativePath}`, { allowance });
    }
    allowanceKeys.add(key);
  }
  return {
    trace,
    readMetadata(request: MetadataRequest, parse: (bytes: Buffer) => Record<string, unknown>): MetadataResponse {
      const key = `${request.kind}\0${request.runId}\0${request.relativePath}`;
      if (!allowanceKeys.has(key)) {
        throw new PerformanceContractError('OPEN_TRACE_VIOLATION', `the metadata request is not in the exact allowlist: ${request.relativePath}`, { request });
      }
      const opened = opener.open(request.relativePath);
      recordOpen(trace, {
        kind: request.kind,
        runId: request.runId,
        path: request.relativePath,
        bytes: opened.bytes.length,
        sha256: opened.sha256,
      });
      return {
        kind: request.kind,
        runId: request.runId,
        relativePath: request.relativePath,
        sha256: opened.sha256,
        bytes: opened.bytes.length,
        values: parse(opened.bytes),
      };
    },
  };
}

/**
 * The policy identities a real P4 profile may use.
 *
 * The registry is EMPTY while `GAP-P4-TAX-001` and `GAP-P4-HOLD-001` are
 * open: an arbitrary string may never make a real profile runnable. Only an
 * identity that the contract registry (and the checkpoint) binds explicitly
 * may be used.
 */
export const APPROVED_POLICY_IDENTITIES: Readonly<Record<'dividendTaxPolicyId' | 'holdingLifecyclePolicyId', readonly string[]>> = Object.freeze({
  dividendTaxPolicyId: Object.freeze([]),
  holdingLifecyclePolicyId: Object.freeze([]),
});

/** The contract gaps that are still open. */
export const OPEN_CONTRACT_GAPS: readonly string[] = Object.freeze(['GAP-P4-TAX-001', 'GAP-P4-HOLD-001']);
