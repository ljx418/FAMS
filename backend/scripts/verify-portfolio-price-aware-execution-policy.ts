import assert from 'node:assert/strict'
import {
  applyPriceAwareAmount,
  assertNoFutureObservations,
  evaluatePortfolioDrawdownGate,
  evaluatePriceGate,
  evaluateStrictUnderweightDrift,
  nextWeeklyReviewCandidate,
  type PricePoint,
} from '../src/services/allocation/portfolioPriceAwareExecutionPolicy.js'
import { evaluateProposedTradeStressGate } from '../src/services/allocation/portfolioDisasterRiskPolicy.js'

const weeklySeries = (returns: number[], start = '2022-01-07'): PricePoint[] => {
  const date = new Date(`${start}T00:00:00Z`)
  let value = 100
  return returns.map((weeklyReturn) => {
    value *= 1 + weeklyReturn
    const point = { date: date.toISOString().slice(0, 10), value }
    date.setUTCDate(date.getUTCDate() + 7)
    return point
  })
}

const stablePoints = weeklySeries(Array.from({ length: 220 }, (_, index) => 0.002 + Math.sin(index) * 0.0005))
const stable = evaluatePriceGate({
  bucket: 'equity',
  asOfDate: stablePoints.at(-1)!.date,
  points: stablePoints,
  mappingQualified: true,
})
assert.equal(stable.inputStatus, 'ready')
assert.equal(stable.state, 'stable')
assert.equal(stable.multiplier, 1)

const fallingPoints = weeklySeries([
  ...Array.from({ length: 194 }, (_, index) => 0.002 + Math.sin(index) * 0.006),
  -0.15,
  ...Array.from({ length: 25 }, () => 0),
])
const falling = evaluatePriceGate({
  bucket: 'gold',
  asOfDate: fallingPoints.at(-1)!.date,
  points: fallingPoints,
  mappingQualified: true,
})
assert.equal(falling.inputStatus, 'ready')
assert.equal(falling.rawState, 'falling')
assert.equal(falling.state, 'falling')
assert.equal(falling.multiplier, 0.25)

const oneRecoveryCheckPoints = fallingPoints.slice(0, 194 + 1 + 16)
const oneRecoveryCheck = evaluatePriceGate({
  bucket: 'gold',
  asOfDate: oneRecoveryCheckPoints.at(-1)!.date,
  points: oneRecoveryCheckPoints,
  mappingQualified: true,
})
assert.equal(oneRecoveryCheck.rawState, 'falling')
assert.equal(oneRecoveryCheck.state, 'blocked', 'one recovery check must not release a prior freeze')
assert.equal(oneRecoveryCheck.multiplier, 0)

const staleAsOf = new Date(`${stablePoints.at(-1)!.date}T00:00:00Z`)
staleAsOf.setUTCDate(staleAsOf.getUTCDate() + 8)
const stale = evaluatePriceGate({
  bucket: 'equity',
  asOfDate: staleAsOf.toISOString().slice(0, 10),
  points: stablePoints,
  mappingQualified: true,
})
assert.equal(stale.state, 'blocked')
assert.equal(stale.multiplier, 0)
assert.ok(stale.blockingCodes.includes('price_series_stale'))

const withFutureObservation = evaluatePriceGate({
  bucket: 'equity',
  asOfDate: stablePoints.at(-2)!.date,
  points: stablePoints,
  mappingQualified: true,
})
assert.equal(withFutureObservation.multiplier, 0)
assert.ok(withFutureObservation.blockingCodes.includes('future_price_observation_detected'))
assert.throws(
  () => assertNoFutureObservations(stablePoints.at(-2)!.date, stablePoints.map((point) => point.date)),
  /portfolio_price_evidence_future_observation_detected/,
)

const portfolioCurve = weeklySeries(Array.from({ length: 80 }, (_, index) => index === 79 ? -0.07 : 0.001))
  .map((point) => ({ date: point.date, portfolioValue: point.value }))
const drawdown = evaluatePortfolioDrawdownGate({
  asOfDate: portfolioCurve.at(-1)!.date,
  curve: portfolioCurve,
})
assert.equal(drawdown.inputStatus, 'ready')
assert.equal(drawdown.rawState, 'caution')
assert.equal(drawdown.state, 'caution')
assert.equal(drawdown.multiplier, 0.5)
assert.equal(drawdown.curveBasis, 'actual_cashflow_adjusted_account_nav')
assert.equal(drawdown.executionQualified, true)

const proxyDrawdown = evaluatePortfolioDrawdownGate({
  asOfDate: portfolioCurve.at(-1)!.date,
  curve: portfolioCurve,
  curveBasis: 'historical_proxy_replay',
})
assert.equal(proxyDrawdown.multiplier, 0.5, 'proxy may inform research throttling')
assert.equal(proxyDrawdown.executionQualified, false, 'proxy cannot qualify a transaction-grade high-watermark')

const missingDrawdown = evaluatePortfolioDrawdownGate({ asOfDate: '2026-10-24', curve: [] })
assert.equal(missingDrawdown.state, 'frozen')
assert.equal(missingDrawdown.multiplier, 0)
assert.ok(missingDrawdown.blockingCodes.includes('portfolio_curve_or_high_watermark_missing'))

const combined = applyPriceAwareAmount({
  baseApprovedAmount: 6_000,
  priceMultiplier: 0.25,
  portfolioDrawdownMultiplier: 0.5,
})
assert.equal(combined.finalApprovedAmount, 750)
assert.equal(combined.withheldAmount, 5_250)
assert.throws(
  () => applyPriceAwareAmount({ baseApprovedAmount: 6_000, priceMultiplier: 1.01, portfolioDrawdownMultiplier: 1 }),
  /price_aware_execution_multiplier_invalid/,
)

assert.equal(evaluateStrictUnderweightDrift({
  currentWeightPercent: 27,
  targetWeightPercent: 30,
  thresholdPercentagePoints: 3,
}).triggered, false, 'exactly three percentage points must remain inside the strict band')
assert.equal(evaluateStrictUnderweightDrift({
  currentWeightPercent: 26.9999,
  targetWeightPercent: 30,
  thresholdPercentagePoints: 3,
}).triggered, true, 'strictly more than three percentage points must trigger')

assert.equal(nextWeeklyReviewCandidate('2026-10-24'), '2026-10-30')

const proposedTradeGate = evaluateProposedTradeStressGate({
  accountTotal: 100_000,
  currentBucketAmounts: { cash: 20_000, gold: 10_000, bond: 40_000, equity: 30_000 },
  targetBucket: 'gold',
  proposedAmount: 15_000,
  stageRiskBudgetWeights: { cash: 10, gold: 20, bond: 40, equity: 30 },
})
assert.equal(proposedTradeGate.status, 'reduced')
assert.ok(proposedTradeGate.approvedAmount >= 9_999 && proposedTradeGate.approvedAmount <= 10_000)
assert.ok(proposedTradeGate.blockingCodes.includes('proposed_trade_stress_budget_exceeded'))
assert.ok(proposedTradeGate.scenarios.every((scenario) => scenario.passed))

const preBreachedTradeGate = evaluateProposedTradeStressGate({
  accountTotal: 100_000,
  currentBucketAmounts: { cash: 0, gold: 30_000, bond: 40_000, equity: 30_000 },
  targetBucket: 'gold',
  proposedAmount: 1_000,
  stageRiskBudgetWeights: { cash: 10, gold: 20, bond: 40, equity: 30 },
})
assert.equal(preBreachedTradeGate.status, 'blocked')
assert.equal(preBreachedTradeGate.approvedAmount, 0)
assert.ok(preBreachedTradeGate.blockingCodes.includes('pre_trade_stage_stress_budget_already_breached'))

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    stableFullAmount: true,
    fallingQuarterAmount: true,
    recoveryRequiresTwoChecks: true,
    staleAndFutureEvidenceFailClosed: true,
    futureEvidenceInvalidatesWholeAdviceRun: true,
    portfolioCautionHalvesRiskBuy: true,
    missingHighWatermarkFailsClosed: true,
    combinedMultipliersCannotEscalateAmount: true,
    nextWeeklyReviewCandidateProduced: true,
    strictPerBucketDriftBoundary: true,
    proxyDrawdownExplicitlyNotTransactionQualified: true,
    proposedTradeStressGateReducesToStageBudget: true,
    preExistingStressBreachBlocksAdditionalRisk: true,
  },
}, null, 2))
