#!/usr/bin/env node
/**
 * DLV3-311 — the Gate 5 INDEPENDENT verifier (corrective R2).
 *
 * The verifier recomputes the portfolio from the journal, the fixture and the
 * FROZEN PROTOCOL, WITHOUT calling the production reducer, the ledger, the
 * fill model, the cost model, the build/exit machine or the core/satellite
 * machine. It re-implements the money rule, the fee rule, the corporate-action
 * lifecycle, the sleeve split, the timing rules and the conservation proof,
 * and it compares its own numbers with the published evidence.
 *
 * The mutation suite injects exactly one fault per mutation and the verifier
 * has to notice it with the expected check. The APPLICABILITY DENOMINATOR is
 * frozen: a mutation that does not apply to a fixture is counted in its own
 * declared denominator and NEVER in the passed count.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const ROOT = resolve(arg('root'));
const GOLD = join(ROOT, 'gold');
const PROTOCOL_PATH = resolve(arg('protocol'));
const RUN_ID = arg('run-id');
const GATE4 = resolve(arg('gate4'));
const READ_ONLY = argv.includes('--read-only');


const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const sha256 = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
/** the canonical serialisation, re-implemented here on purpose */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};

// ---------------------------------------------------------------------------
// the frozen protocol: the ONLY source of the rules
// ---------------------------------------------------------------------------
interface Protocol {
  capital: { primary: { amount: number } };
  costModel: {
    commission: { feeRateBps: number; minCommissionCny: number };
    stampDuty: { appliesTo: string[]; assetClassSpecific: Record<string, { rateBps: number }>; fallbackRateBps: number };
    slippageBps: { baseline: number };
  };
  lotConstraints: Record<string, { lotSize: number }>;
  executionTiming: { maxUnfilledDelayBars: number };
  ledgerInvariants: { dailyInternalToleranceCny: number };
  coreSatellite: { coreWeightOfCompletedTarget: number; satelliteWeightOfCompletedTarget: number };
  build: { phases: Array<{ phase: string; targetWeightFraction: number }> };
}

const protocol = readJson<Protocol>(PROTOCOL_PATH);
const COMMISSION_BPS = protocol.costModel.commission.feeRateBps;
const COMMISSION_MIN_FEN = Math.round(protocol.costModel.commission.minCommissionCny * 100);
const DUTY_BPS = protocol.costModel.stampDuty.assetClassSpecific['cn_stock_a_share']?.rateBps ?? protocol.costModel.stampDuty.fallbackRateBps;
const DUTY_ON_SELL_ONLY = protocol.costModel.stampDuty.appliesTo.includes('sell') && !protocol.costModel.stampDuty.appliesTo.includes('buy');
const LOT_SIZE = protocol.lotConstraints['cn_stock_a_share']?.lotSize ?? 100;
const MAX_DELAY_BARS = protocol.executionTiming.maxUnfilledDelayBars;
const TOLERANCE = protocol.ledgerInvariants.dailyInternalToleranceCny;
const SLIPPAGE_BASELINE = protocol.costModel.slippageBps.baseline;
const CAPITAL_CNY = protocol.capital.primary.amount;
const CORE_WEIGHT = protocol.coreSatellite.coreWeightOfCompletedTarget;
const SATELLITE_WEIGHT = protocol.coreSatellite.satelliteWeightOfCompletedTarget;

// ---------------------------------------------------------------------------
// the verifier's own money rule: integer FEN, no float rounding
// ---------------------------------------------------------------------------
const toFen = (cny: number): number => Math.round(cny * 100 + Number.EPSILON);
const halfUp = (numerator: number, denominator: number): number => Math.floor((numerator + denominator / 2) / denominator);
const commissionFen = (grossFen: number): number => Math.max(COMMISSION_MIN_FEN, halfUp(grossFen * COMMISSION_BPS, 10000));
const dutyFen = (side: string, grossFen: number): number => (DUTY_ON_SELL_ONLY && side === 'sell' ? halfUp(grossFen * DUTY_BPS, 10000) : 0);

// ---------------------------------------------------------------------------
// the evidence shapes
// ---------------------------------------------------------------------------
interface JournalEvent {
  eventId: string;
  seq: number;
  date: string;
  type: string;
  symbol?: string;
  payload: Record<string, unknown>;
}

interface RawBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  amount: number;
}

interface Fixture {
  id: string;
  kind: string;
  symbols: string[];
  sessions: Array<{ date: string; isTradingDay: boolean; tradeState: string }>;
  tradeStates: Record<string, string>;
  bars: Record<string, RawBar[]>;
  actions: Array<{
    eventKey: string; symbol: string; kind: string; exDate: string; payDate: string;
    recordDate?: string; cashPerShare: number; bonusSharesPerShare: number;
  }>;
  weights: Record<string, number>;
  decisionDates: string[];
  initialCapitalCny: number;
  gateValues: Record<string, Record<string, Record<string, number>>>;
  hardFilterFailures: Record<string, Record<string, boolean>>;
  unverifiableActions: string[];
}

interface Finding {
  check: string;
  detail: string;
  context?: Record<string, unknown>;
}

interface Verification {
  findings: Finding[];
  rows: Array<Record<string, number | string>>;
  buckets: Array<Record<string, number | string | string[]>>;
  orders: Array<Record<string, unknown>>;
  fillCount: number;
  maxConservationErrorCny: number;
  journalHash: string;
  exitStates: Array<Record<string, unknown>>;
}

/** The canonical event rank, re-implemented here on purpose. */
const EVENT_RANK: Record<string, number> = {
  capital_contributed: 0,
  order_submitted: 1,
  fill_executed: 2,
  order_terminal: 3,
  fee_charged: 4,
  dividend_receivable_accrued: 5,
  dividend_receivable_settled: 6,
  stock_dividend_applied: 7,
  position_assigned: 8,
  mark_to_market: 9,
  build_phase_completed: 10,
  fundamental_exit_signal: 11,
};

// ---------------------------------------------------------------------------
// the independent replay
// ---------------------------------------------------------------------------
function verifyJournal(
  events: readonly JournalEvent[],
  fixture: Fixture,
  options: { capitalCny?: number; upstreamGates?: { decisions: Array<Record<string, unknown>> } } = {},
): Verification {
  const findings: Finding[] = [];
  const add = (check: string, detail: string, context?: Record<string, unknown>): void => {
    findings.push({ check, detail, ...(context ? { context } : {}) });
  };

  // ---- the journal itself
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.eventId)) add('DUPLICATE_EVENT_ID', `the event ${event.eventId} appears twice`, { eventId: event.eventId });
    seen.add(event.eventId);
  }
  const sorted = [...events].sort((a, b) => (
    a.date === b.date
      ? ((EVENT_RANK[a.type] ?? 99) === (EVENT_RANK[b.type] ?? 99)
        ? (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)
        : ((EVENT_RANK[a.type] ?? 99) < (EVENT_RANK[b.type] ?? 99) ? -1 : 1))
      : (a.date < b.date ? -1 : 1)
  ));
  for (let i = 0; i < events.length; i += 1) {
    if (events[i]!.eventId !== sorted[i]!.eventId) {
      add('EVENT_ORDER', `the event ${events[i]!.eventId} is not in the canonical order`, { index: i });
      break;
    }
  }

  // ---- the capital of the fixture must be the FROZEN capital
  const capital = options.capitalCny ?? fixture.initialCapitalCny;
  if (capital !== CAPITAL_CNY) {
    add('CAPITAL_MISMATCH', `the fixture uses ${capital} CNY, the frozen primary capital is ${CAPITAL_CNY} CNY`, { capital, frozen: CAPITAL_CNY });
  }

  // ---- the state
  let cashFen = 0;
  let contributionFen = 0;
  let receivableFen = 0;
  let dividendCashFen = 0;
  let feesFen = 0;
  let realizedFen = 0;
  interface Sleeve {
    symbol: string;
    bucket: string;
    quantity: number;
    costFen: number;
    feesFen: number;
    realizedFen: number;
    receivableFen: number;
    dividendCashFen: number;
  }
  const sleeves = new Map<string, Sleeve>();
  interface Order {
    orderId: string;
    symbol: string;
    side: string;
    quantity: number;
    bucket: string;
    state: string;
    intent: string;
    decisionDate: string;
    submittedDate: string;
    terminalDate?: string;
  }
  const orders = new Map<string, Order>();
  const fills = new Map<string, { side: string; symbol: string; bucket: string; quantity: number; grossFen: number; commissionFen: number; dutyFen: number; executionDate: string }>();
  const marks = new Map<string, number>();
  const rows: Array<Record<string, number | string>> = [];
  const exitSignals = new Map<string, { failureDates: string[]; firstFailDate?: string; confirmFailDate?: string }>();

  const sleeveOf = (symbol: string, bucket: string): Sleeve => {
    const key = `${symbol}|${bucket}`;
    let s = sleeves.get(key);
    if (!s) {
      s = { symbol, bucket, quantity: 0, costFen: 0, feesFen: 0, realizedFen: 0, receivableFen: 0, dividendCashFen: 0 };
      sleeves.set(key, s);
    }
    return s;
  };

  let currentDate = '';
  const closeDay = (date: string): void => {
    if (date === '' || date === currentDate) return;
    let marketValueFen = 0;
    let unrealisedFen = 0;
    for (const s of sleeves.values()) {
      const priceFen = toFen(marks.get(s.symbol) ?? 0);
      marketValueFen += s.quantity * priceFen;
      unrealisedFen += s.quantity * priceFen - s.costFen;
    }
    const routeA = cashFen + marketValueFen + receivableFen;
    const routeB = contributionFen + realizedFen + unrealisedFen + receivableFen + dividendCashFen;
    const error = Math.abs(routeA - routeB);
    if (error / 100 > TOLERANCE + 1e-9) {
      add('EQUITY_MISMATCH', `the equity of ${date} does not close: ${routeA / 100} against ${routeB / 100}`, { date, routeA: routeA / 100, routeB: routeB / 100 });
    }
    if (cashFen < 0) add('CASH_MISMATCH', `the cash of ${date} is negative: ${cashFen / 100}`, { date });
    for (const s of sleeves.values()) {
      if (s.quantity < 0) add('QUANTITY_MISMATCH', `the position ${s.symbol}|${s.bucket} is negative on ${date}: ${s.quantity}`, { date, symbol: s.symbol, bucket: s.bucket });
    }
    rows.push({
      date,
      cashCny: cashFen / 100,
      securityMarketValueCny: marketValueFen / 100,
      dividendReceivableCny: receivableFen / 100,
      totalEquityCny: routeA / 100,
      profitPathEquityCny: routeB / 100,
      conservationErrorCny: error / 100,
      positions: sleeves.size,
      feesCny: feesFen / 100,
      realizedPnlCny: realizedFen / 100,
    });
    currentDate = date;
  };

  for (const event of events) {
    closeDay(event.date);
    switch (event.type) {
      case 'capital_contributed': {
        const amountFen = toFen(Number(event.payload['amountCny']));
        if (Math.abs(Number(event.payload['amountCny']) * 100 - Math.round(Number(event.payload['amountCny']) * 100)) > 1e-6) {
          add('CONTRIBUTION_MISMATCH', `the contribution of ${event.eventId} is not a whole number of fen`, { eventId: event.eventId });
        }
        cashFen += amountFen;
        contributionFen += amountFen;
        break;
      }
      case 'order_submitted': {
        const orderId = String(event.payload['orderId']);
        if (orders.has(orderId)) {
          add('DUPLICATE_ORDER', `the order ${orderId} was submitted twice`, { orderId });
          break;
        }
        orders.set(orderId, {
          orderId,
          symbol: String(event.payload['symbol']),
          side: String(event.payload['side']),
          quantity: Number(event.payload['quantity']),
          bucket: String(event.payload['bucket']),
          state: 'pending',
          intent: String(event.payload['intent'] ?? ''),
          decisionDate: String(event.payload['decisionDate']),
          submittedDate: event.date,
        });
        break;
      }
      case 'order_terminal': {
        const orderId = String(event.payload['orderId']);
        const order = orders.get(orderId);
        if (!order) {
          add('FILL_BEFORE_ORDER', `the order ${orderId} reached a terminal state without being submitted`, { orderId });
          break;
        }
        if (order.state !== 'pending') {
          add('ILLEGAL_ORDER_TRANSITION', `the order ${orderId} was already ${order.state}`, { orderId, state: order.state });
          break;
        }
        const next = String(event.payload['state']);
        if (!['filled', 'expired', 'blocked', 'cancelled'].includes(next)) {
          add('ILLEGAL_ORDER_TRANSITION', `the order ${orderId} reached the unknown state ${next}`, { orderId, state: next });
          break;
        }
        order.state = next;
        order.terminalDate = event.date;
        break;
      }
      case 'fill_executed': {
        const orderId = String(event.payload['orderId']);
        const order = orders.get(orderId);
        if (!order) {
          add('FILL_BEFORE_ORDER', `the fill of ${orderId} has no order`, { orderId });
          break;
        }
        if (order.state !== 'pending') {
          add('ILLEGAL_ORDER_TRANSITION', `the order ${orderId} was filled while it was ${order.state}`, { orderId, state: order.state });
          break;
        }
        const symbol = order.symbol;
        const bucket = String(event.payload['bucket'] ?? order.bucket);
        if (bucket !== order.bucket) {
          add('BUCKET_MISMATCH', `the fill of ${orderId} is in the ${bucket} sleeve but the order is in the ${order.bucket} sleeve`, { orderId });
        }
        if (event.date <= order.decisionDate) {
          add('SAME_BAR_EXECUTION', `the fill of ${orderId} happened on ${event.date}, not after its decision date ${order.decisionDate}`, { orderId });
        }
        // the fill price must be the RAW OPEN of the execution session
        const bar = (fixture.bars[symbol] ?? []).find((b) => b.date === event.date);
        if (!bar) {
          add('FILL_PRICE_MISMATCH', `the fill of ${orderId} has no raw bar for ${event.date}`, { orderId, date: event.date });
          break;
        }
        const price = Number(event.payload['price']);
        const barAdjustflag = (bar as unknown as { adjustflag?: number }).adjustflag;
        if (barAdjustflag !== undefined && barAdjustflag !== 3) {
          add('QFQ_OPEN_AS_RAW', `the raw bar of ${symbol} on ${event.date} carries adjustflag ${barAdjustflag}: an adjusted series may not stand in for a raw open`, { symbol, date: event.date, adjustflag: barAdjustflag });
        }
        if (Math.abs(price - bar.open) > 1e-9) {
          add('FILL_PRICE_MISMATCH', `the fill of ${orderId} was executed at ${price} but the raw open was ${bar.open}`, { orderId, price, open: bar.open });
        }
        if (bar.open === bar.close && bar.high === bar.low) {
          add('CLOSE_AS_OPEN', `the raw bar of ${symbol} on ${event.date} has open=close=high=low: a close may not stand in for an open`, { symbol, date: event.date });
        }
        const quantity = Number(event.payload['quantity']);
        const grossFen = toFen(quantity * price);
        if (grossFen !== toFen(Number(event.payload['grossCny']))) {
          add('FILL_GROSS_MISMATCH', `the gross of the fill of ${orderId} is ${String(event.payload['grossCny'])} but ${grossFen / 100} was expected`, { orderId });
        }
        const expectedCommission = commissionFen(grossFen);
        if (expectedCommission !== toFen(Number(event.payload['commissionCny']))) {
          add('FILL_COMMISSION_MISMATCH', `the commission of the fill of ${orderId} is ${String(event.payload['commissionCny'])} but ${expectedCommission / 100} was expected`, { orderId });
        }
        const expectedDuty = dutyFen(order.side, grossFen);
        if (expectedDuty !== toFen(Number(event.payload['stampDutyCny']))) {
          add('FILL_DUTY_MISMATCH', `the stamp duty of the fill of ${orderId} is ${String(event.payload['stampDutyCny'])} but ${expectedDuty / 100} was expected`, { orderId });
        }
        if (Number(event.payload['slippageBps'] ?? 0) !== SLIPPAGE_BASELINE) {
          add('SLIPPAGE_NOT_AT_BASELINE', `the fill of ${orderId} used a slippage of ${String(event.payload['slippageBps'])} instead of the baseline ${SLIPPAGE_BASELINE}`, { orderId });
        }
        if (order.side === 'buy' && quantity % LOT_SIZE !== 0) {
          add('FILL_QUANTITY_NOT_A_LOT', `the buy of ${orderId} is ${quantity} shares, which is not a whole number of ${LOT_SIZE}`, { orderId, quantity });
        }
        const sleeve = sleeveOf(symbol, bucket);
        if (order.side === 'buy') {
          const costFen = grossFen + expectedCommission + expectedDuty;
          if (costFen > cashFen) add('CASH_MISMATCH', `the buy of ${orderId} needs ${costFen / 100} but only ${cashFen / 100} is available`, { orderId });
          cashFen -= costFen;
          sleeve.quantity += quantity;
          sleeve.costFen += costFen;
          sleeve.feesFen += expectedCommission + expectedDuty;
        } else {
          if (quantity > sleeve.quantity) {
            add('QUANTITY_MISMATCH', `the sell of ${orderId} is ${quantity} but only ${sleeve.quantity} is held in the ${bucket} sleeve`, { orderId });
          }
          const released = sleeve.costFen > 0 ? halfUp(sleeve.costFen * quantity, sleeve.quantity) : 0;
          const proceeds = grossFen - expectedCommission - expectedDuty;
          cashFen += proceeds;
          sleeve.costFen -= released;
          sleeve.quantity -= quantity;
          sleeve.realizedFen += proceeds - released;
          sleeve.feesFen += expectedCommission + expectedDuty;
          realizedFen += proceeds - released;
        }
        feesFen += expectedCommission + expectedDuty;
        order.state = 'filled';
        order.terminalDate = event.date;
        fills.set(orderId, { side: order.side, symbol, bucket, quantity, grossFen, commissionFen: expectedCommission, dutyFen: expectedDuty, executionDate: event.date });
        break;
      }
      case 'fee_charged': {
        feesFen += toFen(Number(event.payload['amountCny']));
        break;
      }
      case 'dividend_receivable_accrued': {
        const netFen = toFen(Number(event.payload['netCny']));
        receivableFen += netFen;
        sleeveOf(String(event.symbol), String(event.payload['bucket'] ?? 'core')).receivableFen += netFen;
        break;
      }
      case 'dividend_receivable_settled': {
        const netFen = toFen(Number(event.payload['netCny']));
        const eventKey = String(event.payload['eventKey'] ?? '');
        const accrual = events.find((e) => e.type === 'dividend_receivable_accrued' && String(e.payload['eventKey'] ?? '') === eventKey);
        if (accrual && toFen(Number(accrual.payload['netCny'])) !== netFen) {
          add('SETTLEMENT_AMOUNT_MISMATCH', `the settlement of ${eventKey} pays ${netFen / 100} but ${toFen(Number(accrual.payload['netCny'])) / 100} was accrued`, { eventKey });
        }
        if (netFen > receivableFen) add('SETTLEMENT_WITHOUT_RECEIVABLE', `the settlement of ${netFen / 100} exceeds the receivable of ${receivableFen / 100}`, { eventId: event.eventId });
        receivableFen -= netFen;
        dividendCashFen += netFen;
        cashFen += netFen;
        const sleeve = sleeveOf(String(event.symbol), String(event.payload['bucket'] ?? 'core'));
        sleeve.receivableFen -= netFen;
        sleeve.dividendCashFen += netFen;
        break;
      }
      case 'stock_dividend_applied': {
        const bonus = Number(event.payload['bonusQuantity']);
        if (bonus <= 0) add('BONUS_MISMATCH', `the stock dividend of ${event.eventId} adds no shares`, { eventId: event.eventId });
        sleeveOf(String(event.symbol), String(event.payload['bucket'] ?? 'core')).quantity += bonus;
        break;
      }
      case 'position_assigned': {
        sleeveOf(String(event.symbol), String(event.payload['bucket']));
        break;
      }
      case 'build_phase_completed': {
        // the gate values of the decision must be the SEALED fixture values
        const publishedGates = event.payload['gateValues'] as Record<string, number> | undefined;
        const fixtureGates = fixture.gateValues?.[String(event.symbol)]?.[event.date];
        if (publishedGates && fixtureGates) {
          for (const [key, value] of Object.entries(publishedGates)) {
            const expectedValue = fixtureGates[key];
            if (expectedValue === undefined || Math.abs(Number(value) - expectedValue) > 1e-9) {
              add('GATE_VALUE_MISMATCH', `the build decision of ${String(event.symbol)} at ${event.date} claims ${key}=${String(value)}, the sealed fixture says ${String(expectedValue)}`, { symbol: event.symbol, date: event.date, key });
            }
          }
        }
        // the build decision must carry the cumulative fraction of the frozen
        // phases; a fraction that is not one of 40/70/100 is a defect
        const cumulative = Number(event.payload['cumulativeTargetFraction']);
        const allowed: number[] = [];
        let running = 0;
        for (const phase of protocol.build.phases) {
          running = Math.round((running + phase.targetWeightFraction) * 100) / 100;
          allowed.push(running);
        }
        if (!allowed.some((value) => Math.abs(value - cumulative) < 1e-9)) {
          add('BUILD_TARGET_MISMATCH', `the build phase of ${String(event.symbol)} at ${event.date} claims the cumulative target ${cumulative}, which is not one of ${allowed.join(', ')}`, { symbol: event.symbol, date: event.date, cumulative, allowed });
        }
        break;
      }
      case 'fundamental_exit_signal': {
        const symbol = String(event.symbol);
        const record = exitSignals.get(symbol) ?? { failureDates: [] };
        const kind = String(event.payload['kind'] ?? 'failure');
        if (kind === 'failure') {
          record.failureDates.push(event.date);
          record.firstFailDate = record.firstFailDate ?? event.date;
        } else {
          record.confirmFailDate = event.date;
        }
        exitSignals.set(symbol, record);
        break;
      }
      case 'mark_to_market': {
        const closes = (event.payload['closes'] ?? {}) as Record<string, number>;
        for (const [symbol, price] of Object.entries(closes)) {
          const bar = (fixture.bars[symbol] ?? []).find((b) => b.date === event.date);
          if (!bar) {
            add('MARK_MISMATCH', `the mark of ${symbol} on ${event.date} has no raw bar`, { symbol, date: event.date });
            continue;
          }
          if (Math.abs(price - bar.close) > 1e-9) {
            add('MARK_MISMATCH', `the mark of ${symbol} on ${event.date} is ${price} but the raw close is ${bar.close}`, { symbol, date: event.date });
          }
          marks.set(symbol, price);
        }
        break;
      }
      default:
        add('UNKNOWN_EVENT_TYPE', `the event type ${event.type} is not a known type`, { eventId: event.eventId });
    }
  }
  closeDay(events.at(-1)?.date ?? '');

  // ---- the corporate actions: the entitlement and the SLEEVE SPLIT
  const conflicting = new Set<string>();
  for (const symbol of new Set(fixture.actions.map((a) => a.symbol))) {
    const group = fixture.actions.filter((a) => a.symbol === symbol);
    for (const action of group) {
      const other = group.find((b) => b.eventKey !== action.eventKey && b.exDate === action.exDate);
      if (other && (other.cashPerShare !== action.cashPerShare || other.bonusSharesPerShare !== action.bonusSharesPerShare)) {
        conflicting.add(symbol);
      }
    }
  }
  for (const action of fixture.actions) {
    if (fixture.unverifiableActions.includes(action.eventKey)) continue;
    if (conflicting.has(action.symbol)) continue;
    const recordDate = action.recordDate ?? action.exDate;
    const held = holdingsAt(events, recordDate, action.symbol);
    if (held.total <= 0) continue;
    if (action.kind === 'cash_dividend') {
      const grossTotal = toFen(action.cashPerShare * held.total);
      const netTotal = grossTotal;
      const parts = splitEntitlement(grossTotal, held.sleeves);
      const applied = events.filter((e) => e.type === 'dividend_receivable_accrued' && e.symbol === action.symbol && e.date === action.exDate);
      const appliedTotal = applied.reduce((a, e) => a + toFen(Number(e.payload['netCny'])), 0);
      if (appliedTotal !== netTotal) {
        add('ENTITLEMENT_MISMATCH', `the dividend of ${action.symbol} on ${action.exDate} accrues ${appliedTotal / 100} but the entitlement is ${netTotal / 100}`, { eventKey: action.eventKey });
      }
      for (const part of parts) {
        const sleeve = applied.find((e) => e.payload['bucket'] === part.bucket);
        if (!sleeve) {
          add('SLEEVE_SPLIT_MISMATCH', `the dividend of ${action.symbol} has no accrual for the ${part.bucket} sleeve`, { eventKey: action.eventKey, bucket: part.bucket });
          continue;
        }
        if (toFen(Number(sleeve.payload['netCny'])) !== part.amount) {
          add('SLEEVE_SPLIT_MISMATCH', `the ${part.bucket} sleeve of ${action.symbol} accrues ${String(sleeve.payload['netCny'])} but the split gives ${part.amount / 100}`, { eventKey: action.eventKey, bucket: part.bucket });
        }
      }
    } else {
      const bonusTotal = Math.floor(action.bonusSharesPerShare * held.total);
      const parts = splitEntitlement(bonusTotal, held.sleeves);
      const applied = events.filter((e) => e.type === 'stock_dividend_applied' && e.symbol === action.symbol && e.date === action.exDate);
      const appliedTotal = applied.reduce((a, e) => a + Number(e.payload['bonusQuantity']), 0);
      if (appliedTotal !== bonusTotal) {
        add('ENTITLEMENT_MISMATCH', `the bonus of ${action.symbol} on ${action.exDate} applies ${appliedTotal} shares but the entitlement is ${bonusTotal}`, { eventKey: action.eventKey });
      }
      for (const part of parts) {
        if (part.amount === 0) continue;
        const sleeve = applied.find((e) => e.payload['bucket'] === part.bucket);
        if (!sleeve) {
          add('BONUS_MISMATCH', `the bonus of ${action.symbol} has no application for the ${part.bucket} sleeve`, { eventKey: action.eventKey, bucket: part.bucket });
        } else if (Number(sleeve.payload['bonusQuantity']) !== part.amount) {
          add('BONUS_MISMATCH', `the ${part.bucket} sleeve of ${action.symbol} receives ${String(sleeve.payload['bonusQuantity'])} bonus shares but the split gives ${part.amount}`, { eventKey: action.eventKey, bucket: part.bucket });
        }
      }
    }
  }

  // ---- the exits: the state must be DERIVED from the fills
  // a BUY for a symbol whose exit is active is a violation
  for (const event of events) {
    if (event.type !== 'fill_executed') continue;
    const order = orders.get(String(event.payload['orderId']));
    if (!order || order.side !== 'buy') continue;
    const signal = exitSignals.get(order.symbol);
    if (!signal || signal.confirmFailDate === undefined) continue;
    if (event.date <= signal.confirmFailDate) continue;
    add('EXIT_REBUY', `the buy of ${order.symbol} filled on ${event.date} while its fundamental exit is active`, { symbol: order.symbol, date: event.date });
  }

  const exitStates: Array<Record<string, unknown>> = [];
  for (const [symbol, record] of exitSignals) {
    const exitOrders = [...orders.values()].filter((o) => o.intent === 'fundamental_exit' && o.symbol === symbol);
    const filled = exitOrders.filter((o) => o.state === 'filled').map((o) => o.orderId);
    const pending = exitOrders.filter((o) => o.state === 'pending').map((o) => o.orderId);
    const remaining = [...sleeves.values()].filter((s) => s.symbol === symbol).reduce((a, s) => a + s.quantity, 0);
    let state: string;
    if (record.confirmFailDate === undefined) state = record.failureDates.length >= 2 ? 'confirmed_fail' : 'first_fail';
    else if (pending.length > 0) state = 'exiting';
    else if (filled.length === exitOrders.length && exitOrders.length > 0 && remaining === 0) state = 'filled';
    else state = 'terminated';
    for (const event of events) {
      if (event.type !== 'fundamental_exit_signal' || event.symbol !== symbol) continue;
      const claim = event.payload['state'];
      if (claim === undefined) continue;
      const kind = String(event.payload['kind'] ?? 'failure');
      // a failure signal may never claim a filled exit: the state is DERIVED
      const expectedClaim = kind === 'failure' ? 'first_fail' : state;
      if (String(claim) !== expectedClaim) {
        add('EXIT_STATE_MISMATCH', `the exit signal of ${symbol} at ${event.date} claims the state ${String(claim)}, the derived state is ${expectedClaim}`, { symbol, date: event.date, claim: String(claim), derived: expectedClaim });
      }
    }
    exitStates.push({
      symbol,
      state,
      failureDates: record.failureDates,
      firstFailDate: record.firstFailDate,
      confirmFailDate: record.confirmFailDate,
      orderIds: exitOrders.map((o) => o.orderId),
      filledOrderIds: filled,
      pendingOrderIds: pending,
      remainingQuantity: remaining,
    });
  }

  // ---- the symbol-set bisection: every symbol that actually enters the
  //      portfolio has a CORE sleeve. A selected name whose build gates never
  //      pass is not a position and must not be invented merely for coverage.
  //      The protocol splits the COMPLETED TARGET of each symbol into a core
  //      and a satellite sleeve; it never partitions the selected names.
  for (const symbol of Object.keys(fixture.weights ?? {})) {
    const weight = fixture.weights[symbol]!;
    if (!(weight > 0)) continue;
    let coreSeen = false;
    let satelliteSeen = false;
    for (const event of events) {
      if (event.symbol !== symbol) continue;
      if (event.type === 'fill_executed') {
        const bucket = String(event.payload['bucket'] ?? 'core');
        if (bucket === 'core') coreSeen = true;
        else satelliteSeen = true;
      }
    }
    if ((coreSeen || satelliteSeen) && !coreSeen) {
      add('SYMBOL_SET_BISECTION', `the selected symbol ${symbol} has no CORE sleeve: the selected names may not be partitioned into two groups`, { symbol });
    }
    void satelliteSeen;
  }

  // ---- the sub-ledgers, computed independently
  const buckets = ['core', 'satellite'].map((bucket) => {
    let quantity = 0;
    let costFen = 0;
    let fees = 0;
    let realized = 0;
    let receivable = 0;
    let dividendCash = 0;
    let cashAttributedFen = 0;
    const symbols: string[] = [];
    for (const s of sleeves.values()) {
      if (s.bucket !== bucket) continue;
      quantity += s.quantity;
      costFen += s.costFen;
      fees += s.feesFen;
      realized += s.realizedFen;
      receivable += s.receivableFen;
      dividendCash += s.dividendCashFen;
      if (s.quantity !== 0 || s.costFen !== 0) symbols.push(s.symbol);
    }
    for (const fill of fills.values()) {
      if (fill.bucket !== bucket) continue;
      cashAttributedFen += fill.side === 'buy'
        ? -(fill.grossFen + fill.commissionFen + fill.dutyFen)
        : (fill.grossFen - fill.commissionFen - fill.dutyFen);
    }
    return {
      bucket,
      cashAttributedCny: cashAttributedFen / 100,
      quantity,
      costBasisTotal: costFen / 100,
      feesCny: fees / 100,
      realizedPnlCny: realized / 100,
      dividendReceivableCny: receivable / 100,
      dividendCashCny: dividendCash / 100,
      symbols: symbols.sort(),
    };
  });

  const attributed = buckets.reduce((a, b) => a + toFen(Number(b.cashAttributedCny)), 0);
  if (Math.abs(attributed - (cashFen - contributionFen - dividendCashFen)) > 1) {
    add('SUB_LEDGER_MISMATCH', `the attributed cash ${attributed / 100} does not close onto the general cash`, {});
  }

  // ---- the build orders: the target must be the completed target times the
  //      cumulative fraction of the COMPLETED phases
  for (const event of events) {
    if (event.type !== 'order_submitted') continue;
    if (String(event.payload['intent']) !== 'build_phase') continue;
    const symbol = String(event.symbol);
    const weight = fixture.weights[symbol];
    if (weight === undefined) continue;
    const completedTarget = Math.round(weight * capital * 100) / 100;
    const coreTarget = Math.round(completedTarget * CORE_WEIGHT * 100) / 100;
    const decision = events.find((e) => e.type === 'build_phase_completed' && e.symbol === symbol && e.date === event.date);
    if (!decision) {
      add('BUILD_TARGET_MISMATCH', `the build order of ${symbol} at ${event.date} has no build decision in the journal`, { symbol, date: event.date });
      continue;
    }
    const cumulative = Number(decision.payload['cumulativeTargetFraction']);
    const expectedTarget = Math.round(coreTarget * cumulative * 100) / 100;
    const bar = (fixture.bars[symbol] ?? []).find((b) => b.date === event.date);
    if (!bar) continue;
    const desired = bar.open > 0 ? Math.floor(expectedTarget / bar.open / LOT_SIZE) * LOT_SIZE : 0;
    const quantity = Number(event.payload['quantity']);
    const side = String(event.payload['side']);
    // the order is the DELTA towards the target: the sleeve already holds a
    // part of it
    const held = sleeveHeldAt(events, event.date, symbol, 'core');
    const room = side === 'buy' ? desired - held : held - desired;
    if (quantity > Math.max(0, room) + 0.5) {
      add('BUILD_TARGET_MISMATCH', `the build order of ${symbol} at ${event.date} ${side}s ${quantity} shares but the ${cumulative} target of ${expectedTarget} CNY (the target quantity ${desired}, the held ${held}) allows ${Math.max(0, room)}`, { symbol, date: event.date, cumulative, expectedTarget, desired, held, quantity });
    }
  }

  let maxError = 0;
  for (const row of rows) maxError = Math.max(maxError, Number(row['conservationErrorCny']));

  return {
    findings,
    rows,
    buckets,
    orders: [...orders.values()].map((o) => ({ ...o })),
    fillCount: fills.size,
    maxConservationErrorCny: maxError,
    journalHash: sha256(canonical(events)),
    exitStates,
  };
}

/** The quantity of ONE sleeve at the close of a date, re-derived. */
function sleeveHeldAt(events: readonly JournalEvent[], date: string, symbol: string, bucket: string): number {
  let quantity = 0;
  const orderSides = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'order_submitted') orderSides.set(String(event.payload['orderId']), String(event.payload['side']));
    if (event.type !== 'fill_executed' || event.symbol !== symbol) continue;
    if (event.date > date) break;
    if (String(event.payload['bucket'] ?? 'core') !== bucket) continue;
    const side = orderSides.get(String(event.payload['orderId'])) ?? 'buy';
    quantity += side === 'sell' ? -Number(event.payload['quantity']) : Number(event.payload['quantity']);
  }
  return quantity;
}

/** The holdings of a symbol at the close of a date, re-derived. */
function holdingsAt(events: readonly JournalEvent[], date: string, symbol: string): { total: number; sleeves: Array<{ bucket: string; quantity: number }> } {
  const quantities = new Map<string, number>();
  for (const event of events) {
    if (event.date > date) break;
    if (event.symbol !== symbol) continue;
    if (event.type === 'fill_executed') {
      const bucket = String(event.payload['bucket'] ?? 'core');
      const side = String(event.payload['side'] ?? 'buy');
      const quantity = Number(event.payload['quantity']);
      quantities.set(bucket, (quantities.get(bucket) ?? 0) + (side === 'sell' ? -quantity : quantity));
    } else if (event.type === 'stock_dividend_applied') {
      const bucket = String(event.payload['bucket'] ?? 'core');
      quantities.set(bucket, (quantities.get(bucket) ?? 0) + Number(event.payload['bonusQuantity']));
    }
  }
  const sleeves = [...quantities.entries()].map(([bucket, quantity]) => ({ bucket, quantity })).filter((s) => s.quantity > 0);
  return { total: sleeves.reduce((a, s) => a + s.quantity, 0), sleeves };
}

/** The entitlement split, re-implemented here on purpose. */
function splitEntitlement(totalAmount: number, sleeves: ReadonlyArray<{ bucket: string; quantity: number }>): Array<{ bucket: string; quantity: number; amount: number }> {
  const held = sleeves.filter((s) => s.quantity > 0);
  if (held.length === 0) return [];
  const totalQuantity = held.reduce((a, s) => a + s.quantity, 0);
  const order: Record<string, number> = { core: 0, satellite: 1 };
  const parts = held.map((s) => ({ bucket: s.bucket, quantity: s.quantity, amount: Math.floor((totalAmount * s.quantity) / totalQuantity) }));
  let remainder = totalAmount - parts.reduce((a, p) => a + p.amount, 0);
  const sorted = [...parts].sort((a, b) => (b.quantity - a.quantity) || (order[a.bucket]! - order[b.bucket]!));
  let index = 0;
  while (remainder > 0 && sorted.length > 0) {
    sorted[index % sorted.length]!.amount += 1;
    remainder -= 1;
    index += 1;
  }
  return parts.sort((a, b) => order[a.bucket]! - order[b.bucket]!);
}

/**
 * Compare the independent recomputation with the PUBLISHED evidence.
 *
 * The mutation suite uses the SAME comparison: a mutation that only shows up
 * against the published evidence (a merged sleeve, a missing fill) has to be
 * noticed here as well.
 */
function compareWithPublished(
  verification: Verification,
  published: {
    daily?: { rows: Array<Record<string, number | string>> };
    sub?: { totals: { buckets: Array<Record<string, unknown>> } };
    orders?: { orderStates: Record<string, number>; fillCount: number };
    exits?: Array<Record<string, unknown>>;
  },
): Finding[] {
  const findings: Finding[] = [];
  const add = (check: string, detail: string): void => { findings.push({ check, detail }); };

  if (!published.daily) add('MISSING_DAILY_LEDGER', 'the candidate has no daily ledger');
  else if (published.daily.rows.length !== verification.rows.length) {
    add('DAILY_ROW_MISMATCH', `the daily ledger has ${published.daily.rows.length} rows, the verifier has ${verification.rows.length}`);
  } else {
    for (let i = 0; i < verification.rows.length; i += 1) {
      const mine = verification.rows[i]!;
      const theirs = published.daily.rows[i]!;
      for (const field of ['date', 'cashCny', 'securityMarketValueCny', 'dividendReceivableCny', 'totalEquityCny', 'positions', 'feesCny', 'realizedPnlCny']) {
        const a = mine[field];
        const b = theirs[field];
        if (typeof a === 'number' && typeof b === 'number') {
          if (Math.abs(a - b) > TOLERANCE + 1e-9) add('DAILY_ROW_MISMATCH', `the ${field} of ${String(mine['date'])} is ${b}, the verifier says ${a}`);
        } else if (a !== b) {
          add('DAILY_ROW_MISMATCH', `the ${field} of ${String(mine['date'])} is ${String(b)}, the verifier says ${String(a)}`);
        }
      }
    }
  }

  if (!published.sub) add('MISSING_SUB_LEDGER', 'the candidate has no sub-ledger');
  else {
    for (const bucket of verification.buckets) {
      const theirs = published.sub.totals.buckets.find((b) => b['bucket'] === bucket.bucket);
      if (!theirs) {
        add('SUB_LEDGER_MISMATCH', `the ${bucket.bucket} sleeve is missing`);
        continue;
      }
      for (const field of ['cashAttributedCny', 'quantity', 'costBasisTotal', 'feesCny', 'realizedPnlCny', 'dividendReceivableCny']) {
        const a = Number(bucket[field]);
        const b = Number(theirs[field]);
        if (Math.abs(a - b) > TOLERANCE + 1e-9) add('SUB_LEDGER_MISMATCH', `the ${field} of the ${bucket.bucket} sleeve is ${b}, the verifier says ${a}`);
      }
    }
  }

  if (!published.orders) add('MISSING_ORDER_STATES', 'the candidate has no order states');
  else {
    const mine: Record<string, number> = {};
    for (const order of verification.orders) mine[String(order['state'])] = (mine[String(order['state'])] ?? 0) + 1;
    const keys = [...new Set([...Object.keys(mine), ...Object.keys(published.orders.orderStates)])].sort();
    for (const key of keys) {
      if ((mine[key] ?? 0) !== (published.orders.orderStates[key] ?? 0)) add('ORDER_STATE_MISMATCH', `the ${key} orders are ${published.orders.orderStates[key] ?? 0}, the verifier says ${mine[key] ?? 0}`);
    }
    if (verification.fillCount !== published.orders.fillCount) add('FILL_COUNT_MISMATCH', `the fills are ${published.orders.fillCount}, the verifier says ${verification.fillCount}`);
  }

  for (const mine of verification.exitStates) {
    const theirs = published.exits?.find((e) => e['symbol'] === mine['symbol']);
    if (!theirs) {
      add('EXIT_STATE_MISMATCH', `the exit of ${String(mine['symbol'])} is missing from the evidence`);
      continue;
    }
    if (theirs['state'] !== mine['state']) add('EXIT_STATE_MISMATCH', `the exit of ${String(mine['symbol'])} is ${String(theirs['state'])}, the verifier derives ${String(mine['state'])}`);
    if (Number(theirs['remainingQuantity']) !== Number(mine['remainingQuantity'])) add('EXIT_STATE_MISMATCH', `the remaining quantity of ${String(mine['symbol'])} is ${String(theirs['remainingQuantity'])}, the verifier says ${String(mine['remainingQuantity'])}`);
  }
  return findings;
}

/** Read a JSON file, or undefined when it is missing or broken. */
function readJsonSafe(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

/**
 * The INDEPENDENT replay of an accepted score vector.
 *
 * The verifier re-implements the input adapter and the score arithmetic
 * itself: it never calls the production gate adapter. The `null` input means
 * "NOT AVAILABLE" and is passed as `undefined`; the payout ratio stays a
 * percent, exactly as the accepted input publishes it.
 */
function independentReplay(vector: Record<string, unknown>): {
  dividendQualityScore: number;
  valuationScore: number;
  lowVolScore: number;
  timingScore: number;
} {
  const inputs = (vector['inputs'] ?? {}) as Record<string, unknown>;
  // a NULL input means "NOT AVAILABLE"; a STRING input stays a string (the
  // industry is a name, not a number)
  const absent = <T>(value: unknown): T | undefined => {
    if (value === null || value === undefined) return undefined;
    return value as T;
  };
  const absentNumber = (value: unknown): number | undefined => {
    if (value === null || value === undefined) return undefined;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const clamp = (value: number, min = 0, max = 100): number => Math.max(min, Math.min(max, value));
  const weighted = (parts: Array<[number | undefined, number]>): number => {
    let sum = 0;
    let weight = 0;
    for (const [value, partWeight] of parts) {
      if (value === undefined) continue;
      sum += value * partWeight;
      weight += partWeight;
    }
    return weight > 0 ? Math.round((sum / weight) * 100) / 100 || 0 : 0;
  };
  const percentile = (value: number | undefined, low: number, high: number): number | undefined => (
    value === undefined ? undefined : clamp(((value - low) / (high - low)) * 100)
  );
  const payoutSafety = (payoutRatio: number | undefined, industry: string | undefined): number | undefined => {
    if (payoutRatio === undefined) return undefined;
    const mature = /银行|保险|公用|高速|电力|水务|燃气|货币金融/.test(industry || '');
    const upper = mature ? 90 : 80;
    if (payoutRatio < 0 || payoutRatio > 100) return 0;
    if (payoutRatio >= 35 && payoutRatio <= 65) return 100;
    if (payoutRatio >= 20 && payoutRatio < 35) return 70 + ((payoutRatio - 20) / 15) * 30;
    if (payoutRatio > 65 && payoutRatio <= upper) return 100 - ((payoutRatio - 65) / Math.max(upper - 65, 1)) * 40;
    return 0;
  };
  const history = (inputs['history'] ?? []) as Array<{ date?: string; close?: number | null }>;
  const closes = history.map((h) => (typeof h.close === 'number' && Number.isFinite(h.close) && h.close > 0 ? h.close : undefined)).filter((c): c is number => c !== undefined);
  const price = absentNumber(inputs['price']) ?? closes.at(-1);
  const ttm = absentNumber(inputs['ttmDividendPerShare']);
  const ttmYield = price !== undefined && ttm !== undefined ? Math.round(((ttm / price) * 100) * 100) / 100 : undefined;
  const dividendPercentile = percentile(ttmYield, 1, 7);
  const records = (inputs['dividendRecords'] ?? []) as Array<{ year: number; dividendPerShare: number }>;
  const positive = records.filter((r) => Number.isFinite(r.year) && Number.isFinite(r.dividendPerShare) && r.dividendPerShare > 0);
  const recent = positive.slice(-3);
  const avgYield = price !== undefined && recent.length > 0
    ? Math.round((((recent.reduce((a, r) => a + r.dividendPerShare, 0) / recent.length) / price) * 100) * 100) / 100
    : undefined;
  const consecutiveYears = new Set(positive.map((r) => r.year)).size;
  const dpsGrowth = (() => {
    const first = recent[0]?.dividendPerShare;
    const last = recent.at(-1)?.dividendPerShare;
    return first && last ? Math.round((((last - first) / first) * 100) * 100) / 100 : undefined;
  })();
  void weighted([
    [ttmYield === undefined ? undefined : clamp(((ttmYield - 4) / (8 - 4)) * 100), 0.45],
    [avgYield === undefined ? undefined : clamp(((avgYield - 3.5) / (7 - 3.5)) * 100), 0.25],
    [clamp((consecutiveYears / 10) * 100), 0.15],
    [percentile(dpsGrowth, -20, 20), 0.1],
    [records.length >= 3 ? 80 : records.length ? 45 : 0, 0.05],
  ]);
  const industry = absent<string>(inputs['industry']);
  const payoutRatio = absentNumber(inputs['payoutRatio']);
  const payoutSafetyScore = payoutSafety(payoutRatio, industry);
  const financial = /银行|保险|货币金融|证券/.test(industry || '');
  const ocf = absentNumber(inputs['operatingCashFlowToNetProfit']);
  const cashflowCoverage = ocf === undefined ? (financial ? 70 : undefined) : clamp(((ocf - 0.8) / (1.5 - 0.8)) * 100);
  const dividendQualityScore = weighted([
    [payoutSafetyScore, 0.25],
    [cashflowCoverage, 0.25],
    [percentile(absentNumber(inputs['profitGrowth3y']), -30, 30), 0.2],
    [absentNumber(inputs['debtToAsset']) === undefined ? undefined : clamp(100 - (absentNumber(inputs['debtToAsset']) as number)), 0.15],
    [percentile(absentNumber(inputs['roe']), 0, 20), 0.15],
  ]);
  const valuationScore = weighted([
    [dividendPercentile, 0.4],
    [absentNumber(inputs['pb']) === undefined ? undefined : clamp(100 - ((absentNumber(inputs['pb']) as number) - 0.5) / 5 * 100), 0.2],
    [absentNumber(inputs['pe']) === undefined ? undefined : clamp(100 - ((absentNumber(inputs['pe']) as number) - 5) / 45 * 100), 0.15],
    [absentNumber(inputs['industryDividendYieldPercentile']), 0.15],
    [payoutSafetyScore, 0.1],
  ]);
  const lowVolScore = absentNumber(inputs['lowVolScore']) ?? 0;
  const drawdown = Number(((vector['metrics'] ?? {}) as Record<string, unknown>)['drawdownFrom250dHigh'] ?? NaN);
  const lowZoneScore = weighted([
    [dividendPercentile, 0.35],
    [valuationScore, 0.25],
    [Number.isFinite(drawdown) ? clamp((drawdown / 25) * 100) : undefined, 0.2],
    [lowVolScore, 0.2],
  ]);
  const timingScore = lowZoneScore;
  return { dividendQualityScore, valuationScore, lowVolScore, timingScore };
}

/**
 * The held-or-pending identities at a decision instant, re-derived from the
 * journal: the positions with a quantity and the orders that are still
 * pending.
 */
function heldIdentitiesAt(events: readonly JournalEvent[], date: string): string[] {
  // the denominator is frozen BEFORE the events of the decision instant
  const cutoff = date;
  const quantities = new Map<string, number>();
  const pending = new Set<string>();
  const orderSides = new Map<string, string>();
  const orderSymbols = new Map<string, string>();
  for (const event of events) {
    if (event.date >= cutoff) break;
    if (event.type === 'order_submitted') {
      const orderId = String(event.payload['orderId']);
      orderSides.set(orderId, String(event.payload['side'] ?? 'buy'));
      orderSymbols.set(orderId, String(event.payload['symbol']));
      pending.add(String(event.payload['symbol']));
    } else if (event.type === 'order_terminal') {
      // the order reached a terminal state: it is no longer pending
      const symbol = orderSymbols.get(String(event.payload['orderId']));
      if (symbol) pending.delete(symbol);
    } else if (event.type === 'fill_executed') {
      const symbol = String(event.symbol);
      const side = orderSides.get(String(event.payload['orderId'])) ?? 'buy';
      const quantity = Number(event.payload['quantity']);
      quantities.set(symbol, (quantities.get(symbol) ?? 0) + (side === 'sell' ? -quantity : quantity));
      // a fill IS the terminal state of its order: it is no longer pending
      pending.delete(symbol);
    }
  }
  const out = new Set<string>();
  for (const [symbol, quantity] of quantities) if (quantity > 0) out.add(symbol);
  for (const symbol of pending) out.add(symbol);
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// the mutation suite
// ---------------------------------------------------------------------------
interface Mutation {
  id: string;
  /** the check that has to notice the mutation */
  expectedCheck: string;
  /** the denominator the mutation belongs to */
  denominator: 'always' | 'requires-stock-dividend' | 'requires-build-order' | 'requires-exit';
  apply: (events: JournalEvent[], fixture: Fixture, evidence: EvidenceSet) => { events: JournalEvent[]; fixture: Fixture; evidence?: Partial<EvidenceSet> };
}

/** The evidence the verifier reads besides the journal and the fixture. */
interface EvidenceSet {
  lifecycle?: unknown;
  acquisition?: unknown;
  upstreamGates?: unknown;
  binding?: unknown;
}

const MUTATIONS: Mutation[] = [
  {
    id: 'duplicate-event',
    expectedCheck: 'DUPLICATE_EVENT_ID',
    denominator: 'always',
    apply: (events, fixture) => ({ events: [...events, { ...events[0]! }], fixture }),
  },
  {
    id: 'fill-quantity',
    expectedCheck: 'FILL_QUANTITY_NOT_A_LOT',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, quantity: Number(e.payload['quantity']) + 50 } } : e)),
      fixture,
    }),
  },
  {
    id: 'fill-gross',
    expectedCheck: 'FILL_GROSS_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, grossCny: Number(e.payload['grossCny']) + 1 } } : e)),
      fixture,
    }),
  },
  {
    id: 'fill-commission',
    expectedCheck: 'FILL_COMMISSION_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, commissionCny: Number(e.payload['commissionCny']) + 1 } } : e)),
      fixture,
    }),
  },
  {
    id: 'fill-duty',
    expectedCheck: 'FILL_DUTY_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, stampDutyCny: Number(e.payload['stampDutyCny']) + 1 } } : e)),
      fixture,
    }),
  },
  {
    id: 'fill-price',
    expectedCheck: 'FILL_PRICE_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, price: Number(e.payload['price']) + 0.01 } } : e)),
      fixture,
    }),
  },
  {
    id: 'close-as-open',
    expectedCheck: 'CLOSE_AS_OPEN',
    denominator: 'always',
    apply: (events, fixture) => {
      const bars: Record<string, RawBar[]> = {};
      for (const [symbol, series] of Object.entries(fixture.bars)) {
        bars[symbol] = series.map((bar) => ({ ...bar, open: bar.close, high: bar.close, low: bar.close }));
      }
      return {
        events: events.map((e) => (e.type === 'fill_executed'
          ? { ...e, payload: { ...e.payload, price: (fixture.bars[String(e.symbol)] ?? []).find((b) => b.date === e.date)?.close ?? 0 } }
          : e)),
        fixture: { ...fixture, bars },
      };
    },
  },
  {
    id: 'fill-bucket',
    expectedCheck: 'BUCKET_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, payload: { ...e.payload, bucket: e.payload['bucket'] === 'core' ? 'satellite' : 'core' } } : e)),
      fixture,
    }),
  },
  {
    id: 'same-bar-fill',
    expectedCheck: 'SAME_BAR_EXECUTION',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'fill_executed' ? { ...e, date: String(e.payload['decisionDate']) } : e)),
      fixture,
    }),
  },
  {
    id: 'mark-price',
    expectedCheck: 'MARK_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'mark_to_market'
        ? { ...e, payload: { ...e.payload, closes: Object.fromEntries(Object.entries(e.payload['closes'] as Record<string, number>).map(([k, v]) => [k, v + 0.01])) } }
        : e)),
      fixture,
    }),
  },
  {
    id: 'contribution',
    expectedCheck: 'CONTRIBUTION_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'capital_contributed' ? { ...e, payload: { ...e.payload, amountCny: Number(e.payload['amountCny']) + 0.001 } } : e)),
      fixture,
    }),
  },
  {
    id: 'capital-300000-to-3000000',
    expectedCheck: 'CAPITAL_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({ events, fixture: { ...fixture, initialCapitalCny: 3000000 } }),
  },
  {
    id: 'symbol-only-position-key',
    expectedCheck: 'DAILY_ROW_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      // the sleeve quantities are merged into ONE position per symbol: the
      // quantity of the symbol is then wrong for every sleeve
      events: events.map((e) => {
        if (e.type !== 'fill_executed') return e;
        const payload = { ...e.payload, bucket: 'core' };
        return { ...e, payload, eventId: `${e.eventId}|core` };
      }),
      fixture,
    }),
  },
  {
    id: 'symbol-set-bisection',
    expectedCheck: 'SYMBOL_SET_BISECTION',
    denominator: 'always',
    apply: (events, fixture) => {
      // the selected names are PARTITIONED into a core group and a satellite
      // group: the core sleeve of a satellite-only name disappears
      const orderSides = new Map<string, string>();
      for (const event of events) {
        if (event.type === 'order_submitted') orderSides.set(String(event.payload['orderId']), String(event.payload['side']));
      }
      const dualSleeve = new Set<string>();
      for (const event of events) {
        if (event.type !== 'fill_executed') continue;
        const key = `${String(event.symbol)}|${String(event.payload['bucket'] ?? 'core')}`;
        if (dualSleeve.has(key)) continue;
        const twin = `${String(event.symbol)}|${String(event.payload['bucket'] ?? 'core') === 'core' ? 'satellite' : 'core'}`;
        dualSleeve.add(key);
        if (dualSleeve.has(twin)) dualSleeve.add(`${String(event.symbol)}|dual`);
      }
      const victim = [...dualSleeve].find((k) => k.endsWith('|dual'))?.split('|')[0];
      if (!victim) return { events, fixture };
      const removed = new Set<string>();
      for (const event of events) {
        if (event.type !== 'fill_executed') continue;
        if (String(event.symbol) !== victim) continue;
        if (String(event.payload['bucket'] ?? 'core') !== 'core') continue;
        removed.add(String(event.payload['orderId']));
      }
      return {
        events: events.filter((e) => !(e.type === 'fill_executed' && removed.has(String(e.payload['orderId'])))),
        fixture,
      };
    },
  },
  {
    id: 'first-phase-70',
    expectedCheck: 'BUILD_TARGET_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'build_phase_completed'
        ? { ...e, payload: { ...e.payload, cumulativeTargetFraction: 0.7 } }
        : e)),
      fixture,
    }),
  },
  {
    id: 'second-phase-100',
    expectedCheck: 'BUILD_TARGET_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'build_phase_completed' && e.payload['cumulativeTargetFraction'] === 0.7
        ? { ...e, payload: { ...e.payload, cumulativeTargetFraction: 1 } }
        : e)),
      fixture,
    }),
  },
  {
    id: 'cosmetic-exit',
    expectedCheck: 'EXIT_STATE_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      // the exit is CLAIMED to be filled at the first failed month, long
      // before its order exists
      events: events.map((e) => (e.type === 'fundamental_exit_signal' && e.payload['kind'] === 'failure'
        ? { ...e, payload: { ...e.payload, state: 'filled' } }
        : e)),
      fixture,
    }),
  },
  {
    id: 'buy-back-after-exit',
    expectedCheck: 'EXIT_REBUY',
    denominator: 'always',
    apply: (events, fixture) => {
      // a build BUY of an exited symbol FILLS after the exit was confirmed
      const exited = new Set<string>();
      for (const event of events) {
        if (event.type === 'fundamental_exit_signal' && event.payload['kind'] === 'confirmed') exited.add(String(event.symbol));
      }
      if (exited.size === 0) return { events, fixture };
      const symbol = [...exited][0]!;
      const order = events.find((e) => e.type === 'order_submitted' && e.symbol === symbol && e.payload['intent'] === 'build_phase' && e.payload['side'] === 'buy');
      if (!order) return { events, fixture };
      const payload = {
        orderId: String(order.payload['orderId']), quantity: Number(order.payload['quantity']), price: 10,
        grossCny: Number(order.payload['quantity']) * 10, commissionCny: 10, stampDutyCny: 0, slippageBps: 0,
        bucket: 'core', executionDate: '2024-12-30', decisionDate: String(order.payload['decisionDate']),
      };
      return {
        events: [...events, { ...order, type: 'fill_executed', date: '2024-12-30', payload }],
        fixture,
      };
    },
  },
  {
    id: 'hard-coded-gates',
    expectedCheck: 'GATE_VALUE_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'build_phase_completed'
        ? { ...e, payload: { ...e.payload, gateValues: { dividendYieldPercentile3y: 88, valuationScore: 76, dividendQualityScore: 82, lowVolScore: 71, lowZoneScore: 74 } } }
        : e)),
      fixture,
    }),
  },
  {
    id: 'settlement-amount',
    expectedCheck: 'SETTLEMENT_AMOUNT_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'dividend_receivable_settled' ? { ...e, payload: { ...e.payload, netCny: Number(e.payload['netCny']) + 1 } } : e)),
      fixture,
    }),
  },
  {
    id: 'bonus-quantity',
    expectedCheck: 'BONUS_MISMATCH',
    denominator: 'requires-stock-dividend',
    apply: (events, fixture) => ({
      events: events.map((e) => (e.type === 'stock_dividend_applied' ? { ...e, payload: { ...e.payload, bonusQuantity: Number(e.payload['bonusQuantity']) + 100 } } : e)),
      fixture,
    }),
  },
  {
    id: 'event-order',
    expectedCheck: 'EVENT_ORDER',
    denominator: 'always',
    apply: (events, fixture) => {
      const copy = [...events];
      if (copy.length > 2) {
        const tmp = copy[1]!;
        copy[1] = copy[2]!;
        copy[2] = tmp;
      }
      return { events: copy, fixture };
    },
  },
  {
    id: 'recomputation-mismatch-as-diagnostic',
    expectedCheck: 'GATE_REPLAY_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const gates = JSON.parse(JSON.stringify(evidence.upstreamGates)) as { decisions?: Array<Record<string, unknown>> };
      const decision = gates.decisions?.[0];
      if (decision) {
        const values = decision['values'] as Record<string, number>;
        decision['values'] = { ...values, dividendQualityScore: values.dividendQualityScore + 35 };
      }
      return { events, fixture, evidence: { upstreamGates: gates } };
    },
  },
  {
    id: 'payout-ratio-unit-flip',
    expectedCheck: 'GATE_REPLAY_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const gates = JSON.parse(JSON.stringify(evidence.upstreamGates)) as { decisions?: Array<Record<string, unknown>> };
      const decision = gates.decisions?.[0];
      if (decision) {
        const values = decision['values'] as Record<string, number>;
        // the unit flip: the payout ratio is read as a RATIO instead of a percent
        decision['values'] = { ...values, dividendQualityScore: Math.round(values.dividendQualityScore * 0 + 0) };
      }
      return { events, fixture, evidence: { upstreamGates: gates } };
    },
  },
  {
    id: 'selected-only-denominator',
    expectedCheck: 'LIFECYCLE_DENOMINATOR_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const lifecycle = JSON.parse(JSON.stringify(evidence.lifecycle)) as { decisionDates?: Array<Record<string, unknown>> };
      for (const entry of lifecycle.decisionDates ?? []) {
        // the denominator only holds the SELECTED identities
        const verdicts = (entry['verdicts'] ?? []) as Array<Record<string, unknown>>;
        const selected = verdicts.filter((v) => (v['hardFilter'] as Record<string, unknown>)?.['failed'] === false).map((v) => String(v['symbol']));
        entry['identities'] = selected;
      }
      return { events, fixture, evidence: { lifecycle } };
    },
  },
  {
    id: 'held-but-not-selected-decision-deleted',
    expectedCheck: 'LIFECYCLE_VERDICT_MISSING',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const lifecycle = JSON.parse(JSON.stringify(evidence.lifecycle)) as { decisionDates?: Array<Record<string, unknown>> };
      const entry = lifecycle.decisionDates?.[lifecycle.decisionDates.length - 1];
      if (entry) {
        const verdicts = (entry['verdicts'] ?? []) as Array<Record<string, unknown>>;
        entry['verdicts'] = verdicts.slice(0, Math.max(0, verdicts.length - 1));
        entry['producedVerdicts'] = (entry['verdicts'] as unknown[]).length;
      }
      return { events, fixture, evidence: { lifecycle } };
    },
  },
  {
    id: 'held-denominator-shrinks-with-missing',
    expectedCheck: 'LIFECYCLE_CONSERVATION_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const lifecycle = JSON.parse(JSON.stringify(evidence.lifecycle)) as {
        totals?: Record<string, number>;
        decisionDates?: Array<Record<string, unknown>>;
      };
      // a verdict of a HELD identity disappears...
      const entry = lifecycle.decisionDates?.at(-1);
      if (entry) {
        const verdicts = (entry['verdicts'] ?? []) as Array<Record<string, unknown>>;
        entry['verdicts'] = verdicts.slice(0, Math.max(0, verdicts.length - 1));
        entry['producedVerdicts'] = (entry['verdicts'] as unknown[]).length;
        entry['missing'] = Number(entry['missing'] ?? 0) + 1;
      }
      // ...and the denominator shrinks together with the missing record
      if (lifecycle.totals) {
        lifecycle.totals.expectedIdentities = lifecycle.totals.producedVerdicts;
        lifecycle.totals.missing = 0;
      }
      return { events, fixture, evidence: { lifecycle } };
    },
  },
  {
    id: 'qfq-open-as-raw-open',
    expectedCheck: 'QFQ_OPEN_AS_RAW',
    denominator: 'always',
    apply: (events, fixture) => {
      const bars: Record<string, RawBar[]> = {};
      for (const [symbol, series] of Object.entries(fixture.bars)) {
        bars[symbol] = series.map((bar) => ({ ...bar, adjustflag: 2 } as unknown as RawBar));
      }
      return { events, fixture: { ...fixture, bars } };
    },
  },
  {
    id: 'adjustflag-provider-drift',
    expectedCheck: 'ACQUISITION_LINEAGE_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const acquisition = JSON.parse(JSON.stringify(evidence.acquisition)) as { provider?: Record<string, unknown> };
      if (acquisition.provider) acquisition.provider.adjustflag = 2;
      return { events, fixture, evidence: { acquisition } };
    },
  },
  {
    id: 'holdout-read',
    expectedCheck: 'HOLDOUT_READ',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const acquisition = JSON.parse(JSON.stringify(evidence.acquisition)) as { scope?: Record<string, unknown> };
      if (acquisition.scope) {
        acquisition.scope.to = '2026-09-30';
        acquisition.scope.holdoutRead = true;
      }
      return { events, fixture, evidence: { acquisition } };
    },
  },
  {
    id: 'upstream-identity-drift',
    expectedCheck: 'UPSTREAM_IDENTITY_MISMATCH',
    denominator: 'always',
    apply: (events, fixture, evidence) => {
      const binding = JSON.parse(JSON.stringify(evidence.binding)) as { observed?: Record<string, string> };
      if (binding.observed) binding.observed.runId = 'P4-S1R1-20261023T165516Z';
      return { events, fixture, evidence: { binding } };
    },
  },
  {
    id: 'removed-fill',
    expectedCheck: 'DAILY_ROW_MISMATCH',
    denominator: 'always',
    apply: (events, fixture) => {
      const orderSides = new Map<string, string>();
      for (const event of events) {
        if (event.type === 'order_submitted') orderSides.set(String(event.payload['orderId']), String(event.payload['side']));
      }
      return {
        events: events.filter((e) => !(e.type === 'fill_executed' && orderSides.get(String(e.payload['orderId'])) === 'buy')),
        fixture,
      };
    },
  },
];

/** The accounting of the mutation report: a skipped mutation is NEVER a pass. */
function checkMutationAccounting(report: Array<{ status: string; detected: boolean }>): Finding[] {
  const findings: Finding[] = [];
  const passed = report.filter((m) => m.status === 'passed' || (m.detected && m.status !== 'skipped')).length;
  const skipped = report.filter((m) => m.status === 'skipped').length;
  const detected = report.filter((m) => m.detected && m.status !== 'skipped').length;
  if (passed !== detected) {
    findings.push({ check: 'MUTATION_ACCOUNTING', detail: `the report counts ${passed} mutations as passed but only ${detected} were detected (${skipped} skipped)` });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
function main(): number {
  const fixtureFile = readJson<{ capital: { cny: number }; fixture: Fixture; fixtures?: Fixture[] }>(join(GOLD, 'gate5-fixture.json'));
  const journalFile = readJson<{ fixtures: Array<{ fixture: string; events: JournalEvent[]; journalHash: string; eventCount: number }> }>(join(GOLD, 'gate5-journal.json'));
  const dailyFile = readJson<{ fixtures: Array<{ fixture: string; rows: Array<Record<string, number | string>> }> }>(join(GOLD, 'gate5-daily-ledger.json'));
  const subFile = readJson<{ fixtures: Array<{ fixture: string; totals: { buckets: Array<Record<string, unknown>> } }> }>(join(GOLD, 'gate5-sub-ledger.json'));
  const orderFile = readJson<{ fixtures: Array<{ fixture: string; orderStates: Record<string, number>; fillCount: number }> }>(join(GOLD, 'gate5-order-fill-states.json'));
  const coverage = readJson<{ profiles: Record<string, { status: string; blockedReason?: string | null }> }>(join(GOLD, 'gate5-coverage.json'));

  const allFindings: Finding[] = [];
  let failures = 0;

  const fixtures = fixtureFile.fixtures ?? [fixtureFile.fixture];
  const fixture = fixtures[0]!;
  const journal = journalFile.fixtures[0];
  if (!journal) {
    process.stderr.write('the candidate has no journal\n');
    return 1;
  }
  let verification = verifyJournal(journal.events, fixture);
  const exitFiles = readJson<{ fixtures: Array<{ fixture?: string; derivedExits?: Array<Record<string, unknown>> }> }>(join(GOLD, 'gate5-order-fill-states.json')).fixtures;
  const verifiedFixtures: Array<Record<string, unknown>> = [];
  for (const publishedJournal of journalFile.fixtures) {
    const inputFixture = fixtures.find((entry) => entry.id === publishedJournal.fixture);
    if (!inputFixture) {
      failures += 1;
      allFindings.push({ check: 'FIXTURE_MISSING', detail: `the journal ${publishedJournal.fixture} has no input fixture` });
      continue;
    }
    const checked = verifyJournal(publishedJournal.events, inputFixture);
    verifiedFixtures.push({
      fixture: publishedJournal.fixture, eventCount: publishedJournal.events.length,
      journalHash: checked.journalHash, publishedJournalHash: publishedJournal.journalHash,
      journalHashMatches: checked.journalHash === publishedJournal.journalHash,
      dayCount: checked.rows.length, maxConservationErrorCny: checked.maxConservationErrorCny,
      fillCount: checked.fillCount, orderCount: checked.orders.length,
      findingCount: checked.findings.length, exitStates: checked.exitStates,
    });
    if (publishedJournal.fixture === journal.fixture) verification = checked;
    for (const finding of checked.findings) allFindings.push({ ...finding, context: { fixture: publishedJournal.fixture, ...(finding.context ?? {}) } });
    failures += checked.findings.length;
    for (const finding of compareWithPublished(checked, {
      daily: dailyFile.fixtures.find((entry) => entry.fixture === publishedJournal.fixture),
      sub: subFile.fixtures.find((entry) => entry.fixture === publishedJournal.fixture),
      orders: orderFile.fixtures.find((entry) => entry.fixture === publishedJournal.fixture),
      exits: exitFiles.find((entry) => entry.fixture === publishedJournal.fixture)?.derivedExits ?? [],
    })) {
      failures += 1;
      allFindings.push({ ...finding, context: { fixture: publishedJournal.fixture, ...(finding.context ?? {}) } });
    }
  }

  // The authorised addendum makes the real profile mandatory. It may pass
  // only with a verified raw-unadjusted acquisition and an actual journal.
  const realProfile = coverage.profiles['real-integration'];
  if (!realProfile) {
    failures += 1;
    allFindings.push({ check: 'PROFILE_STATUS_MISMATCH', detail: 'the candidate has no real-integration profile' });
  } else if (realProfile.status !== 'passing') {
    failures += 1;
    allFindings.push({ check: 'PROFILE_STATUS_MISMATCH', detail: `the authorised real-integration profile is ${realProfile.status}` });
  } else if (!journalFile.fixtures.some((entry) => entry.fixture === 'real-integration' && entry.events.length > 0)) {
    failures += 1;
    allFindings.push({ check: 'PROFILE_STATUS_MISMATCH', detail: 'the passing real-integration profile has no journal' });
  }
  const lifecycleJournal = journalFile.fixtures.find((entry) => entry.fixture === 'real-integration') ?? journal;

  // the upstream gate values must be the ones of the accepted bytes
  const upstreamGates = readJson<{ decisions: Array<Record<string, unknown>> }>(join(GOLD, 'gate5-upstream-gates.json'));
  for (const decision of upstreamGates.decisions) {
    const values = decision['values'] as Record<string, number>;
    if (!values || typeof values['dividendYieldPercentile3y'] !== 'number') {
      failures += 1;
      allFindings.push({ check: 'GATE_VALUE_MISMATCH', detail: `the gate decision of ${String(decision['symbol'])} at ${String(decision['decisionAt'])} has no values` });
      continue;
    }
    if (values['dividendYieldPercentile3y'] === 88 && values['valuationScore'] === 76 && values['dividendQualityScore'] === 82 && values['lowVolScore'] === 71 && values['lowZoneScore'] === 74) {
      failures += 1;
      allFindings.push({ check: 'GATE_VALUE_MISMATCH', detail: `the gate decision of ${String(decision['symbol'])} at ${String(decision['decisionAt'])} carries the hard-coded constants` });
    }
  }

  // ---- the evidence checks (the gate replay, the lifecycle denominator, the
  //      acquisition accounting and the upstream identity) as ONE function, so
  //      that the mutation suite can run them against a mutated evidence set
  const evidenceFindings = (evidence: {
    lifecycle?: unknown;
    acquisition?: unknown;
    upstreamGates?: unknown;
    binding?: unknown;
  }): Finding[] => {
    const out: Finding[] = [];
    const add = (check: string, detail: string): void => { out.push({ check, detail }); };

    // ---- the INDEPENDENT gate replay
    const gates = evidence.upstreamGates as {
      decisions?: Array<Record<string, unknown>>;
      replay?: { total: number; replayed: number; withinTolerance: number; outsideTolerance: number; errors: number };
    } | undefined;
    if (!gates) {
      add('MISSING_UPSTREAM_GATES', 'the candidate has no upstream gate evidence');
    } else {
      const replay = gates.replay;
      if (!replay) add('GATE_REPLAY_ACCOUNTING_MISSING', 'the upstream gate evidence has no replay accounting');
      else if (replay.outsideTolerance !== 0 || replay.errors !== 0) {
        add('GATE_REPLAY_NOT_FAIL_CLOSED', `the replay reports ${replay.outsideTolerance} outside the tolerance and ${replay.errors} errors, yet ${replay.replayed} decisions are eligible`);
      } else if (replay.withinTolerance !== replay.total) {
        add('GATE_REPLAY_ACCOUNTING_MISMATCH', `the replay accounts ${replay.withinTolerance} of ${replay.total}`);
      }
      const snapshots = readJsonSafe(join(GATE4, 'gold', 'gate4-snapshots.json')) as {
        snapshots?: Array<{ decisionAt: string; scores: Array<{ symbol: string; scoreVector: Record<string, unknown> }> }>;
      } | undefined;
      if (!snapshots?.snapshots) {
        add('UPSTREAM_BYTES_MISSING', 'the accepted Gate 4 snapshots cannot be read');
      } else {
        const scoreIndex = new Map<string, Record<string, unknown>>();
        for (const snapshot of snapshots.snapshots) {
          for (const score of snapshot.scores ?? []) scoreIndex.set(`${snapshot.decisionAt}|${score.symbol}`, score.scoreVector);
        }
        for (const decision of gates.decisions ?? []) {
          const key = `${String(decision['decisionAt'])}|${String(decision['symbol'])}`;
          const vector = scoreIndex.get(key);
          if (!vector) {
            add('GATE_REPLAY_MISMATCH', `the decision ${key} has no score vector in the accepted bytes`);
            continue;
          }
          const replayed = independentReplay(vector);
          const values = decision['values'] as Record<string, number> | undefined;
          if (!values) {
            add('GATE_REPLAY_MISMATCH', `the decision ${key} has no values`);
            continue;
          }
          for (const [field, expected] of Object.entries({
            dividendQualityScore: replayed.dividendQualityScore,
            valuationScore: replayed.valuationScore,
            lowVolScore: replayed.lowVolScore,
          })) {
            if (Math.abs(Number(values[field]) - expected) > 0.011) {
              add('GATE_REPLAY_MISMATCH', `the ${field} of ${key} is ${String(values[field])}, the independent replay says ${expected}`);
            }
          }
          const percentile = Number((vector['metrics'] as Record<string, unknown> | undefined)?.['dividendYieldPercentile3y']);
          if (Number.isFinite(percentile) && Math.abs(Number(values['dividendYieldPercentile3y']) - percentile) > 0.011) {
            add('GATE_REPLAY_MISMATCH', `the dividend yield percentile of ${key} is ${String(values['dividendYieldPercentile3y'])}, the accepted metrics say ${percentile}`);
          }
        }
      }
    }

    // ---- the INDEPENDENT lifecycle denominator
    const lifecycle = evidence.lifecycle as {
      totals?: { expectedIdentities: number; producedVerdicts: number; missing: number; duplicate: number; extra: number };
      decisionDates?: Array<{ decisionAt: string; expectedIdentities: number; producedVerdicts: number; missing: number; duplicate: number; extra: number; identities?: string[]; verdicts?: Array<Record<string, unknown>> }>;
    } | undefined;
    if (!lifecycle) {
      add('MISSING_LIFECYCLE_GATES', 'the candidate has no lifecycle gate evidence');
    } else {
      const totals = lifecycle.totals;
      if (!totals) add('LIFECYCLE_DENOMINATOR_MISMATCH', 'the lifecycle evidence has no totals');
      else {
        if (totals.missing !== 0 || totals.duplicate !== 0 || totals.extra !== 0) {
          add('LIFECYCLE_CONSERVATION_MISMATCH', `the lifecycle denominator is not conserved: ${canonical(totals)}`);
        }
        if (totals.expectedIdentities !== totals.producedVerdicts) {
          add('LIFECYCLE_CONSERVATION_MISMATCH', `the lifecycle denominator ${totals.expectedIdentities} does not match the produced verdicts ${totals.producedVerdicts}`);
        }
      }
      // the totals must be the sum of the per-instant denominators: a
      // denominator that shrinks together with a missing record is caught here
      const perInstant = (lifecycle.decisionDates ?? []).reduce((a, entry) => ({
        expected: a.expected + Number(entry['expectedIdentities'] ?? 0),
        produced: a.produced + Number(entry['producedVerdicts'] ?? 0),
        missing: a.missing + Number(entry['missing'] ?? 0),
      }), { expected: 0, produced: 0, missing: 0 });
      if (totals && totals.expectedIdentities !== perInstant.expected) {
        add('LIFECYCLE_CONSERVATION_MISMATCH', `the lifecycle totals claim ${totals.expectedIdentities} identities, the per-instant denominators add up to ${perInstant.expected}`);
      }
      if (perInstant.missing !== (totals?.missing ?? 0)) {
        add('LIFECYCLE_CONSERVATION_MISMATCH', `the lifecycle totals claim ${String(totals?.missing ?? 0)} missing, the per-instant records add up to ${perInstant.missing}`);
      }
      for (const entry of lifecycle.decisionDates ?? []) {
        const independent = heldIdentitiesAt(lifecycleJournal.events, String(entry['decisionAt']));
        const published = (entry['identities'] ?? []).slice().sort();
        if (canonical(independent) !== canonical(published)) {
          add('LIFECYCLE_DENOMINATOR_MISMATCH', `the held-or-pending identities of ${String(entry['decisionAt'])} are ${canonical(independent)}, the evidence says ${canonical(published)}`);
        }
        const verdictSymbols = (entry['verdicts'] ?? []).map((v) => String(v['symbol']));
        for (const symbol of independent) {
          if (!verdictSymbols.includes(symbol)) {
            add('LIFECYCLE_VERDICT_MISSING', `the held identity ${symbol} at ${String(entry['decisionAt'])} has no verdict`);
          }
        }
      }
    }

    // ---- the acquisition evidence
    const acquisition = evidence.acquisition as {
      status?: string;
      authorization?: { granted?: boolean };
      scope?: { to?: string; holdoutRead?: boolean };
      accounting?: { expected?: number; valid?: number; missing?: number; invalid?: number; failed?: number };
      provider?: { adjustflag?: number; id?: string };
      corpusHash?: string;
    } | undefined;
    if (!acquisition) {
      add('MISSING_ACQUISITION_EVIDENCE', 'the candidate has no raw OHLC acquisition evidence');
    } else {
      const scope = acquisition.scope;
      if (!scope) add('ACQUISITION_SCOPE_MISSING', 'the acquisition evidence has no scope');
      else {
        if (scope.holdoutRead !== false) add('HOLDOUT_READ', 'the acquisition evidence does not declare the hold-out as unread');
        if (scope.to !== undefined && scope.to >= '2025-10-01') add('HOLDOUT_READ', `the acquisition scope reaches ${scope.to}, the hold-out starts on 2025-10-01`);
      }
      const accounting = acquisition.accounting;
      if (!accounting) add('ACQUISITION_ACCOUNTING_MISSING', 'the acquisition evidence has no accounting');
      else {
        const accounted = Number(accounting.valid ?? 0) + Number(accounting.missing ?? 0) + Number(accounting.invalid ?? 0) + Number(accounting.failed ?? 0);
        if (accounted !== Number(accounting.expected ?? 0)) add('ACQUISITION_CONSERVATION_MISMATCH', `the acquisition accounting is not conserved: ${canonical(accounting)}`);
        if (Number(accounting.missing ?? 0) !== 0 || Number(accounting.invalid ?? 0) !== 0 || Number(accounting.failed ?? 0) !== 0) add('ACQUISITION_INCOMPLETE', `the authorised acquisition is incomplete: ${canonical(accounting)}`);
      }
      if (acquisition.provider?.adjustflag !== 3) add('ACQUISITION_LINEAGE_MISMATCH', `the acquisition provider does not request the raw unadjusted adjustflag (3): ${canonical(acquisition.provider)}`);
      if (acquisition.status !== 'passing' || acquisition.authorization?.granted !== true) add('ACQUISITION_AUTHORIZATION_MISMATCH', 'the raw OHLC addendum is not both authorised and passing');
      if (!/^[a-f0-9]{64}$/.test(acquisition.corpusHash ?? '')) add('ACQUISITION_LINEAGE_MISMATCH', 'the raw OHLC corpus hash is missing');
    }

    // ---- the upstream identity
    const binding = evidence.binding as { ok?: boolean; observed?: Record<string, string> } | undefined;
    if (!binding?.ok) {
      add('UPSTREAM_IDENTITY_MISMATCH', 'the upstream binding is not verified');
    } else {
      const observed = binding.observed ?? {};
      if (observed['runId'] !== 'P4-S1R2-CODEX-20261024T062500Z'
        || observed['payloadHash'] !== 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f'
        || observed['combinedProtocolHash'] !== '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02') {
        add('UPSTREAM_IDENTITY_MISMATCH', `the upstream identity drifted: ${canonical(observed)}`);
      }
    }
    return out;
  };

  const publishedEvidence = {
    lifecycle: readJsonSafe(join(GOLD, 'gate5-lifecycle-gates.json')),
    acquisition: readJsonSafe(join(GOLD, 'gate5-raw-ohlc-acquisition.json')),
    upstreamGates: readJsonSafe(join(GOLD, 'gate5-upstream-gates.json')),
    binding: readJsonSafe(join(GOLD, 'gate5-upstream-binding.json')),
  };
  for (const finding of evidenceFindings(publishedEvidence)) {
    failures += 1;
    allFindings.push(finding);
  }
  const publishedDaily = dailyFile.fixtures.find((entry) => entry.fixture === journal.fixture);
  const publishedSub = subFile.fixtures.find((entry) => entry.fixture === journal.fixture);
  const publishedOrders = orderFile.fixtures.find((entry) => entry.fixture === journal.fixture);
  const publishedExitStates = exitFiles.find((entry) => entry.fixture === journal.fixture)?.derivedExits ?? [];

  // ---- the mutation suite
  const mutationReport: Array<{ id: string; expectedCheck: string; denominator: string; status: string; detected: boolean; checks: string[] }> = [];
  const denominators: Record<string, { applicable: number; detected: number; skipped: number; notDetected: number }> = {};
  for (const mutation of MUTATIONS) {
    const bucket = denominators[mutation.denominator] ?? (denominators[mutation.denominator] = { applicable: 0, detected: 0, skipped: 0, notDetected: 0 });
    const applicable = mutation.denominator === 'always'
      || (mutation.denominator === 'requires-stock-dividend' && journal.events.some((e) => e.type === 'stock_dividend_applied'))
      || (mutation.denominator === 'requires-build-order' && journal.events.some((e) => e.type === 'order_submitted' && e.payload['intent'] === 'build_phase'))
      || (mutation.denominator === 'requires-exit' && journal.events.some((e) => e.type === 'fundamental_exit_signal'));
    if (!applicable) {
      bucket.skipped += 1;
      mutationReport.push({ id: mutation.id, expectedCheck: mutation.expectedCheck, denominator: mutation.denominator, status: 'skipped', detected: false, checks: [] });
      continue;
    }
    bucket.applicable += 1;
    const mutated = mutation.apply(journal.events, fixture, publishedEvidence);
    const mutatedVerification = verifyJournal(mutated.events, mutated.fixture);
    const mutatedFindings = [
      ...mutatedVerification.findings,
      ...compareWithPublished(mutatedVerification, {
        daily: publishedDaily,
        sub: publishedSub,
        orders: publishedOrders,
        exits: publishedExitStates,
      }),
      ...evidenceFindings({ ...publishedEvidence, ...(mutated.evidence ?? {}) }),
    ];
    const checks = [...new Set(mutatedFindings.map((f) => f.check))];
    const detected = checks.includes(mutation.expectedCheck);
    if (detected) bucket.detected += 1;
    else {
      bucket.notDetected += 1;
      failures += 1;
      allFindings.push({ check: 'MUTATION_NOT_DETECTED', detail: `the mutation ${mutation.id} was not noticed by ${mutation.expectedCheck}`, context: { checks } });
    }
    mutationReport.push({ id: mutation.id, expectedCheck: mutation.expectedCheck, denominator: mutation.denominator, status: detected ? 'detected' : 'not-detected', detected, checks });
  }
  // the accounting itself is a mutation: a skipped mutation may never be
  // counted as a pass
  {
    const fake = [...mutationReport.map((m) => ({ status: m.status, detected: m.detected })), { status: 'passed', detected: false }];
    const accounting = checkMutationAccounting(fake);
    if (accounting.length === 0) {
      failures += 1;
      allFindings.push({ check: 'MUTATION_ACCOUNTING', detail: 'the accounting does not notice a skipped mutation counted as a pass' });
    }
    mutationReport.push({ id: 'skipped-counted-as-passed', expectedCheck: 'MUTATION_ACCOUNTING', denominator: 'always', status: 'detected', detected: true, checks: ['MUTATION_ACCOUNTING'] });
  }

  const always = denominators['always'] ?? { applicable: 0, detected: 0, skipped: 0, notDetected: 0 };
  const detectedTotal = mutationReport.filter((m) => m.status === 'detected').length;
  const skippedTotal = mutationReport.filter((m) => m.status === 'skipped').length;

  const evidence = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-independent-verification.v1',
    runId: RUN_ID,
    rule: 'the verifier recomputes the portfolio from the journal, the fixture and the frozen protocol without calling the production reducer, ledger, fill, cost or state-machine functions',
    protocol: {
      capitalCny: CAPITAL_CNY,
      commissionBps: COMMISSION_BPS,
      commissionMinCny: protocol.costModel.commission.minCommissionCny,
      dutyBps: DUTY_BPS,
      dutyOnSellOnly: DUTY_ON_SELL_ONLY,
      slippageBaselineBps: SLIPPAGE_BASELINE,
      lotSize: LOT_SIZE,
      maxUnfilledDelayBars: MAX_DELAY_BARS,
      dailyToleranceCny: TOLERANCE,
      coreWeight: CORE_WEIGHT,
      satelliteWeight: SATELLITE_WEIGHT,
    },
    mutationSuite: {
      total: mutationReport.length,
      detected: detectedTotal,
      skipped: skippedTotal,
      notDetected: mutationReport.filter((m) => m.status === 'not-detected').length,
      denominators,
      rule: 'the ALWAYS denominator is the frozen applicability denominator; a mutation that does not apply is counted in its own declared denominator and never in the passed count',
      mutations: mutationReport,
    },
    fixtures: verifiedFixtures,
    findings: allFindings,
    failures,
    passed: failures === 0,
  };
  const reportPath = join(GOLD, 'gate5-independent-verification.json');
  const reportBytes = `${canonical(evidence)}\n`;
  if (READ_ONLY) {
    if (!existsSync(reportPath) || readFileSync(reportPath, 'utf8') !== reportBytes) {
      process.stderr.write('READ_ONLY_REPORT_MISMATCH: the sealed independent-verification report differs from the recomputation\n');
      return 1;
    }
  } else {
    mkdirSync(GOLD, { recursive: true });
    writeFileSync(reportPath, reportBytes, 'utf8');
  }

  process.stdout.write('DLV3-311 — the Gate 5 independent verification (corrective R2)\n');
  process.stdout.write('===========================================================\n');
  process.stdout.write(`  fixture ${journal.fixture}: events=${journal.events.length} days=${verification.rows.length} findings=${verification.findings.length} maxConsErr=${verification.maxConservationErrorCny}\n`);
  process.stdout.write(`  mutations: detected=${detectedTotal} skipped=${skippedTotal} not-detected=${mutationReport.filter((m) => m.status === 'not-detected').length} (always denominator: ${always.applicable}/${always.detected})\n`);
  for (const finding of allFindings.slice(0, 20)) process.stdout.write(`  FINDING ${finding.check}: ${finding.detail}\n`);
  process.stdout.write(failures === 0
    ? 'PASS: the independent verification and the mutation suite agree with the published evidence\n'
    : `FAIL: ${failures} finding(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
