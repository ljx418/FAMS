/**
 * DLV3-401 — the P4-RUN policy registry (pure functions).
 *
 * The READINESS layer (the accepted P4-PREP candidate) keeps an EMPTY policy
 * registry: while `GAP-P4-TAX-001` and `GAP-P4-HOLD-001` were open, an
 * arbitrary policy string could never make a real profile runnable. That
 * registry is part of the accepted candidate's bytes and is NOT changed here.
 *
 * The ADDENDUM `dlv3.p4-run-policy-addendum.v1` closes those two gaps (and
 * the newly identified `GAP-P4-STAMP-001`) with the identities the user
 * authorised on 2026-10-26. The P4-RUN therefore binds its OWN registry, and
 * that registry is bound by the addendum's hash: the policy identity, the
 * addendum and the closed gaps travel together, and an identity that is not
 * bound here is refused.
 */

import { PerformanceContractError, type ClosedState } from './contracts.js';
import {
  DIVIDEND_TAX_POLICY_ID, HOLDING_LIFECYCLE_POLICY_ID, STAMP_DUTY_POLICY_ID,
} from './policy.js';
import { assertPolicyIdentityApproved } from './status.js';

/** The version of the addendum that freezes the P4-RUN economics. */
export const P4_RUN_ADDENDUM_ID = 'dlv3.p4-run-policy-addendum.v1';
/** The sha256 of the addendum, as the checkpoint binds it. */
export const P4_RUN_ADDENDUM_SHA256 = '6d9bc8798607715e7dae6ebecdf3a0666d08c5aea4b17d6e15acb5d15ec2e7c0';
/** The contract gaps the addendum closes. */
export const P4_RUN_CLOSED_CONTRACT_GAPS = Object.freeze([
  'GAP-P4-TAX-001',
  'GAP-P4-HOLD-001',
  'GAP-P4-STAMP-001',
]);

/**
 * The policy identities the P4-RUN may use.
 *
 * The stamp duty is not part of the accepted readiness registry at all: the
 * historical schedule is a P4-RUN policy, and it is bound here.
 */
export const P4_RUN_POLICY_IDENTITIES: Readonly<Record<'dividendTaxPolicyId' | 'holdingLifecyclePolicyId' | 'stampDutyPolicyId', readonly string[]>> = Object.freeze({
  dividendTaxPolicyId: Object.freeze([DIVIDEND_TAX_POLICY_ID]),
  holdingLifecyclePolicyId: Object.freeze([HOLDING_LIFECYCLE_POLICY_ID]),
  stampDutyPolicyId: Object.freeze([STAMP_DUTY_POLICY_ID]),
});

/** The lineage of the policies: the identity, its source and its hash. */
export interface PolicyLineage {
  policyId: string;
  kind: 'dividendTaxPolicyId' | 'holdingLifecyclePolicyId' | 'stampDutyPolicyId';
  addendumId: string;
  addendumSha256: string;
  closedGaps: readonly string[];
}

export const P4_RUN_POLICY_LINEAGE: readonly PolicyLineage[] = Object.freeze([
  {
    policyId: DIVIDEND_TAX_POLICY_ID,
    kind: 'dividendTaxPolicyId',
    addendumId: P4_RUN_ADDENDUM_ID,
    addendumSha256: P4_RUN_ADDENDUM_SHA256,
    closedGaps: P4_RUN_CLOSED_CONTRACT_GAPS,
  },
  {
    policyId: HOLDING_LIFECYCLE_POLICY_ID,
    kind: 'holdingLifecyclePolicyId',
    addendumId: P4_RUN_ADDENDUM_ID,
    addendumSha256: P4_RUN_ADDENDUM_SHA256,
    closedGaps: P4_RUN_CLOSED_CONTRACT_GAPS,
  },
  {
    policyId: STAMP_DUTY_POLICY_ID,
    kind: 'stampDutyPolicyId',
    addendumId: P4_RUN_ADDENDUM_ID,
    addendumSha256: P4_RUN_ADDENDUM_SHA256,
    closedGaps: P4_RUN_CLOSED_CONTRACT_GAPS,
  },
]);

/**
 * Bind the three policy identities of a run.
 *
 * An identity that is not bound by the addendum is refused with
 * `POLICY_IDENTITY_UNAPPROVED`; the stamp duty uses the same rule through its
 * own registry entry.
 */
export function assertP4PolicyIdentitiesBound(input: {
  dividendTaxPolicyId: string | null;
  holdingLifecyclePolicyId: string | null;
  stampDutyPolicyId: string | null;
}): void {
  assertPolicyIdentityApproved('dividendTaxPolicyId', input.dividendTaxPolicyId, P4_RUN_POLICY_IDENTITIES.dividendTaxPolicyId);
  assertPolicyIdentityApproved('holdingLifecyclePolicyId', input.holdingLifecyclePolicyId, P4_RUN_POLICY_IDENTITIES.holdingLifecyclePolicyId);
  if (!input.stampDutyPolicyId) {
    throw new PerformanceContractError('POLICY_IDENTITY_UNAPPROVED', 'the stamp duty policy is not given: the real profile stays BLOCKED_CONTRACT', { kind: 'stampDutyPolicyId' });
  }
  if (!P4_RUN_POLICY_IDENTITIES.stampDutyPolicyId.includes(input.stampDutyPolicyId)) {
    throw new PerformanceContractError('POLICY_IDENTITY_UNAPPROVED', `the stamp duty policy ${input.stampDutyPolicyId} is not bound by the addendum`, {
      kind: 'stampDutyPolicyId', policyId: input.stampDutyPolicyId, registry: P4_RUN_POLICY_IDENTITIES.stampDutyPolicyId,
    });
  }
}

/**
 * The state of the P4-RUN.
 *
 * A missing or an unbound policy identity is `BLOCKED_CONTRACT`, an external
 * blocker is `BLOCKED_EXTERNAL`, insufficient data is `BLOCKED_DATA` and a
 * complete profile is `P4_RUN`.
 */
export function deriveP4RunState(input: {
  dividendTaxPolicyId: string | null;
  holdingLifecyclePolicyId: string | null;
  stampDutyPolicyId: string | null;
  dataSufficient: boolean;
  externalBlockers: readonly string[];
}): ClosedState {
  try {
    assertP4PolicyIdentitiesBound(input);
  } catch {
    return 'BLOCKED_CONTRACT';
  }
  if (input.externalBlockers.length > 0) return 'BLOCKED_EXTERNAL';
  if (!input.dataSufficient) return 'BLOCKED_DATA';
  return 'P4_RUN';
}
