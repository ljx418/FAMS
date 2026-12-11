/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the PRODUCER's counting sink.
 *
 * The sink is a streaming counter of the canonical bytes of the canonical stream. It
 * never holds the whole stream: it counts the bytes, it hashes them incrementally and it
 * remembers the largest single row.
 *
 * The verifier owns its own sink. The two sinks must agree about the number of the open
 * sessions N, about the number of the company actions A, about the denominator
 * 1104 * N + A, about the number of the canonical bytes and about the aggregate hash of
 * the stream. A disagreement stops the capture before the canonical roots are written.
 */

import { createHash } from 'node:crypto';

import {
  Phase31CError,
  PHASE31C_MAX_ROW_BYTES,
  phase31cCanonicalBytes,
  phase31cSha256,
} from '../contracts.js';
import { phase31cDenominator } from '../capacity.js';

/** The result of the producer's counting sink. */
export interface Phase31cProducerCounting {
  readonly sessions: number;
  readonly actions: number;
  readonly units: number;
  readonly rows: number;
  readonly bytes: number;
  readonly digest: string;
  readonly maxRowBytes: number;
}

/** The kind of the counted unit. */
export type Phase31cCountedKind = 'session' | 'action' | 'other';

export class Phase31cProducerCountingSink {
  private readonly hash = createHash('sha256');
  private sessions = 0;
  private actions = 0;
  private rows = 0;
  private bytes = 0;
  private maxRowBytes = 0;

  /** Count one canonical unit of the stream. */
  push(unit: unknown, kind: Phase31cCountedKind): void {
    const payload = phase31cCanonicalBytes(unit);
    if (payload.length > PHASE31C_MAX_ROW_BYTES) {
      throw new Phase31CError(
        'capacity',
        `a canonical row of ${String(payload.length)} bytes exceeds the row limit`,
      );
    }
    this.hash.update(payload);
    this.bytes += payload.length;
    this.rows += 1;
    if (payload.length > this.maxRowBytes) this.maxRowBytes = payload.length;
    if (kind === 'session') this.sessions += 1;
    else if (kind === 'action') this.actions += 1;
  }

  /** The result of the sink. */
  result(): Phase31cProducerCounting {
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

  /** The digest of the canonical bytes of one unit, for the cross check of the sides. */
  static digestOf(unit: unknown): string {
    return phase31cSha256(phase31cCanonicalBytes(unit));
  }
}
