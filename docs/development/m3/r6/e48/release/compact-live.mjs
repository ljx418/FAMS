// Private E48 driver. Retained code, original rows and scripts are read-only.
// An independent child reconstructs its next action using only the sealed
// intent, an out-of-band digest, the mounted ledger and actual directory state.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {compact,digest,direction,inventory,phase,resumeAt} from './compact.mjs'
import * as shared from './slots.mjs'

const {active,root,ledger,sha,id,guard,inspect,move,copy,layout} = shared
const here = fileURLToPath(import.meta.url)
const mounts = {base:shared.old,next:shared.next,delta:shared.delta,undo:shared.undo}
const journal = stage => root+'/leg-'+stage+'.json'
const addresses = dirs => Object.fromEntries(Object.entries(dirs).map(([tag,p])=>[tag,id(p)]))
const log = e => console.log('E48_COMPACT '+JSON.stringify(e))
const observed = () => addresses({...mounts,active})
const objects = (table,p) => table[p.split('/')[0]]+p.slice(p.indexOf('/'))
const volume = '/work/C/app'
const db = volume+'/backend/prisma/dev.db'

function sync(dir) {
  const fd = fs.openSync(dir,fs.constants.O_DIRECTORY | fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
}
function quiet() {
  guard()
  assert.equal(here,'/work/e48-tools/compact-live.mjs')
  for(const file of ['/proc/net/tcp','/proc/net/tcp6']) {
    if(!fs.existsSync(file)) continue
    for (const line of fs.readFileSync(file,'utf8').trim().split('\n').slice(1)) {
      const row = line.trim().split(/\s+/)
      assert(!(row[1].endsWith(':0FA0') && row[3]==='0A'),'backend still listening')
    }
  }
  assert(!fs.readFileSync('/proc/self/mountinfo','utf8').split('\n')
    .some(line=>line.split(' ')[4]===volume+'/backend/dist'))
}

function load(steps) {
  const bytes = fs.readFileSync('/work/C/backend/tests/retire19/rows.json')
  assert.equal(sha(bytes),ledger)
  const plan = layout(JSON.parse(bytes),steps)
  const prepared = compact(plan)
  assert.deepEqual(prepared.budget,{kib:61972,consolidated:580,retained:43,moves:[580,655,623]})
  return {...prepared,plan}
}

// Attribute unique files only. Skip the already counted mount and the fixed
// read-only dependency symlink. Everything else remains in the gross delta.
function usage() {
  const seen = new Set()
  const by = {database:0,backup:0,control:0,logs:0,config:0,journal:0}
  function visit(p) {
    const st = fs.lstatSync(p,{throwIfNoEntry:false})
    if(!st || p===volume+'/backend/dist') return
    if(st.isSymbolicLink()) {
      assert.equal(p,volume+'/backend/node_modules')
      assert.equal(fs.readlinkSync(p),'/work/C/backend/node_modules')
      return
    }
    if(st.isDirectory()) {
      for(const name of fs.readdirSync(p)) visit(p+'/'+name)
      return
    }
    assert(st.isFile())
    assert.equal(st.dev,fs.statSync(root).dev)
    if(seen.has(st.ino)) return
    seen.add(st.ino)
    const group = p.startsWith(db) ? 'database' : p.includes('/backups/') ? 'backup'
      : p.startsWith(volume+'/logs/') ? 'logs' : p.includes('/backend/config/') ? 'config' : 'control'
    by[group]+=st.blocks/2
  }
  visit(volume)
  visit('/work/C/backups')
  for(const stage of [1,2,3]) by.journal+=(fs.lstatSync(journal(stage),{throwIfNoEntry:false})?.blocks??0)/2
  return by
}

function scan(stage,pins) {
  const state = observed()
  const {side} = direction(stage,pins,state)
  const dirs = side ? {...mounts,[side]:active} : mounts
  const files = new Map()
  const inodes = new Set()
  const dev = fs.statSync(root).dev
  let kib = 0
  for (const [tag,dir] of Object.entries(dirs)) {
    for(const f of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {
      const p = path.join(f.parentPath,f.name)
      const st = fs.lstatSync(p)
      assert.equal(st.dev,dev)
      if(f.isDirectory()) continue
      assert(f.isFile() && st.isFile() && st.nlink===1 && st.uid===process.getuid())
      assert(!inodes.has(st.ino))
      inodes.add(st.ino)
      const key = tag+'/'+path.relative(dir,p)
      files.set(key,{ino:st.ino,mode:st.mode,bytes:st.size,sha:sha(fs.readFileSync(p))})
      kib+=st.blocks/2
    }
  }
  assert.equal(kib,61972)
  return {state,files}
}

function execute(stage, ticket, stop, prepared) {
  quiet()
  assert([1,2,3].includes(stage))
  const intent = JSON.parse(fs.readFileSync(journal(stage),'utf8'))
  assert.equal(digest(intent),ticket)
  const {pins,preimage} = intent
  const list = prepared.moves[stage-1]
  assert.equal(intent.moves,digest(list))
  assert.equal(intent.ledger,ledger)
  assert.equal(intent.stage,stage)
  assert.equal(intent.committed,stage>=2)
  const {state,files} = scan(stage,pins)
  const {from,to,side,offset} = phase(stage,pins,state,list,files,preimage)
  if(stop) assert(stage===2 && side===from && offset===0)
  if(side===from) {
    move(active,mounts[from])
    sync(root)
    sync('/tmp')
  }
  const touched = new Set()
  let moved = 0
  for (const m of list.slice(offset)) {
    const src = objects(mounts,m.from), dest = objects(mounts,m.to)
    const st = fs.lstatSync(src)
    const pin = files.get(m.from)
    assert(st.isFile() && st.nlink===1 && st.ino===pin.ino && m.sha===pin.sha)
    move(src,dest)
    touched.add(path.dirname(src))
    touched.add(path.dirname(dest))
    files.set(m.to,pin)
    files.delete(m.from)
    moved++
    if(stop && moved===Math.floor(list.length/2)) process.exit(74)
  }
  for(const dir of touched) sync(dir)
  if(side!==to) {
    const ready = scan(stage,pins)
    const check = phase(stage,pins,ready.state,list,ready.files,preimage)
    assert(check.side===null && check.offset===list.length)
    assert.equal(inventory(ready.files),intent.postimage)
    move(mounts[to],active)
    sync(root)
    sync('/tmp')
  }
  assert.equal(id(active),pins[to])
  assert.equal(inventory(files),intent.postimage)
  inspect(active,prepared.plan['NCRC'[stage]])
  console.log(JSON.stringify({stage,offset,moved,side,pid:process.pid,ticket}))
}

if (process.argv[1]===here) {
  quiet()
  assert.equal(process.argv.length,5)
  assert(['interrupt','finish'].includes(process.argv[4]))
  const {steps} = await import('/work/C/backend/tests/retire19/frontend/steps.mjs')
  execute(Number(process.argv[2]),process.argv[3],process.argv[4]==='interrupt',load(steps))
}

function invoke(stage,ticket,action) {
  const child = spawnSync(process.execPath,[here,String(stage),ticket,action],{timeout:45000,encoding:'utf8'})
  assert.equal(child.error,undefined)
  assert.equal(child.signal,null)
  assert.equal(child.status,action==='interrupt'?74:0,child.stderr)
  if(action==='interrupt') return {pid:child.pid,status:child.status}
  const reply = JSON.parse(child.stdout)
  assert.equal(reply.pid,child.pid)
  assert.equal(reply.ticket,ticket)
  assert.equal(reply.stage,stage)
  return reply
}

function proveOffsets(moves,files) {
  const expected=inventory(files)
  for (let i=0; i<=moves.length; i++) {
    assert.equal(resumeAt(moves,files,expected),i)
    if(i===moves.length) break
    const m=moves[i]
    assert(!files.has(m.to) && files.get(m.from)?.sha===m.sha)
    files.set(m.to,files.get(m.from))
    files.delete(m.from)
  }
  return moves.length+1
}

export function prepareCompact(steps) {
  quiet()
  const before = guard()
  assert(before>=112*2**20)
  const entries = fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').map(line=>line.split(' '))
  for (const role of ['N','C','R']) for (const name of ['backend/dist','frontend/dist','scripts']) {
    const match = entries.filter(e=>e[4]==='/work/'+role+'/'+name)
    assert(match.length===1 && match[0][5].split(',').includes('ro'))
  }
  const {plan,trees,moves,budget} = load(steps)
  assert.equal(id(active),null)
  fs.mkdirSync(root,{mode:0o700})
  let kib=0
  for(const [tag,tree] of Object.entries(trees)) {
    copy(mounts[tag],tree)
    kib+=inspect(mounts[tag],tree)
  }
  assert.equal(kib,budget.kib)
  for (const m of moves.flat())
    fs.mkdirSync(path.dirname(objects(mounts,m.to)),{recursive:true})
  const pins = addresses(mounts)
  move(mounts.base,active)
  let round=0
  const sample = (point,extra={})=>log({point,free:guard(),allocation:usage(),...extra})
  sample('prepared',{before,budget,ledger})
  // Exercise the classifier at every file boundary before the service window.
  const shadow = scan(1,pins).files
  const identities = [inventory(shadow)]
  const checked = moves.map(list=>{
    const count = proveOffsets(list,shadow)
    identities.push(inventory(shadow))
    return count
  })
  sample('classifier',{checked})
  return (role,committed)=>{
    quiet()
    assert.equal(role,['N','C','R','C'][round])
    assert.equal(committed,round>=2)
    if(round) {
      const now=scan(round,pins)
      const list=moves[round-1]
      assert.equal(inventory(now.files),identities[round-1])
      const saved = {stage:round,ledger,committed,pins,preimage:identities[round-1],
        postimage:identities[round],moves:digest(list)}
      const ticket=digest(saved)
      fs.writeFileSync(journal(round),JSON.stringify(saved),{flag:'wx',mode:0o400,flush:true})
      sync(root)
      if(round===2){
        const crash=invoke(round,ticket,'interrupt')
        const partial=scan(round,pins)
        const cursor=phase(round,pins,partial.state,list,partial.files,saved.preimage)
        assert.equal(cursor.side,null)
        assert.equal(cursor.offset,Math.floor(list.length/2))
        sample('interrupted',{...crash,ticket,cursor:cursor.offset})
      }
      const resume=invoke(round,ticket,'finish')
      const again=invoke(round,ticket,'finish')
      assert.equal(again.moved,0)
      assert.equal(again.offset,list.length)
      assert.notEqual(resume.pid,again.pid)
      sample('resumed',{resume,again})
    }
    assert.equal(inventory(scan(Math.max(1,round),pins).files),identities[round])
    inspect(active,plan[role])
    sample('attached',{role,round:round++,committed,tree:plan.summary[role].hash})
    return active+'/backend/dist'
  }
}
