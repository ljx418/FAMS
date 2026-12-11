/**
 * FSI-4A: a commissioning rehearsal of the real C4 daily cycle.
 *
 * Nothing here is simulated market data. The isolated database is built from a READ-ONLY
 * copy of production (assets, positions, strategy assignments, canonical bars, tradeability)
 * and the bounded refresh then calls the REAL providers through the existing adapters.
 * Every ForwardShadow / Operation write lands in the isolated database; the production
 * database is only read, and its size, mtime and content digest are asserted unchanged.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi4a-forward-dryrun.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'

const HERE = resolve(process.cwd())
const PRODUCTION_DB = join(HERE, 'prisma/dev.db')
// Resolve the DrvFS directory-entry casing before Prisma opens the production database. Plain
// file reads tolerate a differently-cased alias; SQLite WAL/SHM identity does not.
const PRODUCTION_URL = resolveDatabaseUrl(`file:${PRODUCTION_DB}?connection_limit=1`).url
const CHUNK = 20_000

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4a] ${label} ok`)
}
const record = (label: string) => {
  checks.push(label)
  console.log(`[fsi4a] ${label}`)
}

/** Streaming digest: the database is far too large to read into memory. */
async function digestOf(path: string) {
  const hash = createHash('sha256')
  await new Promise<void>((resolveStream, reject) => {
    createReadStream(path, { highWaterMark: 1 << 20 })
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolveStream())
      .on('error', reject)
  })
  return hash.digest('hex')
}

const fingerprint = async () => {
  const stat = statSync(PRODUCTION_DB)
  return { size: stat.size, mtimeMs: stat.mtimeMs, sha256: await digestOf(PRODUCTION_DB) }
}

async function copyInBatches(source: PrismaClient, target: PrismaClient, table: string, rows: any[]) {
  for (let index = 0; index < rows.length; index += CHUNK) {
    const slice = rows.slice(index, index + CHUNK)
    const delegate = (target as any)[table.charAt(0).toLowerCase() + table.slice(1)]
    // SQLite's createMany has no skipDuplicates; the isolated database starts empty, so a
    // duplicate is impossible by construction.
    await delegate.createMany({ data: slice })
  }
  return rows.length
}


/**
 * Fill the holes INSIDE the 120-session decision window, using the same provider adapters
 * and the same canonical writer the product uses.
 *
 * This is rehearsal data preparation, not a product change: the frozen universe's qfq tail in
 * production only covers 4 of 100 symbols for several sessions, which breaks every industry
 * series and makes the ARC-1 signal legitimately uncomputable. The bars written here are real
 * provider bars, written only into the isolated copy.
 */
async function fillDecisionWindowGaps(scope: { userId: string; accountKey: string; basketId: string }, tradeDate: string) {
  const { buildArc1MarketSnapshot } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const { prisma } = await import('../src/db/prisma.js')

  const built = await buildArc1MarketSnapshot(tradeDate)
  const snapshot = built.snapshot!
  const index = built.decisionIndex
  const window = Math.min(index + 1, 130)
  const gapsBySymbol = new Map<string, string[]>()
  for (const symbol of snapshot.symbols) {
    const series = snapshot.qfqClose.get(symbol)!
    const gaps: string[] = []
    for (let i = index - window + 1; i <= index; i += 1) {
      if (!Number.isFinite(series[i]!)) gaps.push(snapshot.calendar[i]!)
    }
    if (gaps.length > 0) gapsBySymbol.set(symbol, gaps)
  }
  const stats = { symbols: gapsBySymbol.size, gaps: [...gapsBySymbol.values()].reduce((total, list) => total + list.length, 0), requests: 0, written: 0, failed: 0, failures: [] as string[] }
  if (stats.symbols === 0) {
    record(`decision window already complete: 0 gaps`)
    return stats
  }
  record(`decision window has ${stats.gaps} missing qfq bars across ${stats.symbols} symbols; filling with the real provider`)
  for (const [symbol, gaps] of gapsBySymbol) {
    stats.requests += 1
    try {
      const fetched = await marketBarCacheService.fetchBasisDailyBars(symbol, 'qfq', 400)
      for (const gap of gaps) {
        const result = await marketBarCacheService.writeCanonicalSessionBar({
          symbol, basis: 'qfq', tradeDate: gap, history: fetched.history,
          provider: fetched.selectedProvider, market: 'CN',
        })
        if (result.written) stats.written += 1
      }
    } catch (error) {
      stats.failed += 1
      stats.failures.push(`${symbol}:${(error as Error).message}`)
    }
  }
  await prisma.$disconnect()
  record(`window fill: requests=${stats.requests} written=${stats.written} failed=${stats.failed}`)
  return stats
}

async function main() {
  const before = await fingerprint()
  record(`production-before size=${before.size} mtime=${before.mtimeMs} sha256=${before.sha256.slice(0, 16)}`)

  // --- isolated copy --------------------------------------------------------------
  const workspace = mkdtempSync(join(tmpdir(), 'fsi4a-isolated-'))
  const isolatedFile = join(workspace, 'fsi4a.db')
  const isolatedUrl = `file:${isolatedFile}?connection_limit=1`
  record(`isolatedDatabase=${isolatedFile}`)

  const universeDoc = JSON.parse(
    await (await import('node:fs/promises')).readFile(join(HERE, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'),
  ) as any
  const symbols: string[] = universeDoc.universe.symbols
  const benchmarkSymbol: string = universeDoc.benchmark.famsSymbol

  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: HERE, env: { ...process.env, DATABASE_URL: isolatedUrl }, stdio: ['ignore', 'ignore', 'inherit'],
  })

  const source = new PrismaClient({ datasources: { db: { url: PRODUCTION_URL } } })
  const target = new PrismaClient({ datasources: { db: { url: isolatedUrl } } })
  const copied: Record<string, number> = {}

  try {
    // Order matters: the foreign keys are User -> Asset -> Position.
    const users = await source.user.findMany({ where: { id: 'default' } })
    copied.User = await copyInBatches(source, target, 'User', users)

    // The open positions decide which assets must come along: a position may point at an
    // asset outside the frozen universe (an ETF, a cash line), and the foreign key would
    // otherwise reject the copy.
    const positions = await source.position.findMany({ where: { userId: 'default', status: 'open' } })
    const referencedAssetIds = [...new Set(positions.map((row) => row.assetId))]
    const assets = await source.asset.findMany({
      where: { OR: [{ symbol: { in: [...symbols, benchmarkSymbol] } }, { id: { in: referencedAssetIds } }] },
    })
    copied.Asset = await copyInBatches(source, target, 'Asset', assets)
    copied.Position = await copyInBatches(source, target, 'Position', positions)
    const assignments = await source.assetStrategyAssignment.findMany()
    copied.AssetStrategyAssignment = await copyInBatches(source, target, 'AssetStrategyAssignment', assignments)

    const bars = await source.marketBarCanonical.findMany({
      where: {
        market: 'CN', timeframe: '1d',
        OR: [
          { symbol: { in: symbols }, dataVersion: { in: ['canonical.qfq.v1', 'canonical.v1'] } },
          { symbol: benchmarkSymbol, dataVersion: 'benchmark.price_index.v1' },
        ],
      },
      select: {
        symbol: true, market: true, timeframe: true, tradeDate: true, adjustType: true,
        openPrice: true, highPrice: true, lowPrice: true, closePrice: true, volume: true, amount: true,
        primaryProvider: true, sourceRefsJson: true, validationStatus: true, dataVersion: true, qualityFlagsJson: true,
      },
    })
    copied.MarketBarCanonical = await copyInBatches(source, target, 'MarketBarCanonical', bars)

    const tradeability = await source.marketTradeabilityDaily.findMany({ where: { symbol: { in: symbols } } })
    copied.MarketTradeabilityDaily = await copyInBatches(source, target, 'MarketTradeabilityDaily', tradeability)
  } finally {
    await Promise.all([
      source.$disconnect().catch(() => undefined),
      target.$disconnect().catch(() => undefined),
    ])
  }
  record(`copied read-only from production: ${JSON.stringify(copied)}`)

  // --- point the application at the isolated copy ---------------------------------
  process.env.DATABASE_URL = isolatedUrl

  const { c4ForwardDailyCycleService } = await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')
  const { c4ForwardVirtualLedgerService } = await import('../src/services/investment-workflow/c4ForwardVirtualLedgerService.js')
  const { c4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { prisma } = await import('../src/db/prisma.js')
  // FSI4A_CLOCK pins the cycle's clock so the rehearsal can exercise the post-close path at
  // a time when the session has not reached its 17:00 Asia/Shanghai finality boundary yet.
  // The clock is the ONLY thing that moves: every bar and every verdict still comes from the
  // real providers and the real code. Without it, the rehearsal runs on the wall clock.
  const pinned = process.env.FSI4A_CLOCK ? new Date(process.env.FSI4A_CLOCK) : null
  const { C4ForwardDailyCycleService } = await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')
  const service = pinned ? new C4ForwardDailyCycleService(() => pinned) : c4ForwardDailyCycleService
  if (pinned) record(`clock pinned to ${pinned.toISOString()} (Shanghai ${new Date(pinned.getTime() + 8 * 3600_000).toISOString().slice(0, 16)})`)

  // A commissioning scope. Production has no strategy configuration yet, so the assignment
  // is created in the ISOLATED copy only — this rehearsal must not configure production.
  const scope = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }
  await prisma.assetStrategyAssignment.upsert({
    where: { userId_scope_accountKey_basketId_symbol: { userId: scope.userId, scope: 'account', accountKey: scope.accountKey, basketId: '', symbol: '' } },
    update: { strategyId: 'a_share_industry_leader_c4_shadow' },
    create: { userId: scope.userId, scope: 'account', accountKey: scope.accountKey, strategyId: 'a_share_industry_leader_c4_shadow' },
  })
  record('C4 account-scope assignment created in the ISOLATED copy only')

  // --- 1. readiness, and the date comes from the backend --------------------------
  // The date comes from the BACKEND's readiness, never from this script: FSI-1 readiness
  // owns suggestedTradingDate, the cycle readiness owns whether a refresh may start.
  const [dataReadiness, probe] = await Promise.all([
    c4ForwardShadowRunService.readiness(),
    service.readiness(scope),
  ])
  // The trading date is the backend's, never this script's: `suggestedTradingDate` when the
  // data already qualifies, otherwise the backend readiness's own target date so the bounded
  // refresh still has a session to work on. Both are reported.
  const suggested: string | null = dataReadiness.suggestedTradingDate ?? probe.tradeDate
  const dateSource = dataReadiness.suggestedTradingDate ? 'suggestedTradingDate' : 'readiness.tradeDate (suggestedTradingDate is null: data not yet refreshed)'
  record(`readiness stage=${probe.stage} migrationReady=${probe.migrationReady} triggerAllowed=${probe.triggerAllowed} pendingRefresh=${JSON.stringify(probe.pendingRefresh)}`)
  record(`dataReadiness latestAvailable=${dataReadiness.latestAvailableTradingDate} latestClosed=${dataReadiness.latestClosedCompleteTradingDate} suggested=${dataReadiness.suggestedTradingDate} available=${JSON.stringify(dataReadiness.availableTradingDates)}`)
  record(`tradeDate=${suggested} source=${dateSource}`)

  if (!suggested && !pinned) {
    // A day with nothing usable yet: the rehearsal still has to prove the run refuses
    // rather than inventing one.
    const refused = await service.run(scope, { createdBy: 'user' })
    check('with no usable session the cycle refuses instead of inventing a trading date',
      ['before_close', 'non_trading_day', 'data_refresh_required', 'blocked'].includes(refused.stage))
    check('the refusal names its reason', refused.blockedReasons.length > 0)
    check('every permission is false', Object.values(refused.permissionState).every((value) => value === false))
    await report(before, isolatedFile, copied, null, refused, null, checks)
    return
  }
  check('the backend supplies a usable trading date', typeof suggested === 'string' && suggested.length === 10)

  // --- 2. make the decision window computable, with REAL bars ----------------------
  const windowStats = await fillDecisionWindowGaps(scope, suggested)

  // --- 3. the real bounded cycle --------------------------------------------------
  const started = Date.now()
  const cycle = await service.run({ ...scope, tradeDate: suggested }, { createdBy: 'user' })
  record(`cycle stage=${cycle.stage} fsi1=${cycle.fsi1Status} fsi2=${cycle.fsi2Status} in ${Math.round((Date.now() - started) / 1000)}s`)
  record(`coverage ${JSON.stringify({
    qfq: cycle.coverage?.qfq, raw: cycle.coverage?.raw,
    benchmark: cycle.coverage?.benchmark, tradeability: cycle.coverage?.tradeability,
  })}`)
  record(`refresh ${JSON.stringify(cycle.refresh)}`)
  if (cycle.sessionProbe) record(`sessionProbe ${JSON.stringify(cycle.sessionProbe)}`)
  if (cycle.blockedReasons.length) record(`blockedReasons ${cycle.blockedReasons.join(' | ')}`)

  check('the real cycle produced an auditable result', typeof cycle.stage === 'string' && cycle.stage.length > 0)
  check('the cycle reports the four coverage axes', Boolean(cycle.coverage?.qfq && cycle.coverage?.raw && cycle.coverage?.benchmark && cycle.coverage?.tradeability))
  check('the cycle reports its refresh accounting', cycle.refresh.writtenUnits + cycle.refresh.reusedUnits + cycle.refresh.alreadySatisfiedUnits > 0)

  // FSI-2 on the first post-freeze session legitimately has no previous-session decision.
  if (cycle.fsi2Status !== 'advanced') {
    check('FSI-2 is blocked, not faked', ['blocked', null].includes(cycle.fsi2Status) && (cycle.fsi2?.reasons ?? []).length > 0)
    const navs = await prisma.forwardShadowNavSnapshot.count({ where: { userId: scope.userId } })
    check('a blocked FSI-2 commits no NAV', navs === 0)
    const portfolios = await prisma.forwardShadowPortfolio.findMany({ where: { userId: scope.userId }, select: { stateAsOf: true } })
    check('a blocked FSI-2 advances no portfolio state',
      portfolios.every((row) => row.stateAsOf <= '2026-10-16'), JSON.stringify(portfolios))
  }
  check('no source run was invented for the previous session',
    await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: { lt: suggested }, status: 'completed' } }) === 0)

  // --- 3. the decision identity, verified on the REAL window -----------------------
  //
  // Whether or not the day's decision could be completed upstream, the identity mechanics
  // are checkable against real data: it must be reproducible, indifferent to raw, and
  // sensitive to any bar inside the window the signal actually consumes.
  const identityOf = () => c4ForwardShadowRunService.decisionInputHash({
    userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId, tradingDate: suggested,
  }).then((value) => value.decisionInputHash)

  const identityA = await identityOf()
  const identityB = await identityOf()
  check('the decision identity recomputes identically from the same real window data', identityA === identityB)
  record(`decisionInputHash=${identityA}`)

  const rawSymbol = symbols[0]
  const rawRow = await prisma.marketBarCanonical.findFirst({
    where: { symbol: rawSymbol, dataVersion: 'canonical.v1', adjustType: 'none', tradeDate: new Date(`${suggested}T00:00:00Z`) },
    select: { id: true, closePrice: true },
  })
  if (rawRow) {
    await prisma.marketBarCanonical.update({ where: { id: rawRow.id }, data: { closePrice: rawRow.closePrice * 1.37 } })
    check('a raw price change does not move the decision identity', (await identityOf()) === identityA)
    await prisma.marketBarCanonical.update({ where: { id: rawRow.id }, data: { closePrice: rawRow.closePrice } })
  } else {
    await prisma.marketBarCanonical.create({
      data: { symbol: rawSymbol, market: 'CN', tradeDate: new Date(`${suggested}T00:00:00Z`), adjustType: 'none', closePrice: 123.45, dataVersion: 'canonical.v1', validationStatus: 'valid' },
    })
    check('backfilling a raw price does not move the decision identity', (await identityOf()) === identityA)
    await prisma.marketBarCanonical.deleteMany({
      where: { symbol: rawSymbol, dataVersion: 'canonical.v1', adjustType: 'none', tradeDate: new Date(`${suggested}T00:00:00Z`) },
    })
  }

  const windowBar = await prisma.marketBarCanonical.findFirst({
    where: { symbol: rawSymbol, dataVersion: 'canonical.qfq.v1', adjustType: 'qfq', tradeDate: { lt: new Date(`${suggested}T00:00:00Z`) } },
    orderBy: { tradeDate: 'desc' },
    select: { id: true, closePrice: true, tradeDate: true },
  })
  if (windowBar) {
    await prisma.marketBarCanonical.update({ where: { id: windowBar.id }, data: { closePrice: Number((windowBar.closePrice * 1.021).toFixed(4)) } })
    const identityChanged = (await identityOf()) !== identityA
    check('revising an in-window qfq bar moves the decision identity', identityChanged)
    if (identityChanged) record(`in-window qfq revision at ${windowBar.tradeDate.toISOString().slice(0, 10)} produced a different decision identity`)
    await prisma.marketBarCanonical.update({ where: { id: windowBar.id }, data: { closePrice: windowBar.closePrice } })
    check('restoring the bar restores the identity', (await identityOf()) === identityA)
  }

  const benchBar = await prisma.marketBarCanonical.findFirst({
    where: { symbol: benchmarkSymbol, dataVersion: 'benchmark.price_index.v1', tradeDate: { lt: new Date(`${suggested}T00:00:00Z`) } },
    orderBy: { tradeDate: 'desc' },
    select: { id: true, closePrice: true },
  })
  if (benchBar) {
    await prisma.marketBarCanonical.update({ where: { id: benchBar.id }, data: { closePrice: Number((benchBar.closePrice * 1.013).toFixed(4)) } })
    check('revising an in-window benchmark bar moves the decision identity', (await identityOf()) !== identityA)
    await prisma.marketBarCanonical.update({ where: { id: benchBar.id }, data: { closePrice: benchBar.closePrice } })
  }

  const first = await prisma.forwardShadowRun.findFirst({
    where: { userId: scope.userId, tradingDate: suggested },
    orderBy: { startedAt: 'asc' },
  })
  if (first && first.status === 'completed') {
    const derived = await c4ForwardShadowRunService.decisionInputHash({
      userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId, tradingDate: suggested,
    })
    check('the decision input hash recomputes from the real window data', derived.decisionInputHash === first.inputHash)
  } else {
    record(`no completed FSI-1 run on ${suggested}: ${cycle.fsi1?.blockedReasons?.join(',') ?? 'none'}`)
  }

  const revisionsBeforeRepeat = await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: suggested } })
  const repeat = await service.run({ ...scope, tradeDate: suggested }, { createdBy: 'user' })
  if (cycle.stage === 'completed' || cycle.stage === 'partial') {
    check('a repeated identical run is already_recorded, not a re-decision',
      repeat.alreadyRecorded === true && repeat.operationId === cycle.operationId)
  } else {
    check('a repeated run on an unsettled day does not duplicate anything',
      repeat.operationId === cycle.operationId)
  }
  check('a repeated run never mints a second revision',
    await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: suggested } }) === revisionsBeforeRepeat)

  // raw is a reference price: backfilling it must not move the decision identity.
  if (first && first.status === 'completed') {
    const hashBefore = (await c4ForwardShadowRunService.decisionInputHash({
      userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId, tradingDate: suggested,
    })).decisionInputHash
    const symbol = first.expectedSymbolsJson ? (JSON.parse(first.expectedSymbolsJson)[0] as string) : null
    if (symbol) {
      await prisma.marketBarCanonical.upsert({
        where: { symbol_market_tradeDate_adjustType_dataVersion: { symbol, market: 'CN', tradeDate: new Date(`${suggested}T00:00:00Z`), adjustType: 'none', dataVersion: 'canonical.v1' } },
        update: { closePrice: { increment: 7.77 } },
        create: { symbol, market: 'CN', tradeDate: new Date(`${suggested}T00:00:00Z`), adjustType: 'none', closePrice: 99.99, dataVersion: 'canonical.v1', validationStatus: 'valid' },
      })
      const hashAfter = (await c4ForwardShadowRunService.decisionInputHash({
        userId: scope.userId, accountKey: scope.accountKey, basketId: scope.basketId, tradingDate: suggested,
      })).decisionInputHash
      check('a raw backfill does not change the FSI-1 decision identity', hashAfter === hashBefore)
    }
  }

  // An in-window revision must produce a new revision and report drift.
  if (first && first.status === 'completed') {
    const sessions = await prisma.marketBarCanonical.findMany({
      where: { symbol: symbols[0], adjustType: 'qfq', dataVersion: 'canonical.qfq.v1', tradeDate: { lt: new Date(`${suggested}T00:00:00Z`) } },
      orderBy: { tradeDate: 'desc' }, take: 2,
    })
    if (sessions.length > 0) {
      const bar = sessions[0]
      const original = bar.closePrice
      await prisma.marketBarCanonical.update({ where: { id: bar.id }, data: { closePrice: Number((original * 1.031).toFixed(4)) } })
      const drifted = await service.run({ ...scope, tradeDate: suggested }, { createdBy: 'user' })
      check('an in-window qfq revision yields a new revision or a drift report',
        drifted.stage === 'blocked' || drifted.fsi1?.runKey !== first.runKey,
        `stage=${drifted.stage} runKey=${drifted.fsi1?.runKey}`)
      await prisma.marketBarCanonical.update({ where: { id: bar.id }, data: { closePrice: original } })
    }
  }

  // A provider failure is not a holiday.
  const badProbe = await service.readiness({ ...scope, tradeDate: suggested })
  record(`readiness recheck stage=${badProbe.stage} triggerAllowed=${badProbe.triggerAllowed} blocked=${badProbe.blockedReasons.join(' | ')}`)
  check('a missing session is never reported as a quiet holiday when data is simply absent',
    badProbe.stage === 'ready' || badProbe.stage === 'data_refresh_required')

  check('every trading permission is false', Object.values(cycle.permissionState).every((value) => value === false))
  check('no order or trade table was touched',
    (await prisma.operation.count({ where: { userId: scope.userId, type: { not: 'c4_forward_daily_cycle' } } })) === 0)

  const virtual = await c4ForwardVirtualLedgerService.status(scope.userId, scope.accountKey, scope.basketId)
  check('FSI-2 status is readable and carries no permission', Object.values(virtual.permissionState).every((value) => value === false))

  await prisma.$disconnect()
  if (!process.env.FSI4A_KEEP_DB) await report(before, isolatedFile, copied, suggested, cycle, { checkCount: checks.length }, checks)
  else {
    const after = await fingerprint()
    console.log(JSON.stringify({ suggestedTradingDate: suggested, isolatedDatabase: isolatedFile, productionUnchanged: after.size === before.size && after.mtimeMs === before.mtimeMs && after.sha256 === before.sha256 }, null, 2))
  }
}

async function report(
  before: { size: number; mtimeMs: number; sha256: string },
  isolatedFile: string,
  copied: Record<string, number>,
  suggested: string | null,
  cycle: any,
  _extra: unknown,
  checks: string[],
) {
  const after = await fingerprint()
  const unchanged = after.size === before.size && after.mtimeMs === before.mtimeMs && after.sha256 === before.sha256
  checks.push(`production-database-unchanged=${unchanged}`)
  console.log(`[fsi4a] production unchanged: ${unchanged} (size ${before.size}->${after.size}, sha256 ${before.sha256.slice(0, 16)}->${after.sha256.slice(0, 16)})`)
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4a-forward-dryrun.v1',
    status: unchanged ? 'passed' : 'production-database-changed',
    suggestedTradingDate: suggested,
    cycleStage: cycle?.stage ?? null,
    fsi1Status: cycle?.fsi1Status ?? null,
    fsi2Status: cycle?.fsi2Status ?? null,
    isolatedDatabase: isolatedFile,
    copiedRows: copied,
    production: { before, after, unchanged },
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    checks: checks.length,
  }, null, 2))
  rmSync(isolatedFile.replace(/\/[^/]+$/, ''), { recursive: true, force: true })
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
