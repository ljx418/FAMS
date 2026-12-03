/**
 * DLV3-401 — the P4-RUN money ledger (the minimal Gate 5 ledger extension).
 *
 * WHY THIS FILE EXISTS
 *
 * The frozen P4 policy (`dlv3.p4-run-policy-addendum.v1`) demands
 *
 *   * INTEGER FEN money (the CNY rounding of the Gate 5 ledger is a display
 *     convention, the P4 contract makes the fen the unit of account);
 *   * the HISTORICAL seller stamp duty (10 bps before 2023-08-28, 5 bps from
 *     that day) — the Gate 5 cost model carries the static 5 bps of the base
 *     protocol;
 *   * the DIVIDEND TAX, which is charged at the SALE out of the FIFO
 *     acquisition lots — the Gate 5 reducer knows a dividend receivable and a
 *     dividend cash, but it has no lot lineage and no tax, and a `fee_charged`
 *     event does not move the cash.
 *
 * Those three things are the ONLY reason this file exists. Everything else is
 * REUSED from the accepted Gate 5 modules and is not re-implemented here:
 *
 *   * the journal (the canonical order, the unique event id, the canonical
 *     hash) — `journal.ts`;
 *   * the closed event set, the position identity `(symbol, bucket)`, the
 *     order states and their legal transitions — `contracts.ts`;
 *   * the order constraints, the fill model, the build machine, the exit
 *     state machine, the corporate-action semantics and the sub-ledger view —
 *     the modules of this directory, driven by the engine.
 *
 * The replay proves the DAILY CONSERVATION of the two equity paths to the
 * FEN: the cash path (cash + the marked market value + the dividend
 * receivable) and the profit path (the contributions + the realised result +
 * the unrealised result + the receivable + the dividend cash). A difference is
 * an error, never a rounding artefact: the tolerance is ZERO.
 *
 * THE DAY BOUNDARY: the row of a day carries the state at the CLOSE of that
 * day, so the daily series is the end-of-day equity series the performance
 * metrics require (and the first row is the day the capital is contributed).
 * The accepted Gate 5 CNY ledger closes a day BEFORE its events, so its rows
 * carry the state at the START of the day; the P4 money ledger does not copy
 * that offset, and the difference is stated in the candidate's report.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from './journal.js';
import {
  LedgerError, ORDER_TRANSITIONS, positionKey, type JournalEvent, type LedgerBucket, type OrderState,
} from './contracts.js';
import {
  addFen, assertSafeFen, bpsFen, halfUpFen, subFen,
} from '../performance/fen.js';
import {
  COMMISSION_BPS, COMMISSION_MIN_FEN, STAMP_DUTY_BPS_BEFORE, STAMP_DUTY_BPS_FROM,
  STAMP_DUTY_HALVED_FROM, dividendTaxOnDisposal, dividendTaxRate, type AcquisitionLot, type DividendEntitlement,
} from '../performance/policy.js';

// ---------------------------------------------------------------------------
// the state
// ---------------------------------------------------------------------------

/** One FIFO acquisition lot. */
export interface P4Lot {
  lotId: string;
  symbol: string;
  bucket: LedgerBucket;
  /** the acquisition date; a bonus share does NOT reset it */
  acquiredOn: string;
  /** the quantity that is still held */
  quantity: number;
  /** remaining acquisition cost, including buy commission and slippage */
  costBasisFen: number;
  /** the attributed entitlements whose gross is NOT taxed yet */
  entitlements: DividendEntitlement[];
  /** the gross that has already been taxed out of this lot */
  taxedGrossFen: number;
}

/** The lineage of one taxed entitlement fragment. */
export interface DividendTaxEvent {
  /** the identity of the fragment */
  taxEventId: string;
  symbol: string;
  bucket: LedgerBucket;
  /** the lot the fragment belongs to */
  lotId: string;
  /** the original dividend event the fragment comes from */
  entitlementId: string;
  /** the fill the tax was charged on */
  orderId: string;
  /** the date the tax was charged */
  chargedOn: string;
  /** the gross of the fragment */
  grossFen: number;
  /** the tax of the fragment */
  taxFen: number;
  /** the holding period rate that was applied */
  rate: number;
}

export interface P4Position {
  symbol: string;
  bucket: LedgerBucket;
  quantity: number;
  /** the acquisition cost of the position, fees included, in fen */
  costBasisFen: number;
  /** the acquisition cost of the position, fees EXCLUDED, in fen */
  costBasisGrossFen: number;
  /** the realised result of the position, net of the sell fees, in fen */
  realizedFen: number;
  /**
   * The realised result at the REFERENCE price, on the fee-exclusive cost
   * basis. The attribution subtracts the fees on its own lines, so the
   * realised result it consumes must not carry them twice.
   */
  realizedGrossFen: number;
  /** the fees charged on this position, in fen */
  feesFen: number;
  /** the dividend receivable attributable to this position, in fen */
  dividendReceivableFen: number;
  /** the dividend cash received by this position, in fen */
  dividendCashFen: number;
}

export interface P4LedgerState {
  date: string;
  cashFen: number;
  dividendReceivableFen: number;
  dividendCashFen: number;
  positions: Map<string, P4Position>;
  lots: Map<string, P4Lot>;
  feesFen: number;
  realizedFen: number;
  /** the realised result at the reference price, on the fee-exclusive basis */
  realizedGrossFen: number;
  externalContributionFen: number;
  marketValueFen: number;
  totalEquityFen: number;
  maxConservationErrorFen: number;
  orders: Map<string, {
    orderId: string;
    symbol: string;
    side: 'buy' | 'sell';
    quantity: number;
    bucket: LedgerBucket;
    state: OrderState;
    decisionDate: string;
    intent: string;
  }>;
  /** the dividend tax events, in charge order */
  taxEvents: DividendTaxEvent[];
  /** the entitlements that have already been taxed */
  taxedEntitlementIds: Set<string>;
  /** the last mark of every symbol, in fen */
  marks: Map<string, number>;
  /** the attributed fragments per dividend action, in fen */
  dividendAttribution: Map<string, number>;
  /** the gross of every dividend action, in fen */
  dividendActionTotals: Map<string, number>;
}

export interface P4DailyRow {
  date: string;
  cashFen: number;
  marketValueFen: number;
  dividendReceivableFen: number;
  /** the equity of the cash path */
  totalEquityFen: number;
  /** the equity of the profit path */
  profitPathEquityFen: number;
  /** the conservation residual: it is ALWAYS zero */
  conservationErrorFen: number;
  positions: number;
  feesFen: number;
  realizedFen: number;
  /** the quantity held in the core sleeve */
  coreQuantity: number;
  /** the quantity held in the satellite sleeve */
  satelliteQuantity: number;
}

export interface P4LedgerReplay {
  rows: P4DailyRow[];
  final: P4LedgerState;
  journalHash: string;
  eventCount: number;
  maxConservationErrorFen: number;
  /** the tax that WOULD be charged if the unsold lots were disposed at the window end */
  contingentDividendTaxFen: number;
  /** the tax that was actually charged */
  chargedDividendTaxFen: number;
  /** the gross dividends that were received */
  dividendCashFen: number;
  /** the per-bucket aggregates, in fen */
  bucketTotals: Array<{
    bucket: LedgerBucket;
    quantity: number;
    costBasisFen: number;
    costBasisGrossFen: number;
    realizedFen: number;
    realizedGrossFen: number;
    feesFen: number;
    dividendReceivableFen: number;
    dividendCashFen: number;
    unrealizedFen: number;
  }>;
  /** the fees, split by their nature, in fen */
  feeBreakdown: { commissionFen: number; stampDutyFen: number; slippageFen: number; dividendTaxFen: number };
  /** each FIFO acquisition-lot fragment closed by a sell fill */
  closedTrades: Array<{ tradeId: string; symbol: string; bucket: LedgerBucket; lotId: string; quantity: number; netRealizedFen: number }>;
}

// ---------------------------------------------------------------------------
// the money of one fill
// ---------------------------------------------------------------------------

export interface P4FillCost {
  /** the price the fill was executed at, in fen per share */
  executionPriceFen: number;
  grossFen: number;
  commissionFen: number;
  stampDutyFen: number;
  slippageFen: number;
  /** the cash the fill consumes (a buy) or produces (a sell), the tax excluded */
  cashEffectFen: number;
}

/** The seller stamp duty of a fill date, in basis points. */
export function p4StampDutyBps(fillDate: string): number {
  return fillDate < STAMP_DUTY_HALVED_FROM ? STAMP_DUTY_BPS_BEFORE : STAMP_DUTY_BPS_FROM;
}

/**
 * The cost breakdown of one fill, in whole fen.
 *
 * The commission is 5 bps with a 10 CNY minimum on both sides; the stamp
 * duty is the HISTORICAL seller duty and the buyer never pays it; the
 * slippage is the stress the run injects.
 */
export function p4FillCost(input: {
  side: 'buy' | 'sell';
  quantity: number;
  /** the reference price of the execution bar, in fen per share */
  referencePriceFen: number;
  /** the slippage of the run, in basis points */
  slippageBps: number;
  fillDate: string;
}): P4FillCost {
  if (!Number.isSafeInteger(input.referencePriceFen) || input.referencePriceFen <= 0) {
    throw new LedgerError('DLV3_LEDGER_NOT_TRADABLE', `the reference price ${input.referencePriceFen} is not a usable price`, { referencePriceFen: input.referencePriceFen });
  }
  if (!Number.isInteger(input.slippageBps) || input.slippageBps < 0) {
    throw new LedgerError('DLV3_LEDGER_SLIPPAGE_DIRECTION', `the slippage ${input.slippageBps} is not a rate`, { slippageBps: input.slippageBps });
  }
  // the slippage moves the price AGAINST the trader: a buy pays more, a sell
  // receives less. The price stays an integer number of fen.
  const direction = input.side === 'buy' ? 1 : -1;
  const executionPriceFen = input.slippageBps === 0
    ? input.referencePriceFen
    : halfUpFen(input.referencePriceFen * (10000 + direction * input.slippageBps), 10000, 'the execution price');
  const grossFen = assertSafeFen(input.quantity * executionPriceFen, 'the gross of the fill');
  const commissionFen = Math.max(COMMISSION_MIN_FEN, bpsFen(grossFen, COMMISSION_BPS, 'the commission'));
  const stampDutyFen = input.side === 'sell' ? bpsFen(grossFen, p4StampDutyBps(input.fillDate), 'the stamp duty') : 0;
  const slippageFen = assertSafeFen(input.quantity * Math.abs(executionPriceFen - input.referencePriceFen), 'the slippage');
  const cashEffectFen = input.side === 'buy'
    ? -addFen(grossFen, commissionFen, 'the buy')
    : subFen(subFen(grossFen, commissionFen, 'the sell'), stampDutyFen, 'the sell');
  return { executionPriceFen, grossFen, commissionFen, stampDutyFen, slippageFen, cashEffectFen };
}

// ---------------------------------------------------------------------------
// the replay
// ---------------------------------------------------------------------------

function positionOf(state: P4LedgerState, symbol: string, bucket: LedgerBucket): P4Position {
  const key = positionKey(symbol, bucket);
  let position = state.positions.get(key);
  if (!position) {
    position = {
      symbol, bucket, quantity: 0, costBasisFen: 0, costBasisGrossFen: 0, realizedFen: 0, realizedGrossFen: 0,
      feesFen: 0, dividendReceivableFen: 0, dividendCashFen: 0,
    };
    state.positions.set(key, position);
  }
  return position;
}

function lotOf(state: P4LedgerState, lotId: string): P4Lot {
  const lot = state.lots.get(lotId);
  if (!lot) {
    throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `the lot ${lotId} is unknown`, { lotId });
  }
  return lot;
}

/** The lots of a symbol and a sleeve, in acquisition order (the FIFO order). */
function lotsOf(state: P4LedgerState, symbol: string, bucket: LedgerBucket): P4Lot[] {
  return [...state.lots.values()]
    .filter((lot) => lot.symbol === symbol && lot.bucket === bucket && lot.quantity > 0)
    .sort((a, b) => {
      if (a.acquiredOn !== b.acquiredOn) return a.acquiredOn < b.acquiredOn ? -1 : 1;
      return a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0;
    });
}

/** The adapter of a P4 lot to the policy module's acquisition lot. */
function asAcquisitionLot(lot: P4Lot): AcquisitionLot {
  return {
    lotId: lot.lotId,
    acquiredOn: lot.acquiredOn,
    quantity: lot.quantity,
    dividendEntitlements: lot.entitlements.map((entitlement) => ({ ...entitlement })),
  };
}

/**
 * The dividend tax of a disposal, computed from the lots of the journal.
 *
 * The lots are matched FIFO, the tax is the frozen holding-period rate of
 * every matched lot, and the fragments are charged to the shared cash. The
 * already taxed part of an entitlement is removed from the lot, so an
 * entitlement is never taxed twice.
 */
function chargeDividendTax(
  state: P4LedgerState,
  input: {
    symbol: string;
    bucket: LedgerBucket;
    soldQuantity: number;
    saleDate: string;
    orderId: string;
  },
): { taxFen: number; fragments: Array<{ lotId: string; entitlementId: string; grossFen: number; taxFen: number; rate: number }> } {
  const lots = lotsOf(state, input.symbol, input.bucket);
  if (lots.length === 0 || input.soldQuantity <= 0) return { taxFen: 0, fragments: [] };
  const acquisitionLots = lots.map(asAcquisitionLot);
  const disposal = dividendTaxOnDisposal(acquisitionLots, input.soldQuantity, input.saleDate);
  let taxFen = 0;
  const fragments: Array<{ lotId: string; entitlementId: string; grossFen: number; taxFen: number; rate: number }> = [];
  for (const match of disposal.matched) {
    const lot = lotOf(state, match.lotId);
    // the rate of the fragment is the holding-period rate of its lot: the
    // ONE implementation of the rule is the policy module
    const rate = dividendTaxRate(lot.acquiredOn, input.saleDate);
    for (const entitlement of match.entitlements) {
      const share = halfUpFen(entitlement.grossFen * match.quantity, lot.quantity, 'the dividend tax');
      const fragmentTax = halfUpFen(share * Math.round(rate * 10000), 10000, 'the dividend tax');
      // a 0 % fragment is not a charge, but it IS a disposal: the entitlement
      // leaves the lot in every case, and the lineage is recorded in every
      // case
      const stored = lot.entitlements.find((candidate) => candidate.entitlementId === entitlement.entitlementId);
      if (!stored) continue;
      if (state.taxedEntitlementIds.has(`${stored.entitlementId}@${lot.lotId}@${input.orderId}`)) {
        throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `the entitlement ${stored.entitlementId} of the lot ${lot.lotId} is taxed twice`, {
          entitlementId: stored.entitlementId, lotId: lot.lotId, orderId: input.orderId,
        });
      }
      state.taxedEntitlementIds.add(`${stored.entitlementId}@${lot.lotId}@${input.orderId}`);
      // the taxed part leaves the lot: the remainder is the contingent amount
      stored.grossFen = subFen(stored.grossFen, share, 'the dividend tax');
      lot.taxedGrossFen = addFen(lot.taxedGrossFen, share, 'the dividend tax');
      taxFen = addFen(taxFen, fragmentTax, 'the dividend tax');
      fragments.push({ lotId: lot.lotId, entitlementId: stored.entitlementId, grossFen: share, taxFen: fragmentTax, rate });
      state.taxEvents.push({
        taxEventId: `${input.orderId}|${lot.lotId}|${stored.entitlementId}`,
        symbol: input.symbol,
        bucket: input.bucket,
        lotId: lot.lotId,
        entitlementId: stored.entitlementId,
        orderId: input.orderId,
        chargedOn: input.saleDate,
        grossFen: share,
        taxFen: fragmentTax,
        rate,
      });
    }
  }
  return { taxFen, fragments };
}

/**
 * Replay the journal into the fen-exact ledger.
 *
 * The result does not depend on the order the events are supplied in: the
 * caller sorts them into the canonical journal order first.
 */
export function replayP4Ledger(events: readonly JournalEvent[], options: { costMultiplier?: number } = {}): P4LedgerReplay {
  const costMultiplier = options.costMultiplier ?? 1;
  if (!Number.isFinite(costMultiplier) || costMultiplier < 1) {
    throw new LedgerError('DLV3_LEDGER_COST_MISMATCH', `the cost multiplier ${costMultiplier} is invalid`, { costMultiplier });
  }
  const state: P4LedgerState = {
    date: '',
    cashFen: 0,
    dividendReceivableFen: 0,
    dividendCashFen: 0,
    positions: new Map(),
    lots: new Map(),
    feesFen: 0,
    realizedFen: 0,
    realizedGrossFen: 0,
    externalContributionFen: 0,
    marketValueFen: 0,
    totalEquityFen: 0,
    maxConservationErrorFen: 0,
    orders: new Map(),
    taxEvents: [],
    taxedEntitlementIds: new Set(),
    marks: new Map(),
    dividendAttribution: new Map(),
    dividendActionTotals: new Map(),
  };
  const rows: P4DailyRow[] = [];
  const feeBreakdown = { commissionFen: 0, stampDutyFen: 0, slippageFen: 0, dividendTaxFen: 0 };
  const closedTrades: P4LedgerReplay['closedTrades'] = [];
  let currentDate = '';

  const closeDay = (date: string): void => {
    if (date === '' || date === currentDate) return;
    let marketValue = 0;
    let unrealized = 0;
    let coreQuantity = 0;
    let satelliteQuantity = 0;
    for (const position of state.positions.values()) {
      const price = state.marks.get(position.symbol) ?? 0;
      marketValue = addFen(marketValue, Math.round(position.quantity * price), 'the market value');
      unrealized = addFen(unrealized, Math.round(position.quantity * price) - position.costBasisFen, 'the unrealised result');
      if (position.bucket === 'satellite') satelliteQuantity += position.quantity;
      else coreQuantity += position.quantity;
    }
    // route A: the cash path
    const routeA = addFen(addFen(state.cashFen, marketValue, 'the equity'), state.dividendReceivableFen, 'the equity');
    // route B: the profit path
    const routeB = addFen(
      addFen(
        addFen(
          addFen(state.externalContributionFen, state.realizedFen, 'the profit path'),
          unrealized, 'the profit path',
        ),
        state.dividendReceivableFen, 'the profit path',
      ),
      state.dividendCashFen, 'the profit path',
    );
    const error = Math.abs(routeA - routeB);
    if (error !== 0) {
      throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `the equity of ${date} does not close on the fen: the cash path is ${routeA} and the profit path is ${routeB}`, {
        date, routeA, routeB, error,
      });
    }
    for (const [fragmentKey, attributed] of state.dividendAttribution) {
      // the fragments of an action are all dated the same day: the total of
      // the action is proved when the last fragment arrives
      const expected = state.dividendActionTotals.get(fragmentKey);
      if (expected !== undefined && attributed !== expected) {
        throw new LedgerError('DLV3_LEDGER_QUANTITY_MISMATCH', `the attribution of ${fragmentKey} is ${attributed} fen, the gross of the action is ${expected} fen`, {
          fragmentKey, attributed, expected,
        });
      }
    }
    if (state.cashFen < 0) {
      throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `the cash of ${date} is negative: ${state.cashFen} fen`, { date, cash: state.cashFen });
    }
    for (const position of state.positions.values()) {
      if (position.quantity < 0) {
        throw new LedgerError('DLV3_LEDGER_OVERSELL', `the position of ${position.symbol} is negative on ${date}: ${position.quantity}`, { date, symbol: position.symbol });
      }
    }
    state.marketValueFen = marketValue;
    state.totalEquityFen = routeA;
    state.maxConservationErrorFen = Math.max(state.maxConservationErrorFen, error);
    rows.push({
      date,
      cashFen: state.cashFen,
      marketValueFen: marketValue,
      dividendReceivableFen: state.dividendReceivableFen,
      totalEquityFen: routeA,
      profitPathEquityFen: routeB,
      conservationErrorFen: error,
      positions: state.positions.size,
      feesFen: state.feesFen,
      realizedFen: state.realizedFen,
      coreQuantity,
      satelliteQuantity,
    });
    currentDate = date;
  };

  for (const event of events) {
    // the day is closed AFTER its events: the row of a day carries the state
    // at the CLOSE of that day (the equity of the end-of-day series the
    // metrics need), and the mark of the day is the mark of that close
    if (state.date !== '' && event.date !== state.date) closeDay(state.date);
    state.date = event.date;
    switch (event.type) {
      case 'capital_contributed': {
        const amount = assertSafeFen(Number(event.payload['amountFen']), 'the capital contribution');
        if (!(amount > 0)) {
          throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `a capital contribution must be positive: ${String(amount)}`, { eventId: event.eventId });
        }
        state.cashFen = addFen(state.cashFen, amount, 'the capital contribution');
        state.externalContributionFen = addFen(state.externalContributionFen, amount, 'the capital contribution');
        break;
      }
      case 'order_submitted': {
        const orderId = String(event.payload['orderId']);
        if (state.orders.has(orderId)) {
          throw new LedgerError('DLV3_LEDGER_DUPLICATE_EVENT', `the order ${orderId} is already known`, { orderId });
        }
        state.orders.set(orderId, {
          orderId,
          symbol: String(event.payload['symbol']),
          side: event.payload['side'] === 'sell' ? 'sell' : 'buy',
          quantity: Number(event.payload['quantity']),
          bucket: event.payload['bucket'] === 'satellite' ? 'satellite' : 'core',
          state: 'pending',
          decisionDate: String(event.payload['decisionDate']),
          intent: String(event.payload['intent'] ?? ''),
        });
        break;
      }
      case 'order_terminal': {
        const orderId = String(event.payload['orderId']);
        const order = state.orders.get(orderId);
        if (!order) {
          throw new LedgerError('DLV3_LEDGER_FILL_BEFORE_ORDER', `the order ${orderId} reached a terminal state without being submitted`, { orderId });
        }
        const next = String(event.payload['state']) as OrderState;
        const allowed = ORDER_TRANSITIONS[order.state] ?? [];
        if (!allowed.includes(next)) {
          throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the order ${orderId} may not go from ${order.state} to ${next}`, { orderId, from: order.state, to: next });
        }
        order.state = next;
        break;
      }
      case 'fill_executed': {
        const orderId = String(event.payload['orderId']);
        const order = state.orders.get(orderId);
        if (!order) {
          throw new LedgerError('DLV3_LEDGER_FILL_BEFORE_ORDER', `the fill of ${orderId} has no order`, { orderId });
        }
        if (order.state !== 'pending') {
          throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `the order ${orderId} was filled while it was ${order.state}`, { orderId, state: order.state });
        }
        const bucket = event.payload['bucket'] === 'satellite' ? 'satellite' : 'core';
        if (bucket !== order.bucket) {
          throw new LedgerError('DLV3_LEDGER_BUCKET_MISMATCH', `the fill of ${orderId} is in the ${bucket} bucket but the order is in the ${order.bucket} bucket`, { orderId });
        }
        if (!(event.date > order.decisionDate)) {
          throw new LedgerError('DLV3_LEDGER_SAME_BAR_EXECUTION', `the fill of ${orderId} happened on ${event.date}, not after its decision date ${order.decisionDate}`, {
            orderId, date: event.date, decisionDate: order.decisionDate,
          });
        }
        const quantity = Number(event.payload['quantity']);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new LedgerError('DLV3_LEDGER_QUANTITY_MISMATCH', `the fill of ${orderId} carries the quantity ${quantity}`, { orderId, quantity });
        }
        // the fee breakdown is RE-DERIVED from the journal: a fill that claims
        // a fee the frozen model does not produce is refused
        const cost = p4FillCost({
          side: order.side,
          quantity,
          referencePriceFen: assertSafeFen(Number(event.payload['referencePriceFen']), 'the reference price of the fill'),
          slippageBps: Number(event.payload['slippageBps'] ?? 0),
          fillDate: event.date,
        });
        const grossFen = cost.grossFen;
        const commissionFen = Math.round(cost.commissionFen * costMultiplier);
        const stampDutyFen = Math.round(cost.stampDutyFen * costMultiplier);
        const slippageFen = cost.slippageFen;
        for (const [key, derived] of [['grossFen', grossFen], ['commissionFen', commissionFen], ['stampDutyFen', stampDutyFen], ['slippageFen', slippageFen]] as const) {
          const claimed = Number(event.payload[key]);
          if (claimed !== derived) {
            throw new LedgerError('DLV3_LEDGER_COST_MISMATCH', `the fill of ${orderId} claims ${key} = ${claimed}, the frozen model gives ${derived}`, {
              orderId, key, claimed, derived,
            });
          }
        }
        let taxFen = 0;
        const position = positionOf(state, order.symbol, order.bucket);
        if (order.side === 'buy') {
          if (stampDutyFen !== 0) {
            throw new LedgerError('DLV3_LEDGER_STAMP_DUTY_ON_BUY', `the buy of ${order.symbol} charged a stamp duty of ${stampDutyFen} fen`, { orderId, stampDutyFen });
          }
          const cost = addFen(grossFen, commissionFen, 'the buy');
          if (cost > state.cashFen) {
            throw new LedgerError('DLV3_LEDGER_INSUFFICIENT_CASH', `the buy of ${order.symbol} needs ${cost} fen and only ${state.cashFen} fen are available`, {
              orderId, cost, cash: state.cashFen,
            });
          }
          state.cashFen = subFen(state.cashFen, cost, 'the buy');
          position.quantity += quantity;
          position.costBasisFen = addFen(position.costBasisFen, cost, 'the buy');
          // the fee-exclusive cost basis is carried at the REFERENCE price: the
          // slippage is a separate line of the attribution, so it may not be
          // counted twice
          position.costBasisGrossFen = addFen(
            position.costBasisGrossFen,
            quantity * assertSafeFen(Number(event.payload['referencePriceFen']), 'the reference price of the fill'),
            'the buy',
          );
          position.feesFen = addFen(position.feesFen, addFen(commissionFen, slippageFen, 'the fees'), 'the fees');
          // every buy forms its OWN FIFO acquisition lot
          const lotId = String(event.payload['lotId'] ?? `${orderId}|${order.symbol}|${order.bucket}`);
          if (state.lots.has(lotId)) {
            throw new LedgerError('DLV3_LEDGER_DUPLICATE_EVENT', `the lot ${lotId} already exists`, { lotId });
          }
          state.lots.set(lotId, {
            lotId,
            symbol: order.symbol,
            bucket: order.bucket,
            acquiredOn: event.date,
            quantity,
            costBasisFen: cost,
            entitlements: [],
            taxedGrossFen: 0,
          });
        } else {
          if (quantity > position.quantity) {
            throw new LedgerError('DLV3_LEDGER_OVERSELL', `the sell of ${order.symbol} is ${quantity} but only ${position.quantity} is held`, {
              orderId, quantity, held: position.quantity,
            });
          }
          // the dividend tax is charged on the sale, out of the FIFO lots
          const tax = chargeDividendTax(state, {
            symbol: order.symbol, bucket: order.bucket, soldQuantity: quantity, saleDate: event.date, orderId,
          });
          taxFen = tax.taxFen;
          const proceeds = subFen(subFen(subFen(grossFen, commissionFen, 'the sell'), stampDutyFen, 'the sell'), tax.taxFen, 'the sell');
          state.cashFen = addFen(state.cashFen, proceeds, 'the sell');
          // the released cost basis is a share of the position, in whole fen
          const released = halfUpFen(position.costBasisFen * quantity, position.quantity, 'the released cost basis');
          const releasedGross = halfUpFen(position.costBasisGrossFen * quantity, position.quantity, 'the released cost basis');
          position.costBasisFen = subFen(position.costBasisFen, released, 'the released cost basis');
          position.costBasisGrossFen = subFen(position.costBasisGrossFen, releasedGross, 'the released cost basis');
          position.quantity -= quantity;
          position.realizedFen = addFen(position.realizedFen, subFen(proceeds, released, 'the realised result'), 'the realised result');
          // the realised result at the REFERENCE price: the attribution
          // subtracts the fees on its own lines
          const referenceProceeds = quantity * assertSafeFen(Number(event.payload['referencePriceFen']), 'the reference price of the fill');
          position.realizedGrossFen = addFen(position.realizedGrossFen, subFen(referenceProceeds, releasedGross, 'the realised result'), 'the realised result');
          position.feesFen = addFen(position.feesFen, addFen(addFen(commissionFen, stampDutyFen, 'the fees'), tax.taxFen, 'the fees'), 'the fees');
          state.realizedFen = addFen(state.realizedFen, subFen(proceeds, released, 'the realised result'), 'the realised result');
          state.realizedGrossFen = addFen(state.realizedGrossFen, subFen(referenceProceeds, releasedGross, 'the realised result'), 'the realised result');
          // the matched FIFO lots are reduced and each closed fragment keeps
          // its own net realised result (including allocated sell costs).
          let remaining = quantity;
          let assignedGross = 0;
          let assignedSellCosts = 0;
          const sellCosts = addFen(addFen(commissionFen, stampDutyFen, 'the sell costs'), tax.taxFen, 'the sell costs');
          const fifoLots = lotsOf(state, order.symbol, order.bucket);
          for (let index = 0; index < fifoLots.length; index += 1) {
            const lot = fifoLots[index]!;
            if (remaining <= 0) break;
            const matched = Math.min(remaining, lot.quantity);
            const lotQuantityBefore = lot.quantity;
            const releasedLotCost = matched === lotQuantityBefore
              ? lot.costBasisFen
              : halfUpFen(lot.costBasisFen * matched, lotQuantityBefore, 'the closed lot cost basis');
            const matchedGross = matched === remaining
              ? grossFen - assignedGross
              : halfUpFen(grossFen * matched, quantity, 'the closed trade gross');
            const matchedSellCosts = matched === remaining
              ? sellCosts - assignedSellCosts
              : halfUpFen(sellCosts * matched, quantity, 'the closed trade costs');
            assignedGross = addFen(assignedGross, matchedGross, 'the assigned sell gross');
            assignedSellCosts = addFen(assignedSellCosts, matchedSellCosts, 'the assigned sell costs');
            lot.costBasisFen = subFen(lot.costBasisFen, releasedLotCost, 'the closed lot cost basis');
            lot.quantity -= matched;
            remaining -= matched;
            closedTrades.push({
              tradeId: `${orderId}|${lot.lotId}|${closedTrades.length + 1}`,
              symbol: order.symbol,
              bucket: order.bucket,
              lotId: lot.lotId,
              quantity: matched,
              netRealizedFen: subFen(subFen(matchedGross, matchedSellCosts, 'the closed trade'), releasedLotCost, 'the closed trade'),
            });
            if (lot.quantity === 0) {
              // the entitlements of a fully sold lot are gone with it
              lot.entitlements = lot.entitlements.filter((entitlement) => entitlement.grossFen > 0);
            }
          }
          feeBreakdown.dividendTaxFen = addFen(feeBreakdown.dividendTaxFen, tax.taxFen, 'the dividend tax');
        }
        feeBreakdown.commissionFen = addFen(feeBreakdown.commissionFen, commissionFen, 'the commission');
        feeBreakdown.stampDutyFen = addFen(feeBreakdown.stampDutyFen, stampDutyFen, 'the stamp duty');
        feeBreakdown.slippageFen = addFen(feeBreakdown.slippageFen, slippageFen, 'the slippage');
        state.feesFen = addFen(state.feesFen, addFen(addFen(commissionFen, stampDutyFen, 'the fees'), taxFen, 'the fees'), 'the fees');
        order.state = 'filled';
        break;
      }
      case 'fee_charged': {
        const amount = assertSafeFen(Number(event.payload['amountFen']), 'the fee');
        if (amount < 0) {
          throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `a fee may never be negative: ${amount} fen`, { eventId: event.eventId });
        }
        // a standalone fee is a cash movement: it is charged to the shared cash
        // and it reduces the realised result, so the two equity paths still close
        state.cashFen = subFen(state.cashFen, amount, 'the fee');
        state.realizedFen = subFen(state.realizedFen, amount, 'the fee');
        state.realizedGrossFen = subFen(state.realizedGrossFen, amount, 'the fee');
        state.feesFen = addFen(state.feesFen, amount, 'the fee');
        const symbol = event.symbol;
        if (symbol) {
          const position = positionOf(state, symbol, (event.payload['bucket'] as LedgerBucket) ?? 'core');
          position.feesFen = addFen(position.feesFen, amount, 'the fee');
        }
        break;
      }
      case 'dividend_receivable_accrued': {
        const symbol = String(event.symbol);
        const bucket = (event.payload['bucket'] as LedgerBucket) ?? 'core';
        const grossFen = assertSafeFen(Number(event.payload['grossFen']), 'the gross dividend');
        if (grossFen < 0) {
          throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `a dividend receivable may never be negative: ${grossFen} fen`, { eventId: event.eventId });
        }
        state.dividendReceivableFen = addFen(state.dividendReceivableFen, grossFen, 'the dividend receivable');
        const position = positionOf(state, symbol, bucket);
        position.dividendReceivableFen = addFen(position.dividendReceivableFen, grossFen, 'the dividend receivable');
        // the fragments of one action add up to the gross of the action: the
        // attribution of the addendum conserves the fen exactly
        const actionKey = String(event.payload['actionKey'] ?? '');
        const grossFenTotal = assertSafeFen(Number(event.payload['grossFenTotal'] ?? grossFen), 'the gross dividend of the action');
        const fragmentKey = `${symbol}|${actionKey}|${event.date}`;
        state.dividendActionTotals.set(fragmentKey, grossFenTotal);
        const attributed = addFen(state.dividendAttribution.get(fragmentKey) ?? 0, grossFen, 'the dividend attribution');
        state.dividendAttribution.set(fragmentKey, attributed);
        if (attributed > grossFenTotal) {
          throw new LedgerError('DLV3_LEDGER_QUANTITY_MISMATCH', `the fragments of the action ${actionKey} add up to ${attributed} fen, the gross is ${grossFenTotal} fen`, {
            actionKey, attributed, grossFenTotal,
          });
        }
        // the entitlement is attached to the lot it was attributed to
        const lotId = String(event.payload['lotId'] ?? '');
        const lot = lotOf(state, lotId);
        lot.entitlements.push({
          entitlementId: String(event.payload['entitlementId'] ?? `${lotId}|${event.date}`),
          grossFen,
          recordDate: String(event.payload['recordDate'] ?? event.date),
          payDate: String(event.payload['payDate'] ?? event.date),
          lotId,
        });
        break;
      }
      case 'dividend_receivable_settled': {
        const symbol = String(event.symbol);
        const bucket = (event.payload['bucket'] as LedgerBucket) ?? 'core';
        const grossFen = assertSafeFen(Number(event.payload['grossFen']), 'the settled dividend');
        if (grossFen > state.dividendReceivableFen) {
          throw new LedgerError('DLV3_LEDGER_NEGATIVE_CASH', `the settlement of ${grossFen} fen exceeds the receivable of ${state.dividendReceivableFen} fen`, {
            eventId: event.eventId, grossFen, receivable: state.dividendReceivableFen,
          });
        }
        state.dividendReceivableFen = subFen(state.dividendReceivableFen, grossFen, 'the settlement');
        state.cashFen = addFen(state.cashFen, grossFen, 'the settlement');
        state.dividendCashFen = addFen(state.dividendCashFen, grossFen, 'the settlement');
        const position = positionOf(state, symbol, bucket);
        position.dividendReceivableFen = subFen(position.dividendReceivableFen, grossFen, 'the settlement');
        position.dividendCashFen = addFen(position.dividendCashFen, grossFen, 'the settlement');
        break;
      }
      case 'stock_dividend_applied': {
        const symbol = String(event.symbol);
        const bucket = (event.payload['bucket'] as LedgerBucket) ?? 'core';
        const bonus = Number(event.payload['bonusQuantity']);
        if (!Number.isInteger(bonus) || bonus <= 0) {
          throw new LedgerError('DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION', `a stock dividend must add shares: ${String(bonus)}`, { eventId: event.eventId });
        }
        const position = positionOf(state, symbol, bucket);
        position.quantity += bonus;
        // the bonus shares join the lots WITHOUT resetting the acquisition date
        const lots = lotsOf(state, symbol, bucket);
        let remaining = bonus;
        for (const lot of lots) {
          if (remaining <= 0) break;
          lot.quantity += remaining;
          remaining = 0;
        }
        break;
      }
      case 'position_assigned': {
        positionOf(state, String(event.symbol), event.payload['bucket'] === 'satellite' ? 'satellite' : 'core');
        break;
      }
      case 'mark_to_market': {
        const closes = (event.payload['closesFen'] ?? {}) as Record<string, number>;
        for (const [symbol, price] of Object.entries(closes)) {
          if (!Number.isSafeInteger(price) || price < 0) {
            throw new LedgerError('DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION', `the mark of ${symbol} is not a price: ${String(price)}`, { eventId: event.eventId });
          }
          state.marks.set(symbol, price);
        }
        break;
      }
      case 'build_phase_completed': {
        break;
      }
      case 'fundamental_exit_signal': {
        break;
      }
      default: {
        throw new LedgerError('DLV3_LEDGER_ILLEGAL_TRANSITION', `unknown journal event type: ${String(event.type)}`, { eventId: event.eventId });
      }
    }
  }
  if (state.date !== '') closeDay(state.date);
  else closeDay('9999-12-31');

  // the contingent tax: what WOULD be charged if the unsold lots were disposed
  // at the window end. It is NOT deducted from the equity.
  let contingentDividendTaxFen = 0;
  for (const lot of state.lots.values()) {
    if (lot.quantity <= 0) continue;
    const disposal = dividendTaxOnDisposal([asAcquisitionLot(lot)], lot.quantity, state.date === '' ? '1970-01-01' : state.date);
    contingentDividendTaxFen = addFen(contingentDividendTaxFen, disposal.taxFen, 'the contingent dividend tax');
  }

  const bucketTotals = (['core', 'satellite'] as LedgerBucket[]).map((bucket) => {
    let quantity = 0;
    let costBasisFen = 0;
    let costBasisGrossFen = 0;
    let realizedFen = 0;
    let realizedGrossFen = 0;
    let feesFen = 0;
    let dividendReceivableFen = 0;
    let dividendCashFen = 0;
    let unrealizedFen = 0;
    for (const position of state.positions.values()) {
      if (position.bucket !== bucket) continue;
      quantity += position.quantity;
      costBasisFen = addFen(costBasisFen, position.costBasisFen, 'the bucket total');
      costBasisGrossFen = addFen(costBasisGrossFen, position.costBasisGrossFen, 'the bucket total');
      realizedFen = addFen(realizedFen, position.realizedFen, 'the bucket total');
      realizedGrossFen = addFen(realizedGrossFen, position.realizedGrossFen, 'the bucket total');
      feesFen = addFen(feesFen, position.feesFen, 'the bucket total');
      dividendReceivableFen = addFen(dividendReceivableFen, position.dividendReceivableFen, 'the bucket total');
      dividendCashFen = addFen(dividendCashFen, position.dividendCashFen, 'the bucket total');
      const price = state.marks.get(position.symbol) ?? 0;
      unrealizedFen = addFen(unrealizedFen, Math.round(position.quantity * price) - position.costBasisGrossFen, 'the bucket total');
    }
    return {
      bucket, quantity, costBasisFen, costBasisGrossFen, realizedFen, realizedGrossFen, feesFen,
      dividendReceivableFen, dividendCashFen, unrealizedFen,
    };
  });

  return {
    rows,
    final: state,
    bucketTotals,
    journalHash: createHash('sha256').update(canonicalJson(events)).digest('hex'),
    eventCount: events.length,
    maxConservationErrorFen: state.maxConservationErrorFen,
    contingentDividendTaxFen,
    chargedDividendTaxFen: feeBreakdown.dividendTaxFen,
    dividendCashFen: state.dividendCashFen,
    feeBreakdown,
    closedTrades,
  };
}
