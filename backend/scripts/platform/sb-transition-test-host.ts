import { makeCandidateFixture } from './verify-two-strategy-decisions.js'
import { createPlatformCandidate } from '../../src/routes/platformWorkflow.js'
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { adoptSyntheticLegacySlices,prepareSyntheticTransitionGroup } from './sb-transition-fixture.js'
import { hash } from '../../src/platform/account-context/contracts.js'
import { createHash, randomUUID } from 'node:crypto'
import { managedIntervalKey } from '../../src/platform/account-context/assignmentHistory.js'
import { listInstances,instanceView } from '../../src/platform/account-context/instances.js'
import { legacyManualPlanSchema } from '../../src/platform/account-context/coreSwingContracts.js'
import type { Snapshot, Policy } from '../../src/platform/account-context/contracts.js'
import type { PlanningEvidence, Qualification } from '../../src/platform/account-context/industryEtfAdapter.js'
import { evaluatePlanning,planningEvidenceKey } from '../../src/platform/account-context/industryEtfAdapter.js'
import { lotProfitClaimSchema, transitionEventSchema, externalSpendClaimSchema, independentFundingClaimSchema,transferPartSchema } from '../../src/platform/account-context/transitionContracts.js'
import type { TransitionObligation } from '../../src/platform/account-context/accountTransition.js'
import { lotPhysicalKey, transferFundingSnapshotPin, transitionCashMaterialHash,transitionAvailabilityClaim,transitionTransferPartKey } from '../../src/platform/account-context/transitionPlanning.js'
if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED')
const performanceOnly=process.argv.includes('--performance-only')
const transitionOnly=process.argv.includes('--transition-only')
const functionalOnly=process.argv.includes('--functional-only')
const setupOnly=process.argv.includes('--setup-only')
const auditOnly=process.argv.includes('--audit-only')
const intakeOnly=process.argv.includes('--intake-only')
const f=await makeCandidateFixture('sb-browser','10',undefined,transitionOnly)
if(transitionOnly){
  const original=f.sources.evidence.get(`${f.principal.principalId}:account-b:synthetic-release`)!
  const release=structuredClone(original)
  release.sourceSha256=hash('synthetic-ui-transition-release-one-not-real-research')
  release.engineOutput.legs=[{...release.engineOutput.legs[0],id:'synthetic-ui-release-leg',direction:'sell',
    quantity:'1',amount:'6'}]
  f.sources.evidence.set('synthetic-ui-transition-release-one-not-normal-strategy-input',release)
}
f.service.configureCaptureExtractor({id:'synthetic-ui-capture',label:'合成工程提取器，不是真实OCR',kind:'synthetic_control',extract:async input=>({
  accountGroup:input.accountGroup,currency:input.currency,
  factsRows:[{section:'holdings',sheet:'图片',rowIndex:3,fields:{symbol:'510300',market:'CN',currency:'CNY',quantity:'10',sellableQuantity:'10',frozenQuantity:'0'}}],
  executionRows:[{rowIndex:9,fields:{brokerExecutionId:'synthetic-image-order',eventType:'submitted',instrumentId:'asset-1',direction:'buy',quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:input.asOf}}],
})})

// ---------------------------------------------------------------------------------------------
// An explicitly seeded synthetic account for the unified plan control.
//
// The account is a disposable engineering control inside the isolated candidate database. It is
// seeded once, here, with its own facts, its own formal share, its own policy, its own synthetic
// qualification and its own synthetic legacy source. It never touches the two fixture accounts,
// so the original intake control keeps its own account untouched.
const SEED_ACCOUNT='account-c'
const SEED_STRATEGY='permanent_portfolio'
const SEED_REASON='synthetic-only'
// The performance control needs an account with confirmed core and swing roles, so its
// seeded account is a tonghuashun account. The unified plan control keeps the alipay
// account without roles, exactly as the frozen contract expects for that path.
const seedSnapshot:Snapshot={schemaVersion:'fams.account-snapshot.v1',snapshotId:`snapshot-${SEED_ACCOUNT}`,principalId:f.principal.principalId,
  accountId:SEED_ACCOUNT,accountGroup:performanceOnly?'tonghuashun':'alipay',currency:'CNY',asOf:'2026-11-22T11:00:00Z',recordedAt:'2026-11-22T11:00:00Z',
  sourceSetSha256:hash({synthetic:'sb-browser',accountId:SEED_ACCOUNT}),
  holdings:[{holdingId:'holding-1',version:1,assetId:'asset-1',symbol:'510300',market:'CN',currency:'CNY',quantity:'10',
    sellableQuantity:'10',frozenQuantity:'0',costAmount:null,sourceRef:'synthetic-control',asOf:'2026-11-22T11:00:00Z'}],
  cash:{availableAmount:'100',frozenAmount:'0',inTransitAmount:'0',asOf:'2026-11-22T11:00:00Z',sourceRef:'synthetic-control'},
  pendingOrders:[],confirmedInputReceiptRef:null}
const seedPolicyCore={policyId:'policy-1',policyVersion:1,accountId:SEED_ACCOUNT,basketId:'basket-1',strategyKey:SEED_STRATEGY,
  releaseId:'synthetic-release',activeStageId:'human-selected-stage',constraints:{
    weights:{cash:25,gold:25,bond:25,equity:25},terminalWeights:{cash:25,gold:25,bond:25,equity:25},driftThresholdPercentagePoints:5,
    maxSingleAmount:'100',maxBatchAmount:'1000',cashCapacity:'100',maxLossPercent:8,
    instrumentCaps:[{instrumentId:'asset-1',maxWeightPercent:100}],frequency:'manual',ruleSha256:hash('synthetic-rule'),
    registrySha256:null}}
const seedPolicy={...seedPolicyCore,policyHash:hash(seedPolicyCore),activatedAt:null,humanReceiptRef:null} as Policy
const seedQualification:Qualification={id:`qualification-${SEED_ACCOUNT}`,strategyKey:SEED_STRATEGY,releaseId:seedPolicy.releaseId,
  ruleSha256:seedPolicy.constraints.ruleSha256,registrySha256:seedPolicy.constraints.registrySha256,
  implementationReceiptSha256:hash('synthetic-implementation-receipt'),researchReceiptSha256:hash('synthetic-research-receipt'),
  predicateSha256:hash('synthetic-predicate'),allowedAccounts:[SEED_ACCOUNT],allowedCapabilities:['manual_plan'],
  validFrom:'2026-11-21T00:00:00Z',validUntil:'2026-11-23T00:00:00Z',status:'active',
  implementationReceiptRef:'synthetic-implementation',researchReceiptRef:'synthetic-research',
  forwardRequirement:'not_applicable',forwardReceiptRef:null,forwardReceiptSha256:null,forwardNotApplicableEvidenceRef:'synthetic-original-predicate-no-forward',
  humanResearchAcceptanceRef:'synthetic-human-research',humanResearchAcceptanceSha256:hash('synthetic-human-research'),allowedMarkets:['CN'],
  predicateRef:'synthetic-predicate',independentExpectedRef:'synthetic-independent-expected',independentExpectedSha256:hash('synthetic-independent-expected'),
  predicateResult:{status:'passed',formulaRef:'synthetic-predicate',requiredCheckIds:['synthetic-gate'],
    checks:[{id:'synthetic-gate',status:'passed',evidenceRef:'synthetic-research'}]}}
Object.assign(f.principal,{accountIds:new Set([...f.principal.accountIds,SEED_ACCOUNT])})
const seedCommand=async(accountId:string,action:string,payload:unknown,confirmed=false)=>{
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  return f.service.mutate(f.principal,{accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
    expectedSnapshotVersion:ctx.snapshotVersion,expectedPolicyVersion:ctx.policyVersion,expectedSliceVersion:ctx.sliceVersion,
    confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
}
const seedPreviewConfirm=async(accountId:string,preview:string,confirm:string,payload:unknown)=>{
  const draft=await seedCommand(accountId,preview,payload)
  return seedCommand(accountId,confirm,{draftId:draft.draft.id},true)
}
const seedCommandV2=async(accountId:string,action:string,payload:unknown,confirmed=false)=>{
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  return f.service.mutate(f.principal,{schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),
    idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
    confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
}
await seedPreviewConfirm(SEED_ACCOUNT,'previewFacts','confirmFacts',seedSnapshot)
await seedPreviewConfirm(SEED_ACCOUNT,'previewAssignment','confirmAssignment',{sourceSnapshotId:seedSnapshot.snapshotId,
  allocations:[{sliceId:'slice-1',holdingId:'holding-1',accountId:SEED_ACCOUNT,basketId:'basket-1',strategyKey:SEED_STRATEGY,
    allocatedQuantity:'10',expectedHoldingVersion:1,sourceRef:'synthetic-control'}],reason:SEED_REASON})
await seedPreviewConfirm(SEED_ACCOUNT,'previewPolicy','activatePolicy',seedPolicy)
for(const [ref,digest]of [[seedQualification.implementationReceiptRef,seedQualification.implementationReceiptSha256],
  [seedQualification.researchReceiptRef,seedQualification.researchReceiptSha256],
  [seedQualification.humanResearchAcceptanceRef,seedQualification.humanResearchAcceptanceSha256],
  [seedQualification.predicateRef,seedQualification.predicateSha256],[seedQualification.independentExpectedRef,seedQualification.independentExpectedSha256],
  [seedQualification.forwardNotApplicableEvidenceRef!,hash('synthetic-original-predicate-no-forward')]])
  f.sources.verifiedArtifacts.set(ref,digest)
f.sources.qualifications.set(seedQualification.id,seedQualification)
const seedContext=await f.repository.read(f.principal.principalId,SEED_ACCOUNT)
const seedEvidence:PlanningEvidence={accountId:SEED_ACCOUNT,strategyKey:SEED_STRATEGY,releaseId:seedPolicy.releaseId,
  ruleSha256:seedPolicy.constraints.ruleSha256,registrySha256:seedPolicy.constraints.registrySha256,snapshotHash:hash(seedContext.snapshot),
  policyHash:seedPolicy.policyHash,asOf:'2026-11-22T11:00:00Z',expiresAt:'2026-11-22T11:10:00Z',latestCompleteSession:'2026-11-20',
  sourceSha256:hash('synthetic-engine-output'),qualificationId:seedQualification.id,
  instruments:[{instrumentId:'asset-1',symbol:'510300',assetType:'ETF',quantityScale:0,lotSize:'1',market:'CN',currency:'CNY',sourceSha256:hash('synthetic-instrument')}],
  quotes:[{instrumentId:'asset-1',price:'6',kind:'quote',observedAt:'2026-11-22T11:00:00Z',publishedAt:'2026-11-22T11:00:00Z',sessionId:'2026-11-22',sourceSha256:hash('synthetic-quote')}],
  executionTerms:[{instrumentId:'asset-1',feeAmount:'0',settlement:'known',cooling:'known',maxSlippageBps:0,evidenceRef:'synthetic-zero-fee-control-not-real'}],
  risk:{snapshotId:seedSnapshot.snapshotId,missingDimensions:[],withinLimits:true,projectedMaximumLossPercent:4,evidenceRefs:['synthetic-risk']},
  engineOutput:{inputHash:hash(seedContext.snapshot),ruleSha256:seedPolicy.constraints.ruleSha256,registrySha256:seedPolicy.constraints.registrySha256,
    evidenceRef:'synthetic-engine-output',legs:[{id:'leg-1',instrumentId:'asset-1',holdingId:'holding-1',allocationSliceId:null,direction:'buy',
      quantity:'10',price:'6',fee:'0',amount:'60',sourceRef:'synthetic-engine-output'}],
    portfolio:{accountTotal:'160',currentWeights:{cash:62.5,equity:37.5,gold:0,bond:0}}}}
f.sources.evidence.set(`${f.principal.principalId}:${SEED_ACCOUNT}:${seedPolicy.releaseId}`,seedEvidence)

const PROFIT_ACCOUNT='account-d'
if(transitionOnly){
  Object.assign(f.principal,{accountIds:new Set([...f.principal.accountIds,PROFIT_ACCOUNT])})
  const snapshot={...seedSnapshot,accountId:PROFIT_ACCOUNT,accountGroup:'tonghuashun' as const,
    snapshotId:'synthetic-ui-profit-snapshot',sourceSetSha256:hash('synthetic-ui-profit-snapshot')}
  await seedPreviewConfirm(PROFIT_ACCOUNT,'previewFacts','confirmFacts',snapshot)
  await seedPreviewConfirm(PROFIT_ACCOUNT,'previewAssignment','confirmAssignment',{sourceSnapshotId:snapshot.snapshotId,
    allocations:[{sliceId:'profit-managed-eight',holdingId:'holding-1',accountId:PROFIT_ACCOUNT,basketId:'basket-1',strategyKey:SEED_STRATEGY,
      allocatedQuantity:'10',expectedHoldingVersion:1,sourceRef:'synthetic-control'}],reason:SEED_REASON})
  const core={...seedPolicyCore,accountId:PROFIT_ACCOUNT}
  await seedPreviewConfirm(PROFIT_ACCOUNT,'previewPolicy','activatePolicy',{...core,policyHash:hash(core),activatedAt:null,humanReceiptRef:null})
  const confirmed=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)
  const initialEvidence={...structuredClone(seedEvidence),accountId:PROFIT_ACCOUNT,policyHash:hash(core),snapshotHash:hash(confirmed.snapshot)}
  const qualification={...structuredClone(seedQualification),id:'qualification-'+PROFIT_ACCOUNT,allowedAccounts:[PROFIT_ACCOUNT]}
  f.sources.qualifications.set(qualification.id,qualification);initialEvidence.qualificationId=qualification.id
  initialEvidence.risk.snapshotId=snapshot.snapshotId;initialEvidence.engineOutput.inputHash=hash(confirmed.snapshot)
  f.sources.evidence.set(`${f.principal.principalId}:${PROFIT_ACCOUNT}:${core.releaseId}`,initialEvidence)
}
for(const id of f.principal.accountIds)try{await adoptSyntheticLegacySlices(f,id)}catch(error){
  const ctx=await f.repository.read(f.principal.principalId,id),instance=listInstances(ctx,f.principal.principalId,id)[0]
  process.stderr.write('SYNTHETIC_UI_ADOPTION_DIAGNOSTIC:'+JSON.stringify({accountId:id,
    blockers:evaluatePlanning(instanceView(ctx,instance),f.sources,f.service.clock()).blockers})+'\n')
  throw error
}
if(transitionOnly){
  const existing=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),instance=listInstances(existing,f.principal.principalId,PROFIT_ACCOUNT)[0]
  const replacement=await seedCommandV2(PROFIT_ACCOUNT,'previewAssignment',{...existing.assignment!,
    allocations:existing.assignment!.allocations.map(row=>({...row,instanceId:instance.instanceId,allocatedQuantity:'8',managedEffectiveFrom:existing.snapshot!.asOf}))})
  await seedCommandV2(PROFIT_ACCOUNT,'confirmAssignment',{draftId:replacement.draft.id},true)
  f.sources.qualifications.delete('qualification-'+PROFIT_ACCOUNT)
  const partial=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),complete=structuredClone(partial.snapshot!)
  complete.snapshotId='synthetic-ui-profit-complete';complete.sourceSetSha256=hash(complete.snapshotId)
  complete.confirmedInputReceiptRef=null
  const coverage=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionReconciliation',{expectedObligationVersions:[],snapshot:complete,
    events:[],cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:partial.snapshotVersion,
      sourceSetSha256:complete.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-ui-profit-full-facts'},
      originalRows:[],transitionRows:[],externalChanges:[]}})
  await seedCommandV2(PROFIT_ACCOUNT,'confirmTransitionReconciliation',{draftId:coverage.draft.id},true)
  const ctx=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),holding=ctx.snapshot!.holdings[0]
  const evidence=structuredClone(seedEvidence)
  evidence.accountId=PROFIT_ACCOUNT;evidence.snapshotHash=hash(ctx.snapshot);evidence.policyHash=ctx.policy!.policyHash
  evidence.risk.snapshotId=ctx.snapshot!.snapshotId;evidence.engineOutput.inputHash=hash(ctx.snapshot)
  evidence.engineOutput.legs=[{...evidence.engineOutput.legs[0],id:'synthetic-ui-profit-sell',direction:'sell',quantity:'1',amount:'6'}]
  evidence.sourceSha256=hash('synthetic-ui-profit-engine-not-research');f.sources.evidence.set('synthetic-ui-profit-release',evidence)
  const source={sourceRef:'synthetic-ui-profit-rule',sourceSha256:hash('synthetic-ui-profit-rule'),rowId:'profit-row',asOf:seedSnapshot.asOf}
  f.sources.verifiedArtifacts.set(source.sourceRef,source.sourceSha256)
  const rule={...source,ruleId:'ui-profit-rule',reasonType:'profit_release',holdingIds:[holding.holdingId],maximumQuantity:'2',limitPrice:'6',minimumNetProfit:'1'}
  const root={acquisitionNamespace:'synthetic-ui-broker',acquisitionEventId:'synthetic-ui-purchase',componentId:'purchase',
    holdingId:holding.holdingId,assetId:holding.assetId,market:holding.market,currency:holding.currency,
    quantity:'10',costAmount:'40',buyFeeAmount:'0',requiredProfitAmount:'1',source,legacyAliases:[],legAllocations:[],
    parts:[{partId:'profit-one',fromQuantity:'0',toQuantity:'1',costAmount:'4',buyFeeAmount:'0',requiredProfitAmount:'1',
      dividendAmount:'0',dividendBasis:'excluded' as const,ownerScope:{kind:'unmanaged_residual' as const}},
      {partId:'residual-one',fromQuantity:'1',toQuantity:'2',costAmount:'4',buyFeeAmount:'0',requiredProfitAmount:'0',
        dividendAmount:'0',dividendBasis:'excluded' as const,ownerScope:{kind:'unmanaged_residual' as const}},
      {partId:'managed-eight',fromQuantity:'2',toQuantity:'10',costAmount:'32',buyFeeAmount:'0',requiredProfitAmount:'0',
        dividendAmount:'0',dividendBasis:'excluded' as const,ownerScope:{kind:'managed_slice' as const,sliceId:ctx.assignment!.allocations[0].sliceId,roleId:null}}]}
  const claim=lotProfitClaimSchema.parse({schemaVersion:'fams.lot-profit-evidence.v1',kind:'release',principalId:f.principal.principalId,
    accountId:PROFIT_ACCOUNT,holdingId:holding.holdingId,assetId:holding.assetId,market:holding.market,currency:holding.currency,
    snapshotId:ctx.snapshot!.snapshotId,snapshotVersion:ctx.snapshotVersion,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    holdingVersion:holding.version,roleVersion:ctx.roleVersion??0,sliceVersion:ctx.sliceVersion,scope:{kind:'unmanaged_residual'},
    targetId:'synthetic-ui-profit-target',ruleSha256:hash(rule),roots:[root],selectedParts:[{rootKey:lotPhysicalKey(f.principal.principalId,PROFIT_ACCOUNT,root),partId:'profit-one'}],
    disjointLegacyLots:[],execution:{evidenceSha256:hash(evidence),legId:'synthetic-ui-profit-sell',quantity:'1',price:'6',gross:'6',fee:'0',tax:'0'},
    parentEvidenceSha256:null,realizedFill:null,asOf:seedSnapshot.asOf,validUntil:'2026-11-23T00:00:00Z'})
  f.service.sources.factSources=[...(f.service.sources.factSources??[]),{principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,target:null,
    effectiveFrom:'2026-11-21T00:00:00Z',validUntil:Date.parse(claim.validUntil),instruments:[],rolePolicyRefs:[],
    executionRefs:[{ref:'synthetic-ui-profit-evidence',sha256:hash(claim)}],lotProfitClaims:[{ref:'synthetic-ui-profit-evidence',claim}]}]
  const policy={schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:'synthetic-ui-profit',...source,
    effectiveFrom:'2026-11-21T00:00:00Z',validUntil:'2026-11-23T00:00:00Z',scope:[{holdingId:holding.holdingId,roleId:null}],
    targets:[],cashBufferAmount:null,completionTolerance:null,templateRefs:[],releaseRules:[rule],fundingBatches:[],runFundingBindings:[],rules:[]}
  const draft=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
  await seedCommandV2(PROFIT_ACCOUNT,'confirmTransitionPolicy',{draftId:draft.draft.id},true)
}

// The core and swing roles of the performance control are confirmed before the clock moves,
// so the role set becomes effective at the first instant of the series.
if(performanceOnly){
  const roleSet={schemaVersion:'fams.role-allocation.v1',accountId:SEED_ACCOUNT,sourceSnapshotId:seedSnapshot.snapshotId,
    expectedRoleVersion:0,reason:'synthetic role control of the performance series',
    sourceRef:'synthetic-role-source',sourceSha256:hash('synthetic-role-source'),
    rows:[{roleId:'role-core',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'6',role:'core',
        budgetStrategyKey:'permanent_portfolio',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null},
      {roleId:'role-swing',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'4',role:'swing',
        budgetStrategyKey:'permanent_portfolio',managementState:'managed',managedSliceId:'slice-1',policyRef:null,policySha256:null}]}
  const roleDraft:any=await seedCommandV2(SEED_ACCOUNT,'previewRoles',roleSet)
  await seedCommandV2(SEED_ACCOUNT,'confirmRoles',{draftId:roleDraft.draft.id},true)
}
f.setClock(new Date('2026-11-22T11:00:30Z'))
for(const accountId of f.principal.accountIds){
  // The profit control has an eight-share managed slice and no performance packet;
  // the existing ten-share performance fixture belongs only to its original accounts.
  if(accountId===PROFIT_ACCOUNT)continue
  const ctx=await f.repository.read(f.principal.principalId,accountId)
  const slice=ctx.managedSlices![0],asOf='2026-11-22T11:00:30Z'
  const endpoint=(at:string)=>({asOf:at,holdingsValueCny:'60',attributedCashCny:'0',sourceRef:'synthetic-ui-performance',sourceSha256:hash('synthetic-ui-performance')})
  const payload={snapshotId:ctx.snapshot!.snapshotId,asOf,sourceRef:'synthetic-ui-valuation',sourceSha256:hash('synthetic-ui-valuation'),
    rows:[{holdingId:'holding-1',expectedHoldingVersion:1,assetId:'asset-1',market:'CN',currency:'CNY',marketValue:'60',cnyValue:'60',fxSourceRef:null,
      observedAt:asOf,publishedAt:asOf,sourceSha256:hash('synthetic-ui-valuation')}],
    ledger:{ledgerId:`synthetic-ui-ledger-${accountId}`,accountId,snapshotId:ctx.snapshot!.snapshotId,asOf,
      valuationSourceSha256:hash('synthetic-ui-valuation'),sourceRef:'synthetic-ui-performance',sourceSha256:hash('synthetic-ui-performance'),
      cumulative:{realizedPnlCny:null,dividendsCny:'0',feesCny:'0',netExternalFlowsCny:'0'},
      intervals:[{intervalKey:managedIntervalKey(slice,ctx.sliceVersion),from:slice.intervalFrom??slice.managedEffectiveFrom,to:asOf,
        opening:endpoint(slice.intervalFrom??slice.managedEffectiveFrom),closing:endpoint(asOf),allAllocationFlowsIncluded:true,allocationFlows:[],
        realizedPnlCny:null,dividendsCny:'0',feesCny:'0'}]}}
  const cmd=(action:string,payload:unknown,confirmed=false)=>({schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
    expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null})
  const draft:any=await f.service.mutate(f.principal,cmd('previewValuation',payload))
  await f.service.mutate(f.principal,cmd('confirmValuation',{draftId:draft.draft.id},true))
}

// ---------------------------------------------------------------------------------------------
// The confirmed performance series of the seeded account.
//
// The package is a fixed synthetic source with hand computed numbers: the account goes
// 100 -> 110 -> 99 without an external flow, so the account result is PnL -1, TWR -1% and
// drawdown -10%. The core basket carries 60 -> 66 -> 59.4 and the swing basket 40 -> 44 -> 39.6,
// so both contributions add up to the account result without a residual. It is confirmed
// through the real preview and confirmation commands, not written into the database.
if(performanceOnly){
  const T0='2026-11-22T11:00:00.000Z',TM='2026-11-22T11:00:15.000Z',T1='2026-11-22T11:00:30.000Z'
  const seriesSource={sourceRef:'synthetic-series-source',sourceSha256:hash('synthetic-series-source')}
  const itemSource={sourceRef:'synthetic-item-source',sourceSha256:hash('synthetic-item-source')}
  const accountValuation=(id:string,timestamp:string,sequence:number,value:string)=>({id,kind:'post',timestamp,sequence,value,currency:'CNY',...itemSource})
  const basketValuation=(id:string,basketId:string,roleId:string,timestamp:string,sequence:number,value:string)=>
    ({id,basketId,strategyKey:'permanent_portfolio',roleId,roleVersion:1,kind:'post',timestamp,sequence,value,currency:'CNY',...itemSource})
  const packet={
    schemaVersion:'fams.account-performance-series.v1',seriesId:'synthetic-series-account-c',accountId:SEED_ACCOUNT,currency:'CNY',
    sourceSnapshotId:seedSnapshot.snapshotId,sourceRoleVersion:1,expectedSeriesVersion:0,asOf:T1,...seriesSource,
    coverage:{valuations:'complete',externalFlows:'complete',attribution:'complete',evidenceRef:'synthetic-evidence'},
    endpointMapping:{start:{instant:T0,factId:'val-0'},end:{instant:T1,factId:'val-2'}},
    valuations:[accountValuation('val-0',T0,0,'100'),accountValuation('val-1',TM,1,'110'),accountValuation('val-2',T1,2,'99')],
    externalFlows:[],
    basketValuations:[basketValuation('bv-core-0','basket-core','role-core',T0,0,'60'),basketValuation('bv-core-1','basket-core','role-core',TM,1,'66'),
      basketValuation('bv-core-2','basket-core','role-core',T1,2,'59.4'),basketValuation('bv-swing-0','basket-swing','role-swing',T0,0,'40'),
      basketValuation('bv-swing-1','basket-swing','role-swing',TM,1,'44'),basketValuation('bv-swing-2','basket-swing','role-swing',T1,2,'39.6')],
    basketFlows:[],holdings:[],
    attributions:[{id:'attr-core',basketId:'basket-core',strategyKey:'permanent_portfolio',effectiveFrom:T0,effectiveTo:null,share:1,...itemSource},
      {id:'attr-swing',basketId:'basket-swing',strategyKey:'permanent_portfolio',effectiveFrom:T0,effectiveTo:null,share:1,...itemSource}],
    events:[],
    basketBindings:[{basketId:'basket-core',roleId:'role-core',roleVersion:1,holdingId:'holding-1',strategyKey:'permanent_portfolio',
      effectiveFrom:T0,effectiveTo:null,...itemSource},{basketId:'basket-swing',roleId:'role-swing',roleVersion:1,holdingId:'holding-1',
      strategyKey:'permanent_portfolio',effectiveFrom:T0,effectiveTo:null,...itemSource}]}
  const seriesDraft:any=await seedCommandV2(SEED_ACCOUNT,'previewPerformanceSeries',packet)
  await seedCommandV2(SEED_ACCOUNT,'confirmPerformanceSeries',{draftId:seriesDraft.draft.id},true)
  // A second, explicit synthetic source for the browser's version-change control.
  // It is not auto-confirmed, and no GET refreshes or re-signs either source.
  const replacement=structuredClone(packet)
  replacement.seriesId='synthetic-series-account-c-v2'
  replacement.expectedSeriesVersion=1
  replacement.sourceRef='synthetic-series-source-v2'
  replacement.sourceSha256=hash('synthetic-series-source-v2')
  replacement.valuations[2]={...replacement.valuations[2],id:'val-2-v2',value:'98'}
  replacement.endpointMapping.end.factId='val-2-v2'
  replacement.basketValuations[2]={...replacement.basketValuations[2],id:'bv-core-2-v2',value:'58.8'}
  replacement.basketValuations[5]={...replacement.basketValuations[5],id:'bv-swing-2-v2',value:'39.2'}
  mkdirSync('/work/results',{recursive:true})
  writeFileSync('/work/results/performance-series-replacement.json',JSON.stringify({payload:replacement,payloadSha256:hash(replacement)}))
}

// ---------------------------------------------------------------------------------------------
// The synthetic legacy volatility source of the seeded account.
//
// It is registered once, at startup, and it is bound to the confirmed snapshot of that moment:
// when the account takes a new snapshot the source honestly fails instead of being re-signed
// behind the browser. It is not a real hand-over and it grants no real qualification.
if(!performanceOnly){
  const LEGACY_REF='synthetic-legacy-ref'
  const legacyRuleRef='synthetic-legacy-volatility-rule'
  const legacyRuleSha=hash(legacyRuleRef)
  f.sources.verifiedArtifacts.set(legacyRuleRef,legacyRuleSha)
  const legacyContext=await f.repository.read(f.principal.principalId,SEED_ACCOUNT)
  const legacyInstance=listInstances(legacyContext,f.principal.principalId,SEED_ACCOUNT)[0]
  const legacyPayload=legacyManualPlanSchema.parse({
    sourcePlanId:'synthetic-legacy-plan-1',accountId:SEED_ACCOUNT,instanceId:legacyInstance.instanceId,
    roleId:'synthetic-legacy-role-1',holdingId:'holding-1',sourceSnapshotHash:hash(legacyContext.snapshot),
    ruleRef:legacyRuleRef,ruleSha256:legacyRuleSha,asOf:'2026-11-22T11:00:00Z',expiresAt:'2026-11-22T11:10:00Z',
    coreDirective:'pending',
    legs:[{id:'synthetic-legacy-leg-1',instrumentId:'asset-1',holdingId:'holding-1',allocationSliceId:'slice-1',
      direction:'sell',quantity:'2',price:'6',fee:'0',amount:'12',sourceRef:'synthetic-legacy-plan',
      sourceLegId:'synthetic-legacy-source-leg-1',parentOrderId:null,lotRef:null}],
    sourceRef:'synthetic-legacy-plan',sourceSha256:hash('synthetic-legacy-plan')})
  const legacySource={payload:legacyPayload,payloadHash:hash(legacyPayload),ownerRef:'synthetic-legacy-owner',
    allowedAccounts:[SEED_ACCOUNT],allowedInstances:[legacyInstance.instanceId],instrumentIds:['asset-1'],
    sourceSnapshotHash:hash(legacyContext.snapshot),roleVersion:legacyContext.roleVersion??0,ruleRef:legacyRuleRef,
    ruleSha256:legacyRuleSha,asOf:legacyPayload.asOf,expiresAt:legacyPayload.expiresAt,lots:new Map(),parentFills:new Map()}
  Object.assign(f.sources,{legacyManualPlans:new Map([[LEGACY_REF,legacySource]])})
  // The overlay capability belongs to the synthetic qualification of the seeded account only.
  const seededQualification=f.sources.qualifications.get(seedQualification.id)
  if(seededQualification){
    const overlay=`legacy_volatility_overlay:${legacyRuleSha}`
    if(!seededQualification.allowedCapabilities.includes(overlay))
      f.sources.qualifications.set(seedQualification.id,{...seededQualification,
        allowedCapabilities:[...seededQualification.allowedCapabilities,overlay]})
  }
}
if(transitionOnly){
  const diagnostic=<A extends unknown[],T>(method:string,original:(...args:A)=>Promise<T>)=>
    async(...args:A):Promise<T>=>{
      try{return await original(...args)}catch(error){
        mkdirSync('/work/results',{recursive:true})
        appendFileSync('/work/results/ui-read-errors.jsonl',JSON.stringify({method,accountId:args[1],
          error:error instanceof Error?error.stack:String(error)})+'\n')
        throw error
      }
    }
  f.service.getTransition=diagnostic('getTransition',f.service.getTransition.bind(f.service))
  f.service.getContextV2=diagnostic('getContextV2',f.service.getContextV2.bind(f.service))
}
if(setupOnly){
  const before=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)
  const result=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
  if(result.fundingChoices.filter(row=>row.status==='ready').length!==1)
    throw Error('UI_PROFIT_SETUP_NOT_READY:'+JSON.stringify(result.fundingChoices))
  if(hash(before)!==hash(await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)))throw Error('UI_SETUP_READ_MUTATED_CONTEXT')
  const choice=result.fundingChoices.find(row=>row.status==='ready')!
  const preview=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionPlan',{intent:'propose',
    policyId:result.policy!.id,policyVersion:result.policyVersion,expectedPlanHeadVersion:result.planHeadVersion,
    supersedesPlanId:null,selection:[choice.lockedInput]})
  await seedCommandV2(PROFIT_ACCOUNT,'decideTransitionPlan',{draftId:preview.draft.id,decision:'accept_subset',
    selectedStepIds:[choice.lockedInput!.stepId],withdrawals:[],reason:'synthetic setup readback reproducer'},true)
  for(let n=0;n<3;n++){
    const accepted=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
    if(accepted.plans[0]?.steps[0]?.stepId!==choice.lockedInput!.stepId)throw Error('UI_SETUP_PLAN_READBACK_INVALID')
    await f.service.getContextV2(f.principal,PROFIT_ACCOUNT)
  }
  const reads=await Promise.allSettled(Array.from({length:6},(_,n)=>n%2
    ?f.service.getContextV2(f.principal,PROFIT_ACCOUNT):f.service.getTransition(f.principal,PROFIT_ACCOUNT)))
  if(reads.some(row=>row.status==='rejected'))throw Error('UI_SETUP_CONCURRENT_READ_FAILED:'+JSON.stringify(reads.map(row=>
    row.status==='rejected'?String(row.reason):'fulfilled')))
  const rejected=await Promise.allSettled([
    f.repository.transaction(async()=>{throw Error('SYNTHETIC_QUEUE_FAILURE')}),
    f.service.getTransition(f.principal,PROFIT_ACCOUNT)])
  if(rejected[0].status!=='rejected'||rejected[1].status!=='fulfilled')throw Error('UI_SETUP_QUEUE_NOT_RELEASED_AFTER_FAILURE')
  await prepareSyntheticExternalSpend()
  const externalRead=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
  if(externalRead.externalSpendChoices.filter(row=>row.status==='ready').length!==1)
    throw Error('UI_SETUP_EXTERNAL_SPEND_NOT_READY:'+JSON.stringify(externalRead.externalSpendChoices))
  mkdirSync('/work/results',{recursive:true})
  writeFileSync('/work/results/ui-setup.json',JSON.stringify({status:'passed',inputKind:'synthetic_engineering_controls_only',
    accountId:PROFIT_ACCOUNT,readyProfitChoices:1,liveStrategyQualification:false,readOnlyGet:true,
    acceptedPlanReadbacks:3,concurrentReadbacks:6,queueReleasedAfterFailure:true,externalSpendReady:true,httpStarted:false,browserStarted:false}))
  await f.close();process.stdout.write('UI_SETUP_PASSED_NO_BROWSER_NO_FRONTEND_BUILD\n');process.exit(0)
}
if(auditOnly){
  for(let i=0;i<525;i++)await f.client.$executeRawUnsafe(
    'INSERT INTO PlatformAccountAudit(id,principalId,accountId,action,payloadHash,beforeHash,afterHash,confirmationJson,recordedAt) VALUES(?,?,?,?,?,?,?,?,?)',
    randomUUID(),i<25?f.principal.principalId:'synthetic-other-audit-principal',i<25?'account-b':'other-account','previewFacts',
    hash('synthetic-ui-audit-payload'),hash('before'),hash('before'),null,'2026-11-22T11:00:00Z')
}
if(intakeOnly){
  const accountId='synthetic-csv-account'
  const instrumentId='synthetic-csv-asset'
  f.sources.instruments.set(instrumentId,{...f.sources.instruments.get('asset-1')!,instrumentId,symbol:'000001',
    sourceSha256:hash('synthetic-csv-instrument')})
  Object.assign(f.principal,{accountIds:new Set([...f.principal.accountIds,accountId])})
  await seedPreviewConfirm(accountId,'previewFacts','confirmFacts',{
    ...seedSnapshot,accountId,snapshotId:'synthetic-csv-seed',sourceSetSha256:hash('synthetic-csv-seed'),
    holdings:[{...seedSnapshot.holdings[0],assetId:instrumentId,symbol:'000001',costAmount:'12.25'}],
    pendingOrders:[{orderId:'synthetic-order-old',holdingId:'holding-1',direction:'sell',quantity:'1',amount:null,status:'submitted'}],
  } satisfies Snapshot)
}
const app=await createPlatformCandidate({application:f.service,grants:new Map([['synthetic-ui-token',f.principal]]),frontendRoot:'/work/frontend/dist',browserToken:'synthetic-ui-token'})
if(transitionOnly)app.post('/__synthetic/prepare-realized-cost',async request=>{
  if(request.body!==undefined&&JSON.stringify(request.body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')
  const [obligation]=await f.repository.entities<TransitionObligation>(f.principal.principalId,PROFIT_ACCOUNT,'transition-obligation')
  if(!obligation?.lotProfitProof||obligation.events.length)throw Error('SYNTHETIC_PROFIT_PLAN_REQUIRED')
  const now=new Date(Date.parse(obligation.createdAt)+10000),asOf=now.toISOString();f.setClock(now)
  const source={sourceRef:'synthetic-ui-cost-event',sourceSha256:hash('synthetic-ui-cost-event'),rowId:'cost-row',asOf}
  const eventBase={obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:'synthetic-ui-cost-broker',market:obligation.market,
    brokerOrderId:'synthetic-ui-cost-order',recordedAt:asOf,currency:obligation.currency,source}
  const submitted=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'synthetic-ui-cost-submit',quantity:'1',
    occurredAt:new Date(now.getTime()-2000).toISOString()})
  const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'synthetic-ui-cost-fill',brokerExecutionId:'synthetic-ui-cost-execution',
    quantity:'1',gross:'3',fee:'0.5',tax:'0',net:'2.5',occurredAt:new Date(now.getTime()-1000).toISOString(),
    source:{...source,rowId:'cost-fill-row',sourceRef:'synthetic-ui-cost-fill-source',sourceSha256:hash('synthetic-ui-cost-fill-source')}})
  if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
  const ctx=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)
  const draft=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionReconciliation',{snapshot:null,events:[submitted,fill],cashProof:null,
    transferParts:[],transferLinks:[],expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:obligation.version}],
    coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}})
  await seedCommandV2(PROFIT_ACCOUNT,'confirmTransitionReconciliation',{draftId:draft.draft.id},true)
  const parent=obligation.lotProfitProof,claim=lotProfitClaimSchema.parse({...parent.claim,kind:'realized',targetId:fill.eventId,asOf,
    parentEvidenceSha256:parent.sha256,realizedFill:{ownerKind:'transition',ownerId:obligation.id,legId:obligation.releaseLegId,
      eventId:fill.eventId,brokerExecutionId:fill.brokerExecutionId,eventSha256:hash(fill)},
    execution:{evidenceSha256:hash(fill),legId:obligation.releaseLegId,quantity:'1',price:null,gross:'3',fee:'0.5',tax:'0'}})
  const ref='synthetic-ui-realized-cost',root='/work/candidate/ui-realized-cost-source',input=root+'/input'
  mkdirSync(input,{recursive:true,mode:0o700})
  const leaf=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-account-fact-source.v1',principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,
    target:null,effectiveFrom:'2026-11-21T00:00:00Z',effectiveUntil:claim.validUntil,instruments:[],rolePolicyRefs:[],
    executionRefs:[{ref,sha256:hash(claim)}],lotProfitClaims:[{ref,claim}]}))
  const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
  writeFileSync(input+'/facts.json',leaf,{flag:'wx',mode:0o400})
  const declaration=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:f.principal.principalId,
    userEvidenceRef:'synthetic-ui-cost-producer-not-real-account',allowedAccountIds:[PROFIT_ACCOUNT],allowedActions:['record_facts'],
    issuedAt:'2026-11-21T00:00:00Z',validUntil:claim.validUntil,
    inputFiles:[{path:'facts.json',bytes:leaf.length,sha256:sha(leaf),role:'planning_input'}]}))
  writeFileSync(root+'/use.json',declaration,{flag:'wx',mode:0o400})
  const {loadNormalSources}=await import('../../src/platform/account-context/normalSources.js')
  const loaded=loadNormalSources({facts:[{root:input,declarationPath:root+'/use.json',declarationBytes:declaration.length,
    declarationSha256:sha(declaration),expectedPrincipalId:f.principal.principalId,expectedAccountIds:[PROFIT_ACCOUNT],requiredUse:'record_facts'}],syntheticControl:true},now)
  if(loaded.planning.factSources?.length!==1)throw Error('SYNTHETIC_COST_NORMAL_LOADER_REFUSED')
  f.service.sources.factSources=[...(f.service.sources.factSources??[]),...loaded.planning.factSources]
  return {inputKind:'synthetic_engineering_controls_only',normalCostLeafLoader:true,obligationId:obligation.id,eventId:fill.eventId,ref}
})
async function prepareSyntheticExternalSpend(){
  const ctx=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),snapshot=ctx.snapshot!,asOf=f.service.clock().toISOString()
  const fact={reservationId:null,legId:null,brokerExecutionId:'synthetic-ui-included-buy',eventType:'fill',instrumentId:'asset-1',
    direction:'buy',quantity:'1',grossAmount:'0.9',feeAmount:'0.1',occurredAt:snapshot.asOf,
    evidenceRef:'synthetic-ui-external-fill',relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
  const admit=async(stage:string,fields:Record<string,unknown>)=>{
    const root='/work/candidate/ui-external-spend-'+stage+'-source',input=root+'/input'
    const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
    mkdirSync(input,{recursive:true,mode:0o700})
    const leaf=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-account-fact-source.v1',principalId:f.principal.principalId,
      accountId:PROFIT_ACCOUNT,target:null,effectiveFrom:'2026-11-21T00:00:00Z',effectiveUntil:'2026-11-23T00:00:00Z',
      rolePolicyRefs:[],instruments:[...f.sources.instruments.values()].map(({sourceSha256:_source,...row})=>row),...fields}))
    writeFileSync(input+'/facts.json',leaf,{flag:'wx',mode:0o400})
    const declaration=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:f.principal.principalId,
      userEvidenceRef:'synthetic-ui-external-spend-not-real-account',allowedAccountIds:[PROFIT_ACCOUNT],allowedActions:['record_facts'],
      issuedAt:'2026-11-21T00:00:00Z',validUntil:'2026-11-23T00:00:00Z',
      inputFiles:[{path:'facts.json',bytes:leaf.length,sha256:sha(leaf),role:'planning_input'}]}))
    writeFileSync(root+'/use.json',declaration,{flag:'wx',mode:0o400})
    const {loadNormalSources}=await import('../../src/platform/account-context/normalSources.js')
    const loaded=loadNormalSources({facts:[{root:input,declarationPath:root+'/use.json',declarationBytes:declaration.length,
      declarationSha256:sha(declaration),expectedPrincipalId:f.principal.principalId,expectedAccountIds:[PROFIT_ACCOUNT],requiredUse:'record_facts'}],syntheticControl:true},f.service.clock())
    if(loaded.planning.factSources?.length!==1)throw Error('SYNTHETIC_EXTERNAL_SPEND_NORMAL_LOADER_REFUSED')
    f.service.sources.factSources=[...(f.service.sources.factSources??[]),...loaded.planning.factSources]
  }
  await admit('fact',{executionRefs:[{ref:fact.evidenceRef,sha256:hash(fact)}]})
  // This is one already-included synthetic historical fill. Its source references
  // grant no binding, qualification, independent release or investable capacity.
  const originalMode=f.service.sources.normalMode
  f.service.sources.normalMode=true
  try{
    const factDraft=await seedCommandV2(PROFIT_ACCOUNT,'previewExecution',fact)
    await seedCommandV2(PROFIT_ACCOUNT,'confirmExecution',{draftId:factDraft.draft.id},true)
  }finally{f.service.sources.normalMode=originalMode}
  const factId=hash([fact.brokerExecutionId,'fill']),stored=await f.repository.entity(f.principal.principalId,PROFIT_ACCOUNT,'execution-fact',factId)
  if(!stored)throw Error('SYNTHETIC_EXTERNAL_FACT_NOT_SAVED')
  const unusedBatch={principalId:f.principal.principalId,sourceAccountId:PROFIT_ACCOUNT,fundingBatchId:'synthetic-unopened-batch-no-capacity'}
  const origin=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',principalId:f.principal.principalId,
    accountId:PROFIT_ACCOUNT,currency:'CNY',bindingId:'synthetic-unused-binding-no-release',bindingSha256:hash('synthetic-unused-binding-no-release'),
    familyKey:hash('synthetic-unused-family'),batchRef:unusedBatch,independentPurposeId:'synthetic-external-history-only',
    economicOrigin:{namespace:'synthetic-ui-bank',id:'synthetic-original-cash',sourceRef:snapshot.cash.sourceRef,
      sourceSha256:hash('synthetic-original-cash'),rowId:'synthetic-original-cash',firstAvailableAt:snapshot.asOf,initialCapacity:'101'},
    snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,cashMaterialSha256:transitionCashMaterialHash(ctx),
    currentBalance:snapshot.cash.availableAmount,asOf,validUntil:'2026-11-23T00:00:00Z',excludedBatchRefs:[unusedBatch],
    disjointOriginKeys:[],coveredExecutionIds:[factId]})
  const payment={principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,currency:'CNY',executionFactId:factId,storedFactSha256:hash(stored),
    brokerNamespace:'synthetic-ui-external-broker',market:'CN',brokerExecutionId:fact.brokerExecutionId,paidAmount:'1',
    debitedAt:snapshot.cash.asOf,includedSnapshotPin:transferFundingSnapshotPin(ctx)}
  const originRef='synthetic-ui-external-origin',ref='synthetic-ui-external-attribution'
  const claim=externalSpendClaimSchema.parse({schemaVersion:'fams.external-spend-attribution.v1',principalId:f.principal.principalId,
    accountId:PROFIT_ACCOUNT,currency:'CNY',fact:{executionFactId:factId,sourceFactSha256:hash(fact),storedFactSha256:hash(stored),
      brokerNamespace:payment.brokerNamespace,market:'CN',brokerExecutionId:fact.brokerExecutionId,instrumentId:fact.instrumentId,
      occurredAt:fact.occurredAt,grossAmount:fact.grossAmount,feeAmount:fact.feeAmount,paidAmount:'1'},
    debit:{source:{sourceRef:'synthetic-ui-external-payment',sourceSha256:hash(payment),rowId:'synthetic-payment',asOf},payment},
    attribution:{kind:'independent',originSource:{ref:originRef,sha256:hash(origin)},originClaim:origin,allocations:[{fromNet:'0',toNet:'1'}]},
    asOf,validUntil:origin.validUntil})
  const refs=[{ref,sha256:hash(claim)},{ref:originRef,sha256:hash(origin)},
    {ref:claim.debit.source.sourceRef,sha256:hash(payment)},{ref:fact.evidenceRef,sha256:hash(fact)}]
  await admit('claim',{executionRefs:refs,externalSpendClaims:[{ref,claim}],independentFundingSources:[{ref:originRef,claim:origin}]})
  for(const row of refs)f.sources.verifiedArtifacts.set(row.ref,row.sha256)
  if(hash((await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)).snapshot)!==hash(snapshot))throw Error('SYNTHETIC_INCLUDED_BUY_CHANGED_SNAPSHOT')
  return {inputKind:'synthetic_engineering_controls_only',normalLeafLoader:true,ref,paidAmount:'1',investableCapacityGranted:false}
}
if(transitionOnly)app.post('/__synthetic/prepare-external-spend',async request=>{
  if(request.body!==undefined&&JSON.stringify(request.body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')
  return prepareSyntheticExternalSpend()
})
let transferScopeAccounts:string[]|null=null
if(transitionOnly)app.post('/__synthetic/prepare-funding-binding-choice',async request=>{
  if(request.body!==undefined&&JSON.stringify(request.body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')
  const accountId=SEED_ACCOUNT,ctx=await f.repository.read(f.principal.principalId,accountId)
  const instance=listInstances(ctx,f.principal.principalId,accountId)[0]
  // This control exercises binding a current run, not accepting a funded buy.
  // A sell-only source leaves the profit fixture's unknown budget untouched.
  const key=planningEvidenceKey(instanceView(ctx,instance)),evidence=structuredClone(f.sources.evidence.get(key)!)
  evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,direction:'sell',quantity:'1',amount:'6',
    holdingId:'holding-1',allocationSliceId:ctx.managedSlices!.find(slice=>slice.instanceId===instance.instanceId)!.sliceId}))
  evidence.sourceSha256=hash(['synthetic-ui-binding-sell-only-not-new-capital',evidence.engineOutput.legs])
  f.sources.evidence.set(key,evidence)
  const original=(await f.service.getTransition(f.principal,PROFIT_ACCOUNT)).policy!.policy
  const rule={...original.releaseRules[0],ruleId:'synthetic-ui-binding-release',reasonType:'user_selected_release',
    holdingIds:['holding-1'],maximumQuantity:null,limitPrice:null,minimumNetProfit:null}
  const policy={...original,selectedStage:'synthetic-ui-binding-only',scope:[{holdingId:'holding-1',roleId:null}],releaseRules:[rule],
    targets:[],fundingBatches:[{batchLocalId:'synthetic-ui-binding-batch',sourceAccountId:accountId,releaseRuleId:rule.ruleId,
      scope:{kind:'unmanaged_residual',quantity:'1'},purposeId:'synthetic-ui-binding-purpose',existingBatchRef:null}],
    runFundingBindings:[],importedFundingBindings:[],directives:[],revokedDirectiveIds:[],fundingBindingReleases:[],rules:[]}
  const preview=await seedCommandV2(accountId,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
  await seedCommandV2(accountId,'confirmTransitionPolicy',{draftId:preview.draft.id},true)
  const payload={strategyKey:instance.strategyKey}
  const started:any=await f.service.mutate(f.principal,{schemaVersion:'fams.account-command.v2',accountId,instanceId:instance.instanceId,
    expectedInstancePolicyVersion:instance.policyVersion,action:'startRun',payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
    expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,confirmation:null})
  let run:any
  for(let index=0;index<100;index++){
    run=(await f.service.getRunV2(f.principal,accountId,instance.instanceId,started.runId)).run
    if(!['queued','running'].includes(run.status))break
    await new Promise(resolve=>setTimeout(resolve,25))
  }
  if(run.status!=='succeeded')throw Error('SYNTHETIC_BINDING_RUN_REQUIRED:'+JSON.stringify(run.blockers))
  const read=await f.service.getTransition(f.principal,accountId)
  const choice=read.fundingBindingChoices.find(row=>row.kind==='runFundingBindings'&&row.binding.runId===run.id)
  if(!choice)throw Error('SYNTHETIC_BINDING_CHOICE_REQUIRED')
  return {inputKind:'synthetic_engineering_controls_only',accountId,label:choice.label,bindingId:choice.binding.bindingId,
    runId:run.id,policyVersion:read.policyVersion,investmentCapacityGranted:false}
})
if(transitionOnly)app.post('/__synthetic/transfer-read-scope',async request=>{
  const body=request.body as {restricted?:unknown}|undefined
  if(!body||Object.keys(body).length!==1||typeof body.restricted!=='boolean'||!transferScopeAccounts)
    throw Error('SYNTHETIC_TRANSFER_SCOPE_ARGUMENTS_REQUIRED')
  Object.assign(f.principal,{accountIds:new Set(body.restricted?['account-f']:transferScopeAccounts)})
  return {inputKind:'synthetic_engineering_controls_only',restricted:body.restricted}
})
if(transitionOnly)app.post('/__synthetic/prepare-transfer-choice',async request=>{
  if(request.body!==undefined&&JSON.stringify(request.body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')
  const sourceAccount='account-e',targetAccount='account-f',now=f.service.clock().toISOString()
  const validUntil=new Date(f.service.clock().getTime()+600000).toISOString()
  if((await f.repository.read(f.principal.principalId,sourceAccount)).revision)throw Error('SYNTHETIC_TRANSFER_FIXTURE_ALREADY_PREPARED')
  ;(f.principal.accountIds as Set<string>).add(sourceAccount);(f.principal.accountIds as Set<string>).add(targetAccount)
  transferScopeAccounts=[...f.principal.accountIds]
  for(const accountId of [sourceAccount,targetAccount]){
    const snapshot={...structuredClone(seedSnapshot),accountId,snapshotId:'synthetic-transfer-current-'+accountId,
      sourceSetSha256:hash(['synthetic-transfer-current',accountId]),asOf:now,recordedAt:now,
      cash:{...seedSnapshot.cash,asOf:now},holdings:seedSnapshot.holdings.map(row=>({...row,asOf:now}))}
    await seedPreviewConfirm(accountId,'previewFacts','confirmFacts',snapshot)
  }
  const original=(await f.service.getTransition(f.principal,PROFIT_ACCOUNT)).policy!.policy
  const policy={...original,scope:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],importedFundingBindings:[],
    directives:[],revokedDirectiveIds:[],fundingBindingReleases:[],rules:[]}
  const policyPreview=await seedCommandV2(sourceAccount,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
  const accepted=await seedCommandV2(sourceAccount,'confirmTransitionPolicy',{draftId:policyPreview.draft.id},true)
  const preview=await seedCommandV2(sourceAccount,'previewTransitionPlan',{intent:'propose',policyId:accepted.policy.id,policyVersion:1,
    expectedPlanHeadVersion:0,supersedesPlanId:null,selection:[{kind:'transfer_intent',stepId:'synthetic-ui-transfer-one',dependsOnStepIds:[],
      targetAccountId:targetAccount,targetWorkbench:'alipay',amount:'1',currency:'CNY'}]})
  await seedCommandV2(sourceAccount,'decideTransitionPlan',{draftId:preview.draft.id,decision:'accept_subset',
    selectedStepIds:['synthetic-ui-transfer-one'],withdrawals:[],reason:'synthetic original App transfer choice, not a real transfer'},true)
  for(const accountId of [sourceAccount,targetAccount]){
    const ctx=await f.repository.read(f.principal.principalId,accountId),direction=accountId===sourceAccount?'debit':'credit'
    const part=transferPartSchema.parse({transferNamespace:'synthetic-ui-bank',transferRef:'synthetic-ui-transfer-one',partId:direction,
      direction,principalId:f.principal.principalId,accountId,counterpartyAccountId:accountId===sourceAccount?targetAccount:sourceAccount,
      currency:'CNY',gross:'1',fee:'0',net:'1',occurredAt:now,snapshotId:ctx.snapshot!.snapshotId,
      sourceSetSha256:ctx.snapshot!.sourceSetSha256,sourceRef:'synthetic-ui-transfer-'+direction,sourceSha256:hash(['synthetic-ui-bank-row',direction]),
      rowId:direction,asOf:now,includedInBalance:true,withdrawableProofRef:direction==='credit'?'synthetic-ui-transfer-available':null,
      fx:null,supersedesPartId:null,fundingBatchRef:null})
    const refs=[{ref:part.sourceRef,sha256:hash(part)}]
    if(part.withdrawableProofRef){const digest=hash(transitionAvailabilityClaim(part,ctx))
      refs.push({ref:part.withdrawableProofRef,sha256:digest});f.sources.verifiedArtifacts.set(part.withdrawableProofRef,digest)}
    f.service.sources.factSources=[...(f.service.sources.factSources??[]),{principalId:f.principal.principalId,accountId,target:null,
      effectiveFrom:now,validUntil:Date.parse(validUntil),validUntilInstant:validUntil,instruments:[],rolePolicyRefs:[],executionRefs:refs,
      transferPartSources:[part]}]
  }
  return {inputKind:'synthetic_engineering_controls_only',sourceAccount,targetAccount,amount:'1',currency:'CNY',
    currentSnapshotsAlreadyContainTransfer:true,investmentCapacityGranted:false}
})
let firstTransferSource:NonNullable<typeof f.service.sources.factSources>[number]|null=null
if(transitionOnly)app.post('/__synthetic/prepare-first-transfer-choice',async request=>{
  if(request.body!==undefined&&JSON.stringify(request.body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')
  const accountId='account-g',now=f.service.clock().toISOString(),validUntil=new Date(f.service.clock().getTime()+3600000).toISOString()
  ;(f.principal.accountIds as Set<string>).add(accountId)
  if((await f.repository.read(f.principal.principalId,accountId)).snapshot)throw Error('SYNTHETIC_FIRST_SNAPSHOT_ALREADY_EXISTS')
  const input={accountId,sourceKind:'capture_extraction' as const,sourceRef:'synthetic-first-transfer.png',
    sourceSha256:hash('synthetic-first-transfer-not-real-account'),accountGroup:'alipay' as const,currency:'CNY' as const,asOf:now,
    rows:[{section:'cash' as const,sheet:'账户截图提取',rowIndex:1,fields:{availableAmount:'1',frozenAmount:'0',inTransitAmount:'0'}}]}
  const receipt={schemaVersion:'fams.capture-extraction.v1',...input,executionRows:[]}
  const receiptHash=createHash('sha256').update(Buffer.from(JSON.stringify(receipt))).digest('hex')
  const prepared=await f.service.prepareIntake(f.principal,{...input,sourceRef:input.sourceRef+';receipt-sha256='+receiptHash}),snapshot=prepared.snapshotDraft
  const part=transferPartSchema.parse({transferNamespace:'synthetic-ui-first-bank',transferRef:'synthetic-ui-first-transfer',partId:'credit',
    direction:'credit',principalId:f.principal.principalId,accountId,counterpartyAccountId:'account-e',currency:'CNY',gross:'1',fee:'0',net:'1',
    occurredAt:now,snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,sourceRef:'synthetic-ui-first-credit',
    sourceSha256:hash('synthetic-ui-first-bank-row'),rowId:'first-credit',asOf:now,includedInBalance:true,
    withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
  firstTransferSource={principalId:f.principal.principalId,accountId,target:null,effectiveFrom:now,validUntil:Date.parse(validUntil),
    validUntilInstant:validUntil,instruments:[],rolePolicyRefs:[],executionRefs:[{ref:part.sourceRef,sha256:hash(part)}],transferPartSources:[part]}
  f.service.sources.factSources=[...(f.service.sources.factSources??[]),firstTransferSource]
  Object.assign(f.principal,{accountIds:new Set([accountId])})
  return {inputKind:'synthetic_engineering_controls_only',accountId,amount:'1',currency:'CNY',
    receipt,snapshotId:snapshot.snapshotId,
    sourceSetSha256:snapshot.sourceSetSha256,investmentCapacityGranted:false}
})
if(transitionOnly)app.post('/__synthetic/first-transfer-source-expiry',async request=>{
  const body=request.body as {expired?:unknown}|undefined
  if(!firstTransferSource||!body||Object.keys(body).length!==1||typeof body.expired!=='boolean')throw Error('SYNTHETIC_EXPIRY_ARGUMENT_REQUIRED')
  f.service.sources.factSources=(f.service.sources.factSources??[]).map(row=>row.accountId===firstTransferSource!.accountId
    ?body.expired?{...firstTransferSource!,validUntil:f.service.clock().getTime()-1,
      validUntilInstant:new Date(f.service.clock().getTime()-1).toISOString()}:firstTransferSource!:row)
  return {inputKind:'synthetic_engineering_controls_only',expired:body.expired}
})
if(functionalOnly){
  const originalPrincipal={principalId:f.principal.principalId,accountIds:new Set(f.principal.accountIds)}
  const originalClock=f.service.clock().getTime()
  let followupTransferSource:NonNullable<typeof f.service.sources.factSources>[number]|null=null
  let group:Awaited<ReturnType<typeof prepareSyntheticTransitionGroup>>|null=null
  let groupPrincipal:string|null=null
  const noArgs=(body:unknown)=>{if(body!==undefined&&JSON.stringify(body)!=='{}')throw Error('SYNTHETIC_FIXTURE_ARGUMENTS_FORBIDDEN')}
  app.post('/__synthetic/functional-group',async request=>{
    noArgs(request.body);if(group)throw Error('SYNTHETIC_GROUP_ALREADY_PREPARED')
    const q=await makeCandidateFixture('sb-functional-group','10',undefined,true)
    try{
      q.setClock(new Date(originalClock));group=await prepareSyntheticTransitionGroup(q);groupPrincipal=q.principal.principalId
      Object.assign(f.sources,{qualifications:new Map([...f.sources.qualifications,...q.sources.qualifications]),
        evidence:new Map([...f.sources.evidence,...q.sources.evidence]),instruments:new Map([...f.sources.instruments,...q.sources.instruments]),
        registries:new Map([...f.sources.registries,...q.sources.registries]),calendars:new Map([...f.sources.calendars,...q.sources.calendars]),
        verifiedArtifacts:new Map([...f.sources.verifiedArtifacts,...q.sources.verifiedArtifacts])})
      Object.assign(f.principal,{principalId:groupPrincipal,accountIds:new Set(q.principal.accountIds)})
      const value=await f.service.getTransition(f.principal,group.accountId)
      return {inputKind:'synthetic_engineering_controls_only',accountId:group.accountId,principalId:groupPrincipal,
        historySeed:'preconfirmed_synthetic_funding_not_new_execution',runs:group.runs.map((run,index)=>({runId:run.id,
          instanceId:run.instanceId,bindingId:'functional-binding-'+index,strategyKey:run.strategyKey})),
        policyVersion:value.policyVersion,batchRef:group.batchRef}
    }finally{await q.close()}
  })
  app.get('/__synthetic/functional-group-state',async()=>{
    if(!group||f.principal.principalId!==groupPrincipal)throw Error('SYNTHETIC_GROUP_SCOPE_REQUIRED')
    const value=await f.service.getTransition(f.principal,group.accountId)
    const plans=await f.repository.entities(f.principal.principalId,group.accountId,'transition-plan')
    const reservations=await f.repository.entities<any>(f.principal.principalId,group.accountId,'reservation')
    return {inputKind:'synthetic_engineering_controls_only',read:value,planHash:hash(plans),
      reservations:reservations.map(row=>({id:row.id,instanceId:row.instanceId,remainingCash:row.remainingCash,
        filledQuantities:row.filledQuantities,legs:row.legs})),otherAccountHash:hash(await f.repository.read(f.principal.principalId,'account-a'))}
  })
  app.post('/__synthetic/functional-partial-fill',async request=>{
    noArgs(request.body);if(!group||f.principal.principalId!==groupPrincipal)throw Error('SYNTHETIC_GROUP_SCOPE_REQUIRED')
    const account=group.accountId,run=group.runs[0]
    const reservations=await f.repository.entities<any>(f.principal.principalId,account,'reservation'),reservation=reservations.find(row=>row.id===run.id)
    if(!reservation||Object.keys(reservation.filledQuantities).length)throw Error('SYNTHETIC_ACCEPTED_UNFILLED_GROUP_REQUIRED')
    const planHash=hash(await f.repository.entities(f.principal.principalId,account,'transition-plan'))
    const send=async(action:string,payload:unknown,confirmed=false,instanceId?:string)=>{
      const ctx=await f.repository.read(f.principal.principalId,account)
      return f.service.mutate(f.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
        idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
        ...(instanceId?{instanceId,expectedInstancePolicyVersion:ctx.instances?.[instanceId]?.policyVersion??0}:{}),
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
    }
    const leg=reservation.legs[0],fillId='synthetic-functional-actual-fill'
    for(const eventType of ['fill','settled'] as const){
      f.setClock(new Date(f.service.clock().getTime()+1000))
      const draft=await send('previewExecution',{reservationId:run.id,legId:leg.id,brokerExecutionId:eventType==='fill'?fillId:'synthetic-functional-actual-settlement',
        eventType,instrumentId:leg.instrumentId,direction:'buy',quantity:'2',grossAmount:'12',feeAmount:'0',
        occurredAt:f.service.clock().toISOString(),evidenceRef:'synthetic-functional-'+eventType,
        relatedFillId:eventType==='settled'?fillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false},false,run.instanceId)
      await send('confirmExecution',{draftId:draft.draft.id},true,run.instanceId)
    }
    const ctx=await f.repository.read(f.principal.principalId,account),at=f.service.clock().toISOString()
    const valuation=await send('previewValuation',{snapshotId:ctx.snapshot!.snapshotId,asOf:at,
      sourceRef:'synthetic-functional-post-fill-valuation',sourceSha256:hash('synthetic-functional-post-fill-valuation'),
      rows:[{holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
        marketValue:'72',cnyValue:'72',fxSourceRef:null,observedAt:at,publishedAt:at,sourceSha256:hash('synthetic-functional-post-fill-valuation')}]})
    await send('confirmValuation',{draftId:valuation.draft.id},true)
    return {inputKind:'synthetic_engineering_controls_only',planUnchanged:planHash===hash(await f.repository.entities(f.principal.principalId,account,'transition-plan')),
      read:await f.service.getTransition(f.principal,account)}
  })
  app.post('/__synthetic/functional-local-scope',async request=>{
    const body=request.body as {restricted?:unknown}|undefined
    if(!body||Object.keys(body).length!==1||typeof body.restricted!=='boolean')throw Error('SYNTHETIC_SCOPE_ARGUMENT_REQUIRED')
    Object.assign(f.principal,{principalId:originalPrincipal.principalId,accountIds:body.restricted?new Set([PROFIT_ACCOUNT]):new Set(originalPrincipal.accountIds)})
    return {inputKind:'synthetic_engineering_controls_only',accountId:PROFIT_ACCOUNT,restricted:body.restricted}
  })
  app.post('/__synthetic/functional-clock',async request=>{
    const body=request.body as {expired?:unknown}|undefined
    if(!body||Object.keys(body).length!==1||typeof body.expired!=='boolean')throw Error('SYNTHETIC_CLOCK_ARGUMENT_REQUIRED')
    f.setClock(new Date(originalClock+(body.expired?600001:0)))
    return {inputKind:'synthetic_engineering_controls_only',asOf:f.service.clock().toISOString()}
  })
  app.post('/__synthetic/functional-local-obligation',async request=>{
    noArgs(request.body)
    if(f.principal.principalId!==originalPrincipal.principalId||!f.principal.accountIds.has('account-a'))throw Error('SYNTHETIC_LOCAL_FULL_SCOPE_REQUIRED')
    const before=await f.service.getTransition(f.principal,PROFIT_ACCOUNT),ctx=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT)
    const source={sourceRef:'synthetic-functional-local-rule',sourceSha256:hash('synthetic-functional-local-rule'),rowId:'local-rule',asOf:f.service.clock().toISOString()}
    const rule={ruleId:'synthetic-local-rule',reasonType:'user_selected_release',holdingIds:['holding-1'],maximumQuantity:'2',
      limitPrice:null,minimumNetProfit:null,...source}
    const draft=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionPolicy',{expectedModeVersion:before.modeVersion,
      expectedTransitionPolicyVersion:before.policyVersion,policy:{...before.policy!.policy,scope:[{holdingId:'holding-1',roleId:null}],
        releaseRules:[rule],fundingBatches:[],runFundingBindings:[],targets:[{layer:'implementation',budgetKey:'permanent_portfolio',currency:'CNY',
          amount:'10',priority:null,weightPercent:null}],...source}})
    const confirmed=await seedCommandV2(PROFIT_ACCOUNT,'confirmTransitionPolicy',{draftId:draft.draft.id},true)
    const evidence=structuredClone(f.sources.evidence.get('synthetic-ui-profit-release')!)
    evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,id:'synthetic-local-release-two',quantity:'2',amount:'12'}))
    evidence.sourceSha256=hash('synthetic-functional-local-release-two');f.sources.evidence.set('synthetic-functional-local-release-two',evidence)
    const read=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
    const release=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionPlan',{intent:'propose',policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,
      expectedPlanHeadVersion:read.planHeadVersion,supersedesPlanId:read.planHeadId,selection:[{kind:'release',stepId:'local-release-two',holdingId:'holding-1',
        expectedHoldingVersion:ctx.snapshot!.holdings[0].version,scope:{kind:'unmanaged_residual',quantity:'2'},ruleId:rule.ruleId,quantity:'2',
        limitPrice:null,reasonType:'user_selected_release',fundingBatchRef:null}]})
    if(release.steps[0].readiness!=='ready')throw Error('SYNTHETIC_LOCAL_RELEASE_NOT_READY:'+JSON.stringify(release.steps))
    await seedCommandV2(PROFIT_ACCOUNT,'decideTransitionPlan',{draftId:release.draft.id,decision:'accept_subset',selectedStepIds:['local-release-two'],withdrawals:[],reason:'synthetic local obligation'},true)
    const next=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
    const transfer=await seedCommandV2(PROFIT_ACCOUNT,'previewTransitionPlan',{intent:'propose',policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,
      expectedPlanHeadVersion:next.planHeadVersion,supersedesPlanId:next.planHeadId,selection:[{kind:'transfer_intent',stepId:'foreign-intent',
        targetAccountId:'account-a',targetWorkbench:'alipay',currency:'CNY',amount:'1',dependsOnStepIds:[]}]})
    await seedCommandV2(PROFIT_ACCOUNT,'decideTransitionPlan',{draftId:transfer.draft.id,decision:'accept_subset',selectedStepIds:['foreign-intent'],withdrawals:[],reason:'synthetic cross-account head'},true)
    const covered=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),at=f.service.clock().toISOString()
    const part=transferPartSchema.parse({transferNamespace:'synthetic-past-bank',transferRef:'synthetic-past-covered-transfer',partId:'past-debit',
      direction:'debit',principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,counterpartyAccountId:'account-a',currency:'CNY',
      gross:'1',fee:'0',net:'1',occurredAt:at,snapshotId:covered.snapshot!.snapshotId,sourceSetSha256:covered.snapshot!.sourceSetSha256,
      sourceRef:'synthetic-past-covered-transfer',sourceSha256:hash('synthetic-past-covered-transfer'),rowId:'past-debit',asOf:at,
      includedInBalance:true,withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
    const partKey=transitionTransferPartKey(part),cashMaterialSha256=transitionCashMaterialHash(covered)!
    covered.transitionTransferCoverage=[{partKey,snapshotId:covered.snapshot!.snapshotId,sourceSetSha256:covered.snapshot!.sourceSetSha256,
      cashMaterialSha256,included:true,proofKind:'verified_legacy_delta',previousProofSha256:hash(['synthetic-preconfirmed-history',part])}]
    // Preconfirmed synthetic history exercises the redaction index; new local actions still use the original API.
    await f.client.$transaction(async tx=>{
      await f.repository.put(tx,f.principal.principalId,PROFIT_ACCOUNT,'transition-transfer-part',partKey,{id:partKey,part,
        confirmedSnapshotVersion:covered.snapshotVersion,confirmedAt:at,cashMaterialSha256})
      await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
        JSON.stringify(covered),f.principal.principalId,PROFIT_ACCOUNT)
    })
    const secondPart=transferPartSchema.parse({...part,transferNamespace:'synthetic-second-local-bank',transferRef:'synthetic-second-local-transfer',
      partId:'second-local-debit',sourceRef:'synthetic-second-local-transfer',sourceSha256:hash('synthetic-second-local-transfer'),rowId:'second-local-debit',
      occurredAt:covered.snapshot!.cash.asOf})
    f.service.sources.factSources=[...(f.service.sources.factSources??[]),{principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,target:null,
      effectiveFrom:at,validUntil:f.service.clock().getTime()+600000,instruments:[],rolePolicyRefs:[],
      executionRefs:[{ref:secondPart.sourceRef,sha256:hash(secondPart)}],transferPartSources:[secondPart]}]
    f.sources.verifiedArtifacts.set(secondPart.sourceRef,hash(secondPart))
    const selectable=await f.service.getTransition(f.principal,PROFIT_ACCOUNT)
    const choice=selectable.transferChoices.find(row=>row.lockedInput?.transferParts.some(part=>part.sourceRef===secondPart.sourceRef))
    if(choice?.status!=='ready')throw Error('SYNTHETIC_SECOND_LOCAL_TRANSFER_NOT_READY:'+JSON.stringify(selectable.transferChoices))
    return {inputKind:'synthetic_engineering_controls_only',accountId:PROFIT_ACCOUNT,obligationId:next.obligations[0].id,
      historySeed:'preconfirmed_synthetic_transfer_coverage_not_new_transfer',transferCoveragePartKey:partKey,
      secondLocalSelector:hash(['transfer-part-source',secondPart]),
      otherAccountHash:hash(await f.repository.read(f.principal.principalId,'account-a')),snapshot:ctx.snapshot}
  })
  app.post('/__synthetic/functional-next-transfer',async request=>{
    noArgs(request.body)
    const ctx=await f.repository.read(f.principal.principalId,PROFIT_ACCOUNT),now=f.service.clock().toISOString()
    if(followupTransferSource||!f.principal.accountIds.has(PROFIT_ACCOUNT)||!ctx.snapshot
      ||!ctx.transitionTransferCoverage?.length||ctx.snapshot.pendingOrders.length)throw Error('SYNTHETIC_FOLLOWUP_TRANSFER_PRECONDITION')
    const input={accountId:PROFIT_ACCOUNT,sourceKind:'capture_extraction' as const,sourceRef:'synthetic-followup-transfer.png',
      sourceSha256:hash('synthetic-followup-transfer-not-real-account'),accountGroup:'tonghuashun' as const,currency:'CNY' as const,asOf:now,
      rows:[...ctx.snapshot.holdings.map((holding,index)=>({section:'holdings' as const,sheet:'账户截图提取',rowIndex:index+1,
        fields:{holdingId:holding.holdingId,assetId:holding.assetId,symbol:holding.symbol,market:holding.market,currency:holding.currency,
          quantity:holding.quantity,sellableQuantity:holding.sellableQuantity,frozenQuantity:holding.frozenQuantity,costAmount:holding.costAmount}})),
        {section:'cash' as const,sheet:'账户截图提取',rowIndex:100,fields:{availableAmount:'101',frozenAmount:'0',inTransitAmount:'0'}}]}
    const receipt={schemaVersion:'fams.capture-extraction.v1',...input,executionRows:[]}
    const receiptHash=createHash('sha256').update(Buffer.from(JSON.stringify(receipt))).digest('hex')
    const prepared=await f.service.prepareIntake(f.principal,{...input,sourceRef:input.sourceRef+';receipt-sha256='+receiptHash}),snapshot=prepared.snapshotDraft
    const part=transferPartSchema.parse({transferNamespace:'synthetic-followup-bank',transferRef:'synthetic-followup-transfer',partId:'credit',direction:'credit',
      principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,counterpartyAccountId:'account-a',currency:'CNY',gross:'1',fee:'0',net:'1',
      occurredAt:now,asOf:now,snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,includedInBalance:true,
      withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null,
      sourceRef:'synthetic-followup-credit',sourceSha256:hash('synthetic-followup-bank-row'),rowId:'credit'})
    followupTransferSource={principalId:f.principal.principalId,accountId:PROFIT_ACCOUNT,target:null,effectiveFrom:now,
      validUntil:f.service.clock().getTime()+600000,instruments:[],rolePolicyRefs:[],executionRefs:[{ref:part.sourceRef,sha256:hash(part)}],transferPartSources:[part]}
    f.service.sources.factSources=[...(f.service.sources.factSources??[]),followupTransferSource]
    f.sources.verifiedArtifacts.set(part.sourceRef,hash(part))
    return {inputKind:'synthetic_engineering_controls_only',receipt,snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
      selector:hash(['transfer-part-source',part]),investmentCapacityGranted:false}
  })
  app.post('/__synthetic/functional-next-transfer-expiry',async request=>{
    const body=request.body as {expired?:unknown}|undefined
    if(!followupTransferSource||!body||Object.keys(body).length!==1||typeof body.expired!=='boolean')throw Error('SYNTHETIC_EXPIRY_ARGUMENT_REQUIRED')
    const ownSource=followupTransferSource
    f.service.sources.factSources=(f.service.sources.factSources??[]).map(row=>row===ownSource
      ||row.transferPartSources?.some(part=>part.sourceRef==='synthetic-followup-credit')
        ?body.expired?{...ownSource,validUntil:f.service.clock().getTime()-1}:ownSource:row)
    return {inputKind:'synthetic_engineering_controls_only',expired:body.expired}
  })
}
app.get('/health',async()=>{
  await f.client.$queryRawUnsafe('SELECT 1')
  return {status:'ok',database:'ok',scope:'synthetic_disposable_candidate_only'}
})
app.all('/api/*',async(_request,reply)=>reply.code(503).send({code:'LEGACY_SERVICE_NOT_INCLUDED_IN_SB_CANDIDATE'}))
await app.listen({host:'127.0.0.1',port:4173})
let browserExit=1
try{
  const child=spawn('/usr/bin/node',['/repo/scripts/verify-sb-transition-ui.mjs',...(process.argv.includes('--intake-only')?['--intake-only']:process.argv.includes('--cold-only')?['--cold-only']:[]),
    ...(performanceOnly?['--performance-only']:[]),...(process.argv.includes('--transition-only')?['--transition-only']:[]),
    ...(process.argv.includes('--profit-only')?['--profit-only']:[]),...(functionalOnly?['--functional-only']:[]),...(auditOnly?['--audit-only']:[])],{stdio:'inherit'})
  browserExit=await new Promise<number>(resolve=>{child.on('error',()=>resolve(1));child.on('exit',code=>resolve(code??1))})
}finally{
  await app.close();await f.close()
  mkdirSync('/work/results',{recursive:true})
  writeFileSync('/work/results/ui-host-cleanup.json',JSON.stringify({httpClosed:!app.server.listening,databaseDisconnected:true,productionServiceTouched:false,
    seededSyntheticAccount:SEED_ACCOUNT,mode:process.argv.includes('--profit-only')?'transition-planning-ui-profit':process.argv.includes('--transition-only')?'transition-planning-ui':performanceOnly?'ui-performance':'ui',
    legacySource:performanceOnly?null:'synthetic-legacy-ref',confirmedPerformanceSeries:performanceOnly?'synthetic-series-account-c':null,
    realHandOver:false,realQualification:false,automaticSourceRefresh:false,implicitWriteBeforeCommand:false}))
}
process.exitCode=browserExit
