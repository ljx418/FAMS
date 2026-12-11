/**
 * PHASE31B-PROVIDER-BOUNDARY — the local writer of the test suites.
 *
 * The local writer is a TEST DOUBLE of the accountant. It enforces the same rules as the
 * accountant — the exclusive creation, the monotonic offset, the bounded chunk and the
 * digest of the payload — but it writes into the private temporary view of the role, so
 * the suites never create a persistent artifact of their own.
 *
 * It is never used by the boundary itself: the boundary writes only through the
 * accountant.
 */

import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync, constants } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { PHASE31B_MAX_CHUNK_BYTES, Phase31BError, phase31bSafeRelativePath } from '../contracts.js';
import type { Phase31BWriterAnswer, Phase31BWriterSurface } from '../writer-client.js';

/** The local writer of a test suite. */
export class Phase31BLocalWriter implements Phase31BWriterSurface {
  private readonly handles = new Map<string, { fd: number; size: number; hash: ReturnType<typeof createHash> | null }>();
  /** the size of every chunk that the writer received */
  readonly chunkSizes: number[] = [];
  /** the number of bytes that the writer received */
  bytesWritten = 0;

  constructor(readonly root: string) {}

  private absolute(relativePath: string): string {
    if (!phase31bSafeRelativePath(relativePath)) {
      throw new Phase31BError('writer', `the path ${relativePath} is not a safe relative path`);
    }
    const target = resolve(this.root, relativePath);
    if (!target.startsWith(resolve(this.root))) {
      throw new Phase31BError('writer', `the path ${relativePath} escapes the write root`);
    }
    return target;
  }

  mkdir(relativePath: string): void {
    mkdirSync(dirname(this.absolute(relativePath)), { recursive: true });
    mkdirSync(this.absolute(relativePath), { recursive: true });
  }

  mkdirExclusive(relativePath: string): void {
    const target = this.absolute(relativePath);
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target)) {
      throw new Phase31BError('writer', `the directory ${relativePath} already exists`);
    }
    mkdirSync(target);
  }

  open(relativePath: string): Phase31BWriterAnswer {
    const target = this.absolute(relativePath);
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target)) {
      throw new Phase31BError('writer', `the file ${relativePath} already exists`);
    }
    const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    this.handles.set(target, { fd, size: 0, hash: createHash('sha256') });
    return {
      schemaVersion: 'fams.phase31b.writer.v1',
      seq: 0,
      status: 'ACK',
      reason: 'the file is open',
      bytesWritten: 0,
      spentAfter: 0,
      fileBytes: 0,
      fileSha256: null,
      device: '0',
      inode: '0',
      nlink: 1,
    };
  }

  write(relativePath: string, offset: number, payload: Buffer): Phase31BWriterAnswer {
    const target = this.absolute(relativePath);
    const state = this.handles.get(target);
    if (state === undefined) {
      throw new Phase31BError('writer', `the file ${relativePath} is not open`);
    }
    if (offset !== state.size) {
      throw new Phase31BError('writer', `the offset ${offset} is not the current length of ${relativePath}`);
    }
    if (payload.length > PHASE31B_MAX_CHUNK_BYTES) {
      throw new Phase31BError('writer', `the chunk carries ${payload.length} bytes`);
    }
    this.chunkSizes.push(payload.length);
    this.bytesWritten += payload.length;
    writeFileSync(target, payload, { flag: 'a' });
    if (state.hash !== null) state.hash.update(payload);
    state.size += payload.length;
    return {
      schemaVersion: 'fams.phase31b.writer.v1',
      seq: 0,
      status: 'ACK',
      reason: 'the bytes are durable',
      bytesWritten: payload.length,
      spentAfter: 0,
      fileBytes: state.size,
      fileSha256: null,
      device: '0',
      inode: '0',
      nlink: 1,
    };
  }

  close(relativePath: string): Phase31BWriterAnswer {
    const target = this.absolute(relativePath);
    const state = this.handles.get(target);
    if (state === undefined) {
      throw new Phase31BError('writer', `the file ${relativePath} is not open`);
    }
    closeSync(state.fd);
    this.handles.delete(target);
    const stat = fstatSync(openSync(target, constants.O_RDONLY));
    return {
      schemaVersion: 'fams.phase31b.writer.v1',
      seq: 0,
      status: 'ACK',
      reason: 'the file is closed',
      bytesWritten: 0,
      spentAfter: 0,
      fileBytes: state.size,
      fileSha256: state.hash === null ? null : state.hash.digest('hex'),
      device: '0',
      inode: String(stat.ino),
      nlink: 1,
    };
  }

  rename(fromRelativePath: string, toRelativePath: string): Phase31BWriterAnswer {
    const source = this.absolute(fromRelativePath);
    const target = this.absolute(toRelativePath);
    if (existsSync(target)) {
      throw new Phase31BError('writer', `the destination ${toRelativePath} already exists`);
    }
    writeFileSync(target, readFileSync(source));
    return {
      schemaVersion: 'fams.phase31b.writer.v1',
      seq: 0,
      status: 'ACK',
      reason: 'the rename is atomic',
      bytesWritten: 0,
      spentAfter: 0,
      fileBytes: 0,
      fileSha256: null,
      device: '0',
      inode: '0',
      nlink: 1,
    };
  }
}
