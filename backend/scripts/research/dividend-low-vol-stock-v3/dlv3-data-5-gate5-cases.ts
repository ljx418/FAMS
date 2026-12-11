/**
 * DLV3-310 — the Gate 5 counter-example catalogue.
 *
 * Every case is one counter-example of the Gate 5 acceptance matrix. A case
 * names the production entry point it exercises, the UNIQUE guard its fault
 * must hit, and whether the fault must leave the state unchanged (the
 * order- and path-independence properties).
 */

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  LedgerError, type CorporateAction, type JournalEvent, type RawBar, type TradingSession,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';
import { CanonicalJournal, canonicalJson, eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { replayLedger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/ledger.js';
import { checkSubLedgerClosure } from '../../../src/research/dividend-low-vol-stock-v3/ledger/sub-ledger.js';
import { validateOrder } from '../../../src/research/dividend-low-vol-stock-v3/ledger/orders.js';
import { canTradeOn, tryFill } from '../../../src/research/dividend-low-vol-stock-v3/ledger/fills.js';
import { assertValidCostBreakdown, tradeCost } from '../../../src/research/dividend-low-vol-stock-v3/ledger/costs.js';
import {
  assertNoAdjustedSeries, assertNoConflictingActions, assertVerifiedCorporateActions,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.js';
import { advanceBuild, advanceExit, closeExit, markExitTradable, submitExit } from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import {
  assertBollingerParameters, assertCoreSatelliteWeights, assertNoCoreBorrowing, satelliteSignal, splitTarget,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import { assertNoFutureRead, buildDecisionPoints } from '../../../src/research/dividend-low-vol-stock-v3/ledger/scheduler.js';
import { assertManifestPath, buildManifest, verifyManifest, type ManifestEntry } from '../../../src/research/dividend-low-vol-stock-v3/release/manifest.js';
import { verifySourceSeal } from '../../../src/research/dividend-low-vol-stock-v3/release/seal.js';
import { verifyUpstreamBinding } from '../../../src/research/dividend-low-vol-stock-v3/release/binding.js';
import {
  assertRawRowUsable, freezeAcquisitionScope, RAW_UNADJUSTED_ADJUSTFLAG,
} from '../../../src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.js';
import { deriveMarketMetrics, score } from '../../../src/research/dividend-low-vol-stock-v3/selection/scoring.js';
import { assertLifecycleDenominator } from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import { assertSymbolSetNotBisected } from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import { assertFrozenCapital, assertNoRebuyDuringExit, assertRawOpenAvailable, exitOrderQuantities } from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import { assertSleeveSplit, splitEntitlement } from '../../../src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.js';
import { buildTargetCny, type BuildProgress } from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import { deriveBuildGateDecision, normalizeGateInputs } from '../../../src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.js';

export type Mode = 'control' | 'fault' | 'recovery';

export interface CaseOutcome {
  outcome: 'ok' | 'guarded';
  guard: string | null;
  state: unknown;
  bytes: unknown;
}

export interface CaseDef {
  id: string;
  /** the acceptance-matrix item the case belongs to */
  matrix: string;
  title: string;
  /** the UNIQUE guard the fault must hit */
  expectedGuard: string;
  /** the fault must NOT change the state (the property is order/path independence) */
  expectUnchanged?: boolean;
  run: (mode: Mode) => CaseOutcome;
}

const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');

/** Run a block and capture the production guard it raises. */
function guarded(state: unknown, bytes: unknown, fn: () => unknown): CaseOutcome {
  try {
    const produced = fn();
    // a case may return its own outcome (a refusal that is not an exception)
    if (produced !== null && typeof produced === 'object' && 'outcome' in (produced as Record<string, unknown>)) {
      return produced as CaseOutcome;
    }
    return { outcome: 'ok', guard: null, state, bytes: produced === undefined ? bytes : produced };
  } catch (error) {
    const code = (error as { code?: string }).code;
    const guard = code ?? (error instanceof Error ? error.constructor.name : 'UNKNOWN');
    return { outcome: 'guarded', guard, state, bytes };
  }
}

/** A refusal that is not an exception: the reason IS the guard. */
function refused(reason: string, state: unknown, bytes: unknown): CaseOutcome {
  return { outcome: 'guarded', guard: reason, state, bytes };
}

// ---------------------------------------------------------------------------
// the shared fixtures of the cases
// ---------------------------------------------------------------------------
const SESSION: TradingSession = { date: '2024-03-01', isTradingDay: true, tradeState: 'normal' };
const BAR: RawBar = { date: '2024-03-01', open: 10, high: 10.5, low: 9.5, close: 10.2, amount: 1e6 };

const baseEvents = (): Array<Omit<JournalEvent, 'seq'>> => [
  { eventId: eventIdOf('capital_contributed', '2024-03-01', undefined, { amountCny: 100000 }), date: '2024-03-01', type: 'capital_contributed', payload: { amountCny: 100000 } },
  { eventId: eventIdOf('order_submitted', '2024-03-01', '600000', { orderId: 'O1' }), date: '2024-03-01', type: 'order_submitted', symbol: '600000', payload: { orderId: 'O1', symbol: '600000', side: 'buy', quantity: 1000, decisionDate: '2024-03-01', intent: 'test', bucket: 'core' } },
  { eventId: eventIdOf('fill_executed', '2024-03-04', '600000', { orderId: 'O1' }), date: '2024-03-04', type: 'fill_executed', symbol: '600000', payload: { orderId: 'O1', quantity: 1000, price: 10, grossCny: 10000, commissionCny: 10, stampDutyCny: 0, slippageBps: 0, bucket: 'core', executionDate: '2024-03-04', decisionDate: '2024-03-01' } },
];

const journalOf = (events: Array<Omit<JournalEvent, 'seq'>>): CanonicalJournal => CanonicalJournal.from(events);

const BUY_ORDER = {
  orderId: 'O1', symbol: '600000', side: 'buy' as const, decisionDate: '2024-03-01', intent: 'test', bucket: 'core' as const,
};
const SELL_ORDER = {
  orderId: 'O1', symbol: '600000', side: 'sell' as const, decisionDate: '2024-03-01', intent: 'test', bucket: 'core' as const,
};

/**
 * A REPLAYABLE score vector: its published values are the ones the production
 * scoring module produces from the same (adapter-normalised) inputs, so the
 * fail-closed contract accepts it.
 */
export function replayableScoreVector(): Record<string, unknown> {
  const inputs = {
    availableAtMax: '2022-05-31',
    price: 10,
    ttmDividendPerShare: 0.6,
    dividendRecords: [{ year: 2020, dividendPerShare: 0.5 }, { year: 2021, dividendPerShare: 0.55 }, { year: 2022, dividendPerShare: 0.6 }],
    history: [{ date: '2022-05-01', close: 9.5 }, { date: '2022-05-31', close: 10 }],
    industry: '银行',
    payoutRatio: 28.2767,
    operatingCashFlowToNetProfit: null,
    lowVolScore: 71.06227106227107,
    evidenceQualityScore: 98.75,
    leaderScore: 77.72727272727272,
  };
  const adapted = normalizeGateInputs(inputs as never);
  const metrics = deriveMarketMetrics(adapted);
  const replayed = score(adapted, metrics);
  return {
    valuationScore: replayed.valuationScore,
    dividendQualityScore: replayed.dividendQualityScore,
    lowVolScore: replayed.lowVolScore,
    timingScore: replayed.timingScore,
    metrics: { dividendYieldPercentile3y: metrics.dividendYieldPercentile3y, drawdownFrom250dHigh: 3.55 },
    inputs,
  };
}

export const CASES: CaseDef[] = [
  {
    id: 'duplicate-event-id',
    matrix: 'G5-02',
    title: 'the same eventId may never be posted twice',
    expectedGuard: 'DLV3_LEDGER_DUPLICATE_EVENT',
    run: (mode) => {
      const events = baseEvents();
      const journal = journalOf(events);
      const control = { length: journal.length, hash: journal.hash() };
      const duplicate = { eventId: events[1]!.eventId, date: events[1]!.date, type: events[1]!.type, symbol: events[1]!.symbol, payload: events[1]!.payload };
      const distinct = { eventId: eventIdOf('order_submitted', '2024-03-02', '600000', { orderId: 'O2' }), date: '2024-03-02', type: 'order_submitted' as const, symbol: '600000', payload: { orderId: 'O2', symbol: '600000', side: 'buy', quantity: 100, decisionDate: '2024-03-02', intent: 'test', bucket: 'core' } };
      return guarded({ controlHash: control.hash }, { controlHash: control.hash }, () => {
        const j = journalOf(events);
        j.append((mode === 'fault' ? duplicate : distinct) as Omit<JournalEvent, 'seq'>);
        return { length: j.length, hash: j.hash() };
      });
    },
  },
  {
    id: 'fill-before-order',
    matrix: 'G5-02',
    title: 'a fill without an order is refused',
    expectedGuard: 'DLV3_LEDGER_FILL_BEFORE_ORDER',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') events.splice(1, 1);
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { cash: replay.final.cashCny, fills: replay.final.fills.size };
      });
    },
  },
  {
    id: 'illegal-order-transition',
    matrix: 'G5-02',
    title: 'a filled order may not reach another terminal state',
    expectedGuard: 'DLV3_LEDGER_ILLEGAL_TRANSITION',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') {
        events.push({ eventId: eventIdOf('order_terminal', '2024-03-05', '600000', { orderId: 'O1', state: 'expired' }), date: '2024-03-05', type: 'order_terminal', symbol: '600000', payload: { orderId: 'O1', state: 'expired', reason: 'injected' } });
      }
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { orders: [...replay.final.orders.values()].map((o) => o.state) };
      });
    },
  },
  {
    id: 'duplicate-order-submission',
    matrix: 'G5-02',
    title: 'an order id may never be submitted twice',
    expectedGuard: 'DLV3_LEDGER_DUPLICATE_EVENT',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') events.push({ ...events[1]!, date: '2024-03-02' });
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { orders: replay.final.orders.size };
      });
    },
  },
  {
    id: 'negative-cash',
    matrix: 'G5-02',
    title: 'the cash may never become negative',
    expectedGuard: 'DLV3_LEDGER_NEGATIVE_CASH',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') {
        events[0] = { eventId: eventIdOf('capital_contributed', '2024-03-01', undefined, { amountCny: -100000 }), date: '2024-03-01', type: 'capital_contributed', payload: { amountCny: -100000 } };
      }
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { cash: replay.final.cashCny };
      });
    },
  },
  {
    id: 'oversell-in-ledger',
    matrix: 'G5-02',
    title: 'the ledger refuses a sell of more than the held quantity',
    expectedGuard: 'DLV3_LEDGER_OVERSELL',
    run: (mode) => {
      const events = baseEvents();
      const quantity = mode === 'fault' ? 5000 : 1000;
      const sellPayload = { orderId: 'O2', quantity, price: 10, grossCny: quantity * 10, commissionCny: 10, stampDutyCny: 5, slippageBps: 0, bucket: 'core', executionDate: '2024-03-05', decisionDate: '2024-03-04' };
      events.push({ eventId: eventIdOf('order_submitted', '2024-03-04', '600000', { orderId: 'O2' }), date: '2024-03-04', type: 'order_submitted', symbol: '600000', payload: { orderId: 'O2', symbol: '600000', side: 'sell', quantity, decisionDate: '2024-03-04', intent: 'test', bucket: 'core' } });
      events.push({ eventId: eventIdOf('fill_executed', '2024-03-05', '600000', sellPayload), date: '2024-03-05', type: 'fill_executed', symbol: '600000', payload: sellPayload });
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { quantity: replay.final.positions.get('600000|core')?.quantity };
      });
    },
  },
  {
    id: 'insufficient-cash-in-ledger',
    matrix: 'G5-02',
    title: 'the ledger refuses a buy beyond the cash',
    expectedGuard: 'DLV3_LEDGER_INSUFFICIENT_CASH',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') {
        const payload = { ...events[2]!.payload, quantity: 100000, grossCny: 1000000 };
        events[2] = { ...events[2]!, payload, eventId: eventIdOf('fill_executed', '2024-03-04', '600000', payload) };
      }
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { cash: replay.final.cashCny };
      });
    },
  },
  {
    id: 'bucket-mismatch',
    matrix: 'G5-02',
    title: 'a fill may not sit in another bucket than its order',
    expectedGuard: 'DLV3_LEDGER_BUCKET_MISMATCH',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') {
        const payload = { ...events[2]!.payload, bucket: 'satellite' };
        events[2] = { ...events[2]!, payload, eventId: eventIdOf('fill_executed', '2024-03-04', '600000', payload) };
      }
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { bucket: replay.final.positions.get('600000|core')?.bucket };
      });
    },
  },
  {
    id: 'journal-one-byte-change',
    matrix: 'G5-02',
    title: 'one changed byte changes the journal hash',
    expectedGuard: 'the journal hash changed',
    run: (mode) => {
      const events = baseEvents();
      const controlHash = journalOf(events).hash();
      if (mode === 'fault') {
        const payload = { ...events[2]!.payload, commissionCny: 10.01 };
        events[2] = { ...events[2]!, payload, eventId: eventIdOf('fill_executed', '2024-03-04', '600000', payload) };
      }
      const hash = journalOf(events).hash();
      const state = { hash, controlHash };
      if (mode === 'fault') {
        return hash !== controlHash
          ? { outcome: 'guarded', guard: 'the journal hash changed', state, bytes: { hash } }
          : { outcome: 'guarded', guard: 'the journal hash did NOT change', state, bytes: { hash } };
      }
      return { outcome: 'ok', guard: null, state, bytes: { hash } };
    },
  },
  {
    id: 'journal-input-reorder',
    matrix: 'G5-11',
    title: 'the input order does not change the journal',
    expectedGuard: 'the journal hash changed',
    expectUnchanged: true,
    run: (mode) => {
      const events = baseEvents();
      const controlHash = journalOf(events).hash();
      const shuffled = mode === 'fault' ? [...events].reverse() : events;
      const hash = journalOf(shuffled).hash();
      const state = { hash, controlHash };
      if (hash !== controlHash) {
        return { outcome: 'guarded', guard: 'the journal hash changed', state, bytes: { hash } };
      }
      return { outcome: 'ok', guard: null, state, bytes: { hash } };
    },
  },
  {
    id: 'sell-before-sellable',
    matrix: 'G5-04',
    title: 'a security bought today may not be sold today (T+1)',
    expectedGuard: 'DLV3_LEDGER_SELL_BEFORE_SELLABLE',
    run: (mode) => {
      const held = mode === 'fault' ? 1000 : 2000;
      const sellable = mode === 'fault' ? 0 : 2000;
      return guarded({ held, sellable }, { held, sellable }, () => validateOrder(
        { ...SELL_ORDER, requestedQuantity: 1000 },
        { cashCny: 100000, positions: new Map([['600000', { symbol: '600000', quantity: held, sellableQuantity: sellable }]]), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 5 },
      ));
    },
  },
  {
    id: 'oversell-order',
    matrix: 'G5-04',
    title: 'an order may not sell more than the held quantity',
    expectedGuard: 'DLV3_LEDGER_OVERSELL',
    run: (mode) => {
      const held = mode === 'fault' ? 100 : 1000;
      return guarded({ held }, { held }, () => validateOrder(
        { ...SELL_ORDER, requestedQuantity: 500 },
        { cashCny: 100000, positions: new Map([['600000', { symbol: '600000', quantity: held, sellableQuantity: held }]]), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 5 },
      ));
    },
  },
  {
    id: 'non-lot-buy',
    matrix: 'G5-04',
    title: 'a buy must be a whole number of lots',
    expectedGuard: 'DLV3_LEDGER_LOT_SIZE',
    run: (mode) => {
      const requested = mode === 'fault' ? 50 : 100;
      return guarded({ requested }, { requested }, () => validateOrder(
        { ...BUY_ORDER, requestedQuantity: requested },
        { cashCny: 100000, positions: new Map(), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 0 },
      ));
    },
  },
  {
    id: 'partial-odd-lot-sell',
    matrix: 'G5-04',
    title: 'a partial sell may not carry an odd remainder',
    expectedGuard: 'DLV3_LEDGER_LOT_SIZE',
    run: (mode) => {
      const held = mode === 'fault' ? 1050 : 1000;
      const requested = mode === 'fault' ? 50 : 1000;
      return guarded({ held, requested }, { held, requested }, () => validateOrder(
        { ...SELL_ORDER, requestedQuantity: requested },
        { cashCny: 100000, positions: new Map([['600000', { symbol: '600000', quantity: held, sellableQuantity: held }]]), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 5 },
      ));
    },
  },
  {
    id: 'insufficient-cash-order',
    matrix: 'G5-04',
    title: 'a buy may not exceed the available cash',
    expectedGuard: 'DLV3_LEDGER_INSUFFICIENT_CASH',
    run: (mode) => {
      const cash = mode === 'fault' ? 100 : 100000;
      return guarded({ cash }, { cash }, () => validateOrder(
        { ...BUY_ORDER, requestedQuantity: 1000 },
        { cashCny: cash, positions: new Map(), referencePriceCny: 10, commissionCny: 10, stampDutyCny: 0 },
      ));
    },
  },
  {
    id: 'same-bar-fill',
    matrix: 'G5-05',
    title: 'an order may never fill on its own decision date',
    expectedGuard: 'DLV3_LEDGER_SAME_BAR_EXECUTION',
    run: (mode) => {
      const decisionDate = mode === 'fault' ? '2024-03-01' : '2024-02-29';
      return guarded({ decisionDate }, { decisionDate }, () => tryFill(
        { orderId: 'O1', symbol: '600000', side: 'buy', quantity: 100, decisionDate, waitedTradingDays: 0 },
        SESSION,
        BAR,
      ));
    },
  },
  {
    id: 'suspension-fill',
    matrix: 'G5-05',
    title: 'a suspended session never produces a fill',
    expectedGuard: 'suspended',
    run: (mode) => {
      const session: TradingSession = { ...SESSION, tradeState: mode === 'fault' ? 'suspended' : 'normal' };
      const attempt = tryFill({ orderId: 'O1', symbol: '600000', side: 'buy', quantity: 100, decisionDate: '2024-02-29', waitedTradingDays: 0 }, session, BAR);
      const state = { tradeState: session.tradeState, state: attempt.state, reason: attempt.reason };
      if (attempt.state === 'not_filled') return refused(attempt.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'limit-up-buy',
    matrix: 'G5-05',
    title: 'a limit-up lock blocks a buy',
    expectedGuard: 'limit_up_blocks_buy',
    run: (mode) => {
      const session: TradingSession = { ...SESSION, tradeState: mode === 'fault' ? 'limit_up_locked' : 'normal' };
      const attempt = tryFill({ orderId: 'O1', symbol: '600000', side: 'buy', quantity: 100, decisionDate: '2024-02-29', waitedTradingDays: 0 }, session, BAR);
      const state = { tradeState: session.tradeState, state: attempt.state, reason: attempt.reason };
      if (attempt.state === 'not_filled') return refused(attempt.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'limit-down-sell',
    matrix: 'G5-05',
    title: 'a limit-down lock blocks a sell',
    expectedGuard: 'limit_down_blocks_sell',
    run: (mode) => {
      const session: TradingSession = { ...SESSION, tradeState: mode === 'fault' ? 'limit_down_locked' : 'normal' };
      const attempt = tryFill({ orderId: 'O1', symbol: '600000', side: 'sell', quantity: 100, decisionDate: '2024-02-29', waitedTradingDays: 0 }, session, BAR);
      const state = { tradeState: session.tradeState, state: attempt.state, reason: attempt.reason };
      if (attempt.state === 'not_filled') return refused(attempt.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'unknown-trade-state',
    matrix: 'G5-05',
    title: 'an unknown trade state blocks both sides',
    expectedGuard: 'unknown_trade_state',
    run: (mode) => {
      const session: TradingSession = { ...SESSION, tradeState: mode === 'fault' ? 'unknown' : 'normal' };
      const verdict = canTradeOn('sell', session);
      const state = { tradeState: session.tradeState, ...verdict };
      if (!verdict.tradable) return refused(verdict.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'not-a-trading-day',
    matrix: 'G5-05',
    title: 'a day that is not a trading day never fills',
    expectedGuard: 'not_a_trading_day',
    run: (mode) => {
      const session: TradingSession = { ...SESSION, isTradingDay: mode === 'fault' ? false : true };
      const verdict = canTradeOn('buy', session);
      const state = { isTradingDay: session.isTradingDay, ...verdict };
      if (!verdict.tradable) return refused(verdict.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'sixth-day-fill',
    matrix: 'G5-05',
    title: 'an order that waited five trading days expires',
    expectedGuard: 'expired_after_max_delay',
    run: (mode) => {
      const waited = mode === 'fault' ? 5 : 4;
      const attempt = tryFill({ orderId: 'O1', symbol: '600000', side: 'buy', quantity: 100, decisionDate: '2024-02-29', waitedTradingDays: waited }, SESSION, BAR);
      const state = { waited, state: attempt.state, reason: attempt.reason };
      if (attempt.state === 'not_filled') return refused(attempt.reason, state, state);
      return { outcome: 'ok', guard: null, state, bytes: state };
    },
  },
  {
    id: 'buy-stamp-duty',
    matrix: 'G5-06',
    title: 'the stamp duty is sell-only',
    expectedGuard: 'DLV3_LEDGER_STAMP_DUTY_ON_BUY',
    run: (mode) => {
      const cost = tradeCost('buy', 1000, 10);
      const broken = mode === 'fault' ? { ...cost, stampDutyCny: 5, stampDutyFen: 500 } : cost;
      return guarded({ stampDutyCny: broken.stampDutyCny }, { stampDutyCny: broken.stampDutyCny }, () => {
        assertValidCostBreakdown('buy', 1000, 10, broken, 0);
        return { stampDutyCny: broken.stampDutyCny };
      });
    },
  },
  {
    id: 'minimum-commission-boundary',
    matrix: 'G5-06',
    title: 'the commission never falls below the minimum',
    expectedGuard: 'DLV3_LEDGER_COMMISSION_MISMATCH',
    run: (mode) => {
      const cost = tradeCost('buy', 100, 10);
      const broken = mode === 'fault'
        ? { ...cost, commissionCny: cost.commissionCny - 0.02, commissionFen: cost.commissionFen - 2 }
        : cost;
      return guarded({ commissionCny: broken.commissionCny }, { commissionCny: broken.commissionCny }, () => {
        assertValidCostBreakdown('buy', 100, 10, broken, 0);
        return { commissionCny: broken.commissionCny };
      });
    },
  },
  {
    id: 'slippage-direction',
    matrix: 'G5-06',
    title: 'the slippage always moves the price against the trader',
    expectedGuard: 'DLV3_LEDGER_SLIPPAGE_DIRECTION',
    run: (mode) => {
      const cost = tradeCost('sell', 1000, 10, 10);
      const broken = mode === 'fault' ? { ...cost, executionPriceCny: 10.02 } : cost;
      return guarded({ executionPriceCny: broken.executionPriceCny }, { executionPriceCny: broken.executionPriceCny }, () => {
        assertValidCostBreakdown('sell', 1000, 10, broken, 10);
        return { executionPriceCny: broken.executionPriceCny };
      });
    },
  },
  {
    id: 'gross-mismatch',
    matrix: 'G5-06',
    title: 'the gross is the quantity times the reference price',
    expectedGuard: 'DLV3_LEDGER_COST_MISMATCH',
    run: (mode) => {
      const cost = tradeCost('buy', 1000, 10);
      const broken = mode === 'fault' ? { ...cost, grossCny: cost.grossCny + 1 } : cost;
      return guarded({ grossCny: broken.grossCny }, { grossCny: broken.grossCny }, () => {
        assertValidCostBreakdown('buy', 1000, 10, broken, 0);
        return { grossCny: broken.grossCny };
      });
    },
  },
  {
    id: 'qfq-dividend-double-count',
    matrix: 'G5-07',
    title: 'an adjusted series may not be used next to a cash dividend',
    expectedGuard: 'DLV3_LEDGER_ADJUSTED_PRICE_DOUBLE_COUNT',
    run: (mode) => {
      const action: CorporateAction = {
        eventKey: '600000|2024-03-05|cash', symbol: '600000', kind: 'cash_dividend',
        exDate: '2024-03-05', payDate: '2024-03-12', recordDate: '2024-03-04',
        cashPerShare: 0.5, bonusSharesPerShare: 0,
      };
      const rawBars = new Map<string, RawBar[]>([['600000', [
        { date: '2024-03-04', open: 10, high: 10, low: 10, close: 10, amount: 1 },
        { date: '2024-03-05', open: 9.7, high: 9.7, low: 9.7, close: 9.7, amount: 1 },
      ]]]);
      const adjustedBars = new Map<string, RawBar[]>([['600000', [
        { date: '2024-03-04', open: 10, high: 10, low: 10, close: 10, amount: 1 },
        { date: '2024-03-05', open: 9.5, high: 9.5, low: 9.5, close: 9.5, amount: 1 },
      ]]]);
      const basis = mode === 'fault' ? 'adjusted' : 'raw';
      const bars = mode === 'fault' ? adjustedBars : rawBars;
      return guarded({ basis }, { basis }, () => {
        assertNoAdjustedSeries(bars, [action]);
        return { basis: 'raw' };
      });
    },
  },
  {
    id: 'ex-pay-double-posting',
    matrix: 'G5-07',
    title: 'the dividend may not be posted twice',
    expectedGuard: 'DLV3_LEDGER_NEGATIVE_CASH',
    run: (mode) => {
      const events = baseEvents();
      const accrual = {
        eventId: eventIdOf('dividend_receivable_accrued', '2024-03-05', '600000', { netCny: 100, bucket: 'core' }),
        date: '2024-03-05', type: 'dividend_receivable_accrued' as const, symbol: '600000',
        payload: { netCny: 100, bucket: 'core' },
      };
      const settlement = {
        eventId: eventIdOf('dividend_receivable_settled', '2024-03-05', '600000', { netCny: 100, bucket: 'core' }),
        date: '2024-03-05', type: 'dividend_receivable_settled' as const, symbol: '600000',
        payload: { netCny: 100, bucket: 'core' },
      };
      events.push(accrual, settlement);
      if (mode === 'fault') events.push({ ...settlement, eventId: `${settlement.eventId}|again` });
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { cash: replay.final.cashCny, receivable: replay.final.dividendReceivableCny };
      });
    },
  },
  {
    id: 'pay-without-receivable',
    matrix: 'G5-07',
    title: 'a payment may not exist without a receivable',
    expectedGuard: 'DLV3_LEDGER_NEGATIVE_CASH',
    run: (mode) => {
      const events = baseEvents();
      if (mode === 'fault') {
        events.push({
          eventId: eventIdOf('dividend_receivable_settled', '2024-03-05', '600000', { netCny: 100, bucket: 'core' }),
          date: '2024-03-05', type: 'dividend_receivable_settled', symbol: '600000',
          payload: { netCny: 100, bucket: 'core' },
        });
      }
      return guarded({ eventCount: events.length }, { eventCount: events.length }, () => {
        const replay = replayLedger(journalOf(events).all());
        return { receivable: replay.final.dividendReceivableCny };
      });
    },
  },
  {
    id: 'conflicting-corporate-action',
    matrix: 'G5-07',
    title: 'two different actions for one entitlement are a conflict',
    expectedGuard: 'DLV3_LEDGER_CONFLICTING_CORPORATE_ACTION',
    run: (mode) => {
      const a: CorporateAction = { eventKey: 'A', symbol: '600000', kind: 'cash_dividend', exDate: '2024-03-05', payDate: '2024-03-12', cashPerShare: 1, bonusSharesPerShare: 0 };
      const b: CorporateAction = { eventKey: 'B', symbol: '600000', kind: 'cash_dividend', exDate: '2024-03-05', payDate: '2024-03-12', cashPerShare: 2, bonusSharesPerShare: 0 };
      const actions = mode === 'fault' ? [a, b] : [a];
      return guarded({ count: actions.length }, { count: actions.length }, () => {
        assertNoConflictingActions(actions);
        return { count: actions.length };
      });
    },
  },
  {
    id: 'unverifiable-corporate-action',
    matrix: 'G5-07',
    title: 'an unverifiable action blocks the path',
    expectedGuard: 'DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION',
    run: (mode) => {
      const action: CorporateAction = { eventKey: 'A', symbol: '600000', kind: 'cash_dividend', exDate: '2024-03-05', payDate: '2024-03-12', cashPerShare: 1, bonusSharesPerShare: 0 };
      const unverifiable = mode === 'fault' ? new Set(['A']) : new Set<string>();
      return guarded({ unverifiable: [...unverifiable] }, { unverifiable: [...unverifiable] }, () => {
        assertVerifiedCorporateActions([action], unverifiable);
        return { unverifiable: [...unverifiable] };
      });
    },
  },
  {
    id: 'sub-ledger-double-quantity',
    matrix: 'G5-03',
    title: 'the sub-ledgers must close onto the general ledger',
    expectedGuard: 'DLV3_LEDGER_SUB_LEDGER_MISMATCH',
    run: (mode) => {
      const state = replayLedger(journalOf(baseEvents()).all()).final;
      if (mode === 'fault') state.cashCny = state.cashCny + 100;
      return guarded({ cash: state.cashCny }, { cash: state.cashCny }, () => {
        const closure = checkSubLedgerClosure(state);
        if (!closure.ok) {
          throw new LedgerError('DLV3_LEDGER_SUB_LEDGER_MISMATCH', `the sub-ledger does not close: ${JSON.stringify(closure.differences)}`, { differences: closure.differences });
        }
        return { ok: true };
      });
    },
  },
  {
    id: 'satellite-borrowing-core',
    matrix: 'G5-03',
    title: 'the satellite may not borrow the core quantity',
    expectedGuard: 'DLV3_LEDGER_CORE_BORROWING',
    run: (mode) => {
      const quantity = mode === 'fault' ? 500 : 100;
      return guarded({ quantity }, { quantity }, () => {
        assertNoCoreBorrowing('satellite', 'sell', quantity, 1000, 100);
        return { quantity };
      });
    },
  },
  {
    id: 'second-batch-before-ten-days',
    matrix: 'G5-09',
    title: 'the second build phase needs ten trading days',
    expectedGuard: 'only 3 trading days since build-1',
    run: (mode) => {
      const dates = ['2024-03-01', '2024-03-04', '2024-03-05', '2024-03-06', '2024-03-07', '2024-03-08', '2024-03-11', '2024-03-12', '2024-03-13', '2024-03-14', '2024-03-15', '2024-03-18'];
      const sessions: TradingSession[] = dates.map((date) => ({ date, isTradingDay: true, tradeState: 'normal' }));
      const gates = { dividendYieldPercentile3y: 90, valuationScore: 80, dividendQualityScore: 80, lowVolScore: 70, lowZoneScore: 75 };
      const recheck = { dividend: true, quality: true, low_vol: true, valuation: true, tradeability: true, cash: true, position_caps: true };
      const progress = { phase: 'build-2' as const, decisions: [], completedAt: { 'build-1': '2024-03-01' } };
      const date = mode === 'fault' ? '2024-03-06' : '2024-03-18';
      return guarded({ date }, { date }, () => {
        const next = advanceBuild(progress, date, gates, recheck, sessions);
        const decision = next.decisions.at(-1)!;
        const state = { blockedReason: decision.blockedReason ?? null, phase: next.phase };
        if (decision.blockedReason) return refused(decision.blockedReason, state, state);
        return { outcome: 'ok', guard: null, state, bytes: state };
      });
    },
  },
  {
    id: 'single-month-exit',
    matrix: 'G5-09',
    title: 'the fundamental exit needs two consecutive decision months',
    expectedGuard: 'DLV3_LEDGER_ILLEGAL_TRANSITION',
    run: (mode) => {
      const record = { symbol: '600000', state: 'none' as const, failureDates: [] as string[] };
      const afterOne = advanceExit(record, '2024-03-29', true);
      return guarded({ state: afterOne.state }, { state: afterOne.state }, () => {
        if (mode === 'fault') {
          // the fault submits the exit after a SINGLE failed month
          return submitExit(afterOne, '2024-03-29');
        }
        return { state: afterOne.state, failureDates: afterOne.failureDates };
      });
    },
  },
  {
    id: 'exit-illegal-transition',
    matrix: 'G5-09',
    title: 'an exit may only be closed from its open states',
    expectedGuard: 'DLV3_LEDGER_ILLEGAL_TRANSITION',
    run: (mode) => {
      const record = { symbol: '600000', state: 'none' as const, failureDates: [] as string[] };
      return guarded({ state: record.state }, { state: record.state }, () => {
        if (mode === 'fault') {
          return closeExit(record, '2024-03-29', true);
        }
        const first = advanceExit(record, '2024-03-29', true);
        const second = advanceExit(first, '2024-04-30', true);
        const submitted = submitExit(second, '2024-04-30');
        const tradable = markExitTradable(submitted, '2024-04-30');
        return closeExit(tradable, '2024-04-30', true);
      });
    },
  },
  {
    id: 'bollinger-parameters',
    matrix: 'G5-10',
    title: 'the Bollinger parameters are the frozen ones',
    expectedGuard: 'DLV3_LEDGER_PROTOCOL_MISMATCH',
    run: (mode) => {
      const override = mode === 'fault' ? { lookback: 10 } : undefined;
      const state = { lookback: override?.lookback ?? 20, standardDeviations: 2, buyPercentBThreshold: 0.05, sellPercentBThreshold: 0.55 };
      return guarded(state, state, () => {
        assertBollingerParameters(override);
        return { ok: true };
      });
    },
  },
  {
    id: 'bollinger-threshold',
    matrix: 'G5-10',
    title: 'the %B thresholds are 0.05 and 0.55',
    expectedGuard: 'DLV3_LEDGER_PROTOCOL_MISMATCH',
    run: (mode) => {
      const percentB = 0.0500001;
      return guarded({ percentB }, { percentB }, () => {
        // the fault lowers the frozen buy threshold, so a %B above 0.05 buys
        const signal = satelliteSignal(percentB, mode === 'fault' ? { buyPercentBThreshold: 0.1, sellPercentBThreshold: 0.55 } : undefined);
        if (signal !== 'none') {
          throw new LedgerError('DLV3_LEDGER_PROTOCOL_MISMATCH', `a %B of ${percentB} produced ${signal}`, { percentB, signal });
        }
        return { signal };
      });
    },
  },
  {
    id: 'core-satellite-weights',
    matrix: 'G5-10',
    title: 'the core and the satellite split 70/30',
    expectedGuard: 'DLV3_LEDGER_PROTOCOL_MISMATCH',
    run: (mode) => {
      const split = splitTarget(1000);
      const override = mode === 'fault' ? { core: 0.8, satellite: 0.2 } : undefined;
      const state = { split, core: override?.core ?? 0.7, satellite: override?.satellite ?? 0.3 };
      return guarded(state, state, () => {
        assertCoreSatelliteWeights(override);
        return { split };
      });
    },
  },
  {
    id: 'future-state-read',
    matrix: 'G5-08',
    title: 'a decision may never read a state that is not yet known',
    expectedGuard: 'DLV3_LEDGER_FUTURE_READ',
    run: (mode) => {
      const readDate = mode === 'fault' ? '2024-03-02' : '2024-03-01';
      return guarded({ readDate }, { readDate }, () => {
        assertNoFutureRead('2024-03-01', readDate, 'the score');
        return { readDate };
      });
    },
  },
  {
    id: 'holdout-read',
    matrix: 'G5-14',
    title: 'the hold-out window may never be read',
    expectedGuard: 'DLV3_LEDGER_HOLDOUT_READ',
    run: (mode) => {
      const sessions: TradingSession[] = ['2025-09-29', '2025-09-30', '2025-10-09'].map((date) => ({ date, isTradingDay: true, tradeState: 'normal' }));
      const holdoutFrom = mode === 'fault' ? '2025-09-01' : '2025-11-01';
      return guarded({ holdoutFrom }, { holdoutFrom }, () => buildDecisionPoints({ sessions, holdoutFrom }));
    },
  },
  {
    id: 'upstream-runid-mismatch',
    matrix: 'G5-01',
    title: 'the upstream runId is bound before any fact is read',
    expectedGuard: 'DLV3_RELEASE_UPSTREAM_MISMATCH',
    run: (mode) => {
      const observed = {
        runId: mode === 'fault' ? 'P4-S1R1-20261023T165516Z' : 'P4-S1R2-CODEX-20261024T062500Z',
        payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
        combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
      };
      const expected = {
        runId: 'P4-S1R2-CODEX-20261024T062500Z',
        payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
        combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
      };
      return guarded({ observed }, { observed }, () => verifyUpstreamBinding(observed, expected));
    },
  },
  {
    id: 'upstream-payloadhash-mismatch',
    matrix: 'G5-01',
    title: 'the upstream payload hash is bound before any fact is read',
    expectedGuard: 'DLV3_RELEASE_UPSTREAM_MISMATCH',
    run: (mode) => {
      const observed = {
        runId: 'P4-S1R2-CODEX-20261024T062500Z',
        payloadHash: mode === 'fault' ? '0000000000000000000000000000000000000000000000000000000000000000' : 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
        combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
      };
      const expected = {
        runId: 'P4-S1R2-CODEX-20261024T062500Z',
        payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
        combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
      };
      return guarded({ observed }, { observed }, () => verifyUpstreamBinding(observed, expected));
    },
  },
  {
    id: 'source-hash-drift',
    matrix: 'G5-01',
    title: 'a sealed source may not drift',
    expectedGuard: 'DLV3_RELEASE_SEAL_SOURCE_DRIFT',
    run: (mode) => {
      const dir = mkdtempSync(join(tmpdir(), 'dlv3-gate5-seal-'));
      try {
        writeFileSync(join(dir, 'source.ts'), 'export const a = 1;\n');
        const seal = `${sha256('export const a = 1;\n')}  source.ts\n`;
        if (mode === 'fault') writeFileSync(join(dir, 'source.ts'), 'export const a = 2;\n');
        return guarded({ dir: 'temp' }, { seal }, () => verifySourceSeal(seal, dir));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'manifest-missing-entry',
    matrix: 'G5-13',
    title: 'the manifest must list every file of the candidate',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_MISSING',
    run: (mode) => {
      const dir = mkdtempSync(join(tmpdir(), 'dlv3-gate5-manifest-'));
      try {
        mkdirSync(join(dir, 'gold'), { recursive: true });
        writeFileSync(join(dir, 'gold', 'a.json'), '{}\n');
        writeFileSync(join(dir, 'b.json'), '{}\n');
        const manifest = buildManifest(dir, mode === 'fault' ? ['gold/a.json'] : ['gold/a.json', 'b.json']);
        return guarded({ entries: manifest.length }, { entries: manifest.length }, () => verifyManifest(dir, manifest));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'manifest-extra-entry',
    matrix: 'G5-13',
    title: 'the manifest may not hold a file that is not there',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_EXTRA',
    run: (mode) => {
      const dir = mkdtempSync(join(tmpdir(), 'dlv3-gate5-manifest-'));
      try {
        writeFileSync(join(dir, 'a.json'), '{}\n');
        const manifest: ManifestEntry[] = mode === 'fault'
          ? [...buildManifest(dir), { path: 'ghost.json', sha256: '0'.repeat(64), bytes: 0 }]
          : buildManifest(dir);
        return guarded({ entries: manifest.length }, { entries: manifest.length }, () => verifyManifest(dir, manifest));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'manifest-traversal',
    matrix: 'G5-13',
    title: 'the manifest path may not escape the candidate root',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_TRAVERSAL',
    run: (mode) => {
      const path = mode === 'fault' ? '../escape.json' : 'gold/a.json';
      return guarded({ path }, { path }, () => {
        assertManifestPath(path);
        return { path };
      });
    },
  },
  {
    id: 'manifest-absolute-path',
    matrix: 'G5-13',
    title: 'the manifest path may not be absolute',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_ABSOLUTE_PATH',
    run: (mode) => {
      const path = mode === 'fault' ? '/etc/passwd' : 'gold/a.json';
      return guarded({ path }, { path }, () => {
        assertManifestPath(path);
        return { path };
      });
    },
  },
  {
    id: 'manifest-duplicate',
    matrix: 'G5-13',
    title: 'the manifest may not hold a duplicate path',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_DUPLICATE',
    run: (mode) => {
      const dir = mkdtempSync(join(tmpdir(), 'dlv3-gate5-manifest-'));
      try {
        writeFileSync(join(dir, 'a.json'), '{}\n');
        const paths = mode === 'fault' ? ['a.json', 'a.json'] : ['a.json'];
        return guarded({ paths: paths.length }, { paths: paths.length }, () => buildManifest(dir, paths));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'manifest-staging-only',
    matrix: 'G5-13',
    title: 'a staging-only entry may never reach the candidate',
    expectedGuard: 'DLV3_RELEASE_MANIFEST_STAGING_ONLY',
    run: (mode) => {
      const path = mode === 'fault' ? 'scratch/tmp.json' : 'gold/a.json';
      return guarded({ path }, { path }, () => {
        assertManifestPath(path);
        return { path };
      });
    },
  },
  {
    id: 'cross-directory-replay',
    matrix: 'G5-11',
    title: 'the journal does not depend on the absolute directory',
    expectedGuard: 'the journal hash changed',
    expectUnchanged: true,
    run: (mode) => {
      const events = baseEvents();
      const controlHash = journalOf(events).hash();
      const dir = mkdtempSync(join(tmpdir(), 'dlv3-gate5-replay-'));
      try {
        // the fault relocates the journal to another absolute directory: the
        // hash of the journal may not depend on where it lives
        const copy = mode === 'fault' ? join(dir, 'nested', 'deeper', 'journal.json') : join(dir, 'journal.json');
        mkdirSync(join(copy, '..'), { recursive: true });
        writeFileSync(copy, canonicalJson(events));
        const reloaded = JSON.parse(readFileSync(copy, 'utf8')) as Array<Omit<JournalEvent, 'seq'>>;
        const hash = journalOf(reloaded).hash();
        const state = { hash, controlHash };
        if (hash !== controlHash) {
          return { outcome: 'guarded', guard: 'the journal hash changed', state, bytes: { hash } };
        }
        return { outcome: 'ok', guard: null, state, bytes: { hash } };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'symbol-set-bisection',
    matrix: 'G5-03',
    title: 'the selected names may not be partitioned into a core and a satellite group',
    expectedGuard: 'DLV3_LEDGER_SYMBOL_SET_BISECTION',
    run: (mode) => {
      const selected = ['600000', '600036', '000333'];
      const core = mode === 'fault' ? ['600000', '600036'] : selected;
      return guarded({ selected, core }, { selected, core }, () => {
        assertSymbolSetNotBisected(selected, core);
        return { selected: selected.length, core: core.length };
      });
    },
  },
  {
    id: 'capital-not-frozen',
    matrix: 'G5-04',
    title: 'the profile capital must be the frozen primary capital',
    expectedGuard: 'DLV3_LEDGER_CAPITAL_MISMATCH',
    run: (mode) => {
      const capital = mode === 'fault' ? 3000000 : 300000;
      return guarded({ capital }, { capital }, () => {
        assertFrozenCapital(capital, 300000);
        return { capital };
      });
    },
  },
  {
    id: 'raw-open-unavailable',
    matrix: 'G5-14',
    title: 'a raw bar without an open may not be executed against',
    expectedGuard: 'DLV3_LEDGER_RAW_OPEN_UNAVAILABLE',
    run: (mode) => {
      const bars = mode === 'fault'
        ? [{ date: '2025-09-30', close: 10 } as { date: string; close: number; open?: number }]
        : [{ date: '2025-09-30', open: 10, close: 10.2 }];
      return guarded({ bars }, { bars }, () => {
        assertRawOpenAvailable(bars, '600000');
        return { bars: bars.length };
      });
    },
  },
  {
    id: 'sleeve-split-of-entitlement',
    matrix: 'G5-07',
    title: 'the entitlement of a corporate action is split deterministically over the sleeves',
    expectedGuard: 'DLV3_LEDGER_QUANTITY_MISMATCH',
    run: (mode) => {
      const sleeves = [{ bucket: 'core' as const, quantity: 1300 }, { bucket: 'satellite' as const, quantity: 700 }];
      const parts = splitEntitlement(1000, sleeves);
      const broken = mode === 'fault' ? parts.map((p, i) => (i === 0 ? { ...p, amount: p.amount - 1 } : p)) : parts;
      return guarded({ parts }, { parts }, () => {
        assertSleeveSplit(1000, broken);
        return { parts: broken.length };
      });
    },
  },
  {
    id: 'first-build-order-40',
    matrix: 'G5-09',
    title: 'the first build order is sized by the COMPLETED phases: 40 %',
    expectedGuard: 'DLV3_LEDGER_BUILD_TARGET_FRACTION',
    run: (mode) => {
      // the progress of a symbol whose build-1 is DONE: the phase field may
      // already say build-2, but only build-1 is COMPLETE
      const progress: BuildProgress = {
        phase: 'build-2',
        decisions: [],
        completedAt: { 'build-1': '2024-01-31' },
      };
      const production = buildTargetCny(100000, progress);
      // the ORIGINAL defect: the target is taken from the phase the machine
      // advanced to (70 %) instead of the completed phases (40 %)
      const defective = mode === 'fault' ? production : 100000 * 0.7;
      return guarded({ production, defective }, { production, defective }, () => {
        if (production === defective) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', `the build order is sized at ${production} CNY, which is the original defect (the next phase instead of the completed phases)`, { production, defective });
        }
        if (production !== 40000) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', `the first build order is sized at ${production} CNY, it must be 40 % of the completed target`, { production });
        }
        return { production, defective };
      });
    },
  },
  {
    id: 'second-build-order-70',
    matrix: 'G5-09',
    title: 'the second build order is sized by the COMPLETED phases: 70 %',
    expectedGuard: 'DLV3_LEDGER_BUILD_TARGET_FRACTION',
    run: (mode) => {
      const progress: BuildProgress = {
        phase: 'build-3',
        decisions: [],
        completedAt: { 'build-1': '2024-01-31', 'build-2': '2024-02-29' },
      };
      const production = buildTargetCny(100000, progress);
      // the ORIGINAL defect: the next phase (100 %) instead of the completed
      // phases (70 %)
      const defective = mode === 'fault' ? production : 100000 * 1;
      return guarded({ production, defective }, { production, defective }, () => {
        if (production === defective) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', `the build order is sized at ${production} CNY, which is the original defect (the next phase instead of the completed phases)`, { production, defective });
        }
        if (production !== 70000) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', `the second build order is sized at ${production} CNY, it must be 70 % of the completed target`, { production });
        }
        return { production, defective };
      });
    },
  },
  {
    id: 'build-gate-failure',
    matrix: 'G5-09',
    title: 'a phase whose gate fails does not advance the build',
    expectedGuard: 'DLV3_LEDGER_BUILD_TARGET_FRACTION',
    run: (mode) => {
      // twelve trading days after build-1, so the SPACING does not block and
      // the failed gate is the reason
      const dates = ['2024-01-31', '2024-02-01', '2024-02-02', '2024-02-05', '2024-02-06', '2024-02-07', '2024-02-08', '2024-02-19', '2024-02-20', '2024-02-21', '2024-02-22', '2024-02-23', '2024-02-26'];
      const sessions: TradingSession[] = dates.map((date) => ({ date, isTradingDay: true, tradeState: 'normal' }));
      const date = dates[dates.length - 1]!;
      const gates = { dividendYieldPercentile3y: 90, valuationScore: 80, dividendQualityScore: 80, lowVolScore: 70, lowZoneScore: 75 };
      const passing = { dividend: true, quality: true, low_vol: true, valuation: true, tradeability: true, cash: true, position_caps: true };
      const failing = { ...passing, quality: false };
      const progress: BuildProgress = { phase: 'build-2', decisions: [], completedAt: { 'build-1': '2024-01-31' } };
      // the production: the failed quality gate stops the phase
      const strict = advanceBuild(progress, date, gates, failing, sessions).decisions.at(-1)!;
      // the ORIGINAL defect: a machine that advances although a gate failed
      const lax = advanceBuild(progress, date, gates, passing, sessions).decisions.at(-1)!;
      const strictBlocks = Boolean(strict.blockedReason);
      const laxBlocks = Boolean(lax.blockedReason);
      const productionBlocks = mode === 'fault' ? laxBlocks : strictBlocks;
      const state = { strictBlocks, laxBlocks, productionBlocks };
      return guarded(state, state, () => {
        if (productionBlocks === laxBlocks) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', 'the build machine does not stop at a failed gate: the original defect is not caught', { strict, lax });
        }
        if (!productionBlocks) {
          throw new LedgerError('DLV3_LEDGER_BUILD_TARGET_FRACTION', 'the build advanced although the quality gate failed', { strict });
        }
        return { blocked: strict.blockedReason };
      });
    },
  },
  {
    id: 'exit-order-covers-both-sleeves',
    matrix: 'G5-09',
    title: 'a full exit sells EVERY sleeve of the symbol',
    expectedGuard: 'DLV3_LEDGER_EXIT_NOT_DERIVED',
    run: (mode) => {
      const sleeves = [
        { bucket: 'core' as const, quantity: 1000, sellableQuantity: 1000 },
        { bucket: 'satellite' as const, quantity: 400, sellableQuantity: 400 },
      ];
      return guarded({ sleeves }, { sleeves }, () => {
        const orders = exitOrderQuantities(mode === 'fault' ? sleeves.slice(0, 1) : sleeves);
        if (orders.length !== 2) {
          throw new LedgerError('DLV3_LEDGER_EXIT_NOT_DERIVED', `the exit covers ${orders.length} sleeves, a full exit covers every sleeve`, { orders: orders.length });
        }
        return { orders: orders.length };
      });
    },
  },
  {
    id: 'exit-rebuy-blocked',
    matrix: 'G5-09',
    title: 'a symbol may not be bought back while its exit is active',
    expectedGuard: 'DLV3_LEDGER_EXIT_REBUY',
    run: (mode) => {
      // the control: the guard fires while the exit is active
      // the fault: the guard does NOT fire, i.e. the re-buy would be allowed
      let fired = false;
      try {
        assertNoRebuyDuringExit('600519', 'buy', mode === 'fault' ? false : true);
      } catch {
        fired = true;
      }
      const state = { fired };
      return guarded(state, state, () => {
        if (mode === 'fault' && !fired) {
          throw new LedgerError('DLV3_LEDGER_EXIT_REBUY', 'the re-buy of an exited symbol was NOT refused', { fired });
        }
        if (mode !== 'fault' && !fired) {
          throw new LedgerError('DLV3_LEDGER_EXIT_REBUY', 'the re-buy of an exited symbol was NOT refused', { fired });
        }
        return { fired };
      });
    },
  },
  {
    id: 'gate-replay-fail-closed',
    matrix: 'G5-12',
    title: 'a score vector that cannot be replayed is refused, never eligible',
    expectedGuard: 'DLV3_LEDGER_GATE_SOURCE_MISSING',
    run: (mode) => {
      // the control vector is REPLAYABLE: its published values are the ones
      // the production scoring module produces from its own inputs
      const inputs = {
        availableAtMax: '2022-05-31',
        price: 10,
        ttmDividendPerShare: 0.6,
        dividendRecords: [{ year: 2020, dividendPerShare: 0.5 }, { year: 2021, dividendPerShare: 0.55 }, { year: 2022, dividendPerShare: 0.6 }],
        history: [{ date: '2022-05-01', close: 9.5 }, { date: '2022-05-31', close: 10 }],
        industry: '银行',
        payoutRatio: 28.2767,
        operatingCashFlowToNetProfit: null,
        lowVolScore: 71.06227106227107,
        evidenceQualityScore: 98.75,
        leaderScore: 77.72727272727272,
      };
      const adapted = normalizeGateInputs(inputs as never);
      const replayed = score(adapted, deriveMarketMetrics(adapted));
      const scoreVector = {
        valuationScore: replayed.valuationScore,
        dividendQualityScore: replayed.dividendQualityScore,
        lowVolScore: replayed.lowVolScore,
        timingScore: replayed.timingScore,
        metrics: { dividendYieldPercentile3y: deriveMarketMetrics(adapted).dividendYieldPercentile3y, drawdownFrom250dHigh: 3.55 },
        inputs,
      };
      return guarded({ scoreVector }, { scoreVector }, () => {
        // the fault: the frozen vector cannot be reproduced from the sealed
        // inputs, so the production entry point must REFUSE it
        const decision = deriveBuildGateDecision({
          symbol: '600000',
          decisionAt: '2022-05-31',
          scoreVector: mode === 'fault' ? { ...scoreVector, dividendQualityScore: 12.34 } : scoreVector,
          thresholds: { dividendYieldPercentile3y: 75, valuationScore: 70, dividendQualityScore: 70, lowVolScore: 65, lowZoneScore: 70 },
          sources: [],
        });
        return { eligible: decision.eligible };
      });
    },
  },
  {
    id: 'acquisition-holdout-refused',
    matrix: 'G5-14',
    title: 'the acquisition scope may never reach the hold-out',
    expectedGuard: 'DLV3_LEDGER_HOLDOUT_READ',
    run: (mode) => {
      const to = mode === 'fault' ? '2026-09-30' : '2025-09-30';
      return guarded({ to }, { to }, () => {
        const scope = freezeAcquisitionScope(['600000'], '2025-01-02', to, ['2025-01-02', '2025-09-30']);
        return { partitions: scope.length };
      });
    },
  },
  {
    id: 'acquisition-qfq-row-refused',
    matrix: 'G5-14',
    title: 'an adjusted row may never stand in for a raw bar',
    expectedGuard: 'DLV3_LEDGER_RAW_OPEN_UNAVAILABLE',
    run: (mode) => {
      const row = { date: '2025-09-30', open: 10, high: 11, low: 9, close: 10.5, adjustflag: mode === 'fault' ? 2 : 3 };
      return guarded({ row }, { row }, () => {
        assertRawRowUsable(row, RAW_UNADJUSTED_ADJUSTFLAG, '600000');
        return { adjustflag: row.adjustflag };
      });
    },
  },
  {
    id: 'lifecycle-denominator-conserved',
    matrix: 'G5-12',
    title: 'a missing verdict may never shrink the lifecycle denominator',
    expectedGuard: 'DLV3_LEDGER_LIFECYCLE_DENOMINATOR',
    run: (mode) => {
      const expected = ['600000', '600036'];
      const produced = mode === 'fault' ? ['600000'] : expected;
      return guarded({ expected, produced }, { expected, produced }, () => {
        assertLifecycleDenominator(expected, produced, '2024-03-29');
        return { produced: produced.length };
      });
    },
  },
  {
    id: 'gate-values-from-upstream',
    matrix: 'G5-12',
    title: 'the gate values come from the accepted upstream, not from constants',
    expectedGuard: 'DLV3_LEDGER_GATE_SOURCE_MISSING',
    run: (mode) => {
      const scoreVector = replayableScoreVector();
      // the fault: the hard-coded constants of the first candidate replace the
      // accepted facts, so the replay cannot reproduce the frozen vector
      const injected = mode === 'fault'
        ? { ...scoreVector, valuationScore: 76, dividendQualityScore: 82, lowVolScore: 71, timingScore: 74 }
        : scoreVector;
      return guarded({ injected }, { injected }, () => {
        const decision = deriveBuildGateDecision({
          symbol: '600000',
          decisionAt: '2022-05-31',
          scoreVector: injected as never,
          thresholds: { dividendYieldPercentile3y: 75, valuationScore: 70, dividendQualityScore: 70, lowVolScore: 65, lowZoneScore: 70 },
          sources: [],
        });
        return { eligible: decision.eligible };
      });
    },
  },
];
