// session-wire.test.mjs: P34：假事件驱动控制器，不联网不执行，不代表业务结果。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionWire } from './session-wire.mjs'
const U = 'http://localhost:3000/api/v1/platform-workflow/v2'
const ORIGIN = 'http://localhost:3000'
const FRAME_URL = 'http://localhost:3000/positions'
const VALUE = 'fixture-cookie-value'
const COOKIE = 'fams_fixture=' + VALUE
const SET_COOKIE = COOKIE + '; HttpOnly; SameSite=Strict; Path=/api/v1/platform-workflow; Max-Age=1800'
const SESSION_SCHEMA = 'fams.platform-session.v1'
const HEAD = [{ name: 'set-cookie', value: SET_COOKIE }, { name: 'cache-control', value: 'no-store' }]
const OBS = { schemaVersion: 'fams.sb-account-observation.v1', principalId: 'default', accountId: 'alipay', status: 'insufficient', observation: null, blockers: ['OBSERVATION_SOURCE_UNAVAILABLE'] }
const setup = () => {
  const frame = { url: () => FRAME_URL }
  const page = { mainFrame: () => frame, context: () => ({ cookies: async () => [] }) }
  return { page, frame, wire: createSessionWire(page, { principalId: 'default', accountId: 'alipay', accountGroup: 'alipay', snapshotId: 'snap-1' }) }
}
const G = (path, headers, status, json) => ({ url: U + path, method: 'GET', headers, status, json })
const P = (path, headers, json, head) => ({ url: U + path, method: 'POST', headers, post: '{}', status: 200, json, head })
const base = () => [G('/capabilities', {}, 401, {}), 'connect', P('/session/local', { origin: ORIGIN, 'x-fams-local-session': '1' }, { schemaVersion: SESSION_SCHEMA, status: 'connected' }, HEAD), G('/capabilities', { cookie: COOKIE }, 200, { allowedAccounts: ['alipay', 'tonghuashun'], writeEnabled: false, observationsEnabled: true }), 'select']
const tail = (path, json) => G(path, { cookie: COOKIE }, 200, json)
const send = async (s, step) => {
  const request = { url: () => step.url, method: () => step.method, resourceType: () => 'fetch', frame: () => step.frame || s.frame, redirectedFrom: () => step.redirectedFrom || null, postData: () => step.post || null, allHeaders: async () => step.headers || {} }
  const state = { continued: false, aborted: false }
  const route = { request: () => request, continue: async () => { state.continued = true }, abort: async () => { state.aborted = true } }
  await s.wire.route(route)
  if (state.continued) s.wire.response({ url: () => step.url, status: () => step.status, request: () => request, headersArray: async () => step.head || [], json: async () => step.json })
  return state
}
const run = async (s, list) => { for (const item of list) { if (typeof item === 'string') s.wire.journey.action(item); else await send(s, item) } }
const codeOf = async (fn) => { try { await fn() } catch (error) { assert.equal(error.message, error.code); assert.equal(error.message.includes(U), false); return error.code } return 'NO_ERROR' }

test('accepts 只选前缀，构造参数非法抛固定码', () => {
  const s = setup()
  assert.equal(s.wire.accepts({ url: () => U + '/capabilities' }), true)
  assert.equal(s.wire.accepts({ url: () => 'http://localhost:3000/assets/app.js' }), false)
  assert.equal(s.wire.accepts({ url: () => 'http://evil/api/v1/platform-workflow/' }), false)
  assert.equal(s.wire.accepts(null), false)
  assert.throws(() => createSessionWire(null, { accountId: 'alipay' }), (error) => error.code === 'WIRE_PAGE_INVALID')
  assert.throws(() => createSessionWire(s.page, { accountId: 'hk_us' }), (error) => error.code === 'WIRE_EXPECTED_INVALID')
})

test('伪造授权、越权头、会话前 cookie、非主框架与重定向一律 abort 并锁死', async () => {
  const cases = [
    [{ headers: { authorization: 'Bearer x' } }, 'WIRE_HEADER_FORBIDDEN'],
    [{ headers: { 'x-user-id': '1' } }, 'WIRE_HEADER_FORBIDDEN'],
    [{ headers: { 'x-forwarded-for': '1.2.3.4' } }, 'WIRE_HEADER_FORBIDDEN'],
    [{ headers: { 'x-fams-override': '1' } }, 'WIRE_HEADER_FORBIDDEN'],
    [{ headers: { cookie: COOKIE } }, 'WIRE_COOKIE_UNEXPECTED'],
    [{ frame: { url: () => FRAME_URL } }, 'WIRE_FRAME'],
    [{ redirectedFrom: {} }, 'WIRE_REDIRECTED'],
  ]
  for (const item of cases) {
    const s = setup()
    const out = await send(s, Object.assign(G('/capabilities', {}, 401, {}), item[0]))
    assert.equal(out.aborted, true)
    assert.equal(out.continued, false)
    assert.equal(await codeOf(() => s.wire.assertClean([])), item[1])
  }
})

test('会话回执坏响应锁死', async () => {
  const variants = [
    [{ head: [{ name: 'set-cookie', value: SET_COOKIE }, { name: 'set-cookie', value: SET_COOKIE }, { name: 'cache-control', value: 'no-store' }] }, 'WIRE_SET_COOKIE'],
    [{ head: [{ name: 'set-cookie', value: SET_COOKIE.replace('HttpOnly; ', '') }, { name: 'cache-control', value: 'no-store' }] }, 'WIRE_SET_COOKIE'],
    [{ head: [{ name: 'set-cookie', value: SET_COOKIE + '; Domain=localhost' }, { name: 'cache-control', value: 'no-store' }] }, 'WIRE_SET_COOKIE'],
    [{ head: [{ name: 'set-cookie', value: SET_COOKIE }] }, 'WIRE_CACHE_CONTROL'],
    [{ json: { schemaVersion: 'fams.platform-session.v2', status: 'connected' } }, 'WIRE_SESSION_BODY'],
  ]
  for (const item of variants) {
    const s = setup()
    const list = base()
    await run(s, list.slice(0, 2))
    await send(s, Object.assign(list[2], item[0]))
    assert.equal(await codeOf(() => s.wire.assertClean([])), item[1])
  }
})

test('半完成缺件与乱序拒绝', async () => {
  const s = setup()
  await run(s, [...base(), tail('/context?accountId=alipay', { context: {} }), tail('/observations?accountId=alipay', OBS)])
  assert.equal(await codeOf(() => s.wire.assertClean([])), 'WIRE_MISSING')
  const t = setup()
  await run(t, base())
  const early = await send(t, tail('/transition?accountId=alipay', {}))
  assert.equal(early.aborted, true)
  assert.equal(await codeOf(() => t.wire.assertClean([])), 'REQUEST_TIMING_INVALID')
})

test('额外请求与重放拒绝', async () => {
  const s = setup()
  await run(s, base().slice(0, 1))
  const again = await send(s, G('/capabilities', {}, 401, {}))
  assert.equal(again.aborted, true)
  assert.equal(await codeOf(() => s.wire.assertClean([])), 'REQUEST_REPLAYED')
  const t = setup()
  await run(t, base().slice(0, 1))
  const unknown = await send(t, G('/unknown', {}, 200, {}))
  assert.equal(unknown.aborted, true)
  assert.equal(await codeOf(() => t.wire.assertClean([])), 'REQUEST_NOT_ALLOWED')
})

test('完成态与 finish 前置拒绝', async () => {
  const s = setup()
  assert.equal(await codeOf(() => s.wire.assertClean(null)), 'WIRE_NOT_READY')
  assert.equal(await codeOf(() => s.wire.finish()), 'WIRE_NOT_READY')
  assert.equal(await codeOf(() => setup().wire.finish()), 'WIRE_NOT_VERIFIED')
})
