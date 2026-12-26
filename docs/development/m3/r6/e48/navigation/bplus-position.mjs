// Reuse the accepted held-tab diagnostic; replace only the target bindings.
// The two ordinary restarts happen after the sealed build, not in production.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { read, sha } from '../integration/plan.mjs'
import { controlManifest } from '../controller/verify.mjs'
import { positionInputs } from './position-prepare.mjs'

function once(text, pattern, replacement) {
  const sections = text.split(pattern)
  assert.equal(sections.length,2,'unexpected position input: '+pattern)
  return sections.join(replacement)
}

function rebind(script, target) {
  const old = controlManifest('C84')
  const line = (k,v) => k + "digest: '" + v.digest + "', files: " + v.files + ', bytes: ' + v.bytes
  for (const [from,to] of [
    [old.contract.rows.sha256,target.contract.rows.sha256],
    ['const V4_ROWS_BYTES = '+old.contract.rows.bytes,'const V4_ROWS_BYTES = '+target.contract.rows.bytes],
    [line('const EXPECTED_C = { ',old.C),line('const EXPECTED_C = { ',target.C)],
    [line("R: { dir: '/work/R/backend/dist', ",old.R),line("R: { dir: '/work/R/backend/dist', ",target.R)],
    ['e48-positions-c84','e48-positions-b107'],
  ]) script = once(script,from,to)
  return script.replaceAll('C84','B107')
}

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
  const selected = (condition,args)=>execFileSync('/bin/bash',
    ['-eu','-c',condition+' echo yes; else echo no; fi','bound',...args],{encoding:'utf8'}).trim()==='yes'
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
