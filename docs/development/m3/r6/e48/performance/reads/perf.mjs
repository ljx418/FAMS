import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'
import { baseLedger, mountGraph, replace } from './overlay.mjs'

const [work,name] = process.argv.slice(2)
assert.match(name,/^k9-perf-\d\d$/)
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src = root+'/q8perf-01', increment = root+'/k9-run-01'
const out = root+'/'+name
const candidate = JSON.parse(fs.readFileSync(new URL('candidate.json',import.meta.url)))
assert.deepEqual(JSON.parse(fs.readFileSync(increment+'/receipt.json')),candidate)
assert.equal(candidate.previous,baseLedger)
const proof=JSON.parse(fs.readFileSync(new URL('../equivalence.json',import.meta.url)))
const hashes={...proof.hashes,'entry.sh':'dea6ba47aa25f2b43b5c1d2f69f043a2e138c2d0954ca37e27a9e53abe148f9e','rows.json':baseLedger}
const pins={}
fs.mkdirSync(out,{mode:0o700})
for(const [file,digest] of Object.entries(hashes)){
  const data = read(src+'/'+file,digest)
  if (file==='entry.sh') {
    const runner = replace(replace(mountGraph(data.toString()),baseLedger,candidate.rows.sha256),
      String(fs.statSync(src+'/rows.json').size),String(candidate.rows.bytes))
    fs.writeFileSync(out+'/'+file,runner,{flag:'wx',mode:0o400})
    pins[file]=sha(runner)
  } else {
    const ledger = file==='rows.json'
    fs.linkSync((ledger?increment:src)+'/'+file,out+'/'+file)
    pins[file]=ledger?candidate.rows.sha256:digest
  }
  read(out+'/'+file,pins[file])
}
console.log(JSON.stringify(pins))
