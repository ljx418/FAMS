import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Fastify from 'fastify'
import {
  dividendLowVolV2InteractiveBacktestService,
  type DividendLowVolInteractiveBacktestResult,
} from '../src/services/research/dividendLowVolV2InteractiveBacktestService.js'
import { DividendLowVolV2ResearchError } from '../src/services/research/dividendLowVolV2ResearchService.js'
import { researchDividendLowVolV2Routes } from '../src/routes/researchDividendLowVolV2.js'

const BACKEND_DIR = resolve(new URL('..', import.meta.url).pathname)
const DATA_PATH = join(BACKEND_DIR, 'src/research/dividend-low-vol-v2/data/normalized/512890_qfq_tencent.normalized.json')
const CONFIG_PATH = join(BACKEND_DIR, 'src/research/dividend-low-vol-v2/validation/stage4.config.v1.json')

let passed = 0

function check(name: string, assertion: () => void): void {
  assertion()
  passed += 1
  console.log(`PASS ${name}`)
}

function closeTo(actual: number, expected: number, tolerance = 1e-8): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`)
}

function weekKey(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  const day = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - day)
  return date.toISOString().slice(0, 10)
}

function expectResearchError(code: string, fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof DividendLowVolV2ResearchError && error.code === code)
}

const beforeData = statSync(DATA_PATH)
const beforeConfig = statSync(CONFIG_PATH)
const result: DividendLowVolInteractiveBacktestResult = dividendLowVolV2InteractiveBacktestService.run({
  startDate: '2024-01-02',
  endDate: '2026-10-14',
  observationDate: '2025-06-29',
  initialCapital: 100_000,
})

check('schema and read-only execution boundary', () => {
  assert.equal(result.schemaVersion, 'fams.dividend-low-vol-v2.interactive-backtest.v1')
  assert.deepEqual(result.executionBoundary, {
    formalTradingUnlocked: false,
    autoTradeUnlocked: false,
    canCreateOrder: false,
    orderCreateAllowed: false,
    databaseWrites: false,
    brokerApiCalls: false,
  })
})

check('frozen data coverage and SHA-256 truth audit', () => {
  assert.deepEqual(result.availablePeriod, { startDate: '2019-01-18', endDate: '2026-10-14', tradingDays: 1872 })
  assert.equal(result.dataTruthAudit.status, 'passed')
  assert.equal(result.dataTruthAudit.inputSha256, '534d52ec7700ad7b002d7abc9c8dad4e297134fceeb9bd8bf3d5999e78e999d7')
  assert.equal(result.dataTruthAudit.configSha256, 'eb1f0368adf986fcb1a81defc5ea504f9c9a0d522cad245dcfaef32834985536')
  assert.equal(result.dataTruthAudit.verifiedAgainstFrozenManifest, true)
})

check('requested period aligns to real trading dates', () => {
  assert.deepEqual(result.actualPeriod, { startDate: '2024-01-02', endDate: '2026-10-14', tradingDays: 671 })
  assert.deepEqual(result.observation, { requestedDate: '2025-06-29', actualDate: '2025-06-27' })
})

check('response identifies the concrete investable instrument', () => {
  assert.deepEqual(result.instruments, [{
    instrumentId: 'SSE:512890',
    symbol: '512890',
    displayName: '红利低波ETF华泰柏瑞',
    exchange: '上交所',
    assetClass: 'cn_etf',
    currency: 'CNY',
    priceMode: 'qfqTotalReturnProxy',
    sourceLabel: '腾讯证券冻结前复权行情',
    sleeveUsage: 'core_and_satellite',
  }])
  assert.match(result.methodology.summary, /512890 红利低波ETF华泰柏瑞/)
  assert.match(result.methodology.summary, /同一 ETF 的会计分仓/)
})

check('H0-H3 final-test metrics reproduce frozen Stage 4 evidence', () => {
  const expected = {
    H0: { ending: 134629.8589, totalReturn: 34.6298589, drawdown: 14.152229782977589 },
    H1: { ending: 133201.13475, totalReturn: 33.20113475, drawdown: 13.216821242546692 },
    H2: { ending: 131975.35045, totalReturn: 31.97535045, drawdown: 12.19040533818622 },
    H3: { ending: 130661.1496, totalReturn: 30.6611496, drawdown: 11.17900928990802 },
  } as const
  assert.deepEqual(result.strategies.map((strategy) => strategy.strategyId), ['H0', 'H1', 'H2', 'H3'])
  for (const strategy of result.strategies) {
    const fixed = expected[strategy.strategyId]
    closeTo(strategy.metrics.endingEquityCny, fixed.ending, 1e-6)
    closeTo(strategy.metrics.totalReturnPct, fixed.totalReturn, 1e-8)
    closeTo(strategy.metrics.maxDrawdownPct, fixed.drawdown, 1e-8)
  }
})

check('equity and position curves are complete and internally consistent', () => {
  for (const strategy of result.strategies) {
    assert.equal(strategy.equityCurve.length, result.actualPeriod.tradingDays)
    assert.equal(strategy.positionCurve.length, result.actualPeriod.tradingDays)
    assert.equal(strategy.equityCurve[0]?.date, result.actualPeriod.startDate)
    assert.equal(strategy.equityCurve.at(-1)?.date, result.actualPeriod.endDate)
    const minimumDrawdown = Math.min(...strategy.equityCurve.map((point) => point.drawdownPct))
    closeTo(-minimumDrawdown, strategy.metrics.maxDrawdownPct, 1e-8)
    for (const point of strategy.positionCurve) {
      closeTo(point.coreWeightPct + point.satelliteWeightPct + point.cashWeightPct, 100, 1e-7)
      closeTo(point.coreWeightPct + point.satelliteWeightPct, point.totalInvestedWeightPct, 1e-10)
      assert.deepEqual(point.holdings.map(({ symbol, sleeve }) => `${symbol}:${sleeve}`), [
        '512890:core',
        '512890:satellite',
        'CNY:cash',
      ])
      closeTo(point.holdings.reduce((sum, holding) => sum + holding.weightPct, 0), 100, 1e-7)
      closeTo(point.holdings.reduce((sum, holding) => sum + holding.marketValueCny, 0), point.totalEquityCny, 1e-7)
      assert.equal(point.holdings[0]?.quantity, point.coreQuantity)
      assert.equal(point.holdings[1]?.quantity, point.satelliteQuantity)
      assert.equal(point.holdings[2]?.quantity, null)
    }
  }
  assert.ok(result.strategies[0]!.positionCurve.every((point) => Math.abs(point.satelliteWeightPct) < 1e-10))
})

check('observation slice matches the requested-period curve', () => {
  for (const strategy of result.strategies) {
    const point = strategy.positionCurve.find((item) => item.date === result.observation.actualDate)
    assert.deepEqual(strategy.observationSlice, point)
  }
})

check('weekly sensitivity uses the first observed trading day of each represented week', () => {
  const h0 = result.strategies[0]!
  assert.equal(h0.sensitivity.length, result.sensitivityConfig.startPointCount)
  const starts = h0.sensitivity.map((point) => point.startDate)
  assert.deepEqual(starts, [...starts].sort())
  assert.equal(new Set(starts).size, starts.length)
  const firstByWeek = new Map<string, string>()
  for (const point of h0.equityCurve) {
    const key = weekKey(point.date)
    if (!firstByWeek.has(key)) firstByWeek.set(key, point.date)
  }
  for (const startDate of starts) assert.equal(firstByWeek.get(weekKey(startDate)), startDate)
  for (const strategy of result.strategies) {
    assert.deepEqual(strategy.sensitivity.map((point) => point.startDate), starts)
    assert.ok(strategy.sensitivity.every((point) => point.maxDrawdownPct >= 0))
    assert.ok(strategy.sensitivity.every((point) => point.terminalInvestedWeightPct >= 0 && point.terminalInvestedWeightPct <= 100.0000001))
  }
})

check('short weekly windows suppress misleading annualization', () => {
  const h0 = result.strategies[0]!
  assert.ok(h0.sensitivity.some((point) => point.observations < 20 && point.annualizedReturnPct === null))
  assert.ok(h0.sensitivity.some((point) => point.observations >= 20 && point.annualizedReturnPct !== null))
})

check('invalid ranges and observations fail closed', () => {
  expectResearchError('INVALID_RANGE', () => dividendLowVolV2InteractiveBacktestService.run({ startDate: '2026-01-01', endDate: '2025-01-01', observationDate: '2025-06-01' }))
  expectResearchError('INVALID_RANGE', () => dividendLowVolV2InteractiveBacktestService.run({ startDate: '2018-01-01', endDate: '2020-01-01', observationDate: '2019-01-01' }))
  expectResearchError('INVALID_OBSERVATION_DATE', () => dividendLowVolV2InteractiveBacktestService.run({ startDate: '2024-01-01', endDate: '2025-01-01', observationDate: '2025-02-01' }))
  expectResearchError('INVALID_DATE', () => dividendLowVolV2InteractiveBacktestService.run({ startDate: '2024-02-30', endDate: '2025-01-01', observationDate: '2024-06-01' }))
  expectResearchError('INVALID_INITIAL_CAPITAL', () => dividendLowVolV2InteractiveBacktestService.run({ startDate: '2024-01-01', endDate: '2025-01-01', observationDate: '2024-06-01', initialCapital: 999 }))
})

check('interactive execution does not mutate frozen inputs', () => {
  const afterData = statSync(DATA_PATH)
  const afterConfig = statSync(CONFIG_PATH)
  assert.equal(afterData.size, beforeData.size)
  assert.equal(afterData.mtimeMs, beforeData.mtimeMs)
  assert.equal(afterConfig.size, beforeConfig.size)
  assert.equal(afterConfig.mtimeMs, beforeConfig.mtimeMs)
})

const app = Fastify({ logger: false })
await app.register(researchDividendLowVolV2Routes, { prefix: '/api/v1/research/dividend-low-vol-v2' })
await app.ready()
const httpResponse = await app.inject({
  method: 'POST',
  url: '/api/v1/research/dividend-low-vol-v2/interactive-backtest',
  payload: {
    startDate: '2026-09-01',
    endDate: '2026-10-14',
    observationDate: '2026-09-30',
    initialCapital: 100_000,
  },
})
check('HTTP route exposes the complete read-only result', () => {
  assert.equal(httpResponse.statusCode, 200)
  const payload = httpResponse.json() as DividendLowVolInteractiveBacktestResult
  assert.equal(payload.schemaVersion, 'fams.dividend-low-vol-v2.interactive-backtest.v1')
  assert.equal(payload.instruments[0]?.instrumentId, 'SSE:512890')
  assert.equal(payload.strategies.length, 4)
  assert.equal(payload.executionBoundary.orderCreateAllowed, false)
})
const rejectedResponse = await app.inject({
  method: 'POST',
  url: '/api/v1/research/dividend-low-vol-v2/interactive-backtest',
  payload: {
    startDate: '2026-09-01',
    endDate: '2026-10-14',
    observationDate: '2026-09-30',
    initialCapital: 100_000,
    feeRateBps: 0,
  },
})
check('HTTP schema does not allow callers to change frozen strategy parameters', () => {
  assert.equal(rejectedResponse.statusCode, 200)
  const payload = rejectedResponse.json() as DividendLowVolInteractiveBacktestResult
  assert.equal(payload.methodology.feeRateBps, 5)
  assert.equal('feeRateBps' in payload.request, false)
})
await app.close()

console.log(`RESULT ${passed} passed, 0 failed`)
