import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {check} from './check.mjs'
import {prepareSwap} from './swap.mjs'
import {restart} from './restart.mjs'

const target='/tmp/target',stage='/tmp/stage'
export function run(kind,{from,to,changes,reuse,retain},rows,source){
  assert.deepEqual([from,to,changes.length],['C','R',1919])
  const times={}
  let start=performance.now()
  function mark(key){
    const now=performance.now()
    times[key]=Math.ceil(now-start)
    start=now
  }
  function populate(root,version,other,extra){
    fs.mkdirSync(root)
    const dirs=new Set()
    for(const row of rows){
      if(!row[version]&&!extra.includes(row.path))continue
      const file=path.join(root,row.path),dir=path.dirname(file)
      if(!dirs.has(dir)){
        fs.mkdirSync(dir,{recursive:true})
        dirs.add(dir)
      }
      fs.copyFileSync(source(row[version]?version:other,row.path),file,fs.constants.COPYFILE_EXCL)
    }
  }
  function verify(a,b){
    assert.equal(check(a,rows,from,reuse),2144)
    assert.equal(check(b,rows,to,retain),2804)
  }
  if(kind==='stage'){
    populate(target,from,to,reuse)
    populate(stage,to,from,retain)
    mark('populate')
    verify(target,stage)
    mark('readback')
  }else if(kind==='restart'){
    verify(target,stage)
    mark('preflight')
    const result=restart()
    mark('restartCases')
    verify(target,stage)
    mark('restoredCheck')
    fs.writeSync(1,JSON.stringify(result)+'\n')
  }else{
    assert.equal(kind,'swap')
    verify(target,stage)
    mark('preflight')
    const swap=prepareSwap()
    const id=fs.statSync('/tmp',{bigint:true})
    let calls=0
    function fence(){
      const st=fs.lstatSync('/tmp',{bigint:true})
      assert(st.dev===id.dev&&st.ino===id.ino)
      calls++
    }
    mark('prepare')
    try{
      swap.install(fence)
      assert.equal(calls,6)
      mark('install')
      assert.equal(check(target,rows,to,retain),2804)
      mark('installedCheck')
    }finally{
      swap.rollback(fence)
    }
    assert.equal(calls,12)
    mark('rollback')
    swap.rollback(fence)
    assert.equal(calls,12)
    verify(target,stage)
    mark('restoredCheck')
    // Reject at each pre-rename boundary; every original object must return.
    const pins=()=>[target,stage].flatMap(root=>['backend/dist',
      'scripts/fams-task-recovery-lifecycle.mjs','frontend/dist'].map(rel=>{
      const st=fs.lstatSync(path.join(root,rel),{bigint:true})
      return [st.dev,st.ino]
    }))
    const initial=pins()
    for(let stop=1;stop<=6;stop++){
      let n=0
      assert.throws(()=>swap.install(()=>{
        fence()
        if(++n===stop)throw Error('INJECT_STOP')
      }),/^Error: INJECT_STOP$/)
      assert.equal(n,stop)
      swap.rollback(fence)
      swap.rollback(fence)
      assert.deepEqual(pins(),initial)
    }
    mark('sixStops')
    verify(target,stage)
    mark('afterStopsCheck')
  }
  fs.writeSync(1,JSON.stringify({kind,from,to,changed:changes.length,times})+'\n')
}
