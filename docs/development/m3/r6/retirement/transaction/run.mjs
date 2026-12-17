import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {injectCrash} from './crash.mjs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {check} from './check.mjs'
const base=fileURLToPath(new URL('.',import.meta.url))
const sha=x=>createHash('sha256').update(x).digest('hex')
const file=p=>fs.readFileSync(base+p)
for(const [name,digest] of Object.entries({
  'scripts/mainline-publication-safety.mjs':'6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce',
  'scripts/prepare-mainline-publication.mjs':'99f80f6095420a92f5f8fdb33cef873c97e60a4b30cd50bc76e5480ba6616467',
  'scripts/execute-mainline-publication.mjs':'7bfe95205c35aefca553702434cdc503c8eead2d67e3febcd2f9558412b1653c',
  'lib.mjs':'595f6d9db8cefd88bf67bc980e28256737c47300002d64eb3ceb7e61fb1d187a',
  'rows.json':'2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401'
}))assert.equal(sha(file(name)),digest,name)
const original=file('scripts/execute-mainline-publication.mjs').toString()
assert.equal(file('scripts/witnessed.mjs').toString(),original.replace('    beforeCommit();','    beforeCommit(temporary, staged);'))
const tools={...await import('./lib.mjs'),...await import('./scripts/witnessed.mjs')}
const {transactionFixture}=await import('./scripts/mainline-native-publication.mjs')
const {install,restoreMixed,privateJournal,json,read,location}=transactionFixture()
let rows=JSON.parse(file('rows.json'))
const i=Number(process.argv[2])
let leg=JSON.parse(file('plans.json'))[i]
let scope=sha(JSON.stringify(leg))
assert.equal(scope,[
  'ae1af98e9e7d84aee00baf1b36088a8d57a057133fbf0da07a61fcc51ebcdf79',
  'bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8',
  '3dc873406947c2914b400215d1a884f065e4a25435d0495ba6f9d1dcc64b48a9'
][i])
const kind=process.argv[3]
let overlay
// 包 B：真实浏览器 + 正式重编（leaseFix）。精确匹配，不得落到 healthFix 临时产物。
if(process.env.R6_B_PARTITION==='1'){
  assert.deepEqual([i,kind,process.env.R6_JOINT,process.env.R6_BROWSER,process.env.R6_LAUNCH_URL,process.env.R6_LIST,process.env.R6_COMPILED,process.env.R6_HEALTH_FIXED,process.env.R6_B_PARTITION],
    [1,'drain','1','1','1',undefined,'1','1','1'])
  const {rebuild}=await import('./frontend/rebuild.mjs')
  const built=rebuild()
  rows=built.rows
  leg=built.plans[i]
  scope=built.pins.legs[i]
  overlay=built.files
}else if(process.env.R6_COMPILED==='1'){
  assert.deepEqual([i,kind,process.env.R6_JOINT,process.env.R6_LIST,process.env.R6_BROWSER,process.env.R6_HEALTH_FIXED],
    [1,'drain','1','1',undefined,'1'])
  const {rebuild}=await import('./frontend/rebuild.mjs')
  const built=rebuild()
  rows=built.rows
  leg=built.plans[i]
  scope=built.pins.legs[i]
  overlay=built.files
}else if(process.env.R6_HEALTH_FIXED==='1'){
  assert.deepEqual([i,kind,process.env.R6_JOINT],[1,'drain','1'])
  assert.deepEqual([process.env.R6_BROWSER,process.env.R6_LIST],
    process.env.R6_LIST==='1'?[undefined,'1']:['1',undefined])
  const {compose}=await import('./frontend/compose.mjs')
  const fixed=compose(rows,leg,(v,p)=>fs.readFileSync(source(v,p)))
  assert.equal(fixed.scope,'a2f321a2df65a078643589f140187a38a37be2429c877350f3848f6c530e98e2')
  assert.equal(fixed.rowsSha,'62d3e16ecbae7f538a3ca01391d29af28c8fa7a0c3fb60fbf6b2d594cb147072')
  console.log({original:scope,fixed:fixed.scope,rowsSha:fixed.rowsSha})
  rows=fixed.rows
  leg=fixed.leg
  scope=fixed.scope
  overlay=fixed.files
}
const volume=kind==='volume'
if(volume||['stage','swap','restart','candidate','round1','round2','round3','readback'].includes(kind)){
  assert.equal(i,1)
  const name=process.env.R6_PRIVATE_ROOT
  assert.match(name,/^fams-r6-[a-f0-9]{8}$/)
  const mounts=fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').map(line=>line.split(' ')).filter(fields=>fields[4]==='/tmp')
  assert.equal(mounts.length,1)
  assert.equal(mounts[0][3],'/Users/Administrator/AppData/Local/Temp/'+name)
  assert.equal(fs.statfsSync('/tmp').type,0x01021997)
  if(kind.startsWith('round')||kind==='readback'){
    const contents=fs.readdirSync('/tmp').sort()
    assert.match(contents[0],/^ledger-[a-zA-Z0-9]{8}$/)
    const n=kind==='readback'?4:Number(kind.at(-1))
    const files=Array.from({length:n-1},(_,i)=>'round-'+(i+1)+'.json')
    assert.deepEqual(contents.slice(1),n===1?['target']:[...files,'stage','swap-intent.json','target','undo'])
  }else assert.deepEqual(fs.readdirSync('/tmp').sort(),['swap','restart'].includes(kind)?['stage','target']:[])
  if(!volume){
    const {run}=await import('./staged.mjs')
    await run(kind,leg,rows,source)
    // The staged runner emits its timing receipt synchronously.
    // Do not fall through into the separate per-file recovery exercise.
    process.exit(0)
  }
  // Exercise actual mutation types before incurring a full 9p transaction.
  const selected=new Set([leg.changes[0],leg.changes.find(x=>!x.after),
    leg.changes.find(x=>!x.before),...leg.changes.slice(-2)].map(x=>x.path))
  assert.equal(selected.size,5)
  rows=rows.filter(x=>selected.has(x.path))
  for(const key of ['changes','reuse','retain'])leg[key]=leg[key].filter(x=>selected.has(x.path??x))
}else assert.equal(process.env.R6_PRIVATE_ROOT,undefined)
const {from,to,changes,reuse,retain}=leg
const target='/tmp/target',recoveryRoot='/tmp/recovery'
function source(v,p){
  if(p.startsWith('scripts/'))return base+(v==='C'?'new':'old')+'.mjs'
  if(v==='C' && p==='backend/dist/phase-read-manifest.json')return base+'manifest.json'
  if(p.startsWith('backend/dist/'))return '/work/inputs/'+v+'/'+p.slice(13)
  return '/work/inputs/'+(v==='C'?'new':'old')+'/'+p.slice(14)
}
const crash=['index','add','foreign'].includes(kind)
const child=process.argv[4]==='child'
const service=kind==='service'||kind==='drain'
if(kind==='drain')assert.equal(from,'C')
if(!child&&!service)fs.mkdirSync(target)
const extra=new Set(reuse)
for(const row of rows){
  if(child||(!row[from]&&!extra.has(row.path)))continue
  const dst=target+'/'+row.path
  fs.mkdirSync(path.dirname(dst),{recursive:true})
  const v=row[from]?from:to
  const bytes=overlay?.get(v+'/'+row.path)
  if(bytes)fs.writeFileSync(dst,bytes,{flag:'wx'})
  else fs.copyFileSync(source(v,row.path),dst,fs.constants.COPYFILE_EXCL)
  fs.chmodSync(dst,0o644)
}
const before=check(target,rows,from,reuse)
const life=service?await (await import('./life.mjs')).lifecycle(kind==='drain'):null
const mark=step=>{
  if(life||volume)console.error(JSON.stringify({step,ms:Math.ceil(performance.now()),rss:process.memoryUsage().rss}))
}
let cut,back,cutMs,backMs
if(life){
  await life.boot(from)
  if(from==='C')await life.loseResponse()
  mark('original-ready')
  cut=performance.now()
  if(kind==='drain')await life.drain()
  else await life.stop()
}
const next=new Map()
const plan={target,scope,rows:changes.map(({path:p,before:previous,after})=>{
  if(after)next.set(p,overlay?.get(to+'/'+p)??fs.readFileSync(source(to,p)))
  return {path:p,side:p.startsWith('scripts/')?'lifecycle':p.split('/')[0],previous,next:after,
    mode:volume?0o777:0o644,...(!after&&{original:read(location(target,p)).identity})}
})}
const context={target,recoveryRoot,planSha:sha(json(plan)),synthetic:true}
const lock='/tmp/writer'
const id=child?fs.readFileSync(lock,'utf8'):randomUUID()
if(!child)tools.durableNew(lock,Buffer.from(id))
const lease=fs.statSync(lock)
const interrupt=process.argv[3]==='interrupt'
let fences=0,atIndex=false
function guard(){
  life?.vacantCheck()
  const st=fs.lstatSync(lock)
  assert(st.ino===lease.ino&&st.dev===lease.dev&&st.nlink===1&&fs.readFileSync(lock,'utf8')===id)
  fences++
  return {...context,receiptId:id,exclusive:true,identityVerified:true,privateRecoveryVerified:true,
    activeTasks:0,quiescent:true,stopRequired:false,stopped:true}
}
const hooks={checkQuiescence:guard,verifyMaintenanceWriter:guard,
  assertCommitFence(ctx,phase){
    const state=guard()
    if(interrupt&&atIndex&&phase==='install')state.activeTasks=1
    return state
  },
  verifyPeers(){
    atIndex=true
    for(const r of rows){
      if(!r[to]||r.path==='frontend/dist/index.html')continue
      assert.deepEqual(read(location(target,r.path))?.pin,r[to],r.path)
    }
  }}
const effects=new Map()
let installed=null
let applied=changes.length-Number(interrupt)
if(crash){
  if(child){
    injectCrash(kind==='foreign'?'index':kind)
    await install(context,plan,next,hooks,tools,effects)
    throw Error('crash not reached')
  }
  const proc=spawnSync(process.execPath,[process.argv[1],String(i),kind,'child'],{encoding:'utf8',timeout:245000})
  assert.equal(proc.status,74,proc.stderr||String(proc.error))
  const lost=kind==='add'?changes.find(c=>!c.before&&c.path.startsWith('backend/dist/')):changes.at(-1)
  applied=changes.indexOf(lost)+1
  const prefix=recoveryRoot+'/events/'+sha(lost.path)
  assert(!fs.existsSync(prefix+'.effect.json'))
  assert(fs.existsSync(prefix+'.witness.json'))
  const dest=location(target,lost.path)
  const written=read(dest)
  assert.deepEqual(written.pin,lost.after)
  if(kind==='foreign'){
    fs.renameSync(dest,'/tmp/owned')
    fs.copyFileSync('/tmp/owned',dest)
    const foreign=read(dest)
    assert.notDeepEqual(foreign.identity,written.identity)
    const refusal=await restoreMixed({target},plan,context,hooks,tools,new Map(),privateJournal(recoveryRoot,tools))
    assert.equal(refusal.pending.length,1)
    assert.equal(refusal.pending[0].path,lost.path)
    assert.match(refusal.pending[0].error,/FILE_CAS_CONFLICT/)
    assert.deepEqual(read(dest),foreign)
    assert.equal(refusal.restored.length,0)
    fs.renameSync('/tmp/owned',dest)
  }
}else if(interrupt){
  await assert.rejects(install(context,plan,next,hooks,tools,effects),{code:'WAIT_QUIESCENCE'})
  assert(atIndex)
  const index=plan.rows.at(-1)
  assert.deepEqual(read(location(target,index.path)).pin,index.previous)
}else{
  await install(context,plan,next,hooks,tools,effects)
  mark('installed')
  installed=check(target,rows,to,retain)
  if(life){
    await life.boot(to)
    mark('candidate-ready')
    cutMs=Math.ceil(performance.now()-cut)
    if(from==='R')await life.loseResponse()
    back=performance.now()
    await life.stop()
  }
}
const log=privateJournal(recoveryRoot,tools)
const rollback=async()=>{
  const result=await restoreMixed({target},plan,context,hooks,tools,new Map(),log)
  assert.deepEqual(result.pending.slice(0,2),[])
  assert.deepEqual(result.secondary,[])
  return result
}
const result=await rollback()
mark('rollback')
const kept=changes.slice(0,applied).filter(x=>!x.before&&x.path.startsWith('frontend/dist/assets/')).map(x=>x.path)
assert.deepEqual(result.retainedAssets.sort(),kept.sort())
assert.equal(result.restored.length+kept.length,applied)
assert(!fs.readdirSync(recoveryRoot+'/events').some(n=>n.endsWith('.witness.json')))
const restored=check(target,rows,from,[...reuse,...kept])
assert.equal((await rollback()).restored.length,0)
assert.equal(check(target,rows,from,[...reuse,...kept]),restored)
if(life){
  await life.boot(from)
  mark('restored-ready')
  backMs=Math.ceil(performance.now()-back)
  await life.stop()
  life.vacantCheck()
}
if(life)assert.equal(life.resumed.length,[0,2,1][i])
console.log(JSON.stringify({from,to,before,installed,restored,changes:changes.length,applied,kept:kept.length,fences,interrupt,kind,cutMs,backMs,resumed:life?.resumed}))
