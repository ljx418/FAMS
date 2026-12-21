import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { origin, pages } from './guard.mjs'
import { shellProfile } from './shell-profile.mjs'
import { guideProfile } from './guide-profile.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const emit = data => console.log('E48_TAB ' + JSON.stringify(data))

// No routing substitutions. A stale tab reuses one context and document;
// the next profile is enabled only for the selected historical record.
export async function openTab(browser, client, width) {
  const context = await browser.newContext({ serviceWorkers:'block', viewport:{width,height:900}, acceptDownloads:false })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const seen = new Map()
  const tasks = new Set()
  const errors = []
  let active, ids, nonce, last
  const fail = error => errors.push(String(error.message ?? error).slice(0,280))
  const clean = () => assert.deepEqual(errors,[])
  const check = promise => {
    tasks.add(promise)
    promise.catch(fail).finally(() => tasks.delete(promise))
  }
  page.on('pageerror', fail)
  page.on('crash', () => fail('page crashed'))
  page.on('download', () => fail('unexpected download'))
  page.on('popup', () => fail('unexpected popup'))
  page.on('requestfailed', r => fail(r.method()+' '+r.url()+' '+r.failure()?.errorText))
  await context.route('**/*', async route => {
    const r = route.request()
    try {
      const req = {method:r.method(),url:r.url(),redirectedFrom:r.redirectedFrom(),postData:r.postData(),
        headers:await r.allHeaders(),resourceType:r.resourceType()}
      const kind = active.scope.describe(req)
      assert(kind !== null, 'denied '+req.method+' '+req.resourceType+' '+req.url)
      assert.equal(r.frame(),page.mainFrame())
      seen.set(r,{ req, kind, visit:active })
    } catch (error) { fail(error); return route.abort() }
    return route.continue()
  })
  page.on('response', response => check((async () => {
    const r = response.request()
    const {req,kind,visit} = seen.get(r) ?? {}
    assert(req, 'unbound response: '+response.url())
    const status = response.status()
    assert.equal(status,200,req.url)
    assert.equal(response.url(),req.url)
    assert.equal(await response.headerValue('set-cookie'),null)
    const body = await response.body()
    if (kind === 'static') {
      assert(visit.scope.staticMatch(req,{url:req.url,status,body}),req.url)
      if (req.resourceType==='document') visit.documents++
      visit.assets++
    } else {
      const data = JSON.parse(body.toString())
      visit.scope.verify(kind,data)
      if (kind!== 'badge' && !visit.scope.task && kind === 0) ids = data.items.map(i=>i.id)
      if (kind === 'health') visit.health++
      else if (kind === 'badge') visit.badges++
      else visit.calls[kind]++
    }
    visit.trace.push([kind,req.url,hash(body)])
    seen.delete(r)
  })()))
  async function flush() {
    const until = Date.now()+6000
    do {
      await delay(80)
      clean()
      if (!seen.size && !tasks.size) return
    } while (Date.now()<until)
    throw Error('unresolved responses: '+seen.size+' / '+tasks.size)
  }
  async function still() {
    assert(nonce)
    assert.equal(page.url(),last)
    assert.equal(await page.evaluate(()=>window.__famsPageToken),nonce)
    assert.deepEqual(await context.cookies(),[])
    clean()
  }
  async function guide(rows) {
    assert(!active && client==='N')
    active = {scope:guideProfile(rows),documents:0,assets:0,trace:[]}
    last = origin+'/user-guide'
    await page.goto(last,{waitUntil:'domcontentloaded'})
    await page.getByTestId('user-guide-page').waitFor()
    nonce = await page.evaluate(()=>window.__famsPageToken = performance.timeOrigin + ':' + Math.random())
    await page.waitForLoadState('networkidle')
    await flush()
    assert.equal(active.documents,1)
    assert(active.assets>1)
    await still()
    console.log('E48_GUIDE '+JSON.stringify({doc:hash(nonce),assets:active.assets,client,trace:hash(JSON.stringify(active.trace))}))
  }
  async function visit(opts, path, held = false) {
    const scope = shellProfile({ ...opts, client, page:path })
    const visit = { scope, calls:scope.urls.map(()=>0), documents:0, badges:0, health:0, assets:0, trace:[] }
    if (held && active.scope.guide) {
      await still()
      assert.equal(path,pages[1])
      assert.equal(opts.server,'C')
      active = visit
      await page.evaluate(next=>{
        history.pushState({idx:(history.state?.idx||0)+1},'',next)
        dispatchEvent(new PopStateEvent('popstate',{state:history.state}))
      },path)
    } else if (held) {
      await still()
      assert(!scope.task && !scope.list)
      assert.notEqual(scope.selected,active.scope.selected)
      await page.getByRole('button',{name:'历史复盘'}).click()
      const buttons = page.getByRole('dialog').locator('button.w-full').filter({hasText:'复盘资产'})
      assert.deepEqual(ids.filter(id=>id===scope.selected),[scope.selected])
      const target = buttons.nth(ids.indexOf(scope.selected))
      await target.waitFor()
      assert.equal(await buttons.count(),ids.length)
      await target.focus()
      assert(await target.evaluate(e=>document.activeElement===e))
      await flush()
      active = visit
      await target.press('Enter')
    } else {
      assert(!active)
      active = visit
      await page.goto(origin+path,{waitUntil:'domcontentloaded'})
      nonce = await page.evaluate(()=>window.__famsPageToken = performance.timeOrigin + ':' + Math.random())
    }
    const expected = origin + (scope.list ? '/daily-reviews/'+scope.selected : path)
    await page.waitForURL(expected,{waitUntil:'domcontentloaded'})
    await page.waitForLoadState('networkidle')
    await flush()
    assert(visit.calls.every(n=>n>0),JSON.stringify(visit.calls))
    assert.equal(visit.documents,held?0:1)
    if (!held) assert(visit.assets>1 && visit.health>0)
    const bench = page.getByTestId('daily-review-workbench')
    const advice = bench.getByTestId('alipay-current-advice-result')
    const summary = bench.getByRole('region',{name:'复盘摘要'})
    if (scope.task) {
      const dialog = page.getByRole('dialog',{name:'任务详情'})
      await dialog.getByText('op-buy',{exact:true}).first().waitFor()
    } else if (scope.selected==='buy') {
      await advice.getByText('复盘状态待核',{exact:true}).waitFor()
      assert.equal(await summary.count(),0)
      assert.equal(await bench.getByTestId('alipay-one-click-result').count(),0)
      if (client==='C') await advice.getByText('执行边界已锁定',{exact:true}).waitFor()
    } else {
      await summary.waitFor()
      assert.equal(await advice.count(),0)
    }
    last=expected
    await still()
    const over = await page.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth)
    const shot = await page.screenshot({type:'png', timeout:6000})
    await flush()
    emit({seq:opts.seq, client, server:opts.server, path, width, held, doc:hash(nonce), assets:visit.assets,
      calls:visit.calls, badges:visit.badges, health:visit.health, trace:hash(JSON.stringify(visit.trace)), over,
      shot:hash(shot), bytes:shot.length, link:hash(JSON.stringify([scope.selected,scope.operationId]))})
  }
  async function close() {
    try { await flush() } finally { await context.close() }
    clean()
  }
  return {visit,still,close,guide}
}
