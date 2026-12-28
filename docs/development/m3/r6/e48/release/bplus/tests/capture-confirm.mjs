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

  const prepare = async (tag, capturedAt, documentType, rows) => {
    const image = await C.post(captures + '/base64', {
      userId, accountSource, capturedAt, mimeType: 'image/jpeg',
      base64: Buffer.from([255, 216, 255, tag, 1, 2, 255, 217]).toString('base64'),
    })
    assert.equal(image.statusCode, 201)
    const captureId = image.json().capture.id
    const base = captures + '/' + captureId
    const response = await C.post(base + '/extractions', { userId, documentType, rows })
    assert.equal(response.statusCode, 200)
    const preview = response.json()
    assert.equal(preview.capture.capturedAt, capturedAt)
    assert.match(preview.previewHash, /^[a-f0-9]{64}$/)
    assert.equal(preview.rows.length, rows.length)
    const args = { userId, confirmed: true, confirmedBy: 'fixture', previewHash: preview.previewHash,
      rowIds: preview.rows.map(row => row.id) }
    const submit = (side, change = {}) => side.post(base + '/confirm', { ...args, ...change })
    return { captureId, preview, args, submit }
  }
  const stamp = '2026-01-05T08:00:00.000Z'
  const { captureId: id, preview, args: payload, submit: confirm } = await prepare(44, stamp, 'holding', [
    { rowType: 'account_summary', confidence: 1, fields: { availableCash: 50, totalAssets: 50, inTransitCash: 0 } },
  ])
  assert.equal(preview.rows[0].status, 'ready')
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

  await t.test('snapshot-covered fill stays ledger-only across retries and a second capture', async () => {
    await C.db.asset.create({ data: { symbol: '600000', name: 'fixture', type: 'stock' } })
    const capturedAt = '2026-01-06T08:00:00.000Z'
    const holdings = await prepare(51, capturedAt, 'holding', [
      { rowType: 'account_summary', confidence: 1, fields: { availableCash: 50, inTransitCash: 0, totalAssets: 850 } },
      { rowType: 'holding', confidence: 1, fields: { symbol: '600000', quantity: 200, availableQuantity: 200,
        currentPrice: 4, avgCost: 3 } },
    ])
    assert.equal((await holdings.submit(C)).statusCode, 200)
    const balances = async () => ({
      live: await C.db.position.findMany({ orderBy: { quantity: 'asc' } }),
      history: await C.db.positionSnapshot.findMany({ orderBy: { id: 'asc' } }),
    })
    const initial = await balances()
    assert.deepEqual(initial.live.map(p => p.quantity), [50, 200])
    const fill = (tag, price = 3) => prepare(tag, capturedAt, 'trade', [{ rowType: 'trade', confidence: 1,
      fields: { symbol: '600000', type: 'buy', quantity: 100, price, fee: 1,
        confirmationNo: 'fixture-unique-fill', executedAt: '2026-01-06T06:00:00.000Z' } }])
    const first = await fill(52)
    const { screenshotCaptureService } = await import('/work/C/backend/dist/services/capture/screenshotCaptureService.js')
    await assert.rejects(screenshotCaptureService.confirm({ ...first.args, captureId: first.captureId }),
      /CAPTURE_SNAPSHOT_REQUIRES_RECORD_ONLY/)
    assert.equal(await C.db.transaction.count(), 0)
    assert.deepEqual(await balances(), initial)

    const policy = { tradePositionEffectPolicy: 'included_in_latest_snapshot' }
    const applied = await first.submit(C, policy)
    assert.equal(applied.statusCode, 200)
    const receipt = applied.json()
    assert.equal(receipt.createsBrokerOrder, false)
    assert.equal(receipt.results[0].positionEffect, policy.tradePositionEffectPolicy)
    const transactions = await C.db.transaction.findMany()
    assert.equal(transactions.length, 1)
    assert.equal(transactions[0].positionEffect, 'record_only')
    assert.equal(transactions[0].id, receipt.results[0].entityId)
    assert.equal(transactions[0].sourceCaptureRowId, first.args.rowIds[0])
    assert.deepEqual(await balances(), initial)
    for (const side of [R, C]) {
      writes.length = 0
      const retry = await first.submit(side, policy)
      assert.equal(retry.statusCode, 200)
      assert.equal(retry.json().ingestionBatchId, receipt.ingestionBatchId)
      assert.equal(retry.json().results[0].status, 'already_confirmed')
      assert.equal((await first.submit(side, { tradePositionEffectPolicy: 'apply' })).statusCode, 409)
      assert.deepEqual(writes, [])
    }
    const other = await fill(53)
    assert.notEqual(other.captureId, first.captureId)
    const duplicate = await other.submit(C, policy)
    assert.equal(duplicate.statusCode, 200)
    assert.notEqual(duplicate.json().ingestionBatchId, receipt.ingestionBatchId)
    assert.equal(duplicate.json().results[0].positionEffect, 'already_recorded')
    assert.equal(duplicate.json().results[0].entityId, transactions[0].id)
    const conflict = await fill(54, 4)
    assert.notEqual(conflict.captureId, first.captureId)
    await assert.rejects(screenshotCaptureService.confirm({ ...conflict.args, ...policy, captureId: conflict.captureId }),
      /CAPTURE_TRADE_CONFLICT/)
    assert.deepEqual(await C.db.transaction.findMany(), transactions)
    assert.deepEqual(await balances(), initial)
    assert.equal(await C.db.externalOrderObservation.count(), 0)
  })
})
