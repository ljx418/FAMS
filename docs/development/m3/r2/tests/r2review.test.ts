import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { assertReviewBudgetAvailable } from '../src/services/runtime/reviewBudgetFence.js'
import { beginWriterDrain, drainWriterWork } from '../src/startupRecovery.js'

const root = realpathSync(fileURLToPath(new URL('.', import.meta.url)))
assert.equal(root, '/work/C/backend/tests')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
const dir = mkdtempSync(root + '/r2review-')
const file = dir + '/synthetic.db'
const db = new PrismaClient({ datasourceUrl: 'file:' + file + '?connection_limit=1' })
test.after(async () => {
  await db.$disconnect()
  rmSync(dir, { recursive: true })
})
const [main] = await db.$queryRaw<Array<{file: string}>>`PRAGMA database_list`
assert.equal(main.file, file)

// Only the two persisted records and the relation predicates used by the claims.
const columnType: Record<string, string> = { DateTime: 'DATETIME', Boolean: 'BOOLEAN', Int: 'INTEGER' }
for (const name of ['Operation', 'DailyReviewRun']) {
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === name)!
  const fields = model.fields.filter(f => f.kind === 'scalar').map(f =>
    '"' + f.name + '" ' + (columnType[f.type] || 'TEXT')
    + (f.isId ? ' PRIMARY KEY' : f.isUnique ? ' UNIQUE' : ''))
  await db.$executeRawUnsafe('CREATE TABLE "' + name + '" (' + fields.join(',') + ')')
}
await db.$executeRawUnsafe('CREATE UNIQUE INDEX cmd ON Operation(type,idempotencyKey)')
for (const name of ['OperationTask','AlertEvent','PositionSnapshot','MarketSnapshot','GridPlan','TradeReconciliationRun']) {
  await db.$executeRawUnsafe('CREATE TABLE "' + name + '" (id TEXT PRIMARY KEY, operationId TEXT, dailyReviewRunId TEXT)')
}

let paused = false
let beforeClaim: (() => Promise<unknown>) | undefined
let child: (input: any) => Promise<any>
const calls: string[] = []
const io = {
  prisma: new Proxy(db, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return async (work: any) => {
      const step = beforeClaim
      beforeClaim = undefined
      await step?.()
      return db.$transaction(work)
    }
  } }),
  ensureUser: async () => {},
  taskRecoveryPaused: () => paused,
  taskRecoveryRetiredReviewId: () => null,
  assertTaskExecutionAllowed: () => assert.equal(paused, false),
  alipayOneClickReviewService: {
    preflight: async () => ({ canRun: true }),
    start: async (input: any) => { calls.push(input.parentClaim.id); return child(input) },
  },
}
Object.assign(globalThis, { r2ReviewIO: io })
const { registerHooks } = createRequire(import.meta.url)('node:module')
const hooks = registerHooks({
  resolve(id: string, context: { parentURL?: string }, next: (id: string) => unknown) {
    if (!/(dailyReviewService|portfolioWorkflowFacade)\.ts$/.test(context.parentURL || '')
      || id.startsWith('node:') || id.endsWith('/reviewBudgetFence.js') || id.endsWith('/startupRecovery.js')) return next(id)
    const names = [
      'prisma','assertTaskExecutionAllowed','assertTaskRecoveryDispatch','taskRecoveryPaused','taskRecoveryRetiredReviewId',
      'ensureUser','assetTrendService','holdingsHistoryPreheatService','positionAdviceService','gridStrategyService',
      'downtrendReanchorService','automaticReanchorDecision','AUTOMATIC_REANCHOR_POLICY','valueAssessmentService',
      'dailyReviewSynthesisService','brokerReviewReconciliationService','portfolioRelativeRotationService',
      'compileVolatilityPortfolioBudget','finalizeVolatilityDraftSafety','withHttpAbortSignal','isAlipayPosition',
      'projectReviewReportForPublic','projectReviewStorageForPublic','projectTradePrecisionForPublic',
      'alipayOneClickReviewService','alipayResearchWorkflowService','dailyReviewService','screenshotCaptureService','positionService',
    ]
    const code = 'export const {' + names.join(',') + '} = globalThis.r2ReviewIO'
    return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true }
  },
})
const { dailyReviewService: daily } = await import('../src/services/review/dailyReviewService.js')
const { portfolioWorkflowFacade: mcp } = await import('../src/services/mcp/portfolioWorkflowFacade.js')
hooks.deregister()
Reflect.deleteProperty(globalThis, 'r2ReviewIO')
Object.assign(daily, { runReview: async (r: any) => { calls.push(r.operationId) } })

const request = (id: string) => ({
  userId: id, sessionType: 'manual' as const, portfolioChangedSinceLastCapture: false, idempotencyKey: id,
})
async function seed(id: string, portfolio = false) {
  await db.operation.create({ data: {
    id, userId: id, type: portfolio ? 'portfolio_management_review' : 'daily_portfolio_review',
    createdBy: portfolio ? 'agent' : 'user', idempotencyKey: id,
    inputJson: JSON.stringify(portfolio ? request(id) : {
      sessionType: 'manual', triggerSource: 'user', scheduledFor: null, requireLlmSuccess: false,
      oneClickContext: null, previousRunId: null, brokerWorkflow: false, brokerReconciliationInput: null,
    }),
  } })
  if (!portfolio) await db.dailyReviewRun.create({ data: {
    id: 'r-' + id, operationId: id, userId: id, sessionType: 'manual', triggerSource: 'user',
  } })
}
async function waitFor(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await delay(5)
  }
  assert.fail('等待异步收据超时')
}
const get = (id: string) => db.operation.findUniqueOrThrow({ where: { id } })
test.beforeEach(async () => {
  await db.dailyReviewRun.deleteMany()
  await db.operation.deleteMany()
  calls.length = 0
  paused = false
  beforeClaim = undefined
  child = async () => ({ started: false, preflight: {} })
})

for (const portfolio of [false, true]) {
  const service = portfolio ? mcp : daily
  const name = portfolio ? 'MCP' : '日常'
  test(name + '：扫描后取消不能认领，暂停不执行', async () => {
    await seed('a', portfolio)
    paused = true
    assert.equal((await service.recoverInterruptedReviews()).recoveredCount, 0)
    paused = false
    beforeClaim = () => db.operation.update({ where: { id: 'a' }, data: { cancelRequested: true } })
    assert.equal((await service.recoverInterruptedReviews()).recoveredCount, 0)
    assert.equal((await get('a')).startedAt, null)
    assert.deepEqual(calls, [])
  })
  test(name + '：双扫描只有一个认领；坏关联和未知效果不能饿死后续任务', async () => {
    for (let i = 0; i < 11; i++) {
      const id = 'bad-' + i
      await seed(id, portfolio)
      await db.operation.update({ where: { id }, data: { inputJson: '{' } })
    }
    for (const id of ['expired','orphan','done','valid']) await seed(id, portfolio)
    await db.operation.update({ where: { id: 'expired' }, data: { status: 'running', leaseExpiresAt: new Date(0) } })
    await db.operation.update({ where: { id: 'done' }, data: { resultJson: '{"effect":true}' } })
    if (portfolio) await db.operation.create({ data: {
      userId: 'foreign', type: 'daily_portfolio_review', idempotencyKey: 'orphan:daily-review',
    } })
    else await db.dailyReviewRun.update({ where: { id: 'r-orphan' }, data: { userId: 'foreign' } })
    const scans = await Promise.all([service.recoverInterruptedReviews(), service.recoverInterruptedReviews()])
    assert.deepEqual(scans.flatMap(s => s.operationIds), ['valid'])
    await waitFor(async () => portfolio ? (await get('valid')).status === 'failed' : calls.length === 1)
    assert.deepEqual(calls, ['valid'])
    assert.equal((await get('expired')).status, 'running')
    assert.equal((await get('orphan')).startedAt, null)
    assert.equal((await service.recoverInterruptedReviews()).recoveredCount, 0)
  })
}

test('日常：扫描后新增快照，双行认领必须回滚', async () => {
  await seed('snap')
  beforeClaim = () => db.$executeRaw`INSERT INTO GridPlan(id,dailyReviewRunId) VALUES ('g','r-snap')`
  assert.equal((await daily.recoverInterruptedReviews()).recoveredCount, 0)
  assert.equal((await get('snap')).status, 'queued')
  assert.deepEqual(calls, [])
})

test('日常：同键回读优先，异参冲突；单渠道预算互相独立，混合预算拒绝', async () => {
  const input = { userId: 'local', brokerWorkflow: true, idempotencyKey: 'broker' }
  const first = await daily.startReview(input)
  assert.equal((await daily.startReview(input)).operation?.id, first.operation?.id)
  await assert.rejects(daily.startReview({ ...input, brokerWorkflow: false }), /idempotency_key_conflict/)
  await assert.rejects(daily.startReview({ userId: 'local' }), /REVIEW_BUDGET_UNRESOLVED/)
  await daily.startReview({ userId: 'local', oneClickContext: {} })
  await assert.rejects(mcp.startReview(request('local')), /REVIEW_BUDGET_UNRESOLVED/)
  assert.equal(await db.operation.count(), 2)
  assert.equal(calls.length, 2)
})

test('MCP：父租约传递、同键回读和异参拒绝；丢失租约不得覆盖后继', async () => {
  let verified = false
  child = async input => {
    await db.$transaction(tx => assertReviewBudgetAvailable(tx, input.userId, 'alipay', input.parentClaim))
    await db.operation.update({ where: { id: input.parentClaim.id }, data: { leaseToken: 'successor' } })
    verified = true
    return { started: false, preflight: {} }
  }
  const input = request('mcp')
  const first = await mcp.startReview(input)
  assert.ok('operationId' in first && first.operationId)
  const replay = await mcp.startReview(input)
  assert.ok('reused' in replay && replay.reused)
  await assert.rejects(mcp.startReview({ ...input, sessionType: 'open' }), /IDEMPOTENCY_CONFLICT/)
  await waitFor(async () => verified)
  await delay(20)
  const row = await get(first.operationId)
  assert.equal(row.leaseToken, 'successor')
  assert.equal(row.status, 'running')
  assert.deepEqual(calls, [row.id])
})

test('MCP：子调用失联保留预算，不能再次认领', async () => {
  await seed('unknown', true)
  child = async () => { throw Error('ACK_LOST') }
  assert.equal((await mcp.recoverInterruptedReviews()).recoveredCount, 1)
  await waitFor(async () => (await get('unknown')).errorSummary === 'PORTFOLIO_REVIEW_RESULT_UNCERTAIN')
  assert.equal((await mcp.recoverInterruptedReviews()).recoveredCount, 0)
  await assert.rejects(mcp.startReview({ ...request('other'), userId: 'unknown' }), /REVIEW_BUDGET_UNRESOLVED/)
  assert.deepEqual(calls, ['unknown'])
})

test('MCP：已核对的子收据按原 ID 收口，异户收据不发布', async () => {
  for (const id of ['ok','wrong']) await seed(id, true)
  child = async input => ({
    started: true,
    review: { id: 'review', operationId: 'child', userId: input.userId === 'ok' ? 'ok' : 'foreign', status: 'partial' },
    operation: { id: 'child', type: 'daily_portfolio_review', userId: input.userId, idempotencyKey: input.idempotencyKey },
  })
  assert.equal((await mcp.recoverInterruptedReviews()).recoveredCount, 2)
  await waitFor(async () => (await get('wrong')).errorSummary === 'PORTFOLIO_REVIEW_RESULT_UNCERTAIN')
  assert.equal((await get('ok')).status, 'partial')
  assert.equal(JSON.parse((await get('ok')).resultJson).childOperationId, 'child')
  assert.equal((await get('wrong')).resultJson, '{}')
})

test('日常：中断当期建议仅封存失败，普通 running 保留原证据', async () => {
  for (const id of ['current','running']) {
    await seed(id)
    await db.operation.update({ where: { id }, data: {
      status: 'running', startedAt: new Date(),
      ...(id === 'current' ? { inputJson: JSON.stringify({ currentAdviceIdentity: 'fixture' }) } : {}),
    } })
    await db.dailyReviewRun.update({ where: { id: 'r-' + id }, data: { status: 'running', reportJson: '{"prior":true}' } })
  }
  assert.deepEqual((await daily.recoverInterruptedReviews()).operationIds, ['current'])
  assert.equal((await get('current')).errorSummary, 'CURRENT_ADVICE_REVIEW_INTERRUPTED')
  assert.equal((await get('running')).status, 'running')
  assert.equal((await db.dailyReviewRun.findUniqueOrThrow({ where: { id: 'r-running' } })).reportJson, '{"prior":true}')
  assert.deepEqual(calls, [])
})

// Drain is irreversible within a process. Keep this scenario last.
test('停止：等待两路在途工作，迟到心跳和结果不写，扫描后停止及延迟派发均被拦截', async t => {
  let heartbeat: (() => void) | undefined
  const schedule = globalThis.setInterval
  t.mock.method(globalThis, 'setInterval', (callback: () => void, ms: number) => {
    if (ms === 30_000) heartbeat = callback
    return schedule(callback, ms)
  })
  await seed('daily-held')
  await seed('mcp-held', true)
  let finishDaily!: () => void
  let finishMcp!: () => void
  const dailyGate = new Promise<void>(resolve => { finishDaily = resolve })
  const mcpGate = new Promise<void>(resolve => { finishMcp = resolve })
  Object.assign(daily, { runReview: async () => {
    calls.push('daily-held')
    await dailyGate
    throw Error('LATE_DAILY_FAILURE')
  } })
  child = async input => {
    await mcpGate
    return {
      started: true, review: { id: 'late', operationId: 'late-child', userId: input.userId, status: 'completed' },
      operation: { id: 'late-child', userId: input.userId, type: 'daily_portfolio_review', idempotencyKey: input.idempotencyKey },
    }
  }
  assert.equal((await daily.recoverInterruptedReviews()).recoveredCount, 1)
  assert.equal((await mcp.recoverInterruptedReviews()).recoveredCount, 1)
  await waitFor(async () => calls.length === 2)
  const pending = await mcp.startReview(request('timer'))
  assert.ok('operationId' in pending && pending.operationId)
  await seed('cancel-before-claim')
  const snapshot = () => Promise.all([
    db.operation.findMany({ orderBy: { id: 'asc' } }),
    db.dailyReviewRun.findMany({ orderBy: { id: 'asc' } }),
  ])
  const before = await snapshot()
  beforeClaim = async () => beginWriterDrain()
  assert.equal((await daily.recoverInterruptedReviews()).recoveredCount, 0)
  assert.equal(beforeClaim, undefined)
  assert.ok(heartbeat)
  heartbeat()
  let drained = false
  const drain = drainWriterWork().then(() => { drained = true })
  try {
    await delay(10)
    assert.equal(drained, false)
    finishMcp()
    await delay(15)
    assert.equal(drained, false)
    assert.equal((await daily.recoverInterruptedReviews()).recoveredCount, 0)
    assert.equal((await mcp.recoverInterruptedReviews()).recoveredCount, 0)
    await assert.rejects(daily.startReview({ userId: 'new' }), /WRITER_STOPPING/)
    await assert.rejects(mcp.startReview(request('new')), /WRITER_STOPPING/)
  } finally {
    finishMcp()
    finishDaily()
  }
  await drain
  await delay(270)
  assert.equal(drained, true)
  assert.deepEqual(calls.sort(), ['daily-held', 'mcp-held'])
  assert.deepEqual(await snapshot(), before)
})
