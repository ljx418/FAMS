/**
 * PHASE31B-PROVIDER-BOUNDARY — the typed request IPC.
 *
 * A worker never names a URL, a host, a port, a command, a path, a credential or a socket.
 * It names a LOGICAL UNIT of the sealed plan, and the broker decides what that means. The
 * frame is closed: an unknown field, a wrong job, a wrong receipt, a repeated sequence, a
 * sequence that does not follow the previous one, an argument that does not match the
 * sealed plan and an oversized frame are all refused BEFORE a single byte reaches the
 * wire.
 *
 * The answer carries a status, a fixed relative evidence reference and a digest. It never
 * carries an execution capability and it never carries a file that the caller may read.
 */

import { readSync, writeSync } from 'node:fs';

import {
  PHASE31B_IPC_FIELDS,
  PHASE31B_IPC_SCHEMA,
  PHASE31B_MAX_FRAME_BYTES,
  Phase31BError,
  phase31bCanonicalJson,
  phase31bClosedFieldErrors,
  phase31bIsPlainObject,
} from './contracts.js';

/** The operations of the request IPC. */
export const PHASE31B_IPC_OPERATIONS: readonly string[] = Object.freeze(['execute', 'status']);

/** One frame of the request IPC. */
export interface Phase31BIpcFrame {
  readonly schemaVersion: string;
  readonly jobId: string;
  readonly activationSha256: string;
  readonly planSha256: string;
  readonly sequence: number;
  readonly logicalId: string;
  readonly operation: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** The answer of the request IPC. */
export interface Phase31BIpcAnswer {
  readonly schemaVersion: string;
  readonly sequence: number;
  readonly status: 'OK' | 'REUSED' | 'FAILED';
  readonly reason: string;
  /** the fixed relative reference of the evidence, relative to the evidence root */
  readonly evidencePath: string | null;
  /** the physical digest of the evidence */
  readonly evidenceSha256: string | null;
  readonly errorCode: string;
}

/** Encode one frame. */
export function phase31bEncodeIpcFrame(frame: Phase31BIpcFrame): Buffer {
  const bytes = Buffer.from(`${phase31bCanonicalJson(frame)}\n`, 'utf8');
  if (bytes.length > PHASE31B_MAX_FRAME_BYTES) {
    throw new Phase31BError('ipc', `the frame carries ${bytes.length} bytes instead of ${PHASE31B_MAX_FRAME_BYTES}`);
  }
  return bytes;
}

/** Decode one frame without validating it. */
export function phase31bDecodeIpcFrame(line: Buffer): unknown {
  if (line.length > PHASE31B_MAX_FRAME_BYTES) {
    throw new Phase31BError('ipc', `the frame carries ${line.length} bytes instead of ${PHASE31B_MAX_FRAME_BYTES}`);
  }
  const text = line.toString('utf8').trim();
  if (text.length === 0) throw new Phase31BError('ipc', 'the frame is empty');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Phase31BError('ipc', 'the frame is not JSON');
  }
  return parsed;
}

/** The context of the validation of one frame. */
export interface Phase31BIpcContext {
  readonly jobId: string;
  readonly activationSha256: string;
  readonly planSha256: string;
  /** the sequence that the frame must carry */
  readonly expectedSequence: number;
  /** the sealed plan: the logical identity and the canonical arguments of every unit */
  readonly plan: ReadonlyMap<string, string>;
}

/**
 * Validate one frame against the sealed plan.
 *
 * The function returns the list of the reasons of the refusal. An empty list means that
 * the frame may be executed.
 */
export function phase31bValidateIpcFrame(value: unknown, context: Phase31BIpcContext): readonly string[] {
  const errors = phase31bClosedFieldErrors(value, PHASE31B_IPC_FIELDS);
  if (errors.length > 0) return errors;
  const frame = value as Record<string, unknown>;
  if (frame['schemaVersion'] !== PHASE31B_IPC_SCHEMA) {
    errors.push('the frame carries another schema version');
  }
  if (frame['jobId'] !== context.jobId) {
    errors.push('the frame carries another job');
  }
  if (frame['activationSha256'] !== context.activationSha256) {
    errors.push('the frame carries another activation');
  }
  if (frame['planSha256'] !== context.planSha256) {
    errors.push('the frame carries another plan');
  }
  if (frame['sequence'] !== context.expectedSequence) {
    errors.push(`the frame carries the sequence ${String(frame['sequence'])} instead of ${context.expectedSequence}`);
  }
  const operation = frame['operation'];
  if (typeof operation !== 'string' || !PHASE31B_IPC_OPERATIONS.includes(operation)) {
    errors.push(`the frame carries the unknown operation ${String(operation)}`);
  }
  const logicalId = frame['logicalId'];
  if (typeof logicalId !== 'string' || logicalId.length !== 64) {
    errors.push('the frame carries no logical identity');
    return errors;
  }
  if (!phase31bIsPlainObject(frame['args'])) {
    errors.push('the frame carries no argument object');
    return errors;
  }
  const planned = context.plan.get(logicalId);
  if (planned === undefined) {
    errors.push('the logical unit of the frame is not a unit of the sealed plan');
    return errors;
  }
  const actual = phase31bCanonicalJson(frame['args']);
  if (actual !== planned) {
    errors.push('the arguments of the frame do not match the arguments of the sealed plan');
  }
  return errors;
}


/** The answer of the request IPC, as the client reads it. */
export interface Phase31BIpcClientAnswer {
  readonly schemaVersion: string;
  readonly sequence: number;
  readonly status: string;
  readonly reason: string;
  readonly evidencePath: string | null;
  readonly evidenceSha256: string | null;
  readonly errorCode: string;
}

/**
 * The client of the typed request IPC.
 *
 * The client is synchronous: a frame is answered before the next one is sent, so the
 * sequence of the channel is strict and a caller can never overtake its own request.
 */
export class Phase31BIpcClient {
  private sequence = 0;
  private buffer = Buffer.alloc(0);

  constructor(
    private readonly fd: number,
    readonly jobId: string,
    readonly activationSha256: string,
    readonly planSha256: string,
  ) {}

  /** The sequence that the next frame carries. */
  get nextSequence(): number {
    return this.sequence;
  }

  /** Send one frame and read its answer. */
  send(logicalId: string, operation: string, args: Record<string, unknown>): Phase31BIpcClientAnswer {
    const frame: Phase31BIpcFrame = {
      schemaVersion: PHASE31B_IPC_SCHEMA,
      jobId: this.jobId,
      activationSha256: this.activationSha256,
      planSha256: this.planSha256,
      sequence: this.sequence,
      logicalId,
      operation,
      args,
    };
    const bytes = Buffer.from(`${phase31bCanonicalJson(frame)}\n`, 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(this.fd, bytes, offset, bytes.length - offset, null);
      if (written <= 0) throw new Phase31BError('ipc', 'the frame was not written completely');
      offset += written;
    }
    this.sequence += 1;
    return this.receive();
  }

  /** Send a raw frame that the closed validation must refuse. */
  sendRaw(frame: unknown): Phase31BIpcClientAnswer {
    const bytes = Buffer.from(`${phase31bCanonicalJson(frame)}\n`, 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(this.fd, bytes, offset, bytes.length - offset, null);
      if (written <= 0) throw new Phase31BError('ipc', 'the frame was not written completely');
      offset += written;
    }
    this.sequence += 1;
    return this.receive();
  }

  private receive(): Phase31BIpcClientAnswer {
    for (;;) {
      const newline = this.buffer.indexOf(0x0a);
      if (newline >= 0) {
        const line = this.buffer.subarray(0, newline).toString('utf8');
        this.buffer = this.buffer.subarray(newline + 1);
        const parsed = JSON.parse(line) as Phase31BIpcClientAnswer;
        return parsed;
      }
      const chunk = Buffer.allocUnsafe(65536);
      const count = readSync(this.fd, chunk, 0, chunk.length, null);
      if (count <= 0) throw new Phase31BError('ipc', 'the broker closed the request channel');
      this.buffer = Buffer.concat([this.buffer, chunk.subarray(0, count)]);
    }
  }
}
