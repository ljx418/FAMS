import { prisma } from '../../db/prisma.js'
import { getJsonWithCurlOnly, getTextWithCurlOnly } from '../../utils/httpJson.js'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { isAlipayPosition } from '../allocation/allocationPolicyService.js'
import type { StockHistoryData } from '../../utils/stockUtils.js'

export const FUND_HISTORY_SOURCE = 'eastmoney_cumulative_nav'
const DAY_MS = 86_400_000
const STALE_MS = 72 * 60 * 60_000
const MAX_LOOKBACK_DAYS = 240
const FUND_TYPES = new Set(['fund', 'bond', 'bond_fund', 'gold'])
const SUPPORTED_TYPES = new Set([...FUND_TYPES, 'stock', 'etf'])
const CN_CLOSURE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../../config/asset-strategies/cn-market-closures.json')

export type HistoryPreheatItem = {
  assetId: string
  symbol: string
  name: string
  beforeLastDate: string | null
  afterLastDate: string | null
  insertedRows: number
  status: 'refreshed' | 'skipped_fresh' | 'provider_no_new_close' | 'unsupported' | 'failed'
  source: string | null
  errorCode: string | null
  nextAction?: string | null
  calendarBasis?: 'weekend_and_operator_closure_only'
}

type FundNavRow = { date: string; close: number }
export type FundHistoryProvider = {
  identity: (symbol: string) => Promise<string>
  page: (symbol: string, pageIndex: number, fromDate: string, toDate: string) => Promise<unknown>
}
type Holding = { id: string; assetId: string; updatedAt: Date; marketValue: number | null; tags: string; labels: string; asset: { symbol: string; name: string; type: string } }
type PreheatScope = 'all' | 'alipay' | 'broker'

const shanghaiParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
})

function localDate(now: Date) {
  const parts = Object.fromEntries(shanghaiParts.formatToParts(now).map((part) => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) }
}

function priorWeekday(date: string, closedDates: ReadonlySet<string> = new Set()) {
  const cursor = new Date(`${date}T00:00:00.000Z`)
  do { cursor.setUTCDate(cursor.getUTCDate() - 1) } while ([0, 6].includes(cursor.getUTCDay()) || closedDates.has(cursor.toISOString().slice(0, 10)))
  return cursor.toISOString().slice(0, 10)
}

export function expectedPublishedFundDate(now: Date, closedDates: ReadonlySet<string> = new Set()) {
  const local = localDate(now)
  const day = new Date(`${local.date}T00:00:00.000Z`).getUTCDay()
  return day !== 0 && day !== 6 && !closedDates.has(local.date) && local.hour >= 23
    ? local.date : priorWeekday(local.date, closedDates)
}

export function expectedPublishedStockDate(now: Date, closedDates: ReadonlySet<string> = new Set()) {
  const local = localDate(now)
  const day = new Date(`${local.date}T00:00:00.000Z`).getUTCDay()
  return day !== 0 && day !== 6 && !closedDates.has(local.date) && local.hour >= 16
    ? local.date : priorWeekday(local.date, closedDates)
}

export async function loadKnownClosures() {
  try {
    const value = JSON.parse(await readFile(CN_CLOSURE_PATH, 'utf8')) as { closedDates?: unknown }
    return new Set((Array.isArray(value.closedDates) ? value.closedDates : [])
      .filter((date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)))
  } catch { return new Set<string>() }
}

const liveFundProvider: FundHistoryProvider = {
  identity: (symbol) => getTextWithCurlOnly(`https://fund.eastmoney.com/pingzhongdata/${symbol}.js`, {
    timeout: 20_000, headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': 'curl/8.5.0' },
  }),
  page: (symbol, pageIndex, fromDate, toDate) => getJsonWithCurlOnly<unknown>('https://api.fund.eastmoney.com/f10/lsjz', {
    timeout: 20_000,
    params: { fundCode: symbol, pageIndex, pageSize: 50, startDate: fromDate, endDate: toDate },
    headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': 'curl/8.5.0' },
  }),
}

export function needsHistoricalPreheat(lastDate: string | null, now: Date) {
  if (!lastDate) return true
  return now.getTime() - Date.parse(`${lastDate}T15:00:00+08:00`) > STALE_MS
}

export function parseCumulativeFundHistory(payload: unknown, requestedSymbol: string, identityCode: string): FundNavRow[] {
  if (identityCode !== requestedSymbol) throw new Error('provider_identity_mismatch')
  const response = payload as { Data?: { LSJZList?: unknown; FundCode?: string }; FundCode?: string }
  const returnedCode = response?.Data?.FundCode || response?.FundCode
  if (returnedCode && returnedCode !== requestedSymbol) throw new Error('provider_identity_mismatch')
  const raw = response?.Data?.LSJZList
  if (!Array.isArray(raw)) throw new Error('provider_rows_missing')
  const byDate = new Map<string, number>()
  for (const value of raw) {
    const item = value as { FSRQ?: unknown; LJJZ?: unknown }
    const date = String(item?.FSRQ || '')
    const close = Number(item?.LJJZ)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date
      || !Number.isFinite(close) || close <= 0) throw new Error('provider_invalid_nav')
    const previous = byDate.get(date)
    if (previous !== undefined && previous !== close) throw new Error('provider_duplicate_date_conflict')
    byDate.set(date, close)
  }
  return [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date))
}

export function parseFundProviderIdentity(text: string) {
  const match = text.match(/(?:var\s+)?fS_code\s*=\s*["'](\d{6})["']/)
  if (!match) throw new Error('provider_identity_missing')
  return match[1]
}

export function verifyExistingFundClose(existing: { closePrice: number; isValid: boolean } | null, incomingClose: number) {
  if (!existing) return false
  if (existing.closePrice !== incomingClose || !existing.isValid) throw new Error('fund_history_price_conflict')
  return true
}

export function validateFundHistoryPage(payload: unknown, pageIndex: number, previousTotal: number | null, pageSize = 50) {
  const response = payload as { TotalCount?: unknown; PageIndex?: unknown; Data?: { LSJZList?: unknown; PageIndex?: unknown } }
  // f10/lsjz reports TotalCount at the response root (see the existing fundUtils consumer).
  if (response?.TotalCount === null || response?.TotalCount === undefined || response.TotalCount === '') {
    throw new Error('provider_total_count_invalid')
  }
  const totalCount = Number(response.TotalCount)
  if (!Number.isSafeInteger(totalCount) || totalCount < 0) throw new Error('provider_total_count_invalid')
  if (previousTotal !== null && previousTotal !== totalCount) throw new Error('provider_total_count_changed')
  if (totalCount > 12 * pageSize) throw new Error('provider_page_limit_exceeded')
  const returnedPageIndex = response.PageIndex ?? response.Data?.PageIndex
  if (returnedPageIndex !== undefined && Number(returnedPageIndex) !== pageIndex) {
    throw new Error('provider_page_index_mismatch')
  }
  const raw = response.Data?.LSJZList
  if (!Array.isArray(raw)) throw new Error('provider_rows_missing')
  const expectedRows = Math.max(0, Math.min(pageSize, totalCount - (pageIndex - 1) * pageSize))
  if (raw.length !== expectedRows) throw new Error('provider_page_incomplete')
  return { totalCount, expectedRows }
}

function scopeMatches(position: Holding, scope: PreheatScope) {
  if (scope === 'all') return true
  const alipay = isAlipayPosition(position)
  return scope === 'alipay' ? alipay : !alipay
}

function positionIdentity(position: Holding) {
  return `${position.id}:${position.assetId}:${position.asset.symbol}:${position.asset.type}:${position.updatedAt.toISOString()}:${position.tags}:${position.labels}`
}

function positionIdentityHash(position: Holding) {
  return createHash('sha256').update(positionIdentity(position)).digest('hex')
}

export class HoldingsHistoryPreheatService {
  private readonly inFlight = new Map<string, Promise<HistoryPreheatItem>>()
  private readonly fundRequests = new Map<string, Promise<FundNavRow[]>>()
  private readonly noNewUntil = new Map<string, string>()

  constructor(private readonly db: typeof prisma = prisma,
    private readonly fundProvider: FundHistoryProvider = liveFundProvider,
    private readonly closureLoader: () => Promise<Set<string>> = loadKnownClosures,
    private readonly stockProvider: (symbol: string, days: number) => Promise<StockHistoryData[]> = async (symbol, days) => {
      const { getSmartQfqStockHistory } = await import('../../utils/stockUtils.js')
      return (await getSmartQfqStockHistory(symbol, days)).history
    }) {}

  private async fetchFundRowsCoalesced(symbol: string, fromDate: string, toDate: string) {
    const key = `${symbol}:${fromDate}:${toDate}`
    let pending = this.fundRequests.get(key)
    if (!pending) {
      pending = this.fetchFundRows(symbol, fromDate, toDate)
      this.fundRequests.set(key, pending)
      void pending.finally(() => { if (this.fundRequests.get(key) === pending) this.fundRequests.delete(key) }).catch(() => undefined)
    }
    return pending
  }

  private async rememberNoNew(userId: string, key: string, holding: Holding, scope: PreheatScope, expectedDate: string,
    beforeWrite?: (transaction: any) => Promise<void>) {
    const idempotencyKey = `${key}:${expectedDate}`
    await this.db.$transaction(async (tx) => {
      if (beforeWrite) await beforeWrite(tx)
      const scoped = await tx.position.findMany({ where: { userId, status: 'open', assetId: holding.assetId }, include: { asset: true } })
      if (!scoped.some((position: Holding) => scopeMatches(position, scope) && positionIdentity(position) === positionIdentity(holding))) {
        throw new Error('holding_scope_changed_inside_transaction')
      }
      await tx.operation.upsert({
        where: { type_idempotencyKey: { type: 'holdings_history_no_new_close', idempotencyKey } },
        create: { userId, type: 'holdings_history_no_new_close', status: 'completed', createdBy: 'preheat',
          idempotencyKey, completedAt: new Date(), inputJson: JSON.stringify({ assetId: holding.assetId, expectedDate }),
          resultJson: JSON.stringify({ status: 'provider_no_new_close' }) },
        update: {},
      })
    })
    this.noNewUntil.set(key, expectedDate)
  }

  private async getOpenPositions(userId: string, scope: PreheatScope, assetIds?: string[]) {
    const positions = await this.db.position.findMany({
      where: { userId, status: 'open', ...(assetIds ? { assetId: { in: assetIds } } : {}) },
      include: { asset: true }, orderBy: { assetId: 'asc' },
    })
    return positions.filter((position) => position.asset.type !== 'cash' && scopeMatches(position, scope))
  }

  private async lastFundDate(assetId: string, expectedDate: string) {
    const row = await this.db.priceHistory.findFirst({
      where: { assetId, source: FUND_HISTORY_SOURCE, isValid: true, closePrice: { gt: 0 },
        timestamp: { lt: new Date(Date.parse(`${expectedDate}T00:00:00.000Z`) + DAY_MS) } },
      orderBy: { timestamp: 'desc' }, select: { timestamp: true },
    })
    return row?.timestamp.toISOString().slice(0, 10) || null
  }

  private async lastStockDate(symbol: string, market: string, assetId: string, expectedDate: string) {
    const row = await this.db.marketBarCanonical.findFirst({
      where: { symbol, market, timeframe: '1d', dataVersion: 'canonical.v1', adjustType: 'qfq',
        validationStatus: 'valid', closePrice: { gt: 0 }, tradeDate: { lte: new Date(`${expectedDate}T00:00:00.000Z`) },
        OR: [{ assetId }, { assetId: null }] },
      orderBy: { tradeDate: 'desc' }, select: { tradeDate: true },
    })
    return row?.tradeDate.toISOString().slice(0, 10) || null
  }

  private async fetchFundRows(symbol: string, fromDate: string, toDate: string): Promise<FundNavRow[]> {
    const identity = await this.fundProvider.identity(symbol)
    const identityCode = parseFundProviderIdentity(identity)
    const rows: FundNavRow[] = []
    let totalCount: number | null = null
    for (let pageIndex = 1; pageIndex <= 12; pageIndex += 1) {
      const payload = await this.fundProvider.page(symbol, pageIndex, fromDate, toDate)
      const pageMeta = validateFundHistoryPage(payload, pageIndex, totalCount)
      totalCount = pageMeta.totalCount
      const page = parseCumulativeFundHistory(payload, symbol, identityCode)
      if (page.length !== pageMeta.expectedRows) throw new Error('provider_page_duplicate_date')
      if (page.some((row) => row.date < fromDate || row.date > toDate)) throw new Error('provider_date_out_of_bounds')
      rows.push(...page)
      if (rows.length === totalCount) break
    }
    if (totalCount === null || rows.length !== totalCount) throw new Error('provider_page_incomplete')
    const complete = parseCumulativeFundHistory({ Data: { FundCode: symbol, LSJZList: rows.map((row) => ({ FSRQ: row.date, LJJZ: row.close })) } }, symbol, identityCode)
    if (complete.length !== totalCount) throw new Error('provider_page_overlap_or_gap')
    return complete
  }

  private async preheatOne(userId: string, scope: PreheatScope, holding: Holding, manual: boolean, now: Date,
    closedDates: ReadonlySet<string>, beforeWrite?: (transaction: any) => Promise<void>): Promise<HistoryPreheatItem> {
    const asset = holding.asset
    const source = FUND_TYPES.has(asset.type) ? FUND_HISTORY_SOURCE : ['stock', 'etf'].includes(asset.type) ? 'market_bar_canonical_qfq' : null
    const expectedDate = source === FUND_HISTORY_SOURCE
      ? expectedPublishedFundDate(now, closedDates) : expectedPublishedStockDate(now, closedDates)
    const beforeLastDate = source === FUND_HISTORY_SOURCE
      ? await this.lastFundDate(holding.assetId, expectedDate)
      : source ? await this.lastStockDate(asset.symbol, 'CN', holding.assetId, expectedDate) : null
    const base: HistoryPreheatItem = {
      assetId: holding.assetId, symbol: asset.symbol, name: asset.name, beforeLastDate,
      afterLastDate: beforeLastDate, insertedRows: 0, status: 'failed', source, errorCode: null,
      calendarBasis: 'weekend_and_operator_closure_only',
    }
    if (!SUPPORTED_TYPES.has(asset.type)) return { ...base, status: 'unsupported', errorCode: 'asset_type_unsupported' }
    if (!/^\d{6}$/.test(asset.symbol)) return { ...base, status: 'unsupported', errorCode: 'asset_symbol_invalid' }
    if (!manual && !needsHistoricalPreheat(beforeLastDate, now)) return { ...base, status: 'skipped_fresh' }
    if (!manual && beforeLastDate && beforeLastDate >= expectedDate) return { ...base, status: 'skipped_fresh' }
    const noNewKey = `${userId}:${holding.assetId}:${source}:${positionIdentityHash(holding)}:${beforeLastDate || 'missing'}`
    if (!manual && (this.noNewUntil.get(noNewKey) === expectedDate
      || await this.db.operation.findUnique({ where: { type_idempotencyKey: {
        type: 'holdings_history_no_new_close', idempotencyKey: `${noNewKey}:${expectedDate}`,
      } } }))) return { ...base, status: 'provider_no_new_close' }
    const from = beforeLastDate || new Date(now.getTime() - MAX_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10)
    try {
      if (source !== FUND_HISTORY_SOURCE) {
        const gapDays = beforeLastDate
          ? Math.ceil((now.getTime() - Date.parse(`${beforeLastDate}T00:00:00.000Z`)) / DAY_MS)
          : MAX_LOOKBACK_DAYS
        const requestedDays = Math.min(3000, Math.max(120, Math.ceil(gapDays * 252 / 365) + 100))
        const history = (await this.stockProvider(asset.symbol, requestedDays))
          .filter((row) => row.date <= expectedDate)
          .sort((left, right) => left.date.localeCompare(right.date))
        if (history.length === 0) return { ...base, errorCode: 'stock_history_provider_empty' }
        if (history.some((row) => row.adjustType !== 'qfq' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
          || !Number.isFinite(row.close) || row.close <= 0)) {
          return { ...base, errorCode: 'stock_history_adjustment_unverified' }
        }
        if (beforeLastDate && history[0]?.date > beforeLastDate
          && Date.parse(`${history[0].date}T00:00:00.000Z`) - Date.parse(`${beforeLastDate}T00:00:00.000Z`) > 7 * DAY_MS) {
          return { ...base, errorCode: 'stock_history_gap_exceeds_bounded_fetch',
            nextAction: '本次最多请求3000根前复权日线，仍未覆盖旧断点；须另行核验更早数据，不得跳写冒充连续补齐。' }
        }
        const missing = history.filter((row) => !beforeLastDate || row.date > beforeLastDate)
        if (missing.length === 0) {
          await this.rememberNoNew(userId, noNewKey, holding, scope, expectedDate, beforeWrite)
          return { ...base, status: 'provider_no_new_close' }
        }
        const current = await this.getOpenPositions(userId, scope, [holding.assetId])
        if (!current.some((position) => positionIdentity(position) === positionIdentity(holding))) {
          return { ...base, errorCode: 'holding_scope_changed_before_write' }
        }
        let insertedRows = 0
        await this.db.$transaction(async (tx) => {
          if (beforeWrite) await beforeWrite(tx)
          const scoped = await tx.position.findMany({ where: { userId, status: 'open', assetId: holding.assetId }, include: { asset: true } })
          if (!scoped.some((position) => scopeMatches(position, scope) && positionIdentity(position) === positionIdentity(holding))) {
            throw new Error('holding_scope_changed_inside_transaction')
          }
          for (const row of missing) {
            const tradeDate = new Date(`${row.date}T00:00:00.000Z`)
            const key = { symbol: asset.symbol, market: 'CN', tradeDate, adjustType: 'qfq', dataVersion: 'canonical.v1' }
            const existing = await tx.marketBarCanonical.findUnique({ where: { symbol_market_tradeDate_adjustType_dataVersion: key } })
            if (existing) {
              if (existing.assetId && existing.assetId !== holding.assetId) throw new Error('canonical_asset_identity_conflict')
              if (existing.validationStatus !== 'valid' || existing.timeframe !== '1d' || existing.closePrice <= 0) {
                throw new Error('canonical_validation_untrusted')
              }
              if (existing.closePrice !== row.close) throw new Error('canonical_price_conflict')
              continue
            }
            await tx.marketBarCanonical.create({ data: {
              ...key, assetId: holding.assetId, timeframe: '1d', openPrice: row.open, highPrice: row.high,
              lowPrice: row.low, closePrice: row.close, volume: row.volume || null,
              primaryProvider: row.source, sourceRefsJson: JSON.stringify([`${row.source}:${asset.symbol}:${row.date}`]),
              validationStatus: 'valid', qualityFlagsJson: '[]', consensusScore: 1, confidence: 1,
            } })
            insertedRows += 1
          }
        })
        const afterLastDate = await this.lastStockDate(asset.symbol, 'CN', holding.assetId, expectedDate)
        return { ...base, afterLastDate, insertedRows,
          status: afterLastDate && afterLastDate > (beforeLastDate || '') ? 'refreshed' : 'provider_no_new_close' }
      }
      const rows = await this.fetchFundRowsCoalesced(asset.symbol, beforeLastDate || from, expectedDate)
      if (beforeLastDate) {
        const providerLast = rows.find((row) => row.date === beforeLastDate)
        if (providerLast) {
          const dayStart = new Date(`${beforeLastDate}T00:00:00.000Z`)
          const storedLast = await this.db.priceHistory.findFirst({ where: {
            assetId: holding.assetId, source: FUND_HISTORY_SOURCE,
            timestamp: { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) },
          } })
          try { verifyExistingFundClose(storedLast, providerLast.close) }
          catch { return { ...base, errorCode: 'fund_history_price_conflict' } }
        }
      }
      const missing = rows.filter((row) => !beforeLastDate || row.date > beforeLastDate)
      if (missing.length === 0) {
        await this.rememberNoNew(userId, noNewKey, holding, scope, expectedDate, beforeWrite)
        return { ...base, status: 'provider_no_new_close' }
      }
      const current = await this.getOpenPositions(userId, scope, [holding.assetId])
      if (!current.some((position) => positionIdentity(position) === positionIdentity(holding))) {
        return { ...base, errorCode: 'holding_scope_changed_before_write' }
      }
      let insertedRows = 0
      await this.db.$transaction(async (tx) => {
        if (beforeWrite) await beforeWrite(tx)
        const scoped = await tx.position.findMany({ where: { userId, status: 'open', assetId: holding.assetId }, include: { asset: true } })
        if (!scoped.some((position) => scopeMatches(position, scope) && positionIdentity(position) === positionIdentity(holding))) {
          throw new Error('holding_scope_changed_inside_transaction')
        }
        for (const row of missing) {
          const timestamp = new Date(`${row.date}T00:00:00.000Z`)
          const existed = await tx.priceHistory.findFirst({ where: {
            assetId: holding.assetId, source: FUND_HISTORY_SOURCE,
            timestamp: { gte: timestamp, lt: new Date(timestamp.getTime() + DAY_MS) },
          } })
          if (verifyExistingFundClose(existed, row.close)) continue
          await tx.priceHistory.create({ data: { assetId: holding.assetId, timestamp, closePrice: row.close, source: FUND_HISTORY_SOURCE, isValid: true } })
          insertedRows += 1
        }
      })
      const afterLastDate = await this.lastFundDate(holding.assetId, expectedDate)
      return { ...base, afterLastDate, insertedRows, status: afterLastDate && afterLastDate > (beforeLastDate || '') ? 'refreshed' : 'provider_no_new_close' }
    } catch (error) {
      return { ...base, errorCode: error instanceof Error ? error.message : String(error) }
    }
  }

  async run(input: { userId: string; scope: PreheatScope; assetIds?: string[]; manual?: boolean; now?: Date;
    beforeWrite?: (transaction: any) => Promise<void>;
    onItem?: (item: HistoryPreheatItem, completed: number, total: number) => Promise<void> }) {
    const now = input.now || new Date()
    const closedDates = await this.closureLoader()
    const positions = await this.getOpenPositions(input.userId, input.scope, input.assetIds)
    if (input.assetIds && new Set(positions.map((position) => position.assetId)).size !== new Set(input.assetIds).size) {
      throw new Error('holdings_history_scope_invalid')
    }
    const unique = [...new Map(positions.map((position) => [position.assetId, position])).values()]
    const items: HistoryPreheatItem[] = []
    for (const position of unique) {
      const key = `${input.userId}:${input.scope}:${position.assetId}:${positionIdentityHash(position)}:${input.manual === true ? 'manual' : 'auto'}`
      let pending = this.inFlight.get(key)
      if (!pending) {
        pending = this.preheatOne(input.userId, input.scope, position, input.manual === true, now, closedDates, input.beforeWrite)
        this.inFlight.set(key, pending)
        void pending.finally(() => { if (this.inFlight.get(key) === pending) this.inFlight.delete(key) }).catch(() => undefined)
      }
      items.push(await pending)
      if (input.onItem) await input.onItem(items.at(-1)!, items.length, unique.length)
    }
    return { schemaVersion: 'fams.holdings-history-preheat.v1' as const, userId: input.userId, scope: input.scope, generatedAt: new Date().toISOString(), items }
  }
}

export const holdingsHistoryPreheatService = new HoldingsHistoryPreheatService()
