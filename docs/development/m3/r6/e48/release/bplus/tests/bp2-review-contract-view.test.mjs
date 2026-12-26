// BP2 定向自测（纯适配层）：直接调用 work/frontend/src/components/review/reviewContractView.ts。
// 不复制实现、不搜源码、不联网、不写文件、不触发任何请求。
import test from 'node:test'
import assert from 'node:assert/strict'

const view = await import('../work/frontend/src/components/review/reviewContractView.ts')

let requests = 0
const originalFetch = globalThis.fetch
globalThis.fetch = () => { requests += 1; throw new Error('request_forbidden_in_bp2') }
process.on('exit', () => { globalThis.fetch = originalFetch })

const marker = { schemaVersion: 'fams.review-business-kernel.v1', version: 1, modelInRuntime: false,
  statusSource: 'deterministic_business_facts' }
const explanation = (status, over = {}) => ({ schemaVersion: 'fams.review-explanation.v1', status,
  attempted: status === 'available' || status === 'failed', attemptCount: status === 'available' || status === 'failed' ? 1 : 0,
  provider: status === 'available' ? 'openai_compatible' : null, model: status === 'available' ? 'm' : null,
  requestedAt: null, failureCode: status === 'failed' ? 'llm_timeout' : null, ...over })
const notRequestedGate = { required: false, passed: false, status: 'not_requested', source: null, attemptCount: 0, failureCode: null }

const v1 = (over = {}) => ({
  status: 'completed', blockers: [], llmSynthesis: null, llmGate: notRequestedGate,
  reviewKernel: marker, explanation: explanation('not_requested'),
  oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required',
    tradeDrafts: [{ legId: 'leg-1' }] },
  ...over,
})

test('新合同：业务与解释分离，无模型也照常可读', () => {
  const contract = view.readReviewContract(v1())
  assert.equal(contract.kind, 'v1')
  assert.equal(contract.released, true)
  assert.equal(contract.hasDrafts, true)
  assert.equal(contract.explanation.state, 'not_enabled')
  assert.equal(contract.explanation.callerMayExplain, true)
  assert.equal(view.businessTone(contract), 'released')
  assert.equal(view.DRAFT_AVAILABILITY_TEXT[contract.draftAvailability], '待人工核对，未交易')
})

test('零操作与冻结：分别给依据，均无可用草案', () => {
  const zero = view.readReviewContract(v1({ oneClickWorkflow: { readyForHumanReview: true,
    draftAvailability: 'no_action', tradeDrafts: [] } }))
  assert.equal(zero.hasDrafts, false)
  assert.equal(view.DRAFT_AVAILABILITY_TEXT[zero.draftAvailability], '依据核验后本次无操作')
  const frozen = view.readReviewContract(v1({ oneClickWorkflow: { readyForHumanReview: false,
    draftAvailability: 'blocked_by_risk_freeze', tradeDrafts: [] } }))
  assert.equal(frozen.released, false)
  assert.equal(view.businessTone(frozen), 'recorded')
  assert.equal(view.DRAFT_AVAILABILITY_TEXT[frozen.draftAvailability], '风险冻结：不出可用草案')
})

test('旧记录：缺新标志仍按旧约束，旧失败不翻绿', () => {
  const legacyFailed = { status: 'failed', errors: [], llmGate: { required: true, passed: false, source: 'deterministic' },
    oneClickWorkflow: { readyForHumanReview: false, draftAvailability: 'blocked_by_strict_llm_gate', tradeDrafts: [] } }
  const contract = view.readReviewContract(legacyFailed)
  assert.equal(contract.kind, 'legacy')
  assert.equal(contract.released, false)
  assert.equal(view.businessTone(contract), 'failed')
  assert.equal(view.legacyFailureStaysFailed(legacyFailed), true)
  const legacyPassed = { status: 'completed', llmGate: { required: true, passed: true, source: 'llm' },
    oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required', tradeDrafts: [{}] } }
  assert.equal(view.readReviewContract(legacyPassed).released, true)
})

test('未知或错配标志：不得放行，也不得提供动作', () => {
  const forged = v1({ llmGate: { ...notRequestedGate, passed: true, source: 'llm', status: 'available' } })
  const contract = view.readReviewContract(forged)
  assert.equal(contract.kind, 'invalid')
  assert.equal(contract.released, false)
  assert.equal(view.businessTone(contract), 'unknown')
  assert.equal(view.readReviewContract(v1({ reviewKernel: { ...marker, version: 2 } })).kind, 'invalid')
  assert.equal(view.readReviewContract(v1({ explanation: undefined })).kind, 'invalid')
  assert.equal(view.readReviewContract('nope').kind, 'invalid')
})

test('解释状态：未启用、生成中、可读、暂不可用分别展示', () => {
  assert.equal(view.readReviewContract(v1({ explanation: explanation('pending') })).explanation.state, 'generating')
  const readable = view.readReviewContract(v1({ explanation: explanation('available'),
    llmGate: { required: false, passed: true, status: 'available', source: 'llm', attemptCount: 1, failureCode: null } }))
  assert.equal(readable.kind, 'v1')
  assert.equal(readable.explanation.state, 'readable')
  assert.equal(readable.released, true)
  const failed = view.readReviewContract(v1({ explanation: explanation('failed') }))
  assert.equal(failed.explanation.state, 'failed')
  // 解释失败不改业务状态。
  assert.equal(failed.released, true)
  assert.equal(view.businessTone(failed), 'released')
})

test('仅重试解释：BP3 未接通前不得假装有效', () => {
  const failed = view.readReviewContract(v1({ explanation: explanation('failed') }))
  const base = { view: failed, reviewId: 'rev-1', inFlightReviewId: null, responseReviewId: null, allowed: true }
  assert.equal(view.nextExplanationRetry({ ...base, explanationRetryEnabled: false }), 'not_allowed')
  assert.equal(view.nextExplanationRetry({ ...base, explanationRetryEnabled: true }), 'start')
  assert.equal(view.nextExplanationRetry({ ...base, explanationRetryEnabled: true, inFlightReviewId: 'rev-1' }), 'merge')
  assert.equal(view.nextExplanationRetry({ ...base, explanationRetryEnabled: true, responseReviewId: 'rev-2' }), 'discard')
  assert.equal(view.nextExplanationRetry({ ...base, explanationRetryEnabled: true, allowed: false }), 'not_allowed')
  const notFailed = view.readReviewContract(v1())
  assert.equal(view.nextExplanationRetry({ ...base, view: notFailed, explanationRetryEnabled: true }), 'not_allowed')
})

test('迟到响应：换 ID 后丢弃，不写状态', () => {
  assert.equal(view.acceptLateResponse('rev-1', 'rev-1'), true)
  assert.equal(view.acceptLateResponse('rev-1', 'rev-2'), false)
  assert.equal(view.acceptLateResponse(null, 'rev-1'), false)
})

test('人工调整：拦空值、零与超界', () => {
  assert.deepEqual(view.validateManualAmount('', 100), { ok: false, reason: '请输入金额' })
  assert.deepEqual(view.validateManualAmount(null, 100), { ok: false, reason: '请输入金额' })
  assert.deepEqual(view.validateManualAmount('abc', 100), { ok: false, reason: '金额不是有效数字' })
  assert.deepEqual(view.validateManualAmount(0, 100), { ok: false, reason: '金额必须大于 0' })
  assert.deepEqual(view.validateManualAmount(-5, 100), { ok: false, reason: '金额必须大于 0' })
  assert.deepEqual(view.validateManualAmount(101, 100), { ok: false, reason: '金额不能超过完整调整额' })
  assert.deepEqual(view.validateManualAmount('100', 100), { ok: true, value: 100 })
})

test('窄屏：抽屉不宽于视口，360px 不横溢', () => {
  assert.equal(view.clampDrawerWidth(360, 520), 360)
  assert.equal(view.clampDrawerWidth(1440, 520), 520)
  assert.equal(view.clampDrawerWidth(0, 520), 520)
  assert.equal(view.clampDrawerWidth(360, 0), 0)
})

test('前置未受理：只展示缺件，不编复盘号', () => {
  assert.deepEqual(view.preflightMissingView({ blockers: ['CURRENT_ADVICE_EXPIRED'] }),
    { accepted: false, reviewId: null, blockers: ['CURRENT_ADVICE_EXPIRED'] })
  assert.deepEqual(view.preflightMissingView(null), { accepted: false, reviewId: null, blockers: [] })
})

const kernel = await import('../work/backend/src/services/review/reviewKernel.ts')

test('前后端解释识别对照：单改字段一律判为不可信，不得渲染成可读解释，也不得放行', () => {
  const base = kernel.buildExplanationRecord()
  const serverMarker = kernel.buildReviewKernelMarker()
  const serverGate = kernel.buildNotRequestedLlmGate()
  const report = (explanation) => ({ status: 'completed', blockers: [], llmGate: serverGate,
    reviewKernel: serverMarker, explanation,
    oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required',
      tradeDrafts: [{ legId: 'leg-1' }] } })
  const withoutProvider = (() => { const { provider, ...rest } = base; return rest })()
  const cases = [
    base,
    { ...base, status: 'available' },
    { ...base, attemptCount: 2 },
    { ...base, attempted: true },
    { ...base, status: 'pending' },
    { ...base, status: 'available', attempted: true, attemptCount: 1, provider: 'p', model: 'm' },
    { ...base, status: 'failed', attempted: true, attemptCount: 1, failureCode: 'llm_timeout' },
    { ...base, status: 'failed', attempted: true, attemptCount: 1 },
    { ...base, requestedAt: 'not-a-date' },
    { ...base, provider: 'openai_compatible' },
    withoutProvider,
  ]
  for (const explanation of cases) {
    const server = kernel.readReviewKernelState(report(explanation))
    const client = view.readReviewContract(report(explanation))
    assert.equal(client.kind === 'v1', server.kind === 'v1', JSON.stringify(explanation))
    if (server.kind !== 'v1') {
      assert.equal(server.kind, 'invalid', JSON.stringify(explanation))
      assert.equal(client.kind, 'invalid', JSON.stringify(explanation))
      assert.equal(client.released, false, JSON.stringify(explanation))
      assert.equal(view.businessTone(client), 'unknown', JSON.stringify(explanation))
    } else {
      assert.equal(client.released, true, JSON.stringify(explanation))
    }
    // 解释异常不得隐式删掉原草案。
    assert.equal(client.hasDrafts, true, JSON.stringify(explanation))
  }
  // 合法的失败解释不否定有效业务。
  const legitFailed = report({ ...base, status: 'failed', attempted: true, attemptCount: 1, failureCode: 'llm_timeout' })
  assert.equal(kernel.readReviewKernelState(legitFailed).kind, 'v1')
  const failedView = view.readReviewContract(legitFailed)
  assert.equal(failedView.kind, 'v1')
  assert.equal(failedView.released, true)
  assert.equal(failedView.explanation.state, 'failed')
  // 非对象的模型门与仅参考记录同样不放行，且与服务端历史放行判据一致。
  assert.equal(view.readReviewContract({ ...report(base), llmGate: 'passed' }).kind, 'invalid')
  const referenceOnly = { ...report(base), oneClickWorkflow: { readyForHumanReview: true,
    draftAvailability: 'manual_confirmation_required', tradeDrafts: [], currentAdvice: { status: 'reference_only' } } }
  assert.equal(view.readReviewContract(referenceOnly).released, false)
  assert.ok(kernel.historyReleaseBlockers(kernel.readReviewKernelState(referenceOnly), referenceOnly)
    .includes('REVIEW_NOT_RELEASED'))
})

test('合成反例：非空错误、未完对照、阻断重锚与明确业务阻断时合同视图、读模型与闸门三者一致不可操作', () => {
  const base = v1()
  const gate = (report, decision = 'accepted') => kernel.gateDraftDecision({ reviewStatus: 'completed', report,
    draftState: 'manual_confirmation_required', decision })
  const release = (report) => kernel.readReviewRelease({ reviewStatus: 'completed', report })
  const contract = (report) => view.readReviewContract(report)
  assert.equal(contract(base).released, true)
  assert.equal(release(base).released, true)
  assert.equal(gate(base).allowed, true)
  const variants = {
    非空错误: { ...base, errors: [{}] },
    未完对照: { ...base, oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: { status: 'partial' } } },
    阻断重锚: { ...base, reanchorGate: { state: 'awaiting_confirmation', ordersActionable: false, requiresAdditionalConfirmation: true } },
    明确业务阻断: { ...base, blockers: ['PLAN_MISSING'] },
  }
  for (const [label, report] of Object.entries(variants)) {
    assert.equal(contract(report).released, false, label)
    assert.equal(release(report).released, false, label)
    assert.equal(gate(report).allowed, false, label)
    // 安全拒绝仍然允许；历史仍可读：草案与标志不因不可操作而消失。
    assert.equal(gate(report, 'rejected').allowed, true, label)
    assert.equal(contract(report).kind, 'v1', label)
    assert.equal(contract(report).hasDrafts, true, label)
  }
  assert.deepEqual(contract(variants.明确业务阻断).blockers, ['PLAN_MISSING'])
  const resolved = { ...base, reanchorGate: { state: 'clear', ordersActionable: true, requiresAdditionalConfirmation: false },
    oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: { status: 'completed' } } }
  assert.equal(contract(resolved).released, true)
  assert.equal(release(resolved).released, true)
  assert.equal(gate(resolved).allowed, true)
  // 合法无对照：缺字段不算阻断。
  assert.equal(contract({ ...base, oneClickWorkflow: { ...base.oneClickWorkflow, portfolioComparison: undefined } }).released, true)
  // 旧记录带明确业务阻断同样不得翻绿，但仍可读。
  const legacyBlocked = { status: 'completed', llmGate: { required: true, passed: true, source: 'llm' },
    blockers: ['PLAN_MISSING'], oneClickWorkflow: { readyForHumanReview: true,
      draftAvailability: 'manual_confirmation_required', tradeDrafts: [{}] } }
  assert.equal(contract(legacyBlocked).kind, 'legacy')
  assert.equal(contract(legacyBlocked).released, false)
  assert.equal(release(legacyBlocked).released, false)
})

test('调用计数：适配层零请求', () => {
  assert.equal(requests, 0)
})
