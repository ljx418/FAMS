import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { reconcile } from '../release/slots-prepare.mjs'
import { verifyInflight } from './inflight-audit.mjs'

const [,,work,current,old]=process.argv
const fixed=JSON.parse(read(fileURLToPath(new URL('k11-inflight.json',import.meta.url))))
const summary=await reconcile(work)
const verify=bytes=>verifyInflight(bytes,summary)
const raw=read(current,fixed.verified.raw)
assert.deepEqual(verify(raw),fixed.verified)
assert.throws(()=>verify(read(old)))
const lines=raw.toString().split('\n')
const tag='E48_DRAIN '
const indices=lines.flatMap((line,i)=>line.startsWith(tag)?[i]:[])
const reject=list=>assert.throws(()=>verify(Buffer.from(list.join('\n'))))
const changes=[
  [0,e=>e.writer=true],[0,e=>e.status=202],[0,e=>e.conflict='none'],
  [1,e=>e.commandId='new'],[1,e=>e.status=409],[2,e=>e.paddingBytes=1],
  [3,e=>e.listening=false],[3,e=>e.read=2**30],[3,e=>e.sameOwner=false],
  [4,e=>e.listening=true],[4,e=>e.server.state='TIME_WAIT'],[4,e=>e.server.tx=0],
  [4,e=>e.client.inode+='1'],[4,e=>e.destroyed=true],[4,e=>e.sameOwner=false],
  [5,e=>e.pending--],[5,e=>e.bytes=100],[5,e=>e.review='old'],[5,e=>e.denied=200],
  [6,e=>e.unchanged=false],[6,e=>e.pid++],[6,e=>e.commandId='previous'],
]
for (const [n,edit] of changes) {
  const copy=[...lines],i=indices[n]
  const entry=JSON.parse(copy[i].slice(tag.length))
  edit(entry)
  copy[i]=tag+JSON.stringify(entry)
  assert.notEqual(copy[i],lines[i])
  reject(copy)
}
const missing=[...lines],swapped=[...lines]
missing.splice(indices[4],1)
swapped.splice(indices[3],0,...swapped.splice(indices[5],1))
reject(missing)
reject(swapped)
console.log(JSON.stringify({positive:1,rejected:changes.length+3}))
