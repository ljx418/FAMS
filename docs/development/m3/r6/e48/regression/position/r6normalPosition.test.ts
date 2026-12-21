import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { fixedLocalChannels } from '../src/services/investment-workflow/platformWorkflowComposition.js'
import { bindLocalIdentity } from '../src/platform/account-context/localIdentity.js'
import { dailyReviewRoutes } from '../src/routes/dailyReview.js'
import { evaluatePlanning } from '../src/platform/account-context/industryEtfAdapter.js'
import { listInstances, instanceView, managedAssignmentSchema } from '../src/platform/account-context/instances.js'
import Fastify from 'fastify'
import { prisma } from './r6positionDb.js'
import { account, factPin } from './r6positionProofSources.js'
import { positionFixture, asOf, until } from './r4positionFixture.js'
import { hash, policySchema } from '../src/platform/account-context/contracts.js'
import { createAccountApplicationHost } from '../src/platform/account-context/applicationHost.js'
import { registerNormalAccountApplication } from '../src/platform/account-context/normalRegistration.js'
import { loadNormalSources, type SourcePin, type FilePin } from '../src/platform/account-context/normalSources.js'
import { transitionPolicySchema } from '../src/platform/account-context/transitionContracts.js'
import * as stages from '../src/platform/account-context/ppStageEvidence.js'
import { hasCompleteFactCoverage } from '../src/platform/account-context/repository.js'
import { readCurrentAdviceForReview } from '../src/platform/account-context/currentAdviceConsumer.js'
import { portfolioAllocationPlanService as plans } from '../src/services/allocation/portfolioAllocationPlanService.js'
import { ALIPAY_CONSERVATIVE_TRANSITION_POLICY as alipayPolicy } from '../src/services/allocation/alipayAllocationStrategy.js'

// Only synthetic observation/fact grants: a configured instance is not a qualified release.
// Exercise Fastify's registered routes; do not insert a reference plan or a trading credential.
const { principalId, accountId, legacyUserId:userId }=account
const principal={principalId,accountIds:new Set([accountId]),scopes:new Set(['platform:read','platform:write'])}
const clock=()=>new Date(asOf)
const s1=stages.ppTransitionStages.find(s=>s.stageId==='S1_CONSERVATIVE_REBUILD')!
const template={ruleId:stages.ppTransitionTemplateId,sourceRef:'fixture-template',sourceSha256:stages.ppTransitionTemplateSha256}
const policy=transitionPolicySchema.parse({
  schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:s1.stageId,
  templateRefs:[template],scope:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],rules:[],
  targets:[['implementation',s1.weights],['terminal',stages.ppTransitionTerminalWeights]].flatMap(([layer,weights])=>
    Object.entries(weights).map(([bucket,weightPercent])=>({layer,bucket,budgetKey:'permanent_portfolio',
      currency:'CNY',amount:null,priority:null,weightPercent}))),
  asOf:s1.from,effectiveFrom:s1.from,validUntil:s1.until,cashBufferAmount:null,completionTolerance:null,
  sourceRef:'fixture-policy',sourceSha256:hash('synthetic'),rowId:'synthetic',
})

// Independent, observation-only source, identical in shape to the accepted R6 journey case.
// All file roles and byte digests are checked by loadNormalSources.
function observationPin(): SourcePin {
  const dir=mkdtempSync('/work/C/observed-')
  const root=dir+'/observation'
  mkdirSync(root,{mode:0o700})
  const write=(path:string,value:unknown)=>{
    const bytes=Buffer.from(JSON.stringify(value))
    writeFileSync(path,bytes,{mode:0o600,flag:'wx'})
    return {bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
  }
  const inputFiles:FilePin[]=[]
  function member(path:string,role:FilePin['role'],value:unknown) {
    const pin=write(root+'/'+path,value)
    inputFiles.push({path,role,...pin})
    return pin
  }
  const earlier=(seconds:number)=>new Date(+clock()-seconds*1000).toISOString()
  const observedAsOf=earlier(4), recordedAt=earlier(3)
  const values={accountId,symbol:'009725',marketValue:'7000'}
  const holding={rowId:'observed-holding',assetId:'mixed',rowType:'holding',observedAsOf,recordedAt,values}
  function packet(group:'alipay'|'tonghuashun') {
    const included=group==='alipay'
    const captureId=included?'fixture':'unused-capture'
    return {
      current:{accountGroup:group,principalId,sourceAccountId:included?accountId:'unused-broker',
        latestConfirmedCapture:{id:captureId,userId,createdAt:Date.parse(recordedAt),status:'confirmed'},
        captureFieldRows:included?[{rowId:'summary',assetId:null,rowType:'account_summary',observedAsOf,recordedAt,
          values:{accountId,availableCash:'3000'}},holding]:[],
        currentFeeRate:null,
        // Fixed legacy packet discriminator only; never a confirmation of a policy, order or qualification.
        userCurrentConfirmation:{authority:'user_conversation_instruction',reference:'synthetic-test-only',
          confirmedLocalDate:'2026-11-27',inTransitObservation:'none',pendingOrdersObservation:'none',brokerVerified:false}},
      linkedPositionRows:included?[{id:'holding',userId,assetId:holding.assetId}]:[],
      linkedPositionSnapshots:included?[{id:'observed-position',userId,assetId:holding.assetId,
        positionId:'holding',sourceCaptureId:captureId}]:[],
      linkedAssets:included?[{id:holding.assetId,exchange:'CN',symbol:values.symbol,currency:'CNY'}]:[],
      captureLinkedOrderObservations:[],captureLinkedTransactions:[],
    }
  }
  // Both packet names are mandatory in this archive format. Only alipay is declared for consumption.
  const files={
    'alipay.json':member('alipay.json','observation',packet('alipay')),
    'tonghuashun.json':member('tonghuashun.json','observation',packet('tonghuashun')),
    'policies-and-assignments.json':member('policies-and-assignments.json','observation',
      {investmentPolicyVersions:[],managedStrategyVersions:[]}),
    'canonical-bars.json':member('canonical-bars.json','reference_only',[]),
    'strategy-state-selected.json':member('strategy-state-selected.json','reference_only',[]),
    'volatility-execution.json':member('volatility-execution.json','reference_only',[]),
  }
  const manifest=member('manifest.json','source_manifest',{
    schema:'fams.sb.current-source-return.v1',readOnly:true,db:{queryOnly:true,consistentTransaction:true},
    readWindowUtc:[earlier(2),earlier(1)],scope:{principalId,accountGroups:['alipay','tonghuashun']},files,
  })
  const field=(column:string,value:string|null=null)=>({
    sourceRowId:holding.rowId,sourceColumn:'ScreenshotCaptureRow.fieldsJson.'+column,value,
  })
  const mapped={rowId:holding.rowId,assetId:holding.assetId,observedAsOf,recordedAt,
    sourcePositionIds:['holding'],sourceSnapshotIds:['observed-position'],
    fields:{quantity:field('quantity'),sellableQuantity:field('availableQuantity'),frozenQuantity:field('frozenQuantity'),
      marketValue:field('marketValue',values.marketValue),averageCost:field('avgCost'),price:field('currentPrice'),
      symbol:field('symbol',values.symbol)}}
  member('partial-mapping.json','observation',{
    schema:'fams.sb.current-source-partial-mapping.v1',baseManifestSha256:manifest.sha256,
    transactionsAreSeparate:true,supplementalReadWindowUtc:[earlier(1),asOf],
    accounts:{alipay:{strictSnapshotIssued:false,fieldMappedHoldingsFromBaseSnapshot:[mapped]},
      tonghuashun:{strictSnapshotIssued:false,fieldMappedHoldingsFromBaseSnapshot:[]}},
  })
  member('readback.json','receipt',{baseManifestSha256:manifest.sha256,synthetic:true})
  const declarationPath=dir+'/usage.json'
  const declaration=write(declarationPath,{schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',
    consumerPrincipal:principalId,userEvidenceRef:'synthetic-test-only',allowedAccountIds:[accountId],
    allowedActions:['observe_account'],issuedAt:asOf,validUntil:until,inputFiles})
  return {root,declarationPath,declarationBytes:declaration.bytes,declarationSha256:declaration.sha256,
    expectedPrincipalId:principalId,expectedAccountIds:[accountId],requiredUse:'observe_account'}
}

test('Alipay account: V2 facts and valuation, permanent-portfolio instance activated and read back, S1 confirmed, advice still denied',async t=>{
  const host=await createAccountApplicationHost({database:prisma,closeDatabase:async()=>{},principals:[]})
  await host.close()
  const pin=factPin([
    {ref:template.sourceRef,sha256:template.sourceSha256,purposes:['transition_template']},
    {ref:policy.sourceRef,sha256:policy.sourceSha256,purposes:['transition_policy']},
  ])
  const observation=observationPin()
  const app=Fastify()
  t.after(async()=>{await app.close();await prisma.$disconnect()})
  const runtime=await registerNormalAccountApplication(app,{mode:'attached',database:prisma,clock,
    entryPolicy:{trustedOrigins:[],sessionCookieName:null},authenticatedGrants:new Map([['fixture',principal]]),
    syntheticControl:true,load:()=>loadNormalSources({syntheticControl:true,observation,facts:[pin]},clock())})
  const service=runtime?.application
  assert.ok(service && runtime)
  const planning=runtime.sources.planning
  assert.deepEqual([...runtime.sources.blocked],[])
  assert.equal(runtime.sources.observations.size,1)
  assert.equal(planning.qualifications.size,0)
  assert.equal(planning.verifiedPlanning?.size,0)
  const channels=fixedLocalChannels(runtime,principal)
  assert.deepEqual([...channels],[['alipay',accountId]])
  const inventory=planning.knownAccounts?.get(principalId)
  assert.ok(inventory?.has(accountId) && inventory)
  bindLocalIdentity(app,{grant:principal,channels,wholeUser:[...inventory].every(id=>principal.accountIds.has(id))})
  await app.register(dailyReviewRoutes,{prefix:'/api/v1/daily-reviews'})
  const repository=service.repository
  const context=()=>repository.read(principalId,accountId)
  let sequence=0
  async function command(action:string,payload:unknown,key='normal-'+ ++sequence,extra:Record<string,unknown>={}) {
    const ctx=await context()
    const envelope={schemaVersion:'fams.account-command.v2',accountId,action,payload,
      payloadSha256:hash(payload),idempotencyKey:key,
      expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
      confirmation:action.startsWith('confirm')||action==='activatePolicy'
        ?{confirmed:true,confirmationSource:'ui_click',userEvidenceRef:null}:null,...extra}
    const http=await app.inject({method:'POST',remoteAddress:'127.0.0.1',url:'/api/v1/platform-workflow/v2/actions',
      headers:{authorization:'Bearer fixture'},payload:envelope})
    const result=http.json()
    if(result.code){
      assert.equal(http.statusCode,result.code==='ACCOUNT_MISMATCH'?403:409,action+': '+result.code)
      throw Error(result.code)
    }
    assert.equal(http.statusCode,action==='previewCurrentAdvice'?422:200,action+': '+JSON.stringify(result.blockers))
    return result
  }
  async function confirm(name:string,payload:unknown){
    const preview=await command('preview'+name,payload)
    assert.equal(preview.status,'confirmation_required')
    const result=await command('confirm'+name,{draftId:(preview.draft as {id:string}).id})
    assert.equal(result.status,'succeeded')
  }
  const effects=async()=>({
    account:await context(),plan:await plans.getActiveRowUsing(prisma,userId),
    reviews:await prisma.dailyReviewRun.findMany({orderBy:{id:'asc'}}),
    operations:await prisma.operation.findMany({orderBy:{id:'asc'}}),
    advice:await prisma.advice.count(),actions:await prisma.adviceAction.count(),
    executions:await prisma.adviceExecution.count(),positions:await prisma.position.count(),
    exposure:await prisma.portfolioExposureSnapshot.findMany({orderBy:{id:'asc'}}),
  })

  // Real ppStageEvidence over the accepted R4 fixture: the settlement ledger, the open-share
  // terms and the market-risk artifact are verified before anything is read back here.
  const buy=positionFixture(), sell=positionFixture({sell:true})
  const pp=buy.verify()
  for (const [item,expected,direction,quantity,amount] of [[buy,pp,'buy','50','100'],[sell,sell.verify(),'sell','100','200']] as const){
    const leg=item.leg
    assert.deepEqual([leg.direction,leg.quantity,leg.amount,leg.fee],[direction,quantity,amount,'1'])
    assert.deepEqual(expected.reviewLegs?.map(row=>[row.legId,row.digest]),[[leg.id,
      hash([leg.id,leg.instrumentId,leg.symbol,leg.direction,leg.quantity,leg.amount,leg.price,leg.fee])]])
  }
  for(const invalid of [{eventCount:3},{net:500},{eventCount:4}])
    assert.throws(()=>positionFixture(invalid).verify(),/PP_SETTLEMENT_UNPROVEN/)
  assert.throws(()=>positionFixture({danger:true}).verify(),/PP_GOLD_RISK_LIMIT/)
  assert.throws(()=>positionFixture({gold:17}).verify(),/PP_NO_EXECUTABLE_GAP/)
  const instanceId=pp.scope.instanceId
  assert.equal(pp.scope.strategyKey,'permanent_portfolio')
  assert.equal(pp.scope.accountId,accountId)
  assert.equal(pp.scope.principalId,principalId)
  assert.equal(pp.scope.policyHash,hash(alipayPolicy))
  assert.equal(Object.hasOwn(pp,'accountPolicyBinding'),false)
  assert.equal(pp.stage.stageId,s1.stageId)
  assert.deepEqual(pp.stage.weights,s1.weights)
  assert.deepEqual(pp.terminalWeights,stages.ppTransitionTerminalWeights)
  assert.deepEqual(pp.terminalWeights,{cash:10,gold:30,bond:30,equity:30})
  assert.notDeepEqual(pp.stage.weights,pp.terminalWeights)
  assert.equal(pp.snapshotId,'snapshot')
  assert.equal(Date.parse(pp.asOf),Date.parse(asOf))
  assert.equal(pp.policyVersion,1)
  assert.equal(Number(pp.accountTotal),10000)
  assert.equal(Number(pp.basketTotal),10000)
  assert.equal(Number(pp.availableCash),3000)
  assert.match(pp.valuationSha256,/^[a-f0-9]{64}$/)
  assert.equal(pp.rows.length,1)
  assert.equal(pp.rows[0].holdingId,'holding')
  assert.equal(pp.rows[0].instrumentId,'mixed')
  assert.equal(pp.rows[0].version,1)
  assert.equal(Number(pp.rows[0].quantity),400)
  assert.equal(Number(pp.rows[0].basketQuantity),400)
  assert.equal(Number(pp.rows[0].amounts.bond),4000)
  // Net proceeds of the settled redemption and the risk conclusion of the verified stage.
  assert.equal(pp.purchases.length,1)
  assert.equal(pp.purchases[0].legId,'buy')
  assert.equal(Number(pp.purchases[0].remainingNet),495)
  assert.equal(pp.capacity.goldState,'normal')
  assert.ok(Array.isArray(pp.capacity.old))
  assert.equal(Number(pp.capacity.accountAmounts.cash),3000)
  assert.ok((pp.reviewLegs?.length??0)>=1)
  assert.ok(pp.evidenceDigests.length>0)
  for(const [ref,sha256] of pp.evidenceDigests){
    assert.equal(typeof ref,'string')
    assert.match(sha256,/^[a-f0-9]{64}$/)
  }
  assert.ok(pp.validityUntil>Date.parse(asOf))

  const snapshot={schemaVersion:'fams.account-snapshot.v1',snapshotId:pp.snapshotId,principalId,accountId,
    accountGroup:'alipay',currency:'CNY',asOf,recordedAt:asOf,sourceSetSha256:hash('synthetic-facts'),
    holdings:[{holdingId:'holding',version:1,assetId:'mixed',symbol:'009725',market:'CN',currency:'CNY',
      quantity:'400',sellableQuantity:'100',frozenQuantity:'300',costAmount:null,sourceRef:'position:holding',asOf}],
    cash:{availableAmount:pp.availableCash,frozenAmount:'0',inTransitAmount:'0',asOf,sourceRef:account.sourceRef},
    pendingOrders:[],confirmedInputReceiptRef:null}
  await confirm('Facts',{snapshot,coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:account.sourceRef},
    reconciliation:{rows:[]}})
  await confirm('Valuation',{snapshotId:pp.snapshotId,asOf,sourceRef:'synthetic',sourceSha256:pp.valuationSha256,
    rows:[{holdingId:'holding',expectedHoldingVersion:1,assetId:'mixed',market:'CN',currency:'CNY',
      marketValue:'7000',observedAt:asOf,publishedAt:asOf,sourceSha256:hash('row'),cnyValue:'7000',fxSourceRef:null}]})
  const factCtx=await context()
  assert.ok(hasCompleteFactCoverage(factCtx))
  assert.ok(factCtx.snapshot && factCtx.valuation)
  assert.equal(factCtx.transitionManagement?.activePolicyId??null,null)
  assert.equal(listInstances(factCtx,principalId,accountId).some(row=>row.instanceId===instanceId&&!row.retired),false)

  // parseInstancePolicy guards, exercised before any instance exists.
  const scoped={instanceId,expectedInstancePolicyVersion:0}
  const draft={
    policyId:'account-policy',policyVersion:1,policyHash:hash('placeholder'),accountId,
    basketId:pp.scope.basketId,strategyKey:'permanent_portfolio',releaseId:pp.scope.releaseId,activeStageId:s1.stageId,
    constraints:{
      // validateCurrentPpStage compares these two by hash against the stage and the terminal layer.
      weights:pp.stage.weights,terminalWeights:pp.terminalWeights,driftThresholdPercentagePoints:3,
      maxSingleAmount:'1000',maxBatchAmount:'5000',cashCapacity:String(pp.availableCash),maxLossPercent:10,
      instrumentCaps:[{instrumentId:'mixed',maxWeightPercent:40},{instrumentId:'gold',maxWeightPercent:40}],
      frequency:'weekly_last_common_trading_day',ruleSha256:pp.scope.ruleSha256,registrySha256:null,
    },
    activatedAt:null,humanReceiptRef:null,
  }
  // The hash pre-image is the parsed policy without policyHash, activatedAt and humanReceiptRef.
  const { policyHash:_placeholder, activatedAt:_activated, humanReceiptRef:_receipt, ...core }=policySchema.parse(draft)
  const instancePolicy={...core,policyHash:hash(core),activatedAt:null,humanReceiptRef:null}
  await assert.rejects(command('previewPolicy',{...instancePolicy,policyVersion:2},'normal-policy-version',scoped),/VERSION_CONFLICT/)
  await assert.rejects(command('previewPolicy',{...instancePolicy,policyHash:hash('other')},'normal-policy-hash',scoped),/POLICY_HASH_MISMATCH/)
  await assert.rejects(command('previewPolicy',{...instancePolicy,accountId:'other-account'},'normal-policy-account',scoped),/ACCOUNT_MISMATCH/)
  const policyPreview=await command('previewPolicy',instancePolicy,'normal-policy-preview',scoped)
  assert.equal(policyPreview.status,'confirmation_required')
  assert.equal(policyPreview.instanceId,instanceId)
  const policyDraft=policyPreview.draft as {id:string;kind:string;instanceId:string|null;payload:typeof instancePolicy}
  assert.equal(policyDraft.kind,'previewPolicy')
  assert.equal(policyDraft.instanceId,instanceId)
  assert.equal(policyDraft.payload.activatedAt,null)
  assert.equal(policyDraft.payload.humanReceiptRef,null)
  assert.equal(policyDraft.payload.policyHash,hash(core))
  assert.deepEqual(policyDraft.payload.constraints.weights,pp.stage.weights)
  assert.deepEqual(policyDraft.payload.constraints.terminalWeights,pp.terminalWeights)
  // Same key and same payload replay the stored preview; a changed payload under that key is refused.
  assert.deepEqual(await command('previewPolicy',instancePolicy,'normal-policy-preview',scoped),policyPreview)
  await assert.rejects(command('previewPolicy',{...instancePolicy,constraints:{...instancePolicy.constraints,maxLossPercent:11}},
    'normal-policy-preview',scoped),/IDEMPOTENCY_CONFLICT/)
  const activated=await command('activatePolicy',{draftId:policyDraft.id},'normal-policy-activate',scoped)
  assert.equal(activated.status,'succeeded')
  assert.equal(activated.instanceId,instanceId)
  const policyCtx=await context()
  const live=listInstances(policyCtx,principalId,accountId).filter(row=>row.instanceId===instanceId&&!row.retired)
  assert.equal(live.length,1)
  const instance=live[0]
  assert.equal(instance.policyVersion,1)
  assert.equal(instance.strategyKey,'permanent_portfolio')
  assert.equal(instance.basketId,pp.scope.basketId)
  assert.equal(instance.policy.activeStageId,s1.stageId)
  assert.equal(instance.policy.activatedAt,new Date(asOf).toISOString())
  assert.equal(instance.policy.humanReceiptRef,'local-confirmation:normal-policy-activate')
  assert.equal(instance.policy.policyHash,hash(core))
  assert.deepEqual(instance.policy.constraints.weights,pp.stage.weights)
  assert.deepEqual(instance.policy.constraints.terminalWeights,pp.terminalWeights)
  assert.equal(instance.policy.constraints.driftThresholdPercentagePoints,3)
  // The consumed draft cannot be replayed under a new key: the instance version guard rejects
  // first, and with the version aligned the draft context hash no longer matches the binding.
  await assert.rejects(command('activatePolicy',{draftId:policyDraft.id},'normal-policy-replay-version',scoped),
    /INSTANCE_POLICY_VERSION_CONFLICT/)
  await assert.rejects(command('activatePolicy',{draftId:policyDraft.id},'normal-policy-replay-binding',
    {instanceId,expectedInstancePolicyVersion:1}),/VERSION_CONFLICT/)
  assert.deepEqual(await context(),policyCtx)
  assert.equal(await plans.getActiveRowUsing(prisma,userId),null)

  await confirm('TransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
  const ctx=await context()
  assert.ok(ctx.snapshot && ctx.valuation && ctx.transitionManagement?.activePolicyId)
  const record=await repository.entity<{id:string;version:number;payloadSha256:string;policy:typeof policy}>(
    principalId,accountId,'transition-policy',ctx.transitionManagement.activePolicyId)
  assert.ok(record)
  assert.equal(record.payloadSha256,hash(policy))
  assert.equal(record.policy.selectedStage,s1.stageId)
  assert.equal(listInstances(ctx,principalId,accountId).some(row=>row.instanceId===instanceId&&!row.retired),true)

  // Reproduce the exact projection used by both assignment commands and isolate the missing context.
  const probeCtx=ctx
  const probeInstance=listInstances(probeCtx,principalId,accountId).find(row=>row.instanceId===instanceId&&!row.retired)!
  assert.ok(planning.knownAccounts?.get(principalId)?.has(accountId))
  const assignment=managedAssignmentSchema.parse({sourceSnapshotId:ctx.snapshot.snapshotId,reason:'coverage-probe',allocations:[{sliceId:'slice',holdingId:'holding',accountId,basketId:probeInstance.basketId,
    strategyKey:'permanent_portfolio',allocatedQuantity:'400',expectedHoldingVersion:1,
    sourceRef:'position:holding',instanceId,managedEffectiveFrom:asOf}]})
  const probeAllocation=assignment.allocations
  const probeProjection={...probeCtx,managedSlices:probeAllocation,assignment:{...assignment,
    allocations:probeAllocation.map(({instanceId,managedEffectiveFrom,effectiveTo,...slice})=>slice)}}
  const probeView=instanceView(probeProjection,probeInstance)
  assert.equal(hasCompleteFactCoverage(probeView),false)
  assert.equal(probeView.valuation,undefined)
  assert.equal(hasCompleteFactCoverage(probeProjection),true)
  assert.equal(probeProjection.valuation,probeCtx.valuation)
  assert.equal(probeView.snapshot,probeProjection.snapshot)
  const probeUnfixed=evaluatePlanning(probeView,planning,clock())
  const probeFixed=evaluatePlanning(probeView,{...planning,currentAccount:probeProjection},clock())
  assert.ok(probeUnfixed.blockers.includes('ACCOUNT_COVERAGE_REQUIRED'))
  assert.equal(probeFixed.blockers.includes('ACCOUNT_COVERAGE_REQUIRED'),false)
  assert.deepEqual([...probeFixed.blockers].sort(),
    probeUnfixed.blockers.filter(code=>code!=='ACCOUNT_COVERAGE_REQUIRED').sort())
  assert.ok(probeFixed.blockers.includes('QUALIFICATION_REQUIRED'))
  const probeUncovered={...probeProjection,factCoverage:{...probeCtx.factCoverage!,ordersComplete:false}}
  const probeRealGap=evaluatePlanning(probeView,{...planning,currentAccount:probeUncovered},clock())
  assert.ok(probeRealGap.blockers.includes('ACCOUNT_COVERAGE_REQUIRED'))
  assert.deepEqual([...probeRealGap.blockers].sort(),
    [...new Set([...probeFixed.blockers,'ACCOUNT_COVERAGE_REQUIRED'])].sort())
  const probeBefore=await effects()
  await assert.rejects(command('previewAssignment',assignment,'normal-assignment-probe'),/^Error: QUALIFICATION_REQUIRED$/)
  assert.deepEqual(await effects(),probeBefore)
  t.diagnostic(JSON.stringify({instanceOnly:probeUnfixed.blockers,withAccount:probeFixed.blockers,incomplete:probeRealGap.blockers}))

  const fact={snapshotId:ctx.snapshot.snapshotId,sourceSetSha256:ctx.snapshot.sourceSetSha256,valuationSha256:ctx.valuation.sourceSha256}
  const policyRef={id:record.id,version:record.version,payloadSha256:record.payloadSha256}
  const request={expectedFact:fact,expectedExposure:null,expectedActive:null,expectedPolicy:policyRef}
  const legsOf=(result:{currentAdvice?:{legs?:unknown[]}|null}|null|undefined)=>result?.currentAdvice?.legs??[]
  const audits=()=>prisma.$queryRaw<{id:string}[]>`
    SELECT id FROM PlatformAccountAudit WHERE principalId=${principalId} AND accountId=${accountId}
      AND action='previewCurrentAdvice'`
  const before=await effects()
  assert.equal(before.operations.length,0)
  assert.equal(before.advice+before.actions+before.executions+before.positions,0)
  assert.equal(before.plan,null)
  assert.equal((await audits()).length,0)

  // An unknown instance id is refused by the kernel instance branch with the single blocker.
  const deniedMissing=await command('previewCurrentAdvice',{...request,strategyInstanceId:'other-instance'},'normal-advice-missing')
  assert.equal(deniedMissing.status,'insufficient')
  assert.deepEqual(deniedMissing.blockers,['CURRENT_ADVICE_QUALIFIED_LIVE_LEGS_REQUIRED'])
  assert.equal(deniedMissing.draft,null)
  assert.deepEqual(legsOf(deniedMissing),[])
  assert.equal((await audits()).length,1)
  assert.deepEqual(await command('previewCurrentAdvice',{...request,strategyInstanceId:'other-instance'},'normal-advice-missing'),deniedMissing)
  await assert.rejects(command('previewCurrentAdvice',{...request,strategyInstanceId:'third-instance'},'normal-advice-missing'),
    /IDEMPOTENCY_CONFLICT/)
  assert.equal((await audits()).length,1)
  assert.deepEqual(await effects(),before)

  const liveResult=await command('previewCurrentAdvice',{...request,strategyInstanceId:instanceId},'normal-advice-live')
  assert.equal(liveResult.status,'insufficient')
  assert.deepEqual(liveResult.blockers,['PP_STAGE_REVIEW_REQUIRED'])
  assert.equal(liveResult.draft,null)
  assert.deepEqual(legsOf(liveResult),[])
  assert.equal((await audits()).length,2)
  assert.deepEqual(await effects(),before)
  await assert.rejects(readCurrentAdviceForReview(userId),/CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED/)
  const input={userId,idempotencyKey:'normal-review',portfolioChangedSinceLastCapture:false,sessionType:'manual' as const}
  const post=(action:'preflight'|'run')=>app.inject({method:'POST',remoteAddress:'127.0.0.1',
    url:'/api/v1/daily-reviews/alipay-one-click/'+action,payload:input})
  const response=await post('preflight')
  assert.equal(response.statusCode,200)
  assert.equal(response.headers['cache-control'],'no-store')
  const preflight=response.json()
  assert.equal(preflight.status,'blocked')
  assert.equal(preflight.canRun,false)
  assert.deepEqual(preflight.blockers,['CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED','strict_llm_unavailable'])
  assert.equal(preflight.sourceSnapshot,null)
  const run=await post('run')
  assert.equal(run.statusCode,409)
  assert.deepEqual(run.json(),{started:false,preflight})
  assert.equal(planning.qualifications.size,0)
  assert.equal(planning.verifiedPlanning?.size,0)
  assert.deepEqual(await effects(),before)
  t.diagnostic(JSON.stringify({stage:s1.stageId,weights:pp.stage.weights,terminal:pp.terminalWeights,
    net:pp.purchases[0].remainingNet,live:liveResult.blockers,missing:deniedMissing.blockers,audits:(await audits()).length,
    review:preflight.blockers,http:[response.statusCode,run.statusCode]}))
  t.diagnostic('policy configuration confirmed and instance active, qualification still refused; no plan, advice, order or position written')
})
