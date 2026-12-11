/**
 * FSI-6A: exact file identity.
 *
 * On DrvFS (the Windows mount WSL runs on) the inode numbers are LARGER than
 * `Number.MAX_SAFE_INTEGER`. A JavaScript number cannot hold them exactly: the live
 * `dev.db` inode is 42502721483766624, and `statSync(path).ino` reports
 * 42502721483766620 — a different number. Two different files can therefore alias to the
 * same "identity", and an identity comparison built on numbers is not exact.
 *
 * Every device and inode in this project is therefore carried as a CANONICAL DECIMAL
 * STRING produced from `statSync(path, { bigint: true })`. A string is never cast back to
 * a number, and two adjacent inode values above 2^53 stay distinct.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'

/** A device/inode pair, exactly. Both are decimal strings. */
export interface DeviceInode {
  device: string
  inode: string
}

/** The identity of one file, exactly. */
export interface ExactFileIdentity extends DeviceInode {
  path: string
  present: boolean
  size: number | null
  mtimeMs: number | null
  sha256: string | null
}

/** The exact device/inode of a path, or null when it does not exist. */
export function deviceInodeOf(path: string): DeviceInode | null {
  try {
    const stat = statSync(path, { bigint: true })
    return { device: stat.dev.toString(), inode: stat.ino.toString() }
  } catch {
    return null
  }
}

/** Are two identities the same file? */
export function sameDeviceInode(left: DeviceInode | null, right: DeviceInode | null): boolean {
  if (!left || !right) return false
  return left.device === right.device && left.inode === right.inode
}

/** The canonical key of an identity. */
export const deviceInodeKey = (identity: DeviceInode): string => `${identity.device}:${identity.inode}`

/**
 * Digest of a file, computed WITHOUT loading it into memory: the production database is
 * several gigabytes and reading it whole fails on the process limit.
 */
export function sha256OfFile(path: string): string {
  const stat = statSync(path)
  if (stat.size <= 64 * 1024 * 1024) {
    const hash = createHash('sha256')
    hash.update(readFileSync(path))
    return hash.digest('hex')
  }
  try {
    return execFileSync('sha256sum', [path], { maxBuffer: 1 << 20 }).toString().split(/\s+/)[0]!
  } catch {
    const hash = createHash('sha256')
    const fd = openSync(path, 'r')
    try {
      const buffer = Buffer.allocUnsafe(1 << 20)
      for (;;) {
        const read = readSync(fd, buffer, 0, buffer.length, null)
        if (read <= 0) break
        hash.update(buffer.subarray(0, read))
      }
    } finally {
      closeSync(fd)
    }
    return hash.digest('hex')
  }
}

/**
 * The exact identity of a file. A sidecar that does not exist is recorded as absent: it is
 * never created and never deleted here.
 */
export function exactFileIdentity(path: string): ExactFileIdentity {
  // The EXISTENCE and the identity come from the stat, and never from the digest: a file
  // that is being written can fail to hash, and a failed hash must not turn a live database
  // into "absent".
  let stat
  try {
    stat = statSync(path, { bigint: true })
  } catch {
    return { path, present: false, device: '', inode: '', size: null, mtimeMs: null, sha256: null }
  }
  let sha256: string | null = null
  try {
    sha256 = sha256OfFile(path)
  } catch {
    sha256 = null
  }
  return {
    path,
    present: true,
    device: stat.dev.toString(),
    inode: stat.ino.toString(),
    size: Number(stat.size),
    mtimeMs: Number(stat.mtimeMs),
    sha256,
  }
}

/** The identity of a database and of its WAL sidecars. */
export interface DatabaseIdentity {
  main: ExactFileIdentity
  wal: ExactFileIdentity
  shm: ExactFileIdentity
}

export function exactDatabaseIdentity(databasePath: string): DatabaseIdentity {
  return {
    main: exactFileIdentity(databasePath),
    wal: exactFileIdentity(`${databasePath}-wal`),
    shm: exactFileIdentity(`${databasePath}-shm`),
  }
}

/**
 * Are two file identities the same?
 *
 * A PRESENT file whose SHA256 could not be computed is never equal to anything, including
 * itself: a hash failure is not equality, and it is not trusted evidence.
 */
export function sameFileIdentity(left: ExactFileIdentity, right: ExactFileIdentity): boolean {
  if (left.present !== right.present) return false
  if (!left.present) return true
  if (left.sha256 === null || right.sha256 === null) return false
  return left.device === right.device
    && left.inode === right.inode
    && left.size === right.size
    && left.sha256 === right.sha256
}

/** Are two database identities the same, file by file? */
export function sameDatabaseIdentity(left: DatabaseIdentity, right: DatabaseIdentity): boolean {
  return sameFileIdentity(left.main, right.main)
    && sameFileIdentity(left.wal, right.wal)
    && sameFileIdentity(left.shm, right.shm)
}

/**
 * Did the identity stay the same across two measurements?
 *
 * The same rule as equality: a present file without a hash is NOT stable, because the
 * measurement could not actually see it.
 */
export function stableDatabaseIdentity(left: DatabaseIdentity, right: DatabaseIdentity): boolean {
  return sameDatabaseIdentity(left, right)
}

/** Does every PRESENT file of the set carry a non-null digest? */
export function identityHashesComplete(identity: DatabaseIdentity): boolean {
  return [identity.main, identity.wal, identity.shm]
    .every((file) => !file.present || (typeof file.sha256 === 'string' && file.sha256.length === 64))
}
