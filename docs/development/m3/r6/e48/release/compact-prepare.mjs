// Reuse the exact K11L proxy and controller, including controller write gates.
// The isolated copy exports file primitives for the alternate switch driver.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { reconcile, slotInputs } from './slots-prepare.mjs'
import { stageTools } from './stage-tools.mjs'

const driver = 'e48-control-k11.mjs'
const local = name => read(fileURLToPath(new URL(name,import.meta.url)))

export function compactInputs(work) {
  const inputs = slotInputs(work)
  const hashes = Object.fromEntries(Object.entries(inputs).map(([name,bytes])=>[name,sha(bytes)]))
  assert.deepEqual(hashes,JSON.parse(local('k11-slots.json')).tools)
  const chunks = inputs[driver].toString().split('import { prepareSlots } from "./slots.mjs"')
  assert.equal(chunks.length,2)
  inputs[driver] = Buffer.from(chunks.join('import { prepareCompact as prepareSlots } from "./compact-live.mjs"'))
  inputs['slots.mjs'] = Buffer.concat([inputs['slots.mjs'],
    Buffer.from('\nexport {active,root,ledger,sha,id,guard,inspect,move,copy,old,next,delta,undo}\n')])
  for(const name of ['compact.mjs','compact-live.mjs']) inputs[name] = local(name)
  for(const name of [driver,'slots.mjs','compact.mjs','compact-live.mjs'])
    execFileSync(process.execPath,['--input-type=module','--check'],{input:inputs[name]})
  return inputs
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode] = process.argv
  assert.match(batch,/^compact-\d{2}$/)
  const summary = await reconcile(work)
  console.log(JSON.stringify(summary))
  await stageTools(work,space,batch,mode,compactInputs,driver)
}
