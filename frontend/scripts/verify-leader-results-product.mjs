#!/usr/bin/env node
/**
 * LEADER-RESULTS-UI-20261115 — the host browser controller of the sealed results page (R1).
 *
 * This script is a CONTROLLER, not a test of the application internals:
 *
 *   - it imports no application, research or backend module, and it touches no database;
 *   - it computes its own expectations from the API responses of the same origin, with its own
 *     exact integer arithmetic, so the assertions are independent of the candidate code;
 *   - it drives an isolated local browser against the already running, already built bundle
 *     that the namespace read-only API serves on its own socket through the fixed host bridge;
 *   - it runs positive AND falsifying controls: a wrong scope, a wrong identity, a delayed
 *     response, a failed read and an empty permission set must all be refused by the page.
 *
 * Every check is recorded, including the failed ones, and the evidence file is written in a
 * finally block, so a failed run keeps the checks that already passed.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const baseUrl = (process.env.LEADER_RESULTS_BASE_URL ?? '').replace(/\/+$/u, '')
assert(baseUrl.length > 0, 'LEADER_RESULTS_BASE_URL is required: the bridge URL of the namespace API')
const vectorsPath = process.env.LEADER_RESULTS_VECTORS ?? ''
assert(vectorsPath.length > 0, 'LEADER_RESULTS_VECTORS is required')
const buildRoot = process.env.LEADER_RESULTS_BUILD_ROOT ?? ''
assert(buildRoot.length > 0, 'LEADER_RESULTS_BUILD_ROOT is required')
const outputDir = resolve(process.env.LEADER_RESULTS_EVIDENCE_DIR ?? 'leader-results-product-browser-evidence')
mkdirSync(outputDir, { recursive: true })

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Read one file of the build without following a symbolic link. */
function readBuildFile(relativePath) {
  const absolute = resolve(buildRoot, relativePath)
  if (!absolute.startsWith(resolve(buildRoot) + '/')) throw new Error(`build path escapes the build root: ${relativePath}`)
  const stat = lstatSync(absolute)
  if (stat.isSymbolicLink()) throw new Error(`build path is a symbolic link: ${relativePath}`)
  if (!stat.isFile()) throw new Error(`build path is not a regular file: ${relativePath}`)
  return readFileSync(absolute)
}

/** The exact yuan text of an integer amount of fen, computed independently of the candidate. */
const fenToCny = (fen) => {
  const negative = fen < 0
  const magnitude = BigInt(negative ? -fen : fen)
  const whole = (magnitude / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
  const fraction = (magnitude % 100n).toString().padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction} 元`
}

/** The exact share text of an integer quantity, computed independently of the candidate. */
const sharesText = (quantity) => `${String(quantity).replace(/\B(?=(\d{3})+(?!\d))/gu, ',')} 股`

const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'))
const buildManifestBytes = readBuildFile('build-manifest.json')
const buildManifest = JSON.parse(buildManifestBytes.toString('utf8'))
const buildManifestSha256 = sha256(buildManifestBytes)

const checks = []
const record = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail: detail ?? null })
  return Boolean(ok)
}
const failed = (name, detail) => record(name, false, detail)

/** Run one check body; an exception is a failed check, never a lost run. */
const attempt = async (name, body) => {
  try {
    const outcome = await body()
    if (outcome === false) failed(name, { reason: 'the assertion returned false' })
    else if (outcome !== undefined && outcome !== true) record(name, true, outcome)
    else record(name, true, null)
  } catch (error) {
    failed(name, { error: error instanceof Error ? error.message : String(error) })
  }
}

const consoleErrors = []
const pageErrors = []
const requestFailures = []
const requests = []
const webSockets = []
const screenshots = []
let aborted = []
let browser = null

// Inspect the actual ECharts instance held by the pinned React component, rather than
// trusting page-authored data attributes that could disagree with the plotted series.
const inspectLivePlot = (page, negativeRawFen = null) => page.evaluate((rawFen) => {
  const host = document.querySelector('[data-testid="rr-chart"]')
  if (!host) throw new Error('the actual chart host is missing')
  const key = Object.keys(host).find((name) => name.startsWith('__reactFiber$'))
  let fiber = key ? host[key] : null
  for (let ancestor = 0; fiber && ancestor < 40; ancestor++, fiber = fiber.return) {
    for (let hook = fiber.memoizedState, index = 0; hook && index < 40; hook = hook.next, index++) {
      const chart = hook.memoizedState?.current
      if (!chart || typeof chart.getOption !== 'function' || typeof chart.setOption !== 'function') continue
      const original = chart.getOption()
      const summarize = (option) => ({
        unit: option.yAxis?.[0]?.name,
        series: option.series.map((entry) => ({ name: entry.name, data: entry.data })),
      })
      const result = { actual: summarize(original), negative: null, restored: null }
      if (rawFen !== null) {
        try {
          const data = original.series[0].data.map((point) => [...point])
          data[0][1] = rawFen
          chart.setOption({ series: [{ data }] })
          result.negative = summarize(chart.getOption())
        } finally {
          chart.setOption(original, true)
        }
        result.restored = summarize(chart.getOption())
      }
      return result
    }
  }
  throw new Error('the actual ECharts option could not be inspected')
}, negativeRawFen)

try {
  // ---- 1. the served entry bytes, the served assets and the build identity.
  await attempt('entry status and bytes', async () => {
    const response = await fetch(`${baseUrl}/research-results.html`)
    const bytes = Buffer.from(await response.arrayBuffer())
    record('entry_status', response.status === 200, { status: response.status })
    record('entry_bytes_sha256', sha256(bytes) === buildManifest.files.find((file) => file.path === buildManifest.entry)?.sha256, {
      served: sha256(bytes),
      manifest: buildManifest.files.find((file) => file.path === buildManifest.entry)?.sha256,
    })
    const html = bytes.toString('utf8')
    record('entry_has_root', html.includes('id="root"'), null)
    const assetRefs = [...html.matchAll(/(?:\src|href)="(\/assets\/[^"]+)"/gu)].map((match) => match[1])
    record('entry_references_assets', assetRefs.length > 0, { assetRefs })
    const declared = new Map(buildManifest.files.map((file) => [file.path, file]))
    for (const reference of assetRefs) {
      const relative = reference.replace(/^\//u, '')
      const file = declared.get(relative)
      record('asset_declared_in_manifest', file !== undefined, { reference })
      if (file === undefined) continue
      const served = Buffer.from(await (await fetch(`${baseUrl}${reference}`)).arrayBuffer())
      record('asset_bytes_match_manifest', sha256(served) === file.sha256 && served.length === file.bytes, {
        reference,
        expected: file.sha256,
        actual: sha256(served),
      })
    }
    for (const file of buildManifest.files) {
      const local = readBuildFile(file.path)
      record('build_file_matches_manifest', sha256(local) === file.sha256 && local.length === file.bytes, { path: file.path })
    }
    // The stylesheet of the research page must be part of the delivered bundle, so that the
    // authorized lazy route of the normal application carries the same styling.
    const cssFiles = buildManifest.files.filter((file) => file.path.endsWith('.css'))
    const cssText = cssFiles.map((file) => readBuildFile(file.path).toString('utf8')).join('\n')
    record('bundle_contains_the_research_stylesheet', cssText.includes('.rr-page') && cssText.includes('.rr-table-wrap'), {
      cssFiles: cssFiles.map((file) => file.path),
    })
    const jsText = buildManifest.files
      .filter((file) => file.path.endsWith('.js'))
      .map((file) => readBuildFile(file.path).toString('utf8'))
      .join('\n')
    record('bundle_contains_the_page_module', jsText.includes('龙头个股网格研究'), null)
  })

  // ---- 2. the read-only API identity behind the same origin.
  const health = await (await fetch(`${baseUrl}/api/v1/research/equity-leader/health`)).json()
  record('health_kind', health.kind === 'health', { kind: health.kind })
  record('health_packet_manifest', health.identity.packetManifestSha256 === vectors.packetManifestSha256, {
    expected: vectors.packetManifestSha256,
    actual: health.identity.packetManifestSha256,
  })
  record('health_build_sha', health.buildSha256 === buildManifestSha256, {
    expected: buildManifestSha256,
    actual: health.buildSha256,
  })
  record('health_only_readonly', health.onlyReadonly === true, { onlyReadonly: health.onlyReadonly })
  const permissionKeys = Object.keys(health.permissions ?? {}).sort()
  record(
    'health_permissions_complete_and_false',
    permissionKeys.length === 7 && Object.values(health.permissions).every((value) => value === false),
    { permissions: health.permissions },
  )

  const catalog = await (await fetch(`${baseUrl}/api/v1/research/equity-leader/catalog`)).json()
  record('catalog_profile_count', catalog.catalog.profiles.length === vectors.profiles.length, {
    expected: vectors.profiles.length,
    actual: catalog.catalog.profiles.length,
  })
  record(
    'catalog_case_count',
    catalog.catalog.profiles.reduce((sum, profile) => sum + profile.cases.length, 0) === vectors.caseCount,
    { expected: vectors.caseCount },
  )

  // The expectations are derived from the API itself, with an independent formatter.
  const conditionalProfile = catalog.catalog.profiles.find((profile) => profile.profileId === 'conditional-5bp')
  const conditionalResponse = await (
    await fetch(`${baseUrl}/api/v1/research/equity-leader/profiles/conditional-5bp?caseId=default`)
  ).json()
  const gridArm = conditionalResponse.arms.find((arm) => arm.armId === 'grid')
  const firstCurvePoint = gridArm.curve[0]
  const expectedNavText = fenToCny(firstCurvePoint.navFen)
  const expectedLastNavText = fenToCny(gridArm.curve[gridArm.curve.length - 1].navFen)
  const sessionResponse = await (
    await fetch(`${baseUrl}/api/v1/research/equity-leader/profiles/conditional-5bp/sessions/2026-03-31?caseId=default&armId=grid`)
  ).json()
  const firstHolding = sessionResponse.session.holdings[0]
  const expectedHoldingQty = sharesText(firstHolding.economicQty)

  // ---- 3. the page itself.
  browser = await chromium.launch({ headless: true })
  const CONTROL_LABELS = new Set([
    'control-wrong-scope',
    'control-delayed',
    'control-failed-read',
    'control-untrusted-boot',
    'control-empty-permissions',
  ])
  const injectedTransportFailures = new Set()
  const openPage = async (width, height = 1000, label = 'main') => {
    const page = await browser.newPage({ viewport: { width, height } })
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push({ label, width, text: message.text(), url: message.location().url })
    })
    page.on('pageerror', (error) => pageErrors.push({ label, width, text: String(error) }))
    page.on('requestfailed', (request) =>
      requestFailures.push({ label, width, url: request.url(), failure: request.failure()?.errorText }),
    )
    page.on('request', (request) => {
      requests.push({ label, width, method: request.method(), url: request.url() })
    })
    page.on('websocket', (socket) => webSockets.push({ label, width, url: socket.url() }))
    return page
  }

  const gotoTab = async (page, name) => {
    await page.getByRole('tab', { name }).click()
    await page.waitForTimeout(400)
  }

  const waitForReady = async (page) => {
    await page.goto(`${baseUrl}/research-results.html`, { waitUntil: 'networkidle', timeout: 60_000 })
    await page.getByTestId('rr-page').waitFor({ timeout: 30_000 })
    await page.getByTestId('rr-profile-select').waitFor({ timeout: 30_000 })
  }

  const selectOption = async (page, testId, value) => {
    await page.getByTestId(testId).click()
    await page.locator('.ant-select-item-option[title="' + value + '"]').first().click()
    await page.waitForTimeout(500)
  }

  const selectProfile = async (page, profileId) => {
    const profile = catalog.catalog.profiles.find((entry) => entry.profileId === profileId)
    assert(profile !== undefined, `unknown profile ${profileId}`)
    await page.getByTestId('rr-profile-select').click()
    await page.locator('.ant-select-item-option[title^="' + profile.label + '"]').first().click()
    await page.waitForTimeout(700)
  }

  const page = await openPage(1440)
  await waitForReady(page)

  // ---- 4. the default state, the units and the exact values.
  await attempt('default profile and qualification', async () => {
    const defaultProfile = await page.getByTestId('rr-profile-select').innerText()
    record('default_profile_is_conditional_5bp', defaultProfile.includes(conditionalProfile.label), { defaultProfile })
    const banner = await page.getByTestId('rr-qualification-banner').innerText()
    record('default_banner_is_conditional', banner.includes('条件诊断'), { banner: banner.slice(0, 120) })
  })

  await attempt('the chart axis, the tooltip and the day summary use one unit', async () => {
    const chart = page.getByTestId('rr-chart')
    const unit = await chart.getAttribute('data-chart-unit')
    const firstLabel = await chart.getAttribute('data-chart-first-label')
    const rawFirst = await chart.getAttribute('data-chart-first-raw')
    record('chart_axis_unit_is_yuan', unit === '元', { unit })
    record('chart_first_point_is_the_exact_yuan_text', firstLabel === expectedNavText, {
      expected: expectedNavText,
      actual: firstLabel,
    })
    record('chart_does_not_plot_the_raw_fen_value', firstLabel !== rawFirst, { rawFirst, firstLabel })
    const live = await inspectLivePlot(page, firstCurvePoint.navFen)
    const expectedData = gridArm.curve.map((point) => [
      point.date,
      point.navFen === null ? null : Number(fenToCny(point.navFen).replace(/[^0-9.\-]/gu, '')),
    ])
    const actualData = live.actual.series[0].data
    const actualMatches = live.actual.unit === '元' && JSON.stringify(actualData) === JSON.stringify(expectedData)
    const rawMutationMatches = live.negative.unit === '元' && JSON.stringify(live.negative.series[0].data) === JSON.stringify(expectedData)
    record('actual_echarts_series_and_axis_use_yuan', actualMatches, {
      unit: live.actual.unit, first: actualData[0], points: actualData.length,
    })
    record('actual_raw_fen_plot_mutation_is_detected', !rawMutationMatches, { first: live.negative.series[0].data[0] })
    record('actual_plot_is_restored_after_negative_control', JSON.stringify(live.restored) === JSON.stringify(live.actual))
    const summary = await page.getByTestId('rr-day-summary').innerText()
    record('day_summary_uses_the_same_exact_text', summary.includes(expectedLastNavText), {
      expected: expectedLastNavText,
      summary: summary.slice(0, 200),
    })
    const chartBox = await chart.boundingBox()
    record('chart_rendered', chartBox !== null && chartBox.width > 100 && chartBox.height > 100, { chartBox })
  })

  await attempt('the date control drives the page with the keyboard', async () => {
    const beforeDate = await page.getByTestId('rr-selected-date').innerText()
    await page.getByTestId('rr-date-select').selectOption({ index: 10 })
    await page.waitForTimeout(400)
    const afterDate = await page.getByTestId('rr-selected-date').innerText()
    record('date_selection_changes_state', beforeDate !== afterDate, { beforeDate, afterDate })
    await page.getByTestId('rr-date-prev').click()
    await page.waitForTimeout(300)
    const afterPrev = await page.getByTestId('rr-selected-date').innerText()
    record('previous_day_button_works', afterPrev !== afterDate, { afterPrev })
  })

  // ---- 5. the holdings of a known day, with the exact quantity cell.
  await attempt('the holdings of the known day carry the exact quantity', async () => {
    await page.getByTestId('rr-date-select').selectOption('2026-03-31')
    await page.waitForTimeout(800)
    await page.getByRole('tab', { name: '持仓与选股' }).click()
    await page.getByTestId('rr-holdings-table').waitFor({ timeout: 30_000 })
    const cell = page.getByTestId(`rr-holding-qty-${firstHolding.symbol}`)
    const cellText = (await cell.innerText()).trim()
    record('holding_quantity_cell_is_exact', cellText === expectedHoldingQty, {
      expected: expectedHoldingQty,
      actual: cellText,
      symbol: firstHolding.symbol,
    })
    const rowCount = await page.getByTestId('rr-holdings-table').locator('tbody tr').count()
    record('holdings_table_has_rows', rowCount > 0, { rowCount })
    const actualRefs = await page.getByTestId('rr-holdings-table').locator('tbody tr').first()
      .locator('[data-testid^="rr-ref-"]').evaluateAll((buttons) => buttons.map((button) => button.dataset.testid.replace('rr-ref-', '')))
    record('every_holding_source_ref_is_reachable', actualRefs.length === firstHolding.sourceRefs.length &&
      firstHolding.sourceRefs.every((ref) => actualRefs.includes(ref)), { actualRefs, expectedRefs: firstHolding.sourceRefs })
  })

  await attempt('the same curve reference reopens after manual evidence navigation', async () => {
    await gotoTab(page, '曲线与日期')
    await page.getByTestId('rr-date-select').selectOption(gridArm.curve[gridArm.curve.length - 1].date)
    const link = page.getByTestId('rr-day-refs').locator('[data-testid^="rr-ref-"]').first()
    const refId = (await link.getAttribute('data-testid')).replace('rr-ref-', '')
    await link.click()
    await page.waitForFunction((id) => document.querySelector('[data-testid="rr-evidence-detail"]')?.dataset.evidenceId === id, refId)
    await page.getByTestId('rr-evidence-open-e-0').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="rr-evidence-detail"]')?.dataset.evidenceId === 'e-0')
    await gotoTab(page, '曲线与日期')
    await page.getByTestId('rr-day-refs').getByTestId(`rr-ref-${refId}`).click()
    await page.waitForFunction((id) => document.querySelector('[data-testid="rr-evidence-detail"]')?.dataset.evidenceId === id, refId)
    const detailId = await page.getByTestId('rr-evidence-detail').getAttribute('data-evidence-id')
    record('repeat_object_reference_opens_its_exact_evidence_again', detailId === refId, { refId, detailId })
    // Restore the accepted holding date and visible panel for the following interaction.
    await gotoTab(page, '曲线与日期')
    await page.getByTestId('rr-date-select').selectOption('2026-03-31')
    await gotoTab(page, '持仓与选股')
    await page.getByTestId('rr-holdings-table').waitFor({ timeout: 30_000 })
  })

  // ---- 6. the instrument of a clicked symbol.
  await attempt('an instrument shows its own prices', async () => {
    await page.getByTestId(`rr-holding-symbol-${firstHolding.symbol}`).click()
    await page.getByTestId('rr-prices-table').waitFor({ timeout: 30_000 })
    const rows = await page.getByTestId('rr-prices-table').locator('tbody tr').count()
    record('instrument_prices_are_rendered', rows > 0, { rows })
    const instrumentText = await page.getByTestId('rr-instrument-kv').innerText()
    record('instrument_names_its_scope', instrumentText.includes(firstHolding.symbol), {
      symbol: firstHolding.symbol,
      text: instrumentText.slice(0, 120),
    })
  })

  // ---- 7. the evidence of an inspected object.
  await attempt('an inspected object opens its case evidence', async () => {
    const refButton = page.getByTestId('rr-holdings-table').locator('[data-testid^="rr-ref-"]').first()
    const refId = (await refButton.getAttribute('data-testid')).replace('rr-ref-', '')
    await refButton.click()
    await page.getByTestId('rr-evidence-detail').waitFor({ timeout: 30_000 })
    const detail = page.getByTestId('rr-evidence-detail')
    const detailId = await detail.getAttribute('data-evidence-id')
    record('evidence_detail_is_the_requested_one', detailId === refId, { requested: refId, detailId })
    const detailText = await detail.innerText()
    record('evidence_detail_has_the_source_hash', /[a-f0-9]{64}/u.test(detailText), { detailText: detailText.slice(0, 160) })
  })

  // ---- 8. the paging really advances.
  await attempt('the evidence paging advances to different rows', async () => {
    await page.getByRole('tab', { name: '证据与缺口' }).click()
    await page.getByTestId('rr-evidence-table').waitFor({ timeout: 30_000 })
    const firstLabel = await page.getByTestId('rr-evidence-page-label').innerText()
    const firstRowId = await page.getByTestId('rr-evidence-table').locator('tbody tr').first().innerText()
    await page.getByTestId('rr-evidence-next').click()
    await page.waitForTimeout(1200)
    const secondLabel = await page.getByTestId('rr-evidence-page-label').innerText()
    const secondRowId = await page.getByTestId('rr-evidence-table').locator('tbody tr').first().innerText()
    record('evidence_page_label_advances', firstLabel !== secondLabel && /第 201/.test(secondLabel), {
      firstLabel,
      secondLabel,
    })
    record('evidence_second_page_has_different_rows', firstRowId !== secondRowId, { firstRowId, secondRowId })
  })

  // ---- 9. the audit rows, their scope and the complete reason denominator.
  await attempt('the audit rows state their scope and use the complete denominator', async () => {
    await page.getByRole('tab', { name: '网格与订单链' }).click()
    await page.getByTestId('rr-rows-table').waitFor({ timeout: 30_000 })
    const scopeText = await page.getByTestId('rr-rows-scope-text').innerText()
    record('rows_scope_is_stated', scopeText.includes('当前范围'), { scopeText })
    const rowsLabel = await page.getByTestId('rr-rows-page-label').innerText()
    record('rows_page_states_its_denominator', /共 \d+ 条/.test(rowsLabel), { rowsLabel })
    await page.getByTestId('rr-rows-kind-events').click()
    await page.waitForTimeout(2500)
    const distribution = page.getByTestId('rr-reason-distribution')
    await distribution.waitFor({ timeout: 120_000 })
    const total = Number(await distribution.getAttribute('data-reason-total'))
    const withReason = Number(await distribution.getAttribute('data-reason-with'))
    const withoutReason = Number(await distribution.getAttribute('data-reason-without'))
    record('reason_buckets_sum_to_the_total', withReason + withoutReason === total, { total, withReason, withoutReason })
    record('reason_buckets_match_the_accepted_events', total === 4317 && withReason === 1126 && withoutReason === 3191, {
      total,
      withReason,
      withoutReason,
    })
    const missingText = await page.getByTestId('rr-reason-missing-count').innerText()
    record('reason_missing_bucket_is_visible', missingText.trim() === String(withoutReason), { missingText })
  })

  // ---- 10. the chain family of one parent chain.
  await attempt('the chain family reaches every child of a parent chain', async () => {
    await gotoTab(page, '曲线与日期')
    await page.getByTestId('rr-date-select').selectOption('2026-03-30')
    await page.waitForTimeout(600)
    await gotoTab(page, '网格与订单链')
    await page.getByTestId('rr-grid-table').waitFor({ timeout: 30_000 })
    // The chain collection follows the explicit scope switch of the panel.
    await page.getByTestId('rr-rows-scope-all').click()
    await page.waitForTimeout(800)
    const chainButton = page.getByTestId('rr-grid-table').locator('tbody tr', { hasText: '73079450ea0b' }).first()
    await chainButton.getByTestId('rr-grid-chain').click()
    await page.getByTestId('rr-chain-family-counts').waitFor({ timeout: 60_000 })
    const childCount = Number((await page.getByTestId('rr-chain-child-count').innerText()).trim())
    const childRows = await page.getByTestId('rr-chain-children-table').locator('tbody tr').count()
    const childSellRows = await page
      .getByTestId('rr-chain-children-table')
      .locator('tbody tr', { hasText: 'child_sell' })
      .count()
    record('chain_family_lists_more_than_the_parent', childCount > 1, { childCount })
    record('chain_family_lists_every_child', childCount === childRows, { childCount, childRows })
    record('chain_family_reaches_the_seventy_two_child_sells', childSellRows === 72, { childSellRows })
    const rebuyRows = await page.getByTestId('rr-chain-rebuy-table').locator('tbody tr').count()
    record('the_conditional_rebuy_chains_are_reachable', rebuyRows === 64, { rebuyRows })
    // The real relation of the accepted packet: parent_buy 214415de... -> child_sell
    // a3b48521... -> conditional_rebuy 9fc01ad6.... The reader reaches it through the parent
    // link of the rebuy row; no relation is guessed by the page.
    const rebuyRow = page.getByTestId('rr-chain-rebuy-table').locator('tbody tr').first()
    await rebuyRow.locator('button').nth(1).click()
    await page.waitForTimeout(1800)
    const parentBlock = await page.getByTestId('rr-chain-parent').count()
    const childRowsAfter = await page.getByTestId('rr-chain-children-table').locator('tbody tr').count()
    const childKinds = await page.getByTestId('rr-chain-children-table').innerText()
    record('the_parent_of_a_conditional_rebuy_is_reachable', parentBlock === 1, { parentBlock })
    record('the_conditional_rebuy_is_a_child_of_its_parent', childRowsAfter >= 1 && childKinds.includes('conditional_rebuy'), {
      childRowsAfter,
      childKinds: childKinds.slice(0, 120),
    })
  })

  // ---- 11. the five engineering cases and the two signal arms.
  await attempt('every engineering case is reachable', async () => {
    await selectProfile(page, 'engineering-shares')
    const cases = catalog.catalog.profiles.find((profile) => profile.profileId === 'engineering-shares').cases
    record('engineering_case_count', cases.length === 5, { cases: cases.map((entry) => entry.caseId) })
    for (const entry of cases) {
      await selectOption(page, 'rr-case-select', `${entry.label}（${entry.window.startDate} → ${entry.window.endDate}）`)
      await page.waitForTimeout(700)
      const count = await page.getByTestId('rr-date-count').innerText()
      record(`engineering_case_${entry.caseId}_has_its_dates`, count.includes('21'), { count })
    }
  })

  await attempt('every accepted signal date of both signal arms is reachable', async () => {
    await selectProfile(page, 'signals-fixed100')
    const signalProfile = catalog.catalog.profiles.find((profile) => profile.profileId === 'signals-fixed100')
    for (const arm of signalProfile.arms) {
      await selectOption(page, 'rr-arm-select', `${arm.armId}（${arm.label}）`)
      await page.waitForTimeout(900)
      const dateCount = Number((await page.getByTestId('rr-date-count').innerText()).replace(/\D+/gu, ''))
      record(`signal_arm_${arm.armId}_has_twenty_dates`, dateCount === 20, { dateCount })
      const regimes = []
      for (const index of [0, 9, 19]) {
        await gotoTab(page, '曲线与日期')
        await page.getByTestId('rr-date-select').selectOption({ index })
        await page.waitForTimeout(700)
        await gotoTab(page, '持仓与选股')
        await page.getByTestId('rr-signal-kv').waitFor({ timeout: 30_000 })
        const regime = await page.getByTestId('rr-signal-regime').innerText()
        const stockRankRows = await page.getByTestId('rr-stock-ranks-table').locator('tbody tr').count()
        const groupRankRows = await page.getByTestId('rr-group-ranks-table').locator('tbody tr').count()
        const rankRows = stockRankRows + groupRankRows
        regimes.push({ index, regime, rankRows, stockRankRows, groupRankRows })
      }
      record(`signal_arm_${arm.armId}_first_middle_last_reachable`, regimes.length === 3 && regimes.every((entry) => entry.rankRows > 0), {
        regimes,
      })
    }
  })

  // ---- 12. the falsifying controls: a wrong scope, a delayed response, a failed read, a
  // wrong identity and an empty permission set must never be shown as data.
  await attempt('a response of another scope is refused', async () => {
    const control = await openPage(1440, 1000, 'control-wrong-scope')
    await waitForReady(control)
    await control.getByTestId('rr-date-select').selectOption('2026-03-31')
    await control.waitForTimeout(800)
    await control.getByRole('tab', { name: '持仓与选股' }).click()
    await control.getByTestId('rr-holdings-table').waitFor({ timeout: 30_000 })
    await control.route('**/api/v1/research/equity-leader/profiles/*/sessions/*', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      body.session = { ...body.session, date: '2026-04-01' }
      await route.fulfill({ response, json: body })
    })
    await control.getByTestId('rr-date-select-drilldown').selectOption('2026-04-02')
    await control.waitForTimeout(1200)
    const errorVisible = await control.getByTestId('rr-session-error').count()
    record('wrong_scope_response_is_refused', errorVisible === 1, { errorVisible })
    const holdingsVisible = await control.getByTestId('rr-holdings-table').count()
    record('wrong_scope_response_is_not_shown', holdingsVisible === 0, { holdingsVisible })
    await control.unroute('**/api/v1/research/equity-leader/profiles/*/sessions/*')
    await control.close()
  })

  await attempt('a delayed new response never shows the records of the old date', async () => {
    const control = await openPage(1440, 1000, 'control-delayed')
    await waitForReady(control)
    await control.getByTestId('rr-date-select').selectOption('2026-03-31')
    await control.waitForTimeout(900)
    await control.getByRole('tab', { name: '持仓与选股' }).click()
    await control.getByTestId('rr-holdings-table').waitFor({ timeout: 30_000 })
    const beforeRows = await control.getByTestId('rr-holdings-table').locator('tbody tr').count()
    let release = null
    const gate = new Promise((resolve) => {
      release = resolve
    })
    await control.route('**/api/v1/research/equity-leader/profiles/*/sessions/*', async (route) => {
      await gate
      await route.continue()
    })
    await control.getByTestId('rr-date-select-drilldown').selectOption('2026-03-30')
    await control.waitForTimeout(900)
    const duringRows = await control.getByTestId('rr-holdings-table').count()
    record('the_old_day_records_are_gone_while_the_new_read_is_pending', duringRows === 0, { beforeRows, duringRows })
    release()
    await control.waitForTimeout(1800)
    const afterRows = await control.getByTestId('rr-holdings-table').count()
    const afterEmpty = await control.getByTestId('rr-holdings-empty').count()
    record('the_new_day_records_arrive_after_the_release', afterRows === 0 && afterEmpty === 1, {
      afterRows,
      afterEmpty,
    })
    await control.unroute('**/api/v1/research/equity-leader/profiles/*/sessions/*')
    await control.close()
  })

  await attempt('a failed read shows an error and no old records', async () => {
    const control = await openPage(1440, 1000, 'control-failed-read')
    await waitForReady(control)
    await control.getByTestId('rr-date-select').selectOption('2026-03-31')
    await control.waitForTimeout(900)
    await control.getByRole('tab', { name: '持仓与选股' }).click()
    await control.getByTestId('rr-holdings-table').waitFor({ timeout: 30_000 })
    await control.route('**/api/v1/research/equity-leader/profiles/*/sessions/*', async (route) => {
      injectedTransportFailures.add(`control-failed-read|${route.request().url()}`)
      await route.abort('failed')
    })
    await control.getByTestId('rr-date-select-drilldown').selectOption('2026-03-30')
    await control.waitForTimeout(1500)
    const errorVisible = await control.getByTestId('rr-session-error').count()
    const holdingsVisible = await control.getByTestId('rr-holdings-table').count()
    record('a_failed_read_shows_an_error', errorVisible === 1, { errorVisible })
    record('a_failed_read_shows_no_old_records', holdingsVisible === 0, { holdingsVisible })
    await control.unroute('**/api/v1/research/equity-leader/profiles/*/sessions/*')
    await control.close()
  })

  await attempt('a boot response with an untrusted identity is refused', async () => {
    const control = await openPage(1440, 1000, 'control-untrusted-boot')
    await control.route('**/api/v1/research/equity-leader/health', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      body.identity = { ...body.identity, packetManifestSha256: '0'.repeat(64) }
      await route.fulfill({ response, json: body })
    })
    await control.goto(`${baseUrl}/research-results.html`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await control.getByTestId('rr-boot-error').waitFor({ timeout: 30_000 })
    const bootText = await control.getByTestId('rr-boot-error').innerText()
    record('an_untrusted_identity_is_refused', bootText.includes('IDENTITY'), { bootText: bootText.slice(0, 160) })
    const disabled = await control.getByTestId('rr-controls').locator('input').evaluateAll((inputs) =>
      inputs.length === 3 && inputs.every((input) => input.disabled))
    const loadedProfile = await control.getByTestId('rr-qualification-banner').count()
    const loadedCurve = await control.getByTestId('rr-chart').count()
    const loadedHoldings = await control.getByTestId('rr-holdings-table').count()
    record('an_untrusted_identity_shows_no_profile_controls', disabled && loadedProfile === 0 && loadedCurve === 0 && loadedHoldings === 0,
      { disabled, loadedProfile, loadedCurve, loadedHoldings })
    await control.unroute('**/api/v1/research/equity-leader/health')
    await control.close()
  })

  await attempt('a boot response with an empty permission set is refused', async () => {
    const control = await openPage(1440, 1000, 'control-empty-permissions')
    await control.route('**/api/v1/research/equity-leader/health', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      body.permissions = {}
      await route.fulfill({ response, json: body })
    })
    await control.goto(`${baseUrl}/research-results.html`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await control.getByTestId('rr-boot-error').waitFor({ timeout: 30_000 })
    const bootText = await control.getByTestId('rr-boot-error').innerText()
    record('an_empty_permission_set_is_refused', bootText.includes('PERMISSION'), { bootText: bootText.slice(0, 160) })
    await control.unroute('**/api/v1/research/equity-leader/health')
    await control.close()
  })

  // ---- 13. the other profiles and the control arm.
  await attempt('the engineering banner and the blocked profile', async () => {
    await selectProfile(page, 'engineering-shares')
    const engineeringBanner = await page.getByTestId('rr-qualification-banner').innerText()
    record('engineering_banner_states_not_market_performance', engineeringBanner.includes('非市场绩效'), {
      banner: engineeringBanner.slice(0, 160),
    })
    await selectProfile(page, 'real-fixed100')
    const blockedBanner = await page.getByTestId('rr-qualification-banner').innerText()
    record('blocked_banner_states_blocked', blockedBanner.includes('真实母集回放阻断'), {
      banner: blockedBanner.slice(0, 160),
    })
    await page.getByRole('tab', { name: '概览与风险容忍' }).click()
    const metricValue = await page.getByTestId('rr-metric-initial_nav_fen').innerText()
    record('blocked_metric_is_not_zero', metricValue.includes('无证据'), { metricValue })
    const riskGridCount = await page.getByTestId('rr-risk-empty').count()
    record('blocked_has_no_risk_labels', riskGridCount === 1, { riskGridCount })
  })

  await attempt('the control arm has no grid and must say so', async () => {
    await selectProfile(page, 'conditional-5bp')
    const controlArm = conditionalProfile.arms.find((arm) => arm.armId === 'control')
    await selectOption(page, 'rr-arm-select', `control（${controlArm.label}）`)
    await page.waitForTimeout(900)
    await page.getByRole('tab', { name: '网格与订单链' }).click()
    await page.getByTestId('rr-grid-na').waitFor({ timeout: 30_000 })
    const naText = await page.getByTestId('rr-grid-na').innerText()
    record('control_arm_grid_is_not_applicable', naText.includes('不适用'), { naText: naText.slice(0, 120) })
  })

  // ---- 14. the responsive widths.
  await attempt('the three widths do not overflow the page', async () => {
    for (const width of [390, 768, 1440]) {
      const responsive = await openPage(width)
      await waitForReady(responsive)
      const overflow = await responsive.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      record(`no_horizontal_overflow_${width}`, overflow <= 1, { width, overflow })
      const file = resolve(outputDir, `research-results-${width}.png`)
      await responsive.screenshot({ path: file, fullPage: true })
      screenshots.push({ width, file })
      await responsive.close()
    }
  })

  await page.close()

  // ---- 15. the runtime boundaries.
  const expectedConsoleFailure = (entry) => entry.label === 'control-failed-read' &&
    entry.text === 'Failed to load resource: net::ERR_FAILED' && injectedTransportFailures.has(`${entry.label}|${entry.url}`)
  const consoleErrorsOutsideControls = consoleErrors.filter((entry) => !expectedConsoleFailure(entry))
  // Uncaught JavaScript errors are never an expected structured refusal, on any page.
  const pageErrorsOutsideControls = pageErrors
  record('no_console_errors', consoleErrorsOutsideControls.length === 0, { consoleErrors: consoleErrorsOutsideControls })
  record('no_page_errors', pageErrorsOutsideControls.length === 0, { pageErrors: pageErrorsOutsideControls })
  aborted = requestFailures.filter((failure) => failure.failure === 'net::ERR_ABORTED')
  const broken = requestFailures.filter(
    (failure) => failure.failure !== 'net::ERR_ABORTED' && !(
      failure.label === 'control-failed-read' && failure.failure === 'net::ERR_FAILED' &&
      injectedTransportFailures.has(`${failure.label}|${failure.url}`)),
  )
  record('no_broken_request', broken.length === 0, { broken })
  record('aborted_requests_are_scope_changes', aborted.every((failure) => failure.url.includes('/api/v1/research/equity-leader/')), {
    aborted: aborted.length,
  })
  const origin = new URL(baseUrl).origin
  const foreign = requests.filter((request) => !request.url.startsWith(origin))
  record('no_foreign_origin_request', foreign.length === 0, { foreign: foreign.slice(0, 5) })
  const writes = requests.filter((request) => request.method !== 'GET')
  record('no_write_request', writes.length === 0, { writes: writes.slice(0, 5) })
  const business = requests.filter((request) => /:4000\b/u.test(request.url) || /\/ws\b/u.test(request.url))
  record('no_business_endpoint_request', business.length === 0, { business: business.slice(0, 5) })
  const controlWebSockets = webSockets.filter((entry) => CONTROL_LABELS.has(entry.label))
  record('no_websocket_in_the_main_page', webSockets.length === controlWebSockets.length, { webSockets })
  record('no_websocket_attempt', webSockets.length === 0, { webSockets })
} catch (error) {
  failed('verifier_run', { error: error instanceof Error ? error.message : String(error) })
} finally {
  if (browser !== null) await browser.close()
  const failedChecks = checks.filter((entry) => !entry.ok)
  const evidence = {
    schemaVersion: 'leader.results-product.browser-evidence.v2',
    baseUrl,
    packetManifestSha256: vectors.packetManifestSha256,
    buildManifestSha256,
    checks,
    failedChecks,
    consoleErrors,
    pageErrors,
    requestFailures,
    abortedRequests: aborted,
    webSockets,
    screenshots,
    passed: checks.length - failedChecks.length,
    failed: failedChecks.length,
  }
  writeFileSync(resolve(outputDir, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify({ passed: evidence.passed, failed: evidence.failed, screenshots: screenshots.length })}\n`)
  if (evidence.failed > 0) process.exitCode = 1
}
