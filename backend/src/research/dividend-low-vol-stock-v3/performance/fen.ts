/**
 * DLV3-401 — the safe integer fen arithmetic.
 *
 * The addendum (§1): the amounts are integer fen, every statutory fee is
 * rounded half-up on the integer fen, and the accumulation uses CHECKED-SAFE
 * arithmetic. An overflow fails closed: it is never wrapped, never clamped
 * and never silently turned into a float.
 */

import { PerformanceContractError, type Fen } from './contracts.js';

/** The maximum amount the safe arithmetic accepts. */
export const MAX_SAFE_FEN = Number.MAX_SAFE_INTEGER;

/** Assert that a value is a safe integer number of fen. */
export function assertSafeFen(value: number, label: string): Fen {
  if (!Number.isSafeInteger(value)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the amount ${label} is not a safe integer number of fen: ${String(value)}`, { label, value });
  }
  return value;
}

/** A checked-safe addition. */
export function addFen(a: number, b: number, label: string): Fen {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the accumulation ${label} overflows the safe integer range`, { label, a, b });
  }
  return sum;
}

/** A checked-safe subtraction. */
export function subFen(a: number, b: number, label: string): Fen {
  const difference = a - b;
  if (!Number.isSafeInteger(difference)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the accumulation ${label} overflows the safe integer range`, { label, a, b });
  }
  return difference;
}

/** A checked-safe multiplication by an integer factor. */
export function mulFen(a: number, factor: number, label: string): Fen {
  const product = a * factor;
  if (!Number.isSafeInteger(product)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the accumulation ${label} overflows the safe integer range`, { label, a, factor });
  }
  return product;
}

/**
 * The half-up rounding of a rational amount onto integer fen.
 *
 * The numerator and the denominator are integers, so the rounding is exact:
 * `floor((2 * numerator + denominator) / (2 * denominator))` for a
 * non-negative amount.
 */
export function halfUpFen(numerator: number, denominator: number, label: string): Fen {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the rounding of ${label} is not exact`, { label, numerator, denominator });
  }
  const sign = numerator < 0 ? -1 : 1;
  const absolute = Math.abs(numerator);
  const rounded = Math.floor((2 * absolute + denominator) / (2 * denominator));
  const result = sign * rounded;
  return assertSafeFen(result, label);
}

/** The fen amount of a basis-point share of a fen amount. */
export function bpsFen(amountFen: number, bps: number, label: string): Fen {
  if (!Number.isInteger(bps)) {
    throw new PerformanceContractError('METRIC_NOT_COMPUTABLE', `the rate of ${label} is not an integer number of basis points`, { label, bps });
  }
  return halfUpFen(amountFen * bps, 10000, label);
}
