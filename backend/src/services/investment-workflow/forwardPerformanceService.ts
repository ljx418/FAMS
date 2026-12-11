/**
 * FSI-5A: the forward-performance read model.
 *
 * It is a READ-ONLY aggregation over the four isolated virtual portfolios. Two rules make it
 * honest rather than decorative:
 *
 *   1. `historical_bootstrap` sessions are reported in their own column and never enter a
 *      forward count, return, drawdown or promotion statistic.
 *   2. No annualised figure is emitted until the documented minimum of genuine forward
 *      sessions exists. Below that the response says so instead of extrapolating from one day.
 *
 * The four portfolios (2 candidates x 2 cost scenarios) stay isolated: each is computed from
 * its own NAV series, and no series is summed across portfolios.
 */
import { prisma } from '../../db/prisma.js'
import { loadFrozenCalendar } from './arc1MarketSnapshot.js'
import { FORWARD_EVIDENCE_MINIMUM_SESSIONS } from './operationalReadinessService.js'
import { permissionState } from './c4ForwardShadowRunService.js'
import { type NavSessionRow } from './forwardProvenance.js'
import { summarizeForwardSessions } from './forwardSessionLedger.js'

export interface PortfolioPerformance {
  portfolioId: string
  candidateId: string
  costScenarioBps: number
  stateAsOf: string | null
  sessionCount: number
  firstSession: string | null
  lastSession: string | null
  latestEquity: number | null
  cumulativeReturn: number | null
  maxDrawdown: number | null
  turnover: number | null
  fees: number | null
  initialEquity: number | null
}

export interface ForwardPerformanceReport {
  schemaVersion: 'fams.c4-forward-performance.v1'
  researchFreezeDate: string
  provenanceSplit: {
    forward: { sessionCount: number; firstSession: string | null; lastSession: string | null }
    historicalBootstrap: { sessionCount: number; firstSession: string | null; lastSession: string | null }
    unknown: { sessionCount: number; firstSession: string | null; lastSession: string | null }
    provenanceColumnPresent: boolean
  }
  forward: {
    sessionCount: number
    minimumForStatement: number
    /** Always false below the minimum: one day proves plumbing, not profitability. */
    statementEmitted: boolean
    suppressedReason: string | null
    provenanceColumnPresent: boolean
    unknownSessionCount: number
    portfolios: PortfolioPerformance[]
  }
  historicalBootstrap: { sessionCount: number; excludedFromForward: true; portfolios: PortfolioPerformance[] }
  blockers: Array<{ portfolioId: string; reason: string }>
  permissionState: typeof permissionState
}

export class ForwardPerformanceService {
  async report(input: { userId: string; accountKey: string; basketId?: string }): Promise<ForwardPerformanceReport> {
    const frozen = await loadFrozenCalendar()
    const freezeDate = frozen.researchFreezeDate
    const scope = { userId: input.userId, accountKey: input.accountKey, basketId: input.basketId ?? '' }

    const sessions = await summarizeForwardSessions(scope)
    const portfolioIds = sessions.portfolioSessions.map((entry) => entry.portfolioId)
    const portfolios = await prisma.forwardShadowPortfolio.findMany({
      where: { ...scope, id: { in: portfolioIds } },
      orderBy: [{ candidateId: 'asc' }, { costScenarioBps: 'asc' }],
      select: {
        id: true, candidateId: true, costScenarioBps: true,
        initialEquity: true, stateAsOf: true,
      },
    })
    const blockers: Array<{ portfolioId: string; reason: string }> = []
    const forwardPortfolios: PortfolioPerformance[] = []
    const bootstrapPortfolios: PortfolioPerformance[] = []
    const rowsByPortfolio = new Map(sessions.portfolioSessions.map((entry) => [entry.portfolioId, entry]))

    for (const portfolio of portfolios) {
      const classified = rowsByPortfolio.get(portfolio.id)
      const forwardRows = classified?.forwardRows ?? []
      const bootstrapRows = classified?.bootstrapRows ?? []
      const unknownRows = classified?.unknownRows ?? []
      if (unknownRows.length > 0) {
        // Provenance could not be proved for these sessions, so they are reported and
        // excluded rather than assumed forward.
        blockers.push({ portfolioId: portfolio.id, reason: `provenance_unknown_for_sessions:${unknownRows.length}` })
      }
      forwardPortfolios.push(performanceOf(portfolio.id, portfolio.candidateId, portfolio.costScenarioBps, portfolio.initialEquity, portfolio.stateAsOf, forwardRows))
      bootstrapPortfolios.push(performanceOf(portfolio.id, portfolio.candidateId, portfolio.costScenarioBps, portfolio.initialEquity, portfolio.stateAsOf, bootstrapRows))
      if (forwardRows.length + bootstrapRows.length + unknownRows.length === 0) {
        blockers.push({ portfolioId: portfolio.id, reason: 'portfolio_has_no_nav_sessions' })
      }
    }

    const forwardSessionCount = sessions.forwardSessionCount
    const unknownSessionCount = sessions.unknownSessionCount
    // An unprovable session suppresses the statement: it may be bootstrap, and claiming a
    // performance number on it would be the exact error this stage exists to prevent.
    const statementEmitted = forwardSessionCount >= FORWARD_EVIDENCE_MINIMUM_SESSIONS && unknownSessionCount === 0

    return {
      schemaVersion: 'fams.c4-forward-performance.v1',
      researchFreezeDate: freezeDate,
      provenanceSplit: {
        forward: { sessionCount: forwardSessionCount, firstSession: earliest(sessions.forwardDates), lastSession: latest(sessions.forwardDates) },
        historicalBootstrap: { sessionCount: sessions.bootstrapSessionCount, firstSession: earliest(sessions.bootstrapDates), lastSession: latest(sessions.bootstrapDates) },
        unknown: { sessionCount: unknownSessionCount, firstSession: earliest(sessions.unknownDates), lastSession: latest(sessions.unknownDates) },
        provenanceColumnPresent: sessions.provenanceColumnPresent,
      },
      forward: {
        sessionCount: forwardSessionCount,
        minimumForStatement: FORWARD_EVIDENCE_MINIMUM_SESSIONS,
        statementEmitted,
        suppressedReason: statementEmitted
          ? null
          : unknownSessionCount > 0
            ? `provenance_unknown_sessions:${unknownSessionCount}`
            : `insufficient_forward_sessions:${forwardSessionCount}_of_${FORWARD_EVIDENCE_MINIMUM_SESSIONS}`,
        provenanceColumnPresent: sessions.provenanceColumnPresent,
        unknownSessionCount,
        portfolios: forwardPortfolios,
      },
      historicalBootstrap: { sessionCount: sessions.bootstrapSessionCount, excludedFromForward: true, portfolios: bootstrapPortfolios },
      blockers,
      permissionState,
    }
  }
}

function performanceOf(
  portfolioId: string,
  candidateId: string,
  costScenarioBps: number,
  initialEquity: number | null,
  stateAsOf: string | null,
  rows: NavSessionRow[],
): PortfolioPerformance {
  const last = rows.at(-1)
  return {
    portfolioId,
    candidateId,
    costScenarioBps,
    stateAsOf,
    sessionCount: rows.length,
    firstSession: rows[0]?.tradingDate ?? null,
    lastSession: last?.tradingDate ?? null,
    latestEquity: last?.equity ?? null,
    cumulativeReturn: last?.cumulativeReturn ?? null,
    maxDrawdown: rows.length > 0 ? Math.max(...rows.map((row) => row.drawdown ?? 0)) : null,
    turnover: rows.length > 0 ? rows.reduce((total, row) => total + (row.turnover ?? 0), 0) : null,
    fees: rows.length > 0 ? rows.reduce((total, row) => total + (row.feeAmount ?? 0), 0) : null,
    initialEquity,
  }
}

const earliest = (dates: string[]) => (dates.length > 0 ? [...dates].sort()[0]! : null)
const latest = (dates: string[]) => (dates.length > 0 ? [...dates].sort().at(-1)! : null)

export const forwardPerformanceService = new ForwardPerformanceService()
