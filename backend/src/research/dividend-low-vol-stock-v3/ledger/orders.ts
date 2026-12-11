/**
 * DLV3-303 — the order constraints.
 *
 * Every constraint is verified BEFORE the order is enqueued and again before
 * the fill is produced:
 *
 *   * T+1 — a security bought today cannot be sold today;
 *   * a buy is a whole number of 100-share lots (the exchange rule, reused);
 *   * a sell may liquidate the WHOLE position (including an odd remainder) but
 *     a partial odd-lot sell is rejected;
 *   * the cash of a buy, with its fees, must be available;
 *   * the quantity of a sell may never exceed the sellable quantity, and
 *     short selling is forbidden.
 *
 * The lot rule is the EXISTING production primitive
 * (`services/backtest/ashareOrderQuantity.ts`), not a fourth copy.
 */

import { normalizeAshareOrderQuantity } from '../../../services/backtest/ashareOrderQuantity.js';
import {
  DAILY_TOLERANCE_CNY, LedgerError, roundCny,
  type OrderRequest, type Side,
} from './contracts.js';

export interface SellablePosition {
  symbol: string;
  /** the total quantity held */
  quantity: number;
  /** the quantity that may be sold today (T+1: the quantity bought today is not sellable) */
  sellableQuantity: number;
}

export interface OrderValidation {
  orderId: string;
  symbol: string;
  side: Side;
  /** the quantity after the exchange lot rule */
  quantity: number;
  /** the cash the order consumes (a buy) or produces (a sell) */
  estimatedCashCny: number;
}

export interface OrderContext {
  /** the cash available to the portfolio */
  cashCny: number;
  /** the positions of the portfolio, by symbol */
  positions: Map<string, SellablePosition>;
  /** the price the order would execute at, for the cash estimate */
  referencePriceCny: number;
  /** the commission of the estimated gross */
  commissionCny: number;
  /** the stamp duty of the estimated gross (sell only) */
  stampDutyCny: number;
}

/**
 * Validate an order against the portfolio.
 *
 * The result is the QUANTITY the order may carry; a violation throws with the
 * production guard code.
 */
export function validateOrder(order: OrderRequest, ctx: OrderContext): OrderValidation {
  const position = ctx.positions.get(order.symbol);
  if (order.side === 'buy') {
    if (!Number.isFinite(order.requestedQuantity) || order.requestedQuantity <= 0) {
      throw new LedgerError('DLV3_LEDGER_LOT_SIZE', `the buy of ${order.symbol} has no quantity`, { orderId: order.orderId });
    }
    const quantity = normalizeAshareOrderQuantity(order.symbol, 'buy', order.requestedQuantity, 0);
    if (quantity <= 0) {
      throw new LedgerError('DLV3_LEDGER_LOT_SIZE', `the buy of ${order.symbol} is not a whole number of lots: ${order.requestedQuantity}`, { orderId: order.orderId, requested: order.requestedQuantity });
    }
    const gross = roundCny(quantity * ctx.referencePriceCny);
    const cost = roundCny(gross + ctx.commissionCny + ctx.stampDutyCny);
    if (cost > ctx.cashCny + DAILY_TOLERANCE_CNY) {
      throw new LedgerError('DLV3_LEDGER_INSUFFICIENT_CASH', `the buy of ${order.symbol} needs ${cost} and only ${ctx.cashCny} is available`, { orderId: order.orderId, cost, cash: ctx.cashCny });
    }
    return { orderId: order.orderId, symbol: order.symbol, side: 'buy', quantity, estimatedCashCny: cost };
  }

  // ---- sell
  const held = position?.quantity ?? 0;
  const sellable = position?.sellableQuantity ?? 0;
  if (held <= 0) {
    throw new LedgerError('DLV3_LEDGER_OVERSELL', `the sell of ${order.symbol} has no position`, { orderId: order.orderId });
  }
  if (order.requestedQuantity > held + DAILY_TOLERANCE_CNY) {
    throw new LedgerError('DLV3_LEDGER_OVERSELL', `the sell of ${order.symbol} is ${order.requestedQuantity} but only ${held} is held`, { orderId: order.orderId, requested: order.requestedQuantity, held });
  }
  if (order.requestedQuantity > sellable + DAILY_TOLERANCE_CNY) {
    const tPlusOne = held > sellable;
    throw new LedgerError(
      tPlusOne ? 'DLV3_LEDGER_SELL_BEFORE_SELLABLE' : 'DLV3_LEDGER_OVERSELL',
      `the sell of ${order.symbol} is ${order.requestedQuantity} but only ${sellable} is sellable today`,
      { orderId: order.orderId, requested: order.requestedQuantity, sellable, held, tPlusOne },
    );
  }
  // the exchange rule: a full liquidation may carry the odd remainder, a
  // partial sell may not.
  const quantity = normalizeAshareOrderQuantity(order.symbol, 'sell', order.requestedQuantity, held);
  if (quantity <= 0) {
    throw new LedgerError('DLV3_LEDGER_LOT_SIZE', `the partial sell of ${order.symbol} is not a sellable lot: ${order.requestedQuantity}`, { orderId: order.orderId, requested: order.requestedQuantity, held });
  }
  const gross = roundCny(quantity * ctx.referencePriceCny);
  const proceeds = roundCny(gross - ctx.commissionCny - ctx.stampDutyCny);
  return { orderId: order.orderId, symbol: order.symbol, side: 'sell', quantity, estimatedCashCny: proceeds };
}

/**
 * The sellable quantity of a position on a date.
 *
 * A quantity bought on the SAME day is not sellable (T+1); everything bought
 * before is.
 */
export function sellableQuantityOf(
  symbol: string,
  quantity: number,
  boughtOn: Map<string, string>,
  date: string,
): SellablePosition {
  const boughtToday = boughtOn.get(symbol);
  const locked = boughtToday === date ? quantity : 0;
  return { symbol, quantity, sellableQuantity: Math.max(0, quantity - locked) };
}
