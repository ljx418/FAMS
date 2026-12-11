/**
 * DLV3 C1-T operational shadow — the frozen contracts.
 *
 * This module holds the identities the activation receipt pins, the closed vocabulary of
 * the operational shadow, and the error codes. Nothing here computes an economic result:
 * it only states what the shadow is allowed to be.
 *
 * The identities are COPIES of the receipt values. They are bound here so that a drifted
 * source file, a drifted release or a drifted policy is refused at start-up instead of
 * being discovered later in a ledger.
 */

/** The contract version this implementation implements. */
export const C1T_SHADOW_CONTRACT_VERSION = 'dlv3.c1t-operational-shadow.v1.1' as const;

/** The shadow store schema version. */
export const C1T_SHADOW_STORE_VERSION = 'dlv3.c1t-shadow-store.v1' as const;

/** The stage identity and the attempt ledger of this candidate. */
export const C1T_SHADOW_STAGE_ID = 'C1T-SHADOW-L1' as const;
export const C1T_SHADOW_ATTEMPT = 'CODEX_FIX' as const;
export const C1T_SHADOW_RUN_ID = 'C1T-SHADOW-L1-CODEX-FIX-20261101T032914Z' as const;

/**
 * The R1 candidate root and its raw evidence root.
 *
 * They are the ONLY roots the shadow may write into. The store derives its allowed root
 * from the verified start, so a caller cannot point the shadow anywhere else.
 */
export const C1T_SHADOW_CANDIDATE_ROOT =
  'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/C1T-SHADOW-L1-CODEX-FIX-20261101T032914Z' as const;
export const C1T_SHADOW_RAW_EVIDENCE_ROOT = `${C1T_SHADOW_CANDIDATE_ROOT}/raw-evidence` as const;

/**
 * The AUTHORITATIVE artifacts of this stage, and the SHA-256 the checkpoint pins for each.
 *
 * The start binding reads every one of them and hashes its bytes. A receipt that merely
 * repeats a hash is not a binding: the binding is the artifact itself.
 */
export const C1T_SHADOW_AUTHORITATIVE_ARTIFACTS = Object.freeze({
  /**
   * The checkpoint REVISION the accepted C1-T binding was pinned to.
   *
   * The checkpoint legitimately changes: every Codex dispatch rewrites it. Its BYTE hash
   * is therefore not a binding any more, and the L2A Stage replaces it with the
   * checkpoint-ANCHORED provider authorization chain. The pinned revision is kept here as
   * the identity of the accepted binding, and the CURRENT checkpoint is verified through
   * its anchors.
   */
  'currentCheckpoint': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md',
    sha256: 'e685ec615378a76e40812afb63d88738cbc8f7a7c11371e529822b6012a7b368',
  },
  'contract/108': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/108_C1T_OPERATIONAL_SHADOW_DEVELOPMENT_CONTRACT.md',
    sha256: '2544e6a1c6054df00a9198d8c8e8505a6b42128ef5b7b73b007ca90dc2d94746',
  },
  'authorization/110': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/110_C1T_OPERATIONAL_SHADOW_C0_AUTHORIZATION_RECEIPT.json',
    sha256: '7e2f0354bbec9f8ee2c13107ccfd1cce3d27044209475780f450c6f093c64491',
  },
  'c0Review/111': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/111_C1T_OPERATIONAL_SHADOW_C0_CODEX_REVIEW.md',
    sha256: 'fffc21b76991b3679dc7e5944160287b3f8fc0a700a5c87d7e26d5e2dac57ee8',
  },
  'correctivePrompt/112': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/112_CLAUDECODE_C1T_OPERATIONAL_SHADOW_R1_PROMPT.md',
    sha256: '820b4820bd78bddaf038bb33e67ee5dcdad9c53eb5667655cf5a5a5257c4152b',
  },
  'r1FinalReview/113': {
    path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/113_C1T_OPERATIONAL_SHADOW_R1_CODEX_FINAL_REVIEW.md',
    sha256: '4f2eac7f4cf1ea72dfbd19df3325c8d1d4ba79b2369b7d911690cb265e1d4a3d',
  },
  'readinessSeal': {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-C1T-SHADOW-CODEX-FIX-20261031T101000Z/SHA256SUMS',
    sha256: '7cc3a948036a79fc754cb9caca6de13d3c7480c4ec7759b30723a35d1c9cb5bb',
  },
  'c1Result': {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-U2-CONCENTRATION-R1-CODEX-20261031T092937Z/result.json',
    sha256: 'fc643e0ce7bfc6914ee456f008bce61bac241cca54ad0c610529952e7721c079',
  },
  'acceptedReplay': {
    path: 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json',
    sha256: 'ff821d5e4bca15f2cbfc950e0263976554e8094e9e7f771c27aaae234472b3c4',
  },
  'gate5AcceptedSeal': {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z/SHA256SUMS',
    sha256: 'e0f26fdb166d4cb0159022b6c357abae83eec6c876e7030cf58d32f5dea20564',
  },
  'gate6AcceptedSeal': {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-RUN-G6-CODEX-20261026T080500Z/SHA256SUMS',
    sha256: 'f4d94f5a2775f9dfa86cf75e8a31c974aa460b982125e26a9f63072a7ea56483',
  },
} as const);

/**
 * The identities the ACCEPTED artifacts declare, which the start binding re-reads.
 *
 * The selector surface is declared by the accepted C1 result AND by the accepted replay;
 * the start binding requires both to agree with the pinned hash.
 */
export const C1T_SHADOW_DECLARED_IDENTITIES = Object.freeze({
  /** the selector target surface, declared by the accepted C1 result and by the accepted replay */
  selectorTargetSurfaceSha256: '987fa0fd9ec87535240eb8c15a675bb4699a685b81cc135439cad5a8043c5617',
  /** the accepted replay the C1 result names */
  acceptedReplaySha256: 'ff821d5e4bca15f2cbfc950e0263976554e8094e9e7f771c27aaae234472b3c4',
});

/** The initial virtual cash of the operational shadow, in fen. */
export const C1T_SHADOW_INITIAL_EQUITY_FEN = 10_000_000 as const;

/** The accepted historical baseline capital, in CNY. It is IMMUTABLE. */
export const C1T_HISTORICAL_BASELINE_CNY = 300_000 as const;

/** The one permitted mechanical scale sensitivity, in CNY. */
export const C1T_SCALE_SENSITIVITY_CNY = 100_000 as const;

/** The opening state of the operational shadow: no positions, no lots, no receivable, no unsettled cash. */
export const C1T_OPENING_STATE_CANONICAL_JSON =
  '{"acquisitionLots":[],"pendingIntents":[],"positions":[],"receivables":[],"unsettledCashFen":0}\n';
export const C1T_OPENING_STATE_SHA256 =
  'bdfcf58466c65f848d5fe9100d7e8976d3b8b90386f71114ab564566e1182b35';

/** The forward clock frozen by the activation receipt. */
export const C1T_SHADOW_CLOCK = Object.freeze({
  firstForwardSnapshot: '2026-10-30T15:00:00+08:00',
  maximumFactDate: '2026-10-30',
  decisionDate: '2026-10-30',
  effectiveTradingDate: '2026-11-02',
  predictionDeadline: '2026-11-02T09:15:00+08:00',
  plannedShadowClock: '2026-11-02T08:45:00+08:00',
});

/** The forward clock in the machine form the code compares. */
export const C1T_SHADOW_DEADLINE_UTC = '2026-11-02T01:15:00.000Z';
export const C1T_SHADOW_EFFECTIVE_DATE = '2026-11-02';

/** The policy identities the receipt pins. Every economic rule is bound to one of them. */
export const C1T_SHADOW_POLICY_IDS = Object.freeze({
  dividendTax: 'cn_a_share_individual_dividend_fifo_20_10_0_cash_basis.v1',
  stampDuty: 'cn_a_share_sell_stamp_10bps_then_5bps_20230828.v1',
  commission: 'cn_a_share_commission_5bps_min_10_cny_bilateral.v1',
  slippage: 'cn_a_share_directional_slippage_0bps_shadow_baseline.v1',
  markPrice: 'raw_close_last_verified_for_halt.v1',
  calendarOpenBoundary: 'cn_exchange_month_end_decision_next_trading_day_raw_open.v1',
  execution: 'next_raw_open_no_same_bar_max_five_trading_day_retry.v1',
} as const);

/**
 * The frozen source identities.
 *
 * Every value is a hash of an ACCEPTED file or an accepted result. A drifted file changes
 * its hash, and the start-up check refuses before any fact is read.
 */
export const C1T_SHADOW_FROZEN_INPUTS = Object.freeze({
  c1tReadinessCandidateSealSha256: '7cc3a948036a79fc754cb9caca6de13d3c7480c4ec7759b30723a35d1c9cb5bb',
  c1tReadinessAcceptanceSha256: '3ac65f65a48cf4013a2a37123b31d4d4dd68073c30b27070c5672be6a0939ee9',
  c1ResultSha256: 'fc643e0ce7bfc6914ee456f008bce61bac241cca54ad0c610529952e7721c079',
  selectorTargetSurfaceSha256: '987fa0fd9ec87535240eb8c15a675bb4699a685b81cc135439cad5a8043c5617',
  c1tContractsSourceSha256: 'c53632e8d93d0fa673e23e4b1fcf7cc28de417719c109ec22b46aba724d9d24c',
  c1tPlanSourceSha256: 'b4c3dd208ba3d60fa4ab372569ab5c84c9d20f02506d9181feb7b03f9e3a089a',
  u3StateMachineSourceSha256: 'f9a4798de6998876bab31b7b252956f7b11a11f1cfa30d9d49ed7a49b7fc6646',
  gate5AcceptedSealSha256: 'e0f26fdb166d4cb0159022b6c357abae83eec6c876e7030cf58d32f5dea20564',
  gate6AcceptedSealSha256: 'f4d94f5a2775f9dfa86cf75e8a31c974aa460b982125e26a9f63072a7ea56483',
  gate6AcceptedP4LedgerSourceSha256: '407aa47179354f847cd19cd9fc3488d2954499475ebf347fb9ef7dde755ccc82',
  workingP4LedgerCompatibilitySourceSha256: '610644d1e33cc23ce6497fa018f46ad9af1324e75c88dfc53d2f6732c83c75c1',
  performancePolicySourceSha256: 'eb29a65c93e75d6e9924e42f912d8cb14522a1519b9f5cf2f1de54d736ee0229',
  gate5Sources: Object.freeze({
    'ledger/journal.ts': '476fea3bfa3310f6238dde2aa6b7583571c54a20a8dfe94987ee050fb4542d58',
    'ledger/orders.ts': '301aefd23f9d6fbed967ff55193c19e5377a81154eda3c8b9804263ed1de6092',
    'ledger/fills.ts': 'c9f6f73edefd2321d90f2af43bd34d5a1537eebca5488fa5213a4e390daa551c',
    'ledger/costs.ts': '63a24aaf4fc02d0a625a0964b8cc9fb4f5685704310b2c0a4b65c76b7dd722ec',
    'ledger/corporate-actions.ts': 'a8a63fa6cd89c98c15c1698ff8f567bfdf69d82bc0fe156d08edb9dfb74f4f8d',
    'ledger/scheduler.ts': '9eaae1fdb97c0654c89679023dcf23ea9854e5206146be821b14adcb6bbcbe50',
  }),
} as const);

/** The closed error codes of the operational shadow. */
export const C1T_SHADOW_ERROR_CODES = Object.freeze([
  'C1T_SHADOW_START_RECEIPT_INCOMPLETE',
  'C1T_SHADOW_IDENTITY_DRIFT',
  'C1T_SHADOW_POLICY_DRIFT',
  'C1T_SHADOW_INITIAL_EQUITY_INVALID',
  'C1T_SHADOW_OPENING_STATE_NOT_EMPTY',
  'C1T_SHADOW_PRODUCTION_BOUNDARY',
  'C1T_SHADOW_PATH_ALIAS',
  'C1T_SHADOW_LINK_REFUSED',
  'C1T_SHADOW_GLOBAL_PRISMA_REFUSED',
  'C1T_SHADOW_NETWORK_NOT_ALLOWED',
  'C1T_SHADOW_NETWORK_REDIRECT_REFUSED',
  'C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED',
  'C1T_SHADOW_NETWORK_METHOD_REFUSED',
  'C1T_SHADOW_NETWORK_HOST_REFUSED',
  'C1T_SHADOW_NETWORK_PATH_REFUSED',
  'C1T_SHADOW_BAOSTOCK_VERSION_DRIFT',
  'C1T_SHADOW_BAOSTOCK_ENDPOINT_DRIFT',
  'C1T_SHADOW_FACT_AVAILABILITY_INVALID',
  'C1T_SHADOW_FACT_RETRIEVED_AFTER_RECEIPT',
  'C1T_SHADOW_ENVELOPE_NOT_PERSISTED',
  'C1T_SHADOW_ENVELOPE_AFTER_RECEIPT',
  'C1T_SHADOW_PREDICTION_LATE',
  'C1T_SHADOW_PREDICTION_EXISTS',
  'C1T_SHADOW_PREDICTION_INPUT_MISSING',
  'C1T_SHADOW_PREDICTION_CLOCK_FORBIDDEN',
  'C1T_SHADOW_REALIZATION_EXISTS',
  'C1T_SHADOW_REALIZATION_BEFORE_CLOSE',
  'C1T_SHADOW_FACTS_INCOMPLETE',
  'C1T_SHADOW_LEASE_LOST',
  'C1T_SHADOW_LEASE_TAKEN',
  'C1T_SHADOW_REVISION_DRIFT',
  'C1T_SHADOW_SESSION_NOT_QUALIFIED',
  'C1T_SHADOW_FORBIDDEN_CAPABILITY',
  'C1T_SHADOW_BREAKER_TRIGGERED',
  'C1T_SHADOW_CANONICAL_MISMATCH',
  'C1T_SHADOW_SCALE_SENSITIVITY_REFUSED',
  'C1T_SHADOW_START_NOT_VERIFIED',
  'C1T_SHADOW_RECEIPT_FIELD_DRIFT',
  'C1T_SHADOW_AUTHORITATIVE_ARTIFACT_DRIFT',
  'C1T_SHADOW_PLAN_NOT_CANONICAL',
  'C1T_SHADOW_ENVELOPE_CONFLICT',
  'C1T_SHADOW_LEASE_NOT_HELD',
  'C1T_SHADOW_LEASE_TOKEN_STALE',
  'C1T_SHADOW_REVISION_CONFLICT',
  'C1T_SHADOW_VERIFIER_NOT_INDEPENDENT',
  'C1T_SHADOW_NETWORK_PARAMETER_REFUSED',
  'C1T_SHADOW_NETWORK_IDENTITY_DRIFT',
  'C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED',
  'C1T_SHADOW_ORDER_CONSTRAINT_REFUSED',
] as const);

export type C1TShadowErrorCode = (typeof C1T_SHADOW_ERROR_CODES)[number];

export class C1TShadowError extends Error {
  constructor(public readonly code: C1TShadowErrorCode, message: string, public readonly detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'C1TShadowError';
  }
}

/** The closed provenance kinds of a fact or a session. */
export const C1T_PROVENANCE_KINDS = Object.freeze([
  'forward',
  'historical',
  'bootstrap',
  'unknown',
] as const);
export type C1TProvenance = (typeof C1T_PROVENANCE_KINDS)[number];

/** The closed session qualification states. */
export const C1T_SESSION_STATES = Object.freeze([
  'qualified',
  'not_qualified',
  'paused',
  'drift',
  'blocked_external',
] as const);
export type C1TSessionState = (typeof C1T_SESSION_STATES)[number];

/** The closed states of a modeled order. No external order is ever created. */
export const C1T_ORDER_STATES = Object.freeze([
  'intent',
  'submitted',
  'filled',
  'not_filled',
  'cancelled',
  'expired',
] as const);
export type C1TOrderState = (typeof C1T_ORDER_STATES)[number];

/** The closed breaker codes of the shadow controller. */
export const C1T_BREAKER_CODES = Object.freeze([
  'shadow_drawdown_above_5pct',
  'cumulative_return_below_minus_3pct',
  'two_consecutive_missing_snapshots',
  'cap_breach',
  'identity_drift',
  'lease_lost',
  'mutable_overwrite',
  'forbidden_capability',
  'non_deterministic_replay',
  'production_database_fallback',
] as const);
export type C1TBreakerCode = (typeof C1T_BREAKER_CODES)[number];

/** The number of qualified sessions the operational gate needs. */
export const C1T_MINIMUM_FORWARD_SESSIONS = 20 as const;
export const C1T_PREFERRED_FORWARD_SESSIONS = 40 as const;

/** The maximum number of trading days an unfilled intent may be retried. */
export const C1T_MAX_INTENT_RETRY_TRADING_DAYS = 5 as const;

/** The forbidden capabilities. They are false everywhere and are asserted, not assumed. */
export const C1T_FORBIDDEN_CAPABILITIES = Object.freeze([
  'canCreateOrder',
  'brokerWriteAllowed',
  'capitalAuthority',
  'productionDatabaseAllowed',
  'schedulerStartAllowed',
  'mcpAllowed',
  'externalOrderTransmission',
] as const);
export type C1TForbiddenCapability = (typeof C1T_FORBIDDEN_CAPABILITIES)[number];

/** The start-up receipt: everything the runtime binds before it reads a fact. */
export interface C1TShadowStartReceipt {
  readonly schemaVersion: 'dlv3.c1t-operational-shadow-receipt.v1';
  readonly stageId: typeof C1T_SHADOW_STAGE_ID;
  readonly attempt: typeof C1T_SHADOW_ATTEMPT;
  readonly runId: typeof C1T_SHADOW_RUN_ID;
  readonly contractVersion: typeof C1T_SHADOW_CONTRACT_VERSION;
  readonly initialEquityFen: number;
  readonly openingStateCanonicalJson: string;
  readonly openingStateSha256: string;
  readonly historicalBaselineCny: number;
  readonly historicalSensitivityCny: number;
  readonly policyIds: typeof C1T_SHADOW_POLICY_IDS;
  readonly frozenInputs: typeof C1T_SHADOW_FROZEN_INPUTS;
  readonly clock: typeof C1T_SHADOW_CLOCK;
  readonly network: C1TShadowNetworkReceipt;
  readonly productionBoundary: C1TShadowProductionBoundary;
  readonly allowedComponents: readonly string[];
  readonly forbiddenActions: readonly string[];
  readonly budgets: { c0Remaining: number; r1Remaining: number; r2Allowed: boolean; formalCandidateBudget: number };
}

export interface C1TShadowHttpEndpoint {
  readonly provider: string;
  readonly scheme: 'https';
  readonly host: string;
  readonly path: string;
  readonly method: 'GET' | 'HEAD';
  readonly query: Readonly<Record<string, string | readonly string[]>>;
}

export interface C1TShadowNetworkReceipt {
  readonly credentialPolicy: 'public_free_no_credential';
  readonly redirectPolicy: 'deny';
  readonly timeoutSeconds: number;
  readonly retryCountPerRequest: number;
  readonly totalAttemptBudget: number;
  readonly maximumResponseBytesPerAttempt: number;
  readonly httpAllowlist: readonly C1TShadowHttpEndpoint[];
  readonly baostockSdkAllowlist: {
    readonly distribution: 'baostock';
    readonly pipVersion: '0.9.1';
    readonly moduleVersion: '00.9.10';
    readonly pythonSourceTreeDigest: string;
    readonly transport: 'tcp';
    readonly host: 'public-api.baostock.com';
    readonly port: 10030;
    readonly methods: readonly string[];
    readonly membershipDate: string;
    readonly calendarFrom: string;
    readonly calendarTo: string;
    readonly priceFrom: string;
    readonly priceTo: string;
    readonly adjustflag: '3';
    readonly frequency: 'd';
    readonly priceFields: string;
  };
}

export interface C1TShadowProductionBoundary {
  readonly canonicalRoot: string;
  readonly main: { readonly path: string; readonly device: number; readonly inode: number; readonly openAllowed: false };
  readonly wal: { readonly path: string; readonly state: string };
  readonly shm: { readonly path: string; readonly state: string };
  readonly writerLock: { readonly path: string; readonly device: number; readonly inode: number };
  readonly preservedWriterLock: { readonly path: string; readonly device: number; readonly inode: number };
  readonly openAllowed: false;
  readonly statOnlyGuardAllowed: true;
}

/**
 * The VERIFIED START: the capability every public entry point requires.
 *
 * It cannot be forged. It is issued by `assertStartReceipt` and registered in a
 * module-private registry; a caller that builds an object with the same shape is refused.
 * The CLI convention is therefore NOT the enforcement: the library is.
 */
export interface VerifiedStart {
  readonly stageId: typeof C1T_SHADOW_STAGE_ID;
  readonly attempt: typeof C1T_SHADOW_ATTEMPT;
  readonly runId: typeof C1T_SHADOW_RUN_ID;
  readonly contractVersion: typeof C1T_SHADOW_CONTRACT_VERSION;
  /** the ABSOLUTE candidate root: the only root the shadow may write into */
  readonly candidateRoot: string;
  /** the ABSOLUTE raw evidence root */
  readonly rawEvidenceRoot: string;
  readonly receipt: C1TShadowStartReceipt;
  /** the hashes of the authoritative artifacts that were READ and verified */
  readonly observedArtifactHashes: Readonly<Record<string, string>>;
  /** the hashes of the frozen source files that were READ and verified */
  readonly observedSourceHashes: Readonly<Record<string, string>>;
  /** the hash of the opening state that was verified */
  readonly observedOpeningStateSha256: string;
  /**
   * The SINGLE formal attempt-authority database of the provider boundary.
   *
   * It is discovered from the CHECKPOINT-ANCHORED authorization chain, never from a
   * caller: the store accepts it because the chain pinned it, not because a caller asked.
   */
  readonly authorityDatabasePath?: string;
  /** the candidate root of the provider boundary Stage: the disposable tests live there */
  readonly providerCandidateRoot?: string;
  /** the summary of the verified provider authorization chain */
  readonly providerAuthorization?: {
    readonly stageId: string;
    readonly attempt: string;
    readonly receiptSha256: string;
    readonly activationSha256: string;
    readonly observationSha256: string;
    readonly contractSha256: string;
    readonly budgetAuthorityId: string;
    readonly budgetTotal: number;
    readonly baselineConsumed: number;
    readonly maximumRemaining: number;
  };
}
