export type PriceAwareRiskBucket = 'gold' | 'equity'
export type PriceAwarePriceState = 'stable' | 'mixed' | 'falling' | 'blocked'
export type PortfolioDrawdownState = 'normal' | 'caution' | 'defensive' | 'frozen'

export type PricePoint = { date: string; value: number }
export type PortfolioValuePoint = { date: string; portfolioValue: number }
export type PortfolioCurveBasis = 'actual_cashflow_adjusted_account_nav' | 'simulated_workflow_nav' | 'historical_proxy_replay'

export type PortfolioPriceAwarePolicy = {
  minimumWeeklyObservations: number
  shortMovingAverageWeeks: number
  longMovingAverageWeeks: number
  shortSlopeLookbackWeeks: number
  peakLookbackWeeks: number
  realizedVolatilityWeeks: number
  volatilityRankLookbackWeeks: number
  volatilityCautionPercentile: number
  volatilityFreezePercentile: number
  fallingDrawdownPercent: number
  freezeDrawdownPercent: number
  mixedMultiplier: number
  fallingMultiplier: number
  recoveryConfirmationChecks: number
  drawdownCautionPercent: number
  drawdownDefensivePercent: number
  drawdownFreezePercent: number
}

export const DEFAULT_PORTFOLIO_PRICE_AWARE_POLICY: PortfolioPriceAwarePolicy = {
  minimumWeeklyObservations: 52,
  shortMovingAverageWeeks: 13,
  longMovingAverageWeeks: 40,
  shortSlopeLookbackWeeks: 4,
  peakLookbackWeeks: 52,
  realizedVolatilityWeeks: 20,
  volatilityRankLookbackWeeks: 156,
  volatilityCautionPercentile: 0.8,
  volatilityFreezePercentile: 0.95,
  fallingDrawdownPercent: -12,
  freezeDrawdownPercent: -20,
  mixedMultiplier: 0.5,
  fallingMultiplier: 0.25,
  recoveryConfirmationChecks: 2,
  drawdownCautionPercent: -5,
  drawdownDefensivePercent: -10,
  drawdownFreezePercent: -15,
}

export function assertNoFutureObservations(asOfDate: string, observationDates: string[]) {
  if (observationDates.some((date) => date > asOfDate)) {
    throw new Error('portfolio_price_evidence_future_observation_detected')
  }
}

const PRICE_STATE_RANK: Record<PriceAwarePriceState, number> = {
  blocked: 0,
  falling: 1,
  mixed: 2,
  stable: 3,
}
const PRICE_STATE_BY_RANK: PriceAwarePriceState[] = ['blocked', 'falling', 'mixed', 'stable']
const DRAWDOWN_STATE_RANK: Record<PortfolioDrawdownState, number> = {
  frozen: 0,
  defensive: 1,
  caution: 2,
  normal: 3,
}
const DRAWDOWN_STATE_BY_RANK: PortfolioDrawdownState[] = ['frozen', 'defensive', 'caution', 'normal']

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const dayDiff = (start: string, end: string) => Math.floor(
  (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
)

const isoWeekKey = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7)
  return `${date.getUTCFullYear()}-${String(week).padStart(2, '0')}`
}

const toWeeklyPoints = <T extends { date: string }>(points: T[]) => {
  const byWeek = new Map<string, T>()
  for (const point of [...points].sort((left, right) => left.date.localeCompare(right.date))) {
    byWeek.set(isoWeekKey(point.date), point)
  }
  return [...byWeek.values()]
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

const movingAverage = (values: number[], endIndex: number, length: number) => (
  endIndex + 1 < length ? null : average(values.slice(endIndex - length + 1, endIndex + 1))
)

const rollingVolatility = (values: number[], endIndex: number, length: number) => {
  if (endIndex < length) return null
  const returns = values.slice(endIndex - length, endIndex + 1).slice(1).map((value, index) => value / values[endIndex - length + index] - 1)
  if (returns.some((value) => !Number.isFinite(value))) return null
  const mean = average(returns)
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, returns.length - 1)
  return Math.sqrt(variance) * Math.sqrt(52)
}

const volatilityPercentile = (
  values: number[],
  endIndex: number,
  current: number,
  policy: PortfolioPriceAwarePolicy,
) => {
  const history: number[] = []
  const start = Math.max(
    policy.realizedVolatilityWeeks,
    endIndex - policy.volatilityRankLookbackWeeks + 1,
  )
  for (let index = start; index <= endIndex; index += 1) {
    const value = rollingVolatility(values, index, policy.realizedVolatilityWeeks)
    if (value !== null) history.push(value)
  }
  if (history.length === 0) return null
  const lower = history.filter((value) => value < current).length
  const equal = history.filter((value) => Math.abs(value - current) <= 1e-12).length
  return (lower + equal / 2) / history.length
}

type RawPriceState = {
  state: PriceAwarePriceState
  price: number
  ma13: number | null
  ma40: number | null
  ma13Slope4Weeks: number | null
  drawdownFrom52WeekHighPercent: number | null
  realizedVolatility20WeekPercent: number | null
  volatilityPercentile: number | null
}

const rawPriceStateAt = (
  points: PricePoint[],
  index: number,
  policy: PortfolioPriceAwarePolicy,
): RawPriceState => {
  const values = points.map((point) => point.value)
  const price = values[index]
  const ma13 = movingAverage(values, index, policy.shortMovingAverageWeeks)
  const ma40 = movingAverage(values, index, policy.longMovingAverageWeeks)
  const priorMa13 = movingAverage(
    values,
    index - policy.shortSlopeLookbackWeeks,
    policy.shortMovingAverageWeeks,
  )
  const volatility = rollingVolatility(values, index, policy.realizedVolatilityWeeks)
  const percentile = volatility === null ? null : volatilityPercentile(values, index, volatility, policy)
  const trailing52 = index + 1 < policy.peakLookbackWeeks
    ? []
    : values.slice(index - policy.peakLookbackWeeks + 1, index + 1)
  const peak = trailing52.length > 0 ? Math.max(...trailing52) : null
  const drawdown = peak && peak > 0 ? (price / peak - 1) * 100 : null
  const incomplete = [ma13, ma40, priorMa13, volatility, percentile, drawdown].some((value) => value === null || !Number.isFinite(value))
  const slope = ma13 === null || priorMa13 === null ? null : ma13 - priorMa13
  const state: PriceAwarePriceState = incomplete
    ? 'blocked'
    : Number(drawdown) <= policy.freezeDrawdownPercent || Number(percentile) >= policy.volatilityFreezePercentile
      ? 'blocked'
      : price < Number(ma40) && Number(drawdown) <= policy.fallingDrawdownPercent
        ? 'falling'
        : price >= Number(ma40) && Number(slope) >= 0 && Number(percentile) < policy.volatilityCautionPercentile
          ? 'stable'
          : 'mixed'
  return {
    state,
    price: round(price, 6),
    ma13: ma13 === null ? null : round(ma13, 6),
    ma40: ma40 === null ? null : round(ma40, 6),
    ma13Slope4Weeks: slope === null ? null : round(slope, 6),
    drawdownFrom52WeekHighPercent: drawdown === null ? null : round(drawdown),
    realizedVolatility20WeekPercent: volatility === null ? null : round(volatility * 100),
    volatilityPercentile: percentile === null ? null : round(percentile, 6),
  }
}

const applyPriceRecoveryHysteresis = (
  points: PricePoint[],
  policy: PortfolioPriceAwarePolicy,
) => {
  let effectiveState: PriceAwarePriceState = 'blocked'
  let confirmationChecks = 0
  let latest = rawPriceStateAt(points, 0, policy)
  for (let index = 0; index < points.length; index += 1) {
    latest = rawPriceStateAt(points, index, policy)
    const rawRank: number = PRICE_STATE_RANK[latest.state]
    const effectiveRank: number = PRICE_STATE_RANK[effectiveState]
    if (rawRank <= effectiveRank) {
      effectiveState = latest.state
      confirmationChecks = 0
      continue
    }
    const recoveryConfirmedThisWeek = latest.ma13 !== null
      && latest.ma13Slope4Weeks !== null
      && latest.price >= latest.ma13
      && latest.ma13Slope4Weeks >= 0
    confirmationChecks = recoveryConfirmedThisWeek ? confirmationChecks + 1 : 0
    if (confirmationChecks >= policy.recoveryConfirmationChecks) {
      effectiveState = PRICE_STATE_BY_RANK[Math.min(rawRank, effectiveRank + 1)]
      confirmationChecks = 0
    }
  }
  return { latest, effectiveState, confirmationChecks }
}

export function evaluatePriceGate(input: {
  bucket: PriceAwareRiskBucket
  asOfDate: string
  points: PricePoint[]
  mappingQualified: boolean
  policy?: PortfolioPriceAwarePolicy
}) {
  const policy = input.policy || DEFAULT_PORTFOLIO_PRICE_AWARE_POLICY
  const blockingCodes: string[] = []
  if (!input.mappingQualified) blockingCodes.push('price_proxy_mapping_unqualified')
  if (input.points.some((point) => point.date > input.asOfDate)) blockingCodes.push('future_price_observation_detected')
  if (input.points.some((point) => !Number.isFinite(point.value) || point.value <= 0)) blockingCodes.push('price_observation_invalid')
  const eligible = input.points.filter((point) => point.date <= input.asOfDate && Number.isFinite(point.value) && point.value > 0)
  const weekly = toWeeklyPoints(eligible)
  const evidenceLastDate = weekly.at(-1)?.date || null
  const evidenceAgeDays = evidenceLastDate ? dayDiff(evidenceLastDate, input.asOfDate) : null
  if (weekly.length < policy.minimumWeeklyObservations) blockingCodes.push('price_series_insufficient')
  if (evidenceAgeDays === null) blockingCodes.push('price_series_missing')
  else if (evidenceAgeDays < 0) blockingCodes.push('future_price_observation_detected')
  else if (evidenceAgeDays > 7) blockingCodes.push('price_series_stale')
  if (blockingCodes.length > 0) {
    return {
      bucket: input.bucket,
      inputStatus: evidenceLastDate ? 'blocked' as const : 'missing' as const,
      state: 'blocked' as const,
      rawState: 'blocked' as const,
      multiplier: 0,
      evidenceLastDate,
      evidenceAgeDays,
      weeklyObservationCount: weekly.length,
      indicators: null,
      recoveryConfirmationChecks: 0,
      blockingCodes: [...new Set(blockingCodes)],
      reasons: ['风险桶价格证据缺失、过期、不合格或包含未来观察，按失败关闭规则冻结新增。'],
    }
  }
  const recovery = applyPriceRecoveryHysteresis(weekly, policy)
  const multiplier = recovery.effectiveState === 'stable'
    ? 1
    : recovery.effectiveState === 'mixed'
      ? policy.mixedMultiplier
      : recovery.effectiveState === 'falling'
        ? policy.fallingMultiplier
        : 0
  const reasons = [
    `原始价格状态为${recovery.latest.state}；恢复滞后后的有效状态为${recovery.effectiveState}。`,
    ...(recovery.latest.state !== recovery.effectiveState ? ['恢复门禁限制每次周检最多上调一级，且要求连续两个周检确认。'] : []),
  ]
  return {
    bucket: input.bucket,
    inputStatus: 'ready' as const,
    state: recovery.effectiveState,
    rawState: recovery.latest.state,
    multiplier,
    evidenceLastDate,
    evidenceAgeDays,
    weeklyObservationCount: weekly.length,
    indicators: recovery.latest,
    recoveryConfirmationChecks: recovery.confirmationChecks,
    blockingCodes: [] as string[],
    reasons,
  }
}

const rawDrawdownState = (
  drawdownPercent: number,
  policy: PortfolioPriceAwarePolicy,
): PortfolioDrawdownState => drawdownPercent > policy.drawdownCautionPercent
  ? 'normal'
  : drawdownPercent > policy.drawdownDefensivePercent
    ? 'caution'
    : drawdownPercent > policy.drawdownFreezePercent
      ? 'defensive'
      : 'frozen'

export function evaluatePortfolioDrawdownGate(input: {
  asOfDate: string
  curve: PortfolioValuePoint[]
  policy?: PortfolioPriceAwarePolicy
  curveBasis?: PortfolioCurveBasis
}) {
  const policy = input.policy || DEFAULT_PORTFOLIO_PRICE_AWARE_POLICY
  const curveBasis = input.curveBasis || 'actual_cashflow_adjusted_account_nav'
  const blockingCodes: string[] = []
  if (input.curve.some((point) => point.date > input.asOfDate)) blockingCodes.push('future_portfolio_observation_detected')
  if (input.curve.some((point) => !Number.isFinite(point.portfolioValue) || point.portfolioValue <= 0)) blockingCodes.push('portfolio_curve_invalid')
  const eligible = input.curve.filter((point) => point.date <= input.asOfDate && Number.isFinite(point.portfolioValue) && point.portfolioValue > 0)
  const weekly = toWeeklyPoints(eligible)
  const evidenceLastDate = weekly.at(-1)?.date || null
  const evidenceAgeDays = evidenceLastDate ? dayDiff(evidenceLastDate, input.asOfDate) : null
  if (weekly.length < 2) blockingCodes.push('portfolio_curve_or_high_watermark_missing')
  if (evidenceAgeDays === null) blockingCodes.push('portfolio_curve_missing')
  else if (evidenceAgeDays > 7) blockingCodes.push('portfolio_curve_stale')
  if (blockingCodes.length > 0) {
    return {
      inputStatus: evidenceLastDate ? 'blocked' as const : 'missing' as const,
      state: 'frozen' as const,
      rawState: 'frozen' as const,
      multiplier: 0,
      drawdownPercent: null,
      highWatermarkDate: null,
      evidenceLastDate,
      evidenceAgeDays,
      recoveryConfirmationChecks: 0,
      curveBasis,
      executionQualified: false,
      blockingCodes: [...new Set(blockingCodes)],
      reasons: ['同一穿透口径的组合净值或高水位证据不可用，冻结新增风险资产。'],
    }
  }
  let peak = 0
  let highWatermarkDate = weekly[0].date
  let effectiveState: PortfolioDrawdownState = 'normal'
  let confirmationChecks = 0
  let drawdownPercent = 0
  let latestRawState: PortfolioDrawdownState = 'normal'
  for (const point of weekly) {
    if (point.portfolioValue >= peak) {
      peak = point.portfolioValue
      highWatermarkDate = point.date
    }
    drawdownPercent = peak > 0 ? (point.portfolioValue / peak - 1) * 100 : 0
    latestRawState = rawDrawdownState(drawdownPercent, policy)
    const rawRank: number = DRAWDOWN_STATE_RANK[latestRawState]
    const effectiveRank: number = DRAWDOWN_STATE_RANK[effectiveState]
    if (rawRank <= effectiveRank) {
      effectiveState = latestRawState
      confirmationChecks = 0
      continue
    }
    confirmationChecks += 1
    if (confirmationChecks >= policy.recoveryConfirmationChecks) {
      effectiveState = DRAWDOWN_STATE_BY_RANK[Math.min(rawRank, effectiveRank + 1)]
      confirmationChecks = 0
    }
  }
  const multiplier = effectiveState === 'normal' ? 1 : effectiveState === 'caution' ? 0.5 : effectiveState === 'defensive' ? 0.25 : 0
  return {
    inputStatus: 'ready' as const,
    state: effectiveState,
    rawState: latestRawState,
    multiplier,
    drawdownPercent: round(drawdownPercent),
    highWatermarkDate,
    evidenceLastDate,
    evidenceAgeDays,
    recoveryConfirmationChecks: confirmationChecks,
    curveBasis,
    executionQualified: curveBasis === 'actual_cashflow_adjusted_account_nav',
    blockingCodes: [] as string[],
    reasons: [
      `当前组合回撤${round(drawdownPercent)}%，原始状态${latestRawState}，恢复滞后后的有效状态${effectiveState}。`,
      ...(latestRawState !== effectiveState ? ['组合回撤恢复要求连续两个周检确认，且每次最多上调一级。'] : []),
    ],
  }
}

export function applyPriceAwareAmount(input: {
  baseApprovedAmount: number
  priceMultiplier: number
  portfolioDrawdownMultiplier: number
}) {
  const values = [input.baseApprovedAmount, input.priceMultiplier, input.portfolioDrawdownMultiplier]
  if (values.some((value) => !Number.isFinite(value))
    || input.baseApprovedAmount < 0
    || input.priceMultiplier < 0
    || input.priceMultiplier > 1
    || input.portfolioDrawdownMultiplier < 0
    || input.portfolioDrawdownMultiplier > 1) {
    throw new Error('price_aware_execution_multiplier_invalid')
  }
  const finalApprovedAmount = Math.floor((input.baseApprovedAmount * input.priceMultiplier * input.portfolioDrawdownMultiplier + Number.EPSILON) * 100) / 100
  if (finalApprovedAmount > input.baseApprovedAmount) throw new Error('price_aware_execution_amount_escalation_detected')
  return {
    baseApprovedAmount: round(input.baseApprovedAmount, 2),
    priceMultiplier: input.priceMultiplier,
    portfolioDrawdownMultiplier: input.portfolioDrawdownMultiplier,
    finalApprovedAmount,
    withheldAmount: round(input.baseApprovedAmount - finalApprovedAmount, 2),
  }
}

export function evaluateStrictUnderweightDrift(input: {
  currentWeightPercent: number
  targetWeightPercent: number
  thresholdPercentagePoints: number
}) {
  if (![input.currentWeightPercent, input.targetWeightPercent, input.thresholdPercentagePoints].every(Number.isFinite)
    || input.thresholdPercentagePoints < 0) {
    throw new Error('price_aware_drift_threshold_invalid')
  }
  const gapPercentagePoints = input.targetWeightPercent - input.currentWeightPercent
  return {
    gapPercentagePoints: round(gapPercentagePoints),
    triggered: gapPercentagePoints > input.thresholdPercentagePoints,
  }
}

export function nextWeeklyReviewCandidate(asOfDate: string) {
  const date = new Date(`${asOfDate}T00:00:00Z`)
  do date.setUTCDate(date.getUTCDate() + 1)
  while (date.getUTCDay() !== 5)
  return date.toISOString().slice(0, 10)
}
