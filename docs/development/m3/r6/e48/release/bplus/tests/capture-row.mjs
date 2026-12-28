// Run only in the offline R6 fixture with a blank tmpfs schema.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import test from 'node:test'

const root = '/work/C/backend'
const userId = 'default'
const capturedAt = '2026-01-06T08:00:00.000Z'
const prefix = '/api/v1/captures'
const images = prefix + '/screenshots'

async function setup(t) {
  assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1')
  assert.equal(process.env.DATABASE_URL, 'file:/work/test.db')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/test.db')
  assert.equal(process.env.FAMS_CAPTURE_STORAGE_DIR, '/work/preview')
  assert.equal(fs.realpathSync('/work/test.db'), '/work/test.db')
  assert.equal(fs.statfsSync('/work/test.db').type, 0x01021994)
  assert.deepEqual(Object.keys(networkInterfaces()).filter(name => name !== 'lo'), [])
  const require = createRequire(root + '/package.json')
  const { prisma: db } = await import(root + '/dist/db/prisma.js')
  const { captureRoutes } = await import(root + '/dist/routes/capture.js')
  const { errorHandler } = await import(root + '/dist/middleware/errorHandler.js')
  const { createFamsMcpServer } = await import(root + '/dist/mcp/server.js')
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
  const app = require('fastify')()
  t.after(async () => { await app.close(); await db.$disconnect() })
  await app.register(require('@fastify/multipart'), { limits: { fileSize: 10 * 1024 * 1024 } })
  // Match normalServer: the capture plugin is registered before the root error handler.
  await app.register(captureRoutes, { prefix })
  app.setErrorHandler(errorHandler)

  const principal = {
    userId, channels: new Set(['alipay', 'tonghuashun']),
    scopes: new Set(['platform:read', 'platform:write']),
    toolScopes: new Set(['capture:write', 'capture:read', 'capture:confirm']),
  }
  const server = createFamsMcpServer({ transport: 'stdio', profile: 'workflow', principal })
  const client = new Client({ name: 'capture-row-fixture', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await Promise.all([client.connect(a), server.connect(b)])
  const call = (name, args) => client.callTool({ name: 'capture.' + name, arguments: { userId, ...args } })
  const read = async (name, args) => {
    const { structuredContent: reply } = await call(name, args)
    assert.equal(reply?.success, true, reply?.error?.code || name)
    return reply.result
  }
  const tables = ['screenshotCapture', 'screenshotCaptureRow', 'tradeIngestionBatch', 'transaction',
    'position', 'positionSnapshot', 'operation', 'externalOrderObservation']
  const counts = () => Promise.all(tables.map(key => db[key].count()))
  assert.equal(await db.user.count(), 0)
  assert.deepEqual(await counts(), Array(tables.length).fill(0))
  await db.user.create({ data: { id: userId, name: 'fixture', email: 'fixture@example.invalid', passwordHash: 'disabled' } })
  await db.asset.createMany({ data: [
    { symbol: '600000', name: 'fixture', type: 'stock' },
    { symbol: 'CNY', name: 'cash', type: 'cash' },
    { symbol: '001234', name: 'fixtureFund', type: 'fund' },
  ] })
  return { app, call, read, counts }
}

async function preview({ app, read }, accountSource, documentType, rows, size) {
  const image = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(size, 19), Buffer.from([255, 217])])
  const upload = async stamp => {
    const form = new FormData()
    form.append('userId', userId)
    form.append('accountSource', accountSource)
    form.append('screenshot', new Blob([image], { type: 'image/jpeg' }), 'test.jpg')
    form.append('capturedAt', stamp)
    const req = new Request('http://127.0.0.1' + images, { method: 'POST', body: form })
    return app.inject({ method: 'POST', url: images, headers: { 'content-type': req.headers.get('content-type') },
      payload: Buffer.from(await req.arrayBuffer()) })
  }
  const created = await upload(capturedAt)
  assert.equal(created.statusCode, 201)
  const captureId = created.json().capture.id
  const url = images + '/' + captureId
  const get = async () => {
    const data = await read('get_preview', { captureId })
    const direct = await app.inject({ url: url + '/preview' })
    assert.equal(direct.statusCode, 200)
    assert.deepEqual(direct.json(), data)
    assert.equal(data.capture.capturedAt, capturedAt)
    assert.equal(data.capture.id, captureId)
    assert.equal(data.capture.accountSource, accountSource)
    assert.equal(data.capture.sha256, createHash('sha256').update(image).digest('hex'))
    assert.match(data.previewHash, /^[a-f0-9]{64}$/)
    assert.deepEqual(data.rows.map(row => row.status), rows.map(() => 'ready'))
    return data
  }
  const proposal = await read('apply_extraction', { captureId, documentType, rows })
  const initial = await get()
  assert.equal(proposal.previewHash, initial.previewHash)
  assert.deepEqual(proposal.rows.map(row => row.id), initial.rows.map(row => row.id))
  const replay = await upload('2026-01-07T09:00:00.000Z')
  assert.equal(replay.statusCode, 200)
  assert.equal(replay.json().reused, true)
  assert.equal(replay.json().capture.id, captureId)
  assert.equal(replay.json().capture.capturedAt, capturedAt)
  assert.deepEqual(await get(), initial)
  return { url, captureId, initial, get }
}

test('C: correcting one preview row retires only that ID and rejects the old selection without booking', async t => {
  const api = await setup(t)
  const { app, call, counts } = api
  const fund = await preview(api, 'alipay', 'fund_portfolio', [
    { rowType: 'holding', confidence: 1, fields: {
      symbol: '001234', valueBasis: 'market_value_total', marketValue: 250, holdingPnl: 3,
    } },
  ], 1360000)
  const { url, captureId, initial, get } = await preview(api, 'tonghuashun', 'holding', [
    { rowType: 'account_summary', confidence: 1, fields: { availableCash: 50, inTransitCash: 0, totalAssets: 850 } },
    { rowType: 'holding', confidence: 1, fields: {
      symbol: '600000', quantity: 200, availableQuantity: 200, currentPrice: 4, avgCost: 3,
    } },
  ], 32)
  const expected = [2, 3, 0, 0, 0, 0, 0, 0]
  assert.deepEqual(await counts(), expected)
  const rowIds = initial.rows.map(row => row.id)
  const fields = { availableCash: 52, inTransitCash: 0, totalAssets: 852 }
  const patch = rowId => app.inject({ method: 'PATCH', url: url + '/rows/' + rowId,
    payload: { userId, correctedBy: 'fixture', previewHash: initial.previewHash, fields } })
  assert.equal((await patch(rowIds[0])).statusCode, 200)
  const latest = await get()
  assert.notEqual(latest.previewHash, initial.previewHash)
  assert.notEqual(latest.rows[0].id, rowIds[0])
  assert.equal(latest.rows[1].id, rowIds[1])
  assert.equal(latest.rows[0].fields.availableCash, 52)
  for (const id of [rowIds[0], 'missing', fund.initial.rows[0].id]) {
    const rejected = await patch(id)
    assert.equal(rejected.statusCode, 404)
    assert.equal(rejected.json().code, 'CAPTURE_ROW_NOT_FOUND')
  }
  const confirmation = { confirmed: true, confirmedBy: 'fixture' }
  for (const [ids, error] of [[rowIds, 'CAPTURE_SELECTION_INVALID'], [latest.rows.map(r => r.id), 'CAPTURE_PREVIEW_STALE']]) {
    const result = await app.inject({ method: 'POST', url: url + '/confirm',
      payload: { userId, rowIds: ids, previewHash: initial.previewHash, ...confirmation } })
    assert.equal(result.statusCode, 409)
    assert.equal(result.json().message, error)
  }
  const legacy = await call('confirm_rows', { captureId, rowIds, confirmation })
  assert.equal(legacy.structuredContent?.status, 'failed')
  assert.equal(legacy.structuredContent.error.code, 'TOOL_EXECUTION_FAILED')
  assert.deepEqual(await get(), latest)
  assert.deepEqual(await fund.get(), fund.initial)
  assert.deepEqual(await counts(), expected)
})
