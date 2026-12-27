// Passive verification. No live endpoint, credentials, or fallback to "latest".
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'

const channels = ['alipay', 'tonghuashun']
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const id = v => typeof v === 'string' && /^[A-Za-z0-9][\w.-]{0,127}$/.test(v)
const known = p => p?.userId === 'default' && channels.includes(p.account) &&
  ['manual','open','pre_close'].includes(p.sessionType) && id(p.reviewId) &&
  p.reviewId.toLowerCase() !== 'latest' && id(p.operationId) &&
  p.operationId.toLowerCase() !== 'latest'

export function checkProjection(pin, projection) {
  if (!known(pin)) return ['EXPECTATION']
  const d = projection?.detail, w = projection?.workflow, h = projection?.reportHtml
  const gaps = []
  for (const [code, part, mime] of [
    ['DETAIL', d, 'application/json'], ['WORKFLOW', w, 'application/json'], ['HTML', h, 'text/html'],
  ]) {
    if (part?.http !== 200 || !Number.isSafeInteger(part.bytes) || part.bytes <= 0 ||
      typeof part.contentType !== 'string' || part.contentType.split(';')[0].trim().toLowerCase() !== mime)
      gaps.push(code + '_RESPONSE')
  }
  if (d?.reviewId !== pin.reviewId || d?.operationId !== pin.operationId || d?.userId !== pin.userId)
    gaps.push('DETAIL_IDENTITY')
  if (d?.status !== 'completed' || d?.operationStatus !== 'completed') gaps.push('NOT_COMPLETE')
  if ([d?.portfolioActionSummaryAccount, d?.reportPortfolioActionSummaryAccount,
    d?.reportJsonPortfolioActionSummaryAccount].some(value => value !== pin.account)) gaps.push('CHANNEL')
  if (w?.reviewId !== pin.reviewId || w?.reviewStatus !== 'completed' || w?.sessionType !== pin.sessionType)
    gaps.push('WORKFLOW_IDENTITY')
  if (h?.metadataReviewId !== pin.reviewId) gaps.push('HTML_IDENTITY')
  return gaps
}

function only(text, pattern) {
  const matches = [...text.matchAll(pattern)]
  return matches.length === 1 ? matches[0][1] : null
}

function account(report) {
  return report?.decisionSummary?.portfolioActionSummary?.account
}

// 支付宝原过渡策略：只按独立 pins.alipay.sessionType 严格分流，同花顺永不接受此模式。
const TRANSITION_SESSION = 'alipay_transition_analysis'
const TRANSITION_SCHEMA = 'fams.alipay-transition-analysis.v1'
const TRANSITION_STAGE = 'S1_CONSERVATIVE_REBUILD'
const TRANSITION_SOURCE = 'existing_alipay_transition_v1'
const TRANSITION_EVIDENCE_STATUS = 'existing_evidence_checked'
const TRANSITION_RISK = '新增风险仓位冻结，倍率 0'
const TRANSITION_EXEC = '只读，不可创建或提交订单'
const TRANSITION_READONLY = '只读历史分析，不提供交易资格，不可创建或提交订单。'
const TRANSITION_BLOCKER = 'RISK_FROZEN'
const TRANSITION_BOUNDARY_BLOCKER = 'REVIEW_NOT_RELEASED'
const WORKFLOW_SCHEMA = 'fams.daily-review-audit-workflow.v2'
const NL = String.fromCharCode(10)
const EDGES = [
  { id:'trigger->strategy', source:'trigger', target:'strategy' },
  { id:'strategy->boundary', source:'strategy', target:'boundary' },
]

const sha256 = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function canonicalUtc(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const stamp = new Date(value)
  return !Number.isNaN(stamp.getTime()) && stamp.toISOString() === value
}

function pairList(list, label, value) {
  return Array.isArray(list) && list.length === 1 && isDeepStrictEqual(list[0], { label, value })
}

function markedTransition(report) {
  return report?.schemaVersion === TRANSITION_SCHEMA || report?.priorPlanRole === 'history_only' ||
    report?.evidence?.source === TRANSITION_SOURCE ||
    report?.evidence?.status === TRANSITION_EVIDENCE_STATUS
}

// 过渡 workflow 的本体就是 w：拒绝 null、嵌套 flow 与任何冲突别名容器。
function flowAlias(w) {
  if (Object.hasOwn(w, 'flow') || Object.hasOwn(w, 'workflow')) return true
  return Object.entries(w).some(([key, value]) => key !== 'nodes' && key !== 'edges' &&
    isRecord(value) && (Object.hasOwn(value, 'nodes') || Object.hasOwn(value, 'edges')))
}

// 原固定模板整段：任何插入、删改或伪造标签都会破坏逐字相等。
function expectedHtml(stage, reviewId, iso) {
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>支付宝过渡复盘</title>',
    '<style>body{max-width:42rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.65 system-ui;color:#222}',
    'h1{font-size:1.5rem}dt{color:#535b60}dd{margin:0 0 1rem;overflow-wrap:anywhere}strong{color:#903809}</style>',
    '</head><body><main><h1>支付宝过渡复盘</h1>',
    '<p><strong>' + TRANSITION_RISK + '</strong></p>',
    '<dl><dt>存档阶段</dt><dd>' + stage + '</dd>',
    '<dt>复盘编号</dt><dd>' + reviewId + '</dd>',
    '<dt>生成时间（UTC）</dt><dd>' + iso + '</dd></dl>',
    '<p>' + TRANSITION_READONLY + '</p></main></body></html>',
  ].join(NL)
}

function triplet(pin, group) {
  if (!known(pin)) return ['EXPECTATION']
  const parts = {}
  for (const [key, tail] of [['detail',''],['workflow','/workflow'],['reportHtml','/report.html']]) {
    const r = group?.[key]
    const expectedPath = '/api/v1/daily-reviews/' + pin.reviewId + tail + '?userId=default'
    if (r?.method !== 'GET' || r.path !== expectedPath || r.redirected !== false
        || typeof r.body !== 'string') return ['ROUTE']
    parts[key] = { http:r.status, contentType:r.contentType, bytes:Buffer.byteLength(r.body) }
  }
  try {
    const d = JSON.parse(group.detail.body), w = JSON.parse(group.workflow.body)
    if (typeof d.reportJson !== 'string') return ['INVALID_PAYLOAD']
    const stored = JSON.parse(d.reportJson)
    // 过渡报告不得伪装成普通复盘：d.report 与 reportJson 任一出现过渡标志即拒。
    if (markedTransition(d.report) || markedTransition(stored) || d.sessionType === TRANSITION_SESSION)
      return ['TRANSITION_DISGUISED']
    if (d.operation?.id !== pin.operationId || d.operation.userId !== pin.userId ||
      d.sessionType !== pin.sessionType) return ['OPERATION_OR_SESSION']
    // Match only the generated hero metadata. Mentions elsewhere do not count.
    const html = group.reportHtml.body
    if (!html.startsWith('<!doctype html>') || html.includes('<!--') ||
      html.split('<header').length !== 2) return ['HTML_HEADER']
    const header = only(html, /<body><main class="shell"><header class="hero">([\s\S]*?)<\/header>/g)
    if (!header) return ['HTML_HEADER']
    return checkProjection(pin, {
      detail: { ...parts.detail, reviewId:d.id, operationId:d.operationId, userId:d.userId,
        status:d.status, operationStatus:d.operation.status,
        portfolioActionSummaryAccount:d.portfolioActionSummary?.account ?? account(d.report),
        reportPortfolioActionSummaryAccount:account(d.report),
        reportJsonPortfolioActionSummaryAccount:account(stored) },
      workflow: { ...parts.workflow, reviewId:w.reviewId, reviewStatus:w.reviewStatus, sessionType:w.sessionType },
      reportHtml: { ...parts.reportHtml,
        metadataReviewId:only(header, /<div class="meta">复盘ID ([A-Za-z0-9][\w.-]{0,127}) · 数据契约 [^<]+<\/div>/g) },
    })
  } catch {
    return ['INVALID_PAYLOAD']
  }
}

function knownTransition(pin) {
  return pin?.userId === 'default' && pin.account === 'alipay' &&
    pin.sessionType === TRANSITION_SESSION &&
    id(pin.reviewId) && pin.reviewId.toLowerCase() !== 'latest' &&
    id(pin.operationId) && pin.operationId.toLowerCase() !== 'latest' &&
    pin.stageId === TRANSITION_STAGE && digest(pin.ledgerDigest) && digest(pin.reportSha256)
}

function transitionTriplet(pin, group, topLedger) {
  if (!knownTransition(pin)) return ['EXPECTATION']
  // 专账：不得用顶层发布 ledger 顶替。
  if (pin.ledgerDigest === topLedger) return ['LEDGER_ALIAS']
  const parts = {}
  for (const [key, tail] of [['detail',''],['workflow','/workflow'],['reportHtml','/report.html']]) {
    const r = group?.[key]
    const expectedPath = '/api/v1/daily-reviews/' + pin.reviewId + tail + '?userId=default'
    if (r?.method !== 'GET' || r.path !== expectedPath || r.redirected !== false
        || typeof r.body !== 'string') return ['ROUTE']
    parts[key] = { http:r.status, contentType:r.contentType, bytes:Buffer.byteLength(r.body) }
  }
  for (const [code, part, mime] of [
    ['DETAIL', parts.detail, 'application/json'], ['WORKFLOW', parts.workflow, 'application/json'],
    ['HTML', parts.reportHtml, 'text/html'],
  ]) {
    if (part.http !== 200 || !Number.isSafeInteger(part.bytes) || part.bytes <= 0 ||
      typeof part.contentType !== 'string' || part.contentType.split(';')[0].trim().toLowerCase() !== mime)
      return [code + '_RESPONSE']
  }
  let d, w, stored
  try {
    d = JSON.parse(group.detail.body)
    w = JSON.parse(group.workflow.body)
    if (typeof d?.reportJson !== 'string') return ['INVALID_PAYLOAD']
    stored = JSON.parse(d.reportJson)
  } catch {
    return ['INVALID_PAYLOAD']
  }
  if (!isRecord(d) || !isRecord(w) || !isRecord(stored)) return ['INVALID_PAYLOAD']

  const gaps = []
  if (d.id !== pin.reviewId || d.operationId !== pin.operationId || d.userId !== pin.userId)
    gaps.push('DETAIL_IDENTITY')
  if (d.operation?.id !== pin.operationId || d.operation?.userId !== pin.userId)
    gaps.push('OPERATION_IDENTITY')
  if (d.sessionType !== pin.sessionType) gaps.push('OPERATION_OR_SESSION')
  if (d.status !== 'completed' || d.operation?.status !== 'completed') gaps.push('NOT_COMPLETE')
  // 同一规范毫秒 Z 时间：详情 d.generatedAt、workflow reviewGeneratedAt 与 HTML UTC。
  // w.generatedAt 是另一码，不比较。
  const iso = d.generatedAt
  if (!canonicalUtc(iso) || w.reviewGeneratedAt !== iso) gaps.push('GENERATED_AT')
  // 独立留存的原 reportJson UTF8 逐字节摘要。
  if (sha256(d.reportJson) !== pin.reportSha256) gaps.push('REPORT_DIGEST')
  if (!isDeepStrictEqual(d.report, stored)) gaps.push('REPORT_MISMATCH')

  const report = stored
  if (report.reviewId !== pin.reviewId) gaps.push('REPORT_IDENTITY')
  if (report.schemaVersion !== TRANSITION_SCHEMA) gaps.push('REPORT_SCHEMA')
  if (report.status !== 'completed') gaps.push('REPORT_STATUS')
  if (report.priorPlanRole !== 'history_only') gaps.push('PRIOR_PLAN_ROLE')
  // history 禁止这两个键本身，即便值为 null 或 false 也拒。
  if (Object.hasOwn(report, 'oneClickWorkflow') || Object.hasOwn(report, 'executionBoundary'))
    gaps.push('EXECUTION_SURFACE')
  if (report.executionEligible !== false || report.orderCreateAllowed !== false) gaps.push('EXECUTION_FLAGS')
  if (!Array.isArray(report.assets) || report.assets.length !== 0) gaps.push('ASSETS')
  if (!Array.isArray(report.manualOrderDrafts?.actionableOrders) ||
    report.manualOrderDrafts.actionableOrders.length !== 0) gaps.push('ACTIONABLE_ORDERS')
  const evidence = report.evidence
  if (evidence?.source !== TRANSITION_SOURCE || evidence?.status !== TRANSITION_EVIDENCE_STATUS)
    gaps.push('EVIDENCE_IDENTITY')
  if (evidence?.executionEligible !== false || evidence?.orderCreateAllowed !== false)
    gaps.push('EVIDENCE_FLAGS')
  if (evidence?.ledgerDigest !== pin.ledgerDigest) gaps.push('EVIDENCE_LEDGER')
  if (evidence?.stageId !== pin.stageId) gaps.push('EVIDENCE_STAGE')
  const plan = report.allocation?.plan
  if (plan?.implementationTarget?.stageId !== pin.stageId) gaps.push('TARGET_STAGE')
  const gate = plan?.priceAwareExecutionPolicy?.portfolioDrawdownGate
  if (gate?.state !== 'frozen' || typeof gate?.multiplier !== 'number' || gate.multiplier !== 0)
    gaps.push('DRAWDOWN_GATE')
  // 不得用普通复盘的 portfolioActionSummary 顶替，也不接受仅展示的旧报告。
  if (Object.hasOwn(report, 'portfolioActionSummary') ||
    (isRecord(report.decisionSummary) && Object.hasOwn(report.decisionSummary, 'portfolioActionSummary')))
    gaps.push('NORMAL_REPORT_SUBSTITUTE')

  if (flowAlias(w)) gaps.push('FLOW_ALIAS')
  if (w.schemaVersion !== WORKFLOW_SCHEMA) gaps.push('WORKFLOW_SCHEMA')
  if (w.reviewId !== pin.reviewId || w.reviewStatus !== 'completed' || w.sessionType !== pin.sessionType)
    gaps.push('FLOW_IDENTITY')
  const boundary = w.executionBoundary
  if (boundary?.orderCreateAllowed !== false || boundary?.canCreateOrder !== false ||
    boundary?.formalTradingUnlocked !== false || boundary?.autoTradeUnlocked !== false)
    gaps.push('EXECUTION_BOUNDARY')
  if (boundary?.planDraftOnly !== true) gaps.push('PLAN_DRAFT_ONLY')

  const reviewRef = 'daily-review:' + pin.reviewId
  const operationRef = 'operation:' + pin.operationId
  const nodes = w.nodes
  if (!Array.isArray(nodes) || nodes.length !== 3) {
    gaps.push('FLOW_NODES')
  } else {
    const [trigger, strategy, guard] = nodes
    if (trigger?.id !== 'trigger' || strategy?.id !== 'strategy' || guard?.id !== 'boundary' ||
      trigger?.sequence !== 1 || strategy?.sequence !== 2 || guard?.sequence !== 3) gaps.push('NODE_ORDER')
    if (!isDeepStrictEqual(trigger?.dependsOn, []) || !isDeepStrictEqual(strategy?.dependsOn, ['trigger']) ||
      !isDeepStrictEqual(guard?.dependsOn, ['strategy'])) gaps.push('NODE_DEPENDS')
    if (trigger?.status !== 'complete') gaps.push('TRIGGER_STATUS')
    if (!isDeepStrictEqual(trigger?.blockerCodes, [])) gaps.push('TRIGGER_BLOCKER')
    if (!isDeepStrictEqual(trigger?.evidenceRefs, [reviewRef, operationRef])) gaps.push('TRIGGER_EVIDENCE')
    // trigger.inputs 的额外业务文本不核。
    if (!pairList(trigger?.outputs, '复盘状态', 'completed')) gaps.push('TRIGGER_OUTPUT')
    if (strategy?.status !== 'locked') gaps.push('STRATEGY_STATUS')
    if (!isDeepStrictEqual(strategy?.blockerCodes, [TRANSITION_BLOCKER])) gaps.push('STRATEGY_BLOCKER')
    if (!isDeepStrictEqual(strategy?.evidenceRefs, [reviewRef])) gaps.push('STRATEGY_EVIDENCE')
    if (!pairList(strategy?.inputs, '阶段', pin.stageId)) gaps.push('STRATEGY_INPUT')
    if (!pairList(strategy?.outputs, '风险', TRANSITION_RISK)) gaps.push('STRATEGY_OUTPUT')
    if (guard?.status !== 'locked') gaps.push('BOUNDARY_STATUS')
    if (!isDeepStrictEqual(guard?.blockerCodes, [TRANSITION_BOUNDARY_BLOCKER])) gaps.push('BOUNDARY_BLOCKER')
    if (!isDeepStrictEqual(guard?.evidenceRefs, [reviewRef])) gaps.push('BOUNDARY_EVIDENCE')
    if (!isDeepStrictEqual(guard?.inputs, [])) gaps.push('BOUNDARY_INPUT')
    if (!pairList(guard?.outputs, '执行', TRANSITION_EXEC)) gaps.push('BOUNDARY_OUTPUT')
  }
  // 边按序深等，不看起止或 id 的备选写法。
  if (!isDeepStrictEqual(w.edges, EDGES)) gaps.push('FLOW_EDGES')

  const html = group.reportHtml.body
  if (html.includes('<!--')) gaps.push('HTML_COMMENT')
  if (/<script/i.test(html) || /javascript:/i.test(html)) gaps.push('HTML_SCRIPT')
  if (canonicalUtc(iso) && html !== expectedHtml(pin.stageId, pin.reviewId, iso)) gaps.push('HTML_TEMPLATE')
  return gaps
}

export function inspect(pins, record) {
  const gaps = []
  if (!digest(pins?.ledger) || !digest(pins?.backend) ||
    pins.ledger !== record?.ledger || pins.backend !== record?.backend) gaps.push('BUILD')
  if (pins?.alipay?.reviewId === pins?.tonghuashun?.reviewId ||
    pins?.alipay?.operationId === pins?.tonghuashun?.operationId) gaps.push('DUPLICATE_BINDING')
  // 只按独立 pins.alipay.sessionType 严格分流；同花顺永不接受此模式。
  const transition = pins?.alipay?.sessionType === TRANSITION_SESSION
  for (const channel of channels) {
    const pin = pins?.[channel]
    let problems
    try {
      problems = channel === 'alipay' && transition
        ? transitionTriplet(pin, record?.alipay, pins?.ledger)
        : pin?.account === channel ? triplet(pin, record?.[channel]) : ['EXPECTATION']
    } catch {
      // 异常一律转成拒绝，不向调用方抛出。
      problems = ['EXCEPTION']
    }
    for (const code of problems) gaps.push(channel+':'+code)
  }
  return { scope:'projection-identity-only', matched:gaps.length === 0, gaps }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 || process.stdin.isTTY) throw Error()
    const path = process.argv[2]
    if (!fs.lstatSync(path).isFile() || fs.statSync(path).size > 16384) throw Error()
    const pins = JSON.parse(fs.readFileSync(path, 'utf8'))
    let size = 0
    const chunks = []
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > 32 * 1024 * 1024) throw Error()
      chunks.push(chunk)
    }
    const result = inspect(pins, JSON.parse(Buffer.concat(chunks).toString('utf8')))
    console.log(JSON.stringify(result))
    if (!result.matched) process.exitCode = 1
  } catch {
    console.error('Invalid input. Usage: node readback.mjs PINS.json < RESPONSES.json')
    process.exitCode = 2
  }
}
