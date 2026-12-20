// Rebuild the three exact Q8 legs from the private ledger; do not open a database or run product code.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan, read, sha, pin } from '../integration/plan.mjs'
import { execFileSync } from 'node:child_process'

const [work,...flags] = process.argv.slice(2)
assert(flags.every(f=>['--changes','--k11'].includes(f)) && new Set(flags).size===flags.length)
const changesOnly = flags.includes('--changes')
assert.equal(fs.realpathSync(work),work)
assert.match(path.basename(work),/^r2-replay\.[A-Za-z0-9]{8}$/)
const here = fileURLToPath(new URL('.',import.meta.url))
const root = work+'/e48/plan-a-integration'
const packed = root+'/pack-01'
const installed = root+'/q8install-01'
const json = (file,hash) => JSON.parse(read(file,hash))
const before = json(path.resolve(here,'../integration/evidence.json'),
  '42d1bf8c7cf53dcf9ea366da466a25131ae168ebe9237b312f3b869369a31db4')
const q8 = json(path.resolve(here,'../performance/history/candidate.json'),
  '20cb021cc55c03cecf079cef6130148e904850aeda7f2058388059d34dd7c2d3')
const contract = json(packed+'/contract.json','87044ed762049d707bb778bfe9181df92b3bea09557a2cec3d2147eae15a11f2')
const receipts = {}
for (const item of before.install.receipts) {
  const hash = item.file === 'integrated' ? 'ce60513a05d5307b9de4096a3064d2b6e71590c5e387d4a90db6e422caabf53f' : item.sha256
  assert.equal(json(installed+'/'+item.file+'.json',hash).ok,true)
  receipts[item.file] = hash
}
assert.equal(Object.keys(receipts).length,7)
const report = json(installed+'/integrated.json',receipts.integrated)
const bundle = json(work+'/d47/bundle/manifest/bundle.json',
  'c6d10f55266291643b98449eca1fcc372a932461897830c1f6bc842b13acc4c6')
const verification = json(installed+'/ledger-acceptance.json',receipts['ledger-acceptance'])
const { install, negatives } = verification
assert.deepEqual([install.bundleDigest,install.archives,install.payloadBytes,install.entries,install.escaping],
  [bundle.bundleDigest,bundle.components.length,bundle.totalBytes,bundle.totalEntries,0])
assert.equal(new Set(bundle.components.map(c => c.archive)).size,23)
assert.equal(negatives.failed,0)
assert.equal(negatives.rootIntact,true)
const owner = json(installed+'/owner-audit.json',receipts['owner-audit'])
assert.deepEqual(owner.offenders,[])

const rows = json(root+'/history-01/rows.json',q8.rows.sha256)
const oldRows = json(root+'/runner-02/rows.json',q8.previous)
assert.equal(rows.length,oldRows.length)
const changes = []
for (const [i,row] of rows.entries()) {
  const old = oldRows[i]
  assert.equal(row.path,old.path)
  assert.deepEqual(row.N,old.N)
  assert.deepEqual(row.R,old.R)
  if (row.C?.sha256 !== old.C?.sha256)
    changes.push({ name:row.path.slice('backend/dist/'.length),from:old.C,to:row.C })
}
assert.deepEqual(changes,q8.changes)
assert.deepEqual(report.checks,before.summary.checks)
assert.deepEqual(report.source,Object.fromEntries(Object.entries(contract.source).map(([k,v])=>[k,v[1]])))
for (const role of ['N','C','R']) {
  assert.equal(report.layers[role].backend,q8.layers[role].digest)
  assert.equal(report.layers[role].frontend,before.summary.layers[role].frontend)
}
const trees = Object.fromEntries(['N','C','R'].map(role => [role,new Map(
  rows.filter(r=>r[role]).map(r=>[r.path,r[role]]))]))
const actual = await plan(work+'/d47/final/C/backend/tests/retire19/frontend',trees)
assert.deepEqual(actual.summary,contract.after)
assert.deepEqual(actual.summary,report.contract)
assert.deepEqual(actual.rows,rows)
const step = json(installed+'/stage-q8-install.log')
assert.deepEqual(step,{ fileCheck:true,rows:q8.rows.sha256,checks:report.checks })

const tools = {}
for (const [key, hash] of Object.entries({
  'install.mjs':'da99754a31ac6dbf8989f0111a1a75ef291761266119735070e809205d8c5e0a',
  'plan.mjs':'d8289b990c9bc79a8e3a5b350b4e8875979594a848113a6c2efcf7120cf650f4',
  'e48-v4-ledger-isolate.sh':'3f644f1ed36b706bd1eb098445e311a8eda2b1c36430d40b53e6373a791d4385',
  ...Object.fromEntries(Object.entries(contract.replacement).map(([key,v])=>[key,v.to.sha256])),
  'backend/src/services/runtime/serverAdmission.ts':report.source['backend/src/services/runtime/serverAdmission.ts'],
})) tools[key] = sha(read(packed+'/'+key,hash))

const record = {
  scope:'Q8 isolated files, not service or deployment approval', bundle:bundle.bundleDigest,
  parts:bundle.components.map(({archive,sha256,bytes,entries})=>({archive,sha256,bytes,entries})),
  owner:owner.counts, receipts, tools, ...report,
}
if (flags.includes('--k11')) {
  const { derive, buildParts } = await import('./k11.mjs')
  const next = await derive(work,q8,rows,contract)
  const pieces = buildParts(root,next.contract)
  for (const name of ['install.mjs','plan.mjs'])
    execFileSync(process.execPath,['--input-type=module','--check'],{input:pieces.get(name)})
  execFileSync('/bin/bash',['-n'],{input:pieces.get('e48-v4-ledger-isolate.sh'),env:{}})
  const parts = Object.fromEntries([...pieces].map(([name,data])=>[name,pin(data)]))
  console.log(JSON.stringify(changesOnly ? next.legs : {
    scope:'K11 offline file plan only; Q8 install receipts do not transfer',
    base:q8.rows.sha256, trail:next.trail, contract:next.contract, parts
  },null,2))
} else console.log(JSON.stringify(changesOnly ? actual.legs : record,null,2))
