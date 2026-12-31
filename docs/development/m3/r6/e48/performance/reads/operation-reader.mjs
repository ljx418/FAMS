import assert from 'node:assert/strict'
import { prisma } from '../src/db/prisma.js'
import Fastify from 'fastify'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { bindStartupWriter } from '../src/startupRecovery.js'
import { openOperationReader } from '../src/db/detailReads.js'
async function drill334(){
 // Only the isolated synthetic account fixture in the throwaway test root.
 const path='/work/C/test.db'
 assert.equal(process.env.DATABASE_URL,'file:'+path)
 assert.equal(fs.realpathSync(path),path)
 assert.equal(fs.statfsSync('/work/C').type,0x01021994)
 assert.equal(fs.lstatSync(path).nlink,1)
 const basis=fs.lstatSync(path,{bigint:true})
 // The isolated drill has one disposable writer. Fail closed on a swap.
 bindStartupWriter(()=>{
   const now=fs.lstatSync(path,{bigint:true})
   if (!now.isFile() || now.dev!==basis.dev || now.ino!==basis.ino) throw Error('DATABASE_CHANGED')
 })
 const app=Fastify()
 const reader=openOperationReader(app)
 try {
 assert(reader)
 const saved=await prisma.operation.findFirst({where:{id:'op-buy'}})
 assert(saved)
 const {id,userId,type}=saved
 const fields={id:true,userId:true,status:true,resultJson:true,artifactRefsJson:true,requestedAt:true,completedAt:true}
 const orm=()=>prisma.operation.findFirst({where:{id,userId,type},select:fields})
 const fast=()=>reader.saved(id,userId,type)
 const expected=await orm()
 assert.deepEqual(fast(),expected)
 for(const key of [[id,userId+'-',type],[id,userId,type+'-'],[id+'-',userId,type],['',userId,type],["' OR 1=1 --",userId,type]]){
    assert.equal(reader.saved(...key),undefined)
 }
 const grouped=reader.task(id,userId)
 assert.equal(grouped.length,1+await prisma.operationTask.count({where:{operationId:id}}))
 assert.deepEqual(reader.task(id,userId+'-'),[])
 const result=[[],[]]
 for(let i=0;i<91;i++){
   for(const j of i%2?[0,1]:[1,0]){
     const t=performance.now()
     const row=j?fast():await orm()
     const cost=performance.now()-t
     assert.deepEqual(row,expected)
     if(i)result[j].push(cost)
   }
 }
 const db=new DatabaseSync(path)
 try {
    const version=()=>db.prepare('PRAGMA data_version').get().data_version
    const start=version()
    const set=db.prepare('UPDATE Operation SET resultJson=? WHERE id=? AND userId=?')
    try{
      assert.equal(set.run('{"v":2}',id,userId).changes,1)
      assert.equal(fast()?.resultJson,'{"v":2}')
      assert.deepEqual(fast(),await orm())
      assert.deepEqual(fast(),{...expected,resultJson:'{"v":2}'})
    }finally{assert.equal(set.run(saved.resultJson,id,userId).changes,1)}
    assert.deepEqual(fast(),expected)
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete')
    const fresh=openOperationReader(app)
    assert(fresh)
    const prepared=()=>fresh.saved(id,userId,type)
    db.exec('BEGIN EXCLUSIVE')
    try{
      assert.equal(prepared(),undefined)
      assert.equal(fresh.task(id,userId),undefined)
      assert.equal(fast(),undefined)
      assert.equal(reader.task(id,userId),undefined)
    }finally{db.exec('ROLLBACK')}
    assert.deepEqual(prepared(),expected)
    assert.deepEqual(fresh.task(id,userId),grouped)
    assert.equal(start,version())
    assert.deepEqual(fast(),expected)
 } finally {db.close()}
 const tmp=path+'.orig'
 assert(!fs.existsSync(tmp))
 fs.renameSync(path,tmp)
 try {
   fs.copyFileSync(tmp,path,fs.constants.COPYFILE_EXCL)
   assert.throws(fast,/DATABASE_CHANGED/)
   assert.throws(()=>reader.task(id,userId),/DATABASE_CHANGED/)
 }finally{fs.renameSync(tmp,path)}
 assert.deepEqual(fast(),expected)
 console.log("DETAIL334",JSON.stringify({samples:result,first:grouped.length,controls:18}))
 } finally {await app.close()}
 assert.throws(()=>reader.saved('x','y','z'),/DATABASE_CHANGED/)
}
await drill334()
