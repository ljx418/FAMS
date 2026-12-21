import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { profile } from '../controller/profile.mjs'
import { checkBuildSession } from './image-audit.mjs'
import { probeInputs, sourceInputs, webTypes } from './source-prepare.mjs'

const previous = {
  24:'7159e14066a6d45b191703198a56cd2e39cc082a2af8fc9f73fb72a82b36fcac',
  25:'74fc8a78239736e12bcd132ff663ee44600df00a6c8742f831a93ec322dd16c1',
  26:'247dfd11c64abc20ba9f9422b9deba202c6e880f8badb78c0707b789f73326e0',
}
export function retained(work,id) {
  const root=work+'/e48/plan-a-host-codex/source-k11l-'+id+'/'
  const [pipe,...extra]=fs.readdirSync(root).filter(f=>f.endsWith('.pipe'))
  assert(!extra.length && pipe)
  const raw=read(root+pipe,previous[id]).toString()
  const status=read(root+pipe.slice(0,-5)+'.status').toString()
  return {raw,status}
}

function controls(work) {
  const failed=retained(work,24).raw
  const partial=retained(work,26).raw
  for(const raw of [failed,partial]) {
    assert.match(raw,/^Main processes terminated with: code=exited\/status=1$/m)
    assert(!raw.includes('E48_ROUNDTRIP '))
  }
  assert(failed.includes('AssertionError [ERR_ASSERTION]: mcp/streamableHttp.d.ts.map'))
  assert(partial.includes("Cannot find module 'typescript'"))
  const probe=retained(work,25).raw
  const rows=probe.split('\n').filter(s=>s.startsWith('E48_TYPE ')).map(s=>JSON.parse(s.slice(9)))
  assert.deepEqual(rows.map(({variant,automatic,node})=>[variant,automatic,node]),
    [['parent',0,false],['config',21,true]])
  for(const row of rows) assert(failed.includes(row.outputs['streamableHttp.d.ts.map'].sha))
  assert.equal(rows[1].outputs['streamableHttp.d.ts'].sha,'5a18467e5108e280148ef3a0fbd95ff4afdad04e4d58890c262689b2f2fc33d1')
  assert.match(probe,/^Main processes terminated with: code=exited\/status=0$/m)
  return previous
}

export function checkRoundTrip(raw,status,driver) {
  const lines=raw.split('\n')
  const {layers}=profile('K11')
  assert(!lines.some(s=>/^D47E_PATCH_(APPLIED|VERIFIED) variant-|ABORT_|REFUSE:|ENOSPC|SQLITE_FULL/.test(s)))
  assert.equal(lines.filter(l=>l.startsWith('E48_BUILT ')).length,2)
  return checkBuildSession(raw,status,(once,expected)=>{
    const kit=JSON.parse(once('E48_SOURCE '))
    assert.deepEqual(kit,{
      entry:'ac9dc5d445b1992171d41256b3a65df9e3ac707beffc8a45635fb9ec29d3e175',
      ledger:expected.ledger,files:644,bytes:15636480,webTypes,driver,
      inventory:'6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b',
      tar:'101367e4f664e610d911a1b1570406dd6b6db71a826736e390aa7ef0f086357e',
    })
    for(const leg of ['N','C','R']) {
      const hits=lines.filter(s=>s.startsWith('{"dir":"/tmp/root/work/'+leg+'/frontend/dist",'))
      assert.equal(hits.length,1)
      const value=JSON.parse(hits[0])
      assert(value.ok && !value.links && value.digest===(leg==='C'?layers.uiC:layers.uiN))
    }
    const built=side=>{
      const prefix='{"side":"'+side+'",'
      return JSON.parse(prefix+once('E48_BUILT '+prefix))
    }
    const web=built('frontend')
    const server=built('backend')
    assert.deepEqual(server,{side:'backend',automatic:21,roots:405,read:430,emitted:1704,
      fromN:340,additions:2,strictErrors:0,matched:2046})
    assert.deepEqual([web.strictErrors,web.inputs,web.matched],[0,169,62])
    assert.equal(web.adapter,'4a9c89d8ab037ab23401670fd38755f3fda9b9c8ff3c82895e38cd3af7db7ecd')
    assert.deepEqual(web.dependencies,{"typescript":"5.9.3","vite":"5.4.21","@vitejs/plugin-react":"4.7.0","react":"18.3.1","react-dom":"18.3.1","antd":"5.29.3","echarts":"5.6.0","echarts-for-react":"3.0.6","postcss":"8.5.9","tailwindcss":"3.4.19","autoprefixer":"10.4.27","esbuild":"0.21.5","rollup":"4.60.1"})
    const {free,low,files,unchanged}=JSON.parse(once('E48_ROUNDTRIP '))
    assert.equal(files,kit.files)
    assert.equal(unchanged,true)
    assert(Number.isSafeInteger(low) && Number.isSafeInteger(free))
    assert(low>0 && free>=110*1024**2 && free<=256*1024**2 && low<free && free-low<96*1024**2)
    return {kit,web,server,observedDelta:free-low}
  })
}

export async function sourceAudit(work) {
  const inputs=await sourceInputs(work)
  for(const [id,files] of [[25,probeInputs(work)],[27,inputs]]) {
    const root=work+'/e48/plan-a-integration/source-'+id+'/'
    assert.deepEqual(fs.readdirSync(root).sort(),Object.keys(files).sort())
    for(const [name,bytes] of Object.entries(files)) read(root+name,sha(bytes))
  }
  const {raw,status}=retained(work,27)
  const rebuilt=checkRoundTrip(raw,status,sha(inputs['source-build.mjs']))
  return {previous:controls(work),rebuilt,persistentPayload:false,productionAuthorized:false}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await sourceAudit(process.argv[2]),null,2))
