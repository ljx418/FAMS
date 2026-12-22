import assert from 'node:assert/strict'
import test from 'node:test'
import { read } from '../../integration/plan.mjs'
import { audit } from './history-read.mjs'
import { auditBurst, evaluateBurst, auditScheduler, schedulerTiming } from './history-burst-read.mjs'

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

test('C73 concurrent profiles retain all three CN failures independently of the lease result',{skip:!process.env.E48_BURST_75},()=>{
  const bytes = read(process.env.E48_BURST_75,'0ffb56545725692c77decc9b1d00187652ac6b6815ce3b484932a86593b60137')
  const result = auditBurst(E48_WORK,bytes,'C73')
  assert.equal(result.candidate,'bfb40f70544fc55f3182910161d02cf3d28611876b8b0651331744306a595636')
  assert.equal(result.reads,2096)
  assert(result.starts.every(x=>x.ok))
  assert.equal(result.withinTarget,false)
  assert.deepEqual(result.summary.filter(x=>!x.ok).map(x=>[x.order,x.id,x.c]),[
    ['CN','classic',7.567216],['CN','v3',8.096193],['CN','v4',8.207972],
  ])
  assert.throws(()=>auditBurst(E48_WORK,bytes),assert.AssertionError)
  assert.throws(()=>audit(E48_WORK,bytes,'C73'),assert.AssertionError)
  assert.throws(()=>auditBurst(E48_WORK,read(process.env.E48_HTTP_74),'C73'),assert.AssertionError)
})

test('reject unpaired observations, wrong writer counts and invalid durations',()=>{
  const rows = Array.from({length:176},(_,i)=>{
    const n = Math.floor(i/2), mixed = n%2!==i%2
    return [n,mixed?3-n%4:0,mixed?4:1,1,2,3,4,5,6]
  })
  assert.equal(schedulerTiming(rows).slower.total,0)
  for (const change of [r=>r.pop(),r=>r[0][0]++,r=>r[1][1]--,r=>r[1][2]=1,
    r=>r[2][8]=0,r=>r[3][5]=Number.MAX_SAFE_INTEGER]) {
    const changed = structuredClone(rows)
    change(changed)
    assert.throws(()=>schedulerTiming(changed),assert.AssertionError,String(change))
  }
})

const {E48_SCHEDULER_72}=process.env
test('sealed paired timing is not a release decision or another HTTP score',{skip:!E48_SCHEDULER_72},()=>{
  const bytes = read(E48_SCHEDULER_72,'f33b1c1be7a3845226b8a1c16fda8be944f5c47bc1d8801ebb8adca0e1fa0f46')
  const result = auditScheduler(E48_WORK,bytes)
  assert.equal(result.pairs,80)
  assert.equal(result.withinTarget,undefined)
  assert.deepEqual(result.slower,{entry:78,schema:78,admission:80,lease:67,other:25,total:79})
  assert.equal(result.solo.parts.admission.p95,1.476681)
  assert.equal(result.mixed.parts.admission.p95,5.216096)
  assert.equal(result.mixed.parts.schema.p95,3.505521)
  assert.throws(()=>auditBurst(E48_WORK,bytes),assert.AssertionError)
  assert.throws(()=>auditScheduler(E48_WORK,read(E48_BURST_71)),assert.AssertionError)
})
