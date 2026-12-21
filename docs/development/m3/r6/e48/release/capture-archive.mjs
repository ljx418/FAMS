// One L0 UI6 capture, not a general cleaner. The authoritative stage-01 tree
// is always read-only input. Keep both the source files and the batch name.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { read,sha } from '../integration/plan.mjs'
import { usedKiB,withStageLock } from './stage-k11.mjs'
import { k11LimitKiB } from './matrix.mjs'

const local = (file,pin) => JSON.parse(read(fileURLToPath(new URL(file, import.meta.url)),pin))
const manifest = local('../ui6-projection.json','b8617e665afab254a237acf944a282c4fa79040838025a1f0e64a93769ef9d11').frontend.hashesAndBytes
const evidence = local('../integration/evidence.json','42d1bf8c7cf53dcf9ea366da466a25131ae168ebe9237b312f3b869369a31db4')
const sources = local('../integration/contract.json','f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77').source
const captured = 'c395ce4b88b3a150d4fbdb9e9dbbaf2b028c3104aec5db3b1e8d6ec0fd46177b'
const preserved = 'ae815cb2a0f41745255bf3127497dbc7880d3fa6b58a9eae8db8174591ce9e9a'
const reserved = 141260
const files = Object.keys(manifest).sort()
const blocks = b => 4 * Math.ceil(b.length / 4096)
const stat = path => fs.lstatSync(path,{bigint:true})
export const identity = (base,name) => {
  const file = base + (name ? '/' + name : '')
  assert.equal(fs.realpathSync(file),file)
  const s = stat(file)
  assert((s.isFile() && s.nlink===1n || s.isDirectory()) && Number(s.uid)===process.getuid())
  return [name,s.dev,s.ino,s.mode,s.nlink,s.uid,s.gid,s.size,s.mtimeNs,s.ctimeNs].map(String)
}
export function inventory(dir,expected) {
  const list = ['',...fs.readdirSync(dir,{recursive:true}).sort()]
  const items = list.map(k=>identity(dir,k))
  assert.equal(sha(JSON.stringify(items)),expected,'wrong capture or retained copy')
  return new Map(items.map(item=>[item[0],item]))
}
export function quiet(dir) {
  assert.equal(execFileSync('/usr/bin/systemctl',['--user','list-units','--state=active,activating','--no-legend','fams-*.service'],{encoding:'utf8',timeout:5000}).trim(),'')
  const check = spawnSync('/usr/bin/lsof',['-nP','-Fpc','+D',dir],{encoding:'utf8',timeout:10000})
  assert.deepEqual([check.status,check.signal,check.stdout,check.stderr],[1,null,'',''])
  assert(!fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').some(s=>s.includes(dir)))
}

export function checkArchive(data, expected) {
  const restored = gunzipSync(data,{maxOutputLength:expected.bytes})
  assert.equal(restored.length,expected.bytes)
  assert.equal(sha(restored),expected.sha256)
  return restored
}

export function syncDir(dir) {
  const fd = fs.openSync(dir,fs.constants.O_DIRECTORY | fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {fs.fsyncSync(fd)} finally {fs.closeSync(fd)}
}

async function archive(work,space,mode) {
  assert(['--plan','--pack-ui6-copy','--verify'].includes(mode))
  await withStageLock(work,space, (base,lock) => {
    read(base+'/ui-stage.sh','106e7304c1f28d913f5576da1c42651c64f8af9aa362e70af142561ed71fc9ba')
    assert.deepEqual([evidence.source.readback,evidence.source.outputBytes,files.length],['62/62',6047342,62])
    const copy = base+'/frontend'
    const primary = base+'/stage-01/frontend'
    const old = copy+'/dist'
    const cold = copy+'/dist.capture-gzip'
    const uncompressed = mode !== '--verify'
    const nil = path => assert.equal(fs.lstatSync(path,{throwIfNoEntry:false}),undefined)
    nil(uncompressed ? cold : old)
    for(const [key,[,hash]] of Object.entries(sources)) if(key.startsWith('frontend/'))
      for(const prefix of [base,base+'/stage-01']) read(prefix+'/'+key,hash)
    const retained = primary+'/dist'
    inventory(retained,preserved)
    const proof = uncompressed ? inventory(old,captured) : null
    const jobs = files.map(name=>{
      const ref = manifest[name]
      const data = read(retained+'/'+name,ref.sha256)
      assert.equal(data.length,ref.bytes)
      const z = uncompressed ? gzipSync(data) : read(cold+'/'+name+'.gz')
      if (uncompressed) assert.deepEqual(read(old+'/'+name,ref.sha256),data)
      assert.deepEqual(checkArchive(z,ref),data)
      return {name,size:blocks(data),cost:blocks(z),z}
    }).sort((a,b)=>a.cost-b.cost)
    const used = usedKiB(work,space)
    let peak = used, final = used
    for(const j of jobs) {
      peak = Math.max(peak,final+j.cost)
      final += j.cost-j.size
    }
    if (!uncompressed) {
      const entries = fs.readdirSync(cold,{recursive:true}).sort()
      assert.deepEqual(entries,['assets','diagrams',...files.map(k=>k+'.gz')].sort())
      return console.log(JSON.stringify({used,verified:jobs.length,untouched:preserved}))
    }
    assert.equal(used,reserved)
    assert(peak<k11LimitKiB)
    assert.equal(final,137156)
    quiet(copy)
    quiet(primary)
    lock()
    const report = {used,peak,final,files:jobs.length,captured,preserved}
    if (mode==='--plan') return console.log(JSON.stringify(report))
    // Disable the old distribution as a unit, never serve a half-packed tree.
    // On interruption preserve it; stage-01 is still complete and verified.
    inventory(retained,preserved)
    inventory(old,captured)
    nil(cold)
    fs.renameSync(old,cold)
    syncDir(copy)
    quiet(cold)
    for (const {name,z} of jobs) {
      const from = cold+'/'+name, to = from+'.gz'
      const dir = from.slice(0,from.lastIndexOf('/'))
      assert.equal(fs.realpathSync(dir),dir)
      assert.deepEqual(identity(cold,name),proof.get(name))
      fs.writeFileSync(to,z,{flag:'wx',mode:0o600,flush:true})
      syncDir(dir)
      const data = checkArchive(read(to),manifest[name])
      assert.deepEqual(data,read(retained+'/'+name,manifest[name].sha256))
      assert.deepEqual(data,read(from,manifest[name].sha256))
      lock()
      assert.deepEqual(identity(cold,name),proof.get(name))
      fs.unlinkSync(from)
      syncDir(dir)
    }
    inventory(retained,preserved)
    const actual = usedKiB(work,space)
    assert.equal(actual,final)
    console.log(JSON.stringify({...report,actual}))
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length,5)
  await archive(...process.argv.slice(2))
}
