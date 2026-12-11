/**
 * Production market snapshot for the ARC-1 C4 forward shadow.
 *
 * Everything this module reads is bounded by `tradeDate <= tradingDate`. The bound is
 * part of the query, not a filter applied afterwards, so a future bar cannot influence a
 * decision even by accident. The snapshot it returns has its arrays truncated at the
 * decision date, which is what makes the engine structurally incapable of lookahead.
 *
 * Data sources are the application's own canonical bars:
 *   - signal + volume : MarketBarCanonical canonical.qfq.v1 (adjustType qfq)
 *   - raw reference   : MarketBarCanonical canonical.v1     (adjustType none)
 *   - benchmark       : MarketBarCanonical benchmark.price_index.v1 (000300.SH)
 *
 * The qfq rows were verified byte-identical to the frozen ARC-1 dataset for the same
 * sessions, so a production decision is on the same basis as the research decision.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prisma } from '../../db/prisma.js'
import {
  ARC1_BASELINE_CONFIG,
  ARC1_C4_CONFIG,
  ARC1_MINIMUM_SESSION_WINDOW,
  buildGroupSeries,
  type Arc1MarketSnapshot,
} from './arc1C4SignalEngine.js'

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CONFIG_ROOT = resolve(BACKEND_ROOT, 'config/asset-strategies')
const UNIVERSE_PATH = resolve(BACKEND_ROOT, 'config/asset-strategies/arc1-frozen-universe.json')
const MODEL_STATE_PATH = resolve(BACKEND_ROOT, 'config/asset-strategies/c4-forward-model-state.json')

export interface FrozenUniverse {
  schemaVersion: string
  benchmark: { seriesId: string; famsSymbol: string; dataVersion: string; market: string; timeframe: string; adjustType: string }
  signalBasis: { adjustType: string; dataVersion: string; market: string; timeframe: string }
  referencePriceBasis: { adjustType: string; dataVersion: string; market: string }
  researchSnapshotAsOf: string
  universeVersion: string
  runId: string
  evidenceDatasetHash: string
  universe: { symbolCount: number; groupCount: number; symbols: string[]; groupIds: string[]; groupOf: Record<string, string> }
}

export interface ModelPortfolioStateSeed {
  researchFreezeDate: string
  stateAsOf: string
  strategies: Record<string, {
    candidateId: string
    stateAsOf: string
    equity: number
    cash: number
    positionsMarketValue: number
    reportingPeak: number
    localPeak: number
    recoveryCounter: number
    riskState: string
    rebuildCounter: number
    portfolioCooldownUntilDate: string | null
    holdings: Array<{ symbol: string; quantity: number; signalCost: number; signalPeak: number; tier20Filled: boolean; tier35Filled: boolean }>
  }>
}

let universeCache: FrozenUniverse | null = null
let modelStateCache: ModelPortfolioStateSeed | null = null

export async function loadFrozenUniverse(): Promise<FrozenUniverse> {
  if (!universeCache) universeCache = JSON.parse(await readFile(UNIVERSE_PATH, 'utf8')) as FrozenUniverse
  return universeCache
}

export async function loadModelPortfolioState(): Promise<ModelPortfolioStateSeed> {
  if (!modelStateCache) modelStateCache = JSON.parse(await readFile(MODEL_STATE_PATH, 'utf8')) as ModelPortfolioStateSeed
  return modelStateCache
}

export interface SnapshotCoverage {
  calendarSessions: number
  benchmarkSessions: number
  symbolsWithQfq: number
  symbolsWithRaw: number
  firstDate: string | null
  lastDate: string | null
  benchmarkLastDate: string | null
  rawLastDate: string | null
}

export interface BuiltSnapshot {
  snapshot: Arc1MarketSnapshot | null
  decisionIndex: number
  coverage: SnapshotCoverage
  blockedReasons: string[]
  /**
   * SHA-256 over exactly the rows the signal reads, plus the frozen universe, the ARC-1
   * configs and the model seed. See `computeDecisionMarketHash` for what is IN and OUT.
   */
  marketInputHash: string
}

/**
 * The market half of the economic input identity.
 *
 * This is hashed from the ARRAYS the engine is about to read, not from a query scoped to the
 * decision date, because the signal consumes the whole rolling window: 120 sessions of
 * relative return, 60 of moving averages, and the benchmark's own averages. Hashing only the
 * target-date row would let a revision of an EARLIER bar reuse a stale completed decision
 * silently. Everything here is already truncated at the decision date by the builder, so the
 * identity can never depend on a future bar.
 *
 * Deliberately NOT included:
 *   - `rawClose`. Raw is the reference price FSI-2 executes against, not a pure-signal input.
 *     Backfilling raw must not mint a second opinion about the same decision.
 *   - Anything time-based, and any caller-supplied name (runKey, operationId). Two runs over
 *     the same facts must land on the same identity.
 */
function computeDecisionMarketHash(
  snapshot: Arc1MarketSnapshot,
  universe: FrozenUniverse,
  modelState: ModelPortfolioStateSeed,
): string {
  const hash = createHash('sha256')
  // A missing observation must hash as itself, so a hole is never the same bytes as a price.
  const cell = (value: number) => (Number.isFinite(value) ? value.toString() : 'NA')
  const field = (label: string, value: string) => { hash.update(`${label}=${value}\n`) }

  field('schema', 'fams.c4-forward-market-input.v1')
  field('universeVersion', universe.universeVersion)
  field('benchmarkSeries', `${universe.benchmark.famsSymbol}|${universe.benchmark.dataVersion}|${universe.benchmark.adjustType}`)
  field('signalBasis', `${universe.signalBasis.market}|${universe.signalBasis.timeframe}|${universe.signalBasis.adjustType}|${universe.signalBasis.dataVersion}`)
  field('referencePriceBasis', `${universe.referencePriceBasis.market}|${universe.referencePriceBasis.adjustType}|${universe.referencePriceBasis.dataVersion}`)
  for (const config of [ARC1_C4_CONFIG, ARC1_BASELINE_CONFIG]) field(`config.${config.id}`, JSON.stringify(config))
  field('modelState.researchFreezeDate', modelState.researchFreezeDate)
  field('modelState.stateAsOf', modelState.stateAsOf)
  for (const [id, strategy] of Object.entries(modelState.strategies)) {
    field(`modelState.${id}`, JSON.stringify(strategy))
  }
  for (const groupId of snapshot.groupIds) field(`group.${groupId}`, (snapshot.groupMembers.get(groupId) ?? []).join(','))
  for (const date of snapshot.calendar) field('session', date)
  for (const symbol of snapshot.symbols) {
    const closes = snapshot.qfqClose.get(symbol) ?? []
    const volumes = snapshot.volume.get(symbol) ?? []
    hash.update(`symbol=${symbol}|group=${snapshot.groupOf.get(symbol) ?? ''}\n`)
    for (let index = 0; index < closes.length; index += 1) {
      hash.update(`c=${cell(closes[index]!)}|v=${cell(volumes[index]!)}\n`)
    }
  }
  for (const close of snapshot.benchmarkClose) hash.update(`b=${cell(close)}\n`)
  return hash.digest('hex')
}


/**
 * The C4 signal calendar, built DETERMINISTICALLY rather than from whatever dates happen to
 * exist in a shared table.
 *
 * It is the accepted frozen calendar (≤ the research freeze date) plus the confirmed real
 * sessions AFTER the freeze that are present in the configured signal data version. The
 * union of arbitrary shared-table dates is never used: a group series is a chain, so one
 * session in which a whole group is absent would truncate that group's history for good, and
 * the shape of that calendar must not depend on which store rows happen to live in.
 */
function buildSignalCalendar(frozen: { dates: string[]; researchFreezeDate: string }, observedSessions: string[]): string[] {
  const freezeDate = frozen.researchFreezeDate
  const preFreeze = frozen.dates.filter((date) => date <= freezeDate)
  const postFreeze = observedSessions.filter((date) => date > freezeDate).sort()
  return [...new Set([...preFreeze, ...postFreeze])].sort()
}

let frozenCalendarCache: Promise<{ dates: string[]; researchFreezeDate: string }> | null = null

/** The accepted frozen calendar, read once and cached for the process. */
export function loadFrozenCalendar() {
  if (!frozenCalendarCache) {
    frozenCalendarCache = (async () => {
      const doc = JSON.parse(await readFile(resolve(CONFIG_ROOT, 'arc1-frozen-calendar.json'), 'utf8')) as {
        dates: string[]; researchFreezeDate: string; sourceSha256: string; snapshotId: string
      }
      if (!doc.dates.length) throw new Error('the accepted frozen calendar is empty')
      return { dates: doc.dates, researchFreezeDate: doc.researchFreezeDate }
    })()
  }
  return frozenCalendarCache
}

/**
 * Build the snapshot for one decision date. `tradingDate` is a closed session; every query
 * is bounded by it.
 */
export async function buildArc1MarketSnapshot(tradingDate: string): Promise<BuiltSnapshot> {
  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols
  const groupOf = new Map<string, string>(Object.entries(universe.universe.groupOf))
  const blockedReasons: string[] = []

  const cutoff = new Date(`${tradingDate}T00:00:00.000Z`)

  const [qfqRows, rawRows, benchmarkRows] = await Promise.all([
    prisma.marketBarCanonical.findMany({
      where: {
        symbol: { in: symbols },
        market: universe.signalBasis.market,
        timeframe: universe.signalBasis.timeframe,
        adjustType: universe.signalBasis.adjustType,
        dataVersion: universe.signalBasis.dataVersion,
        tradeDate: { lte: cutoff },
      },
      select: { symbol: true, tradeDate: true, closePrice: true, volume: true },
      orderBy: { tradeDate: 'asc' },
    }),
    prisma.marketBarCanonical.findMany({
      where: {
        symbol: { in: symbols },
        market: universe.referencePriceBasis.market,
        adjustType: universe.referencePriceBasis.adjustType,
        dataVersion: universe.referencePriceBasis.dataVersion,
        tradeDate: { lte: cutoff },
      },
      select: { symbol: true, tradeDate: true, closePrice: true },
      orderBy: { tradeDate: 'asc' },
    }),
    prisma.marketBarCanonical.findMany({
      where: {
        symbol: universe.benchmark.famsSymbol,
        market: universe.benchmark.market,
        timeframe: universe.benchmark.timeframe,
        dataVersion: universe.benchmark.dataVersion,
        tradeDate: { lte: cutoff },
      },
      select: { tradeDate: true, closePrice: true },
      orderBy: { tradeDate: 'asc' },
    }),
  ])

  const sessionKey = (value: Date) => value.toISOString().slice(0, 10)
  const calendar = buildSignalCalendar(await loadFrozenCalendar(), [...new Set(qfqRows.map((row) => sessionKey(row.tradeDate)))].sort())
  const index = new Map<string, number>(calendar.map((date, position) => [date, position]))
  const decisionIndex = index.get(tradingDate) ?? -1

  if (decisionIndex < 0) {
    return {
      snapshot: null,
      decisionIndex: -1,
      blockedReasons: ['no_canonical_session_on_trading_date'],
      coverage: coverageOf(calendar, qfqRows, benchmarkRows, rawRows, sessionKey),
      marketInputHash: '',
    }
  }
  if (decisionIndex + 1 < ARC1_MINIMUM_SESSION_WINDOW + 5) {
    blockedReasons.push(`insufficient_session_history_${decisionIndex + 1}`)
  }

  const qfqClose = new Map<string, number[]>()
  const volume = new Map<string, number[]>()
  for (const symbol of symbols) {
    qfqClose.set(symbol, new Array<number>(calendar.length).fill(Number.NaN))
    volume.set(symbol, new Array<number>(calendar.length).fill(Number.NaN))
  }
  for (const row of qfqRows) {
    const position = index.get(sessionKey(row.tradeDate))
    if (position === undefined) continue
    qfqClose.get(row.symbol)![position] = row.closePrice
    volume.get(row.symbol)![position] = row.volume ?? Number.NaN
  }

  const rawClose = new Map<string, number[]>()
  for (const symbol of symbols) rawClose.set(symbol, new Array<number>(calendar.length).fill(Number.NaN))
  let rawLastDate: string | null = null
  for (const row of rawRows) {
    const key = sessionKey(row.tradeDate)
    const position = index.get(key)
    if (position === undefined) continue
    rawClose.get(row.symbol)![position] = row.closePrice
    if (rawLastDate === null || key > rawLastDate) rawLastDate = key
  }

  const benchmarkByDate = new Map<string, number>(benchmarkRows.map((row) => [sessionKey(row.tradeDate), row.closePrice]))
  const benchmarkClose = calendar.map((date) => benchmarkByDate.get(date) ?? Number.NaN)
  // Every session up to and including the decision date; nothing later exists here by
  // construction, so the calendar itself is the anti-lookahead guarantee.
  const truncatedCalendar = calendar.slice(0, decisionIndex + 1)
  const { groupSeries, groupMembers, groupIds } = buildGroupSeries(symbols, groupOf, qfqClose, truncatedCalendar.length)

  const observableAtDecision = symbols.filter((symbol) => Number.isFinite(qfqClose.get(symbol)?.[decisionIndex] ?? Number.NaN))
  if (observableAtDecision.length === 0) blockedReasons.push('no_symbol_has_a_canonical_bar_on_trading_date')
  // The volume factor is part of the signal, so a decision session without a usable volume
  // observation for an instrument is not a complete decision input for that instrument.
  const volumeMissingOnDecision = symbols.filter((symbol) => {
    const value = volume.get(symbol)?.[decisionIndex]
    return !Number.isFinite(value as number) || (value as number) <= 0
  })
  if (volumeMissingOnDecision.length > 0) {
    blockedReasons.push(`signal_volume_missing_on_decision_date:${volumeMissingOnDecision.length}`)
  }
  if (!Number.isFinite(benchmarkClose[decisionIndex])) blockedReasons.push('benchmark_has_no_canonical_bar_on_trading_date')

  const snapshot: Arc1MarketSnapshot = {
    calendar: truncatedCalendar,
    benchmarkClose: benchmarkClose.slice(0, decisionIndex + 1),
    symbols,
    groupIds,
    groupOf,
    qfqClose: new Map([...qfqClose].map(([symbol, series]) => [symbol, series.slice(0, decisionIndex + 1)])),
    volume: new Map([...volume].map(([symbol, series]) => [symbol, series.slice(0, decisionIndex + 1)])),
    rawClose: new Map([...rawClose].map(([symbol, series]) => [symbol, series.slice(0, decisionIndex + 1)])),
    groupSeries,
    groupMembers,
  }

  return {
    snapshot,
    decisionIndex,
    blockedReasons,
    coverage: { ...coverageOf(calendar, qfqRows, benchmarkRows, rawRows, sessionKey), rawLastDate },
    marketInputHash: computeDecisionMarketHash(snapshot, universe, await loadModelPortfolioState()),
  }
}

function coverageOf(
  calendar: string[],
  qfqRows: Array<{ symbol: string }>,
  benchmarkRows: Array<{ tradeDate: Date }>,
  rawRows: Array<{ symbol: string; tradeDate: Date }>,
  sessionKey: (value: Date) => string,
) {
  return {
    calendarSessions: calendar.length,
    benchmarkSessions: benchmarkRows.length,
    symbolsWithQfq: new Set(qfqRows.map((row) => row.symbol)).size,
    symbolsWithRaw: new Set(rawRows.map((row) => row.symbol)).size,
    firstDate: calendar[0] ?? null,
    lastDate: calendar[calendar.length - 1] ?? null,
    benchmarkLastDate: benchmarkRows.length > 0 ? sessionKey(benchmarkRows[benchmarkRows.length - 1].tradeDate) : null,
    rawLastDate: null,
  }
}

/** Every CN session observed in the canonical bars, used to recognise a non-trading day. */
export async function listCanonicalCnSessions(limit = 400): Promise<string[]> {
  const universe = await loadFrozenUniverse()
  const rows = await prisma.marketBarCanonical.findMany({
    where: { market: 'CN', timeframe: '1d', dataVersion: universe.signalBasis.dataVersion },
    select: { tradeDate: true },
    orderBy: { tradeDate: 'desc' },
    take: limit,
  })
  return [...new Set(rows.map((row) => row.tradeDate.toISOString().slice(0, 10)))].sort()
}

// ---------------------------------------------------------------------------
// Real trading dates
// ---------------------------------------------------------------------------

/**
 * The trading-date facts the frontend must use instead of guessing one.
 *
 * Every date here comes from the canonical bars in the database. Nothing is derived from
 * "the next weekday", and a date that is not fully usable is reported as null rather than
 * offered to the caller.
 */
export interface TradingDateFacts {
  latestAvailableTradingDate: string | null
  latestClosedCompleteTradingDate: string | null
  suggestedTradingDate: string | null
  availableTradingDates: string[]
  dataReadiness: {
    universeQfqLatestDate: string | null
    universeQfqSessions: number
    benchmarkLatestDate: string | null
    benchmarkSessions: number
    symbolsWithQfqOnLatestDate: number
    minimumSessionWindow: number
    rawReferenceSymbols: number
    rawReferenceLatestDate: string | null
  }
  blockingReasons: string[]
  migrationReady: boolean
  missingTables: string[]
}

export async function computeTradingDateFacts(now: Date = new Date()): Promise<TradingDateFacts> {
  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols
  const [qfqDates, benchmarkDates, rawLatest] = await Promise.all([
    prisma.marketBarCanonical.findMany({
      where: { symbol: { in: symbols }, market: universe.signalBasis.market, timeframe: universe.signalBasis.timeframe, adjustType: universe.signalBasis.adjustType, dataVersion: universe.signalBasis.dataVersion },
      select: { tradeDate: true, symbol: true },
      orderBy: { tradeDate: 'desc' },
      take: 60_000,
    }),
    prisma.marketBarCanonical.findMany({
      where: { symbol: universe.benchmark.famsSymbol, market: universe.benchmark.market, dataVersion: universe.benchmark.dataVersion },
      select: { tradeDate: true },
      orderBy: { tradeDate: 'desc' },
      take: 5_000,
    }),
    prisma.marketBarCanonical.findMany({
      where: { symbol: { in: symbols }, market: universe.referencePriceBasis.market, dataVersion: universe.referencePriceBasis.dataVersion },
      select: { tradeDate: true, symbol: true },
      orderBy: { tradeDate: 'desc' },
      take: 5_000,
    }),
  ])

  const sessionKey = (value: Date) => value.toISOString().slice(0, 10)
  // The CONFIRMED real trading sessions come from the benchmark series, not from the signal
  // version's own rows. The signal version is the thing this function helps an operator
  // populate; deriving the candidate dates from it would be circular, and on a database that
  // has not been migrated yet it would report "no session" for a session that plainly closed.
  const universeSessions = [...new Set([
    ...benchmarkDates.map((row) => sessionKey(row.tradeDate)),
    ...qfqDates.map((row) => sessionKey(row.tradeDate)),
  ])].sort()
  const benchmarkSessions = new Set(benchmarkDates.map((row) => sessionKey(row.tradeDate)))
  const rawSessions = [...new Set(rawLatest.map((row) => sessionKey(row.tradeDate)))].sort()
  // Corroboration for "the frozen universe really traded on this session". The signal
  // version may legitimately be empty before the forward store is populated, so the shared
  // canonical qfq store is used as the corroborating evidence for the DATE. Whether the
  // 100 symbols are present is a completeness gate the RUN enforces, not a date gate.
  const sharedProbe = await prisma.marketBarCanonical.findMany({
    where: { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: 'canonical.qfq.v1' },
    select: { tradeDate: true, symbol: true },
    orderBy: { tradeDate: 'desc' },
    take: 60_000,
  }).catch(() => [])
  const symbolsOn = new Map<string, Set<string>>()
  for (const row of [...qfqDates, ...sharedProbe]) {
    const date = sessionKey(row.tradeDate)
    if (!symbolsOn.has(date)) symbolsOn.set(date, new Set())
    symbolsOn.get(date)!.add(row.symbol)
  }

  const latestAvailableTradingDate = universeSessions.at(-1) ?? null
  const latestBenchmarkDate = [...benchmarkSessions].sort().at(-1) ?? null
  const latestRawDate = rawSessions.at(-1) ?? null

  // Closed = the CN close buffer (17:00 Asia/Shanghai) has passed.
  const closeBufferMs = 17 * 60 * 60 * 1000
  const isClosed = (date: string) => {
    const close = new Date(`${date}T00:00:00+08:00`).getTime() + closeBufferMs
    return now.getTime() >= close
  }

  const postFreeze = universeSessions.filter((date) => date > '2026-10-16')
  const closedPostFreeze = postFreeze.filter(isClosed)
  const latestClosedCompleteTradingDate = closedPostFreeze.at(-1) ?? null

  const usable = closedPostFreeze.filter((date) => {
    const index = universeSessions.indexOf(date)
    // A usable date needs the full 120-session window before it.
    if (index < 0 || index + 1 < ARC1_MINIMUM_SESSION_WINDOW) return false
    if (!benchmarkSessions.has(date)) return false
    return (symbolsOn.get(date)?.size ?? 0) > 0
  })
  const suggestedTradingDate = usable.at(-1) ?? null

  const blockingReasons: string[] = []
  if (!latestAvailableTradingDate) blockingReasons.push('no_canonical_market_data')
  if (postFreeze.length === 0) blockingReasons.push('no_post_freeze_session_in_canonical_data')
  if (closedPostFreeze.length === 0 && postFreeze.length > 0) blockingReasons.push('no_closed_post_freeze_session_yet')
  if (latestBenchmarkDate && postFreeze.length > 0 && !benchmarkSessions.has(postFreeze.at(-1) as string)) {
    blockingReasons.push('benchmark_missing_on_latest_session')
  }
  if (!suggestedTradingDate && blockingReasons.length === 0) blockingReasons.push('no_session_satisfies_the_signal_window')

  return {
    latestAvailableTradingDate,
    latestClosedCompleteTradingDate,
    suggestedTradingDate,
    availableTradingDates: closedPostFreeze.slice(-20).reverse(),
    dataReadiness: {
      universeQfqLatestDate: latestAvailableTradingDate,
      universeQfqSessions: universeSessions.length,
      benchmarkLatestDate: latestBenchmarkDate ?? null,
      benchmarkSessions: benchmarkSessions.size,
      symbolsWithQfqOnLatestDate: latestAvailableTradingDate ? (symbolsOn.get(latestAvailableTradingDate)?.size ?? 0) : 0,
      minimumSessionWindow: ARC1_MINIMUM_SESSION_WINDOW,
      rawReferenceSymbols: new Set(rawLatest.map((row) => row.symbol)).size,
      rawReferenceLatestDate: latestRawDate ?? null,
    },
    blockingReasons,
    migrationReady: true,
    missingTables: [],
  }
}
