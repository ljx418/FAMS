/**
 * G1 read-only research workspace — real browser verification.
 *
 * Run inside the approved namespace against the isolated preview server:
 *   node /repo/scripts/verify-g1-history-ui.mjs --base http://127.0.0.1:4173 --out /work/results
 *   node /repo/scripts/verify-g1-history-ui.mjs --base http://127.0.0.1:4173 --out /work/results --smoke
 *
 * Arguments:
 *   --base <url>   preview server origin (default http://127.0.0.1:4173)
 *   --out <dir>    directory for screenshots, the progress file and the JSON report
 *   --smoke        minimal lifecycle mode: one real page, one real chart, one viewport switch,
 *                  one real touch and a clean close. Every full-mode gate stays off.
 *
 * Environment:
 *   FAMS_G1_PREVIEW_URL       same as --base
 *   FAMS_G1_UI_EVIDENCE_DIR   same as --out
 *   FAMS_G1_PLAYWRIGHT_CORE   default /repo/dependencies/playwright-core/index.mjs
 *   FAMS_G1_BROWSER           default /repo/dependencies/browser/headless_shell
 *   FAMS_G1_UI_DEADLINE_MS    hard deadline for the whole run (default 900000)
 *
 * The driver reads the live ECharts instance of the rendered page and compares its option
 * point by point with the API response that the very same page load produced. It never reads
 * a payload the page hands out, and it never proves a chart by a hidden node.
 */

import assert from 'node:assert/strict'
import fsSync from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

function argumentValue(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

const previewUrl = (argumentValue('base', process.env.FAMS_G1_PREVIEW_URL || 'http://127.0.0.1:4173')).replace(/\/$/, '')
const evidenceDir = argumentValue('out', process.env.FAMS_G1_UI_EVIDENCE_DIR || '/work/results/ui')
const navigationSmokeMode = process.argv.includes('--navigation-smoke')
const controlsSmokeMode = process.argv.includes('--controls-smoke')
const recoveryMode = process.argv.includes('--recovery-only')
const auditMode = process.argv.includes('--audit-delta')
const smokeMode = process.argv.includes('--smoke') || navigationSmokeMode || controlsSmokeMode
const verificationScope = auditMode ? 'final_findings_delta' : recoveryMode ? 'recovery_and_exit_only' : controlsSmokeMode ? 'controls_smoke' : navigationSmokeMode ? 'navigation_smoke' : smokeMode ? 'lifecycle_smoke' : 'full_affected_ui'
const playwrightCorePath = process.env.FAMS_G1_PLAYWRIGHT_CORE || '/repo/dependencies/playwright-core/index.mjs'
const browserExecutable = process.env.FAMS_G1_BROWSER || '/repo/dependencies/browser/headless_shell'
const hardDeadlineMs = Number(process.env.FAMS_G1_UI_DEADLINE_MS || 900_000)

const { chromium } = await import(playwrightCorePath)

const progressPath = path.join(evidenceDir, 'g1-history-ui-progress.json')
const reportPath = path.join(evidenceDir, 'g1-history-ui-verification.json')

const stages = []
const results = []
const consoleErrors = []
const expectedConsoleErrors = []
const expectedFailedResourceUrls = new Set()
const pageErrors = []
const networkRecords = []
const apiResponses = []
const unverified = []

let activePage = null
let activeBrowser = null

function record(id, name, detail) {
  results.push({ id, name, detail })
  writeProgress()
}

function markStage(name, status, detail) {
  stages.push({ name, status, detail: detail ?? null, at: new Date().toISOString() })
  writeProgress()
}

async function writeProgress() {
  const payload = {
    schemaVersion: 'fams.g1.research-history-ui-progress.v1',
    updatedAt: new Date().toISOString(),
    smokeMode,
    verificationScope,
    stages,
    results,
    unverified,
    consoleErrorCount: consoleErrors.length,
    pageErrorCount: pageErrors.length,
    networkRequestCount: networkRecords.length,
  }
  try {
    await mkdir(evidenceDir, { recursive: true })
    await writeFile(progressPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch {
    // progress must never mask the real result
  }
}

function attachNetwork(page) {
  page.on('request', (request) => {
    networkRecords.push({ method: request.method(), url: request.url(), resourceType: request.resourceType() })
  })
  page.on('websocket', (socket) => {
    networkRecords.push({ method: 'WEBSOCKET', url: socket.url(), resourceType: 'websocket' })
  })
  page.on('response', (response) => {
    const url = response.url()
    if (!url.startsWith(`${previewUrl}/api/v1/research-history`)) return
    const entry = { url, status: response.status(), method: response.request().method(), body: null }
    apiResponses.push(entry)
    response.text().then((text) => {
      try {
        entry.body = JSON.parse(text)
      } catch {
        entry.body = null
      }
    }).catch(() => { entry.body = null })
  })
}

function attachConsole(page) {
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (expectedFailedResourceUrls.has(message.location().url) && text.startsWith('Failed to load resource:'))
      expectedConsoleErrors.push({ url: message.location().url, text, reason: 'explicit negative control' })
    else consoleErrors.push(text)
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))
}

async function overflowOf(page) {
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="research-history-chart"]')
    const instance = host?.__famsG1EChartsInstance
    return !instance || Math.abs(instance.getWidth() - host.clientWidth) <= 2
  }, null, { timeout: 3000 })
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/** Waits until the real ECharts instance of the rendered chart has finished a render pass. */
async function waitForChartRendered(page, timeout = 45_000) {
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="research-history-chart"]')
    if (!host) return false
    if (host.dataset.renderState !== 'finished') return false
    const context = JSON.parse(host.dataset.chartContext || 'null')
    if (!context) return false
    const params = new URL(location.href).searchParams
    const expectedStrategy = params.get('strategy') || (params.get('mode') === 'industry-etf-history' ? 'industry_etf_rotation_cn' : 'permanent_portfolio')
    if (context[0] !== expectedStrategy || (params.get('version') && context[1] !== params.get('version')))
      return false
    if (params.get('scenario') && context[2] !== params.get('scenario')) return false
    if ((context[3] || '') !== (params.get('start') || '') || (context[4] || '') !== (params.get('end') || '')) return false
    return Boolean(host.__famsG1EChartsInstance)
  }, null, { timeout })
}

/** Reads the option of the live ECharts instance that the page rendered. */
async function readLiveChart(page) {
  return page.evaluate(() => {
    const host = document.querySelector('[data-testid="research-history-chart"]')
    const instance = host && host.__famsG1EChartsInstance
    if (!instance) return null
    const option = instance.getOption()
    const series = (option.series || []).map((entry) => ({ name: entry.name, data: entry.data }))
    const xAxis = (option.xAxis || [])[0]
    return {
      context: JSON.parse(host.dataset.chartContext),
      renderState: host.dataset.renderState,
      dates: (xAxis && xAxis.data) || [],
      series,
    }
  })
}

/** The API response the given page load produced for a strategy detail. */
function latestDetailResponse(strategyKey) {
  const candidates = apiResponses.filter((entry) => entry.url.includes(`/api/v1/research-history/${strategyKey}`)
    && !entry.url.includes('/evidence/') && entry.method === 'GET' && entry.body)
  return candidates.length > 0 ? candidates[candidates.length - 1] : null
}

/**
 * Compares the live chart with the API response of the same page load.
 * Throws when anything differs, so a mutated response must fail the comparison.
 */
function compareLiveChartWithResponse(live, detail, label) {
  assert.ok(live, `${label}: the page has no live ECharts instance`)
  assert.deepEqual(live.context, [detail.strategyKey, detail.selectedVersionId, detail.selectedScenarioId,
    detail.observation.requestedStart, detail.observation.requestedEnd,
    detail.versions.find(row => row.versionId === detail.selectedVersionId).sourceDigest], `${label}: stale route/version/window identity`)
  assert.ok(live.series.length >= 2, `${label}: the chart must carry the value series and the drawdown series`)
  const scenario = (detail.scenarios || []).find((item) => item.scenarioId === detail.selectedScenarioId)
  assert.ok(scenario, `${label}: the captured response has no selected scenario`)
  const expectedDates = scenario.storedCurve.map((point) => point.date)
  const expectedValues = scenario.storedCurve.map((point) => point.value)
  const expectedDrawdowns = scenario.storedCurve.map((point) => point.drawdown)
  assert.ok(expectedDates.length > 0, `${label}: the captured response has no points`)
  assert.deepEqual(live.dates, expectedDates, `${label}: the rendered dates differ from the response`)
  assert.deepEqual(live.series[0].data, expectedValues, `${label}: the rendered values differ from the response`)
  assert.deepEqual(live.series[1].data, expectedDrawdowns, `${label}: the rendered drawdowns differ from the response`)
  return expectedDates.length
}

async function chartPixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="research-history-chart"] canvas')
    if (!canvas) return null
    const context = canvas.getContext('2d')
    if (!context) return null
    const { width, height } = canvas
    const data = context.getImageData(0, 0, width, height).data
    let painted = 0
    const colours = new Set()
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 0) {
        painted += 1
        colours.add(`${data[index]},${data[index + 1]},${data[index + 2]}`)
      }
    }
    return { width, height, painted, distinctColours: colours.size }
  })
}

async function apiDetail(strategyKey, query = '') {
  const response = await fetch(`${previewUrl}/api/v1/research-history/${strategyKey}${query}`)
  assert.equal(response.status, 200, `API ${strategyKey}${query} returned ${response.status}`)
  return await response.json()
}

/** Bind this action to a request that actually starts after the listener is installed. */
async function actForDetail(page, strategy, expected, action) {
  const fresh = new Set()
  const onRequest = request => fresh.add(request)
  page.on('request', onRequest)
  const fields = { version: null, scenario: null, start: null, end: null, ...expected }
  const pending = page.waitForResponse(response => {
    if (!fresh.has(response.request()) || response.status() !== 200) return false
    const url = new URL(response.url())
    return url.pathname === `/api/v1/research-history/${strategy}`
      && Object.entries(fields).every(([key, value]) => url.searchParams.get(key) === value)
  }, { timeout: 15000 })
  pending.catch(() => {})
  try {
    await action()
    const response = await pending
    const body = await response.json()
    await waitForChartRendered(page)
    compareLiveChartWithResponse(await readLiveChart(page), body, `fresh action ${response.url()}`)
    return body
  } finally { page.off('request', onRequest) }
}

async function assertSinglePointMarker(page) {
  const result = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="research-history-chart"]')
    const chart = host.__famsG1EChartsInstance
    const option = chart.getOption()
    const canvas = host.querySelector('canvas')
    const context = canvas.getContext('2d')
    const results = []
    for (let index = 0; index < 2; index++) {
      const series = option.series[index]
      const graphic = chart.getModel().getSeriesByIndex(index).getData().getItemGraphicEl(0)
      if (!graphic) throw Error(`single point has no actual graphic ${index}`)
      const pixel = chart.convertToPixel({ seriesIndex: index }, [option.xAxis[index].data[0], series.data[0]])
      const ratio = canvas.width / canvas.clientWidth
      const rgb = series.itemStyle.color.replace('#', '').match(/../g).map(value => parseInt(value, 16))
      const count = () => {
        const data = context.getImageData(Math.round(pixel[0] * ratio) - 6, Math.round(pixel[1] * ratio) - 6, 13, 13).data
        let pixels = 0
        for (let at = 0; at < data.length; at += 4)
          if (data[at + 3] > 0 && rgb.every((value, channel) => Math.abs(data[at + channel] - value) < 40)) pixels++
        return pixels
      }
      const before = count()
      graphic.hide(); chart.getZr().refreshImmediately()
      const hidden = count()
      graphic.show(); chart.getZr().refreshImmediately()
      const restored = count()
      results.push({ series: index, showSymbol: series.showSymbol, before, hidden, restored })
    }
    return results
  })
  for (const point of result) {
    assert.equal(point.showSymbol, true)
    assert.ok(point.before >= 8 && point.restored >= 8, JSON.stringify(point))
    assert.equal(point.hidden, 0, 'hiding the actual marker must remove its colored pixels')
  }
  record('D2', '单日两条实际marker可见，隐藏反控归零后恢复', JSON.stringify(result))
}

async function tap(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: 5000 })
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  assert.ok(box && box.width > 0 && box.height > 0)
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
}

async function verifyMobileEtfWindow(page) {
  await page.setViewportSize({ width: 390, height: 844 })
  const baseline = await actForDetail(page, 'industry_etf_rotation_cn', { start: '2024-03-01', end: '2024-03-29' },
    () => page.goto(`${previewUrl}/strategy-research/history?strategy=industry_etf_rotation_cn&start=2024-03-01&end=2024-03-29`, { waitUntil: 'commit' }))
  const result = await actForDetail(page, 'industry_etf_rotation_cn', { start: '2024-03-04', end: '2024-03-22' }, async () => {
    const inputs = page.locator('[data-testid="research-history-date-range"] input')
    await tap(page, inputs.first())
    await tap(page, page.locator('.rh-date-popup .ant-picker-cell-in-view[title="2024-03-04"]'))
    await page.waitForFunction(() => {
      const input = document.querySelectorAll('[data-testid="research-history-date-range"] input')[1]
      return input && !input.disabled
    })
    await tap(page, inputs.nth(1))
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 2, `mobile date popup overflows ${overflow}`)
    await tap(page, page.locator('.rh-date-popup .ant-picker-cell-in-view[title="2024-03-22"]'))
  })
  assert.equal(result.selectedVersionId, baseline.selectedVersionId)
  const before = baseline.scenarios.find(row => row.scenarioId === baseline.selectedScenarioId)
  const after = result.scenarios.find(row => row.scenarioId === result.selectedScenarioId)
  const expected = before.storedCurve.filter(point => point.date >= '2024-03-04' && point.date <= '2024-03-22')
  assert.deepEqual(after.storedCurve, expected)
  assert.ok(expected.length > 0 && expected.length < before.storedCurve.length)
  assert.equal(await overflowOf(page), 0)
  record('D3', '390真实touch选择ETF日期区间，与当次精确URL响应逐点一致', `${result.selectedVersionId}: ${before.storedCurve.length} → ${expected.length} points; 2024-03-04..2024-03-22`)
}

async function verifyEvidenceCleanup(page, destination) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit' })
  await waitForChartRendered(page)
  await page.evaluate(() => {
    const original = window.fetch
    window.__g1EvidenceAbort = false
    window.fetch = (input, init) => {
      if (String(input).includes('/evidence/pp-acceptance-receipt')) init?.signal?.addEventListener('abort', () => { window.__g1EvidenceAbort = true }, { once: true })
      return original(input, init)
    }
  })
  let release, held, finished
  const started = new Promise(resolve => { held = resolve })
  const gate = new Promise(resolve => { release = resolve })
  const completed = new Promise(resolve => { finished = resolve })
  const pattern = '**/api/v1/research-history/permanent_portfolio/evidence/pp-acceptance-receipt'
  await page.route(pattern, async route => {
    try { held(); await gate; await route.continue() }
    finally { finished() }
  })
  try {
    await page.locator('[data-evidence-id="pp-acceptance-receipt"][data-testid="research-history-evidence-open"]').click()
    await bounded(started, 5000, 'cleanup evidence request starts')
    if (destination === 'unmount') await page.getByRole('menuitem', { name: /使用说明/ }).click()
    else await page.evaluate(() => { history.pushState(null, '', '/strategy-research/history?strategy=not_a_strategy'); dispatchEvent(new PopStateEvent('popstate')) })
    await page.waitForFunction(() => window.__g1EvidenceAbort === true, null, { timeout: 5000 })
    assert.equal(await page.locator('[data-testid="research-history-evidence-viewer"]').count(), 0)
    record('d1', `pending证据在${destination === 'unmount' ? '离开工作台' : '未知策略路径'}时实际取消`, 'native fetch signal aborted; no old viewer')
  } finally { release(); await completed; await page.unroute(pattern) }
}

async function main() {
  await mkdir(evidenceDir, { recursive: true })
  await writeProgress()
  markStage('launch', 'started')

  const browser = await chromium.launch({
    headless: true,
    executablePath: browserExecutable,
    // The accepted candidate environment runs under a 96 task ceiling: one browser process,
    // no zygote children, in-process GPU and a single raster thread.
    args: [
      '--no-proxy-server',
      '--no-zygote',
      '--single-process',
      '--in-process-gpu',
      '--num-raster-threads=1',
      '--disable-audio-output',
      '--disable-dev-shm-usage',
    ],
  })
  activeBrowser = browser
  markStage('launch', 'passed', 'browser launched')

  // One context and one page for the whole run: creating or closing extra browser contexts
  // under single-process was the lifecycle that stalled the previous candidate.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    hasTouch: true,
  })
  const page = await context.newPage()
  activePage = page
  attachNetwork(page)
  attachConsole(page)
  markStage('context', 'passed', 'one context and one page created')

  let failure = null
  try {
    if (auditMode) {
      await actForDetail(page, 'permanent_portfolio', { scenario: 'weekly', start: '2024-03-15', end: '2024-03-15' },
        () => page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio&scenario=weekly&start=2024-03-15&end=2024-03-15`, { waitUntil: 'commit' }))
      await assertSinglePointMarker(page)
      await verifyEvidenceCleanup(page, 'unmount')
      await verifyEvidenceCleanup(page, 'unknown')
      await verifyMobileEtfWindow(page)
    } else if (recoveryMode) {
      await runRecoveryAndExit(page)
    } else if (controlsSmokeMode) {
      await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit' })
      await waitForChartRendered(page)
      await chooseMonthlyByKeyboard(page)
      await setObservationWindow(page, '2024-03-01', '2024-06-28')
      compareLiveChartWithResponse(await readLiveChart(page), latestDetailResponse('permanent_portfolio').body, 'controls smoke window')
      const date = latestDetailResponse('permanent_portfolio').body.scenarios.find(row => row.scenarioId === 'monthly').storedCurve[10].date
      await setObservationWindow(page, date, date)
      assert.equal(compareLiveChartWithResponse(await readLiveChart(page), latestDetailResponse('permanent_portfolio').body, 'controls smoke single point'), 1)
      record('G1-03', '最小控件验证：键盘月度/日期区间/单日真实点', date)
    } else if (navigationSmokeMode) {
      await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit' })
      await waitForChartRendered(page)
      await runMenuNavigation(page)
    } else if (smokeMode) {
      await runSmoke(page)
    } else {
      await runFull(page)
    }
    markStage('run', 'passed', 'all executed stages completed')
  } catch (error) {
    failure = error
    markStage('run', 'failed', (error && error.message) ? error.message : String(error))
    await captureFailure(page)
  } finally {
    for (const [name, target] of [['context', context], ['browser', browser]]) {
      try { await bounded(target.close(), 5000, `${name} close`); markStage(`${name}-close`, 'passed') }
      catch (error) { failure ??= error; markStage(`${name}-close`, 'failed', error.message) }
    }
    activeBrowser = null
    // The report is written even when a stage failed, so an incomplete run is still
    // readable and its unverified part stays visible.
    const report = {
      schemaVersion: 'fams.g1.research-history-ui-verification.v1',
      generatedAt: new Date().toISOString(),
      previewUrl,
      smokeMode,
      verificationScope,
      status: failure ? 'failed' : 'passed',
      failure: failure ? ((failure && failure.message) ? failure.message : String(failure)) : null,
      total: results.length,
      results,
      stages,
      unverified,
      network: {
        total: networkRecords.length,
        apiRequests: networkRecords.filter((item) => item.url.includes('/api/v1/research-history')).length,
        otherRequests: networkRecords.filter((item) => !item.url.includes('/api/v1/research-history')).map((item) => item.url),
      },
      consoleErrors,
      expectedConsoleErrors,
      pageErrors,
      screenshots: ['g1-history-1440.png', 'g1-history-768.png', 'g1-history-390.png', 'g1-history-390-dividend.png', 'g1-history-ui-failure.png']
        .filter(name => fsSync.existsSync(path.join(evidenceDir, name))),
    }
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  }
  if (failure) throw failure
}

async function bounded(promise, ms, label) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${label} timed out`)), ms) })])
  } finally { clearTimeout(timer) }
}

async function captureFailure(page) {
  if (!page) return
  try {
    const controls = await page.evaluate(() => ({ url: location.href,
      radios: [...document.querySelectorAll('input[type="radio"]')].map(node => ({ value: node.value, checked: node.checked, label: node.closest('label')?.textContent })),
      dates: [...document.querySelectorAll('.rh-controls input:not([type="radio"])')].map(node => ({ value: node.value, html: node.outerHTML })),
      testIds: [...document.querySelectorAll('[data-testid]')].map(node => ({ tag: node.tagName, id: node.getAttribute('data-testid') })) }))
    await writeFile(path.join(evidenceDir, 'g1-history-ui-failure-controls.json'), JSON.stringify(controls, null, 2))
    await page.screenshot({ path: path.join(evidenceDir, 'g1-history-ui-failure.png'), fullPage: true })
    markStage('failure-screenshot', 'passed', 'g1-history-ui-failure.png')
  } catch {
    markStage('failure-screenshot', 'failed', 'no failure screenshot could be taken')
  }
}

async function chooseMonthlyByKeyboard(page) {
  const option = page.getByRole('radio', { name: /^每月强制恢复/ })
  const params = new URL(page.url()).searchParams
  await actForDetail(page, 'permanent_portfolio', { scenario: 'monthly', version: params.get('version'), start: params.get('start'), end: params.get('end') }, async () => {
    await option.scrollIntoViewIfNeeded()
    await option.focus()
    await page.keyboard.press('Space')
  })
  assert.equal(await option.isChecked(), true)
  assert.equal(latestDetailResponse('permanent_portfolio').body.selectedScenarioId, 'monthly')
}

async function setObservationWindow(page, start, end) {
  const inputs = page.locator('[data-testid="research-history-date-range"] input')
  const params = new URL(page.url()).searchParams
  return actForDetail(page, params.get('strategy') || 'permanent_portfolio', { start, end, scenario: params.get('scenario'), version: params.get('version') }, async () => {
    for (const [index, value] of [[0, start], [1, end]]) {
      await inputs.nth(index).click()
      await inputs.nth(index).fill(value)
      await page.keyboard.press('Enter')
    }
  })
}

/** Minimal real lifecycle: one page, one real chart, one viewport switch, one real touch. */
async function runSmoke(page) {
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await waitForChartRendered(page, 60_000)
  markStage('smoke-chart', 'passed', 'the live chart finished a render pass')
  await page.setViewportSize({ width: 768, height: 1024 })
  assert.ok(await overflowOf(page) <= 2)
  await page.reload({ waitUntil: 'commit' })
  await waitForChartRendered(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await overflowOf(page)
  assert.ok(overflow <= 2, `smoke: the 390 viewport overflows by ${overflow}px`)
  markStage('smoke-viewport', 'passed', `viewport switched to 390, overflow ${overflow}px`)
  const target = page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="industry_etf_rotation_cn"]')
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  assert.ok(box, 'smoke: the strategy item has no layout box')
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(() => new URL(location.href).searchParams.get('strategy') === 'industry_etf_rotation_cn', null, { timeout: 30_000 })
  markStage('smoke-touch', 'passed', 'a real touch switched the strategy')
  record('smoke', '最小真实生命周期通过', 'page, live chart, viewport switch, touch and close')
}

async function runMenuNavigation(page) {
  await page.getByRole('menuitem', { name: /使用说明/ }).click()
  await page.waitForSelector('[data-testid="g1-preview-not-mounted"]', { timeout: 5000 })
  for (const name of ['仓位策略', '3.2 策略研究']) {
    const item = page.getByRole('menuitem', { name: new RegExp(name.replace('.', '\\.')) })
    if (await item.getAttribute('aria-expanded') !== 'true') await item.click()
  }
  const mainMenuResponseStart = apiResponses.length
  const historyMenu = page.getByRole('menuitem', { name: /策略研究历史/ })
  await historyMenu.focus()
  await page.keyboard.press('Enter')
  await waitForChartRendered(page)
  assert.equal(new URL(page.url()).pathname, '/strategy-research/history')
  assert.ok(apiResponses.slice(mainMenuResponseStart).some(row => new URL(row.url).pathname === '/api/v1/research-history/permanent_portfolio' && row.status === 200))
  compareLiveChartWithResponse(await readLiveChart(page), latestDetailResponse('permanent_portfolio').body, 'real main menu')
  record('G1-05', '真实主菜单键盘进入只读工作台并请求同一候选API', '使用说明 → 仓位策略 → 3.2策略研究 → 策略研究历史')
}

async function runFull(page) {
  // ---------------------------------------------------------- cold first paint
  const coldStarted = Date.now()
  const coldBody = await actForDetail(page, 'permanent_portfolio', {}, () => page.goto(`${previewUrl}/`, { waitUntil: 'commit', timeout: 120_000 }))
  const coldFirstPaintMs = Date.now() - coldStarted
  assert.ok(coldFirstPaintMs <= 3000, `cold first paint ${coldFirstPaintMs}ms exceeds the 3000ms budget`)
  record('G1-06', '冷首屏在 3 秒预算内（以真实绘制完成计）', `${coldFirstPaintMs}ms`)
  markStage('cold-first-paint', 'passed', `${coldFirstPaintMs}ms`)

  // ---------------------------------------------------------- live chart vs the same response
  let live = await readLiveChart(page)
  let captured = { body: coldBody }
  assert.ok(captured, 'the page load must have produced a strategy detail response')
  const coldPoints = compareLiveChartWithResponse(live, captured.body, 'cold first paint')
  const pixels = await chartPixels(page)
  assert.ok(pixels && pixels.painted > 500, `the chart canvas is empty: ${JSON.stringify(pixels)}`)
  assert.ok(pixels.distinctColours > 2, `the chart canvas has too few colours: ${JSON.stringify(pixels)}`)
  record('G1-07', '真实ECharts实例的series与同次页面响应逐点相等', `${coldPoints} points, painted=${pixels.painted}`)

  // Anti control: the comparison must be able to fail.
  const mutated = JSON.parse(JSON.stringify(captured.body))
  const mutatedScenario = mutated.scenarios.find((item) => item.scenarioId === mutated.selectedScenarioId)
  mutatedScenario.storedCurve[0].value = mutatedScenario.storedCurve[0].value + 1
  assert.throws(() => compareLiveChartWithResponse(live, mutated, 'anti control'), 'the comparison must reject a wrong response')
  assert.throws(() => compareLiveChartWithResponse({ ...live, series: [] }, captured.body, 'axis-only anti control'))
  assert.throws(() => compareLiveChartWithResponse({ ...live, context: ['wrong-strategy'] }, captured.body, 'stale-context anti control'))
  record('G1-07', '反控：错值、无序列及旧路由身份必须被拒绝', 'wrong point, axis-only chart and stale route identity all make the comparison throw')

  // ---------------------------------------------------------- main menu navigation
  await runMenuNavigation(page)
  const firstEtfBody = await actForDetail(page, 'industry_etf_rotation_cn', {}, () => page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="industry_etf_rotation_cn"]').click())
  live = await readLiveChart(page)
  captured = { body: firstEtfBody }
  assert.ok(captured, 'the menu navigation must have produced an ETF detail response')
  const etfPoints = compareLiveChartWithResponse(live, captured.body, 'ETF after the menu click')
  record('G1-05', '目录点击进入策略，真实图表与该次响应逐点相等', `strategy=industry_etf_rotation_cn points=${etfPoints}`)

  // ---------------------------------------------------------- scenario switch by keyboard
  await page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="permanent_portfolio"]').click()
  await waitForChartRendered(page, 60_000)
  await chooseMonthlyByKeyboard(page)
  live = await readLiveChart(page)
  captured = latestDetailResponse('permanent_portfolio')
  const scenarioPoints = compareLiveChartWithResponse(live, captured.body, 'PP after the scenario switch')
  record('G1-07', '键盘切换场景后真实图表与该次响应逐点相等', `scenario=monthly points=${scenarioPoints}`)

  // ---------------------------------------------------------- observation window by keyboard
  await setObservationWindow(page, '2024-03-01', '2024-06-28')
  live = await readLiveChart(page)
  captured = latestDetailResponse('permanent_portfolio')
  const fullScenario = captured.body.scenarios.find((item) => item.scenarioId === captured.body.selectedScenarioId)
  const windowPoints = compareLiveChartWithResponse(live, captured.body, 'PP inside the observation window')
  assert.ok(windowPoints < fullScenario.curvePointCount, 'the observation window must narrow the rendered series')
  record('G1-03', '观察窗口下真实图表与该次响应逐点相等', `window points=${windowPoints} of ${fullScenario.curvePointCount}`)

  // ---------------------------------------------------------- single day window
  await page.locator('[data-testid="research-history-reset-window"]').click()
  await page.waitForFunction(() => !new URL(location.href).searchParams.get('start'), null, { timeout: 30_000 })
  await waitForChartRendered(page, 60_000)
  const fullLive = await readLiveChart(page)
  const fullCaptured = latestDetailResponse('permanent_portfolio')
  const fullPoints = compareLiveChartWithResponse(fullLive, fullCaptured.body, 'PP full range')
  record('G1-03', '清除区间后回到完整源区间并逐点相等', `full points=${fullPoints}`)
  const singleDate = fullCaptured.body.scenarios
    .find((item) => item.scenarioId === fullCaptured.body.selectedScenarioId).storedCurve[10].date
  await setObservationWindow(page, singleDate, singleDate)
  live = await readLiveChart(page)
  captured = latestDetailResponse('permanent_portfolio')
  const singlePoints = compareLiveChartWithResponse(live, captured.body, 'PP single day window')
  assert.equal(singlePoints, 1, `a single trading day must show exactly its own point, saw ${singlePoints}`)
  record('G1-03', '单点窗口显示该日真实点', `date=${singleDate} points=${singlePoints}`)
  await assertSinglePointMarker(page)
  await page.locator('[data-testid="research-history-reset-window"]').click()
  await page.waitForFunction(() => !new URL(location.href).searchParams.get('start'), null, { timeout: 30_000 })

  // ---------------------------------------------------------- direct link refresh and history
  const expectedBackUrl = page.url()
  const refreshedBody = await actForDetail(page, 'permanent_portfolio', { scenario: 'weekly' }, () => page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio&scenario=weekly`, { waitUntil: 'commit', timeout: 120_000 }))
  live = await readLiveChart(page)
  captured = { body: refreshedBody }
  const refreshedPoints = compareLiveChartWithResponse(live, captured.body, 'direct link refresh')
  record('G1-05', '直链刷新后真实图表与该次响应逐点相等', `scenario=weekly points=${refreshedPoints}`)

  await page.goBack({ waitUntil: 'commit' })
  await page.waitForTimeout(500)
  const backUrl = new URL(page.url())
  assert.equal(backUrl.href, expectedBackUrl, 'Back must restore the exact preceding route and parameters')
  await waitForChartRendered(page)
  compareLiveChartWithResponse(await readLiveChart(page), latestDetailResponse('permanent_portfolio').body, 'Back restored data')
  await page.goForward({ waitUntil: 'commit' })
  await waitForChartRendered(page, 60_000)
  const forwardUrl = new URL(page.url())
  assert.equal(forwardUrl.searchParams.get('scenario'), 'weekly', 'the forward navigation must restore the same scenario')
  record('G1-05', 'Back/Forward 保持候选路由与同一结果', `back=${backUrl.pathname}${backUrl.search}`)

  // ---------------------------------------------------------- named version switch
  const versionId = captured.body.selectedVersionId
  assert.ok(versionId, 'the captured response must name the selected version')
  const namedBody = await actForDetail(page, 'permanent_portfolio', { version: versionId }, () => page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio&version=${encodeURIComponent(versionId)}`, { waitUntil: 'commit', timeout: 120_000 }))
  const versionText = await page.locator('[data-testid="research-history-version"]').innerText()
  assert.ok(versionText.includes(versionId), `the named version must be shown: ${versionId}`)
  assert.ok(versionText.includes(captured.body.versions[0].displayName), 'the actual historical plan name must be visible, not only the product family')
  live = await readLiveChart(page)
  captured = { body: namedBody }
  compareLiveChartWithResponse(live, captured.body, 'PP with the named version')
  record('G1-06', '具名版本切换到同一版本并保持真实数据', `version=${versionId}`)

  await runRecoveryAndExit(page)
  await verifyEvidenceCleanup(page, 'unmount')
  await verifyEvidenceCleanup(page, 'unknown')
  await verifyMobileEtfWindow(page)
}

async function runRecoveryAndExit(page) {
  let live, captured

  expectedFailedResourceUrls.add(`${previewUrl}/api/v1/research-history/permanent_portfolio?version=legacy-pp-000000000000`)
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio&version=legacy-pp-000000000000`, { waitUntil: 'commit', timeout: 120_000 })
  await page.waitForSelector('[data-testid="research-history-error"]', { timeout: 30_000 })
  const versionError = await page.locator('[data-testid="research-history-error"]').innerText()
  const refusedVersion = latestDetailResponse('permanent_portfolio')
  assert.equal(refusedVersion.status, 404)
  assert.equal(refusedVersion.body.code, 'UNKNOWN_VERSION')
  assert.ok(versionError.includes('legacy-pp-000000000000'), `the refused version must be identified: ${versionError}`)
  assert.equal(await page.locator('[data-testid="research-history-chart"]').count(), 0, 'a refused version must not leave another result visible')
  record('G1-06', '错误版本被拒绝并显示明确错误', 'UNKNOWN_VERSION')

  // ---------------------------------------------------------- a slow old evidence response must not win
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await waitForChartRendered(page, 60_000)
  let releaseEvidence = () => undefined
  let evidenceHeld
  const evidenceStarted = new Promise(resolve => { evidenceHeld = resolve })
  await page.route('**/api/v1/research-history/permanent_portfolio/evidence/pp-acceptance-receipt', async (route) => {
    evidenceHeld()
    await new Promise((resolve) => { releaseEvidence = resolve })
    await route.continue()
  })
  await page.locator('[data-testid="research-history-evidence-open"][data-evidence-id="pp-acceptance-receipt"]').click()
  await bounded(evidenceStarted, 5000, 'old evidence request must really start')
  assert.ok(await page.locator('[data-testid="research-history-evidence-list"]').count())
  await page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="industry_etf_rotation_cn"]').click()
  await waitForChartRendered(page, 60_000)
  releaseEvidence()
  await page.waitForTimeout(1500)
  const viewerCount = await page.locator('[data-testid="research-history-evidence-viewer"]').count()
  assert.equal(viewerCount, 0, 'a late evidence response must not open a viewer for the new strategy')
  record('G1-06', '慢旧证据返回后不得覆盖新策略状态', 'no viewer opened by the late evidence')
  await page.unroute('**/api/v1/research-history/permanent_portfolio/evidence/pp-acceptance-receipt')

  // ---------------------------------------------------------- aliases and named old paths
  for (const [mode, expected] of [['permanent-history', 'permanent_portfolio'], ['industry-etf-history', 'industry_etf_rotation_cn']]) {
    const aliasBody = await actForDetail(page, expected, {}, () => page.goto(`${previewUrl}/backtest?mode=${mode}`, { waitUntil: 'commit', timeout: 120_000 }))
    const notice = await page.locator('[data-testid="g1-preview-not-mounted"]').count()
    assert.equal(notice, 0, `the alias ${mode} must not fall into the not mounted notice`)
    const aliasLive = await readLiveChart(page)
    const aliasCaptured = { body: aliasBody }
    assert.ok(aliasCaptured, `the alias ${mode} must produce the ${expected} detail response`)
    const aliasPoints = compareLiveChartWithResponse(aliasLive, aliasCaptured.body, `alias ${mode}`)
    record('G1-05', `alias /backtest?mode=${mode} 进入同一只读投影`, `strategy=${expected} points=${aliasPoints}`)
  }

  for (const oldPath of ['/strategy-research/us-index', '/backtest?mode=portfolio', '/backtest?mode=dividend-low-vol-v3']) {
    await page.goto(`${previewUrl}${oldPath}`, { waitUntil: 'commit', timeout: 120_000 })
    await page.waitForSelector('[data-testid="g1-preview-not-mounted"]', { timeout: 30_000 })
    const noticeText = await page.locator('[data-testid="g1-preview-not-mounted"]').innerText()
    assert.ok(noticeText.includes('此隔离候选未挂载'), `unexpected notice for ${oldPath}: ${noticeText}`)
    record('G1-05', `旧工作负载 ${oldPath} 显示隔离提示且不冒充已挂载`, 'not mounted notice shown')
  }

  // ---------------------------------------------------------- unknown strategy and failure recovery
  await page.goto(`${previewUrl}/strategy-research/history?strategy=not_a_strategy`, { waitUntil: 'commit', timeout: 120_000 })
  await page.waitForSelector('[data-testid="research-history-unknown-strategy"]', { timeout: 30_000 })
  const unknownText = await page.locator('[data-testid="research-history-unknown-strategy"]').innerText()
  assert.ok(unknownText.includes('不会回退'), `unexpected unknown strategy copy: ${unknownText}`)
  record('G1-06', '未知策略给出明确错误且不回退到其他策略', unknownText.split('\n').slice(0, 2).join(' / '))

  let failOnce = true
  expectedFailedResourceUrls.add(`${previewUrl}/api/v1/research-history/permanent_portfolio`)
  await page.route('**/api/v1/research-history/permanent_portfolio*', async (route) => {
    if (failOnce) {
      failOnce = false
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await page.waitForSelector('[data-testid="research-history-error"]', { timeout: 30_000 })
  record('G1-06', '请求失败时显示明确错误状态', 'error state shown')
  await page.locator('[data-testid="research-history-error"] button').first().click()
  await waitForChartRendered(page, 60_000)
  live = await readLiveChart(page)
  captured = latestDetailResponse('permanent_portfolio')
  compareLiveChartWithResponse(live, captured.body, 'after the retry')
  record('G1-06', '失败重试后恢复真实数据与真实图表', 'retry recovered the workspace')
  await page.unroute('**/api/v1/research-history/permanent_portfolio*')
  expectedFailedResourceUrls.delete(`${previewUrl}/api/v1/research-history/permanent_portfolio`)

  // ---------------------------------------------------------- a slow old response must not win
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await waitForChartRendered(page, 60_000)
  let releaseSlow = () => undefined
  let detailHeld
  const detailStarted = new Promise(resolve => { detailHeld = resolve })
  await page.route('**/api/v1/research-history/permanent_portfolio*', async (route) => {
    detailHeld()
    await new Promise((resolve) => { releaseSlow = resolve })
    await route.continue()
  })
  await page.locator('[data-testid="research-history-reload"]').click()
  await bounded(detailStarted, 5000, 'old detail request must really start')
  await page.locator('[data-testid="research-history-loading"]').waitFor({ state: 'visible', timeout: 5000 })
  await page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="industry_etf_rotation_cn"]').click()
  await waitForChartRendered(page, 60_000)
  const strategyAfterSwitch = new URL(page.url()).searchParams.get('strategy')
  assert.equal(strategyAfterSwitch, 'industry_etf_rotation_cn', 'the newer navigation must own the page')
  releaseSlow()
  await page.waitForTimeout(1500)
  live = await readLiveChart(page)
  const afterSlow = latestDetailResponse('industry_etf_rotation_cn')
  assert.ok(afterSlow.url.includes('industry_etf_rotation_cn'), 'the newest response must be the ETF one')
  compareLiveChartWithResponse(live, afterSlow.body, 'after the slow old response arrived')
  const strategyStillNew = new URL(page.url()).searchParams.get('strategy')
  assert.equal(strategyStillNew, 'industry_etf_rotation_cn', 'the late response must not take the page back')
  record('G1-06', '慢旧请求返回后不得覆盖新策略状态', 'the newer strategy kept the page and its chart')
  await page.unroute('**/api/v1/research-history/permanent_portfolio*')

  // ---------------------------------------------------------- 30 hot navigations
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await waitForChartRendered(page, 60_000)
  const hotSamples = []
  for (let index = 0; index < 30; index += 1) {
    const target = index % 2 === 0 ? 'industry_etf_rotation_cn' : 'permanent_portfolio'
    const started = Date.now()
    await actForDetail(page, target, {}, () => page.locator(`[data-testid="research-history-strategy-item"][data-strategy-key="${target}"]`).click())
    hotSamples.push(Date.now() - started)
  }
  hotSamples.sort((left, right) => left - right)
  const p95 = hotSamples[Math.min(hotSamples.length - 1, Math.ceil(0.95 * hotSamples.length) - 1)]
  assert.ok(p95 <= 500, `hot navigation p95 ${p95}ms exceeds 500ms`)
  record('G1-06', '30 次热导航 p95 在预算内（以真实绘制完成计）', `p95=${p95}ms max=${hotSamples[hotSamples.length - 1]}ms`)

  // ---------------------------------------------------------- no background polling
  const requestsBeforeIdle = networkRecords.length
  await page.waitForTimeout(3000)
  assert.equal(networkRecords.length, requestsBeforeIdle, 'the candidate must not poll in the background')
  record('G1-05', '空闲期没有后台轮询', `requests stable at ${requestsBeforeIdle}`)

  // ---------------------------------------------------------- 1440 layout and screenshot
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.waitForTimeout(300)
  const overflow1440 = await overflowOf(page)
  assert.ok(overflow1440 <= 2, `the 1440 viewport overflows by ${overflow1440}px`)
  record('G1-07', '1440 宽度无横向溢出', `overflow=${overflow1440}px`)
  await page.screenshot({ path: path.join(evidenceDir, 'g1-history-1440.png'), fullPage: true })

  // ---------------------------------------------------------- 768
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.waitForTimeout(400)
  const overflow768 = await overflowOf(page)
  assert.ok(overflow768 <= 2, `the 768 viewport overflows by ${overflow768}px`)
  await page.screenshot({ path: path.join(evidenceDir, 'g1-history-768.png'), fullPage: true })
  record('G1-07', '768 宽度无横向溢出', `overflow=${overflow768}px`)

  // ---------------------------------------------------------- 390 with real touch
  await page.goto(`${previewUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'commit', timeout: 120_000 })
  await waitForChartRendered(page, 60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400)
  const overflow390 = await overflowOf(page)
  assert.ok(overflow390 <= 2, `the 390 viewport overflows by ${overflow390}px`)
  await page.screenshot({ path: path.join(evidenceDir, 'g1-history-390.png'), fullPage: true })
  record('G1-07', '390 宽度无横向溢出', `overflow=${overflow390}px`)

  const beforeTouchChart = await readLiveChart(page)
  const scenarioOption390 = page.getByRole('radio', { name: /^每季度强制恢复/ })
  assert.equal(await scenarioOption390.count(), 1, 'the 390 scenario control must exist')
  assert.equal(await scenarioOption390.isEnabled(), true, 'the 390 scenario control must be enabled')
  const scenarioLabel390 = scenarioOption390.locator('xpath=ancestor::label[1]')
  assert.equal(await scenarioLabel390.count(), 1, 'the 390 scenario control must own a touchable label')
  await scenarioLabel390.scrollIntoViewIfNeeded()
  const scenarioBox = await scenarioLabel390.boundingBox()
  assert.ok(scenarioBox && scenarioBox.width > 0 && scenarioBox.height > 0, 'the 390 scenario control must have a layout box')
  await page.touchscreen.tap(scenarioBox.x + scenarioBox.width / 2, scenarioBox.y + scenarioBox.height / 2)
  await page.waitForFunction(() => new URL(location.href).searchParams.get('scenario') === 'quarterly', null, { timeout: 30_000 })
  await waitForChartRendered(page, 60_000)
  live = await readLiveChart(page)
  captured = latestDetailResponse('permanent_portfolio')
  const touchPoints = compareLiveChartWithResponse(live, captured.body, '390 after the touch')
  assert.ok(touchPoints > 0, 'the touched scenario must render real points')
  record('G1-07', '390 真实touch切换到有数据的场景并渲染真实点', `scenario=quarterly points=${touchPoints}`)

  const evidenceButton = page.locator('[data-testid="research-history-evidence-open"][data-admitted="true"]').first()
  assert.equal(await evidenceButton.count(), 1, 'the 390 evidence control must exist')
  await evidenceButton.scrollIntoViewIfNeeded()
  const evidenceBox = await evidenceButton.boundingBox()
  assert.ok(evidenceBox && evidenceBox.width > 0 && evidenceBox.height > 0, 'the 390 evidence control must have a layout box')
  await page.touchscreen.tap(evidenceBox.x + evidenceBox.width / 2, evidenceBox.y + evidenceBox.height / 2)
  await page.waitForSelector('[data-testid="research-history-evidence-viewer"]', { timeout: 30_000 })
  const evidenceText = await page.locator('[data-testid="research-history-evidence-viewer"]').innerText()
  assert.ok(evidenceText.trim().length > 40, 'the touched evidence must show real content')
  record('G1-07', '390 真实touch打开证据并显示真实正文', `${evidenceText.trim().length} characters`)

  assert.notDeepEqual(live.series[0].data, beforeTouchChart.series[0].data, 'changing the scenario must change the real plotted series, not the shared full-range notice')
  record('G1-07', 'touch 后真实场景曲线内容变化', 'actual plotted source series changed')

  await page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="dividend_low_vol_cn"]').scrollIntoViewIfNeeded()
  const dividendItem = page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="dividend_low_vol_cn"]')
  await dividendItem.scrollIntoViewIfNeeded()
  const dividendBox = await dividendItem.boundingBox()
  assert.ok(dividendBox && dividendBox.width > 0 && dividendBox.height > 0, 'the 390 strategy item must have a layout box')
  await page.touchscreen.tap(dividendBox.x + dividendBox.width / 2, dividendBox.y + dividendBox.height / 2)
  await page.waitForSelector('[data-testid="research-history-empty"]', { timeout: 30_000 })
  const emptyText = await page.locator('[data-testid="research-history-empty"]').innerText()
  assert.ok(emptyText.includes('不补零'), 'the missing piece must be stated explicitly')
  record('G1-07', '390 真实touch切换到无准入序列策略并显示明确缺件', 'empty state shown')
  await page.screenshot({ path: path.join(evidenceDir, 'g1-history-390-dividend.png'), fullPage: true })

  // ---------------------------------------------------------- static boundary
  const missingAsset = await fetch(`${previewUrl}/assets/does-not-exist.js`)
  assert.equal(missingAsset.status, 404, 'a missing asset must be a 404, not the page shell')
  const exposedInput = await fetch(`${previewUrl}/docs/g1-input/pp-history.json`)
  assert.equal(exposedInput.status, 404, 'the admitted input directory must never be served statically')
  const servedHtml = await (await fetch(`${previewUrl}/strategy-research/history`)).text()
  assert.ok(servedHtml.includes('g1-preview'), 'the served shell must be the candidate bundle, not the main application bundle')
  record('m2', '静态边界：缺资产 404、输入目录不外露、服务的是候选壳', 'missing asset 404, input directory not served, candidate shell served')

  // ---------------------------------------------------------- network and console, all widths
  const offenders = networkRecords.filter((record) => {
    if (!record.url.startsWith(previewUrl)) return true
    const route = record.url.slice(previewUrl.length)
    if (route.startsWith('/api/v1/research-history')) return false
    if (route.startsWith('/api/')) return true
    return false
  })
  assert.deepEqual(offenders.map((record) => record.url), [], `only the candidate API and static assets may be requested: ${offenders.map((r) => r.url).join(' | ')}`)
  record('G1-05', '全部网络请求只到候选API与静态资产', `${networkRecords.length} requests recorded`)

  const relevantConsoleErrors = consoleErrors.filter((item) => !item.includes('favicon'))
  assert.deepEqual(relevantConsoleErrors, [], `browser console errors: ${relevantConsoleErrors.join(' | ')}`)
  assert.deepEqual(pageErrors, [], `browser page errors: ${pageErrors.join(' | ')}`)
  record('G1-07', '全部宽度下非预期控制台与页面错误为 0，预期反控另列', `unexpected console=${relevantConsoleErrors.length} pageerror=${pageErrors.length}; intended negative-control errors=${expectedConsoleErrors.length}`)

  unverified.push('M9/M10 由总控负责：隔离运行边界、真实served资产与API digest 的自检不在本 driver 内。')
}

const watchdog = setTimeout(() => {
  // The deadline must produce a visible artefact even when the browser never returns.
  process.stderr.write(`UI_DRIVER_DEADLINE_EXCEEDED after ${hardDeadlineMs}ms; the run is stopped without a passing result\n`)
  try {
    fsSync.writeFileSync(progressPath, `${JSON.stringify({
      schemaVersion: 'fams.g1.research-history-ui-progress.v1',
      updatedAt: new Date().toISOString(),
      smokeMode,
      stages,
      results,
      unverified,
      status: 'deadline_exceeded',
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
      networkRequestCount: networkRecords.length,
    }, null, 2)}\n`, 'utf8')
  } catch {
    // the deadline message on stderr is the fallback evidence
  }
  process.exit(1)
}, hardDeadlineMs)
watchdog.unref?.()

main()
  .then(() => {
    clearTimeout(watchdog)
    process.exitCode = 0
  })
  .catch((error) => {
    clearTimeout(watchdog)
    process.stderr.write(`${(error && error.stack) ? error.stack : String(error)}\n`)
    process.exitCode = 1
  })
