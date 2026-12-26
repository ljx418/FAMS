// BP1 定向自测（纯内核）：直接调用 work/backend/src/services/review/reviewKernel.ts 的导出函数。
// 不复制实现、不搜源码、不联网、不写文件。
import test from 'node:test'
import assert from 'node:assert/strict'

const kernel = await import('../work/backend/src/services/review/reviewKernel.ts')

// 推理计数：整个内核路径不得发起任何网络/模型请求。
let modelCalls = 0
const originalFetch = globalThis.fetch
globalThis.fetch = () => { modelCalls += 1; throw new Error('model_call_forbidden_in_bp1') }
process.on('exit', () => { globalThis.fetch = originalFetch })

const COMPLETED_AT = '2026-12-26T12:00:00.000Z'
const VALID_UNTIL = '2026-12-27T00:00:00.000Z'
const facts = (over = {}) => ({
  adviceStatus: 'ready_for_review', draftCount: 2, validUntil: VALID_UNTIL, completedAt: COMPLETED_AT,
  frozen: false, adviceBlockers: [], deterministicFailures: [], ...over,
})
const context = (over = {}) => ({
  sourceSnapshot: { captureId: 'capture-1' },
  currentAdvice: { status: 'ready_for_review', type: 'saved_current_advice', validUntil: VALID_UNTIL,
    executionEligible: false, exposureSnapshotId: 'snap-1' },
  allocation: { classificationStatus: 'complete', plan: { accountTotal: 1000, executionDecisionBindingValid: false } },
  tradeDrafts: [{ legId: 'leg-1', action: 'buy', amount: 100 }],
  ...over,
})

test('有草案：业务完成并可人工核对，草案保留', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  assert.equal(business.status, 'completed')
  assert.equal(business.released, true)
  assert.equal(business.draftAvailability, 'manual_confirmation_required')
  assert.deepEqual(business.blockers, [])
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: { status: 'ready' },
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [{ legId: 'leg-1', adviceActionId: 'act-1' }], adviceId: 'adv-1' })
  assert.equal(built.report.status, 'completed')
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, true)
  assert.equal(built.report.oneClickWorkflow.draftAvailability, 'manual_confirmation_required')
  assert.equal(built.report.oneClickWorkflow.tradeDrafts.length, 1)
  assert.equal(built.report.oneClickWorkflow.currentAdvice.manualReviewEligible, true)
})

test('零操作：有据零操作仍是完成记录，不产生草案', () => {
  const business = kernel.decideAlipayReviewBusiness(facts({ draftCount: 0, adviceStatus: 'no_action' }))
  assert.equal(business.status, 'completed')
  assert.equal(business.released, true)
  assert.equal(business.draftAvailability, 'no_action')
})

// 与只读原件 alipayExistingReview.ts 的 stageReview 同形：frozenReview 为对象或 null，drawdown 为其内字段。
const realStageReview = (over = {}) => ({
  frozenReview: { basis: 'missing_performance_zero_only', buyCents: 0, sellCents: 0,
    reason: '现金超配、黄金低配。缺少扣除外部现金流后的账户净值及高水位，冻结黄金和权益新增风险。' },
  drawdown: { sourceBlocker: 'PERFORMANCE_SERIES_MISSING', state: 'frozen', multiplier: 0,
    drawdownPercent: null, blockingCodes: [], executionQualified: false },
  goldNav: null, goldProxy: null,
  target: { cash: 10, gold: 30, bond: 30, equity: 30 }, terminal: { cash: 10, gold: 30, bond: 30, equity: 30 },
  bands: [], thresholdPoints: 3, batchRiskCapCents: 0, instrumentCapCents: 0, reviewCapCents: 0,
  monthlyRiskRemainingCents: 0, minimumCommonSessions: 2, minimumIntervalDays: 7,
  elapsedDays: { gold: 0, equity: 0 }, executionEligible: false, ...over,
})

test('冻结来源按真实原件形状核验', () => {
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview()), { frozen: true, failures: [] })
  // 普通合法有据零操作：无冻结复核，回撤门也未冻结。
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview({ frozenReview: null, drawdown: null })),
    { frozen: false, failures: [] })
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview({ frozenReview: null,
    drawdown: { sourceBlocker: 'PERFORMANCE_SERIES_MISSING', state: 'caution', multiplier: 0.5,
      blockingCodes: [], executionQualified: true } })), { frozen: false, failures: [] })
  // 形状不符：既不得当作合法冻结，也不得当作未冻结放行。
  for (const bad of [{ frozenReview: true }, { frozenReview: { basis: 'missing_performance_zero_only' } },
    { frozenReview: { basis: 'x', buyCents: '0', sellCents: 0 } }, { drawdown: { state: 'frozen' } },
    { drawdown: 'frozen' }, 'frozen', 1, []]) {
    const read = kernel.readStageReviewFreeze(bad)
    assert.ok(read.failures.length > 0, JSON.stringify(bad))
    const business = kernel.decideAlipayReviewBusiness(facts({ draftCount: 0, adviceStatus: 'no_action',
      frozen: read.frozen, deterministicFailures: read.failures }))
    assert.equal(business.status, 'failed', JSON.stringify(bad))
    assert.equal(business.released, false, JSON.stringify(bad))
  }
  assert.deepEqual(kernel.readStageReviewFreeze(null), { frozen: false, failures: [] })
  assert.deepEqual(kernel.readStageReviewFreeze(undefined), { frozen: false, failures: [] })
})

test('冻结与缺件并存：缺件不得冒充合法冻结', () => {
  const read = kernel.readStageReviewFreeze(realStageReview())
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
    validUntil: undefined, frozen: read.frozen, deterministicFailures: read.failures }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_business_facts')
  assert.ok(business.failures.includes('CURRENT_ADVICE_FACTS_INCOMPLETE'))
})

test('冻结与草案冲突：冻结来源声明不生成草案，仍带草案即拒绝', () => {
  const read = kernel.readStageReviewFreeze(realStageReview())
  const business = kernel.decideAlipayReviewBusiness(facts({ draftCount: 2, frozen: read.frozen,
    deterministicFailures: read.failures }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.deepEqual(business.failures, ['FROZEN_REVIEW_WITH_DRAFTS'])
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(built.report.oneClickWorkflow.currentAdvice.manualReviewEligible, false)
  assert.deepEqual(built.report.oneClickWorkflow.tradeDrafts, [])
})

test('冻结：按真实业务来源核实后记录完成但不放行，不出可用草案', () => {
  const read = kernel.readStageReviewFreeze(realStageReview())
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
    frozen: read.frozen, deterministicFailures: read.failures }))
  assert.equal(business.status, 'completed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_risk_freeze')
  assert.deepEqual(business.failures, [])
  assert.ok(business.blockers.includes('RISK_FROZEN'))
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(built.report.oneClickWorkflow.currentAdvice.manualReviewEligible, false)
})

test('缺件：状态或有效期缺失即确定性失败', () => {
  for (const over of [{ adviceStatus: undefined }, { adviceStatus: null }, { validUntil: undefined }, { validUntil: '' }]) {
    const business = kernel.decideAlipayReviewBusiness(facts(over))
    assert.equal(business.status, 'failed')
    assert.equal(business.released, false)
    assert.equal(business.draftAvailability, 'blocked_by_business_facts')
    assert.ok(business.failures.includes('CURRENT_ADVICE_FACTS_INCOMPLETE'))
  }
})

test('反例一：no_action 却带草案属矛盾，必须拒绝', () => {
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 1 }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_business_facts')
  assert.deepEqual(business.failures, ['CURRENT_ADVICE_DRAFT_STATE_MISMATCH'])
  assert.deepEqual(kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'ready_for_review', draftCount: 0 })).failures,
    ['CURRENT_ADVICE_DRAFT_STATE_MISMATCH'])
  // 保留合法组合：ready_for_review+1 正常，no_action+0 合法零操作。
  assert.equal(kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'ready_for_review', draftCount: 1 })).released, true)
  const zero = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0 }))
  assert.equal(zero.released, true)
  assert.equal(zero.draftAvailability, 'no_action')
})

test('反例二：无效阻断码不得被静默丢弃，必须拒绝且无写入', () => {
  for (const code of ['risk_frozen', 'Risk_Frozen', '', 'risk-frozen', 42, null]) {
    const business = kernel.decideAlipayReviewBusiness(facts({ adviceBlockers: [code] }))
    assert.equal(business.status, 'failed', String(code))
    assert.equal(business.released, false, String(code))
    assert.equal(business.draftAvailability, 'blocked_by_business_facts', String(code))
    assert.ok(business.failures.includes('CURRENT_ADVICE_BLOCKER_CODE_INVALID'), String(code))
  }
})

test('反例三：普通缺件不得误报为完成或冻结', () => {
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceBlockers: ['PLAN_MISSING'] }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_business_facts')
  assert.deepEqual(business.failures, ['PLAN_MISSING'])
  assert.equal(business.blockers.includes('RISK_FROZEN'), false)
  // 阻断码字面不得被当成冻结来源：冻结只能由调用方按真实业务来源判定。
  const coded = kernel.decideAlipayReviewBusiness(facts({ adviceBlockers: ['RISK_FROZEN'], frozen: false }))
  assert.equal(coded.status, 'failed')
  assert.equal(coded.draftAvailability, 'blocked_by_business_facts')
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.equal(built.report.status, 'failed')
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(built.report.oneClickWorkflow.currentAdvice.manualReviewEligible, false)
})

test('冻结事实本身未知或畸形时拒绝', () => {
  for (const frozen of ['true', 1, null]) {
    const business = kernel.decideAlipayReviewBusiness(facts({ frozen }))
    assert.equal(business.status, 'failed', String(frozen))
    assert.ok(business.failures.includes('REVIEW_FREEZE_FACT_INVALID'), String(frozen))
  }
})

test('字段错配：未知状态、畸形草案计数、畸形失败码一律拒绝', () => {
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'ready_for_human' })).failures
    .includes('CURRENT_ADVICE_STATUS_UNKNOWN'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'reference_only' })).failures
    .includes('CURRENT_ADVICE_REFERENCE_ONLY'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ draftCount: -1 })).failures.includes('REVIEW_DRAFT_COUNT_INVALID'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ draftCount: 1.5 })).failures.includes('REVIEW_DRAFT_COUNT_INVALID'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ draftCount: '2' })).failures.includes('REVIEW_DRAFT_COUNT_INVALID'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ deterministicFailures: ['bad code'] })).failures
    .includes('DETERMINISTIC_FAILURE_CODE_INVALID'))
})

test('有效期：已过期或不可解析即失败', () => {
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ validUntil: COMPLETED_AT })).failures.includes('CURRENT_ADVICE_EXPIRED'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ validUntil: '2026-12-25T00:00:00.000Z' })).failures
    .includes('CURRENT_ADVICE_EXPIRED'))
  assert.ok(kernel.decideAlipayReviewBusiness(facts({ validUntil: 'not-a-date' })).failures.includes('CURRENT_ADVICE_EXPIRED'))
})

test('真实失败不转绿：确定性部分失败决定 failed，且报告不声称模型成功', () => {
  const business = kernel.decideAlipayReviewBusiness(facts({ deterministicFailures: ['ASSET_REVIEW_FAILED'] }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.failureCode, 'ASSET_REVIEW_FAILED')
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.equal(built.report.status, 'failed')
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(built.report.llmGate.passed, false)
  assert.equal(built.report.llmGate.source, null)
  assert.equal(built.report.llmSynthesis, null)
  assert.equal(built.report.explanation.status, 'not_requested')
  assert.equal(built.report.explanation.attempted, false)
  assert.deepEqual(built.report.blockers, ['ASSET_REVIEW_FAILED'])
})

test('新记录：服务端生成最小版本化标志，解释状态另记且未调用', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.deepEqual(built.report.reviewKernel, kernel.buildReviewKernelMarker())
  assert.equal(built.report.reviewKernel.modelInRuntime, false)
  assert.equal(built.report.llmGate.required, false)
  assert.equal(built.report.llmGate.passed, false)
  assert.equal(built.report.llmGate.status, 'not_requested')
  assert.equal(kernel.readReviewKernelState(built.report).kind, 'v1')
  assert.equal(built.dataQuality.reviewKernel.schemaVersion, kernel.REVIEW_KERNEL_SCHEMA_VERSION)
})

test('旧记录：缺新标志按旧记录处理', () => {
  assert.equal(kernel.readReviewKernelState({ status: 'completed', llmGate: { required: true, passed: true } }).kind, 'legacy')
  assert.equal(kernel.readReviewKernelState({}).kind, 'legacy')
  assert.equal(kernel.readReviewKernelState(null).kind, 'legacy')
  assert.equal(kernel.historyPrecisionRequiresModelSuccess({ kind: 'legacy' }), true)
})

test('未知或错配标志一律拒绝，不得据此放行', () => {
  const marker = kernel.buildReviewKernelMarker()
  const explanation = kernel.buildExplanationRecord()
  const cases = [
    { reviewKernel: { ...marker, schemaVersion: 'fams.review-business-kernel.v2' } },
    { reviewKernel: { ...marker, version: 2 } },
    { reviewKernel: { ...marker, modelInRuntime: true } },
    { reviewKernel: { ...marker, statusSource: 'client' } },
    { reviewKernel: marker },
    { reviewKernel: marker, explanation: { ...explanation, status: 'unknown' } },
    { reviewKernel: marker, explanation: { ...explanation, attempted: true } },
    { reviewKernel: marker, explanation: { ...explanation, provider: 'openai' } },
    { reviewKernel: marker, explanation: explanation, llmGate: 'passed' },
  ]
  for (const report of cases) {
    const state = kernel.readReviewKernelState(report)
    assert.equal(state.kind, 'invalid', JSON.stringify(report))
    assert.ok(kernel.historyReleaseBlockers(state, report).includes('REVIEW_KERNEL_MARKER_INVALID'))
    assert.equal(kernel.historyPrecisionRequiresModelSuccess(state), true)
  }
})

test('可执行反例：v1 记录伪称模型成功被识别为错配，不得放行也不得解封精度', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  const built = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  const forged = { ...built.report, llmGate: { ...built.report.llmGate, passed: true, source: 'llm', status: 'available' } }
  const state = kernel.readReviewKernelState(forged)
  assert.equal(state.kind, 'invalid')
  assert.equal(state.reason, 'review_kernel_llm_gate_mismatch')
  assert.deepEqual(kernel.historyReleaseBlockers(state, forged), ['REVIEW_KERNEL_MARKER_INVALID', 'REVIEW_NOT_RELEASED'].slice(0, 1))
  assert.equal(kernel.historyPrecisionRequiresModelSuccess(state), true)
})

test('解释记录形状：BP3 可用状态必须与模型门一致', () => {
  const marker = kernel.buildReviewKernelMarker()
  const available = { schemaVersion: kernel.REVIEW_EXPLANATION_SCHEMA_VERSION, status: 'available', attempted: true,
    attemptCount: 1, provider: 'openai_compatible', model: 'm', requestedAt: COMPLETED_AT, failureCode: null }
  const ok = kernel.readReviewKernelState({ reviewKernel: marker, explanation: available,
    llmGate: { required: false, passed: true, status: 'available', source: 'llm', attemptCount: 1, failureCode: null } })
  assert.equal(ok.kind, 'v1')
  const mismatch = kernel.readReviewKernelState({ reviewKernel: marker, explanation: available,
    llmGate: { required: false, passed: true, status: 'available', source: 'deterministic', attemptCount: 0, failureCode: null } })
  assert.equal(mismatch.kind, 'invalid')
})

test('历史放行：旧记录仍受模型门约束，新记录只看业务事实', () => {
  const legacyFailed = { oneClickWorkflow: { readyForHumanReview: true, currentAdvice: { status: 'ready_for_review' } },
    llmGate: { required: true, passed: false } }
  assert.deepEqual(kernel.historyReleaseBlockers({ kind: 'legacy' }, legacyFailed), ['REVIEW_NOT_RELEASED'])
  const v1 = { reviewKernel: kernel.buildReviewKernelMarker(), explanation: kernel.buildExplanationRecord(),
    llmGate: kernel.buildNotRequestedLlmGate(),
    oneClickWorkflow: { readyForHumanReview: true, currentAdvice: { status: 'ready_for_review' } } }
  assert.deepEqual(kernel.historyReleaseBlockers(kernel.readReviewKernelState(v1), v1), [])
  const notReleased = { ...v1, oneClickWorkflow: { readyForHumanReview: false, currentAdvice: { status: 'ready_for_review' } } }
  assert.deepEqual(kernel.historyReleaseBlockers(kernel.readReviewKernelState(notReleased), notReleased), ['REVIEW_NOT_RELEASED'])
  const referenceOnly = { ...v1, oneClickWorkflow: { readyForHumanReview: true, currentAdvice: { status: 'reference_only' } } }
  assert.deepEqual(kernel.historyReleaseBlockers(kernel.readReviewKernelState(referenceOnly), referenceOnly), ['REVIEW_NOT_RELEASED'])
})

test('每日复盘状态按字面值严格收窄：数组、缺失与非法状态一律拒绝', () => {
  for (const value of [['completed'], { toString: () => 'completed' }, [], undefined, null, 'COMPLETED', 'done', 1]) {
    assert.equal(kernel.isDailyReviewDeterministicStatus(value), false, JSON.stringify(value ?? null))
    const decision = kernel.decideDailyReviewBusiness({ deterministicStatus: value,
      portfolioReanchorBlocked: false, comparisonIncomplete: false })
    assert.equal(decision.status, 'failed', JSON.stringify(value ?? null))
    assert.equal(decision.readyForHumanReview, false, JSON.stringify(value ?? null))
    assert.equal(decision.draftAvailability, 'blocked_by_business_facts', JSON.stringify(value ?? null))
    assert.deepEqual(decision.blockers, ['DETERMINISTIC_STATUS_UNKNOWN'])
  }
  assert.equal(kernel.isDailyReviewDeterministicStatus('completed'), true)
  assert.equal(kernel.isDailyReviewDeterministicStatus('partial'), true)
  assert.equal(kernel.decideDailyReviewBusiness({ deterministicStatus: 'partial',
    portfolioReanchorBlocked: false, comparisonIncomplete: false }).status, 'partial')
})

test('每日复盘：只去掉无模型即失败，其余确定性语义不变', () => {
  assert.deepEqual(kernel.decideDailyReviewBusiness({ deterministicStatus: 'completed', portfolioReanchorBlocked: false, comparisonIncomplete: false }),
    { status: 'completed', released: true, readyForHumanReview: true, draftAvailability: 'manual_confirmation_required', blockers: [] })
  assert.equal(kernel.decideDailyReviewBusiness({ deterministicStatus: 'completed', portfolioReanchorBlocked: false, comparisonIncomplete: true }).status, 'partial')
  assert.equal(kernel.decideDailyReviewBusiness({ deterministicStatus: 'partial', portfolioReanchorBlocked: true, comparisonIncomplete: false }).status, 'awaiting_reanchor_confirmation')
  const failed = kernel.decideDailyReviewBusiness({ deterministicStatus: 'failed', portfolioReanchorBlocked: true, comparisonIncomplete: false })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.readyForHumanReview, false)
  assert.equal(failed.draftAvailability, 'blocked_by_business_facts')
  assert.equal(kernel.decideDailyReviewBusiness({ deterministicStatus: 'weird', portfolioReanchorBlocked: false, comparisonIncomplete: false }).status, 'failed')
})

test('失败路径：新记录写新内核，旧记录形状不变且不改签', () => {
  const running = { status: 'running', oneClickWorkflow: { readyForHumanReview: false, draftAvailability: 'in_progress',
    currentAdvice: { status: 'ready_for_review' }, tradeDrafts: [{ legId: 'leg-1' }] } }
  const v1 = kernel.buildBusinessFailureReport({ runningReport: { ...running, reviewKernel: kernel.buildReviewKernelMarker(),
    explanation: kernel.buildExplanationRecord(), llmGate: kernel.buildNotRequestedLlmGate() },
    code: 'CURRENT_ADVICE_EXPIRED', blockers: ['CURRENT_ADVICE_EXPIRED'], completedAt: COMPLETED_AT, dataQuality: { status: 'running' } })
  assert.equal(v1.report.status, 'failed')
  assert.equal(v1.report.oneClickWorkflow.draftAvailability, 'blocked_by_business_facts')
  assert.equal(v1.report.oneClickWorkflow.readyForHumanReview, false)
  assert.deepEqual(v1.report.oneClickWorkflow.tradeDrafts, [])
  assert.equal(v1.report.llmGate.passed, false)
  assert.equal(v1.report.explanation.status, 'not_requested')
  assert.equal(kernel.readReviewKernelState(v1.report).kind, 'v1')
  const legacy = kernel.buildBusinessFailureReport({ runningReport: running, code: 'CURRENT_ADVICE_EXPIRED',
    blockers: ['CURRENT_ADVICE_EXPIRED'], completedAt: COMPLETED_AT, dataQuality: { status: 'running' } })
  assert.equal(legacy.report.llmGate.required, true)
  assert.equal(legacy.report.llmGate.passed, false)
  assert.equal(legacy.report.llmGate.failureCode, 'CURRENT_ADVICE_EXPIRED')
  assert.equal(legacy.report.oneClickWorkflow.draftAvailability, 'blocked_by_strict_llm_gate')
  assert.equal(Object.hasOwn(legacy.report, 'reviewKernel'), false)
  assert.equal(kernel.readReviewKernelState(legacy.report).kind, 'legacy')
})

test('失败路径：未知标志的运行中记录不得被改签，也不得改写既有模型门', () => {
  const tampered = { status: 'running', reviewKernel: { schemaVersion: 'fams.review-business-kernel.v9' },
    llmGate: { required: true, passed: true, status: 'available', source: 'llm' },
    oneClickWorkflow: { readyForHumanReview: false, tradeDrafts: [{ legId: 'leg-1' }] } }
  const out = kernel.buildBusinessFailureReport({ runningReport: tampered, code: 'CURRENT_ADVICE_REVIEW_FAILED',
    blockers: ['CURRENT_ADVICE_REVIEW_FAILED'], completedAt: COMPLETED_AT, dataQuality: {} })
  assert.equal(kernel.readReviewKernelState(out.report).kind, 'invalid')
  assert.deepEqual(out.report.reviewKernel, tampered.reviewKernel)
  assert.deepEqual(out.report.llmGate, tampered.llmGate)
  assert.equal(out.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(out.report.oneClickWorkflow.draftAvailability, 'blocked_by_business_facts')
  assert.deepEqual(out.report.oneClickWorkflow.tradeDrafts, [])
  assert.ok(out.dataQuality.blockers.includes('REVIEW_KERNEL_MARKER_INVALID'))
  // 无模型门字段时也不得凭空写一个。
  const bare = kernel.buildBusinessFailureReport({ runningReport: { status: 'running', reviewKernel: { version: 1 } },
    code: 'X_FAILED', blockers: ['X_FAILED'], completedAt: COMPLETED_AT, dataQuality: {} })
  assert.equal(bare.llmGate, null)
  assert.equal(Object.hasOwn(bare.report, 'llmGate'), false)
})

test('反例四：冻结态与倍率矛盾、冻结复核金额非零或 basis 不符一律拒绝', () => {
  // state=frozen 却 multiplier=1：与只读原定义的回撤门冲突，不得当作正常零操作放行。
  const conflict = kernel.readStageReviewFreeze(realStageReview({ frozenReview: null,
    drawdown: { sourceBlocker: 'PERFORMANCE_SERIES_MISSING', state: 'frozen', multiplier: 1,
      blockingCodes: [], executionQualified: false } }))
  assert.equal(conflict.frozen, false)
  assert.ok(conflict.failures.includes('STAGE_REVIEW_DRAWDOWN_STATE_MULTIPLIER_CONFLICT'))
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
    frozen: conflict.frozen, deterministicFailures: conflict.failures }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_business_facts')
  // basis 合法但金额非零、basis 不是原字面量、reason 为空：都不得当作合法冻结。
  for (const over of [{ buyCents: 100, sellCents: 0 }, { buyCents: 0, sellCents: 1 },
    { basis: 'other_basis' }, { reason: '' }]) {
    const read = kernel.readStageReviewFreeze(realStageReview({ frozenReview: {
      basis: 'missing_performance_zero_only', buyCents: 0, sellCents: 0, reason: '冻结新增风险。', ...over } }))
    assert.equal(read.frozen, false, JSON.stringify(over))
    assert.ok(read.failures.includes('STAGE_REVIEW_FROZEN_SHAPE_INVALID'), JSON.stringify(over))
  }
  // 倍率 0 却非冻结态、回撤门已获执行资格、冻结复核缺回撤门：同样是矛盾。
  assert.ok(kernel.readStageReviewFreeze(realStageReview({ frozenReview: null,
    drawdown: { state: 'caution', multiplier: 0, blockingCodes: [], executionQualified: false } })).failures
    .includes('STAGE_REVIEW_DRAWDOWN_STATE_MULTIPLIER_CONFLICT'))
  assert.ok(kernel.readStageReviewFreeze(realStageReview({ drawdown: { state: 'frozen', multiplier: 0,
    blockingCodes: [], executionQualified: true } })).failures
    .includes('STAGE_REVIEW_DRAWDOWN_EXECUTION_QUALIFIED_CONFLICT'))
  assert.ok(kernel.readStageReviewFreeze(realStageReview({ drawdown: null })).failures
    .includes('STAGE_REVIEW_FROZEN_WITHOUT_DRAWDOWN_GATE'))
  // 真正冻结与旧失败原义保持不变。
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview()), { frozen: true, failures: [] })
  const legacy = kernel.buildBusinessFailureReport({ runningReport: { status: 'running', oneClickWorkflow: {} },
    code: 'X_FAILED', blockers: ['X_FAILED'], completedAt: COMPLETED_AT, dataQuality: {} })
  assert.equal(legacy.report.oneClickWorkflow.draftAvailability, 'blocked_by_strict_llm_gate')
})

test('反例五：冻结与缺件并存必须按缺件拒绝，不得误签为冻结完成', () => {
  const read = kernel.readStageReviewFreeze(realStageReview())
  const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
    frozen: read.frozen, adviceBlockers: ['PLAN_MISSING'], deterministicFailures: read.failures }))
  assert.equal(business.status, 'failed')
  assert.equal(business.released, false)
  assert.equal(business.draftAvailability, 'blocked_by_business_facts')
  assert.ok(business.failures.includes('PLAN_MISSING'))
  const built = kernel.buildAlipayReviewReport({ context: context({ tradeDrafts: [] }), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [], adviceId: null })
  assert.equal(built.report.status, 'failed')
  assert.equal(built.report.oneClickWorkflow.readyForHumanReview, false)
  assert.equal(built.report.oneClickWorkflow.draftAvailability, 'blocked_by_business_facts')
  assert.equal(built.report.oneClickWorkflow.currentAdvice.manualReviewEligible, false)
  // 无缺件的真实冻结仍记录为冻结，不因本次收紧变成失败。
  const frozen = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
    frozen: read.frozen, deterministicFailures: read.failures }))
  assert.equal(frozen.status, 'completed')
  assert.equal(frozen.draftAvailability, 'blocked_by_risk_freeze')
  // 有据零操作正对照保持。
  const zero = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0 }))
  assert.equal(zero.released, true)
  assert.equal(zero.draftAvailability, 'no_action')
})

test('人工计划决定闸门：待重锚、失败、非完整对照不得把被阻断草案变为可接受', () => {
  const base = kernel.buildAlipayReviewReport({ context: context(),
    business: kernel.decideAlipayReviewBusiness(facts()), preflight: null, completedAt: COMPLETED_AT,
    precision: null, tradeDrafts: [{ legId: 'leg-1', adviceActionId: 'act-1' }], adviceId: 'adv-1' }).report
  const call = (over = {}) => kernel.gateDraftDecision({ reviewStatus: 'completed', report: base,
    draftState: 'manual_confirmation_required', decision: 'accepted', ...over })
  assert.deepEqual(call(), { allowed: true, code: null })
  // 安全拒绝始终允许。
  for (const over of [{ reviewStatus: 'failed' }, { reviewStatus: 'awaiting_reanchor_confirmation' },
    { draftState: 'blocked_pending_redeemability_and_fee' }, { report: null }]) {
    assert.deepEqual(call({ ...over, decision: 'rejected' }), { allowed: true, code: null }, JSON.stringify(over))
  }
  assert.equal(call({ reviewStatus: 'failed' }).code, 'REVIEW_STATUS_NOT_RELEASED')
  assert.equal(call({ reviewStatus: 'awaiting_reanchor_confirmation', decision: 'modified' }).code, 'REVIEW_STATUS_NOT_RELEASED')
  assert.equal(call({ reviewStatus: 'partial' }).code, 'REVIEW_STATUS_NOT_RELEASED')
  assert.equal(call({ draftState: 'blocked_pending_redeemability_and_fee' }).code, 'DRAFT_BLOCKED_STATE')
  assert.equal(call({ report: { ...base, oneClickWorkflow: { ...base.oneClickWorkflow,
    portfolioComparison: { status: 'partial' } } } }).code, 'REVIEW_COMPARISON_INCOMPLETE')
  assert.equal(call({ report: { ...base, reanchorGate: { state: 'awaiting_confirmation',
    ordersActionable: false, requiresAdditionalConfirmation: true } } }).code, 'PORTFOLIO_REANCHOR_CONFIRMATION_REQUIRED')
  assert.equal(call({ report: { ...base, llmGate: { ...base.llmGate, passed: true, source: 'llm', status: 'available' } } }).code,
    'REVIEW_KERNEL_MARKER_INVALID')
  assert.equal(call({ report: { ...base, oneClickWorkflow: { ...base.oneClickWorkflow, readyForHumanReview: false } } }).code,
    'REVIEW_NOT_RELEASED')
  assert.equal(call({ report: { ...base, oneClickWorkflow: { ...base.oneClickWorkflow,
    draftAvailability: 'blocked_by_risk_freeze' } } }).code, 'REVIEW_DRAFT_AVAILABILITY_NOT_RELEASED')
  assert.equal(call({ report: { ...base, status: 'failed' } }).code, 'REVIEW_REPORT_STATUS_NOT_RELEASED')
  assert.equal(call({ decision: 'unknown' }).code, 'DECISION_KIND_INVALID')
})

test('落库三态：未放行不得写出可核对草案、proposed 建议或 proposed 动作', () => {
  const cases = [
    ['部分完成（资产错误）', { deterministicStatus: 'partial', portfolioReanchorBlocked: false, comparisonIncomplete: false }, 'partial'],
    ['非完整对照', { deterministicStatus: 'completed', portfolioReanchorBlocked: false, comparisonIncomplete: true }, 'partial'],
    ['待重锚', { deterministicStatus: 'completed', portfolioReanchorBlocked: true, comparisonIncomplete: false }, 'awaiting_reanchor_confirmation'],
    ['确定性失败', { deterministicStatus: 'failed', portfolioReanchorBlocked: false, comparisonIncomplete: false }, 'failed'],
    ['未知状态', { deterministicStatus: 'weird', portfolioReanchorBlocked: false, comparisonIncomplete: false }, 'failed'],
  ]
  for (const [label, factsInput, expectedStatus] of cases) {
    const business = kernel.decideDailyReviewBusiness(factsInput)
    assert.equal(business.status, expectedStatus, label)
    assert.equal(business.released, false, label)
    const persisted = kernel.dailyReviewPersistedStates(business)
    assert.deepEqual(persisted, { readyForHumanReview: false, draftAvailability: 'blocked_by_business_facts',
      adviceStatus: 'blocked' }, label)
    // 草案自身声称待人工核对也不得放行：未放行时动作一律 blocked。
    assert.deepEqual(kernel.dailyReviewActionState(business, 'manual_confirmation_required'),
      { status: 'blocked', confidence: 0.7 }, label)
    assert.deepEqual(kernel.dailyReviewActionState(business, 'blocked_pending_redeemability_and_fee'),
      { status: 'blocked', confidence: 0.7 }, label)
  }
  // 正对照：无对比的独立波动与普通手工（无对照缺口、确定性完成）照常放行。
  const released = kernel.decideDailyReviewBusiness({ deterministicStatus: 'completed',
    portfolioReanchorBlocked: false, comparisonIncomplete: false })
  assert.equal(released.released, true)
  assert.deepEqual(kernel.dailyReviewPersistedStates(released),
    { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required', adviceStatus: 'proposed' })
  assert.deepEqual(kernel.dailyReviewActionState(released, 'manual_confirmation_required'),
    { status: 'proposed', confidence: 0.85 })
  assert.deepEqual(kernel.dailyReviewActionState(released, 'blocked_pending_redeemability_and_fee'),
    { status: 'blocked', confidence: 0.7 })
})

test('读模型与写入一致：非完成行、仅参考、未知标志、旧门禁未通过都不算放行，旧失败不改签', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  const report = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [{ legId: 'leg-1', adviceActionId: 'act-1' }],
    adviceId: 'adv-1' }).report
  assert.equal(kernel.readReviewRelease({ reviewStatus: 'completed', report }).released, true)
  for (const reviewStatus of ['partial', 'failed', 'awaiting_reanchor_confirmation', 'running', 'reanchor_resolved', null]) {
    assert.equal(kernel.readReviewRelease({ reviewStatus, report }).released, false, String(reviewStatus))
  }
  const referenceOnly = { ...report, oneClickWorkflow: { ...report.oneClickWorkflow,
    currentAdvice: { ...report.oneClickWorkflow.currentAdvice, status: 'reference_only' } } }
  assert.equal(kernel.readReviewRelease({ reviewStatus: 'completed', report: referenceOnly }).released, false)
  const unknownMarker = { ...report, reviewKernel: { ...report.reviewKernel, version: 2 } }
  const unknown = kernel.readReviewRelease({ reviewStatus: 'completed', report: unknownMarker })
  assert.equal(unknown.kind, 'invalid')
  assert.equal(unknown.released, false)
  const { reviewKernel, explanation, ...legacyRest } = report
  const legacyFailed = { ...legacyRest, status: 'failed', llmGate: { required: true, passed: false, status: 'error', source: null } }
  const legacy = kernel.readReviewRelease({ reviewStatus: 'failed', report: legacyFailed })
  assert.equal(legacy.kind, 'legacy')
  assert.equal(legacy.released, false)
  assert.equal(kernel.readReviewRelease({ reviewStatus: 'completed', report: legacyFailed }).released, false)
  // 读模型不写任何东西：输入报告不被改写。
  assert.deepEqual(report.reviewKernel, kernel.buildReviewKernelMarker())
  assert.equal(report.explanation.status, 'not_requested')
})

test('决定闸门：旧模型门未通过、显式错误与未知标志一律不得放行', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  const base = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [{ legId: 'leg-1', adviceActionId: 'act-1' }],
    adviceId: 'adv-1' }).report
  const { reviewKernel, explanation, ...legacyRest } = base
  const legacyGate = (llmGate) => ({ ...legacyRest, llmGate })
  const call = (report) => kernel.gateDraftDecision({ reviewStatus: 'completed', report,
    draftState: 'manual_confirmation_required', decision: 'accepted' })
  assert.equal(call(legacyGate({ required: true, passed: false, status: 'error', source: null })).code,
    'LEGACY_LLM_GATE_NOT_PASSED')
  assert.equal(call(legacyGate({ required: true, passed: true, status: 'available', source: 'llm' })).allowed, true)
  assert.equal(call({ ...base, errors: [{ symbol: '510300', message: '数据不足' }] }).code, 'REVIEW_ERRORS_PRESENT')
  assert.equal(call({ ...base, reviewKernel: { ...base.reviewKernel, schemaVersion: 'fams.review-business-kernel.v9' } }).code,
    'REVIEW_KERNEL_MARKER_INVALID')
  // 旧失败即使草案声称待核对也不得放行。
  assert.equal(kernel.gateDraftDecision({ reviewStatus: 'failed', report: legacyGate({ required: true, passed: true, status: 'available', source: 'llm' }),
    draftState: 'manual_confirmation_required', decision: 'accepted' }).code, 'REVIEW_STATUS_NOT_RELEASED')
})

test('冻结核验：冻结复核存在而回撤门未冻结、执行资格未知都不得当作已核实', () => {
  // 冻结复核在，但回撤门不是冻结态：与只读原定义冲突，必须拒绝而不是当作正常零操作。
  for (const drawdown of [
    { state: 'normal', multiplier: 1, blockingCodes: [], executionQualified: false },
    { state: 'caution', multiplier: 0.5, blockingCodes: [], executionQualified: false },
  ]) {
    const read = kernel.readStageReviewFreeze(realStageReview({ drawdown }))
    assert.equal(read.frozen, false, JSON.stringify(drawdown))
    assert.ok(read.failures.includes('STAGE_REVIEW_FROZEN_WITHOUT_DRAWDOWN_GATE'), JSON.stringify(drawdown))
    const business = kernel.decideAlipayReviewBusiness(facts({ adviceStatus: 'no_action', draftCount: 0,
      frozen: read.frozen, deterministicFailures: read.failures }))
    assert.equal(business.status, 'failed', JSON.stringify(drawdown))
    assert.equal(business.released, false, JSON.stringify(drawdown))
  }
  // 执行资格未知（缺字段或非布尔）：不得伪装成已核实。
  for (const drawdown of [
    { state: 'frozen', multiplier: 0, blockingCodes: [] },
    { state: 'frozen', multiplier: 0, blockingCodes: [], executionQualified: 'false' },
    { state: 'frozen', multiplier: 0, blockingCodes: [], executionQualified: null },
  ]) {
    const read = kernel.readStageReviewFreeze(realStageReview({ drawdown }))
    assert.equal(read.frozen, false, JSON.stringify(drawdown))
    assert.ok(read.failures.includes('STAGE_REVIEW_DRAWDOWN_EXECUTION_QUALIFIED_UNKNOWN'), JSON.stringify(drawdown))
  }
  // 上游真实形状仍然通过。
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview()), { frozen: true, failures: [] })
  assert.deepEqual(kernel.readStageReviewFreeze(realStageReview({ frozenReview: null,
    drawdown: { state: 'normal', multiplier: 1, blockingCodes: [], executionQualified: true } })),
    { frozen: false, failures: [] })
})

test('合成反例：非空错误、未完对照、阻断重锚与明确业务阻断一律不可操作；已解决、无对照与安全拒绝不受影响', () => {
  const business = kernel.decideAlipayReviewBusiness(facts())
  const base = kernel.buildAlipayReviewReport({ context: context(), business, preflight: null,
    completedAt: COMPLETED_AT, precision: null, tradeDrafts: [{ legId: 'leg-1', adviceActionId: 'act-1' }],
    adviceId: 'adv-1' }).report
  const gate = (report, decision = 'accepted') => kernel.gateDraftDecision({ reviewStatus: 'completed', report,
    draftState: 'manual_confirmation_required', decision })
  const release = (report) => kernel.readReviewRelease({ reviewStatus: 'completed', report })
  // 正对照：合法记录上闸门与读模型一致放行。
  assert.equal(gate(base).allowed, true)
  assert.equal(release(base).released, true)
  const variants = {
    非空错误: { ...base, errors: [{}] },
    未完对照: { ...base, oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: { status: 'partial' } } },
    阻断重锚: { ...base, reanchorGate: { state: 'awaiting_confirmation', ordersActionable: false, requiresAdditionalConfirmation: true } },
    明确业务阻断: { ...base, blockers: ['PLAN_MISSING'] },
  }
  for (const [label, report] of Object.entries(variants)) {
    assert.equal(gate(report).allowed, false, label)
    assert.equal(release(report).released, false, label)
    // 原允许的安全拒绝不受影响；读模型只读，历史仍可读。
    assert.equal(gate(report, 'rejected').allowed, true, label)
    assert.equal(kernel.readReviewKernelState(report).kind, 'v1', label)
    assert.equal(release(report).kind, 'v1', label)
  }
  assert.equal(gate(variants.明确业务阻断).code, 'REVIEW_NOT_RELEASED')
  // 真实已解决的重锚门与完整对照不阻断。
  const resolved = { ...base, reanchorGate: { state: 'clear', ordersActionable: true, requiresAdditionalConfirmation: false },
    oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: { status: 'completed' } } }
  assert.equal(release(resolved).released, true)
  assert.equal(gate(resolved).allowed, true)
  // 合法无对照、无重锚门（缺字段）不算阻断。
  assert.equal(release({ ...base, oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: undefined } }).released, true)
  assert.equal(release({ ...base, reanchorGate: undefined }).released, true)
  // 阻断码仍如实读回，供历史与界面展示；读模型不改写输入。
  assert.deepEqual(release(variants.明确业务阻断).blockers, ['PLAN_MISSING'])
  assert.deepEqual(variants.明确业务阻断.blockers, ['PLAN_MISSING'])
})

test('推理计数：全部内核路径零模型调用', () => {
  assert.equal(modelCalls, 0)
})
