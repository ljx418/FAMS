import assert from 'node:assert/strict'
import test from 'node:test'
import {compare} from './compare.mjs'
import {steps} from './steps.mjs'
const a={sha256:'a'.repeat(64),bytes:1}, b={sha256:'b'.repeat(64),bytes:2}
const index='frontend/dist/index.html', file='backend/dist/index.js'
const old='frontend/dist/assets/old.js', fresh='frontend/dist/assets/new.js'
function fixture(){
  const N=new Map([[index,a],[file,a],[old,a]])
  return {N,C:new Map([[index,b],[file,b],[fresh,b]]),R:new Map(N)}
}
test('install new assets before index, retain older cached assets',()=>{
  const rows=compare(fixture())
  for(const [from,to,keep,install] of [['N','C',old,fresh],['C','R',fresh,old],['R','C',old,fresh]]){
    const plan=steps(rows,from,to)
    assert.deepEqual(plan.retain,[keep])
    assert.deepEqual(plan.actions.map(o=>o.path),[file,install,index])
  }
  assert.throws(()=>steps(rows,'N','R'))
})
test('same-name change and incomplete site refuse',()=>{
  const t=fixture()
  t.C.set(old,b)
  assert.throws(()=>steps(compare(t),'N','C'),/assets/)
  t.C.delete(index)
  assert.throws(()=>steps(compare(t),'N','C'),/index/)
})
test('cross-tree aliases, unsafe names and non-hashes fail',()=>{
  for(const name of ['../x','frontend/dist/../x','backend/dist/NUL.js','backend/dist/a:b',
    'backend/dist/index.js/y','backend/dist/INDEX.JS','backend/dist/dir/b','other/dist/a']){
    const t=fixture()
    t.N.set('backend/dist/Dir/a',a)
    t.C.set(name,a)
    assert.throws(()=>compare(t))
  }
  const t=fixture()
  t.C.set(file,{bytes:1,sha256:'bad'})
  assert.throws(()=>compare(t))
})
