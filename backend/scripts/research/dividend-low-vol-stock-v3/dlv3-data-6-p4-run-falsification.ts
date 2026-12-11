#!/usr/bin/env node
/**
 * DLV3-401 — the P4-RUN falsification suite (the G6-01..22 negative controls).
 *
 * Every case is a REAL valid control, an INVALID fault and an identical
 * recovery: the control must be clean, the fault must be refused with the
 * unique expected guard, the observed state must really change, and the
 * recovery must reproduce the control byte for byte.
 *
 * The harness never judges "false means accepted": a fault that is NOT
 * refused is a failure, and a case whose control is not clean is a failure.
 * Nothing is skipped.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { G6_CASES, guardOf } from './dlv3-data-6-p4-run-cases.js';

const OUT = resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1]! : '/tmp/p4-run-negative');
const RUN_ID = process.argv.includes('--run-id') ? process.argv[process.argv.indexOf('--run-id') + 1] : undefined;
mkdirSync(OUT, { recursive: true });

interface Outcome {
  accepted: boolean;
  guard: string | null;
  state: string;
}

function outcomeOf(fn: () => unknown): Outcome {
  try {
    const value = fn();
    return { accepted: true, guard: null, state: JSON.stringify(value ?? null) };
  } catch (error) {
    const code = guardOf(error);
    return { accepted: false, guard: code, state: `refused:${code}` };
  }
}

const results = [];

for (const definition of G6_CASES) {
  const control = outcomeOf(definition.control);
  const fault = outcomeOf(definition.fault);
  const recovery = outcomeOf(definition.control);
  const failures: string[] = [];
  if (!control.accepted) failures.push(`the control was not clean: ${control.state}`);
  if (fault.accepted) failures.push('the invalid input was ACCEPTED');
  else if (fault.guard !== definition.expectedGuard) {
    failures.push(`the fault was refused with ${String(fault.guard)}, the expected guard is ${definition.expectedGuard}`);
  }
  if (control.state === fault.state) failures.push('the observed state did not change');
  if (recovery.state !== control.state) failures.push('the recovery does not reproduce the control byte for byte');
  results.push({
    id: definition.id,
    title: definition.title,
    expectedGuard: definition.expectedGuard,
    observedGuard: fault.guard,
    controlClean: control.accepted,
    faultRefused: !fault.accepted && fault.guard === definition.expectedGuard,
    stateChanged: control.state !== fault.state,
    recoveryIdentical: recovery.state === control.state,
    passed: failures.length === 0,
    failures,
  });
}

const failed = results.filter((result) => !result.passed);
const report = {
  schemaVersion: 'dividend_low_vol_stock_v3.p4-run-falsification.v1',
  runId: RUN_ID,
  rule: 'a real valid control is accepted, an invalid input is refused with a unique guard, the observed state really changes, and the recovery reproduces the control byte for byte',
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  skipped: 0,
  counters: { factsRead: 0, performanceRuns: 0, holdoutReads: 0 },
  cases: results,
};
writeFileSync(join(OUT, 'p4-run-falsification.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

process.stdout.write('DLV3-401 — the P4-RUN falsification suite (G6-01..22)\n');
process.stdout.write('====================================================\n');
for (const result of results) {
  process.stdout.write(`  ${result.passed ? 'PASS' : 'FAIL'}  ${result.id.padEnd(7)} ${result.title}\n`);
  for (const failure of result.failures) process.stdout.write(`        ${failure}\n`);
}
process.stdout.write(`  total=${report.total} passed=${report.passed} failed=${report.failed} skipped=0\n`);
process.exit(failed.length === 0 ? 0 : 1);
