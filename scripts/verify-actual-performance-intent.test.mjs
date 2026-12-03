import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'offline-v1')
const require = createRequire(import.meta.url)
const tsPath = '/repo/backend/node_modules/typescript/lib/typescript.js'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha256(readFileSync(tsPath)), '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
const ts = require(tsPath)
const bytes = readFileSync(new URL('./ActualPerformance.tsx', import.meta.url))
console.log('ActualPerformance.tsx SHA-256', sha256(bytes))
const source = ts.createSourceFile('ActualPerformance.tsx', bytes.toString('utf8'),
  ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
assert.deepEqual(source.parseDiagnostics, [])

function declaration(statements, name) {
  const statement = statements.find(item =>
    (ts.isFunctionDeclaration(item) && item.name?.text === name) ||
    (ts.isVariableStatement(item) && item.declarationList.declarations.some(entry => entry.name.getText(source) === name)))
  assert.ok(statement, `Missing declaration ${name}`)
  return statement
}

const component = declaration(source.statements, 'ActualPerformance').declarationList.declarations[0].initializer
const statements = component.body.statements
const cutoff = declaration(statements, 'chartOption')
let readClick
function findReadClick(node) {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const attrs = node.attributes.properties.filter(ts.isJsxAttribute)
    if (attrs.some(attr => attr.name.getText(source) === 'data-testid' &&
        attr.initializer && ts.isStringLiteral(attr.initializer) && attr.initializer.text === 'actual-performance-load')) {
      readClick = attrs.find(attr => attr.name.getText(source) === 'onClick')?.initializer
    }
  }
  ts.forEachChild(node, findReadClick)
}
findReadClick(component)
assert.ok(readClick && ts.isJsxExpression(readClick) && readClick.expression)
const closure = ts.transpileModule(`
  ${declaration(source.statements, 'isPlatformAuthorizationFailure').getText(source)}
  ${declaration(source.statements, 'scopeFromSearch').getText(source)}
  ${declaration(source.statements, 'rangeFromScope').getText(source)}
  function render() {
    ${statements.slice(0, statements.indexOf(cutoff)).map(item => item.getText(source)).join('\n')}
    return { rawPayload, payload, readScope, error, loading, requestSequence,
      capabilityScope, platformIdentity, payloadVersion, draft, setDraft, handleRead: ${readClick.expression.getText(source)} };
  }
  render
`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function deferred() {
  let resolve
  let reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

const scope = (accountId, source = 'mainline', end = '2026-02-01') =>
  new URLSearchParams({ accountId, source, currency: 'CNY', start: '2026-01-01', end })
const identity = 'mainline:fixture'
const nextTurn = () => new Promise(resolve => setImmediate(resolve))
class ApiFailure extends Error {
  constructor(code, status, message) {
    super(message)
    this.code = code
    this.status = status
  }
}

function fixture(initialSearch) {
  // Model dependency identity and cleanup/setup order. Browser commit timing and
  // React batching are left to the affected App verification.
  let search = initialSearch
  let activeIdentity = identity
  let cursor
  let jobs
  let current
  let dirty
  const hooks = []
  const writes = []
  const requests = []
  const checks = []
  const key = value => JSON.stringify(Object.values(value))
  const mainline = new Map()
  const platform = new Map()
  const cache = storage => ({
    read(cacheKey, owner) { return storage.get(JSON.stringify([cacheKey, owner])) },
    write(cacheKey, owner, value) { storage.set(JSON.stringify([cacheKey, owner]), { value }) },
    invalidate(prefix) {
      for (const entry of storage.keys()) {
        if (JSON.parse(entry)[0].startsWith(prefix)) storage.delete(entry)
      }
    },
  })
  const getHook = initialize => {
    const index = cursor++
    return hooks[index] ??= initialize(index)
  }
  const sameDeps = (left, right) => left && left.length === right.length &&
    left.every((value, index) => Object.is(value, right[index]))
  const useMemo = (factory, deps) => {
    const hook = getHook(() => ({}))
    if (!sameDeps(hook.deps, deps)) Object.assign(hook, { deps, value: factory() })
    return hook.value
  }
  const useEffect = phase => (setup, deps) => {
    const hook = getHook(() => ({ phase }))
    if (!sameDeps(hook.deps, deps)) {
      hook.deps = deps
      jobs[phase].push({ hook, setup })
    }
  }
  const request = source => (target, signal) => {
    const pending = deferred()
    requests.push({ ...pending, source, target, signal })
    return pending.promise
  }
  const render = runInNewContext(closure, {
    AbortController, URLSearchParams, ActualPerformanceApiFailure: ApiFailure, PlatformWorkflowError: class extends ApiFailure {},
    useSearchParams: () => [search, next => { search = next; dirty = true }],
    useReadOnlyIdentity: () => activeIdentity,
    useRef: current => getHook(() => ({ current })),
    useState: initial => {
      const hook = getHook(index => ({
        value: typeof initial === 'function' ? initial() : initial,
        set(update) {
          writes.push(index)
          const value = typeof update === 'function' ? update(hook.value) : update
          if (!Object.is(value, hook.value)) dirty = true
          hook.value = value
        },
      }))
      return [hook.value, hook.set]
    },
    useMemo, useCallback: (callback, deps) => useMemo(() => callback, deps),
    useEffect: useEffect('passive'), useLayoutEffect: useEffect('layout'),
    dayjs: () => ({ isValid: () => true }),
    expireSbObservation: () => undefined,
    actualPerformanceScope: ({ accountId, currency, start, end, basketId, strategyKey }) =>
      ({ subject: 'fixture:actual', accountId, currency, start, end, basketId, strategyKey }),
    pageCacheKey: key,
    actualPerformanceCache: cache(mainline), platformPerformanceCache: cache(platform),
    actualPerformanceService: {
      actual: request('mainline'),
      capabilities: async () => ({ identity: activeIdentity, payload: { supported: true } }),
    },
    platformActualPerformanceService: {
      actual: request('platform'),
      capabilities(accountId, signal) {
        const pending = deferred()
        checks.push({ ...pending, accountId, signal })
        return pending.promise
      },
    },
    sbWorkflowService: {
      capabilities: async () => ({
        allowedAccounts: ['A', 'B'], principalId: 'fixture', observationsEnabled: false,
      }),
      observations: async () => null,
    },
  }, { filename: 'ActualPerformance.extracted.js' })

  function commit() {
    for (let pass = 0; pass < 20; pass++) {
      dirty = false
      cursor = 0
      jobs = { layout: [], passive: [] }
      current = render()
      for (const phase of ['layout', 'passive']) {
        for (const { hook } of jobs[phase]) hook.cleanup?.()
        for (const { hook, setup } of jobs[phase]) hook.cleanup = setup()
      }
      if (!dirty) return current
    }
    assert.fail('Effect dependencies did not settle')
  }

  return {
    commit, requests, checks, writes, mainline, platform,
    route(next) { search = next; return commit() },
    switchIdentity(next) { activeIdentity = next; return commit() },
    seed(next, value, owner = identity, version = '[1,1]') {
      const { accountId, currency, start, end, source } = Object.fromEntries(next)
      const isPlatform = source === 'platform'
      const fields = { subject: 'fixture:actual', accountId, currency, start, end, basketId: null, strategyKey: null }
      if (isPlatform) Object.assign(fields, { scenario: 'platform', version })
      cache(isPlatform ? platform : mainline).write(key(fields), owner, value)
    },
    unmount() {
      for (const phase of ['layout', 'passive']) {
        for (const hook of hooks) if (hook.phase === phase) hook.cleanup?.()
      }
    },
  }
}

function response(marker, owner = identity) {
  return { identity: owner, payload: { marker }, receivedAt: 1 }
}

test('cached B stays visible after the pending A succeeds', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.commit()
  const [old] = page.requests
  const b = scope('B')
  page.seed(b, { marker: 'cached B' })
  assert.equal(page.route(b).payload.marker, 'cached B')
  assert.equal(page.requests.length, 1)
  old.resolve(response('late A'))
  await nextTurn()
  const after = page.commit()
  assert.deepEqual(
    [after.payload?.marker, after.rawPayload?.marker, after.readScope?.accountId],
    ['cached B', 'cached B', 'B'],
    'late A must leave B displayed with B state',
  )
  assert.equal(old.signal.aborted, true)
})

test('late A rejection and finally perform no writes after cached B', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.commit()
  const [old] = page.requests
  const b = scope('B')
  page.seed(b, { marker: 'cached B' })
  const before = page.route(b)
  assert.equal(before.payload.marker, 'cached B')
  assert.equal(before.loading, false)
  assert.equal(old.signal.aborted, true)
  await nextTurn()
  page.commit()
  const writes = page.writes.length
  old.reject(new ApiFailure('FORBIDDEN', 403, 'late A failure'))
  await nextTurn()
  const after = page.commit()
  assert.equal(after.payload, before.payload)
  assert.equal(after.error, null)
  assert.equal(page.writes.length, writes, 'including setLoading from the old finally')
  assert.equal(page.requests.length, 1)
})

test('uncached B is fetched once and A finally cannot stop B loading', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.commit()
  const [old] = page.requests
  assert.equal(page.route(scope('B')).loading, true)
  const [, fresh] = page.requests
  assert.equal(fresh.target.accountId, 'B')
  assert.equal(old.signal.aborted, true)
  await nextTurn()
  page.commit()
  const writes = page.writes.length
  old.resolve(response('late A'))
  await nextTurn()
  assert.equal(page.commit().loading, true)
  assert.equal(page.writes.length, writes)
  assert.equal(page.mainline.size, 0)
  fresh.resolve(response('network B'))
  await nextTurn()
  const after = page.commit()
  assert.equal(after.payload.marker, 'network B')
  assert.equal(after.loading, false)
  assert.equal(page.requests.length, 2)
})

for (const [name, target] of [
  ['platform awaiting capability', scope('A', 'platform')],
  ['unsupported source', scope('A', 'unknown')],
  ['missing account', scope('')],
  ['incomplete range', scope('A', 'mainline', '')],
]) {
  test(`mainline read retires on navigation to ${name}`, { timeout: 1000 }, async () => {
    const page = fixture(scope('A'))
    page.commit()
    const [old] = page.requests
    const sequence = page.commit().requestSequence.current
    const afterRoute = page.route(target)
    assert.equal(old.signal.aborted, true)
    assert.ok(afterRoute.requestSequence.current > sequence)
    assert.equal(afterRoute.loading, false)
    assert.equal(afterRoute.payload, null)
    await nextTurn()
    page.commit()
    const writes = page.writes.length
    old.resolve(response('late A'))
    await nextTurn()
    assert.equal(page.writes.length, writes)
    assert.equal(page.requests.length, 1)
    assert.equal(page.mainline.size, 0)
  })
}

test('unmount retires a manual request started after a cache hit', { timeout: 1000 }, async () => {
  const canonical = scope('A')
  canonical.delete('source')
  const page = fixture(canonical)
  page.seed(scope('A'), { marker: 'cache A' })
  const cached = page.commit()
  assert.equal(cached.payload.marker, 'cache A')
  assert.equal(page.requests.length, 0)
  cached.handleRead()
  const manual = page.commit()
  const [old] = page.requests
  assert.equal(manual.loading, true)
  assert.equal(page.requests.length, 1)
  const sequence = manual.requestSequence.current
  page.unmount()
  assert.equal(old.signal.aborted, true)
  assert.ok(manual.requestSequence.current > sequence)
  const writes = page.writes.length
  old.resolve(response('after unmount'))
  await nextTurn()
  assert.equal(page.writes.length, writes)
  assert.equal(page.mainline.size, 1)
})

test('manual mainline submit for a changed draft bypasses its cache exactly once', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.seed(scope('A'), { marker: 'cache A' })
  page.seed(scope('B'), { marker: 'cache B' })
  const state = page.commit()
  state.setDraft({ ...state.draft, accountId: 'B' })
  page.commit().handleRead()
  assert.equal(page.commit().loading, true)
  assert.equal(page.requests.length, 1)
  const [fresh] = page.requests
  assert.equal(fresh.target.accountId, 'B')
  assert.equal(fresh.signal.aborted, false)
  fresh.resolve(response('manual B'))
  await nextTurn()
  assert.equal(page.commit().payload.marker, 'manual B')
  assert.equal(page.requests.length, 1)
})

test('manual incomplete scope still reports the existing input error', { timeout: 1000 }, () => {
  const page = fixture(scope('A'))
  page.commit()
  const [old] = page.requests
  const state = page.commit()
  state.setDraft({ ...state.draft, end: '' })
  page.commit().handleRead()
  const after = page.commit()
  assert.equal(after.error.code, 'INCOMPLETE_SCOPE')
  assert.equal(old.signal.aborted, true)
  assert.equal(page.requests.length, 1)
})

test('mainline identity change hides old-identity cache and rejects mismatched responses', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.seed(scope('A'), { marker: 'prior identity cache' })
  assert.equal(page.commit().payload.marker, 'prior identity cache')
  const afterSwitch = page.switchIdentity('mainline:replacement')
  assert.equal(afterSwitch.payload, null)
  assert.equal(page.requests.length, 1)
  page.requests[0].resolve(response('wrong principal'))
  await nextTurn()
  assert.equal(page.commit().payload, null)
  assert.equal(page.commit().loading, false)
  assert.equal(page.mainline.size, 1)
  assert.equal(page.requests.length, 1)
})

const platformIdentity = 'platform:fixture'
const capability = (series = 1, role = 1) => ({
  identity: platformIdentity,
  payload: { supported: true, platformSeriesVersion: series, platformRoleVersion: role },
})
const platformResponse = (marker, series = 1, role = 1) => ({
  ...response(marker, platformIdentity), seriesVersion: series, roleVersion: role,
  basketBindings: [], roleLabels: [],
})

async function grant(page, series, role) {
  page.checks.at(-1).resolve(capability(series, role))
  await nextTurn()
  return page.commit()
}

test('platform grant and cache hit retire the old mainline read without a fallback', { timeout: 1000 }, async () => {
  const page = fixture(scope('A'))
  page.commit()
  const [old] = page.requests
  const next = scope('A', 'platform')
  page.seed(next, { marker: 'platform cache' }, platformIdentity)
  assert.equal(page.route(next).payload, null)
  assert.equal(old.signal.aborted, true)
  const granted = await grant(page)
  assert.equal(granted.payload.marker, 'platform cache')
  assert.equal(granted.payloadVersion, '[1,1]')
  const writes = page.writes.length
  old.resolve(response('late mainline'))
  await nextTurn()
  assert.equal(page.commit().payload.marker, 'platform cache')
  assert.equal(page.writes.length, writes)
  assert.equal(page.requests.length, 1)
})

test('platform refresh bypasses cache and revocation clears the account capability and platform cache', { timeout: 1000 }, async () => {
  const route = scope('A', 'platform')
  const page = fixture(route)
  page.seed(route, { marker: 'platform cache' }, platformIdentity)
  page.seed(scope('A'), { marker: 'mainline cache' })
  page.commit()
  const cached = await grant(page)
  assert.equal(cached.payload.marker, 'platform cache')
  assert.equal(page.requests.length, 0)
  cached.handleRead()
  assert.equal(page.commit().payload, null)
  assert.equal(page.requests.length, 0)
  assert.equal(page.checks.length, 2)
  assert.equal(page.checks[0].signal.aborted, true)
  await grant(page)
  const [current] = page.requests
  assert.equal(current.source, 'platform')
  current.reject(new ApiFailure('FORBIDDEN', 403, 'fixture grant revoked'))
  await nextTurn()
  const denied = page.commit()
  assert.equal(denied.error.code, 'FORBIDDEN')
  assert.equal(denied.payload, null)
  assert.equal(denied.capabilityScope, '')
  assert.equal(denied.platformIdentity, '')
  assert.equal(page.checks[1].signal.aborted, true)
  assert.equal(page.platform.size, 0)
  assert.equal(page.mainline.size, 1)
  assert.equal(page.requests.length, 1)
})

test('platform version mismatch forces one recovery with the refreshed version', { timeout: 1000 }, async () => {
  const page = fixture(scope('A', 'platform'))
  page.commit()
  await grant(page)
  page.requests[0].resolve(platformResponse('wrong role', 1, 2))
  await nextTurn()
  const changed = page.commit()
  assert.equal(changed.error.code, 'SOURCE_CHANGED')
  assert.equal(changed.payload, null)
  assert.equal(page.checks.length, 2)
  assert.equal(page.platform.size, 0)
  assert.equal(page.requests.length, 1)
  page.seed(scope('A', 'platform'), { marker: 'old recovery cache' }, platformIdentity, '[1,2]')
  await grant(page, 1, 2)
  assert.equal(page.requests.length, 2)
  page.requests[1].resolve(platformResponse('still wrong', 2, 2))
  await nextTurn()
  const failed = page.commit()
  assert.equal(failed.error.code, 'SOURCE_CHANGED')
  assert.equal(failed.payload, null)
  assert.equal(page.checks.length, 2, 'no second automatic capability refresh')
  assert.equal(page.requests.length, 2)
  assert.equal(page.platform.size, 0)
})

test('platform range switch to cached B retires A and keeps B versioned', { timeout: 1000 }, async () => {
  const page = fixture(scope('A', 'platform'))
  page.commit()
  await grant(page, 3, 4)
  const [old] = page.requests
  const b = scope('A', 'platform', '2026-03-01')
  page.seed(b, { marker: 'wrong cached version' }, platformIdentity)
  page.seed(b, { marker: 'current cached version' }, platformIdentity, '[3,4]')
  const before = page.route(b)
  assert.equal(before.payload.marker, 'current cached version')
  assert.equal(before.loading, false)
  assert.equal(old.signal.aborted, true)
  const writes = page.writes.length
  old.resolve(platformResponse('late platform A', 3, 4))
  await nextTurn()
  assert.equal(page.commit().payload, before.payload)
  assert.equal(page.writes.length, writes)
  assert.equal(page.requests.length, 1)
})

test('a matching platform recovery publishes the refreshed version', { timeout: 1000 }, async () => {
  const page = fixture(scope('A', 'platform'))
  page.commit()
  await grant(page)
  page.requests[0].resolve(platformResponse('mismatch', 2, 3))
  await nextTurn()
  page.commit()
  await grant(page, 2, 3)
  page.requests[1].resolve(platformResponse('recovered', 2, 3))
  await nextTurn()
  const recovered = page.commit()
  assert.equal(recovered.payload.marker, 'recovered')
  assert.equal(recovered.payloadVersion, '[2,3]')
  assert.equal(recovered.error, null)
  assert.equal(recovered.loading, false)
  assert.equal(page.requests.length, 2)
  assert.equal(page.platform.size, 1)
})

test('leaving a pending platform recovery preserves the mainline cache hit', { timeout: 1000 }, async () => {
  const page = fixture(scope('A', 'platform'))
  page.commit()
  await grant(page)
  page.requests[0].resolve(platformResponse('mismatch', 2, 3))
  await nextTurn()
  page.commit()
  const pending = page.checks[1]
  const b = scope('B')
  page.seed(b, { marker: 'mainline B' })
  assert.equal(page.route(b).payload.marker, 'mainline B')
  assert.equal(pending.signal.aborted, true)
  pending.resolve(capability(2, 3))
  await nextTurn()
  assert.equal(page.commit().payload.marker, 'mainline B')
  assert.equal(page.requests.length, 1)
})

test('late platform authorization failure cannot evict the current page after leaving the source', { timeout: 1000 }, async () => {
  const a = scope('A', 'platform')
  const page = fixture(a)
  page.commit()
  await grant(page)
  const [old] = page.requests
  page.seed(a, { marker: 'platform entry' }, platformIdentity)
  const b = scope('B')
  page.seed(b, { marker: 'mainline B' })
  assert.equal(page.route(b).payload.marker, 'mainline B')
  assert.equal(old.signal.aborted, true)
  await nextTurn()
  page.commit()
  const writes = page.writes.length
  old.reject(new ApiFailure('FORBIDDEN', 403, 'late platform error'))
  await nextTurn()
  assert.equal(page.commit().payload.marker, 'mainline B')
  assert.equal(page.commit().error, null)
  assert.equal(page.writes.length, writes)
  assert.equal(page.platform.size, 1)
  assert.equal(page.requests.length, 1)
})
