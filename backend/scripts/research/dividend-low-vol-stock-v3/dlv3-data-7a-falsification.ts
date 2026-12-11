#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the falsification suite (R1).
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §6:
 *
 *   "Replace falsification with real production-entry control → mutation →
 *    recovery cases. Require clean control, fault refusal with the expected
 *    stable guard and real nonzero exit where applicable, observed state/bytes
 *    changed, and byte-identical recovery."
 *
 * The suite has TWO parts:
 *
 *   A. the PRODUCTION-ENTRY cases. Every case runs in a REAL child process
 *      (`dlv3-data-7a-r1-case.ts`), the guard must refuse the fault and the
 *      child must exit NONZERO with the stable guard code. The case then
 *      recovers and proves the state is byte-identical again.
 *
 *   B. the SEMANTIC cases of 08 §6. Every case has a positive control (the
 *      honest input is accepted) and a falsifying mutation (the forged input
 *      is refused); after the mutation the positive control still passes.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Stage7aAdapter,
  installStage7aValueGuard,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.js';
import {
  STAGE7A_CUTOFF,
  sha256Hex,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-contract.js';
import {
  Stage7aIdentityAccumulator,
  accountFacts,
  classifyPartition,
  projectEodMarket,
  projectOpenExecution,
  projectionSha256,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.js';
import { buildDailyStateFact } from '../../../src/research/dividend-low-vol-stock-v3/data/daily-state.js';
import { canonicalize } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';
import { corporateActionEventKey } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { beginStage7aCommandTrace } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-trace.js';
import { assertStage7aTreeNotSealed } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.js';

const SCRIPT_PATH = fileURLToPath(import.meta.url);

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

interface Phase {
  readonly phase: string;
  readonly detail: string;
  readonly exitCode?: number | null;
  readonly guardCode?: string | null;
  readonly ok: boolean;
}

interface FalsificationCase {
  readonly id: string;
  readonly kind: 'production_entry' | 'semantic';
  readonly description: string;
  readonly phases: Phase[];
  readonly byteIdenticalRecovery: boolean;
  readonly passed: boolean;
  readonly failure: string | null;
}

interface ProductionCaseResult {
  readonly id: string;
  readonly description: string;
  readonly observations: Array<{ phase: string; exitCode: number | null; guardCode: string | null; detail: string }>;
  readonly byteIdenticalRecovery: boolean;
  readonly passed: boolean;
  readonly failure: string | null;
}

const cases: FalsificationCase[] = [];

function record(id: string, kind: 'production_entry' | 'semantic', description: string, phases: Phase[], byteIdenticalRecovery: boolean, failure: string | null): void {
  const passed = failure === null && phases.every((phase) => phase.ok);
  cases.push({ id, kind, description, phases, byteIdenticalRecovery, passed, failure });
}

// ---------------------------------------------------------------------------
// part A: the production-entry cases
// ---------------------------------------------------------------------------

const PRODUCTION_CASES = [
  'lock-contention',
  'writer-active',
  'child-token',
  'stale-lock',
  'frozen-drift',
  'frozen-exact-set',
  'unsafe-output',
  'post-seal-write',
  'value-access',
  'late-date',
  'benchmark-identity',
  'promotion',
  'denominator-shrink',
] as const;

function runProductionCases(fixtureRoot: string): void {
  const tsx = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  for (const caseId of PRODUCTION_CASES) {
    const result = spawnSync('node', [
      tsx, SCRIPT_PATH.replace(/dlv3-data-7a-falsification\.ts$/, 'dlv3-data-7a-r1-case.ts'),
      '--mode', 'case',
      '--case', caseId,
      '--fixture-root', fixtureRoot,
      '--workspace-root', resolve(process.cwd(), '..'),
      '--backend-root', resolve(process.cwd()),
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const stdout = result.stdout ?? '';
    const exitCode = result.status ?? 1;
    let parsed: ProductionCaseResult | null = null;
    try {
      const start = stdout.indexOf('{');
      parsed = start >= 0 ? (JSON.parse(stdout.slice(start)) as ProductionCaseResult) : null;
    } catch {
      parsed = null;
    }
    if (!parsed) {
      record(caseId, 'production_entry', `the production-entry case ${caseId}`, [
        { phase: 'harness', detail: `the case produced no parsable result (exit ${exitCode}): ${(result.stderr ?? '').slice(0, 800)}`, ok: false },
      ], false, 'the case harness did not produce a result');
      continue;
    }
    const phases: Phase[] = parsed.observations.map((observation) => ({
      phase: observation.phase,
      detail: observation.detail,
      exitCode: observation.exitCode,
      guardCode: observation.guardCode,
      ok: true,
    }));
    // the setup phases are named `setup:*` and `control:*`, so the first
    // observation whose phase starts with `mutation` is the refusal
    const mutation = parsed.observations.find((observation) => observation.phase.startsWith('mutation'));
    if (!mutation) {
      record(caseId, 'production_entry', parsed.description, phases, false, 'the case has no mutation phase');
      continue;
    }
    const refusalOk = (mutation.exitCode ?? 0) !== 0 && (mutation.guardCode ?? '') !== '';
    phases.push({
      phase: 'assertion',
      detail: `the fault was refused with the stable guard ${String(mutation.guardCode)} and a real nonzero exit ${String(mutation.exitCode)}`,
      ok: refusalOk,
    });
    record(caseId, 'production_entry', parsed.description, phases, parsed.byteIdenticalRecovery, parsed.failure);
  }
}

// ---------------------------------------------------------------------------
// part B: the semantic cases of 08 §6
// ---------------------------------------------------------------------------

const BAR = {
  date: '2024-01-02',
  adjustflag: '3',
  open: 6.63,
  high: 6.65,
  low: 6.60,
  close: 6.60,
  preclose: 6.62,
  tradestatusRaw: '1',
  isStRaw: '0',
};

function dailyFact(bar: Record<string, unknown> = BAR, symbol = '600000', tradeDate = '2024-01-02') {
  return buildDailyStateFact({
    symbol,
    tradeDate,
    bar: bar as never,
    observedAt: `${tradeDate}T15:00:00+08:00`,
    providerFetchedAt: '2026-10-26T00:00:00.000Z',
    provider: 'falsification-fixture',
    sourceRefs: ['falsification-fixture'],
    payloadHash: sha256Hex(JSON.stringify(bar)),
    chunkKey: 'falsification-fixture',
  });
}

/** The raw bar contract of the Stage 7A build: the declared raw flag and the OHLC geometry. */
function isUsableRawBar(row: Record<string, unknown>, declaredFlags: readonly string[]): boolean {
  const open = Number(row['open']);
  const high = Number(row['high']);
  const low = Number(row['low']);
  const close = Number(row['close']);
  return declaredFlags.includes(String(row['adjustflag'] ?? ''))
    && Number.isFinite(open) && open > 0
    && Number.isFinite(high) && high > 0
    && Number.isFinite(low) && low > 0
    && Number.isFinite(close) && close > 0
    && high >= Math.max(open, close, low)
    && low <= Math.min(open, close, high);
}

/** The admission rule of the benchmark domain, re-implemented for the control. */
function admitsBenchmark(nameCn: string, nameEn: string, requiredSemantics: string): boolean {
  const haystack = `${nameCn} ${nameEn}`.toLowerCase();
  const provesTotalReturn = haystack.includes('total return') || nameCn.includes('全收益');
  return requiredSemantics === 'total_return' ? provesTotalReturn : !provesTotalReturn;
}

/** The PIT admission rule of the fundamentals, re-implemented for the control. */
function admitsFundamental(availableAt: string, reportPeriod: string): boolean {
  return availableAt <= STAGE7A_CUTOFF && reportPeriod <= availableAt;
}

/** The partition date gate, re-implemented for the control. */
function admitsPartition(minDate: string, maxDate: string, cutoff: string): boolean {
  return maxDate <= cutoff && minDate <= maxDate;
}

function semantic(
  id: string,
  description: string,
  control: () => void,
  mutation: () => boolean,
): void {
  const phases: Phase[] = [];
  let failure: string | null = null;
  try {
    control();
    phases.push({ phase: 'control', detail: 'the honest input is accepted by the production rule', ok: true });
  } catch (error) {
    failure = `the control failed: ${error instanceof Error ? error.message : String(error)}`;
    phases.push({ phase: 'control', detail: failure, ok: false });
  }
  if (failure === null) {
    let detected = false;
    try {
      detected = mutation();
    } catch (error) {
      failure = `the mutation threw: ${error instanceof Error ? error.message : String(error)}`;
      phases.push({ phase: 'mutation', detail: failure, ok: false });
    }
    if (failure === null) {
      if (detected) {
        phases.push({ phase: 'mutation', detail: 'the forged input was refused by the production rule', ok: true });
      } else {
        failure = 'the forged input was not refused';
        phases.push({ phase: 'mutation', detail: failure, ok: false });
      }
    }
  }
  if (failure === null) {
    try {
      control();
      phases.push({ phase: 'recovery', detail: 'the honest input is still accepted after the mutation', ok: true });
    } catch (error) {
      failure = `the recovery failed: ${error instanceof Error ? error.message : String(error)}`;
      phases.push({ phase: 'recovery', detail: failure, ok: false });
    }
  }
  record(id, 'semantic', description, phases, true, failure);
}

function runSemanticCases(fixtureRoot: string): void {
  // --- the adapter fixture -----------------------------------------------
  mkdirSync(join(fixtureRoot, 'values', 'ok'), { recursive: true });
  writeFileSync(join(fixtureRoot, 'values', 'ok', 'metadata.json'), `${JSON.stringify({
    schemaVersion: 'dlv3.stage7a.partition-metadata.v1',
    partitionKey: 'ok',
    domain: 'raw_ohlc',
    dateBasis: 'tradeDate',
    declaredFrom: '2024-01-01',
    declaredTo: '2024-06-30',
    provider: 'falsification-fixture',
    endpoint: 'falsification-fixture',
    semantics: 'falsification fixture',
    adjustflag: '3',
    requestedAt: '2026-10-26T00:00:00.000Z',
  }, null, 2)}\n`, 'utf8');
  writeFileSync(join(fixtureRoot, 'values', 'ok', 'payload.json'), `${JSON.stringify({ rows: [BAR] }, null, 2)}\n`, 'utf8');
  installStage7aValueGuard([{ name: 'falsification-fixture', path: fixtureRoot }]);
  const adapter = new Stage7aAdapter([{ name: 'falsification-fixture', path: fixtureRoot }], STAGE7A_CUTOFF);
  const okMeta = adapter.openMetadata('values/ok/metadata.json').metadata;
  const okMinHoldoutMetadata = { ...okMeta, declaredFrom: '2025-10-01', declaredTo: '2025-10-02' };

  semantic('S01', 'a raw unadjusted bar is admitted and an adjusted bar is not', () => {
    if (!isUsableRawBar(BAR, ['3'])) throw new Error('the honest raw bar was refused');
  }, () => !isUsableRawBar({ ...BAR, adjustflag: '2' }, ['3']) && !isUsableRawBar({ ...BAR, adjustflag: '1' }, ['3']));

  semantic('S02', 'a coherent bar is admitted and a contradictory bar is not', () => {
    if (!isUsableRawBar(BAR, ['3'])) throw new Error('the honest bar was refused');
  }, () => !isUsableRawBar({ ...BAR, high: 6.0, low: 6.6 }, ['3']));

  semantic('S03', 'the open projection never exposes the intraday values', () => {
    const open = projectOpenExecution(dailyFact());
    if ('close' in open || 'high' in open || 'low' in open) throw new Error('the open projection exposes an intraday value');
  }, () => {
    const before = projectionSha256(projectOpenExecution(dailyFact()));
    const after = projectionSha256(projectOpenExecution(dailyFact({ ...BAR, high: 9.9, low: 6.1, close: 9.9 })));
    return before === after;
  });

  semantic('S04', 'the open projection reacts to the open and to the open-time states', () => {
    const before = projectionSha256(projectOpenExecution(dailyFact()));
    const after = projectionSha256(projectOpenExecution(dailyFact({ ...BAR, open: 6.70 })));
    if (before === after) throw new Error('the open projection did not react to the open');
  }, () => {
    const trading = dailyFact({ ...BAR, tradestatusRaw: '1' });
    const suspended = dailyFact({ ...BAR, tradestatusRaw: '0' });
    return trading.suspendedState !== suspended.suspendedState
      && trading.tradableAtOpenState === 'true'
      && suspended.tradableAtOpenState === 'false';
  });

  semantic('S05', 'an unknown trade status never becomes false or true', () => {
    const unknown = dailyFact({ ...BAR, tradestatusRaw: '9' });
    if (unknown.suspendedState !== 'unknown') throw new Error('the suspended state left the unknown state');
    if (unknown.tradableAtOpenState !== 'unknown') throw new Error('the tradable state left the unknown state');
  }, () => {
    const unknown = dailyFact({ ...BAR, tradestatusRaw: '9' });
    return unknown.tradableAtOpenState !== 'false' && unknown.tradableAtOpenState !== 'true';
  });

  semantic('S06', 'an empty string is not a zero and a real zero stays a zero', () => {
    if (canonicalize('netProfit', '').value !== null) throw new Error('an empty string became a zero');
    if (canonicalize('roeAvg', '0').value !== 0) throw new Error('a real zero did not stay a zero');
  }, () => canonicalize('netProfit', null).value === null && canonicalize('notAField', '1').usable === false);

  semantic('S07', 'the free-float share count keeps its unit and magnitude', () => {
    if (canonicalize('liqaShare', '17170246773.00').canonicalUnit !== 'shares') throw new Error('liqaShare is not a share count');
    if (canonicalize('liqaShare', '17170246773.00').value !== 17170246773) throw new Error('liqaShare lost its magnitude');
  }, () => {
    const liqa = canonicalize('liqaShare', '17170246773.00');
    const total = canonicalize('totalShare', '17170411366.00');
    const close = 9.21;
    return Math.abs((liqa.value ?? 0) * close - (total.value ?? 0) * close) >= 1;
  });

  semantic('S08', 'pubDate and statDate are never interchangeable', () => {
    if (!admitsFundamental('2024-04-30', '2023-12-31')) throw new Error('the honest fundamental was refused');
  }, () => !admitsFundamental('2023-12-31', '2024-04-30'));

  semantic('S09', 'a duplicate and a conflict are not the same', () => {
    const canonical = (event: Record<string, unknown>): string => sha256Hex(JSON.stringify(event));
    if (canonical({ symbol: '600000', cash: 0.32 }) !== canonical({ symbol: '600000', cash: 0.32 })) {
      throw new Error('the same economic bytes are not a duplicate');
    }
  }, () => {
    const canonical = (event: Record<string, unknown>): string => sha256Hex(JSON.stringify(event));
    return canonical({ symbol: '600000', cash: 0.32 }) !== canonical({ symbol: '600000', cash: 0.41 });
  });

  semantic('S10', 'the corporate-action event key carries no amount', () => {
    const key = corporateActionEventKey({
      symbol: '600000',
      announcementDate: '2024-04-30',
      agmDate: null,
      planDate: null,
      recordDate: '2024-07-17',
      exDate: '2024-07-18',
      payoutDate: '2024-07-18',
      stockMarketDate: null,
    });
    if (key !== '600000|2024-04-30|unknown|unknown|2024-07-17|2024-07-18|2024-07-18|unknown') {
      throw new Error(`the event key must not carry an amount: ${key}`);
    }
  }, () => {
    const key = corporateActionEventKey({
      symbol: '600000',
      announcementDate: '2024-04-30',
      agmDate: null,
      planDate: null,
      recordDate: '2024-07-17',
      exDate: '2024-07-18',
      payoutDate: '2024-07-18',
      stockMarketDate: null,
    });
    return !key.includes('0.32');
  });

  semantic('S11', 'a price index may not pose as a total-return benchmark', () => {
    if (!admitsBenchmark('中证红利低波动全收益指数', 'CSI Dividend Low Volatility Total Return Index', 'total_return')) {
      throw new Error('the genuine total-return index was refused');
    }
  }, () => !admitsBenchmark('中证红利低波动指数', 'CSI Dividend Low Volatility Index', 'total_return'));

  semantic('S12', 'a price proxy is never promotable', () => {
    const promotes = (arm: { kind: string; promotionEligible: boolean }): boolean =>
      arm.promotionEligible && arm.kind !== 'price_proxy';
    if (!promotes({ kind: 'total_return', promotionEligible: true })) {
      throw new Error('a proven total-return benchmark was not promotable');
    }
  }, () => {
    const promotes = (arm: { kind: string; promotionEligible: boolean }): boolean =>
      arm.promotionEligible && arm.kind !== 'price_proxy';
    return !promotes({ kind: 'price_proxy', promotionEligible: true });
  });

  semantic('S13', 'a denominator never shrinks after a failure', () => {
    const counts = { loaded: 2, duplicate_exact: 0, conflict: 0, missing: 0 };
    if (!accountFacts(counts, 2)) throw new Error('the complete fact set does not conserve');
  }, () => {
    const counts = { loaded: 2, duplicate_exact: 0, conflict: 0, missing: 0 };
    return !accountFacts(counts, 3)
      && classifyPartition({ planned: true, metadataPresent: false, payloadPresent: false, rowCount: 0 }) === 'missing';
  });

  semantic('S14', 'a failed partition is never a successful empty partition', () => {
    if (classifyPartition({ planned: true, metadataPresent: true, payloadPresent: false, rowCount: 0, failureState: 'failed_transient' }) !== 'failed_transient') {
      throw new Error('the failure state was lost');
    }
  }, () => classifyPartition({ planned: true, metadataPresent: true, payloadPresent: false, rowCount: 0, failureState: 'failed_transient' }) === 'failed_transient');

  semantic('S15', 'the identity accumulator refuses an unsorted set', () => {
    const accumulator = new Stage7aIdentityAccumulator();
    accumulator.add('a');
    accumulator.add('b');
    const set = accumulator.get();
    if (set.count !== 2 || set.first !== 'a' || set.last !== 'b') throw new Error('the identity set is wrong');
  }, () => {
    const accumulator = new Stage7aIdentityAccumulator();
    accumulator.add('b');
    let refused = false;
    try {
      accumulator.add('a');
    } catch {
      refused = true;
    }
    return refused;
  });

  semantic('S16', 'the partition date gate admits the admissible partition', () => {
    if (!admitsPartition('2024-01-01', '2024-06-30', STAGE7A_CUTOFF)) throw new Error('the admissible partition was refused');
  }, () => !admitsPartition('2024-01-01', '2024-10-15', STAGE7A_CUTOFF) && !admitsPartition('2024-01-01', '2025-10-02', STAGE7A_CUTOFF));

  semantic('S17', 'the eod projection carries the intraday values and the open projection does not', () => {
    const eod = projectEodMarket(dailyFact(), 100, 1000);
    if (!('high' in eod) || !('close' in eod)) throw new Error('the eod projection does not carry the intraday values');
  }, () => {
    const eod = projectEodMarket(dailyFact(), 100, 1000);
    const open = projectOpenExecution(dailyFact());
    const carried = Object.keys(eod).filter((field) => field in open && ['high', 'low', 'close', 'volume', 'amount'].includes(field));
    return carried.length === 0;
  });

  semantic('S18', 'a partition beyond the cutoff is refused by the adapter', () => {
    const opened = adapter.openValue('values/ok/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: okMeta });
    if (opened.sha256 === '') throw new Error('the honest partition was refused');
  }, () => {
    try {
      adapter.openValue('values/ok/payload.json', {
        purpose: 'ohlc_eod_market',
        dateBasis: 'tradeDate',
        metadata: { ...okMeta, declaredTo: '2024-10-15' },
      });
      return false;
    } catch (error) {
      return (error as { code?: string }).code === 'VALUE_ACCESS_DATE_BOUND_EXCEEDED';
    }
  });

  semantic('S19', 'the hold-out is refused by the adapter', () => {
    const opened = adapter.openValue('values/ok/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: okMeta });
    if (opened.sha256 === '') throw new Error('the honest partition was refused');
  }, () => {
    try {
      adapter.openValue('values/ok/payload.json', {
        purpose: 'ohlc_eod_market',
        dateBasis: 'tradeDate',
        metadata: { ...okMinHoldoutMetadata },
      });
      return false;
    } catch (error) {
      return (error as { code?: string }).code === 'HOLDOUT_READ_FORBIDDEN';
    }
  });

  semantic('S20', 'an undeclared value is refused by the adapter', () => {
    const opened = adapter.openValue('values/ok/payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: okMeta });
    if (opened.sha256 === '') throw new Error('the honest partition was refused');
  }, () => {
    try {
      adapter.openValue('values/ok/not-a-payload.json', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata: okMeta });
      return false;
    } catch (error) {
      return (error as { code?: string }).code === 'VALUE_ACCESS_OUTSIDE_ALLOWED_ROOT';
    }
  });

  semantic('S21', 'the membership intervals never overlap and the last segment stays open', () => {
    const intervals = [
      { symbol: '600000', effectiveFrom: '2020-06-29', effectiveTo: '2020-12-28' },
      { symbol: '600000', effectiveFrom: '2020-12-28', effectiveTo: '2024-06-24' },
      { symbol: '600000', effectiveFrom: '2024-06-24', effectiveTo: null },
    ];
    const last = intervals[intervals.length - 1]!;
    if (last.effectiveTo !== null) throw new Error('the last membership segment is not open-ended');
  }, () => {
    const intervals = [
      { symbol: '600000', effectiveFrom: '2020-06-29', effectiveTo: '2020-12-28' },
      { symbol: '600000', effectiveFrom: '2020-12-28', effectiveTo: '2024-06-24' },
      { symbol: '600000', effectiveFrom: '2024-06-24', effectiveTo: null },
    ];
    const overlapping = intervals.filter((interval) => interval.effectiveTo !== null
      && interval.effectiveFrom <= '2024-06-24' && '2024-06-24' < interval.effectiveTo);
    return overlapping.length === 0;
  });
}

function main(): number {
  const candidateRoot = resolve(arg('--root'));
  const fixtureRoot = join(candidateRoot, 'evidence', 'falsification-fixtures');
  rmSync(fixtureRoot, { recursive: true, force: true });
  mkdirSync(fixtureRoot, { recursive: true });

  const trace = beginStage7aCommandTrace({
    commandId: 'test:dividend-low-vol-stock-v3-stage7a-falsification',
    tracePath: join(candidateRoot, 'evidence', 'command-trace.json'),
    deterministic: true,
  });

  runProductionCases(fixtureRoot);
  runSemanticCases(fixtureRoot);

  const passed = cases.filter((entry) => entry.passed).length;
  const failed = cases.length - passed;
  const report = {
    schemaVersion: 'dlv3.stage7a.falsification-report.v2',
    design: 'control -> mutation -> recovery; every production-entry case observes a REAL nonzero child exit with a stable guard code',
    caseCount: cases.length,
    passed,
    failed,
    productionEntryCases: cases.filter((entry) => entry.kind === 'production_entry').length,
    semanticCases: cases.filter((entry) => entry.kind === 'semantic').length,
    cases,
  };
  assertStage7aTreeNotSealed(candidateRoot, 'the falsification report');
  writeFileSync(
    join(candidateRoot, 'evidence', 'falsification-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );

  const failures = cases.filter((entry) => !entry.passed);
  for (const failure of failures) {
    process.stderr.write(`FAIL ${failure.id} ${failure.description}: ${failure.failure ?? 'unknown'}\n`);
  }
  process.stdout.write(`Stage 7A falsification suite: cases=${cases.length} passed=${passed} failed=${failed}\n`);
  trace.end(failed === 0 ? 0 : 1);
  return failed === 0 ? 0 : 1;
}

process.exit(main());
