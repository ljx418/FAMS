// Run only in the offline R6 fixture, never against an installed server.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import test from 'node:test'

const userId = 'default'
const accountSource = 'tonghuashun'
const prefix = '/api/v1/captures'
const captures = prefix + '/screenshots'

async function open(role, t) {
  const root = '/work/' + role + '/backend'
  const require = createRequire(root + '/package.json')
  const { prisma: db } = await import(root + '/dist/db/prisma.js')
  const { captureRoutes } = await import(root + '/dist/routes/capture.js')
  const app = require('fastify')()
  t.after(async () => { await app.close(); await db.$disconnect() })
  await app.register(captureRoutes, { prefix })
  const post = (url, payload) => app.inject({ method: 'POST', url, payload })
  return { db, post, get: id => app.inject({ method: 'GET', url: captures + '/' + id + '/preview' }) }
}

test('C -> R -> C: keep the original receipt, reject changed constraints before writing', async t => {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(process.env.DATABASE_URL, 'file:/work/test.db')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/test.db')
  assert.equal(process.env.FAMS_CAPTURE_STORAGE_DIR, '/work/preview')
  assert.equal(fs.realpathSync('/work/test.db'), '/work/test.db')
  assert.equal(fs.statfsSync('/work/test.db').type, 0x01021994)
  assert.deepEqual(Object.keys(networkInterfaces()).filter(name => name !== 'lo'), [])
  const C = await open('C', t)
  const R = await open('R', t)
  assert.notEqual(C.db, R.db)
  assert.equal(await C.db.user.count(), 0)
  await C.db.user.create({ data: { id: userId, name: 'fixture', email: 'fixture@example.invalid', passwordHash: 'disabled' } })
  await C.db.asset.create({ data: { symbol: 'CNY', name: 'fixture', type: 'cash' } })
  const stamp = '2026-01-05T08:00:00.000Z'
  const upload = await C.post(captures + '/base64', {
    userId, accountSource, capturedAt: stamp, mimeType: 'image/jpeg',
    base64: Buffer.from([255, 216, 255, 44, 1, 2, 255, 217]).toString('base64'),
  })
  assert.equal(upload.statusCode, 201)
  const id = upload.json().capture.id
  const url = captures + '/' + id
  const result = await C.post(url + '/extractions', {
    userId, documentType: 'holding',
    rows: [{ rowType: 'account_summary', confidence: 1, fields: { availableCash: 50, totalAssets: 50, inTransitCash: 0 } }],
  })
  assert.equal(result.statusCode, 200)
  const preview = result.json()
  assert.match(preview.previewHash, /^[a-f0-9]{64}$/)
  assert.equal(preview.rows[0].status, 'ready')
  const payload = { userId, confirmed: true, confirmedBy: 'fixture', previewHash: preview.previewHash,
    rowIds: [preview.rows[0].id] }
  const confirm = (side, change = {}) => side.post(url + '/confirm', { ...payload, ...change })
  const writes = []
  for (const { db } of [C, R]) db.$use(async (params, next) => {
    if (!params.action.startsWith('find') && params.action !== 'count') writes.push(params.action)
    return next(params)
  })

  const old = (await R.get(id)).json()
  assert.equal(old.capture.capturedAt, stamp)
  assert.deepEqual(old.rows, preview.rows)
  assert.equal(old.accountReconciliation.accountSummary.inTransitCash, 0)
  // R can read a pending C preview but cannot certify its intake basis.
  assert.equal((await confirm(R)).statusCode, 409)
  assert.equal((await confirm(R, { previewHash: undefined })).statusCode, 409)
  assert.deepEqual(writes, [])
  assert.deepEqual((await C.get(id)).json(), preview)
  const first = await confirm(C)
  assert.equal(first.statusCode, 200)
  assert.equal(first.json().results[0].status, 'confirmed')
  assert.equal(first.json().createsBrokerOrder, false)
  const batchId = first.json().ingestionBatchId
  const state = async () => ({
    batch: await C.db.tradeIngestionBatch.findUniqueOrThrow({ where: { id: batchId }, include: { rows: true } }),
    capture: await C.db.screenshotCapture.findUniqueOrThrow({ where: { id }, include: { rows: true } }),
    batches: await C.db.tradeIngestionBatch.count(),
    receipts: await C.db.tradeReconciliationRun.findMany(),
    snapshots: await C.db.positionSnapshot.findMany(),
  })
  for (const status of ['confirmed', 'reconciled']) {
    if (status === 'reconciled') {
      const { tradeLedgerService } = await import('/work/C/backend/dist/services/trade-ledger/tradeLedgerService.js')
      await tradeLedgerService.persistReconciliation({
        userId, accountSource, ingestionBatchId: batchId, asOf: new Date('2026-01-05T08:05:00Z'),
        status: 'ready', idempotencyKey: 'fixture-reconciliation', coverage: {}, summary: {}, differences: [],
        inputRefs: { holdingsCaptureId: id }, holdings: [{ symbol: 'CNY', quantity: 50 }], transactions: [], orders: [],
      })
    }
    const before = await state()
    assert.equal(before.batch.status, status)
    assert.equal(before.batches, 1)
    assert.equal(before.snapshots.length, 1)
    assert.equal(before.receipts.length, status === 'confirmed' ? 0 : 1)
    writes.length = 0
    for (const side of [R, C]) {
      for (const options of [{}, { previewHash: undefined }]) {
        const retry = await confirm(side, options)
        assert.equal(retry.statusCode, 200)
        assert.equal(retry.json().ingestionBatchId, batchId)
        assert.equal(retry.json().results[0].status, 'already_confirmed')
        assert.equal(retry.json().createsBrokerOrder, false)
      }
      for (const change of [{ previewHash: '0'.repeat(64) }, { confirmedBy: 'another' },
        { tradePositionEffectPolicy: 'included_in_latest_snapshot' }, { rowIds: [...payload.rowIds, 'unknown'] }]) {
        assert.equal((await confirm(side, change)).statusCode, 409, status + ': ' + Object.keys(change)[0])
      }
      assert.deepEqual(await state(), before)
      assert.deepEqual(writes, [])
    }
  }
  assert.equal(await C.db.transaction.count(), 0)
  assert.equal(await C.db.externalOrderObservation.count(), 0)
})
