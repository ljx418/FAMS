import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildConservativeWorkflowStressSet,
  buildDeterministicWorkflowStressScenarios,
  runWorkflowStressSuite,
  simulateWorkflowStress,
  type WorkflowStressScenario,
} from '../src/services/portfolio-backtest/portfolioWorkflowStressEngine.js'

const scenarios = buildDeterministicWorkflowStressScenarios()
assert.equal(scenarios.length, 7)
assert.ok(scenarios.every((scenario) => scenario.dataMode === 'deterministic_hypothetical_stress'))

const evaluationDates = scenarios[0].rows
  .filter((row) => row.date >= scenarios[0].evaluationStartDate)
  .map((row) => row.date)
const workflows = buildConservativeWorkflowStressSet({ evaluationDates })
const suite = runWorkflowStressSuite({
  scenarios,
  ...workflows,
  initialCapital: 400_000,
})

assert.equal(suite.schemaVersion, 'portfolio.workflow_stress_evaluation.v2')
const publishedSchema = JSON.parse(readFileSync(
  new URL('../../docs/contracts/portfolio-workflow-stress-evaluation.schema.json', import.meta.url),
  'utf8',
))
assert.equal(publishedSchema.properties.schemaVersion.const, suite.schemaVersion)
assert.ok(publishedSchema.required.includes('promotionAssessment'))
assert.equal(suite.researchBoundary.isForecast, false)
assert.equal(suite.scenarios.length, 7)
assert.equal(suite.parameterContract.multiplierCombination, 'price_times_portfolio_drawdown')
assert.equal(suite.parameterContract.sellAuthorization, 'registered_release_event_only')
assert.equal(suite.promotionAssessment.automaticTradingAllowed, false)
assert.deepEqual(
  suite.parameterContract.referenceWorkflowIds,
  ['current_lookthrough_static', 'current_s0_static', 'terminal_10_30_30_30_static'],
)

for (const result of suite.scenarios) {
  assert.equal(result.references.length, 3)
  assert.ok(result.baseline.metrics.weeklyCheckCount > 0)
  assert.ok(result.candidate.metrics.weeklyCheckCount > 0)
  assert.ok(Number.isFinite(result.baseline.metrics.ulcerIndex))
  assert.ok(Number.isFinite(result.candidate.metrics.ulcerIndex))
  assert.ok(result.baseline.metrics.worstRollingReturnPercent.twelveMonths !== null)
  assert.ok(result.candidate.metrics.worstRollingReturnPercent.twelveMonths !== null)
  for (const decision of result.candidate.decisions) {
    assert.ok(decision.evidenceLastDate <= decision.decisionDate, 'evidence must not extend beyond the decision date')
    assert.ok(decision.executionDate > decision.decisionDate, 'execution must occur after the decision date')
    assert.ok(decision.priceSignals.every((signal) => signal.evidenceLastDate <= decision.decisionDate))
    assert.ok(decision.availableCashAboveFloorAtDecision >= 0)
    const decisionIndex = result.candidate.curve.findIndex((point) => point.date === decision.decisionDate)
    const nextPoint = result.candidate.curve[decisionIndex + 1]
    assert.ok(nextPoint, 'a decision must have a following execution observation')
    const week = (value: string) => {
      const date = new Date(`${value}T00:00:00Z`)
      const day = date.getUTCDay() || 7
      date.setUTCDate(date.getUTCDate() + 4 - day)
      const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
      return `${date.getUTCFullYear()}-${Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7)}`
    }
    assert.notEqual(week(decision.decisionDate), week(nextPoint.date), 'registered reviews must occur on the last available observation of the week')
  }
  for (const simulation of [result.baseline, result.candidate]) {
    assert.ok(
      simulation.trades.filter((trade) => trade.side === 'SELL').every((trade) => trade.eventId?.startsWith('R')),
      'sells must come only from registered release events',
    )
    assert.ok(
      simulation.trades.filter((trade) => trade.side === 'BUY').every((trade) => trade.eventId?.startsWith('V')),
      'buys must come only from registered review events when the ledger is present',
    )
    const controls = simulation.workflow.executionControls!
    const curveByDate = new Map(simulation.curve.map((point) => [point.date, point]))
    for (const trade of simulation.trades.filter((item) => item.side === 'BUY')) {
      const executionValue = curveByDate.get(trade.executionDate)?.portfolioValue || 400_000
      assert.ok(
        trade.notionalCny <= executionValue * controls.maxAnyBucketBuyPerBatchPercent / 100 + 1,
        'every bucket buy must respect the batch cap',
      )
      if (trade.bucket === 'gold' || trade.bucket === 'equity') {
        assert.ok(
          trade.notionalCny <= executionValue * controls.maxRiskBucketIncreasePerBatchPercent / 100 + 1,
          'every risk buy must respect the risk-bucket batch cap',
        )
      }
    }
    const buysByReview = new Map<string, number>()
    for (const trade of simulation.trades.filter((item) => item.side === 'BUY')) {
      const key = `${trade.eventId || 'none'}:${trade.executionDate}`
      buysByReview.set(key, (buysByReview.get(key) || 0) + trade.notionalCny)
    }
    for (const [key, notional] of buysByReview) {
      const executionDate = key.split(':').at(-1)!
      const executionValue = curveByDate.get(executionDate)?.portfolioValue || 400_000
      assert.ok(
        notional <= executionValue * controls.maxTotalDeploymentPerReviewPercent / 100 + 2,
        'all buys at one review must respect the review deployment cap',
      )
    }
    const monthlyRiskBuys = new Map<string, number>()
    for (const trade of simulation.trades.filter((item) => item.side === 'BUY' && (item.bucket === 'gold' || item.bucket === 'equity'))) {
      const month = trade.executionDate.slice(0, 7)
      monthlyRiskBuys.set(month, (monthlyRiskBuys.get(month) || 0) + trade.notionalCny)
    }
    for (const [month, notional] of monthlyRiskBuys) {
      const maximumValueInMonth = Math.max(...simulation.curve
        .filter((point) => point.date.startsWith(month))
        .map((point) => point.portfolioValue))
      assert.ok(
        notional <= maximumValueInMonth * controls.maxCombinedRiskIncreasePerCalendarMonthPercent / 100 + 2,
        'combined monthly gold and equity buys must respect the monthly cap',
      )
    }
    for (const bucket of ['gold', 'equity'] as const) {
      const dates = simulation.trades
        .filter((item) => item.side === 'BUY' && item.bucket === bucket)
        .map((item) => item.executionDate)
      for (let index = 1; index < dates.length; index += 1) {
        const days = (Date.parse(`${dates[index]}T00:00:00Z`) - Date.parse(`${dates[index - 1]}T00:00:00Z`)) / 86_400_000
        assert.ok(days >= controls.minimumCalendarDaysBetweenSameRiskBucketAdds, 'same risk bucket buys must respect the minimum interval')
      }
    }
  }
  for (const trade of result.candidate.trades.filter((item) => item.side === 'BUY' && (item.bucket === 'gold' || item.bucket === 'equity'))) {
    assert.ok(trade.baseApprovedAmountCny !== null)
    assert.ok(trade.priceMultiplier !== null)
    assert.ok(trade.portfolioDrawdownMultiplier !== null)
    const expected = Math.floor((
      trade.baseApprovedAmountCny!
      * trade.priceMultiplier!
      * trade.portfolioDrawdownMultiplier!
      + Number.EPSILON
    ) * 100) / 100
    assert.ok(Math.abs(expected - trade.notionalCny) <= 0.02, 'stress trade must use the live product formula')
  }
  assert.ok(result.references.every((reference) => reference.trades.length === 0), 'static references must stay static')
}

const synchronized = suite.scenarios.find((item) => item.scenario.scenarioId === 'synchronized_stress')
assert.ok(synchronized)
assert.ok(synchronized.candidate.metrics.freezeDecisionCount > 0)
assert.ok(synchronized.candidate.metrics.maximumCashWeightPercent >= synchronized.baseline.metrics.maximumCashWeightPercent)

const rapidRecovery = suite.scenarios.find((item) => item.scenario.scenarioId === 'rapid_recovery_missed_rebound')
assert.ok(rapidRecovery)
assert.equal(
  rapidRecovery.comparison.candidateMissedReboundRiskObserved,
  rapidRecovery.comparison.annualizedReturnDifferencePercentagePoints < 0,
)

// Falsification of look-ahead: changing every observation after a cutoff must
// not change decisions or trades whose execution date is on/before the cutoff.
const source = scenarios.find((item) => item.scenarioId === 'range_bound')!
const evaluationRows = source.rows.filter((row) => row.date >= source.evaluationStartDate)
const cutoff = evaluationRows[260].date
const mutated: WorkflowStressScenario = {
  ...source,
  scenarioId: 'range_bound_future_mutation',
  rows: source.rows.map((row) => row.date <= cutoff
    ? row
    : { ...row, gold: row.gold * 4, bond: row.bond * 0.4, equity: row.equity * 0.2 }),
}
const originalSimulation = simulateWorkflowStress({
  scenario: source,
  workflow: workflows.candidateWorkflow,
  initialCapital: 400_000,
})
const mutatedSimulation = simulateWorkflowStress({
  scenario: mutated,
  workflow: workflows.candidateWorkflow,
  initialCapital: 400_000,
})
const beforeCutoff = <T extends { executionDate: string }>(items: T[]) => items.filter((item) => item.executionDate <= cutoff)
assert.deepEqual(beforeCutoff(mutatedSimulation.decisions), beforeCutoff(originalSimulation.decisions))
assert.deepEqual(beforeCutoff(mutatedSimulation.trades), beforeCutoff(originalSimulation.trades))

assert.throws(
  () => buildConservativeWorkflowStressSet({ evaluationDates: evaluationDates.slice(0, 100) }),
  /workflow_stress_stage_dates_insufficient/,
)

const missingSettlementWorkflow = {
  ...workflows.candidateWorkflow,
  events: workflows.candidateWorkflow.events?.filter((event) => event.eventId !== 'R1_009725_BATCH_1'),
}
assert.throws(
  () => simulateWorkflowStress({ scenario: source, workflow: missingSettlementWorkflow, initialCapital: 400_000 }),
  /workflow_stress_required_settlement_event_missing/,
)

const coolingWorkflow = {
  ...workflows.candidateWorkflow,
  events: workflows.candidateWorkflow.events?.map((event) => event.eventId === 'V1_POST_SETTLEMENT'
    ? { ...event, effectiveDate: evaluationDates[26] }
    : event).sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate)),
}
const coolingSimulation = simulateWorkflowStress({ scenario: source, workflow: coolingWorkflow, initialCapital: 400_000 })
const prematureReview = coolingSimulation.decisions.find((decision) => decision.triggerEventId === 'V1_POST_SETTLEMENT')
assert.ok(prematureReview?.blockedByControls.includes('settlement_cooling_off'))
assert.equal(coolingSimulation.trades.some((trade) => trade.side === 'BUY' && trade.eventId === 'V1_POST_SETTLEMENT'), false)

const isoWeek = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  return `${date.getUTCFullYear()}-${Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7)}`
}
const offBoundaryIndex = evaluationDates.findIndex((date, index) => index > 30
  && index < 45
  && isoWeek(date) === isoWeek(evaluationDates[index + 1]))
assert.ok(offBoundaryIndex > 0)
const offBoundaryWorkflow = {
  ...workflows.candidateWorkflow,
  events: workflows.candidateWorkflow.events?.map((event) => event.eventId === 'V1_POST_SETTLEMENT'
    ? { ...event, effectiveDate: evaluationDates[offBoundaryIndex] }
    : event).sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate)),
}
const offBoundarySimulation = simulateWorkflowStress({ scenario: source, workflow: offBoundaryWorkflow, initialCapital: 400_000 })
const offBoundaryDecision = offBoundarySimulation.decisions.find((decision) => decision.triggerEventId === 'V1_POST_SETTLEMENT')
assert.ok(offBoundaryDecision?.blockedByControls.includes('review_not_weekly_boundary'))
assert.equal(offBoundarySimulation.trades.some((trade) => trade.side === 'BUY' && trade.eventId === 'V1_POST_SETTLEMENT'), false)

const stageReview = workflows.candidateWorkflow.events?.find((event) => event.eventId === 'V5_STAGE_REVIEW')
assert.ok(stageReview)
const overlappingSettlementWorkflow = {
  ...workflows.candidateWorkflow,
  events: [
    ...(workflows.candidateWorkflow.events || []),
    {
      eventId: 'R_OVERLAPPING_STAGE_REVIEW',
      eventType: 'release' as const,
      effectiveDate: stageReview!.effectiveDate,
      settlementTradingDays: 0,
      sourcePercentOfInitialCapital: { bond: 1 },
    },
  ].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate)),
}
const overlappingSettlementSimulation = simulateWorkflowStress({
  scenario: source,
  workflow: overlappingSettlementWorkflow,
  initialCapital: 400_000,
})
const overlappingStageDecision = overlappingSettlementSimulation.decisions.find((decision) => decision.triggerEventId === 'V5_STAGE_REVIEW')
assert.ok(overlappingStageDecision?.blockedByControls.includes('settlement_cooling_off'))
assert.equal(overlappingSettlementSimulation.trades.some((trade) => trade.side === 'BUY' && trade.eventId === 'V5_STAGE_REVIEW'), false)

const postSettlementReview = workflows.candidateWorkflow.events?.find((event) => event.eventId === 'V1_POST_SETTLEMENT')
assert.ok(postSettlementReview)
const laterOverlappingSettlementWorkflow = {
  ...workflows.candidateWorkflow,
  events: [
    ...(workflows.candidateWorkflow.events || []),
    {
      eventId: 'R_LATER_OVERLAPPING_POST_SETTLEMENT_REVIEW',
      eventType: 'release' as const,
      effectiveDate: postSettlementReview!.effectiveDate,
      settlementTradingDays: 0,
      sourcePercentOfInitialCapital: { bond: 1 },
    },
  ].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate)),
}
const laterOverlappingSettlementSimulation = simulateWorkflowStress({
  scenario: source,
  workflow: laterOverlappingSettlementWorkflow,
  initialCapital: 400_000,
})
const overlappingPostSettlementDecision = laterOverlappingSettlementSimulation.decisions
  .find((decision) => decision.triggerEventId === 'V1_POST_SETTLEMENT')
assert.ok(overlappingPostSettlementDecision?.blockedByControls.includes('settlement_cooling_off'))
assert.equal(laterOverlappingSettlementSimulation.trades
  .some((trade) => trade.side === 'BUY' && trade.eventId === 'V1_POST_SETTLEMENT'), false)

const postSettlementReviewIndex = evaluationDates.indexOf(postSettlementReview!.effectiveDate)
assert.ok(postSettlementReviewIndex > 4)
for (const tradingDaysBeforeReview of [1, 2, 3, 4]) {
  const recentSettlementWorkflow = {
    ...workflows.candidateWorkflow,
    events: [
      ...(workflows.candidateWorkflow.events || []),
      {
        eventId: `R_RECENT_BEFORE_POST_SETTLEMENT_${tradingDaysBeforeReview}`,
        eventType: 'release' as const,
        effectiveDate: evaluationDates[postSettlementReviewIndex - tradingDaysBeforeReview],
        settlementTradingDays: 0,
        sourcePercentOfInitialCapital: { bond: 1 },
      },
    ].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate)),
  }
  const recentSettlementSimulation = simulateWorkflowStress({
    scenario: source,
    workflow: recentSettlementWorkflow,
    initialCapital: 400_000,
  })
  const recentSettlementDecision = recentSettlementSimulation.decisions
    .find((decision) => decision.triggerEventId === 'V1_POST_SETTLEMENT')
  assert.ok(recentSettlementDecision?.blockedByControls.includes('settlement_cooling_off'))
  assert.equal(recentSettlementSimulation.trades
    .some((trade) => trade.side === 'BUY' && trade.eventId === 'V1_POST_SETTLEMENT'), false)
}

console.log(JSON.stringify({
  status: 'PASS',
  researchBoundary: suite.researchBoundary,
  aggregate: suite.aggregate,
  scenarioSummary: suite.scenarios.map((item) => ({
    scenarioId: item.scenario.scenarioId,
    baseline: item.baseline.metrics,
    candidate: item.candidate.metrics,
    comparison: item.comparison,
    references: item.references.map((reference) => ({
      workflowId: reference.workflow.workflowId,
      annualizedReturnPercent: reference.metrics.annualizedReturnPercent,
      maxDrawdownPercent: reference.metrics.maxDrawdownPercent,
      ulcerIndex: reference.metrics.ulcerIndex,
    })),
  })),
  checks: {
    deterministicScenariosAreNotForecasts: true,
    currentS0AndTerminalReferencesPresent: true,
    requiredMetricsPresent: true,
    decisionThenNextObservationExecution: true,
    futureMutationDoesNotChangePriorDecisions: true,
    rapidRecoveryCounterexampleReported: true,
    sharedWeeklyPolicyAndProductFormula: true,
    onlyRegisteredReleasesCanSell: true,
    onlyRegisteredReviewsCanBuy: true,
    staticReferencesDoNotDriftTrade: true,
    promotionRemainsManualAndFailClosed: true,
    reviewMustReferenceSettledRelease: true,
    coolingOffBlocksPrematureReview: true,
    everyReviewDecisionUsesWeeklyBoundary: true,
    offBoundaryRegisteredReviewCannotBuy: true,
    overlappingSettlementBlocksStageReview: true,
    laterSettlementRestartsPostSettlementCoolingOff: true,
    recentSettlementOneToFourTradingDaysBeforeReviewBlocks: true,
    batchMonthlyReviewAndIntervalCapsQuantitativelyHold: true,
    publishedJsonSchemaMatchesEngineV2: true,
  },
}, null, 2))
