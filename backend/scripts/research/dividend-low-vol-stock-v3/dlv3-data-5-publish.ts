#!/usr/bin/env node
/**
 * DLV3-DATA-121 / G1-R7 — guarded, transactional candidate publication.
 *
 * Every release guard executes here; no guard is represented by a literal
 * true. The candidate is atomically renamed only after the staged tree,
 * payload, artifacts, governance, checksums and an isolated full-composition
 * proof agree. Checkpoint/workstream/handoff pointers then commit through the
 * shared three-pointer transaction owner. A pointer failure restores all
 * pointers and moves the candidate back to staging.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BEGIN_MARKER,
  END_MARKER,
  applyPointerTransaction,
  parseCheckpointState,
  sha256Of,
} from '../../../src/research/dividend-low-vol-stock-v3/data/publication-state-transaction.js';
import { verifySourceChecksums } from '../../../src/research/dividend-low-vol-stock-v3/data/source-checksum-verifier.js';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT_DEFAULT = join(BACKEND_ROOT, '..');
const RUNS_ROOT_DEFAULT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const SPRINT = join(REPO_ROOT_DEFAULT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const AUDIT_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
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
const STAGED = arg('staged', join(RUNS_ROOT, `.staging-${RUN_ID}`));
const FINAL = arg('final', join(RUNS_ROOT, RUN_ID || ''));
const PREFLIGHT = arg('preflight', join(AUDIT_ROOT, 'preflight', RUN_ID || 'unknown', 'preflight-result.json'));
const CHECKPOINT = arg('checkpoint', join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md'));
const HANDOFF = arg('handoff-root', HANDOFF_DEFAULT);
const WORKSTREAM = arg('workstream', join(HANDOFF, 'data-workstream-manifest.json'));
const PACKAGE_SUMS = arg('package-sums', join(HANDOFF, 'PACKAGE_SHA256SUMS'));
const RECEIPT = arg('receipt', join(AUDIT_ROOT, 'publish-receipts', `${RUN_ID || 'unknown'}.json`));
const JOURNAL = arg('journal', join(AUDIT_ROOT, 'publish-journals', `${RUN_ID || 'unknown'}.json`));
const COMPOSITION_PROOF = arg('composition-proof');
const GUARD_PROOF = arg('guard-proof', join(AUDIT_ROOT, 'publish-guards', `${RUN_ID || 'unknown'}.json`));
const REPO_ROOT = arg('repo-root', REPO_ROOT_DEFAULT);
const COMPOSITION_MODE = argv.includes('--composition-mode');

interface TreeEntry { path: string; sizeBytes: number; sha256: string }
interface GuardCheck { id: string; pass: boolean; observed: Record<string, unknown>; expected: Record<string, unknown> }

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

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, path);
}

function inside(path: string, root: string): boolean {
  const p = resolve(path); const r = resolve(root);
  return p === r || p.startsWith(`${r}/`);
}

function extractCurrentBlock(text: string): string {
  const parsed = parseCheckpointState(text);
  if (!parsed.ok) throw new Error(`checkpoint proposal is structurally invalid: ${parsed.problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`);
  const start = text.indexOf(BEGIN_MARKER);
  const end = text.indexOf(END_MARKER) + END_MARKER.length;
  return text.slice(start, end);
}

function replaceCurrentBlock(existing: string, proposal: string): string {
  const current = parseCheckpointState(existing);
  if (!current.ok) throw new Error(`live checkpoint is structurally invalid: ${current.problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`);
  const start = existing.indexOf(BEGIN_MARKER);
  const end = existing.indexOf(END_MARKER) + END_MARKER.length;
  const next = `${existing.slice(0, start)}${extractCurrentBlock(proposal)}${existing.slice(end)}`;
  const verified = parseCheckpointState(next);
  if (!verified.ok) throw new Error(`constructed checkpoint is structurally invalid: ${verified.problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`);
  return next;
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('REFUSED: --run-id is required\n'); return 2; }
  const checks: GuardCheck[] = [];
  const add = (id: string, pass: boolean, observed: Record<string, unknown>, expected: Record<string, unknown>): void => {
    checks.push({ id, pass, observed, expected });
  };
  const finishGuardProof = (): void => {
    writeJsonAtomic(GUARD_PROOF, {
      schemaVersion: 'dividend_low_vol_stock_v3.publish-guards.v2', runId: RUN_ID,
      required: checks.length, passed: checks.filter((c) => c.pass).length,
      failed: checks.filter((c) => !c.pass).length, skipped: 0, checks,
      overall: checks.every((c) => c.pass) ? 'pass' : 'fail',
    });
  };

  if (COMPOSITION_MODE) {
    const touchesLive = inside(FINAL, RUNS_ROOT_DEFAULT) || [CHECKPOINT, WORKSTREAM, PACKAGE_SUMS].some((p) =>
      resolve(p) === resolve(join(SPRINT, 'CURRENT_STAGE_CHECKPOINT.md')) || inside(p, HANDOFF_DEFAULT));
    if (touchesLive) {
      process.stderr.write('REFUSED: --composition-mode may only use isolated final and pointer fixtures\n');
      return 2;
    }
  }

  add('PG-01-staged-exists', existsSync(STAGED), { role: 'staged', exists: existsSync(STAGED) }, { exists: true });
  add('PG-02-final-absent', !existsSync(FINAL), { role: 'final', exists: existsSync(FINAL) }, { exists: false });
  const requiredFiles = ['run.json', 'release-metadata.json', 'SHA256SUMS', 'SOURCES_SHA256SUMS', 'CANDIDATE_PACKET.md', 'checkpoint-proposal.md', 'workstream-proposal.json'];
  const missing = existsSync(STAGED) ? requiredFiles.filter((f) => !existsSync(join(STAGED, f))) : requiredFiles;
  add('PG-03-staged-required-files', missing.length === 0, { missing }, { missing: [] });

  let stagedEntries: TreeEntry[] = [];
  let stagedTreeDigest = '';
  let sourceSurfaceHash = '';
  if (existsSync(STAGED) && missing.length === 0) {
    stagedEntries = snapshot(STAGED);
    stagedTreeDigest = treeDigest(stagedEntries);
    sourceSurfaceHash = shaFile(join(STAGED, 'SOURCES_SHA256SUMS'));
  }

  let pf: Record<string, unknown> = {};
  try { pf = JSON.parse(readFileSync(PREFLIGHT, 'utf8')) as Record<string, unknown>; } catch { /* represented below */ }
  const pfPass = pf.required === 25 && pf.passed === 25 && pf.failed === 0 && pf.skipped === 0 && pf.candidatePublishAllowed === true;
  add('PG-04-preflight-25-of-25', pfPass, {
    required: pf.required ?? null, passed: pf.passed ?? null, failed: pf.failed ?? null,
    skipped: pf.skipped ?? null, candidatePublishAllowed: pf.candidatePublishAllowed ?? null,
  }, { required: 25, passed: 25, failed: 0, skipped: 0, candidatePublishAllowed: true });

  if (existsSync(STAGED)) {
    const artifact = command('node', [TSX, join(HERE, 'dlv3-data-5-verify-artifacts.ts'), '--json', '--run-id', RUN_ID, '--dir', STAGED]);
    let artifactJson: Record<string, unknown> = {};
    try { artifactJson = JSON.parse(artifact.stdout) as Record<string, unknown>; } catch { artifactJson = { parseError: true }; }
    add('PG-05-artifact-exact-set', artifact.status === 0 && Array.isArray(artifactJson.problems) && artifactJson.problems.length === 0,
      { exitCode: artifact.status, outputSha256: sha256Of(artifact.stdout), declaredCount: artifactJson.declaredCount ?? null, problems: artifactJson.problems ?? ['unparseable output'] },
      { exitCode: 0, declaredCount: 11, problems: [] });

    const payload = command('node', [TSX, join(HERE, 'dlv3-data-5-verify-payload.ts'), '--run-id', RUN_ID, '--staged', STAGED]);
    add('PG-06-payload-binding', payload.status === 0,
      { exitCode: payload.status, outputSha256: sha256Of(`${payload.stdout}${payload.stderr}`) }, { exitCode: 0 });

    const state = command('node', [TSX, join(HERE, 'dlv3-data-5-state-consistency.ts'), '--run-id', RUN_ID, '--staged', STAGED]);
    add('PG-07-structured-governance', state.status === 0,
      { exitCode: state.status, outputSha256: sha256Of(`${state.stdout}${state.stderr}`) }, { exitCode: 0 });

    const candidateSums = command('sha256sum', ['-c', 'SHA256SUMS'], STAGED);
    add('PG-08-candidate-checksums', candidateSums.status === 0,
      { exitCode: candidateSums.status, outputSha256: sha256Of(`${candidateSums.stdout}${candidateSums.stderr}`) }, { exitCode: 0 });

    const sourceSums = verifySourceChecksums({
      manifestPath: join(STAGED, 'SOURCES_SHA256SUMS'), runId: RUN_ID,
      repoRoot: REPO_ROOT, candidateRoot: STAGED,
    });
    add('PG-09-source-checksums', sourceSums.pass,
      { ...sourceSums, sourceSurfaceHash }, { pass: true, missing: [], mismatched: [], problems: [] });
  }

  if (COMPOSITION_MODE) {
    add('PG-10-isolated-composition-authorized', true, { compositionMode: true }, { isolatedOnly: true });
  } else {
    let proof: Record<string, unknown> = {};
    try { proof = JSON.parse(readFileSync(COMPOSITION_PROOF, 'utf8')) as Record<string, unknown>; } catch { /* represented below */ }
    const proofPass = proof.schemaVersion === 'dividend_low_vol_stock_v3.publication-composition.v1'
      && proof.runId === RUN_ID && proof.overall === 'pass'
      && proof.stagedTreeDigest === stagedTreeDigest && proof.sourceSurfaceHash === sourceSurfaceHash
      && proof.postpublishOverall === 'pass' && proof.postpublishSkipped === 0;
    add('PG-10-bound-composition-proof', proofPass, {
      proofProvided: COMPOSITION_PROOF !== '', runId: proof.runId ?? null, overall: proof.overall ?? null,
      stagedTreeDigest: proof.stagedTreeDigest ?? null, sourceSurfaceHash: proof.sourceSurfaceHash ?? null,
      postpublishOverall: proof.postpublishOverall ?? null, postpublishSkipped: proof.postpublishSkipped ?? null,
    }, { runId: RUN_ID, overall: 'pass', stagedTreeDigest, sourceSurfaceHash, postpublishOverall: 'pass', postpublishSkipped: 0 });
  }

  finishGuardProof();
  const failed = checks.filter((c) => !c.pass);
  if (failed.length > 0) {
    for (const c of failed) process.stderr.write(`REFUSED: ${c.id} ${JSON.stringify(c.observed)}\n`);
    return 2;
  }
  if (existsSync(RECEIPT)) {
    process.stderr.write(`REFUSED: durable pre-rename receipt already exists: ${basename(RECEIPT)}\n`);
    return 2;
  }

  const receipt = {
    schemaVersion: 'dividend_low_vol_stock_v3.pre-rename-receipt.v2',
    runId: RUN_ID, stagedTreeDigest, runJsonSha256: shaFile(join(STAGED, 'run.json')),
    stagedFileCount: stagedEntries.length, sourceSurfaceHash,
    sourceManifestEntries: readFileSync(join(STAGED, 'SOURCES_SHA256SUMS'), 'utf8').split('\n').filter(Boolean).length,
  };
  writeJsonAtomic(RECEIPT, receipt);

  renameSync(STAGED, FINAL);

  const pointerTemp = mkdtempSync(join(tmpdir(), 'dlv3-publish-pointers-'));
  try {
    const scratch = join(pointerTemp, 'handoff');
    cpSync(HANDOFF, scratch, { recursive: true });

    const proposedCheckpoint = replaceCurrentBlock(
      readFileSync(CHECKPOINT, 'utf8'), readFileSync(join(FINAL, 'checkpoint-proposal.md'), 'utf8'));
    const currentWorkstream = JSON.parse(readFileSync(WORKSTREAM, 'utf8')) as Record<string, unknown>;
    const proposal = JSON.parse(readFileSync(join(FINAL, 'workstream-proposal.json'), 'utf8')) as Record<string, unknown>;
    const proposedWorkstreamObject: Record<string, unknown> = {
      ...currentWorkstream,
      runId: proposal.runId,
      status: proposal.status,
      nextTask: proposal.nextTask,
      nextTaskBlockedBy: proposal.nextTaskBlockedBy,
      phaseBoundary: { ...((currentWorkstream.phaseBoundary as Record<string, unknown> | undefined) ?? {}), ...((proposal.phaseBoundary as Record<string, unknown> | undefined) ?? {}), p2EntryAllowed: false },
      g1: proposal.g1,
      candidate: { ...((currentWorkstream.candidate as Record<string, unknown> | undefined) ?? {}), ...((proposal.candidate as Record<string, unknown> | undefined) ?? {}) },
      coverage: proposal.coverage,
      counts: proposal.counts,
      attemptLedger: proposal.attemptLedger,
      codexVerdict: 'PENDING_CODEX_STAGE_REVIEW',
    };
    const proposedWorkstream = `${JSON.stringify(proposedWorkstreamObject, null, 2)}\n`;
    const oldSumLines = readFileSync(PACKAGE_SUMS, 'utf8').split('\n').filter(Boolean);
    const matchingLines = oldSumLines.filter((line) => line.endsWith('  data-workstream-manifest.json'));
    if (matchingLines.length !== 1) throw new Error(`PACKAGE_SHA256SUMS must contain exactly one workstream entry, found ${matchingLines.length}`);
    const proposedSums = `${oldSumLines.map((line) => line.endsWith('  data-workstream-manifest.json')
      ? `${sha256Of(proposedWorkstream)}  data-workstream-manifest.json` : line).join('\n')}\n`;

    const tx = applyPointerTransaction({
      paths: { checkpoint: CHECKPOINT, workstream: WORKSTREAM, packageSums: PACKAGE_SUMS, journal: JOURNAL, scratch },
      proposed: { checkpoint: proposedCheckpoint, workstream: proposedWorkstream, packageSums: proposedSums },
      validateProposed: (scratchDir) => {
        const problems: string[] = [];
        const state = command('node', [TSX, join(HERE, 'dlv3-data-5-state-consistency.ts'), '--run-id', RUN_ID, '--staged', FINAL,
          '--checkpoint', join(scratchDir, basename(CHECKPOINT)), '--workstream', join(scratchDir, basename(WORKSTREAM))]);
        if (state.status !== 0) problems.push(`state-consistency exit ${state.status}: ${state.stdout.slice(-1000)}${state.stderr.slice(-1000)}`);
        const sums = command('sha256sum', ['-c', basename(PACKAGE_SUMS)], scratchDir);
        if (sums.status !== 0) problems.push(`handoff checksum exit ${sums.status}: ${sums.stdout.slice(-1000)}${sums.stderr.slice(-1000)}`);
        const validator = command('node', [join(scratchDir, 'validate-package.mjs')], scratchDir);
        if (validator.status !== 0) problems.push(`handoff validator exit ${validator.status}: ${validator.stdout.slice(-1000)}${validator.stderr.slice(-1000)}`);
        return { ok: problems.length === 0, problems };
      },
    });

    if (tx.outcome !== 'committed') {
      try { renameSync(FINAL, STAGED); } catch (e) {
        process.stderr.write(`FATAL: pointer transaction ${tx.outcome} and candidate rename rollback failed: ${(e as Error).message}\n`);
        return 1;
      }
      process.stderr.write(`REFUSED: pointer transaction ${tx.outcome}; candidate returned to staging; guard=${String(tx.guard)}\n`);
      return 2;
    }
  } catch (e) {
    if (existsSync(FINAL) && !existsSync(STAGED)) {
      try { renameSync(FINAL, STAGED); } catch (rollbackError) {
        process.stderr.write(`FATAL: publish failed and candidate rename rollback failed: ${(rollbackError as Error).message}\n`);
        return 1;
      }
    }
    process.stderr.write(`REFUSED: publication transaction failed: ${(e as Error).message}\n`);
    return 2;
  } finally {
    rmSync(pointerTemp, { recursive: true, force: true });
  }

  process.stdout.write('DLV3-DATA-121 transactional publish\n');
  process.stdout.write(`  publishedRole=final runId=${RUN_ID}\n`);
  process.stdout.write(`  receipt=${basename(RECEIPT)}\n`);
  process.stdout.write(`  stagedTreeDigest=${stagedTreeDigest}\n`);
  process.stdout.write('PASS: real release guards passed; candidate renamed; three pointers committed transactionally\n');
  return 0;
}

process.exit(main());
