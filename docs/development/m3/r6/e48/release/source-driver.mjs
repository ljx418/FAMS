// A reproducible, private source archive. Nothing in this driver targets a live directory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import encoded from './source-pins.mjs'

const sha = x => createHash('sha256').update(x).digest('hex')
const work = '/work/C/'
const tools = '/work/e48-tools/'
assert.equal(import.meta.url, 'file://'+tools+'source-driver.mjs')
assert.equal(process.cwd(), work+'backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE,'1')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
assert(!fs.existsSync('/work/C/test.db'))
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(x=>x.split(':')[0].trim()),['lo'])
function available() {
  const disk=fs.statfsSync('/tmp')
  assert.equal(disk.type,0x01021994)
  return disk.bavail*disk.bsize
}
const free=available()
assert(free>=110*1024**2,'insufficient space for source round trip')
const {entry,spec,small}=JSON.parse(gunzipSync(Buffer.from(encoded,'base64'),{maxOutputLength:1024**2}))
assert.equal(entry,'ac9dc5d445b1992171d41256b3a65df9e3ac707beffc8a45635fb9ec29d3e175')
assert.equal(Object.keys(spec).length,635)
assert.equal(Object.values(spec).filter(s=>s.webType).length,2)
const root=fs.mkdtempSync('/tmp/k11-kit-')
const stage=root+'/source',restore=root+'/restored'
fs.mkdirSync(stage)
fs.mkdirSync(restore)
function get(file,pin) {
  assert.equal(fs.realpathSync(file),file)
  assert(fs.lstatSync(file).isFile())
  const bytes=fs.readFileSync(file)
  if(pin) {
    assert.equal(sha(bytes),pin.sha256,path.basename(file))
    assert.equal(bytes.length,pin.bytes)
  }
  return bytes
}
const pins = {}
function add(name, bytes) {
  assert.match(name,/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/)
  assert(!Object.hasOwn(pins,name))
  fs.mkdirSync(path.dirname(stage+'/'+name),{recursive:true})
  fs.writeFileSync(stage+'/'+name,bytes,{flag:'wx',mode:0o400})
  pins[name]={bytes:bytes.length,sha256:sha(bytes)}
}
for(const key of ['build/lease-fix.mjs','build/health-fix.mjs']) get(work+spec[key].path,spec[key])
const {leaseFix}=await import(work+spec['build/lease-fix.mjs'].path)
for(const [name,pin] of Object.entries(spec)) {
  let bytes=pin.path===null ? Buffer.from(small[name],'base64') : get(work+pin.path,pin)
  assert.equal(sha(bytes),pin.sha256,name)
  if (pin.effective || pin.maintenanceOnly) {
    add('build/preimage/'+name,bytes)
    if (pin.effective) {
      assert(name.startsWith('backend/src/'))
      bytes=leaseFix('src',name.slice('backend/src/'.length),bytes)
    } else bytes=Buffer.from(small[name],'base64')
    assert.equal(sha(bytes),(pin.effective??pin.maintenanceOnly).sha256)
  }
  add(/^(?:backend|frontend|scripts)\//.test(name)?'C/'+name:name,bytes)
}
for (const name of ['retained-kernel.js','phase-read-manifest.json','source-build.mjs'])
  add('build/'+name,get(tools+name))
const rows=get(work+'backend/tests/retire19/rows.json')
const ledger=sha(rows)
assert.equal(ledger,'2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6')
add('build/rows.json',rows)
add('inventory.json',Buffer.from(JSON.stringify({entry,ledger,pins})))

// The extract input is the exact tar buffer created below, never a caller-supplied archive.
const names=Object.keys(pins).sort()
const env={PATH:'/usr/bin:/bin',LANG:'C',HOME:'/tmp'}
const tar=(cwd,args,input)=>execFileSync('/usr/bin/tar',args,
  {cwd,env,input,maxBuffer:24*1024**2,timeout:15000})
const pack=dir=>tar(dir,['--create','--file=-','--format=gnu','--mtime=@0','--owner=0',
  '--group=0','--numeric-owner','--mode=0400','--no-recursion','--null','--files-from=-'],names.join('\0')+'\0')
const archive=pack(stage)
tar(restore,['--extract','--file=-','--no-same-owner'],archive)
for (const name of names) get(restore+'/'+name,pins[name])
assert.equal(sha(pack(restore)),sha(archive))
const kit={entry,ledger,files:names.length,inventory:pins['inventory.json'].sha256,
  webTypes:Object.fromEntries(Object.entries(spec).filter(([,s])=>s.webType).map(([k,s])=>[k,s.sha256])),
  bytes:archive.length,tar:sha(archive),driver:pins['build/source-build.mjs'].sha256}
console.log('E48_SOURCE '+JSON.stringify(kit))

// Dependencies and the N preimages stay in their existing read-only mounts.
for (const [name,target] of [['C/backend/node_modules',work+'backend/node_modules'],
  ['frontend_modules',work+'frontend/node_modules'],['interview_service','/work/interview_service']]) {
  assert(fs.statSync(target).isDirectory())
  fs.symlinkSync(target,restore+'/'+name)
}
let low=available()
for (const side of ['frontend','backend']) {
  assert(low>48*1024**2,'headroom for compilation')
  const result=execFileSync('/usr/bin/unshare',['--net',process.execPath,'--max-old-space-size=2600',
    'build/source-build.mjs',side],{cwd:restore,timeout:135000,encoding:'utf8',maxBuffer:524288})
  const hits=result.split('\n').filter(s=>s.startsWith('E48_BUILT '))
  assert.equal(hits.length,1)
  console.log(hits[0])
  low=Math.min(low,available())
}
for (const name of names) get(restore+'/'+name,pins[name])
assert(!fs.existsSync('/work/C/test.db'))
assert(free-low<96*1024**2)
console.log('E48_ROUNDTRIP '+JSON.stringify({free,low,files:names.length,unchanged:true}))
