import { prisma } from '../../db/prisma.js'
import { getJsonWithCurlOnly, getTextWithCurlOnly } from '../../utils/httpJson.js'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAlipayPosition } from '../allocation/allocationPolicyService.js'
import type { StockHistoryData } from '../../utils/stockUtils.js'
import { canonicalDailyBarEvidence, canonicalDailySourceRefs, dailyHistoryRequestRef, requiredCompletedSession,
  evaluateCompletedSessionFreshness, isHistoryDecisionUsable, type CompletedSessionFreshnessDecision,
  type VerifiedSessionCalendar } from './completedSessionFreshness.js'

export const FUND_HISTORY_SOURCE = 'eastmoney_cumulative_nav'
const DAY_MS = 86_400_000
const MAX_LOOKBACK_DAYS = 240
const FUND_TYPES = new Set(['fund', 'bond', 'bond_fund', 'gold'])
const SUPPORTED_TYPES = new Set([...FUND_TYPES, 'stock', 'etf'])
const CN_CLOSURE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../../config/asset-strategies/cn-market-closures.json')

type HistoryPreheatRawItem = {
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
export type HistoryPreheatItem = HistoryPreheatRawItem & CompletedSessionFreshnessDecision

type FundNavRow = { date: string; close: number }
export type FundHistoryProvider = {
  identity: (symbol: string) => Promise<string>
  page: (symbol: string, pageIndex: number, fromDate: string, toDate: string) => Promise<unknown>
}
type Holding = { id: string; assetId: string; userId: string; updatedAt: Date; marketValue: number | null; quantity?: number; tags: string; labels: string; asset: { symbol: string; name: string; type: string; exchange?: string | null } }
type PreheatScope = 'all' | 'alipay' | 'broker'
type HistoryReadDb = Pick<typeof prisma, 'position' | 'priceHistory' | 'marketBarCanonical'>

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
  return day !== 0 && day !== 6 && !closedDates.has(local.date) && local.hour >= 15
    ? local.date : priorWeekday(local.date, closedDates)
}

async function loadKnownClosures() {
  try {
    const value = JSON.parse(await readFile(CN_CLOSURE_PATH, 'utf8')) as { closedDates?: unknown }
    return new Set((Array.isArray(value.closedDates) ? value.closedDates : [])
      .filter((date): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)))
  } catch { return new Set<string>() }
}

export async function loadVerifiedCalendar(asset?: Holding['asset']): Promise<VerifiedSessionCalendar | null> {
  if (asset && (marketForAsset(asset) !== 'CN' || !['stock', 'etf', 'index'].includes(asset.type))) return null
  try {
    const raw = await readFile(CN_CLOSURE_PATH, 'utf8')
    const value = JSON.parse(raw) as { market?: unknown; sourceRef?: unknown; coverageFrom?: unknown;
      coverageThrough?: unknown; closedDates?: unknown; verifiedAssetTypes?: unknown; fundSymbols?: unknown; indexSessions?: unknown }
    if (value.market !== 'CN' || typeof value.sourceRef !== 'string' || !value.sourceRef.trim()
      || typeof value.coverageFrom !== 'string' || typeof value.coverageThrough !== 'string'
      || !Array.isArray(value.closedDates) || !Array.isArray(value.verifiedAssetTypes)) return null
    const closedDates = value.closedDates.filter((date): date is string => typeof date === 'string')
    const assetTypes = value.verifiedAssetTypes.filter((type): type is string => typeof type === 'string')
    if (closedDates.length !== value.closedDates.length || assetTypes.length !== value.verifiedAssetTypes.length) return null
    const fundSymbols = Array.isArray(value.fundSymbols)
      ? value.fundSymbols.filter((symbol): symbol is string => typeof symbol === 'string') : []
    if (Array.isArray(value.fundSymbols) && fundSymbols.length !== value.fundSymbols.length) return null
    const indexSessions: NonNullable<VerifiedSessionCalendar['indexSessions']>[number][] = []
    if (value.indexSessions !== undefined) {
      if (!Array.isArray(value.indexSessions)) return null
      for (const entry of value.indexSessions) {
        if (!entry || entry.symbol !== '000300.SH' || entry.market !== 'CN' || entry.closeTime !== '15:00'
          || typeof entry.coverageFrom !== 'string' || typeof entry.coverageThrough !== 'string'
          || typeof entry.sourceRef !== 'string' || !entry.sourceRef.trim()) return null
        indexSessions.push({ symbol: entry.symbol, market: entry.market, closeTime: entry.closeTime,
          coverageFrom: entry.coverageFrom, coverageThrough: entry.coverageThrough, sourceRef: entry.sourceRef })
      }
    }
    if (asset?.type === 'index' && !indexSessions.some((item) => item.symbol === asset.symbol)) return null
    return { market: 'CN', version: createHash('sha256').update(raw).digest('hex'), sourceRef: value.sourceRef,
      coverageFrom: value.coverageFrom, coverageThrough: value.coverageThrough,
      closedDates: new Set(closedDates), assetTypes, fundSymbols, indexSessions }
  } catch { return null }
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
  return JSON.stringify({ id: position.id, assetId: position.assetId, userId: position.userId,
    updatedAt: position.updatedAt.toISOString(), quantity: position.quantity, marketValue: position.marketValue,
    tags: position.tags, labels: position.labels, symbol: position.asset.symbol, name: position.asset.name,
    type: position.asset.type, exchange: position.asset.exchange })
}

export function marketForAsset(asset: Holding['asset']) {
  if (asset.type === 'index' && asset.symbol === '000300.SH' && [undefined, null, 'CN', 'SH', 'SZ'].includes(asset.exchange)) return 'CN'
  if (!['stock', 'etf'].includes(asset.type)) return asset.exchange || 'CN'
  if (asset.exchange === 'HK' || asset.exchange === 'US' || asset.exchange === 'BJ') return asset.exchange
  if (asset.exchange === 'SH' || asset.exchange === 'SZ') return 'CN'
  if ((asset.exchange === 'CN' || !asset.exchange) && /^(?:6|5|0|1|2|3)\d{5}$/.test(asset.symbol)) return 'CN'
  return 'unknown'
}

export class HoldingsHistoryPreheatService {
  private readonly inFlight = new Map<string, Promise<HistoryPreheatRawItem>>()
  private readonly fundRequests = new Map<string, Promise<FundNavRow[]>>()
  private readonly noNewUntil = new Map<string, string>()

  constructor(private readonly db: typeof prisma = prisma,
    private readonly fundProvider: FundHistoryProvider = liveFundProvider,
    private readonly closureLoader: () => Promise<Set<string>> = loadKnownClosures,
    private readonly stockProvider: (symbol: string, days: number) => Promise<StockHistoryData[]> = async (symbol, days) => {
      const { getSmartQfqStockHistory } = await import('../../utils/stockUtils.js')
      return (await getSmartQfqStockHistory(symbol, days)).history
    }, private readonly calendarLoader: (asset?: Holding['asset']) => Promise<VerifiedSessionCalendar | null> = loadVerifiedCalendar,
    private readonly clock = () => new Date()) {}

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

  private async rememberNoNew(userId: string, key: string, assetId: string, expectedDate: string,
    beforeWrite?: (transaction: any) => Promise<void>) {
    const idempotencyKey = `${key}:${expectedDate}`
    await this.db.$transaction(async (tx) => {
      if (beforeWrite) await beforeWrite(tx)
      await tx.operation.upsert({
        where: { type_idempotencyKey: { type: 'holdings_history_no_new_close', idempotencyKey } },
        create: { userId, type: 'holdings_history_no_new_close', status: 'completed', createdBy: 'preheat',
          idempotencyKey, completedAt: new Date(), inputJson: JSON.stringify({ assetId, expectedDate }),
          resultJson: JSON.stringify({ status: 'provider_no_new_close' }) },
        update: {},
      })
    })
    this.noNewUntil.set(key, expectedDate)
  }

  private async getOpenPositions(userId: string, scope: PreheatScope, assetIds?: string[], db: HistoryReadDb = this.db) {
    const positions = await db.position.findMany({
      where: { userId, status: 'open', ...(assetIds ? { assetId: { in: assetIds } } : {}) },
      include: { asset: true }, orderBy: { assetId: 'asc' },
    })
    return positions.filter((position) => position.asset.type !== 'cash' && scopeMatches(position, scope))
  }

  private async lastFundDate(assetId: string, db: HistoryReadDb = this.db) {
    const row = await db.priceHistory.findFirst({
      where: { assetId, source: FUND_HISTORY_SOURCE, isValid: true, closePrice: { gt: 0 } },
      orderBy: { timestamp: 'desc' }, select: { timestamp: true },
    })
    return row?.timestamp.toISOString().slice(0, 10) || null
  }

  private lastStockBar(symbol: string, market: string, assetId: string, db: HistoryReadDb = this.db, through?: string) {
    return db.marketBarCanonical.findFirst({
      where: { symbol, market, timeframe: '1d', dataVersion: 'canonical.v1', adjustType: 'qfq',
        validationStatus: 'valid', closePrice: { gt: 0 },
        ...(through ? { tradeDate: { lte: new Date(`${through}T23:59:59.999Z`) } } : {}),
        OR: [{ assetId }, { assetId: null }] },
      orderBy: { tradeDate: 'desc' },
    })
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
    calendar: VerifiedSessionCalendar | null, closedDates: ReadonlySet<string>, clock: () => Date,
    beforeWrite?: (transaction: any) => Promise<void>): Promise<HistoryPreheatRawItem> {
    const asset = holding.asset
    const market = marketForAsset(asset)
    const required = requiredCompletedSession({ now, calendar, market, assetType: asset.type, symbol: asset.symbol })
    const source = FUND_TYPES.has(asset.type) ? FUND_HISTORY_SOURCE : ['stock', 'etf'].includes(asset.type) ? 'market_bar_canonical_qfq' : null
    const previousBar = source && source !== FUND_HISTORY_SOURCE
      ? await this.lastStockBar(asset.symbol, market, holding.assetId, this.db, required?.date) : null
    const beforeLastDate = source === FUND_HISTORY_SOURCE
      ? await this.lastFundDate(holding.assetId)
      : previousBar?.tradeDate.toISOString().slice(0, 10) || null
    const base: HistoryPreheatRawItem = {
      assetId: holding.assetId, symbol: asset.symbol, name: asset.name, beforeLastDate,
      afterLastDate: beforeLastDate, insertedRows: 0, status: 'failed', source, errorCode: null,
      calendarBasis: 'weekend_and_operator_closure_only',
    }
    if (!SUPPORTED_TYPES.has(asset.type)) return { ...base, status: 'unsupported', errorCode: 'asset_type_unsupported' }
    if (!/^\d{6}$/.test(asset.symbol)) return { ...base, status: 'unsupported', errorCode: 'asset_symbol_invalid' }
    if (market !== 'CN') return { ...base, status: 'unsupported', errorCode: 'asset_market_unsupported' }
    // Open-ended fund NAV sessions are not attested by the SSE/SZSE exchange calendar.
    // Probe only through today's local date; a missing NAV stays blocked by the later decision.
    const expectedDate = source === FUND_HISTORY_SOURCE
      ? localDate(now).date : required?.date ?? expectedPublishedStockDate(now, closedDates)
    const effectiveNow = clock()
    const priorEvidence = previousBar ? canonicalDailyBarEvidence(previousBar, effectiveNow) : null
    if (!manual && (source === FUND_HISTORY_SOURCE ? beforeLastDate && beforeLastDate >= expectedDate
      : beforeLastDate === expectedDate && priorEvidence?.identity)) return { ...base, status: 'skipped_fresh' }
    const noNewKey = `${userId}:${holding.assetId}:${source}:${beforeLastDate || 'missing'}`
      + (source === FUND_HISTORY_SOURCE ? '' : ':daily-request-evidence')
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
        const requestedAt = clock()
        const received = await this.stockProvider(asset.symbol, requestedDays)
        const receivedAt = clock()
        const history = received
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
        const candidates = history.flatMap((row) => {
          if (beforeLastDate && (row.date < beforeLastDate || (row.date === beforeLastDate && priorEvidence?.identity))) return []
          const bar = { symbol: asset.symbol, market: 'CN', timeframe: '1d', adjustType: 'qfq', date: row.date,
            openPrice: row.open, highPrice: row.high, lowPrice: row.low, closePrice: row.close, volume: row.volume || null }
          const ref = typeof row.source === 'string'
            ? dailyHistoryRequestRef(bar, row.source, requestedAt, receivedAt) : null
          return ref ? [{ row, bar, ref }] : []
        })
        if (candidates.length === 0) {
          await this.rememberNoNew(userId, noNewKey, holding.assetId, expectedDate, beforeWrite)
          return { ...base, status: 'provider_no_new_close' }
        }
        const current = await this.getOpenPositions(userId, scope, [holding.assetId])
        if (!current.some((position) => positionIdentity(position) === positionIdentity(holding))) {
          return { ...base, errorCode: 'holding_scope_changed_before_write' }
        }
        let insertedRows = 0
        let supportedExisting = false
        await this.db.$transaction(async (tx) => {
          if (beforeWrite) await beforeWrite(tx)
          const scoped = await tx.position.findMany({ where: { userId, status: 'open', assetId: holding.assetId }, include: { asset: true } })
          if (!scoped.some((position) => scopeMatches(position, scope) && positionIdentity(position) === positionIdentity(holding))) {
            throw new Error('holding_scope_changed_inside_transaction')
          }
          for (const { row, bar, ref } of candidates) {
            const tradeDate = new Date(`${row.date}T00:00:00.000Z`)
            const key = { symbol: asset.symbol, market: 'CN', tradeDate, adjustType: 'qfq', dataVersion: 'canonical.v1' }
            const existing = await tx.marketBarCanonical.findUnique({ where: { symbol_market_tradeDate_adjustType_dataVersion: key } })
            if (existing) {
              if (existing.assetId && existing.assetId !== holding.assetId) throw new Error('canonical_asset_identity_conflict')
              if (existing.closePrice !== row.close) throw new Error('canonical_price_conflict')
              if (existing.timeframe !== '1d' || existing.validationStatus !== 'valid') throw new Error('canonical_bar_unverified')
              if (!canonicalDailyBarEvidence(existing, receivedAt).identity) {
                if (existing.openPrice !== bar.openPrice || existing.highPrice !== bar.highPrice
                  || existing.lowPrice !== bar.lowPrice || existing.volume !== bar.volume) throw new Error('canonical_bar_payload_conflict')
                const refs = canonicalDailySourceRefs(existing.sourceRefsJson)
                if (!refs) throw new Error('canonical_source_refs_invalid')
                await tx.marketBarCanonical.update({ where: { id: existing.id },
                  data: { sourceRefsJson: JSON.stringify([...refs, ref]) } })
              }
              supportedExisting = true
              continue
            }
            await tx.marketBarCanonical.create({ data: {
              ...key, assetId: holding.assetId, timeframe: '1d', openPrice: bar.openPrice, highPrice: bar.highPrice,
              lowPrice: bar.lowPrice, closePrice: bar.closePrice, volume: bar.volume,
              primaryProvider: row.source, sourceRefsJson: JSON.stringify([`${row.source}:${asset.symbol}:${row.date}`, ref]),
              validationStatus: 'valid', qualityFlagsJson: '[]', consensusScore: 1, confidence: 1,
            } })
            insertedRows += 1
          }
        })
        const afterLastDate = (await this.lastStockBar(asset.symbol, market, holding.assetId, this.db,
          required?.date))?.tradeDate.toISOString().slice(0, 10) || null
        return { ...base, afterLastDate, insertedRows, status: insertedRows > 0 || supportedExisting ? 'refreshed' : 'provider_no_new_close' }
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
        await this.rememberNoNew(userId, noNewKey, holding.assetId, expectedDate, beforeWrite)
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
      const afterLastDate = await this.lastFundDate(holding.assetId)
      return { ...base, afterLastDate, insertedRows, status: afterLastDate && afterLastDate > (beforeLastDate || '') ? 'refreshed' : 'provider_no_new_close' }
    } catch (error) {
      return { ...base, errorCode: error instanceof Error ? error.message : String(error) }
    }
  }

  private async decide(holding: Holding, scopedPositions: Holding[], now: Date,
    calendar: VerifiedSessionCalendar | null, status: HistoryPreheatRawItem['status'],
    db: HistoryReadDb = this.db): Promise<CompletedSessionFreshnessDecision> {
    const source = FUND_TYPES.has(holding.asset.type) ? FUND_HISTORY_SOURCE
      : ['stock', 'etf'].includes(holding.asset.type) ? 'market_bar_canonical_qfq' : null
    const market = marketForAsset(holding.asset)
    const required = requiredCompletedSession({ now, calendar, market, assetType: holding.asset.type, symbol: holding.asset.symbol })
    const observation = source === FUND_HISTORY_SOURCE
      ? await db.priceHistory.findFirst({ where: { assetId: holding.assetId, source: FUND_HISTORY_SOURCE,
        isValid: true, closePrice: { gt: 0 } }, orderBy: { timestamp: 'desc' },
        select: { id: true, timestamp: true, closePrice: true, createdAt: true } })
      : source ? await this.lastStockBar(holding.asset.symbol, market, holding.assetId, db, required?.date) : null
    const observedSessionDate = observation
      ? ('timestamp' in observation ? observation.timestamp : observation.tradeDate).toISOString().slice(0, 10) : null
    const dailyBar = observation && 'tradeDate' in observation ? observation : null
    const observationIdentity = dailyBar ? JSON.stringify({ id: dailyBar.id, tradeDate: dailyBar.tradeDate,
      closePrice: dailyBar.closePrice, updatedAt: dailyBar.updatedAt, primaryProvider: dailyBar.primaryProvider,
      sourceRefsJson: dailyBar.sourceRefsJson }) : observation ? JSON.stringify(observation) : null
    const identities = scopedPositions.filter((position) => position.assetId === holding.assetId)
      .map(positionIdentity).sort()
    return evaluateCompletedSessionFreshness({ now, observedSessionDate, source,
      market, assetType: holding.asset.type, symbol: holding.asset.symbol,
      identity: JSON.stringify({ assetId: holding.assetId, holdings: identities }), observationIdentity, calendar,
      observationEvidence: dailyBar ? canonicalDailyBarEvidence(dailyBar, now) : undefined,
      providerStatus: status === 'failed' || status === 'unsupported' ? status
        : status === 'provider_no_new_close' ? status : 'other' })
  }

  async revalidateDecision(input: { userId: string; scope: PreheatScope; items: HistoryPreheatItem[];
    now?: Date; db?: HistoryReadDb }) {
    if (input.items.length === 0 || new Set(input.items.map((item) => item.assetId)).size !== input.items.length) {
      throw new Error('holdings_history_decision_scope_invalid')
    }
    const now = input.now || this.clock()
    const db = input.db || this.db
    const positions = await this.getOpenPositions(input.userId, input.scope, undefined, db)
    const byAsset = new Map<string, Holding>()
    for (const position of positions) if (!byAsset.has(position.assetId)) byAsset.set(position.assetId, position)
    if (byAsset.size !== input.items.length || input.items.some((item) => !byAsset.has(item.assetId))) {
      throw new Error('holdings_history_decision_scope_changed')
    }
    const revalidated: HistoryPreheatItem[] = []
    for (const item of input.items) {
      const holding = byAsset.get(item.assetId)!
      if (holding.asset.symbol !== item.symbol || holding.asset.name !== item.name) {
        throw new Error('holdings_history_decision_asset_changed')
      }
      const calendar = await this.calendarLoader(holding.asset)
      const decision = await this.decide(holding, positions, now, calendar, item.status, db)
      if (!isHistoryDecisionUsable(decision) || decision.inputIdentityHash !== item.inputIdentityHash
        || decision.source !== item.source || decision.calendarVersion !== item.calendarVersion) {
        throw new Error(`holdings_history_decision_stale:${item.assetId}:${decision.blockingReason || 'identity_changed'}`)
      }
      revalidated.push({ ...item, ...decision })
    }
    return revalidated
  }

  async inspect(input: { userId: string; scope: PreheatScope; assetIds?: string[]; now?: Date; db?: HistoryReadDb }) {
    const now = input.now || this.clock()
    const db = input.db || this.db
    const positions = await this.getOpenPositions(input.userId, input.scope, input.assetIds, db)
    const unique = [...new Map(positions.map((position) => [position.assetId, position])).values()]
    const items: HistoryPreheatItem[] = []
    for (const position of unique) {
      const calendar = await this.calendarLoader(position.asset)
      const decision = await this.decide(position, positions, now, calendar, 'skipped_fresh', db)
      items.push({ assetId: position.assetId, symbol: position.asset.symbol, name: position.asset.name,
        beforeLastDate: decision.observedSessionDate, afterLastDate: decision.observedSessionDate,
        insertedRows: 0, status: 'skipped_fresh', errorCode: null, ...decision })
    }
    return { schemaVersion: 'fams.holdings-history-preheat.v1' as const, userId: input.userId,
      scope: input.scope, generatedAt: now.toISOString(), items }
  }

  async run(input: { userId: string; scope: PreheatScope; assetIds?: string[]; manual?: boolean; now?: Date;
    beforeWrite?: (transaction: any) => Promise<void>;
    onItem?: (item: HistoryPreheatItem, completed: number, total: number) => Promise<void> }) {
    const clock = input.now ? () => input.now! : this.clock
    const positions = await this.getOpenPositions(input.userId, input.scope, input.assetIds)
    if (input.assetIds && new Set(positions.map((position) => position.assetId)).size !== new Set(input.assetIds).size) {
      throw new Error('holdings_history_scope_invalid')
    }
    const unique = [...new Map(positions.map((position) => [position.assetId, position])).values()]
    const items: HistoryPreheatItem[] = []
    for (const position of unique) {
      const calendar = await this.calendarLoader(position.asset)
      const closedDates = calendar?.closedDates || (['stock', 'etf'].includes(position.asset.type)
        ? await this.closureLoader() : new Set<string>())
      const key = `${input.userId}:${input.scope}:${position.assetId}:${input.manual === true ? 'manual' : 'auto'}`
      let pending = this.inFlight.get(key)
      if (!pending) {
        pending = this.preheatOne(input.userId, input.scope, position, input.manual === true, clock(), calendar, closedDates, clock, input.beforeWrite)
        this.inFlight.set(key, pending)
        void pending.finally(() => { if (this.inFlight.get(key) === pending) this.inFlight.delete(key) }).catch(() => undefined)
      }
      const raw = await pending
      items.push({ ...raw, ...await this.decide(position, positions, clock(), calendar, raw.status) })
      if (input.onItem) await input.onItem(items.at(-1)!, items.length, unique.length)
    }
    return { schemaVersion: 'fams.holdings-history-preheat.v1' as const, userId: input.userId, scope: input.scope, generatedAt: clock().toISOString(), items }
  }
}

export const holdingsHistoryPreheatService = new HoldingsHistoryPreheatService()
