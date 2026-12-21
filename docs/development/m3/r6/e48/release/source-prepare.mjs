import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { read, sha } from '../integration/plan.mjs'
import { patchGroupStop, script } from '../controller/group-stop.mjs'
import { imageInputs } from './image-prepare.mjs'
import { sourceLedger } from './image-source.mjs'
import { stageTools } from './stage-tools.mjs'

const driver = 'source-driver.mjs'
const here = file => fileURLToPath(new URL(file, import.meta.url))
const entry = 'ac9dc5d445b1992171d41256b3a65df9e3ac707beffc8a45635fb9ec29d3e175'
const support = 'backend/tests/retire19/frontend/'
export const webTypes = {
  'backend/src/research/equity-leader-grid-backtest/results-product/contracts.ts':
    '915c50544326feb44a725bd2fea7efb49fbc2fda2a0076e68cbd6365891c385a',
  'backend/src/research/equity-leader-grid-backtest/results-product/selection-diagnostic.ts':
    'c3a29e46200d38ca8d2067a046fed2309142e826b127d1969546480f732745c1',
}
export function inputPath(name) {
  if (name.startsWith('ui6/') || ['backend/package-lock.json','frontend/tsconfig.json',
    'frontend/tsconfig.node.json'].includes(name)) return null
  if (name.startsWith('presentation/')) return support+'inputs/'+name.slice('presentation/'.length)
  if (name.startsWith('build/')) return support+name.slice(6)
  if (name.startsWith('frontend/public/')) return 'frontend/dist/'+name.slice('frontend/public/'.length)
  return name
}

export async function sourceInputs(work) {
  const {files,summary}=await sourceLedger(work)
  assert.equal(summary.sha256,entry)
  const inputs=imageInputs(work)
  delete inputs['image-driver.mjs']
  const spec={},small={}
  for (const [name,{source,...pin}] of Object.entries(files)) {
    const path=inputPath(name)
    spec[name]={path,...pin}
    if (path===null) small[name]=read(work+'/'+source,pin.sha256).toString('base64')
    if (name==='scripts/'+script) {
      const original=read(work+'/'+source,pin.sha256)
      const patch=patchGroupStop(original)
      assert.equal(sha(patch),pin.maintenanceOnly.sha256)
      small[name]=patch.toString('base64')
    }
  }
  assert.equal(Object.keys(small).length,10)
  for (const [name,sha256] of Object.entries(webTypes)) {
    assert(!Object.hasOwn(spec,name))
    const bytes=read(work+'/d47/final/C/'+name,sha256).length
    spec[name]={path:name,sha256,bytes,webType:true}
  }
  const payload=gzipSync(JSON.stringify({entry,spec,small}),{level:9})
  inputs['source-pins.mjs']=Buffer.from("export default '"+payload.toString('base64')+"'\n")
  for (const name of [driver,'source-build.mjs']) {
    inputs[name]=read(here(name))
    execFileSync(process.execPath,['--input-type=module','--check'],{input:inputs[name]})
  }
  assert(Object.values(inputs).reduce((n,x)=>n+4096*Math.ceil(x.length/4096),4096)<=768*1024)
  return inputs
}

export function probeInputs(work) {
  const inputs=Object.fromEntries(Object.entries(imageInputs(work)).filter(([name])=>name.startsWith('e48-')))
  inputs['type-roots.mjs']=read(here('type-roots.mjs'))
  return inputs
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode]=process.argv
  assert.match(batch,/^source-\d{2}$/)
  const probe=batch==='source-25'
  const data=probe?probeInputs(work):await sourceInputs(work)
  console.log(JSON.stringify({files:probe?1:635,entry}))
  await stageTools(work,space,batch,mode,()=>data,probe?'type-roots.mjs':driver)
}
