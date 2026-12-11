/** Stage-owned bounded physical I/O; no normalization or publication-policy semantics. */
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, readSync, writeSync, type BigIntStats } from 'node:fs';
import { assertDescriptorMatchesPath, canonicalDecimal, fsyncFd, openCreateExclusiveNoFollow, openReadNoFollow,
  ElgEr0PathViolationError, type ElgEr0IdentityRow } from '../publication/fs-guard.js';
import { Phase31IoError, phase31ReadBoundedText } from './io.js';

export const PHASE31_PHYSICAL_IO_BLOCK = 64 * 1024;
const FILE_LIMIT = 2 * 1024 * 1024 * 1024;
const stamp = (s: BigIntStats): string => {
  return `${s.dev}:${s.ino}:${s.size}:${s.nlink}:${s.mtimeNs}:${s.ctimeNs}`;
};
function checkedStat(fd: number, path: string) {
  const value = fstatSync(fd, { bigint: true });
  if (!value.isFile() || value.nlink !== 1n) throw new ElgEr0PathViolationError('physical_identity', path, 'expected a regular single-link descriptor');
  if (value.size > BigInt(FILE_LIMIT)) throw new Phase31IoError('read-limit', 'physical input exceeds the frozen single-file bound');
  assertDescriptorMatchesPath(path, fd, value);
  return value;
}

/** Hash an already-open fd with explicit offsets, including a writable fd after fsync. */
export function phase31HashDescriptor(fd: number, path: string): string {
  const before = checkedStat(fd, path), beforeStamp = stamp(before);
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(PHASE31_PHYSICAL_IO_BLOCK);
  let position = 0;
  while (position < Number(before.size)) {
    const count = readSync(fd, buffer, 0, Math.min(buffer.length, Number(before.size) - position), position);
    if (count <= 0) throw new ElgEr0PathViolationError('short_read', path, 'physical read ended before descriptor size');
    hash.update(buffer.subarray(0, count)); position += count;
  }
  if (stamp(checkedStat(fd, path)) !== beforeStamp) throw new ElgEr0PathViolationError('physical_drift', path, 'descriptor changed while hashing');
  return hash.digest('hex');
}

export function phase31StreamIdentity(path: string, relativePath: string): ElgEr0IdentityRow {
  const before = lstatSync(path, { bigint: true }), fd = openReadNoFollow(path);
  try {
    assertDescriptorMatchesPath(path, fd, before);
    const stat = checkedStat(fd, path), fileSha256 = phase31HashDescriptor(fd, path);
    return { relativePath, device: canonicalDecimal(stat.dev), inode: canonicalDecimal(stat.ino),
      byteLength: Number(stat.size), nlink: Number(stat.nlink), fileSha256 };
  } finally { closeSync(fd); }
}

/** Copy a payload in blocks, then hash back through the SAME target descriptor. */
export function phase31StreamCopy(source: string, target: string, relativePath: string): ElgEr0IdentityRow {
  const before = lstatSync(source, { bigint: true }), input = openReadNoFollow(source);
  let output: number | null = null;
  try {
    assertDescriptorMatchesPath(source, input, before);
    const sourceStat = checkedStat(input, source), sourceStamp = stamp(sourceStat);
    output = openCreateExclusiveNoFollow(target);
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(PHASE31_PHYSICAL_IO_BLOCK);
    let position = 0;
    while (position < Number(sourceStat.size)) {
      const count = readSync(input, buffer, 0, Math.min(buffer.length, Number(sourceStat.size) - position), position);
      if (count <= 0) throw new ElgEr0PathViolationError('short_read', source, 'source ended before its bound');
      hash.update(buffer.subarray(0, count));
      let offset = 0;
      while (offset < count) {
        const written = writeSync(output, buffer, offset, count - offset, position + offset);
        if (written <= 0) throw new ElgEr0PathViolationError('short_write', target, 'copy made no progress');
        offset += written;
      }
      position += count;
    }
    if (stamp(checkedStat(input, source)) !== sourceStamp) throw new ElgEr0PathViolationError('physical_drift', source, 'source changed during copy');
    fsyncFd(output, target);
    const targetStat = checkedStat(output, target), digest = phase31HashDescriptor(output, target);
    if (targetStat.size !== sourceStat.size || digest !== hash.digest('hex')) throw new ElgEr0PathViolationError('copy_readback', target, 'same-fd target readback differs from source stream');
    return { relativePath, device: canonicalDecimal(targetStat.dev), inode: canonicalDecimal(targetStat.ino),
      byteLength: Number(targetStat.size), nlink: Number(targetStat.nlink), fileSha256: digest };
  } finally { if (output !== null) closeSync(output); closeSync(input); }
}

/** Protocol JSON/text is metadata, bounded separately from streamed large payloads. */
export function phase31PhysicalMetadata(path: string): string {
  return phase31ReadBoundedText(path, 16 * 1024 * 1024);
}
