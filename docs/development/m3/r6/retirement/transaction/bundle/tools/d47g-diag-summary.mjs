// 第 47 批 D 闭环 47g · 最小诊断汇总：任何回执缺失或未通过都不得 ok:true。
// 用法：node d47g-diag-summary.mjs --out <回执目录> --root <根> --review-id <新业务 ID>
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { createHash } from "node:crypto"

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith("--")) { console.error("REFUSE: 未知参数：" + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error("REFUSE: 参数缺值：" + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ["out", "root", "review-id"]) if (!opt[k]) { console.error("REFUSE: 需要 --" + k); process.exit(2) }
const OUT = opt.out
const rd = (p) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, p), "utf8")) } catch { return null } }
const sha = (b) => createHash("sha256").update(b).digest("hex")

const files = {
  unitIdentity: "unit-identity.json",
  overlayVerify: "overlay-verify.json",
  boot: "boot.json",
  exitCheck: "exit-check.json",
  wfSeed: "wf-seed.json",
  diagThs: "diag-ths.json",
  diagAlipay: "diag-alipay.json",
  diagVolatilityResult: "diag-volatility-result.json",
}
const doc = { phase: "d47g-diag-acceptance", ok: false, reviewId: opt["review-id"] }
const missing = []
for (const [k, p] of Object.entries(files)) { doc[k] = rd(p); if (doc[k] === null) missing.push(p) }
const checks = []
const need = (name, cond) => checks.push({ name, ok: !!cond })
need("回执齐全", missing.length === 0)
need("单元身份 ok", doc.unitIdentity && doc.unitIdentity.ok === true)
need("覆盖层与交付版逐字节同版", doc.overlayVerify && doc.overlayVerify.ok === true)
need("离线启动 ok", doc.boot && doc.boot.ok === true)
need("启动探针 ok", doc.boot && doc.boot.probe && doc.boot.probe.ok === true)
need("启动前备份回执", doc.boot && doc.boot.backup && doc.boot.backup.phase === "d47f-boot-backup" && doc.boot.backup.integrityCheck === "ok")
need("TERM 已发送", doc.boot && String(doc.boot.termSent) === "1")
need("后端退出码正常", doc.boot && (String(doc.boot.serverExitRc) === "0" || String(doc.boot.serverExitRc) === "143"))
need("子进程与端口确已退出", doc.exitCheck && doc.exitCheck.ok === true)
need("合成种子 ok", doc.wfSeed && doc.wfSeed.ok === true)
need("同花顺最小诊断 ok", doc.diagThs && doc.diagThs.ok === true)
need("支付宝负例最小诊断 ok", doc.diagAlipay && doc.diagAlipay.ok === true)
need("波动工作流结果面诊断 ok", doc.diagVolatilityResult && doc.diagVolatilityResult.ok === true)
doc.checks = checks
doc.missing = missing
doc.failedChecks = checks.filter((c) => !c.ok).map((c) => c.name)
doc.ok = checks.every((c) => c.ok)

// —— 回执清单与宿主标识命中（信息项；公开包脱敏由私有侧导出器强制） ——
const markers = [os.homedir(), os.hostname()]
const listed = []
for (const n of fs.readdirSync(OUT).sort()) {
  const p = path.join(OUT, n)
  const st = fs.lstatSync(p)
  if (!st.isFile()) continue
  const buf = fs.readFileSync(p)
  const text = buf.toString("utf8")
  listed.push({ name: n, bytes: buf.length, sha256: sha(buf), hostMarkerHits: markers.filter((m) => text.includes(m)) })
}
doc.receiptFiles = listed
doc.hostMarkerHits = listed.filter((r) => r.hostMarkerHits.length > 0).map((r) => r.name)

const dst = path.join(OUT, "diag-acceptance.json")
if (fs.existsSync(dst)) { console.error("REFUSE: 汇总回执已存在：" + dst); process.exit(9) }
fs.writeFileSync(dst, JSON.stringify(doc, null, 2) + "\n", { flag: "wx" })
console.log(JSON.stringify({ phase: doc.phase, ok: doc.ok, missing, failedChecks: doc.failedChecks, hostMarkerHits: doc.hostMarkerHits }))
process.exit(doc.ok ? 0 : 9)
