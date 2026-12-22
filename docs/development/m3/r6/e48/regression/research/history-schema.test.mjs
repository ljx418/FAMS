import assert from 'node:assert/strict'
import test from 'node:test'
import { read, sha } from '../../integration/plan.mjs'
import { historicalReads, before, after, unit, tools65 } from './history-schema.mjs'

const work = process.env.E48_WORK
test('refuse unknown or ambiguous source anchors',()=>{
  const anchor="req.routeOptions.url === '/api/v1/positions/'"
  const comment='Only the read-only history and positions lists share a successful schema read.'
  for (const bad of ['',comment,anchor,comment+anchor+anchor,comment+comment+anchor])
    assert.throws(()=>historicalReads(bad),/input mismatch/)
})
test('compile uses the literal two-route change and no API exemption',{skip:!work},async()=>{
  const data = read(work+'/e48/plan-a-integration/k11-run-01/payload/root/C/backend/src/'+unit+'.ts',before)
  const original = data.toString()
  const updated = historicalReads(original)
  assert.equal(sha(updated),after)
  const hook = '    const schema = '
  assert.equal(updated.split(hook)[0].split("app.addHook('onRequest'")[1],
    original.split(hook)[0].split("app.addHook('onRequest'")[1])
  assert.equal(updated.split('? listReadable')[1],original.split('? listReadable')[1])
  assert.match(updated,/req\.method === 'GET' \|\| req\.method === 'HEAD'/)
  assert.throws(()=>historicalReads(updated),/input mismatch/)
  const staged = await tools65()
  for (const [name,bytes] of Object.entries(staged))
    read(work+'/e48/plan-a-integration/source-65/'+name,sha(bytes))
})
