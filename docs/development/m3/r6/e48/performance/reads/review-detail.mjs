import Fastify from 'fastify'
import assert from 'node:assert/strict'
import { prisma } from '../src/db/prisma.js'
import * as drain from '../src/startupRecovery.js'
import { openOperationReader } from '../src/db/detailReads.js'
import { dailyReviewService as service } from '../src/services/review/dailyReviewService.js'
import { Prisma } from '@prisma/client'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
async function compare338(){
 const root='/work/C/test.db'
 assert.equal(process.env.DATABASE_URL,'file:'+root)
 assert.equal(fs.realpathSync(root),root)
 assert.equal(fs.lstatSync(root).nlink,1)
 assert.equal(fs.statfsSync('/work/C').type,0x01021994)
 const app=Fastify(), reader=openOperationReader(app)
 assert(reader)
 const page={userId:'default',limit:20}
 const db=new DatabaseSync(root)
 let live=true
 let raw=0
 try{
  assert.equal(reader.review('vol','default'),undefined)
  drain.bindStartupWriter(()=>{if(!live)throw Error('LOST_CUSTODY')})
  let sql=Prisma.empty
  prisma.$use(async (params,next)=>{
   if(params.action==='queryRaw'){sql=Prisma.sql(params.args[0],...params.args.slice(1));raw++}
   return next(params)
  })
  const expected=await service.listReviews(page)
  assert.match(sql.sql,/^\s*SELECT r\.id/)
  assert.deepEqual(await service.listReviews(page,reader),expected)
  assert.equal(raw,1)
  const ids=expected.items.map(x=>x.id)
  assert(ids.includes('vol')&&ids.includes('buy'))
  const ver=db.prepare('PRAGMA data_version').get().data_version
  const detail=(id:string,fast=true,who='default')=>service.getReview(id,who,fast?reader:undefined)
  db.exec('BEGIN EXCLUSIVE')
  try {assert.equal(reader.review('vol','default'),undefined)} finally{db.exec('ROLLBACK')}
  for(const id of ids){
   const normal=await detail(id,false)
   assert.equal(normal.id,id)
   const before=raw
   assert.deepEqual(await detail(id),normal)
   assert.equal(raw,before)
   assert.deepEqual(reader.review(id,'other'),[])
   await assert.rejects(detail(id,true,'other'),{statusCode:404})
   assert.deepEqual(reader.review("x' OR 1=1 --",'default'),[])
  }
  const samples=[[],[]] as [number[],number[]]
  for(let i=0;i<=90;i++)for(const j of i%2?[0,1]:[1,0]){
   const t=performance.now()
   const row=await detail('vol',!!j)
   const elapsed=performance.now()-t
   assert.equal(row.id,'vol')
   if(i)samples[j].push(elapsed)
  }
  assert.equal(ver,db.prepare('PRAGMA data_version').get().data_version)
  live=false
  assert.throws(()=>reader.review('vol','default'),/LOST_CUSTODY/)
  live=true
  drain.beginWriterDrain()
  assert.equal(reader.review('vol','default'),undefined)
  await drain.drainWriterWork()
  assert.throws(()=>reader.review('vol','default'),/WRITER_DRAINED/)
  console.log('DETAIL338',JSON.stringify({samples,first:ids.length,controls:raw}))
 }finally{db.close();await app.close()}
}
try {await compare338()} finally {await prisma.$disconnect()}
