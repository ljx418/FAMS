// 第 47 批 D 闭环 47g · 同花顺/支付宝两条正式入口的最小诊断（只查原因与关键项）。
// 不是验收：不判定「对账通过」「行情成功」或「建议可用」，只如实取出证据并记录阻断项。
// 纪律：只打本单元回环上的后端；零真实账户、零真实服务、零交易；回执不含宿主绝对路径与原始大日志；
//       不改交易/风控、不伪造资格；任何断言不成立即 ok:false 并以非零退出。
// 用法：node d47g-diag-verify.mjs --base <http://127.0.0.1:port> --db <库> --out <回执目录> --root <根> --hold <持仓截图 id> --server-log <后端日志>
import fs from "node:fs"
import { createHash } from "node:crypto"
import { DatabaseSync } from "node:sqlite"

const args = process.argv.slice(2)
const opt = {}
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith("--")) { console.error("REFUSE: 未知参数：" + args[i]); process.exit(2) }
  if (i + 1 >= args.length) { console.error("REFUSE: 参数缺值：" + args[i]); process.exit(2) }
  opt[args[i].slice(2)] = args[i + 1]
}
for (const k of ["base", "db", "out", "root", "hold"]) {
  if (!opt[k]) { console.error("REFUSE: 需要 --" + k); process.exit(2) }
}
const BASE = opt.base, DB = opt.db, OUT = opt.out, ROOT = opt.root, HOLD = opt.hold
const LOGFILE = opt["server-log"] || null
const P = "/api/v1/daily-reviews/"
const ZERO = { zeroNewTradesConfirmed: true, zeroOrdinaryOrdersConfirmed: true, zeroConditionalOrdersConfirmed: true }
const TABLES = ["User", "AnalysisWorkflowProfile", "Operation", "OperationTask", "DailyReviewRun", "Advice",
  "AdviceAction", "AdviceExecution", "GridPlan", "GridOrderDraft", "GridOrderDraftEvent", "Alert", "AlertEvent",
  "Transaction", "PlanExecutionLink", "MarketSnapshot", "PositionSnapshot", "VolatilityTradeDraft"]
const sha = (b) => createHash("sha256").update(b).digest("hex")
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")) } catch { return null } }
const cap = (v, n) => {
  if (v === undefined || v === null) return null
  const s = typeof v === "string" ? v : JSON.stringify(v)
  if (s === undefined) return null
  return s.length > n ? s.slice(0, n) + "…（截断，原长 " + s.length + "）" : s
}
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

function counts() {
  const s = new DatabaseSync(DB, { readOnly: true })
  try {
    s.exec("BEGIN")
    const out = {}
    for (const t of TABLES) {
      try { out[t] = Number(s.prepare("SELECT COUNT(*) AS n FROM \"" + t + "\"").get().n) } catch { out[t] = null }
    }
    return out
  } finally { s.close() }
}
function delta(a, b) {
  const perTable = {}
  let total = 0
  for (const t of TABLES) {
    if (a[t] === null || b[t] === null || a[t] === undefined || b[t] === undefined) continue
    const d = b[t] - a[t]
    if (d !== 0) { perTable[t] = d; total += d }
  }
  return { perTable, total }
}
function query(sql, params) {
  const s = new DatabaseSync(DB, { readOnly: true })
  try { s.exec("BEGIN"); return { rows: s.prepare(sql).all(...(params || [])), error: null } }
  catch (err) { return { rows: [], error: String((err && err.message) || err) } }
  finally { s.close() }
}
const q = (sql, params) => query(sql, params).rows

async function http(method, path, body) {
  const res = await fetch(BASE + path, {
    method, redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { connection: "close", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { json = null }
  const code = json && typeof json === "object"
    ? (json.code ?? json.error?.code ?? json.reason ?? (typeof json.status === "string" ? "status:" + json.status : null))
    : null
  return { method, path, status: res.status, code: code === null ? null : String(code), json, textLength: text.length }
}
const pickId = (o) => o?.json?.review?.id ?? o?.json?.reviewId ?? o?.json?.id ?? null
const readinessOf = (o) => o?.json?.readiness ?? o?.json?.reconciliation?.readiness ?? o?.json?.preflight?.readiness ?? null
const capturesOf = (o) => o?.json?.captures ?? o?.json?.readiness?.captures ?? o?.json?.reconciliation?.captures
  ?? o?.json?.preflight?.readiness?.captures ?? o?.json?.preflight?.captures ?? null

function serverLogSignals() {
  if (!LOGFILE || !fs.existsSync(LOGFILE)) return { available: false, hits: [], totalLines: 0 }
  const text = fs.readFileSync(LOGFILE, "utf8")
  const lines = text.split("\n")
  const re = /quote|market|price|fetch|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|network/i
  const hits = []
  for (const l of lines) {
    if (!re.test(l)) continue
    const clean = l.replace(/\/[^\s"\x27]+/g, "（路径已脱敏）").slice(0, 300)
    hits.push(clean)
    if (hits.length >= 40) break
  }
  return { available: true, totalLines: lines.length, hitCount: hits.length, hits }
}

const environment = {
  network: "仅本单元私有回环 lo，无默认路由、无外联",
  database: "本单元 tmpfs 合成账本（非宿主路径、非真实账户数据）",
  realAccount: false, realService: false, trade: false,
  llm: "严格 LLM 在本隔离账本内不可用（不得伪造供应商）",
  note: "本轮为最小诊断：不复跑全量回归、不复跑 r5、不复跑 wf-r1、不接生产",
}

async function thsFlow() {
  const before = counts()
  const runBody = { userId: "default", brokerWorkflow: true, sessionType: "manual",
    idempotencyKey: "d47g-diag-ths", holdingsCaptureId: HOLD, ...ZERO }
  const reconcileBody = { userId: "default", sessionType: "manual", holdingsCaptureId: HOLD, ...ZERO }

  const reconcileBefore = await http("POST", P + "reconcile", reconcileBody)
  const first = await http("POST", P + "run", runBody)
  const checkHash = first.json?.preflight?.confirmationRequest?.checkHash ?? first.json?.nextActions?.[0]?.checkHash ?? null
  const confirmation = typeof checkHash === "string" && checkHash
    ? { confirmed: true, acknowledgedDraftOnly: true, confirmedBy: "default", confirmedAt: new Date().toISOString(), checkHash }
    : null
  let confirmed = null
  let confirmedDelta = null
  if (confirmation) {
    const cBefore = counts()
    confirmed = await http("POST", P + "run", { ...runBody, confirmation })
    confirmedDelta = delta(cBefore, counts())
  }
  const id = confirmed ? (pickId(confirmed) ?? pickId(first)) : pickId(first)
  const settle = { attempts: [], settled: null }
  if (id) {
    for (let i = 0; i < 30; i++) {
      const rr = await http("GET", P + encodeURIComponent(id) + "?userId=default")
      const st = rr.json?.status ?? null
      settle.attempts.push({ i, httpStatus: rr.status, status: st })
      if (st && !["queued", "running"].includes(st)) { settle.settled = st; break }
      await new Promise((r) => setTimeout(r, 2000))
    }
  }

  const readback = id ? await http("GET", P + encodeURIComponent(id) + "?userId=default") : null
  const workflow = id ? await http("GET", P + encodeURIComponent(id) + "/workflow?userId=default") : null
  const latest = await http("GET", P + "latest?userId=default")
  let reportHtml = null
  if (id) {
    const res = await fetch(BASE + P + encodeURIComponent(id) + "/report.html?userId=default",
      { method: "GET", redirect: "error", signal: AbortSignal.timeout(20000), headers: { connection: "close" } })
    const text = await res.text()
    reportHtml = { status: res.status, contentType: res.headers.get("content-type") ?? null, bytes: Buffer.byteLength(text),
      mentionsBlocked: /blocked|阻断|不可用/.test(text), mentionsManual: /手工|手动|同花顺/.test(text) }
  }
  const reconcileAfter = await http("POST", P + "reconcile", reconcileBody)
  const finalDelta = delta(before, counts())

  // —— 数据库侧：封存报告、建议与执行边界（只读） ——
  let runRow = null, report = null, reportRawLength = 0
  if (id) {
    const rows = q("SELECT * FROM \"DailyReviewRun\" WHERE id = ?", [id])
    runRow = rows[0] || null
    if (runRow && typeof runRow.reportJson === "string") {
      reportRawLength = runRow.reportJson.length
      try { report = JSON.parse(runRow.reportJson) } catch { report = null }
    }
  }
  const opRow = id ? (q("SELECT * FROM \"Operation\" WHERE id = ?", [runRow?.operationId ?? ""])[0] || null) : null
  const adviceIds = runRow && runRow.adviceId ? [runRow.adviceId] : []
  const adviceRows = adviceIds.length ? q("SELECT * FROM \"Advice\" WHERE id IN (" + adviceIds.map(() => "?").join(",") + ")", adviceIds) : []
  const actionRows = adviceIds.length ? q("SELECT * FROM \"AdviceAction\" WHERE adviceId IN (" + adviceIds.map(() => "?").join(",") + ")", adviceIds) : []
  const actionIds = actionRows.map((a) => a.id)
  const execRows = actionIds.length ? q("SELECT * FROM \"AdviceExecution\" WHERE adviceActionId IN (" + actionIds.map(() => "?").join(",") + ")", actionIds) : []
  const gridPlans = id ? q("SELECT * FROM \"GridPlan\" WHERE dailyReviewRunId = ?", [id]) : []
  const planIds = gridPlans.map((p) => p.id)
  const gridDrafts = planIds.length ? q("SELECT * FROM \"GridOrderDraft\" WHERE gridPlanId IN (" + planIds.map(() => "?").join(",") + ")", planIds) : []
  const draftIds = gridDrafts.map((d) => d.id)
  const gridDraftEvents = draftIds.length ? q("SELECT * FROM \"GridOrderDraftEvent\" WHERE gridOrderDraftId IN (" + draftIds.map(() => "?").join(",") + ")", draftIds) : []
  const marketSnapshotQ = id ? query("SELECT * FROM \"MarketSnapshot\" WHERE dailyReviewRunId = ?", [id]) : { rows: [], error: null }
  const positionSnapshotQ = id ? query("SELECT * FROM \"PositionSnapshot\" WHERE dailyReviewRunId = ?", [id]) : { rows: [], error: null }
  const txQ = query("SELECT COUNT(*) AS n FROM \"Transaction\"", [])

  const reportKeys = report ? Object.keys(report).sort() : []
  const marketishKeys = reportKeys.filter((k) => /quote|market|price|snapshot|valuation/i.test(k))
  const reportView = report ? {
    topLevelKeys: reportKeys,
    reportJsonLength: reportRawLength,
    skeleton: skeleton(report, 2),
    reconciliation: capObj(report.reconciliation ?? null, 6000),
    oneClickWorkflow: capObj(report.oneClickWorkflow ?? null, 4000),
    decisionSummary: capObj(report.decisionSummary ?? null, 4000),
    riskConclusion: capObj(report.riskConclusion ?? null, 2000),
    portfolio: capObj(report.portfolio ?? null, 3000),
    strategy: capObj(report.strategy ?? null, 2500),
    volatilityAudit: capObj(report.volatilityAudit ?? null, 1500),
    llmGate: capObj(report.llmGate ?? null, 1500),
    llmSynthesis: capObj(report.llmSynthesis ?? null, 3000),
    relativeRotation: capObj(report.relativeRotation ? {
      cacheStatus: report.relativeRotation.cacheStatus ?? null,
      coverage: report.relativeRotation.coverage ?? null,
      refresh: report.relativeRotation.refresh ?? null,
      dataPolicy: report.relativeRotation.dataPolicy ?? null,
      observedThrough: report.relativeRotation.observedThrough ?? null,
      notTradingAdvice: report.relativeRotation.notTradingAdvice ?? null,
      groupCount: Array.isArray(report.relativeRotation.groups) ? report.relativeRotation.groups.length : null,
    } : null, 4000),
    dataQuality: capObj(report.dataQuality ?? null, 3000),
    warnings: capObj(report.warnings ?? null, 3000),
    errors: capObj(report.errors ?? null, 3000),
    marketish: Object.fromEntries(marketishKeys.map((k) => [k, capObj(report[k], 1500)])),
    draftsLike: Object.fromEntries(reportKeys.filter((k) => /draft|action|advice|trade/i.test(k)).map((k) => [k, capObj(report[k], 2500)])),
  } : null

  const workflowView = workflow && workflow.json ? {
    httpStatus: workflow.status,
    topLevelKeys: Object.keys(workflow.json).sort(),
    skeleton: skeleton(workflow.json, 2),
    status: workflow.json.status ?? null,
    snapshotCounts: capObj(workflow.json.snapshotCounts ?? null, 1000),
    captureSummary: capObj(workflow.json.captureSummary ?? null, 1500),
    reviewStatus: workflow.json.reviewStatus ?? null,
    marketSnapshots: capObj(workflow.json.review?.marketSnapshots ?? workflow.json.marketSnapshots ?? null, 2500),
    positionSnapshots: capObj(workflow.json.review?.positionSnapshots ?? workflow.json.positionSnapshots ?? null, 1500),
    drafts: capObj(workflow.json.drafts ?? workflow.json.review?.drafts ?? null, 3000),
    executionBoundary: capObj(workflow.json.executionBoundary ?? null, 2000),
    nextActions: capObj(workflow.json.nextActions ?? null, 2000),
  } : null

  const captures = capturesOf(reconcileBefore)
  const zeroRoles = captures && typeof captures === "object"
    ? Object.entries(captures).filter(([, v]) => v && typeof v === "object" && "explicitZeroConfirmationAccepted" in v)
        .map(([k, v]) => ({ role: k, status: v.status ?? null, fresh: v.fresh ?? null,
          explicitZeroConfirmation: v.explicitZeroConfirmation ?? null,
          explicitZeroConfirmationAccepted: v.explicitZeroConfirmationAccepted ?? null,
          required: v.required ?? null }))
    : []
  const rb = readinessOf(reconcileBefore)
  const ra = readinessOf(confirmed)
  const ra2 = readinessOf(reconcileAfter)

  const findings = [
    { id: "F1", statement: "确认前 POST reconcile 的业务状态是 blocked",
      evidence: { httpStatus: reconcileBefore.status, code: reconcileBefore.code, status: reconcileBefore.json?.status ?? null },
      verdict: reconcileBefore.json?.status === "blocked" },
    { id: "F2", statement: "确认前 requiredInputsReady 为 false（输入未齐备）",
      evidence: { readiness: rb }, verdict: !!rb && rb.requiredInputsReady === false },
    { id: "F3", statement: "零确认角色仅「请求零确认」，尚未被接受",
      evidence: { zeroRoles }, verdict: zeroRoles.some((z) => z.explicitZeroConfirmationAccepted === false) },
    { id: "F4", statement: "确认前不允许产出动作草案（actionDraftsAllowed=false）",
      evidence: { actionDraftsAllowed: rb?.actionDraftsAllowed ?? null, draftStatus: rb?.draftStatus ?? null },
      verdict: !!rb && rb.actionDraftsAllowed === false },
    { id: "F5", statement: "首次 run 被确认闸门拦下（confirmation_required，无业务 ID）",
      evidence: { httpStatus: first.status, code: first.code, id: pickId(first) },
      verdict: first.json?.status === "confirmation_required" && pickId(first) === null },
    { id: "F6", statement: "带 singleConfirmation 的 run 以确认包重新对账后就绪态翻转",
      evidence: { before: rb, after: ra },
      verdict: !!ra && (ra.requiredInputsReady === true || ra.ordersFullyReconciled === true || ra.draftStatus !== rb?.draftStatus) },
    { id: "F7", statement: "复核任务收敛为 completed（任务级完成，不等于对账通过/行情成功/建议可用）",
      evidence: { settle }, verdict: settle.settled === "completed" },
    { id: "F8", statement: "完成后再次 POST reconcile 的业务状态（如实记录，不作通过判定）",
      evidence: { httpStatus: reconcileAfter.status, code: reconcileAfter.code, status: reconcileAfter.json?.status ?? null, readiness: ra2 },
      verdict: null },
    { id: "F9", statement: "没有任何真实成交或委托落库（AdviceExecution 行数为 0）",
      evidence: { adviceExecutionRows: execRows.length, gridOrderDraftRows: gridDrafts.length, gridPlanRows: gridPlans.length,
        transactionsTotal: txQ.rows.length ? Number(txQ.rows[0].n) : null, transactionDelta: finalDelta.perTable.Transaction ?? 0 },
      verdict: execRows.length === 0 },
    { id: "F10", statement: "本单元是否取得行情快照（如实记录来源，不作成功判定）",
      evidence: { marketSnapshots: workflowView?.marketSnapshots ?? null, serverLogSignals: serverLogSignals() },
      verdict: null },
  ]

  const doc = {
    phase: "d47g-diag-ths",
    purpose: "最小诊断：解释 reconcile=blocked 与 run 确认后 completed 并存的原因，并取出完成后的关键项",
    environment,
    synthetic: { userId: "default", holdingsCaptureId: HOLD, idempotencyKey: runBody.idempotencyKey, symbols: ["510000", "510001"] },
    statusCodes: {
      reconcileBefore: reconcileBefore.status, runFirst: first.status, runConfirmed: confirmed ? confirmed.status : null,
      readback: readback ? readback.status : null, workflow: workflow ? workflow.status : null,
      reportHtml: reportHtml ? reportHtml.status : null, latest: latest.status, reconcileAfter: reconcileAfter.status,
    },
    reconcileBefore: { code: reconcileBefore.code, status: reconcileBefore.json?.status ?? null,
      readiness: rb, captures: capObj(captures, 4000), nextActions: capObj(reconcileBefore.json?.nextActions ?? null, 2000),
      topLevelKeys: reconcileBefore.json ? Object.keys(reconcileBefore.json).sort() : [] },
    runFirst: { code: first.code, status: first.json?.status ?? null, confirmationError: first.json?.confirmationError ?? null,
      checkHashPresent: typeof checkHash === "string" && checkHash.length > 0,
      readiness: readinessOf(first), nextActions: capObj(first.json?.nextActions ?? null, 2000) },
    runConfirmed: confirmed ? { code: confirmed.code, status: confirmed.json?.status ?? null, id: pickId(confirmed),
      operationId: confirmed.json?.operationId ?? confirmed.json?.operation?.id ?? null, readiness: ra,
      sideEffects: confirmedDelta } : null,
    settle,
    readback: readback ? { httpStatus: readback.status, topLevelKeys: readback.json ? Object.keys(readback.json).sort() : [],
      id: readback.json?.id ?? null, status: readback.json?.status ?? null,
      operationStatus: readback.json?.operation?.status ?? null, operationId: readback.json?.operationId ?? null } : null,
    workflow: workflowView,
    reportHtml,
    latest: { httpStatus: latest.status, id: latest.json?.id ?? null, status: latest.json?.status ?? null },
    reconcileAfter: { code: reconcileAfter.code, status: reconcileAfter.json?.status ?? null, readiness: ra2 },
    database: {
      runRow: runRow ? { id: runRow.id, status: runRow.status, operationId: runRow.operationId, sessionType: runRow.sessionType,
        triggerSource: runRow.triggerSource, adviceId: runRow.adviceId ?? null, reportJsonLength: reportRawLength,
        dataQualityJson: cap(runRow.dataQualityJson ?? null, 3000),
        strategyVersionIdsJson: cap(runRow.strategyVersionIdsJson ?? null, 600) } : null,
      operationRow: opRow ? { id: opRow.id, type: opRow.type, status: opRow.status,
        inputJson: cap(opRow.inputJson, 2000), resultJson: cap(opRow.resultJson, 2000) } : null,
      advice: adviceRows.map((a) => ({ id: a.id, status: a.status ?? null, riskLevel: a.riskLevel ?? null,
        createdAt: a.createdAt ?? null, summaryText: cap(a.summaryText ?? null, 600),
        rationaleText: cap(a.rationaleText ?? null, 600), keys: Object.keys(a).sort() })),
      adviceActions: actionRows.map((a) => ({ id: a.id, actionType: a.actionType ?? null,
        status: a.status ?? null, suggestedQuantity: a.suggestedQuantity ?? null,
        suggestedAmount: a.suggestedAmount ?? null, suggestedPrice: a.suggestedPrice ?? null,
        executedAt: a.executedAt ?? null, reason: cap(a.reason ?? null, 400) })),
      adviceExecutions: execRows.length,
      gridPlans: gridPlans.map((p) => ({ id: p.id, mode: p.mode ?? null, status: p.status ?? null,
        summary: cap(p.summary ?? null, 400), validUntil: p.validUntil ?? null })),
      gridOrderDrafts: gridDrafts.map((d) => ({ id: d.id, side: d.side ?? null, level: d.level ?? null,
        price: d.price ?? null, quantity: d.quantity ?? null, status: d.status ?? null,
        conflictStatus: d.conflictStatus ?? null })),
      gridOrderDraftEvents: gridDraftEvents.length,
      marketSnapshots: { rows: marketSnapshotQ.rows.length, error: marketSnapshotQ.error,
        sample: capObj(marketSnapshotQ.rows.slice(0, 5).map((r) => ({ id: r.id, assetId: r.assetId ?? null,
          source: r.source ?? null, capturedAt: r.capturedAt ?? null })), 2000) },
      positionSnapshots: { rows: positionSnapshotQ.rows.length, error: positionSnapshotQ.error },
      transactionsTotal: txQ.rows.length ? Number(txQ.rows[0].n) : null,
      transactionsQueryError: txQ.error,
    },
    report: reportView,
    sideEffects: { total: finalDelta },
    newBusinessId: id,
    findings,
  }
  const checks = []
  const need = (name, cond) => checks.push({ name, ok: !!cond })
  need("对账入口已应答（2xx）", reconcileBefore.status >= 200 && reconcileBefore.status < 300)
  need("取得 checkHash", typeof checkHash === "string" && checkHash.length > 0)
  need("带确认的 run 产生真实业务 ID", !!id && confirmed !== null && confirmed.status >= 200 && confirmed.status < 300)
  need("结算到 completed", settle.settled === "completed")
  need("同 ID 读回 HTTP 200", readback !== null && readback.status === 200)
  need("workflow 结果面已取到（2xx）", workflow !== null && workflow.status >= 200 && workflow.status < 300)
  need("report.html 已取到（2xx）", reportHtml !== null && reportHtml.status >= 200 && reportHtml.status < 300)
  need("完成后复查对账已应答", reconcileAfter.status >= 200 && reconcileAfter.status < 300)
  need("数据库封存报告已解析", report !== null && reportKeys.length > 0)
  need("零成交/零委托（AdviceExecution 为 0 且本轮无 Transaction 新增）", execRows.length === 0 && (finalDelta.perTable.Transaction ?? 0) === 0)
  need("诊断发现项已全部判定", findings.every((f) => f.verdict !== undefined))
  doc.checks = checks
  doc.failedChecks = checks.filter((c) => !c.ok).map((c) => c.name)
  doc.ok = doc.failedChecks.length === 0
  return { doc, id }
}

async function alipayFlow(thsId) {
  const body = { userId: "default", idempotencyKey: "d47g-diag-alipay", portfolioChangedSinceLastCapture: false, sessionType: "manual" }
  const preflight = await http("POST", P + "alipay-one-click/preflight", body)
  const runBefore = counts()
  const run = await http("POST", P + "alipay-one-click/run", { ...body, triggerSource: "user" })
  const runDelta = delta(runBefore, counts())
  const dBefore = counts()
  const replay = await http("POST", P + "alipay-one-click/run", { ...body, triggerSource: "user" })
  const duplicateDelta = delta(dBefore, counts())
  const doc = {
    phase: "d47g-diag-alipay",
    purpose: "最小诊断：在同一版本上复核支付宝负例（严格 LLM 不可用 → 必须明确拒绝且零写）",
    environment,
    synthetic: { userId: "default", idempotencyKey: body.idempotencyKey },
    statusCodes: { preflight: preflight.status, run: run.status, duplicate: replay.status },
    preflight: { code: preflight.code, status: preflight.json?.status ?? null, canRun: preflight.json?.canRun ?? null,
      llm: capObj(preflight.json?.llm ?? null, 1200), currentAdvice: capObj(preflight.json?.currentAdvice ?? null, 1200),
      warnings: capObj(preflight.json?.warnings ?? null, 1200), blockers: capObj(preflight.json?.blockers ?? null, 1200) },
    run: { code: run.code, status: run.json?.status ?? null, started: run.json?.started ?? null,
      id: pickId(run), blockers: capObj(run.json?.blockers ?? run.json?.preflight?.blockers ?? null, 1200),
      message: cap(run.json?.message ?? null, 400), sideEffects: runDelta },
    duplicate: { code: replay.code, id: pickId(replay), sideEffects: duplicateDelta },
    thsStillReadable: thsId ? (await http("GET", P + encodeURIComponent(thsId) + "?userId=default")).status : null,
  }
  const checks = []
  const need = (name, cond) => checks.push({ name, ok: !!cond })
  need("preflight 已应答并给出业务状态", preflight.json !== null && typeof preflight.json.status === "string")
  need("正式 run 明确拒绝（409）", run.status === 409)
  need("拒绝不得返回业务 ID", pickId(run) === null)
  need("拒绝带真实阻断项", Array.isArray(run.json?.blockers ?? run.json?.preflight?.blockers) && (run.json?.blockers ?? run.json?.preflight?.blockers).length > 0)
  need("拒绝零业务写入", runDelta.total === 0)
  need("重复提交仍明确拒绝（409）", replay.status === 409)
  need("重复提交零新增", duplicateDelta.total === 0)
  doc.checks = checks
  doc.failedChecks = checks.filter((c) => !c.ok).map((c) => c.name)
  doc.ok = doc.failedChecks.length === 0
  return { doc }
}

const overlayVerify = readJson(OUT + "/overlay-verify.json")
const ths = await thsFlow()
const alipay = await alipayFlow(ths.id)
if (ths.doc.workflow) {
  fs.writeFileSync(OUT + "/diag-workflow-raw.json", JSON.stringify({
    phase: "d47g-diag-workflow-raw",
    note: "GET /:id/workflow 的结构骨架与关键字段；完整响应体积过大，此处只留脱敏投影",
    view: ths.doc.workflow,
  }, null, 2) + "\n", { flag: "wx" })
}
fs.writeFileSync(OUT + "/diag-ths.json", JSON.stringify(ths.doc, null, 2) + "\n", { flag: "wx" })
fs.writeFileSync(OUT + "/diag-alipay.json", JSON.stringify(alipay.doc, null, 2) + "\n", { flag: "wx" })
console.log(JSON.stringify({
  phase: "d47g-diag-verify",
  overlaySameVersion: overlayVerify ? overlayVerify.ok === true : null,
  ths: { ok: ths.doc.ok, id: ths.doc.newBusinessId ?? ths.id, failed: ths.doc.failedChecks },
  alipay: { ok: alipay.doc.ok, status: alipay.doc.statusCodes.run, failed: alipay.doc.failedChecks },
}))
process.exit(ths.doc.ok && alipay.doc.ok ? 0 : 9)
