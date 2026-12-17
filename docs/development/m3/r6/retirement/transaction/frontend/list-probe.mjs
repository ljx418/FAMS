import assert from 'node:assert/strict'
import {readFileSync,statfsSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {db} from '../../r6switchServer.ts'
import {verifyList} from './list-check.mjs'

function free(){
  const stat=statfsSync('/tmp')
  return stat.bavail*stat.bsize
}

export async function probeList(version,api){
  assert.equal(db,'/work/C/test.db')
  assert.equal(process.env.R6_BROWSER,undefined)
  const reader=new DatabaseSync(db,{readOnly:true})
  let ids
  try{
    ids=reader.prepare("SELECT id FROM DailyReviewRun WHERE userId='default' ORDER BY generatedAt DESC,id DESC").all().map(r=>r.id)
    assert.ok(ids.includes('buy')&&ids.includes('vol'))
    if(version==='C'){
      const src=readFileSync('/tmp/target/backend/dist/services/review/dailyReviewService.js','utf8')
      const sql=src.split('async listReviews(input) {')[1].split('prisma.$queryRaw `')[1].split('`')[0].replace(/\$\{[^}]+\}/g,'?')
      const plan=reader.prepare('EXPLAIN QUERY PLAN '+sql).all('default',null,null,null,null,null,null,'default',51,0)
      console.log(JSON.stringify({plan:plan.map(r=>r.detail),quality:reader.prepare("SELECT length(dataQualityJson) n FROM DailyReviewRun WHERE id='buy'").get().n}))
    }
  }finally{reader.close()}
  const before=free()
  let low=before
  const tick=setInterval(()=>{low=Math.min(low,free())},2)
  let count
  try{
    count=await verifyList(api,ids)
    assert.equal(count,ids.length)
  }finally{
    clearInterval(tick)
    console.log(JSON.stringify({version,count,before,low,after:free()}))
  }
}
