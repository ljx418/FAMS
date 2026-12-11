/**
 * Retrospective B — frozen contracts, private ports and pure primitives.
 *
 * Stage: LEADER-RETROSPECTIVE-B-20261115, attempt C0, implementation owner ClaudeCode.
 * Frozen contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1077_RETROSPECTIVE_B_IMPLEMENTATION_AND_RESEARCH_CONTRACT.md
 *   sha256 96cab728ca14700e5aa88295ccc2d3dd1f78216965799a2fd5eafbf3c017b724
 * Frozen inputs: 1078_RETROSPECTIVE_B_PINNED_INPUTS.json
 *   sha256 eec848fffbbfad9916b666796ccbf07a3c9f5642f7d9c133bb2cb331eebf32fe
 * Contract freeze receipt: 1081_RETROSPECTIVE_B_CONTRACT_FREEZE_RECEIPT.json
 * Prompt: 1082_CLAUDE_RETROSPECTIVE_B_UNIQUE_C0_PROMPT.md
 *   sha256 eb014881b4ced8565574279652fd10488703d13ebb2caf002395c9c143d5496a
 * Activation: 1083_RETROSPECTIVE_B_C0_ACTIVATION.json
 *
 * This file is private to the retrospective-B stage. It never modifies an accepted source.
 *
 * REUSE AND DELTA (contract 1077 §3): this file is a PRIVATE PORT of the accepted
 * daily-control V2 contracts module
 * (sha256 2981bc563cf7cbbb8d517d47db6c6eda21c06bde7b3452c0aeb8cd3b96289c1d,
 * backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.ts).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report. The pure numerical, canonical-hashing, lot-rule and price-limit
 * primitives are still READ-ONLY IMPORTED from the accepted daily-control V1 contracts
 * module (sha256 ae21b942696130fda64820195162d8bafaadcc13fcd3781dfcae008bff908739,
 * backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts);
 * nothing is copied and renamed there.
 *
 * The deltas of THIS port against daily-control V2 are exactly:
 *
 *   1. The stage identity is LEADER-RETROSPECTIVE-B-20261115 / attempt C0 and the bound
 *      hashes are the frozen 1077 contract and the frozen 1078 input manifest.
 *   2. The new scenario mode `RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX` and its
 *      policy object: the action set is PROVIDER_OBSERVED_ACTIONS_ONLY and the share
 *      tax is an explicit PRE_SHARE_TAX_DIAGNOSTIC (contract 1077 §2.1 and §2.3).
 *   3. The new dataset kind `RETROSPECTIVE_OBSERVED_ACTIONS`: it carries REAL source
 *      observations and is NEVER relabelled SYNTHETIC, and a SYNTHETIC dataset is never
 *      relabelled as a real projection (contract 1077 §1).
 *   4. The dataset gains an explicit `mode`, a separate `modelOverlays` list (model
 *      assumptions are never mixed into the source facts) and an `unknownLedger`
 *      (every UNKNOWN keeps its original value and is never upgraded).
 *   5. The share-tax obligation keeps its original classification; in the retrospective
 *      mode the scenario NEVER deducts an unknown share tax and never books it as a
 *      liability. The reported ACTUAL tax metric is null with an explicit excluded
 *      reason; the internal zero is never presented as a real zero tax.
 *   6. The two per-arm execution receipts (maxInvocations = 1 each, one nonce per arm,
 *      C4 bound to the R15 output manifest and the independent verification hash).
 *   7. The explicit historical-navigation exclusion of 1078: exactly one path plus its
 *      historical sha256, never generalised (contract 1077 §1 and M01).
 *   8. The fixed short-window screen (n = 20 intervals, 21 close nodes, hurdle
 *      (1.05)^(20/252)-1, close drawdown <= 0.20) and the annual-metric null rule
 *      (contract 1077 §6).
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

export const RETROSPECTIVE_B_CONTRACT_VERSION = 'leader.retrospective-b.v1.1';
export const RETROSPECTIVE_B_PROFILE_ID = 'ORIGINAL_ARC1_CONTROLS_NEXT_OPEN_RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX';
export const RETROSPECTIVE_B_STAGE_ID = 'LEADER-RETROSPECTIVE-B-20261115';
export const RETROSPECTIVE_B_ATTEMPT = 'R1';

/**
 * The one scenario mode of this stage.
 *
 * It is NOT the real strict-real mode and it is NOT a synthetic mode: it is a
 * source-limited retrospective scenario over provider-observed actions whose share tax
 * is explicitly NOT counted (contract 1077 §1 and §2.3).
 */
export const RETROSPECTIVE_B_MODE = 'RETROSPECTIVE_OBSERVED_ACTIONS_PRE_SHARE_TAX';

/** The share-tax treatment of the retrospective mode. */
export const RETROSPECTIVE_B_SHARE_TAX_TREATMENT = 'PRE_SHARE_TAX_DIAGNOSTIC';

/** The action-set policy of the retrospective mode. */
export const RETROSPECTIVE_B_ACTION_SET = 'PROVIDER_OBSERVED_ACTIONS_ONLY';

/** The reason that the actual share tax is excluded from the retrospective scenario. */
export const RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON =
  'SOURCE_ACTUAL_SHARE_TAX_UNKNOWN / PRE_SHARE_TAX_DIAGNOSTIC: the retrospective scenario is explicitly pre-share-tax and never books an unknown liability';

/** The eleven allow-listed source files of this stage (activation 1083). */
export const RETROSPECTIVE_B_SOURCE_FILES: readonly string[] = Object.freeze([
  ...['contracts', 'admission', 'state', 'decision', 'session', 'actions', 'independent-audit']
    .map((name) => `backend/src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/${name}.ts`),
  ...['fixtures', 'tests', 'run', 'verify']
    .map((name) => `backend/scripts/research/equity-leader-grid-backtest/retrospective-b/${name}.ts`),
]);

/** The exact hashes this stage is bound to (contract 1077, inputs 1078, prompt 1082). */
export const RETROSPECTIVE_B_BOUND_HASHES = Object.freeze({
  contract: '96cab728ca14700e5aa88295ccc2d3dd1f78216965799a2fd5eafbf3c017b724',
  inputs: 'eec848fffbbfad9916b666796ccbf07a3c9f5642f7d9c133bb2cb331eebf32fe',
  prompt: 'eb014881b4ced8565574279652fd10488703d13ebb2caf002395c9c143d5496a',
});

/**
 * The ONE explicit historical-navigation exclusion of 1078 (contract 1077 §1, M01).
 *
 * The path AND its historical sha256 are bound together. The exclusion is never
 * generalised: any other path, or the same path with any other sha256, is still
 * verified and still refuses the closure when it does not match.
 */
export const RETROSPECTIVE_B_HISTORICAL_NAVIGATION_EXCLUSION = Object.freeze({
  path: 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/895_REVISED_RESEARCH_AND_DELIVERY_MASTER_PLAN.md',
  sha256: 'c6c0b6ce9d611519b11896ffd34bf4b849f704a7db66721014a5c0e247119fb0',
  reason: 'mutable progress/navigation only; no numeric/source/policy consumption; retains original 966/917 bytes',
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
 * The frozen economic, lifecycle and screening policy of the retrospective-B profile.
 *
 * It is the SINGLE source of the policy: the sealed `policy.json`, the canonical policy
 * text that a per-arm receipt binds and the identity that the authorised runner
 * re-verifies before it consumes a receipt all read this object.
 */
export const RETROSPECTIVE_B_POLICY: Readonly<Record<string, unknown>> = Object.freeze({
  schemaVersion: 'leader.retrospective-b.policy.v1',
  mode: RETROSPECTIVE_B_MODE,
  actionSet: RETROSPECTIVE_B_ACTION_SET,
  shareTaxTreatment: RETROSPECTIVE_B_SHARE_TAX_TREATMENT,
  shareTaxExcludedReason: RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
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
  shareLifecycle: ['RECORD_CLOSE_ENTITLEMENT', 'EX_OPEN_CONFIRMATION', 'LISTING_SESSION_OPEN_UNLOCK'],
  shareFactor: 'F = 1 + BONUS_RATIO + RESERVE_RATIO (exact rational)',
  orderConversion: 'ORIGINAL_REQUESTED * F, EXACT INTEGER REQUIRED, QUANTISED TO THE ORIGINAL LOT SEMANTICS',
  accountBandComparison: 'EXACT_INTEGER_CROSS_MULTIPLICATION_NO_PRE_ROUNDING',
  priceLimitResolution: 'ONE_APPLICABLE_DATED_RULE_BY_ST_STATUS_OR_SESSION_OVERRIDE',
  rightsCoverage: 'UNKNOWN_EXPLICIT: an unobserved rights component is never upgraded into "no rights" and the scenario assumes no unobserved event occurs',
  causalIsolation: 'A_DECISION_READS_ONLY_FACTS_UP_TO_AND_INCLUDING_D: the next session open, volume, status and ex-reference are never read at D',
  modelAssumptions: [
    'MODEL_ASSUMPTION_ORDINARY_A_SHARE_LOT_RULES',
    'MODEL_ASSUMPTION_SYMMETRIC_PRICE_LIMIT_BANDS',
    'MODEL_ASSUMPTION_TICK_0_01_CNY',
    'MODEL_ASSUMPTION_T_PLUS_1_SETTLEMENT',
    'MODEL_ASSUMPTION_FIVE_BP_ALL_IN_NO_EXTRA_TAX_STACK',
    'MODEL_ASSUMPTION_FIXED_20_PERCENT_DIVIDEND_WITHHOLDING',
    'MODEL_ASSUMPTION_PRICE_LIMIT_RULES_OF_916',
    'MODEL_ASSUMPTION_SYNTHETIC_FIXTURE_PRICES_CALENDAR_AND_UNIVERSE',
  ],
  forbidden: [
    'GRADUAL_REBUILD', 'SEVENTY_PERCENT_CORE_CONTROL', 'GRID', 'PRICE_BAND', 'QFQ_AS_RAW',
    'FORCED_LIQUIDATION', 'FRACTIONAL_ROUNDING', 'SHARE_TAX_DEFAULT_ZERO', 'REAL_DATA_RELABELLED_SYNTHETIC',
    'UNKNOWN_UPGRADED_TO_SOURCE_FACT', 'TUNING', 'WINDOW_EXTENSION', 'ARM_SUBSTITUTION', 'ECONOMIC_RETRY',
  ],
  screen: {
    kind: 'SHORT_WINDOW_DESCRIPTIVE_SCREEN_ONLY',
    fullExecutionIntervals: 20,
    curveCloseNodes: 21,
    initialCashFen: 10_000_000,
    hurdleFormula: '(1.05)^(20/252)-1',
    minimumAnnual: 0.05,
    maximumDrawdown: 0.2,
    annualMetricNullIfSessionsBelow: 252,
    equalityPasses: true,
    screenArmPrimary: 'c4-overheat-only-stock-ablation',
    comparator: 'r15-band6',
  },
});

/** The canonical policy text: canonical JSON WITHOUT a trailing newline. */
export function retrospectivePolicyCanonicalText(): string {
  return canonicalJson(RETROSPECTIVE_B_POLICY);
}

/** The sha256 of the canonical policy text. */
export function retrospectivePolicyIdentitySha256(): string {
  return sha256Text(retrospectivePolicyCanonicalText());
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

/**
 * The signed claim kinds this stage can ever consume (contract 1077 §4).
 *
 * `SYNTHETIC` and `SYNTHETIC_WITH_REAL_ACTION_FIELDS` are engineering fixtures only.
 * `RETROSPECTIVE_OBSERVED_ACTIONS` is the real-source retrospective scenario; it is
 * never relabelled SYNTHETIC and a SYNTHETIC dataset never becomes a retrospective one.
 */
export type ControllerClaimKind = 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'RETROSPECTIVE_OBSERVED_ACTIONS';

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

/**
 * The kind of a dataset of this stage.
 *
 * `RETROSPECTIVE_OBSERVED_ACTIONS` carries REAL provider observations of the frozen
 * window. It is a source-limited retrospective scenario, NOT a historical point-in-time
 * reconstruction and NOT a synthetic fixture (contract 1077 §1).
 */
export type ShareDatasetKind = 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'RETROSPECTIVE_OBSERVED_ACTIONS';

/**
 * True when the dataset carries REAL source observations rather than synthetic ones.
 *
 * The retrospective scenario is real-source data; it is NEVER relabelled SYNTHETIC and a
 * synthetic fixture is NEVER promoted to a real-source dataset.
 */
export function isRealSourceKind(kind: ShareDatasetKind): boolean {
  return kind === 'RETROSPECTIVE_OBSERVED_ACTIONS';
}

/** The view of this dataset kind for the accepted daily-control V1 numeric admission. */
export function v1KindOf(kind: ShareDatasetKind): 'SYNTHETIC' | 'REAL_PROJECTION' {
  return isRealSourceKind(kind) ? 'REAL_PROJECTION' : 'SYNTHETIC';
}

/** One model overlay: an assumption that is NOT a source fact (contract 1077 §1). */
export interface ModelOverlay {
  readonly overlayId: string;
  readonly axis: string;
  readonly assumption: string;
  readonly value: unknown;
  readonly source: string;
  readonly classification: 'MODEL_ASSUMPTION';
}

/** One preserved UNKNOWN: the original value is kept and never upgraded. */
export interface UnknownLedgerEntry {
  readonly ledgerId: string;
  readonly axis: string;
  readonly subject: string;
  readonly originalValue: string | null;
  readonly classification: 'UNKNOWN';
  readonly reason: string;
  readonly sourceSha256: string | null;
}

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
    readonly schemaVersion: 'leader.retrospective-b.fact-approval.v1';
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
  /** The scenario mode of this dataset. It is part of the signed identity. */
  readonly mode: string;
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
  /** The model assumptions, listed SEPARATELY from the source facts. */
  readonly modelOverlays?: readonly ModelOverlay[];
  /** The preserved UNKNOWNs of this dataset; an UNKNOWN is never upgraded. */
  readonly unknownLedger?: readonly UnknownLedgerEntry[];
  readonly factEvidence?: ShareFactEvidence | null;
  readonly factApproval?: ShareFactApproval | null;
}

export function shareDatasetCanonicalObject(dataset: ShareDataset): Record<string, unknown> {
  const toRecord = (source: ReadonlyMap<string, readonly (number | null)[]>): Record<string, readonly (number | null)[]> =>
    Object.fromEntries([...source.entries()].sort(([left], [right]) => left.localeCompare(right)));
  return {
    kind: dataset.kind,
    mode: dataset.mode,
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
    modelOverlays: dataset.modelOverlays ? [...dataset.modelOverlays] : null,
    unknownLedger: dataset.unknownLedger ? [...dataset.unknownLedger] : null,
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
  if (claims.schemaVersion !== 'leader.retrospective-b.fact-approval.v1' || claims.stageId !== RETROSPECTIVE_B_STAGE_ID
    || claims.contractSha256 !== RETROSPECTIVE_B_BOUND_HASHES.contract || claims.inputManifestSha256 !== RETROSPECTIVE_B_BOUND_HASHES.inputs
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
    /**
     * The scenario-booked share tax. In the retrospective mode this is exactly '0'
     * because the scenario never deducts the unknown share tax; the ACTUAL tax is null
     * and is reported separately with its excluded reason.
     */
    readonly shareTaxFen: string;
    readonly shareTaxClassification: ShareTaxObligation['classification'];
    /** How the share tax of this issuance was treated by the scenario. */
    readonly shareTaxTreatment: 'DEDUCTED' | 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC';
    /** The reason of the exclusion; null when the tax was deducted. */
    readonly shareTaxExcludedReason: string | null;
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
  /** The scenario mode of this arm; it decides the share-tax treatment. */
  mode: string;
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
export function createShareArmState(armId: string, mode: string = RETROSPECTIVE_B_MODE): ShareArmState {
  return {
    armId,
    mode,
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
    mode: state.mode,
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

// ---------------------------------------------------------------------------
// The two per-arm execution receipts (contract 1077 §4 and M02)
// ---------------------------------------------------------------------------

/**
 * The claims of ONE per-arm execution receipt.
 *
 * There are exactly two of them: one for the R15 comparator arm and one for the C4
 * evaluation arm. Each of them has `maxInvocations = 1`, its own unique nonce and its
 * own arm identity; there is NO parent receipt that could ever be consumed for a second
 * arm. The C4 receipt additionally binds the ACTUAL R15 output manifest and the
 * ACTUAL independent verification result by their physical hashes.
 */
export interface ArmExecutionClaims {
  readonly schemaVersion: 'leader.retrospective-b.arm-claims.v1';
  readonly stageId: string;
  readonly attempt: string;
  /** The ONE arm this receipt authorises. */
  readonly armId: string;
  readonly mode: string;
  readonly kind: ControllerClaimKind;
  readonly fixtureId: string;
  readonly contractSha256: string;
  readonly inputManifestSha256: string;
  /** The hash of the exact source set of this stage. */
  readonly sourceSetSha256: string;
  /** The hash of the frozen economic, lifecycle and screening policy. */
  readonly policySha256: string;
  /** The hash of the exact dataset this receipt authorises. */
  readonly datasetSha256: string;
  /** The native work directory identity: `native-work:<dev>:<ino>`. */
  readonly jobIdentity: string;
  readonly initialCashFen: number;
  readonly feeBpsOneWay: number;
  readonly firstDecision: string;
  readonly lastDecision: string;
  /** Always 1: a receipt authorises exactly one producer invocation of one arm. */
  readonly maxInvocations: number;
  /** The unique nonce of THIS arm. */
  readonly nonce: string;
  readonly expiresAt: string;
  /** The hash of the R15 output manifest; C4 only, null for R15. */
  readonly r15OutputManifestSha256: string | null;
  /** The hash of the independent R15 verification result; C4 only, null for R15. */
  readonly r15VerificationSha256: string | null;
  readonly issuedBy: 'Codex';
}

/** The signed per-arm receipt of the native controller. */
export interface ArmExecutionReceipt {
  readonly schemaVersion: string;
  readonly algorithm: 'ed25519';
  readonly publicKeySha256: string;
  readonly claims: ArmExecutionClaims;
  readonly signatureBase64: string;
}

/**
 * The context the CALLER expects.
 *
 * It is NEVER taken from the receipt. It does NOT carry the dataset, the policy or the
 * source-set identity: those three are recomputed by the gate from the ACTUAL input and
 * from the ACTUAL files, so a caller can never bind a receipt to an input of its own
 * choosing (contract 1077 §4).
 */
export interface ExpectedArmContext {
  readonly armId: string;
  readonly kind: ControllerClaimKind;
  readonly fixtureId: string;
  readonly jobIdentity: string;
  readonly initialCashFen: number;
  readonly feeBpsOneWay: number;
  readonly firstDecision: string;
  readonly lastDecision: string;
  readonly maxInvocations: number;
  readonly nonce: string;
  readonly now: string;
}

// ---------------------------------------------------------------------------
// The fixed short-window screen (contract 1077 §6)
// ---------------------------------------------------------------------------

/** The number of complete execution intervals of the frozen window. */
export const SCREEN_FULL_EXECUTION_INTERVALS = 20;
/** The number of close nodes of the frozen equity curve (20 decisions + the final E). */
export const SCREEN_CURVE_CLOSE_NODES = 21;
/** The initial cash of one arm, in fen. */
export const SCREEN_INITIAL_CASH_FEN = 10_000_000;
/** The minimum annual return of the user target. */
export const SCREEN_MINIMUM_ANNUAL = 0.05;
/** The maximum close drawdown of the user target. */
export const SCREEN_MAXIMUM_DRAWDOWN = 0.2;
/** Below this number of sessions the annual performance metric is null. */
export const SCREEN_ANNUAL_NULL_IF_SESSIONS_BELOW = 252;

/**
 * The number of decimal digits of the fixed-point hurdle.
 *
 * The hurdle (1.05)^(20/252)-1 is irrational; it is therefore represented as an exact
 * 60-decimal fixed-point value with a proven interval [lower, upper) of width 10^-60.
 * The screen predicate compares an EXACT rational return against that interval, so a
 * boundary decision never depends on a displayed rounding.
 */
export const SCREEN_HURDLE_DIGITS = 60;

/**
 * The fixed-point compound factor: floor((105/100)^(20/252) * 10^60).
 *
 * It is computed with integer arithmetic only: (105/100)^(20/252) is the 252-nth root
 * of (105/100)^20, and the root is found by an exact integer binary search.
 */
export function screenCompoundFactorFixedPoint(): bigint {
  const digits = SCREEN_HURDLE_DIGITS;
  const numerator = 105n ** 20n;
  const denominator = 100n ** 20n;
  // M = floor( (numerator/denominator) * 10^(252*digits) ); then floor(M^(1/252)) is the
  // fixed-point compound factor with `digits` decimals.
  const scaled = (numerator * 10n ** BigInt(252 * digits)) / denominator;
  return integerNthRoot(scaled, 252n);
}

/** The fixed-point hurdle: the compound factor minus one, in the same scale. */
export function screenHurdleFixedPoint(): bigint {
  return screenCompoundFactorFixedPoint() - 10n ** BigInt(SCREEN_HURDLE_DIGITS);
}

/** The exact integer n-th root of a non-negative integer, by binary search. */
export function integerNthRoot(value: bigint, n: bigint): bigint {
  if (n <= 0n) throw new ShareLifecycleFailure('ADMISSION_BLOCKED', 'ROOT_REFUSED:non_positive_degree');
  if (value < 0n) throw new ShareLifecycleFailure('ADMISSION_BLOCKED', 'ROOT_REFUSED:negative_value');
  if (n === 1n) return value;
  if (value === 0n) return 0n;
  let low = 0n;
  let high = 1n;
  // Find an upper bound: 2^ceil(bits/n) is above the root.
  const bits = value.toString(2).length;
  const boundBits = Math.ceil(bits / Number(n)) + 1;
  high = 1n << BigInt(boundBits);
  while (low < high) {
    const mid = (low + high) / 2n;
    const power = mid ** n;
    if (power <= value) low = mid + 1n;
    else high = mid;
  }
  return low - 1n;
}

/**
 * The exact decimal text of the fixed-point hurdle.
 *
 * It is the hurdle minus one (the fixed-point value already includes the +1 of the
 * compound factor), rendered with `SCREEN_HURDLE_DIGITS` decimals.
 */
export function screenHurdleDecimal(): string {
  const value = screenHurdleFixedPoint();
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const text = absolute.toString().padStart(SCREEN_HURDLE_DIGITS + 1, '0');
  const integerPart = text.slice(0, text.length - SCREEN_HURDLE_DIGITS);
  const fractionPart = text.slice(text.length - SCREEN_HURDLE_DIGITS);
  return `${negative ? '-' : ''}${integerPart}.${fractionPart}`;
}

/** The exact rational form of the maximum close drawdown of the screen. */
export function screenMaximumDrawdownRational(): Rational {
  return rational(BigInt(Math.round(SCREEN_MAXIMUM_DRAWDOWN * 1_000_000)), 1_000_000n);
}

/** The comparison of an exact rational return against the fixed-point hurdle. */
export type HurdleComparison = 'AT_LEAST' | 'BELOW' | 'AMBIGUOUS_WITHIN_ONE_UNIT_IN_THE_LAST_PLACE';

/**
 * The exact boundary predicate of the screen.
 *
 * The hurdle H lies in [lower, upper) where lower = fixed/10^60 and
 * upper = (fixed+1)/10^60. A return that is at least `upper` is certainly at least H; a
 * return below `lower` is certainly below H; anything else is reported as ambiguous and
 * is NEVER silently rounded into a pass or a fail.
 */
export function compareReturnToHurdle(value: Rational): HurdleComparison {
  const scale = 10n ** BigInt(SCREEN_HURDLE_DIGITS);
  const hurdle = screenHurdleFixedPoint();
  const lower = rational(hurdle, scale);
  const upper = rational(hurdle + 1n, scale);
  if (rationalCompare(value, upper) >= 0) return 'AT_LEAST';
  if (rationalCompare(value, lower) < 0) return 'BELOW';
  return 'AMBIGUOUS_WITHIN_ONE_UNIT_IN_THE_LAST_PLACE';
}

/** The screen status of one arm. */
export type ScreenStatus = 'SCREEN_PASS_ANNUAL_UNPROVEN' | 'SCREEN_FAIL';

/** The result of the fixed short-window screen of one arm. */
export interface ScreenEvaluation {
  readonly armId: string;
  readonly mode: string;
  /** The number of complete execution intervals; it must be exactly 20. */
  readonly executionIntervals: number;
  /** The number of close nodes of the curve; it must be exactly 21. */
  readonly closeNodes: number;
  readonly initialCashFen: number;
  readonly finalEquityFen: number;
  /**
   * The exact scenario return: final equity / initial cash - 1.
   *
   * It is published as the EXACT decimal text of the rational (a terminating decimal,
   * or `numerator/denominator` when it does not terminate), so the published package
   * never carries a lossy floating approximation of the screen.
   */
  readonly scenarioReturn: string;
  /** The exact close-based maximum drawdown, as an exact decimal text. */
  readonly maxCloseDrawdown: string;
  /** The exact descriptive hurdle (1.05)^(20/252)-1, as an exact decimal text. */
  readonly hurdle: string;
  readonly status: ScreenStatus;
  /** The reason of the status: the failing predicate, or the pass reason. */
  readonly reason: string;
  /** The annual performance metric is ALWAYS null for this window. */
  readonly annualPerformance: null;
  readonly annualPerformanceReason: string;
  /** True when the window does not contain the full 20 intervals / 21 close nodes. */
  readonly incomplete: boolean;
}

/** The final research decision of the two arms (contract 1077 §6). */
export type ResearchDecision =
  | 'STOP_THIS_FROZEN_C4_BRANCH'
  | 'SHORT_WINDOW_SCREEN_ONLY_ANNUAL_UNPROVEN'
  | 'PERFORMANCE_UNDETERMINED_ENGINEERING_STOP';

/** The two-arm comparison of the frozen window. */
export interface ArmComparison {
  readonly mode: string;
  readonly r15: ScreenEvaluation | null;
  readonly c4: ScreenEvaluation | null;
  readonly decision: ResearchDecision;
  readonly decisionReason: string;
  /** True when either arm is engineering-incomplete; the economics are then undetermined. */
  readonly engineeringIncomplete: boolean;
}

// ---------------------------------------------------------------------------
// The causal isolation of the decision session (contract 1077 §2.2)
// ---------------------------------------------------------------------------

/**
 * The EXACT set of the facts that a decision session is allowed to read.
 *
 * Everything after the decision session belongs to the execution session and must
 * never influence the decision, the targets or the buy reservations.
 */
export const DECISION_VISIBLE_AXES: readonly string[] = Object.freeze([
  'QFQ_CLOSE_THROUGH_D', 'VOLUME_THROUGH_D', 'BENCHMARK_THROUGH_D', 'GROUP_SERIES_THROUGH_D',
  'RAW_CLOSE_THROUGH_D', 'HELD_SET_AT_D', 'RISK_STATE_AFTER_D_CLOSE', 'DATED_RULES_KNOWN_AT_D',
]);

/** The axes that a decision session must never read. */
export const DECISION_FORBIDDEN_AXES: readonly string[] = Object.freeze([
  'E_RAW_OPEN', 'E_RAW_VOLUME', 'E_ST_STATUS', 'E_EX_REFERENCE', 'E_RAW_CLOSE', 'E_RAW_HIGH', 'E_RAW_LOW',
]);

// ---------------------------------------------------------------------------
// The sealed package kinds of this stage (R1 IR01 / IR03 / IR06)
// ---------------------------------------------------------------------------

/**
 * The kind of a sealed package.
 *
 * `ONE_ARM` is the immutable artifact of exactly one arm; `DUAL_ARM` is the fixed
 * comparison that is written only after the second arm has completed; the synthetic
 * catalogue package is the engineering fixture set. The kind is part of the package
 * identity and the verifier never treats one kind as another.
 */
export type ScenarioPackageKind = 'ONE_ARM' | 'DUAL_ARM' | 'SYNTHETIC_CATALOGUE';

/**
 * The exact file set of every sealed package of this stage.
 *
 * The set is identical for the one-arm and the dual-arm package: the arms live inside
 * the same payload files and the screen file carries the arm screen (ONE_ARM) or the
 * fixed comparison (DUAL_ARM).
 */
export const RETROSPECTIVE_B_PACKAGE_FILES: readonly string[] = Object.freeze([
  'config.json',
  'inputs.json',
  'policy.json',
  'decisions.jsonl',
  'sessions.jsonl',
  'actions.jsonl',
  'final-state.json',
  'report.json',
  'screen.json',
  'manifest.json',
  'SHA256SUMS',
  'source/sources.json',
]);

/**
 * The exact file set of the synthetic catalogue package.
 *
 * It is the engineering fixture catalogue of the stage: it carries every synthetic
 * fixture, its expectation and the read-only admission of the real window. It is a
 * DIFFERENT kind of package and the verifier never treats one kind as another.
 */
export const RETROSPECTIVE_B_CATALOGUE_PACKAGE_FILES: readonly string[] = Object.freeze([
  'config.json',
  'decisions.jsonl',
  'final-state.json',
  'independent-report.json',
  'inputs.json',
  'manifest.json',
  'policy.json',
  'report.json',
  'sessions.jsonl',
  'SHA256SUMS',
  'field-source-map.json',
  'real-admission.json',
  'fixture-catalogue.json',
  'screen.json',
  'source/sources.json',
]);

/** One finding of an independent package verification. */
export interface PackageVerificationFinding {
  readonly id: string;
  readonly detail: string;
  readonly locator: string;
}

/**
 * The machine-readable result of an independent package verification.
 *
 * It is the artifact that the C4 arm binds: it carries stable fields (the arm, the
 * status, the job, the dataset, the source set, the policy and the pinned manifest)
 * so that the next arm never has to trust a caller-supplied boolean or a detached
 * digest.
 */
export interface ArmVerificationResult {
  readonly schemaVersion: 'leader.retrospective-b.arm-verification.v1';
  readonly ok: boolean;
  readonly packageRoot: string;
  readonly packageKind: ScenarioPackageKind;
  readonly armId: string;
  /** COMPLETED only when the sealed arm ran to its end and verified. */
  readonly status: 'COMPLETED' | 'FAILED' | 'ABSENT';
  readonly mode: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly jobIdentity: string;
  readonly datasetSha256: string;
  readonly sourceSetSha256: string;
  readonly policySha256: string;
  readonly contractSha256: string;
  readonly inputManifestSha256: string;
  readonly receiptSha256: string | null;
  readonly manifestSha256: string;
  readonly rootSha256: string;
  readonly checks: number;
  readonly findings: readonly PackageVerificationFinding[];
}

/**
 * The durable failure terminal of a consumed execution failure (contract 1077 §8, M04).
 *
 * A failure never refunds the receipt, never re-opens the arm and never reports a
 * successful economic result. When the process is killed from outside, the native
 * supervisor writes this record; the economic success fields stay null.
 */
export interface FailureTerminal {
  readonly schemaVersion: 'leader.retrospective-b.failure-terminal.v1';
  readonly stageId: string;
  readonly attempt: string;
  readonly armId: string;
  readonly status: 'FAILED' | 'KILLED' | 'TIMED_OUT';
  readonly jobIdentity: string;
  readonly receiptPath: string | null;
  readonly receiptSha256: string | null;
  readonly consumptionMarkerPath: string | null;
  readonly consumptionMarkerSha256: string | null;
  /** The number of producer entries; it is at least 1 once the marker exists. */
  readonly producerInvocations: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timeout: boolean;
  /** The last COMPLETE session, or null when it cannot be proven. */
  readonly lastCompleteSession: number | null;
  /** The economic success fields are ALWAYS null in a failure terminal. */
  readonly economicSuccess: null;
  readonly notStartedArms: readonly string[];
  readonly persistedPaths: readonly string[];
  readonly retryForbidden: true;
  readonly priorEconomicExecutions: number;
  readonly actualEconomicExecutions: number;
}
