import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { assess, evidence, identity, parseVolume, threeBackupFootprint } from './volume-admission.mjs'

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
