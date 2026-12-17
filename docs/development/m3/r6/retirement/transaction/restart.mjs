import fs from 'node:fs'
import assert from 'node:assert/strict'
import {syncBuiltinESMExports} from 'node:module'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {reopenSwap,sealSwap} from './swap.mjs'

const self=fileURLToPath(import.meta.url)
const scope='bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8'

function worker(op,hash,at,expected){
  const {install,rollback,depth}=reopenSwap(hash,scope)
  assert.equal(depth,Number(expected))
  const rename=fs.renameSync
  let moves=0
  fs.renameSync=(...args)=>{
    rename(...args)
    if(++moves===Number(at))process.exit(74)
  }
  syncBuiltinESMExports()
  const fence=()=>assert.equal(fs.statfsSync('/tmp').type,0x01021997)
  if(op==='forward')install(fence)
  else rollback(fence)
  assert.equal(moves,depth)
  assert.equal(reopenSwap(hash,scope).depth,0)
}

export function restart(){
  const hash=sealSwap(scope)
  const child=(op,at,expected)=>{
    const r=spawnSync(process.execPath,[self,op,hash,String(at),String(expected)],
      {stdio:'inherit',timeout:10000})
    if(r.error)throw r.error
    assert.equal(r.signal,null)
    assert.equal(r.status,at?74:0)
  }
  assert.throws(()=>reopenSwap('0'.repeat(64),scope),/digest mismatch/)
  for(let n=1;n<=6;n++){
    child('forward',n,0)
    assert.equal(reopenSwap(hash,scope).depth,n)
    child('back',0,n)
    child('back',0,0)
  }
  for(let n=1;n<=6;n++){
    child('forward',6,0)
    child('back',n,6)
    child('back',0,6-n)
    child('back',0,0)
  }
  child('forward',6,0)
  const file='/tmp/target/scripts/fams-task-recovery-lifecycle.mjs'
  const spare='/tmp/original'
  fs.renameSync(file,spare)
  fs.copyFileSync(spare,file,fs.constants.COPYFILE_EXCL)
  const id=fs.lstatSync(file,{bigint:true})
  assert.notEqual(id.ino,fs.lstatSync(spare,{bigint:true}).ino)
  assert.throws(()=>reopenSwap(hash,scope),/layout drift/)
  assert.equal(fs.lstatSync(file,{bigint:true}).ino,id.ino)
  fs.unlinkSync(file)
  fs.renameSync(spare,file)
  child('back',0,6)
  child('back',0,0)
  return {hash,forward:6,reverse:6,foreignRejected:true,badHashRejected:true}
}
if(process.argv[1]===self)worker(...process.argv.slice(2))
