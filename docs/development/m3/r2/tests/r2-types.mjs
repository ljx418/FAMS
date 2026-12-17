import ts from 'typescript'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
assert.equal(process.cwd(),'/work/C/backend')
const old='/work/N/backend/'
const files=readdirSync('src',{recursive:true}).filter(p=>p.endsWith('.ts')).map(p=>'src/'+p)
  .filter(p=>!existsSync(old+p)||!readFileSync(p).equals(readFileSync(old+p)))
const options={strict:true,skipLibCheck:true,noEmit:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,
  moduleResolution:ts.ModuleResolutionKind.Bundler,esModuleInterop:true,resolveJsonModule:true,types:['node']}
function check(prefix){
  const roots=files.map(p=>prefix+p).filter(p=>existsSync(p))
  const program=ts.createProgram(roots,options)
  const found=[]
  for(const file of roots){
    const source=program.getSourceFile(file)
    for(const d of [...program.getSyntacticDiagnostics(source),...program.getSemanticDiagnostics(source)]){
      const text=ts.flattenDiagnosticMessageText(d.messageText,' ').replaceAll(/\/work\/[CN]\//g,'/')
      found.push({key:file.slice(prefix.length)+':'+d.code+':'+text,line:source.getLineAndCharacterOfPosition(d.start).line+1})
    }
  }
  return found
}
const before=check(old)
const after=check('')
console.log({files:files.length,before:before.length,after:after.length})
for(const issue of after){
  const index=before.findIndex(oldIssue=>oldIssue.key===issue.key)
  if(index>=0)before.splice(index,1)
  else { console.error(issue.line,issue.key.slice(0,300));process.exitCode=1 }
}
