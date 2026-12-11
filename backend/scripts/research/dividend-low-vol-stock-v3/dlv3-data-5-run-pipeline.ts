#!/usr/bin/env node
/**
 * DLV3-DATA-119 — THE canonical pipeline for the evidence-lineage round.
 *
 * G1-R4-03: the previous pipeline ran only
 *   normalize -> verify-corpus -> pit-smoke -> falsification -> coverage -> freeze
 * and never executed the semantic qualification path, so a candidate could be
 * frozen with stale evidence or without having run the checks its packet
 * claimed. The full order is now:
 *
 *   verify-raw-evidence -> unit-crosscheck -> semantic-lock -> verify-semantic-lock
 *   -> entrypoint-audit -> normalize -> verify-corpus -> pit-smoke
 *   -> falsification(F01-F18) -> falsification(F19-F26) -> coverage
 *   -> state-consistency -> freeze
 *
 * The semantic steps run BEFORE normalization because normalization reads its
 * unit authority from the run-owned lock. Freeze is last by construction; the
 * runner refuses to start if it is not.
 *
 * The pipeline is OFFLINE with respect to evidence: it verifies frozen
 * inputs and never re-downloads. Network acquisition is a separate phase that
 * produces the frozen evidence tree beforehand.
 *
 * A failing step stops the run immediately and records which step failed.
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
const PHASE = arg('phase', 'P1_evidence_lineage_rework');
const AUDIT_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
/**
 * The release is assembled in a STAGING directory outside the final run
 * path, so publication can be a single atomic rename and no check ever runs
 * against a published candidate.
 */
const STAGED = arg('out-dir', join(AUDIT_ROOT, 'runs', `.staging-${RUN_ID}`));
/** Logs live OUTSIDE the release: the candidate must contain only artifacts. */
const LOG_DIR = arg('log-dir', join(AUDIT_ROOT, 'scratch-logs', RUN_ID || 'unknown'));
const LOCK = join(STAGED, 'semantic-lock.json');

interface Step { name: string; script: string; args: (ctx: Ctx) => string[] }
interface Ctx { runId: string; phase: string; lock: string }

const STEPS: Step[] = [
  { name: 'verify-raw-evidence', script: 'dlv3-data-5-raw-evidence.ts', args: () => [] },
  { name: 'unit-crosscheck', script: 'dlv3-data-5-unit-crosscheck.ts', args: () => ['--run-id', RUN_ID, '--out-dir', STAGED] },
  { name: 'semantic-lock', script: 'dlv3-data-5-semantic-lock.ts', args: () => ['--run-id', RUN_ID, '--out-dir', STAGED] },
  { name: 'verify-semantic-lock', script: 'dlv3-data-5-verify-semantic-lock.ts', args: (c) => ['--run-id', c.runId, '--lock', c.lock, '--out-dir', STAGED] },
  { name: 'evidence-alignment', script: 'dlv3-data-5-evidence-alignment.ts', args: (c) => ['--run-id', c.runId, '--lock', c.lock] },
  { name: 'entrypoint-audit', script: 'dlv3-data-4-entrypoint-audit.ts', args: () => [] },
  { name: 'normalize', script: 'dlv3-data-2-normalize.ts', args: (c) => ['--run-id', c.runId, '--semantic-lock', c.lock] },
  { name: 'verify-corpus', script: 'dlv3-data-2-verify-corpus.ts', args: (c) => ['--run-id', c.runId] },
  { name: 'pit-smoke', script: 'dlv3-data-3-pit-smoke.ts', args: () => ['--run-id', RUN_ID, '--out-dir', STAGED] },
  { name: 'falsification-F01-F18', script: 'dlv3-data-3-falsification.ts', args: () => ['--run-id', RUN_ID, '--out-dir', STAGED, '--log-dir', join(LOG_DIR, 'F01-F18'), '--semantic-lock', LOCK] },
  { name: 'falsification-F19-F26', script: 'dlv3-data-5-falsification.ts', args: () => ['--run-id', RUN_ID, '--log-dir', join(LOG_DIR, 'F19-F26'), '--staged', STAGED] },
  { name: 'coverage', script: 'dlv3-data-2-gate-coverage.ts', args: (c) => ['--run-id', c.runId, '--semantic-lock', c.lock, '--coverage-out', STAGED] },
  { name: 'freeze', script: 'dlv3-data-2-freeze.ts', args: (c) => ['--run-id', c.runId, '--phase', c.phase, '--semantic-lock', c.lock, '--out-dir', STAGED] },
];

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required (e.g. P1-evidence-lineage-20261017T000000Z)\n');
    return 2;
  }
  if (STEPS[STEPS.length - 1]!.name !== 'freeze') {
    process.stderr.write('REFUSED: the canonical order must end with freeze.\n');
    return 2;
  }
  mkdirSync(LOG_DIR, { recursive: true });
  mkdirSync(STAGED, { recursive: true });
  const ctx: Ctx = { runId: RUN_ID, phase: PHASE, lock: LOCK };

  process.stdout.write('DLV3-DATA-119 canonical evidence-lineage pipeline\n');
  process.stdout.write(`  runId=${RUN_ID} phase=${PHASE}\n  staged=${STAGED}\n  logs=${LOG_DIR}\n`);
  process.stdout.write(`  order=${STEPS.map((s) => s.name).join(' -> ')}\n`);
  process.stdout.write('===========================================\n');

  const results: Array<{ step: string; exitCode: number | null }> = [];
  for (const step of STEPS) {
    const args = step.args(ctx);
    const r = spawnSync('node', [TSX, join(HERE, step.script), ...args], {
      encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    });
    writeFileSync(join(LOG_DIR, `${step.name}.log`), `${r.stdout ?? ''}${r.stderr ?? ''}`, 'utf8');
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
  // State consistency is NOT run here. It validates the STAGED release and
  // its governance proposals, which do not exist until stage-release has run;
  // it is preflight item PC-16. The build ends at freeze, and every check that
  // can fail happens before publication.
  process.stdout.write('  canonical pipeline complete (freeze ran last)\n');
  return 0;
}

process.exit(main());
