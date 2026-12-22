import assert from 'node:assert/strict'
import test from 'node:test'
import { read } from '../../integration/plan.mjs'
import { decode, isCandidate } from '../../controller/verify.mjs'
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
  assert.throws(()=>audit(E48_WORK,bytes,'C65'),assert.AssertionError)
  const value = audit(E48_WORK,bytes)
  assert.equal(value.withinTarget,false)
  assert.deepEqual(value.summary.map(x=>x.ok),[true,false,false,false,false,false,false,false,false])
  assert.deepEqual(value.summary.slice(6).map(x=>x.c),[4.743415,4.881888,4.982977])
  for (const old of ['"emitted":1704','"oom_kill":0','"label":"c60-input"','"rollback":0','"reads":3732']) {
    const changed = bytes.toString().replace(old, '"invalid":0')
    assert.throws(()=>audit(E48_WORK,Buffer.from(changed)),assert.AssertionError)
  }
})

const { E48_HTTP_66, E48_HTTP_70 } = process.env
test('C69 has its own nine service results and cannot inherit or replace C60 or C65',{skip:!E48_HTTP_70},()=>{
  const bytes = read(E48_HTTP_70,'92a1da781f43f8f99e8da55160502cab630b49f655849f5c44f5469fce5677f7')
  assert.equal(isCandidate('C69'),false)
  assert.throws(()=>decode(bytes,'C69'),/history comparison only/)
  for (const id of ['C60','C65']) assert.throws(()=>audit(E48_WORK,bytes,id),assert.AssertionError)
  const value = audit(E48_WORK,bytes,'C69')
  assert.equal(value.candidate,'9a0775aa8850855af31a452025d6009cc316da22704d518cf267568836ff367f')
  assert.equal(value.controls,27)
  assert.equal(value.reads,3732)
  assert.equal(value.withinTarget,true)
  assert.deepEqual(value.summary.map(x=>x.ok),Array(9).fill(true))
  assert.deepEqual(value.summary.slice(6).map(x=>x.c),[4.7166,5.037701,4.983259])
  for (const marker of ['"label":"c69-input"','"completed":4','"identity":true','"unchanged":true']) {
    const bad = bytes.toString().replace(marker,'"broken":false')
    assert.notEqual(bad,bytes.toString())
    assert.throws(()=>audit(E48_WORK,Buffer.from(bad),'C69'),assert.AssertionError)
  }
})

test('C73 post-timing controls include live leases and cannot authorize a switch',{skip:!process.env.E48_HTTP_74},()=>{
  const bytes = read(process.env.E48_HTTP_74,'9ffe424cd33b431aaccd714d386460695e61df08aa55ba2e26551959f26ed4eb')
  assert.equal(isCandidate('C73'),false)
  assert.throws(()=>decode(bytes,'C73'),/history comparison only/)
  for (const profile of ['C60','C65','C69']) assert.throws(()=>audit(E48_WORK,bytes,profile),assert.AssertionError)
  const result = audit(E48_WORK,bytes,'C73')
  assert.equal(result.candidate,'bfb40f70544fc55f3182910161d02cf3d28611876b8b0651331744306a595636')
  assert.equal(result.reads,3732)
  assert.equal(result.controls,38)
  assert(result.starts.every(x=>x.ok))
  assert.equal(result.withinTarget,false)
  assert.deepEqual(result.summary.filter(x=>!x.ok).map(x=>[x.order,x.id,x.n,x.c]),[['CN','v4',3.361426,4.129926]])
  for (const marker of ['E48_LEASE_CONTROL ','"active",200,1,1','"unchanged",200,0,1','"expired",200,1,1',
    '"invalid",503,1,0','"unowned",503,0,0','"label":"c73-input"']) {
    const altered = bytes.toString().replace(marker,'"dropped"')
    assert.notEqual(altered,bytes.toString())
    assert.throws(()=>audit(E48_WORK,Buffer.from(altered),'C73'),assert.AssertionError)
  }
})

test('C65 protection passed but NC and combined are still too slow',{skip:!E48_HTTP_66},()=>{
  const bytes = read(E48_HTTP_66,'2a8f9bf25b05b6fec658f8f98d6433fd62d78e582af8ad8d9ad11c61004bee71')
  const value = audit(E48_WORK,bytes,'C65')
  assert.equal(value.controls,27)
  assert.equal(value.withinTarget,false)
  assert.deepEqual(value.summary.map(x=>x.ok),[false,false,false,true,true,true,false,false,false])
  assert.deepEqual(value.summary.slice(6).map(x=>x.c),[5.66265,5.879372,5.603412])
  assert.throws(()=>audit(E48_WORK,bytes,'C60'),assert.AssertionError)
  const text = bytes.toString()
  const marker = text.split('\n').find(line=>line.startsWith('E48_SCHEMA_CONTROL '))
  for (const change of [
    '', marker+'\n'+marker, marker.replace('"identity":true','"identity":false'),
    marker.replace('"unchanged":true','"unchanged":false'),
    marker.replace('[1,"GET",503,1,0]','[1,"GET",503,0,0]'),
    marker.replace('[0,"GET",200,0,1]','[0,"GET",200,0,0]'),
  ]) {
    assert.notEqual(change,marker)
    assert.throws(()=>audit(E48_WORK,Buffer.from(text.replace(marker,change)),'C65'),assert.AssertionError)
  }
})
