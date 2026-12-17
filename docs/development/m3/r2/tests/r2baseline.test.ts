import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
import Fastify from 'fastify'
import type { AccountRepository } from '../src/platform/account-context/repository.js'
import type { PlatformRun } from '../src/services/investment-workflow/twoStrategyApplicationService.js'

// Run each tree in a fresh test process. Cold = first invocation, not OS cache eviction.
const tree = process.env.R2_TREE ?? 'N'
assert.ok(tree === 'N' || tree === 'C')
const root = new URL('../../../' + tree + '/backend/src/', import.meta.url)
const load = (path: string) => import(new URL(path + '.ts', root).href)
const account = 'platform/account-context/'
const owner = 'synthetic-owner'
const at = '2026-01-01T00:00:00.000Z'
const digest = 'a'.repeat(64)
const token = 'synthetic-only'
// Keep the real operation route, getOperation query and DTO. No upstream workers
// or Prisma initialization are permitted in the operation module graph.
async function operationRoutes() {
  const route = new URL('routes/operation.ts', root).href
  const service = new URL('services/operation/operationService.ts', root).href
  const boundary = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== route && context.parentURL !== service) return next(specifier, context)
      if (specifier === '../services/operation/operationService.js') return { shortCircuit: true, url: service }
      if (specifier.endsWith('/startupRecovery.js')) {
        return { shortCircuit: true, url: new URL('startupRecovery.ts', root).href }
      }
      if (context.parentURL === service && specifier === './operationLease.js') {
        return { shortCircuit: true, url: new URL('./operationLease.ts', service).href }
      }
      if (!specifier.startsWith('.')) {
        assert.ok(['crypto', 'node:child_process', 'node:fs/promises', 'node:path'].includes(specifier))
        return next(specifier, context)
      }
      const name = specifier.split('/').pop()!.replace(/\.js$/, '')
      assert.match(name, /^[a-zA-Z]+$/)
      const source = name === 'prisma' ? `
        export const prisma = { operation: { async findFirst({where}) {
          if (where.id !== 'task-r2' || (where.userId && where.userId !== 'synthetic-owner')) return null
          return { id: where.id, userId: 'synthetic-owner', status: 'running', type: 'refresh_prices',
            createdBy: 'fixture', requestedAt: new Date(0), progressPct: 42, tasks: [],
            inputJson: '{}', resultJson: '{}', errorJson: '{}', artifactRefsJson: '[]' }
        } } }` : 'export const ' + (name === 'user' ? 'ensureUser' : name) + ' = undefined'
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return (await import(route)).operationRoutes }
  finally { boundary.deregister() }
}
const channels = ['alipay', 'tonghuashun'] as const
const principal = { principalId: owner, accountIds: new Set<string>(channels), scopes: new Set(['platform:read']) }
const intake = (id: string) => ({
  accountId: id, accountGroup: id, currency: 'CNY', sourceKind: 'excel',
  sourceRef: 'synthetic', sourceSha256: digest, asOf: at, rows: [
    { section: 'holdings', sheet: 'fixture', rowIndex: 1, fields: {
      holdingId: 'fixture-h', symbol: 'SYN', market: 'SSE', quantity: '10', sellableQuantity: '10', frozenQuantity: '0', costAmount: '20',
    } },
    { section: 'cash', sheet: 'fixture', rowIndex: 2, fields: { availableAmount: '50', frozenAmount: '0', inTransitAmount: '0' } },
  ],
})

test('R2 synthetic platform surface ' + tree, async t => {
  const { registerPlatformWorkflow }: typeof import('../src/routes/platformWorkflow.js') = await load('routes/platformWorkflow')
  const { TwoStrategyApplicationService }: typeof import('../src/services/investment-workflow/twoStrategyApplicationService.js') =
    await load('services/investment-workflow/twoStrategyApplicationService')
  const { emptyContext } = await load(account + 'repository')
  const { snapshotSchema, hash } = await load(account + 'contracts')
  const { prepareFactsIntake } = await load(account + 'intake')
  const { buildReadDTO } = await load('platform/strategy-release/readiness')
  const clock = () => new Date(at)
  const contexts = new Map<string, ReturnType<typeof emptyContext>>()
  const runs = new Map<string, PlatformRun>()
  for (const id of channels) {
    const snapshot = snapshotSchema.parse(prepareFactsIntake(emptyContext(), owner, intake(id), clock()).snapshotDraft)
    const ctx = { ...emptyContext(), snapshotVersion: 1, revision: 1, snapshot }
    contexts.set(id, ctx)
    runs.set(id, {
      id: 'run-' + id, operationId: 'op-' + id, status: 'succeeded', contextHash: hash(ctx),
      strategyKey: 'permanent_portfolio', createdAt: at, completedAt: at, expiresAt: null,
      progress: { phase: 'done', completedUnits: 1, totalUnits: 1 }, blockers: [], advice: null, planningIdentity: null,
    })
  }
  // No SQL client, write methods, configuration, scheduler or socket listener.
  const repository = {
    async read(user: string, id: string) {
      assert.equal(user, owner)
      assert.ok(contexts.has(id))
      return structuredClone(contexts.get(id))
    },
    async entities(user: string, id: string, kind: string) {
      assert.equal(user, owner)
      assert.equal(kind, 'run')
      return structuredClone([runs.get(id)])
    },
    async entity(user: string, id: string, kind: string, key: string) {
      const [run] = await this.entities(user, id, kind)
      return run?.id === key ? run : null
    },
  }
  async function boot() {
    const app = Fastify({ logger: false })
    const service = new TwoStrategyApplicationService(repository as unknown as AccountRepository, clock, undefined, 'synthetic_control')
    try {
      await registerPlatformWorkflow(app, service, new Map([[token, principal]]))
      await app.ready()
      return app
    } catch (err) {
      await app.close()
      throw err
    }
  }
  const failures: string[] = []
  async function measure(name: string, work: () => Promise<void>, cleanup?: () => Promise<void>) {
    const hot: number[] = []
    let cold = 0
    const errors: string[] = []
    for (let i = 0; i <= 30; i++) {
      const start = performance.now()
      try { await work() }
      catch (err) { errors.push(i + ':' + String(err)) }
      finally {
        const elapsed = performance.now() - start
        if (i === 0) cold = elapsed
        else hot.push(elapsed)
        await cleanup?.()
      }
    }
    const sorted = [...hot].sort((a,b) => a-b)
    t.diagnostic(JSON.stringify({ tree, name, unit: 'ms', cold, hot, p95: sorted[Math.ceil(.95 * hot.length)-1],
      failures: errors.length, firstError: errors[0] }))
    if (errors.length) failures.push(name + ': ' + errors[0])
  }

  let startup: Awaited<ReturnType<typeof boot>> | undefined
  await measure('startup.routesReady', async () => {
    startup = await boot()
    assert.ok(startup.hasRoute({ method: 'GET', url: '/api/v1/platform-workflow/context' }))
    assert.equal(startup.server.listening, false)
  }, async () => { await startup?.close(); startup = undefined })
  const app = await boot()
  t.after(() => app.close())
  async function request(path: string, payload?: object, status = 200) {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET', url: path === '/mcp' ? path : '/api/v1/platform-workflow/' + path,
      headers: { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream' }, payload,
    })
    assert.equal(res.statusCode, status, res.body.slice(0,160))
    return res.json()
  }
  await measure('query.holdings', async () => {
    const result = await request('context?accountId=alipay')
    assert.equal(result.context.snapshot.holdings[0].quantity, '10')
    assert.equal(result.inputHash, hash(contexts.get('alipay').snapshot))
  })
  await measure('import.preview', async () => {
    const result = await request('v2/intake/prepare', intake('tonghuashun'))
    assert.equal(result.readOnly, true)
    assert.equal(result.snapshotDraft.cash.availableAmount, '50')
    assert.equal(result.planningQualificationGranted, false)
  })
  for (const id of channels) {
    await measure('review.detail.' + id, async () => {
      const result = await request('history/run-' + id + '?accountId=' + id)
      assert.equal(result.runId, 'run-' + id)
      assert.equal(result.operationId, 'op-' + id)
      assert.equal(result.stale, false)
      assert.equal(result.status, 'succeeded')
    })
  }
  await measure('advice.readiness.expectedBlock', async () => {
    const result = await request('readiness?accountId=alipay')
    assert.equal(result.currentManualPlanningEligible, false)
    assert.ok(result.blockers.includes('POLICY_NOT_CONFIRMED'))
  })
  await measure('history.list', async () => {
    const result = await request('history?accountId=alipay')
    assert.deepEqual(result.runs.map((row: PlatformRun) => row.id), ['run-alipay'])
  })
  const tasks = Fastify({ logger: false })
  t.after(() => tasks.close())
  await tasks.register(await operationRoutes())
  await tasks.ready()
  await measure('query.taskStatus', async () => {
    const res = await tasks.inject({ method: 'GET', url: '/task-r2' })
    assert.equal(res.statusCode, 200)
    const dto = res.json()
    assert.equal(dto.operationId, 'task-r2')
    assert.equal(dto.status, 'running')
    assert.equal(dto.progressPct, 42)
  })
  await measure('research.sealedProjection', async () => {
    const dto = buildReadDTO({
      schemaVersion: 'fams.sealed-result.v1', programId: 'synthetic', strategyKey: 'permanent_portfolio',
      releaseId: 'synthetic-release', runId: 'synthetic-result', dataAsOf: at, researchConclusion: 'negative',
      qualificationValidUntil: null, summary: 'fixture', limitations: ['synthetic'], evidenceRefs: ['fixture'],
    }, { evaluationAt: at, manifestSha256: digest, sourceManifestSha256: digest, acceptanceReceiptSha256: digest })
    assert.equal(dto.runId, 'synthetic-result')
    assert.equal(dto.consumptionMode, 'read_only')
    assert.ok(dto.blockers.includes('RESEARCH_NOT_QUALIFIED'))
    assert.equal(dto.manualPlanningAllowed, false)
  })
  await measure('governance.capabilities', async () => {
    const result = await request('v2/capabilities')
    assert.equal(result.writeEnabled, false)
    assert.deepEqual(result.allowedAccounts, channels)
    assert.equal(result.inputKind, 'synthetic_control')
  })
  await measure('mcp.capabilities', async () => {
    const rpc = await request('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'platform_v2_capabilities', arguments: {} } })
    assert.equal(rpc.id, 1)
    assert.equal(rpc.result.structuredContent.principalId, owner)
    assert.equal(rpc.result.structuredContent.writeEnabled, false)
  })
  assert.deepEqual(failures, [])
})
