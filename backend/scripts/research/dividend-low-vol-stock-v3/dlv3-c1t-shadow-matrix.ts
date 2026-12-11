/**
 * The C1-T operational shadow — the R1 acceptance matrix.
 *
 * Every item C1TL1-01..18 carries a POSITIVE case and a FALSIFYING negative. A negative is
 * not "the positive throws": each one attacks ONE invariant and proves that the invariant
 * is really enforced by the implementation, not merely asserted in a comment.
 *
 * The R1 negatives are the DECISIVE CONTROLS of the C0 Codex review (111, F1..F9): each one
 * reproduces a control that the C0 ACCEPTED and that the R1 must REFUSE. The C0 controls
 * were:
 *
 *   F1  forged receipts: a far future maximumFactDate, an empty forbiddenActions, an empty
 *       allowedComponents, budgets of 999/999/999, an empty HTTP allowlist, a forged
 *       production main path — all of them were ACCEPTED by the C0;
 *   F2  the store could be pointed at the production root with a forged allowed root;
 *   F3  a plan with a weight of 1.0 on an unauthorized symbol was published, and the same
 *       envelope id was re-used with different bytes;
 *   F4  the "concurrency" was two sequential calls on ONE connection;
 *   F5  the execution rounded both sides to 100 shares, always expired the order on the
 *       first day and re-implemented the costs;
 *   F6  a normal and a suspended session produced the SAME identity, and the drift
 *       revision mixed into the canonical journal;
 *   F7  the verifier trusted the caller's expectation and the qualification accepted an
 *       injected breaker and an injected state;
 *   F8  the scale sensitivity charged the minimum commission on 0 trades;
 *   F9  the BaoStock boundary was checked only AFTER the socket, with a 64 MiB buffer.
 *
 * The matrix is a pure/component suite: every database is a DISPOSABLE file under the
 * verified candidate root, the clock is injected, the network is a stub and the production
 * database is only ever STATED, never opened.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  BoundedFactAdapter, OperationalShadowStore, ProductionBoundaryGuard, StoreAttemptAuthority,
  assertPinnedPythonIdentity, baostockParametersAllowed,
  assertNoGlobalPrisma, assertStartReceipt, assertVerifiedStart, buildStartReceipt,
  computeSeriesBreakers, economicHash, forwardGate, isVerifiedStart, qualifySession,
  corporateActionEntitlements,
  acceptedGate6ScaleInput, readOperationalSources, recordPrediction, recordRealization, runModeledExecution, runScaleSensitivity,
  verifySessionRevision,
  type FactEnvelopeRecord, type ShadowClock, type VerifiedStart,
} from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { C1T_CAPS } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';
import { buildC1TReviewPlan, assertC1TPlanBounds } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { C1T_SHADOW_LEASE_SCOPE, listPredictions } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/prediction.js';
import {
  FixedClock, GOLDEN_RETRY_SESSIONS, GOLDEN_SESSIONS,
  PREDICTION_WINDOW, SHADOW_DECISION_DATE, SHADOW_EFFECTIVE_DATE, goldenOpeningState,
  goldenEnvelope, goldenPlanInput, goldenRealizationEnvelope, goldenSessionFacts, realizationEnvelopeForFacts,
  removeShadowRoot, runGoldenFixture, takeGoldenLease,
  temporaryShadowRoot, verifiedStart,
} from './dlv3-c1t-shadow-fixtures.js';

export interface MatrixItem {
  readonly id: string;
  readonly name: string;
  /** the C0 Codex finding this item answers */
  readonly finding: string;
  readonly positive: () => void | Promise<void>;
  readonly negative: () => void | Promise<void>;
}

/** A disposable store under the verified candidate root. */
function disposableStore(prefix: string, start: VerifiedStart = verifiedStart()): { store: OperationalShadowStore; root: string } {
  const root = temporaryShadowRoot(start, prefix);
  mkdirSync(resolve(root, 'shadow'), { recursive: true });
  const store = new OperationalShadowStore(resolve(root, 'shadow/c1t-forward.db'), start);
  return { store, root };
}

function attemptAuthority(store: OperationalShadowStore, start: VerifiedStart, baselineConsumed = 0): StoreAttemptAuthority {
  return new StoreAttemptAuthority(
    store, start.receipt.network.totalAttemptBudget, baselineConsumed,
    `${start.stageId}|${start.attempt}|${start.runId}`,
  );
}

/** The envelope of one fact, as the prediction consumes it. */
function envelope(overrides: Partial<FactEnvelopeRecord> = {}): FactEnvelopeRecord {
  return {
    envelopeId: 'envelope-600000-2026-10-30',
    domain: 'raw_ohlc_trade_state',
    identity: '600000|2026-10-30',
    factDate: '2026-10-30',
    contentHash: 'a'.repeat(64),
    provider: 'golden_fixture',
    request: { method: 'golden_fixture' },
    retrievedAt: '2026-10-30T07:00:00.000Z',
    availableAt: '2026-10-30T06:00:00.000Z',
    effectiveAt: '2026-10-30T07:00:00.000Z',
    rawBytesSha256: 'b'.repeat(64),
    envelope: { open: 1000, close: 1010 },
    ...overrides,
  } as FactEnvelopeRecord;
}

const clockAt = (iso: string): ShadowClock => new FixedClock(new Date(iso));

/** The prediction of one session, as the shadow writes it. */
function predictionInput(envelopes: FactEnvelopeRecord[] = [envelope()], leaseToken = 'golden-lease-token'): {
  decisionDate: string;
  effectiveDate: string;
  strategyVersion: string;
  planInput: ReturnType<typeof goldenPlanInput>;
  envelopes: FactEnvelopeRecord[];
  receipt: VerifiedStart;
  leaseToken: string;
  clock: ShadowClock;
} {
  return {
    decisionDate: SHADOW_DECISION_DATE,
    effectiveDate: SHADOW_EFFECTIVE_DATE,
    strategyVersion: 'dlv3.c1t-operational-shadow.v1.1',
    planInput: goldenPlanInput({ decisionAt: SHADOW_DECISION_DATE }),
    envelopes,
    receipt: verifiedStart(),
    leaseToken,
    clock: clockAt(PREDICTION_WINDOW.allowed),
  };
}

/** Persist the real prediction that authorizes the first golden realization. */
function recordFirstGoldenPrediction(store: OperationalShadowStore, strategyVersion = 'v1') {
  const previous = GOLDEN_SESSIONS[0]!;
  const session = GOLDEN_SESSIONS[1]!;
  return recordPrediction(store, {
    decisionDate: previous.date,
    effectiveDate: session.date,
    strategyVersion,
    planInput: goldenPlanInput({ decisionAt: previous.date }),
    envelopes: [goldenEnvelope(previous)],
    receipt: verifiedStart(),
    leaseToken: 'golden-lease-token',
    clock: clockAt(`${session.date}T01:14:00.000Z`),
  }).receipt;
}

const ITEMS: MatrixItem[] = [
  {
    id: 'C1TL1-01',
    name: 'the start binding reads the AUTHORITATIVE artifacts and verifies every receipt field',
    finding: 'F1',
    positive: () => {
      const start = verifiedStart();
      // The binding READ the artifacts: their real hashes are published.
      assert.equal(start.observedArtifactHashes['currentCheckpoint'], 'e685ec615378a76e40812afb63d88738cbc8f7a7c11371e529822b6012a7b368');
      assert.equal(start.observedArtifactHashes['c0Review/111'], 'fffc21b76991b3679dc7e5944160287b3f8fc0a700a5c87d7e26d5e2dac57ee8');
      assert.equal(start.observedArtifactHashes['readinessSeal'], '7cc3a948036a79fc754cb9caca6de13d3c7480c4ec7759b30723a35d1c9cb5bb');
      assert.equal(start.observedArtifactHashes['c1Result'], 'fc643e0ce7bfc6914ee456f008bce61bac241cca54ad0c610529952e7721c079');
      assert.equal(start.observedArtifactHashes['gate5AcceptedSeal'], 'e0f26fdb166d4cb0159022b6c357abae83eec6c876e7030cf58d32f5dea20564');
      assert.equal(start.observedArtifactHashes['gate6AcceptedSeal'], 'f4d94f5a2775f9dfa86cf75e8a31c974aa460b982125e26a9f63072a7ea56483');
      // The clock, the network, the capital, the policies and the budgets are bound.
      assert.equal(start.receipt.clock.maximumFactDate, '2026-10-30');
      assert.equal(start.receipt.network.timeoutSeconds, 40);
      assert.equal(start.receipt.network.maximumResponseBytesPerAttempt, 16777216);
      assert.equal(start.receipt.budgets.c0Remaining, 0);
      assert.equal(start.receipt.budgets.r1Remaining, 0);
      assert.equal(start.receipt.budgets.r2Allowed, false);
      assert.equal(start.receipt.forbiddenActions.length, 10);
      assert.equal(start.receipt.allowedComponents.length, 5);
      assert.equal(start.receipt.productionBoundary.main.inode, 3940649677396126);
      // The capability is unforgeable: the registry holds exactly this one.
      assert.equal(isVerifiedStart(start), true);
      assert.equal(isVerifiedStart({ ...start }), false);
      assert.equal(Object.isFrozen(start.receipt), true);
      assert.equal(Object.isFrozen(start.receipt.network), true);
      assert.equal(Object.isFrozen(start.receipt.network.baostockSdkAllowlist.methods), true);
    },
    negative: async () => {
      const base = buildStartReceipt();
      // F1 control 1: a far future maximumFactDate.
      assert.throws(
        () => assertStartReceipt({ ...base, clock: { ...base.clock, maximumFactDate: '2099-01-01' } } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // F1 control 2: an empty forbiddenActions.
      assert.throws(
        () => assertStartReceipt({ ...base, forbiddenActions: [] } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // F1 control 3: an empty allowedComponents.
      assert.throws(
        () => assertStartReceipt({ ...base, allowedComponents: [] } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // F1 control 4: budgets of 999/999/999.
      assert.throws(
        () => assertStartReceipt({ ...base, budgets: { c0Remaining: 999, r1Remaining: 999, r2Allowed: true, formalCandidateBudget: 999 } } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // F1 control 5: an empty HTTP allowlist.
      assert.throws(
        () => assertStartReceipt({ ...base, network: { ...base.network, httpAllowlist: [] } } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // F1 control 6: a forged production main path.
      assert.throws(
        () => assertStartReceipt({
          ...base,
          productionBoundary: { ...base.productionBoundary, main: { ...base.productionBoundary.main, path: '/tmp/dev.db' } },
        } as never),
        /C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
      );
      // A forged capability is refused by every public entry point.
      assert.throws(() => assertVerifiedStart({ ...verifiedStart() }), /C1T_SHADOW_START_NOT_VERIFIED/u);
      assert.throws(() => assertVerifiedStart(undefined), /C1T_SHADOW_START_NOT_VERIFIED/u);
    },
  },
  {
    id: 'C1TL1-02',
    name: 'the prediction receipt and its complete input exact-set commit together',
    finding: 'F1,F3',
    positive: () => {
      const { store, root } = disposableStore('c1t-02-');
      try {
        takeGoldenLease(store);
        const result = recordPrediction(store, predictionInput());
        assert.equal(result.status, 'recorded');
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes')?.n), 2);
        assert.equal(Number(store.get("SELECT COUNT(*) AS n FROM fact_envelopes WHERE domain = 'plan_input'")?.n), 1);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 1);
        assert.equal(result.receipt.predictionRecordedAt, PREDICTION_WINDOW.allowed);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: async () => {
      const { store, root } = disposableStore('c1t-02n-');
      try {
        takeGoldenLease(store);
        assert.throws(
          () => recordPrediction(store, { ...predictionInput(), clock: clockAt(PREDICTION_WINDOW.late) }),
          /C1T_SHADOW_PREDICTION_LATE/u,
        );
        assert.throws(
          () => recordPrediction(store, { ...predictionInput(), envelopes: [] }),
          /C1T_SHADOW_PREDICTION_INPUT_MISSING/u,
        );
        assert.throws(
          () => recordPrediction(store, {
            ...predictionInput(),
            planInput: goldenPlanInput({ decisionAt: '2026-10-29' }),
          }),
          /C1T_SHADOW_PLAN_NOT_CANONICAL/u,
        );
        assert.throws(
          () => recordPrediction(store, predictionInput([envelope({ retrievedAt: '2026-11-02T01:14:59.500Z' })])),
          /C1T_SHADOW_FACT_RETRIEVED_AFTER_RECEIPT/u,
        );
        assert.throws(
          () => recordPrediction(store, predictionInput([envelope({ availableAt: '2026-10-30T08:00:00.000Z' })])),
          /C1T_SHADOW_FACT_AVAILABILITY_INVALID/u,
        );
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 0);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes')?.n), 0);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-03',
    name: 'the C1 5/25/70 caps and the accepted U3 state machine are reused unchanged',
    finding: 'F3',
    positive: () => {
      const plan = buildC1TReviewPlan(goldenPlanInput({ decisionAt: SHADOW_DECISION_DATE }));
      assertC1TPlanBounds(plan);
      assert.deepEqual(C1T_CAPS, { name: 0.05, industry: 0.25, totalEquity: 0.70 });
      assert.ok(plan.technicalMultiplier > 0 && plan.technicalMultiplier <= 1);
      assert.ok(plan.targets.every((target) => target.weight <= C1T_CAPS.name + 1e-12));
      const source = readFileSync(
        resolve(import.meta.dirname, '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts'),
        'utf8',
      );
      assert.match(source, /from '\.\.\/adaptive\/state-machine\.js'/u);
      assert.doesNotMatch(source, /function buildTechnicalState/u);
    },
    negative: () => {
      // F3 control: an unauthorized symbol with a weight of 1.0 may NOT be published.
      const { store, root } = disposableStore('c1t-03n-');
      try {
        takeGoldenLease(store);
        const forged = {
          ...predictionInput(),
          planInput: goldenPlanInput({
            decisionAt: SHADOW_DECISION_DATE,
            candidates: [{ symbol: '999999', industryCode: 'FAKE', score: 100, proposedWeight: 1 }],
          }),
        };
        // The ACCEPTED builder CAPS the proposed weight at the C1 name cap: a proposed
        // weight of 1.0 can never be published as 1.0.
        const capped = buildC1TReviewPlan(forged.planInput);
        assert.equal(capped.targets.length, 1);
        assert.ok(capped.targets[0]!.weight <= C1T_CAPS.name + 1e-12);
        assert.throws(() => assertC1TPlanBounds({ ...capped, targets: [{ ...capped.targets[0]!, weight: 1 }] } as never), /C1T_CAP_BREACH/u);
      } finally { store.close(); removeShadowRoot(root); }
      // A plan that does not come from the builder is refused: the prediction builds it.
      const { store: store2, root: root2 } = disposableStore('c1t-03n2-');
      try {
        takeGoldenLease(store2);
        assert.throws(
          () => recordPrediction(store2, {
            ...predictionInput(),
            plan: { schemaVersion: 'dlv3.c1t-shadow-plan.v1', targets: [{ symbol: '999999', weight: 1 }], intents: [] },
          } as never),
          /C1T_SHADOW_PLAN_NOT_CANONICAL|C1T_SHADOW_RECEIPT_FIELD_DRIFT/u,
        );
      } finally { store2.close(); removeShadowRoot(root2); }
    },
  },
  {
    id: 'C1TL1-04',
    name: 'an empty candidate set is an explicit all-cash plan',
    finding: 'F3',
    positive: () => {
      const plan = buildC1TReviewPlan(goldenPlanInput({ decisionAt: SHADOW_DECISION_DATE, candidates: [] }));
      assert.equal(plan.reason, 'NO_ELIGIBLE_CANDIDATE');
      assert.equal(plan.cashWeight, 1);
      assert.equal(plan.targets.length, 0);
    },
    negative: () => {
      assert.throws(
        () => buildC1TReviewPlan(goldenPlanInput({ decisionAt: 'not-a-date' })),
        /C1T_DECISION_DATE_INVALID/u,
      );
      assert.throws(
        () => buildC1TReviewPlan(goldenPlanInput({
          decisionAt: SHADOW_DECISION_DATE,
          candidates: [{ symbol: '600000', industryCode: 'BANK', score: 92, proposedWeight: Number.NaN }],
        })),
        /C1T_CANDIDATE_INVALID/u,
      );
    },
  },
  {
    id: 'C1TL1-05',
    name: 'a complete fact set commits one session realization and its daily NAV',
    finding: 'F5,F6',
    positive: () => {
      const { store, root } = disposableStore('c1t-05-');
      try {
        takeGoldenLease(store);
        const results = runGoldenFixture(store, verifiedStart());
        assert.equal(results.length, GOLDEN_SESSIONS.length - 1);
        for (const result of results) {
          assert.equal(result.realizationStatus, 'recorded');
          assert.equal(result.conservationErrorFen, 0);
        }
        // Each realization commits ONLY its own session's NAV row.
        const rows = store.all('SELECT trading_date FROM daily_nav') as unknown as Array<{ trading_date: string }>;
        assert.equal(rows.length, results.length);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      const { store, root } = disposableStore('c1t-05n-');
      try {
        takeGoldenLease(store);
        const session = GOLDEN_SESSIONS[1]!;
        const facts = goldenSessionFacts(session);
        const broken = { ...facts, opensFen: { ...facts.opensFen, '600000': Number.NaN } };
        assert.throws(
          () => recordRealization(store, {
            prediction: recordFirstGoldenPrediction(store), facts: broken as never, opening: goldenOpeningState(),
            factEnvelope: realizationEnvelopeForFacts(broken as never, 'v1'),
            strategyVersion: 'v1', provenance: 'bootstrap', start: verifiedStart(), leaseToken: 'golden-lease-token',
            clock: clockAt('2026-01-06T10:00:00.000Z'),
          }),
          /C1T_SHADOW_FACTS_INCOMPLETE/u,
        );
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM daily_nav')?.n), 0);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n), 0);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM journal_events')?.n), 0);
        const prediction = listPredictions(store)[0]!;
        assert.throws(() => recordRealization(store, {
          prediction, facts, factEnvelope: realizationEnvelopeForFacts({ ...facts, benchmarkB1Bps: facts.benchmarkB1Bps + 1 }, 'v1'),
          opening: goldenOpeningState(), strategyVersion: 'v1', provenance: 'bootstrap',
          start: verifiedStart(), leaseToken: 'golden-lease-token', clock: clockAt('2026-01-06T10:00:00.000Z'),
        }), /C1T_SHADOW_FACTS_INCOMPLETE/u);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes WHERE domain = ?','session_facts')?.n), 0);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-06',
    name: 'the golden fixture closes the cash path and the profit path to the fen',
    finding: 'F5,F6',
    positive: () => {
      const { store, root } = disposableStore('c1t-06-');
      try {
        takeGoldenLease(store);
        runGoldenFixture(store, verifiedStart());
        const rows = store.all('SELECT daily_nav_json FROM daily_nav') as unknown as Array<{ daily_nav_json: string }>;
        assert.equal(rows.length, GOLDEN_SESSIONS.length - 1);
        for (const row of rows) {
          const nav = JSON.parse(row.daily_nav_json) as { conservationErrorFen: number };
          assert.equal(nav.conservationErrorFen, 0);
        }
        // The T+1 rule, the whole lot, the halt, the limit up, the sell, the commission, the
        // stamp duty, the dividend tax, the cash dividend, the stock dividend, the
        // receivable and the odd remainder are all in the journal.
        const types = store.events().map((event) => event.event_type);
        for (const type of ['capital_contributed', 'order_submitted', 'fill_executed', 'dividend_receivable_accrued', 'dividend_receivable_settled', 'stock_dividend_applied', 'mark_to_market']) {
          assert.ok(types.includes(type), `the journal must carry ${type}`);
        }
        // The odd remainder: the stock dividend brings the position to 450 shares and the
        // liquidation of 200 leaves an ODD 250, which the market value proves.
        const states = store.all('SELECT trading_date, state_json FROM session_states ORDER BY trading_date') as unknown as Array<{ trading_date: string; state_json: string }>;
        const before = JSON.parse(states.find((row) => row.trading_date === '2026-01-12')!.state_json) as { positions: Array<{ symbol: string; quantity: number }> };
        assert.equal(before.positions.find((row) => row.symbol === '600000')!.quantity, 450);
        const after = JSON.parse(states.find((row) => row.trading_date === '2026-01-13')!.state_json) as { positions: Array<{ symbol: string; quantity: number }> };
        assert.equal(after.positions.find((row) => row.symbol === '600000')!.quantity, 250);
        const nav = store.all('SELECT trading_date, market_value_fen FROM daily_nav ORDER BY trading_date') as unknown as Array<{ trading_date: string; market_value_fen: number }>;
        // 250 shares at the 1060 fen close of the last session.
        assert.equal(nav.find((row) => row.trading_date === '2026-01-13')!.market_value_fen, 265_000);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      // The ANNOUNCED BUT NOT YET EFFECTIVE action is deferred, never booked.
      const { store, root } = disposableStore('c1t-06n-');
      try {
        takeGoldenLease(store);
        const results = runGoldenFixture(store, verifiedStart());
        const announcement = results.find((result) => result.date === '2026-01-08')!;
        assert.deepEqual(announcement.deferredActions, ['600000|cash|2026-01-09']);
        // The receivable appears on the EFFECTIVE date, not on the announcement.
        const nav = store.all('SELECT trading_date, receivable_fen FROM daily_nav') as unknown as Array<{ trading_date: string; receivable_fen: number }>;
        assert.equal(nav.find((row) => row.trading_date === '2026-01-08')!.receivable_fen, 0);
        assert.equal(nav.find((row) => row.trading_date === '2026-01-09')!.receivable_fen, 8000);
        // Two acquisition lots produce two independently keyed cash entitlements, with
        // lot-specific gross values and the same whole-action total.
        const lots = [
          { lotId: 'lot-a', symbol: '600000', bucket: 'core' as const, quantity: 100 },
          { lotId: 'lot-b', symbol: '600000', bucket: 'core' as const, quantity: 300 },
        ];
        const cashEntitlements = corporateActionEntitlements({
          eventKey: '600000|cash|2026-01-09', symbol: '600000', kind: 'cash_dividend',
          exDate: '2026-01-09', payDate: '2026-01-12', cashPerShareFen: 20,
        }, lots);
        assert.deepEqual(cashEntitlements.map((entry) => entry.payload['grossFen']), [2000, 6000]);
        assert.deepEqual(cashEntitlements.map((entry) => entry.payload['grossFenTotal']), [8000, 8000]);
        assert.equal(new Set(cashEntitlements.map((entry) => entry.payload['receivableKey'])).size, 2);
        // The frozen reducer cannot preserve source-lot lineage for multi-lot stock
        // dividends. The producer must fail closed, never attach all bonus shares to one lot.
        assert.throws(() => corporateActionEntitlements({
          eventKey: '600000|stock|2026-01-12', symbol: '600000', kind: 'stock_dividend',
          exDate: '2026-01-12', payDate: '2026-01-12', bonusPerShare: 0.1,
        }, lots), /cannot be allocated to 2 lots without changing frozen lineage/u);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-07',
    name: 'the same input is idempotent',
    finding: 'F3,F4',
    positive: () => {
      const { store, root } = disposableStore('c1t-07-');
      try {
        takeGoldenLease(store);
        const input = predictionInput();
        const first = recordPrediction(store, input);
        const second = recordPrediction(store, input);
        assert.equal(first.status, 'recorded');
        assert.equal(second.status, 'already_recorded');
        assert.equal(first.receipt.predictionId, second.receipt.predictionId);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 1);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      // F3 control: the SAME envelope id with DIFFERENT bytes fails the WHOLE transaction.
      const { store, root } = disposableStore('c1t-07n-');
      try {
        takeGoldenLease(store);
        recordPrediction(store, predictionInput());
        assert.throws(
          () => recordPrediction(store, predictionInput([envelope({ contentHash: 'c'.repeat(64) })])),
          /C1T_SHADOW_ENVELOPE_CONFLICT/u,
        );
        // The conflict wrote NOTHING: the prediction count is unchanged and no second
        // envelope was persisted.
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 1);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes')?.n), 2);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-08',
    name: 'two INDEPENDENT connections produce exactly one recorded prediction',
    finding: 'F4',
    positive: () => {
      const { store, root } = disposableStore('c1t-08-');
      try {
        takeGoldenLease(store);
        const input = predictionInput();
        const first = recordPrediction(store, input);
        // A SECOND CONNECTION: the same database, another client.
        const second = new OperationalShadowStore(resolve(root, 'shadow/c1t-forward.db'), verifiedStart());
        try {
          const result = recordPrediction(second, input);
          // The loser returns the SAME economic and operation identity.
          assert.equal(result.status, 'already_recorded');
          assert.equal(result.receipt.predictionId, first.receipt.predictionId);
          assert.equal(result.receipt.inputHash, first.receipt.inputHash);
        } finally { second.close(); }
        // NO duplicate economic row.
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 1);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM fact_envelopes')?.n), 2);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: async () => {
      const { store, root } = disposableStore('c1t-08n-');
      try {
        takeGoldenLease(store);
        recordPrediction(store, predictionInput());
        // F4 control: a writer whose lease token was TAKEN OVER may not commit, and it
        // learns the winner's identity instead of duplicating it.
        const stale = recordPrediction(store, predictionInput(undefined, 'a-stale-token'));
        assert.equal(stale.status, 'already_recorded');
        assert.equal(stale.receipt.predictionId, recordPrediction(store, predictionInput()).receipt.predictionId);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n), 1);
        // A writer that holds NO lease at all is refused before it writes.
        const other = new OperationalShadowStore(resolve(root, 'shadow/other.db'), verifiedStart());
        try {
          assert.throws(
            () => recordPrediction(other, predictionInput(undefined, 'no-lease')),
            /C1T_SHADOW_LEASE_NOT_HELD/u,
          );
        } finally { other.close(); }

        // THE DECISIVE CONCURRENCY CONTROL: TWO INDEPENDENT PROCESSES race for the lease.
        // Exactly ONE owner wins; the loser returns the SAME identity; there is NO
        // duplicate economic row.
        const control = await twoProcessConcurrencyControl();
        assert.equal(control.winner, control.loser, 'the loser must return the identity of the winner');
        assert.equal(control.predictions, 1, 'there must be exactly ONE economic row');
        const realizationControl = await twoProcessRealizationConcurrencyControl();
        assert.equal(realizationControl.winner, realizationControl.loser, 'the realization loser must observe the winner identity');
        assert.deepEqual(realizationControl.counts, { realizations: 1, dailyNav: 1, qualifications: 1 });
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-09',
    name: 'the lease is taken with a compare-and-swap',
    finding: 'F4',
    positive: () => {
      const { store, root } = disposableStore('c1t-09-');
      try {
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-a', 'token-a', '2026-11-02T02:00:00.000Z', '2026-11-02T01:00:00.000Z'), true);
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-b', 'token-b', '2026-11-02T02:00:00.000Z', '2026-11-02T01:00:00.000Z'), false);
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-a', 'token-a', '2026-11-02T02:00:00.000Z', '2026-11-02T01:00:00.000Z'), true);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      const { store, root } = disposableStore('c1t-09n-');
      try {
        // An EXPIRED lease may be taken, and the holder that lost it may not renew it.
        store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-a', 'token-a', '2026-11-02T01:00:00.000Z', '2026-11-02T00:59:00.000Z');
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-b', 'token-b', '2026-11-02T03:00:00.000Z', '2026-11-02T02:00:00.000Z'), true);
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-a', 'token-a', '2026-11-02T04:00:00.000Z', '2026-11-02T02:00:00.000Z'), false);
        // The transaction fence refuses a commit of a stale token.
        const transaction = store.transaction();
        try {
          assert.throws(() => transaction.requireLease(C1T_SHADOW_LEASE_SCOPE, 'token-a', '2026-11-02T02:00:00.000Z'), /C1T_SHADOW_LEASE_TOKEN_STALE/u);
        } finally { transaction.rollback(); }
        assert.equal(store.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'owner-c', 'token-c', '2026-11-02T05:00:00.000Z', '2026-11-02T04:00:00.000Z'), true);
        const expired = store.transaction();
        try {
          assert.throws(
            () => expired.requireLease(C1T_SHADOW_LEASE_SCOPE, 'token-c', '2026-11-02T05:00:00.000Z'),
            /C1T_SHADOW_LEASE_LOST/u,
          );
        } finally { expired.rollback(); }
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-10',
    name: 'a revision never overwrites a published row and a drift never mixes into the canonical journal',
    finding: 'F6',
    positive: () => {
      const { store, root } = disposableStore('c1t-10-');
      try {
        takeGoldenLease(store);
        runGoldenFixture(store, verifiedStart());
        const event = store.events()[0]!;
        const nav = store.all('SELECT daily_nav_id FROM daily_nav') as unknown as Array<{ daily_nav_id: string }>;
        assert.throws(
          () => store.run('UPDATE journal_events SET payload_json = ? WHERE event_id = ?', '{}', event.event_id),
          /C1T_SHADOW_APPEND_ONLY/u,
        );
        assert.throws(
          () => store.run('DELETE FROM journal_events WHERE event_id = ?', event.event_id),
          /C1T_SHADOW_APPEND_ONLY/u,
        );
        assert.throws(
          () => store.run('UPDATE daily_nav SET nav_fen = ? WHERE daily_nav_id = ?', 1, nav[0]!.daily_nav_id),
          /C1T_SHADOW_APPEND_ONLY/u,
        );
        // Re-reading an old session after later sessions exist must use its signed as-of
        // predecessor. Future journal/orders/receivables may not change the old identity.
        const earliestPrediction = listPredictions(store)[0]!;
        const earliestFacts = goldenSessionFacts(GOLDEN_SESSIONS[1]!);
        const replayedOld = recordRealization(store, {
          prediction: earliestPrediction, facts: earliestFacts, opening: goldenOpeningState(),
          factEnvelope: realizationEnvelopeForFacts(earliestFacts, earliestPrediction.strategyVersion),
          strategyVersion: earliestPrediction.strategyVersion, provenance: 'bootstrap', start: verifiedStart(),
          leaseToken: 'golden-lease-token', clock: clockAt('2026-02-01T10:00:00.000Z'),
        });
        const signedOld = store.get('SELECT input_hash FROM realizations WHERE realization_id = ?', replayedOld.realizationId)!;
        assert.equal(replayedOld.status, 'already_recorded');
        assert.equal(replayedOld.inputHash, signedOld.input_hash);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      // F6 control: the same session with DIFFERENT facts is a DRIFT revision, and its
      // events stay in their own namespace.
      const { store, root } = disposableStore('c1t-10n-');
      try {
        takeGoldenLease(store);
        const session = GOLDEN_SESSIONS[1]!;
        const prediction = recordFirstGoldenPrediction(store);
        assert.throws(
          () => recordRealization(store, {
            prediction: {
              ...prediction,
              plan: { ...prediction.plan, targets: [{ symbol: '000001', industryCode: 'FORGED', score: 999, weight: 0.70 }] },
            },
            facts: goldenSessionFacts(session), factEnvelope: goldenRealizationEnvelope(session, 'v1'), opening: goldenOpeningState(),
            strategyVersion: 'v1', provenance: 'bootstrap', start: verifiedStart(), leaseToken: 'golden-lease-token',
            clock: clockAt('2026-01-06T10:00:00.000Z'),
          }),
          /C1T_SHADOW_PREDICTION_INPUT_MISSING/u,
        );
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n), 0);
        const first = recordRealization(store, {
          prediction, facts: goldenSessionFacts(session), factEnvelope: goldenRealizationEnvelope(session, 'v1'), opening: goldenOpeningState(),
          strategyVersion: 'v1', provenance: 'bootstrap', start: verifiedStart(), leaseToken: 'golden-lease-token',
          clock: clockAt('2026-01-06T10:00:00.000Z'),
        });
        assert.equal(first.status, 'recorded');
        const canonicalBefore = store.canonicalJournal().length;
        const changedFacts = { ...goldenSessionFacts(session), benchmarkB1Bps: session.benchmarkB1Bps + 1 };
        const drift = recordRealization(store, {
          prediction, facts: changedFacts, factEnvelope: realizationEnvelopeForFacts(changedFacts, 'v1'), opening: goldenOpeningState(),
          strategyVersion: 'v1', provenance: 'bootstrap', start: verifiedStart(), leaseToken: 'golden-lease-token',
          clock: clockAt('2026-01-06T10:05:00.000Z'),
        });
        assert.equal(drift.status, 'drift');
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n), 2);
        // Replaying the drift input returns that exact revision rather than attempting r3.
        const replayedDrift = recordRealization(store, {
          prediction, facts: changedFacts, factEnvelope: realizationEnvelopeForFacts(changedFacts, 'v1'), opening: goldenOpeningState(),
          strategyVersion: 'v1', provenance: 'bootstrap', start: verifiedStart(), leaseToken: 'golden-lease-token',
          clock: clockAt('2026-01-06T10:06:00.000Z'),
        });
        assert.equal(replayedDrift.status, 'already_recorded');
        assert.equal(replayedDrift.revisionId, drift.revisionId);
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n), 2);
        assert.equal(store.canonicalJournal().length, canonicalBefore);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-11',
    name: 'two independent roots produce the same canonical economic bytes',
    finding: 'F4,F11',
    positive: () => {
      const rootA = disposableStore('c1t-11a-');
      const rootB = disposableStore('c1t-11b-');
      try {
        takeGoldenLease(rootA.store);
        takeGoldenLease(rootB.store);
        const a = runGoldenFixture(rootA.store, verifiedStart());
        const b = runGoldenFixture(rootB.store, verifiedStart());
        assert.equal(a.length, b.length);
        for (let index = 0; index < a.length; index += 1) {
          assert.equal(a[index]!.navFen, b[index]!.navFen);
          assert.equal(economicHash(a[index]!.dailyNav), economicHash(b[index]!.dailyNav));
        }
        assert.notEqual(rootA.store.databasePath, rootB.store.databasePath);
      } finally { rootA.store.close(); rootB.store.close(); removeShadowRoot(rootA.root); removeShadowRoot(rootB.root); }
    },
    negative: () => {
      // The two roots must NOT share a database: the comparison is between two roots.
      const { store, root } = disposableStore('c1t-11n-');
      try {
        takeGoldenLease(store);
        runGoldenFixture(store, verifiedStart());
        const other = new OperationalShadowStore(resolve(root, 'shadow/other.db'), verifiedStart());
        try {
          assert.equal(Number(other.get('SELECT COUNT(*) AS n FROM predictions')?.n), 0);
        } finally { other.close(); }

        // F7 control: the verifier is INDEPENDENT. It calls neither the plan builder nor
        // the accepted reducer, and it FINDS a row that was tampered with.
        const source = readFileSync(
          resolve(import.meta.dirname, '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/replay-verifier.ts'),
          'utf8',
        );
        assert.doesNotMatch(source, /from '\.\.\/plan\.js'/u);
        assert.doesNotMatch(source, /p4-ledger/u);
        assert.doesNotMatch(source, /replayP4Ledger/u);

        const predictions = listPredictions(store);
        const prediction = predictions[0]!;
        const rows = store.all(
          'SELECT revision_id, trading_date FROM realizations WHERE prediction_id = ? ORDER BY trading_date',
          prediction.predictionId,
        ) as unknown as Array<{ revision_id: string; trading_date: string }>;
        const revision = rows[0]!;
        const session = GOLDEN_SESSIONS.find((entry) => entry.date === revision.trading_date)!;
        const facts = goldenSessionFacts(session);
        // The verifier passes on the untouched row...
        const clean = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(clean.ok, true, JSON.stringify(clean.findings));
        assert.equal(Number(store.get('SELECT COUNT(*) AS n FROM session_qualifications')?.n), GOLDEN_SESSIONS.length - 1);
        const callerForgedFacts = verifySessionRevision(store, revision.revision_id, {
          ...facts,
          session: { ...facts.session, tradeState: facts.session.tradeState === 'suspended' ? 'normal' : 'suspended' },
        } as never, prediction);
        assert.equal(callerForgedFacts.ok, false);
        assert.ok(callerForgedFacts.findings.some((finding) => finding.field === 'caller.facts'));
        // Deleting an EXPECTED order must be detected. Checking only existing rows would
        // make this mutation falsely green.
        const order = store.get('SELECT * FROM modeled_orders WHERE revision_id = ? ORDER BY order_id LIMIT 1', revision.revision_id)!;
        store.run('DROP TRIGGER IF EXISTS modeled_orders_no_delete');
        store.run('DELETE FROM modeled_orders WHERE revision_id = ? AND order_id = ?', revision.revision_id, order.order_id);
        const missingOrder = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(missingOrder.ok, false);
        assert.ok(missingOrder.findings.some((finding) => finding.field === 'orders.exactSet'));
        store.run(
          `INSERT INTO modeled_orders(revision_id, order_id, symbol, side, quantity, state, reason, decision_date, execution_date, waited_trading_days, order_json)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          order.revision_id, order.order_id, order.symbol, order.side, order.quantity, order.state, order.reason,
          order.decision_date, order.execution_date, order.waited_trading_days, order.order_json,
        );
        // Mutating a required field while keeping the order id is also detected.
        store.run('DROP TRIGGER IF EXISTS modeled_orders_no_update');
        store.run('UPDATE modeled_orders SET quantity = quantity + 100 WHERE revision_id = ? AND order_id = ?', revision.revision_id, order.order_id);
        const wrongOrderFields = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(wrongOrderFields.ok, false);
        assert.ok(wrongOrderFields.findings.some((finding) => finding.field.startsWith('orders.fields.')));
        store.run('UPDATE modeled_orders SET quantity = ? WHERE revision_id = ? AND order_id = ?', order.quantity, revision.revision_id, order.order_id);
        // Attempt rows are verified as a full independently-derived exact set, including
        // attempt_no, reason, date and the complete JSON payload.
        const attempt = store.get(
          'SELECT * FROM modeled_order_attempts WHERE revision_id = ? ORDER BY order_id, attempt_no LIMIT 1',
          revision.revision_id,
        )!;
        store.run('DROP TRIGGER IF EXISTS modeled_order_attempts_no_update');
        store.run(
          "UPDATE modeled_order_attempts SET reason = 'unknown_trade_state' WHERE revision_id = ? AND order_id = ? AND attempt_no = ?",
          revision.revision_id, attempt.order_id, attempt.attempt_no,
        );
        const wrongAttempt = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(wrongAttempt.ok, false);
        assert.ok(wrongAttempt.findings.some((finding) => finding.field === 'orderAttempts.exactSet'));
        store.run(
          'UPDATE modeled_order_attempts SET reason = ? WHERE revision_id = ? AND order_id = ? AND attempt_no = ?',
          attempt.reason, revision.revision_id, attempt.order_id, attempt.attempt_no,
        );
        store.run('DROP TRIGGER IF EXISTS modeled_order_attempts_no_delete');
        store.run(
          'DELETE FROM modeled_order_attempts WHERE revision_id = ? AND order_id = ? AND attempt_no = ?',
          revision.revision_id, attempt.order_id, attempt.attempt_no,
        );
        const missingAttempt = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(missingAttempt.ok, false);
        assert.ok(missingAttempt.findings.some((finding) => finding.field === 'orderAttempts.exactSet'));
        store.run(
          `INSERT INTO modeled_order_attempts(revision_id, order_id, attempt_no, state, reason, execution_date, attempt_json)
           VALUES(?,?,?,?,?,?,?)`,
          attempt.revision_id, attempt.order_id, attempt.attempt_no, attempt.state,
          attempt.reason, attempt.execution_date, attempt.attempt_json,
        );
        // Deleting an applicable company-action event must also be detected as a missing
        // expectation, not merely by noticing an unrelated NAV change.
        const actionRevision = (store.get(
          `SELECT r.revision_id, r.prediction_id, r.trading_date FROM realizations r
           JOIN journal_events e ON e.revision_id = r.revision_id
           WHERE e.event_type = 'dividend_receivable_accrued' LIMIT 1`,
        ) ?? {}) as Record<string, unknown>;
        const actionEvent = store.get(
          `SELECT * FROM journal_events WHERE revision_id = ? AND event_type = 'dividend_receivable_accrued'`,
          actionRevision.revision_id,
        )!;
        const actionPrediction = listPredictions(store).find((item) => item.predictionId === actionRevision.prediction_id)!;
        const actionFacts = goldenSessionFacts(GOLDEN_SESSIONS.find((entry) => entry.date === actionRevision.trading_date)!);
        store.run('DROP TRIGGER IF EXISTS journal_events_no_delete');
        store.run('DELETE FROM journal_events WHERE revision_id = ? AND event_id = ?', actionRevision.revision_id, actionEvent.event_id);
        const missingAction = verifySessionRevision(store, String(actionRevision.revision_id), actionFacts as never, actionPrediction);
        assert.equal(missingAction.ok, false);
        assert.ok(missingAction.findings.some((finding) => finding.field === 'corporateActions.exactSet'));
        store.run(
          `INSERT INTO journal_events(revision_id, event_id, seq, event_date, event_type, symbol, payload_json)
           VALUES(?,?,?,?,?,?,?)`,
          actionEvent.revision_id, actionEvent.event_id, actionEvent.seq, actionEvent.event_date,
          actionEvent.event_type, actionEvent.symbol, actionEvent.payload_json,
        );
        // A present action with a forged amount is not accepted as the expected action.
        store.run('DROP TRIGGER IF EXISTS journal_events_no_update');
        const forgedActionPayload = {
          ...JSON.parse(String(actionEvent.payload_json)) as Record<string, unknown>,
          grossFen: Number((JSON.parse(String(actionEvent.payload_json)) as Record<string, unknown>)['grossFen']) + 1,
        };
        store.run('UPDATE journal_events SET payload_json = ? WHERE revision_id = ? AND event_id = ?',
          JSON.stringify(forgedActionPayload), actionRevision.revision_id, actionEvent.event_id);
        const wrongActionFields = verifySessionRevision(store, String(actionRevision.revision_id), actionFacts as never, actionPrediction);
        assert.equal(wrongActionFields.ok, false);
        assert.ok(wrongActionFields.findings.some((finding) => finding.field === 'corporateActions.exactSet'));
        store.run('UPDATE journal_events SET payload_json = ? WHERE revision_id = ? AND event_id = ?',
          actionEvent.payload_json, actionRevision.revision_id, actionEvent.event_id);
        // The materialized receivable is part of the economic exact set too. A correct
        // action journal with a missing receivable row must not verify.
        const receivable = store.get(
          'SELECT * FROM receivables WHERE revision_id = ? ORDER BY action_key LIMIT 1',
          actionRevision.revision_id,
        )!;
        store.run('DROP TRIGGER IF EXISTS receivables_no_update');
        store.run('UPDATE receivables SET gross_fen = gross_fen + 1 WHERE revision_id = ? AND action_key = ?',
          actionRevision.revision_id, receivable.action_key);
        const wrongReceivable = verifySessionRevision(
          store, String(actionRevision.revision_id), actionFacts as never, actionPrediction,
        );
        assert.equal(wrongReceivable.ok, false);
        assert.ok(wrongReceivable.findings.some((finding) => finding.field === 'receivables.exactSet'));
        store.run('UPDATE receivables SET gross_fen = ? WHERE revision_id = ? AND action_key = ?',
          receivable.gross_fen, actionRevision.revision_id, receivable.action_key);
        store.run('DROP TRIGGER IF EXISTS receivables_no_delete');
        store.run('DELETE FROM receivables WHERE revision_id = ? AND action_key = ?',
          actionRevision.revision_id, receivable.action_key);
        const missingReceivable = verifySessionRevision(
          store, String(actionRevision.revision_id), actionFacts as never, actionPrediction,
        );
        assert.equal(missingReceivable.ok, false);
        assert.ok(missingReceivable.findings.some((finding) => finding.field === 'receivables.exactSet'));
        store.run(
          `INSERT INTO receivables(revision_id, action_key, symbol, bucket, gross_fen, ex_date, pay_date, lot_id, state)
           VALUES(?,?,?,?,?,?,?,?,?)`,
          receivable.revision_id, receivable.action_key, receivable.symbol, receivable.bucket,
          receivable.gross_fen, receivable.ex_date, receivable.pay_date, receivable.lot_id, receivable.state,
        );
        // Qualification is an append-only economic record, not an in-memory answer.
        // Mutating it in this disposable DB must be detected by the independent verifier.
        const persistedQualification = String(store.get(
          'SELECT qualification_json FROM session_qualifications WHERE revision_id = ?', revision.revision_id,
        )?.qualification_json);
        store.run('DROP TRIGGER IF EXISTS session_qualifications_no_update');
        store.run('UPDATE session_qualifications SET qualification_json = ? WHERE revision_id = ?', '{}', revision.revision_id);
        const qualificationTampered = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(qualificationTampered.ok, false);
        assert.ok(qualificationTampered.findings.some((finding) => finding.field === 'qualification.persisted'));
        store.run(
          'UPDATE session_qualifications SET qualification_json = ? WHERE revision_id = ?',
          persistedQualification, revision.revision_id,
        );
        // ... and it FINDS the recorded NAV once it is tampered with. The append-only fence
        // is dropped ONLY in this disposable database, to prove the verifier is not the
        // fence: the verifier must notice the tamper on its own.
        store.run('DROP TRIGGER IF EXISTS realizations_no_update');
        store.run(
          'UPDATE realizations SET realization_json = ? WHERE revision_id = ?',
          JSON.stringify({
            ...JSON.parse(String(store.get('SELECT realization_json FROM realizations WHERE revision_id = ?', revision.revision_id)?.realization_json)) as Record<string, unknown>,
            dailyNav: [{
              tradingDate: '2026-01-06', navFen: 10_000_001, cashFen: 10_000_001,
              receivableFen: 0, marketValueFen: 0, provenance: 'forward', conservationErrorFen: 0,
            }],
          }),
          revision.revision_id,
        );
        const tampered = verifySessionRevision(store, revision.revision_id, facts as never, prediction);
        assert.equal(tampered.ok, false);
        assert.ok(tampered.findings.some((finding) => finding.field === 'navFen'));
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-12',
    name: 'the forward gate counts distinct dates only',
    finding: 'F7',
    positive: () => {
      const qualify = (date: string, provenance: 'forward' | 'historical' = 'forward') => qualifySession({
        session: {
          strategyVersion: 'v1', tradingDate: date, revision: 1, provenance, closed: true, factsComplete: true,
          receiptBeforeDeadline: true, ledgerConserved: true, identityStable: true, leaseHeld: true,
          reconciled: true, drift: false, observedBreakers: [],
        },
        navSeries: [{ tradingDate: date, navFen: 100_000_000, present: true }],
      });
      const sessions = Array.from({ length: 19 }, (_, index) => qualify(`2026-04-${String(index + 1).padStart(2, '0')}`));
      assert.equal(forwardGate(sessions).distinctQualifiedSessions, 19);
      assert.equal(forwardGate(sessions).minimumReached, false);
      const twenty = forwardGate([...sessions, qualify('2026-04-20')]);
      assert.equal(twenty.distinctQualifiedSessions, 20);
      assert.equal(twenty.minimumReached, true);
      assert.equal(twenty.preferred, false);
      const forty = forwardGate([...sessions, ...Array.from({ length: 21 }, (_, index) => qualify(`2026-05-${String(index + 1).padStart(2, '0')}`))]);
      assert.equal(forty.preferred, true);
    },
    negative: () => {
      const qualify = (date: string, revision = 1) => qualifySession({
        session: {
          strategyVersion: 'v1', tradingDate: date, revision, provenance: 'forward', closed: true, factsComplete: true,
          receiptBeforeDeadline: true, ledgerConserved: true, identityStable: true, leaseHeld: true,
          reconciled: true, drift: false, observedBreakers: [],
        },
        navSeries: [{ tradingDate: date, navFen: 100_000_000, present: true }],
      });
      const same = [qualify('2026-06-02'), qualify('2026-06-02', 2), qualify('2026-06-02', 3), qualify('2026-06-02', 4)];
      assert.equal(forwardGate(same).distinctQualifiedSessions, 1);
      const historical = qualifySession({
        session: {
          strategyVersion: 'v1', tradingDate: '2026-06-03', revision: 1, provenance: 'historical', closed: true,
          factsComplete: true, receiptBeforeDeadline: true, ledgerConserved: true, identityStable: true,
          leaseHeld: true, reconciled: true, drift: false, observedBreakers: [],
        },
        navSeries: [{ tradingDate: '2026-06-03', navFen: 100_000_000, present: true }],
      });
      assert.equal(forwardGate([historical]).distinctQualifiedSessions, 0);
    },
  },
  {
    id: 'C1TL1-13',
    name: 'a bootstrap, a historical or an unknown session is not forward evidence',
    finding: 'F7',
    positive: () => {
      for (const provenance of ['historical', 'bootstrap', 'unknown'] as const) {
        const qualification = qualifySession({
          session: {
            strategyVersion: 'v1', tradingDate: '2026-07-04', revision: 1, provenance, closed: true, factsComplete: true,
            receiptBeforeDeadline: true, ledgerConserved: true, identityStable: true, leaseHeld: true,
            reconciled: true, drift: false, observedBreakers: [],
          },
          navSeries: [{ tradingDate: '2026-07-04', navFen: 100_000_000, present: true }],
        });
        assert.equal(qualification.forward, false);
        assert.equal(qualification.state, 'not_qualified');
      }
    },
    negative: () => {
      // F7 control: the qualification state may NOT be injected, and the breakers are
      // COMPUTED from the series, never injected.
      const drawn = qualifySession({
        session: {
          strategyVersion: 'v1', tradingDate: '2026-07-05', revision: 1, provenance: 'forward', closed: true, factsComplete: true,
          receiptBeforeDeadline: true, ledgerConserved: true, identityStable: true, leaseHeld: true,
          reconciled: true, drift: false, observedBreakers: [],
        },
        navSeries: [
          { tradingDate: '2026-07-01', navFen: 100_000_000, present: true },
          { tradingDate: '2026-07-02', navFen: 94_000_000, present: true },
        ],
      });
      assert.equal(drawn.state, 'paused');
      assert.equal(drawn.forward, false);
      assert.ok(drawn.breakers.includes('shadow_drawdown_above_5pct'));
      // The cumulative return breaker.
      const lost = computeSeriesBreakers([
        { tradingDate: '2026-07-01', navFen: 100_000_000, present: true },
        { tradingDate: '2026-07-02', navFen: 96_000_000, present: true },
      ]);
      assert.ok(lost.includes('cumulative_return_below_minus_3pct'));
      // The missing snapshot streak.
      const missing = computeSeriesBreakers([
        { tradingDate: '2026-07-01', navFen: 100_000_000, present: true },
        { tradingDate: '2026-07-02', navFen: 0, present: false },
        { tradingDate: '2026-07-03', navFen: 0, present: false },
      ]);
      assert.ok(missing.includes('two_consecutive_missing_snapshots'));
      // The same breaker must be derived on the PERSISTED qualification path. Predictions
      // define the expected session denominator; two predictions without realizations are
      // two missing snapshots, even though daily_nav contains no placeholder rows.
      const { store, root } = disposableStore('c1t-13-missing-');
      try {
        takeGoldenLease(store);
        const dates = [
          { decision: '2026-03-02', effective: '2026-03-03' },
          { decision: '2026-03-03', effective: '2026-03-04' },
          { decision: '2026-03-04', effective: '2026-03-05' },
        ];
        const receipts = dates.map(({ decision, effective }) => recordPrediction(store, {
          decisionDate: decision, effectiveDate: effective, strategyVersion: 'missing-path-v1',
          planInput: goldenPlanInput({ decisionAt: decision }),
          envelopes: [goldenEnvelope({
            date: decision, session: { date: decision, isTradingDay: true, tradeState: 'normal' },
            opensFen: { '600000': 1000, '600036': 2000 }, closesFen: { '600000': 1000, '600036': 2000 },
            benchmarkB0Bps: 0, benchmarkB1Bps: 0, corporateActions: [],
          })],
          receipt: verifiedStart(), leaseToken: 'golden-lease-token',
          clock: clockAt(`${effective}T01:14:00.000Z`),
        }).receipt);
        const finalDate = dates.at(-1)!.effective;
        const finalFacts = goldenSessionFacts({
          date: finalDate, session: { date: finalDate, isTradingDay: true, tradeState: 'normal' },
          opensFen: { '600000': 1000, '600036': 2000 }, closesFen: { '600000': 1000, '600036': 2000 },
          benchmarkB0Bps: 0, benchmarkB1Bps: 0, corporateActions: [],
        });
        const realized = recordRealization(store, {
          prediction: receipts.at(-1)!,
          facts: finalFacts, factEnvelope: realizationEnvelopeForFacts(finalFacts, 'missing-path-v1'),
          opening: goldenOpeningState(), strategyVersion: 'missing-path-v1', provenance: 'forward',
          start: verifiedStart(), leaseToken: 'golden-lease-token', clock: clockAt(`${finalDate}T10:00:00.000Z`),
        });
        const qualification = JSON.parse(String(store.get(
          'SELECT qualification_json FROM session_qualifications WHERE revision_id = ?', realized.revisionId,
        )?.qualification_json)) as { state: string; forward: boolean; breakers: string[] };
        assert.equal(qualification.state, 'paused');
        assert.equal(qualification.forward, false);
        assert.ok(qualification.breakers.includes('two_consecutive_missing_snapshots'));
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-14',
    name: 'the production database is never opened',
    finding: 'F2',
    positive: () => {
      const guard = new ProductionBoundaryGuard(verifiedStart());
      guard.assertProductionUnchanged();
      guard.assertSidecarsAbsent();
      const root = temporaryShadowRoot(verifiedStart(), 'c1t-14-');
      mkdirSync(resolve(root, 'shadow'), { recursive: true });
      const allowed = guard.assertPathAllowed(resolve(root, 'shadow/c1t-forward.db'));
      assert.ok(allowed.endsWith('c1t-forward.db'));
      removeShadowRoot(root);
    },
    negative: () => {
      const start = verifiedStart();
      const guard = new ProductionBoundaryGuard(start);
      const root = temporaryShadowRoot(start, 'c1t-14n-');
      mkdirSync(resolve(root, 'shadow'), { recursive: true });
      try {
        // F2 control: the production path itself, as the database AND the root.
        assert.throws(
          () => new OperationalShadowStore('/mnt/c/workspace/financial-asset-manager/backend/prisma/dev.db', start),
          /C1T_SHADOW_PRODUCTION_BOUNDARY/u,
        );
        // A RELATIVE path is refused.
        assert.throws(() => guard.assertPathAllowed('shadow/c1t-forward.db'), /C1T_SHADOW_PATH_ALIAS/u);
        // A CASE alias of the production path is refused.
        assert.throws(
          () => guard.assertPathAllowed('/MNT/C/WORKSPACE/FINANCIAL-ASSET-MANAGER/BACKEND/PRISMA/DEV.DB'),
          /C1T_SHADOW_PRODUCTION_BOUNDARY/u,
        );
        // A SYMLINK is refused before it is followed.
        const target = resolve(root, 'shadow/target.db');
        writeFileSync(target, 'not a database');
        symlinkSync(target, resolve(root, 'shadow/link.db'));
        assert.throws(() => guard.assertPathAllowed(resolve(root, 'shadow/link.db')), /C1T_SHADOW_LINK_REFUSED/u);
        // A path OUTSIDE the candidate root is refused: a caller cannot forge the root.
        assert.throws(
          () => new OperationalShadowStore('/tmp/elsewhere.db', start),
          /C1T_SHADOW_PRODUCTION_BOUNDARY/u,
        );
        // The GLOBAL Prisma client is refused.
        assert.throws(
          () => assertNoGlobalPrisma([{ path: 'fake.ts', text: "import { prisma } from '../../../db/prisma.js';" }]),
          /C1T_SHADOW_GLOBAL_PRISMA_REFUSED/u,
        );
        assertNoGlobalPrisma(readOperationalSources(
          resolve(import.meta.dirname, '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational'),
        ));
      } finally { removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-15',
    name: 'every forbidden capability stays false and the modeled order still exists',
    finding: 'F5',
    positive: () => {
      const plan = buildC1TReviewPlan(goldenPlanInput({ decisionAt: SHADOW_DECISION_DATE }));
      assert.deepEqual(
        [plan.canCreateOrder, plan.brokerWriteAllowed, plan.capitalAuthority, plan.productionDatabaseAllowed],
        [false, false, false, false],
      );
      const { store, root } = disposableStore('c1t-15-');
      try {
        takeGoldenLease(store);
        const results = runGoldenFixture(store, verifiedStart());
        const filled = store.all("SELECT state FROM modeled_orders WHERE state = 'filled'") as unknown as Array<{ state: string }>;
        assert.ok(filled.length >= 4, 'the modeled orders are filled inside the shadow');
        assert.ok(results.length > 0);
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      const forged = { ...buildC1TReviewPlan(goldenPlanInput({ decisionAt: SHADOW_DECISION_DATE })), canCreateOrder: true } as never;
      assert.throws(() => assertC1TPlanBounds(forged), /C1T_FORBIDDEN_CAPABILITY/u);
      const receipt = buildStartReceipt();
      assert.ok(receipt.forbiddenActions.some((action) => action.includes('broker')));
      assert.ok(receipt.forbiddenActions.some((action) => action.includes('external order')));
      assert.ok(receipt.forbiddenActions.some((action) => action.includes('capital')));
    },
  },
  {
    id: 'C1TL1-16',
    name: 'the execution reuses the frozen primitives and fails closed',
    finding: 'F5',
    positive: () => {
      // The retry window: the order waits on day 1 to day 5 and EXPIRES on day 6.
      const { store, root } = disposableStore('c1t-16-');
      try {
        takeGoldenLease(store);
        runGoldenFixture(store, verifiedStart(), 'dlv3.c1t-operational-shadow.v1.1', GOLDEN_RETRY_SESSIONS, [
          { symbol: '600000', industryCode: 'BANK', score: 92, proposedWeight: 0.05 },
        ]);
        const orders = store.all('SELECT state, reason, waited_trading_days FROM modeled_orders') as unknown as Array<{ state: string; reason: string; waited_trading_days: number }>;
        const waits = orders.filter((row) => row.state === 'not_filled').map((row) => row.waited_trading_days).sort((a, b) => a - b);
        assert.deepEqual(waits, [1, 2, 3, 4, 5], 'the order waits exactly five trading days');
        const expired = orders.find((row) => row.state === 'expired');
        assert.ok(expired, 'the order expires');
        assert.equal(expired!.reason, 'expired_after_max_delay');
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: () => {
      // F5 controls: the HALT, the LIMIT UP and the UNKNOWN trade state fail closed, and
      // the same-bar execution is refused by the accepted fill model.
      const { store, root } = disposableStore('c1t-16n-');
      try {
        takeGoldenLease(store);
        runGoldenFixture(store, verifiedStart());
        const reasons = store.all('SELECT reason FROM modeled_orders') as unknown as Array<{ reason: string }>;
        assert.ok(reasons.some((row) => row.reason === 'suspended'), 'the halt is refused');
        assert.ok(reasons.some((row) => row.reason === 'limit_up_blocks_buy'), 'the limit up is refused');
        // The costs come from the ACCEPTED cost module: the operational module does not
        // carry a second implementation of them.
        const source = readFileSync(
          resolve(import.meta.dirname, '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/execution.ts'),
          'utf8',
        );
        assert.match(source, /from '\.\.\/\.\.\/ledger\/costs\.js'/u);
        assert.doesNotMatch(source, /Math\.max\(1000, Math\.round\(\(cost\.grossFen/u);
        const zeroCashPendingBuy = runModeledExecution({
          revisionId: 'zero-cash', tradingDate: '2026-01-06', decisionDate: '2026-01-05',
          session: { date: '2026-01-06', isTradingDay: true, tradeState: 'normal' },
          opensFen: { '600000': 1000 }, closesFen: { '600000': 1000 }, cashFen: 0,
          positions: new Map(), targets: new Map(),
          pending: [{
            orderId: 'pending-zero-cash', symbol: '600000', side: 'buy', quantity: 100,
            decisionDate: '2026-01-05', waitedTradingDays: 1,
          }],
          firstSequence: 0,
        });
        assert.equal(zeroCashPendingBuy.cashFen, 0);
        assert.equal(zeroCashPendingBuy.orders[0]?.state, 'cancelled');
        assert.equal(zeroCashPendingBuy.orders.some((order) => order.state === 'filled'), false);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-17',
    name: 'the network boundary is closed before the child and every attempt is recorded',
    finding: 'F9',
    positive: async () => {
      const start = verifiedStart();
      const { store, root } = disposableStore('c1t-17-');
      try {
        const adapter = new BoundedFactAdapter({
          start, attemptAuthority: attemptAuthority(store, start),
          fetchImpl: (async () => new Response('{"rows":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
        });
        const response = await adapter.fetchFact('csindex_official_public', { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' });
        assert.equal(response.status, 200);
        assert.equal(adapter.attempts.length, 1);
        assert.equal(adapter.attempts[0]!.terminal, 'ok');
        assert.ok(adapter.attempts[0]!.rawBytesSha256);
        assert.equal(adapter.budget.consumed, 1);
        const reopened = attemptAuthority(store, start);
        assert.equal(reopened.consumed, 1, 'a process restart cannot reset the shared budget');
      } finally { store.close(); removeShadowRoot(root); }
    },
    negative: async () => {
      const start = verifiedStart();
      const { store, root } = disposableStore('c1t-17n-');
      try {
        const authority = attemptAuthority(store, start);
        // F9 control 1: a REDIRECT is refused and recorded.
        const redirected = new BoundedFactAdapter({
          start, attemptAuthority: authority,
          fetchImpl: (async () => new Response('', { status: 302, headers: { location: 'https://elsewhere.example/x' } })) as unknown as typeof fetch,
        });
        await assert.rejects(
          () => redirected.fetchFact('csindex_official_public', { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }),
          /C1T_SHADOW_NETWORK_REDIRECT_REFUSED/u,
        );
        assert.equal(redirected.attempts[0]!.terminal, 'refused');
        // F9 control 2: a provider that is not on the list.
        const other = new BoundedFactAdapter({ start, attemptAuthority: authority });
        await assert.rejects(() => other.fetchFact('unknown_provider', {}), /C1T_SHADOW_NETWORK_NOT_ALLOWED/u);
        // F9 control 3: a query outside the pinned domain.
        await assert.rejects(
          () => other.fetchFact('csindex_official_public', { indexCode: ['NOT_PINNED'], startDate: '20261001', endDate: '20261030' }),
          /C1T_SHADOW_NETWORK_PATH_REFUSED/u,
        );
        // F9 control 4: a BaoStock parameter outside its domain is refused BEFORE the child.
        assert.throws(
          () => other.queryBaostock('query_history_k_data_plus', {
            code: 'sh.600000', fields: 'date,close', start_date: '2030-01-01', end_date: '2030-02-01', frequency: 'd', adjustflag: '3',
          }),
          /C1T_SHADOW_NETWORK_PARAMETER_REFUSED/u,
        );
        assert.equal(baostockParametersAllowed(start.receipt.network.baostockSdkAllowlist, 'query_hs300_stocks', {}).allowed, false);
      assert.equal(baostockParametersAllowed(start.receipt.network.baostockSdkAllowlist, 'query_hs300_stocks', {
        date: start.receipt.network.baostockSdkAllowlist.membershipDate,
      }).allowed, true);
      assert.equal(baostockParametersAllowed(start.receipt.network.baostockSdkAllowlist, 'query_stock_basic', {
        code: '600000',
      }).allowed, false, 'a bare six-digit symbol is never a BaoStock membership identity');
        assert.throws(
        () => assertPinnedPythonIdentity({
          path: '/usr/bin/python3.12', realpath: '/usr/bin/python3.12', device: '2096', inode: '824123',
          bytes: 8_020_928, sha256: 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
          version: 'Python 3.12.3',
        }),
        /C1T_SHADOW_NETWORK_IDENTITY_DRIFT/u,
      );
      // F9 control 5: the budget is RESERVED before the connection.
        assert.throws(
        () => other.queryBaostock('query_trade_dates', { start_date: '2026-10-01', end_date: '2026-11-02' }),
        /C1T_SHADOW_NETWORK_IDENTITY_DRIFT|C1T_SHADOW_NETWORK_BUDGET/u,
      );
      // F9 control 6: EVERY retry consumes the shared budget.
        const beforeRetry = authority.consumed;
        const budgeted = new BoundedFactAdapter({
          start, attemptAuthority: authority,
          fetchImpl: (async () => { throw new Error('connection reset'); }) as unknown as typeof fetch,
        });
        await assert.rejects(
          () => budgeted.fetchFact('csindex_official_public', { indexCode: ['H00300'], startDate: '20261001', endDate: '20261030' }),
          /C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED/u,
        );
        assert.equal(budgeted.budget.consumed - beforeRetry, 3);
      } finally { store.close(); removeShadowRoot(root); }
    },
  },
  {
    id: 'C1TL1-18',
    name: 'the shadow starts with 100,000 CNY and exactly one mechanical scale sensitivity',
    finding: 'F8',
    positive: () => {
      const receipt = buildStartReceipt();
      assert.equal(receipt.initialEquityFen, 10_000_000);
      assert.equal(receipt.historicalBaselineCny, 300_000);
      assert.equal(receipt.historicalSensitivityCny, 100_000);
      const opening = JSON.parse(receipt.openingStateCanonicalJson) as Record<string, unknown[]>;
      assert.deepEqual(opening['positions'], []);
      assert.deepEqual(opening['acquisitionLots'], []);
      assert.deepEqual(opening['receivables'], []);
      const accepted = acceptedGate6ScaleInput();
      const disclosure = runScaleSensitivity(accepted);
      assert.equal(disclosure.acceptedFillCount, 18);
      assert.equal(disclosure.baseline.consideredOrders, 18);
      assert.equal(disclosure.sensitivity.consideredOrders, 18);
      // The whole lot leaves a residue at the smaller capital.
      assert.ok(disclosure.sensitivity.lotResidualShares > disclosure.baseline.lotResidualShares);
      // The commission is charged ONLY on the fills.
      assert.ok(disclosure.baseline.commissionFen > 0);
      assert.ok(disclosure.sensitivity.commissionFen > 0);
    },
    negative: () => {
      const accepted = acceptedGate6ScaleInput();
      // A syntactically valid hash pair cannot authorize an invented or incomplete fill set.
      assert.throws(() => runScaleSensitivity({
        ...accepted, acceptedFills: accepted.acceptedFills.slice(1),
      }), /C1T_SHADOW_SCALE_SENSITIVITY_REFUSED/u);
      // A capital that is neither the accepted baseline nor the ONE sensitivity is refused.
      assert.throws(
        () => runScaleSensitivity({
          baselineCapitalFen: 10_000_000,
          acceptedFills: accepted.acceptedFills,
          inputHashes: accepted.inputHashes,
        }),
        /C1T_SHADOW_SCALE_SENSITIVITY_REFUSED/u,
      );
      // An unpinned input is refused.
      assert.throws(
        () => runScaleSensitivity({
          baselineCapitalFen: 30_000_000,
          acceptedFills: accepted.acceptedFills,
          inputHashes: { ...accepted.inputHashes, acceptedJournalSha256: 'not-a-hash' },
        }),
        /C1T_SHADOW_SCALE_SENSITIVITY_REFUSED/u,
      );
    },
  },
];

/** The acceptance matrix. */
export function acceptanceMatrix(): MatrixItem[] { return ITEMS; }

/**
 * The DECISIVE CONCURRENCY CONTROL of F4: TWO INDEPENDENT PROCESSES.
 *
 * Both processes start concurrently. Exactly one acquires the lease and records the
 * prediction; the other observes and returns the winner's persisted identity.
 */
export async function twoProcessConcurrencyControl(): Promise<{ winner: string; loser: string; predictions: number }> {
  const start = verifiedStart();
  const root = temporaryShadowRoot(start, 'c1t-concurrency-');
  mkdirSync(resolve(root, 'shadow'), { recursive: true });
  const databasePath = resolve(root, 'shadow/c1t-forward.db');
  const script = resolve(import.meta.dirname, 'dlv3-c1t-shadow-worker.ts');
  try {
    // Bootstrap the disposable schema once, exactly as deployment/migration would do.
    // The control below is about concurrent economic writers and lease ownership, not
    // racing two CREATE TABLE migrations against an empty SQLite file.
    const bootstrap = new OperationalShadowStore(databasePath, start);
    bootstrap.close();
    const runWorker = (role: string): Promise<{ predictionId: string; status: string }> => new Promise((resolveWorker, rejectWorker) => {
      const child = spawn(process.execPath, [
        resolve(import.meta.dirname, '../../../node_modules/tsx/dist/cli.mjs'), script,
        '--database=' + databasePath, '--root=' + root, `--role=${role}`,
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.on('data', (chunk: string) => { stderr += chunk; });
      child.once('error', rejectWorker);
      child.once('close', (code) => {
        if (code !== 0) {
          rejectWorker(new Error(`the ${role} worker exited ${code}: ${stderr.slice(0, 300)}`));
          return;
        }
        resolveWorker(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as { predictionId: string; status: string });
      });
    });
    // Both processes are launched before either result is awaited.
    const [left, right] = await Promise.all([runWorker('contender-a'), runWorker('contender-b')]);
    const winnerPayload = left.status === 'recorded' ? left : right;
    const loserPayload = left.status === 'recorded' ? right : left;
    const store = new OperationalShadowStore(databasePath, start);
    try {
      const predictions = Number(store.get('SELECT COUNT(*) AS n FROM predictions')?.n ?? 0);
      return { winner: winnerPayload.predictionId, loser: loserPayload.predictionId, predictions };
    } finally { store.close(); }
  } finally {
    removeShadowRoot(root);
  }
}

/** Actual overlapping realization writers: the stale-token loser is fenced, then observes the winner. */
export async function twoProcessRealizationConcurrencyControl(): Promise<{
  winner: string; loser: string; counts: { realizations: number; dailyNav: number; qualifications: number };
}> {
  const start = verifiedStart();
  const root = temporaryShadowRoot(start, 'c1t-realization-concurrency-');
  mkdirSync(resolve(root, 'shadow'), { recursive: true });
  const databasePath = resolve(root, 'shadow/c1t-forward.db');
  const script = resolve(import.meta.dirname, 'dlv3-c1t-shadow-worker.ts');
  try {
    const bootstrap = new OperationalShadowStore(databasePath, start);
    bootstrap.acquireLease(C1T_SHADOW_LEASE_SCOPE, 'winner', 'winner-token', '2099-01-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z');
    recordPrediction(bootstrap, { ...predictionInput(undefined, 'winner-token'), receipt: start });
    bootstrap.close();
    const runWorker = (role: string, token: string): Promise<{ realizationId: string; status: string }> => new Promise((resolveWorker, rejectWorker) => {
      const child = spawn(process.execPath, [
        resolve(import.meta.dirname, '../../../node_modules/tsx/dist/cli.mjs'), script,
        '--database=' + databasePath, '--root=' + root, `--role=${role}`, `--token=${token}`,
      ], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = ''; let stderr = '';
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.on('data', (chunk: string) => { stderr += chunk; });
      child.once('error', rejectWorker);
      child.once('close', (code) => {
        if (code !== 0) return rejectWorker(new Error(`the ${role} worker exited ${code}: ${stderr.slice(0, 300)}`));
        resolveWorker(JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as { realizationId: string; status: string });
      });
    });
    const [winner, loser] = await Promise.all([
      runWorker('realization-winner', 'winner-token'), runWorker('realization-loser', 'stale-token'),
    ]);
    const store = new OperationalShadowStore(databasePath, start);
    try {
      return {
        winner: winner.realizationId, loser: loser.realizationId,
        counts: {
          realizations: Number(store.get('SELECT COUNT(*) AS n FROM realizations')?.n ?? 0),
          dailyNav: Number(store.get('SELECT COUNT(*) AS n FROM daily_nav')?.n ?? 0),
          qualifications: Number(store.get('SELECT COUNT(*) AS n FROM session_qualifications')?.n ?? 0),
        },
      };
    } finally { store.close(); }
  } finally { removeShadowRoot(root); }
}
