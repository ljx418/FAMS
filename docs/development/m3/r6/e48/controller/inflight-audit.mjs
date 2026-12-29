// The stop status alone proves neither backpressure nor delivery. Bind the
// two wire samples, response and admission conflict to this command sequence.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read } from '../integration/plan.mjs'
import { verifyCompact } from '../release/compact-audit.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { decode } from './verify.mjs'

export function verifyInflight(bytes,summary,target='K11L',mount) {
  const exercise=verifyCompact(bytes,summary,target,mount)
  const {receipt}=decode(bytes,target)
  const [start,stop]=receipt.lifecycle.slice(2,4)
  const events=[], states=[]
  for(const line of bytes.toString().split(/\r?\n/)) {
    if(line.startsWith('E48_DRAIN ')) {
      const entry=JSON.parse(line.slice(10))
      events.push(entry)
      states.push(entry.point)
    } else if(line.startsWith('E48_PROXY ')) {
      const p=JSON.parse(line.slice(10))
      if(p.seq===1) states.push(p.state)
    } else if(line.startsWith('{"phase":')) {
      const {phase}=JSON.parse(line)
      if(['boot','start-C','after-C-write','stop-C','start-R'].includes(phase)) states.push(phase)
    }
  }
  const steps = mount?.ticket === undefined ? ['after-C-write','online'] : ['online','after-C-write']
  assert.deepEqual(states,['boot','held','released','start-C',...steps,'readback',
    'before-SIGTERM','listener-closed','responses','settled','stop-C','offline','start-R'])
  const [held,released,probe,before,during,outcome,done]=events
  assert.deepEqual(held,{point:'held',status:409,error:'writer_admission_busy',
    commandId:start.commandId,conflict:'request_id_conflict',writer:false,unchanged:true})
  assert.deepEqual(released,{point:'released',status:202,commandId:start.commandId})
  assert.equal(probe.paddingBytes,6*2**20)
  const wire=probe.responseBytes
  assert(Number.isSafeInteger(wire) && wire>probe.paddingBytes)
  assert.equal(probe.phase,probe.point)
  for (const observed of [before,during]) {
    assert.equal(observed.phase,observed.point)
    assert.equal(observed.listening,observed===before)
    assert(observed.sameOwner===true && observed.ended===false && observed.destroyed===false)
    assert.equal(observed.error,undefined)
    for (const side of ['server','client']) {
      assert.equal(observed[side].state,'ESTABLISHED')
      assert.match(observed[side].inode,/^[1-9]\d*$/)
      assert.equal(observed[side].inode,before[side].inode)
    }
    assert.notEqual(observed.server.inode,observed.client.inode)
    assert(Number.isSafeInteger(observed.server.tx) && observed.server.tx>0 && observed.server.tx<wire)
    assert(Number.isSafeInteger(observed.read) && observed.read>0 && observed.read<wire)
  }
  assert(before.ms>=0 && during.ms>before.ms && during.read>=before.read)
  assert.equal(outcome.pending,during.server.tx)
  assert.equal(outcome.review,receipt.projectionExpectation.reviewId)
  assert.equal(outcome.denied,403)
  assert(Number.isSafeInteger(outcome.bytes) && outcome.bytes>wire)
  assert.deepEqual(done,{point:'settled',unchanged:true,commandId:stop.commandId,pid:start.pid})
  return {raw:exercise.raw,maintenance:exercise.maintenance,ledger:exercise.ledger,peak:exercise.peak,
    checks:exercise.checks,confirmation:exercise.stop,admission:[held.status,released.status],
    conflict:held.conflict,historyBytes:wire,queuedAtClose:during.server.tx,wireBytes:outcome.bytes,
    writerHeld:during.sameOwner,denied:outcome.denied,extraEffects:!done.unchanged,
    sampleKiB:Math.max(...exercise.sampleDeltaKiB),volume:exercise.volume,
    browser:false,unknownWriter:false,fullSwitchDrills:0}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe] = process.argv
  console.log(JSON.stringify(verifyInflight(read(pipe),await reconcile(work)),null,2))
}
