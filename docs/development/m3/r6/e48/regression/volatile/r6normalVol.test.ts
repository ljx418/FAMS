import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statfsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Prisma } from '@prisma/client'
import axios from 'axios'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { input, now } from './r4volFixture.js'

const userId='default', channel='tonghuashun', symbol='510000'
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const before=new Date(+now-6*86400000)
const path='/tmp/r6normal-vol.json'
const prefix='/api/v1/daily-reviews'

// 只提供原始日线与报价。预热、行情解析、持仓事实、策略、调度及审计都使用正式实现。
function rawMarketInputs() {
  const bars:string[]=[]
  for(let offset=1;bars.length<300;offset++){
    const date=new Date(+now-offset*86400000)
    if([0,6].includes(date.getUTCDay())) continue
    bars.unshift([date.toISOString().slice(0,10),20,20,20.5,19.5,100000].join(','))
  }
  const calls={history:0,quote:0}
  const original=axios.defaults.adapter
  axios.defaults.adapter=async config=>{
    const endpoint=config.url
    let data
    if(config.params?.secid==='1.'+symbol && endpoint==='https://push2his.eastmoney.com/api/qt/stock/kline/get'){
      calls.history++
      data={name:symbol,klines:bars.slice(-Number(config.params.lmt))}
    } else if(config.params?.secid==='1.'+symbol && endpoint==='https://push2.eastmoney.com/api/qt/stock/get'){
      calls.quote++
      data={f58:symbol,f43:20,f46:20,f44:20.5,f45:19.5,f48:100000}
    } else throw Error('JOURNEY_EXTERNAL_INPUT_UNAVAILABLE')
    return {config,status:200,statusText:'OK',headers:{},data:{data}}
  }
  return {calls,restore:()=>{axios.defaults.adapter=original}}
}

test('同花顺安装产物：正式注册与 HTTP 集成，重锚建议逐项确认后唯一续办封存，下一笔重新准入',async t=>{
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(process.env.FAMS_PLATFORM_CANDIDATE,'1')
  assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH,'/work/C/test.db')
  assert.equal(statfsSync('/work/C').type,0x01021994)
  assert.equal(existsSync('/work/C/test.db'),false)
  process.env.FAMS_BROKER_STRATEGY_STATE_PATH=path
  process.env.FAMS_DAILY_REVIEW_LLM_ENABLED='false'
  t.mock.timers.enable({apis:['Date'],now:+now})
  let phase='env'
  try {
  const market=rawMarketInputs()
  const {prisma:db}=await import('../dist/db/prisma.js')
  const {drainWriterWork}=await import('../dist/startupRecovery.js')
  const {accountStorageSql}=await import('../dist/platform/account-context/repository.js')
  const {hash:canonicalHash}=await import('../dist/platform/account-context/contracts.js')
  const {registerNormalAccountApplication}=await import('../dist/platform/account-context/normalRegistration.js')
  const {bindLocalIdentity}=await import('../dist/platform/account-context/localIdentity.js')
  const {loadNormalSources}=await import('../dist/platform/account-context/normalSources.js')
  const {dailyReviewRoutes}=await import('../dist/routes/dailyReview.js')
  const {projectVolatilityDrafts}=await import('../dist/services/review/r4VolReport.js')
  const {positionAdviceService}=await import('../dist/services/position/positionAdviceService.js')
  let app:FastifyInstance|undefined
  t.after(async()=>{
    await drainWriterWork()
    await app?.close()
    market.restore()
    await db.$disconnect()
  })
  const [main]=await db.$queryRaw<Array<{file:string}>>`PRAGMA database_list`
  assert.equal(main.file,'/work/C/test.db')
  // 同 r6positionDb 的一次性模型表，保留唯一键、默认值和复合主键。
  const types:Record<string,string>={Boolean:'BOOLEAN',Int:'INTEGER',Float:'REAL',DateTime:'DATETIME',Bytes:'BLOB',BigInt:'INTEGER'}
  // Only the real account initializer knows the constraints required on attach.
  const platform=new Set(accountStorageSql.filter(sql=>sql.startsWith('CREATE TABLE')).map(sql=>sql.split(' ')[5]))
  assert.equal(platform.size,5)
  assert.equal(Prisma.dmmf.datamodel.models.filter(m=>platform.has(m.dbName??m.name)).length,5)
  for(const model of Prisma.dmmf.datamodel.models){
    if(platform.has(model.dbName??model.name)) continue
    const name=(key:string)=>'"'+(model.fields.find(f=>f.name===key)?.dbName??key)+'"'
    const keys=(fields:readonly string[])=>'('+fields.map(name).join(',')+')'
    const columns=model.fields.filter(f=>f.kind!=='object').map(f=>{
      const d=f.default
      const value=typeof d==='object' && d && 'name' in d && d.name==='now' ? 'CURRENT_TIMESTAMP'
        : typeof d==='string' ? "'"+d.replaceAll("'","''")+"'"
        : typeof d==='boolean'||typeof d==='number' ? Number(d) : null
      return name(f.name)+' '+(types[f.type]??'TEXT')+(f.isId?' PRIMARY KEY':f.isUnique?' UNIQUE':'')
        +(value===null?'':' DEFAULT '+value)
    })
    if(model.primaryKey) columns.push('PRIMARY KEY '+keys(model.primaryKey.fields))
    for(const fields of model.uniqueFields) columns.push('UNIQUE '+keys(fields))
    await db.$executeRawUnsafe('CREATE TABLE "'+(model.dbName??model.name)+'" ('+columns.join(',')+')')
  }
  for(const sql of accountStorageSql) await db.$executeRawUnsafe(sql)
  async function seed(model:string,values:Record<string,unknown>){
    const fields=Prisma.dmmf.datamodel.models.find(m=>m.name===model)!.fields
      .filter(f=>f.kind==='scalar' && (f.name in values || (f.isRequired && !f.hasDefaultValue)))
    const names=fields.map(f=>'"'+(f.dbName??f.name)+'"')
    await db.$executeRawUnsafe('INSERT INTO "'+model+'" ('+names.join(',')+') VALUES ('+fields.map(()=>'?').join(',')+')',
      ...fields.map(f=>values[f.name]??(f.type==='DateTime'?before:f.type==='String'?'{}':0)))
  }
  const asOf=before.toISOString(), validUntil=new Date(+now+86400000).toISOString()
  const state=JSON.stringify({strategy_version:'synthetic',positions:[],grid_pair_ledger:[],cash_policy:{
    userId,accountId:channel,asOf,validUntil,transactionGrade:true,preciseDrafts:true,
    exceptionLedger:'clear',exceptionReceipt:'synthetic',inventoryFloors:{[symbol]:{S:21}}}})
  await writeFile(path,state,{flag:'wx'})
  const calendar={sourceRef:'CN-calendar',asOf,validUntil,latestCompleteSession:'2030-06-11',
    tradingIntervals:['2030-06-11','2030-06-12'].map(day=>({opensAt:day+'T01:30:00Z',closesAt:day+'T07:00:00Z'}))}
  const ledger={userId,accountId:channel,statePath:path,stateSha256:hash(state),
    calendar:{...calendar,sourceSha256:canonicalHash(calendar)}}
  const strategyKey='grid:downtrend:'+userId+':CN:'+symbol
  const config={...input.config,fixedAnchor:{...input.config.fixedAnchor,price:24,asOf:'2030-06-06'},
    levels:input.config.levels.map(level=>({...level,price:level.side==='buy'?22.8:25.2}))}
  await seed('User',{id:userId})
  await seed('Asset',{id:'asset',symbol,name:symbol,type:'stock',exchange:'SH'})
  await seed('Position',{id:'holding',assetId:'asset',userId,status:'open',quantity:500,avgCost:20,currentPrice:20,
    marketValue:10000,tags:'[]',labels:'[]',updatedAt:before})
  await seed('Strategy',{id:'strategy',userId,type:'grid_downtrend_defensive',isActive:true})
  await seed('StrategyVersion',{id:'base',strategyId:'strategy',strategyKey,activatedAt:before,isActive:true,
    versionBundleJson:JSON.stringify(config),validationJson:JSON.stringify({reanchor:{symbol,market:'CN',assetType:'stock'}})})
  await seed('ScreenshotCapture',{id:'hold',userId,accountSource:channel,status:'confirmed',confirmedAt:now,
    capturedAt:now,sha256:hash('hold'),documentType:'broker',updatedAt:now})
  const rows=[['holding',{symbol,quantity:500,sellableQuantity:500,marketValue:10000}],
    ['account_summary',{cashBalance:120000,availableCash:120000,totalAssets:500000,stockMarketValue:10000}]] as const
  for(const [rowIndex,[rowType,fields]] of rows.entries()){
    await seed('ScreenshotCaptureRow',{id:'row-'+rowIndex,captureId:'hold',rowIndex,rowType,
      fieldsJson:JSON.stringify(fields),status:'confirmed',updatedAt:now})
  }
  const principal={principalId:userId,accountIds:new Set([channel]),scopes:new Set(['platform:read','platform:write'])}
  const grants=new Map([[userId,principal]])
  phase='register'
  app=Fastify()
  const runtime=await registerNormalAccountApplication(app,{mode:'attached',database:db,brokerLedger:ledger,
    authenticatedGrants:grants,load:()=>loadNormalSources({},new Date()),clock:()=>new Date(),
    entryPolicy:{trustedOrigins:['http://localhost'],sessionCookieName:null}})
  assert.ok(runtime?.application)
  assert.equal(runtime.sources.planning.verifiedPlanning?.size,0)
  bindLocalIdentity(app,{grant:principal,origins:['http://localhost'],cookieName:null,
    channels:new Map<'tonghuashun'|'alipay',string>([['tonghuashun',channel]])})
  await app.register(dailyReviewRoutes,{prefix})
  await app.ready()
  const raw=(method:'GET'|'POST',url:string,payload?:unknown)=>app!.inject(
    payload===undefined?{method,url:prefix+url,headers:{origin:'http://localhost'}}
      :{method,url:prefix+url,headers:{origin:'http://localhost'},payload:payload as object})
  const call=async(method:'GET'|'POST',url:string,payload?:unknown)=>{
    const res=await raw(method,url,payload)
    assert.equal(res.statusCode,200,method+' '+url+' -> '+res.statusCode+' '+res.body)
    return res.json()
  }
  await positionAdviceService.getPositionAdvice('holding',{useCache:true,externalAnalysisMode:'none',skipBackgroundRefresh:true})
  await positionAdviceService.getPositionAdvice('holding',{cacheOnly:true,skipBackgroundRefresh:true})
  assert.equal(await db.dailyReviewRun.count(),0)
  const request={userId,sessionType:'manual' as const,holdingsCaptureId:'hold',zeroNewTradesConfirmed:true,
    zeroOrdinaryOrdersConfirmed:true,zeroConditionalOrdersConfirmed:true}
  phase='reconcile'
  const confirmationRequest=(await call('POST','/reconcile',request)).confirmationRequest
  assert.ok(confirmationRequest?.checkHash,'reconcile: missing confirmationRequest')
  const confirmation={confirmed:true as const,confirmedBy:userId,confirmedAt:now.toISOString(),
    checkHash:confirmationRequest.checkHash,acknowledgedDraftOnly:true as const}
  const launch=(idempotencyKey:string)=>call('POST','/run',{...request,confirmation,idempotencyKey})
  const read=(id:string)=>db.dailyReviewRun.findUniqueOrThrow({where:{id},include:{operation:true,advice:true}})
  // 记录实际 CAS 提交，不拦截或主动调用 executeReview。
  await db.$executeRawUnsafe('CREATE TABLE JourneyTrace (op TEXT, state TEXT)')
  await db.$executeRawUnsafe(`CREATE TRIGGER journey_enqueue AFTER INSERT ON Operation
    WHEN NEW.type='daily_portfolio_review' BEGIN INSERT INTO JourneyTrace VALUES (NEW.id,NEW.status); END`)
  await db.$executeRawUnsafe(`CREATE TRIGGER journey_transition AFTER UPDATE OF status ON Operation
    WHEN NEW.type='daily_portfolio_review' AND NEW.status<>OLD.status
    BEGIN INSERT INTO JourneyTrace VALUES (NEW.id,NEW.status); END`)
  const trace=async(op:string)=>(await db.$queryRaw<{state:string}[]>`SELECT state FROM JourneyTrace
    WHERE op=${op} ORDER BY rowid`).map(r=>r.state)
  async function completed(id:string,stage:string){
    const end=performance.now()+30000
    let row=await read(id)
    while(['queued','running'].includes(row.status) && performance.now()<end){
      await sleep(25)
      row=await read(id)
    }
    const op=row.operation
    assert.ok(op,stage+': missing operation')
    const report=JSON.parse(row.reportJson||'{}')
    const quality=JSON.parse(row.dataQualityJson||'{}')
    const result=JSON.parse(op.resultJson||'{}')
    const states=await trace(op.id)
    const detail=JSON.stringify({stage,states,review:row.status,operation:op.status,progress:op.progressMessage,
      error:op.errorSummary,quality:quality.errors??quality.error,preheat:result.historyPreheat?.items?.map(
        (r:any)=>[r.status,r.errorCode,r.blockingReason]),gate:report.reanchorGate?.state,
      denied:report.volatilityAudit?.denied,orders:report.manualOrderDrafts?.actionableOrders?.length,
      blockers:report.manualOrderDrafts?.blockers,market:market.calls})
    t.diagnostic(detail)
    assert.deepEqual(states,['queued','running','completed'],detail)
    assert.equal(row.status,'completed',detail)
    assert.equal(quality.deterministicStatus,'completed',detail)
    assert.deepEqual(quality.errors,[],detail)
    assert.ok(row.advice && row.advice.userId===userId,detail)
    assert.equal(result.adviceId,row.adviceId,detail)
    assert.equal(result.reviewId,id,detail)
    assert.equal(row.generatedAt.getTime(),op.startedAt?.getTime(),detail)
    assert.equal(row.completedAt?.getTime(),op.completedAt?.getTime(),detail)
    return {row,report,op,detail}
  }
  phase='run:parent'
  const parent=await launch('normal-parent')
  assert.ok(parent.reviewId && parent.operationId,'POST /run: parent not admitted: '+parent.status)
  const initial=await completed(parent.reviewId,'parent: dailyReviewService.runReview')
  assert.ok(market.calls.history && market.calls.quote,initial.detail)
  const gate=initial.report.reanchorGate
  assert.equal(gate.state,'suggestions_only',initial.detail)
  assert.equal(gate.ordersActionable,false)
  assert.equal(gate.candidates.length,1)
  assert.equal(initial.report.manualOrderDrafts.actionableOrders.length,0)
  const [candidate]=gate.candidates
  assert.equal(candidate.symbol,symbol)
  const decision={userId,reviewId:parent.reviewId,versionId:candidate.candidateStrategyVersionId,
    candidateHash:candidate.candidateHash,decision:'confirm' as const,confirmedBy:userId,acknowledgedNoBrokerExecution:true}
  const children=()=>db.dailyReviewRun.findMany({where:{previousRunId:parent.reviewId}})
  phase='decide:blocked'
  const wrongRes=await raw('POST','/'+parent.reviewId+'/reanchor-decisions',{...decision,candidateHash:hash('wrong')})
  assert.equal(wrongRes.statusCode,409,wrongRes.body)
  const wrong=wrongRes.json()
  assert.equal(wrong.decision.status,'blocked')
  assert.equal(wrong.continuation,null)
  assert.equal((await children()).length,0)
  t.mock.timers.tick(1000)
  phase='decide:accept'
  const accepted=await call('POST','/'+parent.reviewId+'/reanchor-decisions',decision)
  assert.equal(accepted.decision.status,'resolved',JSON.stringify(accepted.decision))
  const child=accepted.continuation
  assert.ok(child?.reviewId && child.operationId,'recordReanchor: missing continuation')
  assert.equal(child.reused,false)
  const resolved=await read(parent.reviewId)
  const resolvedGate=JSON.parse(resolved.reportJson).reanchorGate
  assert.equal(resolved.status,'reanchor_resolved')
  assert.equal(resolved.operation?.status,'reanchor_resolved')
  assert.equal(resolvedGate.continuationOperationId,child.operationId)
  assert.equal(resolvedGate.continuationReviewId,child.reviewId)
  assert.equal(resolvedGate.originalDraftsRemainBlocked,true)
  assert.deepEqual(resolvedGate.confirmedVersionIds,[decision.versionId])
  assert.equal((await children()).length,1)
  const continuation=await completed(child.reviewId,'child: claimQueued -> runReview -> finalizeVolatilityReport')
  assert.equal(continuation.row.previousRunId,parent.reviewId)
  assert.equal(continuation.op.id,child.operationId)
  assert.equal(continuation.op.idempotencyKey,'reanchor-continuation:'+parent.reviewId)
  assert.equal(await db.operation.count({where:{type:'daily_portfolio_review',idempotencyKey:continuation.op.idempotencyKey}}),1)
  const sealed=continuation.report
  assert.equal(sealed.volatilityAudit?.denied,undefined,continuation.detail)
  assert.match(sealed.volatilityAudit.digest,/^[0-9a-f]{64}$/)
  assert.equal(sealed.volatilityAudit.sources.weekOpeningReview,parent.reviewId)
  assert.equal(sealed.volatilityAudit.weekOpeningTotal,50000000)
  assert.equal(sealed.oneClickWorkflow.reanchorDecisionContext.sourceReviewId,parent.reviewId)
  assert.equal(sealed.reconciliation.confirmedFacts.downtrendGridSources[symbol].strategyVersionId,decision.versionId)
  const projection=projectVolatilityDrafts(sealed)
  assert.deepEqual(projection.blockers,[])
  assert.ok(projection.drafts.length>0 && sealed.manualOrderDrafts.actionableOrders.length===projection.drafts.length)
  assert.equal(sealed.executionBoundary.canCreateOrder,false)
  assert.equal(sealed.executionBoundary.autoTradeUnlocked,false)
  phase='readback:child'
  const childRead=await call('GET','/'+child.reviewId)
  assert.equal(childRead.id,child.reviewId)
  const childDigest=childRead.report?.volatilityAudit?.digest
    ?? JSON.parse(childRead.reportJson||'{}').volatilityAudit?.digest
  assert.equal(childDigest,sealed.volatilityAudit.digest)
  assert.match(childDigest,/^[0-9a-f]{64}$/)
  phase='decide:replay'
  const replay=await call('POST','/'+parent.reviewId+'/reanchor-decisions',decision)
  const intruder=await raw('POST','/'+parent.reviewId+'/reanchor-decisions',{...decision,userId:'other-account'})
  assert.equal(intruder.statusCode,403,intruder.body)
  assert.equal(intruder.json().code,'ACCOUNT_MISMATCH')
  assert.equal(replay.continuation?.reused,true)
  assert.equal(replay.continuation?.operationId,child.operationId)
  assert.equal(replay.continuation?.reviewId,child.reviewId)
  assert.deepEqual(await trace(child.operationId),['queued','running','completed'])
  assert.equal((await children()).length,1)

  // 必须使用新键穿过预算栅栏；同键只读回不能证明交接。
  t.mock.timers.tick(1000)
  t.diagnostic('next: POST /run -> assertReviewBudgetAvailable -> verifyCompletedHandoff')
  const next=await launch('normal-next')
  assert.ok(next.reviewId && next.operationId,'next: '+next.status)
  assert.notEqual(next.operationId,child.operationId)
  const later=await completed(next.reviewId,'next: re-use sealed handoff and original opening')
  assert.equal(later.row.previousRunId,child.reviewId)
  assert.equal(later.report.volatilityAudit?.denied,undefined,later.detail)
  assert.equal(later.report.volatilityAudit.sources.weekOpeningReview,parent.reviewId)
  assert.equal(later.report.volatilityAudit.weekOpeningTotal,50000000)
  assert.deepEqual(projectVolatilityDrafts(later.report).blockers,[])
  phase='readback:later'
  const laterRead=await call('GET','/'+next.reviewId)
  assert.equal(laterRead.id,next.reviewId)
  const laterDigest=laterRead.report?.volatilityAudit?.digest
    ?? JSON.parse(laterRead.reportJson||'{}').volatilityAudit?.digest
  assert.equal(laterDigest,later.report.volatilityAudit.digest)
  phase='run:replay'
  const duplicate=await launch('normal-next')
  assert.equal(duplicate.reused,true)
  assert.equal(duplicate.reviewId,next.reviewId)
  assert.equal(duplicate.operationId,next.operationId)
  const changed={...request,sessionType:'pre_close'}
  const modified=(await call('POST','/reconcile',changed)).confirmationRequest
  assert.ok(modified?.checkHash)
  const conflict=await raw('POST','/run',{...changed,idempotencyKey:'normal-next',
    confirmation:{...confirmation,checkHash:modified.checkHash}})
  assert.equal(conflict.statusCode,409,conflict.body)
  assert.match(conflict.json().message,/daily_review_idempotency_key_conflict/)
  assert.equal((await read(next.reviewId)).reportJson,later.row.reportJson)
  assert.equal(await db.operation.count({where:{type:'daily_portfolio_review',idempotencyKey:'normal-next'}}),1)
  assert.deepEqual(await trace(child.operationId),['queued','running','completed'])
  assert.equal((await read(parent.reviewId)).reportJson,resolved.reportJson)
  assert.equal(await db.dailyReviewRun.count(),3)
  assert.equal(await db.transaction.count(),0)
  assert.equal(await db.planExecutionLink.count(),0)
  assert.equal(await db.externalOrderObservation.count(),0)
  t.diagnostic(JSON.stringify({parent:hash(parent.reviewId),continuation:hash(child.reviewId),
    next:hash(next.reviewId),drafts:projection.drafts.length,childDigest,laterDigest,
    sameRequest:duplicate.reused,changedRequest:conflict.statusCode,wrongAccount:intruder.statusCode}))
  } catch (error) {
    t.diagnostic(JSON.stringify({firstError:{phase,name:(error as Error)?.name,
      message:String((error as Error)?.message??error).slice(0,240)}}))
    throw error
  }
})
