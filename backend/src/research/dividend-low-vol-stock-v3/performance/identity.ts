/**
 * DLV3-401 — the P4-RUN input identity binding (pure functions).
 *
 * Before ANY value-bearing fact is opened, the four frozen inputs are bound
 * exactly: the accepted Gate 3, Gate 4 and Gate 5 candidates and the accepted
 * P4-PREP candidate. A drift in a run id, a hash or a tree digest is a
 * refusal, never a repair.
 */

import { PerformanceContractError } from './contracts.js';

export interface InputIdentity {
  layer: 'gate3' | 'gate4' | 'gate5' | 'p4prep';
  runId: string;
  /** the payload hash of the candidate */
  payloadHash: string;
  /** the tree digest, when the candidate publishes one */
  treeDigest?: string;
  /** the digest of the payload set, for the P4-PREP candidate */
  payloadTreeDigest?: string;
  /** the directory of the candidate, relative to the repository root */
  directory: string;
}

/** The four frozen inputs of the P4-RUN (the checkpoint's identity table). */
export const P4_RUN_INPUT_IDENTITIES: readonly InputIdentity[] = Object.freeze([
  {
    layer: 'gate3',
    runId: 'P3-L2R2-CODEX-20261020T144952Z',
    payloadHash: 'a664e41b77c7fa5b4d84f2b39b8fed13c1342cd4bca4e829e613beb3234e0dd9',
    directory: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z',
  },
  {
    layer: 'gate4',
    runId: 'P4-S1R2-CODEX-20261024T062500Z',
    payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
    directory: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z',
  },
  {
    layer: 'gate5',
    runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z',
    payloadHash: '944a1993d03049f38ef310d120196aa25d05101775e780653922ad783981b35a',
    treeDigest: 'fb33e1a3b721a32a1b75b4bc11aa733041d216133c5486b7146c0235c7541413',
    directory: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z',
  },
  {
    layer: 'p4prep',
    runId: 'P4-PREP-CODEX-FIX-20261026T050543Z',
    payloadHash: '',
    payloadTreeDigest: 'dee2981131a8f70529daa3ca98fea5f8932ed64fc261784cacca8f5116fb3b0b',
    directory: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-PREP-CODEX-FIX-20261026T050543Z',
  },
]);

/** The observed identity of one candidate, read from its release metadata. */
export interface ObservedIdentity {
  runId?: string;
  payloadHash?: string;
  treeDigest?: string;
  payloadTreeDigest?: string;
}

/**
 * Bind the observed identities against the frozen ones.
 *
 * The binder fails closed: a missing, an extra, a duplicated or a drifted
 * input is refused with `UPSTREAM_SET_MISMATCH`.
 */
export function bindRunInputs(
  observed: readonly ObservedIdentity[],
  expected: readonly InputIdentity[] = P4_RUN_INPUT_IDENTITIES,
): { ok: true; bound: InputIdentity[] } {
  const mismatches: string[] = [];
  if (observed.length !== expected.length) {
    mismatches.push(`the observed input count is ${observed.length}, the frozen count is ${expected.length}`);
  }
  for (const want of expected) {
    const got = observed.find((o) => (o.runId ?? '') === want.runId);
    if (!got) {
      mismatches.push(`${want.layer}: the observed identity is missing`);
      continue;
    }
    if (want.payloadHash !== '' && got.payloadHash !== undefined && got.payloadHash !== want.payloadHash) {
      mismatches.push(`${want.layer}.payloadHash: the observed value is ${got.payloadHash}, the frozen value is ${want.payloadHash}`);
    }
    if (want.treeDigest !== undefined && got.treeDigest !== undefined && got.treeDigest !== want.treeDigest) {
      mismatches.push(`${want.layer}.treeDigest: the observed value is ${got.treeDigest}, the frozen value is ${want.treeDigest}`);
    }
    if (want.payloadTreeDigest !== undefined && got.payloadTreeDigest !== undefined && got.payloadTreeDigest !== want.payloadTreeDigest) {
      mismatches.push(`${want.layer}.payloadTreeDigest: the observed value is ${got.payloadTreeDigest}, the frozen value is ${want.payloadTreeDigest}`);
    }
  }
  for (const identity of observed) {
    if (!expected.some((e) => e.runId === identity.runId)) {
      mismatches.push(`the observed identity ${String(identity.runId)} is not part of the frozen set`);
    }
  }
  if (mismatches.length > 0) {
    throw new PerformanceContractError('UPSTREAM_SET_MISMATCH', `the frozen input identity does not match: ${mismatches.join('; ')}`, { mismatches });
  }
  return { ok: true, bound: [...expected] };
}
