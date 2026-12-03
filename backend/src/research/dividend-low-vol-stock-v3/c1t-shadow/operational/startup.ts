/**
 * DLV3 C1-T operational shadow — the start-up binding.
 *
 * Nothing runs before this module has proved that the world is the one the activation
 * receipt describes. The C0 implementation compared a receipt with a copy of itself; the
 * R1 implementation compares the receipt with the FROZEN PINS and, above all, READS THE
 * AUTHORITATIVE ARTIFACTS and hashes their bytes:
 *
 *   - the 108 contract, the 110 authorization receipt, the 111 C0 review and the 112
 *     corrective prompt;
 *   - the READINESS SEAL of the accepted C1-T readiness candidate;
 *   - the accepted C1 RESULT and the accepted REPLAY it names;
 *   - the accepted Gate 5 and Gate 6 SEALS;
 *   - every frozen source file (the Gate 5 ledger, the U3 state machine, the C1-T
 *     contracts and plan, the p4-ledger and the performance policy).
 *
 * The receipt is then verified FIELD BY FIELD: the clock, the whole network allowlist with
 * its timeout and its response limit, the capital, the policies, the allowed components,
 * the forbidden actions, the budgets and the production main/WAL/SHM paths and states.
 *
 * The binding issues a VERIFIED START: a capability every public entry point requires. It
 * is registered in a module-private registry, so it cannot be forged by a caller and it
 * cannot be replaced by the CLI convention.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  C1T_HISTORICAL_BASELINE_CNY, C1T_OPENING_STATE_CANONICAL_JSON, C1T_OPENING_STATE_SHA256,
  C1T_SCALE_SENSITIVITY_CNY, C1T_SHADOW_ATTEMPT, C1T_SHADOW_AUTHORITATIVE_ARTIFACTS, C1T_SHADOW_CANDIDATE_ROOT,
  C1T_SHADOW_CLOCK, C1T_SHADOW_CONTRACT_VERSION, C1T_SHADOW_DECLARED_IDENTITIES,
  C1T_SHADOW_FROZEN_INPUTS, C1T_SHADOW_INITIAL_EQUITY_FEN, C1T_SHADOW_POLICY_IDS,
  C1T_SHADOW_RAW_EVIDENCE_ROOT, C1T_SHADOW_RUN_ID, C1T_SHADOW_STAGE_ID,
  C1TShadowError, type C1TShadowNetworkReceipt, type C1TShadowProductionBoundary,
  type C1TShadowStartReceipt, type VerifiedStart,
} from './contracts.js';

import { DLV3_BACKEND_ROOT, DLV3_REPO_ROOT } from './paths.js';
import { verifyProviderAuthorizationChain } from './provider-authorization.js';

export { DLV3_BACKEND_ROOT, DLV3_REPO_ROOT };

/** The frozen source files and the hashes the receipt pins. */
export const FROZEN_SOURCE_FILES: Readonly<Record<string, string>> = Object.freeze({
  'ledger/journal.ts': 'src/research/dividend-low-vol-stock-v3/ledger/journal.ts',
  'ledger/orders.ts': 'src/research/dividend-low-vol-stock-v3/ledger/orders.ts',
  'ledger/fills.ts': 'src/research/dividend-low-vol-stock-v3/ledger/fills.ts',
  'ledger/costs.ts': 'src/research/dividend-low-vol-stock-v3/ledger/costs.ts',
  'ledger/corporate-actions.ts': 'src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.ts',
  'ledger/scheduler.ts': 'src/research/dividend-low-vol-stock-v3/ledger/scheduler.ts',
  'adaptive/state-machine.ts': 'src/research/dividend-low-vol-stock-v3/adaptive/state-machine.ts',
  'ledger/p4-ledger.ts': 'src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.ts',
  'c1t-shadow/contracts.ts': 'src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.ts',
  'c1t-shadow/plan.ts': 'src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts',
  'performance/policy.ts': 'src/research/dividend-low-vol-stock-v3/performance/policy.ts',
});

/** The production boundary the receipt pins. */
export const PRODUCTION_BOUNDARY: C1TShadowProductionBoundary = Object.freeze({
  canonicalRoot: '/mnt/c/workspace/financial-asset-manager/backend/prisma',
  main: { path: '/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db', device: 73, inode: 3940649677396126, openAllowed: false as const },
  wal: { path: '/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db-wal', state: 'absent_at_activation_must_not_be_created_or_opened' },
  shm: { path: '/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db-shm', state: 'absent_at_activation_must_not_be_created_or_opened' },
  writerLock: { path: '/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db.writer.lock', device: 73, inode: 1125899908225271 },
  preservedWriterLock: { path: '/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db.writer.lock.h1a-preserved-20261027T224900+0800', device: 73, inode: 1125899910272026 },
  openAllowed: false as const,
  statOnlyGuardAllowed: true as const,
});

/** The network boundary the receipt pins. */
export const NETWORK_RECEIPT: C1TShadowNetworkReceipt = Object.freeze({
  credentialPolicy: 'public_free_no_credential',
  redirectPolicy: 'deny',
  timeoutSeconds: 40,
  retryCountPerRequest: 2,
  totalAttemptBudget: 3200,
  maximumResponseBytesPerAttempt: 16777216,
  httpAllowlist: Object.freeze([
    Object.freeze({
      provider: 'csindex_official_public',
      scheme: 'https' as const,
      host: 'www.csindex.com.cn',
      path: '/csindex-home/perf/index-perf',
      method: 'GET' as const,
      query: Object.freeze({ indexCode: Object.freeze(['H00300', 'H20269']), startDate: '20261001', endDate: '20261030' }),
    }),
    Object.freeze({
      provider: 'eastmoney_public_datacenter',
      scheme: 'https' as const,
      host: 'datacenter-web.eastmoney.com',
      path: '/api/data/v1/get',
      method: 'GET' as const,
      query: Object.freeze({
        reportName: Object.freeze(['RPT_LICO_FN_CPD', 'RPT_DMSK_FN_CASHFLOW', 'RPT_SHAREBONUS_DET']),
        columns: 'ALL',
        pageSize: '500',
        source: 'WEB',
        client: 'WEB',
        securityCodeDomain: 'frozen CSI300 membership only',
        availabilityCeiling: '2026-10-30',
      }),
    }),
  ]),
  baostockSdkAllowlist: Object.freeze({
    distribution: 'baostock',
    pipVersion: '0.9.1',
    moduleVersion: '00.9.10',
    pythonSourceTreeDigest: 'ed50e56b8df500d80ccae0825679604cfc2f063e24ade1a2f2e34b79143d91f7',
    transport: 'tcp',
    host: 'public-api.baostock.com',
    port: 10030,
    methods: Object.freeze(['login', 'logout', 'query_hs300_stocks', 'query_trade_dates', 'query_history_k_data_plus', 'query_stock_industry', 'query_stock_basic']),
    membershipDate: '2026-10-30',
    calendarFrom: '2026-10-01',
    calendarTo: '2026-11-02',
    priceFrom: '2021-01-01',
    priceTo: '2026-10-30',
    adjustflag: '3',
    frequency: 'd',
    priceFields: 'date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag',
  }),
});

/** The allowed components of this stage, exactly as the checkpoint pins them. */
export const ALLOWED_COMPONENTS = Object.freeze([
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/**',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-*',
  'backend/package.json#script-aliases-only',
  'backend/tsconfig.dlv3-scripts.json#script-inclusion-only',
  `${C1T_SHADOW_CANDIDATE_ROOT}/**`,
]);

/** The forbidden actions of this stage, exactly as the checkpoint pins them. */
export const FORBIDDEN_ACTIONS = Object.freeze([
  'production database open/read/write/migration/repair',
  'production service or scheduler start',
  'MCP',
  'broker connection',
  'external order create or transmit',
  'capital deployment',
  'hold-out reuse',
  'historical parameter search',
  'frontend change',
  'accepted artifact mutation',
]);

/** The budgets of this stage: the C0 is consumed, this is the one R1, there is no R2. */
export const BUDGETS = Object.freeze({
  c0Remaining: 0,
  r1Remaining: 0,
  r2Allowed: false as const,
  formalCandidateBudget: 0,
});

/** The digest of a file. */
export function fileSha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Compare two values FIELD BY FIELD.
 *
 * The first difference is reported with its path. A receipt that omits a field, adds one or
 * changes one is refused: the check is exact, not "close enough".
 */
export function assertExactField(expected: unknown, observed: unknown, path: string): void {
  if (Array.isArray(expected)) {
    if (!Array.isArray(observed)) {
      throw new C1TShadowError('C1T_SHADOW_RECEIPT_FIELD_DRIFT', `the field ${path} is not an array`, { path, observed });
    }
    if (expected.length !== observed.length) {
      throw new C1TShadowError('C1T_SHADOW_RECEIPT_FIELD_DRIFT', `the field ${path} has ${observed.length} entries, not ${expected.length}`, {
        path, expectedLength: expected.length, observedLength: observed.length,
      });
    }
    expected.forEach((item, index) => assertExactField(item, observed[index], `${path}[${index}]`));
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    if (observed === null || typeof observed !== 'object' || Array.isArray(observed)) {
      throw new C1TShadowError('C1T_SHADOW_RECEIPT_FIELD_DRIFT', `the field ${path} is not an object`, { path, observed });
    }
    const expectedKeys = Object.keys(expected as Record<string, unknown>).sort();
    const observedKeys = Object.keys(observed as Record<string, unknown>).sort();
    if (expectedKeys.join('|') !== observedKeys.join('|')) {
      throw new C1TShadowError('C1T_SHADOW_RECEIPT_FIELD_DRIFT', `the field ${path} does not carry the same keys`, {
        path, expected: expectedKeys, observed: observedKeys,
      });
    }
    for (const key of expectedKeys) {
      assertExactField(
        (expected as Record<string, unknown>)[key],
        (observed as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
    }
    return;
  }
  if (expected !== observed) {
    throw new C1TShadowError('C1T_SHADOW_RECEIPT_FIELD_DRIFT', `the field ${path} is ${JSON.stringify(observed)}, not ${JSON.stringify(expected)}`, {
      path, expected, observed,
    });
  }
}

/** The start-up receipt of this candidate. */
export function buildStartReceipt(): C1TShadowStartReceipt {
  return deepFreeze({
    schemaVersion: 'dlv3.c1t-operational-shadow-receipt.v1',
    stageId: C1T_SHADOW_STAGE_ID,
    attempt: C1T_SHADOW_ATTEMPT,
    runId: C1T_SHADOW_RUN_ID,
    contractVersion: C1T_SHADOW_CONTRACT_VERSION,
    initialEquityFen: C1T_SHADOW_INITIAL_EQUITY_FEN,
    openingStateCanonicalJson: C1T_OPENING_STATE_CANONICAL_JSON,
    openingStateSha256: C1T_OPENING_STATE_SHA256,
    historicalBaselineCny: C1T_HISTORICAL_BASELINE_CNY,
    historicalSensitivityCny: C1T_SCALE_SENSITIVITY_CNY,
    policyIds: C1T_SHADOW_POLICY_IDS,
    frozenInputs: C1T_SHADOW_FROZEN_INPUTS,
    clock: C1T_SHADOW_CLOCK,
    network: NETWORK_RECEIPT,
    productionBoundary: PRODUCTION_BOUNDARY,
    allowedComponents: ALLOWED_COMPONENTS,
    forbiddenActions: FORBIDDEN_ACTIONS,
    budgets: BUDGETS,
  });
}

/** Clone and recursively freeze a capability payload so callers cannot mutate nested pins. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * The registry of the verified starts.
 *
 * It is module-private: a caller cannot add to it, and a caller cannot take a capability
 * out of it. A forged object is therefore refused.
 */
const VERIFIED_STARTS = new WeakSet<object>();

/**
 * Is this a capability that the start binding issued?
 *
 * A shape-compatible object is NOT a capability. Only an object registered by
 * `assertStartReceipt` is.
 */
export function isVerifiedStart(candidate: unknown): candidate is VerifiedStart {
  return typeof candidate === 'object' && candidate !== null && VERIFIED_STARTS.has(candidate as object);
}

/**
 * Require a verified start.
 *
 * Every public entry point of the shadow calls this. The refusal is the same whether the
 * capability is missing, forged or stale.
 */
export function assertVerifiedStart(candidate: unknown): VerifiedStart {
  if (!isVerifiedStart(candidate)) {
    throw new C1TShadowError('C1T_SHADOW_START_NOT_VERIFIED', 'the entry point requires a verified start capability', {
      received: candidate === undefined ? 'undefined' : typeof candidate,
    });
  }
  return candidate;
}

/**
 * Read and hash the AUTHORITATIVE artifacts.
 *
 * A receipt that repeats a hash is not a binding. The binding is the artifact: its bytes
 * are read and hashed here, and the hash must equal the pinned one.
 */
export function verifyAuthoritativeArtifacts(options: { repoRoot?: string } = {}): Record<string, string> {
  const repoRoot = options.repoRoot ?? DLV3_REPO_ROOT;
  const observed: Record<string, string> = {};
  for (const [key, artifact] of Object.entries(C1T_SHADOW_AUTHORITATIVE_ARTIFACTS)) {
    const path = resolve(repoRoot, artifact.path);
    let actual: string;
    try {
      actual = fileSha256(path);
    } catch (error) {
      throw new C1TShadowError('C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT', `the authoritative artifact ${key} cannot be read`, {
        key, path, reason: String(error).slice(0, 200),
      });
    }
    if (key === 'currentCheckpoint') {
      // The checkpoint is rewritten by every dispatch: its byte hash is not a binding.
      // The accepted binding's pinned revision is published, and the CURRENT checkpoint is
      // verified through its ANCHORS by the provider authorization chain.
      observed[key] = artifact.sha256;
      observed['currentCheckpointObserved'] = actual;
      continue;
    }
    if (actual !== artifact.sha256) {
      throw new C1TShadowError('C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT', `the authoritative artifact ${key} drifted`, {
        key, path, expected: artifact.sha256, observed: actual,
      });
    }
    observed[key] = actual;
  }

  // The ACCEPTED artifacts must DECLARE the identities the checkpoint pins. The C1 result
  // names the accepted replay and the selector surface; the replay declares the selector
  // surface again. Both must agree with the pins.
  const c1ResultPath = resolve(repoRoot, C1T_SHADOW_AUTHORITATIVE_ARTIFACTS['c1Result'].path);
  const c1Result = JSON.parse(readFileSync(c1ResultPath, 'utf8')) as {
    inputIdentity?: { targetSurfaceSha256?: string; replaySha256?: string };
  };
  if (c1Result.inputIdentity?.targetSurfaceSha256 !== C1T_SHADOW_DECLARED_IDENTITIES.selectorTargetSurfaceSha256) {
    throw new C1TShadowError('C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT', 'the accepted C1 result does not declare the pinned selector surface', {
      expected: C1T_SHADOW_DECLARED_IDENTITIES.selectorTargetSurfaceSha256,
      observed: c1Result.inputIdentity?.targetSurfaceSha256 ?? null,
    });
  }
  if (c1Result.inputIdentity?.replaySha256 !== C1T_SHADOW_DECLARED_IDENTITIES.acceptedReplaySha256) {
    throw new C1TShadowError('C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT', 'the accepted C1 result does not name the pinned accepted replay', {
      expected: C1T_SHADOW_DECLARED_IDENTITIES.acceptedReplaySha256,
      observed: c1Result.inputIdentity?.replaySha256 ?? null,
    });
  }
  const replayPath = resolve(repoRoot, C1T_SHADOW_AUTHORITATIVE_ARTIFACTS['acceptedReplay'].path);
  const replay = JSON.parse(readFileSync(replayPath, 'utf8')) as { contentHashes?: { targetSurface?: string } };
  if (replay.contentHashes?.targetSurface !== C1T_SHADOW_DECLARED_IDENTITIES.selectorTargetSurfaceSha256) {
    throw new C1TShadowError('C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT', 'the accepted replay does not declare the pinned selector surface', {
      expected: C1T_SHADOW_DECLARED_IDENTITIES.selectorTargetSurfaceSha256,
      observed: replay.contentHashes?.targetSurface ?? null,
    });
  }
  return observed;
}

/**
 * The start-up binding.
 *
 * It returns the VERIFIED START capability. A drift refuses; it is never repaired.
 */
export function assertStartReceipt(
  receipt: C1TShadowStartReceipt,
): VerifiedStart {
  const backendRoot = DLV3_BACKEND_ROOT;
  const repoRoot = DLV3_REPO_ROOT;

  // 1. the identity of the attempt
  if (receipt.stageId !== C1T_SHADOW_STAGE_ID || receipt.attempt !== C1T_SHADOW_ATTEMPT) {
    throw new C1TShadowError('C1T_SHADOW_START_RECEIPT_INCOMPLETE', 'the receipt does not name this stage and attempt', {
      stageId: receipt.stageId, attempt: receipt.attempt,
    });
  }
  if (receipt.contractVersion !== C1T_SHADOW_CONTRACT_VERSION) {
    throw new C1TShadowError('C1T_SHADOW_START_RECEIPT_INCOMPLETE', 'the receipt does not bind this contract version', {
      contractVersion: receipt.contractVersion,
    });
  }
  if (receipt.runId !== C1T_SHADOW_RUN_ID) {
    throw new C1TShadowError('C1T_SHADOW_START_RECEIPT_INCOMPLETE', 'the receipt does not name this run', {
      runId: receipt.runId, expected: C1T_SHADOW_RUN_ID,
    });
  }

  // 2. the receipt is compared FIELD BY FIELD with the frozen pins. A forged receipt is
  //    refused here, whatever it claims.
  assertExactField(C1T_SHADOW_POLICY_IDS, receipt.policyIds, 'policyIds');
  assertExactField(C1T_SHADOW_CLOCK, receipt.clock, 'clock');
  assertExactField(NETWORK_RECEIPT, receipt.network, 'network');
  assertExactField(PRODUCTION_BOUNDARY, receipt.productionBoundary, 'productionBoundary');
  assertExactField(ALLOWED_COMPONENTS, receipt.allowedComponents, 'allowedComponents');
  assertExactField(FORBIDDEN_ACTIONS, receipt.forbiddenActions, 'forbiddenActions');
  assertExactField(BUDGETS, receipt.budgets, 'budgets');
  assertExactField(C1T_SHADOW_FROZEN_INPUTS, receipt.frozenInputs, 'frozenInputs');

  // 3. the capital
  if (receipt.initialEquityFen !== C1T_SHADOW_INITIAL_EQUITY_FEN) {
    throw new C1TShadowError('C1T_SHADOW_INITIAL_EQUITY_INVALID', `the initial equity is ${receipt.initialEquityFen} fen, not ${C1T_SHADOW_INITIAL_EQUITY_FEN}`, {
      initialEquityFen: receipt.initialEquityFen, expected: C1T_SHADOW_INITIAL_EQUITY_FEN,
    });
  }
  const openingSha256 = createHash('sha256').update(receipt.openingStateCanonicalJson).digest('hex');
  if (openingSha256 !== receipt.openingStateSha256 || openingSha256 !== C1T_OPENING_STATE_SHA256) {
    throw new C1TShadowError('C1T_SHADOW_OPENING_STATE_NOT_EMPTY', 'the opening state is not the frozen empty state', {
      observed: openingSha256, expected: C1T_OPENING_STATE_SHA256,
    });
  }
  const parsedOpening = JSON.parse(receipt.openingStateCanonicalJson) as {
    positions: unknown[]; acquisitionLots: unknown[]; receivables: unknown[]; pendingIntents: unknown[]; unsettledCashFen: number;
  };
  if (parsedOpening.positions.length !== 0 || parsedOpening.acquisitionLots.length !== 0
    || parsedOpening.receivables.length !== 0 || parsedOpening.pendingIntents.length !== 0
    || parsedOpening.unsettledCashFen !== 0) {
    throw new C1TShadowError('C1T_SHADOW_OPENING_STATE_NOT_EMPTY', 'the opening state carries a position, a lot, a receivable or unsettled cash', {
      opening: parsedOpening,
    });
  }
  if (receipt.historicalBaselineCny !== C1T_HISTORICAL_BASELINE_CNY) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the historical baseline capital is not the accepted one', {
      observed: receipt.historicalBaselineCny, accepted: C1T_HISTORICAL_BASELINE_CNY,
    });
  }
  if (receipt.historicalSensitivityCny !== C1T_SCALE_SENSITIVITY_CNY) {
    throw new C1TShadowError('C1T_SHADOW_SCALE_SENSITIVITY_REFUSED', 'the sensitivity capital is not the one permitted capital', {
      observed: receipt.historicalSensitivityCny, accepted: C1T_SCALE_SENSITIVITY_CNY,
    });
  }

  // 4. the AUTHORITATIVE artifacts are read and hashed
  const observedArtifactHashes = verifyAuthoritativeArtifacts({ repoRoot });

  // 5. the frozen source files are read and hashed
  const observedSourceHashes: Record<string, string> = {};
  for (const [key, relativePath] of Object.entries(FROZEN_SOURCE_FILES)) {
    const expected = (C1T_SHADOW_FROZEN_INPUTS.gate5Sources as Record<string, string> | undefined)?.[key]
      ?? (key === 'adaptive/state-machine.ts' ? C1T_SHADOW_FROZEN_INPUTS.u3StateMachineSourceSha256 : undefined)
      ?? (key === 'ledger/p4-ledger.ts' ? C1T_SHADOW_FROZEN_INPUTS.workingP4LedgerCompatibilitySourceSha256 : undefined)
      ?? (key === 'c1t-shadow/contracts.ts' ? C1T_SHADOW_FROZEN_INPUTS.c1tContractsSourceSha256 : undefined)
      ?? (key === 'c1t-shadow/plan.ts' ? C1T_SHADOW_FROZEN_INPUTS.c1tPlanSourceSha256 : undefined)
      ?? (key === 'performance/policy.ts' ? C1T_SHADOW_FROZEN_INPUTS.performancePolicySourceSha256 : undefined);
    if (!expected) {
      throw new C1TShadowError('C1T_SHADOW_IDENTITY_DRIFT', `the receipt does not pin the source ${key}`, { key });
    }
    const observed = fileSha256(resolve(backendRoot, relativePath));
    observedSourceHashes[key] = observed;
    if (observed !== expected) {
      throw new C1TShadowError('C1T_SHADOW_IDENTITY_DRIFT', `the source ${key} drifted from the accepted bytes`, {
        key, expected, observed,
      });
    }
  }

  // 6. the ADDITIVE provider authorization chain of the L2A Stage.
  //
  //    It is discovered from the repository-owned checkpoint path; the receipt and the
  //    activation record are read from the paths the CHECKPOINT pins and their physical
  //    digests are recomputed here. It does not replace the accepted C1-T chain above and
  //    it does not touch the accepted economics.
  const authorization = verifyProviderAuthorizationChain({ repoRoot });

  const frozenReceipt = deepFreeze(structuredClone(receipt));
  const start: VerifiedStart = deepFreeze({
    stageId: C1T_SHADOW_STAGE_ID,
    attempt: C1T_SHADOW_ATTEMPT,
    runId: C1T_SHADOW_RUN_ID,
    contractVersion: C1T_SHADOW_CONTRACT_VERSION,
    candidateRoot: resolve(repoRoot, C1T_SHADOW_CANDIDATE_ROOT),
    rawEvidenceRoot: resolve(repoRoot, C1T_SHADOW_RAW_EVIDENCE_ROOT),
    receipt: frozenReceipt,
    observedArtifactHashes: Object.freeze(observedArtifactHashes),
    observedSourceHashes: Object.freeze(observedSourceHashes),
    observedOpeningStateSha256: openingSha256,
    authorityDatabasePath: authorization.authorityDatabasePath,
    providerCandidateRoot: resolve(repoRoot, authorization.anchors.lifecycleRoot),
    providerAuthorization: Object.freeze({
      stageId: authorization.anchors.stageId,
      attempt: authorization.anchors.attempt,
      receiptSha256: authorization.receiptSha256,
      activationSha256: authorization.activationSha256,
      observationSha256: authorization.observationSha256,
      contractSha256: authorization.contractSha256,
      budgetAuthorityId: authorization.budgetAuthorityId,
      budgetTotal: authorization.receipt.budget.total,
      baselineConsumed: authorization.receipt.budget.baselineConsumed,
      maximumRemaining: authorization.receipt.budget.maximumRemaining,
    }),
  });
  VERIFIED_STARTS.add(start);
  return start;
}
