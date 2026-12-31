import test from 'node:test'
import assert from 'node:assert/strict'
import { imageRange } from './maintenance-images.mjs'

const entry={path:'frontend/dist/index.html'}
const files=Array.from({length:23},(_,i)=>({path:'backend/dist/f'+i}))
const tick=()=>new Promise(done=>setImmediate(done))

test('entry barrier, inverse handoff, empty and one-row prefixes',async ()=>{
  for(const rows of [[...files,entry],[entry,...files],[],[entry]]) {
    let busy=0,peak=0
    const result=[]
    await imageRange(rows,0,rows.length,async i=>{
      if(rows[i]===entry) assert.equal(busy,0)
      peak=Math.max(peak,++busy)
      await tick()
      result.push(i)
      busy--
    })
    assert.equal(busy,0)
    assert(peak<=6)
    if(rows.length>1) assert(peak>1)
    assert.equal(result.indexOf(rows.indexOf(entry)),rows.indexOf(entry))
    assert.deepEqual(result.sort((a,b)=>a-b),rows.map((_,i)=>i))
  }
})

test('a failure drains outstanding moves, withholds the entry page and rejects aliases before moving',async ()=>{
  const rows=[...files,entry]
  const calls=[]
  let outstanding=0
  await assert.rejects(imageRange(rows,0,rows.length,async i=>{
    calls.push(i)
    if(i===2) throw Error('move')
    outstanding++; await tick(); outstanding--
  }),/move/)
  assert.equal(outstanding,0)
  assert(calls.length<=6 && !calls.includes(rows.length-1))
  for(const bad of [[files[0],{path:files[0].path.toUpperCase()}],[files[0],entry,files[1]]]) {
    await assert.rejects(imageRange(bad,0,bad.length,()=>assert.fail()),/IMAGE_(ALIAS|ENTRY_ORDER)/)
  }
})

test('an interrupted prefix stays disjoint from its continuation',async ()=>{
  const rows=[...files,entry],mid=12
  const seen=new Set()
  const apply=i=>{ assert(!seen.has(i)); seen.add(i) }
  await imageRange(rows,0,mid,apply)
  assert.equal(seen.size,mid)
  assert([...seen].every(i=>i<mid))
  await imageRange(rows,mid,rows.length,apply)
  assert.equal(seen.size,rows.length)
})
