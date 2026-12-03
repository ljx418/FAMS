/**
 * Gate 3 protocol identity amendment.
 *
 * v1 and v2 are immutable. v3 composes the accepted v2 hash with one narrow
 * authority-backed identity correction: B1 is H20269 (total return), while
 * H30269 is the price index and is retained as a negative control.
 */

import { canonicalJson, EXPECTED_V2_HASH, sha256OfContent } from './protocol-v2.js';

export const PROTOCOL_V3_SCHEMA = 'dividend_low_vol_stock_v3.protocol_bundle.v3' as const;
export const PROTOCOL_V3_VERSION = 'dividend_low_vol_stock_v3.protocol.v3' as const;
export const PROTOCOL_V3_COMPOSITION_ALGORITHM =
  'sha256(canonicalJson({schemaVersion,protocolVersion,baseProtocolHash,identityAmendmentHash,compositionAlgorithm}))' as const;
/** Filled from the canonical composition and pinned by protocol.v3.bundle.json. */
export const EXPECTED_V3_HASH = '5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd' as const;

export interface FormalBenchmarkIdentity {
  armId: 'B0' | 'B1';
  strategyBenchmarkId: string;
  indexCode: string;
  authoritativeNameCn: string;
  authoritativeNameEn: string;
  requiredSemantics: 'total_return';
  supersedesMistypedIndexCode?: string;
}

export interface ProtocolV3IdentityAmendment {
  schemaVersion: string;
  protocolVersion: string;
  baseProtocol: { canonicalProtocolHash: string };
  formalBenchmarkArms: FormalBenchmarkIdentity[];
  negativeIdentityEvidence: {
    indexCode: string;
    authoritativeNameCn: string;
    authoritativeNameEn: string;
    semantics: string;
    mustNeverSatisfyArm: string;
  };
  invariants: Record<string, boolean>;
}

export interface ProtocolV3Composition {
  schemaVersion: string;
  protocolVersion: string;
  baseProtocolHash: string;
  identityAmendmentHash: string;
  compositionAlgorithm: string;
}

export function composeProtocolV3(
  amendment: ProtocolV3IdentityAmendment,
  compositionAlgorithm: string = PROTOCOL_V3_COMPOSITION_ALGORITHM,
): { composition: ProtocolV3Composition; protocolHash: string; identityAmendmentHash: string } {
  const identityAmendmentHash = sha256OfContent(canonicalJson(amendment));
  const composition: ProtocolV3Composition = {
    schemaVersion: PROTOCOL_V3_SCHEMA,
    protocolVersion: PROTOCOL_V3_VERSION,
    baseProtocolHash: EXPECTED_V2_HASH,
    identityAmendmentHash,
    compositionAlgorithm,
  };
  return {
    composition,
    protocolHash: sha256OfContent(canonicalJson(composition)),
    identityAmendmentHash,
  };
}

export function benchmarkIdentityMap(amendment: ProtocolV3IdentityAmendment): Map<string, FormalBenchmarkIdentity> {
  return new Map(amendment.formalBenchmarkArms.map((arm) => [arm.armId, arm]));
}

export function verifyProtocolV3(input: {
  amendment: ProtocolV3IdentityAmendment;
  bundle: {
    protocolHash: string;
    baseProtocolHash: string;
    identityAmendmentHash: string;
    compositionAlgorithm?: string;
  };
}): { ok: boolean; problems: string[]; protocolHash: string; identityAmendmentHash: string } {
  const problems: string[] = [];
  const { amendment, bundle } = input;
  const composed = composeProtocolV3(amendment, bundle.compositionAlgorithm ?? PROTOCOL_V3_COMPOSITION_ALGORITHM);
  if (bundle.baseProtocolHash !== EXPECTED_V2_HASH || amendment.baseProtocol.canonicalProtocolHash !== EXPECTED_V2_HASH) {
    problems.push('v3 must compose over the accepted v2 protocol hash');
  }
  if (composed.identityAmendmentHash !== bundle.identityAmendmentHash) problems.push('identity amendment hash mismatch');
  if (composed.protocolHash !== bundle.protocolHash) problems.push('composed protocol hash mismatch');
  if (composed.protocolHash !== EXPECTED_V3_HASH) problems.push(`unexpected v3 protocol hash ${composed.protocolHash}`);

  const arms = benchmarkIdentityMap(amendment);
  const b0 = arms.get('B0');
  const b1 = arms.get('B1');
  if (arms.size !== 2 || b0?.indexCode !== 'H00300' || b1?.indexCode !== 'H20269') {
    problems.push('formal benchmark identities must be B0/H00300 and B1/H20269');
  }
  if (amendment.negativeIdentityEvidence.indexCode !== 'H30269'
      || amendment.negativeIdentityEvidence.semantics !== 'price_only') {
    problems.push('H30269 must remain the price-index negative control');
  }
  if (!Object.values(amendment.invariants).every(Boolean)) problems.push('the identity correction changed a frozen invariant');
  return { ok: problems.length === 0, problems, protocolHash: composed.protocolHash, identityAmendmentHash: composed.identityAmendmentHash };
}
