import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import fs from 'node:fs'
import { matrixInputs } from '../release/matrix.mjs'
import { profile } from './profile.mjs'
import { buildPlan } from '../release/bplus/candidate-plan.mjs'
import { observedInputs } from './observe-prepare.mjs'
import { controlManifest } from './verify.mjs'

// Reuse the sealed build and the real N/C/R/C controller. No stored installation,
// no application in the host namespace and no writable bridge between the two.
const drain = 'e96731c6fe8bf604cae738f915a28cb00bf5698fe594ab25fe9b278d70fbe322'
const retention = 'acdfbacbcc943ad855ab776b16434de6b34d3b67f21479b1bd7957df66a09162'
const original = controlManifest('C84')
const target = controlManifest('B107')
function sub(text, from, to, times = 1) {
  const segments = text.split(from)
  assert.equal(segments.length, times + 1, 'unexpected controller anchor: ' + from)
  return segments.join(to)
}

function toolsForTarget(files) {
  const before = original.contract.rows, after = target.contract.rows
  const layer = v => "digest: '" + v.digest + "', files: " + v.files + ', bytes: ' + v.bytes
  const title = row => row.sha256.slice(0,8) + ' / ' + row.bytes + ' B'
  const total = ({ N, C, add }) => N.kib4 + C.kib4 + add.kib4
  function adapt(name, entries) {
    const body = entries.reduce((s, args) => sub(s, ...args), files[name].toString())
    execFileSync(process.execPath, ['--input-type=module','--check'], { input: body })
    return [name,Buffer.from(body)]
  }
  return Object.fromEntries([
    adapt('e48-control-k11.mjs', [
      [before.sha256, after.sha256], [title(before), title(after)],
      ['const V4_ROWS_BYTES = ' + before.bytes,'const V4_ROWS_BYTES = ' + after.bytes],
      [layer(original.C), layer(target.C)], [layer(original.R), layer(target.R)],
      ['e48-c84-control-ncrc','e48-b107-control-ncrc'],
      ['//   * 候选 C 必须等于 C84 钉死层 ef8b2b5e…（2046 / 24,993,161）；R 必须等于 b647a21e…（2706 / 28,046,807）。',
        '//   * B107: see EXPECTED_C and DIST.R for the exact rebuilt layers.'],
      ['C84','B107',8]
    ]),
    adapt('runtime-k11.mjs', [[before.sha256, after.sha256], [retention, target.retainHash]]),
    adapt('slots.mjs', [
      [before.sha256, after.sha256],
      [JSON.stringify(Object.values(original.slots).map(s=>s.files)),
        JSON.stringify(Object.values(target.slots).map(s=>s.files))],
      ['assert.equal(kib,' + total(original.slots) + ')','assert.equal(kib,' + total(target.slots) + ')']
    ]),
    adapt('compact-live.mjs', [
      [JSON.stringify(original.budget), JSON.stringify(target.budget)],
      ['assert.equal(kib,' + original.budget.kib + ')','assert.equal(kib,' + target.budget.kib + ')']
    ])
  ])
}

// A less privileged mount namespace cannot bind a parent containing locked
// submounts. Pass only the three plain directories, never proc or dependencies.
const privateMount = `cd /tmp/built107
mount -t tmpfs -o size=256m,nosuid,nodev tmpfs /tmp
for item in work/kit work/bp tmp; do
  dst="/tmp/built107/$item"
  mkdir -p "$dst"
  mount --no-canonicalize --bind "$item" "$dst"
  mount -o remount,bind,ro,nosuid,nodev "$dst"
  [[ ! -w "$dst" ]]
done
[[ ! -e /tmp/built107/proc && ! -e /tmp/built107/work/C ]]
cd /tmp
[[ -d /tmp/built107/work/kit && ! -w /tmp/built107/work/kit ]]
[[ $(stat -f -c "%b" /tmp) = 65536 ]]`

function overlay() {
  const lines = [
    'kit=/tmp/built107/work/kit',
    'roots=(/tmp/built107/tmp/k11-kit-??????/restored)',
    '[[ ${#roots[@]} = 1 && -d ${roots[0]} && ! -L ${roots[0]} ]]',
    'rebuilt=${roots[0]}',
    'bind_post drain.ts C/backend/tests/r6transactionDrain.ts ' + drain,
    'bind_post rows.json C/backend/tests/retire19/rows.json ' + target.contract.rows.sha256,
    'echo "E48_G6_LEDGER_INSTALLED $(sha256sum "$r/work/C/backend/tests/retire19/rows.json" | cut -d" " -f1)"',
    'mount_ro "$rebuilt/C/backend/src" C/backend/src',
    'mount_ro "$rebuilt/C/frontend/src" C/frontend/src'
  ]
  for (const [source, dirs, role] of [
    ['$kit/C/backend/dist', ['C/backend/dist','inputs/C'], 'C'],
    ['$kit/R/backend/dist', ['R/backend/dist','inputs/R'], 'R'],
    ['$rebuilt/web/ui6/Cguard/dist', ['C/frontend/dist','inputs/new']]
  ]) {
    for (const dir of dirs) {
      lines.push('umount "$r/work/' + dir + '"', 'mount_ro "' + source + '" ' + dir)
      if (!role) continue
      const label = 'b107-' + (role === 'R' ? 'rollback-' : '') + (dir.startsWith('inputs/') ? 'input' : 'runtime')
      const { digest, bytes, files } = target[role]
      lines.push('node "$tools/e48-layer-cli.mjs" "$r/work/' + dir + '" --label ' + label +
        ' --expect ' + digest + ' --files ' + files + ' --bytes ' + bytes)
    }
  }
  const { digest, bytes, files } = target.C
  lines.push('export E48_G5_DIGEST=' + digest + ' E48_G5_BYTES=' + bytes + ' E48_G5_FILES=' + files)
  return lines.join('\n')
}

// This fixture is missing the active advice, not a mandatory model.
// Never substitute this negative control for the separate S1 positive case.
export function absentAdvice(llm, blockers) {
  return llm?.configured === false && llm.enabled === false && llm.required === false &&
    llm.failureCode === 'llm_not_configured' && Array.isArray(blockers) &&
    blockers.length === 1 && blockers[0] === 'CURRENT_ADVICE_CONSUMER_NOT_READY'
}

function h2Probe(source) {
  let text = sub(source.toString(), '本隔离账本内严格 LLM 不可用，入口必须明确拒绝；不得伪造资格',
    '当期建议未就绪，模型非必需；不得伪造资格')
  text = sub(text, '严格 LLM 不可用（enabled=false）','解释未配置（enabled=false）')
  text = sub(text, 'need("LLM 就绪失败码如实", context.llmFailureCode === "llm_not_configured_or_disabled")',
    'need("模型非必需，仅当期建议受阻", absentAdvice(preflight.json?.llm, run.json?.blockers ?? run.json?.preflight?.blockers))')
  const body = Buffer.from(text + '\n' + absentAdvice.toString() + '\n')
  execFileSync(process.execPath,['--input-type=module','--check'],{ input:body })
  return body
}

function entry(old, updates, h2, withReceipts) {
  let body = old['entry.sh'].toString()
  assert.equal(sha(old['entry.sh']), '245b7890177310647bef0a45ccca467c1c43c00fa6f1445e9fef25a6fc213be4')
  body = sub(body,'E48_D47="$E48_D47"', 'E48_JOIN="$E48_JOIN" E48_PROBE="$E48_PROBE" E48_D47="$E48_D47"')
  body = sub(body,'"$prev/e48-h2.mjs"', '"$E48_PROBE/e48-h2.mjs"',3)
  body = sub(body,'371c7231fcd1ac527a407cf124b5c0dc8716e50d65db6abee1b482411ca3a534',sha(h2))
  body = sub(body,'mount -t tmpfs -o size=256m tmpfs /tmp',privateMount)
  for (const [name, bytes] of Object.entries(updates)) {
    const base = withReceipts && name === 'e48-control-k11.mjs' ? '$E48_PROBE' : '$E48_JOIN'
    body = sub(body, '"$delta/' + name + '"', '"' + base + '/' + name + '"', 3)
    body = sub(body, sha(old[name]), sha(bytes))
  }
  body = sub(body, 'local src="$r/tmp/control-overlay/$1"', 'local src="/tmp/built107/work/bp/$1"')
  const start = body.indexOf('timeout 135 /usr/sbin/chroot "$r"')
  const end = body.indexOf('\nset +e\n',start)
  assert(start > body.indexOf('bind_post(){') && end > start)
  const script = body.slice(0,start) + overlay() + body.slice(end)
  execFileSync('/bin/bash',['-n'],{ input:script })
  return Buffer.from(script)
}

export async function controlRuntime(work, space) {
  // scope-88 derives from K11, not from the original G6 regression runner.
  const { scripts, report } = await matrixInputs(work, space, '--plan-k11')
  const source = scripts['matrix.mjs']
  assert.equal(sha(source), report.scripts['matrix.mjs'])
  const planner = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  const { root, variables } = planner.plan(work, space)
  const k11 = profile('K11')
  assert.equal(variables.G5,root + '/k11-run-01')
  assert.equal(variables.G6,variables.G5)
  assert.equal(variables.G5_DIGEST,k11.layers.C)
  assert.equal(variables.EXP_C,k11.layers.C)
  assert.equal(variables.G5_FILES,k11.files)
  assert.equal(variables.G5_BYTES,k11.bytes)
  assert.equal(read(variables.G6 + '/rows.json', k11.layers.ledger).length,k11.ledgerBytes)
  return { root, variables }
}

// The original attempt and all logs stay immutable. Reuse identical files only
// when the whole set can be verified both here and immediately before use.
function shareTools(files, dir, withReceipts) {
  if (!fs.lstatSync(dir,{ throwIfNoEntry:false })) return
  assert.equal(fs.realpathSync(dir),dir)
  assert.match(dir,/^\/[A-Za-z0-9/_.-]+$/)
  const pins = ['tools=' + dir]
  for (const [name, bytes] of Object.entries(files)) {
    if (['bplus-check.sh','handoff.sh','e48-h2.mjs'].includes(name)) continue
    if (withReceipts && name === 'e48-control-k11.mjs') continue
    const src = dir + '/' + name
    assert.equal(fs.realpathSync(src),src)
    const st = fs.lstatSync(src)
    assert(st.isFile() && st.nlink === 1 && !(st.mode & 0o222))
    read(src,sha(bytes))
    pins.push('[[ -f ' + src + ' && ! -L ' + src + ' && $(realpath -e ' + src + ') == ' + src +
      ' && $(sha256sum ' + src + ' | cut -c1-64) == ' + sha(bytes) + ' ]]')
    delete files[name]
  }
  const script = sub(files['bplus-check.sh'].toString(),'tools=$(dirname "$(realpath -e "$0")")',pins.join('\n'))
  execFileSync('/bin/bash',['-n'],{ input:script })
  files['bplus-check.sh'] = Buffer.from(script)
}

export async function joinHandoff(work, space, files,
  withReceipts = false, withPrestart = false, fault = false,
  returnN = false) {
  if (returnN) assert.equal(fault, true)
  const receipt = JSON.parse(read(fileURLToPath(new URL('../release/bplus/assembly-107.json', import.meta.url)),
    'e771eac7d39425666207635348fc9898f99f8c7829aa6f982329de5559af6418'))
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(v)])),receipt.tools)
  const { manifest, priorBytes } = await buildPlan(work)
  const { ledgerBefore, retainHash, web, ...spec } = target
  assert.deepEqual(JSON.parse(JSON.stringify(manifest)),spec)
  assert.equal(sha(priorBytes),ledgerBefore)
  const { root, variables } = await controlRuntime(work,space)
  const old = await observedInputs(work,'C84')
  const base = root + '/scope-88'
  for (const [name, bytes] of Object.entries(old)) read(base + '/' + name, sha(bytes))
  const serialized = old['control-inputs.mjs'].toString()
  const { wire } = JSON.parse(serialized.slice(serialized.indexOf(' = ') + 3))
  assert.equal(sha(wire.next),drain)
  const updates = toolsForTarget(old)
  const h2 = h2Probe(read(root + '/continuation-36/e48-h2.mjs',
    '371c7231fcd1ac527a407cf124b5c0dc8716e50d65db6abee1b482411ca3a534'))
  if (withReceipts) {
    const { receiptDriver } = await import('./bplus-receipts.mjs')
    updates['e48-control-k11.mjs'] = receiptDriver(updates['e48-control-k11.mjs'])
  }
  assert.equal(typeof fault, 'boolean')
  if (fault) assert.equal(withPrestart, true)
  if (withPrestart) {
    assert.equal(withReceipts, true)
    const mod = await import('./prestart-driver.mjs')
    const key = 'e48-control-k11.mjs'
    const ev = await import('./prestart-evidence.mjs')
    const base = ev.withPrestartEvidence(
      mod.prestartDriver(updates[key].toString('utf8')), fault)
    const text = returnN
      ? (await import('./return-driver.mjs')).withReturnDriver(base, target.budget)
      : base
    execFileSync(process.execPath, ['--input-type=module',
      '--check'], { input: text })
    updates[key] = Buffer.from(text, 'utf8')
  }
  let controller = entry(old,updates,h2,withReceipts)
  let returnProxy = null
  if (returnN) {
    let fixed = sub(controller.toString('utf8'),
      'mount --rbind "$src" "$dst"' + String.fromCharCode(10),
      'mount --rbind "$src" "$dst"' + String.fromCharCode(10) +
      'if [[ $src = /usr ]]; then mount -o remount,bind,ro,nosuid,nodev "$dst"; fi' + String.fromCharCode(10))
    fixed = sub(fixed,
      'mkdir -p "$r"/{dev,proc,tmp,etc} "$r/work/candidate/backend"' + String.fromCharCode(10),
      'mkdir -p "$r"/{dev,proc,tmp,etc} "$r/work/candidate/backend"' + String.fromCharCode(10) +
      '# E48 returnN: bind root onto itself and make it private so mountinfo covers plain ledger parents after chroot' + String.fromCharCode(10) +
      '[[ -d "$r" && ! -L "$r" ]] || { echo E48_ROOT_NOT_DIR >&2; exit 1; }' + String.fromCharCode(10) +
      '[[ "$(cd "$r" && pwd -P)" == "$r" ]] || { echo E48_ROOT_AMBIGUOUS >&2; exit 1; }' + String.fromCharCode(10) +
      'e48dev=; e48pre=0' + String.fromCharCode(10) +
      'while read -r e48a e48b e48c e48d e48e e48f e48g; do' + String.fromCharCode(10) +
      '  e48g=" $e48g"' + String.fromCharCode(10) +
      '  if [[ $e48e == /tmp && $e48g == *" - tmpfs "* && $e48g != *shared:* && $e48g != *master:* && $e48g != *unbindable:* ]]; then e48dev=$e48c; fi' + String.fromCharCode(10) +
      '  if [[ $e48e == "$r" ]]; then e48pre=1; fi' + String.fromCharCode(10) +
      'done < /proc/self/mountinfo' + String.fromCharCode(10) +
      '[[ -n $e48dev ]] || { echo E48_TMPFS_NOT_PRIVATE >&2; exit 1; }' + String.fromCharCode(10) +
      '[[ $e48pre == 0 ]] || { echo E48_ROOT_ALREADY_MOUNTED >&2; exit 1; }' + String.fromCharCode(10) +
      'mount --bind "$r" "$r" || { echo E48_ROOT_BIND_FAILED >&2; exit 1; }' + String.fromCharCode(10) +
      'mount --make-private "$r" || { echo E48_ROOT_PRIVATE_FAILED >&2; exit 1; }' + String.fromCharCode(10) +
      'e48n=0; e48bad=0' + String.fromCharCode(10) +
      'while read -r e48a e48b e48c e48d e48e e48f e48g; do' + String.fromCharCode(10) +
      '  e48g=" $e48g"' + String.fromCharCode(10) +
      '  [[ $e48e == "$r" ]] || continue' + String.fromCharCode(10) +
      '  e48n=$((e48n+1))' + String.fromCharCode(10) +
      '  [[ $e48c == "$e48dev" && $e48d == "${r#/tmp}" && $e48g == *" - tmpfs "* && $e48g != *shared:* && $e48g != *master:* && $e48g != *unbindable:* ]] || e48bad=1' + String.fromCharCode(10) +
      'done < /proc/self/mountinfo' + String.fromCharCode(10) +
      '[[ $e48n == 1 && $e48bad == 0 ]] || { echo E48_ROOT_MOUNT_WRONG >&2; exit 1; }' + String.fromCharCode(10))
    let returnProxySource = read(root + '/continuation-36/proxy-scope.mjs',
      '3383ba7a0a9488165bfd587a3f1db2ad8dd37597da35eb7aece3949fab5cd41f').toString('utf8')
    returnProxySource = sub(returnProxySource,
      "    assert.equal(role, ['N', 'C', 'R', 'C'][seq])",
      "    assert.ok(seq === 0 || seq === 1, 'return-n seq')" + String.fromCharCode(10) +
      "    assert.equal(role, 'N')")
    returnProxySource = sub(returnProxySource,
      '    assert.equal(Boolean(expected), seq !== 0)',
      '    assert.equal(expected, undefined)')
    returnProxySource = sub(returnProxySource,
      "    if (seq) assert.equal(last, 'offline')",
      "    if (seq) assert.equal(last, 'offline')")
    returnProxySource = sub(returnProxySource,
      '    const keep = seq ? steps(manifest, stages.at(-1), role).retain : []',
      '    const keep = []')
    returnProxySource = sub(returnProxySource,
      '    const files = selectWeb(manifest, role, keep)',
      '    const files = selectWeb(manifest, role, keep)')
    returnProxySource = sub(returnProxySource,
      '    const reused = switchWeb(files, seq)',
      '    const reused = switchWeb(files, seq)' + String.fromCharCode(10) +
      '    if (seq === 1) assert.equal(reused, files.length)')
    returnProxySource = sub(returnProxySource,
      '    if (!server) {',
      "    if (seq === 1) assert.ok(server, 'return-n same server')" + String.fromCharCode(10) +
      '    if (!server) {')
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: returnProxySource })
    returnProxy = Buffer.from(returnProxySource, 'utf8')
    fixed = sub(fixed, '"$prev/proxy-scope.mjs"', '"$E48_PROBE/proxy-scope.mjs"', 3)
    fixed = sub(fixed,
      '3383ba7a0a9488165bfd587a3f1db2ad8dd37597da35eb7aece3949fab5cd41f',
      sha(returnProxy))
    execFileSync('/bin/bash', ['-n'], { input: fixed })
    controller = Buffer.from(fixed, 'utf8')
  }
  const assemble = files['bplus-assemble.mjs']
  const exported = Buffer.from(assemble.toString() + `
fs.writeFileSync('/work/bp/rows.json', JSON.stringify(rows), { mode:0o400, flag:'wx' })
fs.writeFileSync('/work/bp/drain.ts', Buffer.from('${Buffer.from(wire.next).toString('base64')}','base64'), { mode:0o400, flag:'wx' })
`)
  execFileSync(process.execPath,['--input-type=module','--check'],{ input:exported })
  const env = Object.entries({ ...variables, TOOLS:base }).map(([key,value])=>{
    assert.match(key,/^[A-Z0-9_]+$/)
    assert.match(String(value),/^[A-Za-z0-9/_.-]+$/)
    return 'E48_' + key + '=' + value
  })
  let script = sub(files['bplus-check.sh'].toString(),sha(assemble),sha(exported))
  // Share the existing 1792 MiB limit, including the controller's own 256 MiB.
  script = sub(script,'size=1792m,','size=1536m,')
  script = sub(script,'== 1879048192 ]]','== 1610612736 ]]')
  script = sub(script,'r=/tmp/root','r=/tmp/built107')
  script += [
    '[[ $(df -k --output=avail /tmp | tail -1) -gt 65536 ]]',
    'dispatch=$(dirname "$(realpath -e "$0")")',
    '[[ -f "$dispatch/handoff.sh" && ! -L "$dispatch/handoff.sh" ]]',
    '[[ $(sha256sum "$dispatch/handoff.sh" | cut -c1-64) == ' + sha(controller) + ' ]]',
    'exec env -i PATH=/usr/bin:/bin E48_JOIN="$tools" E48_PROBE="$dispatch" ' + env.join(' ') +
      ' /bin/bash "$dispatch/handoff.sh" node --import tsx /work/e48-tools/e48-control-k11.mjs diagnose',
    ''
  ].join('\n')
  execFileSync('/bin/bash',['-n'],{ input:script })
  Object.assign(files,updates,{ 'handoff.sh':controller, 'e48-h2.mjs':h2,
    'bplus-assemble.mjs':exported, 'bplus-check.sh':Buffer.from(script) })
  shareTools(files,root + '/source-109',withReceipts)
  if(returnN) files['proxy-scope.mjs']=returnProxy
}
