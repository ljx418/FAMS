#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const base = process.env.STAGE8_BASE_URL || 'http://127.0.0.1:3000'
const output = resolve(process.env.STAGE8_EVIDENCE_DIR || 'stage8-browser-evidence')
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const evidence = { schemaVersion: 'dlv3.stage8-browser-evidence.v1', base, pages: [], consoleErrors: [], requestFailures: [], comparisons: [], disposableDatabaseRuntimeHealthModalSuppressed: true }

try {
  for (const width of [390, 768, 1440]) {
    for (const [name, path] of [['strategy', '/strategy-run/dividend-low-vol-v3'], ['backtest', '/backtest?mode=dividend-low-vol-v3']]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } })
      page.on('console', (message) => { if (message.type() === 'error') evidence.consoleErrors.push({ name, width, text: message.text() }) })
      page.on('requestfailed', (request) => evidence.requestFailures.push({ name, width, url: request.url(), failure: request.failure()?.errorText }))
      const response = await page.goto(`${base}${path}`, { waitUntil: 'networkidle', timeout: 60_000 })
      assert(response?.ok(), `${name} ${width} did not load`)
      await page.getByTestId(`dlv3-${name}-workspace`).waitFor({ timeout: 30_000 })
      const readinessModal = page.getByTestId('system-readiness-modal')
      if (await readinessModal.count()) await readinessModal.evaluate((element) => {
        const root = element.closest('.ant-modal-root')
        if (root instanceof HTMLElement) root.style.display = 'none'
      })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert(overflow <= 1, `${name} ${width} page overflow ${overflow}px`)
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true })
      if (width === 1440) {
        await page.getByText('专业证据').evaluate((element) => (element.parentElement)?.click())
        await page.getByTestId('dlv3-artifact-table').waitFor()
        const manifestCount = await page.locator('[data-testid="dlv3-artifact-table"] tbody tr').count()
        assert(manifestCount > 0)
      }
      const metricText = await page.getByTestId('dlv3-metric-strip').innerText()
      const api = await page.evaluate(async () => {
        const list = await fetch('/api/v1/research/dividend-low-vol-v3/studies?userId=default&limit=20').then((result) => result.json())
        return fetch(`/api/v1/research/dividend-low-vol-v3/studies/${encodeURIComponent(list.items[0].studyId)}?userId=default`).then((result) => result.json())
      })
      const expected = `${(api.performance[0].center.metrics.totalReturn * 100).toFixed(2)}%`
      assert(metricText.includes(expected), `displayed R0 return does not match artifact ${expected}`)
      evidence.comparisons.push({ name, width, field: 'R0.center.metrics.totalReturn', expected, matched: true, artifactHash: api.artifactManifest.artifactHash })
      evidence.pages.push({ name, width, path, overflow, screenshot: `${name}-${width}.png` })
      await page.close()
    }
  }
  const page = await browser.newPage({ viewport: { width: 768, height: 800 } })
  await page.goto(`${base}/backtest?mode=not-registered`, { waitUntil: 'networkidle' })
  await page.getByTestId('backtest-unknown-mode').waitFor()
  evidence.pages.push({ name: 'unknown-mode', width: 768, failClosed: true })
  await page.close()
  const unknownStrategyPage = await browser.newPage({ viewport: { width: 768, height: 800 } })
  await unknownStrategyPage.goto(`${base}/strategy-run/not-registered`, { waitUntil: 'networkidle' })
  await unknownStrategyPage.getByTestId('strategy-unknown-route').waitFor()
  evidence.pages.push({ name: 'unknown-strategy', width: 768, failClosed: true })
  await unknownStrategyPage.close()
  assert.equal(evidence.consoleErrors.length, 0, JSON.stringify(evidence.consoleErrors))
  assert.equal(evidence.requestFailures.length, 0, JSON.stringify(evidence.requestFailures))
  writeFileSync(resolve(output, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify({ passed: evidence.pages.length + evidence.comparisons.length, failed: 0, screenshots: 6 })}\n`)
} finally {
  await browser.close()
}

