import assert from 'node:assert/strict'
import fs from 'node:fs'
import { read, sha } from '../history/files.mjs'
import { replace } from '../reads/overlay.mjs'

const [work,name] = process.argv.slice(2)
assert.match(name,/^k10-perf-\d\d$/)
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src = root+'/k9-perf-01', increment = root+'/k10-run-01', out = root+'/'+name
const candidate = JSON.parse(read(increment+'/receipt.json','8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'))
const proof = JSON.parse(fs.readFileSync(new URL('../equivalence.json',import.meta.url)))
const { 'entry.sh': initialEntry, ...pins } = proof.hashes
assert.equal(initialEntry,'dbfe18390d871e11e41e234e684d6f86c4d0b1836b47ae5f97595e144fbf3679')
const shell = read(src+'/entry.sh','fed5c657f28e08d97213ca6053455bf9cd56d4a92522bd3d5d0b61b524b5cf7e').toString()
const runner = replace(shell,candidate.previous,candidate.rows.sha256)
assert.equal(read(src+'/rows.json',candidate.previous).length,candidate.rows.bytes)
read(increment+'/rows.json',candidate.rows.sha256)
fs.mkdirSync(out,{mode:0o700})
pins['rows.json'] = candidate.rows.sha256
for (const [file,digest] of Object.entries(pins)) {
  const first = (file === 'rows.json'?increment:src)+'/'+file
  read(first,digest)
  fs.linkSync(first,out+'/'+file)
  read(out+'/'+file,digest)
}
fs.writeFileSync(out+'/entry.sh',runner,{mode:0o400,flag:'wx'})
pins['entry.sh'] = sha(read(out+'/entry.sh',sha(runner)))
console.log(JSON.stringify(pins))
