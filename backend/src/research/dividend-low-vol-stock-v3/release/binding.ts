/**
 * DLV3-310 — the upstream binding.
 *
 * Before a single fact of the upstream candidate is read, the runId, the
 * payload hash and the combined protocol hash are bound to the values of the
 * checkpoint. A mismatch is a REFUSAL, never a repair: the accepted
 * candidate is never rewritten to make a binding succeed.
 */

export const UPSTREAM_ERROR_CODES = Object.freeze([
  'DLV3_RELEASE_UPSTREAM_MISMATCH',
] as const);
export type UpstreamErrorCode = (typeof UPSTREAM_ERROR_CODES)[number];

export class UpstreamError extends Error {
  readonly code: UpstreamErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: UpstreamErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'UpstreamError';
    this.code = code;
    this.details = details;
  }
}

/** The identity of the accepted upstream candidate. */
export interface UpstreamBinding {
  runId: string;
  payloadHash: string;
  combinedProtocolHash: string;
}

export interface BindingResult {
  ok: boolean;
  expected: UpstreamBinding;
  observed: UpstreamBinding;
  mismatches: string[];
}

/**
 * Compare the observed upstream identity with the expected one.
 *
 * The function REFUSES: it throws when a field does not match, so that no
 * caller can read a fact from a candidate that is not the accepted one.
 */
export function verifyUpstreamBinding(
  observed: Partial<UpstreamBinding> | Record<string, unknown>,
  expected: UpstreamBinding,
): BindingResult {
  const seen: UpstreamBinding = {
    runId: String(observed['runId'] ?? ''),
    payloadHash: String(observed['payloadHash'] ?? ''),
    combinedProtocolHash: String(observed['combinedProtocolHash'] ?? ''),
  };
  const mismatches: string[] = [];
  for (const key of ['runId', 'payloadHash', 'combinedProtocolHash'] as const) {
    if (seen[key] !== expected[key]) mismatches.push(`${key}: the candidate says ${seen[key]}, the checkpoint says ${expected[key]}`);
  }
  if (mismatches.length > 0) {
    throw new UpstreamError('DLV3_RELEASE_UPSTREAM_MISMATCH', `the upstream binding does not match: ${mismatches.join('; ')}`, {
      expected, observed: seen, mismatches,
    });
  }
  return { ok: true, expected, observed: seen, mismatches };
}
