// P31: 私有合成持仓页显式本机会话协议的状态机。
// context 200 之后页面会再并发两条过渡取数；只做结构控制，不联网、不模拟浏览器、不回传伪成功、不输出会话值或正文。
const PREFIX = 'http://localhost:3000/api/v1/platform-workflow/v2'
const FRAME_URL = 'http://localhost:3000/positions'
const ORIGIN = 'http://localhost:3000'
const ACCOUNTS = ['alipay', 'tonghuashun']
const ACTIONS = ['connect', 'select', 'logout']
const REQUEST_KEYS = ['id', 'url', 'method', 'resourceType', 'frameUrl', 'redirected', 'body', 'localFlag', 'origin']
const ROUTES = {
  '/capabilities': { route: 'capabilities', method: 'GET', query: false },
  '/session/local': { route: 'local', method: 'POST', query: false },
  '/session/logout': { route: 'logout', method: 'POST', query: false },
  '/context': { route: 'context', method: 'GET', query: true },
  '/observations': { route: 'observations', method: 'GET', query: true },
  '/transition': { route: 'transition', method: 'GET', query: true },
  '/transition-workspaces': { route: 'transition-workspaces', method: 'GET', query: false },
}
const PHASES = {
  anonymous: { slots: [{ key: 'capabilities-anonymous', route: 'capabilities', status: 401 }], next: 'await-connect' },
  'await-connect': { action: 'connect', slots: [], next: 'local-session' },
  'local-session': { slots: [{ key: 'session-local', route: 'local', status: 200, localFlag: '1' }], next: 'capabilities' },
  capabilities: { slots: [{ key: 'capabilities-authenticated', route: 'capabilities', status: 200 }], next: 'await-select' },
  'await-select': { action: 'select', slots: [], next: 'context' },
  context: {
    slots: [
      { key: 'context', route: 'context', status: 200 },
      { key: 'observations', route: 'observations', status: 200 },
      { key: 'transition', route: 'transition', status: 200, after: 'context' },
      { key: 'transition-workspaces', route: 'transition-workspaces', status: 200, after: 'context' },
    ],
    next: 'await-logout',
  },
  'await-logout': { action: 'logout', slots: [], next: 'logout' },
  logout: { slots: [{ key: 'session-logout', route: 'logout', status: 200, localFlag: null }], next: 'done' },
  done: { slots: [], next: null },
}
const ALL_SLOTS = Object.values(PHASES).flatMap(spec => spec.slots)

const fixedError = code => {
  const error = new Error(code)
  error.code = code
  error.fixed = true
  return error
}
const isPlain = value => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
const isPositiveSafeInteger = value => Number.isSafeInteger(value) && value > 0
const isNullOrString = value => value === null || typeof value === 'string'

export function createSessionJourney(accountId) {
  if (arguments.length !== 1 || typeof accountId !== 'string' || !ACCOUNTS.includes(accountId)) {
    throw fixedError('ACCOUNT_UNSUPPORTED')
  }

  let phase = 'anonymous'
  let failed = false
  let finished = false
  let requestCount = 0
  let responseCount = 0
  let actionCount = 0
  const usedIds = new Set()
  const usedSlots = new Set()
  const doneSlots = new Set()
  const inflight = new Map()
  const bound = new Set()

  const fail = code => {
    failed = true
    phase = 'failed'
    throw fixedError(code)
  }

  const classify = (url, method) => {
    if (url.includes('#')) fail('REQUEST_URL_FRAGMENT')
    if (url.includes('%')) fail('REQUEST_URL_ENCODED')
    if (!url.startsWith(PREFIX)) fail('REQUEST_NOT_ALLOWED')
    const rest = url.slice(PREFIX.length)
    const mark = rest.indexOf('?')
    const path = mark === -1 ? rest : rest.slice(0, mark)
    const query = mark === -1 ? undefined : rest.slice(mark + 1)
    const known = ROUTES[path]
    if (known === undefined) fail('REQUEST_NOT_ALLOWED')
    if (known.method !== method) fail('REQUEST_METHOD_MISMATCH')
    if (!known.query && query !== undefined) fail('REQUEST_URL_QUERY')
    if (known.query) {
      if (query === undefined || !query.startsWith('accountId=')) fail('REQUEST_URL_QUERY')
      const value = query.slice('accountId='.length)
      if (value.includes('&') || value.includes('=')) fail('REQUEST_URL_QUERY')
      if (value !== accountId) fail('REQUEST_ACCOUNT_MISMATCH')
    }
    return known.route
  }

  function request(input) {
    if (arguments.length !== 1 || !isPlain(input)) fail('REQUEST_FIELD_INVALID')
    const keys = Object.keys(input)
    if (keys.length !== REQUEST_KEYS.length || !REQUEST_KEYS.every(key => keys.includes(key))) fail('REQUEST_FIELD_INVALID')
    const { id, url, method, resourceType, frameUrl, redirected, body, localFlag, origin } = input
    if (!isPositiveSafeInteger(id) || typeof url !== 'string' || url === '' || typeof method !== 'string'
      || typeof resourceType !== 'string' || typeof frameUrl !== 'string' || typeof redirected !== 'boolean'
      || !isNullOrString(body) || !isNullOrString(localFlag) || !isNullOrString(origin)) fail('REQUEST_FIELD_INVALID')
    if (frameUrl !== FRAME_URL) fail('REQUEST_FRAME_MISMATCH')
    if (resourceType !== 'fetch') fail('REQUEST_RESOURCE_TYPE')
    if (redirected !== false) fail('REQUEST_REDIRECTED')
    if (method !== 'GET' && method !== 'POST') fail('REQUEST_METHOD_INVALID')
    if (method === 'GET' && (body !== null || localFlag !== null || origin !== null)) fail('REQUEST_FIELD_MISMATCH')
    if (method === 'POST' && (origin !== ORIGIN || body !== '{}')) fail('REQUEST_FIELD_MISMATCH')
    if (usedIds.has(id)) fail('REQUEST_DUPLICATE_ID')
    const route = classify(url, method)
    const spec = PHASES[phase]
    const slot = spec.slots.find(item => item.route === route)
    if (slot === undefined) {
      const after = spec.action === undefined ? null : PHASES[spec.next]
      if (after !== null && after.slots.some(item => item.route === route)) fail('REQUEST_ACTION_REQUIRED')
      if (ALL_SLOTS.some(item => item.route === route && usedSlots.has(item.key))) fail('REQUEST_REPLAYED')
      fail('REQUEST_OUT_OF_ORDER')
    }
    if (usedSlots.has(slot.key)) fail('REQUEST_REPLAYED')
    if (slot.after !== undefined && !doneSlots.has(slot.after)) fail('REQUEST_TIMING_INVALID')
    if (method === 'POST' && localFlag !== slot.localFlag) fail('REQUEST_FIELD_MISMATCH')
    usedIds.add(id)
    usedSlots.add(slot.key)
    inflight.set(id, { key: slot.key, status: slot.status })
    requestCount += 1
  }

  function response(id, status) {
    if (arguments.length !== 2 || !isPositiveSafeInteger(id) || !isPositiveSafeInteger(status)) fail('RESPONSE_FIELD_INVALID')
    if (bound.has(id)) fail('RESPONSE_ALREADY_BOUND')
    const pending = inflight.get(id)
    if (pending === undefined) fail('RESPONSE_UNKNOWN_ID')
    if (status !== pending.status) fail('RESPONSE_STATUS_UNEXPECTED')
    inflight.delete(id)
    bound.add(id)
    doneSlots.add(pending.key)
    responseCount += 1
    const spec = PHASES[phase]
    if (spec.slots.every(item => doneSlots.has(item.key)) && inflight.size === 0) phase = spec.next
  }

  function action(name) {
    if (arguments.length !== 1 || typeof name !== 'string') fail('ACTION_FIELD_INVALID')
    if (!ACTIONS.includes(name)) fail('ACTION_UNKNOWN')
    const spec = PHASES[phase]
    if (spec.action !== name) fail('ACTION_NOT_ALLOWED')
    actionCount += 1
    phase = spec.next
  }

  function finish() {
    if (arguments.length !== 0) fail('FINISH_FIELD_INVALID')
    if (phase !== 'done' || inflight.size !== 0) fail('FINISH_NOT_READY')
    finished = true
    return { completed: true, phase: 'done', requestCount, responseCount, actionCount }
  }

  const guard = fn => function (...args) {
    if (finished) throw fixedError('JOURNEY_FINISHED')
    if (failed) throw fixedError('JOURNEY_FAILED')
    return fn.apply(this, args)
  }

  return Object.freeze({
    phase: () => phase,
    request: guard(request),
    response: guard(response),
    action: guard(action),
    finish: guard(finish),
  })
}
