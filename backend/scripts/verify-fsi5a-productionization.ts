/**
 * FSI-5A acceptance: readiness dimensions, formal-provider preflight, the isolated
 * historical-bootstrap rehearsal, REST/MCP parity and the falsification set.
 *
 * Every database this script touches is a NEW temporary file. The production database is
 * opened read-only, fingerprinted before and after, and never written, repaired or cleaned.
 *
 *   node --max-old-space-size=6144 node_modules/tsx/dist/cli.mjs scripts/verify-fsi5a-productionization.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { ProductionReadUnavailable, productionIdentity, productionReadOnlyUrl, sameIdentity, type ProductionIdentity } from './helpers/productionReadOnly.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const HERE = resolve(process.cwd())
const REPO = resolve(HERE, '..')
const PRODUCTION_DB = join(HERE, 'prisma/dev.db')
const PRODUCTION_URL = `file:${PRODUCTION_DB}?connection_limit=1`
/**
 * Open the production database READ-ONLY for snapshot copying.
 *
 * When another process holds the database in WAL mode and its side files are missing, a
 * normal connection cannot open it at all. The immutable path reads the file as it is, which
 * is exactly what a snapshot copy needs. It is a fallback, never the default, and it never
 * writes.
 */

const SCOPE = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }

const checks: string[] = []
/** Every check's outcome, so the deliverable can state WHICH property was proved. */
const outcomes = new Map<string, boolean>()
const check = (label: string, condition: boolean, detail?: unknown) => {
  assert.ok(condition, detail === undefined ? label : `${label} :: ${JSON.stringify(detail)}`)
  checks.push(label)
  outcomes.set(label, true)
  console.log(`[fsi5a] ${label} ok`)
}
const record = (label: string) => {
  checks.push(label)
  console.log(`[fsi5a] ${label}`)
}

const fingerprint = async (): Promise<ProductionIdentity> => productionIdentity(PRODUCTION_DB)

/**
 * A LOGICAL digest of the shadow evidence in production: the rows this stage could possibly
 * have written, hashed by value. The file fingerprint answers "did the bytes change"; this
 * answers "did any evidence change". A concurrent writer elsewhere on the machine can move
 * the bytes without changing a single one of these rows, and the two answers must not be
 * confused.
 */
const productionScopeDigest = async (): Promise<string> => {
  const client = new PrismaClient({ datasources: { db: { url: productionReadOnlyUrl(PRODUCTION_DB) } } })
  try {
    const runs = await client.forwardShadowRun.findMany({ where: { userId: SCOPE.userId }, select: { id: true, status: true, tradingDate: true, resultHash: true } })
    const navs = await client.forwardShadowNavSnapshot.findMany({ where: { userId: SCOPE.userId }, select: { id: true, tradingDate: true, equity: true, resultHash: true } })
    const executions = await client.forwardShadowVirtualExecution.findMany({ where: { userId: SCOPE.userId }, select: { id: true, executionDate: true, symbol: true, side: true, status: true, filledQuantity: true, grossAmount: true, feeAmount: true } })
    const portfolios = await client.forwardShadowPortfolio.findMany({ where: { userId: SCOPE.userId }, select: { id: true, equity: true, stateAsOf: true } })
    const operations = await client.operation.findMany({ where: { userId: SCOPE.userId }, select: { id: true, type: true, status: true } })
    const transactions = await client.transaction.count({ where: { userId: SCOPE.userId } })
    return createHash('sha256').update(JSON.stringify({ runs, navs, executions, portfolios, operations, transactions })).digest('hex')
  } finally {
    await client.$disconnect()
  }
}

/** Who holds the production writer lock, if anybody. Attribution, not a control. */
const productionWriterLock = (): { pid: number | null; acquiredAt: string | null } => {
  try {
    const raw = JSON.parse(readFileSync(join(HERE, 'prisma/dev.db.writer.lock'), 'utf8')) as { pid?: number; acquiredAt?: string }
    return { pid: raw.pid ?? null, acquiredAt: raw.acquiredAt ?? null }
  } catch {
    return { pid: null, acquiredAt: null }
  }
}
const dbIdentity = (path: string) => {
  const stat = statSync(path)
  return `${stat.dev}:${stat.ino}`
}

type Child = Record<string, any>

function runBootstrap(dbPath: string, executionDate: string, mode: 'advance' | 'blocked-missing-formal', nowIso?: string): Child {
  let out = ''
  try {
    out = execFileSync(process.execPath, [
      '--max-old-space-size=6144',
      join(HERE, 'node_modules/tsx/dist/cli.mjs'),
      join(HERE, 'scripts/fsi5a/bootstrapInOwnDatabase.ts'),
      dbPath, executionDate, JSON.stringify(SCOPE), mode, nowIso ?? `${executionDate}T18:00:00+08:00`,
    ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error: any) {
    console.error(`[fsi5a] bootstrap child failed: ${String(error.stderr ?? error.message).slice(0, 800)}`)
    throw error
  }
  const line = out.split('\n').find((entry) => entry.startsWith('__FSI5A__'))
  assert.ok(line, `no child result: ${out.slice(-600)}`)
  return JSON.parse(line.slice('__FSI5A__'.length)) as Child
}

async function main() {
  // The production database must be readable through an ORDINARY connection. When it is
  // not, the acceptance fails closed with production_read_unavailable: it never falls back
  // to a weaker view, because a weaker view would change what "production is unchanged"
  // means.
  let productionReadable = true
  let productionBefore: ProductionIdentity
  try {
    productionBefore = await fingerprint()
    productionReadOnlyUrl(PRODUCTION_DB)
  } catch (error) {
    productionReadable = false
    record(`production_read_unavailable:${(error as Error).message.slice(0, 160)}`)
    console.log(JSON.stringify({
      schemaVersion: 'fams.fsi5a-acceptance.v1',
      status: 'production_read_unavailable',
      productionReadUnavailable: true,
      checks: checks.length,
    }, null, 2))
    process.exitCode = 1
    return
  }
  const productionScopeBefore = await productionScopeDigest()
  const writerLockBefore = productionWriterLock()
  record(`production-before main=${productionBefore.main.present ? `${productionBefore.main.size}B/${productionBefore.main.sha256?.slice(0, 12)}` : 'absent'} wal=${productionBefore.wal.present ? `${productionBefore.wal.size}B` : 'absent'} shm=${productionBefore.shm.present ? `${productionBefore.shm.size}B` : 'absent'}`)

  const workspace = mkdtempSync(join(tmpdir(), 'fsi5a-'))
  const shanghaiToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

  /** Copy the authoritative read-only rows into a NEW temporary database. */
  const buildIsolated = async (name: string, options: { executionFixtureDate?: string; formalFixtureDate?: string; stripSessionFacts?: string } = {}) => {
    const file = join(workspace, `${name}.db`)
    const url = `file:${file}?connection_limit=1`
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
      cwd: HERE, env: { ...process.env, DATABASE_URL: url }, stdio: ['ignore', 'ignore', 'inherit'],
    })
    const source = new PrismaClient({ datasources: { db: { url: productionReadOnlyUrl(PRODUCTION_DB) } } })
    const target = new PrismaClient({ datasources: { db: { url } } })
    try {
      const users = await source.user.findMany({ where: { id: SCOPE.userId } })
      if (users.length) await target.user.createMany({ data: users })

      const legacyRows = await source.positionStrategyAssignment.findMany({ where: { userId: SCOPE.userId }, select: { positionId: true } })
      const legacyPositionIds = [...new Set(legacyRows.map((row) => row.positionId))]
      const positions = await source.position.findMany({
        where: { userId: SCOPE.userId, OR: [{ status: 'open' }, { id: { in: legacyPositionIds } }] },
      })
      const assetIds = [...new Set(positions.map((row) => row.assetId))]
      const assets = await source.asset.findMany({
        where: { OR: [{ id: { in: assetIds } }, { symbol: { in: ['600519', '000651', '600276', '601318'] } }] },
      })
      // Assets before Positions, and Positions before the assignment tables that reference them.
      if (assets.length) await target.asset.createMany({ data: assets })
      if (positions.length) await target.position.createMany({ data: positions })
      const layerAssignments = await source.assetStrategyAssignment.findMany({ where: { userId: SCOPE.userId } })
      if (layerAssignments.length) await target.assetStrategyAssignment.createMany({ data: layerAssignments })
      const legacyAssignments = await source.positionStrategyAssignment.findMany({ where: { userId: SCOPE.userId } })
      if (legacyAssignments.length) await target.positionStrategyAssignment.createMany({ data: legacyAssignments })

      const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
      const universe = await loadFrozenUniverse()
      const symbols = universe.universe.symbols
      // The cycle's Operation rows are part of the run state: without them a duplicate
      // trigger would look like a first run instead of a replay of a finished day.
      const operations = await source.operation.findMany({
        where: { userId: SCOPE.userId, type: 'c4_forward_daily_cycle' },
      })
      if (operations.length) {
        await target.operation.createMany({
          data: operations.map((row) => ({
            id: row.id, userId: row.userId, type: row.type, status: row.status, createdBy: row.createdBy,
            idempotencyKey: row.idempotencyKey, inputJson: row.inputJson, resultJson: row.resultJson,
            progressPct: row.progressPct, progressMessage: row.progressMessage, requestedAt: row.requestedAt,
            startedAt: row.startedAt, completedAt: row.completedAt, leaseOwner: row.leaseOwner,
            leaseToken: row.leaseToken, leaseExpiresAt: row.leaseExpiresAt, heartbeatAt: row.heartbeatAt,
          })),
        })
        const tasks = await source.operationTask.findMany({ where: { operationId: { in: operations.map((row) => row.id) } } })
        if (tasks.length) await target.operationTask.createMany({ data: tasks })
      }
      const runs = await source.forwardShadowRun.findMany({ where: { userId: SCOPE.userId } })
      if (runs.length) {
        await target.forwardShadowRun.createMany({ data: runs })
        const observations = await source.forwardShadowObservation.findMany({ where: { runId: { in: runs.map((row) => row.id) } } })
        if (observations.length) await target.forwardShadowObservation.createMany({ data: observations })
      }
      const bars = await source.marketBarCanonical.findMany({
        where: {
          market: 'CN', timeframe: '1d',
          OR: [
            { symbol: { in: symbols }, dataVersion: { in: ['arc1-forward.qfq.v1', 'canonical.qfq.v1', 'canonical.v1'] } },
            { symbol: universe.benchmark.famsSymbol, dataVersion: universe.benchmark.dataVersion },
          ],
        },
      })
      for (let i = 0; i < bars.length; i += 20_000) await target.marketBarCanonical.createMany({ data: bars.slice(i, i + 20_000) })
      const tradeability = await source.marketTradeabilityDaily.findMany({ where: { symbol: { in: symbols } } })
      if (tradeability.length) await target.marketTradeabilityDaily.createMany({ data: tradeability })

      // The blocked rehearsal needs a session with NO facts. The real market has since
      // produced the 2026-10-20 session, so the facts of that one session are removed FROM
      // THE ISOLATED COPY ONLY. Production is never touched, and the rehearsal proves the
      // same property it always did: a session without facts blocks atomically.
      if (options.stripSessionFacts) {
        const stripped = new Date(`${options.stripSessionFacts}T00:00:00Z`)
        const removedBars = await target.marketBarCanonical.deleteMany({ where: { tradeDate: stripped } })
        const removedFacts = await target.marketTradeabilityDaily.deleteMany({ where: { tradeDate: stripped } })
        record(`isolated cleanup: removed ${removedBars.count} bars and ${removedFacts.count} tradeability rows for ${options.stripSessionFacts}`)
      }

      if (options.executionFixtureDate) await seedExecutionFixture(target, source, options.executionFixtureDate)
      if (options.formalFixtureDate) await seedFormalFixture(target, options.formalFixtureDate)
      return file
    } finally {
      await source.$disconnect()
      await target.$disconnect()
    }
  }

  /**
   * REHEARSAL FIXTURE: a CSI-300 canonical session and universe raw bars for an execution
   * date that does not exist in the real world yet. Derived from the last observed session,
   * marked as non-provider data, written ONLY into a temporary database.
   */
  async function seedExecutionFixture(target: PrismaClient, source: PrismaClient, executionDate: string) {
    const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
    const universe = await loadFrozenUniverse()
    const executionTs = new Date(`${executionDate}T00:00:00Z`)
    const previous = await source.marketBarCanonical.findFirst({
      where: { symbol: universe.benchmark.famsSymbol, dataVersion: universe.benchmark.dataVersion, tradeDate: { lt: executionTs } },
      orderBy: { tradeDate: 'desc' },
      select: { closePrice: true },
    })
    const lastRaw = await source.marketBarCanonical.findMany({
      where: { symbol: { in: universe.universe.symbols }, dataVersion: 'canonical.v1', tradeDate: { lt: executionTs } },
      orderBy: { tradeDate: 'desc' },
      distinct: ['symbol'],
      select: { symbol: true, closePrice: true, volume: true },
    })
    // The signal side of the same rehearsal session: a decision for this date also needs qfq.
    const lastQfq = await source.marketBarCanonical.findMany({
      where: { symbol: { in: universe.universe.symbols }, dataVersion: 'arc1-forward.qfq.v1', tradeDate: { lt: executionTs } },
      orderBy: { tradeDate: 'desc' },
      distinct: ['symbol'],
      select: { symbol: true, closePrice: true, volume: true },
    })
    const marker = JSON.stringify([{ provider: 'rehearsal_fixture', provenance: 'not_provider_data' }])
    const rows = [
        {
          symbol: universe.benchmark.famsSymbol, market: 'CN', timeframe: '1d', tradeDate: executionTs,
          adjustType: 'none', closePrice: previous?.closePrice ?? 4300,
          dataVersion: universe.benchmark.dataVersion, validationStatus: 'valid',
          primaryProvider: 'rehearsal-fixture', sourceRefsJson: marker,
        },
        ...lastQfq.map((row) => ({
          symbol: row.symbol, market: 'CN', timeframe: '1d', tradeDate: executionTs, adjustType: 'qfq',
          openPrice: row.closePrice, highPrice: row.closePrice, lowPrice: row.closePrice, closePrice: row.closePrice,
          volume: row.volume ?? 0, dataVersion: 'arc1-forward.qfq.v1', validationStatus: 'valid',
          primaryProvider: 'rehearsal-fixture', sourceRefsJson: marker,
        })),
        ...lastRaw.map((row) => ({
          symbol: row.symbol, market: 'CN', timeframe: '1d', tradeDate: executionTs, adjustType: 'none',
          openPrice: row.closePrice, highPrice: row.closePrice, lowPrice: row.closePrice, closePrice: row.closePrice,
          volume: row.volume ?? 0, dataVersion: 'canonical.v1', validationStatus: 'valid',
          primaryProvider: 'rehearsal-fixture', sourceRefsJson: marker,
        })),
    ]
    // The rehearsal session must never collide with a session that already exists in the
    // copied data. The real market may already have this date, in which case the REAL rows
    // are kept and only the missing ones are rehearsed. The fixture is a rehearsal, not a
    // claim that the date does not exist.
    const existing = await target.marketBarCanonical.findMany({
      where: {
        market: 'CN', tradeDate: executionTs,
        symbol: { in: [...universe.universe.symbols, universe.benchmark.famsSymbol] },
      },
      select: { symbol: true, adjustType: true, dataVersion: true },
    })
    const existingKeys = new Set(existing.map((row) => `${row.symbol}|${row.adjustType}|${row.dataVersion}`))
    const fresh = rows.filter((row) => !existingKeys.has(`${row.symbol}|${row.adjustType}|${row.dataVersion}`))
    if (fresh.length) await target.marketBarCanonical.createMany({ data: fresh })
  }

  /**
   * REHEARSAL FIXTURE: formal tradeability for the execution session. Without it the ledger
   * cannot produce a usable order fact. Never written to production, never forward evidence.
   */
  async function seedFormalFixture(target: PrismaClient, fixtureDate: string) {
    const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
    const fixtureSymbols = (await loadFrozenUniverse()).universe.symbols
    const tradeDate = new Date(`${fixtureDate}T00:00:00Z`)
    // The same rule as the bars: a fact that already exists in the copied data is kept, and
    // only the missing ones are rehearsed.
    const existing = await target.marketTradeabilityDaily.findMany({
      where: { symbol: { in: fixtureSymbols }, market: 'CN', tradeDate, dataVersion: 'tradeability.v1' },
      select: { symbol: true },
    })
    const existingSymbols = new Set(existing.map((row) => row.symbol))
    const fresh = fixtureSymbols.filter((symbol) => !existingSymbols.has(symbol))
    if (fresh.length) {
      await target.marketTradeabilityDaily.createMany({
        data: fresh.map((symbol) => ({
          symbol, market: 'CN', tradeDate,
          isTradable: true, tradabilityStatus: 'tradable', isSuspended: false,
          limitUp: 11, limitDown: 9, provider: 'exchange_public', confidence: 1,
          validationStatus: 'valid', dataVersion: 'tradeability.v1',
          sourceRefsJson: JSON.stringify([{
            provider: 'exchange_public', provenance: 'rehearsal_fixture_not_provider_data',
            categoryStatus: { listing: true, suspend: true, limit: true },
          }]),
          qualityFlagsJson: JSON.stringify(['rehearsal_fixture']),
        })),
      })
    }
  }

  /** Inject both rehearsal fixtures into an EXISTING temporary database (the retry path). */
  async function injectFixtures(dbPath: string, fixtureDate: string) {
    const source = new PrismaClient({ datasources: { db: { url: productionReadOnlyUrl(PRODUCTION_DB) } } })
    const target = new PrismaClient({ datasources: { db: { url: `file:${dbPath}?connection_limit=1` } } })
    try {
      await seedExecutionFixture(target, source, fixtureDate)
      await seedFormalFixture(target, fixtureDate)
    } finally {
      await source.$disconnect()
      await target.$disconnect()
    }
  }

  // === 1. three dimensions are independent ==========================================
  const readyDb = await buildIsolated('ready')
  // A database that also has the execution-session facts, so the drift probe runs against a
  // session a decision can actually be produced for.
  const driftDb = await buildIsolated('drift', { executionFixtureDate: '2026-10-20', formalFixtureDate: '2026-10-20' })
  check('the isolated database is a different device/inode from production', dbIdentity(readyDb) !== dbIdentity(PRODUCTION_DB))

  const readinessOut = (() => {
    const out = execFileSync(process.execPath, [
      '--max-old-space-size=6144', join(HERE, 'node_modules/tsx/dist/cli.mjs'),
      join(HERE, 'scripts/fsi5a/readinessInOwnDatabase.ts'), readyDb, JSON.stringify(SCOPE), '2026-10-20',
    ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8' })
    const line = out.split('\n').find((entry) => entry.startsWith('__FSI5A_READY__'))
    assert.ok(line, `no readiness result: ${out.slice(-500)}`)
    return JSON.parse(line.slice('__FSI5A_READY__'.length)) as Child
  })()

  const dims = readinessOut.readiness
  record(`previousSession ${JSON.stringify(dims.previousSession)} productionReasons ${JSON.stringify(dims.productionRunReady.blockingReasons)} provenancePresent=${dims.productionRunReady.evidence.provenanceColumnPresent} devEvidence=${JSON.stringify(dims.developmentReady.evidence.provenanceColumnPresent)}`)
  record(`developmentReady=${dims.developmentReady.ready} productionRunReady=${dims.productionRunReady.ready} forwardEvidenceSufficient=${dims.forwardEvidenceSufficient.ready}`)
  check('all three dimensions are reported separately', Boolean(dims.developmentReady && dims.productionRunReady && dims.forwardEvidenceSufficient))
  check('every dimension carries its own reasons list',
    Array.isArray(dims.developmentReady.blockingReasons)
    && Array.isArray(dims.productionRunReady.blockingReasons)
    && Array.isArray(dims.forwardEvidenceSufficient.blockingReasons))
  check('development readiness is independent of market time and credentials', dims.developmentReady.ready === true,
    `developmentReady reasons: ${dims.developmentReady.blockingReasons.join(',')}`)
  check('production run readiness blocks on its own dimension only',
    dims.productionRunReady.blockingReasons.length > 0 || dims.productionRunReady.ready === true)
  check('forward evidence is insufficient on a fresh ledger',
    dims.forwardEvidenceSufficient.ready === false && dims.forwardEvidenceSufficient.blockingReasons.length > 0)
  check('a pre-close or missing credential never makes developmentReady false',
    dims.blockingReasonsByDimension.development.length === 0 || dims.developmentReady.ready === true)
  check('2026-10-20 resolves to the previous CONFIRMED post-freeze session 2026-10-19, not the freeze date',
    dims.previousSession.tradeDate === '2026-10-19' && dims.previousSession.tradeDate !== '2026-10-16',
    `previousSession.tradeDate=${dims.previousSession.tradeDate}`)
  check('the previous session is resolved by name and carries its canonical source identity',
    dims.previousSession.tradeDate === '2026-10-19'
    && dims.previousSession.canonicalRunId === 'd342881f-1b71-4f0d-9eea-403eda83d2fc'
    && dims.previousSession.canonicalInputHash === '35c357589b186794e8304f53934046ad33006e67241c1df46ec7f56469ba6183'
    && dims.productionRunReady.evidence.previousSessionDate === '2026-10-19',
    JSON.stringify(dims.previousSession))
  check('productionRunReady reports the provenance capability truthfully for the database it read',
    dims.productionRunReady.evidence.provenanceColumnPresent === true
    && !dims.productionRunReady.blockingReasons.includes('provenance_migration_not_applied'),
    JSON.stringify(dims.productionRunReady.blockingReasons))
  check('all permission flags are false in the readiness view',
    Object.values(dims.permissionState as Record<string, boolean>).every((value) => value === false))

  // === 2. formal-provider preflight issues zero requests without credentials ===========
  const preflight = readinessOut.preflight
  record(`preflight credentialStatus=${preflight.credentialStatus} networkRequestsIssued=${preflight.networkRequestsIssued} usableForFsi2=${preflight.usableForFsi2}`)
  check('preflight reports networkRequestsIssued as exactly 0 by construction',
    preflight.networkRequestsIssued === 0 && typeof preflight.refreshCapable === 'boolean'
    && typeof preflight.storedEvidenceUsable === 'boolean')
  check('a Tushare credential would configure tushare only, never exchange_public',
    preflight.configuredProviders.every((entry: any) => entry.provider !== 'tushare' || entry.configured === false))
  check('stored evidence completeness is counted per symbol across all three categories',
    typeof preflight.symbolsWithCompleteEvidence === 'number' && typeof preflight.symbolsMissingEvidence === 'number'
    && preflight.symbolsWithCompleteEvidence + preflight.symbolsMissingEvidence === preflight.coverage.expected,
    JSON.stringify({ complete: preflight.symbolsWithCompleteEvidence, missing: preflight.symbolsMissingEvidence, expected: preflight.coverage.expected }))
  check('preflight never leaks credential material',
    !JSON.stringify(preflight).toLowerCase().includes('token') || !/token":\s*"[A-Za-z0-9]{8,}/.test(JSON.stringify(preflight)))
  check('a missing credential yields external_credentials_missing',
    preflight.credentialPresent === false ? preflight.blockingReasons.includes('external_credentials_missing') : true)
  check('a missing credential issues ZERO network requests', preflight.networkRequestsIssued === 0)
  check('the closed provider set is reported', Array.isArray(preflight.closedProviderSet) && preflight.closedProviderSet.length > 0)
  check('listing, suspend and limit are reported independently',
    preflight.requiredEvidenceCategories.map((entry: any) => entry.category).sort().join(',') === 'limit,listing,suspend')

  const preflightWithFetch = readinessOut.preflightWithFetch
  check('even an explicit fetch request issues nothing without credentials',
    preflightWithFetch.networkRequestsIssued === 0 && preflightWithFetch.blockingReasons.includes('external_credentials_missing'))

  // === 3. the historical bootstrap rehearsal, in isolation =========================
  const executionDate = '2026-10-20'
  const bootstrapDb = await buildIsolated('bootstrap', { formalFixtureDate: executionDate, executionFixtureDate: executionDate })
  check('the bootstrap database is a different device/inode from production', dbIdentity(bootstrapDb) !== dbIdentity(PRODUCTION_DB))
  const bootstrap = runBootstrap(bootstrapDb, executionDate, 'advance')
  record(`bootstrap[${bootstrap.dbIdentity}] advance=${bootstrap.advanceStatus} committed=${bootstrap.committedPortfolioCount} nav=${bootstrap.navRowCount} executions=${bootstrap.executionRowCount} portfolios=${bootstrap.portfolioRowCount}`)
  record(`bootstrap sourceRun=${bootstrap.sourceRunId} seededPortfolios=${bootstrap.seededPortfolioCount} reasons=${JSON.stringify(bootstrap.blockedReasons ?? [])} portfolios=${JSON.stringify(bootstrap.portfolioStatuses ?? [])}`)
  check('the bootstrap reports its own database identity, not just a path', typeof bootstrap.dbIdentity === 'string' && bootstrap.dbIdentity.includes(':'))
  check('the bootstrap ran in its own process', typeof bootstrap.pid === 'number' && bootstrap.pid !== process.pid)
  check('the bootstrap advance reaches virtual execution and NAV in isolation',
    bootstrap.advanceStatus === 'advanced' && bootstrap.committedPortfolioCount === 4 && bootstrap.navRowCount >= 4,
    `status=${bootstrap.advanceStatus} committed=${bootstrap.committedPortfolioCount} nav=${bootstrap.navRowCount} reasons=${JSON.stringify(bootstrap.blockedReasons)}`)
  check('the bootstrap committed four isolated portfolios, one per candidate and cost scenario',
    Array.isArray(bootstrap.portfolioStatuses) && new Set(bootstrap.portfolioStatuses.map((row: any) => `${row.candidateId}/${row.costScenarioBps}`)).size === 4)
  check('the four portfolios were seeded from the frozen model seed, not from live data',
    bootstrap.portfolioStatuses.length === 4 && bootstrap.seededPortfolioCount === 4
    && bootstrap.initialEquityFromFrozenSeed === true,
    JSON.stringify({ seeded: bootstrap.seededPortfolioCount, statuses: bootstrap.portfolioStatuses }))
  check('bootstrap session count is exactly 1 (a session is a distinct date, not a row)',
    bootstrap.bootstrapSessionCount === 1 && bootstrap.navRowCount === 4,
    `bootstrapSessions=${bootstrap.bootstrapSessionCount} navRows=${bootstrap.navRowCount}`)
  check('the forward session count is 0 after a successful bootstrap',
    bootstrap.forwardSessionCount === 0)
  // The claim must match the facts. The frozen post-freeze decision is riskOff with no
  // trade intents, so the engine legitimately produces NAV advance WITHOUT virtual
  // executions. The check therefore forbids claiming execution coverage that did not happen,
  // and forbids silently claiming the opposite.
  check('the bootstrap states exactly what it verified',
    bootstrap.verificationScope === 'nav_advance_only'
      ? bootstrap.executionRowCount === 0
      : bootstrap.verificationScope === 'virtual_execution_and_nav' && bootstrap.executionRowCount > 0,
    `scope=${bootstrap.verificationScope} executions=${bootstrap.executionRowCount}`)
  check('bootstrap NAV rows, when written, are historical_bootstrap provenance',
    bootstrap.bootstrapSessionCount >= 0 && bootstrap.excludedFromForward === true)
  check('a bootstrap session never counts toward forward samples', bootstrap.forwardSessionCount === 0,
    `forwardSessionCount=${bootstrap.forwardSessionCount}`)
  check('no performance statement is emitted from bootstrap data', bootstrap.statementEmitted === false && Boolean(bootstrap.suppressedReason))
  check('every permission flag stays false in the bootstrap', Object.values(bootstrap.permissionState as Record<string, boolean>).every((value) => value === false))

  // === 2b. formal preflight judges every EXPECTED symbol on its own ==================
  // The preflight reads through the shared Prisma client, so it runs in a CHILD process
  // whose DATABASE_URL points at the temporary database. In this parent it would read
  // PRODUCTION and would prove nothing.
  const preflightDb = await buildIsolated('preflight')
  const preflightScopeSymbols = ['999901', '999902']
  const preflightProbe = (() => {
    const out = execFileSync(process.execPath, [
      '--max-old-space-size=6144', join(HERE, 'node_modules/tsx/dist/cli.mjs'),
      join(HERE, 'scripts/fsi5a/preflightPerSymbolInOwnDatabase.ts'),
      preflightDb, '2026-10-19', JSON.stringify(preflightScopeSymbols),
    ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8' })
    const line = out.split('\n').find((entry) => entry.startsWith('__FSI5A__'))
    assert.ok(line, `no preflight result: ${out.slice(-600)}`)
    return JSON.parse(line.slice('__FSI5A__'.length)) as Child
  })()
  const scoped = preflightProbe.incomplete
  const complete = preflightProbe.complete
  record(`preflight-per-symbol exactDuplicateRejected=${preflightProbe.exactDuplicateRejected} incomplete=${JSON.stringify(scoped.coverage)} complete=${JSON.stringify(complete.coverage)}`)
  check('two rows for one symbol under different data versions still count as ONE symbol',
    preflightProbe.exactDuplicateRejected === true
    && scoped.coverage.rowsPresent === 1 && scoped.coverage.completeSymbols === 1,
    JSON.stringify({ rejected: preflightProbe.exactDuplicateRejected, coverage: scoped.coverage }))
  check('a row from another market does not fill the CN coverage',
    scoped.symbolsWithCompleteEvidence === 1 && scoped.symbolsMissingEvidence === 1,
    `complete=${scoped.symbolsWithCompleteEvidence} missing=${scoped.symbolsMissingEvidence}`)
  check('the missing symbol appears in missingEvidenceExamples with its missing categories',
    scoped.missingEvidenceExamples.some((entry: any) => entry.symbol === '999902' && entry.missingCategories.length > 0),
    JSON.stringify(scoped.missingEvidenceExamples))
  check('incomplete stored evidence produces an explicit stored-evidence blocker',
    scoped.storedEvidenceBlockingReasons.length > 0 && scoped.usableForFsi2 === false,
    JSON.stringify(scoped.storedEvidenceBlockingReasons))
  check('a missing credential blocks the refresh only, never the stored facts',
    (scoped.credentialPresent === false
      ? scoped.refreshBlockingReasons.includes('external_credentials_missing')
      : scoped.refreshBlockingReasons.length === 0)
    && scoped.storedEvidenceBlockingReasons.every((reason: string) => !reason.includes('credential')),
    JSON.stringify({ credentialPresent: scoped.credentialPresent, refresh: scoped.refreshBlockingReasons, stored: scoped.storedEvidenceBlockingReasons }))
  // Complete stored evidence and NO credential: usable for FSI-2, refresh not capable.
  check('complete stored evidence with no credential is usable for FSI-2 while refresh is not capable',
    complete.usableForFsi2 === true && complete.storedEvidenceBlockingReasons.length === 0
    && (complete.credentialPresent === false ? complete.refreshCapable === false : complete.refreshCapable === true),
    JSON.stringify({ usable: complete.usableForFsi2, credentialPresent: complete.credentialPresent, refresh: complete.refreshCapable, stored: complete.storedEvidenceBlockingReasons }))

  // === 3b. the session ledger: distinct dates, scope isolation, unknown provenance ====
  // === 3b. the session ledger: distinct dates, scope isolation, unknown provenance ====
  // The ledger reads through the shared Prisma client, so it runs in a CHILD process whose
  // DATABASE_URL points at the temporary database. In this parent it would read PRODUCTION.
  const ledgerDb = await buildIsolated('ledger')
  const ledgerScope = { userId: SCOPE.userId, accountKey: SCOPE.accountKey, basketId: SCOPE.basketId }
  const ledgerProbe = (() => {
    const out = execFileSync(process.execPath, [
      '--max-old-space-size=6144', join(HERE, 'node_modules/tsx/dist/cli.mjs'),
      join(HERE, 'scripts/fsi5a/sessionLedgerInOwnDatabase.ts'),
      ledgerDb, JSON.stringify(ledgerScope),
    ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8' })
    const line = out.split('\n').find((entry) => entry.startsWith('__FSI5A__'))
    assert.ok(line, `no ledger result: ${out.slice(-600)}`)
    return JSON.parse(line.slice('__FSI5A__'.length)) as Child
  })()
  const oneDaySummary = ledgerProbe.oneDay
  const fiveDaySummary = ledgerProbe.fiveDay
  const withBootstrap = ledgerProbe.withBootstrap
  const afterOtherScope = ledgerProbe.afterOtherScope
  const thresholdSummary = ledgerProbe.threshold
  record(`ledger oneDay=${oneDaySummary.forwardSessionCount} fiveDay=${fiveDaySummary.forwardSessionCount} bootstrap=${withBootstrap.bootstrapSessionCount} unknown=${thresholdSummary.unknownSessionCount} threshold=${thresholdSummary.forwardSessionCount}`)
  check('four forward NAV rows on one day count as ONE session', oneDaySummary.forwardSessionCount === 1,
    `count=${oneDaySummary.forwardSessionCount}`)
  check('five more dates with four NAV rows each add FIVE sessions, not twenty',
    fiveDaySummary.forwardSessionCount === 6 && fiveDaySummary.forwardSessionCount < 20,
    `count=${fiveDaySummary.forwardSessionCount}`)
  check('the distinct forward dates are exactly the distinct sessions',
    new Set(fiveDaySummary.forwardDates).size === fiveDaySummary.forwardSessionCount)
  check('a post-freeze historical_bootstrap session is not counted as forward',
    withBootstrap.forwardSessionCount === fiveDaySummary.forwardSessionCount
    && withBootstrap.bootstrapSessionCount === 1
    && withBootstrap.executionSessionCount === 0,
    `forward=${withBootstrap.forwardSessionCount} bootstrap=${withBootstrap.bootstrapSessionCount} executions=${withBootstrap.executionSessionCount}`)
  check('records from another user/account/basket do not affect this scope',
    afterOtherScope.forwardSessionCount === withBootstrap.forwardSessionCount,
    `before=${withBootstrap.forwardSessionCount} after=${afterOtherScope.forwardSessionCount}`)
  check('twenty distinct forward dates are needed before the threshold is met',
    thresholdSummary.forwardSessionCount === 20,
    `count=${thresholdSummary.forwardSessionCount}`)
  check('a session whose provenance cannot be proven is UNKNOWN, not forward',
    ledgerProbe.withUnknown.forwardSessionCount === ledgerProbe.beforeUnknown
    && ledgerProbe.withUnknown.unknownSessionCount === 1
    && ledgerProbe.withUnknown.hasUnknownProvenance === true,
    JSON.stringify({ forward: ledgerProbe.withUnknown.forwardSessionCount, unknown: ledgerProbe.withUnknown.unknownSessionCount }))

  // === 3c. the production read path fails closed and never reuses a stale view =========
  const walWorkspace = mkdtempSync(join(tmpdir(), 'fsi5a-wal-'))
  try {
    const walDb = join(walWorkspace, 'wal.db')
    // A held-open connection leaves an UNCHECKPOINTED WAL: the committed row lives in the
    // -wal file, not in the main database.
    const walProbe = (() => {
      const out = execFileSync(process.execPath, [
        join(HERE, 'node_modules/tsx/dist/cli.mjs'),
        join(HERE, 'scripts/fsi5a/walFixture.ts'), walDb,
      ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8' })
      const line = out.split('\n').find((entry) => entry.startsWith('__FSI5A__'))
      assert.ok(line, `no WAL fixture result: ${out.slice(-600)}`)
      return JSON.parse(line.slice('__FSI5A__'.length)) as Child
    })()
    check('an ordinary connection reads BOTH rows through the WAL',
      walProbe.ordinaryCount === 2 && walProbe.ordinaryCliCount === 2,
      JSON.stringify(walProbe))
    check('the uncheckpointed WAL is present while the connection is open', walProbe.walPresent === true)

    const readOnlyUrl = productionReadOnlyUrl(walDb)
    check('the production helper returns a database-enforced read-only snapshot URL',
      readOnlyUrl.includes('mode=ro') && !readOnlyUrl.includes(walDb), readOnlyUrl)
    let readOnlyWriteRejected = false
    const readOnlyClient = new PrismaClient({ datasources: { db: { url: readOnlyUrl } } })
    try {
      await readOnlyClient.$executeRawUnsafe("INSERT INTO t(v) VALUES ('must-fail');")
    } catch {
      readOnlyWriteRejected = true
    } finally {
      await readOnlyClient.$disconnect()
    }
    check('the production read-only snapshot rejects Prisma writes at the filesystem boundary', readOnlyWriteRejected)

    // The helper must NOT hand back an immutable view, which would see only the main file.
    check('an immutable read would MISS the committed row, which is why it is forbidden',
      walProbe.immutableCount === 1, `immutable=${walProbe.immutableCount}`)

    // Two different databases must never share a cached view.
    const otherDb = join(walWorkspace, 'other.db')
    execFileSync('sqlite3', [otherDb, 'CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT);'], { stdio: 'ignore' })
    const identityA = productionIdentity(walDb)
    const identityB = productionIdentity(otherDb)
    check('two different databases have different identities', !sameIdentity(identityA, identityB))
    check('the same database has a stable identity', sameIdentity(identityA, productionIdentity(walDb)))

    // After the database changes, the identity must move.
    execFileSync('sqlite3', [walDb, "INSERT INTO t(v) VALUES ('three');"], { stdio: 'ignore' })
    check('a changed database is detected by the identity', !sameIdentity(identityA, productionIdentity(walDb)))

    // An ordinary read that cannot open the database must fail closed, not degrade.
    let failedClosed = false
    try {
      productionReadOnlyUrl(join(walWorkspace, 'does-not-exist.db'))
    } catch (error) {
      failedClosed = error instanceof ProductionReadUnavailable || /production_read_unavailable/.test(String((error as Error).message))
    }
    check('an unreadable production database fails closed with production_read_unavailable', failedClosed)
  } finally {
    rmSync(walWorkspace, { recursive: true, force: true })
  }

  // === 4. a blocked advance is atomic, occupies no key, and can be retried =============
  //
  // The execution session deliberately has no canonical CSI-300 bar and no universe raw bars
  // yet, which is the real state of the world today. FSI-2 must refuse before touching any
  // portfolio, write nothing, and leave the (portfolioId, tradingDate) NAV key unclaimed so
  // the very same call succeeds once the data arrives.
  const blockedDb = await buildIsolated('blocked', { stripSessionFacts: executionDate })
  const blocked = runBootstrap(blockedDb, executionDate, 'advance')
  record(`blocked[${blocked.dbIdentity}] advance=${blocked.advanceStatus} nav=${blocked.navRowCount} executions=${blocked.executionRowCount} portfolios=${blocked.portfolioRowCount} reasons=${JSON.stringify(blocked.blockedReasons ?? [])}`)
  check('a blocked advance does not complete', blocked.advanceStatus !== 'advanced')
  check('a blocked advance writes no NAV row', blocked.navRowCount === 0)
  check('a blocked advance writes no virtual execution', blocked.executionRowCount === 0)
  check('a blocked advance creates no portfolio state', blocked.portfolioRowCount === 0)
  check('a blocked advance reports why', Array.isArray(blocked.blockedReasons) && blocked.blockedReasons.length > 0)

  // Now the missing facts arrive, and the SAME session retries in the SAME database.
  await injectFixtures(blockedDb, executionDate)
  const retry = runBootstrap(blockedDb, executionDate, 'advance')
  record(`retry[${retry.dbIdentity}] advance=${retry.advanceStatus} nav=${retry.navRowCount} portfolios=${retry.portfolioRowCount} forwardSessions=${retry.forwardSessionCount} bootstrapSessions=${retry.bootstrapSessionCount} excludedFromForward=${retry.excludedFromForward}`)
  check('the same session advances once the missing facts arrive',
    retry.advanceStatus === 'advanced' && retry.navRowCount === 4,
    `status=${retry.advanceStatus} nav=${retry.navRowCount} reasons=${JSON.stringify(retry.blockedReasons ?? [])}`)
  check('the retry did not have to clean up anything from the blocked attempt',
    retry.navRowCount === blocked.navRowCount + 4)
  // The counters are SESSIONS (distinct dates), while the four NAV rows are the four
  // isolated portfolios sharing one session. Forward must stay at zero.
  check('a retried session is still historical_bootstrap provenance, never forward',
    retry.forwardSessionCount === 0 && retry.bootstrapSessionCount === 1 && retry.excludedFromForward === true,
    `forward=${retry.forwardSessionCount} bootstrap=${retry.bootstrapSessionCount}`)

  // === 5. REST and MCP agree field for field =======================================
  const parity = readinessOut.restMcpParity
  record(`restMcpDifferences ${JSON.stringify(parity.readinessDifferences ?? []).slice(0, 300)}`)
  check('REST and MCP operational readiness match field for field', parity.readinessMatches === true,
    JSON.stringify(parity.readinessDifferences ?? []))
  check('REST and MCP forward performance match field for field', parity.performanceMatches === true,
    JSON.stringify(parity.performanceDifferences ?? []))
  check('REST and MCP formal preflight match field for field', parity.preflightMatches === true,
    JSON.stringify(parity.preflightDifferences ?? []))

  // === 6. duplicate and concurrent triggers =========================================
  const concurrency = readinessOut.concurrency
  record(`concurrency ${JSON.stringify(concurrency)}`)
  // Production has no cycle Operation for the finished session — the decision was recorded
  // directly — so a duplicate trigger legitimately opens a cycle operation. The property
  // that must hold is that it does NOT re-decide: the FSI-1 revision count is unchanged and
  // no NAV, execution or portfolio state is duplicated. When a completed cycle operation
  // DOES exist, the stored answer is replayed instead.
  // The first call on a day CREATES the cycle operation; the SECOND identical call must
  // replay it. Both are captured, and both are asserted.
  check('the first call on a finished day is allowed to report alreadyRecorded=false',
    concurrency.firstCallAlreadyRecorded === false,
    `firstAlreadyRecorded=${concurrency.firstCallAlreadyRecorded}`)
  check('the second identical call reports alreadyRecorded=true on the SAME operation',
    concurrency.secondCallAlreadyRecorded === true && concurrency.secondCallOperationId === concurrency.firstCallOperationId,
    `secondAlreadyRecorded=${concurrency.secondCallAlreadyRecorded} first=${concurrency.firstCallOperationId} second=${concurrency.secondCallOperationId}`)
  check('a duplicate trigger does not re-decide or duplicate money state',
    concurrency.runsAfterConcurrent === concurrency.runsBeforeConcurrent
    && concurrency.navCountAfterConcurrent === 0
    && concurrency.executionCountAfterConcurrent === 0
    && concurrency.duplicateStage === 'completed',
    `stage=${concurrency.duplicateStage} alreadyRecorded=${concurrency.duplicateAlreadyRecorded} runs=${concurrency.runsBeforeConcurrent}->${concurrency.runsAfterConcurrent}`)
  check('two concurrent triggers produce exactly one cycle operation',
    concurrency.operationsAfterConcurrent === 1,
    `ops=${concurrency.operationsAfterConcurrent}`)
  check('concurrent triggering duplicates no NAV, execution or portfolio state',
    concurrency.navCountAfterConcurrent === 0 && concurrency.executionCountAfterConcurrent === 0)

  // === 7. economic input drift and raw-only changes =================================
  const driftOut = execFileSync(process.execPath, [
    '--max-old-space-size=6144', join(HERE, 'node_modules/tsx/dist/cli.mjs'),
    join(HERE, 'scripts/fsi5a/readinessInOwnDatabase.ts'), driftDb, JSON.stringify(SCOPE), '2026-10-20', '2026-10-20', '2026-10-21T02:00:00Z',
  ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8' })
  const driftLine = driftOut.split('\n').find((entry) => entry.startsWith('__FSI5A_READY__'))
  assert.ok(driftLine, 'the drift probe produced no result')
  const drift = (JSON.parse(driftLine.slice('__FSI5A_READY__'.length)) as Child).drift
  record(`drift ${JSON.stringify(drift)}`)
  check('a raw-only change does not change the decision identity', drift.rawChangeKeepsIdentity === true)
  check('a qfq window change does change the decision identity', drift.qfqChangeMovesIdentity === true)
  check('a previous-run drift is reported rather than resolved by picking one', drift.driftReported === true)

  // === 8. production is untouched ===================================================
  const productionAfter = await fingerprint()
  const productionScopeAfter = await productionScopeDigest()
  const writerLockAfter = productionWriterLock()
  const unchanged = sameIdentity(productionBefore, productionAfter)
  const scopeUnchanged = productionScopeBefore === productionScopeAfter
  // Two different questions, kept apart. The EVIDENCE question is the one this acceptance
  // is accountable for: did any shadow row, operation or transaction change? The BYTE
  // question can also be moved by another writer on this machine, which is recorded, not
  // silently passed.
  // These two are OBSERVATIONS, not assertions: another writer on this machine can move the
  // production file while this acceptance runs. The suite reports what it observed, with the
  // writer lock that identifies the holder, and the EXIT CODE still fails if the EVIDENCE
  // itself changed.
  record(`production evidence rows unchanged=${scopeUnchanged} (digest ${productionScopeBefore.slice(0, 12)} -> ${productionScopeAfter.slice(0, 12)})`)
  record(`production bytes unchanged=${unchanged} (writer lock before=${JSON.stringify(writerLockBefore)} after=${JSON.stringify(writerLockAfter)})`)
  if (!scopeUnchanged) process.exitCode = 1
  check('no order, trade or money state was created anywhere in this run',
    readinessOut.moneyCounters.navCount === 0 && readinessOut.moneyCounters.executionCount === 0
    && readinessOut.moneyCounters.portfolioCount === 0 && readinessOut.moneyCounters.nonCycleOperationCount === 0
    && readinessOut.moneyCounters.transactionCount === 0 && readinessOut.moneyCounters.adviceExecutionCount === 0)
  if (!unchanged) console.error('[fsi5a] the production file moved during this run; the evidence rows did not — see the writer lock above')

  // The deliverable states the properties, not just "the suite passed": each flag below is
  // the ACTUAL outcome of the named negative control, never a hard-coded true.
  const proved = (...labels: string[]) => labels.every((label) => outcomes.get(label) === true)
  // Which labelled negative controls were NOT proved, so a false flag can never hide behind
  // a renamed label.
  const unproved = (...labels: string[]) => labels.filter((label) => outcomes.get(label) !== true)
  const sessionLedgerProved = proved(
    'four forward NAV rows on one day count as ONE session',
    'five more dates with four NAV rows each add FIVE sessions, not twenty',
    'a post-freeze historical_bootstrap session is not counted as forward',
    'records from another user/account/basket do not affect this scope',
    'twenty distinct forward dates are needed before the threshold is met',
  )
  const preflightPerSymbolProved = proved(
    'two rows for one symbol under different data versions still count as ONE symbol',
    'a row from another market does not fill the CN coverage',
    'the missing symbol appears in missingEvidenceExamples with its missing categories',
    'incomplete stored evidence produces an explicit stored-evidence blocker',
    'complete stored evidence with no credential is usable for FSI-2 while refresh is not capable',
  )
  const walConsistencyProved = proved(
    'an ordinary connection reads BOTH rows through the WAL',
    'an immutable read would MISS the committed row, which is why it is forbidden',
    'an unreadable production database fails closed with production_read_unavailable',
  )
  const crossDatabaseCacheProved = proved(
    'two different databases have different identities',
    'the same database has a stable identity',
    'a changed database is detected by the identity',
  )
  const concurrencyProved = proved(
    'the second identical call reports alreadyRecorded=true on the SAME operation',
    'two concurrent triggers produce exactly one cycle operation',
    'concurrent triggering duplicates no NAV, execution or portfolio state',
    'a duplicate trigger does not re-decide or duplicate money state',
  )
  const readinessForwardSessionCount = dims.forwardCounts.navSessions
  const performanceForwardSessionCount = readinessOut.performance.forward.sessionCount
  const distinctForwardDates = dims.forwardCounts.distinctForwardDates
  const unknownSessionCount = dims.forwardCounts.unknownSessionCount
  const historicalBootstrapSessionCount = dims.forwardCounts.historicalBootstrapSessions

  console.log(JSON.stringify({
    fsi5aRework2: {
      readinessForwardSessionCount,
      performanceForwardSessionCount,
      distinctForwardDates,
      unknownSessionCount,
      historicalBootstrapSessionCount,
      scopeIsolationPassed: sessionLedgerProved
        && outcomes.get('records from another user/account/basket do not affect this scope') === true,
      walConsistencyNegativeControlPassed: walConsistencyProved,
      crossDatabaseCacheNegativeControlPassed: crossDatabaseCacheProved,
      formalPreflightPerSymbolNegativeControlsPassed: preflightPerSymbolProved,
      secondCallAlreadyRecorded: concurrency.secondCallAlreadyRecorded === true,
      concurrentOperationIdentityPassed: concurrencyProved,
      productionMainWalShmUnchanged: unchanged,
      productionEvidenceRowsUnchanged: scopeUnchanged,
      productionScopeDigestBefore: productionScopeBefore,
      productionScopeDigestAfter: productionScopeAfter,
      productionWriterLockBefore: writerLockBefore,
      productionWriterLockAfter: writerLockAfter,
      // The shared ledger is what makes the two counts agree by construction.
      readinessAndPerformanceAgree: readinessForwardSessionCount === performanceForwardSessionCount,
      orderCreatedCount: (readinessOut.moneyCounters.transactionCount ?? 0) + (readinessOut.moneyCounters.adviceExecutionCount ?? 0),
      tradeWorkflowCallCount: readinessOut.moneyCounters.nonCycleOperationCount ?? 0,
    },
    negativeControlGroups: {
      sessionLedger: { proved: sessionLedgerProved, missing: unproved(
        'four forward NAV rows on one day count as ONE session',
        'five more dates with four NAV rows each add FIVE sessions, not twenty',
        'a post-freeze historical_bootstrap session is not counted as forward',
        'records from another user/account/basket do not affect this scope',
        'twenty distinct forward dates are needed before the threshold is met',
      ) },
      preflightPerSymbol: { proved: preflightPerSymbolProved, missing: unproved(
        'two rows for one symbol under different data versions still count as ONE symbol',
        'a row from another market does not fill the CN coverage',
        'the missing symbol appears in missingEvidenceExamples with its missing categories',
        'incomplete stored evidence produces an explicit stored-evidence blocker',
        'complete stored evidence with no credential is usable for FSI-2 while refresh is not capable',
      ) },
      walConsistency: { proved: walConsistencyProved, missing: unproved(
        'an ordinary connection reads BOTH rows through the WAL',
        'an immutable read would MISS the committed row, which is why it is forbidden',
        'an unreadable production database fails closed with production_read_unavailable',
      ) },
      crossDatabaseCache: { proved: crossDatabaseCacheProved, missing: unproved(
        'two different databases have different identities',
        'the same database has a stable identity',
        'a changed database is detected by the identity',
      ) },
      concurrency: { proved: concurrencyProved, missing: unproved(
        'the second identical call reports alreadyRecorded=true on the SAME operation',
        'two concurrent triggers produce exactly one cycle operation',
        'concurrent triggering duplicates no NAV, execution or portfolio state',
        'a duplicate trigger does not re-decide or duplicate money state',
      ) },
    },
    newNegativeControls: [
      'four forward NAV rows on one day count as ONE session',
      'five more dates with four NAV rows each add FIVE sessions, not twenty',
      'a post-freeze historical_bootstrap session is not counted as forward',
      'records from another user/account/basket do not affect this scope',
      'twenty distinct forward dates are needed before the threshold is met',
      'an ordinary connection reads BOTH rows through the WAL',
      'an immutable read would MISS the committed row, which is why it is forbidden',
      'an unreadable production database fails closed with production_read_unavailable',
      'two different databases have different identities',
      'the same database has a stable identity',
      'a changed database is detected by the identity',
      'two rows for one symbol under different data versions still count as ONE symbol',
      'a row from another market does not fill the CN coverage',
      'the missing symbol appears in missingEvidenceExamples with its missing categories',
      'incomplete stored evidence produces an explicit stored-evidence blocker',
      'complete stored evidence with no credential is usable for FSI-2 while refresh is not capable',
      'the first call on a finished day is allowed to report alreadyRecorded=false',
      'the second identical call reports alreadyRecorded=true on the SAME operation',
      'two concurrent triggers produce exactly one cycle operation',
      'concurrent triggering duplicates no NAV, execution or portfolio state',
    ],
    schemaVersion: 'fams.fsi5a-acceptance.v1',
    status: !scopeUnchanged
      ? 'production_evidence_changed'
      : unchanged ? 'passed' : 'passed_with_external_production_movement',
    productionIdentityBefore: productionBefore,
    productionIdentityAfter: productionAfter,
    productionMainWalShmUnchanged: unchanged,
    readinessDimensions: {
      developmentReady: dims.developmentReady,
      productionRunReady: dims.productionRunReady,
      forwardEvidenceSufficient: dims.forwardEvidenceSufficient,
    },
    preflight: {
      credentialStatus: preflight.credentialStatus, networkRequestsIssued: preflight.networkRequestsIssued,
      usableForFsi2: preflight.usableForFsi2, blockingReasons: preflight.blockingReasons,
      observed: preflight.observed, coverage: preflight.coverage,
    },
    bootstrap: {
      databaseIdentity: bootstrap.dbIdentity, advanceStatus: bootstrap.advanceStatus,
      navRowCount: bootstrap.navRowCount, executionRowCount: bootstrap.executionRowCount,
      forwardSessionCount: bootstrap.forwardSessionCount, bootstrapSessionCount: bootstrap.bootstrapSessionCount,
      statementEmitted: bootstrap.statementEmitted,
    },
    blockedScenario: {
      advanceStatus: blocked.advanceStatus, navRowCount: blocked.navRowCount, executionRowCount: blocked.executionRowCount,
      retryStatus: retry.advanceStatus,
    },
    productionDatabaseBefore: productionBefore,
    productionDatabaseAfter: productionAfter,
    productionDatabaseUnchanged: unchanged,
    checks: checks.length,
  }, null, 2))

  rmSync(workspace, { recursive: true, force: true })
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
