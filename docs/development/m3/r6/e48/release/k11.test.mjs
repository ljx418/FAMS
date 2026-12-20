import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyDelta } from './k11.mjs'
import { pin } from '../integration/plan.mjs'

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
