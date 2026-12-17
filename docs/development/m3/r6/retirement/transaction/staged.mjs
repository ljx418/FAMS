import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
import assert from 'node:assert/strict'
import {check} from './check.mjs'
import {prepareSwap,sealSwap,reopenSwap} from './swap.mjs'
import {save,load} from './chain.mjs'
import {rounds} from './rounds.mjs'
import {restart} from './restart.mjs'

const target='/tmp/target',stage='/tmp/stage'
export async function run(kind,{from,to,changes,reuse,retain},rows,source){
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
  if(kind==='candidate'){
    populate(target,from,to,reuse)
    assert.equal(check(target,rows,from,reuse),2144)
    mark('candidate')
  }else if(kind==='stage'){
    populate(target,from,to,reuse)
    populate(stage,to,from,retain)
    mark('populate')
    verify(target,stage)
    mark('readback')
  }else if(kind.startsWith('round')){
    const n=Number(kind.at(-1))
    const previous=n>1?load('/tmp',n-1,process.env.R6_PREVIOUS):null
    if(previous)assert.equal(previous.name,process.env.R6_PRIVATE_ROOT)
    assert.equal(check(target,rows,from,reuse),2144)
    const life=await (await import('./life.mjs')).lifecycle(true,previous?.snapshot)
    if(n===1)populate(stage,to,from,retain)
    assert.equal(check(stage,rows,to,retain),2804)
    const scope='bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8'
    const digest=previous?previous.digest:sealSwap(scope)
    assert.equal(reopenSwap(digest,scope).depth,0)
    mark('preflight')
    const move=v=>{
      life.vacantCheck()
      const swap=reopenSwap(digest,scope)
      assert.equal(swap.depth,v==='R'?0:6)
      // A live bind to the moved directory hides the new dentry on DrvFS.
      const mounts=['/work/C/backend/dist','/work/N/backend/dist']
      for(const dst of mounts)execFileSync('/usr/bin/umount',['-i','-n',dst])
      if(v==='R')swap.install(life.vacantCheck)
      else swap.rollback(life.vacantCheck)
      assert.equal(reopenSwap(digest,scope).depth,v==='R'?6:0)
      for(const dst of mounts){
        execFileSync('/usr/bin/mount',['-i','-n','--bind',target+'/backend/dist',dst])
        execFileSync('/usr/bin/mount',['-i','-n','-o','remount,bind,ro',dst])
      }
    }
    function serving(v){
      const mount='/work/'+(v==='C'?'C':'N')+'/backend/dist'
      const a=fs.lstatSync(mount,{bigint:true})
      const b=fs.lstatSync(target+'/backend/dist',{bigint:true})
      assert(a.ino===b.ino&&a.dev===b.dev)
      const m=fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').map(x=>x.split(' ')).find(r=>r[4]===mount)
      assert(m&&m[5].split(',').includes('ro'))
      assert.equal(m[3],process.env.FAMS_TEST_VOLUME+'/target/backend/dist')
    }
    serving('C')
    const results=await rounds(life,move,v=>{
      assert.equal(check(target,rows,v,v==='C'?reuse:retain),v==='C'?2144:2804)
      serving(v)
    },1,true,n-1)
    life.vacantCheck()
    assert.equal(life.resumed.length,n===1?3:4)
    assert(life.resumed.every(r=>r.changed===409))
    mark('rounds')
    const state={name:process.env.R6_PRIVATE_ROOT,digest,snapshot:life.snapshot(),
      results:[...(previous?.results??[]),...results]}
    assert.equal(state.results.length,n)
    const cutoff=Math.min(120000,270000-Math.max(...state.results.map(r=>r.fail.reverseMs)))
    assert(cutoff>0 && state.results.every(r=>r.fail.ms-r.fail.reverseMs<=cutoff))
    const handoff=save('/tmp',n,state)
    fs.writeSync(1,JSON.stringify({digest,results,resumed:life.resumed,handoff,cutoff})+'\n')
  }else if(kind==='readback'){
    const final=load('/tmp',3,process.env.R6_PREVIOUS)
    assert.equal(final.name,process.env.R6_PRIVATE_ROOT)
    assert.equal(final.results.length,3)
    assert.equal(reopenSwap(final.digest,'bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8').depth,0)
    verify(target,stage)
    mark('finalCheck')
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
