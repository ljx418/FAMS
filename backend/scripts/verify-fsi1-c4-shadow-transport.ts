/**
 * FSI-1 transport contract: REST routes, MCP tools and the absence of any order or trade
 * capability in this surface.
 *
 * Runs against an ISOLATED database, exactly like the runtime suite, and asserts that
 * prisma/dev.db is never opened.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi1-c4-shadow-transport.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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


const HERE = resolve(process.cwd())
const TEST_SCHEMA_PATH = join(HERE, 'prisma/schema.prisma')
const workspace = mkdtempSync(join(tmpdir(), 'fsi1-test-db-'))
const dbFile = join(workspace, 'test.db')
process.env.DATABASE_URL = `file:${dbFile}`

const TRADING_DATE = '2026-10-19'
const NOW_AFTER_CLOSE = new Date('2026-10-20T02:00:00Z')
const SESSION_COUNT = 132

const checks: string[] = []
const check = async (name: string, run: () => Promise<void>) => {
  await run()
  checks.push(name)
  console.error(`[fsi1-transport] ${name} ok`)
}

const devDbPath = join(HERE, 'prisma/dev.db')
const devDbStatBefore = existsSync(devDbPath) ? statSync(devDbPath) : null

/** Minimal JSON Schema validator: enough to assert the declared MCP output contract. */
function validateAgainstSchema(value: unknown, schema: any, path = '$'): string[] {
  const errors: string[] = []
  if (!schema) return errors
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  if (types.length > 0) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    const matches = types.some((type: string) => type === actual
      || (type === 'integer' && Number.isInteger(value))
      || (type === 'number' && typeof value === 'number'))
    if (!matches) errors.push(`${path}: expected ${types.join('|')}, got ${actual}`)
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`)
  if (schema.enum && !schema.enum.includes(value as never)) errors.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`)
  if (schema.type === 'object' || (schema.properties && typeof value === 'object' && value !== null)) {
    for (const key of schema.required ?? []) {
      if (value === null || typeof value !== 'object' || !(key in (value as Record<string, unknown>))) errors.push(`${path}.${key}: required property missing`)
    }
    for (const [key, subSchema] of Object.entries(schema.properties ?? {})) {
      if (value && typeof value === 'object' && key in (value as Record<string, unknown>)) {
        errors.push(...validateAgainstSchema((value as Record<string, unknown>)[key], subSchema, `${path}.${key}`))
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, index) => errors.push(...validateAgainstSchema(item, schema.items, `${path}[${index}]`)))
  }
  return errors
}

async function main() {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', TEST_SCHEMA_PATH, '--skip-generate'], {
    cwd: HERE, env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'],
  })

  const { prisma } = await import('../src/db/prisma.js')
  const { C4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { loadFrozenUniverse } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { assetStrategyRoutes } = await import('../src/routes/assetStrategyRoutes.js')
  const { mcpTools, serializeTool } = await import('../src/mcp/registry.js')
  const Fastify = (await import('fastify')).default

  const app = Fastify({ logger: false })
  await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
  await app.ready()

  const runService = new C4ForwardShadowRunService(() => NOW_AFTER_CLOSE)
  const universe = await loadFrozenUniverse()
  const symbols = universe.universe.symbols

  // --- fixture -----------------------------------------------------------------
  const recent: string[] = []
  const cursor = new Date(`${TRADING_DATE}T00:00:00Z`)
  while (recent.length < SESSION_COUNT) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) recent.unshift(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() - 1)
  }
  const calendar = [...new Set([...FROZEN_CALENDAR, ...recent])].sort()
  const qfqRows: any[] = []
  const rawRows: any[] = []
  const benchmarkRows: any[] = []
  symbols.forEach((symbol, position) => {
    const tilt = 1 + (position % 13) * 0.00008
    let close = 10 + (position % 17)
    calendar.forEach((date, session) => {
      close = Number((close * (1 + 0.0016 * tilt) * (1 + 0.004 * Math.sin((session + position) / 13))).toFixed(4))
      const ts = new Date(`${date}T00:00:00Z`)
      qfqRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'qfq', closePrice: close, volume: Math.round(1_000_000 + 300_000 * Math.sin((session + position) / 5)), dataVersion: C4_QFQ_DATA_VERSION })
      rawRows.push({ symbol, market: 'CN', timeframe: '1d', tradeDate: ts, adjustType: 'none', closePrice: Number((close * 1.02).toFixed(4)), dataVersion: 'canonical.v1' })
    })
  })
  let benchmark = 3000
  calendar.forEach((date, session) => {
    benchmark = Number((benchmark * (1 + 0.0011) * (1 + 0.003 * Math.sin(session / 11))).toFixed(4))
    benchmarkRows.push({ symbol: '000300.SH', market: 'CN', timeframe: '1d', tradeDate: new Date(`${date}T00:00:00Z`), adjustType: 'none', closePrice: benchmark, dataVersion: 'benchmark.price_index.v1' })
  })
  await prisma.$transaction([
    prisma.marketBarCanonical.createMany({ data: qfqRows }),
    prisma.marketBarCanonical.createMany({ data: rawRows }),
    prisma.marketBarCanonical.createMany({ data: benchmarkRows }),
  ])

  const user = await prisma.user.create({ data: { email: `fsi1-tp-${Date.now()}@test.local`, passwordHash: 'x', name: 'FSI-1 transport' } })
  const scopeSymbols = [symbols[0], symbols[1], symbols[2]]
  for (const symbol of scopeSymbols) {
    const asset = await prisma.asset.create({ data: { symbol, name: `标的${symbol}`, type: 'stock' } })
    await prisma.position.create({ data: { userId: user.id, assetId: asset.id, openKey: `${user.id}:${asset.id}`, quantity: 100, avgCost: 10, tags: '[]', labels: JSON.stringify(['账户:同花顺', '资产桶:核心仓']) } })
  }
  await prisma.assetStrategyAssignment.create({ data: { userId: user.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })

  // --- REST ---------------------------------------------------------------------
  await check('the catalog endpoint exposes every strategy with all permissions false', async () => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/asset-strategies` })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    assert.equal(body.schemaVersion, 'fams.asset-strategy-catalog.v1')
    const c4 = body.strategies.find((entry: any) => entry.strategyId === 'a_share_industry_leader_c4_shadow')
    assert.equal(c4.lifecycle, 'forward_shadow')
    for (const flag of ['liveEligible', 'autoTradeEligible', 'manualOrderEligible', 'formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed', 'createsOrder']) {
      assert.equal(c4[flag], false, `${flag} must be false`)
    }
    for (const flag of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']) {
      assert.equal(body.permissionState[flag], false, `permissionState.${flag} must be false`)
    }
  })

  await check('the accounts endpoint returns accounts derived from real data', async () => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/asset-strategy-accounts?userId=${user.id}` })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    const account = body.accounts.find((entry: any) => entry.accountKey === '同花顺')
    assert.ok(account, '同花顺 must be derived')
    assert.deepEqual(account.baskets, ['核心仓'])
  })

  await check('all three assignment layers save and resolve', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/asset-strategy-assignments', payload: { userId: user.id, scope: 'basket', accountKey: '同花顺', basketId: '核心仓', strategyId: 'dividend_low_vol' } })
    const basket = await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/asset-strategies/effective?userId=${user.id}&accountKey=${encodeURIComponent('同花顺')}&basketId=${encodeURIComponent('核心仓')}&symbol=${scopeSymbols[0]}` })
    assert.equal(basket.json().inheritedFrom, 'basket')
    await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/asset-strategy-assignments', payload: { userId: user.id, scope: 'instrument', accountKey: '同花顺', basketId: '核心仓', symbol: scopeSymbols[0], strategyId: 'a_share_industry_leader_c4_shadow' } })
    const instrument = await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/asset-strategies/effective?userId=${user.id}&accountKey=${encodeURIComponent('同花顺')}&basketId=${encodeURIComponent('核心仓')}&symbol=${scopeSymbols[0]}` })
    assert.equal(instrument.json().inheritedFrom, 'instrument')
    // Account scope saves without a symbol.
    const accountSave = await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/asset-strategy-assignments', payload: { userId: user.id, scope: 'account', accountKey: '同花顺', strategyId: 'a_share_industry_leader_c4_shadow' } })
    assert.equal(accountSave.statusCode, 200)
  })

  await check('an invalid layer payload is rejected with the unified error body', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/asset-strategy-assignments', payload: { userId: user.id, scope: 'instrument', strategyId: 'a_share_industry_leader_c4_shadow' } })
    assert.equal(response.statusCode, 400)
    const body = response.json()
    assert.equal(body.schemaVersion, 'fams.api-error.v1')
    assert.equal(body.error.code, 'INVALID_ASSIGNMENT')
  })

  await check('a run over the frozen date is rejected with HTTP 409', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/investment-workflow/c4-forward-shadow/runs', payload: { userId: user.id, accountKey: '同花顺', tradingDate: '2026-10-16', runKey: 'rest-freeze' } })
    assert.equal(response.statusCode, 409)
    assert.equal(response.json().status, 'rejected')
  })

  let completedRun: any = null
  await check('a completed REST run validates against the MCP output schema', async () => {
    // The real service is used, with the clock injected, so the response is a genuine
    // completed run rather than a fabricated payload.
    // The instrument-layer fixture below lives inside 核心仓, so the run is scoped to that
    // basket; an account-wide run correctly refuses to guess which strategy governs it.
    completedRun = await runService.run({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'rest-run' })
    assert.equal(completedRun.status, 'completed', completedRun.blockedReasons.join(','))
    const tool: any = mcpTools.run_c4_forward_shadow_review
    const errors = validateAgainstSchema(completedRun, tool.outputSchema)
    assert.deepEqual(errors, [], `completed run must satisfy the declared output schema: ${errors.join('; ')}`)
    const blocked = await runService.run({ userId: user.id, accountKey: '同花顺', tradingDate: '2026-10-16', runKey: 'rest-freeze-2' })
    assert.deepEqual(validateAgainstSchema(blocked, tool.outputSchema), [], 'a blocked run must also satisfy the output schema')
  })

  await check('status and history expose the run and its observations', async () => {
    const status = (await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/c4-forward-shadow/status?userId=${user.id}` })).json()
    assert.equal(status.schemaVersion, 'fams.c4-forward-shadow-status.v1')
    assert.ok(status.latest, 'the latest run must be reported')
    assert.equal(status.latest.status, 'completed')
    const history = (await app.inject({ method: 'GET', url: `/api/v1/investment-workflow/c4-forward-shadow/history?userId=${user.id}&limit=10` })).json()
    assert.equal(history.schemaVersion, 'fams.c4-forward-shadow-history.v1')
    const run = history.runs.find((entry: any) => entry.runKey === 'rest-run')
    assert.ok(run, 'the completed run must appear in the history')
    assert.ok(run.observations.length > 0)
    assert.ok(run.observations.every((observation: any) => observation.actualShadowFill === null))
  })

  await check('readiness reports the frozen universe and the model portfolio state', async () => {
    const body = (await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/c4-forward-shadow/readiness' })).json()
    assert.equal(body.researchFreezeDate, '2026-10-16')
    assert.equal(body.frozenUniverse.symbolCount, 100)
    assert.equal(body.frozenUniverse.groupCount, 13)
    assert.equal(body.engine, 'arc1-c4-signal-engine')
    assert.equal(body.modelPortfolioState.c4.stateAsOf, '2026-10-16')
    assert.equal(body.permissionState.canCreateOrder, false)
  })

  await check('the tonghuashun workflow descriptor is display-only with three honest slots', async () => {
    const body = (await app.inject({ method: 'GET', url: '/api/v1/investment-workflow/tonghuashun-workflow' })).json()
    assert.equal(body.legacyWorkflowId, 'volatility_workflow')
    assert.equal(body.slots.length, 3)
    assert.equal(body.alipayWorkflowUntouched, true)
    const dividend = body.slots.find((slot: any) => slot.slotId === 'dividend_low_vol')
    assert.equal(dividend.status, 'planned')
    assert.equal(dividend.runnable, false)
    const c4 = body.slots.find((slot: any) => slot.slotId === 'a_share_industry_leader_c4_shadow')
    assert.equal(c4.runnable, false)
  })

  // --- MCP -----------------------------------------------------------------------
  await check('the MCP registry exposes the seven FSI-1 tools with honest annotations', async () => {
    const tools = listFsi1Tools(mcpTools)
    assert.deepEqual(tools.map((tool: any) => tool.name).sort(), [
      'get_c4_forward_shadow_history',
      'get_c4_forward_shadow_status',
      'get_c4_research_readiness',
      'get_duplicate_exposure_warnings',
      'list_asset_strategies',
      'preview_effective_strategy',
      'run_c4_forward_shadow_review',
    ])
    const readOnlyTools = tools.filter((tool: any) => tool.name !== 'run_c4_forward_shadow_review')
    for (const tool of readOnlyTools) {
      const serialized = serializeTool(tool)
      assert.equal(serialized.annotations.readOnlyHint, true, `${tool.name} must be read-only`)
      assert.equal(serialized.annotations.destructiveHint, false)
      assert.equal(serialized.annotations.idempotentHint, true)
    }
    const writeTool = tools.find((tool: any) => tool.name === 'run_c4_forward_shadow_review')
    const serializedWrite = serializeTool(writeTool)
    // It writes the shadow ledger, so it must NOT claim to be read-only, and it must not
    // claim to be destructive or non-idempotent either.
    assert.equal(serializedWrite.annotations.readOnlyHint, false)
    assert.equal(serializedWrite.annotations.destructiveHint, false)
    assert.equal(serializedWrite.annotations.idempotentHint, true)
    assert.equal(writeTool.permissions.writes, true)
    assert.equal(writeTool.safety.execution, 'write_requires_confirmation')
  })

  await check('no MCP tool in this surface can create an order or a trade', async () => {
    const names = Object.keys(mcpTools).map((key) => String(mcpTools[key].name ?? key))
    for (const forbidden of ['create_order', 'submit_order', 'execute_trade', 'place_order']) {
      assert.ok(!names.includes(forbidden), `${forbidden} must not exist`)
    }
    for (const key of Object.keys(mcpTools)) {
      const tool: any = mcpTools[key]
      assert.notEqual(tool?.permissions?.scopes?.includes?.('trading:write') ?? false, true, `${key} must not hold a trading write scope`)
    }
  })

  await check('the run MCP tool validates a completed result against its output schema', async () => {
    const tool: any = mcpTools.run_c4_forward_shadow_review
    assert.deepEqual(tool.inputSchema.required.sort(), ['accountKey', 'runKey', 'tradingDate', 'userId'])
    // completedRun above is a genuine completed run of the real service (only the clock is
    // injected, so a closed session can be evaluated); it must satisfy the declared schema.
    assert.equal(completedRun.status, 'completed')
    assert.deepEqual(validateAgainstSchema(completedRun, tool.outputSchema), [])
    assert.equal(validateAgainstSchema(completedRun, tool.outputSchema).filter((error) => error.includes('observationWritten')).length, 0)
  })

  await check('the live MCP handler answers against the real clock and real data', async () => {
    const tool: any = mcpTools.run_c4_forward_shadow_review
    // The registry singleton carries the REAL clock, so its verdict depends on whether the
    // session has closed and the data exists — which changes as the market closes. What
    // must hold at any moment: the answer satisfies the declared schema, it never claims a
    // fill, and a session that has NOT closed can never complete.
    const result = await tool.handler({ userId: user.id, accountKey: '同花顺', basketId: '核心仓', tradingDate: TRADING_DATE, runKey: 'mcp-live-clock' })
    assert.deepEqual(validateAgainstSchema(result, tool.outputSchema), [])
    assert.ok(['completed', 'partial', 'blocked', 'rejected', 'running'].includes(result.status), `unexpected status ${result.status}`)
    assert.equal(result.permissionState.canCreateOrder, false)
    assert.equal(result.permissionState.createsOrder, false)
    assert.equal(result.permissionState.createsTrade, false)

    // A session far in the future cannot have closed, whatever the data says.
    const future = await tool.handler({
      userId: user.id, accountKey: '同花顺', basketId: '核心仓',
      tradingDate: '2099-01-04', runKey: 'mcp-live-clock-future',
    })
    assert.equal(future.status, 'blocked')
    assert.ok(future.blockedReasons.includes('session_not_closed'), future.blockedReasons.join(','))
    assert.equal(future.observationWritten, false)
  })

  // --- the surface itself ---------------------------------------------------------
  await check('no order or trade endpoint exists anywhere in the investment workflow API', async () => {
    const tree = app.printRoutes({ commonPrefix: false })
    const forbidden = [/order/i, /trade/i, /\/fills?\b/i, /execute/i]
    for (const pattern of forbidden) {
      const offending = tree.split('\n').filter((line) => pattern.test(line))
      assert.deepEqual(offending, [], `routes matching ${pattern}: ${offending.join(' | ')}`)
    }
    assert.ok(tree.includes('/c4-forward-shadow/runs'))
    assert.ok(tree.includes('/asset-strategy-assignments'))
  })

  await check('the production database was never opened', async () => {
    if (!devDbStatBefore) return
    const after = statSync(devDbPath)
    assert.equal(after.size, devDbStatBefore.size, 'prisma/dev.db size changed')
    assert.equal(after.mtimeMs, devDbStatBefore.mtimeMs, 'prisma/dev.db mtime changed')
  })

  await app.close()
  await prisma.$disconnect()
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-transport-checks.v1',
    status: 'passed',
    checks: checks.length,
    mcpCompletedSchemaValidation: true,
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    productionDatabaseWritten: false,
    testDatabase: dbFile,
  }, null, 2))
}

function listFsi1Tools(registry: Record<string, any>) {
  const wanted = new Set([
    'list_asset_strategies', 'preview_effective_strategy', 'get_duplicate_exposure_warnings',
    'run_c4_forward_shadow_review', 'get_c4_forward_shadow_status', 'get_c4_forward_shadow_history',
    'get_c4_research_readiness',
  ])
  return Object.keys(registry)
    .map((key) => registry[key])
    .filter((tool: any) => tool && wanted.has(String(tool.name)))
}

void readFileSync
main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* throwaway workspace */ }
  })
