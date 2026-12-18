// 47g · 106 单元原始结果复算器：从同目录 full-regress.txt 重算聚合并与记录值逐项断言。
// 用法：node regress-106-recompute.mjs   （退出码 0 = 全部断言成立；9 = 不成立）
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
const here = path.dirname(fileURLToPath(import.meta.url))
const text = fs.readFileSync(path.join(here, "full-regress.txt"), "utf8")
const report = JSON.parse(fs.readFileSync(path.join(here, "full-regress.log.report.json"), "utf8"))
const rows = []
for (const line of text.split("\n")) {
  if (!line.trim() || line.startsWith("REGRESS_DONE")) continue
  const m = /^(\S+) (\S+) mode=(.*?) patch=(\S+) unit=(\S+) rc=(\S+) result=(\S+) peak=(\S+) tally=(\{.*\})$/.exec(line)
  if (!m) { console.error("REFUSE: 无法解析行：" + line.slice(0, 80)); process.exit(9) }
  const t = JSON.parse(m[9])
  rows.push({ unit: m[5], rc: m[6] === "NA" ? null : Number(m[6]), peak: m[8] === "NA" ? null : Number(m[8]),
    tests: t.tests, pass: t.pass, fail: t.fail, skipped: t.skipped, todo: t.todo, enospc: t.enospc,
    layersOk: t.layers ? t.layers.ok : null })
}
const agg = {
  units: rows.length,
  uniqueUnits: new Set(rows.map((r) => r.unit)).size,
  tests: rows.reduce((a, r) => a + (r.tests || 0), 0),
  pass: rows.reduce((a, r) => a + (r.pass || 0), 0),
  fail: rows.reduce((a, r) => a + (r.fail || 0), 0),
  skipped: rows.reduce((a, r) => a + (r.skipped || 0), 0),
  todo: rows.reduce((a, r) => a + (r.todo || 0), 0),
  maxPeakBytes: rows.reduce((a, r) => Math.max(a, r.peak || 0), 0),
}
const problems = []
for (const k of ["units", "uniqueUnits", "tests", "pass", "fail", "skipped", "todo", "maxPeakBytes"]) {
  if (agg[k] !== report[k]) problems.push(k + " 复算=" + agg[k] + " 记录=" + report[k])
}
if (report.duplicateUnits !== 0) problems.push("记录值 duplicateUnits 非 0")
if (rows.some((r) => r.rc !== 0)) problems.push("存在 rc≠0 的单元")
if (rows.some((r) => r.enospc === true)) problems.push("存在 ENOSPC 单元")
if (rows.some((r) => r.layersOk === false)) problems.push("存在层复核明确未 ok 的单元")
const layersAbsent = rows.filter((r) => r.layersOk === null).length
if (report.notClean && report.notClean.length !== 0) problems.push("记录值 notClean 非空")
console.log(JSON.stringify({ phase: "d47g-regress-106-recompute", ok: problems.length === 0, aggregates: agg, layersAbsent, problems }))
process.exit(problems.length === 0 ? 0 : 9)
