import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { hash } from '../src/platform/account-context/contracts.js'
import { emptyContext, type AccountContext } from '../src/platform/account-context/repository.js'
import {
  evaluateReadiness, heartbeatProbe, marketProviderProbe, platformAccountProbe, platformHistoryProbe, writerLockProbe,
  type ReadinessOptions, type ReadinessScope,
} from '../src/services/runtime/runtimeReadiness.js'

const scope: ReadinessScope = {
  principalId: 'p', accountId: 'a', channel: 'alipay', version: 'v1', inputHash: 'fixture', asOf: 100,
}
function fresh(ok = true) {
  const observedAt = Date.now()
  return { ok, observedAt, expiresAt: observedAt + 30_000 }
}
const pass = () => fresh()
function fixture(): ReadinessOptions {
  return { scope, probes: {
    identity: pass, history: pass, database: pass, schema: pass, account: pass,
    channel: pass, market: pass, budget: pass, writer: pass, admission: pass, research: pass,
  } }
}

test('unknown scope, missing signals and invalid timestamps never enable actions', async () => {
  const unknown = await evaluateReadiness(undefined)
  for (const name of ['history', 'account', 'analysis', 'write', 'research'] as const) {
    assert.equal(unknown[name].ready, false)
  }
  const options = fixture()
  delete options.probes.schema
  options.probes.writer = writerLockProbe(null, 'unused')
  options.probes.research = () => ({ ...fresh(), observedAt: Date.now() + 5000 })
  const result = await evaluateReadiness(options, fresh())
  assert.deepEqual(result.write.blockers, ['schema:MISSING', 'writer:UNAVAILABLE'])
  assert.equal(result.account.ready, false)
  assert.deepEqual(result.research.blockers, ['research:INVALID'])
  assert.equal(result.history.ready, true)
})

test('offline research and blocked budget stay local; no message leakage', async () => {
  const options = fixture()
  options.probes.research = heartbeatProbe(async () => { throw new Error('private fixture') })
  let result = await evaluateReadiness(options, fresh())
  assert.deepEqual(result.research.blockers, ['research:UNAVAILABLE'])
  assert.ok(result.history.ready && result.account.ready && result.analysis.ready && result.write.ready)
  assert.ok(!JSON.stringify(result).includes('private fixture'))
  options.probes.budget = () => fresh(false)
  options.probes.research = heartbeatProbe(async () => ({ ...fresh(), version: 'v1', status: 'ready' }))
  result = await evaluateReadiness(options, fresh())
  assert.deepEqual(result.write.blockers, ['budget:BLOCKED'])
  assert.deepEqual(result.analysis.blockers, ['budget:BLOCKED'])
  assert.ok(result.history.ready && result.research.ready)
})

test('timeout aborts only affected market; another channel remains ready', async () => {
  let aborted = false
  const a = fixture()
  a.timeoutMs = 30
  a.probes.market = (ctx, signal) => ctx.channel === 'tonghuashun' ? pass() : new Promise(resolveProbe => {
    signal.addEventListener('abort', () => { aborted = true; resolveProbe(pass()) })
  })
  const [left, right] = await Promise.all([evaluateReadiness(a, fresh()),
    evaluateReadiness({ ...a, scope: { ...scope, channel: 'tonghuashun' } }, fresh())])
  assert.ok(aborted)
  assert.deepEqual(left.analysis.blockers, ['market:TIMEOUT'])
  assert.ok(left.history.ready && left.account.ready && right.analysis.ready)
})

test('writer and admission gate close writes without disabling read-only history', async () => {
  const opts = fixture()
  opts.probes.admission = () => fresh(false)
  const result = await evaluateReadiness(opts)
  assert.deepEqual(result.write.blockers, ['admission:BLOCKED', 'recovery:MISSING'])
  assert.equal(result.history.ready, true)
  opts.probes.identity = () => fresh(false)
  let reads = 0
  opts.probes.account = () => { reads++; return fresh() }
  const denied = await evaluateReadiness(opts, fresh())
  assert.equal(reads, 0)
  assert.ok(!denied.history.ready && !denied.analysis.ready && !denied.write.ready && !denied.research.ready)
})

test('platform snapshot must match the confirmed channel, as-of and input hash', async () => {
  const asOf = new Date().toISOString()
  const snapshot: AccountContext['snapshot'] = {
    schemaVersion: 'fams.account-snapshot.v1', snapshotId: 's', principalId: 'p', accountId: 'a',
    accountGroup: 'alipay', currency: 'CNY', asOf, recordedAt: asOf, sourceSetSha256: 'a'.repeat(64),
    holdings: [], pendingOrders: [], confirmedInputReceiptRef: 'fixture',
    cash: { availableAmount: '0', frozenAmount: '0', inTransitAmount: '0', asOf, sourceRef: 'fixture' },
  }
  const options = fixture()
  options.scope = { ...scope, inputHash: hash(snapshot), asOf: Date.parse(asOf) }
  options.probes.account = platformAccountProbe({ read: async () => ({ ...emptyContext(), snapshot }) }, 60_000)
  assert.ok((await evaluateReadiness(options)).account.ready)
  for (const change of [{ channel: 'tonghuashun' as const }, { asOf: 1 }, { inputHash: 'different' }]) {
    const result = await evaluateReadiness({ ...options, scope: { ...options.scope, ...change } })
    assert.deepEqual(result.account.blockers, ['account:BLOCKED'])
  }
})

test('scoped repository and provider adapters bind identity, version and last successful evidence', async () => {
  const opts = fixture()
  const record = { id: 'r', instanceId: 'i', boundPolicy: {}, sourceSnapshotHash: scope.inputHash }
  opts.probes.history = platformHistoryProbe({
    async entity<T>(principal: string, account: string, kind: string, id: string) {
      assert.deepEqual([principal, account, kind, id], ['p', 'a', 'run', 'r'])
      return record as T
    },
  }, 'i', 'r')
  const row = { status: 'healthy', circuitState: 'closed', lastSuccessAt: new Date(), lastFailureAt: null as Date | null }
  const client = { providerHealth: { findUnique: async ({ where }: { where: { provider: string } }) => {
    assert.equal(where.provider, 'fixture')
    return row
  } } } as unknown as PrismaClient
  opts.probes.market = marketProviderProbe(client, 'fixture', 30_000)
  opts.probes.research = heartbeatProbe(async () => ({ ...fresh(), version: 'old', status: 'ready' }))
  const good = await evaluateReadiness(opts)
  assert.ok(good.analysis.ready && good.history.ready)
  assert.deepEqual(good.research.blockers, ['research:BLOCKED'])
  row.lastFailureAt = new Date()
  record.sourceSnapshotHash = 'wrong'
  const bad = await evaluateReadiness(opts)
  assert.deepEqual(bad.analysis.blockers, ['market:BLOCKED'])
  assert.deepEqual(bad.history.blockers, ['history:BLOCKED'])
  row.lastSuccessAt = new Date(Date.now() - 30_000)
  assert.deepEqual((await evaluateReadiness(opts)).analysis.blockers, ['market:STALE'])
})

test('recheck expiry after other probes complete, including exact cutoff', async t => {
  const options = fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const before = now
  options.probes.history = () => ({ ok: true, observedAt: before, expiresAt: before + 1 })
  options.probes.research = async () => { await Promise.resolve(); now++; return fresh() }
  const result = await evaluateReadiness(options, fresh())
  assert.deepEqual(result.history.blockers, ['history:STALE'])
  assert.equal(result.history.expiresAt, null)
})

test('real check caches only scoped diagnostics, never capabilities or per-request details', async t => {
  // A deliberately absent private fixture path. No database creation or connection.
  const path = resolve('tests/r2health-absent/not-a-database.db')
  process.env.DATABASE_URL = 'file:' + path
  process.env.FAMS_SQLITE_DATABASE_PATH = path
  process.env.DOTENV_CONFIG_PATH = path + '.env'
  const { RuntimeHealthService } = await import('../src/services/runtime/runtimeHealthService.js')
  const service = new RuntimeHealthService()
  const prisma = {} as PrismaClient
  const readiness = fixture()
  const opts = { prisma, lightweight: true, readiness }
  const first = await service.check(opts)
  assert.equal(first.basicCacheHit, false)
  assert.equal(first.status, 'critical')
  assert.equal(first.capabilities.analysis.ready, false)
  assert.equal(first.capabilities.write.ready, false)
  assert.equal(first.capabilities.research.ready, true)
  first.decision.blockedActions.length = 0
  readiness.probes.research = () => fresh(false)
  const second = await service.check(opts)
  assert.equal(second.basicCacheHit, true)
  assert.ok(second.decision.blockedActions.length > 0)
  assert.equal(second.capabilities.research.ready, false)
  for (const change of [{ principalId: 'other' }, { accountId: 'other' }, { channel: 'tonghuashun' as const },
    { inputHash: 'other' }, { version: 'other' }, { asOf: 101 }]) {
    assert.equal((await service.check({ ...opts, readiness: { ...readiness, scope: { ...scope, ...change } } })).basicCacheHit, false)
  }
  assert.equal((await service.check({ ...opts, includeOperations: true })).basicCacheHit, false)
  assert.equal((await service.check({ ...opts, includeProviderHealth: true })).basicCacheHit, false)
  assert.equal((await service.check({ ...opts, forceRefresh: true })).basicCacheHit, false)
  assert.equal((await service.check({ ...opts, readiness: undefined })).basicCacheHit, false)
  const expired = Date.now() + 60_001
  t.mock.method(Date, 'now', () => expired)
  assert.equal((await service.check(opts)).basicCacheHit, false)
})
