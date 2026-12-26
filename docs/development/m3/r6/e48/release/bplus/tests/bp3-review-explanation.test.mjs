// BP3 定向自测：实际调用 work/backend/src/services/review/reviewExplanation.ts 的导出函数、explain 调用链与解释专用传输。
// 读取、提供方请求与 HTTP 发送都注入为内存实现（不接数据库、不联网、不启动服务）；不复制实现、不搜源码。
// 夹具按真实生产者结构：波动 v3 报告本身没有 status、没有 currentAdvice，prisma advice 也不写 validUntil；
// 支付宝一键报告带 status 与 currentAdvice.validUntil。包内未附 r4VolContinuity，真实 projectVolatilityDrafts
// 的摘要规则无法在本包执行，因此波动路径显式注入投影（只按已验证回执形状读取），不算真实封存通过。
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { resolve as stubResolve } from './support/hooks.mjs'

registerHooks({ resolve: stubResolve })

const explanation = await import('../work/backend/src/services/review/reviewExplanation.ts')
const llmConfig = await import('../work/backend/src/config/llmConfig.ts')
const kernel = await import('../work/backend/src/services/review/reviewKernel.ts')

let modelCalls = 0
const originalFetch = globalThis.fetch
globalThis.fetch = () => { modelCalls += 1; throw new Error('network_forbidden_in_bp3') }
process.on('exit', () => { globalThis.fetch = originalFetch })

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const FUTURE = '2026-12-27T00:00:00.000Z'
const FUTURE_ALT = '2026-12-27T06:00:00.000Z'
const PAST = '2026-12-25T00:00:00.000Z'
const marker = kernel.buildReviewKernelMarker()
const explanationRecord = kernel.buildExplanationRecord()
const notRequestedGate = kernel.buildNotRequestedLlmGate()

// 真实波动 v3 形状：报告无 status、无 currentAdvice；完成证据在 row.status、operation.id/status、dataQuality.status。
const volatilityReview = (over = {}) => ({
  id: 'rev-vol-1', userId: 'default', status: 'completed', sessionType: 'open',
  generatedAt: '2026-12-26T09:40:00.000Z', completedAt: '2026-12-26T09:41:00.000Z',
  operation: { id: 'op-1', userId: 'default', status: 'completed' },
  advice: { id: 'adv-1', userId: 'default', status: 'proposed' },
  dataQuality: { status: 'completed', deterministicStatus: 'completed', reviewedAssets: 1, failedAssets: 0, errors: [] },
  report: {
    schemaVersion: 'fams.daily-portfolio-review.v3',
    reviewId: 'rev-vol-1',
    generatedAt: '2026-12-26T09:40:00.000Z',
    completedAt: '2026-12-26T09:41:00.000Z',
    sessionType: 'open', triggerSource: 'user',
    portfolio: { totalValue: 100000, immediateBuyBudget: { compilation: { status: 'passed' } } },
    strategy: { assessment: { status: 'maintain', conclusion: '本轮维持观察，不新增风险。' } },
    assets: [{ symbol: '601127', name: '赛力斯', action: 'needs_review',
      grid: { status: 'manual_draft', blockers: [], orders: [{ id: 'o1', status: 'active' }] },
      buybackGrid: { orders: [] } }],
    manualOrderDrafts: { actionableOrders: [{ symbol: '601127', side: 'buy', price: 10.5, quantity: 100, amount: 1050,
      validUntil: FUTURE, status: 'active', activationStatus: 'active', conflictStatus: 'none', actionability: 'actionable',
      triggerCondition: { orderRef: 'ref-1', effectiveStatus: 'active', activationStatus: 'active',
        quote: { fresh: true, livePrice: 10.6, asOf: '2026-12-26T09:40:00.000Z' } } }] },
    attentionCandidates: [{ symbol: '600276', source: 'holding', reason: '估值证据不足。', evidenceRefs: ['ev-internal-1'] }],
    errors: [], blockers: [],
    reanchorGate: { schemaVersion: 'fams.reanchor-gate.v1', state: 'clear', ordersActionable: true,
      requiresAdditionalConfirmation: false, rulesVersion: 'auto-reanchor-v1', candidates: [] },
    reviewKernel: marker, explanation: explanationRecord, llmGate: notRequestedGate,
    oneClickWorkflow: { volatilityWorkflowSchemaVersion: 'fams.volatility-workflow.v1', hostVisionOnly: true,
      singleConfirmationMode: true, readyForHumanReview: true, currentAdvice: null,
      draftAvailability: 'manual_confirmation_required', tradeDrafts: [],
      singleConfirmation: { checkHash: 'hash-1', confirmedAt: '2026-12-26T09:39:00.000Z' } },
    executionBoundary: { planDraftOnly: true, formalTradingUnlocked: false, autoTradeUnlocked: false,
      canCreateOrder: false, orderCreateAllowed: false },
    volatilityAudit: { version: 1, ledgerRef: 'ledger-1', snapshotId: 'snap-1', pairing: [], capacity: [],
      anchors: [], validUntil: FUTURE, digest: 'digest-not-verified-in-g1' },
  },
  ...over,
})

// 真实支付宝一键形状：报告带 status，currentAdvice 带 validUntil。
const alipayReview = (over = {}) => ({
  id: 'rev-alipay-1', userId: 'default', status: 'completed', sessionType: 'manual',
  generatedAt: '2026-12-26T10:00:00.000Z', completedAt: '2026-12-26T10:01:00.000Z',
  operation: { id: 'op-2', userId: 'default', status: 'completed' },
  advice: { id: 'adv-2', userId: 'default', status: 'proposed' },
  dataQuality: { status: 'completed' },
  report: {
    status: 'completed', reviewId: 'rev-alipay-1', reviewKernel: marker, explanation: explanationRecord,
    llmGate: notRequestedGate, blockers: [],
    strategy: { assessment: { status: 'maintain', conclusion: '依据核验后本次无操作。' } },
    assets: [], attentionCandidates: [], errors: [],
    oneClickWorkflow: { readyForHumanReview: true, draftAvailability: 'no_action', tradeDrafts: [],
      currentAdvice: { status: 'no_action', validUntil: FUTURE, adviceDigest: 'digest-a' } },
    executionBoundary: { planDraftOnly: true, formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false },
  },
  ...over,
})

// 作者自测显式注入的投影：只按已验证回执的形状读取，不重写摘要规则，也不假定有效期。
const volatilityProjection = (report) => {
  const value = report
  if (value?.precisionRedacted === true || value?.amountDisclosure === 'withheld_non_transaction_grade') {
    return { blockers: ['VOL_PRECISION_WITHHELD'], validUntil: null }
  }
  if (value?.volatilityAudit?.denied) return { blockers: [value.volatilityAudit.denied], validUntil: null }
  if (value?.volatilityAudit?.version !== 1) return { blockers: ['VOL_AUDIT_REQUIRED'], validUntil: null }
  const rows = value?.manualOrderDrafts?.actionableOrders
  if (!Array.isArray(rows) || rows.length === 0) return { blockers: ['VOL_NO_ACTIVE_DRAFT'], validUntil: null }
  return { blockers: [], validUntil: rows[0].validUntil }
}

const enabledConfig = (over = {}) => ({
  enabled: true, provider: 'deepseek', configured: true, apiKey: 'test-key-not-real', model: 'deepseek-chat',
  destination: 'https://api.deepseek.com/chat/completions', timeoutMs: 5_000, reason: null, ...over,
})

const makeService = ({ review, transport, config, now, rateLimit, readReview, readReviewWithProof, projection }) => {
  const calls = { reads: 0, model: 0, inputs: [] }
  const before = JSON.stringify(review)
  const service = explanation.createReviewExplanationService({
    readReview: readReview ?? (async () => {
      calls.reads += 1
      if (review === null) throw new Error('Daily review run not found')
      return review
    }),
    ...(readReviewWithProof ? { readReviewWithProof } : {}),
    requestExplanation: async (input) => {
      calls.model += 1
      calls.inputs.push(input)
      return transport ? transport(input) : '{}'
    },
    now: now ?? (() => NOW),
    config: config ? () => config : undefined,
    rateLimit,
    volatilityProjection: projection === undefined ? volatilityProjection : projection,
  })
  return { service, calls, unchanged: () => JSON.stringify(review) === before }
}

const validPayload = (facts, over = {}) => JSON.stringify({
  headline: '本轮结论可复核',
  overview: '维持观察，不新增风险。',
  keyPoints: ['重点标的仅保留人工计划草案'],
  risks: ['证据不足时不得据此提高仓位'],
  citations: [facts.refs[0]],
  ...over,
})

const ENV_KEYS = ['FAMS_LLM_PROVIDER', 'LLM_PROVIDER', 'FAMS_LLM_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY',
  'MINIMAX_API_KEY', 'FAMS_LLM_BASE_URL', 'LLM_BASE_URL', 'FAMS_LLM_MODEL', 'LLM_MODEL', 'FAMS_LLM_TIMEOUT_MS',
  'FAMS_CHAT_LLM_ENABLED', 'FAMS_REVIEW_EXPLANATION_ENABLED']

const withEnv = async (vars, run) => {
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, vars)
  try {
    return await run()
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

test('夹具形状：波动 v3 报告确实没有 status 与 currentAdvice，支付宝报告带 status 与有效期', () => {
  const vol = volatilityReview()
  assert.equal(Object.prototype.hasOwnProperty.call(vol.report, 'status'), false)
  assert.equal(vol.report.oneClickWorkflow.currentAdvice, null)
  assert.equal(Object.prototype.hasOwnProperty.call(vol.advice, 'validUntil'), false)
  assert.equal(vol.report.schemaVersion, 'fams.daily-portfolio-review.v3')
  const alipay = alipayReview()
  assert.equal(alipay.report.status, 'completed')
  assert.equal(alipay.report.oneClickWorkflow.currentAdvice.validUntil, FUTURE)
})

test('双路：真实 v3 波动复盘与支付宝当期建议（含零操作与冻结）都可解释，且不改业务对象', async () => {
  const cases = [
    ['波动 v3', volatilityReview()],
    ['支付宝零操作', alipayReview()],
    ['支付宝风险冻结', alipayReview({ report: { ...alipayReview().report,
      oneClickWorkflow: { readyForHumanReview: false, draftAvailability: 'blocked_by_risk_freeze', tradeDrafts: [],
        currentAdvice: { status: 'ready_for_review', validUntil: FUTURE, adviceDigest: 'digest-f' } } } })],
  ]
  for (const [label, review] of cases) {
    const facts = explanation.buildExplanationFacts(review)
    const { service, calls, unchanged } = makeService({ review, config: enabledConfig(), transport: async () => validPayload(facts) })
    const result = await service.explain({ userId: 'default', reviewId: review.id })
    assert.equal(result.status, 'available', label)
    assert.equal(result.modelCalled, true, label)
    assert.equal(result.source, 'llm', label)
    assert.equal(result.explanation.headline, '本轮结论可复核', label)
    assert.ok(result.citations.every((citation) => facts.refs.includes(citation)), label)
    assert.equal(result.binding.reviewId, review.id, label)
    assert.equal(calls.model, 1, label)
    assert.equal(unchanged(), true, label)
    assert.ok(calls.inputs[0].userPrompt.length > 0, label)
    assert.equal(calls.inputs[0].userPrompt.includes(review.id), false, label)
    const serialized = JSON.stringify(result)
    assert.equal(serialized.includes('test-key-not-real'), false, label)
    assert.equal(serialized.includes('受控解释器'), false, label)
  }
})

test('出站事实只含枚举、公用指标与匿名引用：原 ID、时间、标的、名称、理由、错误与内部引用都不出站', () => {
  const review = volatilityReview()
  const facts = explanation.buildExplanationFacts(review)
  const prompts = explanation.buildExplanationPrompts(facts)
  const outbound = JSON.stringify(facts.payload) + prompts.userPrompt + prompts.systemPrompt
  for (const forbidden of ['rev-vol-1', 'default', '601127', '600276', '赛力斯', '估值证据不足',
    '本轮维持观察', 'ev-internal-1', '2026-12-26T09:40:00.000Z', 'ref-1', 'o1', 'ledger-1']) {
    assert.equal(outbound.includes(forbidden), false, forbidden)
  }
  assert.equal(facts.trace['asset:1'], 'symbol:601127')
  assert.equal(JSON.stringify(facts.payload).includes('symbol'), false)
  assert.equal(facts.numbers.includes('2026'), false)
  assert.equal(facts.numbers.includes('601127'), false)
  for (const number of facts.numbers) assert.equal(number.includes('.'), false, number)
})

test('双供应商单选与无钥禁用：只请求选定的一家，默认关闭，目的地与供应商都要核', async () => {
  for (const [provider, destination] of [
    ['deepseek', 'https://api.deepseek.com/chat/completions'],
    ['minimax', 'https://api.minimaxi.com/v1/chat/completions'],
  ]) {
    const review = volatilityReview()
    const facts = explanation.buildExplanationFacts(review)
    const { service, calls } = makeService({ review, config: enabledConfig({ provider, destination, model: provider === 'minimax' ? 'MiniMax-M2.7' : 'deepseek-chat' }), transport: async () => validPayload(facts) })
    const result = await service.explain({ userId: 'default', reviewId: review.id })
    assert.equal(result.status, 'available', provider)
    assert.equal(calls.model, 1, provider)
    assert.equal(calls.inputs[0].provider, provider)
    assert.equal(calls.inputs[0].destination, destination)
  }
  const review = volatilityReview()
  const disabled = makeService({ review, config: { ...enabledConfig(), enabled: false, reason: 'explanation_not_enabled' } })
  const disabledResult = await disabled.service.explain({ userId: 'default', reviewId: review.id })
  assert.equal(disabledResult.status, 'unavailable')
  assert.equal(disabledResult.reason, 'explanation_not_enabled')
  assert.equal(disabled.calls.model, 0)

  await withEnv({ DEEPSEEK_API_KEY: 'd' }, async () => {
    assert.equal(llmConfig.getFamsReviewExplanationConfig().reason, 'explanation_not_enabled')
  })
  await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true' }, async () => {
    assert.equal(llmConfig.getFamsReviewExplanationConfig().reason, 'llm_not_configured')
  })
  await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', DEEPSEEK_API_KEY: 'd' }, async () => {
    const config = llmConfig.getFamsReviewExplanationConfig()
    assert.equal(config.enabled, true)
    assert.equal(config.destination, 'https://api.deepseek.com/chat/completions')
  })
  await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', OPENAI_API_KEY: 'o' }, async () => {
    assert.equal(llmConfig.getFamsReviewExplanationConfig().reason, 'provider_not_supported')
  })
  await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', DEEPSEEK_API_KEY: 'd', FAMS_LLM_BASE_URL: 'http://evil.example' }, async () => {
    assert.equal(llmConfig.getFamsReviewExplanationConfig().reason, 'destination_not_allowed')
  })
})

test('双钥不切换：显式 deepseek 时两家密钥并存也只用选定的一家，失败不跨商备用；无明确选择、拼错、缺本商钥与禁用一律不默换', async () => {
  const config = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: 'd', MINIMAX_API_KEY: 'm' }, () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(config.provider, 'deepseek')
  const review = volatilityReview()
  const { service, calls } = makeService({ review, config, transport: async () => { throw new Error('provider error') } })
  const result = await service.explain({ userId: 'default', reviewId: review.id })
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'llm_request_failed')
  assert.equal(calls.model, 1)
  assert.deepEqual(calls.inputs.map((input) => input.provider), ['deepseek'])

  // 两家钥并存但没有明确选择：必须要求明确选一家，不得自动投 DeepSeek。
  const ambiguous = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', DEEPSEEK_API_KEY: 'd', MINIMAX_API_KEY: 'm' },
    () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(ambiguous.enabled, false)
  assert.equal(ambiguous.provider, null)
  assert.equal(ambiguous.reason, 'provider_selection_required')
  // 名称拼错：非法供应商不得默换成别家。
  const misspelled = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'deepseak', DEEPSEEK_API_KEY: 'd' },
    () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(misspelled.enabled, false)
  assert.equal(misspelled.reason, 'provider_invalid')
  // 显式 OpenAI 但无本商钥：不得改投 DeepSeek/MiniMax。
  const openaiNoKey = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'openai',
    DEEPSEEK_API_KEY: 'd', MINIMAX_API_KEY: 'm' }, () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(openaiNoKey.enabled, false)
  assert.equal(openaiNoKey.reason, 'llm_not_configured')
  // 两家分别指定：各自只认本商。
  const minimax = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'minimax',
    DEEPSEEK_API_KEY: 'd', MINIMAX_API_KEY: 'm' }, () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(minimax.enabled, true)
  assert.equal(minimax.provider, 'minimax')
  assert.equal(minimax.destination, 'https://api.minimaxi.com/v1/chat/completions')
  const deepseek = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: 'd', MINIMAX_API_KEY: 'm' }, () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(deepseek.enabled, true)
  assert.equal(deepseek.provider, 'deepseek')
  // 显式禁用与通用钥不推断厂商。
  const disabled = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_PROVIDER: 'disabled', DEEPSEEK_API_KEY: 'd' },
    () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.reason, 'provider_disabled')
  const generic = await withEnv({ FAMS_REVIEW_EXPLANATION_ENABLED: 'true', FAMS_LLM_API_KEY: 'g' },
    () => llmConfig.getFamsReviewExplanationConfig())
  assert.equal(generic.enabled, false)
  assert.equal(generic.reason, 'llm_not_configured')
})

test('波动 v3 负例：身份、绑定、操作、数据质量、矛盾、封存与有效期缺一即不请求', async () => {
  const base = volatilityReview()
  const report = base.report
  // 真的不带 dataQuality 键（留 undefined 仍算存在）。
  const withoutDataQuality = (() => { const next = { ...base }; delete next.dataQuality; return next })()
  const cases = [
    ['跨户', { ...base, userId: 'other' }, 'cross_account'],
    ['操作跨户', { ...base, operation: { id: 'op-1', userId: 'other', status: 'completed' } }, 'cross_account'],
    ['建议跨户', { ...base, advice: { id: 'adv-1', userId: 'other', status: 'proposed' } }, 'cross_account'],
    ['网格计划跨户', { ...base, gridPlans: [{ id: 'gp-1', userId: 'other' }] }, 'cross_account'],
    ['报告身份错配', { ...base, report: { ...report, reviewId: 'rev-other' } }, 'report_identity_mismatch'],
    ['复盘未完成', { ...base, status: 'failed' }, 'review_not_completed'],
    ['待重锚', { ...base, status: 'awaiting_reanchor_confirmation' }, 'review_not_completed'],
    ['操作未绑定', { ...base, operation: { userId: 'default', status: 'completed' } }, 'operation_not_bound'],
    ['操作未完成', { ...base, operation: { id: 'op-1', userId: 'default', status: 'running' } }, 'operation_not_completed'],
    ['缺数据质量', withoutDataQuality, 'data_quality_missing'],
    ['数据质量未完成', { ...base, dataQuality: { status: 'partial', deterministicStatus: 'partial' } }, 'data_quality_status_mismatch'],
    ['确定性状态矛盾', { ...base, dataQuality: { status: 'completed', deterministicStatus: 'partial' } }, 'data_quality_status_mismatch'],
    ['报告缺完成时间', { ...base, report: { ...report, completedAt: '' } }, 'report_completion_missing'],
    ['有错误', { ...base, report: { ...report, errors: [{ symbol: '601127', message: '行情不足。' }] } }, 'report_errors_present'],
    ['有阻断', { ...base, report: { ...report, blockers: ['PLAN_MISSING'] } }, 'report_blockers_present'],
    ['重锚未清', { ...base, report: { ...report, reanchorGate: { ...report.reanchorGate, state: 'awaiting_confirmation' } } }, 'reanchor_gate_not_clear'],
    ['拟单不可执行', { ...base, report: { ...report, reanchorGate: { ...report.reanchorGate, ordersActionable: false } } }, 'reanchor_gate_not_clear'],
    ['仍需额外确认', { ...base, report: { ...report, reanchorGate: { ...report.reanchorGate, requiresAdditionalConfirmation: true } } }, 'reanchor_gate_not_clear'],
    ['边界矛盾', { ...base, report: { ...report, executionBoundary: { ...report.executionBoundary, canCreateOrder: true } } }, 'execution_boundary_contradiction'],
    ['标志非法', { ...base, report: { ...report, reviewKernel: { ...marker, version: 2 } } }, 'kernel_marker_invalid'],
    ['形状矛盾', { ...base, report: { ...report, schemaVersion: 'fams.daily-portfolio-review.v2' } }, 'volatility_shape_mismatch'],
    ['封存被拒', { ...base, report: { ...report, volatilityAudit: { version: 1, denied: 'VOL_AUDIT_MISMATCH' } } }, 'VOL_AUDIT_MISMATCH'],
    ['缺封存回执', { ...base, report: { ...report, volatilityAudit: undefined } }, 'VOL_AUDIT_REQUIRED'],
    ['降精度', { ...base, report: { ...report, precisionRedacted: true } }, 'VOL_PRECISION_WITHHELD'],
    ['无有效草案', { ...base, report: { ...report, manualOrderDrafts: { actionableOrders: [] } } }, 'VOL_NO_ACTIVE_DRAFT'],
    ['回执无有效期', { ...base, report: { ...report, manualOrderDrafts: { actionableOrders: [{ ...report.manualOrderDrafts.actionableOrders[0], validUntil: null }] } } }, 'source_validity_missing'],
    ['回执有效期读不懂', { ...base, report: { ...report, manualOrderDrafts: { actionableOrders: [{ ...report.manualOrderDrafts.actionableOrders[0], validUntil: 20261227 }] } } }, 'source_validity_unverifiable'],
    ['回执已过期', { ...base, report: { ...report, manualOrderDrafts: { actionableOrders: [{ ...report.manualOrderDrafts.actionableOrders[0], validUntil: PAST }] } } }, 'source_expired'],
  ]
  for (const [label, review, reason] of cases) {
    const { service, calls, unchanged } = makeService({ review, config: enabledConfig(), transport: async () => '{}' })
    const result = await service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
    assert.equal(result.status, 'unavailable', label)
    assert.equal(result.reason, reason, label)
    assert.equal(result.modelCalled, false, label)
    assert.equal(calls.model, 0, label)
    assert.equal(unchanged(), true, label)
  }
  // 未注入投影不得假成功；输入 ID 不匹配与缺主体同样不请求。
  const noProjection = makeService({ review: base, config: enabledConfig(), transport: async () => '{}', projection: null })
  const noProjectionResult = await noProjection.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(noProjectionResult.status, 'unavailable')
  assert.equal(noProjectionResult.reason, 'volatility_projection_unavailable')
  assert.equal(noProjection.calls.model, 0)
  const mismatched = makeService({ review: base, config: enabledConfig(), transport: async () => '{}' })
  assert.equal((await mismatched.service.explain({ userId: 'default', reviewId: 'rev-other' })).reason, 'review_identity_mismatch')
  const subjectless = makeService({ review: { ...base, userId: undefined }, config: enabledConfig(), transport: async () => '{}' })
  assert.equal((await subjectless.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })).reason, 'review_subject_missing')
  const missing = makeService({ review: null, config: enabledConfig() })
  assert.equal((await missing.service.explain({ userId: 'default', reviewId: 'rev-missing' })).reason, 'review_not_found')
})

test('支付宝口径不放宽：缺 status、未知版本、无实据、缺有效期与过期一律不请求；仅历史分析不算一键', async () => {
  const base = alipayReview()
  const report = base.report
  const cases = [
    ['报告缺状态', { ...base, report: { ...report, status: undefined } }, 'report_status_missing'],
    ['报告失败', { ...base, report: { ...report, status: 'failed' } }, 'report_not_completed'],
    ['未知标志', { ...base, report: { ...report, reviewKernel: { ...marker, version: 2 } } }, 'kernel_marker_invalid'],
    ['旧版无标志', { ...base, report: (() => { const next = { ...report }; delete next.reviewKernel; delete next.explanation; return next })() }, 'kernel_version_unknown'],
    ['无实据', { ...base, report: { ...report, assets: [], attentionCandidates: [], blockers: [],
      strategy: { assessment: {} }, oneClickWorkflow: { ...report.oneClickWorkflow, currentAdvice: { validUntil: FUTURE } } } }, 'evidence_missing'],
    ['缺有效期', { ...base, report: { ...report, oneClickWorkflow: { ...report.oneClickWorkflow, currentAdvice: { status: 'no_action' } } } }, 'source_validity_missing'],
    ['有效期读不懂', { ...base, report: { ...report, oneClickWorkflow: { ...report.oneClickWorkflow, currentAdvice: { status: 'no_action', validUntil: 20261227 } } } }, 'source_validity_unverifiable'],
    ['过期', { ...base, report: { ...report, oneClickWorkflow: { ...report.oneClickWorkflow, currentAdvice: { status: 'no_action', validUntil: PAST } } } }, 'source_expired'],
    ['仅历史分析', { ...base, report: { status: 'completed', reviewId: 'rev-alipay-1', reviewKernel: marker, explanation: explanationRecord,
      strategy: { assessment: { status: 'maintain' } } } }, 'source_validity_missing'],
  ]
  for (const [label, review, reason] of cases) {
    const { service, calls } = makeService({ review, config: enabledConfig(), transport: async () => '{}' })
    const result = await service.explain({ userId: 'default', reviewId: 'rev-alipay-1' })
    assert.equal(result.status, 'unavailable', label)
    assert.equal(result.reason, reason, label)
    assert.equal(calls.model, 0, label)
  }
})

test('有效期：回执与当期建议的 Date 与 ISO 字符串都识别，Date 不得被忽略', async () => {
  const futureDate = new Date(FUTURE)
  const pastDate = new Date(PAST)
  const volFuture = volatilityReview()
  volFuture.report.manualOrderDrafts.actionableOrders[0].validUntil = futureDate
  const facts = explanation.buildExplanationFacts(volFuture)
  const ok = makeService({ review: volFuture, config: enabledConfig(), transport: async () => validPayload(facts) })
  assert.equal((await ok.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })).status, 'available')

  const volPast = volatilityReview()
  volPast.report.manualOrderDrafts.actionableOrders[0].validUntil = pastDate
  const bad = makeService({ review: volPast, config: enabledConfig(), transport: async () => validPayload(facts) })
  const badResult = await bad.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(badResult.status, 'unavailable')
  assert.equal(badResult.reason, 'source_expired')
  assert.equal(bad.calls.model, 0)

  const volInvalid = volatilityReview()
  volInvalid.report.manualOrderDrafts.actionableOrders[0].validUntil = new Date('not-a-date')
  const broken = makeService({ review: volInvalid, config: enabledConfig(), transport: async () => validPayload(facts) })
  assert.equal((await broken.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })).reason, 'source_validity_unverifiable')

  const alipayDate = alipayReview()
  alipayDate.report.oneClickWorkflow.currentAdvice.validUntil = futureDate
  const alipayFacts = explanation.buildExplanationFacts(alipayDate)
  const alipayOk = makeService({ review: alipayDate, config: enabledConfig(), transport: async () => validPayload(alipayFacts) })
  assert.equal((await alipayOk.service.explain({ userId: 'default', reviewId: 'rev-alipay-1' })).status, 'available')
})

test('强结构与越权文本：空引用、额外字段、错引用、关系不符、错标的、补造数字与价格表述一律拒收', async () => {
  const review = volatilityReview()
  const facts = explanation.buildExplanationFacts(review)
  const cases = [
    ['结构错', '抱歉，我无法解释。', 'invalid_response'],
    ['缺字段', JSON.stringify({ headline: '只有标题' }), 'invalid_response'],
    ['额外字段', validPayload(facts, { advice: '买入' }), 'unexpected_field'],
    ['越权指令', validPayload(facts, { overview: '建议买入该标的。' }), 'over_privileged_text'],
    ['外部命令', validPayload(facts, { overview: '可运行 curl http://example.com 查看。' }), 'over_privileged_text'],
    ['错标的', validPayload(facts, { overview: '关注 999999 的变化。' }), 'unknown_symbol'],
    ['补造数字', validPayload(facts, { overview: '本轮金额 12345.67 元。' }), 'unverified_number'],
    ['原 ID 数字当价格', validPayload(facts, { overview: '参考编号 2026 的走势。' }), 'unverified_number'],
    ['错引用', validPayload(facts, { citations: ['asset:000001'] }), 'unknown_citation'],
    ['内部引用', validPayload(facts, { overview: '依据 evidence:ev-internal-1。' }), 'unknown_citation'],
    ['空引用', validPayload(facts, { citations: [] }), 'empty_citations'],
    ['重复引用', validPayload(facts, { citations: [facts.refs[0], facts.refs[0]] }), 'duplicate_citation'],
    ['关系不符', validPayload(facts, { overview: '关注 asset:1 的草案。' }), 'citation_relation_mismatch'],
    ['价格表述', validPayload(facts, { overview: '目标价与成本价均未提供。' }), 'price_or_amount_text'],
    ['超长字段', validPayload(facts, { overview: '长'.repeat(421) }), 'invalid_response'],
  ]
  for (const [label, payload, reason] of cases) {
    const { service, calls, unchanged } = makeService({ review, config: enabledConfig(), transport: async () => payload })
    const result = await service.explain({ userId: 'default', reviewId: review.id })
    assert.equal(result.status, 'rejected', label)
    assert.equal(result.reason, reason, label)
    assert.equal(result.modelCalled, true, label)
    assert.equal(result.explanation, null, label)
    assert.equal(calls.model, 1, label)
    assert.equal(unchanged(), true, label)
  }
})

test('本地强绑定：封存回执、草案、证据、组合与规则版本变动都使旧解释失效（完成后再核）', async () => {
  const mutators = [
    ['封存摘要', (review) => { review.report.volatilityAudit.digest = 'digest-changed' }],
    ['草案有效期', (review) => { review.report.manualOrderDrafts.actionableOrders[0].validUntil = FUTURE_ALT }],
    ['证据', (review) => { review.report.attentionCandidates[0].reason = '理由已变化。' }],
    ['组合', (review) => { review.report.portfolio.totalValue = 120000 }],
    ['规则版本', (review) => { review.report.reanchorGate.rulesVersion = 'auto-reanchor-v2' }],
    ['结论', (review) => { review.report.strategy.assessment.conclusion = '结论已变化。' }],
  ]
  for (const [label, mutate] of mutators) {
    const review = volatilityReview()
    const facts = explanation.buildExplanationFacts(review)
    const before = explanation.buildExplanationBinding(review, facts)
    const { service } = makeService({ review, config: enabledConfig(), transport: async () => {
      mutate(review)
      return validPayload(facts)
    } })
    const result = await service.explain({ userId: 'default', reviewId: review.id })
    assert.equal(result.status, 'discarded', label)
    assert.equal(result.reason, 'binding_changed', label)
    assert.equal(result.explanation, null, label)
    assert.notEqual(explanation.buildExplanationBinding(review).evidenceDigest, before.evidenceDigest, label)
  }
  // 完成后变成不可解释：同样按请求前规则作废。
  const blocked = volatilityReview()
  const blockedFacts = explanation.buildExplanationFacts(blocked)
  const blockedService = makeService({ review: blocked, config: enabledConfig(), transport: async () => {
    blocked.report.blockers = ['PLAN_MISSING']
    return validPayload(blockedFacts)
  } })
  const blockedResult = await blockedService.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(blockedResult.status, 'discarded')
  assert.equal(blockedResult.reason, 'report_blockers_present')
  assert.equal(blockedResult.explanation, null)
})

test('限流与超时：限流可见，超时有界且不自动重发', async () => {
  const review = volatilityReview()
  const facts = explanation.buildExplanationFacts(review)
  const limited = makeService({ review, config: enabledConfig(), rateLimit: { limit: 1, windowMs: 60_000 },
    transport: async () => validPayload(facts) })
  const first = await limited.service.explain({ userId: 'default', reviewId: review.id })
  assert.equal(first.status, 'available')
  const second = await limited.service.explain({ userId: 'default', reviewId: review.id })
  assert.equal(second.status, 'rate_limited')
  assert.equal(second.modelCalled, false)
  assert.equal(second.rateLimit.remaining, 0)
  assert.equal(limited.calls.model, 1)

  const slow = makeService({ review, config: enabledConfig({ timeoutMs: 20 }),
    transport: async () => { await new Promise((resolve) => setTimeout(resolve, 200)); return validPayload(facts) } })
  const timedOut = await slow.service.explain({ userId: 'default', reviewId: review.id })
  assert.equal(timedOut.status, 'timeout')
  assert.equal(timedOut.reason, 'llm_timeout')
  assert.equal(timedOut.modelCalled, true)
  assert.equal(timedOut.explanation, null)
  assert.equal(slow.calls.model, 1)
})

test('重复与迟到：同绑定在途合并；完成后原复盘变化、过期或读不到一律作废', async () => {
  const review = volatilityReview()
  const facts = explanation.buildExplanationFacts(review)
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  const merged = makeService({ review, config: enabledConfig(), transport: async () => { await gate; return validPayload(facts) } })
  const first = merged.service.explain({ userId: 'default', reviewId: review.id })
  const second = merged.service.explain({ userId: 'default', reviewId: review.id })
  release()
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.equal(merged.calls.model, 1)
  assert.equal(firstResult.status, 'available')
  assert.equal(secondResult.status, 'available')
  assert.equal([firstResult.merged, secondResult.merged].filter(Boolean).length, 1)

  const alipay = alipayReview()
  const alipayFacts = explanation.buildExplanationFacts(alipay)
  const expired = makeService({ review: alipay, config: enabledConfig(), transport: async () => {
    alipay.report.oneClickWorkflow.currentAdvice.validUntil = PAST
    return validPayload(alipayFacts)
  } })
  const expiredResult = await expired.service.explain({ userId: 'default', reviewId: alipay.id })
  assert.equal(expiredResult.status, 'discarded')
  assert.equal(expiredResult.reason, 'source_expired')
  assert.equal(expiredResult.explanation, null)

  let reads = 0
  const unreadable = makeService({ review: volatilityReview(), config: enabledConfig(),
    readReview: async () => { reads += 1; if (reads > 1) throw new Error('Daily review run not found'); return volatilityReview() },
    transport: async () => validPayload(explanation.buildExplanationFacts(volatilityReview())) })
  const unreadableResult = await unreadable.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(unreadableResult.status, 'discarded')
  assert.equal(unreadableResult.reason, 'review_unreadable_after_completion')
})

test('解释专用传输：用户内容非空、单次请求、禁重定向、超时与取消交给真实 HTTP 客户端', async () => {
  const calls = []
  const post = async (url, data, config) => {
    calls.push({ url, data, config })
    return { data: { choices: [{ message: { content: '{"headline":"ok"}' } }] } }
  }
  const transport = explanation.createExplanationTransport(post)
  const signal = AbortSignal.timeout(1_000)
  const out = await transport({
    provider: 'deepseek', destination: 'https://api.deepseek.com/chat/completions', apiKey: 'k', model: 'm',
    timeoutMs: 1_000, systemPrompt: '系统提示', userPrompt: '用户事实', signal,
  })
  assert.equal(out, '{"headline":"ok"}')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions')
  assert.equal(calls[0].config.maxRedirects, 0)
  assert.equal(calls[0].config.timeout, 1_000)
  assert.equal(calls[0].config.signal, signal)
  const userMessage = calls[0].data.messages.find((item) => item.role === 'user')
  assert.equal(typeof userMessage.content, 'string')
  assert.equal(userMessage.content, '用户事实')
  assert.equal(calls[0].data.stream, false)

  await assert.rejects(() => transport({ provider: 'minimax', destination: 'https://api.deepseek.com/chat/completions',
    apiKey: 'k', model: 'm', timeoutMs: 1_000, systemPrompt: 's', userPrompt: 'u', signal }), /destination_not_allowed/)
  await assert.rejects(() => transport({ provider: 'deepseek', destination: 'https://api.deepseek.com/chat/completions',
    apiKey: 'k', model: 'm', timeoutMs: 1_000, systemPrompt: 's', userPrompt: '   ', signal }), /prompt_empty/)
  const empty = explanation.createExplanationTransport(async () => ({ data: { choices: [{ message: { content: '  ' } }] } }))
  await assert.rejects(() => empty({ provider: 'deepseek', destination: 'https://api.deepseek.com/chat/completions',
    apiKey: 'k', model: 'm', timeoutMs: 1_000, systemPrompt: 's', userPrompt: 'u', signal }), /explanation_response_empty/)
  assert.equal(calls.length, 1)
})

test('波动封存证明：公开脱敏件与原始封存件错位时按原件判定；坏封存、原件隐藏、无有效期、错户与原件变动一律阻断', async () => {
  const base = volatilityReview()
  // 公开投影被脱敏（无支付宝 executionDecisionBindingValid），注入的投影按脱敏件会拒；原件封存有效时必须按原件证明放行。
  const redacted = { ...base, report: { ...base.report, precisionRedacted: true,
    amountDisclosure: 'withheld_non_transaction_grade' } }
  const facts = explanation.buildExplanationFacts(redacted)
  let proofReads = 0
  const proofReader = (proof) => async () => {
    proofReads += 1
    return { review: redacted, volatilityProof: proof }
  }
  const ok = makeService({ review: redacted, config: enabledConfig(), transport: async () => validPayload(facts),
    readReviewWithProof: proofReader({ blockers: [], validUntil: FUTURE, digest: 'orig-1' }) })
  const okResult = await ok.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(okResult.status, 'available')
  assert.equal(okResult.modelCalled, true)
  assert.equal(proofReads, 2)
  // 证明与原件摘要不得进入任何返回。
  assert.equal(JSON.stringify(okResult).includes('orig-1'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(okResult, 'volatilityProof'), false)

  const cases = [
    ['坏封存', { blockers: ['VOL_AUDIT_MISMATCH'], validUntil: FUTURE, digest: 'orig-1' }, 'VOL_AUDIT_MISMATCH'],
    ['原件本身被隐藏', { blockers: ['VOL_PRECISION_WITHHELD'], validUntil: null, digest: 'orig-1' }, 'VOL_PRECISION_WITHHELD'],
    ['风险拒绝', { blockers: ['VOL_RISK_REFUSED'], validUntil: null, digest: 'orig-1' }, 'VOL_RISK_REFUSED'],
    ['无有效期', { blockers: [], validUntil: null, digest: 'orig-1' }, 'source_validity_missing'],
    ['有效期读不懂', { blockers: [], validUntil: 20261227, digest: 'orig-1' }, 'source_validity_unverifiable'],
    ['已过期', { blockers: [], validUntil: PAST, digest: 'orig-1' }, 'source_expired'],
    ['证明形状非法', { blockers: 'none', validUntil: FUTURE, digest: '' }, 'volatility_proof_invalid'],
  ]
  for (const [label, proof, reason] of cases) {
    const { service, calls } = makeService({ review: redacted, config: enabledConfig(), transport: async () => '{}',
      readReviewWithProof: proofReader(proof) })
    const result = await service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
    assert.equal(result.status, 'unavailable', label)
    assert.equal(result.reason, reason, label)
    assert.equal(result.modelCalled, false, label)
    assert.equal(calls.model, 0, label)
  }
  // 错户照旧阻断：证明不能替代主体与操作归属校验。
  const other = { ...base, userId: 'other' }
  const crossAccount = makeService({ review: other, config: enabledConfig(), transport: async () => '{}',
    readReviewWithProof: async () => ({ review: other, volatilityProof: { blockers: [], validUntil: FUTURE, digest: 'orig-1' } }) })
  assert.equal((await crossAccount.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })).reason, 'cross_account')
  // 没有证明也没有投影：不得假成功。
  const noProof = makeService({ review: base, config: enabledConfig(), transport: async () => '{}', projection: null,
    readReviewWithProof: async () => ({ review: base, volatilityProof: null }) })
  const noProofResult = await noProof.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(noProofResult.status, 'unavailable')
  assert.equal(noProofResult.reason, 'volatility_projection_unavailable')
  assert.equal(noProof.calls.model, 0)
  // 原件变动：两次读各自给证明，摘要不一致即作废，不得拿第二次查询与第一次拼接。
  const changed = makeService({ review: base, config: enabledConfig(),
    readReviewWithProof: (() => { let n = 0; return async () => { n += 1; return { review: base,
      volatilityProof: { blockers: [], validUntil: FUTURE, digest: n === 1 ? 'orig-1' : 'orig-2' } } } })(),
    transport: async () => validPayload(explanation.buildExplanationFacts(base)) })
  const changedResult = await changed.service.explain({ userId: 'default', reviewId: 'rev-vol-1' })
  assert.equal(changedResult.status, 'discarded')
  assert.equal(changedResult.reason, 'original_changed')
  assert.equal(changedResult.explanation, null)
  assert.equal(changed.calls.model, 1)
})

test('调用计数：解释链路零网络请求、零业务写入', async () => {
  assert.equal(modelCalls, 0)
})
