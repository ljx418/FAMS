#!/usr/bin/env node
/**
 * G1-R7 isolated full publication composition and negative regression.
 *
 * This script never writes the real runs/ directory or live governance
 * pointers. It copies an immutable candidate into mktemp, reseals only the
 * copy's source checksum list against the current code surface, invokes the
 * real publisher in isolated composition mode, then invokes the exact same
 * postpublish CLI used in production. It also reproduces the historical false
 * greens through the real guards.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeCodeHash, computeCodeSurface } from '../../../src/research/dividend-low-vol-stock-v3/data/hashing.js';
import { sha256Of } from '../../../src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.js';
import {
  canonicalCandidatePrefix,
  resolveSourceChecksumEntry,
} from '../../../src/research/dividend-low-vol-stock-v3/data/source-checksum-verifier.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const SPRINT = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const HANDOFF = join(SPRINT, 'data-recovery-handoff');
const RUNS = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const HERE = dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', 'P1-completion-20261018T023946Z');
const SOURCE = arg('source', join(RUNS, RUN_ID));
const OUT = arg('out', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/corrective-reviews', `P1-R7-codex-${Date.now()}`));

interface ExecResult { status: number; stdout: string; stderr: string }
interface MutationResult { id: string; expectedGuard: string; exitCode: number; guardMatched: boolean; pass: boolean; outputSha256: string }

const shaFile = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
function run(command: string, args: string[], cwd = BACKEND_ROOT): ExecResult {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return { status: r.status ?? 127, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
}

function resealSourceList(staged: string): { entries: number; sourceSurfaceHash: string } {
  const sourcePath = join(staged, 'SOURCES_SHA256SUMS');
  const entries = new Map<string, string>();
  for (const line of readFileSync(sourcePath, 'utf8').split('\n').filter(Boolean)) {
    const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!m) throw new Error(`invalid source checksum line: ${line}`);
    entries.set(m[2]!, m[1]!);
  }
  for (const rel of computeCodeSurface()) entries.set(rel, '');
  const rendered: string[] = [];
  for (const rel of [...entries.keys()].sort()) {
    const resolved = resolveSourceChecksumEntry({ path: rel, runId: RUN_ID, repoRoot: REPO_ROOT, candidateRoot: staged });
    if (resolved.problem !== null || resolved.absolutePath === null) throw new Error(resolved.problem ?? `source checksum path cannot be resolved: ${rel}`);
    const abs = resolved.absolutePath;
    if (!existsSync(abs)) throw new Error(`source checksum input is missing: ${rel}`);
    rendered.push(`${shaFile(abs)}  ${rel}`);
  }
  // Layer B canonicalises checksum manifests by the complete checksum line.
  // Use the identical ordering here so an isolated composition proves the
  // exact staged bytes instead of producing an equivalent-but-different file.
  writeFileSync(sourcePath, `${rendered.sort().join('\n')}\n`, 'utf8');
  return { entries: rendered.length, sourceSurfaceHash: shaFile(sourcePath) };
}

function fixture(root: string, tag: string): {
  runs: string; staged: string; final: string; handoff: string; checkpoint: string;
  preflight: string; receipt: string; journal: string; guardProof: string; logDir: string;
} {
  const base = join(root, tag);
  const runs = join(base, 'runs');
  const staged = join(runs, `.staging-${RUN_ID}`);
  const final = join(runs, RUN_ID);
  const handoff = join(base, 'handoff');
  mkdirSync(runs, { recursive: true });
  cpSync(SOURCE, staged, { recursive: true });
  resealSourceList(staged);
  cpSync(HANDOFF, handoff, { recursive: true });
  const checkpoint = join(base, 'CURRENT_STAGE_CHECKPOINT.md');
  copyFileSync(join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md'), checkpoint);
  const preflight = join(base, 'preflight-result.json');
  copyFileSync(join(staged, 'preflight-result.json'), preflight);
  return {
    runs, staged, final, handoff, checkpoint, preflight,
    receipt: join(base, 'pre-rename-receipt.json'),
    journal: join(base, 'pointer-journal.json'),
    guardProof: join(base, 'publish-guard-proof.json'),
    logDir: join(base, 'postpublish'),
  };
}

function publishArgs(f: ReturnType<typeof fixture>, extras: string[] = []): string[] {
  return [TSX, join(HERE, 'dlv3-data-5-publish.ts'), '--run-id', RUN_ID,
    '--runs-root', f.runs, '--staged', f.staged, '--final', f.final, '--preflight', f.preflight,
    '--checkpoint', f.checkpoint, '--handoff-root', f.handoff,
    '--workstream', join(f.handoff, 'data-workstream-manifest.json'),
    '--package-sums', join(f.handoff, 'PACKAGE_SHA256SUMS'),
    '--receipt', f.receipt, '--journal', f.journal, '--guard-proof', f.guardProof,
    '--repo-root', REPO_ROOT, ...extras];
}

function postpublishArgs(f: ReturnType<typeof fixture>, extras: string[] = []): string[] {
  return [TSX, join(HERE, 'dlv3-data-5-postpublish.ts'), '--run-id', RUN_ID,
    '--runs-root', f.runs, '--dir', f.final, '--staging', f.staged,
    '--checkpoint', f.checkpoint, '--handoff-root', f.handoff,
    '--workstream', join(f.handoff, 'data-workstream-manifest.json'),
    '--package-sums', join(f.handoff, 'PACKAGE_SHA256SUMS'), '--receipt', f.receipt,
    '--log-dir', f.logDir, ...extras, '--repo-root', REPO_ROOT];
}

function copySourceTree(sourceSums: string, targetRoot: string): void {
  const candidatePrefix = canonicalCandidatePrefix(RUN_ID);
  for (const line of readFileSync(sourceSums, 'utf8').split('\n').filter(Boolean)) {
    const m = /^[0-9a-f]{64}  (.+)$/.exec(line);
    if (!m) throw new Error(`invalid source checksum line: ${line}`);
    const rel = m[1]!;
    if (rel.startsWith(candidatePrefix)) continue;
    const source = resolve(REPO_ROOT, rel);
    const target = resolve(targetRoot, rel);
    mkdirSync(dirname(target), { recursive: true });
    // A real copy is intentional. A hard link would allow a concurrent
    // in-place write in the working tree to mutate this supposedly isolated
    // source fixture and turn the restore proof into a false failure.
    copyFileSync(source, target);
  }
}

function sealPackage(out: string): void {
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const abs = join(current, name);
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else if (relative(out, abs).split(/[\\/]/).join('/') !== 'SHA256SUMS') files.push(abs);
    }
  };
  walk(out);
  const lines = files.map((p) => `${shaFile(p)}  ${relative(out, p).split(/[\\/]/).join('/')}`).sort();
  writeFileSync(join(out, 'SHA256SUMS'), `${lines.join('\n')}\n`, 'utf8');
}

function main(): number {
  if (!existsSync(SOURCE)) { process.stderr.write(`source candidate missing: ${SOURCE}\n`); return 2; }
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'dlv3-r7-composition-'));
  const codeBefore = computeCodeHash();
  const liveBefore = {
    checkpoint: shaFile(join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md')),
    workstream: shaFile(join(HANDOFF, 'data-workstream-manifest.json')),
    packageSums: shaFile(join(HANDOFF, 'PACKAGE_SHA256SUMS')),
    formalCandidate: shaFile(join(SOURCE, 'SHA256SUMS')),
  };
  const mutations: MutationResult[] = [];
  try {
    const control = fixture(tmp, 'control');
    const publish = run('node', publishArgs(control, ['--composition-mode']));
    writeFileSync(join(OUT, 'publish-composition.log'), `${publish.stdout}${publish.stderr}`, 'utf8');
    if (publish.status !== 0) throw new Error(`isolated publisher failed: ${publish.status}`);
    const post = run('node', postpublishArgs(control));
    writeFileSync(join(OUT, 'postpublish-composition.log'), `${post.stdout}${post.stderr}`, 'utf8');
    const postResultPath = join(control.logDir, 'postpublish-result.json');
    if (post.status !== 0 || !existsSync(postResultPath)) throw new Error(`isolated postpublish failed: ${post.status}`);
    const postResult = JSON.parse(readFileSync(postResultPath, 'utf8')) as Record<string, unknown>;
    const receipt = JSON.parse(readFileSync(control.receipt, 'utf8')) as Record<string, unknown>;
    const proof = {
      schemaVersion: 'dividend_low_vol_stock_v3.publication-composition.v1',
      runId: RUN_ID,
      stagedTreeDigest: receipt.stagedTreeDigest,
      sourceSurfaceHash: receipt.sourceSurfaceHash,
      postpublishOverall: postResult.overall,
      postpublishRequired: postResult.required,
      postpublishPassed: postResult.passed,
      postpublishFailed: postResult.failed,
      postpublishSkipped: postResult.skipped,
      overall: postResult.overall === 'pass' && postResult.failed === 0 && postResult.skipped === 0 ? 'pass' : 'fail',
    };
    const proofPath = join(OUT, 'publication-composition-proof.json');
    writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    copyFileSync(postResultPath, join(OUT, 'postpublish-composition-result.json'));
    copyFileSync(control.guardProof, join(OUT, 'publish-guard-proof.json'));
    copyFileSync(control.receipt, join(OUT, 'pre-rename-receipt-proof.json'));
    copyFileSync(control.journal, join(OUT, 'pointer-transaction-proof.json'));

    const runMutation = (id: string, expected: RegExp, prepare: (f: ReturnType<typeof fixture>) => { args?: string[]; command?: 'publish' | 'postpublish' }): void => {
      const f = fixture(tmp, id);
      const p = prepare(f);
      const r = p.command === 'postpublish'
        ? run('node', postpublishArgs(f, p.args ?? []))
        : run('node', publishArgs(f, p.args ?? []));
      const text = `${r.stdout}${r.stderr}`;
      const matched = expected.test(text);
      mutations.push({ id, expectedGuard: String(expected), exitCode: r.status, guardMatched: matched, pass: r.status !== 0 && matched, outputSha256: sha256Of(text) });
      writeFileSync(join(OUT, `${id}.log`), text, 'utf8');
    };

    runMutation('PUB-NEG-01-missing-composition-proof', /PG-10-bound-composition-proof/, () => ({ args: [] }));
    runMutation('PUB-NEG-02-artifact-literal-true-regression', /PG-05-artifact-exact-set/, (f) => {
      const p = join(f.staged, 'run.json');
      const runJson = JSON.parse(readFileSync(p, 'utf8')) as { artifactCount: number };
      runJson.artifactCount = 999;
      writeFileSync(p, `${JSON.stringify(runJson, null, 2)}\n`, 'utf8');
      return { args: ['--composition-proof', proofPath] };
    });
    runMutation('PUB-NEG-03-stale-tree-proof', /PG-10-bound-composition-proof/, () => {
      const bad = { ...proof, stagedTreeDigest: '0'.repeat(64) };
      const p = join(tmp, 'bad-tree-proof.json'); writeFileSync(p, `${JSON.stringify(bad, null, 2)}\n`);
      return { args: ['--composition-proof', p] };
    });
    runMutation('PUB-NEG-04-stale-source-proof', /PG-10-bound-composition-proof/, () => {
      const bad = { ...proof, sourceSurfaceHash: 'f'.repeat(64) };
      const p = join(tmp, 'bad-source-proof.json'); writeFileSync(p, `${JSON.stringify(bad, null, 2)}\n`);
      return { args: ['--composition-proof', p] };
    });
    runMutation('PUB-NEG-05-staged-source-byte-drift', /PG-09-source-checksums/, (f) => {
      const name = 'READINESS_REVIEW.md';
      const target = join(f.staged, name);
      writeFileSync(target, Buffer.concat([readFileSync(target), Buffer.from(' ')]));
      const sums = join(f.staged, 'SHA256SUMS');
      const lines = readFileSync(sums, 'utf8').split('\n').filter(Boolean).map((line) =>
        line.endsWith(`  ${name}`) ? `${shaFile(target)}  ${name}` : line);
      writeFileSync(sums, `${lines.join('\n')}\n`, 'utf8');
      return { args: ['--composition-proof', proofPath] };
    });

    // Postpublish receipt negatives operate on copies of the already published
    // isolated final; they never need or touch a real candidate.
    const missingReceipt = { ...control, receipt: join(tmp, 'missing-receipt.json'), logDir: join(tmp, 'post-missing-receipt') };
    const miss = run('node', postpublishArgs(missingReceipt));
    const missText = `${miss.stdout}${miss.stderr}`;
    mutations.push({ id: 'POST-NEG-01-missing-receipt', expectedGuard: '/PP-04-durable-receipt/', exitCode: miss.status, guardMatched: /FAIL  PP-04-durable-receipt/.test(missText), pass: miss.status !== 0 && /FAIL  PP-04-durable-receipt/.test(missText), outputSha256: sha256Of(missText) });
    writeFileSync(join(OUT, 'POST-NEG-01-missing-receipt.log'), missText);

    const staleReceiptPath = join(tmp, 'stale-receipt.json');
    writeFileSync(staleReceiptPath, `${JSON.stringify({ ...receipt, stagedTreeDigest: '0'.repeat(64) }, null, 2)}\n`);
    const staleReceipt = { ...control, receipt: staleReceiptPath, logDir: join(tmp, 'post-stale-receipt') };
    const stale = run('node', postpublishArgs(staleReceipt));
    const staleText = `${stale.stdout}${stale.stderr}`;
    mutations.push({ id: 'POST-NEG-02-stale-receipt', expectedGuard: '/PP-05-rename-tree-identity/', exitCode: stale.status, guardMatched: /FAIL  PP-05-rename-tree-identity/.test(staleText), pass: stale.status !== 0 && /FAIL  PP-05-rename-tree-identity/.test(staleText), outputSha256: sha256Of(staleText) });
    writeFileSync(join(OUT, 'POST-NEG-02-stale-receipt.log'), staleText);

    // Exact historical source-freeze regression without editing the real repo:
    // Copy the sealed source universe into a temp root, mutate one byte in the
    // copy, require PP-11 to fail, then restore and require the same production
    // verifier to pass. The copy is isolated from concurrent working-tree
    // writes by other tasks.
    const tempRepo = join(tmp, 'source-drift-repo');
    copySourceTree(join(control.final, 'SOURCES_SHA256SUMS'), tempRepo);
    const relPost = 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-5-postpublish.ts';
    const tempPost = join(tempRepo, relPost);
    const original = readFileSync(tempPost);
    writeFileSync(tempPost, Buffer.concat([original, Buffer.from(' ')]));
    const driftLog = join(tmp, 'post-source-drift');
    const drift = run('node', postpublishArgs({ ...control, logDir: driftLog }, ['--repo-root', tempRepo]));
    const driftText = `${drift.stdout}${drift.stderr}`;
    mutations.push({ id: 'POST-NEG-03-source-byte-drift', expectedGuard: '/PP-11-source-checksums/', exitCode: drift.status, guardMatched: /FAIL  PP-11-source-checksums/.test(driftText), pass: drift.status !== 0 && /FAIL  PP-11-source-checksums/.test(driftText), outputSha256: sha256Of(driftText) });
    writeFileSync(join(OUT, 'POST-NEG-03-source-byte-drift.log'), driftText);
    writeFileSync(tempPost, original);
    const restored = run('node', postpublishArgs({ ...control, logDir: join(tmp, 'post-source-restored') }, ['--repo-root', tempRepo]));
    const restoredText = `${restored.stdout}${restored.stderr}`;
    mutations.push({ id: 'POST-REC-01-source-restored', expectedGuard: '/PASS: published candidate/', exitCode: restored.status, guardMatched: /PASS: published candidate/.test(restoredText), pass: restored.status === 0 && /PASS: published candidate/.test(restoredText), outputSha256: sha256Of(restoredText) });
    writeFileSync(join(OUT, 'POST-REC-01-source-restored.log'), restoredText);

    const codeAfter = computeCodeHash();
    const liveAfter = {
      checkpoint: shaFile(join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md')),
      workstream: shaFile(join(HANDOFF, 'data-workstream-manifest.json')),
      packageSums: shaFile(join(HANDOFF, 'PACKAGE_SHA256SUMS')),
      formalCandidate: shaFile(join(SOURCE, 'SHA256SUMS')),
    };
    const allMutationsPass = mutations.every((m) => m.pass);
    const sourceStable = codeBefore.codeHash === codeAfter.codeHash && codeBefore.missing.length === 0 && codeAfter.missing.length === 0;
    const liveStable = JSON.stringify(liveBefore) === JSON.stringify(liveAfter);
    writeFileSync(join(OUT, 'publication-negative-tests.json'), `${JSON.stringify({ runId: RUN_ID, cases: mutations, allPass: allMutationsPass }, null, 2)}\n`);
    writeFileSync(join(OUT, 'source-freeze-proof.json'), `${JSON.stringify({ runId: RUN_ID, before: codeBefore, after: codeAfter, stable: sourceStable }, null, 2)}\n`);
    writeFileSync(join(OUT, 'live-state-immutability.json'), `${JSON.stringify({ before: liveBefore, after: liveAfter, stable: liveStable }, null, 2)}\n`);
    writeFileSync(join(OUT, 'CORRECTIVE_PACKET.md'), `# P1 R7 publication corrective\n\n- runId: \`${RUN_ID}\`\n- isolated composition: \`${String(postResult.overall)}\` (${String(postResult.passed)}/${String(postResult.required)}, skipped=${String(postResult.skipped)})\n- publication/postpublish negatives: ${mutations.filter((m) => m.pass).length}/${mutations.length}\n- source surface stable during composition: ${sourceStable}\n- live pointers and failed formal candidate unchanged: ${liveStable}\n- formal candidate published: no\n- Gate 1 accepted: no\n\nTerminal state: \`P1_R7_CORRECTIVE_AWAITING_CODEX_ARCHITECTURE_REVIEW\`\n`);
    sealPackage(OUT);

    process.stdout.write(`composition postpublish: ${String(postResult.passed)}/${String(postResult.required)} pass, skipped=${String(postResult.skipped)}\n`);
    process.stdout.write(`negative tests: ${mutations.filter((m) => m.pass).length}/${mutations.length}\n`);
    process.stdout.write(`source stable=${sourceStable} live stable=${liveStable}\n`);
    process.stdout.write(`evidence=${OUT}\n`);
    if (postResult.overall !== 'pass' || !allMutationsPass || !sourceStable || !liveStable) return 1;
    process.stdout.write('PASS: full isolated publication transaction and postpublish owner close R7 contracts\n');
    return 0;
  } catch (e) {
    process.stderr.write(`FAIL: ${(e as Error).stack ?? (e as Error).message}\n`);
    return 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

process.exit(main());
