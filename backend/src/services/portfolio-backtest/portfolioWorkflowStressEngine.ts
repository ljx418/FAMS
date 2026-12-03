import type {
  LookthroughBucket,
  LookthroughDailyRow,
  LookthroughWeights,
} from './lookthroughLongHorizonEngine.js'
import {
  DEFAULT_PORTFOLIO_PRICE_AWARE_POLICY,
  applyPriceAwareAmount,
  evaluatePortfolioDrawdownGate,
  evaluatePriceGate,
  evaluateStrictUnderweightDrift,
  type PortfolioPriceAwarePolicy,
  type PriceAwarePriceState,
} from '../allocation/portfolioPriceAwareExecutionPolicy.js'

const BUCKETS: LookthroughBucket[] = ['cash', 'gold', 'bond', 'equity']
const INVESTED_BUCKETS: Exclude<LookthroughBucket, 'cash'>[] = ['gold', 'bond', 'equity']
const RISK_BUCKETS: Array<'gold' | 'equity'> = ['gold', 'equity']
const TRADING_DAYS_PER_YEAR = 252

export type WorkflowStressDataMode = 'historical_proxy_replay' | 'deterministic_hypothetical_stress'
export type WorkflowExecutionMode = 'stage_only' | 'price_aware'

export type WorkflowStage = {
  stageId: string
  effectiveDate: string
  targetWeights: LookthroughWeights
}

export type PriceAwarePolicy = PortfolioPriceAwarePolicy
export const DEFAULT_PRICE_AWARE_POLICY = DEFAULT_PORTFOLIO_PRICE_AWARE_POLICY

export type WorkflowExecutionControls = {
  requireRegisteredReviewForBuys: boolean
  minimumTradingDaysAfterSettlement: number
  maxRiskBucketIncreasePerBatchPercent: number
  maxCombinedRiskIncreasePerCalendarMonthPercent: number
  maxAnyBucketBuyPerBatchPercent: number
  maxTotalDeploymentPerReviewPercent: number
  minimumCalendarDaysBetweenSameRiskBucketAdds: number
}

export type WorkflowLedgerEvent =
  | {
    eventId: string
    eventType: 'release'
    effectiveDate: string
    settlementTradingDays: number
    sourcePercentOfInitialCapital: Partial<Record<Exclude<LookthroughBucket, 'cash'>, number>>
  }
  | {
    eventId: string
    eventType: 'post_settlement_review' | 'stage_review'
    effectiveDate: string
    requiresSettlementEventId?: string
  }

export const DEFAULT_WORKFLOW_EXECUTION_CONTROLS: WorkflowExecutionControls = {
  requireRegisteredReviewForBuys: true,
  minimumTradingDaysAfterSettlement: 5,
  maxRiskBucketIncreasePerBatchPercent: 1.5,
  maxCombinedRiskIncreasePerCalendarMonthPercent: 3,
  maxAnyBucketBuyPerBatchPercent: 3,
  maxTotalDeploymentPerReviewPercent: 4,
  minimumCalendarDaysBetweenSameRiskBucketAdds: 20,
}

export type WorkflowStressDefinition = {
  workflowId: string
  displayName: string
  mode: WorkflowExecutionMode
  initialWeights: LookthroughWeights
  stages: WorkflowStage[]
  driftThresholdPercentagePoints: number
  feeRate: number
  slippageRate: number
  priceAwarePolicy?: PriceAwarePolicy
  events?: WorkflowLedgerEvent[]
  executionControls?: WorkflowExecutionControls
}

export type WorkflowStressScenario = {
  scenarioId: string
  displayName: string
  dataMode: WorkflowStressDataMode
  evaluationStartDate: string
  rows: LookthroughDailyRow[]
  assumptions: string[]
  proxyLimitations: string[]
}

export type WorkflowPriceSignal = {
  bucket: 'gold' | 'equity'
  state: PriceAwarePriceState
  rawState: PriceAwarePriceState
  rawMultiplier: number
  effectiveMultiplier: number
  price: number
  shortAverage: number | null
  longAverage: number | null
  shortTrendRising: boolean | null
  drawdownFromTrailingPeakPercent: number | null
  realizedVolatilityPercent: number | null
  volatilityPercentile: number | null
  evidenceLastDate: string
  observationsUsed: number
  blockingCodes: string[]
}

export type WorkflowStressDecision = {
  decisionDate: string
  executionDate: string
  stageId: string
  maximumAbsoluteDriftPercentagePoints: number
  portfolioDrawdownPercent: number
  portfolioDrawdownMultiplier: number
  priceSignals: WorkflowPriceSignal[]
  freezeApplied: boolean
  evidenceLastDate: string
  triggerEventId: string | null
  eligibleUnderweightBuckets: Array<Exclude<LookthroughBucket, 'cash'>>
  blockedByControls: string[]
  availableCashAboveFloorAtDecision: number
}

export type WorkflowStressTrade = {
  decisionDate: string
  executionDate: string
  stageId: string
  bucket: Exclude<LookthroughBucket, 'cash'>
  side: 'BUY' | 'SELL'
  notionalCny: number
  costCny: number
  eventId: string | null
  baseApprovedAmountCny: number | null
  priceMultiplier: number | null
  portfolioDrawdownMultiplier: number | null
}

export type WorkflowStressCurvePoint = {
  date: string
  portfolioValue: number
  cumulativeReturnPercent: number
  drawdownPercent: number
  weights: LookthroughWeights
  stageId: string
}

export type WorkflowStressMetrics = {
  initialCapital: number
  endingValue: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  longestDrawdownDays: number
  ulcerIndex: number
  worstRollingReturnPercent: {
    oneMonth: number | null
    threeMonths: number | null
    sixMonths: number | null
    twelveMonths: number | null
  }
  turnoverCny: number
  turnoverPercentOfInitialCapital: number
  totalCostCny: number
  weeklyCheckCount: number
  rebalanceCount: number
  tradeLegCount: number
  throttleDecisionCount: number
  freezeDecisionCount: number
  freezeEpisodeCount: number
  averageCashWeightPercent: number
  maximumCashWeightPercent: number
}

export type WorkflowStressSimulation = {
  workflow: Omit<WorkflowStressDefinition, 'priceAwarePolicy'> & { priceAwarePolicy: PriceAwarePolicy | null }
  policyLabel: string
  metrics: WorkflowStressMetrics
  curve: WorkflowStressCurvePoint[]
  decisions: WorkflowStressDecision[]
  trades: WorkflowStressTrade[]
  diagnostics: {
    noLookaheadRule: 'decision_uses_observations_on_or_before_decision_date_and_executes_next_available_row'
    initialization: 'initial_weights_on_evaluation_start_date'
    riskThrottleScope: 'gold_and_equity_buys_only'
    sellsArePriceThrottled: false
    sellsRequireRegisteredReleaseEvent: true
    buysRequireRegisteredReviewWhenLedgerPresent: true
    instrumentCapApproximation: 'bucket_level_conservative_proxy'
  }
}

export type WorkflowStressScenarioResult = {
  scenario: Omit<WorkflowStressScenario, 'rows'> & {
    firstObservationDate: string
    lastObservationDate: string
    observations: number
  }
  baseline: WorkflowStressSimulation
  candidate: WorkflowStressSimulation
  references: WorkflowStressSimulation[]
  comparison: {
    annualizedReturnDifferencePercentagePoints: number
    returnSacrificePercentagePoints: number
    maxDrawdownImprovementPercentagePoints: number
    ulcerImprovement: number
    longestDrawdownImprovementDays: number
    turnoverDifferencePercentOfInitialCapital: number
    candidateFreezeDecisionCount: number
    candidateMissedReboundRiskObserved: boolean
  }
}

export type WorkflowStressSuite = {
  schemaVersion: 'portfolio.workflow_stress_evaluation.v2'
  researchBoundary: {
    mode: 'historical_and_deterministic_scenario_research'
    isForecast: false
    allowedUse: ['RESEARCH', 'COMPARE', 'POLICY_CALIBRATION']
    prohibitedUse: ['FUTURE_RETURN_CLAIM', 'AUTO_TRADE', 'ORDER_CREATE']
    warning: string
  }
  parameterContract: {
    decisionFrequency: 'weekly_last_available_observation'
    executionTiming: 'next_available_observation'
    driftComparison: 'strictly_greater_than'
    baselineWorkflowId: string
    candidateWorkflowId: string
    referenceWorkflowIds: string[]
    candidatePriceAwarePolicy: PriceAwarePolicy | null
    multiplierCombination: 'price_times_portfolio_drawdown'
    sellAuthorization: 'registered_release_event_only'
    buyAuthorization: 'registered_review_event_when_event_ledger_present'
  }
  scenarios: WorkflowStressScenarioResult[]
  aggregate: {
    scenarioCount: number
    drawdownImprovedScenarioCount: number
    ulcerImprovedScenarioCount: number
    annualizedReturnReducedScenarioCount: number
    candidateFreezeDecisionCount: number
    worstCandidateMaxDrawdownPercent: number
    worstBaselineMaxDrawdownPercent: number
    rapidRecoveryOpportunityCostPercentagePoints: number | null
  }
  promotionAssessment: {
    status: 'CANDIDATE_NOT_APPROVED' | 'ELIGIBLE_FOR_MANUAL_REVIEW'
    gates: Array<{
      gate: string
      observed: number
      required: string
      passed: boolean
    }>
    automaticTradingAllowed: false
  }
}

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const dayDiff = (start: string, end: string) => Math.max(
  0,
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000),
)

const isoWeekKey = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7)
  return `${date.getUTCFullYear()}-${String(week).padStart(2, '0')}`
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

function validateWeights(weights: LookthroughWeights, label: string) {
  const values = BUCKETS.map((bucket) => Number(weights[bucket]))
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
    throw new Error(`workflow_stress_weight_invalid:${label}`)
  }
  const total = values.reduce((sum, value) => sum + value, 0)
  if (Math.abs(total - 100) > 0.0001) throw new Error(`workflow_stress_weight_total_invalid:${label}:${round(total, 6)}`)
}

function validateWorkflow(workflow: WorkflowStressDefinition) {
  validateWeights(workflow.initialWeights, `${workflow.workflowId}:initial`)
  if (workflow.stages.length === 0) throw new Error(`workflow_stress_stages_missing:${workflow.workflowId}`)
  let previousDate = ''
  for (const stage of workflow.stages) {
    if (stage.effectiveDate < previousDate) throw new Error(`workflow_stress_stages_unsorted:${workflow.workflowId}`)
    validateWeights(stage.targetWeights, `${workflow.workflowId}:${stage.stageId}`)
    previousDate = stage.effectiveDate
  }
  if (workflow.mode === 'price_aware' && !workflow.priceAwarePolicy) {
    throw new Error(`workflow_stress_price_policy_missing:${workflow.workflowId}`)
  }
  const ids = new Set<string>()
  let previousEventDate = ''
  for (const event of workflow.events || []) {
    if (ids.has(event.eventId)) throw new Error(`workflow_stress_event_id_duplicate:${workflow.workflowId}:${event.eventId}`)
    if (event.effectiveDate < previousEventDate) throw new Error(`workflow_stress_events_unsorted:${workflow.workflowId}`)
    if (event.eventType === 'release') {
      if (!Number.isInteger(event.settlementTradingDays) || event.settlementTradingDays < 0) {
        throw new Error(`workflow_stress_settlement_lag_invalid:${event.eventId}`)
      }
      const values = Object.values(event.sourcePercentOfInitialCapital)
      if (values.length === 0 || values.some((value) => value === undefined || !Number.isFinite(value) || value < 0)) {
        throw new Error(`workflow_stress_release_source_invalid:${event.eventId}`)
      }
    }
    ids.add(event.eventId)
    previousEventDate = event.effectiveDate
  }
  const releaseIds = new Set((workflow.events || [])
    .filter((event) => event.eventType === 'release')
    .map((event) => event.eventId))
  for (const event of workflow.events || []) {
    if (event.eventType === 'post_settlement_review'
      && event.requiresSettlementEventId
      && !releaseIds.has(event.requiresSettlementEventId)) {
      throw new Error(`workflow_stress_required_settlement_event_missing:${event.eventId}`)
    }
  }
  if (workflow.executionControls) {
    const controls = workflow.executionControls
    const nonNegative = [
      controls.minimumTradingDaysAfterSettlement,
      controls.maxRiskBucketIncreasePerBatchPercent,
      controls.maxCombinedRiskIncreasePerCalendarMonthPercent,
      controls.maxAnyBucketBuyPerBatchPercent,
      controls.maxTotalDeploymentPerReviewPercent,
      controls.minimumCalendarDaysBetweenSameRiskBucketAdds,
    ]
    if (nonNegative.some((value) => !Number.isFinite(value) || value < 0)) {
      throw new Error(`workflow_stress_execution_controls_invalid:${workflow.workflowId}`)
    }
  }
}

function activeStage(stages: WorkflowStage[], date: string) {
  let result = stages[0]
  for (const stage of stages) {
    if (stage.effectiveDate <= date) result = stage
    else break
  }
  return result
}

const rawMultiplierForState = (state: PriceAwarePriceState, policy: PriceAwarePolicy) => state === 'stable'
  ? 1
  : state === 'mixed'
    ? policy.mixedMultiplier
    : state === 'falling'
      ? policy.fallingMultiplier
      : 0

function sharedPriceSignal(
  rows: LookthroughDailyRow[],
  bucket: 'gold' | 'equity',
  endIndex: number,
  policy: PriceAwarePolicy,
): WorkflowPriceSignal {
  const points = rows.slice(0, endIndex + 1).map((row) => ({ date: row.date, value: row[bucket] }))
  const gate = evaluatePriceGate({
    bucket,
    asOfDate: rows[endIndex].date,
    points,
    mappingQualified: true,
    policy,
  })
  const indicators = gate.indicators
  return {
    bucket,
    state: gate.state,
    rawState: gate.rawState,
    rawMultiplier: rawMultiplierForState(gate.rawState, policy),
    effectiveMultiplier: gate.multiplier,
    price: indicators?.price ?? round(rows[endIndex][bucket], 6),
    shortAverage: indicators?.ma13 ?? null,
    longAverage: indicators?.ma40 ?? null,
    shortTrendRising: indicators?.ma13Slope4Weeks === null || indicators?.ma13Slope4Weeks === undefined
      ? null
      : indicators.ma13Slope4Weeks >= 0,
    drawdownFromTrailingPeakPercent: indicators?.drawdownFrom52WeekHighPercent ?? null,
    realizedVolatilityPercent: indicators?.realizedVolatility20WeekPercent ?? null,
    volatilityPercentile: indicators?.volatilityPercentile ?? null,
    evidenceLastDate: gate.evidenceLastDate || rows[endIndex].date,
    observationsUsed: gate.weeklyObservationCount,
    blockingCodes: gate.blockingCodes,
  }
}

function worstRollingReturn(curve: WorkflowStressCurvePoint[], days: number) {
  if (curve.length <= days) return null
  let worst = Number.POSITIVE_INFINITY
  for (let index = days; index < curve.length; index += 1) {
    const start = curve[index - days].portfolioValue
    const end = curve[index].portfolioValue
    if (start > 0) worst = Math.min(worst, (end / start - 1) * 100)
  }
  return Number.isFinite(worst) ? round(worst) : null
}

function calculateMetrics(input: {
  curve: WorkflowStressCurvePoint[]
  initialCapital: number
  turnoverCny: number
  totalCostCny: number
  weeklyCheckCount: number
  rebalanceCount: number
  tradeLegCount: number
  throttleDecisionCount: number
  freezeDecisionCount: number
  freezeEpisodeCount: number
}) : WorkflowStressMetrics {
  const endingValue = input.curve.at(-1)?.portfolioValue || input.initialCapital
  const startDate = input.curve[0]?.date || ''
  const endDate = input.curve.at(-1)?.date || startDate
  const years = Math.max(1 / 365.2425, dayDiff(startDate, endDate) / 365.2425)
  const totalReturn = endingValue / input.initialCapital - 1
  const annualized = (1 + totalReturn) ** (1 / years) - 1
  let activePeakDate = startDate
  let longestDrawdownDays = 0
  for (const point of input.curve) {
    if (point.drawdownPercent >= -0.0001) activePeakDate = point.date
    else longestDrawdownDays = Math.max(longestDrawdownDays, dayDiff(activePeakDate, point.date))
  }
  const ulcerIndex = Math.sqrt(average(input.curve.map((point) => point.drawdownPercent ** 2)))
  const cashWeights = input.curve.map((point) => point.weights.cash)
  return {
    initialCapital: round(input.initialCapital, 2),
    endingValue: round(endingValue, 2),
    totalReturnPercent: round(totalReturn * 100),
    annualizedReturnPercent: round(annualized * 100),
    maxDrawdownPercent: round(Math.min(0, ...input.curve.map((point) => point.drawdownPercent))),
    longestDrawdownDays,
    ulcerIndex: round(ulcerIndex),
    worstRollingReturnPercent: {
      oneMonth: worstRollingReturn(input.curve, 21),
      threeMonths: worstRollingReturn(input.curve, 63),
      sixMonths: worstRollingReturn(input.curve, 126),
      twelveMonths: worstRollingReturn(input.curve, 252),
    },
    turnoverCny: round(input.turnoverCny, 2),
    turnoverPercentOfInitialCapital: round(input.turnoverCny / input.initialCapital * 100),
    totalCostCny: round(input.totalCostCny, 2),
    weeklyCheckCount: input.weeklyCheckCount,
    rebalanceCount: input.rebalanceCount,
    tradeLegCount: input.tradeLegCount,
    throttleDecisionCount: input.throttleDecisionCount,
    freezeDecisionCount: input.freezeDecisionCount,
    freezeEpisodeCount: input.freezeEpisodeCount,
    averageCashWeightPercent: round(average(cashWeights)),
    maximumCashWeightPercent: round(Math.max(...cashWeights)),
  }
}

export function simulateWorkflowStress(input: {
  scenario: WorkflowStressScenario
  workflow: WorkflowStressDefinition
  initialCapital: number
}): WorkflowStressSimulation {
  validateWorkflow(input.workflow)
  const rows = [...input.scenario.rows].sort((left, right) => left.date.localeCompare(right.date))
  if (rows.length < 2) throw new Error('workflow_stress_rows_insufficient')
  const evaluationStartIndex = rows.findIndex((row) => row.date >= input.scenario.evaluationStartDate)
  if (evaluationStartIndex < 0 || evaluationStartIndex >= rows.length - 1) throw new Error('workflow_stress_evaluation_start_out_of_range')
  if (input.workflow.stages[0].effectiveDate > rows[evaluationStartIndex].date) throw new Error('workflow_stress_first_stage_after_evaluation_start')

  const firstRow = rows[evaluationStartIndex]
  const holdings: Record<Exclude<LookthroughBucket, 'cash'>, number> = {
    gold: input.initialCapital * input.workflow.initialWeights.gold / 100 / firstRow.gold,
    bond: input.initialCapital * input.workflow.initialWeights.bond / 100 / firstRow.bond,
    equity: input.initialCapital * input.workflow.initialWeights.equity / 100 / firstRow.equity,
  }
  let cash = input.initialCapital * input.workflow.initialWeights.cash / 100
  let peak = input.initialCapital
  let turnoverCny = 0
  let totalCostCny = 0
  let weeklyCheckCount = 0
  let rebalanceCount = 0
  let throttleDecisionCount = 0
  let freezeDecisionCount = 0
  let freezeEpisodeCount = 0
  let freezeActive = false
  const trades: WorkflowStressTrade[] = []
  const decisions: WorkflowStressDecision[] = []
  const curve: WorkflowStressCurvePoint[] = []
  let pendingDecision: WorkflowStressDecision | null = null
  let latestSettlementIndex: number | null = null
  const settlementIndexByEventId = new Map<string, number>()
  const lastRiskBuyDate: Partial<Record<'gold' | 'equity', string>> = {}
  const monthlyRiskBuys = new Map<string, number>()
  const controls = input.workflow.executionControls

  const observationIndexFor = (date: string) => rows.findIndex((row, index) => index >= evaluationStartIndex && row.date >= date)
  const releasesBySettlementIndex = new Map<number, Extract<WorkflowLedgerEvent, { eventType: 'release' }> []>()
  const reviewsByObservationIndex = new Map<number, Extract<WorkflowLedgerEvent, { eventType: 'post_settlement_review' | 'stage_review' }> []>()
  for (const event of input.workflow.events || []) {
    const eventIndex = observationIndexFor(event.effectiveDate)
    if (eventIndex < 0) continue
    if (event.eventType === 'release') {
      const settlementIndex = Math.min(rows.length - 1, eventIndex + event.settlementTradingDays)
      const existing = releasesBySettlementIndex.get(settlementIndex) || []
      existing.push(event)
      releasesBySettlementIndex.set(settlementIndex, existing)
    } else {
      const existing = reviewsByObservationIndex.get(eventIndex) || []
      existing.push(event)
      reviewsByObservationIndex.set(eventIndex, existing)
    }
  }

  const marketValue = (row: LookthroughDailyRow) => cash
    + holdings.gold * row.gold
    + holdings.bond * row.bond
    + holdings.equity * row.equity

  const weightsAt = (row: LookthroughDailyRow): LookthroughWeights => {
    const total = marketValue(row)
    return {
      cash: total > 0 ? cash / total * 100 : 0,
      gold: total > 0 ? holdings.gold * row.gold / total * 100 : 0,
      bond: total > 0 ? holdings.bond * row.bond / total * 100 : 0,
      equity: total > 0 ? holdings.equity * row.equity / total * 100 : 0,
    }
  }

  const settleReleases = (row: LookthroughDailyRow, index: number) => {
    const releases = releasesBySettlementIndex.get(index) || []
    for (const event of releases) {
      const stage = activeStage(input.workflow.stages, row.date)
      for (const bucket of INVESTED_BUCKETS) {
        const requestedPercent = event.sourcePercentOfInitialCapital[bucket] || 0
        if (requestedPercent <= 0) continue
        const currentValue = holdings[bucket] * row[bucket]
        const notional = Math.min(currentValue, input.initialCapital * requestedPercent / 100)
        if (notional <= 0.005) continue
        const cost = notional * (input.workflow.feeRate + input.workflow.slippageRate)
        holdings[bucket] -= notional / row[bucket]
        cash += notional - cost
        turnoverCny += notional
        totalCostCny += cost
        trades.push({
          decisionDate: event.effectiveDate,
          executionDate: row.date,
          stageId: stage.stageId,
          bucket,
          side: 'SELL',
          notionalCny: round(notional, 2),
          costCny: round(cost, 2),
          eventId: event.eventId,
          baseApprovedAmountCny: null,
          priceMultiplier: null,
          portfolioDrawdownMultiplier: null,
        })
      }
      latestSettlementIndex = index
      settlementIndexByEventId.set(event.eventId, index)
      rebalanceCount += 1
    }
  }

  const execute = (row: LookthroughDailyRow, decision: WorkflowStressDecision) => {
    const stage = input.workflow.stages.find((item) => item.stageId === decision.stageId)
    if (!stage) throw new Error(`workflow_stress_stage_not_found:${decision.stageId}`)
    const totalBefore = marketValue(row)
    const signalMultiplier = new Map(decision.priceSignals.map((signal) => [signal.bucket, signal.effectiveMultiplier]))
    let eventTraded = false
    let reviewCapacity = controls
      ? totalBefore * controls.maxTotalDeploymentPerReviewPercent / 100
      : Number.POSITIVE_INFINITY
    let available = Math.min(
      Math.max(0, cash - totalBefore * stage.targetWeights.cash / 100),
      decision.availableCashAboveFloorAtDecision,
    )
    const costRate = input.workflow.feeRate + input.workflow.slippageRate

    for (const bucket of decision.eligibleUnderweightBuckets) {
      const currentValue = holdings[bucket] * row[bucket]
      const targetValue = totalBefore * stage.targetWeights[bucket] / 100
      const gap = Math.max(0, targetValue - currentValue)
      const anyBucketCapacity = controls
        ? totalBefore * controls.maxAnyBucketBuyPerBatchPercent / 100
        : Number.POSITIVE_INFINITY
      let baseApprovedAmount = Math.min(gap, anyBucketCapacity, reviewCapacity, available / (1 + costRate))
      let baseBeforeMultipliers = baseApprovedAmount
      let priceMultiplier = 1
      let portfolioMultiplier = 1
      if (bucket === 'gold' || bucket === 'equity') {
        const riskBatchCapacity = controls
          ? totalBefore * controls.maxRiskBucketIncreasePerBatchPercent / 100
          : Number.POSITIVE_INFINITY
        const monthKey = row.date.slice(0, 7)
        const monthUsed = monthlyRiskBuys.get(monthKey) || 0
        const monthlyCapacity = controls
          ? Math.max(0, totalBefore * controls.maxCombinedRiskIncreasePerCalendarMonthPercent / 100 - monthUsed)
          : Number.POSITIVE_INFINITY
        const lastDate = lastRiskBuyDate[bucket]
        const intervalAllowed = !controls || !lastDate
          || dayDiff(lastDate, row.date) >= controls.minimumCalendarDaysBetweenSameRiskBucketAdds
        baseApprovedAmount = intervalAllowed
          ? Math.min(baseApprovedAmount, riskBatchCapacity, monthlyCapacity)
          : 0
        baseBeforeMultipliers = baseApprovedAmount
        if (input.workflow.mode === 'price_aware') {
          priceMultiplier = signalMultiplier.get(bucket) ?? 0
          portfolioMultiplier = decision.portfolioDrawdownMultiplier
          const adjusted = applyPriceAwareAmount({
            baseApprovedAmount,
            priceMultiplier,
            portfolioDrawdownMultiplier: portfolioMultiplier,
          })
          baseApprovedAmount = adjusted.finalApprovedAmount
          priceMultiplier = adjusted.priceMultiplier
          portfolioMultiplier = adjusted.portfolioDrawdownMultiplier
          // Preserve the pre-multiplier amount on the trade for audit parity
          // with the live advice formula.
          baseBeforeMultipliers = adjusted.baseApprovedAmount
        }
      }
      const notional = Math.max(0, baseApprovedAmount)
      if (notional <= 0.005) continue
      const cost = notional * costRate
      holdings[bucket] += notional / row[bucket]
      cash -= notional + cost
      available = Math.max(0, available - notional - cost)
      reviewCapacity = Math.max(0, reviewCapacity - notional)
      turnoverCny += notional
      totalCostCny += cost
      eventTraded = true
      if (bucket === 'gold' || bucket === 'equity') {
        lastRiskBuyDate[bucket] = row.date
        const monthKey = row.date.slice(0, 7)
        monthlyRiskBuys.set(monthKey, (monthlyRiskBuys.get(monthKey) || 0) + notional)
      }
      trades.push({
        decisionDate: decision.decisionDate,
        executionDate: row.date,
        stageId: stage.stageId,
        bucket,
        side: 'BUY',
        notionalCny: round(notional, 2),
        costCny: round(cost, 2),
        eventId: decision.triggerEventId,
        baseApprovedAmountCny: bucket === 'gold' || bucket === 'equity'
          ? round(baseBeforeMultipliers, 2)
          : round(notional, 2),
        priceMultiplier: bucket === 'gold' || bucket === 'equity' ? priceMultiplier : 1,
        portfolioDrawdownMultiplier: bucket === 'gold' || bucket === 'equity' ? portfolioMultiplier : 1,
      })
    }
    if (eventTraded) rebalanceCount += 1
  }

  for (let index = evaluationStartIndex; index < rows.length; index += 1) {
    const row = rows[index]
    if (index > evaluationStartIndex) cash *= row.cash / rows[index - 1].cash
    settleReleases(row, index)
    if (pendingDecision) {
      execute(row, pendingDecision)
      pendingDecision = null
    }

    const value = marketValue(row)
    peak = Math.max(peak, value)
    const weights = weightsAt(row)
    const stage = activeStage(input.workflow.stages, row.date)
    const point: WorkflowStressCurvePoint = {
      date: row.date,
      portfolioValue: round(value, 2),
      cumulativeReturnPercent: round((value / input.initialCapital - 1) * 100),
      drawdownPercent: round((value / peak - 1) * 100),
      weights: Object.fromEntries(BUCKETS.map((bucket) => [bucket, round(weights[bucket])])) as LookthroughWeights,
      stageId: stage.stageId,
    }
    curve.push(point)

    const next = rows[index + 1]
    if (!next) continue
    const weeklyBoundary = isoWeekKey(next.date) !== isoWeekKey(row.date)
    if (weeklyBoundary) weeklyCheckCount += 1
    const reviewEvents = reviewsByObservationIndex.get(index) || []
    const registeredReview = reviewEvents[0] || null
    if (controls?.requireRegisteredReviewForBuys && !registeredReview) continue
    if (!controls?.requireRegisteredReviewForBuys && !weeklyBoundary && !registeredReview) continue

    const eligibleUnderweightBuckets = INVESTED_BUCKETS.filter((bucket) => evaluateStrictUnderweightDrift({
      currentWeightPercent: weights[bucket],
      targetWeightPercent: stage.targetWeights[bucket],
      thresholdPercentagePoints: input.workflow.driftThresholdPercentagePoints,
    }).triggered)
    const maximumDrift = round(Math.max(...BUCKETS.map((bucket) => Math.abs(weights[bucket] - stage.targetWeights[bucket]))), 8)
    if (eligibleUnderweightBuckets.length === 0) continue

    const policy = input.workflow.priceAwarePolicy || DEFAULT_PRICE_AWARE_POLICY
    const priceSignals = input.workflow.mode === 'price_aware'
      ? RISK_BUCKETS.map((bucket) => sharedPriceSignal(rows, bucket, index, policy))
      : []
    const drawdownGate = input.workflow.mode === 'price_aware'
      ? evaluatePortfolioDrawdownGate({
        asOfDate: row.date,
        curve: curve.map((item) => ({ date: item.date, portfolioValue: item.portfolioValue })),
        policy,
        curveBasis: 'simulated_workflow_nav',
      })
      : null
    const drawdownMultiplier = drawdownGate?.multiplier ?? 1
    const eligibleRiskBuckets = eligibleUnderweightBuckets.filter((bucket): bucket is 'gold' | 'equity' => bucket === 'gold' || bucket === 'equity')
    const eligibleRiskSignals = priceSignals.filter((signal) => eligibleRiskBuckets.includes(signal.bucket))
    const riskBuyNeeded = eligibleRiskBuckets.length > 0
    const throttleApplied = riskBuyNeeded && (drawdownMultiplier < 1 || eligibleRiskSignals.some((signal) => signal.effectiveMultiplier < 1))
    const freezeApplied = riskBuyNeeded && (drawdownMultiplier === 0 || eligibleRiskSignals.some((signal) => signal.effectiveMultiplier === 0))
    const blockedByControls: string[] = []
    if (controls?.requireRegisteredReviewForBuys && !registeredReview) blockedByControls.push('registered_review_required')
    if (registeredReview && !weeklyBoundary) blockedByControls.push('review_not_weekly_boundary')
    if (controls && registeredReview?.eventType === 'post_settlement_review') {
      const requiredSettlementIndex = registeredReview.requiresSettlementEventId
        ? settlementIndexByEventId.get(registeredReview.requiresSettlementEventId)
        : latestSettlementIndex
      if (requiredSettlementIndex === undefined || requiredSettlementIndex === null) {
        blockedByControls.push('required_settlement_evidence_missing')
      } else if (index - Math.max(requiredSettlementIndex, latestSettlementIndex ?? requiredSettlementIndex)
        < controls.minimumTradingDaysAfterSettlement) {
        blockedByControls.push('settlement_cooling_off')
      }
    } else if (controls && registeredReview?.eventType === 'stage_review' && latestSettlementIndex !== null
      && index - latestSettlementIndex < controls.minimumTradingDaysAfterSettlement) {
      blockedByControls.push('settlement_cooling_off')
    }
    if (throttleApplied) throttleDecisionCount += 1
    if (freezeApplied) freezeDecisionCount += 1
    if (freezeApplied && !freezeActive) freezeEpisodeCount += 1
    freezeActive = freezeApplied
    const decision: WorkflowStressDecision = {
      decisionDate: row.date,
      executionDate: next.date,
      stageId: stage.stageId,
      maximumAbsoluteDriftPercentagePoints: maximumDrift,
      portfolioDrawdownPercent: point.drawdownPercent,
      portfolioDrawdownMultiplier: drawdownMultiplier,
      priceSignals,
      freezeApplied,
      evidenceLastDate: row.date,
      triggerEventId: registeredReview?.eventId || null,
      eligibleUnderweightBuckets,
      blockedByControls,
      availableCashAboveFloorAtDecision: round(Math.max(
        0,
        cash - value * stage.targetWeights.cash / 100,
      ), 2),
    }
    decisions.push(decision)
    if (blockedByControls.length === 0) pendingDecision = decision
  }

  return {
    workflow: {
      ...input.workflow,
      priceAwarePolicy: input.workflow.priceAwarePolicy || null,
    },
    policyLabel: input.workflow.mode === 'price_aware'
      ? '每周末检查；严格大于偏离阈值；仅用决策日及以前数据；黄金/权益买入受价格和组合回撤系数限制；下一观察日执行'
      : '每周末检查；严格大于偏离阈值；阶段目标全额迁移；下一观察日执行',
    metrics: calculateMetrics({
      curve,
      initialCapital: input.initialCapital,
      turnoverCny,
      totalCostCny,
      weeklyCheckCount,
      rebalanceCount,
      tradeLegCount: trades.length,
      throttleDecisionCount,
      freezeDecisionCount,
      freezeEpisodeCount,
    }),
    curve,
    decisions,
    trades,
    diagnostics: {
      noLookaheadRule: 'decision_uses_observations_on_or_before_decision_date_and_executes_next_available_row',
      initialization: 'initial_weights_on_evaluation_start_date',
      riskThrottleScope: 'gold_and_equity_buys_only',
      sellsArePriceThrottled: false,
      sellsRequireRegisteredReleaseEvent: true,
      buysRequireRegisteredReviewWhenLedgerPresent: true,
      instrumentCapApproximation: 'bucket_level_conservative_proxy',
    },
  }
}

export function runWorkflowStressSuite(input: {
  scenarios: WorkflowStressScenario[]
  baselineWorkflow: WorkflowStressDefinition
  candidateWorkflow: WorkflowStressDefinition
  referenceWorkflows?: WorkflowStressDefinition[]
  initialCapital: number
}): WorkflowStressSuite {
  if (input.baselineWorkflow.mode !== 'stage_only') throw new Error('workflow_stress_baseline_mode_invalid')
  if (input.candidateWorkflow.mode !== 'price_aware') throw new Error('workflow_stress_candidate_mode_invalid')
  const scenarios = input.scenarios.map((scenario): WorkflowStressScenarioResult => {
    const baseline = simulateWorkflowStress({ scenario, workflow: input.baselineWorkflow, initialCapital: input.initialCapital })
    const candidate = simulateWorkflowStress({ scenario, workflow: input.candidateWorkflow, initialCapital: input.initialCapital })
    const references = (input.referenceWorkflows || []).map((workflow) => simulateWorkflowStress({
      scenario,
      workflow,
      initialCapital: input.initialCapital,
    }))
    const annualizedDifference = candidate.metrics.annualizedReturnPercent - baseline.metrics.annualizedReturnPercent
    return {
      scenario: {
        scenarioId: scenario.scenarioId,
        displayName: scenario.displayName,
        dataMode: scenario.dataMode,
        evaluationStartDate: scenario.evaluationStartDate,
        assumptions: scenario.assumptions,
        proxyLimitations: scenario.proxyLimitations,
        firstObservationDate: scenario.rows[0]?.date || '',
        lastObservationDate: scenario.rows.at(-1)?.date || '',
        observations: scenario.rows.length,
      },
      baseline,
      candidate,
      references,
      comparison: {
        annualizedReturnDifferencePercentagePoints: round(annualizedDifference),
        returnSacrificePercentagePoints: round(-annualizedDifference),
        maxDrawdownImprovementPercentagePoints: round(candidate.metrics.maxDrawdownPercent - baseline.metrics.maxDrawdownPercent),
        ulcerImprovement: round(baseline.metrics.ulcerIndex - candidate.metrics.ulcerIndex),
        longestDrawdownImprovementDays: baseline.metrics.longestDrawdownDays - candidate.metrics.longestDrawdownDays,
        turnoverDifferencePercentOfInitialCapital: round(candidate.metrics.turnoverPercentOfInitialCapital - baseline.metrics.turnoverPercentOfInitialCapital),
        candidateFreezeDecisionCount: candidate.metrics.freezeDecisionCount,
        candidateMissedReboundRiskObserved: scenario.scenarioId.includes('rapid_recovery') && annualizedDifference < 0,
      },
    }
  })
  const rapidRecovery = scenarios.find((item) => item.scenario.scenarioId.includes('rapid_recovery'))
  const synchronized = scenarios.find((item) => item.scenario.scenarioId === 'synchronized_stress')
  const drawdownImprovement = synchronized?.comparison.maxDrawdownImprovementPercentagePoints ?? Number.NEGATIVE_INFINITY
  const ulcerImprovementPercent = synchronized && synchronized.baseline.metrics.ulcerIndex > 0
    ? (synchronized.baseline.metrics.ulcerIndex - synchronized.candidate.metrics.ulcerIndex)
      / synchronized.baseline.metrics.ulcerIndex * 100
    : Number.NEGATIVE_INFINITY
  const baselineWorst12 = synchronized?.baseline.metrics.worstRollingReturnPercent.twelveMonths
  const candidateWorst12 = synchronized?.candidate.metrics.worstRollingReturnPercent.twelveMonths
  const worst12MonthImprovement = baselineWorst12 !== null && baselineWorst12 !== undefined
    && candidateWorst12 !== null && candidateWorst12 !== undefined
    ? candidateWorst12 - baselineWorst12
    : Number.NEGATIVE_INFINITY
  const maximumCagrSacrifice = Math.max(...scenarios.map((item) => item.comparison.returnSacrificePercentagePoints))
  const promotionGates = [
    { gate: 'synchronized_max_drawdown_improvement_pp', observed: round(drawdownImprovement), required: '>=2', passed: drawdownImprovement >= 2 },
    { gate: 'synchronized_ulcer_improvement_percent', observed: round(ulcerImprovementPercent), required: '>=10', passed: ulcerImprovementPercent >= 10 },
    { gate: 'synchronized_worst_12m_improvement_pp', observed: round(worst12MonthImprovement), required: '>=2', passed: worst12MonthImprovement >= 2 },
    { gate: 'maximum_scenario_cagr_sacrifice_pp', observed: round(maximumCagrSacrifice), required: '<=1', passed: maximumCagrSacrifice <= 1 },
    { gate: 'rolling_entry_max_drawdown_noninferiority_percent', observed: 0, required: '>=70', passed: false },
    { gate: 'parameter_neighborhood_directional_stability_percent', observed: 0, required: '>=80', passed: false },
    { gate: 'instrument_level_execution_mapping_coverage_percent', observed: 0, required: '=100', passed: false },
  ]
  return {
    schemaVersion: 'portfolio.workflow_stress_evaluation.v2',
    researchBoundary: {
      mode: 'historical_and_deterministic_scenario_research',
      isForecast: false,
      allowedUse: ['RESEARCH', 'COMPARE', 'POLICY_CALIBRATION'],
      prohibitedUse: ['FUTURE_RETURN_CLAIM', 'AUTO_TRADE', 'ORDER_CREATE'],
      warning: '确定性压力路径用于揭示机制脆弱性，不代表发生概率、价格目标或未来收益预测。历史代理回放也不等于具体基金费后业绩。',
    },
    parameterContract: {
      decisionFrequency: 'weekly_last_available_observation',
      executionTiming: 'next_available_observation',
      driftComparison: 'strictly_greater_than',
      baselineWorkflowId: input.baselineWorkflow.workflowId,
      candidateWorkflowId: input.candidateWorkflow.workflowId,
      referenceWorkflowIds: (input.referenceWorkflows || []).map((workflow) => workflow.workflowId),
      candidatePriceAwarePolicy: input.candidateWorkflow.priceAwarePolicy || null,
      multiplierCombination: 'price_times_portfolio_drawdown',
      sellAuthorization: 'registered_release_event_only',
      buyAuthorization: 'registered_review_event_when_event_ledger_present',
    },
    scenarios,
    aggregate: {
      scenarioCount: scenarios.length,
      drawdownImprovedScenarioCount: scenarios.filter((item) => item.comparison.maxDrawdownImprovementPercentagePoints > 0).length,
      ulcerImprovedScenarioCount: scenarios.filter((item) => item.comparison.ulcerImprovement > 0).length,
      annualizedReturnReducedScenarioCount: scenarios.filter((item) => item.comparison.returnSacrificePercentagePoints > 0).length,
      candidateFreezeDecisionCount: scenarios.reduce((sum, item) => sum + item.candidate.metrics.freezeDecisionCount, 0),
      worstCandidateMaxDrawdownPercent: round(Math.min(...scenarios.map((item) => item.candidate.metrics.maxDrawdownPercent))),
      worstBaselineMaxDrawdownPercent: round(Math.min(...scenarios.map((item) => item.baseline.metrics.maxDrawdownPercent))),
      rapidRecoveryOpportunityCostPercentagePoints: rapidRecovery?.comparison.returnSacrificePercentagePoints ?? null,
    },
    promotionAssessment: {
      status: promotionGates.every((gate) => gate.passed)
        ? 'ELIGIBLE_FOR_MANUAL_REVIEW'
        : 'CANDIDATE_NOT_APPROVED',
      gates: promotionGates,
      automaticTradingAllowed: false,
    },
  }
}

type DeterministicScenarioProfile = {
  scenarioId: string
  displayName: string
  baseAnnualReturns: Record<LookthroughBucket, number>
  cycleAmplitude: Partial<Record<Exclude<LookthroughBucket, 'cash'>, number>>
  shock?: {
    startOffset: number
    duration: number
    cumulativeReturns: Partial<Record<Exclude<LookthroughBucket, 'cash'>, number>>
  }
  recovery?: {
    startOffset: number
    duration: number
    cumulativeReturns: Partial<Record<Exclude<LookthroughBucket, 'cash'>, number>>
  }
  assumptions: string[]
}

const DETERMINISTIC_PROFILES: DeterministicScenarioProfile[] = [
  {
    scenarioId: 'trend_up',
    displayName: '温和趋势上涨',
    baseAnnualReturns: { cash: 0.01, gold: 0.08, bond: 0.03, equity: 0.1 },
    cycleAmplitude: { gold: 0.002, bond: 0.0005, equity: 0.0025 },
    assumptions: ['三类资产保持正收益趋势并有低幅周期波动', '用于观察价格节流在顺风期的收益牺牲'],
  },
  {
    scenarioId: 'range_bound',
    displayName: '宽幅震荡',
    baseAnnualReturns: { cash: 0.01, gold: 0.01, bond: 0.02, equity: 0.01 },
    cycleAmplitude: { gold: 0.009, bond: 0.001, equity: 0.012 },
    assumptions: ['黄金与权益以约42和63个交易日周期反复震荡', '不赋予方向性择时优势'],
  },
  {
    scenarioId: 'single_asset_equity_crash',
    displayName: '权益单资产崩跌',
    baseAnnualReturns: { cash: 0.01, gold: 0.05, bond: 0.03, equity: 0.04 },
    cycleAmplitude: { gold: 0.002, bond: 0.0005, equity: 0.003 },
    shock: { startOffset: 120, duration: 84, cumulativeReturns: { equity: -0.45 } },
    recovery: { startOffset: 204, duration: 252, cumulativeReturns: { equity: 0.2 } },
    assumptions: ['权益在84个交易日内额外下跌45%', '随后一年仅部分修复20%'],
  },
  {
    scenarioId: 'single_asset_gold_crash',
    displayName: '黄金单资产崩跌',
    baseAnnualReturns: { cash: 0.01, gold: 0.03, bond: 0.03, equity: 0.06 },
    cycleAmplitude: { gold: 0.003, bond: 0.0005, equity: 0.002 },
    shock: { startOffset: 120, duration: 84, cumulativeReturns: { gold: -0.4 } },
    recovery: { startOffset: 204, duration: 252, cumulativeReturns: { gold: 0.15 } },
    assumptions: ['黄金在84个交易日内额外下跌40%', '权益与债券未同步崩跌，黄金随后仅部分修复15%'],
  },
  {
    scenarioId: 'synchronized_stress',
    displayName: '黄金、权益、债券同步压力',
    baseAnnualReturns: { cash: 0.01, gold: 0.02, bond: 0.02, equity: 0.04 },
    cycleAmplitude: { gold: 0.002, bond: 0.0007, equity: 0.003 },
    shock: { startOffset: 120, duration: 126, cumulativeReturns: { gold: -0.25, bond: -0.15, equity: -0.45 } },
    recovery: { startOffset: 246, duration: 252, cumulativeReturns: { gold: 0.1, bond: 0.05, equity: 0.2 } },
    assumptions: ['126个交易日内黄金-25%、债券-15%、权益-45%的额外同步冲击', '随后一年仅部分恢复'],
  },
  {
    scenarioId: 'correlation_spike',
    displayName: '相关性骤升',
    baseAnnualReturns: { cash: 0.01, gold: 0.03, bond: 0.02, equity: 0.05 },
    cycleAmplitude: { gold: 0.001, bond: 0.0004, equity: 0.0015 },
    shock: { startOffset: 160, duration: 42, cumulativeReturns: { gold: -0.2, bond: -0.12, equity: -0.3 } },
    assumptions: ['42个交易日内所有非现金资产同向快速下跌', '用于检验相关性上升时四桶分散失效'],
  },
  {
    scenarioId: 'rapid_recovery_missed_rebound',
    displayName: '急跌后快速反弹',
    baseAnnualReturns: { cash: 0.01, gold: 0.03, bond: 0.02, equity: 0.05 },
    cycleAmplitude: { gold: 0.001, bond: 0.0004, equity: 0.0015 },
    shock: { startOffset: 160, duration: 21, cumulativeReturns: { gold: -0.2, bond: -0.05, equity: -0.35 } },
    recovery: { startOffset: 181, duration: 42, cumulativeReturns: { gold: 0.25, bond: 0.04, equity: 0.55 } },
    assumptions: ['21个交易日快速下跌后在42个交易日内完全或超额修复', '专门量化趋势确认和恢复滞后导致的错过反弹成本'],
  },
]

function weekdayDates(startDate: string, count: number) {
  const output: string[] = []
  const value = new Date(`${startDate}T00:00:00Z`)
  while (output.length < count) {
    const day = value.getUTCDay()
    if (day !== 0 && day !== 6) output.push(value.toISOString().slice(0, 10))
    value.setUTCDate(value.getUTCDate() + 1)
  }
  return output
}

function phaseLogReturn(profile: DeterministicScenarioProfile, bucket: Exclude<LookthroughBucket, 'cash'>, evaluationOffset: number) {
  let value = Math.log1p(profile.baseAnnualReturns[bucket]) / TRADING_DAYS_PER_YEAR
  const amplitude = profile.cycleAmplitude[bucket] || 0
  const period = bucket === 'equity' ? 63 : bucket === 'gold' ? 42 : 84
  value += amplitude * Math.sin((evaluationOffset * Math.PI * 2) / period)
  if (profile.shock && evaluationOffset >= profile.shock.startOffset && evaluationOffset < profile.shock.startOffset + profile.shock.duration) {
    const cumulative = profile.shock.cumulativeReturns[bucket]
    if (cumulative !== undefined) value += Math.log1p(cumulative) / profile.shock.duration
  }
  if (profile.recovery && evaluationOffset >= profile.recovery.startOffset && evaluationOffset < profile.recovery.startOffset + profile.recovery.duration) {
    const cumulative = profile.recovery.cumulativeReturns[bucket]
    if (cumulative !== undefined) value += Math.log1p(cumulative) / profile.recovery.duration
  }
  return value
}

export function buildDeterministicWorkflowStressScenarios(input: {
  startDate?: string
  warmupTradingDays?: number
  evaluationTradingDays?: number
} = {}): WorkflowStressScenario[] {
  const warmup = input.warmupTradingDays ?? 260
  const evaluation = input.evaluationTradingDays ?? 756
  const dates = weekdayDates(input.startDate || '2000-01-03', warmup + evaluation)
  return DETERMINISTIC_PROFILES.map((profile) => {
    const prices: Record<LookthroughBucket, number> = { cash: 100, gold: 100, bond: 100, equity: 100 }
    const rows = dates.map((date, index): LookthroughDailyRow => {
      if (index > 0) {
        prices.cash *= Math.exp(Math.log1p(profile.baseAnnualReturns.cash) / TRADING_DAYS_PER_YEAR)
        const evaluationOffset = index - warmup
        for (const bucket of INVESTED_BUCKETS) {
          const warmupReturn = Math.log1p(profile.baseAnnualReturns[bucket]) / TRADING_DAYS_PER_YEAR
            + (profile.cycleAmplitude[bucket] || 0) * Math.sin((index * Math.PI * 2) / (bucket === 'equity' ? 63 : bucket === 'gold' ? 42 : 84))
          prices[bucket] *= Math.exp(index < warmup ? warmupReturn : phaseLogReturn(profile, bucket, evaluationOffset))
        }
      }
      return {
        date,
        cash: round(prices.cash, 8),
        gold: round(prices.gold, 8),
        bond: round(prices.bond, 8),
        equity: round(prices.equity, 8),
      }
    })
    return {
      scenarioId: profile.scenarioId,
      displayName: profile.displayName,
      dataMode: 'deterministic_hypothetical_stress',
      evaluationStartDate: dates[warmup],
      rows,
      assumptions: profile.assumptions,
      proxyLimitations: [
        '路径为确定性机制压力测试，不含发生概率，也不是未来价格预测。',
        '四桶指数未映射具体基金费率、申赎限制、跟踪误差或份额锁定。',
        '周期扰动只为避免零波动退化，不代表估计的真实波动分布。',
      ],
    }
  })
}

export function buildConservativeMigrationStages(evaluationDates: string[]): WorkflowStage[] {
  if (evaluationDates.length < 431) throw new Error('workflow_stress_stage_dates_insufficient')
  const definitions: Array<{ stageId: string; offset: number; weights: LookthroughWeights }> = [
    { stageId: 'S0', offset: 0, weights: { cash: 10, gold: 15, bond: 47.5, equity: 27.5 } },
    { stageId: 'S1', offset: 22, weights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 } },
    { stageId: 'S2', offset: 65, weights: { cash: 10, gold: 22.5, bond: 37.5, equity: 30 } },
    { stageId: 'S3', offset: 180, weights: { cash: 10, gold: 25, bond: 35, equity: 30 } },
    { stageId: 'S4', offset: 300, weights: { cash: 10, gold: 27.5, bond: 32.5, equity: 30 } },
    { stageId: 'S5', offset: 430, weights: { cash: 10, gold: 30, bond: 30, equity: 30 } },
  ]
  return definitions.map((item) => ({
    stageId: item.stageId,
    effectiveDate: evaluationDates[item.offset],
    targetWeights: item.weights,
  }))
}

export function buildConservativeWorkflowLedgerEvents(
  evaluationDates: string[],
  releaseTotalPercents: number[] = [1.725, 7.637, 3.312, 12.741, 15.211],
): WorkflowLedgerEvent[] {
  if (evaluationDates.length < 431) throw new Error('workflow_stress_event_dates_insufficient')
  if (releaseTotalPercents.length !== 5
    || releaseTotalPercents.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('workflow_stress_release_percentages_invalid')
  }
  const mixedBondWeight = 0.925782
  const weeklyBoundaryDate = (offset: number) => {
    const boundedOffset = Math.min(evaluationDates.length - 2, Math.max(0, offset))
    const week = isoWeekKey(evaluationDates[boundedOffset])
    let index = boundedOffset
    while (index + 1 < evaluationDates.length && isoWeekKey(evaluationDates[index + 1]) === week) index += 1
    return evaluationDates[Math.min(index, evaluationDates.length - 2)]
  }
  const releases = [
    { eventId: 'R0_OPEN_BALANCE', offset: 0, totalPercent: releaseTotalPercents[0] },
    { eventId: 'R1_009725_BATCH_1', offset: 22, totalPercent: releaseTotalPercents[1] },
    { eventId: 'R2_009725_BATCH_2', offset: 43, totalPercent: releaseTotalPercents[2] },
    { eventId: 'R3_009725_BATCH_3', offset: 65, totalPercent: releaseTotalPercents[3] },
    { eventId: 'R4_013785_ALL', offset: 130, totalPercent: releaseTotalPercents[4] },
  ]
  const reviews = [
    { eventId: 'V1_POST_SETTLEMENT', offset: 30, eventType: 'post_settlement_review' as const, requiresSettlementEventId: 'R1_009725_BATCH_1' },
    { eventId: 'V2_POST_SETTLEMENT', offset: 51, eventType: 'post_settlement_review' as const, requiresSettlementEventId: 'R2_009725_BATCH_2' },
    { eventId: 'V3_POST_SETTLEMENT', offset: 73, eventType: 'post_settlement_review' as const, requiresSettlementEventId: 'R3_009725_BATCH_3' },
    { eventId: 'V4_POST_SETTLEMENT', offset: 138, eventType: 'post_settlement_review' as const, requiresSettlementEventId: 'R4_013785_ALL' },
    { eventId: 'V5_STAGE_REVIEW', offset: 180, eventType: 'stage_review' as const },
    { eventId: 'V6_STAGE_REVIEW', offset: 300, eventType: 'stage_review' as const },
    { eventId: 'V7_STAGE_REVIEW', offset: 430, eventType: 'stage_review' as const },
  ]
  return [
    ...releases.map((item): WorkflowLedgerEvent => ({
      eventId: item.eventId,
      eventType: 'release',
      effectiveDate: evaluationDates[item.offset],
      settlementTradingDays: 3,
      sourcePercentOfInitialCapital: {
        bond: round(item.totalPercent * mixedBondWeight, 6),
        equity: round(item.totalPercent * (1 - mixedBondWeight), 6),
      },
    })),
    ...reviews.map((item): WorkflowLedgerEvent => ({
      eventId: item.eventId,
      eventType: item.eventType,
      effectiveDate: weeklyBoundaryDate(item.offset),
      ...('requiresSettlementEventId' in item ? { requiresSettlementEventId: item.requiresSettlementEventId } : {}),
    })),
  ].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate))
}

export type ConservativeWorkflowStressSet = {
  baselineWorkflow: WorkflowStressDefinition
  candidateWorkflow: WorkflowStressDefinition
  referenceWorkflows: WorkflowStressDefinition[]
}

export function buildConservativeWorkflowStressSet(input: {
  evaluationDates: string[]
  currentWeights?: LookthroughWeights
  driftThresholdPercentagePoints?: number
  feeRate?: number
  slippageRate?: number
  priceAwarePolicy?: PriceAwarePolicy
  releaseTotalPercents?: number[]
}): ConservativeWorkflowStressSet {
  const currentWeights: LookthroughWeights = input.currentWeights
    || { cash: 8.3902, gold: 14.9812, bond: 50.2798, equity: 26.3488 }
  const s0Weights: LookthroughWeights = { cash: 10, gold: 15, bond: 47.5, equity: 27.5 }
  const terminalWeights: LookthroughWeights = { cash: 10, gold: 30, bond: 30, equity: 30 }
  const stages = buildConservativeMigrationStages(input.evaluationDates)
  const events = buildConservativeWorkflowLedgerEvents(input.evaluationDates, input.releaseTotalPercents)
  const shared = {
    initialWeights: currentWeights,
    stages,
    driftThresholdPercentagePoints: input.driftThresholdPercentagePoints ?? 3,
    feeRate: input.feeRate ?? 0.0003,
    slippageRate: input.slippageRate ?? 0.0005,
    events,
    executionControls: DEFAULT_WORKFLOW_EXECUTION_CONTROLS,
  }
  const reference = (workflowId: string, displayName: string, weights: LookthroughWeights): WorkflowStressDefinition => ({
    workflowId,
    displayName,
    mode: 'stage_only',
    initialWeights: weights,
    stages: [{ stageId: 'STATIC', effectiveDate: input.evaluationDates[0], targetWeights: weights }],
    driftThresholdPercentagePoints: shared.driftThresholdPercentagePoints,
    feeRate: shared.feeRate,
    slippageRate: shared.slippageRate,
    events: [],
    executionControls: DEFAULT_WORKFLOW_EXECUTION_CONTROLS,
  })
  return {
    baselineWorkflow: {
      workflowId: 'conservative_staged_baseline',
      displayName: '当前分阶段迁移工作流',
      mode: 'stage_only',
      ...shared,
    },
    candidateWorkflow: {
      workflowId: 'conservative_staged_price_aware_candidate',
      displayName: '价格感知分阶段候选工作流',
      mode: 'price_aware',
      ...shared,
      priceAwarePolicy: input.priceAwarePolicy || DEFAULT_PRICE_AWARE_POLICY,
    },
    referenceWorkflows: [
      reference('current_lookthrough_static', '当前穿透8.3902/14.9812/50.2798/26.3488', currentWeights),
      reference('current_s0_static', '当前S0 10/15/47.5/27.5', s0Weights),
      reference('terminal_10_30_30_30_static', '终局10/30/30/30', terminalWeights),
    ],
  }
}
