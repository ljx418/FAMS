// Host side of the synthetic volume test. Never accept an existing target.
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const [work,mode='volume']=process.argv.slice(2)
assert(process.argv.length<=4 && ['volume','staged','restart','rounds'].includes(mode))
assert.match(work,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[A-Za-z0-9]{8}$/)
assert.equal(fs.realpathSync(work),work)
function ps(file,...args){
  const src=fileURLToPath(new URL(file,import.meta.url))
  const script=execFileSync('wslpath',['-w',src],{encoding:'utf8'}).trim()
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,...args],
    {encoding:'utf8'}).trim()
}
const name=ps('./private-volume.ps1')
assert.match(name,/^fams-r6-[0-9a-f]{8}$/)
const root='/mnt/c/Users/Administrator/AppData/Local/Temp/'+name
function identity(){
  assert.equal(fs.realpathSync(root),root)
  const st=fs.lstatSync(root,{bigint:true})
  assert(st.isDirectory())
  assert.equal(fs.statfsSync(root).type,0x01021997)
  return [String(st.dev),String(st.ino)]
}
const id=identity()
function audit(){
  assert.deepEqual(identity(),id)
  const counts=JSON.parse(ps('./tree.ps1','-Name',name))
  assert.deepEqual(identity(),id)
  console.error(JSON.stringify({name,id,counts}))
  return counts
}
assert.deepEqual(audit(),{dirs:1,files:0})
let previous
function execute(phase){
  const started=performance.now()
  const unit=name+'-'+phase+'.service'
  let counts
  try{
    execFileSync('systemd-run',['--user','--wait','--collect','--unit='+unit,'-p','CPUQuota=200%',
      '-p','MemoryMax=4G','-p','MemorySwapMax=0','-p','TasksMax=192','-p','RuntimeMaxSec=330',
      '-p','WorkingDirectory='+work,'flock','-n','.serial','bash','transaction34.sh',
      '--private',name,...id,'node','tests/retire19/run.mjs','1',phase,...(previous?[previous]:[])],{stdio:'inherit'})
  }finally{
    const done=performance.now()
    counts=audit()
    console.error(JSON.stringify({phase,unitMs:Math.ceil(done-started),auditMs:Math.ceil(performance.now()-done)}))
    execFileSync('journalctl',['--user','-u',unit,'--no-pager','-o','cat','-n','35'],{stdio:'inherit'})
  }
  assert(counts.dirs>1&&counts.files>1)
  if(phase.startsWith('round')){
    assert(counts.files>4949)
    const lines=execFileSync('journalctl',['--user','-b','-u',unit,'--no-pager','-o','cat'],{encoding:'utf8'})
    const found=lines.split('\n').filter(s=>s.startsWith('{"digest":')).map(s=>JSON.parse(s))
    assert.equal(found.length,1)
    previous=found[0].handoff
    assert.match(previous,/^[0-9a-f]{64}$/)
  }else if(phase==='readback')assert(counts.files>4949)
  else if(mode!=='volume')assert.equal(counts.files,phase==='candidate'?2144:phase==='restart'?4949:4948)
}
const phases=mode==='rounds'?['candidate','round1','round2','round3','readback']:
  mode==='volume'?['volume']:['stage',mode==='staged'?'swap':mode]
for(const phase of phases)execute(phase)
