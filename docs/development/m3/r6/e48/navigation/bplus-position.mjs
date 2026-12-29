// Reuse the accepted held-tab diagnostic; replace only the target bindings.
// The two ordinary restarts happen after the sealed build, not in production.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { read, sha } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import { HISTORY_CONTROL_TARGET, isCaptureTarget } from '../controller/history-target.mjs'
import { positionInputs } from './position-prepare.mjs'
import { withInitialPageGate } from './bplus-intents.mjs'
import { applyHistoryPositionStop, historyPositionStopBatch } from './history-position-stop.mjs'

function once(text, pattern, replacement) {
  const sections = text.split(pattern)
  assert.equal(sections.length,2,'unexpected position input: '+pattern)
  return sections.join(replacement)
}

// This is a pure argv test. A caller's BASH_ENV must not run before it.
function selected(condition, args) {
  const result = execFileSync('/bin/bash',
    ['--norc', '-eu', '-c', condition + ' echo yes; else echo no; fi', 'bound', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } })
  assert(result === 'yes\n' || result === 'no\n')
  return result === 'yes\n'
}

// 目标参数化：缺省逐字保持旧 B107 绑定；新目标必须显式给出替换标识与持仓阶段名。
function rebind(script, target, name = 'B107', phase = 'e48-positions-b107') {
  const old = controlManifest('C84')
  const line = (k,v) => k + "digest: '" + v.digest + "', files: " + v.files + ', bytes: ' + v.bytes
  for (const [from,to] of [
    [old.contract.rows.sha256,target.contract.rows.sha256],
    ['const V4_ROWS_BYTES = '+old.contract.rows.bytes,'const V4_ROWS_BYTES = '+target.contract.rows.bytes],
    [line('const EXPECTED_C = { ',old.C),line('const EXPECTED_C = { ',target.C)],
    [line("R: { dir: '/work/R/backend/dist', ",old.R),line("R: { dir: '/work/R/backend/dist', ",target.R)],
    ['e48-positions-c84',phase],
  ]) script = once(script,from,to)
  return script.replaceAll('C84',name)
}

// 本批派生持仓件的限定暂存名前缀：运行期只从本批 dispatch 供给，绝不读任何旧版本目录，
// 也不得覆盖本批原工具。
const HISTORY_POSITION_STAGE = 'history-'

export function withPositionSession(work,files) {
  const root = work + '/e48/plan-a-integration/'
  const held = positionInputs(work,'browser-95')
  const scripts = []
  for (const [name,source] of Object.entries(held)) {
    read(root+'browser-95/'+name,sha(source))
    // The sealed page harness already has its own B107-bound guard.
    if (name==='guard.mjs' || name==='entry.sh') continue
    assert.match(name,/^[a-z-]+\.mjs$/)
    const dest = name==='browser-watch.mjs' ? 'position-watch.mjs' : name
    let origin = '$(dirname "$E48_PROBE")/browser-95'
    let data = source
    if (name==='position-driver.mjs') {
      data = Buffer.from(rebind(source.toString(),controlManifest('B107')))
      execFileSync(process.execPath,['--input-type=module','--check'],{input:data})
      read(root+'source-121/'+name,sha(data))
      origin = '$(dirname "$E48_PROBE")/source-121'
    }
    const out = '"$tools/'+dest+'"'
    scripts.push(
      'src="'+origin+'/'+name+'"',
      '[[ -f "$src" && ! -L "$src" && "$(realpath -e "$src")" = "$src" ]]',
      '[[ ! -e '+out+' && ! -L '+out+' ]]',
      'cp -n "$src" '+out,
      '[[ "$(sha256sum '+out+' | cut -d" " -f1)" = "'+sha(data)+'" ]]')
  }
  const inner = files['handoff.sh'].toString()
  const outer = files['bplus-check.sh'].toString()
  // Both use the very same launch and monitor profiles as 117.
  for (const name of ['handoff.sh','bplus-check.sh']) read(root+'source-117/'+name,sha(files[name]))
  const entry = '/work/e48-tools/'
  const task = script => once(once(script,entry+'browser-watch.mjs',entry+'position-watch.mjs'),
    entry+'e48-control-k11.mjs',entry+'position-driver.mjs')
  const seed = '"$r/work/C/backend/tests/position-seed.ts"'
  let control = task(once(inner,'r=/tmp/root',scripts.join('\n')+'\nr=/tmp/root'))
  control = once(control,'set +e\nif [[ $compile = capture ]]; then',[
    '[[ ! -e '+seed+' && ! -L '+seed+' ]]',
    'cp -n "$tools/position-seed.mjs" '+seed,
    'cmp "$tools/position-seed.mjs" '+seed,
    'set +e',
    'if [[ $compile = capture ]]; then',
  ].join('\n'))
  // 121 selected the position driver correctly but the earlier fixture branch
  // still looked for "e48-control" in argv, leaving no drain mount target.
  const selector = 'if [[ "$*" = *"retire19/control/"* || "$*" = *"e48-control"* ]]; then'
  const argv = ['node',entry+'position-watch.mjs','chromium',entry+'position-driver.mjs']
  const guard = '[[ $# = 4 && $1 = node && $2 = '+argv[1]+' && $3 = chromium && $4 = '+argv[3]+' ]]'
  assert.equal(control.split(guard).length,2)
  assert(task(outer).endsWith('"$dispatch/handoff.sh" '+argv.join(' ')+'\n') || task(outer).endsWith('"$dispatch/handoff.sh" '+argv.join(' ')))
  assert(!selected(selector,argv))
  const branch = 'if '+guard+'; then'
  assert(selected(branch,argv))
  assert(!selected(branch,[...argv,'extra']))
  assert(!selected(branch,[...argv.slice(0,3),entry+'e48-control-k11.mjs']))
  control = once(control,selector,branch)
  control = once(control,'bind_post drain.ts C/backend/tests/r6transactionDrain.ts',[
    'for fixture in r6transactionDrain.ts r6switchServer.ts; do',
    '  [[ -f "$r/work/C/backend/tests/$fixture" && ! -L "$r/work/C/backend/tests/$fixture" ]] || { echo "REFUSE: missing $fixture" >&2; exit 9; }',
    'done',
    'bind_post drain.ts C/backend/tests/r6transactionDrain.ts',
  ].join('\n'))
  const shell = once(task(outer),sha(inner),sha(control))
  for (const [name,data] of [['handoff.sh',control],['bplus-check.sh',shell]]) {
    execFileSync('/bin/bash',['-n'],{input:data})
    files[name] = Buffer.from(data)
  }
}

// HIST（已核 127）持仓入口：与旧入口同一 positionInputs 固定底料与两次普通重启流程，
// 但不读 source-117 / source-121 / source-122：本批控制器与派生驱动只按本批字节互钉。
// 派生驱动按限定名暂存并由 $E48_PAGES 供给，copy 到临时 tools 原名时再验摘要。
export function withHistoryPositionSession(work, files, id = null) {
  return withSession(work, files, id, HISTORY_CONTROL_TARGET)
}

export function withCapturePositionSession(work, files, id, target = 'CAP137') {
  assert(isCaptureTarget(target), 'unknown capture position target')
  const first = { CAP137: 143, CAP144: 149, CAP151: 156, CAP175: 180, CAP185: 191, CAP242: 249 }[target]
  assert(historyPositionStopBatch(id) && Number(id) >= first)
  return withSession(work, files, id, target)
}

function withSession(work, files, id, target) {
  const capture = isCaptureTarget(target)
  const root = work + '/e48/plan-a-integration/'
  const held = positionInputs(work, 'browser-95')
  const scripts = []
  for (const [name, source] of Object.entries(held)) {
    read(root + 'browser-95/' + name, sha(source))
    // Keep the guard bound to the sealed page target.
    if (name === 'guard.mjs' || name === 'entry.sh') continue
    assert.match(name, /^[a-z-]+\.mjs$/)
    const dest = name === 'browser-watch.mjs' ? 'position-watch.mjs' : name
    const staged = (capture ? 'capture-' : HISTORY_POSITION_STAGE) + name
    assert.match(staged, /^[a-z-]+\.mjs$/)
    assert(!Object.hasOwn(files, staged), '派生件不得覆盖本批原工具: ' + staged)
    let data = source
    if (name === 'position-driver.mjs') {
      let text = rebind(source.toString(), controlManifest(target),
        target, capture ? 'e48-positions-' + target.toLowerCase() : 'e48-positions-hist')
      // 只有批号 >= 133 才加停止确认分型与成功证据；131/132 与冻结生成物保持原样。
      if (historyPositionStopBatch(id)) text = applyHistoryPositionStop(text)
      if (capture) {
        text = withInitialPageGate(text, once)
        const started = '    assert(Number.isSafeInteger(boot.launched.at(-1)?.pid))'
        text = once(text, started, started +
          "\n    console.log('E48_PAGE_CONTROLLER ' + JSON.stringify({ pid: boot.launched.at(-1).pid }))")
      }
      data = Buffer.from(text)
      execFileSync(process.execPath, ['--input-type=module', '--check'], { input: data })
    }
    files[staged] = data
    const out = '"$tools/' + dest + '"'
    scripts.push(
      'src="$E48_PAGES/' + staged + '"',
      '[[ -f "$src" && ! -L "$src" && "$(realpath -e "$src")" = "$src" ]]',
      '[[ ! -e ' + out + ' && ! -L ' + out + ' ]]',
      'cp -n "$src" ' + out,
      '[[ "$(sha256sum ' + out + ' | cut -d" " -f1)" = "' + sha(data) + '" ]]')
  }
  const inner = files['handoff.sh'].toString()
  const outer = files['bplus-check.sh'].toString()
  // 本批控制器与驱动由本批 live 底座现场生成：只按本批字节互钉，不读任何旧版本目录。
  const entry = '/work/e48-tools/'
  const task = script => once(once(script, entry + 'browser-watch.mjs', entry + 'position-watch.mjs'),
    entry + 'e48-control-k11.mjs', entry + 'position-driver.mjs')
  const seed = '"$r/work/C/backend/tests/position-seed.ts"'
  let control = task(once(inner, 'r=/tmp/root', scripts.join('\n') + '\nr=/tmp/root'))
  control = once(control, 'set +e\nif [[ $compile = capture ]]; then', [
    '[[ ! -e ' + seed + ' && ! -L ' + seed + ' ]]',
    'cp -n "$tools/position-seed.mjs" ' + seed,
    'cmp "$tools/position-seed.mjs" ' + seed,
    'set +e',
    'if [[ $compile = capture ]]; then',
  ].join('\n'))
  // 121 选对了持仓驱动，但更早的夹具分支仍按 e48-control 匹配 argv，导致没有 drain 挂载目标。
  const selector = 'if [[ "$*" = *"retire19/control/"* || "$*" = *"e48-control"* ]]; then'
  const argv = ['node', entry + 'position-watch.mjs', 'chromium', entry + 'position-driver.mjs']
  const guard = '[[ $# = 4 && $1 = node && $2 = ' + argv[1] + ' && $3 = chromium && $4 = ' + argv[3] + ' ]]'
  assert.equal(control.split(guard).length, 2)
  assert(task(outer).endsWith('"$dispatch/handoff.sh" ' + argv.join(' ') + '\n')
    || task(outer).endsWith('"$dispatch/handoff.sh" ' + argv.join(' ')))
  assert(!selected(selector, argv))
  const branch = 'if ' + guard + '; then'
  assert(selected(branch, argv))
  assert(!selected(branch, [...argv, 'extra']))
  assert(!selected(branch, [...argv.slice(0, 3), entry + 'e48-control-k11.mjs']))
  control = once(control, selector, branch)
  control = once(control, 'bind_post drain.ts C/backend/tests/r6transactionDrain.ts', [
    'for fixture in r6transactionDrain.ts r6switchServer.ts; do',
    '  [[ -f "$r/work/C/backend/tests/$fixture" && ! -L "$r/work/C/backend/tests/$fixture" ]] || { echo "REFUSE: missing $fixture" >&2; exit 9; }',
    'done',
    'bind_post drain.ts C/backend/tests/r6transactionDrain.ts',
  ].join('\n'))
  const shell = once(task(outer), sha(inner), sha(control))
  for (const [name, data] of [['handoff.sh', control], ['bplus-check.sh', shell]]) {
    execFileSync('/bin/bash', ['-n'], { input: data })
    files[name] = Buffer.from(data)
  }
}
