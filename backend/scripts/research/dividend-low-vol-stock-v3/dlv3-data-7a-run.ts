#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the R1 orchestrator.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §1, §2, §3 and §4:
 *
 *   1. "Use one fresh exact root family named `DLV3-STAGE7A-R1-*`, entirely
 *       below the authorized backend scratch directory."
 *   2. "Implement an exclusive process-level acquisition owner lock using
 *       atomic create. [...] Child writers inherit and prove the token; they
 *       may not independently claim the root."
 *   3. "Resume by copying the C0 partial acquisition into the fresh R1 root
 *       without mutating C0, then acquire only missing/failed partitions. All
 *       retries, bounded backoff, provider failures, and terminal status
 *       belong to checked-in orchestration - not ad-hoc /tmp scripts."
 *   4. "Before build, close every acquisition child, release the writer
 *       phase, create an exact sorted acquisition-file manifest with
 *       SHA-256/bytes, and atomically freeze it."
 *
 * The orchestrator is therefore:
 *
 *   * the ONLY holder of the writer lock;
 *   * the only process that copies the C0 acquisition (read-only) into the
 *     fresh R1 acquisition root;
 *   * the only process that spawns the acquisition producers, with the lock
 *     token INHERITED by them;
 *   * the process that waits for EVERY producer to exit, releases the writer
 *     phase and freezes the acquisition input.
 *
 * The BUILD is a separate process: it acquires the read/freeze lock itself and
 * proves that zero writers are active.
 */

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import {
  acquireStage7aOwnerLock,
  isProcessAlive,
  proveStage7aLockStale,
  recoverStaleStage7aOwnerLock,
  stage7aLockEnv,
  STAGE7A_LOCK_TOKEN_ENV,
  type Stage7aOwnerLock,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.js';
import {
  safeCreateStage7aOutputRoot,
  assertSafeStage7aOutputRoot,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.js';
import { freezeStage7aAcquisition } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.js';
import {
  appendStage7aCommandRecords,
  runStage7aCommandAsync,
  type Stage7aCommandRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-record.js';

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

const BACKEND_ROOT = resolve(process.cwd());
const WORKSPACE_ROOT = resolve(BACKEND_ROOT, '..');
const SCRATCH_ROOT = join(BACKEND_ROOT, 'data', 'gpt-audit', 'dividend-low-vol-stock-v3', 'scratch');
const CAMPAIGN_ID = 'DLV3-POST-G6-DEV-20261026T115514Z';

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** A cheap, exact fingerprint of a directory tree: the count and the digest. */
function treeFingerprint(root: string): { fileCount: number; totalBytes: number; digest: string } {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const full = join(directory, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile()) files.push(full);
    }
  };
  walk(root);
  files.sort();
  const hash = createHash('sha256');
  let totalBytes = 0;
  for (const file of files) {
    const bytes = statSync(file).size;
    totalBytes += bytes;
    hash.update(`${sha256File(file)}  ${relative(root, file).split('\\').join('/')}\n`);
  }
  return { fileCount: files.length, totalBytes, digest: hash.digest('hex') };
}

async function main(): Promise<number> {
  const sessionRoot = resolve(arg('--session-root'));
  const acquisitionRoot = resolve(arg('--acquisition-root'));
  const candidateRoot = resolve(arg('--candidate-root'));
  const replicaRoot = resolve(arg('--replica-root'));
  const runId = arg('--run-id');
  const attempt = arg('--attempt', 'R1');
  const resumeFrom = arg('--resume-from');
  const frozenManifestPath = resolve(arg('--frozen-manifest', join(sessionRoot, 'session', 'frozen-input-manifest.json')));
  const skipAcquisition = process.argv.includes('--skip-acquisition');
  const forbiddenRoots = arg('--forbidden-root', '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => resolve(value));

  const safeOptions = { scratchRoot: SCRATCH_ROOT, workspaceRoot: WORKSPACE_ROOT, backendRoot: BACKEND_ROOT, forbiddenRoots };

  // --- 1. every root of this attempt is a fresh exact R1 root -------------
  const sessionValidation = assertSafeStage7aOutputRoot({ path: sessionRoot, ...safeOptions });
  mkdirSync(join(sessionRoot, 'session'), { recursive: true });
  const acquisitionValidation = safeCreateStage7aOutputRoot({ path: acquisitionRoot, ...safeOptions });
  const candidateValidation = safeCreateStage7aOutputRoot({ path: candidateRoot, ...safeOptions });
  const replicaValidation = assertSafeStage7aOutputRoot({ path: replicaRoot, ...safeOptions });
  process.stdout.write(
    `Stage 7A R1 roots: session=${sessionValidation.basename} acquisition=${acquisitionValidation.basename} candidate=${candidateValidation.basename} replica=${replicaValidation.basename}\n`,
  );

  const records: Stage7aCommandRecord[] = [];
  const producerProcesses: Array<{ alias: string; pid: number; exitCode: number; signal: string | null; startedAt: string; finishedAt: string; alive: boolean }> = [];

  // --- 2. the writer lock: the ONLY owner of the acquisition root ---------
  const writerLockPath = join(acquisitionRoot, '.stage7a-writer-lock.json');

  // a lock of a DEAD owner is recovered only on proven evidence and only when
  // the recovery is explicitly requested; the age of a lock is never a reason
  if (existsSync(writerLockPath)) {
    const evidence = proveStage7aLockStale(writerLockPath);
    if (!evidence.staleProven) {
      throw new Error(`STAGE7A_OWNER_LOCK_HELD: the root ${acquisitionRoot} is owned by a live writer (pid ${evidence.identity.pid}); ${evidence.reason}`);
    }
    if (!process.argv.includes('--recover-stale-lock')) {
      throw new Error(`STAGE7A_STALE_LOCK_NOT_PROVEN: the lock ${writerLockPath} looks stale but its recovery was not explicitly requested; ${evidence.reason}`);
    }
    const archived = recoverStaleStage7aOwnerLock(writerLockPath, { confirm: true });
    writeFileSync(
      join(sessionRoot, 'session', 'stale-lock-recovery.json'),
      `${JSON.stringify({
        schemaVersion: 'dlv3.stage7a.stale-lock-recovery.v1',
        campaignId: CAMPAIGN_ID,
        attempt,
        recoveredLockPath: writerLockPath,
        archivedLockPath: archived.lockPath,
        evidence: archived,
        rule: 'the recovery is explicit and evidence-backed: the recorded process identity is provably gone and no registered child writer is alive; the age of the lock is never the reason',
      }, null, 2)}\n`,
      'utf8',
    );
    process.stdout.write(`Stage 7A stale lock recovered: ${evidence.reason}\n`);
  }

  const writerLock: Stage7aOwnerLock = acquireStage7aOwnerLock({
    lockPath: writerLockPath,
    campaignId: CAMPAIGN_ID,
    stageId: 'STAGE7A',
    attempt,
    root: acquisitionRoot,
    role: 'writer',
    allowInherited: false,
  });
  process.stdout.write(`Stage 7A writer lock acquired: pid=${writerLock.identity.pid} token=${writerLock.identity.token}\n`);

  try {
    // --- 3. the resume: the C0 acquisition is COPIED, never mutated -------
    const c0FingerprintBefore = treeFingerprint(resumeFrom);
    process.stdout.write(`Stage 7A resume: the C0 acquisition ${resumeFrom} is copied read-only (${c0FingerprintBefore.fileCount} files)\n`);
    const resumeControlFiles = new Set([
      '.stage7a-writer-lock.json',
      '.stage7a-read-lock.json',
    ]);
    cpSync(resumeFrom, acquisitionRoot, {
      recursive: true,
      dereference: false,
      errorOnExist: false,
      force: true,
      // A prior interrupted attempt may retain an evidence-bearing stale
      // lock.  It stays immutable in the resume source, but it must never
      // overwrite this attempt's freshly claimed owner lock.
      filter: (source) => !resumeControlFiles.has(source.split(/[\\/]/).pop() ?? ''),
    });
    const c0FingerprintAfter = treeFingerprint(resumeFrom);
    if (c0FingerprintBefore.digest !== c0FingerprintAfter.digest || c0FingerprintBefore.fileCount !== c0FingerprintAfter.fileCount) {
      process.stderr.write('the C0 acquisition changed during the resume copy; the C0 bytes must never be mutated\n');
      return 1;
    }
    writeFileSync(
      join(sessionRoot, 'session', 'resume-receipt.json'),
      `${JSON.stringify({
        schemaVersion: 'dlv3.stage7a.resume-receipt.v1',
        campaignId: CAMPAIGN_ID,
        attempt,
        c0AcquisitionRoot: resolve(resumeFrom),
        c0FingerprintBefore: c0FingerprintBefore,
        c0FingerprintAfter: c0FingerprintAfter,
        c0Unmutated: true,
        r1AcquisitionRoot: acquisitionRoot,
        excludedEphemeralControlFiles: [...resumeControlFiles].sort(),
        rule: 'the C0 acquisition is copied read-only; the copy is the only root this attempt writes',
      }, null, 2)}\n`,
      'utf8',
    );

    // --- 4. the acquisition producers: they INHERIT the owner lock --------
    if (!skipAcquisition) {
      const lockEnv = stage7aLockEnv(writerLock);
      const producers: Array<{ alias: string; argv: string[] }> = [
        {
          // Populate every credential-free public partition first. The
          // frozen authority then spends its bounded window only on the
          // domains/partitions that still have no payload.
          alias: 'acquire:stage7a-public-fallback',
          argv: [
            'timeout', '1800', 'python3',
            join(BACKEND_ROOT, 'scripts', 'research', 'dividend-low-vol-stock-v3', 'dlv3-data-7a-acquire-public.py'),
            '--run-id', runId,
            '--root', acquisitionRoot,
            '--threads', '4',
            '--only-missing',
          ],
        },
        {
          alias: 'acquire:stage7a-frozen-authority',
          argv: [
            'timeout', '3600', 'python3',
            join(BACKEND_ROOT, 'scripts', 'research', 'dividend-low-vol-stock-v3', 'dlv3-data-7a-acquire.py'),
            '--run-id', runId,
            '--root', acquisitionRoot,
            '--workers', '8',
            '--login-attempts', '1',
            '--only-missing',
          ],
        },
      ];
      for (const producer of producers) {
        const result = await runStage7aCommandAsync({
          commandId: 'acquire:dividend-low-vol-stock-v3-stage7a-data',
          alias: producer.alias,
          argv: producer.argv,
          cwd: BACKEND_ROOT,
          env: lockEnv,
          deterministic: false,
          logDir: join(sessionRoot, 'session', 'logs'),
          onSpawn: (pid) => {
            writerLock.registerChild(pid);
          },
        });
        records.push(result.record);
        producerProcesses.push({
          alias: producer.alias,
          pid: result.pid,
          exitCode: result.record.exitCode,
          signal: result.record.signal,
          startedAt: result.record.startedAt,
          finishedAt: result.record.finishedAt,
          alive: isProcessAlive(result.pid),
        });
        process.stdout.write(
          `Stage 7A producer ${producer.alias}: pid=${result.pid} exit=${result.record.exitCode} stdout=${result.record.stdoutBytes}B stderr=${result.record.stderrBytes}B\n`,
        );
      }
    }

    // --- 5. every producer exited BEFORE the writer phase is released -----
    const liveProducers = producerProcesses.filter((producer) => producer.alive);
    if (liveProducers.length > 0) {
      process.stderr.write(`the acquisition producers ${liveProducers.map((p) => p.pid).join(', ')} are still alive\n`);
      return 1;
    }
    writeFileSync(
      join(sessionRoot, 'session', 'producer-processes.json'),
      `${JSON.stringify({
        schemaVersion: 'dlv3.stage7a.producer-processes.v1',
        campaignId: CAMPAIGN_ID,
        attempt,
        producers: producerProcesses,
        allExitedBeforeBuild: true,
        rule: 'the build starts only after every acquisition child exited and the writer phase was released',
      }, null, 2)}\n`,
      'utf8',
    );
  } finally {
    // --- 6. the writer phase is released BEFORE the freeze -----------------
    writerLock.release();
    process.stdout.write('Stage 7A writer phase released\n');
  }

  // --- 7. the frozen acquisition input ------------------------------------
  const frozen = freezeStage7aAcquisition({
    acquisitionRoot,
    manifestPath: frozenManifestPath,
    campaignId: CAMPAIGN_ID,
    stageId: 'STAGE7A',
    attempt,
  });
  process.stdout.write(
    `Stage 7A acquisition frozen: files=${frozen.fileCount} bytes=${frozen.totalBytes} digest=${frozen.manifestDigest}\n`,
  );

  // --- 8. the build: a separate process that takes the read/freeze lock ----
  const buildScript = join(BACKEND_ROOT, 'scripts', 'research', 'dividend-low-vol-stock-v3', 'dlv3-data-7a-build.ts');
  const tsx = join(BACKEND_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const buildEnv = { ...process.env };
  // the build NEVER inherits the writer token: it claims the read/freeze lock
  // itself and proves that zero writers are active
  delete buildEnv[STAGE7A_LOCK_TOKEN_ENV];
  delete buildEnv['DLV3_STAGE7A_LOCK_FILE'];
  const build = await runStage7aCommandAsync({
    commandId: 'run:dividend-low-vol-stock-v3-stage7a-data',
    alias: 'build:stage7a-candidate',
    argv: [
      'node', tsx, buildScript,
      '--acquisition-root', acquisitionRoot,
      '--root', candidateRoot,
      '--run-id', runId,
      '--attempt', attempt,
      '--frozen-manifest', frozenManifestPath,
      '--campaign-id', CAMPAIGN_ID,
    ],
    cwd: BACKEND_ROOT,
    env: buildEnv,
    deterministic: true,
    logDir: join(sessionRoot, 'session', 'logs'),
  });
  records.push(build.record);
  process.stdout.write(`Stage 7A build: exit=${build.record.exitCode}\n`);

  // --- 9. the command records ---------------------------------------------
  appendStage7aCommandRecords(join(sessionRoot, 'session', 'command-records.json'), records);

  // --- 10. the acquisition coverage after the resume ----------------------
  const coverage: Record<string, { planned: number; withPayload: number; missing: number }> = {};
  for (const domain of ['membership', 'security_master', 'raw_ohlc', 'fundamentals_profit', 'fundamentals_cashflow', 'industry', 'corporate_actions', 'benchmark', 'proxy_series']) {
    const planDir = join(acquisitionRoot, domain, 'plan');
    if (!existsSync(planDir)) {
      coverage[domain] = { planned: 0, withPayload: 0, missing: 0 };
      continue;
    }
    const plannedKeys = readdirSync(planDir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length));
    const withPayload = plannedKeys.filter((key) => existsSync(join(acquisitionRoot, domain, key, 'payload.json'))).length;
    coverage[domain] = { planned: plannedKeys.length, withPayload, missing: plannedKeys.length - withPayload };
  }
  writeFileSync(
    join(sessionRoot, 'session', 'acquisition-coverage.json'),
    `${JSON.stringify({
      schemaVersion: 'dlv3.stage7a.acquisition-coverage.v1',
      campaignId: CAMPAIGN_ID,
      attempt,
      acquisitionRoot,
      frozenManifestDigest: frozen.manifestDigest,
      frozenFileCount: frozen.fileCount,
      coverage,
      rule: 'a missing partition stays in its denominator; it is never silently dropped',
    }, null, 2)}\n`,
    'utf8',
  );

  // the frozen file list is published for the reviewer
  writeFileSync(
    join(sessionRoot, 'session', 'frozen-input-files.csv'),
    `path,sha256,bytes\n${frozen.files.map((file) => `${file.path},${file.sha256},${file.bytes}`).join('\n')}\n`,
    'utf8',
  );
  return build.record.exitCode === 0 ? 0 : build.record.exitCode;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(1);
  },
);
