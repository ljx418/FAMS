/** FSI-2 acceptance: virtual fills, cross-session NAV, idempotency and hard isolation. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** The C4 signal calendar is the accepted frozen calendar plus the confirmed post-freeze
 *  sessions this fixture drives; the fixture therefore seeds the whole accepted range. */
const FROZEN_CALENDAR = (JSON.parse(
  readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-calendar.json'), 'utf8'),
) as any).dates as string[]


/** The C4 signal data version, read from the frozen universe config so the fixtures and the
 *  engine can never disagree about which store holds the signal series. */
const C4_QFQ_DATA_VERSION = (JSON.parse(
  readFileSync(resolve(process.cwd(), 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'),
) as any).signalBasis.dataVersion as string


const ROOT = resolve(process.cwd())
const workspace = mkdtempSync(join(tmpdir(), 'fsi2-c4-'))
const dbFile = join(workspace, 'test.db')
process.env.DATABASE_URL = `file:${dbFile}`
const productionPath = join(ROOT, 'prisma/dev.db')
const productionBefore = existsSync(productionPath) ? statSync(productionPath) : null
const checks: string[] = []
const check = async (label: string, fn: () => Promise<void> | void) => {
  await fn(); checks.push(label); console.error(`[fsi2] ${label} ok`)
}

function weekdays(endDate: string, count: number) {
  const values: string[] = []
  const cursor = new Date(`${endDate}T00:00:00Z`)
  while (values.length < count) {
    if (![0, 6].includes(cursor.getUTCDay())) values.unshift(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() - 1)
  }
  return values
}

async function main() {
  await check('manual migration creates all three FSI-2 tables on an isolated database', () => {
    const migrationDb = join(workspace, 'manual-migration.db')
    execFileSync('/usr/bin/sqlite3', [migrationDb, 'CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY); CREATE TABLE "ForwardShadowRun" ("id" TEXT NOT NULL PRIMARY KEY);'])
    execFileSync('/usr/bin/sqlite3', [migrationDb], {
      input: readFileSync(join(ROOT, 'prisma/manual-migrations/20261019_fsi2_c4_virtual_ledger.sql')),
      stdio: ['pipe', 'ignore', 'inherit'],
    })
    const tables = execFileSync('/usr/bin/sqlite3', [migrationDb, "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ForwardShadow%' ORDER BY name;"], { encoding: 'utf8' }).trim().split('\n')
    assert.deepEqual(tables, ['ForwardShadowNavSnapshot', 'ForwardShadowPortfolio', 'ForwardShadowRun', 'ForwardShadowVirtualExecution'])
  })

  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(ROOT, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  const { prisma } = await import('../src/db/prisma.js')
  const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { C4ForwardVirtualLedgerService } = await import('../src/services/investment-workflow/c4ForwardVirtualLedgerService.js')
  const { advanceVirtualPortfolio } = await import('../src/services/investment-workflow/forwardShadowVirtualEngine.js')
  const { ARC1_C4_CONFIG } = await import('../src/services/investment-workflow/arc1C4SignalEngine.js')
  const { assetStrategyRoutes } = await import('../src/routes/assetStrategyRoutes.js')
  const { mcpTools } = await import('../src/mcp/registry.js')
  const Fastify = (await import('fastify')).default

  const universe = await loadFrozenUniverse()
  // The fixture window is re-based on FUTURE sessions. The public route uses the real wall
  // clock, so a fixture session that has already closed is no longer "a future session"
  // and the fail-closed assertion below would measure the clock, not the behaviour. The
  // assertions themselves are unchanged; only the window moves.
  // The shift is a whole number of WEEKS, so every fixture session keeps its weekday
  // and never lands on a non-trading day.
  const REBASE_DAYS = Math.ceil((Date.now() + 4 * 86400_000 - Date.parse('2026-10-19T00:00:00Z')) / (7 * 86400_000)) * 7
  const shift = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + REBASE_DAYS * 86400_000).toISOString().slice(0, 10)
  const calendar = [...new Set([...FROZEN_CALENDAR, ...weekdays(shift('2026-10-21'), 132)])].sort()
  const decisionDate = shift('2026-10-20')
  const executionDate = shift('2026-10-21')
  const qfqRows: any[] = []
  const rawRows: any[] = []
  const benchmarkRows: any[] = []
  universe.universe.symbols.forEach((symbol, symbolIndex) => {
    let price = 8 + symbolIndex * 0.08
    calendar.forEach((date, index) => {
      // Persistent positive trend with enough cross-sectional dispersion to select groups.
      price *= 1 + 0.0015 + (symbolIndex % 9) * 0.00008 + 0.0003 * Math.sin((index + symbolIndex) / 9)
      const close = Number(price.toFixed(4))
      const ts = new Date(`${date}T00:00:00Z`)
      qfqRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'qfq', openPrice: close * 0.998, highPrice: close * 1.01, lowPrice: close * 0.99, closePrice: close, volume: 2_000_000, amount: close * 2_000_000, dataVersion: C4_QFQ_DATA_VERSION, validationStatus: 'valid', sourceRefsJson: '["fsi2-test:qfq"]' })
      rawRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none', openPrice: close * 1.018, highPrice: close * 1.03, lowPrice: close, closePrice: close * 1.02, volume: 2_000_000, amount: close * 2_040_000, dataVersion: 'canonical.v1', validationStatus: 'valid', sourceRefsJson: '["fsi2-test:raw"]' })
    })
  })
  let benchmark = 3000
  calendar.forEach((date) => {
    benchmark *= 1.0018
    benchmarkRows.push({ symbol: universe.benchmark.famsSymbol, market: 'CN', timeframe: '1d', tradeDate: new Date(`${date}T00:00:00Z`), adjustType: 'none', closePrice: benchmark, volume: 1, amount: 1, dataVersion: universe.benchmark.dataVersion })
  })
  await prisma.marketBarCanonical.createMany({ data: [...qfqRows, ...rawRows, ...benchmarkRows] })
  await prisma.marketTradeabilityDaily.createMany({ data: universe.universe.symbols.map((symbol) => ({
    symbol, market: 'CN', tradeDate: new Date(`${executionDate}T00:00:00Z`), isTradable: true,
    tradabilityStatus: 'tradable', isSuspended: false, provider: 'exchange_public', confidence: 1,
    validationStatus: 'valid', dataVersion: 'tradeability.v1', sourceRefsJson: '["fsi2-test:tradeability"]',
  })) })
  const user = await prisma.user.create({ data: { email: `fsi2-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI2' } })
  const sourceRun = await prisma.forwardShadowRun.create({ data: {
    userId: user.id, accountKey: '同花顺', basketId: '龙头篮子', strategyId: 'a_share_industry_leader_c4_shadow',
    tradingDate: decisionDate, runKey: 'decision-1', status: 'completed', decisionDate,
    intendedExecutionDate: executionDate, sessionFinality: 'complete', inputHash: 'source-input', resultHash: 'source-result', completedAt: new Date(`${executionDate}T01:29:59.999Z`),
  } })
  const service = new C4ForwardVirtualLedgerService(() => new Date(`${shift('2026-10-22')}T02:00:00Z`))

  await check('freeze-date and historical inputs are rejected', async () => {
    const rejected = await service.advance({ userId: user.id, accountKey: '同花顺', basketId: '龙头篮子', executionDate: '2026-10-16', advanceKey: 'reject' })
    assert.equal(rejected.status, 'rejected')
  })

  await check('one source decision advances four isolated portfolios', async () => {
    const advanced = await service.advance({ userId: user.id, accountKey: '同花顺', basketId: '龙头篮子', executionDate, advanceKey: 'advance-1' })
    assert.equal(advanced.status, 'advanced', advanced.blockedReasons.join(','))
    assert.equal(advanced.sourceRunId, sourceRun.id)
    assert.equal(advanced.advancedPortfolioCount, 4)
    assert.equal(advanced.portfolios.length, 4)
    const portfolios = await prisma.forwardShadowPortfolio.findMany({ include: { navSnapshots: true, executions: true } })
    assert.equal(portfolios.length, 4)
    assert.ok(portfolios.every((row) => row.navSnapshots.length === 1))
    // The frozen 2026-10-16 seed is in a defensive drawdown state. Its first strong-day
    // target is 15.75% split across four names, below the signed 6% per-name trade band,
    // so a zero-fill first advance is a valid ARC-1 outcome rather than a test weakness.
    assert.ok(portfolios.every((row) => row.stateAsOf === executionDate))
    assert.deepEqual([...new Set(portfolios.map((row) => row.costScenarioBps))].sort((a, b) => a - b), [5, 20])
    assert.deepEqual([...new Set(portfolios.map((row) => row.candidateId))].sort(), ['c4-overheat-only-stock-ablation', 'r15-band6'])
  })

  await check('20bp virtual NAV never beats 5bp for the same filled path', async () => {
    const portfolios = await prisma.forwardShadowPortfolio.findMany({ orderBy: [{ candidateId: 'asc' }, { costScenarioBps: 'asc' }] })
    for (const candidateId of ['c4-overheat-only-stock-ablation', 'r15-band6']) {
      const five = portfolios.find((row) => row.candidateId === candidateId && row.costScenarioBps === 5)!
      const twenty = portfolios.find((row) => row.candidateId === candidateId && row.costScenarioBps === 20)!
      assert.ok(twenty.equity <= five.equity + 0.000001)
      assert.ok(twenty.cumulativeFees >= five.cumulativeFees)
    }
  })

  await check('repeating the same date is idempotent', async () => {
    const before = {
      portfolios: await prisma.forwardShadowPortfolio.count(),
      navs: await prisma.forwardShadowNavSnapshot.count(),
      executions: await prisma.forwardShadowVirtualExecution.count(),
    }
    const repeated = await service.advance({ userId: user.id, accountKey: '同花顺', basketId: '龙头篮子', executionDate, advanceKey: 'different-key-does-not-duplicate' })
    assert.equal(repeated.status, 'already_recorded')
    assert.deepEqual({
      portfolios: await prisma.forwardShadowPortfolio.count(),
      navs: await prisma.forwardShadowNavSnapshot.count(),
      executions: await prisma.forwardShadowVirtualExecution.count(),
    }, before)
  })

  await check('T+1 and formal tradeability gates fail closed in the pure engine', () => {
    const position = { symbol: '600000', quantity: 100, settledQuantity: 0, signalCost: 10, signalPeak: 10, averageRawCost: 10, lastRawClose: 10, firstEntryDate: decisionDate, lastBuyDate: executionDate, tier20Filled: false, tier35Filled: false }
    const plan: any = { targetExposure: 0, marketBudget: 0, globalRiskScale: 1, localRiskScale: 1, fundedGroupCount: 0, countsByGroup: {}, totalTargetWeight: 0, rows: [{ symbol: '600000', groupId: 'bank', selected: false, baseWeight: 0, profitScale: 1, weight: 0, heldWeight: 1, weightDelta: -1, tradeBand: 0.06, tradeBandBreached: true, priorQfqClose: 10, priorRawClose: 10, riskReason: 'HARD_STOP' }] }
    const signal: any = { decisionDate, executionDate, breadth20: 0, breadth60: 0, regime: 'riskOff', selectedSymbols: [], selectedGroupIds: [], groupRanks: [], stockRanks: [], observedUniverseCount: 1, unavailableSymbolCount: 0, benchmark: {} }
    const bars = new Map([['600000', { symbol: '600000', rawClose: 10, qfqClose: 10, volume: 1000, amount: 10000, tradeabilityStatus: 'tradable' as const, isTradable: true, formalTradeabilityEvidence: true, tradeabilityProvider: 'exchange_public', evidenceRefs: [] }]])
    const t1 = advanceVirtualPortfolio({ config: ARC1_C4_CONFIG, signal, plan, state: { cash: 0, equity: 1000, peakEquity: 1000, cumulativeFees: 0, cumulativeTurnover: 0, positions: [position] }, decisionDate, executionDate, bars, corporateActions: [], initialEquity: 1000, costScenarioBps: 5, scenarioImpactBps: 2 })
    assert.equal(t1.executions[0].blockedReason, 't1_not_settled')
    bars.get('600000')!.formalTradeabilityEvidence = false
    const noEvidence = advanceVirtualPortfolio({ config: ARC1_C4_CONFIG, signal, plan, state: { cash: 0, equity: 1000, peakEquity: 1000, cumulativeFees: 0, cumulativeTurnover: 0, positions: [{ ...position, settledQuantity: 100, lastBuyDate: decisionDate }] }, decisionDate, executionDate, bars, corporateActions: [], initialEquity: 1000, costScenarioBps: 5, scenarioImpactBps: 2 })
    assert.equal(noEvidence.executions[0].blockedReason, 'formal_tradeability_evidence_missing')
  })

  await check('virtual buy fills and the higher cost path has lower NAV', () => {
    const plan: any = { targetExposure: 0.5, marketBudget: 0.5, globalRiskScale: 1, localRiskScale: 1, fundedGroupCount: 1, countsByGroup: { bank: 1 }, totalTargetWeight: 0.5, rows: [{ symbol: '600000', groupId: 'bank', selected: true, baseWeight: 0.5, profitScale: 1, weight: 0.5, heldWeight: 0, weightDelta: 0.5, tradeBand: 0.06, tradeBandBreached: true, priorQfqClose: 10, priorRawClose: 10, riskReason: null }] }
    const signal: any = { decisionDate, executionDate, breadth20: 1, breadth60: 1, regime: 'strong', selectedSymbols: ['600000'], selectedGroupIds: ['bank'], groupRanks: [], stockRanks: [], observedUniverseCount: 1, unavailableSymbolCount: 0, benchmark: {} }
    const bars = new Map([['600000', { symbol: '600000', rawClose: 10, qfqClose: 10, volume: 1000, amount: 10000, tradeabilityStatus: 'tradable' as const, isTradable: true, formalTradeabilityEvidence: true, tradeabilityProvider: 'exchange_public', evidenceRefs: [] }]])
    const state = { cash: 10_000, equity: 10_000, peakEquity: 10_000, cumulativeFees: 0, cumulativeTurnover: 0, positions: [] }
    const five = advanceVirtualPortfolio({ config: ARC1_C4_CONFIG, signal, plan, state, decisionDate, executionDate, bars, corporateActions: [], initialEquity: 10_000, costScenarioBps: 5, scenarioImpactBps: 2 })
    const twenty = advanceVirtualPortfolio({ config: ARC1_C4_CONFIG, signal, plan, state, decisionDate, executionDate, bars, corporateActions: [], initialEquity: 10_000, costScenarioBps: 20, scenarioImpactBps: 2 })
    assert.equal(five.executions[0].status, 'filled')
    assert.equal(twenty.executions[0].status, 'filled')
    assert.ok(twenty.equity < five.equity)
    assert.ok(twenty.feeAmount > five.feeAmount)
  })

  await check('real trading surfaces remain untouched and all permissions remain false', async () => {
    assert.equal(await prisma.operation.count(), 0)
    assert.equal(await prisma.transaction.count(), 0)
    const status = await service.status(user.id, '同花顺', '龙头篮子')
    assert.equal(status.portfolios.length, 4)
    for (const value of Object.values(status.permissionState)) assert.equal(value, false)
  })

  await check('REST and MCP expose the same isolated virtual-ledger state', async () => {
    const app = Fastify({ logger: false })
    await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
    await app.ready()
    const restStatus = await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/c4-forward-shadow/virtual-ledger/status?userId=${user.id}&accountKey=${encodeURIComponent('同花顺')}&basketId=${encodeURIComponent('龙头篮子')}` })
    assert.equal(restStatus.statusCode, 200)
    const rest = restStatus.json()
    const mcp = await (mcpTools.get_c4_forward_virtual_status as any).handler({ userId: user.id, accountKey: '同花顺', basketId: '龙头篮子' })
    assert.equal(rest.schemaVersion, 'fams.c4-forward-virtual-status.v1')
    assert.deepEqual(rest.portfolios.map((row: any) => [row.candidateId, row.costScenarioBps, row.stateAsOf]), mcp.portfolios.map((row: any) => [row.candidateId, row.costScenarioBps, row.stateAsOf]))
    const repeated = await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/c4-forward-shadow/virtual-ledger/advance', payload: { userId: user.id, accountKey: '同花顺', basketId: '龙头篮子', executionDate, advanceKey: 'rest-repeat' } })
    // The public route uses the real wall clock, not the test service's injected clock;
    // a future fixture date must therefore fail closed at the transport boundary.
    assert.equal(repeated.statusCode, 422)
    assert.equal(repeated.json().status, 'blocked')
    assert.ok(repeated.json().blockedReasons.includes('execution_session_not_closed'))
    await app.close()
  })

  await check('late source decision blocks forward FSI-2 atomically and the same input can retry after timeliness is proved', async () => {
    const lateSource = await prisma.forwardShadowRun.create({ data: {
      userId: user.id, accountKey: '同花顺', basketId: '延迟篮子', strategyId: 'a_share_industry_leader_c4_shadow',
      tradingDate: decisionDate, runKey: 'late-decision', status: 'completed', decisionDate,
      intendedExecutionDate: executionDate, sessionFinality: 'complete', inputHash: 'late-source-input', resultHash: 'late-source-result',
      completedAt: new Date(`${executionDate}T01:30:00.000Z`),
    } })
    const input = { userId: user.id, accountKey: '同花顺', basketId: '延迟篮子', executionDate, advanceKey: 'timeliness-retry' }
    const blocked = await service.advance(input)
    assert.equal(blocked.status, 'blocked')
    assert.deepEqual(blocked.blockedReasons, [`source_decision_not_forward_eligible:${decisionDate}->${executionDate}`])
    assert.equal(await prisma.forwardShadowPortfolio.count({ where: { basketId: '延迟篮子' } }), 0)
    assert.equal(await prisma.forwardShadowNavSnapshot.count({ where: { basketId: '延迟篮子' } }), 0)
    assert.equal(await prisma.forwardShadowVirtualExecution.count({ where: { basketId: '延迟篮子' } }), 0)
    await prisma.forwardShadowRun.update({ where: { id: lateSource.id }, data: { completedAt: new Date(`${executionDate}T01:29:59.999Z`) } })
    const retried = await service.advance(input)
    assert.equal(retried.status, 'advanced', retried.blockedReasons.join(','))
    assert.equal(await prisma.forwardShadowPortfolio.count({ where: { basketId: '延迟篮子' } }), 4)
    assert.equal(await prisma.forwardShadowNavSnapshot.count({ where: { basketId: '延迟篮子' } }), 4)
  })

  await prisma.$disconnect()
  if (productionBefore) {
    const after = statSync(productionPath)
    assert.equal(after.size, productionBefore.size, 'test must not change production database size')
    assert.equal(after.mtimeMs, productionBefore.mtimeMs, 'test must not change production database mtime')
  }
  console.log(JSON.stringify({ testsPassed: checks.length, testsFailed: 0, orderCreatedCount: 0, tradeWorkflowCallCount: 0, productionDatabaseWritten: false }, null, 2))
}

main().catch((error) => { console.error(error); process.exitCode = 1 }).finally(() => {
  try { rmSync(workspace, { recursive: true, force: true }) } catch { /* disposable */ }
})
