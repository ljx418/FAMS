import test from 'node:test'
import assert from 'node:assert/strict'
import {verifyList} from './list-check.mjs'

const ids=['receipt','vol','buy']
function run(actual=ids,wrong=false){
  const api=async path=>{
    if(path==='/api/v1/daily-reviews?userId=default&limit=50')
      return {schemaVersion:'fams.daily-portfolio-review-list.v1',hasMore:false,nextCursor:null,
        items:actual.map(id=>({id,operationId:id==='receipt'?'other':'op-'+id}))}
    const [,id,workflow]=path.match(/^\/api\/v1\/daily-reviews\/(buy|vol)(\/workflow)?\?userId=default$/)
    return workflow?{reviewId:wrong?'wrong':id}:{id,operationId:'op-'+id,report:{reviewId:id}}
  }
  return verifyList(api,ids)
}
test('新增回执不改变两份固定历史的归属断言',async()=>assert.equal(await run(),3))
test('拒绝跨户、乱序、漏项、重复以及工作流错绑',async()=>{
  for(const actual of [['foreign','vol','buy'],['receipt','buy','vol'],['vol','buy'],['receipt','vol','vol']])
    await assert.rejects(run(actual),assert.AssertionError)
  await assert.rejects(run(ids,true),/workflow.reviewId/)
})
