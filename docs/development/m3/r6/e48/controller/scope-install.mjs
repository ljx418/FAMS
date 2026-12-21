// This script can replace one route only inside a private, disposable mount.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const tools='/tmp/scope-tools'
const app='/tmp/e48/rollback/N/backend/dist'
const pin=b=>({sha256:createHash('sha256').update(b).digest('hex'),bytes:b.length})
const read=p=>{
  assert.equal(fs.realpathSync(p),p)
  const st=fs.lstatSync(p)
  assert(st.isFile() && st.nlink===1)
  return fs.readFileSync(p)
}
assert.equal(fileURLToPath(import.meta.url),tools+'/scope-install.mjs')
assert.equal(fs.statfsSync('/tmp').type,0x01021994)
assert.equal(process.getuid(),0)
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()),['lo'])
const contract=JSON.parse(read(tools+'/scope-contract.json'))
const [,,mode,old]=process.argv
const dist=fs.statSync('/tmp').dev
if(mode==='route') {
  assert.equal(old,undefined)
  const route=app+'/routes/tradeLedger.js'
  assert.equal(fs.statSync(route).dev,dist)
  assert.equal(contract.route,'backend/dist/routes/tradeLedger.js')
  assert.deepEqual(pin(read(route)),contract.preimage)
  const bytes=read(tools+'/rollback-route.mjs')
  assert.deepEqual(pin(bytes),contract.postimage)
  const temp=route+'.next'
  fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o400})
  assert.deepEqual(read(temp),bytes)
  assert.deepEqual(pin(read(route)),contract.preimage)
  fs.renameSync(temp,route)
  assert.deepEqual(read(route),bytes)
} else {
  assert.equal(mode,'rows')
  const file='/tmp/root/work/C/backend/tests/retire19/rows.json'
  const dir=file.slice(0,file.lastIndexOf('/'))
  assert.equal(fs.realpathSync(dir),dir)
  assert.equal(fs.statSync(dir).dev,dist)
  const parent=fs.readFileSync(old)
  assert.equal(pin(parent).sha256,contract.ledgerBefore)
  const rows=JSON.parse(parent)
  const targets=rows.filter(row=>row.path===contract.route)
  assert.equal(targets.length,1)
  assert.deepEqual(targets[0].R,contract.preimage)
  targets[0].R=contract.postimage
  const bytes=Buffer.from(JSON.stringify(rows))
  assert.deepEqual(pin(bytes),contract.contract.rows)
  assert.equal(fs.statSync(file).dev,dist)
  const prior=read(file)
  // The TEST overlay already replaced the base test directory's rows.
  assert.deepEqual(prior,parent)
  fs.writeFileSync(file+'.next',bytes,{flag:'wx',mode:0o400})
  assert.deepEqual(read(file+'.next'),bytes)
  assert.deepEqual(read(file),prior)
  fs.renameSync(file+'.next',file)
  assert.deepEqual(read(file),bytes)
}
