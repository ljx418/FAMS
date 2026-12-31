// Synthetic disposable ledger in the existing isolated C tests directory.
import { prisma } from '../src/db/prisma.js'
import Fastify from 'fastify'
import assert from 'node:assert/strict'
import { databaseConfig } from '../src/db/prisma.js'
import { openOperationReader } from '../src/db/detailReads.js'
import { portfolioBacktestRoutes } from '../src/routes/portfolioBacktest.js'
import { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import fs from 'node:fs'
async function assess(fixed) {
  const root='/work/C/read-order.db'
  assert.equal(process.env.DATABASE_URL,'file:'+root)
  assert.equal(databaseConfig.sqlitePath,root)
  assert.equal(fs.realpathSync('/work/C'),'/work/C')
  assert.equal(fs.statfsSync('/work/C').type,0x01021994)
  assert.equal(fs.existsSync(root),false)
  const pre=Fastify(),post=Fastify()
  const prefix='/api/v1/portfolio-backtest'
  await pre.register(portfolioBacktestRoutes,{prefix})
  const reader=openOperationReader(pre)
  assert.equal(!!reader,fixed)
  assert.equal(reader?.saved('v3','default','alipay_portfolio_comparison_run'),undefined)
  assert.equal(fs.existsSync(root),false)
  const db=prisma
  const detailSha256=(s)=>createHash('sha256').update(s).digest('hex')
  try{
  const types = { Boolean: 'BOOLEAN', Int: 'INTEGER', DateTime: 'DATETIME', Float: 'REAL' }
  for (const name of ['Operation','OperationTask']) {
    const columns = Prisma.dmmf.datamodel.models.find(m => m.name === name).fields
      .filter(f => f.kind === 'scalar').map(f => '"' + f.name + '" ' + (types[f.type] || 'TEXT') + (f.isId ? ' PRIMARY KEY' : ''))
    if (name === 'Operation') columns.push('UNIQUE(type,idempotencyKey)')
    await db.$executeRawUnsafe('CREATE TABLE "' + name + '" (' + columns.join(',') + ')')
  }
  const access = { userId: 'default', scopes: new Set(['archive.seal','experiment.run','archive.read','strategy.retire']) }
  const sourceHash = detailSha256(JSON.stringify({ positions: [], dates: [], series: {} }))
  function comparison(version) {
    const study = { userId: access.userId, accountId: 'alipay', schemaVersion: 'portfolio.alipay_comparison.v1',
      status: 'insufficient', generatedAt: '2026-01-01T00:00:00Z', snapshot: { positions: [] },
      strategies: [{ strategyId: 'retired', status: 'insufficient' }],
      sourceSnapshot: { schemaVersion: 'portfolio.alipay_comparison.source_snapshot.v1', commonDates: [], series: {}, sourceHash } }
    const raw = JSON.stringify(study), gzip = gzipSync(raw)
    return JSON.stringify({ schemaVersion: 'portfolio.alipay_comparison.saved_run.v' + version,
      summary: { sourceHash }, payload: { encoding:'gzip+base64', data:gzip.toString('base64'),
        compressedBytes:gzip.length, uncompressedBytes:Buffer.byteLength(raw), sha256:detailSha256(raw) },
      tradeAdvice: version === 3 ? { status:'archived' } : null,
      currentAdviceReadiness: version === 4 ? { status:'blocked',currentAdviceReady:false } : null })
  }
  const legacy = [
    { id:'classic', type:'portfolio_backtest_run', status:'completed', resultJson:JSON.stringify({result:{runId:'classic',strategies:[]}}) },
    ...[3,4].map(v => ({ id:'v'+v, type:'alipay_portfolio_comparison_run', status:v === 3 ? 'completed':'partial', resultJson:comparison(v) })),
  ]
  for (const row of legacy) await db.operation.create({ data: { ...row, userId:access.userId,
    requestedAt:new Date('2026-01-01'), completedAt:new Date('2026-01-01') } })
  await post.register(portfolioBacktestRoutes,{prefix})
  let queries=0
  db.$use((p,next)=>{if(p.model==='Operation')queries++;return next(p)})
  const fetch=(app,id)=>app.inject({url:prefix+'/alipay-comparison/runs/'+id})
  const tally=[]
  for(const app of [pre,post]){
    queries=0
    const rows=[]
    for(const id of ['v3','v4']){
      const res=await fetch(app,id)
      assert.equal(res.statusCode,200)
      const value=res.json()
      assert.equal(value.operationId,id)
      assert.equal(value.precisionRedacted,true)
      rows.push(value)
    }
    tally.push({queries,rows})
  }
  assert.deepEqual(tally[0].rows,tally[1].rows)
  assert.deepEqual(tally.map(x=>x.queries),[fixed?0:2,0])
  if(fixed){
    assert.equal(reader?.saved('v3','default','alipay_portfolio_comparison_run')?.status,'completed')
    await db.operation.update({where:{id:'v3'},data:{status:'partial'}})
    assert.equal((await fetch(pre,'v3')).json().status,'partial')
    await db.operation.update({where:{id:'v3'},data:{userId:'different'}})
    assert.equal((await fetch(pre,'v3')).statusCode,404)
    await db.operation.update({where:{id:'v3'},data:{userId:'default',resultJson:'{}'}})
    const bad=await fetch(pre,'v3')
    assert.equal(bad.statusCode,409)
    assert.deepEqual(bad.json(),{error:'CORRUPT',retryable:false})
    assert.equal(fs.lstatSync(root).nlink,1)
    await db.$disconnect()
    assert(!fs.existsSync(root+'.old'))
    fs.renameSync(root,root+'.old')
    try {
      fs.copyFileSync(root+'.old',root,fs.constants.COPYFILE_EXCL)
      const reply=await fetch(pre,'v4')
      assert.equal(reply.statusCode,409)
      assert.deepEqual(reply.json(),{error:'CORRUPT',retryable:false})
      assert.throws(()=>reader?.saved('v3','default','alipay_portfolio_comparison_run'),/DATABASE_CHANGED/)
    }finally{
      assert.equal(fs.lstatSync(root).nlink,1)
      fs.renameSync(root,root+'.replacement')
      fs.renameSync(root+'.old',root)
    }
  }
  console.log('OPEN339',JSON.stringify({fixed,counts:tally.map(x=>x.queries)}))
  } finally {await pre.close();await post.close();await db.$disconnect()}
}
await assess(true)
