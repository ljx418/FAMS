import { createHash } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import { ALIPAY_ALLOCATION_STRATEGY } from '../allocation/alipayAllocationStrategy.js'
import { getJsonWithCurlOnly } from '../../utils/httpJson.js'
import { holdingsHistoryPreheatService, loadVerifiedCalendar, marketForAsset } from '../market-data/holdingsHistoryPreheatService.js'
import { ALIPAY_BENCHMARK_CASH, ALIPAY_BENCHMARK_LEGS, buildBenchmarkSessionProof, buildCompositeBenchmarkSessionProof,
  canonicalDailyBarEvidence, isHistoryDecisionUsable, requiredCompletedSession,
  type CanonicalDailyBar, type VerifiedSessionCalendar } from '../market-data/completedSessionFreshness.js'
import type { HistoryPreheatItem } from '../market-data/holdingsHistoryPreheatService.js'
import { ensureUser } from '../../utils/user.js'
import {
  DEFAULT_MARKET_DATA_AFTER_CLOSE_MINUTES,
  DEFAULT_MARKET_DATA_TIMEZONE,
  marketDataFreshnessService,
} from '../market-data/marketDataFreshnessService.js'
import {
  buildRelativeRotationSeries,
  PRICE_INDEX_CANONICAL_VERSION,
  QFQ_CANONICAL_VERSION,
  RELATIVE_ROTATION_FORMULA_VERSION,
  relativeRotationService,
  type RelativeRotationFrequency,
  type RotationInputPoint,
} from './relativeRotationService.js'

type PortfolioGroupKey = 'all' | 'cn_equity' | 'hk_equity' | 'gold' | 'bond' | 'cash'
type CanonicalReadDb = Pick<typeof prisma, 'marketBarCanonical'>
type RotationReadDb = Pick<typeof prisma, 'position' | 'priceHistory' | 'marketBarCanonical'>
type CanonicalPoint = RotationInputPoint & { bar: CanonicalDailyBar & { dataVersion: string; primaryProvider: string | null } }
const benchmarkHistoryHash = (points: CanonicalPoint[]) => createHash('sha256').update(JSON.stringify(
  points.map(({ date, close, bar }) => [date, close, bar.dataVersion, bar.primaryProvider, bar.sourceRefsJson]),
)).digest('hex')

const GROUPS: Record<PortfolioGroupKey, {
  label: string
  benchmarkSymbol: string | null
  benchmarkName: string | null
  market: 'CN' | 'HK'
  benchmarkKind: 'multi_asset_composite' | 'price_index' | 'exchange_proxy' | 'not_applicable'
}> = {
  all: { label: '全部持仓', benchmarkSymbol: 'MIX_10_30_30_30', benchmarkName: '支付宝目标组合10/30/30/30（价格代理）', market: 'CN', benchmarkKind: 'multi_asset_composite' },
  cn_equity: { label: 'A股权益', benchmarkSymbol: '000300.SH', benchmarkName: '沪深300价格指数', market: 'CN', benchmarkKind: 'price_index' },
  hk_equity: { label: '港股权益', benchmarkSymbol: '^HSI', benchmarkName: '恒生指数', market: 'HK', benchmarkKind: 'price_index' },
  gold: { label: '黄金跟踪差', benchmarkSymbol: '518880', benchmarkName: '华安黄金ETF（同类跟踪代理）', market: 'CN', benchmarkKind: 'exchange_proxy' },
  bond: { label: '债券', benchmarkSymbol: '511010', benchmarkName: '国债ETF（代理基准）', market: 'CN', benchmarkKind: 'exchange_proxy' },
  cash: { label: '现金', benchmarkSymbol: null, benchmarkName: null, market: 'CN', benchmarkKind: 'not_applicable' },
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10)
const portfolioHistoryDays = (years: number) => Math.min(3000, Math.ceil((years + 1) * 260))

const fundTradeDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function fundTradeDateFromTimestamp(value: number | Date) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('Invalid fund NAV timestamp')
  return fundTradeDateFormatter.format(date)
}

function groupFor(position: { tags: string; labels: string; asset: { symbol: string; type: string } }): PortfolioGroupKey {
  const markers = `${position.tags} ${position.labels}`
  if (position.asset.type === 'cash' || markers.includes('资产桶:现金') || markers.includes('交易现金')) return 'cash'
  if (position.asset.symbol === '002611' || markers.includes('资产桶:黄金')) return 'gold'
  if (position.asset.type === 'bond' || markers.includes('资产桶:债券')) return 'bond'
  if (['021634', '513770'].includes(position.asset.symbol) || markers.includes('非A股')) return 'hk_equity'
  return 'cn_equity'
}

function freshnessFromLag(lag: number | null) {
  if (lag === null) return 'unknown' as const
  if (lag === 0) return 'fresh' as const
  if (lag === 1) return 'delayed' as const
  return 'stale' as const
}

export function completedSessionGateBlocker(proof: HistoryPreheatItem | null | undefined) {
  return isHistoryDecisionUsable(proof) ? null
    : `已完成交易日收盘数据未验证：${proof?.blockingReason || 'missing_evidence'}。`
}

export function canonicalSeriesWhere(symbol: string, adjustType: 'qfq' | 'none', assetId?: string,
  market = symbol === '^HSI' ? 'HK' : 'CN', through?: string) {
  return { symbol, market, timeframe: '1d', adjustType,
    dataVersion: assetId ? 'canonical.v1' : adjustType === 'qfq' ? QFQ_CANONICAL_VERSION : PRICE_INDEX_CANONICAL_VERSION,
    validationStatus: 'valid', closePrice: { gt: 0 },
    ...(through ? { tradeDate: { lte: new Date(`${through}T23:59:59.999Z`) } } : {}),
    ...(assetId ? { OR: [{ assetId }, { assetId: null }] } : {}) }
}

function businessDayLag(older: string | null, newer: string | null) {
  if (!older || !newer) return null
  if (older >= newer) return 0
  const cursor = new Date(`${older}T00:00:00.000Z`)
  const end = new Date(`${newer}T00:00:00.000Z`)
  let count = 0
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) count += 1
  }
  return count
}

export class PortfolioRelativeRotationService {
  private readonly reportCache = new Map<string, { sourceRevision: string; report: any }>()

  constructor(private readonly calendarLoader: () => Promise<VerifiedSessionCalendar | null> = loadVerifiedCalendar) {}

  private async loadCanonical(symbol: string, preferredAdjustType: 'qfq' | 'none', days: number,
    db: CanonicalReadDb, options: { assetId?: string; market?: string; through?: string } = {}): Promise<CanonicalPoint[]> {
    const rows = await db.marketBarCanonical.findMany({
      where: canonicalSeriesWhere(symbol, preferredAdjustType, options.assetId, options.market, options.through),
      orderBy: { tradeDate: 'desc' },
      take: days,
    })
    const byDate = new Map<string, CanonicalPoint>()
    for (const row of rows) {
      const date = isoDate(row.tradeDate)
      if (!byDate.has(date)) byDate.set(date, { date, close: row.closePrice, bar: row })
    }
    return Array.from(byDate.values()).sort((left, right) => left.date.localeCompare(right.date)).slice(-days)
  }

  private async loadFundHistory(assetId: string, days: number, db: Pick<RotationReadDb, 'priceHistory'> = prisma,
    through?: string): Promise<RotationInputPoint[]> {
    const rows = await db.priceHistory.findMany({
      where: { assetId, source: 'eastmoney_cumulative_nav', isValid: true, closePrice: { gt: 0 },
        ...(through ? { timestamp: { lte: new Date(`${through}T23:59:59.999Z`) } } : {}) },
      orderBy: { timestamp: 'desc' },
      take: days,
    })
    return rows.reverse().map((row) => ({ date: isoDate(row.timestamp), close: row.closePrice }))
  }

  private async buildTargetMixBenchmark(
    days: number,
    loadCanonical: (symbol: string, preferredAdjustType: 'qfq' | 'none', days: number) => Promise<CanonicalPoint[]>,
    now: Date,
    calendar: VerifiedSessionCalendar | null,
  ) {
    const names = { equity: '沪深300价格指数', gold: '华安黄金ETF', bond: '国债ETF' }
    const histories = await Promise.all(ALIPAY_BENCHMARK_LEGS.map(async (component) => ({
      ...component,
      points: await loadCanonical(component.symbol, component.adjustType, days),
    })))
    const maps = histories.map((component) => new Map(component.points.map((point) => [point.date, point.close])))
    const commonDates = histories[0].points
      .map((point) => point.date)
      .filter((date) => maps.every((map) => map.has(date)))
      .sort()
    const points: RotationInputPoint[] = []
    let level = 100
    for (let index = 0; index < commonDates.length; index += 1) {
      const date = commonDates[index]
      if (index > 0) {
        const previousDate = commonDates[index - 1]
        const marketReturn = histories.reduce((sum, component, componentIndex) => {
          const current = maps[componentIndex].get(date)!
          const previous = maps[componentIndex].get(previousDate)!
          return sum + ((component.weight / 100) * ((current / previous) - 1))
        }, 0)
        const calendarDays = Math.max(1, Math.round(
          (new Date(`${date}T00:00:00.000Z`).getTime() - new Date(`${previousDate}T00:00:00.000Z`).getTime()) / 86_400_000,
        ))
        const cashReturn = (ALIPAY_BENCHMARK_CASH.weight / 100) * (Math.pow(1 + ALIPAY_BENCHMARK_CASH.annualRate, calendarDays / 365) - 1)
        level *= 1 + marketReturn + cashReturn
      }
      points.push({ date, close: level })
    }
    const legs = histories.map(({ points: history, ...component }) => {
      const observationHash = benchmarkHistoryHash(history)
      return { ...component, observationHash,
        decision: this.benchmarkProof(component.assetType === 'index' ? 'cn_equity' : component.key === 'gold' ? 'gold' : 'bond',
          now, history, calendar, observationHash) }
    })
    return { points, proof: buildCompositeBenchmarkSessionProof({ now, points, cash: ALIPAY_BENCHMARK_CASH, legs }),
      components: [
        { ...ALIPAY_BENCHMARK_CASH, name: '现金年化1%代理', sampleDays: commonDates.length },
        ...legs.map(({ key, symbol, weight, observationHash }, index) => ({
          key, symbol, name: names[key], weight, sampleDays: histories[index].points.length, observationHash,
        })),
      ],
    }
  }

  private benchmarkProof(key: PortfolioGroupKey, now: Date, points: CanonicalPoint[], calendar: VerifiedSessionCalendar | null,
    observationHash = benchmarkHistoryHash(points)) {
    const definition = GROUPS[key]
    const latest = points.at(-1)?.bar
    const matching = latest && latest.symbol === definition.benchmarkSymbol && latest.market === definition.market
      && latest.adjustType === (definition.benchmarkKind === 'exchange_proxy' ? 'qfq' : 'none')
    return buildBenchmarkSessionProof({ now, points: points.map(({ date, close }) => ({ date, close })),
      market: definition.market, kind: definition.benchmarkKind,
      symbol: definition.benchmarkSymbol || 'unknown', groupKey: key, calendar, components: [observationHash],
      evidence: matching ? [canonicalDailyBarEvidence(latest, now)] : [] })
  }

  private loadBenchmarkCanonical(db: CanonicalReadDb, now: Date, calendar: VerifiedSessionCalendar | null,
    symbol: string, adjustType: 'qfq' | 'none', days: number) {
    const market = symbol === '^HSI' ? 'HK' : 'CN'
    const assetType = adjustType === 'qfq' ? 'etf' : 'index'
    const session = requiredCompletedSession({ now, calendar, market, assetType, symbol })
    return this.loadCanonical(symbol, adjustType, days, db, { market, through: session?.date })
  }

  async getAllocationBenchmarkProofUsing(db: CanonicalReadDb, now: Date) {
    // The one-click report uses the eight-year allocation group. Read only its
    // composite dependencies on the supplied snapshot, bypassing the report cache.
    const calendar = await this.calendarLoader()
    const benchmark = await this.buildTargetMixBenchmark(portfolioHistoryDays(8),
      (symbol, adjustType, days) => this.loadBenchmarkCanonical(db, now, calendar, symbol, adjustType, days), now, calendar)
    return benchmark.proof
  }

  private cashItem(position: any, benchmarkSampleDays = 0) {
    return {
      targetKey: `ASSET:${position.assetId}`,
      sources: ['holding'], positionId: position.id, assetId: position.assetId, watchlistItemId: null, deletable: false,
      market: 'CN', symbol: position.asset.symbol, name: position.asset.name, assetType: position.asset.type,
      dataStatus: 'not_applicable', readiness: 'not_applicable', freshness: 'not_applicable', freshnessLag: null,
      assetAsOfDate: null, coveragePercent: 0, sampleDays: 0, benchmarkSampleDays, firstPointDate: null,
      lastPointDate: null, commonAsOfDate: null, refreshedAt: null, sourceProviders: [], points: [],
      blockers: ['现金类资产不适用相对轮动坐标。'], warnings: [], formulaSufficient: false,
      latestQuadrant: null, gateEligible: false, gateReason: 'not_applicable', alignedDailyObservations: 0,
    }
  }

  private async refreshFund(userId: string, assetId: string, symbol: string) {
    const preheat = await holdingsHistoryPreheatService.run({ userId, scope: 'all', assetIds: [assetId] })
    const item = preheat.items[0]
    const history = await this.loadFundHistory(assetId, 100)
    return {
      symbol, source: 'eastmoney_cumulative_nav', records: history.length,
      firstDate: history[0]?.date || null, lastDate: history.at(-1)?.date || null,
      status: !isHistoryDecisionUsable(item) || history.length === 0
        ? 'failed' : item?.status === 'provider_no_new_close' ? 'partial' : history.length >= 91 ? 'completed' : 'partial',
      ...(item?.errorCode ? { error: item.errorCode } : {}),
    }
  }

  private async refreshHsiBenchmark() {
    const freshnessReferenceDate = marketDataFreshnessService.expectedLatestTradeDate(
      new Date(),
      DEFAULT_MARKET_DATA_TIMEZONE,
      DEFAULT_MARKET_DATA_AFTER_CLOSE_MINUTES,
    )
    const payload = await getJsonWithCurlOnly<any>('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get', {
      timeout: 20_000,
      params: { param: 'hkHSI,day,,,40,qfq' },
      headers: { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' },
    })
    const data = payload?.data?.hkHSI
    const rows: Array<Array<string | number>> = data?.qfqday || data?.day || []
    const valid = rows.map((row) => ({
      tradeDate: new Date(`${String(row[0] || '')}T00:00:00.000Z`),
      openPrice: Number(row[1]),
      closePrice: Number(row[2]),
      highPrice: Number(row[3]),
      lowPrice: Number(row[4]),
      volume: Number(row[5]) || null,
    })).filter((row) => (
      !Number.isNaN(row.tradeDate.getTime())
      && row.closePrice > 0
      && isoDate(row.tradeDate) <= freshnessReferenceDate
    ))
    if (valid.length === 0) throw new Error('Tencent HSI benchmark returned no valid rows')
    await prisma.$transaction(async (tx) => {
      await tx.marketBarCanonical.deleteMany({
        where: {
          symbol: '^HSI',
          market: 'HK',
          timeframe: '1d',
          adjustType: 'none',
          dataVersion: 'benchmark.price_index.v1',
          tradeDate: { gt: new Date(`${freshnessReferenceDate}T00:00:00.000Z`) },
        },
      })
      await tx.marketBarCanonical.deleteMany({
        where: {
          symbol: '^HSI', market: 'HK', timeframe: '1d', adjustType: 'none', dataVersion: 'benchmark.price_index.v1',
          tradeDate: { in: valid.map((row) => row.tradeDate) },
        },
      })
      await tx.marketBarCanonical.createMany({
        data: valid.map((row) => ({
          symbol: '^HSI', market: 'HK', timeframe: '1d', adjustType: 'none', dataVersion: 'benchmark.price_index.v1',
          tradeDate: row.tradeDate, openPrice: row.openPrice, closePrice: row.closePrice, highPrice: row.highPrice,
          lowPrice: row.lowPrice, volume: row.volume, primaryProvider: 'tencent_hk_price_index',
          sourceRefsJson: JSON.stringify([`tencent:hkHSI:${isoDate(row.tradeDate)}`]),
          consensusScore: 1, confidence: 1, validationStatus: 'valid', qualityFlagsJson: '[]',
        })),
      })
    })
    return {
      symbol: '^HSI',
      source: 'tencent_hk_price_index',
      records: valid.length,
      lastDate: isoDate(valid.at(-1)!.tradeDate),
      freshnessReferenceDate,
      status: 'completed',
    }
  }

  private async buildSourceRevision(positions: Array<{
    id: string
    assetId: string
    quantity: number
    marketValue: number | null
    updatedAt: Date
    asset: { symbol: string }
  }>, db: RotationReadDb) {
    const assetIds = positions.map((position) => position.assetId)
    const symbols = Array.from(new Set([
      ...positions.map((position) => position.asset.symbol),
      '000300.SH', '518880', '511010', '^HSI',
    ]))
    const [priceRevision, canonicalRevision] = await Promise.all([
      assetIds.length > 0
        ? db.priceHistory.aggregate({ where: { assetId: { in: assetIds } }, _max: { createdAt: true } })
        : Promise.resolve({ _max: { createdAt: null as Date | null } }),
      db.marketBarCanonical.aggregate({
        where: {
          OR: [
            ...(assetIds.length > 0 ? [{ assetId: { in: assetIds } }] : []),
            { symbol: { in: symbols } },
          ],
        },
        _max: { updatedAt: true },
      }),
    ])
    const source = {
      positions: positions.map((position) => ({
        id: position.id,
        assetId: position.assetId,
        symbol: position.asset.symbol,
        quantity: position.quantity,
        marketValue: position.marketValue,
        updatedAt: position.updatedAt.toISOString(),
      })),
      priceHistoryUpdatedAt: priceRevision._max.createdAt?.toISOString() || null,
      canonicalUpdatedAt: canonicalRevision._max.updatedAt?.toISOString() || null,
    }
    return createHash('sha256').update(JSON.stringify(source)).digest('hex')
  }

  private invalidateUserCache(userId: string) {
    for (const key of this.reportCache.keys()) {
      if (key.startsWith(`${userId}:`)) this.reportCache.delete(key)
    }
  }

  async refresh(userId = 'default', targetKeys: string[] = []) {
    await ensureUser(prisma, userId)
    const requestedAssetIds = new Set(
      targetKeys
        .filter((targetKey) => targetKey.startsWith('ASSET:'))
        .map((targetKey) => targetKey.slice('ASSET:'.length)),
    )
    const positions = await prisma.position.findMany({
      where: {
        userId,
        status: 'open',
        ...(requestedAssetIds.size > 0 ? { assetId: { in: Array.from(requestedAssetIds) } } : {}),
      },
      include: { asset: true },
      orderBy: { marketValue: 'desc' },
    })
    const results: any[] = []
    for (const benchmark of [
      { symbol: '000300.SH', type: 'index' as const },
      { symbol: '518880', type: 'etf' as const },
      { symbol: '511010', type: 'etf' as const },
    ]) {
      try {
        const rows = benchmark.type === 'index'
          ? await relativeRotationService.ensureBenchmarkHistory({ days: 2_340, refresh: true })
          : await relativeRotationService.ensureQfqHistory(benchmark.symbol, { days: 2_340, refresh: true })
        results.push({
          symbol: benchmark.symbol,
          source: 'canonical_market_bar_refresh',
          records: rows.length,
          lastDate: rows.at(-1)?.date || null,
          status: rows.length > 0 ? 'completed' : 'failed',
        })
      } catch (error) {
        results.push({ symbol: benchmark.symbol, source: 'canonical_market_bar_refresh', records: 0, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (positions.some((position) => groupFor(position) === 'hk_equity') || requestedAssetIds.size === 0) {
      try {
        results.push(await this.refreshHsiBenchmark())
      } catch (error) {
        results.push({ symbol: '^HSI', source: 'tencent_hk_price_index', records: 0, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      }
    }
    for (const position of positions) {
      try {
        if (position.asset.type === 'stock' || position.asset.type === 'etf') {
          const rows = await relativeRotationService.ensureQfqHistory(position.asset.symbol, { days: 2_340, refresh: true })
          results.push({
            symbol: position.asset.symbol,
            source: 'canonical_adjusted_close_refresh',
            records: rows.length,
            lastDate: rows.at(-1)?.date || null,
            status: rows.length > 0 ? 'completed' : 'failed',
          })
        } else {
          results.push(await this.refreshFund(userId, position.assetId, position.asset.symbol))
        }
      } catch (error) {
        results.push({
          symbol: position.asset.symbol,
          source: 'eastmoney_pingzhongdata_Data_ACWorthTrend',
          records: 0,
          firstDate: null,
          lastDate: null,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.invalidateUserCache(userId)
    return {
      schemaVersion: 'fams.relative_rotation.portfolio_refresh.v1',
      generatedAt: new Date().toISOString(),
      targetKeys: targetKeys.length > 0 ? targetKeys : positions.map((position) => `ASSET:${position.assetId}`),
      requestedTargets: results.length,
      completedTargets: results.filter((result) => result.status === 'completed').length,
      results,
    }
  }

  async getReport(userId = 'default', options: { frequency?: string; years?: number; now?: Date; db?: RotationReadDb } = {}) {
    if (!options.db) await ensureUser(prisma, userId)
    const db = options.db || prisma
    const frequency: RelativeRotationFrequency = options.frequency === 'daily' ? 'daily' : 'weekly'
    const years = Math.max(1, Math.min(8, Math.floor(Number(options.years || 8))))
    const days = portfolioHistoryDays(years)
    const reportNow = options.now || new Date()
    const freshnessReferenceDate = marketDataFreshnessService.expectedLatestTradeDate(
      reportNow,
      DEFAULT_MARKET_DATA_TIMEZONE,
      DEFAULT_MARKET_DATA_AFTER_CLOSE_MINUTES,
    )
    const positions = await db.position.findMany({
      where: { userId, status: 'open' },
      include: { asset: true },
      orderBy: [{ marketValue: 'desc' }, { createdAt: 'asc' }],
    })
    const decisionInspection = await holdingsHistoryPreheatService.inspect({ userId, scope: 'all', now: reportNow, db })
    const exchangeCalendar = await this.calendarLoader()
    const proofByAsset = new Map(decisionInspection.items.map((item) => [item.assetId, item]))
    const canonicalLoads = new Map<string, Promise<CanonicalPoint[]>>()
    const loadBenchmarkOnce = (symbol: string, preferredAdjustType: 'qfq' | 'none', requestedDays: number) => {
      const key = `${symbol}:${preferredAdjustType}:${requestedDays}`
      const existing = canonicalLoads.get(key)
      if (existing) return existing
      const pending = this.loadBenchmarkCanonical(db, reportNow, exchangeCalendar, symbol, preferredAdjustType, requestedDays)
      canonicalLoads.set(key, pending)
      return pending
    }
    const benchmarkGroups = await Promise.all((Object.keys(GROUPS) as PortfolioGroupKey[])
      .filter((key) => key !== 'cash').map(async (key) => {
        const composite = key === 'all' ? await this.buildTargetMixBenchmark(days, loadBenchmarkOnce, reportNow, exchangeCalendar) : null
        const adjustType = key === 'gold' || key === 'bond' ? 'qfq' : 'none'
        const canonical = composite ? [] : await loadBenchmarkOnce(GROUPS[key].benchmarkSymbol!, adjustType, days)
        const benchmark = composite?.points || canonical
        return [key, { benchmark, composite, proof: composite?.proof ?? this.benchmarkProof(key, reportNow, canonical, exchangeCalendar) }] as const
      }))
    const benchmarkByGroup = new Map(benchmarkGroups)
    const sourceRevision = createHash('sha256').update(JSON.stringify({
      sourceRevision: await this.buildSourceRevision(positions, db),
      decisions: decisionInspection.items.map((item) => [item.assetId, item.inputIdentityHash, item.freshnessStatus]),
      benchmarks: benchmarkGroups.map(([key, { proof }]) => [key, proof.inputIdentityHash, proof.freshnessStatus, proof.blockingReason]),
    })).digest('hex')
    const cacheKey = `${userId}:${frequency}:${years}:${freshnessReferenceDate}`
    const cached = options.db ? undefined : this.reportCache.get(cacheKey)
    if (cached?.sourceRevision === sourceRevision) return { ...cached.report, cacheStatus: 'hit' }

    const holdingLoads = new Map<string, Promise<RotationInputPoint[]>>()
    const loadHoldingOnce = (position: typeof positions[number]) => {
      const { asset, assetId } = position
      const existing = holdingLoads.get(assetId)
      if (existing) return existing
      const through = proofByAsset.get(assetId)?.requiredSessionDate ?? undefined
      const market = marketForAsset(asset)
      const pending = asset.type === 'stock' || asset.type === 'etf'
        ? this.loadCanonical(asset.symbol, 'qfq', days, db, { assetId, market, through })
        : this.loadFundHistory(assetId, days, db, through)
      holdingLoads.set(assetId, pending)
      return pending
    }
    const positionsByGroup = new Map<PortfolioGroupKey, typeof positions>()
    for (const key of Object.keys(GROUPS) as PortfolioGroupKey[]) positionsByGroup.set(key, [])
    for (const position of positions) {
      positionsByGroup.get('all')!.push(position)
      positionsByGroup.get(groupFor(position))!.push(position)
    }

    const groups: any[] = []
    for (const key of Object.keys(GROUPS) as PortfolioGroupKey[]) {
      const definition = GROUPS[key]
      const groupPositions = positionsByGroup.get(key) || []
      if (key === 'cash') {
        groups.push({
          key, label: definition.label, benchmark: { symbol: null, name: null, kind: 'not_applicable', sampleDays: 0, asOfDate: null, freshnessLag: null },
          purpose: 'not_applicable',
          items: groupPositions.map((position) => this.cashItem(position)),
          dates: [], availableDateCount: 0, readyCount: 0, limitedCount: 0,
        })
        continue
      }
      const { composite, benchmark, proof: benchmarkProof } = benchmarkByGroup.get(key)!
      const cashPositions = key === 'all' ? groupPositions.filter((position) => groupFor(position) === 'cash') : []
      const pricePositions = groupPositions.filter((position) => groupFor(position) !== 'cash')
      const loadedAssets = await Promise.all(pricePositions.map(async (position) => ({
        position,
        history: await loadHoldingOnce(position),
      })))
      const groupAsOfDate = freshnessReferenceDate
      const benchmarkFreshnessLag = businessDayLag(benchmark.at(-1)?.date || null, benchmarkProof.requiredSessionDate ?? groupAsOfDate)
      const benchmarkReady = isHistoryDecisionUsable(benchmarkProof)
      const benchmarkDates = new Set(benchmark.map((point) => point.date))
      const items: any[] = loadedAssets.map(({ position, history }) => {
        const result = buildRelativeRotationSeries(history, benchmark, frequency)
        const alignedDailyObservations = history.filter((point) => benchmarkDates.has(point.date)).length
        const assetAsOfDate = history.at(-1)?.date || null
        const completedSessionProof = proofByAsset.get(position.assetId)
        const freshnessLag = businessDayLag(assetAsOfDate, completedSessionProof?.requiredSessionDate ?? groupAsOfDate)
        const formulaSufficient = result.alignedObservations >= (frequency === 'weekly' ? 53 : 91) && result.points.length > 0
        const readiness = alignedDailyObservations >= 756 ? 'verified' : formulaSufficient ? 'limited' : history.length > 0 ? 'insufficient' : 'unavailable'
        const latestPoint = result.points.at(-1) || null
        const blockers: string[] = []
        const completedSessionBlocker = completedSessionGateBlocker(completedSessionProof)
        if (completedSessionBlocker) blockers.push(completedSessionBlocker)
        if (!formulaSufficient) blockers.push(`公式样本不足：共同样本 ${result.alignedObservations}，需要至少 ${frequency === 'weekly' ? 53 : 91}。`)
        if (freshnessLag === null || freshnessLag >= 2) blockers.push(`标的数据老化：交易日延迟 ${freshnessLag ?? '未知'}。`)
        if (!benchmarkReady) blockers.push(`基准已完成交易日收盘数据未验证：${benchmarkProof.blockingReason || 'missing_evidence'}。`)
        if (benchmarkFreshnessLag === null || benchmarkFreshnessLag >= 2) blockers.push(`基准数据老化：交易日延迟 ${benchmarkFreshnessLag ?? '未知'}。`)
        const favorable = latestPoint ? ['improving', 'leading'].includes(latestPoint.quadrant) : false
        if (formulaSufficient && !favorable) blockers.push(`当前象限为 ${latestPoint?.quadrant || 'unknown'}，不满足 Improving/Leading 门控。`)
        if (key === 'gold') blockers.push('黄金同类ETF比较只用于跟踪差诊断，不参与黄金配置门控。')
        const provider = position.asset.type === 'stock' || position.asset.type === 'etf' ? 'canonical_adjusted_close' : 'eastmoney_cumulative_nav'
        return {
          targetKey: `ASSET:${position.assetId}`,
          sources: ['holding'], positionId: position.id, assetId: position.assetId, watchlistItemId: null, deletable: false,
          market: marketForAsset(position.asset), symbol: position.asset.symbol, name: position.asset.name, assetType: position.asset.type,
          dataStatus: !isHistoryDecisionUsable(completedSessionProof) || !benchmarkReady ? 'insufficient'
            : readiness === 'verified' ? 'ready' : readiness === 'limited' ? 'partial' : 'insufficient',
          readiness, freshness: isHistoryDecisionUsable(completedSessionProof) ? freshnessFromLag(freshnessLag) : 'stale',
          freshnessLag, assetAsOfDate, completedSessionProof,
          coveragePercent: result.coveragePercent, sampleDays: history.length, benchmarkSampleDays: benchmark.length,
          firstPointDate: result.points[0]?.date || null, lastPointDate: latestPoint?.date || null,
          commonAsOfDate: latestPoint?.date || null, refreshedAt: null, sourceProviders: [provider], points: result.points,
          blockers, warnings: definition.benchmarkKind === 'multi_asset_composite'
            ? [`统一基准按${ALIPAY_ALLOCATION_STRATEGY.label}日度定权复合；使用价格代理，不等同于精确总收益归因。`]
            : key === 'gold'
              ? ['002611与518880均主要提供人民币黄金敞口，本图只诊断产品跟踪差，不代表黄金资产轮动。']
              : definition.benchmarkKind === 'exchange_proxy'
                ? ['累计净值与交易所价格代理并非精确同口径，本图只用于相对趋势诊断。']
            : position.asset.type === 'fund' || position.asset.type === 'bond'
              ? ['基金使用累计净值，基准为价格指数；本图不等同于精确超额收益归因。']
              : [],
          formulaSufficient, latestQuadrant: latestPoint?.quadrant || null,
          alignedDailyObservations,
          gateEligible: key !== 'gold' && blockers.length === 0 && favorable,
          gateReason: key === 'gold'
            ? 'same_exposure_tracking_diagnostic_not_allocation_gate'
            : blockers.length === 0 && favorable
              ? `${key === 'all' ? '相对目标组合' : '相对组内基准'}处于 Improving/Leading，且公式、新鲜度和基准均通过。`
              : blockers.join('；'),
        }
      })
      items.push(...cashPositions.map((position) => this.cashItem(position, benchmark.length)))
      const dates = Array.from(new Set(items.flatMap((item) => item.points.map((point: any) => point.date)))).sort()
      groups.push({
        key,
        label: definition.label,
        purpose: key === 'all' ? 'allocation_gate' : key === 'gold' ? 'tracking_diagnostic' : 'relative_diagnostic',
        benchmark: {
          symbol: definition.benchmarkSymbol,
          name: definition.benchmarkName,
          kind: definition.benchmarkKind,
          sampleDays: benchmark.length,
          asOfDate: benchmark.at(-1)?.date || null,
          freshnessLag: benchmarkFreshnessLag,
          completedSessionProof: benchmarkProof,
          sourceProviders: ['canonical_market_bar'],
          components: composite?.components || undefined,
        },
        items,
        dates,
        availableDateCount: dates.length,
        readyCount: items.filter((item) => item.readiness === 'verified').length,
        limitedCount: items.filter((item) => item.readiness === 'limited').length,
      })
    }
    const items: any[] = groups.find((group) => group.key === 'all')?.items || []
    const report = {
      schemaVersion: 'fams.relative_rotation.portfolio_universe.v2',
      generatedAt: new Date().toISOString(),
      sourceRevision,
      cacheStatus: 'computed',
      observedThrough: groups
        .flatMap((group) => [group.benchmark?.asOfDate, ...group.items.map((item: any) => item.assetAsOfDate)])
        .filter(Boolean)
        .sort()
        .at(-1) || null,
      universe: 'all_current_holdings',
      formulaVersion: RELATIVE_ROTATION_FORMULA_VERSION,
      frequency,
      requestedYears: years,
      freshnessReferenceDate,
      freshnessTimezone: DEFAULT_MARKET_DATA_TIMEZONE,
      freshnessAfterCloseMinutes: DEFAULT_MARKET_DATA_AFTER_CLOSE_MINUTES,
      groups,
      coverage: {
        positionCount: positions.length,
        representedCount: items.length,
        plottedCount: items.filter((item) => item.points.length > 0).length,
        notApplicableCount: items.filter((item) => item.readiness === 'not_applicable').length,
        verifiedCount: items.filter((item) => item.readiness === 'verified').length,
        limitedCount: items.filter((item) => item.readiness === 'limited').length,
        insufficientCount: items.filter((item) => ['insufficient', 'unavailable'].includes(item.readiness)).length,
      },
      dataPolicy: {
        fundSeries: 'eastmoney_cumulative_nav, stored by assetId and source',
        exchangeSeries: 'canonical adjusted close / qfq',
        freshness: '0=fresh, 1=delayed, >=2=stale; benchmark is gated independently',
        coordinateThreshold: frequency === 'weekly' ? '53 aligned weeks' : '91 aligned days',
        verifiedThreshold: '756 aligned daily observations',
        commonBenchmark: `${ALIPAY_ALLOCATION_STRATEGY.weights.cash}% CNY fixed 1% proxy + ${ALIPAY_ALLOCATION_STRATEGY.weights.gold}% 518880 + ${ALIPAY_ALLOCATION_STRATEGY.weights.bond}% 511010 + ${ALIPAY_ALLOCATION_STRATEGY.weights.equity}% CSI300, daily fixed-weight compounding`,
        allocationGateGroup: 'all',
        goldTrackingGroup: 'diagnostic_only_never_allocation_gate',
      },
      notTradingAdvice: true,
    }
    if (!options.db) this.reportCache.set(cacheKey, { sourceRevision, report })
    return report
  }
}

export const portfolioRelativeRotationService = new PortfolioRelativeRotationService()
