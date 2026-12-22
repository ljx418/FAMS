// session-wire.mjs: P34：会话接线适配器；只核验放行，不改包不注入不重试不输出原文。
import { createSessionJourney } from './session-journey.mjs'
import { positionChecks } from './position-checks.mjs'
import { transitionChecks } from './transition-contract.mjs'
const PREFIX = 'http://localhost:3000/api/v1/platform-workflow/'
const COOKIE_NAME = 'fams_fixture'
const COOKIE_PATH = 'path=/api/v1/platform-workflow'
const LOCAL_FLAG = 'x-fams-local-session'
const ACCOUNTS = ['alipay', 'tonghuashun']
const FORBIDDEN = ['authorization', 'proxy-authorization', 'forwarded', 'x-user-id', 'x-account-id', 'x-http-method-override']
const SESSION_SCHEMA = 'fams.platform-session.v1'
const OBSERVATION_SCHEMA = 'fams.sb-account-observation.v1'
const BLOCKER = 'OBSERVATION_SOURCE_UNAVAILABLE'
const WAIT_MS = 8000
const REQUIRED = ['local', 'caps', 'context', 'observations', 'transition', 'directory']
const fixed = (code) => { const error = new Error(code); error.code = code; error.fixed = true; return error }
const codeOf = (error) => (error?.fixed === true && typeof error.code === 'string' && /^[A-Z_]{1,50}$/.test(error.code) ? error.code : 'WIRE_FAILED')
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const slotOf = (url) => {
  const path = url.split('?')[0]
  if (path.endsWith('/session/local')) return 'local'
  if (path.endsWith('/session/logout')) return 'logout'
  if (path.endsWith('/capabilities')) return 'capabilities'
  if (path.endsWith('/transition-workspaces')) return 'transition-workspaces'
  if (path.endsWith('/transition')) return 'transition'
  if (path.endsWith('/context')) return 'context'
  if (path.endsWith('/observations')) return 'observations'
  return null
}
export function createSessionWire(page, expected) {
  if (!isObject(page) || typeof page.mainFrame !== 'function' || typeof page.context !== 'function') throw fixed('WIRE_PAGE_INVALID')
  if (!isObject(expected) || !ACCOUNTS.includes(expected.accountId)) throw fixed('WIRE_EXPECTED_INVALID')
  const accountId = expected.accountId
  const journey = createSessionJourney(accountId)
  let locked = null
  let nextId = 0
  let sessionBound = false
  let sessionCookie = null
  let sessionSettled = false
  let rowsChecked = false
  let doneChecked = false
  let tail = Promise.resolve()
  const waiters = []
  const requests = new Map()
  const pending = []
  const seen = {}
  const settle = () => { if (sessionSettled) return; sessionSettled = true; while (waiters.length > 0) waiters.shift()() }
  const fail = (code) => { if (locked === null) locked = code; settle() }
  const waitSession = () => new Promise((resolve) => {
    if (sessionSettled) return resolve()
    const timer = setTimeout(() => fail('WIRE_SESSION_TIMEOUT'), WAIT_MS)
    waiters.push(() => { clearTimeout(timer); resolve() })
  })
  const abortQuiet = async (route) => { try { await route.abort() } catch (error) { fail(codeOf(error)) } }
  const collect = async (res, slot) => {
    try {
      if (slot === 'capabilities-anonymous') return
      const list = await res.headersArray()
      if (slot === 'local') {
        const cookies = list.filter((item) => item.name.toLowerCase() === 'set-cookie')
        if (cookies.length !== 1) throw fixed('WIRE_SET_COOKIE')
        const raw = String(cookies[0].value).split(';').map((item) => item.trim())
        const head = raw[0]
        const mark = head.indexOf('=')
        if (mark <= 0 || head.slice(0, mark) !== COOKIE_NAME || !/^[^;\s]+$/.test(head.slice(mark + 1))) throw fixed('WIRE_SET_COOKIE')
        const attrs = raw.slice(1).map((item) => item.toLowerCase())
        if (!attrs.includes('httponly') || !attrs.includes('samesite=strict') || !attrs.includes(COOKIE_PATH) || !attrs.includes('max-age=1800') || attrs.some((item) => item.startsWith('domain='))) throw fixed('WIRE_SET_COOKIE')
        const cache = list.filter((item) => item.name.toLowerCase() === 'cache-control').map((item) => item.value.toLowerCase()).join(',')
        if (!cache.split(',').some(value => value.trim() === 'no-store')) throw fixed('WIRE_CACHE_CONTROL')
        sessionCookie = head.slice(mark + 1)
        settle()
      }
      const body = await res.json()
      if (slot === 'local' || slot === 'logout') {
        if (!isObject(body) || body.schemaVersion !== SESSION_SCHEMA || body.status !== (slot === 'local' ? 'connected' : 'signed_out')) throw fixed('WIRE_SESSION_BODY')
        seen[slot] = body
        return
      }
      if (slot === 'observations') {
        if (!isObject(body) || body.schemaVersion !== OBSERVATION_SCHEMA || body.principalId !== expected.principalId || body.accountId !== accountId) throw fixed('WIRE_OBSERVATION')
        if (body.status !== 'insufficient' || body.observation !== null || !Array.isArray(body.blockers) || body.blockers.length !== 1 || body.blockers[0] !== BLOCKER) throw fixed('WIRE_OBSERVATION')
        seen.observations = body
        return
      }
      if (slot === 'capabilities-authenticated') seen.caps = body
      else if (slot === 'context') seen.context = body
      else if (slot === 'transition') seen.transition = body
      else if (slot === 'transition-workspaces') seen.directory = body
    } catch (error) {
      fail(codeOf(error))
    }
  }
  const handle = async (route) => {
    if (locked !== null) { await abortQuiet(route); return }
    try {
      const request = route.request()
      if (!isObject(request) || requests.has(request)) throw fixed('WIRE_REQUEST_INVALID')
      const id = nextId + 1
      nextId = id
      const url = request.url()
      const entry = { id, url, slot: null, responded: false }
      requests.set(request, entry)
      if (request.redirectedFrom() !== null) throw fixed('WIRE_REDIRECTED')
      const frame = request.frame()
      if (frame !== page.mainFrame()) throw fixed('WIRE_FRAME')
      const headers = await request.allHeaders()
      for (const key of Object.keys(headers)) {
        const name = key.toLowerCase()
        if (FORBIDDEN.includes(name) || name.startsWith('x-forwarded-') || (name.startsWith('x-fams-') && name !== LOCAL_FLAG)) throw fixed('WIRE_HEADER_FORBIDDEN')
      }
      const post = request.postData()
      journey.request({ id, url, method: request.method(), resourceType: request.resourceType(), frameUrl: frame.url(), redirected: false, body: post === undefined ? null : post, localFlag: headers[LOCAL_FLAG] === undefined ? null : headers[LOCAL_FLAG], origin: headers.origin === undefined ? null : headers.origin })
      const afterSession = sessionBound
      const slot = slotOf(url)
      entry.slot = slot === 'capabilities' ? (afterSession ? 'capabilities-authenticated' : 'capabilities-anonymous') : slot
      if (slot === 'local') sessionBound = true
      const cookie = typeof headers.cookie === 'string' ? headers.cookie : ''
      if (!afterSession) {
        if (cookie !== '') throw fixed('WIRE_COOKIE_UNEXPECTED')
      } else {
        await waitSession()
        if (locked !== null) throw fixed(locked)
        const pairs = cookie.split(';').map((item) => item.trim()).filter((item) => item !== '')
        const mark = pairs.length === 1 ? pairs[0].indexOf('=') : -1
        if (pairs.length !== 1) throw fixed('WIRE_COOKIE_UNEXPECTED')
        if (sessionCookie === null || mark <= 0 || pairs[0].slice(0, mark) !== COOKIE_NAME || pairs[0].slice(mark + 1) !== sessionCookie) throw fixed('WIRE_COOKIE_MISMATCH')
      }
      await route.continue()
    } catch (error) {
      fail(codeOf(error))
      await abortQuiet(route)
    }
  }
  const onResponse = (res) => {
    if (locked !== null) return
    try {
      if (!isObject(res)) throw fixed('WIRE_RESPONSE_INVALID')
      const request = res.request()
      const entry = requests.get(request)
      if (entry === undefined) throw fixed('WIRE_RESPONSE_UNKNOWN')
      if (entry.responded) throw fixed('WIRE_RESPONSE_DUPLICATE')
      entry.responded = true
      if (request.redirectedFrom() !== null) throw fixed('WIRE_REDIRECTED')
      if (res.url() !== entry.url) throw fixed('WIRE_RESPONSE_URL')
      journey.response(entry.id, res.status())
      pending.push(collect(res, entry.slot))
    } catch (error) {
      fail(codeOf(error))
    }
  }
  const assertClean = async (visibleRows) => {
    try {
      if (locked !== null) throw fixed(locked)
      await Promise.all(pending.slice())
      if (locked !== null) throw fixed(locked)
      if (visibleRows === null) {
        if (journey.phase() !== 'done' || seen.logout === undefined) throw fixed('WIRE_NOT_READY')
        const cookies = await page.context().cookies()
        if (!Array.isArray(cookies) || cookies.length !== 0) throw fixed('WIRE_COOKIE_RESIDUE')
        doneChecked = true
        return
      }
      for (const key of REQUIRED) {
        if (seen[key] === undefined) throw fixed('WIRE_MISSING')
      }
      const found = seen.caps?.allowedAccounts
      if (!Array.isArray(found) || found.length !== 2 || !ACCOUNTS.every(account => found.includes(account)) ||
        seen.caps.writeEnabled !== false || seen.caps.observationsEnabled !== true) throw fixed('WIRE_CAPABILITIES')
      const pos = positionChecks(expected, seen.caps, seen.context, visibleRows)
      if (pos?.boundAccount !== true || pos?.holdingsVisible !== true) throw fixed('WIRE_POSITION')
      if (transitionChecks(expected, seen.context.context, seen.transition, seen.directory) !== true) throw fixed('WIRE_TRANSITION')
      rowsChecked = true
    } catch (error) {
      fail(codeOf(error))
      throw fixed(locked)
    }
  }
  const finish = async () => {
    try {
      if (locked !== null) throw fixed(locked)
      await tail
      await Promise.all(pending)
      if (locked !== null) throw fixed(locked)
      if (!rowsChecked || !doneChecked) throw fixed('WIRE_NOT_VERIFIED')
      return journey.finish()
    } catch (error) {
      fail(codeOf(error))
      throw fixed(locked)
    }
  }
  const accepts = (request) => { try { const url = request.url(); return typeof url === 'string' && url.startsWith(PREFIX) } catch (error) { return false } }
  const enqueue = (task) => { const run = tail.then(task); tail = run.then(() => {}, () => {}); return run }
  return Object.freeze({ journey, accepts, route: (route) => enqueue(() => handle(route)), response: onResponse,
    assertClean, finish, failure: () => locked })
}
