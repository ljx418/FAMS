import assert from 'node:assert/strict'
import fs from 'node:fs'
import { read, sha } from '../history/files.mjs'
import { replace } from '../reads/overlay.mjs'

const [work,name] = process.argv.slice(2)
assert.match(name,/^k1[01]-perf-\d\d$/)
const k11 = name.startsWith('k11-')
const root = work+'/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const src = root+'/k9-perf-01', increment = root+(k11?'/k11-run-01':'/k10-run-01'), out = root+'/'+name
const candidate = JSON.parse(read(increment+'/receipt.json',k11
  ? '4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228'
  : '8bd302de9f6b7313e551ffaf3cd395d69e41024a98164d0913624f5ccd3779f1'))
const proof = JSON.parse(fs.readFileSync(new URL('../equivalence.json',import.meta.url)))
const { 'entry.sh': initialEntry, ...pins } = proof.hashes
assert.equal(initialEntry,'dbfe18390d871e11e41e234e684d6f86c4d0b1836b47ae5f97595e144fbf3679')
const shell = read(src+'/entry.sh','fed5c657f28e08d97213ca6053455bf9cd56d4a92522bd3d5d0b61b524b5cf7e').toString()
const initialRows = '57be8f241ec454f01ae7462842f5ae150bacd86f58f43b7932e290f60a3cd211'
assert.equal(candidate.previous,k11?'211ffa95b790c4d031fc8607a345fda056ee889a486456f7a8de808544b25b6e':initialRows)
const runner = replace(shell,initialRows,candidate.rows.sha256)
assert.equal(read(src+'/rows.json',initialRows).length,candidate.rows.bytes)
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
