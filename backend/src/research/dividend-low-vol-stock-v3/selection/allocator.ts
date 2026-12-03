/**
 * DLV3-204 — the deterministic target-weight allocator.
 *
 * The frozen rules (selection contract clarification §5):
 *
 *   1. scan the eligible names in the frozen ranking;
 *   2. every accepted name gets a target weight of exactly 0.05;
 *   3. if adding it would push its historical level-1 industry ABOVE 0.25 the
 *      name is `eligible_not_selected_industry_cap` and the scan CONTINUES;
 *   4. once twenty names are accepted the rest are `eligible_not_selected_capacity`;
 *   5. with fewer than twenty eligible names no weight is uplifted and no
 *      ineligible name is used to fill: the residual is CASH;
 *   6. a name whose industry cannot be verified never reaches the allocator —
 *      it failed closed at E08 and cannot bypass the industry cap;
 *   7. the weights are TARGET weights. Gate 4 has no capital, no lot size, no
 *      fill price and no costs, so no actual weight is produced.
 */

import { ALLOCATION, type AllocationRow, type TerminalState } from './contracts.js';

export interface AllocationPolicy {
  maxSelectedCount: number;
  perNameTargetWeight: number;
  maxIndustryTargetWeight: number;
  cashWeightTolerence: number;
}

function assertAllocationPolicy(policy: AllocationPolicy): void {
  if (!Number.isInteger(policy.maxSelectedCount) || policy.maxSelectedCount < 1 || policy.maxSelectedCount > 100) {
    throw new Error(`ALLOCATOR_POLICY_INVALID: maxSelectedCount=${policy.maxSelectedCount}`);
  }
  if (!Number.isFinite(policy.perNameTargetWeight) || policy.perNameTargetWeight <= 0 || policy.perNameTargetWeight > 1) {
    throw new Error(`ALLOCATOR_POLICY_INVALID: perNameTargetWeight=${policy.perNameTargetWeight}`);
  }
  if (!Number.isFinite(policy.maxIndustryTargetWeight) || policy.maxIndustryTargetWeight < policy.perNameTargetWeight || policy.maxIndustryTargetWeight > 1) {
    throw new Error(`ALLOCATOR_POLICY_INVALID: maxIndustryTargetWeight=${policy.maxIndustryTargetWeight}`);
  }
  if (policy.maxSelectedCount * policy.perNameTargetWeight > 1 + policy.cashWeightTolerence) {
    throw new Error('ALLOCATOR_POLICY_INVALID: the maximum selected weight exceeds one');
  }
}

export interface AllocatableCandidate {
  symbol: string;
  rank: number;
  score: number;
  industryCode: string | null;
  industry: string | null;
}

export interface AllocationResult {
  rows: AllocationRow[];
  selectedCount: number;
  selectedTargetWeightSum: number;
  cashWeight: number;
  industryWeights: Record<string, number>;
}

/**
 * Allocate the target weights.
 *
 * The industry cap is checked on the weight AFTER the addition, so an industry
 * that reaches exactly 0.25 is allowed and the next name in it is capped.
 */
export function allocate(
  candidates: readonly AllocatableCandidate[],
  policy: Readonly<AllocationPolicy> = ALLOCATION,
): AllocationResult {
  assertAllocationPolicy(policy);
  const rows: AllocationRow[] = [];
  const industryWeights: Record<string, number> = {};
  let selected = 0;
  let weightSum = 0;

  for (const c of candidates) {
    if (selected >= policy.maxSelectedCount) {
      rows.push({
        decisionAt: '', symbol: c.symbol, rank: c.rank, targetWeight: 0,
        industryCode: c.industryCode, industryTargetWeightAfter: industryWeights[c.industryCode ?? ''] ?? 0,
        selected: false, terminalState: 'eligible_not_selected_capacity', selectionReason: 'ALLOCATED_CAPACITY_LIMIT',
      });
      continue;
    }
    if (c.industryCode === null || c.industryCode === '') {
      // Fail closed: a name without a verified historical industry may not be
      // allocated, and it may not be counted as if it had its own bucket.
      throw new Error(`ALLOCATOR_UNVERIFIED_INDUSTRY: ${c.symbol} has no verified historical industry and cannot be allocated`);
    }
    const current = industryWeights[c.industryCode] ?? 0;
    const after = current + policy.perNameTargetWeight;
    if (after > policy.maxIndustryTargetWeight + policy.cashWeightTolerence) {
      industryWeights[c.industryCode] = current;
      rows.push({
        decisionAt: '', symbol: c.symbol, rank: c.rank, targetWeight: 0,
        industryCode: c.industryCode, industryTargetWeightAfter: current,
        selected: false, terminalState: 'eligible_not_selected_industry_cap', selectionReason: 'ALLOCATED_INDUSTRY_CAP',
      });
      continue;
    }
    industryWeights[c.industryCode] = after;
    weightSum += policy.perNameTargetWeight;
    selected += 1;
    rows.push({
      decisionAt: '', symbol: c.symbol, rank: c.rank, targetWeight: policy.perNameTargetWeight,
      industryCode: c.industryCode, industryTargetWeightAfter: after,
      selected: true, terminalState: 'eligible_selected', selectionReason: 'ALLOCATED_SELECTED',
    });
  }

  const cashWeight = 1 - weightSum;
  if (Math.abs(cashWeight) > policy.cashWeightTolerence && cashWeight < 0) {
    throw new Error(`ALLOCATOR_NEGATIVE_CASH: ${cashWeight}`);
  }
  return { rows, selectedCount: selected, selectedTargetWeightSum: weightSum, cashWeight, industryWeights };
}

/** The terminal state of a row, for the snapshot's classification counts. */
export function rowTerminalState(row: AllocationRow): TerminalState {
  return row.terminalState;
}
