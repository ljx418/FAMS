import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { inspectLegacyHistory } from './legacy-history.mjs'
import { inspectOperations } from './readback.mjs'

const sha = value => createHash('sha256').update(value).digest('hex')
const iso = '2026-01-01T00:00:00.000Z', stage = 'S1_CONSERVATIVE_REBUILD'
const transition = 'alipay_transition_analysis', ledgerDigest = sha('private-ledger-fixture')
const locked = { planDraftOnly:true, formalTradingUnlocked:false, autoTradeUnlocked:false,
  canCreateOrder:false, orderCreateAllowed:false }
const pair = (label, value) => ({ label, value })
const conflict = 'LEGACY_CHANNEL_CONFLICT_READ_ONLY'

function group(account) {
  const ap = account === 'alipay', userId = 'default', sessionType = ap ? transition : 'manual'
  const reviewId = 'fake-r-' + account, operationId = 'fake-o-' + account
  const type = ap ? transition : 'daily_portfolio_review'
  const input = ap ? { portfolioId:'fake-portfolio', ledgerId:'fake-ledger' } :
    { sessionType, brokerWorkflow:true, oneClickContext:{ volatilityWorkflowSchemaVersion:'fams.volatility-workflow.v1' } }
  const result = ap ? { reviewId, analysisOnly:true, executionEligible:false } : { reviewId, status:'completed' }
  const op = { id:operationId, userId, type, status:'completed', progressPct:100, cancelRequested:false, completedAt:iso }
  const task = { ...op, operationId, operation_id:operationId, lifecycleStatus:'completed', terminal:true,
    resultAvailability:'available', outcomeCategory:'completed', input, result }
  const base = { reviewId, manualOrderDrafts:{ actionableOrders:[] } }
  const report = ap ? {
    ...base, schemaVersion:'fams.alipay-transition-analysis.v1', status:'completed', priorPlanRole:'history_only',
    executionEligible:false, orderCreateAllowed:false, assets:[],
    evidence:{ source:'existing_alipay_transition_v1', status:'existing_evidence_checked', ledgerDigest,
      stageId:stage, executionEligible:false, orderCreateAllowed:false },
    allocation:{ plan:{ implementationTarget:{ stageId:stage },
      priceAwareExecutionPolicy:{ portfolioDrawdownGate:{ state:'frozen', multiplier:0 } } } },
  } : {
    ...base, schemaVersion:'fams.daily-portfolio-review.v3', sessionType, generatedAt:iso, completedAt:iso,
    precisionRedacted:true, amountDisclosure:'withheld_non_transaction_grade', executionBoundary:locked,
    oneClickWorkflow:input.oneClickContext,
    decisionSummary:{ portfolioActionSummary:{ account:'alipay', allocation:null, recentLedger:null, tradeDrafts:[] } },
  }
  const reportJson = JSON.stringify(report)
  const pin = { account, userId, sessionType, reviewId, operationId, reportSha256:sha(reportJson),
    ...(ap ? { stageId:stage, ledgerDigest } : { legacyScope:'archived-channel-conflict-only' }) }
  const detail = { id:reviewId, userId, sessionType, operationId, status:'completed', generatedAt:iso,
    operation:{ ...op, inputJson:JSON.stringify(input), resultJson:JSON.stringify(result) }, report, reportJson }
  const reviewRef = 'daily-review:' + reviewId
  const trigger = { id:'trigger', dependsOn:[], status:'complete', blockerCodes:[],
    evidenceRefs:[reviewRef,'operation:' + operationId], outputs:[pair(ap ? '复盘状态' : '运行状态','completed')] }
  const risk = '新增风险仓位冻结，倍率 0'
  const nodes = (ap ? [
    trigger,
    { id:'strategy', dependsOn:['trigger'], status:'locked', evidenceRefs:[reviewRef], blockerCodes:['RISK_FROZEN'],
      inputs:[pair('阶段',stage)], outputs:[pair('风险',risk)] },
    { id:'boundary', dependsOn:['strategy'], status:'locked', evidenceRefs:[reviewRef],
      blockerCodes:['REVIEW_NOT_RELEASED'], inputs:[], outputs:[pair('执行','只读，不可创建或提交订单')] },
  ] : [
    trigger, { id:'positions', dependsOn:['trigger'] }, { id:'quotes', dependsOn:['positions'] },
    { id:'indicators', dependsOn:['quotes'] }, { id:'fundamentals', dependsOn:['positions'] },
    { id:'strategy', dependsOn:['indicators','fundamentals'] }, { id:'attention', dependsOn:['strategy'] },
    { id:'grid', dependsOn:['positions','quotes','indicators','strategy'] },
    { id:'history', dependsOn:['strategy','grid'] },
    { id:'boundary', dependsOn:['strategy','attention','grid','history'], status:'locked',
      evidenceRefs:['executionBoundary'], blockerCodes:['formal_trading_locked','auto_trade_locked'],
      outputs:['formalTradingUnlocked','autoTradeUnlocked','canCreateOrder','orderCreateAllowed'].map(k => pair(k,'false')) },
  ]).map((node, i) => ({ ...node, sequence:i + 1 }))
  const edges = nodes.flatMap(({ id:target, dependsOn }) =>
    dependsOn.map(source => ({ id:source + '->' + target, source, target })))
  const workflow = { schemaVersion:'fams.daily-review-audit-workflow.v2', reviewId, reviewStatus:'completed',
    sessionType, reviewGeneratedAt:iso, generatedAt:'2026-01-02T00:00:00.000Z', executionBoundary:locked, nodes, edges }
  const html = ap ? `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>支付宝过渡复盘</title>
<style>body{max-width:42rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.65 system-ui;color:#222}
h1{font-size:1.5rem}dt{color:#535b60}dd{margin:0 0 1rem;overflow-wrap:anywhere}strong{color:#903809}</style>
</head><body><main><h1>支付宝过渡复盘</h1>
<p><strong>${risk}</strong></p>
<dl><dt>存档阶段</dt><dd>${stage}</dd>
<dt>复盘编号</dt><dd>${reviewId}</dd>
<dt>生成时间（UTC）</dt><dd>${iso}</dd></dl>
<p>只读历史分析，不提供交易资格，不可创建或提交订单。</p></main></body></html>` :
    `<!doctype html><html><body><main class="shell"><header class="hero"><span class="pill">FAMS · 手动复盘</span><h1>持仓复盘</h1><div class="meta">复盘ID ${reviewId} · 数据契约 ${report.schemaVersion}</div></header>
<section><h3>执行权限</h3><p>只读、提醒和拟单；正式及自动交易均未解锁。</p></section></main></body></html>`
  const root = '/api/v1/daily-reviews/' + reviewId
  const get = (url, body) => ({ method:'GET', path:url + '?userId=default', status:200, redirected:false,
    contentType:typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json',
    body:typeof body === 'string' ? body : JSON.stringify(body) })
  return { pin, data:{ detail:get(root, detail), workflow:get(root + '/workflow', workflow),
    reportHtml:get(root + '/report.html', html), operation:get('/api/v1/operations/' + operationId, task) } }
}

function sample() {
  const a = group('alipay'), b = group('tonghuashun'), build = { ledger:sha('ledger'), backend:sha('backend') }
  return { pins:{ ...build, alipay:a.pin, tonghuashun:b.pin }, record:{ ...build, alipay:a.data, tonghuashun:b.data } }
}

function change(response, mutate) {
  const value = JSON.parse(response.body)
  mutate(value)
  response.body = JSON.stringify(value)
}

function reject(mutations) {
  for (const mutate of mutations) {
    const { pins, record } = sample()
    mutate(record.tonghuashun, pins.tonghuashun, record, pins)
    const code = inspectLegacyHistory(pins, record)
    assert.match(code, /^(EXPECTATION|PROJECTION|ALIPAY_OPERATION|BROKER_OPERATION|REPORT_ARCHIVE|NOT_LEGACY_CONFLICT|EXECUTION_SURFACE|WORKFLOW|HTML|INVALID_PAYLOAD)$/, String(mutate))
  }
}

test('only a read-only conflict, immutable inputs and unchanged strict verdict', () => {
  const { pins, record } = sample(), before = structuredClone({ pins, record })
  assert.equal(inspectLegacyHistory(pins, record), conflict)
  assert.deepEqual({ pins, record }, before)
  assert.deepEqual(inspectOperations(pins, record).gaps, ['tonghuashun:CHANNEL'])
})

test('explicit separate pins, strict transition and all four real response envelopes', () => {
  reject([
    (_, p) => delete p.legacyScope, (_, p) => delete p.reportSha256, (_, p) => p.continuity = {},
    (_, p) => p.sessionType = 'open', (_, p) => p.operationId = 'latest',
    (_, p, r) => r.ledger = sha('other'), (_, p, r, pins) => pins.alipay.sessionType = 'manual',
    (_, p, r, pins) => pins.alipay.ledgerDigest = pins.ledger,
    (_, p, r) => r.alipay.reportHtml.body += ' ',
    (_, p, r) => change(r.alipay.workflow, w => w.nodes[1].status = 'complete'),
    (_, p, r) => change(r.alipay.operation, t => t.result.executionEligible = true),
    (_, p, r) => change(r.alipay.operation, t => t.input.portfolioId = t.input.ledgerId),
    (_, p, r) => change(r.alipay.detail, d => d.operation.resultJson = '{}'),
    (_, p, r) => r.alipay.operation.redirected = true,
  ])
  for (const key of ['detail','workflow','reportHtml','operation']) {
    reject([b => b[key].body = '', b => b[key].body = 'private-fake-text',
      b => b[key].status = 403, b => b[key].method = 'POST', b => b[key].redirected = true,
      b => b[key].path += '&extra=1', b => b[key].contentType = 'text/plain'])
  }
})

test('both sides must bind the same subject, completed task and report', () => {
  reject([
    ...[t => t.id = 'other', t => t.operationId = 'other', t => t.operation_id = 'other',
      t => t.userId = 'other', t => t.type = transition, t => t.terminal = false, t => t.progressPct = 99,
      t => t.cancelRequested = true, t => t.completedAt = 'bad', t => t.resultAvailability = 'missing',
      t => t.result.reviewId = 'other', t => t.result.status = 'failed', t => t.result.executionEligible = true,
      t => t.executionBoundary = { canCreateOrder:true },
    ].map(f => b => change(b.operation, f)),
    ...[d => d.id = 'other', d => d.userId = 'other', d => d.operationId = 'other', d => d.operation.id = 'other',
      d => d.operation.userId = 'other', d => d.operation.type = transition, d => d.operation.progressPct = 99,
      d => d.operation.resultJson = '{"reviewId":"other","status":"completed"}',
      d => d.operation.inputJson = '', d => d.operation.resultJson = null,
      d => d.executionBoundary = { autoTradeUnlocked:true },
    ].map(f => b => change(b.detail, f)),
  ])
})

test('broker provenance cannot be inferred from the report or just one operation copy', () => {
  for (const mutate of [i => i.brokerWorkflow = false, i => i.sessionType = 'open',
    i => delete i.oneClickContext.volatilityWorkflowSchemaVersion,
    i => i.oneClickContext.volatilityWorkflowSchemaVersion = 'fams.volatility-workflow.v2',
    i => i.oneClickContext.currentAdvice = {}, i => i.currentAdviceIdentity = sha('other'),
    i => i.currentAdviceRequestHash = sha('other')]) {
    reject([b => change(b.operation, t => mutate(t.input)), b => change(b.detail, d => {
      const input = JSON.parse(d.operation.inputJson)
      mutate(input)
      d.operation.inputJson = JSON.stringify(input)
    })])
  }
})

test('raw archive and projected report are independently required; no repairs or audit fallback', () => {
  reject([(_, p) => p.reportSha256 = sha('other'),
    ...[d => d.reportJson += ' ', d => delete d.reportJson, d => delete d.report,
      d => d.report.extra = 'changed', d => d.portfolioActionSummary = { account:'tonghuashun' },
    ].map(f => b => change(b.detail, f))])
  // Even a separately pinned synthetic variant must still have the legacy shape.
  reject([r => r.schemaVersion = 'fams.daily-portfolio-review.v2', r => r.reviewId = 'other',
    r => r.userId = 'other', r => r.operationId = 'other', r => r.oneClickWorkflow.currentAdvice = {},
    r => r.sessionType = 'open', r => delete r.precisionRedacted, r => r.volatilityAudit = null,
    r => r.volatilityAudit = { version:1 }, r => delete r.decisionSummary,
    r => r.decisionSummary.portfolioActionSummary.account = 'tonghuashun',
    r => r.decisionSummary.portfolioActionSummary.tradeDrafts = [{}],
    r => delete r.manualOrderDrafts, r => delete r.manualOrderDrafts.actionableOrders,
    r => r.manualOrderDrafts.actionableOrders = [{}], r => delete r.executionBoundary,
    r => r.executionBoundary.canCreateOrder = true, r => r.executionEligible = true,
    r => r.oneClickWorkflow.executionBoundary = { formalTradingUnlocked:true },
  ].map(f => (b, pin) => change(b.detail, d => {
    f(d.report)
    d.reportJson = JSON.stringify(d.report)
    pin.reportSha256 = sha(d.reportJson)
  })))
})

test('242 broker workflow and HTML bind the archived review without granting execution', () => {
  reject([
    ...[w => w.reviewId = 'other', w => w.reviewGeneratedAt = w.generatedAt, w => w.workflow = {},
      w => w.nodes[0].evidenceRefs.pop(), w => w.nodes.pop(), w => w.edges.pop(),
      w => w.nodes.at(-1).status = 'complete', w => w.nodes.at(-1).outputs[0].value = 'true',
      w => w.nodes.at(-1).executionBoundary = { orderCreateAllowed:true },
      w => w.executionBoundary.autoTradeUnlocked = true, w => delete w.executionBoundary.orderCreateAllowed,
    ].map(f => b => change(b.workflow, f)),
    ...['fake-r-tonghuashun','fams.daily-portfolio-review.v3','手动复盘','均未解锁'].map(
      text => b => b.reportHtml.body = b.reportHtml.body.replace(text, 'other')),
    b => b.reportHtml.body += b.reportHtml.body,
    b => b.reportHtml.body = b.reportHtml.body.replace('review.v3', 'review.v2').replace('<section>',
      '<div class="meta">复盘ID fake-r-tonghuashun · 数据契约 fams.daily-portfolio-review.v3</div></header><section>'),
    b => b.reportHtml.body = b.reportHtml.body.replace('<section>', '<script></script><section>'),
  ])
})
