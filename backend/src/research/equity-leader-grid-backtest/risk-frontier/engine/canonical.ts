/**
 * ELG-E1 — canonical identity, integer arithmetic and the canonical array orders.
 *
 * Nothing that depends on the wall clock, the process id, the absolute path, the inode
 * or a random value may enter a canonical economic byte. Every identifier is a hash of
 * the strategy, the cell, the cohort, the symbol, the sleeve, the grid level, the decision
 * index and the generation — never of process metadata.
 */

import { createHash } from 'node:crypto';

import {
  ElgE1Attempt,
  ElgE1Chain,
  ElgE1Fill,
  ElgE1Lot,
  ElgE1Order,
  ElgE1Receivable,
  ElgE1Reservation,
} from './types.js';

/** The canonical JSON of a value: the sorted keys, the arrays in their frozen order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The SHA-256 of the canonical bytes of a value. */
export function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** The SHA-256 of a UTF-8 string. */
export function sha256OfText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * A deterministic identifier.
 *
 * The identifier is the SHA-256 of the canonical JSON of the identity parts. It never
 * contains a path, a timestamp, a process id or a random value.
 */
export function deterministicId(parts: readonly (string | number)[]): string {
  return createHash('sha256')
    .update(canonicalJson(parts.map((part) => String(part))))
    .digest('hex')
    .slice(0, 32);
}

/** The floor of an exact rational, as an integer. */
export function floorDiv(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  return Math.floor(numerator / denominator);
}

/** The ceiling of an exact rational, as an integer. */
export function ceilDiv(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  return Math.ceil(numerator / denominator);
}

/**
 * The ROUND HALF UP of an exact rational, as an integer.
 *
 * Every operand is a non-negative integer and the denominator is positive. The result is
 * computed with integer arithmetic only: `(2n + d) / (2d)` rounded down is the exact
 * half-up rule for a non-negative rational.
 */
export function roundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  if (numerator < 0) return -roundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** Round a price DOWN to the tick. Buy limits round down. */
export function roundPriceDown(fen: number): number {
  return Math.floor(fen / 1) * 1;
}

/** Round a price UP to the tick. Sell limits round up. */
export function roundPriceUp(fen: number): number {
  return Math.ceil(fen / 1) * 1;
}

/** Floor an amount to a whole buy lot. */
export function floorToBuyLot(qty: number, lotSize: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / lotSize) * lotSize;
}

/** Floor an amount to a whole sell lot. */
export function floorToSellLot(qty: number, lotSize: number): number {
  if (qty <= 0) return 0;
  return Math.floor(qty / lotSize) * lotSize;
}

/**
 * The all-in one-way cost of a raw-open notional, in fen.
 *
 * The cost is the accepted research all-in slice: commission, stamp duty, slippage and
 * the other research execution drag in ONE number. It is charged on buys and on sells and
 * it is never added a second time.
 */
export function allInCostFen(notionalFen: number, costBps: number): number {
  if (notionalFen < 0) throw new Error('a notional may not be negative');
  return roundHalfUp(notionalFen * costBps, 10_000);
}

/** The worst-case cost of a quantity at a price. */
export function worstCaseCostFen(priceFen: number, qty: number, costBps: number): number {
  return allInCostFen(priceFen * qty, costBps);
}

/** Compare two strings in the canonical, locale-independent order. */
export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Compare two numbers. */
export function compareNumbers(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The canonical order of the facts: by `factId`. */
export function compareFactIds(left: string, right: string): number {
  return compareStrings(left, right);
}

/** The canonical order of the events: by `(sessionIndex, sequence, eventId)`. */
export function compareEvents(
  left: { sessionIndex: number; sequence: number; eventId: string },
  right: { sessionIndex: number; sequence: number; eventId: string },
): number {
  return (
    compareNumbers(left.sessionIndex, right.sessionIndex) ||
    compareNumbers(left.sequence, right.sequence) ||
    compareStrings(left.eventId, right.eventId)
  );
}

/** The canonical order of the orders: by `orderId`. */
export function compareOrders(left: ElgE1Order, right: ElgE1Order): number {
  return compareStrings(left.orderId, right.orderId);
}

/** The canonical order of the attempts: by `(sessionIndex, orderId, attemptNo, attemptId)`. */
export function compareAttempts(left: ElgE1Attempt, right: ElgE1Attempt): number {
  return (
    compareNumbers(left.sessionIndex, right.sessionIndex) ||
    compareStrings(left.orderId, right.orderId) ||
    compareNumbers(left.attemptNo, right.attemptNo) ||
    compareStrings(left.attemptId, right.attemptId)
  );
}

/** The canonical order of the fills: by `(sessionIndex, sequence, fillId)`. */
export function compareFills(left: ElgE1Fill, right: ElgE1Fill): number {
  return (
    compareNumbers(left.sessionIndex, right.sessionIndex) ||
    compareNumbers(left.sequence, right.sequence) ||
    compareStrings(left.fillId, right.fillId)
  );
}

/**
 * The canonical order of the lots: by `(symbol, sleeve, acquiredSessionIndex, chainId|null,
 * lotId)`.
 */
export function compareLots(left: ElgE1Lot, right: ElgE1Lot): number {
  return (
    compareStrings(left.symbol, right.symbol) ||
    compareStrings(left.sleeve, right.sleeve) ||
    compareNumbers(left.acquiredSessionIndex, right.acquiredSessionIndex) ||
    compareStrings(left.chainId ?? '', right.chainId ?? '') ||
    compareStrings(left.lotId, right.lotId)
  );
}

/** The canonical order of the reservations: by `reservationId`. */
export function compareReservations(left: ElgE1Reservation, right: ElgE1Reservation): number {
  return compareStrings(left.reservationId, right.reservationId);
}

/** The canonical order of the chains: by `chainId`. */
export function compareChains(left: ElgE1Chain, right: ElgE1Chain): number {
  return compareStrings(left.chainId, right.chainId);
}

/** The canonical order of the receivables: by `receivableId`. */
export function compareReceivables(left: ElgE1Receivable, right: ElgE1Receivable): number {
  return compareStrings(left.receivableId, right.receivableId);
}

/**
 * The buy competition order.
 *
 * The competition sorts by `(decisionPriorityRank, decisionIndex, symbol, sleeve,
 * gridLevel, chainId, orderId)` ascending. No iteration or object insertion order may
 * affect the result.
 */
export function compareBuyCompetition(
  left: {
    priorityRank: number;
    decisionSessionIndex: number;
    symbol: string;
    sleeve: string;
    gridLevel: number;
    chainId: string | null;
    orderId: string;
  },
  right: {
    priorityRank: number;
    decisionSessionIndex: number;
    symbol: string;
    sleeve: string;
    gridLevel: number;
    chainId: string | null;
    orderId: string;
  },
): number {
  return (
    compareNumbers(left.priorityRank, right.priorityRank) ||
    compareNumbers(left.decisionSessionIndex, right.decisionSessionIndex) ||
    compareStrings(left.symbol, right.symbol) ||
    compareStrings(left.sleeve, right.sleeve) ||
    compareNumbers(left.gridLevel, right.gridLevel) ||
    compareStrings(left.chainId ?? '', right.chainId ?? '') ||
    compareStrings(left.orderId, right.orderId)
  );
}
