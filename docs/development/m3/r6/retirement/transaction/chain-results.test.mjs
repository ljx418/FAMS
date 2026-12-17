import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const load=()=>JSON.parse(readFileSync(new URL('./chain-results.json',import.meta.url)))
function verify({units,events}){
  assert.deepEqual(units.map(x=>x.phase),['candidate','round1','round2','round3','readback'])
  assert(units.every(x=>x.exit===0 && /^[0-9a-f]{32}$/.test(x.invocation)))
  assert.equal(new Set(units.map(x=>x.invocation)).size,5)
  const drains=events.filter(e=>['before-SIGTERM','listener-closed'].includes(e.phase)||'pendingBytes' in e)
  assert.equal(drains.length,9)
  const batches=events.filter(e=>e.results)
  assert.equal(batches.length,3)
  assert.equal(new Set(batches.map(b=>b.digest)).size,1)
  assert.equal(new Set(batches.map(b=>b.handoff)).size,3)
  for(const [i,b] of batches.entries()){
    assert.match(b.digest,/^[0-9a-f]{64}$/)
    assert.match(b.handoff,/^[0-9a-f]{64}$/)
    assert.equal(b.handoff,units[i+2].prior)
    assert.equal(b.results.length,1)
  }
  const results=batches.flatMap(b=>b.results),resumed=batches.flatMap(b=>b.resumed)
  assert.equal(results.length,3)
  assert.deepEqual(resumed.map(x=>x.version),['R','R','C','C','R','R','C','C','R','R','C'])
  assert(resumed.every(x=>x.duplicate==='same receipt'&&x.changed===409))
  const cutoff=Math.min(120000,270000-Math.max(...results.map(r=>r.fail.reverseMs)))
  assert(cutoff>0 && batches[2].cutoff===cutoff)
  for(const [i,r] of results.entries()){
    assert.equal(r.round,i+1)
    for(const step of [r.roll,r.back,r.fail]){
      assert(step.ms>0 && step.ms<=(step===r.fail?300000:120000))
    }
    assert(r.fail.reverseMs>0 && r.fail.rejectMs>0)
    assert(r.fail.ms-r.fail.reverseMs>=r.fail.rejectMs && r.fail.ms-r.fail.reverseMs<=cutoff)
    const [before,closed,done]=drains.slice(3*i,3*i+3)
    assert.equal(before.phase,'before-SIGTERM')
    assert.equal(closed.phase,'listener-closed')
    assert(before.listening===true && closed.listening===false)
    assert.equal(before.server.inode,closed.server.inode)
    for(const e of [before,closed]){
      assert(e.sameOwner===true && e.server.tx>0 && e.server.state==='ESTABLISHED')
      assert(e.ended===false && e.destroyed===false)
    }
    assert.equal(done.pendingBytes,closed.server.tx)
    assert(done.drainedBytes>done.pendingBytes && done.ackConsumed===false)
    assert.equal(done.denied,403)
    assert(done.review && done.review===drains[2].review)
  }
  assert(events.some(e=>e.kind==='readback' && e.times.finalCheck>0))
}
test('three drains, service restarts, refusal and separate final readback',()=>verify(load()))
test('missing overlap or changed owner cannot pass',()=>{
  const data=load()
  const index=data.events.findIndex(e=>e.phase==='listener-closed')
  data.events[index].sameOwner=false
  assert.throws(()=>verify(data),assert.AssertionError)
  data.events.splice(index,1)
  assert.throws(()=>verify(data),assert.AssertionError)
})
test('cross-round substitutions or missing final verification cannot pass',()=>{
  const data=load()
  data.units[2].prior=data.units[3].prior
  assert.throws(()=>verify(data),assert.AssertionError)
  const partial=load()
  partial.units.pop()
  assert.throws(()=>verify(partial),assert.AssertionError)
})
