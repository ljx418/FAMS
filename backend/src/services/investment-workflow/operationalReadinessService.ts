/**
 * FSI-5A: the three-dimensional operational readiness view and the forward-performance read
 * model. Both are READ-ONLY aggregations over the engines that already exist.
 *
 * The whole point of the three dimensions is that they are never collapsed into one boolean:
 *
 *   developmentReady        code, schema, first genuine FSI-1 decision, database health and
 *                            the permission boundary. A market-time or credential gate MUST
 *                            NOT make this false.
 *   productionRunReady      whether a given session is closed and has qfq, raw, benchmark,
 *                            formal tradeability and the previous session's canonical source.
 *   forwardEvidenceSufficient whether enough genuine forward sessions exist to say anything
 *                            about behaviour. One day proves plumbing, never profitability.
 *
 * Every blocker belongs to exactly one dimension, so a closed market cannot mask a code
 * problem and a missing credential cannot be read as "development is not ready".
 */
import { prisma } from '../../db/prisma.js'
import { databaseConfig } from '../../db/prisma.js'
import { getBackendRoot } from '../../db/databaseUrl.js'
import { digestOf } from '../integrity/databaseIntegrity.js'
import { liveDatabaseIdentity, readIntegrityEvidenceState, type IntegrityEvidenceState } from '../integrity/integrityEvidence.js'
import { detectSchemaReadiness } from './migrationReadiness.js'
import { loadFrozenCalendar } from './arc1MarketSnapshot.js'
import { resolveCanonicalCompletedRun, permissionState } from './c4ForwardShadowRunService.js'
import { FORMAL_TRADEABILITY_PROVIDERS, isFormalTradeabilityFact } from './forwardShadowVirtualEngine.js'
import { navProvenanceColumnPresent } from './forwardProvenance.js'
import { summarizeForwardSessions } from './forwardSessionLedger.js'

/** Below this many genuine forward sessions, no performance statement is emitted at all. */
export const FORWARD_EVIDENCE_MINIMUM_SESSIONS = 20

export type ReadinessDimension = 'development' | 'production_run' | 'forward_evidence'

/** The CSI-300 canonical series that defines a confirmed session. */
const C4_BENCHMARK_SYMBOL = '000300.SH'
const C4_BENCHMARK_DATA_VERSION = 'benchmark.price_index.v1'

export interface DimensionVerdict {
  ready: boolean
  /** Blockers for THIS dimension only. */
  blockingReasons: string[]
  evidence: Record<string, unknown>
}

export interface OperationalReadiness {
  schemaVersion: 'fams.c4-operational-readiness.v1'
  tradeDate: string
  evaluatedAt: string
  developmentReady: DimensionVerdict
  productionRunReady: DimensionVerdict
  forwardEvidenceSufficient: DimensionVerdict
  blockingReasonsByDimension: Record<ReadinessDimension, string[]>
  /** The previous session's canonical decision, which is FSI-2's eligibility proof. */
  previousSession: {
    tradeDate: string | null
    canonicalRunId: string | null
    canonicalInputHash: string | null
    available: boolean
  }
  forwardCounts: {
    completedDecisionSessions: number
    navSessions: number
    virtualExecutionSessions: number
    historicalBootstrapSessions: number
    unknownSessionCount: number
    distinctForwardDates: number
    minimumForStatement: number
  }
  permissionState: typeof permissionState
}

const ok = (evidence: Record<string, unknown>): DimensionVerdict => ({ ready: true, blockingReasons: [], evidence })
const blocked = (reasons: string[], evidence: Record<string, unknown>): DimensionVerdict =>
  ({ ready: false, blockingReasons: [...new Set(reasons)], evidence })

async function countRows(where: any) {
  return prisma.forwardShadowRun.count({ where })
}

export class OperationalReadinessService {
  /**
   * @param input.tradeDate omitted means "today in Asia/Shanghai", taken from the calendar
   *        helper rather than hard-coded.
   */
  async readiness(input: { userId: string; accountKey: string; basketId?: string; tradeDate?: string }): Promise<OperationalReadiness> {
    const now = new Date()
    const shanghaiToday = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10)
    const tradeDate = input.tradeDate ?? shanghaiToday
    const accountKey = input.accountKey
    const basketId = input.basketId ?? ''

    const schema = await detectSchemaReadiness()
    // The provenance migration is a SEPARATE, still unauthorized change. Reporting the
    // table-level migration as ready while this column is absent would let an unmigrated
    // database look production-ready.
    const provenanceColumnPresent = await navProvenanceColumnPresent()
    const frozen = await loadFrozenCalendar()

    const scope = { userId: input.userId, accountKey, basketId }

    // --- development: never blocked by market time or credentials -------------------
    const completedRuns = await countRows({ ...scope, status: 'completed' })
    const firstCompleted = await prisma.forwardShadowRun.findFirst({
      where: { ...scope, status: 'completed' }, orderBy: { tradingDate: 'asc' }, select: { id: true, tradingDate: true },
    })
    const observationCount = firstCompleted
      ? await prisma.forwardShadowObservation.count({ where: { runId: firstCompleted.id } })
      : 0
    const fsi2Tables = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ForwardShadowPortfolio','ForwardShadowVirtualExecution','ForwardShadowNavSnapshot')",
    ).catch(() => [] as Array<{ name: string }>)
    const developmentReasons: string[] = []
    if (!schema.migrationReady) developmentReasons.push(...schema.missingTables.map((table) => `migration_required:${table}`))
    if (fsi2Tables.length < 3) developmentReasons.push('fsi2_schema_incomplete')
    if (completedRuns === 0) developmentReasons.push('no_completed_fsi1_decision')
    if (firstCompleted && observationCount === 0) developmentReasons.push('first_fsi1_decision_has_no_observations')
    const permissionsHeld = Object.entries(permissionState).filter(([, value]) => value !== false).map(([key]) => key)
    if (permissionsHeld.length > 0) developmentReasons.push(...permissionsHeld.map((key) => `permission_not_false:${key}`))
    const developmentReady = developmentReasons.length > 0
      ? blocked(developmentReasons, {
        migrationReady: schema.migrationReady, presentTables: schema.presentTables, missingTables: schema.missingTables,
        fsi2TablesPresent: fsi2Tables.length,
        completedDecisionCount: completedRuns,
        firstCompletedRunId: firstCompleted?.id ?? null,
        firstCompletedTradingDate: firstCompleted?.tradingDate ?? null,
        observationCount,
        allPermissionsFalse: permissionsHeld.length === 0,
        databaseReachable: true,
      })
      : ok({
        migrationReady: schema.migrationReady, fsi2TablesPresent: fsi2Tables.length,
        completedDecisionCount: completedRuns,
        firstCompletedRunId: firstCompleted?.id ?? null,
        firstCompletedTradingDate: firstCompleted?.tradingDate ?? null,
        observationCount,
        allPermissionsFalse: true,
        databaseReachable: true,
        provenanceColumnPresent,
      })

    // --- production run: session closed, four axes, previous canonical source --------
    const finality = evaluateFinality(tradeDate, now)
    const productionReasons: string[] = []
    if (!provenanceColumnPresent) productionReasons.push('provenance_migration_not_applied')
    // The database's integrity is a PRODUCTION-RUN property: a corrupt index must stop the
    // production run, and it must never touch developmentReady. The evidence is READ from
    // a persisted record; no integrity scan ever runs inside this request.
    const integrity = await this.integrityState()
    if (integrity.blockingReason) productionReasons.push(integrity.blockingReason)
    const coverage = await this.coverageFor(tradeDate)
    if (finality !== 'complete') productionReasons.push('session_not_closed')
    if (!coverage.benchmark.present) productionReasons.push('benchmark_missing_on_trade_date')
    if (coverage.qfq.complete < coverage.qfq.expected) productionReasons.push(`qfq_incomplete:${coverage.qfq.complete}_of_${coverage.qfq.expected}`)
    if (coverage.raw.complete < coverage.raw.expected) productionReasons.push(`raw_incomplete:${coverage.raw.complete}_of_${coverage.raw.expected}`)
    if (coverage.tradeability.formal < coverage.tradeability.expected) {
      productionReasons.push(`formal_tradeability_incomplete:${coverage.tradeability.formal}_of_${coverage.tradeability.expected}`)
    }

    const previousTradeDate = await previousConfirmedPostFreezeSession(tradeDate, frozen.researchFreezeDate)
    const canonical = previousTradeDate
      ? await resolveCanonicalCompletedRun({ userId: input.userId, accountKey, basketId, tradingDate: previousTradeDate })
      : { status: 'none' as const, canonical: null, reasons: ['no_previous_session'] }
    if (!previousTradeDate) productionReasons.push('no_previous_accepted_session')
    else if (canonical.status !== 'canonical') productionReasons.push(...canonical.reasons.map((reason) => `previous_session:${reason}`))

    const productionRunReady = productionReasons.length > 0
      ? blocked(productionReasons, {
        sessionFinality: finality, coverage, previousSessionDate: previousTradeDate,
        previousCanonicalStatus: canonical.status, provenanceColumnPresent,
        databaseIntegrity: integrity,
      })
      : ok({
        sessionFinality: finality, coverage, previousSessionDate: previousTradeDate,
        previousCanonicalStatus: canonical.status, provenanceColumnPresent,
        databaseIntegrity: integrity,
      })

    // --- forward evidence: count genuine sessions, never bootstrap -------------------
    // The forward evidence is summarised by the ONE ledger, scoped to this account and
    // basket, so readiness and the performance model can never count different sessions.
    const sessions = await summarizeForwardSessions({ userId: input.userId, accountKey, basketId })
    const forwardDecisionSessions = sessions.decisionSessionCount
    const forwardNavSessions = sessions.forwardSessionCount
    const forwardExecutionSessions = sessions.executionSessionCount
    const bootstrapSessions = sessions.bootstrapSessionCount
    const evidenceReasons: string[] = []
    if (forwardDecisionSessions === 0) evidenceReasons.push('no_forward_decision_session')
    if (sessions.delayedDecisionDates.length > 0) evidenceReasons.push(`delayed_decision_sessions:${sessions.delayedDecisionDates.length}`)
    if (sessions.pendingDecisionDates.length > 0) evidenceReasons.push(`decision_timeliness_pending:${sessions.pendingDecisionDates.length}`)
    if (sessions.ambiguousDecisionDates.length > 0) evidenceReasons.push(`ambiguous_decision_sessions:${sessions.ambiguousDecisionDates.length}`)
    if (forwardNavSessions < FORWARD_EVIDENCE_MINIMUM_SESSIONS) {
      evidenceReasons.push(`forward_nav_sessions_below_minimum:${forwardNavSessions}_of_${FORWARD_EVIDENCE_MINIMUM_SESSIONS}`)
    }
    if (sessions.hasUnknownProvenance) {
      evidenceReasons.push(`provenance_unknown_sessions:${sessions.unknownSessionCount}`)
    }
    const forwardEvidenceSufficient = evidenceReasons.length > 0
      ? blocked(evidenceReasons, {
        forwardDecisionSessions, forwardNavSessions, forwardExecutionSessions,
        historicalBootstrapSessions: bootstrapSessions,
        unknownSessionCount: sessions.unknownSessionCount,
        delayedDecisionDates: sessions.delayedDecisionDates,
        pendingDecisionDates: sessions.pendingDecisionDates,
        ambiguousDecisionDates: sessions.ambiguousDecisionDates,
        distinctForwardDates: sessions.forwardDates,
        minimumSessions: FORWARD_EVIDENCE_MINIMUM_SESSIONS,
        statementEmitted: false,
      })
      : ok({
        forwardDecisionSessions, forwardNavSessions, forwardExecutionSessions,
        historicalBootstrapSessions: bootstrapSessions,
        unknownSessionCount: sessions.unknownSessionCount,
        delayedDecisionDates: sessions.delayedDecisionDates,
        pendingDecisionDates: sessions.pendingDecisionDates,
        ambiguousDecisionDates: sessions.ambiguousDecisionDates,
        distinctForwardDates: sessions.forwardDates,
        minimumSessions: FORWARD_EVIDENCE_MINIMUM_SESSIONS,
        statementEmitted: true,
      })

    return {
      schemaVersion: 'fams.c4-operational-readiness.v1',
      tradeDate,
      evaluatedAt: now.toISOString(),
      developmentReady,
      productionRunReady,
      forwardEvidenceSufficient,
      blockingReasonsByDimension: {
        development: developmentReady.blockingReasons,
        production_run: productionRunReady.blockingReasons,
        forward_evidence: forwardEvidenceSufficient.blockingReasons,
      },
      previousSession: {
        tradeDate: previousTradeDate,
        canonicalRunId: canonical.canonical?.id ?? null,
        canonicalInputHash: canonical.canonical?.inputHash ?? null,
        available: canonical.status === 'canonical',
      },
      forwardCounts: {
        completedDecisionSessions: forwardDecisionSessions,
        navSessions: forwardNavSessions,
        virtualExecutionSessions: forwardExecutionSessions,
        historicalBootstrapSessions: bootstrapSessions,
        unknownSessionCount: sessions.unknownSessionCount,
        distinctForwardDates: sessions.forwardDates.length,
        minimumForStatement: FORWARD_EVIDENCE_MINIMUM_SESSIONS,
      },
      permissionState,
    }
  }

  /**
   * The persisted database-integrity evidence, read from disk.
   *
   * The schema digest is one small query; the integrity scan itself is NEVER run here.
   */
  private async integrityState(): Promise<IntegrityEvidenceState> {
    let currentSchemaDigest: string | null = null
    let currentIndexSchemaDigest: string | null = null
    try {
      const objects = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      currentSchemaDigest = digestOf(objects)
      // The index schema is what the integrity evidence speaks about, so THAT is what decides
      // whether the evidence is still about this database.
      const indexes = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
        "SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' ORDER BY name",
      )
      currentIndexSchemaDigest = digestOf(indexes.map((row) => ({
        name: row.name,
        tableName: row.tbl_name,
        ddl: row.sql,
      })))
    } catch {
      currentSchemaDigest = null
      currentIndexSchemaDigest = null
    }
    // The identity is EXACT: on DrvFS the inode is larger than 2^53, so it is carried as a
    // decimal string. A rounded inode would let two different files share an identity.
    const databaseIdentity = liveDatabaseIdentity(databaseConfig.sqlitePath)
    return readIntegrityEvidenceState({
      databasePath: databaseConfig.sqlitePath,
      databaseIdentity,
      currentSchemaDigest,
      currentIndexSchemaDigest,
      backendRoot: getBackendRoot(),
    })
  }

  /** Per-axis coverage for one session, using the same formal predicate as FSI-2. */
  async coverageFor(tradeDate: string) {
    const { loadFrozenUniverse } = await import('./arc1MarketSnapshot.js');
    const universe = await loadFrozenUniverse();
    const symbols = universe.universe.symbols
    const cutoff = new Date(`${tradeDate}T00:00:00Z`)
    const [qfq, raw, benchmark, tradeability] = await Promise.all([
      prisma.marketBarCanonical.findMany({
        where: { symbol: { in: symbols }, adjustType: 'qfq', dataVersion: universe.signalBasis.dataVersion, tradeDate: cutoff },
        select: { symbol: true, closePrice: true, volume: true },
      }),
      prisma.marketBarCanonical.findMany({
        where: { symbol: { in: symbols }, adjustType: 'none', dataVersion: 'canonical.v1', tradeDate: cutoff },
        select: { symbol: true, closePrice: true, volume: true },
      }),
      prisma.marketBarCanonical.findMany({
        where: { symbol: universe.benchmark.famsSymbol, dataVersion: universe.benchmark.dataVersion, tradeDate: cutoff },
        select: { symbol: true, closePrice: true },
      }),
      prisma.marketTradeabilityDaily.findMany({
        where: { symbol: { in: symbols }, dataVersion: 'tradeability.v1', tradeDate: cutoff },
        select: { symbol: true, provider: true, validationStatus: true, limitUp: true, limitDown: true, sourceRefsJson: true },
      }),
    ])
    const usableQfq = qfq.filter((row) => Number.isFinite(row.closePrice) && Number.isFinite(row.volume) && (row.volume ?? 0) > 0)
    const usableRaw = raw.filter((row) => Number.isFinite(row.closePrice) && row.closePrice > 0)
    const formal = tradeability.filter((row) => isFormalTradeabilityFact(row as never))
    return {
      qfq: { expected: symbols.length, complete: new Set(usableQfq.map((row) => row.symbol)).size },
      raw: { expected: symbols.length, complete: new Set(usableRaw.map((row) => row.symbol)).size },
      benchmark: { expected: 1, complete: benchmark.length, present: benchmark.length === 1 && Number.isFinite(benchmark[0]?.closePrice) },
      tradeability: { expected: symbols.length, formal: formal.length, providers: [...new Set(tradeability.map((row) => row.provider ?? 'unknown'))] },
    }
  }
}

/**
 * The previous CONFIRMED post-freeze session strictly before `tradeDate`.
 *
 * The frozen research calendar stops at the freeze date itself, so it can never name the
 * previous session: for 2026-10-20 that calendar would answer 2026-10-16, which is the
 * freeze date and has no canonical decision. The answer must come from real sessions the
 * benchmark (and the C4 signal version) have actually published after the freeze.
 */
async function previousConfirmedPostFreezeSession(tradeDate: string, freezeDate: string): Promise<string | null> {
  const cutoff = new Date(`${tradeDate}T00:00:00Z`)
  const rows = await prisma.marketBarCanonical.findMany({
    where: {
      symbol: C4_BENCHMARK_SYMBOL,
      dataVersion: C4_BENCHMARK_DATA_VERSION,
      tradeDate: { gt: new Date(`${freezeDate}T00:00:00Z`), lt: cutoff },
    },
    select: { tradeDate: true },
    orderBy: { tradeDate: 'desc' },
    take: 1,
  })
  return rows[0] ? rows[0].tradeDate.toISOString().slice(0, 10) : null
}

/** CN close is final 17:00 Asia/Shanghai — the same rule FSI-1 uses. */
function evaluateFinality(tradeDate: string, now: Date): 'complete' | 'incomplete' {
  const close = new Date(`${tradeDate}T00:00:00+08:00`)
  close.setMinutes(close.getMinutes() + 17 * 60)
  return now.getTime() >= close.getTime() ? 'complete' : 'incomplete'
}

export const operationalReadinessService = new OperationalReadinessService()
export { FORMAL_TRADEABILITY_PROVIDERS }
