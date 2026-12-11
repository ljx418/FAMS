/**
 * DLV3-304 — the fill model.
 *
 * A fill happens at the OPEN of a LATER trading day than the decision:
 * the decision is taken at the close of the decision date and the earliest
 * possible execution is the next trading day's open. A same-bar fill is a hard
 * error.
 *
 * A session that is not tradable NEVER produces a fill:
 *   * not a trading day, a closed session or a suspension;
 *   * a limit-up lock blocks a BUY;
 *   * a limit-down lock blocks a SELL;
 *   * an UNKNOWN trade state blocks BOTH sides.
 *
 * An order that cannot be filled waits at most five trading days and then
 * reaches the explicit terminal state `expired`. A fill is never invented.
 */

import {
  LedgerError, type FillState, type RawBar, type Side, type TradingSession,
} from './contracts.js';

export interface TradabilityVerdict {
  tradable: boolean;
  /** the closed set of refusal reasons */
  reason:
    | 'allowed'
    | 'not_a_trading_day'
    | 'session_closed'
    | 'suspended'
    | 'limit_up_blocks_buy'
    | 'limit_down_blocks_sell'
    | 'unknown_trade_state';
}

export const TRADABILITY_REASONS = Object.freeze([
  'allowed',
  'not_a_trading_day',
  'session_closed',
  'suspended',
  'limit_up_blocks_buy',
  'limit_down_blocks_sell',
  'unknown_trade_state',
] as const);

/**
 * The tradability predicate.
 *
 * The same semantics as the v2 engine's private `canTradeOnEntry`, with the
 * UNKNOWN trade state added: an unknown state may never be treated as
 * tradable.
 */
export function canTradeOn(side: Side, session: TradingSession | undefined): TradabilityVerdict {
  if (!session) return { tradable: false, reason: 'not_a_trading_day' };
  if (!session.isTradingDay) return { tradable: false, reason: 'not_a_trading_day' };
  if (session.tradeState === 'unknown') return { tradable: false, reason: 'unknown_trade_state' };
  if (session.tradeState === 'suspended') return { tradable: false, reason: 'suspended' };
  if (session.tradeState === 'limit_up_locked' && side === 'buy') return { tradable: false, reason: 'limit_up_blocks_buy' };
  if (session.tradeState === 'limit_down_locked' && side === 'sell') return { tradable: false, reason: 'limit_down_blocks_sell' };
  return { tradable: true, reason: 'allowed' };
}

export interface PendingOrder {
  orderId: string;
  symbol: string;
  side: Side;
  quantity: number;
  decisionDate: string;
  /** the trading days the order has already waited */
  waitedTradingDays: number;
}

export interface FillAttempt {
  orderId: string;
  executionDate: string;
  state: FillState;
  reason: TradabilityVerdict['reason'] | 'filled' | 'expired_after_max_delay';
  bar?: RawBar;
  price?: number;
}

/** The frozen maximum number of trading days an order may wait. */
export const MAX_UNFILLED_DELAY_BARS = 5;

/**
 * Try to fill a pending order on a session.
 *
 * The order may NOT be filled on its own decision date, and it may not wait
 * longer than the frozen maximum.
 */
export function tryFill(
  order: PendingOrder,
  session: TradingSession | undefined,
  bar: RawBar | undefined,
  maxDelayBars: number = MAX_UNFILLED_DELAY_BARS,
): FillAttempt {
  if (session && session.date === order.decisionDate) {
    throw new LedgerError('DLV3_LEDGER_SAME_BAR_EXECUTION', `the order ${order.orderId} would be filled on its own decision date`, { orderId: order.orderId, date: session.date });
  }
  if (order.waitedTradingDays >= maxDelayBars) {
    return { orderId: order.orderId, executionDate: session?.date ?? '', state: 'not_filled', reason: 'expired_after_max_delay' };
  }
  const verdict = canTradeOn(order.side, session);
  if (!verdict.tradable) {
    return { orderId: order.orderId, executionDate: session?.date ?? '', state: 'not_filled', reason: verdict.reason };
  }
  if (!bar || !Number.isFinite(bar.open) || bar.open <= 0) {
    throw new LedgerError('DLV3_LEDGER_NOT_TRADABLE', `the order ${order.orderId} has no usable open price`, { orderId: order.orderId });
  }
  return { orderId: order.orderId, executionDate: bar.date, state: 'filled', reason: 'filled', bar, price: bar.open };
}

/** The next tradable session after a decision date, or undefined. */
export function nextTradableSession(
  decisionDate: string,
  sessions: readonly TradingSession[],
): TradingSession | undefined {
  const candidates = sessions.filter((s) => s.date > decisionDate && s.isTradingDay && s.tradeState !== 'unknown' && s.tradeState !== 'suspended');
  return candidates[0];
}

/** The number of trading days between two dates, in the given session list. */
export function tradingDaysBetween(from: string, to: string, sessions: readonly TradingSession[]): number {
  return sessions.filter((s) => s.date > from && s.date <= to && s.isTradingDay).length;
}
