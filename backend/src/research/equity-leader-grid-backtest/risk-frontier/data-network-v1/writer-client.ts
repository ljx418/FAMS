/**
 * PHASE31B-PROVIDER-BOUNDARY — the client of the accountant's writer.
 *
 * A role NEVER opens a persistent artifact and NEVER creates a budget instance. It sends
 * its bytes to the accountant, which is the only process that holds the durable prepaid
 * credit, and it waits for the acknowledgement of the accountant.
 *
 * The protocol is a closed frame with a strictly increasing sequence. A replayed frame, a
 * frame with a wrong job or role, a frame with an unknown operation, a frame with a path
 * outside the role's write root and a frame whose payload does not match its digest are
 * all refused, and a refused frame never writes a byte.
 */

import { closeSync, readSync, writeSync } from 'node:fs';

import {
  PHASE31B_MAX_CHUNK_BYTES,
  PHASE31B_WRITER_SCHEMA,
  Phase31BError,
  phase31bCanonicalJson,
  phase31bClosedFieldErrors,
  phase31bSha256,
} from './contracts.js';

/** The operations of the writer protocol. */
export const PHASE31B_WRITER_OPERATIONS: readonly string[] = Object.freeze([
  'mkdir',
  'mkdir-exclusive',
  'open',
  'write',
  'close',
  'rename',
]);

/** One frame of the writer protocol. */
export interface Phase31BWriterFrame {
  readonly schemaVersion: string;
  readonly jobId: string;
  readonly role: string;
  readonly seq: number;
  readonly operation: string;
  readonly relativePath: string;
  /** the destination of a rename; it is empty for every other operation */
  readonly targetRelativePath: string;
  readonly offset: number;
  readonly bytesLength: number;
  readonly bytesSha256: string;
  readonly payloadBase64: string;
}

/** The acknowledgement of the accountant. */
export interface Phase31BWriterAnswer {
  readonly schemaVersion: string;
  readonly seq: number;
  readonly status: 'ACK' | 'NACK';
  readonly reason: string;
  readonly bytesWritten: number;
  readonly spentAfter: number;
  readonly fileBytes: number;
  readonly fileSha256: string | null;
  /** the device of the file, as the exact decimal number of the kernel */
  readonly device: string;
  /** the inode of the file, as the exact decimal number of the kernel */
  readonly inode: string;
  /** the number of hard links of the file */
  readonly nlink: number;
}

/**
 * The surface of the writer of the boundary.
 *
 * The producer, the verifier and the publisher use this surface and never the file
 * system: the accountant is the only process that opens a persistent descriptor.
 */
export interface Phase31BWriterSurface {
  mkdir(relativePath: string): void;
  mkdirExclusive(relativePath: string): void;
  open(relativePath: string): Phase31BWriterAnswer;
  write(relativePath: string, offset: number, payload: Buffer): Phase31BWriterAnswer;
  close(relativePath: string): Phase31BWriterAnswer;
  rename(fromRelativePath: string, toRelativePath: string): Phase31BWriterAnswer;
}

/**
 * The client of the accountant.
 *
 * The client is synchronous on purpose: the writer of a canonical stream must never be
 * able to run ahead of its acknowledgement.
 */
export class Phase31BWriterClient implements Phase31BWriterSurface {
  private sequence: number;
  private closed = false;

  constructor(
    private readonly fd: number,
    readonly jobId: string,
    readonly role: string,
    /** the sequence that the channel already carries; the client continues it */
    startSequence = 0,
  ) {
    this.sequence = startSequence;
  }

  private send(frame: Phase31BWriterFrame): Phase31BWriterAnswer {
    if (this.closed) throw new Phase31BError('writer', 'the writer client is closed');
    const bytes = Buffer.from(`${phase31bCanonicalJson(frame)}\n`, 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(this.fd, bytes, offset, bytes.length - offset, null);
      if (count <= 0) throw new Phase31BError('writer', 'the writer frame was not written completely');
      offset += count;
    }
    const answer = this.receive();
    if (answer.schemaVersion !== PHASE31B_WRITER_SCHEMA || answer.seq !== frame.seq) throw new Phase31BError('writer', 'ACK sequence mismatch');
    return answer;
  }

  private receive(): Phase31BWriterAnswer {
    const chunks: Buffer[] = [];
    let pending = Buffer.alloc(0);
    for (;;) {
      const buffer = Buffer.allocUnsafe(64 * 1024);
      const count = readSync(this.fd, buffer, 0, buffer.length, null);
      if (count <= 0) throw new Phase31BError('writer', 'the accountant closed the writer channel');
      pending = Buffer.concat([pending, buffer.subarray(0, count)]);
      const newline = pending.indexOf(0x0a);
      if (newline >= 0) {
        chunks.push(pending.subarray(0, newline));
        const line = Buffer.concat(chunks).toString('utf8');
        const parsed: unknown = JSON.parse(line);
        const errors = phase31bClosedFieldErrors(parsed, [
          'schemaVersion', 'seq', 'status', 'reason', 'bytesWritten', 'spentAfter', 'fileBytes',
          'fileSha256', 'device', 'inode', 'nlink',
        ]);
        if (errors.length > 0) {
          throw new Phase31BError('writer', `the acknowledgement is invalid: ${errors.join(', ')}`);
        }
        return parsed as Phase31BWriterAnswer;
      }
      chunks.push(pending);
      pending = Buffer.alloc(0);
    }
  }

  private frame(
    operation: string,
    relativePath: string,
    offset: number,
    payload: Buffer,
  ): Phase31BWriterFrame {
    const sequence = this.sequence;
    this.sequence += 1;
    return {
      schemaVersion: PHASE31B_WRITER_SCHEMA,
      jobId: this.jobId,
      role: this.role,
      seq: sequence,
      operation,
      relativePath,
      targetRelativePath: '',
      offset,
      bytesLength: payload.length,
      bytesSha256: phase31bSha256(payload),
      payloadBase64: payload.toString('base64'),
    };
  }

  private requireAck(answer: Phase31BWriterAnswer, operation: string): Phase31BWriterAnswer {
    if (answer.status !== 'ACK') {
      throw new Phase31BError('writer', `the accountant refused the ${operation}: ${answer.reason}`);
    }
    return answer;
  }

  /** Create one directory of the role's write root. */
  mkdir(relativePath: string): void {
    this.requireAck(this.send(this.frame('mkdir', relativePath, 0, Buffer.alloc(0))), 'mkdir');
  }

  /**
   * Create one directory of the role's write root exclusively.
   *
   * The accountant creates the parents and then creates the leaf with a non recursive
   * mkdir: a directory that already exists is a refusal and never a reuse.
   */
  mkdirExclusive(relativePath: string): void {
    this.requireAck(
      this.send(this.frame('mkdir-exclusive', relativePath, 0, Buffer.alloc(0))),
      'mkdir-exclusive',
    );
  }

  /** Open one file exclusively and return the accountant's initial state. */
  open(relativePath: string): Phase31BWriterAnswer {
    return this.requireAck(this.send(this.frame('open', relativePath, 0, Buffer.alloc(0))), 'open');
  }

  /**
   * Write one chunk at the given offset.
   *
   * The chunk is at most 64 KiB and the offset must be the current length of the file: the
   * writer never overwrites a byte that was already written.
   */
  write(relativePath: string, offset: number, payload: Buffer): Phase31BWriterAnswer {
    if (payload.length > PHASE31B_MAX_CHUNK_BYTES) {
      throw new Phase31BError('writer', `the chunk carries ${payload.length} bytes instead of ${PHASE31B_MAX_CHUNK_BYTES}`);
    }
    return this.requireAck(this.send(this.frame('write', relativePath, offset, payload)), 'write');
  }

  /** Close one file and return its physical digest. */
  close(relativePath: string): Phase31BWriterAnswer {
    return this.requireAck(this.send(this.frame('close', relativePath, 0, Buffer.alloc(0))), 'close');
  }

  /** Write a whole file in bounded chunks and close it. */
  writeFile(relativePath: string, payload: Buffer): Phase31BWriterAnswer {
    this.open(relativePath);
    let offset = 0;
    while (offset < payload.length) {
      const chunk = payload.subarray(offset, offset + PHASE31B_MAX_CHUNK_BYTES);
      this.write(relativePath, offset, chunk);
      offset += chunk.length;
    }
    return this.close(relativePath);
  }

  /** Run one operation of the accountant that carries no file. */
  operation(name: string, relativePath = '', payload: Buffer = Buffer.alloc(0)): Phase31BWriterAnswer {
    return this.send(this.frame(name, relativePath, 0, payload));
  }

  /**
   * Rename one path of the write root.
   *
   * The rename is atomic and it stays on one device. The accountant refuses a destination
   * that already exists, so a second publication of the same attempt is a refusal and
   * never an overwrite.
   */
  rename(fromRelativePath: string, toRelativePath: string): Phase31BWriterAnswer {
    const sequence = this.sequence;
    this.sequence += 1;
    const frame: Phase31BWriterFrame = {
      schemaVersion: PHASE31B_WRITER_SCHEMA,
      jobId: this.jobId,
      role: this.role,
      seq: sequence,
      operation: 'rename',
      relativePath: fromRelativePath,
      targetRelativePath: toRelativePath,
      offset: 0,
      bytesLength: 0,
      bytesSha256: phase31bSha256(Buffer.alloc(0)),
      payloadBase64: '',
    };
    return this.requireAck(this.send(frame), 'rename');
  }

  /** Close the channel. */
  closeChannel(): void {
    if (this.closed) return;
    this.closed = true;
    try { closeSync(this.fd); } catch { /* the channel is already gone */ }
  }
}
