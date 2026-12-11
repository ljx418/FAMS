#!/usr/bin/env node
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const apiBase = process.env.DLV3_LIVE_API_BASE || 'http://127.0.0.1:4000'
const uiBase = process.env.DLV3_LIVE_UI_BASE || 'http://127.0.0.1:3000'
const expectedFrontendPid = Number(process.env.DLV3_EXPECTED_FRONTEND_PID || 9910)

const controller = await (await fetch('http://127.0.0.1:4001/status')).json()
assert.equal(controller.frontend.pid, expectedFrontendPid)
assert.equal(controller.frontend.healthy, true)
assert.equal(controller.backend.healthy, true)

const dashboardResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/dashboard?userId=default`)
assert.equal(dashboardResponse.status, 200)
const dashboard = await dashboardResponse.json()
assert.deepEqual(dashboard.strategies.map((row) => row.arm), ['U0', 'U1', 'U2', 'U3'])
assert.deepEqual(dashboard.strategies.map((row) => row.curve.length), [726, 726, 726, 726])
assert.equal(dashboard.entryHeatmap.length, 356)
assert.equal(dashboard.rollingDistributions.length, 356)
assert(dashboard.instrumentRiskReturn.length > 50)
assert.equal(dashboard.scope.holdoutReads, 0)
assert.equal(dashboard.longHorizon.status, 'ready')
assert.equal(dashboard.longHorizon.physicalStatus, 'official_core_verified')
assert.equal(dashboard.longHorizon.replayStatus, 'ready')
assert.equal(dashboard.longHorizon.blockerCode, null)
assert.equal(dashboard.longHorizon.strategy.curve.length, 4857)
assert.equal(dashboard.longHorizon.holdingPeriodStarts.length, 113)
assert(dashboard.availableEntryDates[0] <= '2010-01-01')
assert(dashboard.availableEntryDates.some((date) => date >= '2010-01-01' && date < '2011-01-01'))
assert(dashboard.availableEntryDates.at(-1) >= '2026-10-28')
assert(dashboard.strategies.every((row) => row.riskSeries.length === 726 && row.returnBlocks['122'].length > 0))
assert(dashboard.instrumentMetadata.every((row) => row.name && row.industryName))

const cohortResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=2010-01-04`)
assert.equal(cohortResponse.status, 200)
const cohort = await cohortResponse.json()
assert.equal(cohort.simulations.length, 1)
assert.equal(cohort.simulations[0].arm, 'U2')
assert.equal(cohort.simulations[0].records[0].date, '2010-01-04')
assert.equal(cohort.simulations[0].records.at(-1).date, '2026-10-28')
assert(cohort.simulations[0].records.length >= 15 * 240)
assert.equal((await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/cohort?userId=default&entryDate=2022-01-01`)).status, 422)

const instrumentResponse = await fetch(`${apiBase}/api/v1/research/dividend-low-vol-v3/backtest/instruments/600015?userId=default`)
assert.equal(instrumentResponse.status, 200)
assert((await instrumentResponse.json()).points.length >= 726)

const browser = await chromium.launch({ headless: true })
let checks = 16
try {
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    const backtestApiErrors = []
    page.on('response', (response) => {
      if (response.url().includes('/api/v1/research/dividend-low-vol-v3/backtest/') && response.status() >= 400) {
        backtestApiErrors.push([response.url(), response.status()])
      }
    })
    const response = await page.goto(`${uiBase}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    assert(response?.ok())
    await page.getByTestId('dlv3-backtest-deep-dashboard').waitFor({ timeout: 60_000 })
    await page.getByText('11. 静态策略资产桶累计毛收益贡献').waitFor({ timeout: 30_000 })
    await page.getByText('2006—2026-10-28 官方物理主档').waitFor({ timeout: 30_000 })
    await page.getByText('长历史 U2 描述性重放已闭合至 2026-10-28').waitFor({ timeout: 30_000 })
    await page.getByTestId('dlv3-entry-range').getByText(/2006-11-01.*2026-10-28/).waitFor()
    for (let section = 1; section <= 11; section += 1) {
      assert.equal(await page.locator('.ant-card-head-title').filter({ hasText: new RegExp(`^${section}\\.`) }).count(), 1)
    }
    assert((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, `overflow at ${width}`)
    assert.equal(backtestApiErrors.length, 0, JSON.stringify(backtestApiErrors))

    if (width === 1440) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await page.waitForTimeout(200)
      const sticky = page.getByTestId('dlv3-sticky-entry-timeline')
      const stickyBox = await sticky.boundingBox()
      const stickyState = await sticky.evaluate((element) => ({ position: getComputedStyle(element).position, top: getComputedStyle(element).top }))
      assert.deepEqual(stickyState, { position: 'sticky', top: '64px' })
      assert(stickyBox && stickyBox.y >= 60 && stickyBox.y <= 68, `timeline is not visibly sticky: ${JSON.stringify(stickyBox)}`)
      await page.goto(`${uiBase}/backtest?mode=dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('dlv3-backtest-deep-dashboard').waitFor({ timeout: 60_000 })
    }

    const events = page.getByTestId('dlv3-position-event')
    await events.first().waitFor({ timeout: 30_000 })
    assert((await events.count()) > 0)
    await page.locator('[data-testid="dlv3-position-event"][data-has-holdings="true"]').first().click()
    const positionModal = page.locator('.ant-modal-wrap:visible')
    await positionModal.getByText(/时点仓位拆分$/).waitFor()
    const holdingButtons = positionModal.getByLabel('可聚焦持仓标的').locator('button')
    assert((await holdingButtons.count()) > 0)
    await holdingButtons.first().focus()
    await holdingButtons.first().press('Enter')
    await positionModal.locator('canvas').nth(1).waitFor({ timeout: 30_000 })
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
      for (const action of ['click', 'dblclick']) {
        for (const offsetX of [0, -8, 8, -16, 16]) {
          for (const offsetY of [0, -8, 8, -16, 16]) {
            await page.mouse[action](x + offsetX, y + offsetY)
            if (await page.locator('.ant-modal-wrap:visible').count()) break
          }
          if (await page.locator('.ant-modal-wrap:visible').count()) break
        }
        await page.locator('.ant-modal-wrap:visible').getByText(/时点仓位拆分$/).waitFor({ timeout: 10_000 })
        await page.locator('.ant-modal-wrap:visible').getByRole('button', { name: /关\s*闭/ }).last().click()
        await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' })
      }
      await page.locator('.ant-table-tbody tr').filter({ hasText: 'U2 冻结研究基线' }).first().dblclick()
      const drawer = page.locator('.ant-drawer:visible')
      await drawer.getByText(/只历史涉及标的/).waitFor()
      await drawer.locator('.ant-table-tbody tr').first().dblclick()
      const instrumentModal = page.locator('.ant-modal-wrap:visible')
      await instrumentModal.getByText(/单一标的未复权收盘曲线/).waitFor({ timeout: 30_000 })
      await instrumentModal.getByRole('button', { name: /关\s*闭/ }).last().click()
      await instrumentModal.waitFor({ state: 'hidden' })
      const strategyPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
      await strategyPage.goto(`${uiBase}/strategy-run/dividend-low-vol-v3`, { waitUntil: 'domcontentloaded' })
      await strategyPage.getByTestId('dlv3-mechanism-disclosure').waitFor({ timeout: 45_000 })
      await strategyPage.getByText('低买高卖卫星袖套').waitFor()
      await strategyPage.close()
    }
    checks += 16
    process.stdout.write(`viewport ${width}: PASS\n`)
    await page.close()
  }
} finally {
  await browser.close()
}

const finalController = await (await fetch('http://127.0.0.1:4001/status')).json()
assert.equal(finalController.frontend.pid, expectedFrontendPid)
assert.equal(finalController.frontend.healthy, true)
assert.equal(finalController.backend.healthy, true)
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-backtest-long25-closure.live.v2', passed: checks + 12, failed: 0, skipped: 0, viewports: [390, 768, 1440], sections: 11, earliestVisibleEntryYear: 2010, availableHistoryFrom: dashboard.availableEntryDates[0], availableHistoryThrough: dashboard.availableEntryDates.at(-1), cohort2010TradingDays: cohort.simulations[0].records.length, stickyTimeline: true, curveClickAndDoubleClick: true, strategyMechanismDisclosure: true, linkedHoldingsPie: true, riskSeries: ['drawdown', 'recoveryTradingDays', 'rollingAnnualizedReturn'], actualApi: true, frontendPid: finalController.frontend.pid, backendPid: finalController.backend.pid })}\n`)
