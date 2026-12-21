// Negative controls mutate only in-memory copies, never the private pipe.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { audit } from '../navigation/proxy-audit.mjs'
import { reconcile } from './slots-prepare.mjs'
import { verifySlots } from './slots-audit.mjs'

const [,,work,current,old] = process.argv
const {verified} = JSON.parse(read(fileURLToPath(new URL('k11-slots.json',import.meta.url))))
const raw = read(current,verified.raw)
const summary = await reconcile(work)
const check = bytes => verifySlots(bytes,summary)
assert.deepEqual(check(raw),verified)
assert.throws(()=>audit(raw))
assert.throws(()=>check(read(old)))
const lines = raw.toString().split('\n')
const changes = [
  ['prepared',e=>e.kib--],
  ['prepared',e=>e.summary.add.files++],
  ['prepared',e=>e.summary.save.hash='0'.repeat(64)],
  ['attached',e=>e.tree='not-the-same-build'],
  ['attached',e=>e.committed=true],
  ['attached',e=>e.free=16*2**20],
  ['resumed',e=>e.missingTarget=false],
  ['resumed',e=>e.status=0],
  ['resumed',e=>e.hash='unsigned'],
  ['resumed',e=>e.pins.r=e.pins.c],
  ['resumed',e=>e.secondMove=true],
]
const find = state => {
  const at = lines.findIndex(l=>l.startsWith('E48_SLOT ') && JSON.parse(l.slice(9)).state===state)
  assert(at>=0)
  return at
}
const refuse = list => assert.throws(()=>check(Buffer.from(list.join('\n'))))
for (const [state,alter] of changes) {
  const list = [...lines], index = find(state)
  const entry = JSON.parse(list[index].slice(9))
  alter(entry)
  list[index] = 'E48_SLOT ' + JSON.stringify(entry)
  assert.notEqual(list[index],lines[index])
  refuse(list)
}
const repeated = [...lines], missing = [...lines], wrong = [...lines]
const at = find('resumed')
repeated.splice(at,0,lines[at])
missing.splice(at,1)
wrong.splice(find('attached'),0,...wrong.splice(at,1))
for (const list of [repeated, missing, wrong]) refuse(list)
const source = '/root/tmp/target/backend/dist'
assert(raw.includes(source))
assert.throws(()=>check(Buffer.from(raw.toString().replaceAll(source,'/work/inputs/C'))))
console.log(JSON.stringify({positive:1,rejected:changes.length+6}))
