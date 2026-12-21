// An exclusive attempt. Do not guess completion from a list of successful files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { assertMounts, recheck } from './rollback-matrix.mjs'
import { read, sha } from '../integration/plan.mjs'
import { identity, syncDir } from './capture-archive.mjs'
import { usedKiB, withStageLock } from './stage-k11.mjs'
import { k11LimitKiB } from './matrix.mjs'

const id='9f04c9f66f1121e45357742223f25f4deb62cff7d239b7401e93f280c72694ed'
const write=(file,value)=>fs.writeFileSync(file,value,{flag:'wx',mode:0o600,flush:true})
const load=file=>JSON.parse(read(file))
const unitPipe=(dir,unit)=>dir+'/'+unit+'.log.pipe'
const unpack=file=>gunzipSync(read(file+'.gz'),{maxOutputLength:4*2**20})
const ok=(bytes,key)=>{
  const markers=bytes.toString().split(/\r?\n/).filter(line=>line.startsWith(key))
  assert.equal(markers.length,1)
  return markers[0].slice(key.length)
}

export function validate(ctx,dir,row,source) {
  const record=load(dir+'/'+row.num+'.json')
  const {receipt,unit,state,kib}=record
  assert.match(unit,/^fams-d47f-e48-k11lr-\d{3}-\d{8}T\d{6}Z-\d+$/)
  assert(unit.startsWith('fams-d47f-e48-k11lr-'+row.num+'-'))
  for(const key of ['MainPID=0','ActiveState=inactive','ControlGroup=']) assert(state.split('\n').includes(key))
  assert(Number.isSafeInteger(kib) && kib>0 && kib+128<k11LimitKiB)
  const bytes=source??unpack(unitPipe(dir,unit))
  assert.equal(sha(bytes),receipt.raw)
  assert.equal(ok(bytes,'Finished with result: '),'success')
  assert.equal(ok(bytes,'Main processes terminated with: '),'code=exited/status=0')
  assert.equal(ok(bytes,'Memory swap peak: '),'0B')
  assertMounts(bytes,row)
  assert.deepEqual(ctx.m.inspect(row,bytes,unit,0,receipt.peak),receipt)
  assert.equal(receipt.ok,true)
  return record
}

export function seal(ctx,dir,row,receipt,lock) {
  const {unit}=load(dir+'/'+row.num+'.json')
  assert.match(unit,/^fams-d47f-e48-k11lr-\d{3}-\d{8}T\d{6}Z-\d+$/)
  const name=unit+'.log.pipe', file=dir+'/'+name
  const before=identity(dir,name)
  const bytes=read(file,receipt.raw)
  const record=validate(ctx,dir,row,bytes)
  assert.deepEqual(record.receipt,receipt)
  const compressed=gzipSync(bytes,{level:9})
  assert(fs.statSync(file).blocks/2+4*Math.ceil(compressed.length/4096)+24<=128)
  write(file+'.gz',compressed)
  syncDir(dir)
  assert.deepEqual(unpack(file),bytes)
  lock()
  assert.deepEqual(identity(dir,name),before)
  assert.deepEqual(read(file),bytes)
  fs.unlinkSync(file)
  syncDir(dir)
}

export function summarize(ctx,dir) {
  assert.equal(ctx.id,id)
  const rows=ctx.order.map(row=>validate(ctx,dir,row))
  assert.equal(new Set(rows.map(v=>v.unit)).size,108)
  const files=rows.flatMap(({unit,receipt})=>[receipt.num+'.json',unit+'.log',unit+'.log.status',unit+'.log.pipe.gz'])
  assert.deepEqual(fs.readdirSync(dir).sort(),files.sort())
  const groups={}
  for(const {receipt:r} of rows) {
    const g=groups[r.cls]??={files:0,passed:0}
    g.files++
    g.passed+=r.pass
  }
  const total=rows.reduce((n,v)=>n+v.receipt.pass,0)
  assert.equal(total,551)
  const details=rows.map(({unit,receipt,state,kib})=>[unit,receipt.raw,receipt.peak,state,kib])
  return {id,...ctx.pins,groups,files:rows.length,passed:total,failed:0,skipped:0,
    index:sha(JSON.stringify(details)),peakBytes:Math.max(...rows.map(v=>v.receipt.peak)),
    scope:'isolated-regression',liveAccounts:false,production:false}
}

async function main(work,space,mode) {
  assert(['--run','--verify'].includes(mode))
  const ctx=await recheck(work,space)
  assert.equal(ctx.id,id)
  const prior=ctx.spec.root+'/matrix-39'
  const failed=load(prior+'/004.json')
  assert.equal(failed.receipt.exit,1)
  assert.equal(failed.receipt.ok,false)
  assert.match(failed.unit,/^fams-d47f-e48-k11lr-004-\d{8}T\d{6}Z-\d+$/)
  const trace=read(unitPipe(prior,failed.unit),'0aa8834a5d7181f2666ca5b89b6acd0627ecca76d93cbc4b90ce015fabb4fb05')
  assert.match(trace.toString(),/does not provide an export named 'readReviewDetail'/)
  const dir=ctx.spec.root+'/matrix-40'
  if(mode==='--run') {
    await withStageLock(work,space,()=>{
      assert.equal(usedKiB(work,space),138860)
      fs.mkdirSync(dir,{mode:0o700})
    })
    for(const row of ctx.order) {
      const result=ctx.m.run(ctx.spec,dir,row)
      console.log(row.num,result.test,result.pass+'/'+result.expected,result.ok?'PASS':'FAIL')
      assert(result.ok,row.test)
      await withStageLock(work,space,(_root,lock)=>{
        assert(usedKiB(work,space)+64<k11LimitKiB)
        seal(ctx,dir,row,result,lock)
      })
    }
  }
  assert.equal(fs.realpathSync(dir),dir)
  console.log(JSON.stringify(summarize(ctx,dir)))
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  await main(...process.argv.slice(2))
