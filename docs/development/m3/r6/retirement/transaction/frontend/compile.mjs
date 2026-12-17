import ts from 'typescript'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {healthFix} from './health-fix.mjs'

const cwd=process.cwd()
assert.equal(cwd,'/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
const config=ts.readConfigFile('tsconfig.json',ts.sys.readFile)
assert(!config.error)
const {options,fileNames,errors}=ts.parseJsonConfigFileContent(config.config,ts.sys,cwd,{noEmitOnError:true})
assert.deepEqual(errors,[])
assert(options.strict)
const host=ts.createCompilerHost(options)
const read=host.readFile.bind(host)
const sources=new Set()
host.readFile=file=>{
  const raw=read(file)
  if(!raw||!file.startsWith(cwd+'/src/'))return raw
  const updated=healthFix('src',path.relative(cwd+'/src',file),Buffer.from(raw)).toString()
  if(updated!==raw)sources.add(file)
  return updated
}
const program=ts.createProgram(fileNames,options,host)
const diagnostics=ts.getPreEmitDiagnostics(program)
if(diagnostics.length)throw new Error(ts.formatDiagnostics(diagnostics.slice(0,10),host))
assert.equal(sources.size,3)
const sha=b=>createHash('sha256').update(b).digest('hex')
const normalize=code=>ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,removeComments:true}}).outputText
const original=fs.readFileSync(new URL('../rows.json',import.meta.url))
assert.equal(sha(original),'2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401')
const rows=JSON.parse(original)
const pending=new Map(rows.filter(r=>r.C&&r.path.startsWith('backend/dist/')).map(r=>[r.path.slice(13),r.C]))
const retained=new Set()
for(const [name,hash] of Object.entries({
  research:'2f66148a9f01a5fed7783edf182936bc660efd8c0d9e7f8fbcf7f5cdcc661c01',
  legacy:'a03edd17fbbf890a6d812d0f7c807fdd4760d23554d70c86910735d961ab4dc9'
})){
  const text=fs.readFileSync(new URL(name+'.sha256',import.meta.url),'utf8')
  assert.equal(sha(text),hash)
  for(const line of text.trim().split('\n')){
    const [,digest,file]=line.match(/^([0-9a-f]{64})  dist\/(.+)$/)
    assert.equal(sha(fs.readFileSync('/work/inputs/N/'+file)),digest,file)
    retained.add(file)
  }
}
const changes={}
let emitted=0
const result=program.emit(undefined,(output,code)=>{
  const name=path.relative(cwd+'/dist',output)
  const pin=pending.get(name)
  assert.ok(pin,name)
  pending.delete(name)
  emitted++
  const previous=fs.readFileSync('/work/inputs/C/'+name)
  assert.equal(sha(previous),pin.sha256,name)
  if(sha(code)===pin.sha256)return
  if(name.endsWith('.js')){
    const probe=healthFix('C',name,previous)
    assert.notEqual(probe,previous,name)
    assert.equal(sha(normalize(code)),sha(normalize(probe.toString())),name)
  }
  changes[name]=Buffer.from(code).toString('base64')
})
assert(!result.emitSkipped)
assert.deepEqual(result.diagnostics,[])
assert(pending.delete('phase-read-manifest.json'))
for(const [file,pin] of pending){
  assert(retained.has(file),file)
  if(file==='services/investment-workflow/currentAdviceReadKernel.js'){
    assert.equal(sha(fs.readFileSync('/work/inputs/N/'+file)),'aaa23f9d456e3f484fdf465f80038c508b127260b8b884c10af6c0cef60177c9')
    assert.equal(pin.sha256,'9f9a6830e81fd264044aea9cc30efd10f0fcee14ee84dd80fa05186a0974e4e2')
  }else assert.equal(sha(fs.readFileSync('/work/inputs/N/'+file)),pin.sha256,file)
  assert.equal(sha(fs.readFileSync('/work/inputs/C/'+file)),pin.sha256,file)
}
console.error(JSON.stringify({inputs:fileNames.length,emitted,retained:pending.size,changed:Object.keys(changes)}))
if(process.argv[2]==='--pipe')process.stdout.write(JSON.stringify(changes))
