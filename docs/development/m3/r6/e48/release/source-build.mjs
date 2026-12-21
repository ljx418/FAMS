// Executed from the newly extracted source kit. No installed C application is an input.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root=process.cwd()
assert.match(root,/^\/tmp\/k11-kit-\w{6}\/restored$/)
assert.equal(fileURLToPath(import.meta.url),root+'/build/source-build.mjs')
assert.deepEqual(Object.keys(os.networkInterfaces()),[])
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
const sha=b=>createHash('sha256').update(b).digest('hex')
const read=file=>fs.readFileSync(file)
const {pins,ledger}=JSON.parse(read('inventory.json'))
for(const [key,pin] of Object.entries(pins)) assert.equal(sha(read(key)),pin.sha256,key)
const data=read('build/rows.json')
assert.equal(sha(data),ledger)
const rows=JSON.parse(data)
const side=process.argv[2]
assert(['backend','frontend'].includes(side))
const prefix=side+'/dist/'
const files=new Map(rows.filter(r=>r.C&&r.path.startsWith(prefix)).map(r=>[r.path.slice(prefix.length),r]))
const checked=new Set()
function check(name,bytes) {
  assert(!checked.has(name),'duplicate output')
  assert.deepEqual({sha256:sha(bytes),bytes:bytes.length},files.get(name)?.C,name)
  checked.add(name)
}
function backend() {
  const base=path.resolve('C/backend')
  const req=createRequire(base+'/package.json')
  assert.equal(sha(read(req.resolve('typescript'))),'3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
  const ts=req('typescript')
  const config=ts.readConfigFile(base+'/tsconfig.json',ts.sys.readFile)
  assert(!config.error)
  // The outer cwd is the kit root, not the TS project. Bind automatic @types
  // resolution to the extracted config just as in the original backend build.
  const {options,fileNames,errors}=ts.parseJsonConfigFileContent(config.config,ts.sys,base,
    {noEmitOnError:true},base+'/tsconfig.json')
  assert.deepEqual(errors,[])
  assert(options.strict && options.noEmitOnError && options.declaration && options.sourceMap && options.declarationMap)
  const types=ts.getAutomaticTypeDirectiveNames(options,ts.sys)
  assert.equal(types.length,21)
  assert(types.includes('node'))
  assert.equal(fileNames.length,405)
  const program=ts.createProgram(fileNames,options)
  const source=program.getSourceFiles().map(s=>s.fileName).filter(f=>f.startsWith(base+'/src/'))
  assert.deepEqual(source.map(f=>path.relative(root,f)).sort(),
    Object.keys(pins).filter(name=>name.startsWith('C/backend/src/') &&
      !name.startsWith('C/backend/src/research/equity-leader-grid-backtest/results-product/')).sort())
  const diagnostics=ts.getPreEmitDiagnostics(program)
  assert.equal(diagnostics.length,0,'TypeScript '+diagnostics.slice(0,6).map(d=>d.code))
  const result=program.emit(undefined,(file,text)=>{
    const name=path.relative(base+'/dist',file)
    check(name,Buffer.from(text))
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,text,{flag:'wx',mode:0o400})
  })
  assert(!result.emitSkipped && !result.diagnostics.length)
  const emitted=checked.size
  assert.equal(emitted,1704)
  const retained=new Map()
  for(const type of ['legacy','research']) {
    for(const row of read('build/'+type+'.sha256').toString().trimEnd().split('\n')) {
      const [,digest,name]=row.match(/^([a-f0-9]{64})  dist\/(.+)$/)
      if(retained.has(name)) assert.equal(retained.get(name),digest)
      retained.set(name,digest)
    }
  }
  const additions=new Map([['phase-read-manifest.json','phase-read-manifest.json'],
    ['services/investment-workflow/currentAdviceReadKernel.js','retained-kernel.js']])
  let fromN=0
  for(const [name,row] of files) {
    if(checked.has(name)) continue
    const added=additions.get(name)
    if(!added) {
      assert(row.N && retained.get(name)===row.N.sha256 && row.N.sha256===row.C.sha256,name)
      fromN++
    }
    const bytes=read(added?'build/'+added:'/work/inputs/N/'+name)
    check(name,bytes)
    const file=base+'/dist/'+name
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,bytes,{flag:'wx',mode:0o400})
  }
  assert.equal(fromN,340)
  return {automatic:types.length,roots:fileNames.length,read:source.length,emitted,fromN,additions:checked.size-emitted-fromN}
}

function frontend() {
  // Replace only paths to the original build host with the archived presentation inputs.
  const file='ui6/supplement.mjs'
  const original=read(file).toString()
  function once(input,key,next) {
    assert.equal(input.split(key).length,2)
    return input.replace(key,next)
  }
  const host=original.match(/^const host = '[^']+'$/m)[0]
  let text=once(original,host,"const host = path.resolve('presentation')")
  text=once(text,"'R3/frontend/' + source","'presentation/frontend/' + source")
  text=once(text,"host + '/frontend/public/'","'C/frontend/public/'")
  assert(!text.includes('/mnt/'))
  // Keep the source archive immutable. Reproduce the original runner in a scratch tree.
  const tmp=path.resolve('web')
  fs.mkdirSync(tmp)
  for(const item of ['C','presentation','frontend_modules']) fs.symlinkSync(path.resolve(item),tmp+'/'+item)
  // createRequire() in the original UI6 runner uses the lexical path of
  // frontend_modules/vite/package.json. Its ancestor needs a node_modules entry.
  const fromVite=createRequire(tmp+'/frontend_modules/vite/package.json')
  assert.throws(()=>fromVite.resolve('typescript'),{code:'MODULE_NOT_FOUND'})
  fs.symlinkSync(path.resolve('frontend_modules'),tmp+'/node_modules')
  const approved=fs.realpathSync('frontend_modules')+'/'
  for (const pkg of ['typescript','vite','@vitejs/plugin-react','react','react-dom','antd','echarts',
    'echarts-for-react','postcss','tailwindcss','autoprefixer','esbuild','rollup']) {
    const resolved=fromVite.resolve(pkg)
    assert(fs.realpathSync(resolved).startsWith(approved+pkg+'/'),pkg)
  }
  fs.mkdirSync(tmp+'/ui6')
  for(const name of ['run.mjs','manualChunks.mjs','templates'])
    fs.cpSync('ui6/'+name,tmp+'/ui6/'+name,{recursive:true,errorOnExist:true,force:false})
  fs.writeFileSync(tmp+'/'+file,text,{flag:'wx',mode:0o400})
  execFileSync(process.execPath,['--max-old-space-size=2500','ui6/run.mjs','build','Cguard'],
    {cwd:tmp,timeout:110000,stdio:['ignore','pipe','inherit']})
  const out=tmp+'/ui6/Cguard'
  const {input,strictErrors,hashes,dependencies}=JSON.parse(read(out+'/receipt.json'))
  assert.equal(strictErrors,0)
  assert.equal(sha(JSON.stringify(input)),'866a92ca7bb6ebb761f60efe5d1526bd301f0d0a16a83d686416dd9e614cca09')
  assert.deepEqual(Object.keys(hashes).sort(),[...files.keys()].sort())
  for(const name of files.keys()) check(name,read(out+'/dist/'+name))
  return {inputs:Object.keys(input).length,dependencies,adapter:sha(text)}
}

const details=side==='backend'?backend():frontend()
assert.equal(checked.size,files.size)
console.log('E48_BUILT '+JSON.stringify({side,...details,strictErrors:0,matched:checked.size}))
