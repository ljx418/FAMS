#!/usr/bin/env node
/**
 * DLV3-DATA-301..305 — the L2 stage driver.
 *
 * It runs the L2 stage in the frozen order and records the real exit code of
 * every step:
 *
 *   301 freeze the L2 plan (before any L2 fact is read)
 *   302 resumable acquisition (the SAME lifecycle as L1, at the L2 scope)
 *   303 normalization and semantic closure (the SAME identity builder,
 *       FieldEvaluation, protocol-v2 verifier and partition accounting)
 *   304 Gold, Gate 3 and the falsification matrix (every L1 counter-example
 *       plus the eight L2 ones)
 *   305 freeze and publish exactly ONE L2 candidate
 *
 * No second framework is created: every step reuses the L1 implementation at a
 * different scope.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/l1-runs', RUN_ID ?? ''));
const PUBLISH = argv.includes('--publish');
const SKIP_ACQUIRE = argv.includes('--skip-acquire');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const D = (f: string): string => join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3', f);
const LOG = join(RUN_ROOT, 'logs');

interface Step { id: string; name: string; command: string; exitCode: number | null; durationSec: number; log: string }
const steps: Step[] = [];

function run(id: string, name: string, cmd: string, args: string[], logName: string): number | null {
  mkdirSync(LOG, { recursive: true });
  const logPath = join(LOG, logName);
  const started = Date.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  writeFileSync(logPath, out, 'utf8');
  const dur = Math.round((Date.now() - started) / 1000);
  steps.push({ id, name, command: `${cmd} ${args.join(' ')}`, exitCode: r.status, durationSec: dur, log: logPath });
  process.stdout.write(`  ${r.status === 0 ? 'OK  ' : 'FAIL'}  ${id} ${name} (exit ${r.status}, ${dur}s)\n`);
  if (r.status !== 0) {
    for (const line of out.split('\n').slice(-8)) process.stdout.write(`        ${line}\n`);
  }
  return r.status;
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  const scope = 'l2';
  process.stdout.write('DLV3-DATA-301..305 L2 stage\n');
  process.stdout.write('================================\n');
  process.stdout.write(`  runId=${RUN_ID} scope=${scope} publish=${PUBLISH}\n`);

  // 301 — freeze the plan BEFORE any L2 fact is read
  if (run('DLV3-DATA-301', 'freeze the L2 plan', 'node', [TSX, D('dlv3-data-301-freeze-l2-plan.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT], '301-freeze-plan.log') !== 0) {
    return 1;
  }

  // 302 — resumable acquisition at the L2 scope (same lifecycle)
  if (!SKIP_ACQUIRE) {
    const py = 'python3';
    const scopeArgs = ['--scope-ceiling', '2026-09-30', '--warmup-from', '2018-01-01', '--decision-from', '2021-10-01', '--decision-to', '2026-09-30', '--holdout-from', '2025-10-01', '--anchor-date', '2021-09-30'];
    for (const spec of ['membership,benchmark', 'industry,basic', 'dividends', 'fundamentals,cashflow', 'prices']) {
      const rc = run('DLV3-DATA-302', `acquire ${spec}`, py, [D('dlv3-data-202-acquire-l1.py'), '--run-id', RUN_ID, '--out', join(RUN_ROOT, 'bronze'), '--domains', spec, ...scopeArgs], `302-acquire-${spec.replace(/[,\s]/g, '_')}.log`);
      if (rc !== 0) { process.stdout.write('  acquisition reported failures; continuing to normalise the domains that did complete\n'); }
    }
    run('DLV3-DATA-302', 'acquire the CNINFO authority set', py, [D('dlv3-data-208-acquire-authoritative.py'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--workers', '6', '--scope-ceiling', '2026-09-30'], '302-acquire-authority.log');
  }

  // 302b — the FORMAL total-return benchmark arms (G3-R1-02)
  run('DLV3-DATA-302', 'acquire the formal total-return benchmark arms', 'python3', [D('dlv3-data-306-acquire-benchmark.py'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--from-date', '2021-10-01', '--to-date', '2026-09-30'], '302-acquire-benchmark.log');
  // 302c — independent qfq corpus. It is signal/reconciliation evidence only;
  // raw prices remain the sole execution and explicit-cash ledger basis.
  run('DLV3-DATA-302', 'acquire qfq signal reconciliation corpus', 'python3', [D('dlv3-data-307-acquire-qfq.py'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--from-date', '2018-01-01', '--to-date', '2026-09-30'], '302-acquire-qfq.log');

  // 303 — normalization and semantic closure.
  // The order is a real dependency, not a convenience: 208 builds the v2
  // corporate-action / industry / signal inputs that 203 normalizes, and 203
  // writes the membership intervals 208 reads. Running 203 only once either
  // drops the v2 inputs or silently normalises an empty industry set.
  if (run('DLV3-DATA-303', 'normalize Silver (pass 1: membership + identity skeleton)', 'node', [TSX, D('dlv3-data-203-normalize-l1.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope], '303-normalize-pass1.log') !== 0) return 1;
  if (run('DLV3-DATA-303', 'build the signal-only series, dedup and lineage', 'node', [TSX, D('dlv3-data-208-adjust-l1.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope], '303-adjust.log') !== 0) return 1;
  if (run('DLV3-DATA-303', 'normalize Silver (pass 2: with the v2 inputs)', 'node', [TSX, D('dlv3-data-203-normalize-l1.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope], '303-normalize.log') !== 0) return 1;

  // 304 — Gold, Gate 3 and the falsification matrix
  if (run('DLV3-DATA-304', 'Gold coverage and the Gate 3 gates', 'node', [TSX, D('dlv3-data-204-gold-l1.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope], '304-gold.log') !== 0) return 1;
  if (run('DLV3-DATA-304', 'falsification matrix (L1 + L2 cases)', 'node', [TSX, D('dlv3-data-204-falsification.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope], '304-falsification.log') !== 0) return 1;
  // The emitted artifact must carry the actual level token.  A hard-coded L1
  // filename made a successful L2 verification invisible to the freezer,
  // while ignoring either exit code could proceed to publication after a
  // failed adversarial gate.
  if (run('DLV3-DATA-304', 'independent verifier', 'node', [TSX, D('dlv3-data-5-verify-l1.ts'), '--dir', RUN_ROOT, '--scope', scope, '--negative', '--emit', join(RUN_ROOT, `gold/independent-verification-${scope}.json`)], '304-independent-verifier.log') !== 0) return 1;

  // 305 — freeze and publish exactly ONE candidate
  const publishArgs = [TSX, D('dlv3-data-205-freeze-l1-candidate.ts'), '--run-id', RUN_ID, '--root', RUN_ROOT, '--scope', scope];
  if (PUBLISH) publishArgs.push('--publish');
  if (run('DLV3-DATA-305', PUBLISH ? 'freeze and publish the L2 candidate' : 'freeze the L2 candidate (not published)', 'node', publishArgs, '305-publish.log') !== 0) return 1;

  const summary = {
    schemaVersion: 'dividend_low_vol_stock_v3.l2-stage.v1', runId: RUN_ID, scope, published: PUBLISH,
    steps, completedAt: new Date().toISOString(),
  };
  mkdirSync(LOG, { recursive: true });
  writeFileSync(join(LOG, 'stage-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const failed = steps.filter((s) => s.exitCode !== 0);
  process.stdout.write('================================\n');
  process.stdout.write(`  steps=${steps.length} failed=${failed.length}\n`);
  for (const s of failed) process.stdout.write(`    FAILED ${s.id} ${s.name} exit=${s.exitCode}\n`);
  return failed.length === 0 ? 0 : 1;
}

process.exit(main());
