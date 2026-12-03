/**
 * ELG-E1V — the local canonical primitives.
 *
 * The verifier is INDEPENDENT of the engine: it re-implements the canonical JSON, the
 * SHA-256 digest, the deterministic identifier, the half-up rounding and the signed
 * largest-remainder allocation locally. It never imports `engine/canonical.ts`,
 * `engine/orders.ts` or any other engine helper (contract 53 section 3.3).
 *
 * The formulas are the FROZEN E1 formulas, re-derived from the contract, not copied from
 * the engine source. Every arithmetic path is integer: no floating point decides a fen.
 */

import { createHash } from 'node:crypto';

/** The canonical JSON of a value: the sorted keys, the arrays in their frozen order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    const parts = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`,
    );
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The SHA-256 of the canonical bytes of a value. */
export function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

/** The SHA-256 of a UTF-8 text. */
export function sha256OfText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * The deterministic identifier of the frozen E1 formula.
 *
 * The identifier is the first 32 hex characters of the SHA-256 of the canonical JSON of
 * the stringified identity parts. It never contains a path, a timestamp, a process id or a
 * random value.
 */
export function deterministicId(parts: readonly (string | number)[]): string {
  const canonical = canonicalJson(parts.map((part) => String(part)));
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32);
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

/** One consumed lot of a signed realized-P&L allocation. */
export interface ElgE1vPnlAllocation {
  readonly lotId: string;
  readonly rawBasisFen: number;
  readonly buyCostFen: number;
}

/**
 * Allocate one signed realized-P&L amount across consumed lots without creating or
 * losing a fen.
 *
 * The allocation uses integer largest remainders over the allocated raw basis plus the
 * allocated buy cost, and the tie-break is the lexical lot id. The sum of the allocations
 * is EXACTLY the signed total, including a zero total and a negative total.
 */
export function allocateRealizedPnlFen(
  totalFen: number,
  allocations: readonly ElgE1vPnlAllocation[],
): Map<string, number> {
  if (!isSafeInteger(totalFen)) {
    throw new Error('the realized P&L must be a safe integer');
  }
  const ordered = [...allocations].sort((left, right) =>
    compareStrings(left.lotId, right.lotId),
  );
  if (ordered.length === 0) return new Map();
  const weights = ordered.map(
    (allocation) => allocation.rawBasisFen + allocation.buyCostFen,
  );
  for (const weight of weights) {
    if (!isSafeInteger(weight) || weight < 0) {
      throw new Error('the realized P&L weights must be non-negative safe integers');
    }
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight === 0) {
    // No weight: the whole signed amount goes to the lexically first lot and the others
    // receive nothing. The sum is still exact.
    return new Map(
      ordered.map((allocation, index) => [allocation.lotId, index === 0 ? totalFen : 0]),
    );
  }
  const sign = totalFen < 0 ? -1 : 1;
  const magnitude = BigInt(Math.abs(totalFen));
  const denominator = BigInt(totalWeight);
  const rows = ordered.map((allocation, index) => {
    const numerator = magnitude * BigInt(weights[index]!);
    return {
      lotId: allocation.lotId,
      quotient: Number(numerator / denominator),
      remainder: numerator % denominator,
    };
  });
  let undistributed =
    Math.abs(totalFen) - rows.reduce((sum, row) => sum + row.quotient, 0);
  const remainderOrder = [...rows].sort((left, right) => {
    if (left.remainder !== right.remainder) {
      return left.remainder > right.remainder ? -1 : 1;
    }
    return compareStrings(left.lotId, right.lotId);
  });
  for (let index = 0; index < remainderOrder.length && undistributed > 0; index += 1) {
    remainderOrder[index]!.quotient += 1;
    undistributed -= 1;
  }
  return new Map(rows.map((row) => [row.lotId, sign * row.quotient]));
}
