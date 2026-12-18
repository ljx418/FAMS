// 第 47 批 D 闭环 47f · 两工作流安装后复验（最小合成；沿用 47e 真实用例与离线原资源）。
// 正式路径 prefix=/api/v1/daily-reviews/：
//   同花顺波动：POST reconcile → POST run（brokerWorkflow:true）→ 带 singleConfirmation 的 POST run
//   支付宝仓位：POST alipay-one-click/preflight → POST alipay-one-click/run
// 产出两份脱敏回执：workflow-ths.json 与 workflow-alipay.json。
// 纪律：只打本单元回环上的新根后端；零真实账户、零真实服务、零交易；回执不含宿主绝对路径与原始大日志；
//       未合格必须如实记录为拒绝，不得伪造通过；任何断言不成立即 ok:false 并以非零退出。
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
const BASE = opt.base
const DB = opt.db
const OUT = opt.out
const ROOT = opt.root
const HOLD = opt.hold
const P = "/api/v1/daily-reviews/"
const ZERO = { zeroNewTradesConfirmed: true, zeroOrdinaryOrdersConfirmed: true, zeroConditionalOrdersConfirmed: true }
const TABLES = ["User", "AnalysisWorkflowProfile", "Operation", "OperationTask", "DailyReviewRun", "Advice",
  "AdviceAction", "AdviceExecution", "GridPlan", "GridOrderDraft", "GridOrderDraftEvent", "Alert", "AlertEvent"]
const sha = (b) => createHash("sha256").update(b).digest("hex")
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")) } catch { return null } }
const capJson = (v, n) => {
  if (v === undefined || v === null) return null
  const s = JSON.stringify(v)
  if (s === undefined) return null
  return s.length > n ? s.slice(0, n) + "…" : s
}

function counts() {
  const s = new DatabaseSync(DB, { readOnly: true })
  try {
    s.exec("BEGIN")
    const out = {}
    for (const t of TABLES) out[t] = Number(s.prepare("SELECT COUNT(*) AS n FROM \"" + t + "\"").get().n)
    return out
  } finally { s.close() }
}
function delta(before, after) {
  const perTable = {}
  let total = 0
  for (const t of TABLES) {
    const d = after[t] - before[t]
    if (d !== 0) { perTable[t] = d; total += d }
  }
  return { perTable, total }
}
function effects() {
  const s = new DatabaseSync(DB, { readOnly: true })
  try {
    s.exec("BEGIN")
    return sha(JSON.stringify(TABLES.map((t) => s.prepare("SELECT * FROM \"" + t + "\" ORDER BY id").all())))
  } finally { s.close() }
}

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
  return { method, path, status: res.status, code: code === null ? null : String(code), json }
}
const pickId = (o) => o?.json?.review?.id ?? o?.json?.reviewId ?? o?.json?.id ?? null
const compact = (o) => ({
  method: o.method, path: o.path, status: o.status, code: o.code,
  business: {
    id: pickId(o),
    operationId: o.json?.operationId ?? o.json?.operation?.id ?? null,
    kind: o.json?.kind ?? null,
    status: o.json?.status ?? null,
    confirmationError: o.json?.confirmationError ?? null,
    reused: o.json?.reused ?? null,
    blockers: capJson(o.json?.blockers ?? o.json?.preflight?.blockers ?? null, 600),
  },
})
async function readback(id) {
  const rr = await http("GET", P + encodeURIComponent(id) + "?userId=default")
  return {
    id,
    http: { status: rr.status },
    business: {
      reviewId: rr.json?.id ?? rr.json?.review?.id ?? null,
      operationId: rr.json?.operationId ?? rr.json?.operation?.id ?? null,
      operationStatus: rr.json?.operation?.status ?? null,
      status: rr.json?.status ?? rr.json?.review?.status ?? null,
      userId: rr.json?.userId ?? null,
    },
  }
}

// —— 新根原版摘要：全部取自本单元实际新根字节与本单元回执，不取自源码 ——
const unit = readJson(OUT + "/unit-identity.json")
const install = readJson(OUT + "/install/install-receipt.json")
const verifyTrees = readJson(OUT + "/verify-trees.json")
const distIndex = ROOT + "/C/backend/dist/index.js"
const distPlan = ROOT + "/C/backend/dist/services/trade-ledger/planExecutionService.js"
const readyIndex = ROOT + "/build.ready/index.js"
const rootOriginal = {
  seal: {
    bundleDigest: install?.bundleDigest ?? null,
    archives: install?.archives ?? null,
    entries: install?.entries ?? null,
    payloadBytes: install?.payloadBytes ?? null,
    links: install?.links ?? null,
    escaping: install?.escaping ?? null,
  },
  buildReady: {
    digest: install?.buildReadyDigest ?? null,
    files: install?.buildReadyFiles ?? null,
    bytes: install?.buildReadyBytes ?? null,
  },
  layers: (verifyTrees?.layers ?? []).map((l) => ({ label: l.label, digest: l.digest, files: l.files, bytes: l.bytes })),
  runtime: {
    entry: "C/backend/dist/index.js",
    entrySha256: sha(fs.readFileSync(distIndex)),
    plan: "C/backend/dist/services/trade-ledger/planExecutionService.js",
    planSha256: sha(fs.readFileSync(distPlan)),
    distIsBuildReady: sha(fs.readFileSync(distIndex)) === sha(fs.readFileSync(readyIndex)),
  },
  sameVersionProof: verifyTrees?.ok === true
    ? "d47f-verify-trees ok:true；13 层层摘要逐项等于钉死值（独立于源码重算）"
    : "缺失：层复核回执不可用",
  unitIdentity: unit?.ok === true ? "ok" : "缺失",
}
const environment = {
  network: "仅本单元私有回环 lo，无默认路由、无外联",
  database: "本单元 tmpfs 合成账本（非宿主路径、非真实账户数据）",
  realAccount: false, realService: false, trade: false,
  llm: "严格 LLM 在本隔离账本内不可用（不得伪造供应商）",
}

function finalize(doc, checks) {
  doc.checks = checks
  doc.failedChecks = checks.filter((c) => !c.ok).map((c) => c.name)
  doc.ok = doc.failedChecks.length === 0
  return doc
}

async function thsFlow() {
  const before = counts()
  const runBody = { userId: "default", brokerWorkflow: true, sessionType: "manual",
    idempotencyKey: "d47f-wf-ths", holdingsCaptureId: HOLD, ...ZERO }
  const reconcile = await http("POST", P + "reconcile", { userId: "default", sessionType: "manual", holdingsCaptureId: HOLD, ...ZERO })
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
  const legDelta = delta(before, counts())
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
  const rb = id ? await readback(id) : null
  const historySeeded = await readback("buy")
  let duplicate = null
  if (confirmation && id) {
    const dBefore = counts()
    const replay = await http("POST", P + "run", { ...runBody, confirmation })
    duplicate = {
      note: "首次原始确认体（含首次 confirmedAt 与 checkHash）原样重放，同一幂等键",
      http: { status: replay.status },
      business: { id: pickId(replay), operationId: replay.json?.operationId ?? replay.json?.operation?.id ?? null,
        reused: replay.json?.reused ?? null, code: replay.code },
      sideEffects: delta(dBefore, counts()),
      expectedId: id,
      usedOriginalConfirmedAt: confirmation.confirmedAt,
    }
  }
  let single = null
  if (confirmation && id) {
    const sBefore = counts()
    const changedConfirmation = { ...confirmation, confirmedBy: "d47f-wf-second-operator" }
    const changed = await http("POST", P + "run", { ...runBody, confirmation: changedConfirmation })
    single = {
      changed: "confirmation.confirmedBy: default → d47f-wf-second-operator（其余字段与首次原始确认体逐字相同）",
      http: { status: changed.status },
      business: { code: changed.code, message: capJson(changed.json?.message ?? null, 300), id: pickId(changed), reused: changed.json?.reused ?? null },
      sideEffects: delta(sBefore, counts()),
    }
  }
  const finalDelta = delta(before, counts())

  const doc = {
    phase: "d47f-workflow-ths",
    workflow: "同花顺波动（brokerWorkflow 正式入口，dailyReviewRoutes）",
    rootOriginal, environment,
    synthetic: { userId: "default", holdingsCaptureId: HOLD, idempotencyKey: runBody.idempotencyKey, symbols: ["510000", "510001"] },
    statusCodes: {
      reconcile: reconcile.status, runFirst: first.status, runConfirmed: confirmed ? confirmed.status : null,
      readback: rb ? rb.http.status : null, historySeeded: historySeeded.http.status,
      duplicate: duplicate ? duplicate.http.status : null, singleConstraint: single ? single.http.status : null,
    },
    calls: [compact(reconcile), compact(first), confirmed ? compact(confirmed) : null].filter(Boolean),
    checkHashPresent: typeof checkHash === "string" && checkHash.length > 0,
    newBusinessId: id,
    confirmedSideEffects: confirmedDelta,
    legSideEffects: legDelta,
    finalSideEffects: finalDelta,
    settle,
    readback: rb,
    history: [historySeeded, rb].filter(Boolean),
    duplicate,
    riskRefusal: single,
  }
  const checks = []
  const need = (name, cond) => checks.push({ name, ok: !!cond })
  need("对账入口已应答（2xx）", reconcile.status >= 200 && reconcile.status < 300)
  need("首次 run 未带确认时返回确认闸门（2xx 且无业务 ID）", first.status >= 200 && first.status < 300 && pickId(first) === null)
  need("取得 checkHash", doc.checkHashPresent)
  need("带确认的 run 产生真实业务 ID", confirmed !== null && confirmed.status >= 200 && confirmed.status < 300 && !!id)
  need("整段恰好新增一条 DailyReviewRun（47e 口径）", legDelta.perTable.DailyReviewRun === 1)
  need("新业务 ID 伴随真实副作用", legDelta.total > 0)
  need("结算到 completed", settle.settled === "completed")
  need("同 ID 读回 HTTP 200", rb !== null && rb.http.status === 200)
  need("同 ID 读回 reviewId 一致", rb !== null && rb.business.reviewId === id)
  need("同 ID 读回含 operationId", rb !== null && !!rb.business.operationId)
  need("同 ID 读回 status=completed", rb !== null && rb.business.status === "completed")
  need("同 ID 读回 operation.status=completed", rb !== null && rb.business.operationStatus === "completed")
  need("同 ID 读回 userId=default", rb !== null && rb.business.userId === "default")
  need("既有历史读回 200 且 completed", historySeeded.http.status === 200 && historySeeded.business.status === "completed")
  need("重复提交复用原答（同 ID）", duplicate !== null && duplicate.business.id === duplicate.expectedId)
  need("重复提交标记 reused=true", duplicate !== null && duplicate.business.reused === true)
  need("重复提交零新增副作用", duplicate !== null && duplicate.sideEffects.total === 0)
  need("单改约束返回 409", single !== null && single.http.status === 409)
  need("单改约束业务码 CONFLICT", single !== null && single.business.code === "CONFLICT")
  need("单改约束零写", single !== null && single.sideEffects.total === 0)
  need("单改约束不得返回业务 ID", single !== null && single.business.id === null)
  return { doc: finalize(doc, checks), id }
}

async function alipayFlow(thsId) {
  const body = { userId: "default", idempotencyKey: "d47f-wf-alipay", portfolioChangedSinceLastCapture: false, sessionType: "manual" }
  const preflight = await http("POST", P + "alipay-one-click/preflight", body)
  const effectsBefore = effects()
  const runBefore = counts()
  const run = await http("POST", P + "alipay-one-click/run", { ...body, triggerSource: "user" })
  const runDelta = delta(runBefore, counts())
  const effectsAfter = effects()
  const dBefore = counts()
  const replay = await http("POST", P + "alipay-one-click/run", { ...body, triggerSource: "user" })
  const duplicate = {
    note: "同一幂等键与同一请求体重复提交：未合格必须再次明确拒绝且零新增",
    http: { status: replay.status },
    business: { id: pickId(replay), code: replay.code },
    sideEffects: delta(dBefore, counts()),
  }
  const historyAfter = []
  for (const id of [thsId, "buy"]) {
    if (id) historyAfter.push(await readback(id))
  }
  const context = {
    preflightStatus: preflight.json?.status ?? null,
    canRun: preflight.json?.canRun ?? null,
    llm: capJson(preflight.json?.llm ?? null, 400),
    llmEnabled: preflight.json?.llm?.enabled ?? null,
    llmFailureCode: preflight.json?.llm?.failureCode ?? null,
    currentAdviceStatus: preflight.json?.currentAdvice?.status ?? null,
    warnings: capJson(preflight.json?.warnings ?? null, 400),
    runStarted: run.json?.started ?? null,
  }
  const doc = {
    phase: "d47f-workflow-alipay",
    workflow: "支付宝仓位（alipay-one-click 正式入口，dailyReviewRoutes）",
    rootOriginal, environment,
    synthetic: { userId: "default", idempotencyKey: body.idempotencyKey },
    statusCodes: {
      preflight: preflight.status, run: run.status, duplicate: duplicate.http.status,
      historyAfterRefusal: historyAfter.map((h) => ({ id: h.id, status: h.http.status })),
    },
    calls: [compact(preflight), compact(run)],
    context,
    riskRefusal: {
      note: "本隔离账本内严格 LLM 不可用，入口必须明确拒绝；不得伪造资格",
      http: { status: run.status },
      code: run.code,
      message: capJson(run.json?.message ?? null, 300),
      blockers: capJson(run.json?.blockers ?? run.json?.preflight?.blockers ?? null, 800),
      businessId: pickId(run),
      sideEffects: runDelta,
      effectsDigestUnchanged: effectsBefore === effectsAfter,
    },
    duplicate,
    historyAfterRefusal: historyAfter,
  }
  const checks = []
  const need = (name, cond) => checks.push({ name, ok: !!cond })
  need("preflight 已应答并给出业务状态", preflight.json !== null && typeof preflight.json.status === "string")
  need("正式 run 明确拒绝（409）", run.status === 409)
  need("拒绝不得返回业务 ID", pickId(run) === null)
  need("拒绝带真实阻断项", Array.isArray(run.json?.blockers ?? run.json?.preflight?.blockers) && (run.json?.blockers ?? run.json?.preflight?.blockers).length > 0)
  need("拒绝零业务写入", runDelta.total === 0)
  need("拒绝前后业务状态摘要不变", effectsBefore === effectsAfter)
  need("preflight status=blocked", context.preflightStatus === "blocked")
  need("preflight canRun=false", context.canRun === false)
  need("run started=false", context.runStarted === false)
  need("严格 LLM 不可用（enabled=false）", context.llmEnabled === false)
  need("LLM 就绪失败码如实", context.llmFailureCode === "llm_not_configured_or_disabled")
  need("当期建议状态 blocked_external", context.currentAdviceStatus === "blocked_external")
  need("重复提交仍明确拒绝（409）", duplicate.http.status === 409)
  need("重复提交零新增副作用", duplicate.sideEffects.total === 0)
  need("拒绝后历史仍可读回（200 且 completed）",
    historyAfter.length > 0 && historyAfter.every((h) => h.http.status === 200 && h.business.status === "completed"))
  return { doc: finalize(doc, checks) }
}

const ths = await thsFlow()
const alipay = await alipayFlow(ths.id)
const f1 = OUT + "/workflow-ths.json"
const f2 = OUT + "/workflow-alipay.json"
fs.writeFileSync(f1, JSON.stringify(ths.doc, null, 2) + "\n", { flag: "wx" })
fs.writeFileSync(f2, JSON.stringify(alipay.doc, null, 2) + "\n", { flag: "wx" })
console.log(JSON.stringify({
  phase: "d47f-workflow-verify",
  ths: { ok: ths.doc.ok, id: ths.doc.newBusinessId, failed: ths.doc.failedChecks },
  alipay: { ok: alipay.doc.ok, status: alipay.doc.statusCodes.run, failed: alipay.doc.failedChecks },
}))
process.exit(ths.doc.ok && alipay.doc.ok ? 0 : 9)
