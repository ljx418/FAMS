import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspect, inspectLinkedHistory, inspectChannelHistory, inspectChannelReceipts, inspectSleeveHistory, inspectSleeveReceipts,
  inspectOriginalHistory, inspectOriginalReceipts, inspectOperations, inspectValidationInputs } from './readback.mjs'

// Structural controls, never used as business or production evidence.
function validationSample(change = () => {}) {
  const files = {}, images = {}, inputs = [], day = '2026-01-01'
  const observed = { providedDateCST: day }
  const declaration = {
    kind: 'user_validation_evidence_continuity', version: 1, source: 'current_user_message',
    scope: 'FAMS_M3_R6_isolated_validation_only', approvedEvidenceDayCST: day,
    holdingsUnchanged: true, unchangedObservationIncludes: 'quantities_only_where_evidenced',
    valuation: 'as_observed_not_current_price', tonghuashunCaptureClock: null,
    expiresOn: ['superseding_submission', 'user_change_or_revocation', 'end_of_validation', 'contradictory_facts'],
    alipayUnitsInferred: false, rollForwardCaptureTime: false, renewOrderOrConsentWindow: false,
    productionWrite: false, issuePlanPermission: false, trade: false,
  }
  for (const accountId of ['alipay', 'tonghuashun']) {
    const ap = accountId === 'alipay', sourceSha256 = sha256(accountId), imageClock = ap ? '09:30' : null
    images[accountId] = Buffer.from(accountId).toString('base64')
    observed[accountId] = { sha256: sourceSha256, visibleTime: imageClock, currency: 'CNY', totalCents: 1345,
      ...(ap ? { rows: [['余额宝', 345, 2], ['Fund', 1000, -10]], headerDayChangeCents: -10,
        quantityBasis: 'amount_only_no_total_fund_units', headerTodayNetFlowCents: 0 }
        : { rows: [['001234', 10, 7, 3, 1000, 1000, -10]], availableCashCents: 345,
          stockMarketValueCents: 1000, todayPnlCents: -10, cashChangeVsPriorCents: 1, originOfCashChange: null }) }
    inputs.push({ accountSource: accountId, sourceSha256, reportedDateCST: day, imageClock,
      imageCalendarDate: null, extraction: { documentType: ap ? 'fund_portfolio' : 'holding', rows: [
        { rowType: 'account_summary', fields: { accountId, totalAssets: 13.45, availableCash: 3.45, dayPnl: -0.1,
          ...(ap ? { investmentMarketValue: 10 } : { stockMarketValue: 10, cashBalance: 3.45, withdrawableCash: 3.45 }) } },
        { rowType: 'holding', fields: { accountId, symbol: '001234', marketValue: 10, dayPnl: -0.1,
          ...(ap ? { name: 'Fund', holdingPnl: 0.2, valueBasis: 'market_value_total' }
            : { quantity: 10, availableQuantity: 7, frozenQuantity: 3, currentPrice: 1, avgCost: 1.012 }) } },
      ] } })
  }
  const prior = {
    both: { noNewTrades: true, noPendingTrades: true, noNewExternalDepositsOrWithdrawals: true },
    alipay: { holdingPnlCentsByName: { Fund: 20 }, fundUnitsShown: false },
    tonghuashun: { ordinaryOrders: 0, conditionalOrders: 0, cashChangeCents: 1, cashDifferenceToleranceCentsInclusive: 1,
      origin: null, differenceAcceptedForReconciliation: true, doNotBook: true, displayedCostsMilliCNYByCode: { '001234': 1012 } },
  }
  change(declaration, inputs, observed, prior)
  files['observation.json'] = JSON.stringify(observed)
  files['clarification-1.json'] = JSON.stringify({ ...prior, parentSha256: sha256(files['observation.json']) })
  files['preview-input.json'] = JSON.stringify(inputs)
  declaration.artifacts = Object.fromEntries(Object.entries(files).map(([key, raw]) => [key, sha256(raw)]))
  files['clarification-2.json'] = JSON.stringify(declaration)
  const pins = { use: 'r6_validation', active: true, conflictFree: true,
    currentDeclarationSha256: sha256(files['clarification-2.json']) }
  return [pins, { files, images }]
}

test('a dated holding sample survives midnight but cannot pass the channel receipt gate', () => {
  const [pins, record] = validationSample()
  assert.deepEqual(inspectValidationInputs(pins, record), {
    matched: true, scope: 'isolated_holdings_only', observationDay: '2026-01-01',
    currentReview: false, planAuthority: false, allowWrites: false, gaps: [],
  })
  assert.equal(inspectChannelReceipts(pins, record).matched, false)
  for (const patch of [{ use: 'production' }, { active: false }, { conflictFree: undefined },
    { currentDeclarationSha256: 'b'.repeat(64) }])
    assert.equal(inspectValidationInputs({ ...pins, ...patch }, record).matched, false)
  for (const name of Object.keys(record.files)) {
    const other = structuredClone(record)
    other.files[name] += ' '
    assert.equal(inspectValidationInputs(pins, other).matched, false)
  }
  record.images.tonghuashun = record.images.alipay
  assert.deepEqual(inspectValidationInputs(pins, record).gaps, ['IMAGE'])
})

test('even a repinned sample cannot replace the observed holdings or turn a cash difference into an entry', () => {
  const ap = g => g[0].extraction.rows[1].fields
  const th = g => g[1].extraction.rows[1].fields
  for (const change of [
    (_, g) => { ap(g).marketValue += 0.01 },
    (_, g) => { ap(g).holdingPnl = null },
    (_, g) => { th(g).symbol = '1234' },
    (_, g) => { th(g).quantity++ },
    (_, g) => { th(g).currentPrice += 0.0001 },
    (_, g) => { th(g).avgCost = '1.012' },
    (_, g, o) => { th(g).currentPrice = 2; o.tonghuashun.rows[0][4] = 2000 },
    (_, g, o) => { th(g).availableQuantity = 9; o.tonghuashun.rows[0][2] = 9 },
    (_, g, o) => { g[0].extraction.rows[0].fields.totalAssets = 15; o.alipay.totalCents = 1500 },
    (_, g, o) => { o.alipay.rows[0][1]++ },
    (_, g, o, p) => { p.tonghuashun.doNotBook = false },
    (_, g, o, p) => { p.tonghuashun.cashDifferenceToleranceCentsInclusive = 0 },
    (_, g, o, p) => { p.tonghuashun.conditionalOrders = 1 },
    (_, g, o, p) => { p.both.noPendingTrades = false },
    (_, g, o) => { th(g).symbol = 1234; o.tonghuashun.rows[0][0] = 1234 },
    (_, g, o) => { th(g).quantity = '10'; o.tonghuashun.rows[0][1] = '10' },
    (_, g, o) => {
      const rows = g[0].extraction.rows
      rows[1].fields.marketValue = 5
      o.alipay.rows[1][1] = 500
      rows.push(structuredClone(rows[1]))
      o.alipay.rows.push([...o.alipay.rows[1]])
    },
  ]) assert.equal(inspectValidationInputs(...validationSample(change)).matched, false)
})

test('a replacement declaration cannot silently refresh time, infer units, or authorize writes', () => {
  for (const change of [
    d => { d.trade = true },
    d => { d.renewOrderOrConsentWindow = true },
    d => { d.expiresOn.pop() },
    d => { d.issuePlanPermission = true },
    d => { d.approvedEvidenceDayCST = '2026-01-02' },
    (_, groups) => { groups[1].imageClock = '15:00' },
    (_, groups) => { groups[0].extraction.rows[1].fields.quantity = 1 },
    (_, groups) => { groups[1].extraction.rows[1].fields.accountId = 'alipay' },
    (_, groups) => { groups[1] = groups[0] },
  ]) assert.equal(inspectValidationInputs(...validationSample(change)).matched, false)
})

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

function operationSample(source = sample()) {
  const {pins, record} = source
  for (const channel of ['alipay','tonghuashun']) {
    const {reviewId, operationId, sessionType} = pins[channel]
    const transition = sessionType === T_SESSION
    const type = transition ? T_SESSION : 'daily_portfolio_review'
    const input = transition ? {portfolioId:'capture-a', ledgerId:'capture-b'} :
      channel === 'alipay' ? {sessionType, currentAdviceIdentity:'advice'} : {sessionType, brokerWorkflow:true}
    const result = transition ? {reviewId, analysisOnly:true, executionEligible:false} : {reviewId, status:'completed'}
    const op = {id:operationId, operationId, operation_id:operationId, type, userId:'default', input, result,
      status:'completed', lifecycleStatus:'completed', completedAt:T_UTC, terminal:true, outcomeCategory:'completed',
      cancelRequested:false, progressPct:100, resultAvailability:'available'}
    const group = record[channel]
    change(group.detail, d => Object.assign(d.operation, {type, completedAt:T_UTC, progressPct:100, cancelRequested:false,
      inputJson:JSON.stringify(input), resultJson:JSON.stringify(result)}))
    group.operation = {...group.detail, path:'/api/v1/operations/'+operationId+'?userId=default',
      body:JSON.stringify(op)}
  }
  return source
}

test('both operation GETs must independently link back to the matching review and account', () => {
  const valid = {scope:'review-operation-links-only',matched:true,gaps:[]}
  for (const base of [sample, transitionSample]) {
    const {pins, record} = operationSample(base())
    assert.deepEqual(inspectOperations(pins, record), valid)
    for (const channel of ['alipay','tonghuashun']) {
      const task = JSON.parse(record[channel].operation.body)
      for (const wrong of [
        {path:'/api/v1/operations/latest?userId=default'}, {method:'POST'}, {redirected:true},
        {status:403}, {contentType:'text/plain'}, {body:'never-log-this'}, {body:'null'},
      ]) {
        const copy = structuredClone(record)
        Object.assign(copy[channel].operation, wrong)
        assert.equal(inspectOperations(pins, copy).matched, false)
      }
      for (const bad of [
        {id:'other'}, {operationId:'other'}, {operation_id:'other'}, {type:'alipay_restricted_current_advice_review'},
        {userId:'other'}, {status:'failed'}, {lifecycleStatus:'running'}, {progressPct:99}, {terminal:false},
        {outcomeCategory:'failed'}, {cancelRequested:true}, {resultAvailability:'none'}, {completedAt:T_OTHER_UTC}, {input:{}},
        {input:{sessionType:'manual', brokerWorkflow:true, currentAdviceIdentity:'advice'}},
        {input:{...task.input, currentAdviceIdentity:[]}},
        {input:{...task.input, oneClickContext:{volatilityWorkflowSchemaVersion:1}}},
        {result:{...task.result,reviewId:'other'}}, {result:{...task.result,status:'failed'}},
      ]) {
        const copy = structuredClone(record)
        change(copy[channel].operation, op => Object.assign(op,bad))
        assert.equal(inspectOperations(pins, copy).matched, false, channel+':'+Object.keys(bad)[0])
      }
      for (const bad of [{type:'other'}, {progressPct:80}, {cancelRequested:true},
        {inputJson:'{}'}, {resultJson:'{}'}, {completedAt:T_OTHER_UTC}]) {
        const copy = structuredClone(record)
        change(copy[channel].detail, d => Object.assign(d.operation,bad))
        assert.equal(inspectOperations(pins, copy).matched, false)
      }
      const copy = structuredClone(record)
      delete copy[channel].operation
      assert.equal(inspect(pins,copy).matched,true)
      assert.equal(inspectOperations(pins,copy).matched,false)
    }
    change(record.tonghuashun.workflow, w => { w.reviewId = 'other' })
    assert.equal(inspectOperations(pins,record).matched,false)
  }
})

test('operation readback rejects conflicting or placeholder capture bindings, even on both sides', () => {
  const {pins,record} = operationSample(transitionSample())
  for (const [key,value] of [['ledgerId','capture-a'], ['portfolioId','LATEST'], ['brokerWorkflow',true]]) {
    const copy = structuredClone(record)
    change(copy.alipay.operation, op => { op.input[key] = value })
    change(copy.alipay.detail, d => { d.operation.inputJson = JSON.stringify(JSON.parse(copy.alipay.operation.body).input) })
    assert.deepEqual(inspectOperations(pins,copy).gaps, ['alipay:OPERATION_INPUT'])
  }
  change(record.alipay.operation, op => { op.result.orderCreateAllowed = true })
  assert.deepEqual(inspectOperations(pins,record).gaps, ['alipay:OPERATION_RESULT'])
})

function receiptCli(t, mode, pins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'readback-ops-'))
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}))
  const filename = path.join(dir,'pins.json')
  fs.writeFileSync(filename, JSON.stringify(pins), {flag:'wx',mode:0o600})
  return input => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('readback.mjs', import.meta.url)), mode, filename],
      {input,encoding:'utf8',timeout:5000})
    assert.doesNotMatch(r.stdout+r.stderr, SILENT)
    assert.doesNotMatch(r.stdout+r.stderr, /private-receipt-|never-log-this|capture-a|o-tonghuashun/)
    return r
  }
}

test('run receipt CLI emits only the verdict and refuses malformed or partial input', t => {
  const { pins, record } = pairedReceipts(true)
  const run = receiptCli(t, '--channel-receipts', pins)
  const ok = run(JSON.stringify(record))
  assert.equal(ok.status, 0)
  assert.deepEqual(JSON.parse(ok.stdout), {scope:'first-and-repeat-receipts-only', matched:true, gaps:[]})
  delete record.tonghuashun.repeat
  const refused = run(JSON.stringify(record))
  assert.equal(refused.status, 1)
  assert.deepEqual(JSON.parse(refused.stdout).gaps, ['tonghuashun:repeat:RUN_RESPONSE'])
  assert.equal(run('never-log-this').status, 2)
})

test('operations CLI refuses changed transition authority without exposing the task', t => {
  const {pins, record} = operationSample(transitionSample())
  const run = receiptCli(t, '--operations', pins)
  const ok = run(JSON.stringify(record))
  assert.equal(ok.status,0)
  assert.equal(JSON.parse(ok.stdout).scope, 'review-operation-links-only')
  change(record.alipay.operation, op => { op.result.executionEligible = true })
  const refused = run(JSON.stringify(record))
  assert.equal(refused.status,1)
  assert.deepEqual(JSON.parse(refused.stdout).gaps, ['alipay:OPERATION_RESULT'])
  assert.equal(run('never-log-this').status,2)
})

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

// ---- 同花顺跨批成交连续性：期望只来自独立 pins，响应只被核验 ----
import { inspectContinuity } from './readback.mjs'

const C_BATCHES = ['hx-0606', 'hx-0607']
const C_ORDERS = ['d-a-parent', 'd-b-child', 'd-b-parent']
const C_FILLS = ['t-a-buy', 't-b-buy', 't-b-sell']
const C_PAIRS = [{ parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:100 }]
const C_FEES = 1500
const C_DRAFTS = 2
const C_AUDIT = 'e'.repeat(64)
const SILENT_C = /hx-0606|hx-0607|d-a-parent|d-b-parent|d-b-child|t-a-buy|t-b-buy|t-b-sell|draft-1|draft-2|d-other|position_snapshot|非业务展示/

function continuityReport(spec) {
  return {
    decisionSummary:{ portfolioActionSummary:{ account:'tonghuashun' } },
    volatilityAudit:{
      digest:C_AUDIT,
      sources:{ reviewBatches:[...spec.batches], orderIds:[...spec.orders], fillIds:[...spec.fills],
        reconciliationIds:[] },
      historicalPairs:spec.pairs.map(pair => ({ ...pair })),
      historicalFees:spec.fees, frozen:0, reserved:0, reservedFees:0,
    },
    reconciliation:{
      confirmedFacts:{ historicalFillsAlreadyIncludedInSnapshot:true, doNotReplayHistoricalFills:true },
      reconciliationDifferences:[{ scope:'position_snapshot', detail:'display-only' }],
    },
    manualOrderDrafts:{ actionableOrders:Array.from({ length:spec.drafts },
      (_, n) => ({ id:'draft-' + (n + 1) })) },
    executionBoundary:{ canCreateOrder:false, autoTradeUnlocked:false },
  }
}

function continuitySample(over = {}) {
  const spec = {
    batches: over.batches || C_BATCHES, orders: over.orders || C_ORDERS,
    fills: over.fills || C_FILLS, pairs: over.pairs || C_PAIRS,
    fees: over.fees === undefined ? C_FEES : over.fees,
    drafts: over.drafts === undefined ? C_DRAFTS : over.drafts,
  }
  const { pins, record } = sample()
  const report = continuityReport(spec)
  const reportJson = JSON.stringify(report)
  pins.tonghuashun = { ...pins.tonghuashun, continuity:{
    reportSha256:sha256(reportJson), auditDigest:C_AUDIT,
    reviewBatches:[...spec.batches], orderIds:[...spec.orders], fillIds:[...spec.fills],
    historicalPairs:spec.pairs.map(pair => ({ ...pair })),
    historicalFees:spec.fees, draftCount:spec.drafts } }
  change(record.tonghuashun.detail, d => { d.report = report; d.reportJson = reportJson })
  return { pins, record, spec }
}

function linkedSample(transition = false, batch = 144) {
  const { pins, record } = continuitySample()
  const { plan } = JSON.parse(fs.readFileSync(new URL(`./bplus/assembly-${batch}.json`, import.meta.url), 'utf8'))
  for (const pair of [pins, record]) {
    pair.ledger = plan.contract.rows.sha256
    pair.backend = plan.C.digest
  }
  if (transition) {
    const alt = transitionSample()
    pins.alipay = alt.pins.alipay
    record.alipay = alt.record.alipay
  }
  return operationSample({ pins, record })
}

function pairedReceipts(transition = false, batch = 151) {
  const { pins, record } = linkedSample(transition, batch)
  for (const channel of ['alipay', 'tonghuashun']) {
    const p = pins[channel], group = record[channel], broker = channel === 'tonghuashun'
    const analysis = !broker && transition
    const idempotencyKey = 'private-receipt-' + channel
    const { reviewId, operationId, userId, sessionType } = p
    const bundle = { schemaVersion:'fams.volatility-single-confirmation.v1', userId, sessionType,
      captures:['holdings','trades','ordinaryOrders','conditionalOrders'].map(role => ({
        role, captureId:role === 'holdings' ? 'holdings-a' : null,
        capture:role === 'holdings' ? {id:'holdings-a', sha256:sha256('sample'), rows:[]} : null,
      })),
      zeroConfirmations:{newTrades:true, ordinaryOrders:true, conditionalOrders:true} }
    const lease = {leaseOwner:null, leaseToken:null, leaseExpiresAt:null}
    const boundary = { mode:'monitor_and_draft_only', planDraftOnly:true, userMustExecuteInBroker:true,
      formalTradingUnlocked:false, autoTradeUnlocked:false, canCreateOrder:false, orderCreateAllowed:false,
      brokerConnectionAvailable:false }
    bundle.executionBoundary = boundary
    const checkHash = sha256(JSON.stringify(bundle))
    const singleConfirmation = {confirmedAt:T_UTC, confirmedBy:'user'}
    const confirmation = { confirmed:true, acknowledgedDraftOnly:true, ...singleConfirmation, checkHash }
    const flags = {zeroNewTradesConfirmed:true, zeroOrdinaryOrdersConfirmed:true, zeroConditionalOrdersConfirmed:true}
    const req = analysis ? { portfolioId:'capture-a', ledgerId:'capture-b', ledgerSha256:sha256('capture-b'),
      portfolioSha256:sha256('portfolio'),
      analysisOnly:true, unchanged:true } : { userId, sessionType, idempotencyKey,
        ...(broker ? { confirmation, ...flags } : { portfolioChangedSinceLastCapture:false }) }
    const requestBody = JSON.stringify(req)
    p.requestSha256 = sha256(requestBody)
    change(group.detail, d => Object.assign(d.operation, lease, { idempotencyKey }))
    change(group.operation, d => Object.assign(d, lease))
    if (broker) for (const res of [group.detail, group.operation]) change(res, d => {
      const input = d.input ?? JSON.parse(d.operation.inputJson)
      input.oneClickContext = {singleConfirmation:{...singleConfirmation, checkHash}, singleConfirmationMode:true,
        volatilityWorkflowSchemaVersion:'fams.volatility-workflow.v1', hostVisionOnly:true, executionBoundary:boundary}
      input.brokerReconciliationInput = {holdingsCaptureId:'holdings-a', ...flags, singleConfirmation, persist:false}
      if (!d.input) d.operation.inputJson = JSON.stringify(input)
    })
    const path = analysis ? '/api/v1/positions/allocation-plan/default/review'
      : broker ? '/api/v1/daily-reviews/run' : '/api/v1/daily-reviews/alipay-one-click/run'
    for (const reused of [false, true]) {
      const result = analysis ? { operationId, reviewId } : broker
        ? { kind:'workflow_run', schemaVersion:'fams.volatility-workflow.v1', status:reused ? 'completed' : 'queued',
          id:operationId, operationId, operation_id:operationId, reviewId, idempotencyKey, executionBoundary:boundary,
          preflight:{singleConfirmationAccepted:true, confirmationRequest:{required:true, mode:'single_confirmation',
            expiresInSeconds:900, checkHash, bundle}} }
        : { started:true, review:{ id:reviewId, operationId, userId, sessionType, status:'completed' },
          operation:{ id:operationId, userId, idempotencyKey, status:'completed' } }
      group[reused ? 'repeat' : 'first'] = { method:'POST', path, redirected:false, status:200,
        requestBody, contentType:'application/json', body:JSON.stringify({ ...result, reused }) }
    }
  }
  return { pins, record }
}

test('first and repeat are bound to separate intents and the same two operation links', () => {
  for (const transition of [false, true]) {
    const {pins, record} = pairedReceipts(transition)
    assert.deepEqual(inspectChannelReceipts(pins, record),
      {scope:'first-and-repeat-receipts-only', matched:true, gaps:[]})
    for (const channel of ['alipay','tonghuashun']) for (const slot of ['first','repeat']) {
      for (const mutate of [
        r => { r.path = '/api/v1/daily-reviews/latest' },
        r => { r.status = 409 },
        r => { r.redirected = true },
        r => { r.requestBody += ' ' },
        r => { r.body = '{' },
        r => change(r, b => { b.reused = !b.reused }),
        r => change(r, b => { if (b.review) b.review.operationId = 'other'; else b.operationId = 'other' }),
      ]) {
        const copy = structuredClone(record)
        mutate(copy[channel][slot])
        assert.equal(inspectChannelReceipts(pins, copy).matched, false)
      }
    }
    change(record.tonghuashun.operation, op => { op.result.reviewId = pins.alipay.reviewId })
    assert(!inspectChannelReceipts(pins, record).matched)
  }
})

test('recorded consent must agree with the command on both GETs, even when IDs match', () => {
  const {pins,record} = pairedReceipts(true)
  change(record.tonghuashun.operation, op => { op.input.oneClickContext.singleConfirmation.confirmedBy = 'other' })
  assert(inspectChannelReceipts(pins,record).gaps.includes('tonghuashun:first:BROKER_CONFIRMATION'))
  change(record.tonghuashun.detail, row => {
    const input = JSON.parse(row.operation.inputJson)
    input.oneClickContext.executionBoundary.autoTradeUnlocked = true
    row.operation.inputJson = JSON.stringify(input)
  })
  assert(inspectChannelReceipts(pins,record).gaps.includes('tonghuashun:repeat:BROKER_BOUNDARY'))
})

test('a completed receipt cannot retain a lease or omit its release evidence', () => {
  for (const channel of ['alipay','tonghuashun']) for (const slot of ['operation','detail']) {
    for (const field of ['leaseOwner','leaseToken','leaseExpiresAt']) {
      const {pins,record} = pairedReceipts(true)
      change(record[channel][slot], d => { (d.operation ?? d)[field] = field === 'leaseExpiresAt' ? undefined : 'active' })
      assert(!inspectChannelReceipts(pins,record).matched, channel + ':' + slot + ':' + field)
    }
  }
})

test('both GETs must preserve the exact reconciliation that the user confirmed', () => {
  for (const slot of ['operation','detail']) for (const mutate of [
    x => { x.zeroNewTradesConfirmed = false }, x => { delete x.zeroOrdinaryOrdersConfirmed },
    x => { x.zeroConditionalOrdersConfirmed = false }, x => { x.holdingsCaptureId = 'other' },
    x => { x.tradesCaptureId = 'extra' }, x => { x.singleConfirmation.confirmedBy = 'other' },
    x => { x.persist = true },
  ]) {
    const {pins,record} = pairedReceipts()
    change(record.tonghuashun[slot], d => {
      const input = d.input ?? JSON.parse(d.operation.inputJson)
      mutate(input.brokerReconciliationInput)
      if (!d.input) d.operation.inputJson = JSON.stringify(input)
    })
    assert(!inspectChannelReceipts(pins,record).matched, slot)
  }
})

test('neither broker response can change the confirmed source bundle underneath its hash', () => {
  for (const slot of ['first','repeat']) {
    const {pins,record} = pairedReceipts()
    change(record.tonghuashun[slot], d => { d.preflight.confirmationRequest.bundle.captures[0].capture.rows.push({}) })
    assert(!inspectChannelReceipts(pins,record).matched, slot)
  }
})

test('explicit broker constraints must agree with the selected bundle, including for repinned requests', () => {
  for (const extra of [{holdingsCaptureId:'holdings-a'}, {holdingsCaptureId:'other'}, {zeroNewTradesConfirmed:false}]) {
    const {pins,record} = pairedReceipts()
    const group = record.tonghuashun
    group.first.requestBody = group.repeat.requestBody = JSON.stringify({...JSON.parse(group.first.requestBody), ...extra})
    pins.tonghuashun.requestSha256 = sha256(group.first.requestBody)
    assert.equal(inspectChannelReceipts(pins,record).matched, extra.holdingsCaptureId === 'holdings-a')
  }
})

test('a named prior transition may not alias latest or the resulting operation', () => {
  for (const reuseFromOperationId of ['prior-id', 'LATEST', 'self']) {
    const {pins,record} = pairedReceipts(true)
    const group = record.alipay
    const req = JSON.parse(group.first.requestBody)
    delete req.ledgerId
    delete req.ledgerSha256
    req.reuseFromOperationId = reuseFromOperationId === 'self' ? pins.alipay.operationId : reuseFromOperationId
    group.first.requestBody = group.repeat.requestBody = JSON.stringify(req)
    pins.alipay.requestSha256 = sha256(group.first.requestBody)
    assert.equal(inspectChannelReceipts(pins,record).matched, reuseFromOperationId === 'prior-id')
  }
})

test('confirmation, key or boundary drift cannot become accepted by returning 200', () => {
  for (const mutate of [
    b => { b.kind = 'workflow_confirmation_required' },
    b => { b.executionBoundary.canCreateOrder = true },
    b => { b.preflight.confirmationRequest.checkHash = sha256('another') },
    b => { b.idempotencyKey = 'other' },
  ]) {
    const {pins,record} = pairedReceipts()
    change(record.tonghuashun.first, mutate)
    assert(!inspectChannelReceipts(pins, record).matched)
  }
  const {pins,record} = pairedReceipts()
  change(record.alipay.first, b => { b.started = false })
  assert(!inspectChannelReceipts(pins,record).matched)
  assert(!inspectChannelReceipts(pins,linkedSample(false,151).record).matched)
  assert.deepEqual(inspectChannelReceipts(linkedSample(false,144).pins,record).gaps, ['BUILD'])
})

test('serving guard checks the build and both historical bindings before any GET', async () => {
  const { originalTarget } = await import('./readback.mjs')
  const { verifyServed } = await import('./served-readback.mjs')
  const { pins } = linkedSample(true, 185)
  const loaded = { backend:pins.backend, ledger:pins.ledger }
  assert.equal(originalTarget(pins, loaded).C.digest, pins.backend)
  for (const change of [
    input => { input.loaded.backend = '1'.repeat(64) },
    input => { input.loaded.ledger = '2'.repeat(64) },
    input => { input.pins = linkedSample(true, 175).pins },
    input => { input.pins = linkedSample(false, 185).pins },
    input => { input.pins.alipay.userId = 'other' },
    input => { input.pins.alipay.reviewId = 'latest' },
    input => { input.pins.tonghuashun.operationId = '../other' },
    input => { input.pins.tonghuashun.reviewId = input.pins.alipay.reviewId },
    input => { input.pins.alipay.ledgerDigest = input.loaded.ledger },
    input => { input.pins.tonghuashun.continuity.fillIds = [] },
  ]) {
    const input = structuredClone({ pins, loaded })
    change(input)
    assert.equal(originalTarget(input.pins, input.loaded), null)
    assert.deepEqual(await verifyServed(input),
      { scope:'185-served-history-only', matched:false, phase:'target', requests:0 })
  }
  assert.equal((await verifyServed({ pins, loaded })).requests, 0)
})

test('340 field receipts are pinned to this release, not a retained history or a second first receipt', async () => {
  const { checkCurrent } = await import('./field-entry.mjs')
  const { pins, record } = pairedReceipts(true, 340)
  const old = pairedReceipts(true, 242)
  assert(checkCurrent(pins, record).matched)
  assert(!checkCurrent(old.pins, old.record).matched)
  assert(!checkCurrent(pins, old.record).matched)
  for (const channel of ['alipay', 'tonghuashun']) {
    const wrong = structuredClone(record)
    wrong[channel].repeat = wrong[channel].first
    assert(!checkCurrent(pins, wrong).matched)
    delete wrong[channel].repeat
    assert(!checkCurrent(pins, wrong).matched)
  }
})

for (const release of [323,328,330,331,336,337,338,339,340]) test(`${release} selects its own ledger and retains R only with the corresponding build`, async () => {
  const { originalTarget } = await import('./readback.mjs')
  const { inspectRetainedHistory } = await import('./legacy-history.mjs')
  const { pins, record } = pairedReceipts(true, release)
  const loaded = { backend:pins.backend, ledger:pins.ledger }
  const plan = originalTarget(pins, loaded, release)
  assert(plan.transitionAction)
  assert(inspectOriginalReceipts(pins, record, release).matched)
  assert.equal(inspectRetainedHistory(pins, record), 'RETAINED_BUILD')
  const rollback = { ...pins, backend:plan.R.digest }
  assert.equal(inspectRetainedHistory(rollback, record), 'EXPECTATION')
  if (release === 328) {
    const other = pairedReceipts(true, 323)
    assert.equal(other.pins.backend,pins.backend)
    assert.notEqual(other.pins.ledger,pins.ledger)
    assert.equal(originalTarget(pins, loaded, 323), null)
    assert.equal(originalTarget(other.pins, loaded, 328), null)
    assert.equal(originalTarget(other.pins, { ...loaded, ledger:other.pins.ledger }, 328), null)
    assert(plan.transitionAction.taskStatus && plan.transitionAction.reviewProgress)
  }
  if (release === 331) {
    const stale = pairedReceipts(true, 330)
    assert.equal(stale.pins.backend,pins.backend)
    assert.notEqual(stale.pins.ledger,pins.ledger)
    assert.equal(originalTarget(stale.pins, loaded, release), null)
    assert.equal(originalTarget(pins, loaded, 330), null)
    assert(plan.transitionAction.lifecycle)
  }
  if (release === 336) {
    assert(plan.transitionAction.detailSql && plan.transitionAction.positionsEntry)
    assert.equal(plan.slots.C.files,2161)
    assert.equal(plan.slots.R.files,2805)
  }
  if (release === 337) assert(plan.transitionAction.reviewPage)
  if (release === 338) assert(plan.transitionAction.reviewDetail)
  if (release === 339) assert(plan.transitionAction.readerInit)
  if (release === 340) assert(plan.transitionAction.archiveStore)
  const prior = release === 340 ? [242,317,323,328,330,331,336,337,338,339] :
    release === 339 ? [242,317,323,328,330,331,336,337,338] :
    release === 338 ? [242,317,323,328,330,331,336,337] :
    release === 337 ? [242,317,323,328,330,331,336] :
    release === 336 ? [242,317,323,328,330,331] : release >= 330 ? [242,317,323,328] : [242,317]
  for (const previous of prior) {
    const old = pairedReceipts(true, previous)
    assert.notEqual(old.pins.backend, pins.backend)
    assert.notEqual(old.pins.ledger, pins.ledger)
    assert.equal(originalTarget(pins, loaded, previous), null)
    assert.equal(originalTarget(old.pins, loaded, release), null)
    assert(!inspectOriginalHistory(pins, old.record, release).matched)
  }
  assert.equal(originalTarget(pins, loaded, String(release)), null)
  const broken = structuredClone(record)
  change(broken.tonghuashun.detail, d => { delete d.report.volatilityAudit })
  assert(!inspectOriginalHistory(pins, broken, release).matched)
})

test('317 keeps the 242 history but cannot borrow its installation or rollback identity', async () => {
  const { originalTarget } = await import('./readback.mjs')
  const { inspectRetainedHistory } = await import('./legacy-history.mjs')
  const old = pairedReceipts(true, 242)
  const { pins, record } = pairedReceipts(true, 317)
  const loaded = { backend:pins.backend, ledger:pins.ledger }
  const plan = originalTarget(pins, loaded, 317)
  assert(plan.transition)
  assert.notEqual(pins.backend, old.pins.backend)
  assert.notEqual(pins.ledger, old.pins.ledger)
  assert.equal(originalTarget(pins, loaded, 242), null)
  assert.equal(originalTarget(old.pins, loaded, 317), null)
  assert.equal(originalTarget(pins, loaded, '317'), null)
  assert(inspectOriginalReceipts(pins, record, 317).matched)
  assert(!inspectOriginalHistory(pins, old.record, 317).matched)
  const missing = structuredClone(record)
  change(missing.tonghuashun.detail, d => { delete d.report.volatilityAudit })
  assert(!inspectOriginalHistory(pins, missing, 317).matched)
  assert.equal(inspectRetainedHistory(pins, record), 'RETAINED_BUILD')
  const rollback = { ...pins, backend:plan.R.digest }
  assert.equal(inspectRetainedHistory({ ...rollback, ledger:old.pins.ledger }, record), 'RETAINED_BUILD')
  assert.equal(inspectRetainedHistory(rollback, record), 'EXPECTATION')
})

test('242 shares the backend but not the ledger or the web target with 185', async () => {
  const { originalTarget } = await import('./readback.mjs')
  const { verifyServed } = await import('./served-readback.mjs')
  const current = pairedReceipts(true, 242), old = pairedReceipts(true, 185)
  const { pins, record } = current
  const loaded = { backend:pins.backend, ledger:pins.ledger }
  assert.equal(pins.backend, old.pins.backend)
  assert.notEqual(pins.ledger, old.pins.ledger)
  assert(originalTarget(pins, loaded, 242).transition)
  assert.equal(originalTarget(pins, loaded), null)
  assert.equal(originalTarget(pins, loaded, '242'), null)
  for (const verify of [inspectOriginalHistory, inspectOriginalReceipts]) {
    assert(verify(pins, record, 242).matched)
    assert(!verify(old.pins, old.record, 242).matched)
    assert(!verify(pins, old.record, 242).matched)
    assert(!verify(pins, record).matched)
    const issue = pairedReceipts(false, 242)
    assert.deepEqual(verify(issue.pins, issue.record, 242).gaps, ['alipay:ORIGINAL_TRANSITION_REQUIRED'])
  }
  const drift = { pins, loaded:{ ...loaded, ledger:old.pins.ledger } }
  assert.deepEqual(await verifyServed(drift, 242),
    { scope:'242-served-history-only', matched:false, phase:'target', requests:0 })
})

test('185 requires the transition, matching build, history and both receipts', () => {
  const sample = pairedReceipts(true, 185)
  const prior = pairedReceipts(true, 175)
  const issuance = pairedReceipts(false, 185)
  for (const validate of [inspectOriginalHistory, inspectOriginalReceipts]) {
    assert.deepEqual(validate(sample.pins, sample.record).gaps, [])
    assert.deepEqual(validate(prior.pins, prior.record).gaps, ['BUILD'])
    assert.deepEqual(validate(issuance.pins, issuance.record).gaps, ['alipay:ORIGINAL_TRANSITION_REQUIRED'])
    assert(!validate(sample.pins, prior.record).matched)
  }
  const { pins, record } = sample
  const changed = structuredClone(pins)
  changed.tonghuashun.continuity.reportSha256 = 'd'.repeat(64)
  assert(!inspectOriginalReceipts(changed, record).matched)
  record.tonghuashun.repeat.status = 409
  assert(inspectOriginalHistory(pins, record).matched)
  assert(!inspectOriginalReceipts(pins, record).matched)
})

test('175 and 151 cannot borrow history or first/repeat evidence from one another', () => {
  for (const transition of [false, true]) {
    const current = pairedReceipts(transition, 175)
    const prior = pairedReceipts(transition, 151)
    for (const [read, oldRead] of [[inspectSleeveHistory, inspectChannelHistory],
      [inspectSleeveReceipts, inspectChannelReceipts]]) {
      assert(read(current.pins, current.record).matched)
      assert.deepEqual(read(prior.pins, prior.record).gaps, ['BUILD'])
      assert.deepEqual(oldRead(current.pins, current.record).gaps, ['BUILD'])
      assert(!read(current.pins, prior.record).matched)
      for (const key of ['ledger', 'backend']) {
        assert.deepEqual(read({ ...current.pins, [key]:prior.pins[key] }, current.record).gaps, ['BUILD'])
      }
    }
    current.record.tonghuashun.repeat.status = 409
    assert(!inspectSleeveReceipts(current.pins, current.record).matched)
  }
})

test('channel receipt requires the new ledger even though backend code is identical', () => {
  for (const transition of [false, true]) {
    const older = linkedSample(transition)
    const revised = linkedSample(transition, 151)
    assert.equal(revised.pins.backend, older.pins.backend)
    assert.notEqual(revised.pins.ledger, older.pins.ledger)
    assert.equal(inspectChannelHistory(revised.pins, revised.record).matched, true)
    assert.deepEqual(inspectChannelHistory(older.pins, older.record).gaps, ['BUILD'])
    assert.deepEqual(inspectLinkedHistory(revised.pins, revised.record).gaps, ['BUILD'])
    assert(!inspectChannelHistory(revised.pins, older.record).matched)
    delete revised.record.tonghuashun.operation
    assert(!inspectChannelHistory(revised.pins, revised.record).matched)
  }
})

test('joint history cannot combine an unrelated task and a separate good audit', () => {
  for (const transition of [false,true]) {
    const { pins, record } = linkedSample(transition)
    assert.deepEqual(inspectLinkedHistory(pins, record), {scope:'linked-history-only',matched:true,gaps:[]})
    const badTask = structuredClone(record)
    change(badTask.tonghuashun.operation, op => { op.result.reviewId = pins.alipay.reviewId })
    const badAudit = structuredClone(record)
    change(badAudit.tonghuashun.detail, d => { d.report.volatilityAudit.historicalFees++ })
    assert(inspectOperations(pins, badAudit).matched)
    assert(inspectContinuity(pins, badTask).matched)
    assert.deepEqual(inspectLinkedHistory(pins, badTask).gaps, ['tonghuashun:OPERATION_RESULT'])
    assert(!inspectLinkedHistory(pins, badAudit).matched)
    for (const key of ['ledger','backend']) {
      const wrong = { [key]:'8'.repeat(64) }
      assert.deepEqual(inspectLinkedHistory({...pins,...wrong}, {...record,...wrong}).gaps, ['BUILD'])
      assert.deepEqual(inspectLinkedHistory(pins, {...record,...wrong}).gaps, ['BUILD'])
    }
  }
})

function expectContinuityGap(code, mutate, options = {}) {
  const { pins, record } = continuitySample()
  const doc = JSON.parse(record.tonghuashun.detail.body)
  mutate(doc, pins, record)
  if (options.reseal !== false) {
    doc.reportJson = JSON.stringify(doc.report)
    pins.tonghuashun.continuity.reportSha256 = sha256(doc.reportJson)
  }
  if (options.detail !== false) record.tonghuashun.detail.body = JSON.stringify(doc)
  const result = inspectContinuity(pins, record)
  assert(!result.matched, code)
  assert.equal(result.scope, 'volatile-history-readback-only')
  const want = options.projection === null ? 'tonghuashun:' + code
    : 'tonghuashun:' + (options.projection || 'report') + ':' + code
  assert(result.gaps.includes(want), code + ' -> ' + result.gaps.join(','))
  assert.doesNotMatch(JSON.stringify(result), SILENT_C)
  return result
}

function expectPinGap(code, mutate) {
  const { pins, record } = continuitySample()
  mutate(pins.tonghuashun.continuity, pins)
  const result = inspectContinuity(pins, record)
  assert(!result.matched, code)
  assert.deepEqual(result.gaps, ['tonghuashun:' + code], code + ' -> ' + result.gaps.join(','))
  assert.equal(result.scope, 'volatile-history-readback-only')
  assert.doesNotMatch(JSON.stringify(result), SILENT_C)
}

test('continuity accepts the pinned history chain on both projections', () => {
  const { pins, record } = continuitySample()
  assert.deepEqual(inspectContinuity(pins, record),
    { scope:'volatile-history-readback-only', matched:true, gaps:[] })
  assert.deepEqual(inspect(pins, record),
    { scope:'projection-identity-only', matched:true, gaps:[] })
})

test('continuity ignores display-only fields and allows more batches, fills and pairs', () => {
  const { pins, record } = continuitySample()
  change(record.tonghuashun.detail, d => {
    d.displayNote = '非业务展示'
    d.report.displayNote = '非业务展示'
    d.report.volatilityAudit.displayNote = '非业务展示'
    d.report.reconciliation.confirmedFacts.displayNote = '非业务展示'
    d.report.manualOrderDrafts.actionableOrders[0].displayNote = '非业务展示'
    d.report.executionBoundary.displayNote = '非业务展示'
  })
  assert.deepEqual(inspectContinuity(pins, record).gaps, [])
  const wide = continuitySample({
    batches:['hx-0606', 'hx-0607', 'hx-0608'],
    orders:['d-a-parent', 'd-b-child', 'd-b-parent', 'd-c-parent', 'd-c-child'],
    fills:['t-a-buy', 't-b-buy', 't-b-sell', 't-c-buy', 't-c-sell'],
    pairs:[{ parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:100 },
      { parent:'d-c-parent', child:'d-c-child', batch:'hx-0608', filled:200 }],
    fees:2500, drafts:3,
  })
  assert.deepEqual(inspectContinuity(wide.pins, wide.record).gaps, [])
})

test('continuity routes on the base inspect and never accepts projection-identity-only', () => {
  const { pins, record } = continuitySample()
  record.backend = 'f'.repeat(64)
  assert.deepEqual(inspectContinuity(pins, record),
    { scope:'volatile-history-readback-only', matched:false, gaps:['BUILD'] })
  const alias = continuitySample()
  alias.pins.tonghuashun.reviewId = 'latest'
  const aliased = inspectContinuity(alias.pins, alias.record)
  assert.deepEqual(aliased.gaps, ['tonghuashun:EXPECTATION'])
  assert.equal(aliased.scope, 'volatile-history-readback-only')
  const channel = continuitySample()
  change(channel.record.tonghuashun.detail, d => {
    d.report.decisionSummary.portfolioActionSummary.account = 'alipay'
    d.reportJson = JSON.stringify(d.report)
  })
  const crossed = inspectContinuity(channel.pins, channel.record)
  assert(crossed.gaps.includes('tonghuashun:CHANNEL'))
  assert(!crossed.gaps.some(code => code.includes(':report:') || code.includes(':stored:')))
  assert.doesNotThrow(() => inspectContinuity(undefined, undefined))
  assert.equal(inspectContinuity(undefined, undefined).matched, false)
})

test('continuity pins must be exactly the eight keys with valid unique ids and scale', () => {
  for (const [code, mutate] of [
    ['CONTINUITY_PINS', (c, pins) => { delete pins.tonghuashun.continuity }],
    ['CONTINUITY_PINS', (c, pins) => { pins.tonghuashun.continuity = null }],
    ['CONTINUITY_PINS', (c, pins) => { pins.tonghuashun.continuity = [] }],
    ['CONTINUITY_PINS', (c, pins) => { pins.tonghuashun.continuity = 'x' }],
    ['CONTINUITY_PINS', c => { c.extra = 1 }],
    ['CONTINUITY_PINS', c => { delete c.draftCount }],
    ['CONTINUITY_PIN_DIGEST', c => { c.reportSha256 = 'E'.repeat(64) }],
    ['CONTINUITY_PIN_DIGEST', c => { c.auditDigest = 'e'.repeat(63) }],
    ['CONTINUITY_PIN_IDS', c => { c.reviewBatches = ['hx-0606', 'hx-0606'] }],
    ['CONTINUITY_PIN_IDS', c => { c.orderIds = ['d a parent', 'd-b-child', 'd-b-parent'] }],
    ['CONTINUITY_PIN_IDS', c => { c.fillIds = ['t-a-buy', 't-a-buy', 't-b-buy'] }],
    ['CONTINUITY_PIN_NUMBERS', c => { c.historicalFees = -1 }],
    ['CONTINUITY_PIN_NUMBERS', c => { c.historicalFees = 1.5 }],
    ['CONTINUITY_PIN_NUMBERS', c => { c.draftCount = '2' }],
    ['CONTINUITY_PIN_SCALE', c => { c.reviewBatches = ['hx-0606'] }],
    ['CONTINUITY_PIN_SCALE', c => { c.fillIds = ['t-a-buy', 't-b-buy'] }],
    ['CONTINUITY_PIN_SCALE', c => { c.historicalPairs = [] }],
    ['CONTINUITY_PIN_SCALE', c => { c.draftCount = 0 }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      parent:'d-b-child', child:'d-b-child' }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      parent:'d-unknown' }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      child:'d-unknown' }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      batch:'hx-0608' }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      filled:0 }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [{ ...c.historicalPairs[0],
      extra:1 }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [c.historicalPairs[0],
      { ...c.historicalPairs[0] }] }],
    ['CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [null] }],
  ]) expectPinGap(code, mutate)
})

test('continuity refuses a denied, frozen, mismatched or missing audit on both projections', () => {
  for (const [code, mutate] of [
    ['AUDIT_MISSING', d => { delete d.report.volatilityAudit }],
    ['AUDIT_MISSING', d => { d.report.volatilityAudit = null }],
    ['AUDIT_DENIED', d => { d.report.volatilityAudit.denied = 'REASON' }],
    ['AUDIT_DENIED', d => { d.report.volatilityAudit.denied = null }],
    ['AUDIT_DIGEST', d => { d.report.volatilityAudit.digest = 'f'.repeat(64) }],
    ['AUDIT_FROZEN', d => { d.report.volatilityAudit.frozen = 1 }],
    ['AUDIT_FROZEN', d => { d.report.volatilityAudit.reserved = 1 }],
    ['AUDIT_FROZEN', d => { d.report.volatilityAudit.reservedFees = 1 }],
    ['AUDIT_FEES', d => { d.report.volatilityAudit.historicalFees = C_FEES + 1 }],
    ['AUDIT_SOURCES', d => { delete d.report.volatilityAudit.sources }],
    ['AUDIT_BATCHES', d => { d.report.volatilityAudit.sources.reviewBatches = ['hx-0606', 'hx-0608'] }],
    ['AUDIT_BATCHES', d => { d.report.volatilityAudit.sources.reviewBatches = ['hx-0606'] }],
    ['AUDIT_BATCHES', d => { d.report.volatilityAudit.sources.reviewBatches = ['hx-0606', 'hx-0607', 'hx-0607'] }],
    ['AUDIT_ORDERS', d => { d.report.volatilityAudit.sources.orderIds = ['d-a-parent', 'd-b-parent', 'd-other'] }],
    ['AUDIT_ORDERS', d => { d.report.volatilityAudit.sources.orderIds = ['d-a-parent', 'd-b-parent'] }],
    ['AUDIT_ORDERS', d => { d.report.volatilityAudit.sources.orderIds = ['d-a-parent', 'd-b-parent', 'd-b-parent'] }],
    ['AUDIT_FILLS', d => { d.report.volatilityAudit.sources.fillIds = ['t-a-buy', 't-b-buy'] }],
    ['AUDIT_FILLS', d => { d.report.volatilityAudit.sources.fillIds = ['t-a-buy', 't-b-buy', 't-b-buy'] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs =
      [{ parent:'d-b-child', child:'d-b-parent', batch:'hx-0607', filled:100 }] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs =
      [{ parent:'d-b-parent', child:'d-b-child', batch:'hx-0606', filled:100 }] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs =
      [{ parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:200 }] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs = [] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs = [
      { parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:100 },
      { parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:100 }] }],
    ['AUDIT_PAIRS', d => { d.report.volatilityAudit.historicalPairs = [
      { parent:'d-b-parent', child:'d-b-child', batch:'hx-0607', filled:100, extra:1 }] }],
  ]) expectContinuityGap(code, mutate)
})

test('continuity refuses replay flags, historical differences, draft drift and execution flags', () => {
  for (const [code, mutate] of [
    ['RECONCILIATION', d => { delete d.report.reconciliation }],
    ['RECONCILIATION', d => { delete d.report.reconciliation.confirmedFacts }],
    ['REPLAY_FLAGS', d => { d.report.reconciliation.confirmedFacts.historicalFillsAlreadyIncludedInSnapshot = false }],
    ['REPLAY_FLAGS', d => { d.report.reconciliation.confirmedFacts.doNotReplayHistoricalFills = false }],
    ['REPLAY_FLAGS', d => { delete d.report.reconciliation.confirmedFacts.doNotReplayHistoricalFills }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences.push({ scope:'historical_fill_audit' }) }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences = null }],
    ['DRAFT_ORDERS', d => { d.report.manualOrderDrafts.actionableOrders.pop() }],
    ['DRAFT_ORDERS', d => { d.report.manualOrderDrafts.actionableOrders.push({ id:'draft-3' }) }],
    ['DRAFT_ORDERS', d => { d.report.manualOrderDrafts.actionableOrders = null }],
    ['DRAFT_ORDERS', d => { d.report.manualOrderDrafts.actionableOrders = ['draft-1', 'draft-2'] }],
    ['EXECUTION_BOUNDARY', d => { d.report.executionBoundary.canCreateOrder = true }],
    ['EXECUTION_BOUNDARY', d => { d.report.executionBoundary.autoTradeUnlocked = true }],
    ['EXECUTION_BOUNDARY', d => { delete d.report.executionBoundary }],
  ]) expectContinuityGap(code, mutate)
})

test('continuity pins the original reportJson and checks the stored projection on its own', () => {
  expectContinuityGap('REPORT_DIGEST', d => { d.reportJson += ' ' },
    { reseal:false, projection:null })
  const { pins, record } = continuitySample()
  const doc = JSON.parse(record.tonghuashun.detail.body)
  const stored = JSON.parse(doc.reportJson)
  stored.volatilityAudit.historicalFees = 1
  doc.reportJson = JSON.stringify(stored)
  record.tonghuashun.detail.body = JSON.stringify(doc)
  pins.tonghuashun.continuity.reportSha256 = sha256(doc.reportJson)
  const result = inspectContinuity(pins, record)
  assert(!result.matched)
  assert.deepEqual(result.gaps,
    ['tonghuashun:stored:AUDIT_FEES', 'tonghuashun:PROJECTION_MISMATCH'])
  assert.doesNotMatch(JSON.stringify(result), SILENT_C)
})

test('continuity CLI keeps the base mode and never echoes records', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'readback-continuity-'))
  const filename = path.join(dir,'pins.json')
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const { pins, record } = continuitySample()
  fs.writeFileSync(filename, JSON.stringify(pins), {flag:'wx',mode:0o600})
  const script = fileURLToPath(new URL('readback.mjs', import.meta.url))
  const run = (input, args) => {
    const r = spawnSync(process.execPath, [script, ...args], {input, encoding:'utf8', timeout:5000})
    assert.doesNotMatch(r.stdout + r.stderr, SILENT_C)
    assert.doesNotMatch(r.stdout + r.stderr, /never-log-this/)
    return r
  }
  const ok = run(JSON.stringify(record), ['--continuity', filename])
  assert.equal(ok.status, 0)
  assert.deepEqual(JSON.parse(ok.stdout),
    { scope:'volatile-history-readback-only', matched:true, gaps:[] })
  const base = run(JSON.stringify(record), [filename])
  assert.equal(base.status, 0)
  assert.equal(JSON.parse(base.stdout).scope, 'projection-identity-only')
  const broken = continuitySample()
  change(broken.record.tonghuashun.detail, d => { d.report.volatilityAudit.historicalFees = 1 })
  const failed = run(JSON.stringify(broken.record), ['--continuity', filename])
  assert.equal(failed.status, 1)
  assert.equal(JSON.parse(failed.stdout).matched, false)
  assert.equal(run('never-log-this', ['--continuity', filename]).status, 2)
  assert.equal(run(JSON.stringify(record), ['--continuity']).status, 2)
  assert.equal(run(JSON.stringify(record), [filename, filename]).status, 2)
  assert.equal(run(JSON.stringify(record), ['--continuity', path.join(dir,'missing.json')]).status, 2)
  const linked = linkedSample(true)
  const jointPath = path.join(dir, 'linked.json')
  fs.writeFileSync(jointPath, JSON.stringify(linked.pins), {flag:'wx',mode:0o600})
  const joint = () => run(JSON.stringify(linked.record), ['--linked-history', jointPath])
  const success = joint()
  assert.equal(success.status, 0)
  assert.deepEqual(JSON.parse(success.stdout), {scope:'linked-history-only',matched:true,gaps:[]})
  assert.equal(run(JSON.stringify(linked.record), ['--channel-history', jointPath]).status, 1)
  const channel = linkedSample(true, 151)
  const channelPath = path.join(dir, 'channel.json')
  fs.writeFileSync(channelPath, JSON.stringify(channel.pins), {flag:'wx',mode:0o600})
  const revised = run(JSON.stringify(channel.record), ['--channel-history', channelPath])
  assert.equal(revised.status, 0)
  assert.deepEqual(JSON.parse(revised.stdout), {scope:'linked-history-only',matched:true,gaps:[]})
  const sleeves = pairedReceipts(true, 175)
  const currentPath = path.join(dir, 'sleeves.json')
  fs.writeFileSync(currentPath, JSON.stringify(sleeves.pins), {flag:'wx',mode:0o600})
  for (const mode of ['--sleeves-history', '--sleeves-receipts']) {
    assert.equal(run(JSON.stringify(sleeves.record), [mode, currentPath]).status, 0)
    assert.equal(run(JSON.stringify(channel.record), [mode, channelPath]).status, 1)
  }
  const linked185 = pairedReceipts(true, 185)
  const path185 = path.join(dir, '185.json')
  fs.writeFileSync(path185, JSON.stringify(linked185.pins), {flag:'wx',mode:0o600})
  const linked242 = pairedReceipts(true, 242)
  const path242 = path.join(dir, '242.json')
  fs.writeFileSync(path242, JSON.stringify(linked242.pins), {flag:'wx',mode:0o600})
  for (const mode of ['--transition-history', '--transition-receipts']) {
    assert.equal(run(JSON.stringify(linked242.record), [mode, path242]).status, 0)
    assert.equal(run(JSON.stringify(linked185.record), [mode, path185]).status, 1)
  }
  for (const mode of ['--original-history', '--original-receipts']) {
    assert.equal(run(JSON.stringify(linked185.record), [mode, path185]).status, 0)
    assert.equal(run(JSON.stringify(sleeves.record), [mode, currentPath]).status, 1)
  }
  delete linked.record.alipay.operation
  assert.equal(joint().status, 1)
  assert.equal(run('{}', ['--linked-history', '--continuity', jointPath]).status, 2)
})

// ---- 草案投影与已核摘要存档的业务深比较（本次修正） ----
// 只改 detail.body 解析出的 d.report：reportJson 与 pins 一律不动。
function expectDraftDrift(extra, mutate) {
  const { pins, record } = continuitySample()
  change(record.tonghuashun.detail, d => { mutate(d.report) })
  const result = inspectContinuity(pins, record)
  assert(!result.matched, extra)
  assert.equal(result.scope, 'volatile-history-readback-only')
  const want = ['tonghuashun:PROJECTION_MISMATCH']
  if (extra) want.push('tonghuashun:report:' + extra)
  for (const code of want) assert(result.gaps.includes(code), code + ' -> ' + result.gaps.join(','))
  assert.doesNotMatch(JSON.stringify(result), SILENT_C)
  return result
}

test('the six draft-only drifts both projections used to accept are now refused', () => {
  for (const [extra, mutate] of [
    [null, r => { r.manualOrderDrafts.actionableOrders[0].id = 'changed' }],
    ['ROW_EMPTY', r => { r.manualOrderDrafts.actionableOrders[0] = {} }],
    [null, r => { r.manualOrderDrafts.actionableOrders[0].quantity = 123 }],
    [null, r => { r.manualOrderDrafts.actionableOrders[0].side = 'changed' }],
    ['RECONCILIATION_DIFF', r => { r.reconciliation.reconciliationDifferences.push(null) }],
    ['AUDIT_RECONCILIATION_IDS', r => { r.volatilityAudit.sources.reconciliationIds = ['altered'] }],
  ]) expectDraftDrift(extra, mutate)
})

test('the draft projection and the stored archive are compared in order and field by field', () => {
  for (const mutate of [
    r => { r.volatilityAudit.historicalFees = 1 },
    r => { r.volatilityAudit.digest = 'f'.repeat(64) },
    r => { r.volatilityAudit.historicalPairs[0].filled = 101 },
    r => { r.reconciliation.reconciliationDifferences[0].scope = 'other_scope' },
    r => { r.manualOrderDrafts.actionableOrders.reverse() },
    r => { r.manualOrderDrafts.actionableOrders[1] = { ...r.manualOrderDrafts.actionableOrders[0] } },
    r => { r.executionBoundary.canCreateOrder = true },
    r => { r.executionBoundary.planDraftOnly = false },
  ]) expectDraftDrift(null, mutate)
})

test('empty or display-note-only rows are refused even when both projections agree', () => {
  // expectContinuityGap 的 mutate 入参是整个 detail 文档，投影字段须经 d.report 读取。
  for (const mutate of [
    d => { d.report.manualOrderDrafts.actionableOrders[0] = {} },
    d => { d.report.manualOrderDrafts.actionableOrders[0] = { displayNote:'非业务展示' } },
    d => { d.report.reconciliation.reconciliationDifferences.push({}) },
    d => { d.report.reconciliation.reconciliationDifferences.push({ displayNote:'非业务展示' }) },
  ]) expectContinuityGap('ROW_EMPTY', mutate)
})

test('only a string display note is exempt from the projection comparison', () => {
  const { pins, record } = continuitySample()
  change(record.tonghuashun.detail, d => {
    d.report.manualOrderDrafts.actionableOrders[0].displayNote = { text:'非业务展示' }
  })
  const drift = inspectContinuity(pins, record)
  assert(!drift.matched)
  assert(drift.gaps.includes('tonghuashun:PROJECTION_MISMATCH'))
  const both = continuitySample()
  change(both.record.tonghuashun.detail, d => {
    d.report.manualOrderDrafts.actionableOrders[0].displayNote = { text:'非业务展示' }
    d.reportJson = JSON.stringify(d.report)
  })
  both.pins.tonghuashun.continuity.reportSha256 =
    sha256(JSON.parse(both.record.tonghuashun.detail.body).reportJson)
  assert.deepEqual(inspectContinuity(both.pins, both.record).gaps, [])
})

test('history ids never take a latest alias and repeated parent-child-batch keys are refused', () => {
  // 投影侧回调同样入参为整个 detail 文档；钉侧 expectPinGap 入参才是 continuity 对象，不随之改。
  for (const [code, mutate] of [
    ['LATEST_ALIAS', d => { d.report.volatilityAudit.sources.reviewBatches = ['hx-0606', 'LATEST'] }],
    ['LATEST_ALIAS', d => { d.report.volatilityAudit.sources.orderIds = ['d-a-parent', 'd-b-child', 'Latest'] }],
    ['LATEST_ALIAS', d => { d.report.volatilityAudit.sources.fillIds = ['t-a-buy', 't-b-buy', 'latest'] }],
    ['LATEST_ALIAS', d => { d.report.volatilityAudit.historicalPairs =
      [{ parent:'latest', child:'d-b-child', batch:'hx-0607', filled:100 }] }],
    ['AUDIT_RECONCILIATION_IDS', d => { d.report.volatilityAudit.sources.reconciliationIds = ['r-1'] }],
    ['AUDIT_RECONCILIATION_IDS', d => { delete d.report.volatilityAudit.sources.reconciliationIds }],
    ['AUDIT_RECONCILIATION_IDS', d => { d.report.volatilityAudit.sources.reconciliationIds = null }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences.push({ scope:'' }) }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences.push({ scope:'  ' }) }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences.push({ scope:7 }) }],
    ['RECONCILIATION_DIFF', d => { d.report.reconciliation.reconciliationDifferences.push('position_snapshot') }],
  ]) expectContinuityGap(code, mutate)
  expectPinGap('CONTINUITY_PIN_LATEST', c => { c.reviewBatches = ['hx-0606', 'latest'] })
  expectPinGap('CONTINUITY_PIN_LATEST', c => { c.orderIds = ['d-a-parent', 'd-b-child', 'LATEST'] })
  expectPinGap('CONTINUITY_PIN_LATEST', c => { c.fillIds = ['t-a-buy', 't-b-buy', 'LaTeSt'] })
  expectPinGap('CONTINUITY_PIN_LATEST', c => { c.historicalPairs =
    [{ ...c.historicalPairs[0], batch:'latest' }] })
  expectPinGap('CONTINUITY_PIN_PAIRS', c => { c.historicalPairs = [c.historicalPairs[0],
    { ...c.historicalPairs[0], filled:200 }] })
})
