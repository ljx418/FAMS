import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { assess, evidence, fixtureSize, identity, imageAllocationKiB, parseVolume, threeBackupFootprint,
  temporaryHeadroom, temporaryPlan } from './volume-admission.mjs'

const {name,id} = evidence()
const root = [{name,id}]
const current = {name,id:['72',id[1]]}
const stat = {dev:72n,ino:2n**53n,isDirectory:()=>true,isSymbolicLink:()=>false}

test('large adjacent indices do not alias',()=>{
  const other = {...stat,ino:stat.ino+1n}
  assert.equal(Number(stat.ino),Number(other.ino))
  assert.notDeepEqual(identity(stat),identity(other))
  for (const ino of [Number(stat.ino),0n,-1n,'42',undefined]) assert.throws(()=>identity({...stat,ino}))
  assert.throws(()=>identity({...stat,isSymbolicLink:()=>true}))
  assert.throws(()=>identity({...stat,isDirectory:()=>false}))
})

test('same name and inode on another device cannot authorize old root',()=>{
  const rows = [current, ...[1,2,3,4].map(i=>({name:'fams-r6-0000000'+i,id:['72',String(i)]}))]
  const sample = assess(rows,rows,[88148,88104,81984,208,0].map(k=>k*2))
  const previous = JSON.parse(readFileSync(new URL('./volume-evidence.json',import.meta.url)))
  assert.equal(previous.capKiB,256*1024)
  assert.equal(previous.shortageKiB,88148)
  assert.deepEqual(sample,{...previous,capKiB:343*1024,freeKiB:92788,
    shortageKiB:0,capacity:'FITS_ONLY'})
  assert.deepEqual(sample,JSON.parse(readFileSync(new URL('./volume-evidence-343.json',import.meta.url))))
  assert.equal(sample.freeKiB-sample.peakKiB-sample.retainedHeadroomKiB,940)
  assert.equal(sample.minimumWholeMiB,343)
  assert.equal(sample.matchesOriginalIdentity,false)
  assert.equal(sample.matchesOriginalIndex,true)
})

test('root swaps, aliases, unknowns, dropped or unsafe accounting fail closed',()=>{
  assert.throws(()=>assess(root,[current],[1]))
  for(const rows of [[],[...root,...root],[...root,{name:'fams-r6-00000001',id}],[{name:'../test',id}],
    [{name,id:[id[0],Number(id[1])]}],[{name,id:[id[0],'0']}],[{name,id:[]}]]) {
    assert.throws(()=>assess(rows,rows,rows.map(()=>1)))
  }
  for(const counts of [[],[1,2],[-1],[1.1],[NaN],[Infinity],[2**53],['1']])
    assert.throws(()=>assess(root,root,counts))
})

test('a third backup cannot consume the old maintenance reserve',()=>{
  assert.deepEqual(threeBackupFootprint(9003008),{minimumKiB:94288,peakKiB:91136,shortageKiB:3152})
  assert.equal(threeBackupFootprint(9003009).shortageKiB,3156)
  for (const value of [0, -1, 0.5, '9003008', Infinity])
    assert.throws(()=>threeBackupFootprint(value),/LEDGER_SIZE/)
})

test('242 slots deduplicate per path only and round every file by cluster',()=>{
  const N = { bytes:4097, sha256:'a'.repeat(64) }
  const C = { bytes:1, sha256:'b'.repeat(64) }
  assert.equal(imageAllocationKiB([{N,C,R:{...N}},{N}],['other']),24)
  assert.throws(()=>imageAllocationKiB([{N,C,R:{...N,bytes:100}}],[]), /IMAGE_SIZE/)
  assert.throws(()=>imageAllocationKiB([{N:{...N,bytes:-1}}],[]), /FILE_SIZE/)
  assert.throws(()=>imageAllocationKiB([{}],[]), /EMPTY_IMAGE/)
})

test('in-place growth charges the requested file, not the small seed or a fifth copy',()=>{
  const seed = 9003008, mib = 1024**2
  assert.equal(fixtureSize(seed,undefined,'memory'),seed)
  assert.equal(fixtureSize(seed,seed,'memory'),seed)
  assert.equal(fixtureSize(seed,24*mib,'memory'),24*mib)
  assert.throws(()=>fixtureSize(seed,24*mib+4096,'memory'), /FIXTURE_MEMORY_LIMIT/)
  assert.throws(()=>fixtureSize(seed,4774*mib,'local'), /FIXTURE_MODE/)
  assert.throws(()=>fixtureSize(seed+1,16*mib,'memory'), /FIXTURE_SEED/)
  const oversized = 24*mib+4096
  for (const mode of ['memory','windows']) {
    assert.throws(()=>fixtureSize(oversized,undefined,mode), /FIXTURE_SEED/)
    assert.throws(()=>fixtureSize(oversized,oversized,mode), /FIXTURE_SEED/)
  }
  for (const n of [null,0,'16777216',seed-4096,seed+4096,16*mib+1,4774*mib+4096])
    assert.throws(()=>fixtureSize(seed,n,'windows'), /FIXTURE_SIZE/)
  const size = fixtureSize(seed,4774*mib,'windows')
  const result = threeBackupFootprint(size,{imageKiB:62384, source:'in-place'})
  assert.equal(result.minimumKiB,19616700)
  assert.equal(result.shortageKiB,19616700-89*1024)
})

test('the real 242 layout cannot launch on missing peaks or an unaccounted copy',()=>{
  const layout = { imageKiB:62384, source:'memory' }
  const floor = threeBackupFootprint(9003008,layout)
  assert.equal(floor.capacity,'LOWER_BOUND_ONLY')
  assert.equal(floor.minimumKiB,97564)
  assert.equal(floor.shortageKiB,6428)
  const ledger = 4774 * 1024**2
  const direct = threeBackupFootprint(ledger,{...layout,source:'in-place'})
  const held = threeBackupFootprint(ledger,{...layout,source:'retained-copy'})
  assert.equal(direct.minimumKiB,19616700)
  assert.equal(held.minimumKiB - direct.minimumKiB,ledger / 1024)
  assert.throws(()=>threeBackupFootprint(ledger,{...layout,source:null}),/SOURCE_PLACEMENT/)
  assert.throws(()=>threeBackupFootprint(ledger,{...layout,extrasKiB:{}}),/PHASE_ALLOCATION/)
})

test('phase high water mark includes live files but never double counts a rename',()=>{
  const extrasKiB = { seed:121, backup1:113, backup2:105, backup3:97, launch:32, rollback:67, retirement:4 }
  const layout = { imageKiB:62384, source:'memory', extrasKiB }
  const sample = threeBackupFootprint(1,layout)
  assert.equal(sample.capacity,'FITS_ONLY')
  assert.equal(sample.projectedKiB,62384 + 4 + 121)
  assert.equal(sample.phases.seed,sample.phases.backup3)
  const cost = rollback=>threeBackupFootprint(1,{ ...layout,extrasKiB:{...extrasKiB,rollback} })
  const edge = sample.peakKiB - sample.minimumKiB
  assert.equal(cost(edge).capacity,'FITS_ONLY')
  assert.equal(cost(edge+1).shortageKiB,1)
  assert.equal(cost(edge+1).capacity,'INSUFFICIENT')
  for (const n of [0, -1, null, Infinity, 2**53]) assert.throws(()=>cost(n),/PHASE_ALLOCATION/)
  assert.throws(()=>cost(Number.MAX_SAFE_INTEGER),/VOLUME_OVERFLOW/)
})

const tmpPin = {
  mode:'windows',code:['73','92'],state:['73','93'],
  temporary:{id:'299',ticket:'299:fams-r6-11111111:73:91:92:93',root:['73','91']},
}
const tmpMounts = ['code','state'].map((role,i) =>
  '101 2 0:73 /Users/Administrator/AppData/Local/Temp/fams-r6-11111111/'+role+'-299 '+
  '/work/C/app'+(i?'/backend/prisma':'')+' rw,nosuid,nodev,noexec - 9p C: rw').join('\n')
const extra = { seed:1024, backup1:2048, backup2:2048, backup3:2048, launch:4096, rollback:8192, retirement:1024 }
const layout = {imageKiB:62384,source:'in-place',extrasKiB:extra}
const bytes = 4774*1024**2
const tmp = (pin=tmpPin, files=layout, mounts=tmpMounts) => temporaryPlan(pin,bytes,files,mounts)
const onC = kib => ({bsize:4096,bavail:kib/4,type:0x01021997})
const floor = 20*1024**2 + 256*1024

test('4 KiB field size and indexes require a new separately metered Windows ticket',()=>{
  const measured = 5006020608, seed = 9003008
  const ticket = {...tmpPin.temporary, id:'312', ticket:tmpPin.temporary.ticket.replace('299','312')}
  assert.equal(measured - bytes, 29 * 4096)
  assert.equal(fixtureSize(seed,measured,'windows',ticket), measured)
  assert.equal(fixtureSize(seed,measured+12*4096,'windows',ticket),measured+12*4096)
  for (const other of [undefined, tmpPin.temporary, {...ticket,id:'313'}])
    assert.throws(()=>fixtureSize(seed,measured,'windows',other))
  assert.throws(()=>fixtureSize(seed,measured,'memory',ticket))
  assert.throws(()=>fixtureSize(seed,4782*1024**2+4096,'windows',ticket),/FIXTURE_SIZE/)
  const actual = temporaryPlan({...tmpPin,temporary:ticket},measured,layout,tmpMounts.replaceAll('299','312'))
  assert.equal(actual.projectedKiB - tmp().projectedKiB, 4 * 29 * 4)
  assert.throws(()=>temporaryHeadroom(actual,'seed',onC(floor+actual.projectedKiB-4),[]),/TEMPORARY_HEADROOM/)
})

test('separate temporary allocation requires both new C: mounts and matching identities',()=>{
  assert.equal(threeBackupFootprint(bytes,layout).capacity,'INSUFFICIENT')
  assert.equal(tmp().projectedKiB,19616700+8192)
  for (const pin of [{mode:'memory'},{code:tmpPin.state},{state:tmpPin.code},
    {temporary:{...tmpPin.temporary,root:tmpPin.code}}])
    assert.throws(()=>tmp({...tmpPin,...pin}),/TEMPORARY_(SCOPE|IDENTITY)/)
  const old = { id:'298',root:tmpPin.temporary.root,ticket:tmpPin.temporary.ticket.replace('299','298') }
  assert.throws(()=>tmp({...tmpPin,temporary:old}),/TEMPORARY_SCOPE/)
  for (const mounts of ['',tmpMounts.replace('state-299','state-298'),tmpMounts.replace('code-299','code-200'),
    tmpMounts.replace('9p','tmpfs'),tmpMounts+'\n'+tmpMounts])
    assert.throws(()=>tmp(tmpPin,layout,mounts),/TEMPORARY_MOUNT/)
  assert.throws(()=>tmp(tmpPin,{...layout,extrasKiB:undefined}),/UNKNOWN_MAINTENANCE_PEAK/)
  assert.throws(()=>tmp(tmpPin,{...layout,source:'retained-copy'}),/SOURCE_PLACEMENT/)
})

test('stage admission uses live free space, reserves rollback, and fails one cluster below floor',()=>{
  const plan = tmp(), entry = floor + plan.projectedKiB
  const full = {size:bytes,blocks:bytes/512}
  for (const [i,name] of Object.keys(plan.phases).entries()) {
    const count = Math.min(i,4), files = Array(count).fill(full)
    const need = entry - count*plan.ledgerKiB - (name === 'retirement' ? extra.rollback-extra.retirement : 0)
    const {remainingKiB} = temporaryHeadroom(plan,name,onC(need),files)
    assert.equal(need-remainingKiB,20*1024**2)
    assert.throws(()=>temporaryHeadroom(plan,name,onC(need-4),files),/TEMPORARY_HEADROOM/)
  }
  const partial = {size:bytes,blocks:8}
  assert.equal(temporaryHeadroom(plan,'seed',onC(entry-4),[partial]).freeKiB,entry-4)
  assert.throws(()=>temporaryHeadroom(plan,'seed',onC(entry-8),[partial]),/TEMPORARY_HEADROOM/)
  assert.throws(()=>temporaryHeadroom(plan,'backup1',onC(entry),[full,full,partial]),/EXCESS_PAYLOADS/)
  assert.throws(()=>temporaryHeadroom(plan,'seed',onC(entry),[{...full,size:bytes+1}]),/LEDGER_BOUND/)
  assert.throws(()=>temporaryHeadroom(plan,'launch',onC(entry),[{...full,size:bytes+extra.launch*1024+1}]),/LEDGER_BOUND/)
  assert.throws(()=>temporaryHeadroom(plan,'fake',onC(entry),[]),/UNKNOWN_PHASE/)
  assert.throws(()=>temporaryHeadroom(plan,'seed',onC(entry),[{...full,blocks:NaN}]),/UNKNOWN_ALLOCATION/)
  for (const support of [-1,NaN,extra.seed+1])
    assert.throws(()=>temporaryHeadroom(plan,'seed',onC(entry),[],support),/SUPPORT_BOUND/)
  assert.throws(()=>temporaryHeadroom(plan,'launch',onC(entry),
    [{...full,size:bytes+1}],extra.launch),/SUPPORT_BOUND/)
  for (const bad of [{bsize:8192},{type:0x01021994},{bavail:NaN},{bavail:2**53},{bavail:-1}])
    assert.throws(()=>temporaryHeadroom(plan,'seed',{...onC(entry),...bad},[]),/TEMPORARY_VOLUME/)
})

test('missing original roots cannot give an arbitrary batch maintenance capacity',()=>{
  const unknown = Array.from({length:5}, (_,i)=>({name:'fams-r6-0000000'+i,id:['72',String(i+1)]}))
  for (const current of [unknown,[...unknown,root[0]]]) {
    const blocks = current.map(()=>0)
    assert.throws(()=>assess(current,current,blocks,true),/MAINTENANCE_ROOTS/)
    assert.equal(assess(current,current,blocks).capKiB,343*1024)
  }
})

test('whole KiB reserve rounds up and capacity is never authority',()=>{
  const ok = assess(root,root,[259384*2])
  assert.equal(ok.matchesOriginalIdentity,true)
  assert.equal(ok.peakKiB,89*1024)
  assert.equal(ok.retainedHeadroomKiB,712)
  assert.equal(ok.freeKiB-ok.peakKiB,712)
  assert.equal(ok.capacity,'FITS_ONLY')
  assert.equal(ok.retirement,'NOT_AUTHORIZED')
  assert.equal(ok.launch,'NOT_AUTHORIZED')
  const over = assess(root,root,[259384*2+1])
  assert.equal(over.shortageKiB,1)
  assert.equal(over.capacity,'INSUFFICIENT')
  assert.equal(over.minimumWholeMiB,344)
  const other = [{name:'fams-r6-bbbbbbbb',id:['4','1']}]
  assert.equal(assess(other,other,[1]).matchesOriginalIdentity,false)
  assert.equal(assess(other,other,[1]).observedDevice,null)
})

test('only one Windows root with distinct directory IDs in the designated batch',()=>{
  const ticket = '202:fams-r6-1a2b3c4d:73:9:9007199254740992:9007199254740993'
  const pair = parseVolume('202',ticket)
  assert.notDeepEqual(pair.code,pair.state)
  for (const bad of [undefined,ticket+':1',ticket+'\n',ticket.replace('fams','../fams'),
    ticket.replace(':73:',':0:'),ticket.replace('202','203'),ticket.slice(0,-1)+'2'])
    assert.throws(()=>parseVolume('202',bad))
  assert.throws(()=>parseVolume('201',ticket.replace('202','201')))
})
