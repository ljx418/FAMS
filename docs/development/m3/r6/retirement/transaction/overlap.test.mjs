import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const load=()=>JSON.parse(readFileSync(new URL('./overlap-results.json',import.meta.url)))
function verify({events}){
  const drains=events.filter(e=>['before-SIGTERM','listener-closed'].includes(e.phase)||'pendingBytes' in e)
  assert.equal(drains.length,9)
  for(let i=0;i<3;i++){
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
}
test('partial evidence: three drains but only two returns to C',()=>{
  const data=load()
  verify(data)
  assert.equal(data.units[1].result,'timeout')
  assert.equal(data.events.filter(e=>e.name?.endsWith('正常:R→C')).length,2)
  assert(!data.events.some(e=>e.results))
})
test('missing overlap or changed owner cannot pass',()=>{
  const data=load()
  const index=data.events.findIndex(e=>e.phase==='listener-closed')
  data.events[index].sameOwner=false
  assert.throws(()=>verify(data),assert.AssertionError)
  data.events.splice(index,1)
  assert.throws(()=>verify(data),assert.AssertionError)
})
