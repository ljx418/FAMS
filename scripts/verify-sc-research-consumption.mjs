/**
 * S-C controls for the served normal App in the mainline isolation profile.
 * All injected identities, sessions, scenarios and evidence are synthetic.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from '/repo/frontend/node_modules/typescript/lib/typescript.js'

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1')

const base = 'http://127.0.0.1:4173'
const pp = 'permanent_portfolio'
const etf = 'industry_etf_rotation_cn'
const qqq = 'qqq_us_index_research'
const prefix = '/api/v1/research-history'
const sessionPath = `${prefix}/session`
const history = '/strategy-research/history'
const alias = '/backtest?mode=permanent-history'
const evidenceId = 'fixture-evidence'
const evidenceText = 'S-C synthetic attachment\n'
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const evidence = {
  evidenceId, title: 'Synthetic fixture evidence', kind: 'text', bytes: Buffer.byteLength(evidenceText),
  sha256: sha256(evidenceText), sourceName: 'synthetic fixture', admitted: true,
}
const entries = [
  [pp, 'alipay'], [etf, 'tonghuashun'], [qqq, 'hk_us'],
  ['dividend_low_vol_cn', 'tonghuashun'], ['equity_leader_policy_cycle_cn', 'tonghuashun'],
].map(([strategyKey, accountWorkbench]) => ({
  strategyKey, accountWorkbench, availabilityStatus: 'available', seriesAvailability: 'not_available',
  researchStatus: 'accepted_report_only', executionEligible: false,
}))

function loadClient(source, globals, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(`/repo/frontend/src/${source}`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports, URLSearchParams, ...globals,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `unbound dependency ${name}`)
      return dependencies[name]
    },
  }, { filename: source })
  return exports
}

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

async function bounded(promise, description) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(description)), 12_000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

function clientControl(fetchResponse) {
  let now = 100
  let timerId = 0
  const timers = new Map()
  const globals = {
    AbortController, AbortSignal,
    performance: { now: () => now },
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, due: now + delay })
      return timerId
    },
    clearTimeout: (timer) => timers.delete(timer),
    fetch: fetchResponse,
  }
  const session = loadClient('services/readOnlySession.ts', globals, { react: {} })
  const { researchHistoryService: service } = loadClient('services/researchHistoryService.ts', globals, {
    './readOnlySession': session,
  })
  return {
    service,
    advance(ms) { now += ms },
    dueTimers: () => [...timers].filter(([, { due }]) => due <= now),
    fireDue() {
      for (const [id, { callback }] of this.dueTimers()) {
        timers.delete(id)
        callback()
      }
    },
  }
}

const sessionPayload = (generation, now, lifetime) => ({
  generation, expiresAt: new Date(now + lifetime).toISOString(), scopes: ['research-history:read'],
})

async function verifyClientDeadline() {
  for (const { status, elapsed, fireTimer, expected } of [
    { status: 200, elapsed: 9_999 },
    { status: 403, elapsed: 9_999, expected: 'SYNTHETIC_DENIED' },
    { status: 200, elapsed: 10_000, fireTimer: true, expected: 'REQUEST_TIMEOUT' },
    { status: 200, elapsed: 10_000, expected: 'REQUEST_TIMEOUT' },
    { status: 403, elapsed: 10_001, expected: 'REQUEST_TIMEOUT' },
  ]) {
    const bodyStarted = deferred()
    const chunk = '{"marker":"synthetic"'
    const suffix = ',"code":"SYNTHETIC_DENIED","message":"synthetic refusal"}'
    const encoder = new TextEncoder()
    let body
    const response = new Response(new ReadableStream({
      start(controller) {
        body = controller
        controller.enqueue(encoder.encode(chunk))
      },
    }), { status, headers: { 'Content-Type': 'application/json' } })
    const parseJson = response.json.bind(response)
    response.json = () => {
      const pending = parseJson()
      bodyStarted.resolve()
      return pending
    }
    let getSignal
    const test = clientControl(async (path, options) => {
      if (path === sessionPath) return Response.json(sessionPayload(1, Date.now(), 3_600_000))
      assert.equal(path, prefix)
      assert.equal(options.method, 'GET')
      getSignal = options.signal
      getSignal.addEventListener('abort', () => body.error(getSignal.reason), { once: true })
      return response
    })
    const read = test.service.catalog()
    // Attach rejection handling before any controlled clock or body transition.
    const result = read.then((value) => ({ value }), (error) => ({ error }))
    await bounded(bodyStarted.promise, 'actual response.json() did not begin')
    test.advance(elapsed)
    assert.equal(test.dueTimers().length, elapsed >= 10_000 ? 1 : 0)
    if (fireTimer) {
      test.fireDue()
    } else {
      body.enqueue(encoder.encode(suffix))
      body.close()
    }
    const { value, error } = await bounded(result, 'service did not reach its terminal state')
    assert.equal(error?.code, expected)
    if (expected) {
      assert.equal(error.name, 'ResearchHistoryApiFailure')
      assert.equal(error.status, expected === 'REQUEST_TIMEOUT' ? 0 : 403)
      assert.equal(error.message, expected === 'REQUEST_TIMEOUT' ? '读取超过 10 秒，请重试。' : 'synthetic refusal')
    } else {
      assert.equal(value.payload.marker, 'synthetic')
      assert.match(value.identity, /#1$/)
    }
    assert.equal(getSignal.aborted, expected === 'REQUEST_TIMEOUT')
    assert.equal(test.dueTimers().length, 0, 'the observation timer must be cleared')
  }

  const bootstrap = deferred()
  const calls = []
  const test = clientControl(async (path, options) => {
    calls.push({ path, method: options.method, signal: options.signal })
    if (path === sessionPath) return bootstrap.promise
    options.signal.throwIfAborted()
    return Response.json({ marker: 'synthetic shared bootstrap survivor' })
  })
  const observer = new AbortController()
  const cancelled = assert.rejects(test.service.catalog(observer.signal), { code: 'REQUEST_ABORTED', status: 0 })
  const survivor = test.service.catalog()
  observer.abort()
  await bounded(cancelled, 'cancelled observer still waiting for bootstrap')
  assert.deepEqual(calls.map(({ method, path }) => [method, path]), [['POST', sessionPath]])
  assert.equal(calls[0].signal.aborted, false)
  bootstrap.resolve(Response.json(sessionPayload(1, Date.now(), 3_600_000)))
  const result = await bounded(survivor, 'remaining observer lost the shared bootstrap')
  assert.equal(result.payload.marker, 'synthetic shared bootstrap survivor')
  assert.deepEqual(calls.filter(({ signal }) => !signal.aborted).map(({ method }) => method), ['POST', 'GET'])
  console.log('synthetic real-client controls: streamed JSON, active and delayed timers, late success and denial, shared bootstrap')
}

await verifyClientDeadline()
if (process.argv.includes('--client-controls-only')) process.exit(0)

const versionOf = (strategyKey) => `${strategyKey}-fixture`
const named = (strategyKey, marker = 'base') => `合成档案 ${strategyKey} · ${marker}`
const json = (route, value, status = 200) => route.fulfill({ status, json: value })
const refuse = (route, status, code = `HTTP_${status}`, message = `fixture refusal ${status}`) =>
  json(route, { code, message }, status)
const scenarioOf = (id) => ({
  scenarioId: id, scenarioLabel: `合成场景 ${id}`, sourceStatus: 'synthetic_control',
  metrics: [], validationMetrics: [], curvePointCount: 0, curvePointCountInWindow: 0,
  storedCurve: [], warnings: [], blockedReasons: [],
})
const scenarios = [scenarioOf('weekly'), scenarioOf('monthly')]
const detail = (strategyKey, params, marker) => ({
  strategyKey, selectedVersionId: versionOf(strategyKey),
  selectedScenarioId: strategyKey === pp ? (scenarios.find(({ scenarioId }) => scenarioId === params.get('scenario')) ?? scenarios[0]).scenarioId : null,
  versions: [{ strategyKey, versionId: versionOf(strategyKey), displayName: named(strategyKey, marker),
    sourceDigest: evidence.sha256, dependencyDigest: evidence.sha256, executionEligible: false }],
  accountWorkbench: 'tonghuashun', availabilityStatus: 'available',
  seriesAvailability: strategyKey === pp ? 'available' : 'not_available',
  researchStatus: 'accepted_report_only', executionEligible: false,
  observation: { requestedStart: params.get('start'), requestedEnd: params.get('end'), status: 'not_applicable', pointCount: 0 },
  evidence: [evidence, { ...evidence, evidenceId: 'closed', admitted: false, admissionNote: 'fixture closed' }],
  scenarios: strategyKey === pp ? scenarios : [], blockers: [], limitations: [],
})

const activeWindow = { location: {} }
const { navigationTarget, readWorkspaceContext, resolveStrategyKey, strategyConflict } =
  loadClient('navigation/strategyContext.ts', { window: activeWindow })
function linked(source, target) {
  activeWindow.location = new URL(source, base)
  return new URL(navigationTarget(target, readWorkspaceContext(activeWindow.location.search)), base)
}
const source = `${alias}&version=${versionOf(pp)}&scenario=weekly&start=2020-01-02&end=2020-02-01`
assert.equal(resolveStrategyKey('constructor'), null)
assert.equal(strategyConflict('/relative-rotation', '?strategy=').conflict, true)
assert.equal(strategyConflict('/profile', '?mode=permanent-history&strategy=etf').conflict, false)
assert.equal(strategyConflict('/backtest', '?mode=permanent-history&strategy=pp').conflict, false)
assert.deepEqual(Object.fromEntries(linked(source, history).searchParams), {
  strategy: pp, version: versionOf(pp), scenario: 'weekly', start: '2020-01-02', end: '2020-02-01',
})
assert.deepEqual(Object.fromEntries(linked(source, `${history}?strategy=${etf}&version=target&start=2021-01-02`).searchParams), {
  strategy: etf, version: 'target', start: '2021-01-02', end: '2020-02-01',
})
assert.deepEqual(Object.fromEntries(linked(source, '/backtest?mode=industry-etf-history').searchParams), {
  mode: 'industry-etf-history', start: '2020-01-02', end: '2020-02-01',
})
assert.deepEqual(Object.fromEntries(linked(source, '/actual-performance?start=2021-01-02').searchParams), {
  start: '2021-01-02',
})
assert.equal(linked('/actual-performance?start=2020-01-02', history).search, '')
assert.equal(linked('/backtest?mode=portfolio&start=2020-01-02', history).search, '')
console.log('explicit URL parameters win, same strategy revision only, dates stay in their domain')

const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs')

const locale = (key) => `[data-testid="research-history-strategy-item"][data-strategy-key="${key}"]`
const get = (path) => `GET ${path}`
const boot = `POST ${sessionPath}`
const ppPath = `${prefix}/${pp}`
const etfPath = `${prefix}/${etf}`
const evidencePath = `${ppPath}/evidence/${evidenceId}`
const build = JSON.parse(readFileSync('/work/results/normal-build-manifest.json', 'utf8'))
const buildAssets = new Set(build.artifacts.map(({ path }) => `/${path}`))
const calls = []
const violations = []
const routeErrors = []
const overrides = []
const holds = new Set()
const observations = new WeakMap()
let generation = 0
let nextSessionLifetime = 3_600_000
let phase = null
let browser
let page
let context
let primaryError

function hold(pathname) {
  const arrived = deferred()
  const answer = deferred()
  const done = deferred()
  const stop = () => answer.resolve({})
  holds.add(stop)
  overrides.push({ pathname, handle: async (route, proceed) => {
    const terminal = observations.get(route.request()).terminal.promise
    arrived.resolve({ terminal })
    try {
      const { status, marker } = await answer.promise
      if (status) await refuse(route, status)
      else await proceed(marker)
    } catch (error) {
      const outcome = await bounded(terminal, `held request did not end: ${pathname}`)
      if (outcome !== 'failed' || !/aborted|already handled|closed|invalid interception/i.test(String(error))) throw error
    } finally {
      holds.delete(stop)
      done.resolve()
    }
  } })
  return {
    async wait() {
      await bounded(arrived.promise, `missing held request for ${pathname}`)
    },
    async release(options = {}, expectedOutcome = 'finished') {
      answer.resolve(options)
      await bounded(done.promise, `interception did not finish: ${pathname}`)
      const { terminal } = await arrived.promise
      assert.equal(await bounded(terminal, `held request did not end: ${pathname}`), expectedOutcome)
    },
  }
}

function signature(method, url, type) {
  const normalized = new URL(url)
  normalized.searchParams.sort()
  return `${type} ${method} ${normalized.pathname}${normalized.search}`
}

function recordRequest(request) {
  const url = new URL(request.url())
  const method = request.method()
  const type = request.resourceType()
  const entry = { url, method, type, phase: phase?.label ?? 'between actions', terminal: deferred(), allowed: false }
  calls.push(entry)
  observations.set(request, entry)
  const key = signature(method, url, type)
  const allowedCount = phase?.remaining.get(key) ?? 0
  const staticAsset = method === 'GET' && !url.search && (
    (['script', 'stylesheet', 'font', 'image', 'media'].includes(type) && buildAssets.has(url.pathname))
    || (type === 'image' && ['/favicon.ico', '/vite.svg'].includes(url.pathname))
  )
  entry.allowed = url.origin === base && (staticAsset || allowedCount > 0)
  if (!entry.allowed) {
    violations.push(`${entry.phase} | ${method} ${url.href} [${type}]`)
  } else if (allowedCount > 0) {
    phase.remaining.set(key, allowedCount - 1)
  }
}

const expectDocument = (path) => signature('GET', new URL(path, base), 'document')
async function step(label, expected, action, documentPath) {
  const remaining = new Map()
  const signatures = expected.map((request) => {
    const [method, path] = request.split(' ')
    return signature(method, new URL(path, base), 'fetch')
  })
  if (documentPath) signatures.push(expectDocument(documentPath))
  for (const key of signatures) remaining.set(key, (remaining.get(key) ?? 0) + 1)
  phase = { label, remaining }
  await action()
  // Explicit terminal UI/route waits run in each action. Cross two render frames
  // before checking the request set, including effects scheduled by that UI change.
  await bounded(page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })), `page did not finish rendering ${label}`)
  assert.deepEqual(violations, [], 'unexpected browser outbound requests')
  assert.deepEqual(routeErrors, [], 'browser interception failed')
  assert.deepEqual([...remaining].filter(([, count]) => count > 0), [], `missing requests during ${label}`)
  phase = null
}

try {
  browser = await chromium.launch({
    executablePath: '/repo/dependencies/browser/headless_shell',
    args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu',
      '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'],
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, serviceWorkers: 'block' })
  page.setDefaultTimeout(12_000)
  context = page.context()
  await page.clock.install()
  context.on('request', recordRequest)
  context.on('requestfinished', (request) => observations.get(request)?.terminal.resolve('finished'))
  context.on('requestfailed', (request) => observations.get(request)?.terminal.resolve('failed'))
  await context.routeWebSocket('**/*', async (socket) => {
    violations.push(`${phase?.label ?? 'between actions'} | WebSocket ${socket.url()}`)
    try {
      await socket.close()
    } catch (error) {
      routeErrors.push(String(error))
    }
  })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const entry = observations.get(request)
    try {
      if (!entry?.allowed) {
        if (!entry) violations.push(`unobserved interception: ${request.url()}`)
        await route.abort('blockedbyclient')
        return
      }
      if (entry.type !== 'fetch') {
        await route.continue()
        return
      }

      const { url } = entry
      const pathname = url.pathname
      const proceed = async (marker) => {
        if (pathname === sessionPath) {
          const lifetime = nextSessionLifetime
          nextSessionLifetime = 3_600_000
          return json(route, sessionPayload(++generation, await page.evaluate(() => Date.now()), lifetime))
        }
        if (pathname === prefix) return json(route, { strategies: entries, inputs: { manifestCrossCheck: 'matched' } })
        if (pathname === evidencePath) {
          return json(route, { ...evidence, strategyKey: pp, text: evidenceText, document: null, downloadedAs: 'inline' })
        }
        assert.ok(pathname === ppPath || pathname === etfPath, `no synthetic fixture for ${pathname}`)
        const strategyKey = pathname.slice(prefix.length + 1)
        const params = url.searchParams
        if (params.has('version') && params.get('version') !== versionOf(strategyKey)) {
          return refuse(route, 404, 'UNKNOWN_VERSION', 'synthetic unknown version')
        }
        if (params.has('scenario') && (strategyKey !== pp || !scenarios.some(({ scenarioId }) => scenarioId === params.get('scenario')))) {
          return refuse(route, 404, 'UNKNOWN_SCENARIO', 'synthetic unknown scenario')
        }
        return json(route, detail(strategyKey, params, marker))
      }
      const override = overrides.findIndex((entry) => entry.pathname === pathname)
      if (override >= 0) await overrides.splice(override, 1)[0].handle(route, proceed)
      else await proceed()
    } catch (error) {
      routeErrors.push(String(error))
      try {
        await route.abort()
      } catch (abortError) {
        routeErrors.push(String(abortError))
      }
    }
  })

  const namedDetail = (key, marker) => page.getByText(named(key, marker), { exact: true })
  const reload = page.getByTestId('research-history-reload')
  const error = page.getByTestId('research-history-detail').getByTestId('research-history-error')
  const loading = page.getByTestId('research-history-detail').getByTestId('research-history-loading')
  const catalog = page.getByTestId('research-history-strategy-list')
  const evidenceView = page.getByTestId('research-history-evidence-viewer')
  const evidenceError = page.getByTestId('research-history-evidence-error')
  const retry = () => error.getByRole('button', { name: '重试', exact: true }).click()
  const select = (key) => page.locator(locale(key)).click()
  const open = (id) => page.locator(`[data-testid="research-history-evidence-open"][data-evidence-id="${id}"]`).click()
  const download = page.getByRole('link', { name: `下载 ${evidence.title}` })
  const go = (path) => page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' })
  const resetWindow = () => page.getByTestId('research-history-reset-window').click()
  const absent = (locator) => locator.waitFor({ state: 'hidden' })

  const initial = `${alias}&version=${versionOf(pp)}&scenario=weekly&start=2020-01-02`
  await step('open PP alias', [boot, get(prefix), get(`${ppPath}?version=${versionOf(pp)}&scenario=weekly&start=2020-01-02`)], async () => {
    await go(initial)
    await namedDetail(pp).waitFor()
    await page.getByText('合成场景 weekly · 0/0 点', { exact: true }).waitFor()
  }, initial)
  await step('switch alias to ETF', [get(`${etfPath}?start=2020-01-02`)], async () => {
    await select(etf)
    await namedDetail(etf).waitFor()
    assert.equal(new URL(page.url()).pathname, history)
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { strategy: etf, start: '2020-01-02' })
  })
  await step('alias browser back', [], async () => {
    await page.goBack()
    await namedDetail(pp).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('scenario'), 'weekly')
  })
  await step('alias browser forward', [], async () => {
    await page.goForward()
    await namedDetail(etf).waitFor()
    assert.equal(new URL(page.url()).searchParams.has('version'), false)
  })
  for (const strategy of ['etf', 'unknown', 'constructor', '', 'pp&strategy=pp']) {
    const path = `${alias}&strategy=${strategy}`
    await step(`reject alias strategy ${strategy}`, [], async () => {
      await go(path)
      await page.getByTestId('strategy-conflict-guard').waitFor()
    }, path)
  }
  console.log('alias switch, back/forward, explicit rejection')

  for (const [query, message] of [
    ['version=unknown-version', 'synthetic unknown version'],
    ['scenario=unknown-scenario', 'synthetic unknown scenario'],
    ['version=unknown-version&scenario=weekly', '返回记录与请求范围不一致，请重试。'],
    [`version=${versionOf(pp)}&scenario=unknown-scenario`, '返回记录与请求范围不一致，请重试。'],
  ]) {
    if (query.includes('&')) {
      // Model a host that ignores the invalid selector and returns the valid default record.
      overrides.push({ pathname: ppPath, handle: (route) => json(route, detail(pp, new URLSearchParams())) })
    }
    const path = `${history}?strategy=pp&${query}`
    await step(`reject ${query}`, [boot, get(prefix), get(`${ppPath}?${query}`)], async () => {
      await go(path)
      await error.getByText(message, { exact: true }).waitFor()
      await absent(loading)
      await absent(page.getByTestId('research-history-version'))
    }, path)
  }

  const slowA = hold(ppPath)
  const start = `${history}?strategy=pp&start=2020-02-01`
  const etfWindow = `${etfPath}?start=2020-02-01`
  await step('hold slow PP', [boot, get(prefix), get(`${ppPath}?start=2020-02-01`)], async () => {
    await go(start)
    await slowA.wait()
    await page.locator(locale(etf)).waitFor()
  }, start)
  await step('switch to fast ETF', [get(etfWindow)], async () => {
    await select(etf)
    await namedDetail(etf).waitFor()
  })
  await step('release abandoned PP', [], async () => {
    await slowA.release({ marker: 'late strategy' }, 'failed')
  })
  await absent(namedDetail(pp, 'late strategy'))
  await absent(namedDetail(pp))
  await namedDetail(etf).waitFor()

  await step('expire ETF cache without automatic refresh', [], async () => {
    await page.clock.fastForward(120_001)
    await page.getByTestId('research-history-stale').waitFor()
  })
  const slow = hold(etfPath)
  await step('deadline with same-scope stale data', [get(etfWindow)], async () => {
    await reload.click()
    await slow.wait()
    await page.clock.fastForward(10_001)
    await error.getByText('读取超过 10 秒，请重试。').waitFor()
    await slow.release({ marker: 'late timeout' }, 'failed')
  })
  await absent(namedDetail(etf, 'late timeout'))
  await namedDetail(etf).waitFor()

  const cancelled = hold(etfPath)
  await step('cancel explicit ETF retry', [get(etfWindow)], async () => {
    await retry()
    await cancelled.wait()
    await page.getByRole('button', { name: '取消查看', exact: true }).click()
    await error.getByText('历史详情读取已取消').waitFor()
    await cancelled.release({ marker: 'late cancellation' }, 'failed')
  })
  await error.getByText('历史详情读取已取消').waitFor()
  await absent(namedDetail(etf, 'late cancellation'))
  await namedDetail(etf).waitFor()
  console.log('slow A/fast B, TTL display, deadline and observer cancellation')

  for (const status of [403, 404]) {
    overrides.push({ pathname: etfPath, handle: (route) => refuse(route, status) })
    await step(`terminal ${status}`, [get(etfWindow)], async () => {
      await retry()
      await error.getByText(`fixture refusal ${status}`).waitFor()
      await absent(namedDetail(etf))
    })
  }
  await step('explicit ETF recovery', [get(etfWindow)], async () => {
    await retry()
    await namedDetail(etf).waitFor()
  })
  console.log('403/404 terminal without retry, explicit recovery')

  const ppWindow = `${ppPath}?start=2020-02-01`
  await step('switch to PP date window', [get(ppWindow)], async () => {
    await select(pp)
    await namedDetail(pp).waitFor()
  })
  await step('unadmitted evidence', [], async () => {
    await open('closed')
    await evidenceError.getByText('证据未准入').waitFor()
    const closedRow = page.locator('[data-evidence-id="closed"]').locator('..')
    assert.equal(await closedRow.getByRole('link').count(), 0)
    await absent(evidenceView)
  })

  let downloads = 0
  page.on('download', () => { downloads++ })
  const wrongDigest = { pathname: evidencePath, handle: (route) =>
    json(route, { ...evidence, sha256: 'e'.repeat(64), strategyKey: pp, text: 'wrong fixture digest', downloadedAs: 'inline' }) }
  overrides.push(wrongDigest)
  await step('reject wrong digest in download action', [get(evidencePath)], async () => {
    await download.click()
    await evidenceError.getByText('返回记录与请求范围不一致，请重试。').waitFor()
    await absent(evidenceView)
  })
  assert.equal(downloads, 0)
  await step('download verified attachment', [get(evidencePath)], async () => {
    const pending = page.waitForEvent('download')
    await download.click()
    const attachment = await pending
    assert.equal(await attachment.failure(), null)
    assert.match(attachment.url(), /^blob:http:\/\/127\.0\.0\.1:4173\//)
    assert.equal(attachment.suggestedFilename(), `${evidenceId}.txt`)
    const bytes = readFileSync(await attachment.path())
    assert.equal(bytes.toString('utf8'), evidenceText)
    assert.equal(sha256(bytes), evidence.sha256)
    assert.equal(bytes.length, evidence.bytes)
    await page.getByText('证据已交给浏览器下载。', { exact: true }).waitFor()
  })
  assert.equal(downloads, 1)
  overrides.push(wrongDigest)
  await step('reject wrong digest in evidence viewer', [get(evidencePath)], async () => {
    await open(evidenceId)
    await evidenceError.getByText('返回记录与请求范围不一致，请重试。').waitFor()
    await absent(evidenceView)
  })
  await step('retry admitted evidence view', [get(evidencePath)], async () => {
    await page.getByRole('button', { name: '重试证据', exact: true }).click()
    await evidenceView.waitFor()
  })

  const beforeWindowReset = hold(ppPath)
  await step('hold PP refresh in old date window', [get(ppWindow)], async () => {
    await reload.click()
    await beforeWindowReset.wait()
  })
  overrides.push({ pathname: ppPath, handle: (_route, proceed) => proceed('new window') })
  await step('reset window and release old refresh', [get(ppPath)], async () => {
    await resetWindow()
    await absent(loading)
    await namedDetail(pp, 'new window').waitFor()
    await beforeWindowReset.release({ marker: 'late window' }, 'failed')
  })
  await absent(namedDetail(pp, 'late window'))
  await namedDetail(pp, 'new window').waitFor()
  await absent(evidenceView)
  assert.equal(new URL(page.url()).searchParams.has('start'), false)
  await step('open evidence in reset scope', [get(evidencePath)], async () => {
    await open(evidenceId)
    await evidenceView.waitFor()
  })

  overrides.push({ pathname: ppPath, handle: (route) => refuse(route, 401) })
  const recovered = hold(ppPath)
  await step('one 401 recovery hides prior session data', [get(ppPath), boot, get(ppPath)], async () => {
    await reload.click()
    await recovered.wait()
    await absent(catalog.getByTestId('research-history-strategy-item').first())
    await absent(namedDetail(pp, 'new window'))
    await absent(evidenceView)
    await recovered.release()
    await namedDetail(pp).waitFor()
  })
  await step('explicit catalog recovery', [get(prefix)], async () => {
    await catalog.getByRole('button', { name: '重试目录' }).click()
    await page.locator(locale(qqq)).waitFor()
  })
  console.log('evidence admission and digest, browser attachment, window isolation and one 401 recovery')

  const first = hold(ppPath)
  const lateBootstrap = hold(sessionPath)
  await step('total deadline includes delayed 401 and recovery bootstrap', [get(ppPath), boot], async () => {
    await reload.click()
    await first.wait()
    await page.clock.fastForward(6_000)
    await first.release({ status: 401 })
    await lateBootstrap.wait()
    await page.clock.fastForward(4_001)
    await error.getByText('读取超过 10 秒，请重试。').waitFor()
    await lateBootstrap.release()
  })
  await error.getByText('读取会话已变化，请重试。').waitFor()

  // Keep the old GET alive across expiry. It actually completes under its original
  // identity after the catalog has acquired a replacement identity.
  nextSessionLifetime = 4_000
  const oldSession = hold(ppPath)
  await step('open trailing-slash case variant with short synthetic session', [boot, get(prefix), get(ppPath)], async () => {
    await go('/Strategy-Research/History/?strategy=pp')
    await oldSession.wait()
    await page.locator(locale(pp)).waitFor()
  }, '/Strategy-Research/History/?strategy=pp')
  await step('expire and replace the session during the old GET', [boot, get(prefix)], async () => {
    await page.clock.fastForward(4_001)
    await absent(page.locator(locale(pp)))
    await catalog.getByRole('button', { name: '重试目录' }).click()
    await page.locator(locale(pp)).waitFor()
    await oldSession.release({ marker: 'late expired session' })
    await error.getByText('读取会话已变化，请重试。').waitFor()
  })
  await absent(namedDetail(pp, 'late expired session'))
  await step('load PP on the replacement session', [get(ppPath)], async () => {
    await retry()
    await namedDetail(pp).waitFor()
  })
  await step('select a second admitted synthetic scenario', [get(`${ppPath}?scenario=monthly`)], async () => {
    await page.getByText('合成场景 monthly（0 点）', { exact: true }).click()
    await page.getByText('合成场景 monthly · 0/0 点', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('scenario'), 'monthly')
  })
  assert.deepEqual(overrides, [], 'unused synthetic overrides')
  assert.equal(holds.size, 0, 'held interceptions still active')
  console.log(`synthetic research controls checked all ${calls.length} browser HTTP requests by action`)
} catch (error) {
  primaryError = error
  console.error('SC_RESEARCH_CONTROL_FAILURE', error)
  console.error('SC_RESEARCH_OUTBOUND', JSON.stringify(calls.map(({ phase, method, url, type }) => [phase, method, url.href, type])))
  console.error('SC_RESEARCH_NETWORK_ERRORS', { violations, routeErrors })
  if (page && !page.isClosed()) {
    try {
      console.error('SC_RESEARCH_FAILURE_DOM', await page.locator('[data-testid="research-history-detail"]').innerHTML({ timeout: 1000 }))
      await page.screenshot({ path: '/work/results/sc-research-failure.png', timeout: 3000 })
    } catch (diagnosticError) { console.error('SC_RESEARCH_DIAGNOSTIC_FAILED', String(diagnosticError)) }
  }
}

const cleanupErrors = []
for (const [label, cleanup] of [
  ['routes', async () => {
    for (const release of holds) release()
    await context?.unrouteAll({ behavior: 'wait' })
  }],
  ['browser', () => browser?.close()],
]) {
  try {
    await cleanup()
  } catch (error) {
    cleanupErrors.push(error)
    console.error('SC_RESEARCH_CLEANUP_FAILED', label, error)
  }
}
if (primaryError) throw primaryError
if (cleanupErrors.length > 0) throw new AggregateError(cleanupErrors, 'research control cleanup failed')
assert.deepEqual(violations, [], 'unexpected browser outbound requests during teardown')
assert.deepEqual(routeErrors, [], 'browser interception failed during teardown')
