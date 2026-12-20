// Passive preparation check. No launch of the installed service or the test matrix.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { k11Identity } from './identity.mjs'

const [work,space] = process.argv.slice(2)
assert.equal(process.argv.length,4)
const run = (tool,...args) => execFileSync(process.execPath,
  [fileURLToPath(new URL(tool,import.meta.url)),work,...args],{maxBuffer:4*1024*1024,timeout:30000})
const proof = (file,hash) => JSON.parse(read(fileURLToPath(new URL(file,import.meta.url)),hash))
const inputs = proof('k11-inputs.json','183a5b8ef0de47ca72ae0a766c443f10f26fbdbcfc985bc688f1f313237f22f1')
const planned = proof('k11-plan.json','c42d813803a8a5a6b0fa11408ff6e3fa10119ab88ff25b5b3c916cbdfb2dc42b')
const identity = k11Identity()
assert.equal(planned.contract.after.rows.sha256,identity.ledger)
assert.equal(planned.contract.layers.C.digest,identity.C)
assert.deepEqual(JSON.parse(run('audit.mjs','--k11')),planned)
const changes = run('audit.mjs','--k11','--changes')
assert.deepEqual([changes.length,sha(changes)],inputs.legs)
assert.deepEqual(JSON.parse(changes).map(x=>sha(JSON.stringify(x))),
  planned.contract.after.legs.map(x=>x.digest))
assert.equal(sha(run('audit.mjs')),'390a308525b9e2be9e797a68c948baf3bfc935540bfa3c72e495701e71add013')
assert.equal(sha(run('audit.mjs','--changes')),'e3c9e004374d244187c5316f78d6726082e51cd62aa03e04a245261d732559ca')
assert.equal(run('matrix.mjs',space,'--verify-q8').toString().trim(),'Q8 scripts matched: 3')
assert.deepEqual(JSON.parse(run('matrix.mjs',space,'--plan-k11')),inputs.matrix)
assert.deepEqual(JSON.parse(run('../controller/prepare.mjs','--plan','K11')),inputs.controller)
const old = JSON.parse(run('../controller/prepare.mjs','--plan','Q8'))
assert.equal(Object.keys(old).length,9)
for (const [file,hash] of Object.entries(old))
  read(work+'/e48/plan-a-integration/controller-03/'+file,hash)
console.log(JSON.stringify({scope:inputs.scope,ledger:identity.ledger,parts:Object.keys(planned.parts).length,
  actions:planned.contract.after.legs.map(x=>x.actions), units:inputs.matrix.units,checkedPrior:true}))
