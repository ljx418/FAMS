// Prepare a new isolated controller overlay from the accepted #38 tools and C48 contract.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { sourceLedger } from '../release/image-source.mjs'
import { candidateIdentity, reviewInputs } from '../release/candidate-review.mjs'
import { deriveCandidate } from '../release/candidate48.mjs'
import { rollbackIdentity } from '../release/identity.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import * as assignment from '../regression/position/assignment-build.mjs'
import * as conflict from '../regression/position/analysis-conflict.mjs'
import { scopeInputs } from './scope-prepare.mjs'
import { drainPin, withClock } from './observe.mjs'

const driver = 'e48-control-k11.mjs'
const local = (file, hash) => read(fileURLToPath(new URL(file, import.meta.url)), hash)
function once(text, from, to) {
  const pieces = text.split(from)
  assert.equal(pieces.length, 2, from)
  return pieces.join(to)
}

function overlay(manifest, source, wire) {
  const { C, changes, contract } = manifest
  const bind = (file, target, hash) => {
    for (const name of [file, target]) {
      assert.match(name, /^[\w./-]+$/)
      assert(!name.includes('..'))
    }
    assert.match(hash, /^[a-f0-9]{64}$/)
    return 'bind_post ' + file + ' ' + target + ' ' + hash
  }
  const inputs = Object.entries(source).filter(([, [before, after]])=>before !== after)
  assert.equal(inputs.length, 5)
  const start = 'timeout 135 /usr/sbin/chroot "$r" bash -eu -c "cd /work/C/backend; exec node --max-old-space-size=2600 /work/e48-tools/control-overlay.mjs '
  return [
    '[[ $# = 5 && $1 = node && $2 = --import && $3 = tsx && $4 = /work/e48-tools/e48-control-k11.mjs && $5 = diagnose ]]',
    'bind_post(){',
    '  local src="$r/tmp/control-overlay/$1" dst="$r/work/$2"',
    '  [[ -f $src && ! -L $src && -f $dst && ! -L $dst ]]',
    '  [[ "$(realpath -e "$src")" = "$src" && "$(realpath -e "$dst")" = "$dst" ]]',
    '  mount --bind "$src" "$dst"',
    '  mount -o remount,bind,ro,nosuid,nodev "$dst"',
    '  [[ "$(sha256sum "$dst" | cut -d" " -f1)" = "$3" ]]',
    '}',
    start + 'sources"',
    ...inputs.map(([name,[,hash]])=>bind(name,'C/backend/'+name,hash)),
    start + 'build"',
    ...changes.flatMap(({name,after})=>[
      bind('dist/'+name,'C/backend/dist/'+name,after.sha256),
      bind('dist/'+name,'inputs/C/'+name,after.sha256),
    ]),
    bind('drain.ts','C/backend/tests/r6transactionDrain.ts',sha(wire)),
    bind('rows.json','C/backend/tests/retire19/rows.json',contract.rows.sha256),
    'echo "E48_G6_LEDGER_INSTALLED $(sha256sum "$r/work/C/backend/tests/retire19/rows.json" | cut -d" " -f1)"',
    ...['C/backend/dist','inputs/C'].map((p,i) =>
      'node "$tools/e48-layer-cli.mjs" "$r/work/'+p+'" --label c48-'+(i?'input':'runtime')+
      ' --expect '+C.digest+' --files '+C.files+' --bytes '+C.bytes),
    'export E48_G5_DIGEST='+C.digest+' E48_G5_BYTES='+C.bytes+' E48_G5_FILES='+C.files,
  ].join('\n')
}

export async function observedInputs(work) {
  const old = await scopeInputs(work)
  for(const [file, data] of Object.entries(old))
    read(work+'/e48/plan-a-integration/scope-38/'+file, sha(data))
  const prior = rollbackIdentity()
  const manifest = candidateIdentity()
  assert.deepEqual((await deriveCandidate(await reviewInputs(work))).manifest, manifest)
  for(const key of ['N','R','budget']) assert.deepEqual(prior[key],manifest[key])
  assert.equal(prior.contract.rows.sha256,manifest.ledgerBefore)
  assert.equal(prior.contract.rows.bytes,manifest.contract.rows.bytes)
  const { files, summary } = await sourceLedger(work)
  assert.equal(summary.sha256,'ac9dc5d445b1992171d41256b3a65df9e3ac707beffc8a45635fb9ec29d3e175')
  const source = {}
  for(const [name, pin] of Object.entries(files)) {
    if (!name.startsWith('backend/src/')) continue
    const fix = [assignment, conflict].find(m=>m.TARGET === 'C/'+name)
    if (fix) assert.equal(pin.sha256, fix.BEFORE)
    source[name.slice(8)] = [pin.sha256, fix?.AFTER ?? pin.effective?.sha256 ?? pin.sha256]
  }
  assert.equal(Object.keys(source).length, 430)
  const root = work+'/d47/final/C/backend/tests/retire19/'
  const observed = withClock(old[driver], read(root+'drain.fixture',drainPin))
  const { fixture } = observed
  const wire = { before:drainPin, next:fixture.toString() }
  const delta = {
    'control-overlay.mjs':local('control-overlay.mjs'),
    'control-inputs.mjs':Buffer.from('export const { manifest, source, wire } = '+JSON.stringify({manifest,source,wire})+'\n'),
    'assignment-build.mjs':local('../regression/position/assignment-build.mjs','323a39b9a6087eec1e089c7a7b0d21ce6b9653884a88d5e23b39f64568616854'),
    'analysis-conflict.mjs':local('../regression/position/analysis-conflict.mjs','2de9134d6d64a94351c12f3e82e147bf3963e4c5ef220dc9c7e77cf5dce1617a'),
  }
  for (const name of ['health-fix.mjs','lease-fix.mjs'])
    delta[name] = read(root+'frontend/'+name, files['build/'+name].sha256)
  let code = observed.driver.toString()
  for (const [from,to] of [
    [manifest.ledgerBefore,manifest.contract.rows.sha256],
    ['fa5d3fee /',manifest.contract.rows.sha256.slice(0,8)+' /'],
    [prior.C.digest,manifest.C.digest], [String(prior.C.bytes),String(manifest.C.bytes)],
    ['f02f6356…','d1283c64…'], ['24,982,298','24,983,347'],
    ['e48-k11lr-control-ncrc','e48-c48-control-ncrc'], ['E48_K11LR_CONTROL ','E48_C48_CONTROL '],
  ]) code = once(code, from, to)
  const data = {...old, ...delta, [driver]:Buffer.from(code.replaceAll('K11 钉死','C48 钉死').replace('K11 同轮','C48 同轮'))}
  for (const name of ['runtime-k11.mjs','slots.mjs'])
    data[name] = Buffer.from(once(old[name].toString(),manifest.ledgerBefore,manifest.contract.rows.sha256))
  let script = old['entry.sh'].toString()
  const copies = []
  for (const [name, bytes] of Object.entries(data)) {
    if (!name.endsWith('.mjs')) continue
    execFileSync(process.execPath,['--input-type=module','--check'],{input:bytes})
    if (Object.hasOwn(delta,name)) {
      const src = '"$delta/'+name+'"', dst = '"$tools/'+name+'"'
      copies.push('[[ -f '+src+' && ! -L '+src+' ]]','cp '+src+' '+dst,
        '[[ "$(sha256sum '+dst+' | cut -d" " -f1)" = "' + sha(bytes) + '" ]]')
    } else if (bytes !== old[name]) script = once(script,sha(old[name]),sha(bytes))
  }
  script = once(script,'r=/tmp/root',copies.join('\n')+'\nr=/tmp/root')
  script = once(script,'echo "E48_G6_LEDGER_INSTALLED ','echo "E48_G6_LEDGER_PRIOR ')
  script = once(script,'\nset +e\n','\n'+overlay(manifest,source,fixture)+'\nset +e\n')
  execFileSync('bash',['-n'],{input:script})
  execFileSync('bash',['-n'],{input:script.split("bash -eu -c '\n")[1].split("\n' e48 ")[0]})
  data['entry.sh'] = Buffer.from(script)
  return data
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode] = process.argv
  assert.match(batch,/^scope-\d{2}$/)
  const data = await observedInputs(work)
  await stageTools(work,space,batch,mode,()=>data,driver)
}
