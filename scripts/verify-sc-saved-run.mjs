import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1')
const appOrigin = 'http://127.0.0.1:4173'
let origin = appOrigin
const toolchain = '/repo/dependencies'
const scopeOnly = process.argv.includes('--scope-only')
const { chromium } = await import(`${toolchain}/playwright-core/index.mjs`)

const prefix = '/api/v1/portfolio-backtest'
const owner = 'synthetic-owner'
const historyPath = `/backtest?mode=history&userId=${owner}`
const detailPath = (id, user = owner) => `/backtest?mode=portfolio&runId=${encodeURIComponent(id)}&userId=${user}`
const exactPath = id => `${prefix}/runs/${encodeURIComponent(id)}`
const primaryDate = '2024-01-01'
const otherDate = '2024-01-08'
const endDate = '2024-03-01'
const timestamps = { requestedAt: '2024-03-01T08:00:00Z', completedAt: '2024-03-01T09:00:00Z' }
const listIds = ['saved-A', 'saved-B', 'saved-failed', 'saved-cancelled', 'saved-summary']
const fixtureStatus = { 'saved-failed': 'failed', 'saved-cancelled': 'cancelled' }
const terminalReasons = { 'saved-failed': '合成失败原因', 'saved-cancelled': '合成中止原因', 'saved-summary': '合成摘要原因' }
const history = listIds.map(operationId => ({
  operationId,
  status: fixtureStatus[operationId] ?? 'completed',
  ...timestamps,
  startDate: primaryDate,
  endDate,
  initialCapital: 10000,
  resultAvailable: operationId !== 'saved-summary',
  fixedRuleAvailable: true,
}))

const fixedRuleStudy = (startDate = primaryDate) => ({
  generatedAt: timestamps.completedAt,
  initialCapital: 10000,
  actualPeriod: { startDate, endDate, tradingDays: 42 },
  methodology: { summary: 'Synthetic fixed-rule history' },
  dataTruthAudit: { status: 'passed' },
  strategies: [{
    strategyId: 'all_weather',
    displayName: 'Fixture sensitivity strategy',
    appliedPolicy: { frequency: 'quarterly', scenarioId: 'fixture' },
    primaryRun: {
      metrics: { endingValue: 10100, totalReturnPercent: 1, maxDrawdownPercent: 0, totalCostCny: 0 },
      equityCurve: [
        { date: startDate, portfolioValue: 10000, cumulativeReturnPercent: 0 },
        { date: endDate, portfolioValue: 10100, cumulativeReturnPercent: 1 },
      ],
      trades: [],
    },
    sensitivity: [primaryDate, otherDate, '2024-01-15'].map((date, index) => ({
      startDate: date,
      peakReturnPercent: index * 6,
      totalReturnPercent: index * 2,
      annualizedReturnPercent: index * 9,
      maxDrawdownPercent: -index,
    })),
  }],
})
const saved = (operationId, userId = owner) => ({
  operationId,
  ...timestamps,
  reason: terminalReasons[operationId],
  status: fixtureStatus[operationId] ?? 'completed',
  resultAvailable: true,
  result: {
    runId: `artifact-${operationId}`,
    request: { userId, startDate: primaryDate, endDate, initialCapital: 10000, portfolioStrategyIds: ['all_weather'] },
    fixedRuleStudy: fixedRuleStudy(),
    readinessSummary: {
      researchReady: true,
      formalReviewReady: true,
      manualDraftReady: true,
      formalTradingEligible: true,
      statusMessage: 'Fixture current-trading prompt',
    },
    formalTradingUnlockChecklist: { status: 'passed', formalTradingUnlocked: true, humanReviewerConfirmed: true },
    releaseGateAudit: { status: 'passed', formalTradingUnlocked: true, canCreateOrder: false, autoTradeUnlocked: false },
    allowedActions: ['RESEARCH', 'PLAN_DRAFT'],
    notTradingAdvice: true,
    strategies: [{
      definition: { strategyId: 'all_weather', displayName: `Fixture result ${operationId}` },
      status: 'completed',
      manualPlanDraft: { status: 'ready', suggestedActionTypes: ['PLAN_DRAFT'] },
      metrics: { totalReturnPercent: 1, maxDrawdownPercent: 0 },
      equityCurve: [
        { date: primaryDate, equity: 10000, cumulativeReturnPercent: 0, drawdownPercent: 0 },
        { date: endDate, equity: 10100, cumulativeReturnPercent: 1, drawdownPercent: 0 },
      ],
    }],
  },
})

const requests = []
const failedRequests = []
const routeErrors = []
const controls = []
const checks = []
const delayed = new Map()
let phase = { name: 'startup', allows: () => false }
let browser, page, streamServer, streamOrigin
let streamBodyStall = true
const startPhase = (name, allows = () => false) => {
  phase = { name, allows }
  return () => {
    const seen = requests.filter(entry => entry.phase === name)
    assert.deepEqual(seen.filter(entry => !entry.allowed), [], `unexpected API in ${name}`)
    return seen
  }
}
const count = id => requests.filter(entry => entry.path === exactPath(id)).length
const apiRequest = (request, url) => /^\/(api(?:\/|$)|health\/?$|status\/?$)/.test(url.pathname)
  || ['fetch', 'xhr'].includes(request.resourceType())
const exactGet = (id, user = owner) => request =>
  request.method === 'GET' && request.origin === origin && request.path === exactPath(id)
  && request.query === new URLSearchParams({ userId: user }).toString()
const shellGets = ['/health', '/api/v1/health', '/api/v1/alerts/unread']
const listGets = [...shellGets, `${prefix}/runs`, `${prefix}/templates`, '/api/v1/analysis/advice-summaries',
  '/api/v1/backtest/scenario-comparison/point-in-time-sources']
const businessGets = [...listGets, `${prefix}/runs/latest-compatible`, `${prefix}/lookthrough-long-horizon/runs`]
const onlyGets = paths => request => request.method === 'GET' && paths.includes(request.path)
const record = label => { checks.push(label); console.log('PASS ' + label) }

const bounded = (promise, label) => Promise.race([
  promise,
  once(AbortSignal.timeout(5000), 'abort').then(() => { throw new Error(label) }),
])

const hold = id => {
  let release, enter, finish
  const gate = {
    wait: new Promise(resolve => { release = resolve }),
    entered: new Promise(resolve => { enter = resolve }),
    settled: new Promise(resolve => { finish = resolve }),
    enter,
    finish,
    release: () => {
      delayed.delete(id)
      release()
    },
  }
  delayed.set(id, gate)
  return gate
}
const releaseAndWait = async gate => {
  gate.release()
  await bounded(gate.settled, 'fixture interception did not finish')
}

const routeRequest = async route => {
  const request = route.request()
  const url = new URL(request.url())
  if (!apiRequest(request, url)) return url.origin === origin ? route.continue() : route.abort()
  const reply = (json, status = 200) => route.fulfill({
    status, json, headers: { 'access-control-allow-origin': origin },
  })
  if (request.method() !== 'GET') return reply({ error: 'fixture_is_read_only' }, 405)
  if (['/health', '/api/v1/health'].includes(url.pathname)) return reply({ status: 'ok', database: 'ok' })
  if (url.pathname === '/api/v1/alerts/unread') return reply([])
  if (url.pathname === `${prefix}/lookthrough-long-horizon/runs`) return reply({ runs: [] })
  if (url.origin !== origin) return route.abort()
  if (url.pathname === `${prefix}/runs`) return reply({ userId: url.searchParams.get('userId'), runs: history })
  if (url.pathname === `${prefix}/templates`) {
    return reply({ templates: [{ strategyId: 'all_weather', displayName: 'Fixture template' }] })
  }
  if (url.pathname === `${prefix}/runs/latest-compatible`) {
    return reply({ found: true, ...saved('saved-latest-fixture', 'default') })
  }
  if (!url.pathname.startsWith(`${prefix}/runs/`)) return reply({})
  const id = decodeURIComponent(url.pathname.slice(`${prefix}/runs/`.length))
  if (id === 'saved-body-stall' && streamBodyStall) {
    return route.continue()
  }
  const gate = delayed.get(id)
  if (gate) {
    gate.enter()
    await gate.wait
  }
  const respond = async () => {
    const expectedOwner = id === 'saved-default' ? 'default' : owner
    if (url.searchParams.get('userId') !== expectedOwner || id === 'saved-missing') {
      return reply({ error: 'portfolio_backtest_run_not_found' }, 404)
    }
    if (id === 'saved-denied') return reply({ error: 'forbidden' }, 403)
    if (id === 'saved-wrong-id') return reply(saved('saved-other'))
    if (id === 'saved-wrong-user') {
      const body = saved(id)
      body.result.request.userId = 'other-user'
      return reply(body)
    }
    if (id === 'saved-wrong-account') return reply({ ...saved(id), accountId: 'other-account' })
    if (id === 'saved-summary') return reply({ ...saved(id), resultAvailable: false, result: null })
    if (id === 'saved-shallow') return reply({ ...saved(id), reason: undefined, result: { runId: 'summary-id' } })
    return reply(saved(id, expectedOwner))
  }
  try {
    await respond()
  } catch (error) {
    if (!gate || request.failure()?.errorText !== 'net::ERR_ABORTED') throw error
  } finally {
    gate?.finish()
  }
}

const status = () => page.getByTestId('saved-portfolio-run-status')
const results = () => page.locator('#portfolio-backtest-result')
const row = id => page.getByTestId(`portfolio-history-restore-${id}`)
const startDetail = id => {
  const pending = page.waitForRequest(request => new URL(request.url()).pathname === exactPath(id))
  void pending.catch(() => undefined)
  return pending
}
const waitState = (state, timeout = 5000) =>
  page.locator(`[data-testid="saved-portfolio-run-status"][data-state="${state}"]`).waitFor({ state: 'visible', timeout })
const visibleResult = async id => {
  await waitState('restored')
  assert.ok((await status().innerText()).includes(id))
  await results().getByText(`Fixture result ${id}`, { exact: true }).first().waitFor()
}
const aborted = (id, timeout = 5000) => {
  const pending = page.waitForEvent('requestfailed', {
    predicate: request => new URL(request.url()).pathname === exactPath(id)
      && request.failure()?.errorText === 'net::ERR_ABORTED',
    timeout,
  })
  void pending.catch(() => undefined)
  return pending
}
const afterPaint = () => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))))
const endPhase = async (verify, expectedCount) => {
  await afterPaint()
  const seen = verify()
  if (expectedCount !== undefined) assert.equal(seen.length, expectedCount, JSON.stringify(seen))
  phase = { name: 'between actions', allows: () => false }
}
const restored = async (name, id, act, user = owner) => {
  const verify = startPhase(name, exactGet(id, user))
  await act()
  await visibleResult(id)
  await endPhase(verify, 1)
}
const openList = async (name, act) => {
  const verify = startPhase(name, onlyGets(listGets))
  await act()
  await row('saved-A').waitFor()
  await endPhase(verify)
}
const assertNoReadiness = async () => {
  assert.equal(await page.getByTestId('system-readiness-modal').isVisible(), false)
}

let primaryError
const cleanupErrors = []
try {
  browser = await chromium.launch({
    executablePath: `${toolchain}/browser/headless_shell`,
    args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu',
      '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'],
    timeout: 20000,
  })
  page = await browser.newPage({ serviceWorkers: 'block', timezoneId: 'UTC' })
  page.setDefaultTimeout(5000)
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).get('runId') === 'saved-warm-chat') {
      localStorage.setItem('fams.chat.conversationId', 'synthetic-previous-chat')
    }
  })
  page.on('request', request => {
    const url = new URL(request.url())
    if (!apiRequest(request, url)) return
    const entry = { method: request.method(), origin: url.origin, path: url.pathname, query: url.searchParams.toString() }
    requests.push({ ...entry, phase: phase.name, allowed: phase.allows(entry) })
  })
  page.on('requestfailed', request => {
    const url = new URL(request.url())
    if (apiRequest(request, url)) failedRequests.push({ path: url.pathname, error: request.failure()?.errorText })
  })
  await page.route('**/*', async route => {
    try { await routeRequest(route) } catch (error) {
      if (route.request().failure()?.errorText !== 'net::ERR_ABORTED') routeErrors.push(error)
    }
  })

  for (const query of [
    'mode=portfolio&mode=history', 'mode=history&mode=portfolio',
    'mode=review&mode=history', 'mode=history&mode=review',
    'mode=portfolio&mode=portfolio', 'mode=research&mode=portfolio',
    'mode=portfolio&mode=research', 'mode=&mode=portfolio', 'mode=unknown&mode=portfolio',
  ]) {
    const verify = startPhase(`reject duplicate modes without runId ${query}`)
    await page.goto(origin + '/BaCKTeST/?' + query)
    await page.getByTestId('legacy-backtest-scope-unavailable').getByText('回测模式只能指定一次').waitFor()
    await assertNoReadiness()
    assert.equal(await page.getByTestId('portfolio-backtest-workspace').count(), 0)
    await endPhase(verify, 0)
  }
  record('duplicate modes without runId reject both orders locally with no business requests')

  if (!scopeOnly) {
  await openList('initial history list', () => page.goto(origin + historyPath))
  await restored('open selected record', 'saved-A', () => row('saved-A').click())
  assert.equal(new URL(page.url()).search, new URL(origin + detailPath('saved-A')).search)
  assert.equal(count('saved-A'), 1)
  await openList('back to history list', () => page.goBack())
  await restored('forward to selected record', 'saved-A', () => page.goForward())
  assert.equal(count('saved-A'), 2)
  await restored('reload selected record', 'saved-A', () => page.reload())
  assert.equal(count('saved-A'), 3)
  record('history click, reload, Back and Forward preserve operation ID and user scope')

  await openList('back before switching records', () => page.goBack())
  let verify = startPhase('slow A and same-ID decoration', exactGet('saved-A'))
  const slowA = hold('saved-A')
  const startedA = startDetail('saved-A')
  await row('saved-A').click()
  await startedA
  await bounded(slowA.entered, 'slow A was not intercepted')
  await waitState('loading')
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.searchParams.set('view', 'ignored-for-saved-run')
    history.replaceState(history.state, '', url)
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  })
  await waitState('loading')
  await endPhase(verify, 1)
  assert.equal(count('saved-A'), 4)
  const abandonA = aborted('saved-A')
  await openList('leave slow A for history', () => page.getByRole('button', { name: '打开策略回测历史' }).click())
  await abandonA
  await restored('select fast B', 'saved-B', () => row('saved-B').click())
  verify = startPhase('finish stale A after B')
  await releaseAndWait(slowA)
  await endPhase(verify, 0)
  await visibleResult('saved-B')
  assert.equal(await results().getByText('Fixture result saved-A', { exact: true }).count(), 0)
  assert.equal(count('saved-B'), 1)
  record('same ID is not duplicated in flight and slow A cannot replace fast B')

  verify = startPhase('fixed-rule chart, keyboard and historical review')
  const panel = page.getByTestId('fixed-rule-study')
  const sensitivity = panel.getByTestId('fixed-rule-sensitivity')
  await sensitivity.getByText('敏感性曲线可查看，未保存的其他起点明细不可用。').waitFor()
  const savedPrimary = panel.getByText(`已保存明细的起点 ${primaryDate}，终点 ${endDate}。`, { exact: true })
  await savedPrimary.waitFor()
  const canvas = sensitivity.locator('canvas').first()
  await canvas.scrollIntoViewIfNeeded()
  // The three equally spaced fixture starts put the alternate start at the middle of the plot.
  // Find its painted cyan series line and use real mouse input at that chart location.
  const paintedPoint = await canvas.evaluate(element => {
    const scale = element.width / element.clientWidth
    const x = (element.clientWidth + 58 - 24) / 2
    const data = element.getContext('2d').getImageData(Math.round(x * scale), 0, 1, element.height).data
    for (let y = Math.ceil(52 * scale); y < element.height - 66 * scale; y += 1) {
      const offset = y * 4
      if (data[offset + 2] > 225 && data[offset + 1] > 165 && data[offset] < 105 && data[offset + 3] > 160) {
        return { x, y: y / scale }
      }
    }
    return null
  })
  assert.ok(paintedPoint, 'the fixture must paint a real sensitivity series')
  await canvas.hover({ position: paintedPoint })
  await sensitivity.getByText('6.00%', { exact: true }).waitFor()
  await canvas.click({ position: paintedPoint })
  await savedPrimary.waitFor()
  const shortcut = sensitivity.getByRole('button', { name: `起点 ${otherDate}`, exact: true })
  assert.equal(await shortcut.isDisabled(), true)
  await sensitivity.getByRole('button', { name: '最大回撤', exact: true }).focus()
  await page.keyboard.press('Tab')
  assert.equal(await shortcut.evaluate(button => document.activeElement === button), false)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await savedPrimary.waitFor()
  await page.getByText('专业模式', { exact: true }).click()
  await sensitivity.getByRole('button', { name: '横截面汇总' }).click()
  await canvas.hover({ position: paintedPoint })
  await page.mouse.wheel(0, -200)
  await panel.getByRole('button', { name: '累计盈亏', exact: true }).click()
  const legendSelection = panel.getByRole('checkbox', { name: 'Fixture sensitivity strategy' })
  assert.equal(await legendSelection.isChecked(), true)
  await legendSelection.focus()
  await page.keyboard.press('Space')
  await afterPaint()
  assert.equal(await legendSelection.isChecked(), false)
  await page.keyboard.press('Space')
  await afterPaint()
  assert.equal(await legendSelection.isChecked(), true)
  await savedPrimary.waitFor()
  await results().getByText('历史复核区仅供查看，复核审计写入不可用。').waitFor()
  assert.equal(await page.getByRole('button', { name: '记录复核审计' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '用 ChatBox 解释' }).count(), 0)
  await results().getByText('该次历史运行的人工计划草案 ready', { exact: true }).waitFor()
  await results().getByText('该次历史运行的正式交易资格 满足', { exact: true }).waitFor()
  assert.equal(await page.getByText(/正式交易待人工最终确认|回测结果可以进入人工计划草案复核|Fixture current-trading prompt/).count(), 0)
  await endPhase(verify, 0)
  controls.push('fixed-rule chart, alternate date via keyboard, read-only zoom/view/evidence and review actions')

  await openList('history failure group list', () => page.getByRole('button', { name: '打开策略回测历史' }).click())
  await page.getByText('失败或中止记录（2）').click()
  verify = startPhase('open and retry failed record', exactGet('saved-failed'))
  await row('saved-failed').click()
  await waitState('failed')
  assert.equal(await results().count(), 0)
  await status().getByText('请求时间 2024-03-01 08:00:00 +00:00', { exact: true }).waitFor()
  await status().getByText('完成时间 2024-03-01 09:00:00 +00:00', { exact: true }).waitFor()
  await status().getByText(terminalReasons['saved-failed'], { exact: false }).waitFor()
  await page.getByRole('button', { name: '重试同一记录' }).click()
  await waitState('failed')
  await endPhase(verify, 2)
  assert.equal(count('saved-failed'), 2)
  record('failure group stays expandable and failed operation hides even a present result payload')

  for (const [id, state] of [
    ['saved-cancelled', 'run_cancelled'], ['saved-summary', 'summary_only'], ['saved-shallow', 'summary_only'],
    ['saved-missing', 'not_found'], ['saved-denied', 'scope_mismatch'], ['saved-wrong-id', 'identity_mismatch'],
    ['saved-wrong-user', 'scope_mismatch'], ['saved-wrong-account', 'scope_mismatch'],
  ]) {
    verify = startPhase(`open and retry ${id}`, exactGet(id))
    await page.goto(origin + detailPath(id))
    await waitState(state)
    assert.equal(await results().count(), 0)
    if (['run_cancelled', 'summary_only'].includes(state)) {
      await status().getByText('请求时间 2024-03-01 08:00:00 +00:00', { exact: true }).waitFor()
      await status().getByText('完成时间 2024-03-01 09:00:00 +00:00', { exact: true }).waitFor()
      await status().getByText(terminalReasons[id] || '保存记录未提供详细原因', { exact: false }).waitFor()
    } else {
      assert.equal(await status().getByText(/^请求时间/).count(), 0)
    }
    await page.getByRole('button', { name: '重试同一记录' }).click()
    await waitState(state)
    assert.equal(new URL(page.url()).searchParams.get('runId'), id)
    await endPhase(verify, 2)
  }
  record('distinct status and same-ID GET retry for cancellation, summary, absent result, 404, 403, wrong ID and wrong scopes')

  await restored('omitted user scope', 'saved-default',
    () => page.goto(origin + '/backtest?mode=portfolio&runId=saved-default'), 'default')
  verify = startPhase('explicit other user', exactGet('saved-B', 'other-user'))
  await page.goto(origin + detailPath('saved-B', 'other-user'))
  await waitState('not_found')
  await endPhase(verify, 1)
  for (const [name, path] of [
    ['tailing slash and supported defaults', detailPath('saved-B').replace('/backtest?', '/backtest/?') + '&accountId=default&currency=CNY'],
    ['mixed-case path', detailPath('saved-B').replace('/backtest?', '/BaCkTeSt?')],
    ['persisted ChatBox session on mixed-case trailing slash', detailPath('saved-warm-chat').replace('/backtest?', '/BackTest/?')],
  ]) {
    const id = new URL(path, origin).searchParams.get('runId')
    await restored(name, id, async () => {
      await page.goto(origin + path)
      await visibleResult(id)
      await assertNoReadiness()
    })
  }
  assert.equal(await page.evaluate(() => localStorage.getItem('fams.chat.conversationId')), 'synthetic-previous-chat')
  await page.evaluate(() => localStorage.removeItem('fams.chat.conversationId'))

  const validPath = detailPath('saved-B').replace('/backtest?', '/BaCKTeST/?')
  for (const query of [
    '&accountId=other-account', '&currency=USD', '&userId=another', '&runId=another',
    '&accountId=default&accountId=default', '&currency=CNY&currency=CNY', '&view=x&view=y',
    '&mode=portfolio', '&mode=history', '&version=v1', '&version=v1&version=v2',
    '&strategy=permanent_portfolio', '&strategy=a&strategy=b', '&scenario=base', '&scenario=base&scenario=alt',
    '&basketId=sample', '&start=2024-01-01', '&end=2024-03-01',
    '&start=2024-01-01&end=2024-03-01', '&start=a&start=b', '&end=a&end=b',
    '&adviceId=other', '&decoration=unsupported',
  ]) {
    verify = startPhase(`reject query ${query}`)
    await page.goto(origin + validPath + query)
    await page.getByTestId('legacy-backtest-scope-unavailable').waitFor()
    await assertNoReadiness()
    await endPhase(verify, 0)
  }
  for (const path of [
    '/backtest/?runId=saved-B', '/BackTest?mode=history&runId=saved-B',
    '/backtest?mode=history&mode=portfolio&runId=saved-B', detailPath('saved-B', '%20'),
  ]) {
    verify = startPhase(`reject link ${path}`)
    await page.goto(origin + path)
    await page.getByTestId('legacy-backtest-scope-unavailable').waitFor()
    await assertNoReadiness()
    await endPhase(verify, 0)
  }
  for (const id of ['', '.', '..', 'latest-compatible']) {
    verify = startPhase(`invalid ID ${JSON.stringify(id)}`)
    await page.goto(origin + detailPath(id))
    await waitState('invalid_id')
    await endPhase(verify, 0)
  }
  record('wrong query scope never defaults to another user and invalid path segments issue no request')
  controls.push('mixed-case and trailing-slash shell, persisted chat, exact allowlist and pre-request rejections')

  for (const [id, state] of [['saved-timeout', 'timeout'], ['saved-wait-cancelled', 'wait_cancelled']]) {
    verify = startPhase(`wait and retry ${id}`, exactGet(id))
    const gate = hold(id)
    const started = startDetail(id)
    const waitingSince = performance.now()
    await page.goto(origin + detailPath(id))
    await started
    await bounded(gate.entered, `${id} was not intercepted`)
    await waitState('loading')
    const wasAborted = aborted(id, state === 'timeout' ? 18000 : 5000)
    if (state === 'wait_cancelled') await page.getByRole('button', { name: '取消读取' }).click()
    await waitState(state, 17000)
    await wasAborted
    if (state === 'timeout') assert.ok(performance.now() - waitingSince >= 14_700, 'deadline fired too early')
    assert.equal(await results().count(), 0)
    await releaseAndWait(gate)
    await page.getByRole('button', { name: '重试同一记录' }).click()
    await visibleResult(id)
    await endPhase(verify, 2)
  }
  record('15-second total deadline and explicit wait cancellation abort transport, preserve identity and recover by retry')

  // Serve the same built App through a loopback proxy so the partial body stays same-origin.
  const stalledId = 'saved-body-stall'
  let streamStarted, streamClosed
  const streamOpened = new Promise(resolve => { streamStarted = resolve })
  const streamEnded = new Promise(resolve => { streamClosed = resolve })
  streamServer = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== `${exactPath(stalledId)}?userId=${owner}`) {
      const upstream = httpRequest(new URL(request.url, appOrigin), {
        method: request.method, headers: { ...request.headers, host: new URL(appOrigin).host },
      }, incoming => {
        response.writeHead(incoming.statusCode, incoming.headers)
        incoming.pipe(response)
      })
      upstream.on('error', error => { if (!response.destroyed) response.destroy(error) })
      response.once('close', () => upstream.destroy())
      request.pipe(upstream)
      return
    }
    response.once('close', streamClosed)
    response.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': origin,
      'x-content-type-options': 'nosniff',
    })
    response.write('{"operationId":"saved-body-stall",')
    streamStarted()
  })
  streamServer.listen(0, '127.0.0.1')
  await once(streamServer, 'listening')
  streamOrigin = `http://127.0.0.1:${streamServer.address().port}`
  origin = streamOrigin
  verify = startPhase('partial response body and retry', exactGet(stalledId))
  const headers = page.waitForResponse(response => new URL(response.url()).pathname === exactPath(stalledId) && response.status() === 200)
  void headers.catch(() => undefined)
  const bodyAborted = aborted(stalledId, 18000)
  const bodyWallStart = performance.now()
  await page.goto(origin + detailPath(stalledId))
  await headers
  await streamOpened
  await waitState('loading')
  assert.equal(await results().count(), 0)
  await waitState('timeout', 17000)
  await bodyAborted
  await bounded(streamEnded, 'partial-body socket did not close')
  assert.ok(performance.now() - bodyWallStart >= 14_700, 'body deadline fired too early')
  streamBodyStall = false
  assert.equal(await results().count(), 0)
  await page.getByRole('button', { name: '重试同一记录' }).click()
  await visibleResult(stalledId)
  await endPhase(verify, 2)

  const lateId = 'saved-late-body'
  verify = startPhase('successful response with elapsed absolute deadline', exactGet(lateId))
  const late = hold(lateId)
  const lateStarted = startDetail(lateId)
  const lateWallStart = performance.now()
  await page.goto(origin + detailPath(lateId))
  await lateStarted
  await bounded(late.entered, 'late response was not intercepted')
  await waitState('loading')
  // Advance only monotonic time for this document. The real 15s timer cannot win this control.
  await page.evaluate(() => {
    const now = performance.now.bind(performance)
    performance.now = () => now() + 15_001
  })
  const finished = page.waitForEvent('requestfinished', {
    predicate: request => new URL(request.url()).pathname === exactPath(lateId),
  })
  void finished.catch(() => undefined)
  await releaseAndWait(late)
  await finished
  await waitState('timeout')
  assert.ok(performance.now() - lateWallStart < 15_000, 'the real timer must not decide this control')
  assert.equal(await results().count(), 0)
  await endPhase(verify, 1)
  controls.push('headers and partial JSON stall, completed late response with unexpired real timer, stale-route completion')
  } else {
    await openList('single history mode remains available', () => page.goto(origin + historyPath))
    record('single history mode still opens the requested owner list')
  }

  assert.equal(count('latest-compatible'), 0)
  const verify = startPhase('unbound portfolio cold entry', onlyGets(businessGets))
  await page.goto(origin + '/backtest?mode=portfolio')
  await page.locator('[data-testid="legacy-fixed-rule-backtest-collapse"] .ant-collapse-header').click()
  await results().getByText('Fixture result saved-latest-fixture', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '记录复核审计' }).waitFor()
  assert.equal(await page.getByTestId('fixed-rule-sensitivity').getByRole('button', { name: `起点 ${otherDate}` }).isEnabled(), true)
  await endPhase(verify)
  assert.equal(count('latest-compatible'), 1)
  record('unbound portfolio still restores latest-compatible')
  assert.deepEqual(requests.filter(entry => !entry.allowed), [])
  assert.deepEqual(routeErrors, [])
  console.log(JSON.stringify({ input: 'synthetic business HTTP only', executionScope: scopeOnly ? 'duplicate-mode-and-single-mode-only' : 'complete-saved-run-driver', checks, controls, requests, failedRequests }, null, 2))
} catch (error) {
  primaryError = error
  console.error('SC_SAVED_RUN_CONTROL_FAILURE', error, { phase: phase.name, requests, failedRequests, routeErrors })
  if (page && !page.isClosed()) {
    try {
      console.error('SC_SAVED_RUN_FAILURE_DOM', await page.locator('body').innerHTML({ timeout: 1000 }))
      await page.screenshot({ path: '/work/results/sc-saved-run-failure.png', timeout: 3000 })
    } catch (diagnosticError) { console.error('SC_SAVED_RUN_DIAGNOSTIC_FAILED', String(diagnosticError)) }
  }
} finally {
  const cleanup = async (name, action) => {
    try { await action() } catch (error) {
      cleanupErrors.push(error)
      console.error(`SC_SAVED_RUN_${name}_CLEANUP`, error)
    }
  }
  for (const gate of delayed.values()) gate.release()
  if (page) await cleanup('ROUTE', () => page.unrouteAll({ behavior: 'wait' }))
  if (browser) await cleanup('BROWSER', () => browser.close())
  if (streamServer?.listening) {
    await cleanup('BODY_FIXTURE', () => new Promise((resolve, reject) => {
      streamServer.close(error => error ? reject(error) : resolve())
      streamServer.closeAllConnections()
    }))
  }
}
if (primaryError) throw primaryError
if (cleanupErrors.length || routeErrors.length) {
  throw new AggregateError([...cleanupErrors, ...routeErrors], 'saved-run fixture cleanup or routing failed')
}
