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

// ---- 同花顺跨批成交连续性：期望只来自独立 pins，响应只被核验 ----
const CONTINUITY_SCOPE = 'volatile-history-readback-only'
const CONTINUITY_KEYS = ['auditDigest', 'draftCount', 'fillIds', 'historicalFees',
  'historicalPairs', 'orderIds', 'reportSha256', 'reviewBatches']
const PAIR_KEYS = ['batch', 'child', 'filled', 'parent']
const HISTORICAL_SCOPE = 'historical_fill_audit'
const nonNegInt = value => Number.isSafeInteger(value) && value >= 0
const posInt = value => Number.isSafeInteger(value) && value > 0
const idList = value => Array.isArray(value) && value.every(id) &&
  new Set(value).size === value.length
const pairShape = pair => isRecord(pair) &&
  isDeepStrictEqual(Object.keys(pair).sort(), PAIR_KEYS) &&
  id(pair.parent) && id(pair.child) && id(pair.batch) && posInt(pair.filled)
const pairKey = pair => JSON.stringify([pair.parent, pair.child, pair.batch, pair.filled])
const tripleKey = pair => JSON.stringify([pair.parent, pair.child, pair.batch])
// 历史标识与配对键不得用 latest 的任意大小写顶替。
const latestAlias = value => typeof value === 'string' && value.toLowerCase() === 'latest'
// 唯一豁免：每行自身的顶层 displayNote，且仅当它是字符串时才算明确非业务。
const DISPLAY_NOTE = 'displayNote'
const withoutNote = row => {
  const rest = { ...row }
  if (typeof rest[DISPLAY_NOTE] === 'string') delete rest[DISPLAY_NOTE]
  return rest
}

// 草案投影与已核摘要存档按顺序及全部业务字段深比较；不扩展任何其他豁免。
function sameProjection(left, right) {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    for (let n = 0; n < left.length; n++) if (!sameProjection(left[n], right[n])) return false
    return true
  }
  if (isRecord(left) || isRecord(right)) {
    if (!isRecord(left) || !isRecord(right)) return false
    const a = withoutNote(left), b = withoutNote(right)
    const keys = Object.keys(a).sort()
    if (!isDeepStrictEqual(keys, Object.keys(b).sort())) return false
    return keys.every(key => sameProjection(a[key], b[key]))
  }
  return isDeepStrictEqual(left, right)
}

// 空行或仅含 displayNote 的行一律拒绝，即使两份投影一致。
function hasEmptyRow(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isRecord(item) && Object.keys(withoutNote(item)).length === 0) return true
      if (hasEmptyRow(item)) return true
    }
    return false
  }
  if (isRecord(value)) return Object.values(value).some(hasEmptyRow)
  return false
}

// 每一条差异必须是有非空字符串 scope 的对象，且不得是历史成交审计范围。
const diffRowOk = row => isRecord(row) && typeof row.scope === 'string' &&
  row.scope.trim() !== '' && row.scope !== HISTORICAL_SCOPE

function sameIds(got, want) {
  return Array.isArray(got) && got.every(id) && new Set(got).size === got.length &&
    isDeepStrictEqual([...got].sort(), [...want].sort())
}

function samePairs(got, want) {
  if (!Array.isArray(got) || got.length !== want.length || !got.every(pairShape)) return false
  const keys = got.map(pairKey).sort()
  const triples = got.map(tripleKey)
  return new Set(triples).size === triples.length && new Set(keys).size === keys.length &&
    isDeepStrictEqual(keys, want.map(pairKey).sort())
}

// 期望闸门：八键恰好齐备、标识有效唯一、规模与非负整数成立、配对不自反且落在预期单表与批表。
function continuityPins(pins) {
  const pin = pins?.tonghuashun
  const c = pin?.continuity
  if (pin?.account !== 'tonghuashun' || !isRecord(c) ||
    !isDeepStrictEqual(Object.keys(c).sort(), CONTINUITY_KEYS)) return ['CONTINUITY_PINS']
  if (!digest(c.reportSha256) || !digest(c.auditDigest)) return ['CONTINUITY_PIN_DIGEST']
  if (!idList(c.reviewBatches) || !idList(c.orderIds) || !idList(c.fillIds))
    return ['CONTINUITY_PIN_IDS']
  if (!nonNegInt(c.historicalFees) || !nonNegInt(c.draftCount)) return ['CONTINUITY_PIN_NUMBERS']
  if (c.reviewBatches.length < 2 || c.fillIds.length < 3 || c.draftCount < 1 ||
    !Array.isArray(c.historicalPairs) || c.historicalPairs.length < 1)
    return ['CONTINUITY_PIN_SCALE']
  if (c.reviewBatches.some(latestAlias) || c.orderIds.some(latestAlias) ||
    c.fillIds.some(latestAlias) || c.historicalPairs.some(pair => isRecord(pair) &&
      (latestAlias(pair.parent) || latestAlias(pair.child) || latestAlias(pair.batch))))
    return ['CONTINUITY_PIN_LATEST']
  const orders = new Set(c.orderIds)
  const batches = new Set(c.reviewBatches)
  const seen = new Set()
  for (const pair of c.historicalPairs) {
    if (!pairShape(pair) || pair.parent === pair.child || !orders.has(pair.parent) ||
      !orders.has(pair.child) || !batches.has(pair.batch)) return ['CONTINUITY_PIN_PAIRS']
    const key = tripleKey(pair)
    if (seen.has(key)) return ['CONTINUITY_PIN_PAIRS']
    seen.add(key)
  }
  return []
}

// 只核具名业务字段；全报文其余展示字段的差异不算故障。
function continuityProjection(report, pin, c) {
  const gaps = []
  if (account(report) !== pin.account) gaps.push('CHANNEL')
  if (hasEmptyRow(report)) gaps.push('ROW_EMPTY')
  const audit = report?.volatilityAudit
  if (!isRecord(audit)) {
    gaps.push('AUDIT_MISSING')
    return gaps
  }
  if (audit.denied !== undefined) gaps.push('AUDIT_DENIED')
  if (audit.digest !== c.auditDigest) gaps.push('AUDIT_DIGEST')
  if (audit.frozen !== 0 || audit.reserved !== 0 || audit.reservedFees !== 0)
    gaps.push('AUDIT_FROZEN')
  if (audit.historicalFees !== c.historicalFees) gaps.push('AUDIT_FEES')
  const sources = audit.sources
  if (!isRecord(sources)) {
    gaps.push('AUDIT_SOURCES')
  } else {
    if (!sameIds(sources.reviewBatches, c.reviewBatches)) gaps.push('AUDIT_BATCHES')
    if (!sameIds(sources.orderIds, c.orderIds)) gaps.push('AUDIT_ORDERS')
    if (!sameIds(sources.fillIds, c.fillIds)) gaps.push('AUDIT_FILLS')
    // 本次只验历史无再次对账：两份投影的对账标识都必须为空表。
    if (!Array.isArray(sources.reconciliationIds) || sources.reconciliationIds.length !== 0)
      gaps.push('AUDIT_RECONCILIATION_IDS')
  }
  const aliasIn = list => Array.isArray(list) && list.some(latestAlias)
  if (aliasIn(sources?.reviewBatches) || aliasIn(sources?.orderIds) || aliasIn(sources?.fillIds) ||
    (Array.isArray(audit.historicalPairs) && audit.historicalPairs.some(pair => isRecord(pair) &&
      (latestAlias(pair.parent) || latestAlias(pair.child) || latestAlias(pair.batch)))))
    gaps.push('LATEST_ALIAS')
  if (!samePairs(audit.historicalPairs, c.historicalPairs)) gaps.push('AUDIT_PAIRS')
  const recon = report?.reconciliation
  if (!isRecord(recon) || !isRecord(recon.confirmedFacts)) {
    gaps.push('RECONCILIATION')
  } else if (recon.confirmedFacts.historicalFillsAlreadyIncludedInSnapshot !== true ||
    recon.confirmedFacts.doNotReplayHistoricalFills !== true) {
    gaps.push('REPLAY_FLAGS')
  }
  if (!isRecord(recon) || !Array.isArray(recon.reconciliationDifferences) ||
    !recon.reconciliationDifferences.every(diffRowOk))
    gaps.push('RECONCILIATION_DIFF')
  const drafts = report?.manualOrderDrafts?.actionableOrders
  if (!Array.isArray(drafts) || drafts.length !== c.draftCount || !drafts.every(isRecord))
    gaps.push('DRAFT_ORDERS')
  const boundary = report?.executionBoundary
  if (boundary?.canCreateOrder !== false || boundary?.autoTradeUnlocked !== false)
    gaps.push('EXECUTION_BOUNDARY')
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

// 严格路由：原三路 inspect 先通过，才核同花顺连续性；projection-identity-only 不能充连续性。
export function inspectContinuity(pins, record) {
  let base
  try {
    base = inspect(pins, record)
  } catch {
    base = { matched:false, gaps:['BUILD'] }
  }
  if (!base.matched) {
    return { scope:CONTINUITY_SCOPE, matched:false, gaps:[...base.gaps] }
  }
  return checkContinuity(pins, record)
}

function checkContinuity(pins, record) {
  const pin = pins?.tonghuashun
  const pinGaps = continuityPins(pins)
  if (pinGaps.length) {
    return { scope:CONTINUITY_SCOPE, matched:false,
      gaps:pinGaps.map(code => 'tonghuashun:' + code) }
  }
  const c = pin.continuity
  let problems
  try {
    const d = JSON.parse(record?.tonghuashun?.detail?.body)
    if (typeof d?.reportJson !== 'string') problems = ['INVALID_PAYLOAD']
    else {
      const stored = JSON.parse(d.reportJson)
      if (sha256(d.reportJson) !== c.reportSha256) problems = ['REPORT_DIGEST']
      else if (!isRecord(d.report) || !isRecord(stored)) problems = ['INVALID_PAYLOAD']
      else problems = [
        ...continuityProjection(d.report, pin, c).map(code => 'tonghuashun:report:' + code),
        ...continuityProjection(stored, pin, c).map(code => 'tonghuashun:stored:' + code),
        ...(sameProjection(d.report, stored) ? [] : ['PROJECTION_MISMATCH']),
      ]
    }
  } catch {
    problems = ['INVALID_PAYLOAD']
  }
  const gaps = problems.map(code => code.startsWith('tonghuashun:') ? code
    : 'tonghuashun:' + code)
  return { scope:CONTINUITY_SCOPE, matched:gaps.length === 0, gaps }
}

// Task replies are separate GETs. The embedded operation alone cannot prove a reverse link.
function checkOperation(pin, group) {
  const r = group.operation
  if (r?.method !== 'GET' || r.path !== '/api/v1/operations/' + pin.operationId + '?userId=default' ||
      r.redirected !== false || r.status !== 200 || typeof r.body !== 'string' ||
      typeof r.contentType !== 'string' || r.contentType.split(';')[0].trim().toLowerCase() !== 'application/json')
    return 'OPERATION_RESPONSE'
  const task = JSON.parse(r.body)
  const embedded = JSON.parse(group.detail.body).operation
  const transition = pin.sessionType === TRANSITION_SESSION
  const type = transition ? TRANSITION_SESSION : 'daily_portfolio_review'
  if (!isRecord(task) || task.id !== pin.operationId || task.operationId !== pin.operationId ||
      task.operation_id !== pin.operationId || task.userId !== pin.userId ||
      task.type !== type || embedded.type !== type) return 'OPERATION_IDENTITY'
  if (task.status !== 'completed' || task.lifecycleStatus !== 'completed' || task.terminal !== true ||
      task.cancelRequested !== false || task.progressPct !== 100 || task.resultAvailability !== 'available' ||
      !['completed', 'core_result_available_enrichment_failed'].includes(task.outcomeCategory) ||
      embedded.cancelRequested !== false || embedded.progressPct !== 100 ||
      !canonicalUtc(task.completedAt) || task.completedAt !== embedded.completedAt) return 'OPERATION_INCOMPLETE'

  // Public review storage may redact financial precision. Compare the routing and result bindings only.
  for (const result of [task.result, JSON.parse(embedded.resultJson)]) {
    if (transition) {
      if (!isDeepStrictEqual(result, {reviewId:pin.reviewId, analysisOnly:true, executionEligible:false}))
        return 'OPERATION_RESULT'
    } else if (!isRecord(result) || result.reviewId !== pin.reviewId ||
        result.status !== 'completed' || 'analysisOnly' in result) return 'OPERATION_RESULT'
  }
  const original = JSON.parse(embedded.inputJson)
  if (!isRecord(task.input) || !isRecord(original)) return 'OPERATION_INPUT'
  if (transition) {
    const {portfolioId, ledgerId} = original
    if (![portfolioId, ledgerId].every(v => id(v) && v.toLowerCase() !== 'latest') ||
        portfolioId === ledgerId || !isDeepStrictEqual(original, {portfolioId, ledgerId}) ||
        !isDeepStrictEqual(task.input, original)) return 'OPERATION_INPUT'
    return
  }
  for (const input of [task.input, original]) {
    const ctx = input.oneClickContext
    if (input.sessionType !== pin.sessionType || (ctx != null && !isRecord(ctx))) return 'OPERATION_INPUT'
    if (pin.account === 'tonghuashun') {
      if (input.brokerWorkflow !== true || 'currentAdviceIdentity' in input || ctx?.currentAdvice != null ||
          (ctx?.volatilityWorkflowSchemaVersion != null &&
            ctx.volatilityWorkflowSchemaVersion !== 'fams.volatility-workflow.v1')) return 'OPERATION_INPUT'
    } else if (typeof input.currentAdviceIdentity !== 'string' || !input.currentAdviceIdentity.trim() ||
        input.currentAdviceIdentity !== original.currentAdviceIdentity || ctx?.volatilityWorkflowSchemaVersion != null ||
        (input.brokerWorkflow != null && input.brokerWorkflow !== false)) return 'OPERATION_INPUT'
  }
  if (task.input.oneClickContext?.volatilityWorkflowSchemaVersion !==
      original.oneClickContext?.volatilityWorkflowSchemaVersion) return 'OPERATION_INPUT'
}

export function inspectOperations(pins, record) {
  const { gaps } = inspect(pins, record)
  if (!gaps.length) {
    for (const channel of channels) {
      try {
        const error = checkOperation(pins[channel], record[channel])
        if (error) gaps.push(channel + ':' + error)
      } catch {
        gaps.push(channel + ':OPERATION_PAYLOAD')
      }
    }
  }
  return { scope:'review-operation-links-only', matched:gaps.length === 0, gaps }
}

// Require both checks on the very same responses. Matching labels independently
// supplied by the caller are not proof that this is the reviewed build.
function history(links, pins, record) {
  const result = links.matched ? checkContinuity(pins, record) : links
  return { ...result, scope: 'linked-history-only' }
}

export function inspectLinkedHistory(pins, record) {
  const links = verifiedLinks(pins, record, './bplus/assembly-144.json',
    '51a4272c5b4cfc62f27b336577c31e36e205878a3bdd8733a203eed0bd89b2ae')
  return history(links, pins, record)
}

function channelLinks(pins, record) {
  return verifiedLinks(pins, record, './bplus/assembly-151.json',
    '8f800431ed77eb5d21169ac7f6394262d10bdee9385229a134063e4a3081a043')
}

export function inspectChannelHistory(pins, record) {
  return history(channelLinks(pins, record), pins, record)
}

function sleeveLinks(pins, record) {
  return verifiedLinks(pins, record, './bplus/assembly-175.json',
    'd4fedc599ee47f750f3545ed06b3b03a3fe2326e0395ab6b1a49a800ea03ebd2')
}

export function inspectSleeveHistory(pins, record) {
  return history(sleeveLinks(pins, record), pins, record)
}

function originalBuild(batch) {
  if (batch === 340) return ['./bplus/assembly-340.json', 'f5453d919deea08fff8be38721d1addb4bd43308dd4eb1a6989ac6a9bfbb845a']
  if (batch === 339) return ['./bplus/assembly-339.json', '68aaf0d476260c948db12795269013bb26741c9d1f727910d6117097e43f1c7a']
  if (batch === 338) return ['./bplus/assembly-338.json', '46f65213eaf841603e37cec2a4ebb6b7d0b17c4bd337ecde083a3a512674c3e8']
  if (batch === 337) return ['./bplus/assembly-337.json', '30ea8a86201cc8acb1fd4bf6e1f72d7d85d8bddd2ef370bdf338e297adbe9b8b']
  if (batch === 336) return ['./bplus/assembly-336.json', '9fcf4495ea22fda45acd5431c8b4235f1e0cc975e97ed556938649f76cd01453']
  if (batch === 331) return ['./bplus/assembly-331.json', '57517d3a4a94a784b2c81e7760ec17f9a94fdd0f5722a05fa975db81398e7392']
  if (batch === 330) return ['./bplus/assembly-330.json', '821b08f3ee7c80b7a79d4561a268bdf038c2dfb44bfd34d46c689f9a4bc418e5']
  if (batch === 328) return ['./bplus/assembly-328.json', '1b71169d9c286b1d775fc0b9b6419a74173c6930ca280896e38433a2845bff9b']
  if (batch === 323) return ['./bplus/assembly-323.json', '1d343dff76c45fc86f22282514a83b07901d4655806d0d3c21c852097a1ad14e']
  if (batch === 317) return ['./bplus/assembly-317.json', 'e1276d5a09530f6eb790090def6cea97319a422654d8072d8aa3a5d9eaac347f']
  if (batch === 242) return ['./bplus/assembly-242.json', 'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc']
  if (batch === 185) return ['./bplus/assembly-185.json', '5648bdafe25b312c68b23546a04ee3b3e0b5afc3f4dedb09dd01a5d5fdf266f8']
  return []
}

// Select the only permitted release for this ledger before opening a socket.
// The parcel must supply its own assembly, not an arbitrary path or fallback.
export function maintenancePlan(ledger) {
  const rows = Buffer.isBuffer(ledger) && sha256(ledger)
  const batch = rows === '6ce190918a4f9b929fdb68d13086a589a6df525b27448b4c6f5b20ed018aa352' ? 340 :
    rows === '5600f4e91ad5ed1665fdb42f175bac3c09f45b8abd476f58d2c722a86243d159' ? 339 :
    rows === 'd1d60eccaf998aee940392e1fbf0dd2214097584c2c603558060db5d3d0e448c' ? 338 :
    rows === '8b00bce5698d50455100a3ac7b2c08aacd7280b9c021b835a3f10ac7ce0a4a52' ? 337 :
    rows === '62b5dacbedd7765d1f6302a0ac0c657003afb1961d4758ca372869429337da92' ? 336 :
    rows === 'a54c01bac7bd0eb9c70a6dd831924d6e6080a6180a7a4ce9299af63eca2009bb' ? 331 :
    rows === '79e6abf01ddf14b39da37820588c04774b3a315a548d98027de335f4ab04f868' ? 330 :
    rows === 'ec7846e8743f14215210e4fef644ee047f4e2bd04a7378e71ed0387a836385c5' ? 328 :
    rows === 'a5b1d33d861b73ff5263851aa82a182dc33aba97e277eb71fa4b83232530edbf' ? 323 :
    rows === '18463079d8277602ba6db4197e1271552177048b4a3406624370adfc127799e9' ? 317 :
    rows === 'c16e5f6ee3e2e6a493f5d49f6cd3c3a156df239eb9bcbeff976ae11fa15e3fbf' ? 242 : null
  if (!batch) throw Error('ASSEMBLY_LEDGER')
  const [file, expected] = originalBuild(batch)
  const bytes = fs.readFileSync(new URL(file, import.meta.url))
  if (sha256(bytes) !== expected) throw Error('ASSEMBLY')
  const { plan } = JSON.parse(bytes)
  if (plan.contract.rows.sha256 !== rows || plan.contract.rows.bytes !== ledger.length) throw Error('ASSEMBLY_LEDGER')
  return { batch, plan }
}

// Check the independent expectations before sending any account IDs to a local listener.
export function originalTarget(pins, loaded, batch = 185) {
  const plan = verifiedBuild(pins, ...originalBuild(batch))
  if (!plan || loaded?.ledger !== pins.ledger || loaded?.backend !== pins.backend ||
      !knownTransition(pins.alipay) || pins.alipay.ledgerDigest === pins.ledger ||
      !known(pins.tonghuashun) || continuityPins(pins).length ||
      pins.alipay.reviewId === pins.tonghuashun.reviewId ||
      pins.alipay.operationId === pins.tonghuashun.operationId) return null
  return plan
}

// Scope approved for the original workflows: never substitute an issuance for an analysis.
export function inspectOriginalHistory(pins, record, batch = 185) {
  const links = verifiedLinks(pins, record, ...originalBuild(batch))
  if (links.matched && pins.alipay.sessionType !== TRANSITION_SESSION)
    return { scope:'linked-history-only', matched:false, gaps:['alipay:ORIGINAL_TRANSITION_REQUIRED'] }
  return history(links, pins, record)
}

export function inspectOriginalReceipts(pins, record, batch = 185) {
  return checkReceipts(inspectOriginalHistory(pins, record, batch), pins, record)
}

function verifiedBuild(pins, receipt, digest) {
  try {
    const bytes = fs.readFileSync(new URL(receipt, import.meta.url))
    if (sha256(bytes) !== digest) return null
    const { plan } = JSON.parse(bytes.toString('utf8'))
    return pins?.ledger === plan.contract.rows.sha256 && pins?.backend === plan.C.digest ? plan : null
  } catch {
    return null
  }
}

function verifiedLinks(pins, record, receipt, digest) {
  return verifiedBuild(pins, receipt, digest) ? inspectOperations(pins, record) : { matched:false, gaps:['BUILD'] }
}

function brokerReconciliation(pin, req, request, boundary) {
  const bundle = request?.bundle
  if (request?.required !== true || request.mode !== 'single_confirmation' || request.expiresInSeconds !== 900 ||
      bundle?.schemaVersion !== 'fams.volatility-single-confirmation.v1' ||
      bundle.userId !== pin.userId || bundle.sessionType !== pin.sessionType ||
      !isDeepStrictEqual(bundle.executionBoundary, boundary) ||
      sha256(JSON.stringify(bundle)) !== request.checkHash) return

  const {confirmedBy, confirmedAt} = req.confirmation
  const expected = {singleConfirmation:{confirmedBy:confirmedBy.trim(), confirmedAt}, persist:false}
  const roles = ['holdings', 'trades', 'ordinaryOrders', 'conditionalOrders']
  if (!Array.isArray(bundle.captures) || bundle.captures.length !== roles.length) return
  // The service resolves omitted IDs once, then pins those captures in the queued operation.
  for (const [i, role] of roles.entries()) {
    const selected = bundle.captures[i], key = role + 'CaptureId'
    if (selected?.role !== role || (req[key] != null && req[key] !== selected.captureId)) return
    if (selected.captureId === null) {
      if (role === 'holdings' || selected.capture !== null) return
    } else {
      if (!id(selected.captureId) || selected.capture?.id !== selected.captureId) return
      expected[key] = selected.captureId
    }
  }
  for (const flag of ['newTrades', 'ordinaryOrders', 'conditionalOrders']) {
    const key = 'zero' + flag[0].toUpperCase() + flag.slice(1) + 'Confirmed'
    if (bundle.zeroConfirmations?.[flag] !== (req[key] === true)) return
    expected[key] = req[key] === true
  }
  return expected
}

// Passive transport proof only: neither submit a request nor infer freshness,
// uniqueness of stored effects or new-plan eligibility from a pair of replies.
function checkRunReceipt(pin, group, response, reused) {
  const transition = pin.sessionType === TRANSITION_SESSION
  const broker = pin.account === 'tonghuashun'
  const path = transition ? '/api/v1/positions/allocation-plan/default/review'
    : broker ? '/api/v1/daily-reviews/run' : '/api/v1/daily-reviews/alipay-one-click/run'
  if (response?.method !== 'POST' || response.path !== path || response.status !== 200 ||
      response.redirected !== false || typeof response.contentType !== 'string' ||
      response.contentType.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      typeof response.body !== 'string') return 'RUN_RESPONSE'
  if (!digest(pin.requestSha256) || typeof response.requestBody !== 'string' ||
      sha256(response.requestBody) !== pin.requestSha256) return 'RUN_REQUEST'
  const req = JSON.parse(response.requestBody), body = JSON.parse(response.body)
  if (!isRecord(req) || !isRecord(body) || body.reused !== reused) return 'RUN_REUSE'
  const operation = JSON.parse(group.detail.body).operation
  const task = JSON.parse(group.operation.body)
  for (const row of [task, operation]) {
    if (row.leaseOwner !== null || row.leaseToken !== null || row.leaseExpiresAt !== null) return 'RUN_LEASE'
  }
  const input = JSON.parse(operation.inputJson)
  if (transition) {
    if (req.analysisOnly !== true || req.unchanged !== true || req.portfolioId !== input.portfolioId ||
        !digest(req.portfolioSha256) || ('ledgerId' in req) === ('reuseFromOperationId' in req) ||
        ('ledgerId' in req ? req.ledgerId !== input.ledgerId || !digest(req.ledgerSha256)
          : !id(req.reuseFromOperationId) || req.reuseFromOperationId.toLowerCase() === 'latest' ||
            req.reuseFromOperationId === pin.operationId) ||
        body.operationId !== pin.operationId || body.reviewId !== pin.reviewId) return 'TRANSITION_RECEIPT'
    return
  }
  if ((req.userId ?? 'default') !== pin.userId || (req.sessionType ?? 'manual') !== pin.sessionType ||
      typeof req.idempotencyKey !== 'string' || !req.idempotencyKey.trim() ||
      req.idempotencyKey !== operation.idempotencyKey) return 'RUN_BINDING'
  if (!broker) {
    const { review, operation: op } = body
    if (body.started !== true || req.portfolioChangedSinceLastCapture !== false ||
        op?.id !== pin.operationId || op.userId !== pin.userId || op.idempotencyKey !== req.idempotencyKey ||
        review?.id !== pin.reviewId || review.operationId !== op.id ||
        review.userId !== pin.userId || review.sessionType !== pin.sessionType ||
        op.status !== 'completed' || review.status !== 'completed') return 'ADVICE_RECEIPT'
    return
  }
  const confirmation = req.confirmation
  const boundary = body.executionBoundary
  if (req.brokerWorkflow === false || body.kind !== 'workflow_run' ||
      body.schemaVersion !== 'fams.volatility-workflow.v1' ||
      !['queued','running','completed'].includes(body.status) ||
      ![body.id, body.operationId, body.operation_id].every(v => v === pin.operationId) ||
      body.reviewId !== pin.reviewId || body.idempotencyKey !== req.idempotencyKey ||
      body.preflight?.singleConfirmationAccepted !== true ||
      confirmation?.confirmed !== true || confirmation.acknowledgedDraftOnly !== true ||
      !digest(confirmation.checkHash) || confirmation.checkHash !== body.preflight.confirmationRequest?.checkHash ||
      typeof confirmation.confirmedBy !== 'string' || !confirmation.confirmedBy.trim() ||
      typeof confirmation.confirmedAt !== 'string' || !Number.isFinite(Date.parse(confirmation.confirmedAt)))
    return 'BROKER_RECEIPT'
  const accepted = { confirmedBy:confirmation.confirmedBy.trim(), confirmedAt:confirmation.confirmedAt,
    checkHash:confirmation.checkHash }
  const reconciliation = brokerReconciliation(pin, req, body.preflight.confirmationRequest, boundary)
  if (!reconciliation) return 'BROKER_BUNDLE'
  for (const saved of [input, task.input]) {
    const ctx = saved.oneClickContext
    if (ctx?.volatilityWorkflowSchemaVersion !== body.schemaVersion || ctx.singleConfirmationMode !== true ||
        ctx.hostVisionOnly !== true || !isDeepStrictEqual(ctx.singleConfirmation, accepted)) return 'BROKER_CONFIRMATION'
    if (!isDeepStrictEqual(ctx.executionBoundary, boundary)) return 'BROKER_BOUNDARY'
    if (!isDeepStrictEqual(saved.brokerReconciliationInput, reconciliation)) return 'BROKER_RECONCILIATION'
  }
  if (boundary?.mode !== 'monitor_and_draft_only' || boundary.planDraftOnly !== true ||
      boundary.userMustExecuteInBroker !== true || boundary.formalTradingUnlocked !== false ||
      boundary.autoTradeUnlocked !== false || boundary.canCreateOrder !== false ||
      boundary.orderCreateAllowed !== false || boundary.brokerConnectionAvailable !== false) return 'BROKER_BOUNDARY'
}

export function inspectChannelReceipts(pins, record) {
  return checkReceipts(channelLinks(pins, record), pins, record)
}

export function inspectSleeveReceipts(pins, record) {
  return checkReceipts(sleeveLinks(pins, record), pins, record)
}

function checkReceipts({ gaps }, pins, record) {
  const scope = 'first-and-repeat-receipts-only'
  if (!gaps.length) {
    for (const channel of channels) {
      for (const slot of ['first', 'repeat']) {
        try {
          const group = record[channel]
          const error = checkRunReceipt(pins[channel], group, group[slot], slot === 'repeat')
          if (error) gaps.push(channel + ':' + slot + ':' + error)
        } catch {
          gaps.push(channel + ':' + slot + ':INVALID_RECEIPT')
        }
      }
    }
  }
  return { scope, matched: !gaps.length, gaps }
}

// Compare displayed amounts at the source precision; don't round away a difference.
function displayed(value, scale = 100) {
  const units = Math.round(value * scale)
  return Number.isSafeInteger(units) && units / scale === value ? units : NaN
}

function holdingsAgree(account, seen, prior, header, rows) {
  const ap = account === 'alipay'
  const facts = prior[account]
  const cash = displayed(header.availableCash)
  const investments = displayed(ap ? header.investmentMarketValue : header.stockMarketValue)
  if (!prior.both || prior.both.noNewTrades !== true || prior.both.noPendingTrades !== true ||
      prior.both.noNewExternalDepositsOrWithdrawals !== true || seen.currency !== 'CNY' ||
      !nonNegInt(cash) || !nonNegInt(investments) || !posInt(seen.totalCents) ||
      displayed(header.totalAssets) !== seen.totalCents || cash + investments !== seen.totalCents ||
      displayed(header.dayPnl) !== (ap ? seen.headerDayChangeCents : seen.todayPnlCents)) return false
  if (ap) {
    // The summary and the cash product can use different daily P&L periods.
    if (seen.quantityBasis !== 'amount_only_no_total_fund_units' || facts.fundUnitsShown !== false ||
        seen.rows[0][0] !== '余额宝' || seen.rows[0][1] !== cash || seen.headerTodayNetFlowCents !== 0) return false
  } else if (seen.availableCashCents !== cash || displayed(header.cashBalance) !== cash ||
      displayed(header.withdrawableCash) !== cash || seen.stockMarketValueCents !== investments ||
      facts.ordinaryOrders !== 0 || facts.conditionalOrders !== 0 || facts.doNotBook !== true ||
      facts.origin !== null || seen.originOfCashChange !== null || facts.differenceAcceptedForReconciliation !== true ||
      !Number.isSafeInteger(facts.cashChangeCents) || facts.cashChangeCents !== seen.cashChangeVsPriorCents ||
      !nonNegInt(facts.cashDifferenceToleranceCentsInclusive) ||
      Math.abs(facts.cashChangeCents) > facts.cashDifferenceToleranceCentsInclusive) return false

  const symbols = new Set(), names = new Set()
  let sum = 0
  for (const [index, { fields: p }] of rows.entries()) {
    const value = displayed(p.marketValue), daily = displayed(p.dayPnl)
    if (!nonNegInt(value) || !Number.isSafeInteger(daily) || typeof p.symbol !== 'string' ||
        !/^\d{6}$/.test(p.symbol) || symbols.has(p.symbol)) return false
    symbols.add(p.symbol)
    sum += value
    if (ap) {
      if (typeof p.name !== 'string' || !p.name.trim() || names.has(p.name) ||
          !isDeepStrictEqual(seen.rows[index + 1], [p.name, value, daily]) ||
          displayed(p.holdingPnl) !== facts.holdingPnlCentsByName[p.name]) return false
      names.add(p.name)
    } else {
      const quote = displayed(p.currentPrice, 1000)
      if (!posInt(p.quantity) || !nonNegInt(p.availableQuantity) || !nonNegInt(p.frozenQuantity) ||
          p.availableQuantity + p.frozenQuantity > p.quantity || !posInt(quote) ||
          !Number.isSafeInteger(quote * p.quantity) || quote * p.quantity !== value * 10 ||
          displayed(p.avgCost, 1000) !== facts.displayedCostsMilliCNYByCode[p.symbol] ||
          !isDeepStrictEqual(seen.rows[index], [p.symbol, p.quantity, p.availableQuantity,
            p.frozenQuantity, quote, value, daily])) return false
    }
  }
  return sum === investments
}

// A standing declaration pins a dated validation sample, never a current run receipt.
export function inspectValidationInputs(pins, record) {
  const result = (gap, day) => ({
    matched: !gap, scope: 'isolated_holdings_only', observationDay: day ?? null,
    currentReview: false, planAuthority: false, allowWrites: false, gaps: gap ? [gap] : [],
  })
  if (pins?.use !== 'r6_validation' || pins.active !== true || pins.conflictFree !== true ||
      !digest(pins.currentDeclarationSha256)) return result('INACTIVE')
  const files = record?.files
  const name = 'clarification-2.json'
  const source = ['observation.json', 'clarification-1.json', 'preview-input.json']
  if (!isRecord(files) || !isDeepStrictEqual(Object.keys(files).sort(), [name, ...source].sort()) ||
      !Object.values(files).every(s => typeof s === 'string') ||
      sha256(files[name]) !== pins.currentDeclarationSha256) return result('DECLARATION')
  try {
    const d = JSON.parse(files[name])
    if (d.kind !== 'user_validation_evidence_continuity' || d.version !== 1 ||
        d.scope !== 'FAMS_M3_R6_isolated_validation_only' || d.source !== 'current_user_message' ||
        d.holdingsUnchanged !== true || d.unchangedObservationIncludes !== 'quantities_only_where_evidenced' ||
        d.valuation !== 'as_observed_not_current_price' || d.tonghuashunCaptureClock !== null ||
        !isDeepStrictEqual(d.expiresOn, ['superseding_submission', 'user_change_or_revocation',
          'end_of_validation', 'contradictory_facts']) ||
        !['alipayUnitsInferred','rollForwardCaptureTime','renewOrderOrConsentWindow',
          'productionWrite','issuePlanPermission','trade'].every(k => d[k] === false)) return result('SCOPE')
    const hashes = Object.fromEntries(source.map(k => [k, sha256(files[k])]))
    if (!isDeepStrictEqual(d.artifacts, hashes)) return result('SOURCE')
    const [observation, prior, inputs] = source.map(k => JSON.parse(files[k]))
    const day = observation.providedDateCST
    if (day !== d.approvedEvidenceDayCST || !canonicalUtc(day + 'T00:00:00.000Z') ||
        prior.parentSha256 !== hashes['observation.json'] || !Array.isArray(inputs) ||
        inputs.length !== channels.length) return result('SOURCE')
    for (const account of channels) {
      const seen = observation[account], image = record.images?.[account]
      if (typeof image !== 'string' || !image) return result('IMAGE')
      const bytes = Buffer.from(image, 'base64')
      if (bytes.toString('base64') !== image || sha256(bytes) !== seen.sha256) return result('IMAGE')
      const group = inputs.find(g => g.accountSource === account)
      const ap = account === 'alipay'
      if (!group || !Array.isArray(seen.rows) || !seen.rows.every(Array.isArray) ||
          group.sourceSha256 !== seen.sha256 || group.reportedDateCST !== day ||
          group.imageClock !== seen.visibleTime || group.imageCalendarDate !== null ||
          (ap ? !/^([01]\d|2[0-3]):[0-5]\d$/.test(group.imageClock) : group.imageClock !== null) ||
          group.extraction.documentType !== (ap ? 'fund_portfolio' : 'holding')) return result('PROVENANCE')
      const [summary, ...rows] = group.extraction.rows
      if (summary.rowType !== 'account_summary' || summary.fields.accountId !== account ||
          rows.length !== (ap ? seen.rows.length - 1 : seen.rows.length) || !rows.length ||
          rows.some(r => r.rowType !== 'holding' || r.fields.accountId !== account ||
            (ap && (r.fields.valueBasis !== 'market_value_total' || r.fields.quantity != null)))) return result('ROWS')
      if (!holdingsAgree(account, seen, prior, summary.fields, rows)) return result('HOLDINGS')
    }
    return result(null, day)
  } catch {
    return result('INVALID_INPUTS')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2]
  const verify = mode === '--linked-history' ? inspectLinkedHistory
    : mode === '--validation-inputs' ? inspectValidationInputs
    : mode === '--channel-history' ? inspectChannelHistory
    : mode === '--channel-receipts' ? inspectChannelReceipts
    : mode === '--sleeves-history' ? inspectSleeveHistory
    : mode === '--sleeves-receipts' ? inspectSleeveReceipts
    : mode === '--original-history' ? inspectOriginalHistory
    : mode === '--original-receipts' ? inspectOriginalReceipts
    : mode === '--transition-history' ? (pins, record) => inspectOriginalHistory(pins, record, 242)
    : mode === '--transition-receipts' ? (pins, record) => inspectOriginalReceipts(pins, record, 242)
    : mode === '--operations' ? inspectOperations : mode === '--continuity' ? inspectContinuity : inspect
  const index = verify === inspect ? 2 : 3
  try {
    if (process.argv.length !== index + 1 || process.stdin.isTTY || process.argv[index].startsWith('--')) throw Error()
    const path = process.argv[index]
    if (!fs.lstatSync(path).isFile() || fs.statSync(path).size > 16384) throw Error()
    const pins = JSON.parse(fs.readFileSync(path, 'utf8'))
    let size = 0
    const chunks = []
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > 32 * 1024 * 1024) throw Error()
      chunks.push(chunk)
    }
    const record = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const result = verify(pins, record)
    console.log(JSON.stringify(result))
    if (!result.matched) process.exitCode = 1
  } catch {
    console.error('Invalid input. Usage: node readback.mjs [--validation-inputs|--continuity|--operations|--linked-history|--channel-history|--channel-receipts|--sleeves-history|--sleeves-receipts|--original-history|--original-receipts|--transition-history|--transition-receipts] PINS.json < RESPONSES.json')
    process.exitCode = 2
  }
}
