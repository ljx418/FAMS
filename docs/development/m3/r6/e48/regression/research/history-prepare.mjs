// The serial runs add invalidation controls after the timed reader.
// Each concurrent probe reuses its own verified serial assembly inputs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../../integration/plan.mjs'
import { stageTools } from '../../release/stage-tools.mjs'
import { observedInputs } from '../../controller/observe-prepare.mjs'
import { drainPin } from '../../controller/observe.mjs'

const local = (name, pin) => read(fileURLToPath(new URL(name, import.meta.url)), pin)
const server = '252fb2c90ff44e662843dd4247239a4f0800bfa308af261a30e5a5bde7a0c94b'
const entry = '982513d70a2c277c6c87b7debdff9c269ecf6a065ead85adddc9f015d37be043'
const root = work => work + '/e48/plan-a-integration/'
export function projections(work) {
  const pipe = read(root(work)+'source-result-61/fams-d47f-e48-source-61-20261222T014823Z-2676257.log.pipe',
    'b3fe750ef0405fb21c8c03bbddb74dcc888fc2a7480e8db29185188bd9bf2f1b')
  const rows = pipe.toString().split('\n').filter(x=>/^# \{"id":"(classic|v3|v4)"/.test(x)).map(x=>JSON.parse(x.slice(2)))
  assert.deepEqual(rows.map(r=>r.id), ['classic','v3','v4'])
  return rows
}

function inputs(work) {
  const source = local('r6researchSuite.ts','f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92')
  const lines = source.toString().split('\n')
  return Buffer.from([
    "import { gzipSync } from 'node:zlib'",
    'export const expected = ' + JSON.stringify(projections(work)),
    'export function historyRows(detailSha256) {',
    "  const access = {userId:'default'}",
    ...lines.slice(71,84).map(line=>line.replace('version: number','version')),
    ...lines.slice(85,89),
    '  return legacy',
    '}','',
  ].join('\n'))
}

function once(s, from, to) {
  assert.equal(s.split(from).length,2,from)
  return s.replace(from,()=>to)
}
function controls(work, data, trace, launcher, profile) {
  const code = read(work+'/d47/final/build.ready/index.js',
    'c8eb98412b126a2449074d8a05f27d3736f2009721002b7e5b45f8d39a272d67').toString()
  const start = code.indexOf('function pinDatabase(')
  const end = code.indexOf('async function start()')
  assert(start > 0 && end > start)
  data['history-fences.mjs'] = Buffer.from([
    "import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'",
    code.slice(start,end),
    'export { pinDatabase, bindWriterFence }','',
  ].join('\n'))
  if (profile === 'identity60') return identityProbe(data)
  if (profile === 'scheduler69') {
    const core = data['history-http.mjs'].toString()
    const stop = core.indexOf("for (const order of ['NC','CN'])")
    assert(stop > 0)
    data['history-http.mjs'] = Buffer.from(core.slice(0,stop) + [
      "const { inspectScheduler } = await import('./history-scheduler.mjs')",
      "await inspectScheduler({db,expected,hash,unchanged,vacant})",
      "unchanged(); vacant(); report({original,completed:0,reads:0})", '',
    ].join('\n'))
    data['history-scheduler.mjs'] = local('history-scheduler.mjs')
    return
  }
  if (trace) {
    data['history-phases.mjs'] = local('history-phases.mjs')
    data['history-server.mjs'] = trace.traceLaunch(launcher.toString())
    data['history-http.mjs'] = trace.traceReader(data['history-http.mjs'].toString())
    return
  }
  data['history-guards.mjs'] = local('history-guards.mjs')
  if (profile === 'C73') {
    data['history-lease-controls.mjs'] = local('history-lease-controls.mjs')
    let guards = data['history-guards.mjs'].toString()
    for (const [line,extra] of [
      ['    await app.register(portfolioBacktestRoutes,{prefix})',
        "    const { schedulerControls } = await import('./history-lease-controls.mjs')\n    const lease = await schedulerControls(app,prisma,db)"],
      ['    accepting = false',"    await lease.deny('stopped')"],
      ['    accepting = true','    await lease.exercise()'],
      ['      await request(1,503,1)',"      await lease.deny('invalid',1)"],
      ['    released = true',"    await lease.deny('unowned')\n    lease.done()"],
    ]) guards = once(guards,'\n'+line+'\n','\n'+line+'\n'+extra+'\n')
    data['history-guards.mjs'] = Buffer.from(guards)
  }
  data['history-http.mjs'] = Buffer.concat([data['history-http.mjs'],Buffer.from(
    "\nconst { checkHistory } = await import('./history-guards.mjs')\nawait checkHistory({db,unchanged,expected,hash,vacant})\n")])
}

function identityProbe(data) {
  const core = data['history-http.mjs'].toString()
  const stop = core.indexOf("for (const order of ['NC','CN'])")
  assert(stop > 0)
  data['history-http.mjs'] = Buffer.from(core.slice(0,stop) + [
    "const { inspectRoute } = await import('./history-phases.mjs')",
    "await inspectRoute({db,expected,hash,unchanged,vacant})",
    "const { probePairs } = await import('./history-identity.mjs')",
    "await probePairs(db)",
    "unchanged(); vacant(); report({original,completed:0,reads:0})", '',
  ].join('\n'))
  data['history-identity.mjs'] = local('history-identity.mjs')
  let text = local('history-phases.mjs','9202c9e882a7dd348f670ed79b4924f2ca54af830e4f1172d64f757c5440c728').toString()
  text = once(text,'const samples = []','const samples = [], files = fileWindow()')
  text = once(text,"probes.push('schema')","files.end(); probes.push('schema')")
  const start = "bindStartupWriter(writerPin,dbPin)\n      app.addHook('onRequest',async()=>{mark()})"
  text = once(text,start,start.replace('mark()','mark(); files.begin()'))
  text = once(text,',writer[0]])',',writer[0],files.take(seq[0],seq[1],writer[0])])')
  text = once(text,'finally { reader.close() }','finally { reader.close(); files.close() }')
  data['history-phases.mjs'] = Buffer.from("import {fileWindow} from './history-identity.mjs'\n"+text)
}

function concurrent(data) {
  const text = data['history-http.mjs'].toString()
  const start = text.indexOf('      for (let i = 0; i < 311; i++)')
  const end = text.indexOf('      assert.equal(version.get().data_version')
  assert(start>0 && end>start)
  const driver = "import { readBatch } from './history-burst.mjs'\n" +
    text.slice(0,start) + '      samples.push(...await readBatch({paths,live,tree,elapsed,legacy,hash,expected}))\n'+text.slice(end)
  data['history-http.mjs'] = Buffer.from(once(driver,'4*311*3','4*131*4'))
  data['history-burst.mjs'] = local('history-burst.mjs')
}

export async function prepare(work,profile='C60') {
  assert(['C60','C65','C69','C73','trace60','identity60','burst69','scheduler69','burst73'].includes(profile))
  const trace = profile === 'trace60' ? await import('./history-trace.mjs') : undefined
  const burst = profile === 'burst69' || profile === 'burst73'
  const use69 = profile==='burst69' || profile==='scheduler69'
  const id = use69 ? 'C69' : profile==='burst73' ? 'C73' : trace || profile === 'identity60' ? 'C60' : profile
  const prior = await observedInputs(work,id)
  const reuse = id==='C60' ? 'scope-62' : use69 ? 'scope-70' : profile==='burst73' ? 'scope-74' : null
  if (use69 || burst) for (const [name,bytes] of Object.entries(prior))
    if (name !== 'entry.sh') read(root(work)+reuse+'/'+name,sha(bytes))
  if (id === 'C60') {
    for (const [name,bytes] of Object.entries(prior)) read(root(work)+'scope-62/'+name,sha(bytes))
    assert.equal(sha(prior['entry.sh']),entry)
  }
  const tests = work+'/d47/final/C/backend/tests/'
  const launcher = read(tests+'r6switchServer.ts',server)
  read(tests+'retire19/drain.fixture',drainPin)
  const data = {
    'history-http.mjs':local('history-http.mjs','e6546c84569735ea50bd94a7025f8384d00d3b25f4292b187b80286e74d4488e'),
    'history-input.mjs':inputs(work),
  }
  if (burst) concurrent(data)
  else if (profile !== 'C60') controls(work,data,trace,launcher,profile)
  const place = [
    '[[ $# = 4 && $1 = node && $2 = --import && $3 = tsx && $4 = tests/history-http.mjs ]]',
    'tests="$r/work/C/backend/tests"',
    '[[ "$(realpath -e "$tests")" = "$tests" ]]',
    '[[ ! -L "$tests/r6switchServer.ts" && "$(sha256sum "$tests/r6switchServer.ts" | cut -d" " -f1)" = '+server+' ]]',
    '[[ ! -L "$tests/retire19/drain.fixture" && "$(sha256sum "$tests/retire19/drain.fixture" | cut -d" " -f1)" = '+drainPin+' ]]',
    '[[ ! -L "$tests/r6transactionDrain.ts" ]]',
    'cp "$tests/retire19/drain.fixture" "$tests/r6transactionDrain.ts"',
  ]
  for (const [name,bytes] of Object.entries(data)) {
    execFileSync(process.execPath,['--input-type=module','--check'],{input:bytes})
    const src = '"$history/'+name+'"', dst = '"$tests/'+name+'"'
    place.push('[[ -f '+src+' && ! -L '+src+' && ! -e '+dst+' && ! -L '+dst+' ]]',
      'cp '+src+' '+dst, '[[ "$(sha256sum '+dst+' | cut -d" " -f1)" = '+sha(bytes)+' ]]')
  }
  let script = once(prior['entry.sh'].toString(),'delta="$tools"',
    'history="$tools"\n[[ "$(realpath -e "$history")" = "$history" ]]\n' +
      (reuse ? 'delta="$(dirname "$tools")/'+reuse+'"' : 'delta="$tools"'))
  script = once(script,'[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    place.join('\n'))
  execFileSync('bash',['-n'],{input:script})
  execFileSync('bash',['-n'],{input:script.split("bash -eu -c '\n")[1].split("\n' e48 ")[0]})
  data['entry.sh'] = Buffer.from(script)
  return reuse ? data : {...prior,...data}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode,id] = process.argv
  assert(process.argv.length === 6 || (process.argv.length === 7 && ['C65','C69','C73','trace60','identity60','burst69','scheduler69','burst73'].includes(id)))
  assert.match(batch,/^scope-\d{2}$/)
  const data = await prepare(work,id)
  await stageTools(work,space,batch,mode,()=>data,'history-http.mjs')
}
