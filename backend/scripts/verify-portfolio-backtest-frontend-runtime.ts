import 'dotenv/config'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const backendDir = resolve(repoRoot, 'backend')
const frontendDir = resolve(repoRoot, 'frontend')
const generatedAt = new Date().toISOString()
const stamp = generatedAt.replace(/[:.]/g, '-')
const auditDir = resolve(backendDir, 'data/gpt-audit/interactive-strategy-backtest', stamp)
const screenshotDir = resolve(auditDir, 'screenshots')
const explicitBackendUrl = process.env.FAMS_E2E_BACKEND_URL?.trim() || ''
const explicitDatabasePath = process.env.FAMS_E2E_DATABASE_PATH?.trim() || ''
const backendUrl = explicitBackendUrl || 'http://127.0.0.1:4000'
const frontendUrl = process.env.FAMS_E2E_FRONTEND_URL || 'http://127.0.0.1:3100'
const playwrightLibPath = resolve(repoRoot, '.verification/playwright-libs/lib')
const liveDevDbPath = resolve(backendDir, 'prisma/dev.db')
const spawned: ChildProcess[] = []

async function hashFile(path: string) {
  const digest = createHash('sha256')
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => digest.update(chunk))
    stream.once('error', rejectPromise)
    stream.once('end', resolvePromise)
  })
  return digest.digest('hex')
}

async function fileFingerprint(path: string) {
  try {
    const metadata = await stat(path)
    return {
      exists: true,
      size: metadata.size,
      mtimeMs: metadata.mtimeMs,
      sha256: await hashFile(path),
    }
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { exists: false }
    throw error
  }
}

async function liveDatabaseFingerprint() {
  const operationCount = Number(execFileSync('sqlite3', [
    '-readonly',
    liveDevDbPath,
    'PRAGMA query_only=ON; SELECT COUNT(*) FROM Operation;',
  ], { encoding: 'utf8' }).trim().split(/\s+/).at(-1))
  return {
    database: await fileFingerprint(liveDevDbPath),
    wal: await fileFingerprint(`${liveDevDbPath}-wal`),
    shm: await fileFingerprint(`${liveDevDbPath}-shm`),
    operationCount,
  }
}

async function waitForUrl(url: string, timeoutMs = 120000) {
  const startedAt = Date.now()
  let lastError: unknown = null
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) return response
      lastError = new Error(`${url} returned ${response.status}`)
    } catch (error) {
      lastError = error
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000))
  }
  throw lastError || new Error(`Timed out waiting for ${url}`)
}

async function ensureServer(name: string, url: string, command: string[], cwd: string, readyUrl = url, extraEnv: Record<string, string> = {}) {
  try {
    await waitForUrl(readyUrl, 3000)
    return { name, reusedExisting: true, readyUrl }
  } catch {
    const child = spawn(command[0], command.slice(1), {
      cwd,
      env: { ...process.env, HOST: '127.0.0.1', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.on('data', (chunk) => process.stdout.write(`[${name}] ${chunk}`))
    child.stderr?.on('data', (chunk) => process.stderr.write(`[${name}] ${chunk}`))
    spawned.push(child)
    await waitForUrl(readyUrl, 120000)
    return { name, reusedExisting: false, readyUrl }
  }
}

async function screenshot(page: any, fileName: string, title: string, requiredTexts: string[]) {
  const path = resolve(screenshotDir, fileName)
  const bodyText = await page.locator('body').innerText({ timeout: 30000 }).catch(() => '')
  const missingTexts = requiredTexts.filter((text) => !bodyText.includes(text))
  await page.screenshot({ path, fullPage: true })
  return {
    title,
    path,
    status: missingTexts.length === 0 ? 'passed' : 'failed',
    requiredTexts,
    missingTexts,
  }
}

async function waitForText(page: any, texts: string[], timeoutMs = 120000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const bodyText = await page.locator('body').innerText().catch(() => '')
    if (texts.every((text) => bodyText.includes(text))) return bodyText
    await page.waitForTimeout(1000)
  }
  const bodyText = await page.locator('body').innerText().catch(() => '')
  throw new Error(`Timed out waiting for texts: ${texts.filter((text) => !bodyText.includes(text)).join(', ')}`)
}

async function main() {
  await mkdir(screenshotDir, { recursive: true })
  if (!explicitBackendUrl) {
    throw new Error('浏览器验收必须通过 FAMS_E2E_BACKEND_URL 指向已绑定临时数据库的隔离后端；禁止复用或自行启动默认后端。')
  }
  if (!explicitDatabasePath) {
    throw new Error('浏览器验收必须通过 FAMS_E2E_DATABASE_PATH 声明隔离数据库绝对路径，以便与后端健康信息交叉核验。')
  }
  process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH
    ? `${playwrightLibPath}:${process.env.LD_LIBRARY_PATH}`
    : playwrightLibPath
  const backendHealthResponse = await waitForUrl(`${backendUrl}/health`, 3000).catch(() => {
    throw new Error('浏览器验收禁止自行启动默认后端；请先启动已绑定临时数据库的后端并通过 FAMS_E2E_BACKEND_URL 指向它。')
  })
  const backendHealth = await backendHealthResponse.json() as any
  const healthDatabasePath = String(backendHealth?.runtimeHealth?.databaseFile || '')
  const expectedDatabasePath = resolve(explicitDatabasePath)
  const actualDatabasePath = healthDatabasePath ? resolve(healthDatabasePath) : ''
  if (backendHealth?.runtimeHealth?.databaseUrlKind !== 'sqlite'
    || !actualDatabasePath
    || actualDatabasePath !== expectedDatabasePath
    || actualDatabasePath === resolve(liveDevDbPath)) {
    throw new Error(`隔离后端数据库身份核验失败: expected=${expectedDatabasePath}, actual=${actualDatabasePath || 'missing'}`)
  }
  const isolatedDatabaseIdentity = {
    expectedDatabasePath,
    healthDatabasePath: actualDatabasePath,
    liveDatabasePath: resolve(liveDevDbPath),
    databaseUrlKind: backendHealth.runtimeHealth.databaseUrlKind,
    healthSha256Prefix: backendHealth.runtimeHealth.databaseFileStat?.sha256Prefix || null,
    identityVerified: true,
  }
  const backend = { name: 'backend', reusedExisting: true, readyUrl: `${backendUrl}/health`, selfStarted: false }
  const liveDatabaseBefore = await liveDatabaseFingerprint()
  const frontend = await ensureServer(
    'frontend',
    frontendUrl,
    ['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '3100', '--strictPort'],
    frontendDir,
    frontendUrl,
    { VITE_API_BASE: backendUrl, VITE_API_PROXY_TARGET: backendUrl },
  )

  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
  const consoleErrors: string[] = []
  const portfolioRunRequests: any[] = []
  const fixedRuleDetailRequests: any[] = []
  const savedRunDetailRequests: string[] = []
  const entryCohortRequests: string[] = []
  page.on('console', (message: any) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error: Error) => consoleErrors.push(error.message))
  page.on('request', (request: any) => {
    const url = request.url()
    if (request.method() === 'GET' && /\/api\/v1\/portfolio-backtest\/runs\/[^?]+/.test(url)) savedRunDetailRequests.push(url)
    if (request.method() === 'GET' && /\/lookthrough-long-horizon\/runs\/[^/]+\/entry-cohort/.test(url)) entryCohortRequests.push(url)
  })
  await page.route('**/api/v1/portfolio-backtest/run', async (route: any) => {
    const request = route.request()
    let body: Record<string, unknown> = {}
    try {
      body = request.postDataJSON()
      portfolioRunRequests.push(body)
    } catch {
      portfolioRunRequests.push({ raw: request.postData() })
    }
    // Browser acceptance must never append a large Operation to the live research
    // database.  Exercise the same engine and UI response path in explicit
    // ephemeral mode; persistence has its own isolated-database contract tests.
    await route.continue({
      postData: JSON.stringify({ ...body, executionMode: 'ephemeral' }),
      headers: {
        ...Object.fromEntries(Object.entries(request.headers()).filter(([key]) => key.toLowerCase() !== 'content-length')),
        'content-type': 'application/json',
        'x-fams-test-persistence': 'forbidden',
      },
    })
  })
  await page.route('**/api/v1/portfolio-backtest/fixed-rule-detail', async (route: any) => {
    const request = route.request()
    try {
      fixedRuleDetailRequests.push(request.postDataJSON())
    } catch {
      fixedRuleDetailRequests.push({ raw: request.postData() })
    }
    await route.continue()
  })

  const screenshots = []
  try {
    await page.goto(`${frontendUrl}/backtest?mode=portfolio`, { waitUntil: 'domcontentloaded', timeout: 120000 })
    await waitForText(page, ['投资组合策略回测', '累计收益曲线 · 自定义入场日与时点仓位穿透', '指定起投日的资金与仓位曲线', '独立动态工作流对照 · 价格感知分阶段候选', '旧版固定规则组合回测（历史研究）'])
    const legacyCollapse = page.getByTestId('legacy-fixed-rule-backtest-collapse')
    if (await legacyCollapse.locator('.ant-collapse-item-active').count() !== 0) {
      throw new Error('旧版固定规则组合回测应默认折叠')
    }
    screenshots.push(await screenshot(page, '00-current-portfolio-research.png', '当前25年穿透研究主流程', [
      '近25年资产大类代理穿透回测',
      '累计收益曲线 · 自定义入场日与时点仓位穿透',
      '指定起投日的资金与仓位曲线',
      '独立动态工作流对照 · 价格感知分阶段候选',
      '旧版固定规则组合回测（历史研究）',
    ]))
    const cohortExplorer = page.getByTestId('entry-cohort-explorer')
    const cohortDateInput = cohortExplorer.locator('input[type="date"]')
    const beforeEntryDate = await cohortDateInput.inputValue()
    const requestsBeforeSlider = entryCohortRequests.length
    const cohortResponsePromise = page.waitForResponse((response: any) => {
      const url = response.url()
      if (response.request().method() !== 'GET' || !/\/lookthrough-long-horizon\/runs\/[^/]+\/entry-cohort/.test(url)) return false
      const requestedDate = new URL(url).searchParams.get('entryDate')
      return requestedDate !== beforeEntryDate && response.status() === 200
    }, { timeout: 120000 })
    await cohortExplorer.locator('.ant-slider-handle').first().focus()
    await cohortExplorer.locator('.ant-slider-handle').first().press('ArrowRight')
    await page.waitForFunction(({ selector, previous }) => {
      const input = document.querySelector(selector) as HTMLInputElement | null
      return Boolean(input?.value && input.value !== previous)
    }, { selector: '[data-testid="entry-cohort-explorer"] input[type="date"]', previous: beforeEntryDate }, { timeout: 30000 })
    const cohortResponse = await cohortResponsePromise
    const cohortPayload = await cohortResponse.json()
    const afterEntryDate = await cohortDateInput.inputValue()
    if (cohortPayload.operationId !== await cohortExplorer.getAttribute('data-operation-id')) throw new Error('入场日重跑响应 operationId 与当前研究不一致')
    if (cohortPayload.requestedEntryDate !== afterEntryDate) throw new Error(`入场日重跑响应未对应进度条新值: ${cohortPayload.requestedEntryDate} != ${afterEntryDate}`)
    const requestedCohortStrategyIds = String(new URL(cohortResponse.url()).searchParams.get('strategyIds') || '').split(',').filter(Boolean).sort()
    const responseCohortStrategyIds = Array.isArray(cohortPayload.simulations)
      ? cohortPayload.simulations.map((item: any) => item.strategy?.strategyId).filter(Boolean).sort()
      : []
    if (requestedCohortStrategyIds.join(',') !== responseCohortStrategyIds.join(',')) {
      throw new Error(`入场日重跑策略集合与请求不一致: response=${responseCohortStrategyIds.join(',')}, request=${requestedCohortStrategyIds.join(',')}`)
    }
    if (!responseCohortStrategyIds.includes('conservative_staged_price_aware_candidate')) {
      throw new Error('独立25年价格感知候选未纳入统一入场日比较策略集')
    }
    await page.waitForFunction(({ selector, requestedDate, resolvedDate }) => {
      const element = document.querySelector(selector)
      return element?.getAttribute('data-cohort-loading') === 'false'
        && element?.getAttribute('data-requested-entry-date') === requestedDate
        && element?.getAttribute('data-resolved-entry-date') === resolvedDate
    }, { selector: '[data-testid="entry-cohort-explorer"]', requestedDate: afterEntryDate, resolvedDate: cohortPayload.resolvedEntryDate }, { timeout: 120000 })
    if (entryCohortRequests.length <= requestsBeforeSlider) throw new Error('入场时间进度条没有触发新的 entry-cohort 重跑请求')
    const primaryCohortCanvas = page.getByTestId('cohort-curve-chart').locator('canvas').first()
    await primaryCohortCanvas.waitFor({ state: 'visible', timeout: 120000 })
    const migratedCurveCanvases = page.getByTestId('cohort-capital-position-curve').locator('canvas')
    await migratedCurveCanvases.first().waitFor({ state: 'visible', timeout: 120000 })
    for (const [label, canvas] of [['累计收益曲线', primaryCohortCanvas], ['资金与仓位曲线', migratedCurveCanvases.first()]] as const) {
      const box = await canvas.boundingBox()
      if (!box || box.width <= 0 || box.height <= 0) throw new Error(`${label} canvas 未正确渲染`)
    }
    const capitalCurve = page.getByTestId('cohort-capital-position-curve')
    if (await capitalCurve.getAttribute('data-requested-entry-date') !== afterEntryDate
      || await capitalCurve.getAttribute('data-resolved-entry-date') !== cohortPayload.resolvedEntryDate) {
      throw new Error('累计收益曲线与资金/仓位曲线未共享同一入场日重跑结果')
    }
    await legacyCollapse.getByText('旧版固定规则组合回测（历史研究）', { exact: true }).click()
    await waitForText(page, ['投资组合策略回测', '旧版持久化运行器已退役', '选择要比较的组合策略', '回测区间', '历史运行器已退役', 'Runtime', '数据可用截止日', '经典 5 组'])
    screenshots.push(await screenshot(page, '01-backtest-entry.png', '组合回测入口与 runtime gate', [
      '投资组合策略回测',
      '选择要比较的组合策略',
      '已选',
      '回测区间',
      '数据可用截止日',
      '经典 5 组',
      '季度再平衡',
      'Runtime',
      'Operation 持久化',
    ]))

    await page.getByRole('button', { name: '红利+当前持仓', exact: true }).click()
    const strategySelector = page.getByTestId('portfolio-strategy-selector')
    const strategyCheckboxes = strategySelector.locator('.ant-checkbox-checked')
    const checkedCountBefore = await strategyCheckboxes.count()
    const firstChecked = await strategyCheckboxes.locator('input').first().elementHandle()
    if (checkedCountBefore > 1) {
      if (!firstChecked) throw new Error('没有找到已选策略复选框')
      await firstChecked.click()
      const checkedCountAfter = await strategyCheckboxes.count()
      if (checkedCountAfter >= checkedCountBefore) {
        throw new Error('策略多选控件没有响应取消勾选')
      }
      await firstChecked.click()
      if (await strategyCheckboxes.count() !== checkedCountBefore) {
        throw new Error('策略多选控件没有响应重新勾选')
      }
    }
    if (portfolioRunRequests.length !== 0) throw new Error('浏览器验收不得触发已退役的 legacy operation 写入路径')
    const historySelect = page.locator('.ant-select').filter({ hasText: '打开已保存回测' }).first()
    if (await historySelect.count() !== 1) throw new Error('未找到已保存回测选择器')
    await historySelect.click()
    const historyOption = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').first()
    await historyOption.waitFor({ state: 'visible', timeout: 30000 })
    await historyOption.click()
    await waitForText(page, ['固定规则投资组合回测', '历史固定规则起投日曲线'], 60000)
    if (savedRunDetailRequests.length === 0) throw new Error('已保存回测选择器未触发历史运行详情请求')

    const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await mobilePage.goto(`${frontendUrl}/backtest?mode=portfolio`, { waitUntil: 'domcontentloaded', timeout: 120000 })
    await waitForText(mobilePage, ['累计收益曲线 · 自定义入场日与时点仓位穿透', '精确入场日（自动落到下一共同交易日）'])
    const mobileDimensions = await mobilePage.evaluate(() => ({
      innerWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
    }))
    if (mobileDimensions.documentWidth > mobileDimensions.innerWidth || mobileDimensions.bodyWidth > mobileDimensions.innerWidth) {
      throw new Error(`390px 页面出现横向溢出: ${JSON.stringify(mobileDimensions)}`)
    }
    if (await mobilePage.locator('[data-testid="global-workflow-map"] .ant-collapse-content-active').count()) {
      throw new Error('390px 全局投资工作流应默认折叠，避免粘性层遮挡正文交互')
    }
    const accessibleSlider = mobilePage.getByRole('slider', { name: '入场月份进度条' })
    if (await accessibleSlider.count() !== 1) throw new Error('入场月份进度条缺少可访问名称')
    const mobileEntryInput = mobilePage.locator('[data-testid="entry-cohort-explorer"] input[type="date"]')
    await mobileEntryInput.click({ timeout: 30000 })
    screenshots.push(await screenshot(mobilePage, '03-backtest-mobile-390.png', '390px 无遮挡与无障碍入场控件', [
      '累计收益曲线 · 自定义入场日与时点仓位穿透',
      '精确入场日（自动落到下一共同交易日）',
    ]))
    await mobilePage.close()
  } finally {
    await browser.close().catch(() => undefined)
  }

  const liveDatabaseAfter = await liveDatabaseFingerprint()
  const liveDatabaseUnchanged = JSON.stringify(liveDatabaseAfter) === JSON.stringify(liveDatabaseBefore)

  const audit = {
    schemaVersion: 'interactive_strategy_backtest.frontend_runtime_evidence.v1',
    generatedAt,
    status: screenshots.every((item) => item.status === 'passed') && consoleErrors.length === 0 && liveDatabaseUnchanged ? 'passed' : 'failed',
    backend,
    frontend,
    screenshots,
    assertions: {
      legacyPortfolioRunRequestBlocked: portfolioRunRequests.length === 0,
      latestPortfolioRunRequest: portfolioRunRequests[portfolioRunRequests.length - 1] || null,
      fixedRuleDetailRequestCaptured: fixedRuleDetailRequests.length > 0,
      latestFixedRuleDetailRequest: fixedRuleDetailRequests[fixedRuleDetailRequests.length - 1] || null,
      savedRunDetailRequestCaptured: savedRunDetailRequests.length > 0,
      latestSavedRunDetailRequest: savedRunDetailRequests[savedRunDetailRequests.length - 1] || null,
      entryCohortRequestCount: entryCohortRequests.length,
      portfolioRunPersistenceMode: 'no_post_legacy_operation_retired_dev_db_write_forbidden',
      isolatedDatabaseIdentity,
      liveDevDatabaseUnchanged: liveDatabaseUnchanged,
      liveDevDatabaseBefore: liveDatabaseBefore,
      liveDevDatabaseAfter: liveDatabaseAfter,
    },
    consoleErrors: consoleErrors.slice(0, 20),
    notTradingAdvice: true,
    allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
    prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
  }
  const auditPath = resolve(auditDir, '03_frontend_runtime_and_operation_audit.json')
  await writeFile(auditPath, `${JSON.stringify(audit, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ ok: audit.status === 'passed', status: audit.status, auditPath, screenshots: screenshots.length }, null, 2))
  if (audit.status !== 'passed') process.exitCode = 1
}

function cleanupSpawned() {
  for (const child of spawned) {
    if (child.killed) continue
    child.kill('SIGTERM')
    setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL')
    }, 1000).unref()
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    cleanupSpawned()
    setTimeout(() => process.exit(process.exitCode || 0), 1500).unref()
  })
