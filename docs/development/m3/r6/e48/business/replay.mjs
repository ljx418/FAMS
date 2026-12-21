// Run only in the same disposable K11 candidate jail as the original source matrix.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { pins } from './replay-pins.mjs'

const base = '/work/C/backend'
const mode = process.argv[2]
const tests = {vol:'r6vol.test.ts', pos:'r6journeyPositionObserved.test.ts', write:'r6positionWrite.test.ts'}
assert(Object.hasOwn(tests,mode))
assert.equal(import.meta.url,'file:///work/e48-tools/replay.mjs')
assert.equal(process.cwd(),base)
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE,'1')
assert.equal(process.env.FAMS_TEST_ISOLATED_DB,'1')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH,'/work/C/test.db')
assert.equal(fs.lstatSync('/work/C/test.db',{throwIfNoEntry:false}),undefined)
assert.equal(fs.statfsSync('tests').type,0x01021994)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const load = createRequire(base + '/package.json')
const compiler = load.resolve('typescript')
assert.equal(sha(fs.readFileSync(compiler)),'3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
const ts = load(compiler)

// Compare the normal attached application against the original direct reader,
// before the fixture intentionally mutates transactions and calendars.
function checkAttached(source) {
  const once = (before, after) => {
    assert.equal(source.split(before).length,2)
    source = source.replace(before, () => after)
  }
  once('  const detach=registerVolatilityLedgerReader(sources)','  let detach=registerVolatilityLedgerReader(sources)')
  const anchor = '  const stored=await run()'
  once(anchor,anchor+'\n'+String.raw`  detach()
  assert.equal((await run()).volatilityAudit.denied,'VOL_LEDGER_REQUIRED')
  const {default:FastifyReplay}=await import('fastify')
  const {registerNormalAccountApplication}=await import('../dist/platform/account-context/normalRegistration.js')
  const {loadNormalSources}=await import('../dist/platform/account-context/normalSources.js')
  const app=FastifyReplay()
  try {
    const runtime=await registerNormalAccountApplication(app,{
      mode:'attached',database:db,clock:()=>new Date(+now),syntheticControl:true,brokerLedger:control,
      authenticatedGrants:new Map([['fixture',grants[0]]]),
      entryPolicy:{trustedOrigins:[],sessionCookieName:null},
      load:()=>loadNormalSources({syntheticControl:true},now)
    })
    await app.ready()
    assert.ok(runtime?.application)
    assert.throws(()=>registerVolatilityLedgerReader(sources),/VOL_READER_CONFLICT/)
    const via=await run()
    assert.equal(via.volatilityAudit.denied,undefined)
    assert.deepEqual(via.volatilityAudit,stored.volatilityAudit)
    assert.deepEqual(via.manualOrderDrafts,stored.manualOrderDrafts)
  } finally {
    await app.close()
  }
  assert.equal((await run()).volatilityAudit.denied,'VOL_LEDGER_REQUIRED')
  detach=registerVolatilityLedgerReader(sources)
  t.after(detach)
  console.log('E48_REPLAY_VOL attached=equal before=absent after=absent')`)
  return source
}

const outputs = new Map()
const modules = new Map()
function copy(name) {
  if (outputs.has(name)) return
  assert(Object.hasOwn(pins,name))
  const file = base+'/tests/'+name
  assert.equal(fs.realpathSync(file),file)
  let source=fs.readFileSync(file,'utf8')
  assert.equal(sha(source),pins[name])
  const output = base+'/tests/e48-'+name
  outputs.set(name,output)
  if (name === tests.vol) source = checkAttached(source)
  const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true)
  assert.equal(tree.parseDiagnostics.length,0)
  const edits=[]
  function visit(node) {
    let target
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) target=node.moduleSpecifier
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      target=node.arguments[0]
    if (target) {
      assert(ts.isStringLiteral(target))
      const path=target.text
      if (path.startsWith('./')) {
        assert.match(path,/^\.\/[\w.]+\.js$/)
        copy(path.slice(2,-3)+'.ts')
        edits.push([target,'./e48-'+path.slice(2)])
      } else if (path.startsWith('../')) {
        assert.match(path,/^\.\.\/(?:src|dist)\/[\w/-]+\.js$/)
        const installed=path.replace('../src/','../dist/')
        const module=base+'/'+installed.slice(3)
        assert.equal(fs.realpathSync(module),module)
        modules.set(installed,sha(fs.readFileSync(module)))
        edits.push([target,installed])
      }
    }
    ts.forEachChild(node,visit)
  }
  visit(tree)
  for(const [node,path] of edits.reverse())
    source=source.slice(0,node.getStart(tree))+JSON.stringify(path)+source.slice(node.end)
  assert(!source.includes('../src/'))
  fs.writeFileSync(output,source,{flag:'wx',mode:0o400})
}
copy(tests[mode])
assert(modules.size>0)
console.log('E48_REPLAY '+JSON.stringify({mode,fixtures:[...outputs.keys()].sort(),modules:modules.size,
  code:sha(JSON.stringify([...modules].sort())),copies:sha(JSON.stringify([...outputs.values()].sort().map(f=>sha(fs.readFileSync(f)))))}))
const proc=spawnSync(process.execPath,['--enable-source-maps','--import','tsx','--test',
  '--test-reporter=tap',outputs.get(tests[mode])],{timeout:120000,stdio:'inherit'})
assert.ifError(proc.error)
assert.equal(proc.signal,null)
assert.equal(proc.status,0)
