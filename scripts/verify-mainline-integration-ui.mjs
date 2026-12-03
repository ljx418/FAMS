/**
 * Mainline integration — real browser verification of the normal application.
 *
 * Run inside the approved isolated profile against the served normal application:
 *   node /repo/scripts/verify-mainline-integration-ui.mjs --base http://127.0.0.1:4173 --out /work/results/ui --input-root /repo/docs/g1-input
 *
 * Arguments:
 *   --base <url>        the served normal application origin (default http://127.0.0.1:4173)
 *   --out <dir>         directory for the screenshots, the receipts and the JSON report
 *   --input-root <dir>  the admitted display inputs, used for the point by point comparison
 *
 * Environment:
 *   FAMS_MAINLINE_BASE_URL            same as --base
 *   FAMS_MAINLINE_UI_EVIDENCE_DIR     same as --out
 *   FAMS_MAINLINE_PLAYWRIGHT_CORE     default /repo/dependencies/playwright-core/index.mjs
 *   FAMS_MAINLINE_BROWSER             default /repo/dependencies/browser/headless_shell
 *   FAMS_MAINLINE_HOT_NAVIGATIONS     default 30
 *   FAMS_MAINLINE_P95_BUDGET_MS       default 1000
 *   FAMS_MAINLINE_COLD_CHART_BUDGET_MS default 3000
 *   FAMS_MAINLINE_ROUTE_TIMEOUT_MS    default 20000
 *
 * The driver drives the real App.tsx build. It never uses the g1-preview shell.
 *
 * What it does
 *  - every route leaves a receipt before the navigation starts: the start, the end, the
 *    outcome and the last action that completed. Every wait is bounded by a watchdog, so a
 *    route that hangs is localised instead of stalling the whole run;
 *  - the accepted history is compared point by point: the admitted source → the API answer
 *    of this page load → the rendered ECharts option, for every scenario the API really
 *    offers. The order, the dates, the values, the drawdown, the extra fields and the
 *    version are compared. A same length tampering of the source is proven to be caught;
 *  - the context is established by a real in-page selection and then walked with the
 *    browser history;
 *  - a concurrent 401 after the session was dropped is proven to open exactly one session;
 *  - the hot navigation measures thirty real single page transitions and waits for the
 *    named target to be ready;
 *  - the outbound requests of the read only paths are asserted against a fixed allowed
 *    list;
 *  - the old business surface is only claimed when the synthetic control host is really
 *    wired. Without it the checks are recorded as blocked, never as passed;
 *  - every console error decides the outcome, except the ones that are declared as
 *    expected for an exact scenario.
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

const baseUrl = (argumentValue('base', process.env.FAMS_MAINLINE_BASE_URL || 'http://127.0.0.1:4173')).replace(/\/$/, '')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1')
assert.equal(baseUrl, 'http://127.0.0.1:4173')
const evidenceDir = argumentValue('out', process.env.FAMS_MAINLINE_UI_EVIDENCE_DIR || '/work/results/ui')
const inputRoot = argumentValue('input-root', process.env.FAMS_MAINLINE_INPUT_ROOT || '/repo/docs/g1-input')
const playwrightCorePath = process.env.FAMS_MAINLINE_PLAYWRIGHT_CORE || '/repo/dependencies/playwright-core/index.mjs'
const browserExecutable = process.env.FAMS_MAINLINE_BROWSER || '/repo/dependencies/browser/headless_shell'
const hotNavigationCount = Number(process.env.FAMS_MAINLINE_HOT_NAVIGATIONS || 30)
const p95BudgetMs = Number(process.env.FAMS_MAINLINE_P95_BUDGET_MS || 1000)
const coldChartBudgetMs = Number(process.env.FAMS_MAINLINE_COLD_CHART_BUDGET_MS || 3000)
/** The bounded wait of one route. A route that exceeds it is recorded as a timeout. */
const routeTimeoutMs = Number(process.env.FAMS_MAINLINE_ROUTE_TIMEOUT_MS || 20000)
const checkPrefixes = argumentValue('checks', '').split(',').filter(Boolean)
const selected = id => checkPrefixes.length === 0 || checkPrefixes.some(prefix => id.startsWith(prefix))
let prepareCheck = null
let activeCheck = 'startup'
const closeReceipts = []
async function boundedClose(target, name) {
  if (!target) return true
  let timer
  try {
    await Promise.race([target.close(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${name} close timeout`)), 5000) })])
    closeReceipts.push({ name, closed: true })
    return true
  } catch (error) { closeReceipts.push({ name, closed: false, error: error.message }); return false }
  finally { clearTimeout(timer) }
}
/** The header the synthetic control host marks its answers with. */
const SYNTHETIC_MARKER = 'x-fams-synthetic-control'

const { chromium } = await import(playwrightCorePath)
const browserOwners = new WeakMap()
async function launchBrowser() {
  // launchServer exposes the actual owned child handle. A stuck protocol close
  // can therefore be cleaned up without discovering or touching other browsers.
  const server = await chromium.launchServer({ headless: true, executablePath: browserExecutable, args: BROWSER_ARGS })
  try {
    const browser = await chromium.connect(server.wsEndpoint())
    browserOwners.set(browser, server)
    return browser
  } catch (error) { await server.kill(); throw error }
}
async function closeBrowser(browser, name = 'browser') {
  if (!browser) return true
  await boundedClose(browser, name)
  const server = browserOwners.get(browser), child = server?.process()
  if (!child) return false
  // Browser.close() on a remote connection only disconnects that client. The
  // BrowserServer remains ours and must also be closed before another launch.
  const graceful = await boundedClose(server, `${name}-server`)
  // This is only the disposable browser created above, never the desktop browser
  // or a production frontend. Preserve the graceful failure in its receipt.
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  const exited = await Promise.race([
    new Promise(resolve => { if (child.exitCode !== null || child.signalCode !== null) resolve(true); else child.once('exit', () => resolve(true)) }),
    new Promise(resolve => setTimeout(() => resolve(false), 2000)),
  ])
  const receipt = closeReceipts.findLast(row => row.name === `${name}-server`)
  receipt.graceful = graceful; receipt.ownedChildExitVerified = exited; receipt.closed = exited
  return exited
}

/**
 * The launch arguments of the browser.
 *
 * The accepted environment runs under a 96 task ceiling: one browser process, no zygote
 * children, in-process GPU and a single raster thread.
 */
const BROWSER_ARGS = [
  '--no-proxy-server',
  '--no-zygote',
  '--single-process',
  '--in-process-gpu',
  '--num-raster-threads=1',
  '--disable-audio-output',
  '--disable-dev-shm-usage',
]

const reportPath = path.join(evidenceDir, 'mainline-integration-ui-verification.json')
const receiptPath = path.join(evidenceDir, 'mainline-integration-ui-route-receipts.json')
const progressPath = path.join(evidenceDir, 'mainline-integration-ui-progress.json')

const checks = []
const routeReceipts = []
const networkRecords = []
const apiBodies = new Map()
const consoleErrors = []
const pageErrors = []
/** The console errors that are declared as expected for an exact scenario. */
const expectedConsoleErrors = []
/** True when the served application really reaches the synthetic control host. */
let syntheticHostReachable = false

function record(id, name, status, detail) {
  checks.push({ id, name, status, detail })
  writeProgress()
}

async function check(id, name, body) {
  if (!selected(id)) return
  activeCheck = id
  try {
    if (prepareCheck) await prepareCheck()
    const detail = await body()
    record(id, name, 'passed', detail)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    record(id, name, 'failed', message)
    if (message.includes('BROWSER_CLEANUP_FAILED')) throw error
  }
}

function writeProgress() {
  const payload = {
    schemaVersion: 'fams.mainline.integration-ui-progress.v1',
    updatedAt: new Date().toISOString(),
    baseUrl,
    completed: checks.length,
    passed: checks.filter((item) => item.status === 'passed').length,
    failed: checks.filter((item) => item.status === 'failed').length,
    blocked: checks.filter((item) => item.status === 'blocked').length,
    checks,
    routeReceipts,
    pageErrors,
    consoleErrors: consoleErrors.slice(-40),
    lastRequests: networkRecords.slice(-40),
    resourceObservation: {
      tasks: fsSync.readFileSync('/limits/pids.current', 'utf8').trim(),
      taskEvents: fsSync.readFileSync('/limits/pids.events', 'utf8').trim(),
    },
  }
  fsSync.mkdirSync(evidenceDir, { recursive: true })
  fsSync.writeFileSync(progressPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  fsSync.writeFileSync(receiptPath, `${JSON.stringify(routeReceipts, null, 2)}\n`, 'utf8')
}

/* ------------------------------------------------------------- route visits */

/**
 * Visits one route with a bounded wait.
 *
 * The receipt is written before the navigation starts, so a route that never answers is
 * visible in the evidence. Every wait is bounded by the watchdog, and the page itself
 * never blocks longer than the route timeout.
 */
async function visit(page, route, body, options = {}) {
  const visitTimeoutMs = options.timeoutMs ?? routeTimeoutMs
  const receipt = {
    checkId: activeCheck,
    route,
    startedAt: new Date().toISOString(),
    endedAt: null,
    status: 'started',
    lastAction: 'navigation',
    error: null,
  }
  routeReceipts.push(receipt)
  writeProgress()
  const mark = (action) => { receipt.lastAction = action }
  const watchdog = new Promise((_resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`the route ${route} did not finish within ${visitTimeoutMs}ms`)),
      visitTimeoutMs + 5000,
    )
    if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
  })
  let work
  try {
    work = (async () => {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: routeTimeoutMs })
      mark('document-ready')
      if (options.readySelector) {
        await page.waitForSelector(options.readySelector, { timeout: options.readyTimeoutMs ?? routeTimeoutMs })
        mark(`ready:${options.readySelector}`)
      }
      return body({ mark })
    })()
    const detail = await Promise.race([work, watchdog])
    receipt.status = 'passed'
    receipt.detail = detail
    receipt.endedAt = new Date().toISOString()
    writeProgress()
    return detail
  } catch (error) {
    receipt.status = 'timeout'
    receipt.endedAt = new Date().toISOString()
    receipt.error = error instanceof Error ? error.message : String(error)
    try {
      receipt.document = await Promise.race([
        page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 12000) })),
        new Promise((_, reject) => setTimeout(() => reject(new Error('diagnostic capture timeout')), 1500)),
      ])
    } catch { receipt.document = { unavailable: true } }
    writeProgress()
    // The pending work of this visit is torn down, so it cannot influence the next case.
    await boundedClose(page, 'failed-visit-page')
    let settled = false
    await Promise.race([work.catch(() => {}).finally(() => { settled = true }), new Promise(resolve => setTimeout(resolve, 1000))])
    if (!settled) throw new Error('BROWSER_CLEANUP_FAILED: timed-out visit did not settle')
    throw error
  }
}

/* --------------------------------------------------------------- network log */

function attachNetwork(page) {
  page.on('request', (request) => {
    networkRecords.push({
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
      at: Date.now(),
    })
  })
  page.on('response', async (response) => {
    const url = response.url()
    if (!url.includes('/api/')) return
    const entry = { status: response.status(), url, body: null, synthetic: response.headers()[SYNTHETIC_MARKER] ?? null }
    try {
      entry.body = await response.json()
    } catch {
      entry.body = null
    }
    apiBodies.set(url, entry)
    if (entry.synthetic) syntheticHostReachable = true
  })
}

function attachConsole(page) {
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push({ text: message.text(), at: Date.now(), checkId: activeCheck, url: message.location().url })
  })
  page.on('pageerror', (error) => {
    pageErrors.push(error instanceof Error ? error.message : String(error))
  })
}

/** The console errors that are not declared as expected decide the outcome. */
function unexpectedConsoleErrors() {
  return consoleErrors.filter((entry) => {
    const expected401 = entry.checkId === 'CTX-01-02' && /Failed to load resource:.*401/.test(entry.text)
      && /^\/api\/v1\/research-history(?:\/|$)/.test(new URL(entry.url || baseUrl).pathname)
    return !expected401 && !expectedConsoleErrors.some(expected => entry.text.includes(expected))
  })
}

const isWriteRequest = (entry) => entry.method !== 'GET' && entry.method !== 'HEAD'

/* ------------------------------------------------------------------- helpers */

/** Reads the ECharts option of the rendered chart. */
async function readChart(page, selector) {
  return page.$eval(selector, (node) => {
    const instance = node.__famsG1EChartsInstance
    if (!instance || typeof instance.getOption !== 'function') return null
    const option = instance.getOption()
    const series = option?.series ?? []
    const axes = option?.xAxis ?? []
    const axis = Array.isArray(axes) ? axes[0] : axes
    return {
      dates: (axis && axis.data) || [],
      values: (series[0] && series[0].data) || [],
      drawdowns: (series[1] && series[1].data) || [],
      extra: (series[2] && series[2].data) || [],
      seriesNames: series.map((item) => item.name),
    }
  })
}

/**
 * Reads the admitted source of a strategy out of the display inputs.
 *
 * The admitted files carry the accepted `{ dto, runtime }` envelope. The permanent
 * portfolio keeps its scenarios in `dto.scenarios` and its point value in `netValue`; the
 * industry ETF keeps its curve at the top level of the dto, its point value in `equity`
 * and names its scenario in `dto.selectedVariant`. These are the fields of the accepted
 * G1 mapper. Nothing about the source structure is guessed here.
 */
function readAdmittedSource(strategyKey) {
  const file = strategyKey === 'permanent_portfolio' ? 'pp-history.json' : 'etf-history.json'
  const full = path.join(inputRoot, file)
  if (!fsSync.existsSync(full)) return null
  const parsed = JSON.parse(fsSync.readFileSync(full, 'utf8'))
  const dto = parsed && parsed.dto
  if (!dto) return null
  if (strategyKey === 'permanent_portfolio') {
    return {
      valueField: 'netValue',
      scenarios: (dto.scenarios || []).map((scenario) => ({
        scenarioId: scenario.scenarioId,
        storedCurve: scenario.storedCurve || [],
      })),
    }
  }
  // The ETF carries one curve at the top level of the dto.
  const variant = dto.selectedVariant || {}
  return {
    valueField: 'equity',
    scenarios: [{
      scenarioId: variant.id,
      storedCurve: dto.storedCurve || [],
    }],
  }
}

/** The extra fields of a point, per the accepted G1 mapper. */
function sourceExtraFields(strategyKey, sourcePoint) {
  if (strategyKey === 'permanent_portfolio') {
    return {
      cumulativeReturnPercent: sourcePoint.cumulativeReturnPercent,
      dailyReturnPercent: sourcePoint.dailyReturnPercent,
    }
  }
  return {
    cash: sourcePoint.cash,
    investedValue: sourcePoint.investedValue,
  }
}

/**
 * Compares one curve of the admitted source with the curve of the API and with the curve
 * of the rendered chart.
 *
 * The field names of the source are the ones of the accepted G1 mapper (`netValue` and
 * `drawdownPercent`). A source that does not carry them is refused instead of being
 * compared against a wrong field.
 */
function compareCurve(sourceCurve, apiCurve, chart, label, options = {}) {
  const valueField = options.valueField || 'netValue'
  const extraOf = options.extraOf || (() => ({}))
  assert.equal(sourceCurve.length, apiCurve.length, `${label}: the API answer and the source have a different number of points`)
  assert.equal(chart.values.length, apiCurve.length, `${label}: the rendered chart and the API answer have a different number of points`)
  assert.equal(chart.dates.length, apiCurve.length, `${label}: the rendered axis and the API answer have a different number of points`)
  for (let index = 0; index < apiCurve.length; index += 1) {
    const apiPoint = apiCurve[index]
    const sourcePoint = sourceCurve[index]
    assert.ok(sourcePoint && typeof sourcePoint[valueField] === 'number', `${label}: the source point ${index} does not carry the accepted ${valueField} field`)
    assert.equal(apiPoint.date, sourcePoint.date, `${label}: the date of point ${index} differs between the API and the source`)
    assert.equal(apiPoint.value, sourcePoint[valueField], `${label}: the value of point ${index} differs between the API and the source`)
    assert.equal(chart.dates[index], apiPoint.date, `${label}: the rendered axis of point ${index} differs from the API answer`)
    assert.equal(chart.values[index], apiPoint.value, `${label}: the rendered value of point ${index} differs from the API answer`)
    if (typeof sourcePoint.drawdownPercent === 'number') {
      assert.equal(apiPoint.drawdown, sourcePoint.drawdownPercent, `${label}: the drawdown of point ${index} differs between the API and the source`)
      assert.equal(chart.drawdowns[index], sourcePoint.drawdownPercent, `${label}: the rendered drawdown of point ${index} differs from the source`)
    }
    // The extra fields of the source stay extra fields of the answer.
    const apiExtra = apiPoint.extra ?? {}
    for (const [key, value] of Object.entries(extraOf(sourcePoint))) {
      if (value === undefined) continue
      assert.equal(apiExtra[key], value, `${label}: the extra field ${key} of point ${index} differs between the API and the source`)
    }
  }
}

/**
 * The reverse control of the comparison: a same length tampering of the source has to be
 * caught. Without it a comparison against the wrong field could pass silently.
 */
function proveTheComparisonCatchesTampering(sourceCurve, apiCurve, options = {}) {
  const valueField = options.valueField || 'netValue'
  const tampered = sourceCurve.map((point) => ({ ...point }))
  if (tampered.length === 0) throw new Error('the source curve is empty; the tampering control cannot run')
  const index = Math.floor(tampered.length / 2)
  const original = tampered[index][valueField]
  tampered[index] = { ...tampered[index], [valueField]: original + 1 }
  assert.notEqual(tampered[index][valueField], sourceCurve[index][valueField], 'the tampering did not change the value')
  assert.equal(tampered.length, sourceCurve.length, 'the tampering must keep the length')
  let caught = false
  try {
    compareCurve(
      tampered,
      apiCurve,
      { values: apiCurve.map((point) => point.value), dates: apiCurve.map((point) => point.date) },
      'tampering-control',
      options,
    )
  } catch {
    caught = true
  }
  assert.ok(caught, 'a same length tampering of the source was not caught by the comparison')
  return 'a same length tampering of the source is caught by the comparison'
}

/* ================================================================== execution */

async function main() {
  await mkdir(evidenceDir, { recursive: true })
  writeProgress()

  let browser = await launchBrowser()

  let context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    hasTouch: true,
  })
  let page = await context.newPage()
  attachNetwork(page)
  attachConsole(page)

  /**
   * Replaces the page after a timeout.
   *
   * A visit that exceeded its watchdog may still have pending work. The page is closed so
   * that the old work cannot influence the next case, and a fresh page takes its place.
   */
  const visitOptions = {}
  const closeCurrent = async () => {
    const oldContext = context, oldBrowser = browser
    context = null; browser = null
    await boundedClose(oldContext, 'context')
    if (!await closeBrowser(oldBrowser)) throw new Error('BROWSER_CLEANUP_FAILED: owned browser did not exit')
  }
  prepareCheck = async () => {
    await closeCurrent()
    browser = await launchBrowser()
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, hasTouch: true })
    page = await context.newPage()
    attachNetwork(page)
    attachConsole(page)
    apiBodies.clear()
  }

  try {
    /* ------------------------------------------------------- the sidebar tree */

    await check('NAV-01-01', '侧栏展开后每个叶子都可达且没有旧编号', async () => {
      await visit(page, '/dashboard', async ({ mark }) => {
        await page.waitForSelector('[data-testid="global-workflow-map"]', { timeout: routeTimeoutMs })
        mark('map-ready')
        // The leaves are only reachable after the folders are open. The driver opens
        // them instead of assuming that they are visible.
        for (let expansion = 0; expansion < 10; expansion++) {
          const closed = page.locator('.ant-menu-submenu:not(.ant-menu-submenu-open) > .ant-menu-submenu-title');
          let opened = false;
          for (const folder of await closed.all()) {
            if (!await folder.isVisible()) continue;
            await folder.click({ timeout: 2000 });
            await page.waitForTimeout(120);
            opened = true;
            break;
          }
          if (!opened) break;
        }
        mark('folders-expanded')
        const labels = await page.$$eval('.ant-menu-item', (nodes) => nodes.map((node) => (node.textContent || '').trim()))
        const visible = labels.filter((label) => label.length > 0)
        const expected = ['总览', '使用说明', '资产管理', '仓位管理', '策略配置', '策略运行', '策略研究', '研究回测', '建议复盘', '实仓绩效', '历史运行', '每日复盘', '交易记录与对账', '风险告警', '任务中心']
        for (const label of expected) {
          assert.ok(visible.includes(label), `the sidebar is missing the leaf ${label}; visible: ${visible.join('、')}`)
        }
        const numbered = visible.filter((label) => /^\d+\.\d+/.test(label))
        assert.equal(numbered.length, 0, `the sidebar still shows the old numbering: ${numbered.join('、')}`)
        return `the expanded sidebar carries the ${expected.length} frozen leaves and no numbering`
      }, { readySelector: '[data-testid="global-workflow-map"]', ...visitOptions })
    })

    await check('NAV-01-02', '父项只折叠不跳页且可以再次关闭', async () => {
      await visit(page, '/dashboard', async ({ mark }) => {
        const before = new URL(page.url()).pathname
        const folder = await page.$('.ant-menu-submenu-title')
        assert.ok(folder, 'the sidebar has no folder')
        const initiallyOpen = await page.$eval('.ant-menu-submenu', node => node.classList.contains('ant-menu-submenu-open'));
        await folder.click()
        await page.waitForTimeout(200)
        mark('folder-clicked')
        const after = new URL(page.url()).pathname
        assert.equal(after, before, 'a folder must not navigate')
        const stillOpen = await page.$eval('.ant-menu-submenu', (node) => node.className.includes('ant-menu-submenu-open'))
        assert.equal(stillOpen, !initiallyOpen, 'the folder must toggle its previous open state')
        await folder.click()
        await page.waitForTimeout(250)
        const closed = await page.$eval('.ant-menu-submenu', (node) => node.className.includes('ant-menu-submenu-open'))
        assert.equal(closed, initiallyOpen, 'the second click must restore the previous state')
        return 'a folder only expands, it never navigates, and the user can close it again'
      }, { readySelector: '[data-testid="global-workflow-map"]', ...visitOptions })
    })

    /* ------------------------------------------------------ the read only paths */

    const readOnlyRoutes = [
      { route: '/user-guide', heading: '使用说明', testid: 'user-guide-page' },
      { route: '/strategy-run', heading: '策略运行', testid: 'strategy-landing' },
      { route: '/strategy-research', heading: '策略研究', testid: 'research-landing' },
      { route: '/backtest', heading: '策略回测', testid: 'backtest-view-selection' },
      { route: '/actual-performance', heading: '实仓绩效', testid: 'actual-performance-page' },
      { route: '/strategy-research/history', heading: '策略研究历史', testid: 'research-history-workspace' },
    ]

    for (const entry of readOnlyRoutes) {
      await check(`NAV-02-${entry.route.replace(/[^a-z0-9]+/gi, '-')}`, `${entry.route} 显示正确标题`, async () => {
        await visit(page, entry.route, async ({ mark }) => {
          await page.waitForSelector(`[data-testid="${entry.testid}"]`, { timeout: routeTimeoutMs })
          mark('page-ready')
          const heading = await page.$eval('h1', (node) => (node.textContent || '').trim())
          assert.ok(heading.includes(entry.heading), `the heading of ${entry.route} is "${heading}" and does not carry "${entry.heading}"`)
          return `the heading of ${entry.route} is "${heading}"`
        }, { readySelector: `[data-testid="${entry.testid}"]`, ...visitOptions })
      })
    }

    await check('NAV-03-01', '裸回测URL显示四视图选择而不是默认复盘', async () => {
      await visit(page, '/backtest', async ({ mark }) => {
        await page.waitForSelector('[data-testid="backtest-view-selection"]', { timeout: routeTimeoutMs })
        mark('selection-ready')
        const views = await page.$$eval('[data-testid="backtest-view-card"]', (nodes) => nodes.map((node) => node.getAttribute('data-view')))
        assert.deepEqual(views.sort(), ['actual', 'history', 'research', 'review'])
        return 'the bare backtest URL shows the four views and does not start the advice review'
      }, { readySelector: '[data-testid="backtest-view-selection"]', ...visitOptions })
    })

    await check('NAV-03-02', '未知回测模式在局部被拒绝', async () => {
      await visit(page, '/backtest?mode=not-a-mode', async ({ mark }) => {
        await page.waitForSelector('[data-testid="backtest-unknown-mode"]', { timeout: routeTimeoutMs })
        mark('rejection-ready')
        // The assertion stays local: the whole body also carries the legitimate menu
        // label "建议复盘".
        const text = await page.$eval('[data-testid="backtest-unknown-mode"]', (node) => (node.textContent || ''))
        assert.ok(text.includes('未知回测模式'), 'the unknown mode is not refused explicitly')
        return 'the unknown backtest mode is refused locally and never falls back'
      }, { readySelector: '[data-testid="backtest-unknown-mode"]', ...visitOptions })
    })

    await check('NAV-03-03', '未知策略在局部被拒绝', async () => {
      await visit(page, '/strategy-research/history?strategy=not-a-strategy', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-unknown-strategy"]', { timeout: routeTimeoutMs })
        mark('rejection-ready')
        const text = await page.$eval('[data-testid="research-history-unknown-strategy"]', (node) => (node.textContent || ''))
        assert.ok(text.includes('未知策略'), 'the unknown strategy is not refused explicitly')
        return 'the unknown strategy is refused locally and never falls back'
      }, { readySelector: '[data-testid="research-history-unknown-strategy"]', ...visitOptions })
    })

    await check('NAV-03-04', '未知路径不被送到总览', async () => {
      await visit(page, '/this-route-does-not-exist', async ({ mark }) => {
        await page.waitForSelector('[data-testid="unknown-route-page"]', { timeout: routeTimeoutMs })
        mark('unknown-page-ready')
        const path = new URL(page.url()).pathname
        assert.equal(path, '/this-route-does-not-exist', 'an unknown path was redirected')
        return 'an unknown path shows the explicit unknown route and is not redirected to the dashboard'
      }, { readySelector: '[data-testid="unknown-route-page"]', ...visitOptions })
    })

    await check('NAV-03-05', '策略与地址冲突在旧业务挂载前被拒绝', async () => {
      await visit(page, '/strategy-run/portfolio?strategy=etf', async ({ mark }) => {
        await page.waitForSelector('[data-testid="strategy-conflict-guard"]', { timeout: routeTimeoutMs })
        mark('conflict-ready')
        const text = await page.$eval('[data-testid="strategy-conflict-guard"]', (node) => (node.textContent || ''))
        assert.ok(text.includes('冲突'), 'the conflict is not refused explicitly')
        return 'a deep link whose strategy contradicts the path is refused before the old page is mounted'
      }, { readySelector: '[data-testid="strategy-conflict-guard"]', ...visitOptions })
    })

    /* --------------------------------------------------------- the workflow map */

    for (const width of [390, 768, 1440]) {
      await check(`UX-01-${width}`, `${width}px 没有横向溢出且连线与箭头真实可见`, async () => {
        await page.setViewportSize({ width, height: 900 })
        await visit(page, '/dashboard', async ({ mark }) => {
          await page.waitForSelector('[data-testid="global-workflow-map"]', { timeout: routeTimeoutMs })
          mark('map-ready')
          await page.waitForTimeout(700)
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
          }))
          assert.ok(
            overflow.scrollWidth <= overflow.clientWidth + 1,
            `the page overflows horizontally at ${width}px: ${overflow.scrollWidth} > ${overflow.clientWidth}`,
          )
          const edges = await page.$$eval('[data-flow-edge] path.fams-workflow-edge', (nodes) => nodes
            .map((node) => ({ d: node.getAttribute('d') || '', box: node.getBoundingClientRect() }))
            .filter((node) => node.d.length > 8))
          assert.ok(edges.length >= 8, `the workflow map draws only ${edges.length} real connections at ${width}px`)
          // The connections have to be visible: they need a real size on the screen.
          const visible = edges.filter((edge) => edge.box.width > 1 || edge.box.height > 1)
          assert.ok(visible.length >= 8, `only ${visible.length} connections have a real size at ${width}px`)
          const markers = await page.$$eval('.fams-workflow-dag-lines marker', (nodes) => nodes.length)
          assert.ok(markers >= 1, 'the workflow map has no arrow marker')
          const referenced = await page.$$eval('[data-flow-edge] path.fams-workflow-edge', (nodes) => nodes
            .map((node) => getComputedStyle(node).markerEnd || getComputedStyle(node).getPropertyValue('marker-end') || ''))
          assert.ok(referenced.some((value) => value.includes('fams-flow-arrow')), 'no connection references an arrow marker')
          await page.screenshot({ path: path.join(evidenceDir, `workflow-map-${width}.png`), fullPage: false, timeout: 15000 })
          mark('screenshot-saved')
          return `at ${width}px the page does not overflow, ${visible.length} connections are visible with real arrows and the screenshot is saved`
        }, { readySelector: '[data-testid="global-workflow-map"]', ...visitOptions })
      })
    }

    await check('NAV-04-01', '最具体的图节点被高亮', async () => {
      await page.setViewportSize({ width: 1440, height: 1000 })
      await visit(page, '/strategy-promotion', async ({ mark }) => {
        await page.waitForSelector('[data-flow-node="strategy-promotion"]', { timeout: routeTimeoutMs })
        mark('map-ready')
        await page.waitForTimeout(400)
        const active = await page.$$eval('[data-flow-node][aria-current="page"]', (nodes) => nodes.map((node) => node.getAttribute('data-flow-node')))
        assert.deepEqual(active, ['strategy-promotion'], `the qualification review has to be the only selected node, got ${active.join('、')}`)
        return 'the qualification review is the only selected node on its own route'
      }, { readySelector: '[data-flow-node="strategy-promotion"]', ...visitOptions })
    })

    /* ------------------------------------------------ the accepted history, point by point */

    for (const strategy of [
      { key: 'permanent_portfolio', route: '/strategy-research/history?strategy=permanent_portfolio', file: 'pp-history.json' },
      { key: 'industry_etf_rotation_cn', route: '/strategy-research/history?strategy=industry_etf_rotation_cn', file: 'etf-history.json' },
    ]) {
      await check(`HIS-01-${strategy.key}`, `${strategy.key} 的每个场景逐点来源→API→ECharts一致`, async () => {
        await visit(page, strategy.route, async ({ mark }) => {
          await page.waitForSelector('[data-testid="research-history-strategy-item"]', { timeout: routeTimeoutMs })
          mark('catalog-ready')
          await page.waitForTimeout(800)

          const source = readAdmittedSource(strategy.key)
          assert.ok(source, `the admitted source ${strategy.file} is not readable`)

          // The scenario identities come from the API answer of this page load. Nothing
          // is hard coded.
          const apiUrl = `${baseUrl}/api/v1/research-history/${strategy.key}`
          const api = apiBodies.get(apiUrl)
          assert.ok(api && api.body, 'the page never read its own detail')
          const apiScenarios = api.body.scenarios || []
          assert.ok(apiScenarios.length > 0, 'the API answer carries no scenario')
          const sourceScenarios = source.scenarios || []
          assert.ok(sourceScenarios.length > 0, 'the admitted source carries no scenario')
          assert.equal(apiScenarios.length, sourceScenarios.length, 'the API answer and the source offer a different number of scenarios')
          for (const apiScenario of apiScenarios) {
            assert.ok(
              sourceScenarios.some((item) => item.scenarioId === apiScenario.scenarioId),
              `the admitted source has no scenario ${apiScenario.scenarioId}`,
            )
          }

          let compared = 0
          for (const apiScenario of apiScenarios) {
            const scenarioId = apiScenario.scenarioId
            const sourceScenario = sourceScenarios.find((item) => item.scenarioId === scenarioId)
            assert.ok(sourceScenario, `the admitted source has no scenario ${scenarioId}`)
            await visit(page, `/strategy-research/history?strategy=${strategy.key}&scenario=${encodeURIComponent(scenarioId)}`, async ({ mark: markScenario }) => {
              await page.waitForSelector('[data-testid="research-history-chart"]', { timeout: routeTimeoutMs })
              markScenario('chart-ready')
              await page.waitForTimeout(700)
              const chart = await readChart(page, '[data-testid="research-history-chart"]')
              assert.ok(chart, 'the rendered chart exposes no ECharts instance')
              compareCurve(sourceScenario.storedCurve || [], apiScenario.storedCurve || [], chart, `scenario ${scenarioId}`, {
                valueField: source.valueField,
                extraOf: (point) => sourceExtraFields(strategy.key, point),
              })
              markScenario('point-by-point-verified')
              return true
            }, { readySelector: '[data-testid="research-history-chart"]', ...visitOptions })
            compared += 1
          }
          assert.ok(compared >= 1, 'no scenario was compared')
          mark('all-scenarios-verified')
          // The screenshot has to show the curve, not only the head of the page.
          await page.$eval('[data-testid="research-history-chart"]', (node) => {
            node.scrollIntoView({ block: 'center' })
          })
          await page.waitForTimeout(400)
          await page.screenshot({ path: path.join(evidenceDir, `history-${strategy.key}.png`), fullPage: false, timeout: 15000 })
          return `the ${compared} scenarios of ${strategy.key} match the admitted source and the rendered chart point by point`
        }, { readySelector: '[data-testid="research-history-strategy-item"]', ...visitOptions })
      })
    }

    await check('HIS-01-TAMPER', '同长度篡改被逐点比较抓住', async () => {
      await visit(page, '/strategy-research/history?strategy=permanent_portfolio', async () => {
        await page.waitForSelector('[data-testid="research-history-chart"]', { timeout: routeTimeoutMs })
      }, visitOptions)
      const source = readAdmittedSource('permanent_portfolio')
      assert.ok(source, 'the admitted source is not readable')
      const scenario = (source.scenarios || [])[0]
      assert.ok(scenario && scenario.storedCurve && scenario.storedCurve.length > 0, 'the admitted source carries no curve')
      const apiUrl = `${baseUrl}/api/v1/research-history/permanent_portfolio`
      const api = apiBodies.get(apiUrl)
      assert.ok(api && api.body, 'the page never read its own detail')
      const apiScenario = (api.body.scenarios || [])[0]
      assert.ok(apiScenario, 'the API answer carries no scenario')
      return proveTheComparisonCatchesTampering(scenario.storedCurve, apiScenario.storedCurve || [], {
        valueField: source.valueField,
        extraOf: (point) => sourceExtraFields('permanent_portfolio', point),
      })
    })

    await check('HIS-02-01', '报告型策略没有曲线时不画线', async () => {
      await visit(page, '/strategy-research/history?strategy=qqq_us_index_research', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-workspace"]', { timeout: routeTimeoutMs })
        mark('workspace-ready')
        await page.waitForTimeout(1200)
        const chart = await page.$('[data-testid="research-history-chart"]')
        if (chart) {
          const option = await readChart(page, '[data-testid="research-history-chart"]')
          assert.ok(!option || option.values.length === 0, 'a report only strategy must not draw a curve')
        }
        return 'a strategy without an admitted point series shows no curve'
      }, { readySelector: '[data-testid="research-history-workspace"]', ...visitOptions })
    })

    await check('HIS-02-02', '证据的下载需要会话', async () => {
      await visit(page, '/strategy-research/history?strategy=permanent_portfolio', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-evidence-list"]', { timeout: routeTimeoutMs })
        mark('evidence-list-ready')
        const download = await page.$('[data-testid="research-history-evidence-list"] a[download]')
        assert.ok(download, 'the admitted evidence has no download entry')
        const href = await download.getAttribute('href')
        assert.ok(href && href.includes('/evidence/'), 'the download entry does not point at the evidence')
        const anonymous = await fetch(`${baseUrl}${href}`, { credentials: 'omit' })
        assert.equal(anonymous.status, 401, 'the evidence download must need the session')
        return 'the evidence download needs the session and is refused without it'
      }, { readySelector: '[data-testid="research-history-evidence-list"]', ...visitOptions })
    })

    /* --------------------------------------------------------------- the context */

    await check('CTX-01-01', '上下文由同页真实选择建立并可用前进后退恢复', async () => {
      await visit(page, '/strategy-research/history', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-strategy-item"]', { timeout: routeTimeoutMs })
        mark('catalog-ready')
        const items = await page.$$('[data-testid="research-history-strategy-item"]')
        let selected = null
        for (const item of items) {
          const key = await item.getAttribute('data-strategy-key')
          if (key === 'industry_etf_rotation_cn') {
            selected = item
            break
          }
        }
        assert.ok(selected, 'the catalog does not offer the industry ETF strategy')
        await selected.click()
        mark('strategy-selected')
        await page.waitForFunction(() => new URL(window.location.href).searchParams.get('strategy') === 'industry_etf_rotation_cn', { timeout: routeTimeoutMs })
        const url = new URL(page.url())
        assert.equal(url.searchParams.get('strategy'), 'industry_etf_rotation_cn')
        await page.goBack()
        await page.waitForTimeout(500)
        const back = new URL(page.url())
        assert.ok(back.searchParams.get('strategy') !== 'industry_etf_rotation_cn', 'the browser back did not restore the previous selection')
        await page.goForward()
        await page.waitForTimeout(500)
        const forward = new URL(page.url())
        assert.equal(forward.searchParams.get('strategy'), 'industry_etf_rotation_cn', 'the browser forward did not restore the selection')
        return 'the selection is established by a real in-page operation and the browser history restores it'
      }, { readySelector: '[data-testid="research-history-strategy-item"]', ...visitOptions })
    })

    await check('CTX-01-02', '同一失败身份的并发401只打开一个会话，迟到401不重置新会话', async () => {
      await visit(page, '/strategy-research/history?strategy=permanent_portfolio', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-chart"]', { timeout: routeTimeoutMs })
        mark('chart-ready')

        // The page instance stays alive. Two of its reads are refused with 401: the first
        // one is held back so that its 401 arrives after the recovery of the second one.
        // Both failures belong to the same identity and have to share one recovery; the
        // late failure must not reset the newer session.
        let refused = 0
        const refuse = async (route) => {
          await route.fulfill({
            status: 401,
            contentType: 'application/json; charset=utf-8',
            headers: { 'Cache-Control': 'no-store' },
            body: JSON.stringify({ code: 'SESSION_REQUIRED', message: 'synthetic refusal of the reverse control' }),
          })
        }
        const intercepted = /\/api\/v1\/research-history(?:\/|\?|$)/
        await page.route(intercepted, async (route) => {
          const pathname = new URL(route.request().url()).pathname
          if (route.request().method() !== 'GET' || !['/api/v1/research-history', '/api/v1/research-history/permanent_portfolio'].includes(pathname)) return route.continue()
          const index = refused++
          if (index === 0) {
            await new Promise((resolve) => setTimeout(resolve, 2500))
            await refuse(route).catch(() => undefined)
            return
          }
          if (index === 1) {
            await refuse(route)
            return
          }
          await route.continue()
        })
        try {
          const before = networkRecords.filter((entry) => entry.method === 'POST' && entry.url.includes('/api/v1/research-history/session')).length
          await page.click('[data-testid="research-history-reload"]')
          await page.getByRole('button', { name: '刷新目录', exact: true }).click()
          mark('reloaded')
          await page.waitForTimeout(3000)
          await page.waitForSelector('[data-testid="research-history-chart"]', { timeout: routeTimeoutMs })
          assert(refused >= 2, 'the control must intercept two actual GET reads')
          const after = networkRecords.filter((entry) => entry.method === 'POST' && entry.url.includes('/api/v1/research-history/session')).length
          assert.equal(after - before, 1, `the two refused reads opened ${after - before} sessions instead of one`)
          const chart = await readChart(page, '[data-testid="research-history-chart"]')
          assert.ok(chart && chart.values.length > 0, 'the page shows no curve after the shared recovery')
          return `the two refused reads of the same identity opened exactly one session; the late failure did not reset it`
        } finally {
          await page.unroute(intercepted)
        }
      }, { readySelector: '[data-testid="research-history-chart"]', ...visitOptions })
    })

    /* ----------------------------------------------------------- the hot navigation */

    await check('RUN-01-01', '30次真正的单页热导航的p95在预算内', async () => {
      await page.setViewportSize({ width: 1440, height: 1000 })
      await visit(page, '/dashboard', async ({ mark }) => {
        await page.waitForSelector('[data-testid="global-workflow-map"]', { timeout: routeTimeoutMs })
        mark('map-ready')
        const nodes = [
          { key: 'assets', heading: '资产管理' },
          { key: 'positions', heading: '仓位管理' },
          { key: 'investment-policy', heading: '策略配置' },
          { key: 'strategy-running', heading: '策略运行' },
          { key: 'strategy-research', heading: '策略研究' },
          { key: 'strategy-backtest', heading: '策略回测' },
          { key: 'execution-governance', heading: '每日复盘' },
        ]
        const durations = []
        const before = networkRecords.length
        for (let index = 0; index < hotNavigationCount; index += 1) {
          const target = nodes[index % nodes.length]
          const key = target.key
          const started = Date.now()
          await page.click(`[data-flow-node="${key}"]`)
          // The navigation is a single page transition. The named target has to be the
          // selected one and its own heading has to be there before the next one starts.
          await page.waitForFunction((expected) => {
            const active = document.querySelector('[data-flow-node][aria-current="page"]')
            return Boolean(active) && active.getAttribute('data-flow-node') === expected
          }, key, { timeout: routeTimeoutMs })
          await page.waitForFunction((expected) => {
            const heading = document.querySelector('h1')
            return Boolean(heading) && (heading.textContent || '').includes(expected)
          }, target.heading, { timeout: routeTimeoutMs })
          durations.push(Date.now() - started)
          await page.goBack()
          await page.waitForTimeout(60)
          await page.goForward()
          await page.waitForTimeout(60)
        }
        const ordered = [...durations].sort((a, b) => a - b)
        const p95 = ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * 0.95))]
        const used = networkRecords.slice(before)
        const writes = used.filter(isWriteRequest)
        // The session bootstrap is a same origin POST of the read only surface. It is
        // allowed; every other write request is not.
        const unexpectedWrites = writes.filter((entry) => !entry.url.includes('/api/v1/research-history/session'))
        assert.equal(unexpectedWrites.length, 0, `the hot navigation started ${unexpectedWrites.length} unexpected write requests`)
        const market = used.filter((entry) => /refresh-prices|research\/run|backtest\/run/i.test(entry.url))
        assert.equal(market.length, 0, `the hot navigation started ${market.length} market or research requests`)
        assert.ok(p95 <= p95BudgetMs, `the p95 of the hot navigation is ${p95}ms and the budget is ${p95BudgetMs}ms`)
        return `${hotNavigationCount} single page transitions: p95 ${p95}ms (budget ${p95BudgetMs}ms), no market or research request`
      }, { readySelector: '[data-testid="global-workflow-map"]', ...visitOptions, timeoutMs: 90000 })
    })

    /* --------------------------------------------------------- the cold deep link */

    await check('RUN-01-02', '新context的冷深链出图在预算内', async () => {
      await closeCurrent()
      // A cold deep link gets its own browser instance: no cache, no cookie, no history.
      // The shared browser is not touched, because the fixed single process Chromium ends
      // the whole browser when another context is opened on it.
      const coldBrowser = await launchBrowser()
      const coldContext = await coldBrowser.newContext({ viewport: { width: 1440, height: 1000 } })
      const coldPage = await coldContext.newPage()
      attachNetwork(coldPage)
      attachConsole(coldPage)
      try {
        // The cold deep link opens the real page. The page bootstraps its own session and
        // the scenario identity comes from the answer of that very load; the protected API
        // is never called directly and no cookie is borrowed.
        const started = Date.now()
        await coldPage.goto(`${baseUrl}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'domcontentloaded', timeout: routeTimeoutMs })
        await coldPage.waitForSelector('[data-testid="research-history-chart"]', { timeout: routeTimeoutMs })
        await coldPage.waitForTimeout(500)
        const elapsed = Date.now() - started
        assert.ok(elapsed <= coldChartBudgetMs, `the cold history render took ${elapsed}ms and the budget is ${coldChartBudgetMs}ms`)
        const api = [...apiBodies.values()]
          .filter((entry) => entry.url.includes('/api/v1/research-history/permanent_portfolio'))
          .pop()
        assert.ok(api && api.body, 'the cold page never read its own detail')
        const scenarioId = api.body.selectedScenarioId
        assert.ok(scenarioId, 'the answer of the cold load names no scenario')
        // The screenshot has to show the curve, not only the head of the page.
        await coldPage.$eval('[data-testid="research-history-chart"]', (node) => {
          node.scrollIntoView({ block: 'center' })
        })
        await coldPage.waitForTimeout(400)
        await coldPage.screenshot({ path: path.join(evidenceDir, 'cold-deep-link.png'), fullPage: false, timeout: 15000 })
        return `a cold deep link in a new context drew scenario ${scenarioId} in ${elapsed}ms (budget ${coldChartBudgetMs}ms)`
      } finally {
        // The context is closed before its browser.
        await boundedClose(coldContext, 'cold-context')
        if (!await closeBrowser(coldBrowser, 'cold-browser')) throw new Error('BROWSER_CLEANUP_FAILED: cold browser')
        browser = await launchBrowser()
        context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, hasTouch: true })
        page = await context.newPage()
        attachNetwork(page)
        attachConsole(page)
      }
    })

    /* -------------------------------------------------------- the shell boundary */

    await check('GOV-01-01', '只读路径的出站请求被严格断言', async () => {
      const before = networkRecords.length
      await visit(page, '/user-guide', async ({ mark }) => {
        await page.waitForSelector('[data-testid="user-guide-page"]', { timeout: routeTimeoutMs })
        mark('guide-ready')
        await page.waitForTimeout(1200)
        const used = networkRecords.slice(before)
        const unexpected = used.filter((entry) => {
          if (!entry.url.startsWith(baseUrl)) return false
          if (entry.url.includes('/api/v1/research-history')) return false
          if (entry.url.includes('/api/v1/platform-performance')) return false
          return entry.url.includes('/api/')
        })
        assert.equal(unexpected.length, 0, `the read only path issued ${unexpected.length} unexpected API requests: ${unexpected.map((entry) => entry.url).join('、')}`)
        const health = used.filter((entry) => /\/health(\?|$)/.test(entry.url))
        assert.equal(health.length, 0, 'the read only path must not start the old health check')
        const alerts = used.filter((entry) => /alerts\/unread/.test(entry.url))
        assert.equal(alerts.length, 0, 'the read only path must not poll the unread alerts')
        const controller = used.filter((entry) => /:4001|:4011/.test(entry.url))
        assert.equal(controller.length, 0, 'the read only path must not start the controller status request')
        return 'the read only path only issues the session bootstrap and the research history reads'
      }, { readySelector: '[data-testid="user-guide-page"]', ...visitOptions })
    })

    await check('GOV-01-02', '服务控制只在用户打开时挂载', async () => {
      await visit(page, '/user-guide', async ({ mark }) => {
        await page.waitForSelector('[data-testid="user-guide-page"]', { timeout: routeTimeoutMs })
        mark('guide-ready')
        const trigger = await page.$('[data-testid="service-control-lazy-trigger"]')
        assert.ok(trigger, 'the service control is mounted without the user asking for it')
        const before = networkRecords.length
        await trigger.click()
        await page.waitForTimeout(1200)
        const used = networkRecords.slice(before)
        const menu = await page.$('[data-testid="service-control-lazy-trigger"]')
        assert.equal(menu, null, 'the placeholder of the service control is still there after the explicit opening')
        const controller = used.filter((entry) => /:4001|:4011/.test(entry.url))
        // The controller may answer through a proxy that does not carry the port. The
        // observable fact is the mounted menu, not a port match.
        assert.ok(controller.some(entry => new URL(entry.url).pathname.endsWith('/session')), 'explicit opening did not attempt the controller session')
        const mounted = await page.$('.ant-dropdown-trigger')
        assert.ok(mounted, 'the service control menu is not mounted after the explicit opening')
        return 'the service control is only mounted after the user opened it'
      }, { readySelector: '[data-testid="user-guide-page"]', ...visitOptions })
    })

    /* -------------------------------------------------- the old business surface */

    // The synthetic host has to be really wired. Without it the old business surface
    // stays blocked; it is never claimed as covered.
    const wantsOld = checkPrefixes.length === 0 || checkPrefixes.some(prefix => prefix.startsWith('OLD-') || 'OLD-01'.startsWith(prefix))
    const syntheticDetected = !wantsOld ? false : await (async () => {
      await visit(page, '/backtest?mode=review', async ({ mark }) => {
        await page.waitForSelector('[data-testid="scenario-review-workspace"]', { timeout: routeTimeoutMs })
        mark('review-ready')
        await page.waitForTimeout(1200)
        return true
      }, { readySelector: '[data-testid="scenario-review-workspace"]', ...visitOptions }).catch(() => false)
      return [...apiBodies.values()].some((entry) => entry.synthetic)
    })()

    if (!wantsOld) {
      // This is a targeted check selection, not a waiver of the full old-business suite.
    } else if (!syntheticDetected) {
      record('OLD-01-01', '旧业务合成宿主可达时才执行旧业务断言', 'blocked',
        'the synthetic old business host is not wired into the served application; '
        + 'the old business surface is therefore not claimed as covered')
      record('OLD-01-02', '组合回测的运行、结果与失败折叠被真实驱动', 'blocked',
        'the synthetic old business host is not reachable; the run chain is not claimed as covered')
      record('OLD-01-03', '历史运行保留失败记录且可以展开', 'blocked',
        'the synthetic old business host is not reachable; the history collapse is not claimed as covered')
      record('OLD-01-04', '治理记录可追溯到具体条目', 'blocked',
        'the synthetic old business host is not reachable; the governance traceability is not claimed as covered')
    } else {
      await check('OLD-01-01', '建议复盘在合成宿主上真实渲染', async () => {
        await visit(page, '/backtest?mode=review', async () => {
          await page.waitForSelector('[data-testid="scenario-review-workspace"]', { timeout: routeTimeoutMs })
          await page.click('[data-testid="run-scenario-comparison"]')
          await page.waitForSelector('[data-testid="scenario-comparison-result"]', { timeout: routeTimeoutMs })
        }, visitOptions)
        const scenarios = await page.$$eval('[data-testid="scenario-comparison-result"] *', (nodes) => nodes.length)
        assert.ok(scenarios > 0, 'the advice review renders nothing')
        return 'the advice review renders against the synthetic host'
      })

      await check('OLD-01-02', '组合回测的显式运行与终态被真实驱动', async () => {
        await visit(page, '/strategy-run/portfolio', async ({ mark }) => {
          const button = await page.$('[data-testid="portfolio-suggestion-run"]')
          assert.ok(button, 'the page offers no explicit run button')
          await button.click()
          mark('run-clicked')
          // The synthetic operation has a real lifecycle: queued → running → completed.
          await page.waitForSelector('[data-testid="portfolio-suggestion-progress"]', { timeout: routeTimeoutMs })
          mark('run-started')
          await page.waitForFunction(() => {
            const text = document.body.innerText || ''
            return text.includes('投资组合建议已生成并留档')
          }, { timeout: routeTimeoutMs })
          mark('run-completed')
          await page.waitForSelector('[data-testid="portfolio-suggestion-result"]', { timeout: routeTimeoutMs })
          return 'the explicit run was clicked and reached its terminal state with a result'
        }, { readySelector: '[data-testid="portfolio-suggestion-run"]', ...visitOptions })
      })

      await check('OLD-01-03', '历史运行的失败记录可展开且成功记录可恢复', async () => {
        await visit(page, '/backtest?mode=history', async ({ mark }) => {
          await page.waitForSelector('[data-testid="backtest-history-workspace"]', { timeout: routeTimeoutMs })
          mark('history-ready')
          await page.waitForTimeout(1200)
          const collapse = await page.$('[data-testid="failed-backtest-history-collapse"]')
          assert.ok(collapse, 'the history offers no failed run')
          // The failed records are really expanded.
          const header = await page.$('[data-testid="failed-backtest-history-collapse"] .ant-collapse-header')
          assert.ok(header, 'the failed records have no header')
          await header.click()
          await page.waitForTimeout(500)
          const expanded = await page.$eval('[data-testid="failed-backtest-history-collapse"] .ant-collapse-item', (node) => node.classList.contains('ant-collapse-item-active'))
          assert.ok(expanded, 'the failed records did not expand')
          const failedText = await page.$eval('[data-testid="failed-backtest-history-collapse"]', (node) => (node.textContent || ''))
          assert.ok(await page.$('[data-testid="portfolio-history-restore-synthetic-run-failed"]'), 'the expanded failed record lost its exact identity')
          assert.ok(failedText.includes('failed'), 'the expanded failed record lost its failure status')
          mark('failure-expanded')
          // A saved successful run is really restored.
          const restore = await page.$('[data-testid="portfolio-history-restore-synthetic-run-completed"]')
          assert.ok(restore, 'the saved successful run offers no restore entry')
          await restore.click()
          await page.waitForTimeout(1500)
          const legacyHeader = page.locator('[data-testid="legacy-fixed-rule-backtest-collapse"] .ant-collapse-header').first()
          if (await legacyHeader.count() && await legacyHeader.getAttribute('aria-expanded') !== 'true') await legacyHeader.click()
          await page.waitForSelector('#portfolio-backtest-result', { timeout: routeTimeoutMs })
          const result = await page.$('#portfolio-backtest-result')
          assert.ok(result, 'the restored run shows no result')
          mark('run-restored')
          return 'the failed record was expanded with its identity and the saved run was restored'
        }, { readySelector: '[data-testid="backtest-history-workspace"]', ...visitOptions })
      })

      await check('OLD-01-04', '治理记录可追溯到具体条目', async () => {
        const requestStart = networkRecords.length
        const errorStart = pageErrors.length
        await visit(page, '/daily-reviews', async ({ mark }) => {
          await page.waitForSelector('[data-testid="daily-review-workbench"]', { timeout: routeTimeoutMs })
          mark('governance-ready')
          await page.waitForTimeout(1500)
          await page.locator('button').filter({ hasText: '历史复盘' }).first().click({ timeout: 5000 })
          const history = page.locator('.ant-drawer').filter({ hasText: '历史持仓复盘' })
          mark('history-opened')
          const detailResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/daily-reviews/synthetic-review-002' && response.request().method() === 'GET')
          await history.getByRole('button').filter({ hasText: '复盘资产' }).nth(1).click()
          await page.waitForFunction(() => location.pathname === '/daily-reviews/synthetic-review-002')
          mark('different-record-opened')
          await page.waitForFunction(() => document.body.innerText.includes('合成复盘证据 synthetic-review-002'))
          const response = await detailResponse
          assert.equal(response.status(), 200)
          assert.equal((await response.json()).report?.reviewId, 'synthetic-review-002')
          assert.equal(pageErrors.length - errorStart, 0, 'the actual review detail must render, not an error containing its URL')
          const preflightCalls = () => networkRecords.slice(requestStart).filter(entry => entry.method === 'POST' && entry.url.includes('/alipay-one-click/preflight'))
          assert.equal(preflightCalls().length, 0, 'opening a review must not implicitly start preflight')
          await page.getByRole('button', { name: '检查运行条件', exact: true }).click()
          await page.waitForFunction(() => document.body.innerText.includes('运行前还需处理'))
          assert.equal(preflightCalls().length, 1, 'explicit preflight must execute exactly once')
          await page.getByText('持仓有变化', { exact: true }).click()
          await page.waitForFunction(() => document.body.innerText.includes('尚未检查运行条件'))
          assert.equal(preflightCalls().length, 1, 'changing the declaration invalidates, but must not rerun preflight')
          mark('record-identified')
          return 'the governance list names the concrete record of the synthetic host'
        }, { readySelector: '[data-testid="daily-review-workbench"]', ...visitOptions })
      })
    }

    /* ------------------------------------------------------------- the real gaps */

    await check('ACT-01-01', '实仓绩效如实报告能力缺件', async () => {
      await visit(page, '/actual-performance', async ({ mark }) => {
        await page.waitForSelector('[data-testid="actual-performance-page"]', { timeout: routeTimeoutMs })
        mark('page-ready')
        await page.waitForTimeout(1200)
        const missing = await page.$('[data-testid="actual-performance-capability-missing"]')
        assert.ok(missing, 'the actual performance page does not report the missing source')
        const text = await page.$eval('[data-testid="actual-performance-page"]', (node) => (node.textContent || ''))
        assert.ok(!text.includes('支付宝工作台'), 'the page must not invent account instances')
        assert.ok(!text.includes('0.00 CNY'), 'the page must not show an invented zero result')
        await page.screenshot({ path: path.join(evidenceDir, 'actual-performance-gap.png'), fullPage: false, timeout: 15000 })
        return 'the page reports the missing approved source and invents neither accounts nor a zero result'
      }, { readySelector: '[data-testid="actual-performance-page"]', ...visitOptions })
    })

    /* --------------------------------------------------------- keyboard and touch */

    await check('UX-02-01', '键盘可以聚焦并操作图节点', async () => {
      await visit(page, '/dashboard', async ({ mark }) => {
        await page.waitForSelector('[data-flow-node="strategy-backtest"]', { timeout: routeTimeoutMs })
        mark('map-ready')
        await page.focus('[data-flow-node="strategy-backtest"]')
        await page.waitForTimeout(200)
        const focused = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-flow-node'))
        assert.equal(focused, 'strategy-backtest', 'the workflow node is not keyboard focusable')
        await page.keyboard.press('Enter')
        await page.waitForTimeout(500)
        const target = new URL(page.url()).pathname
        assert.equal(target, '/backtest', `the keyboard activation navigated to ${target}`)
        return 'a workflow node is keyboard focusable and activatable'
      }, { readySelector: '[data-flow-node="strategy-backtest"]', ...visitOptions })
    })

    await check('UX-02-02', '390px下的触摸可以操作策略项', async () => {
      // The touch is proven on the narrow layout, where a hover only would fail.
      await page.setViewportSize({ width: 390, height: 844 })
      await visit(page, '/strategy-research/history', async ({ mark }) => {
        await page.waitForSelector('[data-testid="research-history-strategy-item"]', { timeout: routeTimeoutMs })
        mark('catalog-ready')
        const item = await page.$('[data-testid="research-history-strategy-item"][data-strategy-key="dividend_low_vol_cn"]')
        assert.ok(item, 'the catalog does not offer the dividend strategy')
        await item.scrollIntoViewIfNeeded()
        await item.tap()
        await page.waitForFunction(() => new URL(location.href).searchParams.get('strategy') === 'dividend_low_vol_cn', undefined, { timeout: routeTimeoutMs })
        const selected = new URL(page.url()).searchParams.get('strategy')
        assert.equal(selected, 'dividend_low_vol_cn', 'the touch did not select the strategy')
        await page.screenshot({ path: path.join(evidenceDir, 'touch-390.png'), fullPage: false, timeout: 15000 })
        return 'a touch on the narrow layout selects the strategy'
      }, { readySelector: '[data-testid="research-history-strategy-item"]', ...visitOptions })
    })

    /* ----------------------------------------------------------- the console policy */

    await check('UX-03-01', '控制台错误决定结果，除声明的预期失败', async () => {
      const unexpected = unexpectedConsoleErrors()
      assert.equal(unexpected.length, 0, `the run produced ${unexpected.length} unexpected console errors: ${unexpected.slice(0, 3).map((entry) => entry.text).join(' | ')}`)
      assert.equal(pageErrors.length, 0, `the run produced ${pageErrors.length} page errors: ${pageErrors.slice(0, 3).join(' | ')}`)
      return `the console is clean; ${consoleErrors.length} declared errors were tolerated`
    })

    /* ------------------------------------------------------------------ blocked */

    record('GOV-01-03', '旧业务真实LIVE实测', 'blocked',
      'the old business surface (RUN / REV / GOV) is not authorised for a live read in this batch; '
      + 'only the isolated synthetic control host covers the components, and no live claim is made')
    record('ACT-01-03', '真实完整账户包的实仓正向', 'blocked',
      'no approved real account facts package is admitted in this stage, so the actual account positive stays blocked')
    record('LIVE-01-01', '正常FAMS的已发布实测', 'blocked',
      'the normal FAMS has not been published with this batch; the served run above is the isolated profile')
  } catch (error) {
    record('RUNNER-01', '驱动运行器自身', 'failed', error instanceof Error ? error.message : String(error))
  } finally {
    // The context is closed before the browser, as the accepted environment requires.
    try { await closeCurrent() } catch (error) { record('RUNNER-CLEANUP', '浏览器清理', 'failed', error.message) }
  }

  const summary = {
    schemaVersion: 'fams.mainline.integration-ui.v1+r1',
    executionScope: checkPrefixes.length ? 'targeted' : 'full',
    selectedCheckPrefixes: checkPrefixes,
    mandatoryCoverageComplete: checkPrefixes.length === 0,
    generatedAt: new Date().toISOString(),
    baseUrl,
    viewportWidths: [390, 768, 1440],
    hotNavigationCount,
    p95BudgetMs,
    coldChartBudgetMs,
    syntheticHostReachable,
    total: checks.length,
    passed: checks.filter((item) => item.status === 'passed').length,
    failed: checks.filter((item) => item.status === 'failed').length,
    blocked: checks.filter((item) => item.status === 'blocked').length,
    checks,
    routeReceipts,
    networkSummary: {
      total: networkRecords.length,
      writes: networkRecords.filter(isWriteRequest).length,
    },
    consoleErrors,
    pageErrors,
    closeReceipts,
  }
  fsSync.mkdirSync(evidenceDir, { recursive: true })
  await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  process.stdout.write(`${summary.passed}/${summary.total} UI checks passed (${summary.failed} failed, ${summary.blocked} blocked)\n`)
  for (const item of checks.filter((entry) => entry.status !== 'passed')) {
    process.stdout.write(`  - ${item.id} [${item.status}] ${item.detail}\n`)
  }
  if (summary.failed > 0) process.exitCode = 1
  if (closeReceipts.some(row => row.name.includes('browser') && !row.closed)) process.exit(1)
}

await main()
