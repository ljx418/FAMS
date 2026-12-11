/**
 * Retrospective B — the per-arm state and its atomic money / share transitions.
 *
 * PRIVATE PORT of the accepted daily-control V2 `state.ts`
 * (sha256 8ff06234859b142cc9d259ceb1b9d7aaefc089e23ab69d53ac68c4c9b6a4f485).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * Every monetary value is an exact integer number of fen and every share quantity is an
 * exact rational. Nothing is rounded per share, per lot or per bucket; a display rounding
 * never becomes a control input (contract 1077 §2.4).
 *
 * The transitions here are the atomic ones:
 *   - the record-date entitlement snapshot (an entitlement, never an asset);
 *   - the ex-date issuance of bonus and reserve shares (an exact, basis-preserving
 *     bucket migration that is never an income);
 *   - the listing migration (a bucket migration that never adds an asset);
 *   - the T+1 settlement, which NEVER unlocks a not-yet-listed share;
 *   - the mark to market of the whole economic position at one raw close;
 *   - the atomic commit of a buy fill and of a sell fill, with cash and share
 *     conservation;
 *   - the buy reservation ledger (unchanged from 916).
 *
 * DELTA against daily-control V2 `state.ts`:
 *   - the arm state carries its scenario `mode`;
 *   - the account equity NEVER deducts a share-tax liability in the retrospective mode:
 *     the actual share tax of the observed actions is UNKNOWN and an unknown liability
 *     is never booked as zero (contract 1077 §2.3);
 *   - the ACTUAL share-tax metric is `null` with an explicit excluded reason, and the
 *     internal scenario booking of zero is never presented as a real zero tax;
 *   - the persisted snapshot carries the mode, so a restored arm keeps its semantics.
 *
 * REUSE AND DELTA against daily-control V1 `state.ts`
 * (sha256 7722f5c7f8f54eac22f9e25561da30fb350f38a2fdc17849a8781b3b07a8148b):
 *   - `feeFen`, `buyCashCostFen` and `sellCashProceedsFen` are imported unchanged.
 *   - `quantity` / `settledQty` are replaced by the three mutually exclusive buckets
 *     (tradable / buy-T+1 / pending-listing) and by an exact basis ledger.
 *   - the holding is deleted only when the ECONOMIC quantity is zero, so a pending
 *     entitlement keeps its tier, peak, first-entry date and cost.
 *   - the ordinary T+1 settlement only moves a purchase lot; it never unlocks a
 *     not-yet-listed bonus or reserve lot.
 */

import {
  ZERO_RATIONAL,
  ONE_RATIONAL,
  DividendLifecycle,
  Rational,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
  ShareArmState,
  ShareHolding,
  ShareLot,
  ShareLifecycleFailure,
  ShareTaxLifecycle,
  ShareTaxObligation,
  assertSafeInteger,
  cloneShareArmState,
  dividendTaxFen,
  grossDividendFen,
  halfUpDivide,
  parseRationalAmount,
  rational,
  rationalAdd,
  rationalCompare,
  rationalDiv,
  rationalFromDecimal,
  rationalIsZero,
  rationalMul,
  rationalSub,
  rationalToDecimalString,
  sortedShareDividends,
  sortedShareHoldings,
  sortedShareReservations,
  sortedShareTaxes,
} from './contracts.js';
import { buyCashCostFen, feeFen, sellCashProceedsFen } from '../daily-control-v1/state.js';

export { buyCashCostFen, feeFen, sellCashProceedsFen };

/**
 * The mode of the accepted share-lifecycle V2 semantics: a known share tax is a real
 * liability and it IS deducted from the cash.
 *
 * It is kept only so that the retrospective port can prove that the OLD semantics are
 * unchanged and are not polluted by the new mode (contract 1077 §2.3).
 */
export const SHARE_LIFECYCLE_V2_MODE = 'leader.share-lifecycle.v2.0';

/** True when the mode of an arm deducts a recognised share-tax liability. */
export function modeDeductsShareTax(mode: string): boolean {
  return mode !== RETROSPECTIVE_B_MODE;
}

// ---------------------------------------------------------------------------
// Quantity helpers
// ---------------------------------------------------------------------------

/** The economic quantity of one holding: tradable + buy-T+1 + pending-listing. */
export function economicQtyOf(holding: ShareHolding): Rational {
  return rationalAdd(rationalAdd(holding.tradableQty, holding.buyT1Qty), holding.pendingListingQty);
}

/** The exact integer share count of a rational quantity, or null when it is fractional. */
export function integerQtyOf(value: Rational): number | null {
  if (value.denominator !== 1n) return null;
  const asNumber = Number(value.numerator);
  if (!Number.isSafeInteger(asNumber)) return null;
  return asNumber;
}

/**
 * Recompute the per-lot basis allocation of one holding.
 *
 * The basis of the holding is distributed over its lots proportionally to their exact
 * quantity, which is exactly the Qold:Qbonus:Qtransfer ratio of contract 965 M2 at the
 * ex date, and it keeps `sum(lot basis) == holding basis` an exact identity.
 */
export function refreshLotBases(holding: ShareHolding): void {
  const total = economicQtyOf(holding);
  if (rationalIsZero(total)) {
    for (const lot of holding.lots) lot.basisFen = ZERO_RATIONAL;
    return;
  }
  for (const lot of holding.lots) {
    lot.basisFen = rationalMul(holding.basisFen, rationalDiv(lot.qty, total));
  }
}

/** Recompute the three buckets of a holding from its lots. */
export function refreshBuckets(holding: ShareHolding): void {
  let tradable = ZERO_RATIONAL;
  let buyT1 = ZERO_RATIONAL;
  let pending = ZERO_RATIONAL;
  for (const lot of holding.lots) {
    if (!lot.available) {
      // A lot that may not be sold yet contributes its WHOLE quantity to its bucket.
      if (lot.kind === 'PURCHASE') buyT1 = rationalAdd(buyT1, lot.qty);
      else pending = rationalAdd(pending, lot.qty);
      continue;
    }
    tradable = rationalAdd(tradable, lot.tradableQty);
  }
  holding.tradableQty = tradable;
  holding.buyT1Qty = buyT1;
  holding.pendingListingQty = pending;
  refreshLotBases(holding);
}

// ---------------------------------------------------------------------------
// The valuation of the economic position
// ---------------------------------------------------------------------------

export interface SharePositionMark {
  readonly symbol: string;
  readonly economicQty: number;
  readonly tradableQty: number;
  readonly buyT1Qty: number;
  readonly pendingListingQty: number;
  readonly closeFen: number | null;
  readonly marketValueFen: number;
  readonly stale: boolean;
}

export interface ShareMarkResult {
  readonly positions: readonly SharePositionMark[];
  readonly marketValueFen: number;
}

/**
 * Mark every held position at the raw close of one session.
 *
 * The WHOLE economic quantity is valued once, at the same raw close. A pending listed
 * share is valued like any other share and is never valued twice and never at zero
 * (contract 965 §3.5 and M2).
 */
export function markToMarketShare(
  state: ShareArmState,
  rawCloseFen: ReadonlyMap<string, readonly (number | null)[]>,
  sessionIndex: number,
  lastObservedCloseFen: ReadonlyMap<string, number>,
): ShareMarkResult {
  const positions: SharePositionMark[] = [];
  let marketValueFen = 0;
  for (const holding of sortedShareHoldings(state)) {
    const observed = rawCloseFen.get(holding.symbol)?.[sessionIndex];
    const stale = observed === undefined || observed === null || !Number.isFinite(observed);
    const closeFen = stale ? (lastObservedCloseFen.get(holding.symbol) ?? null) : (observed as number);
    const economicQty = economicQtyOf(holding);
    const qty = integerQtyOf(economicQty);
    if (qty === null) {
      throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `NON_INTEGRAL_ECONOMIC_QUANTITY:${holding.symbol}`, {
        symbol: holding.symbol, economicQty: rationalToDecimalString(economicQty),
      });
    }
    const value = (closeFen ?? 0) * qty;
    marketValueFen += value;
    positions.push({
      symbol: holding.symbol,
      economicQty: qty,
      tradableQty: integerQtyOf(holding.tradableQty) ?? 0,
      buyT1Qty: integerQtyOf(holding.buyT1Qty) ?? 0,
      pendingListingQty: integerQtyOf(holding.pendingListingQty) ?? 0,
      closeFen,
      marketValueFen: value,
      stale,
    });
  }
  return { positions, marketValueFen };
}

/** The cash receivable plus pending dividend money of one arm, in fen. */
export function dividendAssetFenShare(state: ShareArmState): number {
  return sortedShareDividends(state)
    .filter((dividend) => dividend.state === 'RECEIVABLE' || dividend.state === 'PENDING')
    .reduce((total, dividend) => total + dividend.netFen, 0);
}

/** The unpaid share-tax liability of one arm, in fen (exact, rounded half up for display). */
export function shareTaxLiabilityFen(state: ShareArmState): number {
  let total = ZERO_RATIONAL;
  for (const tax of sortedShareTaxes(state)) {
    if (tax.state !== 'RECOGNISED') continue;
    total = rationalAdd(total, tax.amountFen);
  }
  return Number(halfUpDivide(total.numerator, total.denominator));
}

/**
 * The ACTUAL share-tax metric of one arm.
 *
 * In the retrospective mode the actual share tax is NEVER established by a scenario: it
 * stays `null` and the excluded reason is explicit. The internal scenario booking of
 * zero is never presented as a real zero tax (contract 1077 §2.3).
 */
export function shareTaxActualMetric(state: ShareArmState): {
  readonly actualFen: number | null;
  readonly excludedReason: string | null;
  readonly scenarioDeductedFen: number;
  readonly scenarioNotDeductedFen: number | null;
} {
  if (modeDeductsShareTax(state.mode)) {
    const liability = shareTaxLiabilityFen(state);
    return { actualFen: liability, excludedReason: null, scenarioDeductedFen: liability, scenarioNotDeductedFen: 0 };
  }
  const recognised = sortedShareTaxes(state).filter((tax) => tax.state === 'RECOGNISED');
  const known = recognised.reduce((total, tax) => rationalAdd(total, tax.amountFen), ZERO_RATIONAL);
  const notDeducted = rationalIsZero(known) ? null : Number(halfUpDivide(known.numerator, known.denominator));
  return {
    actualFen: null,
    excludedReason: RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
    scenarioDeductedFen: 0,
    scenarioNotDeductedFen: notDeducted,
  };
}

/**
 * The account equity of one arm at a session close, in fen.
 *
 *   NAV = cash + economic shares at market + cash receivable / pending
 *         - the recognised and unpaid share-tax liability
 *
 * A reservation is NOT an asset, and a record-date entitlement is NOT an asset
 * (contract 965 M2).
 *
 * DELTA (contract 1077 §2.3): in the retrospective mode the share tax is NEVER
 * deducted, because the actual share tax of the observed actions is UNKNOWN and an
 * unknown liability is never booked as zero. The equity of the retrospective mode is
 * therefore explicitly the PRE-SHARE-TAX scenario equity and never a historical after-tax
 * NAV.
 */
export function accountEquityFenShare(state: ShareArmState, marketValueFen: number): number {
  const liability = modeDeductsShareTax(state.mode) ? shareTaxLiabilityFen(state) : 0;
  const equity = state.cashFen + marketValueFen + dividendAssetFenShare(state) - liability;
  assertSafeInteger(equity, 'equity_fen');
  return equity;
}

// ---------------------------------------------------------------------------
// The atomic fills
// ---------------------------------------------------------------------------

export interface ShareBuyCommit {
  readonly symbol: string;
  readonly quantity: number;
  readonly referenceFen: number;
  readonly qfqClose: number | null;
  readonly date: string;
  readonly orderId: string;
}

/**
 * The atomic commit of one buy fill.
 *
 * The qfq signal cost is weighted by the EXISTING ECONOMIC quantity (contract 965 M1:
 * pending listed shares count in the weighting), and the raw basis is accumulated
 * exactly. The tier flags, the peak and the first-entry date are never reset when the
 * original shares are sold and only a pending entitlement remains.
 */
export function commitBuyFillShare(state: ShareArmState, commit: ShareBuyCommit): ShareHolding {
  assertSafeInteger(commit.quantity, 'buy_quantity'); assertSafeInteger(commit.referenceFen, 'buy_reference');
  if (commit.quantity <= 0 || commit.referenceFen <= 0) throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'non_positive_buy');
  const cost = buyCashCostFen(commit.referenceFen, commit.quantity);
  assertSafeInteger(cost, 'buy_cash_cost');
  if (cost > state.cashFen) {
    throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'insufficient_cash', { symbol: commit.symbol, cost });
  }
  const existing = state.holdings.get(commit.symbol);
  const previousQty = existing ? economicQtyOf(existing) : ZERO_RATIONAL;
  const previousQtyNumber = existing ? integerQtyOf(previousQty) : 0;
  if (existing && previousQtyNumber === null) {
    throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `NON_INTEGRAL_ECONOMIC_QUANTITY:${commit.symbol}`);
  }
  const baseQtyNumber = previousQtyNumber ?? 0;
  const nextQtyNumber = baseQtyNumber + commit.quantity;
  const signalBasis = existing ? baseQtyNumber * existing.signalCost : 0;
  const signalCost = commit.qfqClose !== null && Number.isFinite(commit.qfqClose) && commit.qfqClose > 0
    ? (signalBasis + commit.quantity * commit.qfqClose) / nextQtyNumber
    : (existing?.signalCost ?? 0);
  const rawBasis = existing ? existing.basisFen : ZERO_RATIONAL;
  const holding: ShareHolding = existing ?? {
    symbol: commit.symbol,
    tradableQty: ZERO_RATIONAL,
    buyT1Qty: ZERO_RATIONAL,
    pendingListingQty: ZERO_RATIONAL,
    basisFen: ZERO_RATIONAL,
    signalCost: 0,
    firstEntryDate: commit.date,
    lastBuyDate: null,
    tier20Filled: false,
    tier35Filled: false,
    signalPeak: 0,
    lots: [],
  };
  holding.basisFen = rationalAdd(rawBasis, rational(BigInt(commit.referenceFen * commit.quantity)));
  holding.signalCost = signalCost;
  holding.lastBuyDate = commit.date;
  if (holding.signalPeak === 0 && commit.qfqClose !== null && Number.isFinite(commit.qfqClose) && commit.qfqClose > 0) {
    holding.signalPeak = commit.qfqClose;
  }
  holding.lots.push({
    lotId: `lot|${commit.orderId}`,
    kind: 'PURCHASE',
    qty: rational(BigInt(commit.quantity)),
    tradableQty: ZERO_RATIONAL,
    basisFen: ZERO_RATIONAL,
    acquiredDate: commit.date,
    listDate: null,
    available: false,
  });
  state.holdings.set(commit.symbol, holding);
  state.cashFen -= cost;
  assertSafeInteger(state.cashFen, 'cash_fen_after_buy');
  refreshBuckets(holding);
  return holding;
}

export interface ShareSellCommit {
  readonly symbol: string;
  readonly quantity: number;
  readonly referenceFen: number;
  readonly date: string;
  readonly reasonCode: string;
  readonly orderId: string;
}

export interface ShareSellCommitResult {
  readonly holding: ShareHolding | null;
  /** The exact basis released by the sale, in fen. */
  readonly releasedBasisFen: Rational;
  /** The realised result of the sale, in fen (exact). */
  readonly realizedPnlFen: Rational;
}

/**
 * The atomic commit of one sell fill.
 *
 * Only TRADABLE shares may be sold. The released basis is `B * q / Qeconomic` of the
 * moment of the sale (contract 965 M2), so the disposed basis plus the remaining basis
 * always equals the accumulated purchase basis. The holding survives while its ECONOMIC
 * quantity is positive.
 */
export function commitSellFillShare(state: ShareArmState, commit: ShareSellCommit): ShareSellCommitResult {
  const existing = state.holdings.get(commit.symbol);
  if (!existing) {
    throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'no_position', { symbol: commit.symbol });
  }
  const tradable = integerQtyOf(existing.tradableQty);
  if (tradable === null || tradable < commit.quantity) {
    throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'not_tradable', {
      symbol: commit.symbol, requested: commit.quantity, tradable: rationalToDecimalString(existing.tradableQty),
    });
  }
  const economic = economicQtyOf(existing);
  const economicNumber = integerQtyOf(economic);
  if (economicNumber === null) {
    throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `NON_INTEGRAL_ECONOMIC_QUANTITY:${commit.symbol}`);
  }
  const proceeds = sellCashProceedsFen(commit.referenceFen, commit.quantity);
  assertSafeInteger(commit.quantity, 'sell_quantity');
  if (commit.quantity <= 0) throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'non_positive_sell');
  assertSafeInteger(state.cashFen + proceeds, 'cash_fen_after_sell');
  // Validate the complete allocation before changing cash or any lot.
  const lotCapacity = existing.lots.reduce((sum, lot) => sum + (integerQtyOf(lot.tradableQty) ?? 0), 0);
  if (lotCapacity !== tradable) {
    throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'lot_conservation_failed', { symbol: commit.symbol });
  }
  state.cashFen += proceeds;
  const released = rationalMul(existing.basisFen, rationalDiv(rational(BigInt(commit.quantity)), economic));
  existing.basisFen = rationalSub(existing.basisFen, released);
  // Consume the tradable quantity from the lots, oldest first.
  let remaining = commit.quantity;
  for (const lot of existing.lots) {
    if (remaining <= 0) break;
    const lotTradable = integerQtyOf(lot.tradableQty) ?? 0;
    if (lotTradable <= 0) continue;
    const consumed = Math.min(lotTradable, remaining);
    lot.tradableQty = rationalSub(lot.tradableQty, rational(BigInt(consumed)));
    lot.qty = rationalSub(lot.qty, rational(BigInt(consumed)));
    remaining -= consumed;
  }
  if (remaining !== 0) {
    throw new ShareLifecycleFailure('ATOMIC_COMMIT_REFUSED', 'lot_conservation_failed', { symbol: commit.symbol, remaining });
  }
  // A fully sold and available lot is gone: it must not keep contributing to the
  // economic quantity of the holding.
  existing.lots = existing.lots.filter((lot) => !(lot.available && lot.tradableQty.numerator === 0n));
  if (commit.reasonCode === 'PROFIT_TIER_1') existing.tier20Filled = true;
  if (commit.reasonCode === 'PROFIT_TIER_2') existing.tier35Filled = true;
  refreshBuckets(existing);
  // The trading fee is an independent expense and never part of the cost basis
  // (contract 965 M2), so the realised result is the notional minus the released basis.
  const realized = rationalSub(rational(BigInt(commit.referenceFen * commit.quantity)), released);
  const remainingEconomic = integerQtyOf(economicQtyOf(existing)) ?? 0;
  if (remainingEconomic <= 0) {
    state.holdings.delete(commit.symbol);
    return { holding: null, releasedBasisFen: released, realizedPnlFen: realized };
  }
  return { holding: existing, releasedBasisFen: released, realizedPnlFen: realized };
}

// ---------------------------------------------------------------------------
// The T+1 settlement and the listing migration
// ---------------------------------------------------------------------------

/**
 * Advance the T+1 settlement of the purchase lots of every holding.
 *
 * The generic settlement NEVER unlocks a not-yet-listed bonus or reserve lot
 * (contract 965 §3.3 and M1).
 */
export function settleT1Share(state: ShareArmState, sessionDate: string): void {
  for (const holding of sortedShareHoldings(state)) {
    let changed = false;
    for (const lot of holding.lots) {
      if (lot.kind !== 'PURCHASE' || lot.available) continue;
      if (holding.lastBuyDate !== null && holding.lastBuyDate < sessionDate) {
        lot.tradableQty = lot.qty;
        lot.available = true;
        changed = true;
      }
    }
    if (changed) refreshBuckets(holding);
  }
}

export interface ListingUnlock {
  readonly lotId: string;
  readonly symbol: string;
  readonly qty: number;
  readonly listDate: string;
}

/**
 * The listing migration: a not-yet-listed lot becomes tradable.
 *
 * The migration NEVER changes the economic quantity, NEVER adds an asset and NEVER
 * resets the tier, the peak or the first-entry date (contract 965 §3.3, S04).
 */
export function unlockListedLots(
  state: ShareArmState,
  unlocks: readonly { readonly lotId: string; readonly symbol: string; readonly qty: number; readonly listDate: string }[],
): ListingUnlock[] {
  const applied: ListingUnlock[] = [];
  for (const unlock of unlocks) {
    const holding = state.holdings.get(unlock.symbol);
    if (!holding) {
      throw new ShareLifecycleFailure('LISTING_UNPROVEN', `listing_without_holding:${unlock.symbol}`, { symbol: unlock.symbol });
    }
    const lot = holding.lots.find((candidate) => candidate.lotId === unlock.lotId);
    if (!lot) {
      throw new ShareLifecycleFailure('LISTING_UNPROVEN', `listing_without_lot:${unlock.lotId}`, { lotId: unlock.lotId });
    }
    if (lot.available) {
      throw new ShareLifecycleFailure('LISTING_UNPROVEN', `listing_twice:${unlock.lotId}`, { lotId: unlock.lotId });
    }
    const pending = rationalSub(lot.qty, lot.tradableQty);
    const pendingNumber = integerQtyOf(pending);
    if (pendingNumber === null || pendingNumber !== unlock.qty) {
      throw new ShareLifecycleFailure('LISTING_UNPROVEN', `listing_quantity_mismatch:${unlock.lotId}`, {
        lotId: unlock.lotId, pending: rationalToDecimalString(pending), declared: unlock.qty,
      });
    }
    lot.tradableQty = lot.qty;
    lot.available = true;
    refreshBuckets(holding);
    applied.push({ ...unlock });
  }
  return applied;
}

/** Record the qfq signal peak of every holding at a session close. */
export function advanceSignalPeaksShare(
  state: ShareArmState,
  qfqClose: ReadonlyMap<string, readonly (number | null)[]>,
  sessionIndex: number,
): void {
  for (const holding of sortedShareHoldings(state)) {
    const close = qfqClose.get(holding.symbol)?.[sessionIndex];
    if (close !== undefined && close !== null && Number.isFinite(close) && close > holding.signalPeak) {
      holding.signalPeak = close;
    }
  }
}

// ---------------------------------------------------------------------------
// The reservation ledger (unchanged from 916 §4.2)
// ---------------------------------------------------------------------------

/** The free cash of one arm: the cash that no buy reservation has earmarked. */
export function freeCashFenShare(state: ShareArmState): number {
  const reserved = sortedShareReservations(state).reduce((total, reservation) => total + reservation.reservedFen, 0);
  return state.cashFen - reserved;
}

/** Reserve cash for one buy order. The reservation never exceeds the free cash. */
export function createReservationShare(
  state: ShareArmState,
  orderId: string,
  symbol: string,
  requestedQty: number,
  requestedFen: number,
  sessionIndex: number,
): void {
  const free = freeCashFenShare(state);
  const reservedFen = Math.max(0, Math.min(requestedFen, free));
  state.reservations.set(orderId, { orderId, symbol, requestedQty, reservedFen, createdAtSessionIndex: sessionIndex });
}

/** Release one reservation. */
export function releaseReservationShare(state: ShareArmState, orderId: string): void {
  state.reservations.delete(orderId);
}

/** The sum of the active reservations of one arm, in fen. */
export function reservedFenShare(state: ShareArmState): number {
  return sortedShareReservations(state).reduce((total, reservation) => total + reservation.reservedFen, 0);
}

// ---------------------------------------------------------------------------
// The cash dividend lifecycle (private port of V1 session.ts, unchanged economics)
// ---------------------------------------------------------------------------

export interface CashDividendEvent {
  readonly actionId: string;
  readonly symbol: string;
  readonly event: 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE';
  readonly entitledQty: number;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
}

/**
 * The gross cash dividend of one entitlement, using the FROZEN 20% diagnostic model of
 * 916. The provider `after tax` value is never used as the model and is never deducted
 * a second time (contract 965 M5).
 */
export function cashDividendAmounts(grossPerShareCny: string, entitledQty: number): { grossFen: number; taxFen: number; netFen: number } {
  const amount = parseRationalAmount(grossPerShareCny);
  const grossFen = grossDividendFen(amount, entitledQty);
  const taxFen = dividendTaxFen(grossFen);
  return { grossFen, taxFen, netFen: grossFen - taxFen };
}

// ---------------------------------------------------------------------------
// The persisted snapshot
// ---------------------------------------------------------------------------

export interface PersistedShareLot {
  readonly lotId: string;
  readonly kind: 'PURCHASE' | 'BONUS' | 'RESERVE';
  readonly qty: string;
  readonly tradableQty: string;
  readonly basisFen: string;
  readonly acquiredDate: string;
  readonly listDate: string | null;
  readonly available: boolean;
}

export interface PersistedShareHolding {
  readonly symbol: string;
  readonly tradableQty: string;
  readonly buyT1Qty: string;
  readonly pendingListingQty: string;
  readonly economicQty: string;
  readonly basisFen: string;
  readonly signalCost: number;
  readonly firstEntryDate: string;
  readonly lastBuyDate: string | null;
  readonly tier20Filled: boolean;
  readonly tier35Filled: boolean;
  readonly signalPeak: number;
  readonly lots: readonly PersistedShareLot[];
}

export interface PersistedShareArmState {
  readonly armId: string;
  /** The scenario mode of the arm; it is part of the persisted identity. */
  readonly mode: string;
  readonly cashFen: number;
  readonly holdings: readonly PersistedShareHolding[];
  readonly dividends: readonly { readonly actionId: string; readonly symbol: string; readonly entitledQty: number; readonly grossFen: number; readonly taxFen: number; readonly netFen: number; readonly recordDate: string; readonly exDate: string; readonly payDate: string; readonly paySessionDate: string | null; readonly state: string }[];
  readonly entitlements: readonly { readonly actionId: string; readonly symbol: string; readonly recordDate: string; readonly entitledQty: string; readonly entitledBasisFen: string; readonly state: string; readonly sourceRow: string; readonly actionSha256: string; readonly issuance: import('./contracts.js').EntitlementSnapshot['issuance'] }[];
  readonly shareTaxes: readonly { readonly actionId: string; readonly symbol: string; readonly classification: string; readonly amountFen: string; readonly recognisedDate: string; readonly debitDate: string | null; readonly paidDate: string | null; readonly state: string }[];
  readonly reservations: readonly { readonly orderId: string; readonly symbol: string; readonly requestedQty: number; readonly reservedFen: number; readonly createdAtSessionIndex: number }[];
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly recoveryCounter: number;
  readonly cooldownUntilIndex: number;
  readonly sessionIndex: number;
}

/** Serialize one arm state with sorted, deterministic ordering. */
export function snapshotShareArmState(state: ShareArmState): PersistedShareArmState {
  return {
    armId: state.armId,
    mode: state.mode,
    cashFen: state.cashFen,
    holdings: sortedShareHoldings(state).map((holding) => ({
      symbol: holding.symbol,
      tradableQty: rationalToDecimalString(holding.tradableQty),
      buyT1Qty: rationalToDecimalString(holding.buyT1Qty),
      pendingListingQty: rationalToDecimalString(holding.pendingListingQty),
      economicQty: rationalToDecimalString(economicQtyOf(holding)),
      basisFen: rationalToDecimalString(holding.basisFen),
      signalCost: holding.signalCost,
      firstEntryDate: holding.firstEntryDate,
      lastBuyDate: holding.lastBuyDate,
      tier20Filled: holding.tier20Filled,
      tier35Filled: holding.tier35Filled,
      signalPeak: holding.signalPeak,
      lots: holding.lots.map((lot) => ({
        lotId: lot.lotId,
        kind: lot.kind,
        qty: rationalToDecimalString(lot.qty),
        tradableQty: rationalToDecimalString(lot.tradableQty),
        basisFen: rationalToDecimalString(lot.basisFen),
        acquiredDate: lot.acquiredDate,
        listDate: lot.listDate,
        available: lot.available,
      })),
    })),
    dividends: sortedShareDividends(state).map((dividend) => ({ ...dividend })),
    entitlements: [...state.entitlements.values()]
      .sort((left, right) => left.actionId.localeCompare(right.actionId))
      .map((snapshot) => ({
        actionId: snapshot.actionId,
        symbol: snapshot.symbol,
        recordDate: snapshot.recordDate,
        entitledQty: rationalToDecimalString(snapshot.entitledQty),
        entitledBasisFen: rationalToDecimalString(snapshot.entitledBasisFen),
        state: snapshot.state,
        sourceRow: snapshot.sourceRow,
        actionSha256: snapshot.actionSha256,
        issuance: snapshot.issuance,
      })),
    shareTaxes: sortedShareTaxes(state).map((tax) => ({
      actionId: tax.actionId,
      symbol: tax.symbol,
      classification: tax.classification,
      amountFen: rationalToDecimalString(tax.amountFen),
      recognisedDate: tax.recognisedDate,
      debitDate: tax.debitDate,
      paidDate: tax.paidDate,
      state: tax.state,
    })),
    reservations: sortedShareReservations(state).map((reservation) => ({ ...reservation })),
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen: state.localPeakFen,
    recoveryCounter: state.recoveryCounter,
    cooldownUntilIndex: state.cooldownUntilIndex,
    sessionIndex: state.sessionIndex,
  };
}

/** Restore one arm state from its persisted snapshot. */
export function restoreShareArmState(snapshot: PersistedShareArmState): ShareArmState {
  const state: ShareArmState = {
    armId: snapshot.armId,
    mode: snapshot.mode,
    cashFen: snapshot.cashFen,
    holdings: new Map<string, ShareHolding>(),
    dividends: new Map(),
    entitlements: new Map(),
    shareTaxes: new Map(),
    reservations: new Map(),
    reportingPeakFen: snapshot.reportingPeakFen,
    localPeakFen: snapshot.localPeakFen,
    recoveryCounter: snapshot.recoveryCounter,
    cooldownUntilIndex: snapshot.cooldownUntilIndex,
    sessionIndex: snapshot.sessionIndex,
  };
  for (const holding of snapshot.holdings) {
    state.holdings.set(holding.symbol, {
      symbol: holding.symbol,
      tradableQty: parseRationalText(holding.tradableQty),
      buyT1Qty: parseRationalText(holding.buyT1Qty),
      pendingListingQty: parseRationalText(holding.pendingListingQty),
      basisFen: parseRationalText(holding.basisFen),
      signalCost: holding.signalCost,
      firstEntryDate: holding.firstEntryDate,
      lastBuyDate: holding.lastBuyDate,
      tier20Filled: holding.tier20Filled,
      tier35Filled: holding.tier35Filled,
      signalPeak: holding.signalPeak,
      lots: holding.lots.map((lot) => ({
        lotId: lot.lotId,
        kind: lot.kind,
        qty: parseRationalText(lot.qty),
        tradableQty: parseRationalText(lot.tradableQty),
        basisFen: parseRationalText(lot.basisFen),
        acquiredDate: lot.acquiredDate,
        listDate: lot.listDate,
        available: lot.available,
      })),
    });
  }
  for (const dividend of snapshot.dividends) {
    state.dividends.set(dividend.actionId, { ...dividend, state: dividend.state as DividendLifecycle });
  }
  for (const entitlement of snapshot.entitlements) {
    state.entitlements.set(entitlement.actionId, {
      actionId: entitlement.actionId,
      symbol: entitlement.symbol,
      recordDate: entitlement.recordDate,
      entitledQty: parseRationalText(entitlement.entitledQty),
      entitledBasisFen: parseRationalText(entitlement.entitledBasisFen),
      state: entitlement.state as 'ENTITLED' | 'ISSUED',
      sourceRow: entitlement.sourceRow,
      actionSha256: entitlement.actionSha256,
      issuance: entitlement.issuance,
    });
  }
  for (const tax of snapshot.shareTaxes) {
    state.shareTaxes.set(tax.actionId, {
      actionId: tax.actionId,
      symbol: tax.symbol,
      classification: tax.classification as ShareTaxObligation['classification'],
      amountFen: parseRationalText(tax.amountFen),
      recognisedDate: tax.recognisedDate,
      debitDate: tax.debitDate,
      paidDate: tax.paidDate,
      state: tax.state as ShareTaxLifecycle,
    });
  }
  for (const reservation of snapshot.reservations) state.reservations.set(reservation.orderId, { ...reservation });
  return state;
}

/** Parse an exact rational that was persisted as a decimal string. */
export function parseRationalText(text: string): Rational {
  if (/^-?\d+\/\d+$/.test(text)) {
    const [numerator, denominator] = text.split('/');
    return rational(BigInt(numerator), BigInt(denominator));
  }
  return rationalFromDecimal(text);
}

/** A comparable key of one lot, used by the deterministic lot ordering. */
export function lotSortKey(lot: ShareLot): string {
  return `${lot.acquiredDate}|${lot.lotId}`;
}

export { ONE_RATIONAL, ZERO_RATIONAL, rationalCompare };
