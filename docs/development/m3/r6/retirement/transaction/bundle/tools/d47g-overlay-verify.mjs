// 第 47 批 D 闭环 47g · 覆盖层同版证明（单元内执行）。
// 证明：以只读已安装态（47f 增补前）为 lower、47f 增补包 payload/root 为 upper 得到的根，
// 与交付版逐字节相同。判据全部独立于源码重算：
//   1) 增补包 manifest 中 scope=root 的每一项：合并后字节 = manifest.sha256；
//      合并前（已安装态）字节 = manifest.before.sha256；before=null 者合并前必须不存在。
//   2) 合并后 root/build.ready 层摘要 = 47f 钉死的冻结 C 层（ace22aec…，2042 文件 / 24,920,157 字节）。
//   3) 合并前 root/build.ready 层摘要 = 47f 钉死的已安装 C 层（dc31947e…，2041 文件 / 24,909,043 字节）。
//   4) 合并后 root/C/backend/config 层摘要 = 封存配置层（bb0aadc0…）。
//   5) 运行时入口 index.js 与 planExecutionService.js 摘要 = 47f 运行入口钉死值。
// 用法：node d47g-overlay-verify.mjs --installed <只读已安装态> --root <合并后根> --increment <增补包> --out <回执，必须尚不存在>
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { layerDigest } from "./d47f-layer.mjs"

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith("--")) { console.error("REFUSE: 未知参数：" + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error("REFUSE: 参数缺值：" + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ["installed", "root", "increment", "out"]) {
  if (!opt[k]) { console.error("REFUSE: 需要 --" + k); process.exit(2) }
  if (!path.isAbsolute(opt[k])) { console.error("REFUSE: 路径必须绝对：" + opt[k]); process.exit(2) }
}
if (fs.existsSync(opt.out)) { console.error("REFUSE: 回执必须尚不存在：" + opt.out); process.exit(9) }
const INST = opt.installed, ROOT = opt.root, INC = opt.increment
const sha = (b) => createHash("sha256").update(b).digest("hex")
const problems = []
const readOrNull = (p) => { try { return fs.readFileSync(p) } catch { return null } }

const manifest = JSON.parse(fs.readFileSync(path.join(INC, "manifest.json"), "utf8"))
const rootEntries = manifest.entries.filter((e) => e.scope === "root")
if (rootEntries.length !== 16) { console.error("REFUSE: 根侧增补条目数应为 16，实际 " + rootEntries.length); process.exit(4) }
const rows = []
for (const e of rootEntries) {
  const after = readOrNull(path.join(ROOT, e.path))
  const before = readOrNull(path.join(INST, e.path))
  const row = { path: e.path, role: e.role, expectAfter: e.sha256, expectBytes: e.bytes }
  row.afterOk = !!after && sha(after) === e.sha256 && after.length === e.bytes
  if (e.before === null) {
    row.expectBefore = null
    row.beforeOk = before === null
  } else {
    row.expectBefore = e.before.sha256
    row.beforeOk = !!before && sha(before) === e.before.sha256 && before.length === e.before.bytes
  }
  if (!row.afterOk) problems.push("合并后字节不符：" + e.path)
  if (!row.beforeOk) problems.push("合并前字节不符：" + e.path)
  rows.push(row)
}

const PIN = {
  cFrozen: "ace22aec8e2bb76e7aab7404442e179658dc10fc4a9aa1a4127844a1f310a615",
  cFrozenFiles: 2042,
  cFrozenBytes: 24920157,
  cInstalled: "dc31947edd9ef69f228b7740beb8c40feaa1e74bb45b3142c59505e1d64f597b",
  cInstalledFiles: 2041,
  cInstalledBytes: 24909043,
  config: "bb0aadc06f635a15e19f27091d28d5441f86886246d72df448ade615e49dc6ab",
  entry: "c8eb98412b126a2449074d8a05f27d3736f2009721002b7e5b45f8d39a272d67",
  plan: "1ce214946ada8e2fd9ae6be41918f58e29d84dbc76fd62e36c099feb80aef6e5",
}
const afterReady = layerDigest(path.join(ROOT, "build.ready"))
const beforeReady = layerDigest(path.join(INST, "build.ready"))
const afterConfig = layerDigest(path.join(ROOT, "C/backend/config"))
const entrySha = sha(fs.readFileSync(path.join(ROOT, "build.ready/index.js")))
const planSha = sha(fs.readFileSync(path.join(ROOT, "build.ready/services/trade-ledger/planExecutionService.js")))
const layers = [
  { label: "root/build.ready（合并后）", got: afterReady, wantDigest: PIN.cFrozen, wantFiles: PIN.cFrozenFiles, wantBytes: PIN.cFrozenBytes },
  { label: "root/build.ready（合并前/已安装态）", got: beforeReady, wantDigest: PIN.cInstalled, wantFiles: PIN.cInstalledFiles, wantBytes: PIN.cInstalledBytes },
  { label: "root/C/backend/config（合并后）", got: afterConfig, wantDigest: PIN.config, wantFiles: 6, wantBytes: 44192 },
]
const layerRows = layers.map((l) => {
  const ok = l.got.digest === l.wantDigest && l.got.files === l.wantFiles && l.got.bytes === l.wantBytes
  if (!ok) problems.push("层摘要不符：" + l.label + " got=" + l.got.digest + "/" + l.got.files + "/" + l.got.bytes)
  return { label: l.label, digest: l.got.digest, files: l.got.files, bytes: l.got.bytes, wantDigest: l.wantDigest, wantFiles: l.wantFiles, wantBytes: l.wantBytes, ok }
})
if (entrySha !== PIN.entry) problems.push("运行时入口 index.js 摘要不符：" + entrySha)
if (planSha !== PIN.plan) problems.push("planExecutionService.js 摘要不符：" + planSha)

const doc = {
  phase: "d47g-overlay-verify",
  ok: problems.length === 0,
  method: "只读已安装态为 lower、增补包 payload/root 为 upper 的 overlayfs；不复制整树、不写已安装态",
  increment: { schemaVersion: manifest.schemaVersion, rootEntries: rootEntries.length, totalEntries: manifest.entries.length },
  rootEntries: rows,
  layers: layerRows,
  runtime: { entry: "build.ready/index.js", entrySha256: entrySha, plan: "build.ready/services/trade-ledger/planExecutionService.js", planSha256: planSha },
  problems,
}
fs.writeFileSync(opt.out, JSON.stringify(doc, null, 2) + "\n", { flag: "wx" })
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, rootEntries: rows.length, layers: layerRows.length, problems }))
process.exit(doc.ok ? 0 : 9)
