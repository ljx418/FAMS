// V2：跨批次历史台账消费的正负例，独立于 V1 的 HTTP 全流程。
// 代码依据（r4VolExecutions.readExecutions）：
//   1) 历史父腿只在 parentOrderRef + 同批次 + 同标的内解析，跨批次父子必被 VOL_PARENT_REQUIRED 拒绝；
//   2) 含本周买入成交的批次必须有就绪对账回执，否则 VOL_BATCH_RECONCILIATION_REQUIRED。
// 因此“历史跨批次父子配对”在本实现下不可证明，本文件只交付真实 readExecutions 读回、
// 实际台账消费与可核对净额，不称完整 HTTP 成功，也不降低 V1 断言。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statfsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { now } from './r4volFixture.js'

// 复用 V1 的隔离前提：候选沙箱、一次性 tmpfs 库、启动前无既有业务库。
assert.equal(process.cwd(),'/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE,'1')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH,'/work/C/test.db')
assert.equal(statfsSync('/work/C').type,0x01021994)
assert.equal(existsSync('/work/C/test.db'),false)

const {prisma:db}=await import('../dist/db/prisma.js')
// 真实台账消费入口：只读历史成交、归属与批次对账；不预造本次复盘输出，不替换读者。
const {readExecutions}=await import('../dist/services/review/r4VolExecutions.js')

const userId='default', channel='tonghuashun', symbol='510000'
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const before=new Date(+now-8*86400000)
const earlyAt=new Date(+now-6*86400000)
const priorAt=new Date(+now-5*86400000)
const lateAt=new Date(+now-86400000)
const earlyFillAt=new Date(+earlyAt+10000)
const parentFillAt=new Date(+priorAt+10000)
const childFillAt=new Date(+priorAt+70000)
const lateFillAt=new Date(+lateAt+10000)
const observedAt=new Date(+earlyAt+3600000)
const weekStart=Date.parse('2030-06-10T00:00:00+08:00')
let placeholder=0

// 同 V1：一次性模型表，保留唯一键、默认值和复合主键。
async function tables(){
  const [main]=await db.$queryRaw<Array<{file:string}>>`PRAGMA database_list`
  assert.equal(main.file,'/work/C/test.db')
  const types:Record<string,string>={Boolean:'BOOLEAN',Int:'INTEGER',Float:'REAL',DateTime:'DATETIME',Bytes:'BLOB',BigInt:'INTEGER'}
  for(const model of Prisma.dmmf.datamodel.models){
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
}

// 显式值优先；必填无默认值列写唯一占位，避免占位值撞唯一键。
async function seed(model:string,values:Record<string,unknown>){
  const fields=Prisma.dmmf.datamodel.models.find(m=>m.name===model)!.fields
    .filter(f=>f.kind==='scalar' && (f.name in values || (f.isRequired && !f.hasDefaultValue)))
  const names=fields.map(f=>'"'+(f.dbName??f.name)+'"')
  await db.$executeRawUnsafe('INSERT INTO "'+model+'" ('+names.join(',')+') VALUES ('+fields.map(()=>'?').join(',')+')',
    ...fields.map(f=>f.name in values ? values[f.name]
      : f.type==='DateTime' ? before : f.type==='String' ? '{"seed":'+(++placeholder)+'}' : 0))
}

async function capture(id:string,when:Date,rows:[string,object][]){
  await seed('ScreenshotCapture',{id,userId,accountSource:channel,status:'confirmed',confirmedAt:when,capturedAt:when,
    sha256:hash(id),documentType:'broker',updatedAt:when})
  for(const [rowIndex,[rowType,fields]] of rows.entries())
    await seed('ScreenshotCaptureRow',{id:id+'-'+rowIndex,captureId:id,rowIndex,rowType,status:'confirmed',
      fieldsJson:JSON.stringify(fields),updatedAt:when})
}

async function batch(id:string,at:Date){
  await seed('Operation',{id:'op-'+id,userId,type:'daily_portfolio_review',status:'completed',completedAt:at,
    idempotencyKey:'idem-'+id,inputJson:JSON.stringify({brokerWorkflow:true})})
  await seed('DailyReviewRun',{id,userId,operationId:'op-'+id,sessionType:'manual',status:'completed',
    generatedAt:at,completedAt:at,reportJson:JSON.stringify({reviewId:id})})
  await seed('GridPlan',{id:'plan-'+id,userId,dailyReviewRunId:id,assetId:'asset',strategyVersionId:'v1',
    mode:'downtrend_defensive',status:'draft'})
}

async function link(id:string,draft:string,at:Date,quantity:number,price:number,obs=false){
  await seed('PlanExecutionLink',{id:'link-'+id,userId,gridOrderDraftId:draft,confirmedBy:userId,confirmedAt:at,
    matchStatus:'confirmed',transactionId:obs?null:id,externalOrderObservationId:obs?id:null})
  await seed('GridOrderDraftEvent',{id:'event-'+id,gridOrderDraftId:draft,occurredAt:at,quantity,price,
    eventType:obs?'partially_filled':'filled',sourceType:obs?'broker_observation':'transaction',
    sourceRef:(obs?'external_order_observation:':'transaction:')+id,
    metadataJson:JSON.stringify({planExecutionLinkId:'link-'+id})})
}

async function leg(ref:string,draft:string,batchId:string,level:number,side:string,quantity:number,price:number,
  parentRef:string|null){
  await seed('GridOrderDraft',{id:draft,gridPlanId:'plan-'+batchId,level,side,price,quantity,status:'active',
    conflictStatus:'none',triggerConditionJson:JSON.stringify({orderRef:ref,parentOrderRef:parentRef,
      orderRole:side==='buy'?'capacity_build':'satellite_cycle'})})
}

async function trade(txId:string,draft:string,side:string,quantity:number,price:number,fee:number,at:Date){
  const captureId='cap-'+txId
  await capture(captureId,at,[['trade',{symbol,side,quantity,price,fee,confirmationNo:txId}]])
  await seed('Transaction',{id:txId,userId,assetId:'asset',type:side,quantity,price,fee,status:'confirmed',
    confirmationNo:txId,sleeveType:'volatility',executedAt:at,positionEffect:'record_only',
    sourceCaptureRowId:captureId+'-0',sourceImportKey:'import-'+txId,
    ingestionBatchId:null,ingestionRowId:null,supersededByTransactionId:null})
  await link(txId,draft,new Date(+at+1000),quantity,price)
}

const counts=async()=>({
  transactions:await db.transaction.count(),links:await db.planExecutionLink.count(),
  events:await db.gridOrderDraftEvent.count(),drafts:await db.gridOrderDraft.count(),
  observations:await db.externalOrderObservation.count(),reviews:await db.dailyReviewRun.count(),
  plans:await db.gridPlan.count(),reconciliations:await db.tradeReconciliationRun.count()})

// 只在隔离 tmpfs 库准备历史事实：两批已完成复盘、草案、已确认成交及费、来源与匹配。
test.after(async()=>{await db.$disconnect()})
await tables()
await seed('User',{id:userId})
await seed('Asset',{id:'asset',symbol,name:symbol,type:'stock',exchange:'SH'})
await batch('hx-early',earlyAt)
await batch('hx-prior',priorAt)
await leg('EB','d-early','hx-early',1,'buy',200,18,null)
await leg('PB','d-parent','hx-prior',1,'buy',200,17,null)
await leg('PS','d-child','hx-prior',2,'sell',100,21,'PB')
await trade('t-early','d-early','buy',100,18,5,earlyFillAt)
await trade('t-parent','d-parent','buy',200,17,5,parentFillAt)
await trade('t-child','d-child','sell',100,21,5,childFillAt)
await capture('cap-order',observedAt,[['order',{symbol,side:'BUY',quantity:200,filledQuantity:100,price:18,
  feeRemaining:5,frozenAmount:1805,externalOrderId:'ext-early'}]])
await seed('ExternalOrderObservation',{id:'obs-early',userId,assetId:'asset',captureRowId:'cap-order-0',side:'buy',
  quantity:200,filledQuantity:100,limitPrice:18,externalOrderId:'ext-early',observedAt,status:'partial'})
await link('obs-early','d-early',new Date(+observedAt+1000),100,18,true)

test('正例：真实 readExecutions 跨批次读回两批订单、同批父子配对与可核净额，重复读不改变历史',async t=>{
  const snapshot=await counts()
  const read=()=>readExecutions(db,userId,+now,weekStart)
  const first=await read()
  const orders=new Map(first.orders.map(o=>[o.id,o]))
  assert.deepEqual([...orders.keys()].sort(),['d-child','d-parent','ext-early'])
  assert.deepEqual([...new Set(first.orders.map(o=>o.batch))].sort(),['hx-early','hx-prior'])
  const early=orders.get('ext-early')!
  assert.equal(early.batch,'hx-early')
  assert.equal(early.side,'buy')
  assert.equal(early.quantity,200)
  assert.equal(early.limit,18000)
  assert.equal(early.status,'open')
  // 未用余额可核：部分成交买单的冻结额与剩余费用按分取整。
  assert.equal(early.frozen,180500)
  assert.equal(early.feeRemaining,500)
  assert.equal(early.parent,undefined)
  const parent=orders.get('d-parent')!
  assert.equal(parent.batch,'hx-prior')
  assert.equal(parent.side,'buy')
  assert.equal(parent.quantity,200)
  assert.equal(parent.limit,17000)
  assert.equal(parent.status,'filled')
  assert.equal(parent.parent,undefined)
  const child=orders.get('d-child')!
  assert.equal(child.batch,'hx-prior')
  assert.equal(child.side,'sell')
  assert.equal(child.quantity,100)
  assert.equal(child.limit,21000)
  assert.equal(child.parent,'d-parent')
  assert.deepEqual(first.reconciled,[])
  const fills=new Map(first.fills.map(f=>[f.id,f]))
  assert.deepEqual([...fills.keys()].sort(),['t-child','t-early','t-parent'])
  assert.deepEqual(fills.get('t-early'),{id:'t-early',order:'ext-early',quantity:100,principal:180000,fee:500,at:+earlyFillAt})
  assert.deepEqual(fills.get('t-parent'),{id:'t-parent',order:'d-parent',quantity:200,principal:340000,fee:500,at:+parentFillAt})
  assert.deepEqual(fills.get('t-child'),{id:'t-child',order:'d-child',quantity:100,principal:210000,fee:500,at:+childFillAt})
  const gross=first.fills.reduce((sum,f)=>({principal:sum.principal+f.principal,fee:sum.fee+f.fee}),{principal:0,fee:0})
  assert.deepEqual(gross,{principal:730000,fee:1500})
  const net=first.fills.reduce((sum,f)=>sum+(orders.get(f.order)!.side==='sell'?f.principal:-f.principal)-f.fee,0)
  assert.equal(net,-311500)
  t.diagnostic(JSON.stringify({batches:first.orders.map(o=>o.batch),gross,net,frozen:early.frozen,
    feeRemaining:early.feeRemaining,matched:child.parent===parent.id}))
  for(const order of first.orders){
    const filled=first.fills.filter(f=>f.order===order.id).reduce((sum,f)=>sum+f.quantity,0)
    assert.equal(filled,order.id==='ext-early'?100:order.quantity)
  }
  assert.equal(early.quantity-first.fills.filter(f=>f.order==='ext-early').reduce((s,f)=>s+f.quantity,0),100)
  const second=await read()
  assert.deepEqual(second,first)
  assert.deepEqual(await counts(),snapshot)
  assert.equal(await db.transaction.count(),3)
  assert.equal(await db.externalOrderObservation.count(),1)
})

test('负例：跨批次父子被 VOL_PARENT_REQUIRED 拒绝，周内买入批次缺对账回执被 VOL_BATCH_RECONCILIATION_REQUIRED 拒绝',async()=>{
  const beforeCounts=await counts()
  await assert.rejects(readExecutions(db,userId,+now,+earlyAt),/VOL_BATCH_RECONCILIATION_REQUIRED/)
  assert.deepEqual(await counts(),beforeCounts)
  // 子腿改挂另一批次的父腿：批次不同，readExecutions 的同批次过滤取不到唯一父腿。
  await batch('hx-late',lateAt)
  await leg('LB','d-late','hx-late',1,'sell',100,22,'PB')
  await trade('t-late','d-late','sell',100,22,5,lateFillAt)
  const grown=await counts()
  assert.equal(grown.transactions,beforeCounts.transactions+1)
  assert.equal(grown.drafts,beforeCounts.drafts+1)
  assert.equal(grown.reviews,beforeCounts.reviews+1)
  assert.equal(grown.plans,beforeCounts.plans+1)
  assert.equal(grown.links,beforeCounts.links+1)
  assert.equal(grown.events,beforeCounts.events+1)
  await assert.rejects(readExecutions(db,userId,+now,weekStart),/VOL_PARENT_REQUIRED/)
  assert.deepEqual(await counts(),grown)
  assert.equal(await db.transaction.count(),4)
})
