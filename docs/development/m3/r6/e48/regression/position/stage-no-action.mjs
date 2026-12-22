// P18 · 支付宝无动作与缺交易明细：隔离源码变换、反例与自测。
// 只读 inputs-81 的三件输入，只写本目录 out/；不执行应用、不连库、不发请求。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = (value) => createHash('sha256').update(value).digest('hex')

export const sourceBefore = '51f94b33cbacefb0a9c74ae3560986df16e41dc1b9cb0f2bae91515fbbc9e93e'
export const testBefore = 'f9e88686f243feedddc5b48690c8d6d2ee1bca3b8a22f9530ac3bccf4fbc8531'
// 后像：首次实跑后钉住。
export const sourceAfter = '84c9f648ac42c0048ae727490d16f8890bb81183a150b11ac5d391f767167863'
export const testAfter = '2ed92f68d2723561cb8a9c8a01cd74ef6eab5c5537c1303b2fb5f5b69cd9b771'

function at(text, key) {
  const index = text.indexOf(key)
  assert(index >= 0 && index === text.lastIndexOf(key), 'anchor must occur exactly once: ' + key.slice(0, 48))
  return index
}

function splice(text, index, remove, insert) {
  return text.slice(0, index) + insert + text.slice(index + remove.length)
}

// ---- 阶段读取器：无腿且无任何桶触发时继续完成全部后续校验 ----

const LEGS_OLD = "  if (!legs.length) fail('PP_NO_EXECUTABLE_GAP')"
const LEGS_NEW = [
  '  // 无腿且无任何桶触发：继续完成全部后续证据、资金、额度与时效校验，只产出无交易的阶段元数据。',
  "  if (!legs.length && kernel.bucketDecisions.some(row => row.trigger.satisfied)) fail('PP_NO_EXECUTABLE_GAP')",
].join('\n')

// ---- 正式消费端：仅空清单要求实际支付宝渠道与已核绑定 ----

const STAGE_OLD = "    return 'PP_EXPOSURE_INSUFFICIENT'\n  return null\n}"
const STAGE_NEW = [
  "    return 'PP_EXPOSURE_INSUFFICIENT'",
  '  // 空清单（无买入来源且无复核腿）必须落在实际支付宝渠道与已核 accountPolicyBinding 上；',
  '  // 渠道取 ctx.snapshot.accountGroup，不按 accountId 猜，非空清单行为不变。',
  '  if (!pp.purchases.length && !(pp.reviewLegs?.length)) {',
  "    if (!pp.accountPolicyBinding) return 'PP_STAGE_REVIEW_REQUIRED'",
  "    if (ctx.snapshot.accountGroup !== 'alipay') return 'PP_STAGE_REVIEW_REQUIRED'",
  '  }',
  '  return null',
  '}',
].join('\n')

export function applySource(text) {
  assert.equal(sha(text), sourceBefore, 'expected the pinned ppStageEvidence source')
  let out = text
  out = splice(out, at(out, LEGS_OLD), LEGS_OLD, LEGS_NEW)
  out = splice(out, at(out, STAGE_OLD), STAGE_OLD, STAGE_NEW)
  return out
}

export function patchSource(text) {
  const output = applySource(text)
  assert.equal(sha(output), sourceAfter, 'pinned after-image')
  return output
}

// ---- 套件扩展：原 160 六项逐字不改，末端追加隔离反例 ----

const P18_LINES = [
"const p18 = (opt: { weights?: PortfolioWeights; accountGroup?: string; binding?: boolean; empty?: boolean } = {}) => {",
"  const stageId = 'S1_CONSERVATIVE_REBUILD'",
"  const weights = opt.weights ?? { cash: 10, gold: 20, bond: 42.5, equity: 27.5 }",
"  const accountGroup = opt.accountGroup ?? 'alipay'",
"  const empty = opt.empty ?? true",
"  const availableCash = String(Math.round(weights.cash * 100))",
"  const rowAmounts = { cash: '0', gold: String(Math.round(weights.gold * 100)),",
"    bond: String(Math.round(weights.bond * 100)), equity: String(Math.round(weights.equity * 100)) }",
"  const cnyValue = String(Number(rowAmounts.gold) + Number(rowAmounts.bond) + Number(rowAmounts.equity))",
"  const valuationSha256 = hash('valuation')",
"  const snapshot = { snapshotId: 'snapshot', asOf, currency: 'CNY', accountGroup,",
"    cash: { asOf, availableAmount: availableCash, frozenAmount: '0', inTransitAmount: '0', sourceRef: 'cash-source' },",
"    holdings: [{ holdingId: 'holding', assetId: 'mixed', version: 1, quantity: '400' }] }",
"  const assignment = { allocations: [{ holdingId: 'holding', basketId: 'basket',",
"    strategyKey: 'permanent_portfolio', allocatedQuantity: '400' }] }",
"  const valuation = { asOf, sourceSha256: valuationSha256,",
"    rows: [{ holdingId: 'holding', cnyValue, sourceSha256: hash('row') }] }",
"  // 渠道与快照变化都按实际对象重算 hash，排除无关失败。",
"  const scope = planningScopeSchema.parse({ strategyKey: 'permanent_portfolio', releaseId: 'release',",
"    ruleSha256: hash('rule'), registrySha256: null, principalId: 'synthetic', accountId: 'alipay',",
"    basketId: 'basket', instanceId: 'instance', policyHash: configHash,",
"    snapshotHash: hash(snapshot), assignmentHash: hash(assignment) })",
"  const files = new Map<string, unknown>()",
"  const pin = (ref: string, data: unknown) => { files.set(ref, data); return { ref, path: ref, sha256: hash(data) } }",
"  const artifact = (kind: string, evidence: unknown) =>",
"    pin(kind, { schemaVersion: 'fams.sb-fixed-pp-evidence.v1', scope, kind, evidence })",
"  const exposure = { snapshotId: 'snapshot', asOf, accountTotal: '10000', basketTotal: '10000',",
"    accountWeights: weights, basketWeights: weights, availableCash }",
"  const instruments = [{ instrumentId: 'mixed', symbol: '009725', bucket: 'bond' },",
"    { instrumentId: 'gold', symbol: '002611', bucket: 'gold' }]",
"  const lookthrough = artifact('scope_lookthrough', { ...exposure, instruments, currency: 'CNY', valuationSha256,",
"    accountCash: availableCash, basketCash: availableCash, obligationsReconciled: true,",
"    rows: [{ holdingId: 'holding', instrumentId: 'mixed', version: 1, quantity: '400', basketQuantity: '400',",
"      sourceSha256: hash('row'), amounts: rowAmounts }] })",
"  const old = { batchId: 'batch', legId: 'redeem', reviewBatchId: 'old', instrumentId: 'mixed', action: 'redeem' }",
"  const plan = { planId: 'original', planVersion: 1, legs: [old] }",
"  const event = (sequence: number, eventType: string, occurredAt: string, payload: object) => {",
"    const evidenceId = 'proof-' + sequence",
"    return { sequence, eventType, eventId: 'event-' + sequence, evidenceId, occurredAt, recordedAt: occurredAt,",
"      publishedAt: occurredAt, payload: { ...payload, evidenceRef: evidenceId } }",
"  }",
"  const events = [",
"    event(1, 'share_opening_observed', prior, { totalShares: 650, openShares: 250, lockedShares: 400, feeRate: 0.01 }),",
"    event(2, 'redemption_submitted', prior, { quantity: 250, externalReference: 'external' }),",
"    event(3, 'actual_fill_confirmed', prior, { quantity: 250, price: 2, priceBasis: 'unit_nav', grossAmount: 500, feeAmount: 5 }),",
"    event(4, 'settlement_confirmed', settled, { grossAmount: 500, feeAmount: 5, netAmount: 495 }),",
"    event(5, 'cooling_started', settled, { eligibleReviewDate: cooled, minimumCommonTradingDays: 5 }),",
"    event(6, 'cooling_completed', cooled, { commonTradingDaysElapsed: 5 }),",
"  ]",
"  const sessions = [10, 11, 12, 13, 16].map(n => {",
"    const date = '2026-11-' + n",
"    return { date, instruments: ['mixed', 'gold'], calendars: [",
"      ['channel', 'alipay'], ['fund', 'mixed'], ['fund', 'gold'], ['market', 'cn'], ['policy', 'pp'],",
"    ].map(([kind, id]) => ({ kind, id, publishedAt: start, opensAt: date + 'T01:30:00Z', closesAt: date + 'T07:00:00Z',",
"      source: 'calendar', open: true })) }",
"  })",
"  const leg = { id: 'buy', direction: 'buy', instrumentId: 'gold', quantity: '50', amount: '100', price: '2', fee: '1' }",
"  const selected = { stageId, policyVersion: 1, confirmedAt: start, effectiveFrom: start, effectiveUntil: end }",
"  const confirmation = artifact('stage_confirmation', { ...selected, configHash, terminalAcceptedAt: null })",
"  const binding = opt.binding ? artifact('account_transition_policy_binding', {",
"    policyId: 'policy', policyVersion: 1, payloadSha256: hash('payload'), confirmedAt: start, stageId,",
"    effectiveFrom: start, validUntil: '2026-11-18T07:00:00Z', instancePolicyVersion: 1,",
"    stageConfirmationSha256: confirmation.sha256, lookthroughSha256: lookthrough.sha256, valuationSha256 }) : undefined",
"  const input = pin('stage', { schemaVersion: 'fams.sb-pp-stage-input.v1', scope,",
"    ...(binding ? { accountPolicyBinding: binding } : {}),",
"    activeStrategyConfig: { version: 1, configHash, artifact: artifact('active_config', { version: 1, configHash,",
"      config: policy, terminalWeights: policy.stages.at(-1)!.weights, state: 'active', template: 'v5_balanced' }) },",
"    selectedStage: { ...selected, confirmation },",
"    exposure: { ...exposure, lookthrough, priorEndpoint: artifact('prior_endpoint', {",
"      snapshotHash: hash('prior'), asOf: prior, accountTotal: '10005' }) },",
"    execution: { asOf, completeFrom: history, completeUntil: asOf, freeCash: null, defensiveGaps: null,",
"      originalPlans: artifact('original_plans', [plan]),",
"      batchLedger: artifact('batch_ledger', [{ ...old, planId: plan.planId, planVersion: 1, planHash: hash(plan), events }]),",
"      openShareTerms: artifact('open_share_terms', instruments.map(({ instrumentId, symbol }) => ({",
"        instrumentId, fund: symbol, channel: 'alipay', market: 'cn', fundCalendar: instrumentId, shareClass: 'A',",
"        total: '400', open: '100', locked: '300', feeAmount: '1', unlockAt: end, asOf, effectiveFrom: start,",
"        effectiveUntil: instrumentId === leg.instrumentId ? until : end }))),",
"      coverage: artifact('complete_execution_coverage', { from: history, until: asOf, asOf, noUnresolved: true,",
"        verifiedFreeCash: '0', freeCashEvidence: null, obligations: [] }),",
"      commonSessions: artifact('common_sessions', { from: start, until: asOf, validUntil: end, policyCalendar: 'pp', sessions }),",
"      marketRisk: artifact('market_risk', { asOf, validUntil: end, goldState: 'normal' }),",
"      fundingLinks: artifact('funding_links', empty ? [] : [{ legId: leg.id, reviewBatchId: 'new', batchId: 'batch',",
"        freeCashEvidence: null, usedNet: '0', remainingNet: '495', amountBasisSnapshotHash: scope.snapshotHash,",
"        postSettlementExposureHash: lookthrough.sha256 }]) } })",
"  const evidence = { asOf, risk: { snapshotId: exposure.snapshotId }, instanceScope: { basketTotal: '10000' },",
"    instruments: instruments.map(row => ({ ...row, market: 'cn' })),",
"    engineOutput: { legs: empty ? [] : [leg], portfolio: { accountTotal: '10000', currentWeights: weights } } }",
"  const read = (ref: ArtifactRef) => {",
"    const raw = files.get(ref.ref)",
"    assert.equal(hash(raw), ref.sha256)",
"    return raw",
"  }",
"  const verify = (clock = new Date(asOf)) => readPpStageEvidence(input, scope,",
"    evidence as unknown as Parameters<typeof readPpStageEvidence>[2], read, clock, asOf,",
"    { scope: planningScopeSchema, artifact: artifactRefSchema })",
"  const ctx = { policy: { activeStageId: stageId, activatedAt: start,",
"      constraints: { weights: s1.weights, terminalWeights: terminal, driftThresholdPercentagePoints: 3 } },",
"    policyVersion: 1, snapshot, valuation, assignment }",
"  return { verify, ctx }",
"}",
"",
"const p18Stage = async () => (await import('../src/platform/account-context/ppStageEvidence.js')).validateCurrentPpStage",
"",
"test('P18 empty list: verified binding on the real alipay channel passes', async t => {",
"  const validateCurrentPpStage = await p18Stage()",
"  const { verify, ctx } = p18({ binding: true })",
"  const stage = verify()",
"  assert.deepEqual(stage.purchases, [])",
"  assert.deepEqual(stage.reviewLegs, [])",
"  assert.equal(validateCurrentPpStage(ctx as unknown as Parameters<typeof validateCurrentPpStage>[0], stage,",
"    new Date(asOf), '10000'), null)",
"  t.diagnostic(JSON.stringify({ empty: true, accountGroup: 'alipay', binding: true }))",
"})",
"",
"test('P18 empty list: other channel such as tonghuashun is rejected', async t => {",
"  const validateCurrentPpStage = await p18Stage()",
"  const { verify, ctx } = p18({ binding: true, accountGroup: 'tonghuashun' })",
"  const stage = verify()",
"  assert.deepEqual(stage.purchases, [])",
"  assert.equal(validateCurrentPpStage(ctx as unknown as Parameters<typeof validateCurrentPpStage>[0], stage,",
"    new Date(asOf), '10000'), 'PP_STAGE_REVIEW_REQUIRED')",
"  t.diagnostic(JSON.stringify({ accountGroup: 'tonghuashun', rejected: true }))",
"})",
"",
"test('P18 empty list: missing accountPolicyBinding is rejected', async t => {",
"  const validateCurrentPpStage = await p18Stage()",
"  const { verify, ctx } = p18({ binding: false })",
"  const stage = verify()",
"  assert.equal(stage.accountPolicyBinding, undefined)",
"  assert.equal(validateCurrentPpStage(ctx as unknown as Parameters<typeof validateCurrentPpStage>[0], stage,",
"    new Date(asOf), '10000'), 'PP_STAGE_REVIEW_REQUIRED')",
"  t.diagnostic(JSON.stringify({ binding: false, rejected: true }))",
"})",
"",
"test('P18 empty list: valuation drift still fails the original exposure check', async t => {",
"  const validateCurrentPpStage = await p18Stage()",
"  const { verify, ctx } = p18({ binding: true })",
"  const stage = verify()",
"  const drifted = { ...ctx, valuation: { ...ctx.valuation, sourceSha256: hash('drifted') } }",
"  assert.equal(validateCurrentPpStage(drifted as unknown as Parameters<typeof validateCurrentPpStage>[0], stage,",
"    new Date(asOf), '10000'), 'PP_EXPOSURE_INSUFFICIENT')",
"  t.diagnostic(JSON.stringify({ valuationDrift: true }))",
"})",
"",
"test('P18 any triggered bucket without legs still requires PP_NO_EXECUTABLE_GAP', async t => {",
"  const triggeredCases: [string, PortfolioWeights][] = [",
"    ['bond', { cash: 7, gold: 17, bond: 51.5, equity: 24.5 }],",
"    ['equity', { cash: 7, gold: 17, bond: 39.5, equity: 36.5 }],",
"  ]",
"  for (const [bucket, weights] of triggeredCases) {",
"    const kernel = buildPortfolioDecisionKernel({ asOfDate: asOf.slice(0, 10), accountTotal: 10000,",
"      currentWeights: weights, terminalTargetWeights: terminal, stages: [s1], driftThresholdPercentagePoints: 3 })",
"    assert.deepEqual(kernel.bucketDecisions.filter(row => row.trigger.satisfied).map(row => row.bucket), [bucket])",
"    assert.throws(() => p18({ weights }).verify(), { message: 'PP_NO_EXECUTABLE_GAP' })",
"  }",
"  // 判定按阶段：终态阶段权重不同，触发集合随之改变，不写死 S1。",
"  const other = buildPortfolioDecisionKernel({ asOfDate: asOf.slice(0, 10), accountTotal: 10000,",
"    currentWeights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 }, terminalTargetWeights: terminal,",
"    stages: [policy.stages.at(-1)!], driftThresholdPercentagePoints: 3 })",
"  assert.deepEqual(other.bucketDecisions.filter(row => row.trigger.satisfied).map(row => row.bucket), ['gold', 'bond'])",
"  t.diagnostic(JSON.stringify({ buckets: ['bond', 'equity'], stageDriven: true }))",
"})",
"",
"test('P18 non-empty list keeps the original behaviour without binding or alipay channel', async t => {",
"  const validateCurrentPpStage = await p18Stage()",
"  const { verify, ctx } = p18({ weights: { cash: 30, gold: 10, bond: 40, equity: 20 }, empty: false,",
"    binding: false, accountGroup: 'tonghuashun' })",
"  const stage = verify()",
"  assert.equal(stage.purchases.length, 1)",
"  assert.equal(stage.accountPolicyBinding, undefined)",
"  assert.equal(validateCurrentPpStage(ctx as unknown as Parameters<typeof validateCurrentPpStage>[0], stage,",
"    new Date(asOf), '10000'), null)",
"  t.diagnostic(JSON.stringify({ purchases: stage.purchases.length, binding: false, accountGroup: 'tonghuashun' }))",
"})",
]
const P18_BLOCK = '\n' + P18_LINES.join('\n') + '\n'

export function applyChecks(originalTest) {
  assert.equal(sha(originalTest), testBefore, 'expected the unchanged 160 test')
  return (originalTest.endsWith('\n') ? originalTest : originalTest + '\n') + P18_BLOCK
}

export function withChecks(originalTest) {
  const output = applyChecks(originalTest)
  assert.equal(sha(output), testAfter, 'pinned extended test image')
  return output
}
