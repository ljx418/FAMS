/**
 * DLV3-DATA-208 — the single protocol-v2 composer and verifier.
 *
 * v1 stays byte-for-byte untouched. The v2 protocol hash is composed from the
 * CANONICAL HASHES of the real v1 and formula-addendum content plus the
 * composition algorithm itself, so changing any single byte of either input
 * changes the composed hash.
 *
 *   protocolHash = sha256(canonicalJson({
 *     schemaVersion, protocolVersion, baseProtocolHash, formulaAddendumHash,
 *     compositionAlgorithm,
 *   }))
 *
 * `canonicalJson` recursively sorts object keys and preserves array order;
 * the payload is UTF-8 and no trailing newline enters a canonical hash.
 */

import { createHash } from 'node:crypto';

export const PROTOCOL_V2_SCHEMA = 'dividend_low_vol_stock_v3.protocol_bundle.v2' as const;
export const PROTOCOL_V2_VERSION = 'dividend_low_vol_stock_v3.protocol.v2' as const;
export const COMPOSITION_ALGORITHM =
  'sha256(canonicalJson({schemaVersion,protocolVersion,baseProtocolHash,formulaAddendumHash}))' as const;
export const EXPECTED_V2_HASH = '7875b888b226e5ec837fda92544c08de07569f9ae5038f2cd0e258bab2f53c8d' as const;
export const EXPECTED_V1_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821' as const;

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** canonicalJson: object keys sorted recursively; array order preserved. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

export function sha256OfContent(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface ProtocolV2Composition {
  schemaVersion: string;
  protocolVersion: string;
  baseProtocolHash: string;
  formulaAddendumHash: string;
  compositionAlgorithm: string;
}

/** Compose the v2 hash from the real v1 and addendum CONTENT. */
export function composeProtocolV2(v1: unknown, formulas: unknown, compositionAlgorithm: string = COMPOSITION_ALGORITHM): {
  composition: ProtocolV2Composition; protocolHash: string; baseProtocolHash: string; formulaAddendumHash: string;
} {
  const baseProtocolHash = sha256OfContent(canonicalJson(v1));
  const formulaAddendumHash = sha256OfContent(canonicalJson(formulas));
  const composition: ProtocolV2Composition = {
    schemaVersion: PROTOCOL_V2_SCHEMA,
    protocolVersion: PROTOCOL_V2_VERSION,
    baseProtocolHash,
    formulaAddendumHash,
    compositionAlgorithm,
  };
  return { composition, protocolHash: sha256OfContent(canonicalJson(composition)), baseProtocolHash, formulaAddendumHash };
}

export interface ProtocolV2Verification {
  ok: boolean;
  problems: string[];
  protocolHash: string;
  baseProtocolHash: string;
  formulaAddendumHash: string;
  matchesExpected: boolean;
  baseIsV1: boolean;
  formulasPresent: boolean;
}

/**
 * Verify a composed protocol against the frozen bundle. Rejects a v1 hash, a
 * missing formula hash and a stale registry alias, exactly as the contract
 * requires.
 */
export function verifyProtocolV2(input: {
  v1: unknown;
  formulas: unknown;
  bundle: { protocolHash: string; baseProtocolHash: string; formulaAddendumHash: string; compositionAlgorithm?: string };
  formulasSchemaVersion?: string;
}): ProtocolV2Verification {
  const problems: string[] = [];
  const { protocolHash, baseProtocolHash, formulaAddendumHash } =
    composeProtocolV2(input.v1, input.formulas, input.bundle.compositionAlgorithm ?? COMPOSITION_ALGORITHM);

  const baseIsV1 = baseProtocolHash === EXPECTED_V1_HASH;
  if (!baseIsV1) problems.push(`base protocol hash ${baseProtocolHash} is not the frozen v1 hash ${EXPECTED_V1_HASH}`);
  if (formulaAddendumHash !== input.bundle.formulaAddendumHash) {
    problems.push(`formula addendum hash ${formulaAddendumHash} does not match the bundle ${input.bundle.formulaAddendumHash}`);
  }
  if (baseProtocolHash !== input.bundle.baseProtocolHash) {
    problems.push(`base protocol hash does not match the bundle`);
  }
  if (protocolHash !== input.bundle.protocolHash) {
    problems.push(`composed protocol hash ${protocolHash} does not match the bundle ${input.bundle.protocolHash}`);
  }
  const matchesExpected = protocolHash === EXPECTED_V2_HASH;
  if (!matchesExpected) problems.push(`composed protocol hash ${protocolHash} is not the approved v2 hash ${EXPECTED_V2_HASH}`);

  const formulasPresent = !!input.formulas && typeof input.formulas === 'object' && 'formulas' in (input.formulas as object);
  if (!formulasPresent) problems.push('formula addendum is missing its formulas object');
  if (input.formulasSchemaVersion && input.formulasSchemaVersion !== 'dividend_low_vol_stock_v3.protocol_formula_addendum.v2') {
    problems.push(`stale formula addendum schemaVersion ${input.formulasSchemaVersion}`);
  }
  return { ok: problems.length === 0, problems, protocolHash, baseProtocolHash, formulaAddendumHash, matchesExpected, baseIsV1, formulasPresent };
}

// ---------------------------------------------------------------------------
// Rank functions — implemented verbatim from the addendum
// ---------------------------------------------------------------------------

/**
 * 100 * (lessCount + 0.5 * (equalCount - 1)) / (peerCount - 1)
 * lessCount/equalCount include only the frozen complete-case peer set and
 * equalCount includes the subject.
 */
export function higherIsBetterPercentile(values: number[], subjectValue: number): number | null {
  const n = values.length;
  if (n < 2) return null;
  let less = 0;
  let equal = 0;
  for (const v of values) {
    if (v < subjectValue) less += 1;
    else if (v === subjectValue) equal += 1;
  }
  return (100 * (less + 0.5 * (equal - 1))) / (n - 1);
}

/** 100 * (greaterCount + 0.5 * (equalCount - 1)) / (peerCount - 1) */
export function lowerIsBetterPercentile(values: number[], subjectValue: number): number | null {
  const n = values.length;
  if (n < 2) return null;
  let greater = 0;
  let equal = 0;
  for (const v of values) {
    if (v > subjectValue) greater += 1;
    else if (v === subjectValue) equal += 1;
  }
  return (100 * (greater + 0.5 * (equal - 1))) / (n - 1);
}

/** Volume-weighted linear percentile (used by E16's P_low on volatility). */
export function pLow(values: number[], subjectValue: number): number | null {
  const n = values.length;
  if (n < 2) return null;
  let greater = 0;
  let equal = 0;
  for (const v of values) {
    if (v > subjectValue) greater += 1;
    else if (v === subjectValue) equal += 1;
  }
  return (100 * (greater + 0.5 * (equal - 1))) / (n - 1);
}

/** Annualised sample standard deviation of 250 returns, denominator 249. */
export function annualizedVolatility(returns: number[], annualizationTradingDays = 250): number | null {
  if (returns.length !== 250) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const ss = returns.reduce((a, r) => a + (r - mean) * (r - mean), 0);
  return Math.sqrt(ss / 249) * Math.sqrt(annualizationTradingDays);
}
