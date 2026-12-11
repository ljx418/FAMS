import assert from 'node:assert/strict'
import {
  assertPortfolioAllocationPlanCas,
  assertPortfolioAllocationPlanApprovalBinding,
  canonicalizePortfolioAllocationPlan,
  nextPortfolioAllocationPlanVersion,
  portfolioAllocationPlanHash,
} from '../src/services/allocation/portfolioAllocationPlanService.js'

const plan = {
  schemaVersion: 'portfolio.current-advice.v3',
  planningModelVersion: 'all_bucket_cashflow.v2',
  generatedAt: '2026-10-24T01:00:00.000Z',
  asOfDate: '2026-10-24',
  targetInstruments: [{ symbol: '002611', targetWeightPercent: 30 }],
  priceAwareExecutionPolicy: {
    schemaVersion: 'portfolio.price-aware-execution.v3',
    scenarioReview: {
      approvalInputHash: 'scenario-input-a',
      blockingCodes: ['price_aware_scenario_promotion_gates_not_passed'],
    },
  },
  tradeAdvice: [{ id: '1.1', symbol: '002611', implementationApprovedAmount: 0 }],
  executionFactReconciliation: {
    status: 'covered_by_latest_exposure_snapshot',
    latestExecutionFactAt: '2026-10-23T00:00:00.000Z',
    sourceHash: 'c'.repeat(64),
  },
}

const canonical = canonicalizePortfolioAllocationPlan(plan)
assert.deepEqual(canonical.targetInstruments, plan.targetInstruments)
assert.deepEqual(canonical.priceAwareExecutionPolicy, plan.priceAwareExecutionPolicy)
assert.deepEqual(canonical.tradeAdvice, plan.tradeAdvice)
assert.deepEqual(canonical.executionFactReconciliation, plan.executionFactReconciliation)

const generatedAtOnly = { ...plan, generatedAt: '2026-10-24T02:00:00.000Z' }
assert.equal(portfolioAllocationPlanHash(generatedAtOnly), portfolioAllocationPlanHash(plan))

const scenarioEvidenceChanged = {
  ...plan,
  priceAwareExecutionPolicy: {
    ...plan.priceAwareExecutionPolicy,
    scenarioReview: {
      ...plan.priceAwareExecutionPolicy.scenarioReview,
      approvalInputHash: 'scenario-input-b',
    },
  },
}
assert.notEqual(portfolioAllocationPlanHash(scenarioEvidenceChanged), portfolioAllocationPlanHash(plan))

const tradeAmountChanged = {
  ...plan,
  tradeAdvice: [{ id: '1.1', symbol: '002611', implementationApprovedAmount: 1_000 }],
}
assert.notEqual(portfolioAllocationPlanHash(tradeAmountChanged), portfolioAllocationPlanHash(plan))

const executionFactChanged = {
  ...plan,
  executionFactReconciliation: { ...plan.executionFactReconciliation, sourceHash: 'd'.repeat(64) },
}
assert.notEqual(portfolioAllocationPlanHash(executionFactChanged), portfolioAllocationPlanHash(plan))

assert.doesNotThrow(() => assertPortfolioAllocationPlanCas('active-a', 'active-a'))
assert.doesNotThrow(() => assertPortfolioAllocationPlanCas(null, null))
assert.throws(
  () => assertPortfolioAllocationPlanCas('active-a', 'active-b'),
  /portfolio_allocation_plan_compare_and_swap_conflict/,
)

const validPlanHash = 'a'.repeat(64)
assert.doesNotThrow(() => assertPortfolioAllocationPlanApprovalBinding({
  requestedPlanHash: validPlanHash,
  activePlanHash: validPlanHash,
  dynamicValidityStatus: 'ready_for_manual_review',
}))
assert.throws(() => assertPortfolioAllocationPlanApprovalBinding({
  requestedPlanHash: validPlanHash,
  activePlanHash: 'b'.repeat(64),
  dynamicValidityStatus: 'ready_for_manual_review',
}), /active_hash_mismatch/)
assert.throws(() => assertPortfolioAllocationPlanApprovalBinding({
  requestedPlanHash: validPlanHash,
  activePlanHash: validPlanHash,
  dynamicValidityStatus: 'invalidated',
}), /approval_invalidated/)

assert.equal(nextPortfolioAllocationPlanVersion(0, 0), 1)
assert.equal(nextPortfolioAllocationPlanVersion(0, 3), 4)
assert.equal(nextPortfolioAllocationPlanVersion(8, 3), 9)
assert.throws(
  () => assertPortfolioAllocationPlanCas(null, 'concurrent-plan'),
  /portfolio_allocation_plan_compare_and_swap_conflict/,
)

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    scenarioEvidencePersistedInCanonicalPlan: true,
    tradeAdvicePersistedInCanonicalPlan: true,
    executionFactsPersistedInCanonicalPlan: true,
    scenarioMutationChangesPlanHash: true,
    tradeAmountMutationChangesPlanHash: true,
    executionFactMutationChangesPlanHash: true,
    generatedTimestampDoesNotCreateDuplicateVersion: true,
    compareAndSwapRejectsConcurrentReplacement: true,
    recoveryFloorPreservesVersionContinuity: true,
    manualApprovalBoundToExactActivePlanHash: true,
    invalidatedPlanCannotBeApproved: true,
  },
}, null, 2))
