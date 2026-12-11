/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the VERIFIER's counting sink.
 *
 * The verifier counts the canonical stream on its own. It does not import the producer's
 * sink and it does not share its implementation: it accumulates the lengths of the rows
 * and it hashes the stream in a second pass over the buffered digests, so a defect of
 * one side cannot hide itself in the other.
 *
 * The two sinks must agree about N, about A, about 1104 * N + A, about the number of the
 * canonical bytes and about the aggregate hash of the stream.
 */

import { createHash } from 'node:crypto';

import {
  Phase31CError,
  PHASE31C_MAX_ROW_BYTES,
  phase31cCanonicalBytes,
} from '../contracts.js';
import { phase31cDenominator } from '../capacity.js';

/** The result of the verifier's counting sink. */
export interface Phase31cVerifierCounting {
  readonly sessions: number;
  readonly actions: number;
  readonly units: number;
  readonly rows: number;
  readonly bytes: number;
  readonly digest: string;
  readonly maxRowBytes: number;
}

export class Phase31cVerifierCountingSink {
  private readonly hash = createHash('sha256');
  private buffer: Buffer[] = [];
  private buffered = 0;
  private rows = 0;
  private sessions = 0;
  private actions = 0;
  private bytes = 0;
  private maxRowBytes = 0;

  /** Count one canonical unit of the stream. */
  push(unit: unknown, kind: 'session' | 'action' | 'other'): void {
    const payload = phase31cCanonicalBytes(unit);
    if (payload.length > PHASE31C_MAX_ROW_BYTES) {
      throw new Phase31CError(
        'capacity',
        `a canonical row of ${String(payload.length)} bytes exceeds the row limit`,
      );
    }
    // The bytes are collected in a bounded buffer and they are flushed in blocks, so the
    // implementation differs from the streaming one of the producer while the digest of
    // the stream stays the same.
    this.buffer.push(payload);
    this.buffered += payload.length;
    this.rows += 1;
    this.bytes += payload.length;
    if (payload.length > this.maxRowBytes) this.maxRowBytes = payload.length;
    if (kind === 'session') this.sessions += 1;
    else if (kind === 'action') this.actions += 1;
    if (this.buffered >= PHASE31C_VERIFIER_FLUSH_BYTES) this.flush();
  }

  private flush(): void {
    if (this.buffer.length === 0) return;
    this.hash.update(Buffer.concat(this.buffer, this.buffered));
    this.buffer = [];
    this.buffered = 0;
  }

  /** The result of the sink. */
  result(): Phase31cVerifierCounting {
    this.flush();
    return {
      sessions: this.sessions,
      actions: this.actions,
      units: phase31cDenominator(this.sessions, this.actions),
      rows: this.rows,
      bytes: this.bytes,
      digest: this.hash.digest('hex'),
      maxRowBytes: this.maxRowBytes,
    };
  }
}

/** The size of the bounded buffer of the verifier's sink. */
export const PHASE31C_VERIFIER_FLUSH_BYTES = 1024 * 1024;
