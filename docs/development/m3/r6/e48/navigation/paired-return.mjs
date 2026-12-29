// Additional CAP185 trial: re-enter a route with its JS modules and
// in-memory account selection already present. Never intercept responses.
import { once } from './bplus-pages.mjs'

export function returnJourney(src) {
  src = once(src, 'const ALL_SLOTS =', `PHASES.reopen = {
  slots:[{key:'return:caps', route:'capabilities', status:200}],
  next:'recontext',
}
PHASES.recontext = {
  // SbAccountWorkspace reuses the original principal/account/instance context
  // for 30s. The entire visit has an 11s deadline. Keep the original
  // "after: context" dependency, and require a fresh capabilities response.
  slots:PHASES.context.slots.filter(s=>s.key!=='context').map(s=>({...s,key:'return:'+s.key})),
  next:'await-logout',
}
const ALL_SLOTS =`)
  src = once(src,"    if (spec.action !== name)",`    if (name === 'logout' && responseCount !== 11) fail('ACTION_RETURN_REQUIRED')
    if (spec.action !== name)`)
  return once(src, '    request: guard(request),', `    beginReturn: guard(() => {
      if (phase !== 'await-logout' || requestCount !== 7 || responseCount !== 7 ||
          actionCount !== 2 || inflight.size) fail('ACTION_RETURN_INVALID')
      phase = 'reopen'
    }),
    request: guard(request),`)
}

export function returnWire(src) {
  return once(src, '    evidence:()=>evidence,', `    beginReturn:()=>{
      if (!rowsChecked || locked !== null || doneChecked) throw fixed('WIRE_RETURN_INVALID')
      journey.beginReturn()
      rowsChecked = false
      for (const key of REQUIRED) if (key !== 'local' && key !== 'context') delete seen[key]
    },
    evidence:()=>evidence,`)
}

// Run the original DOM selection, symbol and quantity assertions twice.
// Both invocations wait for all scoped platform responses.
export function returnPage(src) {
  src = once(src, "  await waitPhase('await-logout')", "  async function checkRows() {\n  await waitPhase('await-logout')")
  return once(src, "  if (hold) return {selection, match, phase:'await-logout', rowCount:visibleRows.length, coldOpenRowCount, actionCount:2}", `  return {match,visibleRows}
  }
  if (hold) throw fixedError('PAGE_RETURN_CANNOT_RESTART')
  const before = await checkRows()
  const {match,visibleRows} = await checkRows()
  if (JSON.stringify(before.visibleRows) !== JSON.stringify(visibleRows)) throw fixedError('PAGE_RETURN_CHANGED')`)
}

export function returnPosition(src) {
  src = once(src, 'import {watchPaint,readPaint}', 'import {watchPaint,readPaint,leaveRoute,enterRoute,inspectView}')
  src = once(src, '      clock = await readPaint(page)', `      if (!clock) {
        clock = await readPaint(page)
        await leaveRoute(page)
        wire.beginReturn()
        await enterRoute(page,'/positions')
        return
      }
      const after = await readPaint(page)
      if (after.timeOrigin !== clock.timeOrigin || page.url() !== DOC) fail('TAB_RETURN_CHANGED')
      clock = {...after, setup:clock}
      if (process.env.E48_NAV_PASS === '0') await inspectView(page,'/positions',scope.binding.client)`)
  src = once(src, 'flow.requestCount !== 8', 'flow.requestCount !== 12')
  return once(src, 'flow.responseCount !== 8', 'flow.responseCount !== 12')
}

export function returnLive(src) {
  src = once(src, 'import {watchPaint,readPaint}', 'import {watchPaint,readPaint,leaveRoute,enterRoute,inspectView}')
  src = once(src, '    const shot = await page.screenshot(', `    if (held === 'return' && process.env.E48_NAV_PASS === '0') await inspectView(page,path,client)
    const shot = await page.screenshot(`)
  return once(src, '    if (held && active.scope.guide) {', `    if (held === 'return') {
      await still()
      await leaveRoute(page)
      await flush()
      active = visit
      await enterRoute(page,path)
    } else if (held && active.scope.guide) {`)
}

export function returnTiming(src) {
  src = once(src,'    const clock = window.__r6Visible', '    let start = 0\n    let clock = window.__r6Visible')
  src = once(src,'clock.contentMs = performance.now()', 'clock.contentMs = performance.now() - start')
  src = once(src,'if (kind !== 0) clock.readyMs', 'if (start || kind !== 0) clock.readyMs')
  src = once(src,'  }, {kind, role})', `    window.__r6Return = path => {
      if (!clock.contentMs || start || location.pathname !== '/user-guide') throw Error('return state')
      start = performance.now()
      clock = window.__r6Visible = {readyMs:null, contentMs:null, start}
      history.pushState({idx:(history.state?.idx||0)+1},'',path)
      dispatchEvent(new PopStateEvent('popstate',{state:history.state}))
      requestAnimationFrame(frame)
    }
  }, {kind, role})`)
  src += `
let viewBytes = 0
// Only the separate, untimed pass 0 of --sealed-reanchor-return.
// Never emit a live DOM, a URL from the browser, cookies or response bodies.
export async function inspectView(page, path, client) {
  const kind = pages.indexOf(path)
  assert(kind >= 0 && ['N','C'].includes(client))
  const target = page.locator([
    '[data-testid="sb-account-workspace"][data-account="alipay"][data-context-account="alipay"] tr.ant-table-row',
    '[data-testid="alipay-current-advice-result"]',
    '[data-testid="daily-review-workbench"] [aria-label="复盘摘要"]',
    '[role="dialog"]',
    '[data-testid="alipay-current-advice-result"]',
  ][kind]).filter({hasText: kind === 0 ? '009725' : kind === 3 ? 'op-buy' : /./}).first()
  const bounds = () => target.evaluate(el => {
    const {left,top,right,bottom} = el.getBoundingClientRect()
    const x = (Math.max(left,0) + Math.min(innerWidth,right)) / 2
    const y = (Math.max(top,0) + Math.min(innerHeight,bottom)) / 2
    const hit = el.contains(document.elementFromPoint(x,y))
    return {top,bottom,left,right,hit,width:innerWidth,height:innerHeight}
  },undefined,{timeout:4000})
  const before = await bounds()
  const picture = async () => {
    const bytes = await page.screenshot({type:'jpeg',quality:78,animations:'disabled',timeout:5000})
    assert(bytes.length <= 192 * 1024)
    return bytes.toString('base64')
  }
  const start = kind === 1 && client === 'C' && before.width === 390 ? await picture() : null
  await target.evaluate(el => el.scrollIntoView({block:'center', inline:'nearest',behavior:'instant'}))
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))
  const after = await bounds()
  const focus = client === 'C' && [390,1440].includes(before.width) ? await picture() : null
  const data = {client,kind,before,after,start,focus}
  const line = JSON.stringify(data)
  viewBytes += Buffer.byteLength(line)
  assert(viewBytes <= 1536 * 1024)
  console.log('E48_VIEW ' + line)
}

export async function leaveRoute(page) {
  await page.evaluate(() => {
    history.pushState({idx:(history.state?.idx||0)+1},'', '/user-guide')
    dispatchEvent(new PopStateEvent('popstate',{state:history.state}))
  })
  await page.getByTestId('user-guide-page').waitFor()
  await page.waitForFunction(()=>!document.querySelector(
    '[data-testid="sb-account-workspace"],[data-testid="daily-review-workbench"],[role="dialog"]'))
  await page.waitForLoadState('networkidle')
}
export async function enterRoute(page,path) {
  assert(pages.includes(path))
  await page.evaluate(path=>window.__r6Return(path),path)
  await page.getByTestId('user-guide-page').waitFor({state:'detached'})
}
`
  src = once(src,'    const proof = await tab.visit({rows,server:client,seq},page)',`    const setup = await tab.visit({rows,server:client,seq},page)
    const proof = await tab.visit({rows,server:client,seq},page,'return')
    assert.equal(setup.doc,proof.doc)
    assert.equal(setup.link,proof.link)
    assert.equal(setup.clock.timeOrigin,proof.clock.timeOrigin)
    proof.clock.setup = setup.clock
    for (const key of ['assets','health','badges']) proof[key] += setup[key]`)
  src = once(src,'  const targets = plan(', "  assert(pass>=0 && pass<=10)\n  const targets = plan(")
  src = once(src,'    if (pass) for (const t of targets) await sample(t,true)', '    // Warm-up is inside each measured visit, before starting the return clock.')
  return once(src,'warmups:pass?30:0','warmups:30,mode:pass?"same-tab":"visual-only"')
}
