// 第 47 批 D 闭环 47f · 增补包构建器（把只读来源物化为自足的小补丁包）。
// 产物：manifest.json / files.txt / payload/root/<target> / payload/assembled-R/<rel>
// 每一项在写入前都必须与 d47f-contract.mjs 的独立硬编码合同逐字节相等；
// 构建器不写任何摘要进合同（合同的 PACKAGE_DIGESTS 由构建结果钉死后单独写入）。
// 不含 rm -rf、不递归清空、不覆盖：--out 必须不存在或为空。
// 用法：node d47f-increment-build.mjs --src-root-inc <47e 薄增补 payload 目录> --src-r-inc <D 的 R 增量目录> --out <输出目录>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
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
for (const k of ['src-root-inc', 'src-r-inc', 'out']) if (!opt[k]) fail(2, '用法：--src-root-inc --src-r-inc --out 必填')
for (const k of ['src-root-inc', 'src-r-inc', 'out']) {
  if (!path.isAbsolute(opt[k])) fail(5, '路径必须是绝对路径：' + opt[k])
  if (opt[k].split('/').includes('..')) fail(5, '路径含 .. 段：' + opt[k])
}
const OUT = opt.out
for (const k of ['src-root-inc', 'src-r-inc']) {
  const p = opt[k]
  if (!fs.existsSync(p) || !fs.lstatSync(p).isDirectory() || fs.lstatSync(p).isSymbolicLink()) fail(5, '来源目录不是普通目录：' + p)
}
if (fs.existsSync(OUT)) {
  const st = fs.lstatSync(OUT)
  if (!st.isDirectory() || st.isSymbolicLink()) fail(5, '输出必须是真实目录：' + OUT)
  if (fs.readdirSync(OUT).length !== 0) fail(9, '输出目录非空，拒绝覆盖：' + OUT)
} else {
  for (let p = path.dirname(OUT); p !== '/'; p = path.dirname(p)) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) fail(5, '输出父路径不得为符号链接：' + p)
  }
  fs.mkdirSync(OUT, { recursive: true })
}

const readRegular = (p, what) => {
  let st
  try { st = fs.lstatSync(p) } catch { fail(4, what + ' 缺失：' + p) }
  if (st.isSymbolicLink() || !st.isFile()) fail(4, what + ' 不是普通文件：' + p)
  if (st.nlink !== 1) fail(4, what + ' 存在额外硬链接：' + p)
  return fs.readFileSync(p)
}

const plan = []
for (const e of C.ROOT_ENTRIES) {
  const b = readRegular(path.join(opt['src-root-inc'], e.target), '根侧来源 ' + e.target)
  if (sha(b) !== e.sha256 || b.length !== e.bytes) fail(4, '根侧来源字节与合同不符：' + e.target)
  plan.push({ scope: 'root', rel: e.target, role: e.role, sha256: e.sha256, bytes: e.bytes, before: e.before, body: b })
}
for (const e of C.R_ENTRIES) {
  const b = readRegular(path.join(opt['src-r-inc'], e.rel), 'R 侧来源 ' + e.rel)
  if (sha(b) !== e.sha256 || b.length !== e.bytes) fail(4, 'R 侧来源字节与合同不符：' + e.rel)
  plan.push({ scope: 'assembled-R', rel: e.rel, role: e.role, sha256: e.sha256, bytes: e.bytes, before: e.before, body: b })
}
if (plan.length !== 19) fail(4, '条目总数必须为 19（16 根侧 + 3 装配侧）')
const keys = plan.map((p) => p.scope + ':' + p.rel)
if (new Set(keys).size !== keys.length) fail(4, '唯一键重复')

// —— 写出 payload（wx，不覆盖） ——
for (const p of plan) {
  const dst = path.join(OUT, 'payload', p.scope, p.rel)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.writeFileSync(dst, p.body, { flag: 'wx', mode: 0o644 })
  const back = fs.readFileSync(dst)
  if (sha(back) !== p.sha256 || back.length !== p.bytes) fail(5, 'payload 落盘回读不符：' + p.scope + ':' + p.rel)
}

// —— files.txt（确定性排序） ——
const sorted = [...plan].sort((a, b) => {
  const ka = a.scope + ':' + a.rel, kb = b.scope + ':' + b.rel
  return ka < kb ? -1 : ka > kb ? 1 : 0
})
const filesText = sorted.map((p) => p.sha256 + '  ' + p.scope + ':' + p.rel + '\n').join('')
fs.writeFileSync(path.join(OUT, 'files.txt'), filesText, { flag: 'wx', mode: 0o644 })

// —— manifest.json（确定性键序） ——
const manifest = {
  schemaVersion: C.SCHEMA,
  source: 'ui47f 小补丁包（相对路径 + 精确摘要；16 项根侧 + 3 项装配侧 R 增量）',
  pins: {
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
  },
  roleCounts: C.ROLE_COUNTS,
  entries: sorted.map((p) => ({
    scope: p.scope,
    role: p.role,
    path: p.rel,
    sha256: p.sha256,
    bytes: p.bytes,
    before: p.before === null ? null : { sha256: p.before.sha256, bytes: p.before.bytes },
  })),
}
const manifestText = JSON.stringify(manifest, null, 2) + '\n'
fs.writeFileSync(path.join(OUT, 'manifest.json'), manifestText, { flag: 'wx', mode: 0o644 })

const manifestSha = sha(fs.readFileSync(path.join(OUT, 'manifest.json')))
const filesSha = sha(fs.readFileSync(path.join(OUT, 'files.txt')))
console.log(JSON.stringify({
  phase: 'd47f-increment-built',
  out: OUT,
  entries: plan.length,
  manifestSha256: manifestSha,
  filesSha256: filesSha,
  roleCounts: plan.reduce((a, p) => { a[p.role] = (a[p.role] || 0) + 1; return a }, {}),
}))
