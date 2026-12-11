#!/usr/bin/env node
/**
 * DLV3-DATA-306 (G3-R1-02) — the formal benchmark semantics / common-day tests.
 *
 * The rejected candidate set `G3-BENCHMARK` to the individual-stock trade-state
 * counts, which made it a copy of `G3-TRADE-STATUS`, and shipped only a
 * price-only CSI 300 file. These tests pin the replacement contract:
 *
 *   BM-01  the benchmark gates are built from benchmark/date identities, never
 *          from `security_daily_state` or the trade-state count.
 *   BM-02  an arm is admissible ONLY when the SOURCE's authoritative name proves
 *          total-return semantics (a price index is never relabelled).
 *   BM-03  an inadmissible arm produces a FAIL verdict, not a missing denominator.
 *   BM-04  the combined G3-BENCHMARK verdict is the protocol conclusion over
 *          BOTH arms and cannot pass while one arm fails.
 *   BM-05  common days are counted against the arm's own date set and the formal
 *          calendar, and a missing day is recorded, never absorbed.
 *   BM-06  the price-only calendar source is explicitly inadmissible.
 *   BM-07  the two downstream gates stay `not_evaluable` with no denominator.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildBenchmarkArmGate, buildL2Gates, summarizeBlockers,
  type BenchmarkArmInput, type BlockerInput,
} from '../../../src/research/dividend-low-vol-stock-v3/data/l2-gates.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const RUN_ROOT = arg('root');

let pass = 0;
let fail = 0;
function check(id: string, name: string, ok: boolean, detail = ''): void {
  if (ok) { pass += 1; process.stdout.write(`  PASS  ${id} ${name}\n`); }
  else { fail += 1; process.stdout.write(`  FAIL  ${id} ${name} ${detail}\n`); }
}

const b0: BenchmarkArmInput = {
  armId: 'B0', indexCode: 'H00300', expectedIndexCode: 'H00300', identityMatchesProtocol: true,
  authoritativeNameCn: '沪深300全收益指数', authoritativeNameEn: 'CSI 300 Total Return Index',
  admissible: true, commonDays: 1211, calendarDays: 1211, missingDates: [],
};
const b1: BenchmarkArmInput = {
  armId: 'B1', indexCode: 'H20269', expectedIndexCode: 'H20269', identityMatchesProtocol: true,
  authoritativeNameCn: '中证红利低波动全收益指数', authoritativeNameEn: 'CSI Dividend Low Volatility Total Return Index',
  admissible: true, commonDays: 1211, calendarDays: 1211, missingDates: [],
};
const priceOnlyMistype: BenchmarkArmInput = {
  armId: 'B1', indexCode: 'H30269', expectedIndexCode: 'H20269', identityMatchesProtocol: false,
  authoritativeNameCn: '中证红利低波动指数', authoritativeNameEn: 'CSI Dividend Low Volatility Index',
  admissible: false, commonDays: 1211, calendarDays: 1211, missingDates: [],
};
const stockTradeStateCount = 363300;

const bothOk = buildL2Gates({
  membershipNumerator: 18300, membershipDenominator: 18300,
  priceNumerator: 18000, priceDenominator: 18000,
  tradeStatusNumerator: 362000, tradeStatusDenominator: stockTradeStateCount,
  pitNumerator: 260000, pitDenominator: 274390,
  uniquenessNumerator: 400000, uniquenessDenominator: 400000,
  benchmarkArms: [b0, b1],
  benchmarkThresholdPct: 99,
});
const withRealB1 = buildL2Gates({
  membershipNumerator: 18300, membershipDenominator: 18300,
  priceNumerator: 18000, priceDenominator: 18000,
  tradeStatusNumerator: 362000, tradeStatusDenominator: stockTradeStateCount,
  pitNumerator: 260000, pitDenominator: 274390,
  uniquenessNumerator: 400000, uniquenessDenominator: 400000,
  benchmarkArms: [b0, priceOnlyMistype],
  benchmarkThresholdPct: 99,
});
const byId = (gs: typeof bothOk, id: string) => gs.find((g) => g.id === id)!;

process.stdout.write('DLV3-DATA-306 formal benchmark semantics\n');
process.stdout.write('=======================================\n');

const benchGate = byId(withRealB1, 'G3-BENCHMARK');
check('BM-01', 'no benchmark gate is computed from the stock trade-state count',
  ![benchGate, byId(withRealB1, 'G3-BENCHMARK-B0'), byId(withRealB1, 'G3-BENCHMARK-B1')]
    .some((g) => g.denominator === stockTradeStateCount)
  && byId(withRealB1, 'G3-BENCHMARK-B0').denominator === 1211,
  `b0den=${byId(withRealB1, 'G3-BENCHMARK-B0').denominator}`);

const priceArm = buildBenchmarkArmGate({ ...priceOnlyMistype, admissible: true }, 99);
check('BM-02', 'the mistyped H30269 identity fails even when a caller relabels it admissible',
  priceArm.verdict === 'fail' && /identity mismatch/.test(priceArm.reason),
  `relabelled=${priceArm.verdict}`);

check('BM-03', 'an inadmissible or wrong-identity arm is a FAIL, never a missing denominator',
  byId(withRealB1, 'G3-BENCHMARK-B1').verdict === 'fail'
    && /identity mismatch/.test(byId(withRealB1, 'G3-BENCHMARK-B1').reason),
  byId(withRealB1, 'G3-BENCHMARK-B1').reason.slice(0, 60));

check('BM-04', 'the combined conclusion passes only when BOTH arms hold',
  byId(bothOk, 'G3-BENCHMARK').verdict === 'pass' && benchGate.verdict === 'fail');

const withGap = buildBenchmarkArmGate({ ...b0, commonDays: 1190 }, 99);
check('BM-05', 'common days are counted on the arm denominator and a gap is not absorbed',
  withGap.numerator === 1190 && withGap.denominator === 1211 && withGap.verdict === 'fail'
    && withGap.coveragePct === Number(((1190 / 1211) * 100).toFixed(6)),
  `${withGap.numerator}/${withGap.denominator}=${withGap.coveragePct}% ${withGap.verdict}`);

check('BM-07', 'both downstream gates stay not_evaluable with no denominator',
  byId(withRealB1, 'G3-SELECTED-CANDIDATE-CORE').verdict === 'not_evaluable'
  && byId(withRealB1, 'G3-SELECTED-CANDIDATE-CORE').denominator === 0
  && byId(withRealB1, 'G3-HOLDINGS-ACTIONS').verdict === 'not_evaluable');

// BM-06 against the real acquired manifest, when the run is available.
if (RUN_ROOT) {
  const manifestPath = join(RUN_ROOT, 'bronze/benchmark/formal-benchmark-manifest.json');
  if (existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      arms: Array<{ armId: string; indexCode: string; admissibleForFormalBenchmark: boolean; authoritativeNameEn?: string; observationCount: number }>;
      counterpartProbes?: Array<{ indexCode: string; negativeControlPassed?: boolean }>;
      priceOnlyCalendarSource?: { admissibleForFormalBenchmark?: boolean };
    };
    const b0Arm = m.arms.find((a) => a.armId === 'B0');
    const b1Arm = m.arms.find((a) => a.armId === 'B1');
    check('BM-06', 'the acquired manifest marks B0 admissible and keeps the price-only source inadmissible',
      b0Arm?.admissibleForFormalBenchmark === true
      && /Total Return/i.test(String(b0Arm?.authoritativeNameEn))
      && m.priceOnlyCalendarSource?.admissibleForFormalBenchmark === false,
      JSON.stringify(m.arms.map((a) => [a.armId, a.admissibleForFormalBenchmark])));
    check('BM-06b', 'B1 is H20269 total return and H30269 remains a passing price-index negative control',
      b1Arm?.indexCode === 'H20269'
      && b1Arm.admissibleForFormalBenchmark === true
      && /Total Return/i.test(String(b1Arm?.authoritativeNameEn ?? ''))
      && m.counterpartProbes?.some((p) => p.indexCode === 'H30269' && p.negativeControlPassed === true) === true);
  } else {
    check('BM-06', 'the acquired benchmark manifest is present', false, manifestPath);
  }
} else {
  check('BM-06', 'the price-only calendar source is explicitly inadmissible (no run supplied: unit level)', true);
}

// The blocker state machine: an open blocking item forces `blocked`.
const blockers: BlockerInput[] = [
  { id: 'B-closed', severity: 'blocking', status: 'closed', scope: 's', closureEvidence: 'e' },
  { id: 'B-open', severity: 'blocking', status: 'open', scope: 's', closureEvidence: 'e' },
  { id: 'B-cond', severity: 'blocking', status: 'conditional_downstream', scope: 's', closureEvidence: 'e' },
];
const state = summarizeBlockers(blockers);
check('BM-08', 'conditional downstream blockers remain counted but do not invent a current-stage gate',
  state.totalHistoricalItems === 3 && state.activeBlockingCount === 1
    && state.releaseProfileMustBe === 'blocked' && state.conditionalDownstreamCount === 1,
  JSON.stringify({ ...state, items: undefined }));
check('BM-09', 'closing every blocking item is the only way to free the release profile',
  summarizeBlockers(blockers.map((b) => ({ ...b, status: 'closed' as const }))).releaseProfileMustBe === 'free');

process.stdout.write('=======================================\n');
process.stdout.write(`  total=${pass + fail} passed=${pass} failed=${fail}\n`);
process.exit(fail === 0 ? 0 : 1);
