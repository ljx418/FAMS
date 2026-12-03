import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import { databaseConfig, prisma } from '../db/prisma.js'
import { errorHandler } from '../middleware/errorHandler.js'
import { operationService } from '../services/operation/operationService.js'
import { holdingsHistoryPreheatService } from '../services/market-data/holdingsHistoryPreheatService.js'
import { operationRoutes } from './operation.js'

const operationType = 'holdings_history_refresh'
const guardType = 'holdings_history_refresh_guard'
const sample = { assetId: 'synthetic-history', name: 'Synthetic history', symbol: 'SYN',
  beforeLastDate: '2000-01-01', afterLastDate: '2000-01-02', insertedRows: 1, status: 'refreshed' as const,
  source: 'eastmoney_cumulative_nav', errorCode: null,
  requiredSessionDate: null, observedSessionDate: '2000-01-02', decisionAt: '2000-01-02T08:00:00.000Z',
  calendarVersion: null, freshnessStatus: 'calendar_unverified' as const, blockingReason: 'calendar_unverified',
  inputIdentityHash: '0'.repeat(64) }
const partialResult = JSON.stringify({ items: [sample] })

function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

async function newUser() {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1', 'This test requires an explicit disposable database')
  const url = process.env.DATABASE_URL || ''
  assert.match(url, /^file:\/tmp\/fams-history-preheat\.[A-Za-z0-9_-]+\.db$/)
  assert.equal(databaseConfig.sqlitePath, url.slice('file:'.length), 'resolved database must be the exact disposable path')
  const userId = `history-test-${randomUUID()}`
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.invalid`, passwordHash: 'test-only', name: 'Isolated history test' } })
  return userId
}

async function waitForGuardRelease(userId: string) {
  const until = performance.now() + 3000
  do {
    const guard = await prisma.operation.findFirst({ where: { userId, type: guardType, idempotencyKey: userId } })
    if (!guard || guard.status === 'completed') return
    await delay(20)
  } while (performance.now() < until)
  assert.fail('the isolated preheat guard did not settle')
}

test.after(() => prisma.$disconnect())

test('two manual requests with different keys share one database-guarded task', { timeout: 10_000 }, async (t) => {
  const userId = await newUser()
  const { promise: waiting, resolve: release } = deferred()
  const { promise: running, resolve: entered } = deferred()
  let executions = 0
  t.mock.method(holdingsHistoryPreheatService, 'run', async () => {
    executions += 1
    entered()
    await waiting
    return { schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all', items: [] }
  })
  try {
    const results = await Promise.allSettled([
      operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'one' }),
      operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'two' }),
    ])
    const fulfilled = results.filter((item): item is PromiseFulfilledResult<any> => item.status === 'fulfilled')
    assert.equal(fulfilled.length, 2, JSON.stringify(results))
    assert.equal(fulfilled[0].value.id, fulfilled[1].value.id)
    await waitForWorker(running)
    assert.equal(executions, 1)
    const rows = await prisma.operation.findMany({ where: { userId, type: 'holdings_history_refresh' } })
    assert.equal(rows.length, 1)
  } finally {
    release()
    await waitForGuardRelease(userId)
  }
})

async function waitForWorker(ready: Promise<void>) {
  await Promise.race([ready, delay(3500, undefined, { ref: false }).then(() => {
    assert.fail('the isolated preheat worker did not reach its fixture barrier')
  })])
}

for (const workerEnding of ['returns', 'throws'] as const) {
  test(`leased preheat cancellation preserves items when the worker ${workerEnding}`, { timeout: 10_000 }, async (t) => {
    const userId = await newUser()
    const { promise: recorded, resolve: itemRecorded, reject: itemError } = deferred()
    // The detached worker can fail before the caller begins awaiting this signal.
    void recorded.catch(() => undefined)
    const { promise: waiting, resolve: release } = deferred()
    let rejectedWrite: unknown
    t.mock.method(holdingsHistoryPreheatService, 'run', async (input: Parameters<typeof holdingsHistoryPreheatService.run>[0]) => {
      try {
        await input.onItem!(sample, 1, 2)
        itemRecorded()
      } catch (error) {
        itemError(error)
        throw error
      }
      await waiting
      try { await prisma.$transaction(tx => input.beforeWrite!(tx)) } catch (error) { rejectedWrite = error }
      if (workerEnding === 'throws') throw new Error('synthetic worker error after cancellation')
      return { schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all', items: [sample] }
    })
    try {
      const started = await operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'cancel-live' })
      await waitForWorker(recorded)
      const cancelling = await operationService.cancelOperation(started.id)
      assert.equal(cancelling.status, 'cancelling')
      assert.equal(cancelling.cancelRequested, true)
      release()
      await waitForGuardRelease(userId)
      const cancelled = await operationService.getHoldingsHistoryRefreshOperation(started.id, userId)
      assert.equal(cancelled.status, 'cancelled')
      assert.equal(cancelled.leaseToken, null)
      assert(cancelled.completedAt)
      assert.equal(cancelled.progressCurrent, 1)
      assert.equal(cancelled.progressTotal, 2)
      assert.deepEqual(cancelled.result.items, [sample])
      assert.match(String(rejectedWrite), /holdings_history_guard_lease_lost/)
    } finally {
      release()
      await waitForGuardRelease(userId)
    }
  })
}

test('scoped expiry recovers only the matching preheat task and lease', { timeout: 10_000 }, async () => {
  const userId = await newUser()
  const otherUser = await newUser()
  const expired = new Date(Date.now() - 60_000)
  const future = new Date(Date.now() + 60_000)
  const leaseOwner = 'synthetic-old-worker'
  const oldLease = 'synthetic-old-lease'
  const currentLease = 'synthetic-current-lease'
  const base = { userId, type: operationType, leaseOwner, leaseToken: oldLease, leaseExpiresAt: expired, resultJson: partialResult }
  const old = await prisma.operation.create({ data: { ...base, status: 'cancelling', cancelRequested: true } })
  const running = await prisma.operation.create({ data: { ...base, status: 'running' } })
  const newer = await prisma.operation.create({ data: { ...base, status: 'cancelling', cancelRequested: true,
    leaseToken: currentLease, leaseExpiresAt: future } })
  const guard = await prisma.operation.create({ data: { ...base, type: guardType, idempotencyKey: userId,
    status: 'running', leaseToken: currentLease, leaseExpiresAt: future, resultJson: JSON.stringify({ activeOperationId: newer.id }) } })
  const unrelated = await prisma.operation.create({ data: { ...base, type: 'refresh_prices', status: 'cancelling', cancelRequested: true } })
  const terminal = await Promise.all(['completed', 'partial', 'failed'].map(status =>
    prisma.operation.create({ data: { ...base, status, completedAt: expired, errorSummary: 'original outcome' } })))

  await assert.rejects(operationService.getHoldingsHistoryRefreshOperation(old.id, otherUser), { statusCode: 404 })
  await assert.rejects(operationService.getHoldingsHistoryRefreshOperation(unrelated.id, userId), { statusCode: 404 })
  assert.equal((await prisma.operation.findUniqueOrThrow({ where: { id: old.id } })).status, 'cancelling')
  assert.equal((await prisma.operation.findUniqueOrThrow({ where: { id: unrelated.id } })).status, 'cancelling')

  const settled = await operationService.getHoldingsHistoryRefreshOperation(old.id, userId)
  assert.equal(settled.status, 'cancelled')
  assert.equal(settled.error.code, 'cancelled_after_lease_expiry')
  assert(settled.completedAt)
  assert.equal(settled.leaseToken, null)
  assert.deepEqual(settled.result.items, [sample])
  const failed = await operationService.getHoldingsHistoryRefreshOperation(running.id, userId)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.errorSummary, 'worker_lease_expired')
  assert.deepEqual(failed.result.items, [sample])
  const active = await operationService.getHoldingsHistoryRefreshOperation(newer.id, userId)
  assert.equal(active.status, 'cancelling')
  assert.equal(active.leaseToken, currentLease)
  const preservedGuard = await prisma.operation.findUniqueOrThrow({ where: { id: guard.id } })
  assert.equal(preservedGuard.status, 'running')
  assert.equal(preservedGuard.leaseToken, currentLease)
  for (const row of terminal) {
    const read = await operationService.getHoldingsHistoryRefreshOperation(row.id, userId)
    assert.equal(read.status, row.status)
    assert.equal(read.errorSummary, 'original outcome')
    assert.equal(read.completedAt?.getTime(), expired.getTime())
    assert.deepEqual(read.result.items, [sample])
  }
})

test('recovery releases the expired guard for its exact cancelled task', { timeout: 10_000 }, async () => {
  const userId = await newUser()
  const lease = { userId, leaseOwner: 'synthetic-recovery-worker', leaseToken: 'synthetic-recovery-lease',
    leaseExpiresAt: new Date(Date.now() - 60_000) }
  const old = await prisma.operation.create({ data: { ...lease, type: operationType, status: 'cancelling',
    cancelRequested: true, resultJson: partialResult } })
  const guard = await prisma.operation.create({ data: { ...lease, type: guardType, idempotencyKey: userId,
    status: 'running', resultJson: JSON.stringify({ activeOperationId: old.id }) } })
  assert.equal((await operationService.getHoldingsHistoryRefreshOperation(old.id, userId)).status, 'cancelled')
  const released = await prisma.operation.findUniqueOrThrow({ where: { id: guard.id } })
  assert.equal(released.status, 'completed')
  assert.equal(released.leaseExpiresAt, null)
})

test('replacement closes only the cancelled task still on its expired lease', { timeout: 10_000 }, async (t) => {
  const userId = await newUser()
  const leaseExpiresAt = new Date(Date.now() - 60_000)
  const lease = { userId, leaseOwner: 'synthetic-expired-worker', leaseToken: 'synthetic-expired-lease', leaseExpiresAt }
  const old = await prisma.operation.create({ data: { ...lease, type: operationType, status: 'cancelling',
    cancelRequested: true, resultJson: partialResult } })
  await prisma.operation.create({ data: { ...lease, type: guardType, idempotencyKey: userId,
    status: 'running', resultJson: JSON.stringify({ activeOperationId: old.id }) } })
  t.mock.method(holdingsHistoryPreheatService, 'run', async () =>
    ({ schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all', items: [] }))
  try {
    const replacement = await operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'new-lease' })
    assert.notEqual(replacement.id, old.id)
    await waitForGuardRelease(userId)
    const settledOld = await prisma.operation.findUniqueOrThrow({ where: { id: old.id } })
    assert.equal(settledOld.status, 'cancelled')
    assert.equal(settledOld.resultJson, partialResult)
    const settledNew = await operationService.getHoldingsHistoryRefreshOperation(replacement.id, userId)
    assert.equal(settledNew.status, 'completed')
    assert.notEqual(settledNew.leaseToken, old.leaseToken)
  } finally {
    await waitForGuardRelease(userId)
  }
})

test('guard replacement settles its old queued task even while the old task lease is still live', { timeout: 10_000 }, async (t) => {
  const userId = await newUser()
  const lease = { userId, leaseOwner: 'synthetic-previous-worker', leaseToken: 'synthetic-previous-token' }
  const oldTask = await prisma.operation.create({ data: { ...lease, type: operationType, status: 'queued',
    leaseExpiresAt: new Date(Date.now() + 60_000), resultJson: partialResult } })
  await prisma.operation.create({ data: { ...lease, type: guardType, idempotencyKey: userId, status: 'completed',
    resultJson: JSON.stringify({ activeOperationId: oldTask.id }) } })
  t.mock.method(holdingsHistoryPreheatService, 'run', async () =>
    ({ schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all', items: [] }))
  try {
    const replacement = await operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'replaces-queued' })
    assert.notEqual(replacement.id, oldTask.id)
    const settled = await prisma.operation.findUniqueOrThrow({ where: { id: oldTask.id } })
    assert.equal(settled.status, 'failed')
    assert.equal(settled.errorSummary, 'worker_lease_replaced')
    assert.equal(settled.leaseToken, null)
    assert.equal(settled.resultJson, partialResult)
  } finally {
    await waitForGuardRelease(userId)
  }
})

test('guard replacement handles only the same user, type and previous lease before expiry', { timeout: 10_000 }, async (t) => {
  const otherUser = await newUser()
  const leaseExpiresAt = new Date(Date.now() + 60_000)
  const leaseOwner = 'synthetic-previous-worker'
  const leaseToken = 'synthetic-previous-token'
  const variants = [
    { label: 'queued cancellation', task: { status: 'queued', cancelRequested: true }, expected: 'cancelled' },
    { label: 'running', task: { status: 'running' }, expected: 'running' },
    { label: 'cancelling', task: { status: 'cancelling', cancelRequested: true }, expected: 'cancelling' },
    ...['completed', 'partial', 'failed'].map(status => ({ label: status, task: { status }, expected: status })),
    { label: 'other user', task: { status: 'queued', userId: otherUser }, expected: 'queued' },
    { label: 'other type', task: { status: 'queued', type: 'refresh_prices' }, expected: 'queued' },
    { label: 'other lease token', task: { status: 'queued', leaseToken: 'synthetic-new-token' }, expected: 'queued' },
    { label: 'other lease owner', task: { status: 'queued', leaseOwner: 'synthetic-new-owner' }, expected: 'queued' },
  ]
  t.mock.method(holdingsHistoryPreheatService, 'run', async ({ userId }: { userId: string }) =>
    ({ schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all', items: [] }))
  for (const { label, task, expected } of variants) {
    const userId = await newUser()
    const oldTask = await prisma.operation.create({ data: { userId, type: operationType, leaseOwner, leaseToken,
      leaseExpiresAt, resultJson: partialResult, ...task } })
    await prisma.operation.create({ data: { userId, type: guardType, idempotencyKey: userId, status: 'completed',
      leaseOwner, leaseToken, resultJson: JSON.stringify({ activeOperationId: oldTask.id }) } })
    try {
      const replacement = await operationService.startHoldingsHistoryRefreshOperation({ userId, idempotencyKey: 'replacement-scope' })
      assert.notEqual(replacement.id, oldTask.id, label)
      const settled = await prisma.operation.findUniqueOrThrow({ where: { id: oldTask.id } })
      assert.equal(settled.status, expected, label)
      if (expected === 'cancelled') {
        assert.equal(settled.leaseToken, null, label)
        assert(settled.completedAt, label)
        assert.equal(settled.resultJson, partialResult, label)
        assert.equal(JSON.parse(settled.errorJson).code, 'cancelled_after_lease_replacement', label)
      } else {
        assert.deepEqual(settled, oldTask, label)
      }
    } finally {
      await waitForGuardRelease(userId)
    }
  }
})

test('direct cancellation preserves only preheat item counters', { timeout: 10_000 }, async () => {
  const userId = await newUser()
  const progress = { userId, progressCurrent: 1, progressTotal: 3, resultJson: partialResult }
  const now = Date.now()
  const variants = [
    { status: 'queued', type: operationType, leaseExpiresAt: new Date(now + 60_000) },
    { status: 'running', type: operationType, leaseExpiresAt: new Date(now - 60_000) },
    { status: 'cancelling', type: operationType, leaseExpiresAt: new Date(now - 60_000) },
    { status: 'queued', type: 'refresh_prices', leaseExpiresAt: new Date(now + 60_000) },
  ]
  for (const variant of variants) {
    const row = await prisma.operation.create({ data: { ...progress, ...variant,
      leaseOwner: 'synthetic-worker', leaseToken: 'synthetic-direct-cancel' } })
    const result = await operationService.cancelOperation(row.id)
    assert.equal(result.status, 'cancelled')
    assert.equal(result.cancelRequested, true)
    assert.equal(result.leaseToken, null)
    assert.deepEqual(result.result.items, [sample])
    assert.deepEqual([result.progressCurrent, result.progressTotal], variant.type === operationType ? [1, 3] : [100, 100])
  }
})

test('real scoped route uses explicit NOT_FOUND for missing and out-of-scope tasks', { timeout: 10_000 }, async () => {
  const userId = await newUser()
  const otherUser = await newUser()
  const owned = await prisma.operation.create({ data: { userId, type: operationType, status: 'completed', resultJson: partialResult } })
  const wrongType = await prisma.operation.create({ data: { userId, type: 'refresh_prices', status: 'completed' } })
  const app = Fastify()
  const variantMessage = '合成文案变体：任务无法读取'
  // The route still throws the real service error. Change only its presentation text in this test.
  app.addHook('onError', async (request, _reply, error) => {
    if (request.headers['x-test-error-variant'] === '1') error.message = variantMessage
  })
  app.setErrorHandler(errorHandler)
  app.get('/synthetic-plain-error', async () => { throw new Error(variantMessage) })
  try {
    await app.register(operationRoutes, { prefix: '/api/v1/operations' })
    const url = (id: string, owner: string) =>
      `/api/v1/operations/holdings-history-refresh/${encodeURIComponent(id)}?userId=${encodeURIComponent(owner)}`
    for (const path of [url(randomUUID(), userId), url(owned.id, otherUser), url(wrongType.id, userId)]) {
      const response = await app.inject({ method: 'GET', url: path })
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().code, 'NOT_FOUND')
    }
    const variant = await app.inject({ method: 'GET', url: url(owned.id, otherUser), headers: { 'x-test-error-variant': '1' } })
    assert.equal(variant.statusCode, 404)
    assert.equal(variant.json().code, 'NOT_FOUND')
    assert.equal(variant.json().message, variantMessage)
    const withoutStatus = await app.inject({ method: 'GET', url: '/synthetic-plain-error' })
    assert.equal(withoutStatus.statusCode, 500)
    assert.equal(withoutStatus.json().code, 'INTERNAL_ERROR')
    const matching = await app.inject({ method: 'GET', url: url(owned.id, userId) })
    assert.equal(matching.statusCode, 200)
    assert.equal(matching.json().id, owned.id)
    assert.equal(matching.json().userId, userId)
    assert.deepEqual(matching.json().result.items, [sample])
  } finally {
    await app.close()
  }
})
