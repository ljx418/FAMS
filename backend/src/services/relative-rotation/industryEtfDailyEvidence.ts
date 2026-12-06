import type { Bar, IndustryEtfRotationBacktestRequest, PreparedTarget, SimulationOutput } from './industryEtfRotationBacktestService.js'
import type { IndustryEtfRegistration } from './industryEtfRegistry.js'
import { buildRelativeRotationSeries } from './relativeRotationService.js'

export const dailyEvidenceVersion = 'industry_etf.daily_evidence.v1'
export const dailyCounterfactual = 'synthetic.strict_unfrozen_d1_d4.v1'

export type DailyExecution = { status: 'tradable'; price: number } | { status: 'suspended' | 'unknown' }
export interface DailyHoldingEvidence {
  symbol: string
  signalClose: number | null
  signalAvailableAt: string | null
  openingMark: number | null
  valuation: number | null
  execution: DailyExecution
}
export interface VisibleBar extends Bar { availableAt: string }
export interface DailyEvidenceInput {
  version: typeof dailyEvidenceVersion
  profile: typeof dailyCounterfactual
  registryRef: string
  sourceRef: string
  calendar: string[]
  days: Array<{
    date: string
    signalDate: string
    cutoff: string
    universeComplete: boolean
    active: Array<{ symbol: string; listingDate: string; effectiveFrom: string; availableAt: string; prefix: VisibleBar[] | null }>
    benchmarkPrefix: VisibleBar[] | null
    holdings: DailyHoldingEvidence[]
  }>
}
export interface DailyEvidenceRequest extends IndustryEtfRotationBacktestRequest {
  dailyEvidence: DailyEvidenceInput
}
export interface PreparedEvidenceDay {
  date: string
  signalDate: string
  rankTargets: PreparedTarget[]
  missingRanking: string[]
  rankComplete: boolean
  benchmark: Bar[]
  holdings: Map<string, DailyHoldingEvidence>
}
export interface DailyEvidenceSimulationOutput extends Omit<SimulationOutput, 'metrics' | 'equityCurve' | 'finalPositions'> {
  metrics: SimulationOutput['metrics'] | null
  metricsUnavailable: 'MISSING_DAILY_VALUATION' | null
  equityCurve: Array<Omit<SimulationOutput['equityCurve'][number], 'drawdownPercent'> & { drawdownPercent: number | null }>
  finalPositions: Array<{ symbol: string; name: string; shares: number; marketValue: number | null; weightPercent: number | null }>
  evidenceDays: Array<{
    date: string
    signalDate: string
    rankActionReady: boolean
    missingRanking: string[]
    ranked: string[]
    cash: number
    equity: number | null
    positions: Array<{ symbol: string; shares: number; marketValue: number | null }>
  }>
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const dayCode = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value
const instant = (value: string) => {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    || !dayCode(value.slice(0, 10))) return NaN
  return Date.parse(value)
}

function visiblePrefix(rows: VisibleBar[] | null, sessions: ReadonlyMap<string, number>, signal: string, cutoff: number): Bar[] {
  let prior = ''
  if (!rows) return []
  return rows.map(({ availableAt, ...bar }) => {
    const stamp = instant(availableAt)
    if (!sessions.has(bar.date) || bar.date <= prior || bar.date > signal || !positive(bar.close)
      || !Number.isFinite(stamp) || stamp < Date.parse(bar.date + 'T15:00:00+08:00') || stamp > cutoff) {
      throw new Error('ETF_DAILY_NON_CAUSAL_OR_INVALID_PREFIX')
    }
    prior = bar.date
    return bar
  })
}

export function validateDailyEvidenceEnvelope(input: DailyEvidenceInput) {
  if (input?.version !== dailyEvidenceVersion || input.profile !== dailyCounterfactual) {
    throw new Error('ETF_DAILY_EVIDENCE_VERSION_OR_PROFILE_UNSUPPORTED')
  }
  if (!input.registryRef?.trim() || !input.sourceRef?.trim()) throw new Error('ETF_DAILY_EVIDENCE_IDENTITY_REQUIRED')
}

export function prepareDailyEvidence(input: DailyEvidenceInput, registry: IndustryEtfRegistration[]) {
  const sessions = new Map(input.calendar.map((date, i) => [date, i]))
  if (sessions.size !== input.calendar.length || input.calendar.some((date, i) =>
    !dayCode(date) || (i > 0 && date <= input.calendar[i - 1]))) throw new Error('ETF_DAILY_CALENDAR_INVALID')
  if (!input.days.length) throw new Error('ETF_DAILY_PERIOD_REQUIRED')
  const registrations = new Map(registry.map(row => [row.symbol, row]))
  const used = new Set<string>()
  const days = new Map<string, PreparedEvidenceDay>()
  let priorIndex: number | undefined
  for (const row of input.days) {
    const index = sessions.get(row.date)
    const cutoff = instant(row.cutoff)
    if (index === undefined || index < 1 || row.signalDate !== input.calendar[index - 1]
      || (priorIndex !== undefined && index !== priorIndex + 1) || !Number.isFinite(cutoff)
      || !row.cutoff.startsWith(row.signalDate + 'T') || !row.cutoff.endsWith('+08:00')
      || typeof row.universeComplete !== 'boolean') throw new Error('ETF_DAILY_SESSION_BINDING_INVALID')
    priorIndex = index
    const benchmark = visiblePrefix(row.benchmarkPrefix, sessions, row.signalDate, cutoff)
    const rankTargets: PreparedTarget[] = [], missingRanking: string[] = []
    const seen = new Set<string>()
    for (const member of row.active) {
      const registration = registrations.get(member.symbol)
      if (!registration || seen.has(member.symbol)) throw new Error('ETF_DAILY_REGISTRY_BINDING_INVALID')
      seen.add(member.symbol)
      used.add(member.symbol)
      if (!dayCode(member.listingDate) || !dayCode(member.effectiveFrom)
        || member.effectiveFrom < member.listingDate || member.effectiveFrom > row.signalDate
        || !Number.isFinite(instant(member.availableAt)) || instant(member.availableAt) > cutoff) {
        throw new Error('ETF_DAILY_MEMBERSHIP_NOT_VISIBLE')
      }
      const bars = visiblePrefix(member.prefix, sessions, row.signalDate, cutoff)
      if (bars.some(bar => bar.date < member.listingDate)) throw new Error('ETF_DAILY_PRE_LISTING_HISTORY')
      // Warm-up shortfall with a visible current close is an explicit non-rankable observation.
      if (bars.at(-1)?.date !== row.signalDate) { missingRanking.push(member.symbol); continue }
      if (bars.length < 80) continue
      const rrg = buildRelativeRotationSeries(bars, benchmark, 'daily').points
      const latest = rrg.at(-1)
      if (latest?.date !== row.signalDate || !Number.isFinite(latest.relativeTrend) || !Number.isFinite(latest.relativeMomentum)) {
        missingRanking.push(member.symbol)
        continue
      }
      rankTargets.push({ symbol: member.symbol, name: registration.name, cluster: registration.cluster,
        bars, barByDate: new Map(bars.map(bar => [bar.date, bar])), rrgByDate: new Map(rrg.map(point => [point.date, point])) })
    }
    const holdings = new Map<string, DailyHoldingEvidence>()
    for (const fact of row.holdings) {
      if (!registrations.has(fact.symbol) || holdings.has(fact.symbol)) throw new Error('ETF_DAILY_HOLDING_BINDING_INVALID')
      const quoteTime = fact.signalAvailableAt === null ? NaN : instant(fact.signalAvailableAt)
      if (![fact.signalClose, fact.openingMark, fact.valuation].every(value => value === null || positive(value))
        || (fact.signalClose !== null && (!Number.isFinite(quoteTime) || quoteTime > cutoff
          || quoteTime < Date.parse(row.signalDate + 'T15:00:00+08:00')))
        || (fact.signalClose === null && fact.signalAvailableAt !== null)
        || !['tradable', 'suspended', 'unknown'].includes(fact.execution?.status)
        || (fact.execution.status === 'tradable' && !positive(fact.execution.price))) {
        throw new Error('ETF_DAILY_HOLDING_EVIDENCE_INVALID')
      }
      holdings.set(fact.symbol, fact)
    }
    const benchmarkClosed = benchmark.length > 0 && benchmark.at(-1)?.date === row.signalDate
      && benchmark.every((bar, i) => i === 0 || sessions.get(bar.date) === sessions.get(benchmark[i - 1].date)! + 1)
    days.set(row.date, { date: row.date, signalDate: row.signalDate, rankTargets, missingRanking,
      rankComplete: row.universeComplete && missingRanking.length === 0 && benchmarkClosed,
      benchmark: benchmarkClosed ? benchmark : [], holdings })
  }
  // Keep registry identities for carried positions independently of today's rank set.
  const prepared = registry.filter(target => used.has(target.symbol)).map(target => ({
    symbol: target.symbol, name: target.name, cluster: target.cluster, bars: [],
    barByDate: new Map(), rrgByDate: new Map(),
  }))
  return { calendar: input.calendar, dates: [...days.keys()], prepared, days }
}
