import { createHash, randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { prisma } from '../../db/prisma.js'
import { getTextWithCurlOnly } from '../../utils/httpJson.js'
import { getTencentIndexHistory, type StockHistoryData } from '../../utils/stockUtils.js'
import { ensureUser } from '../../utils/user.js'
import { ALIPAY_ALLOCATION_STRATEGY, ALIPAY_TARGET_INSTRUMENT_PLAN } from '../allocation/alipayAllocationStrategy.js'
import { managedStrategyConfigService } from '../strategy/managedStrategyConfigService.js'
import {
  assessLookthroughPromotionGates,
  calculateEntrySensitivity,
  simulateLookthroughStrategy,
  validateLookthroughWeights,
  type EntrySensitivitySummary,
  type EntrySensitivityHorizon,
  type LookthroughAnnualReturn,
  type LookthroughAssetAttribution,
  type LookthroughCostModel,
  type LookthroughDailyRow,
  type LookthroughMetrics,
  type LookthroughPromotionGate,
  type LookthroughPositionSlice,
  type LookthroughWeightPoint,
  type LookthroughStrategyDefinition,
  type LookthroughWeights,
  type LookthroughCurvePoint,
  type LookthroughRebalanceEvent,
  type LookthroughDrawdownEpisode,
} from './lookthroughLongHorizonEngine.js'
import { PORTFOLIO_BACKTEST_RESEARCH_STANDARD } from './portfolioBacktestResearchStandard.js'
import {
  buildConservativeWorkflowStressSet,
  DEFAULT_PRICE_AWARE_POLICY,
  simulateWorkflowStress,
  type PriceAwarePolicy,
  type WorkflowStressMetrics,
  type WorkflowStressSimulation,
} from './portfolioWorkflowStressEngine.js'

export const LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE = 'portfolio_lookthrough_long_horizon_run'
export const LOOKTHROUGH_LONG_HORIZON_WORKFLOW_KEY = 'portfolio_strategy_backtest_standard'

const BASE_COST: LookthroughCostModel = { feeRate: 0, slippageRate: 0, label: '用户确认免费转换基础场景' }
const STRESS_COST: LookthroughCostModel = { feeRate: 0.0003, slippageRate: 0.0005, label: '单边费率3bp＋滑点5bp压力场景' }
const BUCKETS = ['cash', 'gold', 'bond', 'equity'] as const
const STANDARD_COMPARISON_STRATEGIES: LookthroughStrategyDefinition[] = [
  { strategyId: 'legacy_high_defense_10_15_50_25', displayName: '历史高防御10/15/50/25', role: 'comparator', weights: { cash: 10, gold: 15, bond: 50, equity: 25 }, sourceRef: 'fams://standard-comparator/legacy-high-defense' },
  { strategyId: 'legacy_research_10_25_40_25', displayName: '历史研究10/25/40/25', role: 'comparator', weights: { cash: 10, gold: 25, bond: 40, equity: 25 }, sourceRef: 'fams://standard-comparator/legacy-research' },
  { strategyId: 'permanent_25_25_25_25', displayName: '永久组合25/25/25/25', role: 'comparator', weights: { cash: 25, gold: 25, bond: 25, equity: 25 }, sourceRef: 'fams://standard-comparator/permanent-portfolio' },
  { strategyId: 'all_weather_four_bucket_0_15_55_30', displayName: '四桶全天候0/15/55/30', role: 'comparator', weights: { cash: 0, gold: 15, bond: 55, equity: 30 }, sourceRef: 'fams://standard-comparator/all-weather-four-bucket' },
  { strategyId: 'china_60_40_0_0_40_60', displayName: '中国60/40（债40/股60）', role: 'comparator', weights: { cash: 0, gold: 0, bond: 40, equity: 60 }, sourceRef: 'fams://standard-comparator/china-60-40' },
  { strategyId: 'china_golden_butterfly_0_20_40_40', displayName: '中国黄金蝴蝶0/20/40/40', role: 'comparator', weights: { cash: 0, gold: 20, bond: 40, equity: 40 }, sourceRef: 'fams://standard-comparator/china-golden-butterfly' },
  { strategyId: 'dividend_low_vol_60_40_0_0_40_60', displayName: '红利低波60/40（同中国60/40四桶代理占位）', role: 'comparator', weights: { cash: 0, gold: 0, bond: 40, equity: 60 }, sourceRef: 'fams://standard-comparator/dividend-low-vol-60-40-alias' },
]

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      meta?: { currency?: string; symbol?: string; firstTradeDate?: number }
      timestamp?: number[]
      indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null> }> }
    }>
    error?: unknown
  }
}

type SerializablePayload = {
  encoding: 'gzip+base64'
  checksumAlgorithm?: 'sha256_bytes_v1'
  sha256: string
  uncompressedBytes: number
  compressedBytes: number
  data: string
}

export type LookthroughAdditionalStrategyInput = {
  strategyId: string
  displayName: string
  weights: LookthroughWeights
}

export type LookthroughLongHorizonStrategyResult = {
  strategy: LookthroughStrategyDefinition
  policyLabel: string
  metrics: LookthroughMetrics
  costStressMetrics: LookthroughMetrics
  monthlyCurve: LookthroughCurvePoint[]
  monthlyWeights: LookthroughWeightPoint[]
  rebalances: LookthroughRebalanceEvent[]
  positionSlices: LookthroughPositionSlice[]
  entrySensitivity: EntrySensitivitySummary[]
  annualReturns: LookthroughAnnualReturn[]
  drawdownEpisodes: LookthroughDrawdownEpisode[]
  assetAttribution: LookthroughAssetAttribution[]
  instruments: LookthroughStrategyInstrument[]
}

export type LookthroughStrategyInstrument = {
  symbol: string
  name: string
  bucket: typeof BUCKETS[number] | 'multi'
  role: 'current_holding' | 'target_product' | 'backtest_proxy'
  configuredWeightPercent: number
  marketValue?: number
  exposureVector?: Partial<LookthroughWeights>
  actualSeriesId?: string
  backtestMappings: Array<{ bucket: typeof BUCKETS[number]; exposurePercent: number; seriesId: string }>
  note: string
}

export type LookthroughMarketSeries = {
  seriesId: string
  symbol: string
  name: string
  bucket: typeof BUCKETS[number] | 'multi'
  identity: 'backtest_proxy' | 'actual_product_nav' | 'cash_model'
  participatedInBacktest: boolean
  source: string
  firstDate: string
  lastDate: string
  observations: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  monthlyPoints: Array<{ date: string; close: number; normalized: number }>
  limitation: string
}

export type LookthroughLongHorizonStudy = {
  schemaVersion: 'portfolio.lookthrough_long_horizon.v1' | 'portfolio.lookthrough_long_horizon.v2'
  calculationMode: 'proxy_asset_class_lookthrough'
  historicalFundLookthroughStatus: 'not_claimed_without_point_in_time_fund_exposure_history'
  generatedAt: string
  status: 'completed' | 'blocked'
  userId: string
  accountId: 'alipay'
  researchStandard?: {
    standardId: string
    version: string
    status: 'review'
    intendedUse: readonly string[]
    prohibitedUse: readonly string[]
    evidenceRules: readonly string[]
    validationGates: readonly string[]
    decisionUseTiers: {
      research: string
      manualGuidance: string
      transactionGrade: string
    }
  }
  currentExposureSnapshot: {
    id: string
    asOf: string
    inputHash: string
    policyVersion: string
    accountTotal: number
    dataQualityStatus: 'ready'
  }
  strategyVersions?: {
    current: { id: string; version: number; status: string; configHash: string }
    target: { id: string; version: number; status: string; configHash: string }
  }
  period: {
    requestedYears: number
    requestedStartDate: string
    startDate: string
    endDate: string
    actualYears: number
    coveragePercent: number
    tradingDays: number
  }
  frozenRules: {
    reviewFrequency: 'weekly_last_common_trading_day'
    driftThresholdPercentagePoints: number
    driftComparison: 'strictly_greater_than'
    executionTiming: 'next_common_trading_day_close'
    goldAndFxAlignment: 'latest_strictly_prior_observation_max_7_calendar_days'
    cashAnnualRate: 0.01
    baseCost: LookthroughCostModel
    stressCost: LookthroughCostModel
    entrySensitivityHorizonsYears: EntrySensitivityHorizon[]
    minimumCoveragePercent: 90
  }
  workflowScope: {
    steps: string[]
    included: string[]
    excluded: string[]
  }
  proxyContract: Array<{
    bucket: typeof BUCKETS[number]
    symbol: string
    name: string
    source: string
    authorityRef: string
    limitation: string
  }>
  dataAudit: {
    status: 'passed' | 'blocked'
    sourceHash: string
    items: Array<{
      bucket: typeof BUCKETS[number]
      symbol: string
      firstDate: string
      lastDate: string
      observations: number
      source: string
      status: 'passed' | 'blocked'
    }>
    alignedGoldMaximumLagDays: number
    alignedFxMaximumLagDays: number
    discardedCalendarDays: number
    warnings: string[]
    blockers: string[]
  }
  strategies: LookthroughLongHorizonStrategyResult[]
  workflowComparatorResearch?: {
    schemaVersion: 'portfolio.lookthrough_price_aware_comparator.v1' | 'portfolio.lookthrough_price_aware_comparator.v2'
    comparatorTrack: 'independent_dynamic_workflow'
    strategyId: 'conservative_staged_price_aware_candidate'
    displayName: string
    status: 'CANDIDATE_NOT_APPROVED'
    period: {
      startDate: string
      endDate: string
      tradingDays: number
      requestedStartDate: string
      coveragePercent: number
    }
    initialWeights: LookthroughWeights
    terminalWeights: LookthroughWeights
    baseline: {
      strategyId: 'conservative_staged_baseline'
      displayName: string
      policyLabel: string
      metrics: WorkflowStressMetrics & { actualPnlCny: number }
      monthlyCurve: LookthroughCurvePoint[]
      monthlyWeights: LookthroughWeightPoint[]
    }
    candidate: {
      strategyId: 'conservative_staged_price_aware_candidate'
      displayName: string
      policyLabel: string
      metrics: WorkflowStressMetrics & { actualPnlCny: number }
      costStressMetrics: WorkflowStressMetrics & { actualPnlCny: number }
      monthlyCurve: LookthroughCurvePoint[]
      monthlyWeights: LookthroughWeightPoint[]
      throttleDecisionCount: number
      freezeDecisionCount: number
    }
    comparison: {
      annualizedReturnDifferencePercentagePoints: number
      maxDrawdownImprovementPercentagePoints: number
      ulcerIndexImprovement: number
      returnSacrificePercentagePoints: number
    }
    robustness?: {
      schemaVersion: 'portfolio.lookthrough_price_aware_robustness.v1' | 'portfolio.lookthrough_price_aware_robustness.v2'
      evaluationStatus: 'CANDIDATE_NOT_APPROVED'
      actualCommonSample: {
        requestedStartDate: string
        actualStartDate: string
        endDate: string
        actualYears: number
        requestedYears: number
        coveragePercent: number
        disclosure: string
      }
      rollingEntry: {
        cadence: 'annual_first_common_trading_day'
        horizonsYears: number[]
        samples: Array<{
          entryDate: string
          endDate: string
          horizonYears: number
          baselineAnnualizedReturnPercent: number
          candidateAnnualizedReturnPercent: number
          annualizedReturnDifferencePercentagePoints: number
          baselineMaxDrawdownPercent: number
          candidateMaxDrawdownPercent: number
          maxDrawdownImprovementPercentagePoints: number
        }>
        summaryByHorizon: Array<{
          horizonYears: number
          sampleCount: number
          candidateAnnualizedMedianPercent: number | null
          candidateAnnualizedWorstPercent: number | null
          candidateMaxDrawdownWorstPercent: number | null
          drawdownImprovedSamplePercent: number | null
          annualizedReturnReducedSamplePercent: number | null
        }>
        overlapWarning: string
      }
      parameterNeighborhood: {
        frozenCenter: { driftThresholdPercentagePoints: number; priceAwarePolicy: PriceAwarePolicy }
        variants: Array<{
          variantId: string
          changedParameter: string
          value: number
          annualizedReturnPercent: number
          maxDrawdownPercent: number
          ulcerIndex: number
          throttleDecisionCount: number
          freezeDecisionCount: number
        }>
        annualizedRangePercent: { minimum: number; maximum: number }
        maxDrawdownRangePercent: { minimum: number; maximum: number }
        interpretation: string
      }
      costScenarios: Array<{
        scenarioId: string
        feeRate: number
        slippageRate: number
        baselineAnnualizedReturnPercent: number
        candidateAnnualizedReturnPercent: number
        candidateTotalCostCny: number
        candidateMaxDrawdownPercent: number
      }>
      temporalHoldout: {
        method: 'chronological_70_30_frozen_policy_holdout'
        holdoutStartDate: string
        warmupObservations: number
        baselineMetrics: WorkflowStressMetrics & { actualPnlCny: number }
        candidateMetrics: WorkflowStressMetrics & { actualPnlCny: number }
        interpretation: string
      }
      noLookaheadAudit: {
        status: 'PASSED' | 'FAILED'
        simulationsAudited: number
        decisionsAudited: number
        tradesAudited: number
        evidenceAfterDecisionViolations: number
        sameDayOrPriorExecutionViolations: number
        rule: string
      }
      promotionGates?: LookthroughPromotionGate[]
      promotionBlockers: string[]
      independentReviewStatus: 'PENDING'
    }
    limitations: string[]
  }
  marketSeries?: LookthroughMarketSeries[]
  ranking: {
    byAnnualizedReturn: string[]
    byLowestMaxDrawdown: string[]
  }
  conclusion: {
    headline: string
    currentVersusTarget: string
    limitations: string[]
  }
  executionBoundary: {
    allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE']
    prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE']
    createsExternalOrder: false
  }
  notTradingAdvice: true
}

type PersistedStudyBundle = {
  schemaVersion: 'portfolio.lookthrough_long_horizon.bundle.v2'
  study: LookthroughLongHorizonStudy
  analysisRows: LookthroughDailyRow[]
}

type StudyWithPrivateRows = LookthroughLongHorizonStudy & { __analysisRows?: LookthroughDailyRow[] }

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  try { return value ? JSON.parse(value) as T : fallback } catch { return fallback }
}

const isoDate = (value: Date | number) => new Date(value).toISOString().slice(0, 10)

const dayDiff = (start: string, end: string) => Math.max(
  0,
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000),
)

const shiftYears = (value: string, years: number) => {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCFullYear(date.getUTCFullYear() + years)
  return date.toISOString().slice(0, 10)
}

const sha256 = (value: unknown) => createHash('sha256')
  .update(Buffer.isBuffer(value) ? value : typeof value === 'string' ? value : JSON.stringify(value))
  .digest('hex')

// Compatibility with the first persisted payloads, which hashed Buffer's JSON
// representation. New payloads always hash the uncompressed bytes directly.
const legacyBufferSha256 = (value: Buffer) => createHash('sha256')
  .update(JSON.stringify(value))
  .digest('hex')

function encodeStudy(study: LookthroughLongHorizonStudy): SerializablePayload {
  const analysisRows = (study as StudyWithPrivateRows).__analysisRows || []
  const bundle: PersistedStudyBundle = {
    schemaVersion: 'portfolio.lookthrough_long_horizon.bundle.v2',
    study,
    analysisRows,
  }
  const plain = Buffer.from(JSON.stringify(bundle), 'utf8')
  const compressed = gzipSync(plain, { level: 9 })
  return {
    encoding: 'gzip+base64',
    checksumAlgorithm: 'sha256_bytes_v1',
    sha256: sha256(plain),
    uncompressedBytes: plain.byteLength,
    compressedBytes: compressed.byteLength,
    data: compressed.toString('base64'),
  }
}

function decodeStudyBundle(payload: SerializablePayload): { study: LookthroughLongHorizonStudy; analysisRows: LookthroughDailyRow[] } {
  if (payload?.encoding !== 'gzip+base64' || !payload.data || !payload.sha256) throw new Error('lookthrough_long_horizon_payload_missing')
  const plain = gunzipSync(Buffer.from(payload.data, 'base64'))
  const checksumMatches = sha256(plain) === payload.sha256
    || (!payload.checksumAlgorithm && legacyBufferSha256(plain) === payload.sha256)
  if (!checksumMatches) throw new Error('lookthrough_long_horizon_payload_checksum_mismatch')
  const decoded = JSON.parse(plain.toString('utf8')) as PersistedStudyBundle | LookthroughLongHorizonStudy
  if ('study' in decoded && decoded.schemaVersion === 'portfolio.lookthrough_long_horizon.bundle.v2') {
    return { study: hydratePromotionAssessment(decoded.study), analysisRows: Array.isArray(decoded.analysisRows) ? decoded.analysisRows : [] }
  }
  return { study: hydratePromotionAssessment(decoded as LookthroughLongHorizonStudy), analysisRows: [] }
}

function decodeStudy(payload: SerializablePayload): LookthroughLongHorizonStudy {
  return decodeStudyBundle(payload).study
}

function normalizeWeights(input: LookthroughWeights): LookthroughWeights {
  const total = BUCKETS.reduce((sum, bucket) => sum + Number(input[bucket]), 0)
  if (!Number.isFinite(total) || total <= 0) throw new Error('lookthrough_strategy_weight_total_invalid')
  const normalized = Object.fromEntries(BUCKETS.map((bucket) => [bucket, Number(input[bucket]) / total * 100])) as LookthroughWeights
  const rounded = Object.fromEntries(BUCKETS.map((bucket) => [bucket, round(normalized[bucket], 6)])) as LookthroughWeights
  const difference = 100 - BUCKETS.reduce((sum, bucket) => sum + rounded[bucket], 0)
  rounded.bond = round(rounded.bond + difference, 6)
  validateLookthroughWeights(rounded)
  return rounded
}

function monthlySeries(points: Array<{ date: string; close: number }>) {
  const byMonth = new Map<string, { date: string; close: number }>()
  for (const point of points) byMonth.set(point.date.slice(0, 7), point)
  const sampled = [...byMonth.values()]
  const initial = sampled[0]?.close || 1
  return sampled.map((point) => ({ ...point, normalized: round(point.close / initial * 100, 4) }))
}

function monthEndPoints<T extends { date: string }>(points: T[]): T[] {
  const byMonth = new Map<string, T>()
  for (const point of points) byMonth.set(point.date.slice(0, 7), point)
  return [...byMonth.values()]
}

function entryAndMonthEndPoints<T extends { date: string }>(points: T[]): T[] {
  if (points.length === 0) return []
  const monthly = monthEndPoints(points)
  return monthly[0]?.date === points[0].date ? monthly : [points[0], ...monthly]
}

function withActualPnl(metrics: WorkflowStressMetrics) {
  return {
    ...metrics,
    actualPnlCny: round(metrics.endingValue - metrics.initialCapital, 2),
  }
}

function median(values: number[]) {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

function buildPromotionGates(study: LookthroughLongHorizonStudy): LookthroughPromotionGate[] {
  const research = study.workflowComparatorResearch
  const robustness = research?.robustness
  if (!research || !robustness) return []
  return assessLookthroughPromotionGates({
    baseline: {
      annualizedReturnPercent: research.baseline.metrics.annualizedReturnPercent,
      maxDrawdownPercent: research.baseline.metrics.maxDrawdownPercent,
      ulcerIndex: research.baseline.metrics.ulcerIndex,
      worstTwelveMonthReturnPercent: research.baseline.metrics.worstRollingReturnPercent?.twelveMonths ?? null,
    },
    candidate: {
      annualizedReturnPercent: research.candidate.metrics.annualizedReturnPercent,
      maxDrawdownPercent: research.candidate.metrics.maxDrawdownPercent,
      ulcerIndex: research.candidate.metrics.ulcerIndex,
      worstTwelveMonthReturnPercent: research.candidate.metrics.worstRollingReturnPercent?.twelveMonths ?? null,
    },
    rollingEntryDrawdownImprovements: robustness.rollingEntry.samples.map((item) => item.maxDrawdownImprovementPercentagePoints),
    parameterCandidateMaxDrawdowns: robustness.parameterNeighborhood.variants.map((item) => item.maxDrawdownPercent),
  })
}

function hydratePromotionAssessment(study: LookthroughLongHorizonStudy): LookthroughLongHorizonStudy {
  const robustness = study.workflowComparatorResearch?.robustness
  if (!robustness || robustness.promotionGates?.length) return study
  const promotionGates = buildPromotionGates(study)
  robustness.promotionGates = promotionGates
  robustness.promotionBlockers = [
    ...promotionGates.filter((gate) => !gate.passed).map((gate) => `promotion_gate_failed:${gate.gate}`),
    ...robustness.promotionBlockers,
  ].filter((value, index, values) => values.indexOf(value) === index)
  return study
}

function auditWorkflowNoLookahead(simulations: WorkflowStressSimulation[]) {
  let evidenceAfterDecisionViolations = 0
  let sameDayOrPriorExecutionViolations = 0
  for (const simulation of simulations) {
    for (const decision of simulation.decisions) {
      if (decision.evidenceLastDate > decision.decisionDate) evidenceAfterDecisionViolations += 1
      if (decision.executionDate <= decision.decisionDate) sameDayOrPriorExecutionViolations += 1
      evidenceAfterDecisionViolations += decision.priceSignals.filter((signal) => signal.evidenceLastDate > decision.decisionDate).length
    }
    sameDayOrPriorExecutionViolations += simulation.trades.filter((trade) => trade.executionDate <= trade.decisionDate).length
  }
  return {
    status: evidenceAfterDecisionViolations === 0 && sameDayOrPriorExecutionViolations === 0 ? 'PASSED' as const : 'FAILED' as const,
    simulationsAudited: simulations.length,
    decisionsAudited: simulations.reduce((sum, simulation) => sum + simulation.decisions.length, 0),
    tradesAudited: simulations.reduce((sum, simulation) => sum + simulation.trades.length, 0),
    evidenceAfterDecisionViolations,
    sameDayOrPriorExecutionViolations,
    rule: '所有价格/回撤证据日期必须不晚于决策日，交易只能在下一可用共同交易日或更晚执行。',
  }
}

function describeMarketSeries(input: Omit<LookthroughMarketSeries, 'firstDate' | 'lastDate' | 'observations' | 'totalReturnPercent' | 'annualizedReturnPercent' | 'maxDrawdownPercent' | 'monthlyPoints'> & { points: Array<{ date: string; close: number }> }): LookthroughMarketSeries {
  const points = input.points.filter((point) => Number.isFinite(point.close) && point.close > 0).sort((left, right) => left.date.localeCompare(right.date))
  if (points.length === 0) throw new Error(`lookthrough_market_series_empty:${input.seriesId}`)
  const first = points[0]
  const last = points.at(-1)!
  const totalReturn = last.close / first.close - 1
  const years = Math.max(1 / 365.2425, dayDiff(first.date, last.date) / 365.2425)
  let peak = first.close
  let maxDrawdown = 0
  for (const point of points) {
    peak = Math.max(peak, point.close)
    maxDrawdown = Math.min(maxDrawdown, point.close / peak - 1)
  }
  return {
    seriesId: input.seriesId,
    symbol: input.symbol,
    name: input.name,
    bucket: input.bucket,
    identity: input.identity,
    participatedInBacktest: input.participatedInBacktest,
    source: input.source,
    firstDate: first.date,
    lastDate: last.date,
    observations: points.length,
    totalReturnPercent: round(totalReturn * 100),
    annualizedReturnPercent: round(((1 + totalReturn) ** (1 / years) - 1) * 100),
    maxDrawdownPercent: round(maxDrawdown * 100),
    monthlyPoints: monthlySeries(points),
    limitation: input.limitation,
  }
}

function normalizeExposureVector(value: unknown, fallbackBucket?: string): Partial<LookthroughWeights> {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const output: Partial<LookthroughWeights> = {}
  for (const bucket of BUCKETS) {
    const raw = Number(source[bucket])
    if (Number.isFinite(raw) && raw > 0) output[bucket] = round(raw <= 1 ? raw * 100 : raw, 4)
  }
  if (Object.keys(output).length === 0 && BUCKETS.includes(fallbackBucket as typeof BUCKETS[number])) {
    output[fallbackBucket as typeof BUCKETS[number]] = 100
  }
  return output
}

async function buildMarketSeries(rows: LookthroughDailyRow[], instrumentSymbols: string[], proxyContract: LookthroughLongHorizonStudy['proxyContract']) {
  const proxySeries = BUCKETS.map((bucket) => {
    const contract = proxyContract.find((item) => item.bucket === bucket)!
    return describeMarketSeries({
      seriesId: `proxy:${bucket}`,
      symbol: contract.symbol,
      name: contract.name,
      bucket,
      identity: bucket === 'cash' ? 'cash_model' : 'backtest_proxy',
      participatedInBacktest: true,
      source: contract.source,
      points: rows.map((row) => ({ date: row.date, close: row[bucket] })),
      limitation: contract.limitation,
    })
  })
  const assets = instrumentSymbols.length > 0 ? await prisma.asset.findMany({
    where: { symbol: { in: [...new Set(instrumentSymbols.filter(Boolean))] } },
    select: {
      symbol: true,
      name: true,
      priceHistory: {
        where: { isValid: true },
        orderBy: { timestamp: 'asc' },
        select: { timestamp: true, closePrice: true, source: true },
      },
    },
  }) : []
  const actualSeries = assets.flatMap((asset) => {
    if (asset.priceHistory.length < 2) return []
    const points = asset.priceHistory.map((point) => ({ date: isoDate(point.timestamp), close: point.closePrice }))
    return [describeMarketSeries({
      seriesId: `actual:${asset.symbol}`,
      symbol: asset.symbol,
      name: asset.name,
      bucket: 'multi',
      identity: 'actual_product_nav',
      participatedInBacktest: false,
      source: [...new Set(asset.priceHistory.map((point) => point.source || 'local_price_history'))].join(', '),
      points,
      limitation: '这是本地数据库中的实际产品净值/价格走势，仅覆盖已采集区间；长期组合回测仍使用同资产桶代理，二者不可混称。',
    })]
  })
  return [...proxySeries, ...actualSeries]
}

function toPriceMap(rows: StockHistoryData[]) {
  return new Map(rows
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(row.close) && row.close > 0)
    .map((row) => [row.date, row.close]))
}

async function getYahooGoldHistory(startDate: string, endDate: string) {
  const period1 = Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000)
  const period2 = Math.floor(Date.parse(`${endDate}T00:00:00Z`) / 1000) + 86_400
  const url = new URL('https://query2.finance.yahoo.com/v8/finance/chart/GC%3DF')
  url.search = new URLSearchParams({ period1: String(period1), period2: String(period2), interval: '1d', events: 'history' }).toString()
  const response = JSON.parse(await fetchTextWithRetry(url.toString(), { Referer: 'https://finance.yahoo.com/' })) as YahooChartResponse
  const result = response.chart?.result?.[0]
  if (!result || response.chart?.error) throw new Error('yahoo_gold_history_missing')
  const closes = result.indicators?.quote?.[0]?.close || []
  const rows = (result.timestamp || []).map((timestamp, index) => ({
    date: isoDate(timestamp * 1000),
    close: Number(closes[index]),
  })).filter((row) => Number.isFinite(row.close) && row.close > 0)
  if (rows.length < 5_000) throw new Error(`yahoo_gold_history_insufficient:${rows.length}`)
  return rows
}

async function getYahooUsdCnyHistory(startDate: string, endDate: string) {
  const period1 = Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000)
  const period2 = Math.floor(Date.parse(`${endDate}T00:00:00Z`) / 1000) + 86_400
  const url = new URL('https://query2.finance.yahoo.com/v8/finance/chart/CNY%3DX')
  url.search = new URLSearchParams({ period1: String(period1), period2: String(period2), interval: '1d', events: 'history' }).toString()
  const response = JSON.parse(await fetchTextWithRetry(url.toString(), { Referer: 'https://finance.yahoo.com/' })) as YahooChartResponse
  const result = response.chart?.result?.[0]
  if (!result || response.chart?.error) throw new Error('yahoo_usdcny_history_missing')
  const closes = result.indicators?.quote?.[0]?.close || []
  const rows = (result.timestamp || []).map((timestamp, index) => ({ date: isoDate(timestamp * 1000), close: Number(closes[index]) }))
    .filter((row) => Number.isFinite(row.close) && row.close > 0)
  if (rows.length < 5_000) throw new Error(`yahoo_usdcny_history_insufficient:${rows.length}`)
  return rows
}

async function fetchTextWithRetry(url: string, extraHeaders: Record<string, string> = {}) {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await getTextWithCurlOnly(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*', ...extraHeaders },
        timeout: 45_000,
      })
    } catch (error) {
      lastError = error
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('long_horizon_http_request_failed')
}

function latestStrictlyPrior(input: Array<{ date: string; close: number }>, dates: string[]) {
  let cursor = 0
  let latest: { date: string; close: number } | null = null
  const aligned = new Map<string, { value: number; sourceDate: string; lagDays: number }>()
  for (const date of dates) {
    while (cursor < input.length && input[cursor].date < date) {
      latest = input[cursor]
      cursor += 1
    }
    if (!latest) continue
    const lagDays = dayDiff(latest.date, date)
    if (lagDays <= 7) aligned.set(date, { value: latest.close, sourceDate: latest.date, lagDays })
  }
  return aligned
}

function validateAdditionalStrategies(input: LookthroughAdditionalStrategyInput[]) {
  if (input.length > 8) throw new Error('lookthrough_additional_strategy_limit_exceeded')
  const ids = new Set<string>()
  return input.map((item): LookthroughStrategyDefinition => {
    const strategyId = String(item.strategyId || '').trim()
    const displayName = String(item.displayName || '').trim()
    if (!/^[a-z0-9][a-z0-9_-]{2,63}$/i.test(strategyId)) throw new Error(`lookthrough_strategy_id_invalid:${strategyId}`)
    if (!displayName || displayName.length > 80) throw new Error(`lookthrough_strategy_name_invalid:${strategyId}`)
    if (ids.has(strategyId)) throw new Error(`lookthrough_strategy_id_duplicate:${strategyId}`)
    ids.add(strategyId)
    const weights = normalizeWeights(item.weights)
    return { strategyId, displayName, role: 'comparator', weights, sourceRef: 'user_supplied_research_comparator' }
  })
}

function studySummary(study: LookthroughLongHorizonStudy) {
  return {
    schemaVersion: 'portfolio.lookthrough_long_horizon.saved_summary.v1',
    calculationMode: study.calculationMode,
    status: study.status,
    generatedAt: study.generatedAt,
    sourceHash: study.dataAudit.sourceHash,
    period: study.period,
    currentExposureSnapshotId: study.currentExposureSnapshot.id,
    strategyVersions: study.strategyVersions || null,
    strategies: study.strategies.map((item) => ({
      strategyId: item.strategy.strategyId,
      displayName: item.strategy.displayName,
      role: item.strategy.role,
      metrics: item.metrics,
    })),
    headline: study.conclusion.headline,
    notTradingAdvice: true,
  }
}

class LookthroughLongHorizonService {
  async run(input: {
    userId?: string
    requestedYears?: number
    requestedStartDate?: string
    driftThresholdPercentagePoints?: number
    additionalStrategies?: LookthroughAdditionalStrategyInput[]
  } = {}): Promise<LookthroughLongHorizonStudy> {
    const userId = input.userId || 'default'
    const requestedYears = Number(input.requestedYears ?? 25)
    const requestedStartDateInput = input.requestedStartDate?.trim() || null
    const driftThresholdPercentagePoints = Number(input.driftThresholdPercentagePoints ?? 3)
    if (!Number.isInteger(requestedYears) || requestedYears < 10 || requestedYears > 30) throw new Error(`lookthrough_requested_years_invalid:${requestedYears}`)
    if (requestedStartDateInput && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedStartDateInput) || Number.isNaN(Date.parse(`${requestedStartDateInput}T00:00:00Z`)))) {
      throw new Error(`lookthrough_requested_start_date_invalid:${requestedStartDateInput}`)
    }
    if (!Number.isFinite(driftThresholdPercentagePoints) || driftThresholdPercentagePoints <= 0 || driftThresholdPercentagePoints > 20) {
      throw new Error(`lookthrough_drift_threshold_invalid:${driftThresholdPercentagePoints}`)
    }
    const additionalStrategies = validateAdditionalStrategies(input.additionalStrategies || [])
    const snapshot = await prisma.portfolioExposureSnapshot.findFirst({
      where: { userId, calculationMode: 'economic_exposure_lookthrough' },
      orderBy: [{ asOf: 'desc' }, { createdAt: 'desc' }],
    })
    if (!snapshot) throw new Error('ready_portfolio_exposure_snapshot_missing')
    const blockers = parseJson<string[]>(snapshot.blockerCodesJson, [])
    const dataQuality = parseJson<{ status?: string; blockers?: string[] }>(snapshot.dataQualityJson, {})
    if (blockers.length > 0 || dataQuality.status !== 'ready') throw new Error(`portfolio_exposure_snapshot_not_ready:${blockers.join('|') || dataQuality.status || 'unknown'}`)
    const effective = parseJson<Record<typeof BUCKETS[number], { ratioPct?: number }>>(snapshot.effectiveExposureJson, {} as Record<typeof BUCKETS[number], { ratioPct?: number }>)
    const currentWeights = normalizeWeights(Object.fromEntries(BUCKETS.map((bucket) => [bucket, Number(effective[bucket]?.ratioPct)])) as LookthroughWeights)
    const targetWeights = normalizeWeights({ ...ALIPAY_ALLOCATION_STRATEGY.weights })

    const provisionalEnd = new Date().toISOString().slice(0, 10)
    const provisionalStart = requestedStartDateInput
      ? shiftYears(requestedStartDateInput, -1)
      : shiftYears(provisionalEnd, -(requestedYears + 1))
    const [equityHistory, bondHistory, goldHistory, fxHistory] = await Promise.all([
      getTencentIndexHistory('000001.SH', 7_500),
      getTencentIndexHistory('000012.SH', 7_500),
      getYahooGoldHistory(provisionalStart, provisionalEnd),
      getYahooUsdCnyHistory(provisionalStart, provisionalEnd),
    ])
    const equityMap = toPriceMap(equityHistory)
    const bondMap = toPriceMap(bondHistory)
    const domesticDates = [...equityMap.keys()].filter((date) => bondMap.has(date)).sort()
    const endDate = domesticDates.at(-1)
    if (!endDate) throw new Error('domestic_proxy_common_dates_missing')
    const requestedStart = requestedStartDateInput || shiftYears(endDate, -requestedYears)
    if (requestedStart >= endDate) throw new Error(`lookthrough_requested_start_date_out_of_range:${requestedStart}/${endDate}`)
    const candidateDates = domesticDates.filter((date) => date >= requestedStart && date <= endDate)
    const alignedGoldUsd = latestStrictlyPrior(goldHistory, candidateDates)
    const alignedFx = latestStrictlyPrior(fxHistory, candidateDates)
    const usableDates = candidateDates.filter((date) => alignedGoldUsd.has(date) && alignedFx.has(date))
    if (usableDates.length < 2) throw new Error('lookthrough_common_proxy_dates_missing')
    const firstDate = usableDates[0]
    const actualYears = dayDiff(firstDate, endDate) / 365.2425
    const requestedSpanYears = dayDiff(requestedStart, endDate) / 365.2425
    const coveragePercent = Math.min(100, actualYears / requestedSpanYears * 100)
    const coverageBlocked = coveragePercent < 90
    const cashStart = Date.parse(`${firstDate}T00:00:00Z`)
    const rows: LookthroughDailyRow[] = usableDates.map((date) => ({
      date,
      cash: (1.01) ** ((Date.parse(`${date}T00:00:00Z`) - cashStart) / 86_400_000 / 365.2425),
      gold: alignedGoldUsd.get(date)!.value * alignedFx.get(date)!.value,
      bond: bondMap.get(date)!,
      equity: equityMap.get(date)!,
    }))
    const sourceHash = sha256(rows.map((row) => [row.date, ...BUCKETS.map((bucket) => round(row[bucket], 8))]))
    const maxGoldLag = Math.max(...usableDates.map((date) => alignedGoldUsd.get(date)!.lagDays))
    const maxFxLag = Math.max(...usableDates.map((date) => alignedFx.get(date)!.lagDays))
    const proxyContract: LookthroughLongHorizonStudy['proxyContract'] = [
      { bucket: 'cash', symbol: 'CNY_FIXED_1PCT', name: '人民币现金模型', source: 'deterministic_model', authorityRef: 'fams://policy/cash-annual-rate-1pct', limitation: '不是余额宝真实历史收益；固定按年化1%复利。' },
      { bucket: 'gold', symbol: 'GC=F×CNY=X', name: '人民币计价COMEX黄金连续合约', source: 'Yahoo chart', authorityRef: 'https://finance.yahoo.com/quote/GC=F/', limitation: '连续合约存在换月影响；美元兑人民币同为研究级免费镜像，使用严格前一日汇率/金价，不等同实际黄金基金费后净值。' },
      { bucket: 'bond', symbol: '000012.SH', name: '上证国债指数', source: 'Tencent public market mirror', authorityRef: 'https://bond.sse.com.cn/market/indexv/indicies/', limitation: '2003年才发布；不含当前偏债基金的信用、主动管理和权益暴露差异。' },
      { bucket: 'equity', symbol: '000001.SH', name: '上证综合指数', source: 'Tencent public market mirror', authorityRef: 'https://www.sse.com.cn/market/sseindex/indexlist/', limitation: '价格指数不完整包含分红，且不等同红利低波/A500/港股科技的风格收益。' },
    ]
    const strategies: LookthroughStrategyDefinition[] = [
      {
        strategyId: 'current_effective_exposure',
        displayName: '当前经济暴露策略',
        role: 'current',
        weights: currentWeights,
        sourceRef: `PortfolioExposureSnapshot:${snapshot.id}`,
      },
      {
        strategyId: 'target_alipay_10_30_30_30',
        displayName: '目标策略10/30/30/30',
        role: 'target',
        weights: targetWeights,
        sourceRef: `${ALIPAY_ALLOCATION_STRATEGY.id}:${ALIPAY_ALLOCATION_STRATEGY.effectiveFrom}/${ALIPAY_ALLOCATION_STRATEGY.effectiveUntil}`,
      },
      ...STANDARD_COMPARISON_STRATEGIES,
      ...additionalStrategies,
    ]
    const ids = new Set<string>()
    for (const strategy of strategies) {
      if (ids.has(strategy.strategyId)) throw new Error(`lookthrough_strategy_id_duplicate:${strategy.strategyId}`)
      ids.add(strategy.strategyId)
    }
    if (coverageBlocked) throw new Error(`lookthrough_history_coverage_insufficient:${round(coveragePercent, 2)}/90`)

    const currentPositionRows = parseJson<Array<Record<string, unknown>>>(snapshot.positionContributionsJson, [])
    const currentInstruments: LookthroughStrategyInstrument[] = currentPositionRows.map((item, index) => {
      const symbol = String(item.symbol || item.assetSymbol || `CURRENT_${index + 1}`)
      const directBucket = String(item.directBucket || item.bucket || '')
      const exposureVector = normalizeExposureVector(item.exposureVector || item.effectiveExposure || item.exposures, directBucket)
      const mappings = BUCKETS.filter((bucket) => Number(exposureVector[bucket] || 0) > 0).map((bucket) => ({
        bucket,
        exposurePercent: Number(exposureVector[bucket]),
        seriesId: `proxy:${bucket}`,
      }))
      const marketValue = Number(item.marketValue || item.amount || item.currentValue || 0)
      return {
        symbol,
        name: String(item.name || item.assetName || symbol),
        bucket: mappings.length === 1 ? mappings[0].bucket : 'multi',
        role: 'current_holding',
        configuredWeightPercent: round(marketValue > 0 ? marketValue / snapshot.accountTotal * 100 : Number(item.weightPercent || 0)),
        marketValue: Number.isFinite(marketValue) ? round(marketValue, 2) : undefined,
        exposureVector,
        actualSeriesId: `actual:${symbol}`,
        backtestMappings: mappings,
        note: mappings.length > 1 ? '按最新经济暴露快照穿透到多个资产桶；历史回测使用各桶代理。' : '按最新经济暴露快照映射到资产桶代理。',
      }
    })
    const targetInstruments: LookthroughStrategyInstrument[] = ALIPAY_TARGET_INSTRUMENT_PLAN.map((item) => ({
      symbol: item.symbol,
      name: item.name,
      bucket: item.bucket,
      role: 'target_product',
      configuredWeightPercent: item.targetWeightPercent,
      actualSeriesId: item.symbol === 'CASH_ALIPAY' ? undefined : `actual:${item.symbol}`,
      backtestMappings: [{ bucket: item.bucket, exposurePercent: 100, seriesId: `proxy:${item.bucket}` }],
      note: `${item.role}；产品自身有可用净值时单独展示，但长期策略绩效按${item.bucket}资产桶代理计算。`,
    }))
    const strategyResults: LookthroughLongHorizonStrategyResult[] = strategies.map((strategy) => {
      const base = simulateLookthroughStrategy({ strategy, rows, initialCapital: snapshot.accountTotal, driftThresholdPercentagePoints, costModel: BASE_COST })
      const stress = simulateLookthroughStrategy({ strategy, rows, initialCapital: snapshot.accountTotal, driftThresholdPercentagePoints, costModel: STRESS_COST, includeCurve: false })
      const proxyInstruments: LookthroughStrategyInstrument[] = BUCKETS.filter((bucket) => strategy.weights[bucket] > 0).map((bucket) => {
        const contract = proxyContract.find((item) => item.bucket === bucket)!
        return {
          symbol: contract.symbol,
          name: contract.name,
          bucket,
          role: 'backtest_proxy',
          configuredWeightPercent: strategy.weights[bucket],
          actualSeriesId: `proxy:${bucket}`,
          backtestMappings: [{ bucket, exposurePercent: 100, seriesId: `proxy:${bucket}` }],
          note: contract.limitation,
        }
      })
      return {
        strategy,
        policyLabel: base.policyLabel,
        metrics: base.metrics,
        costStressMetrics: stress.metrics,
        monthlyCurve: base.monthlyCurve,
        monthlyWeights: base.monthlyWeights,
        rebalances: base.rebalances,
        positionSlices: base.positionSlices,
        annualReturns: base.annualReturns,
        drawdownEpisodes: base.drawdownEpisodes,
        assetAttribution: base.assetAttribution,
        instruments: strategy.role === 'current' ? currentInstruments : strategy.role === 'target' ? targetInstruments : proxyInstruments,
        entrySensitivity: ([1, 3, 5, 10, 15, 20] as EntrySensitivityHorizon[]).map((horizonYears) => calculateEntrySensitivity({
          strategy,
          rows,
          initialCapital: snapshot.accountTotal,
          driftThresholdPercentagePoints,
          costModel: BASE_COST,
          horizonYears,
        })),
      }
    })
    const workflowScenario = {
      scenarioId: 'historical_proxy_full_period',
      displayName: '最长可验证共同样本 · 动态迁移工作流独立比较',
      dataMode: 'historical_proxy_replay' as const,
      evaluationStartDate: firstDate,
      rows,
      assumptions: [
        '分阶段迁移日程和解禁/复核事件相对回测起点平移，用于比较政策路径，不冒充历史真实交易。',
        '基线和价格感知候选共享当前穿透初始权重、S0至S5目标、3pp门槛和事件账本。',
      ],
      proxyLimitations: proxyContract.map((item) => item.limitation),
    }
    const baseWorkflowSet = buildConservativeWorkflowStressSet({
      evaluationDates: rows.map((row) => row.date),
      currentWeights,
      driftThresholdPercentagePoints,
      feeRate: BASE_COST.feeRate,
      slippageRate: BASE_COST.slippageRate,
    })
    const stressWorkflowSet = buildConservativeWorkflowStressSet({
      evaluationDates: rows.map((row) => row.date),
      currentWeights,
      driftThresholdPercentagePoints,
      feeRate: STRESS_COST.feeRate,
      slippageRate: STRESS_COST.slippageRate,
    })
    const baselineWorkflowSimulation = simulateWorkflowStress({
      scenario: workflowScenario,
      workflow: baseWorkflowSet.baselineWorkflow,
      initialCapital: snapshot.accountTotal,
    })
    const candidateWorkflowSimulation = simulateWorkflowStress({
      scenario: workflowScenario,
      workflow: baseWorkflowSet.candidateWorkflow,
      initialCapital: snapshot.accountTotal,
    })
    const candidateWorkflowCostStress = simulateWorkflowStress({
      scenario: workflowScenario,
      workflow: stressWorkflowSet.candidateWorkflow,
      initialCapital: snapshot.accountTotal,
    })
    const robustnessSimulations: WorkflowStressSimulation[] = [
      baselineWorkflowSimulation,
      candidateWorkflowSimulation,
      candidateWorkflowCostStress,
    ]
    const annualEntryDates = [...rows.reduce((result, row) => {
      const year = row.date.slice(0, 4)
      if (!result.has(year)) result.set(year, row.date)
      return result
    }, new Map<string, string>()).values()]
    const rollingEntrySamples: NonNullable<NonNullable<LookthroughLongHorizonStudy['workflowComparatorResearch']>['robustness']>['rollingEntry']['samples'] = []
    for (const horizonYears of [3, 5, 10]) {
      for (const entryDate of annualEntryDates) {
        const desiredEndDate = shiftYears(entryDate, horizonYears)
        const endRow = rows.filter((row) => row.date <= desiredEndDate).at(-1)
        if (!endRow || dayDiff(entryDate, endRow.date) < horizonYears * 365 - 10) continue
        const scenarioRows = rows.filter((row) => row.date <= endRow.date)
        const evaluationDates = scenarioRows.filter((row) => row.date >= entryDate).map((row) => row.date)
        if (evaluationDates.length < 2) continue
        const workflowSet = buildConservativeWorkflowStressSet({
          evaluationDates,
          currentWeights,
          driftThresholdPercentagePoints,
          feeRate: BASE_COST.feeRate,
          slippageRate: BASE_COST.slippageRate,
        })
        const scenario = {
          ...workflowScenario,
          scenarioId: `rolling_entry_${entryDate}_${horizonYears}y`,
          displayName: `${entryDate}入场持有${horizonYears}年`,
          evaluationStartDate: entryDate,
          rows: scenarioRows,
        }
        const baseline = simulateWorkflowStress({ scenario, workflow: workflowSet.baselineWorkflow, initialCapital: snapshot.accountTotal })
        const candidate = simulateWorkflowStress({ scenario, workflow: workflowSet.candidateWorkflow, initialCapital: snapshot.accountTotal })
        robustnessSimulations.push(baseline, candidate)
        rollingEntrySamples.push({
          entryDate,
          endDate: endRow.date,
          horizonYears,
          baselineAnnualizedReturnPercent: baseline.metrics.annualizedReturnPercent,
          candidateAnnualizedReturnPercent: candidate.metrics.annualizedReturnPercent,
          annualizedReturnDifferencePercentagePoints: round(candidate.metrics.annualizedReturnPercent - baseline.metrics.annualizedReturnPercent),
          baselineMaxDrawdownPercent: baseline.metrics.maxDrawdownPercent,
          candidateMaxDrawdownPercent: candidate.metrics.maxDrawdownPercent,
          maxDrawdownImprovementPercentagePoints: round(candidate.metrics.maxDrawdownPercent - baseline.metrics.maxDrawdownPercent),
        })
      }
    }
    const rollingEntrySummary = [3, 5, 10].map((horizonYears) => {
      const samples = rollingEntrySamples.filter((sample) => sample.horizonYears === horizonYears)
      const candidateReturns = samples.map((sample) => sample.candidateAnnualizedReturnPercent)
      const candidateDrawdowns = samples.map((sample) => sample.candidateMaxDrawdownPercent)
      return {
        horizonYears,
        sampleCount: samples.length,
        candidateAnnualizedMedianPercent: median(candidateReturns) == null ? null : round(Number(median(candidateReturns))),
        candidateAnnualizedWorstPercent: candidateReturns.length ? round(Math.min(...candidateReturns)) : null,
        candidateMaxDrawdownWorstPercent: candidateDrawdowns.length ? round(Math.min(...candidateDrawdowns)) : null,
        drawdownImprovedSamplePercent: samples.length
          ? round(samples.filter((sample) => sample.maxDrawdownImprovementPercentagePoints > 0).length / samples.length * 100, 2)
          : null,
        annualizedReturnReducedSamplePercent: samples.length
          ? round(samples.filter((sample) => sample.annualizedReturnDifferencePercentagePoints < 0).length / samples.length * 100, 2)
          : null,
      }
    })

    const parameterVariants: Array<{
      variantId: string
      changedParameter: string
      value: number
      driftThresholdPercentagePoints: number
      priceAwarePolicy: PriceAwarePolicy
    }> = [
      { variantId: 'center', changedParameter: 'none', value: 0, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY } },
      { variantId: 'drift_2pp', changedParameter: 'driftThresholdPercentagePoints', value: 2, driftThresholdPercentagePoints: 2, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY } },
      { variantId: 'drift_4pp', changedParameter: 'driftThresholdPercentagePoints', value: 4, driftThresholdPercentagePoints: 4, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY } },
      { variantId: 'mixed_0_4', changedParameter: 'mixedMultiplier', value: 0.4, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, mixedMultiplier: 0.4 } },
      { variantId: 'mixed_0_6', changedParameter: 'mixedMultiplier', value: 0.6, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, mixedMultiplier: 0.6 } },
      { variantId: 'falling_0_15', changedParameter: 'fallingMultiplier', value: 0.15, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, fallingMultiplier: 0.15 } },
      { variantId: 'falling_0_35', changedParameter: 'fallingMultiplier', value: 0.35, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, fallingMultiplier: 0.35 } },
      { variantId: 'freeze_dd_-18', changedParameter: 'freezeDrawdownPercent', value: -18, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, freezeDrawdownPercent: -18 } },
      { variantId: 'freeze_dd_-22', changedParameter: 'freezeDrawdownPercent', value: -22, driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY, freezeDrawdownPercent: -22 } },
    ]
    const parameterResults = parameterVariants.map((variant) => {
      const workflowSet = buildConservativeWorkflowStressSet({
        evaluationDates: rows.map((row) => row.date),
        currentWeights,
        driftThresholdPercentagePoints: variant.driftThresholdPercentagePoints,
        feeRate: BASE_COST.feeRate,
        slippageRate: BASE_COST.slippageRate,
        priceAwarePolicy: variant.priceAwarePolicy,
      })
      const simulation = simulateWorkflowStress({ scenario: workflowScenario, workflow: workflowSet.candidateWorkflow, initialCapital: snapshot.accountTotal })
      robustnessSimulations.push(simulation)
      return {
        variantId: variant.variantId,
        changedParameter: variant.changedParameter,
        value: variant.value,
        annualizedReturnPercent: simulation.metrics.annualizedReturnPercent,
        maxDrawdownPercent: simulation.metrics.maxDrawdownPercent,
        ulcerIndex: simulation.metrics.ulcerIndex,
        throttleDecisionCount: simulation.metrics.throttleDecisionCount,
        freezeDecisionCount: simulation.metrics.freezeDecisionCount,
      }
    })

    const severeCost = { feeRate: 0.001, slippageRate: 0.0015, label: '单边费率10bp＋滑点15bp高压场景' }
    const costDefinitions = [BASE_COST, STRESS_COST, severeCost]
    const costScenarios = costDefinitions.map((cost, index) => {
      if (index === 0) {
        return {
          scenarioId: 'base_cost', feeRate: cost.feeRate, slippageRate: cost.slippageRate,
          baselineAnnualizedReturnPercent: baselineWorkflowSimulation.metrics.annualizedReturnPercent,
          candidateAnnualizedReturnPercent: candidateWorkflowSimulation.metrics.annualizedReturnPercent,
          candidateTotalCostCny: candidateWorkflowSimulation.metrics.totalCostCny,
          candidateMaxDrawdownPercent: candidateWorkflowSimulation.metrics.maxDrawdownPercent,
        }
      }
      const workflowSet = index === 1 ? stressWorkflowSet : buildConservativeWorkflowStressSet({
        evaluationDates: rows.map((row) => row.date),
        currentWeights,
        driftThresholdPercentagePoints,
        feeRate: cost.feeRate,
        slippageRate: cost.slippageRate,
      })
      const baseline = simulateWorkflowStress({ scenario: workflowScenario, workflow: workflowSet.baselineWorkflow, initialCapital: snapshot.accountTotal })
      const candidate = index === 1
        ? candidateWorkflowCostStress
        : simulateWorkflowStress({ scenario: workflowScenario, workflow: workflowSet.candidateWorkflow, initialCapital: snapshot.accountTotal })
      robustnessSimulations.push(baseline, candidate)
      return {
        scenarioId: index === 1 ? 'stress_cost' : 'severe_cost', feeRate: cost.feeRate, slippageRate: cost.slippageRate,
        baselineAnnualizedReturnPercent: baseline.metrics.annualizedReturnPercent,
        candidateAnnualizedReturnPercent: candidate.metrics.annualizedReturnPercent,
        candidateTotalCostCny: candidate.metrics.totalCostCny,
        candidateMaxDrawdownPercent: candidate.metrics.maxDrawdownPercent,
      }
    })

    const holdoutIndex = Math.max(1, Math.min(rows.length - 2, Math.floor(rows.length * 0.7)))
    const holdoutStartDate = rows[holdoutIndex].date
    const holdoutEvaluationDates = rows.slice(holdoutIndex).map((row) => row.date)
    const holdoutWorkflowSet = buildConservativeWorkflowStressSet({
      evaluationDates: holdoutEvaluationDates,
      currentWeights,
      driftThresholdPercentagePoints,
      feeRate: BASE_COST.feeRate,
      slippageRate: BASE_COST.slippageRate,
      priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY },
    })
    const holdoutScenario = {
      ...workflowScenario,
      scenarioId: 'chronological_30_percent_holdout',
      displayName: '后30%冻结规则时间留出样本',
      evaluationStartDate: holdoutStartDate,
      rows,
    }
    const holdoutBaseline = simulateWorkflowStress({ scenario: holdoutScenario, workflow: holdoutWorkflowSet.baselineWorkflow, initialCapital: snapshot.accountTotal })
    const holdoutCandidate = simulateWorkflowStress({ scenario: holdoutScenario, workflow: holdoutWorkflowSet.candidateWorkflow, initialCapital: snapshot.accountTotal })
    robustnessSimulations.push(holdoutBaseline, holdoutCandidate)
    const noLookaheadAudit = auditWorkflowNoLookahead(robustnessSimulations)
    const toMonthlyCurve = (simulation: typeof baselineWorkflowSimulation): LookthroughCurvePoint[] => entryAndMonthEndPoints(
      simulation.curve.map((point) => ({
        date: point.date,
        portfolioValue: point.portfolioValue,
        cumulativeReturnPercent: point.cumulativeReturnPercent,
        drawdownPercent: point.drawdownPercent,
      })),
    )
    const toMonthlyWeights = (simulation: typeof baselineWorkflowSimulation): LookthroughWeightPoint[] => entryAndMonthEndPoints(
      simulation.curve.map((point) => ({ date: point.date, weights: point.weights })),
    )
    const promotionGates = assessLookthroughPromotionGates({
      baseline: {
        annualizedReturnPercent: baselineWorkflowSimulation.metrics.annualizedReturnPercent,
        maxDrawdownPercent: baselineWorkflowSimulation.metrics.maxDrawdownPercent,
        ulcerIndex: baselineWorkflowSimulation.metrics.ulcerIndex,
        worstTwelveMonthReturnPercent: baselineWorkflowSimulation.metrics.worstRollingReturnPercent.twelveMonths,
      },
      candidate: {
        annualizedReturnPercent: candidateWorkflowSimulation.metrics.annualizedReturnPercent,
        maxDrawdownPercent: candidateWorkflowSimulation.metrics.maxDrawdownPercent,
        ulcerIndex: candidateWorkflowSimulation.metrics.ulcerIndex,
        worstTwelveMonthReturnPercent: candidateWorkflowSimulation.metrics.worstRollingReturnPercent.twelveMonths,
      },
      rollingEntryDrawdownImprovements: rollingEntrySamples.map((item) => item.maxDrawdownImprovementPercentagePoints),
      parameterCandidateMaxDrawdowns: parameterResults.map((item) => item.maxDrawdownPercent),
    })
    const workflowComparatorResearch: NonNullable<LookthroughLongHorizonStudy['workflowComparatorResearch']> = {
      schemaVersion: 'portfolio.lookthrough_price_aware_comparator.v2',
      comparatorTrack: 'independent_dynamic_workflow',
      strategyId: 'conservative_staged_price_aware_candidate',
      displayName: '价格感知保守分阶段候选',
      status: 'CANDIDATE_NOT_APPROVED',
      period: {
        startDate: firstDate,
        endDate,
        tradingDays: rows.length,
        requestedStartDate: requestedStart,
        coveragePercent: round(coveragePercent, 2),
      },
      initialWeights: currentWeights,
      terminalWeights: { cash: 10, gold: 30, bond: 30, equity: 30 },
      baseline: {
        strategyId: 'conservative_staged_baseline',
        displayName: '保守分阶段基线',
        policyLabel: baselineWorkflowSimulation.policyLabel,
        metrics: withActualPnl(baselineWorkflowSimulation.metrics),
        monthlyCurve: toMonthlyCurve(baselineWorkflowSimulation),
        monthlyWeights: toMonthlyWeights(baselineWorkflowSimulation),
      },
      candidate: {
        strategyId: 'conservative_staged_price_aware_candidate',
        displayName: '价格感知保守分阶段候选',
        policyLabel: candidateWorkflowSimulation.policyLabel,
        metrics: withActualPnl(candidateWorkflowSimulation.metrics),
        costStressMetrics: withActualPnl(candidateWorkflowCostStress.metrics),
        monthlyCurve: toMonthlyCurve(candidateWorkflowSimulation),
        monthlyWeights: toMonthlyWeights(candidateWorkflowSimulation),
        throttleDecisionCount: candidateWorkflowSimulation.metrics.throttleDecisionCount,
        freezeDecisionCount: candidateWorkflowSimulation.metrics.freezeDecisionCount,
      },
      comparison: {
        annualizedReturnDifferencePercentagePoints: round(candidateWorkflowSimulation.metrics.annualizedReturnPercent - baselineWorkflowSimulation.metrics.annualizedReturnPercent),
        maxDrawdownImprovementPercentagePoints: round(candidateWorkflowSimulation.metrics.maxDrawdownPercent - baselineWorkflowSimulation.metrics.maxDrawdownPercent),
        ulcerIndexImprovement: round(baselineWorkflowSimulation.metrics.ulcerIndex - candidateWorkflowSimulation.metrics.ulcerIndex),
        returnSacrificePercentagePoints: round(baselineWorkflowSimulation.metrics.annualizedReturnPercent - candidateWorkflowSimulation.metrics.annualizedReturnPercent),
      },
      robustness: {
        schemaVersion: 'portfolio.lookthrough_price_aware_robustness.v2',
        evaluationStatus: 'CANDIDATE_NOT_APPROVED',
        actualCommonSample: {
          requestedStartDate: requestedStart,
          actualStartDate: firstDate,
          endDate,
          actualYears: round(actualYears, 4),
          requestedYears,
          coveragePercent: round(coveragePercent, 2),
          disclosure: `请求从${requestedStart}开始，但共同可验证代理仅覆盖${firstDate}至${endDate}（${round(actualYears, 2)}年）；未补造缺失历史。`,
        },
        rollingEntry: {
          cadence: 'annual_first_common_trading_day',
          horizonsYears: [3, 5, 10],
          samples: rollingEntrySamples,
          summaryByHorizon: rollingEntrySummary,
          overlapWarning: '年度入场样本会共享大量后续行情，只用于入场敏感性，不应当作相互独立的统计试验。',
        },
        parameterNeighborhood: {
          frozenCenter: { driftThresholdPercentagePoints, priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY } },
          variants: parameterResults,
          annualizedRangePercent: {
            minimum: round(Math.min(...parameterResults.map((item) => item.annualizedReturnPercent))),
            maximum: round(Math.max(...parameterResults.map((item) => item.annualizedReturnPercent))),
          },
          maxDrawdownRangePercent: {
            minimum: round(Math.min(...parameterResults.map((item) => item.maxDrawdownPercent))),
            maximum: round(Math.max(...parameterResults.map((item) => item.maxDrawdownPercent))),
          },
          interpretation: '中心参数周围采用单因素扰动，不依据本样本挑选最优参数；若结论只在单一点成立，应视为不稳健。',
        },
        costScenarios,
        temporalHoldout: {
          method: 'chronological_70_30_frozen_policy_holdout',
          holdoutStartDate,
          warmupObservations: holdoutIndex,
          baselineMetrics: withActualPnl(holdoutBaseline.metrics),
          candidateMetrics: withActualPnl(holdoutCandidate.metrics),
          interpretation: '规则和参数保持冻结，仅在后30%时间段重新初始化组合；此前观察只用于技术指标预热，不计入收益。',
        },
        noLookaheadAudit,
        promotionGates,
        promotionBlockers: [
          ...promotionGates.filter((gate) => !gate.passed).map((gate) => `promotion_gate_failed:${gate.gate}`),
          ...(noLookaheadAudit.status === 'PASSED' ? [] : ['no_lookahead_audit_failed']),
          'independent_model_review_pending',
          'actual_cashflow_adjusted_account_nav_validation_missing',
          'actual_product_fee_and_execution_validation_missing',
          'rolling_samples_overlap_not_independent',
        ],
        independentReviewStatus: 'PENDING',
      },
      limitations: [
        '这是动态迁移工作流的独立策略臂，不与静态四桶权重策略混排名次。',
        '解禁、结算和复核事件相对每次研究起点平移，不代表2003年以来真实发生过这些账户事件。',
        '已完成年度滚动入场、参数邻域、成本扰动、时间留出和防前视机器审计；独立模型复核与真实账户净值验证仍未完成，因此保持CANDIDATE_NOT_APPROVED。',
        '达到S5后的行为受已登记复核事件约束；本结果评估迁移政策路径，不代表永久组合的持续再平衡绩效。',
      ],
    }
    const marketSeries = await buildMarketSeries(
      rows,
      [...currentInstruments, ...targetInstruments].map((item) => item.symbol).filter((symbol) => symbol !== 'CASH_ALIPAY'),
      proxyContract,
    )
    const current = strategyResults.find((item) => item.strategy.role === 'current')!
    const target = strategyResults.find((item) => item.strategy.role === 'target')!
    const annualizedDifference = target.metrics.annualizedReturnPercent - current.metrics.annualizedReturnPercent
    const drawdownDifference = target.metrics.maxDrawdownPercent - current.metrics.maxDrawdownPercent
    const warnings = [
      `申请${requestedStart}至${endDate}，因上证国债指数可验证历史起点限制，实际共同样本为${round(actualYears, 2)}年。`,
      '本报告是资产大类代理穿透，不是基金历史逐时点穿透，也不是当前基金费后净值回放。',
      '上证综指为价格指数，可能低估包含分红再投资的权益长期回报。',
      '黄金连续合约存在换月影响；债券指数不复原偏债基金的信用和主动管理。',
    ]
    const dataItems: LookthroughLongHorizonStudy['dataAudit']['items'] = [
      { bucket: 'cash', symbol: 'CNY_FIXED_1PCT', firstDate, lastDate: endDate, observations: rows.length, source: 'deterministic_model', status: 'passed' },
      { bucket: 'gold', symbol: 'GC=F×CNY=X', firstDate, lastDate: endDate, observations: rows.length, source: 'Yahoo chart', status: 'passed' },
      { bucket: 'bond', symbol: '000012.SH', firstDate: bondHistory[0]?.date || firstDate, lastDate: bondHistory.at(-1)?.date || endDate, observations: bondHistory.length, source: 'tencent_price_index', status: 'passed' },
      { bucket: 'equity', symbol: '000001.SH', firstDate: equityHistory[0]?.date || firstDate, lastDate: equityHistory.at(-1)?.date || endDate, observations: equityHistory.length, source: 'tencent_price_index', status: 'passed' },
    ]
    const study: StudyWithPrivateRows = {
      schemaVersion: 'portfolio.lookthrough_long_horizon.v2',
      calculationMode: 'proxy_asset_class_lookthrough',
      historicalFundLookthroughStatus: 'not_claimed_without_point_in_time_fund_exposure_history',
      generatedAt: new Date().toISOString(),
      status: 'completed',
      userId,
      accountId: 'alipay',
      researchStandard: PORTFOLIO_BACKTEST_RESEARCH_STANDARD,
      currentExposureSnapshot: {
        id: snapshot.id,
        asOf: snapshot.asOf.toISOString(),
        inputHash: snapshot.inputHash,
        policyVersion: snapshot.policyVersion,
        accountTotal: snapshot.accountTotal,
        dataQualityStatus: 'ready',
      },
      period: {
        requestedYears,
        requestedStartDate: requestedStart,
        startDate: firstDate,
        endDate,
        actualYears: round(actualYears, 4),
        coveragePercent: round(coveragePercent, 2),
        tradingDays: rows.length,
      },
      frozenRules: {
        reviewFrequency: 'weekly_last_common_trading_day',
        driftThresholdPercentagePoints,
        driftComparison: 'strictly_greater_than',
        executionTiming: 'next_common_trading_day_close',
        goldAndFxAlignment: 'latest_strictly_prior_observation_max_7_calendar_days',
        cashAnnualRate: 0.01,
        baseCost: BASE_COST,
        stressCost: STRESS_COST,
        entrySensitivityHorizonsYears: [1, 3, 5, 10, 15, 20],
        minimumCoveragePercent: 90,
      },
      workflowScope: {
        steps: ['读取最新ready经济暴露快照', '固化当前/目标策略版本', '抓取并校验长期代理与实际产品净值', '构造无前视共同日历', '运行标准静态策略对比集', '独立运行价格感知分阶段候选与基线', '每周检查并次日执行', '计算基础/成本压力绩效', '计算1/3/5/10/15/20年滚动入场样本', '生成热力图、回撤、年度收益与归因数据', '保存校验哈希并设定默认结果', '支持指定入场日重新初始化并重跑'],
        included: ['当前经济暴露策略', '目标策略10/30/30/30', '七组固定标准对比策略', '价格感知分阶段候选独立对照（不混排）', '合法附加四桶策略', '模拟盈亏与风险', '仓位切面', '完整滚动入场样本', '策略版本引用', '实际产品净值钻取', '指定入场日重跑'],
        excluded: ['基金历史逐时点持仓复原', '真实基金费后净值回放', '交易建议或自动下单', '用当前基金配置回填历史'],
      },
      proxyContract,
      dataAudit: {
        status: 'passed',
        sourceHash,
        items: dataItems,
        alignedGoldMaximumLagDays: maxGoldLag,
        alignedFxMaximumLagDays: maxFxLag,
        discardedCalendarDays: candidateDates.length - usableDates.length,
        warnings,
        blockers: [],
      },
      strategies: strategyResults,
      workflowComparatorResearch,
      marketSeries,
      ranking: {
        byAnnualizedReturn: [...strategyResults].sort((left, right) => right.metrics.annualizedReturnPercent - left.metrics.annualizedReturnPercent).map((item) => item.strategy.strategyId),
        byLowestMaxDrawdown: [...strategyResults].sort((left, right) => right.metrics.maxDrawdownPercent - left.metrics.maxDrawdownPercent).map((item) => item.strategy.strategyId),
      },
      conclusion: {
        headline: `${round(actualYears, 2)}年资产大类代理结果：目标策略年化${target.metrics.annualizedReturnPercent.toFixed(2)}%，最大回撤${target.metrics.maxDrawdownPercent.toFixed(2)}%。`,
        currentVersusTarget: `目标相对当前：年化${annualizedDifference >= 0 ? '+' : ''}${round(annualizedDifference, 2)}个百分点，最大回撤差${drawdownDifference >= 0 ? '+' : ''}${round(drawdownDifference, 2)}个百分点。`,
        limitations: warnings,
      },
      executionBoundary: {
        allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE'],
        prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        createsExternalOrder: false,
      },
      notTradingAdvice: true,
    }
    Object.defineProperty(study, '__analysisRows', { value: rows, enumerable: false })
    return study
  }

  async runAndPersist(input: {
    userId?: string
    requestedYears?: number
    requestedStartDate?: string
    driftThresholdPercentagePoints?: number
    additionalStrategies?: LookthroughAdditionalStrategyInput[]
    idempotencyKey?: string
    createdBy?: 'user' | 'agent' | 'system'
  } = {}) {
    const userId = input.userId || 'default'
    await ensureUser(prisma, userId)
    if (input.idempotencyKey) {
      const existing = await prisma.operation.findUnique({
        where: { type_idempotencyKey: { type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE, idempotencyKey: input.idempotencyKey } },
      })
      if (existing) {
        if (existing.userId !== userId) throw new Error('lookthrough_idempotency_key_user_conflict')
        return { operation: existing, summary: parseJson<any>(existing.resultJson, {}).summary || null, reused: true }
      }
    }
    const operation = await prisma.operation.create({
      data: {
        userId,
        type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE,
        status: 'running',
        startedAt: new Date(),
        createdBy: input.createdBy || 'user',
        idempotencyKey: input.idempotencyKey || null,
        progressPct: 10,
        progressMessage: '正在读取穿透快照和长期真实代理数据',
        inputJson: JSON.stringify({
          schemaVersion: 'portfolio.lookthrough_long_horizon.request.v1',
          requestedYears: input.requestedYears ?? 25,
          requestedStartDate: input.requestedStartDate || null,
          driftThresholdPercentagePoints: input.driftThresholdPercentagePoints ?? 3,
          additionalStrategies: input.additionalStrategies || [],
        }),
      },
    })
    try {
      const study = await this.run(input)
      const currentStrategy = study.strategies.find((item) => item.strategy.role === 'current')
      const targetStrategy = study.strategies.find((item) => item.strategy.role === 'target')
      if (!currentStrategy || !targetStrategy) throw new Error('lookthrough_current_or_target_strategy_missing')
      const versions = await managedStrategyConfigService.syncPortfolioStudyVersions({
        userId,
        operationId: operation.id,
        snapshotId: study.currentExposureSnapshot.id,
        sourceHash: study.currentExposureSnapshot.inputHash,
        currentWeights: currentStrategy.strategy.weights,
        targetWeights: targetStrategy.strategy.weights,
        accountTotal: study.currentExposureSnapshot.accountTotal,
        asOf: study.currentExposureSnapshot.asOf,
        rebalance: {
          reviewFrequency: 'weekly_last_common_trading_day',
          driftThresholdPercentagePoints: study.frozenRules.driftThresholdPercentagePoints,
          comparison: 'strictly_greater_than',
          executionTiming: 'next_common_trading_day_close',
        },
      })
      if (!versions.current || !versions.target) throw new Error('portfolio_strategy_version_sync_failed')
      study.strategyVersions = {
        current: { id: versions.current.id, version: versions.current.version, status: versions.current.status, configHash: versions.current.configHash },
        target: { id: versions.target.id, version: versions.target.version, status: versions.target.status, configHash: versions.target.configHash },
      }
      const payload = encodeStudy(study)
      const summary = studySummary(study)
      const resultJson = JSON.stringify({
        schemaVersion: 'portfolio.lookthrough_long_horizon.saved_run.v1',
        summary,
        payload,
        executionBoundary: study.executionBoundary,
      })
      const saved = await prisma.operation.update({
        where: { id: operation.id },
        data: {
          status: 'completed',
          completedAt: new Date(),
          progressPct: 100,
          progressCurrent: study.strategies.length,
          progressTotal: study.strategies.length,
          progressMessage: '近25年资产大类穿透研究已保存',
          resultJson,
          artifactRefsJson: JSON.stringify([
            `operation_artifact:${operation.id}:summary`,
            `operation_artifact:${operation.id}:compressed_study:${payload.sha256}`,
          ]),
        },
      })
      if (!await this.getDefault(userId)) {
        await this.setDefault({ userId, operationId: saved.id, pinnedBy: input.createdBy || 'user' })
      }
      return { operation: saved, summary, reused: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await prisma.operation.update({
        where: { id: operation.id },
        data: { status: 'failed', completedAt: new Date(), progressPct: 100, progressMessage: '长期穿透研究失败', errorSummary: message, errorJson: JSON.stringify({ message }) },
      })
      throw error
    }
  }

  async load(operationId: string, userId = 'default') {
    const operation = await prisma.operation.findFirst({ where: { id: operationId, userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE } })
    if (!operation) throw new Error('lookthrough_long_horizon_run_not_found')
    const result = parseJson<any>(operation.resultJson, {})
    return { operation, summary: result.summary || null, study: decodeStudy(result.payload as SerializablePayload) }
  }

  async loadAnalysisRows(operationId: string, userId = 'default') {
    const operation = await prisma.operation.findFirst({ where: { id: operationId, userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE } })
    if (!operation) throw new Error('lookthrough_long_horizon_run_not_found')
    const result = parseJson<any>(operation.resultJson, {})
    return decodeStudyBundle(result.payload as SerializablePayload).analysisRows
  }

  async runEntryCohort(input: { operationId: string; userId?: string; strategyIds?: string[]; entryDate: string }) {
    const userId = input.userId || 'default'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.entryDate) || Number.isNaN(Date.parse(`${input.entryDate}T00:00:00Z`))) {
      throw new Error(`lookthrough_entry_date_invalid:${input.entryDate}`)
    }
    const operation = await prisma.operation.findFirst({
      where: { id: input.operationId, userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE, status: 'completed' },
    })
    if (!operation) throw new Error('lookthrough_long_horizon_run_not_found')
    const result = parseJson<any>(operation.resultJson, {})
    const bundle = decodeStudyBundle(result.payload as SerializablePayload)
    if (bundle.analysisRows.length < 2) throw new Error('lookthrough_entry_cohort_rows_unavailable_for_legacy_run')
    const startIndex = bundle.analysisRows.findIndex((row) => row.date >= input.entryDate)
    if (startIndex < 0 || startIndex >= bundle.analysisRows.length - 1) throw new Error(`lookthrough_entry_date_out_of_range:${input.entryDate}`)
    const allRows = bundle.analysisRows
    const rows = allRows.slice(startIndex)
    const requestedIds = [...new Set((input.strategyIds || []).filter(Boolean))]
    const selected = bundle.study.strategies.filter((item) => requestedIds.length === 0
      ? item.strategy.role === 'current' || item.strategy.role === 'target'
      : requestedIds.includes(item.strategy.strategyId))
    const includePriceAwareCandidate = requestedIds.includes('conservative_staged_price_aware_candidate')
    if (selected.length === 0 && !includePriceAwareCandidate) throw new Error('lookthrough_entry_cohort_strategy_missing')
    const simulations: Array<{
      strategy: LookthroughStrategyDefinition
      metrics: LookthroughMetrics | (WorkflowStressMetrics & { actualPnlCny: number })
      monthlyCurve: LookthroughCurvePoint[]
      monthlyWeights: LookthroughWeightPoint[]
      annualReturns?: LookthroughAnnualReturn[]
      drawdownEpisodes?: LookthroughDrawdownEpisode[]
      assetAttribution?: LookthroughAssetAttribution[]
      comparisonTrack?: 'independent_dynamic_workflow'
      approvalStatus?: 'CANDIDATE_NOT_APPROVED'
      initializationMethod: 'strategy_definition_weights_on_entry' | 'comparator_current_exposure_weights_on_entry'
      priceEvidenceDiagnostics?: {
        firstDecisionDate: string | null
        firstDecisionMinimumObservationsUsed: number | null
      }
    }> = selected.map((item) => {
      const simulation = simulateLookthroughStrategy({
        strategy: item.strategy,
        rows,
        initialCapital: bundle.study.currentExposureSnapshot.accountTotal,
        driftThresholdPercentagePoints: bundle.study.frozenRules.driftThresholdPercentagePoints,
        costModel: bundle.study.frozenRules.baseCost,
      })
      return {
        strategy: item.strategy,
        metrics: simulation.metrics,
        monthlyCurve: simulation.monthlyCurve,
        monthlyWeights: simulation.monthlyWeights,
        annualReturns: simulation.annualReturns,
        drawdownEpisodes: simulation.drawdownEpisodes,
        assetAttribution: simulation.assetAttribution,
        initializationMethod: 'strategy_definition_weights_on_entry',
      }
    })
    if (includePriceAwareCandidate) {
      const comparator = bundle.study.workflowComparatorResearch
      if (!comparator) throw new Error('lookthrough_entry_cohort_price_aware_candidate_unavailable')
      const workflowSet = buildConservativeWorkflowStressSet({
        evaluationDates: rows.map((row) => row.date),
        currentWeights: comparator.initialWeights,
        driftThresholdPercentagePoints: bundle.study.frozenRules.driftThresholdPercentagePoints,
        feeRate: bundle.study.frozenRules.baseCost.feeRate,
        slippageRate: bundle.study.frozenRules.baseCost.slippageRate,
        priceAwarePolicy: { ...DEFAULT_PRICE_AWARE_POLICY },
      })
      const simulation = simulateWorkflowStress({
        scenario: {
          scenarioId: `entry_cohort_price_aware_${rows[0].date}`,
          displayName: `${rows[0].date}入场 · 价格感知分阶段候选`,
          dataMode: 'historical_proxy_replay',
          evaluationStartDate: rows[0].date,
          // Keep all observations before the requested entry date available for
          // MA40, trailing-52-week drawdown and volatility-percentile warm-up.
          // simulateWorkflowStress starts the NAV at evaluationStartDate, so these
          // rows are evidence only and never enter the investor return curve.
          rows: allRows,
          assumptions: [
            '每次变更入场日都以该日当前穿透权重重新初始化，阶段和事件日程相对新起点重建；入场前历史只用于价格指标预热。',
            '该臂仅作为独立25年价格感知候选比较，不代表已批准目标策略。',
          ],
          proxyLimitations: bundle.study.proxyContract.map((item) => item.limitation),
        },
        workflow: workflowSet.candidateWorkflow,
        initialCapital: bundle.study.currentExposureSnapshot.accountTotal,
      })
      simulations.push({
        strategy: {
          strategyId: comparator.strategyId,
          displayName: `${comparator.displayName}（独立候选）`,
          role: 'comparator',
          weights: comparator.initialWeights,
          sourceRef: 'fams://independent-dynamic-workflow/price-aware-candidate',
        },
        metrics: withActualPnl(simulation.metrics),
        monthlyCurve: entryAndMonthEndPoints(simulation.curve.map((point) => ({
          date: point.date,
          portfolioValue: point.portfolioValue,
          cumulativeReturnPercent: point.cumulativeReturnPercent,
          drawdownPercent: point.drawdownPercent,
        }))),
        monthlyWeights: entryAndMonthEndPoints(simulation.curve.map((point) => ({
          date: point.date,
          weights: point.weights,
        }))),
        comparisonTrack: 'independent_dynamic_workflow',
        approvalStatus: 'CANDIDATE_NOT_APPROVED',
        initializationMethod: 'comparator_current_exposure_weights_on_entry',
        priceEvidenceDiagnostics: {
          firstDecisionDate: simulation.decisions[0]?.decisionDate || null,
          firstDecisionMinimumObservationsUsed: simulation.decisions[0]?.priceSignals?.length
            ? Math.min(...simulation.decisions[0].priceSignals.map((signal) => signal.observationsUsed))
            : null,
        },
      })
    }
    return {
      schemaVersion: 'portfolio.lookthrough_long_horizon.entry_cohort.v1',
      operationId: operation.id,
      sourceHash: bundle.study.dataAudit.sourceHash,
      requestedEntryDate: input.entryDate,
      resolvedEntryDate: rows[0].date,
      endDate: rows.at(-1)!.date,
      tradingDays: rows.length,
      priceAwareWarmup: includePriceAwareCandidate ? {
        historyStartDate: allRows[0].date,
        observationsBeforeEntry: startIndex,
        returnCurveStartsAtEntry: true,
      } : null,
      initialization: 'declared_per_strategy_in_simulations',
      frozenRules: bundle.study.frozenRules,
      simulations,
      notTradingAdvice: true,
    }
  }

  async getLatest(userId = 'default') {
    const operation = await prisma.operation.findFirst({
      where: { userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE, status: 'completed' },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    })
    return operation ? this.load(operation.id, userId) : null
  }

  async ensureDefaultTable() {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioBacktestDefaultRun" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"workflowKey" TEXT NOT NULL,"operationId" TEXT NOT NULL,"sourceHash" TEXT NOT NULL,"pinnedBy" TEXT NOT NULL,"pinnedAt" DATETIME NOT NULL,"updatedAt" DATETIME NOT NULL)`)
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioBacktestDefaultRun_userId_workflowKey_key" ON "PortfolioBacktestDefaultRun"("userId","workflowKey")`)
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioBacktestDefaultRun_operationId_idx" ON "PortfolioBacktestDefaultRun"("operationId")`)
  }

  async getDefault(userId = 'default') {
    await this.ensureDefaultTable()
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; userId: string; workflowKey: string; operationId: string; sourceHash: string; pinnedBy: string; pinnedAt: string; updatedAt: string }>>(
      `SELECT * FROM "PortfolioBacktestDefaultRun" WHERE "userId"=? AND "workflowKey"=? LIMIT 1`,
      userId,
      LOOKTHROUGH_LONG_HORIZON_WORKFLOW_KEY,
    )
    return rows[0] || null
  }

  async setDefault(input: { userId?: string; operationId: string; pinnedBy?: string }) {
    const userId = input.userId || 'default'
    await this.ensureDefaultTable()
    const operation = await prisma.operation.findFirst({
      where: { id: input.operationId, userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE, status: 'completed' },
    })
    if (!operation) throw new Error('lookthrough_completed_run_not_found')
    const result = parseJson<any>(operation.resultJson, {})
    const sourceHash = String(result?.summary?.sourceHash || '')
    if (!sourceHash) throw new Error('lookthrough_default_run_source_hash_missing')
    const now = new Date().toISOString()
    await prisma.$executeRawUnsafe(
      `INSERT INTO "PortfolioBacktestDefaultRun" ("id","userId","workflowKey","operationId","sourceHash","pinnedBy","pinnedAt","updatedAt") VALUES (?,?,?,?,?,?,?,?) ON CONFLICT("userId","workflowKey") DO UPDATE SET "operationId"=excluded."operationId","sourceHash"=excluded."sourceHash","pinnedBy"=excluded."pinnedBy","pinnedAt"=excluded."pinnedAt","updatedAt"=excluded."updatedAt"`,
      randomUUID(),
      userId,
      LOOKTHROUGH_LONG_HORIZON_WORKFLOW_KEY,
      operation.id,
      sourceHash,
      input.pinnedBy || 'user',
      now,
      now,
    )
    return this.getDefault(userId)
  }

  async list(userId = 'default', limit = 20) {
    const defaultRun = await this.getDefault(userId)
    const operations = await prisma.operation.findMany({
      where: { userId, type: LOOKTHROUGH_LONG_HORIZON_OPERATION_TYPE },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(100, Math.max(1, limit)),
      select: { id: true, status: true, requestedAt: true, completedAt: true, createdBy: true, resultJson: true, errorSummary: true },
    })
    return {
      schemaVersion: 'portfolio.lookthrough_long_horizon.run_history.v1',
      workflowKey: LOOKTHROUGH_LONG_HORIZON_WORKFLOW_KEY,
      defaultOperationId: defaultRun?.operationId || null,
      runs: operations.map((operation) => ({
        operationId: operation.id,
        status: operation.status,
        requestedAt: operation.requestedAt,
        completedAt: operation.completedAt,
        createdBy: operation.createdBy,
        summary: parseJson<any>(operation.resultJson, {}).summary || null,
        errorSummary: operation.errorSummary,
        isDefault: operation.id === defaultRun?.operationId,
      })),
      notTradingAdvice: true,
    }
  }
}

export const lookthroughLongHorizonService = new LookthroughLongHorizonService()
