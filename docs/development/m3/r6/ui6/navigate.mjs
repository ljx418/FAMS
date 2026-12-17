import fs from 'node:fs'
import { inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE)
const origin = 'http://localhost:4000'
const review = '/daily-reviews/ui-legacy'
const guarded = '/daily-reviews/ui-default'
const guide = '/user-guide'
const archive = '/strategy-research/history?strategy=permanent_portfolio&version=legacy'
const catalog = '/api/v1/research-history'
const legacy = {
  strategyKey: 'permanent_portfolio', accountWorkbench: 'alipay', selectedVersionId: 'legacy', executionEligible: false,
  versions: [{ strategyKey: 'permanent_portfolio', versionId: 'legacy', displayName: 'R6-legacy', executionEligible: false }],
  observation: { requestedStart: null, requestedEnd: null, status: 'not_applicable', pointCount: 0 },
  availabilityStatus: 'available', seriesAvailability: 'not_available', researchStatus: 'accepted_report_only',
  limitations: ['SYNTHETIC_ONLY'], blockers: [], evidence: [], scenarios: [],
}
const targets = {
  [review]: ['[data-testid=daily-review-workbench]', 'R6-ui-legacy'],
  [archive]: ['[data-testid=research-history-version]', 'R6-legacy'],
  [guide]: ['[data-testid=user-guide-page]', '使用说明'],
}

export async function navigate(version, work, sha, recheck) {
  const buildDir = work + '/' + version
  const dir = recheck ? buildDir + '/guard-check' : buildDir
  if (recheck) fs.mkdirSync(dir)
  const receipt = JSON.parse(fs.readFileSync(buildDir + '/receipt.json'))
  assert.equal(receipt.version, version)
  if (version === 'Nbaseline') assert.equal(receipt.strictErrors, null)
  else if (version !== 'R3') assert.equal(receipt.strictErrors, 0)
  const assets = new Map()
  for (const [file, hash] of Object.entries(receipt.hashes)) {
    const data = fs.readFileSync(buildDir + '/dist/' + file)
    assert.equal(sha(data), hash)
    assets.set('/' + file, data)
  }
  const synthetic = inflateSync(Buffer.from(fs.readFileSync(work + (recheck ? '/guard.deflate.b64' : '/paired.deflate.b64'), 'utf8'), 'base64'))
  const api = new Map(Object.entries(JSON.parse(synthetic)).map(([key, body]) => ['GET ' + key, body]))
  api.set('GET /health', { status: 'ok', database: 'ok' })
  api.set('GET /api/v1/alerts/unread?userId=default&limit=30', { items: [] })
  api.set('POST ' + catalog + '/session', { generation: 1, expiresAt: '2099-01-01T00:00:00Z', scopes: ['history.read'] })
  api.set('GET ' + catalog, { strategies: [legacy], inputs: { manifestCrossCheck: 'matched' } })
  api.set('GET ' + catalog + '/permanent_portfolio?version=legacy', legacy)
  const errors = [], requests = {}, cold = {}, warm = {}, p95 = {}
  const browser = await chromium.launch({ executablePath: process.env.ARCHIFY_CHROME, headless: true })
  let page
  async function fresh(target) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
    await context.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      const key = req.method() + ' ' + url.pathname + url.search
      if (url.origin === origin) {
        if (req.method() === 'GET') {
          const file = req.isNavigationRequest() && (Object.hasOwn(targets, url.pathname + url.search) || [guarded, '/daily-reviews/ui-ready'].includes(url.pathname))
            ? '/index.html' : url.pathname
          if (assets.has(file)) return route.fulfill({ body: assets.get(file),
            contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' })
        }
        if (api.has(key)) {
          requests[key] = (requests[key] || 0) + 1
          return route.fulfill({ json: api.get(key) })
        }
      }
      errors.push(key)
      return route.abort()
    })
    page = await context.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', err => errors.push(err.message))
    page.on('crash', () => errors.push('crash'))
    await page.goto(origin + target, { waitUntil: 'commit' })
    return context
  }
  const measure = async (target, hot) => page.evaluate(async ({ target, hot, selector, text }) => {
    const start = hot ? performance.now() : 0
    if (hot) {
      history.pushState({ idx: (history.state?.idx || 0) + 1 }, '', target)
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    }
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    while (performance.now() - start < 7000) {
      const main = document.querySelector(selector)
      if (main?.getClientRects().length && main.innerText.includes(text)) {
        await frame()
        await frame()
        return Math.round(performance.now() - start)
      }
      await frame()
    }
    throw new Error('Main content missing: ' + target)
  }, { target, hot, selector: targets[target][0], text: targets[target][1] })
  try {
    for (const target of Object.keys(targets)) {
      const ctx = await fresh(target)
      cold[target] = await measure(target, false)
      await page.screenshot({ path: dir + '/cold-' + target.split('/')[1] + '.png' })
      await ctx.close()
      warm[target] = []
    }
    const ctx = await fresh(guide)
    await measure(guide, false)
    for (let round = 0; round <= 30; round++) {
      for (const target of Object.keys(targets)) {
        const duration = await measure(target, true)
        if (round) warm[target].push(duration)
      }
    }
    await ctx.close()
    const check = await fresh(guarded)
    await page.locator('[data-testid=alipay-current-advice-result], [data-testid=alipay-one-click-result]').first().waitFor()
    const pending = await page.getByText('复盘状态待核', { exact: true }).isVisible()
    const currentSummary = await page.getByText(/R6-ui-default/).first().isVisible()
    await page.locator('[data-testid=alipay-current-advice-result], [data-testid=alipay-one-click-result]').first()
      .screenshot({ path: dir + '/guarded.png' })
    if (version.startsWith('C')) {
      await page.getByRole('button', { name: '封存复盘' }).click()
      await page.getByTestId('sealed-position').getByRole('button').click()
      await page.getByText('RISK_FROZEN', { exact: true }).waitFor()
      await page.getByText('仅历史 · 禁止执行', { exact: true }).waitFor()
    }
    await check.close()
    let positive = false
    if (recheck) {
      const ready = await fresh('/daily-reviews/ui-ready')
      const card = page.getByTestId('alipay-current-advice-result')
      await card.waitFor()
      const content = await card.innerText()
      positive = !content.includes('待核') && ['当期无调整建议', '严格 LLM 汇总已通过', '经济时点', '有效至', '2099', '到策略工作台复核活动计划']
        .every(label => content.includes(label))
      assert.equal(await page.getByTestId('alipay-one-click-result').count(), 0)
      await card.screenshot({ path: dir + '/ready.png' })
      console.log({ positive, content })
      await ready.close()
    }
    api.set('GET ' + catalog + '/permanent_portfolio?version=legacy', { ...legacy, accountWorkbench: 'tonghuashun' })
    const mismatch = await fresh(archive)
    await page.locator('[data-testid=research-history-error], [data-testid=research-history-version]').first().waitFor()
    const wrongChannelShown = await page.getByTestId('research-history-version').isVisible()
    await page.screenshot({ path: dir + '/channel.png' })
    await mismatch.close()
    for (const [key, times] of Object.entries(warm)) {
      assert.equal(times.length, 30)
      p95[key] = [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]
    }
    const data = { version, pending, currentSummary, wrongChannelShown, positive, strictErrors: receipt.strictErrors, diagnosticOnly: version === 'R3',
      synthetic: sha(synthetic), browser: browser.version(), cold, warm, p95, requests, errors }
    fs.writeFileSync(dir + '/paired.json', JSON.stringify(data, null, 2))
    console.log({ version, pending, currentSummary, wrongChannelShown, cold, p95, requests, errors })
    assert.deepEqual(errors, [])
    assert.ok(Object.values(cold).every(t => t <= 3000))
    assert.ok(Object.values(p95).every(t => t <= 1000))
    assert.equal(wrongChannelShown, false, 'Wrong account history visible')
    assert.ok(pending && !currentSummary, 'Incomplete current advice should remain pending')
    if (recheck) assert.equal(positive, true, 'Verified advice must remain readable')
    if (version !== 'Nbaseline') assert.equal(receipt.strictErrors, 0, 'Diagnostic only: strict build failure retained')
  } catch (err) {
    console.error({ errors, requests, cold })
    if (page && !page.isClosed()) {
      console.error((await page.locator('body').innerText()).slice(-750))
      await page.screenshot({ path: dir + '/failure.png' })
    }
    throw err
  } finally { await browser.close() }
}
