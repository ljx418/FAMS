/**
 * ELG-E1 — the account ledger: cash, lots, sellability, reservations and NAV.
 *
 * The account owns ONE cash pool. Core and tactical are ACCOUNTING SLEEVES of one symbol
 * position, not separate funding sources: a sleeve can never be funded twice.
 *
 * Every function is pure: it receives immutable state and returns new immutable state.
 */

import { compareLots, compareReservations, roundHalfUp } from './canonical.js';
import {
  ElgE1AccountState,
  ElgE1Lot,
  ElgE1Reservation,
  ElgE1Sleeve,
} from './types.js';

/** The total quantity of the lots of one symbol, optionally of one sleeve. */
export function totalQty(
  lots: ElgE1Lot[],
  symbol: string,
  sleeve?: ElgE1Sleeve,
): number {
  return lots
    .filter((lot) => lot.symbol === symbol && (sleeve === undefined || lot.sleeve === sleeve))
    .reduce((total, lot) => total + lot.qty, 0);
}

/** The SETTLED quantity of the lots of one symbol, optionally of one sleeve. */
export function settledQty(
  lots: ElgE1Lot[],
  symbol: string,
  sleeve?: ElgE1Sleeve,
): number {
  return lots
    .filter((lot) => lot.symbol === symbol && (sleeve === undefined || lot.sleeve === sleeve))
    .reduce((total, lot) => total + lot.settledQty, 0);
}

/**
 * The SELLABLE quantity of one symbol at one session.
 *
 * A lot is sellable once its settlement session has been reached. A non-session never
 * settles a lot, because the settlement session index is a CANONICAL session index.
 */
export function sellableQty(
  lots: ElgE1Lot[],
  symbol: string,
  sleeve: ElgE1Sleeve | undefined,
  sessionIndex: number,
): number {
  return lots
    .filter(
      (lot) =>
        lot.symbol === symbol &&
        (sleeve === undefined || lot.sleeve === sleeve) &&
        lot.settlesAtSessionIndex !== null &&
        lot.settlesAtSessionIndex <= sessionIndex,
    )
    .reduce((total, lot) => total + lot.settledQty, 0);
}

/** The lots of one symbol and one sleeve, in the canonical FIFO order. */
export function fifoLots(
  lots: ElgE1Lot[],
  symbol: string,
  sleeve: ElgE1Sleeve | undefined,
): ElgE1Lot[] {
  return lots
    .filter((lot) => lot.symbol === symbol && (sleeve === undefined || lot.sleeve === sleeve))
    .sort((left, right) => {
      const bySession = left.acquiredSessionIndex - right.acquiredSessionIndex;
      if (bySession !== 0) return bySession;
      const byChain = (left.chainId ?? '').localeCompare(right.chainId ?? '');
      if (byChain !== 0) return byChain;
      return left.lotId.localeCompare(right.lotId);
    });
}

/** The raw marks of one session: the last verified raw close of every symbol. */
export type ElgE1Marks = Readonly<Record<string, number>>;

/** The NAV of the account. */
export interface ElgE1NavBreakdown {
  readonly availableCashFen: number;
  readonly reservedCashFen: number;
  readonly pendingCashCreditFen: number;
  readonly receivablesNetFen: number;
  readonly liabilitiesFen: number;
  readonly coreMarketValueFen: number;
  readonly tacticalMarketValueFen: number;
  readonly navFen: number;
}

/**
 * The daily NAV.
 *
 * `NAV = available cash + reserved cash + pending cash credit + marked core/tactical
 * positions + receivables - liabilities`.
 *
 * A reservation is a CASH CLASSIFICATION, not an asset and not an expense: it is part of
 * the cash the account owns.
 */
export function computeNav(
  account: {
    readonly availableCashFen: number;
    readonly reservedCashFen: number;
    readonly pendingCashCreditFen: number;
    readonly receivablesNetFen: number;
    readonly liabilitiesFen: number;
    readonly lots: ElgE1Lot[];
  },
  marks: ElgE1Marks,
): ElgE1NavBreakdown {
  let coreMarketValueFen = 0;
  let tacticalMarketValueFen = 0;
  for (const lot of account.lots) {
    if (lot.qty === 0) continue;
    const mark = marks[lot.symbol];
    if (mark === undefined) continue;
    const value = mark * lot.qty;
    if (lot.sleeve === 'core') coreMarketValueFen += value;
    else tacticalMarketValueFen += value;
  }
  const navFen =
    account.availableCashFen +
    account.reservedCashFen +
    account.pendingCashCreditFen +
    coreMarketValueFen +
    tacticalMarketValueFen +
    account.receivablesNetFen -
    account.liabilitiesFen;
  return {
    availableCashFen: account.availableCashFen,
    reservedCashFen: account.reservedCashFen,
    pendingCashCreditFen: account.pendingCashCreditFen,
    receivablesNetFen: account.receivablesNetFen,
    liabilitiesFen: account.liabilitiesFen,
    coreMarketValueFen,
    tacticalMarketValueFen,
    navFen,
  };
}

/** The active reservations of an account. */
export function activeReservations(reservations: ElgE1Reservation[]): ElgE1Reservation[] {
  return reservations.filter((reservation) => reservation.state === 'ACTIVE');
}

/** The total reserved cash of an account. */
export function reservedCashFen(reservations: ElgE1Reservation[]): number {
  return activeReservations(reservations).reduce(
    (total, reservation) => total + (reservation.amountFen - reservation.releasedFen),
    0,
  );
}

/** Create a reservation. */
export function createReservation(reservation: ElgE1Reservation): ElgE1Reservation[] {
  return [...activeReservations([]), reservation].sort(compareReservations);
}

/** Release the whole remaining amount of a reservation. */
export function releaseReservation(
  reservations: ElgE1Reservation[],
  reservationId: string,
  sessionIndex: number,
  reason: 'fill' | 'cancel' | 'expiry',
): ElgE1Reservation[] {
  return reservations.map((reservation) => {
    if (reservation.reservationId !== reservationId) return reservation;
    if (reservation.state === 'RELEASED') return reservation;
    return {
      ...reservation,
      releasedFen: reservation.amountFen,
      state: 'RELEASED',
      releasedAtSessionIndex: sessionIndex,
      releaseReason: reason,
    };
  });
}

/**
 * Release PART of a reservation after a partial fill.
 *
 * A partial fill retains only the reserve needed for the REMAINING quantity plus its
 * worst-case cost. The released amount returns to the available cash.
 */
export function reduceReservation(
  reservations: ElgE1Reservation[],
  reservationId: string,
  releasedFen: number,
  sessionIndex: number,
  reason: 'fill' | 'cancel' | 'expiry',
): { readonly reservations: ElgE1Reservation[]; readonly releasedCashFen: number } {
  let releasedCashFen = 0;
  const next = reservations.map((reservation) => {
    if (reservation.reservationId !== reservationId) return reservation;
    if (reservation.state === 'RELEASED') return reservation;
    const remaining = reservation.amountFen - reservation.releasedFen;
    const amount = Math.min(remaining, Math.max(0, releasedFen));
    releasedCashFen += amount;
    const released = reservation.releasedFen + amount;
    const fullyReleased = released >= reservation.amountFen;
    return {
      ...reservation,
      releasedFen: released,
      state: fullyReleased ? ('RELEASED' as const) : ('ACTIVE' as const),
      releasedAtSessionIndex: fullyReleased ? sessionIndex : null,
      releaseReason: fullyReleased ? reason : null,
    };
  });
  return { reservations: next, releasedCashFen };
}

/** The lots of an account, in the canonical order. */
export function sortedLots(lots: ElgE1Lot[]): ElgE1Lot[] {
  return [...lots].sort(compareLots);
}

/**
 * The allocation of a cost over a quantity.
 *
 * The allocation is proportional by quantity and the REMAINDER FEN goes to the
 * lexicographically smallest fill id, so the allocation always sums back to the cost.
 */
export function allocateCostFen(
  totalCostFen: number,
  quantities: readonly { readonly fillId: string; readonly qty: number }[],
): Record<string, number> {
  const totalQty = quantities.reduce((total, entry) => total + entry.qty, 0);
  const allocation: Record<string, number> = {};
  if (totalQty === 0) return allocation;
  const ordered = [...quantities].sort((left, right) => left.fillId.localeCompare(right.fillId));
  let distributed = 0;
  ordered.forEach((entry, index) => {
    if (index === ordered.length - 1) {
      allocation[entry.fillId] = totalCostFen - distributed;
      return;
    }
    const share = roundHalfUp(totalCostFen * entry.qty, totalQty);
    allocation[entry.fillId] = share;
    distributed += share;
  });
  return allocation;
}

/** The empty account state. */
export function emptyAccount(): ElgE1AccountState {
  return {
    availableCashFen: 0,
    reservedCashFen: 0,
    pendingCashCreditFen: 0,
    receivablesNetFen: 0,
    liabilitiesFen: 0,
    lots: [],
    reservations: [],
    orders: [],
    chains: [],
    attempts: [],
    fills: [],
    receivables: [],
    appliedActionIds: [],
    appliedActionDigests: {},
    entitlements: {},
    navFen: 0,
    coreMarketValueFen: 0,
    tacticalMarketValueFen: 0,
  };
}
