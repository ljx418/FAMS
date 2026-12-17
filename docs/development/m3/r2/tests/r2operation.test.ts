import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { leaseMs, queueTypes } from '../src/services/operation/operationLease.js'

// 仅替代存储与业务 I/O。真正执行 OperationService 的扫描、认领、回调及终态分支。
type Row = Record<string, any>
const base = Date.parse('2030-01-02T03:00:00Z')
let clock = base
const rows: Row[] = []
const tasks: Row[] = []
const calls: string[] = []
let beforeWrite: (() => void) | undefined
let duringRun: (() => Promise<void>) | undefined

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every((w: Row) => matches(row, w))
    if (key === 'OR') return value.some((w: Row) => matches(row, w))
    const actual = row[key]
    if (value instanceof Date) return actual instanceof Date && +actual === +value
    if (!value || typeof value !== 'object') return actual === value
    return Object.entries(value as Row).every(([op, expected]) => {
      switch (op) {
        case 'in': return expected.includes(actual)
        case 'not': return actual !== expected
        case 'none': return actual.length === 0
        case 'gt': return actual != null && actual > expected
        case 'gte': return actual != null && actual >= expected
        case 'lt': return actual != null && actual < expected
        case 'lte': return actual != null && actual <= expected
        default: throw Error('未覆盖查询条件 ' + op)
      }
    })
  })
}

function table(records: Row[]) {
  return {
    async findMany({ where, take }: Row) {
      return structuredClone(records.filter(r => matches(r, where)).slice(0, take))
    },
    async findFirst({ where }: Row) { return structuredClone(records.find(r => matches(r, where))) },
    async findUnique({ where }: Row) { return structuredClone(records.find(r => matches(r, where))) },
    async updateMany({ where, data }: Row) {
      const step = beforeWrite
      beforeWrite = undefined
      step?.()
      const selected = records.filter(r => matches(r, where))
      for (const row of selected) Object.assign(row, data)
      return { count: selected.length }
    },
    async create({ data }: Row) {
      const task = { ...data, id: String(tasks.length) }
      tasks.push(task)
      rows.find(r => r.id === data.operationId)!.tasks.push(task)
      return task
    },
    async update({ where, data }: Row) {
      Object.assign(records.find(r => matches(r, where))!, data)
    },
  }
}
const db = {
  operation: table(rows), operationTask: table(tasks),
  $transaction: (f: (tx: unknown) => unknown) => f(db),
}
const io = {
  prisma: db,
  volatilitySleeveService: {
    async generateDailyAnalysis({ operationId }: Row) {
      calls.push(operationId)
      await duringRun?.()
      return { analyzedAllocations: 0, blockedCount: 0, draftCount: 0 }
    },
  },
}
Object.assign(globalThis, { r2OperationIO: io })
const { registerHooks } = createRequire(import.meta.url)('node:module')
const hooks = registerHooks({
  resolve(id: string, context: { parentURL?: string }, next: (id: string) => unknown) {
    if (!context.parentURL?.includes('/operation/operationService.ts') ||
        id === './operationLease.js' || id === '../../startupRecovery.js' || id === 'crypto' || id.startsWith('node:')) return next(id)
    const name = id === '../../utils/user.js' ? 'ensureUser' : id.split('/').at(-1)!.replace(/\.js$/, '')
    if (!/^[a-zA-Z]+$/.test(name)) throw Error('未经隔离的依赖 ' + id)
    const code = 'export const ' + name + ' = globalThis.r2OperationIO.' + name
    return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true }
  },
})
const { OperationService } = await import('../src/services/operation/operationService.js')
hooks.deregister()
Reflect.deleteProperty(globalThis, 'r2OperationIO')

function seed(id: string, changes: Row = {}) {
  const row: Row = {
    id, userId: 'fixture', type: 'volatility_sleeve_daily_analysis', status: 'queued',
    parentOperationId: null, requestedAt: new Date(base), updatedAt: new Date(base),
    startedAt: null, completedAt: null, cancelRequested: false, progressPct: 0,
    inputJson: '{"userId":"fixture"}', resultJson: '{}', errorSummary: null,
    errorJson: '{}', artifactRefsJson: '[]', recoveryJson: '{}', idempotencyKey: null,
    leaseOwner: null, leaseToken: null, leaseExpiresAt: null, heartbeatAt: null,
    dailyReviewRun: null, tasks: [], childOperations: [], alertEvents: [], ...changes,
  }
  rows.push(row)
  return row
}
const service = () => new OperationService(() => new Date(clock))
test.beforeEach(() => {
  clock = base
  rows.length = tasks.length = calls.length = 0
  beforeWrite = duringRun = undefined
})

test('旧运行、未知类型、坏关联和未来时间不抢占启动恢复名额', async () => {
  assert.equal(new Set(queueTypes).size, 12)
  for (const type of queueTypes) seed(type, { type, status: 'running', leaseExpiresAt: new Date(base - 1) })
  seed('unknown', { type: 'unknown' })
  seed('review', { dailyReviewRun: { id: 'foreign' } })
  seed('child', { parentOperationId: 'missing' })
  seed('bad', { inputJson: '{"userId":"other"}' })
  seed('broken', { inputJson: '{' })
  seed('future', { requestedAt: new Date(base + 1) })
  seed('live', { leaseOwner: 'other', leaseToken: 'token', leaseExpiresAt: new Date(base + 100) })
  seed('expired', { leaseOwner: 'other', leaseToken: 'token', leaseExpiresAt: new Date(base - 1) })
  seed('started', { startedAt: new Date(base - 1) })
  const frozen = structuredClone(rows)
  const good = seed('ready')
  assert.deepEqual(await service().recoverInterruptedOperations({ take: 1 }),
    { recoveredCount: 1, expiredCount: 0, operationIds: ['ready'] })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(good.status, 'completed')
  assert.deepEqual(rows.slice(0, -1), frozen)
  assert.deepEqual(calls, ['ready'])
  assert.equal((await service().recoverInterruptedOperations()).recoveredCount, 0)
  assert.equal((await service().getOperation('unknown')).id, 'unknown')
})

test('并发取队只认领一次，已完成 ID 不重放', async () => {
  const row = seed('one')
  const results = await Promise.all([service().runNextQueuedOperation(), service().runNextQueuedOperation()])
  assert.equal(results.filter(r => r.claimed).length, 1)
  assert.equal(row.status, 'completed')
  await service().executeQueuedOperation(row.id)
  assert.deepEqual(calls, ['one'])
  assert.equal(tasks.length, 1)
})

test('扫描至认领间的取消、换类型、换令牌及终态均不能穿透', async () => {
  for (const change of [{ cancelRequested: true }, { type: 'stock_screener_full_scan' },
    { leaseToken: 'other' }, { status: 'completed' }, { inputJson: '{}' }, { dailyReviewRun: {} }]) {
    rows.length = 0
    const row = seed('race')
    beforeWrite = () => Object.assign(row, change)
    assert.equal((await service().recoverInterruptedOperations()).recoveredCount, 0)
  }
  assert.equal(tasks.length + calls.length, 0)
})

test('过窗只终止未启动任务，边界可认领，过期运行不标失败', async () => {
  const old = seed('old', { requestedAt: new Date(base - 101) })
  const active = seed('active', { status: 'running', requestedAt: new Date(base - 101) })
  seed('edge', { requestedAt: new Date(base - 100) })
  const result = await service().recoverInterruptedOperations({ maxAgeMs: 100, expireOlder: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(result, { recoveredCount: 1, expiredCount: 1, operationIds: ['edge'] })
  assert.equal(old.status, 'failed')
  assert.equal(active.status, 'running')
})

test('运行取消先请求，再由持有者确认；排队取消不执行', async () => {
  const s = service()
  seed('queued')
  assert.equal((await s.cancelOperation('queued')).status, 'cancelled')
  const row = seed('live')
  duringRun = async () => {
    assert.equal((await s.cancelOperation(row.id)).status, 'cancelling')
  }
  await s.runNextQueuedOperation()
  assert.equal(row.status, 'cancelled')
  assert.equal(tasks[0].status, 'cancelled')
  assert.deepEqual(calls, ['live'])
})

test('过期或换主后迟到任务回调不能写子任务、终态或续租', async () => {
  for (const tokenChanged of [true, false]) {
    rows.length = tasks.length = 0
    const row = seed('lost')
    duringRun = async () => {
      if (tokenChanged) row.leaseToken = 'replacement'
      else clock += leaseMs
    }
    await service().runNextQueuedOperation()
    assert.equal(row.status, 'running')
    assert.equal(tasks[0].status, 'running')
    assert.equal(+row.heartbeatAt, base)
    assert.equal((await service().recoverInterruptedOperations()).recoveredCount, 0)
  }
})

test('时钟倒退、无效时钟与非法恢复窗口拒绝；摘要缓存精确到期', async () => {
  const s = service()
  const read = () => s.listOperations({ userId: 'fixture', summaryOnly: true })
  await read()
  clock += 2999
  await read()
  clock++
  await read()
  assert.deepEqual(s.getSummaryCacheStats(), { hits: 1, misses: 2 })
  clock--
  await assert.rejects(read, /CLOCK_INVALID/)
  clock = NaN
  await assert.rejects(service().recoverInterruptedOperations(), /CLOCK_INVALID/)
  clock = base
  await assert.rejects(service().recoverInterruptedOperations({ maxAgeMs: -1 }), /INVALID_RECOVERY_WINDOW/)
})

test('长任务定期续约；换主、过期和终态后迟到心跳无效', async t => {
  const schedule = globalThis.setInterval
  let beat: () => Promise<void>
  t.mock.method(globalThis, 'setInterval', (callback: () => Promise<void>, delay: number) => {
    assert.equal(delay, leaseMs / 3)
    beat = callback
    return schedule(() => {}, delay)
  })
  for (const mode of ['complete', 'expired', 'replaced']) {
    rows.length = tasks.length = 0
    clock = base
    const row = seed(mode)
    duringRun = async () => {
      clock += leaseMs / 3
      await beat()
      assert.equal(+row.leaseExpiresAt, clock + leaseMs)
      if (mode === 'complete') {
        clock = base + leaseMs
        return
      }
      if (mode === 'replaced') row.leaseToken = 'next'
      else clock += leaseMs
      const prior = structuredClone(row)
      await beat()
      assert.deepEqual(row, prior)
    }
    await service().runNextQueuedOperation()
    assert.equal(row.status, mode === 'complete' ? 'completed' : 'running')
    const prior = structuredClone(row)
    await beat!()
    assert.deepEqual(row, prior)
  }
})

test('取消扫描后租约变更不连带取消子任务；未知类型保持原样', async () => {
  const row = seed('changed', { status: 'running', leaseOwner: 'first', leaseToken: 'a',
    heartbeatAt: new Date(clock), startedAt: new Date(clock), leaseExpiresAt: new Date(clock + leaseMs) })
  tasks.push({ id: 'child', operationId: row.id, status: 'running' })
  beforeWrite = () => { row.leaseToken = 'b' }
  assert.equal((await service().cancelOperation(row.id)).status, 'running')
  assert.equal(row.cancelRequested, false)
  assert.equal(tasks[0].status, 'running')
  const unknown = seed('unregistered', { type: 'unregistered' })
  await assert.rejects(service().cancelOperation(unknown.id), /REQUIRES_TYPE_OWNER/)
  assert.equal(unknown.status, 'queued')
})
