/**
 * DLV3 C1-T operational shadow — the MODELED execution.
 *
 * The execution is NOT re-implemented here. Every rule is the FROZEN Gate 5/6 primitive:
 *
 *   - the order constraints (the lot rule, the cash constraint, T+1, the oversell, the
 *     full liquidation with the odd remainder) come from `ledger/orders.ts`, which uses the
 *     PRODUCTION lot primitive of `services/backtest/ashareOrderQuantity.ts`;
 *   - the fill model (the same-bar refusal, the halt, the limit up and down, the unknown
 *     trade state, the five-day retry window) comes from `ledger/fills.ts`;
 *   - the cost model (the commission with its floor, the seller stamp duty, the slippage)
 *     comes from `ledger/costs.ts`;
 *   - the execution date rule comes from `ledger/scheduler.ts`.
 *
 * The shadow NEVER creates an external order. The orders below live in the shadow store and
 * nowhere else.
 *
 * THE ORDER OF THE SESSION IS FIXED:
 *
 *   1. the SELLS go first: they release the cash and the odd remainder;
 *   2. the BUYS follow, and each one is constrained by the cash that is actually
 *      available after the sells;
 *   3. a buy is a whole number of 100-share lots; a sell may liquidate the WHOLE position,
 *      odd remainder included, but a partial odd-lot sell is refused;
 *   4. an order that cannot be filled waits at most five trading days and expires on the
 *      sixth.
 */

import { C1TShadowError } from './contracts.js';
import { tradeCost, type TradeCost } from '../../ledger/costs.js';
import { tryFill, type FillAttempt } from '../../ledger/fills.js';
import { validateOrder, type OrderContext, type SellablePosition } from '../../ledger/orders.js';
import type { JournalEvent, RawBar, TradingSession } from '../../ledger/contracts.js';
import { eventIdOf } from '../../ledger/journal.js';

/** The order states of the modeled state machine. */
export type ModeledOrderState = 'intent' | 'submitted' | 'filled' | 'not_filled' | 'expired' | 'cancelled';

/** One modeled order that is still waiting. */
export interface PendingModeledOrder {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: number;
  readonly decisionDate: string;
  /** the trading days the order has already waited */
  readonly waitedTradingDays: number;
}

/** The outcome of one modeled order. */
export interface ModeledOrderOutcome {
  readonly orderId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: number;
  readonly state: ModeledOrderState;
  readonly reason: string;
  readonly decisionDate: string;
  readonly executionDate: string;
  /** trading sessions already consumed by this order after this outcome */
  readonly waitedTradingDays: number;
  readonly attempts: readonly FillAttempt[];
  /** the accepted cost breakdown of the fill; zero when there is no fill */
  readonly cost: TradeCost | null;
  /** the events the journal must record for this order */
  readonly events: readonly JournalEvent[];
}

/** The input of one modeled execution. */
export interface ModeledExecutionInput {
  readonly revisionId: string;
  readonly tradingDate: string;
  /** the date the NEW orders are decided at: the close of the PREVIOUS session */
  readonly decisionDate: string;
  readonly session: TradingSession;
  /** the raw open of every traded symbol, in fen per share */
  readonly opensFen: Record<string, number>;
  /** the raw close of every symbol, in fen per share */
  readonly closesFen: Record<string, number>;
  /** the cash available before the session, in fen */
  readonly cashFen: number;
  /** the held positions, with the T+1 sellable quantity */
  readonly positions: Map<string, SellablePosition>;
  /** the target weight of every symbol of the plan */
  readonly targets: ReadonlyMap<string, number>;
  /** the orders that were still waiting when the session opened */
  readonly pending: readonly PendingModeledOrder[];
  /** the sequence the journal continues */
  readonly firstSequence: number;
}

/** The outcome of one modeled execution. */
export interface ModeledExecutionResult {
  readonly orders: readonly ModeledOrderOutcome[];
  /** the orders that are still waiting after the session */
  readonly pending: readonly PendingModeledOrder[];
  /** the cash after the session, in fen */
  readonly cashFen: number;
  /** the events of the session, in the canonical order */
  readonly events: readonly JournalEvent[];
}

/** The open price of a symbol, in fen. */
function openPriceOf(input: ModeledExecutionInput, symbol: string): number {
  const open = input.opensFen[symbol];
  if (!Number.isFinite(open) || open <= 0) {
    throw new C1TShadowError('C1T_SHADOW_FACTS_INCOMPLETE', `the session ${input.tradingDate} has no usable open for ${symbol}`, {
      tradingDate: input.tradingDate, symbol,
    });
  }
  return open;
}

/**
 * The desired quantity of a symbol, in shares.
 *
 * The target weight is applied to the equity at the open of the session.
 */
function desiredQuantity(equityFen: number, weight: number, priceFen: number): number {
  return Math.floor((equityFen * weight) / priceFen);
}

/**
 * Run the modeled execution of one session.
 *
 * The SELL orders are produced and executed first, then the BUY orders. Each order goes
 * through the accepted order validation and the accepted fill model.
 */
export function runModeledExecution(input: ModeledExecutionInput): ModeledExecutionResult {
  const events: JournalEvent[] = [];
  let sequence = input.firstSequence;
  const push = (type: JournalEvent['type'], date: string, symbol: string | undefined, payload: Record<string, unknown>): void => {
    sequence += 1;
    events.push({ eventId: eventIdOf(type, date, symbol, payload), seq: sequence, date, type, symbol, payload });
  };

  const equityAtOpen = (): number => {
    let equity = input.cashFen;
    for (const [symbol, position] of input.positions) {
      equity += Math.round(position.quantity * openPriceOf(input, symbol));
    }
    return equity;
  };

  const outcomes: ModeledOrderOutcome[] = [];
  const pendingAfter: PendingModeledOrder[] = [];
  let cashFen = input.cashFen;
  const livePositions = new Map<string, SellablePosition>([...input.positions].map(([symbol, position]) => [symbol, { ...position }]));
  const alreadyWaiting = new Set(input.pending.map((order) => `${order.symbol}:${order.side}`));

  // Build the new intent set from the opening state. Execution below still revalidates each
  // order against the live cash/position state after earlier fills.
  const sellPlan: Array<{ symbol: string; quantity: number }> = [];
  const buyPlan: Array<{ symbol: string; quantity: number }> = [];
  const equity = equityAtOpen();
  for (const [symbol, position] of [...input.positions.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const price = openPriceOf(input, symbol);
    const weight = input.targets.get(symbol) ?? 0;
    const desired = desiredQuantity(equity, weight, price);
    if (desired >= position.quantity) continue;
    const requested = position.quantity - desired;
    sellPlan.push({ symbol, quantity: requested });
  }
  for (const symbol of [...input.targets.keys()].sort()) {
    const price = openPriceOf(input, symbol);
    const held = input.positions.get(symbol)?.quantity ?? 0;
    const desired = desiredQuantity(equity, input.targets.get(symbol) ?? 0, price);
    if (desired <= held) continue;
    buyPlan.push({ symbol, quantity: desired - held });
  }

  const validate = (orderId: string, symbol: string, side: 'buy' | 'sell', requested: number, decisionDate: string) => {
    const price = openPriceOf(input, symbol);
    const request = { orderId, symbol, side, requestedQuantity: requested, decisionDate, intent: side === 'buy' ? 'review_buy' : 'review_sell' } as never;
    const preliminary = validateOrder(request, {
      cashCny: cashFen / 100,
      positions: livePositions,
      referencePriceCny: price / 100,
      commissionCny: 0,
      stampDutyCny: 0,
    });
    const estimated = tradeCost(side, preliminary.quantity, price / 100, 0);
    return validateOrder(request, {
      cashCny: cashFen / 100,
      positions: livePositions,
      referencePriceCny: price / 100,
      commissionCny: estimated.commissionCny,
      stampDutyCny: estimated.stampDutyCny,
    } satisfies OrderContext);
  };

  const attemptOrder = (
    orderId: string,
    symbol: string,
    side: 'buy' | 'sell',
    requested: number,
    decisionDate: string,
    waitedTradingDays: number,
    newlySubmitted: boolean,
  ): ModeledOrderOutcome | null => {
    const price = openPriceOf(input, symbol);
    let validation;
    try {
      validation = validate(orderId, symbol, side, requested, decisionDate);
    } catch (error) {
      if (!newlySubmitted) {
        push('order_terminal', input.tradingDate, symbol, { orderId, state: 'cancelled', reason: 'order_constraint_refused' });
      }
      outcomes.push({
        orderId, symbol, side, quantity: 0, state: 'cancelled',
        reason: `order_constraint_refused:${String((error as { code?: string }).code ?? 'unknown')}`,
        decisionDate, executionDate: input.tradingDate, waitedTradingDays, attempts: [], cost: null, events: [],
      });
      return null;
    }
    if (newlySubmitted) {
      push('order_submitted', decisionDate, symbol, {
        orderId, symbol, side, quantity: validation.quantity, bucket: 'core',
        decisionDate, intent: side === 'buy' ? 'review_buy' : 'review_sell',
      });
    }
    const attempt = tryFill(
      { orderId, symbol, side, quantity: validation.quantity, decisionDate, waitedTradingDays },
      input.session,
      {
        date: input.tradingDate, open: price / 100, high: price / 100, low: price / 100,
        close: (input.closesFen[symbol] ?? price) / 100, amount: 0,
      } as RawBar,
    );
    if (attempt.state === 'filled') {
      const cost = tradeCost(side, validation.quantity, price / 100, 0);
      push('fill_executed', input.tradingDate, symbol, {
        orderId, symbol, side, bucket: 'core', quantity: validation.quantity,
        referencePriceFen: price, slippageBps: 0,
        grossFen: cost.grossFen, commissionFen: cost.commissionFen, stampDutyFen: cost.stampDutyFen, slippageFen: 0,
      });
      cashFen += side === 'buy'
        ? -(cost.grossFen + cost.commissionFen + cost.stampDutyFen)
        : cost.grossFen - cost.commissionFen - cost.stampDutyFen;
      const current = livePositions.get(symbol) ?? { symbol, quantity: 0, sellableQuantity: 0 };
      if (side === 'buy') {
        livePositions.set(symbol, { ...current, quantity: current.quantity + validation.quantity });
      } else {
        const quantity = current.quantity - validation.quantity;
        livePositions.set(symbol, {
          symbol,
          quantity,
          sellableQuantity: Math.max(0, current.sellableQuantity - validation.quantity),
        });
      }
      const outcome: ModeledOrderOutcome = {
        orderId, symbol, side, quantity: validation.quantity, state: 'filled', reason: attempt.reason,
        decisionDate, executionDate: input.tradingDate, waitedTradingDays, attempts: [attempt], cost, events: [],
      };
      outcomes.push(outcome);
      return outcome;
    }
    if (attempt.reason === 'expired_after_max_delay') {
      push('order_terminal', input.tradingDate, symbol, { orderId, state: 'expired' });
      const outcome: ModeledOrderOutcome = {
        orderId, symbol, side, quantity: validation.quantity, state: 'expired', reason: attempt.reason,
        decisionDate, executionDate: input.tradingDate, waitedTradingDays, attempts: [attempt], cost: null, events: [],
      };
      outcomes.push(outcome);
      return outcome;
    }
    const outcome: ModeledOrderOutcome = {
      orderId, symbol, side, quantity: validation.quantity, state: 'not_filled', reason: attempt.reason,
      decisionDate, executionDate: input.tradingDate, waitedTradingDays: waitedTradingDays + 1, attempts: [attempt], cost: null, events: [],
    };
    outcomes.push(outcome);
    pendingAfter.push({
      orderId, symbol, side, quantity: validation.quantity, decisionDate, waitedTradingDays: waitedTradingDays + 1,
    });
    return outcome;
  };

  // All sells, including waiting sells, run before any buy. Every retry passes through the
  // same accepted cash/T+1/oversell constraints as a newly submitted order.
  for (const order of input.pending.filter((candidate) => candidate.side === 'sell')) {
    attemptOrder(order.orderId, order.symbol, order.side, order.quantity, order.decisionDate, order.waitedTradingDays, false);
  }
  for (const plan of sellPlan) {
    if (alreadyWaiting.has(`${plan.symbol}:sell`)) continue;
    attemptOrder(`modeled-${input.revisionId}-${input.tradingDate}-${plan.symbol}-sell`, plan.symbol, 'sell', plan.quantity, input.decisionDate, 0, true);
  }
  for (const order of input.pending.filter((candidate) => candidate.side === 'buy')) {
    attemptOrder(order.orderId, order.symbol, order.side, order.quantity, order.decisionDate, order.waitedTradingDays, false);
  }
  for (const plan of buyPlan) {
    if (alreadyWaiting.has(`${plan.symbol}:buy`)) continue;
    attemptOrder(`modeled-${input.revisionId}-${input.tradingDate}-${plan.symbol}-buy`, plan.symbol, 'buy', plan.quantity, input.decisionDate, 0, true);
  }

  return { orders: outcomes, pending: pendingAfter, cashFen, events };
}
