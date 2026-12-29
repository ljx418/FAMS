// P31: 只做结构控制单测；不模拟浏览器、不联网、不回传伪成功。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionJourney } from './session-journey.mjs'
import { readFileSync } from 'node:fs'
import { returnJourney } from './paired-return.mjs'

const PREFIX = 'http://localhost:3000/api/v1/platform-workflow/v2'
const FRAME = 'http://localhost:3000/positions'
const ORIGIN = 'http://localhost:3000'
const get = (id, url) => ({ id, url, method: 'GET', resourceType: 'fetch', frameUrl: FRAME, redirected: false, body: null, localFlag: null, origin: null })
const post = (id, url, localFlag) => ({ id, url, method: 'POST', resourceType: 'fetch', frameUrl: FRAME, redirected: false, body: '{}', localFlag, origin: ORIGIN })
const codeOf = fn => {
  try { fn(); return null } catch (error) { return error.code }
}
const open = (account = 'alipay') => {
  const journey = createSessionJourney(account)
  journey.request(get(1, PREFIX + '/capabilities'))
  journey.response(1, 401)
  return journey
}
const connected = (account = 'alipay') => {
  const journey = open(account)
  journey.action('connect')
  journey.request(post(2, PREFIX + '/session/local', '1'))
  journey.response(2, 200)
  return journey
}
const authorized = (account = 'alipay') => {
  const journey = connected(account)
  journey.request(get(3, PREFIX + '/capabilities'))
  journey.response(3, 200)
  return journey
}
const selecting = (account = 'alipay') => {
  const journey = authorized(account)
  journey.action('select')
  return journey
}
const loaded = (account = 'alipay') => {
  const journey = selecting(account)
  journey.request(get(4, PREFIX + '/context?accountId=' + account))
  journey.request(get(5, PREFIX + '/observations?accountId=' + account))
  journey.response(4, 200)
  journey.request(get(6, PREFIX + '/transition?accountId=' + account))
  journey.request(get(7, PREFIX + '/transition-workspaces'))
  journey.response(7, 200)
  journey.response(5, 200)
  journey.response(6, 200)
  return journey
}
const complete = (account = 'alipay') => {
  const journey = loaded(account)
  journey.action('logout')
  journey.request(post(8, PREFIX + '/session/logout', null))
  journey.response(8, 200)
  return journey
}

test('CAP185 return retains one scoped context but requires fresh permissions and observations', async () => {
  const text = readFileSync(new URL('./session-journey.mjs', import.meta.url), 'utf8')
  const { createSessionJourney: make } = await import('data:text/javascript;base64,' + Buffer.from(returnJourney(text)).toString('base64'))
  const visit = variation => {
    const j = make('alipay')
    let id = 0
    const send = (req, status = 200) => { j.request(req); j.response(id, status) }
    const read = name => send(get(++id, PREFIX + '/' + name))
    const legs = ['transition?accountId=alipay', 'transition-workspaces']
    send(get(++id, PREFIX + '/capabilities'), 401)
    j.action('connect')
    send(post(++id, PREFIX + '/session/local', '1'))
    read('capabilities')
    j.action('select')
    if (variation === 'early') read(legs[0])
    read('observations?accountId=alipay')
    read('context?accountId=alipay')
    legs.forEach(read)
    if (variation === 'skip') j.action('logout')
    j.beginReturn()
    if (variation === 'unverified') read(legs[0])
    read('capabilities')
    read('observations?accountId=alipay')
    if (variation === 'switch') read('transition?accountId=tonghuashun')
    if (variation === 'reload') read('context?accountId=alipay')
    if (variation === 'reverse') legs.reverse()
    read(legs[0])
    if (variation === 'duplicate') read(legs[0])
    if (variation === 'missing') j.action('logout')
    read(legs[1])
    if (variation === 'twice') j.beginReturn()
    j.action('logout')
    send(post(++id, PREFIX + '/session/logout', null))
    return j.finish()
  }
  for (const order of ['forward', 'reverse']) assert.deepEqual(visit(order),
    { completed: true, phase: 'done', requestCount: 12, responseCount: 12, actionCount: 3 })
  for (const [variant, code] of Object.entries({
    early: 'REQUEST_TIMING_INVALID', skip: 'ACTION_RETURN_REQUIRED', unverified: 'REQUEST_REPLAYED',
    switch: 'REQUEST_ACCOUNT_MISMATCH', reload: 'REQUEST_REPLAYED', duplicate: 'REQUEST_REPLAYED',
    missing: 'ACTION_RETURN_REQUIRED', twice: 'ACTION_RETURN_INVALID',
  })) assert.equal(codeOf(() => visit(variant)), code, variant)
})

test('P31 两渠道与出口：一轮固定一户走完八步并给出无隐私摘要', () => {
  for (const account of ['alipay', 'tonghuashun']) {
    const fresh = createSessionJourney(account)
    assert.equal(Object.isFrozen(fresh), true)
    assert.equal(fresh.phase(), 'anonymous')
    const journey = complete(account)
    assert.equal(journey.phase(), 'done')
    const summary = journey.finish()
    assert.deepEqual(summary, { completed: true, phase: 'done', requestCount: 8, responseCount: 8, actionCount: 3 })
    assert.equal(JSON.stringify(summary).includes('http'), false)
    assert.equal(JSON.stringify(summary).includes(account), false)
    assert.equal(codeOf(() => journey.request(get(9, PREFIX + '/capabilities'))), 'JOURNEY_FINISHED')
    assert.equal(codeOf(() => journey.finish()), 'JOURNEY_FINISHED')
  }
  for (const value of ['other', '', null, 7]) {
    assert.equal(codeOf(() => createSessionJourney(value)), 'ACCOUNT_UNSUPPORTED')
  }
  assert.equal(codeOf(() => createSessionJourney('alipay', 'extra')), 'ACCOUNT_UNSUPPORTED')
})

test('P31 顺序：缺主动动作、提前申请与乱序一律拒绝', () => {
  assert.equal(codeOf(() => createSessionJourney('alipay').action('connect')), 'ACTION_NOT_ALLOWED')
  assert.equal(codeOf(() => createSessionJourney('alipay').action('login')), 'ACTION_UNKNOWN')
  assert.equal(codeOf(() => createSessionJourney('alipay').action(1)), 'ACTION_FIELD_INVALID')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, PREFIX + '/context?accountId=alipay'))), 'REQUEST_OUT_OF_ORDER')
  assert.equal(codeOf(() => open().request(post(2, PREFIX + '/session/local', '1'))), 'REQUEST_ACTION_REQUIRED')
  assert.equal(codeOf(() => open().request(post(2, PREFIX + '/session/logout', null))), 'REQUEST_OUT_OF_ORDER')
  assert.equal(codeOf(() => open().action('select')), 'ACTION_NOT_ALLOWED')
  assert.equal(codeOf(() => authorized().action('logout')), 'ACTION_NOT_ALLOWED')
  assert.equal(codeOf(() => loaded().request(post(9, PREFIX + '/session/logout', null))), 'REQUEST_ACTION_REQUIRED')
  assert.equal(codeOf(() => authorized().request(get(9, PREFIX + '/capabilities'))), 'REQUEST_REPLAYED')
  assert.equal(codeOf(() => createSessionJourney('alipay').finish()), 'FINISH_NOT_READY')
})

test('P31 时序：两条过渡取数只能在 context 已返回之后', () => {
  const early = selecting('alipay')
  early.request(get(4, PREFIX + '/context?accountId=alipay'))
  assert.equal(codeOf(() => early.request(get(6, PREFIX + '/transition?accountId=alipay'))), 'REQUEST_TIMING_INVALID')
  const earlyWorkspaces = selecting('alipay')
  earlyWorkspaces.request(get(4, PREFIX + '/context?accountId=alipay'))
  assert.equal(codeOf(() => earlyWorkspaces.request(get(7, PREFIX + '/transition-workspaces'))), 'REQUEST_TIMING_INVALID')
  const returned = selecting('alipay')
  returned.request(get(4, PREFIX + '/context?accountId=alipay'))
  returned.response(4, 200)
  assert.equal(codeOf(() => returned.request(get(6, PREFIX + '/transition?accountId=alipay'))), null)
})

test('P31 并发与乱序回包：observations 可滞后，四条取数可同时在途', () => {
  const journey = selecting('alipay')
  journey.request(get(4, PREFIX + '/context?accountId=alipay'))
  journey.request(get(5, PREFIX + '/observations?accountId=alipay'))
  journey.response(4, 200)
  journey.request(get(6, PREFIX + '/transition?accountId=alipay'))
  journey.request(get(7, PREFIX + '/transition-workspaces'))
  assert.equal(journey.phase(), 'context')
  journey.response(6, 200)
  journey.response(7, 200)
  assert.equal(journey.phase(), 'context')
  journey.response(5, 200)
  assert.equal(journey.phase(), 'await-logout')
  const inFlight = selecting('alipay')
  inFlight.request(get(4, PREFIX + '/context?accountId=alipay'))
  assert.equal(codeOf(() => inFlight.finish()), 'FINISH_NOT_READY')
})

test('P31 缺件：四条取数未齐不得登出也不得收尾', () => {
  const partial = selecting('alipay')
  partial.request(get(4, PREFIX + '/context?accountId=alipay'))
  partial.response(4, 200)
  partial.request(get(5, PREFIX + '/observations?accountId=alipay'))
  partial.response(5, 200)
  assert.equal(codeOf(() => partial.action('logout')), 'ACTION_NOT_ALLOWED')
  const missingObservations = selecting('alipay')
  missingObservations.request(get(4, PREFIX + '/context?accountId=alipay'))
  missingObservations.response(4, 200)
  missingObservations.request(get(6, PREFIX + '/transition?accountId=alipay'))
  missingObservations.request(get(7, PREFIX + '/transition-workspaces'))
  missingObservations.response(6, 200)
  missingObservations.response(7, 200)
  assert.equal(missingObservations.phase(), 'context')
  assert.equal(codeOf(() => missingObservations.action('logout')), 'ACTION_NOT_ALLOWED')
})

test('P31 越权与错户：只接受本轮那一户，过渡工作区绝无查询', () => {
  const journey = selecting('alipay')
  journey.request(get(4, PREFIX + '/context?accountId=alipay'))
  journey.response(4, 200)
  assert.equal(codeOf(() => journey.request(get(6, PREFIX + '/transition?accountId=tonghuashun'))), 'REQUEST_ACCOUNT_MISMATCH')
  const workspaces = selecting('alipay')
  workspaces.request(get(4, PREFIX + '/context?accountId=alipay'))
  workspaces.response(4, 200)
  assert.equal(codeOf(() => workspaces.request(get(7, PREFIX + '/transition-workspaces?accountId=alipay'))), 'REQUEST_URL_QUERY')
  assert.equal(codeOf(() => authorized('tonghuashun').request(get(9, PREFIX + '/observations?accountId=alipay'))), 'REQUEST_ACCOUNT_MISMATCH')
  assert.equal(codeOf(() => authorized('alipay').request(get(9, PREFIX + '/observations'))), 'REQUEST_URL_QUERY')
  assert.equal(codeOf(() => authorized('alipay').request(get(9, PREFIX + '/context?accountId=alipay&x=1'))), 'REQUEST_URL_QUERY')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, PREFIX + '/session/local'))), 'REQUEST_METHOD_MISMATCH')
})

test('P31 重定向、编码变种、多余查询与误路由一律拒绝', () => {
  const redirected = get(1, PREFIX + '/capabilities')
  redirected.redirected = true
  assert.equal(codeOf(() => createSessionJourney('alipay').request(redirected)), 'REQUEST_REDIRECTED')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, PREFIX + '/capabilities#x'))), 'REQUEST_URL_FRAGMENT')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, PREFIX + '/%63apabilities'))), 'REQUEST_URL_ENCODED')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, PREFIX + '/capabilities?x=1'))), 'REQUEST_URL_QUERY')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, 'http://localhost:3000/assets/app.js'))), 'REQUEST_NOT_ALLOWED')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(1, 'https://localhost:3000/api/v1/platform-workflow/v2/capabilities'))), 'REQUEST_NOT_ALLOWED')
  const frame = get(1, PREFIX + '/capabilities')
  frame.frameUrl = 'http://localhost:3000/dashboard'
  assert.equal(codeOf(() => createSessionJourney('alipay').request(frame)), 'REQUEST_FRAME_MISMATCH')
  const type = get(1, PREFIX + '/capabilities')
  type.resourceType = 'xhr'
  assert.equal(codeOf(() => createSessionJourney('alipay').request(type)), 'REQUEST_RESOURCE_TYPE')
  const method = get(1, PREFIX + '/capabilities')
  method.method = 'PUT'
  assert.equal(codeOf(() => createSessionJourney('alipay').request(method)), 'REQUEST_METHOD_INVALID')
})

test('P31 写入与字段：只允许两条会话写入，其余字段与写法一律拒绝', () => {
  assert.equal(codeOf(() => createSessionJourney('alipay').request(post(1, PREFIX + '/capabilities', null))), 'REQUEST_METHOD_MISMATCH')
  const withBody = get(1, PREFIX + '/capabilities')
  withBody.body = '{}'
  assert.equal(codeOf(() => createSessionJourney('alipay').request(withBody)), 'REQUEST_FIELD_MISMATCH')
  const badOrigin = open()
  badOrigin.action('connect')
  const originInput = post(2, PREFIX + '/session/local', '1')
  originInput.origin = 'http://localhost:4000'
  assert.equal(codeOf(() => badOrigin.request(originInput)), 'REQUEST_FIELD_MISMATCH')
  const badBody = open()
  badBody.action('connect')
  const bodyInput = post(2, PREFIX + '/session/local', '1')
  bodyInput.body = '{"a":1}'
  assert.equal(codeOf(() => badBody.request(bodyInput)), 'REQUEST_FIELD_MISMATCH')
  const flagless = open()
  flagless.action('connect')
  assert.equal(codeOf(() => flagless.request(post(2, PREFIX + '/session/local', null))), 'REQUEST_FIELD_MISMATCH')
  const flaggedLogout = loaded()
  flaggedLogout.action('logout')
  assert.equal(codeOf(() => flaggedLogout.request(post(8, PREFIX + '/session/logout', '1'))), 'REQUEST_FIELD_MISMATCH')
  const extra = get(1, PREFIX + '/capabilities')
  extra.note = 'x'
  assert.equal(codeOf(() => createSessionJourney('alipay').request(extra)), 'REQUEST_FIELD_INVALID')
  const missing = get(1, PREFIX + '/capabilities')
  delete missing.origin
  assert.equal(codeOf(() => createSessionJourney('alipay').request(missing)), 'REQUEST_FIELD_INVALID')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(get(0, PREFIX + '/capabilities'))), 'REQUEST_FIELD_INVALID')
  assert.equal(codeOf(() => createSessionJourney('alipay').request(null)), 'REQUEST_FIELD_INVALID')
  const duplicate = createSessionJourney('alipay')
  duplicate.request(get(1, PREFIX + '/capabilities'))
  assert.equal(codeOf(() => duplicate.request(get(1, PREFIX + '/capabilities'))), 'REQUEST_DUPLICATE_ID')
})

test('P31 响应：只绑定已准请求、一次性，状态必须与预期一致', () => {
  const unknown = createSessionJourney('alipay')
  assert.equal(codeOf(() => unknown.response(1, 401)), 'RESPONSE_UNKNOWN_ID')
  const direct = createSessionJourney('alipay')
  direct.request(get(1, PREFIX + '/capabilities'))
  assert.equal(codeOf(() => direct.response(1, 4000)), 'RESPONSE_STATUS_UNEXPECTED')
  const again = createSessionJourney('alipay')
  again.request(get(1, PREFIX + '/capabilities'))
  again.response(1, 401)
  assert.equal(codeOf(() => again.response(1, 401)), 'RESPONSE_ALREADY_BOUND')
  const shape = createSessionJourney('alipay')
  shape.request(get(1, PREFIX + '/capabilities'))
  assert.equal(codeOf(() => shape.response(1, '401')), 'RESPONSE_FIELD_INVALID')
  const pending = open('alipay')
  pending.action('connect')
  pending.request(post(2, PREFIX + '/session/local', '1'))
  assert.equal(codeOf(() => pending.response(2, 401)), 'RESPONSE_STATUS_UNEXPECTED')
})

test('P31 拒绝后重放：任一错误含非预期输入即永久失效，之后不能再报完成', () => {
  const journey = open('alipay')
  assert.equal(codeOf(() => journey.request(get(9, PREFIX + '/capabilities'))), 'REQUEST_REPLAYED')
  assert.equal(journey.phase(), 'failed')
  assert.equal(codeOf(() => journey.action('connect')), 'JOURNEY_FAILED')
  assert.equal(codeOf(() => journey.request(get(10, PREFIX + '/capabilities'))), 'JOURNEY_FAILED')
  assert.equal(codeOf(() => journey.response(1, 401)), 'JOURNEY_FAILED')
  assert.equal(codeOf(() => journey.finish()), 'JOURNEY_FAILED')
  const unexpected = selecting('alipay')
  unexpected.request(get(4, PREFIX + '/context?accountId=alipay'))
  assert.equal(codeOf(() => unexpected.request(get(6, PREFIX + '/transition?accountId=alipay'))), 'REQUEST_TIMING_INVALID')
  assert.equal(codeOf(() => unexpected.finish()), 'JOURNEY_FAILED')
})

test('P31 固定错误码不携带 URL、会话值或正文', () => {
  try {
    createSessionJourney('alipay').request(get(1, PREFIX + '/capabilities?token=abc'))
    assert.fail('应当抛出固定码')
  } catch (error) {
    assert.match(error.code, /^[A-Z][A-Z0-9_]{1,63}$/)
    assert.equal(error.message, error.code)
    assert.equal(error.fixed, true)
    assert.equal(error.message.includes('localhost'), false)
    assert.equal(error.message.includes('token'), false)
  }
})
