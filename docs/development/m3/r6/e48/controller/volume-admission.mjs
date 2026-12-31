// Capacity observation never authorizes a launch or retirement; allocation is explicit.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const old = new URL('../../retirement/transaction/chain-results.json',import.meta.url)
const receipt = 'a2080bdd3d0b10d96e655cd33276de233cb4f9e4721ec34499446e30170ce3a7'
// E48 Windows synthetic roots only. The amendment does not increase the
// per-run peak, release existing roots or change the WSL accounting pool.
const originalKiB = 343 * 1024
const retained = '5b5de4a9bcda5933a45029d0d7150b88074a245a3d5f96c56188f2fc16ee366a'
const retainedCount = 10
// Only the five 202/203/212/215/220 runs were still visible on Dec 30.
// Reserve the entire historical allocation of the unseen group, not free space.
const maintenanceSet = 'de0aa5058b6572b1099ddc61b381739bcfd73224ae22419421e02c63f352ca34'
const absentKiB = 258444
const peakKiB = 89 * 1024
const freeFloorKiB = 20 * 1024**2
const reserveKiB = 256 * 1024
const retainedHeadroomKiB = 91848 - peakKiB
const prefix = /^fams-r6-[0-9a-f]{8}$/
const total = xs => xs.reduce((s,x) => s+x,0)

// 267-274: highest retained footprint with one 8,792 KiB ledger and
// one matching backup. This is a planning floor, not a sampled peak.
const historicalImageKiB = 76704 - 2 * 8792
const allocatedKiB = bytes => {
  assert(Number.isSafeInteger(bytes) && bytes >= 0, 'FILE_SIZE')
  return Math.ceil(bytes / 4096) * 4
}

// Match prepareImages: equal bytes at different paths occupy separate slots.
export function imageAllocationKiB(rows, outside) {
  assert(rows.length && Array.isArray(outside), 'IMAGE_LAYOUT')
  let size = 0
  for (const row of rows) {
    const used = new Map()
    for (const role of ['N','C','R']) {
      const item = row[role]
      if (!item) continue
      assert(/^[a-f0-9]{64}$/.test(item.sha256), 'IMAGE_DIGEST')
      if (used.has(item.sha256)) assert.equal(used.get(item.sha256), item.bytes, 'IMAGE_SIZE')
      else size += allocatedKiB(item.bytes)
      used.set(item.sha256, item.bytes)
    }
    assert(used.size, 'EMPTY_IMAGE')
  }
  for (const name of outside) size += allocatedKiB(Buffer.byteLength('synthetic-only:' + name))
  assert(Number.isSafeInteger(size), 'IMAGE_ALLOCATION')
  return size
}

// Grow only the working copy of the small RAM seed. This does not authorize
// a Windows run: its normal cluster, image and peak checks still apply.
export function fixtureSize(seedBytes, requested, mode, temporary) {
  assert(Number.isSafeInteger(seedBytes) && seedBytes > 0 && seedBytes <= 24 * 1024**2 &&
    seedBytes % 4096 === 0, 'FIXTURE_SEED')
  assert(mode === 'windows' || mode === 'memory', 'FIXTURE_MODE')
  if (requested === undefined || requested === seedBytes) return seedBytes
  // The measured 4 KiB image alone exceeds the old rounded size by 29
  // pages. Only separately metered runs may also reserve index pages.
  const field = mode === 'windows' && Number(temporary?.id) >= 312
  if (field) parseVolume(temporary.id, temporary.ticket)
  assert(Number.isSafeInteger(requested) && requested % 4096 === 0 &&
    requested >= seedBytes + 256 * 1024 && requested <= (field ? 4782 : 4774) * 1024**2, 'FIXTURE_SIZE')
  if (mode === 'memory') assert(requested <= 24 * 1024**2, 'FIXTURE_MEMORY_LIMIT')
  return requested
}

// One Windows run. Extra KiB must include support files and directories,
// transient journals, DB growth, logs and any restore files live in that phase.
// A .partial renamed on this volume is the same allocation, not a fifth DB.
export function threeBackupFootprint(ledgerBytes, layout) {
  assert(Number.isSafeInteger(ledgerBytes) && ledgerBytes > 0, 'LEDGER_SIZE')
  const ledgerKiB = allocatedKiB(ledgerBytes)
  const base = historicalImageKiB + 4 * Math.ceil(ledgerBytes / 1024)
  const report = minimumKiB => ({ minimumKiB, peakKiB, shortageKiB:Math.max(0,minimumKiB - peakKiB) })
  if (layout === undefined) return report(base) // Preserve the historical KiB-only estimate.
  const { imageKiB, source, extrasKiB } = layout
  assert(Number.isSafeInteger(imageKiB) && imageKiB > 0, 'IMAGE_ALLOCATION')
  assert(['memory','in-place','retained-copy'].includes(source), 'SOURCE_PLACEMENT')
  const fixed = Math.max(historicalImageKiB,imageKiB) + ledgerKiB * (source === 'retained-copy' ? 2 : 1)
  const minimum = fixed + 3 * ledgerKiB + 3 * 4
  assert(Number.isSafeInteger(minimum), 'VOLUME_OVERFLOW')
  if (extrasKiB === undefined) return { ...report(minimum), capacity:'LOWER_BOUND_ONLY' }
  const phases = {}
  for (const [phase,count] of Object.entries({ seed:0, backup1:1, backup2:2, backup3:3,
    launch:3, rollback:3, retirement:3 })) {
    const extra = extrasKiB?.[phase]
    assert(Number.isSafeInteger(extra) && extra > 0, 'PHASE_ALLOCATION:' + phase)
    const value = fixed + count * (ledgerKiB + 4) + extra
    assert(Number.isSafeInteger(value), 'VOLUME_OVERFLOW')
    phases[phase] = value
  }
  const projectedKiB = Math.max(...Object.values(phases))
  return { ...report(minimum), phases, projectedKiB, shortageKiB:Math.max(0,projectedKiB - peakKiB),
    capacity:projectedKiB > peakKiB ? 'INSUFFICIENT' : 'FITS_ONLY' }
}

// Only a fresh, separately metered C: workspace can use this contract. The
// historical 89 MiB pool, including its absent roots, is not a source of credit.
export function temporaryPlan(pin, ledgerBytes, layout, mountInfo) {
  const { id, ticket, root } = pin.temporary
  const volume = parseVolume(id,ticket)
  assert(pin.mode === 'windows' && Number(id) >= 299, 'TEMPORARY_SCOPE')
  assert.deepEqual([root,pin.code,pin.state],[volume.root,volume.code,volume.state],'TEMPORARY_IDENTITY')
  const mounts = mountInfo.split('\n').map(line => line.split(' '))
  for (const [role, path] of [['code','/work/C/app'],['state','/work/C/app/backend/prisma']]) {
    const entries = mounts.filter(fields => fields[4] === path)
    assert.equal(entries.length,1,'TEMPORARY_MOUNT')
    const [entry] = entries
    assert(entry[3] === volume.dir.slice('/mnt/c'.length)+'/'+role+'-'+id &&
      entry[entry.indexOf('-')+1] === '9p','TEMPORARY_MOUNT')
  }
  assert(['memory','in-place'].includes(layout.source), 'SOURCE_PLACEMENT')
  const { phases, projectedKiB } = threeBackupFootprint(ledgerBytes,layout)
  assert(phases && Number.isSafeInteger(projectedKiB + freeFloorKiB + reserveKiB),'UNKNOWN_MAINTENANCE_PEAK')
  return { phases, projectedKiB, ledgerKiB:allocatedKiB(ledgerBytes), extrasKiB:{...layout.extrasKiB} }
}

// Keep future rollback and cleanup peaks in scope. Only allocated payload
// blocks still on this volume are credited, never a caller's free-space sample.
function freeOnWindows(stat) {
  assert(stat.type === 0x01021997 && stat.bsize === 4096 &&
    Number.isSafeInteger(stat.bavail) && stat.bavail >= 0 && Number.isSafeInteger(stat.bavail * 4),
    'TEMPORARY_VOLUME')
  return stat.bavail * 4
}

export function temporaryHeadroom(plan, phase, stat, payloads, supportKiB = 0) {
  const steps = Object.keys(plan.phases)
  const at = steps.indexOf(phase)
  assert(at >= 0, 'UNKNOWN_PHASE')
  assert(payloads.length <= Math.min(at + 1,4), 'EXCESS_PAYLOADS')
  let allocated = 0, excess = 0
  for (const { size, blocks } of payloads) {
    assert(Number.isSafeInteger(size) && size >= 0 && Number.isSafeInteger(blocks) && blocks >= 0,
      'UNKNOWN_ALLOCATION')
    const used = allocatedKiB(size)
    excess += Math.max(0,used-plan.ledgerKiB)
    allocated += Math.min(used,Math.floor(blocks / 2),plan.ledgerKiB)
  }
  assert(excess === 0 || (at > 3 && excess <= plan.extrasKiB[phase]),
    'LEDGER_BOUND')
  assert(Number.isSafeInteger(supportKiB) && supportKiB >= 0 &&
    supportKiB <= plan.extrasKiB[phase] - excess, 'SUPPORT_BOUND')
  const livePeak = Math.max(...steps.slice(at).map(k => plan.phases[k]))
  const remainingKiB = livePeak - allocated + reserveKiB
  const freeKiB = freeOnWindows(stat)
  assert(remainingKiB >= reserveKiB && freeKiB - remainingKiB >= freeFloorKiB, 'TEMPORARY_HEADROOM')
  return { phase, freeKiB, remainingKiB }
}

export function evidence() {
  const bytes = fs.readFileSync(old)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),receipt)
  const {host:{checks}} = JSON.parse(bytes)
  const last = checks.at(-1)
  assert.deepEqual(last,checks.at(-2))
  assert(prefix.test(last.name))
  assert.deepEqual(last.counts,{files:4958,dirs:241})
  return last
}

// Never coerce a v9fs file index to a JS Number. Adjacent Windows IDs can
// round to the same Number while referring to different objects.
// A RAM rehearsal uses an empty private directory prepared by the operator.
// Never accept an arbitrary mount path or promote this to deployment timing.
export function rehearsalRoot(id, name) {
  assert(typeof id === 'string' && /^[1-9]\d\d$/.test(id) && Number(id) >= 199, 'VOLUME_BATCH')
  assert(typeof name === 'string' && /^fams-r6-e48-\d{3}-[A-Za-z0-9]{6}$/.test(name) &&
    name.startsWith('fams-r6-e48-' + id + '-'), 'VOLUME_NAME')
  return '/dev/shm/' + name
}

export function identity(st) {
  assert.equal(typeof st.dev,'bigint')
  assert.equal(typeof st.ino,'bigint')
  assert(st.dev>0n && st.ino>0n && st.isDirectory() && !st.isSymbolicLink())
  return [String(st.dev),String(st.ino)]
}

export function assess(before, after, blocks, maintenance = false) {
  assert.deepEqual(after,before,'changed volume roots')
  const pin = evidence()
  assert(Array.isArray(before) && before.length > 0 && before.length === blocks.length)
  const names = new Set(), ids = new Set()
  for (const {name,id} of before) {
    assert.equal(typeof name,'string')
    assert(prefix.test(name) && !names.has(name))
    assert(Array.isArray(id) && id.length===2 &&
      id.every(x => typeof x==='string' && /^[1-9][0-9]*$/.test(x)))
    assert(!ids.has(id.join(':')),'duplicate root')
    ids.add(id.join(':'))
    names.add(name)
  }
  assert(blocks.every(b => Number.isSafeInteger(b) && b >= 0))
  assert(Number.isSafeInteger(total(blocks)))
  const at = before.findIndex(x=>x.name===pin.name)
  const id = before[at]?.id
  const usedKiB = Math.ceil(total(blocks) / 2)
  if (maintenance) assert(hasRetainedSet(before,5,maintenanceSet), 'MAINTENANCE_ROOTS')
  const capKiB = maintenance ? 716*1024-absentKiB : hasRetainedSet(before) ? 716*1024 : originalKiB
  const freeKiB = capKiB - usedKiB
  const shortageKiB = Math.max(0,peakKiB + retainedHeadroomKiB - freeKiB)
  return {
    scope:'metadata-only', ...(maintenance ? { reservedAbsentKiB:absentKiB } : {}), historicalReceipt:receipt, roots:before.length,
    originalDevice:pin.id[0], observedDevice:id?.[0]??null,
    matchesOriginalIndex:id?.[1]===pin.id[1],
    matchesOriginalIdentity:id?.[0]===pin.id[0] && id[1]===pin.id[1],
    historicalKiB:at<0?null:Math.ceil(blocks[at]/2),
    capKiB, usedKiB, freeKiB, peakKiB, retainedHeadroomKiB, shortageKiB,
    minimumWholeMiB:Math.ceil((usedKiB+peakKiB+retainedHeadroomKiB)/1024),
    capacity:shortageKiB?'INSUFFICIENT':'FITS_ONLY',
    retirement:'NOT_AUTHORIZED', launch:'NOT_AUTHORIZED',
  }
}

const temp = '/mnt/c/Users/Administrator/AppData/Local/Temp'
export function observe(maintenance = false) {
  assert.equal(fs.realpathSync(temp),temp)
  const dev = fs.lstatSync(temp,{bigint:true}).dev
  assert.equal(fs.statfsSync(temp).type,0x01021997)
  const roots = () => fs.readdirSync(temp).filter(s=>prefix.test(s)).sort().map(name=>{
    const p = temp+'/'+name
    const st = fs.lstatSync(p,{bigint:true})
    assert.equal(st.dev,dev)
    assert.equal(fs.realpathSync(p),p)
    return {name,id:identity(st)}
  })
  const first = roots()
  assert(first.length,'no isolated roots')
  const paths = first.map(r=>temp+'/'+r.name)
  // Never follow links or descend onto another filesystem. One invocation
  // accounts hard links once. No paths, file bytes or account data exported.
  const rows = execFileSync('/usr/bin/du',['-B512','-sxP','--',...paths],
    {encoding:'utf8',timeout:60000}).trimEnd().split('\n')
  const blocks = rows.map((line,i) => {
    const [count,path,...extra] = line.split('\t')
    assert.equal(extra.length,0)
    assert.equal(path,paths[i])
    assert(/^\d+$/.test(count))
    return Number(count)
  })
  return assess(first, roots(), blocks, maintenance)
}

// No free-form host path, old volume, or root supplied by the application.
// Name and all three directory indices are checked outside and inside unshare.
function hasRetainedSet(rows, count = retainedCount, expected = retained) {
  if(rows.length<count || rows.length>count+1) return false
  const items = rows.map(r=>[r.name,r.id[1]]).sort(([a],[b])=>a<b?-1:a>b?1:0)
  const matches = rs=>digest(JSON.stringify(rs))===expected
  return items.length===count ? matches(items) : items.some((_,i)=>matches(items.filter((_,j)=>i!==j)))
}
const psFiles = {
  'private-volume.ps1':'845c343a98418530c035827b88c56f51c5eef831960acc72cf4c6eca2354f8a6',
  'tree.ps1':'7b7d65616ff10f745d6c6a6d8f6014d900dabba9100caaad0fa1e393592fdefe',
}
const digest = b => createHash('sha256').update(b).digest('hex')
function ps(script,...args) {
  const url = new URL('../../retirement/transaction/'+script,import.meta.url)
  assert.equal(digest(fs.readFileSync(url)),psFiles[script],'NATIVE_SCRIPT')
  const win = execFileSync('/usr/bin/wslpath',['-w',fileURLToPath(url)],{encoding:'utf8'}).trim()
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',win,...args],
    {encoding:'utf8',timeout:90000}).trim()
}

const batch = id => assert(typeof id==='string' && /^[1-9]\d\d$/.test(id) && Number(id)>=202,'WINDOWS_BATCH')
export function parseVolume(id,ticket) {
  batch(id)
  assert(typeof ticket==='string' && /^[1-9]\d\d:fams-r6-[0-9a-f]{8}(:[1-9]\d{0,19}){4}$/.test(ticket),'WINDOWS_TICKET')
  const [owner,name,dev,root,code,state] = ticket.split(':')
  assert.equal(owner,id,'WINDOWS_OWNER')
  assert.equal(new Set([root,code,state]).size,3,'WINDOWS_ALIAS')
  return {name,dir:temp+'/'+name,root:[dev,root],code:[dev,code],state:[dev,state]}
}

function directory(p) {
  const st = fs.lstatSync(p,{bigint:true})
  assert.equal(fs.realpathSync(p),p)
  assert.equal(fs.statfsSync(p).type,0x01021997)
  assert.equal(st.dev,fs.lstatSync(temp,{bigint:true}).dev)
  return identity(st)
}

function retainedOnly(extra, maintenance) {
  assert.equal(fs.realpathSync(temp),temp)
  const dirs = fs.readdirSync(temp).filter(n=>prefix.test(n) && n!==extra).sort()
  assert.equal(digest(JSON.stringify(dirs.map(n=>[n,directory(temp+'/'+n)[1]]))),maintenance ? maintenanceSet : retained,'RETAINED_ROOTS')
  const {bsize,bavail} = fs.statfsSync(temp)
  assert(bsize*bavail>(peakKiB+retainedHeadroomKiB)*1024,'WINDOWS_SPACE')
}

export function windowsVolume(id,ticket,maintenance = false) {
  if (maintenance) assert(Number(id)>=263,'MAINTENANCE_BATCH')
  const v = parseVolume(id,ticket)
  retainedOnly(v.name,maintenance)
  assert.deepEqual(directory(v.dir),v.root)
  assert.deepEqual(fs.readdirSync(v.dir).sort(),['code-'+id,'state-'+id])
  assert.equal(ps('private-volume.ps1','-Check',v.name),v.name)
  assert.deepEqual(JSON.parse(ps('tree.ps1','-Name',v.name)),{dirs:3,files:0})
  for(const role of ['code','state']) {
    const p = v.dir+'/'+role+'-'+id
    assert.deepEqual(directory(p),v[role])
    assert.deepEqual(fs.readdirSync(p),[],'WINDOWS_BUSY')
  }
  assert.deepEqual(directory(v.dir),v.root)
  assert.equal(observe(maintenance).capacity,'FITS_ONLY')
  return v
}

function checkTemporaryDisk() {
  const info = execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    'Get-CimInstance Win32_LogicalDisk -Filter "DeviceID=\'C:\'" | Select-Object VolumeSerialNumber,FileSystem | ConvertTo-Json -Compress'],
    {encoding:'utf8',timeout:15000})
  assert.deepEqual(JSON.parse(info.trim()),{VolumeSerialNumber:'7AD67464',FileSystem:'NTFS'},'TEMPORARY_DISK')
  assert(freeOnWindows(fs.statfsSync(temp)) >= freeFloorKiB + reserveKiB + 12,'TEMPORARY_HEADROOM')
}

// Called by the host before binding the two empty directories into the
// isolated harness. Never treat an old ticket or a supplied size as admission.
export function temporaryWindowsPin(id,ticket) {
  assert(Number(id) >= 299, 'TEMPORARY_SCOPE')
  const { root, code, state } = windowsVolume(id,ticket,true)
  checkTemporaryDisk()
  return { mode:'windows', code, state, temporary:{id,ticket,root} }
}

function allocate(id,maintenance = false) {
  if (maintenance) assert(Number(id)>=263,'MAINTENANCE_BATCH')
  batch(id)
  retainedOnly(undefined,maintenance)
  const report = observe(maintenance)
  assert((maintenance ? report.roots===5 && report.reservedAbsentKiB===absentKiB : report.matchesOriginalIndex) && report.capacity==='FITS_ONLY','WINDOWS_BUDGET')
  if (maintenance && Number(id) >= 299) checkTemporaryDisk()
  const name = ps('private-volume.ps1')
  assert(prefix.test(name))
  retainedOnly(name,maintenance)
  const root = temp+'/'+name
  const pin = directory(root)
  assert.deepEqual(fs.readdirSync(root),[])
  const indices = ['code','state'].map(role=>{
    const p = root+'/'+role+'-'+id
    assert.deepEqual(directory(root),pin)
    fs.mkdirSync(p)
    return directory(p)[1]
  })
  const ticket = [id,name,...pin,...indices].join(':')
  windowsVolume(id,ticket,maintenance)
  return ticket
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  if(process.argv.length===4 && ['--allocate-185','--allocate-242','--allocate-maintenance'].includes(process.argv[2])) {
    if(process.argv[2]==='--allocate-242') assert(Number(process.argv[3])>=253,'transition switch batch')
    console.log(allocate(process.argv[3],process.argv[2]==='--allocate-maintenance'))
  } else {
    const maintenance = process.argv[2]==='--observe-maintenance'
    assert.deepEqual(process.argv.slice(2),[maintenance ? '--observe-maintenance' : '--observe'])
    const report = observe(maintenance)
    console.log(JSON.stringify(report,null,2))
    if(report.shortageKiB) process.exitCode=2
  }
}
