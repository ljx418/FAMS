import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { setTimeout as delay } from 'node:timers/promises'

assert.equal(process.cwd(), '/work/C/backend')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
const db = new PrismaClient({ datasourceUrl: 'file:/tmp/r2route.db?connection_limit=1' })
test.after(() => db.$disconnect())
// 仅在隔离 tmpfs 构造既有模型的合成表和空关联，不运行迁移。
const columns = (model: string) => Prisma.dmmf.datamodel.models.find(m => m.name === model)!.fields
  .filter(f => f.kind === 'scalar').map(f => {
    const type = ({ DateTime: 'DATETIME', Boolean: 'BOOLEAN', Int: 'INTEGER' } as Record<string, string>)[f.type] ?? 'TEXT'
    const defaults: Record<string, string> = {
      requestedAt: 'CURRENT_TIMESTAMP', createdAt: 'CURRENT_TIMESTAMP', progressPct: '0', cancelRequested: '0',
      resultJson: "'{}'", errorJson: "'{}'", recoveryJson: "'{}'", artifactRefsJson: "'[]'",
    }
    return '"' + f.name + '" ' + type + (f.isId ? ' PRIMARY KEY' : '')
      + (defaults[f.name] ? ' DEFAULT ' + defaults[f.name] : '')
  })
await db.$executeRawUnsafe('CREATE TABLE Operation (' + columns('Operation').join(',') + ', UNIQUE(type,idempotencyKey))')
await db.$executeRawUnsafe('CREATE TABLE OperationTask (' + columns('OperationTask').join(',') + ')')
for (const table of ['DailyReviewRun', 'AlertEvent']) {
  await db.$executeRawUnsafe('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, operationId TEXT)')
}

// 只加载两个候选路由；真实 Fastify inject 不监听端口，不加载生产服务。
const { registerHooks } = createRequire(import.meta.url)('node:module')
Object.assign(globalThis, { routeTestDb: db })
const source = new URL('../src/', import.meta.url)
const stub = 'data:text/javascript,' + encodeURIComponent(`
  export const prisma = globalThis.routeTestDb
  export const operationService = {}, factsetRefreshScheduler = {}, marketDataFreshnessService = {}
  export const callMcpTool = (...args) => operationService.call(...args)
`)
const { operationService: io } = await import(stub)
const hooks = registerHooks({
  resolve(id: string, ctx: { parentURL?: string }, next: (specifier: string) => unknown) {
    if (!ctx.parentURL?.startsWith(source.href) || id.startsWith('node:') || id === 'crypto') return next(id)
    if (ctx.parentURL.endsWith('/services/operation/operationService.ts')) {
      if (id === './operationLease.js') return next(id)
      if (id === '../../db/prisma.js') return { shortCircuit: true, url: stub }
      const name = id === '../../utils/user.js' ? 'ensureUser' : id.split('/').at(-1)!.replace(/\.js$/, '')
      assert.match(name, /^[a-zA-Z]+$/)
      const code = name === 'startupRecovery'
        ? 'export const getStartupReadiness = undefined, trackRecoveryWork = undefined'
        : 'export const ' + name + ' = undefined'
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) }
    }
    if (id === '../db/prisma.js') return { shortCircuit: true, url: stub }
    if (id === '../routes/operation.js') return next(new URL('routes/operation.ts', source).href)
    if (/\/(operationService|factsetRefreshScheduler|marketDataFreshnessService|registry)\.js$/.test(id)) {
      return { shortCircuit: true, url: stub }
    }
    throw Error('未隔离的依赖：' + id)
  },
})
const routes = await (async () => {
  try {
    const { operationRoutes } = await import('../src/routes/operation.js')
    const { workflowRouter } = await import('../src/workflow/router.js')
    const { operationService } = await import('../src/services/operation/operationService.js')
    return { operationRoutes, workflowRouter, operationService }
  } finally {
    hooks.deregister()
    Reflect.deleteProperty(globalThis, 'routeTestDb')
  }
})()

const types: Record<string, string> = {
  'market_data.refresh_prices': 'refresh_prices',
  'relative_rotation.analyze_volatility_sleeves': 'volatility_sleeve_daily_analysis',
  'alert.check': 'check_alerts',
  'advice.generate_daily': 'generate_daily_advice',
}
const row = (id: string, status: string, type = 'check_alerts') =>
  ({ id, operationId: id, operation_id: id, userId: 'u', type, status, cancelRequested: status === 'cancelling' })
const body = { templateId: 'daily_analysis', parameters: { userId: 'u' }, idempotencyKey: 'same' }

async function setup(t: TestContext) {
  await db.operation.deleteMany()
  const app = Fastify()
  t.after(() => app.close())
  await app.register(routes.operationRoutes, { prefix: '/operations' })
  await app.register(routes.workflowRouter, { prefix: '/workflows' })
  const rows = new Map<string, ReturnType<typeof row>>()
  const calls: string[] = [], cancels: string[] = [], retries: string[] = []
  io.listOperations = async () => [...rows.values()]
  io.getOperation = async (id: string, userId?: string) => {
    const result = rows.get(id) ?? await db.operation.findUnique({ where: { id } })
    if (!result || (userId && result.userId !== userId)) throw Error('Operation not found')
    return { ...result }
  }
  io.cancelOperation = async (id: string) => {
    cancels.push(id)
    rows.set(id, row(id, 'cancelled', rows.get(id)!.type))
    return row(id, 'running')
  }
  io.retryOperation = async (id: string) => { retries.push(id) }
  io.call = async (tool: string) => {
    calls.push(tool)
    const type = types[tool]
    const result = type ? row(tool, 'succeeded', type) : { id: 'business', status: 'active' }
    if (type && !rows.has(tool)) rows.set(tool, row(tool, 'succeeded', type))
    return { status: 'completed', success: true, audit: { userId: 'u' }, result }
  }
  const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload })
  const get = (url: string) => app.inject({ method: 'GET', url })
  const execute = async () => (await post('/workflows/execute', body)).json().id as string
  const read = async (id: string) => (await get('/workflows/executions/' + id)).json()
  const cancel = (id: string) => post('/workflows/executions/' + id + '/cancel')
  const until = async (id: string, done: (result: any) => boolean = x => x.terminal) => {
    for (let i = 0; i < 150; i++) {
      const result = await read(id)
      if (done(result)) return result
      await delay(10)
    }
    throw Error('工作流未进入预期状态 ' + id)
  }
  return { rows, calls, cancels, retries, post, get, execute, read, cancel, until }
}

test('旧 ID 保留原状态，列表与详情同义；未知/跨户/旧失败不派发', async t => {
  const f = await setup(t)
  for (const status of ['succeeded', 'partial', 'failed', 'cancelled', 'cancelling', 'legacy']) {
    f.rows.set(status, row(status, status))
    const record = (await f.get('/operations/' + status)).json()
    assert.equal(record.status, status)
    assert.equal(record.lifecycleStatus, status === 'succeeded' ? 'completed' : status === 'legacy' ? 'unknown' : status)
    assert.equal(record.terminal, !['cancelling', 'legacy'].includes(status))
    assert.equal((await f.post('/operations/' + status + '/retry')).statusCode, 409)
    await f.post('/operations/' + status + '/cancel')
  }
  assert.equal((await f.get('/operations?userId=u')).json()[0].lifecycleStatus, 'completed')
  assert.equal((await f.get('/operations/missing')).statusCode, 404)
  assert.equal((await f.post('/operations/failed/cancel?userId=other')).statusCode, 404)
  assert.equal((await f.get('/workflows/executions/failed')).statusCode, 404)
  assert.equal((await f.cancel('failed')).statusCode, 404)
  assert.equal((await f.post('/workflows/execute', { ...body, executionId: 'failed' })).statusCode, 409)
  assert.deepEqual([...f.calls, ...f.cancels, ...f.retries], [])
})

test('取消回执不替代独立读回，重复取消不重写；终态抢先完成保留真实结果', async t => {
  const f = await setup(t)
  f.rows.set('a', row('a', 'queued'))
  assert.equal((await f.post('/operations/a/cancel')).json().status, 'cancelled')
  await f.post('/operations/a/cancel')
  assert.deepEqual(f.cancels, ['a'])
  f.rows.set('b', row('b', 'running'))
  io.cancelOperation = async () => {
    f.rows.set('b', row('b', 'cancelling'))
    return row('b', 'cancelled')
  }
  const pending = await f.post('/operations/b/cancel')
  assert.equal(pending.statusCode, 202)
  assert.equal(pending.json().terminal, false)
  f.rows.set('c', row('c', 'running'))
  io.cancelOperation = async () => {
    f.rows.set('c', row('c', 'succeeded'))
    throw Error('race')
  }
  assert.equal((await f.post('/operations/c/cancel')).json().status, 'succeeded')
})

test('专属任务拒绝、CAS 未生效、取消后查证不可用均不得宣告取消成功', async t => {
  const f = await setup(t)
  f.rows.set('owner', row('owner', 'running', 'daily_review'))
  io.cancelOperation = async () => { throw Error('OPERATION_CANCEL_REQUIRES_TYPE_OWNER') }
  const refused = await f.post('/operations/owner/cancel')
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().code, 'OPERATION_CANCEL_REQUIRES_TYPE_OWNER')
  f.rows.set('old', row('old', 'running'))
  io.cancelOperation = async () => row('old', 'cancelled')
  const unchanged = await f.post('/operations/old/cancel')
  assert.equal(unchanged.statusCode, 409)
  assert.equal(unchanged.json().code, 'OPERATION_CANCEL_NOT_CONFIRMED')
  io.cancelOperation = async () => {
    io.getOperation = async () => { throw Error('synthetic read failure') }
    return row('old', 'cancelled')
  }
  assert.equal((await f.post('/operations/old/cancel')).statusCode, 500)
  assert.deepEqual(f.retries, [])
})

test('并发同键只派一次，异参冲突；succeeded 完成，普通业务 ID 不作子任务', async t => {
  const f = await setup(t)
  const [id, same] = await Promise.all([f.execute(), f.execute()])
  assert.equal(same, id)
  const result = await f.until(id, x => x.historyOnly)
  assert.equal(result.status, 'completed')
  assert.equal(result.childOperationIds.length, 4)
  assert.deepEqual(result.sharedOperationIds, ['market_data.refresh_prices'])
  assert.equal((await f.cancel(id)).json().execution.status, 'completed')
  assert.equal((await f.post('/workflows/execute', { ...body, parameters: { userId: 'other' } })).statusCode, 409)
  assert.equal(await f.execute(), id)
  assert.equal(f.calls.length, 5)
  assert.deepEqual(f.cancels, [])
})

test('等待中的取消先返回请求态，子任务确认前不报成功，重复请求只写一次', async t => {
  const f = await setup(t)
  const tool = 'alert.check'
  f.rows.set(tool, row(tool, 'running'))
  io.cancelOperation = async (id: string) => {
    f.cancels.push(id)
    f.rows.set(id, row(id, 'cancelling'))
  }
  const id = await f.execute()
  await f.until(id, x => x.stepResults?.check_risk?.operation?.status === 'running')
  assert.equal((await f.cancel(id)).statusCode, 202)
  assert.equal((await f.cancel(id)).json().success, false)
  const pending = await f.until(id, x => x.stepResults?.check_risk?.operation?.status === 'cancelling')
  assert.equal(pending.stepResults.check_risk.operation.lifecycleStatus, 'cancelling')
  assert.equal(pending.terminal, false)
  f.rows.set(tool, row(tool, 'cancelled'))
  assert.equal((await f.until(id, x => x.historyOnly)).status, 'cancelled')
  assert.deepEqual(f.cancels, [tool])
  assert.equal(f.calls.length, 4)
})

test('迟到的 MCP 子任务仍须取消查证，不误取消共享刷新，不派发后续步骤', { timeout: 3000 }, async t => {
  const f = await setup(t)
  const tool = 'relative_rotation.analyze_volatility_sleeves'
  const release = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const call = io.call
  io.call = async (name: string) => {
    if (name === tool) { entered.resolve(); await release.promise }
    return call(name)
  }
  f.rows.set(tool, row(tool, 'running', types[tool]))
  f.rows.set('market_data.refresh_prices', row('market_data.refresh_prices', 'running', 'refresh_prices'))
  const id = await f.execute()
  await entered.promise
  const response = await f.cancel(id)
  assert.equal(response.statusCode, 202)
  assert.equal(response.json().execution.status, 'cancelling')
  assert.equal((await f.read(id)).terminal, false)
  await f.cancel(id)
  release.resolve()
  const done = await f.until(id, x => x.historyOnly)
  assert.equal(done.status, 'cancelled')
  assert.equal(done.stepResults.analyze_volatility_sleeves.operation.status, 'cancelled')
  assert.deepEqual(f.cancels, [tool])
  assert.equal(f.calls.length, 3)
  assert.equal(await f.execute(), id)
  assert.equal(f.calls.length, 3)
})

for (const [status, expected] of [['partial', 'partial'], ['failed', 'failed'], ['cancelled', 'cancelled'], ['unrecognized', 'failed']]) {
  test('子任务 ' + status + ' 不继续派发', async t => {
    const f = await setup(t)
    f.rows.set('alert.check', row('alert.check', status))
    const id = await f.execute()
    assert.equal((await f.until(id, x => x.historyOnly)).status, expected)
    assert.equal(f.calls.length, 4)
  })
}

test('子任务类型错配只阻断本键；另一任务仍可完成', async t => {
  const f = await setup(t)
  f.rows.set('alert.check', row('alert.check', 'running', 'unrelated'))
  const id = await f.execute()
  assert.equal((await f.until(id, x => x.historyOnly)).status, 'failed')
  f.rows.delete('alert.check')
  const second = await f.post('/workflows/execute', { ...body, idempotencyKey: 'independent' })
  assert.equal((await f.until(second.json().id, x => x.historyOnly)).status, 'completed')
  assert.deepEqual(f.cancels, [])
})

test('新注册实例从持久回执读旧 ID 和同键，终态不改写、不二次派发', async t => {
  const f = await setup(t)
  const id = await f.execute()
  await f.until(id, x => x.historyOnly)
  const before = await db.operation.findMany()
  assert.equal(before.length, 1)
  await db.$disconnect()
  await db.$connect()
  const restarted = Fastify()
  t.after(() => restarted.close())
  await restarted.register(routes.workflowRouter)
  const status = (await restarted.inject('/executions/' + id)).json()
  assert.equal(status.historyOnly, true)
  assert.equal(status.verificationRequired, false)
  assert.equal(status.status, 'completed')
  assert.equal(status.childOperationIds.length, 4)
  assert.equal((await restarted.inject('/executions')).json().executions[0].id, id)
  const execute = (payload: object) => restarted.inject({ method: 'POST', url: '/execute', payload })
  assert.equal((await execute(body)).json().id, id)
  assert.equal((await execute({ ...body, executionId: id })).json().id, id)
  assert.equal((await execute({ ...body, parameters: { userId: 'u', symbols: ['changed'] } })).statusCode, 409)
  assert.equal((await execute({ ...body, idempotencyKey: 'different', executionId: id })).statusCode, 409)
  assert.equal((await execute({ ...body, idempotencyKey: undefined })).statusCode, 400)
  assert.equal((await restarted.inject({ method: 'POST', url: '/executions/' + id + '/cancel' })).statusCode, 409)
  assert.deepEqual(await db.operation.findMany(), before)
  assert.equal(f.calls.length, 5)
})

test('未决父记录仅查证：不恢复调用，不接受取消或通用重试', async t => {
  const f = await setup(t)
  const id = 'orphan'
  const stored = await db.operation.create({ data: {
    id, type: 'workflow_execution', userId: 'u', createdBy: 'user', status: 'running',
    idempotencyKey: body.idempotencyKey, inputJson: JSON.stringify({ templateId: body.templateId, parameters: body.parameters }),
    resultJson: JSON.stringify({ id, executionId: id, workflowId: body.templateId, status: 'running',
      childOperationIds: ['old-child'], currentStep: 'check_risk', terminal: false }),
  } })
  assert.equal((await f.read(id)).verificationRequired, true)
  assert.equal(await f.execute(), id)
  assert.equal((await f.cancel(id)).statusCode, 409)
  assert.equal((await f.post('/operations/orphan/retry')).statusCode, 409)
  assert.deepEqual(await db.operation.findMany(), [stored])
  assert.deepEqual([...f.calls, ...f.cancels, ...f.retries], [])
})

async function queue(id: string) {
  return db.operation.create({ data: {
    id, userId: 'u', type: 'volatility_sleeve_daily_analysis', status: 'queued', createdBy: 'user',
    idempotencyKey: 'initial-' + id, inputJson: JSON.stringify({ userId: 'u', refresh: false }),
    requestedAt: new Date(Date.now() - 1000),
  } })
}

test('损坏父回执封住原键，另一工作流仍可完成和列出', async t => {
  const f = await setup(t)
  await db.operation.create({ data: {
    id: 'bad', type: 'workflow_execution', userId: 'u', createdBy: 'user', status: 'running',
    idempotencyKey: body.idempotencyKey, inputJson: '{', resultJson: '{}',
  } })
  assert.equal((await f.post('/workflows/execute', body)).statusCode, 409)
  assert.equal(f.calls.length, 0)
  const other = await f.post('/workflows/execute', { ...body, idempotencyKey: 'healthy' })
  await f.until(other.json().id, x => x.historyOnly)
  const list = (await f.get('/workflows/executions')).json().executions
  assert.equal(list.length, 2)
  assert.equal(list.find((x: {id: string}) => x.id === 'bad').code, 'WORKFLOW_RECEIPT_INVALID')
  assert.equal(list.find((x: {id: string}) => x.id === other.json().id).status, 'completed')
})

test('真实未派发取消后并发 retry 只生成一份队列任务；保留原终态，重复读回同 ID', async t => {
  const f = await setup(t)
  io.cancelOperation = routes.operationService.cancelOperation.bind(routes.operationService)
  await queue('source')
  const cancel = await f.post('/operations/source/cancel')
  assert.equal(cancel.statusCode, 200, cancel.body)
  const original = await db.operation.findUniqueOrThrow({ where: { id: 'source' } })
  assert.equal(original.status, 'cancelled')
  assert.equal(JSON.parse(original.recoveryJson).action, 'r2_cancelled_before_dispatch')
  const retry = () => f.post('/operations/source/retry')
  const [a, b] = await Promise.all([retry(), retry()])
  assert.equal(a.statusCode, 200, a.body)
  assert.equal(b.statusCode, 200, b.body)
  assert.equal(a.json().id, b.json().id)
  const attempt = await db.operation.findUniqueOrThrow({ where: { id: a.json().id } })
  assert.equal(attempt.status, 'queued')
  assert.equal(attempt.inputJson, original.inputJson)
  assert.match(attempt.idempotencyKey!, /^r2-retry:/)
  assert.equal((await retry()).json().id, attempt.id)
  assert.equal(await db.operation.count(), 2)
  assert.deepEqual(await db.operation.findUnique({ where: { id: 'source' } }), original)
  assert.deepEqual([...f.calls, ...f.retries], [])
})

test('历史取消、输入变更和新增关联均不能获得新派发', async t => {
  const f = await setup(t)
  io.cancelOperation = routes.operationService.cancelOperation.bind(routes.operationService)
  await queue('old')
  await io.cancelOperation('old')
  await queue('changed')
  await f.post('/operations/changed/cancel')
  await db.operation.update({ where: { id: 'changed' }, data: { inputJson: '{"userId":"u","refresh":true}' } })
  await queue('linked')
  await f.post('/operations/linked/cancel')
  await db.$executeRawUnsafe("INSERT INTO OperationTask (id, operationId) VALUES ('task', 'linked')")
  for (const id of ['old', 'changed', 'linked']) {
    assert.equal((await f.post('/operations/' + id + '/retry')).statusCode, 409)
  }
  assert.equal(await db.operation.count(), 3)
})
