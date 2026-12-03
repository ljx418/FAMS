import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from '/repo/dependencies/playwright-core/index.mjs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED')
const out='/work/results/candidate-ui';fs.mkdirSync(out,{recursive:true})
const result={scope:'ORIGINAL_COMPONENT_WITH_FIXED_REAL_CAPTURE_NOT_LIVE_ACCEPTANCE',checks:[],pageErrors:[],screenshots:[],financialRequests:0}
const server=http.createServer((req,res)=>{
  const name=path.resolve('/work/frontend/dist','.'+decodeURIComponent(req.url.split('?')[0]))
  if(!name.startsWith('/work/frontend/dist/')||!fs.existsSync(name)||!fs.statSync(name).isFile()){res.writeHead(404);res.end();return}
  res.setHeader('content-type',name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(name))
})
let browser,context,page
const check=async(id,work)=>{try{await work();result.checks.push({id,passed:true})}catch(error){result.checks.push({id,passed:false,error:String(error)});throw error}}
try{
  await new Promise(resolve=>server.listen(4183,'127.0.0.1',resolve))
  browser=await chromium.launch({headless:true,executablePath:'/repo/dependencies/browser/headless_shell',args:['--no-sandbox','--no-proxy-server','--single-process','--no-zygote','--in-process-gpu','--num-raster-threads=1','--disable-audio-output','--disable-dev-shm-usage']})
  context=await browser.newContext({viewport:{width:1440,height:1000}})
  page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>result.pageErrors.push(e.message))
  page.on('request',r=>{if(r.method()!=='GET')result.financialRequests++})
  await page.goto('http://127.0.0.1:4183/candidate-control.html')
  const input=()=>page.getByLabel('选择本账户候选JSON',{exact:true})
  const adopt=()=>page.getByRole('button',{name:'采用已核方向到本地草案',exact:true})
  const undo=()=>page.getByRole('button',{name:'撤销本次本地采用',exact:true})
  const file=account=>'/repo/candidate-inputs/'+account+'-candidate-v2.json'
  await check('real Alipay load terminal apply and undo without preview',async()=>{
    await input().setInputFiles(file('alipay'));await adopt().waitFor()
    assert.equal(await page.getByLabel('过渡政策来源引用',{exact:true}).inputValue(),'')
    await page.getByRole('checkbox',{name:/采用终局方向/}).check();await adopt().click()
    assert.equal(await page.getByRole('button',{name:/移除过渡目标/}).count(),4)
    assert.equal(await page.getByLabel('过渡政策实施安排',{exact:true}).inputValue(),'')
    assert.equal(await page.getByLabel('过渡政策生效时间',{exact:true}).inputValue(),'')
    await undo().click();assert.equal(await page.getByRole('button',{name:/移除过渡目标/}).count(),0)
  })
  await check('invalid replacement preserves undo and does not erase policy draft',async()=>{
    await adopt().click();await input().setInputFiles(file('tonghuashun'))
    await page.getByText('候选所属主体或账户不匹配',{exact:true}).waitFor();assert.equal(await undo().count(),1)
    await undo().click();assert.equal(await page.getByRole('button',{name:/移除过渡目标/}).count(),0)
    await input().setInputFiles(file('alipay'));await adopt().waitFor()
  })
  await check('manual edits prevent destructive undo',async()=>{
    await adopt().click();await page.getByLabel('过渡政策实施安排',{exact:true}).fill('用户本地草案')
    assert.equal(await undo().count(),0)
  })
  await check('read-only allows review but not application',async()=>{
    await page.getByRole('button',{name:'切换只读',exact:true}).click();assert.ok(await adopt().isDisabled())
    await input().setInputFiles(file('alipay'));await adopt().waitFor();assert.ok(await adopt().isDisabled())
    await page.getByRole('button',{name:'切换只读',exact:true}).click()
  })
  await check('busy prevents candidate adoption',async()=>{
    await page.getByRole('button',{name:'切换忙碌',exact:true}).click();assert.ok(await adopt().isDisabled())
    await page.getByRole('button',{name:'切换忙碌',exact:true}).click();assert.ok(await adopt().isEnabled())
  })
  await check('scope change clears candidate and rejects wrong account',async()=>{
    await page.getByRole('button',{name:'切换测试账户',exact:true}).click();await adopt().waitFor({state:'hidden'})
    await input().setInputFiles(file('alipay'));await page.getByText('候选所属主体或账户不匹配',{exact:true}).waitFor()
    await input().setInputFiles(file('tonghuashun'));await adopt().waitFor()
    assert.equal(await page.getByRole('checkbox',{name:/采用终局方向/}).count(),0)
  })
  await check('dependency revision clears candidate and rejects stale reload',async()=>{
    await page.getByRole('button',{name:'模拟上下文版本变化',exact:true}).click();await adopt().waitFor({state:'hidden'})
    await input().setInputFiles(file('tonghuashun'));await page.getByText('候选账户版本或事实切面已变化，请准备受影响的新候选',{exact:true}).waitFor()
  })
  await check('late local file cannot overwrite next account',async()=>{
    await page.getByRole('button',{name:'切换测试账户',exact:true}).click()
    await page.evaluate(()=>{window.originalFileText=File.prototype.text;File.prototype.text=function(){return new Promise(resolve=>{window.finishCandidateFile=()=>window.originalFileText.call(this).then(resolve)})}})
    await input().setInputFiles(file('alipay'));await page.getByRole('button',{name:'切换测试账户',exact:true}).click()
    await page.evaluate(async()=>{File.prototype.text=window.originalFileText;await window.finishCandidateFile()})
    await adopt().waitFor({state:'hidden'});assert.equal(await page.getByTestId('candidate-control-account').textContent(),'tonghuashun')
    await input().setInputFiles(file('tonghuashun'));await adopt().waitFor()
  })
  await check('synthetic established-policy negative control separates immutable version from editable draft',async()=>{
    await page.getByRole('button',{name:'切换已确认政策反控',exact:true}).click();await adopt().waitFor({state:'hidden'})
    const c=JSON.parse(fs.readFileSync(file('tonghuashun')));c.baseline.policyVersion=1
    await input().setInputFiles({name:'synthetic-existing-policy-guard.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(c))})
    await adopt().waitFor();assert.ok(await adopt().isDisabled())
    await page.getByLabel('过渡政策实施安排',{exact:true}).fill('USER_LOCAL_DRAFT_ONLY')
    assert.ok((await page.getByTestId('candidate-confirmed-policy').textContent()).includes('SYNTHETIC_CONFIRMED_STAGE'))
    assert.ok(!(await page.getByTestId('candidate-confirmed-policy').textContent()).includes('USER_LOCAL_DRAFT_ONLY'))
    assert.ok((await page.getByTestId('candidate-local-policy').textContent()).includes('USER_LOCAL_DRAFT_ONLY'))
    await page.getByRole('button',{name:'切换已确认政策反控',exact:true}).click();await adopt().waitFor({state:'hidden'})
    await input().setInputFiles(file('tonghuashun'));await adopt().waitFor()
  })
  await check('three widths readable actual component and facts',async()=>{
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000})
      const candidate=page.getByTestId('sb-account-candidate')
      await candidate.getByText('原账户事实 · 6项',{exact:true}).click()
      assert.equal(await candidate.locator('tbody .ant-table-row').count(),6)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      const name='real-ths-component-'+width+'.png';await candidate.screenshot({path:out+'/'+name,animations:'disabled'});result.screenshots.push(name)
      await candidate.getByText('原账户事实 · 6项',{exact:true}).click()
    }
    await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.activeElement!==document.body))
  })
  assert.equal(result.financialRequests,0);assert.equal(await page.getByTestId('candidate-control-requests').textContent(),'0');assert.deepEqual(result.pageErrors,[])
  result.status='PASSED_ISOLATED_REAL_CAPTURE_COMPONENT_NOT_LIVE'
}catch(error){result.status='FAILED';result.error=String(error);result.failureText=await page?.locator('body').innerText().catch(()=>null);await page?.screenshot({path:out+'/failure.png',fullPage:true}).catch(()=>{});process.exitCode=1}
finally{await context?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));result.browserClosed=true;fs.writeFileSync('/work/results/candidate-ui-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result))}
