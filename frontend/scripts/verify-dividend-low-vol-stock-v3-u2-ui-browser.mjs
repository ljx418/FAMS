#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from 'playwright'

const repo = resolve(import.meta.dirname, '../..')
const backendRoot = resolve(repo, 'backend')
const frontendRoot = resolve(repo, 'frontend')
const apiPort = 4198
const uiPort = 4173
const missingApiPort = 4199
const missingUiPort = 4174
const apiBase = `http://127.0.0.1:${apiPort}`
const uiBase = `http://127.0.0.1:${uiPort}`
const tempRoot = mkdtempSync(join(tmpdir(), 'dlv3-u2-ui-'))
const databaseUrl = `file:${join(tempRoot, 'dlv3-u2-ui-disposable.db')}`
const children = []

const waitFor = async (url, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { const response = await fetch(url); if (response.ok) return response } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 250))
  }
  throw new Error(`timeout waiting for ${url}`)
}

const stop = async (child) => {
  if (!child || child.exitCode != null) return
  child.kill('SIGTERM')
  await Promise.race([new Promise((resolveExit) => child.once('exit', resolveExit)), new Promise((resolveWait) => setTimeout(resolveWait, 3_000))])
  if (child.exitCode == null) child.kill('SIGKILL')
}

const start = (command, args, options) => {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  child.on('exit', (code) => { if (code && !process.exitCode) process.stderr.write(stderr) })
  children.push(child)
  return child
}

const push = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate'], {
  cwd: backendRoot,
  env: { ...process.env, DATABASE_URL: databaseUrl },
  encoding: 'utf8',
})
assert.equal(push.status, 0, `disposable db push failed: ${push.stderr || push.stdout}`)

start(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/research/dividend-low-vol-stock-v3/dlv3-u2-ui-real-api-server.ts'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(apiPort), DATABASE_URL: databaseUrl, DLV3_STAGE7B_ARTIFACT_ROOT: '' },
})
start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(uiPort), '--strictPort'], {
  cwd: frontendRoot,
  env: { ...process.env, VITE_API_BASE: apiBase, VITE_API_PROXY_TARGET: apiBase },
})
start(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/research/dividend-low-vol-stock-v3/dlv3-u2-ui-real-api-server.ts'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(missingApiPort), DATABASE_URL: databaseUrl, DLV3_STAGE7B_ARTIFACT_ROOT: resolve(tempRoot, 'missing-stage7b') },
})
start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(missingUiPort), '--strictPort'], {
  cwd: frontendRoot,
  env: { ...process.env, VITE_API_BASE: `http://127.0.0.1:${missingApiPort}`, VITE_API_PROXY_TARGET: `http://127.0.0.1:${missingApiPort}` },
})

let browser
try {
  await waitFor(`${apiBase}/health`)
  await waitFor(uiBase)
  await waitFor(`http://127.0.0.1:${missingApiPort}/health`)
  await waitFor(`http://127.0.0.1:${missingUiPort}`)

  const evidenceResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/maintenance/versions/U2/evidence?userId=default`)
  assert.equal(evidenceResponse.status, 200)
  const evidence = await evidenceResponse.json()
  assert.equal(evidence.path.length, 726)
  assert.deepEqual(evidence.benchmarkSeries.map((row) => [row.id, row.points.length]), [['B0', 726], ['B1', 726], ['P0', 726]])
  assert(Math.abs(evidence.benchmarkSeries[0].points.at(-1).cumulativeReturn - (-0.12108751264932327)) < 1e-12)
  assert(Math.abs(evidence.benchmarkSeries[1].points.at(-1).cumulativeReturn - 0.40632365335796217) < 1e-12)
  assert(Math.abs(evidence.benchmarkSeries[2].points.at(-1).cumulativeReturn - (-0.3109756097560976)) < 1e-12)
  assert.equal(evidence.analytics.rolling.length, 324)
  assert.equal(evidence.analytics.stress.length, 57)
  assert.equal(evidence.analytics.regime.dayCount, 726)
  assert.equal(evidence.analytics.concentration.structures.length, 63)

  browser = await chromium.launch({ headless: true })
  const viewports = [390, 768, 1440]
  const routes = ['/strategy-run/dividend-low-vol-v3', '/backtest?mode=dividend-low-vol-v3']
  let assertions = 12
  for (const width of viewports) {
    for (const route of routes) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } })
      const apiStatuses = []
      page.on('response', (response) => { if (response.url().includes('/api/v1/research/dividend-low-vol-v3/')) apiStatuses.push([response.url(), response.status()]) })
      const response = await page.goto(`${uiBase}${route}`, { waitUntil: 'domcontentloaded' })
      assert(response?.ok())
      await page.getByTestId(route.startsWith('/backtest') ? 'dlv3-backtest-workspace' : 'dlv3-strategy-workspace').waitFor({ timeout: 30_000 })
      await page.waitForTimeout(700)
      assert.equal(await page.getByText('后台服务正在准备').isVisible().catch(() => false), false)
      assert.equal(await page.getByText('U2 冻结历史：收益与回撤').count(), 1)
      assert.equal(await page.getByTestId('dlv3-u2-comparison-chart').count(), 1)
      const comparisonKeys = await page.getByTestId('dlv3-u2-comparison-legend').locator('[data-series-key]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-series-key')))
      assert.deepEqual(comparisonKeys, ['U2', 'B0', 'B1', 'P0'])
      assert(apiStatuses.length >= 4)
      assert(apiStatuses.every(([, status]) => status >= 200 && status < 300), JSON.stringify(apiStatuses))
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert(overflow <= 1, `viewport ${width} ${route} overflow ${overflow}`)
      assert.equal(await page.locator('[data-testid^="dlv3-state-"]').count(), 0)
      if (route.startsWith('/backtest')) {
        for (const chart of ['dlv3-rolling-chart', 'dlv3-stress-chart', 'dlv3-regime-chart', 'dlv3-concentration-attribution-chart']) assert.equal(await page.getByTestId(chart).count(), 1)
        assert.deepEqual(await page.getByTestId('dlv3-rolling-legend').locator('[data-series-key]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-series-key'))), ['R0', 'R1', 'R2'])
      }
      if (process.env.DLV3_UI_SCREENSHOT_DIR && width === 1440) await page.screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, route.startsWith('/backtest') ? 'backtest.png' : 'strategy.png'), fullPage: true })
      assertions += route.startsWith('/backtest') ? 14 : 9
      await page.close()
    }
  }

  const missingEvidenceResponse = await fetch(`http://127.0.0.1:${missingApiPort}/api/v1/research/dividend-low-vol-v3/maintenance/versions/U2/evidence?userId=default`)
  assert.equal(missingEvidenceResponse.status, 200)
  const missingEvidence = await missingEvidenceResponse.json()
  assert.equal(missingEvidence.path.length, 726)
  assert.equal(missingEvidence.analytics, null)
  const missingStudyResponse = await fetch(`http://127.0.0.1:${missingApiPort}/api/v1/research/dividend-low-vol-v3/studies?userId=default`)
  assert.equal(missingStudyResponse.status, 422)
  const missingPage = await browser.newPage({ viewport: { width: 390, height: 1000 } })
  await missingPage.goto(`http://127.0.0.1:${missingUiPort}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
  await missingPage.getByTestId('dlv3-backtest-workspace').waitFor({ timeout: 30_000 })
  await missingPage.waitForTimeout(700)
  assert.equal(await missingPage.getByText('后台服务正在准备').isVisible().catch(() => false), false)
  assert.equal(await missingPage.getByText('U2 冻结历史：收益与回撤').count(), 1)
  assert.equal(await missingPage.getByTestId('dlv3-u2-comparison-chart').count(), 1)
  assert.equal(await missingPage.getByTestId('dlv3-legacy-warning').count(), 1)
  assert.equal(await missingPage.getByText('机制诊断图暂不可用').count(), 1)
  assert((await missingPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1)
  await missingPage.close()
  assertions += 10
  process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-ui-browser.r1.v1', passed: assertions, failed: 0, skipped: 0, viewports, routes, actualApi: true, interceptedDlv3Requests: 0, historicalPoints: evidence.path.length })}\n`)
} finally {
  await browser?.close().catch(() => undefined)
  for (const child of children.reverse()) await stop(child)
  rmSync(tempRoot, { recursive: true, force: true })
}
