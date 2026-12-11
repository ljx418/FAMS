import { createHash } from 'node:crypto'
import { ALIPAY_ALLOCATION_STRATEGY } from '../allocation/alipayAllocationStrategy.js'

export type CompletedSessionFreshnessStatus =
  | 'fresh'
  | 'closed_market_carry'
  | 'stale'
  | 'calendar_unverified'
  | 'source_not_yet_published'
  | 'source_failed'

export type VerifiedSessionCalendar = {
  market: string
  version: string
  sourceRef: string
  coverageFrom: string
  coverageThrough: string
  closedDates: ReadonlySet<string>
  assetTypes: readonly string[]
  fundSymbols?: readonly string[]
  indexSessions?: readonly {
    symbol: string
    market: 'CN'
    coverageFrom: string
    coverageThrough: string
    closeTime: '15:00'
    sourceRef: string
  }[]
}

export type CompletedSessionFreshnessDecision = {
  requiredSessionDate: string | null
  observedSessionDate: string | null
  decisionAt: string
  calendarVersion: string | null
  source: string | null
  freshnessStatus: CompletedSessionFreshnessStatus
  blockingReason: string | null
  inputIdentityHash: string
  benchmarkInstrument?: { symbol: string; market: string; assetType: 'etf' | 'index'; adjustType: 'qfq' | 'none' }
  benchmarkLegs?: Array<{ symbol: string; decision: CompletedSessionFreshnessDecision | null }>
}

type FreshnessInput = {
  now: Date
  observedSessionDate: string | null
  source: string | null
  market: string
  assetType: string
  symbol: string
  identity: string
  observationIdentity?: string | null
  observationEvidence?: DailyBarEvidence
  calendar: VerifiedSessionCalendar | null
  providerStatus?: 'failed' | 'provider_no_new_close' | 'unsupported' | 'other'
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAILY_HISTORY_REQUEST = 'canonical_daily_history_request.v1'
const SHANGHAI_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function validDate(value: string) {
  return DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
}

export type CanonicalDailyBar = {
  symbol: string
  market: string
  timeframe: string
  adjustType: string
  tradeDate: Date
  openPrice: number | null
  highPrice: number | null
  lowPrice: number | null
  closePrice: number
  volume: number | null
  createdAt: Date
  sourceRefsJson: string
}

type DailyBarIdentity = Omit<CanonicalDailyBar, 'tradeDate' | 'createdAt' | 'sourceRefsJson'> & { date: string }
type DailyBarEvidence = { identity: string | null; blockingReason: string | null }

function dailyBarIdentity(bar: DailyBarIdentity, provider: string) {
  const { symbol, market, timeframe, adjustType, date, openPrice, highPrice, lowPrice, closePrice, volume } = bar
  return createHash('sha256').update(JSON.stringify({
    symbol, market, timeframe, adjustType, date, openPrice, highPrice, lowPrice, closePrice, volume, provider,
  })).digest('hex')
}

function dailyBarClose(bar: DailyBarIdentity, provider: unknown) {
  const sourceAllowed = bar.adjustType === 'qfq' ? provider === 'eastmoney' || provider === 'tencent_qfq'
    : bar.adjustType === 'none' && (provider === 'eastmoney_price_index'
      || (bar.symbol === '000300.SH' && (provider === 'sina_price_index' || provider === 'tencent_price_index')))
  if (bar.market !== 'CN' || bar.timeframe !== '1d' || !validDate(bar.date)
    || !Number.isFinite(bar.closePrice) || bar.closePrice <= 0 || !sourceAllowed) return NaN
  return Date.parse(`${bar.date}T15:00:00+08:00`)
}

export function dailyHistoryRequestRef(bar: DailyBarIdentity, provider: string, requestedAt: Date, receivedAt: Date) {
  const closeAt = dailyBarClose(bar, provider)
  if (!Number.isFinite(closeAt) || !(requestedAt.getTime() >= closeAt && receivedAt >= requestedAt)) return null
  // The two times describe the actual bounded request. This is local observation
  // evidence and carries no provider-supplied final flag or publication SLA.
  return { kind: DAILY_HISTORY_REQUEST, provider, requestedAt: requestedAt.toISOString(),
    receivedAt: receivedAt.toISOString(), hash: dailyBarIdentity(bar, provider) }
}

export function canonicalDailySourceRefs(raw: string): unknown[] | null {
  try {
    const refs: unknown = JSON.parse(raw)
    return Array.isArray(refs) ? refs : null
  } catch { return null }
}

export function canonicalDailyBarEvidence(row: CanonicalDailyBar, now: Date): DailyBarEvidence {
  const date = row.tradeDate.toISOString().slice(0, 10)
  const bar = { ...row, date }
  let foundFuture = false
  for (const value of canonicalDailySourceRefs(row.sourceRefsJson) || []) {
    if (!value || typeof value !== 'object') continue
    const ref = value as Record<string, unknown>
    if (ref.kind !== DAILY_HISTORY_REQUEST || typeof ref.provider !== 'string'
      || typeof ref.requestedAt !== 'string' || typeof ref.receivedAt !== 'string') continue
    const reconstructed = dailyHistoryRequestRef(bar, ref.provider, new Date(ref.requestedAt), new Date(ref.receivedAt))
    if (!reconstructed || reconstructed.hash !== ref.hash) continue
    if (new Date(ref.receivedAt) > now) {
      foundFuture = true
      continue
    }
    return { identity: JSON.stringify(reconstructed), blockingReason: null }
  }
  const knownPreClose = row.market === 'CN' && row.createdAt < new Date(`${date}T15:00:00+08:00`)
  return { identity: null, blockingReason: foundFuture ? 'future_daily_bar_evidence'
    : knownPreClose ? 'intraday_daily_bar' : 'daily_bar_completion_unverified' }
}

function localParts(now: Date) {
  const parts = Object.fromEntries(SHANGHAI_CLOCK.formatToParts(now).map((part) => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) }
}

function isOpenDate(date: string, calendar: VerifiedSessionCalendar) {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay()
  return day !== 0 && day !== 6 && !calendar.closedDates.has(date)
}

function lastCompletedSession(now: Date, calendar: VerifiedSessionCalendar, coverageFrom: string) {
  const local = localParts(now)
  const cursor = new Date(`${local.date}T00:00:00.000Z`)
  if (local.hour < 15) cursor.setUTCDate(cursor.getUTCDate() - 1)
  for (let count = 0; count < 12; count += 1) {
    const date = cursor.toISOString().slice(0, 10)
    if (date < coverageFrom) return null
    if (isOpenDate(date, calendar)) return date
    cursor.setUTCDate(cursor.getUTCDate() - 1)
  }
  return null
}

export function requiredCompletedSession(input: Pick<FreshnessInput, 'now' | 'calendar' | 'market' | 'assetType' | 'symbol'>) {
  const calendar = input.calendar
  if (!calendar || !calendar.version || !calendar.sourceRef || calendar.market !== 'CN' || input.market !== 'CN'
    || !validDate(calendar.coverageFrom) || !validDate(calendar.coverageThrough)
    || [...calendar.closedDates].some((date) => !validDate(date)
      || date < calendar.coverageFrom || date > calendar.coverageThrough)
    || calendar.coverageFrom > calendar.coverageThrough) return null
  const indexBindings = input.assetType === 'index' ? calendar.indexSessions?.filter((item) => item.symbol === input.symbol) || [] : []
  const index = indexBindings[0]
  const coverageFrom = index?.coverageFrom ?? calendar.coverageFrom
  const coverageThrough = index?.coverageThrough ?? calendar.coverageThrough
  if (input.assetType === 'index') {
    if (indexBindings.length !== 1 || !index || index.market !== 'CN' || index.closeTime !== '15:00'
      || !index.sourceRef.trim() || !validDate(coverageFrom) || !validDate(coverageThrough)
      || coverageFrom < calendar.coverageFrom || coverageThrough > calendar.coverageThrough || coverageFrom > coverageThrough) return null
  } else if (!calendar.assetTypes.includes(input.assetType)
    || (!['stock', 'etf'].includes(input.assetType)
      && (!['fund', 'bond', 'bond_fund', 'gold'].includes(input.assetType) || !calendar.fundSymbols?.includes(input.symbol)))) return null
  const today = localParts(input.now).date
  if (today < coverageFrom || today > coverageThrough) return null
  const date = lastCompletedSession(input.now, calendar, coverageFrom)
  return date ? { date, calendarVersion: index
    ? createHash('sha256').update(JSON.stringify([calendar.version, index])).digest('hex') : calendar.version } : null
}

export function evaluateCompletedSessionFreshness(input: FreshnessInput): CompletedSessionFreshnessDecision {
  const decisionAt = input.now.toISOString()
  const session = requiredCompletedSession(input)
  const calendarVersion = session?.calendarVersion ?? null
  const requiredSessionDate = session?.date ?? null
  const observedSessionDate = input.observedSessionDate && validDate(input.observedSessionDate)
    ? input.observedSessionDate : null
  const inputIdentityHash = createHash('sha256').update(JSON.stringify({
    identity: input.identity, source: input.source, market: input.market,
    assetType: input.assetType, symbol: input.symbol, calendarVersion,
    requiredSessionDate, observedSessionDate, observationIdentity: input.observationIdentity || null,
    ...(input.observationEvidence ? { dailyBarEvidence: input.observationEvidence.identity } : {}),
  })).digest('hex')
  const base = { requiredSessionDate, observedSessionDate, decisionAt, calendarVersion,
    source: input.source, inputIdentityHash }
  if (!calendarVersion || !requiredSessionDate) return { ...base, freshnessStatus: 'calendar_unverified', blockingReason: 'calendar_unverified' }
  if (input.providerStatus === 'failed' || input.providerStatus === 'unsupported') {
    return { ...base, freshnessStatus: 'source_failed', blockingReason: 'source_failed' }
  }
  if (observedSessionDate && observedSessionDate > requiredSessionDate) {
    return { ...base, freshnessStatus: 'source_failed', blockingReason: 'future_observation' }
  }
  if (!observedSessionDate || observedSessionDate !== requiredSessionDate) {
    const reason = input.providerStatus === 'provider_no_new_close' ? 'source_not_yet_published' : 'stale'
    return { ...base, freshnessStatus: reason, blockingReason: reason }
  }
  if (input.source?.startsWith('market_bar_canonical_') && !input.observationEvidence?.identity) {
    return { ...base, freshnessStatus: 'source_failed',
      blockingReason: input.observationEvidence?.blockingReason || 'daily_bar_completion_unverified' }
  }
  const close = Date.parse(`${observedSessionDate}T15:00:00+08:00`)
  const ageMs = input.now.getTime() - close
  if (ageMs < 0) return { ...base, freshnessStatus: 'source_failed', blockingReason: 'future_observation' }
  const marketClosedToday = !isOpenDate(localParts(input.now).date, input.calendar!)
  return { ...base, freshnessStatus: marketClosedToday || ageMs > 24 * 60 * 60_000
    ? 'closed_market_carry' : 'fresh', blockingReason: null }
}

export function isHistoryDecisionUsable(decision: Partial<CompletedSessionFreshnessDecision> | null | undefined) {
  return !!decision && (decision.freshnessStatus === 'fresh' || decision.freshnessStatus === 'closed_market_carry')
    && typeof decision.requiredSessionDate === 'string' && validDate(decision.requiredSessionDate)
    && decision.observedSessionDate === decision.requiredSessionDate
    && typeof decision.decisionAt === 'string' && !Number.isNaN(Date.parse(decision.decisionAt))
    && typeof decision.calendarVersion === 'string' && decision.calendarVersion.length > 0
    && typeof decision.source === 'string' && decision.source.length > 0
    && typeof decision.inputIdentityHash === 'string' && /^[a-f0-9]{64}$/.test(decision.inputIdentityHash)
    && !decision.blockingReason
}

export function buildBenchmarkSessionProof(input: {
  now: Date
  points: Array<{ date: string; close: number }>
  market: string
  kind: 'multi_asset_composite' | 'price_index' | 'exchange_proxy' | 'not_applicable'
  symbol: string
  groupKey: string
  calendar: VerifiedSessionCalendar | null
  components?: unknown[]
  evidence?: DailyBarEvidence[]
}) {
  const evidence = input.evidence || []
  const missing = evidence.find((item) => !item.identity)
  const instrument = { symbol: input.symbol, market: input.market,
    assetType: input.kind === 'exchange_proxy' ? 'etf' as const : 'index' as const,
    adjustType: input.kind === 'exchange_proxy' ? 'qfq' as const : 'none' as const }
  const decision = evaluateCompletedSessionFreshness({ now: input.now,
    observedSessionDate: input.points.at(-1)?.date || null,
    source: input.kind === 'exchange_proxy' ? 'market_bar_canonical_qfq' : 'market_bar_canonical_index',
    ...instrument, identity: `benchmark:${input.groupKey}:${input.symbol}`,
    observationIdentity: JSON.stringify({ points: input.points, components: input.components || [] }),
    observationEvidence: { identity: (input.kind === 'price_index' || input.kind === 'exchange_proxy') && evidence.length === 1 && !missing
      ? JSON.stringify(evidence.map((item) => item.identity)) : null, blockingReason: missing?.blockingReason || null },
    calendar: input.kind === 'multi_asset_composite' || input.kind === 'not_applicable' ? null : input.calendar })
  return { ...decision, benchmarkInstrument: instrument }
}

export const ALIPAY_BENCHMARK_LEGS = [
  { key: 'equity', symbol: '000300.SH', market: 'CN', assetType: 'index', adjustType: 'none', source: 'market_bar_canonical_index', weight: ALIPAY_ALLOCATION_STRATEGY.weights.equity },
  { key: 'gold', symbol: '518880', market: 'CN', assetType: 'etf', adjustType: 'qfq', source: 'market_bar_canonical_qfq', weight: ALIPAY_ALLOCATION_STRATEGY.weights.gold },
  { key: 'bond', symbol: '511010', market: 'CN', assetType: 'etf', adjustType: 'qfq', source: 'market_bar_canonical_qfq', weight: ALIPAY_ALLOCATION_STRATEGY.weights.bond },
] as const
export const ALIPAY_BENCHMARK_CASH = {
  key: 'cash', symbol: 'CNY_FIXED_1PCT', weight: ALIPAY_ALLOCATION_STRATEGY.weights.cash, annualRate: 0.01,
} as const

type CompositeLeg = { key: string; symbol: string; market: string; assetType: string; adjustType: string;
  weight: number; observationHash: string; decision: CompletedSessionFreshnessDecision }

export function buildCompositeBenchmarkSessionProof(input: { now: Date; points: Array<{ date: string; close: number }>;
  cash: { key: string; symbol: string; weight: number; annualRate: number }; legs: CompositeLeg[] }): CompletedSessionFreshnessDecision {
  const { cash, legs, points } = input
  const bound = ALIPAY_BENCHMARK_LEGS.map((expected) => legs.find((leg) => leg.key === expected.key))
  const compositionValid = legs.length === ALIPAY_BENCHMARK_LEGS.length && bound.every((leg, i) => {
    const expected = ALIPAY_BENCHMARK_LEGS[i]
    const instrument = leg?.decision.benchmarkInstrument
    return !!leg && leg.symbol === expected.symbol && leg.market === expected.market && leg.assetType === expected.assetType
      && leg.adjustType === expected.adjustType && leg.weight === expected.weight
      && instrument?.symbol === expected.symbol && instrument.market === expected.market
      && instrument.assetType === expected.assetType && instrument.adjustType === expected.adjustType
      && leg.decision.source === expected.source && /^[a-f0-9]{64}$/.test(leg.observationHash)
  }) && cash.key === ALIPAY_BENCHMARK_CASH.key && cash.symbol === ALIPAY_BENCHMARK_CASH.symbol
    && cash.weight === ALIPAY_BENCHMARK_CASH.weight && cash.annualRate === ALIPAY_BENCHMARK_CASH.annualRate
  const decisions = bound.flatMap((leg) => leg ? [leg.decision] : [])
  const dates = new Set(decisions.map((decision) => decision.requiredSessionDate))
  const requiredSessionDate = decisions.length === ALIPAY_BENCHMARK_LEGS.length && dates.size === 1
    ? decisions[0].requiredSessionDate : null
  const observedSessionDate = points.at(-1)?.date ?? null
  const failedLeg = decisions.find((decision) => !isHistoryDecisionUsable(decision))
  const failure: Pick<CompletedSessionFreshnessDecision, 'freshnessStatus' | 'blockingReason'> = !compositionValid
    ? { freshnessStatus: 'source_failed', blockingReason: 'benchmark_composition_invalid' }
    : failedLeg ? { freshnessStatus: failedLeg.freshnessStatus, blockingReason: failedLeg.blockingReason || 'benchmark_leg_evidence_invalid' }
      : !requiredSessionDate || requiredSessionDate !== observedSessionDate
        ? { freshnessStatus: 'stale', blockingReason: 'benchmark_common_session_missing' }
        : { freshnessStatus: decisions.some((decision) => decision.freshnessStatus === 'closed_market_carry')
          ? 'closed_market_carry' : 'fresh', blockingReason: null }
  const calendarVersion = decisions.every((decision) => decision.calendarVersion) && requiredSessionDate
    ? createHash('sha256').update(JSON.stringify(decisions.map((decision) => decision.calendarVersion))).digest('hex') : null
  const inputIdentityHash = createHash('sha256').update(JSON.stringify({
    symbol: 'MIX_10_30_30_30', cash, points, calendarVersion,
    legs: legs.map(({ decision, ...leg }) => ({ ...leg, inputIdentityHash: decision.inputIdentityHash })),
  })).digest('hex')
  return { requiredSessionDate, observedSessionDate, calendarVersion, inputIdentityHash, ...failure,
    source: 'market_bar_canonical_composite', decisionAt: input.now.toISOString(),
    benchmarkLegs: ALIPAY_BENCHMARK_LEGS.map(({ symbol }, index) => ({ symbol, decision: bound[index]?.decision ?? null })) }
}
