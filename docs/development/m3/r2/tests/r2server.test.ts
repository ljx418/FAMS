import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'

test('failed recovery closes only the affected task lane',async()=>{
  const {assertNewTask}=await import('../src/services/runtime/serverAdmission.js')
  const good={status:'completed' as const,recoveredCount:0,expiredCount:0}
  const bad={status:'failed' as const,code:'RECOVERY_TIMEOUT'}
  const scans={operations:good,dailyReviews:bad,portfolioMcpReviews:good}
  assert.throws(()=>assertNewTask('daily_portfolio_review',scans),/dailyReviews/)
  assert.throws(()=>assertNewTask('portfolio_management_review',{...scans,portfolioMcpReviews:bad}),/portfolioMcpReviews/)
  assertNewTask('refresh_prices',scans)
})

test('normal entry: exclusive writer, legacy readback, graceful shutdown and restart',async()=>{
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{timeout:15000})
  const db=new PrismaClient()
  await db.user.create({data:{id:'default',name:'test',email:'dev@example.invalid',passwordHash:'disabled'}})
  await db.operation.create({data:{id:'legacy',userId:'default',type:'unknown_fixture'}})
  await db.$disconnect()
  function start(port:number,env:NodeJS.ProcessEnv={}) {
    const child=spawn(process.execPath,['--import','tsx','src/index.ts'],{env:{...process.env,...env,PORT:String(port)}})
    let log=''
    for(const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{log=(log+chunk).slice(-2400)})
    const done=once(child,'exit')
    return {child,done,log:()=>log}
  }
  for(let turn=0;turn<2;turn++){
    const server=start(4800)
    const read=(url:string)=>fetch('http://127.0.0.1:4800'+url,{signal:AbortSignal.timeout(2000)})
    try{
      let ready=false
      for(let i=0;i<390;i++){
        if(server.child.exitCode!=null)assert.fail(server.log())
        const health=await read('/health').catch(()=>null)
        if(health?.ok){
          const h:any=await health.json()
          if(Object.values(h.startupRecovery).every((v:any)=>v.status==='completed')){
            assert.equal(h.writerLockValid,true)
            ready=true
            break
          }
        }
        await delay(100)
      }
      assert.ok(ready,server.log())
      const cap=await read('/health/capabilities/alipay')
      assert.equal(cap.status,200,server.log())
      const report:any=await cap.json()
      assert.equal(report.technicalOnly,true)
      assert.equal(report.history.ready,false)
      assert.equal(report.write.ready,false)
      const old=await read('/api/v1/operations/legacy')
      assert.equal(old.status,200,await old.clone().text())
      assert.match(await old.text(),/unknown_fixture/)
      if(!turn){
        const other=start(4801)
        const timer=setTimeout(()=>other.child.kill('SIGKILL'),10000)
        const [code]=await other.done
        clearTimeout(timer)
        assert.ok(code>0,other.log())
        assert.match(other.log(),/lock|writer/i)
      }
    }catch(error){console.error(server.log());throw error}
    finally{
      server.child.kill('SIGTERM')
      const timer=setTimeout(()=>server.child.kill('SIGKILL'),10000)
      const [code]=await server.done
      clearTimeout(timer)
      assert.equal(code,0,server.log())
    }
    try{
      assert.equal(await db.operation.count({where:{parentOperationId:'legacy'}}),0)
      assert.equal((await db.operation.findUniqueOrThrow({where:{id:'legacy'}})).status,'queued')
    }finally{await db.$disconnect()}
  }
  for(const explicit of [true,false]){
  const paused=start(4802,explicit?{FAMS_TASK_RECOVERY_MODE:'paused'}:{})
  try {
    let ready=false
    for(let i=0;i<250;i++){
      if(paused.child.exitCode!=null)assert.fail(paused.log())
      const health=await fetch('http://127.0.0.1:4802/health',{signal:AbortSignal.timeout(2000)}).catch(()=>null)
      if(health){
        assert.equal(health.status,503)
        const body:any=await health.json()
        assert.equal(body.mode,'paused')
        assert.equal(body.normalWorkflowsReady,false)
        assert.equal((await fetch('http://127.0.0.1:4802/api/v1/operations/legacy')).status,404)
        ready=true
        break
      }
      await delay(100)
    }
    assert.ok(ready,paused.log())
  }finally{
    paused.child.kill('SIGTERM')
    const timer=setTimeout(()=>paused.child.kill('SIGKILL'),10000)
    const [code]=await paused.done
    clearTimeout(timer)
    assert.equal(code,0,paused.log())
  }
  }
})
