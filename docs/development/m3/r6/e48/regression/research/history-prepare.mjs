// Derive only the history reader from the already reviewed C60 assembly.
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
export async function prepare(work) {
  const prior = await observedInputs(work,'C60')
  for (const [name,bytes] of Object.entries(prior)) read(root(work)+'scope-62/'+name,sha(bytes))
  const tests = work+'/d47/final/C/backend/tests/'
  read(tests+'r6switchServer.ts',server)
  read(tests+'retire19/drain.fixture',drainPin)
  assert.equal(sha(prior['entry.sh']),entry)
  const data = {'history-http.mjs':local('history-http.mjs'),'history-input.mjs':inputs(work)}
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
    'history="$tools"\n[[ "$(realpath -e "$history")" = "$history" ]]\ndelta="$(dirname "$tools")/scope-62"')
  script = once(script,'[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    place.join('\n'))
  execFileSync('bash',['-n'],{input:script})
  execFileSync('bash',['-n'],{input:script.split("bash -eu -c '\n")[1].split("\n' e48 ")[0]})
  data['entry.sh'] = Buffer.from(script)
  return data
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode] = process.argv
  assert.equal(process.argv.length,6)
  assert.match(batch,/^scope-\d{2}$/)
  const data = await prepare(work)
  await stageTools(work,space,batch,mode,()=>data,'history-http.mjs')
}
