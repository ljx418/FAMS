import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { verifyAck } from './ack-audit.mjs'

const [,,work,current,prior]=process.argv
const {verified}=JSON.parse(read(fileURLToPath(new URL('k11-ack.json',import.meta.url))))
const summary=await reconcile(work)
const verify=bytes=>verifyAck(bytes,summary)
const raw=read(current,verified.inflight.raw)
assert.deepEqual(verify(raw),verified)
assert.throws(()=>verify(read(prior)))
const lines=raw.toString().split('\n')
const tag='E48_ACK '
const indices=lines.flatMap((line,i)=>line.startsWith(tag)?[i]:[])
const reject=list=>assert.throws(()=>verify(Buffer.from(list.join('\n'))))
const changes=[
  [0,e=>e.id='old'],[0,e=>e.key='unrelated'],[0,e=>e.operationId='missing'],
  [0,e=>e.consumed=true],[0,e=>e.before=e.after],[0,e=>e.after='0'.repeat(64)],
  [1,e=>e.version='N'],[1,e=>e.legacy.pop()],[1,e=>e.conflict.status=200],
  [1,e=>e.id='unknown'],[1,e=>e.calls.reverse()],[1,e=>e.unchanged='changed'],
  [2,e=>e.key='other'],[2,e=>e.conflict.blocked=false],[2,e=>e.conflict.reused=true],
  [2,e=>e.legacy[4][2]=200],[2,e=>e.calls[1][2]=201],[2,e=>e.calls.pop()],
]
for (const [n,edit] of changes) {
  const list=[...lines],i=indices[n],entry=JSON.parse(lines[i].slice(tag.length))
  edit(entry)
  list[i]=tag+JSON.stringify(entry)
  assert.notEqual(list[i],lines[i])
  reject(list)
}
const marker='E48_K11L_CONTROL '
const i=lines.findIndex(line=>line.startsWith(marker))
assert(i>0)
for (const table of ['operations','runs']) {
  const list=[...lines],entry=JSON.parse(lines[i].slice(marker.length))
  const first=JSON.parse(lines[indices[0]].slice(tag.length))
  const rows=entry.independentReadback[table]
  rows.push(rows.find(row=>row.id===first.id || row.id===first.operationId))
  list[i]=marker+JSON.stringify(entry)
  reject(list)
}
console.log(JSON.stringify({positive:1,rejected:changes.length+3}))
