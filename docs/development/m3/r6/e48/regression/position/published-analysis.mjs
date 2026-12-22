// Extend the pinned, non-executing transition analysis with its actual read routes.
import assert from 'node:assert/strict'

function before(text, marker, insertion) {
  assert.equal(text.split(marker).length, 2, marker)
  return text.replace(marker, () => insertion + marker)
}

export function publishedAnalysis(base) {
  let text = before(base, '  const app = Fastify()', `  for (const model of ['PositionSnapshot', 'MarketSnapshot', 'GridOrderDraft']) await ensureTable(model)
`)
  text = before(text, '  const post = (payload: unknown)', `  const { dailyReviewRoutes } = await import('../src/routes/dailyReview.js')
  await app.register(dailyReviewRoutes, { prefix: '/api/v1/daily-reviews' })
`)
  return before(text, '  t.diagnostic(JSON.stringify({', `  const get = (suffix: string, who = 'default') => app.inject({
    method: 'GET', remoteAddress: '127.0.0.1',
    url: '/api/v1/daily-reviews/' + created.reviewId + suffix + '?userId=' + who,
  })
  const responses = []
  for (const suffix of ['', '/workflow', '/report.html']) {
    const denied = await get(suffix, 'another-user')
    assert.equal(denied.statusCode, 403)
    assert.equal(denied.json().code, 'ACCOUNT_MISMATCH')
    const res = await get(suffix)
    assert.equal(res.statusCode, 200, suffix + ': ' + res.body.slice(0, 140))
    responses.push(res)
  }
  const detail = responses[0].json()
  assert.equal(detail.id, created.reviewId)
  assert.equal(detail.operationId, created.operationId)
  assert.equal(detail.sessionType, run.sessionType)
  assert.equal(detail.report.reviewId, created.reviewId)
  assert.equal(detail.report.executionEligible, false)
  assert.equal(detail.report.orderCreateAllowed, false)
  assert.equal(detail.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.state, 'frozen')
  assert.equal(detail.report.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier, 0)
  const flow = responses[1].json()
  assert.equal(flow.reviewId, created.reviewId)
  assert.equal(flow.reviewStatus, 'completed')
  assert.equal(flow.sessionType, run.sessionType)
  const trigger = flow.nodes.find((n: { id: string }) => n.id === 'trigger')
  assert.ok(trigger.evidenceRefs.includes('daily-review:' + created.reviewId))
  assert.ok(trigger.evidenceRefs.includes('operation:' + created.operationId))
  for (const flag of ['orderCreateAllowed', 'canCreateOrder', 'formalTradingUnlocked', 'autoTradeUnlocked'])
    assert.equal(flow.executionBoundary[flag], false, flag)
  assert.match(String(responses[2].headers['content-type']), /^text\\/html/i)
  assert.deepEqual(await effects(), after)
  const html = responses[2].body
  const workflow = JSON.stringify(flow.nodes)
  const checks = {
    workflowStage: workflow.includes('S1'),
    workflowFreeze: /冻结|frozen/.test(workflow),
    sameId: html.includes(created.reviewId),
    channel: html.includes('支付宝'),
    stage: html.includes('S1'),
    frozen: html.includes('冻结'),
    analysisOnly: /只读|仅分析|仅复盘/.test(html),
    otherChannelAbsent: !/同花顺|赛力斯/.test(html),
    emptyRiskAbsent: !html.includes('无已降级风险项'),
  }
  t.diagnostic('position-publication ' + JSON.stringify(checks))
  assert.deepEqual(Object.keys(checks).filter(k => !checks[k as keyof typeof checks]), [])

`)
}

export function readbackControls(text) {
  return before(text, '  t.diagnostic(JSON.stringify({', `  assert.deepEqual(flow.nodes.map((node: { id: string }) => node.id), ['trigger', 'strategy', 'boundary'])
  assert.deepEqual(flow.edges.map((edge: { id: string }) => edge.id), ['trigger->strategy', 'strategy->boundary'])
  assert.ok(flow.nodes[1].blockerCodes.includes('RISK_FROZEN'))
  assert.ok(html.includes(evidence.stageId))
  assert.ok(!html.includes(planId) && !html.includes(exposureId))
  assert.ok(!workflow.includes('网格') && !workflow.includes('同花顺'))
  const { transitionReadback } = await import('../src/services/review/r4PositionProjection.js')
  const other = { ...run, sessionType: 'pre_close' }
  assert.equal(transitionReadback(other, { schemaVersion: 'fams.daily-portfolio-review.v3' }), null)
  for (const invalid of [
    null, { ...report, reviewId: 'wrong' }, { ...report, allocation: undefined },
    { ...report, status: 'pending' }, { ...report, executionEligible: true },
    { ...report, orderCreateAllowed: true }, { ...report, executionBoundary: { canCreateOrder: true } },
    { ...report, manualOrderDrafts: { actionableOrders: [{}] } },
    { ...report, evidence: { stageId: '<script>invalid</script>' } },
    { ...report, allocation: { plan: { priceAwareExecutionPolicy: {
      portfolioDrawdownGate: { state: 'frozen', multiplier: 1 },
    } } } },
  ]) {
    const rejected = transitionReadback(run, invalid)
    assert.equal(rejected?.valid, false)
    assert.equal(rejected?.stage, '无法核实')
    assert.equal(rejected?.blocker, 'TRANSITION_EVIDENCE_MISMATCH')
    assert.match(rejected!.risk, /无法核实/)
  }
  assert.equal(transitionReadback(other, report)?.valid, false)
  t.diagnostic('position-readback: stored evidence only, graph edges, ten invalid inputs and non-target checked')

`)
}
