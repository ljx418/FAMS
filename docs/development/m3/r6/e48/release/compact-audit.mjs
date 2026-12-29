// Verify worker recovery against the controller write and the proxy's offline
// windows, not a second run. Samples bound observed use, not a volume peak.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import { read, sha } from '../integration/plan.mjs'
import { inventory } from './compact.mjs'
import { identity, parseVolume, rehearsalRoot } from '../controller/volume-admission.mjs'
import { audit as proxy } from '../navigation/proxy-audit.mjs'
import { buildPhases, controlManifest, decode, isCandidate } from '../controller/verify.mjs'
import { k11Identity } from './identity.mjs'
import { reconcile } from './slots-prepare.mjs'

// Reconcile the actual program slots and each journal before retiring a
// successful rehearsal. On the native volume SQLite is outside /tmp too.
function mountedHandoff(mount, events, ledger, budget, bytes) {
  const native = mount.ticket !== undefined
  const v = native ? parseVolume(mount.id,mount.ticket) : null
  const pin = v ? v.code : mount.pin
  const root = v ? v.dir+'/code-'+mount.id : rehearsalRoot(mount.id, mount.name)
  const stat = p => fs.lstatSync(p, {bigint:true})
  const directory = p => {
    const st = stat(p)
    assert.equal(fs.realpathSync(p), p)
    assert.equal(st.uid, BigInt(process.getuid()))
    return identity(st)
  }
  assert.deepEqual(directory(root),pin)
  let backup = 0, schema = 0
  if (v) {
    const state = v.dir+'/state-'+mount.id
    assert.equal(fs.statfsSync(root).type,0x01021997)
    assert.deepEqual(directory(v.dir),v.root)
    assert.deepEqual(directory(state),v.state)
    const marks = bytes.toString().split(/\r?\n/).filter(l=>l.startsWith('E48_STATE_MOUNT '))
    assert.deepEqual(marks,['E48_STATE_MOUNT 9p '+v.state.join(':')])
    const blocks = p => {
      const st = stat(p)
      assert(st.isFile() && st.nlink === 1n && String(st.dev) === pin[0] && st.uid === BigInt(process.getuid()))
      assert(st.blocks > 0n && st.blocks === 8n*((st.size+4095n)/4096n))
      return Number(st.blocks)/2
    }
    assert.equal(blocks(state+'/dev.db'),events.at(-1).allocation.database)
    schema = blocks(state+'/schema.prisma')
    const store = state+'/backups/automatic'
    directory(state+'/backups')
    directory(store)
    const saved = fs.readdirSync(store).filter(name=>/^dev-\d+T\d+Z\.db$/.test(name))
    assert.equal(saved.length,1)
    backup = blocks(store+'/'+saved[0])
    assert.equal(backup,events[2].allocation.database)
  } else {
    assert.equal(stat(root).mode & 0o7777n, 0o700n)
    assert.equal(fs.statfsSync(root).type, 0x01021994)
  }
  const charge = st => {
    const kib = Number((st.size+4095n)/4096n)*4
    const physical = Number(st.blocks)/2
    if (v && physical === 0 && st.size > 0n && st.size < 4096n) return kib
    assert.equal(physical,kib)
    return kib
  }
  const slot = root + '/k11-slots'
  assert.deepEqual(fs.readdirSync(root).sort(), ['k11-slots','target'])
  assert.equal(directory(slot)[0], pin[0])
  assert.deepEqual(fs.readdirSync(slot).sort(), ['base','delta','leg-1.json','leg-2.json','leg-3.json','original'])
  const pins = {}, files = new Map()
  let kib = 0
  function scan(dir, prefix) {
    for (const key of fs.readdirSync(dir)) {
      const path = dir + '/' + key
      const st = stat(path)
      assert.equal(String(st.dev), pin[0])
      if (st.isDirectory()) { directory(path); scan(path, prefix + key + '/'); continue }
      assert(st.isFile() && st.nlink === 1n && st.uid === BigInt(process.getuid()))
      kib += charge(st)
      assert(kib <= budget.kib)
      const fd = fs.openSync(path,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      try {
        const opened = fs.fstatSync(fd,{bigint:true})
        assert.equal(fs.readlinkSync('/proc/self/fd/'+fd),path)
        assert(opened.dev === st.dev && opened.ino === st.ino && opened.nlink === 1n && opened.size === st.size)
        files.set(prefix + key, {ino:String(st.ino),mode:Number(st.mode),bytes:Number(st.size),sha:sha(fs.readFileSync(fd))})
      } finally { fs.closeSync(fd) }
    }
  }
  for (const [tag, dir] of Object.entries({base:slot+'/base',next:root+'/target',delta:slot+'/delta',undo:slot+'/original'})) {
    pins[tag] = directory(dir).join(':')
    scan(dir, tag + '/')
  }
  assert.equal(kib, budget.kib)
  const journal = [0]
  let previous
  for (const [i, step] of [events[3], events[6], events[8]].entries()) {
    const path = slot + '/leg-' + (i+1) + '.json'
    const st = stat(path)
    assert(st.isFile() && st.uid === BigInt(process.getuid()) && String(st.dev) === pin[0] && st.nlink === 1n && st.size > 0n && st.size <= 4096n && charge(st) === 4)
    journal.push(journal.at(-1) + Number(st.blocks)/2)
    const row = JSON.parse(read(path, step.resume.ticket))
    assert.deepEqual(row.pins, pins)
    assert.equal(row.ledger, ledger)
    assert.equal(row.stage, i+1)
    assert.equal(row.committed, i > 0)
    if (i) assert.equal(row.preimage, previous)
    previous = row.postimage
  }
  assert.equal(inventory(files), previous)
  assert.deepEqual(directory(root), pin)
  const source = (v ? root.slice('/mnt/c'.length) : '/' + mount.name) + '/target/backend/dist'
  return { kib, source, journal, backup, schema }
}

export function verifyCompact(bytes,summary,target='K11L',mount) {
  const native = mount?.ticket !== undefined
  const preview = proxy(bytes,'compact',target,native)
  const {receipt} = decode(bytes,target)
  const states = [], events = []
  for (const line of bytes.toString().split(/\r?\n/)) {
    if (line.startsWith('E48_COMPACT ')) {
      const e = JSON.parse(line.slice('E48_COMPACT '.length))
      events.push(e)
      states.push(e.point+(e.role||''))
    } else if (line.startsWith('{"phase":')) states.push(JSON.parse(line).phase)
    else if (line.startsWith('E48_PROXY ')) states.push(JSON.parse(line.slice(10)).state)
  }
  assert.deepEqual(states,[
    ...buildPhases(target),
    'prepared','classifier','boot','attachedN','online','offline','resumed','attachedC',
    'start-C','h2-ths',...(native ? ['online','after-C-write'] : ['after-C-write','online']),
    'stop-C','offline','interrupted',
    'resumed','attachedR','start-R','readback-R','continuation-R','online','offline',
    'resumed','attachedC','stop-R-start-C','readback-C-same-id','projections-C','h2-alipay',
    'online','stop-final','offline','closed','stop-trace','controller-stop','e48-cgroup-probe',
  ])
  const [begin,controls,n,start,c,crash,rollback,r,restore,end] = events
  const {ledger,before,budget} = begin
  if(target==='K11LR' || isCandidate(target)) {
    const spec=controlManifest(target)
    assert.deepEqual(summary,spec.slots)
    assert.equal(ledger,spec.contract.rows.sha256)
    assert.deepEqual(budget,spec.budget)
  } else {
    assert.equal(ledger,k11Identity().ledger)
    assert.deepEqual(budget,{kib:61972,consolidated:580,retained:43,moves:[580,655,623]})
  }
  assert.deepEqual(controls.checked,budget.moves.map(m=>m+1))
  assert(before>=112*2**20 && before<=256*2**20)
  if (mount !== undefined) assert(['CAP185','CAP242'].includes(target))
  const split = mount === undefined ? null : mountedHandoff(mount, events, ledger, budget, bytes)
  const stages = [0,0,0,1,1,2,2,2,3,3]
  if (split) assert.deepEqual(events.map(e=>e.allocation.journal),stages.map(n=>split.journal[n]))
  assert.equal(before-begin.free,split ? 0 : budget.kib*1024)
  const usage = events.map(({free,allocation},i)=>{
    assert(Number.isSafeInteger(free) && free>16*2**20)
    assert.deepEqual(Object.keys(allocation).sort(),['backup','config','control','database','journal','logs'])
    const values = Object.values(allocation)
    assert(values.every(v=>Number.isSafeInteger(v) && v>=0 && v%4===0))
    // The automatic backup and live ledger are on 9p, the seed backup is on
    // tmpfs. Charge a logical block even when NTFS stores a journal inline.
    let kib = (before-free)/1024 + (split ? split.kib + 4*stages[i] : 0)
    if (native && i >= 2) {
      assert(allocation.backup >= split.backup && allocation.database > 0)
      const volume = split.kib + 4*stages[i] + allocation.database + split.backup + split.schema
      assert(volume <= 89*1024,'NATIVE_PEAK')
      kib += allocation.database + split.backup + split.schema
    }
    assert(kib>=budget.kib+values.reduce((n,v)=>n+v,0))
    return kib
  })
  for (const [round,entry] of [n,c,r,end].entries()) {
    const role = 'NCRC'[round]
    assert.equal(entry.round,round)
    assert.equal(entry.committed,round>=2)
    assert.equal(entry.tree,summary[role].hash)
    assert.equal(entry.allocation.journal,split ? split.journal[round] : round*4)
    assert(entry.allocation.database>0 && entry.allocation.backup>0)
    assert.equal(receipt.lifecycle[2*round].loaded.mountSource,split ? split.source : '/root/tmp/target/backend/dist')
  }
  assert.equal(crash.status,74)
  assert.equal(crash.cursor,Math.floor(budget.moves[1]/2))
  assert.equal(crash.ticket,rollback.resume.ticket)
  const pids = [crash.pid], tickets = new Set()
  const transitions = [start,rollback,restore].map(({resume,again},i)=>{
    const stage=i+1, count=budget.moves[i], offset=i===1?crash.cursor:0
    const {ticket} = resume
    assert.match(ticket,/^[a-f0-9]{64}$/)
    tickets.add(ticket)
    pids.push(resume.pid,again.pid)
    assert.deepEqual(resume,{stage,offset,moved:count-offset,side:i===1?null:'base',pid:resume.pid,ticket})
    assert.deepEqual(again,{stage,offset:count,moved:0,side:i===1?'base':'next',pid:again.pid,ticket})
    return {stage,offset,moved:resume.moved,repeated:again.moved}
  })
  assert.equal(tickets.size,3)
  assert.equal(new Set(pids).size,7)
  assert(pids.every(pid=>Number.isSafeInteger(pid) && pid>1 && pid!==receipt.controller.pid &&
    !receipt.lifecycle.some(entry=>entry.pid===pid)))
  return {...preview,ledger,budget,checked:controls.checked,transitions,
    interruptedExit:crash.status,sampleDeltaKiB:usage,lastAllocationKiB:end.allocation,
    volume:native ? 'private 9p' : split ? 'split private tmpfs' : 'private tmpfs',
    windowsMeasured:native,powerLossTested:false,production:false}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe] = process.argv
  console.log(JSON.stringify(verifyCompact(read(pipe),await reconcile(work)),null,2))
}
