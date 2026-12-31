import assert from 'node:assert/strict'
import fs from 'node:fs'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {start,stop,api,origin,front,prefix,base,request,admission,deltaMs,say,userId,file,hash,logs} from './sample.mjs'
import {openLab,webDigest} from './lab.mjs'
import {DatabaseSync} from 'node:sqlite'
try {
await start()
const {createRequire}=await import('node:module')
const {assertPartition,assertGuard}=await import('/work/C/backend/tests/retire19/frontend/b-monitor.mjs')
async function launch() {
  const {chromium} = createRequire(import.meta.url)('/work/pw/playwright-core')
  const env = { TMPDIR:process.env.TMPDIR, HOME:process.env.HOME }
  process.env.TMPDIR='/work/profile'
  process.env.HOME='/work/profile'
  try {
    assertPartition()
    assertGuard({reportPath:'/work/b-monitor.json'})
    return await chromium.launch({executablePath:'/work/chrome/chrome-headless-shell',headless:true})
  } finally {
    for (const [k,v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k]
      else process.env[k]=v
    }
  }
}
const frontServer=await openLab()
const breach=async (method,path,src)=>{const response=await fetch(origin+path,{method,headers:{origin:src,'content-type':'application/json'},body:method==='POST'?'{}':undefined});await response.arrayBuffer();assert.equal(response.status,403)}
await breach('POST',prefix+'/run','http://127.0.0.1:3000')
await breach('POST','/api/v1/transactions',origin)
await breach('GET',prefix,'http://evil.invalid')
const health=await fetch(origin+'/health');assert.equal((await health.json()).status,'ok');say('boundary',{denied:3,webDigest})
let dropped,browser,ctx,page,err=[],requests=[],write=[],ongoing=[],pages=[],unsafe=[]
const clean=s=>s.replace(/[0-9a-f]{8}-[-0-9a-f]{27}/g,':id')
const snap=async tag=>{
 const state=await page.evaluate(()=>({route:location.pathname+location.search,
 text:document.body.innerText.slice(-280).replace(/\s+/g,' '),buttons:[...document.querySelectorAll('button')].filter(el=>el.offsetHeight>0&&el.innerText.trim().length>1).map(el=>el.innerText.trim().slice(0,16)).slice(0,13),
 w:document.documentElement.scrollWidth,win:innerWidth}))
 say(tag,state)
}
const nav=async u=>{assert(u.startsWith('/'));const hit=await page.goto(origin+u,{waitUntil:'domcontentloaded'});assert.equal(hit.status(),200);await page.waitForTimeout(900)}
const press=async(s,loc=page)=>loc.getByRole('button',{name:s}).click()
const wait=(s,loc=page)=>loc.getByText(s,{exact:false}).first().waitFor({state:'visible'})
const dialog=()=>page.getByRole('dialog').last()
try{
 browser=await launch()
 ctx=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block',viewport:{width:1440,height:1000},acceptDownloads:true})

 page=await ctx.newPage()
 page.setDefaultTimeout(5900)
 page.on('pageerror',e=>err.push('page: '+e.message.slice(0,153)))
 page.on('request',r=>{
  const x=new URL(r.url())
  if(![origin,'null'].includes(x.origin))unsafe.push(x.origin)
  if(!['GET','HEAD','OPTIONS'].includes(r.method()))write.push(r)
 })
 page.on('requestfailed',r=>{if(r!==dropped && r.failure()?.errorText!=='net::ERR_ABORTED')err.push(r.failure()?.errorText+' '+clean(r.url()).slice(0,98))})
 page.on('response',r=>{const x=new URL(r.url());if(x.pathname.startsWith('/api'))requests.push([r.status(),x.pathname,r]);if(r.status()>=400)err.push(r.status()+' '+clean(x.pathname))})

const expert=async()=>{
 await page.getByText('专业模式',{exact:true}).first().click()
 await page.getByTestId('broker-daily-review-entry').waitFor({state:'visible'})
}
let lost
const startTrade=async(lose=false)=>{
 const row=page.getByTestId('broker-daily-review-entry')
 await row.getByText('手动',{exact:true}).click()
 for(const [idx,label] of ['确认今天无新成交','确认本轮无普通委托','确认本轮无条件单'].entries()){
  await row.locator('.ant-select').nth(idx).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:label}).first().click({timeout:2200})
 }
 await press('生成券商复盘',row)
 const modal=dialog()
 await modal.getByRole('checkbox').check()
 if(lose)return lost(prefix+'/run',()=>press('确认生成',modal))
 const [launch]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(prefix+'/run'),{timeout:12000}),press('确认生成',modal)])
 assert.equal(launch.status(),200)
 const r=await launch.json()
 say('broker',{id:r.reviewId,op:r.operationId})
 assert(r.reviewId&&r.operationId)
 return r
}
const openAli=async(lose=false)=>{
 await press('支付宝过渡复盘')
 const modal=dialog()
 await modal.locator('input[type=file]').setInputFiles({name:'receipt.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(admission))})
 await wait('新增风险冻结',modal)
 await modal.getByRole('checkbox').check()
 if(lose)return lost(base,()=>press('确认复盘',modal))
 const [hit]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(base),{timeout:10000}),press('确认复盘',modal)])
 const body=await hit.json()
 say('alipay',{code:hit.status(),id:body.reviewId,op:body.operationId,state:body.state})
 assert(body.operationId&&body.reviewId)
 await page.waitForURL('**/daily-reviews/'+body.reviewId)
 return body
}
const inspectBroker=async()=>{
 await page.getByTestId('reanchor-gate').waitFor({state:'visible',timeout:15000})
 const button=page.getByTestId('reanchor-gate').getByRole('button',{name:'确认新锚',exact:true})
 say('anchor',{count:await button.count(),enabled:await button.first().isEnabled(),url:page.url()})
}

const waitDone=async(id)=>{
 const url=prefix+'/'+id
 const started=performance.now()
 let record
 do{
   await delay(330)
   const {code,body}=await api(url+'?userId=default')
   assert.equal(code,200)
   record=body.data??body
   if(!['queued','running'].includes(record.status))break
 }while(performance.now()-started<22000)
 const rp=record.report
 say('readback',{id:record.id,status:record.status,reported:rp?.reviewId,stage:rp?.reanchorGate?.state,first:rp?.reanchorGate?.candidates?.[0]?.candidateHash?.length,seal:rp?.volatilityAudit?.digest?.length,actions:rp?.manualOrderDrafts?.actionableOrders?.length,summary:!!rp?.decisionSummary,denied:rp?.volatilityAudit?.denied,identity:rp?.oneClickWorkflow?.volatilityWorkflowSchemaVersion})
 assert.equal(record.status,'completed')
 assert.equal(record.id,id)
 return record
}
const run=fs.readFileSync(new URL('./scenario',import.meta.url),'utf8').trim()
assert(['normal','recovery','history'].includes(run))
if(run==='history'){
const connect=async()=>{
 const button=page.getByRole('button',{name:'连接本机已授权账户'})
 if(await button.isVisible()){
 const [r]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/session/local')),button.click()])
 say('login',{code:r.status(),keys:Object.keys(await r.json().catch(()=>({})))})
 await page.waitForTimeout(1200)
 }
}
await nav('/dashboard')
await wait('隔离体验 · 不可交易',page.locator('#lab'))
const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#lab a').click()])
assert.equal(download.suggestedFilename(),'FAMS-sample.json')
const receipt=await download.createReadStream()
const chunks=[]
for await(const chunk of receipt)chunks.push(chunk)
assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')),admission)
await download.delete()
const summary=(await page.locator('body').innerText()).replace(/\s+/g,' ')
assert(summary.includes('总市值 51.00万')&&summary.includes('现金市值 49.30万')&&summary.includes('开放仓位 6个'))
say('dashboard',{text:(await page.locator('body').innerText()).replace(/\s+/g,' ').slice(180,510)})
await nav('/assets?accountId=tonghuashun')
await connect()
for(const [route,id] of [['assets','tonghuashun'],['positions','alipay']]){
 await nav('/'+route+'?accountId='+id)
 const root=page.getByTestId('sb-account-workspace')
 await page.waitForFunction(id=>document.querySelector('[data-testid=sb-account-workspace]')?.dataset?.contextAccount===id,id)
 const copy=(await root.innerText()).replace(/\s+/g,' ')
 const at=copy.indexOf("共享可用")
 const broker=id==='tonghuashun'
 assert(copy.includes('共享可用现金 '+(broker?'490000':'3000')))
 assert(copy.includes('已知小计 '+(broker?'500000':'10000')+' CNY'))
 assert(copy.includes('存档持仓（'+(broker?'1':'3')+'）'))
 say('account',{id,first:copy.slice(0,188),at,matched:copy.slice(at,at+260),loaded:await root.getAttribute('data-context-account')})
 const legacy=page.getByRole('button',{name:'打开旧账户视图'}).first()
 {
  await legacy.click()
  await page.waitForTimeout(1300)
  await wait('返回账户工作区')
  const content=await page.locator('body').innerText()
  assert((!broker||content.includes('510000'))&&content.includes('002611')&&content.includes('020045')&&content.includes('022430'))
  say('legacy',{route,current:page.url(),text:(await page.locator('body').innerText()).replace(/\s+/g,' ').slice(168,640)})
 }
}

assert.deepEqual(err,['401 /api/v1/platform-workflow/v2/capabilities'])
err=[]

const {operation,failed,record}=await import('./archives.mjs')
const tx=async()=>{
 const table=page.locator('tbody tr[data-row-key]')
 const lines=await table.evaluateAll(rows=>Object.fromEntries(rows.map(row=>[row.getAttribute('data-row-key'),Array.from(row.querySelectorAll('td')).map(td=>td.textContent.trim())])))
 const expected={'t-a-buy':['买入',200,18,3600,5],'t-b-buy':['买入',200,17,3400,5],'t-b-sell':['卖出',100,21,2100,5],
  'sample-deposit':['存入',1,1000,1000,0],'sample-withdraw':['取出',1,1027,1027,0],'sample-dividend':['分红',1,28.5,28.5,0],'sample-fee':['费用',1,1.5,1.5,0]}
 assert.deepEqual(Object.keys(lines).sort(),Object.keys(expected).sort())
 for(const [id,fields] of Object.entries(expected)){
   const row=lines[id]
   assert(row[0]&&row[1]===(id.startsWith('t-')?'510000':'DEMO-CASH'))
   assert.deepEqual([row[3],...row.slice(4,8).map(Number)],fields)
 }
 return hash(JSON.stringify(lines))
}
await nav('/transactions')
const idRows=await tx()
await page.reload()
await page.locator('tbody tr[data-row-key]').first().waitFor()
assert.equal(await tx(),idRows)
say('funds',{digest:idRows,count:7,cash:0})

await nav('/backtest?mode=history')
await page.getByTestId('portfolio-history-restore-'+operation).click()
await page.getByText('已恢复保存的回测',{exact:true}).first().waitFor()
const restored=async()=>{
 const status=page.getByTestId('saved-portfolio-run-status')
 const caption=await status.innerText()
 assert(caption.includes(operation)&&caption.includes('2023-08-29')&&caption.includes('2026-08-28'))
 const tuple=requests.filter(([s,p])=>p.endsWith('/'+operation)&&s===200).at(-1)
 assert(tuple)
 const bundle=await tuple[2].json()
 const live=record()
 assert.equal(bundle.result.runId,live.result.runId)
 assert.equal(bundle.result.sampleOrigin.sourceDigest,live.digest)
 assert.deepEqual(bundle.result.strategies,live.result.strategies)
 await page.waitForTimeout(720)
 const count=await page.locator('canvas').count()
 assert(count>0)
 say('restore',{operation,run:bundle.result.runId,sha:live.digest,count,strategies:bundle.result.strategies.map(s=>s.equityCurve.length)})
}
await restored()
await page.reload()
await page.getByText('已恢复保存的回测',{exact:true}).first().waitFor()
await restored()
await nav('/backtest?mode=portfolio&runId='+failed)
const failedText=await page.getByTestId('saved-portfolio-run-status').innerText()
assert(failedText.includes('历史回测运行失败')&&failedText.includes(failed))
assert.equal(await page.locator('canvas').count(),0)
say('failure',{failed,noChart:true})

const chartPixel=async(scope)=>{
 const canvas=scope.locator('canvas').first()
 await canvas.waitFor({state:'visible'})
 const data=await canvas.evaluate(canvas=>{
   const {width,height}=canvas
   const ctx=canvas.getContext('2d',{willReadFrequently:true})
   const pixels=ctx.getImageData(0,0,width,height).data
   let different=0
   const colors=new Set()
   for(let i=0;i<pixels.length;i+=16){
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3]
      if(a>40&&Math.max(r,g,b)-Math.min(r,g,b)>16)different++
      if(a)colors.add((r<<16)+(g<<8)+b)
   }
   return {width,height,different,colors:colors.size}
 })
 assert(data.width>135&&data.height>95&&data.different>45&&data.colors>8,JSON.stringify(data))
 return data
}
const observe=async(expected,source)=>{
 const chart=page.getByTestId('research-history-chart')
 await page.waitForFunction(id=>{
   const el=document.querySelector('[data-testid=research-history-chart]')
   if(!el?.__famsG1EChartsInstance||el.dataset.renderState==='pending')return false
   const current=JSON.parse(el.dataset.chartContext)
   return !id||current[2]===id
 },expected||'',{timeout:10000})
 await page.waitForTimeout(550)
 const {context,rows}=await chart.evaluate(el=>{
   const {series,xAxis}=el.__famsG1EChartsInstance.getOption()
   return {context:JSON.parse(el.dataset.chartContext),rows:xAxis[0].data.map((t,i)=>[t,series[0].data[i],series[1].data[i]])}
 })
 const s=source.scenarios?.find(x=>x.scenarioId===context[2])||source
 const ref=s.storedCurve.map(v=>[v.date,v.netValue??v.equity,v.drawdownPercent])
 assert(context[1]&&context[2]&&context[5])
 const metrics=page.getByTestId('research-history-metrics').first()
 if(!await metrics.isVisible())await page.getByText(/^原源指标/).first().click()
 await metrics.waitFor({state:'visible'})
 const current=await metrics.innerText()
 const pixels=await chartPixel(chart)
 say('series',{key:context[0],track:context[2],version:context[1],hash:context[5],len:rows.length,
  all:hash(JSON.stringify(rows))===hash(JSON.stringify(ref)),head:rows[0],from:ref[0],metrics:current.slice(0,135),pixels})
 assert.equal(hash(JSON.stringify(rows)),hash(JSON.stringify(ref)))
 return context
}
const pp=JSON.parse(fs.readFileSync('/work/C/docs/g1-input/pp-history.json')).dto
const etf=JSON.parse(fs.readFileSync('/work/C/docs/g1-input/etf-history.json')).dto
await nav('/backtest?mode=history')
await page.getByTestId('backtest-archived-permanent').click()
const c=await observe(null,pp)
for(const s of pp.scenarios.filter(x=>x.scenarioId!==c[2])){
 await page.locator('[data-scenario-id="'+s.scenarioId+'"]').locator('xpath=ancestor::label[1]').click()
 await observe(s.scenarioId,pp)
}
await nav('/backtest?mode=history')
await page.getByTestId('backtest-archived-industry-etf').click()
const e=await observe(null,etf)
await page.reload()
assert.deepEqual(await observe(e[2],etf),e)
await nav('/relative-rotation')
const legend=page.getByRole('button',{name:/隐藏.*510000/}).first()
await legend.waitFor()
const frame=await chartPixel(page)
const animate=page.getByRole('button',{name:'播放轮动动画'})
await animate.click()
await page.getByRole('button',{name:'暂停轮动动画'}).waitFor()
await page.waitForTimeout(500)
await page.getByRole('button',{name:'暂停轮动动画'}).click()
await legend.click()
await page.getByRole('button',{name:/显示.*510000/}).first().click()
await legend.waitFor()
say('motion',{frame,play:true,legend:true})
assert.deepEqual(err,[])
}else{
const readFacts=()=>{
 const record=new DatabaseSync(file,{readOnly:true})
 try{
   const all=s=>record.prepare(s).all()
   const rows=all('SELECT r.id,r.operationId,r.status,o.status AS opStatus,o.idempotencyKey,r.reportJson,r.dataQualityJson FROM DailyReviewRun r JOIN Operation o ON r.operationId=o.id ORDER BY r.id')
   const immutable=['"Transaction"','PlanExecutionLink','ExternalOrderObservation','ExternalFundLedgerEntry'].map(t=>[t,hash(JSON.stringify(all("SELECT * FROM "+t+" ORDER BY id")))])
   const op=all("SELECT id,type,idempotencyKey FROM Operation WHERE type IN ('daily_portfolio_review','alipay_transition_analysis') ORDER BY id")
   return {rows,immutable,op}
 }finally{record.close()}
}
const beginning=readFacts()
const verifyBooks=(a,b)=>{
 const after=readFacts()
 assert.deepEqual(after.immutable,beginning.immutable)
 for(const r of beginning.rows)assert.deepEqual(r,after.rows.find(s=>s.id===r.id))
 assert.deepEqual(after.rows.filter(r=>!beginning.rows.some(x=>x.id===r.id)).map(r=>r.id).sort(),[a.reviewId,b.reviewId].sort())
 for(const x of [a,b]){
  const one=after.rows.find(r=>r.id===x.reviewId)
  assert.equal(one.status,'completed')
  assert.equal(one.opStatus,'completed')
  assert.equal(one.operationId,x.operationId)
  assert(one.idempotencyKey)
 }
 const apr=after.rows.find(r=>r.id===a.reviewId)
 const first=JSON.parse(apr.reportJson),audit=JSON.parse(apr.dataQualityJson)
 assert.equal(first.executionEligible,false)
 assert.equal(first.orderCreateAllowed,false)
 assert.equal(first.evidence.stageId,'S1_CONSERVATIVE_REBUILD')
 assert.deepEqual(first.manualOrderDrafts.actionableOrders,[])
 assert.equal(after.op.length,beginning.op.length+2)
 assert.equal(audit.riskGate.state,'frozen')
 assert.equal(audit.riskGate.executionQualified,false)
 const plan=first.allocation.plan
 assert.deepEqual(plan.terminalTargetWeights,{cash:10,gold:30,bond:30,equity:30})
 assert.deepEqual(plan.currentWeights,{cash:30,gold:10,bond:40,equity:20})
 assert.equal(first.evidence.accountTotal,10000)
 assert.equal(audit.riskGate.multiplier,0)
 assert.equal(audit.riskGate.curveBasis,'actual_cashflow_adjusted_account_nav')
 assert.match(first.evidence.ledgerDigest,/^[a-f0-9]{64}$/)
 say('scope',{total:first.evidence.accountTotal,final:plan.terminalTargetWeights,weights:plan.targetWeights,current:plan.currentWeights,ledger:first.evidence.ledgerDigest,actual:first.evidence.stageReview?.status})
 say('bound',{ids:after.rows.length-beginning.rows.length,unchanged:after.immutable.length,ops:after.op.length-beginning.op.length,
   gate:audit.riskGate,inputs:Object.keys(first.evidence),plan:Object.keys(first.allocation.plan)})
 return after
}
if(run==='normal'){
await nav('/daily-reviews')
await snap('entry')
const ali=await openAli()
await page.getByTestId('alipay-transition-history').waitFor()
await snap('opened')
await expert()
const v=await startTrade()
await page.waitForURL('**/daily-reviews/'+v.reviewId)
const first=await waitDone(v.reviewId)
say('gate',{flags:first.report.executionBoundary,deny:first.report.volatilityAudit?.denied,schema:first.report.schemaVersion,gate:first.report.reanchorGate.schemaVersion})
verifyBooks(ali,v)
await inspectBroker()
const btn=page.getByTestId('reanchor-gate').getByRole('button',{name:'确认新锚',exact:true})
assert(await btn.isEnabled())
await btn.click()
await press(/^取\s*消$/,dialog())
await dialog().waitFor({state:'hidden'})
assert.equal(write.filter(r=>r.url().endsWith('/reanchor-decisions')).length,0)
await btn.click()
const [decision]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/reanchor-decisions'),{timeout:22000}),press('确认新锚并记录',dialog())])
const result=await decision.json()
const id=result.continuation?.reviewId
say('reanchored',{code:decision.status(),id,decision:result.decision?.status})
assert.equal(decision.status(),200)
assert(id)
await page.waitForURL('**/daily-reviews/'+id)
const child=await waitDone(id)
assert.equal(child.report.volatilityAudit.sources.weekOpeningReview,v.reviewId)
assert.equal(child.report.manualOrderDrafts.actionableOrders.length,1)
await page.waitForTimeout(2500)
await snap('continuation')
const status=async id=>{const states=[];for(const [s,p,r] of requests)if(s===200&&p===prefix+'/'+id)states.push((await r.json()).status);return states}
const parentSeen=await status(v.reviewId),nextSeen=await status(id)
say('auto',{parentSeen,nextSeen})
assert(parentSeen.includes('completed'))
assert(nextSeen.includes('completed'))
assert.equal(write.filter(r=>r.url().endsWith('/reanchor-decisions')).length,1)
assert.equal(write.filter(r=>r.url().endsWith('/run')).length,1)
assert.deepEqual(err,[])

assert.deepEqual(beginning.immutable,readFacts().immutable)
const {symbol,hxA,hxB}=await import('./sample.mjs')
const lab=new DatabaseSync(file,{readOnly:true})
try{
  const rid=id, sealed=child.report, audit=sealed.volatilityAudit
  const versionId=write.find(r=>r.url().endsWith('/reanchor-decisions')).postDataJSON().versionId
  const opening=v.reviewId
    assert.equal(audit.denied, undefined);
    assert.match(audit.digest, /^[a-f0-9]{64}$/);
    assert.equal(audit.sources.weekOpeningReview, opening);
    assert.equal(audit.weekOpeningTotal, 50000000);
    assert.equal(sealed.oneClickWorkflow.reanchorDecisionContext.sourceReviewId, opening);
    assert.equal(sealed.reconciliation.confirmedFacts.downtrendGridSources[symbol].strategyVersionId, versionId);
    assert.ok(sealed.manualOrderDrafts.actionableOrders.length > 0);
    assert.equal(sealed.executionBoundary.canCreateOrder, false);
    assert.equal(sealed.executionBoundary.autoTradeUnlocked, false);
    const reconciliation = sealed.reconciliation;
    assert.equal(reconciliation.confirmedFacts.historicalFillsAlreadyIncludedInSnapshot, true);
    assert.equal(reconciliation.confirmedFacts.doNotReplayHistoricalFills, true);
    assert.deepEqual(reconciliation.reconciliationDifferences.filter(row => row.scope === 'historical_fill_audit'), []);
    assert.deepEqual([...audit.sources.reviewBatches].sort(), [hxA, hxB]);
    assert.deepEqual([...audit.sources.orderIds].sort(), ['d-a-parent', 'd-b-child', 'd-b-parent']);
    assert.deepEqual([...audit.sources.fillIds].sort(), ['t-a-buy', 't-b-buy', 't-b-sell']);
    assert.deepEqual(audit.sources.reconciliationIds, []);
    assert.deepEqual(audit.historicalPairs, [{ parent: 'd-b-parent', child: 'd-b-child', batch: hxB, filled: 100 }]);
    assert.ok(!audit.historicalPairs.some(pair => pair.parent === 'd-a-parent'));
    assert.equal(audit.historicalFees, 1500);
    assert.equal(audit.reserved, 0);
    assert.equal(audit.reservedFees, 0);
    assert.equal(audit.frozen, 0);
    const history = lab.prepare('SELECT id,type,price,quantity,fee FROM "Transaction" WHERE broker=? AND userId=? AND status=?').all('tonghuashun',userId, 'confirmed');
    assert.equal(history.length, 3);
    assert.equal(lab.prepare('SELECT count(*) AS n FROM PlanExecutionLink').get().n, 3);
    assert.equal(lab.prepare('SELECT count(*) AS n FROM ExternalOrderObservation').get().n, 0);
    assert.equal(history.filter(row => row.type === 'buy').reduce((sum, row) => sum + row.quantity, 0), 400);
    assert.equal(history.filter(row => row.type === 'sell').reduce((sum, row) => sum + row.quantity, 0), 100);
    assert.deepEqual([...audit.sources.fillIds].sort(), history.map(row => row.id).sort());
    const netCash = history.reduce((sum, row) => sum + (row.type === 'buy' ? -1 : 1) * Math.round(row.quantity * row.price * 100)
        - Math.round(row.fee * 100), 0);
    assert.equal(netCash, -491500);
    const [anchorSymbol, anchor] = audit.anchors[0];
    assert.equal(anchorSymbol, symbol);
    assert.equal(anchor.version, versionId);
    assert.equal(anchor.activated, true);
    const gridAsset = sealed.assets.find(item => item.symbol === symbol);
    assert.equal(anchor.price, Math.round(gridAsset.grid.derivation.fixedAnchor.price * 1000));
    assert.equal(gridAsset.grid.strategyVersionId, versionId);
    const sealedPlan = lab.prepare('SELECT constraintsJson FROM GridPlan WHERE dailyReviewRunId=? AND assetId=?').get(rid, 'asset');
    const allocation = JSON.parse(sealedPlan.constraintsJson).derivation.allocation;
    assert.equal(allocation.core, 400);
    assert.equal(allocation.satellite, 300);
    assert.equal(allocation.hardCap, 800);
    assert.equal(allocation.sellableQuantity, 500);
    const childRead = await api(prefix + '/' + rid + '?userId=default');
    assert.equal(childRead.code, 200);
    assert.equal(childRead.body.id, rid);
    assert.equal(childRead.body.report.volatilityAudit.digest, audit.digest);
    say('verified', { history: history.length, netCash, fees: audit.historicalFees, anchor: anchor.price, core: allocation.core, cap: allocation.hardCap, available: allocation.sellableQuantity, matchingId: true, trade: false });
} finally {lab.close()}
const openTask=async item=>{
 await nav('/operations?operationId='+encodeURIComponent(item.operationId))
 const panel=page.locator('.operations-detail-modal .ant-modal-content,.operations-detail-modal .ant-modal-container').last()
 await panel.waitFor({state:'visible'})
 await wait(item.operationId,panel)
 const row=requests.filter(([s,p])=>s===200&&p.includes(item.operationId)).map(([s,p])=>clean(p))
 say('task',{id:item.operationId,title:await panel.locator('.ant-modal-title').innerText(),matched:row,detail:(await panel.innerText()).slice(0,122)})
 assert(row.length>0)
}
for(const item of [ali,v,{operationId:child.operationId}])await openTask(item)
await nav('/daily-reviews/'+ali.reviewId)
await page.getByTestId('alipay-transition-history').waitFor()
await nav('/daily-reviews/'+v.reviewId)
await snap('prior')
await nav('/daily-reviews/'+id)
await snap('child')
await nav('/strategy-research')
await snap('hub')
assert.deepEqual(err,[])
}else{
lost=async(url,click)=>{
 let accepted,forwarded,fail
 const hook=async route=>{
   dropped=route.request()
   try{
    assert.equal(dropped.method(),'POST')
    forwarded=await route.fetch({maxRedirects:0,maxRetries:0,timeout:20000})
    assert.equal(forwarded.status(),200)
    accepted=await forwarded.json()
    assert(accepted.reviewId&&accepted.operationId&&!accepted.reused)
   }catch(e){fail=e}
   finally{await forwarded?.dispose();await route.abort('failed')}
 }
 await page.route(origin+url,hook,{times:1})
 const [req]=await Promise.all([page.waitForEvent('requestfailed',{predicate:r=>r===dropped,timeout:23500}),click()])
 if(fail)throw fail
 assert.equal(req.failure().errorText,'net::ERR_FAILED')
 assert.equal(write.filter(r=>r.url()===origin+url).length,1)
 say('lost',{url,review:accepted.reviewId,op:accepted.operationId})
 return {...accepted,send:req.postDataJSON(),headers:req.headers()}
}
const accepted=async(id,op)=>{
 const reads=requests.filter(([s,p])=>s===200&&p===prefix+'/'+id)
 const rec=await reads.at(-1)?.[2].json()
 say('recover',{id,op,reads:reads.length,status:rec?.status,recovered:rec?.id===id})
 assert.equal(rec?.id,id)
}
await nav('/daily-reviews')
const a=await openAli(true)
await wait('未能确认提交结果')
await page.reload()
await press('核对过渡复盘')
await press('查询原复盘',dialog())
await page.waitForURL('**/daily-reviews/'+a.reviewId)
await page.getByTestId('alipay-transition-history').waitFor()
await accepted(a.reviewId,a.operationId)
assert.equal(write.filter(r=>r.url()===origin+base).length,1)
const key=a.headers['if-match']
assert.match(key,/^"[0-9a-f]{64}"$/)
const replay=async(path,body,h={})=>{
 const r=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...h},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(17500)})
 return {code:r.status,body:await r.json()}
}
const dup=await replay(base,a.send,{'if-match':key})
const reject=await replay(base,a.send,{'if-match':JSON.stringify(hash('invalid'))})
say('guards',{reused:dup.body.reused,code:reject.code,reason:reject.body.message})
assert.equal(dup.body.reused,true)
assert.equal(dup.body.reviewId,a.reviewId)
assert.equal(dup.body.operationId,a.operationId)
assert.equal(reject.code,409)
assert.match(JSON.stringify(reject.body),/ALIPAY_ANALYSIS_INPUT_CHANGED/)
await expert()
const b=await startTrade(true)
await page.getByTestId('broker-pending-banner').waitFor()
await page.reload()
const banner=page.getByTestId('broker-pending-banner')
if(!await banner.isVisible())await expert()
await banner.waitFor()
assert((await banner.innerText()).includes(b.send.idempotencyKey))
await press('查询核对本轮是否已受理',banner)
await page.waitForURL('**/daily-reviews/'+b.reviewId)
const parent=await waitDone(b.reviewId)
await inspectBroker()
await accepted(b.reviewId,b.operationId)
assert.equal(write.filter(r=>r.url()===origin+prefix+'/run').length,1)
const dupe=await replay(prefix+'/run',b.send)
assert.equal(dupe.body.reused,true)
assert.equal(dupe.body.operationId,b.operationId)
assert.equal(dupe.body.reviewId,b.reviewId)
const {confirmation,idempotencyKey,...orig}=b.send
const changed={...orig,sessionType:'pre_close'}
assert.notEqual(changed.sessionType,orig.sessionType)
const {body:{confirmationRequest:altered}}=await replay(prefix+'/reconcile',changed)
assert(altered?.checkHash)
const blocked=await replay(prefix+'/run',{...changed,idempotencyKey,confirmation:{...confirmation,checkHash:altered.checkHash}})
say('guards',{broker:true,reused:dupe.body.reused,code:blocked.code,reason:blocked.body.message})
assert.equal(blocked.code,409)
assert.match(blocked.body.message,/daily_review_idempotency_key_conflict/)
assert.deepEqual(err,[])

const recorded=verifyBooks(a,b)
await stop()
await start()
await page.reload()
await inspectBroker()
assert.deepEqual(readFacts(),recorded)
say('restart',{before:recorded.rows.length,confirmed:true})
}
}
}catch(e){await snap('problem').catch(()=>{});throw e}finally{
 say('browser',{err:[...new Set(err)].slice(-7),posts:write.map(r=>clean(new URL(r.url()).pathname)).slice(0,12),calls:requests.slice(-10).map(([s,p])=>[s,clean(p)]),unsafe})
 await ctx?.close();await browser?.close();frontServer.closeAllConnections();await new Promise(r=>frontServer.close(r))
 assert.deepEqual(unsafe,[])
}

}finally{await stop()}
