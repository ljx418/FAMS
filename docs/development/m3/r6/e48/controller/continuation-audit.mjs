// A refused reconciliation is a durable receipt, not a successful review.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { rollbackIdentity } from '../release/identity.mjs'
import { candidateIdentity } from '../release/candidate-review.mjs'
import { decode } from './verify.mjs'
import { observedLegs } from './observe.mjs'
import { verifyAck } from './ack-audit.mjs'

const rejected = [
  '9c7bd66e163ea22362d421645486a66d3e794463d164488941476f4b4dbb3603',
  'aad26e559c67c792ec2e623d9cca9018895ab24ab848e309f705d4e3728d7d3a',
]

export function inputs(work) {
  const root=work+'/e48/plan-a-host-codex/'
  return ['cont-k11l-36','scope-k11lr-37','scope-k11lr-38'].map(batch=>{
    const dir=root+batch
    assert.equal(fs.realpathSync(dir),dir)
    const files=fs.readdirSync(dir).filter(f=>f.endsWith('.log.pipe'))
    assert.equal(files.length,1)
    return read(dir+'/'+files[0])
  })
}

function timeline(bytes) {
  const order=[], entries=[]
  let committed
  for(const line of bytes.toString().split(/\r?\n/)) {
    if(line.startsWith('E48_LEDGER ')) {
      const event=JSON.parse(line.slice(11))
      entries.push(event)
      order.push(event.point+event.version)
    } else if(line.startsWith('E48_ACK ')) {
      const event=JSON.parse(line.slice(8))
      if(event.point==='committed') committed=event
      order.push(event.point+(event.version||''))
    } else if(line.startsWith('{"phase":')) order.push(JSON.parse(line).phase)
  }
  assert.deepEqual(order,[
    'boot','start-C','h2-ths','committed','after-C-write','appendC','stop-C',
    'start-R','continuedR','readback-R','continuation-R','checkedR','appendR','checkedR',
    'stop-R-start-C','continuedC','checkedC','checkedC','readback-C-same-id',
    'projections-C','h2-alipay','stop-final','stop-trace','controller-stop','e48-cgroup-probe',
  ])
  return {entries,committed}
}

export function verifyContinuation(bytes, profile='K11LR') {
  assert(['K11LR','C48'].includes(profile))
  const spec=profile==='C48'?candidateIdentity():rollbackIdentity()
  const manual=verifyAck(bytes,spec.slots,profile)
  const {entries,committed}=timeline(bytes)
  const [c,old,r,next,first,second]=entries
  const ids=[c.id,c.batch,r.id,r.batch,committed.id,committed.operationId]
  assert.equal(new Set(ids).size,6)
  for(const id of ids) assert.match(id,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
  for(const v of [c.before,c.after,r.after,c.digest,r.digest,c.protectedRows]) assert.match(v,/^[a-f0-9]{64}$/)
  assert.equal(new Set([c.before,c.after,r.after]).size,3)
  assert.equal(r.before,c.after)
  assert.notEqual(r.digest,c.digest)
  assert.equal(c.protectedRows,r.protectedRows)
  const counts=[[0,0,0],[1,3,1],[2,6,2]]
  for(const [i,row] of [c,r].entries()) {
    assert.equal(row.status,'blocked')
    assert.deepEqual(row.prior,counts[i])
    assert.deepEqual(row.counts,counts[i+1])
    assert.equal(row.stable,committed.after)
  }
  const checks=[[old,c,c.after],[next,r,r.after],[first,c,r.after],[second,r,r.after]]
  for(const [event,written,state] of checks) {
    assert.deepEqual(event,{
      point:'checked',version:event.version,id:written.id,batch:written.batch,digest:written.digest,
      state,stable:committed.after,read:200,same:200,reused:true,scopeRejected:true,
      sameReceiptOnMismatch:false,statuses:[403,409,409],codes:['ACCOUNT_MISMATCH','CONFLICT','CONFLICT'],
    })
  }
  const observed = profile==='C48'
    ? observedLegs(bytes,decode(bytes,profile).receipt.lifecycle,manual.inflight) : undefined
  return {profile,R:spec.R.digest,manual,counts,receipts:[c.status,r.status],
    ...(observed ? {observed} : {}),
    checks:checks.map(([event,written])=>({
      reader:event.version,writer:written.version,read:event.read,same:event.same,
      otherChannel:event.statuses[0],changed:event.statuses[1],consumed:event.statuses[2],
    })),syntheticOnly:true,positiveWorkflowAcceptance:false,production:false}
}

export function audit(before,setup,current) {
  assert.deepEqual([sha(before),sha(setup)],rejected)
  for(const failed of [before,setup]) {
    assert.match(failed.toString(),/^Finished with result: exit-code\r?$/m)
    assert.match(failed.toString(),/^Main processes terminated with: code=exited\/status=1\r?$/m)
  }
  const old=timeline(before).entries.filter(e=>e.point==='checked')
  assert.deepEqual(old.map(e=>[e.version,e.statuses[0],e.sameReceiptOnMismatch]),
    [['R',200,true],['R',200,true],['C',403,false],['C',403,false]])
  assert.match(setup.toString(),/ERR_ASSERTION.*\n[\s\S]*scope-install\.mjs:54/)
  assert(!setup.toString().includes('{"phase":"boot"'))
  return {rejected:[{batch:36,raw:rejected[0],otherChannel:old.map(e=>e.statuses[0]),exit:1},
    {batch:37,raw:rejected[1],stage:'rows-before-boot',exit:1}],
    batch:38,...verifyContinuation(current)}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(audit(...inputs(process.argv[2])),null,2))
