import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {tamper} from './tamper.mjs'

const base=fileURLToPath(new URL('.',import.meta.url)).slice(0,-1)
const sha=b=>createHash('sha256').update(b).digest('hex')
assert.equal(base,'/work/C/backend/tests/retire19')
assert.equal(fs.statfsSync('/').type,0x01021994)
assert.match(fs.readFileSync('/proc/self/uid_map','utf8').trim(),/^0\s+[1-9]\d*\s+1$/)
const publisher=base+'/scripts/mainline-native-publication.mjs'
assert.equal(sha(fs.readFileSync(publisher)),'40e73c29aba082825bec1fc8c3cbc511f4863a3251bcc37db024da78a37e4ca1')
assert.equal(sha(fs.readFileSync(base+'/frontend-publication-v2.mjs')),'595f6d9db8cefd88bf67bc980e28256737c47300002d64eb3ceb7e61fb1d187a')
fs.appendFileSync(publisher,fs.readFileSync(base+'/preimage.fragment'))
const tools=await import('./frontend-publication-v2.mjs')
const {mixedFixture}=await import(publisher)
const {prepareMixedRecovery,mixedPayload,read,location,moveRetired,pinOf,json}=mixedFixture()
const pins=[
  'ae1af98e9e7d84aee00baf1b36088a8d57a057133fbf0da07a61fcc51ebcdf79',
  'bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8',
  '3dc873406947c2914b400215d1a884f065e4a25435d0495ba6f9d1dcc64b48a9'
]
for(const [i,expected] of pins.entries()){
  const dir=base+'/leg'+i
  const ctx={target:dir+'/target',recoveryRoot:dir+'/recovery'}
  const bytes=fs.readFileSync(dir+'/plan.json')
  assert.equal(sha(bytes),expected)
  const retired=JSON.parse(bytes).changes.filter(row=>row.after===null).map(({path,before})=>{
    const item=read(location(ctx.target,path))
    assert.deepEqual(item.pin,before)
    return {path,previous:before,next:null,original:item.identity,mode:item.mode}
  })
  assert.equal(retired.length,[978,319,979][i])
  const path='backend/dist/mixed-test.js'
  const old=Buffer.from('before'), next=Buffer.from('after')
  fs.writeFileSync(location(ctx.target,path),old,{flag:'wx'})
  const replacement={path,previous:pinOf(old),next:pinOf(next),mode:read(location(ctx.target,path)).mode}
  const plan={target:ctx.target,scope:expected,rows:[replacement,...retired]}
  const digest=sha(json(plan))
  fs.mkdirSync(ctx.recoveryRoot,{mode:0o700})
  const payload=prepareMixedRecovery(ctx,plan,digest,new Map([[path,next]]),tools)
  assert.deepEqual(payload.get(path),{previous:old,next})
  assert.equal(payload.size,plan.rows.length)
  const check=()=>mixedPayload(ctx.recoveryRoot,plan,digest)
  assert.throws(()=>mixedPayload(ctx.recoveryRoot,{...plan,rows:[replacement]},digest),{code:'ERR_ASSERTION'})
  const faults=tamper(ctx.recoveryRoot,plan,digest,mixedPayload)
  assert.equal(faults,4)
  const verify=()=>assert.equal(fs.realpathSync(ctx.target),ctx.target)
  for(const row of retired)moveRetired(ctx,row,row.original,false,verify)
  const recovered=check()
  for(const row of retired){
    assert.equal(read(location(ctx.target,row.path)),null)
    assert.deepEqual(pinOf(recovered.get(row.path).previous),row.previous)
    assert.equal(recovered.get(row.path).next,null)
    moveRetired(ctx,row,row.original,true,verify)
    assert.deepEqual(read(location(ctx.target,row.path)).identity,row.original)
  }
  assert.deepEqual(check(),payload)
  console.log(JSON.stringify({leg:i,retired:retired.length,syntheticReplacement:1,faults,planMismatchRejected:true}))
}
