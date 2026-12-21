import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { checkRoundTrip, sourceAudit, retained } from './source-audit.mjs'

const work=process.env.E48_WORK
const expected=JSON.parse(fs.readFileSync(new URL('k11-source.json',import.meta.url)))
test('retained kit rebuild matches both installed halves with no deployment authority',{skip:!work},async()=>{
  assert.deepEqual(await sourceAudit(work),expected)
  assert.equal(expected.productionAuthorized,false)
  assert.equal(expected.persistentPayload,false)
})
test('neither failed attempt qualifies using service collection or partial compilation',{skip:!work},()=>{
  for(const id of [24,26]) {
    const {raw,status}=retained(work,id)
    assert.throws(()=>checkRoundTrip(raw,status,expected.rebuilt.kit.driver))
  }
})
test('reject lost evidence, data drift, mixed legs and false success in a completed run',{skip:!work},()=>{
  const {raw,status}=retained(work,27)
  const {kit}=expected.rebuilt
  const actual=checkRoundTrip(raw,status,kit.driver)
  assert.deepEqual(actual,expected.rebuilt)
  const outputs=raw.split('\n').filter(t=>t.startsWith('E48_BUILT '))
  for(const [before,after] of [
    [outputs[0],''],[outputs[1],''],[outputs[0],outputs.join('\n')],
    [outputs.join('\n'),[...outputs].reverse().join('\n')],
    ['"automatic":21','"automatic":0'],['"bytes":15636480','"bytes":0'],
    ['"matched":62','"matched":61'],['"fromN":340','"fromN":341'],
    ['"strictErrors":0','"strictErrors":1'],['"unchanged":true','"unchanged":false'],
    ['"swapPeakBytes":0','"swapPeakBytes":1'],['"emitted":1704','"emitted":1700'],
    ['code=exited/status=0','code=exited/status=1'],[kit.tar,kit.inventory],
    ['E48_SOURCE ','D47E_PATCH_APPLIED variant-control\nE48_SOURCE '],
    ['"vite":"5.4.21"','"vite":"5.4.22"'],[kit.driver,'other'],
    [Object.values(kit.webTypes)[0],'absent']
  ]) {
    const changed=raw.replace(before,after)
    assert.notEqual(changed,raw,before)
    assert.throws(()=>checkRoundTrip(changed,status,kit.driver),assert.AssertionError,before)
  }
  assert.throws(()=>checkRoundTrip(raw,'',kit.driver),assert.AssertionError)
})
