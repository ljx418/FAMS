/**
 * DLV3 C1-T operational shadow — the production boundary.
 *
 * The activation receipt pins the production database root and the EXACT identity of the
 * production main/WAL/SHM files. This module refuses to let the shadow touch them:
 *
 *   - a RELATIVE path is refused: the shadow store is addressed absolutely;
 *   - a SYMLINK is refused before it is followed;
 *   - a HARDLINK to the production database is refused by its inode;
 *   - a CASE alias of the production path is refused (the mount is case-insensitive);
 *   - any path UNDER the production canonical root is refused;
 *   - a path OUTSIDE the verified candidate root is refused: the shadow may only write
 *     inside the root the verified start pins;
 *   - the GLOBAL Prisma client is refused: the shadow store is a dedicated SQLite file and
 *     the global client points at the production database.
 *
 * EVERY check runs BEFORE any database client is instantiated, and the guard is built from
 * the VERIFIED START: a caller can neither forge the boundary nor supply a different
 * allowed root.
 */

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { C1TShadowError, type C1TShadowProductionBoundary, type VerifiedStart } from './contracts.js';
import { assertVerifiedStart } from './startup.js';

type BigIntStat = { dev: bigint; ino: bigint; nlink: bigint };

/** The stat of a path with EXACT integers. The default stat rounds a DrvFs inode. */
export function exactStat(path: string): BigIntStat {
  const stat = statSync(path, { bigint: true });
  return { dev: stat.dev, ino: stat.ino, nlink: stat.nlink };
}

/** The canonical, case-folded path used for the alias comparison. */
const fold = (value: string): string => value.replace(/\\/gu, '/').toLowerCase();

/** Is `candidate` inside `root`? */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !rel.includes('..'));
}

/**
 * The production boundary guard.
 *
 * It is built from a VERIFIED START. The boundary it protects is the one the receipt pins;
 * a caller cannot supply another one.
 */
export class ProductionBoundaryGuard {
  private readonly root: string;
  private readonly boundary: C1TShadowProductionBoundary;

  constructor(start: VerifiedStart) {
    assertVerifiedStart(start);
    this.boundary = start.receipt.productionBoundary;
    if (!this.boundary || typeof this.boundary.canonicalRoot !== 'string' || !this.boundary.canonicalRoot) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', 'the receipt does not pin the production canonical root');
    }
    if (this.boundary.openAllowed !== false) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', 'the receipt does not forbid opening the production database');
    }
    this.root = resolve(this.boundary.canonicalRoot);
  }

  /** The canonical root of the production database. */
  get canonicalRoot(): string { return this.root; }

  /**
   * Is this path the production database, one of its sidecars, or an alias of one of them?
   *
   * The check is a pure path/identity comparison: no file is opened.
   */
  isProductionPath(candidate: string): boolean {
    if (!isAbsolute(candidate)) return false;
    const absolute = resolve(candidate);
    if (isInside(this.root, absolute)) return true;
    // A case alias of the production path reaches the same file on this mount.
    if (isInside(fold(this.root), fold(absolute))) return true;
    return false;
  }

  /**
   * Refuse a path that could reach the production database.
   *
   * The order is the order of the contract: relative, symlink, hardlink, production root,
   * case alias, real path of the parent.
   */
  assertPathAllowed(candidate: string): string {
    if (!candidate || !candidate.trim()) {
      throw new C1TShadowError('C1T_SHADOW_PATH_ALIAS', 'the shadow path is empty');
    }
    if (!isAbsolute(candidate)) {
      throw new C1TShadowError('C1T_SHADOW_PATH_ALIAS', `the shadow path ${candidate} is relative`, { path: candidate });
    }
    const absolute = resolve(candidate);
    if (existsSync(absolute)) {
      const link = lstatSync(absolute);
      if (link.isSymbolicLink()) {
        throw new C1TShadowError('C1T_SHADOW_LINK_REFUSED', `the shadow path ${absolute} is a symbolic link`, { path: absolute });
      }
      const linkCount = link.nlink;
      if (linkCount > 1) {
        // A hard link has more than one name for the same inode. The production file is one
        // of them unless the exact identity says otherwise.
        const identity = exactStat(absolute);
        if (identity.dev === BigInt(this.boundary.main.device) && identity.ino === BigInt(this.boundary.main.inode)) {
          throw new C1TShadowError('C1T_SHADOW_LINK_REFUSED', `the shadow path ${absolute} is a hard link to the production database`, { path: absolute });
        }
      }
    }
    if (this.isProductionPath(absolute)) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the shadow path ${absolute} is inside the production canonical root`, { path: absolute, root: this.root });
    }
    // The real path of the parent must not be inside the production root either.
    try {
      const real = realpathSync(resolve(absolute, '..'));
      if (isInside(fold(this.root), fold(real))) {
        throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the shadow path ${absolute} resolves inside the production canonical root`, { path: absolute, real });
      }
    } catch (error) {
      if (error instanceof C1TShadowError) throw error;
      // A missing parent is not a production alias; the caller creates it.
    }
    return absolute;
  }

  /**
   * The stat-only guard: the production main file must still be the file the receipt
   * pinned. Nothing is opened and nothing is written.
   */
  assertProductionUnchanged(): void {
    const main = this.boundary.main.path;
    if (!existsSync(main)) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the production database ${main} is gone`, { path: main });
    }
    const identity = exactStat(main);
    if (identity.dev !== BigInt(this.boundary.main.device) || identity.ino !== BigInt(this.boundary.main.inode)) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', 'the production database identity drifted from the receipt', {
        expected: { device: String(this.boundary.main.device), inode: String(this.boundary.main.inode) },
        observed: { device: identity.dev.toString(), inode: identity.ino.toString() },
      });
    }
  }

  /**
   * The sidecars must not exist: the receipt says they were absent at activation and they
   * must not be created or opened. This is a stat-only observation.
   */
  assertSidecarsAbsent(): void {
    for (const sidecar of [this.boundary.wal, this.boundary.shm]) {
      if (existsSync(sidecar.path)) {
        throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the production sidecar ${sidecar.path} exists and must not be created or opened`, { path: sidecar.path });
      }
    }
  }
}

/**
 * Assert that a shadow database path may be OPENED.
 *
 * Every check happens here, BEFORE a client exists:
 *
 *   1. the verified start is real;
 *   2. the path is absolute, and it is NOT the production database nor an alias of it;
 *   3. it is not a symbolic link and not a hard link to the production database;
 *   4. it is INSIDE the candidate root the verified start pins;
 *   5. the real path of its parent is inside the candidate root as well;
 *   6. the production identity is unchanged and its sidecars are absent.
 */
export function assertShadowDatabasePath(start: VerifiedStart, databasePath: string): string {
  assertVerifiedStart(start);
  const guard = new ProductionBoundaryGuard(start);
  const absolute = guard.assertPathAllowed(databasePath);
  const candidateRoot = start.candidateRoot;
  // The SINGLE formal attempt authority is the EXACT database the checkpoint-anchored
  // authorization chain pinned. It is not a caller choice: the chain discovered it.
  const formalAuthority = start.authorityDatabasePath;
  const isFormalAuthority = formalAuthority !== undefined && absolute === resolve(formalAuthority);
  const providerRoot = start.providerCandidateRoot;
  const insideProviderRoot = providerRoot !== undefined && isInside(resolve(providerRoot), absolute);
  if (!isFormalAuthority && !insideProviderRoot && !isInside(candidateRoot, absolute)) {
    throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the shadow database ${absolute} is outside the candidate root`, {
      path: absolute, candidateRoot,
    });
  }
  // The REAL path of the parent must also be inside the candidate root: a symlinked parent
  // may not smuggle the database out of it.
  try {
    const real = realpathSync(resolve(absolute, '..'));
    if (!isFormalAuthority && !insideProviderRoot && !isInside(candidateRoot, real)) {
      throw new C1TShadowError('C1T_SHADOW_PRODUCTION_BOUNDARY', `the shadow database ${absolute} resolves outside the candidate root`, {
        path: absolute, real, candidateRoot,
      });
    }
  } catch (error) {
    if (error instanceof C1TShadowError) throw error;
    // A missing parent is created by the caller; it cannot point outside the root.
  }
  guard.assertProductionUnchanged();
  guard.assertSidecarsAbsent();
  return absolute;
}

/**
 * The global Prisma client is refused.
 *
 * The shadow store is a dedicated SQLite file. A module that reaches the global Prisma
 * client would silently talk to the production database, so the import is refused at
 * start-up by reading the operational sources.
 */
export function assertNoGlobalPrisma(sources: readonly { path: string; text: string }[]): void {
  for (const source of sources) {
    if (/from\s+['"][^'"]*\/db\/prisma(\.js)?['"]/u.test(source.text) || /import\s+['"][^'"]*\/db\/prisma(\.js)?['"]/u.test(source.text)) {
      throw new C1TShadowError('C1T_SHADOW_GLOBAL_PRISMA_REFUSED', `the operational source ${source.path} imports the global Prisma client`, { path: source.path });
    }
  }
}

/** Read the operational sources of a directory, for the global-Prisma guard. */
export function readOperationalSources(directory: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const entry of readdirSync(directory).sort()) {
    if (!entry.endsWith('.ts')) continue;
    const path = resolve(directory, entry);
    out.push({ path, text: readFileSync(path, 'utf8') });
  }
  return out;
}
