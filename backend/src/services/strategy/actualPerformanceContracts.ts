/**
 * Actual account performance — read-model contracts.
 *
 * Contract: FAMS mainline integration contract v1.1 section 6 (实仓投影与指标方法 v1).
 * This module is a pure type/constant surface: no I/O, no database, no research engine and
 * no Prisma. It must stay loadable inside the in-process read-only presentation host
 * without the main application entry.
 *
 * The actual chain never derives identity from a query string or a header. The caller
 * identity, the scope and the exact account/currency/basket grant are supplied by the host
 * application; a request can never grant itself access to an account.
 */

export const ACTUAL_PERFORMANCE_CONTRACT_VERSION = 'fams.mainline.actual-performance.v1';
export const ACTUAL_PERFORMANCE_SCHEMA_VERSION = 'fams.mainline.actual-performance.schema.v1';
/** Bumped whenever the metric method changes in a way that invalidates a cached payload. */
export const ACTUAL_PERFORMANCE_METHOD_VERSION = 'fams.mainline.actual-performance.twr.v1';
export const ACTUAL_PERFORMANCE_STAGE_ID = 'FAMS-MAINLINE-INTEGRATION-2026-11-23';

/** The single scope a principal must hold to read actual account performance. */
export const ACTUAL_PERFORMANCE_READ_SCOPE = 'actual-performance:read';

/** All actual timestamps are interpreted in this zone before they are normalised to UTC. */
export const ACTUAL_PERFORMANCE_TIMEZONE = 'Asia/Shanghai';

/** Amount tolerance for the same currency, in the account currency unit. */
export const ACTUAL_AMOUNT_TOLERANCE = 0.01;

/** Share/quantity tolerance. */
export const ACTUAL_QUANTITY_TOLERANCE = 1e-8;

/**
 * Metric status. `null` is never used for "missing": a metric is either available with a
 * value, or it carries a status and a reason.
 */
export type ActualMetricStatus = 'available' | 'insufficient' | 'not_applicable' | 'blocked';

export type ActualMetric<T = number> = {
  value: T | null;
  unit: string;
  status: ActualMetricStatus;
  reason: string | null;
};

export type ActualPerformanceErrorCode =
  | 'SCOPE_REQUIRED'
  | 'PRINCIPAL_REQUIRED'
  | 'GRANT_REQUIRED'
  | 'ACCOUNT_NOT_GRANTED'
  | 'CURRENCY_NOT_GRANTED'
  | 'READER_NOT_CONFIGURED'
  | 'SOURCE_UNAVAILABLE'
  | 'INVALID_RANGE'
  | 'INVALID_QUERY_PARAMETER'
  | 'CURRENCY_MISMATCH'
  | 'FACT_CONFLICT'
  | 'DOUBLE_ATTRIBUTION'
  | 'TRANSFER_UNPAIRED';

export class ActualPerformanceError extends Error {
  constructor(
    public readonly code: ActualPerformanceErrorCode,
    public readonly status: number,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'ActualPerformanceError';
  }
}

/* ------------------------------------------------------------------ facts */

export type ActualValuationKind = 'pre' | 'post';

/**
 * One account (or basket) valuation at an instant.
 *
 * `pre` is the value before the external flow at that instant is applied, `post` is the
 * value after it. The pair is what makes an exact time-weighted return verifiable.
 */
export type ActualValuation = {
  id: string;
  kind: ActualValuationKind;
  /** ISO 8601 instant with an explicit offset. Ordering is done on the UTC instant. */
  timestamp: string;
  /** Ordering hint for facts that share a timestamp. */
  sequence?: number;
  value: number;
  currency: string;
};

/** An external account flow: money entering or leaving the account as a whole. */
export type ActualExternalFlow = {
  id: string;
  timestamp: string;
  sequence?: number;
  /** Signed: deposits positive, withdrawals negative. */
  amount: number;
  currency: string;
  kind: 'deposit' | 'withdrawal';
};

/**
 * A basket (strategy account) valuation. `strategyKey === null` marks the unassigned /
 * cash / fee residual basket, which is always reported on its own line.
 */
export type ActualBasketValuation = {
  id: string;
  basketId: string;
  strategyKey: string | null;
  kind: ActualValuationKind;
  timestamp: string;
  sequence?: number;
  value: number;
  currency: string;
};

/**
 * A basket level flow.
 *
 * `external` flows are the account flows that belong to this basket. `transfer` flows are
 * basket-to-basket moves: they are never account external flows, and the out leg and the
 * in leg must be paired by one transfer id.
 */
export type ActualBasketFlow = {
  id: string;
  basketId: string;
  kind: 'external' | 'transfer';
  timestamp: string;
  sequence?: number;
  /** Signed into this basket. */
  amount: number;
  currency: string;
  transferId: string | null;
  direction: 'in' | 'out' | null;
  counterpartyBasketId: string | null;
  /** Optional share quantity moved by a transfer; validated against the source holdings. */
  quantity?: number;
  /** The instrument the transfer moves. Both legs of a transfer carry the same one. */
  symbol?: string;
};

export type ActualHolding = {
  id: string;
  basketId: string;
  strategyKey: string | null;
  symbol: string;
  quantity: number;
  timestamp: string;
  sequence?: number;
  currency: string;
};

/**
 * The time-effective attribution of a basket to a strategy.
 *
 * `share` is the effective fraction of the basket value that belongs to the strategy in the
 * interval [effectiveFrom, effectiveTo). Attribution is never back-filled with today's
 * labels.
 */
export type ActualAttribution = {
  id: string;
  basketId: string;
  strategyKey: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  share: number;
};

export type ActualEventKind =
  | 'order'
  | 'fill'
  | 'cancel'
  | 'settlement'
  | 'dividend'
  | 'fund_flow'
  | 'attribution';

export type ActualEvent = {
  id: string;
  kind: ActualEventKind;
  timestamp: string;
  sequence?: number;
  basketId: string | null;
  strategyKey: string | null;
  /**
   * `record_only` events are already contained in the snapshot and must never be booked a
   * second time. `snapshotIncludesExecution` semantics are preserved verbatim.
   */
  accounting: 'record_only' | 'booked';
  description: string;
  details: Record<string, unknown>;
};

/**
 * What the reader entry can prove about the facts it delivered.
 *
 * The contract does not accept "the source said so": either every fact carries its own
 * source identity and confirmation, or the projection says that it cannot prove it and
 * does not hand out a valid metric.
 */
export type ActualFactsProof = {
  /** The identity of the entry that produced the facts. */
  entryIdentity: string;
  /** True when every fact carries its own stable source identity. */
  perItemSourceIdentity: boolean;
  /** True when every fact is confirmed by the source. */
  confirmed: boolean;
  /** True when every external flow is settled. An unsettled flow is a receivable. */
  settled: boolean;
  /** True when the requested interval is covered completely by the source. */
  completeCoverage: boolean;
};

export type ActualSourceCompleteness = {
  status: 'complete' | 'partial' | 'insufficient';
  missing: string[];
  /** What the entry can prove. Without it the projection proves nothing. */
  proof?: ActualFactsProof;
};

export type ActualFactsSource = {
  type: 'actual';
  accountId: string;
  currency: string;
  /** The as-of instant of the source. It may not be later than the last confirmed fact. */
  asOf: string;
  sourceVersion: string;
  /** Stable identity of the immutable source the facts came from. */
  immutableSourceIdentity: string;
  completeness: ActualSourceCompleteness;
};

/**
 * The date boundary mapping of a source.
 *
 * A date in the URL is a request label. The source declares which exact post fact each
 * boundary uses, so the model never rewrites a fact timestamp to midnight and never
 * substitutes a neighbouring day.
 */
export type ActualEndpointMapping = {
  /** The post fact at the requested start. Null when the source has no such fact. */
  start: { instant: string; factId: string } | null;
  /** The post fact at the requested end. Null when the source has no such fact. */
  end: { instant: string; factId: string } | null;
};

export type ActualFactsBundle = {
  source: ActualFactsSource;
  /** The declared mapping of the requested date boundaries. */
  endpointMapping?: ActualEndpointMapping;
  valuations: ActualValuation[];
  externalFlows: ActualExternalFlow[];
  basketValuations: ActualBasketValuation[];
  basketFlows: ActualBasketFlow[];
  holdings: ActualHolding[];
  attributions: ActualAttribution[];
  events: ActualEvent[];
};

/* ----------------------------------------------------------------- reader */

export type ActualFactsRequest = {
  principalId: string;
  accountId: string;
  currency: string;
  /** Inclusive calendar date, `YYYY-MM-DD`, interpreted in ACTUAL_PERFORMANCE_TIMEZONE. */
  start: string;
  /** Inclusive calendar date, `YYYY-MM-DD`, interpreted in ACTUAL_PERFORMANCE_TIMEZONE. */
  end: string;
  basketId?: string;
  strategyKey?: string | null;
  signal?: AbortSignal;
};

/**
 * The only source of actual account facts.
 *
 * A reader is injected by the host. The product currently ships without one, so the normal
 * installation honestly reports that the source is unavailable instead of borrowing the
 * default user, a shadow portfolio or a synthetic fixture.
 */
export interface ApprovedActualFactsReader {
  readApprovedAccountFacts(request: ActualFactsRequest): Promise<ActualFactsBundle>;
}

/**
 * One granted detail scope.
 *
 * A detail scope is the exact pair of a basket and its strategy. `strategyKey: null` is
 * the granted unassigned basket; it never means "any strategy".
 */
export type ActualDetailScope = {
  basketId: string;
  strategyKey: string | null;
};

/**
 * A server-side grant. It is never issued by a request, a query parameter or a header.
 *
 * The grant binds the principal, the account, the currency, the account summary right and
 * the exact detail scopes. A grant of another principal never matches, and a detail scope
 * is only ever matched as a pair: the basket and its strategy are looked up together and
 * never in two independent lists.
 */
export type ActualGrant = {
  /** The principal this grant belongs to. */
  principalId: string;
  accountId: string;
  currency: string;
  /**
   * True when the account total may be read. The account endpoint always requires it: a
   * detail only grant does not open this endpoint.
   */
  accountSummary: boolean;
  /** The exact baskets and strategies that may be serialized. */
  detailScopes: readonly ActualDetailScope[];
  /**
   * The version of the grant. A changed or revoked grant must not hit an older cached
   * answer.
   */
  version: string;
};

/** True when the grant covers the exact basket and strategy pair. */
export function grantCoversDetail(grant: ActualGrant, basketId: string, strategyKey: string | null): boolean {
  return grant.detailScopes.some((scope) => scope.basketId === basketId && scope.strategyKey === strategyKey);
}

/* -------------------------------------------------------------- result model */

export type ActualSeriesSegmentStatus = 'available' | 'insufficient';

export type ActualSeriesSegment = {
  from: string;
  to: string;
  /** The time-weighted return of this segment; null when the segment is insufficient. */
  r: number | null;
  status: ActualSeriesSegmentStatus;
  reason: string | null;
  /** The signed external flow that closes this segment, if any. */
  flowAmount: number | null;
};

export type ActualNavPoint = {
  timestamp: string;
  value: number;
  /** True when the previous point and this point are not connected by a valid segment. */
  breakBefore: boolean;
};

export type ActualSeriesResult = {
  metrics: {
    periodPnl: ActualMetric;
    periodReturn: ActualMetric;
    maxDrawdown: ActualMetric;
    netExternalFlow: ActualMetric;
  };
  segments: ActualSeriesSegment[];
  navPoints: ActualNavPoint[];
  coverage: {
    declaredStart: string;
    declaredEnd: string;
    /** True when the valid series covers the whole declared interval without a break. */
    complete: boolean;
    observedStart: string | null;
    observedEnd: string | null;
    note: string;
  };
};

export type ActualHoldingRow = {
  holdingId: string;
  basketId: string;
  strategyKey: string | null;
  symbol: string;
  quantity: number;
  timestamp: string;
};

export type ActualEventRow = {
  eventId: string;
  kind: ActualEventKind;
  timestamp: string;
  basketId: string | null;
  strategyKey: string | null;
  accounting: 'record_only' | 'booked';
  description: string;
  details: Record<string, unknown>;
};

export type ActualContributionRow = {
  basketId: string;
  strategyKey: string | null;
  status: ActualMetricStatus;
  reason: string | null;
  startValue: number | null;
  endValue: number | null;
  periodPnl: ActualMetric;
  periodReturn: ActualMetric;
  netExternalFlow: number | null;
  netTransfer: number | null;
  holdings: ActualHoldingRow[];
  events: ActualEventRow[];
};

export type ActualAccountPerformance = {
  schemaVersion: string;
  contractVersion: string;
  methodVersion: string;
  stageId: string;
  generatedAt: string;
  source: {
    type: 'actual';
    accountId: string;
    currency: string;
    asOf: string;
    sourceVersion: string;
    immutableSourceIdentity: string;
    completeness: ActualSourceCompleteness;
  };
  scope: {
    accountId: string;
    currency: string;
    start: string;
    end: string;
    basketId: string | null;
    strategyKey: string | null;
    timezone: string;
  };
  series: ActualSeriesResult;
  contributions: ActualContributionRow[];
  /** The difference between the account result and the sum of the reported contributions. */
  reconciliation: {
    accountPeriodPnl: number | null;
    contributionSum: number | null;
    residual: number | null;
    status: ActualMetricStatus;
    reason: string | null;
    tolerance: number;
  };
  limitations: string[];
  blockers: string[];
  notices: string[];
  executionEligible: false;
  boundary: {
    manualPlanningAllowed: false;
    executionEligible: false;
    formalTradingUnlocked: false;
    autoTradeUnlocked: false;
    canCreateOrder: false;
    orderCreateAllowed: false;
  };
};

export const ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY = Object.freeze({
  manualPlanningAllowed: false,
  executionEligible: false,
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
});

/**
 * The capability answer. It never contains an account id, a fact or a balance: it only
 * states whether the actual read surface is configured and what is missing.
 */
export type ActualPerformanceCapabilities = {
  schemaVersion: string;
  contractVersion: string;
  methodVersion: string;
  stageId: string;
  generatedAt: string;
  supported: boolean;
  /** Why the actual read surface is not usable, in plain words. */
  status: 'supported' | 'source_unavailable' | 'no_grant';
  reason: string | null;
  missing: string[];
  /** The scope names the caller would need; never a grant itself. */
  requiredScope: string;
  boundary: typeof ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY;
};
