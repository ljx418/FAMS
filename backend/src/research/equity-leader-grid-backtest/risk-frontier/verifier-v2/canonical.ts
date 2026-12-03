/**
 * ELG-E2 — the verifier's canonical primitives.
 *
 * This is an INDEPENDENT implementation of the canonical rules of contract §4. It shares no
 * source with the producer: the two closures were written separately, and the source guard
 * of the acceptance matrix proves that neither imports the other.
 *
 * The bytes are identical by specification, not by shared code: UTF-8, the object keys
 * lexicographically sorted recursively, the arrays in their frozen order, the integers in
 * base 10 without an exponent and a final LF.
 */

import { createHash } from 'node:crypto';

/** The canonical JSON text of a value. */
export function verifierCanonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('a canonical number must be finite');
    if (!Number.isInteger(value)) throw new Error('an economic number must be an integer');
    return value.toString(10);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const entry of value) parts.push(verifierCanonicalJson(entry));
    return `[${parts.join(',')}]`;
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const names = Object.keys(source)
      .filter((name) => source[name] !== undefined)
      .sort();
    const parts: string[] = [];
    for (const name of names) {
      parts.push(`${JSON.stringify(name)}:${verifierCanonicalJson(source[name])}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new Error(`a canonical value may not be ${typeof value}`);
}

/** The canonical bytes of a value: the canonical JSON and a final LF. */
export function verifierCanonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${verifierCanonicalJson(value)}\n`, 'utf8');
}

/** The SHA-256 of the canonical bytes of a value. */
export function verifierCanonicalDigest(value: unknown): string {
  return createHash('sha256').update(verifierCanonicalBytes(value)).digest('hex');
}

/** The SHA-256 of a byte buffer. */
export function verifierSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The deterministic identifier of a named identity tuple. */
export function verifierDeterministicId(parts: readonly (string | number | null)[]): string {
  return createHash('sha256').update(verifierCanonicalBytes(parts)).digest('hex');
}

/** The round half up of an exact rational, as an integer. */
export function verifierRoundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  if (numerator < 0) return -verifierRoundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** The lexical comparison of two strings. */
export function verifierCompare(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Is the value a safe integer? */
export function verifierIsInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}
