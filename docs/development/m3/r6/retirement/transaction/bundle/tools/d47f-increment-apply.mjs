// 第 47 批 D 闭环 47f · 增补包写入器（写前拒绝加固版，缺陷 B 纠偏）。
// 相对 ui47e/d47e-increment-apply.mjs 的加固：
//   * 不再依赖「build.ready/ 前缀 + 来件自述」做范围判定：19 项完整清单（16 根侧 + 3 装配侧）、
//     角色、唯一键、输入/输出摘要全部独立硬编码在 d47f-contract.mjs；来件 manifest/files.txt 只作
//     交叉校验，其自述值一律必须与硬编码合同逐项相等。
//   * 来件自身摘要（manifest.json / files.txt）另有外置固定摘要 PACKAGE_DIGESTS。
//   * payload 全量遍历：缺项、多余项、符号链接、额外硬链接、字节不符一律写前拒绝。
//   * 根身份：真实目录、祖先无符号链接、顶层条目集精确相等、且必须绑定本次安装器写出的回执。
//   * 逐项前置：规范化路径、逐层祖先非符号链接且落在根内、目标为普通文件且 nlink===1、
//     旧字节精确相等；目录/文件替换、软硬链替换、越界、混版一律写前拒绝。
//   * 写入采用「同目录 O_EXCL 临时文件 + fsync + rename」，全部前置通过后才开始写；
//     任何后置不符立即中止，不做任何后验修补（避免改坏原文件）。
//   * 无递归删除、无递归清空、无覆盖旧回执；仅在中止时精确删除本轮自建的单个临时小文件。
//   * 违规收集器：同一阶段内收集全部违规并逐条打印（外置摘要不符与语义违规同时可见），
//     退出码取首条违规的码；任何写入都发生在违规集合为空之后。
// 用法：node d47f-increment-apply.mjs --root <可写安装根> --increment <增补包目录> --receipt <安装回执>
// 退出码：0 成功；2 用法错误；4 清单/范围/摘要/根身份/前置不符；5 写入或后置不符；9 回执缺失或绑定不符。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { layerDigest } from './d47f-layer.mjs'
import * as C from './d47f-contract.mjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const hard = (code, m) => { console.error('REFUSE[' + code + '] ' + m); process.exit(code) }
const V = []
const note = (code, m) => { V.push({ code, m }) }
const bail = () => {
  if (V.length === 0) return
  for (const v of V) console.error('REFUSE[' + v.code + '] ' + v.m)
  process.exit(V[0].code)
}

const ILLEGAL = /[\x00-\x1F\x7F<>:"|?*]/
function pathProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return '为空'
  if (rel.startsWith('/') || rel.includes('\\')) return '非法路径'
  if (rel !== rel.normalize('NFC')) return '非 NFC 规范化'
  for (const s of rel.split('/')) {
    if (s === '' || s === '.' || s === '..') return '含空段或点段'
    if (ILLEGAL.test(s)) return '含控制或非法字符'
    if (/[. ]$/.test(s)) return '段尾为点或空格'
  }
  return null
}

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith('--')) hard(2, '未知参数：' + args[i])
  if (i + 1 >= args.length) hard(2, '参数缺值：' + args[i])
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ['root', 'increment', 'receipt']) if (!opt[k]) hard(2, '用法：--root --increment --receipt 必填')
for (const k of ['root', 'increment', 'receipt']) {
  if (!path.isAbsolute(opt[k])) hard(4, '路径必须是绝对路径：' + opt[k])
  if (opt[k].split('/').includes('..')) hard(4, '路径含 .. 段：' + opt[k])
}
const ROOT = opt.root, INC = opt.increment, RECEIPT = opt.receipt

function lstatOrNull(p) { try { return fs.lstatSync(p) } catch { return null } }
function realDir(p, what) {
  const st = lstatOrNull(p)
  if (!st) hard(4, what + ' 不存在：' + p)
  if (st.isSymbolicLink() || !st.isDirectory()) hard(4, what + ' 不是普通目录：' + p)
  for (let q = path.dirname(p); q !== '/'; q = path.dirname(q)) {
    const s = lstatOrNull(q)
    if (!s) hard(4, what + ' 祖先不存在：' + q)
    if (s.isSymbolicLink()) hard(4, what + ' 祖先为符号链接：' + q)
  }
  return fs.realpathSync(p)
}
function realFile(p, what) {
  const st = lstatOrNull(p)
  if (!st) hard(4, what + ' 缺失：' + p)
  if (st.isSymbolicLink() || !st.isFile()) hard(4, what + ' 不是普通文件：' + p)
  if (st.nlink !== 1) hard(4, what + ' 存在额外硬链接：' + p)
  return st
}
if (opt.preimage) {
  if (!path.isAbsolute(opt.preimage)) hard(4, '原像目录路径必须是绝对路径：' + opt.preimage)
  if (opt.preimage.split('/').includes('..')) hard(4, '原像目录路径含 .. 段：' + opt.preimage)
}

// —— 1. 来件结构（硬失败） ——
const INC_REAL = realDir(INC, '增补包目录')
realFile(path.join(INC_REAL, 'manifest.json'), 'manifest.json')
realFile(path.join(INC_REAL, 'files.txt'), 'files.txt')
const manRaw = fs.readFileSync(path.join(INC_REAL, 'manifest.json'))
const filesRaw = fs.readFileSync(path.join(INC_REAL, 'files.txt'))
let man
try { man = JSON.parse(manRaw.toString('utf8')) } catch { hard(4, 'manifest.json 不可解析') }

// —— 2. 来件语义（收集全部违规） ——
if (sha(manRaw) !== C.PACKAGE_DIGESTS.manifest) note(4, 'PIN_MANIFEST_DIGEST: manifest.json 摘要与外置固定值不符')
if (sha(filesRaw) !== C.PACKAGE_DIGESTS.files) note(4, 'PIN_FILES_DIGEST: files.txt 摘要与外置固定值不符')
if (man.schemaVersion !== C.SCHEMA) note(4, 'SCHEMA: 增补包 schema 不符')
const wantPins = {
  bundleDigest: C.BUNDLE.digest,
  installedCLayer: C.INSTALLED_ROOT.buildReadyLayer,
  frozenCLayer: C.LAYERS.cFrozen,
  baselineCLayer: C.LAYERS.cBaseline,
  rInputLayer: C.LAYERS.rInput,
  rFrozenLayer: C.LAYERS.rFrozen,
  srcBefore: C.SOURCE.before.sha256,
  srcAfter: C.SOURCE.after.sha256,
  rowsBefore: C.LEDGER.before.sha256,
  rowsAfter: C.LEDGER.after.sha256,
  phaseRead: C.PHASE_READ.cSha256,
}
if (JSON.stringify(man.pins) !== JSON.stringify(wantPins)) note(4, 'MIXED_VERSION: 来件 pins 与硬编码合同不符（混版或自洽伪造）')
if (JSON.stringify(man.roleCounts) !== JSON.stringify(C.ROLE_COUNTS)) note(4, 'ROLE_COUNTS: 来件角色计数与硬编码合同不符')

const CONTRACT = new Map()
for (const e of C.ROOT_ENTRIES) {
  const why = pathProblem(e.target)
  if (why) hard(4, '合同目标' + why + '：' + e.target)
  CONTRACT.set('root:' + e.target, { scope: 'root', role: e.role, path: e.target, sha256: e.sha256, bytes: e.bytes, before: e.before })
}
for (const e of C.R_ENTRIES) {
  const why = pathProblem(e.rel)
  if (why) hard(4, '合同 R 路径' + why + '：' + e.rel)
  CONTRACT.set('assembled-R:' + e.rel, { scope: 'assembled-R', role: e.role, path: e.rel, sha256: e.sha256, bytes: e.bytes, before: e.before })
}
if (CONTRACT.size !== 19) hard(4, '合同条目数必须为 19')

if (!Array.isArray(man.entries)) note(4, 'ENTRIES: 来件缺 entries')
else {
  if (man.entries.length !== CONTRACT.size) note(4, 'ENTRY_COUNT: 来件条目数与硬编码合同不符：' + man.entries.length)
  const seen = new Set()
  for (const e of man.entries) {
    if (!e || typeof e !== 'object') { note(4, 'ENTRY_SHAPE: 来件条目不是对象'); continue }
    const why = pathProblem(e.path)
    if (why) { note(4, 'PATH_CANONICAL: 来件路径' + why + '：' + String(e.path)); continue }
    const key = e.scope + ':' + e.path
    if (seen.has(key)) { note(4, 'UNIQUE_KEY: 来件唯一键重复：' + key); continue }
    seen.add(key)
    const want = CONTRACT.get(key)
    if (!want) { note(4, 'OUT_OF_SCOPE: 来件含合同外条目（越界或扩范围）：' + key); continue }
    const got = { scope: e.scope, role: e.role, path: e.path, sha256: e.sha256, bytes: e.bytes, before: e.before === null ? null : (e.before && typeof e.before === 'object' ? { sha256: e.before.sha256, bytes: e.before.bytes } : e.before) }
    if (JSON.stringify(got) !== JSON.stringify(want)) note(4, 'ENTRY_MISMATCH: 来件条目与硬编码合同不符：' + key)
  }
  for (const key of CONTRACT.keys()) if (!seen.has(key)) note(4, 'MISSING_ENTRY: 来件缺项：' + key)
}

const filesText = filesRaw.toString('utf8')
if (!filesText.endsWith('\n')) note(4, 'FILES_TXT: files.txt 必须以换行结尾')
else {
  const lines = filesText.slice(0, -1).split('\n')
  if (lines.length !== CONTRACT.size) note(4, 'FILES_TXT: files.txt 行数与硬编码合同不符：' + lines.length)
  const fseen = new Set()
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})  ([A-Za-z-]+):(.+)$/)
    if (!m) { note(4, 'FILES_TXT: 行非法：' + line); continue }
    const key = m[2] + ':' + m[3]
    if (fseen.has(key)) { note(4, 'FILES_TXT: 唯一键重复：' + key); continue }
    fseen.add(key)
    const want = CONTRACT.get(key)
    if (!want || want.sha256 !== m[1]) note(4, 'FILES_TXT: 与硬编码合同不一致：' + key)
  }
  for (const key of CONTRACT.keys()) if (!fseen.has(key)) note(4, 'FILES_TXT: 缺行：' + key)
}

// —— 3. payload 全量遍历 ——
const payloadRoot = path.join(INC_REAL, 'payload')
const payloadFiles = new Map()
const payloadProblems = []
const walkPayload = (d, rel) => {
  for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, ent.name), q = rel ? rel + '/' + ent.name : ent.name
    if (ent.isSymbolicLink()) { payloadProblems.push('PAYLOAD_SYMLINK: ' + q); continue }
    if (ent.isDirectory()) { walkPayload(p, q); continue }
    if (!ent.isFile()) { payloadProblems.push('PAYLOAD_ODD: ' + q); continue }
    const st = fs.lstatSync(p)
    if (st.nlink !== 1) { payloadProblems.push('PAYLOAD_HARDLINK: ' + q); continue }
    payloadFiles.set(q, p)
  }
}
if (lstatOrNull(payloadRoot)) walkPayload(payloadRoot, '')
else payloadProblems.push('PAYLOAD_MISSING_DIR: payload 目录缺失')
for (const m of payloadProblems) note(4, m)
if (payloadFiles.size !== CONTRACT.size) note(4, 'PAYLOAD_COUNT: payload 文件数与硬编码合同不符：' + payloadFiles.size)
const payloadBody = new Map()
for (const [key, want] of CONTRACT) {
  const q = want.scope + '/' + want.path
  const p = payloadFiles.get(q)
  if (!p) { note(4, 'PAYLOAD_MISSING: 增补文件缺失（缺项）：' + key); continue }
  const b = fs.readFileSync(p)
  if (sha(b) !== want.sha256 || b.length !== want.bytes) { note(4, 'PAYLOAD_BYTES: 增补文件摘要或字节与硬编码合同不符：' + key); continue }
  payloadBody.set(key, b)
}
for (const q of payloadFiles.keys()) {
  const i = q.indexOf('/')
  const key = q.slice(0, i) + ':' + q.slice(i + 1)
  if (!CONTRACT.has(key)) note(4, 'PAYLOAD_EXTRA: payload 含合同外文件（越界或扩范围）：' + q)
}
bail()

// —— 4. 根身份（硬失败 + 收集） ——
const ROOT_REAL = realDir(ROOT, '安装根')
const topActual = fs.readdirSync(ROOT_REAL).sort()
if (JSON.stringify(topActual) !== JSON.stringify(C.INSTALLED_ROOT.topLevel)) note(4, 'ROOT_TOPLEVEL: 根顶层条目集与硬编码合同不符（拒绝盲信目标根）')
const rst = lstatOrNull(RECEIPT)
if (!rst) hard(9, '安装回执缺失：' + RECEIPT)
if (rst.isSymbolicLink() || !rst.isFile() || rst.nlink !== 1) hard(9, '安装回执不是单链接普通文件：' + RECEIPT)
let receipt
try { receipt = JSON.parse(fs.readFileSync(RECEIPT, 'utf8')) } catch { hard(9, '安装回执不可解析：' + RECEIPT) }
if (receipt.phase !== 'd47f-install23') note(9, 'RECEIPT_PHASE: 安装回执阶段不符')
if (receipt.rootRealpath !== ROOT_REAL) note(9, 'RECEIPT_ROOT: 安装回执绑定的根与 --root 不符（拒绝盲信目标根）')
if (receipt.bundleDigest !== C.BUNDLE.digest) note(9, 'RECEIPT_BUNDLE: 安装回执封版摘要不符')
if (receipt.archives !== C.BUNDLE.components) note(9, 'RECEIPT_ARCHIVES: 安装回执卷数不符')
if (receipt.payloadBytes !== C.BUNDLE.totalBytes) note(9, 'RECEIPT_BYTES: 安装回执载荷字节不符')
if (receipt.entries !== C.BUNDLE.totalEntries) note(9, 'RECEIPT_ENTRIES: 安装回执条目数不符')
if (receipt.escaping !== 0) note(9, 'RECEIPT_ESCAPE: 安装回执声明仍有逃逸链接')
if (receipt.buildReadyDigest !== C.INSTALLED_ROOT.buildReadyLayer) note(9, 'RECEIPT_LAYER: 安装回执 build.ready 层摘要不符')
if (JSON.stringify(receipt.topLevel) !== JSON.stringify(topActual)) note(9, 'RECEIPT_TOPLEVEL: 安装回执顶层条目集与实际不符')
bail()

// —— 5. 整层前置摘要 ——
const layerDir = path.join(ROOT_REAL, 'build.ready')
const before = layerDigest(layerDir)
if (before.digest !== C.INSTALLED_ROOT.buildReadyLayer || before.files !== C.INSTALLED_ROOT.buildReadyFiles || before.bytes !== C.INSTALLED_ROOT.buildReadyBytes) {
  note(4, 'PRE_LAYER: 前置 C 层摘要与硬编码合同不符：' + before.digest)
}

// —— 6. 逐项前置（全部通过后才允许写） ——
const plan = []
const folded = new Set()
for (const e of C.ROOT_ENTRIES) {
  const rel = e.target
  const k = rel.normalize('NFC').toUpperCase()
  if (folded.has(k)) note(4, 'CASE_COLLISION: 目标路径大小写冲突：' + rel)
  folded.add(k)
  const abs = path.join(ROOT_REAL, rel)
  const segs = rel.split('/')
  let chainOk = true
  for (let i = 1; i < segs.length; i += 1) {
    const ancRel = segs.slice(0, i).join('/')
    const anc = path.join(ROOT_REAL, ancRel)
    const st = lstatOrNull(anc)
    if (!st) { note(4, 'ANCESTOR_MISSING: 目标祖先缺失：' + ancRel); chainOk = false; break }
    if (st.isSymbolicLink()) { note(4, 'ANCESTOR_SYMLINK: 目标祖先为符号链接（软链替换）：' + ancRel); chainOk = false; break }
    if (!st.isDirectory()) { note(4, 'ANCESTOR_NOT_DIR: 目标祖先不是目录（目录/文件替换）：' + ancRel); chainOk = false; break }
    if (fs.realpathSync(anc) !== anc) { note(4, 'ANCESTOR_ESCAPE: 目标祖先解析结果越界或经由链接：' + ancRel); chainOk = false; break }
  }
  if (!chainOk) continue
  const parent = path.dirname(abs)
  if (fs.realpathSync(parent) !== parent) { note(4, 'PARENT_ESCAPE: 目标父目录解析结果越界：' + rel); continue }
  const st = lstatOrNull(abs)
  if (e.before === null) {
    if (st !== null) { note(4, 'NEW_TARGET_EXISTS: 声明为新增的目标已存在（占用或类型替换）：' + rel); continue }
  } else {
    if (st === null) { note(4, 'PRE_TARGET_MISSING: 前置目标缺失：' + rel); continue }
    if (st.isSymbolicLink()) { note(4, 'PRE_TARGET_SYMLINK: 前置目标是符号链接（软链替换）：' + rel); continue }
    if (!st.isFile()) { note(4, 'PRE_TARGET_NOT_FILE: 前置目标不是普通文件（目录/文件替换）：' + rel); continue }
    if (st.nlink !== 1) { note(4, 'PRE_TARGET_HARDLINK: 前置目标存在额外硬链接（硬链替换）：' + rel); continue }
    const b = fs.readFileSync(abs)
    if (sha(b) !== e.before.sha256 || b.length !== e.before.bytes) { note(4, 'PRE_BYTES: 前置旧字节与硬编码合同不符（混版）：' + rel); continue }
  }
  const body = payloadBody.get('root:' + rel)
  if (!body) { note(4, 'PAYLOAD_MISSING: 根侧 payload 缺失：' + rel); continue }
  plan.push({ rel, abs, parent, body, mode: st === null ? 0o644 : (st.mode & 0o7777) })
}
for (const { parent } of plan) {
  for (const name of fs.readdirSync(parent)) {
    if (name.startsWith('.d47f-apply-')) note(4, 'LEFTOVER_TEMP: 目标目录存在上一轮遗留临时文件：' + path.join(parent, name))
  }
}
bail()
if (plan.length !== C.ROOT_ENTRIES.length) hard(4, '前置通过条目数与合同不符：' + plan.length)

// —— 6.5 写前原像留存（可选）——
// 仅在全部写前校验通过、且尚未写入任何目标之前执行；用于把根精确复原到增补前状态（根侧负例基线）。
// 原像目录必须尚不存在（wx 语义，绝不覆盖旧证据）；写入失败即中止，
// 不做任何递归删除或清空，残留即为失败证据。
const PREIMAGE = opt.preimage || null
if (PREIMAGE) {
  if (lstatOrNull(PREIMAGE)) hard(9, '原像目录必须尚不存在（拒绝覆盖）：' + PREIMAGE)
  if (PREIMAGE === ROOT_REAL || PREIMAGE.startsWith(ROOT_REAL + path.sep)) hard(4, '原像目录不得位于安装根内')
  if (PREIMAGE === INC_REAL || PREIMAGE.startsWith(INC_REAL + path.sep)) hard(4, '原像目录不得位于增补包内')
  try {
    fs.mkdirSync(PREIMAGE, { recursive: true })
    const index = []
    for (const e of C.ROOT_ENTRIES) {
      const abs = path.join(ROOT_REAL, e.target)
      const st = lstatOrNull(abs)
      if (e.before === null) { index.push({ target: e.target, present: false, sha256: null, bytes: null, mode: null }); continue }
      if (!st || !st.isFile()) hard(4, 'PREIMAGE: 原像来源不是普通文件：' + e.target)
      const b = fs.readFileSync(abs)
      if (sha(b) !== e.before.sha256 || b.length !== e.before.bytes) hard(4, 'PREIMAGE: 原像字节与硬编码合同不符：' + e.target)
      const dst = path.join(PREIMAGE, e.target)
      // 目标相对路径已通过 pathProblem 校验（无绝对路径、无点段），逐级建目录不会越出原像目录
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      fs.writeFileSync(dst, b, { flag: 'wx' })
      fs.chmodSync(dst, st.mode & 0o7777)
      index.push({ target: e.target, present: true, sha256: sha(b), bytes: b.length, mode: (st.mode & 0o7777).toString(8).padStart(4, '0') })
    }
    fs.writeFileSync(path.join(PREIMAGE, 'index.json'), JSON.stringify({
      phase: 'd47f-preimage', root: ROOT_REAL, packageDigests: C.PACKAGE_DIGESTS, entries: index,
    }, null, 2) + '\n', { flag: 'wx' })
  } catch (error) {
    hard(5, 'PREIMAGE_WRITE_FAILED: 写前原像写入失败（不做任何递归清理，残留即为失败证据）：' + String(error && error.message || error))
  }
}

// —— 7. 写入（同目录 O_EXCL 临时文件 + fsync + rename；失败不重试、不修补） ——
const temps = []
const cleanupTemps = () => {
  for (const t of temps) {
    try { if (lstatOrNull(t)) fs.unlinkSync(t) } catch { /* 仅精确删除本轮自建单个临时小文件 */ }
  }
}
let written = 0
try {
  for (let i = 0; i < plan.length; i += 1) {
    const { abs, parent, body, mode, rel } = plan[i]
    const tmp = path.join(parent, '.d47f-apply-' + i)
    const fd = fs.openSync(tmp, 'wx', mode)
    temps.push(tmp)
    try { fs.writeFileSync(fd, body); fs.fchmodSync(fd, mode); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    fs.renameSync(tmp, abs)
    const back = fs.readFileSync(abs)
    const want = CONTRACT.get('root:' + rel)
    if (sha(back) !== want.sha256 || back.length !== want.bytes) {
      cleanupTemps()
      hard(5, 'WRITE_READBACK: 写入回读不符（不做后验修补）：' + rel)
    }
    written += 1
  }
} catch (error) {
  cleanupTemps()
  hard(5, 'WRITE_FAILED: 写入失败：' + String(error && error.message || error))
}
for (const { parent } of plan) {
  for (const name of fs.readdirSync(parent)) {
    if (name.startsWith('.d47f-apply-')) hard(5, 'LEFTOVER_TEMP: 写入后仍残留临时文件：' + path.join(parent, name))
  }
}

// —— 8. 后置：冻结 C 层 + 源 + 账本 ——
const after = layerDigest(layerDir)
if (after.digest !== C.LAYERS.cFrozen || after.files !== C.LAYERS.cFrozenFiles || after.bytes !== C.LAYERS.cFrozenBytes) {
  hard(5, 'POST_LAYER: 后置 C 层摘要与硬编码冻结值不符：' + after.digest)
}
const srcAfter = sha(fs.readFileSync(path.join(ROOT_REAL, C.SOURCE.path)))
if (srcAfter !== C.SOURCE.after.sha256) hard(5, 'POST_SOURCE: 后置源摘要不符')
const rowsAfter = sha(fs.readFileSync(path.join(ROOT_REAL, C.LEDGER.path)))
if (rowsAfter !== C.LEDGER.after.sha256) hard(5, 'POST_LEDGER: 后置账本摘要不符')

console.log(JSON.stringify({
  phase: 'd47f-increment-applied',
  root: ROOT_REAL,
  written,
  layerBefore: before.digest,
  layerAfter: after.digest,
  sourceAfter: srcAfter,
  rowsAfter,
  roles: C.ROOT_ENTRIES.reduce((a, e) => { a[e.role] = (a[e.role] || 0) + 1; return a }, {}),
  receiptBound: RECEIPT,
}))
