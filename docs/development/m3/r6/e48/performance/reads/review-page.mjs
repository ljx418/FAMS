import Fastify from 'fastify'
import assert from 'node:assert/strict'
import * as drain from '../src/startupRecovery.js'
import { openOperationReader, readReviewPage } from '../src/db/detailReads.js'
import { dailyReviewService as service } from '../src/services/review/dailyReviewService.js'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
async function compare(){
 const root='/work/C/test.db'
 assert.equal(process.env.DATABASE_URL,'file:'+root)
 assert.equal(fs.realpathSync(root),root)
 assert.equal(fs.statfsSync('/work/C').type,0x01021994)
 const app=Fastify(), reader=openOperationReader(app)
 assert(reader)
 const page={userId:'default',session:null,status:null,cursor:null,limit:20}
 try{
  let custody=true, sameFile=true
  assert.equal(reader.list(page),undefined)
  drain.bindStartupWriter(()=>{if(!custody)throw Error('LOST_CUSTODY')},()=>{if(!sameFile)throw Error('SWAPPED')})
  const expected=await readReviewPage(page)
  assert(expected.length>=2)
  const first=expected[0], key=first.id
  const cases=[{}, {userId:'other'}, {userId:'other',cursor:key}, {cursor:key}, {cursor:'absent'}, {status:first.status}, {session:first.sessionType}, {session:'missing'}, {limit:1}, {limit:1,cursor:key}]
  for (const delta of cases) {
   const q={...page,...delta}
   assert.deepEqual(reader.list(q),await readReviewPage(q))
   const a={...q,sessionType:q.session}
   assert.deepEqual(await service.listReviews(a,reader),await service.listReviews(a))
  }
  const items=await service.listReviews({userId:'default',limit:1},reader)
  assert.equal(items.hasMore,true);assert.equal(items.nextCursor,key)
  assert.equal((await service.listReviews({userId:'default',cursor:key,limit:1},reader)).items[0].id,expected[1].id)
  const db=new DatabaseSync(root)
  try{
   const ver=db.prepare('PRAGMA data_version').get().data_version
   db.exec('BEGIN EXCLUSIVE')
   try {assert.equal(reader.list(page),undefined)} finally{db.exec('ROLLBACK')}
   const result=[[],[]]
   for(let i=0;i<=90;i++)for(const j of i%2?[0,1]:[1,0]){
    const t=performance.now()
    const row=await service.listReviews(page,j?reader:undefined)
    const elapsed=performance.now()-t
    assert.equal(row.items[0].id,key)
    if(i)result[j].push(elapsed)
   }
   assert.equal(ver,db.prepare('PRAGMA data_version').get().data_version)
   custody=false
   assert.throws(()=>reader.list(page),/LOST_CUSTODY/)
   assert.throws(()=>reader.task('op-buy','default'),/LOST_CUSTODY/)
   custody=true
   sameFile=false
   assert.throws(()=>reader.saved('op-buy','default','portfolio_backtest_run'),/SWAPPED/)
   sameFile=true
   drain.beginWriterDrain()
   assert.equal(reader.list(page),undefined)
   assert.equal(reader.task('op-buy','default'),undefined)
   await drain.drainWriterWork()
   assert.throws(()=>reader.list(page),/WRITER_DRAINED/)
   assert.throws(()=>reader.task('op-buy','default'),/WRITER_DRAINED/)
   assert.throws(()=>reader.saved('op-buy','default','portfolio_backtest_run'),/WRITER_DRAINED/)
   console.log('DETAIL337',JSON.stringify({samples:result,first:expected.length,controls:cases.length}))
  }finally{db.close()}
 }finally{await app.close()}
}
await compare()
