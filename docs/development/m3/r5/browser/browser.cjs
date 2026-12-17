const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const esbuild = require('../frontend_modules/esbuild')
const postcss = require('../frontend_modules/postcss')
const tailwind = require('../frontend_modules/tailwindcss')
const origin = 'https://sealed.invalid'
const history = '/strategy-research/history'
const prefix = '/api/v1/portfolio-backtest/archive/'
const catalog = '/api/v1/research-history'
const strategyKey = 'permanent_portfolio'
const versionId = 'old-v1'
const digest = 'a'.repeat(64)
const legacy = {
  strategyKey, selectedVersionId: versionId, executionEligible: false, accountWorkbench: 'alipay',
  versions: [{ strategyKey, versionId, displayName: '合成旧版', executionEligible: false, sourceDigest: digest }],
  observation: { requestedStart: null, requestedEnd: null, status: 'not_applicable', pointCount: 0 },
  availabilityStatus: 'available', seriesAvailability: 'not_available', researchStatus: 'accepted_report_only',
  limitations: ['LEGACY_LIMIT'], blockers: [], evidence: [], scenarios: [],
}
const points = [0, 3, null, -2, -5].map((value, i) => {
  const date = '2026-01-0' + (i + 1)
  return { date, value, reason: value === null ? 'MISSING_ARM' : null, rowKey: 'paired-' + date }
})
const report = {
  kind: 'gap', schemaVersion: 2, digest, status: 'negative', strategyId: 'fixture', strategyVersion: 'r1',
  trial: 1, budget: 2, parentRunId: null, failureCode: null, limitations: ['SYNTHETIC_ONLY'],
  reasons: ['MISSING_ARM', 'PROMOTION_NOT_AUTHORIZED'], recomputed: false, canPromote: false,
  canView: true, readState: 'READABLE', canRecompute: false, scenario: 'pair', benchmark: 'fixture',
  asOf: '2026-01-06T00:00:00Z', metrics: [{ key: 'netGap', unit: 'bp', value: -5 }],
  charts: [{ key: 'gapLine@1', unit: 'bp', points }],
}
const routes = new Map([
  ['POST ' + catalog + '/session', { generation: 1, expiresAt: '2099-01-01T00:00:00Z', scopes: ['history.read'] }],
  ['GET ' + catalog, { strategies: [legacy], inputs: { manifestCrossCheck: 'matched' } }],
  ['GET ' + catalog + '/' + strategyKey + '?version=' + versionId, legacy],
])
for (const [operationId, overrides] of Object.entries({
  gap: {}, unsupported: { charts: [{ ...report.charts[0], key: 'gapLine@99' }] },
  empty: { charts: [{ ...report.charts[0], points: [] }], metrics: [{ ...report.metrics[0], value: null }] },
  future: { schemaVersion: 99, readState: 'METADATA_ONLY', canView: false, reasons: ['UNKNOWN_RESULT_VERSION'] },
  old: { schemaVersion: 1, readState: 'METADATA_ONLY', canView: false },
  unit: { metrics: [{ ...report.metrics[0], unit: '%' }] },
  corrupt: 409, denied: 403,
})) routes.set('GET ' + prefix + operationId, typeof overrides === 'number' ? overrides : { ...report, operationId, ...overrides })

async function scenario(browser, viewport, js, css) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'zh-CN' })
  const log = [], errors = [], widths = {}
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('crash', () => errors.push('crash'))
  try {
    await context.route('**/*', async route => {
      const req = route.request()
      const url = new URL(req.url())
      const key = req.method() + ' ' + url.pathname + url.search
      if (url.origin === origin) {
        if (req.isNavigationRequest() && req.method() === 'GET' && url.pathname === history)
          return route.fulfill({ contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>' })
        if (routes.has(key)) {
          log.push(key)
          const data = routes.get(key)
          return typeof data === 'number' ? route.fulfill({ status: data, json: {} }) : route.fulfill({ json: data })
        }
      }
      errors.push(key)
      return route.abort()
    })
    async function open(query) {
      await page.goto(origin + history + '?' + query)
      await page.addStyleTag({ content: css })
      await page.addScriptTag({ content: js })
    }
    async function shot(label) {
      const width = await page.evaluate(() => document.documentElement.scrollWidth)
      widths[label] = width
      await page.screenshot({ path: viewport.width + '-' + label + '.png', fullPage: true, animations: 'disabled' })
      assert.ok(width <= viewport.width + 1, label + ' overflows: ' + width)
    }
    const evidence = page.getByTestId('research-archive-evidence')
    const text = value => page.getByText(value, { exact: false }).first().waitFor()
    const absent = async selector => assert.equal(await page.locator(selector).count(), 0, selector)
    await open('strategy=' + strategyKey + '&version=' + versionId)
    await page.getByTestId('research-history-version').waitFor()
    await text('合成旧版')
    await text('不可执行')
    await shot('legacy')
    assert.deepEqual([...log].sort(), [...routes.keys()].slice(0, 3).sort())
    await page.getByRole('button', { name: '按运行 ID 查看封存' }).click()
    await page.locator('input[name=archiveId]').fill('gap')
    await page.getByRole('button', { name: '查看封存' }).click()
    await evidence.waitFor()
    const pinned = await page.getByText('固定清单摘要链接').getAttribute('href')
    assert.equal(pinned, '?archiveId=gap&digest=' + digest)
    await open(pinned.slice(1))
    await evidence.locator('canvas').first().waitFor()
    await page.waitForFunction(() => window.readChart(document.querySelector('.echarts-for-react'))?.series?.length > 0)
    const graph = await page.locator('.echarts-for-react').evaluate(el => {
      const option = window.readChart(el)
      const canvas = el.querySelector('canvas')
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let painted = 0
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) painted++
      return { painted, values: option.series[0].data, unit: option.yAxis[0].name,
        connect: option.series[0].connectNulls, tip: option.tooltip[0].formatter([{ dataIndex: 2 }]) }
    })
    assert.ok(graph.painted > 100)
    assert.deepEqual(graph.values, points.map(p => p.value))
    assert.equal(graph.unit, 'bp')
    assert.equal(graph.connect, false)
    assert.match(graph.tip, /MISSING_ARM.*\npaired-2026-01-03/)
    const rows = await evidence.locator('tbody tr').allTextContents()
    assert.equal(rows.length, points.length)
    assert.match(rows[0], /0 bp/)
    assert.match(rows[2], /缺失：MISSING_ARM/)
    assert.doesNotMatch(rows[2], /0 bp/)
    await text('末点：-5 bp')
    await text('复算：未证明')
    const table = page.getByRole('region', { name: '净收益率差明细' })
    await table.focus()
    assert.ok(await table.evaluate(el => el === document.activeElement))
    const exported = await evidence.locator('a[download]').getAttribute('href')
    assert.deepEqual(JSON.parse(decodeURIComponent(exported.split(',')[1])).points, points)
    await shot('gap')
    const checkRows = async () => {
      const layout = await table.evaluate(el => {
        const rows = [...el.querySelectorAll('tbody tr')]
        return {
          visible: el.clientWidth, content: el.scrollWidth,
          rowHeight: Math.max(...rows.map(row => row.offsetHeight)),
          sourceWidth: Math.min(...rows.map(row => row.cells[2].clientWidth)),
          clipped: rows.some(row => row.cells[2].scrollWidth > row.cells[2].clientWidth),
        }
      })
      assert.ok(layout.rowHeight > 0 && layout.rowHeight <= 60, JSON.stringify(layout))
      assert.ok(layout.sourceWidth >= 150 && !layout.clipped, JSON.stringify(layout))
      return layout
    }
    const layout = await checkRows()
    if (layout.content > layout.visible) {
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
      await page.waitForFunction(() => {
        const region = document.querySelector('[aria-label="净收益率差明细"]')
        return region.scrollLeft + region.clientWidth >= region.scrollWidth - 1
      })
      await table.screenshot({ path: viewport.width + '-source.png', animations: 'disabled' })
    }
    await open('archiveId=unsupported')
    await text('无可显示曲线')
    await absent('canvas')
    assert.deepEqual(await evidence.locator('tbody tr').allTextContents(), rows)
    await checkRows()
    await shot('table')
    await open('archiveId=empty')
    await text('没有封存数据点')
    await absent('canvas,table')
    for (const id of ['old', 'future']) {
      await open('archiveId=' + id)
      await text('仅元数据')
      await text('净差未知')
      await absent('canvas,table,a[download]')
      if (id === 'future') await shot('unknown')
    }
    for (const [query, reason] of [
      ['unit', '单位或查看权限无效'], ['gap&digest=' + 'b'.repeat(64), '清单摘要不匹配'],
      ['denied', '无权查看'], ['corrupt', '拒绝展示'],
    ]) {
      await open('archiveId=' + query)
      await text(reason)
      await absent('canvas,table,a[download],[data-testid=research-archive-evidence]')
    }
    await shot('corrupt')
    assert.deepEqual(log.slice(3), ['gap', 'gap', 'unsupported', 'empty', 'old', 'future', 'unit', 'gap', 'denied', 'corrupt']
      .map(id => 'GET ' + prefix + id))
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ viewport, widths, layout, graph, log, errors }))
  } catch (err) {
    console.error({ viewport, log, errors, text: (await page.locator('body').innerText()).slice(0, 300) })
    throw err
  } finally { await context.close() }
}

async function run() {
  assert.equal(process.cwd(), __dirname)
  assert.deepEqual(Object.keys(require('node:os').networkInterfaces()), [])
  const bundle = await esbuild.build({ entryPoints: ['harness.tsx'], bundle: true, write: false, outdir: 'out',
    minify: true, nodePaths: [path.resolve('../frontend_modules')], jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.VITE_API_BASE': JSON.stringify(origin) } })
  const content = ['pages/ResearchHistoryWorkspace', 'research/GapLine', 'research/ArchiveEvidence', 'research/ArchivePanel']
    .map(file => ({ raw: fs.readFileSync('../C/frontend/src/' + file + '.tsx', 'utf8'), extension: 'tsx' }))
  const { css } = await postcss([tailwind({ content })]).process(fs.readFileSync('../C/frontend/src/index.css', 'utf8'), { from: undefined })
  const browser = await chromium.launch({ executablePath: process.env.ARCHIFY_CHROME, headless: true })
  try {
    for (const viewport of [{ width: 360, height: 800 }, { width: 1440, height: 900 }])
      await scenario(browser, viewport, bundle.outputFiles.find(f => f.path.endsWith('.js')).text,
        css + bundle.outputFiles.find(f => f.path.endsWith('.css')).text)
  } finally { await browser.close() }
}
run().catch(err => { console.error(err); process.exitCode = 1 })
