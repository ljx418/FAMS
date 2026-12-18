// 第 47 批 D 闭环 47f · 根侧写前拒绝负例（在「增补前基线 + 未布置对照」口径下执行）。
// 关键纠偏：原先在「已冻结根」上跑根侧负例，应用器必然先命中 PRE_LAYER / PRE_BYTES / NEW_TARGET_EXISTS，
//           无任何布置也会命中，因而无法证明逐项写前拒绝真的生效。本电池改为：
//             1) 用安装时留存的写前原像把根精确复原到「增补前」状态（层摘要=已装 C 层、源与账本=before）；
//             2) 先跑一条未布置的对照：应用器必须成功，且输出不得出现任何根侧拒绝标记；
//             3) 再逐例布置 → 断言预定标记出现 → 撤销 → 断言回到增补前状态；
//             4) 最后从增补前状态真实复现一次增补，根必须回到冻结态，且 16 项目标权限位不得漂移。
// 不含递归删除；只精确删除本轮自建的单个临时小文件（rmdir 仅在目录为空时使用）。
// 用法：node d47f-negatives-post.mjs --tools <工具目录> --increment <增补包> --root <安装根>
//        --receipt <安装回执> --preimage <写前原像目录> --work <空目录> --out <回执，必须尚不存在>
// 退出码：0 全部断言成立；1 有负例未按预期；2 用法错误；9 基线/原像/复原不成立。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { layerDigest } from './d47f-layer.mjs'
import * as C from './d47f-contract.mjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const fail = (code, m) => { console.error('REFUSE: ' + m); process.exit(code) }

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) fail(2, '未知参数：' + args[i])
  if (i + 1 >= args.length) fail(2, '参数缺值：' + args[i])
  opt[args[i].slice(2)] = args[i + 1]
}
const NEED = ['tools', 'increment', 'root', 'receipt', 'preimage', 'work', 'out']
for (const k of NEED) if (!opt[k]) fail(2, '缺参数：' + k)
for (const k of NEED) {
  if (!path.isAbsolute(opt[k])) fail(2, '路径必须是绝对路径：' + opt[k])
  if (opt[k].split('/').includes('..')) fail(2, '路径含 .. 段：' + opt[k])
}
const TOOLS = opt.tools, PKG = opt.increment, ROOT = opt.root, RECEIPT = opt.receipt, PRE = opt.preimage, WORK = opt.work, OUTFILE = opt.out
if (fs.existsSync(WORK)) {
  const st = fs.lstatSync(WORK)
  if (!st.isDirectory() || st.isSymbolicLink()) fail(2, '--work 必须是真实目录')
  if (fs.readdirSync(WORK).length !== 0) fail(2, '--work 必须为空：' + WORK)
} else {
  fs.mkdirSync(WORK, { recursive: true })
}
if (fs.existsSync(OUTFILE)) fail(2, '--out 必须尚不存在：' + OUTFILE)
const applier = path.join(TOOLS, 'd47f-increment-apply.mjs')
if (!fs.existsSync(applier)) fail(2, '缺少应用器：' + applier)

const run = (argv) => {
  const r = spawnSync(argv[0], argv.slice(1), { cwd: WORK, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: r.status === null ? -1 : r.status, out: String(r.stdout || '') + String(r.stderr || '') }
}
const apply = (receipt) => run(['node', applier, '--root', ROOT, '--increment', PKG, '--receipt', receipt || RECEIPT])
const abs = (rel) => path.join(ROOT, rel)
const lstatOrNull = (p) => { try { return fs.lstatSync(p) } catch { return null } }

const results = []
let failed = 0
const record = (id, desc, expect, got) => {
  const ok = got.code !== 0 && (expect.code === null || got.code === expect.code) && (expect.markers || []).every((m) => got.out.includes(m))
  if (!ok) failed += 1
  results.push({ id, desc, ok, expectCode: expect.code, gotCode: got.code, markers: expect.markers || [], tail: got.out.split('\n').slice(-6).join('\n') })
  console.log((ok ? 'NEG_OK   ' : 'NEG_FAIL ') + id + ' code=' + got.code + ' :: ' + desc)
  if (!ok) console.log(got.out.split('\n').slice(-12).join('\n'))
}
const recordPlain = (id, desc, ok, got) => {
  if (!ok) failed += 1
  results.push({ id, desc, ok, expectCode: 0, gotCode: got ? got.code : null, markers: [], tail: got ? got.out.split('\n').slice(-6).join('\n') : '' })
  console.log((ok ? 'NEG_OK   ' : 'NEG_FAIL ') + id + (got ? ' code=' + got.code : '') + ' :: ' + desc)
  if (!ok && got) console.log(got.out.split('\n').slice(-12).join('\n'))
}

// —— 写前原像索引校验（与硬编码合同逐项相等） ——
const indexFile = path.join(PRE, 'index.json')
if (!fs.existsSync(indexFile)) fail(9, '写前原像索引缺失：' + indexFile)
let preIndex
try { preIndex = JSON.parse(fs.readFileSync(indexFile, 'utf8')) } catch { fail(9, '写前原像索引不可解析') }
if (preIndex.phase !== 'd47f-preimage') fail(9, '原像索引阶段不符')
if (preIndex.root !== fs.realpathSync(ROOT)) fail(9, '原像索引绑定的根与 --root 不符')
const idxMap = new Map()
for (const e of preIndex.entries) {
  if (idxMap.has(e.target)) fail(9, '原像索引存在重复目标：' + e.target)
  idxMap.set(e.target, e)
}
if (idxMap.size !== C.ROOT_ENTRIES.length) fail(9, '原像索引条目数与硬编码合同不符：' + idxMap.size)
for (const e of C.ROOT_ENTRIES) {
  const r = idxMap.get(e.target)
  if (!r) fail(9, '原像索引缺项：' + e.target)
  if (e.before === null) {
    if (r.present !== false) fail(9, '原像索引对新增项声明了原像：' + e.target)
    continue
  }
  if (r.present !== true) fail(9, '原像索引缺原像：' + e.target)
  const b = fs.readFileSync(path.join(PRE, e.target))
  if (sha(b) !== e.before.sha256 || b.length !== e.before.bytes) fail(9, '原像字节与硬编码合同不符：' + e.target)
  if (r.sha256 !== e.before.sha256 || r.bytes !== e.before.bytes) fail(9, '原像索引自述与硬编码合同不符：' + e.target)
}

// —— 状态判定 ——
const stateOf = () => {
  const g = layerDigest(path.join(ROOT, 'build.ready'))
  const src = sha(fs.readFileSync(abs(C.SOURCE.path)))
  const rows = sha(fs.readFileSync(abs(C.LEDGER.path)))
  const top = fs.readdirSync(ROOT).sort()
  return { g, src, rows, top }
}
const isPreinc = () => {
  const s = stateOf()
  return s.g.digest === C.INSTALLED_ROOT.buildReadyLayer && s.g.files === C.INSTALLED_ROOT.buildReadyFiles && s.g.bytes === C.INSTALLED_ROOT.buildReadyBytes
    && s.src === C.SOURCE.before.sha256 && s.rows === C.LEDGER.before.sha256
    && JSON.stringify(s.top) === JSON.stringify(C.INSTALLED_ROOT.topLevel)
}
const isFrozen = () => {
  const s = stateOf()
  return s.g.digest === C.LAYERS.cFrozen && s.src === C.SOURCE.after.sha256 && s.rows === C.LEDGER.after.sha256
    && JSON.stringify(s.top) === JSON.stringify(C.INSTALLED_ROOT.topLevel)
}
const restorePreinc = () => {
  try {
    for (const e of C.ROOT_ENTRIES) {
      const p = abs(e.target)
      const st = lstatOrNull(p)
      if (st) {
        if (st.isDirectory()) fs.rmdirSync(p)
        else fs.unlinkSync(p)
      }
      if (e.before === null) continue
      const b = fs.readFileSync(path.join(PRE, e.target))
      fs.writeFileSync(p, b, { flag: 'wx' })
      fs.chmodSync(p, parseInt(idxMap.get(e.target).mode, 8))
    }
  } catch (error) {
    fail(9, '复原到增补前状态失败（不做递归清理）：' + String(error && error.message || error))
  }
}

const MARKERS = [
  'PRE_TARGET_SYMLINK', 'PRE_TARGET_NOT_FILE', 'PRE_TARGET_HARDLINK', 'PRE_TARGET_MISSING', 'PRE_BYTES',
  'NEW_TARGET_EXISTS', 'LEFTOVER_TEMP', 'ANCESTOR_SYMLINK', 'ANCESTOR_NOT_DIR', 'ANCESTOR_MISSING',
  'ANCESTOR_ESCAPE', 'PARENT_ESCAPE', 'CASE_COLLISION', 'PRE_LAYER', 'ROOT_TOPLEVEL',
  'RECEIPT_PHASE', 'RECEIPT_ROOT', 'RECEIPT_BUNDLE', 'RECEIPT_ARCHIVES', 'RECEIPT_BYTES',
  'RECEIPT_ENTRIES', 'RECEIPT_ESCAPE', 'RECEIPT_LAYER', 'RECEIPT_TOPLEVEL',
]

if (!isFrozen()) fail(9, '负例开始前根不处于冻结状态')
restorePreinc()
if (!isPreinc()) fail(9, '复原后根不处于增补前状态')

// —— 对照：未布置时应用器必须成功，且不得出现任何根侧拒绝标记 ——
const control = apply()
const controlOk = control.code === 0 && !MARKERS.some((m) => control.out.includes(m))
recordPlain('C0_CONTROL_CLEAN_APPLY', '未布置时应用器必须成功且不出现任何根侧拒绝标记（证明后续标记确由布置引起）', controlOk, control)
if (!isFrozen()) fail(9, '对照写入后根不处于冻结状态')
restorePreinc()
if (!isPreinc()) fail(9, '对照后复原到增补前状态失败')

const T1 = 'build.ready/normalServer.js'
const T2 = 'build.ready/phase-read-manifest.json'
const ANC = 'build.ready/services/review'
const caseRun = (id, desc, expect, arrange, undo) => {
  if (!isPreinc()) fail(9, '负例基线不是增补前状态：' + id)
  arrange()
  const got = apply()
  record(id, desc, expect, got)
  undo()
  if (!isPreinc()) fail(9, '布置撤销后根未回到增补前状态：' + id)
}

caseRun('R1_TARGET_SYMLINK', '前置目标被替换为符号链接', { code: 4, markers: ['PRE_TARGET_SYMLINK'] },
  () => { const p = abs(T1), bak = p + '.d47f-bak'; fs.renameSync(p, bak); fs.symlinkSync(abs('build.ready/normalServer.js.map'), p) },
  () => { const p = abs(T1), bak = p + '.d47f-bak'; fs.unlinkSync(p); fs.renameSync(bak, p) })

caseRun('R2_TARGET_DIR', '前置目标被替换为目录', { code: 4, markers: ['PRE_TARGET_NOT_FILE'] },
  () => { const p = abs(T1), bak = p + '.d47f-bak'; fs.renameSync(p, bak); fs.mkdirSync(p) },
  () => { const p = abs(T1), bak = p + '.d47f-bak'; fs.rmdirSync(p); fs.renameSync(bak, p) })

caseRun('R3_TARGET_HARDLINK', '前置目标存在额外硬链接', { code: 4, markers: ['PRE_TARGET_HARDLINK'] },
  () => { fs.linkSync(abs(T1), abs(T1) + '.d47f-hl') },
  () => { fs.unlinkSync(abs(T1) + '.d47f-hl') })

caseRun('R4_PRE_BYTES', '前置旧字节与合同不符（混版）', { code: 4, markers: ['PRE_BYTES'] },
  () => { const p = abs(T1); fs.writeFileSync(p, Buffer.concat([fs.readFileSync(p), Buffer.from('\n')])) },
  () => { fs.writeFileSync(abs(T1), fs.readFileSync(path.join(PRE, T1))) })

caseRun('R5_NEW_TARGET_EXISTS', '声明为新增的目标已存在', { code: 4, markers: ['NEW_TARGET_EXISTS'] },
  () => { fs.writeFileSync(abs(T2), 'occupied\n') },
  () => { fs.unlinkSync(abs(T2)) })

caseRun('R6_LEFTOVER_TEMP', '目标目录存在上一轮遗留临时文件', { code: 4, markers: ['LEFTOVER_TEMP'] },
  () => { fs.writeFileSync(path.join(abs('build.ready'), '.d47f-apply-0'), 'leftover\n') },
  () => { fs.unlinkSync(path.join(abs('build.ready'), '.d47f-apply-0')) })

caseRun('R7_ANCESTOR_SYMLINK', '目标祖先被替换为符号链接', { code: 4, markers: ['ANCESTOR_SYMLINK'] },
  () => { const p = abs(ANC), bak = p + '.d47f-bak'; fs.renameSync(p, bak); fs.symlinkSync(bak, p) },
  () => { const p = abs(ANC), bak = p + '.d47f-bak'; fs.unlinkSync(p); fs.renameSync(bak, p) })

caseRun('R8_ANCESTOR_NOT_DIR', '目标祖先被替换为普通文件', { code: 4, markers: ['ANCESTOR_NOT_DIR'] },
  () => { const p = abs(ANC), bak = p + '.d47f-bak'; fs.renameSync(p, bak); fs.writeFileSync(p, 'not-a-dir\n') },
  () => { const p = abs(ANC), bak = p + '.d47f-bak'; fs.unlinkSync(p); fs.renameSync(bak, p) })

caseRun('R9_PRE_LAYER', '整层前置摘要与合同不符', { code: 4, markers: ['PRE_LAYER'] },
  () => { fs.writeFileSync(path.join(abs('build.ready'), 'd47f-extra-probe.js'), 'extra\n') },
  () => { fs.unlinkSync(path.join(abs('build.ready'), 'd47f-extra-probe.js')) })

caseRun('R10_ROOT_TOPLEVEL', '根顶层条目集与合同不符', { code: 4, markers: ['ROOT_TOPLEVEL'] },
  () => { fs.writeFileSync(path.join(ROOT, 'd47f-extra-top'), 'extra\n') },
  () => { fs.unlinkSync(path.join(ROOT, 'd47f-extra-top')) })

if (!isPreinc()) fail(9, 'R11 基线不是增补前状态')
{
  const r = path.join(WORK, 'post-bad-receipt.json')
  const doc = JSON.parse(fs.readFileSync(RECEIPT, 'utf8'))
  doc.buildReadyDigest = 'f'.repeat(64)
  fs.writeFileSync(r, JSON.stringify(doc, null, 2) + '\n')
  record('R11_RECEIPT_LAYER', '回执 build.ready 层摘要不符', { code: 9, markers: ['RECEIPT_LAYER'] }, apply(r))
}
if (!isPreinc()) fail(9, 'R11 之后根未保持增补前状态')

// —— 从增补前状态真实复现增补 ——
const reapply = apply()
recordPlain('R13_REAPPLY_FROM_PREINC', '从增补前状态真实复现增补必须成功', reapply.code === 0, reapply)
if (!isFrozen()) fail(9, '复现增补后根不处于冻结状态')

let modeDrift = 0
for (const e of C.ROOT_ENTRIES) {
  const st = lstatOrNull(abs(e.target))
  if (!st || !st.isFile()) { modeDrift += 1; continue }
  const want = e.before === null ? 0o644 : parseInt(idxMap.get(e.target).mode, 8)
  if ((st.mode & 0o7777) !== want) modeDrift += 1
}
recordPlain('R14_MODE_DRIFT', '复现增补后 16 项目标权限位与写前原像一致', modeDrift === 0, null)

// —— 冻结态上再次应用必须拒绝且不得改写任何字节 ——
{
  const before = sha(fs.readFileSync(abs(T1)))
  const got = apply()
  const after = sha(fs.readFileSync(abs(T1)))
  record('R12_NOOP_ON_FROZEN', '根已处于冻结态时应用器必须拒绝且不得改写任何字节', { code: 4, markers: ['PRE_BYTES'] }, got)
  if (before !== after) recordPlain('R12_BYTE_UNCHANGED', '冻结态上被拒绝时目标字节不得变化', false, null)
  else recordPlain('R12_BYTE_UNCHANGED', '冻结态上被拒绝时目标字节未变化', true, null)
}

if (!isFrozen()) {
  failed += 1
  results.push({ id: 'POST_RESTORE', desc: '负例结束后根必须回到冻结状态', ok: false })
  console.log('NEG_FAIL POST_RESTORE 负例结束后根未回到冻结状态')
} else {
  results.push({ id: 'POST_RESTORE', desc: '负例结束后根回到冻结状态', ok: true })
  console.log('NEG_OK   POST_RESTORE :: 根完整复原')
}

const doc = { phase: 'd47f-negatives-post', mode: 'post', ok: failed === 0, cases: results.length, failed, results }
fs.writeFileSync(OUTFILE, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, cases: doc.cases, failed }))
process.exit(failed === 0 ? 0 : 1)
