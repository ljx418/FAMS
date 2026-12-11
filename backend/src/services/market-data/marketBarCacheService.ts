import { createHash } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import {
  getSmartChinaIndexHistory,
  getSmartQfqStockHistory,
  getSinaStockHistory,
  getStockHistory,
  getTencentRawStockHistory,
  type SmartHistoryResult,
  type StockHistoryData,
} from '../../utils/stockUtils.js'

/**
 * Basis-aware daily bar contract (FSI-3).
 *
 * The general preheat path above only produces raw canonical bars. The C4 forward-shadow
 * cycle additionally needs the forward-adjusted basis on the same session, and it must never
 * be able to mistake one for the other. These two entries are the ONLY sanctioned pairing
 * of an adjustment with a canonical data version; the writer below refuses any bar that
 * does not carry the adjustment its basis declares.
 */
export type CanonicalBarBasis = 'qfq' | 'raw' | 'benchmark'

export const CANONICAL_BAR_BASIS_CONTRACT: Record<CanonicalBarBasis, { adjustType: 'qfq' | 'none'; dataVersion: string }> = {
  qfq: { adjustType: 'qfq', dataVersion: 'canonical.qfq.v1' },
  raw: { adjustType: 'none', dataVersion: 'canonical.v1' },
  benchmark: { adjustType: 'none', dataVersion: 'benchmark.price_index.v1' },
}

export interface MarketBarCacheStats {
  symbol: string
  provider: string
  requestedDays: number
  returnedDays: number
  cacheHits: number
  cacheMisses: number
  cacheHitRate: number
  fetched: number
  warnings: string[]
  failureCategory?: MarketBarFailureCategory
  failureRetryable?: boolean
  providerAttempts?: number
  durationMs: number
}

export interface MarketBarCacheResult {
  history: StockHistoryData[]
  stats: MarketBarCacheStats
}

export type MarketBarFailureCategory =
  | 'provider_timeout'
  | 'empty_reply'
  | 'canonical_missing'
  | 'stale_cache'
  | 'non_retryable_symbol'
  | 'provider_error'
  | 'cache_persist_failed'

interface ProviderHealthAccumulator {
  provider: string
  endpoint: string
  windowStart: Date
  windowEnd: Date
  requestCount: number
  successCount: number
  failureCount: number
  timeoutCount: number
  error4xxCount: number
  error5xxCount: number
  badDataCount: number
  lastSuccessAt?: Date
  lastFailureAt?: Date
  lastError?: string
  metrics: Record<string, unknown>
}

export interface MarketBarCoverageItem {
  symbol: string
  cachedBars: number
  latestDate: string | null
  sufficient: boolean
  stale: boolean
  status?: 'sufficient' | 'partial' | 'stale' | 'failed' | 'unknown'
  staleReason?: string
  warningCategory?: 'none' | 'limited_listing_history' | 'stale_after_preheat' | 'no_local_history' | 'insufficient_history' | 'unknown'
  warningSeverity?: 'info' | 'warning' | 'error'
  retryable?: boolean
  recommendedAction?: 'none' | 'warmup_missing_bars' | 'review_listing_or_suspension' | 'review_provider_mapping'
}

export interface MarketBarCoverageReport {
  schemaVersion: 'fams.market_bar.coverage.v1'
  generatedAt: string
  requestedDays: number
  totalSymbols: number
  sufficientSymbols: number
  insufficientSymbols: number
  staleSymbols: number
  averageCachedBars: number
  estimatedCacheHitRate: number
  missingSymbols: string[]
  staleSymbolList: string[]
  retryableWarmupSymbols: string[]
  nonRetryableWarningSymbols: string[]
  warningSummary: {
    retryableWarmupCount: number
    nonRetryableWarningCount: number
    byCategory: Record<string, number>
  }
  items: MarketBarCoverageItem[]
}

class MarketBarCacheService {
  private requestTimestamps = new Map<string, number[]>()
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly staleWindowMs = 7 * 24 * 60 * 60 * 1000
  private providerHealthAccumulators = new Map<string, ProviderHealthAccumulator>()
  private lastProviderHealthFlushAt = 0

  private async enqueueWrite<T>(writer: () => Promise<T>): Promise<T> {
    const task = this.writeQueue.then(writer)
    this.writeQueue = task.then(() => undefined, () => undefined)
    return task
  }

  private hashPayload(payload: unknown) {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  }

  private parseDate(value: string) {
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
    return Number.isNaN(date.getTime()) ? null : date
  }

  private formatDate(date: Date) {
    return date.toISOString().slice(0, 10)
  }

  private chunk<T>(items: T[], size: number) {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += size) {
      chunks.push(items.slice(index, index + size))
    }
    return chunks
  }

  private async getProviderHealth(provider: string) {
    const existing = await prisma.providerHealth.findUnique({ where: { provider } })
    if (existing) return existing
    return this.enqueueWrite(() => prisma.providerHealth.create({
      data: {
        provider,
        endpoint: 'daily_bars',
        status: 'healthy',
        circuitState: 'closed',
        rateLimitPerMinute: Number(process.env.FAMS_PROVIDER_RATE_LIMIT_PER_MINUTE || 120),
      },
    }))
  }

  private async waitForRateLimit(provider: string, limitPerMinute: number) {
    const now = Date.now()
    const windowStart = now - 60_000
    const entries = (this.requestTimestamps.get(provider) || []).filter((time) => time > windowStart)
    if (entries.length >= limitPerMinute) {
      const waitMs = Math.max(0, entries[0] + 60_000 - now)
      await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 5_000)))
    }
    entries.push(Date.now())
    this.requestTimestamps.set(provider, entries)
  }

  private async assertProviderUsable(provider: string) {
    const health = await this.getProviderHealth(provider)
    if (health.status === 'open_circuit' && health.nextRetryAt && health.nextRetryAt > new Date()) {
      throw new Error(`Provider ${provider} circuit open until ${health.nextRetryAt.toISOString()}`)
    }
    await this.waitForRateLimit(provider, health.rateLimitPerMinute || 120)
    return health
  }

  private accumulateProviderHealth(provider: string, patch: Partial<ProviderHealthAccumulator>) {
    const now = new Date()
    const current = this.providerHealthAccumulators.get(provider) || {
      provider,
      endpoint: 'daily_bars',
      windowStart: now,
      windowEnd: now,
      requestCount: 0,
      successCount: 0,
      failureCount: 0,
      timeoutCount: 0,
      error4xxCount: 0,
      error5xxCount: 0,
      badDataCount: 0,
      metrics: {},
    }
    current.windowEnd = now
    current.requestCount += patch.requestCount || 0
    current.successCount += patch.successCount || 0
    current.failureCount += patch.failureCount || 0
    current.timeoutCount += patch.timeoutCount || 0
    current.error4xxCount += patch.error4xxCount || 0
    current.error5xxCount += patch.error5xxCount || 0
    current.badDataCount += patch.badDataCount || 0
    current.lastSuccessAt = patch.lastSuccessAt || current.lastSuccessAt
    current.lastFailureAt = patch.lastFailureAt || current.lastFailureAt
    current.lastError = patch.lastError || current.lastError
    current.metrics = { ...current.metrics, ...(patch.metrics || {}) }
    this.providerHealthAccumulators.set(provider, current)
    return current
  }

  private async maybeFlushProviderHealth() {
    const totalRequests = Array.from(this.providerHealthAccumulators.values()).reduce((sum, item) => sum + item.requestCount, 0)
    if (totalRequests < 50 && Date.now() - this.lastProviderHealthFlushAt < 60_000) return
    await this.flushProviderHealth()
  }

  private async recordProviderSuccess(provider: string, metrics: Record<string, unknown> = {}) {
    this.accumulateProviderHealth(provider, {
      requestCount: 1,
      successCount: 1,
      lastSuccessAt: new Date(),
      metrics,
    })
    await this.maybeFlushProviderHealth()
  }

  private async recordProviderFailure(provider: string, error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    this.accumulateProviderHealth(provider, {
      requestCount: 1,
      failureCount: 1,
      timeoutCount: /timeout|timed out/i.test(errorMessage) ? 1 : 0,
      error4xxCount: /\b4\d\d\b/.test(errorMessage) ? 1 : 0,
      error5xxCount: /\b5\d\d\b/.test(errorMessage) ? 1 : 0,
      badDataCount: /empty|invalid|bad data/i.test(errorMessage) ? 1 : 0,
      lastFailureAt: new Date(),
      lastError: errorMessage,
    })
    await this.maybeFlushProviderHealth()
  }

  async recordExternalProviderAttempt(input: {
    provider: string
    success: boolean
    returnedDays: number
    durationMs: number
    reason?: string
  }) {
    if (input.success) {
      await this.recordProviderSuccess(input.provider, {
        returnedDays: input.returnedDays,
        durationMs: input.durationMs,
        consumer: 'relative_rotation',
      })
      return
    }
    await this.recordProviderFailure(
      input.provider,
      new Error(input.reason || `provider returned ${input.returnedDays} usable bars`),
    )
  }

  async flushProviderHealth() {
    const batches = Array.from(this.providerHealthAccumulators.values())
    if (batches.length === 0) return
    this.providerHealthAccumulators.clear()
    this.lastProviderHealthFlushAt = Date.now()
    await this.enqueueWrite(async () => {
      for (const item of batches) {
        const existing = await prisma.providerHealth.findUnique({ where: { provider: item.provider } })
        const consecutiveFailures = item.successCount > 0
          ? 0
          : (existing?.consecutiveFailures || 0) + item.failureCount
        const openCircuit = consecutiveFailures >= 5
        const backoffMs = Math.min(15 * 60_000, 2 ** Math.min(consecutiveFailures, 8) * 1000)
        const status = openCircuit ? 'open_circuit' : (item.failureCount > 0 ? 'degraded' : 'healthy')
        const circuitState = openCircuit ? 'open' : 'closed'
        const data = {
          endpoint: item.endpoint,
          status,
          circuitState,
          windowStart: item.windowStart,
          windowEnd: item.windowEnd,
          requestCount: (existing?.requestCount || 0) + item.requestCount,
          successCount: (existing?.successCount || 0) + item.successCount,
          failureCount: (existing?.failureCount || 0) + item.failureCount,
          timeoutCount: (existing?.timeoutCount || 0) + item.timeoutCount,
          error4xxCount: (existing?.error4xxCount || 0) + item.error4xxCount,
          error5xxCount: (existing?.error5xxCount || 0) + item.error5xxCount,
          badDataCount: (existing?.badDataCount || 0) + item.badDataCount,
          consecutiveFailures,
          circuitOpenedAt: openCircuit ? (existing?.circuitOpenedAt || new Date()) : null,
          nextRetryAt: openCircuit ? new Date(Date.now() + backoffMs) : null,
          cooldownUntil: openCircuit ? new Date(Date.now() + backoffMs) : null,
          lastSuccessAt: item.lastSuccessAt || existing?.lastSuccessAt || null,
          lastFailureAt: item.lastFailureAt || existing?.lastFailureAt || null,
          lastError: item.failureCount > 0 ? item.lastError || existing?.lastError || null : null,
          metricsJson: JSON.stringify(item.metrics),
          rateLimitPerMinute: existing?.rateLimitPerMinute || Number(process.env.FAMS_PROVIDER_RATE_LIMIT_PER_MINUTE || 120),
        }
        if (existing) {
          await prisma.providerHealth.update({
            where: { provider: item.provider },
            data,
          })
        } else {
          await prisma.providerHealth.create({
            data: {
              provider: item.provider,
              ...data,
            },
          })
        }
      }
    })
  }

  async getProviderHealthReport() {
    await this.flushProviderHealth()
    return prisma.providerHealth.findMany({ orderBy: { provider: 'asc' } })
  }

  private resolveCoverageStatus(item: Pick<MarketBarCoverageItem, 'cachedBars' | 'sufficient' | 'stale'>) {
    if (item.sufficient) return 'sufficient'
    if (item.stale && item.cachedBars > 0) return 'stale'
    if (item.cachedBars > 0) return 'partial'
    return 'unknown'
  }

  private async upsertCoverageReport(report: MarketBarCoverageReport, market: string, provider?: string) {
    await this.enqueueWrite(async () => {
      const now = new Date()
      const rows = report.items.map((item) => {
        const status = this.resolveCoverageStatus(item)
        const latestDate = item.latestDate ? this.parseDate(item.latestDate) : null
        return {
            symbol: item.symbol,
            market,
            timeframe: '1d',
            adjustType: 'none',
            dataVersion: 'canonical.v1',
            firstTradeDate: null,
            lastTradeDate: latestDate,
            completeFrom: null,
            completeTo: item.sufficient ? latestDate : null,
            expectedBarCount: report.requestedDays,
            actualBarCount: item.cachedBars,
            missingCount: Math.max(0, Math.min(report.requestedDays, 90) - item.cachedBars),
            missingRangesJson: JSON.stringify(item.sufficient ? [] : [{ reason: item.stale ? 'stale' : 'insufficient_bars', latestDate: item.latestDate }]),
            lastProvider: provider || null,
            lastFetchAt: provider ? now : null,
            lastValidateAt: now,
            status,
            staleReason: item.stale ? 'latest_bar_older_than_7_days' : null,
          }
      })
      for (const batch of this.chunk(rows, 1000)) {
        await prisma.$transaction(async (tx) => {
          await tx.marketDataCoverage.deleteMany({
            where: {
              market,
              timeframe: '1d',
              adjustType: 'none',
              dataVersion: 'canonical.v1',
              symbol: { in: batch.map((item) => item.symbol) },
            },
          })
          await tx.marketDataCoverage.createMany({ data: batch })
        })
      }
    })
  }

  private classifyCoverageWarning(params: {
    cachedBars: number
    latest: Date | null
    days: number
    stale: boolean
    sufficient: boolean
  }): Pick<MarketBarCoverageItem, 'warningCategory' | 'warningSeverity' | 'retryable' | 'recommendedAction'> {
    if (params.sufficient) {
      return {
        warningCategory: 'none',
        warningSeverity: 'info',
        retryable: false,
        recommendedAction: 'none',
      }
    }

    const minBars = Math.min(params.days, 90)
    if (params.cachedBars <= 0) {
      return {
        warningCategory: 'no_local_history',
        warningSeverity: 'error',
        retryable: true,
        recommendedAction: 'warmup_missing_bars',
      }
    }

    if (params.stale) {
      return {
        warningCategory: 'stale_after_preheat',
        warningSeverity: 'warning',
        retryable: true,
        recommendedAction: 'warmup_missing_bars',
      }
    }

    if (params.cachedBars < minBars && params.latest) {
      return {
        warningCategory: 'limited_listing_history',
        warningSeverity: 'info',
        retryable: false,
        recommendedAction: 'review_listing_or_suspension',
      }
    }

    if (params.cachedBars < minBars) {
      return {
        warningCategory: 'insufficient_history',
        warningSeverity: 'warning',
        retryable: true,
        recommendedAction: 'warmup_missing_bars',
      }
    }

    return {
      warningCategory: 'unknown',
      warningSeverity: 'warning',
      retryable: true,
      recommendedAction: 'review_provider_mapping',
    }
  }

  private buildCoverageItem(symbol: string, cachedBars: number, latest: Date | null, days: number): MarketBarCoverageItem {
    const minBars = Math.min(days, 90)
    const stale = latest ? latest.getTime() < Date.now() - this.staleWindowMs : true
    const sufficient = cachedBars >= minBars && !stale
    const status = this.resolveCoverageStatus({ cachedBars, sufficient, stale })
    const classification = this.classifyCoverageWarning({ cachedBars, latest, days, stale, sufficient })
    return {
      symbol,
      cachedBars,
      latestDate: latest ? this.formatDate(latest) : null,
      sufficient,
      stale,
      status,
      staleReason: stale ? 'latest_bar_older_than_7_days' : undefined,
      ...classification,
    }
  }

  private coverageRowToItem(row: {
    symbol: string
    actualBarCount: number
    lastTradeDate: Date | null
    expectedBarCount: number
    status: string
  }, days: number): MarketBarCoverageItem | null {
    if (row.expectedBarCount < Math.min(days, 90)) return null
    if (!['sufficient', 'partial', 'stale', 'failed', 'unknown'].includes(row.status)) return null
    return this.buildCoverageItem(row.symbol, row.actualBarCount, row.lastTradeDate, days)
  }

  async getCoverageReport(symbols: string[], days: number, market = 'CN', options: { forceRebuild?: boolean } = {}): Promise<MarketBarCoverageReport> {
    const uniqueSymbols = Array.from(new Set(symbols.filter((symbol) => /^\d{6}$/.test(symbol))))
    const minBars = Math.min(days, 90)
    const itemBySymbol = new Map<string, MarketBarCoverageItem>()

    if (!options.forceRebuild) {
      for (const batch of this.chunk(uniqueSymbols, 1000)) {
        const coverageRows = await prisma.marketDataCoverage.findMany({
          where: {
            symbol: { in: batch },
            market,
            timeframe: '1d',
            adjustType: 'none',
            dataVersion: 'canonical.v1',
          },
          select: {
            symbol: true,
            actualBarCount: true,
            lastTradeDate: true,
            expectedBarCount: true,
            status: true,
          },
        })
        for (const row of coverageRows) {
          const item = this.coverageRowToItem(row, days)
          if (item) itemBySymbol.set(row.symbol, item)
        }
      }
    }

    const symbolsNeedingCanonicalBackfill = uniqueSymbols.filter((symbol) => !itemBySymbol.has(symbol))
    for (const batch of this.chunk(symbolsNeedingCanonicalBackfill, 1000)) {
      const aggregates = await prisma.marketBarCanonical.groupBy({
        by: ['symbol'],
        where: {
          symbol: { in: batch },
          market,
          dataVersion: 'canonical.v1',
        },
        _count: { _all: true },
        _max: { tradeDate: true },
      })
      const aggregateBySymbol = new Map(aggregates.map((item) => [item.symbol, item]))
      for (const symbol of batch) {
        const aggregate = aggregateBySymbol.get(symbol)
        itemBySymbol.set(symbol, this.buildCoverageItem(
          symbol,
          aggregate?._count._all || 0,
          aggregate?._max.tradeDate || null,
          days,
        ))
      }
    }

    const items = uniqueSymbols.map((symbol) => itemBySymbol.get(symbol) || this.buildCoverageItem(symbol, 0, null, days))
    const sufficientSymbols = items.filter((item) => item.sufficient).length
    const staleSymbols = items.filter((item) => item.stale).length
    const retryableWarmupSymbols = items.filter((item) => !item.sufficient && item.retryable).map((item) => item.symbol)
    const nonRetryableWarningSymbols = items.filter((item) => !item.sufficient && !item.retryable).map((item) => item.symbol)
    const byCategory = items.reduce<Record<string, number>>((acc, item) => {
      const category = item.warningCategory || (item.sufficient ? 'none' : 'unknown')
      acc[category] = (acc[category] || 0) + 1
      return acc
    }, {})
    const averageCachedBars = items.length > 0
      ? Number((items.reduce((sum, item) => sum + Math.min(item.cachedBars, days), 0) / items.length).toFixed(2))
      : 0
    const report: MarketBarCoverageReport = {
      schemaVersion: 'fams.market_bar.coverage.v1',
      generatedAt: new Date().toISOString(),
      requestedDays: days,
      totalSymbols: items.length,
      sufficientSymbols,
      insufficientSymbols: items.length - sufficientSymbols,
      staleSymbols,
      averageCachedBars,
      estimatedCacheHitRate: days > 0 ? Number(((averageCachedBars / days) * 100).toFixed(2)) : 0,
      missingSymbols: items.filter((item) => item.cachedBars < minBars).map((item) => item.symbol),
      staleSymbolList: items.filter((item) => item.stale).map((item) => item.symbol),
      retryableWarmupSymbols,
      nonRetryableWarningSymbols,
      warningSummary: {
        retryableWarmupCount: retryableWarmupSymbols.length,
        nonRetryableWarningCount: nonRetryableWarningSymbols.length,
        byCategory,
      },
      items,
    }
    await this.upsertCoverageReport(report, market)
    return report
  }

  async getCachedHistory(symbol: string, days: number, options: { market?: string } = {}): Promise<MarketBarCacheResult> {
    const startedAt = Date.now()
    const market = options.market || 'CN'
    const history = await this.getCached(symbol, days, market)
    const sufficient = this.isCacheSufficient(history, days)
    return {
      history,
      stats: {
        symbol,
        provider: 'cache',
        requestedDays: days,
        returnedDays: history.length,
        cacheHits: history.length,
        cacheMisses: Math.max(0, days - history.length),
        cacheHitRate: days > 0 ? Number(((Math.min(history.length, days) / days) * 100).toFixed(2)) : 0,
        fetched: 0,
        warnings: sufficient ? [] : ['canonical cache insufficient or stale; warmup required'],
        failureCategory: sufficient ? undefined : this.classifyCacheGap(history, days)?.category,
        failureRetryable: sufficient ? undefined : this.classifyCacheGap(history, days)?.retryable,
        providerAttempts: 0,
        durationMs: Date.now() - startedAt,
      },
    }
  }

  private async getCached(symbol: string, days: number, market = 'CN') {
    const rows = await prisma.marketBarCanonical.findMany({
      where: { symbol, market, dataVersion: 'canonical.v1' },
      orderBy: { tradeDate: 'desc' },
      take: days,
    })
    return rows
      .sort((a, b) => a.tradeDate.getTime() - b.tradeDate.getTime())
      .map((row) => ({
        date: this.formatDate(row.tradeDate),
        open: row.openPrice || row.closePrice,
        high: row.highPrice || row.closePrice,
        low: row.lowPrice || row.closePrice,
        close: row.closePrice,
        volume: row.volume || 0,
        source: `cache:${JSON.parse(row.sourceRefsJson || '[]')[0]?.provider || 'canonical'}`,
      }))
  }

  private isCacheSufficient(history: StockHistoryData[], days: number) {
    if (history.length < Math.min(days, 90)) return false
    const latest = history[history.length - 1]?.date
    if (!latest) return false
    const latestTime = new Date(`${latest}T00:00:00.000Z`).getTime()
    return latestTime >= Date.now() - 7 * 24 * 60 * 60 * 1000
  }

  private latestCachedDate(history: StockHistoryData[]) {
    return history[history.length - 1]?.date || null
  }

  private classifyProviderFailure(error: unknown): { category: MarketBarFailureCategory; retryable: boolean; message: string } {
    const message = error instanceof Error ? error.message : String(error)
    if (/invalid symbol|non[-_ ]?retryable|unsupported symbol/i.test(message)) {
      return { category: 'non_retryable_symbol', retryable: false, message }
    }
    if (/timeout|timed out|abort/i.test(message)) {
      return { category: 'provider_timeout', retryable: true, message }
    }
    if (/empty|no data|returned empty/i.test(message)) {
      return { category: 'empty_reply', retryable: true, message }
    }
    return { category: 'provider_error', retryable: true, message }
  }

  private classifyCacheGap(cached: StockHistoryData[], days: number): { category: MarketBarFailureCategory; retryable: boolean } | null {
    if (this.isCacheSufficient(cached, days)) return null
    if (cached.length <= 0) return { category: 'canonical_missing', retryable: true }
    const latest = this.latestCachedDate(cached)
    const latestTime = latest ? new Date(`${latest}T00:00:00.000Z`).getTime() : 0
    if (!latestTime || latestTime < Date.now() - this.staleWindowMs) {
      return { category: 'stale_cache', retryable: true }
    }
    return { category: 'canonical_missing', retryable: true }
  }

  private async fetchProviderHistoryWithRetry(symbol: string, days: number, provider: string) {
    if (!/^\d{6}$/.test(symbol)) {
      throw new Error(`non-retryable symbol: ${symbol}`)
    }

    const maxAttempts = Math.max(1, Math.min(5, Number(process.env.FAMS_PROVIDER_FETCH_RETRIES || 3)))
    const baseDelayMs = Math.max(0, Math.min(10_000, Number(process.env.FAMS_PROVIDER_RETRY_DELAY_MS || 800)))
    let lastError: unknown = new Error('provider returned empty history')
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.assertProviderUsable(provider)
        const fetched = await Promise.race([
          this.fetchProviderHistory(symbol, days, provider),
          new Promise<StockHistoryData[]>((_, reject) => setTimeout(() => reject(new Error('provider timeout after 12000ms')), 12_000)),
        ])
        if (fetched.length > 0) {
          return { history: fetched, attempts: attempt }
        }
        throw new Error('provider returned empty history')
      } catch (error) {
        lastError = error
        const classification = this.classifyProviderFailure(error)
        if (!classification.retryable || attempt >= maxAttempts) break
        const delayMs = baseDelayMs * attempt
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
    throw lastError
  }

  private async fetchProviderHistory(symbol: string, days: number, provider: string) {
    const normalized = provider.toLowerCase()
    if (normalized.includes('eastmoney')) {
      const eastmoneyHistory = await getStockHistory(symbol, days)
      if (eastmoneyHistory.length > 0) return eastmoneyHistory
      return getSinaStockHistory(symbol, days)
    }

    const sinaHistory = await getSinaStockHistory(symbol, days)
    if (sinaHistory.length >= Math.min(days, 90)) return sinaHistory
    const fallbackHistory = await getStockHistory(symbol, days)
    return fallbackHistory.length > sinaHistory.length ? fallbackHistory : sinaHistory
  }

  async getHistory(symbol: string, days: number, options: { market?: string; provider?: string; forceRefresh?: boolean } = {}): Promise<MarketBarCacheResult> {
    const startedAt = Date.now()
    const provider = options.provider || 'sina'
    const market = options.market || 'CN'
    const warnings: string[] = []
    const cached = options.forceRefresh ? [] : await this.getCached(symbol, days, market)
    const cacheGap = this.classifyCacheGap(cached, days)
    if (this.isCacheSufficient(cached, days)) {
      return {
        history: cached,
        stats: {
          symbol,
          provider: 'cache',
          requestedDays: days,
          returnedDays: cached.length,
          cacheHits: cached.length,
          cacheMisses: 0,
          cacheHitRate: 100,
          fetched: 0,
          warnings,
          providerAttempts: 0,
          durationMs: Date.now() - startedAt,
        },
      }
    }

    let fetched: StockHistoryData[] = []
    let failureCategory: MarketBarFailureCategory | undefined = cacheGap?.category
    let failureRetryable: boolean | undefined = cacheGap?.retryable
    let providerAttempts = 0
    try {
      const providerResult = await this.fetchProviderHistoryWithRetry(symbol, days, provider)
      fetched = providerResult.history
      providerAttempts = providerResult.attempts
      if (fetched.length > 0) {
        await this.recordProviderSuccess(provider, { lastFetchedBars: fetched.length })
      } else {
        warnings.push('provider returned empty history')
        const emptyError = new Error('provider returned empty history')
        const classification = this.classifyProviderFailure(emptyError)
        failureCategory = classification.category
        failureRetryable = classification.retryable
        await this.recordProviderFailure(provider, emptyError)
      }
    } catch (error) {
      const classification = this.classifyProviderFailure(error)
      warnings.push(classification.message)
      failureCategory = classification.category
      failureRetryable = classification.retryable
      await this.recordProviderFailure(provider, error)
    }

    if (fetched.length > 0) {
      try {
        await this.enqueueUpsertBars(symbol, fetched, { market, provider })
      } catch (error) {
        warnings.push(`cache persist failed: ${error instanceof Error ? error.message : String(error)}`)
        failureCategory = 'cache_persist_failed'
        failureRetryable = true
      }
    }

    const refreshedCache = await this.getCached(symbol, days, market)
    const history = refreshedCache.length > 0 ? refreshedCache : fetched
    const refreshedSufficient = this.isCacheSufficient(refreshedCache, days)
    if (refreshedSufficient) {
      failureCategory = undefined
      failureRetryable = undefined
    } else {
      const refreshedGap = this.classifyCacheGap(refreshedCache, days)
      failureCategory = refreshedGap?.category
      failureRetryable = refreshedGap?.retryable
      if (fetched.length > 0 && refreshedGap?.category === 'stale_cache') {
        warnings.push('canonical cache remains stale after provider fetch')
      } else if (fetched.length > 0 && refreshedGap?.category === 'canonical_missing') {
        warnings.push('canonical cache remains insufficient after provider fetch')
      }
    }
    const cacheHits = cached.length
    const cacheMisses = Math.max(0, days - cacheHits)
    return {
      history,
      stats: {
        symbol,
        provider,
        requestedDays: days,
        returnedDays: history.length,
        cacheHits,
        cacheMisses,
        cacheHitRate: days > 0 ? Number(((cacheHits / days) * 100).toFixed(2)) : 0,
        fetched: fetched.length,
        warnings,
        failureCategory,
        failureRetryable,
        providerAttempts,
        durationMs: Date.now() - startedAt,
      },
    }
  }

  private async enqueueUpsertBars(symbol: string, history: StockHistoryData[], options: { market: string; provider: string }) {
    return this.enqueueWrite(() => this.upsertBars(symbol, history, options))
  }

  private async upsertBars(symbol: string, history: StockHistoryData[], options: { market: string; provider: string }) {
    const deduped = new Map<string, {
      bar: StockHistoryData
      tradeDate: Date
      qualityFlags: string[]
      rawPayloadHash: string
      rawPayload: Record<string, unknown>
    }>()

    for (const bar of history) {
      const tradeDate = this.parseDate(bar.date)
      if (!tradeDate || !Number.isFinite(bar.close) || bar.close <= 0) continue
      const qualityFlags = [
        ...(!Number.isFinite(bar.open) || bar.open <= 0 ? ['missing_open'] : []),
        ...(!Number.isFinite(bar.high) || bar.high <= 0 ? ['missing_high'] : []),
        ...(!Number.isFinite(bar.low) || bar.low <= 0 ? ['missing_low'] : []),
        ...(!Number.isFinite(bar.volume) || bar.volume < 0 ? ['invalid_volume'] : []),
      ]
      const rawPayload = { ...bar, source: bar.source || options.provider }
      const rawPayloadHash = this.hashPayload(rawPayload)
      deduped.set(this.formatDate(tradeDate), {
        bar,
        tradeDate,
        qualityFlags,
        rawPayloadHash,
        rawPayload,
      })
    }

    const rows = Array.from(deduped.values())
    if (rows.length === 0) return

    const tradeDates = rows.map((row) => row.tradeDate)
    await prisma.$transaction(async (tx) => {
      await tx.marketBarRaw.deleteMany({
        where: {
          symbol,
          market: options.market,
          provider: options.provider,
          adjustType: 'none',
          tradeDate: { in: tradeDates },
        },
      })
      await tx.marketBarCanonical.deleteMany({
        where: {
          symbol,
          market: options.market,
          adjustType: 'none',
          dataVersion: 'canonical.v1',
          tradeDate: { in: tradeDates },
        },
      })

      await tx.marketBarRaw.createMany({
        data: rows.map(({ bar, tradeDate, qualityFlags, rawPayloadHash, rawPayload }) => ({
          symbol,
          market: options.market,
          exchange: this.inferExchange(symbol),
          provider: options.provider,
          providerSymbol: symbol,
          timeframe: '1d',
          tradeDate,
          adjustType: 'none',
          openPrice: bar.open,
          highPrice: bar.high,
          lowPrice: bar.low,
          closePrice: bar.close,
          volume: bar.volume,
          amount: null,
          currency: options.market === 'CN' ? 'CNY' : null,
          timezone: 'Asia/Shanghai',
          sourceTimestamp: tradeDate,
          qualityFlagsJson: JSON.stringify(qualityFlags),
          validationStatus: qualityFlags.length > 0 ? 'valid_with_warnings' : 'valid',
          rawPayloadHash,
          rawPayloadJson: JSON.stringify(rawPayload),
          fetchedAt: new Date(),
        })),
      })

      const rawRows = await tx.marketBarRaw.findMany({
        where: {
          symbol,
          market: options.market,
          provider: options.provider,
          adjustType: 'none',
          tradeDate: { in: tradeDates },
        },
        select: {
          id: true,
          tradeDate: true,
          rawPayloadHash: true,
        },
      })
      const rawRefByDate = new Map(rawRows.map((row) => [
        this.formatDate(row.tradeDate),
        { rawId: row.id, hash: row.rawPayloadHash },
      ]))

      await tx.marketBarCanonical.createMany({
        data: rows.map(({ bar, tradeDate, qualityFlags, rawPayloadHash }) => {
          const rawRef = rawRefByDate.get(this.formatDate(tradeDate))
          return {
            symbol,
            market: options.market,
            assetId: null,
            timeframe: '1d',
            tradeDate,
            adjustType: 'none',
            openPrice: bar.open,
            highPrice: bar.high,
            lowPrice: bar.low,
            closePrice: bar.close,
            volume: bar.volume,
            amount: null,
            primaryProvider: options.provider,
            sourceRefsJson: JSON.stringify([{
              rawId: rawRef?.rawId || null,
              symbol,
              tradeDate: this.formatDate(tradeDate),
              provider: options.provider,
              hash: rawRef?.hash || rawPayloadHash,
            }]),
            consensusScore: 1,
            confidence: qualityFlags.length > 0 ? 0.85 : 1,
            validationStatus: qualityFlags.length > 0 ? 'valid_with_warnings' : 'valid',
            dataVersion: 'canonical.v1',
            qualityFlagsJson: JSON.stringify(qualityFlags),
          }
        }),
      })
    })
  }

  private inferExchange(symbol: string) {
    if (/^(6|9)/.test(symbol)) return 'SH'
    if (/^(0|2|3)/.test(symbol)) return 'SZ'
    if (/^(4|8)/.test(symbol)) return 'BJ'
    return undefined
  }

  // -------------------------------------------------------------------------
  // FSI-3: bounded, basis-exact incremental refresh of a single session.
  //
  // These two methods are the minimal extension the C4 daily cycle needs. They add no HTTP
  // parser: both reuse the adapters that already exist in stockUtils, and both write through
  // the same canonical table the rest of the application reads.
  // -------------------------------------------------------------------------

  /** Today in Asia/Shanghai. A bar dated after this is a future bar and is never stored. */
  private shanghaiDateKey(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    const value = (type: string) => parts.find((item) => item.type === type)?.value || ''
    return `${value('year')}-${value('month')}-${value('day')}`
  }

  /**
   * The two unadjusted-price providers, behind one seam each.
   *
   * They exist so the fallback contract — a provider that throws must not end the fetch —
   * can be tested without a network, and so the provider actually consulted is always
   * explicit at the call site.
   */
  private async rawTencentProvider(symbol: string, days: number) {
    return getTencentRawStockHistory(symbol, days)
  }

  private async rawSinaProvider(symbol: string, days: number) {
    return getSinaStockHistory(symbol, days)
  }

  /**
   * Fetch one symbol's daily history on a declared basis, using the provider adapters that
   * already exist. Nothing here is CSI-300 specific and nothing is written to the database;
   * the caller decides which session to keep.
   */
  async fetchBasisDailyBars(
    symbol: string,
    basis: Exclude<CanonicalBarBasis, 'benchmark'>,
    days: number,
  ): Promise<SmartHistoryResult & { fetchedFromNetwork: boolean; blockedReason?: string | null }> {
    const requestedDays = Math.max(2, Math.min(3000, Math.floor(days)))
    if (basis === 'qfq') {
      const result = await getSmartQfqStockHistory(symbol, requestedDays)
      return { ...result, fetchedFromNetwork: result.attempts.some((attempt) => attempt.status !== 'skipped') }
    }
    // Raw. Tencent first because it labels the series explicitly as unadjusted; Sina is the
    // existing fallback the general cache path already trusts.
    //
    // Every provider is tried in turn and EVERY attempt is reported, whether it succeeded,
    // returned nothing, or threw. A provider that throws is a failure of that provider, not
    // of the fetch: the next provider still gets its turn, and the error is kept so the
    // caller can see WHY the preferred source did not answer. Nothing is swallowed and only
    // the final request is never enough on its own.
    const attempts: any[] = []
    const providers: Array<{ name: string; run: () => Promise<any[]> }> = [
      { name: 'tencent_raw', run: () => this.rawTencentProvider(symbol, requestedDays) },
      { name: 'sina_raw', run: () => this.rawSinaProvider(symbol, requestedDays) },
    ]

    let selectedProvider: string | null = null
    let history: any[] = []
    for (const provider of providers) {
      const startedAt = Date.now()
      try {
        const rows = await provider.run()
        const durationMs = Date.now() - startedAt
        if (rows.length > 0) {
          attempts.push({ provider: provider.name, status: 'success', requestedDays, returnedDays: rows.length, firstDate: rows[0]?.date ?? null, lastDate: rows.at(-1)?.date ?? null, durationMs })
          selectedProvider = provider.name
          history = rows
          break
        }
        // An empty answer is an answer: this provider has no rows, so the next one is tried.
        attempts.push({ provider: provider.name, status: 'empty', requestedDays, returnedDays: 0, firstDate: null, lastDate: null, durationMs })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        attempts.push({ provider: provider.name, status: 'failed', requestedDays, returnedDays: 0, firstDate: null, lastDate: null, durationMs: Date.now() - startedAt, reason })
      }
    }

    if (selectedProvider === null) {
      // Both providers failed. The caller gets the whole trail and stays blocked; there is
      // no degraded basis to fall back on, because a qfq or hfq series mislabelled as raw
      // would be worse than no bar at all.
      const reasons = attempts.map((attempt) => `${attempt.provider}:${attempt.status}${attempt.reason ? `:${attempt.reason}` : ''}`)
      return {
        history: [],
        selectedProvider: null,
        attempts,
        fetchedFromNetwork: true,
        blockedReason: `raw_providers_unavailable:${reasons.join('|')}`,
      }
    }
    return { history, selectedProvider, attempts, fetchedFromNetwork: true }
  }

  /** The benchmark uses the existing index adapters; it is never proxied by a stock adapter. */
  async fetchBenchmarkDailyBars(symbol: string, days: number): Promise<SmartHistoryResult & { fetchedFromNetwork: boolean }> {
    const requestedDays = Math.max(2, Math.min(3000, Math.floor(days)))
    try {
      const result = await getSmartChinaIndexHistory(symbol, requestedDays)
      return { ...result, fetchedFromNetwork: true }
    } catch {
      return { history: [], selectedProvider: null, attempts: [{ provider: 'index_smart', status: 'failed', requestedDays, returnedDays: 0, firstDate: null, lastDate: null, durationMs: 0, reason: 'index_identity_unsupported' }], fetchedFromNetwork: true }
    }
  }

  /**
   * The shared front half of a canonical write: the contract, the rejection rules and the
   * content hash, with no database access at all.
   *
   * Splitting it out is what lets FSI-3 ask "what would this payload hash to?" BEFORE it
   * writes anything, so an already-successful cell whose content changed underneath the
   * cycle can be reported as drift instead of being overwritten by a decision the system
   * is not entitled to make on its own.
   */
  private prepareCanonicalSessionBar(input: {
    symbol: string
    basis: CanonicalBarBasis
    tradeDate: string
    history: StockHistoryData[]
    provider: string | null
    /**
     * Optional target data version. A caller that keeps its signal series in its own
     * versioned store (the C4 forward signal version) passes it here, so a qfq refresh is
     * never written into the shared canonical store by accident.
     */
    dataVersion?: string
    now?: Date
  }) {
    const contract = input.dataVersion
      ? { ...CANONICAL_BAR_BASIS_CONTRACT[input.basis], dataVersion: input.dataVersion }
      : CANONICAL_BAR_BASIS_CONTRACT[input.basis]
    const base = {
      symbol: input.symbol,
      basis: input.basis,
      tradeDate: input.tradeDate,
      adjustType: contract.adjustType,
      dataVersion: contract.dataVersion,
      provider: input.provider ?? null,
      contentHash: null as string | null,
    }
    const now = input.now ?? new Date()
    const today = this.shanghaiDateKey(now)
    const retrievedAt = now
    const reject = (rejectedReason: string) => ({ base, contract, ok: false as const, rejectedReason, bar: null, payloadHash: null, qualityFlags: [] as string[], retrievedAt })

    // A row that declares the OTHER basis is refused outright. Labelling an adjusted
    // series as raw would silently corrupt every execution price, NAV and cost figure
    // downstream, so it is a hard rejection rather than a coercion.
    const mismatchedBasis = input.history.find((row) => row.adjustType !== undefined && row.adjustType !== contract.adjustType)
    if (mismatchedBasis) {
      return reject(`provider_basis_mismatch:${mismatchedBasis.adjustType}!=${contract.adjustType}`)
    }

    if (input.tradeDate > today) return reject('future_session_rejected')
    const bar = input.history.find((item) => String(item.date).slice(0, 10) === input.tradeDate)
    if (!bar) return reject('session_absent_from_provider_history')
    if (!Number.isFinite(bar.close) || bar.close <= 0) return reject('non_positive_close_rejected')
    if (bar.adjustType && bar.adjustType !== contract.adjustType) {
      return reject(`adjustment_mismatch_declared_${bar.adjustType}_expected_${contract.adjustType}`)
    }

    const qualityFlags = [
      ...(!Number.isFinite(bar.open) || bar.open <= 0 ? ['missing_open'] : []),
      ...(!Number.isFinite(bar.high) || bar.high <= 0 ? ['missing_high'] : []),
      ...(!Number.isFinite(bar.low) || bar.low <= 0 ? ['missing_low'] : []),
      ...(!Number.isFinite(bar.volume) || bar.volume < 0 ? ['invalid_volume'] : []),
    ]
    return {
      base, contract, ok: true as const, rejectedReason: null, bar,
      payloadHash: this.hashPayload({ ...bar, provider: input.provider ?? 'unknown' }),
      qualityFlags, retrievedAt,
    }
  }

  /**
   * The content hash a payload WOULD be stored under, without storing it.
   *
   * Returns `rejectedReason` instead of a hash when the payload fails the same fail-closed
   * rules `writeCanonicalSessionBar` applies, so a caller can never hash its way past a
   * future session, an absent session or a mismatched adjustment basis.
   */
  computeCanonicalSessionBarHash(input: {
    symbol: string
    basis: CanonicalBarBasis
    tradeDate: string
    history: StockHistoryData[]
    provider: string | null
    now?: Date
  }): { rejectedReason: string | null; contentHash: string | null; adjustType: string; dataVersion: string } {
    const prepared = this.prepareCanonicalSessionBar(input)
    return {
      rejectedReason: prepared.rejectedReason,
      contentHash: prepared.payloadHash,
      adjustType: prepared.contract.adjustType,
      dataVersion: prepared.contract.dataVersion,
    }
  }

  /**
   * Write exactly one session of one basis into MarketBarCanonical, idempotently.
   *
   * Fail-closed rules, all of them deliberate:
   *   - the bar must exist for the requested session;
   *   - the session may not be in the future relative to Asia/Shanghai;
   *   - a bar that declares an adjustment must declare the one its basis requires, so a qfq
   *     payload can never be persisted as raw or the other way round;
   *   - a bar without a usable close is rejected rather than stored as zero.
   *
   * On success the row keeps its provider, retrieval time, source refs and validation status
   * so the FSI-3 coverage audit can tell a stored fact from an inferred one.
   */
  async writeCanonicalSessionBar(input: {
    symbol: string
    basis: CanonicalBarBasis
    tradeDate: string
    history: StockHistoryData[]
    provider: string | null
    market?: string
    dataVersion?: string
    now?: Date
  }): Promise<{ written: boolean; symbol: string; basis: CanonicalBarBasis; tradeDate: string; adjustType: string; dataVersion: string; provider: string | null; rejectedReason: string | null; contentHash: string | null }> {
    const prepared = this.prepareCanonicalSessionBar(input)
    const { base, contract, ok, rejectedReason, bar, payloadHash, qualityFlags } = prepared
    if (!ok || !bar) return { ...base, written: false, rejectedReason }
    const tradeDateValue = new Date(`${input.tradeDate}T00:00:00.000Z`)
    const retrievedAt = prepared.retrievedAt

    await prisma.marketBarCanonical.upsert({
      where: {
        symbol_market_tradeDate_adjustType_dataVersion: {
          symbol: input.symbol,
          market: input.market ?? 'CN',
          tradeDate: tradeDateValue,
          adjustType: contract.adjustType,
          dataVersion: contract.dataVersion,
        },
      },
      create: {
        symbol: input.symbol,
        market: input.market ?? 'CN',
        timeframe: '1d',
        tradeDate: tradeDateValue,
        adjustType: contract.adjustType,
        openPrice: Number.isFinite(bar.open) ? bar.open : null,
        highPrice: Number.isFinite(bar.high) ? bar.high : null,
        lowPrice: Number.isFinite(bar.low) ? bar.low : null,
        closePrice: bar.close,
        volume: Number.isFinite(bar.volume) ? bar.volume : null,
        amount: Number.isFinite(bar.amount as number) ? (bar.amount as number) : null,
        primaryProvider: input.provider ?? null,
        sourceRefsJson: JSON.stringify([{
          provider: input.provider ?? 'unknown',
          symbol: input.symbol,
          tradeDate: input.tradeDate,
          basis: input.basis,
          retrievedAt: retrievedAt.toISOString(),
          hash: payloadHash,
        }]),
        consensusScore: 1,
        confidence: qualityFlags.length > 0 ? 0.85 : 1,
        validationStatus: qualityFlags.length > 0 ? 'valid_with_warnings' : 'valid',
        dataVersion: contract.dataVersion,
        qualityFlagsJson: JSON.stringify(qualityFlags),
      },
      update: {
        openPrice: Number.isFinite(bar.open) ? bar.open : null,
        highPrice: Number.isFinite(bar.high) ? bar.high : null,
        lowPrice: Number.isFinite(bar.low) ? bar.low : null,
        closePrice: bar.close,
        volume: Number.isFinite(bar.volume) ? bar.volume : null,
        amount: Number.isFinite(bar.amount as number) ? (bar.amount as number) : null,
        primaryProvider: input.provider ?? null,
        sourceRefsJson: JSON.stringify([{
          provider: input.provider ?? 'unknown',
          symbol: input.symbol,
          tradeDate: input.tradeDate,
          basis: input.basis,
          retrievedAt: retrievedAt.toISOString(),
          hash: payloadHash,
        }]),
        validationStatus: qualityFlags.length > 0 ? 'valid_with_warnings' : 'valid',
        qualityFlagsJson: JSON.stringify(qualityFlags),
      },
    })

    return { ...base, written: true, rejectedReason: null, contentHash: payloadHash }
  }

  /**
   * The stored content hash of one canonical cell, or null when nothing is stored there.
   *
   * FSI-3 compares this against the hash of a freshly fetched payload BEFORE writing, so a
   * cell whose content changed underneath an already-successful unit is reported as drift
   * instead of being silently replaced.
   */
  async readCanonicalSessionBarHash(input: {
    symbol: string
    basis: CanonicalBarBasis
    tradeDate: string
    market?: string
  }): Promise<{ contentHash: string | null; validationStatus: string | null; primaryProvider: string | null }> {
    const contract = CANONICAL_BAR_BASIS_CONTRACT[input.basis]
    const row = await prisma.marketBarCanonical.findUnique({
      where: {
        symbol_market_tradeDate_adjustType_dataVersion: {
          symbol: input.symbol,
          market: input.market ?? 'CN',
          tradeDate: new Date(`${input.tradeDate}T00:00:00.000Z`),
          adjustType: contract.adjustType,
          dataVersion: contract.dataVersion,
        },
      },
      select: { sourceRefsJson: true, validationStatus: true, primaryProvider: true },
    })
    if (!row) return { contentHash: null, validationStatus: null, primaryProvider: null }
    // The hash lives inside the sourceRefs entry this writer produced. A row written by
    // anything else has no comparable hash and is reported as null, never invented.
    const refs = (() => { try { return JSON.parse(row.sourceRefsJson) as any[] } catch { return [] as any[] } })()
    const own = Array.isArray(refs) ? refs.find((ref) => ref && typeof ref === 'object' && typeof ref.hash === 'string') : null
    return { contentHash: own?.hash ?? null, validationStatus: row.validationStatus, primaryProvider: row.primaryProvider }
  }
}

export const marketBarCacheService = new MarketBarCacheService()
