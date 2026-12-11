/**
 * Daily control V1 — the per-arm state and its atomic money / share transitions.
 *
 * Every monetary value in this file is an exact integer number of fen. The state is
 * serialized with sorted keys and safe integers only, so a persisted package can be read
 * back in a new process and compared byte for byte.
 *
 * The transitions here are the atomic ones of contract 916 §5:
 *   - mark to market at the raw close of a session;
 *   - the account equity of one arm (cash + positions + dividend assets);
 *   - the atomic commit of a buy fill and of a sell fill, with cash and share conservation;
 *   - the buy reservation ledger of contract 916 §4.2.
 *
 * No decision logic and no session ordering lives here.
 */

import {
  ArmState,
  DividendState,
  HoldingState,
  ReservationState,
  assertSafeInteger,
  cloneArmState,
  dividendAssetFen,
  halfUpDivide,
  sortedDividends,
  sortedHoldings,
  sortedReservations,
  DailyControlFailure,
  FEE_BPS_ONE_WAY,
} from './contracts.js';

export interface PositionMark {
  readonly symbol: string;
  readonly quantity: number;
  readonly settledQty: number;
  readonly closeFen: number | null;
  readonly marketValueFen: number;
  readonly stale: boolean;
}

export interface MarkResult {
  readonly positions: readonly PositionMark[];
  readonly marketValueFen: number;
}

/** The all-in one-way fee of one order, in fen (half-up on the total notional). */
export function feeFen(referenceFen: number, quantity: number): number {
  if (!Number.isSafeInteger(referenceFen) || referenceFen < 0) throw new Error('FEE_REFUSED:reference');
  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('FEE_REFUSED:quantity');
  if (quantity === 0) return 0;
  return Number(halfUpDivide(BigInt(referenceFen) * BigInt(quantity) * BigInt(FEE_BPS_ONE_WAY), 10000n));
}

/** The cash a buy costs: the raw notional plus the all-in fee. */
export function buyCashCostFen(referenceFen: number, quantity: number): number {
  return referenceFen * quantity + feeFen(referenceFen, quantity);
}

/** The cash a sell returns: the raw notional minus the all-in fee. */
export function sellCashProceedsFen(referenceFen: number, quantity: number): number {
  return referenceFen * quantity - feeFen(referenceFen, quantity);
}

/**
 * Mark every held position at the raw close of one session.
 *
 * A session without an observed raw close marks the position at its last observed close
 * and flags it stale; a missing price is never valued at zero.
 */
export function markToMarket(
  state: ArmState,
  rawCloseFen: ReadonlyMap<string, readonly (number | null)[]>,
  sessionIndex: number,
  lastObservedCloseFen: ReadonlyMap<string, number>,
): MarkResult {
  const positions: PositionMark[] = [];
  let marketValueFen = 0;
  for (const holding of sortedHoldings(state)) {
    const observed = rawCloseFen.get(holding.symbol)?.[sessionIndex];
    const stale = observed === undefined || observed === null || !Number.isFinite(observed);
    const closeFen = stale ? (lastObservedCloseFen.get(holding.symbol) ?? null) : (observed as number);
    const value = (closeFen ?? 0) * holding.quantity;
    marketValueFen += value;
    positions.push({
      symbol: holding.symbol,
      quantity: holding.quantity,
      settledQty: holding.settledQty,
      closeFen,
      marketValueFen: value,
      stale,
    });
  }
  return { positions, marketValueFen };
}

/** The account equity of one arm at a session close, in fen. */
export function accountEquityFen(state: ArmState, marketValueFen: number): number {
  const equity = state.cashFen + marketValueFen + dividendAssetFen(state);
  assertSafeInteger(equity, 'equity_fen');
  return equity;
}

/**
 * The unrealised profit of the open positions at one mark, in fen.
 *
 * It is the second half of the profit closure of contract 916 §5: the account equity must
 * equal the initial cash plus the realised profit plus the unrealised profit minus the
 * fees plus the net dividend money (finding F08).
 */
export function unrealizedPnlFen(state: ArmState, marks: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const holding of sortedHoldings(state)) {
    const mark = marks.get(holding.symbol);
    if (mark === undefined) continue;
    total += (mark - holding.rawAvgCostFen) * holding.quantity;
  }
  return total;
}

export interface BuyCommit {
  readonly symbol: string;
  readonly quantity: number;
  readonly referenceFen: number;
  readonly qfqClose: number | null;
  readonly date: string;
}

/**
 * The atomic commit of one buy fill.
 *
 * The qfq signal cost is weighted by the EXISTING quantity and the qfq close of the fill
 * session; the raw average cost is tracked separately and is never used as the signal cost
 * (contract 916 §3.1).
 */
export function commitBuyFill(state: ArmState, commit: BuyCommit): HoldingState {
  const cost = buyCashCostFen(commit.referenceFen, commit.quantity);
  if (cost > state.cashFen) throw new DailyControlFailure('ATOMIC_COMMIT_REFUSED', 'insufficient_cash', { symbol: commit.symbol, cost });
  const existing = state.holdings.get(commit.symbol);
  const previousQty = existing?.quantity ?? 0;
  const nextQty = previousQty + commit.quantity;
  const basis = existing ? existing.quantity * existing.signalCost : 0;
  const signalCost = commit.qfqClose !== null && Number.isFinite(commit.qfqClose) && commit.qfqClose > 0
    ? (basis + commit.quantity * commit.qfqClose) / nextQty
    : (existing?.signalCost ?? 0);
  const rawBasis = existing ? existing.quantity * existing.rawAvgCostFen : 0;
  const rawAvgCostFen = nextQty > 0 ? (rawBasis + commit.quantity * commit.referenceFen) / nextQty : 0;
  const holding: HoldingState = {
    symbol: commit.symbol,
    quantity: nextQty,
    settledQty: existing?.settledQty ?? 0,
    rawAvgCostFen,
    signalCost,
    firstEntryDate: existing?.firstEntryDate ?? commit.date,
    lastBuyDate: commit.date,
    tier20Filled: existing?.tier20Filled ?? false,
    tier35Filled: existing?.tier35Filled ?? false,
    signalPeak: existing?.signalPeak ?? (commit.qfqClose !== null && commit.qfqClose > 0 ? commit.qfqClose : 0),
  };
  state.holdings.set(commit.symbol, holding);
  state.cashFen -= cost;
  assertSafeInteger(state.cashFen, 'cash_fen_after_buy');
  return holding;
}

export interface SellCommit {
  readonly symbol: string;
  readonly quantity: number;
  readonly referenceFen: number;
  readonly date: string;
  readonly reasonCode: string;
}

/**
 * The atomic commit of one sell fill.
 *
 * Only an ACTUAL sell fill may set a profit-tier flag (contract 916 §3.2): a rejected or
 * unfilled order never does.
 */
export function commitSellFill(state: ArmState, commit: SellCommit): HoldingState {
  const existing = state.holdings.get(commit.symbol);
  if (!existing) throw new DailyControlFailure('ATOMIC_COMMIT_REFUSED', 'no_position', { symbol: commit.symbol });
  if (commit.quantity > existing.quantity) throw new DailyControlFailure('ATOMIC_COMMIT_REFUSED', 'quantity_exceeds_holding', { symbol: commit.symbol });
  if (commit.quantity > existing.settledQty) throw new DailyControlFailure('ATOMIC_COMMIT_REFUSED', 'not_settled', { symbol: commit.symbol });
  const proceeds = sellCashProceedsFen(commit.referenceFen, commit.quantity);
  state.cashFen += proceeds;
  assertSafeInteger(state.cashFen, 'cash_fen_after_sell');
  const quantity = existing.quantity - commit.quantity;
  const settledQty = existing.settledQty - commit.quantity;
  if (commit.reasonCode === 'PROFIT_TIER_1') existing.tier20Filled = true;
  if (commit.reasonCode === 'PROFIT_TIER_2') existing.tier35Filled = true;
  if (quantity <= 0) {
    state.holdings.delete(commit.symbol);
    return { ...existing, quantity: 0, settledQty: 0 };
  }
  const updated: HoldingState = { ...existing, quantity, settledQty };
  state.holdings.set(commit.symbol, updated);
  return updated;
}

/** The free cash of one arm: the cash that no buy reservation has earmarked. */
export function freeCashFen(state: ArmState): number {
  const reserved = sortedReservations(state).reduce((total, reservation) => total + reservation.reservedFen, 0);
  return state.cashFen - reserved;
}

/**
 * Reserve cash for one buy order.
 *
 * The reservation never exceeds the free cash (contract 916 §4.2): an under-funded
 * reservation is recorded as such and never duplicates cash.
 */
export function createReservation(
  state: ArmState,
  orderId: string,
  symbol: string,
  requestedQty: number,
  requestedFen: number,
  sessionIndex: number,
): ReservationState {
  const free = freeCashFen(state);
  const reservedFen = Math.max(0, Math.min(requestedFen, free));
  const reservation: ReservationState = { orderId, symbol, requestedQty, reservedFen, createdAtSessionIndex: sessionIndex };
  state.reservations.set(orderId, reservation);
  return reservation;
}

/** Release one reservation (an order that resolved, partially or not at all). */
export function releaseReservation(state: ArmState, orderId: string): void {
  state.reservations.delete(orderId);
}

/** The sum of the active reservations of one arm, in fen. */
export function reservedFen(state: ArmState): number {
  return sortedReservations(state).reduce((total, reservation) => total + reservation.reservedFen, 0);
}

/** Advance the T+1 settlement of every holding bought on an earlier session. */
export function settleT1(state: ArmState, sessionDate: string): void {
  for (const holding of sortedHoldings(state)) {
    if (holding.settledQty < holding.quantity && holding.lastBuyDate !== null && holding.lastBuyDate < sessionDate) {
      holding.settledQty = holding.quantity;
    }
  }
}

/** Record the qfq signal peak of every holding at a session close. */
export function advanceSignalPeaks(state: ArmState, qfqClose: ReadonlyMap<string, readonly (number | null)[]>, sessionIndex: number): void {
  for (const holding of sortedHoldings(state)) {
    const close = qfqClose.get(holding.symbol)?.[sessionIndex];
    if (close !== undefined && close !== null && Number.isFinite(close) && close > holding.signalPeak) {
      holding.signalPeak = close;
    }
  }
}

/** The persisted snapshot of one arm state. */
export interface ArmStateSnapshot {
  readonly armId: string;
  readonly cashFen: number;
  readonly holdings: readonly HoldingState[];
  readonly dividends: readonly DividendState[];
  readonly reservations: readonly ReservationState[];
  readonly reportingPeakFen: number;
  readonly localPeakFen: number;
  readonly recoveryCounter: number;
  readonly cooldownUntilIndex: number;
  readonly sessionIndex: number;
}

/** Serialize one arm state with sorted, deterministic ordering. */
export function snapshotArmState(state: ArmState): ArmStateSnapshot {
  return {
    armId: state.armId,
    cashFen: state.cashFen,
    holdings: sortedHoldings(state).map((holding) => ({ ...holding })),
    dividends: sortedDividends(state).map((dividend) => ({ ...dividend })),
    reservations: sortedReservations(state).map((reservation) => ({ ...reservation })),
    reportingPeakFen: state.reportingPeakFen,
    localPeakFen: state.localPeakFen,
    recoveryCounter: state.recoveryCounter,
    cooldownUntilIndex: state.cooldownUntilIndex,
    sessionIndex: state.sessionIndex,
  };
}

/** Restore one arm state from its persisted snapshot. */
export function restoreArmState(snapshot: ArmStateSnapshot): ArmState {
  const state = cloneArmState({
    armId: snapshot.armId,
    cashFen: snapshot.cashFen,
    holdings: new Map<string, HoldingState>(),
    dividends: new Map<string, DividendState>(),
    reservations: new Map<string, ReservationState>(),
    reportingPeakFen: snapshot.reportingPeakFen,
    localPeakFen: snapshot.localPeakFen,
    recoveryCounter: snapshot.recoveryCounter,
    cooldownUntilIndex: snapshot.cooldownUntilIndex,
    sessionIndex: snapshot.sessionIndex,
  });
  for (const holding of snapshot.holdings) state.holdings.set(holding.symbol, { ...holding });
  for (const dividend of snapshot.dividends) state.dividends.set(dividend.actionId, { ...dividend });
  for (const reservation of snapshot.reservations) state.reservations.set(reservation.orderId, { ...reservation });
  return state;
}
