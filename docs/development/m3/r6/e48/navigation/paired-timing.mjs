// Executed only in the isolated two-server chroot. Measure visible content
// on the browser's navigation clock, not Playwright's networkidle/screenshot.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { bindNavigation, pages } from './guard.mjs'
import { plan } from './nav-plan.mjs'

export async function watchPaint(page, path, role) {
  const kind = pages.indexOf(path)
  assert(kind >= 0)
  await page.addInitScript(({kind, role}) => {
    const seen = node => node && node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility === 'visible'
    function shows(selector, text) {
      return [...document.querySelectorAll(selector)].some(n =>
        seen(n) && n.innerText.includes(text))
    }
    const clock = window.__r6Visible = {readyMs:null, contentMs:null}
    function frame() {
      const now = performance.now()
      if (kind === 0 && clock.readyMs === null &&
        shows('[data-testid="sb-session-login"] button', '连接本机已授权账户')) clock.readyMs = now
      const complete = kind === 0
        ? shows('[data-testid="sb-account-workspace"][data-account="alipay"][data-context-account="alipay"] tr.ant-table-row','009725')
        : kind === 2
          ? seen(document.querySelector('[data-testid="daily-review-workbench"] [aria-label="复盘摘要"]'))
          : kind === 3
            ? shows('[role="dialog"]','op-buy')
            : shows('[data-testid="alipay-current-advice-result"]',
                role === 'C' ? '本轮已记录，但未放行可核对草案' : '复盘状态待核')
      if (!complete) return requestAnimationFrame(frame)
      // Charge the following frame; on non-login pages use the stricter
      // criterion of actual content for readiness as well.
      requestAnimationFrame(() => {
        clock.contentMs = performance.now()
        if (kind !== 0) clock.readyMs = clock.contentMs
      })
    }
    requestAnimationFrame(frame)
  }, {kind, role})
}

export async function readPaint(page) {
  await page.waitForFunction(() => window.__r6Visible?.contentMs > 0, undefined, {timeout:3000})
  const value = await page.evaluate(() => ({
    ...window.__r6Visible, over:document.documentElement.scrollWidth - innerWidth,
    timeOrigin:performance.timeOrigin,
  }))
  assert(value.readyMs > 0 && value.contentMs >= value.readyMs)
  return value
}

// Keep only the synthetic fields required by the offline position checker.
export function positionEvidence(caps, body, visibleRows) {
  const {schemaVersion, principalId, storageReady, allowedAccounts} = caps
  const {snapshot} = body.context
  const {snapshotId, asOf, accountId, accountGroup, sourceSetSha256} = snapshot
  const holdings = snapshot.holdings.map(({holdingId, symbol, quantity})=>({holdingId, symbol, quantity}))
  return {
    capabilities:{schemaVersion,principalId,storageReady,allowedAccounts},
    result:{schemaVersion:body.schemaVersion, status:body.status, principalId:body.principalId,
      accountId:body.accountId, snapshotId:body.snapshotId, dataAsOf:body.dataAsOf,
      context:{snapshot:{schemaVersion:snapshot.schemaVersion, principalId:snapshot.principalId,
        accountId,accountGroup,snapshotId,asOf,sourceSetSha256,holdings}}},
    visibleRows:visibleRows.map(({symbol,quantity})=>({symbol,quantity})),
  }
}

async function pageRun(browser, rows, expected, target) {
  const {page, client, width, seq} = target
  if (page === pages[0]) {
    const {positionTab} = await import('./position-tab.mjs')
    const scope = bindNavigation({rows,...target,target:'CAP185'})
    const {clock, evidence, document, script, stylesheet, health, badge, screenSha256, rowCount} =
      await positionTab(browser, expected, scope, width)
    assert.equal(document,1)
    assert.equal(rowCount,evidence.visibleRows.length)
    return {clock,position:evidence, assets:document+script+stylesheet, health,badges:badge, shot:screenSha256}
  }
  const {openTab} = await import('./live-tab.mjs')
  const tab = await openTab(browser,client,width)
  try {
    const proof = await tab.visit({rows,server:client,seq},page)
    await tab.still()
    return proof
  } finally { await tab.close() }
}

export async function measure(pass, rows, expected, visit, emit) {
  assert.equal(expected.accountId,'alipay')
  assert.equal(expected.accountGroup,expected.accountId)
  assert(expected.cash && expected.holdings.length > 0 && expected.holdings.every(r=>r.sourceRef))
  const {launch} = await import('./position-launch.mjs')
  const targets = plan('CAP185').slice(pass*30,pass*30+30)
  assert.equal(targets.length,30)
  const browser = await launch()
  try {
    const sample = async (target,warmup) => {
      const proof = await visit(target.client, () => pageRun(browser, rows, expected, target))
      assert.equal(browser.contexts().length,0)
      assert(proof.assets>1 && proof.health>0)
      const data = {seq:target.seq, role:target.client, path:target.page, width:target.width, ...proof}
      const traceId = createHash('sha256').update(JSON.stringify(data)).digest('hex')
      emit(warmup?'WARM':'SAMPLE', warmup?{seq:target.seq,traceId}:{...data,traceId})
    }
    // Same live Chromium, Vite pair, servers and ledgers, but no carried
    // authentication, cookies, private page state or mock response cache.
    if (pass) for (const t of targets) await sample(t,true)
    for (const t of targets) await sample(t,false)
  } finally { await browser.close() }
  assert(!browser.isConnected())
  emit('BATCH',{pass,samples:targets.length,warmups:pass?30:0})
}
