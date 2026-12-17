import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync,existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {dirname} from 'node:path'

const root=process.argv[2]
assert.equal(dirname(root),homedir()+'/.local/state/fams')
assert(/\/r2-replay\.[A-Za-z0-9]+$/.test(root) && realpathSync(root)===root)
const url=new URL('../../../../../scripts/fams-task-recovery-lifecycle.mjs',import.meta.url)
assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'),
  '12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e')
const {PHASE_BUILD_MANIFEST:pin,readPhaseBuildManifest,verifyPhaseInstalledArtifacts,
  verifyPhaseReceiptArtifacts}=await import(url)
const paths=[pin.path,...pin.artifacts.map(a=>a.path),...pin.installed.map(a=>a.path)]
assert.equal(new Set(paths).size,11)
function reader(base){
  return path=>{
    assert(paths.includes(path))
    const file=root+'/'+base+'/'+path.slice('backend/dist/'.length)
    if(!existsSync(file))return null
    assert.equal(realpathSync(file),file)
    return readFileSync(file)
  }
}
const N=reader('N/backend/dist'),R=reader('check13/rollback/N/backend/dist'),C=reader('build.ready')
const manifest=read=>readPhaseBuildManifest(root,read)
const installed=(read,m)=>verifyPhaseInstalledArtifacts(root,m,read)
for(const read of [N,R]){
  const m=manifest(read)
  assert.equal(m.bound,true)
  assert.equal(installed(read,m).bound,true)
  assert.equal(verifyPhaseReceiptArtifacts(null,m).bound,false)
  for(const target of paths){
    const changed=file=>{
      const bytes=read(file)
      if(file===target) bytes[0]^=0xff
      return bytes
    }
    const after=manifest(changed)
    if(target===pin.path)assert.equal(after.bound,false)
    else {
      assert.equal(after.bound,true)
      const rejected=installed(changed,after)
      assert.equal(rejected.bound,false)
      assert(rejected.drifts.some(x=>x.includes(target)))
    }
  }
}
// Negative control for the pre-repair build. Never install the reference manifest.
assert.equal(C(pin.path),null)
assert.equal(manifest(C).bound,false)
const check=installed(C,manifest(N))
assert.equal(check.bound,false)
const drift=paths.slice(1).filter(path=>check.drifts.some(x=>x.includes(path)))
if(process.argv[3]==='--writer'){
  for(const name of ['sqliteWriterAdmission','sqliteWriterLock']){
    const path='backend/dist/db/'+name+'.js'
    assert.deepEqual(C(path),N(path))
  }
  assert.equal(drift.length,4)
} else assert.equal(drift.length,6)
console.log(JSON.stringify({original:true,rollback:true,mutantsRejected:22,candidateBound:false,drift}))
