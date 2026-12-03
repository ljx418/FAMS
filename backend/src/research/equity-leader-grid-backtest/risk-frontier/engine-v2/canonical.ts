/**
 * ELG-E2 — the producer's canonical primitives.
 *
 * The canonical bytes of the E2 journal are UTF-8, keys lexicographically sorted
 * recursively, arrays in their frozen order, integers in base-10 without an exponent and a
 * final LF. No timestamp, path, PID, inode or nonce enters an economic byte.
 *
 * These primitives belong to the PRODUCER closure. The verifier re-implements them
 * independently in `verifier-v2/canonical.ts`: the two closures share no economic helper.
 */

import { createHash } from 'node:crypto';

/** The canonical JSON of a value. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('a canonical number must be finite');
    if (Number.isInteger(value)) return String(value);
    throw new Error('an economic number must be an integer');
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`)
      .join(',')}}`;
  }
  throw new Error(`a canonical value may not be ${typeof value}`);
}

/** The canonical bytes of a value: the canonical JSON and a final LF. */
export function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
}

/** The SHA-256 of the canonical bytes of a value. */
export function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(canonicalBytes(value)).digest('hex');
}

/** The SHA-256 of a byte buffer. */
export function sha256OfBytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * A deterministic identifier.
 *
 * The identifier is the SHA-256 of the canonical JSON of the named identity tuple. No
 * random value, timestamp or process identity ever enters it.
 */
export function deterministicId(parts: readonly (string | number | null)[]): string {
  return createHash('sha256').update(canonicalBytes(parts)).digest('hex');
}

/** The ROUND HALF UP of an exact rational, as an integer. */
export function roundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) throw new Error('a rational denominator may not be zero');
  if (numerator < 0) return -roundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** Compare two strings in the canonical, locale-independent order. */
export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Compare two numbers. */
export function compareNumbers(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Is the value a safe integer? */
export function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** A deep clone of a JSON-safe value. */
export function deepClone<T>(value: T): T {
  return JSON.parse(canonicalJson(value)) as T;
}
