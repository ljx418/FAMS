// Prepare an isolated controller from the accepted #38 tools and a pinned candidate.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { sourceLedger } from '../release/image-source.mjs'
import { candidateIdentity, reviewInputs } from '../release/candidate-review.mjs'
import { replaceHtmlMaps, review60 } from '../release/candidate60.mjs'
import { accepted84 } from '../release/core-review.mjs'
import { review65, review69, review73 } from '../release/candidate65.mjs'
import * as historySchema from '../regression/research/history-schema.mjs'
import { deriveCandidate } from '../release/candidate48.mjs'
import { rollbackIdentity } from '../release/identity.mjs'
import { stageTools } from '../release/stage-tools.mjs'
import * as assignment from '../regression/position/assignment-build.mjs'
import * as conflict from '../regression/position/analysis-conflict.mjs'
import { scopeInputs } from './scope-prepare.mjs'
import { drainPin, withClock } from './observe.mjs'

const driver = 'e48-control-k11.mjs'
// C84 的 planCoordination 后像：core-scope 的 patchSource 只钉前像，后像由控制器钉死。
const C84_SCOPE_AFTER = '2b4dfe6cc94417aca7a9d6990a72d75c1d2875f326a675c592696d1ffa38567b'
const local = (file, hash) => read(fileURLToPath(new URL(file, import.meta.url)), hash)
function once(text, from, to) {
  const pieces = text.split(from)
  assert.equal(pieces.length, 2, from)
  return pieces.join(to)
}

function overlay(manifest, source, wire, id) {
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
  assert.equal(inputs.length, { C48:5, C60:8, C65:9, C69:9, C73:9, C84:10 }[id])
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
      'node "$tools/e48-layer-cli.mjs" "$r/work/'+p+'" --label '+id.toLowerCase()+'-'+(i?'input':'runtime')+
      ' --expect '+C.digest+' --files '+C.files+' --bytes '+C.bytes),
    'export E48_G5_DIGEST='+C.digest+' E48_G5_BYTES='+C.bytes+' E48_G5_FILES='+C.files,
  ].join('\n')
}

// The old slots and ledger still have to pass before the candidate is mounted.
function typedOverlay(original, id) {
  let text = once(original.toString(), "import * as conflict", "import * as view from './transition-readback.mjs'\nimport * as conflict")
  const gate = '    assert.equal(sha(next), pair[1], name)'
  text = once(text, gate, `    const target = Object.keys(view.inputs).find(key => name === 'src/services/review/' + key + '.ts')
    if (target) {
      assert.equal(sha(next), view.inputs[target])
      next = Buffer.from(view.patchSource(next.toString()))
    }
` + gate)
  const withHistory = ['C65','C69','C73'].includes(id)
  if (withHistory) {
    const target = 'src/' + historySchema.unit + '.ts'
    let source = 'historicalReads(next.toString())'
    if (id !== 'C65') source = 'localHistory('+source+')'
    if (id === 'C73') source = 'withScheduler('+source+')'
    text = once(text, gate, '    if (name === ' + JSON.stringify(target) +
      ') next = Buffer.from(' + source + ')\n' + gate)
    text += '\n' + historySchema.historicalReads.toString() + '\n'
    if (id !== 'C65') text += historySchema.localHistory.toString() + '\n'
    if (id === 'C73') text += historySchema.withScheduler.toString() + '\n'
  }
  const withCore = id === 'C84'
  if (withCore) {
    text = once(text, "import * as view from './transition-readback.mjs'\nimport * as conflict",
      "import * as stage from './stage-no-action.mjs'\nimport * as scope from './core-scope.mjs'\nimport * as view from './transition-readback.mjs'\nimport * as conflict")
    text = once(text, gate, [
      "    if (name === 'src/platform/account-context/ppStageEvidence.ts') {",
      "      assert.equal(typeof stage.patchSource, 'function', 'stage-no-action API')",
      "      assert.equal(sha(next), stage.sourceBefore, name)",
      "      next = Buffer.from(stage.patchSource(next.toString()))",
      "      assert.equal(sha(next), stage.sourceAfter, name)",
      "    }",
      "    if (name === 'src/platform/account-context/planCoordination.ts') {",
      "      assert.equal(typeof scope.patchSource, 'function', 'core-scope API')",
      "      assert.equal(sha(next), scope.PINNED, name)",
      "      next = Buffer.from(scope.patchSource(next.toString()))",
      "      assert.equal(sha(next), '" + C84_SCOPE_AFTER + "', name)",
      "    }",
    ].join('\n') + '\n' + gate)
  }
  text = once(text, 'assert.equal(changed, 5)', 'assert.equal(changed, ' + (withCore ? 10 : withHistory ? 9 : 8) + ')')
  const post = '  const post = Buffer.from(JSON.stringify(ledger))'
  text = once(text, post, '  replaceHtmlMaps(ledger)\n' + (withCore ? '  replacePlanCoordinationMaps(ledger)\n' : '') + post)
  let tail = once(text, 'E48_C48_COMPILED ', 'E48_' + id + '_COMPILED ') + '\n' + replaceHtmlMaps.toString() + '\n'
  if (withCore) tail += replacePlanCoordinationMaps.toString() + '\n'
  return Buffer.from(tail)
}

// C84 追加的一对映射翻转：与 C60 的 replaceHtmlMaps 同形，只处理 planCoordination 的两张映射。
function replacePlanCoordinationMaps(rows) {
  for (const ext of ['.js.map', '.d.ts.map']) {
    const name = 'backend/dist/platform/account-context/planCoordination' + ext
    const hits = rows.filter(row => row.path === name)
    assert.equal(hits.length, 1)
    const [row] = hits
    assert.deepEqual([row.forward, row.rollback], ['equal', 'equal'])
    assert.deepEqual(row.N, row.R)
    assert(row.C && row.N && row.C.sha256 !== row.N.sha256)
    row.forward = row.rollback = 'replace'
  }
}

function bindStorage(data, prior, manifest) {
  const { N, C, R, add, save } = manifest.slots
  const kib = N.kib4 + C.kib4 + add.kib4
  assert.equal(kib, R.kib4 + C.kib4 + save.kib4)
  const counts = JSON.stringify([N,C,R,add,save].map(slot => slot.files))
  const slots = once(data['slots.mjs'].toString(), '[2759,2148,2804,60,15]', counts)
  data['slots.mjs'] = Buffer.from(once(slots, 'assert.equal(kib,80856)', 'assert.equal(kib,' + kib + ')'))
  const live = once(data['compact-live.mjs'].toString(), JSON.stringify(prior.budget), JSON.stringify(manifest.budget))
  data['compact-live.mjs'] = Buffer.from(once(live, 'assert.equal(kib,' + prior.budget.kib + ')',
    'assert.equal(kib,' + manifest.budget.kib + ')'))
}

export async function observedInputs(work, id = 'C48') {
  assert(['C48','C60','C65','C69','C73','C84'].includes(id))
  const typed = id !== 'C48'
  const old = await scopeInputs(work)
  for(const [file, data] of Object.entries(old))
    read(work+'/e48/plan-a-integration/scope-38/'+file, sha(data))
  const prior = rollbackIdentity()
  const history = { C65:review65, C69:review69, C73:review73 }[id]
  const manifest = id === 'C84' ? await accepted84(work) : history ? await history(work) : typed ? await review60(work) : candidateIdentity()
  if (!typed) {
    assert.deepEqual((await deriveCandidate(await reviewInputs(work))).manifest, manifest)
    assert.deepEqual(prior.budget, manifest.budget)
  }
  for (const key of ['N','R']) assert.deepEqual(prior[key],manifest[key])
  assert.equal(prior.contract.rows.sha256,manifest.ledgerBefore)
  assert.equal(prior.contract.rows.bytes, 1114787)
  assert.equal(manifest.contract.rows.bytes, id === 'C84' ? 1114804 : typed ? 1114796 : 1114787)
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
  const control = local('control-overlay.mjs','c55cd705ecaba03c0910e32f4e8dee268be3dbfa9a1002042b206c9c64c0fba4')
  const extra = {}
  if (typed) {
    const file = work + '/e48/plan-a-integration/source-61/transition-readback.mjs'
    extra['transition-readback.mjs'] = read(file, '8cce63c1eea927994ee8c08fe102378eee61a492202b73339c090b52d84ba0bd')
    const { inputs } = await import(pathToFileURL(file))
    const targets = {
      "r4PositionProjection": "046218fb433beb3f7416da7522b1ee32a1a15ffa0035bdc8523f3c9004969d64",
      "dailyReviewWorkflowService": "e048b3c70db8c4316b644ce0561ad4cb10a49045cb7edd5ba015319e436fbb3a",
      "dailyReviewHtmlService": "d92ddfcc546cdf4e4dd6a737ef7ee3994f4b9b11e2e187a025a3517252b5fc8f"
    }
    assert.deepEqual(Object.keys(targets).sort(), Object.keys(inputs).sort())
    for (const [key, hash] of Object.entries(targets)) {
      const pair = source['src/services/review/' + key + '.ts']
      assert.deepEqual(pair, [inputs[key], inputs[key]])
      pair[1] = hash
    }
  }
  if (history) {
    const pair = source['src/' + historySchema.unit + '.ts']
    assert.deepEqual(pair, [historySchema.before,historySchema.before])
    pair[1] = id === 'C73' ? historySchema.schedulerAfter : id === 'C69' ? historySchema.localAfter : historySchema.after
  }
  if (id === 'C84') {
    const stageFile = '../regression/position/stage-no-action.mjs'
    const scopeFile = '../regression/volatile/core-scope.mjs'
    extra['stage-no-action.mjs'] = local(stageFile, 'e6a4f344bcb28bf6a34661e8212fd62505804e81a6fe4992bc0401b660c67369')
    extra['core-scope.mjs'] = local(scopeFile, 'e7b0011d2b1688e493fc75e8cd7634c47ad0892449d67e2d5e857cc5c2f36ae7')
    const stage = await import(pathToFileURL(fileURLToPath(new URL(stageFile, import.meta.url))))
    const scope = await import(pathToFileURL(fileURLToPath(new URL(scopeFile, import.meta.url))))
    assert.equal(typeof stage.patchSource, 'function', 'stage-no-action API')
    assert.equal(typeof scope.patchSource, 'function', 'core-scope API')
    assert.match(stage.sourceBefore, /^51f94b33[a-f0-9]{56}$/)
    assert.match(stage.sourceAfter, /^84c9f648[a-f0-9]{56}$/)
    assert.match(scope.PINNED, /^e4c36ace[a-f0-9]{56}$/)
    assert.match(C84_SCOPE_AFTER, /^2b4dfe6c[a-f0-9]{56}$/)
    const stagePair = source['src/platform/account-context/ppStageEvidence.ts']
    const scopePair = source['src/platform/account-context/planCoordination.ts']
    assert(Array.isArray(stagePair), 'ppStageEvidence 源条目缺失')
    assert(Array.isArray(scopePair), 'planCoordination 源条目缺失')
    assert.equal(stagePair[0], stage.sourceBefore, 'ppStageEvidence 前像')
    assert.equal(scopePair[0], scope.PINNED, 'planCoordination 前像')
    stagePair[1] = stage.sourceAfter
    scopePair[1] = C84_SCOPE_AFTER
  }
  const root = work+'/d47/final/C/backend/tests/retire19/'
  const observed = withClock(old[driver], read(root+'drain.fixture',drainPin))
  const { fixture } = observed
  const wire = { before:drainPin, next:fixture.toString() }
  const delta = {
    ...extra,
    'control-overlay.mjs': typed ? typedOverlay(control,id) : control,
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
    ['f02f6356…',manifest.C.digest.slice(0,8)+'…'], ['24,982,298',manifest.C.bytes.toLocaleString('en-US')],
    ['e48-k11lr-control-ncrc','e48-'+id.toLowerCase()+'-control-ncrc'], ['E48_K11LR_CONTROL ','E48_'+id+'_CONTROL '],
  ]) code = once(code, from, to)
  if (typed) {
    code = once(code, 'const V4_ROWS_BYTES = 1114787', 'const V4_ROWS_BYTES = ' + manifest.contract.rows.bytes)
    code = once(code, '/ 1114787 B）', '/ ' + manifest.contract.rows.bytes + ' B）')
  }
  const data = {...old, ...delta, [driver]:Buffer.from(code.replaceAll('K11 钉死',id+' 钉死').replace('K11 同轮',id+' 同轮'))}
  for (const name of ['runtime-k11.mjs','slots.mjs'])
    data[name] = Buffer.from(once(old[name].toString(),manifest.ledgerBefore,manifest.contract.rows.sha256))
  if (typed) bindStorage(data, prior, manifest)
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
  script = once(script,'\nset +e\n','\n'+overlay(manifest,source,fixture,id)+'\nset +e\n')
  execFileSync('bash',['-n'],{input:script})
  execFileSync('bash',['-n'],{input:script.split("bash -eu -c '\n")[1].split("\n' e48 ")[0]})
  data['entry.sh'] = Buffer.from(script)
  return data
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,space,batch,mode,id] = process.argv
  assert(process.argv.length === 6 || (process.argv.length === 7 && ['C60','C65','C84'].includes(id)))
  assert.match(batch,/^scope-\d{2}$/)
  const data = await observedInputs(work, id)
  await stageTools(work,space,batch,mode,()=>data,driver)
}
