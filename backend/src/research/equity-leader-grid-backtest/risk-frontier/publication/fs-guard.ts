/**
 * ELG-ER0 — the filesystem guard of the publication boundary.
 *
 * The repository filesystem is `v9fs` and does not provide OS-level immutable files.
 * "Append-only" therefore means: the ER0 TOOLS refuse overwrite and reuse, and the seal
 * detects later tampering. It never means that an external process cannot delete bytes.
 *
 * The R1 amendment §2 freezes the mechanics:
 *
 *   - every device and inode comes from `stat/lstat/fstat(...,{bigint:true})` and is
 *     serialized as a canonical unsigned decimal string; a Number conversion is forbidden,
 *     because a device or inode above 2^53 aliases as a Number;
 *   - every opened file is accessed through ONE no-follow descriptor; a new file is created
 *     exclusively; the hash, the size, the type, the link count and the `fsync` all refer to
 *     that same descriptor;
 *   - the canonical allowed root itself and every ancestor are lstat-checked, and a path that
 *     is replaced between a check and the descriptor acquisition fails closed;
 *   - every created file and every created directory, including the nested `contract/` and
 *     `schemas/` directories, is fsynced before the final same-device rename.
 */

import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

/** The refused state of an unsupported or failed durability operation. */
export class ElgEr0FilesystemDurabilityError extends Error {
  constructor(
    readonly operation: string,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`BLOCKED_FILESYSTEM_DURABILITY: ${operation} failed for ${path}: ${detail}`);
    this.name = 'ElgEr0FilesystemDurabilityError';
  }
}

/** The refused state of a path, type or identity violation. */
export class ElgEr0PathViolationError extends Error {
  constructor(
    readonly violation: string,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`ER0_PATH_VIOLATION: ${violation} at ${path}: ${detail}`);
    this.name = 'ElgEr0PathViolationError';
  }
}

/**
 * The canonical unsigned decimal string of a BigInt.
 *
 * A device or an inode above 2^53 does not survive a JavaScript Number, so the identity
 * never leaves the BigInt domain: it is serialized as a decimal string and compared as a
 * string.
 */
export function canonicalDecimal(value: bigint): string {
  if (value < 0n) {
    throw new ElgEr0PathViolationError('negative_identity', String(value), 'an identity may not be negative');
  }
  return value.toString(10);
}

/** The exact identity of one file, as the seal records it. */
export interface ElgEr0IdentityRow {
  readonly relativePath: string;
  /** the decimal device string */
  readonly device: string;
  /** the decimal inode string */
  readonly inode: string;
  readonly byteLength: number;
  readonly nlink: number;
  readonly fileSha256: string;
}

/** The canonical probe result when hardlinks and link counts are reliable. */
export const ELG_ER0_RELIABLE_HARDLINK_DETAIL =
  'the mount supports link() and reports a reliable link count';

/** The raw stat fields the guard reads. */
interface RawStat {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
}

/** Read the raw stat fields of a path with the BigInt domain. */
function rawStat(path: string, follow: boolean): RawStat {
  const stat = follow ? lstatSync(path, { bigint: true }) : lstatSync(path, { bigint: true });
  return { dev: stat.dev, ino: stat.ino, size: stat.size, nlink: stat.nlink };
}

/** Read the raw stat fields of an open descriptor. */
function rawStatFd(fd: number): RawStat {
  const stat = fstatSync(fd, { bigint: true });
  return { dev: stat.dev, ino: stat.ino, size: stat.size, nlink: stat.nlink };
}

/** The identity row of a path, read with `lstat` (a symlink is never followed). */
export function identityRowOf(path: string, relativePath: string): ElgEr0IdentityRow {
  const stat = lstatSync(path, { bigint: true });
  return {
    relativePath,
    device: canonicalDecimal(stat.dev),
    inode: canonicalDecimal(stat.ino),
    byteLength: Number(stat.size),
    nlink: Number(stat.nlink),
    fileSha256: '',
  };
}

/**
 * Probe whether the mount supports `link()` and reliable link counts.
 *
 * A mount that does not support them cannot offer a tested hardlink barrier. The
 * candidate then records the limitation and still enforces every available path, type and
 * no-follow check; it never claims a hardlink barrier it did not test.
 */
export function probeHardlinkSupport(probeDirectory: string): {
  readonly linkSupported: boolean;
  readonly linkCountReliable: boolean;
  readonly detail: string;
} {
  const source = resolve(probeDirectory, `.elg-er0-hardlink-probe-${process.pid}`);
  const target = resolve(probeDirectory, `.elg-er0-hardlink-probe-target-${process.pid}`);
  try {
    writeFileSync(source, 'probe', 'utf8');
    try {
      linkSync(source, target);
    } catch (error) {
      return {
        linkSupported: false,
        linkCountReliable: false,
        detail: `link() is not supported on this mount: ${(error as Error).message}`,
      };
    }
    const sourceStat = lstatSync(source, { bigint: true });
    const targetStat = lstatSync(target, { bigint: true });
    const linkCountReliable = sourceStat.nlink === 2n && targetStat.nlink === 2n;
    return {
      linkSupported: true,
      linkCountReliable,
      detail: linkCountReliable
        ? ELG_ER0_RELIABLE_HARDLINK_DETAIL
        : `the mount supports link() but reports an unreliable link count (source nlink=${sourceStat.nlink}, target nlink=${targetStat.nlink})`,
    };
  } catch (error) {
    return {
      linkSupported: false,
      linkCountReliable: false,
      detail: `the hardlink probe could not run on this mount: ${(error as Error).message}`,
    };
  } finally {
    try {
      unlinkSync(target);
    } catch {
      /* the probe artefact is best-effort; its absence never affects the publication */
    }
    try {
      unlinkSync(source);
    } catch {
      /* the probe artefact is best-effort; its absence never affects the publication */
    }
  }
}

/**
 * Resolve and `lstat` every ancestor from the canonical allowed root.
 *
 * The ROOT ITSELF is checked: it may not be a symlink. No ancestor may be a symlink. A
 * path that leaves the allowed root is refused. An ancestor that does not exist yet ends
 * the walk: nothing deeper can exist either, and the caller creates the missing directory
 * itself and then re-runs this check.
 */
export function assertNoSymlinkAncestors(allowedRoot: string, targetPath: string): void {
  const root = resolve(allowedRoot);
  const target = resolve(targetPath);
  if (target !== root && !target.startsWith(`${root}/`)) {
    throw new ElgEr0PathViolationError('path_escape', target, `the path is outside ${root}`);
  }
  let rootStat;
  try {
    rootStat = lstatSync(root);
  } catch (error) {
    throw new ElgEr0PathViolationError('missing_root', root, (error as Error).message);
  }
  if (rootStat.isSymbolicLink()) {
    throw new ElgEr0PathViolationError('symlink_root', root, 'the canonical allowed root is a symbolic link');
  }
  const segments = target.slice(root.length).split('/').filter((segment) => segment.length > 0);
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new ElgEr0PathViolationError('missing_ancestor', current, (error as Error).message);
    }
    if (stat.isSymbolicLink()) {
      throw new ElgEr0PathViolationError('symlink_ancestor', current, 'the path component is a symbolic link');
    }
  }
}

/** The no-follow flag of this platform, or zero when it is unavailable. */
function noFollowFlag(): number {
  return typeof constants['O_NOFOLLOW'] === 'number' ? constants['O_NOFOLLOW'] : 0;
}

/** The exclusive-creation flag of this platform. */
function exclusiveFlag(): number {
  return typeof constants['O_EXCL'] === 'number' ? constants['O_EXCL'] : 0;
}

/** Open a file for reading through ONE no-follow descriptor. */
export function openReadNoFollow(path: string): number {
  return openSync(path, constants['O_RDONLY'] | noFollowFlag());
}

/**
 * Create a new file exclusively through one no-follow descriptor.
 *
 * An existing file is never opened and never overwritten: the exclusive flag fails. The
 * descriptor is read-write so that the hash of the content is read back through THE SAME
 * descriptor that wrote it.
 */
export function openCreateExclusiveNoFollow(path: string): number {
  return openSync(
    path,
    constants['O_RDWR'] | constants['O_CREAT'] | exclusiveFlag() | noFollowFlag(),
    0o666,
  );
}

/** Read the whole content of an open descriptor. */
export function readAllFromFd(fd: number, size: number): Buffer {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const read = readSync(fd, buffer, offset, size - offset, offset);
    if (read <= 0) break;
    offset += read;
  }
  return buffer.subarray(0, offset);
}

/** The SHA-256 of the bytes of an open descriptor. */
export function hashFd(fd: number, size: number): string {
  return createHash('sha256').update(readAllFromFd(fd, size)).digest('hex');
}

/**
 * Assert that a payload path is a REGULAR file with a single link.
 *
 * A hardlink is refused when the mount supports a reliable link count; when the count is
 * unreliable the limitation is reported by the caller instead of being hidden here.
 */
export function assertRegularSingleLink(
  path: string,
  options: { enforceSingleLink: boolean },
): void {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink()) {
    throw new ElgEr0PathViolationError('symlink_payload', path, 'the payload is a symbolic link');
  }
  if (!stat.isFile()) {
    throw new ElgEr0PathViolationError('non_regular_payload', path, 'the payload is not a regular file');
  }
  if (options.enforceSingleLink && stat.nlink !== 1n) {
    throw new ElgEr0PathViolationError(
      'hardlink_payload',
      path,
      `the payload has ${stat.nlink} links; a hardlinked payload is refused`,
    );
  }
}

/**
 * Assert that a descriptor still refers to the object that was lstat-checked.
 *
 * A path that is replaced between the check and the descriptor acquisition fails closed.
 */
export function assertDescriptorMatchesPath(path: string, fd: number, expected: RawStat): void {
  const observed = rawStatFd(fd);
  if (observed.dev !== expected.dev || observed.ino !== expected.ino) {
    throw new ElgEr0PathViolationError(
      'path_replacement',
      path,
      `the descriptor refers to device ${canonicalDecimal(observed.dev)} inode ${canonicalDecimal(observed.ino)} but the path referred to device ${canonicalDecimal(expected.dev)} inode ${canonicalDecimal(expected.ino)}`,
    );
  }
  const current = lstatSync(path, { bigint: true });
  if (current.dev !== observed.dev || current.ino !== observed.ino) {
    throw new ElgEr0PathViolationError(
      'path_replacement',
      path,
      `the descriptor refers to device ${canonicalDecimal(observed.dev)} inode ${canonicalDecimal(observed.ino)} but the current path refers to device ${canonicalDecimal(current.dev)} inode ${canonicalDecimal(current.ino)}`,
    );
  }
}

/** `fsync` an open descriptor. A failure is a durability block, never a silent success. */
export function fsyncFd(fd: number, path: string): void {
  try {
    fsyncSync(fd);
  } catch (error) {
    throw new ElgEr0FilesystemDurabilityError('file fsync', path, (error as Error).message);
  }
}

/**
 * `fsync` a directory.
 *
 * On a mount that does not support a directory `fsync`, the failure is a durability block:
 * the publication cannot claim success.
 */
export function fsyncDirectory(path: string): void {
  let fd: number;
  try {
    fd = openSync(path, constants['O_RDONLY']);
  } catch (error) {
    throw new ElgEr0FilesystemDurabilityError('directory open', path, (error as Error).message);
  }
  try {
    fsyncSync(fd);
  } catch (error) {
    throw new ElgEr0FilesystemDurabilityError('directory fsync', path, (error as Error).message);
  } finally {
    closeSync(fd);
  }
}

/**
 * Create the nested directories of a relative path inside a root and fsync every one.
 *
 * Each created directory is fsynced, and its parent is fsynced too, so the directory entry
 * itself is durable before the file inside it is written.
 */
export function createDirectoriesChecked(root: string, relativeDirectory: string): string[] {
  const created: string[] = [];
  if (relativeDirectory === '' || relativeDirectory === '.') return created;
  const segments = relativeDirectory.split('/').filter((segment) => segment.length > 0);
  let current = root;
  for (const segment of segments) {
    const parent = current;
    current = join(current, segment);
    assertNoSymlinkAncestors(root, current);
    try {
      mkdirSync(current);
      created.push(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new ElgEr0PathViolationError('directory_creation', current, (error as Error).message);
      }
      const stat = lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new ElgEr0PathViolationError('non_directory_ancestor', current, 'the ancestor is not a regular directory');
      }
    }
    assertNoSymlinkAncestors(root, current);
    fsyncDirectory(current);
    fsyncDirectory(parent);
  }
  return created;
}

/** Create a directory exclusively: it must not exist. */
export function mkdirExclusive(path: string): void {
  mkdirSync(path);
}

/** The parent directory of a path. */
export function parentOf(path: string): string {
  return dirname(path);
}

/** The decimal device string of a path. */
export function deviceOf(path: string): string {
  return canonicalDecimal(lstatSync(path, { bigint: true }).dev);
}

/** Is the path on the same device as the reference path? */
export function sameDevice(left: string, right: string): boolean {
  return lstatSync(left, { bigint: true }).dev === lstatSync(right, { bigint: true }).dev;
}

/** The raw stat fields of a path, for the descriptor/path comparison. */
export function rawStatOf(path: string): RawStat {
  return rawStat(path, false);
}
