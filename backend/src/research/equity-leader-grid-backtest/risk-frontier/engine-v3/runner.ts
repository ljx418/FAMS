/**
 * ELG-E3 — the producer's fixture runner.
 *
 * The runner converts one sealed diagnostic fixture into the E3 fixture form, runs every
 * session of it and returns the canonical journal, the final state and the session-state
 * digests. It also builds the stage-owned allocation-failure fixture of contract 92 §12.
 */

import { e3CanonicalDigest, e3CanonicalJson, e3DeterministicId } from '../shared-v3/canonical.js';
import { E3_SCHEMA_IDS } from '../shared-v3/constants.js';
import {
  E3Chain,
  E3CompanyActionFact,
  E3Event,
  E3Fill,
  E3Fixture,
  E3Liability,
  E3Lot,
  E3MarketFact,
  E3Order,
  E3PositionPolicy,
  E3ProjectedState,
  E3Receivable,
  E3Reservation,
  E3Resolution,
  E3RiskState,
  E3Session,
  E3SessionClose,
  E3SymbolFact,
} from '../shared-v3/types.js';
import {
  E3Working,
  e3InitialWorking,
  e3ProjectState,
  e3StateDigest,
} from './projector.js';
import { e3EmitGenesis, e3RunSession } from './session.js';

/** One journal entry of the root artifact. */
export interface E3JournalEntry {
  readonly fixtureId: string;
  readonly sourceFixtureSha256: string;
  readonly sessionCount: number;
  readonly eventCount: number;
  readonly events: readonly E3Event[];
}

/** The result of one fixture run. */
export interface E3RunResult {
  readonly fixtureId: string;
  readonly sourceFixtureSha256: string;
  readonly journal: E3JournalEntry;
  readonly finalState: E3ProjectedState;
  readonly sessionStateSha256s: readonly string[];
  readonly events: readonly E3Event[];
}

/** The raw diagnostic fixture of the E2 form. */
interface E3RawDiagnostic {
  readonly schemaVersion: string;
  readonly fixtureId: string;
  readonly sourceFixturePath: string;
  readonly sourceFixtureSha256: string;
  readonly armId: string;
  readonly cellId: string;
  readonly costSliceId: string;
  readonly depthProfileId: string;
  readonly durationPolicyId: string;
  readonly initialization: {
    readonly initialCashFen: number;
    readonly orders: readonly E3Order[];
    readonly reservations: readonly E3Reservation[];
    readonly attempts: readonly {
      readonly attemptId: string;
      readonly orderId: string;
      readonly attemptNo: number;
      readonly sessionIndex: number;
      readonly outcome: string;
      readonly reasonCode: string | null;
      readonly requestedQty: number;
      readonly remainingBeforeQty: number;
      readonly maxFillQty: number | null;
      readonly filledQty: number;
      readonly rawOpenFen: number | null;
    }[];
    readonly fills: readonly E3Fill[];
    readonly lots: readonly E3Lot[];
    readonly chains: readonly E3Chain[];
    readonly receivables: readonly E3Receivable[];
    readonly liabilities: readonly E3Liability[];
    readonly appliedActions: readonly {
      readonly actionId: string;
      readonly factSha256: string;
      readonly symbol: string;
      readonly actionType: string;
      readonly effectiveSessionIndex: number;
      readonly appliedEventId: string;
    }[];
    readonly positionPolicies: readonly E3PositionPolicy[];
    readonly riskStates: readonly E3RiskState[];
  };
  readonly sessions: readonly {
    readonly sessionIndex: number;
    readonly sessionDate: string;
    readonly sessionCloseAt: string;
    readonly isCanonicalSession: boolean;
    readonly sessionFact: {
      readonly factId: string;
      readonly factSha256: string;
      readonly sessionIndex: number;
      readonly sessionDate: string;
      readonly sessionCloseAt: string;
      readonly isCanonicalSession: boolean;
      readonly regime: string;
      readonly breadth20Ppm: number;
      readonly breadth60Ppm: number;
      readonly selectedSymbols: readonly string[];
      readonly symbolWeights: readonly { readonly symbol: string; readonly weightPpm: number }[];
    };
    readonly symbolFacts: readonly E3SymbolFact[];
    readonly companyActionFacts: readonly E3CompanyActionFact[];
    readonly expectedVectorId: string;
  }[];
}

/**
 * Convert one diagnostic fixture into the E3 fixture form.
 *
 * The conversion is MECHANICAL and lossless: the schema identifier changes, the opening
 * attempt rows become resolution rows and every other byte is carried over. No expected
 * event of the rejected E2 is carried over.
 */
export function e3ConvertDiagnosticFixture(raw: unknown): E3Fixture {
  const source = raw as E3RawDiagnostic;
  const attemptResolutions: E3Resolution[] = source.initialization.attempts.map((attempt) => ({
    resolutionId: e3DeterministicId([
      'e3-resolution',
      source.fixtureId,
      attempt.orderId,
      attempt.attemptNo,
      attempt.sessionIndex,
    ]),
    orderId: attempt.orderId,
    attemptNo: attempt.attemptNo,
    sessionIndex: attempt.sessionIndex,
    kind: attempt.outcome === 'FILLED' || attempt.outcome === 'PARTIAL' ? 'FILL_COMMITTED' : 'NO_FILL_TERMINATED',
    proposedQty: attempt.filledQty,
    rawOpenFen: attempt.rawOpenFen,
    maxFillQty: attempt.maxFillQty,
    reasonCode: (attempt.reasonCode ?? 'ZERO_PROPOSAL') as E3Resolution['reasonCode'],
    fillId: null,
  }));
  return {
    schemaVersion: E3_SCHEMA_IDS.fixture,
    fixtureId: source.fixtureId,
    sourceFixturePath: source.sourceFixturePath,
    sourceFixtureSha256: source.sourceFixtureSha256,
    armId: source.armId,
    cellId: source.cellId,
    costSliceId: source.costSliceId,
    depthProfileId: source.depthProfileId,
    durationPolicyId: source.durationPolicyId,
    initialization: {
      initialCashFen: source.initialization.initialCashFen,
      orders: source.initialization.orders,
      reservations: source.initialization.reservations,
      attemptResolutions,
      fills: source.initialization.fills,
      lots: source.initialization.lots,
      chains: source.initialization.chains,
      receivables: source.initialization.receivables,
      liabilities: source.initialization.liabilities,
      appliedActions: source.initialization.appliedActions,
      positionPolicies: source.initialization.positionPolicies,
      riskStates: source.initialization.riskStates,
    },
    sessions: source.sessions as readonly E3Session[],
  };
}

/**
 * The stage-owned allocation-failure fixture of contract 92 §12.
 *
 * The fixture starts from ONE settled 100-share tactical lot and TWO valid due sell
 * orders for the same symbol. The higher-priority risk liquidation consumes the entire
 * lot; the lower-priority tier-1 order obtains `proposedQty=100` from the same immutable
 * market fact and finds ZERO allocatable quantity. The expected result is one risk
 * `ORDER_FILL_COMMITTED`, one tier `ORDER_NO_FILL_TERMINATED` with the reason
 * `ALLOCATION_INSUFFICIENT`, unchanged tier flags, no second fill and exact conservation.
 */
export function e3BuildAllocationFailureFixture(): E3Fixture {
  const fixtureId = 'positive-proposal-allocation-failure';
  const cellId = 'ELG-C4-CONTROL|BASE|OFF';
  const symbol = '600001';
  const rawOpenFen = 2000;
  const qty = 100;
  const notionalFen = rawOpenFen * qty;
  const costFen = 10;
  const lotId = e3DeterministicId(['e3-lot', fixtureId, cellId, 'seed-lot']);
  const liquidationOrderId = e3DeterministicId([
    'e3-order',
    fixtureId,
    cellId,
    symbol,
    'liquidation',
    'tactical',
    0,
  ]);
  const tierOrderId = e3DeterministicId([
    'e3-order',
    fixtureId,
    cellId,
    symbol,
    'tactical',
    'PROFIT_TIER_1',
    0,
  ]);
  const lot: E3Lot = {
    lotId,
    symbol,
    sleeve: 'tactical',
    owningChainId: null,
    acquiredSessionIndex: 0,
    settlesAtSessionIndex: null,
    qty,
    settledQty: qty,
    remainingRawBasisFen: notionalFen,
    allocatedBuyCostFen: costFen,
    realizedPnlFen: 0,
  };
  const liquidationOrder: E3Order = {
    orderId: liquidationOrderId,
    chainId: null,
    generation: 0,
    symbol,
    sleeve: 'tactical',
    side: 'sell',
    orderType: 'MARKETABLE_RAW_OPEN_SELL',
    reason: 'PORTFOLIO_DEPTH_EXIT',
    requestedQty: qty,
    filledQty: 0,
    remainingQty: qty,
    limitPriceFen: null,
    createdSessionIndex: 0,
    earliestSessionIndex: 0,
    state: 'SUBMITTED',
  };
  const tierOrder: E3Order = {
    orderId: tierOrderId,
    chainId: null,
    generation: 0,
    symbol,
    sleeve: 'tactical',
    side: 'sell',
    orderType: 'MARKETABLE_RAW_OPEN_SELL',
    reason: 'PROFIT_TIER_1',
    requestedQty: qty,
    filledQty: 0,
    remainingQty: qty,
    limitPriceFen: null,
    createdSessionIndex: 0,
    earliestSessionIndex: 0,
    state: 'SUBMITTED',
  };
  const policy: E3PositionPolicy = {
    symbol,
    lastVerifiedRawCloseFen: rawOpenFen,
    signalPeakRawFen: null,
    profitTier1Taken: false,
    profitTier2Taken: false,
    liquidationGeneration: 0,
  };
  const sessionFact = {
    factId: `fact|${fixtureId}|session|0`,
    factSha256: e3CanonicalDigest({
      factId: `fact|${fixtureId}|session|0`,
      sessionIndex: 0,
      sessionDate: '2026-01-05',
      regime: 'riskOn',
    }),
    sessionIndex: 0,
    sessionDate: '2026-01-05',
    sessionCloseAt: '2026-01-05T07:00:00Z',
    isCanonicalSession: true,
    regime: 'riskOn',
    breadth20Ppm: 500_000,
    breadth60Ppm: 550_000,
    selectedSymbols: [],
    symbolWeights: [],
  };
  const symbolFact: E3SymbolFact = {
    factId: `fact|${fixtureId}|${symbol}|2026-01-05`,
    factSha256: e3CanonicalDigest({
      factId: `fact|${fixtureId}|${symbol}|2026-01-05`,
      symbol,
      rawOpenFen,
      rawCloseFen: rawOpenFen,
    }),
    symbol,
    observedAt: '2026-01-05T07:00:00Z',
    effectiveAt: '2026-01-05T07:00:00Z',
    isSt: false,
    isSuspended: false,
    grade: 'A',
    trendValid: true,
    rawOpenFen,
    rawHighFen: rawOpenFen,
    rawLowFen: rawOpenFen,
    rawCloseFen: rawOpenFen,
    rawVolume: 1_000_000,
    rawProvenanceId: `raw-lineage|${symbol}`,
    qfqOpenFen: rawOpenFen,
    qfqHighFen: rawOpenFen,
    qfqLowFen: rawOpenFen,
    qfqCloseFen: rawOpenFen,
    qfqAtr20Fen: 200,
    qfqProvenanceId: `qfq-lineage|${symbol}`,
    upperLimitFen: 2200,
    lowerLimitFen: 1800,
    maxFillQty: 1_000_000,
  };
  const session: E3Session = {
    sessionIndex: 0,
    sessionDate: '2026-01-05',
    sessionCloseAt: '2026-01-05T07:00:00Z',
    isCanonicalSession: true,
    sessionFact,
    symbolFacts: [symbolFact],
    companyActionFacts: [],
    expectedVectorId: e3CanonicalDigest({ fixtureId, symbol, qty }),
  };
  return {
    schemaVersion: E3_SCHEMA_IDS.fixture,
    fixtureId,
    sourceFixturePath: `stage-owned|${fixtureId}.json`,
    sourceFixtureSha256: e3CanonicalDigest({ fixtureId, symbol, qty, notionalFen }),
    armId: 'ELG-C4-CONTROL',
    cellId,
    costSliceId: '5bp',
    depthProfileId: 'BASE',
    durationPolicyId: 'OFF',
    initialization: {
      initialCashFen: 10_000_000,
      orders: [liquidationOrder, tierOrder],
      reservations: [],
      attemptResolutions: [],
      fills: [],
      lots: [lot],
      chains: [],
      receivables: [],
      liabilities: [],
      appliedActions: [],
      positionPolicies: [policy],
      riskStates: [],
    },
    sessions: [session],
  };
}

/** Run one fixture and return its canonical journal, final state and session digests. */
export function e3RunFixture(fixture: E3Fixture): E3RunResult {
  const work: E3Working = e3InitialWorking(fixture);
  e3EmitGenesis(work, fixture);
  for (const session of fixture.sessions) {
    e3RunSession(work, fixture, session);
  }
  const finalState = e3ProjectState(work);
  const sessionStateSha256s: string[] = [];
  for (const close of work.sessionCloses) {
    sessionStateSha256s.push(close.preCloseStateSha256);
  }
  const journal: E3JournalEntry = {
    fixtureId: fixture.fixtureId,
    sourceFixtureSha256: fixture.sourceFixtureSha256,
    sessionCount: fixture.sessions.length,
    eventCount: work.events.length,
    events: work.events,
  };
  return {
    fixtureId: fixture.fixtureId,
    sourceFixtureSha256: fixture.sourceFixtureSha256,
    journal,
    finalState,
    sessionStateSha256s,
    events: work.events,
  };
}

/** The canonical bytes of one E3 fixture. */
export function e3FixtureBytes(fixture: E3Fixture): string {
  return `${e3CanonicalJson(fixture)}\n`;
}

/** The digest of the projected state of one fixture. */
export function e3FinalStateDigest(state: E3ProjectedState): string {
  return e3StateDigest(state);
}

/** The unused-type re-export of the market fact row. */
export type { E3MarketFact, E3SessionClose };
