/**
 * ELG-E1 — the order lifecycle: attempts, fills, reservations and chains.
 *
 * The three states of the contract are DISTINCT:
 *
 *   - the ORDER STATE is `INTENT | RESERVED | SUBMITTED | PARTIALLY_FILLED | FILLED |
 *     CANCELLED | EXPIRED`;
 *   - the ATTEMPT OUTCOME is `FILLED | PARTIAL | NO_FILL | BLOCKED`;
 *   - the CELL EVIDENCE STATUS is `COMPLETE | BLOCKED_REQUIRED_FACT`.
 *
 * `BLOCKED` is NEVER an order state.
 *
 * An ordinary rebalance, parent, child and conditional-rebuy order has EXACTLY ONE
 * eligible canonical-session attempt. A portfolio or risk liquidation is a PERSISTENT
 * OBLIGATION: it reissues one-attempt marketable raw-open sells until the position is
 * flat.
 */

import { allInCostFen, deterministicId, roundHalfUp } from './canonical.js';
import { sellableQty } from './ledger.js';
import {
  ElgE1Attempt,
  ElgE1AttemptOutcome,
  ElgE1Fact,
  ElgE1Fill,
  ElgE1Lot,
  ElgE1Order,
  ElgE1OrderState,
  ElgE1OrderType,
  ElgE1Side,
} from './types.js';

/** The execution facts of one eligible attempt. */
export interface ElgE1ExecutionFacts {
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: ElgE1Side;
  readonly orderType: ElgE1OrderType;
  readonly limitPriceFen: number | null;
  readonly remainingQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly grade: 'A' | 'B' | 'C' | 'U';
}

/** The result of one attempt evaluation. */
export interface ElgE1AttemptEvaluation {
  readonly outcome: ElgE1AttemptOutcome;
  readonly reason: string | null;
  readonly filledQty: number;
  readonly rawOpenFen: number | null;
}

/**
 * Evaluate one eligible attempt.
 *
 * The RAW OPEN is the only fill reference. The high, the low and the close NEVER infer an
 * open fill, and a better open price is used when the order is a limit order.
 */
export function evaluateAttempt(facts: ElgE1ExecutionFacts): ElgE1AttemptEvaluation {
  const blocked = (reason: string): ElgE1AttemptEvaluation => ({
    outcome: 'BLOCKED',
    reason,
    filledQty: 0,
    rawOpenFen: facts.rawOpenFen,
  });

  if (facts.grade === 'U') return blocked('UNKNOWN_FACT');
  if (facts.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (facts.isSuspended === true) return blocked('SUSPENDED');
  if (facts.rawOpenFen === null) return blocked('NO_MARKET');
  if (facts.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (facts.maxFillQty === 0) return blocked('NO_LIQUIDITY');

  if (facts.side === 'buy') {
    if (facts.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (facts.rawOpenFen >= facts.upperLimitFen) return blocked('LIMIT_UP');
    if (facts.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (facts.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (facts.rawOpenFen > facts.limitPriceFen) return { outcome: 'NO_FILL', reason: 'ABOVE_LIMIT', filledQty: 0, rawOpenFen: facts.rawOpenFen };
    }
  } else {
    if (facts.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (facts.rawOpenFen <= facts.lowerLimitFen) return blocked('LIMIT_DOWN');
    if (facts.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (facts.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (facts.rawOpenFen < facts.limitPriceFen) return { outcome: 'NO_FILL', reason: 'BELOW_LIMIT', filledQty: 0, rawOpenFen: facts.rawOpenFen };
    }
  }

  const wanted = Math.min(facts.remainingQty, facts.maxFillQty);
  if (wanted <= 0) {
    return { outcome: 'NO_FILL', reason: 'NOTHING_REMAINING', filledQty: 0, rawOpenFen: facts.rawOpenFen };
  }
  const outcome: ElgE1AttemptOutcome = wanted < facts.remainingQty ? 'PARTIAL' : 'FILLED';
  return { outcome, reason: null, filledQty: wanted, rawOpenFen: facts.rawOpenFen };
}

/** The all-in cost of a fill, in fen. */
export function fillCostFen(rawNotionalFen: number, costBps: number): number {
  return allInCostFen(rawNotionalFen, costBps);
}

/**
 * The cash delta of a fill.
 *
 * A buy costs `rawOpenFen * qty + costFen`; a sell yields `rawOpenFen * qty - costFen`.
 * The cost is charged ONCE, on the accepted all-in research slice.
 */
export function fillCashDeltaFen(side: ElgE1Side, rawNotionalFen: number, costFen: number): number {
  return side === 'buy' ? -(rawNotionalFen + costFen) : rawNotionalFen - costFen;
}

/** The fill record of one attempt. */
export interface ElgE1FillInput {
  readonly order: ElgE1Order;
  readonly qty: number;
  readonly rawOpenFen: number;
  readonly costBps: number;
  readonly chainId: string | null;
  readonly boundLotIds: string[];
  /** the allocated parent basis the sell consumed, in fen; zero for a buy */
  readonly allocatedBasisFen: number;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sequence: number;
  readonly fixtureId: string;
  readonly armId: string;
  readonly cellId: string;
}

/**
 * Build the fill record of one attempt.
 *
 * R1 (review 41 F3): a sell carries the EXACT allocated parent basis it consumed and the
 * realized P&L it produced. The realized P&L is the cash the fill yields MINUS the
 * allocated basis, so it is never the raw notional minus the cost.
 */
export function buildFill(input: ElgE1FillInput): ElgE1Fill {
  const rawNotionalFen = input.rawOpenFen * input.qty;
  const costFen = fillCostFen(rawNotionalFen, input.costBps);
  const cashDeltaFen = fillCashDeltaFen(input.order.side, rawNotionalFen, costFen);
  const realizedPnlFen =
    input.order.side === 'sell' ? cashDeltaFen - input.allocatedBasisFen : 0;
  return {
    fillId: deterministicId(['fill', input.fixtureId, input.cellId, input.order.orderId, input.sequence]),
    orderId: input.order.orderId,
    chainId: input.chainId,
    symbol: input.order.symbol,
    sleeve: input.order.sleeve,
    side: input.order.side,
    qty: input.qty,
    rawOpenFen: input.rawOpenFen,
    rawNotionalFen,
    costBps: input.costBps,
    costFen,
    cashDeltaFen,
    boundLotIds: [...input.boundLotIds],
    allocatedBasisFen: input.allocatedBasisFen,
    realizedPnlFen,
    sessionIndex: input.sessionIndex,
    sequence: input.sequence,
  };
}

/** The order state after a fill. */
export function orderStateAfterFill(order: ElgE1Order, filledQty: number): ElgE1OrderState {
  const remaining = order.remainingQty - filledQty;
  if (remaining <= 0) return 'FILLED';
  return 'PARTIALLY_FILLED';
}

/** Is the order in a terminal state? */
export function isTerminalOrderState(state: ElgE1OrderState): boolean {
  return state === 'FILLED' || state === 'CANCELLED' || state === 'EXPIRED';
}

/** Can the order still receive an attempt? */
export function canAttempt(order: ElgE1Order): boolean {
  if (isTerminalOrderState(order.state)) return false;
  return order.attemptNo === 0;
}

/** The attempt record of one attempt. */
export interface ElgE1AttemptInput {
  readonly order: ElgE1Order;
  readonly attemptNo: number;
  readonly evaluation: ElgE1AttemptEvaluation;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly sequence: number;
  readonly fixtureId: string;
  readonly cellId: string;
  readonly maxFillQty: number | null;
}

/** Build the attempt record of one attempt. */
export function buildAttempt(input: ElgE1AttemptInput): ElgE1Attempt {
  return {
    attemptId: deterministicId([
      'attempt',
      input.fixtureId,
      input.cellId,
      input.order.orderId,
      input.attemptNo,
      input.sessionIndex,
    ]),
    orderId: input.order.orderId,
    attemptNo: input.attemptNo,
    sessionIndex: input.sessionIndex,
    sessionDate: input.sessionDate,
    side: input.order.side,
    requestedQty: input.order.requestedQty,
    remainingQty: input.order.remainingQty,
    maxFillQty: input.maxFillQty,
    filledQty: input.evaluation.filledQty,
    rawOpenFen: input.evaluation.rawOpenFen,
    outcome: input.evaluation.outcome,
    reason: input.evaluation.reason,
    sequence: input.sequence,
  };
}

/** The reservation amount of a buy order, in fen. */
export function reservationAmountFen(input: {
  readonly side: ElgE1Side;
  readonly orderType: ElgE1OrderType;
  readonly limitPriceFen: number | null;
  readonly upperLimitFen: number | null;
  readonly qty: number;
  readonly costBps: number;
}): number | null {
  if (input.side === 'sell') return null;
  if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
    if (input.limitPriceFen === null) return null;
    return input.limitPriceFen * input.qty + allInCostFen(input.limitPriceFen * input.qty, input.costBps);
  }
  // A marketable raw-open buy reserves against the upper limit: an unknown or non-positive
  // upper limit blocks the order.
  if (input.upperLimitFen === null || input.upperLimitFen <= 0) return null;
  return (
    input.upperLimitFen * input.qty + allInCostFen(input.upperLimitFen * input.qty, input.costBps)
  );
}

/** The reserve that must remain after a partial fill, in fen. */
export function remainingReserveFen(input: {
  readonly orderType: ElgE1OrderType;
  readonly limitPriceFen: number | null;
  readonly upperLimitFen: number | null;
  readonly remainingQty: number;
  readonly costBps: number;
}): number {
  const priceFen =
    input.orderType === 'LIMIT_RAW_OPEN_BUY'
      ? input.limitPriceFen
      : input.upperLimitFen;
  if (priceFen === null) return 0;
  const notional = priceFen * input.remainingQty;
  return notional + allInCostFen(notional, input.costBps);
}

/**
 * The lots that a fill consumes, in the canonical FIFO order, and the ALLOCATION.
 *
 * A grid child consumes ONLY its bound parent or rebuy lots; a risk sale uses the sleeve
 * FIFO. The bound lots are the lot ids the chain carries.
 *
 * R1 (review 41 F3): the allocation is RETURNED. The consumed raw basis and the consumed
 * allocated buy cost are computed with an exact half-up rational, so the sum of every
 * allocation of a lot plus its remaining basis is EXACTLY its original basis: the
 * remainder fen is deterministic and never disappears.
 */
export interface ElgE1LotAllocation {
  readonly lots: ElgE1Lot[];
  readonly consumed: string[];
  /** the per-lot allocation of the consumed shares */
  readonly allocations: readonly {
    readonly lotId: string;
    readonly qty: number;
    readonly rawBasisFen: number;
    readonly buyCostFen: number;
  }[];
  /** the consumed raw cost basis, in fen */
  readonly allocatedRawBasisFen: number;
  /** the consumed allocated buy cost, in fen */
  readonly allocatedBuyCostFen: number;
  /** the consumed total parent basis, in fen */
  readonly allocatedBasisFen: number;
}

export function lotsForFill(input: {
  readonly lots: ElgE1Lot[];
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly boundLotIds: string[] | null;
  readonly sessionIndex: number;
}): ElgE1LotAllocation {
  // A BUY consumes NO lot: it CREATES a lot. Only a sell consumes the bound or the sleeve
  // FIFO lots.
  if (input.side === 'buy') {
    return {
      lots: input.lots.map((lot) => ({ ...lot })),
      consumed: [],
      allocations: [],
      allocatedRawBasisFen: 0,
      allocatedBuyCostFen: 0,
      allocatedBasisFen: 0,
    };
  }
  const candidates =
    input.boundLotIds === null
      ? input.lots.filter(
          (lot) =>
            lot.symbol === input.symbol &&
            lot.sleeve === input.sleeve &&
            lot.qty > 0 &&
            lot.settledQty > 0,
        )
      : input.lots.filter(
          (lot) =>
            input.boundLotIds!.includes(lot.lotId) &&
            lot.symbol === input.symbol &&
            lot.qty > 0 &&
            lot.settledQty > 0,
        );
  const ordered = [...candidates].sort((left, right) => {
    const bySession = left.acquiredSessionIndex - right.acquiredSessionIndex;
    if (bySession !== 0) return bySession;
    const byChain = (left.chainId ?? '').localeCompare(right.chainId ?? '');
    if (byChain !== 0) return byChain;
    return left.lotId.localeCompare(right.lotId);
  });
  let remaining = input.qty;
  const consumed: string[] = [];
  const allocations: {
    lotId: string;
    qty: number;
    rawBasisFen: number;
    buyCostFen: number;
  }[] = [];
  let allocatedRawBasisFen = 0;
  let allocatedBuyCostFen = 0;
  const replacements = new Map<string, ElgE1Lot>();
  for (const lot of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    consumed.push(lot.lotId);
    // The exact half-up proportional share. A FULL consumption allocates the whole
    // remaining basis, so the remainder fen of the lot is never stranded.
    const basisShare = lot.qty === 0 ? 0 : roundHalfUp(lot.rawCostBasisFen * take, lot.qty);
    const costShare = lot.qty === 0 ? 0 : roundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    allocatedRawBasisFen += basisShare;
    allocatedBuyCostFen += costShare;
    allocations.push({
      lotId: lot.lotId,
      qty: take,
      rawBasisFen: basisShare,
      buyCostFen: costShare,
    });
    replacements.set(lot.lotId, {
      ...lot,
      qty: lot.qty - take,
      settledQty: Math.max(0, lot.settledQty - take),
      rawCostBasisFen: lot.rawCostBasisFen - basisShare,
      allocatedBuyCostFen: lot.allocatedBuyCostFen - costShare,
    });
  }
  const next = input.lots.map((lot) => replacements.get(lot.lotId) ?? { ...lot });
  return {
    lots: next,
    consumed,
    allocations,
    allocatedRawBasisFen,
    allocatedBuyCostFen,
    allocatedBasisFen: allocatedRawBasisFen + allocatedBuyCostFen,
  };
}

/**
 * Allocate one signed realized-P&L amount across consumed lots without creating or losing a fen.
 *
 * The allocation uses integer largest remainders. Ties are resolved by lotId, so the result is
 * independent of input order and the signed allocations always sum exactly to `totalFen`.
 */
export function allocateRealizedPnlFen(
  totalFen: number,
  allocations: readonly { readonly lotId: string; readonly rawBasisFen: number; readonly buyCostFen: number }[],
): ReadonlyMap<string, number> {
  if (!Number.isSafeInteger(totalFen)) throw new Error('the realized P&L must be a safe integer');
  const ordered = [...allocations].sort((left, right) => left.lotId.localeCompare(right.lotId));
  if (ordered.length === 0) return new Map();
  const weights = ordered.map((allocation) => allocation.rawBasisFen + allocation.buyCostFen);
  if (weights.some((weight) => !Number.isSafeInteger(weight) || weight < 0)) {
    throw new Error('the realized P&L weights must be non-negative safe integers');
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight === 0) {
    return new Map(ordered.map((allocation, index) => [allocation.lotId, index === 0 ? totalFen : 0]));
  }
  const sign = totalFen < 0 ? -1 : 1;
  const magnitude = BigInt(Math.abs(totalFen));
  const denominator = BigInt(totalWeight);
  const rows = ordered.map((allocation, index) => {
    const numerator = magnitude * BigInt(weights[index]!);
    return {
      lotId: allocation.lotId,
      quotient: Number(numerator / denominator),
      remainder: numerator % denominator,
    };
  });
  let undistributed = Math.abs(totalFen) - rows.reduce((sum, row) => sum + row.quotient, 0);
  const remainderOrder = [...rows].sort((left, right) => {
    if (left.remainder !== right.remainder) return left.remainder > right.remainder ? -1 : 1;
    return left.lotId.localeCompare(right.lotId);
  });
  for (let index = 0; index < remainderOrder.length && undistributed > 0; index += 1) {
    remainderOrder[index]!.quotient += 1;
    undistributed -= 1;
  }
  return new Map(rows.map((row) => [row.lotId, sign * row.quotient]));
}

/** The sellable quantity of a symbol for a sell attempt. */
export function sellableForAttempt(
  lots: ElgE1Lot[],
  symbol: string,
  sleeve: 'core' | 'tactical' | undefined,
  sessionIndex: number,
): number {
  return sellableQty(lots, symbol, sleeve, sessionIndex);
}

/** The fact of one symbol of one session, or undefined. */
export function factOf(
  facts: readonly ElgE1Fact[],
  symbol: string,
): ElgE1Fact | undefined {
  return facts.find((fact) => fact.symbol === symbol);
}
