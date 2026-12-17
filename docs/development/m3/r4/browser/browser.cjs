const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const esbuild = require('../frontend_modules/esbuild')
const postcss = require('../frontend_modules/postcss')
const tailwind = require('../frontend_modules/tailwindcss')
const executablePath = process.env.ARCHIFY_CHROME
const origin = 'https://sealed.invalid'
const prefix = '/api/v1/workflows/contracts/'
const fixed = { historyOnly: true, executionAllowed: false, channel: 'alipay' }
const side = reviewId => ({ reviewId, operationId: 'op-' + reviewId, status: 'completed' })
const position = { ...fixed, ...side('P1'), bindings: { reportDigest: 'a'.repeat(64) },
  analysis: { stage: 'S1' }, suggestions: [], blockers: [], drafts: [{ amount: 123, validUntil: '2026-01-03' }] }
const volatility = { ...position, ...side('V1'), channel: 'tonghuashun', analysis: { reanchor: 'clear' },
  drafts: [{ parentId: 'parent-1', quantity: 321, validUntil: '2026-01-04' }] }
const diff = { ...fixed, left: side('P1'), right: side('P2'),
  differences: [{ path: 'draftCount', unit: 'count', left: 0, right: 1 }] }
const routes = new Map([
  ['position/1?reviewId=P1', position], ['volatility/1?reviewId=V1', volatility],
  ['review-diff/1?leftId=P1&rightId=P2', diff],
  ['position/1?reviewId=other', 403], ['volatility/1?reviewId=down', 503],
  ['review-diff/1?leftId=P1&rightId=swap', { ...diff, left: diff.right, right: diff.left }],
  ['position/1?reviewId=unsafe', { ...position, ...side('unsafe'), executionAllowed: true }],
])

async function scenario(browser, viewport, js, css) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'zh-CN' })
  const name = String(viewport.width)
  const log = [], errors = []
  try {
    await context.route('**/*', async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.method() === 'GET' && url.origin === origin) {
        if (url.href === origin + '/') return route.fulfill({ contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>' })
        if (url.pathname.startsWith(prefix)) {
          const key = url.pathname.slice(prefix.length) + url.search
          const data = routes.get(key)
          if (data) {
            log.push(key)
            if (typeof data === 'number') return route.fulfill({ status: data, json: {} })
            return route.fulfill({ json: { schemaVersion: 'fams.workflow.result.v1',
              workflowId: key.split('/')[0], version: '1', result: data } })
          }
        }
      }
      errors.push('unexpected request: ' + req.method() + ' ' + url.href)
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(origin)
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    await page.getByRole('button', { name: '封存复盘' }).click()
    const [p, v, d] = ['position', 'volatility', 'review-diff'].map(id => page.getByTestId('sealed-' + id))
    const show = async (section, value) => {
      const text = section.getByText(value, { exact: true }).first()
      await text.waitFor()
      await text.scrollIntoViewIfNeeded()
    }
    const fill = async (section, id, index = 0) => {
      const input = section.locator('input').nth(index)
      await input.fill(id)
      await input.press('Tab')
    }
    const submit = section => section.getByRole('button').click()
    const shot = async (section, label) => {
      await section.locator('button').last().evaluate(el => el.scrollIntoView({ block: 'start' }))
      await page.screenshot({ path: name + '-' + label + '.png', animations: 'disabled' })
    }
    await p.waitFor()
    assert.equal(log.length, 0)
    await submit(p)
    for (const value of ['支付宝', 'op-P1', 'S1', '123', '2026-01-03', '仅历史 · 禁止执行']) await show(p, value)
    await shot(p, 'position')
    await fill(v, 'V1')
    await submit(v)
    for (const value of ['同花顺', 'op-V1', 'parent-1', '321', '2026-01-04', '仅历史 · 禁止执行']) await show(v, value)
    await shot(v, 'volatility')
    await fill(d, 'P1', 1)
    assert.ok(await d.getByRole('button').isDisabled())
    await fill(d, 'P2', 1)
    await submit(d)
    for (const value of ['op-P1', 'op-P2', 'draftCount', 'count', '0', '1', '仅历史 · 禁止执行']) await show(d, value)
    await shot(d, 'diff')
    const widths = await page.locator('.ant-drawer-body').evaluate(el =>
      [el.clientWidth, el.scrollWidth, document.documentElement.scrollWidth])
    assert.ok(widths[0] > 0 && widths[1] <= widths[0] + 1 && widths[2] <= viewport.width, String(widths))
    await fill(p, 'other')
    await submit(p)
    await show(p, '无权访问该复盘（HTTP 403）')
    assert.equal(await p.locator('dl').count(), 0)
    await show(v, 'op-V1')
    await fill(p, 'unsafe')
    await submit(p)
    await show(p, '复盘身份、字段或只读边界不匹配')
    assert.equal(await p.locator('dl').count(), 0)
    await fill(d, 'swap', 1)
    await submit(d)
    await show(d, '历史差异与请求不匹配')
    assert.equal(await d.locator('dl').count(), 0)
    await fill(v, 'down')
    await submit(v)
    await show(v, '工作流暂不可用（HTTP 503）')
    await shot(v, 'errors')
    await submit(v)
    await show(v, '工作流暂不可用（HTTP 503）')
    assert.deepEqual(log, [...routes.keys()].slice(0, 4).concat(['position/1?reviewId=unsafe',
      'review-diff/1?leftId=P1&rightId=swap', 'volatility/1?reviewId=down', 'volatility/1?reviewId=down']))
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ viewport, widths, log, errors }))
  } finally { await context.close() }
}

async function run() {
  assert.equal(process.cwd(), __dirname)
  assert.deepEqual(Object.keys(require('node:os').networkInterfaces()), [])
  const bundle = await esbuild.build({ entryPoints: ['harness.tsx'], bundle: true, write: false,
    minify: true, nodePaths: [path.resolve('../frontend_modules')], define: { 'process.env.NODE_ENV': '"production"' } })
  const content = ['SealedReviews', 'SealedEvidence'].map(file =>
    ({ raw: fs.readFileSync('../C/frontend/src/components/review/' + file + '.tsx', 'utf8'), extension: 'tsx' }))
  const { css } = await postcss([tailwind({ content })]).process('@tailwind base;@tailwind utilities;', { from: undefined })
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    for (const viewport of [{ width: 360, height: 800 }, { width: 1440, height: 900 }])
      await scenario(browser, viewport, bundle.outputFiles[0].text, css)
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
