import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspect } from './readback.mjs'

// Structural controls, never used as business or production evidence.
function sample() {
  const pins = { ledger:'a'.repeat(64), backend:'b'.repeat(64) }
  const record = { ...pins }
  for (const account of ['alipay', 'tonghuashun']) {
    const reviewId = 'r-'+account, operationId = 'o-'+account
    const userId = 'default', sessionType = 'manual', status = 'completed'
    const root = '/api/v1/daily-reviews/' + reviewId
    const report = {decisionSummary:{ portfolioActionSummary:{account} }}
    const response = (tail, data) => ({
      method:'GET', path:root+tail+'?userId=default', redirected:false, status:200,
      contentType:typeof data === 'string' ? 'text/html; charset=utf-8' : 'application/json',
      body:typeof data === 'string' ? data : JSON.stringify(data),
    })
    pins[account] = { reviewId, operationId, account, userId, sessionType }
    record[account] = {
      detail:response('', {id:reviewId,userId,sessionType,status,operationId,
        operation:{id:operationId,userId,status},report,reportJson:JSON.stringify(report)}),
      workflow:response('/workflow',{reviewId,reviewStatus:status,sessionType}),
      reportHtml:response('/report.html','<!doctype html><html><body><main class="shell"><header class="hero"><div class="meta">复盘ID '+reviewId+' · 数据契约 fixture</div></header></main></body></html>'),
    }
  }
  return { pins, record }
}
function change(part, mutate) {
  const doc = JSON.parse(part.body)
  mutate(doc)
  part.body = JSON.stringify(doc)
}

test('compares independent bindings, does not emit bodies or ids', () => {
  const { pins, record } = sample()
  assert.deepEqual(inspect(pins, record), { scope:'projection-identity-only',matched:true,gaps:[] })
  assert.equal(inspect(undefined, undefined).matched, false)
  const alias = value => JSON.parse(JSON.stringify(value).replaceAll('r-alipay', 'latest'))
  assert.deepEqual(inspect(alias(pins), alias(record)).gaps, ['alipay:EXPECTATION'])
  record.backend = 'f'.repeat(64)
  assert.deepEqual(inspect(pins, record).gaps, ['BUILD'])
})

test('pin, route, status, nested operation, workflow and payload mismatches are refused', () => {
  for (const mutate of [
    (s,p) => { p.tonghuashun.operationId = p.alipay.operationId },
    (s,p) => { p.alipay.account = 'tonghuashun' },
    s => { s.detail.redirected = true }, s => { s.workflow.method = 'POST' },
    s => { s.workflow.path += '&userId=other' }, s => { s.detail.status = 409 },
    s => { s.detail.contentType = 'text/html' }, s => { s.reportHtml.status = 204 },
    s => change(s.detail, d => { d.userId = 'elsewhere' }),
    s => change(s.detail, d => { d.operation.id = 'other' }),
    s => change(s.detail, d => { d.operation.status = 'pending' }),
    s => change(s.detail, d => { d.report.decisionSummary.portfolioActionSummary.account = 'unknown' }),
    s => change(s.detail, d => { d.reportJson = [d.reportJson] }),
    s => change(s.detail, d => { d.reportJson = '{}' }),
    s => change(s.detail, d => { d.reportJson = 'invalid JSON' }),
    s => change(s.workflow, w => { w.reviewId = 'other' }),
    s => change(s.workflow, w => { w.sessionType = 'open' }),
    s => { s.reportHtml.body = '<p>r-alipay</p>' },
    s => { s.reportHtml.body += s.reportHtml.body },
    s => { s.reportHtml.body = '<!--' + s.reportHtml.body + '-->' },
    s => { s.reportHtml.body = s.reportHtml.body.replace('r-alipay','wrong')+'r-alipay' },
  ]) {
    const { pins, record } = sample()
    mutate(record.alipay, pins)
    const result = inspect(pins, record)
    assert(!result.matched && result.gaps.length > 0)
    assert.doesNotMatch(JSON.stringify(result), /r-alipay|wrong|reviewId|elsewhere/)
  }
})

test('CLI separates invalid inputs, failed comparisons and success without echoing records', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'readback-'))
  const filename = path.join(dir,'pins.json')
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const {pins,record} = sample()
  fs.writeFileSync(filename, JSON.stringify(pins), {flag:'wx',mode:0o600})
  const run = input => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('readback.mjs', import.meta.url)),filename],
      {input,encoding:'utf8',timeout:5000})
    assert.doesNotMatch(r.stdout+r.stderr,/r-alipay|o-tonghuashun|never-log-this|portfolioActionSummary/)
    return r.status
  }
  assert.equal(run(JSON.stringify(record)), 0)
  record.tonghuashun.workflow.body = 'never-log-this'
  assert.equal(run(JSON.stringify(record)), 1)
  assert.equal(run('never-log-this'), 2)
})

// ---- 支付宝原过渡策略：按真实投影形状核验 ----
import { createHash } from 'node:crypto'
import { checkProjection } from './readback.mjs'

const T_SESSION = 'alipay_transition_analysis'
const T_SCHEMA = 'fams.alipay-transition-analysis.v1'
const T_STAGE = 'S1_CONSERVATIVE_REBUILD'
const T_SOURCE = 'existing_alipay_transition_v1'
const T_EVIDENCE_STATUS = 'existing_evidence_checked'
const T_WORKFLOW_SCHEMA = 'fams.daily-review-audit-workflow.v2'
const T_RISK = '新增风险仓位冻结，倍率 0'
const T_EXEC = '只读，不可创建或提交订单'
const T_READONLY = '只读历史分析，不提供交易资格，不可创建或提交订单。'
const T_UTC = '2026-12-01T00:00:00.000Z'
const T_OTHER_UTC = '2026-11-30T09:15:00.000Z'
const T_REVIEW = 't-review'
const T_OPERATION = 't-operation'
const T_REVIEW_REF = 'daily-review:' + T_REVIEW
const T_OPERATION_REF = 'operation:' + T_OPERATION
const T_NL = String.fromCharCode(10)
const SILENT = /t-review|t-operation|S1_CONSERVATIVE|ledgerDigest|reportSha256|新增风险仓位冻结/
const sha256 = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

// 与原固定模板逐字一致的整段渲染。
const tHtml = (stage, reviewId, iso) => [
  '<!doctype html>',
  '<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>支付宝过渡复盘</title>',
  '<style>body{max-width:42rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.65 system-ui;color:#222}',
  'h1{font-size:1.5rem}dt{color:#535b60}dd{margin:0 0 1rem;overflow-wrap:anywhere}strong{color:#903809}</style>',
  '</head><body><main><h1>支付宝过渡复盘</h1>',
  '<p><strong>' + T_RISK + '</strong></p>',
  '<dl><dt>存档阶段</dt><dd>' + stage + '</dd>',
  '<dt>复盘编号</dt><dd>' + reviewId + '</dd>',
  '<dt>生成时间（UTC）</dt><dd>' + iso + '</dd></dl>',
  '<p>' + T_READONLY + '</p></main></body></html>',
].join(T_NL)

function transitionSample() {
  const { pins, record } = sample()
  const ledgerDigest = 'c'.repeat(64)
  const report = {
    reviewId:T_REVIEW, schemaVersion:T_SCHEMA, status:'completed', priorPlanRole:'history_only',
    executionEligible:false, orderCreateAllowed:false, assets:[],
    manualOrderDrafts:{ actionableOrders:[] },
    evidence:{ source:T_SOURCE, status:T_EVIDENCE_STATUS, executionEligible:false,
      orderCreateAllowed:false, ledgerDigest, stageId:T_STAGE },
    allocation:{ plan:{ implementationTarget:{ stageId:T_STAGE },
      priceAwareExecutionPolicy:{ portfolioDrawdownGate:{ state:'frozen', multiplier:0 } } } },
  }
  const reportJson = JSON.stringify(report)
  pins.alipay = { reviewId:T_REVIEW, operationId:T_OPERATION, account:'alipay', userId:'default',
    sessionType:T_SESSION, stageId:T_STAGE, ledgerDigest, reportSha256:sha256(reportJson) }
  const root = '/api/v1/daily-reviews/' + T_REVIEW
  const response = (tail, data) => ({
    method:'GET', path:root+tail+'?userId=default', redirected:false, status:200,
    contentType:typeof data === 'string' ? 'text/html; charset=utf-8' : 'application/json',
    body:typeof data === 'string' ? data : JSON.stringify(data),
  })
  record.alipay = {
    detail:response('', { id:T_REVIEW, userId:'default', sessionType:T_SESSION, status:'completed',
      generatedAt:T_UTC, operationId:T_OPERATION,
      operation:{ id:T_OPERATION, userId:'default', status:'completed' }, report, reportJson }),
    // workflow 的本体就是 w：schemaVersion、reviewGeneratedAt、executionBoundary、nodes、edges 都在顶层。
    workflow:response('/workflow', { schemaVersion:T_WORKFLOW_SCHEMA, reviewId:T_REVIEW,
      reviewStatus:'completed', sessionType:T_SESSION, reviewGeneratedAt:T_UTC,
      generatedAt:T_OTHER_UTC,
      executionBoundary:{ planDraftOnly:true, orderCreateAllowed:false, canCreateOrder:false,
        formalTradingUnlocked:false, autoTradeUnlocked:false },
      nodes:[
        { id:'trigger', sequence:1, title:'支付宝过渡分析', purpose:'核对支付宝复盘及原任务。',
          status:'complete', blockerCodes:[], dependsOn:[],
          evidenceRefs:[T_REVIEW_REF, T_OPERATION_REF],
          inputs:[{ label:'复盘来源', value:'支付宝过渡分析留存' }],
          outputs:[{ label:'复盘状态', value:'completed' }] },
        { id:'strategy', sequence:2, title:'过渡阶段与风险',
          purpose:'只读回本次留存的阶段和风控结论，不重新计算。', dependsOn:['trigger'],
          status:'locked', provenance:'derived_view',
          inputs:[{ label:'阶段', value:T_STAGE }],
          outputs:[{ label:'风险', value:T_RISK }],
          evidenceRefs:[T_REVIEW_REF], blockerCodes:['RISK_FROZEN'] },
        { id:'boundary', sequence:3, title:'仅复盘',
          purpose:'历史分析不提供交易资格或订单。', dependsOn:['strategy'],
          status:'locked', provenance:'derived_view',
          inputs:[], outputs:[{ label:'执行', value:T_EXEC }],
          evidenceRefs:[T_REVIEW_REF], blockerCodes:['REVIEW_NOT_RELEASED'] },
      ],
      edges:[
        { id:'trigger->strategy', source:'trigger', target:'strategy' },
        { id:'strategy->boundary', source:'strategy', target:'boundary' },
      ] }),
    reportHtml:response('/report.html', tHtml(T_STAGE, T_REVIEW, T_UTC)),
  }
  return { pins, record }
}

function expectGap(code, mutate, options = {}) {
  const { pins, record } = transitionSample()
  const doc = JSON.parse(record.alipay.detail.body)
  mutate(doc, pins, record)
  if (options.reseal !== false) {
    doc.reportJson = JSON.stringify(doc.report)
    pins.alipay.reportSha256 = sha256(doc.reportJson)
  }
  if (options.detail !== false) record.alipay.detail.body = JSON.stringify(doc)
  const result = inspect(pins, record)
  assert(!result.matched, code)
  assert(result.gaps.includes('alipay:' + code), code + ' -> ' + result.gaps.join(','))
  assert.doesNotMatch(JSON.stringify(result), SILENT)
}

const onFlow = mutate => (doc, pins, record) => change(record.alipay.workflow, w => mutate(w))
const onHtml = mutate => (doc, pins, record) => { record.alipay.reportHtml.body = mutate(record.alipay.reportHtml.body) }

test('transition session accepts the frozen history report, its workflow body and the fixed template', () => {
  const { pins, record } = transitionSample()
  assert.deepEqual(inspect(pins, record), { scope:'projection-identity-only', matched:true, gaps:[] })
  // w.generatedAt 与 trigger.inputs 的额外业务文本都不参与比较。
  const loose = transitionSample()
  change(loose.record.alipay.workflow, w => { w.generatedAt = '2020-01-01T00:00:00.000Z' })
  change(loose.record.alipay.workflow, w => { w.nodes[0].inputs = [{ label:'任意', value:'任意业务文本' }] })
  assert.deepEqual(inspect(loose.pins, loose.record).gaps, [])
})

test('transition workflow must be the body itself, never a null, nested or aliased flow', () => {
  for (const [code, mutate] of [
    ['FLOW_ALIAS', w => { w.flow = null }],
    ['FLOW_ALIAS', w => { w.flow = { nodes:w.nodes, edges:w.edges } }],
    ['FLOW_ALIAS', w => { w.workflow = { nodes:w.nodes, edges:w.edges } }],
    ['FLOW_ALIAS', w => { w.graph = { nodes:w.nodes } }],
    ['FLOW_ALIAS', w => { w.executionBoundary.nodes = [] }],
    ['FLOW_NODES', w => { delete w.nodes }],
    ['FLOW_NODES', w => { w.nodes = null }],
    ['FLOW_NODES', w => { w.nodes = [] }],
    ['FLOW_NODES', w => { w.nodes = w.nodes.slice(0, 2) }],
    ['FLOW_NODES', w => { w.nodes = [...w.nodes, { id:'extra', sequence:4 }] }],
    ['WORKFLOW_SCHEMA', w => { w.schemaVersion = 'fams.daily-review-audit-workflow.v1' }],
    ['WORKFLOW_SCHEMA', w => { delete w.schemaVersion }],
    ['FLOW_IDENTITY', w => { w.reviewId = 'other-review' }],
    ['FLOW_IDENTITY', w => { w.reviewStatus = 'pending' }],
    ['FLOW_IDENTITY', w => { w.sessionType = 'manual' }],
    ['EXECUTION_BOUNDARY', w => { delete w.executionBoundary }],
    ['EXECUTION_BOUNDARY', w => { w.executionBoundary.orderCreateAllowed = true }],
    ['EXECUTION_BOUNDARY', w => { w.executionBoundary.canCreateOrder = true }],
    ['EXECUTION_BOUNDARY', w => { w.executionBoundary.formalTradingUnlocked = true }],
    ['EXECUTION_BOUNDARY', w => { w.executionBoundary.autoTradeUnlocked = true }],
    ['PLAN_DRAFT_ONLY', w => { w.executionBoundary.planDraftOnly = false }],
    ['PLAN_DRAFT_ONLY', w => { delete w.executionBoundary.planDraftOnly }],
  ]) expectGap(code, onFlow(mutate))
})

test('transition nodes keep the fixed order, sequence, dependsOn, status, refs and single pairs', () => {
  for (const [code, mutate] of [
    ['NODE_ORDER', onFlow(w => { w.nodes.reverse() })],
    ['NODE_ORDER', onFlow(w => { w.nodes[0].id = 'boundary' })],
    ['NODE_ORDER', onFlow(w => { w.nodes[1].sequence = 3 })],
    ['NODE_DEPENDS', onFlow(w => { w.nodes[0].dependsOn = ['strategy'] })],
    ['NODE_DEPENDS', onFlow(w => { w.nodes[1].dependsOn = [] })],
    ['NODE_DEPENDS', onFlow(w => { w.nodes[2].dependsOn = ['trigger'] })],
    ['NODE_DEPENDS', onFlow(w => { delete w.nodes[1].dependsOn })],
    ['TRIGGER_STATUS', onFlow(w => { w.nodes[0].status = 'locked' })],
    ['TRIGGER_BLOCKER', onFlow(w => { w.nodes[0].blockerCodes = ['RISK_FROZEN'] })],
    ['TRIGGER_BLOCKER', onFlow(w => { delete w.nodes[0].blockerCodes })],
    ['TRIGGER_EVIDENCE', onFlow(w => { w.nodes[0].evidenceRefs = [T_OPERATION_REF, T_REVIEW_REF] })],
    ['TRIGGER_EVIDENCE', onFlow(w => { w.nodes[0].evidenceRefs = [T_REVIEW_REF] })],
    ['TRIGGER_EVIDENCE', onFlow(w => { w.nodes[0].evidenceRefs = [T_REVIEW_REF, T_OPERATION_REF, 'external:x'] })],
    ['TRIGGER_OUTPUT', onFlow(w => { w.nodes[0].outputs = [] })],
    ['TRIGGER_OUTPUT', onFlow(w => { w.nodes[0].outputs = [{ label:'复盘状态', value:'completed' }, { label:'风险', value:'可创建订单' }] })],
    ['TRIGGER_OUTPUT', onFlow(w => { w.nodes[0].outputs = [{ label:'复盘状态', value:'completed', extra:1 }] })],
    ['TRIGGER_OUTPUT', onFlow(w => { w.nodes[0].outputs = [{ label:'复盘状态', value:'pending' }] })],
    ['STRATEGY_STATUS', onFlow(w => { w.nodes[1].status = 'blocked' })],
    ['STRATEGY_BLOCKER', onFlow(w => { w.nodes[1].blockerCodes = ['TRANSITION_EVIDENCE_MISMATCH'] })],
    ['STRATEGY_BLOCKER', onFlow(w => { w.nodes[1].blockerCodes = ['RISK_FROZEN', 'OTHER'] })],
    ['STRATEGY_BLOCKER', onFlow(w => { delete w.nodes[1].blockerCodes })],
    ['STRATEGY_EVIDENCE', onFlow(w => { w.nodes[1].evidenceRefs = [T_OPERATION_REF] })],
    ['STRATEGY_EVIDENCE', onFlow(w => { w.nodes[1].evidenceRefs = [T_REVIEW_REF, 'external:x'] })],
    ['STRATEGY_INPUT', onFlow(w => { w.nodes[1].inputs = [{ label:'阶段', value:'S2_OTHER' }] })],
    ['STRATEGY_INPUT', onFlow(w => { w.nodes[1].inputs = [{ label:'阶段', value:T_STAGE }, { label:'风险', value:'可下单' }] })],
    ['STRATEGY_INPUT', onFlow(w => { w.nodes[1].inputs = [] })],
    ['STRATEGY_OUTPUT', onFlow(w => { w.nodes[1].outputs = [{ label:'风险', value:'新增风险仓位可执行，倍率 1' }] })],
    ['STRATEGY_OUTPUT', onFlow(w => { w.nodes[1].outputs = [{ label:'风险', value:T_RISK }, { label:'执行', value:'可创建订单' }] })],
    ['STRATEGY_OUTPUT', onFlow(w => { w.nodes[1].outputs = [] })],
    ['BOUNDARY_STATUS', onFlow(w => { w.nodes[2].status = 'ready' })],
    ['BOUNDARY_BLOCKER', onFlow(w => { w.nodes[2].blockerCodes = ['RISK_FROZEN'] })],
    ['BOUNDARY_EVIDENCE', onFlow(w => { w.nodes[2].evidenceRefs = [] })],
    ['BOUNDARY_EVIDENCE', onFlow(w => { w.nodes[2].evidenceRefs = [T_REVIEW_REF, T_OPERATION_REF] })],
    ['BOUNDARY_INPUT', onFlow(w => { w.nodes[2].inputs = [{ label:'阶段', value:T_STAGE }] })],
    ['BOUNDARY_OUTPUT', onFlow(w => { w.nodes[2].outputs = [{ label:'执行', value:'可创建或提交订单' }] })],
    ['BOUNDARY_OUTPUT', onFlow(w => { w.nodes[2].outputs = [] })],
  ]) expectGap(code, mutate)
})

test('transition edges are compared in order and in full, not by endpoints or id alone', () => {
  for (const mutate of [
    w => { w.edges.reverse() },
    w => { w.edges = [{ id:'trigger->strategy', source:'trigger', target:'strategy' }] },
    w => { w.edges = [{ id:'trigger->strategy' }, { id:'strategy->boundary' }] },
    w => { w.edges = [{ id:'trigger->strategy', from:'trigger', to:'strategy' }, { id:'strategy->boundary', from:'strategy', to:'boundary' }] },
    w => { w.edges[0].weight = 1 },
    w => { w.edges[0].source = 'strategy' },
    w => { w.edges[1].target = 'trigger' },
    w => { w.edges = [] },
    w => { delete w.edges },
    w => { w.edges = [...w.edges, { id:'boundary->trigger', source:'boundary', target:'trigger' }] },
  ]) expectGap('FLOW_EDGES', onFlow(mutate))
})

test('reviewGeneratedAt, detail generatedAt and the html utc must be one canonical instant', () => {
  for (const [code, mutate] of [
    ['GENERATED_AT', (d, pins, record) => change(record.alipay.workflow, w => { w.reviewGeneratedAt = T_OTHER_UTC })],
    ['GENERATED_AT', (d, pins, record) => change(record.alipay.workflow, w => { delete w.reviewGeneratedAt })],
    ['GENERATED_AT', d => { d.generatedAt = T_OTHER_UTC }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-12-01T00:00:00Z' }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-12-01 00:00:00.000' }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-13-01T00:00:00.000Z' }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-02-30T00:00:00.000Z' }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-12-01T24:00:00.000Z' }],
    ['GENERATED_AT', d => { d.generatedAt = '2026-12-01T23:59:60.000Z' }],
    ['GENERATED_AT', d => { delete d.generatedAt }],
  ]) expectGap(code, mutate)
})

test('transition report keys, flags, evidence and the frozen gate are refused on any drift', () => {
  for (const [code, mutate, options] of [
    ['REPORT_IDENTITY', d => { d.report.reviewId = 'other-review' }],
    ['REPORT_SCHEMA', d => { d.report.schemaVersion = 'fams.daily-review.v1' }],
    ['REPORT_STATUS', d => { d.report.status = 'pending' }],
    ['PRIOR_PLAN_ROLE', d => { d.report.priorPlanRole = 'active_plan' }],
    ['EXECUTION_SURFACE', d => { d.report.oneClickWorkflow = null }],
    ['EXECUTION_SURFACE', d => { d.report.oneClickWorkflow = false }],
    ['EXECUTION_SURFACE', d => { d.report.executionBoundary = null }],
    ['EXECUTION_SURFACE', d => { d.report.executionBoundary = false }],
    ['EXECUTION_FLAGS', d => { d.report.executionEligible = true }],
    ['EXECUTION_FLAGS', d => { d.report.orderCreateAllowed = true }],
    ['ASSETS', d => { d.report.assets = [{ symbol:'X' }] }],
    ['ASSETS', d => { delete d.report.assets }],
    ['ACTIONABLE_ORDERS', d => { d.report.manualOrderDrafts.actionableOrders = [{ id:'x' }] }],
    ['ACTIONABLE_ORDERS', d => { delete d.report.manualOrderDrafts }],
    ['EVIDENCE_IDENTITY', d => { d.report.evidence.source = 'other' }],
    ['EVIDENCE_IDENTITY', d => { d.report.evidence.status = 'other' }],
    ['EVIDENCE_IDENTITY', d => { delete d.report.evidence }],
    ['EVIDENCE_FLAGS', d => { d.report.evidence.executionEligible = true }],
    ['EVIDENCE_FLAGS', d => { d.report.evidence.orderCreateAllowed = true }],
    ['EVIDENCE_LEDGER', d => { d.report.evidence.ledgerDigest = 'd'.repeat(64) }],
    ['EVIDENCE_STAGE', d => { d.report.evidence.stageId = 'S2_OTHER' }],
    ['TARGET_STAGE', d => { d.report.allocation.plan.implementationTarget.stageId = 'S2_OTHER' }],
    ['TARGET_STAGE', d => { delete d.report.allocation }],
    ['DRAWDOWN_GATE', d => { d.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.state = 'active' }],
    ['DRAWDOWN_GATE', d => { d.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier = 1 }],
    ['DRAWDOWN_GATE', d => { d.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier = '0' }],
    ['DRAWDOWN_GATE', d => { delete d.report.allocation.plan.priceAwareExecutionPolicy }],
    ['NORMAL_REPORT_SUBSTITUTE', d => { d.report.portfolioActionSummary = { account:'alipay' } }],
    ['NORMAL_REPORT_SUBSTITUTE', d => { d.report.decisionSummary = { portfolioActionSummary:{ account:'alipay' } } }],
    ['REPORT_DIGEST', d => { d.reportJson += ' ' }, { reseal:false }],
    ['REPORT_MISMATCH', d => { d.report.extra = 1 }, { reseal:false }],
    ['INVALID_PAYLOAD', d => { d.reportJson = 5 }, { reseal:false }],
    ['INVALID_PAYLOAD', d => { d.reportJson = 'not json' }, { reseal:false }],
    ['INVALID_PAYLOAD', d => { d.reportJson = 'null' }, { reseal:false }],
    ['INVALID_PAYLOAD', d => { d.reportJson = '[]' }, { reseal:false }],
  ]) expectGap(code, mutate, options)
})

test('transition pin gate, detail identity and route are refused on any drift', () => {
  for (const [code, mutate, options] of [
    ['LEDGER_ALIAS', (d, pins) => { pins.alipay.ledgerDigest = pins.ledger }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.reviewId = 'latest' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.reviewId = 'LATEST' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.operationId = 'latest' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.operationId = 'Latest' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { delete pins.alipay.stageId }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.stageId = 'S2_OTHER' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { delete pins.alipay.ledgerDigest }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.ledgerDigest = 'C'.repeat(64) }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { delete pins.alipay.reportSha256 }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.reportSha256 = 'c'.repeat(63) }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.userId = 'other' }, { reseal:false }],
    ['EXPECTATION', (d, pins) => { pins.alipay.account = 'tonghuashun' }, { reseal:false }],
    ['DETAIL_IDENTITY', d => { d.id = 'other-review' }],
    ['DETAIL_IDENTITY', d => { d.operationId = 'other-operation' }],
    ['DETAIL_IDENTITY', d => { d.userId = 'other' }],
    ['OPERATION_IDENTITY', d => { d.operation.id = 'other-operation' }],
    ['OPERATION_IDENTITY', d => { d.operation.userId = 'other' }],
    ['OPERATION_OR_SESSION', d => { d.sessionType = 'manual' }],
    ['NOT_COMPLETE', d => { d.status = 'pending' }],
    ['NOT_COMPLETE', d => { d.operation.status = 'pending' }],
    ['ROUTE', (d, pins, record) => { record.alipay.detail.method = 'POST' }, { detail:false }],
    ['ROUTE', (d, pins, record) => { record.alipay.workflow.path += '&userId=other' }, { detail:false }],
    ['ROUTE', (d, pins, record) => { record.alipay.reportHtml.redirected = true }, { detail:false }],
    ['DETAIL_RESPONSE', (d, pins, record) => { record.alipay.detail.status = 409 }, { detail:false }],
    ['DETAIL_RESPONSE', (d, pins, record) => { record.alipay.detail.contentType = 'text/html' }, { detail:false }],
    ['WORKFLOW_RESPONSE', (d, pins, record) => { record.alipay.workflow.status = 500 }, { detail:false }],
    ['HTML_RESPONSE', (d, pins, record) => { record.alipay.reportHtml.contentType = 'application/json' }, { detail:false }],
  ]) expectGap(code, mutate, options)
})

test('transition html must equal the fixed template byte for byte', () => {
  for (const [code, mutate] of [
    ['HTML_TEMPLATE', h => h + h],
    ['HTML_TEMPLATE', h => h.replace('<!doctype html>', '')],
    ['HTML_TEMPLATE', h => h.replace('<dt>存档阶段</dt><dd>' + T_STAGE + '</dd>', '<dt>存档阶段</dt><dd>S2_OTHER</dd>')],
    ['HTML_TEMPLATE', h => h.replace('<dt>复盘编号</dt><dd>' + T_REVIEW + '</dd>', '<dt>复盘编号</dt><dd>other-review</dd>')],
    ['HTML_TEMPLATE', h => h.replace('<dt>生成时间（UTC）</dt><dd>' + T_UTC + '</dd>', '<dt>生成时间（UTC）</dt><dd>' + T_OTHER_UTC + '</dd>')],
    ['HTML_TEMPLATE', h => h.replace('</main>', '<p>新增风险仓位可执行，倍率 1</p></main>')],
    ['HTML_TEMPLATE', h => h.replace('</dl>', '<dt>伪造</dt><dd>' + T_OTHER_UTC + '</dd></dl>')],
    ['HTML_TEMPLATE', h => h.replace('<main>', '<main><section>')],
    ['HTML_TEMPLATE', h => h.replace('<p><strong>' + T_RISK + '</strong></p>', '')],
    ['HTML_TEMPLATE', h => h.replace('<p>' + T_READONLY + '</p>', '')],
    ['HTML_TEMPLATE', h => h.replace('<style>', '<style>x')],
    ['HTML_TEMPLATE', h => h + ' '],
    ['HTML_COMMENT', h => '<!--' + h + '-->'],
    ['HTML_COMMENT', h => h.replace('</body>', '<!--x--></body>')],
    ['HTML_SCRIPT', h => h.replace('</head>', '<script>1</script></head>')],
    ['HTML_SCRIPT', h => h.replace('<main>', '<main><a href="javascript:1">x</a>')],
  ]) expectGap(code, onHtml(mutate))
})

test('ordinary branch refuses transition markers in either report copy and never lends its route', () => {
  for (const mutate of [
    d => { d.report.schemaVersion = T_SCHEMA },
    d => { d.reportJson = JSON.stringify({ schemaVersion:T_SCHEMA }) },
    d => { d.report.priorPlanRole = 'history_only' },
    d => { d.reportJson = JSON.stringify({ priorPlanRole:'history_only' }) },
    d => { d.report.evidence = { source:T_SOURCE } },
    d => { d.reportJson = JSON.stringify({ evidence:{ source:T_SOURCE } }) },
    d => { d.reportJson = JSON.stringify({ evidence:{ status:T_EVIDENCE_STATUS } }) },
    d => { d.sessionType = T_SESSION },
  ]) {
    const { pins, record } = sample()
    change(record.alipay.detail, mutate)
    assert.deepEqual(inspect(pins, record).gaps, ['alipay:TRANSITION_DISGUISED'])
  }
  const borrowed = transitionSample()
  borrowed.record.alipay = sample().record.alipay
  const swapped = inspect(borrowed.pins, borrowed.record)
  assert(!swapped.matched && swapped.gaps.length > 0)
  assert.doesNotMatch(JSON.stringify(swapped), SILENT)
  for (const mutate of [
    p => { p.tonghuashun.sessionType = T_SESSION },
    p => { p.tonghuashun.sessionType = T_SESSION; p.tonghuashun.stageId = T_STAGE
      p.tonghuashun.ledgerDigest = 'c'.repeat(64); p.tonghuashun.reportSha256 = 'd'.repeat(64) },
  ]) {
    const other = transitionSample()
    mutate(other.pins)
    assert.deepEqual(inspect(other.pins, other.record).gaps, ['tonghuashun:EXPECTATION'])
  }
  const { pins } = transitionSample()
  assert.deepEqual(checkProjection(pins.alipay, {}), ['EXPECTATION'])
  const ordinary = sample().pins.alipay
  const base = {
    detail:{ http:200, contentType:'application/json', bytes:16, reviewId:ordinary.reviewId,
      operationId:ordinary.operationId, userId:'default', status:'completed', operationStatus:'completed',
      portfolioActionSummaryAccount:'alipay', reportPortfolioActionSummaryAccount:'alipay',
      reportJsonPortfolioActionSummaryAccount:'alipay' },
    workflow:{ http:200, contentType:'application/json', bytes:16, reviewId:ordinary.reviewId,
      reviewStatus:'completed', sessionType:ordinary.sessionType },
    reportHtml:{ http:200, contentType:'text/html', bytes:16, metadataReviewId:ordinary.reviewId },
  }
  assert.deepEqual(checkProjection(ordinary, base), [])
  assert.deepEqual(checkProjection(ordinary, { ...base,
    workflow:{ ...base.workflow, sessionType:T_SESSION } }), ['WORKFLOW_IDENTITY'])
  assert.deepEqual(checkProjection(ordinary, { ...base,
    reportHtml:{ ...base.reportHtml, http:404 } }), ['HTML_RESPONSE'])
  assert.deepEqual(checkProjection({ ...ordinary, sessionType:T_SESSION }, base), ['EXPECTATION'])
})

test('inspect refuses hostile shapes instead of throwing', () => {
  for (const body of ['null', '[]', '"text"', '3', 'true', '{}', '{"nodes":null}']) {
    for (const key of ['detail', 'workflow', 'reportHtml']) {
      const copy = transitionSample()
      copy.record.alipay[key].body = body
      let result
      assert.doesNotThrow(() => { result = inspect(copy.pins, copy.record) }, key + ' ' + body)
      assert(!result.matched, key + ' ' + body)
      assert.doesNotMatch(JSON.stringify(result), SILENT)
    }
  }
  for (const alipay of [null, undefined, {}, { detail:null }, { detail:{} }]) {
    const { pins, record } = transitionSample()
    let result
    assert.doesNotThrow(() => { result = inspect(pins, { ...record, alipay }) })
    assert(!result.matched)
    assert.doesNotMatch(JSON.stringify(result), SILENT)
  }
  assert.doesNotThrow(() => inspect(undefined, undefined))
  assert.equal(inspect(undefined, undefined).matched, false)
})

test('CLI keeps transition records, pin errors and invalid input out of its output', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'readback-fixed-'))
  const filename = path.join(dir,'pins.json')
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const { pins, record } = transitionSample()
  fs.writeFileSync(filename, JSON.stringify(pins), {flag:'wx',mode:0o600})
  const script = fileURLToPath(new URL('readback.mjs', import.meta.url))
  const run = (input, args = [filename]) => {
    const r = spawnSync(process.execPath, [script, ...args], {input, encoding:'utf8', timeout:5000})
    assert.doesNotMatch(r.stdout + r.stderr, SILENT)
    assert.doesNotMatch(r.stdout + r.stderr, /never-log-this|portfolioActionSummary/)
    return r.status
  }
  assert.equal(run(JSON.stringify(record)), 0)
  record.alipay.workflow.body = 'never-log-this'
  assert.equal(run(JSON.stringify(record)), 1)
  assert.equal(run('never-log-this'), 2)
  assert.equal(run(JSON.stringify(record), [filename, filename]), 2)
  assert.equal(run(JSON.stringify(record), [path.join(dir,'missing.json')]), 2)
  assert.equal(run(JSON.stringify({ ledger: record.ledger })), 1)
})

test('ordinary pins refuse the latest alias for operation ids on both channels', () => {
  const base = sample()
  assert.deepEqual(inspect(base.pins, base.record), { scope:'projection-identity-only', matched:true, gaps:[] })
  for (const channel of ['alipay', 'tonghuashun']) {
    for (const alias of ['latest', 'LaTeSt', 'LATEST', 'Latest']) {
      const { pins, record } = sample()
      const group = record[channel]
      const detail = JSON.parse(group.detail.body)
      // 三处操作 ID 一起换成别名，其余身份保持一致，避免因错配误拒。
      detail.operationId = alias
      detail.operation.id = alias
      group.detail.body = JSON.stringify(detail)
      pins[channel] = { ...pins[channel], operationId: alias }
      const result = inspect(pins, record)
      assert(!result.matched, channel + ' ' + alias)
      assert.deepEqual(result.gaps, [channel + ':EXPECTATION'])
      assert.deepEqual(checkProjection(pins[channel], {}), ['EXPECTATION'])
      assert.doesNotMatch(JSON.stringify(result), /r-alipay|r-tonghuashun|latest|LaTeSt/)
    }
  }
})
