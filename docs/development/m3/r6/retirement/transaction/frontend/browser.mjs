import {statfsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {allowed} from './guard.mjs'

const origin=process.env.R6_LAUNCH_URL==='1'?'http://localhost:3000':'http://127.0.0.1:3000'
console.log({browserOrigin:origin})
const failures=[]
let browser,held

async function open(version){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}})
  await context.route('**/*',route=>{
    const req=route.request()
    if(allowed(req.method(),req.url(),origin))return route.continue()
    failures.push('blocked '+req.method()+' '+req.url())
    return route.abort()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',error=>failures.push(error.message))
  page.on('response',r=>{if(!r.ok())failures.push(r.status()+' '+r.url())})
  const loaded=[]
  page.on('requestfailed',r=>failures.push([r.url(),r.failure()?.errorText]))
  page.on('response',r=>loaded.push([r.url(),r.status(),r.headers()['content-type']]))
  try{
    await page.goto(origin+'/user-guide')
    await page.getByTestId('user-guide-page').waitFor()
  }catch(error){
    console.error(JSON.stringify({loaded,failures,fs:statfsSync('/tmp'),error:error.message.slice(0,240)}))
    throw error
  }
  await page.evaluate(v=>{window.__loadedVersion=v},version)
  return {page,version,context,loaded}
}

async function navigate(page,path){
  await page.evaluate(path=>{
    history.pushState({idx:(history.state?.idx||0)+1},'',path)
    dispatchEvent(new PopStateEvent('popstate',{state:history.state}))
  },path)
}

export async function exercise(version){
  const tmp=statfsSync('/tmp')
  console.log({version,tmpAvailable:tmp.bavail*tmp.bsize,tmpCapacity:tmp.blocks*tmp.bsize})
  if(!browser){
    const {chromium}=createRequire(import.meta.url)('/work/pw/playwright-core')
    process.env.TMPDIR='/work/profile'
    process.env.HOME='/work/profile'
    if(process.env.R6_B_PARTITION==='1'){
      // 启动前同步守卫：分区或守卫带不通过即以 70 退出，不进入浏览器崩溃路径
      const {assertGuard}=await import('./b-monitor.mjs')
      assertGuard({reportPath:'/work/b-monitor.json'})
    }
    browser=await chromium.launch({executablePath:'/work/chrome/chrome-headless-shell',headless:true})
    held=await open(version)
    return
  }
  const {page,version:client,context,loaded}=held
  assert.notEqual(client,version)
  const observe=(await import('./drift.mjs')).watch()
  try{
    for(const id of ['buy','vol']){
      const path='/daily-reviews/'+id
      const read=suffix=>page.waitForResponse('http://localhost:4000'+'/api/v1'+path+suffix+'?userId=default')
      const [detail,workflow]=await Promise.all([read(''),read('/workflow'),navigate(page,path)])
      const record=await detail.json()
      assert.equal(record.operationId,'op-'+id)
      assert.equal(record.report.reviewId,id)
      assert.equal((await workflow.json()).reviewId,id)
      const workbench=page.getByTestId('daily-review-workbench')
      const advice=workbench.getByTestId('alipay-current-advice-result')
      const summary=workbench.getByRole('region',{name:'复盘摘要'})
      if(id==='buy'){
        // This archive has neither current eligibility nor a live decision.
        await advice.getByText('复盘状态待核',{exact:true}).waitFor()
        assert.equal(await summary.count(),0)
        assert.equal(await workbench.getByTestId('alipay-one-click-result').count(),0)
        if(client==='C')await advice.getByText('执行边界已锁定',{exact:true}).waitFor()
      }else{
        await summary.waitFor()
        assert.equal(await advice.count(),0)
      }
      assert.equal(await page.evaluate(()=>window.__loadedVersion),client)
      observe(id)
      assert.deepEqual(failures,[])
      console.log(JSON.stringify({client,server:version,id,view:id==='buy'?'pending':'summary'}))
      await navigate(page,'/user-guide')
      await page.getByTestId('user-guide-page').waitFor()
    }
  }catch(error){
    console.error(JSON.stringify({error:error.message,failures,loaded:loaded.slice(-12)}))
    console.error(await page.locator('body').innerText({timeout:1000}).then(t=>t.slice(-500)).catch(()=>null))
    throw error
  }
  await context.close()
  observe('closed')
  held=client==='C'?await open(version):null
  observe('after-guide')
  assert.deepEqual(failures,[])
}

export async function closeBrowser(){
  await browser?.close()
}
