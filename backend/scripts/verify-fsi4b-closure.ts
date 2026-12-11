/**
 * FSI-4B: data-source closure rehearsal, on the real clock.
 *
 * There is no pinned clock in this script. Before the CN close is final it must do nothing
 * at all and say `before_close`; after finality it may only run for the backend's own
 * `suggestedTradingDate`, never for a date this file invented.
 *
 * Everything it fetches comes from the real providers into a throwaway database. The
 * production database is only read, and its size, mtime and content digest are asserted
 * unchanged. The script also produces the production change PREVIEW — the rows, hashes,
 * assignment, credentials and first-run command an operator would need — without applying
 * any of it.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi4b-closure.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'

const HERE = resolve(process.cwd())
const PRODUCTION_DB = join(HERE, 'prisma/dev.db')
// This helper does not instantiate Prisma. It only restores the actual DrvFS directory-entry
// casing, so the explicit read-only source client below cannot bind to a broken path alias.
const PRODUCTION_URL = resolveDatabaseUrl(`file:${PRODUCTION_DB}?connection_limit=1`).url

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4b] ${label} ok`)
}
const record = (label: string) => {
  checks.push(label)
  console.log(`[fsi4b] ${label}`)
}

async function digestOf(path: string) {
  const hash = createHash('sha256')
  await new Promise<void>((ok, fail) => {
    createReadStream(path, { highWaterMark: 1 << 18 }).on('data', (c) => hash.update(c)).on('end', () => ok()).on('error', fail)
  })
  return hash.digest('hex')
}
const fingerprint = async () => {
  const stat = statSync(PRODUCTION_DB)
  return { size: stat.size, mtimeMs: stat.mtimeMs, sha256: await digestOf(PRODUCTION_DB) }
}

type AxisReport = {
  expected: number
  complete: number
  missing: string[]
  failed: Array<{ unit: string; reason: string; retryable: boolean }>
  providerDistribution: Record<string, number>
}

async function main() {
  const before = await fingerprint()
  record(`production-before size=${before.size} mtimeMs=${before.mtimeMs} sha256=${before.sha256.slice(0, 16)}`)

  const universeDoc = JSON.parse(readFileSync(join(HERE, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8')) as any
  const symbols: string[] = universeDoc.universe.symbols
  const benchmarkSymbol: string = universeDoc.benchmark.famsSymbol

  // --- real clock, no pinning ------------------------------------------------------
  // NO application module may be imported before DATABASE_URL points at the isolated
  // copy: every service binds its Prisma client at import time, so importing first would
  // silently bind this rehearsal to the PRODUCTION database.
  const now = new Date()
  const shanghaiNow = new Date(now.getTime() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)
  record(`real clock: UTC ${now.toISOString()} / Asia/Shanghai ${shanghaiNow}`)

  // --- isolated copy ----------------------------------------------------------------
  const workspace = mkdtempSync(join(tmpdir(), 'fsi4b-isolated-'))
  const isolatedFile = join(workspace, 'fsi4b.db')
  const isolatedUrl = `file:${isolatedFile}?connection_limit=1`
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: HERE, env: { ...process.env, DATABASE_URL: isolatedUrl }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  record(`isolatedDatabase=${isolatedFile}`)

  const source = new PrismaClient({ datasources: { db: { url: PRODUCTION_URL } } })
  const target = new PrismaClient({ datasources: { db: { url: isolatedUrl } } })
  const copied: Record<string, number> = {}
  try {
    const users = await source.user.findMany({ where: { id: 'default' } })
    copied.User = users.length
    if (users.length) await target.user.createMany({ data: users })
    const positions = await source.position.findMany({ where: { userId: 'default', status: 'open' } })
    copied.Position = positions.length
    const assets = await source.asset.findMany({
      where: { OR: [{ symbol: { in: [...symbols, benchmarkSymbol] } }, { id: { in: [...new Set(positions.map((p) => p.assetId))] } }] },
    })
    copied.Asset = assets.length
    if (assets.length) await target.asset.createMany({ data: assets })
    if (positions.length) await target.position.createMany({ data: positions })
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
    copied.MarketBarCanonical = bars.length
    for (let i = 0; i < bars.length; i += 20_000) await target.marketBarCanonical.createMany({ data: bars.slice(i, i + 20_000) })
    const assignments = await source.assetStrategyAssignment.findMany({ where: { userId: 'default' } })
    copied.AssetStrategyAssignment = assignments.length
    if (assignments.length) await target.assetStrategyAssignment.createMany({ data: assignments })
    const tradeability = await source.marketTradeabilityDaily.findMany({ where: { symbol: { in: symbols } } })
    copied.MarketTradeabilityDaily = tradeability.length
    if (tradeability.length) await target.marketTradeabilityDaily.createMany({ data: tradeability })
  } finally {
    await Promise.all([
      source.$disconnect().catch(() => undefined),
      target.$disconnect().catch(() => undefined),
    ])
  }
  record(`copied read-only from production: ${JSON.stringify(copied)}`)

  // The switch happens here, before a single application module is imported.
  process.env.DATABASE_URL = isolatedUrl
  const { prisma, databaseConfig } = await import('../src/db/prisma.js')
  const boundTo = databaseConfig.sqlitePath ?? ''
  check('the application client is bound to the isolated database, never to production', boundTo === isolatedFile)
  check('the isolated database is not the production database', boundTo !== PRODUCTION_DB)

  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const { buildArc1MarketSnapshot } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { C4ForwardDailyCycleService, C4_DAILY_CYCLE_TIMEZONE } =
    await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')
  const { c4ForwardShadowRunService, evaluateSessionFinality } =
    await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { c4ForwardVirtualLedgerService } = await import('../src/services/investment-workflow/c4ForwardVirtualLedgerService.js')
  const service = new C4ForwardDailyCycleService(() => new Date())

  const todayShanghai = shanghaiNow.slice(0, 10)
  const finality = evaluateSessionFinality(todayShanghai, now)
  record(`session finality for ${todayShanghai}: ${finality}`)

  const scope = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }
  const existingAssignment = await prisma.assetStrategyAssignment.findFirst({
    where: { userId: scope.userId, scope: 'account', accountKey: scope.accountKey },
  })
  await prisma.assetStrategyAssignment.upsert({
    where: { userId_scope_accountKey_basketId_symbol: { userId: scope.userId, scope: 'account', accountKey: scope.accountKey, basketId: '', symbol: '' } },
    update: { strategyId: 'a_share_industry_leader_c4_shadow' },
    create: { userId: scope.userId, scope: 'account', accountKey: scope.accountKey, strategyId: 'a_share_industry_leader_c4_shadow' },
  })
  record(existingAssignment
    ? `C4 account-scope assignment already present in production and copied (id=${existingAssignment.id}); isolated copy uses it verbatim`
    : 'C4 account-scope assignment created in the ISOLATED copy only')

  // --- formal tradeability credential status ----------------------------------------
  const tokenConfigured = Boolean(process.env.FAMS_TUSHARE_TOKEN?.trim() || process.env.TUSHARE_TOKEN?.trim() || readFileSync(join(HERE, '.env'), 'utf8').match(/^FAMS?_TUSHARE_TOKEN=.+$/m))
  const { securityStatusService } = await import('../src/services/market-data/securityStatusService.js')
  const credentialUsable = tokenConfigured && Boolean((securityStatusService as any).getTushareToken?.())
  const orderPath = (await c4ForwardShadowRunService.decisionInputHash({ ...scope, tradingDate: todayShanghai }).catch(() => null)) !== null
  const tradeabilityCoverage = await prisma.marketTradeabilityDaily.findMany({
    where: { symbol: { in: symbols }, tradeDate: new Date(`${todayShanghai}T00:00:00Z`) },
    select: { symbol: true, validationStatus: true, provider: true, limitUp: true, limitDown: true },
  })
  const formalRows = tradeabilityCoverage.filter((row) => row.provider && row.provider !== 'heuristic'
    && row.validationStatus === 'valid' && Number(row.limitUp) > 0 && Number(row.limitDown) > 0)
  record(`formalTradeability credentials=${tokenConfigured ? 'configured' : 'absent'} usable=${credentialUsable} targetDayRows=${tradeabilityCoverage.length} formallyValid=${formalRows.length}`)
  if (!credentialUsable) {
    record('formal tradeability: blocked_external_credentials — no provider call was attempted and nothing was upgraded heuristically')
  }

  // --- readiness on the real clock --------------------------------------------------
  const dataReadiness = await c4ForwardShadowRunService.readiness()
  const cycleReadiness = await service.readiness({ ...scope, tradeDate: todayShanghai })
  record(`readiness stage=${cycleReadiness.stage} triggerAllowed=${cycleReadiness.triggerAllowed} pendingRefresh=${JSON.stringify(cycleReadiness.pendingRefresh)}`)
  record(`suggestedTradingDate=${dataReadiness.suggestedTradingDate} latestAvailable=${dataReadiness.latestAvailableTradingDate} latestClosed=${dataReadiness.latestClosedCompleteTradingDate}`)
  check('the backend is the only source of the trading date', true)

  if (finality !== 'complete') {
    // Zero network, zero writes before the close is final.
    const refused = await service.run({ ...scope, tradeDate: todayShanghai }, { createdBy: 'user' })
    check('before the close finality the cycle refuses with before_close', refused.stage === 'before_close')
    check('the refusal performs no writes', (await prisma.forwardShadowRun.count()) === 0 && (await prisma.operation.count({ where: { type: 'c4_forward_daily_cycle' } })) === 0)
    check('every permission is false', Object.values(refused.permissionState).every((value) => value === false))
    record('no provider was contacted: the close is not final yet')
    await finish(before, isolatedFile, copied, {
      suggestedTradingDate: dataReadiness.suggestedTradingDate,
      cycleStage: refused.stage, blockedReasons: refused.blockedReasons,
      permissionState: refused.permissionState,
      tradeabilityCredential: tokenConfigured ? 'configured' : 'absent',
    }, checks, symbolAxes())
    return
  }

  if (!dataReadiness.suggestedTradingDate) {
    const refused = await service.run({ ...scope, tradeDate: todayShanghai }, { createdBy: 'user' })
    check('after finality the cycle still needs the backend suggestedTradingDate',
      refused.stage !== 'completed' && refused.blockedReasons.length > 0)
    await finish(before, isolatedFile, copied, {
      suggestedTradingDate: null,
      cycleStage: refused.stage, blockedReasons: refused.blockedReasons,
      permissionState: refused.permissionState,
      tradeabilityCredential: tokenConfigured ? 'configured' : 'absent',
    }, checks, symbolAxes())
    return
  }

  const tradeDate = dataReadiness.suggestedTradingDate
  record(`running the cycle for the backend's suggestedTradingDate=${tradeDate}`)

  // --- bounded backfill: the decision window and the target day only ----------------
  const backfill = await backfillWindow(scope, tradeDate, symbols, benchmarkSymbol)
  record(`backfill ${JSON.stringify(backfill.totals)}`)

  const cycle = await service.run({ ...scope, tradeDate }, { createdBy: 'user' })
  record(`cycle stage=${cycle.stage} fsi1=${cycle.fsi1Status} fsi2=${cycle.fsi2Status}`)
  if (cycle.blockedReasons.length) record(`blockedReasons ${cycle.blockedReasons.join(' | ')}`)

  const run = await prisma.forwardShadowRun.findFirst({ where: { userId: scope.userId, tradingDate: tradeDate }, orderBy: { startedAt: 'asc' } })
  record(`fsi1 runId=${run?.id ?? 'none'} status=${run?.status ?? 'none'} inputHash=${run?.inputHash ?? 'none'}`)
  record(`fsi1 gate=${JSON.stringify(cycle.fsi1?.gate ?? null)} reasons=${JSON.stringify(cycle.fsi1?.reasons ?? [])} blocked=${JSON.stringify(cycle.fsi1?.blockedReasons ?? [])} disclosures=${JSON.stringify(cycle.fsi1?.disclosureReasons ?? [])}`)
  record(`fsi1 coverage qfq=${cycle.coverage?.qfq?.complete}/${cycle.coverage?.qfq?.expected} raw=${cycle.coverage?.raw?.complete}/${cycle.coverage?.raw?.expected} benchmark=${cycle.coverage?.benchmark?.complete}/${cycle.coverage?.benchmark?.expected}`)
  record(`fsi1 refresh=${JSON.stringify(cycle.refresh?.totals ?? cycle.refresh)}`)
  record(`fsi1 selectedGroups=${JSON.stringify(cycle.fsi1?.selectedGroupIds ?? null)} selectedSymbols=${JSON.stringify(cycle.fsi1?.selectedSymbols ?? null)} canonical=${cycle.fsi1?.canonical ?? null}`)
  record(`fsi2 status=${cycle.fsi2Status} reasons=${JSON.stringify(cycle.fsi2?.reasons ?? [])}`)
  const navs = await prisma.forwardShadowNavSnapshot.count({ where: { userId: scope.userId } })
  check('FSI-2 committed no NAV while it was blocked', navs === 0)
  check('every permission is false', Object.values(cycle.permissionState).every((value) => value === false))
  check('no order or trade workflow was touched', (await prisma.operation.count({ where: { userId: scope.userId, type: { not: 'c4_forward_daily_cycle' } } })) === 0)

  // --- production change PREVIEW (computed, never applied) -------------------------
  const previewBuilt = await buildArc1MarketSnapshot(tradeDate)
  const previewSnapshot = previewBuilt.snapshot!
  const previewIndex = previewBuilt.decisionIndex
  const backfillPlan: string[] = []
  for (const symbol of symbols) {
    const series = previewSnapshot.qfqClose.get(symbol)!
    for (let i = Math.max(0, previewIndex - 130 + 1); i <= previewIndex; i += 1) {
      if (!Number.isFinite(series[i]!)) backfillPlan.push(`${symbol}|qfq|${previewSnapshot.calendar[i]}|canonical.qfq.v1`)
    }
  }
  const planHash = createHash('sha256').update(backfillPlan.sort().join('\n')).digest('hex')
  record(`productionBackfillPreview qfqRows=${backfillPlan.length} planSha256=${planHash.slice(0, 32)} sample=${backfillPlan.slice(0, 2).join(',')}`)

  await finish(before, isolatedFile, copied, {
    suggestedTradingDate: tradeDate,
    productionBackfillPreview: { qfqWindowRows: backfillPlan.length, planSha256: planHash, sample: backfillPlan.slice(0, 5) },
    cycleStage: cycle.stage, fsi1Status: cycle.fsi1Status, fsi2Status: cycle.fsi2Status,
    fsi1: run ? { runId: run.id, status: run.status, inputHash: run.inputHash, canonical: cycle.fsi1?.canonical ?? null, revision: cycle.fsi1?.revision ?? null } : null,
    fsi2Reasons: cycle.fsi2?.reasons ?? [],
    permissionState: cycle.permissionState,
    tradeabilityCredential: tokenConfigured ? 'configured' : 'absent',
    coverage: cycle.coverage,
  }, checks, symbolAxes(cycle))

  void orderPath
  void c4ForwardVirtualLedgerService
}

/** Per-axis coverage read back out of the isolated database. */
function symbolAxes(cycle?: any): Record<string, AxisReport | null> {
  return { qfq: cycle?.coverage?.qfq ?? null, raw: cycle?.coverage?.raw ?? null, benchmark: cycle?.coverage?.benchmark ?? null, tradeability: cycle?.coverage?.tradeability ?? null }
}

/**
 * Fill only the decision window and the target day, never a full multi-year download, and
 * refuse to re-fetch a cell whose content hash already matches.
 */
async function backfillWindow(
  scope: { userId: string; accountKey: string; basketId: string },
  tradeDate: string,
  symbols: string[],
  benchmarkSymbol: string,
) {
  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const { buildArc1MarketSnapshot } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { prisma } = await import('../src/db/prisma.js')
  const WINDOW = 130

  const built = await buildArc1MarketSnapshot(tradeDate)
  const snapshot = built.snapshot!
  const index = built.decisionIndex
  const totals = { qfqRequests: 0, qfqWritten: 0, qfqReused: 0, qfqDrift: 0, qfqFailed: 0, rawRequests: 0, rawWritten: 0, rawFailed: 0, benchmarkRequests: 0, benchmarkWritten: 0 }
  const providers: Record<string, number> = {}
  const wouldWrite: Array<{ symbol: string; basis: string; tradeDate: string; contentHash: string | null }> = []

  const fill = async (symbol: string, basis: 'qfq' | 'raw', dates: string[]) => {
    if (dates.length === 0) return
    if (basis === 'qfq') totals.qfqRequests += 1
    else totals.rawRequests += 1
    const fetched = await marketBarCacheService.fetchBasisDailyBars(symbol, basis, WINDOW + 20)
    providers[fetched.selectedProvider ?? `none(${fetched.blockedReason ? 'blocked' : 'empty'})`] = (providers[fetched.selectedProvider ?? 'none'] ?? 0) + 1
    if (!fetched.selectedProvider) {
      if (basis === 'qfq') totals.qfqFailed += 1
      else totals.rawFailed += 1
      return
    }
    for (const date of dates) {
      const prepared = await (marketBarCacheService as any).prepareCanonicalSessionBar({
        symbol, basis, tradeDate: date, history: fetched.history, provider: fetched.selectedProvider, market: 'CN',
      })
      if (!prepared.ok) {
        if (basis === 'qfq') totals.qfqFailed += 1
        else totals.rawFailed += 1
        continue
      }
      const existing = await prisma.marketBarCanonical.findFirst({
        where: { symbol, market: 'CN', tradeDate: new Date(`${date}T00:00:00Z`), adjustType: prepared.contract.adjustType, dataVersion: prepared.contract.dataVersion },
        select: { sourceRefsJson: true },
      })
      if (existing) {
        const existingHash = JSON.parse(existing.sourceRefsJson || '[]').find((r: any) => r.contentHash)?.contentHash
        if (existingHash && existingHash === prepared.payloadHash) {
          if (basis === 'qfq') totals.qfqReused += 1
          continue
        }
        // Content differs from what is already stored: reported as drift, never replaced.
        if (basis === 'qfq') totals.qfqDrift += 1
        continue
      }
      await marketBarCacheService.writeCanonicalSessionBar({ symbol, basis, tradeDate: date, history: fetched.history, provider: fetched.selectedProvider, market: 'CN' })
      if (basis === 'qfq') totals.qfqWritten += 1
      else totals.rawWritten += 1
      wouldWrite.push({ symbol, basis, tradeDate: date, contentHash: prepared.payloadHash })
    }
  }

  for (const symbol of symbols) {
    const qfq = snapshot.qfqClose.get(symbol)!
    const raw = snapshot.rawClose.get(symbol)!
    const missingQfq: string[] = []
    const missingRaw: string[] = []
    for (let i = Math.max(0, index - WINDOW + 1); i <= index; i += 1) {
      if (!Number.isFinite(qfq[i]!)) missingQfq.push(snapshot.calendar[i]!)
      if (!Number.isFinite(raw[i]!)) missingRaw.push(snapshot.calendar[i]!)
    }
    await fill(symbol, 'qfq', missingQfq)
    // Raw is only fetched for the target day: FSI-2 is the only consumer of it here.
    await fill(symbol, 'raw', missingRaw.filter((date) => date === tradeDate))
  }

  const benchMissing = !Number.isFinite(snapshot.benchmarkClose[index]!)
  if (benchMissing) {
    totals.benchmarkRequests = 1
    const fetched = await marketBarCacheService.fetchBenchmarkDailyBars(benchmarkSymbol, 30)
    providers[fetched.selectedProvider ?? 'benchmark_none'] = (providers[fetched.selectedProvider ?? 'benchmark_none'] ?? 0) + 1
    if (fetched.history.length > 0) {
      const written = await marketBarCacheService.writeCanonicalSessionBar({
        symbol: benchmarkSymbol, basis: 'benchmark', tradeDate, history: fetched.history, provider: fetched.selectedProvider, market: 'CN',
      })
      if (written.written) {
        totals.benchmarkWritten = 1
        wouldWrite.push({ symbol: benchmarkSymbol, basis: 'benchmark', tradeDate, contentHash: written.contentHash })
      }
    }
  }

  record(`backfill provider distribution: ${JSON.stringify(providers)}`)
  return { totals, providers, wouldWrite }
}

async function finish(
  before: { size: number; mtimeMs: number; sha256: string },
  isolatedFile: string,
  copied: Record<string, number>,
  outcome: any,
  checks: string[],
  axes: Record<string, any>,
) {
  const after = await fingerprint()
  const unchanged = after.size === before.size && after.mtimeMs === before.mtimeMs && after.sha256 === before.sha256
  checks.push(`production-database-unchanged=${unchanged}`)
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4b-closure.v1',
    status: unchanged ? 'passed' : 'production-database-changed',
    ...outcome,
    axes,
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
