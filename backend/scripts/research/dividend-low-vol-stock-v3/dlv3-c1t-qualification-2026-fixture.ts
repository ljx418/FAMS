import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { projectBronzePrices } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/baostock-projection.js';
import { assertSliceProjection, expectedFactDigest, homogeneousTradeState, type ProjectedFact } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/slice-projection.js';
import { buildC1TReviewPlan } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.js';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';
import { runModeledExecution } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/execution.js';
import { runHistoricalExecution } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/execution.js';
import { diagnoseDecision, membershipDigest } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-evaluation.js';
import { admitBenchmarkCoverage, type BenchmarkPartitionPin, type ProjectedBenchmarkLevel } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/benchmark-coverage.js';
import { proveTechnicalWarmup } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/technical-warmup.js';
import { projectLong25SourcePins } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/sealed-lineage.js';
import { applyFrozenC1TCandidateRoute, replayFrozenC1TDecision } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/frozen-selector.js';
import { executeFirstOpeningSlice, type OpeningEvidence } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-slice.js';
import { assessC1TAnnualQualification, descriptiveExcessInterval } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/annual-verdict.js';
import { projectE16DecisionWindows } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/e16-projection.js';
import { openingEvidenceFromRaw, openingQuoteForLedger } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/opening-evidence.js';
import { projectCsiBenchmark } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/csi-projection.js';
import { firstBenchmarkCalendar, proveFirstBenchmarks } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-benchmark-proof.js';
import { projectDecisionFinancials } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/financial-projection.js';
import { projectDecisionMarketFacts } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-market-projection.js';
import { composeFirstDecision, DECISION_SOURCE_NAMES } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/first-decision.js';
import { receiveDecisionCapsule } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/decision-capsule.js';
import { verifyIndependentFirstOpening } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/independent-first-opening.js';
import type { FieldFacts } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import type { TradeState } from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';

// Entirely synthetic; no filesystem or accession receipt.
const A = '600001';
const B = '600002';
const boundary = {
  earliestDate: '2025-01-01', decisionDate: '2025-12-31', effectiveDate: '2026-01-05',
  decisionAsOf: '2025-12-31T07:00:00.000Z', executionAsOf: '2026-01-05T07:00:00.000Z',
};
const row: ProjectedFact = {
  key: 'synthetic-e10', kind: 'evaluator_input', symbol: A, factDate: '2025-12-31',
  availableAt: boundary.decisionAsOf, basis: 'point_in_time', sourceSha256: 'a'.repeat(64), payload: 1,
};
const bar: ProjectedFact = {
  key: 'synthetic-execution-bar', kind: 'bar', symbol: A, factDate: boundary.effectiveDate,
  availableAt: '2026-01-05T01:30:00.000Z', basis: 'raw_unadjusted',
  sourceSha256: 'b'.repeat(64), payload: { openFen: 1000 },
};
const decisionHash = expectedFactDigest([row]);
const executionHash = expectedFactDigest([bar]);
const decision = (rows: ProjectedFact[], hash = decisionHash) => assertSliceProjection('decision', boundary, [row], hash, rows);
const execution = (rows: ProjectedFact[]) => assertSliceProjection('execution', boundary, [bar], executionHash, rows);
let passed = 0;
function check(name: string, body: () => void) {
  body(); passed++; console.log('PASS', name);
}
check('decision and raw execution identity exact set', () => { decision([row]); execution([bar]); });
check('reject fact not published by decision', () => assert.throws(() => decision([{ ...row, availableAt: '2025-12-31T07:00:00.001Z' }]), /TIME_ESCAPE/));
check('reject same-length wrong security', () => assert.throws(() => decision([{ ...row, symbol: B }]), /UNEXPECTED_IDENTITY/));
check('reject self-consistent shrinking of denominator', () => assert.throws(() => assertSliceProjection('decision', boundary, [], decisionHash, []), /DENOMINATOR_HASH/));
check('reject missing and duplicate', () => {
  assert.throws(() => decision([]), /MISSING_FACT/);
  assert.throws(() => decision([row, row]), /DUPLICATE_FACT/);
});
check('reject changed original hash', () => assert.throws(() => decision([{ ...row, sourceSha256: 'b'.repeat(64) }]), /SOURCE_HASH/));
check('reject wrong original price basis', () => assert.throws(() => execution([{ ...bar, basis: 'official_total_return' }]), /MISSING_OR_WRONG_BASIS/));
check('reject execution rows leaking into decision', () => assert.throws(
  () => assertSliceProjection('decision', boundary, [bar], executionHash, [bar]), /TIME_ESCAPE/));
check('reject missing, unknown and mixed symbol trade states with existing single-state handler', () => {
  assert.throws(() => homogeneousTradeState([A, B], new Map([[A, 'normal']])), /STATE_EXACT_SET/);
  assert.throws(() => homogeneousTradeState([A], new Map([[A, 'unknown']])), /STATE_NOT_PROVED/);
  const mixed = new Map<string, TradeState>([[A, 'normal'], [B, 'limit_up_locked']]);
  assert.throws(() => homogeneousTradeState([A, B], mixed), /MIXED_SECURITY_STATE_UNSUPPORTED/);
});
check('frozen plan to original opening fill, synthetic one-symbol control', () => {
  decision([row]); execution([bar]);
  const plan = buildC1TReviewPlan({
    decisionAt: boundary.decisionDate, releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY,
    marketCloseComplete: true, candidates: [{ symbol: A, industryCode: 'TEST', score: 100, proposedWeight: .05 }],
    b1History: [], positions: [],
  });
  assert.equal(plan.canCreateOrder, false);
  const result = runModeledExecution({
    revisionId: 'synthetic-2026', tradingDate: boundary.effectiveDate, decisionDate: boundary.decisionDate,
    session: { date: boundary.effectiveDate, isTradingDay: true, tradeState: homogeneousTradeState([A], new Map([[A, 'normal']])) },
    cashFen: 10_000_000, positions: new Map(), targets: new Map(plan.targets.map(x => [x.symbol, x.weight])),
    pending: [], opensFen: { [A]: 1000 }, closesFen: { [A]: 1000 }, firstSequence: 0,
  });
  assert.equal(result.orders.length, 1);
  assert.equal(result.orders[0]?.state, 'filled');
  assert.equal(result.orders[0]?.quantity, 100);
  assert.equal(result.cashFen, 9_899_000);
});
check('reproduce incorrect fill if heterogeneous states collapse to normal', () => {
  const states = new Map<string, TradeState>([[A, 'normal'], [B, 'limit_up_locked']]);
  const base = {
    revisionId: 'synthetic-mixed', tradingDate: boundary.effectiveDate, decisionDate: boundary.decisionDate,
    cashFen: 10_000_000, positions: new Map(), targets: new Map([[A, .05], [B, .05]]),
    pending: [], opensFen: { [A]: 1000, [B]: 1000 }, closesFen: { [A]: 1000, [B]: 1000 }, firstSequence: 0,
  };
  const collapsed = runModeledExecution({ ...base, session: { date: boundary.effectiveDate, isTradingDay: true, tradeState: 'normal' } });
  assert.equal(collapsed.orders.find(x => x.symbol === B)?.state, 'filled');
  const blocked = runModeledExecution({ ...base, session: { date: boundary.effectiveDate, isTradingDay: true, tradeState: 'limit_up_locked' } });
  assert.notEqual(blocked.orders.find(x => x.symbol === A)?.state, 'filled');
  assert.throws(() => homogeneousTradeState([A, B], states), /MIXED_SECURITY_STATE_UNSUPPORTED/);
});
const C = '600003', D = '600004', E = '600005';
const session = { date: boundary.effectiveDate, isTradingDay: true };
const opensFen = { [A]: 1000, [B]: 1000, [C]: 1000, [D]: 1000, [E]: 1000 };
const base = {
  revisionId: 'synthetic-adapter', tradingDate: boundary.effectiveDate, decisionDate: boundary.decisionDate,
  cashFen: 1100, firstSequence: 9, opensFen, closesFen: opensFen,
  positions: new Map([[A, { symbol: A, quantity: 2000, sellableQuantity: 2000 }],
    [D, { symbol: D, quantity: 200, sellableQuantity: 200 }], [E, { symbol: E, quantity: 100, sellableQuantity: 0 }]]),
  targets: new Map([[B, .05], [C, .05]]),
  pending: [{ orderId: 'synthetic-expired', symbol: B, quantity: 100, side: 'buy' as const,
    decisionDate: '2025-12-24', waitedTradingDays: 5 }],
};
const all = [A, B, C, D, E];
function states(list: TradeState[]) {
  return new Map(all.map((symbol, index) => [symbol, list[index]!] as const));
}
for (const tradeState of ['normal', 'suspended', 'limit_up_locked', 'limit_down_locked'] as const) {
  check(`byte-equivalent frozen journal and orders on homogeneous ${tradeState}`, () => {
    const historical = runHistoricalExecution({ ...base, session, stateBySymbol: states(all.map(() => tradeState)) });
    const frozen = runModeledExecution({ ...base, session: { ...session, tradeState } });
    assert.deepEqual(historical, frozen);
    assert.equal(JSON.stringify(historical), JSON.stringify(frozen));
  });
}
check('mixed normal sale, normal buy, locked buy, locked sale, and T+1 share cash and order sequence', () => {
  const r = runHistoricalExecution({ ...base, pending: [], session,
    stateBySymbol: states(['normal', 'normal', 'limit_up_locked', 'limit_down_locked', 'normal']) });
  assert.deepEqual(r.orders.map(o => [o.symbol, o.side, o.state]), [
    [A, 'sell', 'filled'], [D, 'sell', 'not_filled'], [E, 'sell', 'cancelled'],
    [B, 'buy', 'filled'], [C, 'buy', 'not_filled'],
  ]);
  assert.equal(r.orders[1]?.reason, 'limit_down_blocks_sell');
  assert.equal(r.orders[4]?.reason, 'limit_up_blocks_buy');
  assert.equal(r.orders[3]?.quantity, 100);
  assert.deepEqual(r.pending.map(x => x.symbol), [D, C]);
  const net = r.orders.reduce((sum, order) => !order.cost ? sum :
    sum + (order.side === 'sell' ? order.cost.grossFen : -order.cost.grossFen) - order.cost.commissionFen - order.cost.stampDutyFen, base.cashFen);
  assert.equal(r.cashFen, net);
  assert.deepEqual(r.events.map((x, i) => x.seq === base.firstSequence + i + 1), r.events.map(() => true));
});
check('only the suspended symbol waits; five-day retry terminates without a fill', () => {
  const r = runHistoricalExecution({ ...base, session,
    stateBySymbol: states(['normal', 'normal', 'suspended', 'normal', 'normal']) });
  assert.equal(r.orders.find(x => x.symbol === B)?.state, 'expired');
  assert.equal(r.orders.find(x => x.symbol === C)?.reason, 'suspended');
  assert.equal(r.orders.find(x => x.symbol === A)?.state, 'filled');
});
check('reject unknown, missing and substituted state before placing orders', () => {
  const complete = states(all.map(() => 'normal'));
  const unknown = new Map(complete).set(D, 'unknown');
  assert.throws(() => runHistoricalExecution({ ...base, session, stateBySymbol: unknown }), /STATE_UNPROVED:600004/);
  const missing = new Map(complete); missing.delete(D);
  assert.throws(() => runHistoricalExecution({ ...base, session, stateBySymbol: missing }), /STATE_EXACT_SET/);
  assert.throws(() => runHistoricalExecution({ ...base, session, stateBySymbol: missing.set('601000', 'normal') }), /STATE_UNPROVED:600004/);
});
const bronzeRow = {
  date: boundary.effectiveDate, code: 'sh.' + A, open: '10.00', high: '10.50', low: '9.80',
  close: '10.40', preclose: '10.00', amount: '123700.00', tradestatus: '1', isST: '0', volume: '12300',
};
function bronzeFixture(rows = [bronzeRow, { ...bronzeRow, date: '2026-01-06' }], adjustflag = '3') {
  const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const bytes = Buffer.from(JSON.stringify({ rows, fields: Object.keys(bronzeRow), valid_empty: false }));
  const meta = Buffer.from(JSON.stringify({
    provider: 'baostock', endpoint: 'query_history_k_data_plus', payloadSha256: hash(bytes),
    params: { code: 'sh.' + A, adjustflag, frequency: 'd', start: '2025-12-01', end: '2026-01-06' },
  }));
  const pin = {
    symbol: A, code: 'sh.' + A, payloadSha256: hash(bytes), metadataSha256: hash(meta), payloadSize: bytes.length,
    sourceFrom: '2025-12-01', sourceThrough: '2026-01-06', projectorFrom: boundary.effectiveDate,
    projectorThrough: boundary.effectiveDate, requestedDates: [boundary.effectiveDate],
  };
  return { pin, meta, bytes };
}
check('bronze exact projection strips all non-requested dates and fields and preserves source digest', () => {
  const x = bronzeFixture();
  const out = projectBronzePrices(x.pin, x.meta, x.bytes);
  assert.equal(out.length, 1);
  assert.equal(out[0]?.date, boundary.effectiveDate);
  assert.equal(out[0]?.open, '10.00');
  assert.equal(out[0]?.sourceSha256, x.pin.payloadSha256);
  assert.equal(out[0]?.tradeStatus, '1');
  assert(!('limitState' in out[0]!));
  assert(!('volume' in out[0]!));
});
check('bronze refuses altered original bytes before interpretation', () => {
  const x = bronzeFixture();
  const changed = Buffer.from(x.bytes.toString().replace('10.50', '10.51'));
  assert.throws(() => projectBronzePrices(x.pin, x.meta, changed), /SOURCE_BYTES/);
  assert.throws(() => projectBronzePrices(x.pin, Buffer.concat([x.meta, Buffer.from(' ')]), x.bytes), /SOURCE_BYTES/);
});
check('bronze refuses repinned adjusted source and out-of-projection requested date', () => {
  const x = bronzeFixture(undefined, '2');
  assert.throws(() => projectBronzePrices(x.pin, x.meta, x.bytes), /SOURCE_SCOPE/);
  assert.throws(() => projectBronzePrices({ ...x.pin, requestedDates: ['2026-01-06'] }, x.meta, x.bytes), /PROJECTION_PIN/);
});
check('bronze refuses repinned wrong security, duplicate or beyond physical range', () => {
  for (const rows of [[{ ...bronzeRow, code: 'sh.' + B }], [bronzeRow, bronzeRow],
    [bronzeRow, { ...bronzeRow, date: '2026-01-07' }]]) {
    const x = bronzeFixture(rows);
    assert.throws(() => projectBronzePrices(x.pin, x.meta, x.bytes), /ROW_IDENTITY/);
  }
});
check('bronze refuses absent session or unknown trade status, preserves real suspended no-open', () => {
  const missing = bronzeFixture([{ ...bronzeRow, date: '2026-01-06' }]);
  assert.throws(() => projectBronzePrices(missing.pin, missing.meta, missing.bytes), /MISSING_DATE/);
  const unknown = bronzeFixture([{ ...bronzeRow, tradestatus: '' }]);
  assert.throws(() => projectBronzePrices(unknown.pin, unknown.meta, unknown.bytes), /MISSING_STATE/);
  const suspended = bronzeFixture([{ ...bronzeRow, tradestatus: '0', open: '' }]);
  const [observed] = projectBronzePrices(suspended.pin, suspended.meta, suspended.bytes);
  assert.equal(observed?.tradeStatus, '0');
  assert.equal(observed?.open, null);
});
const syntheticMembers = Array.from({ length: 300 }, (_, i) => String(600001 + i));
function decisionFacts(members = syntheticMembers): FieldFacts {
  return {
    intervals: [{ effectiveFrom: boundary.decisionDate, effectiveTo: null, memberCount: members.length, members }],
    prices: new Map(), profit: new Map(), cash: new Map(), actions: new Map(),
    dividendPartitions: new Map(), industry: new Map(), master: new Map(),
  };
}
const frozenMemberDigest = membershipDigest(syntheticMembers);
const evaluateDecision = (facts: FieldFacts) => diagnoseDecision(boundary.decisionDate, 300, frozenMemberDigest, facts);
check('decision preserves all 300 insufficient identities without producing an all-cash plan', () => {
  const out = evaluateDecision(decisionFacts([...syntheticMembers].reverse()));
  assert.deepEqual(out.rows.map(x => x.symbol), syntheticMembers);
  assert(out.rows.every(row => row.evaluations.length === 17 && row.terminalState === 'data_insufficient'));
  assert.equal(out.insufficientCount, 300);
  assert.equal(out.decisionUsableForScoring, false);
  assert(!('targets' in out));
});
check('decision refuses missing, substituted or duplicated constituents', () => {
  const shortened = syntheticMembers.slice(1);
  for (const members of [shortened, [...shortened, '999999'], [...shortened, shortened[0]!]]) {
    assert.throws(() => evaluateDecision(decisionFacts(members)), /C1T_DECISION_MEMBERSHIP_UNBOUND/);
  }
});
check('decision refuses future industry and extra-security facts', () => {
  const future = decisionFacts();
  future.v2 = {
    industryIntervals: new Map([[A, [{ symbol: A, industryCode: 'SYN', effectiveFrom: boundary.decisionDate,
      effectiveTo: null, availableAt: boundary.effectiveDate }]]]),
    signalWindows: new Map(), annualFundamentals: new Map(), payoutByPeriod: new Map(),
    conservationHeld: false, dependencySetPresent: false, sourceManifestPresent: false, accountingPresent: false,
  };
  assert.throws(() => evaluateDecision(future), /C1T_DECISION_FUTURE_FACT/);
  const extra = decisionFacts();
  extra.prices.set('999999', new Map());
  assert.throws(() => evaluateDecision(extra), /C1T_DECISION_EXTRA_SECURITY/);
});
const priorBenchmarkDate = '2025-12-30';
const bmExpected = { B0: [boundary.decisionDate, boundary.effectiveDate],
  B1: [priorBenchmarkDate, boundary.decisionDate, boundary.effectiveDate] };
const bmPins: BenchmarkPartitionPin[] = [
  { role: 'B0', indexCode: 'H00300', sourceSha256: '0'.repeat(64), from: '2025-12-01', through: '2026-01-31' },
  { role: 'B1', indexCode: 'H20269', sourceSha256: '1'.repeat(64), from: '2025-12-01', through: '2025-12-31' },
  { role: 'B1', indexCode: 'H20269', sourceSha256: '2'.repeat(64), from: '2026-01-01', through: '2026-01-31' },
];
const bmRows: ProjectedBenchmarkLevel[] = bmPins.flatMap(pin => bmExpected[pin.role]
  .filter(date => date >= pin.from && date <= pin.through)
  .map(date => ({ role: pin.role, indexCode: pin.indexCode, sourceSha256: pin.sourceSha256,
    date, basis: 'official_total_return', close: 100.123456 + Number(date.slice(-2)) })));
check('benchmark coverage stitches exact eligible dates across source partitions without changing levels', () => {
  const actual = admitBenchmarkCoverage(bmExpected, bmPins, [...bmRows].reverse());
  assert.deepEqual(actual.B1, bmRows.filter(row => row.role === 'B1').map(({ date, close }) => ({ date, close })));
});
check('benchmark cannot hide a missing session behind a second close or extra date', () => {
  const b1Evaluation = bmRows.at(-1)!;
  assert.throws(() => admitBenchmarkCoverage(bmExpected, bmPins, bmRows.slice(0, -1)), /C1T_BENCHMARK_MISSING_SESSION:B1\|2026-01-05/);
  assert.throws(() => admitBenchmarkCoverage(bmExpected, bmPins, [...bmRows.slice(0, -1), bmRows[0]!]), /C1T_BENCHMARK_DUPLICATE_SESSION/);
  assert.throws(() => admitBenchmarkCoverage(bmExpected, bmPins, [...bmRows.slice(0, -1), { ...b1Evaluation, date: '2026-01-04' }]), /C1T_BENCHMARK_EXTRA_SESSION/);
});
check('benchmark rejects wrong source, price basis, missing pin and overlapping pin', () => {
  const final = bmRows.at(-1)!;
  for (const mutated of [{ ...final, sourceSha256: bmPins[1]!.sourceSha256 }, { ...final, basis: 'price_index' }, { ...final, indexCode: 'H30269' }]) {
    assert.throws(() => admitBenchmarkCoverage(bmExpected, bmPins, [...bmRows.slice(0, -1), mutated]), /C1T_BENCHMARK_ROW_IDENTITY/);
  }
  assert.throws(() => admitBenchmarkCoverage(bmExpected, bmPins.slice(0, -1), bmRows), /C1T_BENCHMARK_UNPINNED_SESSION/);
  assert.throws(() => admitBenchmarkCoverage(bmExpected, [...bmPins, bmPins.at(-1)!], bmRows), /C1T_BENCHMARK_PIN_INVALID/);
});
const technicalHistory = Array.from({ length: 240 }, (_, i) => {
  const start = Date.UTC(2025, 0, 1);
  return { date: new Date(start + i * 86400000).toISOString().slice(0, 10), close: 100 + i };
});
const technicalDates = (rows: typeof technicalHistory) => rows.map(row => row.date);
check('200 observation truncation changes the same frozen C1-T target despite identical decision day', () => {
  const makePlan = (b1History: typeof technicalHistory) => buildC1TReviewPlan({
    decisionAt: boundary.decisionDate, releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY,
    marketCloseComplete: true, candidates: [{ symbol: A, industryCode: 'SYN', score: 90, proposedWeight: .05 }],
    b1History, positions: [],
  });
  const full = makePlan(technicalHistory);
  const truncated = makePlan(technicalHistory.slice(-200));
  assert.equal(full.technicalState, 'GREEN');
  assert.equal(truncated.technicalState, 'RED');
  assert.equal(full.targets[0]?.weight, .05);
  assert.equal(truncated.targets[0]?.weight, .05 / 3);
});
check('technical warmup proves convergence before decision without choosing an initial market state', () => {
  const proof = proveTechnicalWarmup(boundary.decisionDate, technicalDates(technicalHistory), technicalHistory);
  assert.deepEqual(proof, { anchorDate: technicalHistory[209]!.date, state: 'GREEN', consecutiveDesired: 10, priorSessions: 240 });
  const tail = technicalHistory.slice(-200);
  assert.throws(() => proveTechnicalWarmup(boundary.decisionDate, technicalDates(tail), tail), /C1T_U3_WARMUP_ANCHOR_UNPROVED/);
  const almost = technicalHistory.slice(0, 209);
  assert.throws(() => proveTechnicalWarmup(boundary.decisionDate, technicalDates(almost), almost), /C1T_U3_WARMUP_ANCHOR_UNPROVED/);
});
check('five computable AMBER days or one computable RED day establish the same type of anchor', () => {
  const amber = technicalHistory.slice(0, 205).map((row, i) => ({ ...row, close: 1000 - i }));
  assert.deepEqual(proveTechnicalWarmup(boundary.decisionDate, technicalDates(amber), amber),
    { anchorDate: amber[204]!.date, state: 'AMBER', consecutiveDesired: 5, priorSessions: 205 });
  const red = technicalHistory.slice(0, 201).map((row, i) => ({ ...row, close: i === 199 ? 20 : row.close }));
  assert.deepEqual(proveTechnicalWarmup(boundary.decisionDate, technicalDates(red), red),
    { anchorDate: red[200]!.date, state: 'RED', consecutiveDesired: 1, priorSessions: 201 });
});
check('technical anchor cannot use a missing or decision-day benchmark observation', () => {
  assert.throws(() => proveTechnicalWarmup(boundary.decisionDate, technicalDates(technicalHistory),
    technicalHistory.filter((_, i) => i !== 3)), /C1T_U3_WARMUP_HISTORY_INCOMPLETE/);
  const withDecision = [...technicalHistory, { date: boundary.decisionDate, close: 999 }];
  assert.throws(() => proveTechnicalWarmup(boundary.decisionDate, technicalDates(withDecision), withDecision), /C1T_U3_WARMUP_HISTORY_INCOMPLETE/);
});
const lineagePath = 'backend/data/research/synthetic/benchmark_total_return__H20269__2024Q4_2025Q3/partition.json';
const lineageEntry = { path: lineagePath, sourceSha256: 'e'.repeat(64) };
const hashBytes = (x: Buffer | string) => createHash('sha256').update(x).digest('hex');
function lineageFixture(entries = [lineageEntry], surfaceHash = hashBytes(JSON.stringify(entries))) {
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'dlv3.u2-long25-continuation.v2',
    b1: { '2026-02-08': 99999 }, targetSurfaces: { exposed: ['SYNTHETIC_VALUE_MUST_NOT_LEAK'] },
    sourceSurface: { entries, exactSetSha256: surfaceHash } }));
  return { bytes, pin: { sourcePaths: [lineagePath], parentSha256: hashBytes(bytes), parentBytes: bytes.length } };
}
check('sealed lineage emits only the requested pin, never embedded results', () => {
  const { bytes, pin } = lineageFixture([lineageEntry, { path: 'backend/other.json', sourceSha256: 'f'.repeat(64) }]);
  assert.deepEqual(projectLong25SourcePins(bytes, pin), [lineageEntry]);
});
check('sealed lineage refuses changed parent, invalid exact set, duplicates and missing source', () => {
  const { bytes, pin } = lineageFixture();
  const modified = Buffer.from(bytes.toString().replace('99999', '99998'));
  assert.throws(() => projectLong25SourcePins(modified, pin), /C1T_LINEAGE_PARENT_IDENTITY/);
  for (const [candidate, guard] of [[lineageFixture([lineageEntry], 'a'.repeat(64)), /SURFACE_IDENTITY/],
    [lineageFixture([lineageEntry, lineageEntry]), /ENTRY_IDENTITY/],
    [lineageFixture([]), /SOURCE_MISSING/]] as const) {
    assert.throws(() => projectLong25SourcePins(candidate.bytes, candidate.pin), guard);
  }
  assert.throws(() => projectLong25SourcePins(bytes, { ...pin, sourcePaths: ['backend/../secret'] }), /PATH_SET/);
});
const routeRows = evaluateDecision(decisionFacts()).rows.slice(0, 6).map(({ symbol, evaluations }) => ({
  symbol, evaluations: evaluations.map(ev => ev.identity.fieldId === 'E13'
    ? { ...ev, reasonCode: 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' } : ev),
}));
const routeRanked = routeRows.map(({ symbol }, i) => ({
  symbol, rank: i + 1, score: 100 - i, industryCode: 'SYN', industry: 'SYN',
}));
const routeDividends = routeRows.flatMap(({ symbol }, i) => ['2024-07-15', '2025-07-15'].map((date, j) => ({
  symbol, reportPeriod: `${2023 + j}-12-31`, availableAt: date, exDate: date, sourceIdentity: `synth|${symbol}|${date}`,
  cashDividendPerShare: i === 0 && j === 1 ? .5 : 1, stockDividendPerShare: 0, reserveToStockPerShare: 0,
})));
const routeEvidence = { cashflows: [], profits: [], dividends: routeDividends };
check('C1-T preserves U2 admitted name set after breaker and never backfills capacity', () => {
  const route = applyFrozenC1TCandidateRoute(boundary.decisionDate, routeRanked, routeRows, routeEvidence);
  assert.equal(route.allocation.selectedCount, 5);
  assert.equal(route.breakers.triggeredCount, 1);
  assert.deepEqual(route.candidates.map(row => row.symbol), routeRanked.slice(1, 5).map(row => row.symbol));
  assert(route.u2.allocations.every(row => row.weight === .03));
  assert(route.candidates.every(row => row.proposedWeight === .05));
});
check('C1-T selector separates adverse evidence from absent or future evidence', () => {
  assert.throws(() => applyFrozenC1TCandidateRoute(boundary.decisionDate, routeRanked, routeRows,
    { ...routeEvidence, dividends: routeDividends.slice(1) }), /BREAKER_EVIDENCE_MISSING/);
  assert.throws(() => applyFrozenC1TCandidateRoute(boundary.decisionDate, routeRanked, routeRows,
    { ...routeEvidence, dividends: [{ ...routeDividends[0]!, availableAt: boundary.effectiveDate }] }), /BREAKER_OUTSIDE_SCOPE/);
  assert.throws(() => replayFrozenC1TDecision({ decisionAt: boundary.decisionDate, expectedCount: 300,
    facts: decisionFacts(), membershipSha256: frozenMemberDigest, scoreWindowDates: [], signalSourceSha256: '',
    breakerInputs: routeEvidence, b1Dates: [], history: [], positions: [] }), /SELECTOR_FIELDS_INSUFFICIENT/);
});
const openingPlan = (hasTarget: boolean) => buildC1TReviewPlan({
  decisionAt: boundary.decisionDate, releaseIdentity: C1T_RELEASE_IDENTITY, selectorIdentity: C1T_SELECTOR_IDENTITY,
  marketCloseComplete: true, candidates: hasTarget ? [{ symbol: A, industryCode: 'SYN', score: 90, proposedWeight: .05 }] : [],
  b1History: technicalHistory, positions: [],
});
const openingQuote: OpeningEvidence = { date: boundary.effectiveDate, basis: 'raw_unadjusted',
  openFen: 1000, closeFen: 1100, state: 'normal', actionCoverage: 'valid_empty' };
check('first-day frozen plan fills and P4 journal agrees with an independent integer-fen control', () => {
  const out = executeFirstOpeningSlice(openingPlan(true), boundary.effectiveDate, new Map([[A, openingQuote]]));
  const qty = 500, minimumCommissionFen = 1000;
  const cashFen = 10_000_000 - qty * 1000 - minimumCommissionFen;
  const marketValueFen = qty * 1100;
  assert.equal(out.execution.orders[0]?.state, 'filled');
  assert.equal(out.execution.orders[0]?.quantity, qty);
  assert.equal(out.close.cashFen, cashFen);
  assert.equal(out.close.totalEquityFen, cashFen + marketValueFen);
  assert.equal(out.close.conservationErrorFen, 0);
  assert.equal(out.events.filter(e => e.type === 'capital_contributed').length, 1);
  assert.equal(out.events.filter(e => e.type.startsWith('dividend')).length, 0);
});
check('first day keeps verified zero targets as cash; refuses missing, unknown and wrong-clock inputs', () => {
  const empty = executeFirstOpeningSlice(openingPlan(false), boundary.effectiveDate, new Map());
  assert.equal(empty.close.totalEquityFen, 10_000_000);
  assert.equal(empty.execution.orders.length, 0);
  const plan = openingPlan(true);
  assert.throws(() => executeFirstOpeningSlice(plan, boundary.decisionDate, new Map()), /OPENING_SLICE_CLOCK/);
  assert.throws(() => executeFirstOpeningSlice(plan, boundary.effectiveDate, new Map()), /QUOTE_EXACT_SET/);
  assert.throws(() => executeFirstOpeningSlice(plan, boundary.effectiveDate,
    new Map([[A, { ...openingQuote, openFen: null }]])), /OPEN_UNAVAILABLE/);
  assert.throws(() => executeFirstOpeningSlice(plan, boundary.effectiveDate,
    new Map([[A, { ...openingQuote, state: 'unknown' }]])), /SECURITY_STATE_UNPROVED/);
  const locked = executeFirstOpeningSlice(plan, boundary.effectiveDate, new Map([[A, { ...openingQuote, state: 'limit_up_locked' }]]));
  assert.equal(locked.execution.pending.length, 1);
  assert.equal(locked.close.totalEquityFen, 10_000_000);
});
const verdictBase = {
  calendar: ['2026-01-05', '2026-02-02', '2026-02-03'],
  decisionCalendar: ['2025-12-31', '2026-01-30'],
  decisions: [{ date: '2025-12-31', targetCount: 1 }, { date: '2026-01-30', targetCount: 1 }],
  benchmarkAnchor: { date: '2025-12-31', b0Close: 100, b1Close: 100 },
  coverage: 'passed', independentLedger: 'passed', identityAndPolicy: 'passed',
  sessions: [
    { date: '2026-01-05', navFen: 10_100_000, marketValueFen: 1_010_000, b0Close: 101, b1Close: 110, filledGrossFen: [100_000] },
    { date: '2026-02-02', navFen: 10_200_000, marketValueFen: 2_040_000, b0Close: 102, b1Close: 121, filledGrossFen: [] },
    { date: '2026-02-03', navFen: 10_300_000, marketValueFen: 3_090_000, b0Close: 103, b1Close: 108.9, filledGrossFen: [200_000] },
  ],
} as const;
check('annual verdict uses lagged actual equity, multiplicative excess and fixed adverse cost', () => {
  const out = assessC1TAnnualQualification(verdictBase);
  assert.equal(out.verdict, '资格通过');
  assert('metrics' in out && out.metrics);
  assert.deepEqual(out.series.map(x => x.matchedAppliedExposure), [0, .1, .2]);
  assert(Math.abs(out.metrics.matchedReturn - (1.01 * .98 - 1)) < 1e-12);
  assert(Math.abs(out.metrics.netExcess - (1.03 / (1.01 * .98) - 1)) < 1e-12);
  assert.equal(out.metrics.stressCostFen, 750);
  assert.equal(out.series[2]?.stressedNavFen, 10_299_250);
});
check('annual verdict keeps missing session, legal no-trade and verified prefix stop distinct', () => {
  assert.equal(assessC1TAnnualQualification({ ...verdictBase, sessions: verdictBase.sessions.slice(0, 1) }).verdict, '证据不足');
  assert.equal(assessC1TAnnualQualification({ ...verdictBase, sessions: [verdictBase.sessions[0], verdictBase.sessions[2]] }).verdict, '证据不足');
  assert.equal(assessC1TAnnualQualification({ ...verdictBase, sessions: verdictBase.sessions.map(row => ({
    ...row, navFen: 10_000_000, marketValueFen: 0, filledGrossFen: [],
  })), decisions: verdictBase.decisions.map(row => ({ ...row, targetCount: 0 })) }).verdict, '不合格');
  const fall = { ...verdictBase.sessions[1], navFen: 9_750_000 };
  const stopped = assessC1TAnnualQualification({ ...verdictBase, sessions: [verdictBase.sessions[0], fall] });
  assert.equal(stopped.verdict, '不合格');
  assert('firstBreakerDate' in stopped);
  assert.equal(stopped.firstBreakerDate, fall.date);
  assert(!('metrics' in stopped));
  assert.equal(assessC1TAnnualQualification({ ...verdictBase, independentLedger: 'not_proved',
    sessions: [verdictBase.sessions[0], fall] }).verdict, '证据不足');
  const recovered = assessC1TAnnualQualification({ ...verdictBase, sessions: [verdictBase.sessions[0], fall, verdictBase.sessions[2]] });
  assert('firstBreakerDate' in recovered && recovered.firstBreakerDate === fall.date);
});
check('descriptive bootstrap agrees with independent BigInt stream on fixed vectors', () => {
  function independent(values: readonly number[]) {
    const n = values.length, size = BigInt(n);
    let state = 20261121n;
    const ceiling = (2n ** 32n / size) * size;
    const simulations: number[] = [];
    for (let draw = 0; draw < 10000; draw++) {
      const selected: number[] = [];
      while (selected.length < n) {
        do { state = (1664525n * state + 1013904223n) % 4294967296n; } while (state >= ceiling);
        selected.push(...Array.from({ length: 20 }, (_, i) => values[(Number(state % size) + i) % n]!));
      }
      simulations.push(selected.slice(0, n).reduce((sum, value) => sum + value, 0) / n);
    }
    simulations.sort((a, b) => a - b);
    return { lower: simulations[499]!, upper: simulations[9499]! };
  }
  for (const values of [[.125], [-.125, -.25], Array.from({ length: 43 }, (_, i) => Math.sin(i) / 100)]) {
    assert.deepEqual(descriptiveExcessInterval(values), independent(values));
  }
});
const e16Dates = Array.from({ length: 251 }, (_, i) =>
  new Date(Date.parse(boundary.decisionDate) - (250 - i) * 86400000).toISOString().slice(0, 10));
const e16Row = { symbol: A, decisionAt: boundary.decisionDate, returns: Array(250).fill(.001) as number[] };
function e16Input(windows = [e16Row], unresolved = [{ symbol: B, decisionAt: boundary.decisionDate, reason: 'SYN_MISSING' }]) {
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 'dividend_low_vol_stock_v3.e16-signal-series.v2',
    runId: 'synthetic-e16', windowCount: windows.length, incomplete: unresolved.length, windows, unresolved }));
  return { bytes, pin: { sourceSha256: hashBytes(bytes), sourceBytes: bytes.length, runId: 'synthetic-e16',
    decisionAt: boundary.decisionDate, expectedSymbols: [A, B, C], membershipSha256: membershipDigest([A, B, C]),
    scoreDates: e16Dates, scoreDatesSha256: hashBytes(JSON.stringify(e16Dates)) } };
}
check('sealed E16 projection keeps the complete expected decision set and distinguishes missing identities', () => {
  const { bytes, pin } = e16Input([e16Row, { ...e16Row, symbol: B, decisionAt: boundary.effectiveDate }]);
  const out = projectE16DecisionWindows(bytes, pin);
  assert.deepEqual(out.windows, [e16Row]);
  assert.deepEqual(out.missing, [{ symbol: B, reason: 'SYN_MISSING' }, { symbol: C, reason: 'E16_SOURCE_ROW_MISSING' }]);
});
check('sealed E16 refuses substituted bytes, score dates, duplicate or conflicting decision facts', () => {
  const { bytes, pin } = e16Input();
  assert.throws(() => projectE16DecisionWindows(bytes, { ...pin, sourceSha256: 'e'.repeat(64) }), /E16_SOURCE_IDENTITY/);
  assert.throws(() => projectE16DecisionWindows(bytes, { ...pin, scoreDates: [...e16Dates.slice(1), boundary.effectiveDate] }), /E16_DENOMINATOR/);
  for (const [candidate, guard] of [[e16Input([e16Row, e16Row]), /E16_ROW_INVALID/],
    [e16Input([e16Row, { ...e16Row, symbol: B }]), /E16_ROW_CONFLICT/]] as const) {
    assert.throws(() => projectE16DecisionWindows(candidate.bytes, candidate.pin), guard);
  }
});
const openingBronze = bronzeFixture([{ ...bronzeRow, open: '10.00', preclose: '10.00', high: '11.00', close: '11.00' }]);
const [openingRaw] = projectBronzePrices(openingBronze.pin, openingBronze.meta, openingBronze.bytes);
const dayAction = { symbol: A, effectiveDate: boundary.effectiveDate, coverage: 'valid_empty', sourceSha256: 'c'.repeat(64) } as const;
const dayBand = { symbol: A, date: boundary.effectiveDate, ordinaryRuleApplies: true, sourceSha256: 'd'.repeat(64) };
check('sealed raw evidence flows through the frozen open-state derivation into the ledger', () => {
  const quote = openingQuoteForLedger(openingRaw!, dayAction, dayBand, openingRaw!);
  assert.equal(quote.state, 'normal'); // high and close touching the band do not imply a locked open
  const cashAndFills = executeFirstOpeningSlice(openingPlan(true), boundary.effectiveDate, new Map([[A, quote]]));
  assert.equal(cashAndFills.close.totalEquityFen, 10_049_000);
  const locked = openingQuoteForLedger({ ...openingRaw!, open: '11.00' }, dayAction, dayBand);
  assert.equal(locked.state, 'limit_up_locked');
  assert.equal(openingEvidenceFromRaw({ ...openingRaw!, tradeStatus: '0', open: null }, dayAction, null).state, 'suspended');
});
check('opening evidence refuses missing band, action-date drift, and one-tick source disagreement', () => {
  assert.equal(openingEvidenceFromRaw(openingRaw!, dayAction, null).state, 'unknown');
  assert.equal(openingEvidenceFromRaw({ ...openingRaw!, preclose: null }, dayAction, dayBand).state, 'unknown');
  assert.equal(openingEvidenceFromRaw({ ...openingRaw!, open: '11.01' }, dayAction, dayBand).state, 'unknown');
  assert.throws(() => openingQuoteForLedger(openingRaw!, dayAction, null), /ASSESSMENT_UNPROVED/);
  assert.throws(() => openingEvidenceFromRaw(openingRaw!, { ...dayAction, effectiveDate: boundary.decisionDate }, dayBand), /ACTION_EVIDENCE/);
  assert.throws(() => openingEvidenceFromRaw(openingRaw!, dayAction, dayBand, { ...openingRaw!, open: '10.01' }), /SAME_FACT_CONFLICT/);
});
const csiRow = { tradeDate: '20251231', indexCode: 'H20269', indexNameCnAll: '合成全收益', close: '123.456789' };
function csiFixture(data = [csiRow]) {
  const bytes = Buffer.from(JSON.stringify({ code: '200', data }));
  const requestedDates = [boundary.decisionDate];
  return { bytes, pin: { role: 'B1' as const, indexCode: 'H20269', sourceSha256: hashBytes(bytes),
    sourceBytes: bytes.length, from: '2025-12-01', through: '2026-01-31', requestedDates,
    requestedDatesSha256: hashBytes(JSON.stringify(requestedDates)) } };
}
check('direct sealed CSI response projects only declared dates without rounding', () => {
  const { bytes, pin } = csiFixture([csiRow, { ...csiRow, tradeDate: '20260105', close: '9999' }]);
  assert.deepEqual(projectCsiBenchmark(bytes, pin), [{ role: 'B1', indexCode: 'H20269', sourceSha256: pin.sourceSha256,
    date: boundary.decisionDate, basis: 'official_total_return', close: 123.456789 }]);
  assert.throws(() => projectCsiBenchmark(bytes, { ...pin, requestedDates: [boundary.effectiveDate] }), /DATE_DENOMINATOR/);
});
check('direct CSI projection fails closed on gaps, duplicated rows, mixed index and price semantics', () => {
  for (const [data, guard] of [[[], /DATES_MISSING/], [[csiRow, csiRow], /ROW_IDENTITY/],
    [[{ ...csiRow, indexCode: 'H30269' }], /ROW_IDENTITY/],
    [[{ ...csiRow, indexNameCnAll: '合成价格指数' }], /ROW_IDENTITY/],
    [[{ ...csiRow, tradeDate: '20260201' }], /DATE_ESCAPE/]] as const) {
    const { bytes, pin } = csiFixture([...data]);
    assert.throws(() => projectCsiBenchmark(bytes, pin), guard);
  }
});
const firstBenchCalendar = firstBenchmarkCalendar();
function wholeBenchmarkFixture(dropFirstPrior = false) {
  const B0 = Buffer.from(JSON.stringify({ code: '200', data: firstBenchCalendar.anchors.map(day => ({
    tradeDate: day, indexCode: 'H00300', indexNameCnAll: '合成全收益', close: 100,
  })) }));
  const full = [...firstBenchCalendar.b1Prior, ...firstBenchCalendar.anchors];
  const B1 = Buffer.from(JSON.stringify({ code: '200', data: full.slice(dropFirstPrior ? 1 : 0).map((day, i) => ({
    tradeDate: day.replaceAll('-', ''), indexCode: 'H20269', indexNameCnAll: '合成全收益', close: 100 + i,
  })) }));
  const from = full[0]!, through = full.at(-1)!;
  return { input: { B0, B1 }, sources: {
    B0: { role: 'B0' as const, indexCode: 'H00300', sourceBytes: B0.length, sourceSha256: hashBytes(B0), from, through },
    B1: { role: 'B1' as const, indexCode: 'H20269', sourceBytes: B1.length, sourceSha256: hashBytes(B1), from, through },
  } };
}
check('direct benchmark admission proves exact 2+305 inputs and causal anchor without emitting levels', () => {
  const x = wholeBenchmarkFixture();
  const out = proveFirstBenchmarks(x.input, x.sources);
  assert.equal(out.b0MatchedSessions, 2);
  assert.equal(out.b1MatchedSessions, 305);
  assert.equal(out.warmupSessions, 303);
  assert.equal(out.anchor.anchorDate, firstBenchCalendar.b1Prior[209]);
  assert(!JSON.stringify(out).includes('"close"'));
  const gap = wholeBenchmarkFixture(true);
  assert.throws(() => proveFirstBenchmarks(gap.input, gap.sources), /C1T_CSI_DATES_MISSING/);
  assert.throws(() => proveFirstBenchmarks({ B0: x.input.B1, B1: x.input.B0 }, x.sources), /C1T_CSI_SOURCE_IDENTITY/);
});
const financialReport = { symbol: A, reportPeriod: '2024Q4', pubDate: '2025-04-01', availableAt: '2025-04-01',
  netProfit: 100, epsTTM: null, roeAvg: null, npMargin: null, totalShare: null, verifiedUnits: ['netProfit'] };
const futureRevision = { ...financialReport, availableAt: '2026-01-02', netProfit: 9999 };
const financeAction = { symbol: A, announceDate: '2025-05-01', availableAt: '2025-05-01',
  dividendPerShare: 1.23, reportPeriod: '2024Q4', reportPeriodAvailableAt: '2026-01-02' };
const financeSeal = (rows: unknown) => {
  const bytes = Buffer.from(JSON.stringify(rows));
  return { bytes, byteLength: bytes.length, sha256: hashBytes(bytes) };
};
const financeFixture = {
  decisionAt: boundary.decisionDate, members: [A, B], memberSha256: membershipDigest([A, B]),
  sources: {
    profit: financeSeal([financialReport, futureRevision, { ...financialReport, symbol: C }]),
    cash: financeSeal([{ ...financialReport, cfoToNetIncome: .9, unit: 'ratio_fraction' }]),
    actions: financeSeal({ schemaVersion: 'dividend_low_vol_stock_v3.corporate-actions.v2', count: 1, actions: [financeAction],
      conflicts: [{ identity: `${B}|2025-04-11|suppressed variant` }, { identity: `${A}|2026-01-05|future` }] }),
    partitions: financeSeal([{ symbol: B, year: 2024, state: 'valid_empty', inputFactRefs: ['synthetic'] }]),
  },
};
check('point-in-time financial projection removes future revisions without hiding their cash-action linkage gap', () => {
  const out = projectDecisionFinancials(financeFixture);
  assert.deepEqual(out.profit.get(A), [financialReport]);
  assert(!out.profit.has(C));
  assert.equal(out.cash.get(A)?.[0]?.cfoToNetIncome, .9);
  assert.equal(out.actions.get(A)?.[0]?.reportPeriod, null);
  assert.equal(out.actions.get(A)?.[0]?.dividendPerShare, 1.23);
  assert.equal(out.withheldReportPeriodLinks, 1);
  assert.deepEqual(out.visibleActionConflicts, [{ symbol: B, announceDate: '2025-04-11' }]);
  assert.equal(out.dividendPartitions.get(`${B}|2024`)?.state, 'missing');
});
check('financial projection refuses same-time conflicting revisions and original-byte drift', () => {
  assert.throws(() => projectDecisionFinancials({ ...financeFixture, sources: { ...financeFixture.sources,
    profit: financeSeal([financialReport, { ...financialReport, netProfit: 0 }]) } }), /FINANCE_REVISION_CONFLICT/);
  assert.throws(() => projectDecisionFinancials({ ...financeFixture, sources: { ...financeFixture.sources,
    cash: { ...financeFixture.sources.cash, sha256: 'f'.repeat(64) } } }), /FINANCE_SOURCE_IDENTITY/);
  assert.throws(() => projectDecisionFinancials({ ...financeFixture, sources: { ...financeFixture.sources,
    profit: financeSeal([{ ...financialReport, verifiedUnits: null }]) } }), /FINANCE_PROFIT_SCHEMA/);
});
const syntheticPrice = { date: boundary.decisionDate, close: 10, amount: 1_000_000, tradestatus: '1', isST: '0' };
const projectedMarketFixture = {
  decisionAt: boundary.decisionDate, expectedMembers: 300, membershipSha256: frozenMemberDigest,
  scoringCalendarSha256: hashBytes(JSON.stringify(e16Dates)),
  membership: financeSeal({ intervals: decisionFacts().intervals }),
  scoreCalendar: financeSeal({ rows: [...e16Dates, boundary.effectiveDate].map(date => ({ date, close: 999 })) }),
  prices: financeSeal([{ symbol: A, rows: [syntheticPrice, { ...syntheticPrice, date: '2023-01-03' },
    { ...syntheticPrice, date: '2020-01-03', close: null, amount: null },
    { ...syntheticPrice, date: boundary.effectiveDate, close: 999 }] },
    { symbol: '999999', rows: [syntheticPrice] }]),
  master: financeSeal([{ symbol: A, code: 'sh.' + A, ipoDate: '2010-01-01', outDate: '2026-10-28', type: '1', status: '2' }]),
  industry: financeSeal([{ symbol: A, industryCode: 'A', industry: 'old', updateDate: '2024-01-01' },
    { symbol: A, industryCode: 'NEW', industry: 'future', updateDate: boundary.effectiveDate }]),
  industryV2: financeSeal({ intervals: [{ symbol: A, effectiveFrom: '2024-01-01', effectiveTo: boundary.effectiveDate,
    availableAt: '2024-01-01', industryCode: 'A' }, { symbol: A, effectiveFrom: '2024-01-01', effectiveTo: null,
    availableAt: boundary.effectiveDate, industryCode: 'NEW' }] }),
};
check('gate3 decisions project membership, original dates and causal market rows without leaking later labels', () => {
  const out = projectDecisionMarketFacts(projectedMarketFixture);
  assert.equal(out.members.length, 300);
  assert.equal(out.scoreWindowDates.length, 251);
  assert.deepEqual([...out.prices.get(A)!.keys()], ['2023-01-03', boundary.decisionDate]);
  assert(!out.prices.has('999999'));
  assert.equal(out.master.get(A)?.outDate, null);
  assert(!Object.hasOwn(out.master.get(A)!, 'status'));
  assert.deepEqual(out.industry.get(A)?.map(row => row.industryCode), ['A']);
  assert.equal(out.industryIntervals.get(A)?.[0]?.effectiveTo, null);
});
check('decision projection rejects same-size roster drift, score calendar drift and duplicate close', () => {
  const f = projectedMarketFixture;
  assert.throws(() => projectDecisionMarketFacts({ ...f, membershipSha256: 'a'.repeat(64) }), /MARKET_MEMBERSHIP_IDENTITY/);
  assert.throws(() => projectDecisionMarketFacts({ ...f, scoringCalendarSha256: 'b'.repeat(64) }), /MARKET_CALENDAR_IDENTITY/);
  assert.throws(() => projectDecisionMarketFacts({ ...f, prices: financeSeal([{ symbol: A,
    rows: [syntheticPrice, { ...syntheticPrice, close: 11 }] }]) }), /MARKET_PRICE_CONFLICT/);
});
const syntheticDecisionSources = {
  'membership-intervals-l2.json': projectedMarketFixture.membership,
  'price-facts-l2.json': projectedMarketFixture.prices,
  'profit-fundamentals-l2.json': financeFixture.sources.profit,
  'cashflow-fundamentals-l2.json': financeFixture.sources.cash,
  'industry-intervals-l2.json': projectedMarketFixture.industry,
  'security-master-l2.json': projectedMarketFixture.master,
  'dividend-partitions-l2.json': financeFixture.sources.partitions,
  'l2v2/industry-intervals-v2.json': projectedMarketFixture.industryV2,
  'l2v2/corporate-actions-v2.json': financeFixture.sources.actions,
  'l2v2/e11-lineage.json': financeSeal({ schemaVersion: 'dividend_low_vol_stock_v3.e11-lineage.v2',
    runId: 'synthetic-e16', rows: [], total: 0 }),
  'l2v2/e16-signal-series.json': financeSeal({ schemaVersion: 'dividend_low_vol_stock_v3.e16-signal-series.v2',
    runId: 'synthetic-e16', windows: [e16Row], windowCount: 1, unresolved: [], incomplete: 0 }),
  'benchmark-calendar-source-l2.json': projectedMarketFixture.scoreCalendar,
  'benchmark/raw/H20269.json': financeSeal({ code: '200', data: firstBenchCalendar.b1Prior.map((date, i) => ({
    tradeDate: date, indexCode: 'H20269', indexNameCnAll: '合成全收益', close: 100 + i,
  })) }),
};
check('whole decision projection fails closed on actual missing facts, never publishing zero targets', () => {
  assert.equal(DECISION_SOURCE_NAMES.length, 13);
  const opts = { sources: syntheticDecisionSources, runId: 'synthetic-e16',
    memberSha256: frozenMemberDigest, scoreDatesSha256: projectedMarketFixture.scoringCalendarSha256,
    expectedU3Anchor: firstBenchCalendar.b1Prior[209]! };
  const out = composeFirstDecision(opts);
  assert.equal(out.status, 'BLOCKED_DECISION_INPUT');
  assert('issues' in out && out.issues.some(x => x.symbol === B && x.reason === 'SEALED_ACTION_CONFLICT'));
  assert.equal(out.executionInputsAllowed, false);
  assert(!('plan' in out));
  assert.throws(() => composeFirstDecision({ ...opts, expectedU3Anchor: '2025-09-09' }), /WARMUP_ANCHOR_DRIFT/);
  const widenedSources = { ...opts.sources, extra: opts.sources['price-facts-l2.json'] };
  assert.throws(() => composeFirstDecision({ ...opts, sources: widenedSources }), /FIRST_DECISION_SOURCE_SET/);
});
const decisionPins = DECISION_SOURCE_NAMES.map(path => ({
  path, sha256: syntheticDecisionSources[path].sha256, bytes: syntheticDecisionSources[path].byteLength,
}));
const testPacket = Buffer.concat(DECISION_SOURCE_NAMES.map(p => syntheticDecisionSources[p].bytes));
async function* packetChunks(bytes: Uint8Array) {
  for (let i = 0; i < bytes.length; i += 373) yield bytes.subarray(i, i + 373);
}
{
  const admitted = await receiveDecisionCapsule(packetChunks(testPacket), decisionPins);
  assert.deepEqual(admitted, syntheticDecisionSources);
  await assert.rejects(receiveDecisionCapsule(packetChunks(testPacket.subarray(0, -1)), decisionPins), /CAPSULE_TRUNCATED/);
  await assert.rejects(receiveDecisionCapsule(packetChunks(Buffer.concat([testPacket, Buffer.from('x')])), decisionPins), /CAPSULE_TRAILING/);
  const bad = Buffer.from(testPacket);
  bad[0] ^= 1;
  await assert.rejects(receiveDecisionCapsule(packetChunks(bad), decisionPins), /CAPSULE_SOURCE_IDENTITY:0/);
  const reversed = [...decisionPins].reverse();
  let began = false;
  async function* untouched() { began = true; yield testPacket; }
  await assert.rejects(receiveDecisionCapsule(untouched(), reversed), /CAPSULE_PIN_SET/);
  assert.equal(began, false);
  passed++;
  console.log('PASS decision receiver preserves byte framing and fails before read on source pin drift');
}
check('independent first-opening verifier reconciles fills, blocked buys and legal cash-only periods', () => {
  const plan = openingPlan(true);
  const quotes = new Map([[A, openingQuote]]);
  const evidence = executeFirstOpeningSlice(plan, boundary.effectiveDate, quotes);
  assert.deepEqual(verifyIndependentFirstOpening(plan, quotes, evidence), {
    status: 'FIRST_OPENING_INDEPENDENTLY_RECOMPUTED', cashFen: 9_499_000, marketValueFen: 550_000,
    totalFeesFen: 1000, closingNavFen: 10_049_000, modeledFills: 1,
  });
  const locked = new Map([[A, { ...openingQuote, state: 'limit_up_locked' as const }]]);
  assert.equal(verifyIndependentFirstOpening(plan, locked, executeFirstOpeningSlice(plan, boundary.effectiveDate, locked)).modeledFills, 0);
  const flat = openingPlan(false);
  assert.equal(verifyIndependentFirstOpening(flat, new Map(), executeFirstOpeningSlice(flat, boundary.effectiveDate, new Map())).closingNavFen,
    10_000_000);
});
check('independent verifier rejects mutated fill cost, closing valuation and a misclassified lock', () => {
  const plan = openingPlan(true), quotes = new Map([[A, openingQuote]]);
  const evidence = executeFirstOpeningSlice(plan, boundary.effectiveDate, quotes);
  const badFee = structuredClone(evidence);
  badFee.events.find(row => row.type === 'fill_executed')!.payload.commissionFen = 999;
  assert.throws(() => verifyIndependentFirstOpening(plan, quotes, badFee), /INDEPENDENT_OPENING_JOURNAL_IDENTITY/);
  assert.throws(() => verifyIndependentFirstOpening(plan, quotes, { ...evidence,
    close: { ...evidence.close, totalEquityFen: evidence.close.totalEquityFen + 1 } }), /INDEPENDENT_OPENING_RECONCILIATION/);
  assert.throws(() => verifyIndependentFirstOpening(plan, new Map([[A, { ...openingQuote, state: 'limit_up_locked' }]]), evidence),
    /INDEPENDENT_OPENING_EXTRA_JOURNAL_EVENT/);
  const locked = new Map([[A, { ...openingQuote, state: 'limit_up_locked' as const }]]);
  const pending = executeFirstOpeningSlice(plan, boundary.effectiveDate, locked);
  assert.throws(() => verifyIndependentFirstOpening(plan, locked, { ...pending, execution: { ...pending.execution,
    pending: pending.execution.pending.map(row => ({ ...row, quantity: row.quantity + 100 })) } }), /INDEPENDENT_OPENING_PENDING/);
});
console.log(JSON.stringify({ passed, fixtureOnly: true, realMarketReads: 0, qualificationSlotsConsumed: 0 }));
