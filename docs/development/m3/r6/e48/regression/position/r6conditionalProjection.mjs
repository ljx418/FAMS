// r6conditionalProjection.mjs —— 条件投影增强器（standalone MJS 函数，不导入任何产品代码、不写任何文件）。
//
// 输入：总控用 fuseBoundPositionTest(position158.ts, r4positionFixture.ts) 得到的融合全文（单个 test.ts 文本）。
// 输出：同一文件的增强全文（仍应写为 r6boundPosition.test.ts），只做两处锚点改动：
//   1) adapter import 追加 projectQualifiedAdvice / legSchema / planningEvidenceSchema；
//   2) 在绑定块最后一行 t.diagnostic 之后，插入一个自带块作用域的条件投影块。
// 158 的全部断言、拒绝与不落账断言原样保留；本文件只做内存文本变换，不联网、不跑产品、不碰数据库。
// 投影只用形状与计算输入，资格仍为 0：这不是获准建议，也不是一键成功。

const ADAPTER_IMPORT = "import { evaluatePlanning, planningEvidenceKey } from '../src/platform/account-context/industryEtfAdapter.js'"
const ADAPTER_IMPORT_PATCHED = "import { evaluatePlanning, planningEvidenceKey, projectQualifiedAdvice, legSchema, planningEvidenceSchema } from '../src/platform/account-context/industryEtfAdapter.js'"
const BOUND_LAST_LINE = "  t.diagnostic('in-kernel stage confirmation bound to the live instance and record; no review, advice, order or position was produced')"

// 融合文本必须已经带上绑定正例块与本测试所需的名字，缺一即抛错，不做静默降级。
const REQUIRED_MARKERS = [
  "import * as stages from '../src/platform/account-context/ppStageEvidence.js'",
  "await assert.rejects(command('previewAssignment',assignment,'normal-assignment-probe'),/^Error: QUALIFICATION_REQUIRED$/)",
  "const boundReal={",
  "const bound=boundPositionFixture({},boundReal)",
  "const boundView={...probeView,valuation:probeProjection.valuation}",
]

const MAX_BYTES = 60 * 1024

const CONDITIONAL_BLOCK = `  // Conditional projection of the two non-zero legs through the pure adapter, on the same bound
  // instance, account and assignment projection as the bound positive case. Shape and computation
  // inputs only: no qualification is synthesised, nothing is written, and this is neither an
  // approved advice nor a one-click order.
  {
    const conditionalBefore=await effects()
    const conditionalDate=typeof stages.ppProjectionDate==='function'
      ? stages.ppProjectionDate(boundPp.asOf):boundPp.asOf.slice(0,10)
    // The sell input is verified independently by the same real kernel, never reused from the buy leg.
    const conditionalSellFixture=boundPositionFixture({sell:true},boundReal)
    const conditionalSellPp=conditionalSellFixture.verify(clock())
    assert.equal(stages.validateCurrentPpStage(boundView,boundPp,clock(),boundRisk.totalAssetsCny),null)
    assert.equal(stages.validateCurrentPpStage(boundView,conditionalSellPp,clock(),boundRisk.totalAssetsCny),null)
    // Both legs carry the holding and slice identity of this projection; only a sell resolves a slice.
    const conditionalSlice=boundView.assignment.allocations[0]
    assert.ok(conditionalSlice)
    assert.equal(conditionalSlice.holdingId,'holding')
    const {symbol:conditionalBuySymbol,...conditionalBuyBase}=bound.leg
    const {symbol:conditionalSellSymbol,...conditionalSellBase}=conditionalSellFixture.leg
    const conditionalBuyLeg=legSchema.parse({...conditionalBuyBase,holdingId:null,allocationSliceId:null,
      sourceRef:'conditional-projection:buy'})
    const conditionalSellLeg=legSchema.parse({...conditionalSellBase,holdingId:conditionalSlice.holdingId,
      allocationSliceId:null,sourceRef:'conditional-projection:sell'})
    const conditionalEvidence=(leg,symbol)=>planningEvidenceSchema.parse({
      accountId,snapshotHash:boundPp.scope.snapshotHash,policyHash:boundPp.scope.policyHash,
      strategyKey:'permanent_portfolio',releaseId:boundPp.scope.releaseId,ruleSha256:boundPp.scope.ruleSha256,
      registrySha256:boundPp.scope.registrySha256,asOf,expiresAt:until,latestCompleteSession:conditionalDate,
      sourceSha256:hash('conditional-projection-source'),qualificationId:'absent',
      instruments:[{instrumentId:leg.instrumentId,symbol,assetType:'fund',quantityScale:2,lotSize:'1',market:'cn',
        currency:'CNY',sourceSha256:hash(['conditional-instrument',leg.instrumentId])}],
      quotes:[{instrumentId:leg.instrumentId,price:leg.price,kind:'nav',observedAt:asOf,publishedAt:asOf,
        sessionId:'conditional-session',sourceSha256:hash(['conditional-quote',leg.instrumentId])}],
      executionTerms:[{instrumentId:leg.instrumentId,feeAmount:leg.fee,settlement:'known',cooling:'known',
        maxSlippageBps:50,evidenceRef:'conditional-projection:terms'}],
      risk:{snapshotId:boundPp.snapshotId,missingDimensions:[],withinLimits:true,projectedMaximumLossPercent:0,
        evidenceRefs:['conditional-projection:risk']},
      engineOutput:{inputHash:hash(['conditional-projection-input',leg.id]),ruleSha256:boundPp.scope.ruleSha256,
        registrySha256:boundPp.scope.registrySha256,evidenceRef:'conditional-projection:engine',legs:[leg],
        portfolio:{accountTotal:boundPp.accountTotal,currentWeights:boundPp.basketWeights}},
    })
    const conditionalBuyAdvice=projectQualifiedAdvice(boundView,
      {...conditionalEvidence(conditionalBuyLeg,conditionalBuySymbol),verifiedPpStage:boundPp})
    const conditionalSellAdvice=projectQualifiedAdvice(boundView,
      {...conditionalEvidence(conditionalSellLeg,conditionalSellSymbol),verifiedPpStage:conditionalSellPp})
    // Buy: 100 CNY plus a fee of 1 occupies 101 of cash, and a purchase consumes no slice.
    assert.equal(conditionalBuyAdvice.strategyKey,'permanent_portfolio')
    assert.equal(conditionalBuyAdvice.sourceRef,'conditional-projection:engine')
    assert.equal(conditionalBuyAdvice.sourceSha256,hash('conditional-projection-source'))
    assert.equal(Number(conditionalBuyAdvice.reservedCashAmount),101)
    assert.equal(conditionalBuyAdvice.legs.length,1)
    assert.deepEqual(conditionalBuyAdvice.legs[0],conditionalBuyLeg)
    assert.deepEqual([conditionalBuyAdvice.legs[0].direction,conditionalBuyAdvice.legs[0].quantity,
      conditionalBuyAdvice.legs[0].price,conditionalBuyAdvice.legs[0].fee,conditionalBuyAdvice.legs[0].amount],
      ['buy','50','2','1','100'])
    assert.equal(conditionalBuyAdvice.legs[0].holdingId,null)
    assert.equal(conditionalBuyAdvice.legs[0].allocationSliceId,null)
    // Sell: 100 units at price 2 with a fee of 1, no cash reserved, on the slice of this holding.
    assert.equal(Number(conditionalSellAdvice.reservedCashAmount),0)
    assert.equal(conditionalSellAdvice.legs.length,1)
    assert.deepEqual([conditionalSellAdvice.legs[0].direction,conditionalSellAdvice.legs[0].quantity,
      conditionalSellAdvice.legs[0].price,conditionalSellAdvice.legs[0].fee,conditionalSellAdvice.legs[0].amount],
      ['sell','100','2','1','200'])
    assert.equal(conditionalSellAdvice.legs[0].holdingId,conditionalSlice.holdingId)
    assert.equal(conditionalSellAdvice.legs[0].allocationSliceId,conditionalSlice.sliceId)
    assert.deepEqual(conditionalSellAdvice.legs[0],{...conditionalSellLeg,allocationSliceId:conditionalSlice.sliceId})
    // The digest the kernel reviewed is recomputed from the actual legs, for both inputs.
    assert.deepEqual(boundPp.reviewLegs?.map(row=>[row.legId,row.digest]),[[conditionalBuyLeg.id,
      hash([conditionalBuyLeg.id,conditionalBuyLeg.instrumentId,conditionalBuySymbol,conditionalBuyLeg.direction,
        conditionalBuyLeg.quantity,conditionalBuyLeg.amount,conditionalBuyLeg.price,conditionalBuyLeg.fee])]])
    assert.deepEqual(conditionalSellPp.reviewLegs?.map(row=>[row.legId,row.digest]),[[conditionalSellLeg.id,
      hash([conditionalSellLeg.id,conditionalSellLeg.instrumentId,conditionalSellSymbol,conditionalSellLeg.direction,
        conditionalSellLeg.quantity,conditionalSellLeg.amount,conditionalSellLeg.price,conditionalSellLeg.fee])]])
    assert.deepEqual([Number(conditionalBuyLeg.quantity),Number(conditionalSellLeg.quantity)],[50,100])
    // In-kernel gaps: current versus the active stage and versus the terminal weights, bucket by bucket.
    const conditionalTotal=Number(boundPp.accountTotal)
    assert.equal(conditionalTotal,10000)
    assert.deepEqual(boundPp.basketWeights,{cash:30,gold:10,bond:40,equity:20})
    assert.deepEqual(boundPp.terminalWeights,{cash:10,gold:30,bond:30,equity:30})
    assert.equal(boundView.policy.constraints.driftThresholdPercentagePoints,3)
    for (const [advice,pp] of [[conditionalBuyAdvice,boundPp],[conditionalSellAdvice,conditionalSellPp]]) {
      const portfolio=advice.portfolio
      assert.ok(portfolio)
      assert.equal(portfolio.asOfDate,conditionalDate)
      assert.equal(portfolio.activeStageId,pp.stage.stageId)
      assert.equal(portfolio.activeStage.stageId,pp.stage.stageId)
      assert.ok(Math.abs(portfolio.accountTotal-conditionalTotal)<0.01)
      assert.equal(portfolio.driftThresholdPercentagePoints,3)
      assert.deepEqual(portfolio.currentWeights,pp.basketWeights)
      assert.deepEqual(portfolio.implementationTargetWeights,pp.stage.weights)
      assert.deepEqual(portfolio.terminalTargetWeights,pp.terminalWeights)
      assert.deepEqual(portfolio.amountSemantics,{rawGapAmount:'diagnostic_only',
        recommendedAdjustmentAmount:'null_unless_strict_drift_trigger_is_satisfied',automaticOrderCreationAllowed:false})
      assert.match(portfolio.decisionKernelHash,/^[a-f0-9]{64}$/)
      assert.equal(portfolio.bucketDecisions.length,4)
      for (const row of portfolio.bucketDecisions) {
        const current=pp.basketWeights[row.bucket],target=pp.stage.weights[row.bucket],terminalTarget=pp.terminalWeights[row.bucket]
        const gap=target-current,terminalGap=terminalTarget-current,triggered=Math.abs(gap)>3
        assert.equal(row.currentWeightPercent,current)
        assert.equal(row.targetWeightPercent,target)
        assert.equal(row.terminalTargetWeightPercent,terminalTarget)
        assert.ok(Math.abs(row.gapPercentagePoints-gap)<1e-3)
        assert.ok(Math.abs(row.terminalGapPercentagePoints-terminalGap)<1e-3)
        assert.equal(row.decision,triggered?(gap>0?'increase':'decrease'):'observe')
        assert.equal(row.direction,gap>0.0001?'increase':gap<-0.0001?'decrease':'hold')
        assert.equal(row.trigger.rule,'absolute_gap_strictly_greater_than_threshold')
        assert.equal(row.trigger.thresholdPercentagePoints,3)
        assert.equal(row.trigger.satisfied,triggered)
        assert.ok(Math.abs(row.currentAmount-conditionalTotal*current/100)<0.01)
        assert.ok(Math.abs(row.targetAmount-conditionalTotal*target/100)<0.01)
        assert.ok(Math.abs(row.terminalTargetAmount-conditionalTotal*terminalTarget/100)<0.01)
        assert.ok(Math.abs(row.rawGapAmount-conditionalTotal*gap/100)<0.01)
        assert.equal(row.gapAmount,row.rawGapAmount)
        assert.equal(row.recommendedAdjustmentAmount,triggered?row.rawGapAmount:null)
        assert.equal(row.policyBand.lowerWeightPercent,Math.max(0,target-3))
        assert.equal(row.policyBand.upperWeightPercent,Math.min(100,target+3))
        assert.equal(row.policyBand.outsideBand,triggered)
      }
    }
    // Two independent legs, one account: the kernel gaps do not depend on which leg is projected.
    assert.deepEqual(conditionalBuyAdvice.portfolio.bucketDecisions,conditionalSellAdvice.portfolio.bucketDecisions)
    // The conditional plan exists only because the gold gap is strictly above the drift threshold.
    const conditionalGold=conditionalBuyAdvice.portfolio.bucketDecisions.find(row=>row.bucket==='gold')
    assert.ok(conditionalGold)
    assert.equal(conditionalGold.decision,'increase')
    assert.equal(conditionalGold.direction,'increase')
    assert.equal(conditionalGold.trigger.satisfied,true)
    assert.ok(conditionalGold.gapPercentagePoints>3)
    assert.ok(conditionalGold.recommendedAdjustmentAmount>0)
    assert.deepEqual(conditionalBuyAdvice.portfolio.bucketDecisions.map(row=>[row.bucket,row.terminalGapPercentagePoints]),
      [['cash',-20],['gold',20],['bond',-10],['equity',10]])
    // Real capacity validation on the verified stage: the buy fits, and cash including the fee above
    // the settled net is refused.
    assert.equal(Number(boundPp.purchases[0].remainingNet),495)
    assert.equal(stages.validatePpPurchases(boundView,boundPp,[{source:boundPp.purchases[0],
      gross:conditionalBuyLeg.amount,fee:conditionalBuyLeg.fee}],[],[],clock(),0n),null)
    assert.equal(stages.validatePpPurchases(boundView,boundPp,[{source:boundPp.purchases[0],
      gross:'495',fee:'1'}],[],[],clock(),0n),'PP_FUNDING_CAPACITY_EXCEEDED')
    assert.equal(stages.validatePpPurchases(boundView,conditionalSellPp,[],[],[],clock(),0n),null)
    // Locked shares cannot be sold: only the 100 open units are usable, so 101 and the full 400 fail.
    assert.throws(()=>boundPositionFixture({sell:true,quantity:'101'},boundReal).verify(clock()),/PP_OPEN_SHARES_UNPROVEN/)
    assert.throws(()=>boundPositionFixture({sell:true,quantity:'400'},boundReal).verify(clock()),/PP_OPEN_SHARES_UNPROVEN/)
    // No qualification, verified planning entry, advice, draft, order or position was produced.
    assert.equal(planning.qualifications.size,0)
    assert.equal(planning.verifiedPlanning?.size,0)
    assert.equal(planning.verifiedPlanning?.get(boundKey),undefined)
    assert.ok(evaluatePlanning(boundView,planning,clock()).blockers.includes('QUALIFICATION_REQUIRED'))
    assert.deepEqual(await effects(),conditionalBefore)
    t.diagnostic(JSON.stringify({asOfDate:conditionalDate,goldGap:conditionalGold.gapPercentagePoints,
      goldTerminalGap:conditionalGold.terminalGapPercentagePoints,buyReserved:conditionalBuyAdvice.reservedCashAmount,
      sellReserved:conditionalSellAdvice.reservedCashAmount,sellSlice:conditionalSellAdvice.legs[0].allocationSliceId,
      kernel:conditionalBuyAdvice.portfolio.decisionKernelHash}))
    t.diagnostic('conditional projection only: the two non-zero legs were projected through the pure adapter; no qualification, review, advice, order or position was produced')
  }`

function locateLine(lines, line, label) {
  const hits = []
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] === line) hits.push(index)
  }
  if (hits.length === 0) throw new Error('addConditionalProjection: 锚点缺失 ' + label)
  if (hits.length > 1) throw new Error('addConditionalProjection: 锚点不唯一 ' + label)
  return hits[0]
}

export function addConditionalProjection(fused258) {
  if (typeof fused258 !== 'string' || fused258.length === 0) {
    throw new Error('addConditionalProjection: 需要融合后的 258 全文文本')
  }
  for (const marker of REQUIRED_MARKERS) {
    if (!fused258.includes(marker)) throw new Error('addConditionalProjection: 融合文本缺少标记 ' + marker)
  }
  const lines = fused258.split('\n')
  const importIndex = locateLine(lines, ADAPTER_IMPORT, 'adapter import')
  lines[importIndex] = ADAPTER_IMPORT_PATCHED
  const boundIndex = locateLine(lines, BOUND_LAST_LINE, '绑定块末行')
  lines.splice(boundIndex + 1, 0, CONDITIONAL_BLOCK)
  const text = lines.join('\n')
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes >= MAX_BYTES) throw new Error('addConditionalProjection: 结果超出 60KiB 上限，当前 ' + bytes + ' 字节')
  return text
}
