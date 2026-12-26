// BP1 定向自测（历史投影）：通过只读加载钩子实际执行 work/.../r4PositionProjection.ts。
// 钩子只把两个本包未随附的模块指向 tests/support/stubs 下的替身，不改被测实现。
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { resolve as stubResolve } from './support/hooks.mjs'

registerHooks({ resolve: stubResolve })

const projection = await import('../work/backend/src/services/review/r4PositionProjection.ts')
const kernel = await import('../work/backend/src/services/review/reviewKernel.ts')

let modelCalls = 0
const originalFetch = globalThis.fetch
globalThis.fetch = () => { modelCalls += 1; throw new Error('model_call_forbidden_in_bp1') }
process.on('exit', () => { globalThis.fetch = originalFetch })

const NOW = new Date('2026-12-26T12:00:00.000Z')
const COMPLETED_AT = '2026-12-26T12:00:00.000Z'
const VALID_UNTIL = '2026-12-27T00:00:00.000Z'

const drafts = [{
  legId: 'leg-1', adviceActionId: 'act-1', instrumentId: 'inst-1', symbol: '510300', action: 'buy',
  inputUnit: 'CNY', amount: 100, quantity: 10, price: 10, fee: 0.1, quoteObservedAt: COMPLETED_AT,
  validUntil: VALID_UNTIL, termsUntil: VALID_UNTIL, fundingKey: 'cash',
  currentState: 'manual_confirmation_required', fullAmount: 100, firstTrancheAmount: 100,
}]

const advice = {
  type: 'saved_current_advice', status: 'ready_for_review', executionEligible: false, blockers: [],
  planId: 'plan-1', planVersion: 3, planHash: 'hash-plan', decisionId: 'dec-1', decisionHash: 'hash-dec',
  exposureSnapshotId: 'snap-1', exposureInputHash: 'hash-exposure', stageId: 'S1_TEST_STAGE',
  stageInputSha256: 'hash-stage', validUntil: VALID_UNTIL, asOf: COMPLETED_AT, valuationAsOf: COMPLETED_AT,
}

const seal = {
  approvalId: 'appr-1', expiresAt: '2026-12-28T00:00:00.000Z', decisionId: 'dec-1', planHash: 'hash-plan',
  readinessStatus: 'transaction_grade_candidate', exposureInputHash: 'hash-exposure', decisionHash: 'hash-dec',
  planId: 'plan-1', planVersion: 3, stageInputSha256: 'hash-stage', snapshotId: 'snap-1',
  draftHash: projection.positionDraftDigest(drafts),
}

const precision = {
  decisionBindingValid: true, executionDecisionBindingValid: true,
  priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'normal', multiplier: 1 } },
  positionPrecision: seal,
}

const context = {
  sourceSnapshot: { captureId: 'capture-1' },
  currentAdvice: advice,
  allocation: { classificationStatus: 'complete', plan: {
    accountTotal: 1000, planHash: 'hash-plan', portfolioExposureSnapshotId: 'snap-1',
    validUntil: VALID_UNTIL, executionDecisionBindingValid: true, decisionBindingValid: true,
    priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'normal', multiplier: 1 } },
  } },
  tradeDrafts: drafts,
}

const buildV1 = (over = {}) => {
  const business = kernel.decideAlipayReviewBusiness({
    adviceStatus: 'ready_for_review', draftCount: 1, validUntil: VALID_UNTIL, completedAt: COMPLETED_AT,
    frozen: false, adviceBlockers: [], deterministicFailures: [], ...over,
  })
  return kernel.buildAlipayReviewReport({ context, business, preflight: { blockers: [] },
    completedAt: COMPLETED_AT, precision, tradeDrafts: drafts, adviceId: 'adv-1' }).report
}

const toLegacy = (report, llmGate) => {
  const { reviewKernel, explanation, ...rest } = report
  return { ...rest, llmGate }
}

test('新记录：不依赖模型即可放行并解封精度，其余封印/腿/时效校验保持', () => {
  const report = buildV1()
  assert.equal(kernel.readReviewKernelState(report).kind, 'v1')
  const view = projection.projectPositionHistory(report, [], NOW)
  assert.deepEqual(view.blockers, [])
  assert.equal(view.analysis.precision, true)
  assert.equal(view.drafts.length, 1)
  assert.equal(view.validUntil, VALID_UNTIL)
  assert.equal(view.analysis.availability, 'manual_confirmation_required')
  assert.equal(view.analysis.legs[0].expired, false)
})

test('旧记录：缺新标志且模型门未通过，仍按旧约束不放行', () => {
  const legacy = toLegacy(buildV1(), { required: true, passed: false, status: 'fallback',
    source: 'deterministic', attemptCount: 0, failureCode: 'llm_not_configured_or_disabled' })
  const view = projection.projectPositionHistory(legacy, [], NOW)
  assert.ok(view.blockers.includes('REVIEW_NOT_RELEASED'))
  assert.equal(view.analysis.precision, false)
  assert.deepEqual(view.drafts, [])
})

test('旧记录：模型门通过时旧行为不变', () => {
  const legacy = toLegacy(buildV1(), { required: true, passed: true, status: 'available', source: 'llm', attemptCount: 1, failureCode: null })
  const view = projection.projectPositionHistory(legacy, [], NOW)
  assert.deepEqual(view.blockers, [])
  assert.equal(view.analysis.precision, true)
})

test('可执行反例：新记录伪称模型成功被判为错配，不得放行也不得解封精度', () => {
  const report = buildV1()
  const forged = { ...report, llmGate: { ...report.llmGate, passed: true, source: 'llm', status: 'available' } }
  const view = projection.projectPositionHistory(forged, [], NOW)
  assert.ok(view.blockers.includes('REVIEW_KERNEL_MARKER_INVALID'))
  assert.equal(view.analysis.precision, false)
  assert.deepEqual(view.drafts, [])
})

test('未知标志版本：历史投影阻断', () => {
  const report = { ...buildV1(), reviewKernel: { schemaVersion: 'fams.review-business-kernel.v9', version: 1,
    modelInRuntime: false, statusSource: 'deterministic_business_facts' } }
  const view = projection.projectPositionHistory(report, [], NOW)
  assert.ok(view.blockers.includes('REVIEW_KERNEL_MARKER_INVALID'))
  assert.equal(view.analysis.precision, false)
})

test('冻结与有效期：历史投影继续核验', () => {
  const frozenReport = { ...buildV1(), oneClickWorkflow: { ...buildV1().oneClickWorkflow,
    allocation: { ...buildV1().oneClickWorkflow.allocation, plan: { ...buildV1().oneClickWorkflow.allocation.plan,
      priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'frozen', multiplier: 0 } } } } } }
  const frozen = projection.projectPositionHistory(frozenReport, [], NOW)
  assert.ok(frozen.blockers.includes('RISK_FROZEN'))
  assert.equal(frozen.analysis.precision, false)
  const expired = projection.projectPositionHistory(buildV1(), [], new Date('2026-12-28T00:00:00.000Z'))
  assert.ok(expired.blockers.includes('CURRENT_ADVICE_EXPIRED'))
  assert.ok(expired.blockers.includes('POSITION_LEG_EXPIRED'))
  assert.equal(expired.analysis.precision, false)
  const inherited = projection.projectPositionHistory(buildV1(), ['INHERITED_BLOCKER'], NOW)
  assert.ok(inherited.blockers.includes('INHERITED_BLOCKER'))
  assert.equal(inherited.analysis.precision, false)
})

const realStageReview = {
  frozenReview: { basis: 'missing_performance_zero_only', buyCents: 0, sellCents: 0, reason: '冻结新增风险。' },
  drawdown: { sourceBlocker: 'PERFORMANCE_SERIES_MISSING', state: 'frozen', multiplier: 0,
    drawdownPercent: null, blockingCodes: [], executionQualified: false },
  executionEligible: false,
}

test('历史投影：真实形状的冻结来源不得被解冻，形状不符同样阻断', () => {
  const report = buildV1()
  const frozen = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    currentAdvice: { ...report.oneClickWorkflow.currentAdvice, stageReview: realStageReview } } }
  const view = projection.projectPositionHistory(frozen, [], NOW)
  assert.ok(view.blockers.includes('RISK_FROZEN'))
  assert.equal(view.analysis.precision, false)
  assert.deepEqual(view.drafts, [])
  const malformed = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    currentAdvice: { ...report.oneClickWorkflow.currentAdvice, stageReview: { frozenReview: true } } } }
  const bad = projection.projectPositionHistory(malformed, [], NOW)
  assert.ok(bad.blockers.includes('STAGE_REVIEW_FROZEN_SHAPE_INVALID'))
  assert.equal(bad.analysis.precision, false)
})

test('封印被篡改：精度不得解封', () => {
  const report = buildV1()
  const tampered = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    allocation: { ...report.oneClickWorkflow.allocation, plan: { ...report.oneClickWorkflow.allocation.plan,
      positionPrecision: { ...report.oneClickWorkflow.allocation.plan.positionPrecision, decisionHash: 'other' } } } } }
  const view = projection.projectPositionHistory(tampered, [], NOW)
  assert.equal(view.analysis.precision, false)
})

test('过渡分析历史：仍只读回已留存的冻结结论', () => {
  const readback = projection.transitionReadback({ id: 'rev-1', status: 'completed', sessionType: 'alipay_transition_analysis' }, {
    schemaVersion: 'fams.alipay-transition-analysis.v1', reviewId: 'rev-1', status: 'completed', priorPlanRole: 'history_only',
    executionEligible: false, orderCreateAllowed: false, manualOrderDrafts: { actionableOrders: [] },
    evidence: { stageId: 'S1_TEST_STAGE' },
    allocation: { plan: { priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'frozen', multiplier: 0 } } } },
  })
  assert.equal(readback.valid, true)
  assert.equal(readback.blocker, 'RISK_FROZEN')
  const mismatch = projection.transitionReadback({ id: 'rev-1', status: 'completed', sessionType: 'alipay_transition_analysis' }, {
    schemaVersion: 'fams.alipay-transition-analysis.v1', reviewId: 'rev-2', status: 'completed', priorPlanRole: 'history_only',
    executionEligible: false, orderCreateAllowed: false, manualOrderDrafts: { actionableOrders: [] },
    evidence: { stageId: 'S1_TEST_STAGE' },
    allocation: { plan: { priceAwareExecutionPolicy: { portfolioDrawdownGate: { state: 'frozen', multiplier: 0 } } } },
  })
  assert.equal(mismatch.valid, false)
  assert.equal(mismatch.blocker, 'TRANSITION_EVIDENCE_MISMATCH')
})

test('历史投影：冻结来源矛盾或与缺件并存都不得被签成放行，旧记录也不改签', () => {
  const report = buildV1()
  const conflicting = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    currentAdvice: { ...report.oneClickWorkflow.currentAdvice, stageReview: { ...realStageReview,
      drawdown: { ...realStageReview.drawdown, state: 'frozen', multiplier: 1 } } } } }
  const conflictView = projection.projectPositionHistory(conflicting, [], NOW)
  assert.ok(conflictView.blockers.includes('STAGE_REVIEW_DRAWDOWN_STATE_MULTIPLIER_CONFLICT'))
  assert.equal(conflictView.analysis.precision, false)
  assert.deepEqual(conflictView.drafts, [])
  // 冻结来源声明不买不卖却仍带草案与缺件：历史不得放行，也不得解封精度。
  const frozenWithBlocker = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    currentAdvice: { ...report.oneClickWorkflow.currentAdvice, stageReview: realStageReview, blockers: ['PLAN_MISSING'] } } }
  const blocked = projection.projectPositionHistory(frozenWithBlocker, [], NOW)
  assert.ok(blocked.blockers.includes('PLAN_MISSING'))
  assert.ok(blocked.blockers.includes('RISK_FROZEN'))
  assert.equal(blocked.analysis.precision, false)
  assert.deepEqual(blocked.drafts, [])
  // 旧记录不因新内核的冻结识别而改签：仍按旧约束，且缺件与冻结照旧阻断。
  const legacy = toLegacy(frozenWithBlocker, { required: true, passed: true, status: 'available', source: 'llm', attemptCount: 1, failureCode: null })
  const legacyView = projection.projectPositionHistory(legacy, [], NOW)
  assert.ok(legacyView.blockers.includes('PLAN_MISSING'))
  assert.ok(legacyView.blockers.includes('RISK_FROZEN'))
  assert.equal(legacyView.analysis.precision, false)
})

test('推理计数：历史投影零模型调用', () => {
  assert.equal(modelCalls, 0)
})
