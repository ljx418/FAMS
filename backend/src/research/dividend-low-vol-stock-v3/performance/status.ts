/**
 * DLV3-401 — the state machine and the terminal states (pure functions).
 *
 * The plan's failure branches are DISTINCT terminal states: a blocked or a
 * failed suite is never reported as passed, and a strategy result is never
 * turned into a threshold verdict by the implementation.
 *
 * A REAL profile may only run with an APPROVED policy identity. While
 * `GAP-P4-TAX-001` and `GAP-P4-HOLD-001` are open the registry is empty, so
 * a real profile is ALWAYS `BLOCKED_CONTRACT` and an arbitrary string can
 * never make it runnable.
 */

import {
  APPROVED_POLICY_IDENTITIES, ARM_DEFINITIONS, CANDIDATE_TERMINAL_STATES, OPEN_CONTRACT_GAPS,
  PerformanceContractError, SHARED_ARM_DIMENSIONS,
  type CandidateTerminalState, type ClosedState, type ErrorCode, type StrategyArm,
} from './contracts.js';

export interface TerminalDecisionInput {
  /** the implementation attempt the candidate belongs to */
  attempt: 'C0' | 'R1';
  /** the deterministic checks of the readiness candidate */
  deterministicChecksPassed: boolean;
  /** the unresolved contract gaps */
  unresolvedContractGaps: readonly string[];
  /** the external blockers (a provider, a clock, a missing upstream) */
  externalBlockers: readonly string[];
}

/**
 * The terminal state of a P4-PREP readiness candidate.
 *
 * The precedence is: a failed deterministic check is a FAILED candidate, an
 * external blocker is BLOCKED_EXTERNAL, and a readiness candidate with open
 * contract gaps is still AWAITING_CODEX (the gaps block the real P4-RUN, not
 * the readiness layer).
 */
export function deriveCandidateTerminalState(input: TerminalDecisionInput): CandidateTerminalState {
  if (!input.deterministicChecksPassed) return 'P4_PREP_FAILED';
  if (input.externalBlockers.length > 0) return 'P4_PREP_BLOCKED_EXTERNAL';
  // the open contract gaps do not block the READINESS candidate: they block
  // the real P4-RUN
  return input.attempt === 'C0' ? 'P4_PREP_C0_CANDIDATE_AWAITING_CODEX' : 'P4_PREP_R1_CANDIDATE_AWAITING_CODEX';
}

/**
 * The state of a REAL P4 profile.
 *
 * The policy identities are checked against the CONTRACT REGISTRY, not
 * against the caller's string: an unknown identity is refused.
 */
export function deriveRealProfileState(input: {
  taxPolicyId: string | null;
  holdingLifecyclePolicyId: string | null;
  dataSufficient: boolean;
  externalBlockers: readonly string[];
}): ClosedState {
  if (!input.taxPolicyId) return 'BLOCKED_CONTRACT';
  if (!input.holdingLifecyclePolicyId) return 'BLOCKED_CONTRACT';
  if (!APPROVED_POLICY_IDENTITIES.dividendTaxPolicyId.includes(input.taxPolicyId)) return 'BLOCKED_CONTRACT';
  if (!APPROVED_POLICY_IDENTITIES.holdingLifecyclePolicyId.includes(input.holdingLifecyclePolicyId)) return 'BLOCKED_CONTRACT';
  if (input.externalBlockers.length > 0) return 'BLOCKED_EXTERNAL';
  if (!input.dataSufficient) return 'BLOCKED_DATA';
  return 'P4_RUN';
}

/** The error code of a blocked real profile. */
export function contractGapCode(): ErrorCode {
  return 'CONTRACT_GAP_UNRESOLVED';
}

/**
 * Fail closed when a policy identity is not bound by the contract registry.
 *
 * The registry is injected so that the readiness tests can exercise the
 * ACCEPTED path with a synthetic registry; the production registry is EMPTY
 * while the contract gaps are open.
 */
export function assertPolicyIdentityApproved(
  kind: 'dividendTaxPolicyId' | 'holdingLifecyclePolicyId',
  policyId: string | null,
  registry: readonly string[] = APPROVED_POLICY_IDENTITIES[kind],
): void {
  if (!policyId) {
    throw new PerformanceContractError('CONTRACT_GAP_UNRESOLVED', `the ${kind} is not given: the real profile stays BLOCKED_CONTRACT`, { kind });
  }
  if (!registry.includes(policyId)) {
    throw new PerformanceContractError('POLICY_IDENTITY_UNAPPROVED', `the ${kind} ${policyId} is not bound by the contract registry`, { kind, policyId, registry });
  }
}

/** The contract gaps that are still open. */
export function openContractGaps(): readonly string[] {
  return OPEN_CONTRACT_GAPS;
}

/**
 * Fail closed when a blocked or a failed state is reported as a pass.
 */
export function assertNotReportedAsPassed(state: string, claimed: boolean): void {
  const blocked = new Set<string>(['BLOCKED_CONTRACT', 'BLOCKED_EXTERNAL', 'BLOCKED_DATA', 'FAILED_CORRECTNESS', 'REJECTED', 'P4_PREP_BLOCKED_CONTRACT', 'P4_PREP_BLOCKED_EXTERNAL', 'P4_PREP_FAILED']);
  if (blocked.has(state) && claimed) {
    throw new PerformanceContractError('STATUS_MISMATCH', `the state ${state} may never be reported as passed`, { state, claimed });
  }
}

/** The arm configurations of the frozen contract, checked for consistency. */
export function assertArmConfigurationsConsistent(arms: readonly StrategyArm[]): void {
  for (const arm of arms) {
    const definition = ARM_DEFINITIONS[arm];
    if (!definition) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} is not one of ${Object.keys(ARM_DEFINITIONS).join(', ')}`, { arm });
    }
    if (definition.satelliteEnabled && (definition.coreWeightOfCompletedTarget === null || definition.satelliteWeightOfCompletedTarget === null)) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} enables the satellite without its weights`, { arm });
    }
    const sum = (definition.coreWeightOfCompletedTarget ?? 0) + (definition.satelliteWeightOfCompletedTarget ?? 0);
    if (definition.satelliteEnabled && Math.abs(sum - 1) > 1e-9) {
      throw new PerformanceContractError('ARM_CONFIGURATION_MISMATCH', `the arm ${arm} splits ${sum} instead of 1`, { arm, sum });
    }
  }
}

/** The shared dimensions the arms must agree on. */
export function sharedDimensions(): readonly string[] {
  return SHARED_ARM_DIMENSIONS;
}

/** The candidate terminal states, closed. */
export function candidateTerminalStates(): readonly CandidateTerminalState[] {
  return CANDIDATE_TERMINAL_STATES;
}
