import { prisma } from '../../db/prisma.js'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ensureUser } from '../../utils/user.js'
import { createTrendSimulator, trendDefaults, trendStandards, analyzeTrendFailures } from './industryEtfTrendBacktest.js'
import { createGuardedRrgSimulator, guardedRrgDefaults, guardedRrgStandards, guardedRrgImplementationVersion, mainWaveRrgDefaults, mainWaveRrgStandards, adaptiveMainWaveRrgDefaults, adaptiveMainWaveRrgStandards, adaptiveGrowth12Defaults, adaptivePeak16Defaults, adaptivePeak20Defaults, adaptiveConvictionDefaults, adaptiveSelectiveDefaults, adaptiveRankWeightedDefaults, adaptiveHybridV11Defaults, adaptiveCrashDefenseV13ADefaults, adaptiveCrashDefenseV13AStandards, adaptiveDynamicUtilizationV14Defaults, adaptiveDynamicUtilizationV14Standards, adaptiveFastTrackProbeV15Defaults, adaptiveFastTrackProbeV15Standards, adaptiveStyleQualitySatelliteV16Defaults, adaptiveStyleQualitySatelliteV16Standards, adaptiveCrashOverlayV17CDefaults, adaptiveCrashOverlayV17CStandards, type GuardedRrgParameters } from './industryEtfGuardedRrgBacktest.js'
import { industryEtfPolicyCoverage, resolveIndustryEtfRegistry } from './industryEtfRegistry.js'
import { prepareDailyEvidence, validateDailyEvidenceEnvelope, type DailyEvidenceRequest,
  type DailyEvidenceSimulationOutput } from './industryEtfDailyEvidence.js'
import {
  buildRelativeRotationSeries,
  PRICE_INDEX_CANONICAL_VERSION,
  QFQ_CANONICAL_VERSION,
  type RelativeRotationQuadrant,
  type RelativeRotationSeriesPoint,
} from './relativeRotationService.js'

const BENCHMARK_SYMBOL = '000300.SH'
const ONE_DAY_MS = 86_400_000
const COMPRESSED_REPORT_PREFIX = 'gzip-base64:'

type Side = 'buy' | 'sell'

export interface Bar {
  date: string
  open: number
  close: number
  volume?: number
}

export interface PreparedTarget {
  symbol: string
  name: string
  cluster?: string
  bars: Bar[]
  barByDate: Map<string, Bar>
  rrgByDate: Map<string, RelativeRotationSeriesPoint>
  signalCache?: Map<string, SignalSnapshot>
}

interface SignalSnapshot {
  date: string
  quadrant: RelativeRotationQuadrant | null
  relativeTrend: number | null
  relativeMomentum: number | null
  pricePercentile: number | null
  ma10: number | null
  fiveDaysAboveMa10: boolean
  transitionImprovingToLeading: boolean
}

interface PositionState {
  shares: number
  entryLevels: Set<number>
  profitLevels: Set<number>
}

interface SimulatedTrade {
  date: string
  signalDate: string
  side: Side
  symbol: string
  name: string
  quantity: number
  price: number
  grossAmount: number
  fee: number
  reason: string
}

interface EquityPoint {
  date: string
  equity: number
  cash: number
  investedValue: number
  drawdownPercent: number
}

interface PositionSlice {
  date: string
  equity: number
  cash: number
  cashWeightPercent: number
  positions: Array<{
    symbol: string
    name: string
    marketValue: number
    weightPercent: number
    shares: number
  }>
}

interface SimulationMetrics {
  averageExposurePercent: number
  emptyDays: number
  longestEmptyStreak: number
  totalSlippage: number
  startDate: string
  endDate: string
  tradingDays: number
  initialCapital: number
  finalCapital: number
  totalReturnPercent: number
  annualizedReturnPercent: number | null
  maxDrawdownPercent: number
  maxProfitPercent: number
  maxProfitDate: string
  totalFees: number
  tradeCount: number
  buyCount: number
  sellCount: number
  rotationExitCount: number
  skippedInsufficientCashCount: number
}

export interface SimulationOutput {
  diagnostics: Array<{ date: string; valid: number; positiveRrg: number; maConfirmed: number; priceEligible: number; entryEligible: number; buys: number; blockingReasons: Record<string, number> }>
  metrics: SimulationMetrics
  equityCurve: EquityPoint[]
  trades: SimulatedTrade[]
  quarterlySlices: PositionSlice[]
  finalPositions: PositionSlice['positions']
  dailySlices: PositionSlice[]
}

export interface IndustryEtfRotationBacktestRequest {
  userId: string
  studyId: string
  initialCapital?: number
  transactionFee?: number
  years?: number
  entryDate?: string
}

interface StrategyParameters {
  signalWindowDays: number
  persistentRedeploy: boolean
  exitConfirmDays: number
  stagedExit: boolean
  cooldownDays: number
  oneLevelPerDay: boolean
  coreWeight: number
  capitalBasis: 'initial' | 'equity'
  themeCapPercent: number
  minimumTrade: number
  slippageBps: number
  annualLookbackDays: number
  maPeriod: number
  maStreakDays: number
  entryPercentile: number
  stopAddPercentile: number
  takeProfitStartPercentile: number
  percentileStep: number
  trancheNotional: number
  takeProfitNotional: number
  maxSinglePositionNotional: number
  maxConcurrentPositions: number
  reserveCashPercent: number
  lotSize: number
}

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

const isoDate = (value: Date) => value.toISOString().slice(0, 10)

const parseDate = (value: string) => new Date(`${value}T00:00:00.000Z`)

const encodeStoredReport = (json: string) => `${COMPRESSED_REPORT_PREFIX}${gzipSync(json, { level: 6 }).toString('base64')}`
const decodeStoredReport = (stored: string) => stored.startsWith(COMPRESSED_REPORT_PREFIX)
  ? gunzipSync(Buffer.from(stored.slice(COMPRESSED_REPORT_PREFIX.length), 'base64')).toString('utf8')
  : stored

const isFinitePositive = (value: number | null | undefined): value is number => (
  typeof value === 'number' && Number.isFinite(value) && value > 0
)

const percentile = (values: number[], current: number) => {
  if (values.length < 2 || !Number.isFinite(current)) return null
  const sorted = [...values].sort((left, right) => left - right)
  const lowerOrEqual = sorted.filter((value) => value <= current).length
  return round(((lowerOrEqual - 1) / (sorted.length - 1)) * 100, 2)
}

const maxDrawdown = (curve: EquityPoint[], initialCapital: number) => {
  let peak = initialCapital
  let result = 0
  for (const point of curve) {
    peak = Math.max(peak, point.equity)
    if (peak > 0) result = Math.max(result, ((peak - point.equity) / peak) * 100)
  }
  return round(result, 4)
}

const isQuarterEnd = (dates: string[], index: number) => {
  if (index === dates.length - 1) return true
  return dates[index].slice(0, 7) !== dates[index + 1].slice(0, 7)
    && ['03', '06', '09', '12'].includes(dates[index].slice(5, 7))
}

const buildCrashRiskAssessment = (
  path: SimulationOutput,
  benchmarkCurve: Array<{ date: string; close: number }>,
  parameters: GuardedRrgParameters,
) => {
  const exposures = path.equityCurve
    .map(point => point.equity > 0 ? point.investedValue / point.equity * 100 : 0)
    .sort((left, right) => left - right)
  const percentileExposure = (ratio: number) => exposures[Math.min(exposures.length - 1, Math.floor((exposures.length - 1) * ratio))] || 0
  let benchmarkPeak = benchmarkCurve[0]?.close || 0
  let currentBenchmarkPeakDate = benchmarkCurve[0]?.date || null
  let maximumDrawdownPeakDate = currentBenchmarkPeakDate
  let benchmarkMaximumDrawdownPercent = 0
  let benchmarkTroughDate: string | null = null
  for (const point of benchmarkCurve) {
    if (point.close > benchmarkPeak) { benchmarkPeak = point.close; currentBenchmarkPeakDate = point.date }
    const drawdown = benchmarkPeak > 0 ? (benchmarkPeak - point.close) / benchmarkPeak * 100 : 0
    if (drawdown > benchmarkMaximumDrawdownPercent) {
      benchmarkMaximumDrawdownPercent = drawdown
      maximumDrawdownPeakDate = currentBenchmarkPeakDate
      benchmarkTroughDate = point.date
    }
  }
  const p95ExposurePercent = percentileExposure(.95)
  const maximumObservedExposurePercent = exposures.at(-1) || 0
  const loss = (exposurePercent: number, benchmarkShockPercent: number, beta: number) => round(exposurePercent / 100 * benchmarkShockPercent * beta, 2)
  const shockLevels = [20, 30, 50]
  const etfBetas = [
    { id: 'low_beta', label: '低敏感ETF基准', beta: .8 },
    { id: 'index_like', label: '同步ETF基准', beta: 1 },
    { id: 'growth_beta', label: '成长行业ETF基准', beta: 1.3 },
    { id: 'extreme_beta', label: '高波动ETF基准', beta: 1.6 },
  ]
  const immediateShockMatrix = shockLevels.flatMap(indexDeclinePercent => etfBetas.map(item => ({
    indexDeclinePercent,
    ...item,
    assumedEtfDeclinePercent: round(indexDeclinePercent * item.beta, 2),
    accountLossAtP95ExposurePercent: loss(p95ExposurePercent, indexDeclinePercent, item.beta),
    accountLossAtMaximumExposurePercent: loss(maximumObservedExposurePercent, indexDeclinePercent, item.beta),
  })))
  const warningTriggerPercent = parameters.enableMarketCrashGate ? parameters.marketWarningReturn5dPercent : null
  const crisisTriggerPercent = parameters.enableMarketCrashGate ? parameters.marketCrisisReturn5dPercent : null
  const stagedDeRiskingMatrix = immediateShockMatrix.map(item => {
    if (warningTriggerPercent === null || crisisTriggerPercent === null) return { ...item, modeledAccountLossPercent: null }
    const warningBand = Math.max(0, Math.min(item.indexDeclinePercent, crisisTriggerPercent) - warningTriggerPercent)
    const preWarning = Math.min(item.indexDeclinePercent, warningTriggerPercent)
    return {
      ...item,
      modeledAccountLossPercent: round(item.beta * (maximumObservedExposurePercent / 100 * preWarning + parameters.marketWarningWeight * warningBand), 2),
    }
  })
  return {
    status: 'not_proven_for_30pct_crash',
    conclusion: '可降低渐进式熊市的持仓时间，但不能保证避开30%级股灾；跳空和流动性冻结会在风控成交前造成大额穿透。',
    historicalCoverage: {
      startDate: benchmarkCurve[0]?.date || null,
      endDate: benchmarkCurve.at(-1)?.date || null,
      benchmark: '沪深300价格指数',
      maximumDrawdownPercent: round(benchmarkMaximumDrawdownPercent, 2),
      peakDate: maximumDrawdownPeakDate,
      troughDate: benchmarkTroughDate,
      includesThirtyPercentCrash: benchmarkMaximumDrawdownPercent >= 30,
    },
    observedExposure: {
      averagePercent: round(path.metrics.averageExposurePercent, 2),
      p95Percent: round(p95ExposurePercent, 2),
      maximumPercent: round(maximumObservedExposurePercent, 2),
    },
    syntheticImmediateShock: {
      benchmarkShockPercent: -30,
      accountLossAtP95ExposureBeta1Percent: loss(p95ExposurePercent, 30, 1),
      accountLossAtMaximumExposureBeta1Percent: loss(maximumObservedExposurePercent, 30, 1),
      accountLossAtP95ExposureBeta13Percent: loss(p95ExposurePercent, 30, 1.3),
      accountLossAtMaximumExposureBeta13Percent: loss(maximumObservedExposurePercent, 30, 1.3),
      assumptions: '持仓在风控成交前同步受冲击；现金不受损；未叠加涨跌停、停牌、冲击成本和净值折溢价。',
    },
    stressMatrix: {
      indexDeclineLevelsPercent: shockLevels,
      etfTrendBaselines: etfBetas,
      immediateShock: immediateShockMatrix,
      stagedDeRisking: stagedDeRiskingMatrix,
      worstImmediateLossPercent: Math.max(...immediateShockMatrix.map(item => item.accountLossAtMaximumExposurePercent)),
      stagedAssumptions: warningTriggerPercent === null ? null : `指数先下跌${warningTriggerPercent}%时仍按历史最高仓位计损，随后可成交降至${round(parameters.marketWarningWeight * 100, 2)}%，指数累计下跌${crisisTriggerPercent}%后可按次日开盘清仓；剩余跌幅按空仓处理。`,
    },
    controls: {
      newPositionGate: '弱市新仓上限0%',
      portfolioThrottleClosePercent: parameters.portfolioThrottlePercent,
      portfolioBrakeClosePercent: parameters.portfolioBrakePercent,
      execution: '收盘触发，下一交易日开盘尝试成交',
      hardLossCeiling: false,
    },
  }
}

class IndustryEtfRotationBacktestService {
  private readonly latestSerializedCache = new Map<string, { backtestId: string; json: string }>()

  private latestSnapshotPath(userId: string) {
    return path.join(process.cwd(), 'data', 'backtest-cache', `industry-etf-${encodeURIComponent(userId)}.json.gz`)
  }

  private async persistLatestSnapshot(userId: string, json: string) {
    const file = this.latestSnapshotPath(userId)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, gzipSync(json, { level: 6 }))
  }

  async latestSerialized(userId: string) {
    const cached = this.latestSerializedCache.get(userId)
    if (cached) return cached.json
    try {
      const json = gunzipSync(await readFile(this.latestSnapshotPath(userId))).toString('utf8')
      if (json.endsWith('}')) {
        this.latestSerializedCache.set(userId, { backtestId: 'snapshot-cache', json })
        return json
      }
    } catch {
      // The sidecar is a rebuildable performance cache; the database remains
      // the source of truth and is used whenever the cache is absent/corrupt.
    }
    const row = await prisma.backtestResult.findFirst({
      where: { backtest: { strategy: { userId, type: 'industry_etf_rotation' } } },
      orderBy: { createdAt: 'desc' },
      select: { reviewReportJson: true, backtestId: true },
    })
    if (!row) return 'null'
    const json = decodeStoredReport(row.reviewReportJson).trimEnd()
    if (!json.endsWith('}')) return JSON.stringify({ message: 'INVALID_STORED_BACKTEST_REPORT' })
    const serialized = `${json.slice(0, -1)},"backtestId":${JSON.stringify(row.backtestId)}}`
    this.latestSerializedCache.set(userId, { backtestId: row.backtestId, json: serialized })
    return serialized
  }

  async latest(userId: string) {
    const row = await prisma.backtestResult.findFirst({
      where: { backtest: { strategy: { userId, type: 'industry_etf_rotation' } } },
      orderBy: { createdAt: 'desc' },
    })
    return row ? { ...JSON.parse(decodeStoredReport(row.reviewReportJson)), backtestId: row.backtestId } : null
  }

  async runAndSave(request: IndustryEtfRotationBacktestRequest) {
    if ('dailyEvidence' in request) throw new Error('ETF_DAILY_EVIDENCE_READ_ONLY')
    const report = await this.run(request)
    const existing = await prisma.strategy.findFirst({ where: { userId: request.userId, type: 'industry_etf_rotation' } })
    const strategy = existing ? await prisma.strategy.update({ where: { id: existing.id }, data: {
      name: 'A股行业ETF轮动策略',
      description: 'A股行业ETF动态注册表、RRG轮动、主升浪准入与组合风险控制的多起点研究',
      parameters: JSON.stringify(report.strategy),
    } }) : await prisma.strategy.create({ data: {
      userId: request.userId, name: 'A股行业ETF轮动策略', type: 'industry_etf_rotation',
      description: '动态行业ETF注册表、事件驱动快速准入、RRG排序、波动率定仓及三级分批止盈的多起点研究',
      parameters: JSON.stringify(report.strategy),
    } })
    const metrics = report.main.metrics
    const record = await prisma.backtest.create({ data: {
      strategyId: strategy.id, name: 'A股行业ETF轮动策略', status: 'completed', progress: 100,
      startDate: parseDate(metrics.startDate), endDate: parseDate(metrics.endDate),
      initialCapital: metrics.initialCapital, finalCapital: metrics.finalCapital,
      totalReturn: metrics.totalReturnPercent, annualizedReturn: metrics.annualizedReturnPercent,
      maxDrawdown: metrics.maxDrawdownPercent, tradesCount: metrics.tradeCount, completedAt: new Date(),
      results: { create: {
        periodStart: parseDate(metrics.startDate), periodEnd: parseDate(metrics.endDate),
        totalReturn: metrics.totalReturnPercent, maxDrawdown: metrics.maxDrawdownPercent,
        annualizedReturn: metrics.annualizedReturnPercent, tradesCount: metrics.tradeCount,
        equityCurve: JSON.stringify(report.main.equityCurve), reviewReportJson: encodeStoredReport(JSON.stringify(report)),
      } },
    } })
    const reportJson = JSON.stringify(report)
    const serialized = `${reportJson.slice(0, -1)},"backtestId":${JSON.stringify(record.id)}}`
    this.latestSerializedCache.set(request.userId, {
      backtestId: record.id,
      json: serialized,
    })
    await this.persistLatestSnapshot(request.userId, serialized)
    return { ...report, backtestId: record.id }
  }

  private readonly defaultParameters = (initialCapital: number): StrategyParameters => ({
    signalWindowDays: 1, persistentRedeploy: false, exitConfirmDays: 1, stagedExit: false,
    cooldownDays: 0, oneLevelPerDay: false, coreWeight: 0, capitalBasis: 'initial',
    themeCapPercent: 1, minimumTrade: 0, slippageBps: 0,
    annualLookbackDays: 252,
    maPeriod: 10,
    maStreakDays: 5,
    entryPercentile: 30,
    stopAddPercentile: 10,
    takeProfitStartPercentile: 60,
    percentileStep: 5,
    trancheNotional: initialCapital * 0.1,
    takeProfitNotional: initialCapital * 0.05,
    // A 30% cap and a four-name limit prevent the 10% ladder from silently
    // turning a rotation experiment into an all-in single-theme exposure.
    maxSinglePositionNotional: initialCapital * 0.3,
    maxConcurrentPositions: 4,
    reserveCashPercent: 0.1,
    lotSize: 100,
  })

  run(request: DailyEvidenceRequest): Promise<{
    version: DailyEvidenceRequest['dailyEvidence']['version']
    profile: DailyEvidenceRequest['dailyEvidence']['profile']
    registryRef: string
    sourceRef: string
    implementationVersion: string
    main: DailyEvidenceSimulationOutput
  }>
  run(request: IndustryEtfRotationBacktestRequest): ReturnType<IndustryEtfRotationBacktestService['runLegacy']>
  async run(request: IndustryEtfRotationBacktestRequest | DailyEvidenceRequest) {
    if ('dailyEvidence' in request) return this.runWithDailyEvidence(request)
    return this.runLegacy(request)
  }

  private async runWithDailyEvidence(request: DailyEvidenceRequest) {
    const input = request.dailyEvidence
    validateDailyEvidenceEnvelope(input)
    const { userId, studyId } = request
    const capital = request.initialCapital ?? 100_000
    const fee = request.transactionFee ?? 10
    if (!userId?.trim() || !studyId?.trim() || !Number.isFinite(capital) || capital < 10_000
      || !Number.isFinite(fee) || fee < 0 || fee > 1000 || request.years !== undefined
      || request.entryDate !== undefined) throw new Error('ETF_DAILY_EVIDENCE_REQUEST_INVALID')
    // A study provides scope, not historic membership. Avoid ensureUser's upsert here.
    const study = await prisma.relativeRotationResearchStudy.findFirst({
      where: { id: studyId, userId }, select: { market: true },
    })
    if (!study || study.market !== 'CN') throw new Error('ETF_DAILY_EVIDENCE_STUDY_SCOPE_INVALID')
    const registry = await resolveIndustryEtfRegistry(userId)
    const { calendar, dates, days, prepared } = prepareDailyEvidence(input, registry)
    const simulate = createGuardedRrgSimulator(prepared, [], calendar, capital, fee, days)
    return { version: input.version, profile: input.profile, registryRef: input.registryRef,
      sourceRef: input.sourceRef, implementationVersion: guardedRrgImplementationVersion,
      main: simulate(dates, 0, adaptiveMainWaveRrgDefaults) }
  }

  private async runLegacy(request: IndustryEtfRotationBacktestRequest) {
    const userId = String(request.userId || 'default')
    const studyId = String(request.studyId || '').trim()
    const initialCapital = Number(request.initialCapital ?? 100_000)
    const transactionFee = Number(request.transactionFee ?? 10)
    const years = Math.max(1, Math.min(5, Math.floor(Number(request.years ?? 3))))
    if (!studyId) throw new Error('RRG_ETF_BACKTEST_STUDY_REQUIRED: 请提供已保存的专题研究')
    if (!Number.isFinite(initialCapital) || initialCapital < 10_000) {
      throw new Error('RRG_ETF_BACKTEST_CAPITAL_INVALID: 初始资金须不低于10000元')
    }
    if (!Number.isFinite(transactionFee) || transactionFee < 0 || transactionFee > 1000) {
      throw new Error('RRG_ETF_BACKTEST_FEE_INVALID: 单笔费用须介于0至1000元')
    }

    await ensureUser(prisma, userId)
    const study = await prisma.relativeRotationResearchStudy.findFirst({
      where: { id: studyId, userId },
      include: { targets: { orderBy: { sortOrder: 'asc' } } },
    })
    if (!study) throw new Error('RRG_ETF_BACKTEST_STUDY_NOT_FOUND: 未找到该用户的专题研究')
    if (study.market !== 'CN') throw new Error('RRG_ETF_BACKTEST_MARKET_UNSUPPORTED: 当前仅支持A股行业ETF专题')

    const baselineParameters = this.defaultParameters(initialCapital)
    const workflowParameters = { ...baselineParameters, signalWindowDays: 10, persistentRedeploy: true }
    const entryParameters = { ...workflowParameters, entryPercentile: 40 }
    const parameters: StrategyParameters = {
      ...entryParameters, exitConfirmDays: 2, cooldownDays: 5, oneLevelPerDay: true,
      coreWeight: 0.05, themeCapPercent: 0.4, minimumTrade: 2000, slippageBps: 5,
    }
    const registry = await resolveIndustryEtfRegistry(userId)
    const targetRows = registry
    if (targetRows.length < 2) throw new Error('RRG_ETF_BACKTEST_TARGETS_INSUFFICIENT: 至少需要两个A股ETF标的')

    const symbols = targetRows.map((target) => target.symbol)
    const [assetRows, benchmarkRows] = await Promise.all([
      prisma.marketBarCanonical.findMany({
        where: {
          market: 'CN',
          timeframe: '1d',
          adjustType: 'qfq',
          dataVersion: QFQ_CANONICAL_VERSION,
          symbol: { in: symbols },
        },
        orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }],
      }),
      prisma.marketBarCanonical.findMany({
        where: {
          market: 'CN',
          timeframe: '1d',
          adjustType: 'none',
          dataVersion: PRICE_INDEX_CANONICAL_VERSION,
          symbol: BENCHMARK_SYMBOL,
        },
        orderBy: { tradeDate: 'asc' },
      }),
    ])
    const benchmark = this.normalizeBars(benchmarkRows)
    if (benchmark.length < (parameters.annualLookbackDays + 100)) {
      throw new Error(`RRG_ETF_BACKTEST_BENCHMARK_INSUFFICIENT: 沪深300有效日线不足 ${benchmark.length}`)
    }

    const targetBySymbol = new Map(targetRows.map((target) => [target.symbol, target]))
    const barsBySymbol = new Map<string, Bar[]>()
    for (const symbol of symbols) barsBySymbol.set(symbol, [])
    for (const row of assetRows) {
      const bars = barsBySymbol.get(row.symbol)
      if (bars && isFinitePositive(row.closePrice)) {
        bars.push({
          date: isoDate(row.tradeDate),
          open: isFinitePositive(row.openPrice) ? row.openPrice : 0,
          close: row.closePrice,
          volume: isFinitePositive(row.volume) ? row.volume : undefined,
        })
      }
    }

    const commonEndDate = this.coveredEndDate([...barsBySymbol.values()], benchmark)
    if (!commonEndDate) throw new Error('RRG_ETF_BACKTEST_DATA_UNAVAILABLE: 未找到可共同估值的行情截止日')
    const desiredStart = new Date(`${commonEndDate}T00:00:00.000Z`)
    desiredStart.setUTCFullYear(desiredStart.getUTCFullYear() - years)
    const benchmarkDates = benchmark.map((bar) => bar.date)
    const analysisStartIndex = benchmarkDates.findIndex((date) => date >= isoDate(desiredStart))
    if (analysisStartIndex < 0) throw new Error('RRG_ETF_BACKTEST_PERIOD_UNAVAILABLE: 无法定位回测起点')
    const signalWarmupStartIndex = Math.max(0, analysisStartIndex - parameters.annualLookbackDays - 100)
    const endIndex = benchmarkDates.lastIndexOf(commonEndDate)
    if (endIndex - analysisStartIndex + 1 < 252) {
      throw new Error('RRG_ETF_BACKTEST_PERIOD_TOO_SHORT: 共同历史不足一年，无法进行三年起点敏感性研究')
    }

    const excluded: Array<{ symbol: string; name: string; reason: string; sampleDays: number; latestDate: string | null }> = []
    const prepared: PreparedTarget[] = []
    for (const symbol of symbols) {
      const bars = barsBySymbol.get(symbol) || []
      const name = targetBySymbol.get(symbol)?.name || symbol
      const historicalBars = bars.filter((bar) => bar.date <= commonEndDate)
      const registration = targetBySymbol.get(symbol)!
      if (historicalBars.length < registration.minTradingDays) {
        excluded.push({
          symbol,
          name,
          reason: 'history_below_dynamic_registry_requirement',
          sampleDays: historicalBars.length,
          latestDate: historicalBars.at(-1)?.date || null,
        })
        continue
      }
      const rotation = buildRelativeRotationSeries(
        bars.map((bar) => ({ ...bar })),
        benchmark.map((bar) => ({ ...bar })),
        'daily',
      )
      const rrgByDate = new Map(rotation.points.map((point) => [point.date, point]))
      if (rrgByDate.size === 0) {
        excluded.push({ symbol, name, reason: 'rrg_history_insufficient', sampleDays: historicalBars.length, latestDate: historicalBars.at(-1)?.date || null })
        continue
      }
      prepared.push({
        symbol,
        name,
        cluster: registration.cluster,
        bars,
        barByDate: new Map(bars.map((bar) => [bar.date, bar])),
        rrgByDate,
      })
    }
    if (prepared.length < 2) throw new Error('RRG_ETF_BACKTEST_ELIGIBLE_UNIVERSE_INSUFFICIENT: 有效ETF不足两个')

    const dates = benchmarkDates.slice(analysisStartIndex, endIndex + 1)
    const signalDates = benchmarkDates.slice(signalWarmupStartIndex, endIndex + 1)
    const paths = this.buildStartSensitivity({
      dates,
      signalDates,
      prepared,
      initialCapital,
      transactionFee,
      parameters,
      entryDate: request.entryDate,
    })
    const screen = this.buildCurrentScreen(prepared, benchmark, parameters)
    const summarize = (items: SimulationMetrics[]) => {
      const sorted = [...items].sort((a, b) => a.totalReturnPercent - b.totalReturnPercent)
      const avg = (key: keyof SimulationMetrics) => round(items.reduce((s, r) => s + Number(r[key]), 0) / items.length)
      const annual = items.filter(r => r.annualizedReturnPercent !== null)
      const middle = Math.floor(sorted.length / 2)
      return {
        sampleCount: items.length, meanFinalCapital: avg('finalCapital'), meanReturnPercent: avg('totalReturnPercent'),
        medianReturnPercent: round(sorted.length % 2 ? sorted[middle].totalReturnPercent : (sorted[middle - 1].totalReturnPercent + sorted[middle].totalReturnPercent) / 2),
        p10ReturnPercent: sorted[Math.floor((sorted.length - 1) * 0.1)].totalReturnPercent,
        meanAnnualizedReturnPercent: annual.length ? round(annual.reduce((s, r) => s + r.annualizedReturnPercent!, 0) / annual.length) : null,
        worstDrawdownPercent: Math.max(...items.map(r => r.maxDrawdownPercent)), meanDrawdownPercent: avg('maxDrawdownPercent'),
        meanExposurePercent: avg('averageExposurePercent'), meanEmptyDays: avg('emptyDays'), meanTrades: avg('tradeCount'),
        meanFees: avg('totalFees'), meanSlippage: avg('totalSlippage'),
      }
    }
    const makeSensitivity = (runs: SimulationOutput[]) => ({
      minimumHoldingTradingDays: 1, sampling: '每月首个交易日及指定入场日；共同终点；短于252交易日不年化',
      samples: runs.map(r => r.metrics), paths: runs, summary: summarize(runs.map(r => r.metrics)),
      bestTiming: [...runs].sort((a, b) => b.metrics.totalReturnPercent - a.metrics.totalReturnPercent)[0].metrics,
      worstTiming: [...runs].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0].metrics,
    })
    const variants = [
      { id: 'baseline', name: '严格基线（原规则、无滑点）', parameters: baselineParameters },
      { id: 'workflow', name: '流程修正（10日窗口、持续再配置）', parameters: workflowParameters },
      { id: 'entry', name: '入场优化（最高40分位）', parameters: entryParameters },
      { id: 'optimized', name: '完整优化（预设方案，非收益择优）', parameters },
    ].map(v => {
      const variantPaths = v.id === 'optimized' ? paths : this.buildStartSensitivity({ dates, signalDates, prepared, initialCapital, transactionFee, parameters: v.parameters, entryDate: request.entryDate })
      return { ...v, main: variantPaths[0], entrySensitivity: makeSensitivity(variantPaths) }
    })
    const holdoutDate = new Date(`${commonEndDate}T00:00:00Z`)
    holdoutDate.setUTCFullYear(holdoutDate.getUTCFullYear() - 1)
    const holdoutIndex = dates.findIndex(d => d >= isoDate(holdoutDate))
    const trainingDates = dates.slice(0, holdoutIndex)
    const simulateMetric = (p: StrategyParameters, period: string[]) => this.simulate({ dates: period, signalDates, prepared, initialCapital, transactionFee, parameters: p, startIndex: 0, collectDetails: false }).metrics
    const experiments: Array<{ id: string; name: string; parameters: StrategyParameters }> = [
      ...variants.map(({ id, name, parameters }) => ({ id, name, parameters })),
      { id: 'window5', name: '有效期5天', parameters: { ...parameters, signalWindowDays: 5 } },
      { id: 'window20', name: '有效期20天', parameters: { ...parameters, signalWindowDays: 20 } },
      { id: 'entry30', name: '首仓30分位', parameters: { ...parameters, entryPercentile: 30 } },
      { id: 'entry50', name: '首仓50分位', parameters: { ...parameters, entryPercentile: 50 } },
      { id: 'exit3', name: '转弱3天确认', parameters: { ...parameters, exitConfirmDays: 3 } },
      { id: 'staged', name: '转弱首日减半、次日退出', parameters: { ...parameters, stagedExit: true } },
      { id: 'aggregate', name: '跨档累计执行', parameters: { ...parameters, oneLevelPerDay: false } },
      { id: 'noCore', name: '不保留趋势底仓', parameters: { ...parameters, coreWeight: 0 } },
      { id: 'equityBasis', name: '按动态净资产定额', parameters: { ...parameters, capitalBasis: 'equity' } },
      { id: 'noThemeCap', name: '取消主题合计上限', parameters: { ...parameters, themeCapPercent: 1 } },
      { id: 'noCooldown', name: '取消卖后冷却期', parameters: { ...parameters, cooldownDays: 0 } },
      { id: 'noMinimum', name: '取消最低成交额', parameters: { ...parameters, minimumTrade: 0 } },
      { id: 'slippage10', name: '滑点压力：双边各10bp', parameters: { ...parameters, slippageBps: 10 } },
      { id: 'costMatchedBaseline', name: '同成本严格基线（5bp）', parameters: { ...baselineParameters, slippageBps: 5 } },
    ]
    const comparisons = experiments.map(v => {
      const runs = this.buildStartSensitivity({ dates, signalDates, prepared, initialCapital, transactionFee, parameters: v.parameters, entryDate: request.entryDate, collectDetails: false })
      return { ...v, summary: summarize(runs.map(r => r.metrics)), training: simulateMetric(v.parameters, trainingDates), validation: simulateMetric(v.parameters, dates.slice(holdoutIndex)) }
    })
    const benchmarkCurve = dates.map(date => ({ date, close: benchmark.find(b => b.date === date)!.close }))
    const trendSimulate = createTrendSimulator(prepared, benchmark, benchmarkDates, initialCapital, transactionFee)
    const startIndices = paths.map(path => dates.indexOf(path.metrics.startDate))
    const trendPaths = startIndices.map(i => trendSimulate(dates, i))
    const trendTests = [
      { id: 'trend', name: '趋势过滤·周度轮动（固定标准）', parameters: trendDefaults },
      { id: 'trend_market100', name: '大盘MA100', parameters: { ...trendDefaults, marketMa: 100 } },
      { id: 'trend_market140', name: '大盘MA140', parameters: { ...trendDefaults, marketMa: 140 } },
      { id: 'trend_asset50', name: '行业MA50', parameters: { ...trendDefaults, assetMa: 50 } },
      { id: 'trend_asset70', name: '行业MA70', parameters: { ...trendDefaults, assetMa: 70 } },
      { id: 'trend_stop6', name: '止损触发6%', parameters: { ...trendDefaults, stopLossPercent: 6 } },
      { id: 'trend_stop10', name: '止损触发10%', parameters: { ...trendDefaults, stopLossPercent: 10 } },
      { id: 'trend_no_market', name: '消融：不使用大盘过滤', parameters: { ...trendDefaults, marketFilter: false } },
      { id: 'trend_no_buffer', name: '消融：排名跌出前3即退出', parameters: { ...trendDefaults, retainRank: 3 } },
      { id: 'trend_slip10', name: '成本压力：双边10bp', parameters: { ...trendDefaults, slippageBps: 10 } },
      { id: 'trend_slip20', name: '成本压力：双边20bp', parameters: { ...trendDefaults, slippageBps: 20 } },
    ].map(v => ({
      ...v,
      main: trendSimulate(dates, 0, v.parameters, false).metrics,
      summary: summarize(startIndices.map(i => trendSimulate(dates, i, v.parameters, false).metrics)),
      training: trendSimulate(trainingDates, 0, v.parameters, false).metrics,
      validation: trendSimulate(dates.slice(holdoutIndex), 0, v.parameters, false).metrics,
    }))
    const trendWorstPath = [...trendPaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const guardedSimulate = createGuardedRrgSimulator(prepared, benchmark, benchmarkDates, initialCapital, transactionFee)
    const guardedPaths = startIndices.map(i => guardedSimulate(dates, i))
    const guardedSensitivity = makeSensitivity(guardedPaths)
    const guardedConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'guarded_rrg', name: '三层风控RRG轮动（候选策略）', parameters: guardedRrgDefaults },
      { id: 'guarded_initial', name: '研发初稿：7%止损＋10%移动保护', parameters: { ...guardedRrgDefaults, stopLossPercent: 7, trailingStopPercent: 10 } },
      { id: 'guarded_no_market', name: '消融：取消大盘仓位门', parameters: { ...guardedRrgDefaults, useMarketGate: false } },
      { id: 'guarded_no_rrg', name: '消融：取消RRG准入', parameters: { ...guardedRrgDefaults, useRrgGate: false } },
      { id: 'guarded_no_risk', name: '消融：取消账户刹车和移动保护', parameters: { ...guardedRrgDefaults, usePortfolioBrake: false, useTrailingStop: false } },
      { id: 'guarded_market_rrg', name: '组合：大盘门＋RRG（无账户刹车）', parameters: { ...guardedRrgDefaults, usePortfolioBrake: false, useTrailingStop: false } },
      { id: 'guarded_market_risk', name: '组合：大盘门＋风控（无RRG）', parameters: { ...guardedRrgDefaults, useRrgGate: false } },
      { id: 'guarded_rrg_risk', name: '组合：RRG＋风控（无大盘门）', parameters: { ...guardedRrgDefaults, useMarketGate: false } },
      { id: 'guarded_stop6', name: '扰动：成本止损6%', parameters: { ...guardedRrgDefaults, stopLossPercent: 6 } },
      { id: 'guarded_stop7', name: '扰动：成本止损7%', parameters: { ...guardedRrgDefaults, stopLossPercent: 7 } },
      { id: 'guarded_stop9', name: '扰动：成本止损9%', parameters: { ...guardedRrgDefaults, stopLossPercent: 9 } },
      { id: 'guarded_trail10', name: '扰动：移动保护10%', parameters: { ...guardedRrgDefaults, trailingStopPercent: 10 } },
      { id: 'guarded_trail14', name: '扰动：移动保护14%', parameters: { ...guardedRrgDefaults, trailingStopPercent: 14 } },
      { id: 'guarded_one_pyramid', name: '扰动：仅浮盈12%顺势加码一次', parameters: { ...guardedRrgDefaults, pyramidTriggers: [12] } },
      { id: 'guarded_no_partial', name: '扰动：不做25%部分止盈', parameters: { ...guardedRrgDefaults, partialProfitPercent: 999 } },
      { id: 'guarded_cap60', name: '扰动：强市总仓位60%', parameters: { ...guardedRrgDefaults, riskOnWeight: .6 } },
      { id: 'guarded_cap80', name: '扰动：强市总仓位80%', parameters: { ...guardedRrgDefaults, riskOnWeight: .8 } },
      { id: 'guarded_slip10', name: '成本压力：双边10bp', parameters: { ...guardedRrgDefaults, slippageBps: 10 } },
      { id: 'guarded_slip20', name: '成本压力：双边20bp', parameters: { ...guardedRrgDefaults, slippageBps: 20 } },
    ]
    const guardedTests = guardedConfigurations.map(v => ({
      ...v,
      main: guardedSimulate(dates, 0, v.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, v.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, v.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, v.parameters, false).metrics,
    }))
    const guardedWorstPath = [...guardedPaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const mainWavePaths = startIndices.map(i => guardedSimulate(dates, i, mainWaveRrgDefaults))
    const mainWaveSensitivity = makeSensitivity(mainWavePaths)
    const mainWaveConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'main_wave_rrg', name: '主升浪·波动定仓与三级止盈（候选）', parameters: mainWaveRrgDefaults },
      { id: 'main_wave_no_vol', name: '消融：固定首仓、不使用波动定仓', parameters: { ...mainWaveRrgDefaults, useVolatilitySizing: false } },
      { id: 'main_wave_no_pyramid', name: '消融：不对盈利仓顺势加码', parameters: { ...mainWaveRrgDefaults, pyramidTriggers: [] } },
      { id: 'main_wave_single_profit', name: '消融：仅25%单级止盈', parameters: { ...mainWaveRrgDefaults, profitTiers: [{ triggerPercent: 25, sellFraction: .25 }] } },
      { id: 'main_wave_no_profit', name: '消融：不分批止盈', parameters: { ...mainWaveRrgDefaults, profitTiers: [] } },
      { id: 'main_wave_strict_rrg_exit', name: '消融：RRG落后即退出', parameters: { ...mainWaveRrgDefaults, rrgExitRequiresFastMaBreak: false } },
      { id: 'main_wave_cap65', name: '扰动：强市总仓位65%', parameters: { ...mainWaveRrgDefaults, riskOnWeight: .65 } },
      { id: 'main_wave_cap85', name: '扰动：强市总仓位85%', parameters: { ...mainWaveRrgDefaults, riskOnWeight: .85 } },
      { id: 'main_wave_brake7', name: '扰动：账户刹车7%', parameters: { ...mainWaveRrgDefaults, portfolioBrakePercent: 7 } },
      { id: 'main_wave_brake9', name: '扰动：账户刹车9%', parameters: { ...mainWaveRrgDefaults, portfolioBrakePercent: 9 } },
      { id: 'main_wave_trail8', name: '扰动：最低移动保护8%', parameters: { ...mainWaveRrgDefaults, trailingStopPercent: 8 } },
      { id: 'main_wave_trail12', name: '扰动：最低移动保护12%', parameters: { ...mainWaveRrgDefaults, trailingStopPercent: 12 } },
      { id: 'main_wave_slip10', name: '成本压力：双边10bp', parameters: { ...mainWaveRrgDefaults, slippageBps: 10 } },
      { id: 'main_wave_slip20', name: '成本压力：双边20bp', parameters: { ...mainWaveRrgDefaults, slippageBps: 20 } },
    ]
    const mainWaveTests = mainWaveConfigurations.map(v => ({
      ...v,
      main: guardedSimulate(dates, 0, v.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, v.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, v.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, v.parameters, false).metrics,
    }))
    const mainWaveWorstPath = [...mainWavePaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const adaptivePaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveMainWaveRrgDefaults))
    const adaptiveSensitivity = makeSensitivity(adaptivePaths)
    const crashDefensePaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveCrashDefenseV13ADefaults))
    const crashDefenseSensitivity = makeSensitivity(crashDefensePaths)
    const crashDefenseWorstPath = [...crashDefensePaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const crashDefenseTraining = guardedSimulate(trainingDates, 0, adaptiveCrashDefenseV13ADefaults, false).metrics
    const crashDefenseValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveCrashDefenseV13ADefaults, false).metrics
    const crashDefenseRiskAssessment = buildCrashRiskAssessment(crashDefensePaths[0], benchmarkCurve, adaptiveCrashDefenseV13ADefaults)
    const crashDefenseTest = {
      id: 'adaptive_crash_defense_v13a', name: 'V1.3-A｜股灾平衡防御｜优先研究', parameters: adaptiveCrashDefenseV13ADefaults,
      main: crashDefensePaths[0].metrics, summary: crashDefenseSensitivity.summary,
      training: crashDefenseTraining, validation: crashDefenseValidation,
    }
    const dynamicUtilizationPaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveDynamicUtilizationV14Defaults))
    const dynamicUtilizationSensitivity = makeSensitivity(dynamicUtilizationPaths)
    const dynamicUtilizationWorstPath = [...dynamicUtilizationPaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const dynamicUtilizationTraining = guardedSimulate(trainingDates, 0, adaptiveDynamicUtilizationV14Defaults, false).metrics
    const dynamicUtilizationValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveDynamicUtilizationV14Defaults, false).metrics
    const dynamicUtilizationRiskAssessment = buildCrashRiskAssessment(dynamicUtilizationPaths[0], benchmarkCurve, adaptiveDynamicUtilizationV14Defaults)
    const dynamicCapConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'v14_dynamic_75_85_90', name: 'V1.4-H90｜动态75/85/90%', parameters: adaptiveDynamicUtilizationV14Defaults },
      { id: 'v14_static_75', name: 'V1.4-P01｜静态75%上限', parameters: { ...adaptiveDynamicUtilizationV14Defaults, enableDynamicRiskOnCaps: false, riskOnWeight: .75 } },
      { id: 'v14_static_85', name: 'V1.4-P02｜静态85%上限', parameters: { ...adaptiveDynamicUtilizationV14Defaults, enableDynamicRiskOnCaps: false, riskOnWeight: .85 } },
      { id: 'v14_static_90', name: 'V1.4-P03｜静态90%上限', parameters: { ...adaptiveDynamicUtilizationV14Defaults, enableDynamicRiskOnCaps: false, riskOnWeight: .90 } },
      { id: 'v14_no_crash_gate', name: 'V1.4-A01｜关闭股灾门', parameters: { ...adaptiveDynamicUtilizationV14Defaults, enableMarketCrashGate: false, exitOnMarketCrisis: false } },
      { id: 'v14_positions5', name: 'V1.4-P04｜最多5只', parameters: { ...adaptiveDynamicUtilizationV14Defaults, maximumPositions: 5 } },
      { id: 'v14_slippage10', name: 'V1.4-S01｜双边10bp', parameters: { ...adaptiveDynamicUtilizationV14Defaults, slippageBps: 10 } },
      { id: 'v14_slippage20', name: 'V1.4-S02｜双边20bp', parameters: { ...adaptiveDynamicUtilizationV14Defaults, slippageBps: 20 } },
    ]
    const dynamicCapTests = dynamicCapConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const fastTrackProbePaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveFastTrackProbeV15Defaults))
    const fastTrackProbeSensitivity = makeSensitivity(fastTrackProbePaths)
    const fastTrackProbeWorstPath = [...fastTrackProbePaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const fastTrackProbeTraining = guardedSimulate(trainingDates, 0, adaptiveFastTrackProbeV15Defaults, false).metrics
    const fastTrackProbeValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveFastTrackProbeV15Defaults, false).metrics
    const fastTrackProbeRiskAssessment = buildCrashRiskAssessment(fastTrackProbePaths[0], benchmarkCurve, adaptiveFastTrackProbeV15Defaults)
    const fastTrackConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'v15_probe_rank12_w4', name: 'V1.5-P｜前12名＋4%观察仓', parameters: adaptiveFastTrackProbeV15Defaults },
      { id: 'v15_probe_rank10', name: 'V1.5-P01｜观察范围前10名', parameters: { ...adaptiveFastTrackProbeV15Defaults, fastTrackEntryRank: 10 } },
      { id: 'v15_probe_rank15', name: 'V1.5-P02｜观察范围前15名', parameters: { ...adaptiveFastTrackProbeV15Defaults, fastTrackEntryRank: 15 } },
      { id: 'v15_probe_w2', name: 'V1.5-P03｜观察仓2%', parameters: { ...adaptiveFastTrackProbeV15Defaults, probePositionWeight: .02 } },
      { id: 'v15_probe_w6', name: 'V1.5-P04｜观察仓6%', parameters: { ...adaptiveFastTrackProbeV15Defaults, probePositionWeight: .06 } },
      { id: 'v15_probe_rrg_hard', name: 'V1.5-A01｜观察仓要求RRG硬确认', parameters: { ...adaptiveFastTrackProbeV15Defaults, probeRequiresRrg: true } },
      { id: 'v15_probe_riskoff8', name: 'V1.5-A02｜弱市观察额度8%', parameters: { ...adaptiveFastTrackProbeV15Defaults, probeRiskOffWeight: .08 } },
      { id: 'v15_probe_one', name: 'V1.5-P05｜最多1只观察仓', parameters: { ...adaptiveFastTrackProbeV15Defaults, maximumProbePositions: 1 } },
      { id: 'v15_probe_slippage10', name: 'V1.5-S01｜双边10bp', parameters: { ...adaptiveFastTrackProbeV15Defaults, slippageBps: 10 } },
      { id: 'v15_probe_slippage20', name: 'V1.5-S02｜双边20bp', parameters: { ...adaptiveFastTrackProbeV15Defaults, slippageBps: 20 } },
    ]
    const fastTrackTests = fastTrackConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const styleQualitySatellitePaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveStyleQualitySatelliteV16Defaults))
    const styleQualitySatelliteSensitivity = makeSensitivity(styleQualitySatellitePaths)
    const styleQualitySatelliteWorstPath = [...styleQualitySatellitePaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const styleQualitySatelliteTraining = guardedSimulate(trainingDates, 0, adaptiveStyleQualitySatelliteV16Defaults, false).metrics
    const styleQualitySatelliteValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveStyleQualitySatelliteV16Defaults, false).metrics
    const styleQualitySatelliteRiskAssessment = buildCrashRiskAssessment(styleQualitySatellitePaths[0], benchmarkCurve, adaptiveStyleQualitySatelliteV16Defaults)
    const styleQualityConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'v16_style_quality_satellite', name: 'V1.6-SQ｜风格广度＋质量分＋卫星仓', parameters: adaptiveStyleQualitySatelliteV16Defaults },
      { id: 'v16_no_breadth', name: 'V1.6-A01｜关闭行业广度门', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, enableIndustryBreadthRegime: false } },
      { id: 'v16_no_quality', name: 'V1.6-A02｜沿用V1.0排序', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, enableMainWaveQualityScore: false, minimumSatelliteQualityScore: -999 } },
      { id: 'v16_no_satellite', name: 'V1.6-A03｜关闭卫星仓', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, enableFastTrackProbe: false } },
      { id: 'v16_breadth_25_15', name: 'V1.6-P01｜广度25/15%', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, breadthRiskOnPercent: 25, breadthRecoveryPercent: 15 } },
      { id: 'v16_quality_0', name: 'V1.6-P02｜卫星质量门0分', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, minimumSatelliteQualityScore: 0 } },
      { id: 'v16_slippage10', name: 'V1.6-S01｜双边10bp', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, slippageBps: 10 } },
      { id: 'v16_slippage20', name: 'V1.6-S02｜双边20bp', parameters: { ...adaptiveStyleQualitySatelliteV16Defaults, slippageBps: 20 } },
    ]
    const styleQualityTests = styleQualityConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const crashOverlayPaths = startIndices.map(i => guardedSimulate(dates, i, adaptiveCrashOverlayV17CDefaults))
    const crashOverlaySensitivity = makeSensitivity(crashOverlayPaths)
    const crashOverlayWorstPath = [...crashOverlayPaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const crashOverlayTraining = guardedSimulate(trainingDates, 0, adaptiveCrashOverlayV17CDefaults, false).metrics
    const crashOverlayValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveCrashOverlayV17CDefaults, false).metrics
    const baselineValidation = guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveMainWaveRrgDefaults, false).metrics
    const crashOverlayRiskAssessment = buildCrashRiskAssessment(crashOverlayPaths[0], benchmarkCurve, adaptiveCrashOverlayV17CDefaults)
    const crashOverlayConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'v17c_dual_confirm', name: 'V1.7-C｜双确认危机覆盖层', parameters: adaptiveCrashOverlayV17CDefaults },
      { id: 'v17c_breadth60', name: 'V1.7-P01｜广度压力60%', parameters: { ...adaptiveCrashOverlayV17CDefaults, crashBreadthBelowFastMaPercent: 60 } },
      { id: 'v17c_breadth80', name: 'V1.7-P02｜广度压力80%', parameters: { ...adaptiveCrashOverlayV17CDefaults, crashBreadthBelowFastMaPercent: 80 } },
      { id: 'v17c_catastrophic4', name: 'V1.7-P03｜单日直通4%', parameters: { ...adaptiveCrashOverlayV17CDefaults, marketCrisisReturn1dPercent: 4 } },
      { id: 'v17c_recovery2', name: 'V1.7-P04｜恢复确认2日', parameters: { ...adaptiveCrashOverlayV17CDefaults, crashRecoveryConfirmDays: 2 } },
      { id: 'v17c_no_breadth', name: 'V1.7-A01｜取消广度双确认', parameters: { ...adaptiveCrashOverlayV17CDefaults, enableDualConfirmationCrashOverlay: false } },
      { id: 'v17c_slippage10', name: 'V1.7-S01｜双边10bp', parameters: { ...adaptiveCrashOverlayV17CDefaults, slippageBps: 10 } },
      { id: 'v17c_slippage20', name: 'V1.7-S02｜双边20bp', parameters: { ...adaptiveCrashOverlayV17CDefaults, slippageBps: 20 } },
    ]
    const crashOverlayTests = crashOverlayConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const adaptiveConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'adaptive_main_wave_rrg', name: 'V1.0｜防守基准｜日度事件准入', parameters: adaptiveMainWaveRrgDefaults },
      { id: 'adaptive_unconditional_daily', name: 'V1.0-A01｜消融｜无条件日度扫描', parameters: { ...adaptiveMainWaveRrgDefaults, eventDrivenDailyEntry: false } },
      { id: 'adaptive_weekly', name: 'V1.0-A02｜消融｜仅周度准入', parameters: { ...adaptiveMainWaveRrgDefaults, dailyEntry: false } },
      { id: 'adaptive_weekly_cap55', name: 'V1.0-S01｜压力｜周度准入＋强市55%', parameters: { ...adaptiveMainWaveRrgDefaults, dailyEntry: false, riskOnWeight: .55, recoveryWeight: .25 } },
      { id: 'adaptive_rrg_gate', name: 'V1.0-A03｜消融｜RRG硬门槛', parameters: { ...adaptiveMainWaveRrgDefaults, rrgAsScore: false } },
      { id: 'adaptive_one_theme', name: 'V1.0-A04｜消融｜每产业簇仅一只', parameters: { ...adaptiveMainWaveRrgDefaults, maximumPositionsPerTheme: 1 } },
      { id: 'adaptive_no_rank_rotation', name: 'V1.0-A05｜消融｜关闭排名换仓', parameters: { ...adaptiveMainWaveRrgDefaults, useRankRotation: false } },
      { id: 'adaptive_riskoff10', name: 'V1.0-P01｜参数｜弱市观察仓10%', parameters: { ...adaptiveMainWaveRrgDefaults, riskOffWeight: .10 } },
      { id: 'adaptive_cap55', name: 'V1.0-P02｜参数｜强市仓位55%', parameters: { ...adaptiveMainWaveRrgDefaults, riskOnWeight: .55, recoveryWeight: .25 } },
      { id: 'adaptive_cap75', name: 'V1.0-P03｜参数｜强市仓位75%', parameters: { ...adaptiveMainWaveRrgDefaults, riskOnWeight: .75, recoveryWeight: .35 } },
      { id: 'adaptive_risk06', name: 'V1.0-P04｜参数｜单笔风险0.6%', parameters: { ...adaptiveMainWaveRrgDefaults, riskPerTrade: .006, maximumPositionWeight: .08, pyramidStepWeight: .05 } },
      { id: 'adaptive_balanced', name: 'V1.0-C01｜组合｜强市55%＋8%止损', parameters: { ...adaptiveMainWaveRrgDefaults, riskOnWeight: .55, recoveryWeight: .25, riskOffWeight: 0, stopLossPercent: 8 } },
      { id: 'adaptive_balanced_risk06', name: 'V1.0-C02｜组合｜C01＋单笔风险0.6%', parameters: { ...adaptiveMainWaveRrgDefaults, riskOnWeight: .55, recoveryWeight: .25, riskOffWeight: 0, stopLossPercent: 8, riskPerTrade: .006, maximumPositionWeight: .08, pyramidStepWeight: .05 } },
      { id: 'adaptive_risk06_stop8', name: 'V1.0-C03｜组合｜风险0.6%＋止损8%', parameters: { ...adaptiveMainWaveRrgDefaults, stopLossPercent: 8, riskPerTrade: .006, maximumPositionWeight: .08, pyramidStepWeight: .05 } },
      { id: 'adaptive_stop6', name: 'V1.0-P05｜参数｜成本止损6%', parameters: { ...adaptiveMainWaveRrgDefaults, stopLossPercent: 6 } },
      { id: 'adaptive_stop7', name: 'V1.0-P06｜参数｜成本止损7%', parameters: { ...adaptiveMainWaveRrgDefaults, stopLossPercent: 7 } },
      { id: 'adaptive_slip10', name: 'V1.0-S02｜成本压力｜双边10bp', parameters: { ...adaptiveMainWaveRrgDefaults, slippageBps: 10 } },
      { id: 'adaptive_slip20', name: 'V1.0-S03｜成本压力｜双边20bp', parameters: { ...adaptiveMainWaveRrgDefaults, slippageBps: 20 } },
    ]
    const adaptiveTests = adaptiveConfigurations.map(v => ({
      ...v,
      main: guardedSimulate(dates, 0, v.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, v.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, v.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, v.parameters, false).metrics,
    }))
    const adaptiveWorstPath = [...adaptivePaths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
    const mainWaveRecall = this.measureMainWaveRecall(prepared, adaptivePaths[0], dates)
    const previousMainWaveRecall = this.measureMainWaveRecall(prepared, mainWavePaths[0], dates)
    const highWaveConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'adaptive_growth_12', name: 'V1.0-G12｜增长版｜回撤审查15%', parameters: adaptiveGrowth12Defaults },
      { id: 'adaptive_peak_16', name: 'V1.0-H16｜高波峰版｜回撤审查17%', parameters: adaptivePeak16Defaults },
      { id: 'adaptive_peak_20', name: 'V1.0-H20｜进取高波峰版｜回撤审查20%', parameters: adaptivePeak20Defaults },
      { id: 'adaptive_conviction', name: 'V1.0-CV｜高置信度集中版', parameters: adaptiveConvictionDefaults },
      { id: 'adaptive_selective', name: 'V1.0-SL｜精选冷却版', parameters: adaptiveSelectiveDefaults },
      { id: 'adaptive_rank_weighted', name: 'V1.0-RW｜排名加权版', parameters: adaptiveRankWeightedDefaults },
    ]
    const highWaveCandidates = highWaveConfigurations.map(candidate => {
      const paths = startIndices.map(i => guardedSimulate(dates, i, candidate.parameters))
      const sensitivity = makeSensitivity(paths)
      const worstPath = [...paths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
      return {
        ...candidate,
        paths,
        main: paths[0],
        sensitivity,
        recall: this.measureMainWaveRecall(prepared, paths[0], dates),
        mainFailures: analyzeTrendFailures(paths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(worstPath, benchmark),
        lossStartCount: paths.filter(path => path.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: paths.filter(path => path.metrics.tradeCount === 0).length,
      }
    })
    const highWaveTests = highWaveCandidates.map(candidate => ({
      id: candidate.id,
      name: candidate.name,
      parameters: candidate.parameters,
      main: candidate.main.metrics,
      summary: candidate.sensitivity.summary,
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const repairConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'adaptive_repair_early', name: 'V1.1-R01｜修复实验｜早期修复仓15%', parameters: { ...adaptiveMainWaveRrgDefaults, enableEarlyRecovery: true, earlyRecoveryWeight: .15 } },
      { id: 'adaptive_repair_breadth', name: 'V1.1-R02｜修复实验｜广度确认＋日限2只', parameters: { ...adaptiveMainWaveRrgDefaults, dailyBreadthMinimumPercent: 12, maximumNewPositionsPerDay: 2 } },
      { id: 'adaptive_repair_corr', name: 'V1.1-R03｜修复实验｜20日相关性0.82限仓', parameters: { ...adaptiveMainWaveRrgDefaults, maximumEntryCorrelation: .82, maximumCorrelatedPeers: 1 } },
      { id: 'adaptive_repair_loss', name: 'V1.1-R04｜修复实验｜个券冷却7日＋五连亏暂停', parameters: { ...adaptiveMainWaveRrgDefaults, lossReentryCooldownDays: 7, consecutiveLossLimit: 5, lossStreakCooldownDays: 10 } },
      { id: 'adaptive_hybrid_v11', name: 'V1.1｜组合修复候选｜双速准入＋相关性风控', parameters: adaptiveHybridV11Defaults },
      { id: 'adaptive_hybrid_v11_no_corr', name: 'V1.1-A01｜消融｜组合修复但关闭相关性限仓', parameters: { ...adaptiveHybridV11Defaults, maximumEntryCorrelation: 1, maximumCorrelatedPeers: 99 } },
      { id: 'adaptive_hybrid_v11_breadth8', name: 'V1.1-P01｜参数｜广度阈值8%', parameters: { ...adaptiveHybridV11Defaults, dailyBreadthMinimumPercent: 8 } },
      { id: 'adaptive_hybrid_v11_breadth16', name: 'V1.1-P02｜参数｜广度阈值16%', parameters: { ...adaptiveHybridV11Defaults, dailyBreadthMinimumPercent: 16 } },
      { id: 'adaptive_repair_rank10', name: 'V1.2-R01｜修复实验｜准入前10＋日限2只', parameters: { ...adaptiveMainWaveRrgDefaults, entryRank: 10, retainRank: 12, maximumNewPositionsPerDay: 2 } },
      { id: 'adaptive_repair_rank10_cool7', name: 'V1.2-R02｜修复实验｜前10准入＋个券冷却7日', parameters: { ...adaptiveMainWaveRrgDefaults, entryRank: 10, retainRank: 12, maximumNewPositionsPerDay: 2, lossReentryCooldownDays: 7 } },
      { id: 'adaptive_repair_fast10', name: 'V1.2-R03｜修复实验｜MA10＋10日动量', parameters: { ...adaptiveMainWaveRrgDefaults, assetMa: 10, assetFastMa: 5, shortMomentum: 10, longMomentum: 40, entryRank: 8, retainRank: 11, maximumNewPositionsPerDay: 2 } },
      { id: 'adaptive_repair_recovery45', name: 'V1.2-R04｜修复实验｜修复期仓位45%', parameters: { ...adaptiveMainWaveRrgDefaults, enableEarlyRecovery: true, earlyRecoveryWeight: .15, recoveryWeight: .45 } },
      { id: 'adaptive_repair_recovery45_brake7', name: 'V1.2-R07｜局部压力｜修复期45%＋账户刹车7%', parameters: { ...adaptiveMainWaveRrgDefaults, enableEarlyRecovery: true, earlyRecoveryWeight: .15, recoveryWeight: .45, portfolioBrakePercent: 7 } },
      { id: 'adaptive_repair_recovery45_risk07', name: 'V1.2-R08｜局部压力｜修复期45%＋单笔风险0.7%', parameters: { ...adaptiveMainWaveRrgDefaults, enableEarlyRecovery: true, earlyRecoveryWeight: .15, recoveryWeight: .45, riskPerTrade: .007, maximumPositionWeight: .09, pyramidStepWeight: .05 } },
      { id: 'adaptive_repair_rank10_cap75', name: 'V1.2-R05｜修复实验｜前10准入＋强市75%', parameters: { ...adaptiveMainWaveRrgDefaults, entryRank: 10, retainRank: 12, maximumNewPositionsPerDay: 2, riskOnWeight: .75, recoveryWeight: .40 } },
      { id: 'adaptive_repair_soft_corr', name: 'V1.2-R06｜修复实验｜相关性0.90至多2个同向仓', parameters: { ...adaptiveMainWaveRrgDefaults, maximumEntryCorrelation: .90, maximumCorrelatedPeers: 2 } },
    ]
    const repairCandidates = repairConfigurations.map(candidate => {
      const paths = startIndices.map(i => guardedSimulate(dates, i, candidate.parameters))
      const sensitivity = makeSensitivity(paths)
      const worstPath = [...paths].sort((a, b) => a.metrics.totalReturnPercent - b.metrics.totalReturnPercent)[0]
      return {
        ...candidate,
        paths,
        main: paths[0],
        sensitivity,
        recall: this.measureMainWaveRecall(prepared, paths[0], dates),
        mainFailures: analyzeTrendFailures(paths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(worstPath, benchmark),
        lossStartCount: paths.filter(path => path.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: paths.filter(path => path.metrics.tradeCount === 0).length,
        training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
        validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
      }
    })
    const repairTests = repairCandidates.map(candidate => ({ id: candidate.id, name: candidate.name, parameters: candidate.parameters, main: candidate.main.metrics, summary: candidate.sensitivity.summary, training: candidate.training, validation: candidate.validation }))
    const convictionConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'conviction_long0', name: '高置信度扰动：60日动量>0%', parameters: { ...adaptiveConvictionDefaults, minimumLongMomentumPercent: 0 } },
      { id: 'conviction_long3', name: '高置信度扰动：60日动量>3%', parameters: { ...adaptiveConvictionDefaults, minimumLongMomentumPercent: 3 } },
      { id: 'conviction_long8', name: '高置信度扰动：60日动量>8%', parameters: { ...adaptiveConvictionDefaults, minimumLongMomentumPercent: 8 } },
      { id: 'conviction_positions3', name: '高置信度扰动：最多3只', parameters: { ...adaptiveConvictionDefaults, maximumPositions: 3 } },
      { id: 'conviction_positions5', name: '高置信度扰动：最多5只', parameters: { ...adaptiveConvictionDefaults, maximumPositions: 5 } },
      { id: 'conviction_daily1', name: '高置信度扰动：每日最多1个新仓', parameters: { ...adaptiveConvictionDefaults, maximumNewPositionsPerDay: 1 } },
      { id: 'conviction_cap65', name: '高置信度扰动：强市仓佥65%', parameters: { ...adaptiveConvictionDefaults, riskOnWeight: .65 } },
    ]
    const convictionTests = convictionConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const selectiveConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'selective_cooldown_only', name: '精选轮动消融：仅亏损冷却20日', parameters: { ...adaptiveGrowth12Defaults, lossReentryCooldownDays: 20 } },
      { id: 'selective_daily2_only', name: '精选轮动消融：仅每日最多2个新仓', parameters: { ...adaptiveGrowth12Defaults, maximumNewPositionsPerDay: 2 } },
      { id: 'selective_rank6_combined', name: '精选轮动组合：前6＋冷却＋日限2个', parameters: { ...adaptiveGrowth12Defaults, lossReentryCooldownDays: 20, maximumNewPositionsPerDay: 2 } },
      { id: 'selective_cooldown10', name: '精选轮动扰动：亏损冷却10日', parameters: { ...adaptiveSelectiveDefaults, lossReentryCooldownDays: 10 } },
      { id: 'selective_cooldown30', name: '精选轮动扰动：亏损冷却30日', parameters: { ...adaptiveSelectiveDefaults, lossReentryCooldownDays: 30 } },
      { id: 'selective_daily1', name: '精选轮动扰动：每日最多1个新仓', parameters: { ...adaptiveSelectiveDefaults, maximumNewPositionsPerDay: 1 } },
      { id: 'selective_daily3', name: '精选轮动扰动：每日最多3个新仓', parameters: { ...adaptiveSelectiveDefaults, maximumNewPositionsPerDay: 3 } },
      { id: 'selective_momentum0', name: '精选轮动扰动：20日动量>0%', parameters: { ...adaptiveSelectiveDefaults, minimumShortMomentumPercent: 0 } },
    ]
    const selectiveTests = selectiveConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const rankWeightedConfigurations: Array<{ id: string; name: string; parameters: GuardedRrgParameters }> = [
      { id: 'rank_weighted_balanced', name: '排名加权扰动：平衡梯度', parameters: { ...adaptiveRankWeightedDefaults, rankSizingMultipliers: [1.40, 1.15, .85, .65, .50] } },
      { id: 'rank_weighted_steep', name: '排名加权扰动：陡峭梯度', parameters: { ...adaptiveRankWeightedDefaults, rankSizingMultipliers: [1.60, 1.25, .75, .50, .35] } },
      { id: 'rank_weighted_top4', name: '排名加权扰动：仅前4', parameters: { ...adaptiveRankWeightedDefaults, entryRank: 4, rankSizingMultipliers: [1.40, 1.15, .80, .55] } },
      { id: 'rank_weighted_daily2', name: '排名加权扰动：日限2个', parameters: { ...adaptiveRankWeightedDefaults, maximumNewPositionsPerDay: 2 } },
    ]
    const rankWeightedTests = rankWeightedConfigurations.map(candidate => ({
      ...candidate,
      main: guardedSimulate(dates, 0, candidate.parameters, false).metrics,
      summary: summarize(startIndices.map(i => guardedSimulate(dates, i, candidate.parameters, false).metrics)),
      training: guardedSimulate(trainingDates, 0, candidate.parameters, false).metrics,
      validation: guardedSimulate(dates.slice(holdoutIndex), 0, candidate.parameters, false).metrics,
    }))
    const passiveBenchmarks = [0.6, 1].map(weight => {
      const passivePaths = startIndices.map(index => {
        const start = dates[index], usable = prepared.filter(t => (t.barByDate.get(start)?.open || 0) > 0)
        let cash = initialCapital
        const holdings = usable.map(t => {
          const open = t.barByDate.get(start)!.open, price = open * 1.0005
          const budget = initialCapital * weight / prepared.length - transactionFee
          const shares = Math.max(0, Math.floor(budget / price / 100) * 100)
          if (shares) cash -= shares * price + transactionFee
          return { target: t, shares }
        })
        let peak = initialCapital, dd = 0
        const curve = dates.slice(index).map(date => {
          const investedValue = holdings.reduce((sum, h) => sum + h.shares * (h.target.barByDate.get(date)?.close || h.target.bars.slice().reverse().find(b => b.date <= date)?.close || 0), 0)
          const equity = cash + investedValue; peak = Math.max(peak, equity); dd = Math.max(dd, (peak - equity) / peak * 100)
          return { date, equity: round(equity), cash: round(cash), investedValue: round(investedValue), drawdownPercent: round((peak - equity) / peak * 100, 4) }
        })
        return { startDate: start, finalCapital: curve.at(-1)!.equity, totalReturnPercent: round((curve.at(-1)!.equity / initialCapital - 1) * 100), maxDrawdownPercent: round(dd), equityCurve: curve }
      })
      return { id: `equal_weight_${weight}`, name: `初始${weight * 100}%行业ETF等权持有`, method: '每个起点开盘买入同一ETF池，整数100份，买入每笔10元+5bp滑点，余额现金零利息；不再平衡、不强制期末卖出。缺失开盘价对应份额留现金。仅初始股票仓位相近，不代表风险或平均仓位完全一致。', paths: passivePaths }
    })

    return {
      schemaVersion: 'fams.relative_rotation.industry_etf_backtest.v1',
      generatedAt: new Date().toISOString(),
      study: {
        id: study.id,
        name: study.name,
        market: study.market,
        targetCount: registry.length,
        sourceStudyTargetCount: study.targets.length,
        eligibleTargetCount: prepared.length,
        benchmark: { symbol: BENCHMARK_SYMBOL, name: '沪深300价格指数' },
      },
      dataQuality: {
        snapshotHash: createHash('sha256').update(JSON.stringify({ assetRows, benchmarkRows })).digest('hex'),
        dataSnapshotEndDate: commonEndDate,
        analysisStartDate: dates[0],
        analysisEndDate: dates.at(-1),
        requestedYears: years,
        canonicalDataOnly: true,
        excluded,
        currentScreen: screen,
        currentScreenStrategy: 'legacy_rrg_v3_observation_only',
      },
      strategy: {
        version: 'industry_etf_rotation_rules.v15.dual_confirm_crash_overlay_research',
        name: 'A股行业ETF轮动策略',
        execution: 'signal_at_close_execute_next_trading_day_open',
        initialCapital,
        transactionFee,
        currency: 'CNY',
        parameters: adaptiveMainWaveRrgDefaults,
        rules: adaptiveMainWaveRrgStandards,
        legacyRules: [
          '改善→领先后10个交易日内有效，转弱失效；连续5日站上MA10且年度分位在(10,40]时，投入初始本金10%。',
          '持仓处于改善或领先、连续5日站上MA10且上跨35/40/45/50/55分位，加仓总初始资金10%；每标的每日最多一档，其余跨档作废不追补。',
          '年度分位不高于10或RRG落后/弱化时停止加仓；连续2个交易日转弱后退出。10分位是停加仓线，不是硬止损线。',
          '向上跨60至100分位每5档止盈5%，每天最多执行一档，其余跨档当日作废不追补；保留初始本金5%的趋势底仓，转弱仍全部退出。',
          '任意卖出后每日持续扫描再配置：改善/领先、5日站上MA10、分位(10,60]；同标的每次卖出后冷却5个交易日，冷却后再买仍须新的均线确认序列。',
          '初始本金定额；单ETF30%、最多4只、现金保留10%、同主题40%；每笔至少2000元（风险清仓除外），固定手续费10元，买卖各5bp不利滑点。',
        ],
        limitations: [
          '使用前复权日线和沪深300价格指数；加入假设滑点，但未模拟ETF申赎、盘口容量、分红现金流、涨跌停成交约束。现金利息为零。',
          '信号只使用当日及以前收盘数据，并在下一交易日开盘成交；未使用未来价格。',
          '这是一项历史研究，不构成投资建议；当前筛选与三年回测的可共同估值截止日可能不同。',
          '三年沪深300样本未包含30%级回撤；股灾防护结论只能来自合成压力边界，不是历史实证。',
        ],
      },
      main: adaptivePaths[0],
      variants: [
        { id: 'adaptive_main_wave_rrg', name: 'V1.0｜现行基准｜日度事件准入', parameters: adaptiveMainWaveRrgDefaults, main: adaptivePaths[0], entrySensitivity: adaptiveSensitivity, crashRiskAssessment: buildCrashRiskAssessment(adaptivePaths[0], benchmarkCurve, adaptiveMainWaveRrgDefaults) },
        { id: 'adaptive_dynamic_utilization_v14', name: 'V1.4-H90｜动态高仓位75/85/90%｜研究候选', parameters: adaptiveDynamicUtilizationV14Defaults, main: dynamicUtilizationPaths[0], entrySensitivity: dynamicUtilizationSensitivity, crashRiskAssessment: dynamicUtilizationRiskAssessment },
        { id: 'adaptive_fast_track_probe_v15', name: 'V1.5-P｜快速观察仓准入｜研究候选', parameters: adaptiveFastTrackProbeV15Defaults, main: fastTrackProbePaths[0], entrySensitivity: fastTrackProbeSensitivity, crashRiskAssessment: fastTrackProbeRiskAssessment },
        { id: 'adaptive_style_quality_satellite_v16', name: 'V1.6-SQ｜风格广度＋质量分＋卫星仓｜研究候选', parameters: adaptiveStyleQualitySatelliteV16Defaults, main: styleQualitySatellitePaths[0], entrySensitivity: styleQualitySatelliteSensitivity, crashRiskAssessment: styleQualitySatelliteRiskAssessment },
        { id: 'adaptive_crash_overlay_v17c', name: 'V1.7-C｜V1.0＋双确认危机覆盖层｜研究候选', parameters: adaptiveCrashOverlayV17CDefaults, main: crashOverlayPaths[0], entrySensitivity: crashOverlaySensitivity, crashRiskAssessment: crashOverlayRiskAssessment },
      ],
      adaptiveMainWaveResearch: {
        version: 'a_share_industry_etf_rotation.v1.7.dual_confirm_crash_overlay_research', implementationVersion: guardedRrgImplementationVersion, standards: adaptiveMainWaveRrgStandards,
        specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveMainWaveRrgDefaults, adaptiveMainWaveRrgStandards, registry })).digest('hex'),
        comparisons: adaptiveTests,
        assessment: {
          targetAnnualizedReturnPercent: 15, targetMaximumDrawdownPercent: 10,
          mainMeetsAnnualTarget: (adaptivePaths[0].metrics.annualizedReturnPercent || -Infinity) >= 15,
          mainMeetsDrawdownTarget: adaptivePaths[0].metrics.maxDrawdownPercent <= 10,
          allStartWorstDrawdownWithinTarget: adaptiveSensitivity.summary.worstDrawdownPercent <= 10,
          mainReturnAbovePrevious: adaptivePaths[0].metrics.totalReturnPercent > mainWavePaths[0].metrics.totalReturnPercent,
          mainDrawdownBelowPrevious: adaptivePaths[0].metrics.maxDrawdownPercent < mainWavePaths[0].metrics.maxDrawdownPercent,
          liveUseValidated: false,
          conclusion: '新版扩展视野并改善准入时效，但必须同时查看主升浪召回率、多起点回撤、末一年和成本压力，不按单一最高收益择参数。',
        },
        registry: {
          version: 'cn_industry_etf_registry.v2.fifteenth_five_year_plan', total: registry.length, eligible: prepared.length,
          dynamicAdmissionMinimumTradingDays: 80,
          policyCoverage: industryEtfPolicyCoverage,
          entries: registry.map(item => {
            const bars = barsBySymbol.get(item.symbol) || []
            return { ...item, sampleDays: bars.filter(bar => bar.date <= commonEndDate).length, firstDate: bars[0]?.date || null, latestDate: bars.at(-1)?.date || null, eligible: prepared.some(target => target.symbol === item.symbol) }
          }),
        },
        mainWaveRecall,
        previousMainWaveRecall,
        highWaveCandidates: highWaveCandidates.map(candidate => ({
          id: candidate.id,
          name: candidate.name,
          parameters: candidate.parameters,
          main: candidate.main.metrics,
          summary: candidate.sensitivity.summary,
          recall: candidate.recall,
          mainFailures: candidate.mainFailures,
          worstStartFailures: candidate.worstStartFailures,
          lossStartCount: candidate.lossStartCount,
          zeroTradeStartCount: candidate.zeroTradeStartCount,
          passesReviewLine: candidate.sensitivity.summary.worstDrawdownPercent <= candidate.parameters.evaluationMaxDrawdownPercent,
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, candidate: candidate.parameters, registry })).digest('hex'),
        })),
        repairCandidates: repairCandidates.map(candidate => ({
          id: candidate.id,
          name: candidate.name,
          parameters: candidate.parameters,
          main: candidate.main.metrics,
          summary: candidate.sensitivity.summary,
          recall: candidate.recall,
          mainFailures: candidate.mainFailures,
          worstStartFailures: candidate.worstStartFailures,
          lossStartCount: candidate.lossStartCount,
          zeroTradeStartCount: candidate.zeroTradeStartCount,
          training: candidate.training,
          validation: candidate.validation,
          passesTenPercentLine: candidate.sensitivity.summary.worstDrawdownPercent <= 10,
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, candidate: candidate.parameters, registry })).digest('hex'),
        })),
        recommendation: {
          variantId: 'adaptive_main_wave_rrg',
          status: 'crash_overlay_v17c_researched_not_promoted',
          rationale: `V1.7-C累计收益${round(crashOverlayPaths[0].metrics.totalReturnPercent, 2)}%、年化${round(crashOverlayPaths[0].metrics.annualizedReturnPercent || 0, 2)}%、最大回撤${round(crashOverlayPaths[0].metrics.maxDrawdownPercent, 2)}%、跨起点最差回撤${round(crashOverlaySensitivity.summary.worstDrawdownPercent, 2)}%；V1.0分别为${round(adaptivePaths[0].metrics.totalReturnPercent, 2)}%、${round(adaptivePaths[0].metrics.annualizedReturnPercent || 0, 2)}%、${round(adaptivePaths[0].metrics.maxDrawdownPercent, 2)}%和${round(adaptiveSensitivity.summary.worstDrawdownPercent, 2)}%。危机覆盖层只完成当前三年历史与合成压力研究，样本不含30%级股灾，也未模拟连续跌停和流动性冻结，因此不晋升；V1.0继续作为现行基准。`,
        },
        repairAssessment: {
          testedCandidateCount: repairCandidates.length,
          promotedVariantId: null,
          baselineVariantId: 'adaptive_main_wave_rrg',
          returnImprovementCandidateId: 'adaptive_repair_recovery45',
          drawdownImprovementCandidateId: 'adaptive_hybrid_v11',
          conclusion: '扩大准入速度显著增加假突破；相关性硬限仓降低尾部回撤但牺牲收益；提高修复期仓位只改善整段收益，未改善末一年。保留V1.0并冻结参数做前瞻验证。',
        },
        convictionRobustness: convictionTests,
        selectiveRobustness: selectiveTests,
        rankWeightedRobustness: rankWeightedTests,
        mainFailures: analyzeTrendFailures(adaptivePaths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(adaptiveWorstPath, benchmark),
        lossStartCount: adaptivePaths.filter(path => path.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: adaptivePaths.filter(path => path.metrics.tradeCount === 0).length,
        executionEvidence: {
          pyramidTradeCount: adaptivePaths[0].trades.filter(trade => trade.reason.startsWith('winner_pyramid_')).length,
          profitTakingTradeCount: adaptivePaths[0].trades.filter(trade => trade.reason.startsWith('partial_profit_')).length,
          profitTakingByTier: Object.fromEntries(adaptiveMainWaveRrgDefaults.profitTiers.map(tier => [String(tier.triggerPercent), adaptivePaths[0].trades.filter(trade => trade.reason === `partial_profit_${tier.triggerPercent}pct`).length])),
        },
        crashRiskAssessment: buildCrashRiskAssessment(adaptivePaths[0], benchmarkCurve, adaptiveMainWaveRrgDefaults),
        crashDefenseResearch: {
          id: 'adaptive_crash_defense_v13a',
          name: 'V1.3-A｜股灾平衡防御｜优先研究',
          status: 'research_candidate_not_promoted',
          parameters: adaptiveCrashDefenseV13ADefaults,
          standards: adaptiveCrashDefenseV13AStandards,
          main: crashDefensePaths[0].metrics,
          summary: crashDefenseSensitivity.summary,
          training: crashDefenseTraining,
          validation: crashDefenseValidation,
          recall: this.measureMainWaveRecall(prepared, crashDefensePaths[0], dates),
          mainFailures: analyzeTrendFailures(crashDefensePaths[0], benchmark),
          worstStartFailures: analyzeTrendFailures(crashDefenseWorstPath, benchmark),
          lossStartCount: crashDefensePaths.filter(path => path.metrics.totalReturnPercent < 0).length,
          zeroTradeStartCount: crashDefensePaths.filter(path => path.metrics.tradeCount === 0).length,
          crashRiskAssessment: crashDefenseRiskAssessment,
          comparisonToV10: {
            totalReturnDifferencePercent: round(crashDefensePaths[0].metrics.totalReturnPercent - adaptivePaths[0].metrics.totalReturnPercent, 4),
            annualizedReturnDifferencePercent: round((crashDefensePaths[0].metrics.annualizedReturnPercent || 0) - (adaptivePaths[0].metrics.annualizedReturnPercent || 0), 4),
            maximumDrawdownDifferencePercent: round(crashDefensePaths[0].metrics.maxDrawdownPercent - adaptivePaths[0].metrics.maxDrawdownPercent, 4),
            worstStartDrawdownDifferencePercent: round(crashDefenseSensitivity.summary.worstDrawdownPercent - adaptiveSensitivity.summary.worstDrawdownPercent, 4),
          },
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveCrashDefenseV13ADefaults, adaptiveCrashDefenseV13AStandards, registry })).digest('hex'),
        },
        dynamicUtilizationResearch: {
          id: 'adaptive_dynamic_utilization_v14',
          name: 'V1.4-H90｜动态高仓位75/85/90%｜研究候选',
          status: 'full_backtest_complete_not_forward_validated',
          parameters: adaptiveDynamicUtilizationV14Defaults,
          standards: adaptiveDynamicUtilizationV14Standards,
          main: dynamicUtilizationPaths[0].metrics,
          summary: dynamicUtilizationSensitivity.summary,
          training: dynamicUtilizationTraining,
          validation: dynamicUtilizationValidation,
          recall: this.measureMainWaveRecall(prepared, dynamicUtilizationPaths[0], dates),
          mainFailures: analyzeTrendFailures(dynamicUtilizationPaths[0], benchmark),
          worstStartFailures: analyzeTrendFailures(dynamicUtilizationWorstPath, benchmark),
          lossStartCount: dynamicUtilizationPaths.filter(path => path.metrics.totalReturnPercent < 0).length,
          zeroTradeStartCount: dynamicUtilizationPaths.filter(path => path.metrics.tradeCount === 0).length,
          crashRiskAssessment: dynamicUtilizationRiskAssessment,
          comparisons: dynamicCapTests,
          comparisonToV10: {
            totalReturnDifferencePercent: round(dynamicUtilizationPaths[0].metrics.totalReturnPercent - adaptivePaths[0].metrics.totalReturnPercent, 4),
            annualizedReturnDifferencePercent: round((dynamicUtilizationPaths[0].metrics.annualizedReturnPercent || 0) - (adaptivePaths[0].metrics.annualizedReturnPercent || 0), 4),
            maximumDrawdownDifferencePercent: round(dynamicUtilizationPaths[0].metrics.maxDrawdownPercent - adaptivePaths[0].metrics.maxDrawdownPercent, 4),
            averageExposureDifferencePercent: round(dynamicUtilizationPaths[0].metrics.averageExposurePercent - adaptivePaths[0].metrics.averageExposurePercent, 4),
            worstStartDrawdownDifferencePercent: round(dynamicUtilizationSensitivity.summary.worstDrawdownPercent - adaptiveSensitivity.summary.worstDrawdownPercent, 4),
          },
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveDynamicUtilizationV14Defaults, adaptiveDynamicUtilizationV14Standards, registry })).digest('hex'),
        },
        fastTrackProbeResearch: {
          id: 'adaptive_fast_track_probe_v15',
          name: 'V1.5-P｜快速观察仓准入｜研究候选',
          status: 'full_backtest_complete_not_forward_validated',
          parameters: adaptiveFastTrackProbeV15Defaults,
          standards: adaptiveFastTrackProbeV15Standards,
          main: fastTrackProbePaths[0].metrics,
          summary: fastTrackProbeSensitivity.summary,
          training: fastTrackProbeTraining,
          validation: fastTrackProbeValidation,
          recall: this.measureMainWaveRecall(prepared, fastTrackProbePaths[0], dates),
          mainFailures: analyzeTrendFailures(fastTrackProbePaths[0], benchmark),
          worstStartFailures: analyzeTrendFailures(fastTrackProbeWorstPath, benchmark),
          lossStartCount: fastTrackProbePaths.filter(path => path.metrics.totalReturnPercent < 0).length,
          zeroTradeStartCount: fastTrackProbePaths.filter(path => path.metrics.tradeCount === 0).length,
          crashRiskAssessment: fastTrackProbeRiskAssessment,
          comparisons: fastTrackTests,
          executionEvidence: {
            probeEntryCount: fastTrackProbePaths[0].trades.filter(trade => trade.reason === 'fast_track_probe').length,
            probePromotionCount: fastTrackProbePaths[0].trades.filter(trade => trade.reason === 'fast_track_probe_promotion').length,
          },
          comparisonToV10: {
            totalReturnDifferencePercent: round(fastTrackProbePaths[0].metrics.totalReturnPercent - adaptivePaths[0].metrics.totalReturnPercent, 4),
            annualizedReturnDifferencePercent: round((fastTrackProbePaths[0].metrics.annualizedReturnPercent || 0) - (adaptivePaths[0].metrics.annualizedReturnPercent || 0), 4),
            maximumDrawdownDifferencePercent: round(fastTrackProbePaths[0].metrics.maxDrawdownPercent - adaptivePaths[0].metrics.maxDrawdownPercent, 4),
            averageExposureDifferencePercent: round(fastTrackProbePaths[0].metrics.averageExposurePercent - adaptivePaths[0].metrics.averageExposurePercent, 4),
            worstStartDrawdownDifferencePercent: round(fastTrackProbeSensitivity.summary.worstDrawdownPercent - adaptiveSensitivity.summary.worstDrawdownPercent, 4),
          },
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveFastTrackProbeV15Defaults, adaptiveFastTrackProbeV15Standards, registry })).digest('hex'),
        },
        styleQualitySatelliteResearch: {
          id: 'adaptive_style_quality_satellite_v16',
          name: 'V1.6-SQ｜风格广度＋质量分＋卫星仓｜研究候选',
          status: 'full_backtest_complete_not_forward_validated',
          parameters: adaptiveStyleQualitySatelliteV16Defaults,
          standards: adaptiveStyleQualitySatelliteV16Standards,
          main: styleQualitySatellitePaths[0].metrics,
          summary: styleQualitySatelliteSensitivity.summary,
          training: styleQualitySatelliteTraining,
          validation: styleQualitySatelliteValidation,
          recall: this.measureMainWaveRecall(prepared, styleQualitySatellitePaths[0], dates),
          mainFailures: analyzeTrendFailures(styleQualitySatellitePaths[0], benchmark),
          worstStartFailures: analyzeTrendFailures(styleQualitySatelliteWorstPath, benchmark),
          lossStartCount: styleQualitySatellitePaths.filter(path => path.metrics.totalReturnPercent < 0).length,
          zeroTradeStartCount: styleQualitySatellitePaths.filter(path => path.metrics.tradeCount === 0).length,
          crashRiskAssessment: styleQualitySatelliteRiskAssessment,
          comparisons: styleQualityTests,
          executionEvidence: {
            satelliteEntryCount: styleQualitySatellitePaths[0].trades.filter(trade => trade.reason === 'fast_track_probe').length,
            satellitePromotionCount: styleQualitySatellitePaths[0].trades.filter(trade => trade.reason === 'fast_track_probe_promotion').length,
            blockingReasons: styleQualitySatellitePaths[0].diagnostics.reduce((all, day) => {
              for (const [reason, count] of Object.entries(day.blockingReasons)) all[reason] = (all[reason] || 0) + count
              return all
            }, {} as Record<string, number>),
          },
          comparisonToV10: {
            baselineId: 'adaptive_main_wave_rrg',
            totalReturnDifferencePercent: round(styleQualitySatellitePaths[0].metrics.totalReturnPercent - adaptivePaths[0].metrics.totalReturnPercent, 4),
            annualizedReturnDifferencePercent: round((styleQualitySatellitePaths[0].metrics.annualizedReturnPercent || 0) - (adaptivePaths[0].metrics.annualizedReturnPercent || 0), 4),
            maximumDrawdownDifferencePercent: round(styleQualitySatellitePaths[0].metrics.maxDrawdownPercent - adaptivePaths[0].metrics.maxDrawdownPercent, 4),
            worstStartDrawdownDifferencePercent: round(styleQualitySatelliteSensitivity.summary.worstDrawdownPercent - adaptiveSensitivity.summary.worstDrawdownPercent, 4),
            meanReturnDifferencePercent: round(styleQualitySatelliteSensitivity.summary.meanReturnPercent - adaptiveSensitivity.summary.meanReturnPercent, 4),
            p10ReturnDifferencePercent: round(styleQualitySatelliteSensitivity.summary.p10ReturnPercent - adaptiveSensitivity.summary.p10ReturnPercent, 4),
            validationReturnDifferencePercent: round(styleQualitySatelliteValidation.totalReturnPercent - guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveMainWaveRrgDefaults, false).metrics.totalReturnPercent, 4),
            validationDrawdownDifferencePercent: round(styleQualitySatelliteValidation.maxDrawdownPercent - guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveMainWaveRrgDefaults, false).metrics.maxDrawdownPercent, 4),
            averageExposureDifferencePercent: round(styleQualitySatellitePaths[0].metrics.averageExposurePercent - adaptivePaths[0].metrics.averageExposurePercent, 4),
            tradeCountDifference: styleQualitySatellitePaths[0].metrics.tradeCount - adaptivePaths[0].metrics.tradeCount,
          },
          acceptance: {
            fullPeriodCagrAtLeastV10: (styleQualitySatellitePaths[0].metrics.annualizedReturnPercent || -Infinity) >= (adaptivePaths[0].metrics.annualizedReturnPercent || Infinity),
            maximumDrawdownWithin15Percent: styleQualitySatellitePaths[0].metrics.maxDrawdownPercent <= 15,
            worstStartDrawdownWithin15Percent: styleQualitySatelliteSensitivity.summary.worstDrawdownPercent <= 15,
            validationReturnAtLeastV10: styleQualitySatelliteValidation.totalReturnPercent >= guardedSimulate(dates.slice(holdoutIndex), 0, adaptiveMainWaveRrgDefaults, false).metrics.totalReturnPercent,
            timelyRecallAtLeast18Percent: (this.measureMainWaveRecall(prepared, styleQualitySatellitePaths[0], dates).timelyRecallPercent || 0) >= 18,
            participationRecallAtLeast60Percent: (this.measureMainWaveRecall(prepared, styleQualitySatellitePaths[0], dates).participationRecallPercent || 0) >= 60,
            cost10bpReturnAtLeastV10: (styleQualityTests.find(item => item.id === 'v16_slippage10')?.main.totalReturnPercent || -Infinity) >= adaptivePaths[0].metrics.totalReturnPercent,
            cost20bpPositive: (styleQualityTests.find(item => item.id === 'v16_slippage20')?.main.totalReturnPercent || -Infinity) > 0,
          },
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveStyleQualitySatelliteV16Defaults, adaptiveStyleQualitySatelliteV16Standards, registry })).digest('hex'),
        },
        crashOverlayResearch: {
          id: 'adaptive_crash_overlay_v17c',
          name: 'V1.7-C｜V1.0＋双确认危机覆盖层｜研究候选',
          status: 'full_backtest_complete_not_crash_validated',
          parameters: adaptiveCrashOverlayV17CDefaults,
          standards: adaptiveCrashOverlayV17CStandards,
          main: crashOverlayPaths[0].metrics,
          summary: crashOverlaySensitivity.summary,
          training: crashOverlayTraining,
          validation: crashOverlayValidation,
          recall: this.measureMainWaveRecall(prepared, crashOverlayPaths[0], dates),
          mainFailures: analyzeTrendFailures(crashOverlayPaths[0], benchmark),
          worstStartFailures: analyzeTrendFailures(crashOverlayWorstPath, benchmark),
          lossStartCount: crashOverlayPaths.filter(path => path.metrics.totalReturnPercent < 0).length,
          zeroTradeStartCount: crashOverlayPaths.filter(path => path.metrics.tradeCount === 0).length,
          crashRiskAssessment: crashOverlayRiskAssessment,
          comparisons: crashOverlayTests,
          executionEvidence: {
            crisisExitTradeCount: crashOverlayPaths[0].trades.filter(trade => trade.reason === 'market_crisis_gate').length,
            crisisExitDates: [...new Set(crashOverlayPaths[0].trades.filter(trade => trade.reason === 'market_crisis_gate').map(trade => trade.signalDate))],
            portfolioBrakeExitTradeCount: crashOverlayPaths[0].trades.filter(trade => trade.reason === 'portfolio_drawdown_brake').length,
          },
          comparisonToV10: {
            baselineId: 'adaptive_main_wave_rrg',
            totalReturnDifferencePercent: round(crashOverlayPaths[0].metrics.totalReturnPercent - adaptivePaths[0].metrics.totalReturnPercent, 4),
            annualizedReturnDifferencePercent: round((crashOverlayPaths[0].metrics.annualizedReturnPercent || 0) - (adaptivePaths[0].metrics.annualizedReturnPercent || 0), 4),
            maximumDrawdownDifferencePercent: round(crashOverlayPaths[0].metrics.maxDrawdownPercent - adaptivePaths[0].metrics.maxDrawdownPercent, 4),
            worstStartDrawdownDifferencePercent: round(crashOverlaySensitivity.summary.worstDrawdownPercent - adaptiveSensitivity.summary.worstDrawdownPercent, 4),
            p10ReturnDifferencePercent: round(crashOverlaySensitivity.summary.p10ReturnPercent - adaptiveSensitivity.summary.p10ReturnPercent, 4),
            validationReturnDifferencePercent: round(crashOverlayValidation.totalReturnPercent - baselineValidation.totalReturnPercent, 4),
            validationDrawdownDifferencePercent: round(crashOverlayValidation.maxDrawdownPercent - baselineValidation.maxDrawdownPercent, 4),
            averageExposureDifferencePercent: round(crashOverlayPaths[0].metrics.averageExposurePercent - adaptivePaths[0].metrics.averageExposurePercent, 4),
            tradeCountDifference: crashOverlayPaths[0].metrics.tradeCount - adaptivePaths[0].metrics.tradeCount,
          },
          acceptance: {
            fullPeriodCagrAtLeast9Percent: (crashOverlayPaths[0].metrics.annualizedReturnPercent || -Infinity) >= 9,
            maximumDrawdownWithin12Point5Percent: crashOverlayPaths[0].metrics.maxDrawdownPercent <= 12.5,
            worstStartDrawdownWithin13Percent: crashOverlaySensitivity.summary.worstDrawdownPercent <= 13,
            validationReturnWithin2PointsOfV10: crashOverlayValidation.totalReturnPercent >= baselineValidation.totalReturnPercent - 2,
            stagedThirtyPercentGrowthBetaLossWithin10Percent: (crashOverlayRiskAssessment.stressMatrix.stagedDeRisking.find(item => item.indexDeclinePercent === 30 && item.id === 'growth_beta')?.modeledAccountLossPercent || Infinity) <= 10,
            tenBpCostReturnPositive: (crashOverlayTests.find(item => item.id === 'v17c_slippage10')?.main.totalReturnPercent || -Infinity) > 0,
            twentyBpCostReturnPositive: (crashOverlayTests.find(item => item.id === 'v17c_slippage20')?.main.totalReturnPercent || -Infinity) > 0,
            thirtyPercentCrashHistoricallyObserved: crashOverlayRiskAssessment.historicalCoverage.includesThirtyPercentCrash,
          },
          specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, adaptiveCrashOverlayV17CDefaults, adaptiveCrashOverlayV17CStandards, registry })).digest('hex'),
        },
        failureScenarios: [
          { name: '30%级指数急跌或跳空', mechanism: '大盘门只阻止新仓；持仓退出在收盘确认、次日开盘执行，单阶段冲击会先损失再触发风控。', evidence: '查看股灾压力测试；当前三年样本的沪深300最大回撤不足30%，不得视为历史验证。' },
          { name: '涨跌停、停牌与流动性冻结', mechanism: '止损和账户刹车只是成交意图；无可成交买盘时无法按回测开盘价离场。', evidence: '当前回测未模拟涨跌停队列、停牌和冲击成本，属于未覆盖风险。' },
          { name: '指数与行业ETF基差', mechanism: '风险门使用沪深300，科技、小盘和主题ETF可在宽基尚未转弱时先大幅下跌。', evidence: '查看最深回撤行业归因，以及ETF止损是否早于大盘门生效。' },
          { name: '风格切换和反复假突破', mechanism: '大盘不深跌也可频繁切换主线，RRG和MA20会反复追高止损。', evidence: '查看短持有亏损、最大连亏笔数和最差月份。' },
          { name: '快速V形反转', mechanism: '空仓和冷静期可以降低下跌暴露，但会错过超跌后最快的上涨时段。', evidence: '查看上涨阶段落后窗口和最长连续空仓日。' },
          { name: '新主题历史较短', mechanism: '上市80日后纳入能提升时效，但波动估计和RRG稳定性更低。', evidence: '按注册表的firstDate、sampleDays和交易日查看。' },
          { name: '日度准入增加假突破', mechanism: '更快的MA20/日度扫描会提升召回，也会增加换手和连续小亏。', evidence: '对照周度准入、短持有亏损和10/20bp压力。' },
          { name: '科技并行引入集中风险', mechanism: '同簇两只能捕捉AI/半导体共振，但急跌时相关性会上升。', evidence: '对照同簇仅一只消融和最大回撤归因。' },
          { name: '弱市观察仓损耗', mechanism: '弱市10%小仓可参与V形反转，但可能在持续熊市重复止损。', evidence: '对照取消弱市观察仓的消融结果。' },
          { name: '注册表幸存者偏差', mechanism: '当前已知ETF名单回放历史，不等同当时真实可见宇宙。', evidence: '前瞻阶段固定注册版本，新增项仅从注册日后计入。' },
        ],
      },
      mainWaveResearch: {
        version: 'main_wave_rrg.v1', implementationVersion: guardedRrgImplementationVersion, standards: mainWaveRrgStandards,
        specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, mainWaveRrgDefaults, mainWaveRrgStandards })).digest('hex'),
        comparisons: mainWaveTests,
        assessment: {
          targetAnnualizedReturnPercent: 15, targetMaximumDrawdownPercent: 10,
          mainMeetsAnnualTarget: (mainWavePaths[0].metrics.annualizedReturnPercent || -Infinity) >= 15,
          mainMeetsDrawdownTarget: mainWavePaths[0].metrics.maxDrawdownPercent <= 10,
          allStartWorstDrawdownWithinTarget: mainWaveSensitivity.summary.worstDrawdownPercent <= 10,
          mainReturnAboveGuarded: mainWavePaths[0].metrics.totalReturnPercent > guardedPaths[0].metrics.totalReturnPercent,
          mainDrawdownBelowGuarded: mainWavePaths[0].metrics.maxDrawdownPercent < guardedPaths[0].metrics.maxDrawdownPercent,
          liveUseValidated: false,
          conclusion: '主升浪版必须同时通过多起点、消融、参数扰动和成本压力；分批止盈改善历史路径也不代表未来收益保证。',
        },
        mainFailures: analyzeTrendFailures(mainWavePaths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(mainWaveWorstPath, benchmark),
        lossStartCount: mainWavePaths.filter(path => path.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: mainWavePaths.filter(path => path.metrics.tradeCount === 0).length,
        executionEvidence: {
          pyramidTradeCount: mainWavePaths[0].trades.filter(trade => trade.reason.startsWith('winner_pyramid_')).length,
          profitTakingTradeCount: mainWavePaths[0].trades.filter(trade => trade.reason.startsWith('partial_profit_')).length,
          profitTakingByTier: Object.fromEntries(mainWaveRrgDefaults.profitTiers.map(tier => [String(tier.triggerPercent), mainWavePaths[0].trades.filter(trade => trade.reason === `partial_profit_${tier.triggerPercent}pct`).length])),
        },
        failureScenarios: [
          { name: '趋势启动早期仓位较小', mechanism: '波动率定仓和分级加码先控制试错成本，代价是急涨初段参与不足。', evidence: '对照固定首仓和取消顺势加码的消融结果。' },
          { name: '分批止盈削弱超级行情', mechanism: '25%/40%/60%三级卖出锁定利润，同时减少后续上涨的有效份额。', evidence: '对照单级止盈和不止盈方案，查看收益与回撤是否同时变化。' },
          { name: '宽移动保护回吐利润', mechanism: '高波动ETF的保护距离可扩大至18%，用于容忍洗盘，但峰值利润会回吐。', evidence: '查看最高账面收益、最终收益和移动保护退出交易。' },
          { name: '主题相关性骤升', mechanism: '固定主题互斥不能保证极端行情中的低相关，科技与新能源可能同步下跌。', evidence: '查看最大回撤归因和账户刹车交易。' },
          { name: '账户刹车穿透', mechanism: '8%在收盘确认、次日开盘执行，跳空可能导致最大回撤超过10%。', evidence: '查看最差起点、7%/9%刹车扰动与实际成交收益。' },
          { name: '参数研发偏差', mechanism: '规则由已观察三年历史启发，末一年也不是真正盲测。', evidence: '查看参数扰动、P10、亏损起点，并从当前日期冻结参数做前瞻验证。' },
        ],
      },
      guardedRrgResearch: {
        version: 'guarded_rrg.v1.1', implementationVersion: guardedRrgImplementationVersion, standards: guardedRrgStandards,
        specificationHash: createHash('sha256').update(JSON.stringify({ guardedRrgImplementationVersion, guardedRrgDefaults, guardedRrgStandards })).digest('hex'),
        comparisons: guardedTests,
        assessment: {
          targetAnnualizedReturnPercent: 15, targetMaximumDrawdownPercent: 10,
          mainMeetsAnnualTarget: (guardedPaths[0].metrics.annualizedReturnPercent || -Infinity) >= 15,
          mainMeetsDrawdownTarget: guardedPaths[0].metrics.maxDrawdownPercent <= 10,
          allStartWorstDrawdownWithinTarget: guardedSensitivity.summary.worstDrawdownPercent <= 10,
          liveUseValidated: false,
          conclusion: '候选规则按固定口径回测并接受消融、参数扰动和成本压力；达到单一历史样本目标也不等于未来有效，未达到则必须如实保留失败结果。',
        },
        mainFailures: analyzeTrendFailures(guardedPaths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(guardedWorstPath, benchmark),
        lossStartCount: guardedPaths.filter(path => path.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: guardedPaths.filter(path => path.metrics.tradeCount === 0).length,
        failureScenarios: [
          { name: 'V形反转与仓位门滞后', mechanism: '长期均线确认后才开放60%仓位，修复阶段仅15%，会主动放弃反弹初段。', evidence: '对照取消大盘门的消融结果，以及20交易日上涨窗口的落后幅度。' },
          { name: '相对强但绝对下跌', mechanism: 'RRG只衡量相对强弱，因此额外要求价格站上MA50；两者冲突时宁可空仓。', evidence: '对照取消RRG准入和取消大盘门的消融结果。' },
          { name: '震荡假突破', mechanism: 'RRG向右上和价格均线仍可能短暂成立，连续止损会侵蚀前一轮大赢家利润。', evidence: '查看短持有亏损、连续亏损笔数和成本止损周期。' },
          { name: '盈利回吐', mechanism: '为捕捉50%以上趋势，只在25%盈利时部分兑现，其余依赖10%移动保护，必然允许从最高点回吐。', evidence: '查看移动保护退出及最大回撤归因；峰谷损益不等于完整周期损益。' },
          { name: '账户刹车后的二次亏损', mechanism: '8%刹车后允许在冷却20日且大盘恢复时重新开始；新风险周期仍可能继续亏损，不能把8%阈值理解成永久账户保本线。', evidence: '查看账户刹车交易、最差投入起点与最大历史回撤。' },
          { name: '跳空和成交偏差', mechanism: '所有风控在收盘确认、次日开盘执行，跳空会穿透7%和8%阈值。', evidence: '查看实际止损周期及10/20bp成本压力。' },
          { name: '样本和参数敏感', mechanism: '三年数据已参与策略讨论，末一年不是真正盲测；不同起点高度重叠。', evidence: '查看月度起点、止损/移动保护/仓位扰动，后续必须前瞻纸面验证。' },
        ],
      },
      trendResearch: {
        version: 'trend_weekly.v1', standards: trendStandards,
        specificationHash: createHash('sha256').update(JSON.stringify({ trendDefaults, trendStandards })).digest('hex'),
        comparisons: trendTests, passiveBenchmarks,
        assessment: {
          liveUseValidated: false,
          mainReturnBelowPrevious: trendPaths[0].metrics.totalReturnPercent < paths[0].metrics.totalReturnPercent,
          mainDrawdownAbovePrevious: trendPaths[0].metrics.maxDrawdownPercent > paths[0].metrics.maxDrawdownPercent,
          conclusion: '这是一项固定规则的历史检验，不是稳定盈利证明。若收益下降且回撤上升，不应把规则更简洁或交易更少当作改善。末一年已被观察，仅为分段检验。',
        },
        mainFailures: analyzeTrendFailures(trendPaths[0], benchmark),
        worstStartFailures: analyzeTrendFailures(trendWorstPath, benchmark),
        lossStartCount: trendPaths.filter(p => p.metrics.totalReturnPercent < 0).length,
        zeroTradeStartCount: trendPaths.filter(p => p.metrics.tradeCount === 0).length,
        failureScenarios: [
          { name: '均线附近来回震荡', mechanism: '买入后假突破、跌破均线卖出，后续周度重新入场；即使没有大行情下跌也可能累积小亏。', evidence: '查看持有不超过20交易日的亏损周期、连续亏损笔数及排名缓冲消融。' },
          { name: '快速V形反转或突然轮动', mechanism: 'MA120斜率和MA60准入滞后；周度执行继续增加等待，低仓位可能错过急涨。', evidence: '查看20交易日上涨窗口中相对沪深300的落后；现金和行业选择都可能贡献差额，不能全归因于市场过滤。' },
          { name: '趋势末端集中反转', mechanism: '中期动量排名仍靠前时趋势已转弱，多个行业可能同步下跌；固定主题分组不是低相关保证。', evidence: '查看最大回撤期间的行业损益贡献和最差月份。' },
          { name: '盈利持仓回吐', mechanism: '8%止损线锚定买入价，不随持仓最高价上移；取消分位止盈后，价格可从高点明显回落但仍未触发成本止损。', evidence: '最大回撤归因衡量峰值至谷底损益，可能包含最终仍盈利的交易；不能与最差已平仓交易混为一谈。' },
          { name: '跳空及不可成交', mechanism: '8%只是收盘触发阈值，次日开盘可能低得更多；停牌、涨跌停及真实流动性尚未完整模拟。', evidence: '查看止损退出实际收益、5/10/20bp滑点压力；这不替代真实盘口验证。' },
          { name: '参数与投入起点敏感', mechanism: '同一组参数在不同起点可能相反；参数经过已看过的历史启发，不能宣称样本外优势。', evidence: '查看37个月度起点、MA/止损扰动和末一年独立账户检验；样本重叠，不能当作独立胜率。' },
        ],
      },
      research: {
        defaultVariant: 'adaptive_crash_overlay_v17c', comparisons: [...comparisons, ...trendTests, ...guardedTests, ...mainWaveTests, ...adaptiveTests, crashDefenseTest, ...dynamicCapTests, ...fastTrackTests, ...styleQualityTests, ...crashOverlayTests, ...highWaveTests, ...repairTests, ...convictionTests, ...selectiveTests, ...rankWeightedTests], benchmarkCurve,
        validationStartDate: dates[holdoutIndex], trainingEndDate: trainingDates.at(-1),
        method: '旧版对照参数保持不变；新版注册表、准入与仓位参数经当前三年样本内迭代，因此前段/末一年都不是真正盲测。每个时间段仍独立从现金开始；月度起点高度重叠，非独立试验。本次结果只用于候选策略和后续冻结参数的前瞻验证。',
        themeGroups: Object.fromEntries([...new Set(registry.map(item => item.cluster))].map(cluster => [cluster, registry.filter(item => item.cluster === cluster).map(item => item.symbol)])),
        universeLimitation: '使用受控代表ETF注册表并合并用户已保存A股行业研究；新ETF只在自身行情达到80个交易日后动态纳入，不用指数或其他证券拼接历史。',
      },
      entrySensitivity: adaptiveSensitivity,
      notTradingAdvice: true,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    }
  }

  private normalizeBars(rows: Array<{ tradeDate: Date; openPrice: number | null; closePrice: number }>) {
    const byDate = new Map<string, Bar>()
    for (const row of rows) {
      if (!isFinitePositive(row.closePrice)) continue
      const date = isoDate(row.tradeDate)
      byDate.set(date, {
        date,
        open: isFinitePositive(row.openPrice) ? row.openPrice : row.closePrice,
        close: row.closePrice,
      })
    }
    return Array.from(byDate.values()).sort((left, right) => left.date.localeCompare(right.date))
  }

  private measureMainWaveRecall(prepared: PreparedTarget[], path: SimulationOutput, dates: string[]) {
    const dateIndex = new Map(dates.map((date, index) => [date, index]))
    const events = prepared.flatMap(target => {
      const bars = target.bars.filter(bar => dateIndex.has(bar.date))
      let best: { startDate: string; endDate: string; returnPercent: number } | null = null
      for (let i = 0; i + 60 < bars.length; i++) {
        const value = (bars[i + 60].close / bars[i].close - 1) * 100
        if (!best || value > best.returnPercent) best = { startDate: bars[i].date, endDate: bars[i + 60].date, returnPercent: round(value) }
      }
      if (!best || best.returnPercent < 30) return []
      const startIndex = dateIndex.get(best.startDate)!
      const first15End = dates[Math.min(dates.length - 1, startIndex + 15)]
      const entry = path.trades.find(trade => trade.symbol === target.symbol && trade.side === 'buy' && trade.date >= best!.startDate && trade.date <= best!.endDate)
      const startBarIndex = bars.findIndex(bar => bar.date === best!.startDate)
      const average = (end: number, length: number) => end >= length - 1 ? bars.slice(end - length + 1, end + 1).reduce((sum, bar) => sum + bar.close, 0) / length : null
      let watchDate: string | null = null
      for (let i = startBarIndex; i <= Math.min(bars.length - 1, startBarIndex + 15); i++) {
        const ma20 = average(i, 20), ma10 = average(i, 10), oldMa10 = average(i - 5, 10)
        const r20 = i >= 20 ? bars[i].close / bars[i - 20].close - 1 : null
        if (ma20 !== null && ma10 !== null && oldMa10 !== null && r20 !== null && bars[i].close > ma20 && ma10 > oldMa10 && r20 > 0) { watchDate = bars[i].date; break }
      }
      const participationDays = path.dailySlices.filter(slice => slice.date >= best!.startDate && slice.date <= best!.endDate && slice.positions.some(position => position.symbol === target.symbol)).length
      return [{
        symbol: target.symbol, name: target.name, ...best,
        timelyWatch: Boolean(watchDate), watchDate,
        entered: Boolean(entry), timelyEntry: Boolean(entry && entry.date <= first15End), entryDate: entry?.date || null,
        participationDays, participationPercent: round(participationDays / 61 * 100),
      }]
    }).sort((a, b) => b.returnPercent - a.returnPercent)
    const qualifying = events.length
    const entered = events.filter(event => event.entered).length
    const timely = events.filter(event => event.timelyEntry).length
    const watched = events.filter(event => event.timelyWatch).length
    return {
      definition: '每只ETF在研究期内事后最佳60交易日窗口；窗口涨幅≥30%视为主升浪事件，起点后15交易日内买入视为及时准入。该指标是事后召回诊断，不是可交易收益。',
      qualifyingEventCount: qualifying, enteredEventCount: entered, timelyEventCount: timely,
      timelyWatchCount: watched, timelyWatchRecallPercent: qualifying ? round(watched / qualifying * 100) : null,
      participationRecallPercent: qualifying ? round(entered / qualifying * 100) : null,
      timelyRecallPercent: qualifying ? round(timely / qualifying * 100) : null,
      events,
    }
  }

  private coveredEndDate(histories: Bar[][], benchmark: Bar[]) {
    const latest = histories.map(history => history.at(-1)?.date).filter((date): date is string => Boolean(date)).sort()
    if (!latest.length || !benchmark.length) return null
    // Require roughly 80% of the registered universe to have reached the
    // cutoff. One delayed/new ETF must not truncate every other industry.
    const coverageFloor = latest[Math.floor((latest.length - 1) * .20)]
    return [coverageFloor, benchmark.at(-1)!.date].sort()[0]
  }

  private signalAt(target: PreparedTarget, date: string, previousDate: string | null, parameters: StrategyParameters): SignalSnapshot {
    const cacheKey = `${date}:${previousDate}`
    const cached = target.signalCache?.get(cacheKey)
    if (cached) return cached
    const barIndex = target.bars.findIndex((bar) => bar.date === date)
    const bar = barIndex >= 0 ? target.bars[barIndex] : null
    const rotation = target.rrgByDate.get(date) || null
    const previousRotation = previousDate ? target.rrgByDate.get(previousDate) || null : null
    if (!bar || barIndex < parameters.annualLookbackDays - 1) {
      return {
        date,
        quadrant: rotation?.quadrant || null,
        relativeTrend: rotation?.relativeTrend || null,
        relativeMomentum: rotation?.relativeMomentum || null,
        pricePercentile: null,
        ma10: null,
        fiveDaysAboveMa10: false,
        transitionImprovingToLeading: false,
      }
    }
    const closes = target.bars.map((item) => item.close)
    const annual = closes.slice(barIndex - parameters.annualLookbackDays + 1, barIndex + 1)
    const maAt = (index: number) => {
      if (index < parameters.maPeriod - 1) return null
      const sample = closes.slice(index - parameters.maPeriod + 1, index + 1)
      return sample.reduce((sum, value) => sum + value, 0) / sample.length
    }
    const latestMa = maAt(barIndex)
    let streak = true
    for (let offset = 0; offset < parameters.maStreakDays; offset += 1) {
      const index = barIndex - offset
      const movingAverage = maAt(index)
      if (movingAverage === null || closes[index] <= movingAverage) {
        streak = false
        break
      }
    }
    const signal: SignalSnapshot = {
      date,
      quadrant: rotation?.quadrant || null,
      relativeTrend: rotation?.relativeTrend || null,
      relativeMomentum: rotation?.relativeMomentum || null,
      pricePercentile: percentile(annual, bar.close),
      ma10: latestMa === null ? null : round(latestMa, 6),
      fiveDaysAboveMa10: streak,
      transitionImprovingToLeading: previousRotation?.quadrant === 'improving' && rotation?.quadrant === 'leading',
    }
    target.signalCache ||= new Map()
    target.signalCache.set(cacheKey, signal)
    return signal
  }

  private simulate(params: {
    startIndex: number
    dates: string[]
    signalDates: string[]
    prepared: PreparedTarget[]
    initialCapital: number
    transactionFee: number
    parameters: StrategyParameters
    collectDetails: boolean
  }): SimulationOutput {
    const { dates, signalDates, prepared, initialCapital, transactionFee, parameters } = params
    let cash = initialCapital
    let peakEquity = initialCapital
    let totalFees = 0
    let rotationExitCount = 0
    let skippedInsufficientCashCount = 0
    let totalSlippage = 0
    let redeployPending = false
    let capitalBase = initialCapital
    let tradingIndex = 0
    const lastSold = new Map<string, number>()
    const negativeStreak = new Map<string, number>()
    const diagnostics: SimulationOutput['diagnostics'] = []
    let blockingReasons: Record<string, number> = {}
    const block = (reason: string) => { blockingReasons[reason] = (blockingReasons[reason] || 0) + 1 }
    const theme = (symbol: string) => {
      const groups: Record<string, string[]> = { technology: ['512480', '515070', '159851', '512980'], finance: ['512800', '512000'], consumption: ['512690', '159928'], resources: ['512400', '515220'], power: ['159611', '516160'] }
      return Object.keys(groups).find(key => groups[key].includes(symbol)) || symbol
    }
    const positions = new Map<string, PositionState>()
    const trades: SimulatedTrade[] = []
    const equityCurve: EquityPoint[] = []
    const quarterlySlices: PositionSlice[] = []
    const dailySlices: PositionSlice[] = []
    const targetBySymbol = new Map(prepared.map((target) => [target.symbol, target]))

    const positionValue = (symbol: string, priceDate: string, close = false) => {
      const position = positions.get(symbol)
      const target = targetBySymbol.get(symbol)
      const bar = target?.barByDate.get(priceDate)
      const price = bar && (close || bar.open > 0) ? (close ? bar.close : bar.open) : (target?.bars.slice().reverse().find(b => b.date < priceDate)?.close || 0)
      return position && price > 0 ? position.shares * price : 0
    }
    const executeSell = (target: PreparedTarget, position: PositionState, date: string, signalDate: string, desiredNotional: number | null, reason: string) => {
      const bar = target.barByDate.get(date)
      if (!bar || bar.open <= 0 || position.shares < parameters.lotSize) { block('missing_open_or_lot'); return 0 }
      const executionPrice = bar.open * (1 - parameters.slippageBps / 10000)
      const rawQuantity = desiredNotional === null
        ? position.shares
        : Math.min(position.shares, Math.floor(desiredNotional / executionPrice / parameters.lotSize) * parameters.lotSize)
      const quantity = Math.floor(rawQuantity / parameters.lotSize) * parameters.lotSize
      if (quantity < parameters.lotSize) return 0
      const grossAmount = quantity * executionPrice
      if (desiredNotional !== null && grossAmount < parameters.minimumTrade) { block('minimum_trade'); return 0 }
      const fee = Math.min(transactionFee, grossAmount)
      cash += grossAmount - fee
      totalFees += fee
      totalSlippage += quantity * (bar.open - executionPrice)
      lastSold.set(target.symbol, tradingIndex)
      redeployPending = true
      position.shares -= quantity
      if (position.shares === 0) positions.delete(target.symbol)
      trades.push({ date, signalDate, side: 'sell', symbol: target.symbol, name: target.name, quantity, price: round(executionPrice, 6), grossAmount: round(grossAmount), fee: round(fee), reason })
      return quantity
    }
    const executeBuy = (target: PreparedTarget, date: string, signalDate: string, reason: string, entryLevel: number | null, tranches = 1) => {
      const bar = target.barByDate.get(date)
      if (!bar || bar.open <= 0) { block('missing_open'); return false }
      const executionPrice = bar.open * (1 + parameters.slippageBps / 10000)
      const existing = positions.get(target.symbol)
      const reserve = capitalBase * parameters.reserveCashPercent
      const currentValue = positionValue(target.symbol, date)
      const permittedByCap = Math.max(0, parameters.maxSinglePositionNotional * capitalBase / initialCapital - currentValue)
      const themeValue = [...positions.keys()].filter(s => theme(s) === theme(target.symbol)).reduce((sum, s) => sum + positionValue(s, date), 0)
      const permittedByTheme = Math.max(0, capitalBase * parameters.themeCapPercent - themeValue)
      const spendableCash = Math.max(0, cash - reserve - transactionFee)
      const budget = Math.min(parameters.trancheNotional * capitalBase / initialCapital * tranches, permittedByCap, permittedByTheme, spendableCash)
      const quantity = Math.floor(budget / executionPrice / parameters.lotSize) * parameters.lotSize
      if (budget < parameters.minimumTrade || quantity * executionPrice < parameters.minimumTrade) {
        block(permittedByTheme < parameters.minimumTrade ? 'theme_cap' : permittedByCap < parameters.minimumTrade ? 'position_cap' : spendableCash < parameters.minimumTrade ? 'cash_reserve' : 'minimum_trade'); return false
      }
      if (quantity < parameters.lotSize) {
        if (budget > 0) skippedInsufficientCashCount += 1
        return false
      }
      const grossAmount = quantity * executionPrice
      const fee = transactionFee
      if (cash < grossAmount + fee) {
        skippedInsufficientCashCount += 1
        return false
      }
      const position = existing || { shares: 0, entryLevels: new Set<number>(), profitLevels: new Set<number>() }
      cash -= grossAmount + fee
      totalFees += fee
      totalSlippage += quantity * (executionPrice - bar.open)
      position.shares += quantity
      if (entryLevel !== null) position.entryLevels.add(entryLevel)
      positions.set(target.symbol, position)
      trades.push({ date, signalDate, side: 'buy', symbol: target.symbol, name: target.name, quantity, price: round(executionPrice, 6), grossAmount: round(grossAmount), fee: round(fee), reason })
      return true
    }

    for (let index = params.startIndex; index < dates.length; index += 1) {
      tradingIndex = index
      blockingReasons = {}
      capitalBase = parameters.capitalBasis === 'equity' ? (equityCurve.at(-1)?.equity ?? initialCapital) : initialCapital
      const date = dates[index]
      const signalIndex = signalDates.lastIndexOf(date) - 1
      const signalDate = signalIndex >= 0 ? signalDates[signalIndex] : null
      const previousSignalDate = signalIndex > 0 ? signalDates[signalIndex - 1] : null
      if (signalDate) {
        const signals = new Map(prepared.map((target) => [target.symbol, this.signalAt(target, signalDate, previousSignalDate, parameters)]))
        const funnel = { date, valid: 0, positiveRrg: 0, maConfirmed: 0, priceEligible: 0, entryEligible: 0, buys: 0, blockingReasons }
        const tradedBefore = trades.length
        for (const target of prepared) {
          const signal = signals.get(target.symbol)!
          const negative = signal.quadrant === 'lagging' || signal.quadrant === 'weakening'
          negativeStreak.set(target.symbol, negative ? (negativeStreak.get(target.symbol) || 0) + 1 : 0)
        }
        let rotatedToday = false
        // RRG loss of leadership has precedence over profit-taking.  Sells execute
        // before redeployment so a rotation can only use money actually released.
        for (const [symbol, position] of [...positions.entries()]) {
          const target = targetBySymbol.get(symbol)!
          const signal = signals.get(symbol)!
          const streak = negativeStreak.get(symbol) || 0
          if (streak >= parameters.exitConfirmDays || (parameters.stagedExit && streak === 1)) {
            const partial = parameters.stagedExit && streak < parameters.exitConfirmDays
            const sold = executeSell(target, position, date, signalDate, partial ? positionValue(symbol, date) / 2 : null, `RRG_${signal.quadrant}_${partial ? 'half_exit' : 'rotation_exit'}`)
            if (sold > 0) {
              rotationExitCount += 1
              rotatedToday = true
            }
          }
        }
        for (const [symbol, position] of [...positions.entries()]) {
          const target = targetBySymbol.get(symbol)!
          const signal = signals.get(symbol)!
          if ((negativeStreak.get(symbol) || 0) > 0) continue
          const pricePercentile = signal.pricePercentile
          if (pricePercentile === null || pricePercentile < parameters.takeProfitStartPercentile) continue
          const previousPercentile = previousSignalDate ? this.signalAt(target, previousSignalDate, null, parameters).pricePercentile : null
          const levels = [60, 65, 70, 75, 80, 85, 90, 95, 100].filter((level) => previousPercentile !== null && previousPercentile < level && pricePercentile >= level && !position.profitLevels.has(level))
          if (!levels.length) continue
          const requested = parameters.takeProfitNotional * capitalBase / initialCapital * (parameters.oneLevelPerDay ? 1 : levels.length)
          const available = Math.max(0, positionValue(symbol, date) - capitalBase * parameters.coreWeight)
          const sold = executeSell(target, position, date, signalDate, Math.min(requested, available), `annual_percentile_take_profit_${levels.join('_')}${parameters.oneLevelPerDay ? '_one_tranche' : ''}`)
          if (sold > 0) levels.forEach((level) => position.profitLevels.add(level))
        }
        for (const signal of signals.values()) {
          if (signal.pricePercentile === null || !signal.quadrant) { block('missing_signal'); continue }
          funnel.valid++
          if (signal.quadrant !== 'leading' && signal.quadrant !== 'improving') { block('negative_rrg'); continue }
          funnel.positiveRrg++
          if (!signal.fiveDaysAboveMa10) { block('ma10'); continue }
          funnel.maConfirmed++
          const upper = (parameters.persistentRedeploy ? redeployPending : rotatedToday) ? 60 : parameters.entryPercentile
          if (signal.pricePercentile <= parameters.stopAddPercentile || signal.pricePercentile > upper) { block('percentile'); continue }
          funnel.priceEligible++
        }
        const candidates = prepared
          .map((target) => ({ target, signal: signals.get(target.symbol)! }))
          .filter(({ signal }) => signal.pricePercentile !== null && signal.fiveDaysAboveMa10)
          .sort((left, right) => ((right.signal.relativeTrend || 0) + (right.signal.relativeMomentum || 0)) - ((left.signal.relativeTrend || 0) + (left.signal.relativeMomentum || 0)))

        for (const { target, signal } of candidates) {
          const position = positions.get(target.symbol)
          const canHold = signal.quadrant === 'leading' || signal.quadrant === 'improving'
          const percentileValue = signal.pricePercentile!
          const aboveStopAdd = percentileValue > parameters.stopAddPercentile
          const saleIndex = lastSold.get(target.symbol)
          if (saleIndex !== undefined && (saleIndex === index || (parameters.cooldownDays > 0 && index - saleIndex < parameters.cooldownDays + parameters.maStreakDays))) { block('cooldown_or_new_ma_confirmation'); continue }
          if (!position) {
            if (positions.size >= parameters.maxConcurrentPositions) { block('max_positions'); continue }
            if (!canHold || !aboveStopAdd) continue
            let recentTransition = signal.transitionImprovingToLeading
            for (let offset = 1; !recentTransition && offset < parameters.signalWindowDays && signalIndex - offset > 0; offset++) {
              const pastDate = signalDates[signalIndex - offset]
              const past = target.rrgByDate.get(pastDate)
              if (past?.quadrant === 'weakening' || past?.quadrant === 'lagging' || !past) break
              recentTransition = this.signalAt(target, pastDate, signalDates[signalIndex - offset - 1], parameters).transitionImprovingToLeading
            }
            const primaryEntry = recentTransition && percentileValue <= parameters.entryPercentile
            // After a forced rotation, the destination may already be in leading;
            // keeping the same price/MA gates avoids remaining indefinitely in cash.
            const redeploy = (parameters.persistentRedeploy ? redeployPending : rotatedToday) && percentileValue <= parameters.takeProfitStartPercentile
            if (primaryEntry || redeploy) {
              funnel.entryEligible++
              executeBuy(target, date, signalDate, primaryEntry ? 'improving_to_leading_window_entry' : 'rotation_redeploy_to_positive_rrg', 30)
            } else block('no_entry_event_or_pending_cash')
            continue
          }
          if (!canHold || !aboveStopAdd || percentileValue < 30 || percentileValue > parameters.takeProfitStartPercentile) continue
          const previousPercentile = previousSignalDate ? this.signalAt(target, previousSignalDate, null, parameters).pricePercentile : null
          if (percentileValue >= 60) continue
          const levels = [35, 40, 45, 50, 55].filter((level) => previousPercentile !== null && previousPercentile < level && percentileValue >= level && !position.entryLevels.has(level))
          if (levels.length && executeBuy(target, date, signalDate, `annual_percentile_add_${levels.join('_')}${parameters.oneLevelPerDay ? '_one_tranche' : ''}`, null, parameters.oneLevelPerDay ? 1 : levels.length)) levels.forEach((level) => position.entryLevels.add(level))
        }
        funnel.buys = trades.slice(tradedBefore).filter(t => t.side === 'buy').length
        if (params.collectDetails) diagnostics.push(funnel)
      }

      let investedValue = 0
      for (const [symbol, position] of positions) {
        const target = targetBySymbol.get(symbol)
        const bar = target?.barByDate.get(date) || target?.bars.slice().reverse().find((row) => row.date <= date)
        if (bar) investedValue += position.shares * bar.close
      }
      const equity = cash + investedValue
      peakEquity = Math.max(peakEquity, equity)
      const point: EquityPoint = {
        date,
        equity: round(equity),
        cash: round(cash),
        investedValue: round(investedValue),
        drawdownPercent: peakEquity > 0 ? round(((peakEquity - equity) / peakEquity) * 100, 4) : 0,
      }
      equityCurve.push(point)
      if (params.collectDetails) dailySlices.push(this.positionSlice(date, equity, cash, positions, targetBySymbol))
      if (params.collectDetails && isQuarterEnd(dates, index)) {
        quarterlySlices.push(this.positionSlice(date, equity, cash, positions, targetBySymbol))
      }
    }

    const first = equityCurve[0]
    const last = equityCurve.at(-1)
    if (!first || !last) throw new Error('RRG_ETF_BACKTEST_SIMULATION_EMPTY: 无法生成权益曲线')
    const maxProfitPoint = equityCurve.reduce((best, point) => point.equity > best.equity ? point : best, first)
    const returnRatio = last.equity / initialCapital
    const annualizedReturnPercent = equityCurve.length >= 252 && returnRatio > 0
      ? round((Math.pow(returnRatio, 365.25 / Math.max(1, (parseDate(last.date).getTime() - parseDate(first.date).getTime()) / ONE_DAY_MS)) - 1) * 100, 4)
      : null
    const metrics: SimulationMetrics = {
      averageExposurePercent: round(equityCurve.reduce((sum, p) => sum + (p.equity > 0 ? p.investedValue / p.equity * 100 : 0), 0) / equityCurve.length),
      emptyDays: equityCurve.filter(p => p.investedValue === 0).length,
      longestEmptyStreak: (() => { let streak = 0, max = 0; for (const p of equityCurve) { streak = p.investedValue === 0 ? streak + 1 : 0; max = Math.max(max, streak) } return max })(),
      totalSlippage: round(totalSlippage),
      startDate: first.date,
      endDate: last.date,
      tradingDays: equityCurve.length,
      initialCapital,
      finalCapital: last.equity,
      totalReturnPercent: round((returnRatio - 1) * 100, 4),
      annualizedReturnPercent,
      maxDrawdownPercent: maxDrawdown(equityCurve, initialCapital),
      maxProfitPercent: round(((maxProfitPoint.equity / initialCapital) - 1) * 100, 4),
      maxProfitDate: maxProfitPoint.date,
      totalFees: round(totalFees),
      tradeCount: trades.length,
      buyCount: trades.filter((trade) => trade.side === 'buy').length,
      sellCount: trades.filter((trade) => trade.side === 'sell').length,
      rotationExitCount,
      skippedInsufficientCashCount,
    }
    return {
      diagnostics,
      metrics,
      equityCurve: params.collectDetails ? equityCurve : [],
      trades: params.collectDetails ? trades : [],
      quarterlySlices: params.collectDetails ? quarterlySlices : [],
      dailySlices,
      finalPositions: this.positionSlice(last.date, last.equity, last.cash, positions, targetBySymbol).positions,
    }
  }

  private positionSlice(date: string, equity: number, cash: number, positions: Map<string, PositionState>, targetBySymbol: Map<string, PreparedTarget>): PositionSlice {
    const rows = [...positions.entries()]
      .map(([symbol, position]) => {
        const target = targetBySymbol.get(symbol)!
        const price = (target.barByDate.get(date) || target.bars.slice().reverse().find((row) => row.date <= date))?.close || 0
        const marketValue = position.shares * price
        return { symbol, name: target.name, marketValue: round(marketValue), weightPercent: equity > 0 ? round((marketValue / equity) * 100, 2) : 0, shares: position.shares }
      })
      .filter((position) => position.marketValue > 0)
      .sort((left, right) => right.marketValue - left.marketValue)
    return {
      date,
      equity: round(equity),
      cash: round(cash),
      cashWeightPercent: equity > 0 ? round((cash / equity) * 100, 2) : 0,
      positions: rows,
    }
  }

  private buildStartSensitivity(params: {
    dates: string[]
    signalDates: string[]
    prepared: PreparedTarget[]
    initialCapital: number
    transactionFee: number
    parameters: StrategyParameters
    entryDate?: string
    collectDetails?: boolean
  }) {
    const indices = new Set(params.dates.flatMap((date, index) => index === 0 || date.slice(0, 7) !== params.dates[index - 1].slice(0, 7) ? [index] : []))
    if (params.entryDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(params.entryDate) || params.entryDate < params.dates[0] || params.entryDate > params.dates.at(-1)!) throw new Error('入场日必须位于回测数据区间内')
      indices.add(params.dates.findIndex((date) => date >= params.entryDate!))
    }
    return [...indices].sort((a, b) => a - b).map((startIndex) => this.simulate({ ...params, startIndex, collectDetails: params.collectDetails ?? true }))
  }

  private buildCurrentScreen(prepared: PreparedTarget[], benchmark: Bar[], parameters: StrategyParameters) {
    const now = new Date()
    return prepared.map((target) => {
      const latest = target.bars.at(-1)
      const previous = target.bars.at(-2)
      if (!latest) return { symbol: target.symbol, name: target.name, status: 'unavailable', dataDate: null }
      const ageDays = Math.max(0, Math.floor((now.getTime() - parseDate(latest.date).getTime()) / ONE_DAY_MS))
      const signal = this.signalAt(target, latest.date, previous?.date || null, parameters)
      const fresh = ageDays <= 4
      const entryReady = fresh
        && signal.transitionImprovingToLeading
        && signal.fiveDaysAboveMa10
        && signal.pricePercentile !== null
        && signal.pricePercentile > parameters.stopAddPercentile
        && signal.pricePercentile <= parameters.entryPercentile
      const positiveRotation = signal.quadrant === 'leading' || signal.quadrant === 'improving'
      const status = !fresh
        ? 'stale_data'
        : signal.pricePercentile !== null && signal.pricePercentile <= parameters.stopAddPercentile
          ? 'blocked_by_price_floor'
        : entryReady
          ? 'entry_ready'
          : positiveRotation
            ? 'watch'
            : 'blocked_by_rotation'
      return {
        symbol: target.symbol,
        name: target.name,
        status,
        dataDate: latest.date,
        ageDays,
        fresh,
        close: round(latest.close, 4),
        pricePercentile: signal.pricePercentile,
        ma10: signal.ma10,
        fiveDaysAboveMa10: signal.fiveDaysAboveMa10,
        quadrant: signal.quadrant,
        relativeTrend: signal.relativeTrend,
        relativeMomentum: signal.relativeMomentum,
        transitionImprovingToLeading: signal.transitionImprovingToLeading,
        benchmarkLatestDate: benchmark.at(-1)?.date || null,
      }
    })
  }
}

export const industryEtfRotationBacktestService = new IndustryEtfRotationBacktestService()
