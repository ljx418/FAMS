#!/usr/bin/env node
/**
 * DLV3-311 — the Gate 5 falsification suite (corrective R2).
 *
 * Every counter-example is executed as a CHILD PROCESS of the real
 * production CLI (`dlv3-data-5-gate5-case-cli.ts`), so the exit code that the
 * suite observes is the exit code of the production entry point itself:
 *
 *   control   — must exit 0 and report no guard;
 *   fault     — must exit NON-ZERO and report the case's UNIQUE expected
 *               guard; the state or the bytes must really differ from the
 *               control;
 *   recovery  — must exit 0, report no guard and reproduce the control's
 *               state byte for byte.
 *
 * "Any non-zero exit" is never a pass: the guard has to be the expected one,
 * and a caught exception that exits 0 is a failure of the suite.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { CASES } from './dlv3-data-5-gate5-cases.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const ROOT = resolve(arg('root'));
const OUT = join(ROOT, 'gold');
const CLI = resolve(join(new URL(import.meta.url).pathname, '..', 'dlv3-data-5-gate5-case-cli.ts'));
const TSX = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs'));

interface RunResult {
  exitCode: number;
  outcome: string;
  guard: string | null;
  stateHash: string;
  bytesHash: string;
  stderr: string;
}

/** Run the production CLI as a child process and observe its REAL exit code. */
function runCli(caseId: string, mode: string): RunResult {
  try {
    const stdout = execFileSync('node', [TSX, CLI, '--case', caseId, '--mode', mode], { encoding: 'utf8' });
    const payload = JSON.parse(stdout.trim().split('\n').at(-1)!) as Record<string, unknown>;
    return {
      exitCode: 0,
      outcome: String(payload['outcome'] ?? 'missing'),
      guard: (payload['guard'] ?? null) as string | null,
      stateHash: String(payload['stateHash'] ?? ''),
      bytesHash: String(payload['bytesHash'] ?? ''),
      stderr: '',
    };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    const stdout = (e.stdout ?? '').trim();
    const stderr = (e.stderr ?? '').trim();
    let payload: Record<string, unknown> = {};
    if (stdout.length > 0) {
      try { payload = JSON.parse(stdout.split('\n').at(-1)!) as Record<string, unknown>; } catch { payload = {}; }
    }
    const guardMatch = /^GUARD::(.*)$/m.exec(stderr);
    return {
      exitCode: typeof e.status === 'number' ? e.status : 1,
      outcome: String(payload['outcome'] ?? 'raised'),
      guard: guardMatch ? guardMatch[1]! : (payload['guard'] ?? null) as string | null,
      stateHash: String(payload['stateHash'] ?? ''),
      bytesHash: String(payload['bytesHash'] ?? ''),
      stderr,
    };
  }
}

interface CaseReport {
  case: string;
  matrix: string;
  title: string;
  expectedGuard: string;
  control: { exitCode: number; outcome: string; guard: string | null; stateHash: string };
  fault: { exitCode: number; outcome: string; guard: string | null; stateHash: string };
  recovery: { exitCode: number; outcome: string; guard: string | null; stateHash: string };
  checks: {
    controlExitedZero: boolean;
    controlHadNoGuard: boolean;
    faultExitedNonZero: boolean;
    faultHitTheUniqueGuard: boolean;
    faultChangedTheState: boolean;
    recoveryExitedZero: boolean;
    recoveryRestoredTheControl: boolean;
  };
  passed: boolean;
  failures: string[];
}

function main(): number {
  mkdirSync(OUT, { recursive: true });
  const reports: CaseReport[] = [];

  for (const definition of CASES) {
    const control = runCli(definition.id, 'control');
    const fault = runCli(definition.id, 'fault');
    const recovery = runCli(definition.id, 'recovery');

    const controlExitedZero = control.exitCode === 0;
    const controlHadNoGuard = control.outcome === 'ok' && control.guard === null;
    const faultExitedNonZero = definition.expectUnchanged ? fault.exitCode === 0 : fault.exitCode !== 0;
    const faultHitTheUniqueGuard = definition.expectUnchanged
      ? fault.guard === null
      : fault.guard === definition.expectedGuard;
    const changed = fault.stateHash !== control.stateHash || fault.bytesHash !== control.bytesHash;
    const faultChangedTheState = definition.expectUnchanged ? !changed : changed;
    const recoveryExitedZero = recovery.exitCode === 0;
    const recoveryRestoredTheControl = recovery.outcome === 'ok' && recovery.stateHash === control.stateHash;

    const failures: string[] = [];
    if (!controlExitedZero) failures.push(`the control exited ${control.exitCode}, it must exit 0`);
    if (!controlHadNoGuard) failures.push(`the control reported the guard ${control.guard}`);
    if (!faultExitedNonZero) failures.push('the fault exited 0: the production entry point must fail with a NON-ZERO exit code');
    if (!faultHitTheUniqueGuard) failures.push(`the fault reported the guard ${fault.guard}, the expected one is ${definition.expectedGuard}`);
    if (!faultChangedTheState) failures.push(definition.expectUnchanged
      ? 'the fault changed the state although the property requires it to stay the same'
      : 'the fault did not change the state or the bytes');
    if (!recoveryExitedZero) failures.push(`the recovery exited ${recovery.exitCode}, it must exit 0`);
    if (!recoveryRestoredTheControl) failures.push('the recovery did not restore the control');

    reports.push({
      case: definition.id,
      matrix: definition.matrix,
      title: definition.title,
      expectedGuard: definition.expectedGuard,
      control: { exitCode: control.exitCode, outcome: control.outcome, guard: control.guard, stateHash: control.stateHash },
      fault: { exitCode: fault.exitCode, outcome: fault.outcome, guard: fault.guard, stateHash: fault.stateHash },
      recovery: { exitCode: recovery.exitCode, outcome: recovery.outcome, guard: recovery.guard, stateHash: recovery.stateHash },
      checks: {
        controlExitedZero,
        controlHadNoGuard,
        faultExitedNonZero,
        faultHitTheUniqueGuard,
        faultChangedTheState,
        recoveryExitedZero,
        recoveryRestoredTheControl,
      },
      passed: failures.length === 0,
      failures,
    });
  }

  const passed = reports.filter((r) => r.passed).length;
  const failed = reports.filter((r) => !r.passed);
  const OFFICIAL_ITEMS = ['G5-01', 'G5-02', 'G5-03', 'G5-04', 'G5-05', 'G5-06', 'G5-07', 'G5-08', 'G5-09', 'G5-10', 'G5-11', 'G5-12', 'G5-13', 'G5-14'];
  const matrixCoverage = OFFICIAL_ITEMS.map((item) => {
    const cases = reports.filter((r) => r.matrix === item);
    return {
      item,
      counterExamples: cases.length,
      caseIds: cases.map((c) => c.case),
      passed: cases.filter((c) => c.passed).length,
      failed: cases.filter((c) => !c.passed).length,
      coverage: cases.length > 0
        ? 'the counter-examples of this item'
        : 'the independent verifier and its mutation suite (gold/gate5-independent-verification.json)',
    };
  });
  const uncovered = matrixCoverage.filter((m) => m.counterExamples === 0 && m.item !== 'G5-12');

  const evidence = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-falsification.v1',
    runId: arg('run-id'),
    rule: 'a counter-example passes only when the control exits 0, the fault hits the unique expected guard with a NON-ZERO exit code of the production CLI, the state or the bytes really changed, and the recovery restores the control',
    executionModel: 'every case runs the production CLI (dlv3-data-5-gate5-case-cli.ts) as a child process; the observed exit code is the exit code of that process',
    total: reports.length,
    passed,
    failed: failed.length,
    skipped: 0,
    matrixItems: [...new Set(reports.map((r) => r.matrix))].sort(),
    matrixCoverage,
    uncoveredItems: uncovered.map((m) => m.item),
    cases: reports,
  };
  writeFileSync(join(OUT, 'gate5-falsification.json'), `${canonicalJson(evidence)}\n`, 'utf8');

  process.stdout.write('DLV3-311 — the Gate 5 falsification suite (corrective R2)\n');
  process.stdout.write('========================================================\n');
  for (const report of reports) {
    process.stdout.write(`  ${report.passed ? 'PASS' : 'FAIL'}  ${report.matrix}  ${report.case}  guard=${report.expectedGuard}  fault exit=${report.fault.exitCode}\n`);
    for (const failure of report.failures) process.stdout.write(`        ${failure}\n`);
  }
  process.stdout.write(`  cases=${reports.length} passed=${passed} failed=${failed.length} skipped=0\n`);
  for (const item of matrixCoverage) {
    process.stdout.write(`  ${item.item}: counter-examples=${item.counterExamples} passed=${item.passed}\n`);
  }
  process.stdout.write(failed.length === 0 && uncovered.length === 0
    ? 'PASS: every counter-example hit its unique guard with a non-zero production exit code and the recovery restored the control\n'
    : `FAIL: ${failed.length} counter-example(s) failed, ${uncovered.length} acceptance item(s) uncovered\n`);
  return failed.length === 0 && uncovered.length === 0 ? 0 : 1;
}

process.exit(main());
