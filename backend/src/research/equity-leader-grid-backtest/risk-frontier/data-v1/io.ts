/** General bounded file primitives only; no fact, request or normalization semantics. */
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { TextDecoder } from 'node:util';

export const PHASE31_IO_BLOCK_BYTES = 64 * 1024;
const FILE_BOUND = 2 * 1024 * 1024 * 1024;
export class Phase31IoError extends Error {
  constructor(readonly rule: string, message: string) {
    super(`${['read-limit', 'row-limit'].includes(rule) ? 'BLOCKED_RESOURCE' : 'EVIDENCE_REJECTED'} ${rule}: ${message}`);
    this.name = 'Phase31IoError';
  }
}
function openBounded(path: string, maxBytes: number): number {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > FILE_BOUND) {
    throw new Phase31IoError('read-config', 'invalid file read bound');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw new Phase31IoError('read-identity', 'input is not a regular single-link file');
    if (stat.size > BigInt(maxBytes)) throw new Phase31IoError('read-limit', 'file exceeds the declared bound');
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
function fingerprint(fd: number): string {
  const s = fstatSync(fd, { bigint: true });
  return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.nlink}`;
}

/** A bounded raw cache may exceed a read BLOCK; every actual read remains 64KiB. */
export function phase31ReadBoundedText(path: string, maxBytes = 16 * 1024 * 1024): string {
  const fd = openBounded(path, maxBytes);
  try {
    const before = fingerprint(fd);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const buffer = Buffer.allocUnsafe(PHASE31_IO_BLOCK_BYTES);
    let count: number;
    let total = 0;
    let text = '';
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      total += count;
      if (total > maxBytes) throw new Phase31IoError('read-limit', 'file grew beyond the declared bound');
      text += decoder.decode(buffer.subarray(0, count), { stream: true });
    }
    text += decoder.decode();
    if (fingerprint(fd) !== before) throw new Phase31IoError('read-drift', 'file changed while being read');
    return text;
  } finally { closeSync(fd); }
}

export function phase31PhysicalFileSha256(path: string, maxBytes = FILE_BOUND): string {
  const fd = openBounded(path, maxBytes);
  try {
    const before = fingerprint(fd);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(PHASE31_IO_BLOCK_BYTES);
    let total = 0;
    let count: number;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      total += count;
      if (total > maxBytes) throw new Phase31IoError('read-limit', 'hash input grew beyond its bound');
      hash.update(buffer.subarray(0, count));
    }
    if (fingerprint(fd) !== before) throw new Phase31IoError('read-drift', 'hash input changed');
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

/** Check byte length BEFORE retaining a segment, even if the file never contains LF. */
export function* phase31BoundedLines(
  path: string,
  maxRowBytes = 1024 * 1024,
  maxFileBytes = FILE_BOUND,
): Generator<{ readonly line: string; readonly lineNumber: number }> {
  if (!Number.isSafeInteger(maxRowBytes) || maxRowBytes < 1 || maxRowBytes > 1024 * 1024) {
    throw new Phase31IoError('read-config', 'invalid JSONL row bound');
  }
  const fd = openBounded(path, maxFileBytes);
  try {
    const before = fingerprint(fd);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const buffer = Buffer.allocUnsafe(PHASE31_IO_BLOCK_BYTES);
    let parts: Buffer[] = [];
    let pendingBytes = 0;
    let total = 0;
    let lineNumber = 0;
    let count: number;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      total += count;
      if (total > maxFileBytes) throw new Phase31IoError('read-limit', 'JSONL file grew beyond its bound');
      let start = 0;
      while (start < count) {
        const next = buffer.indexOf(10, start);
        const newline = next >= 0 && next < count ? next : -1;
        const end = newline < 0 ? count : newline;
        const length = end - start;
        if (pendingBytes + length + 1 > maxRowBytes) {
          throw new Phase31IoError('row-limit', 'JSONL row exceeds its byte limit');
        }
        if (length > 0) parts.push(Buffer.from(buffer.subarray(start, end)));
        pendingBytes += length;
        if (newline < 0) break;
        if (pendingBytes === 0) throw new Phase31IoError('row-format', 'blank JSONL row');
        const line = decoder.decode(Buffer.concat(parts, pendingBytes));
        lineNumber += 1;
        parts = [];
        pendingBytes = 0;
        yield { line, lineNumber };
        start = newline + 1;
      }
    }
    if (pendingBytes !== 0) throw new Phase31IoError('row-format', 'JSONL final row is missing LF');
    if (fingerprint(fd) !== before) throw new Phase31IoError('read-drift', 'JSONL file changed');
  } finally { closeSync(fd); }
}
