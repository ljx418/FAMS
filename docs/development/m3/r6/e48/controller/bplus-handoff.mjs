import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import fs from 'node:fs'
import { rehearsalRoot, windowsVolume } from './volume-admission.mjs'
import { withNativeIO } from './volume-io.mjs'
import { matrixInputs } from '../release/matrix.mjs'
import { profile } from './profile.mjs'
import { buildPlan } from '../release/bplus/candidate-plan.mjs'
import { observedInputs } from './observe-prepare.mjs'
import { historyGuardUpdates } from './observe.mjs'
import { controlManifest } from './verify.mjs'
import {
  S1_ASSEMBLY_RECEIPT, S1_ASSEMBLY_RECEIPT_SHA, S1_CONTROL_TARGET,
  assertS1Label, assertS1Receipt, assertS1TableMatches, assertS1ToolDigests,
  s1ControlTarget, s1LayerLabel,
} from './s1-target.mjs'
import {
  captureHandoffProfile, captureControlTarget, isCaptureTarget,
  HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,
  assertHistoryLabel, assertHistoryReceipt, assertHistoryTableFile, assertHistoryToolDigests,
  historyControlTarget, historyLayerLabel,
} from './history-target.mjs'

// Reuse the sealed build and the real N/C/R/C controller. No stored installation,
// no application in the host namespace and no writable bridge between the two.
const drain = 'e96731c6fe8bf604cae738f915a28cb00bf5698fe594ab25fe9b278d70fbe322'
const retention = 'acdfbacbcc943ad855ab776b16434de6b34d3b67f21479b1bd7957df66a09162'
const original = controlManifest('C84')
const target = controlManifest('B107')
// 旧 107 链路逐字节保持原样；S1 只经 context 传入已核目标参数，不复制控制器、不新建维护流程。
const B107_CONTEXT = Object.freeze({
  identity: 'B107', target,
  receiptPath: '../release/bplus/assembly-107.json',
  receiptSha: 'e771eac7d39425666207635348fc9898f99f8c7829aa6f982329de5559af6418',
  plan: work => buildPlan(work),
  shareToolsDir: '/source-109',
  allowPrestart: true, allowReturnN: true,
  verifyReceipt: null, checkController: null,
})
function sub(text, from, to, times = 1) {
  const segments = text.split(from)
  assert.equal(segments.length, times + 1, 'unexpected controller anchor: ' + from)
  return segments.join(to)
}

function toolsForTarget(files, context = B107_CONTEXT) {
  const target = context.target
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
      ['e48-c84-control-ncrc','e48-' + context.identity.toLowerCase() + '-control-ncrc'],
      ['//   * 候选 C 必须等于 C84 钉死层 ef8b2b5e…（2046 / 24,993,161）；R 必须等于 b647a21e…（2706 / 28,046,807）。',
        '//   * ' + context.identity + ': see EXPECTED_C and DIST.R for the exact rebuilt layers.'],
      ['C84', context.identity, 8]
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

function overlay(context = B107_CONTEXT) {
  const target = context.target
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
      const label = context.identity.toLowerCase() + '-' + (role === 'R' ? 'rollback-' : '') + (dir.startsWith('inputs/') ? 'input' : 'runtime')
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

function entry(old, updates, h2, withReceipts, context = B107_CONTEXT) {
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
  const script = body.slice(0,start) + overlay(context) + body.slice(end)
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

// 开关闸门：return-n 必须与 fault 同来；普通 HIST 与 S1 目标一律不接受宽开关。
export function assertKernelFlags(context, withPrestart, fault, returnN) {
  if (returnN) assert.equal(fault, true)
  assert.equal(context.allowReturnN || !returnN, true, 'this target does not support the return-n driver')
  assert.equal(context.allowPrestart || (!withPrestart && !fault), true,
    'this target does not support the prestart driver')
}

// return-n 驱动选择：HIST 只走 withHistoryReturnDriver；原 N 路径逐字不变。
export function returnDriverKind(context, returnN) {
  if (!returnN) return null
  if (isCaptureTarget(context.identity)) return 'capture'
  return context.historyReturn === true ? 'history' : 'original'
}

// HIST 写前失败回退：唯一新显式选项名与批号规则；批号必须三位、禁前导零、134..999，非字符串一律拒绝。
export const HISTORY_RETURN_N_OPTION = '--sealed-history-return-n'

export function historyReturnNMode(id, option) {
  assert.equal(typeof id, 'string', 'history return-n batch id must be a string')
  if (option !== HISTORY_RETURN_N_OPTION) return 'legacy'
  assert(/^[1-9]\d{2}$/.test(id), 'unexpected batch id: ' + id)
  const batch = Number(id)
  assert(batch >= 134 && batch <= 999, 'history return-n batch id must be 134..999: ' + id)
  return 'relocated'
}

// 同卷文件号精度：dev 与 ino 必须取自同一次 {bigint:true} 读取，跨 JSON 一律十进制串；
// 需要 Number 的字段先做安全校验再转，原有的链接与类型、归属、字节模式与 blocks 计费约束一条不降。
// 锚点按整行精确匹配，次数不符即拒绝；不做全局替换，不改 fs 对象，不新增验证器、启动脚本或挂载动作。
const VOLUME_NUM = (expr, label) =>
  "(assert(" + expr + " >= 0n && " + expr + " <= 9007199254740991n, '" + label + "'), Number(" + expr + "))"

const VOLUME_SLOTS = [
  ["  const stat = fs.lstatSync(dir, {throwIfNoEntry:false})",
    "  const stat = fs.lstatSync(dir, {throwIfNoEntry:false, bigint:true})"],
  ["  assert(stat.isDirectory() && fs.realpathSync(dir) === dir && stat.dev === fs.statSync('/tmp').dev)",
    "  assert(stat.isDirectory() && fs.realpathSync(dir) === dir && stat.dev === fs.statSync('/tmp', {bigint:true}).dev)"],
  ["  return stat.dev + ':' + stat.ino",
    "  return stat.dev.toString() + ':' + stat.ino.toString()"],
  ["    const st = fs.lstatSync(file)",
    "    const st = fs.lstatSync(file, {bigint:true})"],
  ["    assert(st.nlink === 1 && st.dev === fs.statSync(dir).dev)",
    "    assert(st.nlink === 1n && st.dev === fs.statSync(dir, {bigint:true}).dev)"],
  ["    kib += st.blocks / 2",
    "    kib += " + VOLUME_NUM("st.blocks", "E48_BLOCKS_UNSAFE") + " / 2"],
]

const VOLUME_COMPACT = [
  ["    const st = fs.lstatSync(p,{throwIfNoEntry:false})",
    "    const st = fs.lstatSync(p,{throwIfNoEntry:false,bigint:true})"],
  ["    assert.equal(st.dev,fs.statSync(root).dev)",
    "    assert.equal(st.dev,fs.statSync(root,{bigint:true}).dev)"],
  ["    if(seen.has(st.ino)) return",
    "    if(seen.has(st.ino.toString())) return"],
  ["    seen.add(st.ino)",
    "    seen.add(st.ino.toString())"],
  ["    by[group]+=st.blocks/2",
    "    by[group]+=" + VOLUME_NUM("st.blocks", "E48_BLOCKS_UNSAFE") + "/2"],
  ["  const dev = fs.statSync(root).dev",
    "  const dev = fs.statSync(root,{bigint:true}).dev"],
  ["      const st = fs.lstatSync(p)",
    "      const st = fs.lstatSync(p,{bigint:true})"],
  ["      assert(f.isFile() && st.isFile() && st.nlink===1 && st.uid===process.getuid())",
    "      assert(f.isFile() && st.isFile() && st.nlink===1n && st.uid===BigInt(process.getuid()))"],
  ["      assert(!inodes.has(st.ino))",
    "      assert(!inodes.has(st.ino.toString()))"],
  ["      inodes.add(st.ino)",
    "      inodes.add(st.ino.toString())"],
  ["      files.set(key,{ino:st.ino,mode:st.mode,bytes:st.size,sha:sha(fs.readFileSync(p))})",
    "      files.set(key,{ino:st.ino.toString(),mode:" + VOLUME_NUM("st.mode", "E48_MODE_UNSAFE") +
      ",bytes:" + VOLUME_NUM("st.size", "E48_BYTES_UNSAFE") + ",sha:sha(fs.readFileSync(p))})"],
  ["      kib+=st.blocks/2",
    "      kib+=" + VOLUME_NUM("st.blocks", "E48_BLOCKS_UNSAFE") + "/2"],
  ["    const st = fs.lstatSync(src)",
    "    const st = fs.lstatSync(src,{bigint:true})"],
  ["    assert(st.isFile() && st.nlink===1 && st.ino===pin.ino && m.sha===pin.sha)",
    "    assert(st.isFile() && st.nlink===1n && st.ino.toString()===pin.ino && m.sha===pin.sha)"],
]

const VOLUME_CONTROL_OWNER = [
  ["  const owner = p => [fs.statSync(p).dev, fs.statSync(p).ino]",
    "  const owner = p => { const st = fs.statSync(p, {bigint:true}); return [st.dev.toString(), st.ino.toString()] }"],
]

const VOLUME_CONTROL_RETURN = [
  ...VOLUME_CONTROL_OWNER,
  ["          const owner = [fs.statSync(APP_DIST).dev, fs.statSync(APP_DIST).ino]",
    "          const owner = ((st) => [st.dev.toString(), st.ino.toString()])(fs.statSync(APP_DIST, {bigint:true}))"],
  ["  const dev = fs.statSync(world.root).dev",
    "  const dev = fs.statSync(world.root, {bigint:true}).dev.toString()"],
  ["      const st = fs.lstatSync(file)",
    "      const st = fs.lstatSync(file, {bigint:true})"],
  ["      assert.equal(st.dev, dev, 'DEVICE_DRIFT')",
    "      assert.equal(st.dev.toString(), dev, 'DEVICE_DRIFT')"],
  ["      const single = entry.isFile() && st.isFile() && st.nlink === 1",
    "      const single = entry.isFile() && st.isFile() && st.nlink === 1n"],
  ["      assert(single && st.uid === process.getuid(), 'IDENTITY_DRIFT')",
    "      assert(single && st.uid === BigInt(process.getuid()), 'IDENTITY_DRIFT')"],
  ["      assert(!inodes.has(st.ino), 'DUPLICATE_INODE')",
    "      assert(!inodes.has(st.ino.toString()), 'DUPLICATE_INODE')"],
  ["      inodes.add(st.ino)",
    "      inodes.add(st.ino.toString())"],
  ["      files.set(key, { ino: st.ino, mode: st.mode, bytes: st.size,",
    "      files.set(key, { ino: st.ino.toString(), mode: " + VOLUME_NUM("st.mode", "E48_MODE_UNSAFE") +
      ", bytes: " + VOLUME_NUM("st.size", "E48_BYTES_UNSAFE") + ","],
  ["      kib += st.blocks / 2",
    "      kib += " + VOLUME_NUM("st.blocks", "E48_BLOCKS_UNSAFE") + " / 2"],
  ["    const st = fs.lstatSync(from)",
    "    const st = fs.lstatSync(from, {bigint:true})"],
  ["    assert(st.isFile() && st.nlink === 1 && st.ino === pin.ino",
    "    assert(st.isFile() && st.nlink === 1n && st.ino.toString() === pin.ino"],
]

// 三件只在 entry 之前改；mode 决定控制器锚点集，normal 只要首行，return 要全十三行。
// 锚点按整行精确匹配：整行相等且恰一次，不匹配子串，不依赖未变行占位；保留换行。
export function volumeHandoffUpdates(updates, mode) {
  assert(mode === 'normal' || mode === 'return', 'VOLUME_MODE')
  const tables = {
    'slots.mjs': VOLUME_SLOTS,
    'compact-live.mjs': VOLUME_COMPACT,
    'e48-control-k11.mjs': mode === 'normal' ? VOLUME_CONTROL_OWNER : VOLUME_CONTROL_RETURN,
  }
  const out = {}
  for (const [name, table] of Object.entries(tables)) {
    const item = updates[name]
    assert(item !== undefined && item !== null, 'VOLUME_ITEM ' + name)
    const bare = line => line.endsWith('\r') ? line.slice(0, -1) : line
    const lines = item.toString().split('\n')
    for (const [anchor] of table) {
      assert.equal(lines.filter(line => bare(line) === anchor).length, 1,
        'VOLUME_ANCHOR ' + name + ': ' + anchor.trim())
      // 替换行不得等于任何锚点行：再变换一次必然因锚点归零而被拒绝。
      for (const [, replacement] of table) {
        assert(replacement !== anchor, 'VOLUME_ANCHOR_REENTRY ' + name)
      }
    }
    const text = lines.map(line => {
      const body = bare(line)
      for (const [anchor, replacement] of table) {
        if (body === anchor) return replacement + line.slice(body.length)
      }
      return line
    }).join('\n')
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: text })
    out[name] = Buffer.from(text, 'utf8')
  }
  return out
}
// 单一固定父目录：slots 的 active/root、id 的 dev 比对、move 的范围与挂载核身、compact 的 sync 与写前检查，
// runtime 与控制器里指向旧位置的两处，以及三处扫描的逻辑占用与实占校验，全部改到这一个父目录；
// pin 只用来核对现实，不是授权。锚点一律取 V1 已生成的 replacement，不另写一份。
const MOUNTED_ROOT = '/work/e48-volume'
const MOUNTED_WEB = MOUNTED_ROOT + '/target/frontend/dist'
export function assertMountedPin(pin) {
  assert(Array.isArray(pin) && pin.length === 2, 'MOUNTED_PIN')
  for (const part of pin) {
    assert.equal(typeof part, 'string', 'MOUNTED_PIN')
    assert(/^[1-9][0-9]*$/.test(part), 'MOUNTED_PIN')
    assert(BigInt(part) <= 18446744073709551615n, 'MOUNTED_PIN')
  }
  return [pin[0], pin[1]]
}

// 以下小函数只用于注入：toString() 后原样内嵌进 slots.mjs；体内只引用目标件已有的 fs / path / assert
// 与同批注入的 volumeRoot / volumePin / volumeState / volumeReal，本模块内不调用。
function volumeRows() {
  return fs.readFileSync('/proc/self/mountinfo', 'utf8').split(String.fromCharCode(10))
    .filter(Boolean).map(row => row.split(' '))
}
function volumeFsType() {
  if (volumeState.fstype === null) {
    const own = volumeRows().filter(f => f[4] === volumeRoot)
    assert.equal(own.length, 1, 'VOLUME_MOUNT')
    const dash = own[0].indexOf('-')
    assert(dash > 5, 'VOLUME_MOUNTINFO')
    volumeState.fstype = own[0][dash + 1]
  }
  return volumeState.fstype
}
function volumeMntId(target) {
  const st = fs.lstatSync(target, {bigint:true})
  assert(!st.isSymbolicLink(), 'MOVE_SYMLINK')
  const flags = (st.isDirectory() ? fs.constants.O_DIRECTORY : 0) | fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
  const fd = fs.openSync(target, flags)
  try {
    const row = fs.readFileSync('/proc/self/fdinfo/' + fd, 'utf8').split(String.fromCharCode(10))
      .find(line => line.startsWith('mnt_id:'))
    assert(row, 'MOVE_MNT_ID')
    return row.slice(row.indexOf(':') + 1).trim()
  } finally { fs.closeSync(fd) }
}
function volumeWithin(p) {
  const rel = path.relative(volumeRoot, p)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}
function volumeRealLedger(tag) {
  const ledger = { tag, files: 0, logicalKib: 0, realKib: 0, zeroed: 0 }
  volumeReal.push(ledger)
  return ledger
}
function volumeKib(st, ledger) {
  assert(st.isFile() && st.nlink === 1n, 'VOLUME_KIB_IDENTITY')
  assert(st.size >= 0n && st.size <= 9007199254740991n, 'VOLUME_KIB_SIZE')
  assert(st.blocks >= 0n && st.blocks <= 9007199254740991n, 'VOLUME_KIB_BLOCKS')
  assert(st.blocks % 2n === 0n, 'VOLUME_KIB_ODD')
  const logical = Number((st.size + 4095n) / 4096n) * 4
  const real = Number(st.blocks / 2n)
  assert(real <= logical, 'VOLUME_KIB_OVER')
  if (real !== logical) {
    assert(volumeFsType() === '9p', 'VOLUME_KIB_FS')
    assert(real === 0 && st.size > 0n && st.size < 4096n, 'VOLUME_KIB_SPARSE')
  }
  ledger.files += 1
  ledger.logicalKib += logical
  ledger.realKib += real
  if (real === 0 && logical > 0) ledger.zeroed += 1
  return logical
}
function assertVolume() {
  const st = fs.lstatSync(volumeRoot, {bigint:true})
  assert(st.isDirectory() && !st.isSymbolicLink() && fs.realpathSync(volumeRoot) === volumeRoot, 'VOLUME_NOT_DIR')
  assert.equal(st.dev.toString(), volumePin[0], 'VOLUME_DEV')
  assert.equal(st.ino.toString(), volumePin[1], 'VOLUME_INO')
  const rows = volumeRows()
  const own = rows.filter(f => f[4] === volumeRoot)
  assert.equal(own.length, 1, 'VOLUME_MOUNT')
  const fields = own[0]
  const dash = fields.indexOf('-')
  assert(dash > 5, 'VOLUME_MOUNTINFO')
  const opts = fields[5].split(',')
  assert(opts.includes('rw') && opts.includes('nosuid') && opts.includes('nodev'), 'VOLUME_OPTS')
  const optional = fields.slice(6, dash)
  assert(!optional.some(f => f.startsWith('shared') || f.startsWith('master') || f.startsWith('unbindable')),
    'VOLUME_PROPAGATION')
  assert(fields[dash + 1] === '9p' || fields[dash + 1] === 'tmpfs', 'VOLUME_FSTYPE')
  assert(!rows.some(f => f[4].startsWith(volumeRoot + '/')), 'VOLUME_SUBMOUNT')
  return [st.dev.toString(), st.ino.toString()]
}

const MOUNTED_PREAMBLE = (dev, ino) => [
  'const keys = map => Object.keys(map).sort()',
  "const volumeRoot = '" + MOUNTED_ROOT + "'",
  "const volumePin = ['" + dev + "', '" + ino + "']",
  'const volumeState = { fstype: null }',
  'export const volumeReal = []',
  volumeRows.toString(),
  volumeFsType.toString(),
  volumeMntId.toString(),
  volumeWithin.toString(),
  'export ' + volumeRealLedger.toString(),
  'export ' + volumeKib.toString(),
  'export ' + assertVolume.toString(),
].join('\n')

const MOUNTED_MOVE = [
  "  assert(volumeWithin(from) && volumeWithin(to), 'MOVE_RANGE')",
  '  const volumeMoveRoot = volumeMntId(volumeRoot)',
  "  assert.equal(volumeMntId(from), volumeMoveRoot, 'MOVE_MNT_ID')",
  "  assert.equal(volumeMntId(path.dirname(from)), volumeMoveRoot, 'MOVE_PARENT_FROM')",
  "  assert.equal(volumeMntId(path.dirname(to)), volumeMoveRoot, 'MOVE_PARENT_TO')",
  '  const volumeMoveDev = fs.statSync(volumeRoot, {bigint:true}).dev',
  "  assert.equal(fs.lstatSync(from, {bigint:true}).dev, volumeMoveDev, 'MOVE_DEV')",
  "  assert.equal(fs.statSync(path.dirname(from), {bigint:true}).dev, volumeMoveDev, 'MOVE_PARENT_DEV')",
  "  assert.equal(fs.statSync(path.dirname(to), {bigint:true}).dev, volumeMoveDev, 'MOVE_PARENT_DEV')",
  '  fs.renameSync(from,to)',
].join('\n')

const mountedAnchor = (table, original) => {
  const hit = table.find(entry => entry[0] === original)
  return hit ? hit[1] : original
}
const MOUNTED_SLOTS_ID = "  assert(stat.isDirectory() && fs.realpathSync(dir) === dir && stat.dev === fs.statSync('/tmp').dev)"
const MOUNTED_SLOTS_KIB = '    kib += st.blocks / 2'
const MOUNTED_COMPACT_USAGE = '    assert.equal(st.dev,fs.statSync(root).dev)'
const MOUNTED_COMPACT_SCAN_DEV = '  const dev = fs.statSync(root).dev'
const MOUNTED_COMPACT_SCAN_KIB = '      kib+=st.blocks/2'
const MOUNTED_CONTROL_SCAN_DEV = '  const dev = fs.statSync(world.root).dev'
const MOUNTED_CONTROL_SCAN_KIB = '      kib += st.blocks / 2'

const MOUNTED_SLOTS = (dev, ino) => [
  ["const active = '/tmp/target'", "const active = '" + MOUNTED_ROOT + "/target'", 1, 'line'],
  ["const root = '/tmp/k11-slots'", "const root = '" + MOUNTED_ROOT + "/k11-slots'", 1, 'line'],
  ['const keys = map => Object.keys(map).sort()', MOUNTED_PREAMBLE(dev, ino), 1, 'line'],
  ['function guard() {', 'function guard() {\n  assertVolume()', 1, 'line'],
  ['function inspect(dir, files) {',
    "function inspect(dir, files) {\n  const real = volumeRealLedger('slots.inspect')", 1, 'line'],
  [mountedAnchor(VOLUME_SLOTS, MOUNTED_SLOTS_ID),
    mountedAnchor(VOLUME_SLOTS, MOUNTED_SLOTS_ID)
      .replace("fs.statSync('/tmp', {bigint:true})", "fs.statSync('" + MOUNTED_ROOT + "', {bigint:true})"), 1, 'line'],
  ['  fs.renameSync(from,to)', MOUNTED_MOVE, 1, 'line'],
  ['  assert.equal(id(active),null)', '  assert.equal(id(active),null)\n  assertVolume()', 1, 'line'],
  [mountedAnchor(VOLUME_SLOTS, MOUNTED_SLOTS_KIB), '    kib += volumeKib(st, real)', 1, 'line'],
]
const MOUNTED_COMPACT = [
  [mountedAnchor(VOLUME_COMPACT, MOUNTED_COMPACT_USAGE),
    "    assert.equal(st.dev,fs.statSync('/tmp',{bigint:true}).dev)", 1, 'line'],
  ["    sync('/tmp')", "    sync('" + MOUNTED_ROOT + "')", 2, 'line'],
  [mountedAnchor(VOLUME_COMPACT, MOUNTED_COMPACT_SCAN_DEV),
    mountedAnchor(VOLUME_COMPACT, MOUNTED_COMPACT_SCAN_DEV) +
      "\n  const real = shared.volumeRealLedger('compact-live.scan')", 1, 'line'],
  [mountedAnchor(VOLUME_COMPACT, MOUNTED_COMPACT_SCAN_KIB), '      kib+=shared.volumeKib(st, real)', 1, 'line'],
  ['  assert.equal(id(active),null)',
    "  assert.equal(id(active),null)\n  shared.assertVolume()\n  assert.deepEqual(fs.readdirSync('" + MOUNTED_ROOT + "'),[])", 1, 'line'],
]
const MOUNTED_RUNTIME = [
  ["  const dist=base?'/tmp/target/frontend/dist':cwd+'/dist'",
    "  const dist=base?'" + MOUNTED_WEB + "':cwd+'/dist'", 1, 'line'],
]
const MOUNTED_CONTROL_RETURN = [
  ["'/tmp/target/backend/dist'", "'" + MOUNTED_ROOT + "/target/backend/dist'", 1, 'fragment'],
  ["    tmp: '/tmp' }", "    tmp: '" + MOUNTED_ROOT + "' }", 1, 'line'],
  [mountedAnchor(VOLUME_CONTROL_RETURN, MOUNTED_CONTROL_SCAN_DEV),
    mountedAnchor(VOLUME_CONTROL_RETURN, MOUNTED_CONTROL_SCAN_DEV) +
      "\n  const real = shared.volumeRealLedger('return.scanWorld')", 1, 'line'],
  [mountedAnchor(VOLUME_CONTROL_RETURN, MOUNTED_CONTROL_SCAN_KIB),
    '      kib += shared.volumeKib(st, real)', 1, 'line'],
]
// 四件只在 entry 之前改；计数先在原文上核完，不符即拒绝且不改任何输入；替换行不得等于锚点行。
export function mountedHandoffUpdates(updates, mode, pin) {
  assert(mode === 'normal' || mode === 'return', 'MOUNTED_MODE')
  const [dev, ino] = assertMountedPin(pin)
  const tables = {
    'slots.mjs': MOUNTED_SLOTS(dev, ino),
    'compact-live.mjs': MOUNTED_COMPACT,
    'runtime-k11.mjs': MOUNTED_RUNTIME,
    'e48-control-k11.mjs': mode === 'return' ? MOUNTED_CONTROL_RETURN : [],
  }
  const out = {}
  for (const [name, table] of Object.entries(tables)) {
    const item = updates[name]
    assert(item !== undefined && item !== null, 'MOUNTED_ITEM ' + name)
    const source = item.toString()
    const bare = line => line.endsWith('\r') ? line.slice(0, -1) : line
    const lines = source.split('\n')
    for (const [anchor, replacement, times, kind] of table) {
      assert(replacement !== anchor, 'MOUNTED_REENTRY ' + name)
      const count = kind === 'fragment' ? source.split(anchor).length - 1
        : lines.filter(line => bare(line) === anchor).length
      assert.equal(count, times, 'MOUNTED_ANCHOR ' + name + ': ' + anchor.trim())
    }
    let text = lines.map(line => {
      const body = bare(line)
      for (const [anchor, replacement, , kind] of table) {
        if (kind !== 'fragment' && body === anchor) return replacement + line.slice(body.length)
      }
      return line
    }).join('\n')
    for (const [anchor, replacement, , kind] of table) {
      if (kind === 'fragment') text = text.split(anchor).join(replacement)
    }
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: text })
    out[name] = Buffer.from(text, 'utf8')
  }
  return out
}
// 外层接线：只在 mounted 分支把固定私有挂载点绑进 $r/work/e48-volume；片段本身不含单引号，$ 由内层 shell 展开。
const MOUNTED_PROC_ANCHOR = 'mount -t proc proc "$r/proc"'
const MOUNTED_VOLUME_MARK = '# BEGIN E48 MOUNTED VOLUME'
export function mountedVolumeFragment(dev, ino) {
  const pin = assertMountedPin([dev, ino])
  return [
    '# BEGIN E48 MOUNTED VOLUME',
    'e48_mv_src=/run/fams-e48-volume',
    'e48_mv_dst=$r/work/e48-volume',
    'e48_mv_pin=' + pin[0] + ':' + pin[1],
    'e48_mv_stop() { echo "E48_MOUNTED_VOLUME $1" >&2; exit 1; }',
    'e48_mv_dir() {',
    '  local e48_mv_p=$1 e48_mv_l=$2 e48_mv_list',
    '  [[ -d "$e48_mv_p" && ! -L "$e48_mv_p" ]] || e48_mv_stop "$e48_mv_l"',
    '  [[ "$(cd "$e48_mv_p" && pwd -P)" == "$e48_mv_p" ]] || e48_mv_stop "$e48_mv_l"',
    '  [[ "$(stat -c "%d:%i" "$e48_mv_p")" == "$e48_mv_pin" ]] || e48_mv_stop "$e48_mv_l"',
    '  e48_mv_list=$(find "$e48_mv_p" -mindepth 1 -maxdepth 1 -print -quit) || e48_mv_stop "$e48_mv_l"',
    '  [[ -z "$e48_mv_list" ]] || e48_mv_stop "$e48_mv_l"',
    '}',
    'e48_mv_mount() {',
    '  local e48_mv_p=$1 e48_mv_l=$2 e48_mv_n=0 e48_mv_i e48_mv_nf e48_mv_dash',
    '  local -a e48_mv_f',
    '  while read -r -a e48_mv_f; do',
    '    [[ -n "${e48_mv_f[4]:-}" ]] || continue',
    '    case "${e48_mv_f[4]}" in',
    '      "$e48_mv_p")',
    '        e48_mv_n=$((e48_mv_n + 1))',
    '        [[ ",${e48_mv_f[5]:-}," == *,rw,* && ",${e48_mv_f[5]:-}," == *,nosuid,* && ",${e48_mv_f[5]:-}," == *,nodev,* ]] || e48_mv_stop "$e48_mv_l"',
    '        e48_mv_nf=${#e48_mv_f[@]}',
    '        e48_mv_dash=6',
    '        while [[ "$e48_mv_dash" -lt "$e48_mv_nf" && "${e48_mv_f[e48_mv_dash]:-}" != - ]]; do',
    '          e48_mv_dash=$((e48_mv_dash + 1))',
    '        done',
    '        [[ "$e48_mv_dash" -lt "$e48_mv_nf" ]] || e48_mv_stop "$e48_mv_l"',
    '        [[ "${e48_mv_f[e48_mv_dash + 1]:-}" == 9p || "${e48_mv_f[e48_mv_dash + 1]:-}" == tmpfs ]] || e48_mv_stop "$e48_mv_l"',
    '        e48_mv_i=6',
    '        while [[ "$e48_mv_i" -lt "$e48_mv_dash" ]]; do',
    '          case "${e48_mv_f[e48_mv_i]}" in',
    '            shared:*|master:*|unbindable*) e48_mv_stop "$e48_mv_l" ;;',
    '          esac',
    '          e48_mv_i=$((e48_mv_i + 1))',
    '        done',
    '        ;;',
    '      "$e48_mv_p"/*) e48_mv_stop "$e48_mv_l" ;;',
    '    esac',
    '  done < /proc/self/mountinfo',
    '  [[ "$e48_mv_n" == 1 ]] || e48_mv_stop "$e48_mv_l"',
    '}',
    '[[ "$r" == /tmp/root ]] || e48_mv_stop ROOT',
    '[[ -d "$r/work" && ! -L "$r/work" ]] || e48_mv_stop WORK',
    '[[ "$(cd "$r/work" && pwd -P)" == "$r/work" ]] || e48_mv_stop WORK_CANON',
    '[[ ! -e "$e48_mv_dst" && ! -L "$e48_mv_dst" ]] || e48_mv_stop TARGET_EXISTS',
    'e48_mv_dir "$e48_mv_src" SOURCE_DIR',
    'e48_mv_mount "$e48_mv_src" SOURCE_MOUNT',
    'mkdir "$e48_mv_dst" || e48_mv_stop TARGET_MKDIR',
    'mount --bind "$e48_mv_src" "$e48_mv_dst" || e48_mv_stop BIND',
    'mount --make-private "$e48_mv_dst" || e48_mv_stop PRIVATE',
    'mount -o remount,bind,rw,nosuid,nodev,noexec "$e48_mv_dst" || e48_mv_stop REMOUNT',
    'e48_mv_dir "$e48_mv_dst" TARGET_DIR',
    'e48_mv_mount "$e48_mv_dst" TARGET_MOUNT',
    '# END E48 MOUNTED VOLUME',
  ].join(String.fromCharCode(10))
}
export function mountedVolumeController(controller, pin) {
  const [dev, ino] = assertMountedPin(pin)
  const nl = String.fromCharCode(10)
  const source = controller.toString('utf8')
  // 已接线文本再接线必须拒绝；锚点按整行唯一匹配，注释里的同形行不算，首行也算。
  assert(!source.includes(MOUNTED_VOLUME_MARK), 'MOUNTED_ALREADY_WIRED')
  const bare = line => line.endsWith('\r') ? line.slice(0, -1) : line
  const lines = source.split('\n')
  const hits = lines.filter(line => bare(line) === MOUNTED_PROC_ANCHOR).length
  assert.equal(hits, 1, 'unexpected controller anchor: ' + MOUNTED_PROC_ANCHOR)
  const text = lines.map(line => {
    const body = bare(line)
    return body === MOUNTED_PROC_ANCHOR
      ? MOUNTED_PROC_ANCHOR + line.slice(body.length) + nl + mountedVolumeFragment(dev, ino)
      : line
  }).join('\n')
  execFileSync('/bin/bash', ['-n'], { input: text })
  return Buffer.from(text, 'utf8')
}
// 装配/交接/解码共用内核：目标、回执、计划来源与工具共享目录全部由 context 给出。
// Installed code and ledger must both exercise the deployment filesystem.
// Keep the original two names for the same file, and all lock/sidecar checks.
function nativeLedger(updates, state) {
  const [dev, ino] = assertMountedPin(state)
  const file = 'e48-control-k11.mjs', compact = 'compact-live.mjs'
  const copy = "  fs.cpSync('/work/C/backend/prisma', APP_BACKEND + '/prisma', { recursive: true })"
  const checks = `  const ledgerHome = APP_BACKEND + '/prisma'
  const checkState = p => {
    const st = fs.lstatSync(p,{bigint:true})
    assert(st.isDirectory() && fs.realpathSync(p) === p)
    assert.equal(fs.statfsSync(p).type,0x01021997,'NOT_9P')
    assert.deepEqual([String(st.dev),String(st.ino)],['${dev}','${ino}'],'STATE_DRIFT')
    assert.deepEqual(fs.readdirSync(p),[],'STATE_BUSY')
  }
  checkState('/work/e48-state')
  assert.deepEqual(fs.readdirSync(ledgerHome),[])
  mount(['--bind','/work/e48-state',ledgerHome])
  checkState(ledgerHome)
  console.log('E48_STATE_MOUNT 9p ${dev}:${ino}')
`
  let body = sub(updates[file].toString(),copy,checks+copy)
  body = sub(body,'  assert.equal(fs.statfsSync(APP_DB).type, TMPFS)',
    `  assert.equal(fs.statfsSync(APP_DB).type,0x01021997)
  assert.equal(String(fs.statSync(APP_DB,{bigint:true}).dev),'${dev}')`)
  // Mounts block the event loop longer than the controller's keep-alive.
  // Start fresh from the first session request, never retry a command.
  body = sub(body,'headers: { origin: ORIGIN',"headers: { connection: 'close', origin: ORIGIN",4)
  body = sub(body,"phase: 'failed', code: error?.code ?? null,",
    "phase: 'failed', code: error?.code ?? null, causeCode: error?.cause?.code ?? null,")
  const counted = `    const ledger = p.startsWith(volume+'/backend/prisma/')
    assert.equal(st.dev,ledger ? ${dev}n : fs.statSync('/tmp',{bigint:true}).dev)
    const key = st.dev+':'+st.ino
    if(seen.has(key)) return
    seen.add(key)`
  const scan = sub(updates[compact].toString(),`    assert.equal(st.dev,fs.statSync('/tmp',{bigint:true}).dev)
    if(seen.has(st.ino.toString())) return
    seen.add(st.ino.toString())`,counted)
  for (const [k,source] of [[file,body],[compact,scan]]) {
    execFileSync(process.execPath,['--input-type=module','--check'],{input:source})
    updates[k] = Buffer.from(source)
  }
}

// 旧 107 的 context 逐字节保持原行为；S1 只换已核参数，不复制控制器。
// The pre-cutover server predates the /daily-reviews/run principal guard.
// Send the same split, foreign POST to N's guarded execution-fact entry.
// This is a synthetic rejection probe, never a successful business write.
export function preCutoverProbe(source) {
  assert.equal(sha(source), drain)
  let code = sub(source, "const denied = JSON.stringify({userId:'foreign',brokerWorkflow:false,idempotencyKey:receipt.key})",
    `assert.equal(receipt.key,'pre-cutover')
  const denied = JSON.stringify({userId:'foreign',confirmed:true,idempotencyKey:receipt.key})`)
  code = sub(code, "'POST '+path+'run HTTP/1.1',host,", "'POST /api/v1/portfolio-execution/batches HTTP/1.1',host,")
  return sub(code, "assert.equal(JSON.parse(response(403).toString()).code,'ACCOUNT_MISMATCH')",
    `const refusal = JSON.parse(response(403).toString())
    assert.equal(refusal.code,'EXECUTION_FACT_LOCAL_PRINCIPAL_REQUIRED')
    assert.equal(refusal.schemaVersion,'portfolio.execution-fact.error.v1')
    assert.equal(refusal.retryable,false)
    assert.deepEqual(refusal.permissionState,{
      canCreateOrder:false,orderCreateAllowed:false,formalTradingUnlocked:false,autoTradeUnlocked:false,
    })
    r.log({phase:'pre-cutover-refused',code:refusal.code,status:403})`)
}

// N's stop command queries /health. Use the return-N verifier for that
// exact interval, not an exemption for the traffic or either other server.
function preCutoverWindows(source, windows) {
  const stop = '      stopped=await stopVersion(cookie,leg)'
  const call = '  await drain(r,{base:BACKEND},{id:review,key})'
  const after = `  assert.equal(effects(),expected)
  report({point:'settled',unchanged:true,commandId:stopped.commandId,pid:expectedPid})`
  let text = sub(source, stop,
    `      if (n) {
        n.capture('n-before-stop')
        beforeStop = n.verify('n-probe','strict','n-before-probe','n-before-stop')
        assert.equal(effects(),expected)
        t0 = Date.now()
      }
${stop}
      if (n) {
        const t1 = Date.now()
        n.capture('n-after-stop')
        duringStop = n.verify('n-stop','maintenance','n-before-stop','n-after-stop',{t0,t1})
      }`)
  text = sub(text,call,
    `  const n = leg === 'N-before-C' ? (${windows.toString()})({DatabaseSync,APP_DB,createHash}) : null
  let t0, beforeStop, duringStop
  if (n) {
    assert.equal(switchScene,'inflight')
    assert.equal(effects(),expected)
    n.capture('n-before-probe')
  }
${call}`)
  return sub(text,after,
    `  if (n) {
    n.capture('n-settled')
    const settled = n.verify('n-settled','strict','n-after-stop','n-settled')
    const rawEqual = effects() === expected
    assert.equal(rawEqual,!duringStop.changed)
    report({point:'settled',rawEqual,windows:[beforeStop,duringStop,settled],commandId:stopped.commandId,pid:expectedPid})
  } else {
${after.split('\n').map(s=>'  '+s).join('\n')}
  }`)
}

async function joinKernel(context, work, space, files, withReceipts, withPrestart, fault, returnN, custodyId = null, volume = null, mounted = null, state = null, scene = null) {
  assertKernelFlags(context, withPrestart, fault, returnN)
  const kind = returnDriverKind(context, returnN)
  assert.ok(custodyId === null || typeof custodyId === 'string', 'CUSTODY_ID')
  assert.ok(custodyId === null || kind === 'history' || kind === 'capture', 'CUSTODY_HIST_ONLY')
  const target = context.target
  const receipt = JSON.parse(read(fileURLToPath(new URL(context.receiptPath, import.meta.url)), context.receiptSha))
  const digests = Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(v)]))
  if (context.verifyReceipt) context.verifyReceipt(receipt, digests)
  assert.deepEqual(digests, receipt.tools)
  const { manifest, priorBytes } = await context.plan(work)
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
  const updates = toolsForTarget(old, context)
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
    let text = base
    if (returnN) {
      const driver = await import('./return-driver.mjs')
      if (kind === 'capture') {
        const applyReturn = context.identity === 'CAP242' ? driver.withTransitionReturnDriver
          : context.identity === 'CAP185' ? driver.withReanchorReturnDriver
          : context.identity === 'CAP175' ? driver.withSleeveReturnDriver
          : context.identity === 'CAP151' ? driver.withChannelReturnDriver
          : context.identity === 'CAP144' ? driver.withCaptureRowReturnDriver : driver.withCaptureReturnDriver
        text = await applyReturn(base, work, manifest, custodyId)
      }
      else if (kind === 'history') text = await driver.withHistoryReturnDriver(base, work, manifest, ...(custodyId === null ? [] : [custodyId]))
      else text = driver.withReturnDriver(base, target.budget)
    }
    execFileSync(process.execPath, ['--input-type=module',
      '--check'], { input: text })
    updates[key] = Buffer.from(text, 'utf8')
  }
  // 同卷文件号精度：只在受限的两种装配下、entry 之前改 updates 里三件；旧路径一律不进这里。
  if (volume !== null) Object.assign(updates, volumeHandoffUpdates(updates, volume))
  if (mounted !== null) Object.assign(updates, mountedHandoffUpdates(updates, volume, mounted))
  // 首次 C 接管前双路历史保全：仅 mounted 分支，在 mountedHandoffUpdates 之后、entry 之前接入，摘要由 entry 重算。
  if (mounted !== null) Object.assign(updates, historyGuardUpdates(updates))
  if (state !== null) {
    assert(mounted && ['CAP185','CAP242'].includes(context.identity) && state[0] === mounted[0] && state[1] !== mounted[1])
    nativeLedger(updates,state)
    withNativeIO(updates,returnN,sub)
    if (scene === 'inflight') {
      assert.equal(returnN,false)
      wire.next = preCutoverProbe(wire.next)
      const key = 'e48-control-k11.mjs'
      const { e48DbWindows } = await import('./return-driver.mjs')
      const traffic = preCutoverWindows(updates[key].toString(), e48DbWindows)
      execFileSync(process.execPath, ['--input-type=module', '--check'], {input: traffic})
      updates[key] = Buffer.from(sub(traffic,drain,sha(wire.next)))
    }
  }
  let controller = entry(old,updates,h2,withReceipts,context)
  if (scene === 'inflight') controller = Buffer.from(sub(controller.toString(),drain,sha(wire.next)))
  if (context.checkController) context.checkController(controller.toString('utf8'))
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
  // 单一父挂载外层接线：仅 mounted 分支，在两支 controller 改完之后、用 sha(controller) 装配外层之前插入一次。
  if (mounted !== null && ['CAP185','CAP242'].includes(context.identity)) {
    // The page proxy is copied from continuation-36, outside the runtime module table.
    const before = 'fb6d98147199b1b5de2d1b567e1783e8d234277daecfefdcaa121092a66e1c75'
    const original = read(root + '/continuation-36/proxy-assets.mjs', before)
    const proxy = Buffer.from(sub(original.toString(), "const dist = '/tmp/target/frontend/dist'",
      "const dist = '" + MOUNTED_WEB + "'"))
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input:proxy })
    const body = sub(controller.toString(), '"$prev/proxy-assets.mjs"', '"$E48_PROBE/proxy-assets.mjs"', 3)
    controller = Buffer.from(sub(body, before, sha(proxy)))
    files['proxy-assets.mjs'] = proxy
  }
  if (mounted !== null) controller = mountedVolumeController(controller, mounted)
  if (state !== null) {
    const another = mountedVolumeFragment(...state).replaceAll('e48-volume','e48-state')
    const body = sub(controller.toString(),MOUNTED_PROC_ANCHOR,MOUNTED_PROC_ANCHOR+'\n'+another)
    execFileSync('/bin/bash',['-n'],{ input:body })
    controller = Buffer.from(body)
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
  if (context.shareToolsDir) shareTools(files, root + context.shareToolsDir, withReceipts)
  if(returnN) files['proxy-scope.mjs']=returnProxy
}

export async function joinHandoff(work, space, files,
  withReceipts = false, withPrestart = false, fault = false,
  returnN = false) {
  return joinKernel(B107_CONTEXT, work, space, files, withReceipts, withPrestart, fault, returnN)
}

// S1（已核 126）交接与回执：走同一个内核，只换已核目标参数与回执，不新建维护流程、不跑旧批。
export async function joinS1Handoff(work, space, files, withReceipts = false) {
  const { S1_EXPECTED } = await import('../release/bplus/s1-assembly.mjs')
  assertS1TableMatches(S1_EXPECTED)
  const context = {
    identity: S1_CONTROL_TARGET,
    target: s1ControlTarget(),
    receiptPath: S1_ASSEMBLY_RECEIPT,
    receiptSha: S1_ASSEMBLY_RECEIPT_SHA,
    plan: async root => {
      const { buildS1Plan } = await import('../release/bplus/candidate-plan.mjs')
      const plan = await buildS1Plan(root, S1_EXPECTED.scope)
      return { manifest: plan.manifest, priorBytes: plan.priorBytes }
    },
    // 新分支禁止 shareTools 到 source-109：保留本批全部工具，逐件核摘要。
    shareToolsDir: null,
    allowPrestart: false, allowReturnN: false,
    verifyReceipt: (receipt, digests) => {
      assertS1Receipt(receipt)
      assertS1ToolDigests(digests, receipt.tools)
    },
    checkController: text => {
      assert(!text.includes('b107-'), 'the S1 controller must not carry an old 107 label')
      for (const role of ['C', 'R']) for (const side of ['input', 'runtime']) {
        const label = s1LayerLabel(role, side)
        assertS1Label(label)
        assert(text.includes('--label ' + label), 'the S1 controller must label ' + label)
      }
    },
  }
  return joinKernel(context, work, space, files, withReceipts, false, false, false)
}

// HIST context 工厂：目标、回执、计划来源与控制器校验只此一份；默认不开 prestart 与 return-n。
// 不接受任何覆盖对象：只有明确的布尔 true 才放行固化的三项，plan、identity、verifyReceipt 不可替换。
export function historyContext(wide = false) {
  assert.equal(typeof wide, 'boolean', 'the HIST wide switch must be a boolean')
  assertHistoryTableFile()
  const context = Object.freeze({
    identity: HISTORY_CONTROL_TARGET,
    target: historyControlTarget(),
    receiptPath: HISTORY_ASSEMBLY_RECEIPT,
    receiptSha: HISTORY_ASSEMBLY_RECEIPT_SHA,
    plan: async root => {
      const { buildHistoryPlan } = await import('../release/bplus/candidate-plan.mjs')
      const plan = await buildHistoryPlan(root)
      return { manifest: plan.manifest, priorBytes: plan.priorBytes }
    },
    // 新分支禁止 shareTools 到 source-109：保留本批全部工具，逐件核摘要。
    shareToolsDir: null,
    allowPrestart: false, allowReturnN: false,
    verifyReceipt: (receipt, digests) => {
      assertHistoryReceipt(receipt)
      assertHistoryToolDigests(digests, receipt.tools)
    },
    checkController: text => {
      assert(!text.includes('b107-'), 'the HIST controller must not carry an old 107 label')
      assert(!text.includes('s126-'), 'the HIST controller must not carry an old 126 label')
      for (const role of ['C', 'R']) for (const side of ['input', 'runtime']) {
        const label = historyLayerLabel(role, side)
        assertHistoryLabel(label)
        assert(text.includes('--label ' + label), 'the HIST controller must label ' + label)
      }
    },
  })
  if (!wide) return context
  return Object.freeze({ ...context, allowPrestart: true, allowReturnN: true, historyReturn: true })
}

// HIST（已核 127）交接与回执：走同一个内核，只换已核目标参数与 127 回执，不新建维护流程、不跑旧批。
// 表与 history-target.json 原字节绑定；实算原计划与既有 priorBytes 由内核逐字段对表。
export async function joinHistoryHandoff(work, space, files, withReceipts = false) {
  const context = historyContext()
  return joinKernel(context, work, space, files, withReceipts, false, false, false)
}

// No caller-supplied plan, limits or tool overrides. The common kernel
// compares all five unjoined tools and the full regenerated manifest.
async function captureContext(returnN = false, identity = 'CAP137') {
  const { buildCapturePlan, buildCaptureRowPlan, buildChannelPlan, buildSleevePlan, buildReanchorPlan, buildTransitionPlan } = await import('../release/bplus/candidate-plan.mjs')
  const { receiptPath, receiptSha } = captureHandoffProfile(identity)
  const context = {
    identity, target: captureControlTarget(identity),
    receiptPath, receiptSha,
    plan: identity === 'CAP242' ? buildTransitionPlan
      : identity === 'CAP185' ? buildReanchorPlan
      : identity === 'CAP175' ? buildSleevePlan
      : identity === 'CAP151' ? buildChannelPlan : identity === 'CAP144' ? buildCaptureRowPlan : buildCapturePlan,
    shareToolsDir: null,
    allowPrestart: false, allowReturnN: false,
    verifyReceipt: (receipt, digests) => assertHistoryToolDigests(digests, receipt.tools),
    checkController(text) {
      const labels = Array.from(text.matchAll(/--label\s+((?:hist|s126|b107|cap\d+)-\S+)/g), match => match[1])
      assert.deepEqual(labels, ['runtime', 'input', 'rollback-runtime', 'rollback-input']
        .map(name => identity.toLowerCase() + '-' + name))
    },
  }
  return returnN ? { ...context, allowPrestart: true, allowReturnN: true } : context
}

export async function joinCaptureHandoff(work, space, files) {
  return joinKernel(await captureContext(), work, space, files, true, false, false, false)
}

export async function joinCaptureReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 139, 'CAPTURE_CUSTODY_ID')
  return joinKernel(await captureContext(true), work, space, files, true, true, true, true, id)
}

export async function joinCaptureRowHandoff(work, space, files) {
  return joinKernel(await captureContext(false, 'CAP144'), work, space, files, true, false, false, false)
}

export async function joinCaptureRowReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 146, 'CAPTURE_ROW_CUSTODY_ID')
  return joinKernel(await captureContext(true, 'CAP144'), work, space, files, true, true, true, true, id)
}

export async function joinChannelHandoff(work, space, files) {
  return joinKernel(await captureContext(false, 'CAP151'), work, space, files, true, false, false, false)
}

export async function joinChannelReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 153, 'CHANNEL_CUSTODY_ID')
  return joinKernel(await captureContext(true, 'CAP151'), work, space, files, true, true, true, true, id)
}

export async function joinSleeveHandoff(work, space, files) {
  return joinKernel(await captureContext(false, 'CAP175'), work, space, files, true, false, false, false)
}

export async function joinSleeveReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 177, 'SLEEVE_CUSTODY_ID')
  return joinKernel(await captureContext(true, 'CAP175'), work, space, files, true, true, true, true, id)
}

export async function joinTransitionHandoff(work, space, files) {
  return joinKernel(await captureContext(false, 'CAP242'), work, space, files, true, false, false, false)
}

export async function joinTransitionReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 244, 'TRANSITION_CUSTODY_ID')
  return joinKernel(await captureContext(true, 'CAP242'), work, space, files, true, true, true, true, id)
}

export async function joinReanchorHandoff(work, space, files) {
  return joinKernel(await captureContext(false, 'CAP185'), work, space, files, true, false, false, false)
}

export async function joinReanchorReturnNHandoff(work, space, files, id) {
  assert(arguments.length === 4 && typeof id === 'string' && /^[1-9]\d{2}$/.test(id) &&
    Number(id) >= 188, 'REANCHOR_CUSTODY_ID')
  return joinKernel(await captureContext(true, 'CAP185'), work, space, files, true, true, true, true, id)
}

// Offline assembly only. Both use the same mount, history guard and
// recovery logic. A caller may select a named entry, never the custody ID.
async function mountedCapture(identity, work, space, files, mode, pin, state = null, scene = null) {
  assert(mode === 'normal' || mode === 'return', 'MOUNTED_MODE')
  const mounted = assertMountedPin(pin)
  const returning = mode === 'return'
  const context = await captureContext(returning, identity)
  const custody = { CAP137: '139', CAP144: '146', CAP151: '153', CAP175: '177', CAP185: '188', CAP242: '244' }[identity]
  return joinKernel(context, work, space, files, true, returning, returning, returning,
    returning ? custody : null, mode, mounted, state, scene)
}

export async function joinCaptureMountedHandoff(work, space, files, mode, pin) {
  return mountedCapture('CAP137', work, space, files, mode, pin)
}

export async function joinCaptureRowMountedHandoff(work, space, files, mode, pin) {
  assert.equal(arguments.length, 5, 'MOUNTED_ARGS')
  return mountedCapture('CAP144', work, space, files, mode, pin)
}

export async function joinChannelMountedHandoff(work, space, files, mode, pin) {
  assert.equal(arguments.length, 5, 'MOUNTED_ARGS')
  return mountedCapture('CAP151', work, space, files, mode, pin)
}

export async function joinSleeveMountedHandoff(work, space, files, mode, pin) {
  assert.equal(arguments.length, 5, 'MOUNTED_ARGS')
  return mountedCapture('CAP175', work, space, files, mode, pin)
}


export async function joinReanchorRehearsal(work, space, files, mode, id, name) {
  const root = rehearsalRoot(id, name)
  const st = fs.lstatSync(root, {bigint:true})
  assert(st.isDirectory() && fs.realpathSync(root) === root &&
    st.uid === BigInt(process.getuid()) && (st.mode & 0o7777n) === 0o700n, 'VOLUME_OWNER')
  assert(fs.statfsSync(root).type === 0x01021994 &&
    st.dev === fs.statSync('/dev/shm', {bigint:true}).dev, 'RAM_ONLY')
  assert.deepEqual(fs.readdirSync(root), [], 'VOLUME_BUSY')
  const pin = [String(st.dev), String(st.ino)]
  await joinReanchorMountedHandoff(work, space, files, mode, pin)
  // Bind only after unshare. The inner controller checks the same pin again.
  const anchor = 'mount --make-rprivate /'
  const alias = [
    anchor,
    '[[ "$(stat -c %d:%i:%a:%u ' + root + ')" == ' + pin.join(':') + ':700:0 ]]',
    '[[ "$(stat -f -c %T ' + root + ')" == tmpfs ]]',
    'mount -t tmpfs -o size=1m,mode=0700,nosuid,nodev,noexec tmpfs /run',
    'mkdir /run/fams-e48-volume',
    'mount --bind ' + root + ' /run/fams-e48-volume',
    'mount --make-private /run/fams-e48-volume',
    'mount -o remount,bind,rw,nosuid,nodev,noexec /run/fams-e48-volume',
  ].join('\n')
  let script = sub(files['bplus-check.sh'].toString(), anchor, alias)
  // Preserve the 1792 MiB combined budget: 1446 build + 256 controller + 89 volume + 1 alias.
  script = sub(script, 'size=1536m,', 'size=1446m,')
  script = sub(script, '== 1610612736 ]]', '== 1516240896 ]]')
  execFileSync('/bin/bash', ['-n'], { input:script })
  files['bplus-check.sh'] = Buffer.from(script)
}

export function joinReanchorWindows(work, space, files, mode, id, ticket, scene) {
  return joinWindows('CAP185', work, space, files, mode, id, ticket, scene)
}

export function joinTransitionWindows(work, space, files, mode, id, ticket, scene) {
  assert(/^[1-9]\d{2}$/.test(id) && Number(id) >= 253, 'transition switch batch')
  return joinWindows('CAP242', work, space, files, mode, id, ticket, scene)
}

async function joinWindows(target, work, space, files, mode, id, ticket, scene) {
  const { sequence } = await import('./windows.mjs')
  assert(['calibration-n','calibration-r',...sequence].includes(scene))
  assert.equal(mode, ['calibration-n','startup-failure'].includes(scene) ? 'return' : 'normal')
  const v = windowsVolume(id, ticket)
  await mountedCapture(target,work,space,files,mode,v.code,v.state,scene)
  const handoff = sub(files['handoff.sh'].toString(),'bind_post(){',
    'export E48_SWITCH_SCENE='+scene+'\nbind_post(){')
  execFileSync('/bin/bash',['-n'],{input:handoff})
  const original = sha(files['handoff.sh'])
  files['handoff.sh'] = Buffer.from(handoff)
  const anchor = 'mount --make-rprivate /'
  const alias = [anchor,
    '[[ "$(stat -c %d:%i ' + v.dir + ')" == ' + v.root.join(':') + ' ]]',
    'mount -t tmpfs -o size=1m,mode=0700,nosuid,nodev,noexec tmpfs /run']
  for (const role of ['code','state']) {
    const root = v.dir + '/' + role + '-' + id
    const dst = '/run/fams-e48-' + (role === 'code' ? 'volume' : 'state')
    alias.push(
      '[[ "$(stat -c %d:%i ' + root + ')" == ' + v[role].join(':') + ' ]]',
      '[[ "$(stat -f -c %t ' + root + ')" == 1021997 ]]',
      'mkdir ' + dst,
      'mount --bind ' + root + ' ' + dst,
      'mount --make-private ' + dst,
      'mount -o remount,bind,rw,nosuid,nodev,noexec ' + dst)
  }
  let script = sub(files['bplus-check.sh'].toString(),anchor,alias.join('\n'))
  script = sub(script, original, sha(files['handoff.sh']))
  script = sub(script, 'size=1536m,', 'size=1446m,')
  script = sub(script, '== 1610612736 ]]', '== 1516240896 ]]')
  execFileSync('/bin/bash', ['-n'], {input:script})
  files['bplus-check.sh'] = Buffer.from(script)
}

export async function joinReanchorMountedHandoff(work, space, files, mode, pin) {
  assert.equal(arguments.length, 5, 'MOUNTED_ARGS')
  return mountedCapture('CAP185', work, space, files, mode, pin)
}
export async function joinTransitionMountedHandoff(work, space, files, mode, pin) {
  assert.equal(arguments.length, 5, 'MOUNTED_ARGS')
  return mountedCapture('CAP242', work, space, files, mode, pin)
}

// HIST 写前失败回退：唯一受限具名入口，withReceipts、withPrestart、fault、returnN 固定全 true；
// 普通 HIST 与 S1 路径不接受宽开关，N 原版不改。
export async function joinHistoryReturnNHandoff(work, space, files, custodyId = null) {
  const context = historyContext(true)
  return joinKernel(context, work, space, files, true, true, true, true, custodyId)
}

// 同卷文件号精度：只离线装配的具名入口；mode 只接受 normal 与 return。
// normal 对应 128 批的 joinHistoryHandoff(..., true)，return 对应 136 批的 joinHistoryReturnNHandoff(..., '136')；
// 原调用、旧字节、CLI、路径与额度一律不变。
export async function joinHistoryVolumeHandoff(work, space, files, mode) {
  assert(mode === 'normal' || mode === 'return', 'VOLUME_MODE')
  if (mode === 'normal') {
    return joinKernel(historyContext(), work, space, files, true, false, false, false, null, 'normal')
  }
  return joinKernel(historyContext(true), work, space, files, true, true, true, true, '136', 'return')
}
// 单一父挂载精确交接：只离线装配，不读外部环境，不把 pin 当授权；四件更新后由 entry 重算嵌套摘要。
export async function joinHistoryMountedHandoff(work, space, files, mode, pin) {
  assert(mode === 'normal' || mode === 'return', 'MOUNTED_MODE')
  const mounted = assertMountedPin(pin)
  if (mode === 'normal') {
    return joinKernel(historyContext(), work, space, files, true, false, false, false, null, 'normal', mounted)
  }
  return joinKernel(historyContext(true), work, space, files, true, true, true, true, '136', 'return', mounted)
}
