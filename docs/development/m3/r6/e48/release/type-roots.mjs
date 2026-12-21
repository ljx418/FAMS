// Isolate the declaration-map drift on the original source without emitting a new candidate.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const base='/work/C/backend'
const self=fileURLToPath(import.meta.url)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
assert.equal(self,'/work/e48-tools/type-roots.mjs')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
assert(!fs.existsSync('/work/C/test.db'))
const file=base+'/src/mcp/streamableHttp.ts'
assert.equal(sha(fs.readFileSync(file)),'f668526fc329b2208bdb4e10e506c7defea469aacd8082a807133e03e87ce208')
const variant=process.argv[2]
if (!variant) {
  assert.equal(process.cwd(),base)
  for (const mode of ['parent','config']) {
    const result=execFileSync(process.execPath,['--max-old-space-size=2400',self,mode],
      {cwd:'/work/C',encoding:'utf8',timeout:95000})
    console.log('E48_TYPE '+JSON.stringify(JSON.parse(result)))
  }
} else {
  assert.equal(process.cwd(),'/work/C')
  assert(['parent','config'].includes(variant))
  const req=createRequire(base+'/package.json')
  assert.equal(sha(fs.readFileSync(req.resolve('typescript'))),'3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
  const ts=req('typescript')
  const config=base+'/tsconfig.json'
  const raw=ts.readConfigFile(config,ts.sys.readFile)
  assert(!raw.error)
  const {options,errors}=ts.parseJsonConfigFileContent(raw.config,ts.sys,base,{},
    variant==='config'?config:undefined)
  assert.deepEqual(errors,[])
  const host=ts.createCompilerHost(options)
  const types=ts.getAutomaticTypeDirectiveNames(options,host)
  const program=ts.createProgram([file],options,host)
  const source=program.getSourceFile(file)
  assert(source)
  const outputs={}
  const result=program.emit(source,(key,text)=>{outputs[path.basename(key)]={bytes:Buffer.byteLength(text),sha:sha(text)}},
    undefined,true)
  assert(!result.emitSkipped)
  console.log(JSON.stringify({variant,automatic:types.length,node:types.includes('node'),outputs}))
}
