import assert from 'node:assert/strict'
import test from 'node:test'
import { compact, inventory, phase, resumeAt } from './compact.mjs'

const item = (sha256,bytes=5000) => ({sha256,bytes})
const base = 'backend/dist/'
const replace = base+'changed.js', extra = base+'extra.js', same = base+'large.js', tiny = base+'tiny.js'
const kept = 'frontend/dist/assets/kept.js', copied = 'frontend/dist/assets/late.js'
const N = {[replace]:item('before'),[same]:item('large'),[tiny]:item('small',2),[kept]:item('keep',10)}
const C = {...N,[replace]:item('current'),[copied]:item('new')}
const add = {[replace]:item('after'),[extra]:item('extra'),[copied]:C[copied]}
const R = {...N,...add}
const plan = {N,C,R,add,save:{[replace]:N[replace]}}
const {trees,moves,budget} = compact(plan)
const pins = {base:'2:1',next:'2:2',delta:'2:3',undo:'2:4'}
const busy = {...pins,active:null}
const active = key => ({...pins,[key]:null,active:pins[key]})
function apply(files,move) {
  assert.equal(files.get(move.from).sha,move.sha)
  assert(!files.has(move.to))
  files.set(move.to,files.get(move.from))
  files.delete(move.from)
}
function initial(){
  let ino=0
  return new Map(Object.entries(trees).flatMap(([tag,tree])=>Object.entries(tree)
    .map(([p,m])=>[tag+'/'+p,{sha:m.sha256,ino:++ino}])))
}

test('keep small duplicates and do not include old UI or late clients twice',()=>{
  assert.deepEqual(budget,{kib:60,consolidated:2,retained:1,moves:[2,6,3]})
  assert.deepEqual(Object.keys(trees.next).sort(),[replace,tiny,copied].sort())
  assert.throws(()=>compact({...plan,C:{...C,[copied]:item('wrong')}}))
  assert.throws(()=>compact({...plan,save:{}}))
})

test('every prefix, including between saving and replacing one file, is resumable',()=>{
  const files = initial()
  for (const [i,list] of moves.entries()){
    const preimage = inventory(files)
    const from = i===1?'next':'base', to = i===1?'base':'next'
    const check = actual => phase(i+1,pins,actual,list,files,preimage)
    assert.equal(check(active(from)).offset,0)
    assert.throws(()=>check(active(to)))
    for (const [j,m] of list.entries()) {
      assert.equal(check(busy).offset,j)
      apply(files,m)
      assert.throws(()=>check(active(from)))
    }
    assert.equal(check(busy).offset,list.length)
    assert.equal(check(active(to)).offset,list.length)
    const material = [...files].filter(([p])=>p.startsWith(to+'/'))
    const wanted = i===1?R:C
    assert.equal(material.length,Object.keys(wanted).length)
    for (const [p,v] of material) assert.equal(wanted[p.slice(to.length+1)].sha256,v.sha)
  }
  assert.equal(files.get('undo/'+replace).sha,'before')
})

test('partial or ambiguous data, relocated roots, aliases and inode substitutions hold',()=>{
  const files=initial(), list=moves[0], hash=inventory(files)
  const first = list[0]
  const change = action => {
    const f=new Map(files)
    action(f)
    assert.throws(()=>resumeAt(list,f,hash))
  }
  change(f=>apply(f,list[1]))
  change(f=>f.delete(first.from))
  change(f=>f.set(first.to,f.get(first.from)))
  change(f=>f.set('base/'+tiny,{...f.get('base/'+tiny),ino:1000}))
  change(f=>f.set(first.from,{sha:'changed',ino:1}))
  change(f=>f.set('injected',f.get(first.from)))
  for(const diff of [{active:'2:8'},{undo:null},{base:'2:2'},{next:'3:2'},{active:pins.base}])
    assert.throws(()=>phase(1,pins,{...busy,...diff},list,files,hash))
  for(const diff of [{next:pins.base},{undo:'3:4'}])
    assert.throws(()=>phase(1,{...pins,...diff},busy,list,files,hash))
})
