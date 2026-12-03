/**
 * Share lifecycle V2 — frozen contracts, private ports and pure primitives.
 *
 * Stage: LEADER-SHARE-LIFECYCLE-20261114, attempt C0, implementation owner ClaudeCode.
 * Frozen contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/965_SHARE_LIFECYCLE_V2_FROZEN_CONTRACT.md
 *   sha256 3679f931adee6020d8efc6bf4d7dfaf436292c05846646ecc55cc57d2dd22c35
 * Frozen inputs: 966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json
 *   sha256 1b397c22e4128b150df29b206772374f67ba8587bd16f089b85b7a3c6995b686
 * Prompt: 972_CLAUDE_SHARE_LIFECYCLE_V2_C0_PROMPT.md
 *   sha256 fc1961306e2977f8eec7c29f240fc3ba08415f5efcdb520c435f97bbc4e79cb2
 * Activation: 974_SHARE_LIFECYCLE_V2_C0_ACTIVATION.json
 *   sha256 781e50a3090c96d20583232df3904d7b02166d689f1e9d78845ab1aa18f8672c
 *
 * This file is private to the share-lifecycle stage. It never modifies an accepted source.
 *
 * REUSE AND DELTA (contract 965 §1): the pure numerical, canonical-hashing, lot-rule and
 * price-limit primitives are READ-ONLY IMPORTED from the accepted daily-control V1
 * contracts module (sha256 ae21b942696130fda64820195162d8bafaadcc13fcd3781dfcae008bff908739,
 * backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts).
 * Nothing is copied and renamed. The deltas of this version are additive only:
 *
 *   1. V1 `CorporateAction` is cash-only (`zeroShareComponent: true` is a literal type).
 *      V2 introduces `ShareLifecycleAction` with an explicit bonus/reserve split, a share
 *      listing date, an independent share-tax obligation and an explicit rights-coverage
 *      statement. A V1 action is never re-labelled as a V2 action.
 *   2. V1 amounts are integers of fen. V2 introduces an exact rational (`Rational`) so a
 *      non-integral entitlement, cost allocation or conversion is preserved instead of
 *      being rounded. Display rounding never becomes a control input.
 *   3. V1 `HoldingState` has `quantity` and `settledQty`. V2 replaces them with three
 *      mutually exclusive buckets (tradable / buy-T+1 / pending-listing) plus the exact
 *      basis ledger, per contract 965 §3.3 and M1.
 *   4. The cash dividend model, the fee, the lot rules, the price-limit resolution, the
 *      account band and the two original ARC-1 configurations are UNCHANGED and are
 *      imported, not re-implemented (contract 965 §2).
 */

import { createPublicKey, verify as verifyEd25519 } from 'node:crypto';
import {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  Arc1OriginalConfig,
  DAILY_CONTROL_ARMS,
  LOT_RULE,
  PriceLimitRule,
  SessionOverride,
  StStatus,
  accountTradeBandFen,
  boardForSymbol,
  breachesAccountBand,
  canonicalJson,
  canonicalSha256,
  canonicalize,
  dividendTaxFen,
  grossDividendFen,
  halfUpDivide,
  marketForSymbol,
  normalizeBuyQty,
  normalizeSellQty,
  parseRationalAmount,
  resolveApplicableLimit,
  resolveLimitFor,
  sha256Bytes,
  sha256Text,
  verifyOriginalConfig,
} from '../daily-control-v1/contracts.js';

export {
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_R15_CONFIG,
  ARC1_R15_CONFIG_SHA256,
  DAILY_CONTROL_ARMS,
  LOT_RULE,
  accountTradeBandFen,
  boardForSymbol,
  breachesAccountBand,
  canonicalJson,
  canonicalSha256,
  canonicalize,
  dividendTaxFen,
  grossDividendFen,
  halfUpDivide,
  marketForSymbol,
  normalizeBuyQty,
  normalizeSellQty,
  parseRationalAmount,
  resolveApplicableLimit,
  resolveLimitFor,
  sha256Bytes,
  sha256Text,
  verifyOriginalConfig,
};
export type { Arc1OriginalConfig, PriceLimitRule, SessionOverride, StStatus };

// ---------------------------------------------------------------------------
// Frozen identity
// ---------------------------------------------------------------------------

export const SHARE_LIFECYCLE_CONTRACT_VERSION = 'leader.share-lifecycle.v2.0';
export const SHARE_LIFECYCLE_PROFILE_ID = 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_SHARE_LIFECYCLE_V2';
export const SHARE_LIFECYCLE_STAGE_ID = 'LEADER-SHARE-LIFECYCLE-20261114';
export const SHARE_LIFECYCLE_ATTEMPT = 'CODEX_FIX';

/** The eleven allow-listed source files of this stage (activation 974). */
export const SHARE_LIFECYCLE_SOURCE_FILES: readonly string[] = Object.freeze([
  ...['contracts', 'admission', 'state', 'decision', 'session', 'actions', 'independent-audit']
    .map((name) => `backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/${name}.ts`),
  ...['fixtures', 'tests', 'run', 'verify']
    .map((name) => `backend/scripts/research/equity-leader-grid-backtest/daily-control-v2/${name}.ts`),
]);

/** The exact hashes this stage is bound to (contract 965/966, prompt 972, activation 974). */
export const SHARE_LIFECYCLE_BOUND_HASHES = Object.freeze({
  contract: '3679f931adee6020d8efc6bf4d7dfaf436292c05846646ecc55cc57d2dd22c35',
  inputs: '1b397c22e4128b150df29b206772374f67ba8587bd16f089b85b7a3c6995b686',
  prompt: 'fc1961306e2977f8eec7c29f240fc3ba08415f5efcdb520c435f97bbc4e79cb2',
  activation: '781e50a3090c96d20583232df3904d7b02166d689f1e9d78845ab1aa18f8672c',
});

/** The frozen economics inherited from 916 without any change (contract 965 §2). */
export const INITIAL_CASH_FEN = 10_000_000;
export const FEE_BPS_ONE_WAY = 5;
export const TRADE_BAND_BPS = 600;
export const DIVIDEND_WITHHOLDING_BPS = 2000;
export const TICK_FEN = 1;

// ---------------------------------------------------------------------------
// The frozen policy of this profile and its canonical identity
// ---------------------------------------------------------------------------

/**
 * The frozen economic and lifecycle policy of the share-lifecycle profile.
 *
 * It is the SINGLE source of the policy: the sealed `policy.json`, the canonical policy
 * text that the controller receipt binds and the identity that the authorised runner
 * re-verifies before it consumes a receipt all read this object.
 */
export const SHARE_LIFECYCLE_POLICY: Readonly<Record<string, unknown>> = Object.freeze({
  schemaVersion: 'leader.share-lifecycle.policy.v1',
  feeBpsOneWayAllIn: 5,
  dividendWithholdingBps: 2000,
  accountTradeBandBps: 600,
  initialCashFenPerArm: 10_000_000,
  lotRule: { buyMinimum: 100, buyIncrement: 100, sellMinimum: 100, sellIncrement: 100, oddLotFullLiquidationAllowed: true },
  tickFen: 1,
  limitBands: { main: 0.10, mainRiskWarning: 0.05, star: 0.20, chinext: 0.20 },
  settlement: 'T+1_PURCHASE_LOTS_ONLY',
  executionAttempt: 'ONE_ATTEMPT_AT_THE_NEXT_CANONICAL_OPEN',
  competitionOrder: ['RISK_OR_LIQUIDATION_SELL', 'ORDINARY_REDUCE_SELL', 'BUY'],
  dividendLifecycle: ['RECORD_CLOSE_ENTITLEMENT', 'EX_OPEN_RECEIVABLE', 'PAY_SESSION_CLOSE_PENDING', 'NEXT_OPEN_CASH'],
  shareLifecycle: ['RECORD_CLOSE_ENTITLEMENT', 'EX_OPEN_CONFIRMATION', 'LISTING_SESSION_OPEN_UNLOCK', 'SHARE_TAX_RECOGNISED_AT_EX', 'SHARE_TAX_PAID_FROM_FREE_CASH'],
  shareFactor: 'F = 1 + BONUS_RATIO + RESERVE_RATIO (exact rational)',
  orderConversion: 'ORIGINAL_REQUESTED * F, EXACT INTEGER REQUIRED, QUANTISED TO THE ORIGINAL LOT SEMANTICS',
  accountBandComparison: 'EXACT_INTEGER_CROSS_MULTIPLICATION_NO_PRE_ROUNDING',
  priceLimitResolution: 'ONE_APPLICABLE_DATED_RULE_BY_ST_STATUS_OR_SESSION_OVERRIDE',
  modelAssumptions: [
    'MODEL_ASSUMPTION_ORDINARY_A_SHARE_LOT_RULES',
    'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS',
    'MODEL_ASSUMPTION_TICK_0_01_CNY',
    'MODEL_ASSUMPTION_T_PLUS_1_SETTLEMENT',
    'MODEL_ASSUMPTION_FIVE_BP_ALL_IN_NO_EXTRA_TAX_STACK',
    'MODEL_ASSUMPTION_FIXED_20_PERCENT_DIVIDEND_WITHHOLDING',
    'MODEL_ASSUMPTION_SYNTHETIC_SHARE_TAX_POLICY',
    'MODEL_ASSUMPTION_SYNTHETIC_FIXTURE_PRICES_CALENDAR_AND_UNIVERSE',
  ],
  forbidden: ['GRADUAL_REBUILD', 'SEVENTY_PERCENT_CORE_CONTROL', 'GRID', 'PRICE_BAND', 'QFQ_AS_RAW', 'FORCED_LIQUIDATION', 'FRACTIONAL_ROUNDING', 'SHARE_TAX_DEFAULT_ZERO'],
});

/** The canonical policy text: canonical JSON WITHOUT a trailing newline. */
export function sharePolicyCanonicalText(): string {
  return canonicalJson(SHARE_LIFECYCLE_POLICY);
}

/** The sha256 of the canonical policy text. */
export function sharePolicyIdentitySha256(): string {
  return sha256Text(sharePolicyCanonicalText());
}

// ---------------------------------------------------------------------------
// The controller authority (contract 966 `controllerAuthority`)
// ---------------------------------------------------------------------------

/**
 * The fixed Ed25519 root public key of the native controller.
 *
 * The private key is NEVER mapped into the research sandbox and is NEVER read by the
 * implementation owner (contract 972 §4, contract 965 M7).
 */
export const CONTROLLER_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAYVi2hL/s0Yn0n7mkfRS80+08r/PJ7QubRsCvmWqOskQ=\n-----END PUBLIC KEY-----\n';
export const CONTROLLER_PUBLIC_KEY_SHA256 =
  'be1aeaacf13952944ed79b16ae0b3f164df13a1f72e6c124461c84414a877a14';

/** The signed claim kinds this stage can ever consume (contract 965 M7). */
export type ControllerClaimKind = 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'REAL_PROJECTION';

// ---------------------------------------------------------------------------
// Typed failures
// ---------------------------------------------------------------------------

export type ShareLifecycleFailureCode =
  | 'ADMISSION_BLOCKED'
  | 'SIGNAL_UNAVAILABLE'
  | 'SIGNAL_ERROR'
  | 'RULE_UNRESOLVED'
  | 'EXECUTION_RECEIPT_INVALID'
  | 'EXECUTION_NOT_AUTHORIZED'
  | 'ATOMIC_COMMIT_REFUSED'
  | 'FRACTIONAL_ALLOCATION_UNPROVEN'
  | 'FRACTIONAL_ORDER_CONVERSION'
  | 'ORDER_CONVERSION_REFUSED'
  | 'SHARE_TAX_UNKNOWN'
  | 'SHARE_TAX_UNPAID'
  | 'ACTION_CONFLICT'
  | 'LISTING_UNPROVEN'
  | 'ENTITLEMENT_UNPROVEN'
  | 'SOURCE_INTEGRITY';

/**
 * The typed failure of the share-lifecycle engine.
 *
 * A failure is never swallowed into an empty success: the caller preserves the partial
 * artifacts, stops the current arm and every following arm, and publishes no success
 * (contract 965 §6).
 */
export class ShareLifecycleFailure extends Error {
  constructor(
    public readonly code: ShareLifecycleFailureCode,
    public readonly detail: string,
    public readonly context: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}:${detail}`);
    this.name = 'ShareLifecycleFailure';
  }
}

// ---------------------------------------------------------------------------
// Exact rational arithmetic
// ---------------------------------------------------------------------------

/** An exact rational number. The denominator is always positive and the pair reduced. */
export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

function gcdOf(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/** Build an exact rational. The denominator must not be zero. */
export function rational(numerator: bigint | number | string, denominator: bigint | number | string = 1): Rational {
  let n = typeof numerator === 'bigint' ? numerator : BigInt(numerator);
  let d = typeof denominator === 'bigint' ? denominator : BigInt(denominator);
  if (d === 0n) throw new ShareLifecycleFailure('ADMISSION_BLOCKED', 'RATIONAL_REFUSED:zero_denominator');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdOf(n, d);
  if (g > 1n) {
    n /= g;
    d /= g;
  }
  return { numerator: n, denominator: d };
}

export const ZERO_RATIONAL: Rational = Object.freeze({ numerator: 0n, denominator: 1n });
export const ONE_RATIONAL: Rational = Object.freeze({ numerator: 1n, denominator: 1n });

export function rationalAdd(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function rationalSub(left: Rational, right: Rational): Rational {
  return rational(
    left.numerator * right.denominator - right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function rationalMul(left: Rational, right: Rational): Rational {
  return rational(left.numerator * right.numerator, left.denominator * right.denominator);
}

export function rationalDiv(left: Rational, right: Rational): Rational {
  if (right.numerator === 0n) throw new ShareLifecycleFailure('ADMISSION_BLOCKED', 'RATIONAL_REFUSED:division_by_zero');
  return rational(left.numerator * right.denominator, left.denominator * right.numerator);
}

/** -1, 0 or 1. */
export function rationalCompare(left: Rational, right: Rational): number {
  const l = left.numerator * right.denominator;
  const r = right.numerator * left.denominator;
  return l < r ? -1 : l > r ? 1 : 0;
}

export function rationalIsInteger(value: Rational): boolean {
  return value.denominator === 1n;
}

export function rationalIsZero(value: Rational): boolean {
  return value.numerator === 0n;
}

/** The exact decimal text of a terminating rational, otherwise `numerator/denominator`. */
export function rationalToDecimalString(value: Rational): string {
  if (value.denominator === 1n) return value.numerator.toString();
  let denominator = value.denominator;
  let twos = 0;
  let fives = 0;
  while (denominator % 2n === 0n) { denominator /= 2n; twos += 1; }
  while (denominator % 5n === 0n) { denominator /= 5n; fives += 1; }
  if (denominator !== 1n) return `${value.numerator.toString()}/${value.denominator.toString()}`;
  const digits = Math.max(twos, fives);
  const scaled = value.numerator * 2n ** BigInt(digits - twos) * 5n ** BigInt(digits - fives);
  const negative = scaled < 0n;
  const digitsText = (negative ? -scaled : scaled).toString().padStart(digits + 1, '0');
  const integerPart = digitsText.slice(0, digitsText.length - digits);
  const fractionPart = digitsText.slice(digitsText.length - digits);
  return `${negative ? '-' : ''}${integerPart}.${fractionPart}`;
}

/** Parse an exact decimal string (for example `0.300000`) into a rational. */
export function rationalFromDecimal(text: string): Rational {
  if (!/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(text)) {
    throw new ShareLifecycleFailure('ADMISSION_BLOCKED', `RATIONAL_REFUSED:not_a_decimal:${text}`);
  }
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = body.split('.');
  const numerator = BigInt(whole) * 10n ** BigInt(fraction.length) + BigInt(fraction.length > 0 ? fraction : '0');
  return rational(negative ? -numerator : numerator, 10n ** BigInt(fraction.length));
}

/** The exact integer value of a rational, rounded half up (a tie away from zero). */
export function rationalToHalfUpInteger(value: Rational): bigint {
  return halfUpDivide(value.numerator, value.denominator);
}

/** A display-only approximation. It is NEVER a control input. */
export function rationalToNumber(value: Rational): number {
  return Number(value.numerator) / Number(value.denominator);
}

// ---------------------------------------------------------------------------
// The share lifecycle actions
// ---------------------------------------------------------------------------

export type ShareActionKind = 'CASH_ONLY' | 'SHARE_BONUS' | 'SHARE_TRANSFER' | 'SHARE_BONUS_AND_TRANSFER';

/** The classification of one fact, preserved end to end (contract 965 §2). */
export type FactClassification = 'SOURCE_FACT' | 'DERIVED' | 'MODEL' | 'UNKNOWN';

/** The independent share-tax obligation (contract 965 §3.8 and M5). */
export interface ShareTaxObligation {
  /** SOURCE_FACT, MODEL_ASSUMPTION or UNKNOWN. `UNKNOWN` is never treated as zero. */
  readonly classification: 'SOURCE_FACT' | 'MODEL_ASSUMPTION' | 'UNKNOWN';
  /** The exact per-share tax in fen, as a decimal string; null when a total is given. */
  readonly perShareFen: string | null;
  /** The exact total tax in fen, as a decimal string; null when a per-share rate is given. */
  readonly totalFen: string | null;
  /** The source of the obligation, or null. */
  readonly source: string | null;
  /** The pre-registered policy identifier of a MODEL_ASSUMPTION obligation, or null. */
  readonly policy: string | null;
  /** The date the liability is recognised; never earlier than the ex date. */
  readonly recognitionDate: string | null;
  /** The date the liability is debited; never earlier than the recognition date. */
  readonly debitDate: string | null;
  /** The date the obligation becomes known; never later than the recognition date. */
  readonly availableAt: string | null;
}

/** One corporate action of the V2 world: cash, bonus shares and reserve-transfer shares. */
export interface ShareLifecycleAction {
  readonly actionId: string;
  /** The provider logical id of the original row (`div-600089-2009`). */
  readonly logicalId: string;
  /** The provider row index of the original row. */
  readonly rowIndex: number;
  readonly symbol: string;
  readonly kind: ShareActionKind;
  readonly announcementDate: string;
  readonly availableAt?: string | null;
  readonly availabilitySourceSha256?: string | null;
  readonly recordDate: string;
  readonly exDate: string;
  /** The first date the new shares may be sold; null when the provider has no such date. */
  readonly shareListingDate: string | null;
  readonly payDate: string;
  /** The gross cash dividend per share, in CNY, as an exact decimal string. */
  readonly cashGrossPerShareCny: string;
  /** The source `after tax` cash value. It is a FACT and is never used as the model. */
  readonly cashAfterTaxSourceOnly: string | null;
  /** The exact bonus-share ratio per share, as a decimal string. */
  readonly bonusRatio: string;
  /** The exact reserve-to-stock ratio per share, as a decimal string. */
  readonly reserveRatio: string;
  readonly sourceSha256: string;
  readonly sourceBonusField: string;
  readonly sourceReserveField: string;
  readonly sourceCashField: string;
  readonly sourceRawText: string | null;
  readonly classification: FactClassification;
  /** The explicit coverage statement of the action set of the symbol. */
  readonly coverageStatement: string;
  readonly coverageStartDate: string | null;
  readonly coverageEndDate: string | null;
  readonly coverageSourceSha256: string | null;
  /** The rights component: always explicit, never silently zero. */
  readonly rightsCoverage: string;
  readonly rightsRatio: string | null;
  readonly rightsPaymentDate: string | null;
  /** The ex reference price in fen and its evidence. */
  readonly exReferencePriceFen: number | null;
  readonly exReferenceSourceSha256: string | null;
  readonly exReferenceAvailableAt: string | null;
  readonly exReferenceAvailabilitySourceSha256?: string | null;
  /** The independent share-tax obligation. */
  readonly shareTax: ShareTaxObligation;
  /** How a non-integral entitlement is treated. */
  readonly fractionalPolicy: 'BLOCK_UNLESS_INTEGER' | 'EXPLICIT_RESIDUAL_DECLARED';
  /** The evidence of the explicit fractional policy; required by the second kind. */
  readonly fractionalPolicySource: string | null;
  /** Explicit integer allocation and exact disposition; a label alone is not proof. */
  readonly fractionalAllocation?: {
    readonly bonusQty: string;
    readonly transferQty: string;
    readonly residualQty: string;
    readonly disposition: 'NOT_ALLOCATED_NO_CLAIM';
    readonly classification: 'SOURCE_FACT' | 'MODEL_ASSUMPTION';
    readonly source: string;
  } | null;
}

/** One provider row means one event, irrespective of caller-chosen action aliases. */
export function normalizeShareActions(actions: readonly ShareLifecycleAction[]): ShareLifecycleAction[] {
  const rows = new Map<string, ShareLifecycleAction>();
  const ids = new Map<string, string>();
  const exEvents = new Map<string, string>();
  for (const action of actions) {
    const row = canonicalJson([action.logicalId, action.rowIndex]);
    const { actionId: _alias, ...economic } = action;
    const existing = rows.get(row);
    if (existing) {
      const { actionId: _oldAlias, ...oldEconomic } = existing;
      if (canonicalJson(economic) !== canonicalJson(oldEconomic)) {
        throw new ShareLifecycleFailure('ACTION_CONFLICT', `provider_row_conflict:${row}`);
      }
      continue;
    }
    const previousRow = ids.get(action.actionId);
    const exKey = canonicalJson([action.symbol, action.exDate]);
    if ((previousRow !== undefined && previousRow !== row)
      || (exEvents.has(exKey) && exEvents.get(exKey) !== row)) {
      throw new ShareLifecycleFailure('ACTION_CONFLICT', `unproven_overlapping_action:${row}`);
    }
    rows.set(row, action);
    ids.set(action.actionId, row);
    exEvents.set(exKey, row);
  }
  return [...rows.values()];
}

/** The exact share factor of one action: F = 1 + bonus + reserve. */
export function shareFactorOf(action: ShareLifecycleAction): Rational {
  const bonus = rationalFromDecimal(action.bonusRatio);
  const reserve = rationalFromDecimal(action.reserveRatio);
  if (bonus.numerator < 0n || reserve.numerator < 0n) {
    throw new ShareLifecycleFailure('ADMISSION_BLOCKED', `SHARE_FACTOR_REFUSED:negative_ratio:${action.actionId}`);
  }
  const factor = rationalAdd(rationalAdd(ONE_RATIONAL, bonus), reserve);
  if (factor.numerator <= 0n) {
    throw new ShareLifecycleFailure('ADMISSION_BLOCKED', `SHARE_FACTOR_REFUSED:non_positive:${action.actionId}`);
  }
  return factor;
}

/** The economic identity of one action: two actions with the same identity are the same event. */
export function actionEconomicIdentity(action: ShareLifecycleAction): string {
  const { actionId: _alias, ...economicAndSourceContent } = action;
  return canonicalSha256(economicAndSourceContent);
}

// ---------------------------------------------------------------------------
// The V2 dataset
// ---------------------------------------------------------------------------

export type ShareDatasetKind = 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'REAL_PROJECTION';

/** A reviewed fact package is data authority only; it grants no execution budget. */
export interface ShareFactEvidence {
  readonly documents: readonly {
    readonly sha256: string;
    readonly payload: string;
    readonly sourceLocator: string;
    readonly purpose: 'ACTION_COVERAGE' | 'ACTION_AVAILABILITY' | 'SHARE_TAX' | 'EX_REFERENCE_AVAILABILITY' | 'FRACTION_ALLOCATION' | 'STATUS_AVAILABILITY';
    readonly symbols: readonly string[];
    readonly fromDate: string;
    readonly throughDate: string;
    readonly availableAt: string | null;
    readonly observedAt: string;
  }[];
  readonly intervals: readonly {
    readonly symbol: string;
    readonly fromDate: string;
    readonly throughDate: string;
    readonly completeKinds: readonly string[];
    readonly actionKeys: readonly string[];
    readonly sourceSha256s: readonly string[];
  }[];
}

export interface ShareFactApproval {
  readonly algorithm: 'ed25519';
  readonly publicKeySha256: string;
  readonly claims: {
    readonly schemaVersion: 'leader.share-lifecycle.fact-approval.v1';
    readonly stageId: string;
    readonly contractSha256: string;
    readonly inputManifestSha256: string;
    readonly kind: ShareDatasetKind;
    /** Hash of the complete canonical dataset with factApproval=null. */
    readonly datasetSha256: string;
    readonly approvedBy: 'Codex';
  };
  readonly signatureBase64: string;
}

export interface ShareDataset {
  readonly kind: ShareDatasetKind;
  readonly fixtureId: string;
  readonly calendar: readonly string[];
  readonly symbols: readonly string[];
  readonly groupOf: ReadonlyMap<string, string>;
  readonly groupIds: readonly string[];
  /** The qfq signal series, aligned to the calendar; null where the security is not listed. */
  readonly qfqClose: ReadonlyMap<string, readonly (number | null)[]>;
  readonly volume: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawCloseFen: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawOpenFen: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawVolume: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawHighFen?: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawLowFen?: ReadonlyMap<string, readonly (number | null)[]>;
  readonly rawPrecloseFen?: ReadonlyMap<string, readonly (number | null)[]>;
  readonly benchmarkClose: readonly number[];
  readonly groupSeries: ReadonlyMap<string, readonly number[]>;
  /** The complete corporate-action set, cash and share components. */
  readonly shareActions: readonly ShareLifecycleAction[];
  readonly decisionIndices: readonly number[];
  readonly executionIndices: readonly number[];
  readonly generator: Readonly<Record<string, unknown>> | null;
  readonly stStatus: ReadonlyMap<string, readonly StStatus[]>;
  readonly priceLimitRules: readonly PriceLimitRule[];
  readonly sessionOverrides: ReadonlyMap<string, ReadonlyMap<string, SessionOverride>>;
  /** Source-IPO evidence consumed by shared admission is part of the signed dataset. */
  readonly listingEvidence?: ReadonlyMap<string, { readonly listingDate: string; readonly sourceSha256: string }>;
  readonly factEvidence?: ShareFactEvidence | null;
  readonly factApproval?: ShareFactApproval | null;
}

export function shareDatasetCanonicalObject(dataset: ShareDataset): Record<string, unknown> {
  const toRecord = (source: ReadonlyMap<string, readonly (number | null)[]>): Record<string, readonly (number | null)[]> =>
    Object.fromEntries([...source.entries()].sort(([left], [right]) => left.localeCompare(right)));
  return {
    kind: dataset.kind,
    fixtureId: dataset.fixtureId,
    calendar: [...dataset.calendar],
    symbols: [...dataset.symbols],
    groupOf: Object.fromEntries([...dataset.groupOf.entries()].sort(([left], [right]) => left.localeCompare(right))),
    groupIds: [...dataset.groupIds],
    qfqClose: toRecord(dataset.qfqClose),
    volume: toRecord(dataset.volume),
    rawCloseFen: toRecord(dataset.rawCloseFen),
    rawOpenFen: toRecord(dataset.rawOpenFen),
    rawVolume: toRecord(dataset.rawVolume),
    rawHighFen: dataset.rawHighFen ? toRecord(dataset.rawHighFen) : null,
    rawLowFen: dataset.rawLowFen ? toRecord(dataset.rawLowFen) : null,
    rawPrecloseFen: dataset.rawPrecloseFen ? toRecord(dataset.rawPrecloseFen) : null,
    benchmarkClose: [...dataset.benchmarkClose],
    groupSeries: Object.fromEntries([...dataset.groupSeries.entries()].sort(([left], [right]) => left.localeCompare(right))),
    shareActions: dataset.shareActions.map((action) => ({ ...action, shareTax: { ...action.shareTax } })),
    decisionIndices: [...dataset.decisionIndices],
    executionIndices: [...dataset.executionIndices],
    generator: dataset.generator,
    stStatus: Object.fromEntries([...dataset.stStatus.entries()].sort(([left], [right]) => left.localeCompare(right))),
    priceLimitRules: [...dataset.priceLimitRules],
    listingEvidence: dataset.listingEvidence ? Object.fromEntries([...dataset.listingEvidence.entries()].sort(([a], [b]) => a.localeCompare(b))) : null,
    factEvidence: dataset.factEvidence ?? null,
    factApproval: dataset.factApproval ?? null,
    sessionOverrides: Object.fromEntries([...dataset.sessionOverrides.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([symbol, overrides]) => [symbol, Object.fromEntries([...overrides.entries()]
        .sort(([left], [right]) => left.localeCompare(right)))])),
  };
}

/** The canonical text of ONE dataset: canonical JSON WITHOUT a trailing newline. */
export function shareDatasetCanonicalText(dataset: ShareDataset): string {
  return canonicalJson(shareDatasetCanonicalObject(dataset));
}

/** The sha256 of the canonical text of one dataset. */
export function shareDatasetIdentitySha256(dataset: ShareDataset): string {
  return sha256Text(shareDatasetCanonicalText(dataset));
}

/** Verify the existing fixed root plus the full dataset and actual evidence bytes.
 * No candidate-provided key, boolean, path or digest alone is a trusted fact. */
export function approvedFactEvidence(dataset: ShareDataset): ShareFactEvidence | null {
  const approval = dataset.factApproval, evidence = dataset.factEvidence;
  if (!approval || !evidence || approval.algorithm !== 'ed25519' || approval.publicKeySha256 !== CONTROLLER_PUBLIC_KEY_SHA256) return null;
  const claims = approval.claims;
  if (!claims || typeof claims !== 'object') return null;
  if (claims.schemaVersion !== 'leader.share-lifecycle.fact-approval.v1' || claims.stageId !== SHARE_LIFECYCLE_STAGE_ID
    || claims.contractSha256 !== SHARE_LIFECYCLE_BOUND_HASHES.contract || claims.inputManifestSha256 !== SHARE_LIFECYCLE_BOUND_HASHES.inputs
    || claims.kind !== dataset.kind || claims.approvedBy !== 'Codex'
    || claims.datasetSha256 !== shareDatasetIdentitySha256({ ...dataset, factApproval: null })) return null;
  try {
    if (!verifyEd25519(null, Buffer.from(canonicalJson(claims)), createPublicKey(CONTROLLER_PUBLIC_KEY_PEM), Buffer.from(approval.signatureBase64, 'base64'))) return null;
  } catch { return null; }
  if (!Array.isArray(evidence.documents) || !Array.isArray(evidence.intervals) || evidence.documents.length === 0) return null;
  const hashes = new Set<string>();
  const date = (text: string) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text)
    && Number.isFinite(Date.parse(text)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
  for (const document of evidence.documents) {
    if (typeof document.payload !== 'string' || document.payload.length === 0 || sha256Text(document.payload) !== document.sha256
      || !document.sourceLocator || !Array.isArray(document.symbols) || document.symbols.length === 0
      || hashes.has(`${document.sha256}|${document.purpose}`) || !Number.isFinite(Date.parse(document.observedAt))
      || !date(document.fromDate) || !date(document.throughDate) || document.fromDate > document.throughDate
      || (document.availableAt !== null && !date(document.availableAt))) return null;
    hashes.add(`${document.sha256}|${document.purpose}`);
  }
  return evidence;
}


// ---------------------------------------------------------------------------
// The V2 state shapes
// ---------------------------------------------------------------------------

/** One share lot. The exact quantity and the exact basis are never rounded. */
export interface ShareLot {
  lotId: string;
  kind: 'PURCHASE' | 'BONUS' | 'RESERVE';
  /** The exact total quantity of the lot. */
  qty: Rational;
  /** The exact quantity that may be sold today. */
  tradableQty: Rational;
  /** The exact basis (raw cost) allocated to the lot, in fen. */
  basisFen: Rational;
  acquiredDate: string;
  /** The listing date of a bonus / reserve lot; null for a purchase lot. */
  listDate: string | null;
  /**
   * True when the lot may be sold at all: a purchase lot is settled (T+1) and a bonus
   * or reserve lot is listed. A lot that is not available contributes its WHOLE quantity
   * to the economic quantity and to the matching bucket, and nothing to the tradable
   * bucket.
   */
  available: boolean;
}

/** One holding of the V2 world, with the three mutually exclusive quantity buckets. */
export interface ShareHolding {
  symbol: string;
  /** Sellable, listed and settled shares. */
  tradableQty: Rational;
  /** Shares bought on the current session; they are not sellable until the next session. */
  buyT1Qty: Rational;
  /** Issued but not yet listed shares; they are not sellable at all. */
  pendingListingQty: Rational;
  /** The exact total raw basis of the economic position, in fen. */
  basisFen: Rational;
  /** The qfq signal cost. It is never divided by a share factor. */
  signalCost: number;
  firstEntryDate: string;
  lastBuyDate: string | null;
  tier20Filled: boolean;
  tier35Filled: boolean;
  signalPeak: number;
  lots: ShareLot[];
}

/** The record-date entitlement snapshot (contract 965 §3.1). */
export interface EntitlementSnapshot {
  readonly actionId: string;
  readonly symbol: string;
  readonly recordDate: string;
  /** The economic quantity at the record-date close. It is an entitlement, not an asset. */
  readonly entitledQty: Rational;
  /** The exact basis that backs the entitlement, in fen. */
  readonly entitledBasisFen: Rational;
  readonly sourceRow: string;
  readonly actionSha256: string;
  state: 'ENTITLED' | 'ISSUED';
  /** Durable issuance receipt, including any proven non-allocation disposition. */
  issuance: {
    readonly exDate: string;
    readonly bonusQty: string;
    readonly transferQty: string;
    readonly newQty: string;
    readonly residualQty: string;
    readonly residualDisposition: ShareLifecycleAction['fractionalAllocation'];
    readonly basisBeforeFen: string;
    readonly shareTaxFen: string;
    readonly shareTaxClassification: ShareTaxObligation['classification'];
  } | null;
}

export type DividendLifecycle = 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE' | 'PAID';

export interface DividendState {
  actionId: string;
  symbol: string;
  entitledQty: number;
  grossFen: number;
  taxFen: number;
  netFen: number;
  recordDate: string;
  exDate: string;
  payDate: string;
  paySessionDate: string | null;
  state: DividendLifecycle;
}

export type ShareTaxLifecycle = 'RECOGNISED' | 'PAID';

export interface ShareTaxState {
  actionId: string;
  symbol: string;
  classification: 'SOURCE_FACT' | 'MODEL_ASSUMPTION' | 'UNKNOWN';
  /** The exact liability, in fen. */
  amountFen: Rational;
  recognisedDate: string;
  debitDate: string | null;
  paidDate: string | null;
  state: ShareTaxLifecycle;
}

export interface ReservationState {
  orderId: string;
  symbol: string;
  requestedQty: number;
  reservedFen: number;
  createdAtSessionIndex: number;
}

export interface ShareArmState {
  armId: string;
  cashFen: number;
  holdings: Map<string, ShareHolding>;
  dividends: Map<string, DividendState>;
  entitlements: Map<string, EntitlementSnapshot>;
  shareTaxes: Map<string, ShareTaxState>;
  reservations: Map<string, ReservationState>;
  reportingPeakFen: number;
  localPeakFen: number;
  recoveryCounter: number;
  cooldownUntilIndex: number;
  sessionIndex: number;
}

/** Create the initial state of one arm. Two arms never share a reference. */
export function createShareArmState(armId: string): ShareArmState {
  return {
    armId,
    cashFen: INITIAL_CASH_FEN,
    holdings: new Map<string, ShareHolding>(),
    dividends: new Map<string, DividendState>(),
    entitlements: new Map<string, EntitlementSnapshot>(),
    shareTaxes: new Map<string, ShareTaxState>(),
    reservations: new Map<string, ReservationState>(),
    reportingPeakFen: INITIAL_CASH_FEN,
    localPeakFen: INITIAL_CASH_FEN,
    recoveryCounter: 0,
    cooldownUntilIndex: -1,
    sessionIndex: 0,
  };
}

/** A deep, reference-free copy of one arm state. */
export function cloneShareArmState(state: ShareArmState): ShareArmState {
  const holdings = new Map<string, ShareHolding>();
  for (const [symbol, holding] of state.holdings) {
    holdings.set(symbol, { ...holding, lots: holding.lots.map((lot) => ({ ...lot })) });
  }
  const dividends = new Map<string, DividendState>();
  for (const [actionId, dividend] of state.dividends) dividends.set(actionId, { ...dividend });
  const entitlements = new Map<string, EntitlementSnapshot>();
  for (const [actionId, snapshot] of state.entitlements) entitlements.set(actionId, { ...snapshot });
  const shareTaxes = new Map<string, ShareTaxState>();
  for (const [actionId, tax] of state.shareTaxes) shareTaxes.set(actionId, { ...tax });
  const reservations = new Map<string, ReservationState>();
  for (const [orderId, reservation] of state.reservations) reservations.set(orderId, { ...reservation });
  return {
    armId: state.armId,
    cashFen: state.cashFen,
    holdings,
    dividends,
    entitlements,
    shareTaxes,
    reservations,
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen: state.localPeakFen,
    recoveryCounter: state.recoveryCounter,
    cooldownUntilIndex: state.cooldownUntilIndex,
    sessionIndex: state.sessionIndex,
  };
}

/** Fail closed when a state field is not an exact integer or is not finite. */
export function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new ShareLifecycleFailure('ADMISSION_BLOCKED', `STATE_REFUSED:not_a_safe_integer:${label}:${String(value)}`);
  }
}

/** The holdings of one arm, ordered by symbol. */
export function sortedShareHoldings(state: ShareArmState): ShareHolding[] {
  return [...state.holdings.values()].sort((left, right) => left.symbol.localeCompare(right.symbol));
}

/** The dividends of one arm, ordered by action id. */
export function sortedShareDividends(state: ShareArmState): DividendState[] {
  return [...state.dividends.values()].sort((left, right) => left.actionId.localeCompare(right.actionId));
}

/** The entitlements of one arm, ordered by action id. */
export function sortedEntitlements(state: ShareArmState): EntitlementSnapshot[] {
  return [...state.entitlements.values()].sort((left, right) => left.actionId.localeCompare(right.actionId));
}

/** The share-tax obligations of one arm, ordered by action id. */
export function sortedShareTaxes(state: ShareArmState): ShareTaxState[] {
  return [...state.shareTaxes.values()].sort((left, right) => left.actionId.localeCompare(right.actionId));
}

/** The active reservations of one arm, ordered by order id. */
export function sortedShareReservations(state: ShareArmState): ReservationState[] {
  return [...state.reservations.values()].sort((left, right) => left.orderId.localeCompare(right.orderId));
}

// ---------------------------------------------------------------------------
// The frozen external anchors of input manifest 966
// ---------------------------------------------------------------------------

/**
 * The four real share events, exactly as 966 binds them.
 *
 * These are EXTERNAL expectations: they are never derived from the candidate's own
 * output (contract 965 M4, M8). A fixture whose fields disagree with the anchor is
 * rejected, including the case where the total ratio is preserved but the bonus and the
 * reserve components are swapped.
 */
export interface ShareSourceAnchor {
  readonly logicalId: string;
  readonly rowIndex: number;
  readonly symbol: string;
  readonly bonusField: string;
  readonly reserveField: string;
  readonly bonusRatio: string;
  readonly reserveRatio: string;
  readonly cashBeforeTax: string;
  readonly cashAfterTaxSourceOnly: string;
  readonly recordDate: string;
  readonly exDate: string;
  readonly shareListingDate: string;
  readonly payDate: string;
  readonly sourceSha256: string;
}

export const SHARE_SOURCE_ANCHORS: readonly ShareSourceAnchor[] = Object.freeze([
  Object.freeze({
    logicalId: 'div-000063-2009', rowIndex: 0, symbol: '000063',
    bonusField: 'dividStocksPs', reserveField: 'dividReserveToStockPs',
    bonusRatio: '0.000000', reserveRatio: '0.300000',
    cashBeforeTax: '0.3', cashAfterTaxSourceOnly: '0.27',
    recordDate: '2009-06-04', exDate: '2009-06-05', shareListingDate: '2009-06-05', payDate: '2009-06-05',
    sourceSha256: '2565f890141e983d06baf96323470e72d3cedf61c183917bbc0bc29bb9ded0fd',
  }),
  Object.freeze({
    logicalId: 'div-000651-2009', rowIndex: 0, symbol: '000651',
    bonusField: 'dividStocksPs', reserveField: 'dividReserveToStockPs',
    bonusRatio: '0.000000', reserveRatio: '0.500000',
    cashBeforeTax: '0.3', cashAfterTaxSourceOnly: '0.27',
    recordDate: '2009-06-02', exDate: '2009-06-03', shareListingDate: '2009-06-03', payDate: '2009-06-03',
    sourceSha256: 'f5c925ebdeee25795c852523c05a5bd787c3e2b8166a888c14ff35a4415c7908',
  }),
  Object.freeze({
    logicalId: 'div-002230-2009', rowIndex: 0, symbol: '002230',
    bonusField: 'dividStocksPs', reserveField: 'dividReserveToStockPs',
    bonusRatio: '0.000000', reserveRatio: '0.500000',
    cashBeforeTax: '0.25', cashAfterTaxSourceOnly: '0.225',
    recordDate: '2009-05-21', exDate: '2009-05-22', shareListingDate: '2009-05-22', payDate: '2009-05-22',
    sourceSha256: 'dd2db17352b210228ce3c50d95ed3b142d9a80c797a843b6bfc54a5a4fab6be6',
  }),
  Object.freeze({
    logicalId: 'div-600089-2009', rowIndex: 0, symbol: '600089',
    bonusField: 'dividStocksPs', reserveField: 'dividReserveToStockPs',
    bonusRatio: '0.200000', reserveRatio: '0.300000',
    cashBeforeTax: '0.1', cashAfterTaxSourceOnly: '0.07',
    recordDate: '2009-06-02', exDate: '2009-06-03', shareListingDate: '2009-06-04', payDate: '2009-06-09',
    sourceSha256: 'ded8d32d30d59ac9879316db4d767afc7d1b03a238c463e5e0e9af2865e9d4de',
  }),
]);

/** The anchor of one logical id, or null. */
export function shareAnchorOf(logicalId: string): ShareSourceAnchor | null {
  return SHARE_SOURCE_ANCHORS.find((anchor) => anchor.logicalId === logicalId) ?? null;
}

/** The canonical calendar of the frozen twenty-day window (960 `results/report.json`). */
export const FIXED_WINDOW_SESSIONS: readonly string[] = Object.freeze([
  '2009-05-18', '2009-05-19', '2009-05-20', '2009-05-21', '2009-05-22',
  '2009-05-25', '2009-05-26', '2009-05-27', '2009-06-01', '2009-06-02',
  '2009-06-03', '2009-06-04', '2009-06-05', '2009-06-08', '2009-06-09',
  '2009-06-10', '2009-06-11', '2009-06-12', '2009-06-15', '2009-06-16', '2009-06-17',
]);

/** The frozen decision window of the fixed twenty days. */
export const FIXED_DECISION_DATES: readonly string[] = Object.freeze(FIXED_WINDOW_SESSIONS.slice(0, 20));

// ---------------------------------------------------------------------------
// The sealed fact root of input manifest 966
// ---------------------------------------------------------------------------

export const SEALED_FACT_ROOT = 'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-FACT-CLOSURE-20261114/CODEX_AUDIT/64d44c5a94afb78a205fca40a30e52838db1bfc784de58c5c237a737c0353749';
export const SEALED_FACT_ROOT_SHA256 = '0c73592800c5f92201115cc191c2e4dc06a88e331ee6393dff3f637c81da9168';
export const SEALED_FACT_MANIFEST_SHA256 = '64d44c5a94afb78a205fca40a30e52838db1bfc784de58c5c237a737c0353749';

/** The paths of the sealed package files this stage reads, relative to the sealed root. */
export const SEALED_FACT_FILES: readonly string[] = Object.freeze([
  'manifest.json',
  'SHA256SUMS',
  'diagnostic-policy.json',
  'results/window-raw-fields.jsonl',
  'results/all-provider-action-fields.jsonl',
  'results/report.json',
  'independent/effective-window-action-fields.json',
  'independent/independent-report.json',
  'actual-source-admission.json',
  'tools/actual-source-admission.cjs',
]);
