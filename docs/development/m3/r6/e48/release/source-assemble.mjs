// Only install into an empty, disposable namespace. Verify the full three slot identities.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const root = '/work/kit/'
const built = process.cwd()
assert.match(built,/^\/tmp\/k11-kit-\w{6}\/restored$/)
assert.equal(import.meta.url,'file:///work/source-assemble.mjs')
assert.deepEqual(Object.keys(os.networkInterfaces()),[])
assert.equal(fs.statfsSync(root).type,0x01021994)
assert.equal(fs.statSync(root).dev,fs.statSync(built).dev)
assert(!fs.existsSync('/work/C/test.db'))
const read = (name,digest)=>{
  const data=fs.readFileSync(name)
  assert.equal(sha(data),digest,name)
  return data
}
const slots=JSON.parse(read('/work/scope-contract.json','5c9f8e6d7e7498df0e695394872dfc6f0619bd32750d8ca540f2b3d1993ceb1d'))
const rows=JSON.parse(read(root+'ledger.json',slots.contract.rows.sha256))
function space() {
  const s=fs.statfsSync(root)
  assert(s.bavail*s.bsize>16*1024**2)
  return s.bavail*s.bsize
}
function copy(from,to,name,pin) {
  const file=from+'/'+name
  assert(fs.lstatSync(file).isFile() && file===fs.realpathSync(file))
  const data=read(file,pin.sha256)
  assert.equal(data.length,pin.bytes)
  fs.mkdirSync(path.dirname(to+'/'+name),{recursive:true})
  fs.writeFileSync(to+'/'+name,data,{mode:0o400,flag:'wx'})
}
for (const role of 'NCR') {
  const dir=root+role
  if (role!=='N') {
    assert(space()>slots.slots[role].kib4*1024+16*1024**2)
    fs.mkdirSync(dir)
    for (const {path:name,N,C,R} of rows) {
      const asset=name.startsWith('frontend/dist/assets/')
      if (role==='C') {
        if (C) {
          const source=name.startsWith('frontend/')?built+'/web/ui6/Cguard':built+'/C'
          if (name.startsWith('frontend/')) {
            const target=dir+'/frontend'
            copy(source,target,name.slice('frontend/'.length),C)
          } else copy(source,dir,name,C)
        } else if (asset && N) copy(root+'N',dir,name,N)
      } else if (R) {
        const source=N?.sha256===R.sha256?'N':C?.sha256===R.sha256?'C':'delta'
        copy(root+source,dir,name,R)
      } else if (asset && C) copy(root+'C',dir,name,C)
    }
  }
  const entries=[]
  let kib4=0
  for (const f of fs.readdirSync(dir,{recursive:true,withFileTypes:true})) {
    if (f.isDirectory()) continue
    const name=path.join(f.parentPath,f.name)
    const stat=fs.lstatSync(name)
    assert(f.isFile() && stat.nlink===1 && stat.dev===fs.statSync(root).dev)
    entries.push([path.relative(dir,name),sha(fs.readFileSync(name)),stat.size])
    kib4+=stat.blocks/2
  }
  entries.sort(([a],[b])=>a<b?-1:a>b?1:0)
  const actual={files:entries.length,hash:sha(JSON.stringify(entries)),kib4}
  assert.deepEqual(actual,slots.slots[role],role+' slot '+JSON.stringify(actual))
  console.log('E48_SOURCE_SLOT '+JSON.stringify({role,...actual,free:space()}))
}
read('inventory.json','6fac3f4b537822673c5e462a781f2ac11c89354c494b04646a9a1a3261afc74b')
for (const [key,p] of Object.entries(JSON.parse(fs.readFileSync('inventory.json')).pins)) read(key,p.sha256)
assert(!fs.existsSync('/work/C/test.db'))
