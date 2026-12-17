import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, statfsSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Prisma, PrismaClient } from '@prisma/client'
import { beginWriterDrain, drainWriterWork, installWriterDrain } from '../src/startupRecovery.js'

const root = realpathSync(fileURLToPath(new URL('.', import.meta.url)))
assert.equal(root, '/work/C/backend/tests')
assert.equal(statfsSync(root).type, 0x01021994) // TMPFS_MAGIC
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
const dir = mkdtempSync(root + '/operation-')
const file = dir + '/race.db'
const db = new PrismaClient({ datasourceUrl: 'file:' + file + '?connection_limit=2' })
test.after(async () => {
  await db.$disconnect()
  rmSync(dir, { recursive: true })
})
const [main] = await db.$queryRaw<Array<{ file: string }>>`PRAGMA database_list`
assert.equal(main.file, file)

// 只建认领、终态与反关联条件涉及的合成表，缺省值取自候选 Prisma 元数据。
for (const name of ['Operation', 'OperationTask', 'DailyReviewRun', 'AlertEvent']) {
  const model = Prisma.dmmf.datamodel.models.find(m => m.name === name)!
  const fields = model.fields.filter(f => f.kind === 'scalar').map(f => {
    const type = ({ DateTime: 'DATETIME', Boolean: 'BOOLEAN', Int: 'INTEGER', Float: 'REAL' } as Record<string, string>)[f.type] ?? 'TEXT'
    const value = typeof f.default === 'string' ? "'" + f.default.replaceAll("'", "''") + "'"
      : typeof f.default === 'number' || typeof f.default === 'boolean' ? Number(f.default)
      : f.type === 'DateTime' && f.hasDefaultValue ? 'CURRENT_TIMESTAMP' : null
    return '"' + f.name + '" ' + type + (f.isId ? ' PRIMARY KEY' : '') +
      (value === null ? '' : ' DEFAULT ' + value)
  })
  await db.$executeRawUnsafe('CREATE TABLE "' + name + '" (' + fields.join(',') + ')')
}
await db.$executeRawUnsafe('CREATE UNIQUE INDEX task_key ON OperationTask(operationId,idempotencyKey)')
await db.$executeRawUnsafe('CREATE TABLE SyntheticAdvice (owner TEXT PRIMARY KEY)')

function latch() {
  let open!: () => void
  const wait = new Promise<void>(resolve => { open = resolve })
  return { open, wait }
}
let beforeClaim: (() => Promise<void>) | undefined
let beforeAdvice: (() => Promise<void>) | undefined
let generate: (userId: string) => Promise<void>
let business: () => Promise<void> = async () => {}
const effects: string[] = []
const wins: number[] = []
db.$use(async (params, next) => {
  if (params.model === 'Operation' && params.action === 'updateMany' &&
      params.args.where.type === 'generate_daily_advice' && params.args.data.progressMessage &&
      params.args.data.recoveryJson && !params.args.data.status) await beforeAdvice?.()
  if (params.model !== 'Operation' || params.action !== 'updateMany' ||
      params.args.data.status !== 'running') return next(params)
  await beforeClaim?.()
  const result = await next(params)
  wins.push(result.count)
  return result
})
installWriterDrain(db)
const io = {
  prisma: db,
  ensureUser: async () => {},
  analysisService: {
    async generateInvestmentSuggestions(userId: string) {
      await generate(userId)
      return { artifactRefs: ['synthetic-advice'] }
    },
  },
  volatilitySleeveService: {
    async generateDailyAnalysis({ operationId }: { operationId: string }) {
      effects.push(operationId)
      await business()
      return { analyzedAllocations: 0, blockedCount: 0, draftCount: 0 }
    },
  },
}
Object.assign(globalThis, { r2RaceIO: io })
const { registerHooks } = createRequire(import.meta.url)('node:module')
const hooks = registerHooks({
  resolve(id: string, context: { parentURL?: string }, next: (id: string) => unknown) {
    if (!context.parentURL?.includes('/operation/operationService.ts') || id === './operationLease.js' ||
        id === '../../startupRecovery.js' || id === 'crypto' || id.startsWith('node:')) return next(id)
    const name = id === '../../utils/user.js' ? 'ensureUser' : id.split('/').at(-1)!.replace(/\.js$/, '')
    assert.match(name, /^[a-zA-Z]+$/)
    const code = 'export const ' + name + ' = globalThis.r2RaceIO.' + name
    return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true }
  },
})
const { OperationService } = await import('../src/services/operation/operationService.js')
hooks.deregister()
Reflect.deleteProperty(globalThis, 'r2RaceIO')

const seed = (id: string) => db.operation.create({ data: {
  id, type: 'volatility_sleeve_daily_analysis', userId: 'fixture', inputJson: '{"userId":"fixture"}',
  requestedAt: new Date('2026-01-01T00:00:00Z'),
} })
const service = () => new OperationService(() => new Date('2026-01-01T00:01:00Z'))

test('真实 SQLite 两个实例扫描同一 ID，只有一次认领、一次业务调用和一条子任务', { timeout: 5000 }, async () => {
  await seed('race')
  const ready = latch()
  let attempts = 0
  beforeClaim = async () => {
    if (++attempts === 2) ready.open()
    await ready.wait
  }
  const results = await Promise.all([service().runNextQueuedOperation(), service().runNextQueuedOperation()])
  beforeClaim = undefined
  assert.equal(attempts, 2)
  assert.deepEqual(wins.sort(), [0, 1])
  assert.equal(results.filter(r => r.claimed).length, 1)
  assert.deepEqual(effects, ['race'])
  assert.equal(await db.operationTask.count({ where: { operationId: 'race', status: 'completed' } }), 1)
  assert.equal((await service().getOperation('race')).status, 'completed')
})

test('扫描后取消赢得 CAS，后台不得启动业务或新增子任务', async () => {
  await seed('cancel')
  beforeClaim = async () => {
    beforeClaim = undefined
    await service().cancelOperation('cancel')
  }
  assert.equal((await service().recoverInterruptedOperations()).recoveredCount, 0)
  assert.equal((await service().getOperation('cancel')).status, 'cancelled')
  assert.equal(await db.operationTask.count({ where: { operationId: 'cancel' } }), 0)
  assert.deepEqual(effects, ['race'])
})

const adviceService = new OperationService(() => new Date('2040-01-01T00:00:00Z'))
async function adviceTerminal(id: string) {
  for (let i = 0; i < 100; i++) {
    const row = await adviceService.getOperation(id)
    if (['cancelled', 'completed', 'failed'].includes(row.status)) return row
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw Error('未读回终态')
}

test('生成前取消胜出：不调用业务，不写建议', { timeout: 5000 }, async () => {
  const ready = latch()
  const release = latch()
  let calls = 0
  generate = async () => { calls++ }
  beforeAdvice = async () => { ready.open(); await release.wait }
  const row = await adviceService.startGenerateDailyAdviceOperation({ userId: 'early' })
  await ready.wait
  try {
    assert.equal((await adviceService.cancelOperation(row.id)).status, 'cancelling')
  } finally {
    beforeAdvice = undefined
    release.open()
  }
  assert.equal((await adviceTerminal(row.id)).status, 'cancelled')
  assert.equal(calls, 0)
  assert.deepEqual(await db.$queryRaw`SELECT owner FROM SyntheticAdvice`, [])
})

for (const fail of [false, true]) {
  test('进入生成后拒绝取消，已写入时终态为' + (fail ? '失败' : '完成'), { timeout: 5000 }, async () => {
    const entered = latch()
    const release = latch()
    const userId = fail ? 'failed' : 'success'
    generate = async owner => {
      await db.$executeRaw`INSERT INTO SyntheticAdvice(owner) VALUES (${owner})`
      entered.open()
      await release.wait
      if (fail) throw Error('SYNTHETIC_AFTER_WRITE')
    }
    const row = await adviceService.startGenerateDailyAdviceOperation({ userId })
    await entered.wait
    try {
      await assert.rejects(adviceService.cancelOperation(row.id),
        { code: 'ADVICE_CANCELLATION_CLOSED', statusCode: 409 })
      const current = await adviceService.getOperation(row.id)
      assert.equal(current.status, 'running')
      assert.equal(current.cancelRequested, false)
    } finally {
      release.open()
    }
    const terminal = await adviceTerminal(row.id)
    assert.equal(terminal.status, fail ? 'failed' : 'completed')
    assert.equal(terminal.cancelRequested, false)
    assert.deepEqual(await db.$queryRaw`SELECT owner FROM SyntheticAdvice WHERE owner = ${userId}`, [{ owner: userId }])
  })
}

test('停机拒绝新派发，排空等到后台业务结束及终态提交', { timeout: 5000 }, async () => {
  await seed('drain')
  await seed('waiting')
  const entered = latch()
  const finish = latch()
  business = async () => { entered.open(); await finish.wait }
  const s = service()
  assert.deepEqual((await s.recoverInterruptedOperations({ take: 1 })).operationIds, ['drain'])
  await entered.wait
  beginWriterDrain()
  assert.equal((await s.recoverInterruptedOperations()).recoveredCount, 0)
  assert.equal((await s.runNextQueuedOperation()).claimed, false)
  await assert.rejects(s.startCheckAlertsOperation({ userId: 'fixture' }), /WRITER_STOPPING/)
  let sealed = false
  const draining = drainWriterWork().then(() => { sealed = true })
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.equal(sealed, false)
    assert.equal((await s.getOperation('drain')).status, 'running')
  } finally {
    finish.open()
    await draining
  }
  await assert.rejects(s.getOperation('waiting'), /WRITER_DRAINED/)
  const reader = new PrismaClient({ datasourceUrl: 'file:' + file + '?connection_limit=1' })
  try {
    const statuses = await reader.operation.findMany({ where: { id: { in: ['drain', 'waiting'] } },
      orderBy: { id: 'asc' }, select: { status: true } })
    assert.deepEqual(statuses.map(r => r.status), ['completed', 'queued'])
    assert.deepEqual(effects, ['race', 'drain'])
  } finally {
    await reader.$disconnect()
  }
})
