#!/usr/bin/env node
/**
 * DLV3-DATA-114 — THE canonical orchestration command.
 *
 * The canonical run order is fixed HERE, in one place, so it cannot drift
 * between rounds:
 *
 *   normalize -> verify-corpus -> PIT smoke -> falsification
 *              -> Gate coverage -> freeze            (freeze is ALWAYS last)
 *
 * Freeze must be last because it hashes every artifact the earlier steps
 * produced; running it earlier would freeze a stale manifest. Earlier rounds
 * got this wrong (F07 regenerates coverage), so the order is now data, not
 * a convention someone has to remember.
 *
 * Usage:  node .../dlv3-data-4-run-pipeline.ts --run-id P1-data-semantics-<UTC>
 *
 * Every step's real exit code is captured and printed. The pipeline stops at
 * the first failure and reports which step failed; it never continues past a
 * broken step and then claims success.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = join(HERE, '..', '..', '..');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id');
const PHASE = arg('phase', 'P1_gate1_data_semantics_unblock');
const LOG_DIR = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown', 'logs');

/** The canonical order. `freeze` is last BY CONSTRUCTION, not by convention. */
const STEPS: Array<{ name: string; script: string; args: (runId: string, phase: string) => string[] }> = [
  { name: 'normalize', script: 'dlv3-data-2-normalize.ts', args: (r) => ['--run-id', r] },
  { name: 'verify-corpus', script: 'dlv3-data-2-verify-corpus.ts', args: (r) => ['--run-id', r] },
  { name: 'pit-smoke', script: 'dlv3-data-3-pit-smoke.ts', args: (r) => ['--run-id', r] },
  { name: 'falsification', script: 'dlv3-data-3-falsification.ts', args: (r) => ['--run-id', r] },
  { name: 'gate-coverage', script: 'dlv3-data-2-gate-coverage.ts', args: (r) => ['--run-id', r] },
  { name: 'freeze', script: 'dlv3-data-2-freeze.ts', args: (r, p) => ['--run-id', r, '--phase', p] },
];

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required (e.g. P1-data-semantics-20261017T000000Z)\n');
    return 2;
  }
  if (STEPS[STEPS.length - 1]!.name !== 'freeze') {
    process.stderr.write('REFUSED: the canonical order must end with freeze.\n');
    return 2;
  }
  mkdirSync(LOG_DIR, { recursive: true });
  process.stdout.write(`DLV3-DATA-114 canonical pipeline\n`);
  process.stdout.write(`  runId=${RUN_ID} phase=${PHASE}\n`);
  process.stdout.write(`  order=${STEPS.map((s) => s.name).join(' -> ')}\n`);
  process.stdout.write('===========================================\n');

  const results: Array<{ step: string; exitCode: number | null }> = [];
  for (const step of STEPS) {
    const args = step.args(RUN_ID, PHASE);
    const r = spawnSync('node', [TSX, join(HERE, step.script), ...args], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    writeFileSync(join(LOG_DIR, `${step.name}.log`), out, 'utf8');
    results.push({ step: step.name, exitCode: r.status });
    process.stdout.write(`  ${r.status === 0 ? 'OK  ' : 'FAIL'}  ${step.name}  (exit ${r.status})\n`);
    if (r.status !== 0) {
      process.stdout.write('===========================================\n');
      process.stderr.write(`PIPELINE STOPPED at ${step.name} (exit ${r.status}); later steps were not run.\n`);
      writeFileSync(
        join(LOG_DIR, 'pipeline-result.json'),
        `${JSON.stringify({ runId: RUN_ID, phase: PHASE, order: STEPS.map((s) => s.name), results, outcome: 'failed', failedStep: step.name }, null, 2)}\n`,
        'utf8',
      );
      return r.status ?? 1;
    }
  }
  process.stdout.write('===========================================\n');
  process.stdout.write('  canonical pipeline complete (freeze ran last)\n');
  writeFileSync(
    join(LOG_DIR, 'pipeline-result.json'),
    `${JSON.stringify({ runId: RUN_ID, phase: PHASE, order: STEPS.map((s) => s.name), results, outcome: 'complete' }, null, 2)}\n`,
    'utf8',
  );
  return 0;
}

process.exit(main());
