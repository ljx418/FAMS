// BP3 定向自测（前端纯适配层）：直接调用 reviewContractView.ts 的解释读回、迟到判定、请求闸门与绑定复核。
// 不复制实现、不搜源码、不联网、不写文件、不触发任何请求。
import test from 'node:test'
import assert from 'node:assert/strict'

const view = await import('../work/frontend/src/components/review/reviewContractView.ts')

let requests = 0
const originalFetch = globalThis.fetch
globalThis.fetch = () => { requests += 1; throw new Error('request_forbidden_in_bp3_view') }
process.on('exit', () => { globalThis.fetch = originalFetch })

const kernelMarker = { schemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION, version: 1, modelInRuntime: false, statusSource: 'deterministic_business_facts' }
const notRequested = { schemaVersion: view.REVIEW_EXPLANATION_SCHEMA_VERSION, status: 'not_requested', attempted: false, attemptCount: 0, provider: null, model: null, requestedAt: null, failureCode: null }
const notRequestedGate = { required: false, passed: false, status: 'not_requested', source: null, attemptCount: 0, failureCode: null }

// 支付宝形状：报告带 status。
const alipayReport = (over = {}) => ({
  status: 'completed', reviewKernel: kernelMarker, explanation: notRequested, llmGate: notRequestedGate,
  blockers: [], errors: [],
  oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required', tradeDrafts: [{ legId: 'leg-1' }],
    currentAdvice: { status: 'ready_for_review' } },
  ...over,
})

// 波动 v3 形状：报告本身没有 status，也没有 currentAdvice。
const volatilityReport = (over = {}) => ({
  schemaVersion: 'fams.daily-portfolio-review.v3', reviewId: 'rev-vol-1',
  reviewKernel: kernelMarker, explanation: notRequested, llmGate: notRequestedGate,
  blockers: [], errors: [],
  reanchorGate: { state: 'clear', ordersActionable: true, requiresAdditionalConfirmation: false },
  oneClickWorkflow: { volatilityWorkflowSchemaVersion: 'fams.volatility-workflow.v1', hostVisionOnly: true,
    singleConfirmationMode: true, readyForHumanReview: true, currentAdvice: null,
    draftAvailability: 'manual_confirmation_required', tradeDrafts: [] },
  ...over,
})

test('解释响应只读已知字段：密钥、原始响应与提示词不进入视图，绑定版本可核', () => {
  const parsed = view.readExplanationResponse({
    schemaVersion: 'fams.review-explanation-response.v1', status: 'available', reason: null, modelCalled: true,
    source: 'llm', provider: 'deepseek', model: 'deepseek-chat', apiKey: 'should-not-appear',
    rawResponse: { choices: [] }, systemPrompt: 'should-not-appear',
    binding: { reviewId: 'rev-1', bindingString: 'rev-1:fams.review-business-kernel.v1:1:abcdef0123456789',
      kernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION, kernelVersion: 1, evidenceDigest: 'abcdef' },
    explanation: { headline: '结论可复核', overview: '维持观察。', keyPoints: ['一', '二'], risks: ['风险边界'] },
    citations: ['review', 'asset:1'],
    rateLimit: { limit: 3, remaining: 2, resetAt: '2026-12-26T12:01:00.000Z' },
  })
  assert.equal(parsed.status, 'available')
  assert.equal(parsed.source, 'llm')
  assert.equal(parsed.reviewId, 'rev-1')
  assert.equal(parsed.bindingString, 'rev-1:fams.review-business-kernel.v1:1:abcdef0123456789')
  assert.equal(parsed.kernelSchemaVersion, view.REVIEW_KERNEL_SCHEMA_VERSION)
  assert.equal(parsed.kernelVersion, 1)
  assert.equal(parsed.headline, '结论可复核')
  assert.deepEqual(parsed.citations, ['review', 'asset:1'])
  const serialized = JSON.stringify(parsed)
  assert.equal(serialized.includes('should-not-appear'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'apiKey'), false)
})

test('不可用、拒收、读不懂与网络失败只给真实状态与原因，不带业务结论', () => {
  const unavailable = view.readExplanationResponse({ status: 'unavailable', reason: 'explanation_not_enabled', modelCalled: false })
  assert.equal(unavailable.status, 'unavailable')
  assert.equal(unavailable.modelCalled, false)
  assert.equal(unavailable.source, null)
  const unreadable = view.readExplanationResponse('nope')
  assert.equal(unreadable.reason, 'response_unreadable')
  const failed = view.explanationFailureView('network_error')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.reason, 'network_error')
  assert.equal(failed.modelCalled, false)
  assert.equal(view.EXPLANATION_STATUS_TEXT[failed.status].includes('未启用'), false)
})

test('迟到、换 ID 与换版本一律丢弃；响应必须核返回 ID、内核版本与绑定', () => {
  assert.equal(view.acceptExplanationResponse('rev-1', 'rev-1', 'v1', 'v1'), true)
  assert.equal(view.acceptExplanationResponse('rev-2', 'rev-1', 'v1', 'v1'), false)
  assert.equal(view.acceptExplanationResponse('rev-1', 'rev-1', 'v2', 'v1'), false)
  assert.equal(view.acceptExplanationResponse(null, 'rev-1', 'v1', 'v1'), false)
  const base = view.readExplanationResponse({
    status: 'available', modelCalled: true, source: 'llm',
    binding: { reviewId: 'rev-1', bindingString: 'rev-1:fams.review-business-kernel.v1:1:abcdef0123456789',
      kernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION, kernelVersion: 1 },
    explanation: { headline: '结论可复核', overview: '维持观察。' }, citations: ['review'],
  })
  assert.equal(view.acceptExplanationBinding({ requestedReviewId: 'rev-1', response: base, expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION }).ok, true)
  assert.equal(view.acceptExplanationBinding({ requestedReviewId: 'rev-2', response: base, expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION }).ok, false)
  const noBinding = view.readExplanationResponse({ status: 'available', modelCalled: true, source: 'llm', explanation: { headline: 'x', overview: 'y' } })
  assert.equal(view.acceptExplanationBinding({ requestedReviewId: 'rev-1', response: noBinding, expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION }).ok, false)
  const wrongVersion = view.readExplanationResponse({
    status: 'available', modelCalled: true, source: 'llm',
    binding: { reviewId: 'rev-1', bindingString: 'rev-1:legacy:legacy:abcdef0123456789', kernelSchemaVersion: 'fams.review-business-kernel.v0', kernelVersion: 1 },
    explanation: { headline: 'x', overview: 'y' },
  })
  assert.equal(view.acceptExplanationBinding({ requestedReviewId: 'rev-1', response: wrongVersion, expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION }).ok, false)
})

test('请求闸门：真实 v3 报告无 status 也能点；未完成、显式失败、标志非法与旧门未通过不可点', () => {
  const v3 = view.readReviewContract(volatilityReport())
  assert.equal(v3.status, null)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-vol-1', reviewStatus: 'completed', contract: v3 }).allowed, true)
  const alipay = view.readReviewContract(alipayReport())
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract: alipay }).allowed, true)
  assert.equal(view.explanationRequestGate({ reviewId: null, reviewStatus: 'completed', contract: v3 }).allowed, false)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-vol-1', reviewStatus: 'failed', contract: v3 }).allowed, false)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-vol-1', reviewStatus: 'partial', contract: v3 }).allowed, false)
  // 报告显式失败（支付宝口径）不可点；无状态字段不得被当成失败，也不得被当成成功放行。
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract: view.readReviewContract(alipayReport({ status: 'failed' })) }).allowed, false)
  const invalid = view.readReviewContract(volatilityReport({ reviewKernel: { ...kernelMarker, version: 2 } }))
  assert.equal(invalid.kind, 'invalid')
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-vol-1', reviewStatus: 'completed', contract: invalid }).allowed, false)
  const legacyFailed = view.readReviewContract({ oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'manual_confirmation_required' },
    llmGate: { required: true, passed: false } })
  assert.equal(legacyFailed.kind, 'legacy')
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract: legacyFailed }).allowed, false)
  assert.equal(view.explanationRepeatDiscouraged(null), false)
  assert.equal(view.explanationRepeatDiscouraged(view.explanationFailureView('network_error')), false)
  assert.equal(view.explanationRepeatDiscouraged(view.readExplanationResponse({ status: 'available', modelCalled: true, source: 'llm' })), true)
})

test('重锚缺布尔字段维持拒绝：缺失不得算 clear（决定闸门口径不放宽）', () => {
  const full = view.readReviewContract(alipayReport({ reanchorGate: { state: 'clear', ordersActionable: true, requiresAdditionalConfirmation: false } }))
  assert.equal(full.released, true)
  const missingBoth = view.readReviewContract(alipayReport({ reanchorGate: { state: 'clear' } }))
  assert.equal(missingBoth.released, false)
  const missingConfirm = view.readReviewContract(alipayReport({ reanchorGate: { state: 'clear', ordersActionable: true } }))
  assert.equal(missingConfirm.released, false)
  const missingActionable = view.readReviewContract(alipayReport({ reanchorGate: { state: 'clear', requiresAdditionalConfirmation: false } }))
  assert.equal(missingActionable.released, false)
  // 波动 v3 报告无 status：决定闸门仍不放行草案（本轮不改生产者与闸门），但解释按钮只看复盘行状态与服务端封存。
  const v3 = view.readReviewContract(volatilityReport())
  assert.equal(v3.released, false)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-vol-1', reviewStatus: 'completed', contract: v3 }).allowed, true)
})

test('选路：支付宝与波动 v3 互斥可核，旧版、双标、缺身份与未知结构一律不得请求', () => {
  const alipay = view.resolveExplanationRoute(alipayReport(), 'rev-1')
  assert.equal(alipay.route.channel, 'alipay')
  assert.equal(alipay.route.path, '/api/v1/daily-reviews/alipay-one-click/rev-1/explanation')
  const vol = view.resolveExplanationRoute(volatilityReport(), 'rev-vol-1')
  assert.equal(vol.route.channel, 'volatility')
  assert.equal(vol.route.path, '/api/v1/daily-reviews/rev-vol-1/explanation')
  // 双标：同时带两路标志不得请求。
  const dual = view.resolveExplanationRoute({ ...volatilityReport(),
    oneClickWorkflow: { ...volatilityReport().oneClickWorkflow, currentAdvice: { status: 'no_action' } } }, 'rev-vol-1')
  assert.equal(dual.route, null)
  assert.equal(view.resolveExplanationRoute(volatilityReport(), 'rev-other').route, null)
  assert.equal(view.resolveExplanationRoute({ status: 'completed' }, 'rev-1').route, null)
  assert.equal(view.resolveExplanationRoute({ schemaVersion: 'fams.daily-portfolio-review.v2', oneClickWorkflow: {} }, 'rev-1').route, null)
  assert.equal(view.resolveExplanationRoute(null, 'rev-1').route, null)
  assert.equal(view.resolveExplanationRoute(alipayReport(), null).route, null)
  // 闸门带报告时必须能选出唯一入口。
  const contract = view.readReviewContract(alipayReport())
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract, report: alipayReport() }).allowed, true)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract, report: { status: 'completed' } }).allowed, false)
  assert.equal(view.explanationRequestGate({ reviewId: 'rev-1', reviewStatus: 'completed', contract }).allowed, true)
})

test('可读判定：错版本、空响应、非 llm 来源、未真实调用、缺引用或结构不全一律不可读', () => {
  const base = { status: 'available', modelCalled: true, source: 'llm',
    binding: { reviewId: 'rev-1', bindingString: 'rev-1:fams.review-business-kernel.v1:1:abcdef0123456789',
      kernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION, kernelVersion: 1 },
    explanation: { headline: '结论可复核', overview: '维持观察。' }, citations: ['review', 'asset:1'] }
  const readable = (value) => view.isReadableExplanation({ requestedReviewId: 'rev-1', response: view.readExplanationResponse(value),
    expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION })
  assert.equal(readable(base).ok, true)
  assert.equal(readable({ ...base, binding: { ...base.binding, kernelVersion: 99 } }).ok, false)
  assert.equal(readable({ ...base, modelCalled: false }).ok, false)
  assert.equal(readable({ ...base, source: 'rule' }).ok, false)
  assert.equal(readable({ ...base, citations: [] }).ok, false)
  assert.equal(readable({ ...base, citations: ['evidence:internal-1'] }).ok, false)
  assert.equal(readable({}).ok, false)
  assert.equal(readable('nope').ok, false)
  assert.equal(readable({ ...base, binding: { ...base.binding, reviewId: 'rev-2' } }).ok, false)
  assert.equal(readable({ ...base, explanation: { overview: '只有概述。' } }).ok, false)
  assert.equal(readable({ ...base, binding: { ...base.binding, bindingString: '' } }).ok, false)
  // 绑定核对同样拒绝错版本。
  assert.equal(view.acceptExplanationBinding({ requestedReviewId: 'rev-1',
    response: view.readExplanationResponse({ ...base, binding: { ...base.binding, kernelVersion: 99 } }),
    expectedKernelSchemaVersion: view.REVIEW_KERNEL_SCHEMA_VERSION }).ok, false)
})

test('调用计数：适配层零请求', () => {
  assert.equal(requests, 0)
})
