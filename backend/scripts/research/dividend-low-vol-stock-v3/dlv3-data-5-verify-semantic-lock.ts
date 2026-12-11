#!/usr/bin/env node
/**
 * DLV3-DATA-119 — OFFLINE verifier for the whole evidence DAG.
 *
 * Recomputes layers 1→3 from the bytes on disk and refuses to trust any
 * recorded value. It is deliberately independent of the builders: it reads
 * files, re-hashes them, and re-derives every digest it compares against.
 *
 * What it proves, in order:
 *   1. raw-evidence-manifest.json  — every listed file exists and hashes to
 *      the recorded digest, and the manifest's own contentHash is recomputed
 *      from the entries.
 *   2. the run-owned cross-check   — it pins THIS run's layer-1 contentHash,
 *      and its own sha256 matches the digest the lock bound.
 *   3. semantic-lock.json          — no evidence reference is unpinned; every
 *      pinned reference resolves on disk and hashes to its digest; the
 *      semanticContentHash is recomputed from the lock's own registry.
 *   4. consistency between the lock and the cross-check verdicts.
 *
 * Exit 0 only when every check passes.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');

const { semanticContentHash, SHA256_HEX_RE } =
  await import('../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('out-dir', '');
/**
 * Layer-1 manifest paths are relative to the EVIDENCE ROOT, which is what
 * makes the manifest location independent. Resolution therefore happens
 * against that root, not against the repository.
 */
const EVIDENCE_ROOT = arg('evidence-root', join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence'));
const LOCK_PATH = arg('lock', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID || 'unknown', 'semantic-lock.json'));

let failures = 0;
function check(label: string, cond: boolean, detail = ''): void {
  if (cond) process.stdout.write(`  PASS  ${label}${detail ? `  ${detail}` : ''}\n`);
  else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
  }
}
function sha256File(p: string): string | null {
  if (!existsSync(p)) return null;
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

/**
 * A recorded reference names the CANONICAL FINAL path. During a staged build
 * the same bytes live under the staging directory, so resolution accepts
 * either location; after publication only the final path exists and is used.
 */
function makeResolver(stagedDir: string): (rel: string) => string {
  const stagedPrefix = stagedDir ? relative(REPO_ROOT, stagedDir).split(/[\\/]/).join('/') : '';
  return (rel: string): string => {
    const canonical = resolve(REPO_ROOT, rel);
    if (existsSync(canonical) || !stagedPrefix) return canonical;
    const rest = rel.replace(/^backend\/data\/gpt-audit\/dividend-low-vol-stock-v3\/runs\/[^/]+\//, '');
    const staged = resolve(stagedDir, rest);
    return existsSync(staged) ? staged : canonical;
  };
}

function main(): number {
  process.stdout.write('DLV3-DATA-119 offline evidence-DAG verifier\n');
  process.stdout.write('===========================================\n');
  process.stdout.write(`  runId=${RUN_ID}\n  lock=${LOCK_PATH}\n`);
  process.stdout.write('===========================================\n');

  if (!existsSync(LOCK_PATH)) {
    process.stderr.write(`  FAIL  semantic lock missing at ${LOCK_PATH}\n`);
    return 2;
  }
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as {
    runId: string; overall: string; semanticContentHash: string;
    dag: {
      layer1RawEvidenceManifest: { path: string; sha256: string; contentHash: string; entryCount: number };
      layer2RunOwnedCrossCheck: { path: string; sha256: string; overall: string };
    };
    registry: Record<string, { verified: boolean; evidenceRefs: Array<{ evidenceId: string; path: string; sha256: string }> }>;
    primaryFilingEvidence: { files: Array<{ path: string; sha256: string }> };
    failures: string[];
  };
  check('lock runId matches the requested run', lock.runId === RUN_ID, `${lock.runId} vs ${RUN_ID}`);
  check('lock was built with no failures recorded', lock.failures.length === 0, lock.failures.slice(0, 3).join('; '));

  // ---- layer 1 ----
  const resolveRef = makeResolver(STAGED);
  const l1Abs = resolveRef(lock.dag.layer1RawEvidenceManifest.path);
  const l1Sha = sha256File(l1Abs);
  check('layer-1 manifest file hashes as recorded', l1Sha === lock.dag.layer1RawEvidenceManifest.sha256);
  const raw = JSON.parse(readFileSync(l1Abs, 'utf8')) as {
    contentHash: string; entries: Array<{ path: string; sha256: string; sizeBytes: number }>;
  };
  let bad = 0;
  const digest = createHash('sha256');
  for (const e of [...raw.entries].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (sha256File(resolve(EVIDENCE_ROOT, e.path)) !== e.sha256) bad += 1;
    digest.update(`${e.path}\n${e.sha256}\n${e.sizeBytes}\n`);
  }
  check('every layer-1 evidence file is present and hashes as recorded', bad === 0, `${bad} mismatched of ${raw.entries.length}`);
  check('layer-1 contentHash recomputes from its own entries', digest.digest('hex') === raw.contentHash);
  check('lock records the recomputed layer-1 contentHash', lock.dag.layer1RawEvidenceManifest.contentHash === raw.contentHash);

  // ---- layer 2 ----
  const l2Abs = resolveRef(lock.dag.layer2RunOwnedCrossCheck.path);
  check('run-owned cross-check file hashes as bound by the lock', sha256File(l2Abs) === lock.dag.layer2RunOwnedCrossCheck.sha256);
  const cc = JSON.parse(readFileSync(l2Abs, 'utf8')) as { runId: string; rawEvidenceManifestHash: string; overall: string };
  check('cross-check pins THIS run\'s layer-1 content hash', cc.rawEvidenceManifestHash === raw.contentHash);
  check('cross-check overall matches the lock', cc.overall === lock.dag.layer2RunOwnedCrossCheck.overall);

  // ---- layer 3 ----
  // The PINNING checks come first and independently: an aggregate content
  // hash would also move when a registry is mutated, so checking it first
  // would let the hash guard mask a broken pinning guard.
  let unpinned = 0; let drifted = 0; let refTotal = 0;
  const unpinnedIds: string[] = []; const driftedIds: string[] = [];
  for (const [name, f] of Object.entries(lock.registry)) {
    for (const ref of f.evidenceRefs) {
      refTotal += 1;
      if (!SHA256_HEX_RE.test(ref.sha256)) { unpinned += 1; unpinnedIds.push(`${name}/${ref.evidenceId}`); continue; }
      if (sha256File(resolveRef(ref.path)) !== ref.sha256) { drifted += 1; driftedIds.push(`${name}/${ref.evidenceId}`); }
    }
  }
  check('no evidence reference is unpinned (no empty digest, no runtime-hashed exemption)', unpinned === 0, `${unpinned}/${refTotal} ${unpinnedIds.slice(0, 4).join(', ')}`);
  check('every pinned reference resolves on disk and hashes as recorded', drifted === 0, `${drifted}/${refTotal} ${driftedIds.slice(0, 4).join(', ')}`);

  const recomputed = semanticContentHash(lock.registry as never);
  check('semanticContentHash recomputes from the lock registry', recomputed === lock.semanticContentHash, `${recomputed.slice(0, 12)} vs ${lock.semanticContentHash.slice(0, 12)}`);

  // ---- primary filing evidence ----
  let pdfBad = 0;
  for (const f of lock.primaryFilingEvidence.files) {
    if (sha256File(resolveRef(f.path)) !== f.sha256) pdfBad += 1;
  }
  check('every primary filing behind an admissible record is hash-intact', pdfBad === 0, `${pdfBad}/${lock.primaryFilingEvidence.files.length}`);
  check('primary filing evidence is non-empty', lock.primaryFilingEvidence.files.length > 0);

  process.stdout.write('===========================================\n');
  process.stdout.write(failures === 0 ? 'PASS: the evidence DAG recomputes from bytes with no unpinned reference\n' : `FAIL: ${failures} DAG check(s)\n`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
