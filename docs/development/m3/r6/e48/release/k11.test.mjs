import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyDelta } from './k11.mjs'
import { pin } from '../integration/plan.mjs'
import { capacity, inventory } from './stage-k11.mjs'

const v1 = pin(Buffer.from('first'))
const v2 = pin(Buffer.from('second'))
const old = new Map([['backend/dist/old.js',v1]])
const files = new Map([['root:build.ready/old.js',v2],['root:build.ready/new.js',v1]])
const replace = {file:'old.js',from:v1,to:v2}
const add = {file:'new.js',from:null,to:v1}

test('create and replace leave the previous map unchanged',()=>{
  const next = applyDelta(old,[replace,add],files)
  assert.deepEqual([...next],[['backend/dist/old.js',v2],['backend/dist/new.js',v1]])
  assert.deepEqual([...old],[['backend/dist/old.js',v1]])
})

test('capacity accounts for all three stages and rejects the exclusive threshold',()=>{
  assert.equal(capacity(133063,1792).ready,true)
  assert.deepEqual(capacity(133064,1792),{
    used:133064,inputs:1792,projected:141384,exclusiveLimit:141384,ready:false
  })
  assert.equal(capacity(133065,1792).ready,false)
  const current = capacity(128836,1664)
  assert.equal(current.projected,137156)
  assert.equal(144*1024-current.exclusiveLimit,6072)
  assert.equal(current.ready,true)
  for (const n of [0,-1,NaN,Infinity]) assert.throws(()=>capacity(n,1664))
  assert.throws(()=>capacity(1,1793))
})

test('input estimate counts blocks and shared directories, forbids traversal',()=>{
  const groups = new Map([['k11pack-11',new Map([
    ['backend/a.js',Buffer.alloc(4097)],['backend/b.js',Buffer.alloc(200)]
  ])]])
  assert.equal(inventory(groups),20)
  groups.get('k11pack-11').set('../x',Buffer.alloc(1))
  assert.throws(()=>inventory(groups))
})

for(const [name,changes,available] of [
  ['duplicate',[add,add],files],
  ['create over existing',[{...replace,from:null}],files],
  ['unknown preimage',[{...replace,from:pin(Buffer.from('other'))}],files],
  ['omitted changed bytes',[replace],new Map()],
  ['substituted target',[add],new Map([['root:build.ready/new.js',v2]])],
  ['outside dist',[{...add,file:'../src/new.js'}],new Map([['root:build.ready/../src/new.js',v1]])]
]) test('reject '+name,()=>{
  assert.throws(()=>applyDelta(old,changes,available),assert.AssertionError)
  assert.deepEqual([...old],[['backend/dist/old.js',v1]])
})
