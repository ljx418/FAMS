import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { makeServer } from './server.mjs'
import { launchBrowser } from './browser.mjs'
import { hash, RESULT_HASH } from './store.mjs'
const base='http://127.0.0.1:4187',server=makeServer('/work/result','/work/build')
await new Promise(r=>server.listen(4187,'127.0.0.1',r))
const browser=await launchBrowser(),page=await browser.newPage(),evidence={state:'RUNNING',resultManifestSHA256:RESULT_HASH,widths:[],checks:[],unexpectedErrors:[],unexpectedRequests:[]}
const check=(name,detail=true)=>evidence.checks.push({name,detail})
try{
 const manifest=JSON.parse(readFileSync('/work/build/build-manifest.json'))
 for(const [name,expected] of Object.entries(manifest.files)){
  const r=await fetch(base+'/'+(name==='index.html'?'':name)),bytes=Buffer.from(await r.arrayBuffer());assert.equal(r.status,200);assert.equal(hash(bytes),expected.sha256);assert.equal(bytes.length,expected.bytes)
 }
 check('actual served HTML and every built asset match build manifest',manifest)
 for(const width of [390,768,1440]){
  await page.setViewportSize({width,height:1000});const errors=[]
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});page.on('requestfailed',r=>errors.push(r.url()+':'+r.failure()?.errorText))
  page.on('request',r=>{if(!r.url().startsWith(base+'/')&&!r.url().startsWith('data:'))evidence.unexpectedRequests.push(r.url())});page.on('websocket',ws=>evidence.unexpectedRequests.push(ws.url()))
  await page.goto(base,{waitUntil:'networkidle'});await page.getByRole('heading',{name:'QQQ固定规则研究',exact:true}).waitFor()
  assert((await page.locator('.scope').innerText()).includes('29,724'));assert((await page.locator('.scope').innerText()).includes('15,906'))
  const summary=await(await fetch(base+'/api/qqq-research/summary')).json(),g=summary.pairGroups['A|P0|Q1|Q0|12']
  assert((await page.locator('.comparison-strip').innerText()).includes((g.pairedDeltaDistributions.cagr.p50*100).toFixed(3)))
  assert((await page.locator('.comparison-strip').innerText()).includes(g.pairedComplete+' / '+g.scheduled))
  let overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);assert(overflow<=1,`${width} comparison overflow ${overflow}`)
  await page.screenshot({path:`/work/comparison-${width}.png`,fullPage:true})
  await page.getByLabel('付款情景',{exact:true}).selectOption('P1');await page.getByLabel('持有期限（月）',{exact:true}).selectOption('24');await page.getByLabel('配置',{exact:true}).selectOption('Q2');await page.getByLabel('对照',{exact:true}).selectOption('STATIC_050_M')
  const changed=summary.pairGroups['A|P1|Q2|STATIC_050_M|24'];assert((await page.locator('.comparison-strip').innerText()).includes((changed.pairedDeltaDistributions.cagr.p50*100).toFixed(3)));check(`filters use sealed common cohort ${width}`)
  await page.getByLabel('对照',{exact:true}).selectOption('Q0');await page.getByLabel('配置',{exact:true}).selectOption('S0');assert((await page.locator('.comparison-strip').innerText()).includes('0 / '));assert((await page.locator('.comparison-strip').innerText()).includes('—'))
  await page.getByLabel('付款情景',{exact:true}).selectOption('P3');await page.getByText('此配置/对照/付款情景没有登记配对',{exact:false}).waitFor();check(`blocked and unregistered pair not zero-filled ${width}`)
  await page.getByRole('button',{name:'配置与规则',exact:true}).click();assert.equal(await page.locator('.rules article').count(),13);assert.equal(await page.locator('tbody tr').count(),49)
  overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);assert(overflow<=1,`${width} rules overflow`)
  await page.getByRole('button',{name:'账户',exact:true}).click();await page.getByLabel('数据链',{exact:true}).selectOption('A');await page.getByLabel('付款情景',{exact:true}).selectOption('P0');await page.getByLabel('持有期限（月）',{exact:true}).selectOption('12');await page.getByLabel('配置',{exact:true}).selectOption('Q1')
  await page.getByRole('button',{name:/查看账户/}).first().waitFor();await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByText('显示 21–40',{exact:false}).waitFor();await page.getByRole('button',{name:'上一页',exact:true}).click();await page.getByText('显示 1–20',{exact:false}).waitFor()
  const taskList=await(await fetch(base+'/api/qqq-research/tasks?chain=A&paymentModel=P0&config=Q1&months=12&status=COMPLETE&offset=0&limit=20')).json(),task=taskList.items[0]
  await page.getByRole('button',{name:/查看账户/}).first().click();await page.getByTestId('account').waitFor()
  const account=await(await fetch(base+'/api/qqq-research/account/'+task.economicKey)).json();assert((await page.getByTestId('account').innerText()).includes(account.economicKey))
  const drawing=await page.locator('figure svg').getAttribute('aria-label');assert(drawing.includes(String(Number(account.account.daily.at(-1).total_nav))))
  for(const field of ['cash','shares','receivable','securities','total_nav']){await page.getByLabel('历史路径',{exact:true}).selectOption(field);const text=await page.locator('figure svg').getAttribute('aria-label');assert(text.includes(String(Number(account.account.daily.at(-1)[field]))))}
  for(const [key,name] of [['orders','订单'],['fills','成交'],['events','事件'],['daily','逐日账本'],['signals','历史信号/目标动作']]){
   await page.getByRole('button',{name:new RegExp('^'+name.replace('/','\/')+' \\(')}).click();const region=page.getByRole('table').filter({has:page.locator(`caption:text("历史${key}完整记录")`)});assert.equal(await region.locator('tbody tr').count(),account.account[key].length)
  }
  overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);assert(overflow<=1,`${width} account overflow ${overflow}`)
  await page.screenshot({path:`/work/account-${width}.png`,fullPage:true});check(`account paths and all five record types exact ${width}`,{account:account.economicKey,rows:account.account.daily.length})
  await page.getByLabel('配置',{exact:true}).selectOption('SPY_BH');await page.getByLabel('付款情景',{exact:true}).selectOption('P2')
  const aliasRows=await(await fetch(base+'/api/qqq-research/tasks?chain=A&paymentModel=P2&config=SPY_BH&months=12&status=COMPLETE&limit=20')).json(),alias=aliasRows.items[0]
  assert(alias.alias);await page.getByRole('button',{name:'查看账户 '+alias.economicKey.slice(0,8),exact:true}).click();await page.getByTestId('account').waitFor()
  const aliasText=await page.getByTestId('account').innerText();assert(aliasText.includes('请求付款情景 P2'));assert(aliasText.includes('封存代表账户的付款标记为 P0'));assert(aliasText.includes(alias.id));check(`selected P2 alias retains context versus canonical P0 ${width}`)
  await page.getByLabel('配置',{exact:true}).selectOption('Q1');await page.getByLabel('付款情景',{exact:true}).selectOption('P0')
  await page.getByLabel('任务状态',{exact:true}).selectOption('BLOCKED');await page.getByText('无可执行账户',{exact:true}).first().waitFor();assert.equal(await page.getByRole('button',{name:/查看账户/}).count(),0)
  await page.getByLabel('任务状态',{exact:true}).selectOption('CENSORED');await page.locator('td').filter({hasText:/^期限未观察完整$/}).first().waitFor()
  await page.getByLabel('配置',{exact:true}).selectOption('CASH');await page.getByLabel('任务状态',{exact:true}).selectOption('NO_TRADE');await page.getByRole('button',{name:/查看账户/}).first().waitFor();check(`all task state semantics ${width}`)
  await page.getByLabel('配置',{exact:true}).selectOption('S0');await page.getByText('该范围没有记录',{exact:false}).waitFor()
  await page.getByRole('button',{name:'证据',exact:true}).click();await page.getByRole('link',{name:'下载证据索引',exact:true}).waitFor();await page.getByText('原始条件研究报告',{exact:true}).click();await page.getByText('付款敏感性与全部假设',{exact:true}).click();await page.getByText('正式输入身份',{exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('.report')?.textContent?.includes('QQQ真实条件研究'))
  const downloadPromise=page.waitForEvent('download');await page.getByRole('link',{name:'下载 summary.json',exact:true}).click();const download=await downloadPromise;await download.saveAs(`/work/download-${width}.json`);assert.equal(hash(readFileSync(`/work/download-${width}.json`)),hash(readFileSync('/work/result/summary.json')))
  await page.keyboard.press('Tab');assert(await page.evaluate(()=>document.activeElement?.tagName!=='BODY'));check(`keyboard and real download bytes ${width}`)
  overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);assert(overflow<=1,`${width} evidence overflow ${overflow}`)
  await page.screenshot({path:`/work/evidence-${width}.png`,fullPage:true});assert.deepEqual(errors,[]);evidence.widths.push({width,overflow,consolePageAndRequestErrors:[...errors],screenshots:[`comparison-${width}.png`,`account-${width}.png`,`evidence-${width}.png`]});for(const event of ['pageerror','console','requestfailed','request','websocket'])page.removeAllListeners(event);console.log('BROWSER_WIDTH_PASSED',width)
 }
 // Deliberate service failure and loading state: no fabricated success UI or stale account.
 const expectedFailureErrors=[];page.on('console',m=>{if(m.type()==='error')expectedFailureErrors.push(m.text())});page.on('pageerror',e=>expectedFailureErrors.push(e.message));page.on('requestfailed',r=>expectedFailureErrors.push(r.url()+':'+r.failure()?.errorText));await page.route('**/api/qqq-research/summary',async route=>{await new Promise(r=>setTimeout(r,250));await route.fulfill({status:503,contentType:'application/json',body:'{"error":"RESULT_IDENTITY_MISMATCH"}'})});await page.goto(base);await page.getByRole('heading',{name:'研究结果暂不可用'}).waitFor();assert((await page.locator('main').innerText()).includes('RESULT_IDENTITY_MISMATCH'));assert.equal(await page.locator('.comparison-strip').count(),0);check('503 identity failure shows unavailable, never fabricated results')
 assert(expectedFailureErrors.every(e=>e.includes('503')),JSON.stringify(expectedFailureErrors));assert.equal(expectedFailureErrors.length,1);evidence.expectedFailureErrors=expectedFailureErrors;for(const w of evidence.widths)assert.deepEqual(w.consolePageAndRequestErrors,[]);assert.deepEqual(evidence.unexpectedRequests,[]);evidence.state='PASSED';writeFileSync('/work/browser-receipt.json',JSON.stringify(evidence,null,2)+'\n');console.log('BROWSER_CHECKS_PASSED')
}finally{await browser.close();await new Promise(r=>server.close(r))}
