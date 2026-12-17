// Host side of the synthetic volume test. Never accept an existing target.
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const [work]=process.argv.slice(2)
assert.equal(process.argv.length,3)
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
let end
try{
  execFileSync('systemd-run',['--user','--wait','--pipe','--collect','-p','CPUQuota=200%',
    '-p','MemoryMax=4G','-p','MemorySwapMax=0','-p','TasksMax=192','-p','RuntimeMaxSec=330',
    '-p','WorkingDirectory='+work,'flock','-n','.serial','bash','transaction26.sh',
    '--private',name,...id,'node','tests/retire19/run.mjs','1','volume'],{stdio:'inherit'})
}finally{
  end=audit()
}
assert(end.dirs>1&&end.files>1)
