import assert from 'node:assert/strict'
import test from 'node:test'
import { read } from '../../integration/plan.mjs'
import { audit } from './history-read.mjs'
import { auditBurst, evaluateBurst } from './history-burst-read.mjs'

const expected = ['classic','v3','v4'].map(id=>({id}))
function sample() {
  const original = 'a'.repeat(64)
  const installed = {mode:'installed',artifacts:['N','C'].map(tree=>({
    tree,origin:tree==='N'?'/N/backend/dist':'/build.ready',
    entrySha256:original,wrapperSha256:original,dailyReviewSha256:original,
  }))}
  return [{installed,original,expected,backup:'b'.repeat(64),bytes:1},
    ...['NC','CN'].flatMap(order=>[...order].map(tree=>({
      order,tree,ready:1000,original,
      samples:Array.from({length:131},(_,n)=>Array.from({length:4},(_,i)=>
        [(i+n)%4,(n+1)*2_000_000+i,1_000_000])),
    }))), {completed:4,reads:2096,original}]
}

test('reject disjoint intervals, wrong order, missing responses and mixed fixtures',()=>{
  for (const change of [
    r=>r[1].samples[0][0][2]=3, r=>r[1].samples[0][3][1]-=2,
    r=>r[1].samples[1][0][1]=2_000_003, r=>r[1].samples[5].reverse(),
    r=>r[1].samples[0].pop(), r=>r[1].samples.pop(), r=>r[2].samples[12][0][2]=0,
    r=>r[4].original='b'.repeat(64), r=>r[3].tree='N', r=>r[5].reads--,
  ]) {
    const rows = sample()
    change(rows)
    assert.throws(()=>evaluateBurst(rows,expected),assert.AssertionError,String(change))
  }
})

test('order-specific slow scheduler or late last cold response cannot be averaged away',()=>{
  const rows = sample()
  const points = rows[2].samples.map(group=>group.find(([i])=>i===3))
  for (const p of points.slice(1,11)) p[2]=1_900_000
  for (const p of points.slice(11,17)) p[2]=1_300_000
  points[17][2]=1_200_000
  assert.equal(evaluateBurst(rows,expected).withinTarget,true)
  points[17][2]++
  const slow = evaluateBurst(rows,expected)
  assert.equal(slow.withinTarget,false)
  assert.deepEqual(slow.summary.filter(x=>!x.ok).map(x=>[x.order,x.id]),[['NC','scheduler']])
  points[17][2]--
  for (const group of rows[1].samples) for (const p of group) p[1]+=3e9-3_000_002
  const cold = evaluateBurst(rows,expected)
  assert(!cold.withinTarget && !cold.starts[0].ok && cold.summary.every(x=>x.ok))
})

const {E48_WORK,E48_BURST_71,E48_HTTP_70}=process.env
test('sealed 71 retains four failed cells and cannot be mixed with serial 70',{skip:!E48_BURST_71},()=>{
  const bytes = read(E48_BURST_71,'4f572a2f177e6b8717a9c328f8616ad9b46c0e9cfc64641d141f255b8b84d2d9')
  const result = auditBurst(E48_WORK,bytes)
  assert.equal(result.candidate,'9a0775aa8850855af31a452025d6009cc316da22704d518cf267568836ff367f')
  assert.equal(result.reads,2096)
  assert.equal(result.withinTarget,false)
  assert(result.starts.every(x=>x.ok))
  assert.deepEqual(result.summary.filter(x=>!x.ok).map(x=>[x.order,x.id,x.c]),[
    ['NC','v3',8.908706],['NC','scheduler',9.409765],['CN','scheduler',8.42961],['combined','scheduler',9.314381],
  ])
  assert.throws(()=>audit(E48_WORK,bytes,'C69'),assert.AssertionError)
  assert.throws(()=>auditBurst(E48_WORK,read(E48_HTTP_70)),assert.AssertionError)
})
