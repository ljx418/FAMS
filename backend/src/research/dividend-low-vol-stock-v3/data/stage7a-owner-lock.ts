/**
 * DLV3-800 / Stage 7A — the PROCESS-LEVEL EXCLUSIVE OWNER LOCK.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §2:
 *
 *   "Implement an exclusive process-level acquisition owner lock using atomic
 *    create. It must bind campaign, Stage 7A, R1, root, PID/process identity
 *    and token. A second writer must fail nonzero with a stable guard. Child
 *    writers inherit and prove the token; they may not independently claim the
 *    root. Stale-lock recovery must be explicit and evidence-backed, never
 *    inferred from age alone."
 *
 * The lock therefore:
 *
 *   * is CREATED with an atomic exclusive create (`open(..., 'wx')`), so two
 *     processes can never both believe they own the root;
 *   * BINDS the campaign id, the stage id, the attempt id, the absolute root,
 *     the owner PID, the PROCESS IDENTITY (the kernel start time of that PID,
 *     so a recycled PID can never impersonate the owner) and a random TOKEN;
 *   * is INHERITED by child writers through the environment: a child may only
 *     continue when it can prove the token of the on-disk lock; it may never
 *     claim the root on its own;
 *   * is RELEASED only by the process that created it;
 *   * may be RECOVERED only when the staleness is PROVEN by evidence: the
 *     recorded process identity is provably gone AND no live child writer is
 *     registered. The AGE of the lock is never a reason on its own.
 *
 * Every refusal raises a stable guard code. The codes are closed so a
 * reviewer can assert on them.
 */

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';

/** The environment variable that carries the inherited lock token. */
export const STAGE7A_LOCK_TOKEN_ENV = 'DLV3_STAGE7A_LOCK_TOKEN';

/** The environment variable that carries the inherited lock file path. */
export const STAGE7A_LOCK_FILE_ENV = 'DLV3_STAGE7A_LOCK_FILE';

/** The closed set of stable guard codes of the owner lock. */
export const STAGE7A_LOCK_ERROR_CODES = Object.freeze([
  'STAGE7A_OWNER_LOCK_HELD',
  'STAGE7A_OWNER_LOCK_TOKEN_MISSING',
  'STAGE7A_OWNER_LOCK_TOKEN_MISMATCH',
  'STAGE7A_OWNER_LOCK_BINDING_MISMATCH',
  'STAGE7A_OWNER_LOCK_IO',
  'STAGE7A_STALE_LOCK_NOT_PROVEN',
  'STAGE7A_WRITER_ACTIVE',
] as const);

export type Stage7aLockErrorCode = (typeof STAGE7A_LOCK_ERROR_CODES)[number];

export class Stage7aLockError extends Error {
  readonly code: Stage7aLockErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: Stage7aLockErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7aLockError';
    this.code = code;
    this.detail = detail;
  }
}

/** The role a lock holder has. */
export type Stage7aLockRole = 'writer' | 'reader';

/** The on-disk identity of a lock. */
export interface Stage7aLockIdentity {
  readonly schemaVersion: 'dlv3.stage7a.owner-lock.v1';
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly role: Stage7aLockRole;
  /** the absolute root the lock protects */
  readonly root: string;
  /** the owner PID */
  readonly pid: number;
  /** the kernel start time of the owner PID: the PROCESS IDENTITY */
  readonly processStartId: string | null;
  /** the random secret token of the lock */
  readonly token: string;
  readonly acquiredAt: string;
  readonly updatedAt: string;
  readonly host: string;
  readonly parentPid: number | null;
  /** the PIDs of the child writers this owner has spawned */
  readonly childPids: readonly number[];
}

/** The result of a successful lock acquisition. */
export interface Stage7aOwnerLock {
  readonly lockPath: string;
  readonly identity: Stage7aLockIdentity;
  /** true when the caller INHERITED the lock instead of creating it */
  readonly inherited: boolean;
  /** release the lock; only the creating process may release it */
  release(): void;
  /** record a child writer PID in the on-disk lock */
  registerChild(pid: number): void;
}

// ---------------------------------------------------------------------------
// process identity
// ---------------------------------------------------------------------------

/**
 * The kernel start time of a PID.
 *
 * It is the only reliable way to tell a live PID from a RECYCLED PID. It
 * returns null when the platform does not expose it; the caller then treats
 * the identity as unprovable and refuses a stale-lock recovery.
 */
export function readProcessStartId(pid: number): string | null {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // the comm field may contain spaces and parentheses: everything after the
    // LAST ')' starts at field 3 (state). starttime is field 22 -> index 19.
    const after = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    const value = after[19];
    return value === undefined || value === '' ? null : value;
  } catch {
    return null;
  }
}

/** True when a PID is alive (a permission error still means "it exists"). */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A short random token. */
function newToken(): string {
  return randomBytes(24).toString('hex');
}

// ---------------------------------------------------------------------------
// the lock file
// ---------------------------------------------------------------------------

function writeLockFile(lockPath: string, identity: Stage7aLockIdentity): void {
  mkdirSync(dirname(lockPath), { recursive: true });
  const handle = openSync(lockPath, 'wx');
  try {
    writeSync(handle, `${JSON.stringify(identity, null, 2)}\n`, 0, 'utf8');
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

/** Read the on-disk lock identity. */
export function readStage7aLockIdentity(lockPath: string): Stage7aLockIdentity {
  let raw: string;
  try {
    raw = readFileSync(lockPath, 'utf8');
  } catch (error) {
    throw new Stage7aLockError('STAGE7A_OWNER_LOCK_IO', `the owner lock ${lockPath} could not be read`, {
      lockPath,
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Stage7aLockError('STAGE7A_OWNER_LOCK_IO', `the owner lock ${lockPath} is not valid JSON`, {
      lockPath,
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  const identity = parsed as Stage7aLockIdentity;
  if (!identity || typeof identity.token !== 'string' || typeof identity.pid !== 'number') {
    throw new Stage7aLockError('STAGE7A_OWNER_LOCK_IO', `the owner lock ${lockPath} has no usable identity`, { lockPath });
  }
  return identity;
}

/** The environment that proves an inherited lock to a child process. */
export function stage7aLockEnv(lock: Stage7aOwnerLock): NodeJS.ProcessEnv {
  return {
    ...process.env,
    [STAGE7A_LOCK_TOKEN_ENV]: lock.identity.token,
    [STAGE7A_LOCK_FILE_ENV]: lock.lockPath,
  };
}

// ---------------------------------------------------------------------------
// acquisition
// ---------------------------------------------------------------------------

export interface Stage7aLockOptions {
  /** the absolute path of the lock file */
  readonly lockPath: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  /** the absolute root the lock protects */
  readonly root: string;
  readonly role: Stage7aLockRole;
  /**
   * When true, an inherited token is ACCEPTED: the caller continues under the
   * existing lock after proving the token and the binding. When false, an
   * inherited token is a REFUSAL: the caller may not claim the root at all.
   */
  readonly allowInherited: boolean;
}

/**
 * Acquire the exclusive owner lock.
 *
 * The create is atomic: exactly one caller can win. A second writer gets
 * `STAGE7A_OWNER_LOCK_HELD` and, in a command context, a nonzero exit.
 */
export function acquireStage7aOwnerLock(options: Stage7aLockOptions): Stage7aOwnerLock {
  const lockPath = resolve(options.lockPath);
  const root = resolve(options.root);
  const inheritedToken = process.env[STAGE7A_LOCK_TOKEN_ENV];
  const inheritedFile = process.env[STAGE7A_LOCK_FILE_ENV];

  // --- the inherited path ---------------------------------------------------
  if (inheritedToken !== undefined && inheritedFile !== undefined) {
    if (!options.allowInherited) {
      throw new Stage7aLockError(
        'STAGE7A_OWNER_LOCK_TOKEN_MISSING',
        `the process inherited a lock token for ${inheritedFile} but may not claim a root itself`,
        { lockPath, inheritedFile },
      );
    }
    if (resolve(inheritedFile) !== lockPath) {
      throw new Stage7aLockError(
        'STAGE7A_OWNER_LOCK_BINDING_MISMATCH',
        `the inherited lock file ${inheritedFile} does not protect ${lockPath}`,
        { lockPath, inheritedFile },
      );
    }
    if (!existsSync(lockPath)) {
      throw new Stage7aLockError(
        'STAGE7A_OWNER_LOCK_TOKEN_MISSING',
        `the inherited lock file ${lockPath} does not exist; the owner released it`,
        { lockPath },
      );
    }
    const identity = readStage7aLockIdentity(lockPath);
    if (identity.token !== inheritedToken) {
      throw new Stage7aLockError(
        'STAGE7A_OWNER_LOCK_TOKEN_MISMATCH',
        `the inherited token does not match the token of the on-disk lock ${lockPath}`,
        { lockPath },
      );
    }
    assertBinding(identity, options);
    return {
      lockPath,
      identity,
      inherited: true,
      release() {
        // an inheriting child NEVER releases the lock: the owner does
      },
      registerChild() {
        // an inheriting child never registers children
      },
    };
  }

  // --- the creating path ----------------------------------------------------
  const identity: Stage7aLockIdentity = {
    schemaVersion: 'dlv3.stage7a.owner-lock.v1',
    campaignId: options.campaignId,
    stageId: options.stageId,
    attempt: options.attempt,
    role: options.role,
    root,
    pid: process.pid,
    processStartId: readProcessStartId(process.pid),
    token: newToken(),
    acquiredAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    host: hostname(),
    parentPid: process.ppid,
    childPids: [],
  };
  try {
    writeLockFile(lockPath, identity);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      const holder = readStage7aLockIdentity(lockPath);
      throw new Stage7aLockError(
        'STAGE7A_OWNER_LOCK_HELD',
        `the root ${root} is already owned by pid ${holder.pid} for ${holder.campaignId}/${holder.stageId}/${holder.attempt}`,
        { lockPath, holder, root },
      );
    }
    throw new Stage7aLockError('STAGE7A_OWNER_LOCK_IO', `the owner lock ${lockPath} could not be created`, {
      lockPath,
      cause: error instanceof Error ? error.message : String(error),
    });
  }
  return {
    lockPath,
    identity,
    inherited: false,
    release() {
      try {
        const current = readStage7aLockIdentity(lockPath);
        if (current.token !== identity.token) {
          throw new Stage7aLockError(
            'STAGE7A_OWNER_LOCK_TOKEN_MISMATCH',
            `the lock ${lockPath} is owned by another token; it is not released`,
            { lockPath },
          );
        }
        unlinkSync(lockPath);
      } catch (error) {
        if (error instanceof Stage7aLockError) throw error;
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw new Stage7aLockError('STAGE7A_OWNER_LOCK_IO', `the owner lock ${lockPath} could not be released`, {
          lockPath,
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    },
    registerChild(pid: number) {
      const current = readStage7aLockIdentity(lockPath);
      if (current.token !== identity.token) return;
      const updated: Stage7aLockIdentity = {
        ...current,
        childPids: [...new Set([...current.childPids, pid])],
        updatedAt: new Date().toISOString(),
      };
      const temporary = `${lockPath}.tmp`;
      writeFileSync(temporary, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
      renameSync(temporary, lockPath);
    },
  };
}

function assertBinding(identity: Stage7aLockIdentity, options: Stage7aLockOptions): void {
  const problems: string[] = [];
  if (identity.campaignId !== options.campaignId) problems.push(`campaign ${identity.campaignId}`);
  if (identity.stageId !== options.stageId) problems.push(`stage ${identity.stageId}`);
  if (identity.attempt !== options.attempt) problems.push(`attempt ${identity.attempt}`);
  if (resolve(identity.root) !== resolve(options.root)) problems.push(`root ${identity.root}`);
  if (identity.role !== options.role) problems.push(`role ${identity.role}`);
  if (problems.length > 0) {
    throw new Stage7aLockError(
      'STAGE7A_OWNER_LOCK_BINDING_MISMATCH',
      `the inherited lock does not bind ${problems.join(', ')}`,
      { lockPath: options.lockPath, identity },
    );
  }
}

// ---------------------------------------------------------------------------
// stale-lock evidence
// ---------------------------------------------------------------------------

export interface Stage7aStaleEvidence {
  readonly schemaVersion: 'dlv3.stage7a.stale-lock-evidence.v1';
  readonly lockPath: string;
  readonly identity: Stage7aLockIdentity;
  readonly checkedAt: string;
  /** the recorded PID is not alive at all */
  readonly ownerProcessAlive: boolean;
  /** the kernel start time of the recorded PID, when it still exists */
  readonly observedProcessStartId: string | null;
  /** the recorded process identity still matches the live PID */
  readonly processIdentityMatches: boolean;
  /** the registered child writers that are still alive */
  readonly liveChildPids: readonly number[];
  /** the age of the lock in milliseconds; it is EVIDENCE, never the reason */
  readonly ageMs: number;
  readonly staleProven: boolean;
  readonly reason: string;
}

/**
 * PROVE that a lock is stale.
 *
 * The age of the lock is never a reason on its own: the owner process must be
 * provably gone (the PID is gone, or the PID was RECYCLED and its kernel
 * start time differs from the recorded one) AND no registered child writer may
 * still be alive.
 */
export function proveStage7aLockStale(lockPath: string): Stage7aStaleEvidence {
  const identity = readStage7aLockIdentity(lockPath);
  const ownerAlive = isProcessAlive(identity.pid);
  const observedStartId = ownerAlive ? readProcessStartId(identity.pid) : null;
  const identityMatches = ownerAlive && observedStartId !== null && observedStartId === identity.processStartId;
  const liveChildPids = identity.childPids.filter((pid) => isProcessAlive(pid));
  const acquiredAt = Date.parse(identity.acquiredAt);
  const ageMs = Number.isFinite(acquiredAt) ? Date.now() - acquiredAt : -1;

  const ownerGone = !ownerAlive || !identityMatches;
  const noLiveChildren = liveChildPids.length === 0;
  const staleProven = ownerGone && noLiveChildren;

  const reason = staleProven
    ? ownerAlive
      ? `the recorded pid ${identity.pid} was recycled (recorded start id ${String(identity.processStartId)}, observed ${String(observedStartId)}) and no registered child writer is alive`
      : `the recorded pid ${identity.pid} is not alive and no registered child writer is alive`
    : ownerAlive && identityMatches
      ? `the recorded pid ${identity.pid} still runs with the recorded process identity`
      : `the registered child writers ${liveChildPids.join(', ')} are still alive`;

  return {
    schemaVersion: 'dlv3.stage7a.stale-lock-evidence.v1',
    lockPath,
    identity,
    checkedAt: new Date().toISOString(),
    ownerProcessAlive: ownerAlive,
    observedProcessStartId: observedStartId,
    processIdentityMatches: identityMatches,
    liveChildPids,
    ageMs,
    staleProven,
    reason,
  };
}

/**
 * Recover a stale lock.
 *
 * The recovery is EXPLICIT (the caller must pass `confirm: true`) and
 * EVIDENCE-BACKED (the staleness must be proven). The stale lock file is
 * renamed, never deleted, so the evidence survives.
 */
export function recoverStaleStage7aOwnerLock(
  lockPath: string,
  options: { readonly confirm: boolean },
): Stage7aStaleEvidence {
  const evidence = proveStage7aLockStale(lockPath);
  if (!options.confirm) {
    throw new Stage7aLockError(
      'STAGE7A_STALE_LOCK_NOT_PROVEN',
      `the stale-lock recovery of ${lockPath} was not explicitly confirmed; the evidence is ${evidence.reason}`,
      { lockPath, evidence },
    );
  }
  if (!evidence.staleProven) {
    throw new Stage7aLockError(
      'STAGE7A_STALE_LOCK_NOT_PROVEN',
      `the lock ${lockPath} is not provably stale: ${evidence.reason}`,
      { lockPath, evidence },
    );
  }
  const archived = `${lockPath}.stale-${Date.now()}`;
  renameSync(lockPath, archived);
  return { ...evidence, lockPath: archived };
}

/**
 * The live writer holders of a root.
 *
 * It reads the writer lock and reports whether the writer is still alive. The
 * builder uses it to PROVE that zero writers were active.
 */
export function inspectStage7aWriterLock(lockPath: string): {
  present: boolean;
  alive: boolean;
  identity: Stage7aLockIdentity | null;
  liveChildPids: number[];
} {
  if (!existsSync(lockPath)) return { present: false, alive: false, identity: null, liveChildPids: [] };
  const identity = readStage7aLockIdentity(lockPath);
  const alive = isProcessAlive(identity.pid)
    && (identity.processStartId === null || readProcessStartId(identity.pid) === identity.processStartId);
  return {
    present: true,
    alive,
    identity,
    liveChildPids: identity.childPids.filter((pid) => isProcessAlive(pid)),
  };
}

/** The path of the writer lock of an acquisition root. */
export function stage7aWriterLockPath(acquisitionRoot: string): string {
  return join(resolve(acquisitionRoot), '.stage7a-writer-lock.json');
}

/** The path of the read/freeze lock of an acquisition root. */
export function stage7aFreezeLockPath(acquisitionRoot: string): string {
  return join(resolve(acquisitionRoot), '.stage7a-freeze-lock.json');
}

/**
 * PROVE that ZERO writers are active on an acquisition root.
 *
 * The build calls this before its first value read. A live writer, or a live
 * registered child writer, is refused with the stable guard code
 * `STAGE7A_WRITER_ACTIVE`.
 */
export function assertNoLiveStage7aWriter(acquisitionRoot: string): {
  writerLockPresent: boolean;
  writerLockAlive: boolean;
  liveChildWriterPids: number[];
} {
  const proof = inspectStage7aWriterLock(stage7aWriterLockPath(acquisitionRoot));
  if (proof.alive || proof.liveChildPids.length > 0) {
    throw new Stage7aLockError(
      'STAGE7A_WRITER_ACTIVE',
      `the acquisition root ${resolve(acquisitionRoot)} still has a live writer (pid ${proof.identity?.pid ?? 'unknown'})`,
      { acquisitionRoot: resolve(acquisitionRoot), proof },
    );
  }
  return {
    writerLockPresent: proof.present,
    writerLockAlive: proof.alive,
    liveChildWriterPids: proof.liveChildPids,
  };
}
