import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { pin } from '../integration/plan.mjs'
import { checkArchive } from './capture-archive.mjs'

test('archive must roundtrip the exact independent reference',()=>{
  const data = Buffer.from('verified distribution')
  const ref = pin(data)
  const compressed = gzipSync(data)
  assert.deepEqual(checkArchive(compressed,ref),data)
  assert.throws(()=>checkArchive(compressed.subarray(0,-1),ref))
  assert.throws(()=>checkArchive(gzipSync(Buffer.alloc(data.length)),ref))
  assert.throws(()=>checkArchive(compressed,{...ref,bytes:ref.bytes+1}))
  assert.throws(()=>checkArchive(compressed,{...ref,bytes:ref.bytes-1}))
})
