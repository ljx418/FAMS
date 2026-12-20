import assert from 'node:assert/strict'
import fs from 'node:fs'
import {test} from 'node:test'
import {checkExit, checkFiles, installed} from './installed.mjs'

const json = name => JSON.parse(fs.readFileSync(new URL(name, import.meta.url)))
const {ok, contract, layers, checks, source} = json('evidence.json')
const next = json('k11-plan.json').contract
const report = {scope:'E48-isolated-files-only', ok, contract, layers, checks, source}
const step = {fileCheck:true, rows:contract.rows.sha256, checks}
const q8 = {after:contract, layers:{...next.layers,C:{digest:layers.C.backend}},
  source:Object.fromEntries(Object.entries(source).map(([k,v])=>[k,[null,v]]))}

test('old file counts are valid only for the original release', () => {
  assert.deepEqual(checkFiles(report,step,q8),checks)
  assert.throws(()=>checkFiles(report,step,next),/installed ledger or legs/)
  const counts = next.after.legs.map(leg=>next.after.trees[leg.to]+leg.retain)
  assert.deepEqual(counts,[2148,2804,2148])
  assert.throws(()=>checkFiles({...report,contract:next.after},step,next),assert.AssertionError)
})

for (const [name,alter] of [
  ['incomplete source', r=>{delete r.source[Object.keys(source)[0]]}],
  ['wrong rollback layer', r=>{r.layers.R.backend=r.layers.N.backend}],
  ['lost retained file', r=>{r.checks[2].verified--}],
  ['skipped corruption test', r=>{r.checks[1].refusedCorruption=false}],
  ['mismatched step log', (_,s)=>{s.rows=next.after.rows.sha256}],
  ['missing preimage evidence', r=>{delete r.contract.legs[0].digest}]
]) test('reject '+name,()=>{
  const [r,s] = [structuredClone(report),structuredClone(step)]
  alter(r,s)
  assert.throws(()=>checkFiles(r,s,q8),assert.AssertionError)
})

test('require the complete terminal result, zero swap and bounded peak', () => {
  const status = 'Result=success\nExecMainCode=0\nExecMainStatus=0\nActiveState=inactive\n'
  const tail = ['C_UNIT_MEMORY_PEAK_BYTES=1948315648','Finished with result: success',
    'Main processes terminated with: code=exited/status=0','Service runtime: 27.361s',
    'CPU time consumed: 29.623s','Memory peak: 1.8G','Memory swap peak: 0B',''].join('\n')
  assert.equal(checkExit(tail,status),1948315648)
  for(const bad of [tail.replace('1948315648','4294967297'),tail.replace('0B','1B'),
    tail.replace('status=0','status=1'),tail+tail,tail.slice(0,80)])
    assert.throws(()=>checkExit(bad,status),assert.AssertionError)
  for(const bad of [status.replace('inactive','active'),status.replace('Status=0','Status=1'),''])
    assert.throws(()=>checkExit(tail,bad),assert.AssertionError)
})

test('unknown candidate or occupied legacy batch cannot select arbitrary receipts',()=>{
  for (const [target,batch] of [['K12','11'],['K11','../01'],['Q8','11']])
    assert.throws(()=>installed('/','/',target,batch),assert.AssertionError)
})
