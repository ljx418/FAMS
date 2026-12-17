import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {retirementFixture} from './scripts/mainline-native-publication.mjs'
import {conflicts} from './conflict.mjs'

const {moveRetired,read,location,syncDirectory}=retirementFixture()
const base=fileURLToPath(new URL('.',import.meta.url)).slice(0,-1)
const sha=x=>createHash('sha256').update(x).digest('hex')
assert.equal(sha(fs.readFileSync(base+'/scripts/mainline-native-publication.mjs')),
  '40e73c29aba082825bec1fc8c3cbc511f4863a3251bcc37db024da78a37e4ca1')
const pins=[
  "ae1af98e9e7d84aee00baf1b36088a8d57a057133fbf0da07a61fcc51ebcdf79",
  "bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8",
  "3dc873406947c2914b400215d1a884f065e4a25435d0495ba6f9d1dcc64b48a9"
]
const [leg,mode,expected]=process.argv.slice(2)
const context=i=>({target:base+'/leg'+i+'/target',recoveryRoot:base+'/leg'+i+'/recovery'})
function rowsFor(i){
  const bytes=fs.readFileSync(base+'/leg'+i+'/plan.json')
  assert.equal(sha(bytes),pins[i])
  return JSON.parse(bytes).changes.filter(x=>x.after===null)
}
if(leg!==undefined){
  assert(['0','1','2'].includes(leg))
  const ctx=context(leg)
  const bytes=fs.readFileSync(location(ctx.recoveryRoot,'original.json'))
  assert.equal(sha(bytes),expected)
  const rows=JSON.parse(bytes)
  assert.deepEqual(rows.map(({path,previous})=>({path,before:previous,after:null})),rowsFor(leg))
  const restoring=mode.startsWith('restore')
  if(restoring)rows.reverse()
  let changed=0
  for(const [j,row] of rows.entries()){
    const verify=()=>{
      assert.equal(fs.realpathSync(ctx.target),ctx.target)
      const source=location(ctx.target,row.path)
      const stored=location(ctx.recoveryRoot,'retired/'+sha(row.path))
      if(mode.includes('Interrupt') && j===Math.floor(rows.length/2) &&
        fs.existsSync(source) && fs.existsSync(stored))process.exit(73)
    }
    const result=moveRetired(ctx,row,row.original,restoring,verify)
    if(result.changed)changed++
    const file=location(ctx.target,row.path)
    const slot=location(ctx.recoveryRoot,'retired/'+sha(row.path))
    assert.equal(read(restoring?slot:file),null)
    const present=read(restoring?file:slot)
    assert.deepEqual(present.identity,row.original)
    assert.deepEqual(present.pin,row.previous)
    assert.equal(present.mode,row.mode)
    assert.equal(fs.lstatSync(restoring?file:slot).nlink,1)
  }
  console.log(changed)
}else{
  const passed=conflicts(moveRetired)
  assert.equal(passed.length,5)
  console.log(JSON.stringify({passed}))
  for(const i of [0,1,2]){
    const ctx=context(i)
    const rows=rowsFor(i).map(({path,before})=>{
      const item=read(location(ctx.target,path))
      assert.deepEqual(item.pin,before)
      return {path,previous:before,next:null,mode:item.mode,original:item.identity}
    })
    assert.equal(rows.length,[978,319,979][i])
    fs.mkdirSync(ctx.recoveryRoot,{mode:0o700})
    fs.mkdirSync(ctx.recoveryRoot+'/retired',{mode:0o700})
    const bytes=JSON.stringify(rows)
    fs.writeFileSync(ctx.recoveryRoot+'/original.json',bytes,{flag:'wx',mode:0o400,flush:true})
    syncDirectory(ctx.recoveryRoot)
    syncDirectory(base+'/leg'+i)
    const results={}
    const resume=Math.ceil(rows.length/2)
    const cases=[
      ['removeInterrupt',null],['restoreDirect',Math.floor(rows.length/2)+1],['restoreNoop',0],
      ['removeInterruptAgain',null],['removeResume',resume],['removeRepeat',0],
      ['restoreInterrupt',null],['restoreResume',resume],['restoreRepeat',0],
    ]
    for(const [run,want] of cases){
      const child=spawnSync(process.execPath,[process.argv[1],String(i),run,sha(bytes)],{timeout:30000,encoding:'utf8'})
      assert.equal(child.status,want===null?73:0,child.stderr||String(child.error))
      if(want!==null)assert.equal(child.stdout.trim(),String(want))
      results[run]=want??'exit73'
    }
    assert.deepEqual(fs.readdirSync(ctx.recoveryRoot+'/retired'),[])
    console.log(JSON.stringify({leg:i,count:rows.length,results}))
  }
}
