import assert from 'node:assert/strict'
import test from 'node:test'
import { read } from '../../integration/plan.mjs'
import { audit, evaluate } from './history-read.mjs'

const expected = ['classic','v3','v4'].map(id=>({id}))
function example() {
  const original = 'a'.repeat(64)
  const installed = {mode:'installed',artifacts:['N','C'].map(tree=>({
    tree,origin:tree==='N'?'/N/backend/dist':'/build.ready',
    entrySha256:original,wrapperSha256:original,dailyReviewSha256:original,
  }))}
  return [{installed,original,expected:structuredClone(expected),backup:'f'.repeat(64),bytes:42},
    ...['NC','CN'].flatMap(order=>[...order].map(tree=>({
      order,tree,ready:500_000,original,
      samples:Array.from({length:933},(_,pos)=>[(Math.floor(pos/3)+pos%3)%3,(pos+1)*2_000_000,1_000_000]),
    }))), {completed:4,reads:3732,original}]
}

test('uses nearest ranks without mixing launch order or warmup',()=>{
  const rows = example()
  for (const point of rows[2].samples.slice(3,33)) point[2] = 1_900_000
  const hot = rows[2].samples.slice(33).filter(p=>p[0]===1)
  for (const point of hot.slice(0,15)) point[2] = 1_300_000
  hot[15][2] = 1_200_000
  assert.equal(evaluate(rows,expected).withinTarget,true)
  hot[15][2]++
  const result = evaluate(rows,expected)
  assert.equal(result.withinTarget,false)
  assert.deepEqual(result.summary.filter(x=>!x.ok).map(x=>[x.order,x.id]),[['NC','v3']])
})
test('a cold failure cannot be averaged out',()=>{
  const rows = example()
  const run = rows[3]
  run.ready = 2_999_999_999
  for (const item of run.samples) item[1] += run.ready
  assert.equal(evaluate(rows,expected).withinTarget,false)
})
test('reject truncated, mismatched or corrupted history evidence',()=>{
  for (const mutate of [
    r=>r.pop(),r=>r[0].expected.reverse(),r=>r[0].installed.artifacts.reverse(),
    r=>r[4].samples.pop(),r=>r[2].samples[10][0]++,r=>r[2].samples[8][1]=0,
    r=>r[2].samples[5][2]=-1,r=>r[2].original='0'.repeat(64),r=>r[1].tree='C',r=>r[5].reads--,
  ]) {
    const rows = example()
    mutate(rows)
    assert.throws(()=>evaluate(rows,expected),assert.AssertionError)
  }
})
const { E48_WORK, E48_HTTP_64 } = process.env
test('sealed C60 service reads: retain the actual failed timing verdict',{skip:!E48_HTTP_64},()=>{
  const bytes = read(E48_HTTP_64,'7d6a0c5e24c7f2c23532579719865fc2fc1cc090a60961e54eea352acc1e9451')
  const value = audit(E48_WORK,bytes)
  assert.equal(value.withinTarget,false)
  assert.deepEqual(value.summary.map(x=>x.ok),[true,false,false,false,false,false,false,false,false])
  assert.deepEqual(value.summary.slice(6).map(x=>x.c),[4.743415,4.881888,4.982977])
  for (const old of ['"emitted":1704','"oom_kill":0','"label":"c60-input"','"rollback":0','"reads":3732']) {
    const changed = bytes.toString().replace(old, '"invalid":0')
    assert.throws(()=>audit(E48_WORK,Buffer.from(changed)),assert.AssertionError)
  }
})
