/**
 * ELG-E3 — the canonical bytes of the atomic fill-commit kernel.
 *
 * This module belongs to the SHARED closure. It carries the canonical JSON bytes and the
 * SHA-256 ONLY. It carries no defaulting, no normalization, no proposal, no allocation, no
 * fee, no rounding, no lifecycle, no transition, no reducer, no projector, no expected-event,
 * no state digest and no decision function.
 */

import { createHash } from 'node:crypto';

/** The canonical JSON of a value. */
export function e3CanonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('a canonical number must be finite');
    if (!Number.isInteger(value)) throw new Error('an economic number must be an integer');
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => e3CanonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${e3CanonicalJson(source[key])}`)
      .join(',')}}`;
  }
  throw new Error(`a canonical value may not be ${typeof value}`);
}

/** The canonical bytes of a value: the canonical JSON and a final LF. */
export function e3CanonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${e3CanonicalJson(value)}\n`, 'utf8');
}

/** The SHA-256 of the canonical bytes of a value. */
export function e3CanonicalDigest(value: unknown): string {
  return createHash('sha256').update(e3CanonicalBytes(value)).digest('hex');
}

/** The SHA-256 of a byte buffer. */
export function e3Sha256OfBytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The SHA-256 of the bytes of a file-like buffer. */
export function e3Sha256OfText(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/**
 * The deterministic identifier of one named tuple.
 *
 * The identifier is the SHA-256 of the pipe-joined tuple. It never contains a process
 * metadata value.
 */
export function e3DeterministicId(parts: readonly (string | number | null)[]): string {
  return createHash('sha256')
    .update(Buffer.from(parts.map((part) => String(part)).join('|'), 'utf8'))
    .digest('hex');
}
