/**
 * The C1-T operational shadow — the golden fixture.
 *
 * Three deterministic scenarios that exercise, in one run:
 *
 *   - the T+1 rule: an order is decided at a close and executed at a LATER open;
 *   - the whole lot: a buy is a whole number of 100 shares, and the residue stays idle;
 *   - a FULL liquidation: a sell may carry the odd remainder of the position;
 *   - a HALTED session: the intent is not filled and is retried;
 *   - a LIMIT-UP session: a buy is not filled and the order expires;
 *   - the RETRY WINDOW: an order waits at most five trading days and expires on the sixth;
 *   - a SELL with the seller stamp duty;
 *   - the commission, the minimum commission and the dividend tax;
 *   - a CASH DIVIDEND: a receivable first, the cash on the pay date;
 *   - a STOCK DIVIDEND: the lot quantity grows and the acquisition date does not;
 *   - the DAILY NAV of every session;
 *   - a corporate action that is ANNOUNCED BUT NOT YET EFFECTIVE: it may not be booked
 *     before its effective date.
 *
 * The expected values are NOT written down here: they are recomputed by the accepted Gate
 * 5/6 ledger, and the fixture asserts the conservation, the cash path and the lot lineage
 * against it. A hard-coded expectation would only test the fixture.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { C1T_SHADOW_INITIAL_EQUITY_FEN } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.js';
import { C1T_SHADOW_LEASE_SCOPE } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import type { C1TShadowStartReceipt, VerifiedStart } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/contracts.js';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';
import type { C1TPlanInput } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';
import { buildC1TReviewPlan } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { replayP4Ledger } from '../../../src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.js';
import { recordPrediction } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import { recordRealization } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/realization.js';
import { assertStartReceipt, buildStartReceipt } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.js';
import { canonicalJson, sha256 } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/identity.js';
import type { OperationalShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/store.js';

export interface GoldenSession {
  readonly date: string;
  readonly session: TradingSessionLike;
  /** the raw open of every symbol, in fen per share */
  readonly opensFen: Record<string, number>;
  /** the raw close of every symbol, in fen per share */
  readonly closesFen: Record<string, number>;
  /** the benchmark total return of the session, in basis points */
  readonly benchmarkB0Bps: number;
  readonly benchmarkB1Bps: number;
  /**
   * the corporate actions that are EFFECTIVE on this date.
   * An action with a LATER ex-date is ANNOUNCED BUT NOT YET EFFECTIVE: the fixture keeps
   * it on the day it is announced so that the refusal of the early booking is observable.
   */
  readonly corporateActions: readonly {
    eventKey: string;
    symbol: string;
    kind: 'cash_dividend' | 'stock_dividend';
    exDate: string;
    payDate: string;
    /** the cash dividend, in FEN per share */
    cashPerShareFen?: number;
    /** the bonus shares, per share */
    bonusPerShare?: number;
  }[];
}

/** The trade states of the accepted ledger. */
export type TradeStateLike = 'normal' | 'suspended' | 'limit_up_locked' | 'limit_down_locked' | 'unknown';

export interface TradingSessionLike {
  readonly date: string;
  readonly isTradingDay: boolean;
  readonly tradeState: TradeStateLike;
}

/** The deterministic session list of the golden fixture. */
export const GOLDEN_SESSIONS: readonly GoldenSession[] = Object.freeze([
  Object.freeze({
    // The DECISION date: the plan is taken at the close of this day.
    date: '2026-01-05',
    session: { date: '2026-01-05', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1000, '600036': 2000 },
    closesFen: { '600000': 1010, '600036': 1990 },
    benchmarkB0Bps: 0, benchmarkB1Bps: 5,
    corporateActions: [],
  }),
  Object.freeze({
    // The buyer is HALTED: the intent waits and is retried.
    date: '2026-01-06',
    session: { date: '2026-01-06', isTradingDay: true, tradeState: 'suspended' as TradeStateLike },
    opensFen: { '600000': 1010, '600036': 2000 },
    closesFen: { '600000': 1020, '600036': 2000 },
    benchmarkB0Bps: 5, benchmarkB1Bps: 8,
    corporateActions: [],
  }),
  Object.freeze({
    // The buyer is at the LIMIT UP: a buy may not be filled and the order waits.
    date: '2026-01-07',
    session: { date: '2026-01-07', isTradingDay: true, tradeState: 'limit_up_locked' as TradeStateLike },
    opensFen: { '600000': 1020, '600036': 2010 },
    closesFen: { '600000': 1030, '600036': 2000 },
    benchmarkB0Bps: 8, benchmarkB1Bps: 6,
    corporateActions: [],
  }),
  Object.freeze({
    // The cash dividend is ANNOUNCED. Its effective date is the next session, so it may
    // not be booked on this date.
    date: '2026-01-08',
    session: { date: '2026-01-08', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1030, '600036': 2010 },
    closesFen: { '600000': 1040, '600036': 2010 },
    benchmarkB0Bps: 6, benchmarkB1Bps: 9,
    corporateActions: [
      {
        eventKey: '600000|cash|2026-01-09', symbol: '600000', kind: 'cash_dividend' as const,
        exDate: '2026-01-09', payDate: '2026-01-12', cashPerShareFen: 20,
      },
    ],
  }),
  Object.freeze({
    // The dividend is EFFECTIVE: the receivable appears.
    date: '2026-01-09',
    session: { date: '2026-01-09', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1040, '600036': 2020 },
    closesFen: { '600000': 1045, '600036': 2010 },
    benchmarkB0Bps: 9, benchmarkB1Bps: 12,
    corporateActions: [
      {
        eventKey: '600000|cash|2026-01-09', symbol: '600000', kind: 'cash_dividend' as const,
        exDate: '2026-01-09', payDate: '2026-01-12', cashPerShareFen: 20,
      },
    ],
  }),
  Object.freeze({
    // The receivable is SETTLED, and the stock dividend arrives. The bonus is 12.5 % of
    // 400 shares: 50 shares, so the position carries an ODD remainder.
    date: '2026-01-12',
    session: { date: '2026-01-12', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1045, '600036': 2010 },
    closesFen: { '600000': 1050, '600036': 2020 },
    benchmarkB0Bps: 12, benchmarkB1Bps: 10,
    corporateActions: [
      {
        eventKey: '600000|stock|2026-01-12', symbol: '600000', kind: 'stock_dividend' as const,
        exDate: '2026-01-12', payDate: '2026-01-12', bonusPerShare: 0.125,
      },
    ],
  }),
  Object.freeze({
    // The sells are filled: the dividend tax is charged and the odd remainder is carried.
    date: '2026-01-13',
    session: { date: '2026-01-13', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1050, '600036': 2020 },
    closesFen: { '600000': 1060, '600036': 2030 },
    benchmarkB0Bps: 10, benchmarkB1Bps: 15,
    corporateActions: [],
  }),
]);

/**
 * The RETRY WINDOW scenario: six sessions that never trade.
 *
 * The order waits on day 1 to day 5 and EXPIRES on day 6.
 */
export const GOLDEN_RETRY_SESSIONS: readonly GoldenSession[] = Object.freeze([
  Object.freeze({
    date: '2026-02-02',
    session: { date: '2026-02-02', isTradingDay: true, tradeState: 'normal' as TradeStateLike },
    opensFen: { '600000': 1000 }, closesFen: { '600000': 1000 },
    benchmarkB0Bps: 0, benchmarkB1Bps: 0, corporateActions: [],
  }),
  ...['2026-02-03', '2026-02-04', '2026-02-05', '2026-02-06', '2026-02-09', '2026-02-10'].map((date) => Object.freeze({
    date,
    session: { date, isTradingDay: true, tradeState: 'suspended' as TradeStateLike },
    opensFen: { '600000': 1000 }, closesFen: { '600000': 1000 },
    benchmarkB0Bps: 0, benchmarkB1Bps: 0, corporateActions: [],
  })),
]);

/** The trading sessions of the fixture, for the accepted scheduler. */
export const GOLDEN_TRADING_SESSIONS: readonly TradingSessionLike[] = GOLDEN_SESSIONS.map((entry) => entry.session);

/** The candidate set of the fixture: two names, one industry, within the C1 caps. */
export const GOLDEN_CANDIDATES = Object.freeze([
  Object.freeze({ symbol: '600000', industryCode: 'BANK', score: 92, proposedWeight: 0.05 }),
  Object.freeze({ symbol: '600036', industryCode: 'BANK', score: 88, proposedWeight: 0.05 }),
]);

/**
 * The candidate set of the LAST session of the fixture.
 *
 * The target of 600000 is reduced, so the session has to SELL: the fixture exercises the
 * seller stamp duty, the dividend tax, the T+1 rule and the full liquidation with the odd
 * remainder.
 */
export const GOLDEN_CANDIDATES_REDUCED = Object.freeze([
  Object.freeze({ symbol: '600000', industryCode: 'BANK', score: 92, proposedWeight: 0.02 }),
]);

/** The B1 history of the fixture: strictly before the decision instant. */
export function goldenB1History(): { date: string; close: number }[] {
  const out: { date: string; close: number }[] = [];
  const start = Date.UTC(2025, 0, 1);
  for (let index = 0; index < 220; index += 1) {
    const date = new Date(start + index * 86400_000).toISOString().slice(0, 10);
    out.push({ date, close: 100 + index * 0.1 });
  }
  return out;
}

/** A clock the tests control. The CLI never has one. */
export class FixedClock {
  constructor(private current: Date) {}
  now(): Date { return new Date(this.current); }
  set(value: Date | string): void { this.current = new Date(value); }
  advanceMinutes(minutes: number): void { this.current = new Date(this.current.getTime() + minutes * 60_000); }
}

/**
 * A DISPOSABLE shadow root under the verified candidate root.
 *
 * The store only accepts a path under the candidate root the verified start pins, so the
 * disposable databases of the tests live there and are removed afterwards.
 */
export function temporaryShadowRoot(start: VerifiedStart, prefix: string): string {
  const root = resolve(start.candidateRoot, '.test-scratch', mkdtempSync(join(tmpdir(), prefix)).split('/').pop() ?? prefix);
  return root;
}

/** Remove a disposable shadow root. */
export function removeShadowRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

/** The decision date and the effective date of the first shadow session. */
export const SHADOW_DECISION_DATE = '2026-10-30';
export const SHADOW_EFFECTIVE_DATE = '2026-11-02';

/** The moment a prediction may be written at, and the moment it may not. */
export const PREDICTION_WINDOW = Object.freeze({
  allowed: '2026-11-02T01:14:59.000Z',
  late: '2026-11-02T01:15:00.000Z',
});

/** The opening state of the operational shadow: cash only, nothing else. */
export function goldenOpeningState(): {
  cashFen: number;
  positions: [];
  lots: [];
  receivables: [];
  unsettledCashFen: number;
} {
  return {
    cashFen: C1T_SHADOW_INITIAL_EQUITY_FEN,
    positions: [],
    lots: [],
    receivables: [],
    unsettledCashFen: 0,
  };
}

/** The plan INPUT of the accepted builder. */
export function goldenPlanInput(options: {
  decisionAt: string;
  candidates?: readonly { symbol: string; industryCode: string; score: number; proposedWeight: number }[];
  positions?: readonly { symbol: string; weight: number; reconciled: boolean }[];
}): C1TPlanInput {
  return {
    decisionAt: options.decisionAt,
    releaseIdentity: C1T_RELEASE_IDENTITY,
    selectorIdentity: C1T_SELECTOR_IDENTITY,
    marketCloseComplete: true,
    b1History: goldenB1History(),
    positions: options.positions ?? [],
    candidates: options.candidates ?? GOLDEN_CANDIDATES,
  };
}

/** The session facts of one golden session. */
export function goldenSessionFacts(session: GoldenSession): {
  tradingDate: string;
  session: { date: string; isTradingDay: boolean; tradeState: TradeStateLike };
  opensFen: Record<string, number>;
  closesFen: Record<string, number>;
  benchmarkB0Bps: number;
  benchmarkB1Bps: number;
  corporateActions: readonly {
    eventKey: string; symbol: string; kind: 'cash_dividend' | 'stock_dividend';
    exDate: string; payDate: string; cashPerShareFen?: number; bonusPerShare?: number;
  }[];
} {
  return {
    tradingDate: session.date,
    session: session.session,
    opensFen: { ...session.opensFen },
    closesFen: { ...session.closesFen },
    benchmarkB0Bps: session.benchmarkB0Bps,
    benchmarkB1Bps: session.benchmarkB1Bps,
    corporateActions: session.corporateActions.map((action) => ({ ...action })),
  };
}

/** A byte-bound raw-source envelope for one realized golden session. */
export function realizationEnvelopeForFacts(
  facts: ReturnType<typeof goldenSessionFacts>,
  strategyVersion = 'dlv3.c1t-operational-shadow.v1.1',
) {
  const contentHash = sha256(canonicalJson(facts));
  return {
    envelopeId: `realization-facts-${facts.tradingDate}-${contentHash.slice(0, 16)}`,
    domain: 'session_facts',
    identity: `${strategyVersion}|${facts.tradingDate}`,
    factDate: facts.tradingDate,
    contentHash,
    provider: 'golden_fixture_raw_source',
    request: { method: 'golden_fixture', tradingDate: facts.tradingDate },
    retrievedAt: `${facts.tradingDate}T09:30:00.000Z`,
    availableAt: `${facts.tradingDate}T09:00:00.000Z`,
    effectiveAt: `${facts.tradingDate}T09:00:00.000Z`,
    rawBytesSha256: contentHash,
    envelope: facts as unknown as Record<string, unknown>,
  };
}

export function goldenRealizationEnvelope(session: GoldenSession, strategyVersion?: string) {
  return realizationEnvelopeForFacts(goldenSessionFacts(session), strategyVersion);
}

/** The immutable envelope of one golden session: the fixture's own input exact-set. */
export function goldenEnvelope(session: GoldenSession): {
  envelopeId: string; domain: string; identity: string; factDate: string;
  contentHash: string; provider: string; request: Record<string, unknown>;
  retrievedAt: string; availableAt: string; effectiveAt: string;
  rawBytesSha256: string; envelope: Record<string, unknown>;
} {
  return {
    envelopeId: `envelope-golden-${session.date}`,
    domain: 'raw_ohlc_trade_state',
    identity: `600000|${session.date}`,
    factDate: session.date,
    contentHash: 'a'.repeat(64),
    provider: 'golden_fixture',
    request: { method: 'golden_fixture' },
    retrievedAt: `${session.date}T07:00:00.000Z`,
    availableAt: `${session.date}T06:00:00.000Z`,
    effectiveAt: `${session.date}T07:00:00.000Z`,
    rawBytesSha256: 'b'.repeat(64),
    envelope: { opensFen: session.opensFen, closesFen: session.closesFen },
  };
}

/**
 * The VERIFIED START of the tests.
 *
 * It is issued once and reused: the binding reads the authoritative artifacts, and the
 * tests do not need to repeat that for every case.
 */
let cachedStart: VerifiedStart | null = null;
export function verifiedStart(): VerifiedStart {
  if (!cachedStart) cachedStart = assertStartReceipt(buildStartReceipt());
  return cachedStart;
}

/** The result of one golden session. */
export interface GoldenSessionResult {
  readonly date: string;
  readonly predictionId: string;
  readonly predictionStatus: string;
  readonly realizationStatus: string;
  readonly revisionId: string;
  readonly revision: number;
  readonly navFen: number;
  readonly cashFen: number;
  readonly receivableFen: number;
  readonly marketValueFen: number;
  readonly conservationErrorFen: number;
  readonly deferredActions: readonly string[];
  readonly dailyNav: readonly { tradingDate: string; navFen: number; cashFen: number; receivableFen: number; marketValueFen: number }[];
}

/**
 * Run the whole golden fixture through the shadow.
 *
 * Every session is planned at the close of the PREVIOUS session, the prediction is written
 * before the 09:15 boundary of the session it realizes, and the realization is written
 * after the close. The clock is injected: the fixture never reads the wall clock.
 */
export function runGoldenFixture(
  store: OperationalShadowStore,
  start: VerifiedStart,
  strategyVersion = 'dlv3.c1t-operational-shadow.v1.1',
  sessions: readonly GoldenSession[] = GOLDEN_SESSIONS,
  candidates: readonly { symbol: string; industryCode: string; score: number; proposedWeight: number }[] = GOLDEN_CANDIDATES,
  leaseToken = 'golden-lease-token',
): GoldenSessionResult[] {
  const results: GoldenSessionResult[] = [];
  for (let index = 1; index < sessions.length; index += 1) {
    const session = sessions[index]!;
    const previous = sessions[index - 1]!;
    const last = index === sessions.length - 1;

    // The holding of the previous close, computed from the canonical journal: it is the
    // ONLY state.
    const journal = store.canonicalJournal();
    const positions: Array<{ symbol: string; weight: number; reconciled: boolean }> = [];
    if (journal.length > 0) {
      const replay = replayP4Ledger(journal);
      const equity = replay.final.totalEquityFen;
      for (const position of replay.final.positions.values()) {
        if (position.quantity <= 0) continue;
        const value = position.quantity * (replay.final.marks.get(position.symbol) ?? 0);
        positions.push({ symbol: position.symbol, weight: equity > 0 ? value / equity : 0, reconciled: true });
      }
    }

    const planInput = goldenPlanInput({
      decisionAt: previous.date,
      candidates: last && sessions === GOLDEN_SESSIONS ? GOLDEN_CANDIDATES_REDUCED : candidates,
      positions,
    });

    const prediction = recordPrediction(store, {
      decisionDate: previous.date,
      effectiveDate: session.date,
      strategyVersion,
      planInput,
      envelopes: [goldenEnvelope(previous)],
      receipt: start,
      leaseToken,
      clock: new FixedClock(new Date(`${session.date}T01:14:00.000Z`)),
    });

    const realization = recordRealization(store, {
      prediction: prediction.receipt,
      facts: goldenSessionFacts(session),
      factEnvelope: goldenRealizationEnvelope(session),
      opening: goldenOpeningState(),
      strategyVersion,
      provenance: 'bootstrap',
      start,
      leaseToken,
      clock: new FixedClock(new Date(`${session.date}T10:00:00.000Z`)),
    });

    results.push({
      date: session.date,
      predictionId: prediction.receipt.predictionId,
      predictionStatus: prediction.status,
      realizationStatus: realization.status,
      revisionId: realization.revisionId,
      revision: realization.revision,
      navFen: realization.dailyNav.navFen,
      cashFen: realization.dailyNav.cashFen,
      receivableFen: realization.dailyNav.receivableFen,
      marketValueFen: realization.dailyNav.marketValueFen,
      conservationErrorFen: realization.conservationErrorFen,
      deferredActions: realization.deferredActions,
      dailyNav: [
        {
          tradingDate: realization.dailyNav.tradingDate, navFen: realization.dailyNav.navFen,
          cashFen: realization.dailyNav.cashFen, receivableFen: realization.dailyNav.receivableFen,
          marketValueFen: realization.dailyNav.marketValueFen,
        },
      ],
    });
  }
  return results;
}

/** Take the lease of the shadow for the fixtures. */
export function takeGoldenLease(store: OperationalShadowStore, now = '2026-01-05T00:00:00.000Z'): boolean {
  return store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'golden', 'golden-lease-token', '2099-01-01T00:00:00.000Z', now);
}

/** The plan of one golden session, built by the ACCEPTED builder. */
export function goldenPlan(decisionAt: string): ReturnType<typeof buildC1TReviewPlan> {
  return buildC1TReviewPlan(goldenPlanInput({ decisionAt }));
}

export type { C1TShadowStartReceipt };
