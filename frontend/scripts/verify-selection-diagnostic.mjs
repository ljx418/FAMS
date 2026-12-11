/** Host browser/transport controller only. No application imports or research computation. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {chromium} from 'playwright'

const base=process.env.SELECTION_PREVIEW_URL, out=resolve(process.env.SELECTION_BROWSER_OUT??'')
assert(base&&/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(base));assert(out.startsWith('/home/administrator/.local/share/fams-research/'))
mkdirSync(out);const endpoint='/api/v1/research/equity-leader/selection-diagnostic',url=base+'/strategy-research/equity-grid'
const checks=[],errors=[],requests=[],websockets=[],failures=[],expectedTransportErrors=[]
let expected503=0
const check=(name,ok,detail=null)=>{checks.push({name,passed:Boolean(ok),detail});assert(ok,name)}
const sha=b=>createHash('sha256').update(b).digest('hex')
const pointText=v=>v===null?'无证据':(v*100).toFixed(4)+' 个百分点'
const fractionText=v=>v===null?'无证据':v.toFixed(4)
let browser
try{
  const response=await fetch(base+endpoint);check('real new route crosses original constrained bridge',response.status===200)
  const api=await response.json();check('accepted diagnostic seal and non-economic conclusion',api.identity.sealSha256==='ca044061613b8f64aa2d0c71c5b8fce8fa49ed29c4afdff8723def6b684e9a12'&&api.decision.status==='INSUFFICIENT_EVIDENCE'&&!api.decision.economicQualification)
  check('real projection below unchanged one MiB bridge ceiling',Number(response.headers.get('content-length'))<1048576)
  for(const bad of ['/selection-diagnostics','/selection-diagnostic/extra','/selection-diagnosticx'])check('nearby unlisted bridge route refused '+bad,(await fetch(base+'/api/v1/research/equity-leader'+bad)).status===404)
  check('bridge refuses POST',(await fetch(base+endpoint,{method:'POST'})).status===405)
  check('actual API refuses query',(await fetch(base+endpoint+'?h=5&h=20')).status===400)
  const build=JSON.parse(readFileSync(process.env.SELECTION_BUILD_ROOT+'/build-manifest.json','utf8'))
  for(const file of build.files){const served=Buffer.from(await(await fetch(base+'/'+file.path)).arrayBuffer());check('actual served build asset '+file.path,served.length===file.bytes&&sha(served)===file.sha256)}
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext(),page=await context.newPage()
  page.on('console',m=>{if(m.type()==='error'){if(expected503>0&&m.location().url===base+endpoint&&m.text().includes('503')){expected503--;expectedTransportErrors.push(m.text())}else errors.push(m.text())}});page.on('pageerror',e=>errors.push(String(e)))
  page.on('request',r=>requests.push({url:r.url(),method:r.method()}));page.on('websocket',s=>websockets.push(s.url()));page.on('requestfailed',r=>failures.push({url:r.url(),error:r.failure()?.errorText}))
  await page.goto(url);await page.getByTestId('sd-panel').waitFor()
  check('diagnostic default lane has no legacy controls',await page.getByTestId('rr-controls').count()===0)
  const text=await page.getByTestId('sd-panel').innerText()
  for(const literal of ['证据不足','非PIT','非样本外','重叠标签','费用未计','不是组合NAV','不能判断年化5%','2021（部分年）','2026（部分年）'])check('visible limitation '+literal,text.includes(literal))
  const rows=await page.getByTestId('sd-overall').locator('tbody tr').allTextContents()
  check('all six original cells are visible',rows.length===6)
  for(const [i,m] of api.metrics.filter(m=>m.decisionYear===null).entries())check('visible original whole cell '+m.configId+'/'+m.horizon,rows[i].includes(fractionText(m.meanSpearmanIc))&&rows[i].includes(pointText(m.meanTopMinusPool))&&rows[i].includes(pointText(m.statistics.topMinusBottom.mean)))
  for(const config of ['r15-band6','c4-overheat-only-stock-ablation']){
    await page.getByLabel('诊断评分配置',{exact:true}).selectOption(config)
    for(const h of [5,20,60]){
      await page.getByLabel('诊断标签期限',{exact:true}).selectOption(String(h))
      const whole=api.metrics.find(m=>m.configId===config&&m.horizon===h&&m.decisionYear===null)
      const coverage=await page.getByTestId('sd-coverage').innerText()
      check('coverage and tail follow original selection '+config+'/'+h,coverage.includes('120320')&&coverage.includes('880')&&coverage.includes(`尾部 ${h}日`)&&coverage.includes(String(whole.availableNonTailPairs)))
      for(const year of [2021,2022,2023,2024,2025,2026]){
        await page.getByRole('button',{name:`${year}年${h}日统计`,exact:true}).click()
        const metric=api.metrics.find(m=>m.configId===config&&m.horizon===h&&m.decisionYear===year)
        const detail=await page.getByTestId('sd-annual-detail').innerText()
        check('annual original metric '+config+'/'+year+'/'+h,detail.includes(fractionText(metric.meanSpearmanIc))&&detail.includes(pointText(metric.meanTopMinusPool))&&detail.includes(`有效IC日 ${metric.statistics.spearmanIc.validDates}`))
      }
    }
  }
  const missing=api.coverage.configs[1].missingSymbolsByDate[0]
  await page.getByLabel('缺项决策日',{exact:true}).selectOption(missing.decisionDate)
  const missingText=await page.getByTestId('sd-missing').innerText()
  check('exact unavailable symbols exposed',missing.missing.every(s=>missingText.includes(s.symbol)&&missingText.includes(s.reason)))
  for(const metric of ['correlation','jaccard','changes']){
    await page.getByLabel('排名图指标',{exact:true}).selectOption(metric)
    const actual=await page.getByTestId('sd-rank-line').first().getAttribute('points')
    const value=r=>metric==='correlation'?r.scoreRankCorrelation.value:metric==='jaccard'?r.topJaccard:r.rankChangedCount
    const min=metric==='correlation'?-1:0,max=metric==='changes'?100:1
    const expected=api.comparison.map((r,i)=>`${40+i/(api.comparison.length-1)*920},${180-(value(r)-min)/(max-min)*150}`).join(' ')
    check('actual SVG points match sealed '+metric,actual===expected)
  }
  const last=api.comparison.at(-1);await page.getByLabel('检视排名日期',{exact:true}).selectOption(last.decisionDate)
  check('last exact rank date and count', (await page.getByTestId('sd-rank-detail').innerText()).includes(`${last.decisionDate}：共同可观察 ${last.commonObservableCount}`))
  await page.getByTestId('sd-evidence').locator('summary').click()
  check('evidence exposes accepted identities and original difference',(await page.getByTestId('sd-evidence').innerText()).includes(api.identity.sealSha256)&&(await page.getByTestId('sd-evidence').innerText()).includes('stockOverheatPenalty'))
  for(const width of [390,768,1440]){
    await page.setViewportSize({width,height:960});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:out+`/diagnostic-${width}.png`,fullPage:true})
    check('actual page has no horizontal overflow '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
    check('controls remain visible '+width,await page.getByLabel('诊断评分配置',{exact:true}).isVisible())
  }
  await page.keyboard.press('Tab');await page.getByLabel('诊断评分配置',{exact:true}).focus()
  check('visible keyboard focus',await page.getByLabel('诊断评分配置',{exact:true}).evaluate(e=>getComputedStyle(e).outlineWidth==='3px'))
  await page.getByRole('button',{name:'既有组合与网格结果',exact:true}).click()
  await page.getByTestId('rr-controls').waitFor();await page.getByTestId('rr-chart').waitFor()
  check('legacy lane still renders actual curve and controls',await page.getByTestId('rr-chart').count()===1&&await page.getByTestId('sd-panel').count()===0)
  const health=await(await fetch(base+'/api/v1/research/equity-leader/health')).json()
  check('legacy API packet pin unchanged',health.identity.packetManifestSha256==='fb832a3b57b3f766670e8f4324b707b13d22b3b657d5298ad8cbbaaf7b02d3ca')
  await page.getByRole('button',{name:'选股评分诊断',exact:true}).click();await page.getByTestId('sd-panel').waitFor()
  check('lane round trip restores independent diagnostic',await page.getByTestId('rr-controls').count()===0)

  // Deliberately forged wire metadata: no stale or partial successful content may remain.
  const forged=structuredClone(api);forged.identity.sealSha256='0'.repeat(64)
  await page.route('**'+endpoint,r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(forged)}))
  await page.reload();await page.getByTestId('sd-error').waitFor()
  check('forged identity clears all successful content',await page.getByTestId('sd-overall').count()===0)
  await page.unroute('**'+endpoint);await page.getByRole('button',{name:'重试读取诊断',exact:true}).click();await page.getByTestId('sd-panel').waitFor()
  check('retry restores only verified response',await page.getByTestId('sd-overall').locator('tbody tr').count()===6)
  expected503=1
  await page.route('**'+endpoint,r=>r.fulfill({status:503,contentType:'application/json',body:'{}'}))
  await page.reload();await page.getByTestId('sd-error').waitFor()
  check('HTTP failure never shows previous successful data',await page.getByTestId('sd-overall').count()===0)
  await page.unroute('**'+endpoint)
  let release, seen=0
  const delay=new Promise(done=>{release=done})
  await page.route('**'+endpoint,async r=>{seen++;if(seen!==1){await r.continue();return;}await delay;try{await r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(forged)})}catch{ /* aborted, unmounted generation */ }})
  await page.reload();await page.getByTestId('sd-loading').waitFor()
  await page.getByRole('button',{name:'既有组合与网格结果',exact:true}).click();await page.getByTestId('rr-controls').waitFor()
  await page.getByRole('button',{name:'选股评分诊断',exact:true}).click();await page.getByTestId('sd-panel').waitFor()
  release();await page.waitForTimeout(100)
  check('late old response cannot replace new lane generation',await page.getByTestId('sd-error').count()===0&&await page.getByTestId('sd-overall').locator('tbody tr').count()===6)
  await page.unroute('**'+endpoint)
  // A legitimate nullable diagnostic field remains unknown, not numeric zero.
  const nullable=structuredClone(api);nullable.metrics[0].meanSpearmanIc=null;nullable.metrics[0].statistics.spearmanIc.mean=null
  await page.route('**'+endpoint,r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(nullable)}))
  await page.reload();await page.getByTestId('sd-panel').waitFor()
  check('real rendered nullable cell is unknown not zero',(await page.getByTestId('sd-overall').locator('tbody tr').first().innerText()).includes('无证据'))
  await page.unroute('**'+endpoint)
  // Finish on the true response, preserving actual three-width screenshots above.
  await page.reload();await page.getByTestId('sd-panel').waitFor()
  check('no console or page errors',errors.length===0,errors)
  check('all page transport stays same-origin GET',requests.every(r=>r.url.startsWith(base+'/')&&r.method==='GET'),requests)
  check('no websocket or persistent browser state',websockets.length===0&&await page.evaluate(()=>localStorage.length===0&&sessionStorage.length===0))
  check('no unexpected request failure',failures.every(r=>r.error?.includes('ERR_ABORTED')),failures)
  writeFileSync(out+'/api-response.json',JSON.stringify(api)+'\n',{flag:'wx'})
}catch(error){
  checks.push({name:'browser controller completed',passed:false,detail:String(error)})
  throw error
}finally{
  if(browser)await browser.close()
  writeFileSync(out+'/browser-evidence.json',JSON.stringify({status:checks.every(c=>c.passed)?'PASSED':'FAILED',checks,errors,expectedTransportErrors,requests,websockets,failures,passed:checks.filter(c=>c.passed).length,failed:checks.filter(c=>!c.passed).length},null,2)+'\n',{flag:'wx'})
}
