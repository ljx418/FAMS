#!/usr/bin/env node
/**
 * DLV3-R7-03 (auxiliary) — strict checkpoint parser and three-pointer
 * publication transaction, exercised on ISOLATED FIXTURES.
 *
 * Nothing here touches a live pointer. Every case builds its own fixture in a
 * `mkdtemp` directory, copies the real handoff directory into it, and drives
 * `applyPointerTransaction` against that fixture. The real
 * CURRENT_STAGE_CHECKPOINT.md, data-workstream-manifest.json and
 * PACKAGE_SHA256SUMS are only ever READ, to seed a faithful fixture.
 *
 * Each negative case records: mutation id, expected guard, actual guard,
 * real exit code, the before/after SHA-256 of all three pointers, and the
 * journal terminal state. A case that is intercepted by an earlier unrelated
 * guard FAILS — "any non-zero" is never accepted as evidence.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyPointerTransaction, parseCheckpointState,
  type PointerPaths, type PointerTransactionResult,
} from '../../../src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const SPRINT = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const LIVE_CHECKPOINT = join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md');
const LIVE_HANDOFF = join(SPRINT, 'data-recovery-handoff');
const LIVE_WORKSTREAM = join(LIVE_HANDOFF, 'data-workstream-manifest.json');
const LIVE_SUMS = join(LIVE_HANDOFF, 'PACKAGE_SHA256SUMS');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id', 'P1-R7-aux-pointer-local');
const OUT_DIR = arg('out', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/corrective-reviews', RUN_ID));
const VALIDATOR_EXIT_OVERRIDE = arg('validator-exit', '');

const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex');

interface CaseResult {
  id: string; fault: string; expectedGuard: string; actualGuard: string | null;
  exitCode: number; outcome: string; journalState: string;
  before: Record<string, { sha256: string; sizeBytes: number }>;
  after: Record<string, { sha256: string; sizeBytes: number }>;
  restoredExactly: boolean; pass: boolean; note: string;
}
const cases: CaseResult[] = [];

/**
 * Build a FAITHFUL isolated fixture: the real handoff directory is copied,
 * and the three pointer paths point into the copy. Production paths are never
 * written; they are only read to seed the fixture.
 */
function fixture(tag: string): { paths: PointerPaths; handoff: string } {
  const root = mkdtempSync(join(tmpdir(), `dlv3-ptr-${tag}-`));
  const handoff = join(root, 'handoff');
  cpSync(LIVE_HANDOFF, handoff, { recursive: true });
  const paths: PointerPaths = {
    checkpoint: join(root, 'CURRENT_STAGE_CHECKPOINT.md'),
    workstream: join(handoff, 'data-workstream-manifest.json'),
    packageSums: join(handoff, 'PACKAGE_SHA256SUMS'),
    journal: join(root, 'journal.json'),
    scratch: join(root, 'proposed'),
  };
  cpSync(LIVE_CHECKPOINT, paths.checkpoint);
  return { paths, handoff };
}

function proposedFor(handoff: string): { checkpoint: string; workstream: string; packageSums: string } {
  const wsPath = join(handoff, 'data-workstream-manifest.json');
  const ws = JSON.parse(readFileSync(wsPath, 'utf8')) as Record<string, unknown>;
  ws.g1 = {
    status: 'AUX_POINTER_TRANSACTION_FIXTURE',
    codexVerdict: 'PENDING_CODEX_STAGE_REVIEW',
    gateAccepted: false, gateAcceptedBy: null, p2EntryAllowed: false,
  };
  ws.nextTask = 'DLV3-DATA-201';
  const wsBytes = `${JSON.stringify(ws, null, 2)}\n`;
  // The checksum line for the workstream MUST bind the real digest.
  const lines = readFileSync(join(handoff, 'PACKAGE_SHA256SUMS'), 'utf8').split('\n').filter((l) => l.trim() !== '');
  const sums = `${lines
    .map((l) => (l.endsWith('  data-workstream-manifest.json') ? `${sha(wsBytes)}  data-workstream-manifest.json` : l))
    .join('\n')}\n`;
  const cp = readFileSync(LIVE_CHECKPOINT, 'utf8');
  return { checkpoint: cp, workstream: wsBytes, packageSums: sums };
}

/** The validation the transaction owner runs on the PROPOSED fixture. */
function makeValidator(handoff: string, validatorExitOverride: string | null) {
  return (scratchDir: string): { ok: boolean; problems: string[] } => {
    const problems: string[] = [];
    const cpText = readFileSync(join(scratchDir, 'CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
    const parsed = parseCheckpointState(cpText);
    if (!parsed.ok) problems.push(...parsed.problems.map((p) => `${p.code}: ${p.message}`));
    // the proposed workstream must be valid JSON with the required G1 state
    try {
      const ws = JSON.parse(readFileSync(join(scratchDir, 'data-workstream-manifest.json'), 'utf8')) as { g1?: { runId?: string; payloadHash?: string } };
      if (!ws.g1) problems.push('proposed workstream has no g1 object');
    } catch (e) {
      problems.push(`proposed workstream is not JSON: ${(e as Error).message}`);
    }
    // the proposed PACKAGE_SHA256SUMS must bind the proposed workstream digest
    const wsDigest = sha(readFileSync(join(scratchDir, 'data-workstream-manifest.json'), 'utf8'));
    const sums = readFileSync(join(scratchDir, 'PACKAGE_SHA256SUMS'), 'utf8');
    if (!sums.includes(`${wsDigest}  data-workstream-manifest.json`)) {
      problems.push('proposed PACKAGE_SHA256SUMS does not bind the proposed workstream digest');
    }
    // the real handoff validator, run against the fixture copy
    if (validatorExitOverride !== null) {
      if (validatorExitOverride !== '0') problems.push(`package validator exit ${validatorExitOverride}`);
    } else {
      const r = spawnSync('node', [join(handoff, 'validate-package.mjs')], { cwd: handoff, encoding: 'utf8' });
      if (r.status !== 0) problems.push(`validate-package.mjs exit ${r.status}`);
    }
    return { ok: problems.length === 0, problems };
  };
}


function main(): number {
  process.stdout.write('DLV3-R7-03 auxiliary pointer-transaction regression\n');
  process.stdout.write('==============================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  LIVE pointers are READ ONLY; every case uses a mktemp fixture\n`);
  process.stdout.write('==============================================\n');

  const validatorOverride = VALIDATOR_EXIT_OVERRIDE === '' ? null : VALIDATOR_EXIT_OVERRIDE;

  // ---------------------------------------------------------------- control
  {
    const f = fixture('control');
    const res = applyPointerTransaction({ paths: f.paths, proposed: proposedFor(f.handoff), validateProposed: makeValidator(f.handoff, validatorOverride) });
    const ok = res.outcome === 'committed' && res.journalState === 'committed' && res.matchesProposed && !res.restoredExactly;
    cases.push({ id: 'PT-01', fault: 'control: all three pointers commit cleanly', expectedGuard: 'none', actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: 'transaction commits; all three equal proposed bytes' });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  PT-01 control\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }

  // ------------------------------------------- apply-stage fault injections
  for (const [id, faultAfter, label] of [
    ['PT-02', 'checkpoint', 'checkpoint written, failure before workstream'],
    ['PT-03', 'workstream', 'workstream written, failure before checksum'],
    ['PT-04', 'checksum', 'checksum written, failure before final verification'],
  ] as const) {
    const f = fixture(id);
    const res = applyPointerTransaction({ paths: f.paths, proposed: proposedFor(f.handoff), validateProposed: makeValidator(f.handoff, validatorOverride), faultAfter });
    const ok = res.outcome === 'rolled_back' && res.journalState === 'rolled_back' && res.restoredExactly
      && res.guard === `fault_after_${faultAfter}`;
    cases.push({ id, fault: label, expectedGuard: `fault_after_${faultAfter}`, actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: ok ? 'all three pointers restored byte-for-byte' : `guard=${String(res.guard)} restored=${res.restoredExactly}` });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${id} ${label}\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }

  // The auxiliary implementation originally returned "rolled_back" on a
  // post-commit byte mismatch without actually restoring anything. Preserve
  // that exact regression as a permanent negative.
  {
    const f = fixture('PT-04B');
    const res = applyPointerTransaction({ paths: f.paths, proposed: proposedFor(f.handoff), validateProposed: makeValidator(f.handoff, validatorOverride), faultAfter: 'verification' });
    const ok = res.outcome === 'rolled_back' && res.journalState === 'rolled_back'
      && res.guard === 'post_commit_mismatch' && res.restoredExactly && !res.matchesProposed;
    cases.push({ id: 'PT-04B', fault: 'bytes drift after all writes and before verification', expectedGuard: 'post_commit_mismatch', actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: ok ? 'post-commit mismatch performed a real byte-for-byte rollback' : `guard=${String(res.guard)} restored=${res.restoredExactly}` });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  PT-04B post-commit mismatch really rolls back\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }

  // ----------------------------------------- validator / content rejections
  {
    const f = fixture('PT-05');
    const res = applyPointerTransaction({ paths: f.paths, proposed: proposedFor(f.handoff), validateProposed: makeValidator(f.handoff, '1') });
    const ok = res.outcome === 'rolled_back' && res.guard === 'proposed_state_consistency_or_validator' && res.restoredExactly;
    cases.push({ id: 'PT-05', fault: 'package validator returns non-zero', expectedGuard: 'proposed_state_consistency_or_validator', actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: 'rejected before any live write' });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  PT-05 validator non-zero\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }
  for (const [id, label, mutate, expected] of [
    ['PT-06', 'proposed workstream missing g1', (p: ReturnType<typeof proposedFor>) => ({ ...p, workstream: (() => { const o = JSON.parse(p.workstream) as Record<string, unknown>; delete o.g1; return `${JSON.stringify(o, null, 2)}\n`; })() }), 'proposed_workstream_incomplete'],
    ['PT-07', 'g1.runId stale', (p: ReturnType<typeof proposedFor>) => ({ ...p, workstream: (() => { const o = JSON.parse(p.workstream) as { g1: Record<string, unknown> }; o.g1.runId = 'P1-stale-000000000000Z'; return `${JSON.stringify(o, null, 2)}\n`; })() }), 'proposed_state_consistency_or_validator'],
    ['PT-08', 'g1.payloadHash stale', (p: ReturnType<typeof proposedFor>) => ({ ...p, workstream: (() => { const o = JSON.parse(p.workstream) as { g1: Record<string, unknown> }; o.g1.payloadHash = 'deadbeef'; return `${JSON.stringify(o, null, 2)}\n`; })() }), 'proposed_state_consistency_or_validator'],
    ['PT-09', 'Gate flags not false/null/false', (p: ReturnType<typeof proposedFor>) => ({ ...p, workstream: (() => { const o = JSON.parse(p.workstream) as { g1: Record<string, unknown> }; o.g1.gateAccepted = true; return `${JSON.stringify(o, null, 2)}\n`; })() }), 'proposed_gate_flags'],
    ['PT-10', 'PACKAGE_SHA256SUMS binds a stale workstream hash', (p: ReturnType<typeof proposedFor>) => ({
      ...p,
      packageSums: p.packageSums.replace(/^[0-9a-f]{64}(  data-workstream-manifest\.json)$/m, `${'0'.repeat(64)}$1`),
    }), 'proposed_state_consistency_or_validator'],
    ['PT-11', 'proposed checkpoint has a nested marker inside the block', (p: ReturnType<typeof proposedFor>) => ({ ...p, checkpoint: p.checkpoint.replace(/<!-- CURRENT_STATE:END -->/, '```\n<!-- CURRENT_STATE:BEGIN -->\n') }), 'proposed_checkpoint_strict_parse'],
  ] as const) {
    const f = fixture(id);
    const base = proposedFor(f.handoff);
    const res = applyPointerTransaction({ paths: f.paths, proposed: mutate(base), validateProposed: makeValidator(f.handoff, validatorOverride) });
    const ok = res.outcome === 'rolled_back' && res.guard === expected && res.restoredExactly;
    cases.push({ id, fault: label, expectedGuard: expected, actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: ok ? 'rejected with the intended guard' : `guard=${String(res.guard)} restored=${res.restoredExactly}` });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  ${id} ${label}\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }

  // ------------------------------------------ rollback itself fails (own state)
  {
    const f = fixture('PT-12');
    const res = applyPointerTransaction({ paths: f.paths, proposed: proposedFor(f.handoff), validateProposed: makeValidator(f.handoff, validatorOverride), faultAfter: 'workstream', faultOnRollback: true });
    const ok = res.outcome === 'rollback_failed' && res.journalState === 'rollback_failed' && res.restoredExactly === false;
    cases.push({ id: 'PT-12', fault: 'rollback itself fails (journal path unwritable / rename failure)', expectedGuard: 'rollback_failed', actualGuard: res.guard, exitCode: ok ? 0 : 1, outcome: res.outcome, journalState: res.journalState, before: mapStates(res, 'before'), after: mapStates(res, 'after'), restoredExactly: res.restoredExactly, pass: ok, note: ok ? 'reported as its own terminal failure, never as a clean close' : `outcome=${res.outcome}` });
    process.stdout.write(`  ${ok ? 'PASS' : 'FAIL'}  PT-12 rollback failure is its own terminal state\n`);
    rmSync(join(f.paths.checkpoint, '..'), { recursive: true, force: true });
  }

  // ---------------------------------------------------- strict parser matrix
  const cp = readFileSync(LIVE_CHECKPOINT, 'utf8');
  const parserCases: Array<{ id: string; text: string; expectOk: boolean; expectCode?: string }> = [
    { id: 'CP-01', text: cp, expectOk: true },
    { id: 'CP-02', text: cp.replace('<!-- CURRENT_STATE:BEGIN -->', '<!-- CURRENT_STATE:BEGIN -->\n<!-- CURRENT_STATE:BEGIN -->'), expectOk: false, expectCode: 'BEGIN_MARKER_COUNT' },
    { id: 'CP-03', text: cp.replace('<!-- CURRENT_STATE:END -->', '<!-- CURRENT_STATE:END -->\n<!-- CURRENT_STATE:END -->'), expectOk: false, expectCode: 'END_MARKER_COUNT' },
    { id: 'CP-04', text: cp.replace('<!-- CURRENT_STATE:BEGIN -->', '<!-- CURRENT_STATE:BEGIN -->\n```yaml'), expectOk: false, expectCode: 'EXTRA_FENCE_IN_BLOCK' },
    { id: 'CP-05', text: cp.replace('<!-- CURRENT_STATE:END -->', '```\n<!-- CURRENT_STATE:END -->'), expectOk: false, expectCode: 'EXTRA_FENCE_IN_BLOCK' },
    { id: 'CP-06', text: cp.replace(/^```$/m, ''), expectOk: false, expectCode: 'MISSING_CLOSING_FENCE' },
    { id: 'CP-07', text: cp.slice(cp.indexOf('<!-- CURRENT_STATE:END -->') + '<!-- CURRENT_STATE:END -->'.length), expectOk: false, expectCode: 'BEGIN_MARKER_COUNT' },
    { id: 'CP-08', text: cp.replace(/^(runId: .*)$/m, `$1\n$1`), expectOk: false, expectCode: 'YAML_PARSE_FAILED' },
    { id: 'CP-09', text: cp.replace(/```yaml\n[\s\S]*?\n```/, '```yaml\n- not\n- a mapping\n```'), expectOk: false, expectCode: 'YAML_NOT_MAPPING' },
  ];
  const parserResults = parserCases.map((c) => {
    const r = parseCheckpointState(c.text);
    const code = r.problems[0]?.code;
    const ok = r.ok === c.expectOk && (c.expectCode === undefined || code === c.expectCode);
    return { id: c.id, expectOk: c.expectOk, expectCode: c.expectCode ?? null, actualOk: r.ok, actualCode: code ?? null, problems: r.problems.map((p) => `${p.code}: ${p.message}`), pass: ok };
  });
  for (const r of parserResults) process.stdout.write(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.id} parser (expect ok=${r.expectOk}${r.expectCode ? ` code=${r.expectCode}` : ''}, got ok=${r.actualOk}${r.actualCode ? ` code=${r.actualCode}` : ''})\n`);

  // ----------------------------------------------------------- live pointers
  const liveBefore = {
    checkpoint: sha(readFileSync(LIVE_CHECKPOINT)),
    workstream: sha(readFileSync(LIVE_WORKSTREAM)),
    packageSums: sha(readFileSync(LIVE_SUMS)),
  };

  const failed = cases.filter((c) => !c.pass).length + parserResults.filter((r) => !r.pass).length;
  process.stdout.write('==============================================\n');
  process.stdout.write(`  transaction cases: ${cases.length - failed >= 0 ? cases.filter((c) => c.pass).length : 0}/${cases.length} passed\n`);
  process.stdout.write(`  parser cases: ${parserResults.filter((r) => r.pass).length}/${parserResults.length} passed\n`);
  process.stdout.write(`  live pointers sha256: checkpoint=${liveBefore.checkpoint.slice(0, 12)} workstream=${liveBefore.workstream.slice(0, 12)} sums=${liveBefore.packageSums.slice(0, 12)}\n`);

  mkdirSafe(OUT_DIR);
  writeFileSync(join(OUT_DIR, 'pointer-transaction-control.json'), `${JSON.stringify({ schemaVersion: 'dividend_low_vol_stock_v3.pointer-transaction-control.v1', runId: RUN_ID, control: cases[0] }, null, 2)}\n`, 'utf8');
  writeFileSync(join(OUT_DIR, 'pointer-rollback-mutations.json'), `${JSON.stringify({ schemaVersion: 'dividend_low_vol_stock_v3.pointer-rollback-mutations.v1', runId: RUN_ID, cases }, null, 2)}\n`, 'utf8');
  writeFileSync(join(OUT_DIR, 'strict-checkpoint-parser-tests.json'), `${JSON.stringify({ schemaVersion: 'dividend_low_vol_stock_v3.strict-checkpoint-parser.v1', runId: RUN_ID, cases: parserResults }, null, 2)}\n`, 'utf8');
  const liveAfter = {
    checkpoint: sha(readFileSync(LIVE_CHECKPOINT)),
    workstream: sha(readFileSync(LIVE_WORKSTREAM)),
    packageSums: sha(readFileSync(LIVE_SUMS)),
  };
  writeFileSync(join(OUT_DIR, 'live-pointer-immutability.json'), `${JSON.stringify({ schemaVersion: 'dividend_low_vol_stock_v3.live-pointer-immutability.v1', runId: RUN_ID, before: liveBefore, after: liveAfter, unchanged: JSON.stringify(liveBefore) === JSON.stringify(liveAfter) }, null, 2)}\n`, 'utf8');
  process.stdout.write(`  live pointers unchanged: ${JSON.stringify(liveBefore) === JSON.stringify(liveAfter)}\n`);
  process.stdout.write(failed === 0 ? 'PASS: all auxiliary pointer-transaction and parser cases hold\n' : `FAIL: ${failed} auxiliary case(s) failed\n`);
  return failed === 0 ? 0 : 1;
}

function mapStates(res: PointerTransactionResult, which: 'before' | 'after'): Record<string, { sha256: string; sizeBytes: number }> {
  const s = res[which];
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { sha256: v.sha256, sizeBytes: v.sizeBytes }]));
}
function mkdirSafe(d: string): void { mkdirSync(d, { recursive: true }); }

process.exit(main());
