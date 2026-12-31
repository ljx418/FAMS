// Maintenance evidence only. The caller independently pins the build and the
// archived public reportJson bytes, never a digest learned from this response.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { inspect } from './readback.mjs'

const transition = 'alipay_transition_analysis'
const schema = 'fams.daily-portfolio-review.v3'
const volatility = 'fams.volatility-workflow.v1'
const locked = { planDraftOnly:true, formalTradingUnlocked:false, autoTradeUnlocked:false,
  canCreateOrder:false, orderCreateAllowed:false }
const id = s => typeof s === 'string' && /^[A-Za-z0-9][\w.-]{0,127}$/.test(s) && s.toLowerCase() !== 'latest'
const utc = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s

const limits = { ...locked, executionEligible:false, actionableOrders:[], tradeDrafts:[] }
function noGrant(value) {
  return [value, value?.executionBoundary].every(v => v == null ||
    (typeof v === 'object' && !Array.isArray(v) &&
      Object.entries(limits).every(([key, expected]) => !(key in v) || same(v[key], expected))))
}

// One public fingerprint, no individual identifiers, inputs or account values.
// Bind the independently retained pair before any request to a live listener.
export function originalArchive(pins) {
  const a = pins?.alipay, b = pins?.tonghuashun
  const fields = [a?.reviewId,a?.operationId,a?.reportSha256,a?.ledgerDigest,
    b?.reviewId,b?.operationId,b?.reportSha256]
  return fields.every(v => typeof v === 'string') &&
    createHash('sha256').update(JSON.stringify(['fams.archived-review-pair.v1', ...fields])).digest('hex') ===
      '38d284790548b0a67ada5b5c5013146bef964648d10480caaa20a5d56edd6054'
}

function brokerInput(input) {
  const ctx = input?.oneClickContext
  return input?.sessionType === 'manual' && input.brokerWorkflow === true &&
    ctx?.volatilityWorkflowSchemaVersion === volatility && ctx.currentAdvice == null &&
    !('currentAdviceIdentity' in input) && !('currentAdviceRequestHash' in input) &&
    noGrant(input) && noGrant(ctx)
}

// inspectOperations short-circuits on CHANNEL. Check both real operation routes
// here without manufacturing a clean report or changing either archived label.
function operation(pin, group, detail, retained) {
  const r = group.operation, embedded = detail.operation
  if (r?.method !== 'GET' || r.path !== '/api/v1/operations/' + pin.operationId + '?userId=default' ||
      r.redirected !== false || r.status !== 200 || typeof r.body !== 'string' ||
      r.contentType?.split(';')[0].trim().toLowerCase() !== 'application/json') return false
  const task = JSON.parse(r.body)
  const type = pin.account === 'alipay' ? transition : 'daily_portfolio_review'
  if (task.id !== pin.operationId || task.operationId !== pin.operationId || task.operation_id !== pin.operationId ||
      task.userId !== pin.userId || task.type !== type || embedded.type !== type ||
      task.status !== 'completed' || (retained
        ? 'lifecycleStatus' in task || 'terminal' in task
        : task.lifecycleStatus !== 'completed' || task.terminal !== true) ||
      task.cancelRequested !== false || embedded.cancelRequested !== false ||
      task.progressPct !== 100 || embedded.progressPct !== 100 || task.resultAvailability !== 'available' ||
      !['completed','core_result_available_enrichment_failed'].includes(task.outcomeCategory) ||
      !utc(task.completedAt) || task.completedAt !== embedded.completedAt ||
      typeof embedded.inputJson !== 'string' || typeof embedded.resultJson !== 'string' ||
      !noGrant(task) || !noGrant(embedded)) return false
  const input = JSON.parse(embedded.inputJson), result = JSON.parse(embedded.resultJson)
  if (type === transition) {
    const { portfolioId, ledgerId } = input
    return id(portfolioId) && id(ledgerId) && portfolioId !== ledgerId &&
      same(input, { portfolioId, ledgerId }) && same(task.input, input) && same(task.result, result) &&
      same(result, { reviewId:pin.reviewId, analysisOnly:true, executionEligible:false })
  }
  // The public embedded operation can have redacted amounts, unlike the task.
  return [task.input, input].every(brokerInput) &&
    [task.result, result].every(row => row?.reviewId === pin.reviewId && row.status === 'completed' &&
      !('analysisOnly' in row) && noGrant(row))
}

function legacyReport(pin, d) {
  if (createHash('sha256').update(d.reportJson, 'utf8').digest('hex') !== pin.reportSha256 ||
      !same(d.report, JSON.parse(d.reportJson))) return 'REPORT_ARCHIVE'
  const report = d.report, summary = report.decisionSummary?.portfolioActionSummary, flow = report.oneClickWorkflow
  if (report.reviewId !== pin.reviewId || report.sessionType !== 'manual' || report.schemaVersion !== schema ||
      ('userId' in report && report.userId !== pin.userId) ||
      ('operationId' in report && report.operationId !== pin.operationId) ||
      (flow?.volatilityWorkflowSchemaVersion != null && flow.volatilityWorkflowSchemaVersion !== volatility) ||
      flow?.currentAdvice != null ||
      report.precisionRedacted !== true || report.amountDisclosure !== 'withheld_non_transaction_grade' ||
      'volatilityAudit' in report || 'volatilityAudit' in d || 'channel' in report || 'accountId' in report ||
      'oneClickChannel' in (report.decisionSummary || {}) || 'portfolioActionSummary' in d || 'portfolioActionSummary' in report ||
      summary?.account !== 'alipay' || summary.allocation != null ||
      (summary.recentLedger != null && !same(summary.recentLedger, [])))
    return 'NOT_LEGACY_CONFLICT'
  if (!same(report.executionBoundary, locked) || !same(report.manualOrderDrafts?.actionableOrders, []) ||
      ![d, report, report.manualOrderDrafts, report.decisionSummary, summary, flow].every(noGrant))
    return 'EXECUTION_SURFACE'
}

const graph = {
  trigger:[], positions:['trigger'], quotes:['positions'], indicators:['quotes'], fundamentals:['positions'],
  strategy:['indicators','fundamentals'], attention:['strategy'], grid:['positions','quotes','indicators','strategy'],
  history:['strategy','grid'], boundary:['strategy','attention','grid','history'],
}
const edges = Object.entries(graph).flatMap(([target, deps]) =>
  deps.map(source => ({ id:source + '->' + target, source, target })))

function workflow(pin, d, w) {
  if (w.schemaVersion !== 'fams.daily-review-audit-workflow.v2' || 'flow' in w || 'workflow' in w ||
      'decision' in w || !utc(d.generatedAt) || w.reviewGeneratedAt !== d.generatedAt ||
      !same(w.executionBoundary, locked) || !noGrant(w) || !Array.isArray(w.nodes) ||
      !same(w.nodes.map(n => n.id), Object.keys(graph)) || !same(w.edges, edges) ||
      !w.nodes.every((n, i) => n.sequence === i + 1 && same(n.dependsOn, graph[n.id]) && noGrant(n))) return false
  const trigger = w.nodes[0], guard = w.nodes.at(-1)
  return trigger.status === 'complete' && same(trigger.blockerCodes, []) &&
    same(trigger.evidenceRefs, ['daily-review:' + pin.reviewId, 'operation:' + pin.operationId]) &&
    guard.status === 'locked' && same(guard.evidenceRefs, ['executionBoundary']) &&
    same(guard.blockerCodes, ['formal_trading_locked','auto_trade_locked']) &&
    same(guard.outputs, Object.keys(locked).slice(1).map(label => ({ label, value:'false' })))
}

function html(pin, body) {
  const contract = pin.sessionType === transition ? 'fams.alipay-transition-analysis.v1' : schema
  if (!body.startsWith('<!doctype html>') || body.split('<header').length !== 2 ||
      body.split('</header>').length !== 2 || body.includes('<!--')) return false
  const header = body.slice(body.indexOf('<header'), body.indexOf('</header>'))
  return header.startsWith('<header class="hero"><span class="pill">FAMS · 手动复盘</span>') &&
    header.endsWith('<div class="meta">复盘ID ' + pin.reviewId + ' · 数据契约 ' + contract + '</div>') &&
    body.includes('<h3>执行权限</h3><p>只读、提醒和拟单；正式及自动交易均未解锁。</p>') &&
    body.endsWith('</main></body></html>') && !/<script\b|javascript:/i.test(body)
}

export function inspectLegacyHistory(pins, record) {
  return archived(pins, record, false)
}

// Only the N and R distributions have the old 10-node generic transition view.
// Never use this as a retry when the candidate's 3-node view fails validation.
export function inspectRetainedHistory(pins, record) {
  const compatible = pins?.backend === '8df846d95c92cafd9970e64b217a947f4da00ff87f2ea7409b0c7528abed877e' &&
    (pins?.ledger === '18463079d8277602ba6db4197e1271552177048b4a3406624370adfc127799e9' ||
     pins?.ledger === 'a5b1d33d861b73ff5263851aa82a182dc33aba97e277eb71fa4b83232530edbf' ||
     pins?.ledger === 'ec7846e8743f14215210e4fef644ee047f4e2bd04a7378e71ed0387a836385c5' ||
     pins?.ledger === '79e6abf01ddf14b39da37820588c04774b3a315a548d98027de335f4ab04f868' ||
     pins?.ledger === 'a54c01bac7bd0eb9c70a6dd831924d6e6080a6180a7a4ce9299af63eca2009bb' ||
     pins?.ledger === '62b5dacbedd7765d1f6302a0ac0c657003afb1961d4758ca372869429337da92' ||
     pins?.ledger === '8b00bce5698d50455100a3ac7b2c08aacd7280b9c021b835a3f10ac7ce0a4a52' ||
     pins?.ledger === 'd1d60eccaf998aee940392e1fbf0dd2214097584c2c603558060db5d3d0e448c' ||
     pins?.ledger === '5600f4e91ad5ed1665fdb42f175bac3c09f45b8abd476f58d2c722a86243d159' ||
     pins?.ledger === '6ce190918a4f9b929fdb68d13086a589a6df525b27448b4c6f5b20ed018aa352')
  if (!compatible && !['396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c',
    'fbf9081f25d8a15a482e25a6c634e591225b345c1da4762be6a2fdb3402f39b5'].includes(pins?.backend))
    return 'RETAINED_BUILD'
  return archived(pins, record, true)
}

function archived(pins, record, retained) {
  try {
    const pin = pins?.tonghuashun
    if (pins?.alipay?.sessionType !== transition || pin?.sessionType !== 'manual' ||
        pin.legacyScope !== 'archived-channel-conflict-only' || 'continuity' in pin ||
        typeof pin.reportSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(pin.reportSha256)) return 'EXPECTATION'
    // Includes build equality, both original triplets and the strict transition.
    const expected = retained ? ['alipay:FLOW_NODES','alipay:FLOW_EDGES','alipay:HTML_TEMPLATE'] : []
    if (!same(inspect(pins, record).gaps, [...expected, 'tonghuashun:CHANNEL'])) return 'PROJECTION'
    if (retained) {
      const a = record.alipay
      if (!workflow(pins.alipay, JSON.parse(a.detail.body), JSON.parse(a.workflow.body)) ||
          !html(pins.alipay, a.reportHtml.body)) return 'RETAINED_VIEW'
    }
    const group = record.tonghuashun, detail = JSON.parse(group.detail.body)
    if (!operation(pins.alipay, record.alipay, JSON.parse(record.alipay.detail.body), retained)) return 'ALIPAY_OPERATION'
    if (!operation(pin, group, detail, retained)) return 'BROKER_OPERATION'
    const error = legacyReport(pin, detail)
    if (error) return error
    if (!workflow(pin, detail, JSON.parse(group.workflow.body))) return 'WORKFLOW'
    if (!html(pin, group.reportHtml.body)) return 'HTML'
    return retained ? 'RETAINED_VIEWS_READ_ONLY' : 'LEGACY_CHANNEL_CONFLICT_READ_ONLY'
  } catch {
    return 'INVALID_PAYLOAD'
  }
}
