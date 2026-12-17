import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readdirSync,realpathSync,readFileSync,lstatSync,existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {dirname} from 'node:path'
import {compare} from './compare.mjs'
import {steps} from './steps.mjs'
import {verifyLeg} from './verify-leg.mjs'

const [work,ui,publisher,mode] = process.argv.slice(2)
for(const dir of [work,ui]){
  assert.equal(dirname(dir),homedir()+'/.local/state/fams')
  assert(/\/r2-replay\.[A-Za-z0-9]+$/.test(dir) && realpathSync(dir)===dir)
}
const hash = data=>createHash('sha256').update(data).digest('hex')
const pin = file=>{
  assert.equal(realpathSync(file),file)
  const st=lstatSync(file)
  assert(st.isFile() && st.size<=32*1024*1024)
  const bytes=readFileSync(file)
  assert.equal(bytes.length,st.size)
  return {sha256:hash(bytes),bytes:bytes.length}
}
const publisherHash=pin(publisher).sha256
assert.equal(publisherHash,'5984a57cc0f747e44fbeac931f0c4788568ae4f8b066c4f924ef9506e1388a9c')
function scan(dir,base='',map=new Map()){
  assert.equal(realpathSync(dir),dir)
  for(const e of readdirSync(dir,{withFileTypes:true})){
    const f=dir+'/'+e.name
    if(e.isDirectory()) scan(f,base+e.name+'/',map)
    else map.set(base+e.name,pin(f))
  }
  return map
}
function listHash(map,prefix){
  return hash([...map].sort(([a],[b])=>Buffer.compare(Buffer.from(a),Buffer.from(b)))
    .map(([k,v])=>v.sha256+'  '+prefix+k+'\n').join(''))
}
function backend(dir,prefix,expected){
  const set=scan(dir)
  assert.equal(listHash(set,prefix),expected)
  return [...set].map(([k,v])=>['backend/dist/'+k,v])
}
function frontend(name,expected){
  const dir=ui+'/ui6/'+name+'/'
  assert.equal(pin(dir+'receipt.json').sha256,expected)
  const {version,hashes}=JSON.parse(readFileSync(dir+'receipt.json'))
  assert.equal(version,name)
  const set=scan(dir+'dist')
  assert.deepEqual(Object.fromEntries([...set].map(([k,v])=>[k,v.sha256])),hashes)
  assert(set.has('index.html'))
  return [...set].map(([k,v])=>['frontend/dist/'+k,v])
}
const oldUi=frontend('Nbaseline','da2cf5363ab5539406b4ec62cbb7fba3f5b2978d7a19692cc914b1b28208bb09')
const newUi=frontend('Cguard','922964654c98fbef3ec20bab12479045d9764385b92effa8527239c5b58fc502')
const trees={
  N:new Map([...backend(work+'/N/backend/dist','N/backend/dist/','21a02e41ca912571ab48834e250ccd0140be2790cc155132595997e08c16f364'),...oldUi]),
  C:new Map([...backend(work+'/build.ready','./','9bf42828eaf94db77be53e7cfefe80cc67f418c5ae43b081c72e4e0f9661b897'),...newUi]),
  R:new Map([...backend(work+'/check13/rollback/N/backend/dist','N/backend/dist/','698d1a18056453829f52ea6492dda24c7551f909166a34f2c11e7e92b19c58a1'),...oldUi])
}
// Explicit overlays, not assertions about a deployed tree.
const reader='scripts/fams-task-recovery-lifecycle.mjs'
const oldReader=pin(new URL('../../../../../'+reader,import.meta.url).pathname)
const newReader=pin(work+'/phase18/'+reader)
assert.equal(oldReader.sha256,'12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e')
assert.equal(newReader.sha256,'aa0ab1e177129b6dd9381ee514606bf0b49c5e84a112855b756cf2a806d35070')
for(const key of ['N','C','R']){
  assert(!existsSync(work+'/'+(key==='R'?'check13/rollback/N':key)+'/'+reader))
  trees[key].set(reader,key==='C'?newReader:oldReader)
}
const extra=pin(new URL('./candidate-manifest.json',import.meta.url).pathname)
assert.equal(extra.sha256,'6aed268bbbcf82acd718ccb0849493c4b6363a69814617cb4ab7d9f2fc5a3403')
assert(!trees.C.has('backend/dist/phase-read-manifest.json'))
trees.C.set('backend/dist/phase-read-manifest.json',extra)
const closure={}
for(const key of ['scripts','backend/config','backend/prisma','backend/package.json','backend/package-lock.json']){
  const digest=tree=>{
    const dir=work+'/'+tree+'/'+key
    return key.endsWith('.json')?pin(dir).sha256:listHash(scan(dir),'./')
  }
  closure[key]=digest('N')
  assert.equal(closure[key],digest('C'),key)
}
const rows=compare(trees)
const count=(items,fn)=>items.reduce((r,x)=>{const k=fn(x);r[k]=(r[k]??0)+1;return r},{})
// Exact path predicate of the pinned ordinary release binding, not a release approval.
function reason(r,leg){
  const name=r.path
  if(name===reader)return "lifecycleReader"
  if(leg==='rollback' && JSON.stringify(r.R)!==JSON.stringify(r.N)) return 'needsSeparateRollbackBytes'
  if(r[leg]==='remove') return 'noTargetPayload'
  if(name.length>512 || name.split('/').some(s=>!/^[A-Za-z0-9_@.-]+$/.test(s)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(s)))return 'unsafeSegment'
  if(name.startsWith('frontend/dist/'))return 'frontend'
  if(/^backend\/dist\/(routes|services)\/.+\.js$/.test(name) && !/(^|\/)(__tests__|tests?)\/|\.(test|spec)\.js$/.test(name))return 'backend'
  return name.endsWith('.js')?'outsideBackendJs':'outsideBackendOther'
}
const summary={publisherHash,closure,manifest:hash(JSON.stringify(rows)),union:rows.length}
for(const [k,v] of Object.entries(trees))summary[k]={count:v.size,bytes:[...v.values()].reduce((n,e)=>n+e.bytes,0)}
for(const leg of ['forward','rollback']){
  const delta=rows.filter(r=>r[leg]!=='equal')
  summary[leg]={changes:count(delta,r=>r[leg]),paths:count(delta,r=>reason(r,leg)),
    exceptions:delta.filter(r=>reason(r,leg)==='outsideBackendJs'||reason(r,leg)==='needsSeparateRollbackBytes').map(r=>r.path)}
}
// Check planned pre/post images in memory, including assets left by an earlier leg.
const current=new Map(trees.N)
const plans=[]
for(const [from,to] of [['N','C'],['C','R'],['R','C']]){
  const {actions,retain}=steps(rows,from,to)
  const changes=[],reuse=[]
  for(const op of actions){
    const existing=current.get(op.path)??null
    if(!op.before && existing && op.path.startsWith('frontend/dist/assets/')){
      assert.deepEqual(existing,op.after)
      reuse.push(op.path)
      continue
    }
    assert.deepEqual(existing,op.before)
    if(op.after) current.set(op.path,op.after)
    else current.delete(op.path)
    changes.push(op)
  }
  for(const [name,pin] of trees[to]) assert.deepEqual(current.get(name),pin,name)
  for(const name of current.keys()) assert(trees[to].has(name)||retain.includes(name),name)
  plans.push({from,to,changes,reuse,retain})
}
summary.plans=plans.map(({from,to,changes,reuse,retain})=>({from,to,changes:changes.length,
  reuse:reuse.length,retain:retain.length,digest:hash(JSON.stringify(changes)),
  fullDigest:hash(JSON.stringify({from,to,changes,reuse,retain}))}))
if(mode==='--plans'){
  const pins=JSON.parse(readFileSync(new URL('./summary.json',import.meta.url))).plans
  assert.equal(pins.length,plans.length)
  plans.forEach((plan,i)=>verifyLeg(plan,pins[i]))
}
const manifest='backend/dist/phase-read-manifest.json'
assert.equal(trees.N.get(manifest).sha256,'2470a88b6f832df5791378d12e86c02138b29c3844e024581cccdd9e3906fc79')
const phase=JSON.parse(readFileSync(work+'/N/'+manifest))
const refs=[...phase.artifacts,...phase.dependencies]
assert.equal(new Set(refs.map(x=>x.path)).size,10)
summary.phase=Object.fromEntries(Object.entries(trees).map(([name,tree])=>[name,{
  hasManifest:tree.has(manifest),drift:refs.filter(x=>tree.get(x.path)?.sha256!==x.sha256||
    tree.get(x.path)?.bytes!==x.bytes).map(x=>x.path)}]))
for(const name of ['N','R'])assert.deepEqual(summary.phase[name],{hasManifest:true,drift:[]})
const formal=JSON.parse(readFileSync(new URL('./candidate-manifest.json',import.meta.url)))
assert.deepEqual([...formal.artifacts,...formal.dependencies].map(x=>x.path),refs.map(x=>x.path))
summary.phase.C.driftFromOriginal=summary.phase.C.drift
summary.phase.C.drift=[...formal.artifacts,...formal.dependencies].filter(
  x=>trees.C.get(x.path)?.sha256!==x.sha256 || trees.C.get(x.path)?.bytes!==x.bytes).map(x=>x.path)
assert.deepEqual(summary.phase.C.drift,[])
assert([undefined,'--rows','--plans'].includes(mode))
console.log(JSON.stringify(mode==='--rows'?rows:mode==='--plans'?plans:summary,null,2))
