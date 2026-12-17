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
for(const file of sources){
  const result=program.emit(program.getSourceFile(file),(output,code)=>{
    if(!output.endsWith('.js'))return
    const name=path.relative(cwd+'/dist',output)
    const probe=healthFix('C',name,fs.readFileSync('/work/inputs/C/'+name))
    assert.equal(sha(normalize(code)),sha(normalize(probe.toString())),name)
    console.log(JSON.stringify({name,compiled:sha(code),probe:sha(probe)}))
  })
  assert(!result.emitSkipped)
  assert.deepEqual(result.diagnostics,[])
}
console.log({files:fileNames.length,strict:options.strict,diagnostics:diagnostics.length})
