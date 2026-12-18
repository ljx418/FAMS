// 第 47 批 D 闭环 47f · 自足装配器（缺陷 C 纠偏）。
// 从「独立新根 + 本地小补丁包」实装三棵最终树（backend/dist + frontend/dist + scripts）、UI、配置、
// 外层脚本、3 计划及其对应账本；N/R 层必须等于 FROZEN，R 必须取 check13/rollback 的真实 3 增量，
// 旧 rollback 只作对照且必须被拒绝使用；C 层必须等于 ace22aec…，账本必须等于 6c938ecf…。
// 全部可信摘要、布局与合同独立硬编码在 d47f-contract.mjs；
// compare()/steps() 从新根本体导入；routes() 为 frontend/rebuild.mjs 的忠实复刻
// （rebuild.mjs 导入 compile.mjs，compile.mjs 在导入期即断言 cwd 并真实编译，不可导入）。
// 不依赖历史工作区、不依赖 verification/assembled、不依赖宿主绝对路径。
// 用法：node d47f-assemble.mjs --root <新根> --increment <增补包> --out <空目录>
// 退出码：0 成功；2 用法错误；4 输入/合同/账本/层不符；5 写入或后置不符；9 输出目录非空。
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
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
for (const k of ['root', 'increment', 'out']) if (!opt[k]) fail(2, '用法：--root --increment --out 必填')
for (const k of ['root', 'increment', 'out']) {
  if (!path.isAbsolute(opt[k])) fail(4, '路径必须是绝对路径：' + opt[k])
  if (opt[k].split('/').includes('..')) fail(4, '路径含 .. 段：' + opt[k])
}
const ROOT_ARG = opt.root, INC = opt.increment, OUT_ARG = opt.out

function realDir(p, what) {
  let st
  try { st = fs.lstatSync(p) } catch { fail(4, what + ' 不存在：' + p) }
  if (st.isSymbolicLink() || !st.isDirectory()) fail(4, what + ' 不是普通目录：' + p)
  for (let q = path.dirname(p); q !== '/'; q = path.dirname(q)) {
    let s
    try { s = fs.lstatSync(q) } catch { fail(4, what + ' 祖先不存在：' + q) }
    if (s.isSymbolicLink()) fail(4, what + ' 祖先为符号链接：' + q)
  }
  return fs.realpathSync(p)
}
function realFile(p, what) {
  let st
  try { st = fs.lstatSync(p) } catch { fail(4, what + ' 缺失：' + p) }
  if (st.isSymbolicLink() || !st.isFile()) fail(4, what + ' 不是普通文件：' + p)
  if (st.nlink !== 1) fail(4, what + ' 存在额外硬链接：' + p)
  return st
}

// —— 目的地：不覆盖、不逃逸 ——
const OUT = path.resolve(OUT_ARG)
if (fs.existsSync(OUT)) {
  const st = fs.lstatSync(OUT)
  if (!st.isDirectory() || st.isSymbolicLink()) fail(4, '目的地必须是真实目录：' + OUT)
  if (fs.readdirSync(OUT).length !== 0) fail(9, '目的地非空，拒绝覆盖：' + OUT)
} else {
  for (let p = path.dirname(OUT); p !== '/'; p = path.dirname(p)) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) fail(4, '目的地父路径不得为符号链接：' + p)
  }
  fs.mkdirSync(OUT, { recursive: true })
}

// —— 根身份 ——
const ROOT = realDir(ROOT_ARG, '安装根')
const topActual = fs.readdirSync(ROOT).sort()
if (JSON.stringify(topActual) !== JSON.stringify(C.INSTALLED_ROOT.topLevel)) fail(4, '根顶层条目集与硬编码合同不符')

// —— 输入层摘要（全部来自新根实际字节） ——
const inputs = {
  'N/backend/dist': ['N/backend/dist', C.LAYERS.nDist, C.LAYERS.nDistFiles, C.LAYERS.nDistBytes],
  'build.ready': ['build.ready', C.LAYERS.cFrozen, C.LAYERS.cFrozenFiles, C.LAYERS.cFrozenBytes],
  'check13/rollback/N/backend/dist': ['check13/rollback/N/backend/dist', C.LAYERS.rInput, C.LAYERS.rInputFiles, C.LAYERS.rInputBytes],
  'rollback/N/backend/dist': ['rollback/N/backend/dist', C.LAYERS.forbiddenRollback, C.LAYERS.forbiddenRollbackFiles, C.LAYERS.forbiddenRollbackBytes],
  'ui6/Cguard/dist': ['ui6/Cguard/dist', C.LAYERS.cguardFrontend, null, null],
  'ui6/Nbaseline/dist': ['ui6/Nbaseline/dist', C.LAYERS.nbaselineFrontend, null, null],
  'C/backend/config': ['C/backend/config', C.LAYERS.configLayer, null, null],
  'C/scripts': ['C/scripts', C.LAYERS.cScriptsBase, null, null],
  'N/scripts': ['N/scripts', C.LAYERS.nScriptsBase, null, null],
}
const inputDigests = {}
for (const [name, [rel, digest, files, bytes]] of Object.entries(inputs)) {
  const got = layerDigest(path.join(ROOT, rel))
  if (got.digest !== digest) fail(4, '输入层摘要不符：' + name + ' got=' + got.digest)
  if (files !== null && (got.files !== files || got.bytes !== bytes)) fail(4, '输入层文件数或字节不符：' + name)
  inputDigests[name] = { digest: got.digest, files: got.files, bytes: got.bytes, forbidden: name === 'rollback/N/backend/dist' }
}
if (inputDigests['rollback/N/backend/dist'].forbidden !== true) fail(4, '旧版回退只能作为对照')

// —— 账本、phase-read 源、R 空操作项 ——
const rowsRaw = fs.readFileSync(path.join(ROOT, C.LEDGER.path))
if (sha(rowsRaw) !== C.LEDGER.after.sha256 || rowsRaw.length !== C.LEDGER.after.bytes) fail(4, '账本 rows.json 摘要不符')
const ledger = JSON.parse(rowsRaw.toString('utf8'))
if (ledger.length !== C.LEDGER.rows) fail(4, '账本行数与固定值不符')
{
  const b = fs.readFileSync(path.join(ROOT, C.PHASE_READ.cSourcePath))
  if (sha(b) !== C.PHASE_READ.cSha256 || b.length !== C.PHASE_READ.cBytes) fail(4, 'C phase-read 源摘要不符')
}
{
  const b = fs.readFileSync(path.join(ROOT, 'check13/rollback/N/backend/dist', C.R_NOOP.rel))
  if (sha(b) !== C.R_NOOP.sha256 || b.length !== C.R_NOOP.bytes) fail(4, 'R 空操作项与 check13 现有字节不符（口径异常）')
}

// —— 来件身份与装配侧 R 增量 ——
const INC_REAL = realDir(INC, '增补包目录')
realFile(path.join(INC_REAL, 'manifest.json'), 'manifest.json')
realFile(path.join(INC_REAL, 'files.txt'), 'files.txt')
const manRaw = fs.readFileSync(path.join(INC_REAL, 'manifest.json'))
const filesRaw = fs.readFileSync(path.join(INC_REAL, 'files.txt'))
if (sha(manRaw) !== C.PACKAGE_DIGESTS.manifest) fail(4, 'manifest.json 摘要与外置固定值不符')
if (sha(filesRaw) !== C.PACKAGE_DIGESTS.files) fail(4, 'files.txt 摘要与外置固定值不符')
const man = JSON.parse(manRaw.toString('utf8'))
if (man.schemaVersion !== C.SCHEMA) fail(4, '增补包 schema 不符')
{
  const want = new Map()
  for (const e of C.R_ENTRIES) want.set(e.rel, e)
  let n = 0
  for (const e of man.entries) {
    if (e.scope !== 'assembled-R') continue
    n += 1
    const w = want.get(e.path)
    if (!w) fail(4, '来件含合同外 R 条目：' + e.path)
    if (e.role !== w.role || e.sha256 !== w.sha256 || e.bytes !== w.bytes) fail(4, '来件 R 条目与硬编码合同不符：' + e.path)
    if (e.before === null || e.before.sha256 !== w.before.sha256 || e.before.bytes !== w.before.bytes) fail(4, '来件 R 条目前置与硬编码合同不符：' + e.path)
  }
  if (n !== C.R_ENTRIES.length) fail(4, '来件 R 条目数与硬编码合同不符')
}
const rPayload = new Map()
for (const e of C.R_ENTRIES) {
  const p = path.join(INC_REAL, 'payload', 'assembled-R', e.rel)
  realFile(p, 'R 增补文件 ' + e.rel)
  const b = fs.readFileSync(p)
  if (sha(b) !== e.sha256 || b.length !== e.bytes) fail(4, 'R 增补文件字节与硬编码合同不符：' + e.rel)
  rPayload.set(e.rel, b)
}

// —— 装配（真实字节） ——
const t = {
  cDist: path.join(OUT, 'C/build.ready'),
  rDist: path.join(OUT, 'R/rollback/N/backend/dist'),
  cFe: path.join(OUT, 'C/frontend/dist'),
  nFe: path.join(OUT, 'N/frontend/dist'),
  rFe: path.join(OUT, 'R/frontend/dist'),
  cCfg: path.join(OUT, 'C/backend/config'),
  cScripts: path.join(OUT, 'C/scripts'),
  nScripts: path.join(OUT, 'N/scripts'),
  rScripts: path.join(OUT, 'R/scripts'),
}
fs.cpSync(path.join(ROOT, 'build.ready'), t.cDist, { recursive: true })
fs.cpSync(path.join(ROOT, 'check13/rollback/N/backend/dist'), t.rDist, { recursive: true })
fs.cpSync(path.join(ROOT, 'ui6/Cguard/dist'), t.cFe, { recursive: true })
fs.cpSync(path.join(ROOT, 'ui6/Nbaseline/dist'), t.nFe, { recursive: true })
fs.cpSync(path.join(ROOT, 'ui6/Nbaseline/dist'), t.rFe, { recursive: true })
fs.cpSync(path.join(ROOT, 'C/backend/config'), t.cCfg, { recursive: true })

// 复制后先核对输入层未被改动，再写 R 的真实 3 增量（写前拒绝）
{
  const g = layerDigest(t.rDist)
  if (g.digest !== C.LAYERS.rInput) fail(5, 'R 复制后层摘要与输入不符')
}
for (const e of C.R_ENTRIES) {
  const abs = path.join(t.rDist, e.rel)
  const st = fs.lstatSync(abs, { throwIfNoEntry: false })
  if (!st) fail(4, 'R 增量目标缺失：' + e.rel)
  if (st.isSymbolicLink() || !st.isFile()) fail(4, 'R 增量目标不是普通文件（类型替换）：' + e.rel)
  if (st.nlink !== 1) fail(4, 'R 增量目标存在额外硬链接：' + e.rel)
  const cur = fs.readFileSync(abs)
  if (sha(cur) !== e.before.sha256 || cur.length !== e.before.bytes) fail(4, 'R 增量前置旧字节与硬编码合同不符：' + e.rel)
  const body = rPayload.get(e.rel)
  const tmp = path.join(path.dirname(abs), '.d47f-assemble-' + path.basename(e.rel))
  const fd = fs.openSync(tmp, 'wx', st.mode & 0o7777)
  try { fs.writeFileSync(fd, body); fs.fchmodSync(fd, st.mode & 0o7777); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, abs)
  const back = fs.readFileSync(abs)
  if (sha(back) !== e.sha256 || back.length !== e.bytes) fail(5, 'R 增量落盘回读不符（不做后验修补）：' + e.rel)
}
{
  const g = layerDigest(t.rDist)
  if (g.digest !== C.LAYERS.rFrozen || g.files !== C.LAYERS.rFrozenFiles || g.bytes !== C.LAYERS.rFrozenBytes) fail(5, 'R 装配后层摘要与 FROZEN 不符：' + g.digest)
}
{
  const g = layerDigest(t.cDist)
  if (g.digest !== C.LAYERS.cFrozen) fail(5, 'C 装配后层摘要与 FROZEN 不符：' + g.digest)
}

// —— 三版外层脚本真实装入 + 旧脚本清单 ——
const scriptTargets = { C: t.cScripts, N: t.nScripts, R: t.rScripts }
const installed = {}
const ledgerRow = ledger.find((r) => r.path === C.LIFECYCLE.path)
if (!ledgerRow) fail(4, '账本缺少外层脚本行：' + C.LIFECYCLE.path)
for (const v of ['C', 'N', 'R']) {
  const baseScripts = path.join(ROOT, C.LIFECYCLE.scriptsBase[v])
  fs.cpSync(baseScripts, scriptTargets[v], { recursive: true })
  const bytes = fs.readFileSync(path.join(ROOT, C.LIFECYCLE.source[v]))
  if (sha(bytes) !== C.LIFECYCLE.sha256[v] || bytes.length !== C.LIFECYCLE.bytes) fail(4, v + '：外层脚本源字节与合同不符')
  if (!ledgerRow[v]) fail(4, v + '：账本该版本无条目')
  if (sha(bytes) !== ledgerRow[v].sha256 || bytes.length !== ledgerRow[v].bytes) fail(4, v + '：装入字节与账本摘要不符')
  const dst = path.join(scriptTargets[v], path.basename(C.LIFECYCLE.path))
  fs.writeFileSync(dst, bytes, { flag: 'wx', mode: 0o644 })
  const back = fs.readFileSync(dst)
  if (sha(back) !== sha(bytes) || back.length !== bytes.length) fail(5, v + '：外层脚本装入回读不符')
  const gotNames = fs.readdirSync(scriptTargets[v]).sort()
  const wantNames = [...C.BASE_SCRIPTS.map((r) => r[0]), path.basename(C.LIFECYCLE.path)].sort()
  if (JSON.stringify(gotNames) !== JSON.stringify(wantNames)) fail(4, v + '：脚本树条目集合不符（旧脚本清单被破坏）')
  for (const [name, digest, size] of C.BASE_SCRIPTS) {
    const b = fs.readFileSync(path.join(scriptTargets[v], name))
    if (sha(b) !== digest || b.length !== size) fail(4, v + '：基础脚本被改动：' + name)
  }
  installed[v] = { rel: C.LIFECYCLE.path, sha256: sha(back), bytes: back.length, from: C.LIFECYCLE.source[v], base: C.LIFECYCLE.scriptsBase[v] }
}

// —— phase-read 合同与封存配置合同 ——
{
  const b = fs.readFileSync(path.join(t.cDist, C.PHASE_READ.rRel))
  if (sha(b) !== C.PHASE_READ.cSha256) fail(4, 'C phase-read-manifest.json 与合同不符')
  const r = fs.readFileSync(path.join(t.rDist, C.PHASE_READ.rRel))
  if (sha(r) !== C.PHASE_READ.rSha256) fail(4, 'R phase-read-manifest.json 与合同不符')
}
for (const [rel, digest] of Object.entries(C.SEAL_CONFIG)) {
  const b = fs.readFileSync(path.join(t.cCfg, rel))
  if (sha(b) !== digest) fail(4, '封存配置合同不符：' + rel)
}

// —— 输出层摘要 ——
const outLayers = {
  'C/backend/dist': [t.cDist, C.LAYERS.cFrozen],
  'R/backend/dist': [t.rDist, C.LAYERS.rFrozen],
  'C/frontend/dist': [t.cFe, C.LAYERS.cguardFrontend],
  'N/frontend/dist': [t.nFe, C.LAYERS.nbaselineFrontend],
  'R/frontend/dist': [t.rFe, C.LAYERS.nbaselineFrontend],
  'C/backend/config': [t.cCfg, C.LAYERS.configLayer],
  'C/scripts': [t.cScripts, C.LAYERS.cScriptsAssembled],
  'N/scripts': [t.nScripts, C.LAYERS.nScriptsAssembled],
  'R/scripts': [t.rScripts, C.LAYERS.rScriptsAssembled],
}
for (const [name, [dir, digest]] of Object.entries(outLayers)) {
  const g = layerDigest(dir)
  if (g.digest !== digest) fail(5, '输出层摘要与固定值不符：' + name + ' got=' + g.digest)
}

// —— 逐行核对：真实字节 vs 封存账本（3123 行全部真实，无任何 override） ——
const scan = (dir, prefix) => {
  const m = new Map()
  const walk = (d, r) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name), q = r ? r + '/' + ent.name : ent.name
      if (ent.isSymbolicLink()) fail(4, '装配树内不得有符号链接：' + p)
      if (ent.isDirectory()) { walk(p, q); continue }
      if (!ent.isFile()) fail(4, '装配树含非常规条目：' + p)
      const st = fs.lstatSync(p)
      if (st.nlink !== 1) fail(4, '装配树存在额外硬链接：' + p)
      const b = fs.readFileSync(p)
      m.set(prefix + q, { sha256: sha(b), bytes: b.length })
    }
  }
  walk(dir, '')
  return m
}
const nDist = path.join(ROOT, 'N/backend/dist')
const trees = { N: new Map(), C: new Map(), R: new Map() }
const sources = {
  N: [[nDist, 'backend/dist/'], [t.nFe, 'frontend/dist/']],
  C: [[t.cDist, 'backend/dist/'], [t.cFe, 'frontend/dist/']],
  R: [[t.rDist, 'backend/dist/'], [t.rFe, 'frontend/dist/']],
}
const stats = {}
for (const v of ['N', 'C', 'R']) {
  for (const [dir, prefix] of sources[v]) {
    for (const [p, e] of scan(dir, prefix)) {
      if (trees[v].has(p)) fail(4, v + ' 重复路径：' + p)
      trees[v].set(p, e)
    }
  }
  const lcFile = path.join(scriptTargets[v], path.basename(C.LIFECYCLE.path))
  const lcBytes = fs.readFileSync(lcFile)
  trees[v].set(C.LIFECYCLE.path, { sha256: sha(lcBytes), bytes: lcBytes.length })
  const expected = new Map(ledger.filter((r) => r[v]).map((r) => [r.path, r[v]]))
  const missing = [], extra = [], mismatch = []
  for (const [p, e] of expected) {
    const got = trees[v].get(p)
    if (!got) missing.push(p)
    else if (got.sha256 !== e.sha256 || got.bytes !== e.bytes) mismatch.push(p)
  }
  for (const p of trees[v].keys()) if (!expected.has(p)) extra.push(p)
  if (missing.length || extra.length || mismatch.length) {
    fail(4, v + ' 账本核对失败 missing=' + missing.length + ' extra=' + extra.length + ' mismatch=' + mismatch.length + ' sample=' + JSON.stringify([...missing, ...extra, ...mismatch].slice(0, 5)))
  }
  if (trees[v].size !== C.LEDGER.treeSizes[v]) fail(4, v + ' 树规模与固定值不符：' + trees[v].size)
  stats[v] = { real: trees[v].size, ledgerOnly: 0 }
}

// —— 组合证明：3123 行全部真实字节 ⇒ rows 摘要必须等于钉死值 ——
const FE = path.join(ROOT, 'C/backend/tests/retire19/frontend')
const { compare } = await import(pathToFileURL(path.join(FE, 'compare.mjs')).href)
const { steps } = await import(pathToFileURL(path.join(FE, 'steps.mjs')).href)
const rows = compare(trees)
if (rows.length !== C.LEDGER.rows) fail(4, '组合行数必须等于账本行数')
const rowsDigest = sha(Buffer.from(JSON.stringify(rows), 'utf8'))
if (rowsDigest !== C.LEDGER.pinsRows) fail(4, '装配产物 rows 摘要与钉死值不符：' + rowsDigest)

// —— 三段（3 计划）与传递闭包 ——
function routes(treeMap, rowList) {
  const current = new Map(treeMap.N)
  const plans = []
  for (const [from, to] of [['N', 'C'], ['C', 'R'], ['R', 'C']]) {
    const { actions, retain } = steps(rowList, from, to)
    const changes = [], reuse = []
    for (const op of actions) {
      const existing = current.get(op.path) ?? null
      if (!op.before && existing && op.path.startsWith('frontend/dist/assets/')) {
        assert.deepEqual(existing, op.after)
        reuse.push(op.path)
        continue
      }
      assert.deepEqual(existing, op.before)
      if (op.after) current.set(op.path, op.after)
      else current.delete(op.path)
      changes.push(op)
    }
    for (const [name, pin] of treeMap[to]) assert.deepEqual(current.get(name), pin, name)
    for (const name of current.keys()) assert(treeMap[to].has(name) || retain.includes(name), name)
    plans.push({ from, to, changes, reuse, retain })
  }
  return plans
}
let plans
try { plans = routes(trees, rows) } catch (error) { fail(4, '三段/传递闭包校验失败：' + String(error && error.message || error)) }
const legs = plans.map((p) => sha(Buffer.from(JSON.stringify(p), 'utf8')))
const counts = plans.map((p) => p.changes.length)
if (JSON.stringify(legs) !== JSON.stringify(C.LEDGER.legs)) fail(4, '三段摘要与钉死值不符：' + JSON.stringify(legs))
if (JSON.stringify(counts) !== JSON.stringify(C.LEDGER.counts)) fail(4, '三段计数与钉死值不符：' + JSON.stringify(counts))

// —— 层声明 ——
const layer = (dir, extra = {}) => ({ ...layerDigest(dir), path: dir, ...extra })
const layers = {
  'N/backend/dist': layer(nDist, { origin: '新根只读输入（未复制）' }),
  'C/backend/dist': layer(t.cDist, { origin: '新根 build.ready（已含 16 项增补与 phase-read）' }),
  'R/backend/dist': layer(t.rDist, { origin: '新根 check13 真实回退 + 3 项真实增量' }),
  'C/frontend/dist': layer(t.cFe, { origin: 'ui6/Cguard/dist' }),
  'N/frontend/dist': layer(t.nFe, { origin: 'ui6/Nbaseline/dist' }),
  'R/frontend/dist': layer(t.rFe, { origin: 'ui6/Nbaseline/dist' }),
  'C/backend/config': layer(t.cCfg, { origin: 'C/backend/config（含封存合同）' }),
  'C/scripts': layer(t.cScripts, { origin: 'C/scripts + 真实装入的 lifecycle（new.mjs）' }),
  'N/scripts': layer(t.nScripts, { origin: 'N/scripts + 真实装入的 lifecycle（old.mjs）' }),
  'R/scripts': layer(t.rScripts, { origin: 'N/scripts 字节 + 真实装入的 lifecycle（old.mjs）' }),
}
const doc = {
  schemaVersion: 'fams.d47f.layers.v1',
  pins: { rows: C.LEDGER.pinsRows, legs: C.LEDGER.legs, counts: C.LEDGER.counts, ledgerRows: C.LEDGER.rows },
  rowsDigest,
  inputDigests,
  increments: { R: C.R_ENTRIES.map((e) => ({ rel: e.rel, sha256: e.sha256, bytes: e.bytes })) },
  ledgerOnlyRows: { paths: [], reason: '3123 行账本全部来自实际字节；本装配器拒绝任何 ledgerOnly 行。' },
  lifecycleScript: { path: C.LIFECYCLE.path, installed },
  perVersion: stats,
  layers,
  mountPaths: {
    candidateDist: t.cDist,
    rollbackDist: t.rDist,
    candidateConfig: t.cCfg,
    candidateScripts: t.cScripts,
    nScripts: t.nScripts,
    rScripts: t.rScripts,
    note: '受测进程按 mountinfo root 末段识别层：候选须为 .../build.ready，回退须为 .../rollback/N/backend/dist',
  },
}
fs.writeFileSync(path.join(OUT, 'layers.json'), JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({
  phase: 'd47f-assembled',
  out: OUT,
  rowsDigest,
  rows: rows.length,
  legs,
  counts,
  perVersion: stats,
  lifecycleScript: installed,
  layers: Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, { digest: v.digest, files: v.files, bytes: v.bytes }])),
}))
