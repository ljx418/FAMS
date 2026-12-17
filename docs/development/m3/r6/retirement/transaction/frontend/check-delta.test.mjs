import test from 'node:test'
import assert from 'node:assert/strict'
import {checkDelta} from './check-delta.mjs'

const paths=['normalServer','services/review/alipayResearchWorkflowScheduler',
  'services/review/alipayResearchWorkflowService'].flatMap(p=>['.js','.js.map'].map(ext=>'backend/dist/'+p+ext))
const pin=n=>({sha256:String(n).repeat(64),bytes:n})
const original=paths.map(path=>({path,N:pin(1),C:pin(2),R:pin(3)}))
const fixed=()=>original.map(r=>({...r,C:pin(4),R:r.path.endsWith('.js')?pin(5):r.R}))
test('允许候选重编映射、回退只改三份 JS',()=>{
  const {C,R}=checkDelta(original,fixed())
  assert.deepEqual(C,paths)
  assert.deepEqual(R,paths.filter(p=>p.endsWith('.js')))
})
test('拒绝删除、重复、漏改、改原版或改回退映射',()=>{
  for(const mutate of [
    rows=>rows[0].C=null,
    rows=>rows[0].path=rows[1].path,
    rows=>rows[0].C=original[0].C,
    rows=>rows[0].N=pin(6),
    rows=>rows[1].R=pin(7)
  ]){
    const rows=fixed()
    mutate(rows)
    assert.throws(()=>checkDelta(original,rows),assert.AssertionError)
  }
})
