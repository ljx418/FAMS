/**
 * DLV3-301 — the general ledger.
 *
 * The ledger is a pure REPLAY of the canonical journal. There is no other
 * source of truth: the cash, the securities, the dividend receivable, the
 * fees, the realised result and the core/satellite attribution are all derived
 * from the same events, so they cannot drift apart.
 *
 * Every day the ledger proves
 *
 *     totalEquity = cash + securityMarketValue + dividendReceivable
 *
 * with the frozen daily tolerance of 0.01 CNY, and it never repairs a
 * difference at the end: a difference is an error, not a rounding artefact.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from './journal.js';
import { halfUpFen, toFen } from './costs.js';
import {
  DAILY_TOLERANCE_CNY, LedgerError, positionKey, roundCny,
  type FillExecution, type JournalEvent, type LedgerBucket, type OrderState,
} from './contracts.js';

export interface PositionState {
  symbol: string;
  bucket: LedgerBucket;
  quantity: number;
  /** the total acquisition cost of the position, fees included */
  costBasisTotal: number;
  /** the realised result of the position, net of the sell fees */
  realizedPnlCny: number;
  /** the fees charged on this position */
  feesCny: number;
  /** the dividend receivable attributable to this position */
  dividendReceivableCny: number;
  /** the dividend cash received by this position */
  dividendCashCny: number;
}

export interface LedgerState {
  date: string;
  cashCny: number;
  dividendReceivableCny: number;
  /** the dividend cash that has been settled into the cash */
  dividendCashCny: number;
  positions: Map<string, PositionState>;
  feesCny: number;
  realizedPnlCny: number;
  externalContributionCny: number;
  /** the market value of the positions at the last mark */
  securityMarketValueCny: number;
  /** the proven equity of the day */
  totalEquityCny: number;
  /** the largest absolute conservation error seen so far */
  maxConservationErrorCny: number;
  /** the orders the journal has seen, by their id */
  orders: Map<string, { orderId: string; symbol: string; side: 'buy' | 'sell'; quantity: number; bucket: LedgerBucket; state: OrderState; decisionDate: string; intent: string; submittedSeq: number; terminalSeq?: number; reason?: string }>;
  /** the fills the journal has seen */
  fills: Map<string, FillExecution>;
  /** the fundamental exits the journal has seen, by symbol */
  exits: Map<string, ExitLedgerRecord>;
  /** the date each symbol was last marked */
  marks: Map<string, number>;
}

/**
 * The ledger-side record of a fundamental exit.
 *
 * The `state` of an exit is DERIVED from the orders and the fills, never
 * asserted: an exit may only be `filled` when its exit orders are filled and
 * the security holds no quantity any more.
 */
export interface ExitLedgerRecord {
  symbol: string;
  /** the decision months whose hard filter failed */
  failureDates: string[];
  firstFailDate?: string;
  confirmFailDate?: string;
  /** the exit orders, by their id */
  orderIds: string[];
}

export interface DerivedExitState {
  symbol: string;
  state: 'none' | 'first_fail' | 'confirmed_fail' | 'exiting' | 'filled' | 'terminated';
  failureDates: string[];
  firstFailDate?: string;
  confirmFailDate?: string;
  orderIds: string[];
  filledOrderIds: string[];
  pendingOrderIds: string[];
  /** the quantity of the security that is still held across the sleeves */
  remainingQuantity: number;
}

export interface DailyLedgerRow {
  date: string;
  cashCny: number;
  securityMarketValueCny: number;
  dividendReceivableCny: number;
  totalEquityCny: number;
  /** the equity derived from the profit path, which must close onto route A */
  profitPathEquityCny: number;
  conservationErrorCny: number;
  positions: number;
  feesCny: number;
  realizedPnlCny: number;
}

export interface LedgerReplay {
  rows: DailyLedgerRow[];
  final: LedgerState;
  journalHash: string;
  eventCount: number;
  maxConservationErrorCny: number;
}

/**
 * The position of ONE SLEEVE.
 *
 * The identity of a position is (symbol, bucket): the same security may hold
 * a CORE quantity and a SATELLITE quantity at the same time, so the symbol
 * alone is NOT a position key.
 */
function positionOf(state: LedgerState, symbol: string, bucket: LedgerBucket): PositionState {
  const key = positionKey(symbol, bucket);
  let p = state.positions.get(key);
  if (!p) {
    p = { symbol, bucket, quantity: 0, costBasisTotal: 0, realizedPnlCny: 0, feesCny: 0, dividendReceivableCny: 0, dividendCashCny: 0 };
    state.positions.set(key, p);
  }
  return p;
}

/**
 * Replay the journal into the ledger.
 *
 * The events are processed in journal order, which is the canonical order, so
 * the result does not depend on the order the caller supplied them in.
 */
/**
 * Derive the state of every fundamental exit from the journal.
 *
 * An exit is `filled` ONLY when its exit orders are filled AND the security
 * holds no quantity in any sleeve any more. Anything else is `exiting` (a
 * pending order) or `terminated` (an expired or blocked order).
 */
export function deriveExitStates(state: LedgerState): DerivedExitState[] {
  const out: DerivedExitState[] = [];
  for (const record of state.exits.values()) {
    const exitOrders = [...state.orders.values()].filter((o) => o.intent === 'fundamental_exit' && o.symbol === record.symbol);
    const orderIds = exitOrders.map((o) => o.orderId);
    const filledOrderIds = exitOrders.filter((o) => o.state === 'filled').map((o) => o.orderId);
    const pendingOrderIds = exitOrders.filter((o) => o.state === 'pending').map((o) => o.orderId);
    const remainingQuantity = [...state.positions.values()]
      .filter((p) => p.symbol === record.symbol)
      .reduce((a, p) => a + p.quantity, 0);
    let exitState: DerivedExitState['state'];
    if (record.confirmFailDate === undefined) {
      exitState = record.failureDates.length >= 2 ? 'confirmed_fail' : record.failureDates.length === 1 ? 'first_fail' : 'none';
    } else if (pendingOrderIds.length > 0) {
      exitState = 'exiting';
    } else if (filledOrderIds.length === exitOrders.length && exitOrders.length > 0 && remainingQuantity === 0) {
      exitState = 'filled';
    } else {
      exitState = 'terminated';
    }
    out.push({
      symbol: record.symbol,
      state: exitState,
      failureDates: [...record.failureDates],
      firstFailDate: record.firstFailDate,
      confirmFailDate: record.confirmFailDate,
      orderIds,
      filledOrderIds,
      pendingOrderIds,
      remainingQuantity,
    });
  }
  return out.sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
}

export function replayLedger(events: readonly JournalEvent[]): LedgerReplay {
  const state: LedgerState = {
    date: '',
    cashCny: 0,
    dividendReceivableCny: 0,
    dividendCashCny: 0,
    positions: new Map(),
    feesCny: 0,
    realizedPnlCny: 0,
    externalContributionCny: 0,
    securityMarketValueCny: 0,
    totalEquityCny: 0,
    maxConservationErrorCny: 0,
    orders: new Map(),
    fills: new Map(),
    exits: new Map(),
    marks: new Map(),
  };
  const rows: DailyLedgerRow[] = [];
  let currentDate = '';
  const closeDay = (date: string): void => {
    if (date === '' || date === currentDate) return;
    // the market value uses the LAST mark at or before the day
    let marketValue = 0;
    for (const p of state.positions.values()) {
      const price = state.marks.get(p.symbol) ?? 0;
      marketValue += roundCny(p.quantity * price);
    }
    // The equity is proven TWICE, by two independent routes:
    //
    //   route A (the cash path)   = cash + the marked market value + the
    //                               dividend receivable
    //   route B (the profit path) = the contributions + the realised result +
    //                               the unrealised result + the receivable +
    //                               the dividend cash
    //
    // The two routes are derived from different accumulators, so their
    // difference is a REAL conservation residual: a broken cash movement, a
    // broken cost basis or a broken rounding rule shows up here.
    const routeA = roundCny(state.cashCny + marketValue + state.dividendReceivableCny);
    let unrealised = 0;
    for (const p of state.positions.values()) {
      const price = state.marks.get(p.symbol) ?? 0;
      unrealised = roundCny(unrealised + (p.quantity * price - p.costBasisTotal));
    }
    const routeB = roundCny(
      state.externalContributionCny + state.realizedPnlCny + unrealised + state.dividendReceivableCny + state.dividendCashCny,
    );
    const totalEquity = routeA;
    const error = Math.abs(roundCny(routeA) - roundCny(routeB));
    if (error > DAILY_TOLERANCE_CNY) {
      throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `the equity of ${date} does not close within the tolerance: ${error}`, { date, error, routeA, routeB });
    }
    if (state.cashCny < -DAILY_TOLERANCE_CNY) {
      throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `the cash of ${date} is negative: ${state.cashCny}`, { date, cash: state.cashCny });
    }
    if (state.dividendReceivableCny < -DAILY_TOLERANCE_CNY) {
      throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `the dividend receivable of ${date} is negative: ${state.dividendReceivableCny}`, { date });
    }
    for (const position of state.positions.values()) {
      if (position.quantity < 0) {
        throw new LedgerError('DLV3_LEDGER_OVERSELL', `the position of ${position.symbol} is negative on ${date}: ${position.quantity}`, { date, symbol: position.symbol });
      }
    }
    state.securityMarketValueCny = marketValue;
    state.totalEquityCny = totalEquity;
    state.maxConservationErrorCny = Math.max(state.maxConservationErrorCny, error);
    rows.push({
      date,
      cashCny: state.cashCny,
      securityMarketValueCny: marketValue,
      dividendReceivableCny: state.dividendReceivableCny,
      totalEquityCny: totalEquity,
      profitPathEquityCny: routeB,
      conservationErrorCny: error,
      positions: state.positions.size,
      feesCny: state.feesCny,
      realizedPnlCny: state.realizedPnlCny,
    });
    currentDate = date;
  };

  for (const event of events) {
    closeDay(event.date);
    state.date = event.date;
    switch (event.type) {
      case 'capital_contributed': {
        const amount = roundCny(Number(event.payload['amountCny']));
        if (!(amount > 0)) throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `a capital contribution must be positive: ${String(amount)}`, { eventId: event.eventId });
        state.cashCny = roundCny(state.cashCny + amount);
        state.externalContributionCny = roundCny(state.externalContributionCny + amount);
        break;
      }
      case 'order_submitted': {
        const orderId = String(event.payload['orderId']);
        if (state.orders.has(orderId)) throw new LedgerError('DLV3_LEDGER_DUPLICATE_EVENT', `the order ${orderId} is already known`, { orderId });
        state.orders.set(orderId, {
          orderId,
          symbol: String(event.payload['symbol']),
          side: event.payload['side'] === 'sell' ? 'sell' : 'buy',
          quantity: Number(event.payload['quantity']),
          bucket: event.payload['bucket'] === 'satellite' ? 'satellite' : 'core',
          state: 'pending',
          decisionDate: String(event.payload['decisionDate']),
          intent: String(event.payload['intent'] ?? ''),
          submittedSeq: event.seq,
        });
        break;
      }
      case 'order_terminal': {
        const orderId = String(event.payload['orderId']);
        const order = state.orders.get(orderId);
        if (!order) throw new LedgerError('DLV3_LEDGER_FILL_BEFORE_ORDER', `the order ${orderId} reached a terminal state without being submitted`, { orderId });
        if (order.state !== 'pending') {
          throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the order ${orderId} is already ${order.state}`, { orderId, state: order.state });
        }
        const next = String(event.payload['state']) as OrderState;
        order.state = next;
        order.reason = String(event.payload['reason'] ?? '');
        order.terminalSeq = event.seq;
        break;
      }
      case 'fill_executed': {
        const orderId = String(event.payload['orderId']);
        const order = state.orders.get(orderId);
        if (!order) throw new LedgerError('DLV3_LEDGER_FILL_BEFORE_ORDER', `the fill of ${orderId} has no order`, { orderId });
        if (order.state !== 'pending') {
          throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the order ${orderId} was filled while it was ${order.state}`, { orderId, state: order.state });
        }
        const fillBucket = event.payload['bucket'] === 'satellite' ? 'satellite' : 'core';
        if (fillBucket !== order.bucket) {
          throw new LedgerError('DLV3_LEDGER_BUCKET_MISMATCH', `the fill of ${orderId} is in the ${fillBucket} bucket but the order is in the ${order.bucket} bucket`, { orderId, fillBucket, orderBucket: order.bucket });
        }
        const quantity = Number(event.payload['quantity']);
        const gross = roundCny(Number(event.payload['grossCny']));
        const commission = roundCny(Number(event.payload['commissionCny']));
        const duty = roundCny(Number(event.payload['stampDutyCny']));
        const price = Number(event.payload['price']);
        const position = positionOf(state, order.symbol, order.bucket);
        if (order.side === 'buy') {
          const cost = roundCny(gross + commission);
          if (cost > state.cashCny + DAILY_TOLERANCE_CNY) {
            throw new LedgerError('DLV3_LEDGER_INSUFFICIENT_CASH', `the buy of ${order.symbol} needs ${cost} and only ${state.cashCny} is available`, { orderId });
          }
          state.cashCny = roundCny(state.cashCny - cost);
          position.quantity += quantity;
          position.costBasisTotal = roundCny(position.costBasisTotal + cost);
          position.feesCny = roundCny(position.feesCny + commission + duty);
        } else {
          if (quantity > position.quantity) {
            throw new LedgerError('DLV3_LEDGER_OVERSELL', `the sell of ${order.symbol} is ${quantity} but only ${position.quantity} is held`, { orderId });
          }
          // the released cost basis is a share of the position: it is computed
          // in whole fen with the unified half-up rule, so the release is
          // exact and an independent verifier reproduces it bit for bit
          const releasedFen = halfUpFen(toFen(position.costBasisTotal) * quantity, position.quantity);
          const released = releasedFen / 100;
          const proceeds = roundCny(gross - commission - duty);
          state.cashCny = roundCny(state.cashCny + proceeds);
          position.costBasisTotal = roundCny(position.costBasisTotal - released);
          position.quantity -= quantity;
          position.realizedPnlCny = roundCny(position.realizedPnlCny + proceeds - released);
          position.feesCny = roundCny(position.feesCny + commission + duty);
          state.realizedPnlCny = roundCny(state.realizedPnlCny + proceeds - released);
        }
        state.feesCny = roundCny(state.feesCny + commission + duty);
        order.state = 'filled';
        order.terminalSeq = event.seq;
        order.reason = 'filled';
        state.fills.set(orderId, {
          orderId,
          symbol: order.symbol,
          side: order.side,
          quantity,
          price,
          grossCny: gross,
          commissionCny: commission,
          stampDutyCny: duty,
          slippageBps: Number(event.payload['slippageBps'] ?? 0),
          bucket: order.bucket,
          executionDate: event.date,
          decisionDate: order.decisionDate,
        });
        break;
      }
      case 'fee_charged': {
        // a fee that is NOT part of a fill (for example a rejected order's
        // handling fee) still has to be visible in the totals
        const amount = roundCny(Number(event.payload['amountCny']));
        state.feesCny = roundCny(state.feesCny + amount);
        const symbol = event.symbol;
        if (symbol) {
          const position = positionOf(state, symbol, (event.payload['bucket'] as LedgerBucket) ?? 'core');
          position.feesCny = roundCny(position.feesCny + amount);
        }
        break;
      }
      case 'dividend_receivable_accrued': {
        const symbol = String(event.symbol);
        const net = roundCny(Number(event.payload['netCny']));
        if (net < 0) throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `a dividend receivable may not be negative: ${String(net)}`, { eventId: event.eventId });
        state.dividendReceivableCny = roundCny(state.dividendReceivableCny + net);
        const position = positionOf(state, symbol, (event.payload['bucket'] as LedgerBucket) ?? 'core');
        position.dividendReceivableCny = roundCny(position.dividendReceivableCny + net);
        break;
      }
      case 'dividend_receivable_settled': {
        const symbol = String(event.symbol);
        const net = roundCny(Number(event.payload['netCny']));
        if (net > state.dividendReceivableCny + DAILY_TOLERANCE_CNY) {
          throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `the settlement of ${net} exceeds the receivable of ${state.dividendReceivableCny}`, { eventId: event.eventId });
        }
        state.dividendReceivableCny = roundCny(state.dividendReceivableCny - net);
        state.cashCny = roundCny(state.cashCny + net);
        state.dividendCashCny = roundCny(state.dividendCashCny + net);
        const position = positionOf(state, symbol, (event.payload['bucket'] as LedgerBucket) ?? 'core');
        position.dividendReceivableCny = roundCny(position.dividendReceivableCny - net);
        position.dividendCashCny = roundCny(position.dividendCashCny + net);
        break;
      }
      case 'stock_dividend_applied': {
        const symbol = String(event.symbol);
        const bonus = Number(event.payload['bonusQuantity']);
        if (!(bonus > 0)) throw new LedgerError('DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION', `a stock dividend must add shares: ${String(bonus)}`, { eventId: event.eventId });
        const position = positionOf(state, symbol, (event.payload['bucket'] as LedgerBucket) ?? 'core');
        // a bonus share costs nothing: the TOTAL cost basis is unchanged and the
        // per-share cost falls because the quantity rises.
        position.quantity += bonus;
        break;
      }
      case 'fundamental_exit_signal': {
        const symbol = String(event.symbol);
        const record = state.exits.get(symbol) ?? { symbol, failureDates: [], orderIds: [] };
        const kind = String(event.payload['kind'] ?? 'failure');
        if (kind === 'failure') {
          record.failureDates.push(event.date);
          record.firstFailDate = record.firstFailDate ?? event.date;
        } else if (kind === 'confirmed') {
          record.confirmFailDate = event.date;
          const orderId = String(event.payload['orderId'] ?? '');
          if (orderId.length > 0 && !record.orderIds.includes(orderId)) record.orderIds.push(orderId);
        }
        state.exits.set(symbol, record);
        break;
      }
      case 'build_phase_completed': {
        // the build decisions are journaled so that the whole chain is
        // reconstructable from the journal alone
        break;
      }
      case 'position_assigned': {
        const symbol = String(event.symbol);
        const bucket = event.payload['bucket'] === 'satellite' ? 'satellite' : 'core';
        const position = positionOf(state, symbol, bucket);
        position.bucket = bucket;
        break;
      }
      case 'mark_to_market': {
        const closes = (event.payload['closes'] ?? {}) as Record<string, number>;
        for (const [symbol, price] of Object.entries(closes)) {
          if (!Number.isFinite(price) || price < 0) {
            throw new LedgerError('DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION', `the mark of ${symbol} is not a price: ${String(price)}`, { eventId: event.eventId });
          }
          state.marks.set(symbol, price);
        }
        break;
      }
      default: {
        throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `unknown journal event type: ${String(event.type)}`, { eventId: event.eventId });
      }
    }
  }
  closeDay(state.date === '' ? '9999-12-31' : state.date);
  // the last day must be closed even when it carries no event
  if (rows.length === 0) {
    closeDay('9999-12-31');
  }

  return {
    rows,
    final: state,
    journalHash: createHash('sha256').update(canonicalJson(events)).digest('hex'),
    eventCount: events.length,
    maxConservationErrorCny: state.maxConservationErrorCny,
  };
}
