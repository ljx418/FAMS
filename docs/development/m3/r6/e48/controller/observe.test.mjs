import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { candidateIdentity } from '../release/candidate-review.mjs'
import { verifyContinuation } from './continuation-audit.mjs'
import { switchClock, withClock } from './observe.mjs'
import { read } from '../integration/plan.mjs'

const saved = JSON.parse(readFileSync(new URL('observed-result.json',import.meta.url)))
const check = data => verifyContinuation(data,'C48')

test('clock preserves a partial observation and has no synthetic completion', () => {
  const out = []
  const clock = switchClock(s=>out.push(JSON.parse(s.slice('E48_OBSERVATION '.length))))
  clock('N-before-C','stop-request',{pid:2})
  clock('N-before-C','stop-reply',{http:409})
  assert.deepEqual(out.map(o=>[o.seq,o.event]),[[1,'stop-request'],[2,'stop-reply']])
  assert(BigInt(out[1].ns) >= BigInt(out[0].ns))
  assert.throws(()=>withClock('',''),/preimage/)
})

test('archived controller diagnostic is not switch or business acceptance', () => {
  assert.equal(saved.profile,'C48')
  const {inflight} = saved.manual
  assert.equal(inflight.ledger,candidateIdentity().contract.rows.sha256)
  assert.equal(inflight.checks,54)
  assert.equal(inflight.fullSwitchDrills,0)
  assert.equal(saved.positiveWorkflowAcceptance,false)
  assert.equal(saved.production,false)
  assert.deepEqual(saved.receipts,['blocked','blocked'])
  assert.deepEqual(saved.observed.legs.map(x=>x.leg),['N-before-C','C-before-R','R-before-C'])
  assert.equal(saved.observed.samples,38)
  for(const leg of saved.observed.legs)
    assert(leg.requestToVacantMs <= leg.requestToMountMs && leg.requestToMountMs < leg.requestToWriterCheckMs)
})

if (process.env.E48_CONTROL_PIPE) {
  const b = read(process.env.E48_CONTROL_PIPE, saved.manual.inflight.raw)
  test('reconcile all events with the original commands and ledger', () => {
    assert.deepEqual(check(b),saved)
    assert.throws(()=>verifyContinuation(b))
  })
  test('reject missing, changed, delayed or wrongly attributed evidence', () => {
    const lines = b.toString().split('\n')
    const prefix = 'E48_OBSERVATION '
    const at = event => lines.findIndex(s=>s.startsWith(prefix) && JSON.parse(s.slice(prefix.length)).event===event)
    for(const [event,mutate] of [
      ['stop-reply',x=>x.evidence.id='other'], ['writer-checked',x=>x.evidence.pid++],
      ['wire-checked',x=>x.ns='1'], ['mounted',x=>x.evidence.digest='0'.repeat(64)],
      ['listener-sample',x=>x.evidence.pending++], ['drain-checked',x=>x.leg='R-before-C'],
      ['stop-request',x=>x.seq++], ['ledger-idle',x=>x.ns='NaN'],
    ]) {
      const i = at(event)
      const eventData = JSON.parse(lines[i].slice(prefix.length))
      mutate(eventData)
      assert.throws(()=>check(lines.with(i,prefix+JSON.stringify(eventData)).join('\n')))
    }
    const start = at('mount-request'), ack = at('wire-checked')
    assert.throws(()=>check(lines.toSpliced(ack,1).join('\n')))
    assert.throws(()=>check(lines.toSpliced(ack,0,lines[ack]).join('\n')))
    assert.throws(()=>check(lines.toSpliced(start,2,lines[start+1],lines[start]).join('\n')))
    assert.throws(()=>check(lines.filter(l=>!l.startsWith('E48_C48_COMPILED ')).join('\n')))
  })
}
