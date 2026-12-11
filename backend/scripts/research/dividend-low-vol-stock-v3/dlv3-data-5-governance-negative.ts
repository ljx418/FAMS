#!/usr/bin/env node
/**
 * DLV3-DATA-121 / G1-R5-04 — governance fault injection.
 *
 * The previous state-consistency verifier exited 0 on contradictory state, so
 * a green result proved nothing. These six injections each corrupt exactly
 * one governance artefact and require the REAL production verifier to reject
 * it — and additionally require that the rejection names the injected fault,
 * so a case cannot pass because some unrelated guard happened to fire first.
 *
 *   1. a SECOND current-state block in the checkpoint
 *   2. a duplicate YAML key carrying a conflicting value
 *   3. a stale G1 status in the workstream proposal
 *   4. a candidate packet quoting a superseded run id / sample counts
 *   5. a declared artifact path pointing into `.staging-*`
 *   6. invalid YAML indentation in the checkpoint
 *
 * A control run on an unmodified copy must pass, proving the harness itself
 * is not simply always failing.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const STAGED = arg('staged', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', `.staging-${RUN_ID}`));
const LOG_DIR = arg('log-dir', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/governance-negative', RUN_ID || 'unknown'));

interface Case { id: string; fault: string; expect: RegExp; mutate: (dir: string) => string }
const cases: Case[] = [];

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, 'utf8')) as unknown;
const writeJson = (p: string, v: unknown): void => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`, 'utf8');

cases.push({
  id: 'GN-01', fault: 'a SECOND current-state block is added to the checkpoint',
  expect: /exactly ONE current-state block/,
  mutate: (dir) => {
    const p = join(dir, 'checkpoint-proposal.md');
    const text = readFileSync(p, 'utf8');
    const block = text.slice(text.indexOf('<!-- CURRENT_STATE:BEGIN -->'));
    writeFileSync(p, `${text}\n${block}`, 'utf8');
    return 'second current-state block appended';
  },
});
cases.push({
  id: 'GN-02', fault: 'a duplicate YAML key carrying a conflicting value',
  expect: /parseable YAML mapping/,
  mutate: (dir) => {
    const p = join(dir, 'checkpoint-proposal.md');
    writeFileSync(p, injectIntoYaml(readFileSync(p, 'utf8'), 'runId: SOME-OTHER-RUN'), 'utf8');
    return 'duplicate runId key with a conflicting value, inside the parsed YAML body';
  },
});
cases.push({
  id: 'GN-03', fault: 'the workstream G1 status is stale',
  expect: /workstream G1 status/,
  mutate: (dir) => {
    const p = join(dir, 'workstream-proposal.json');
    const ws = readJson(p) as { g1: { status: string } };
    ws.g1.status = 'failed_second_rework';
    writeJson(p, ws);
    return 'g1.status set to a stale superseded value';
  },
});
cases.push({
  id: 'GN-04', fault: 'the candidate packet quotes a superseded run id and sample counts',
  expect: /packet runId matches/,
  mutate: (dir) => {
    const p = join(dir, 'candidate-packet.json');
    const pk = readJson(p) as { runId: string };
    pk.runId = 'P1-evidence-lineage-20261017T024553Z';
    writeJson(p, pk);
    return 'packet runId replaced with a superseded run';
  },
});
cases.push({
  id: 'GN-05', fault: 'a declared artifact path points into .staging-*',
  expect: /artifact path is safe|safe \(relative/,
  mutate: (dir) => {
    const p = join(dir, 'run.json');
    const run = readJson(p) as { artifacts: Array<{ path: string }>; artifactHashes: Array<{ path: string }> };
    const stale = `backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/.staging-${RUN_ID}/${run.artifacts[0]!.path}`;
    run.artifacts[0]!.path = stale;
    run.artifactHashes[0]!.path = stale;
    writeJson(p, run);
    return 'artifact 0 repointed at the staging directory';
  },
});
cases.push({
  id: 'GN-06', fault: 'invalid YAML indentation in the checkpoint',
  expect: /parseable YAML mapping/,
  mutate: (dir) => {
    const p = join(dir, 'checkpoint-proposal.md');
    writeFileSync(p, injectIntoYaml(readFileSync(p, 'utf8'), 'coverage:\n    overall: pass'), 'utf8');
    return 'an over-indented coverage mapping inside the parsed YAML body';
  },
});

/**
 * Insert text INSIDE the checkpoint's YAML document. Appending at end of file
 * would land outside the current-state block and never be parsed, which would
 * make the negative test pass for the wrong reason.
 */
function injectIntoYaml(text: string, extra: string): string {
  const begin = text.indexOf('<!-- CURRENT_STATE:BEGIN -->');
  const fence = text.indexOf('```', begin);
  const close = text.indexOf('```', fence + 3);
  return `${text.slice(0, close)}${extra}\n${text.slice(close)}`;
}

function runVerifier(dir: string): { exitCode: number | null; out: string } {
  const r = spawnSync('node', [TSX, join(HERE, 'dlv3-data-5-state-consistency.ts'), '--run-id', RUN_ID!, '--staged', dir], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  return { exitCode: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function main(): number {
  if (!existsSync(STAGED)) {
    process.stderr.write(`staged release not found: ${STAGED}\n`);
    return 2;
  }
  process.stdout.write('DLV3-DATA-121 governance fault injection (G1-R5-04)\n');
  process.stdout.write('===========================================\n');
  const results: Array<Record<string, unknown>> = [];
  let failed = 0;

  // Control: the unmodified release must PASS, otherwise nothing below means
  // anything.
  const ctrl = mkdtempSync(join(tmpdir(), 'dlv3-gov-ctrl-'));
  try {
    cpSync(STAGED, join(ctrl, 'release'), { recursive: true });
    const c = runVerifier(join(ctrl, 'release'));
    const ok = c.exitCode === 0;
    if (!ok) failed += 1;
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  GN-00 control: unmodified staged release passes\n`);
    results.push({ id: 'GN-00', fault: 'none (control)', exitCode: c.exitCode, expectedPattern: 'exit 0', rejected: !ok, pass: ok });
  } finally { rmSync(ctrl, { recursive: true, force: true }); }

  for (const c of cases) {
    const dir = mkdtempSync(join(tmpdir(), `dlv3-gov-${c.id}-`));
    try {
      const target = join(dir, 'release');
      cpSync(STAGED, target, { recursive: true });
      const injected = c.mutate(target);
      const v = runVerifier(target);
      const rejected = v.exitCode !== 0;
      // The rejection must name the injected fault, proving the intended
      // guard fired rather than an unrelated earlier one.
      const rightGuard = rejected && c.expect.test(v.out);
      const pass = rejected && rightGuard;
      if (!pass) failed += 1;
      process.stdout.write(`  ${pass ? 'PASS' : 'FAIL'}  ${c.id} ${c.fault}\n`);
      process.stdout.write(`        injected: ${injected}\n`);
      process.stdout.write(`        verifier exit=${v.exitCode} (expected non-zero) expectedGuard=${c.expect} matched=${rightGuard}\n`);
      results.push({ id: c.id, fault: c.fault, injected, exitCode: v.exitCode, expectedPattern: String(c.expect), rejected, rightGuard, pass });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  process.stdout.write('===========================================\n');
  const passed = results.filter((r) => r.pass === true).length;
  process.stdout.write(`  total=${results.length} passed=${passed} failed=${results.length - passed}\n`);
  const outPath = join(LOG_DIR, 'governance-negative-tests.json');
  mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(outPath, `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.governance-negative.v1',
    runId: RUN_ID, total: results.length, passed, failed: results.length - passed,
    results,
  }, null, 2)}\n`, 'utf8');
  process.stdout.write(`  wrote ${outPath}\n`);
  process.stdout.write(failed === 0 ? 'PASS: every injected governance fault is rejected by the production verifier\n' : `FAIL: ${failed} governance fault(s) not rejected\n`);
  return failed === 0 ? 0 : 1;
}

process.exit(main());
