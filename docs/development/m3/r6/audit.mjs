import ts from './node_modules/typescript/lib/typescript.js'
import {readFileSync,existsSync} from 'node:fs'
import {resolve,dirname,relative} from 'node:path'
const base=resolve('build.ready')
function fail(...details){console.error(...details);process.exitCode=1}
function parse(p){return ts.createSourceFile(p,readFileSync(p,'utf8'),ts.ScriptTarget.Latest,true)}
function names(module){
 const found=new Set()
 for(const stmt of parse(module).statements){
   if(ts.isExportDeclaration(stmt)) for(const spec of stmt.exportClause?.elements??[])found.add(spec.name.text)
   if(!stmt.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))continue
   if(stmt.name)found.add(stmt.name.text)
   if(ts.isVariableStatement(stmt))for(const decl of stmt.declarationList.declarations) found.add(decl.name.text)
 }
 return found
}
for(const file of readFileSync('legacy.sha256','utf8').trimEnd().split('\n').map(l=>resolve(base,l.slice(71)))){
 for(const stmt of parse(file).statements){
   if(!ts.isImportDeclaration(stmt)||!stmt.moduleSpecifier.text.startsWith('.'))continue
   const module=resolve(dirname(file),stmt.moduleSpecifier.text)
   if(!existsSync(module)){fail('absent',module);continue}
   const exports=names(module)
   const missing=(stmt.importClause?.namedBindings?.elements??[]).map(spec=>(spec.propertyName??spec.name).text).filter(name=>!exports.has(name))
   if(missing.length)fail(relative(base,file),relative(base,module),missing.join(' '))
 }
}
if(process.argv.includes('--surface')){
  const {readdirSync}=await import('node:fs')
  for(const file of readdirSync('N/backend/dist',{recursive:true})){
    if(!file.endsWith('.js')||file.endsWith('.test.js'))continue
    if(!existsSync(resolve(base,file))) {fail('missing file',file);continue}
    const modern=names(resolve(base,file))
    const removed=[...names(resolve('N/backend/dist',file))].filter(k=>!modern.has(k))
    if(removed.length) fail(file,removed.join(' '))
  }
}
