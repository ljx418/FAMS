/**
 * FSI-5A: the provenance classification shared by readiness and performance.
 *
 * A NAV session counts as FORWARD evidence only when its provenance can be PROVEN. When the
 * database predates the provenance column and no recorded execution evidence exists for that
 * session, the classification is UNKNOWN and performance conclusions are suppressed: silence
 * is not forward evidence.
 *
 * Sessions are counted by DISTINCT trading date. Four portfolios sharing one session are one
 * session, not four.
 */
import { prisma } from '../../db/prisma.js'

export type SessionProvenance = 'forward' | 'historical_bootstrap' | 'unknown'

let columnCache: boolean | null = null

/** Whether the NAV snapshot table carries the provenance column. Cached per process. */
export async function navProvenanceColumnPresent(): Promise<boolean> {
  if (columnCache !== null) return columnCache
  const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM pragma_table_info('ForwardShadowNavSnapshot')",
  ).catch(() => [] as Array<{ name: string }>)
  columnCache = rows.some((row) => row.name === 'provenance')
  return columnCache
}

/** Reset the capability cache when a test points at a different database. */
export function resetProvenanceCapabilityCache(): void {
  columnCache = null
}

export interface NavSessionRow {
  tradingDate: string
  equity: number
  cumulativeReturn: number | null
  drawdown: number | null
  turnover: number | null
  feeAmount: number | null
  provenance?: string | null
}

/**
 * Read NAV sessions with a projection the database can actually serve. A database without
 * the provenance column is read through an EXPLICIT column list on a raw query, so the same
 * unsatisfiable Prisma call is never retried.
 *
 * The scope is applied to the ROW as well as to the portfolio: a NAV row that carries a
 * different user, account or basket is another account's evidence, even when it is attached
 * to one of this scope's portfolios.
 */
export async function readNavSessions(
  portfolioId: string,
  scope?: { userId: string; accountKey: string; basketId: string },
): Promise<NavSessionRow[]> {
  if (await navProvenanceColumnPresent()) {
    const rows = await prisma.forwardShadowNavSnapshot.findMany({
      where: {
        portfolioId,
        ...(scope ? { userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId } : {}),
      },
      orderBy: { tradingDate: 'asc' },
      select: {
        tradingDate: true, equity: true, cumulativeReturn: true,
        drawdown: true, turnover: true, feeAmount: true, provenance: true,
      },
    })
    return rows
  }
  const rows = scope
    ? await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT tradingDate, equity, cumulativeReturn, drawdown, turnover, feeAmount
         FROM "ForwardShadowNavSnapshot"
        WHERE portfolioId = ? AND userId = ? AND accountKey = ? AND basketId = ?
        ORDER BY tradingDate ASC`,
      portfolioId, scope.userId, scope.accountKey, scope.basketId,
    )
    : await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT tradingDate, equity, cumulativeReturn, drawdown, turnover, feeAmount
         FROM "ForwardShadowNavSnapshot" WHERE portfolioId = ? ORDER BY tradingDate ASC`,
      portfolioId,
    )
  return rows.map((row) => ({
    tradingDate: String(row.tradingDate),
    equity: Number(row.equity),
    cumulativeReturn: row.cumulativeReturn === null ? null : Number(row.cumulativeReturn),
    drawdown: row.drawdown === null ? null : Number(row.drawdown),
    turnover: row.turnover === null ? null : Number(row.turnover),
    feeAmount: row.feeAmount === null ? null : Number(row.feeAmount),
    provenance: null,
  }))
}

/** Executions carry provenance in their evidence blob on every schema. */
export async function readBootstrapSessions(scope: { userId: string; accountKey: string; basketId: string }): Promise<Set<string>> {
  const executions = await prisma.forwardShadowVirtualExecution.findMany({
    where: { userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId },
    select: { portfolioId: true, executionDate: true, evidenceJson: true },
  })
  const marked = new Set<string>()
  for (const row of executions) {
    try {
      const evidence = JSON.parse(row.evidenceJson || '{}') as { provenance?: string }
      if (evidence.provenance === 'historical_bootstrap') marked.add(`${row.portfolioId}|${row.executionDate}`)
    } catch {
      // Unparsable evidence stays UNKNOWN, never forward.
    }
  }
  return marked
}

/**
 * explicit `historical_bootstrap` -> bootstrap
 * explicit `forward`              -> forward
 * recorded bootstrap execution    -> bootstrap
 * otherwise (no provenance)       -> unknown
 */
export function classifySession(
  row: { tradingDate: string; provenance?: string | null },
  key: string,
  bootstrapKeys: Set<string>,
): SessionProvenance {
  if (row.provenance === 'historical_bootstrap') return 'historical_bootstrap'
  if (row.provenance === 'forward') return 'forward'
  if (bootstrapKeys.has(key)) return 'historical_bootstrap'
  return 'unknown'
}
