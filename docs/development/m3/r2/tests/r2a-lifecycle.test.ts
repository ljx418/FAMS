import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PrismaClient, Prisma } from '@prisma/client'
import { createStartupRecovery, drainWriterWork, installWriterDrain } from '../src/startupRecovery.js'
import { releaseFencedWriter } from '../src/db/sqliteWriterRelease.js'

const child = fileURLToPath(new URL('./r2a-child.ts', import.meta.url))
assert.equal(child, '/work/C/backend/tests/r2a-child.ts', 'R2a tests require isolate.sh')
const prefix = fileURLToPath(new URL('./r2a-fixture-', import.meta.url))
const lanes = ['operations', 'dailyReviews', 'portfolioMcpReviews']
for (const mode of ['ok', ...lanes, 'all', 'init', 'listen', 'interrupt', 'drain', 'transaction', 'occupied', 'close', 'disconnect', 'drift',
  'missing', 'init-swap', 'database']) {
  test('R2a child: ' + mode, () => {
    const cwd = mkdtempSync(prefix)
    try {
      const result = spawnSync(process.execPath, ['--import', 'tsx', child], {
        cwd, env: { PATH: '/usr/bin:/bin', R2A_CASE: mode, TSX_DISABLE_CACHE: '1', TMPDIR: cwd },
        timeout: 8000, encoding: 'utf8',
      })
      const failed = ['init', 'listen', 'occupied', 'close', 'disconnect', 'drift', 'missing', 'init-swap', 'database'].includes(mode)
      assert.equal(result.status, failed ? 1 : 0, result.stderr + result.stdout)
      const events: string[] = JSON.parse(result.stdout.trim())
      const count = (key: string) => events.filter(s => s === key).length
      const before = (x: string, y: string) => assert.ok(events.includes(x) && events.indexOf(x) < events.indexOf(y), events.join(','))
      const retained = ['close', 'disconnect', 'occupied', 'drift', 'init-swap', 'database'].includes(mode)
      assert.equal(events.at(-1), retained ? 'record-present' : 'record-absent')
      if (mode === 'missing') {
        assert.equal(count('unexpected-create') + count('init') + count('listen'), 0)
        return
      }
      if (mode === 'init-swap') {
        assert.equal(count('init'), 1)
        assert.equal(count('admission') + count('listen') + count('operations'), 0)
        assert.match(result.stderr, /DATABASE_IDENTITY_CHANGED/)
        return
      }
      if (mode === 'occupied') {
        assert.equal(readFileSync(cwd + '/synthetic.db.writer.lock', 'utf8'), 'unowned')
        assert.equal(count('init'), 0)
        return
      }
      assert.equal(count('close'), 1)
      if (mode === 'close') assert.equal(count('disconnect'), 0)
      else before('close', 'disconnect')
      if (mode !== 'init') before('admission', 'listen')
      if (['init', 'listen'].includes(mode)) {
        assert.equal(count('operations'), 0)
        return
      }
      if (mode === 'interrupt') {
        before('scan-end', 'close')
        assert.equal(count('dailyReviews') + count('portfolioMcpReviews') + count('backup'), 0)
        return
      }
      assert.equal(count('accepting'), 1)
      assert.equal(count('health-matched'), 1)
      if (mode === 'ok') assert.equal(count('second-refused'), 1)
      for (const lane of lanes) {
        assert.equal(count(lane), 1)
        assert.equal(count(lane + (mode === lane || mode === 'all' ? ':failed' : ':completed')), 1)
      }
      if (mode === 'drain' || mode === 'transaction') before('commit', 'disconnect')
      if (mode === 'database') {
        assert.equal(count('DATABASE_IDENTITY_CHANGED'), 2)
        assert.equal(count('unsafe-write'), 0)
        assert.equal(count('lost'), 1)
        assert.match(result.stderr, /gate_release_unconfirmed/)
      } else if (mode === 'drift') {
        assert.ok(events.includes('lost') && events.includes('write-refused') && !events.includes('unsafe-write'))
        assert.match(result.stderr, /gate_release_unconfirmed/)
      } else assert.ok(events.includes('owned'))
      if (['close', 'disconnect'].includes(mode)) assert.match(result.stderr, /gate_retained_until_process_exit/)
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  })
}

test('silent release failure is not a clean outcome', async () => {
  const lock = { lockPath: child, metadata: { schemaVersion: 'fams.sqlite-writer-lock.v1' as const,
    pid: process.pid, acquiredAt: '', databasePath: '', nonce: '' }, async release() {} }
  await assert.rejects(releaseFencedWriter(lock, () => {}), /WRITER_RELEASE_UNCONFIRMED/)
})

test('one recovery attempt including sync failure and concurrent callers', async () => {
  const recovery = createStartupRecovery()
  let count = 0
  const ok = async () => ({ recoveredCount: ++count })
  const scans = {
    operations: () => { throw Error('private marker') },
    dailyReviews: ok, portfolioMcpReviews: ok,
  }
  await Promise.all([recovery.start(scans, () => false), recovery.start(scans, () => false)])
  assert.equal(count, 2)
  assert.equal(recovery.healthy(), false)
  assert.doesNotMatch(JSON.stringify(recovery.snapshot()), /private marker/)
})

test('unbound synthetic Prisma permits fixture writes, server refuses, drain blocks reconnect', async t => {
  const cwd = mkdtempSync(prefix)
  const makeClient = () => new PrismaClient({ datasources: { db: { url: 'file:' + cwd + '/synthetic.db' } } })
  const client = makeClient()
  const server = makeClient()
  t.diagnostic('Prisma ' + Prisma.prismaVersion.client)
  try {
    installWriterDrain(client)
    installWriterDrain(server, true)
    await client.$executeRawUnsafe('CREATE TABLE synthetic (n INTEGER)')
    await assert.rejects(async () => server.$executeRawUnsafe('CREATE TABLE synthetic (n INTEGER)'), /WRITER_FENCE_UNAVAILABLE/)
    const recovery = createStartupRecovery(50)
    let resume!: () => void
    const delayed = new Promise<void>(resolve => { resume = resolve })
    let attempts = 0
    let refused = false
    const scans = {
      operations: async () => {
        attempts++
        await delayed
        try { await client.$executeRawUnsafe('INSERT INTO synthetic VALUES (99)') }
        catch (error) { refused = (error as Error).message === 'RECOVERY_TIMEOUT' }
        return { recoveredCount: 99 }
      },
      dailyReviews: async () => ({ recoveredCount: await client.$executeRawUnsafe('INSERT INTO synthetic VALUES (1)') }),
      portfolioMcpReviews: async () => ({ recoveredCount: 2 }),
    }
    await recovery.start(scans, () => false)
    assert.deepEqual(recovery.snapshot().operations, { status: 'failed', code: 'RECOVERY_TIMEOUT', causeCode: undefined })
    assert.equal(recovery.snapshot().dailyReviews.status, 'completed')
    assert.equal(recovery.snapshot().portfolioMcpReviews.status, 'completed')
    await recovery.start(scans, () => false)
    assert.equal(attempts, 1)
    let drained = false
    const drain = drainWriterWork().then(() => { drained = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(drained, false)
    resume()
    await drain
    assert.ok(refused)
    assert.equal(recovery.snapshot().operations.status, 'failed')
    await client.$disconnect()
    await assert.rejects(async () => client.$executeRawUnsafe('INSERT INTO synthetic VALUES (1)'), /WRITER_DRAINED/)
  } finally {
    await client.$disconnect()
    await server.$disconnect()
    rmSync(cwd, { recursive: true, force: true })
  }
})
