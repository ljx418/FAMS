import { valid as validIntent } from './guard.mjs'
import { shellProfile } from './shell-profile.mjs'
// Called inside the original guarded Chromium context. Restore storage only;
// responses, history, focus and routing all come from the installed pages.
async function pendingJourney(browser) {
  const entry = pages[1]
  const slot = channel => 'fams.dailyReview.' + channel + 'Pending.v1'
  let active, held
  async function start() {
    const tab = await openTab(browser,'C',390)
    const { page, setScope, flush } = tab.pending()
    const storage = channel => page.evaluate(key=>sessionStorage.getItem(key),slot(channel))
    let doc, state
    async function load(opts, record, channel, id, wrong = false) {
      const {role,rows} = opts
      const base = shellProfile({rows,client:role,server:role,page:entry})
      const key = record.keys.get(id)
      const raw = JSON.stringify({v:1,kind:'unknown',idempotencyKey:key,at:Date.now()})
      const marker = slot(channel)
      state = {id,key,raw,channel}
      const visit = setScope(base)
      await page.goto(intentWeb+entry,{waitUntil:'networkidle'})
      await flush()
      assert.equal(visit.documents,1)
      assert.equal(await storage(channel),null)
      await page.evaluate(([k,v])=>sessionStorage.setItem(k,v),[marker,raw])
      return reload(opts,record,wrong)
    }
    async function reload(opts,record,wrong=false) {
      const {seq,role,rows} = opts
      const {channel,key,raw} = state
      const base = shellProfile({rows,client:role,server:role,page:entry})
      const visit = setScope(base)
      const before = await page.evaluate(()=>performance.timeOrigin)
      await page.reload({waitUntil:'networkidle'})
      await flush()
      assert.equal(visit.documents,1)
      assert(visit.assets>1 && visit.health>0 && visit.calls.every(n=>n>0))
      assert.equal(await storage(channel),raw)
      doc = await page.evaluate(()=>performance.timeOrigin)
      assert.notEqual(doc,before)
      const banner = page.getByTestId(channel+'-pending-banner')
      const retry = banner.getByRole('button',{name:/重试/})
      const verify = banner.getByRole('button',{name:/查询核对本轮是否已受理/})
      const count = await banner.count()
      let focus = 'absent'
      if (role==='C' || count) {
        await banner.waitFor()
        assert((await banner.innerText()).includes(key))
        assert(await retry.isDisabled())
        assert.equal(await verify.isDisabled(),wrong)
        focus = await verify.evaluate(el=>document.activeElement===el?'verify':
          document.activeElement?.getAttribute('tabindex')==='-1' &&
          el.closest('[data-testid$="-pending-banner"]')?.contains(document.activeElement)?'hint':'elsewhere')
      }
      const overflow = await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)
      const evidence = {seq,channel,key,focus,overflow,wrong,retained:true}
      console.log('E48_PENDING '+JSON.stringify({point:'reload',...evidence}))
      state.client = role
      state.verify = verify
      state.banner = banner
    }
    async function resolve(opts,record) {
      const {seq,role,rows} = opts
      const {channel,id,key,raw,verify,banner,client} = state
      const base = shellProfile({rows,client,server:role,page:entry})
      const urls = [listByKey,...[...record.ids.keys()].map(i=>detailUrl(i)),detailUrl(id,'/workflow')]
      assert.equal(await page.evaluate(()=>performance.timeOrigin),doc)
      assert.equal(await storage(channel),raw)
      assert.equal(key,record.keys.get(id))
      assert(await verify.isEnabled())
      const visit = setScope({
        ...base,urls,
        describe(req) {
          if (!validIntent(req)) return null
          const i = urls.indexOf(req.url)
          if (req.resourceType==='fetch' && i>=0) return i
          const kind = base.describe(req)
          if (kind===0) return 'history'
          return ['health','badge','static'].includes(kind)?kind:null
        },
        verify(kind,data) {
          if (kind===0 || kind==='history') return record.checkList(data)
          if (typeof kind!=='number') return base.verify(kind,data)
          if (kind===urls.length-1) return assert.equal(data.reviewId,id)
          const row = [...record.ids.keys()][kind-1]
          assert.equal(record.checkDetail(row,data),record.keys.get(row))
        },
      })
      await Promise.all([
        page.waitForResponse(r=>r.url()===urls.at(-1) && r.status()===200),
        verify.press('Enter'),
      ])
      await page.waitForURL(intentWeb + '/daily-reviews/' + id,{waitUntil:'domcontentloaded'})
      await banner.waitFor({state:'detached'})
      await page.waitForLoadState('networkidle')
      await flush()
      assert.equal(await storage(channel),null)
      assert.equal(await page.evaluate(()=>performance.timeOrigin),doc)
      assert.equal(visit.documents,0)
      assert(visit.calls.every(n=>n>0),JSON.stringify(visit.calls))
      assert.equal(visit.calls[0],1)
      console.log('E48_PENDING '+JSON.stringify({point:'resolved',seq,client,channel,key,
        reviewId:id,operationId:record.ids.get(id),sameDocument:true,cleared:true,reads:visit.calls}))
    }
    return {load,reload,resolve,close:tab.close}
  }
  async function online(opts,record) {
    if (opts.seq===1) {
      active = await start()
      await active.load(opts,record,'alipay',saved)
      await active.resolve(opts,record)
      await active.close()
      held = await start()
      await held.load(opts,record,'broker',opts.expected.reviewId)
    } else if (opts.seq===2) {
      await held.resolve(opts,record)
      await held.close()
      held = await start()
      await held.load(opts,record,'alipay',saved)
    } else {
      await held.reload(opts,record)
      await held.resolve(opts,record)
      await held.close()
      for (const channel of ['broker','alipay']) {
        active = await start()
        await active.load(opts,record,channel,channel==='broker'?saved:opts.expected.reviewId,true)
        await active.close()
      }
    }
  }
  return { online }
}
