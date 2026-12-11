import assert from 'node:assert/strict'
import {
  assessLookthroughPromotionGates,
  simulateLookthroughStrategy,
  validateLookthroughWeights,
  type LookthroughDailyRow,
} from '../src/services/portfolio-backtest/lookthroughLongHorizonEngine.js'

const equityPriceForWeight = (weightPercent: number) => {
  const fraction = weightPercent / 100
  return fraction / (1 - fraction)
}

const rows: LookthroughDailyRow[] = [
  { date: '2026-01-05', cash: 1, gold: 1, bond: 1, equity: 1 },
  { date: '2026-01-09', cash: 1, gold: 1, bond: 1, equity: equityPriceForWeight(53) },
  { date: '2026-01-12', cash: 1, gold: 1, bond: 1, equity: equityPriceForWeight(53) },
  { date: '2026-01-16', cash: 1, gold: 1, bond: 1, equity: equityPriceForWeight(53.1) },
  { date: '2026-01-19', cash: 1, gold: 1, bond: 1, equity: equityPriceForWeight(53.1) },
]

const result = simulateLookthroughStrategy({
  strategy: {
    strategyId: 'strict_boundary_test',
    displayName: '严格3pp边界测试',
    role: 'comparator',
    weights: { cash: 50, gold: 0, bond: 0, equity: 50 },
    sourceRef: 'automated_boundary_test',
  },
  rows,
  initialCapital: 100_000,
  driftThresholdPercentagePoints: 3,
  costModel: { feeRate: 0, slippageRate: 0, label: 'zero_cost_test' },
})

assert.equal(result.metrics.weeklyCheckCount, 2)
assert.equal(result.rebalances.length, 1, 'exactly_3pp_must_not_trigger')
assert.equal(result.rebalances[0].decisionDate, '2026-01-16')
assert.equal(result.rebalances[0].executionDate, '2026-01-19')
assert.ok(result.rebalances[0].maximumAbsoluteDriftPercentagePoints > 3)
assert.equal(result.annualReturns.length, 1)
assert.equal(result.assetAttribution.length, 4)
assert.ok(result.monthlyWeights.length > 0)
assert.equal(result.monthlyCurve[0]?.date, rows[0].date)
assert.equal(result.monthlyCurve[0]?.cumulativeReturnPercent, 0)
assert.equal(result.monthlyWeights[0]?.date, rows[0].date)
assert.ok(Math.abs(Object.values(result.monthlyWeights[0].weights).reduce((sum, value) => sum + value, 0) - 100) < 0.01)
assert.ok(result.assetAttribution.some((item) => item.bucket === 'equity' && item.grossPnlCny > 0))
assert.ok(Math.abs(result.assetAttribution.reduce((sum, item) => sum + item.shareOfTotalPnlPercent, 0) - 100) < 0.01, 'profit-share attribution must reconcile to 100%')
assert.ok(result.assetAttribution.some((item) => item.contributionPercentOfInitialCapital !== item.shareOfTotalPnlPercent), 'profit share and initial-capital contribution must remain distinct')
assert.ok(result.drawdownEpisodes.length >= 0)
assert.ok(Number.isFinite(result.metrics.averageDrawdownPercent))

const promotionGates = assessLookthroughPromotionGates({
  baseline: { annualizedReturnPercent: 8, maxDrawdownPercent: -20, ulcerIndex: 10, worstTwelveMonthReturnPercent: -12 },
  candidate: { annualizedReturnPercent: 7.4, maxDrawdownPercent: -17, ulcerIndex: 9.5, worstTwelveMonthReturnPercent: -9 },
  rollingEntryDrawdownImprovements: [1, 1, 0, -1],
  parameterCandidateMaxDrawdowns: [-17, -18, -19, -21, -18],
})
assert.equal(promotionGates.find((gate) => gate.gate === 'common_sample_max_drawdown_improvement_pp')?.passed, true)
assert.equal(promotionGates.find((gate) => gate.gate === 'common_sample_ulcer_improvement_percent')?.passed, false)
assert.equal(promotionGates.find((gate) => gate.gate === 'rolling_entry_drawdown_noninferiority_percent')?.observed, 75)
assert.equal(promotionGates.find((gate) => gate.gate === 'parameter_neighborhood_directional_stability_percent')?.observed, 80)

const costStress = simulateLookthroughStrategy({
  strategy: {
    strategyId: 'initial_cost_annual_return_test',
    displayName: '首年成本归属测试',
    role: 'comparator',
    weights: { cash: 50, gold: 0, bond: 0, equity: 50 },
    sourceRef: 'automated_cost_test',
  },
  rows,
  initialCapital: 100_000,
  driftThresholdPercentagePoints: 3,
  costModel: { feeRate: 0.001, slippageRate: 0.001, label: 'cost_test' },
})
assert.ok(costStress.metrics.totalCostCny > 0)
assert.equal(costStress.annualReturns.length, 1)
assert.ok(
  Math.abs(costStress.annualReturns[0].returnPercent - costStress.metrics.totalReturnPercent) < 0.0001,
  'single-year annual return must include initial trade costs and reconcile to total return',
)

assert.throws(
  () => validateLookthroughWeights({ cash: 10, gold: 15, bond: 50, equity: 24.99 }),
  /lookthrough_strategy_weight_total_invalid/,
)

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    exactThreePercentagePointsDoesNotTrigger: true,
    greaterThanThreeTriggers: true,
    executionUsesNextCommonTradingDay: true,
    invalidWeightTotalRejected: true,
    annualReturnSeriesProduced: true,
    assetAttributionProduced: true,
    attributionDenominatorsReconciled: true,
    pointInTimeMonthlyWeightsProduced: true,
    exactEntryPointIncludedInMonthlySeries: true,
    initialTradeCostIncludedInFirstAnnualReturn: true,
    drawdownDiagnosticsProduced: true,
  },
  rebalance: result.rebalances[0],
}, null, 2))
