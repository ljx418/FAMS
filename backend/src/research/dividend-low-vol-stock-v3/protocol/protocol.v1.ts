/**
 * DLV3 protocol.v1 TS-side loader and runtime validator.
 *
 * Recursive strict validator with:
 *   - Unknown-key rejection at every depth;
 *   - Required-key presence;
 *   - Real-calendar-date checks (rejects silently-rolled-over dates);
 *   - Frozen value whitelist for every enumerable field (E01..E17 rule
 *     strings, buildEligibility, parameterNeighborhood, dataLevelGates,
 *     marketAndIndustrySlices, ledgerInvariants, attribution.comparisons,
 *     statusStates, errorCodes, etc.);
 *   - Duplicate rejection in statusStates / errorCodes / forbiddenBehaviors;
 *   - Final canonical-hash check: the validator REFUSES the input if its
 *     canonical SHA-256 differs from EXPECTED_FROZEN_PROTOCOL_HASH.
 *
 * canonicalJsonStringify() preserves arrays' order and sorts object keys at
 * every depth so:
 *   - any nested field change changes the hash;
 *   - any object key reorder keeps the hash stable;
 *   - array element order changes DO change the hash.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export type StrategyArmId = 'B0' | 'B1' | 'R0' | 'R1' | 'R2' | 'P0';
export type DataMode =
  | 'qfqTotalReturnProxy'
  | 'rawWithExplicitEvents'
  | 'officialIndexTotalReturn'
  | 'officialIndexPrice';
export type AssetClass =
  | 'cn_stock_a_share'
  | 'cn_etf'
  | 'cn_open_fund'
  | 'cn_index_csi_dividend_low_vol'
  | 'cn_index_csi300_total_return'
  | 'cn_index_price'
  | 'synthetic_fixture_only';
export type ExitImmediateRisk =
  | 'ST_or_delist_risk_with_reliable_history'
  | 'identity_or_corp_action_unsafe'
  | 'dividend_cancelled_or_abnormal_with_hard_filter_failed';
export type StatusState =
  | 'BLOCKED_DATA'
  | 'FAILED_CORRECTNESS'
  | 'FAILED_STRATEGY'
  | 'PASSED_RESEARCH'
  | 'ELIGIBLE_FOR_USER_REVIEW'
  | 'USER_APPROVED_TRADE_CANDIDATE'
  | 'PAPER_VALIDATED';
export type ErrorCode =
  | 'DLV3_DATA_BLOCKED'
  | 'DLV3_PIT_VIOLATION'
  | 'DLV3_LEDGER_MISMATCH'
  | 'DLV3_UNSUPPORTED_ACTION'
  | 'DLV3_PROVIDER_RATE_LIMIT'
  | 'DLV3_ARTIFACT_INVALID'
  | 'DLV3_PROMOTION_BLOCKED';
export type Currency = 'CNY';
export type BuySellSide = 'buy' | 'sell';
export type SlippageBaseline = 0 | 5 | 10 | 20;

export interface ProtocolV1 {
  schemaVersion: 'dividend_low_vol_stock_v3.protocol.v1';
  strategyId: 'dividend_low_vol_stock_v3';
  protocolVersion: 'dividend_low_vol_stock_v3.protocol.v1';
  frozenAt: string;
  frozenBy: string;
  status: 'pre_registered_research';
  autoTradeAllowed: false;
  brokerWriteAllowed: false;
  executionBoundary: {
    researchAllowed: true;
    backtestAllowed: true;
    planDraftAllowed: true;
    strategyRegistrationAllowed: false;
    brokerWriteAllowed: false;
    autoTradeAllowed: false;
    defaultFeatureFlag: false;
  };
  universe: {
    alias: 'A300';
    indexCode: string;
    providerFamily: string;
    membershipRule: string;
    forbidCurrentBackfill: true;
    assetClass: AssetClass;
  };
  windows: {
    warmup: { from: string; to: string };
    backtest: { from: string; to: string };
    holdout: { from: string; to: string };
  };
  capital: {
    primary: { currency: Currency; amount: number };
    sensitivity: Array<{ currency: Currency; amount: number }>;
  };
  benchmarks: Record<
    'B0' | 'B1',
    { id: string; assetClass: AssetClass; mode: DataMode; description: string }
  >;
  proxyBenchmarks: {
    P0: {
      id: string;
      assetClass: AssetClass;
      symbol: string;
      mode: DataMode;
      description: string;
    };
  };
  strategyArms: Record<StrategyArmId, string>;
  dataModeConstraints: {
    default: DataMode;
    forbidQfqPlusExplicitCashDividend: true;
    rejectionOnViolation: 'fail_closed';
    allowInternalBenchmarkTotalReturn: DataMode;
  };
  costModel: {
    commission: {
      formula: string;
      feeRateBps: number;
      minCommissionCny: number;
      appliesTo: BuySellSide[];
      currency: Currency;
    };
    stampDuty: {
      appliesTo: BuySellSide[];
      assetClassSpecific: Record<string, { rateBps: number }>;
      fallbackRateBps: number;
    };
    slippageBps: { baseline: SlippageBaseline; stressLevels: SlippageBaseline[] };
    dividendTaxPolicy: {
      stageStatus: string;
      defaultForSyntheticFixture: Record<string, { ratePct: number; holdingPeriodBucket: string }>;
    };
  };
  lotConstraints: Record<
    string,
    { lotSize: number; rounding: string; allowZeroOnLiquidation?: boolean }
  >;
  executionTiming: {
    monthlyDecisionAt: string;
    dailySignalAt: string;
    allExecutionsAt: string;
    forbidSameBarExecution: true;
    forbidLookAheadRead: true;
    noExecutionOnHaltOrLimit: true;
    maxUnfilledDelayBars: number;
  };
  pitPolicy: {
    asOfQueryRequired: true;
    fieldAvailableAtRule: string;
    historyBackfillOfCurrentConstituentsForbidden: true;
    futureAnnouncementForbidden: true;
    missingFieldDefaultBehavior: 'fail_closed';
  };
  eligibilityHardFilters: Array<{ id: string; rule: string; severity: 'block' }>;
  missingFieldPolicy: { defaultBehavior: 'data_insufficient'; notPassed: 'explicit_block' };
  rankingAndAllocation: {
    scoreFunction: string;
    maxConstituents: number;
    maxSingleStockWeight: number;
    maxIndustryWeight: number;
    insufficientConstituentsPolicy: string;
    postLotAndCashConstraintExecution: true;
    reportTargetAndActualWeights: true;
  };
  build: {
    trigger: string;
    phases: Array<{ phase: string; targetWeightFraction: number; additionalGates: string[] }>;
    noPriceLowOnlyRule: string;
    recheckGatesPerPhase: string[];
  };
  buildEligibility: Record<string, boolean | number>;
  coreSatellite: {
    coreWeightOfCompletedTarget: number;
    satelliteWeightOfCompletedTarget: number;
    coreDoesNotParticipateInBollingerSell: true;
    satellite: {
      type: 'bollingerPercentB';
      lookback: number;
      standardDeviations: number;
      buyPercentBThreshold: number;
      sellPercentBThreshold: number;
      maxUnfilledDelayBars: number;
      satelliteCannotUseSeparateCash: true;
      satelliteCannotBorrowCoreQuantity: true;
      satelliteEmptySellNoTrade: true;
      satelliteFullBuyNoTrade: true;
    };
  };
  exit: {
    immediateRisk: ExitImmediateRisk[];
    monthlyFundamental: {
      rule: string;
      executionAt: string;
      recordFirstFailConfirmFailSubmitFillDates: true;
    };
    notConsideredExit: string[];
    endOfPeriod: { default: 'MTM_no_liquidation'; liquidationRequiresExplicitFlag: true };
  };
  feeAndExecution: {
    buyLotRounding: string;
    sellLotRounding: string;
    tPlusOneEnforced: true;
    negativeCashForbidden: true;
    shortSellingForbidden: true;
    marginForbidden: true;
    futureCashForbidden: true;
  };
  economicCost: {
    externalRecoveryFormula: string;
    economicRemainingCostFormula: string;
    recoveryRatioFormula: string;
    coreSellPrincipalNotCountedAsRecovery: true;
    zeroCostRequiresExternalPrincipalRecoveredToZero: true;
    zeroCostRequiresCoreHoldingRetained: true;
  };
  weeklyStartSensitivity: {
    rule: string;
    effectiveMinimumDays: number;
    shortStartsReportedSeparately: true;
    lossOrZeroFillStartsNotRemoved: true;
  };
  parameterNeighborhood: Record<string, number[]>;
  marketAndIndustrySlices: Record<string, unknown>;
  attribution: {
    comparisons: string[];
    sameDataVersionAndFeeModelRequired: true;
  };
  forbiddenBehaviors: string[];
  dataLevelGates: Record<'L0' | 'L1' | 'L2', Record<string, unknown>>;
  coverageThresholdsL2: Record<string, number | string | boolean>;
  ledgerInvariants: Record<string, unknown>;
  statusStates: StatusState[];
  errorCodes: ErrorCode[];
}

// ---------------- SchemaError -------------------------------------------

export class SchemaError extends Error {
  public readonly fieldPath: string;
  public readonly reason: string;
  constructor(fieldPath: string, reason: string) {
    super(`protocol.v1 invalid at ${fieldPath}: ${reason}`);
    this.name = 'SchemaError';
    this.fieldPath = fieldPath;
    this.reason = reason;
  }
}

// ---------------- Strict recursive validator ---------------------------

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const ARM_IDS: StrategyArmId[] = ['B0', 'B1', 'R0', 'R1', 'R2', 'P0'];
const ASSET_CLASSES: AssetClass[] = [
  'cn_stock_a_share',
  'cn_etf',
  'cn_open_fund',
  'cn_index_csi_dividend_low_vol',
  'cn_index_csi300_total_return',
  'cn_index_price',
  'synthetic_fixture_only',
];
const DATA_MODES: DataMode[] = [
  'qfqTotalReturnProxy',
  'rawWithExplicitEvents',
  'officialIndexTotalReturn',
  'officialIndexPrice',
];
const EXIT_IMMEDIATE: ExitImmediateRisk[] = [
  'ST_or_delist_risk_with_reliable_history',
  'identity_or_corp_action_unsafe',
  'dividend_cancelled_or_abnormal_with_hard_filter_failed',
];
const STATUS_STATES: StatusState[] = [
  'BLOCKED_DATA',
  'FAILED_CORRECTNESS',
  'FAILED_STRATEGY',
  'PASSED_RESEARCH',
  'ELIGIBLE_FOR_USER_REVIEW',
  'USER_APPROVED_TRADE_CANDIDATE',
  'PAPER_VALIDATED',
];
const ERROR_CODES: ErrorCode[] = [
  'DLV3_DATA_BLOCKED',
  'DLV3_PIT_VIOLATION',
  'DLV3_LEDGER_MISMATCH',
  'DLV3_UNSUPPORTED_ACTION',
  'DLV3_PROVIDER_RATE_LIMIT',
  'DLV3_ARTIFACT_INVALID',
  'DLV3_PROMOTION_BLOCKED',
];
const CURRENCIES: Currency[] = ['CNY'];
const BUY_SELL: BuySellSide[] = ['buy', 'sell'];
const SLIPPAGE_BASELINES: SlippageBaseline[] = [0, 5, 10, 20];

const REQUIRED_FORBIDDEN_BEHAVIORS = [
  'current_constituents_backfilling_history',
  'future_announcement_reuse',
  'qfq_plus_explicit_cash_dividend_double_counting',
  'same_bar_signal_and_execution',
  'selling_principal_counted_as_recovery',
  'missing_data_silently_treated_as_zero',
  'removing_failed_start_dates_or_windows',
  'tuning_against_final_holdout',
  'overwriting_v2_artifacts',
  'generating_or_sending_live_broker_orders',
  'selling_on_limit_down_or_halt_day',
];

// Hard-frozen E01..E17 rule strings (whitelist).
const EXPECTED_HARD_FILTER_RULES: Readonly<Record<string, string>> = {
  E01: 'membership_at_decision_in_csi300',
  E02: 'asset_class_cn_stock_a_share_with_complete_identity',
  E03: 'not_ST_not_suspended_not_delisted',
  E04: 'listed_at_least_3_years',
  E05: 'consecutive_cash_dividend_years >= 3',
  E06: 'ttm_dividend_yield >= 0.04',
  E07: 'avg_3y_dividend_yield >= 0.035',
  E08: 'industry_leader_score >= 75 and not_seed_label_backfill',
  E09: 'avg_60d_turnover_cny >= 50000000',
  E10: 'total_market_cap_cny >= 10000000000',
  E11: 'payout_ratio in [0.20, 0.80] for general; [0.20, 0.90] for bank/insurance/utility/highway/power',
  E12: 'dps_3y_growth_not_negative',
  E13: 'non_financial_ocf_to_net_income >= 0.8',
  E14: 'max_drawdown_250d <= 0.35',
  E15: 'max_drawdown_60d <= 0.18',
  E16: 'low_vol_score >= 60',
  E17: 'evidence_quality_score >= 50',
};

const EXPECTED_BUILD_ELIGIBILITY: Readonly<Record<string, boolean | number>> = {
  'dividendYieldPercentile3y >= 75': true,
  'valuationScore >= 70': true,
  'dividendQualityScore >= 70': true,
  'lowVolScore >= 65': true,
  'lowZoneScore >= 70': true,
};

const EXPECTED_PARAMETER_NEIGHBORHOOD: Readonly<Record<string, readonly number[]>> = {
  ttmDividendYieldPct: [3.5, 4.0, 4.5],
  avg3yDividendYieldPct: [3.0, 3.5, 4.0],
  coreRatioPct: [60, 70, 80],
  bollingerSellThreshold: [0.5, 0.55, 0.6],
  slippageBps: [0, 5, 10, 20],
};

const EXPECTED_MARKET_SLICES: Readonly<Record<string, unknown>> = {
  regimes: ['rising', 'falling', 'sideways'],
  volatilityBuckets: ['high_vol', 'low_vol'],
  yearAndQuarter: true,
  industry: true,
  marketCapBuckets: true,
  liquidityBuckets: true,
  excludeTopContributor: 'report_without_top_profit_stock_required',
};

const EXPECTED_DATA_LEVEL_GATES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  L0: { sample: 50, years: 3, purpose: 'engine_smoke', tradeEligible: false },
  L1: { universe: 'csi300_historical', years: 3, purpose: 'mechanism_prevalidation', tradeEligible: false },
  L2: { universe: 'csi300_historical', years: 5, warmupYears: 3, purpose: 'formal_research', tradeEligible: 'requires_full_gates' },
};

const EXPECTED_LEDGER_INVARIANTS: Readonly<Record<string, unknown>> = {
  totalEquityEquals: 'cashAvailable + cashReceivable + sum(positionMarketValue)',
  totalQuantityEquals: 'coreQuantity + satelliteQuantity',
  cashAvailableGteZero: true,
  allQuantitiesGteZero: true,
  sellQuantityLteSellableQuantity: true,
  dailyInternalToleranceCny: 0.01,
};

const EXPECTED_ATTRIBUTION_COMPARISONS: readonly string[] = [
  'R0_vs_B0 -> selection_alpha',
  'R0_vs_B1 -> selection_alpha_vs_dividend_low_vol',
  'R1_vs_R0 -> phased_entry_contribution',
  'R2_vs_R1 -> satellite_contribution',
  'raw_price_plus_cash -> dividend_vs_capital_gain',
  'before_fee_vs_after_fee -> cost_impact',
];

function isRealIsoDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

function isRealIsoDateTime(s: string): boolean {
  if (!ISO_DATETIME_RE.test(s)) return false;
  return !Number.isNaN(Date.parse(s));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fail(path: string, reason: string): never {
  throw new SchemaError(path, reason);
}

function asObj(v: unknown, path: string): Record<string, any> {
  if (!isPlainObject(v)) fail(path, 'expected object');
  return v as Record<string, any>;
}

function expectKeys(
  obj: Record<string, any>,
  path: string,
  required: string[],
  allowed: string[],
): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) {
      fail(path, `unknown key '${k}' (allowed: ${allowed.join(', ')})`);
    }
  }
  for (const k of required) {
    if (!(k in obj)) fail(path, `missing required key '${k}'`);
  }
}

function expectType(
  v: unknown,
  path: string,
  t: 'string' | 'number' | 'boolean' | 'object',
): void {
  if (t === 'object') {
    if (!isPlainObject(v)) fail(path, `expected object, got ${typeof v}`);
    return;
  }
  if (typeof v !== t) fail(path, `expected ${t}, got ${typeof v}`);
}

function expectEnum<T extends string | number>(
  v: unknown,
  path: string,
  options: readonly T[],
): asserts v is T {
  if (!(options as readonly unknown[]).includes(v)) {
    fail(path, `expected one of [${options.join(', ')}], got ${String(v)}`);
  }
}

function expectFiniteNumber(v: unknown, path: string): asserts v is number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    fail(path, `expected finite number, got ${String(v)}`);
  }
}

function expectInt(v: unknown, path: string): asserts v is number {
  expectFiniteNumber(v, path);
  if (!Number.isInteger(v)) fail(path, `expected integer, got ${String(v)}`);
}

function expectNonNegNumber(v: unknown, path: string): asserts v is number {
  expectFiniteNumber(v, path);
  if (v < 0) fail(path, `expected >= 0, got ${v}`);
}

function expectPosNumber(v: unknown, path: string): asserts v is number {
  expectFiniteNumber(v, path);
  if (v <= 0) fail(path, `expected > 0, got ${v}`);
}

function expectInRange(v: number, path: string, min: number, max: number): void {
  if (v < min || v > max) fail(path, `expected in [${min},${max}], got ${v}`);
}

function expectArrayOfStrings(v: unknown, path: string): asserts v is string[] {
  if (!Array.isArray(v)) fail(path, `expected array of strings, got ${typeof v}`);
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== 'string') fail(`${path}[${i}]`, `expected string, got ${typeof v[i]}`);
  }
}

function expectArrayOfNumbers(v: unknown, path: string): asserts v is number[] {
  if (!Array.isArray(v)) fail(path, `expected array of numbers, got ${typeof v}`);
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== 'number' || !Number.isFinite(v[i])) {
      fail(`${path}[${i}]`, `expected finite number, got ${String(v[i])}`);
    }
  }
}

function expectIsoDate(v: unknown, path: string): asserts v is string {
  if (typeof v !== 'string' || !isRealIsoDate(v)) {
    fail(path, `expected real ISO date YYYY-MM-DD, got ${String(v)}`);
  }
}

function expectIsoDateTime(v: unknown, path: string): asserts v is string {
  if (typeof v !== 'string' || !isRealIsoDateTime(v)) {
    fail(path, `expected real ISO-8601 datetime, got ${String(v)}`);
  }
}

function expectFrozenString(v: unknown, path: string, expected: string): void {
  if (typeof v !== 'string' || v !== expected) {
    fail(path, `expected frozen string '${expected}', got ${String(v)}`);
  }
}

function expectFrozenBoolean(v: unknown, path: string, expected: boolean): void {
  if (v !== expected) fail(path, `expected frozen boolean ${expected}, got ${String(v)}`);
}

function expectFrozenNumber(v: unknown, path: string, expected: number, eps = 1e-9): void {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v - expected) > eps) {
    fail(path, `expected frozen number ${expected}, got ${String(v)}`);
  }
}

function expectDeepEqualFrozen(
  actual: unknown,
  expected: unknown,
  path: string,
): void {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      fail(path, `expected frozen array length ${expected.length}, got ${Array.isArray(actual) ? actual.length : typeof actual}`);
    }
    for (let i = 0; i < expected.length; i++) {
      expectDeepEqualFrozen(actual[i], (expected as unknown[])[i], `${path}[${i}]`);
    }
    return;
  }
  if (expected && typeof expected === 'object') {
    const a = asObj(actual, path);
    const e = expected as Record<string, unknown>;
    const aKeys = Object.keys(a).sort();
    const eKeys = Object.keys(e).sort();
    if (aKeys.length !== eKeys.length) {
      fail(path, `expected frozen object with ${eKeys.length} keys, got ${aKeys.length}`);
    }
    for (const k of eKeys) {
      if (!aKeys.includes(k)) fail(path, `expected frozen key '${k}'`);
      expectDeepEqualFrozen(a[k], e[k], `${path}.${k}`);
    }
    return;
  }
  // primitive
  if (typeof expected === 'string') {
    expectFrozenString(actual, path, expected);
    return;
  }
  if (typeof expected === 'boolean') {
    expectFrozenBoolean(actual, path, expected);
    return;
  }
  if (typeof expected === 'number') {
    expectFrozenNumber(actual, path, expected);
    return;
  }
  fail(path, `frozen value type not handled: ${typeof expected}`);
}

// ---- The validator ---------------------------------------------------

const ROOT_KEYS = [
  'schemaVersion',
  'strategyId',
  'protocolVersion',
  'frozenAt',
  'frozenBy',
  'status',
  'autoTradeAllowed',
  'brokerWriteAllowed',
  'executionBoundary',
  'universe',
  'windows',
  'capital',
  'benchmarks',
  'proxyBenchmarks',
  'strategyArms',
  'dataModeConstraints',
  'costModel',
  'lotConstraints',
  'executionTiming',
  'pitPolicy',
  'eligibilityHardFilters',
  'missingFieldPolicy',
  'rankingAndAllocation',
  'build',
  'buildEligibility',
  'coreSatellite',
  'exit',
  'feeAndExecution',
  'economicCost',
  'weeklyStartSensitivity',
  'parameterNeighborhood',
  'marketAndIndustrySlices',
  'attribution',
  'forbiddenBehaviors',
  'dataLevelGates',
  'coverageThresholdsL2',
  'ledgerInvariants',
  'statusStates',
  'errorCodes',
] as const;

export function validateProtocolV1(input: unknown): asserts input is ProtocolV1 {
  if (!isPlainObject(input)) fail('<root>', 'expected object');
  expectKeys(input, '<root>', ROOT_KEYS as unknown as string[], ROOT_KEYS as unknown as string[]);

  if (input.schemaVersion !== 'dividend_low_vol_stock_v3.protocol.v1') {
    fail('schemaVersion', `expected dividend_low_vol_stock_v3.protocol.v1, got ${String(input.schemaVersion)}`);
  }
  if (input.strategyId !== 'dividend_low_vol_stock_v3') {
    fail('strategyId', `expected dividend_low_vol_stock_v3, got ${String(input.strategyId)}`);
  }
  if (input.protocolVersion !== 'dividend_low_vol_stock_v3.protocol.v1') {
    fail('protocolVersion', `expected dividend_low_vol_stock_v3.protocol.v1, got ${String(input.protocolVersion)}`);
  }
  expectIsoDateTime(input.frozenAt, 'frozenAt');
  expectType(input.frozenBy, 'frozenBy', 'string');
  if (input.status !== 'pre_registered_research') fail('status', `expected pre_registered_research`);
  if (input.autoTradeAllowed !== false) fail('autoTradeAllowed', 'must be false');
  if (input.brokerWriteAllowed !== false) fail('brokerWriteAllowed', 'must be false');

  // executionBoundary
  const eb = asObj(input.executionBoundary, 'executionBoundary');
  expectKeys(eb, 'executionBoundary', [
    'researchAllowed', 'backtestAllowed', 'planDraftAllowed',
    'strategyRegistrationAllowed', 'brokerWriteAllowed', 'autoTradeAllowed',
    'defaultFeatureFlag',
  ], [
    'researchAllowed', 'backtestAllowed', 'planDraftAllowed',
    'strategyRegistrationAllowed', 'brokerWriteAllowed', 'autoTradeAllowed',
    'defaultFeatureFlag',
  ]);
  if (eb.researchAllowed !== true) fail('executionBoundary.researchAllowed', 'must be true');
  if (eb.backtestAllowed !== true) fail('executionBoundary.backtestAllowed', 'must be true');
  if (eb.planDraftAllowed !== true) fail('executionBoundary.planDraftAllowed', 'must be true');
  if (eb.strategyRegistrationAllowed !== false) fail('executionBoundary.strategyRegistrationAllowed', 'must be false');
  if (eb.brokerWriteAllowed !== false) fail('executionBoundary.brokerWriteAllowed', 'must be false');
  if (eb.autoTradeAllowed !== false) fail('executionBoundary.autoTradeAllowed', 'must be false');
  if (eb.defaultFeatureFlag !== false) fail('executionBoundary.defaultFeatureFlag', 'must be false');

  // universe
  const u = asObj(input.universe, 'universe');
  expectKeys(u, 'universe',
    ['alias', 'indexCode', 'providerFamily', 'membershipRule', 'forbidCurrentBackfill', 'assetClass'],
    ['alias', 'indexCode', 'providerFamily', 'membershipRule', 'forbidCurrentBackfill', 'assetClass']);
  if (u.alias !== 'A300') fail('universe.alias', `must be A300, got ${String(u.alias)}`);
  expectType(u.indexCode, 'universe.indexCode', 'string');
  expectType(u.providerFamily, 'universe.providerFamily', 'string');
  expectType(u.membershipRule, 'universe.membershipRule', 'string');
  if (u.forbidCurrentBackfill !== true) fail('universe.forbidCurrentBackfill', 'must be true');
  expectEnum(u.assetClass, 'universe.assetClass', ASSET_CLASSES);

  // windows
  const w = asObj(input.windows, 'windows');
  expectKeys(w, 'windows', ['warmup', 'backtest', 'holdout'], ['warmup', 'backtest', 'holdout']);
  for (const k of ['warmup', 'backtest', 'holdout'] as const) {
    const wk = asObj(w[k], `windows.${k}`);
    expectKeys(wk, `windows.${k}`, ['from', 'to'], ['from', 'to']);
    expectIsoDate(wk.from, `windows.${k}.from`);
    expectIsoDate(wk.to, `windows.${k}.to`);
    if (wk.from > wk.to) fail(`windows.${k}`, `from > to`);
  }
  if (!(w.warmup.to < w.backtest.from)) fail('windows', 'warmup.to must be strictly before backtest.from');
  if (!(w.backtest.from <= w.holdout.from && w.holdout.to <= w.backtest.to))
    fail('windows', 'holdout window must be a subset of backtest window');
  if (!(w.backtest.from === '2021-10-01' && w.backtest.to === '2026-09-30'))
    fail('windows.backtest', 'must be 2021-10-01..2026-09-30');
  if (!(w.warmup.from === '2018-01-01' && w.warmup.to === '2021-09-30'))
    fail('windows.warmup', 'must be 2018-01-01..2021-09-30');
  if (!(w.holdout.from === '2025-10-01' && w.holdout.to === '2026-09-30'))
    fail('windows.holdout', 'must be 2025-10-01..2026-09-30');

  // capital
  const cap = asObj(input.capital, 'capital');
  expectKeys(cap, 'capital', ['primary', 'sensitivity'], ['primary', 'sensitivity']);
  const primary = asObj(cap.primary, 'capital.primary');
  expectKeys(primary, 'capital.primary', ['currency', 'amount'], ['currency', 'amount']);
  expectEnum(primary.currency, 'capital.primary.currency', CURRENCIES);
  expectPosNumber(primary.amount, 'capital.primary.amount');
  if (primary.amount !== 300000) fail('capital.primary.amount', 'must be 300000 CNY (frozen)');
  const sens = cap.sensitivity;
  if (!Array.isArray(sens) || sens.length !== 3) fail('capital.sensitivity', 'must be 3 entries');
  const expectedSensitivityAmounts = [100000, 500000, 1000000];
  for (let i = 0; i < sens.length; i++) {
    const e = asObj(sens[i], `capital.sensitivity[${i}]`);
    expectKeys(e, `capital.sensitivity[${i}]`, ['currency', 'amount'], ['currency', 'amount']);
    expectEnum(e.currency, `capital.sensitivity[${i}].currency`, CURRENCIES);
    expectPosNumber(e.amount, `capital.sensitivity[${i}].amount`);
    if (e.amount !== expectedSensitivityAmounts[i])
      fail(`capital.sensitivity[${i}].amount`, `must be ${expectedSensitivityAmounts[i]} CNY (frozen)`);
  }

  // benchmarks
  const benches = asObj(input.benchmarks, 'benchmarks');
  expectKeys(benches, 'benchmarks', ['B0', 'B1'], ['B0', 'B1']);
  for (const k of ['B0', 'B1'] as const) {
    const b = asObj(benches[k], `benchmarks.${k}`);
    expectKeys(b, `benchmarks.${k}`,
      ['id', 'assetClass', 'mode', 'description'],
      ['id', 'assetClass', 'mode', 'description']);
    expectType(b.id, `benchmarks.${k}.id`, 'string');
    expectEnum(b.assetClass, `benchmarks.${k}.assetClass`, ASSET_CLASSES);
    expectEnum(b.mode, `benchmarks.${k}.mode`, DATA_MODES);
    expectType(b.description, `benchmarks.${k}.description`, 'string');
  }

  // proxyBenchmarks
  const px = asObj(input.proxyBenchmarks, 'proxyBenchmarks');
  expectKeys(px, 'proxyBenchmarks', ['P0'], ['P0']);
  const p0 = asObj(px.P0, 'proxyBenchmarks.P0');
  expectKeys(p0, 'proxyBenchmarks.P0',
    ['id', 'assetClass', 'symbol', 'mode', 'description'],
    ['id', 'assetClass', 'symbol', 'mode', 'description']);
  expectType(p0.id, 'proxyBenchmarks.P0.id', 'string');
  expectEnum(p0.assetClass, 'proxyBenchmarks.P0.assetClass', ASSET_CLASSES);
  expectType(p0.symbol, 'proxyBenchmarks.P0.symbol', 'string');
  expectEnum(p0.mode, 'proxyBenchmarks.P0.mode', DATA_MODES);
  expectType(p0.description, 'proxyBenchmarks.P0.description', 'string');

  // strategyArms
  const arms = asObj(input.strategyArms, 'strategyArms');
  expectKeys(arms, 'strategyArms', ['B0', 'B1', 'R0', 'R1', 'R2', 'P0'], ['B0', 'B1', 'R0', 'R1', 'R2', 'P0']);
  for (const id of ARM_IDS) {
    if (typeof arms[id] !== 'string') fail(`strategyArms.${id}`, 'must be string');
  }

  // dataModeConstraints
  const dmc = asObj(input.dataModeConstraints, 'dataModeConstraints');
  expectKeys(dmc, 'dataModeConstraints',
    ['default', 'forbidQfqPlusExplicitCashDividend', 'rejectionOnViolation', 'allowInternalBenchmarkTotalReturn'],
    ['default', 'forbidQfqPlusExplicitCashDividend', 'rejectionOnViolation', 'allowInternalBenchmarkTotalReturn']);
  expectEnum(dmc.default, 'dataModeConstraints.default', DATA_MODES);
  if (dmc.forbidQfqPlusExplicitCashDividend !== true)
    fail('dataModeConstraints.forbidQfqPlusExplicitCashDividend', 'must be true');
  if (dmc.rejectionOnViolation !== 'fail_closed')
    fail('dataModeConstraints.rejectionOnViolation', 'must be fail_closed');
  expectEnum(dmc.allowInternalBenchmarkTotalReturn, 'dataModeConstraints.allowInternalBenchmarkTotalReturn', DATA_MODES);

  // costModel
  const cm = asObj(input.costModel, 'costModel');
  expectKeys(cm, 'costModel', ['commission', 'stampDuty', 'slippageBps', 'dividendTaxPolicy'],
    ['commission', 'stampDuty', 'slippageBps', 'dividendTaxPolicy']);
  const comm = asObj(cm.commission, 'costModel.commission');
  expectKeys(comm, 'costModel.commission',
    ['formula', 'feeRateBps', 'minCommissionCny', 'appliesTo', 'currency'],
    ['formula', 'feeRateBps', 'minCommissionCny', 'appliesTo', 'currency']);
  expectFrozenString(comm.formula, 'costModel.commission.formula',
    'max(minCommission_cny, grossAmount * feeRate_bps / 10000)');
  expectNonNegNumber(comm.feeRateBps, 'costModel.commission.feeRateBps');
  expectInRange(comm.feeRateBps, 'costModel.commission.feeRateBps', 0, 1000);
  expectNonNegNumber(comm.minCommissionCny, 'costModel.commission.minCommissionCny');
  if (!Array.isArray(comm.appliesTo)) fail('costModel.commission.appliesTo', 'must be array');
  for (let i = 0; i < comm.appliesTo.length; i++) {
    expectEnum(comm.appliesTo[i], `costModel.commission.appliesTo[${i}]`, BUY_SELL);
  }
  expectEnum(comm.currency, 'costModel.commission.currency', CURRENCIES);
  if (comm.feeRateBps !== 5) fail('costModel.commission.feeRateBps', 'must be 5 (frozen)');
  if (comm.minCommissionCny !== 10) fail('costModel.commission.minCommissionCny', 'must be 10 (frozen)');

  const sd = asObj(cm.stampDuty, 'costModel.stampDuty');
  expectKeys(sd, 'costModel.stampDuty',
    ['appliesTo', 'assetClassSpecific', 'fallbackRateBps'],
    ['appliesTo', 'assetClassSpecific', 'fallbackRateBps']);
  if (!Array.isArray(sd.appliesTo)) fail('costModel.stampDuty.appliesTo', 'must be array');
  for (let i = 0; i < sd.appliesTo.length; i++) {
    expectEnum(sd.appliesTo[i], `costModel.stampDuty.appliesTo[${i}]`, BUY_SELL);
  }
  const ads = asObj(sd.assetClassSpecific, 'costModel.stampDuty.assetClassSpecific');
  for (const k of Object.keys(ads)) {
    const v = asObj(ads[k], `costModel.stampDuty.assetClassSpecific.${k}`);
    if (!('rateBps' in v)) fail(`costModel.stampDuty.assetClassSpecific.${k}`, 'must have rateBps');
    expectNonNegNumber(v.rateBps, `costModel.stampDuty.assetClassSpecific.${k}.rateBps`);
    expectInRange(v.rateBps, `costModel.stampDuty.assetClassSpecific.${k}.rateBps`, 0, 10000);
  }
  expectNonNegNumber(sd.fallbackRateBps, 'costModel.stampDuty.fallbackRateBps');
  expectInRange(sd.fallbackRateBps, 'costModel.stampDuty.fallbackRateBps', 0, 10000);
  if (sd.fallbackRateBps !== 5) fail('costModel.stampDuty.fallbackRateBps', 'must be 5 (frozen)');

  const slip = asObj(cm.slippageBps, 'costModel.slippageBps');
  expectKeys(slip, 'costModel.slippageBps', ['baseline', 'stressLevels'], ['baseline', 'stressLevels']);
  expectEnum(slip.baseline, 'costModel.slippageBps.baseline', SLIPPAGE_BASELINES);
  expectArrayOfNumbers(slip.stressLevels, 'costModel.slippageBps.stressLevels');
  if (!slip.stressLevels.includes(slip.baseline))
    fail('costModel.slippageBps', 'baseline must be in stressLevels');
  if (slip.stressLevels.length !== 4) fail('costModel.slippageBps.stressLevels', 'must be 4 entries');

  const dt = asObj(cm.dividendTaxPolicy, 'costModel.dividendTaxPolicy');
  expectKeys(dt, 'costModel.dividendTaxPolicy',
    ['stageStatus', 'defaultForSyntheticFixture'],
    ['stageStatus', 'defaultForSyntheticFixture']);
  expectType(dt.stageStatus, 'costModel.dividendTaxPolicy.stageStatus', 'string');
  asObj(dt.defaultForSyntheticFixture, 'costModel.dividendTaxPolicy.defaultForSyntheticFixture');

  // lotConstraints
  const lc = asObj(input.lotConstraints, 'lotConstraints');
  const aShare = asObj(lc.cn_stock_a_share, 'lotConstraints.cn_stock_a_share');
  expectKeys(aShare, 'lotConstraints.cn_stock_a_share',
    ['lotSize', 'rounding'],
    ['lotSize', 'rounding', 'allowZeroOnLiquidation']);
  expectInt(aShare.lotSize, 'lotConstraints.cn_stock_a_share.lotSize');
  if (aShare.lotSize !== 100) fail('lotConstraints.cn_stock_a_share.lotSize', 'must be 100 (frozen)');
  if (aShare.rounding !== 'down') fail('lotConstraints.cn_stock_a_share.rounding', 'must be down');

  // executionTiming
  const et = asObj(input.executionTiming, 'executionTiming');
  expectKeys(et, 'executionTiming',
    ['monthlyDecisionAt', 'dailySignalAt', 'allExecutionsAt',
     'forbidSameBarExecution', 'forbidLookAheadRead', 'noExecutionOnHaltOrLimit',
     'maxUnfilledDelayBars'],
    ['monthlyDecisionAt', 'dailySignalAt', 'allExecutionsAt',
     'forbidSameBarExecution', 'forbidLookAheadRead', 'noExecutionOnHaltOrLimit',
     'maxUnfilledDelayBars']);
  expectType(et.monthlyDecisionAt, 'executionTiming.monthlyDecisionAt', 'string');
  expectType(et.dailySignalAt, 'executionTiming.dailySignalAt', 'string');
  expectType(et.allExecutionsAt, 'executionTiming.allExecutionsAt', 'string');
  if (et.forbidSameBarExecution !== true) fail('executionTiming.forbidSameBarExecution', 'must be true');
  if (et.forbidLookAheadRead !== true) fail('executionTiming.forbidLookAheadRead', 'must be true');
  if (et.noExecutionOnHaltOrLimit !== true) fail('executionTiming.noExecutionOnHaltOrLimit', 'must be true');
  expectInt(et.maxUnfilledDelayBars, 'executionTiming.maxUnfilledDelayBars');
  expectInRange(et.maxUnfilledDelayBars, 'executionTiming.maxUnfilledDelayBars', 0, 60);

  // pitPolicy
  const pp = asObj(input.pitPolicy, 'pitPolicy');
  expectKeys(pp, 'pitPolicy',
    ['asOfQueryRequired', 'fieldAvailableAtRule',
     'historyBackfillOfCurrentConstituentsForbidden', 'futureAnnouncementForbidden',
     'missingFieldDefaultBehavior'],
    ['asOfQueryRequired', 'fieldAvailableAtRule',
     'historyBackfillOfCurrentConstituentsForbidden', 'futureAnnouncementForbidden',
     'missingFieldDefaultBehavior']);
  if (pp.asOfQueryRequired !== true) fail('pitPolicy.asOfQueryRequired', 'must be true');
  expectFrozenString(pp.fieldAvailableAtRule, 'pitPolicy.fieldAvailableAtRule',
    'availableAt <= decisionAt');
  if (pp.historyBackfillOfCurrentConstituentsForbidden !== true)
    fail('pitPolicy.historyBackfillOfCurrentConstituentsForbidden', 'must be true');
  if (pp.futureAnnouncementForbidden !== true) fail('pitPolicy.futureAnnouncementForbidden', 'must be true');
  if (pp.missingFieldDefaultBehavior !== 'fail_closed')
    fail('pitPolicy.missingFieldDefaultBehavior', 'must be fail_closed');

  // eligibilityHardFilters — count, per-rule whitelist, completeness
  const filters = input.eligibilityHardFilters;
  if (!Array.isArray(filters) || filters.length !== 17)
    fail('eligibilityHardFilters', 'must be exactly 17 entries (E01..E17)');
  const idRe = /^E(\d{2})$/;
  const seenFilterIds = new Set<number>();
  for (let i = 0; i < filters.length; i++) {
    const f = asObj(filters[i], `eligibilityHardFilters[${i}]`);
    expectKeys(f, `eligibilityHardFilters[${i}]`,
      ['id', 'rule', 'severity'],
      ['id', 'rule', 'severity']);
    if (typeof f.id !== 'string') fail(`eligibilityHardFilters[${i}].id`, 'must be string');
    const m = idRe.exec(f.id);
    if (!m) fail(`eligibilityHardFilters[${i}].id`, `must match E01..E17 (got ${f.id})`);
    const num = Number(m[1]);
    if (num < 1 || num > 17) fail(`eligibilityHardFilters[${i}].id`, `must be in E01..E17 (got ${f.id})`);
    if (seenFilterIds.has(num)) fail(`eligibilityHardFilters[${i}].id`, `duplicate E${m[1]} (forbidden)`);
    seenFilterIds.add(num);
    expectFrozenString(f.rule, `eligibilityHardFilters[${i}].rule`,
      EXPECTED_HARD_FILTER_RULES[f.id] ?? '?');
    if (f.severity !== 'block') fail(`eligibilityHardFilters[${i}].severity`, 'must be block');
  }
  for (let n = 1; n <= 17; n++) {
    if (!seenFilterIds.has(n)) fail('eligibilityHardFilters', `missing required filter E${String(n).padStart(2, '0')}`);
  }

  // missingFieldPolicy
  const mfp = asObj(input.missingFieldPolicy, 'missingFieldPolicy');
  expectKeys(mfp, 'missingFieldPolicy', ['defaultBehavior', 'notPassed'], ['defaultBehavior', 'notPassed']);
  if (mfp.defaultBehavior !== 'data_insufficient') fail('missingFieldPolicy.defaultBehavior', 'must be data_insufficient');
  if (mfp.notPassed !== 'explicit_block') fail('missingFieldPolicy.notPassed', 'must be explicit_block');

  // rankingAndAllocation
  const ra = asObj(input.rankingAndAllocation, 'rankingAndAllocation');
  expectKeys(ra, 'rankingAndAllocation',
    ['scoreFunction', 'maxConstituents', 'maxSingleStockWeight', 'maxIndustryWeight',
     'insufficientConstituentsPolicy', 'postLotAndCashConstraintExecution', 'reportTargetAndActualWeights'],
    ['scoreFunction', 'maxConstituents', 'maxSingleStockWeight', 'maxIndustryWeight',
     'insufficientConstituentsPolicy', 'postLotAndCashConstraintExecution', 'reportTargetAndActualWeights']);
  expectFrozenString(ra.scoreFunction, 'rankingAndAllocation.scoreFunction',
    'evidenceAdjustedScore_v3_pit');
  expectInt(ra.maxConstituents, 'rankingAndAllocation.maxConstituents');
  if (ra.maxConstituents !== 20) fail('rankingAndAllocation.maxConstituents', 'must be 20 (frozen)');
  expectInRange(ra.maxSingleStockWeight, 'rankingAndAllocation.maxSingleStockWeight', 0, 1);
  if (Math.abs(ra.maxSingleStockWeight - 0.05) > 1e-9)
    fail('rankingAndAllocation.maxSingleStockWeight', 'must be 0.05 (frozen)');
  expectInRange(ra.maxIndustryWeight, 'rankingAndAllocation.maxIndustryWeight', 0, 1);
  if (Math.abs(ra.maxIndustryWeight - 0.25) > 1e-9)
    fail('rankingAndAllocation.maxIndustryWeight', 'must be 0.25 (frozen)');
  if (ra.insufficientConstituentsPolicy !== 'keep_cash_no_substitute_fill')
    fail('rankingAndAllocation.insufficientConstituentsPolicy', 'must be keep_cash_no_substitute_fill');
  if (ra.postLotAndCashConstraintExecution !== true)
    fail('rankingAndAllocation.postLotAndCashConstraintExecution', 'must be true');
  if (ra.reportTargetAndActualWeights !== true)
    fail('rankingAndAllocation.reportTargetAndActualWeights', 'must be true');

  // build (3 phases 40/30/30)
  const b = asObj(input.build, 'build');
  expectKeys(b, 'build',
    ['trigger', 'phases', 'noPriceLowOnlyRule', 'recheckGatesPerPhase'],
    ['trigger', 'phases', 'noPriceLowOnlyRule', 'recheckGatesPerPhase']);
  expectFrozenString(b.trigger, 'build.trigger', 'first_valid_low_zone_signal');
  if (!Array.isArray(b.phases) || b.phases.length !== 3)
    fail('build.phases', 'must be 3 entries (build-1/build-2/build-3)');
  const expectedFractions = [0.4, 0.3, 0.3];
  for (let i = 0; i < b.phases.length; i++) {
    const p = asObj(b.phases[i], `build.phases[${i}]`);
    expectKeys(p, `build.phases[${i}]`,
      ['phase', 'targetWeightFraction', 'additionalGates'],
      ['phase', 'targetWeightFraction', 'additionalGates']);
    expectType(p.phase, `build.phases[${i}].phase`, 'string');
    if (Math.abs(p.targetWeightFraction - expectedFractions[i]) > 1e-9)
      fail(`build.phases[${i}]`, `targetWeightFraction must be ${expectedFractions[i]} (frozen)`);
    expectArrayOfStrings(p.additionalGates, `build.phases[${i}].additionalGates`);
  }
  expectFrozenString(b.noPriceLowOnlyRule, 'build.noPriceLowOnlyRule',
    'no_additional_build_on_new_low_without_reevaluating_all_gates');
  expectArrayOfStrings(b.recheckGatesPerPhase, 'build.recheckGatesPerPhase');

  // buildEligibility — fully frozen key/value map
  expectDeepEqualFrozen(input.buildEligibility, EXPECTED_BUILD_ELIGIBILITY, 'buildEligibility');

  // coreSatellite (70/30)
  const cs = asObj(input.coreSatellite, 'coreSatellite');
  expectKeys(cs, 'coreSatellite',
    ['coreWeightOfCompletedTarget', 'satelliteWeightOfCompletedTarget',
     'coreDoesNotParticipateInBollingerSell', 'satellite'],
    ['coreWeightOfCompletedTarget', 'satelliteWeightOfCompletedTarget',
     'coreDoesNotParticipateInBollingerSell', 'satellite']);
  if (Math.abs(cs.coreWeightOfCompletedTarget - 0.7) > 1e-9)
    fail('coreSatellite.coreWeightOfCompletedTarget', 'must be 0.70 (frozen)');
  if (Math.abs(cs.satelliteWeightOfCompletedTarget - 0.3) > 1e-9)
    fail('coreSatellite.satelliteWeightOfCompletedTarget', 'must be 0.30 (frozen)');
  if (cs.coreDoesNotParticipateInBollingerSell !== true)
    fail('coreSatellite.coreDoesNotParticipateInBollingerSell', 'must be true');
  const sat = asObj(cs.satellite, 'coreSatellite.satellite');
  expectKeys(sat, 'coreSatellite.satellite',
    ['type', 'lookback', 'standardDeviations', 'buyPercentBThreshold',
     'sellPercentBThreshold', 'maxUnfilledDelayBars',
     'satelliteCannotUseSeparateCash', 'satelliteCannotBorrowCoreQuantity',
     'satelliteEmptySellNoTrade', 'satelliteFullBuyNoTrade'],
    ['type', 'lookback', 'standardDeviations', 'buyPercentBThreshold',
     'sellPercentBThreshold', 'maxUnfilledDelayBars',
     'satelliteCannotUseSeparateCash', 'satelliteCannotBorrowCoreQuantity',
     'satelliteEmptySellNoTrade', 'satelliteFullBuyNoTrade']);
  if (sat.type !== 'bollingerPercentB') fail('coreSatellite.satellite.type', 'must be bollingerPercentB');
  expectInt(sat.lookback, 'coreSatellite.satellite.lookback');
  if (sat.lookback !== 20) fail('coreSatellite.satellite.lookback', 'must be 20 (frozen)');
  expectPosNumber(sat.standardDeviations, 'coreSatellite.satellite.standardDeviations');
  if (sat.standardDeviations !== 2) fail('coreSatellite.satellite.standardDeviations', 'must be 2 (frozen)');
  expectInRange(sat.buyPercentBThreshold, 'coreSatellite.satellite.buyPercentBThreshold', 0, 1);
  if (Math.abs(sat.buyPercentBThreshold - 0.05) > 1e-9)
    fail('coreSatellite.satellite.buyPercentBThreshold', 'must be 0.05 (frozen)');
  expectInRange(sat.sellPercentBThreshold, 'coreSatellite.satellite.sellPercentBThreshold', 0, 1);
  if (Math.abs(sat.sellPercentBThreshold - 0.55) > 1e-9)
    fail('coreSatellite.satellite.sellPercentBThreshold', 'must be 0.55 (frozen)');
  expectInt(sat.maxUnfilledDelayBars, 'coreSatellite.satellite.maxUnfilledDelayBars');
  if (sat.satelliteCannotUseSeparateCash !== true) fail('coreSatellite.satellite.satelliteCannotUseSeparateCash', 'must be true');
  if (sat.satelliteCannotBorrowCoreQuantity !== true) fail('coreSatellite.satellite.satelliteCannotBorrowCoreQuantity', 'must be true');
  if (sat.satelliteEmptySellNoTrade !== true) fail('coreSatellite.satellite.satelliteEmptySellNoTrade', 'must be true');
  if (sat.satelliteFullBuyNoTrade !== true) fail('coreSatellite.satellite.satelliteFullBuyNoTrade', 'must be true');

  // exit
  const ex = asObj(input.exit, 'exit');
  expectKeys(ex, 'exit',
    ['immediateRisk', 'monthlyFundamental', 'notConsideredExit', 'endOfPeriod'],
    ['immediateRisk', 'monthlyFundamental', 'notConsideredExit', 'endOfPeriod']);
  if (!Array.isArray(ex.immediateRisk) || ex.immediateRisk.length === 0)
    fail('exit.immediateRisk', 'must be non-empty array');
  for (let i = 0; i < ex.immediateRisk.length; i++) {
    expectEnum(ex.immediateRisk[i], `exit.immediateRisk[${i}]`, EXIT_IMMEDIATE);
  }
  const mf = asObj(ex.monthlyFundamental, 'exit.monthlyFundamental');
  expectKeys(mf, 'exit.monthlyFundamental',
    ['rule', 'executionAt', 'recordFirstFailConfirmFailSubmitFillDates'],
    ['rule', 'executionAt', 'recordFirstFailConfirmFailSubmitFillDates']);
  expectFrozenString(mf.rule, 'exit.monthlyFundamental.rule',
    'consecutive_two_decision_months_hard_filter_failed');
  expectFrozenString(mf.executionAt, 'exit.monthlyFundamental.executionAt', 'next_tradable_open');
  if (mf.recordFirstFailConfirmFailSubmitFillDates !== true)
    fail('exit.monthlyFundamental.recordFirstFailConfirmFailSubmitFillDates', 'must be true');
  expectArrayOfStrings(ex.notConsideredExit, 'exit.notConsideredExit');
  const eop = asObj(ex.endOfPeriod, 'exit.endOfPeriod');
  expectKeys(eop, 'exit.endOfPeriod',
    ['default', 'liquidationRequiresExplicitFlag'],
    ['default', 'liquidationRequiresExplicitFlag']);
  if (eop.default !== 'MTM_no_liquidation') fail('exit.endOfPeriod.default', 'must be MTM_no_liquidation');
  if (eop.liquidationRequiresExplicitFlag !== true)
    fail('exit.endOfPeriod.liquidationRequiresExplicitFlag', 'must be true');

  // feeAndExecution
  const fe = asObj(input.feeAndExecution, 'feeAndExecution');
  expectKeys(fe, 'feeAndExecution',
    ['buyLotRounding', 'sellLotRounding', 'tPlusOneEnforced',
     'negativeCashForbidden', 'shortSellingForbidden', 'marginForbidden', 'futureCashForbidden'],
    ['buyLotRounding', 'sellLotRounding', 'tPlusOneEnforced',
     'negativeCashForbidden', 'shortSellingForbidden', 'marginForbidden', 'futureCashForbidden']);
  expectFrozenString(fe.buyLotRounding, 'feeAndExecution.buyLotRounding', 'down');
  expectFrozenString(fe.sellLotRounding, 'feeAndExecution.sellLotRounding', 'exchange_constraint');
  if (fe.tPlusOneEnforced !== true) fail('feeAndExecution.tPlusOneEnforced', 'must be true');
  if (fe.negativeCashForbidden !== true) fail('feeAndExecution.negativeCashForbidden', 'must be true');
  if (fe.shortSellingForbidden !== true) fail('feeAndExecution.shortSellingForbidden', 'must be true');
  if (fe.marginForbidden !== true) fail('feeAndExecution.marginForbidden', 'must be true');
  if (fe.futureCashForbidden !== true) fail('feeAndExecution.futureCashForbidden', 'must be true');

  // economicCost — frozen formulas
  const ec = asObj(input.economicCost, 'economicCost');
  expectKeys(ec, 'economicCost',
    ['externalRecoveryFormula', 'economicRemainingCostFormula', 'recoveryRatioFormula',
     'coreSellPrincipalNotCountedAsRecovery',
     'zeroCostRequiresExternalPrincipalRecoveredToZero',
     'zeroCostRequiresCoreHoldingRetained'],
    ['externalRecoveryFormula', 'economicRemainingCostFormula', 'recoveryRatioFormula',
     'coreSellPrincipalNotCountedAsRecovery',
     'zeroCostRequiresExternalPrincipalRecoveredToZero',
     'zeroCostRequiresCoreHoldingRetained']);
  expectFrozenString(ec.externalRecoveryFormula, 'economicCost.externalRecoveryFormula',
    'netCashDividend + realizedSatelliteProfit - allCosts');
  expectFrozenString(ec.economicRemainingCostFormula, 'economicCost.economicRemainingCostFormula',
    'max(0, cumulativeExternalContribution - externalRecovery)');
  expectFrozenString(ec.recoveryRatioFormula, 'economicCost.recoveryRatioFormula',
    'externalRecovery / cumulativeExternalContribution');
  if (ec.coreSellPrincipalNotCountedAsRecovery !== true)
    fail('economicCost.coreSellPrincipalNotCountedAsRecovery', 'must be true');
  if (ec.zeroCostRequiresExternalPrincipalRecoveredToZero !== true)
    fail('economicCost.zeroCostRequiresExternalPrincipalRecoveredToZero', 'must be true');
  if (ec.zeroCostRequiresCoreHoldingRetained !== true)
    fail('economicCost.zeroCostRequiresCoreHoldingRetained', 'must be true');

  // weeklyStartSensitivity
  const wss = asObj(input.weeklyStartSensitivity, 'weeklyStartSensitivity');
  expectKeys(wss, 'weeklyStartSensitivity',
    ['rule', 'effectiveMinimumDays', 'shortStartsReportedSeparately', 'lossOrZeroFillStartsNotRemoved'],
    ['rule', 'effectiveMinimumDays', 'shortStartsReportedSeparately', 'lossOrZeroFillStartsNotRemoved']);
  expectFrozenString(wss.rule, 'weeklyStartSensitivity.rule', 'every_first_trading_day_of_week');
  expectInt(wss.effectiveMinimumDays, 'weeklyStartSensitivity.effectiveMinimumDays');
  if (wss.effectiveMinimumDays !== 365) fail('weeklyStartSensitivity.effectiveMinimumDays', 'must be 365 (frozen)');
  if (wss.shortStartsReportedSeparately !== true) fail('weeklyStartSensitivity.shortStartsReportedSeparately', 'must be true');
  if (wss.lossOrZeroFillStartsNotRemoved !== true) fail('weeklyStartSensitivity.lossOrZeroFillStartsNotRemoved', 'must be true');

  // parameterNeighborhood — fully frozen key/array map
  expectDeepEqualFrozen(input.parameterNeighborhood, EXPECTED_PARAMETER_NEIGHBORHOOD,
    'parameterNeighborhood');

  // marketAndIndustrySlices — fully frozen
  expectDeepEqualFrozen(input.marketAndIndustrySlices, EXPECTED_MARKET_SLICES,
    'marketAndIndustrySlices');

  // attribution — frozen comparison list
  const attr = asObj(input.attribution, 'attribution');
  expectKeys(attr, 'attribution',
    ['comparisons', 'sameDataVersionAndFeeModelRequired'],
    ['comparisons', 'sameDataVersionAndFeeModelRequired']);
  if (!Array.isArray(attr.comparisons) ||
      attr.comparisons.length !== EXPECTED_ATTRIBUTION_COMPARISONS.length) {
    fail('attribution.comparisons',
      `must be exactly ${EXPECTED_ATTRIBUTION_COMPARISONS.length} frozen entries`);
  }
  for (let i = 0; i < EXPECTED_ATTRIBUTION_COMPARISONS.length; i++) {
    expectFrozenString(attr.comparisons[i], `attribution.comparisons[${i}]`,
      EXPECTED_ATTRIBUTION_COMPARISONS[i]!);
  }
  if (attr.sameDataVersionAndFeeModelRequired !== true)
    fail('attribution.sameDataVersionAndFeeModelRequired', 'must be true');

  // forbiddenBehaviors
  const fb = input.forbiddenBehaviors;
  expectArrayOfStrings(fb, 'forbiddenBehaviors');
  for (const r of REQUIRED_FORBIDDEN_BEHAVIORS) {
    if (!fb.includes(r)) fail('forbiddenBehaviors', `missing required: ${r}`);
  }
  const fbSet = new Set(fb);
  if (fbSet.size !== fb.length) fail('forbiddenBehaviors', 'must not contain duplicates');

  // dataLevelGates — fully frozen per level
  expectDeepEqualFrozen(input.dataLevelGates, EXPECTED_DATA_LEVEL_GATES, 'dataLevelGates');

  // coverageThresholdsL2
  const ctl = asObj(input.coverageThresholdsL2, 'coverageThresholdsL2');
  expectKeys(ctl, 'coverageThresholdsL2',
    ['membershipCoveragePct', 'marketAndTradeStateCoveragePct', 'pitFundamentalCoveragePct',
     'selectedCandidateCoreFactCoveragePct', 'heldCorporateActionCoveragePct',
     'benchmarkCommonDayCoveragePct', 'missingBehavesAs'],
    ['membershipCoveragePct', 'marketAndTradeStateCoveragePct', 'pitFundamentalCoveragePct',
     'selectedCandidateCoreFactCoveragePct', 'heldCorporateActionCoveragePct',
     'benchmarkCommonDayCoveragePct', 'missingBehavesAs']);
  if (ctl.membershipCoveragePct !== 100) fail('coverageThresholdsL2.membershipCoveragePct', 'must be 100');
  if (ctl.marketAndTradeStateCoveragePct !== 99) fail('coverageThresholdsL2.marketAndTradeStateCoveragePct', 'must be 99');
  if (ctl.pitFundamentalCoveragePct !== 95) fail('coverageThresholdsL2.pitFundamentalCoveragePct', 'must be 95');
  if (ctl.selectedCandidateCoreFactCoveragePct !== 100)
    fail('coverageThresholdsL2.selectedCandidateCoreFactCoveragePct', 'must be 100');
  if (ctl.heldCorporateActionCoveragePct !== 100) fail('coverageThresholdsL2.heldCorporateActionCoveragePct', 'must be 100');
  if (ctl.benchmarkCommonDayCoveragePct !== 99) fail('coverageThresholdsL2.benchmarkCommonDayCoveragePct', 'must be 99');
  if (ctl.missingBehavesAs !== 'fail_closed') fail('coverageThresholdsL2.missingBehavesAs', 'must be fail_closed');

  // ledgerInvariants — fully frozen
  expectDeepEqualFrozen(input.ledgerInvariants, EXPECTED_LEDGER_INVARIANTS, 'ledgerInvariants');

  // statusStates — exact set + no duplicates + every entry from frozen list
  expectArrayOfStrings(input.statusStates, 'statusStates');
  if (input.statusStates.length !== STATUS_STATES.length)
    fail('statusStates', `must be exactly ${STATUS_STATES.length} entries`);
  const ssSet = new Set(input.statusStates);
  if (ssSet.size !== input.statusStates.length)
    fail('statusStates', 'must not contain duplicates');
  for (const s of STATUS_STATES) {
    if (!input.statusStates.includes(s))
      fail('statusStates', `missing required status: ${s}`);
  }
  for (let i = 0; i < input.statusStates.length; i++) {
    expectEnum(input.statusStates[i], `statusStates[${i}]`, STATUS_STATES);
  }

  // errorCodes — exact set + no duplicates + every entry from frozen list
  expectArrayOfStrings(input.errorCodes, 'errorCodes');
  if (input.errorCodes.length !== ERROR_CODES.length)
    fail('errorCodes', `must be exactly ${ERROR_CODES.length} entries`);
  const ecSet = new Set(input.errorCodes);
  if (ecSet.size !== input.errorCodes.length)
    fail('errorCodes', 'must not contain duplicates');
  for (const c of ERROR_CODES) {
    if (!input.errorCodes.includes(c))
      fail('errorCodes', `missing required errorCode: ${c}`);
  }
  for (let i = 0; i < input.errorCodes.length; i++) {
    expectEnum(input.errorCodes[i], `errorCodes[${i}]`, ERROR_CODES);
  }

  // ---------- Final canonical-hash gate ----------
  const actualHash = computeProtocolHashV1(input as unknown as ProtocolV1);
  if (actualHash !== EXPECTED_FROZEN_PROTOCOL_HASH) {
    fail('<root>', `protocol frozen hash mismatch: expected ${EXPECTED_FROZEN_PROTOCOL_HASH}, got ${actualHash}`);
  }
}

// ---------------- Canonical JSON + SHA-256 ----------------------------

export function canonicalJsonStringify(value: unknown): string {
  return canon(value);
}

function canon(v: unknown): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      throw new SchemaError('<canon>', `non-finite number not allowed: ${String(v)}`);
    }
    return JSON.stringify(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) {
    const items = v.map((x) => canon(x));
    return `[${items.join(',')}]`;
  }
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const items = keys.map((k) => `${JSON.stringify(k)}:${canon(obj[k])}`);
    return `{${items.join(',')}}`;
  }
  throw new SchemaError('<canon>', `unsupported value type: ${typeof v}`);
}

export function computeProtocolHashV1(p: ProtocolV1): string {
  const json = canonicalJsonStringify(p);
  return createHash('sha256').update(json).digest('hex');
}

// ---------------- Expected frozen hash --------------------------------

/**
 * Frozen canonical SHA-256 of `protocol.v1.json`. The runtime validator
 * MUST refuse any input whose canonical hash differs from this value, so
 * that an undetected nested mutation cannot pass validation.
 *
 * Set by `scripts/research/dividend-low-vol-stock-v3/print-expected-hash.ts`
 * during release; this constant is the single source of truth for the
 * frozen protocol identity. Changing it requires bumping the protocol
 * version (currently `dividend_low_vol_stock_v3.protocol.v1`).
 */
export const EXPECTED_FROZEN_PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

// ---------------- Loader -----------------------------------------------

let cached: ProtocolV1 | null = null;
let cachedHash: string | null = null;

export function loadProtocolV1FromDisk(): ProtocolV1 {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, 'protocol.v1.json');
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  validateProtocolV1(raw);
  cached = raw;
  return cached;
}

export function loadProtocolV1FromObject(p: unknown): ProtocolV1 {
  validateProtocolV1(p);
  return p;
}

export function getProtocolV1Hash(): string {
  if (cachedHash) return cachedHash;
  cachedHash = computeProtocolHashV1(loadProtocolV1FromDisk());
  return cachedHash;
}