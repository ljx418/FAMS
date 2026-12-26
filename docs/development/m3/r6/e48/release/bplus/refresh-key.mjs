// Model tab reload with fresh module instances and only the session store surviving.
// The HTTP boundary is synthetic; use the actual lookup, store, reducer and shared evidence checks.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import vm from 'node:vm'

const [src, shared] = process.argv.slice(2)
assert(src && (!shared || shared === '-'), 'expected frontend/src, optionally "-" for sealed shared source on stdin')
function pinned(name, ...hashes) {
  const code = readFileSync(name, 'utf8')
  assert(hashes.includes(createHash('sha256').update(code).digest('hex')), 'unexpected source: ' + name)
  return code
}
const file = name => join(src, 'lib', name + '.ts')
const page = pinned(join(src, 'pages/DailyReviews.tsx'),
  '2cc50a3d36a896791dbd464a8a6b63cbbf6a18141b11d69d52d571517006940e',
  '791843084f12f854bcefec5eda038dd008cbd185b970c19de69a04399c264b0d')
const adapter = page.slice(page.indexOf('const ALIPAY_PENDING_STORAGE_KEY ='), page.indexOf('const lookupReviewByKey ='))
const modules = {
  './lookup': adapter + '\nexport { createReviewKeyLookup, sessionMarkerStore, ALIPAY_PENDING_STORAGE_KEY }',
  './alipayRunFlow': pinned(file('alipayRunFlow'), 'b60ab3eb59d9bfbc761440ff47c240fa4691ea0a2c810703de63183fd1ae2194'),
  './alipayResultView': pinned(file('alipayResultView'), 'f078790f762c6751c7542f38761e0492deb07591538f534c629b7297402e6b84'),
  './brokerRunConfirmation': pinned(shared ? 0 : file('brokerRunConfirmation'),
    'a841799465ac4969514764079d197f3b2df331a038c3e79655b8cb616ce6ca89'),
}
const code = Object.entries(modules).map(([id, source]) => [id, stripTypeScriptTypes(source, { mode: 'transform' })])
const session = new Map()
async function reload() {
  const sessionStorage = {
    getItem: key => session.get(key) ?? null,
    setItem: (key, value) => session.set(key, value),
    removeItem: key => session.delete(key),
  }
  const context = vm.createContext({ window: { sessionStorage } }, { codeGeneration: { strings: false, wasm: false } })
  const graph = new Map(code.map(([id, source]) => [id, new vm.SourceTextModule(source, { identifier: id, context })]))
  const api = {}
  for (const id of ['./lookup', './alipayRunFlow']) {
    const mod = graph.get(id)
    await mod.link(name => graph.get(name))
    await mod.evaluate({ timeout: 700 })
    Object.assign(api, mod.namespace)
  }
  const markerStore = api.sessionMarkerStore(api.ALIPAY_PENDING_STORAGE_KEY)
  return { ...api, markerStore }
}

const key = 'alipay-one-click:manual:synthetic-01'
const item = { id: 'review1', operationId: 'op1', status: 'completed', sessionType: 'manual' }
const mute = () => {}
const cases = {
  match: 'resolved', session: 'identity_mismatch', review: 'identity_mismatch',
  operation: 'identity_mismatch', subject: 'identity_mismatch', key: 'not_found',
  hidden: 'verify_failed', missing: 'not_found', duplicate: 'identity_mismatch',
}
for (const [edge, expected] of Object.entries(cases)) {
  session.clear()
  const writes = [], nav = []
  async function read(url) {
    if (url === '/api/v1/daily-reviews?userId=test&limit=20') {
      return { items: edge === 'missing' ? [] : edge === 'duplicate' ? [item, item] : [item] }
    }
    assert.equal(url, '/api/v1/daily-reviews/review1?userId=test')
    return {
      ...item, userId: 'test', id: edge === 'review' ? 'other' : item.id,
      sessionType: edge === 'session' ? 'open' : item.sessionType,
      operation: {
        id: edge === 'operation' ? 'other' : item.operationId,
        userId: edge === 'subject' ? 'other' : 'test',
        idempotencyKey: edge === 'key' ? 'other' : edge === 'hidden' ? null : key,
      },
    }
  }
  function flow(api) {
    return api.createAlipayRunFlow({
      userId: 'test', random: () => 'synthetic-01', now: () => 1000,
      lookup: api.createReviewKeyLookup(read), markerStore: api.markerStore,
      post: async body => {
        writes.push([body.idempotencyKey, api.markerStore.load()?.idempotencyKey])
        throw Error('response lost')
      },
      notify: { success: mute, warning: mute, error: mute },
      navigate: id => nav.push(id), refreshHistory: async () => {},
    })
  }
  const input = { sessionType: 'manual', portfolioChanged: false }
  const original = flow(await reload())
  assert.equal((await original.run(input)).kind, 'unknown')
  assert.equal(original.getState().phase, 'locked')
  const reloaded = await reload()
  const next = flow(reloaded)
  assert(next.restoreFromStore().ok)
  assert.equal(next.getLock().key, key)
  assert.equal((await next.run(input)).kind, 'pending_intent')
  assert.equal((await next.retry()).kind, 'key_not_recoverable')
  const verify = next.verify()
  assert.equal(next.verify(), verify)
  assert.equal((await verify).kind, expected, edge)
  assert.deepEqual(writes, [[key, key]])
  assert.deepEqual(nav, edge === 'match' ? [item.id] : [])
  assert.equal(session.size, edge === 'match' ? 0 : 1)
  if (edge !== 'match') {
    assert.equal(next.getLock().key, key)
    assert.equal(reloaded.markerStore.load().idempotencyKey, key)
  }
  console.log('SOURCE_ONLY', edge, expected, 'extra POST 0', 'navigation', nav.length)
}
