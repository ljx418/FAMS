// Verify worker recovery against the controller write and the proxy's offline
// windows, not a second run. Samples bound observed use, not a volume peak.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read } from '../integration/plan.mjs'
import { audit as proxy } from '../navigation/proxy-audit.mjs'
import { decode } from '../controller/verify.mjs'
import { k11Identity, rollbackIdentity } from './identity.mjs'
import { candidateIdentity } from './candidate-review.mjs'
import { reconcile } from './slots-prepare.mjs'

export function verifyCompact(bytes,summary,target='K11L') {
  const preview = proxy(bytes,'compact',target)
  const {receipt} = decode(bytes,target)
  const states = [], events = []
  for (const line of bytes.toString().split(/\r?\n/)) {
    if (line.startsWith('E48_COMPACT ')) {
      const e = JSON.parse(line.slice('E48_COMPACT '.length))
      events.push(e)
      states.push(e.point+(e.role||''))
    } else if (line.startsWith('{"phase":')) states.push(JSON.parse(line).phase)
    else if (line.startsWith('E48_PROXY ')) states.push(JSON.parse(line.slice(10)).state)
  }
  assert.deepEqual(states,[
    'prepared','classifier','boot','attachedN','online','offline','resumed','attachedC',
    'start-C','h2-ths','after-C-write','online','stop-C','offline','interrupted',
    'resumed','attachedR','start-R','readback-R','continuation-R','online','offline',
    'resumed','attachedC','stop-R-start-C','readback-C-same-id','projections-C','h2-alipay',
    'online','stop-final','offline','closed','stop-trace','controller-stop','e48-cgroup-probe',
  ])
  const [begin,controls,n,start,c,crash,rollback,r,restore,end] = events
  const {ledger,before,budget} = begin
  if(target==='K11LR' || target==='C48') {
    const spec=target==='C48' ? candidateIdentity() : rollbackIdentity()
    assert.deepEqual(summary,spec.slots)
    assert.equal(ledger,spec.contract.rows.sha256)
    assert.deepEqual(budget,spec.budget)
  } else {
    assert.equal(ledger,k11Identity().ledger)
    assert.deepEqual(budget,{kib:61972,consolidated:580,retained:43,moves:[580,655,623]})
  }
  assert.deepEqual(controls.checked,budget.moves.map(m=>m+1))
  assert(before>=112*2**20 && before<=256*2**20)
  assert.equal(before-begin.free,budget.kib*1024)
  const usage = events.map(({free,allocation})=>{
    assert(Number.isSafeInteger(free) && free>16*2**20)
    assert.deepEqual(Object.keys(allocation).sort(),['backup','config','control','database','journal','logs'])
    const values = Object.values(allocation)
    assert(values.every(v=>Number.isSafeInteger(v) && v>=0 && v%4===0))
    const kib = (before-free)/1024
    assert(kib>=budget.kib+values.reduce((n,v)=>n+v,0))
    return kib
  })
  for (const [round,entry] of [n,c,r,end].entries()) {
    const role = 'NCRC'[round]
    assert.equal(entry.round,round)
    assert.equal(entry.committed,round>=2)
    assert.equal(entry.tree,summary[role].hash)
    assert.equal(entry.allocation.journal,round*4)
    assert(entry.allocation.database>0 && entry.allocation.backup>0)
    assert.equal(receipt.lifecycle[2*round].loaded.mountSource,'/root/tmp/target/backend/dist')
  }
  assert.equal(crash.status,74)
  assert.equal(crash.cursor,Math.floor(budget.moves[1]/2))
  assert.equal(crash.ticket,rollback.resume.ticket)
  const pids = [crash.pid], tickets = new Set()
  const transitions = [start,rollback,restore].map(({resume,again},i)=>{
    const stage=i+1, count=budget.moves[i], offset=i===1?crash.cursor:0
    const {ticket} = resume
    assert.match(ticket,/^[a-f0-9]{64}$/)
    tickets.add(ticket)
    pids.push(resume.pid,again.pid)
    assert.deepEqual(resume,{stage,offset,moved:count-offset,side:i===1?null:'base',pid:resume.pid,ticket})
    assert.deepEqual(again,{stage,offset:count,moved:0,side:i===1?'base':'next',pid:again.pid,ticket})
    return {stage,offset,moved:resume.moved,repeated:again.moved}
  })
  assert.equal(tickets.size,3)
  assert.equal(new Set(pids).size,7)
  assert(pids.every(pid=>Number.isSafeInteger(pid) && pid>1 && pid!==receipt.controller.pid &&
    !receipt.lifecycle.some(entry=>entry.pid===pid)))
  return {...preview,ledger,budget,checked:controls.checked,transitions,
    interruptedExit:crash.status,sampleDeltaKiB:usage,lastAllocationKiB:end.allocation,
    volume:'private tmpfs',windowsMeasured:false,powerLossTested:false,production:false}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe] = process.argv
  console.log(JSON.stringify(verifyCompact(read(pipe),await reconcile(work)),null,2))
}
