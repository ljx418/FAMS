import assert from 'node:assert/strict'
import test from 'node:test'
import { classify,layout,prepareSlots } from './slots.mjs'
import { sha } from '../integration/plan.mjs'

const code = 'backend/dist/resume.js'
const prev = 'frontend/dist/assets/old.js'
const curr = 'frontend/dist/assets/new.js'
const meta = c => ({bytes:Buffer.byteLength(c),sha256:sha(c)})
const rows = [
  {path:code,N:meta('n'),C:meta('c'),R:meta('r')},
  {path:prev,N:meta('previous'),R:meta('previous')},
  {path:curr,C:meta('candidate')},
  {path:'backend/dist/reader.js',N:meta('both'),R:meta('both')},
  {path:'backend/dist/check.js',R:meta('extra')},
]
const steps = (_,from) => ({retain:[from === 'N' ? prev : curr]})

test('one copy for a shared N/R path, preserve replacement and client assets',()=>{
  const {N,C,R,add,save,summary:s} = layout(rows,steps)
  assert.equal(C[prev],N[prev])
  assert.equal(R[curr],C[curr])
  assert.deepEqual(Object.keys(add).sort(),['backend/dist/check.js',code,curr])
  assert.deepEqual(Object.keys(save),[code])
  assert.equal(save[code],N[code])
  assert.equal(s.N.kib4+s.add.kib4,s.R.kib4+s.save.kib4)
  assert.notEqual(s.C.hash,s.R.hash)
})

test('reject missing originals, unsafe paths, ambiguous aliases and non-asset retention',()=>{
  for(const path of [code.toUpperCase(), 'backend/dist/../x', 'backend/dist//x',
      'backend/dist/Resume.js','scripts/a.sh','/tmp/other','frontend/dist/./x'])
    assert.throws(()=>layout([...rows,{path,R:meta('x')}],steps))
  assert.throws(()=>layout([{...rows[0],R:null},...rows.slice(1)], steps), /N path/)
  assert.throws(()=>layout([...rows,{path:'frontend/dist/index.html',R:meta('x')}],steps))
  for (const retain of [[code],[prev,prev],['frontend/dist/assets/lost.js']])
    assert.throws(()=>layout(rows,()=>({retain})))
})

test('only three of all directory identity combinations are admissible',()=>{
  const pins = {c:'21:321',r:'21:644'}
  const possible = [null,pins.c,pins.r,'21:999','22:321']
  let accepted = []
  for (const target of possible) for (const candidate of possible) for (const base of possible) {
    const state = {target,candidate,base}
    let phase
    try { phase = classify(pins,state) } catch { continue }
    accepted.push([phase,state])
  }
  assert.deepEqual(accepted, [
    ['interrupted',{target:null,candidate:pins.c,base:pins.r}],
    ['before',{target:pins.c,candidate:null,base:pins.r}],
    ['complete',{target:pins.r,candidate:pins.c,base:null}],
  ])
  for(const r of [pins.c,null,'bad','22:644'])
    assert.throws(()=>classify({...pins,r},{target:pins.c,candidate:null,base:r}))
})

test('cannot construct slots from the host checkout',()=>{
  assert.throws(()=>prepareSlots(steps),assert.AssertionError)
})
