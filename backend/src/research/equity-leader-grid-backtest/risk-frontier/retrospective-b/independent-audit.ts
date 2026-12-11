/**
 * Retrospective B — the independent accounting oracle and the candidate audit.
 *
 * PRIVATE PORT of the accepted daily-control V2 `independent-audit.ts`
 * (sha256 38fd92f2517f2720d1c63dd463c4b757ea898b1d478cfcac0cc61137987c8d5a).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * This module is INDEPENDENT of the producer. It never calls the producer's state,
 * session, decision or action transitions, and it never believes a report boolean or a
 * self-reported fill. It rebuilds the whole ledger from
 *
 *   - the input dataset (prices, calendar, corporate actions) and
 *   - the persisted ATTEMPT records (the observable orders that were made), and
 *
 * and it then compares its own numbers with the persisted numbers field by field.
 *
 * DELTA against daily-control V2 `independent-audit.ts`:
 *   - the independent ledger carries the scenario mode and NEVER deducts a share-tax
 *     liability in the retrospective mode: the actual share tax of the observed actions
 *     is UNKNOWN and an unknown liability is never booked as zero (contract 1077 §2.3);
 *   - the exclusion of the share tax is an INDEPENDENTLY recomputed event, not a
 *     producer boolean;
 *   - the short-window screen and the close drawdown are recomputed independently from
 *     the independently rebuilt curve, and the persisted screen is compared with them
 *     field by field (contract 1077 §6);
 *   - the expected sets (arms, sessions, intents, fills, actions) come from the fixture
 *     catalogue, NEVER from the candidate output.
 *
 * REUSE AND DELTA against daily-control V1 `independent-audit.ts`
 * (sha256 e1b0f8d394cf4cdcc3377656436c37f5b3754363dc94b8ff993e1f514f98a68d):
 *   - `recomputeSignalFacts`, `recomputeSelection` and `auditUnderwaterEpisodes` are
 *     READ-ONLY IMPORTED: they are the unchanged independent signal and selection logic
 *     of the accepted V1 audit and they contain no producer transition.
 *   - the share, tax, conversion and basis oracle is written against the economic
 *     projection (tradable / buy-T+1 / pending-listing).
 */

import {
  Arc1OriginalConfig,
  ARC1_R15_CONFIG,
  ARC1_C4_CONFIG,
  ONE_RATIONAL,
  Rational,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
  SCREEN_ANNUAL_NULL_IF_SESSIONS_BELOW,
  SCREEN_CURVE_CLOSE_NODES,
  SCREEN_FULL_EXECUTION_INTERVALS,
  SCREEN_INITIAL_CASH_FEN,
  ScreenEvaluation,
  ShareDataset,
  ShareLifecycleAction,
  ZERO_RATIONAL,
  canonicalJson,
  canonicalSha256,
  approvedFactEvidence,
  compareReturnToHurdle,
  isRealSourceKind,
  resolveApplicableLimit,
  resolveLimitFor,
  halfUpDivide,
  rational,
  rationalAdd,
  rationalCompare,
  rationalFromDecimal,
  rationalIsInteger,
  rationalMul,
  rationalSub,
  rationalToDecimalString,
  shareAnchorOf,
  screenHurdleFixedPoint,
  screenMaximumDrawdownRational,
  verifyOriginalConfig,
  v1KindOf,
} from './contracts.js';
import type { DailyDataset } from '../daily-control-v1/contracts.js';
import type { ShareDecisionResult, ShareOrderIntent, ShareRiskRow, ShareTargetRow } from './decision.js';
import type { ShareOrderAttempt, ShareFillRecord } from './session.js';
import {
  auditUnderwaterEpisodes,
  recomputeSelection,
  recomputeSignalFacts,
} from '../daily-control-v1/independent-audit.js';

// ---------------------------------------------------------------------------
// The persisted shapes
// ---------------------------------------------------------------------------

export interface PersistedShareAttempt {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQty: number;
  readonly outcome: string;
  readonly reasonCode: string;
  readonly strategyReasonCode: string;
  readonly referenceOpenFen: number | null;
  readonly fillPriceFen: number | null;
  readonly filledQty: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  readonly conversion: PersistedConversion | null;
}

export interface PersistedConversion {
  readonly orderId: string;
  readonly symbol: string;
  readonly actionId: string | null;
  readonly factor: string;
  readonly originalRequestedQty: number;
  readonly exactConvertedQty: string;
  readonly quantizedQty: number;
  readonly tradableLimitQty: number;
  readonly filledQty: number;
  readonly expiredQty: number;
  readonly reservationBeforeFen: number;
  readonly reservationAfterFen: number;
}

export interface PersistedShareFill {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: number;
  readonly referenceOpenFen: number;
  readonly fillPriceFen: number;
  readonly notionalFen: number;
  readonly feeFen: number;
  readonly cashDeltaFen: number;
  readonly realizedPnlFen: string;
  readonly releasedBasisFen: string;
  readonly strategyReasonCode: string;
  readonly date: string;
  readonly sessionIndex: number;
}

export interface PersistedSharePosition {
  readonly symbol: string;
  readonly economicQty: number;
  readonly tradableQty: number;
  readonly buyT1Qty: number;
  readonly pendingListingQty: number;
  readonly closeFen: number | null;
  readonly marketValueFen: number;
  readonly stale: boolean;
}

export interface PersistedShareSession {
  readonly fixtureId: string;
  readonly armId: string;
  readonly stateAtClose: import('./state.js').PersistedShareArmState;
  readonly sessionIndex: number;
  readonly windowIndex: number;
  readonly date: string;
  readonly attempts: readonly PersistedShareAttempt[];
  readonly fills: readonly PersistedShareFill[];
  readonly dividendEvents: readonly { readonly actionId: string; readonly symbol: string; readonly event: string; readonly entitledQty: number; readonly grossFen: number; readonly taxFen: number; readonly netFen: number }[];
  readonly actionEvents: readonly { readonly actionId: string; readonly symbol: string; readonly event: string; readonly date: string; readonly detail: Readonly<Record<string, unknown>> }[];
  readonly positions: readonly PersistedSharePosition[];
  readonly marketValueFen: number;
  readonly cashFen: number;
  readonly dividendAssetsFen: number;
  readonly shareTaxLiabilityFen: number;
  readonly equityFen: number;
  readonly navFen: number;
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly reservedFenAtClose: number;
  readonly decision: PersistedShareDecision | null;
}

export interface PersistedShareDecision {
  readonly fixtureId: string;
  readonly sourceDecision: import('./decision.js').ShareDecisionResult;
  readonly armId: string;
  readonly decisionSessionIndex: number;
  readonly executionSessionIndex: number;
  readonly decisionDate: string;
  readonly executionDate: string;
  readonly heldSymbols: readonly string[];
  readonly selectedSymbols: readonly string[];
  readonly riskRows: readonly { readonly symbol: string; readonly economicQty: number; readonly tradableQty: number; readonly pendingListingQty: number; readonly gain: number; readonly riskReason: string | null }[];
  readonly targets: readonly { readonly symbol: string; readonly currentQty: number; readonly targetQty: number; readonly deltaQty: number; readonly riskReason: string | null }[];
  readonly intents: readonly { readonly orderId: string; readonly symbol: string; readonly side: string; readonly requestedQty: number; readonly reasonCode: string; readonly fullLiquidationIntent: boolean }[];
  readonly regime: string;
}

export interface PersistedShareArm {
  readonly armId: string;
  /** The fixture the arm belongs to; empty for a single fixture package. */
  readonly fixtureId?: string;
  readonly sessions: readonly PersistedShareSession[];
  readonly decisions: readonly PersistedShareDecision[];
  readonly finalState: import('./state.js').PersistedShareArmState & {
    readonly fixtureId: string;
    readonly armId: string;
    readonly cashFen: number;
    readonly reservedFenAtEnd: number;
  };
  readonly report: import('./session.js').ShareArmReport;
}

/** The expected sets of one fixture, taken from the catalogue and never from the output. */
export interface FixtureExpectation {
  readonly fixtureId: string;
  readonly kind: string;
  readonly symbol: string;
  readonly armIds: readonly string[];
  readonly sessionDates: readonly string[];
  readonly decisionDates: readonly string[];
  readonly expectedActions: readonly {
    readonly actionId: string;
    readonly symbol: string;
    readonly recordDate: string;
    readonly exDate: string;
    readonly shareListingDate: string | null;
    readonly payDate: string;
    readonly entitledQty: number;
    readonly bonusQty: number;
    readonly transferQty: number;
  }[];
  readonly expectedIntents: readonly { readonly armId: string; readonly decisionDate: string; readonly symbol: string; readonly side: string; readonly requestedQty: number }[];
  readonly expectedFills: readonly { readonly armId: string; readonly date: string; readonly symbol: string; readonly side: string; readonly quantity: number }[];
  readonly expectedFinalHoldings: readonly { readonly armId: string; readonly symbol: string; readonly economicQty: number; readonly tradableQty: number; readonly pendingListingQty: number }[];
}

export interface AuditFinding {
  readonly id: string;
  readonly severity: 'BLOCKING' | 'ADVISORY';
  readonly detail: string;
  readonly locator: string;
}

export interface AuditResult {
  readonly ok: boolean;
  readonly checks: number;
  readonly findings: readonly AuditFinding[];
  readonly armSummaries: readonly {
    readonly armId: string;
    readonly finalEquityFen: number;
    readonly closureResidualFen: number;
    readonly recomputedFinalEquityFen: number;
    readonly recomputedCashFen: number;
    readonly recomputedMarketValueFen: number;
    readonly recomputedShareTaxFen: number;
    readonly shareConservationOk: boolean;
    readonly basisConservationOk: boolean;
  }[];
}

// ---------------------------------------------------------------------------
// The independent ledger
// ---------------------------------------------------------------------------

interface AuditLot {
  readonly lotId: string;
  readonly kind: 'PURCHASE' | 'BONUS' | 'RESERVE';
  qty: Rational;
  tradable: Rational;
  readonly acquiredDate: string;
  readonly listDate: string | null;
  /** True when the lot may be sold at all: settled for a purchase, listed for a bonus. */
  available: boolean;
}

interface AuditHolding {
  readonly symbol: string;
  tradable: Rational;
  buyT1: Rational;
  pending: Rational;
  basis: Rational;
  lots: AuditLot[];
  signalCost: number;
  signalPeak: number;
  firstEntryDate: string;
  lastBuyDate: string | null;
  tier20Filled: boolean;
  tier35Filled: boolean;
}

interface AuditDividend {
  readonly actionId: string;
  readonly symbol: string;
  entitledQty: number;
  grossFen: number;
  taxFen: number;
  netFen: number;
  state: 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE';
}

interface AuditTax {
  readonly actionId: string;
  readonly symbol: string;
  amount: Rational;
  recognised: boolean;
  paid: boolean;
}

interface AuditArm {
  readonly armId: string;
  /** The scenario mode of the arm; it decides the share-tax treatment. */
  readonly mode: string;
  cash: number;
  readonly holdings: Map<string, AuditHolding>;
  readonly dividends: Map<string, AuditDividend>;
  readonly taxes: Map<string, AuditTax>;
  readonly entitlements: Map<string, { qty: Rational; basis: Rational }>;
  readonly reservations: Map<string, { orderId: string; symbol: string; requestedQty: number; reservedFen: number; createdAtSessionIndex: number }>;
  reportingPeak: number;
  localPeak: number;
  recoveryCounter: number;
  cooldownUntilIndex: number;
  readonly issuances: Map<string, NonNullable<import('./contracts.js').EntitlementSnapshot['issuance']>>;
}

function addRat(left: Rational, right: Rational): Rational {
  return rationalAdd(left, right);
}

function subRat(left: Rational, right: Rational): Rational {
  return rationalSub(left, right);
}

function mulRat(left: Rational, right: Rational): Rational {
  return rationalMul(left, right);
}

function divRat(left: Rational, right: Rational): Rational {
  if (right.numerator === 0n) throw new Error('AUDIT_DIVISION_BY_ZERO');
  return rational(left.numerator * right.denominator, left.denominator * right.numerator);
}

/** The independent fee of one order: the same 5 bp all-in rule, recomputed here. */
function auditFeeFen(referenceFen: number, quantity: number): number {
  if (quantity === 0) return 0;
  return Number(halfUpDivide(BigInt(referenceFen) * BigInt(quantity) * 5n, 10000n));
}

/**
 * The independent rational CNY amount of the frozen cash dividend model.
 *
 * The amount is parsed into an exact rational number of fen and the total entitlement
 * is rounded half up ONCE at the total level, never per share.
 */
function auditRationalAmountFen(amountCny: string): { numeratorFen: bigint; denominator: bigint } {
  if (!/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(amountCny)) throw new Error('AUDIT_AMOUNT_REFUSED');
  const [whole, fraction = ''] = amountCny.split('.');
  let numerator = (BigInt(whole) * 10n ** BigInt(fraction.length) + BigInt(fraction.length > 0 ? fraction : '0')) * 100n;
  let denominator = 10n ** BigInt(fraction.length);
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  numerator /= a;
  denominator /= a;
  return { numeratorFen: numerator, denominator };
}

/**
 * The independent parser of a persisted exact rational.
 *
 * A rational whose decimal expansion does not terminate is persisted as
 * `numerator/denominator`; both forms are parsed exactly.
 */
function auditRationalText(text: string): Rational {
  if (/^-?\d+\/\d+$/.test(text)) {
    const [numerator, denominator] = text.split('/');
    return rational(BigInt(numerator), BigInt(denominator));
  }
  if (!/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(text)) throw new Error(`AUDIT_RATIONAL_REFUSED:${text}`);
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = body.split('.');
  const numerator = BigInt(whole) * 10n ** BigInt(fraction.length) + BigInt(fraction.length > 0 ? fraction : '0');
  return rational(negative ? -numerator : numerator, 10n ** BigInt(fraction.length));
}

/** The independent gross dividend of one entitlement, in fen. */
function auditGrossDividendFen(amountCny: string, entitledQty: number): number {
  const amount = auditRationalAmountFen(amountCny);
  return Number(halfUpDivide(amount.numeratorFen * BigInt(entitledQty), amount.denominator));
}

/** The independent 20% cash dividend withholding of a gross amount, in fen. */
function auditDividendTaxFen(grossFen: number): number {
  return Number(halfUpDivide(BigInt(grossFen) * 2000n, 10000n));
}

function economicOf(holding: AuditHolding): Rational {
  return addRat(addRat(holding.tradable, holding.buyT1), holding.pending);
}

function ensureHolding(arm: AuditArm, symbol: string): AuditHolding {
  const existing = arm.holdings.get(symbol);
  if (existing) return existing;
  const created: AuditHolding = {
    symbol,
    tradable: ZERO_RATIONAL,
    buyT1: ZERO_RATIONAL,
    pending: ZERO_RATIONAL,
    basis: ZERO_RATIONAL,
    lots: [],
    signalCost: 0,
    signalPeak: 0,
    firstEntryDate: '',
    lastBuyDate: null,
    tier20Filled: false,
    tier35Filled: false,
  };
  arm.holdings.set(symbol, created);
  return created;
}

function refreshAuditBuckets(holding: AuditHolding): void {
  let tradable = ZERO_RATIONAL;
  let buyT1 = ZERO_RATIONAL;
  let pending = ZERO_RATIONAL;
  for (const lot of holding.lots) {
    if (!lot.available) {
      if (lot.kind === 'PURCHASE') buyT1 = addRat(buyT1, lot.qty);
      else pending = addRat(pending, lot.qty);
      continue;
    }
    tradable = addRat(tradable, lot.tradable);
  }
  holding.tradable = tradable;
  holding.buyT1 = buyT1;
  holding.pending = pending;
}

/** The first canonical session on or after a date. */
function firstOnOrAfter(calendar: readonly string[], date: string): string | null {
  for (const session of calendar) if (session >= date) return session;
  return null;
}

/** Independent control port from accepted V1 audit, with economic (not sellable)
 * quantity. No producer decision/state/action/session function is imported or called. */
function deriveControl(
  dataset: ShareDataset, config: Arc1OriginalConfig, ledger: AuditArm,
  sessionIndex: number, windowIndex: number, equityFen: number,
): ShareDecisionResult {
  const numeric: DailyDataset = { ...dataset, kind: v1KindOf(dataset.kind), corporateActions: [] };
  const facts = recomputeSignalFacts(numeric, config, sessionIndex);
  const heldSymbols = [...ledger.holdings.values()].filter((holding) => economicOf(holding).numerator > 0n)
    .map((holding) => holding.symbol).sort();
  const selection = recomputeSelection(config, facts.groupRanks, facts.stockRanks, new Set(heldSymbols));
  ledger.recoveryCounter = facts.breadth60 >= 0.60 && facts.regime !== 'riskOff' ? ledger.recoveryCounter + 1 : 0;
  const recovering = config.confirmedRecovery === true && ledger.recoveryCounter >= 5;
  const globalDrawdown = ledger.reportingPeak > 0 ? (ledger.reportingPeak - equityFen) / ledger.reportingPeak : 0;
  const globalRiskScale = config.defensiveRecovery && globalDrawdown >= 0.12 ? (recovering ? 0.60 : 0.35) : 1;
  if (windowIndex === ledger.cooldownUntilIndex + 1) ledger.localPeak = equityFen;
  ledger.localPeak = Math.max(ledger.localPeak, equityFen);
  const accountDrawdown = ledger.localPeak > 0 ? (ledger.localPeak - equityFen) / ledger.localPeak : 0;
  if (accountDrawdown >= config.portfolioExit && windowIndex > ledger.cooldownUntilIndex) ledger.cooldownUntilIndex = windowIndex + 20;
  const localRiskScale = accountDrawdown >= config.portfolioBrake ? (recovering ? 0.80 : 0.50) : 1;
  const regime = facts.regime as ShareDecisionResult['signal']['regime'];
  const marketBudget = Number(config.exposure[regime] ?? 0);
  const inCooldown = ledger.cooldownUntilIndex >= 0 && windowIndex <= ledger.cooldownUntilIndex;
  const targetExposure = inCooldown ? 0 : marketBudget * localRiskScale * globalRiskScale;
  const riskRows: ShareRiskRow[] = [];
  for (const symbol of heldSymbols) {
    const holding = ledger.holdings.get(symbol)!;
    const close = dataset.qfqClose.get(symbol)?.[sessionIndex];
    if (close == null || !Number.isFinite(close)) continue;
    const gain = holding.signalCost > 0 ? close / holding.signalCost - 1 : 0;
    const first = Math.max(0, dataset.calendar.indexOf(holding.firstEntryDate));
    let peak = 0;
    for (let i = first; i <= sessionIndex; i += 1) {
      const value = dataset.qfqClose.get(symbol)?.[i];
      if (value != null && Number.isFinite(value)) peak = Math.max(peak, value);
    }
    const trailingDrawdown = peak > 0 ? close / peak - 1 : 0;
    let riskReason: ShareRiskRow['riskReason'] = null;
    if (gain <= -config.stopLoss) riskReason = 'HARD_STOP';
    else if (peak / holding.signalCost - 1 >= config.trailingActivation && trailingDrawdown <= -config.trailingDrawdown) riskReason = 'TRAILING_STOP';
    else if (!holding.tier35Filled && gain >= 0.35) riskReason = 'PROFIT_TIER_2';
    else if (!holding.tier20Filled && gain >= 0.20) riskReason = 'PROFIT_TIER_1';
    const triggeredTierCount = Number(holding.tier20Filled) + Number(holding.tier35Filled)
      + Number(riskReason === 'PROFIT_TIER_1' || riskReason === 'PROFIT_TIER_2');
    riskRows.push({ symbol, economicQty: Number(economicOf(holding).numerator), tradableQty: Number(holding.tradable.numerator),
      pendingListingQty: Number(holding.pending.numerator), signalCost: holding.signalCost, signalPeak: peak, priorQfqClose: close,
      gain, trailingDrawdown, riskReason, tier20Filled: holding.tier20Filled, tier35Filled: holding.tier35Filled,
      triggeredTierCount, profitScale: triggeredTierCount === 0 ? 1 : triggeredTierCount === 1 ? 0.75 : 0.5625 });
  }
  const counts = new Map<string, number>();
  for (const symbol of selection.selectedSymbols) {
    const group = dataset.groupOf.get(symbol)!; counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const symbols = [...new Set([...selection.selectedSymbols, ...heldSymbols])].sort();
  const targets: ShareTargetRow[] = [];
  const intents: ShareOrderIntent[] = [];
  const band = (delta: number, close: number) => BigInt(Math.abs(delta)) * BigInt(close) * 10000n >= BigInt(equityFen) * 600n;
  for (const symbol of symbols) {
    const groupId = dataset.groupOf.get(symbol)!;
    const selected = selection.selectedSymbols.includes(symbol);
    const baseWeight = selected ? Math.min(config.maxPosition,
      Math.min(config.maxGroup, counts.size > 0 ? targetExposure / counts.size : 0) / Math.max(1, counts.get(groupId) ?? 1)) : 0;
    const risk = riskRows.find((row) => row.symbol === symbol);
    const riskReason = risk?.riskReason ?? null;
    const profitScale = risk?.profitScale ?? 1;
    const weight = riskReason === 'HARD_STOP' || riskReason === 'TRAILING_STOP' ? 0 : baseWeight * profitScale;
    const holding = ledger.holdings.get(symbol);
    const currentQty = holding ? Number(economicOf(holding).numerator) : 0;
    const qfq = dataset.qfqClose.get(symbol)?.[sessionIndex] ?? null;
    const raw = dataset.rawCloseFen.get(symbol)?.[sessionIndex] ?? null;
    let targetQty = 0;
    if (qfq !== null && Number.isFinite(qfq) && raw !== null && Number.isFinite(raw) && raw > 0) {
      targetQty = Math.floor(Math.floor(equityFen * weight / raw) / 100) * 100;
      if (riskReason === 'PROFIT_TIER_1' || riskReason === 'PROFIT_TIER_2') targetQty = Math.min(targetQty, currentQty);
    }
    const usable = qfq !== null && Number.isFinite(qfq) && raw !== null && Number.isFinite(raw) && raw > 0;
    targets.push({ symbol, groupId, selected, baseWeight, profitScale, weight, currentQty, targetQty, deltaQty: targetQty - currentQty,
      priorQfqClose: qfq !== null && Number.isFinite(qfq) ? qfq : null,
      priorRawCloseFen: raw !== null && Number.isFinite(raw) ? raw : null, riskReason,
      bandFen: Number(halfUpDivide(BigInt(equityFen) * 600n, 10000n)), bandBreached: raw !== null && raw > 0 && band(targetQty - currentQty, raw) });
    if (!usable) continue;
    const riskSell = riskReason !== null;
    let side: 'buy' | 'sell' | null = null;
    let requestedQty = 0;
    let reasonCode: ShareOrderIntent['reasonCode'] = 'REBALANCE_BUY';
    if (targetQty < currentQty && (riskSell || targetQty === 0 || band(currentQty - targetQty, raw!))) {
      side = 'sell';
      requestedQty = targetQty === 0 ? currentQty : Math.floor((currentQty - targetQty) / 100) * 100;
      reasonCode = riskReason ?? (targetQty === 0 ? 'REBALANCE_EXIT' : 'REBALANCE_REDUCE');
    } else if (!riskSell && targetQty > currentQty && band(targetQty - currentQty, raw!)) {
      side = 'buy'; requestedQty = Math.floor((targetQty - currentQty) / 100) * 100;
    }
    if (side !== null && requestedQty > 0) intents.push({ orderId: `intent|${config.id}|${sessionIndex}|${intents.length + 1}`,
      decisionSessionIndex: sessionIndex, executionSessionIndex: sessionIndex + 1, symbol, side, requestedQty,
      reasonCode, estimatedCostFen: 0, fullLiquidationIntent: side === 'sell' && targetQty === 0, economicQtyAtDecision: currentQty });
  }
  const decision: ShareDecisionResult = {
    armId: config.id, decisionSessionIndex: sessionIndex, executionSessionIndex: sessionIndex + 1,
    decisionDate: dataset.calendar[sessionIndex], executionDate: dataset.calendar[sessionIndex + 1], signalAvailable: true, signalReason: null,
    signal: { decisionDate: dataset.calendar[sessionIndex], executionDate: dataset.calendar[sessionIndex + 1],
      observedUniverseCount: facts.facts.length, unavailableSymbolCount: dataset.symbols.length - facts.facts.length,
      breadth20: facts.breadth20, breadth60: facts.breadth60, regime, benchmark: facts.benchmark,
      groupRanks: facts.groupRanks, stockRanks: facts.stockRanks.map(({ ma20Lag5: _lag, ...rank }) => rank), ...selection },
    heldSymbols, riskRows, targets, intents,
    exposure: { marketBudget, globalRiskScale, localRiskScale, targetExposure, recovering, recoveryCounter: ledger.recoveryCounter,
      reportingPeakFen: ledger.reportingPeak, localPeakFen: ledger.localPeak, globalDrawdown, accountDrawdown,
      cooldownUntilIndex: ledger.cooldownUntilIndex, inCooldown, fundedGroupCount: counts.size,
      countsByGroup: Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))) },
  };
  for (const intent of intents) if (intent.side === 'buy') {
    const close = dataset.rawCloseFen.get(intent.symbol)![sessionIndex]!;
    const outstanding = [...ledger.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0);
    ledger.reservations.set(intent.orderId, { orderId: intent.orderId, symbol: intent.symbol, requestedQty: intent.requestedQty,
      reservedFen: Math.max(0, Math.min(close * intent.requestedQty + auditFeeFen(close, intent.requestedQty), ledger.cash - outstanding)),
      createdAtSessionIndex: windowIndex });
  }
  return decision;
}

/** Determine the ordered attempts/fills from the prior independently rebuilt state
 * and raw inputs. Persisted fills, attempt prices and quantities are never inputs. */
function deriveExecution(dataset: ShareDataset, ledger: AuditArm, intents: readonly ShareOrderIntent[], index: number): {
  attempts: ShareOrderAttempt[]; fills: ShareFillRecord[];
} {
  const date = dataset.calendar[index];
  const attempts: ShareOrderAttempt[] = [], fills: ShareFillRecord[] = [];
  let cash = ledger.cash;
  const reserved = () => [...ledger.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0);
  const orderClass = (intent: ShareOrderIntent) => intent.side === 'buy' ? 2 : intent.reasonCode === 'REBALANCE_REDUCE' ? 1 : 0;
  for (const intent of [...intents].sort((a, b) => orderClass(a) - orderClass(b) || a.symbol.localeCompare(b.symbol) || a.orderId.localeCompare(b.orderId))) {
    const holding = ledger.holdings.get(intent.symbol);
    const own = ledger.reservations.get(intent.orderId)?.reservedFen ?? 0;
    const reservationBefore = reserved();
    const open = dataset.rawOpenFen.get(intent.symbol)?.[index] ?? null;
    const volume = dataset.rawVolume.get(intent.symbol)?.[index] ?? null;
    const action = dataset.shareActions.find((row) => row.symbol === intent.symbol && row.exDate === date);
    const hasShare = action && (rationalFromDecimal(action.bonusRatio).numerator > 0n || rationalFromDecimal(action.reserveRatio).numerator > 0n);
    const previous = action ? action.exReferencePriceFen : dataset.rawCloseFen.get(intent.symbol)?.[index - 1] ?? null;
    const status = dataset.stStatus.get(intent.symbol)?.[index] ?? 'UNKNOWN';
    const limit = resolveApplicableLimit(intent.symbol, date, status, dataset.priceLimitRules, dataset.sessionOverrides);
    if (!limit.ok) throw new Error(`AUDIT_UNPROVEN_LIMIT:${intent.symbol}@${date}:${limit.code}`);
    let requested = intent.requestedQty;
    let conversion: PersistedConversion | null = null;
    if (hasShare && action) {
      const factor = addRat(addRat(ONE_RATIONAL, rationalFromDecimal(action.bonusRatio)), rationalFromDecimal(action.reserveRatio));
      const converted = mulRat(rational(BigInt(requested)), factor);
      if (!rationalIsInteger(converted)) throw new Error(`AUDIT_FRACTIONAL_ORDER_CONVERSION:${intent.orderId}`);
      requested = intent.side === 'buy' || !intent.fullLiquidationIntent
        ? Math.floor(Number(converted.numerator) / 100) * 100 : Number(converted.numerator);
      conversion = { orderId: intent.orderId, symbol: intent.symbol, actionId: action.actionId,
        factor: rationalToDecimalString(factor), originalRequestedQty: intent.requestedQty,
        exactConvertedQty: rationalToDecimalString(converted), quantizedQty: requested,
        tradableLimitQty: intent.side === 'sell' ? Number(holding?.tradable.numerator ?? 0n) : 0,
        filledQty: 0, expiredQty: 0, reservationBeforeFen: reservationBefore, reservationAfterFen: reservationBefore };
    }
    const record = (outcome: ShareOrderAttempt['outcome'], reason: string, quantity = 0): void => {
      const fee = open === null ? 0 : auditFeeFen(open, quantity);
      const delta = open === null ? 0 : (intent.side === 'buy' ? -open * quantity - fee : open * quantity - fee);
      if (intent.side === 'buy') ledger.reservations.delete(intent.orderId);
      const completedConversion = conversion === null ? null : { ...conversion, filledQty: quantity,
        expiredQty: requested - quantity, reservationAfterFen: reserved() };
      attempts.push({ orderId: intent.orderId, symbol: intent.symbol, side: intent.side, requestedQty: intent.requestedQty,
        outcome, reasonCode: reason, strategyReasonCode: intent.reasonCode, referenceOpenFen: open, prevCloseFen: previous,
        fillPriceFen: quantity > 0 ? open : null, filledQty: quantity, feeFen: fee, cashDeltaFen: delta,
        reservedFen: intent.side === 'buy' ? own : 0, limitRuleId: limit.ruleId, limitBandBps: limit.bandBps,
        stStatus: status, conversion: completedConversion });
      if (quantity <= 0 || open === null) return;
      cash += delta;
      const released = intent.side === 'sell' && holding
        ? mulRat(holding.basis, divRat(rational(BigInt(quantity)), economicOf(holding))) : ZERO_RATIONAL;
      fills.push({ orderId: intent.orderId, symbol: intent.symbol, side: intent.side, quantity, referenceOpenFen: open,
        fillPriceFen: open, notionalFen: open * quantity, feeFen: fee, cashDeltaFen: delta,
        realizedPnlFen: intent.side === 'sell' ? rationalToDecimalString(subRat(rational(BigInt(open * quantity)), released)) : '0',
        releasedBasisFen: rationalToDecimalString(released), strategyReasonCode: intent.reasonCode, date, sessionIndex: index });
    };
    if (intent.side === 'sell' && !holding) { record('REJECTED', 'NO_POSITION'); continue; }
    if (requested <= 0) { record('REJECTED', 'MIN_LOT_NOT_SATISFIED'); continue; }
    let quantity = requested;
    if (intent.side === 'sell' && holding) {
      const tradable = Number(holding.tradable.numerator);
      const economic = Number(economicOf(holding).numerator);
      if (tradable <= 0 || (tradable < requested && !hasShare)) { record('REJECTED', 'T1_NOT_SETTLED'); continue; }
      quantity = Math.min(requested, tradable);
      if (quantity !== economic) quantity = Math.floor(quantity / 100) * 100;
      if (quantity <= 0) { record('REJECTED', 'MIN_LOT_NOT_SATISFIED'); continue; }
      if (quantity < requested && holding.pending.numerator <= 0n) { record('REJECTED', 'T1_NOT_SETTLED'); continue; }
    }
    if (open === null || !Number.isFinite(open)) { record('REJECTED', 'NO_MARKET'); continue; }
    if (volume === null || volume <= 0) { record('REJECTED', 'SUSPENDED'); continue; }
    const verdict = resolveLimitFor(intent.side, open, previous, limit.bandBps);
    if (verdict.verdict !== 'not_at_limit') { record('REJECTED', verdict.reason ?? 'PRICE_LIMIT_UNKNOWN'); continue; }
    if (intent.side === 'buy') {
      const available = own + Math.max(0, cash - reserved());
      let lots = Math.floor(available / open / 100);
      while (lots > 0 && open * lots * 100 + auditFeeFen(open, lots * 100) > available) lots -= 1;
      if (lots <= 0) { record('REJECTED', 'INSUFFICIENT_CASH'); continue; }
      quantity = Math.min(requested, lots * 100);
    }
    record(quantity < requested ? 'PARTIAL_THEN_EXPIRED' : 'FILLED', 'TRADEABLE', quantity);
  }
  return { attempts, fills };
}

/** Float tolerance follows the schema, never the value's accidental integrality.
 * Money in fen, share counts, indices and counters have no tolerance at all. */
function semanticAllowsFloat(locator: string): boolean {
  return /\.sourceDecision\.signal\.(breadth20|breadth60)$/.test(locator)
    || /\.sourceDecision\.signal\.benchmark\.(priorClose|ma20|ma60|ma120|ma20Lag5|ma60Lag5|r20|r60|r120)$/.test(locator)
    || /\.sourceDecision\.signal\.stockRanks\[\d+\]\.(score|baseScore|overheatAdjustment|priorClose|ma20|ma60|r20|r60|r120|volumeRatio|volatility)$/.test(locator)
    || /\.sourceDecision\.signal\.groupRanks\[\d+\]\.score$/.test(locator)
    || /\.sourceDecision\.exposure\.(marketBudget|globalRiskScale|localRiskScale|targetExposure|globalDrawdown|accountDrawdown)$/.test(locator)
    || /\.sourceDecision\.riskRows\[\d+\]\.(signalCost|signalPeak|priorQfqClose|gain|trailingDrawdown|profitScale)$/.test(locator)
    || /\.sourceDecision\.targets\[\d+\]\.(baseWeight|profitScale|weight|priorQfqClose)$/.test(locator)
    || /\.riskRows\[\d+\]\.gain$/.test(locator)
    || /\.(stateAtClose|finalState)\.holdings\[\d+\]\.(signalCost|signalPeak)$/.test(locator)
    || /\.report\.(totalReturnPercent|maxDrawdownPercent)$/.test(locator)
    || /\.report\.underwaterEpisodes\[\d+\]\.depthPercent$/.test(locator);
}

/** Exact integers, schema-scoped floats, exact object key sets, bounded findings. */
function compareSemantic(expected: unknown, actual: unknown, locator: string, findings: AuditFinding[]): void {
  const fail = () => {
    if (findings.length < 80) findings.push({ id: 'AUDIT.SEMANTIC', severity: 'BLOCKING', detail: `independent input-derived value differs at ${locator}`, locator });
  };
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (!Number.isFinite(expected) || !Number.isFinite(actual)
      || (semanticAllowsFloat(locator)
        ? Math.abs(expected - actual) > 1e-10 * Math.max(1, Math.abs(expected))
        : !Number.isSafeInteger(expected) || !Number.isSafeInteger(actual) || expected !== actual)) fail();
  } else if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || expected.length !== actual.length) { fail(); return; }
    expected.forEach((value, i) => compareSemantic(value, actual[i], `${locator}[${i}]`, findings));
  } else if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) { fail(); return; }
    const left = expected as Record<string, unknown>, right = actual as Record<string, unknown>;
    if (canonicalJson(Object.keys(left).sort()) !== canonicalJson(Object.keys(right).sort())) fail();
    for (const key of Object.keys(left)) compareSemantic(left[key], right[key], `${locator}.${key}`, findings);
  } else if (expected !== actual) fail();
}

/** Serialize the independent ledger, not the producer snapshot. Every economic and
 * risk field is rebuilt; missing or extra holdings/lots/taxes/reservations are visible. */
function oracleState(ledger: AuditArm, dataset: ShareDataset, windowIndex: number): import('./state.js').PersistedShareArmState {
  const sorted = <T extends { actionId: string }>(values: Iterable<T>) => [...values].sort((a, b) => a.actionId.localeCompare(b.actionId));
  return {
    armId: ledger.armId, mode: ledger.mode, cashFen: ledger.cash,
    holdings: [...ledger.holdings.values()].sort((a, b) => a.symbol.localeCompare(b.symbol)).map((holding) => {
      const economic = economicOf(holding);
      return { symbol: holding.symbol, tradableQty: rationalToDecimalString(holding.tradable), buyT1Qty: rationalToDecimalString(holding.buyT1),
        pendingListingQty: rationalToDecimalString(holding.pending), economicQty: rationalToDecimalString(economic), basisFen: rationalToDecimalString(holding.basis),
        signalCost: holding.signalCost, signalPeak: holding.signalPeak, firstEntryDate: holding.firstEntryDate, lastBuyDate: holding.lastBuyDate,
        tier20Filled: holding.tier20Filled, tier35Filled: holding.tier35Filled,
        lots: holding.lots.map((lot) => ({ lotId: lot.lotId, kind: lot.kind, qty: rationalToDecimalString(lot.qty),
          tradableQty: rationalToDecimalString(lot.tradable), basisFen: rationalToDecimalString(economic.numerator === 0n ? ZERO_RATIONAL
            : mulRat(holding.basis, divRat(lot.qty, economic))), acquiredDate: lot.acquiredDate, listDate: lot.listDate, available: lot.available })) };
    }),
    dividends: sorted(ledger.dividends.values()).map((dividend) => {
      const action = dataset.shareActions.find((row) => row.actionId === dividend.actionId)!;
      return { ...dividend, recordDate: action.recordDate, exDate: action.exDate, payDate: action.payDate,
        paySessionDate: firstOnOrAfter(dataset.calendar, action.payDate) };
    }),
    entitlements: [...ledger.entitlements.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, value]) => {
      const action = dataset.shareActions.find((row) => row.actionId === id)!;
      return { actionId: id, symbol: action.symbol, recordDate: action.recordDate, entitledQty: rationalToDecimalString(value.qty),
        entitledBasisFen: rationalToDecimalString(value.basis), sourceRow: canonicalJson([action.logicalId, action.rowIndex]), actionSha256: canonicalSha256(action),
        state: ledger.issuances.has(id) ? 'ISSUED' : 'ENTITLED', issuance: ledger.issuances.get(id) ?? null };
    }),
    shareTaxes: sorted(ledger.taxes.values()).map((tax) => {
      const action = dataset.shareActions.find((row) => row.actionId === tax.actionId)!;
      return { actionId: tax.actionId, symbol: tax.symbol, classification: action.shareTax.classification, amountFen: rationalToDecimalString(tax.amount),
        recognisedDate: action.shareTax.recognitionDate!, debitDate: action.shareTax.debitDate,
        paidDate: tax.paid ? firstOnOrAfter(dataset.calendar, action.shareTax.debitDate!) : null, state: tax.paid ? 'PAID' : 'RECOGNISED' };
    }),
    reservations: [...ledger.reservations.values()].sort((a, b) => a.orderId.localeCompare(b.orderId)), reportingPeakFen: ledger.reportingPeak,
    localPeakFen: ledger.localPeak, recoveryCounter: ledger.recoveryCounter, cooldownUntilIndex: ledger.cooldownUntilIndex, sessionIndex: windowIndex,
  };
}

function oracleDecisionRecord(decision: ShareDecisionResult, fixtureId: string): PersistedShareDecision {
  return { fixtureId, sourceDecision: decision, armId: decision.armId,
    decisionSessionIndex: decision.decisionSessionIndex, executionSessionIndex: decision.executionSessionIndex,
    decisionDate: decision.decisionDate, executionDate: decision.executionDate,
    heldSymbols: decision.heldSymbols, selectedSymbols: decision.signal.selectedSymbols,
    riskRows: decision.riskRows.map((row) => ({ symbol: row.symbol, economicQty: row.economicQty, tradableQty: row.tradableQty,
      pendingListingQty: row.pendingListingQty, gain: row.gain, riskReason: row.riskReason })),
    targets: decision.targets.map((row) => ({ symbol: row.symbol, currentQty: row.currentQty, targetQty: row.targetQty,
      deltaQty: row.deltaQty, riskReason: row.riskReason })),
    intents: decision.intents.map((row) => ({ orderId: row.orderId, symbol: row.symbol, side: row.side, requestedQty: row.requestedQty,
      reasonCode: row.reasonCode, fullLiquidationIntent: row.fullLiquidationIntent })), regime: decision.signal.regime };
}

/**
 * The INDEPENDENT recomputation of the fixed short-window screen.
 *
 * The return and the close drawdown are recomputed here with the oracle's own rational
 * arithmetic over the INDEPENDENTLY rebuilt curve; the producer's screen module is never
 * imported and the producer's screen object is never believed. The hurdle itself is a
 * shared PURE primitive of `contracts.ts` (a fixed mathematical constant, like the
 * canonical hashing), not a producer accounting result.
 */
function auditScreenEvaluation(
  armId: string,
  mode: string,
  curve: readonly { readonly date: string; readonly equityFen: number }[],
  finalEquityFen: number,
): ScreenEvaluation {
  const closeNodes = curve.length;
  const executionIntervals = Math.max(0, closeNodes - 1);
  const incomplete = executionIntervals !== SCREEN_FULL_EXECUTION_INTERVALS || closeNodes !== SCREEN_CURVE_CLOSE_NODES;
  const scenarioReturn = rational(BigInt(finalEquityFen - SCREEN_INITIAL_CASH_FEN), BigInt(SCREEN_INITIAL_CASH_FEN));
  let peak = SCREEN_INITIAL_CASH_FEN;
  let worst = rational(0n, 1n);
  for (const point of curve) {
    if (point.equityFen > peak) peak = point.equityFen;
    if (peak <= 0) continue;
    const drawdown = rational(BigInt(peak - point.equityFen), BigInt(peak));
    if (rationalCompare(drawdown, worst) > 0) worst = drawdown;
  }
  const hurdle = rational(screenHurdleFixedPoint(), 10n ** 60n);
  const returnOk = compareReturnToHurdle(scenarioReturn) === 'AT_LEAST';
  const drawdownOk = rationalCompare(worst, screenMaximumDrawdownRational()) <= 0;
  const status = returnOk && drawdownOk ? 'SCREEN_PASS_ANNUAL_UNPROVEN' : 'SCREEN_FAIL';
  const reasons: string[] = [];
  if (!returnOk) reasons.push('RETURN_BELOW_HURDLE');
  if (!drawdownOk) reasons.push('CLOSE_DRAWDOWN_ABOVE_20_PERCENT');
  if (reasons.length === 0) reasons.push('RETURN_AT_OR_ABOVE_HURDLE_AND_DRAWDOWN_WITHIN_LIMIT');
  return {
    armId, mode, executionIntervals, closeNodes,
    initialCashFen: SCREEN_INITIAL_CASH_FEN, finalEquityFen,
    scenarioReturn: rationalToDecimalString(scenarioReturn), maxCloseDrawdown: rationalToDecimalString(worst),
    hurdle: rationalToDecimalString(hurdle), status, reason: reasons.join('+'),
    annualPerformance: null,
    annualPerformanceReason: `INSUFFICIENT_SESSIONS: the window has ${executionIntervals} execution intervals, an annual metric needs at least ${SCREEN_ANNUAL_NULL_IF_SESSIONS_BELOW}`,
    incomplete,
  };
}

// ---------------------------------------------------------------------------
// The independent replay of one arm
// ---------------------------------------------------------------------------

export interface AuditReplayResult {
  readonly arm: AuditArm;
  readonly finalCashFen: number;
  readonly finalMarketValueFen: number;
  readonly finalDividendAssetsFen: number;
  readonly finalShareTaxFen: number;
  readonly finalEquityFen: number;
  readonly totalFeesFen: number;
  readonly realizedPnl: Rational;
  readonly shareTaxRecognized: Rational;
  readonly findings: readonly AuditFinding[];
  readonly shareConservationOk: boolean;
  readonly basisConservationOk: boolean;
  /** The independently reconstructed held set at the close of every session. */
  readonly heldBySession: ReadonlyMap<string, readonly string[]>;
  readonly independentlyDerivedDecisions: readonly ShareDecisionResult[];
}

/**
 * The independent replay of one persisted arm.
 *
 * The replay uses the dataset and the persisted attempts only. Every quantity, every
 * fee, every basis release and every tax payment is recomputed here.
 */
export function replayArmIndependently(
  dataset: ShareDataset,
  arm: PersistedShareArm,
): AuditReplayResult {
  const canonicalRows = new Map<string, ShareLifecycleAction>();
  for (const action of dataset.shareActions) {
    const key = canonicalJson([action.logicalId, action.rowIndex]);
    const previous = canonicalRows.get(key);
    const { actionId: _alias, ...content } = action;
    if (previous) {
      const { actionId: _previousAlias, ...previousContent } = previous;
      if (canonicalJson(content) !== canonicalJson(previousContent)) throw new Error('AUDIT_ACTION_CONFLICT');
    } else canonicalRows.set(key, action);
  }
  dataset = { ...dataset, shareActions: [...canonicalRows.values()] };
  const findings: AuditFinding[] = [];
  const ledger: AuditArm = {
    armId: arm.armId,
    mode: dataset.mode ?? RETROSPECTIVE_B_MODE,
    cash: 10_000_000,
    holdings: new Map(),
    dividends: new Map(),
    taxes: new Map(),
    entitlements: new Map(),
    reservations: new Map(), reportingPeak: 10_000_000, localPeak: 10_000_000, recoveryCounter: 0, cooldownUntilIndex: -1,
    issuances: new Map(),
  };
  let totalFeesFen = 0;
  let realizedPnl = ZERO_RATIONAL;
  let shareTaxRecognized = ZERO_RATIONAL;
  let finalMarketValueFen = 0;
  let finalDividendAssetsFen = 0;
  let finalShareTaxFen = 0;
  let finalEquityFen = 0;
  const heldBySession = new Map<string, string[]>();
  const due = new Map<number, readonly ShareOrderIntent[]>();
  const independentlyDerivedDecisions: ShareDecisionResult[] = [];
  const independentCurve: { date: string; equityFen: number }[] = [];
  const independentAttempts: ShareOrderAttempt[] = [];
  const independentFills: ShareFillRecord[] = [];
  const lastClose = new Map<string, number>();
  let dividendRecognized = 0;
  const config = [ARC1_R15_CONFIG, ARC1_C4_CONFIG].find((row) => row.id === arm.armId);
  if (!config) throw new Error(`AUDIT_UNKNOWN_ARM:${arm.armId}`);

  const expectedIndices = [...new Set([...dataset.decisionIndices, ...dataset.executionIndices])].sort((a, b) => a - b);
  compareSemantic(expectedIndices, arm.sessions.map((row) => row.sessionIndex), `${arm.armId}.sessionIndices`, findings);
  for (const [windowIndex, sessionIndex] of expectedIndices.entries()) {
    const expectedDate = dataset.calendar[sessionIndex];
    const session = arm.sessions.find((row) => row.sessionIndex === sessionIndex)
      ?? { sessionIndex, date: expectedDate, attempts: [], fills: [], positions: [], decision: null } as unknown as PersistedShareSession;
    compareSemantic(expectedDate, session.date, `${arm.armId}.${sessionIndex}.date`, findings);
    const date = expectedDate;
    const expectedActionEvents: PersistedShareSession['actionEvents'][number][] = [];
    const expectedDividendEvents: PersistedShareSession['dividendEvents'][number][] = [];
    const dividendEvent = (dividend: AuditDividend, event: string) => ({ actionId: dividend.actionId, symbol: dividend.symbol,
      event, entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen });
    if (windowIndex === 0) {
      for (const action of dataset.shareActions) {
        if (action.recordDate >= date || action.exDate < date || action.exDate > dataset.calendar[expectedIndices.at(-1)!]) continue;
        ledger.entitlements.set(action.actionId, { qty: ZERO_RATIONAL, basis: ZERO_RATIONAL });
        expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ENTITLED', date: action.recordDate,
          detail: { entitledQty: '0', entitledBasisFen: '0', preInceptionZeroExemption: true } });
        if (rationalFromDecimal(action.cashGrossPerShareCny).numerator > 0n) {
          const dividend: AuditDividend = { actionId: action.actionId, symbol: action.symbol,
            entitledQty: 0, grossFen: 0, taxFen: 0, netFen: 0, state: 'ENTITLED' };
          ledger.dividends.set(action.actionId, dividend);
          expectedDividendEvents.push(dividendEvent(dividend, 'ENTITLED'));
        }
      }
    }

    // ---- open: the T+1 settlement of the purchase lots ----
    for (const holding of ledger.holdings.values()) {
      let changed = false;
      for (const lot of holding.lots) {
        if (lot.kind !== 'PURCHASE' || lot.available) continue;
        if (lot.acquiredDate < date) {
          lot.tradable = lot.qty;
          lot.available = true;
          changed = true;
        }
      }
      if (changed) refreshAuditBuckets(holding);
    }

    // ---- open: the dividend availability and the receivable confirmation ----
    for (const dividend of [...ledger.dividends.values()].sort((a, b) => a.actionId.localeCompare(b.actionId))) {
      const action = dataset.shareActions.find((row) => row.actionId === dividend.actionId)!;
      let event: string | null = null;
      if (dividend.state === 'PENDING') {
        dividend.state = 'AVAILABLE';
        ledger.cash += dividend.netFen;
        event = 'AVAILABLE';
      } else if (dividend.state === 'ENTITLED' && action.exDate === date) {
        dividend.state = 'RECEIVABLE'; dividendRecognized += dividend.netFen; event = 'RECEIVABLE';
      }
      if (event !== null) {
        expectedDividendEvents.push(dividendEvent(dividend, event));
        expectedActionEvents.push({ actionId: dividend.actionId, symbol: dividend.symbol, event: 'DIVIDEND_EVENT', date,
          detail: { dividendEvent: event, netFen: dividend.netFen } });
      }
    }

    // ---- open: the ex-date issuance, recomputed from the frozen action ----
    for (const action of dataset.shareActions) {
      if (action.exDate !== date) continue;
      const bonus = rationalFromDecimal(action.bonusRatio);
      const reserve = rationalFromDecimal(action.reserveRatio);
      if (bonus.numerator === 0n && reserve.numerator === 0n) continue;
      const snapshot = ledger.entitlements.get(action.actionId);
      if (!snapshot) {
        findings.push({ id: 'AUDIT.ENTITLEMENT', severity: 'BLOCKING', detail: `the ex date of ${action.actionId} has no record-date entitlement in the independent ledger`, locator: action.actionId });
        continue;
      }
      let bonusQty = mulRat(snapshot.qty, bonus);
      let transferQty = mulRat(snapshot.qty, reserve);
      let residual = ZERO_RATIONAL;
      if (!rationalIsInteger(bonusQty) || !rationalIsInteger(transferQty)) {
        const allocation = action.fractionalAllocation;
        const approvedAllocation = allocation?.classification === 'SOURCE_FACT' && approvedFactEvidence(dataset)?.documents.some((doc) =>
          doc.sha256 === allocation.source && doc.purpose === 'FRACTION_ALLOCATION' && doc.symbols.includes(action.symbol)
          && doc.fromDate <= date && doc.throughDate >= date && doc.availableAt !== null && doc.availableAt <= date);
        const syntheticAllocation = !isRealSourceKind(dataset.kind) && allocation?.classification === 'MODEL_ASSUMPTION'
          && allocation.source === 'SYNTHETIC_EXPLICIT_ALLOCATION_V1';
        if (action.fractionalPolicy !== 'EXPLICIT_RESIDUAL_DECLARED'
          || !allocation || (!approvedAllocation && !syntheticAllocation)
          || action.fractionalPolicySource !== allocation.source || allocation.disposition !== 'NOT_ALLOCATED_NO_CLAIM') throw new Error('AUDIT_FRACTIONAL_UNPROVEN');
        const allocatedBonus = rationalFromDecimal(allocation.bonusQty), allocatedTransfer = rationalFromDecimal(allocation.transferQty);
        residual = rationalFromDecimal(allocation.residualQty);
        if (!rationalIsInteger(allocatedBonus) || !rationalIsInteger(allocatedTransfer) || allocatedBonus.numerator < 0n || allocatedTransfer.numerator < 0n
          || subRat(bonusQty, allocatedBonus).numerator < 0n || subRat(transferQty, allocatedTransfer).numerator < 0n || residual.numerator < 0n
          || subRat(subRat(addRat(bonusQty, transferQty), addRat(allocatedBonus, allocatedTransfer)), residual).numerator !== 0n) throw new Error('AUDIT_FRACTIONAL_CONSERVATION');
        bonusQty = allocatedBonus; transferQty = allocatedTransfer;
      }
      const basisBefore = ledger.holdings.get(action.symbol)?.basis ?? ZERO_RATIONAL;
      const holding = addRat(bonusQty, transferQty).numerator > 0n ? ensureHolding(ledger, action.symbol) : null;
      if (bonusQty.numerator > 0n) {
        holding!.lots.push({ lotId: `lot|${action.actionId}|bonus`, kind: 'BONUS', qty: bonusQty, tradable: ZERO_RATIONAL, acquiredDate: date, listDate: action.shareListingDate, available: false });
      }
      if (transferQty.numerator > 0n) {
        holding!.lots.push({ lotId: `lot|${action.actionId}|reserve`, kind: 'RESERVE', qty: transferQty, tradable: ZERO_RATIONAL, acquiredDate: date, listDate: action.shareListingDate, available: false });
      }
      if (holding) refreshAuditBuckets(holding);
      // The independent share-tax treatment.
      //
      // DELTA (contract 1077 §2.3): in the retrospective mode the share tax is NEVER
      // booked and NEVER deducted. The oracle therefore expects NO tax liability, expects
      // the explicit exclusion event, and recomputes the known amount (when the source
      // proves one) only as an informational "not deducted" value. The original
      // classification is preserved verbatim.
      const tax = action.shareTax;
      let taxAmount: Rational | null = null;
      if (tax.classification !== 'UNKNOWN') {
        if (tax.totalFen !== null) taxAmount = rationalFromDecimal(tax.totalFen);
        else if (tax.perShareFen !== null) taxAmount = mulRat(rationalFromDecimal(tax.perShareFen), addRat(bonusQty, transferQty));
      }
      const retrospective = ledger.mode === RETROSPECTIVE_B_MODE;
      if (retrospective) {
        const newQty = addRat(bonusQty, transferQty);
        ledger.issuances.set(action.actionId, { exDate: date, bonusQty: rationalToDecimalString(bonusQty), transferQty: rationalToDecimalString(transferQty),
          newQty: rationalToDecimalString(newQty), residualQty: rationalToDecimalString(residual), residualDisposition: action.fractionalAllocation ?? null,
          basisBeforeFen: rationalToDecimalString(basisBefore), shareTaxFen: rationalToDecimalString(ZERO_RATIONAL), shareTaxClassification: tax.classification,
          shareTaxTreatment: 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC', shareTaxExcludedReason: RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON });
        expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ISSUED', date,
          detail: { bonusQty: rationalToDecimalString(bonusQty), transferQty: rationalToDecimalString(transferQty), newQty: rationalToDecimalString(newQty),
            unallocatedResidualQty: rationalToDecimalString(residual), basisBeforeFen: rationalToDecimalString(basisBefore), basisAfterFen: rationalToDecimalString(basisBefore),
            shareTaxFen: rationalToDecimalString(ZERO_RATIONAL) } });
        expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'SHARE_TAX_EXCLUDED', date,
          detail: { treatment: 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC', excludedReason: RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
            classification: tax.classification, knownFen: taxAmount === null ? null : rationalToDecimalString(taxAmount) } });
        continue;
      }
      if (taxAmount === null || taxAmount.numerator < 0n || !rationalIsInteger(taxAmount)
        || tax.recognitionDate !== action.exDate || !tax.debitDate || tax.debitDate < tax.recognitionDate
        || !tax.availableAt || tax.availableAt > action.exDate
        || (tax.classification === 'MODEL_ASSUMPTION' && (isRealSourceKind(dataset.kind) || tax.policy !== 'SYNTHETIC_SHARE_TAX_POLICY_V1'))
        || (tax.classification === 'SOURCE_FACT' && !approvedFactEvidence(dataset)?.documents.some((doc) => doc.sha256 === tax.source
          && doc.purpose === 'SHARE_TAX' && doc.symbols.includes(action.symbol) && doc.fromDate <= date && doc.throughDate >= date
          && doc.availableAt === tax.availableAt))) {
        findings.push({ id: 'AUDIT.SHARE_TAX', severity: 'BLOCKING', detail: `the share tax of ${action.actionId} is not provable in the independent ledger`, locator: action.actionId });
      } else {
        ledger.taxes.set(action.actionId, { actionId: action.actionId, symbol: action.symbol, amount: taxAmount, recognised: true, paid: false });
        shareTaxRecognized = addRat(shareTaxRecognized, taxAmount);
        const newQty = addRat(bonusQty, transferQty);
        ledger.issuances.set(action.actionId, { exDate: date, bonusQty: rationalToDecimalString(bonusQty), transferQty: rationalToDecimalString(transferQty),
          newQty: rationalToDecimalString(newQty), residualQty: rationalToDecimalString(residual), residualDisposition: action.fractionalAllocation ?? null,
          basisBeforeFen: rationalToDecimalString(basisBefore), shareTaxFen: rationalToDecimalString(taxAmount), shareTaxClassification: tax.classification,
          shareTaxTreatment: 'DEDUCTED', shareTaxExcludedReason: null });
        expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ISSUED', date,
          detail: { bonusQty: rationalToDecimalString(bonusQty), transferQty: rationalToDecimalString(transferQty), newQty: rationalToDecimalString(newQty),
            unallocatedResidualQty: rationalToDecimalString(residual), basisBeforeFen: rationalToDecimalString(basisBefore), basisAfterFen: rationalToDecimalString(basisBefore),
            shareTaxFen: rationalToDecimalString(taxAmount) } });
        expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'SHARE_TAX_RECOGNISED', date,
          detail: { amountFen: rationalToDecimalString(taxAmount), classification: tax.classification } });
      }
    }

    // ---- open: the listing migration ----
    for (const holding of [...ledger.holdings.values()].sort((a, b) => a.symbol.localeCompare(b.symbol))) {
      let changed = false;
      for (const lot of holding.lots) {
        if (lot.kind === 'PURCHASE' || lot.listDate === null) continue;
        if (lot.available) continue;
        if (subRat(lot.qty, lot.tradable).numerator <= 0n) continue;
        const listingSession = firstOnOrAfter(dataset.calendar, lot.listDate);
        if (listingSession === null || listingSession !== date) continue;
        lot.tradable = lot.qty;
        lot.available = true;
        changed = true;
        expectedActionEvents.push({ actionId: `listing|${lot.lotId}`, symbol: holding.symbol, event: 'LISTED', date,
          detail: { qty: Number(lot.qty.numerator), listDate: lot.listDate } });
      }
      if (changed) refreshAuditBuckets(holding);
    }

    // ---- open: the share-tax payment from the free cash ----
    for (const tax of [...ledger.taxes.values()].sort((a, b) => a.actionId.localeCompare(b.actionId))) {
      if (!tax.recognised || tax.paid) continue;
      const action = dataset.shareActions.find((candidate) => candidate.actionId === tax.actionId);
      if (!action) continue;
      const debitDate = action.shareTax.debitDate ?? action.shareTax.recognitionDate ?? action.exDate;
      if (debitDate === null || debitDate > date) continue;
      const debitSession = firstOnOrAfter(dataset.calendar, debitDate);
      if (debitSession === null || debitSession !== date) continue;
      const amount = Number(halfUpDivide(tax.amount.numerator, tax.amount.denominator));
      const free = ledger.cash - [...ledger.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0);
      if (amount > free) throw new Error('AUDIT_SHARE_TAX_UNPAID');
      ledger.cash -= amount;
      tax.paid = true;
      expectedActionEvents.push({ actionId: tax.actionId, symbol: tax.symbol, event: 'SHARE_TAX_PAID', date,
        detail: { amountFen: rationalToDecimalString(tax.amount) } });
    }

    // Input-derived execution is the oracle. Actual persisted fills and attempts are
    // compared only after all independent attempt quantities/prices/outcomes exist.
    const execution = deriveExecution(dataset, ledger, due.get(sessionIndex) ?? [], sessionIndex);
    independentAttempts.push(...execution.attempts); independentFills.push(...execution.fills);
    compareSemantic(execution.attempts, session.attempts, `${arm.armId}@${date}.attempts`, findings);
    compareSemantic(execution.fills, session.fills, `${arm.armId}@${date}.fills`, findings);
    for (const fill of execution.fills) {
      const fee = auditFeeFen(fill.referenceOpenFen, fill.quantity);
      if (fee !== fill.feeFen) {
        findings.push({ id: 'AUDIT.FEE', severity: 'BLOCKING', detail: `the fee of ${fill.orderId} is ${fill.feeFen}, the independent recomputation is ${fee}`, locator: fill.orderId });
      }
      totalFeesFen += fee;
      const holding = ensureHolding(ledger, fill.symbol);
      if (fill.side === 'buy') {
        const oldQty = Number(economicOf(holding).numerator);
        const qfq = dataset.qfqClose.get(fill.symbol)?.[sessionIndex] ?? null;
        if (qfq !== null && Number.isFinite(qfq) && qfq > 0) holding.signalCost = (oldQty * holding.signalCost + fill.quantity * qfq) / (oldQty + fill.quantity);
        if (!holding.firstEntryDate) holding.firstEntryDate = date;
        holding.lastBuyDate = date;
        if (holding.signalPeak === 0 && qfq !== null && Number.isFinite(qfq) && qfq > 0) holding.signalPeak = qfq;
        const notional = fill.referenceOpenFen * fill.quantity;
        const cost = notional + fee;
        ledger.cash -= cost;
        holding.basis = addRat(holding.basis, rational(BigInt(notional)));
        holding.lots.push({
          lotId: `lot|${fill.orderId}`,
          kind: 'PURCHASE',
          qty: rational(BigInt(fill.quantity)),
          tradable: ZERO_RATIONAL,
          acquiredDate: date,
          listDate: null,
          available: false,
        });
        refreshAuditBuckets(holding);
        continue;
      }
      const economic = economicOf(holding);
      if (economic.numerator === 0n) {
        findings.push({ id: 'AUDIT.SELL_WITHOUT_POSITION', severity: 'BLOCKING', detail: `the sale ${fill.orderId} has no economic position to sell`, locator: fill.orderId });
        continue;
      }
      const released = mulRat(holding.basis, divRat(rational(BigInt(fill.quantity)), economic));
      holding.basis = subRat(holding.basis, released);
      let remaining = fill.quantity;
      for (const lot of holding.lots) {
        if (remaining <= 0) break;
        if (lot.tradable.numerator <= 0n) continue;
        const tradableNumber = Number(lot.tradable.numerator);
        const consumed = Math.min(tradableNumber, remaining);
        lot.tradable = subRat(lot.tradable, rational(BigInt(consumed)));
        lot.qty = subRat(lot.qty, rational(BigInt(consumed)));
        remaining -= consumed;
      }
      holding.lots = holding.lots.filter((lot) => !(lot.available && lot.tradable.numerator === 0n));
      refreshAuditBuckets(holding);
      if (fill.strategyReasonCode === 'PROFIT_TIER_1') holding.tier20Filled = true;
      if (fill.strategyReasonCode === 'PROFIT_TIER_2') holding.tier35Filled = true;
      ledger.cash += fill.referenceOpenFen * fill.quantity - fee;
      realizedPnl = addRat(realizedPnl, subRat(rational(BigInt(fill.referenceOpenFen * fill.quantity)), released));
      const persistedReleased = auditRationalText(fill.releasedBasisFen);
      if (persistedReleased.numerator !== released.numerator || persistedReleased.denominator !== released.denominator) {
        findings.push({ id: 'AUDIT.RELEASE', severity: 'BLOCKING', detail: `the released basis of ${fill.orderId} is ${fill.releasedBasisFen}, the independent recomputation is ${rationalToDecimalString(released)}`, locator: fill.orderId });
      }
      const persistedRealized = auditRationalText(fill.realizedPnlFen);
      if (persistedRealized.numerator !== subRat(rational(BigInt(fill.referenceOpenFen * fill.quantity)), released).numerator) {
        findings.push({ id: 'AUDIT.REALIZED', severity: 'BLOCKING', detail: `the realised result of ${fill.orderId} is ${fill.realizedPnlFen}, the independent recomputation is ${rationalToDecimalString(subRat(rational(BigInt(fill.referenceOpenFen * fill.quantity)), released))}`, locator: fill.orderId });
      }
      if (economicOf(holding).numerator === 0n) ledger.holdings.delete(fill.symbol);
    }

    // ---- the conversion records are recomputed from the frozen factor ----
    for (const attempt of session.attempts) {
      if (!attempt.conversion) continue;
      const action = dataset.shareActions.find((candidate) => candidate.actionId === attempt.conversion?.actionId);
      if (!action) {
        findings.push({ id: 'AUDIT.CONVERSION', severity: 'BLOCKING', detail: `the conversion of ${attempt.orderId} refers to an unknown action`, locator: attempt.orderId });
        continue;
      }
      const bonus = rationalFromDecimal(action.bonusRatio);
      const reserve = rationalFromDecimal(action.reserveRatio);
      const factor = addRat(addRat(ONE_RATIONAL, bonus), reserve);
      const exactConverted = mulRat(rational(BigInt(attempt.conversion.originalRequestedQty)), factor);
      if (exactConverted.numerator !== auditRationalText(attempt.conversion.exactConvertedQty).numerator
        || exactConverted.denominator !== auditRationalText(attempt.conversion.exactConvertedQty).denominator) {
        findings.push({ id: 'AUDIT.CONVERSION', severity: 'BLOCKING', detail: `the converted quantity of ${attempt.orderId} is ${attempt.conversion.exactConvertedQty}, the independent recomputation is ${rationalToDecimalString(exactConverted)}`, locator: attempt.orderId });
      }
      if (attempt.conversion.filledQty + attempt.conversion.expiredQty !== attempt.conversion.quantizedQty) {
        findings.push({ id: 'AUDIT.CONVERSION', severity: 'BLOCKING', detail: `the conversion of ${attempt.orderId} does not conserve the quantity`, locator: attempt.orderId });
      }
    }

    // ---- close: the entitlement snapshots and the cash dividend entitlements ----
    for (const action of dataset.shareActions) {
      if (action.recordDate !== date) continue;
      const holding = ledger.holdings.get(action.symbol);
      const economic = holding ? economicOf(holding) : ZERO_RATIONAL;
      const basis = holding ? holding.basis : ZERO_RATIONAL;
      ledger.entitlements.set(action.actionId, { qty: economic, basis });
      expectedActionEvents.push({ actionId: action.actionId, symbol: action.symbol, event: 'ENTITLED', date,
        detail: { entitledQty: rationalToDecimalString(economic), entitledBasisFen: rationalToDecimalString(basis) } });
      const persisted = arm.finalState.entitlements.find((entry) => entry.actionId === action.actionId);
      if (persisted) {
        const persistedQty = auditRationalText(persisted.entitledQty);
        if (persistedQty.numerator !== economic.numerator || persistedQty.denominator !== economic.denominator) {
          findings.push({ id: 'AUDIT.ENTITLEMENT', severity: 'BLOCKING', detail: `the entitlement of ${action.actionId} is ${persisted.entitledQty}, the independent recomputation is ${rationalToDecimalString(economic)}`, locator: action.actionId });
        }
      }
      if (rationalFromDecimal(action.cashGrossPerShareCny).numerator > 0n) {
        const qty = Number(economic.numerator) / Number(economic.denominator);
        const gross = auditGrossDividendFen(action.cashGrossPerShareCny, qty);
        const tax = auditDividendTaxFen(gross);
        ledger.dividends.set(action.actionId, {
          actionId: action.actionId,
          symbol: action.symbol,
          entitledQty: qty,
          grossFen: gross,
          taxFen: tax,
          netFen: gross - tax,
          state: 'ENTITLED',
        });
        expectedDividendEvents.push(dividendEvent(ledger.dividends.get(action.actionId)!, 'ENTITLED'));
      }
    }

    // ---- close: the receivable -> pending transition on the pay session ----
    for (const dividend of [...ledger.dividends.values()].sort((a, b) => a.actionId.localeCompare(b.actionId))) {
      if (dividend.state !== 'RECEIVABLE') continue;
      const action = dataset.shareActions.find((candidate) => candidate.actionId === dividend.actionId);
      if (!action) continue;
      const paySession = firstOnOrAfter(dataset.calendar, action.payDate);
      if (paySession === null || paySession !== date) continue;
      dividend.state = 'PENDING';
      expectedDividendEvents.push(dividendEvent(dividend, 'PENDING'));
    }

    // ---- close: the mark of the whole economic position ----
    let marketValueFen = 0;
    const marks = new Map<string, { qty: number; close: number | null; tradable: number; buyT1: number; pending: number; stale: boolean }>();
    for (const holding of ledger.holdings.values()) {
      const economic = economicOf(holding);
      if (economic.numerator === 0n) continue;
      const observed = dataset.rawCloseFen.get(holding.symbol)?.[sessionIndex];
      const stale = observed == null || !Number.isFinite(observed);
      const close = stale ? lastClose.get(holding.symbol) ?? null : observed;
      if (!stale && close !== null) lastClose.set(holding.symbol, close);
      const qty = Number(economic.numerator) / Number(economic.denominator);
      const value = (close ?? 0) * qty;
      marketValueFen += value;
      marks.set(holding.symbol, {
        qty,
        close,
        tradable: Number(holding.tradable.numerator) / Number(holding.tradable.denominator),
        buyT1: Number(holding.buyT1.numerator) / Number(holding.buyT1.denominator),
        pending: Number(holding.pending.numerator) / Number(holding.pending.denominator),
        stale,
      });
    }
    let dividendAssetsFen = 0;
    for (const dividend of ledger.dividends.values()) {
      if (dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING') dividendAssetsFen += dividend.netFen;
    }
    let shareTaxFen = 0;
    for (const tax of ledger.taxes.values()) {
      if (tax.recognised && !tax.paid) shareTaxFen += Number(halfUpDivide(tax.amount.numerator, tax.amount.denominator));
    }
    const equityFen = ledger.cash + marketValueFen + dividendAssetsFen - shareTaxFen;
    independentCurve.push({ date, equityFen });
    ledger.reportingPeak = Math.max(ledger.reportingPeak, equityFen);
    for (const holding of ledger.holdings.values()) {
      const close = dataset.qfqClose.get(holding.symbol)?.[sessionIndex];
      if (close !== null && close !== undefined && Number.isFinite(close) && close > holding.signalPeak) holding.signalPeak = close;
    }
    const decision = dataset.decisionIndices.includes(sessionIndex)
      ? deriveControl(dataset, config, ledger, sessionIndex, windowIndex, equityFen) : null;
    if (decision) {
      independentlyDerivedDecisions.push(decision);
      due.set(sessionIndex + 1, decision.intents);
    }
    compareSemantic(decision === null ? null : oracleDecisionRecord(decision, dataset.fixtureId), session.decision, `${arm.armId}@${date}.decision`, findings);
    compareSemantic(ledger.reportingPeak, session.reportingPeakFen, `${arm.armId}@${date}.reportingPeakFen`, findings);
    compareSemantic(ledger.localPeak, session.localPeakFen, `${arm.armId}@${date}.localPeakFen`, findings);
    compareSemantic([...ledger.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0), session.reservedFenAtClose,
      `${arm.armId}@${date}.reservedFenAtClose`, findings);
    compareSemantic(oracleState(ledger, dataset, windowIndex), session.stateAtClose, `${arm.armId}@${date}.stateAtClose`, findings);
    compareSemantic(expectedDividendEvents, session.dividendEvents, `${arm.armId}@${date}.dividendEvents`, findings);
    compareSemantic(expectedActionEvents, session.actionEvents, `${arm.armId}@${date}.actionEvents`, findings);
    compareSemantic([...marks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, mark]) => ({ symbol,
      economicQty: mark.qty, tradableQty: mark.tradable, buyT1Qty: mark.buyT1, pendingListingQty: mark.pending,
      closeFen: mark.close, marketValueFen: mark.qty * (mark.close ?? 0), stale: mark.stale })), session.positions,
    `${arm.armId}@${date}.positions`, findings);
    compareSemantic(arm.armId, session.armId, `${arm.armId}@${date}.armId`, findings);
    compareSemantic(dataset.fixtureId, session.fixtureId, `${arm.armId}@${date}.fixtureId`, findings);
    compareSemantic(windowIndex, session.windowIndex, `${arm.armId}@${date}.windowIndex`, findings);
    compareSemantic(equityFen, session.navFen, `${arm.armId}@${date}.navFen`, findings);

    // ---- the comparison with the persisted session ----
    if (session.cashFen !== ledger.cash) {
      findings.push({ id: 'AUDIT.CASH', severity: 'BLOCKING', detail: `the cash of ${arm.armId}@${date} is ${session.cashFen}, the independent recomputation is ${ledger.cash}`, locator: `${arm.armId}@${date}` });
    }
    if (session.marketValueFen !== marketValueFen) {
      findings.push({ id: 'AUDIT.MARKET_VALUE', severity: 'BLOCKING', detail: `the market value of ${arm.armId}@${date} is ${session.marketValueFen}, the independent recomputation is ${marketValueFen}`, locator: `${arm.armId}@${date}` });
    }
    if (session.dividendAssetsFen !== dividendAssetsFen) {
      findings.push({ id: 'AUDIT.DIVIDEND_ASSET', severity: 'BLOCKING', detail: `the dividend asset of ${arm.armId}@${date} is ${session.dividendAssetsFen}, the independent recomputation is ${dividendAssetsFen}`, locator: `${arm.armId}@${date}` });
    }
    if (session.shareTaxLiabilityFen !== shareTaxFen) {
      findings.push({ id: 'AUDIT.SHARE_TAX_LIABILITY', severity: 'BLOCKING', detail: `the share-tax liability of ${arm.armId}@${date} is ${session.shareTaxLiabilityFen}, the independent recomputation is ${shareTaxFen}`, locator: `${arm.armId}@${date}` });
    }
    if (session.equityFen !== equityFen) {
      findings.push({ id: 'AUDIT.NAV', severity: 'BLOCKING', detail: `the NAV of ${arm.armId}@${date} is ${session.equityFen}, the independent recomputation is ${equityFen}`, locator: `${arm.armId}@${date}` });
    }
    for (const position of session.positions) {
      const mark = marks.get(position.symbol);
      if (!mark) {
        findings.push({ id: 'AUDIT.POSITION', severity: 'BLOCKING', detail: `the persisted position ${position.symbol} of ${arm.armId}@${date} does not exist in the independent ledger`, locator: `${arm.armId}@${date}` });
        continue;
      }
      if (mark.qty !== position.economicQty) {
        findings.push({ id: 'AUDIT.POSITION', severity: 'BLOCKING', detail: `the economic quantity of ${position.symbol} of ${arm.armId}@${date} is ${position.economicQty}, the independent recomputation is ${mark.qty}`, locator: `${arm.armId}@${date}` });
      }
      if (mark.tradable !== position.tradableQty || mark.pending !== position.pendingListingQty || mark.buyT1 !== position.buyT1Qty) {
        findings.push({ id: 'AUDIT.BUCKET', severity: 'BLOCKING', detail: `the buckets of ${position.symbol} of ${arm.armId}@${date} are ${position.tradableQty}/${position.buyT1Qty}/${position.pendingListingQty}, the independent recomputation is ${mark.tradable}/${mark.buyT1}/${mark.pending}`, locator: `${arm.armId}@${date}` });
      }
    }

    finalMarketValueFen = marketValueFen;
    finalDividendAssetsFen = dividendAssetsFen;
    finalShareTaxFen = shareTaxFen;
    finalEquityFen = equityFen;
    heldBySession.set(date, [...ledger.holdings.keys()].sort());
  }

  // ---- the final conservation checks ----
  compareSemantic(independentlyDerivedDecisions.map((row) => oracleDecisionRecord(row, dataset.fixtureId)), arm.decisions, `${arm.armId}.decisionSet`, findings);
  compareSemantic(ledger.cash, arm.finalState.cashFen, `${arm.armId}.finalCashFen`, findings);
  const endState = { ...oracleState(ledger, dataset, expectedIndices.length - 1), fixtureId: dataset.fixtureId,
    reservedFenAtEnd: [...ledger.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0) };
  compareSemantic(endState, arm.finalState, `${arm.armId}.finalState`, findings);
  const dividends = [...ledger.dividends.values()];
  const dividendGross = dividends.reduce((sum, row) => sum + row.grossFen, 0), dividendTax = dividends.reduce((sum, row) => sum + row.taxFen, 0);
  const taxRecognized = Number(shareTaxRecognized.numerator / shareTaxRecognized.denominator);
  const remainingBasis = [...ledger.holdings.values()].reduce((sum, holding) => addRat(sum, holding.basis), ZERO_RATIONAL);
  const unrealized = subRat(rational(BigInt(finalMarketValueFen)), remainingBasis);
  const episodes = auditUnderwaterEpisodes(independentCurve);
  let peak = -Infinity, worst = 0;
  for (const point of independentCurve) { peak = Math.max(peak, point.equityFen); if (peak > 0) worst = Math.max(worst, (peak - point.equityFen) / peak); }
  const closureResidual = finalEquityFen - (10_000_000 + Number(realizedPnl.numerator) / Number(realizedPnl.denominator)
    + Number(unrealized.numerator) / Number(unrealized.denominator) - totalFeesFen + dividendRecognized - taxRecognized);
  const retrospectiveMode = ledger.mode === RETROSPECTIVE_B_MODE;
  const independentScreen = auditScreenEvaluation(arm.armId, ledger.mode, independentCurve, finalEquityFen);
  compareSemantic({ armId: arm.armId, mode: ledger.mode, initialCashFen: 10_000_000, finalEquityFen, totalReturnPercent: (finalEquityFen / 10_000_000 - 1) * 100,
    equityCurve: independentCurve, maxDrawdownPercent: worst * 100, underwaterEpisodes: episodes,
    observationWindow: { firstDate: independentCurve[0]?.date ?? '', lastDate: independentCurve.at(-1)?.date ?? '', sessionCount: independentCurve.length,
      censored: episodes.some((episode) => episode.censored) }, fillCount: independentFills.length, orderCount: independentAttempts.length,
    rejectedOrderCount: independentAttempts.filter((row) => row.outcome === 'REJECTED').length,
    partialOrderCount: independentAttempts.filter((row) => row.outcome === 'PARTIAL_THEN_EXPIRED').length,
    totalFeesFen, realizedPnlFen: rationalToDecimalString(realizedPnl), dividendGrossFen: dividendGross, dividendTaxFen: dividendTax,
    dividendNetFen: dividendGross - dividendTax, shareTaxRecognizedFen: taxRecognized,
    shareTaxActualFen: retrospectiveMode ? null : finalShareTaxFen,
    shareTaxExcludedReason: retrospectiveMode ? RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON : null,
    shareTaxScenarioNotDeductedFen: retrospectiveMode ? null : 0,
    screen: independentScreen,
    turnoverFen: independentFills.reduce((sum, fill) => sum + fill.notionalFen, 0), reservedFenAtEnd: endState.reservedFenAtEnd,
    openOrderCount: independentlyDerivedDecisions.reduce((sum, row) => sum + row.intents.length, 0) - independentAttempts.length,
    pendingDividendCount: dividends.filter((row) => row.state === 'PENDING').length,
    receivableDividendCount: dividends.filter((row) => row.state === 'RECEIVABLE').length,
    pendingShareCount: [...ledger.holdings.values()].reduce((sum, holding) => sum + Number(holding.pending.numerator), 0),
    profitClosure: { initialCashFen: 10_000_000, finalEquityFen, realizedPnlFen: rationalToDecimalString(realizedPnl), unrealizedPnlFen: rationalToDecimalString(unrealized),
      totalFeesFen, dividendGrossFen: dividendGross, dividendTaxFen: dividendTax, dividendRecognizedNetFen: dividendRecognized,
      shareTaxRecognizedFen: taxRecognized, closureResidualFen: closureResidual } }, arm.report, `${arm.armId}.report`, findings);
  let shareConservationOk = true;
  let basisConservationOk = true;
  const finalHoldings = arm.finalState.holdings;
  for (const persisted of finalHoldings) {
    const holding = ledger.holdings.get(persisted.symbol);
    const economic = holding ? economicOf(holding) : ZERO_RATIONAL;
    const persistedEconomic = auditRationalText(persisted.economicQty);
    if (persistedEconomic.numerator !== economic.numerator || persistedEconomic.denominator !== economic.denominator) {
      shareConservationOk = false;
      findings.push({ id: 'AUDIT.SHARE_CONSERVATION', severity: 'BLOCKING', detail: `the final economic quantity of ${persisted.symbol} of ${arm.armId} is ${persisted.economicQty}, the independent recomputation is ${rationalToDecimalString(economic)}`, locator: `${arm.armId}:${persisted.symbol}` });
    }
    const basis = holding ? holding.basis : ZERO_RATIONAL;
    const persistedBasis = auditRationalText(persisted.basisFen);
    if (persistedBasis.numerator !== basis.numerator || persistedBasis.denominator !== basis.denominator) {
      basisConservationOk = false;
      findings.push({ id: 'AUDIT.BASIS_CONSERVATION', severity: 'BLOCKING', detail: `the final basis of ${persisted.symbol} of ${arm.armId} is ${persisted.basisFen}, the independent recomputation is ${rationalToDecimalString(basis)}`, locator: `${arm.armId}:${persisted.symbol}` });
    }
  }
  for (const symbol of ledger.holdings.keys()) {
    if (!finalHoldings.some((entry) => entry.symbol === symbol)) {
      shareConservationOk = false;
      findings.push({ id: 'AUDIT.SHARE_CONSERVATION', severity: 'BLOCKING', detail: `the independent ledger still holds ${symbol} of ${arm.armId}, the persisted final state does not`, locator: `${arm.armId}:${symbol}` });
    }
  }
  // The entitlement SET must be identical: a dropped or an invented entitlement is a
  // blocking finding.
  for (const [actionId, snapshot] of ledger.entitlements) {
    const persisted = arm.finalState.entitlements.find((entry) => entry.actionId === actionId);
    if (!persisted) {
      shareConservationOk = false;
      findings.push({ id: 'AUDIT.ENTITLEMENT', severity: 'BLOCKING', detail: `the entitlement ${actionId} of ${arm.armId} is missing from the persisted final state`, locator: `${arm.armId}:${actionId}` });
      continue;
    }
    const qty = auditRationalText(persisted.entitledQty);
    if (qty.numerator !== snapshot.qty.numerator || qty.denominator !== snapshot.qty.denominator) {
      shareConservationOk = false;
      findings.push({ id: 'AUDIT.ENTITLEMENT', severity: 'BLOCKING', detail: `the entitlement ${actionId} of ${arm.armId} is ${persisted.entitledQty}, the independent recomputation is ${rationalToDecimalString(snapshot.qty)}`, locator: `${arm.armId}:${actionId}` });
    }
  }
  for (const persisted of arm.finalState.entitlements) {
    if (!ledger.entitlements.has(persisted.actionId)) {
      shareConservationOk = false;
      findings.push({ id: 'AUDIT.ENTITLEMENT', severity: 'BLOCKING', detail: `the persisted entitlement ${persisted.actionId} of ${arm.armId} does not exist in the independent ledger`, locator: `${arm.armId}:${persisted.actionId}` });
    }
  }

  return {
    arm: ledger,
    finalCashFen: ledger.cash,
    finalMarketValueFen,
    finalDividendAssetsFen,
    finalShareTaxFen,
    finalEquityFen,
    totalFeesFen,
    realizedPnl,
    shareTaxRecognized,
    findings,
    shareConservationOk,
    basisConservationOk,
    heldBySession,
    independentlyDerivedDecisions,
  };
}

// ---------------------------------------------------------------------------
// The candidate audit
// ---------------------------------------------------------------------------

export interface AuditInput {
  readonly dataset: ShareDataset;
  readonly arms: readonly PersistedShareArm[];
  readonly expectedArmIds: readonly string[];
  /** The expected sets of the fixture catalogue; they never come from the output. */
  readonly expectations: readonly FixtureExpectation[];
}

/**
 * The audit of one candidate.
 *
 * It verifies the expected sets, the independent accounting, the independent signal and
 * selection, the profit closure and the underwater episodes.
 */
export function auditShareCandidate(input: AuditInput, configs: readonly Arc1OriginalConfig[]): AuditResult {
  const findings: AuditFinding[] = [];
  let checks = 0;
  const armSummaries: {
    armId: string;
    finalEquityFen: number;
    closureResidualFen: number;
    recomputedFinalEquityFen: number;
    recomputedCashFen: number;
    recomputedMarketValueFen: number;
    recomputedShareTaxFen: number;
    shareConservationOk: boolean;
    basisConservationOk: boolean;
  }[] = [];

  // ---- the configuration identity ----
  for (const config of configs) {
    checks += 1;
    const identity = verifyOriginalConfig(config);
    if (!identity.ok) {
      findings.push({ id: 'AUDIT.CONFIG', severity: 'BLOCKING', detail: `the arm ${config.id} is not the original configuration (${identity.rejection ?? 'unknown'})`, locator: config.id });
    }
  }

  // ---- the expected arms ----
  checks += 1;
  const actualArmIds = input.arms.map((arm) => arm.armId).sort();
  const expectedArmIds = [...input.expectedArmIds].sort();
  if (canonicalJson(actualArmIds) !== canonicalJson(expectedArmIds)) {
    findings.push({ id: 'AUDIT.ARM_SET', severity: 'BLOCKING', detail: `the arm set is ${actualArmIds.join(',')}, the expectation is ${expectedArmIds.join(',')}`, locator: 'arms' });
  }

  const expectation = input.expectations.find((entry) => entry.fixtureId === input.dataset.fixtureId);

  for (const arm of input.arms) {
    // ---- the expected sessions and decisions ----
    if (expectation !== undefined) {
      checks += 1;
      const actualDates = arm.sessions.map((session) => session.date);
      if (canonicalJson(actualDates) !== canonicalJson([...expectation.sessionDates])) {
        findings.push({ id: 'AUDIT.SESSION_SET', severity: 'BLOCKING', detail: `the session dates of ${arm.armId} do not match the expectation`, locator: arm.armId });
      }
      checks += 1;
      const actualDecisionDates = arm.decisions.map((decision) => decision.decisionDate);
      if (canonicalJson(actualDecisionDates) !== canonicalJson([...expectation.decisionDates])) {
        findings.push({ id: 'AUDIT.DECISION_SET', severity: 'BLOCKING', detail: `the decision dates of ${arm.armId} do not match the expectation`, locator: arm.armId });
      }
      checks += 1;
      const expectedIntents = expectation.expectedIntents.filter((entry) => entry.armId === arm.armId).map((entry) => `${entry.decisionDate}|${entry.symbol}|${entry.side}|${entry.requestedQty}`);
      const actualIntents = arm.decisions.flatMap((decision) => decision.intents.map((intent) => `${decision.decisionDate}|${intent.symbol}|${intent.side}|${intent.requestedQty}`));
      if (canonicalJson(actualIntents) !== canonicalJson(expectedIntents)) {
        findings.push({ id: 'AUDIT.INTENT_SET', severity: 'BLOCKING', detail: `the intents of ${arm.armId} are ${actualIntents.join(';')}, the expectation is ${expectedIntents.join(';')}`, locator: arm.armId });
      }
      checks += 1;
      const expectedFills = expectation.expectedFills.filter((entry) => entry.armId === arm.armId).map((entry) => `${entry.date}|${entry.symbol}|${entry.side}|${entry.quantity}`);
      const actualFills = arm.sessions.flatMap((session) => session.fills.map((fill) => `${fill.date}|${fill.symbol}|${fill.side}|${fill.quantity}`));
      if (canonicalJson(actualFills) !== canonicalJson(expectedFills)) {
        findings.push({ id: 'AUDIT.FILL_SET', severity: 'BLOCKING', detail: `the fills of ${arm.armId} are ${actualFills.join(';')}, the expectation is ${expectedFills.join(';')}`, locator: arm.armId });
      }
      checks += 1;
      const expectedHoldings = expectation.expectedFinalHoldings.filter((entry) => entry.armId === arm.armId);
      const actualHoldings = arm.finalState.holdings.map((holding) => `${holding.symbol}|${holding.economicQty}|${holding.tradableQty}|${holding.pendingListingQty}`);
      const expectedHoldingKeys = expectedHoldings.map((holding) => `${holding.symbol}|${holding.economicQty}|${holding.tradableQty}|${holding.pendingListingQty}`);
      if (canonicalJson(actualHoldings) !== canonicalJson(expectedHoldingKeys)) {
        findings.push({ id: 'AUDIT.FINAL_HOLDING_SET', severity: 'BLOCKING', detail: `the final holdings of ${arm.armId} are ${actualHoldings.join(';')}, the expectation is ${expectedHoldingKeys.join(';')}`, locator: arm.armId });
      }
    }

    // ---- the independent accounting replay ----
    let replay: AuditReplayResult;
    try { replay = replayArmIndependently(input.dataset, arm); } catch (error) {
      findings.push({ id: 'AUDIT.RECONSTRUCTION_REFUSED', severity: 'BLOCKING', detail: error instanceof Error ? error.message : String(error), locator: arm.armId });
      continue;
    }
    for (const finding of replay.findings) findings.push(finding);
    checks += replay.findings.length + 1;
    if (expectation) {
      const uniqueRows = new Map<string, ShareLifecycleAction>();
      for (const action of input.dataset.shareActions) {
        const key = canonicalJson([action.logicalId, action.rowIndex]);
        if (!uniqueRows.has(key)) uniqueRows.set(key, action);
      }
      const actions = [...uniqueRows.values()].map((action) => ({ actionId: action.actionId, symbol: action.symbol, recordDate: action.recordDate,
        exDate: action.exDate, shareListingDate: action.shareListingDate, payDate: action.payDate,
        entitledQty: Number(replay.arm.entitlements.get(action.actionId)?.qty.numerator ?? 0n),
        bonusQty: Number(auditRationalText(replay.arm.issuances.get(action.actionId)?.bonusQty ?? '0').numerator),
        transferQty: Number(auditRationalText(replay.arm.issuances.get(action.actionId)?.transferQty ?? '0').numerator) }));
      compareSemantic(expectation.expectedActions, actions, `${arm.armId}.expectedActions`, findings);
    }

    // ---- the independent signal and selection ----
    const v1View: DailyDataset = {
      kind: 'SYNTHETIC',
      fixtureId: input.dataset.fixtureId,
      calendar: [...input.dataset.calendar],
      symbols: [...input.dataset.symbols],
      groupOf: new Map(input.dataset.groupOf),
      groupIds: [...input.dataset.groupIds],
      qfqClose: new Map(input.dataset.qfqClose),
      volume: new Map(input.dataset.volume),
      rawCloseFen: new Map(input.dataset.rawCloseFen),
      rawOpenFen: new Map(input.dataset.rawOpenFen),
      rawVolume: new Map(input.dataset.rawVolume),
      benchmarkClose: [...input.dataset.benchmarkClose],
      groupSeries: new Map(input.dataset.groupSeries),
      corporateActions: [],
      decisionIndices: [...input.dataset.decisionIndices],
      executionIndices: [...input.dataset.executionIndices],
      generator: null,
      stStatus: new Map(input.dataset.stStatus),
      priceLimitRules: [...input.dataset.priceLimitRules],
      sessionOverrides: new Map(),
    };
    for (const decision of arm.decisions) {
      checks += 1;
      const config = configs.find((candidate) => candidate.id === arm.armId);
      if (!config) continue;
      const facts = recomputeSignalFacts(v1View, config, decision.decisionSessionIndex);
      const held = new Set(replay.heldBySession.get(decision.decisionDate) ?? []);
      const selection = recomputeSelection(config, facts.groupRanks, facts.stockRanks, held);
      if (canonicalJson([...selection.selectedSymbols]) !== canonicalJson([...decision.selectedSymbols])) {
        findings.push({ id: 'AUDIT.SELECTION', severity: 'BLOCKING', detail: `the selection of ${arm.armId}@${decision.decisionDate} is ${decision.selectedSymbols.join(',')}, the independent recomputation is ${selection.selectedSymbols.join(',')}`, locator: `${arm.armId}@${decision.decisionDate}` });
      }
    }

    // ---- the profit closure ----
    checks += 1;
    const closure = arm.report.profitClosure;
    if (closure.closureResidualFen !== 0) {
      findings.push({ id: 'AUDIT.CLOSURE', severity: 'BLOCKING', detail: `the profit closure of ${arm.armId} has a residual of ${closure.closureResidualFen} fen`, locator: arm.armId });
    }
    checks += 1;
    if (arm.report.totalFeesFen !== replay.totalFeesFen) {
      findings.push({ id: 'AUDIT.FEES', severity: 'BLOCKING', detail: `the fees of ${arm.armId} are ${arm.report.totalFeesFen}, the independent recomputation is ${replay.totalFeesFen}`, locator: arm.armId });
    }
    checks += 1;
    if (arm.report.realizedPnlFen !== rationalToDecimalString(replay.realizedPnl)) {
      findings.push({ id: 'AUDIT.REALIZED_TOTAL', severity: 'BLOCKING', detail: `the realised result of ${arm.armId} is ${arm.report.realizedPnlFen}, the independent recomputation is ${rationalToDecimalString(replay.realizedPnl)}`, locator: arm.armId });
    }
    checks += 1;
    const independentEquity = replay.finalCashFen + replay.finalMarketValueFen + replay.finalDividendAssetsFen - replay.finalShareTaxFen;
    if (independentEquity !== arm.report.finalEquityFen) {
      findings.push({ id: 'AUDIT.FINAL_EQUITY', severity: 'BLOCKING', detail: `the final equity of ${arm.armId} is ${arm.report.finalEquityFen}, the independent recomputation is ${independentEquity}`, locator: arm.armId });
    }

    // ---- the underwater episodes ----
    checks += 1;
    const curve = arm.sessions.map((session) => ({ date: session.date, equityFen: session.equityFen }));
    const episodes = auditUnderwaterEpisodes(curve);
    const persistedEpisodes = (arm.report as unknown as { underwaterEpisodes?: readonly { startDate: string; troughDate: string; endDate: string | null }[] }).underwaterEpisodes ?? [];
    if (canonicalJson(episodes.map((episode) => `${episode.startDate}|${episode.troughDate}|${episode.endDate ?? ''}`))
      !== canonicalJson(persistedEpisodes.map((episode) => `${episode.startDate}|${episode.troughDate}|${episode.endDate ?? ''}`))) {
      findings.push({ id: 'AUDIT.UNDERWATER', severity: 'BLOCKING', detail: `the underwater episodes of ${arm.armId} do not match the independent recomputation`, locator: arm.armId });
    }

    armSummaries.push({
      armId: arm.armId,
      finalEquityFen: arm.report.finalEquityFen,
      closureResidualFen: closure.closureResidualFen,
      recomputedFinalEquityFen: independentEquity,
      recomputedCashFen: replay.finalCashFen,
      recomputedMarketValueFen: replay.finalMarketValueFen,
      recomputedShareTaxFen: replay.finalShareTaxFen,
      shareConservationOk: replay.shareConservationOk,
      basisConservationOk: replay.basisConservationOk,
    });
  }

  // ---- the anchors of 966 are never derived from the candidate ----
  for (const action of input.dataset.shareActions) {
    const anchor = shareAnchorOf(action.logicalId);
    if (anchor === null) continue;
    checks += 1;
    if (action.bonusRatio !== anchor.bonusRatio || action.reserveRatio !== anchor.reserveRatio
      || action.cashGrossPerShareCny !== anchor.cashBeforeTax || action.sourceSha256 !== anchor.sourceSha256
      || action.recordDate !== anchor.recordDate || action.exDate !== anchor.exDate
      || action.shareListingDate !== anchor.shareListingDate || action.payDate !== anchor.payDate) {
      findings.push({ id: 'AUDIT.ANCHOR', severity: 'BLOCKING', detail: `the action ${action.actionId} does not match the frozen anchor of 966`, locator: action.actionId });
    }
  }

  const blocking = findings.filter((finding) => finding.severity === 'BLOCKING');
  return {
    ok: blocking.length === 0,
    checks,
    findings,
    armSummaries,
  };
}

export { ShareLifecycleAction };
