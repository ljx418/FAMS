/**
 * PHASE31B-PROVIDER-BOUNDARY — the bounded file system primitives of the boundary.
 *
 * Every read of this stage is bounded: a file is never materialized without a limit, a line
 * is never materialized without a limit and a digest is never computed over an unbounded
 * stream. The primitives carry no data semantics, so the producer, the verifier and the
 * third read-back may share them.
 */

import { StringDecoder } from 'node:string_decoder';
import { createHash, Hash } from 'node:crypto';
import { closeSync, openSync, readSync, statSync, lstatSync, fstatSync } from 'node:fs';
import { constants } from 'node:fs';
import { resolve, dirname } from 'node:path';

import { Phase31BError } from './contracts.js';

/** The block size of every streaming read of this stage. */
export const PHASE31B_IO_BLOCK_BYTES = 64 * 1024;

/** The refusal of a bounded read. */
export class Phase31BIoError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`EVIDENCE_REJECTED ${rule}: ${detail}`);
    this.name = 'Phase31BIoError';
  }
}

/** The SHA-256 of the bytes of a file, read in bounded blocks. */
export function phase31bPhysicalFileSha256(path: string, maxBytes: number): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw new Phase31BIoError('io', `the path ${path} is not a regular file`);
    if (stat.size > BigInt(maxBytes)) {
      throw new Phase31BIoError('io', `the file ${path} carries ${stat.size} bytes instead of ${maxBytes}`);
    }
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(PHASE31B_IO_BLOCK_BYTES);
    let total = 0n;
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (count <= 0) break;
      total += BigInt(count);
      if (total > BigInt(maxBytes)) {
        throw new Phase31BIoError('io', `the file ${path} grew beyond ${maxBytes} bytes while it was read`);
      }
      hash.update(buffer.subarray(0, count));
    }
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

/** The SHA-256 of a buffer. */
export function phase31bBufferSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Read a whole file as bytes, with a hard bound. */
export function phase31bReadBoundedBytes(path: string, maxBytes: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw new Phase31BIoError('io', `the path ${path} is not a regular file`);
    if (stat.size > BigInt(maxBytes)) {
      throw new Phase31BIoError('io', `the file ${path} carries ${stat.size} bytes instead of ${maxBytes}`);
    }
    const buffer = Buffer.allocUnsafe(Number(stat.size));
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, Math.min(PHASE31B_IO_BLOCK_BYTES, buffer.length - offset), offset);
      if (count <= 0) break;
      offset += count;
    }
    if (offset !== buffer.length) {
      throw new Phase31BIoError('io', `the file ${path} changed while it was read`);
    }
    return buffer;
  } finally {
    closeSync(fd);
  }
}

/** Read a whole file as text, with a hard bound. */
export function phase31bReadBoundedText(path: string, maxBytes: number): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw new Phase31BIoError('io', `the path ${path} is not a regular file`);
    if (stat.size > BigInt(maxBytes)) {
      throw new Phase31BIoError('io', `the file ${path} carries ${stat.size} bytes instead of ${maxBytes}`);
    }
    const buffer = Buffer.allocUnsafe(Number(stat.size));
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, Math.min(PHASE31B_IO_BLOCK_BYTES, buffer.length - offset), offset);
      if (count <= 0) break;
      offset += count;
    }
    if (offset !== buffer.length) {
      throw new Phase31BIoError('io', `the file ${path} changed while it was read`);
    }
    return buffer.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** Iterate the lines of a file, with a bound on the length of one line. */
export function* phase31bBoundedLines(
  path: string,
  maxLineBytes: number,
  maxFileBytes: number,
): Generator<string> {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const buffer = Buffer.allocUnsafe(PHASE31B_IO_BLOCK_BYTES);
    let pending = '';
    const decoder = new StringDecoder('utf8');
    let total = 0;
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (count <= 0) break;
      total += count;
      if (total > maxFileBytes) {
        throw new Phase31BIoError('io', `the file ${path} grew beyond ${maxFileBytes} bytes while it was read`);
      }
      pending += decoder.write(buffer.subarray(0, count));
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline);
        if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
          throw new Phase31BIoError('io', `a line of ${path} is longer than ${maxLineBytes} bytes`);
        }
        yield line;
        pending = pending.slice(newline + 1);
        newline = pending.indexOf('\n');
      }
      if (Buffer.byteLength(pending, 'utf8') > maxLineBytes) {
        throw new Phase31BIoError('io', `an unterminated line of ${path} is longer than ${maxLineBytes} bytes`);
      }
    }
    pending += decoder.end();
    if (pending.length !== 0) {
      throw new Phase31BIoError('io', `the file ${path} ends with a partial line`);
    }
  } finally {
    closeSync(fd);
  }
}

/** A streaming digest of a byte sequence. */
export class Phase31BDigest {
  private readonly hash: Hash = createHash('sha256');
  private length = 0;

  update(bytes: Buffer): void {
    this.hash.update(bytes);
    this.length += bytes.byteLength;
  }

  digest(): string {
    return this.hash.digest('hex');
  }

  get bytes(): number {
    return this.length;
  }
}

/** The size of a file, in bytes. */
export function phase31bFileSize(path: string): number {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile()) throw new Phase31BIoError('io', `the path ${path} is not a regular file`);
  return Number(stat.size);
}

/** Does the path exist? */
export function phase31bExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The refusal of a missing file. */
export function phase31bRequireFile(path: string, maxBytes: number): string {
  if (!phase31bExists(path)) {
    throw new Phase31BError('evidence', `the required file ${path} is missing`);
  }
  return phase31bReadBoundedText(path, maxBytes);
}

/** Resolve only retained evidence beneath the job's evidence root, without symlink ancestors. */
export function phase31bEvidencePath(envelopeRoot: string, relative: string): string {
  if (!/^evidence\/(envelopes|transport|wire|ledger)\/[A-Za-z0-9_.-]+$/u.test(relative)) {
    throw new Phase31BIoError('evidence-path', 'unsafe evidence reference');
  }
  const root = resolve(envelopeRoot, '../..');
  const target = resolve(root, relative);
  for (let current = target; current !== root; current = dirname(current)) {
    if (lstatSync(current).isSymbolicLink()) throw new Phase31BIoError('evidence-path', 'symlink evidence reference');
  }
  return target;
}
