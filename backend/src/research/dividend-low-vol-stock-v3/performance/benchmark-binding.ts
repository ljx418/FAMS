/**
 * DLV3-401 — the benchmark binding (pure functions).
 *
 * The frozen contract (§4) binds the formal benchmarks and the proxy:
 *
 *   B0  `H00300`  沪深300全收益指数        — formal
 *   B1  `H20269`  中证红利低波动全收益指数  — formal, the primary comparison
 *   P0  `512890`  买入并持有              — proxy only
 *
 * The binding is EXACT, field by field: `code`, `name`, `kind`, `role` and
 * `promotionEligible`. A `FAKE` descriptor that carries the right kind and
 * role is still refused.
 *
 * `H30269` is a PRICE index: it is the negative control, constructed from
 * its real identity string and its authoritative semantic metadata; no time
 * series of it is ever read.
 */

import {
  BENCHMARKS, H30269_NEGATIVE_CONTROL, PerformanceContractError,
  type BenchmarkDescriptor, type BenchmarkRole,
} from './contracts.js';

export type BenchmarkSlot = 'B0' | 'B1' | 'P0';

/** The roles a slot may carry. */
export const SLOT_ROLES: Readonly<Record<BenchmarkSlot, BenchmarkRole>> = Object.freeze({
  B0: 'formal',
  B1: 'formal_primary',
  P0: 'proxy_only',
});

/** The fields the binding compares. */
export const BINDING_FIELDS = Object.freeze(['code', 'name', 'kind', 'role', 'promotionEligible'] as const);
export type BindingField = (typeof BINDING_FIELDS)[number];

export interface BoundBenchmark {
  slot: BenchmarkSlot;
  descriptor: BenchmarkDescriptor;
  promotionEligible: boolean;
  substitutesFormal: boolean;
}

/**
 * Bind a descriptor to a slot, field by field.
 *
 * The binding fails closed: a price index, a proxy and a `FAKE` descriptor
 * may never occupy a formal slot.
 */
export function bindBenchmark(slot: BenchmarkSlot, descriptor: BenchmarkDescriptor): BoundBenchmark {
  const expected = BENCHMARKS[slot];
  const mismatches: string[] = [];
  for (const field of BINDING_FIELDS) {
    if (descriptor[field] !== expected[field]) {
      mismatches.push(`${field}: the observed value is ${String(descriptor[field])}, the frozen value is ${String(expected[field])}`);
    }
  }
  if (mismatches.length > 0) {
    throw new PerformanceContractError('BENCHMARK_FIELD_MISMATCH', `the descriptor ${descriptor.code} may not occupy the slot ${slot}: ${mismatches.join('; ')}`, {
      slot, expected, observed: descriptor, mismatches,
    });
  }
  return {
    slot,
    descriptor,
    promotionEligible: descriptor.promotionEligible,
    substitutesFormal: false,
  };
}

/** The frozen benchmark of a slot. */
export function benchmarkOf(slot: BenchmarkSlot): BoundBenchmark {
  return bindBenchmark(slot, BENCHMARKS[slot]);
}

/**
 * The negative control: a price index that may never satisfy B1.
 *
 * The descriptor is built from the real identity string and the
 * authoritative semantic metadata only.
 */
export function negativeControlDescriptor(): BenchmarkDescriptor {
  return { ...H30269_NEGATIVE_CONTROL };
}

/** Try to use a descriptor as a formal benchmark; the proxy and the price index are refused. */
export function assertFormalBenchmark(descriptor: BenchmarkDescriptor): void {
  if (descriptor.kind !== 'total_return') {
    throw new PerformanceContractError('BENCHMARK_IDENTITY_MISMATCH', `the price index ${descriptor.code} may never stand in for a total-return benchmark`, { code: descriptor.code, kind: descriptor.kind });
  }
  if (descriptor.role === 'proxy_only') {
    throw new PerformanceContractError('BENCHMARK_ROLE_MISMATCH', `the proxy ${descriptor.code} may never stand in for a formal benchmark`, { code: descriptor.code });
  }
}

/** The proxy may never decide a promotion nor make up a missing B1. */
export function assertProxyNotPromotionEligible(descriptor: BenchmarkDescriptor): void {
  if (descriptor.promotionEligible) {
    throw new PerformanceContractError('BENCHMARK_ROLE_MISMATCH', `the proxy ${descriptor.code} may not be promotion eligible`, { code: descriptor.code });
  }
}
