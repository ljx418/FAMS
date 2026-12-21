// Tamper only with memory copies. The hash-bound original is kept intact.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { audit } from '../navigation/proxy-audit.mjs'
import { reconcile } from './slots-prepare.mjs'
import { verifyCompact } from './compact-audit.mjs'

const [,,work,current,prior] = process.argv
const {verified} = JSON.parse(read(fileURLToPath(new URL('k11-compact.json',import.meta.url))))
const raw = read(current,verified.raw)
const summary = await reconcile(work)
const check = bytes => verifyCompact(bytes,summary)
assert.deepEqual(check(raw),verified)
assert.throws(()=>audit(raw))
assert.throws(()=>audit(raw,'slots'))
assert.throws(()=>check(read(prior)))
const lines=raw.toString().split('\n')
const tag='E48_COMPACT '
const entries=lines.flatMap((l,i)=>l.startsWith(tag)?[i]:[])
const reject = copy => assert.throws(()=>check(Buffer.from(copy.join('\n'))))
const changes=[
  [0,e=>e.budget.kib--], [0,e=>e.ledger='other'], [1,e=>e.checked[2]--],
  [2,e=>e.tree='other'], [2,e=>e.free=16*2**20], [2,e=>e.allocation.database=0],
  [3,e=>e.again.moved=1], [3,e=>e.resume.offset=5], [4,e=>e.committed=true],
  [5,e=>e.cursor--], [5,e=>e.status=0], [5,e=>e.ticket='old'],
  [6,e=>e.resume.pid=e.again.pid], [6,e=>e.resume.side='next'], [6,e=>e.resume.moved=655],
  [7,e=>e.committed=false], [8,e=>e.again.ticket='different'],
  [9,e=>e.allocation.journal=0], [9,e=>e.allocation.logs=2**18],
]
for(const [n,alter] of changes) {
  const copy=[...lines], i=entries[n]
  const event=JSON.parse(lines[i].slice(tag.length))
  alter(event)
  copy[i]=tag+JSON.stringify(event)
  assert.notEqual(copy[i],lines[i])
  reject(copy)
}
for (const change of [
  copy=>copy.splice(entries[5],1),
  copy=>copy.splice(entries[5],0,lines[entries[5]]),
  copy=>copy.splice(entries[3],0,...copy.splice(entries[6],1)),
  copy=>copy.push('E48_SLOT {}'),
]) {
  const copy=[...lines]
  change(copy)
  reject(copy)
}
console.log(JSON.stringify({positive:1,rejected:changes.length+7}))
