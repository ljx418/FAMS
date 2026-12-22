// P31: 真实页面闭环驱动；只操作页面，不路由、不伪造、不写设置、不记录正文。
const POSITIONS_URL = 'http://localhost:3000/positions'
const CONNECT_LABEL = '连接本机已授权账户'
const LOGOUT_LABEL = '退出账户工作区'
const WORKSPACE = 'section[data-testid="sb-account-workspace"][data-mode="assignment"]'
const ACCOUNT_SELECT = '.ant-select:has([aria-label="账户"]) .ant-select-selector'
const OPTION = '.ant-select-dropdown:visible .ant-select-item-option:visible'
const ROW = 'tr.ant-table-row'
const OBSERVATION_TAG = '证券身份待核，仅观察'
const ACCOUNTS = ['alipay', 'tonghuashun']
const TOTAL_WAIT_MS = 11000
const POLL_MS = 50

const fixedError = code => {
  const error = new Error(code)
  error.code = code
  error.fixed = true
  return error
}
const isFixed = error => Boolean(error) && error.fixed === true && typeof error.code === 'string'

export async function exerciseSession(page, journey, assertClean, accountId) {
  if (arguments.length !== 4) throw fixedError('PAGE_ARGUMENT_INVALID')
  return visit(page, journey, assertClean, accountId, false)
}

export function holdSession(page, journey, assertClean, accountId) {
  return visit(page, journey, assertClean, accountId, true)
}

async function visit(page, journey, assertClean, accountId, hold) {
  if (typeof accountId !== 'string' || !ACCOUNTS.includes(accountId)) throw fixedError('PAGE_ACCOUNT_UNSUPPORTED')
  if (!page || typeof page.goto !== 'function' || typeof page.locator !== 'function') throw fixedError('PAGE_ARGUMENT_INVALID')
  if (!journey || typeof journey.phase !== 'function' || typeof journey.action !== 'function') throw fixedError('PAGE_ARGUMENT_INVALID')
  if (typeof assertClean !== 'function') throw fixedError('PAGE_ARGUMENT_INVALID')

  const startedAt = performance.now()
  const remaining = () => TOTAL_WAIT_MS - (performance.now() - startedAt)
  const run = async (fn, code) => {
    if (remaining() <= 0) throw fixedError('PAGE_TIMEOUT')
    page.setDefaultTimeout(Math.max(1, Math.floor(remaining())))
    try {
      const out = await fn()
      if (remaining() <= 0) throw fixedError('PAGE_TIMEOUT')
      return out
    } catch (error) { throw isFixed(error) ? error : fixedError(code) }
  }
  const waitPhase = async expected => {
    for (;;) {
      const phase = journey.phase()
      if (phase === expected) return
      if (phase === 'failed') throw fixedError('PAGE_JOURNEY_FAILED')
      if (remaining() <= 0) throw fixedError('PAGE_TIMEOUT')
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
    }
  }
  const waitVisible = (locator, code) => run(
    () => locator.first().waitFor({ state: 'visible', timeout: Math.max(1, remaining()) }), code)
  // The LoginOutlined icon can contribute its own accessible name.
  const button = name => page.locator('section[data-testid="sb-session-login"] button')
    .filter({ hasText: new RegExp('^' + name + '$') })
  const attribute = (locator, name) => run(() => locator.first().getAttribute(name), 'PAGE_STATE_INVALID')
  const mounted = () => run(() => workspace.count(), 'PAGE_STATE_INVALID')

  const workspace = page.locator(WORKSPACE)
  const connect = button(CONNECT_LABEL)
  const logout = page.locator('[aria-label="' + LOGOUT_LABEL + '"]')

  await run(() => page.goto(POSITIONS_URL, { waitUntil: 'domcontentloaded' }), 'PAGE_NAVIGATION_FAILED')
  await waitVisible(connect, 'PAGE_CONNECT_BUTTON_MISSING')
  if (await mounted() !== 0) throw fixedError('PAGE_COLD_OPEN_WORKSPACE_MOUNTED')
  const coldOpenRowCount = 0
  await waitPhase('await-connect')

  journey.action('connect')
  await run(() => connect.click(), 'PAGE_CONNECT_CLICK_FAILED')
  await waitPhase('await-select')
  await waitVisible(workspace, 'PAGE_WORKSPACE_MISSING')
  if (await attribute(workspace, 'data-account') !== '' || await attribute(workspace, 'data-context-account') !== '') {
    throw fixedError('PAGE_WORKSPACE_NOT_EMPTY')
  }

  const select = workspace.locator(ACCOUNT_SELECT)
  await waitVisible(select, 'PAGE_ACCOUNT_SELECT_MISSING')
  await run(() => select.first().click(), 'PAGE_ACCOUNT_SELECT_CLICK_FAILED')
  const options = page.locator(OPTION)
  const chosen = options.filter({hasText:new RegExp('^'+accountId+'$')})
  await waitVisible(chosen, 'PAGE_ACCOUNT_OPTION_MISSING')
  if (await run(() => chosen.count(), 'PAGE_OPTION_LIST_INVALID') !== 1) throw fixedError('PAGE_ACCOUNT_AMBIGUOUS')
  journey.action('select')
  await run(() => chosen.click(), 'PAGE_ACCOUNT_OPTION_CLICK_FAILED')

  await waitPhase('await-logout')
  if (await attribute(workspace, 'data-account') !== accountId
    || await attribute(workspace, 'data-context-account') !== accountId) {
    throw fixedError('PAGE_WORKSPACE_ACCOUNT_MISMATCH')
  }
  const table = workspace.locator('.ant-table-wrapper').filter({
    has: page.getByRole('columnheader', {name:'持仓 / 数量',exact:true}),
  })
  await waitVisible(table, 'PAGE_HOLDINGS_TABLE_MISSING')
  if (await run(() => table.count(), 'PAGE_ROWS_INVALID') !== 1) throw fixedError('PAGE_HOLDINGS_TABLE_AMBIGUOUS')
  const rows = table.locator(ROW)
  const rowTotal = await run(() => rows.count(), 'PAGE_ROWS_INVALID')
  const visibleRows = []
  for (let index = 0; index < rowTotal; index++) {
    const row = rows.nth(index)
    if (!(await run(() => row.isVisible(), 'PAGE_ROWS_INVALID'))) continue
    const cell = row.locator('td').first().locator('span').first()
    const text = await run(() => cell.innerText(), 'PAGE_ROWS_INVALID')
    const lines = text.split('\n').map(line => line.trim()).filter(line => line !== '')
    if (lines.length < 2) throw fixedError('PAGE_ROWS_INVALID')
    const symbol = lines[0]
    const quantity = lines[1].split(OBSERVATION_TAG).join('').trim()
    if (symbol === '' || quantity === '') throw fixedError('PAGE_ROWS_INVALID')
    visibleRows.push({ symbol, quantity })
  }
  if (!visibleRows.length) throw fixedError('PAGE_NO_VISIBLE_HOLDINGS')
  await run(() => assertClean(visibleRows), 'PAGE_ASSERT_FAILED')
  if (hold) return {phase:'await-logout', rowCount:visibleRows.length, coldOpenRowCount, actionCount:2}

  await waitVisible(logout, 'PAGE_LOGOUT_BUTTON_MISSING')
  journey.action('logout')
  await run(() => logout.first().click(), 'PAGE_LOGOUT_CLICK_FAILED')
  await waitVisible(connect, 'PAGE_COLD_OPEN_NOT_RESTORED')
  if (await mounted() !== 0) throw fixedError('PAGE_WORKSPACE_NOT_UNMOUNTED')
  await waitPhase('done')
  await run(() => assertClean(null), 'PAGE_ASSERT_FAILED')
  return { phase: 'done', rowCount: visibleRows.length, coldOpenRowCount, actionCount: 3 }
}
