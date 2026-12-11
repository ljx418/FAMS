/**
 * FSI-5A: the ONE forward-evidence ledger.
 *
 * Readiness and the performance read model both count forward evidence here, so they can
 * never disagree about how many forward sessions exist.
 *
 * Rules this module enforces:
 *
 *   - every count is scoped to userId + accountKey + basketId. A whole-table count is never
 *     used for evidence.
 *   - a SESSION is a distinct trading date. Four portfolios reporting one day are one
 *     session, and several revisions of one day are still one session.
 *   - a NAV session is classified by its EXPLICIT provenance: `forward`,
 *     `historical_bootstrap` or `unknown`. There is no date-based inference: a bootstrap that
 *     lands on a post-freeze date is still a bootstrap, and a session whose provenance cannot
 *     be proven is `unknown`, never forward.
 *   - `unknown` suppresses any performance statement.
 */
import { prisma } from '../../db/prisma.js'
import { loadFrozenCalendar } from './arc1MarketSnapshot.js'
import { decisionCompletedBeforeSessionOpen } from './c4ForwardShadowRunService.js'
import { navProvenanceColumnPresent, readBootstrapSessions, readNavSessions, type NavSessionRow } from './forwardProvenance.js'

export interface ForwardScope {
  userId: string
  accountKey: string
  basketId: string
}

export type SessionClass = 'forward' | 'historical_bootstrap' | 'unknown'

export interface ForwardSessionSummary {
  /** Distinct dates with an explicitly forward NAV session. */
  forwardDates: string[]
  /** Distinct dates with an explicitly historical_bootstrap NAV session. */
  bootstrapDates: string[]
  /** Distinct dates whose provenance could not be proven. */
  unknownDates: string[]
  forwardSessionCount: number
  bootstrapSessionCount: number
  unknownSessionCount: number
  /** Distinct trading dates of completed decisions in scope. */
  decisionDates: string[]
  decisionSessionCount: number
  /** Completed decisions that missed the next confirmed session open. */
  delayedDecisionDates: string[]
  /** Decisions whose next confirmed session is not available yet, so timeliness is unproved. */
  pendingDecisionDates: string[]
  /** Dates with divergent completed revisions; none is counted as forward. */
  ambiguousDecisionDates: string[]
  /** Distinct execution dates in scope. */
  executionDates: string[]
  executionSessionCount: number
  provenanceColumnPresent: boolean
  /** True when a session exists whose provenance cannot be proven. */
  hasUnknownProvenance: boolean
  /** Exact rows used for the aggregate, grouped for performance presentation. */
  portfolioSessions: Array<{
    portfolioId: string
    forwardRows: NavSessionRow[]
    bootstrapRows: NavSessionRow[]
    unknownRows: NavSessionRow[]
  }>
}

export const emptyForwardSessionSummary = (provenanceColumnPresent: boolean): ForwardSessionSummary => ({
  forwardDates: [],
  bootstrapDates: [],
  unknownDates: [],
  forwardSessionCount: 0,
  bootstrapSessionCount: 0,
  unknownSessionCount: 0,
  decisionDates: [],
  decisionSessionCount: 0,
  delayedDecisionDates: [],
  pendingDecisionDates: [],
  ambiguousDecisionDates: [],
  executionDates: [],
  executionSessionCount: 0,
  provenanceColumnPresent,
  hasUnknownProvenance: false,
  portfolioSessions: [],
})

/**
 * Classify a NAV row. The provenance column is authoritative; the recorded execution
 * evidence is the fallback for databases that predate the column. Nothing is inferred from
 * the calendar.
 */
export function classifyNavRow(
  row: NavSessionRow,
  bootstrapKeys: Set<string>,
  portfolioId: string,
): SessionClass {
  if (row.provenance === 'forward') return 'forward'
  if (row.provenance === 'historical_bootstrap') return 'historical_bootstrap'
  if (bootstrapKeys.has(`${portfolioId}|${row.tradingDate}`)) return 'historical_bootstrap'
  return 'unknown'
}

export function classifyDecisionSessions(
  decisions: Array<{ tradingDate: string; completedAt: Date | null; inputHash: string }>,
  confirmedDates: string[],
  freezeDate: string,
) {
  const decisionDates: string[] = []
  const delayedDecisionDates: string[] = []
  const pendingDecisionDates: string[] = []
  const ambiguousDecisionDates: string[] = []
  const decisionsByDate = new Map<string, typeof decisions>()
  for (const row of decisions) {
    if (row.tradingDate <= freezeDate) continue
    decisionsByDate.set(row.tradingDate, [...(decisionsByDate.get(row.tradingDate) || []), row])
  }
  for (const [date, rows] of decisionsByDate) {
    if (new Set(rows.map((row) => row.inputHash)).size !== 1) {
      ambiguousDecisionDates.push(date)
      continue
    }
    const nextSession = confirmedDates.find((session) => session > date)
    if (!nextSession || rows.some((row) => !row.completedAt)) {
      pendingDecisionDates.push(date)
      continue
    }
    if (rows.every((row) => decisionCompletedBeforeSessionOpen(row.completedAt, nextSession))) decisionDates.push(date)
    else delayedDecisionDates.push(date)
  }
  return {
    decisionDates: decisionDates.sort(),
    delayedDecisionDates: delayedDecisionDates.sort(),
    pendingDecisionDates: pendingDecisionDates.sort(),
    ambiguousDecisionDates: ambiguousDecisionDates.sort(),
  }
}

/**
 * Summarise the forward evidence for one scope.
 */
export async function summarizeForwardSessions(scope: ForwardScope): Promise<ForwardSessionSummary> {
  const frozen = await loadFrozenCalendar()
  const freezeDate = frozen.researchFreezeDate
  const bootstrapKeys = await readBootstrapSessions(scope)

  const portfolios = await prisma.forwardShadowPortfolio.findMany({
    where: { userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId },
    select: { id: true },
  })

  const forwardDates = new Set<string>()
  const bootstrapDates = new Set<string>()
  const unknownDates = new Set<string>()
  const provenanceColumnPresent = await navProvenanceColumnPresent()
  const portfolioSessions: ForwardSessionSummary['portfolioSessions'] = []

  for (const portfolio of portfolios) {
    const rows = await readNavSessions(portfolio.id, scope)
    const forwardRows: NavSessionRow[] = []
    const bootstrapRows: NavSessionRow[] = []
    const unknownRows: NavSessionRow[] = []
    for (const row of rows) {
      const sessionClass = classifyNavRow(row, bootstrapKeys, portfolio.id)
      if (sessionClass === 'forward') {
        // A session dated at or before the research freeze cannot be forward evidence, and
        // its provenance was not proven either, so it is UNKNOWN rather than guessed into a
        // bootstrap bucket by comparing dates.
        if (row.tradingDate > freezeDate) {
          forwardDates.add(row.tradingDate)
          forwardRows.push(row)
        } else {
          unknownDates.add(row.tradingDate)
          unknownRows.push(row)
        }
        continue
      }
      if (sessionClass === 'historical_bootstrap') {
        bootstrapDates.add(row.tradingDate)
        bootstrapRows.push(row)
        continue
      }
      unknownDates.add(row.tradingDate)
      unknownRows.push(row)
    }
    portfolioSessions.push({ portfolioId: portfolio.id, forwardRows, bootstrapRows, unknownRows })
  }

  const decisions = await prisma.forwardShadowRun.findMany({
    where: { userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId, status: 'completed' },
    select: { tradingDate: true, completedAt: true, inputHash: true },
  })
  const benchmarkSessions = await prisma.marketBarCanonical.findMany({
    where: { symbol: '000300.SH', market: 'CN', dataVersion: 'benchmark.price_index.v1' },
    select: { tradeDate: true },
    orderBy: { tradeDate: 'asc' },
  })
  const confirmedDates = [...new Set(benchmarkSessions.map((row) => row.tradeDate.toISOString().slice(0, 10)))]
  const { decisionDates, delayedDecisionDates, pendingDecisionDates, ambiguousDecisionDates } = classifyDecisionSessions(decisions, confirmedDates, freezeDate)

  const executions = await prisma.forwardShadowVirtualExecution.findMany({
    where: { userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId },
    select: { executionDate: true, evidenceJson: true },
  })
  // Only explicitly forward executions are forward evidence. Historical bootstrap rows and
  // legacy rows whose provenance cannot be proved must not inflate the operational counter.
  const executionDates = [...new Set(executions.flatMap((row) => {
    try {
      const evidence = JSON.parse(row.evidenceJson || '{}') as { provenance?: string }
      return evidence.provenance === 'forward' ? [row.executionDate] : []
    } catch {
      return []
    }
  }))].sort()

  return {
    forwardDates: [...forwardDates].sort(),
    bootstrapDates: [...bootstrapDates].sort(),
    unknownDates: [...unknownDates].sort(),
    forwardSessionCount: forwardDates.size,
    bootstrapSessionCount: bootstrapDates.size,
    unknownSessionCount: unknownDates.size,
    decisionDates,
    decisionSessionCount: decisionDates.length,
    delayedDecisionDates,
    pendingDecisionDates,
    ambiguousDecisionDates,
    executionDates,
    executionSessionCount: executionDates.length,
    provenanceColumnPresent,
    hasUnknownProvenance: unknownDates.size > 0,
    portfolioSessions,
  }
}
