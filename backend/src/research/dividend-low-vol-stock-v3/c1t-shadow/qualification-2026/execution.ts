/**
 * Qualification-only port of the frozen operational order loop. The historical
 * adapter's sole economic input delta is the per-order session trade state.
 * Preserve exact event, quantity and cash behavior on homogeneous evidence.
 */
import { C1TShadowError } from '../operational/contracts.js';
import type { ModeledExecutionInput, ModeledExecutionResult, ModeledOrderOutcome, PendingModeledOrder } from '../operational/execution.js';
import { tradeCost } from '../../ledger/costs.js';
import { tryFill } from '../../ledger/fills.js';
import { validateOrder, type OrderContext, type SellablePosition } from '../../ledger/orders.js';
import type { JournalEvent, RawBar, TradeState, TradingSession } from '../../ledger/contracts.js';
import { eventIdOf } from '../../ledger/journal.js';

type AdmittedTradeState = Exclude<TradeState, 'unknown'>;
export interface HistoricalExecutionInput extends Omit<ModeledExecutionInput, 'session'> {
  readonly session: Omit<TradingSession, 'tradeState'>;
  readonly stateBySymbol: ReadonlyMap<string, TradeState>;
}

/** The open price of a symbol, in fen. */
function openPriceOf(input: HistoricalExecutionInput, symbol: string): number {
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
export function runHistoricalExecution(input: HistoricalExecutionInput): ModeledExecutionResult {
  const symbols = new Set([...input.positions.keys(), ...input.targets.keys(), ...input.pending.map(o => o.symbol)]);
  if (input.session.date !== input.tradingDate || input.stateBySymbol.size !== symbols.size ||
      [...symbols].some(symbol => !/^\d{6}$/u.test(symbol))) {
    throw new Error('C1T_HISTORY_SECURITY_STATE_EXACT_SET');
  }
  const states = new Map<string, AdmittedTradeState>();
  for (const symbol of symbols) {
    const state = input.stateBySymbol.get(symbol);
    if (state !== 'normal' && state !== 'suspended' && state !== 'limit_up_locked' && state !== 'limit_down_locked') {
      throw new Error(`C1T_HISTORY_SECURITY_STATE_UNPROVED:${symbol}`);
    }
    states.set(symbol, state);
  }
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
      { ...input.session, tradeState: states.get(symbol)! },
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
