import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  runCoreSatelliteBacktest,
  type BacktestConfig,
  type BacktestResult,
  type Slice,
} from '../../research/dividend-low-vol-v2/backtest/engine.js'
import type { BarSeries, TradingCalendar } from '../../research/dividend-low-vol-v2/contracts/pit-data.schema.js'
import {
  rowsToBarSeries,
  type PriceRow,
} from '../../research/dividend-low-vol-v2/data/sources.js'
import {
  metricsFromBacktest,
  type ValidationMetrics,
} from '../../research/dividend-low-vol-v2/validation/analytics.js'
import {
  DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
  DividendLowVolV2ResearchError,
} from './dividendLowVolV2ResearchService.js'

export type DividendLowVolScheme = 'H0' | 'H1' | 'H2' | 'H3'

export type DividendLowVolInteractiveBacktestRequest = {
  startDate: string
  endDate: string
  observationDate: string
  initialCapital?: number
}

type FrozenStage4Config = {
  schemaVersion: string
  frozenAt: string
  inputs: {
    etfQfq: { path: string; sha256: string }
    protocol: { path: string; sha256: string }
  }
  execution: {
    initialCapitalCny: number
    lotSize: number
    liquidateAtEnd: boolean
    executionTiming: string
  }
  schemes: Array<{ id: DividendLowVolScheme; coreRatio: number }>
  baseline: {
    feeRateBps: number
    minCommissionCny: number
    slippageBps: number
    bollinger: {
      id: string
      lookback: number
      standardDeviations: number
      buyThreshold: number
      sellThreshold: number
    }
  }
}

type NormalizedRecord = {
  schemaVersion: string
  datasetId: string
  rows: PriceRow[]
}

export type DividendLowVolPositionPoint = {
  date: string
  totalEquityCny: number
  cashCny: number
  coreQuantity: number
  coreValueCny: number
  satelliteQuantity: number
  satelliteValueCny: number
  coreWeightPct: number
  satelliteWeightPct: number
  cashWeightPct: number
  totalInvestedWeightPct: number
  holdings: DividendLowVolHoldingPoint[]
}

export type DividendLowVolBacktestInstrument = {
  instrumentId: 'SSE:512890'
  symbol: '512890'
  displayName: '红利低波ETF华泰柏瑞'
  exchange: '上交所'
  assetClass: 'cn_etf'
  currency: 'CNY'
  priceMode: 'qfqTotalReturnProxy'
  sourceLabel: '腾讯证券冻结前复权行情'
  sleeveUsage: 'core_and_satellite'
}

export type DividendLowVolHoldingPoint = {
  instrumentId: 'SSE:512890' | 'CASH:CNY'
  symbol: '512890' | 'CNY'
  displayName: '红利低波ETF华泰柏瑞' | '人民币现金'
  sleeve: 'core' | 'satellite' | 'cash'
  sleeveLabel: '核心底仓' | '卫星波段' | '现金'
  quantity: number | null
  marketValueCny: number
  weightPct: number
}

export type DividendLowVolEquityPoint = {
  date: string
  totalEquityCny: number
  cumulativeReturnPct: number
  drawdownPct: number
}

export type DividendLowVolSensitivityPoint = {
  startDate: string
  endDate: string
  observations: number
  endingEquityCny: number
  totalReturnPct: number
  annualizedReturnPct: number | null
  maxDrawdownPct: number
  peakReturnPct: number
  terminalCoreWeightPct: number
  terminalSatelliteWeightPct: number
  terminalCashWeightPct: number
  terminalInvestedWeightPct: number
}

export type DividendLowVolInteractiveBacktestResult = {
  schemaVersion: 'fams.dividend-low-vol-v2.interactive-backtest.v1'
  generatedAt: string
  request: Required<DividendLowVolInteractiveBacktestRequest>
  availablePeriod: { startDate: string; endDate: string; tradingDays: number }
  actualPeriod: { startDate: string; endDate: string; tradingDays: number }
  observation: { requestedDate: string; actualDate: string }
  instruments: DividendLowVolBacktestInstrument[]
  methodology: {
    summary: string
    dataMode: 'qfqTotalReturnProxy'
    executionTiming: string
    feeRateBps: number
    minimumCommissionCny: number
    slippageBps: number
    lotSize: number
    liquidateAtEnd: boolean
    frozenSchemes: string
  }
  strategies: Array<{
    strategyId: DividendLowVolScheme
    displayName: string
    coreRatio: number
    satelliteRatio: number
    metrics: ValidationMetrics
    equityCurve: DividendLowVolEquityPoint[]
    positionCurve: DividendLowVolPositionPoint[]
    observationSlice: DividendLowVolPositionPoint
    sensitivity: DividendLowVolSensitivityPoint[]
    tradeCount: number
  }>
  sensitivityConfig: {
    sampling: 'weekly_first_trading_day'
    minimumTradingDaysForAnnualization: 20
    startPointCount: number
  }
  dataTruthAudit: {
    status: 'passed'
    datasetId: string
    source: string
    rowCount: number
    firstDate: string
    lastDate: string
    inputSha256: string
    configSha256: string
    verifiedAgainstFrozenManifest: true
  }
  blockers: Array<{ id: string; status: 'blocked'; effect: string }>
  executionBoundary: typeof DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY
}

const SERVICE_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SERVICE_DIR, '../../../../')
const BACKEND_DIR = join(REPO_ROOT, 'backend')
const CONFIG_RELATIVE_PATH = 'backend/src/research/dividend-low-vol-v2/validation/stage4.config.v1.json'
const CONFIG_PATH = join(REPO_ROOT, CONFIG_RELATIVE_PATH)
const CHECKSUM_PATH = join(REPO_ROOT, '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE4')
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const MINIMUM_ANNUALIZATION_DAYS = 20
const BACKTEST_INSTRUMENT: DividendLowVolBacktestInstrument = {
  instrumentId: 'SSE:512890',
  symbol: '512890',
  displayName: '红利低波ETF华泰柏瑞',
  exchange: '上交所',
  assetClass: 'cn_etf',
  currency: 'CNY',
  priceMode: 'qfqTotalReturnProxy',
  sourceLabel: '腾讯证券冻结前复权行情',
  sleeveUsage: 'core_and_satellite',
}

function sha256(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function invalid(code: string, message: string, details?: Record<string, unknown>): never {
  throw new DividendLowVolV2ResearchError(code, message, details)
}

function assertIsoDate(value: string, field: string): void {
  if (!ISO_DATE.test(value)) invalid('INVALID_DATE', `${field} must be an ISO date`, { field, value })
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    invalid('INVALID_DATE', `${field} must be a valid calendar date`, { field, value })
  }
}

function acceptedChecksums(): Map<string, string> {
  const entries = new Map<string, string>()
  for (const line of readFileSync(CHECKSUM_PATH, 'utf8').split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
    if (match) entries.set(match[2]!, match[1]!)
  }
  return entries
}

function readAndVerify(path: string, relativePath: string, expected: string): Buffer {
  const content = readFileSync(path)
  const actual = sha256(content)
  if (actual !== expected) {
    invalid('FROZEN_HASH_MISMATCH', 'Frozen research input failed SHA-256 verification', { relativePath })
  }
  return content
}

function calendarFromSeries(series: BarSeries): TradingCalendar {
  return {
    assetClass: series.assetClass,
    entries: series.bars.map((bar) => ({ date: bar.date, isTradingDay: true, session: 'morning' as const, halt: null })),
    source: {
      publisher: 'derived-from-frozen-512890-qfq',
      url: 'internal://dividend-low-vol-v2/interactive-backtest',
      fetchedAt: series.source.fetchedAt,
      payloadSha256: series.source.payloadSha256,
    },
  }
}

function slicedSeries(series: BarSeries, startDate: string, endDate: string): BarSeries {
  const bars = series.bars.filter((bar) => bar.date >= startDate && bar.date <= endDate)
  if (bars.length < 2) invalid('INVALID_RANGE', 'At least two trading days are required', { startDate, endDate })
  return { ...series, bars }
}

function backtestConfig(
  config: FrozenStage4Config,
  bars: PriceRow[],
  coreRatio: number,
  initialCapital: number,
): BacktestConfig {
  return {
    initialCapitalCny: initialCapital,
    coreRatio,
    bollinger: {
      lookback: config.baseline.bollinger.lookback,
      standardDeviations: config.baseline.bollinger.standardDeviations,
      buyThreshold: config.baseline.bollinger.buyThreshold,
      sellThreshold: config.baseline.bollinger.sellThreshold,
    },
    commission: { feeRateBps: config.baseline.feeRateBps, minCommissionCny: config.baseline.minCommissionCny },
    stampDuty: {
      appliesTo: ['sell'],
      assetClassSpecific: { cn_etf: { rateBps: 0 }, cn_stock_a_share: { rateBps: 5 } },
      fallbackRateBps: 0,
    },
    slippageBps: config.baseline.slippageBps,
    lotSize: config.execution.lotSize,
    startDate: bars[0]!.date,
    endDate: bars.at(-1)!.date,
    taxPolicyTable: {},
    maxUnfilledDelayBars: 5,
    forbidden: { forbidSameBarExecution: true, forbidLookAheadRead: true, noExecutionOnHaltOrLimit: true },
    liquidateAtEnd: config.execution.liquidateAtEnd,
  }
}

function positionPoint(slice: Slice): DividendLowVolPositionPoint {
  const equity = slice.totalEquityCny
  const ratio = (value: number) => equity > 0 ? value / equity * 100 : 0
  const coreWeightPct = ratio(slice.coreValueMarkToMarket)
  const satelliteWeightPct = ratio(slice.satelliteValueMarkToMarket)
  const cashCny = slice.cashCny + slice.dividendReceivableCny
  const cashWeightPct = ratio(cashCny)
  return {
    date: slice.date,
    totalEquityCny: equity,
    cashCny,
    coreQuantity: slice.coreQuantity,
    coreValueCny: slice.coreValueMarkToMarket,
    satelliteQuantity: slice.satelliteQuantity,
    satelliteValueCny: slice.satelliteValueMarkToMarket,
    coreWeightPct,
    satelliteWeightPct,
    cashWeightPct,
    totalInvestedWeightPct: coreWeightPct + satelliteWeightPct,
    holdings: [
      {
        instrumentId: BACKTEST_INSTRUMENT.instrumentId,
        symbol: BACKTEST_INSTRUMENT.symbol,
        displayName: BACKTEST_INSTRUMENT.displayName,
        sleeve: 'core',
        sleeveLabel: '核心底仓',
        quantity: slice.coreQuantity,
        marketValueCny: slice.coreValueMarkToMarket,
        weightPct: coreWeightPct,
      },
      {
        instrumentId: BACKTEST_INSTRUMENT.instrumentId,
        symbol: BACKTEST_INSTRUMENT.symbol,
        displayName: BACKTEST_INSTRUMENT.displayName,
        sleeve: 'satellite',
        sleeveLabel: '卫星波段',
        quantity: slice.satelliteQuantity,
        marketValueCny: slice.satelliteValueMarkToMarket,
        weightPct: satelliteWeightPct,
      },
      {
        instrumentId: 'CASH:CNY',
        symbol: 'CNY',
        displayName: '人民币现金',
        sleeve: 'cash',
        sleeveLabel: '现金',
        quantity: null,
        marketValueCny: cashCny,
        weightPct: cashWeightPct,
      },
    ],
  }
}

function equityCurve(result: BacktestResult, initialCapital: number): DividendLowVolEquityPoint[] {
  let peak = initialCapital
  return result.slices.map((slice) => {
    peak = Math.max(peak, slice.totalEquityCny)
    return {
      date: slice.date,
      totalEquityCny: slice.totalEquityCny,
      cumulativeReturnPct: (slice.totalEquityCny / initialCapital - 1) * 100,
      drawdownPct: peak > 0 ? (slice.totalEquityCny / peak - 1) * 100 : 0,
    }
  })
}

function weekKey(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  const day = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - day)
  return date.toISOString().slice(0, 10)
}

function weeklyStartDates(rows: PriceRow[]): string[] {
  const dates: string[] = []
  let lastKey = ''
  for (const row of rows) {
    const key = weekKey(row.date)
    if (key !== lastKey) {
      dates.push(row.date)
      lastKey = key
    }
  }
  return dates.filter((_, index) => index < dates.length - 1)
}

function sensitivityPoint(result: BacktestResult, initialCapital: number): DividendLowVolSensitivityPoint {
  const curve = equityCurve(result, initialCapital)
  const terminal = positionPoint(result.slices.at(-1)!)
  return {
    startDate: result.metrics.startDate,
    endDate: result.metrics.endDate,
    observations: result.metrics.observations,
    endingEquityCny: result.metrics.endingEquity,
    totalReturnPct: result.metrics.totalReturnPct,
    annualizedReturnPct: result.metrics.observations >= MINIMUM_ANNUALIZATION_DAYS ? result.metrics.cagrPct : null,
    maxDrawdownPct: result.metrics.maxDrawdownPct,
    peakReturnPct: Math.max(...curve.map((point) => point.cumulativeReturnPct)),
    terminalCoreWeightPct: terminal.coreWeightPct,
    terminalSatelliteWeightPct: terminal.satelliteWeightPct,
    terminalCashWeightPct: terminal.cashWeightPct,
    terminalInvestedWeightPct: terminal.totalInvestedWeightPct,
  }
}

function displayName(id: DividendLowVolScheme, coreRatio: number): string {
  return `${id} · ${(coreRatio * 100).toFixed(0)}%核心 / ${((1 - coreRatio) * 100).toFixed(0)}%卫星`
}

function validateRequest(
  request: DividendLowVolInteractiveBacktestRequest,
  availableStart: string,
  availableEnd: string,
  defaultCapital: number,
): Required<DividendLowVolInteractiveBacktestRequest> {
  assertIsoDate(request.startDate, 'startDate')
  assertIsoDate(request.endDate, 'endDate')
  assertIsoDate(request.observationDate, 'observationDate')
  if (request.startDate > request.endDate) invalid('INVALID_RANGE', 'startDate must not be after endDate')
  if (request.observationDate < request.startDate || request.observationDate > request.endDate) {
    invalid('INVALID_OBSERVATION_DATE', 'observationDate must fall between startDate and endDate')
  }
  if (request.startDate < availableStart || request.endDate > availableEnd) {
    invalid('INVALID_RANGE', 'Requested range is outside the frozen data period', { availableStart, availableEnd })
  }
  const initialCapital = request.initialCapital ?? defaultCapital
  if (!Number.isFinite(initialCapital) || initialCapital < 1_000 || initialCapital > 100_000_000) {
    invalid('INVALID_INITIAL_CAPITAL', 'initialCapital must be between 1,000 and 100,000,000 CNY')
  }
  return { ...request, initialCapital }
}

export class DividendLowVolV2InteractiveBacktestService {
  run(request: DividendLowVolInteractiveBacktestRequest): DividendLowVolInteractiveBacktestResult {
    const checksums = acceptedChecksums()
    const configExpected = checksums.get(CONFIG_RELATIVE_PATH)
    if (!configExpected) invalid('FROZEN_HASH_MISSING', 'Stage 4 config checksum is missing')
    const configContent = readAndVerify(CONFIG_PATH, CONFIG_RELATIVE_PATH, configExpected)
    const config = JSON.parse(configContent.toString('utf8')) as FrozenStage4Config
    if (config.schemaVersion !== 'dividend-low-vol-v2-stage4-validation.v1') {
      invalid('FROZEN_CONFIG_INVALID', 'Unexpected Stage 4 config schema')
    }
    if (config.schemes.map(({ id, coreRatio }) => `${id}:${coreRatio}`).join('|') !== 'H0:1|H1:0.9|H2:0.8|H3:0.7') {
      invalid('FROZEN_CONFIG_INVALID', 'Frozen H0-H3 scheme grid changed')
    }

    const dataRelativePath = `backend/${config.inputs.etfQfq.path}`
    const dataPath = join(BACKEND_DIR, config.inputs.etfQfq.path)
    const acceptedDataHash = checksums.get(dataRelativePath)
    if (!acceptedDataHash || acceptedDataHash !== config.inputs.etfQfq.sha256) {
      invalid('FROZEN_HASH_MISMATCH', 'ETF hash differs between config and accepted manifest')
    }
    const dataContent = readAndVerify(dataPath, dataRelativePath, acceptedDataHash)
    const normalized = JSON.parse(dataContent.toString('utf8')) as NormalizedRecord
    if (!Array.isArray(normalized.rows) || normalized.rows.length < 2) invalid('FROZEN_INPUT_INVALID', 'Frozen ETF rows are invalid')
    const availableStart = normalized.rows[0]!.date
    const availableEnd = normalized.rows.at(-1)!.date
    const validated = validateRequest(request, availableStart, availableEnd, config.execution.initialCapitalCny)

    const fullSeries = rowsToBarSeries(normalized.rows, {
      publisher: 'Tencent frozen normalized qfq snapshot',
      url: config.inputs.etfQfq.path,
      fetchedAt: config.frozenAt,
      payloadSha256: acceptedDataHash,
    }, {
      symbol: '512890',
      assetClass: 'cn_etf',
      mode: 'qfqTotalReturnProxy',
      cashDividendInPricePath: true,
      forbidExternalDividendEvents: true,
      forbidExternalCorpActions: true,
    })
    const primarySeries = slicedSeries(fullSeries, validated.startDate, validated.endDate)
    const actualStartDate = primarySeries.bars[0]!.date
    const actualEndDate = primarySeries.bars.at(-1)!.date
    const observationBar = primarySeries.bars.filter((bar) => bar.date <= validated.observationDate).at(-1)
    if (!observationBar) invalid('INVALID_OBSERVATION_DATE', 'No trading observation exists on or before observationDate')
    const weeklyStarts = weeklyStartDates(primarySeries.bars)

    const strategies = config.schemes.map(({ id, coreRatio }) => {
      const primaryResult = runCoreSatelliteBacktest(
        primarySeries,
        null,
        calendarFromSeries(primarySeries),
        backtestConfig(config, primarySeries.bars, coreRatio, validated.initialCapital),
      )
      const positions = primaryResult.slices.map(positionPoint)
      const observationSlice = positions.find((point) => point.date === observationBar.date)
      if (!observationSlice) invalid('BACKTEST_INVARIANT_FAILED', 'Observation slice is missing from the primary curve')
      const sensitivity = weeklyStarts.map((startDate) => {
        const weeklySeries = slicedSeries(fullSeries, startDate, actualEndDate)
        const weeklyResult = runCoreSatelliteBacktest(
          weeklySeries,
          null,
          calendarFromSeries(weeklySeries),
          backtestConfig(config, weeklySeries.bars, coreRatio, validated.initialCapital),
        )
        return sensitivityPoint(weeklyResult, validated.initialCapital)
      })
      return {
        strategyId: id,
        displayName: displayName(id, coreRatio),
        coreRatio,
        satelliteRatio: 1 - coreRatio,
        metrics: metricsFromBacktest(primaryResult, primarySeries.bars),
        equityCurve: equityCurve(primaryResult, validated.initialCapital),
        positionCurve: positions,
        observationSlice,
        sensitivity,
        tradeCount: primaryResult.trades.length,
      }
    })

    return {
      schemaVersion: 'fams.dividend-low-vol-v2.interactive-backtest.v1',
      generatedAt: new Date().toISOString(),
      request: validated,
      availablePeriod: { startDate: availableStart, endDate: availableEnd, tradingDays: normalized.rows.length },
      actualPeriod: { startDate: actualStartDate, endDate: actualEndDate, tradingDays: primarySeries.bars.length },
      observation: { requestedDate: validated.observationDate, actualDate: observationBar.date },
      instruments: [BACKTEST_INSTRUMENT],
      methodology: {
        summary: '使用腾讯证券冻结行情中的 512890 红利低波ETF华泰柏瑞前复权总回报代理，逐日按冻结 H0-H3 规则回放；核心与卫星是同一 ETF 的会计分仓，日期只切片，不参与参数选择。',
        dataMode: 'qfqTotalReturnProxy',
        executionTiming: config.execution.executionTiming,
        feeRateBps: config.baseline.feeRateBps,
        minimumCommissionCny: config.baseline.minCommissionCny,
        slippageBps: config.baseline.slippageBps,
        lotSize: config.execution.lotSize,
        liquidateAtEnd: config.execution.liquidateAtEnd,
        frozenSchemes: 'H0/H1/H2/H3 = 100/0, 90/10, 80/20, 70/30 core/satellite',
      },
      strategies,
      sensitivityConfig: {
        sampling: 'weekly_first_trading_day',
        minimumTradingDaysForAnnualization: MINIMUM_ANNUALIZATION_DAYS,
        startPointCount: weeklyStarts.length,
      },
      dataTruthAudit: {
        status: 'passed',
        datasetId: normalized.datasetId,
        source: 'Tencent frozen normalized qfq snapshot',
        rowCount: normalized.rows.length,
        firstDate: availableStart,
        lastDate: availableEnd,
        inputSha256: acceptedDataHash,
        configSha256: configExpected,
        verifiedAgainstFrozenManifest: true,
      },
      blockers: [
        { id: 'cash_dividend_ledger', status: 'blocked', effect: 'qfq includes distributions but cannot show raw cash dividend receipts, dates, tax, or true zero-cost recovery.' },
        { id: 'dynamic_pit_universe', status: 'blocked', effect: 'This page validates fixed 512890 H0-H3 only; it does not validate a dynamically selected constituent universe.' },
      ],
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    }
  }
}

export const dividendLowVolV2InteractiveBacktestService = new DividendLowVolV2InteractiveBacktestService()
