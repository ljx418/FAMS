import assert from 'node:assert/strict'
import {
  normalizePortfolioExecutionObservability,
  normalizeRiskLeg,
  type PortfolioAdviceObservabilitySource,
} from '../src/utils/portfolioExecutionObservability.js'

const readyAdvice: PortfolioAdviceObservabilitySource = {
  currentWeights: { cash: 8, gold: 15, bond: 50, equity: 27 },
  targetWeights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 },
  terminalTargetWeights: { cash: 10, gold: 30, bond: 30, equity: 30 },
  implementationTarget: { stageId: 'S1', stageName: '保守迁移', weights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 } },
  priceAwareExecutionPolicy: {
    schemaVersion: 'portfolio.price-aware-execution.v3',
    evaluatedAsOf: '2026-10-24',
    nextReviewDate: '2026-10-30',
    portfolioDrawdownGate: {
      state: 'caution', inputStatus: 'ready', drawdownPercent: -7.2, multiplier: 0.5,
      curveBasis: 'historical_proxy_replay', executionQualified: false,
    },
    priceGates: {
      gold: { inputStatus: 'ready', state: 'falling', multiplier: 0.25, evidenceLastDate: '2026-10-23' },
      equity: { inputStatus: 'ready', state: 'mixed', multiplier: 0.5, evidenceLastDate: '2026-10-23' },
    },
    scenarioReview: {
      status: 'candidate_not_approved',
      approvalInputHash: 'example-hash',
      blockingCodes: ['price_aware_scenario_promotion_gates_not_passed'],
      promotionAssessment: { status: 'CANDIDATE_NOT_APPROVED', automaticTradingAllowed: false, gates: [] },
    },
    proposedTradeStressReview: {
      status: 'complete_manual_review_only', buyLegCount: 1, reviewedLegCount: 1,
      reducedLegCount: 1, blockedLegCount: 0, approvalInputHash: 'leg-review-hash', automaticTradingAllowed: false,
    },
  },
  transactionReadiness: { isTransactionGrade: false, blockingGates: ['order_creation_gate_locked'] },
  tradeAdvice: [{
    id: 'risk-1', action: 'buy', symbol: '002611', name: '黄金ETF联接',
    implementationApprovedAmount: 750,
    proposedTradeStressGate: {
      status: 'reduced', requestedAmount: 800, approvedAmount: 750, withheldAmount: 50,
      bindingScenarioId: 'synchronized_disaster', blockingCodes: ['proposed_trade_stress_budget_exceeded'],
      approvalInputHash: 'risk-1-stress-hash',
    },
    priceAwareExecution: {
      appliesToRiskBuy: true,
      inputStatus: 'ready',
      priceState: 'falling',
      rawApprovedAmountBeforeTacticalOverlay: 6_000,
      priceMultiplier: 0.25,
      portfolioDrawdownMultiplier: 0.5,
      finalApprovedAmount: 750,
      evaluatedAsOf: '2026-10-24',
      nextReviewDate: '2026-10-30',
    },
  }],
}

const ready = normalizePortfolioExecutionObservability(readyAdvice)
assert.equal(ready.policyReady, true)
assert.equal(ready.transactionPolicyReady, false)
assert.equal(ready.failClosed, true)
assert.equal(ready.currentWeights.bond, 50)
assert.equal(ready.stageWeights.gold, 20)
assert.equal(ready.terminalWeights.gold, 30)
assert.equal(ready.riskLegs[0]?.rawApprovedAmount, 6_000)
assert.equal(ready.riskLegs[0]?.priceMultiplier, 0.25)
assert.equal(ready.riskLegs[0]?.drawdownMultiplier, 0.5)
assert.equal(ready.riskLegs[0]?.finalApprovedAmount, 750)
assert.equal(ready.riskLegs[0]?.displayFinalApprovedAmount, 750)
assert.equal(ready.riskLegs[0]?.stressGateStatus, 'reduced')
assert.equal(ready.riskLegs[0]?.stressWithheldAmount, 50)
assert.equal(ready.riskLegs[0]?.stressApprovalInputHash, 'risk-1-stress-hash')
assert.equal(ready.policy?.portfolioDrawdownGate?.executionQualified, false)
assert.equal(ready.policy?.scenarioReview?.promotionAssessment?.automaticTradingAllowed, false)
assert.equal(ready.policy?.proposedTradeStressReview?.automaticTradingAllowed, false)

const missingOverlay = normalizePortfolioExecutionObservability({
  ...readyAdvice,
  priceAwareExecutionPolicy: null,
  tradeAdvice: [{ id: 'legacy-risk', action: 'buy', symbol: '002611', name: '旧黄金建议', riskApprovedAmount: 6_000 }],
})
assert.equal(missingOverlay.policyReady, false)
assert.equal(missingOverlay.transactionPolicyReady, false)
assert.equal(missingOverlay.failClosed, true)
assert.equal(missingOverlay.riskLegs[0]?.displayFinalApprovedAmount, 0)
assert.equal(missingOverlay.riskLegs[0]?.frozenBySafetyFallback, true)
assert.match(missingOverlay.riskLegs[0]?.reasons.join('；') || '', /研究数据不足\/暂停风险买入/)

const futurePending = normalizeRiskLeg({
  id: 'future-risk', action: 'buy', symbol: '022430', name: 'A500',
  priceAwareExecution: {
    appliesToRiskBuy: true,
    inputStatus: 'future_pending',
    priceState: 'blocked',
    rawApprovedAmountBeforeTacticalOverlay: 6_000,
    priceMultiplier: 0,
    portfolioDrawdownMultiplier: 0,
    finalApprovedAmount: 0,
  },
}, readyAdvice.priceAwareExecutionPolicy)
assert.equal(futurePending.displayFinalApprovedAmount, 0)
assert.equal(futurePending.frozenBySafetyFallback, true)
assert.match(futurePending.reasons.join('；'), /计划日尚未到达/)

const invalidMultiplier = normalizeRiskLeg({
  id: 'invalid-risk', action: 'buy', symbol: '002611', name: '异常乘数',
  priceAwareExecution: {
    appliesToRiskBuy: true,
    inputStatus: 'ready',
    priceState: 'stable',
    rawApprovedAmountBeforeTacticalOverlay: 6_000,
    priceMultiplier: 1.25,
    portfolioDrawdownMultiplier: 1,
    finalApprovedAmount: 7_500,
    evaluatedAsOf: '2026-10-24',
    nextReviewDate: '2026-10-30',
  },
}, readyAdvice.priceAwareExecutionPolicy)
assert.equal(invalidMultiplier.frozenBySafetyFallback, true)
assert.equal(invalidMultiplier.displayFinalApprovedAmount, 0)

const transactionGradeWithFailedScenario = normalizePortfolioExecutionObservability({
  ...readyAdvice,
  transactionReadiness: { isTransactionGrade: true, blockingGates: [] },
  priceAwareExecutionPolicy: {
    ...readyAdvice.priceAwareExecutionPolicy,
    portfolioDrawdownGate: {
      ...readyAdvice.priceAwareExecutionPolicy!.portfolioDrawdownGate,
      executionQualified: true,
    },
  },
})
assert.equal(transactionGradeWithFailedScenario.scenarioReviewReady, false)
assert.equal(transactionGradeWithFailedScenario.transactionPolicyReady, false)

const missingPerLegHash = normalizeRiskLeg({
  ...readyAdvice.tradeAdvice![0],
  proposedTradeStressGate: {
    ...readyAdvice.tradeAdvice![0].proposedTradeStressGate,
    approvalInputHash: null,
  },
}, readyAdvice.priceAwareExecutionPolicy)
assert.equal(missingPerLegHash.frozenBySafetyFallback, true)
assert.equal(missingPerLegHash.displayFinalApprovedAmount, 0)

const eligiblePolicy = {
  ...readyAdvice.priceAwareExecutionPolicy!,
  portfolioDrawdownGate: {
    ...readyAdvice.priceAwareExecutionPolicy!.portfolioDrawdownGate,
    executionQualified: true,
  },
  scenarioReview: {
    status: 'eligible_for_manual_review',
    approvalInputHash: 'eligible-scenario-hash',
    blockingCodes: [],
    promotionAssessment: {
      status: 'ELIGIBLE_FOR_MANUAL_REVIEW',
      automaticTradingAllowed: false,
      gates: [],
    },
  },
  proposedTradeStressReview: {
    status: 'complete_manual_review_only',
    buyLegCount: 2,
    reviewedLegCount: 2,
    reducedLegCount: 1,
    blockedLegCount: 0,
    approvalInputHash: 'two-leg-review-hash',
    automaticTradingAllowed: false,
  },
}
const bondLegWithoutHash = {
  id: 'bond-1', action: 'buy', symbol: '021634', name: '中短债',
  implementationApprovedAmount: 1_000,
  allocationControls: { targetBucket: 'bond' as const },
  proposedTradeStressGate: {
    status: 'passed', requestedAmount: 1_000, approvedAmount: 1_000, withheldAmount: 0,
    bindingScenarioId: null, blockingCodes: [], approvalInputHash: null,
  },
  priceAwareExecution: {
    appliesToRiskBuy: false,
    inputStatus: 'ready',
    priceState: 'not_applicable',
    rawApprovedAmountBeforeTacticalOverlay: 1_000,
    priceMultiplier: 1,
    portfolioDrawdownMultiplier: 1,
    finalApprovedAmount: 1_000,
    evaluatedAsOf: '2026-10-24',
    nextReviewDate: '2026-10-30',
  },
}
const allBuyLegEvidenceMustBePresent = normalizePortfolioExecutionObservability({
  ...readyAdvice,
  transactionReadiness: { isTransactionGrade: true, blockingGates: [] },
  priceAwareExecutionPolicy: eligiblePolicy,
  tradeAdvice: [readyAdvice.tradeAdvice![0], bondLegWithoutHash],
})
assert.equal(allBuyLegEvidenceMustBePresent.scenarioReviewReady, true)
assert.equal(allBuyLegEvidenceMustBePresent.proposedTradeStressReady, false)
assert.equal(allBuyLegEvidenceMustBePresent.transactionPolicyReady, false)
assert.equal(allBuyLegEvidenceMustBePresent.failClosed, true)

const inconsistentScenarioStatus = normalizePortfolioExecutionObservability({
  ...readyAdvice,
  transactionReadiness: { isTransactionGrade: true, blockingGates: [] },
  priceAwareExecutionPolicy: {
    ...eligiblePolicy,
    scenarioReview: {
      ...eligiblePolicy.scenarioReview,
      promotionAssessment: {
        ...eligiblePolicy.scenarioReview.promotionAssessment,
        status: 'CANDIDATE_NOT_APPROVED',
      },
    },
  },
})
assert.equal(inconsistentScenarioStatus.scenarioReviewReady, false)
assert.equal(inconsistentScenarioStatus.transactionPolicyReady, false)

console.log('price-aware portfolio observability verification passed')

