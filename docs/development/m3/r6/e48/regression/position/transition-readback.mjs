import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// Apply only to the three sealed candidate sources, never the installed service.
export const inputs = {
  r4PositionProjection: 'f0488c2d9a5267c268193515c2356eba71ebc2df5c7d52fe6c4b6ed178ca6888',
  dailyReviewWorkflowService: 'e7d595a95586534809dba1a22badb0020a1bc0cd45846f91391522a64207583b',
  dailyReviewHtmlService: '5849537714a403a35773b610f460948ed3a21700b73ab769be5030d439e89e0f',
}

function replaceOnce(text, marker, replacement) {
  assert.equal(text.split(marker).length, 2, marker)
  return text.replace(marker, () => replacement)
}

const projection = `
// Only display evidence saved by the transition writer, never today's thresholds.
export function transitionReadback(review: { id: string; status: string; sessionType: string }, report: unknown) {
  const data = typeof report === 'object' && report !== null ? report as Record<string, any> : {}
  const session = review.sessionType === 'alipay_transition_analysis'
  const schema = data.schemaVersion === 'fams.alipay-transition-analysis.v1'
  if (!session && !schema) return null
  const stage = data.evidence?.stageId
  const gate = data.allocation?.plan?.priceAwareExecutionPolicy?.portfolioDrawdownGate
  const valid = session && schema && review.id === data.reviewId
    && review.status === 'completed' && data.status === 'completed'
    && data.priorPlanRole === 'history_only' && data.executionEligible === false
    && data.orderCreateAllowed === false && !data.oneClickWorkflow && !data.executionBoundary
    && Array.isArray(data.manualOrderDrafts?.actionableOrders) && !data.manualOrderDrafts.actionableOrders.length
    && typeof stage === 'string' && /^S[0-9]+_[A-Z0-9_]{1,64}$/.test(stage)
    && gate?.state === 'frozen' && gate.multiplier === 0
  return {
    stage: valid ? stage as string : '无法核实',
    risk: valid ? '新增风险仓位冻结，倍率 0' : '记录不完整或不一致，无法核实风控结论',
    blocker: valid ? 'RISK_FROZEN' : 'TRANSITION_EVIDENCE_MISMATCH',
    valid,
  }
}
`

const imported = "import { transitionReadback } from './r4PositionProjection.js'\n"

const workflowNodes = `transition ? [
      {
        ...nodes[0], purpose: '核对支付宝复盘及原任务。', dependsOn: [],
        title: '支付宝过渡分析', outputs: [value('复盘状态', review.status)],
      },
      {
        id: 'strategy', sequence: 2, title: '过渡阶段与风险',
        purpose: '只读回本次留存的阶段和风控结论，不重新计算。', dependsOn: ['trigger'],
        status: transition.valid ? 'locked' : 'blocked', provenance: 'derived_view',
        inputs: [value('阶段', transition.stage)], outputs: [value('风险', transition.risk)],
        evidenceRefs: ['daily-review:' + review.id], blockerCodes: [transition.blocker],
      },
      {
        id: 'boundary', sequence: 3, title: '仅复盘',
        purpose: '历史分析不提供交易资格或订单。', dependsOn: ['strategy'],
        status: 'locked', provenance: 'derived_view',
        inputs: [], outputs: [value('执行', '只读，不可创建或提交订单')],
        evidenceRefs: ['daily-review:' + review.id], blockerCodes: ['REVIEW_NOT_RELEASED'],
      },
    ] : `

const render = `    const transition = transitionReadback(review, report)
    if (transition) {
      const filename = 'daily-review-' + review.generatedAt.toISOString().slice(0, 16).replace(/[:T]/g, '-') + '-alipay-transition.html'
      const html = \`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>支付宝过渡复盘</title>
<style>body{max-width:42rem;margin:3rem auto;padding:0 1.25rem;font:16px/1.65 system-ui;color:#222}
h1{font-size:1.5rem}dt{color:#535b60}dd{margin:0 0 1rem;overflow-wrap:anywhere}strong{color:#903809}</style>
</head><body><main><h1>支付宝过渡复盘</h1>
<p><strong>\${esc(transition.risk)}</strong></p>
<dl><dt>存档阶段</dt><dd>\${esc(transition.stage)}</dd>
<dt>复盘编号</dt><dd>\${esc(review.id)}</dd>
<dt>生成时间（UTC）</dt><dd>\${esc(review.generatedAt.toISOString())}</dd></dl>
<p>只读历史分析，不提供交易资格，不可创建或提交订单。</p></main></body></html>\`
      return { filename, html }
    }
`

export function patchSource(source) {
  const hash = createHash('sha256').update(source).digest('hex')
  if (hash === inputs.r4PositionProjection) return source + projection
  if (hash === inputs.dailyReviewHtmlService) {
    const marker = '    const reconciliation = report.reconciliation || null'
    return imported + replaceOnce(source, marker, render + marker)
  }
  assert.equal(hash, inputs.dailyReviewWorkflowService)
  const captures = '    const confirmedCaptures = await prisma.screenshotCapture.findMany({'
  const report = '    const report = parseJson<any>(review.reportJson, {})'
  const graph = '    const enrichedNodes: DailyReviewWorkflowNode[] = '
  let text = replaceOnce(source, report + '\n', '')
  text = replaceOnce(text, captures, `    const stored = parseJson<any>(review.reportJson, {})
    const transition = transitionReadback(review, stored)
    const report = transition ? {} : stored
    const confirmedCaptures = transition ? [] : await prisma.screenshotCapture.findMany({`)
  return imported + replaceOnce(text, graph, graph + workflowNodes)
}
