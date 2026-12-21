// 融合结果 = 158 原文 + 两行 import 补丁 + 模块级 boundPositionFixture（由 r4positionFixture 内存变换得到，
// 不复制 158 主体）+ 探针诊断行之后的绑定正例块；158 的全部拒绝与不落账断言原样保留。
// 绑定正例只用同一实例、已读回的 ctx/record 与同一分配投影；证据本身仍是合成且只在核内读取，
// 不签发资格、不写分配、不产生复盘结论。

const NORMAL_SOURCES_IMPORT = "import { loadNormalSources, type SourcePin, type FilePin } from '../src/platform/account-context/normalSources.js'"
const NORMAL_SOURCES_IMPORT_PATCHED = "import { loadNormalSources, normalPlanningKey, planningScopeSchema, artifactRefSchema, type SourcePin, type FilePin, type ArtifactRef } from '../src/platform/account-context/normalSources.js'"
const ADAPTER_IMPORT = "import { evaluatePlanning } from '../src/platform/account-context/industryEtfAdapter.js'"
const ADAPTER_IMPORT_PATCHED = "import { evaluatePlanning, planningEvidenceKey } from '../src/platform/account-context/industryEtfAdapter.js'"
const ACCOUNT_RISK_IMPORT = "import { projectAccountRisk } from '../src/platform/account-context/accountRisk.js'"
const PROBE_ANCHOR = "  t.diagnostic(JSON.stringify({instanceOnly:probeUnfixed.blockers,withAccount:probeFixed.blockers,incomplete:probeRealGap.blockers}))"
const TEST_ANCHOR = "test('Alipay account:"

const BOUND_REAL_TYPE = [
  'type BoundStageReal = {',
  '  principalId: string; accountId: string; instanceId: string; basketId: string; releaseId: string',
  '  ruleSha256: string; registrySha256: string | null; policyHash: string; snapshotHash: string; assignmentHash: string',
  '  snapshotId: string; accountTotal: string; basketTotal: string; availableCash: string; valuationSha256: string',
  '  stageId: string; instancePolicyVersion: number; stageConfirmedAt: string',
  '  binding: { policyId: string; policyVersion: number; payloadSha256: string; confirmedAt: string',
  '    effectiveFrom: string; validUntil: string }',
  '}',
  '',
].join('\n')

const SCOPE_FIND = [
  "  const scope = planningScopeSchema.parse({ strategyKey: 'permanent_portfolio', releaseId: 'release', ruleSha256: hash('rule'),",
  "    registrySha256: null, principalId: 'synthetic', accountId: 'alipay', basketId: 'basket', instanceId: 'instance',",
  "    policyHash: configHash, snapshotHash: hash(['new', opt.gold ?? 10]), assignmentHash: hash('assignment') })",
].join('\n')
const SCOPE_REPLACE = [
  "  const scope = planningScopeSchema.parse({ strategyKey: 'permanent_portfolio', releaseId: real.releaseId, ruleSha256: real.ruleSha256,",
  '    registrySha256: real.registrySha256, principalId: real.principalId, accountId: real.accountId, basketId: real.basketId, instanceId: real.instanceId,',
  '    policyHash: real.policyHash, snapshotHash: real.snapshotHash, assignmentHash: real.assignmentHash })',
].join('\n')

const SELECTED_FIND = [
  "  const selected = { stageId: 'S1_CONSERVATIVE_REBUILD', policyVersion: 1, confirmedAt: start,",
  '    effectiveFrom: start, effectiveUntil: opt.stageEnd ?? end }',
].join('\n')
const SELECTED_REPLACE = [
  '  const selected = { stageId: real.stageId, policyVersion: real.instancePolicyVersion, confirmedAt: real.stageConfirmedAt,',
  '    effectiveFrom: start, effectiveUntil: opt.stageEnd ?? end }',
].join('\n')

const EXPOSURE_FIND = [
  "  const exposure = { snapshotId: 'snapshot', asOf, accountTotal: '10000', basketTotal: '10000',",
].join('\n')
const EXPOSURE_REPLACE = [
  '  const exposure = { snapshotId: real.snapshotId, asOf, accountTotal: real.accountTotal, basketTotal: real.basketTotal,',
].join('\n')

const INPUT_HOIST = [
  "  const confirmation = artifact('stage_confirmation', { ...selected, configHash, terminalAcceptedAt: null })",
  '  const binding = opt.omitBinding ? undefined : { ...real.binding, stageId: selected.stageId,',
  '    instancePolicyVersion: selected.policyVersion, stageConfirmationSha256: confirmation.sha256,',
  '    lookthroughSha256: lookthrough.sha256, valuationSha256: real.valuationSha256 }',
  "  const link = binding ? pin('binding', { schemaVersion: 'fams.sb-fixed-pp-evidence.v1', scope,",
  "    kind: 'account_transition_policy_binding', evidence: binding }) : undefined",
  "  const input = pin('stage', {",
].join('\n')

const SELECTED_STAGE_FIND = [
  "    selectedStage: { ...selected, confirmation: artifact('stage_confirmation', { ...selected, configHash, terminalAcceptedAt: null }) },",
].join('\n')
const SELECTED_STAGE_REPLACE = [
  '    selectedStage: { ...selected, confirmation },',
  '    ...(link ? { accountPolicyBinding: link } : {}),',
].join('\n')

const INSTANCE_SCOPE_FIND = "instanceScope: { basketTotal: '10000' }"
const INSTANCE_SCOPE_REPLACE = [
  'instanceScope: { instanceId: real.instanceId, basketId: real.basketId, policyHash: real.policyHash,',
  '      snapshotHash: real.snapshotHash, assignmentHash: real.assignmentHash, basketTotal: real.basketTotal }',
].join('\n')

const RETURN_FIND = [
  '  return { leg: { ...leg, symbol: instruments.find(i => i.instrumentId === leg.instrumentId)!.symbol },',
  '    verify: (clock = new Date(asOf)) => readPpStageEvidence(input, scope,',
].join('\n')
const RETURN_REPLACE = [
  '  return { leg: { ...leg, symbol: instruments.find(i => i.instrumentId === leg.instrumentId)!.symbol },',
  '    binding, link, confirmation, lookthrough, selected, scope, events, input,',
  '    verify: (clock = new Date(asOf)) => readPpStageEvidence(input, scope,',
].join('\n')

const BOUND_BLOCK = [
  '  // Bound stage-confirmation positive case: the same instance, the ctx and transition-policy record',
  '  // this test already read back, and the same assignment projection as the probe above. The stage',
  '  // evidence itself stays synthetic and is only read by the real kernel: no sign-off, qualification,',
  '  // receipt or model is issued, nothing is written, and this is not a completed review.',
  '  const boundBefore=await effects()',
  '  const boundRisk=projectAccountRisk(probeProjection,clock(),true)',
  '  assert.deepEqual(boundRisk.blockers,[])',
  "  assert.equal(boundRisk.status,'complete')",
  '  assert.ok(boundRisk.totalAssetsCny)',
  '  const boundRecord=record as typeof record & {confirmedAt?:string|Date}',
  "  const boundConfirmedAt=typeof boundRecord.confirmedAt==='string'?boundRecord.confirmedAt",
  '    :new Date(boundRecord.confirmedAt as Date).toISOString()',
  '  assert.ok(Number.isFinite(Date.parse(boundConfirmedAt)))',
  '  assert.ok(Date.parse(boundConfirmedAt)<=Date.parse(asOf))',
  '  assert.ok(Date.parse(record.policy.effectiveFrom)<=Date.parse(asOf))',
  '  assert.ok(Date.parse(record.policy.validUntil)>Date.parse(asOf))',
  '  const boundReal={',
  '    principalId:probeView.snapshot.principalId,accountId:probeView.snapshot.accountId,',
  '    instanceId:probeView.instanceId,basketId:probeInstance.basketId,',
  '    releaseId:probeInstance.policy.releaseId,ruleSha256:probeInstance.policy.constraints.ruleSha256,',
  '    registrySha256:probeInstance.policy.constraints.registrySha256,',
  '    policyHash:probeInstance.policy.policyHash,',
  '    snapshotHash:hash(probeView.snapshot),assignmentHash:hash(probeView.assignment),',
  '    snapshotId:probeView.snapshot.snapshotId,',
  '    accountTotal:boundRisk.totalAssetsCny,basketTotal:boundRisk.totalAssetsCny,',
  '    availableCash:probeView.snapshot.cash.availableAmount,',
  '    valuationSha256:probeProjection.valuation.sourceSha256,',
  '    stageId:record.policy.selectedStage,instancePolicyVersion:probeInstance.policyVersion,',
  '    stageConfirmedAt:probeInstance.policy.activatedAt,',
  '    binding:{policyId:record.id,policyVersion:record.version,payloadSha256:record.payloadSha256,',
  '      confirmedAt:boundConfirmedAt,effectiveFrom:record.policy.effectiveFrom,validUntil:record.policy.validUntil},',
  '  }',
  '  const bound=boundPositionFixture({},boundReal)',
  '  const boundPp=bound.verify(clock())',
  '  // The scope carries the instance policy hash, never the template hash, plus the live snapshot and',
  '  // assignment digests of this projection.',
  '  assert.equal(boundPp.scope.policyHash,probeInstance.policy.policyHash)',
  '  assert.notEqual(boundPp.scope.policyHash,hash(alipayPolicy))',
  '  assert.notEqual(boundPp.scope.policyHash,pp.scope.policyHash)',
  '  assert.equal(boundPp.scope.snapshotHash,hash(probeView.snapshot))',
  '  assert.equal(boundPp.scope.assignmentHash,hash(probeView.assignment))',
  '  assert.equal(boundPp.scope.instanceId,instanceId)',
  '  assert.equal(boundPp.scope.basketId,probeInstance.basketId)',
  '  assert.equal(boundPp.scope.principalId,principalId)',
  '  assert.equal(boundPp.scope.accountId,accountId)',
  '  assert.equal(boundPp.scope.releaseId,probeInstance.policy.releaseId)',
  '  assert.equal(boundPp.scope.ruleSha256,probeInstance.policy.constraints.ruleSha256)',
  '  assert.equal(boundPp.scope.registrySha256,probeInstance.policy.constraints.registrySha256)',
  '  // The binding is assembled from the real record and from the digests of this stage evidence.',
  '  const boundBinding=boundPp.accountPolicyBinding',
  '  assert.ok(boundBinding)',
  '  assert.equal(boundBinding.policyId,record.id)',
  '  assert.equal(boundBinding.policyVersion,record.version)',
  '  assert.equal(boundBinding.payloadSha256,record.payloadSha256)',
  '  assert.equal(boundBinding.confirmedAt,boundConfirmedAt)',
  '  assert.equal(boundBinding.effectiveFrom,record.policy.effectiveFrom)',
  '  assert.equal(boundBinding.validUntil,record.policy.validUntil)',
  '  assert.equal(boundBinding.stageId,record.policy.selectedStage)',
  '  assert.equal(boundBinding.stageId,probeInstance.policy.activeStageId)',
  '  assert.equal(boundBinding.instancePolicyVersion,probeInstance.policyVersion)',
  '  assert.equal(boundBinding.instancePolicyVersion,boundPp.policyVersion)',
  '  assert.equal(boundBinding.stageConfirmationSha256,bound.confirmation.sha256)',
  '  assert.equal(boundBinding.lookthroughSha256,bound.lookthrough.sha256)',
  '  assert.equal(boundBinding.valuationSha256,probeProjection.valuation.sourceSha256)',
  '  assert.equal(boundBinding.valuationSha256,boundPp.valuationSha256)',
  '  // The stage confirmation is not earlier than the activation this instance actually carries.',
  '  assert.ok(Date.parse(probeInstance.policy.activatedAt)<=Date.parse(boundPp.stageConfirmedAt))',
  '  assert.ok(Date.parse(boundPp.stageConfirmedAt)<=Date.parse(boundPp.emittedAt))',
  '  // reviewLegs item by item: binding the account must not move the legs the kernel would review.',
  '  assert.deepEqual(boundPp.reviewLegs?.map(row=>[row.legId,row.digest]),',
  '    pp.reviewLegs?.map(row=>[row.legId,row.digest]))',
  '  assert.deepEqual(boundPp.reviewLegs?.map(row=>[row.legId,row.digest]),[[bound.leg.id,',
  '    hash([bound.leg.id,bound.leg.instrumentId,bound.leg.symbol,bound.leg.direction,bound.leg.quantity,',
  '      bound.leg.amount,bound.leg.price,bound.leg.fee])]])',
  '  // Net actually received: the settled redemption, the funding link and the cash of this account.',
  "  const boundSettlement=bound.events.find(event=>event.eventType==='settlement_confirmed') as",
  '    {payload:{grossAmount:number;feeAmount:number;netAmount:number}}|undefined',
  '  assert.ok(boundSettlement)',
  '  assert.equal(Number(boundSettlement.payload.grossAmount)-Number(boundSettlement.payload.feeAmount),',
  '    Number(boundSettlement.payload.netAmount))',
  '  assert.equal(Number(boundSettlement.payload.netAmount),Number(boundPp.purchases[0].remainingNet))',
  '  assert.equal(Number(boundPp.purchases[0].remainingNet),495)',
  '  assert.ok(Number(bound.leg.amount)+Number(bound.leg.fee)<=Number(boundPp.purchases[0].remainingNet))',
  '  assert.equal(boundPp.accountTotal,boundRisk.totalAssetsCny)',
  '  assert.equal(Number(boundPp.accountTotal),Number(pp.accountTotal))',
  '  assert.equal(boundPp.availableCash,probeView.snapshot.cash.availableAmount)',
  '  assert.equal(Number(boundPp.capacity.accountAmounts.cash),Number(probeView.snapshot.cash.availableAmount))',
  '  // The planning evidence key of this projection is the normal key of the bound scope.',
  '  const boundKey=planningEvidenceKey(probeView)',
  '  assert.ok(boundKey)',
  '  assert.equal(boundKey,normalPlanningKey(boundPp.scope))',
  '  // The kernel accepts the bound stage for this projection only.',
  '  const boundView={...probeView,valuation:probeProjection.valuation}',
  '  assert.equal(stages.validateCurrentPpStage(boundView,boundPp,clock(),boundRisk.totalAssetsCny),null)',
  '  // Refusals: no valuation on the instance view, a foreign snapshot or assignment digest, expired use.',
  "  assert.equal(stages.validateCurrentPpStage(probeView,boundPp,clock(),boundRisk.totalAssetsCny),'PP_EXPOSURE_INSUFFICIENT')",
  "  const boundForeignSnapshot=boundPositionFixture({},{...boundReal,snapshotHash:hash('other-snapshot')}).verify(clock())",
  "  assert.equal(stages.validateCurrentPpStage(boundView,boundForeignSnapshot,clock(),boundRisk.totalAssetsCny),'PP_EXPOSURE_INSUFFICIENT')",
  "  const boundForeignAssignment=boundPositionFixture({},{...boundReal,assignmentHash:hash('other-assignment')}).verify(clock())",
  "  assert.equal(stages.validateCurrentPpStage(boundView,boundForeignAssignment,clock(),boundRisk.totalAssetsCny),'PP_EXPOSURE_INSUFFICIENT')",
  "  assert.equal(stages.validateCurrentPpStage(boundView,boundPp,new Date(boundPp.validityUntil),boundRisk.totalAssetsCny),'PP_STAGE_REVIEW_REQUIRED')",
  '  assert.throws(()=>boundPositionFixture({},{...boundReal,binding:{...boundReal.binding,validUntil:asOf}}).verify(clock()),',
  '    /PP_STAGE_REVIEW_REQUIRED/)',
  '  // Nothing was written and no qualification or verified planning entry was synthesised.',
  '  assert.equal(planning.qualifications.size,0)',
  '  assert.equal(planning.verifiedPlanning?.size,0)',
  '  assert.equal(planning.verifiedPlanning?.get(boundKey),undefined)',
  '  assert.deepEqual(await effects(),boundBefore)',
  '  t.diagnostic(JSON.stringify({boundScope:boundPp.scope,binding:boundBinding,reviewLegs:boundPp.reviewLegs,',
  '    net:boundPp.purchases[0].remainingNet,key:boundKey,validityUntil:new Date(boundPp.validityUntil).toISOString()}))',
  "  t.diagnostic('in-kernel stage confirmation bound to the live instance and record; no review, advice, order or position was produced')",
].join('\n')

function swap(text, find, replacement, label) {
  const parts = text.split(find)
  if (parts.length === 1) throw new Error('fuse: 锚点缺失 ' + label)
  if (parts.length > 2) throw new Error('fuse: 锚点不唯一 ' + label)
  return parts[0] + replacement + parts[1]
}

// 把 r4positionFixture.ts 变换为绑定夹具：scope、阶段确认、暴露总额与估值摘要取自真实实例与账户，
// 并按真实 record 生成 accountPolicyBinding；其余结算、冷却、份额与行金额保持原合成证据不变。
function boundFixtureBody(r4positionFixtureSource) {
  const kept = []
  for (const line of r4positionFixtureSource.split('\n')) {
    if (line.startsWith('import ')) continue
    if (line.startsWith('export const asOf')) continue
    if (line.startsWith('export const until')) continue
    kept.push(line)
  }
  let body = kept.join('\n')
  body = swap(body, 'export function positionFixture(opt: {', 'function boundPositionFixture(opt: {', '夹具签名')
  body = swap(body, '} = {}) {', '  omitBinding?: boolean\n} = {}, real: BoundStageReal) {', '夹具参数')
  body = swap(body, SCOPE_FIND, SCOPE_REPLACE, 'scope')
  body = swap(body, SELECTED_FIND, SELECTED_REPLACE, 'selected')
  body = swap(body, '  const availableCash = String(weights.cash * 100)', '  const availableCash = real.availableCash', 'availableCash')
  body = swap(body, EXPOSURE_FIND, EXPOSURE_REPLACE, 'exposure')
  body = swap(body, "valuationSha256: hash('valuation')", 'valuationSha256: real.valuationSha256', 'valuationSha256')
  body = swap(body, "  const input = pin('stage', {", INPUT_HOIST, 'input 提升')
  body = swap(body, SELECTED_STAGE_FIND, SELECTED_STAGE_REPLACE, 'selectedStage')
  body = swap(body, INSTANCE_SCOPE_FIND, INSTANCE_SCOPE_REPLACE, 'instanceScope')
  body = swap(body, "portfolio: { accountTotal: '10000', currentWeights: weights }", 'portfolio: { accountTotal: real.basketTotal, currentWeights: weights }', 'engineOutput.portfolio')
  body = swap(body, RETURN_FIND, RETURN_REPLACE, 'return')
  body = swap(body, 'const configHash = hash(policy)', 'const configHash = hash(alipayPolicy)', 'configHash')
  body = swap(body, 'config: policy,', 'config: alipayPolicy,', 'active_config')
  body = swap(body, 'terminalWeights: policy.stages.at(-1)!.weights', 'terminalWeights: alipayPolicy.stages.at(-1)!.weights', 'terminalWeights')
  return BOUND_REAL_TYPE + body
}

export function fuseBoundPositionTest(position158Source, r4positionFixtureSource) {
  let text = position158Source
  text = swap(text, NORMAL_SOURCES_IMPORT, NORMAL_SOURCES_IMPORT_PATCHED, 'normalSources import')
  text = swap(text, ADAPTER_IMPORT, ADAPTER_IMPORT_PATCHED + '\n' + ACCOUNT_RISK_IMPORT, 'adapter import')
  const inline = boundFixtureBody(r4positionFixtureSource).split('readPpStageEvidence').join('stages.readPpStageEvidence') + '\n'
  text = swap(text, TEST_ANCHOR, inline + TEST_ANCHOR, 'test 声明')
  text = swap(text, PROBE_ANCHOR, PROBE_ANCHOR + '\n' + BOUND_BLOCK, '探针诊断锚点')
  return text
}
