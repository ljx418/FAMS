export type LookthroughBucket = 'cash' | 'gold' | 'bond' | 'equity'

export type LookthroughWeights = Record<LookthroughBucket, number>

export type LookthroughDailyRow = {
  date: string
  cash: number
  gold: number
  bond: number
  equity: number
}

export type LookthroughStrategyDefinition = {
  strategyId: string
  displayName: string
  role: 'current' | 'target' | 'comparator'
  weights: LookthroughWeights
  sourceRef: string
}

export type LookthroughCostModel = {
  feeRate: number
  slippageRate: number
  label: string
}

export type LookthroughCurvePoint = {
  date: string
  portfolioValue: number
  cumulativeReturnPercent: number
  drawdownPercent: number
}

export type LookthroughWeightPoint = {
  date: string
  weights: LookthroughWeights
}

export type LookthroughMetrics = {
  initialCapital: number
  endingValue: number
  actualPnlCny: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  volatilityPercent: number
  sharpe: number | null
  sortino: number | null
  calmar: number | null
  averageDrawdownPercent: number
  longestRecoveryDays: number
  totalCostCny: number
  turnoverCny: number
  turnoverPercentOfInitialCapital: number
  weeklyCheckCount: number
  rebalanceCount: number
  tradeLegCount: number
}

export type LookthroughAnnualReturn = {
  year: number
  startDate: string
  endDate: string
  returnPercent: number
}

export type LookthroughDrawdownEpisode = {
  peakDate: string
  troughDate: string
  recoveryDate: string | null
  drawdownPercent: number
  daysToTrough: number
  recoveryDays: number | null
  totalDays: number | null
}

export type LookthroughAssetAttribution = {
  bucket: LookthroughBucket
  grossPnlCny: number
  contributionPercentOfInitialCapital: number
  shareOfTotalPnlPercent: number
  endingMarketValue: number
  endingWeightPercent: number
}

export type LookthroughRebalanceEvent = {
  decisionDate: string
  executionDate: string
  maximumAbsoluteDriftPercentagePoints: number
  turnoverCny: number
  costCny: number
}

export type LookthroughPositionSlice = {
  bucket: LookthroughBucket
  startTargetWeightPercent: number
  endingWeightPercent: number
  minimumObservedWeightPercent: number
  maximumObservedWeightPercent: number
  proxyTotalReturnPercent: number
}

export type LookthroughStrategySimulation = {
  strategy: LookthroughStrategyDefinition
  policyLabel: string
  metrics: LookthroughMetrics
  curve: LookthroughCurvePoint[]
  monthlyCurve: LookthroughCurvePoint[]
  monthlyWeights: LookthroughWeightPoint[]
  rebalances: LookthroughRebalanceEvent[]
  positionSlices: LookthroughPositionSlice[]
  annualReturns: LookthroughAnnualReturn[]
  drawdownEpisodes: LookthroughDrawdownEpisode[]
  assetAttribution: LookthroughAssetAttribution[]
}

export type EntrySensitivityHorizon = 1 | 3 | 5 | 10 | 15 | 20

export type EntrySensitivitySample = {
  entryDate: string
  endDate: string
  holdingYears: EntrySensitivityHorizon
  endingValue: number
  actualPnlCny: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
}

export type EntrySensitivitySummary = {
  horizonYears: EntrySensitivityHorizon
  sampleCount: number
  nonOverlappingSampleCount: number
  annualizedReturnPercent: {
    minimum: number
    p10: number
    p25: number
    median: number
    p75: number
    p90: number
    maximum: number
  }
  positiveTotalReturnRatePercent: number
  maxDrawdownPercent: {
    median: number
    worst: number
  }
  worstEntry: { date: string; annualizedReturnPercent: number; maxDrawdownPercent: number }
  bestEntry: { date: string; annualizedReturnPercent: number; maxDrawdownPercent: number }
  samples: EntrySensitivitySample[]
}

const BUCKETS: LookthroughBucket[] = ['cash', 'gold', 'bond', 'equity']
const CASH_ANNUAL_RATE = 0.01

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export type LookthroughPromotionGate = {
  gate: string
  observed: number | null
  required: string
  unit: 'percentage_points' | 'percent'
  passed: boolean
}

export function assessLookthroughPromotionGates(input: {
  baseline: {
    annualizedReturnPercent: number
    maxDrawdownPercent: number
    ulcerIndex: number
    worstTwelveMonthReturnPercent: number | null
  }
  candidate: {
    annualizedReturnPercent: number
    maxDrawdownPercent: number
    ulcerIndex: number
    worstTwelveMonthReturnPercent: number | null
  }
  rollingEntryDrawdownImprovements: number[]
  parameterCandidateMaxDrawdowns: number[]
}): LookthroughPromotionGate[] {
  const drawdownImprovement = input.candidate.maxDrawdownPercent - input.baseline.maxDrawdownPercent
  const ulcerImprovementPercent = input.baseline.ulcerIndex > 0
    ? (input.baseline.ulcerIndex - input.candidate.ulcerIndex) / input.baseline.ulcerIndex * 100
    : null
  const worstTwelveMonthImprovement = input.baseline.worstTwelveMonthReturnPercent != null
    && input.candidate.worstTwelveMonthReturnPercent != null
    ? input.candidate.worstTwelveMonthReturnPercent - input.baseline.worstTwelveMonthReturnPercent
    : null
  const returnSacrifice = input.baseline.annualizedReturnPercent - input.candidate.annualizedReturnPercent
  const rollingEntryNoninferiority = input.rollingEntryDrawdownImprovements.length
    ? input.rollingEntryDrawdownImprovements.filter((value) => value >= 0).length / input.rollingEntryDrawdownImprovements.length * 100
    : null
  const parameterDirectionalStability = input.parameterCandidateMaxDrawdowns.length
    ? input.parameterCandidateMaxDrawdowns.filter((value) => value - input.baseline.maxDrawdownPercent >= 0).length / input.parameterCandidateMaxDrawdowns.length * 100
    : null
  const gate = (
    name: string,
    observed: number | null,
    required: string,
    unit: LookthroughPromotionGate['unit'],
    predicate: (value: number) => boolean,
  ): LookthroughPromotionGate => ({
    gate: name,
    observed: observed == null || !Number.isFinite(observed) ? null : round(observed),
    required,
    unit,
    passed: observed != null && Number.isFinite(observed) && predicate(observed),
  })
  return [
    gate('common_sample_max_drawdown_improvement_pp', drawdownImprovement, '>=2', 'percentage_points', (value) => value >= 2),
    gate('common_sample_ulcer_improvement_percent', ulcerImprovementPercent, '>=10', 'percent', (value) => value >= 10),
    gate('common_sample_worst_12m_improvement_pp', worstTwelveMonthImprovement, '>=2', 'percentage_points', (value) => value >= 2),
    gate('common_sample_cagr_sacrifice_pp', returnSacrifice, '<=1', 'percentage_points', (value) => value <= 1),
    gate('rolling_entry_drawdown_noninferiority_percent', rollingEntryNoninferiority, '>=70', 'percent', (value) => value >= 70),
    gate('parameter_neighborhood_directional_stability_percent', parameterDirectionalStability, '>=80', 'percent', (value) => value >= 80),
  ]
}

const elapsedDays = (start: string, end: string) => Math.max(
  1,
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

const monthEndPoints = <T extends { date: string }>(curve: T[]) => {
  const byMonth = new Map<string, T>()
  for (const point of curve) byMonth.set(point.date.slice(0, 7), point)
  return [...byMonth.values()]
}

const entryAndMonthEndPoints = <T extends { date: string }>(curve: T[]) => {
  if (curve.length === 0) return []
  const monthly = monthEndPoints(curve)
  return monthly[0]?.date === curve[0].date ? monthly : [curve[0], ...monthly]
}

const percentile = (values: number[], fraction: number) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const position = (sorted.length - 1) * fraction
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

export function validateLookthroughWeights(weights: LookthroughWeights) {
  const values = BUCKETS.map((bucket) => Number(weights[bucket]))
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
    throw new Error('lookthrough_strategy_weight_invalid')
  }
  const total = values.reduce((sum, value) => sum + value, 0)
  if (Math.abs(total - 100) > 0.0001) throw new Error(`lookthrough_strategy_weight_total_invalid:${round(total, 6)}`)
}

function calculateMetrics(input: {
  curve: LookthroughCurvePoint[]
  initialCapital: number
  totalCostCny: number
  turnoverCny: number
  weeklyCheckCount: number
  rebalanceCount: number
  tradeLegCount: number
}): LookthroughMetrics {
  const { curve, initialCapital } = input
  const endingValue = curve.at(-1)?.portfolioValue || initialCapital
  const days = curve.length > 1 ? elapsedDays(curve[0].date, curve.at(-1)!.date) : 1
  const totalReturn = endingValue / initialCapital - 1
  const annualized = (1 + totalReturn) ** (365.2425 / days) - 1
  const returns = curve.slice(1).map((point, index) => point.portfolioValue / curve[index].portfolioValue - 1)
  const mean = returns.reduce((sum, value) => sum + value, 0) / Math.max(1, returns.length)
  const variance = returns.length > 1
    ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
    : 0
  const volatility = Math.sqrt(variance) * Math.sqrt(252)
  const dailyRiskFree = (1 + CASH_ANNUAL_RATE) ** (1 / 252) - 1
  const sharpe = volatility > 0 ? ((mean - dailyRiskFree) * 252) / volatility : null
  const downside = returns.filter((value) => value < dailyRiskFree)
  const downsideDeviation = downside.length > 0
    ? Math.sqrt(downside.reduce((sum, value) => sum + (value - dailyRiskFree) ** 2, 0) / downside.length) * Math.sqrt(252)
    : 0
  const sortino = downsideDeviation > 0 ? ((mean - dailyRiskFree) * 252) / downsideDeviation : null
  const maxDrawdown = Math.min(0, ...curve.map((point) => point.drawdownPercent))
  const calmar = maxDrawdown < 0 ? annualized / Math.abs(maxDrawdown / 100) : null
  const averageDrawdown = curve.reduce((sum, point) => sum + Math.min(0, point.drawdownPercent), 0) / Math.max(1, curve.length)
  let activePeakDate = curve[0]?.date || ''
  let longestRecoveryDays = 0
  for (const point of curve) {
    if (point.drawdownPercent >= -0.0001) activePeakDate = point.date
    else longestRecoveryDays = Math.max(longestRecoveryDays, elapsedDays(activePeakDate, point.date))
  }
  return {
    initialCapital: round(initialCapital, 2),
    endingValue: round(endingValue, 2),
    actualPnlCny: round(endingValue - initialCapital, 2),
    totalReturnPercent: round(totalReturn * 100),
    annualizedReturnPercent: round(annualized * 100),
    maxDrawdownPercent: round(maxDrawdown),
    volatilityPercent: round(volatility * 100),
    sharpe: sharpe === null ? null : round(sharpe),
    sortino: sortino === null ? null : round(sortino),
    calmar: calmar === null ? null : round(calmar),
    averageDrawdownPercent: round(averageDrawdown),
    longestRecoveryDays,
    totalCostCny: round(input.totalCostCny, 2),
    turnoverCny: round(input.turnoverCny, 2),
    turnoverPercentOfInitialCapital: round(input.turnoverCny / initialCapital * 100),
    weeklyCheckCount: input.weeklyCheckCount,
    rebalanceCount: input.rebalanceCount,
    tradeLegCount: input.tradeLegCount,
  }
}

function calculateAnnualReturns(curve: LookthroughCurvePoint[], initialCapital: number): LookthroughAnnualReturn[] {
  const years = new Map<number, LookthroughCurvePoint[]>()
  for (const point of curve) {
    const year = Number(point.date.slice(0, 4))
    const values = years.get(year) || []
    values.push(point)
    years.set(year, values)
  }
  const output: LookthroughAnnualReturn[] = []
  let previousYearEnd = initialCapital
  for (const [year, points] of [...years.entries()].sort((left, right) => left[0] - right[0])) {
    // The first calendar period starts from contributed capital, not from the
    // post-trade NAV. This keeps initial fees/slippage inside the first-year
    // return instead of silently discarding them.
    const startValue = previousYearEnd
    const endValue = points.at(-1)!.portfolioValue
    output.push({
      year,
      startDate: points[0].date,
      endDate: points.at(-1)!.date,
      returnPercent: round(startValue > 0 ? (endValue / startValue - 1) * 100 : 0),
    })
    previousYearEnd = endValue
  }
  return output
}

function calculateDrawdownEpisodes(curve: LookthroughCurvePoint[]): LookthroughDrawdownEpisode[] {
  if (curve.length === 0) return []
  const episodes: LookthroughDrawdownEpisode[] = []
  let peakDate = curve[0].date
  let inDrawdown = false
  let trough = curve[0]
  for (const point of curve) {
    if (point.drawdownPercent < -0.0001) {
      if (!inDrawdown) {
        inDrawdown = true
        trough = point
      }
      if (point.drawdownPercent < trough.drawdownPercent) trough = point
      continue
    }
    if (inDrawdown) {
      episodes.push({
        peakDate,
        troughDate: trough.date,
        recoveryDate: point.date,
        drawdownPercent: trough.drawdownPercent,
        daysToTrough: elapsedDays(peakDate, trough.date),
        recoveryDays: elapsedDays(trough.date, point.date),
        totalDays: elapsedDays(peakDate, point.date),
      })
      inDrawdown = false
    }
    peakDate = point.date
  }
  if (inDrawdown) {
    episodes.push({
      peakDate,
      troughDate: trough.date,
      recoveryDate: null,
      drawdownPercent: trough.drawdownPercent,
      daysToTrough: elapsedDays(peakDate, trough.date),
      recoveryDays: null,
      totalDays: null,
    })
  }
  return episodes.sort((left, right) => left.drawdownPercent - right.drawdownPercent).slice(0, 8)
}

export function simulateLookthroughStrategy(input: {
  strategy: LookthroughStrategyDefinition
  rows: LookthroughDailyRow[]
  initialCapital: number
  driftThresholdPercentagePoints: number
  costModel: LookthroughCostModel
  includeCurve?: boolean
}): LookthroughStrategySimulation {
  validateLookthroughWeights(input.strategy.weights)
  if (input.rows.length < 2) throw new Error('lookthrough_backtest_rows_insufficient')
  const rows = input.rows
  const holdings: Record<Exclude<LookthroughBucket, 'cash'>, number> = { gold: 0, bond: 0, equity: 0 }
  let cash = input.initialCapital
  let peak = input.initialCapital
  let totalCost = 0
  let totalTurnover = 0
  let weeklyCheckCount = 0
  let tradeLegCount = 0
  const curve: LookthroughCurvePoint[] = []
  const weightCurve: LookthroughWeightPoint[] = []
  const rebalances: LookthroughRebalanceEvent[] = []
  const bucketPnl: Record<LookthroughBucket, number> = { cash: 0, gold: 0, bond: 0, equity: 0 }
  const extrema = Object.fromEntries(BUCKETS.map((bucket) => [bucket, { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }])) as Record<LookthroughBucket, { min: number; max: number }>
  let pendingDecision: { date: string; maximumDrift: number } | null = null

  const marketValue = (row: LookthroughDailyRow) => (
    cash + holdings.gold * row.gold + holdings.bond * row.bond + holdings.equity * row.equity
  )

  const weightsAt = (row: LookthroughDailyRow) => {
    const total = marketValue(row)
    return {
      cash: total > 0 ? cash / total * 100 : 0,
      gold: total > 0 ? holdings.gold * row.gold / total * 100 : 0,
      bond: total > 0 ? holdings.bond * row.bond / total * 100 : 0,
      equity: total > 0 ? holdings.equity * row.equity / total * 100 : 0,
    } satisfies LookthroughWeights
  }

  const rebalance = (row: LookthroughDailyRow, decisionDate: string, maximumDrift: number, initial = false) => {
    const totalBefore = marketValue(row)
    let eventTurnover = 0
    let eventCost = 0

    for (const bucket of ['gold', 'bond', 'equity'] as const) {
      const currentValue = holdings[bucket] * row[bucket]
      const targetValue = totalBefore * input.strategy.weights[bucket] / 100
      if (currentValue <= targetValue + 0.005) continue
      const rawNotional = currentValue - targetValue
      const executionPrice = row[bucket] * (1 - input.costModel.slippageRate)
      const quantity = rawNotional / row[bucket]
      const gross = quantity * executionPrice
      const fee = gross * input.costModel.feeRate
      const slippage = quantity * (row[bucket] - executionPrice)
      holdings[bucket] -= quantity
      cash += gross - fee
      eventTurnover += rawNotional
      eventCost += fee + slippage
      tradeLegCount += 1
    }

    for (const bucket of ['gold', 'bond', 'equity'] as const) {
      const currentValue = holdings[bucket] * row[bucket]
      const targetValue = totalBefore * input.strategy.weights[bucket] / 100
      if (currentValue >= targetValue - 0.005) continue
      const executionPrice = row[bucket] * (1 + input.costModel.slippageRate)
      const desiredNotional = targetValue - currentValue
      const affordableNotional = Math.max(0, cash / Math.max(1 + input.costModel.feeRate + input.costModel.slippageRate, 1))
      const rawNotional = Math.min(desiredNotional, affordableNotional)
      if (rawNotional <= 0.005) continue
      const quantity = rawNotional / executionPrice
      const gross = quantity * executionPrice
      const fee = gross * input.costModel.feeRate
      const slippage = quantity * (executionPrice - row[bucket])
      holdings[bucket] += quantity
      cash -= gross + fee
      eventTurnover += rawNotional
      eventCost += fee + slippage
      tradeLegCount += 1
    }

    totalTurnover += eventTurnover
    totalCost += eventCost
    if (!initial) {
      rebalances.push({
        decisionDate,
        executionDate: row.date,
        maximumAbsoluteDriftPercentagePoints: round(maximumDrift),
        turnoverCny: round(eventTurnover, 2),
        costCny: round(eventCost, 2),
      })
    }
  }

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (index > 0) {
      const previous = rows[index - 1]
      const cashBeforeInterest = cash
      cash *= row.cash / previous.cash
      bucketPnl.cash += cash - cashBeforeInterest
      bucketPnl.gold += holdings.gold * (row.gold - previous.gold)
      bucketPnl.bond += holdings.bond * (row.bond - previous.bond)
      bucketPnl.equity += holdings.equity * (row.equity - previous.equity)
    }
    if (index === 0) {
      rebalance(row, row.date, 0, true)
    } else if (pendingDecision) {
      rebalance(row, pendingDecision.date, pendingDecision.maximumDrift)
      pendingDecision = null
    }

    const value = marketValue(row)
    peak = Math.max(peak, value)
    const point: LookthroughCurvePoint = {
      date: row.date,
      portfolioValue: round(value, 2),
      cumulativeReturnPercent: round((value / input.initialCapital - 1) * 100),
      drawdownPercent: round((value / peak - 1) * 100),
    }
    curve.push(point)
    const weights = weightsAt(row)
    weightCurve.push({
      date: row.date,
      weights: Object.fromEntries(BUCKETS.map((bucket) => [bucket, round(weights[bucket])])) as LookthroughWeights,
    })
    for (const bucket of BUCKETS) {
      extrema[bucket].min = Math.min(extrema[bucket].min, weights[bucket])
      extrema[bucket].max = Math.max(extrema[bucket].max, weights[bucket])
    }

    const next = rows[index + 1]
    if (!next || isoWeekKey(next.date) === isoWeekKey(row.date)) continue
    weeklyCheckCount += 1
    // Normalize floating-point noise before enforcing the contractual strict
    // boundary. A mathematically exact 3pp drift must not become 3.00000000001
    // and trigger a rebalance.
    const maximumDrift = round(
      Math.max(...BUCKETS.map((bucket) => Math.abs(weights[bucket] - input.strategy.weights[bucket]))),
      8,
    )
    if (maximumDrift > input.driftThresholdPercentagePoints) pendingDecision = { date: row.date, maximumDrift }
  }

  const endingWeights = weightsAt(rows.at(-1)!)
  const positionSlices = BUCKETS.map((bucket): LookthroughPositionSlice => ({
    bucket,
    startTargetWeightPercent: round(input.strategy.weights[bucket]),
    endingWeightPercent: round(endingWeights[bucket]),
    minimumObservedWeightPercent: round(extrema[bucket].min),
    maximumObservedWeightPercent: round(extrema[bucket].max),
    proxyTotalReturnPercent: round((rows.at(-1)![bucket] / rows[0][bucket] - 1) * 100),
  }))
  const metrics = calculateMetrics({
    curve,
    initialCapital: input.initialCapital,
    totalCostCny: totalCost,
    turnoverCny: totalTurnover,
    weeklyCheckCount,
    rebalanceCount: rebalances.length,
    tradeLegCount,
  })
  const lastRow = rows.at(-1)!
  const endingValue = marketValue(lastRow)
  const endingValues: Record<LookthroughBucket, number> = {
    cash,
    gold: holdings.gold * lastRow.gold,
    bond: holdings.bond * lastRow.bond,
    equity: holdings.equity * lastRow.equity,
  }
  const assetAttribution = BUCKETS.map((bucket): LookthroughAssetAttribution => ({
    bucket,
    grossPnlCny: round(bucketPnl[bucket], 2),
    contributionPercentOfInitialCapital: round(bucketPnl[bucket] / input.initialCapital * 100),
    shareOfTotalPnlPercent: round(Math.abs(metrics.actualPnlCny) > 0.0001 ? bucketPnl[bucket] / metrics.actualPnlCny * 100 : 0),
    endingMarketValue: round(endingValues[bucket], 2),
    endingWeightPercent: round(endingValue > 0 ? endingValues[bucket] / endingValue * 100 : 0),
  }))
  const visibleCurve = input.includeCurve === false ? [] : curve
  return {
    strategy: input.strategy,
    policyLabel: `每周末检查；任一资产桶绝对偏离严格大于${input.driftThresholdPercentagePoints}个百分点；下一共同交易日收盘恢复目标`,
    metrics,
    curve: visibleCurve,
    monthlyCurve: input.includeCurve === false ? [] : entryAndMonthEndPoints(curve),
    monthlyWeights: input.includeCurve === false ? [] : entryAndMonthEndPoints(weightCurve),
    rebalances,
    positionSlices,
    annualReturns: calculateAnnualReturns(curve, input.initialCapital),
    drawdownEpisodes: calculateDrawdownEpisodes(curve),
    assetAttribution,
  }
}

const shiftYears = (value: string, years: number) => {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCFullYear(date.getUTCFullYear() + years)
  return date.toISOString().slice(0, 10)
}

function findLastIndexOnOrBefore(rows: LookthroughDailyRow[], target: string) {
  let low = 0
  let high = rows.length - 1
  let answer = -1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (rows[middle].date <= target) {
      answer = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return answer
}

export function calculateEntrySensitivity(input: {
  strategy: LookthroughStrategyDefinition
  rows: LookthroughDailyRow[]
  initialCapital: number
  driftThresholdPercentagePoints: number
  costModel: LookthroughCostModel
  horizonYears: EntrySensitivityHorizon
}): EntrySensitivitySummary {
  const monthStarts: number[] = []
  let previousMonth = ''
  for (let index = 0; index < input.rows.length; index += 1) {
    const month = input.rows[index].date.slice(0, 7)
    if (month !== previousMonth) monthStarts.push(index)
    previousMonth = month
  }
  const samples: EntrySensitivitySample[] = []
  for (const startIndex of monthStarts) {
    const start = input.rows[startIndex].date
    const targetEnd = shiftYears(start, input.horizonYears)
    const endIndex = findLastIndexOnOrBefore(input.rows, targetEnd)
    if (endIndex <= startIndex) continue
    const actualEnd = input.rows[endIndex].date
    if (elapsedDays(actualEnd, targetEnd) > 10) continue
    const simulation = simulateLookthroughStrategy({
      strategy: input.strategy,
      rows: input.rows.slice(startIndex, endIndex + 1),
      initialCapital: input.initialCapital,
      driftThresholdPercentagePoints: input.driftThresholdPercentagePoints,
      costModel: input.costModel,
      includeCurve: false,
    })
    samples.push({
      entryDate: start,
      endDate: actualEnd,
      holdingYears: input.horizonYears,
      endingValue: simulation.metrics.endingValue,
      actualPnlCny: simulation.metrics.actualPnlCny,
      annualizedReturnPercent: simulation.metrics.annualizedReturnPercent,
      totalReturnPercent: simulation.metrics.totalReturnPercent,
      maxDrawdownPercent: simulation.metrics.maxDrawdownPercent,
    })
  }
  if (samples.length === 0) throw new Error(`entry_sensitivity_samples_missing:${input.horizonYears}`)
  const annualized = samples.map((sample) => sample.annualizedReturnPercent)
  const drawdowns = samples.map((sample) => sample.maxDrawdownPercent)
  const ordered = [...samples].sort((left, right) => left.annualizedReturnPercent - right.annualizedReturnPercent)
  const worst = ordered[0]
  const best = ordered.at(-1)!
  return {
    horizonYears: input.horizonYears,
    sampleCount: samples.length,
    annualizedReturnPercent: {
      minimum: round(Math.min(...annualized)),
      p10: round(percentile(annualized, 0.1)),
      p25: round(percentile(annualized, 0.25)),
      median: round(percentile(annualized, 0.5)),
      p75: round(percentile(annualized, 0.75)),
      p90: round(percentile(annualized, 0.9)),
      maximum: round(Math.max(...annualized)),
    },
    positiveTotalReturnRatePercent: round(samples.filter((sample) => sample.totalReturnPercent > 0).length / samples.length * 100),
    maxDrawdownPercent: {
      median: round(percentile(drawdowns, 0.5)),
      worst: round(Math.min(...drawdowns)),
    },
    nonOverlappingSampleCount: Math.max(1, Math.floor(elapsedDays(input.rows[0].date, input.rows.at(-1)!.date) / 365.2425 / input.horizonYears)),
    worstEntry: { date: worst.entryDate, annualizedReturnPercent: worst.annualizedReturnPercent, maxDrawdownPercent: worst.maxDrawdownPercent },
    bestEntry: { date: best.entryDate, annualizedReturnPercent: best.annualizedReturnPercent, maxDrawdownPercent: best.maxDrawdownPercent },
    samples,
  }
}
