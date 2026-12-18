// 第 47 批 D 最后工程包（ui47e）· D4 缺陷对照（ui47d 候选字节）。
// 受测对象是 ui47d 候选的 C 侧 dist（/work/C/backend/dist），字节摘要必须等于 ui47d 候选字节。
// 断言即为缺陷本身：同一调用栈再次进入本服务时，ui47d 候选仍会开第二独立交易，
// 该交易只能与外层争用同一 SQLite 写锁并最终超时；本轮 47e 候选在同一场景下立即报类型冲突且不进事务。
// 本文件是「已证故障保留」对照，不属于全量回归。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statfsSync } from 'node:fs'
import { after, before, test } from 'node:test'

const file = '/work/C/test.db'
assert.equal(process.cwd(), '/work/C/backend')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
assert.equal(process.env.DATABASE_URL, 'file:' + file)
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, file)
assert.equal(statfsSync('/work/C').type, 0x01021994)
assert.equal(existsSync(file), false)

const expected = JSON.parse(readFileSync('/d47e/d47e-expected-dist.json', 'utf8'))
const distFile = '/work/C/backend/dist/services/trade-ledger/planExecutionService.js'
const loadedSha = createHash('sha256').update(readFileSync(distFile)).digest('hex')
assert.equal(loadedSha, expected.control47d.planExecutionServiceJs,
  '受测 dist 不是 ui47d 候选字节：' + loadedSha)

const { prisma, initializePrisma } = await import('../dist/db/prisma.js')
const serviceA = (await import('../dist/services/trade-ledger/planExecutionService.js')).planExecutionService

const userId = 'default'
const assetId = 'fixture'
const actor = { userId, confirmedBy: 'fixture' }
const time = (minute: number) => new Date(Date.UTC(2026, 0, 5, 2, minute))

type Span = { id: number; start: number; end: number }
const spans: Span[] = []
let seq = 0
let nestedFactory: (() => Promise<unknown>) | null = null
let nestedError: unknown = null
const originalTransaction = prisma.$transaction.bind(prisma) as (cb: any, opts?: any) => Promise<any>
;(prisma as any).$transaction = (cb: any, opts?: any) => {
  const span: Span = { id: ++seq, start: performance.now(), end: Number.NaN }
  spans.push(span)
  return originalTransaction(async (tx: any) => {
    if (nestedFactory) {
      const factory = nestedFactory
      nestedFactory = null
      try { await factory() } catch (error) { nestedError = error }
    }
    try { return await cb(tx) } finally { span.end = performance.now() }
  }, opts)
}

before(async () => {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { timeout: 15000 })
  await initializePrisma()
  await prisma.user.create({ data: { id: userId, name: userId, email: 'fixture@example.invalid', passwordHash: 'disabled' } })
  await prisma.asset.create({ data: { id: assetId, name: assetId, symbol: 'SYN', type: 'stock' } })
})
after(() => prisma.$disconnect())

async function draft(id: string) {
  await prisma.gridPlan.create({ data: {
    id: 'plan-' + id, userId, assetId, mode: 'fixture', createdAt: time(0),
    orders: { create: { id, side: 'buy', level: 1, quantity: 100, price: 2, amount: 200, validUntil: time(30) } },
  } })
}
async function suggest(id: string, key: string, quantity: number) {
  const ref = id + '-' + key
  await prisma.transaction.create({ data: {
    id: ref, userId, assetId, status: 'confirmed', type: 'buy', quantity, price: 2,
    amount: quantity * 2, executedAt: time(5),
  } })
  const { links } = await serviceA.suggest({ userId, explicitGridOrderDraftId: id, transactionId: ref })
  assert.equal(links.length, 1)
  return { ...actor, linkId: links[0].id, decision: 'confirmed' as const, idempotencyKey: ref }
}
const code = (error: unknown) => String((error as { code?: string })?.code ?? (error as Error)?.message ?? '')

test('D4 对照：ui47d 候选在真实嵌套下仍开第二独立交易并超时', async t => {
  const outer = 'nested-outer'
  const inner = 'nested-inner'
  await draft(outer)
  await draft(inner)
  const link = await suggest(outer, 'fill', 40)
  nestedFactory = () => serviceA.appendLifecycleEvent({ ...actor, gridOrderDraftId: inner,
    eventType: 'accepted', idempotencyKey: 'nested-accept' })
  const at = performance.now()
  const settled = await Promise.allSettled([serviceA.decide(link)])
  const ms = Math.ceil(performance.now() - at)
  const admissionDelay = Math.round(spans.length > 1 ? spans[1].start - spans[0].start : -1)
  const timedOut = settled.some(s => s.status === 'rejected'
    && /timed out/i.test(String((s as PromiseRejectedResult).reason?.message ?? '')))
    || /timed out/i.test(String((nestedError as Error)?.message ?? ''))
  const receipt = { distSha256: loadedSha, ms, spans: spans.length, admissionDelay, timedOut,
    outerOutcome: settled[0].status === 'fulfilled' ? 'fulfilled' : 'rejected:' + code((settled[0] as PromiseRejectedResult).reason),
    nestedCode: code(nestedError) }
  t.diagnostic('D47E_NESTED_CONTROL ' + JSON.stringify(receipt))
  assert.equal(spans.length, 2, 'ui47d 候选：内层仍会开第二独立交易：' + JSON.stringify(receipt))
  assert.notEqual(code(nestedError), 'PLAN_EXECUTION_INTERACTIVE_TRANSACTION_REENTRANT',
    'ui47d 候选不应立即报类型冲突：' + JSON.stringify(receipt))
  assert.ok(timedOut || ms >= 3000, '第二独立交易只能与外层争用写锁并超时：' + JSON.stringify(receipt))
})
