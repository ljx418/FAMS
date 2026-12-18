// 第 47 批 D 闭环 47g · 波动工作流结果面诊断（volatilityWorkflowService.getResult 无 HTTP 路由）。
// 后端已停后，对同一合成库只读调用；不改任何业务数据、不产生交易。
// 关注：executionBoundary（执行边界）、draftHistory（草案与阻断项）、nextActions（下一步）、
//       完成态报告里 reconciliation 的真实取值。
// 运行方式（单元内，cwd=<根>/C/backend）：node <根>/node_modules/tsx/dist/cli.mjs /tmp/tools/d47g-diag-result.mjs
import fs from "node:fs"
import { pathToFileURL } from "node:url"

const ROOT = process.env.D47G_ROOT
const OUT = process.env.D47G_OUT
const ID = process.env.D47G_REVIEW_ID
if (!ROOT || !OUT || !ID) { console.error("REFUSE: 需要 D47G_ROOT / D47G_OUT / D47G_REVIEW_ID"); process.exit(2) }
const BACKEND = ROOT + "/C/backend"
const capObj = (v, n) => {
  if (v === undefined || v === null) return null
  const s = JSON.stringify(v)
  if (s === undefined) return null
  if (s.length <= n) return v
  return { _truncated: true, originalLength: s.length, head: s.slice(0, n) }
}
const skeleton = (v, depth) => {
  if (v === null) return "null"
  if (Array.isArray(v)) return { _array: v.length, of: v.length ? skeleton(v[0], depth - 1) : null }
  if (typeof v === "object") {
    if (depth <= 0) return { _object: Object.keys(v).length }
    const out = {}
    for (const k of Object.keys(v).sort()) out[k] = skeleton(v[k], depth - 1)
    return out
  }
  if (typeof v === "string") return "string(" + v.length + ")"
  return typeof v
}

let code = 0
let prisma = null
try {
  const { prisma: p } = await import(pathToFileURL(BACKEND + "/src/db/prisma.js").href)
  prisma = p
  const mod = await import(pathToFileURL(BACKEND + "/src/services/review/volatilityWorkflowService.js").href)
  const svc = mod.volatilityWorkflowService
  const result = await svc.getResult({ userId: "default", reviewId: ID, includeHtml: false })
  const doc = {
    phase: "d47g-diag-volatility-result",
    ok: true,
    note: "getResult 的只读投影；HTTP 无此路由，故在同库只读调用",
    reviewId: ID,
    topLevelKeys: Object.keys(result).sort(),
    skeleton: skeleton(result, 2),
    schemaVersion: result.schemaVersion ?? null,
    kind: result.kind ?? null,
    status: result.status ?? null,
    operation: capObj(result.operation ? { id: result.operation.id, type: result.operation.type, status: result.operation.status } : null, 1000),
    review: result.review ? {
      id: result.review.id,
      operationId: result.review.operationId,
      sessionType: result.review.sessionType,
      dataQuality: capObj(result.review.dataQuality ?? null, 2000),
      strategyVersionIds: capObj(result.review.strategyVersionIds ?? null, 1000),
      reportKeys: result.review.report && typeof result.review.report === "object" ? Object.keys(result.review.report).sort() : null,
      draftHistory: capObj(result.review.draftHistory ?? null, 6000),
    } : null,
    artifacts: capObj(result.artifacts ? { jsonResourceUri: result.artifacts.jsonResourceUri, htmlPresent: !!result.artifacts.html } : null, 1000),
    executionBoundary: capObj(result.executionBoundary ?? null, 3000),
    nextActions: capObj(result.nextActions ?? null, 3000),
  }
  fs.writeFileSync(OUT + "/diag-volatility-result.json", JSON.stringify(doc, null, 2) + "\n", { flag: "wx" })
  console.log(JSON.stringify({ phase: doc.phase, ok: true, status: doc.status,
    drafts: Array.isArray(result.review?.draftHistory?.drafts) ? result.review.draftHistory.drafts.length : null,
    blockers: result.review?.draftHistory?.blockers ?? null,
    nextActions: Array.isArray(result.nextActions) ? result.nextActions.map((a) => a.type) : null }))
} catch (err) {
  code = 6
  const doc = { phase: "d47g-diag-volatility-result", ok: false, reviewId: ID, error: String((err && err.stack) || err).slice(0, 4000) }
  try { fs.writeFileSync(OUT + "/diag-volatility-result.json", JSON.stringify(doc, null, 2) + "\n", { flag: "wx" }) } catch { /* 回执写入失败不影响非零退出 */ }
  console.error("DIAG_RESULT_FAILED " + doc.error)
} finally {
  try { if (prisma) await prisma.$disconnect() } catch { /* 断开失败不影响已写入的回执 */ }
}
process.exit(code)
