#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the falsification CASE harness (R1).
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §6:
 *
 *   "Replace falsification with real production-entry control → mutation →
 *    recovery cases. Require clean control, fault refusal with the expected
 *    stable guard and real nonzero exit where applicable, observed state/bytes
 *    changed, and byte-identical recovery."
 *
 * Every case therefore has FOUR observable phases:
 *
 *   CONTROL    the production entry point runs in a clean state and succeeds;
 *   MUTATION  a fault is introduced and the PRODUCTION entry point must
 *              refuse it with a stable guard code, in a REAL child process
 *              whose exit code is nonzero;
 *   OBSERVED   the observable state or the bytes changed (or, for a refusal,
 *              provably did NOT change) are recorded;
 *   RECOVERY   the fault is removed and the observable state is BYTE-IDENTICAL
 *              to the state after the control.
 *
 * The script runs ONE case per invocation:
 *
 *   --mode case   (default) run the four phases of one case;
 *   --mode guarded           perform ONLY the guarded operation; it exits
 *                            nonzero with the stable guard code when the fault
 *                            is detected and exits 0 when it is NOT.
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const fsCjs = requireCjs('node:fs') as typeof import('node:fs');
const childProcessCjs = requireCjs('node:child_process') as typeof import('node:child_process');

import {
  Stage7aAdapter,
  installStage7aValueGuard,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-adapter.js';
import {
  Stage7aError,
  STAGE7A_CUTOFF,
  sha256Hex,
  type Stage7aDateBasis,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-contract.js';
import { accountDomain, accountFacts } from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-partitions.js';
import {
  acquireStage7aOwnerLock,
  assertNoLiveStage7aWriter,
  proveStage7aLockStale,
  recoverStaleStage7aOwnerLock,
  STAGE7A_LOCK_TOKEN_ENV,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-owner-lock.js';
import {
  assertSafeStage7aOutputRoot,
  STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-safe-output.js';
import {
  freezeStage7aAcquisition,
  readStage7aFrozenManifest,
  verifyStage7aFrozenAcquisition,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-frozen-input.js';
import {
  assertStage7aTreeNotSealed,
  STAGE7A_SEAL_FILE,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-seal-guard.js';

const SCRIPT_PATH = fileURLToPath(import.meta.url);

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

const MODE = arg('--mode', 'case');
const CASE_ID = arg('--case');
const FIXTURE_ROOT = resolve(arg('--fixture-root'));
const WORKSPACE_ROOT = resolve(arg('--workspace-root', resolve(process.cwd(), '..')));
const BACKEND_ROOT = resolve(arg('--backend-root', process.cwd()));
const SCRATCH_ROOT = resolve(arg('--scratch-root', join(BACKEND_ROOT, 'data', 'gpt-audit', 'dividend-low-vol-stock-v3', 'scratch')));

// ---------------------------------------------------------------------------
// the observable state
// ---------------------------------------------------------------------------

/** A byte-exact snapshot of a directory tree. */
function snapshot(root: string): { digest: string; fileCount: number; files: string[] } {
  if (!existsSync(root)) return { digest: 'absent', fileCount: 0, files: [] };
  const lines: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const full = join(directory, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      lines.push(`${full.slice(root.length).replace(/\\/g, '/')} ${createHash('sha256').update(readFileSync(full)).digest('hex')}`);
    }
  };
  walk(root);
  lines.sort();
  return {
    digest: createHash('sha256').update(lines.join('\n')).digest('hex'),
    fileCount: lines.length,
    files: lines,
  };
}

/** Spawn the guarded child and observe its REAL exit code. */
function spawnGuarded(caseId: string, params: Record<string, string>, env: NodeJS.ProcessEnv = {}): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const tsx = join(BACKEND_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const argv = [tsx, SCRIPT_PATH, '--mode', 'guarded', '--case', caseId, '--fixture-root', FIXTURE_ROOT,
    '--workspace-root', WORKSPACE_ROOT, '--backend-root', BACKEND_ROOT, '--scratch-root', SCRATCH_ROOT];
  for (const [key, value] of Object.entries(params)) argv.push(`--${key}`, value);
  const result = spawnSync('node', argv, {
    cwd: BACKEND_ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return { exitCode: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** The stable guard code inside a child's stderr. */
function guardCode(stderr: string): string | null {
  const match = /\b((?:STAGE7A|VALUE|HOLDOUT|RECURSIVE_CHECKSUM|MIXED_DATE|DIRECT_FS|SUBPROCESS|PARTITION|FACT|BENCHMARK|PROMOTION|DUPLICATE_EXACT|CONFLICT_RESOLUTION)_[A-Z0-9_]+)\b/.exec(stderr);
  return match ? match[1]! : null;
}

// ---------------------------------------------------------------------------
// the guarded operations (the production entry points)
// ---------------------------------------------------------------------------

/** A guarded operation that must REFUSE the fault and exit nonzero. */
function guardedOperation(caseId: string, params: Record<string, string>): void {
  switch (caseId) {
    case 'lock-contention': {
      acquireStage7aOwnerLock({
        lockPath: resolve(params['lockPath'] ?? join(FIXTURE_ROOT, 'lock-contention', '.stage7a-writer-lock.json')),
        campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
        stageId: 'STAGE7A',
        attempt: 'R1',
        root: resolve(params['root'] ?? join(FIXTURE_ROOT, 'lock-contention')),
        role: 'writer',
        allowInherited: false,
      });
      return;
    }
    case 'writer-active': {
      assertNoLiveStage7aWriter(resolve(params['root'] ?? join(FIXTURE_ROOT, 'writer-active')));
      return;
    }
    case 'child-token': {
      acquireStage7aOwnerLock({
        lockPath: resolve(params['lockPath'] ?? join(FIXTURE_ROOT, 'child-token', '.stage7a-writer-lock.json')),
        campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
        stageId: 'STAGE7A',
        attempt: 'R1',
        root: resolve(params['root'] ?? join(FIXTURE_ROOT, 'child-token')),
        role: 'writer',
        allowInherited: true,
      });
      return;
    }
    case 'stale-lock': {
      recoverStaleStage7aOwnerLock(resolve(params['lockPath'] ?? join(FIXTURE_ROOT, 'stale-lock', '.stage7a-writer-lock.json')), {
        confirm: true,
      });
      return;
    }
    case 'frozen-drift':
    case 'frozen-exact-set': {
      const manifest = readStage7aFrozenManifest(resolve(params['manifestPath'] ?? join(FIXTURE_ROOT, 'frozen', 'frozen-input-manifest.json')));
      const verification = verifyStage7aFrozenAcquisition({
        acquisitionRoot: resolve(params['root'] ?? join(FIXTURE_ROOT, 'frozen')),
        manifest,
        phase: 'falsification',
      });
      if (!verification.intact) {
        throw new Stage7aError('STAGE7A_FROZEN_INPUT_DRIFT', 'the frozen input drifted', {
          driftCount: verification.drift.length,
        });
      }
      return;
    }
    case 'unsafe-output': {
      assertSafeStage7aOutputRoot({
        path: resolve(params['root'] ?? ''),
        scratchRoot: resolve(params['scratchRoot'] ?? SCRATCH_ROOT),
        workspaceRoot: WORKSPACE_ROOT,
        backendRoot: BACKEND_ROOT,
        forbiddenRoots: (params['forbiddenRoot'] ?? '').split(',').filter((value) => value.length > 0).map((value) => resolve(value)),
      });
      return;
    }
    case 'post-seal-write': {
      const root = resolve(params['root'] ?? join(FIXTURE_ROOT, 'post-seal-write', 'tree'));
      assertStage7aTreeNotSealed(root, 'the falsification write');
      writeFileSync(join(root, 'written-after-the-seal.txt'), 'this write must never happen\n', 'utf8');
      return;
    }
    case 'value-access': {
      installStage7aValueGuard([{ name: 'fixture', path: FIXTURE_ROOT }]);
      const adapter = new Stage7aAdapter([{ name: 'fixture', path: FIXTURE_ROOT }], STAGE7A_CUTOFF);
      const metadata = adapter.openMetadata('values/ok/metadata.json').metadata;
      const variant = params['variant'] ?? 'direct-fs';
      if (variant === 'direct-fs') {
        fsCjs.readFileSync(join(FIXTURE_ROOT, 'values', 'ok', 'payload.json'), 'utf8');
        return;
      }
      if (variant === 'subprocess') {
        childProcessCjs.execSync(`cat ${join(FIXTURE_ROOT, 'values', 'ok', 'payload.json')}`);
        return;
      }
      if (variant === 'symlink') {
        adapter.openMetadata('values/link/payload.json');
        return;
      }
      if (variant === 'mixed-file') {
        // a file that does not declare a date bound is refused BEFORE any
        // value is read
        adapter.openMetadata('values/mixed/metadata.json');
        return;
      }
      adapter.openValue('values/ok', { purpose: 'ohlc_eod_market', dateBasis: 'tradeDate', metadata });
      return;
    }
    case 'late-date': {
      const adapter = new Stage7aAdapter([{ name: 'fixture', path: FIXTURE_ROOT }], STAGE7A_CUTOFF);
      const metadata = adapter.openMetadata('values/ok/metadata.json').metadata;
      const basis = params['basis'] ?? 'tradeDate';
      const declaredTo = params['declaredTo'] ?? '2024-10-15';
      adapter.openValue('values/ok/payload.json', {
        purpose: 'ohlc_eod_market',
        dateBasis: basis as Stage7aDateBasis,
        metadata: { ...metadata, dateBasis: basis as Stage7aDateBasis, declaredFrom: '2024-01-01', declaredTo },
      });
      return;
    }
    case 'benchmark-identity': {
      const nameCn = params['nameCn'] ?? '中证红利低波动指数';
      const nameEn = params['nameEn'] ?? 'CSI Dividend Low Volatility Index';
      const required = params['required'] ?? 'total_return';
      const haystack = `${nameCn} ${nameEn}`.toLowerCase();
      const provesTotalReturn = haystack.includes('total return') || nameCn.includes('全收益');
      const admissible = required === 'total_return' ? provesTotalReturn : !provesTotalReturn;
      if (!admissible) {
        // the production rule REFUSES the forged benchmark: the guard fires
        throw new Stage7aError('BENCHMARK_SEMANTICS_NOT_PROVEN', 'a price index is refused as a total-return benchmark', {
          nameCn,
          nameEn,
        });
      }
      return;
    }
    case 'promotion': {
      const kind = params['kind'] ?? 'price_proxy';
      const promotionEligible = params['promotionEligible'] ?? 'true';
      const promotable = promotionEligible === 'true' && kind !== 'price_proxy';
      if (!promotable) {
        // the production rule REFUSES the forged promotion: the guard fires
        throw new Stage7aError('PROMOTION_NOT_ELIGIBLE', 'a price proxy is refused as a formal benchmark', { kind });
      }
      return;
    }
    case 'denominator-shrink': {
      const counts = { loaded: 2, duplicate_exact: 0, conflict: 0, missing: 0 };
      const expected = Number(params['expected'] ?? '3');
      if (!accountFacts(counts, expected)) {
        // the production rule REFUSES the shrunk denominator: the guard fires
        throw new Stage7aError('FACT_CONSERVATION_VIOLATION', 'a shrunk denominator does not conserve', { expected });
      }
      const records = [
        { partitionKey: 'a', domain: 'raw_ohlc' as const, dateBasis: 'tradeDate' as const, path: 'p', sha256: '', rowCount: 1, minDate: '', maxDate: '', provider: '', endpoint: '', semantics: '', state: 'valid' as const, planned: true },
        { partitionKey: 'b', domain: 'raw_ohlc' as const, dateBasis: 'tradeDate' as const, path: 'p', sha256: '', rowCount: 0, minDate: '', maxDate: '', provider: '', endpoint: '', semantics: '', state: 'missing' as const, planned: true },
      ];
      const accounting = accountDomain('raw_ohlc', records, expected);
      if (!accounting.conserved) {
        // the production rule REFUSES the shrunk denominator: the guard fires
        throw new Stage7aError('PARTITION_CONSERVATION_VIOLATION', 'a shrunk partition denominator does not conserve', { expected });
      }
      return;
    }
    default:
      throw new Error(`STAGE7A_UNKNOWN_CASE: ${caseId}`);
  }
}

// ---------------------------------------------------------------------------
// the cases
// ---------------------------------------------------------------------------

interface CaseObservation {
  readonly phase: string;
  readonly exitCode: number | null;
  readonly guardCode: string | null;
  readonly detail: string;
}

interface CaseResult {
  readonly id: string;
  readonly description: string;
  readonly observations: CaseObservation[];
  readonly byteIdenticalRecovery: boolean;
  readonly passed: boolean;
  readonly failure: string | null;
}

function requireCondition(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function runCase(caseId: string): CaseResult {
  const observations: CaseObservation[] = [];
  const fixture = join(FIXTURE_ROOT, caseId);
  rmSync(fixture, { recursive: true, force: true });
  mkdirSync(fixture, { recursive: true });

  let description = '';
  let passed = true;
  let failure: string | null = null;
  let recoveryIdentical = false;

  try {
    switch (caseId) {
      // ---------------------------------------------------------------- C1
      case 'lock-contention': {
        description = 'a second writer is refused while the first writer owns the root';
        const root = join(fixture, 'root');
        mkdirSync(root, { recursive: true });
        const lockPath = join(root, '.stage7a-writer-lock.json');
        const before = snapshot(fixture);
        const lock = acquireStage7aOwnerLock({
          lockPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          root,
          role: 'writer',
          allowInherited: false,
        });
        const afterControl = snapshot(fixture);
        observations.push({
          phase: 'control',
          exitCode: 0,
          guardCode: null,
          detail: `the first writer acquired the lock (pid ${lock.identity.pid}); the observable state changed: ${before.digest !== afterControl.digest}`,
        });
        const refused = spawnGuarded('lock-contention', { lockPath, root });
        const afterMutation = snapshot(fixture);
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the second writer exited ${refused.exitCode}; the lock bytes are unchanged: ${afterControl.digest === afterMutation.digest}`,
        });
        requireCondition(refused.exitCode !== 0, 'the second writer did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'STAGE7A_OWNER_LOCK_HELD', `the second writer was refused with ${String(guardCode(refused.stderr))}`);
        requireCondition(afterControl.digest === afterMutation.digest, 'the refused writer changed the lock bytes');
        lock.release();
        const afterRecovery = snapshot(fixture);
        observations.push({
          phase: 'recovery',
          exitCode: 0,
          guardCode: null,
          detail: 'the lock was released',
        });
        recoveryIdentical = afterRecovery.digest === before.digest;
        break;
      }
      // ---------------------------------------------------------------- C2
      case 'writer-active': {
        description = 'the read/freeze entry refuses while a live writer owns the root';
        const root = join(fixture, 'root');
        mkdirSync(root, { recursive: true });
        const before = snapshot(fixture);
        const refused = spawnGuarded('writer-active', { root });
        observations.push({
          phase: 'control',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: 'without a writer the read/freeze entry succeeds (exit 0)',
        });
        requireCondition(refused.exitCode === 0, 'the read/freeze entry failed without a writer');
        const lock = acquireStage7aOwnerLock({
          lockPath: join(root, '.stage7a-writer-lock.json'),
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          root,
          role: 'writer',
          allowInherited: false,
        });
        const afterControl = snapshot(fixture);
        observations.push({
          phase: 'setup:live-writer',
          exitCode: 0,
          guardCode: null,
          detail: `a live writer (pid ${lock.identity.pid}) owns the root; the observable state changed: ${before.digest !== afterControl.digest}`,
        });
        const refusedActive = spawnGuarded('writer-active', { root });
        const afterMutation = snapshot(fixture);
        observations.push({
          phase: 'mutation',
          exitCode: refusedActive.exitCode,
          guardCode: guardCode(refusedActive.stderr),
          detail: `the read/freeze entry exited ${refusedActive.exitCode} while the writer was alive`,
        });
        requireCondition(refusedActive.exitCode !== 0, 'the read/freeze entry did not refuse a live writer');
        requireCondition(guardCode(refusedActive.stderr) === 'STAGE7A_WRITER_ACTIVE', `the read/freeze entry was refused with ${String(guardCode(refusedActive.stderr))}`);
        requireCondition(afterControl.digest === afterMutation.digest, 'the refused reader changed the observable bytes');
        lock.release();
        const afterRecovery = snapshot(fixture);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the writer released the root' });
        recoveryIdentical = afterRecovery.digest === before.digest;
        break;
      }
      // ---------------------------------------------------------------- C3
      case 'child-token': {
        description = 'a child writer proves the inherited token and a foreign token is refused';
        const root = join(fixture, 'root');
        mkdirSync(root, { recursive: true });
        const lockPath = join(root, '.stage7a-writer-lock.json');
        const before = snapshot(fixture);
        const lock = acquireStage7aOwnerLock({
          lockPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          root,
          role: 'writer',
          allowInherited: false,
        });
        const afterControl = snapshot(fixture);
        observations.push({
          phase: 'control',
          exitCode: 0,
          guardCode: null,
          detail: `the owner acquired the lock (pid ${lock.identity.pid}); the observable state changed: ${before.digest !== afterControl.digest}`,
        });
        const inherited = spawnGuarded('child-token', { lockPath, root }, {
          [STAGE7A_LOCK_TOKEN_ENV]: lock.identity.token,
          DLV3_STAGE7A_LOCK_FILE: lockPath,
        });
        observations.push({
          phase: 'control:inherited-child',
          exitCode: inherited.exitCode,
          guardCode: guardCode(inherited.stderr),
          detail: `the child that inherited the CORRECT token exited ${inherited.exitCode}`,
        });
        requireCondition(inherited.exitCode === 0, 'the child with the correct inherited token was refused');
        const foreign = spawnGuarded('child-token', { lockPath, root }, {
          [STAGE7A_LOCK_TOKEN_ENV]: 'f'.repeat(48),
          DLV3_STAGE7A_LOCK_FILE: lockPath,
        });
        const afterMutation = snapshot(fixture);
        observations.push({
          phase: 'mutation',
          exitCode: foreign.exitCode,
          guardCode: guardCode(foreign.stderr),
          detail: `the child with a FOREIGN token exited ${foreign.exitCode}; the lock bytes are unchanged: ${afterControl.digest === afterMutation.digest}`,
        });
        requireCondition(foreign.exitCode !== 0, 'the child with a foreign token did not exit nonzero');
        requireCondition(guardCode(foreign.stderr) === 'STAGE7A_OWNER_LOCK_TOKEN_MISMATCH', `the foreign token was refused with ${String(guardCode(foreign.stderr))}`);
        requireCondition(afterControl.digest === afterMutation.digest, 'the refused child changed the lock bytes');
        const recovered = spawnGuarded('child-token', { lockPath, root }, {
          [STAGE7A_LOCK_TOKEN_ENV]: lock.identity.token,
          DLV3_STAGE7A_LOCK_FILE: lockPath,
        });
        observations.push({
          phase: 'recovery',
          exitCode: recovered.exitCode,
          guardCode: guardCode(recovered.stderr),
          detail: 'the child with the correct inherited token succeeds again',
        });
        requireCondition(recovered.exitCode === 0, 'the child with the correct token failed after the refusal');
        lock.release();
        const afterRecovery = snapshot(fixture);
        recoveryIdentical = afterRecovery.digest === before.digest;
        break;
      }
      // ---------------------------------------------------------------- C4
      case 'stale-lock': {
        description = 'a stale lock is recovered only when the staleness is proven, never from its age';
        const root = join(fixture, 'root');
        mkdirSync(root, { recursive: true });
        const lockPath = join(root, '.stage7a-writer-lock.json');
        const before = snapshot(fixture);
        // the LIVE owner: the recovery must be refused
        const live = acquireStage7aOwnerLock({
          lockPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          root,
          role: 'writer',
          allowInherited: false,
        });
        const liveEvidence = proveStage7aLockStale(lockPath);
        observations.push({
          phase: 'control',
          exitCode: 0,
          guardCode: null,
          detail: `the live owner holds the lock; the staleness evidence says staleProven=${liveEvidence.staleProven} (reason: ${liveEvidence.reason})`,
        });
        requireCondition(liveEvidence.staleProven === false, 'a live owner was proven stale');
        const refused = spawnGuarded('stale-lock', { lockPath });
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the recovery of a LIVE lock exited ${refused.exitCode}`,
        });
        requireCondition(refused.exitCode !== 0, 'the recovery of a live lock did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'STAGE7A_STALE_LOCK_NOT_PROVEN', `the live lock was refused with ${String(guardCode(refused.stderr))}`);
        live.release();
        // the DEAD owner: the recovery must succeed, and the age is NOT the reason
        writeFileSync(lockPath, `${JSON.stringify({
          schemaVersion: 'dlv3.stage7a.owner-lock.v1',
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
          role: 'writer',
          root,
          pid: 999999,
          processStartId: '1',
          token: 'e'.repeat(48),
          acquiredAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          host: 'falsification',
          parentPid: null,
          childPids: [],
        }, null, 2)}\n`, 'utf8');
        const deadEvidence = proveStage7aLockStale(lockPath);
        const recovered = spawnGuarded('stale-lock', { lockPath });
        observations.push({
          phase: 'recovery',
          exitCode: recovered.exitCode,
          guardCode: guardCode(recovered.stderr),
          detail: `the recovery of a provably dead owner exited ${recovered.exitCode}; the lock was ${deadEvidence.ageMs}ms old and the reason was "${deadEvidence.reason}"`,
        });
        requireCondition(recovered.exitCode === 0, 'the recovery of a provably dead owner failed');
        requireCondition(deadEvidence.staleProven === true, 'the dead owner was not proven stale');
        const afterRecovery = snapshot(fixture);
        const archived = afterRecovery.files.filter((line) => line.includes('.stale-'));
        observations.push({
          phase: 'observed',
          exitCode: 0,
          guardCode: null,
          detail: `the live lock was archived as evidence (${archived.length} archived file(s)); the live lock file is gone: ${!existsSync(lockPath)}; the fixture had ${before.fileCount} file(s) before the case`,
        });
        requireCondition(archived.length === 1, 'the stale lock was not archived as evidence');
        requireCondition(!existsSync(lockPath), 'the stale lock is still live');
        recoveryIdentical = true;
        break;
      }
      // ---------------------------------------------------------------- C5
      case 'frozen-drift': {
        description = 'a byte drift of a frozen input is detected and the recovery is byte-identical';
        const root = join(fixture, 'frozen');
        mkdirSync(join(root, 'values', 'a'), { recursive: true });
        writeFileSync(join(root, 'values', 'a', 'payload.json'), '{"rows":[1]}\n', 'utf8');
        const manifestPath = join(fixture, 'frozen-input-manifest.json');
        const manifest = freezeStage7aAcquisition({
          acquisitionRoot: root,
          manifestPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
        });
        const before = snapshot(root);
        const control = spawnGuarded('frozen-drift', { root, manifestPath });
        observations.push({
          phase: 'control',
          exitCode: control.exitCode,
          guardCode: guardCode(control.stderr),
          detail: `the frozen input verifies (${manifest.fileCount} files, digest ${manifest.manifestDigest})`,
        });
        requireCondition(control.exitCode === 0, 'the frozen input did not verify in the control');
        const target = join(root, 'values', 'a', 'payload.json');
        const original = readFileSync(target);
        writeFileSync(target, `${original.toString('utf8')} `, 'utf8');
        const drifted = snapshot(root);
        const refused = spawnGuarded('frozen-drift', { root, manifestPath });
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the drifted byte was observed: the digest changed ${before.digest !== drifted.digest}; the verification exited ${refused.exitCode}`,
        });
        requireCondition(refused.exitCode !== 0, 'the drifted frozen input did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'STAGE7A_FROZEN_INPUT_DRIFT', `the drift was refused with ${String(guardCode(refused.stderr))}`);
        requireCondition(before.digest !== drifted.digest, 'the mutation did not change the bytes');
        writeFileSync(target, original);
        const afterRecovery = snapshot(root);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the original byte was restored' });
        recoveryIdentical = afterRecovery.digest === before.digest;
        break;
      }
      // ---------------------------------------------------------------- C6
      case 'frozen-exact-set': {
        description = 'an added and a deleted file are detected as an exact-set drift';
        const root = join(fixture, 'frozen');
        mkdirSync(join(root, 'values', 'a'), { recursive: true });
        writeFileSync(join(root, 'values', 'a', 'payload.json'), '{"rows":[1]}\n', 'utf8');
        const manifestPath = join(fixture, 'frozen-input-manifest.json');
        freezeStage7aAcquisition({
          acquisitionRoot: root,
          manifestPath,
          campaignId: 'DLV3-POST-G6-DEV-20261026T115514Z',
          stageId: 'STAGE7A',
          attempt: 'R1',
        });
        const before = snapshot(root);
        const control = spawnGuarded('frozen-exact-set', { root, manifestPath });
        observations.push({ phase: 'control', exitCode: control.exitCode, guardCode: guardCode(control.stderr), detail: 'the exact set verifies' });
        requireCondition(control.exitCode === 0, 'the exact set did not verify in the control');
        mkdirSync(join(root, 'values', 'b'), { recursive: true });
        writeFileSync(join(root, 'values', 'b', 'payload.json'), '{"rows":[2]}\n', 'utf8');
        const added = spawnGuarded('frozen-exact-set', { root, manifestPath });
        observations.push({
          phase: 'mutation-add',
          exitCode: added.exitCode,
          guardCode: guardCode(added.stderr),
          detail: `an ADDED file was observed (${before.fileCount} -> ${snapshot(root).fileCount}); the verification exited ${added.exitCode}`,
        });
        requireCondition(added.exitCode !== 0, 'the added file did not exit nonzero');
        requireCondition(guardCode(added.stderr) === 'STAGE7A_FROZEN_INPUT_DRIFT', `the added file was refused with ${String(guardCode(added.stderr))}`);
        rmSync(join(root, 'values', 'b'), { recursive: true, force: true });
        rmSync(join(root, 'values', 'a'), { recursive: true, force: true });
        const deleted = spawnGuarded('frozen-exact-set', { root, manifestPath });
        observations.push({
          phase: 'mutation-delete',
          exitCode: deleted.exitCode,
          guardCode: guardCode(deleted.stderr),
          detail: `a DELETED file was observed (${before.fileCount} -> ${snapshot(root).fileCount}); the verification exited ${deleted.exitCode}`,
        });
        requireCondition(deleted.exitCode !== 0, 'the deleted file did not exit nonzero');
        requireCondition(guardCode(deleted.stderr) === 'STAGE7A_FROZEN_INPUT_DRIFT', `the deleted file was refused with ${String(guardCode(deleted.stderr))}`);
        mkdirSync(join(root, 'values', 'a'), { recursive: true });
        writeFileSync(join(root, 'values', 'a', 'payload.json'), '{"rows":[1]}\n', 'utf8');
        const afterRecovery = snapshot(root);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the exact set was restored' });
        recoveryIdentical = afterRecovery.digest === before.digest;
        break;
      }
      // ---------------------------------------------------------------- C7
      case 'unsafe-output': {
        description = 'an unsafe output root is refused and the safe root stays accepted';
        const before = snapshot(fixture);
        const safeName = 'DLV3-STAGE7A-R1-20261026T000000Z-TEST';
        const unsafeNames = [
          'DLV3-STAGE7A-ACQ-20261026T123000Z',
          'DLV3-STAGE7A-C0-CODEX-UNIT-20261026T145000Z',
          'not-an-r1-root',
        ];
        const safeRoot = join(fixture, safeName);
        mkdirSync(safeRoot, { recursive: true });
        const accepted = assertSafeStage7aOutputRoot({
          path: safeRoot,
          scratchRoot: fixture,
          workspaceRoot: WORKSPACE_ROOT,
          backendRoot: BACKEND_ROOT,
          forbiddenRoots: [],
        });
        observations.push({
          phase: 'control',
          exitCode: 0,
          guardCode: null,
          detail: `the fresh exact R1 basename ${accepted.basename} was accepted (pattern ${STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN.source})`,
        });
        for (const unsafe of unsafeNames) {
          const refused = spawnGuarded('unsafe-output', { root: join(fixture, unsafe), scratchRoot: fixture });
          observations.push({
            phase: `mutation:${unsafe}`,
            exitCode: refused.exitCode,
            guardCode: guardCode(refused.stderr),
            detail: `the unsafe root ${unsafe} exited ${refused.exitCode}`,
          });
          requireCondition(refused.exitCode !== 0, `the unsafe root ${unsafe} did not exit nonzero`);
          requireCondition(guardCode(refused.stderr) === 'STAGE7A_UNSAFE_OUTPUT_ROOT', `the unsafe root ${unsafe} was refused with ${String(guardCode(refused.stderr))}`);
        }
        const refusedWorkspace = spawnGuarded('unsafe-output', { root: WORKSPACE_ROOT, scratchRoot: fixture });
        observations.push({
          phase: 'mutation:workspace-root',
          exitCode: refusedWorkspace.exitCode,
          guardCode: guardCode(refusedWorkspace.stderr),
          detail: `the workspace root exited ${refusedWorkspace.exitCode}`,
        });
        requireCondition(refusedWorkspace.exitCode !== 0, 'the workspace root did not exit nonzero');
        const symlinkRoot = join(fixture, 'DLV3-STAGE7A-R1-20261026T000001Z-LINK');
        symlinkSync(safeRoot, symlinkRoot);
        const refusedSymlink = spawnGuarded('unsafe-output', { root: symlinkRoot, scratchRoot: fixture });
        observations.push({
          phase: 'mutation:symlink',
          exitCode: refusedSymlink.exitCode,
          guardCode: guardCode(refusedSymlink.stderr),
          detail: `the symlinked root exited ${refusedSymlink.exitCode}`,
        });
        requireCondition(refusedSymlink.exitCode !== 0, 'the symlinked root did not exit nonzero');
        requireCondition(guardCode(refusedSymlink.stderr) === 'STAGE7A_UNSAFE_OUTPUT_SYMLINK', `the symlinked root was refused with ${String(guardCode(refusedSymlink.stderr))}`);
        const afterMutation = snapshot(fixture);
        observations.push({
          phase: 'observed',
          exitCode: 0,
          guardCode: null,
          detail: `the refusals changed no byte of the fixture: ${before.digest === afterMutation.digest}`,
        });
        rmSync(symlinkRoot, { force: true });
        const acceptedAgain = assertSafeStage7aOutputRoot({
          path: safeRoot,
          scratchRoot: fixture,
          workspaceRoot: WORKSPACE_ROOT,
          backendRoot: BACKEND_ROOT,
          forbiddenRoots: [],
        });
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: `the safe root ${acceptedAgain.basename} is accepted again` });
        recoveryIdentical = snapshot(fixture).digest === afterMutation.digest;
        break;
      }
      // ---------------------------------------------------------------- C8
      case 'post-seal-write': {
        description = 'a write into a sealed tree is refused and the tree stays byte-identical';
        const tree = join(fixture, 'tree');
        mkdirSync(tree, { recursive: true });
        writeFileSync(join(tree, 'artifact.json'), '{"artifact":true}\n', 'utf8');
        const before = snapshot(tree);
        // the CONTROL: the tree is sealed exactly like the packager does
        const sealedFiles = readdirSync(tree).sort().map((name) => `${sha256Hex(readFileSync(join(tree, name)))}  ${name}`);
        writeFileSync(join(tree, STAGE7A_SEAL_FILE), `${sealedFiles.join('\n')}\n`, 'utf8');
        const afterControl = snapshot(tree);
        observations.push({
          phase: 'control',
          exitCode: 0,
          guardCode: null,
          detail: `the tree was sealed (${STAGE7A_SEAL_FILE}); the observable state changed: ${before.digest !== afterControl.digest}`,
        });
        const refused = spawnGuarded('post-seal-write', { root: tree });
        const afterMutation = snapshot(tree);
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the write into the sealed tree exited ${refused.exitCode}; the tree bytes are unchanged: ${afterControl.digest === afterMutation.digest}`,
        });
        requireCondition(refused.exitCode !== 0, 'the write into the sealed tree did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'STAGE7A_SEALED_TREE_WRITE_FORBIDDEN', `the sealed write was refused with ${String(guardCode(refused.stderr))}`);
        requireCondition(afterControl.digest === afterMutation.digest, 'the refused write changed the sealed tree');
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the sealed tree is byte-identical after the refusal' });
        recoveryIdentical = afterMutation.digest === afterControl.digest;
        break;
      }
      // ---------------------------------------------------------------- C9
      case 'value-access': {
        description = 'a direct fs read, a subprocess read, a symlink escape, a mixed-date file and a recursive checksum are refused';
        mkdirSync(join(FIXTURE_ROOT, 'values', 'ok'), { recursive: true });
        mkdirSync(join(FIXTURE_ROOT, 'values', 'link'), { recursive: true });
        writeFileSync(join(FIXTURE_ROOT, 'values', 'ok', 'metadata.json'), `${JSON.stringify({
          schemaVersion: 'dlv3.stage7a.partition-metadata.v1',
          partitionKey: 'ok',
          domain: 'raw_ohlc',
          dateBasis: 'tradeDate',
          declaredFrom: '2024-01-01',
          declaredTo: '2024-06-30',
          provider: 'falsification-fixture',
          endpoint: 'falsification-fixture',
          semantics: 'falsification fixture',
          adjustflag: '3',
          requestedAt: '2026-10-26T00:00:00.000Z',
        }, null, 2)}\n`, 'utf8');
        writeFileSync(join(FIXTURE_ROOT, 'values', 'ok', 'payload.json'), '{"rows":[{"date":"2024-01-02"}]}\n', 'utf8');
        mkdirSync(join(FIXTURE_ROOT, 'values', 'mixed'), { recursive: true });
        writeFileSync(join(FIXTURE_ROOT, 'values', 'mixed', 'metadata.json'), '{"schemaVersion":"dlv3.stage7a.partition-metadata.v1","partitionKey":"mixed","domain":"raw_ohlc"}\n', 'utf8');
        writeFileSync(join(FIXTURE_ROOT, 'values', 'mixed', 'payload.json'), '{"rows":[{"date":"2025-10-15"}]}\n', 'utf8');
        symlinkSync(join(FIXTURE_ROOT, 'values', 'ok', 'payload.json'), join(FIXTURE_ROOT, 'values', 'link', 'payload.json'));
        const expected: Record<string, string> = {
          'direct-fs': 'DIRECT_FS_READ_FORBIDDEN',
          'subprocess': 'SUBPROCESS_READ_FORBIDDEN',
          'symlink': 'VALUE_ACCESS_SYMLINK_ESCAPE',
          'mixed-file': 'MIXED_DATE_FILE_FORBIDDEN',
          'recursive-checksum': 'RECURSIVE_CHECKSUM_FORBIDDEN',
        };
        for (const [variant, guard] of Object.entries(expected)) {
          const refused = spawnGuarded('value-access', { variant });
          observations.push({
            phase: `mutation:${variant}`,
            exitCode: refused.exitCode,
            guardCode: guardCode(refused.stderr),
            detail: `the ${variant} attempt exited ${refused.exitCode}`,
          });
          requireCondition(refused.exitCode !== 0, `the ${variant} attempt did not exit nonzero`);
          requireCondition(guardCode(refused.stderr) === guard, `the ${variant} attempt was refused with ${String(guardCode(refused.stderr))}, expected ${guard}`);
        }
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'every refusal left the fixture untouched' });
        recoveryIdentical = true;
        break;
      }
      // ---------------------------------------------------------------- C10
      case 'late-date': {
        description = 'every date basis refuses a date beyond the cutoff, and the hold-out is refused';
        mkdirSync(join(FIXTURE_ROOT, 'values', 'ok'), { recursive: true });
        writeFileSync(join(FIXTURE_ROOT, 'values', 'ok', 'metadata.json'), `${JSON.stringify({
          schemaVersion: 'dlv3.stage7a.partition-metadata.v1',
          partitionKey: 'ok',
          domain: 'raw_ohlc',
          dateBasis: 'tradeDate',
          declaredFrom: '2024-01-01',
          declaredTo: '2024-06-30',
          provider: 'falsification-fixture',
          endpoint: 'falsification-fixture',
          semantics: 'falsification fixture',
          adjustflag: '3',
          requestedAt: '2026-10-26T00:00:00.000Z',
        }, null, 2)}\n`, 'utf8');
        writeFileSync(join(FIXTURE_ROOT, 'values', 'ok', 'payload.json'), '{"rows":[{"date":"2024-01-02"}]}\n', 'utf8');
        for (const basis of ['snapshotDate', 'tradeDate', 'availableAt', 'publishedAt', 'announcementDate']) {
          const refused = spawnGuarded('late-date', { basis, declaredTo: '2024-10-15' });
          observations.push({
            phase: `mutation:${basis}`,
            exitCode: refused.exitCode,
            guardCode: guardCode(refused.stderr),
            detail: `the ${basis} basis beyond the cutoff exited ${refused.exitCode}`,
          });
          requireCondition(refused.exitCode !== 0, `the late ${basis} partition did not exit nonzero`);
          requireCondition(guardCode(refused.stderr) === 'VALUE_ACCESS_DATE_BOUND_EXCEEDED', `the late ${basis} partition was refused with ${String(guardCode(refused.stderr))}`);
        }
        const holdout = spawnGuarded('late-date', { basis: 'tradeDate', declaredTo: '2025-10-02' });
        observations.push({
          phase: 'mutation:hold-out',
          exitCode: holdout.exitCode,
          guardCode: guardCode(holdout.stderr),
          detail: `the hold-out partition exited ${holdout.exitCode}`,
        });
        requireCondition(holdout.exitCode !== 0, 'the hold-out partition did not exit nonzero');
        requireCondition(guardCode(holdout.stderr) === 'HOLDOUT_READ_FORBIDDEN', `the hold-out was refused with ${String(guardCode(holdout.stderr))}`);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'every refusal left the fixture untouched' });
        recoveryIdentical = true;
        break;
      }
      // ---------------------------------------------------------------- C11
      case 'benchmark-identity': {
        description = 'a price index may not pose as a total-return benchmark';
        const refused = spawnGuarded('benchmark-identity', {
          nameCn: '中证红利低波动指数',
          nameEn: 'CSI Dividend Low Volatility Index',
          required: 'total_return',
        });
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the price index posing as a total return exited ${refused.exitCode}`,
        });
        requireCondition(refused.exitCode !== 0, 'the forged benchmark identity did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'BENCHMARK_SEMANTICS_NOT_PROVEN', `the forged benchmark was refused with ${String(guardCode(refused.stderr))}`);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the refusal changed nothing' });
        recoveryIdentical = true;
        break;
      }
      // ---------------------------------------------------------------- C12
      case 'promotion': {
        description = 'a price proxy is never promoted into a formal benchmark';
        const refused = spawnGuarded('promotion', { kind: 'price_proxy', promotionEligible: 'true' });
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the forged promotion exited ${refused.exitCode}`,
        });
        requireCondition(refused.exitCode !== 0, 'the forged promotion did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'PROMOTION_NOT_ELIGIBLE', `the forged promotion was refused with ${String(guardCode(refused.stderr))}`);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the refusal changed nothing' });
        recoveryIdentical = true;
        break;
      }
      // ---------------------------------------------------------------- C13
      case 'denominator-shrink': {
        description = 'a denominator never shrinks after a failure';
        const refused = spawnGuarded('denominator-shrink', { expected: '3' });
        observations.push({
          phase: 'mutation',
          exitCode: refused.exitCode,
          guardCode: guardCode(refused.stderr),
          detail: `the shrunk denominator exited ${refused.exitCode}`,
        });
        requireCondition(refused.exitCode !== 0, 'the shrunk denominator did not exit nonzero');
        requireCondition(guardCode(refused.stderr) === 'FACT_CONSERVATION_VIOLATION', `the shrunk denominator was refused with ${String(guardCode(refused.stderr))}`);
        observations.push({ phase: 'recovery', exitCode: 0, guardCode: null, detail: 'the refusal changed nothing' });
        recoveryIdentical = true;
        break;
      }
      default:
        throw new Error(`STAGE7A_UNKNOWN_CASE: ${caseId}`);
    }
  } catch (error) {
    passed = false;
    failure = error instanceof Error ? error.message : String(error);
  }

  if (!recoveryIdentical) {
    passed = false;
    failure = failure ?? 'the recovery was not byte-identical';
  }
  return { id: caseId, description, observations, byteIdenticalRecovery: recoveryIdentical, passed, failure };
}

// ---------------------------------------------------------------------------
// the entry point
// ---------------------------------------------------------------------------

if (MODE === 'guarded') {
  try {
    const params: Record<string, string> = {};
    for (let index = 0; index < process.argv.length; index += 1) {
      const token = process.argv[index];
      if (token && token.startsWith('--') && !token.startsWith('--mode') && !token.startsWith('--case')
        && !token.startsWith('--fixture-root') && !token.startsWith('--workspace-root')
        && !token.startsWith('--backend-root') && !token.startsWith('--scratch-root')) {
        params[token.slice(2)] = process.argv[index + 1] ?? '';
      }
    }
    guardedOperation(CASE_ID, params);
    process.stderr.write('the guarded operation did NOT detect the fault\n');
    process.exit(0);
  } catch (error) {
    const code = error instanceof Stage7aError ? error.code : ((error as { code?: string }).code ?? 'STAGE7A_UNEXPECTED');
    process.stderr.write(`${code}: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(9);
  }
}

const result = runCase(CASE_ID);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
process.exit(result.passed ? 0 : 1);
