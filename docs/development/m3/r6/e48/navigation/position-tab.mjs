// position-tab.mjs: P35：单户页面外壳验证器；只核验与放行，不改包不注入不 mock。
import { createHash } from 'node:crypto'
import { createSessionWire } from './session-wire.mjs'
import { exerciseSession, holdSession } from './session-page.mjs'
const DOC = 'http://localhost:3000/positions'
const ASSETS = 'http://localhost:3000/assets/'
const HEALTH = 'http://localhost:4000/health'
const BADGE = 'http://localhost:4000/api/v1/alerts/unread?userId=default&limit=30'
const HEADS = ['cookie', 'authorization', 'proxy-authorization', 'forwarded', 'x-user-id', 'x-account-id', 'x-http-method-override']
const CODE = /^(WIRE|PAGE|TAB)_[A-Z0-9_]+$/
const fixed = (code) => { const error = new Error(code); error.code = code; error.fixed = true; return error }

export async function positionTab(browser, expected, scope, width, restart = null) {
  if (width !== 1440 && width !== 390 && width !== 768) throw fixed('TAB_WIDTH_UNSUPPORTED')
  if (expected === null || typeof expected !== 'object' || (expected.accountId !== 'alipay' && expected.accountId !== 'tonghuashun')) throw fixed('TAB_ACCOUNT_UNSUPPORTED')
  if (scope === null || typeof scope !== 'object' || typeof scope.allowed !== 'function' || typeof scope.staticMatch !== 'function') throw fixed('TAB_SCOPE_INVALID')
  let first = null
  let context = null
  let page = null
  let wire
  let expiry
  const keep = (code) => {
    const failure = expiry?.failure() ?? wire?.failure() ?? code
    if (first === null) first = CODE.test(failure) ? failure : 'TAB_UPSTREAM_FAILED'
  }
  const fail = (code) => { keep(code); throw fixed(first) }
  const code = (error) => (error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : 'TAB_FAILED')
  try {
    context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 900 }, acceptDownloads: false })
    if ((await context.cookies()).length !== 0) fail('TAB_CONTEXT_COOKIES')
    page = await context.newPage()
    page.setDefaultTimeout(12000)
    const hazard = (name) => () => keep(name)
    page.on('pageerror', hazard('TAB_PAGE_ERROR'))
    page.on('crash', hazard('TAB_PAGE_CRASH'))
    page.on('popup', hazard('TAB_POPUP'))
    page.on('download', hazard('TAB_DOWNLOAD'))
    page.on('requestfailed', request => {
      if (expiry && wire.accepts(request)) expiry.failed(request)
      else keep('TAB_REQUEST_FAILED')
    })
    page.on('websocket', hazard('TAB_WEBSOCKET'))
    wire = createSessionWire(page, expected)
    const shell = new Map()
    const tasks = []
    const count = { document: 0, script: 0, stylesheet: 0, badge: 0, health: 0 }
    let screenSha256 = null
    const task = async (fn) => { try { await fn() } catch (error) { keep(code(error)) } }
    const kindOf = (req) => {
      const type = req.resourceType
      if (type === 'document' && req.url === DOC) return 'document'
      if ((type === 'script' || type === 'stylesheet') && req.url.startsWith(ASSETS)) return type
      if (type === 'fetch' && req.url === HEALTH) return 'health'
      if (type === 'fetch' && req.url === BADGE) return 'badge'
      return null
    }
    const onRoute = async (route) => {
      const request = route.request()
      try {
        if (first !== null) { await route.abort(); return }
        if (wire.accepts(request)) { await (expiry ?? wire).route(route); return }
        const req = { method: request.method(), url: request.url(), redirectedFrom: request.redirectedFrom(), postData: request.postData(), headers: await request.allHeaders(), resourceType: request.resourceType() }
        const kind = kindOf(req)
        let ok = kind !== null && req.method === 'GET' && req.redirectedFrom === null && req.postData === null && request.frame() === page.mainFrame()
        for (const name of Object.keys(req.headers)) {
          const lower = name.toLowerCase()
          if (HEADS.includes(lower) || lower.startsWith('x-forwarded-') || lower.startsWith('x-fams-')) ok = false
        }
        if (ok && kind !== 'health' && scope.allowed(req) !== true) ok = false
        if (!ok) { keep('TAB_SHELL_REJECTED'); await route.abort(); return }
        shell.set(request, { req, kind, responded: false })
        count[kind] += 1
        await route.continue()
      } catch (error) {
        keep(typeof error?.code === 'string' ? error.code : 'TAB_ROUTE_FAILED')
        try { await route.abort() } catch (inner) { /* 首个码已保留 */ }
      }
    }
    const onResponse = (res) => {
      const request = res.request()
      if (wire.accepts(request)) { (expiry ?? wire).response(res); return }
      const entry = shell.get(request)
      if (entry === undefined || entry.responded) { keep('TAB_RESPONSE_UNEXPECTED'); return }
      entry.responded = true
      if (res.url() !== entry.req.url || res.status() !== 200) { keep('TAB_RESPONSE_INVALID'); return }
      tasks.push(task(async () => {
        if ((await res.allHeaders())['set-cookie'] !== undefined) fail('TAB_SET_COOKIE')
        const body = await res.body()
        if (entry.kind === 'health') {
          const json = JSON.parse(body.toString('utf8'))
          if ((json.status !== 'ok' && json.status !== 'degraded') || json.database !== 'ok') fail('TAB_HEALTH_INVALID')
        } else if (entry.kind === 'badge') {
          if (!Array.isArray(JSON.parse(body.toString('utf8')))) fail('TAB_BADGE_INVALID')
        } else if (scope.staticMatch(entry.req, { url: res.url(), status: res.status(), body }) !== true) {
          fail('TAB_STATIC_MISMATCH')
        }
      }))
    }
    page.on('response', onResponse)
    await context.route('**/*', onRoute)
    if (first !== null) throw fixed(first)
    const callback = async (rows) => {
      await wire.assertClean(rows)
      if (rows === null) {
        if ((await page.locator('[aria-label="退出账户工作区"]').count()) !== 0) fail('TAB_WORKSPACE_MOUNTED')
        if (!(await page.locator('section[data-testid="sb-session-login"] button')
          .filter({ hasText: /^连接本机已授权账户$/ }).isVisible())) fail('TAB_COLD_OPEN_MISSING')
        if ((await context.cookies()).length !== 0) fail('TAB_COOKIE_RESIDUE')
        return
      }
      if (rows.length === 0) fail('TAB_HOLDINGS_EMPTY')
      const header = page.locator('section[data-testid="sb-account-workspace"][data-mode="assignment"]')
        .getByRole('columnheader', { name: '持仓 / 数量', exact: true })
      if (!(await header.isVisible())) fail('TAB_HEADER_HIDDEN')
      screenSha256 = createHash('sha256').update(await page.screenshot({ type: 'png', animations: 'disabled', timeout: 3000 })).digest('hex')
    }
    const visit = restart ? holdSession : exerciseSession
    const out = await visit(page, wire.journey, callback, expected.accountId)
    if (first !== null) throw fixed(first)
    if (out.coldOpenRowCount !== 0 || !(out.rowCount > 0)) fail('TAB_FLOW_INVALID')
    await page.waitForLoadState('networkidle', {timeout:3500})
    let flow
    if (restart) {
      if (out.phase !== 'await-logout' || wire.journey.phase() !== out.phase ||
          out.actionCount !== 2 || first || wire.failure()) fail('TAB_HOLD_INVALID')
      const {createExpiry} = await import('./expired-session.mjs')
      const [cookie,...extra] = await context.cookies()
      if (!cookie?.value || cookie.name !== 'fams_fixture' || extra.length) fail('TAB_HOLD_COOKIE')
      try {
        await restart()
      } catch (error) {
        // Preserve a location, never the controller arguments or payload.
        const at = error?.stack?.match(/\bat (\w+) \([^\n()]+\.mjs:(\d{1,6}):\d+\)/)
        const stage = at && /^(restartReader|stopVersion|startVersion|drained|checkedMount|postCommand)$/.test(at[1])
          ? at[1].toUpperCase() + '_' + at[2] : 'FAILED'
        fail('TAB_RESTART_' + stage)
      }
      if (first || wire.failure() || page.url() !== DOC || count.document !== 1) fail('TAB_HOLD_INTERRUPTED')
      expiry = createExpiry(page, expected.accountId, cookie.value)
      page.setDefaultTimeout(8000)
      await page.getByRole('button', {name:'刷新账户',exact:true}).click()
      await page.locator('section[data-testid="sb-session-login"]').waitFor({ state:'visible' })
      await page.waitForLoadState('networkidle', {timeout:3500})
      flow = await expiry.finish()
      if (flow.cleared !== true || !(flow.denied >= 1) || expiry.failure()) fail('TAB_EXPIRY_FAILED')
    } else {
      if (out.phase !== 'done' || out.actionCount !== 3) fail('TAB_FLOW_INVALID')
      flow = await wire.finish()
      if (flow.completed !== true || flow.phase !== 'done' || flow.requestCount !== 8 ||
          flow.responseCount !== 8 || flow.actionCount !== 3) fail('TAB_FLOW_INVALID')
    }
    await Promise.all(tasks)
    if (first !== null) throw fixed(first)
    if ([...shell.values()].some(item => !item.responded)) fail('TAB_RESPONSE_MISSING')
    if (count.document !== 1 || count.script < 1 || count.stylesheet < 1 || count.badge < 1 || count.health < 1) fail('TAB_SHELL_INCOMPLETE')
    if (screenSha256 === null) fail('TAB_SCREEN_MISSING')
    await page.close()
    page = null
    await context.close()
    context = null
    if (expiry?.failure()) fail('TAB_EXPIRY_FAILED')
    if (first !== null) throw fixed(first)
    return { width, accountId: expected.accountId, rowCount: out.rowCount, document: count.document, script: count.script, stylesheet: count.stylesheet, badge: count.badge, health: count.health, screenSha256, flow, selection:out.selection, match:out.match }
  } catch (error) {
    keep(code(error))
    throw fixed(first)
  } finally {
    try { if (page !== null) await page.close() } catch (error) { /* 首个码已保留 */ }
    try { if (context !== null) await context.close() } catch (error) { /* 首个码已保留 */ }
  }
}
