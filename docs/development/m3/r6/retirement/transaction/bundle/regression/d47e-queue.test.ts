// 第 47 批 D 最后工程包（ui47e）· 补丁后对照（本轮正式重编 D 的 C 侧字节）。
// 受测对象是 /work/C/backend/dist，字节摘要必须等于本轮正式重编输出（不允许用旧候选识别新 JS）。
// 覆盖：三并发（跨服务实例同库）、取消与迟到、异常放行与失败传递、超额拒绝、
//       同一服务所有竞争入口、真实嵌套（立即类型冲突、不进事务、不死锁）、
//       退出后继承旧上下文的异步后代正常排队、外层异常后的后代正常排队、
//       不同 Prisma 实例 / 不同库不互相阻塞、原超时与审计语义不变。
// 所有断言只观测事务体的进入与退出时刻，不串行化任何调用，也不改变任何产品语义。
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
assert.equal(loadedSha, expected.patched.planExecutionServiceJs,
  '受测 dist 不是本轮正式重编后的 C 侧字节：' + loadedSha)

const { prisma, initializePrisma } = await import('../dist/db/prisma.js')
const serviceA = (await import('../dist/services/trade-ledger/planExecutionService.js')).planExecutionService
const serviceB = (await import('../dist/services/trade-ledger/planExecutionService.js?instance=b')).planExecutionService
assert.notEqual(serviceA, serviceB, '必须是两个独立的服务模块实例')

const userId = 'default'
const assetId = 'fixture'
const actor = { userId, confirmedBy: 'fixture' }
const time = (minute: number) => new Date(Date.UTC(2026, 0, 5, 2, minute))

type Span = { id: number; start: number; end: number }
const spans: Span[] = []
const optsSeen: unknown[] = []
let seq = 0
let holdNext = false
let nestedFactory: (() => Promise<unknown>) | null = null
let nestedError: unknown = null
let descendantFactory: (() => Promise<unknown>) | null = null
let descendantPromise: Promise<unknown> | null = null
let enteredResolve: (() => void) | null = null
let releaseResolve: (() => void) | null = null
const originalTransaction = prisma.$transaction.bind(prisma) as (cb: any, opts?: any) => Promise<any>
;(prisma as any).$transaction = (cb: any, opts?: any) => {
  const span: Span = { id: ++seq, start: performance.now(), end: Number.NaN }
  spans.push(span)
  optsSeen.push(opts)
  return originalTransaction(async (tx: any) => {
    if (holdNext) {
      holdNext = false
      enteredResolve?.()
      await new Promise<void>((resolve) => { releaseResolve = resolve })
    }
    if (nestedFactory) {
      const factory = nestedFactory
      nestedFactory = null
      try { await factory() } catch (error) { nestedError = error }
    }
    if (descendantFactory) {
      const factory = descendantFactory
      descendantFactory = null
      descendantPromise = factory()
    }
    try { return await cb(tx) } finally { span.end = performance.now() }
  }, opts)
}
const resetSpans = () => { spans.length = 0; seq = 0; optsSeen.length = 0 }
const resetHooks = () => { holdNext = false; nestedFactory = null; nestedError = null; descendantFactory = null; descendantPromise = null }
const bodiesOverlap = () => spans.some((a, i) => spans.some((b, j) => j > i
  && !Number.isNaN(a.end) && !Number.isNaN(b.end) && b.start < a.end && a.start < b.end))

before(async () => {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { timeout: 15000 })
  await initializePrisma()
  const [main] = await prisma.$queryRaw<{ file: string }[]>`PRAGMA database_list`
  assert.equal(main.file, file)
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
async function suggest(id: string, key: string, quantity?: number) {
  const ref = id + '-' + key
  if (quantity !== undefined) {
    await prisma.transaction.create({ data: {
      id: ref, userId, assetId, status: 'confirmed', type: 'buy', quantity, price: 2,
      amount: quantity * 2, executedAt: time(5),
    } })
  } else {
    await prisma.screenshotCapture.create({ data: {
      userId, status: 'confirmed', storagePath: 'synthetic', mimeType: 'image/png', sizeBytes: 0, sha256: ref,
      rows: { create: { id: ref, assetId, rowIndex: 0, rowType: 'order', status: 'confirmed' } },
    } })
    await prisma.externalOrderObservation.create({ data: {
      id: ref, userId, assetId, captureRowId: ref, side: 'buy', status: 'submitted',
      quantity: 100, filledQuantity: 0, limitPrice: 2, submittedAt: time(1), observedAt: time(10),
    } })
  }
  const { links } = await serviceA.suggest({ userId, explicitGridOrderDraftId: id,
    ...(quantity === undefined ? { externalOrderObservationId: ref } : { transactionId: ref }) })
  assert.equal(links.length, 1)
  assert.equal(links[0].matchStatus, 'suggested')
  return { ...actor, linkId: links[0].id, decision: 'confirmed' as const, idempotencyKey: ref }
}
async function read(id: string) {
  const { orders } = await serviceA.getPlanLifecycle(userId, 'plan-' + id)
  assert.equal(orders.length, 1)
  const order = orders[0]
  const filled = order.executionLinks.reduce((sum, link) =>
    sum + (link.matchStatus === 'confirmed' ? Math.abs(link.transaction?.quantity ?? 0) : 0), 0)
  return { ...order, filled }
}
const code = (error: unknown) => String((error as { code?: string })?.code ?? (error as Error)?.message ?? '')

test('三并发（跨服务实例、同库）：全部按原语义完成，事务体不重叠，无超时', async t => {
  resetSpans(); resetHooks()
  const id = 'q3'
  await draft(id)
  const fill = await suggest(id, 'fill', 40)
  const observation = await suggest(id, 'order')
  const callTimes: number[] = []
  const call = <T>(fn: () => Promise<T>) => { callTimes.push(performance.now()); return fn() }
  const at = performance.now()
  const pending = [
    call(() => serviceA.decide(fill)),
    call(() => serviceB.decide(observation)),
    call(() => serviceA.decide(observation)),
  ]
  const settleTimes = await Promise.all(pending.map(p => p.then(() => performance.now(), () => performance.now())))
  const settled = await Promise.allSettled(pending)
  const ms = Math.ceil(performance.now() - at)
  const outcomes = settled.map(s => s.status === 'fulfilled' ? 'fulfilled' : 'rejected:' + code((s as PromiseRejectedResult).reason))
  const concurrentInitiation = Math.max(...callTimes) < Math.min(...settleTimes)
  const receipt = { variant: 'd47e-patched-installed-dist', distSha256: loadedSha, ms, outcomes,
    concurrentInitiation, bodiesOverlap: bodiesOverlap(),
    spans: spans.map(s => ({ id: s.id, start: Math.round(s.start), end: Number.isNaN(s.end) ? null : Math.round(s.end) })) }
  t.diagnostic('D47E_QUEUE ' + JSON.stringify(receipt))
  assert.deepEqual(outcomes, ['fulfilled', 'fulfilled', 'fulfilled'], JSON.stringify(receipt))
  assert.equal(spans.length, 3, JSON.stringify(receipt))
  assert.equal(concurrentInitiation, true, '三次 decide 必须仍然并发发起：' + JSON.stringify(receipt))
  assert.equal(bodiesOverlap(), false, '事务体不得重叠：' + JSON.stringify(receipt))
  assert.ok(optsSeen.every(o => o === undefined), '交互事务不得新增任何超时/隔离级别选项')
  const order = await read(id)
  assert.equal(order.status, 'partially_filled')
  assert.equal(order.filled, 40)
  assert.equal(order.events.length, 2)
  assert.equal(order.executionLinks.filter(l => l.matchStatus === 'confirmed').length, 2)
})

test('取消与迟到：两种次序都只记一次取消，草案不被重开', async () => {
  for (const cancelFirst of [true, false]) {
    resetSpans(); resetHooks()
    const id = cancelFirst ? 'cancel-first' : 'observe-first'
    await draft(id)
    const observation = await suggest(id, 'order')
    await serviceA.decide(await suggest(id, 'fill', 40))
    const cancel = () => serviceB.appendLifecycleEvent({ ...actor, gridOrderDraftId: id,
      eventType: 'cancelled', idempotencyKey: 'cancel', occurredAt: time(12) })
    const observe = () => serviceA.decide(observation)
    const outcomes = await Promise.allSettled(cancelFirst ? [cancel(), observe()] : [observe(), cancel()])
    const cancellation = outcomes[cancelFirst ? 0 : 1]
    const observed = outcomes[cancelFirst ? 1 : 0]
    assert.equal(cancellation.status, 'fulfilled')
    if (observed.status === 'rejected') assert.equal(code((observed as PromiseRejectedResult).reason), 'DRAFT_NOT_ELIGIBLE')
    assert.equal(bodiesOverlap(), false, '取消与迟到的事务体不得重叠')
    const order = await read(id)
    assert.equal(order.status, 'cancelled')
    assert.equal(order.filled, 40)
    assert.equal(order.events.filter(e => e.eventType === 'cancelled').length, 1)
    const committed = observed.status === 'fulfilled'
    assert.equal(order.events.filter(e => e.sourceType === 'broker_observation').length, committed ? 1 : 0)
    assert.equal(order.executionLinks.find(l => l.id === observation.linkId)?.matchStatus, committed ? 'confirmed' : 'suggested')
  }
})

test('超额拒绝与异常放行：原错误码原样传出，队列可靠释放', async () => {
  resetSpans(); resetHooks()
  const id = 'ceiling'
  await draft(id)
  const first = await suggest(id, 'one', 60)
  const second = await suggest(id, 'two', 60)
  const results = await Promise.allSettled([serviceA.decide(first), serviceB.decide(second)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const lost = results.findIndex(r => r.status === 'rejected')
  assert.equal(code((results[lost] as PromiseRejectedResult).reason), 'DRAFT_QUANTITY_EXCEEDED', '失败必须原样传出')
  assert.equal(bodiesOverlap(), false)
  const order = await read(id)
  assert.equal(order.status, 'partially_filled')
  assert.equal(order.filled, 60)
  assert.equal(order.events.length, 1)
  assert.equal(order.executionLinks.find(l => l.id === [first, second][lost].linkId)?.matchStatus, 'suggested')
  await draft('after-release')
  const at = performance.now()
  const released = await serviceA.appendLifecycleEvent({ ...actor, gridOrderDraftId: 'after-release',
    eventType: 'accepted', idempotencyKey: 'release-probe' })
  assert.equal(released.eventType, 'accepted')
  assert.ok(performance.now() - at < 3000, '队列在异常后未及时释放')
})

test('同一服务的所有竞争入口（decide 与 appendLifecycleEvent）共用同一队列', async () => {
  resetSpans(); resetHooks()
  const id = 'mixed'
  await draft(id)
  const fill = await suggest(id, 'fill', 40)
  const outcomes = await Promise.allSettled([
    serviceA.decide(fill),
    serviceB.appendLifecycleEvent({ ...actor, gridOrderDraftId: id, eventType: 'cancelled',
      idempotencyKey: 'mixed-cancel', occurredAt: time(12) }),
  ])
  assert.equal(bodiesOverlap(), false, '不同入口的事务体不得重叠')
  assert.equal(outcomes.some(o => o.status === 'rejected' && /timed out/i.test(String((o as PromiseRejectedResult).reason?.message ?? ''))), false)
  const order = await read(id)
  assert.equal(order.status, 'cancelled')
  const committed = outcomes[0].status === 'fulfilled'
  assert.equal(order.events.length, committed ? 2 : 1)
  assert.equal(order.executionLinks.find(l => l.id === fill.linkId)?.matchStatus, committed ? 'confirmed' : 'suggested')
})

test('真实嵌套：同一调用栈再次进入本服务立即报类型冲突，不开第二独立交易，不死锁', async t => {
  resetSpans(); resetHooks()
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
  const outerOutcome = settled[0].status === 'fulfilled' ? 'fulfilled' : 'rejected:' + code((settled[0] as PromiseRejectedResult).reason)
  const receipt = { ms, spans: spans.length, outerOutcome, nestedCode: code(nestedError),
    nestedStatus: (nestedError as { statusCode?: number })?.statusCode ?? null }
  t.diagnostic('D47E_NESTED ' + JSON.stringify(receipt))
  assert.equal(spans.length, 1, '内层不得开第二独立交易：' + JSON.stringify(receipt))
  assert.equal(outerOutcome, 'fulfilled', '外层必须正常完成：' + JSON.stringify(receipt))
  assert.equal(code(nestedError), 'PLAN_EXECUTION_INTERACTIVE_TRANSACTION_REENTRANT', JSON.stringify(receipt))
  assert.equal((nestedError as { statusCode?: number })?.statusCode, 409, JSON.stringify(receipt))
  assert.ok(ms < 2000, '嵌套不得死锁或等待事务超时：' + JSON.stringify(receipt))
  const innerOrder = await read(inner)
  assert.equal(innerOrder.events.length, 0, '被拒绝的内层不得留下任何业务副作用')
})

test('退出后代：外层事务结束后，继承旧上下文的异步后代正常排队并成功', async t => {
  resetSpans(); resetHooks()
  const outer = 'desc-outer'
  const inner = 'desc-inner'
  await draft(outer)
  await draft(inner)
  const link = await suggest(outer, 'fill', 40)
  let startDescendant!: () => void
  const gate = new Promise<void>((resolve) => { startDescendant = resolve })
  descendantFactory = async () => {
    await gate
    return serviceA.appendLifecycleEvent({ ...actor, gridOrderDraftId: inner,
      eventType: 'accepted', idempotencyKey: 'desc-accept' })
  }
  const outerSettled = await Promise.allSettled([serviceA.decide(link)])
  assert.equal(outerSettled[0].status, 'fulfilled')
  assert.ok(descendantPromise, '后代必须在事务体内被创建')
  startDescendant()
  const descSettled = await Promise.allSettled([descendantPromise!])
  const receipt = { spans: spans.length, outerEnd: Math.round(spans[0].end), descStart: Math.round(spans[1]?.start ?? -1),
    descOutcome: descSettled[0].status === 'fulfilled' ? 'fulfilled' : 'rejected:' + code((descSettled[0] as PromiseRejectedResult).reason) }
  t.diagnostic('D47E_DESCENDANT ' + JSON.stringify(receipt))
  assert.equal(descSettled[0].status, 'fulfilled', '退出后的后代必须正常排队：' + JSON.stringify(receipt))
  assert.equal(spans.length, 2, JSON.stringify(receipt))
  assert.ok(spans[1].start > spans[0].end, '后代事务必须在外层结束之后进入：' + JSON.stringify(receipt))
  assert.equal(bodiesOverlap(), false)
  const innerOrder = await read(inner)
  assert.equal(innerOrder.events.filter(e => e.eventType === 'accepted').length, 1)
})

test('异常释放：外层事务失败后，继承旧上下文的异步后代仍正常排队', async t => {
  resetSpans(); resetHooks()
  const outer = 'exc-outer'
  const inner = 'exc-inner'
  await draft(outer)
  await draft(inner)
  const first = await suggest(outer, 'one', 60)
  const second = await suggest(outer, 'two', 60)
  await serviceA.decide(first)
  let startDescendant!: () => void
  const gate = new Promise<void>((resolve) => { startDescendant = resolve })
  descendantFactory = async () => {
    await gate
    return serviceA.appendLifecycleEvent({ ...actor, gridOrderDraftId: inner,
      eventType: 'accepted', idempotencyKey: 'exc-accept' })
  }
  const failed = await Promise.allSettled([serviceB.decide(second)])
  assert.equal(failed[0].status, 'rejected')
  assert.equal(code((failed[0] as PromiseRejectedResult).reason), 'DRAFT_QUANTITY_EXCEEDED')
  assert.ok(descendantPromise, '后代必须在失败事务体内被创建')
  startDescendant()
  const descSettled = await Promise.allSettled([descendantPromise!])
  const receipt = { spans: spans.length,
    descOutcome: descSettled[0].status === 'fulfilled' ? 'fulfilled' : 'rejected:' + code((descSettled[0] as PromiseRejectedResult).reason) }
  t.diagnostic('D47E_EXCEPTION_RELEASE ' + JSON.stringify(receipt))
  assert.equal(descSettled[0].status, 'fulfilled', '异常后队列必须已释放：' + JSON.stringify(receipt))
  const innerOrder = await read(inner)
  assert.equal(innerOrder.events.filter(e => e.eventType === 'accepted').length, 1)
})

test('同键原答与审计语义不变：不新增事件，原收据逐字保留', async () => {
  resetSpans(); resetHooks()
  const id = 'idem'
  await draft(id)
  const link = await suggest(id, 'fill', 40)
  const first = await serviceA.decide(link)
  const again = await serviceA.decide({ ...link })
  assert.equal(again.id, first.id)
  assert.equal(again.matchStatus, 'confirmed')
  const order = await read(id)
  assert.equal(order.events.length, 1, '同键重放不得新增事件')
  assert.equal(order.filled, 40)
  assert.equal(order.status, 'partially_filled')
  assert.equal(order.events[0].sourceType, 'transaction')
  assert.equal(order.events[0].metadata.confirmedBy, 'fixture')
  assert.deepEqual(order.events[0].evidenceRefs, ['transaction:' + id + '-fill'])
  const decided = order.executionLinks.find(l => l.id === link.linkId)
  assert.equal(decided?.matchStatus, 'confirmed')
  assert.ok((decided?.evidenceRefs ?? []).some(r => String(r).startsWith('decision:v1:')), '决策收据必须保留')
  assert.ok(optsSeen.every(o => o === undefined), '交互事务不得新增任何超时/隔离级别选项')
})

test('不同 Prisma 实例与不同库：不互相阻塞', async () => {
  resetSpans(); resetHooks()
  const otherFile = '/work/C/other.db'
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'],
    { timeout: 15000, env: { ...process.env, DATABASE_URL: 'file:' + otherFile } })
  const { PrismaClient } = await import('@prisma/client')
  const clientB = new PrismaClient({ datasources: { db: { url: 'file:' + otherFile + '?connection_limit=1' } } })
  try {
    const id = 'held'
    await draft(id)
    const link = await suggest(id, 'fill', 40)
    holdNext = true
    const entered = new Promise<void>((resolve) => { enteredResolve = resolve })
    const pending = serviceA.decide(link)
    await entered
    const at = performance.now()
    await clientB.$transaction(async (tx: any) => { await tx.$queryRawUnsafe('SELECT 1') })
    const elapsed = Math.ceil(performance.now() - at)
    assert.ok(elapsed < 2000, '另一 Prisma 实例 / 另一库被本服务队列阻塞：' + elapsed)
    releaseResolve?.()
    await pending
    assert.equal(spans.length, 1, '本服务队列只应记录自身事务')
  } finally {
    await clientB.$disconnect()
  }
})
