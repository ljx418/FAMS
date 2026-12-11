#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the packager (R1).
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §7 and §8:
 *
 *   "Rebuild packaging order. Finish every candidate artifact first, calculate
 *    a clearly defined non-self-referential payload digest, write
 *    candidate/status/package records, and write `SHA256SUMS` last. After
 *    sealing, perform only read-only verification. The seal must cover the
 *    final exact set except `SHA256SUMS` itself; no file may be written
 *    afterward."
 *
 *   "Safe-output validation must precede every recursive removal or overwrite
 *    and require a fresh exact R1 basename, realpath containment, non-symlink
 *    path, and explicit refusal of workspace/backend/runs/C0/accepted/
 *    rejected/withdrawn roots."
 *
 * The order is therefore:
 *
 *   1. validate BOTH output roots with the safe-output guard;
 *   2. build the second root for the two-root determinism proof;
 *   3. compute the NON-SELF-REFERENTIAL payload digest;
 *   4. write the candidate, status and package records;
 *   5. write `SHA256SUMS` LAST, covering the final exact set except itself;
 *   6. verify the seal READ-ONLY, and write the verification result OUTSIDE
 *      the sealed tree.
 *
 * It never publishes a formal candidate: Gate 7A is a Codex decision.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  assertSafeStage7aOutputRoot,
  safeRemoveStage7aOutputRoot,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.js';
import { assertStage7aTreeNotSealed, STAGE7A_SEAL_FILE } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.js';

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

const BACKEND_ROOT = resolve(process.cwd());
const WORKSPACE_ROOT = resolve(BACKEND_ROOT, '..');
const SCRATCH_ROOT = join(BACKEND_ROOT, 'data', 'gpt-audit', 'dividend-low-vol-stock-v3', 'scratch');

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function listFiles(root: string, skip: (relative: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const full = join(directory, entry);
      const relative = prefix ? `${prefix}/${entry}` : entry;
      if (statSync(full).isDirectory()) walk(full, relative);
      else if (!skip(relative)) out.push(relative);
    }
  };
  walk(root, '');
  return out.sort();
}

/**
 * The deterministic CONTENT digest.
 *
 * It covers the physical payload, the derived facts, the identity sets and the
 * candidate manifest: everything that must be identical for two builds of the
 * same acquisition input. The evidence directory carries the run-specific
 * command trace and is deliberately excluded.
 */
function contentDigest(root: string): string {
  const files = listFiles(root, (relative) => relative.startsWith('evidence/'));
  const lines = files.map((relative) => `${sha256File(join(root, relative))}  ${relative}`);
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/**
 * The PAYLOAD digest.
 *
 * It is explicitly NON-SELF-REFERENTIAL: it covers the payload set only and
 * never the seal file, so it can be written into the sealed records.
 */
function payloadDigest(root: string): { digest: string; fileCount: number; totalBytes: number; files: string[] } {
  const files = listFiles(root, (relative) => relative.startsWith('evidence/') || relative === STAGE7A_SEAL_FILE);
  const lines = files.map((relative) => `${sha256File(join(root, relative))}  ${relative}`);
  const totalBytes = files.reduce((sum, relative) => sum + statSync(join(root, relative)).size, 0);
  return {
    digest: createHash('sha256').update(lines.join('\n')).digest('hex'),
    fileCount: files.length,
    totalBytes,
    files,
  };
}

/** The recursive tree digest of the sealed tree, excluding the seal itself. */
function treeDigest(root: string, skip: (relative: string) => boolean): { digest: string; fileCount: number } {
  const files = listFiles(root, skip);
  const lines = files.map((relative) => `${sha256File(join(root, relative))}  ${relative}`);
  return { digest: createHash('sha256').update(lines.join('\n')).digest('hex'), fileCount: files.length };
}

function main(): number {
  const candidateRoot = resolve(arg('--root'));
  const replicaRoot = resolve(arg('--replica-root'));
  const acquisitionRoot = resolve(arg('--acquisition-root'));
  const frozenManifestPath = resolve(arg('--frozen-manifest'));
  const runId = arg('--run-id');
  const attempt = arg('--attempt', 'R1');
  const verificationOut = resolve(arg('--verification-out'));
  const forbiddenRoots = (arg('--forbidden-root', '') as string)
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => resolve(value));

  if (!existsSync(join(candidateRoot, 'manifest.json'))) {
    process.stderr.write('the candidate manifest is missing\n');
    return 1;
  }
  if (verificationOut === candidateRoot || verificationOut.startsWith(candidateRoot + '/')) {
    process.stderr.write('the seal verification output may not be written into the sealed candidate tree\n');
    return 1;
  }

  // --- 1. the safe-output validation precedes every removal ----------------
  const candidateValidation = assertSafeStage7aOutputRoot({
    path: candidateRoot,
    scratchRoot: SCRATCH_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
    backendRoot: BACKEND_ROOT,
    forbiddenRoots,
  });
  const replicaValidation = assertSafeStage7aOutputRoot({
    path: replicaRoot,
    scratchRoot: SCRATCH_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
    backendRoot: BACKEND_ROOT,
    forbiddenRoots,
  });

  // --- 2. the two-root determinism proof ------------------------------------
  safeRemoveStage7aOutputRoot({
    path: replicaRoot,
    scratchRoot: SCRATCH_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
    backendRoot: BACKEND_ROOT,
    forbiddenRoots,
  });
  const buildScript = join(BACKEND_ROOT, 'scripts', 'research', 'dividend-low-vol-stock-v3', 'dlv3-data-7a-build.ts');
  const tsx = join(BACKEND_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const replicaEnv = { ...process.env };
  // An empty environment value is still an inherited value to the lock
  // layer. The replica is an independent reader and must receive neither
  // writer-lock variable at all.
  delete replicaEnv['DLV3_STAGE7A_LOCK_TOKEN'];
  delete replicaEnv['DLV3_STAGE7A_LOCK_FILE'];
  let replicaBuilt = false;
  let replicaError: string | null = null;
  try {
    execFileSync('node', [
      tsx, buildScript,
      '--acquisition-root', acquisitionRoot,
      '--root', replicaRoot,
      '--run-id', runId,
      '--attempt', attempt,
      '--frozen-manifest', frozenManifestPath,
    ], {
      cwd: BACKEND_ROOT,
      stdio: 'pipe',
      encoding: 'utf8',
      env: replicaEnv,
    });
    replicaBuilt = true;
  } catch (error) {
    replicaError = error instanceof Error ? error.message : String(error);
  }
  const primaryDigest = contentDigest(candidateRoot);
  const replicaDigest = replicaBuilt ? contentDigest(replicaRoot) : null;
  const deterministic = replicaBuilt && primaryDigest === replicaDigest;

  // --- 3. the non-self-referential payload digest ---------------------------
  const payload = payloadDigest(candidateRoot);
  const manifest = JSON.parse(readFileSync(join(candidateRoot, 'manifest.json'), 'utf8')) as {
    status: string;
    blockerCount: number;
    blockingBlockerCount: number;
    openTrace: { holdoutReads: number };
    forbiddenActionCounters: Record<string, number>;
  };
  const blockerRegister = JSON.parse(readFileSync(join(candidateRoot, 'evidence', 'blocker-register.json'), 'utf8')) as {
    blockers: Array<{ id: string; severity: string; reason: string }>;
  };

  // --- 4. the candidate, status and package records -------------------------
  // They are written BEFORE the seal, so the seal covers them.
  const recordPath = (name: string): string => join(candidateRoot, 'evidence', name);
  writeFileSync(
    recordPath('candidate-record.json'),
    `${JSON.stringify({
      schemaVersion: 'dlv3.stage7a.candidate-record.v1',
      runId,
      attempt,
      candidateRootBasename: candidateValidation.basename,
      replicaRootBasename: replicaValidation.basename,
      status: manifest.status,
      payloadDigest: payload.digest,
      payloadFileCount: payload.fileCount,
      payloadTotalBytes: payload.totalBytes,
      payloadDefinition: 'the sha256 over the sorted "<fileSha256>  <relativePath>" lines of the payload, derived and identity files; it never covers the seal file and it is never self-referential',
      openTraceHoldoutReads: manifest.openTrace.holdoutReads,
      forbiddenActionCounters: manifest.forbiddenActionCounters,
      note: 'a partial candidate is published for diagnosis only; it never passes Gate 7A',
    }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    recordPath('status-record.json'),
    `${JSON.stringify({
      schemaVersion: 'dlv3.stage7a.status-record.v1',
      runId,
      attempt,
      terminalStatus: manifest.status,
      complete: manifest.blockingBlockerCount === 0,
      blockerCount: manifest.blockerCount,
      blockingBlockerCount: manifest.blockingBlockerCount,
      blockers: blockerRegister.blockers,
      rule: 'a complete terminal requires every frozen denominator to conserve and no blocking blocker; a partial candidate is never packaged as passing',
    }, null, 2)}\n`,
    'utf8',
  );

  // --- 5. the seal: `SHA256SUMS` is written LAST ---------------------------
  // The package record is written BEFORE the seal, so the seal covers it.
  // Its own content is never self-referential: the sealed file count is the
  // count of the final set, which is the current count plus this record.
  const beforePackageRecord = listFiles(candidateRoot, (relative) => relative === STAGE7A_SEAL_FILE).length;
  const sealedFileCount = beforePackageRecord + 1;

  writeFileSync(
    recordPath('package-record.json'),
    `${JSON.stringify({
      schemaVersion: 'dlv3.stage7a.package-record.v1',
      runId,
      attempt,
      sealedFileCount,
      payloadDigest: payload.digest,
      payloadFileCount: payload.fileCount,
      determinism: {
        replicaBuilt,
        replicaError,
        primaryContentDigest: primaryDigest,
        replicaContentDigest: replicaDigest,
        deterministic,
        rule: 'the same frozen acquisition input must produce an identical content digest in two absolute scratch roots',
      },
      sealDefinition: `SHA256SUMS covers the final exact set of ${sealedFileCount} files except SHA256SUMS itself; it is written LAST and no file is written afterward`,
      treeDigestNote: 'the tree digest of the final set is published OUTSIDE the sealed tree, in the read-only seal verification, because a digest inside the sealed set can never cover itself',
    }, null, 2)}\n`,
    'utf8',
  );

  const sealed = listFiles(candidateRoot, (relative) => relative === STAGE7A_SEAL_FILE);
  if (sealed.length !== sealedFileCount) {
    process.stderr.write(`the sealed set grew unexpectedly: ${sealed.length} != ${sealedFileCount}\n`);
    return 1;
  }
  const sealedLines = sealed.map((relative) => `${sha256File(join(candidateRoot, relative))}  ${relative}`);
  const tree = treeDigest(candidateRoot, (relative) => relative === STAGE7A_SEAL_FILE);

  // the seal itself: the final write into the candidate tree
  const sealPath = join(candidateRoot, STAGE7A_SEAL_FILE);
  assertStage7aTreeNotSealed(candidateRoot, 'the sealing of the candidate');
  writeFileSync(sealPath, `${sealedLines.join('\n')}\n`, 'utf8');

  // --- 6. the READ-ONLY verification of the seal ----------------------------
  // The result is written OUTSIDE the sealed tree: after the seal no file of
  // the candidate may be written.
  let verified = 0;
  let failed = 0;
  const failures: string[] = [];
  for (const line of sealedLines) {
    const [digest, relative] = line.split(/\s+/);
    const absolute = join(candidateRoot, relative!);
    if (!existsSync(absolute)) {
      failed += 1;
      failures.push(`${relative}: missing`);
      continue;
    }
    if (sha256File(absolute) === digest) verified += 1;
    else {
      failed += 1;
      failures.push(`${relative}: the digest differs`);
    }
  }
  const observedSealedSet = listFiles(candidateRoot, (relative) => relative === STAGE7A_SEAL_FILE);
  const exactSet = observedSealedSet.length === sealed.length
    && observedSealedSet.every((relative, index) => relative === sealed[index]);
  const observedTree = treeDigest(candidateRoot, (relative) => relative === STAGE7A_SEAL_FILE);
  const verification = {
    schemaVersion: 'dlv3.stage7a.seal-verification.v1',
    runId,
    attempt,
    verifiedAt: new Date().toISOString(),
    sealedFileCount: sealed.length,
    verified,
    failed,
    exactSetPreserved: exactSet,
    treeDigest: observedTree.digest,
    treeDigestMatches: observedTree.digest === tree.digest,
    failures,
    readOnly: true,
    note: 'the verification is read-only; its result is written outside the sealed candidate tree',
  };
  writeFileSync(verificationOut, `${JSON.stringify(verification, null, 2)}\n`, 'utf8');

  process.stdout.write(
    `Stage 7A package: files=${tree.fileCount} treeDigest=${tree.digest} payloadDigest=${payload.digest} seal=${verified}/${verified + failed} deterministic=${String(deterministic)}\n`,
  );
  if (failed > 0) {
    process.stderr.write(`the seal failed for ${failed} files\n`);
    return 1;
  }
  if (!exactSet) {
    process.stderr.write('the sealed exact set changed after the seal\n');
    return 1;
  }
  if (!deterministic) {
    process.stderr.write(`the two-root determinism proof failed: ${replicaError ?? 'the content digests differ'}\n`);
    return 1;
  }
  return 0;
}

process.exit(main());
