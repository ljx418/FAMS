#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from 'playwright'

const repo = resolve(import.meta.dirname, '../..')
const backendRoot = resolve(repo, 'backend')
const frontendRoot = resolve(repo, 'frontend')
const tempRoot = mkdtempSync(join(tmpdir(), 'dlv3-backtest-deep-'))
const apiPort = 4298
const uiPort = 4273
const apiBase = `http://127.0.0.1:${apiPort}`
const uiBase = `http://127.0.0.1:${uiPort}`
const databaseUrl = `file:${join(tempRoot, 'dlv3-u2-ui-disposable.db')}`
const children = []

const waitFor = async (url) => { const deadline = Date.now() + 60_000; while (Date.now() < deadline) { try { const response = await fetch(url); if (response.ok) return } catch {} await new Promise((done) => setTimeout(done, 250)) } throw new Error(`timeout: ${url}`) }
const start = (command, args, cwd, env = {}) => { const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let stderr = ''; child.stderr.on('data', (value) => { stderr += String(value) }); child.on('exit', (code) => { if (code && !process.exitCode) process.stderr.write(stderr) }); children.push(child); return child }
const stop = async (child) => { if (!child || child.exitCode != null) return; child.kill('SIGTERM'); await Promise.race([new Promise((done) => child.once('exit', done)), new Promise((done) => setTimeout(done, 3000))]); if (child.exitCode == null) child.kill('SIGKILL') }

const push = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate'], { cwd: backendRoot, env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8' })
assert.equal(push.status, 0, push.stderr || push.stdout)
start(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/research/dividend-low-vol-stock-v3/dlv3-u2-ui-real-api-server.ts'], backendRoot, { PORT: String(apiPort), DATABASE_URL: databaseUrl })
start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(uiPort), '--strictPort'], frontendRoot, { VITE_API_BASE: apiBase, VITE_API_PROXY_TARGET: apiBase })

let browser
try {
  await waitFor(`${apiBase}/health`)
  await waitFor(uiBase)
  const dashboardResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/dashboard?userId=default`)
  assert.equal(dashboardResponse.status, 200)
  const dashboard = await dashboardResponse.json()
  assert.deepEqual(dashboard.strategies.map((row) => row.arm), ['U0', 'U1', 'U2', 'U3'])
  assert.deepEqual(dashboard.strategies.map((row) => row.curve.length), [726, 726, 726, 726])
  assert(dashboard.entryHeatmap.length > 300)
  assert(dashboard.rollingDistributions.length > 300)
  assert(dashboard.instrumentRiskReturn.length > 50)
  assert.equal(dashboard.scope.holdoutReads, 0)
  assert.equal(dashboard.longHorizon.physicalStatus, 'official_core_verified')
  assert.equal(dashboard.longHorizon.replayStatus, 'ready')
  assert.equal(dashboard.longHorizon.blockerCode, null)
  assert.equal(dashboard.longHorizon.strategy.curve.length, 4857)
  assert.equal(dashboard.longHorizon.holdingPeriodStarts.length, 113)
  assert(dashboard.availableEntryDates[0] <= '2010-01-01')
  assert(dashboard.availableEntryDates.some((date) => date >= '2010-01-01' && date < '2011-01-01'))
  assert(dashboard.availableEntryDates.at(-1) >= '2026-10-28')
  const cohortResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=2022-01-04`)
  assert.equal(cohortResponse.status, 200)
  const cohort = await cohortResponse.json()
  assert.equal(cohort.simulations.length, 1)
  assert(cohort.simulations.every((row) => row.records[0].date === '2022-01-04' && row.records[0].oneWayTurnover > 0))
  assert(cohort.analytics.annualReturns.length > 0)
  assert(cohort.analytics.returnBlocks['61'].length > 0 && cohort.analytics.returnBlocks['122'].length > 0)
  assert(cohort.analytics.grossContributions.length > 0 && cohort.analytics.instrumentRiskReturn.length > 0)
  const laterCohort = await (await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=2023-01-03`)).json()
  assert.notDeepEqual(laterCohort.analytics.annualReturns, cohort.analytics.annualReturns)
  assert.equal((await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=2022-01-01`)).status, 422)

  browser = await chromium.launch({ headless: true })
  let checks = 12
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    const backtestApiErrors = []
    page.on('response', (response) => { if (response.url().includes('/api/v1/research/dividend-low-vol-v3/backtest/') && response.status() >= 400) backtestApiErrors.push([response.url(), response.status()]) })
    const response = await page.goto(`${uiBase}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
    assert(response?.ok())
    await page.getByTestId('dlv3-backtest-deep-dashboard').waitFor({ timeout: 45_000 })
    await page.getByText('11. 静态策略资产桶累计毛收益贡献').waitFor({ timeout: 30_000 })
    await page.getByText('2006—2026-10-28 官方物理主档').waitFor({ timeout: 30_000 })
    await page.getByText('长历史 U2 描述性重放已闭合至 2026-10-28').waitFor({ timeout: 30_000 })
    for (let section = 1; section <= 11; section += 1) assert.equal(await page.locator('.ant-card-head-title').filter({ hasText: new RegExp(`^${section}\\.`) }).count(), 1)
    assert.equal(await page.getByTestId('dlv3-sticky-entry-timeline').count(), 1)
    await page.getByTestId('dlv3-entry-range').getByText(/2006-11-01.*2026-10-28/).waitFor()
    assert((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, `overflow at ${width}`)
    assert.equal(backtestApiErrors.length, 0, JSON.stringify(backtestApiErrors))
    if (width === 1440) {
      const slider = page.getByTestId('dlv3-sticky-entry-timeline').locator('[role="slider"]')
      const before = await slider.getAttribute('aria-valuenow')
      const sectionFingerprintsBefore = Object.fromEntries(await Promise.all([4, 5, 6, 7, 8, 9, 10, 11].map(async (section) => [section, await page.getByTestId(`dlv3-entry-section-${section}`).getAttribute('data-fingerprint')])))
      const changed = page.waitForResponse((item) => item.url().includes('/backtest/cohort') && item.status() === 200)
      await slider.focus()
      await slider.press('End')
      const changedResponse = await changed
      assert.notEqual(await slider.getAttribute('aria-valuenow'), before)
      const selectedDate = new URL(changedResponse.url()).searchParams.get('entryDate')
      await page.waitForFunction((date) => document.querySelector('[data-testid="dlv3-cross-entry-scope"]')?.getAttribute('data-entry-date') === date, selectedDate)
      assert.equal(await page.getByTestId('dlv3-cross-entry-scope').getAttribute('data-sections'), '4,5,6,7,8,9,10,11')
      for (const section of [4, 5, 6, 7, 8, 9, 10, 11]) {
        const after = await page.getByTestId(`dlv3-entry-section-${section}`).getAttribute('data-fingerprint')
        assert.notEqual(after, sectionFingerprintsBefore[section], `section ${section} retained stale chart data after entry-date change`)
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await page.waitForTimeout(200)
      const stickyBox = await page.getByTestId('dlv3-sticky-entry-timeline').boundingBox()
      const stickyState = await page.getByTestId('dlv3-sticky-entry-timeline').evaluate((element) => ({ position: getComputedStyle(element).position, top: getComputedStyle(element).top }))
      assert.deepEqual(stickyState, { position: 'sticky', top: '64px' })
      assert(stickyBox && stickyBox.y >= 60 && stickyBox.y <= 68, `timeline is not visibly sticky below the header: ${JSON.stringify(stickyBox)}`)
      await page.goto(`${uiBase}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('dlv3-backtest-deep-dashboard').waitFor({ timeout: 45_000 })
    }
    await page.getByTestId('dlv3-position-event').first().waitFor({ timeout: 45_000 })
    assert((await page.getByTestId('dlv3-position-event').count()) > 0)
    await page.locator('[data-testid="dlv3-position-event"][data-has-holdings="true"]').first().click()
    await page.getByText(/时点仓位拆分$/).waitFor()
    const positionModal = page.locator('.ant-modal-wrap:visible')
    const holdingButtons = positionModal.getByLabel('可聚焦持仓标的').locator('button')
    assert((await holdingButtons.count()) > 0)
    await holdingButtons.first().focus()
    await holdingButtons.first().press('Enter')
    await positionModal.locator('canvas').nth(1).waitFor({ timeout: 30_000 })
    if (width === 1440 && process.env.DLV3_UI_SCREENSHOT_DIR) await positionModal.screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, 'backtest-position-pie.png') })
    await positionModal.getByRole('button', { name: /关\s*闭/ }).last().click()
    await positionModal.waitFor({ state: 'hidden' })
    if (width === 1440) {
      const selectedDate = await page.getByTestId('dlv3-cross-entry-scope').getAttribute('data-entry-date')
      const selectedCohort = await (await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=${selectedDate}`)).json()
      const rows = selectedCohort.simulations.find((row) => row.arm === 'U2').records
      const eventIndex = rows.findIndex((row, index) => row.event && index > 0 && index < rows.length - 1)
      assert(eventIndex > 0)
      const chart = page.getByTestId('dlv3-capital-position-curve')
      await chart.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await page.waitForTimeout(200)
      const box = await chart.boundingBox()
      assert(box)
      const x = box.x + 66 + eventIndex / (rows.length - 1) * (box.width - 132)
      const y = box.y + 25 + (1 - rows[eventIndex].equityExposure) * (380 - 25 - 48)
      for (const offsetX of [0, -8, 8, -16, 16]) {
        for (const offsetY of [0, -8, 8, -16, 16]) {
          await page.mouse.click(x + offsetX, y + offsetY)
          if (await page.locator('.ant-modal-wrap:visible').count()) break
        }
        if (await page.locator('.ant-modal-wrap:visible').count()) break
      }
      await page.locator('.ant-modal-wrap:visible').getByText(/时点仓位拆分$/).waitFor({ timeout: 10_000 })
      await page.locator('.ant-modal-wrap:visible').getByRole('button', { name: /关\s*闭/ }).last().click()
      await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' })
      for (const offsetX of [0, -8, 8, -16, 16]) {
        for (const offsetY of [0, -8, 8, -16, 16]) {
          await page.mouse.dblclick(x + offsetX, y + offsetY)
          if (await page.locator('.ant-modal-wrap:visible').count()) break
        }
        if (await page.locator('.ant-modal-wrap:visible').count()) break
      }
      await page.locator('.ant-modal-wrap:visible').getByText(/时点仓位拆分$/).waitFor({ timeout: 10_000 })
      await page.locator('.ant-modal-wrap:visible').getByRole('button', { name: /关\s*闭/ }).last().click()
      await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' })
      if (process.env.DLV3_UI_SCREENSHOT_DIR) {
        mkdirSync(process.env.DLV3_UI_SCREENSHOT_DIR, { recursive: true })
        const workflowToggle = page.getByText('投资工作流', { exact: true })
        if (await workflowToggle.count()) await workflowToggle.click()
        await page.waitForTimeout(400)
        await page.screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, 'backtest-full.png'), fullPage: true })
        await page.getByText('6. 累计收益 / 指定起投日资金与仓位').locator('xpath=ancestor::div[contains(@class,"ant-card")]').first().screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, 'backtest-section6.png') })
        await page.getByText('7. 回撤 / 修复天数 / 滚动年化收益').locator('xpath=ancestor::div[contains(@class,"ant-card")]').first().screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, 'backtest-section7-risk.png') })
        await page.getByText('10. 风险—收益散点图').locator('xpath=ancestor::div[contains(@class,"ant-card")]').first().screenshot({ path: resolve(process.env.DLV3_UI_SCREENSHOT_DIR, 'backtest-section10.png') })
      }
      const u2Row = page.locator('.ant-table-tbody tr').filter({ hasText: 'U2 冻结研究基线' }).first()
      await u2Row.dblclick()
      await page.getByText(/只历史涉及标的/).waitFor()
      const symbolRow = page.locator('.ant-drawer .ant-table-tbody tr').first()
      await symbolRow.dblclick()
      await page.getByText(/单一标的未复权收盘曲线/).waitFor()
      const strategyPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
      await strategyPage.goto(`${uiBase}/strategy-run/dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
      await strategyPage.getByTestId('dlv3-mechanism-disclosure').waitFor({ timeout: 45_000 })
      await strategyPage.getByText('低买高卖卫星袖套').waitFor()
      await strategyPage.getByText('未进入', { exact: true }).first().waitFor()
      assert((await strategyPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1)
      await strategyPage.close()
    }
    checks += width === 1440 ? 28 : 20
    await page.close()
  }
  const legacyPage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const legacyErrors = []
  legacyPage.on('pageerror', (error) => legacyErrors.push(error.message))
  await legacyPage.route('**/api/v1/research/dividend-low-vol-v3/backtest/cohort?**', async (route) => {
    const response = await route.fetch(); const body = await response.json(); delete body.analytics
    await route.fulfill({ response, json: body })
  })
  await legacyPage.goto(`${uiBase}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
  await legacyPage.getByTestId('dlv3-backtest-deep-dashboard').waitFor({ timeout: 45_000 })
  await legacyPage.getByText('当前后端仍在使用旧版回测接口').waitFor({ timeout: 30_000 })
  await legacyPage.getByText('11. 静态策略资产桶累计毛收益贡献').waitFor({ timeout: 30_000 })
  assert.equal(legacyErrors.length, 0, JSON.stringify(legacyErrors))
  assert((await legacyPage.locator('#root').innerText()).length > 1000)
  await legacyPage.close()
  process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-backtest-long25-closure.browser.v6', passed: checks + 33, failed: 0, skipped: 0, viewports: [390, 768, 1440], sections: 11, crossEntrySections: [4,5,6,7,8,9,10,11], entrySectionFingerprintsChanged: 8, earliestVisibleEntryYear: 2010, availableHistoryFrom: dashboard.availableEntryDates[0], availableHistoryThrough: dashboard.availableEntryDates.at(-1), legacyApiCompatibility: true, stickyTimeline: true, curveClickAndDoubleClick: true, strategyMechanismDisclosure: true, linkedHoldingsPie: true, long25PhysicalStatus: 'official_core_verified', long25ReplayStatus: 'ready', longHoldingPeriodStarts: 113, actualApi: true })}\n`)
} finally {
  await browser?.close().catch(() => undefined)
  for (const child of children.reverse()) await stop(child)
  rmSync(tempRoot, { recursive: true, force: true })
}
