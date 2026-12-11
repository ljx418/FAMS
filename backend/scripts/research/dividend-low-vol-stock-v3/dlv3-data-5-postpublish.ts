#!/usr/bin/env node
/**
 * DLV3-DATA-121 / G1-R7 — read-only post-publication verifier.
 *
 * One structured collector owns the complete check ledger. required/passed/
 * failed/skipped are derived from checks[], never typed by hand. The same CLI
 * is used by the pre-seal isolated composition and by real post-publication
 * verification. All writes go to an external log directory.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCheckpointState, sha256Of } from '../../../src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.js';
import { verifySourceChecksums } from '../../../src/research/dividend-low-vol-stock-v3/data/source-checksum-verifier.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT_DEFAULT = join(BACKEND_ROOT, '..');
const RUNS_ROOT_DEFAULT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const AUDIT_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
const SPRINT = join(REPO_ROOT_DEFAULT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const HANDOFF_DEFAULT = join(SPRINT, 'data-recovery-handoff');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const HERE = dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id');
const RUNS_ROOT = arg('runs-root', RUNS_ROOT_DEFAULT);
const FINAL = arg('dir', join(RUNS_ROOT, RUN_ID || ''));
const STAGING = arg('staging', join(RUNS_ROOT, `.staging-${RUN_ID}`));
const CHECKPOINT = arg('checkpoint', join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md'));
const HANDOFF = arg('handoff-root', HANDOFF_DEFAULT);
const WORKSTREAM = arg('workstream', join(HANDOFF, 'data-workstream-manifest.json'));
const PACKAGE_SUMS = arg('package-sums', join(HANDOFF, 'PACKAGE_SHA256SUMS'));
const RECEIPT = arg('receipt', join(AUDIT_ROOT, 'publish-receipts', `${RUN_ID || 'unknown'}.json`));
const LOG_DIR = arg('log-dir', join(AUDIT_ROOT, 'postpublish', RUN_ID || 'unknown'));
const REPO_ROOT = arg('repo-root', REPO_ROOT_DEFAULT);

interface TreeEntry { path: string; sizeBytes: number; sha256: string }
interface CheckResult {
  id: string;
  verdict: 'pass' | 'fail';
  observed: Record<string, unknown>;
  expected: Record<string, unknown>;
}

const shaFile = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

function snapshot(dir: string): TreeEntry[] {
  const out: TreeEntry[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const abs = join(current, name);
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else out.push({ path: relative(dir, abs).split(/[\\/]/).join('/'), sizeBytes: st.size, sha256: shaFile(abs) });
    }
  };
  walk(dir);
  return out;
}

function treeDigest(entries: TreeEntry[]): string {
  return sha256Of(entries.map((e) => `${e.path}\n${e.sha256}\n${e.sizeBytes}\n`).join(''));
}

function command(commandName: string, args: string[], cwd = BACKEND_ROOT): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(commandName, args, { cwd, encoding: 'utf8' });
  return { status: r.status ?? 127, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  const checks: CheckResult[] = [];
  const add = (id: string, pass: boolean, observed: Record<string, unknown>, expected: Record<string, unknown>): void => {
    checks.push({ id, verdict: pass ? 'pass' : 'fail', observed, expected });
    process.stdout.write(`  ${pass ? 'PASS' : 'FAIL'}  ${id}\n`);
  };
  const safe = (id: string, fn: () => void): void => {
    try { fn(); } catch (e) { add(id, false, { error: (e as Error).message }, { error: null }); }
  };

  process.stdout.write('DLV3-FINAL structured read-only post-publication verification\n');
  process.stdout.write(`  runId=${RUN_ID}\n  directoryRole=final\n`);

  add('PP-01-final-exists', existsSync(FINAL), { role: 'final', exists: existsSync(FINAL) }, { exists: true });
  add('PP-02-staging-absent', !existsSync(STAGING), { role: 'staging', exists: existsSync(STAGING) }, { exists: false });

  let before: TreeEntry[] = [];
  if (existsSync(FINAL)) safe('PP-03-tree-snapshot-readable', () => {
    before = snapshot(FINAL);
    add('PP-03-tree-snapshot-readable', true, { fileCount: before.length, treeDigest: treeDigest(before) }, { fileCountGreaterThan: 0 });
  });
  else add('PP-03-tree-snapshot-readable', false, { reason: 'final directory absent' }, { fileCountGreaterThan: 0 });

  let receipt: Record<string, unknown> = {};
  safe('PP-04-durable-receipt', () => {
    if (!existsSync(RECEIPT)) throw new Error('mandatory pre-rename receipt is missing');
    receipt = JSON.parse(readFileSync(RECEIPT, 'utf8')) as Record<string, unknown>;
    const pass = receipt.schemaVersion === 'dividend_low_vol_stock_v3.pre-rename-receipt.v2' && receipt.runId === RUN_ID;
    add('PP-04-durable-receipt', pass,
      { exists: true, schemaVersion: receipt.schemaVersion ?? null, runId: receipt.runId ?? null },
      { exists: true, schemaVersion: 'dividend_low_vol_stock_v3.pre-rename-receipt.v2', runId: RUN_ID });
  });

  safe('PP-05-rename-tree-identity', () => {
    const observedDigest = treeDigest(before);
    add('PP-05-rename-tree-identity', receipt.stagedTreeDigest === observedDigest && receipt.stagedFileCount === before.length,
      { receiptDigest: receipt.stagedTreeDigest ?? null, finalDigest: observedDigest, receiptFileCount: receipt.stagedFileCount ?? null, finalFileCount: before.length },
      { digestsEqual: true, fileCountsEqual: true });
  });
  safe('PP-06-run-json-identity', () => {
    const actual = shaFile(join(FINAL, 'run.json'));
    add('PP-06-run-json-identity', receipt.runJsonSha256 === actual,
      { receiptSha256: receipt.runJsonSha256 ?? null, finalSha256: actual }, { equal: true });
  });
  safe('PP-07-source-surface-identity', () => {
    const actual = shaFile(join(FINAL, 'SOURCES_SHA256SUMS'));
    add('PP-07-source-surface-identity', receipt.sourceSurfaceHash === actual,
      { receiptSha256: receipt.sourceSurfaceHash ?? null, finalManifestSha256: actual }, { equal: true });
  });

  safe('PP-08-artifact-exact-set', () => {
    const r = command('node', [TSX, join(HERE, 'dlv3-data-5-verify-artifacts.ts'), '--json', '--run-id', RUN_ID, '--dir', FINAL]);
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(r.stdout) as Record<string, unknown>; } catch { parsed = { parseError: true }; }
    const pass = r.status === 0 && Array.isArray(parsed.problems) && parsed.problems.length === 0;
    add('PP-08-artifact-exact-set', pass,
      { exitCode: r.status, declaredCount: parsed.declaredCount ?? null, requiredCount: parsed.requiredCount ?? null, problems: parsed.problems ?? ['unparseable output'] },
      { exitCode: 0, declaredCount: 11, requiredCount: 11, problems: [] });
  });
  safe('PP-09-payload-binding', () => {
    const r = command('node', [TSX, join(HERE, 'dlv3-data-5-verify-payload.ts'), '--run-id', RUN_ID, '--staged', FINAL]);
    add('PP-09-payload-binding', r.status === 0,
      { exitCode: r.status, outputSha256: sha256Of(`${r.stdout}${r.stderr}`) }, { exitCode: 0 });
  });
  safe('PP-10-candidate-checksums', () => {
    const r = command('sha256sum', ['-c', 'SHA256SUMS'], FINAL);
    add('PP-10-candidate-checksums', r.status === 0,
      { exitCode: r.status, outputSha256: sha256Of(`${r.stdout}${r.stderr}`) }, { exitCode: 0 });
  });
  safe('PP-11-source-checksums', () => {
    const result = verifySourceChecksums({
      manifestPath: join(FINAL, 'SOURCES_SHA256SUMS'), runId: RUN_ID,
      repoRoot: REPO_ROOT, candidateRoot: FINAL,
    });
    add('PP-11-source-checksums', result.pass,
      { ...result }, { pass: true, missing: [], mismatched: [], problems: [] });
  });
  safe('PP-12-strict-state-consistency', () => {
    const r = command('node', [TSX, join(HERE, 'dlv3-data-5-state-consistency.ts'), '--run-id', RUN_ID, '--staged', FINAL,
      '--checkpoint', CHECKPOINT, '--workstream', WORKSTREAM]);
    add('PP-12-strict-state-consistency', r.status === 0,
      { exitCode: r.status, outputSha256: sha256Of(`${r.stdout}${r.stderr}`) }, { exitCode: 0 });
  });

  safe('PP-13-pointer-identity', () => {
    const parsedCp = parseCheckpointState(readFileSync(CHECKPOINT, 'utf8'));
    const cp = parsedCp.value ?? {};
    const ws = JSON.parse(readFileSync(WORKSTREAM, 'utf8')) as Record<string, unknown>;
    const candidate = (ws.candidate as Record<string, unknown> | undefined) ?? {};
    const g1 = (ws.g1 as Record<string, unknown> | undefined) ?? {};
    const pass = parsedCp.ok && cp.runId === RUN_ID && ws.runId === RUN_ID && candidate.runId === RUN_ID
      && cp.gateAccepted === false && cp.gateAcceptedBy === null && cp.p2EntryAllowed === false
      && g1.gateAccepted === false && g1.gateAcceptedBy === null && g1.p2EntryAllowed === false;
    add('PP-13-pointer-identity', pass, {
      checkpointParsed: parsedCp.ok, checkpointRunId: cp.runId ?? null, workstreamRunId: ws.runId ?? null,
      candidateRunId: candidate.runId ?? null,
      checkpointFlags: [cp.gateAccepted ?? null, cp.gateAcceptedBy ?? null, cp.p2EntryAllowed ?? null],
      workstreamG1Flags: [g1.gateAccepted ?? null, g1.gateAcceptedBy ?? null, g1.p2EntryAllowed ?? null],
    }, { runId: RUN_ID, gateFlags: [false, null, false] });
  });

  safe('PP-14-handoff-checksums', () => {
    const r = command('sha256sum', ['-c', basename(PACKAGE_SUMS)], HANDOFF);
    add('PP-14-handoff-checksums', r.status === 0,
      { exitCode: r.status, outputSha256: sha256Of(`${r.stdout}${r.stderr}`) }, { exitCode: 0 });
  });
  safe('PP-15-handoff-validator', () => {
    const r = command('node', [join(HANDOFF, 'validate-package.mjs')], HANDOFF);
    add('PP-15-handoff-validator', r.status === 0,
      { exitCode: r.status, outputSha256: sha256Of(`${r.stdout}${r.stderr}`) }, { exitCode: 0 });
  });
  safe('PP-16-candidate-gate-lock', () => {
    const rel = JSON.parse(readFileSync(join(FINAL, 'release-metadata.json'), 'utf8')) as Record<string, unknown>;
    const governance = (rel.governance as Record<string, unknown> | undefined) ?? {};
    const pass = rel.gateAccepted === false && rel.gateAcceptedBy === null && rel.p2EntryAllowed === false
      && governance.nextTask === 'DLV3-DATA-201';
    add('PP-16-candidate-gate-lock', pass,
      { flags: [rel.gateAccepted ?? null, rel.gateAcceptedBy ?? null, rel.p2EntryAllowed ?? null], nextTask: governance.nextTask ?? null },
      { flags: [false, null, false], nextTask: 'DLV3-DATA-201' });
  });

  safe('PP-17-read-only-tree', () => {
    const after = snapshot(FINAL);
    add('PP-17-read-only-tree', JSON.stringify(before) === JSON.stringify(after),
      { beforeDigest: treeDigest(before), afterDigest: treeDigest(after), beforeFiles: before.length, afterFiles: after.length },
      { unchanged: true });
  });

  const ids = checks.map((c) => c.id);
  const unique = new Set(ids);
  add('PP-18-ledger-integrity', unique.size === ids.length && checks.every((c) => c.verdict === 'pass' || c.verdict === 'fail'),
    { checkCountBeforeLedgerCheck: ids.length, uniqueIds: unique.size }, { uniqueIds: ids.length, allowedVerdicts: ['pass', 'fail'] });

  const required = checks.length;
  const passed = checks.filter((c) => c.verdict === 'pass').length;
  const failed = checks.filter((c) => c.verdict === 'fail').length;
  const skipped = 0;
  const report = {
    schemaVersion: 'dividend_low_vol_stock_v3.postpublish.v2',
    runId: RUN_ID,
    required, passed, failed, skipped, checks,
    fileCount: before.length,
    treeDigest: before.length > 0 ? treeDigest(before) : null,
    overall: failed === 0 && skipped === 0 && required === checks.length ? 'pass' : 'fail',
  };
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    writeFileSync(join(LOG_DIR, 'postpublish-result.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (e) {
    process.stderr.write(`FAIL: could not write external postpublish report: ${(e as Error).message}\n`);
    return 1;
  }

  process.stdout.write(`  required=${required} passed=${passed} failed=${failed} skipped=${skipped}\n`);
  process.stdout.write('  report=postpublish-result.json (external audit directory)\n');
  process.stdout.write(report.overall === 'pass'
    ? 'PASS: published candidate, pointers, source surface and evidence ledger verify without mutation\n'
    : 'FAIL: one or more required post-publication checks failed\n');
  return report.overall === 'pass' ? 0 : 1;
}

process.exit(main());
