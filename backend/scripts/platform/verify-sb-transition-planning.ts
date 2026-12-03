import assert from 'node:assert/strict'
import { randomUUID,createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { hash, snapshotSchema, units, decimal } from '../../src/platform/account-context/contracts.js'
import type { PlanningSources } from '../../src/platform/account-context/industryEtfAdapter.js'
import { emptyContext, type AccountContext, type SqlClient, type TransactionClient } from '../../src/platform/account-context/repository.js'
import { coordinatedLegIdentity } from '../../src/services/investment-workflow/twoStrategyApplicationService.js'
import { projectAccountTransition, projectTransitionComparison, projectTransitionWorkspaces,restrictAccountTransitionOutput,type TransitionTransferRecord,type TransitionTransferLink,type TransitionObligation,type TransitionDirective,type TransitionPolicyRecord } from '../../src/platform/account-context/accountTransition.js'
import { releaseSelectionSchema, transitionCoverageRowSchema, transitionPlanPreviewSchema,
  transitionPlanDecisionSchema, transitionEventSchema, settlementPartSchema,
  transitionPolicySchema,transferPartSchema, independentFundingClaimSchema,ppFundingBridgeClaimSchema,transitionDirectiveSchema,lotProfitClaimSchema,transferFundingClaimSchema,externalSpendClaimSchema,
  type TransitionEvent, type FundingBatchRef,type LotProfitClaim,type TransferAvailabilityContinuity } from '../../src/platform/account-context/transitionContracts.js'
import { transitionQuantityNodes, transitionNodeKey, projectTransitionConstraints, validateTransitionSellRequests,
  foldTransitionDirectives,transitionDirectionBlockers,type TransitionDirectionCandidate,
  lotPhysicalKey,compileLotCatalog,validateLotProfitClaim,validateSharedLotParts,heldLotParts,reservationLotSource,currentRealizedLotProofs,
  transitionCashLowerBound, fundingFamilyKey,resolveTransitionRunFunding,transitionFundingSeedIdentity,
  projectTransitionBatchFunding,projectConfirmedTransitionFunding,transitionFundingRulesDigest,transitionFundingRuleKeys,
  confirmedTransitionBatchSettlements,transferFundingSnapshotPin,validateTransferFundingOrigin,validateTransferFundingFragments,
  sliceFundingPartIntervals,allocateSourceFundingParts,
  independentFundingOriginKey,projectIndependentFundingCapacity,
  prepareTransitionPpBridges,validateTransitionPpAllocation,type TransitionPpBridgeInput,
  assertTransitionFundingSeedIdentity, foldTransitionObligation, resolveReleaseFundingBatch,
  transitionTransferPartKey,activeTransitionTransferParts,projectTransitionCash,
  transitionCashMaterialHash,transitionCashConsumptionKey,compareTransitionCashInstants,transitionTransferCoverage,transitionTransferCorrectionClaim,transitionAvailabilityClaim,transitionFillKey,transitionSettlementPartsConsistent,transitionReconciliationMaterialHash,
  type QuantityObligation } from '../../src/platform/account-context/transitionPlanning.js'

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1'
  || process.env.DATABASE_URL !== 'file:/work/candidate/test.db') throw Error('ISOLATION_REQUIRED')
const scope = process.argv.includes('--scope') ? process.argv[process.argv.indexOf('--scope') + 1] : 'pure'
if (!['pure','transaction','directive','profit','transfer','functional'].includes(scope)) throw Error('TRANSITION_TEST_SCOPE_NOT_IMPLEMENTED')
const now = '2026-11-29T07:00:00Z', principal = 'synthetic-transition-principal', accountId = 'synthetic-transition-account'
const source = { sourceRef: 'synthetic://transition', sourceSha256: hash('synthetic-transition'), rowId: 'synthetic-row', asOf: now }
function checkCoordinationIdentityReproducer(){
  const original={instanceId:'synthetic-instance',sourceKind:'core' as const,roleId:null,sourceLegId:'leg',parentOrderId:null,lotRef:null,
    sourceRef:'synthetic://plan',sourceSha256:hash('old-source'),leg:{id:'leg',instrumentId:'asset',holdingId:null,allocationSliceId:null,
      direction:'buy' as const,quantity:'1',price:'6',amount:'6',fee:'0',sourceRef:'synthetic://leg'}}
  // A new run ID alone must not re-consume the same confirmed source leg.
  assert.equal(coordinatedLegIdentity({...original}),coordinatedLegIdentity(original))
  assert.notEqual(coordinatedLegIdentity({...original,sourceSha256:hash('new-source-observation')}),coordinatedLegIdentity(original))
}
const snapshot = snapshotSchema.parse({ schemaVersion: 'fams.account-snapshot.v1', snapshotId: 'synthetic-s0',
  principalId: principal, accountId, accountGroup: 'tonghuashun', currency: 'CNY', asOf: now, recordedAt: now,
  sourceSetSha256: hash('synthetic-s0'), holdings: [{ holdingId: 'h', version: 1, assetId: 'asset', symbol: 'TEST',
    market: 'CN', currency: 'CNY', quantity: '10', sellableQuantity: '10', frozenQuantity: '0', costAmount: '120', sourceRef: source.sourceRef, asOf: now }],
  cash: { availableAmount: '100', frozenAmount: '0', inTransitAmount: '20', asOf: now, sourceRef: source.sourceRef },
  pendingOrders: [], confirmedInputReceiptRef: null })
const context = (): AccountContext => ({ ...emptyContext(), revision: 1, snapshotVersion: 1, snapshot: structuredClone(snapshot) })
const checks: Array<{ id: string; status: 'passed' | 'failed'; error?: string }> = []
check('SB-functional-current-target-comparison-sourced-partial-and-unknown',()=>{
  const ctx=context(),at=new Date(now)
  ctx.managedSlices=[];ctx.roleVersion=1
  ctx.factCoverage={snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,holdingsComplete:true,
    ordersComplete:true,sourceRef:source.sourceRef,confirmedAt:now}
  ctx.roleAllocationSet={version:1,effectiveAt:now,contentHash:hash('synthetic-comparison-role'),input:{
    schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:snapshot.snapshotId,expectedRoleVersion:0,
    reason:'synthetic comparison',sourceRef:source.sourceRef,sourceSha256:source.sourceSha256,
    rows:[{roleId:'comparison-core',holdingId:'h',expectedHoldingVersion:1,quantity:'10',role:'core',
      budgetStrategyKey:'industry_etf_rotation_cn',managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null}]}}
  ctx.valuation={snapshotId:snapshot.snapshotId,asOf:now,sourceRef:source.sourceRef,sourceSha256:source.sourceSha256,
    rows:[{holdingId:'h',expectedHoldingVersion:1,assetId:'asset',market:'CN',currency:'CNY',marketValue:'100',cnyValue:'100',
      fxSourceRef:null,sourceSha256:source.sourceSha256,observedAt:now,publishedAt:now}]}
  const input=transitionPolicySchema.parse({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:'synthetic-implementation',
    templateRefs:[],scope:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],targets:[
      {layer:'implementation',budgetKey:'industry_etf_rotation_cn',currency:'CNY',amount:'150',weightPercent:null,priority:null},
      {layer:'terminal',budgetKey:'industry_etf_rotation_cn',currency:'CNY',amount:null,weightPercent:50,priority:null},
      {layer:'terminal',budgetKey:'permanent_portfolio',bucket:'gold',currency:'CNY',amount:'40',weightPercent:null,priority:null}],
    cashBufferAmount:null,completionTolerance:null,rules:[],effectiveFrom:now,validUntil:'2026-12-01T00:00:00Z',...source})
  const record:TransitionPolicyRecord={id:'comparison-policy',version:1,policy:input,payloadSha256:hash(input),confirmedAt:now,fundingBatches:[]}
  const original=hash(ctx),view=projectTransitionComparison(ctx,record,accountId,at)
  assert.equal(view.rows[0].currentAmount,'100');assert.equal(view.rows[0].differenceAmount,'50')
  assert.equal(view.rows[0].direction,'increase');assert.equal(view.rows[0].status,'comparable')
  assert.equal(view.rows[1].targetAmount,'110');assert.equal(view.rows[1].differenceAmount,'10')
  assert.equal(view.rows[2].currentAmount,null);assert(view.rows[2].blockers.includes('BUCKET_LOOKTHROUGH_REQUIRED'))
  assert.equal(view.rows[0].source.valuationSha256,hash(ctx.valuation));assert.equal(hash(ctx),original)
  const changed=structuredClone(ctx)
  changed.snapshotVersion=2;changed.snapshot!.snapshotId='synthetic-reconciled-partial';changed.snapshot!.holdings[0].quantity='6'
  changed.snapshot!.holdings[0].sellableQuantity='6';changed.snapshot!.holdings[0].costAmount=null
  changed.snapshot!.cash.availableAmount='140';changed.factCoverage!.snapshotId=changed.snapshot!.snapshotId
  changed.roleAllocationSet!.input.rows[0].quantity='6';changed.roleAllocationSet!.input.sourceSnapshotId=changed.snapshot!.snapshotId
  changed.valuation!.snapshotId=changed.snapshot!.snapshotId;changed.valuation!.rows[0].marketValue='60';changed.valuation!.rows[0].cnyValue='60'
  const after=projectTransitionComparison(changed,record,accountId,at)
  assert.equal(after.rows[0].currentAmount,'60');assert.equal(after.rows[0].differenceAmount,'90')
  assert.equal(after.snapshotVersion,2);assert.equal(hash(ctx),original,'a successor read never rewrites prior account facts')
  const foreign=structuredClone(ctx)
  foreign.snapshot!.holdings[0].currency='HKD';foreign.valuation!.rows[0].currency='HKD';foreign.valuation!.rows[0].cnyValue=null
  const missing=projectTransitionComparison(foreign,record,accountId,at)
  assert.equal(missing.rows[0].differenceAmount,null);assert(missing.rows[0].blockers.includes('ACCOUNT_HOLDING_FX_REQUIRED'))
  assert.equal(missing.rows[0].knownCurrentAmount,'0','known partial amount must not masquerade as a complete zero')
  const noFacts=projectTransitionComparison(emptyContext(),record,accountId,at)
  assert.equal(noFacts.rows[0].currentAmount,null);assert(noFacts.rows[0].blockers.includes('ACCOUNT_INPUT_REQUIRED'))
  const stale=structuredClone(ctx)
  stale.snapshot!.holdings[0].asOf='2026-11-27T07:00:00Z'
  const staleView=projectTransitionComparison(stale,record,accountId,at)
  assert.equal(staleView.rows[0].differenceAmount,null)
  assert.equal(staleView.rows[0].knownCurrentAmount,'100')
  assert(staleView.rows[0].blockers.includes('ACCOUNT_HOLDING_VALUE_STALE'))
  stale.snapshot!.holdings.push({...structuredClone(ctx.snapshot!.holdings[0]),holdingId:'fresh-holding',assetId:'fresh-asset'})
  stale.valuation!.rows.push({...structuredClone(ctx.valuation!.rows[0]),holdingId:'fresh-holding',assetId:'fresh-asset'})
  stale.roleAllocationSet!.input.rows.push({...structuredClone(ctx.roleAllocationSet!.input.rows[0]),
    roleId:'fresh-core',holdingId:'fresh-holding',budgetStrategyKey:'permanent_portfolio'})
  const mixedRecord={...record,policy:{...record.policy,targets:[record.policy.targets[0],
    {layer:'implementation' as const,budgetKey:'permanent_portfolio' as const,currency:'CNY' as const,amount:'50',weightPercent:null,priority:null}]}}
  const mixed=projectTransitionComparison(stale,mixedRecord,accountId,at)
  assert.equal(mixed.rows[0].differenceAmount,null)
  assert.equal(mixed.rows[1].currentAmount,'100');assert.equal(mixed.rows[1].differenceAmount,'50')
  stale.snapshot!.holdings[0].asOf=now
  assert.equal(projectTransitionComparison(stale,mixedRecord,accountId,at).rows[0].differenceAmount,'50')
  const lookthrough=structuredClone(ctx)
  lookthrough.roleAllocationSet!.input.rows[0].budgetStrategyKey='permanent_portfolio'
  const pp={scope:{principalId:principal,accountId,snapshotHash:hash(lookthrough.snapshot)},snapshotId:snapshot.snapshotId,asOf:now,
    validityUntil:Date.parse('2026-12-01T00:00:00Z'),valuationSha256:lookthrough.valuation!.sourceSha256,stageInputSha256:hash('synthetic-trusted-pp-stage'),
    rows:[{holdingId:'h',instrumentId:'asset',version:1,quantity:'10',basketQuantity:'10',sourceSha256:source.sourceSha256,
      amounts:{cash:'0',gold:'100',bond:'0',equity:'0'}}]} as unknown as import('../../src/platform/account-context/ppStageEvidence.js').VerifiedPpStage
  const bucket=projectTransitionComparison(lookthrough,record,accountId,at,[pp]).rows[2]
  assert.equal(bucket.currentAmount,'100');assert.equal(bucket.differenceAmount,'60');assert.equal(bucket.direction,'reduce')
  assert(bucket.source.lookthroughSha256)
  const equivalent=structuredClone(lookthrough)
  equivalent.snapshot!.asOf='2026-11-29T15:00:00+08:00'
  const sameCut={...pp,scope:{...pp.scope,snapshotHash:hash(equivalent.snapshot)},asOf:'2026-11-29T07:00:00.000000Z'}
  assert.equal(projectTransitionComparison(equivalent,record,accountId,at,[sameCut]).rows[2].currentAmount,'100')
  for(const changedAt of ['2026-11-29T07:00:00.000001Z','2026-11-29T07:00:01Z'])
    assert.equal(projectTransitionComparison(equivalent,record,accountId,at,[{...sameCut,asOf:changedAt}]).rows[2].currentAmount,null)
  for(const changed of [{valuationSha256:hash('wrong')},{scope:{...pp.scope,snapshotHash:hash('other-snapshot')}},{validityUntil:at.getTime()}]){
    const invalid=projectTransitionComparison(lookthrough,record,accountId,at,[{...pp,...changed}]).rows[2]
    assert.equal(invalid.currentAmount,null);assert(invalid.blockers.includes('BUCKET_LOOKTHROUGH_REQUIRED'))
  }
})
check('SB-functional-restricted-counterparty-keeps-independent-local-work',()=>{
  const localObligation={id:'local-obligation',accountId,holdingId:'h',version:1,acceptedQuantity:'2',
    events:[],progress:{unsubmittedQuantity:'2',filledQuantity:'0',blockers:[],closed:false}}
  const localDraft={id:'local-withdrawal',kind:'previewTransitionPlan',payload:{intent:'withdraw_unsubmitted',
    withdrawals:[{obligationId:'local-obligation',expectedVersion:1,quantity:'1'}],reason:'synthetic'},payloadHash:hash('local-withdrawal')}
  const input={accountId,principalId:principal,current:snapshot,policy:{id:'policy',policy:{scope:[],
    importedFundingBindings:[{sourceAccountId:'private-counterparty'}]}},obligations:[localObligation,
    {...localObligation,id:'foreign-dependent',fundingBatchRef:{sourceAccountId:'private-counterparty'}}],
    fundingChoices:[{id:'local-proof',lockedInput:{holdingId:'h'}},{id:'private-proof',sourceAccountId:'private-counterparty'}],
    draft:localDraft,requiredConfirmation:{draftId:localDraft.id,payloadHash:localDraft.payloadHash},
    context:{...context(),factCoverage:{snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
      holdingsComplete:true,ordersComplete:true,sourceRef:source.sourceRef,confirmedAt:now}}}
  const result=restrictAccountTransitionOutput(input,new Set([accountId])) as any
  assert.equal(result.redaction.canonicalPayloadAvailable,false)
  assert.deepEqual(result.obligations,[localObligation])
  assert.deepEqual(result.fundingChoices,[input.fundingChoices[0]])
  assert.deepEqual(result.draft,localDraft);assert.deepEqual(result.requiredConfirmation,input.requiredConfirmation)
  assert.deepEqual(result.current.holdings,snapshot.holdings)
  assert.deepEqual(result.context.factCoverage,input.context.factCoverage)
  assert(!JSON.stringify(result).includes('private-counterparty'))
  const unsafe=restrictAccountTransitionOutput({...input,draft:{...localDraft,payload:{intent:'propose',selection:[{targetAccountId:'private-counterparty'}]}}},new Set([accountId])) as any
  assert.equal(unsafe.requiredConfirmation,null)
  assert(!JSON.stringify(unsafe).includes('private-counterparty'))
  const payload={snapshot:null,events:[{obligationId:'local-obligation',event:{eventId:'local-submit'}}],
    transferParts:[],transferLinks:[],transferPartSelections:[],coverage:{originalRows:[],transitionRows:[]}}
  const reconciliation={id:'local-reconcile',kind:'previewTransitionReconciliation',payload,payloadHash:hash(payload)}
  const scoped=restrictAccountTransitionOutput({...input,draft:reconciliation,
    requiredConfirmation:{draftId:reconciliation.id,payloadHash:reconciliation.payloadHash},
    redaction:{canonicalPayloadAvailable:false},context:{...input.context,transitionTransferCoverage:[{linkId:'private-link'}]}},new Set([accountId])) as any
  assert.deepEqual(scoped.draft,reconciliation);assert.equal(scoped.requiredConfirmation.draftId,reconciliation.id)
  assert(!JSON.stringify(scoped).includes('private-link'))
  const cross=restrictAccountTransitionOutput({...input,draft:{...reconciliation,payload:{...payload,transferPartSelections:['private-part']}}},new Set([accountId])) as any
  assert.equal(cross.requiredConfirmation,null)
  const opaque={...reconciliation,payload:{...payload,transferPartSelections:[hash('verified-own-selector')]}}
  const side=restrictAccountTransitionOutput({...input,draft:opaque,requiredConfirmation:{draftId:opaque.id,payloadHash:opaque.payloadHash}},new Set([accountId])) as any
  assert.deepEqual(side.draft,opaque);assert.equal(side.requiredConfirmation.draftId,opaque.id)
})
function lotProfitFixture():LotProfitClaim{
  const claim:LotProfitClaim={schemaVersion:'fams.lot-profit-evidence.v1',kind:'release',principalId:principal,accountId,
    holdingId:'h',assetId:'asset',market:'CN',currency:'CNY',snapshotId:snapshot.snapshotId,snapshotVersion:1,
    sourceSetSha256:snapshot.sourceSetSha256,holdingVersion:1,roleVersion:0,sliceVersion:0,
    scope:{kind:'unmanaged_residual'},targetId:'profit-step',ruleSha256:hash('profit-rule'),
    roots:[{acquisitionNamespace:'synthetic-broker',acquisitionEventId:'purchase-1',componentId:'purchase-component-1',
      holdingId:'h',assetId:'asset',market:'CN',currency:'CNY',quantity:'10',costAmount:'120',buyFeeAmount:'2',requiredProfitAmount:'1',source,
      parts:[{partId:'a',fromQuantity:'0',toQuantity:'2',costAmount:'20',buyFeeAmount:'1',requiredProfitAmount:'1',dividendAmount:'0',dividendBasis:'excluded',ownerScope:{kind:'unmanaged_residual'}},
        {partId:'b',fromQuantity:'2',toQuantity:'10',costAmount:'100',buyFeeAmount:'1',requiredProfitAmount:'0',dividendAmount:'0',dividendBasis:'excluded',ownerScope:{kind:'unmanaged_residual'}}],
      legacyAliases:[{lotRef:'legacy-lot',sourceRef:'synthetic://legacy-cost',sourceSha256:hash('legacy-cost')}],
      legAllocations:[{sourceRef:'synthetic://legacy-plan',sourceSha256:hash('legacy-plan'),sourceLegId:'legacy-sell',partIds:['a']}]}],
    selectedParts:[],disjointLegacyLots:[],execution:{evidenceSha256:hash('profit-quote'),legId:'profit-leg',quantity:'2',price:'12',gross:'24',fee:'1',tax:'0'},
    parentEvidenceSha256:null,realizedFill:null,asOf:now,validUntil:'2026-12-01T00:00:00Z'}
  claim.selectedParts=[{rootKey:lotPhysicalKey(principal,accountId,claim.roots[0]),partId:'a'}]
  return lotProfitClaimSchema.parse(claim)
}
const profitRequest=()=>({kind:'release' as const,targetId:'profit-step',holdingId:'h',scope:{kind:'unmanaged_residual' as const},
  quantity:'2',ruleSha256:hash('profit-rule'),minimumNetProfit:'1',evidenceSha256:hash('profit-quote'),legId:'profit-leg',price:'12',gross:'24',fee:'1'})
check('SB-09-lot-strict-purpose-source-shape',()=>{
  const claim=lotProfitFixture()
  assert(lotProfitClaimSchema.safeParse(claim).success)
  assert(!lotProfitClaimSchema.safeParse({...claim,approved:true}).success)
  assert(!lotProfitClaimSchema.safeParse({...claim,kind:'realized'}).success)
  assert(!lotProfitClaimSchema.safeParse({...claim,selectedParts:[...claim.selectedParts,...claim.selectedParts]}).success)
  assert(!lotProfitClaimSchema.safeParse({...claim,validUntil:now}).success)
})
check('SB-09-lot-source-cost-profit-one-cent-and-unknown-not-zero',()=>{
  const claim=lotProfitFixture(),request=profitRequest()
  const value=validateLotProfitClaim(context(),claim,request,now)
  assert.equal(value.netProfit,'2');assert.equal(value.costAmount,'20');assert.equal(value.buyFeeAmount,'1')
  assert.throws(()=>validateLotProfitClaim(context(),claim,{...request,minimumNetProfit:'2.01'},now),/LOT_PROFIT_THRESHOLD_NOT_MET/)
  assert.throws(()=>validateLotProfitClaim(context(),{...claim,execution:{...claim.execution,tax:null}},request,now),/LOT_PROFIT_TAX_REQUIRED/)
  assert.throws(()=>validateLotProfitClaim(context(),{...claim,execution:{...claim.execution,fee:null}},request,now),/LOT_PROFIT_EXECUTION_MISMATCH/)
  assert.throws(()=>validateLotProfitClaim(context(),claim,{...request,price:null},now),/LOT_PROFIT_PRICE_FLOOR_REQUIRED/)
  assert.throws(()=>validateLotProfitClaim(context(),claim,{...request,minimumNetProfit:null},now),/LOT_PROFIT_THRESHOLD_REQUIRED/)
})
check('SB-09-lot-full-partition-cost-fees-and-dividend-conserve',()=>{
  const claim=lotProfitFixture(),root=claim.roots[0]
  assert.equal(compileLotCatalog(principal,accountId,[root]).parts.size,2)
  assert.throws(()=>compileLotCatalog(principal,accountId,[{...root,parts:[{...root.parts[0],toQuantity:'3'},root.parts[1]]}]),/LOT_PARTITION_INVALID/)
  assert.throws(()=>compileLotCatalog(principal,accountId,[{...root,costAmount:'119'}]),/LOT_COST_CONSERVATION_FAILED/)
  assert.throws(()=>compileLotCatalog(principal,accountId,[{...root,parts:[{...root.parts[0],dividendAmount:'1'},root.parts[1]]}]),/LOT_DIVIDEND_DOUBLE_COUNT/)
  const dividend={...claim,roots:[{...root,parts:[{...root.parts[0],dividendAmount:'1',dividendBasis:'additional' as const},root.parts[1]]}]}
  assert.equal(validateLotProfitClaim(context(),dividend,{...profitRequest(),minimumNetProfit:'3'},now).netProfit,'3')
})
check('SB-09-lot-scope-snapshot-time-and-execution-pins',()=>{
  const claim=lotProfitFixture(),request=profitRequest()
  for(const changed of [{snapshotVersion:2},{roleVersion:1},{targetId:'another-step'},{kind:'directive' as const},
    {sourceSetSha256:hash('other-snapshot')},{execution:{...claim.execution,evidenceSha256:hash('other-quote')}}])
    assert.throws(()=>validateLotProfitClaim(context(),{...claim,...changed},request,now),/LOT_PROFIT_SCOPE_MISMATCH|LOT_PROFIT_EXECUTION_MISMATCH/)
  assert.throws(()=>validateLotProfitClaim(context(),{...claim,validUntil:now},request,now),/LOT_PROFIT_SOURCE_EXPIRED/)
  assert.throws(()=>validateLotProfitClaim(context(),{...claim,roots:[{...claim.roots[0],parts:claim.roots[0].parts.map(part=>({...part,
    ownerScope:{kind:'managed_slice' as const,sliceId:'formal',roleId:null}}))}]},request,now),/LOT_PROFIT_SCOPE_MISMATCH/)
})
check('SB-09-lot-shared-old-new-owner-and-repack-never-refund-cost',()=>{
  const claim=lotProfitFixture(),root=claim.roots[0],a=claim.selectedParts,b=[{rootKey:a[0].rootKey,partId:'b'}]
  const used={ownerId:'old-reservation',proof:claim,parts:a}
  assert.equal(validateSharedLotParts(principal,accountId,[used,used]).consumedOrCommittedPartCount,1)
  assert.equal(validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:claim,parts:b}]).consumedOrCommittedPartCount,2)
  assert.throws(()=>validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:claim,parts:a}]),/LOT_PART_ALREADY_COMMITTED/)
  const repack={...claim,roots:[{...root,source:{...source,sourceRef:'another-report',sourceSha256:hash('another-report')}}]}
  assert.equal(lotPhysicalKey(principal,accountId,repack.roots[0]),a[0].rootKey)
  assert.throws(()=>validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:repack,parts:a}]),/LOT_PART_ALREADY_COMMITTED/)
  const changedCost={...claim,roots:[{...root,costAmount:'121',parts:[{...root.parts[0],costAmount:'21'},root.parts[1]]}]}
  assert.throws(()=>validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:changedCost,parts:b}]),/LOT_COST_IDENTITY_CHANGED/)
  const alias={...claim,roots:[{...root,acquisitionEventId:'renamed-acquisition'}]}
  assert.throws(()=>validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:alias,parts:[]}]),/LOT_LEGACY_ALIAS_CONFLICT|LOT_PURCHASE_ALIAS_CONFLICT/)
  const noLegacyAlias={...alias,roots:alias.roots.map(row=>({...row,legacyAliases:[]}))}
  assert.throws(()=>validateSharedLotParts(principal,accountId,[used,{ownerId:'new-obligation',proof:noLegacyAlias,parts:[]}]),/LOT_PURCHASE_ALIAS_CONFLICT/)
})
check('SB-09-lot-partial-fill-cancel-needs-exact-realized-cost-before-reuse',()=>{
  const claim=lotProfitFixture(),all=[...claim.selectedParts,{rootKey:claim.selectedParts[0].rootKey,partId:'b'}]
  assert.deepEqual(heldLotParts(claim,all,'0','0'),[])
  assert.deepEqual(heldLotParts(claim,all,'2','0'),all,'partial fill is never refunded by cancellation alone')
  assert.deepEqual(heldLotParts(claim,all,'2','0',[{eventId:'fill',quantity:'2',parts:claim.selectedParts}]),claim.selectedParts)
  assert.deepEqual(heldLotParts(claim,all,'2','8',[{eventId:'fill',quantity:'2',parts:claim.selectedParts}]),all)
  assert.throws(()=>heldLotParts(claim,all,'4','0',[{eventId:'fill-a',quantity:'2',parts:claim.selectedParts},
    {eventId:'fill-b',quantity:'2',parts:claim.selectedParts}]),/LOT_REALIZED_PART_CONFLICT/)
  assert.throws(()=>heldLotParts(claim,all,'0','0',[{eventId:'fake-fill',quantity:'2',parts:claim.selectedParts}]),/LOT_REALIZED_QUANTITY_CONFLICT/)
})
check('SB-09-lot-original-reservation-cost-source-survives-fill-cancel-and-state-refresh',()=>{
  const reservation={id:'old-reservation',runId:'original-run',status:'active' as const,remainingCash:'0',submittedLegs:[],expiresAt:null,
    legs:[{id:'sell',instrumentId:'asset',holdingId:'h',allocationSliceId:'formal',direction:'sell' as const,
      quantity:'2',price:'12',amount:'24',fee:'0',sourceRef:'original-source'}],filledQuantities:{},settledQuantities:{},cancelledLegs:[],
    appliedFillIds:[],remainingCashByLeg:{sell:'0'},createdAt:now}
  const source=reservationLotSource(reservation,'sell')
  assert.deepEqual(reservationLotSource({...reservation,status:'settled',filledQuantities:{sell:'1'},cancelledLegs:['sell']},'sell'),source)
  assert.notEqual(reservationLotSource({...reservation,legs:[{...reservation.legs[0],quantity:'3'}]},'sell').sourceSha256,source.sourceSha256)
})
check('SB-09-lot-unknown-fees-enrich-once-with-immutable-proof-history',()=>{
  const seed=lotProfitFixture(),claim=lotProfitClaimSchema.parse({...seed,kind:'realized',targetId:'actual-fill',
    parentEvidenceSha256:hash('accepted-release'),execution:{...seed.execution,price:null,fee:null,tax:null},
    realizedFill:{ownerKind:'transition',ownerId:'original-obligation',legId:seed.execution.legId,eventId:'actual-fill',
      brokerExecutionId:'broker-fill',eventSha256:seed.execution.evidenceSha256}})
  const old={ref:'unknown-cost',sha256:hash(claim),claim,parts:claim.selectedParts}
  const known=lotProfitClaimSchema.parse({...claim,execution:{...claim.execution,fee:'0.5',tax:'0'},
    settlementEvidence:{eventId:'actual-settlement',sha256:hash('actual-settlement')},supersedesRealizedSha256:old.sha256})
  const next={ref:'known-cost',sha256:hash(known),claim:known,parts:known.selectedParts,netProfit:'2.5'}
  assert.deepEqual(currentRealizedLotProofs([old,next]),[next])
  assert.equal(old.claim.execution.fee,null)
  assert.throws(()=>currentRealizedLotProofs([next]),/LOT_REALIZED_PREDECESSOR_REQUIRED/)
  const wrong={...known,supersedesRealizedSha256:hash('wrong-predecessor')}
  assert.throws(()=>currentRealizedLotProofs([old,{...next,claim:wrong,sha256:hash(wrong)}]),/LOT_REALIZED_ENRICHMENT_CONFLICT/)
  const changed={...known,supersedesRealizedSha256:next.sha256,execution:{...known.execution,fee:'1'}}
  assert.throws(()=>currentRealizedLotProofs([old,next,{...next,claim:changed,sha256:hash(changed),netProfit:'2'}]),/LOT_REALIZED_ENRICHMENT_CONFLICT/)
  const changedParts={...known,selectedParts:[{...known.selectedParts[0],partId:'b'}]}
  assert.throws(()=>currentRealizedLotProofs([old,{...next,claim:changedParts,sha256:hash(changedParts),parts:changedParts.selectedParts}]),/LOT_REALIZED_ENRICHMENT_CONFLICT/)
  assert(!lotProfitClaimSchema.safeParse({...seed,settlementEvidence:known.settlementEvidence}).success)
  assert(!lotProfitClaimSchema.safeParse({...known,realizedFill:{...known.realizedFill!,ownerKind:'reservation'}}).success)
})
function directiveFixture():TransitionDirective{
  return {...transitionDirectiveSchema.parse({directiveId:'directive',holdingId:'h',scope:{kind:'unmanaged_residual'},effect:'exit',
    reasonType:'documented_risk_exit',ruleRef:'risk-rule',ruleSha256:hash('risk-rule'),...source,
    effectiveFrom:now,validUntil:'2026-12-01T00:00:00Z',releaseCondition:'explicit revocation or expiry'}),
    principalId:principal,accountId,policyId:'policy',policyVersion:1,security:{assetId:'asset',market:'CN',currency:'CNY'}}
}
check('SB-09-directive-strict-shape-and-immutable-explicit-revocation',()=>{
  const directive=directiveFixture(),{principalId:_principal,accountId:_account,policyId:_policy,policyVersion:_version,security:_security,...input}=directive
  assert(transitionDirectiveSchema.safeParse(input).success)
  assert(!transitionDirectiveSchema.safeParse({...input,approved:true}).success)
  assert(!transitionDirectiveSchema.safeParse({...input,validUntil:now}).success)
  const policy=transitionPolicySchema.parse({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,scope:[],
    templateRefs:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],targets:[],rules:[],cashBufferAmount:null,
    completionTolerance:null,effectiveFrom:now,validUntil:'2026-12-01T00:00:00Z',...source})
  const first:TransitionPolicyRecord={id:'policy',version:1,policy,payloadSha256:hash(policy),confirmedAt:now,fundingBatches:[],directives:[directive]}
  const omitted={...first,id:'next',version:2,directives:[]}
  assert.equal(foldTransitionDirectives([omitted,first]).active.length,1)
  const revoked={...omitted,revokedDirectiveIds:['directive']}
  assert.equal(foldTransitionDirectives([first,revoked]).active.length,0)
  assert.throws(()=>foldTransitionDirectives([first,{...revoked,id:'unknown',revokedDirectiveIds:['unknown']}]),/TRANSITION_DIRECTIVE_NOT_FOUND/)
  assert.throws(()=>foldTransitionDirectives([first,{...omitted,directives:[{...directive,effect:'suspend'}]}]),/TRANSITION_DIRECTIVE_IDENTITY_CONFLICT/)
  assert.throws(()=>foldTransitionDirectives([first,revoked,{...omitted,id:'revive',version:3,directives:[directive]}]),/TRANSITION_DIRECTIVE_IDENTITY_CONFLICT/)
})
check('SB-09-directive-same-security-scopes-and-parent-identity-not-null-role-bypass',()=>{
  const ctx=context(),directive=directiveFixture()
  ctx.managedSlices=[{sliceId:'formal',holdingId:'h',accountId,basketId:'basket',instanceId:'instance',strategyKey:'industry_etf_rotation_cn',
    allocatedQuantity:'6',expectedHoldingVersion:1,sourceRef:source.sourceRef,managedEffectiveFrom:now}]
  const row={holdingId:'h',expectedHoldingVersion:1,role:'swing' as const,budgetStrategyKey:null,managementState:'transition' as const,policyRef:null,policySha256:null,managedSliceId:null}
  ctx.roleAllocationSet={input:{schemaVersion:'fams.role-allocation.v1',accountId,sourceSnapshotId:snapshot.snapshotId,expectedRoleVersion:0,
    reason:'synthetic roles',sourceRef:source.sourceRef,sourceSha256:source.sourceSha256,
    rows:[{...row,roleId:'swing',quantity:'2'},{...row,roleId:'other',quantity:'1'},
      {...row,roleId:'formal-role',quantity:'4',managedSliceId:'formal',managementState:'managed'}]},version:1,effectiveAt:now,contentHash:hash('roles')}
  const candidate:TransitionDirectionCandidate={legId:'buy',instrumentId:'asset',market:'CN',currency:'CNY',holdingId:'h',
    roleId:null,sliceId:null,parentHoldingId:null,parentRoleId:null,parentExpected:false,parentResidual:false,independentPurposeProven:false}
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],candidate),['TRANSITION_DIRECTION_CONFLICT'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,sliceId:'formal'}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,roleId:'formal-role'}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,roleId:'formal-role',parentExpected:true,parentHoldingId:'h'}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,roleId:'swing'}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,roleId:'swing',parentExpected:true,parentHoldingId:'h',parentResidual:true}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,parentExpected:true,parentHoldingId:'h',parentResidual:true}),['TRANSITION_DIRECTION_CONFLICT'])
  const roleDirective={...directive,scope:{kind:'transition_role' as const,roleId:'swing'}}
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,roleId:'other'}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,parentExpected:true,parentHoldingId:'h',parentResidual:true}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,parentExpected:true,parentHoldingId:'h',parentRoleId:'swing',parentResidual:true}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,roleId:'swing'}),['TRANSITION_DIRECTION_CONFLICT'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,holdingId:null,parentRoleId:'swing',parentExpected:true}),['TRANSITION_DIRECTION_CONFLICT'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,roleId:'other',parentRoleId:'swing',parentExpected:true}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[roleDirective],{...candidate,sliceId:'formal',parentRoleId:'swing',parentExpected:true}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,holdingId:null}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,holdingId:null,independentPurposeProven:true}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,holdingId:null,parentExpected:true,independentPurposeProven:true}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,market:'HK'}),[])
  assert.deepEqual(transitionDirectionBlockers(ctx,[directive],{...candidate,market:null}),['TRANSITION_DIRECTION_SCOPE_UNRESOLVED'])
  assert.deepEqual(transitionDirectionBlockers(ctx,[{...directive,effect:'review_conflict'}],candidate),['TRANSITION_DIRECTION_REVIEW_REQUIRED'])
})
check('SB-09-independent-capacity-keeps-anchor-spend-and-current-balance-distinct',()=>{
  const base={initialCapacity:'80',currentBalance:'80',spent:'0',uncoveredSpent:'0',commitments:'0',sharedAvailable:'100',requested:'90'}
  assert.deepEqual(projectIndependentFundingCapacity(base).blockers,['TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED'])
  assert.equal(projectIndependentFundingCapacity({...base,requested:'60'}).availableAmount,'80')
  assert.equal(projectIndependentFundingCapacity({...base,commitments:'60',requested:'20'}).availableAmount,'20')
  assert.deepEqual(projectIndependentFundingCapacity({...base,commitments:'60',requested:'60'}).blockers,['TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED'])
  assert.equal(projectIndependentFundingCapacity({...base,spent:'30',uncoveredSpent:'30',requested:'50'}).availableAmount,'50')
  assert.equal(projectIndependentFundingCapacity({...base,currentBalance:'50',spent:'30',uncoveredSpent:'0',requested:'50'}).availableAmount,'50')
  assert.equal(projectIndependentFundingCapacity({...base,spent:'30',uncoveredSpent:'0',requested:'50'}).availableAmount,'50')
  assert.equal(projectIndependentFundingCapacity({...base,spent:'30',uncoveredSpent:'0',commitments:'30',requested:'20'}).availableAmount,'20')
  assert.equal(projectIndependentFundingCapacity({...base,sharedAvailable:'10',requested:'10'}).availableAmount,'10')
  assert.throws(()=>projectIndependentFundingCapacity({...base,spent:'0',uncoveredSpent:'1'}),/TRANSITION_INDEPENDENT_HISTORY_REQUIRED/)
})
check('SB-09-independent-origin-key-does-not-reset-with-proof-file-time-or-purpose',()=>{
  const claim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',principalId:principal,accountId,
    currency:'CNY',bindingId:'binding',bindingSha256:hash('binding'),familyKey:hash('family'),
    batchRef:{principalId:principal,sourceAccountId:accountId,fundingBatchId:'A'},independentPurposeId:'purpose',
    economicOrigin:{namespace:'bank',id:'physical-deposit',sourceRef:'bank-row',sourceSha256:hash('bank-row'),rowId:'row',
      firstAvailableAt:now,initialCapacity:'80'},snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
    cashMaterialSha256:transitionCashMaterialHash(context()),currentBalance:'80',asOf:now,validUntil:'2026-12-01T00:00:00Z',
    excludedBatchRefs:[{principalId:principal,sourceAccountId:accountId,fundingBatchId:'A'}],disjointOriginKeys:[],coveredExecutionIds:[]})
  assert.equal(independentFundingOriginKey(claim),independentFundingOriginKey({...claim,asOf:'2026-11-29T07:01:00Z',
    independentPurposeId:'another-purpose',economicOrigin:{...claim.economicOrigin,sourceRef:'alias-file',sourceSha256:hash('new-proof')}}))
  assert.notEqual(independentFundingOriginKey(claim),independentFundingOriginKey({...claim,accountId:'another-account'}))
  assert.equal(independentFundingClaimSchema.safeParse({...claim,currentBalance:'-1'}).success,false)
  assert.equal(independentFundingClaimSchema.safeParse({...claim,coveredExecutionIds:[hash('x'),hash('x')]}).success,false)
})
check('SB-09-small-reproducer-new-run-id-does-not-make-consumed-source-independent',checkCoordinationIdentityReproducer)
check('SB-07-cash-consumption-normalizes-clock-without-rewriting-evidence',()=>{
  const base=context(),alias=context()
  alias.snapshot!.cash.asOf='2026-11-29T15:00:00.000+08:00'
  assert.equal(transitionCashConsumptionKey(base),transitionCashConsumptionKey(alias))
  assert.notEqual(transitionCashMaterialHash(base),transitionCashMaterialHash(alias))
  alias.snapshot!.cash.inTransitAmount='0';alias.snapshot!.cash.frozenAmount='20'
  assert.equal(transitionCashConsumptionKey(base),transitionCashConsumptionKey(alias))
  alias.snapshot!.cash=structuredClone(base.snapshot!.cash)
  base.snapshot!.cash.asOf='2026-11-29T07:00:00.1234Z'
  alias.snapshot!.cash.asOf='2026-11-29T15:00:00.123400+08:00'
  assert.equal(transitionCashConsumptionKey(base),transitionCashConsumptionKey(alias))
  alias.snapshot!.cash.asOf='2026-11-29T15:00:00.1235+08:00'
  assert.notEqual(transitionCashConsumptionKey(base),transitionCashConsumptionKey(alias))
  assert.equal(compareTransitionCashInstants(base.snapshot!.cash.asOf,alias.snapshot!.cash.asOf),-1)
  assert.equal(compareTransitionCashInstants('2026-11-29T15:00:00.123400+0800',base.snapshot!.cash.asOf),0)
  assert.equal(compareTransitionCashInstants('2026-11-29T07:00:00.0009Z','2026-11-29T07:00:00.0001Z'),1)
  alias.snapshot!.cash=structuredClone(base.snapshot!.cash);alias.snapshot!.cash.sourceRef='different-authoritative-cash'
  assert.notEqual(transitionCashConsumptionKey(base),transitionCashConsumptionKey(alias))
})
const residualKey = transitionNodeKey('unmanaged_residual', 'h')
const rootKey = transitionNodeKey('holding', 'h')
function check(id: string, run: () => void) {
  try { run(); checks.push({ id, status: 'passed' }) }
  catch (error) { checks.push({ id, status: 'failed', error: error instanceof Error ? error.stack : String(error) }) }
}
function obligation(over: Partial<QuantityObligation> = {}): QuantityObligation {
  return { id: 'old', holdingId: 'h', nodeKey: residualKey, unsubmittedQuantity: '3', openOrders: [], uncoveredFills: [], ...over }
}
const release = { kind: 'release', stepId: 'release-step', holdingId: 'h', expectedHoldingVersion: 1,
  scope: { kind: 'unmanaged_residual', quantity: '2' }, ruleId: 'rule', quantity: '2', limitPrice: null,
  reasonType: 'user_selected_release', fundingBatchRef: null }
const batchA: FundingBatchRef = { principalId: principal, sourceAccountId: accountId, fundingBatchId: 'batch-A' }
const batchB: FundingBatchRef = { ...batchA, fundingBatchId: 'batch-B' }
function syntheticAvailableOrigin(ctx:AccountContext,row:Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,at:string){
  ctx.transitionSettlementContinuations??=[]
  ctx.transitionSettlementContinuations.push({row:structuredClone(row),originReconciliationId:'synthetic-preconfirmed-'+row.obligationId,
    originSnapshotId:row.snapshotId,cashMaterialSha256:transitionCashMaterialHash(ctx),bridgeSha256:hash(['synthetic-preconfirmed',row,at]),availableAt:at})
}
function fundingProjectionFixture(){
  const ctx=context(),at='2026-11-25T07:00:00Z'
  const base={obligationId:'funding-obligation',legId:'funding-leg',brokerNamespace:'synthetic-broker',market:'CN',
    brokerOrderId:'funding-order',occurredAt:at,recordedAt:at,currency:'CNY',source}
  const submitted=transitionEventSchema.parse({...base,eventId:'funding-submitted',eventType:'submitted',quantity:'1'})
  const fill=transitionEventSchema.parse({...base,eventId:'funding-fill',eventType:'fill',brokerExecutionId:'funding-fill',
    quantity:'1',gross:'81',fee:'1',tax:'0',net:'80'})
  const settled=transitionEventSchema.parse({...base,eventId:'funding-settled',eventType:'settled',settlementId:'funding-settlement',
    parts:[{settlementPartId:'funding-part',fillId:'funding-fill',quantity:'1',gross:'81',fee:'1',tax:'0',net:'80'}]})
  assert.equal(settled.eventType,'settled')
  assert.equal(fill.eventType,'fill')
  const obligation:TransitionObligation={id:'funding-obligation',version:1,releaseLegId:'funding-leg',planId:'p',policyId:'policy',
    policyVersion:1,ruleId:'release-rule',expectedHoldingVersion:1,sourceRef:source.sourceRef,sourceSha256:source.sourceSha256,
    accountId,holdingId:'h',assetId:'asset',market:'CN',currency:'CNY',scope:{kind:'unmanaged_residual',quantity:'1'},
    nodeKey:residualKey,acceptedQuantity:'1',withdrawnQuantity:'0',createdAt:at,expiresAt:now,fundingBatchRef:batchA,
    events:[submitted,fill,settled],includedFillIds:[transitionFillKey(fill)],settledFillIds:[transitionFillKey(fill)]}
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,cashProof:null,
    rows:[{kind:'included_settlement',obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:1,
      snapshotId:ctx.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,
      parts:settled.parts,cashLocation:'available',source}]}
  syntheticAvailableOrigin(ctx,ctx.transitionFactCoverage.rows[0] as Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,at)
  return {batchRef:batchA,context:ctx,obligations:[obligation],rules:[] as ReturnType<typeof transitionPolicySchema.parse>['rules'],
    uses:[] as import('../../src/platform/account-context/transitionPlanning.js').TransitionFundingUse[],
    requests:[{instrumentId:'asset',amount:'60'}],calendars:new Map(),now}
}
check('SB-09-imported-net-capacity-is-distinct-from-shared-root-investment-limits',()=>{
  const input=fundingProjectionFixture(),capacityKey=hash('synthetic-target-account-original-batch')
  const parts=new Map([['bridge-fragment',{net:5800n,at:'2026-11-25T07:00:00Z',availableAt:'2026-11-29T06:00:00Z',
    batchKey:hash(batchA),sourceObligationId:'original-source-obligation',releaseLegId:'original-source-leg',
    settlementEvidenceSha256:hash('original-settled'),settlementPartSha256:hash('original-part')}]])
  const rule={ruleId:'root-cap',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:4,batchCap:'80',monthCap:null,instrumentCap:null,dailyCap:null,...source}
  const uses=[{key:'source-investment',batchKey:hash(batchA),instrumentId:'asset',amount:'20',occurredAt:now,kind:'commitment' as const},
    {key:'other-target-investment',batchKey:hash(batchA),capacityKey:'other-target-capacity',instrumentId:'asset',amount:'20',occurredAt:now,kind:'fill' as const}]
  const base={...input,rules:[rule],uses,capacityKey,requests:[{instrumentId:'asset',amount:'40'}]}
  const accepted=projectConfirmedTransitionFunding(base,parts)
  assert.deepEqual(accepted.blockers,[]);assert.equal(accepted.netAmount,'58');assert.equal(accepted.remainingAmount,'40')
  assert.equal(accepted.settlementAllocations[0].fromNet,'0');assert.equal(accepted.settledAt,'2026-11-29T06:00:00Z')
  assert(projectConfirmedTransitionFunding({...base,requests:[{instrumentId:'asset',amount:'41'}]},parts).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  assert(projectConfirmedTransitionFunding({...base,rules:[],requests:[{instrumentId:'asset',amount:'59'}]},parts).blockers.includes('TRANSITION_BATCH_CAPACITY_EXCEEDED'))
  assert.equal(input.context.snapshot!.cash.availableAmount,'100','projection never synthesizes bank cash')
})
check('SB-09-imported-parts-preserve-source-cooling-and-separate-target-availability-clock',()=>{
  const input=fundingProjectionFixture(),parts=new Map([['fragment',{net:400n,at:'2026-11-25T07:00:00Z',availableAt:'2026-11-29T06:00:00Z',
    batchKey:hash(batchA),sourceObligationId:'source-obligation',releaseLegId:'source-leg',
    settlementEvidenceSha256:hash('settled'),settlementPartSha256:hash('part')}]])
  const rule={ruleId:'source-cooling',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:4,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...source}
  const base={...input,rules:[rule],requests:[{instrumentId:'asset',amount:'4'}],capacityKey:'target'}
  assert.deepEqual(projectConfirmedTransitionFunding(base,parts).blockers,[],'arrival does not restart source cooling')
  const local={...rule,ruleId:'target-cooling',minimumCalendarDays:1}
  assert(projectConfirmedTransitionFunding({...base,additionalRuleScopes:[{rules:[local],uses:[],clock:'available'}]},parts)
    .blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  parts.get('fragment')!.availableAt='2026-11-29T08:00:00Z'
  assert(projectConfirmedTransitionFunding(base,parts).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
})
check('SB-09-imported-consumption-cancel-and-target-rule-scope-do-not-refund-actual-fills',()=>{
  const input=fundingProjectionFixture(),capacityKey='target',parts=new Map([['fragment',{net:400n,at:'2026-11-25T07:00:00Z',availableAt:'2026-11-29T06:00:00Z',
    batchKey:hash(batchA),sourceObligationId:'source-obligation',releaseLegId:'source-leg',
    settlementEvidenceSha256:hash('settled'),settlementPartSha256:hash('part')}]])
  const fill={key:'actual-target-fill',accountId:'target-account',capacityKey,batchKey:hash(batchA),instrumentId:'asset',amount:'1',occurredAt:now,kind:'fill' as const,
    partAllocations:[{partKey:'fragment',fromNet:'0',toNet:'1'}]}
  const rootUse={key:'source-fill',accountId:'source-account',batchKey:hash(batchA),instrumentId:'asset',amount:'20',occurredAt:now,kind:'fill' as const}
  const local={ruleId:'local-cap',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:0,batchCap:'3',monthCap:null,instrumentCap:null,dailyCap:null,...source}
  const base={...input,rules:[],capacityKey,uses:[fill,rootUse],requests:[{instrumentId:'asset',amount:'2'}],
    additionalRuleScopes:[{rules:[local],uses:[fill],clock:'available' as const}]}
  const result=projectConfirmedTransitionFunding(base,parts)
  assert.deepEqual(result.blockers,[]);assert.equal(result.remainingAmount,'2');assert.equal(result.settlementAllocations[0].fromNet,'1')
  assert(projectConfirmedTransitionFunding({...base,requests:[{instrumentId:'asset',amount:'3'}]},parts).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  const overlap={...fill,key:'overlap-fill'}
  assert(projectConfirmedTransitionFunding({...base,uses:[fill,overlap]},parts).blockers.includes('TRANSFER_FUNDING_PART_ALREADY_COMMITTED'))
})
check('SB-09-review-local-rule-D-cannot-pollute-another-account-root-D',()=>{
  const input=fundingProjectionFixture(),r={ruleId:'R',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',
    minimumCommonTradingDays:0,minimumCalendarDays:0,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,
    ...source,sourceRef:'root-R',sourceSha256:hash('root-R'),rowId:'root-R'}
  const d={...r,ruleId:'D',monthCap:'100',sourceRef:'rule-D',sourceSha256:hash('rule-D'),rowId:'rule-D'}
  const use={key:'target-T-purchase',accountId:'T',batchKey:hash(batchA),capacityKey:'T-pool',instrumentId:'asset',amount:'30',
    occurredAt:now,kind:'fill' as const,ruleIds:['R'],ruleResourceKeys:transitionFundingRuleKeys([r]),
    localRuleIds:['D'],localRuleResourceKeys:transitionFundingRuleKeys([d])}
  const parts=new Map([['own-part',{net:10000n,at:'2026-11-25T07:00:00Z',batchKey:hash(batchB),
    sourceObligationId:'own',releaseLegId:'own-leg',settlementEvidenceSha256:hash('own'),settlementPartSha256:hash('own-part')}]])
  const base={...input,batchRef:batchB,rules:[d],uses:[use],requests:[{instrumentId:'asset',amount:'80'}]}
  assert.deepEqual(projectConfirmedTransitionFunding(base,parts).blockers,[],'T local D does not count in U root D')
  const local=projectConfirmedTransitionFunding({...base,rules:[r],additionalRuleScopes:[{rules:[d],uses:[use],clock:'available'}]},parts)
  assert(local.blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'),'D still accumulates within target T across funding batches')
  const shared={...use,key:'actually-shared-D',ruleIds:['D'],ruleResourceKeys:transitionFundingRuleKeys([d]),localRuleIds:[],localRuleResourceKeys:[]}
  assert(projectConfirmedTransitionFunding({...base,rules:[{...d,ruleId:'D-renamed'}],uses:[shared]},parts).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'),
    'same physical root rule remains shared despite rule ID aliases')
})
check('SB-09-review-unavailable-fragment-keeps-history-without-consuming-valid-sibling',()=>{
  const input=fundingProjectionFixture(),part={at:'2026-11-25T07:00:00Z',availableAt:'2026-11-29T06:00:00Z',batchKey:hash(batchA),
    sourceObligationId:'source',releaseLegId:'source-leg',settlementEvidenceSha256:hash('source'),settlementPartSha256:hash('source-part')}
  const parts=new Map([['L1',{...part,net:800n}],['L2',{...part,net:1200n}]])
  const use={key:'old-L2-spend',capacityKey:'target',batchKey:hash(batchA),instrumentId:'asset',amount:'10',occurredAt:now,kind:'fill' as const,
    partAllocations:[{partKey:'L2',fromNet:'0',toNet:'10'}]}
  const base={...input,capacityKey:'target',uses:[use],eligiblePartKeys:new Set(['L1']),requests:[{instrumentId:'asset',amount:'5'}]}
  const accepted=projectConfirmedTransitionFunding(base,parts)
  assert.deepEqual(accepted.blockers,[]);assert.equal(accepted.remainingAmount,'8');assert.deepEqual(accepted.settlementPartKeys,['L1'])
  assert(projectConfirmedTransitionFunding({...base,requests:[{instrumentId:'asset',amount:'9'}]},parts).blockers.includes('TRANSFER_FUNDING_AVAILABILITY_REQUIRED'))
  const restored=projectConfirmedTransitionFunding({...base,eligiblePartKeys:new Set(['L1','L2']),requests:[{instrumentId:'asset',amount:'10'}]},parts)
  assert.deepEqual(restored.blockers,[]);assert.equal(restored.remainingAmount,'10')
  assert(restored.settlementAllocations.filter(row=>row.partKey==='L2').every(row=>units(row.fromNet,2)>=1000n),'restored proof never refunds old spend')
})
check('SB-12-review-read-revocation-white-list-preserves-own-facts-not-canonical-foreign-data',()=>{
  const secret='private-source-account',privateHash=hash('private-source'),own={...snapshot,accountId:'target',principalId:'principal'}
  const raw={schemaVersion:'fams.two-strategy.result.v2',principalId:'principal',accountId:'target',status:'succeeded',context:{snapshot:own,snapshotVersion:4},
    run:{id:'target-run',status:'succeeded',progress:{phase:'complete',completedUnits:3,totalUnits:3},
      fundingProvenance:{batchRef:{sourceAccountId:secret},sourceSha256:privateHash},
      legs:[{id:'own-leg',instrumentId:'asset',amount:'3',quantity:'1',price:'3',fee:'0',sourceRef:secret}]},
    policy:{id:'target-policy',version:1,policy:{mode:'transition',importedFundingBindings:[{fundingBatchRef:{sourceAccountId:secret},sourcePolicyId:privateHash}],targets:[]}},
    row:{id:'receipt',payloadSha256:privateHash},draft:{id:'draft',payloadHash:privateHash,payload:{sourceAccountId:secret}},
    confirmedInput:{status:'verified',payloadSha256:privateHash,payload:{sourceAccountId:secret}},unexpected:{sourceAccountId:secret,secret:privateHash}}
  const before=hash(raw),limited=restrictAccountTransitionOutput(raw,new Set(['target'])) as any
  assert.equal(hash(raw),before);assert(!JSON.stringify(limited).includes(secret));assert(!JSON.stringify(limited).includes(privateHash))
  assert.equal(limited.context.snapshot.cash.availableAmount,own.cash.availableAmount);assert.equal(limited.run.legs[0].amount,'3')
  assert.equal(limited.redaction.canonicalPayloadAvailable,false);assert.equal(limited.confirmedInput.status,'unavailable')
  assert.equal(limited.row.payloadSha256,undefined);assert.equal(limited.draft.payloadHash,undefined)
  assert.strictEqual(restrictAccountTransitionOutput(raw,new Set(['target',secret])),raw,'grant restoration reads the original immutable payload')
})
function ppBridgeFixture(input= fundingProjectionFixture()):TransitionPpBridgeInput{
  const obligation=input.obligations[0],event=obligation.events.find(row=>row.eventType==='settled')!
  assert.equal(event.eventType,'settled')
  const part=event.parts[0],fundingKey=hash(['pp-redemption','pp-plan',1,hash('pp-plan'),'pp-leg','pp-batch',obligation.assetId])
  const identity={planId:'pp-plan',planVersion:1,planHash:hash('pp-plan'),legId:'pp-leg',batchId:'pp-batch',instrumentId:obligation.assetId,
    fundingKey,settlementEventId:'pp-settled',settlementEvidenceId:'pp-evidence',settlementEventSha256:hash('pp-settled')}
  const metadata={scopeSha256:hash('pp-scope'),stageInputSha256:hash('pp-input'),ledgerSha256:hash('pp-ledger'),
    commonSessionsSha256:hash('pp-common'),lookthroughSha256:hash('pp-lookthrough'),asOf:now,redemptions:[{identity,
      gross:part.gross,fee:part.fee!,net:part.net!,settledAt:event.occurredAt,sourceMarket:obligation.market,
      calendar:{asOf:now,validUntil:'2026-12-01T00:00:00Z',latestCompleteSession:'2026-11-28',sourceRef:'synthetic-pp-common',
        sourceSha256:hash('pp-common'),tradingIntervals:[]}}]}
  const claim=ppFundingBridgeClaimSchema.parse({schemaVersion:'fams.transition-pp-funding-bridge.v1',principalId:principal,
    accountId,currency:'CNY',batchRef:input.batchRef,ppScopeSha256:metadata.scopeSha256,stageInputSha256:metadata.stageInputSha256,
    ledgerSha256:metadata.ledgerSha256,commonSessionsSha256:metadata.commonSessionsSha256,lookthroughSha256:metadata.lookthroughSha256,
    redemption:identity,parts:[{partKey:hash([event.brokerNamespace,event.market,event.settlementId,part.settlementPartId]),
      obligationId:obligation.id,settlementEventId:event.eventId,settlementEventSha256:hash(event),partSha256:hash(part)}],
    asOf:now,validUntil:'2026-12-01T00:00:00Z'})
  return {principalId:principal,accountId,batchRef:input.batchRef,metadata,obligations:input.obligations,
    claims:[{ref:'synthetic-pp-bridge',sha256:hash(claim),claim}],purchases:[{legId:'buy',fundingKey,amount:'60'}],priorMappings:[],now}
}
check('SB-09-pp-physical-bridge-requires-exact-ledger-event-part-and-original-owner',()=>{
  const funding=fundingProjectionFixture(),bridge=ppBridgeFixture(funding),projection=projectTransitionBatchFunding(funding)
  assert.equal(validateTransitionPpAllocation(bridge,projection)[0].partKeys[0],projection.settlementPartKeys[0])
  assert.equal(prepareTransitionPpBridges(bridge).sourcePartCalendars.size,1)
  for(const change of [
    (value:TransitionPpBridgeInput)=>{value.claims=[]},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.batchRef=batchB},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.ledgerSha256=hash('wrong')},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.redemption.planId='same-value-other-plan'},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.parts[0].partSha256=hash('wrong')},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.parts[0].settlementEventSha256=hash('wrong')},
    (value:TransitionPpBridgeInput)=>{value.claims[0].claim.validUntil=now},
  ]){
    const value=structuredClone(bridge);change(value)
    value.claims=value.claims.map(row=>({...row,sha256:hash(row.claim)}))
    assert.throws(()=>validateTransitionPpAllocation(value,projection),/TRANSITION_PP_FUNDING_BRIDGE_REQUIRED/)
  }
  assert.throws(()=>validateTransitionPpAllocation({...bridge,priorMappings:[{fundingKey:bridge.purchases[0].fundingKey,
    partKeys:projection.settlementPartKeys,batchKey:hash(batchB)}]},projection),/TRANSITION_PP_FUNDING_BRIDGE_CONFLICT/)
  assert.equal(validateTransitionPpAllocation({...bridge,priorMappings:[{fundingKey:bridge.purchases[0].fundingKey,
    partKeys:projection.settlementPartKeys,batchKey:hash(batchA)}]},projection)[0].fundingKey,bridge.purchases[0].fundingKey)
  assert.throws(()=>validateTransitionPpAllocation({...bridge,priorMappings:[{fundingKey:bridge.purchases[0].fundingKey,
    partKeys:[hash('different-physical-part')],batchKey:hash(batchA)}]},projection),/TRANSITION_PP_FUNDING_BRIDGE_CONFLICT/)
  assert.throws(()=>validateTransitionPpAllocation(bridge,{...projection,settlementAllocations:projection.settlementAllocations.map(row=>({...row,amount:'59'}))}),
    /TRANSITION_PP_FUNDING_ALLOCATION_MISMATCH/)
  assert.throws(()=>validateTransitionPpAllocation({...bridge,metadata:{...bridge.metadata,asOf:projection.settledAt!}},projection),
    /TRANSITION_PP_LOOKTHROUGH_REQUIRED/)
})
check('SB-09-batch-net-is-canonical-covered-A-not-settled-B',()=>{
  const input=fundingProjectionFixture(),before=structuredClone(input)
  assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  assert.equal(projectTransitionBatchFunding(input).netAmount,'80');assert.deepEqual(input,before)
  input.batchRef=batchB
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_BATCH_SETTLEMENT_REQUIRED'))
  input.batchRef=batchA;input.obligations[0].settledFillIds=[]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_BATCH_SETTLEMENT_REQUIRED'))
})
check('SB-08-included-cash-proof-cannot-predate-the-settlement-it-claims-to-include',()=>{
  const input=fundingProjectionFixture(),ctx=input.context
  const settlement=input.obligations[0].events.find(row=>row.eventType==='settled')!
  assert.equal(settlement.eventType,'settled')
  ctx.transitionFactCoverage!.cashProof={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled',withdrawableAmount:null,excludedSettlementIds:[],
    unsettledSales:[{settlementId:settlement.settlementId,net:'80',includedInAvailable:true,source:settlement.source}],
    ...source,asOf:'2026-11-25T06:59:59.9999Z',validUntil:'2026-12-01T00:00:00Z'}
  const project=()=>projectTransitionCash({context:ctx,accountId,obligations:input.obligations,parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),baseUsableAmount:'100',now:new Date(now)})
  assert.equal(project().usableAmount,null)
  ctx.transitionFactCoverage!.cashProof.asOf=settlement.occurredAt
  assert.equal(project().usableAmount,'100')
})
check('SB-09-batch-use-retains-fills-after-cancel-and-rejects-overdraw',()=>{
  const input=fundingProjectionFixture(),batchKey=hash(batchA)
  input.requests[0].amount='30';input.uses=[{key:'fill',batchKey,instrumentId:'asset',amount:'30',occurredAt:now,kind:'fill'},
    {key:'unfilled',batchKey,instrumentId:'asset',amount:'20',occurredAt:now,kind:'commitment'}]
  assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  assert.equal(projectTransitionBatchFunding(input).remainingAmount,'30')
  input.requests[0].amount='31'
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_BATCH_CAPACITY_EXCEEDED'))
  input.uses.pop();input.requests[0].amount='50'
  assert.equal(projectTransitionBatchFunding(input).remainingAmount,'50')
  assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  input.uses.push(input.uses[0])
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_FUNDING_HISTORY_REQUIRED'))
})
check('SB-09-rule-time-and-cross-batch-period-cap-do-not-reset-with-ref',()=>{
  const input=fundingProjectionFixture(),rule={ruleId:'cooldown',calendarId:'CN',calendarSha256:hash('calendar'),timezone:'Asia/Shanghai',
    minimumCommonTradingDays:2,minimumCalendarDays:4,batchCap:null,monthCap:'80',instrumentCap:null,dailyCap:null,...source}
  input.rules=[rule]
  input.calendars.set('CN',{sourceSha256:rule.calendarSha256,asOf:now,validUntil:'2026-12-01T00:00:00Z',tradingIntervals:[
    {opensAt:'2026-11-26T01:30:00Z',closesAt:'2026-11-26T07:00:00Z'},
    {opensAt:'2026-11-27T01:30:00Z',closesAt:'2026-11-27T07:00:00Z'}]})
  assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  input.uses=[{key:'other-batch-fill',batchKey:hash(batchB),instrumentId:'other',amount:'30',occurredAt:now,kind:'fill'}]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  input.uses=[];rule.minimumCalendarDays=5
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  rule.minimumCalendarDays=4
  input.calendars.get('CN')!.tradingIntervals[1]=input.calendars.get('CN')!.tradingIntervals[0]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  assert.equal(transitionFundingRulesDigest(input.rules),transitionFundingRulesDigest([...input.rules].reverse()))
})
check('SB-09-new-settlement-neither-restarts-old-clock-nor-inherits-it',()=>{
  const input=fundingProjectionFixture(),obligation=input.obligations[0]
  input.rules=[{ruleId:'natural-cooling',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:4,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...source}]
  const oldFill=obligation.events.find(row=>row.eventType==='fill')!
  assert.equal(oldFill.eventType,'fill')
  const newFill={...oldFill,eventId:'new-fill',brokerExecutionId:'new-fill',occurredAt:now,recordedAt:now,gross:'20',fee:'0',tax:'0',net:'20'}
  const oldSettlement=obligation.events.find(row=>row.eventType==='settled')!
  assert.equal(oldSettlement.eventType,'settled')
  const settlement={...oldSettlement,eventId:'new-settlement',settlementId:'new-settlement',occurredAt:now,recordedAt:now,
    parts:[{settlementPartId:'new-part',fillId:'new-fill',quantity:'1',gross:'20',fee:'0',tax:'0',net:'20'}]}
  obligation.events.push(newFill,settlement);obligation.acceptedQuantity='2';obligation.scope.quantity='2'
  obligation.includedFillIds.push(transitionFillKey(newFill));obligation.settledFillIds.push(transitionFillKey(newFill))
  input.context.transitionFactCoverage!.rows.push({kind:'included_settlement',obligationId:obligation.id,legId:obligation.releaseLegId,
    expectedVersion:1,snapshotId:input.context.snapshot!.snapshotId,eventId:settlement.eventId,settlementId:settlement.settlementId,
    parts:settlement.parts,cashLocation:'available',source})
  const result=projectTransitionBatchFunding(input)
  assert.deepEqual(result.blockers,[]);assert.equal(result.netAmount,'100');assert.equal(result.eligibleNetAmount,'80')
  input.requests[0].amount='81'
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  const other=structuredClone(obligation);other.id='duplicate-physical-owner';other.fundingBatchRef=batchB
  input.obligations.push(other)
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_BATCH_SETTLEMENT_REQUIRED'))
})
check('SB-09-monthly-rule-survives-another-rule-revision-without-merging-unrelated-scope',()=>{
  const input=fundingProjectionFixture()
  const base={calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:null,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...source}
  input.rules=[{...base,ruleId:'monthly-M',monthCap:'100'},{...base,ruleId:'daily-D',dailyCap:'250'}]
  input.uses=[{key:'old-policy-fill',batchKey:hash(batchB),instrumentId:'asset',amount:'70',occurredAt:now,kind:'fill',
    ruleIds:['monthly-M','daily-D']}]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  input.requests[0].amount='30';assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  input.uses[0].ruleIds=['a-different-scope'];input.requests[0].amount='60'
  assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
})
check('SB-09-physical-rule-alias-cannot-reset-consumption-and-independent-source-is-not-merged',()=>{
  const input=fundingProjectionFixture()
  const rule={ruleId:'monthly-M',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
    minimumCalendarDays:null,batchCap:null,monthCap:'100',instrumentCap:null,dailyCap:null,...source}
  input.rules=[{...rule,ruleId:'monthly-M2'}]
  input.uses=[{key:'old-source-rule-use',batchKey:hash(batchB),instrumentId:'asset',amount:'70',occurredAt:now,kind:'fill',
    ruleIds:[rule.ruleId],ruleResourceKeys:transitionFundingRuleKeys([rule])}]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  input.requests[0].amount='30';assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  input.rules=[{...rule,ruleId:'monthly-M3',sourceSha256:hash('same-authority-republished-file')}]
  input.requests[0].amount='60'
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_FUNDING_RULE_LIMIT'))
  input.requests[0].amount='30';assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
  input.uses[0].ruleResourceKeys=transitionFundingRuleKeys([{...rule,ruleId:'unrelated-rule',rowId:'another-physical-row',sourceSha256:hash('another-source')}])
  input.requests[0].amount='60';assert.deepEqual(projectTransitionBatchFunding(input).blockers,[])
})
check('SB-09-common-days-intersect-release-and-target-markets-after-settlement',()=>{
  const input=fundingProjectionFixture()
  const sessions=[{opensAt:'2026-11-26T01:30:00Z',closesAt:'2026-11-26T07:00:00Z'},
    {opensAt:'2026-11-27T01:30:00Z',closesAt:'2026-11-27T07:00:00Z'}]
  const cn={sourceSha256:hash('cn-calendar'),asOf:now,validUntil:'2026-12-01T00:00:00Z',tradingIntervals:sessions}
  const hk={...cn,sourceSha256:hash('hk-calendar'),tradingIntervals:sessions.slice(1)}
  input.calendars.set('CN',cn)
  input.rules=[{ruleId:'common-days',calendarId:'CN',calendarSha256:cn.sourceSha256,timezone:'Asia/Shanghai',minimumCommonTradingDays:2,
    minimumCalendarDays:null,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...source}]
  assert(projectTransitionBatchFunding({...input,requiredCalendars:[cn,hk]}).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  hk.tradingIntervals=sessions
  assert.deepEqual(projectTransitionBatchFunding({...input,requiredCalendars:[cn,hk]}).blockers,[])
  hk.asOf='2026-11-30T00:00:00Z'
  assert(projectTransitionBatchFunding({...input,requiredCalendars:[cn,hk]}).blockers.includes('TRANSITION_CALENDAR_REQUIRED'))
})
check('SB-09-calendar-unknown-is-local-to-its-settlement-not-the-whole-batch',()=>{
  const input=fundingProjectionFixture(),original=input.obligations[0]
  const extra=structuredClone(original);extra.id='hk-obligation';extra.market='HK';extra.assetId='hk-asset'
  extra.events=extra.events.map(row=>({...row,obligationId:extra.id,eventId:'hk-'+row.eventId,market:'HK'}))
  const fill=extra.events.find(row=>row.eventType==='fill')!,settled=extra.events.find(row=>row.eventType==='settled')!
  assert.equal(fill.eventType,'fill');assert.equal(settled.eventType,'settled')
  fill.gross='20';fill.fee='0';fill.net='20'
  settled.parts=settled.parts.map(part=>({...part,gross:'20',fee:'0',net:'20'}))
  extra.includedFillIds=[transitionFillKey(fill)];extra.settledFillIds=[transitionFillKey(fill)]
  input.obligations.push(extra)
  input.context.transitionFactCoverage!.rows.push({kind:'included_settlement',obligationId:extra.id,legId:extra.releaseLegId,
    expectedVersion:1,snapshotId:input.context.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,
    parts:settled.parts,cashLocation:'available',source})
  syntheticAvailableOrigin(input.context,input.context.transitionFactCoverage!.rows.at(-1) as Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,settled.occurredAt)
  const calendar={sourceSha256:hash('per-part-calendar'),asOf:now,validUntil:'2026-12-01T00:00:00Z',tradingIntervals:[
    {opensAt:'2026-11-26T01:30:00Z',closesAt:'2026-11-26T07:00:00Z'},
    {opensAt:'2026-11-27T01:30:00Z',closesAt:'2026-11-27T07:00:00Z'}]}
  input.calendars.set('CN',calendar);input.rules=[{ruleId:'common',calendarId:'CN',calendarSha256:calendar.sourceSha256,
    timezone:'Asia/Shanghai',minimumCommonTradingDays:2,minimumCalendarDays:null,batchCap:null,monthCap:null,
    instrumentCap:null,dailyCap:null,...source}]
  const sourceCalendars=new Map([[original.id,calendar],[extra.id,null]])
  const project=(amount:string)=>projectTransitionBatchFunding({...input,requests:[{instrumentId:'asset',amount}],
    requiredCalendars:[calendar],sourceCalendars})
  assert.deepEqual(project('80').blockers,[]);assert.equal(project('80').netAmount,'100')
  assert.equal(project('80').eligibleNetAmount,'80')
  assert(project('81').blockers.includes('TRANSITION_COMMON_CALENDAR_REQUIRED'))
  sourceCalendars.set(extra.id,{...calendar,validUntil:now})
  assert.deepEqual(project('80').blockers,[])
  assert(project('81').blockers.includes('TRANSITION_COMMON_CALENDAR_REQUIRED'))
  sourceCalendars.set(extra.id,calendar)
  assert.deepEqual(project('100').blockers,[]);assert.equal(project('100').eligibleNetAmount,'100')
})
check('SB-09-common-session-close-after-now-within-one-millisecond-is-not-complete',()=>{
  const input=fundingProjectionFixture()
  const calendar={sourceSha256:hash('exact-close-calendar'),asOf:'2026-11-29T06:00:00Z',validUntil:'2026-12-01T00:00:00Z',tradingIntervals:[
    {opensAt:'2026-11-26T01:30:00Z',closesAt:'2026-11-26T07:00:00Z'},
    {opensAt:'2026-11-29T01:30:00Z',closesAt:'2026-11-29T07:00:00.0009Z'}]}
  input.calendars.set('CN',calendar);input.rules=[{ruleId:'exact-common-days',calendarId:'CN',calendarSha256:calendar.sourceSha256,
    timezone:'Asia/Shanghai',minimumCommonTradingDays:2,minimumCalendarDays:null,batchCap:null,monthCap:null,
    instrumentCap:null,dailyCap:null,...source}]
  assert(projectTransitionBatchFunding(input).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
  assert.deepEqual(projectTransitionBatchFunding({...input,now:'2026-11-29T07:00:00.001Z'}).blockers,[])
})
const transferRecord=(direction:'debit'|'credit',amount='80',partId:string=direction):TransitionTransferRecord=>{
  const part=transferPartSchema.parse({transferRef:'synthetic-transfer',partId,transferNamespace:'synthetic-bank',direction,
    principalId:principal,accountId:direction==='debit'?'source-account':'target-account',counterpartyAccountId:direction==='debit'?'target-account':'source-account',
    currency:'CNY',gross:amount,fee:'0',net:amount,occurredAt:now,snapshotId:direction==='debit'?'source-snapshot':'target-snapshot',
    sourceSetSha256:hash(direction),...source,rowId:partId,includedInBalance:true,withdrawableProofRef:'synthetic-withdrawable',
    fx:null,supersedesPartId:null,fundingBatchRef:null})
  return {id:transitionTransferPartKey(part),part,confirmedSnapshotVersion:1,confirmedAt:now}
}
const transferContexts=(sourceAmount:string,targetAmount:string)=>{
  const contexts=new Map<string,AccountContext>()
  for(const [id,amount]of [['source-account',sourceAmount],['target-account',targetAmount]]){
    const ctx=context();ctx.snapshot!.accountId=id;ctx.snapshot!.cash.availableAmount=amount
    ctx.snapshot!.snapshotId=id==='source-account'?'source-snapshot':'target-snapshot'
    ctx.snapshot!.sourceSetSha256=hash(id==='source-account'?'debit':'credit')
    contexts.set(id,ctx)
  }
  return contexts
}
function transferFundingFixture(from='0',to='100',suffix='whole'):Parameters<typeof validateTransferFundingOrigin>[0]{
  const funding=fundingProjectionFixture(),sourceContext=funding.context,targetContext=transferContexts('0','100').get('target-account')!
  const obligation=funding.obligations[0],settlement=obligation.events.find(row=>row.eventType==='settled')!
  const fill=obligation.events.find(row=>row.eventType==='fill')!
  if(settlement.eventType!=='settled'||fill.eventType!=='fill')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
  fill.gross='101';fill.net='100';settlement.parts[0].gross='101';settlement.parts[0].net='100'
  const covered=sourceContext.transitionFactCoverage!.rows[0]
  if(covered.kind!=='included_settlement')throw Error('SYNTHETIC_COVERAGE_REQUIRED')
  covered.parts=settlement.parts;sourceContext.transitionSettlementContinuations=[]
  syntheticAvailableOrigin(sourceContext,covered,settlement.occurredAt)
  const amount=decimal(units(to,2)-units(from,2),2),debit=transferRecord('debit',amount,'debit-'+suffix),credit=transferRecord('credit',amount,'credit-'+suffix)
  debit.part={...debit.part,accountId,counterpartyAccountId:credit.part.accountId,fundingBatchRef:batchA,
    snapshotId:'synthetic-post-debit-cut',sourceSetSha256:hash('synthetic-post-debit-cut')}
  credit.part={...credit.part,counterpartyAccountId:accountId,fundingBatchRef:batchA}
  debit.id=transitionTransferPartKey(debit.part);credit.id=transitionTransferPartKey(credit.part)
  const root={id:hash(batchA),batchRef:batchA,policyRootId:'policy',sourceAccountId:accountId,releaseRuleId:'release-rule',
    scope:obligation.scope,holdingIds:['h'],purposeId:'synthetic-transfer-purpose',createdAt:settlement.occurredAt}
  const claim=transferFundingClaimSchema.parse({schemaVersion:'fams.transfer-funding-origin.v1',principalId:principal,
    sourceAccountId:accountId,targetAccountId:credit.part.accountId,batchRef:batchA,policyRootId:root.policyRootId,
    rulesDigest:transitionFundingRulesDigest([]),purposeId:root.purposeId,intentPlanId:'original-transfer-intent',intentStepId:'original-transfer-step',
    debitPartKey:debit.id,debitPartSha256:hash(debit.part),creditPartKey:credit.id,creditPartSha256:hash(credit.part),
    sourceSnapshotPin:transferFundingSnapshotPin(sourceContext),targetSnapshotPin:transferFundingSnapshotPin(targetContext),
    availableEvidenceAt:targetContext.snapshot!.cash.asOf,fxClaimSha256:null,asOf:now,validUntil:'2026-12-01T00:00:00Z',
    parts:[{obligationId:obligation.id,releaseLegId:obligation.releaseLegId,
      settlementPartKey:hash([settlement.brokerNamespace,settlement.market,settlement.settlementId,settlement.parts[0].settlementPartId]),
      settlementEvidenceSha256:hash(settlement),settlementPartSha256:hash(settlement.parts[0]),sourceCurrency:'CNY',targetCurrency:'CNY',
      fromNet:from,toNet:to,debitNet:amount,debitFee:'0',creditGross:amount,creditFee:'0',creditNet:amount}]})
  return {claim,sourceContext,targetContext,obligations:[obligation],debit,credit,root,rootRules:[],
    debitLineageKey:debit.id,creditLineageKey:credit.id,now}
}
check('SB-09-transfer-funding-physical-100-splits-40-60-without-cloning-source',()=>{
  const a=transferFundingFixture('0','40','a'),b=transferFundingFixture('40','100','b'),before=hash(a)
  const x=validateTransferFundingOrigin(a),y=validateTransferFundingOrigin(b)
  assert.equal(x[0].sourceGross,'40');assert.equal(y[0].targetNet,'60');assert.equal(x[0].sourceResourceKey,y[0].sourceResourceKey)
  assert.equal(validateTransferFundingFragments([{ownerKey:'a',fragments:x},{ownerKey:'b',fragments:y}]).length,2)
  assert.equal(validateTransferFundingFragments([{ownerKey:'a',fragments:x},{ownerKey:'a',fragments:x}]).length,1)
  assert.equal(hash(a),before)
  const {parts,blockers}=confirmedTransitionBatchSettlements({batchRef:batchA,context:a.sourceContext,obligations:a.obligations,now})
  assert.equal(parts.size,1);assert.equal(blockers.size,0);assert.equal([...parts.values()][0].net,10000n)
})
check('SB-09-transfer-funding-source-snapshot-event-fee-time-and-root-pins',()=>{
  const base=transferFundingFixture()
  const changes:Array<(value:ReturnType<typeof transferFundingFixture>)=>void>=[
    value=>{value.claim.debitPartSha256=hash('wrong-debit')},
    value=>{value.claim.sourceSnapshotPin.sourceSetSha256=hash('wrong-cut')},
    value=>{value.claim.parts[0].settlementEvidenceSha256=hash('wrong-event')},
    value=>{value.claim.parts[0].settlementPartSha256=hash('wrong-part')},
    value=>{value.claim.parts[0].toNet='101'},
    value=>{value.claim.parts[0].creditNet='99'},
    value=>{value.claim.policyRootId='another-policy'},
    value=>{value.claim.validUntil=now},
    value=>{value.debit.part.occurredAt='2026-11-24T07:00:00Z';value.claim.debitPartSha256=hash(value.debit.part)},
    value=>{value.claim.availableEvidenceAt='2026-11-28T07:00:00Z'},
  ]
  for(const change of changes){const input=structuredClone(base);change(input);assert.throws(()=>validateTransferFundingOrigin(input),
    /TRANSFER_FUNDING_|TRANSITION_BATCH_SETTLEMENT_REQUIRED/)}
  assert(!transferFundingClaimSchema.safeParse({...base.claim,approved:true}).success)
  assert(!transferFundingClaimSchema.safeParse({...base.claim,sourceAccountId:base.claim.targetAccountId}).success)
  const incomplete=structuredClone(base);incomplete.obligations[0].settledFillIds=[]
  assert.throws(()=>validateTransferFundingOrigin(incomplete),/TRANSITION_BATCH_SETTLEMENT_REQUIRED/)
})
check('SB-09-transfer-funding-overlap-and-reissued-lineage-never-create-capacity',()=>{
  const a=transferFundingFixture('0','40','a'),b=transferFundingFixture('30','100','b')
  const x=validateTransferFundingOrigin(a),y=validateTransferFundingOrigin(b)
  assert.throws(()=>validateTransferFundingFragments([{ownerKey:'a',fragments:x},{ownerKey:'b',fragments:y}]),/TRANSFER_FUNDING_PART_ALREADY_COMMITTED/)
  assert.throws(()=>validateTransferFundingFragments([{ownerKey:'a',fragments:x},{ownerKey:'a',fragments:[{...x[0],targetAvailableAt:'2026-11-30T07:00:00Z'}]}]),
    /TRANSFER_FUNDING_IDENTITY_CHANGED/)
  const renamed=structuredClone(a);renamed.claim.asOf='2026-11-29T07:00:01Z';renamed.now=renamed.claim.asOf
  assert.deepEqual(validateTransferFundingOrigin(renamed),x,'new observation time is not a new physical source')
})
check('SB-09-transfer-funding-source-and-target-fees-are-not-spendable-capital',()=>{
  const input=transferFundingFixture()
  input.debit.part.fee='1';input.debit.part.net='99'
  input.credit.part.gross='99';input.credit.part.fee='2';input.credit.part.net='97'
  input.claim.debitPartSha256=hash(input.debit.part);input.claim.creditPartSha256=hash(input.credit.part)
  Object.assign(input.claim.parts[0],{debitNet:'99',debitFee:'1',creditGross:'99',creditFee:'2',creditNet:'97'})
  const [fragment]=validateTransferFundingOrigin(input)
  assert.equal(fragment.sourceGross,'100');assert.equal(fragment.targetNet,'97')
  input.debit.part.fee=null;input.claim.debitPartSha256=hash(input.debit.part)
  assert.throws(()=>validateTransferFundingOrigin(input),/TRANSFER_FUNDING_FEES_REQUIRED/)
})
check('SB-09-transfer-funding-FX-requires-exact-physical-row-and-whole-pair',()=>{
  const input=transferFundingFixture(),fx={baseCurrency:'CNY' as const,quoteCurrency:'HKD' as const,rate:'1.1',...source}
  input.debit.part.fee='1';input.debit.part.net='99';input.debit.part.fx=fx
  Object.assign(input.credit.part,{currency:'HKD',gross:'108.9',fee:'0.9',net:'108'})
  input.targetContext.snapshot!.currency='HKD'
  input.claim.targetSnapshotPin=transferFundingSnapshotPin(input.targetContext)
  input.claim.debitPartSha256=hash(input.debit.part);input.claim.creditPartSha256=hash(input.credit.part);input.claim.fxClaimSha256=hash(fx)
  Object.assign(input.claim.parts[0],{debitNet:'99',debitFee:'1',creditGross:'108.9',creditFee:'0.9',creditNet:'108',targetCurrency:'HKD'})
  assert.equal(validateTransferFundingOrigin(input)[0].targetNet,'108')
  input.claim.fxClaimSha256=hash('same-rate-unproven-fx')
  assert.throws(()=>validateTransferFundingOrigin(input),/TRANSFER_FUNDING_FX_REQUIRED/)
  input.claim.fxClaimSha256=hash(fx);input.claim.parts[0].creditGross='108.91';input.claim.parts[0].creditNet='108.01'
  assert.throws(()=>validateTransferFundingOrigin(input),/TRANSFER_FUNDING_FX_REQUIRED/)
})
check('SB-09-source-funding-transfer-deducts-once-and-allocates-only-untransferred-intervals',()=>{
  const origin=transferFundingFixture('0','40'),funding=fundingProjectionFixture()
  const input={...funding,context:origin.sourceContext,obligations:origin.obligations,requests:[{instrumentId:'asset',amount:'60'}],
    withdrawals:[{key:'confirmed-debit',partKey:origin.claim.parts[0].settlementPartKey,fromNet:'0',toNet:'40'}]}
  const value=projectTransitionBatchFunding(input)
  assert.deepEqual(value.blockers,[]);assert.equal(value.netAmount,'100');assert.equal(value.transferredOutAmount,'40')
  assert.equal(value.remainingAmount,'60');assert.equal(value.settlementAllocations[0].fromNet,'40');assert.equal(value.settlementAllocations[0].toNet,'100')
  assert.deepEqual(projectTransitionBatchFunding({...input,withdrawals:[...input.withdrawals,...input.withdrawals]}),value)
  assert(projectTransitionBatchFunding({...input,requests:[{instrumentId:'asset',amount:'61'}]}).blockers.includes('TRANSITION_BATCH_CAPACITY_EXCEEDED'))
  assert.equal(input.context.snapshot!.cash.availableAmount,'100','batch projection never changes the bank snapshot')
})
check('SB-09-source-funding-partial-spend-cancel-and-unresolved-legacy-cost-do-not-refund-debit',()=>{
  const origin=transferFundingFixture('0','40'),partKey=origin.claim.parts[0].settlementPartKey
  const input={...fundingProjectionFixture(),context:origin.sourceContext,obligations:origin.obligations,
    requests:[{instrumentId:'asset',amount:'40'}],withdrawals:[{key:'debit',partKey,fromNet:'0',toNet:'40'}]}
  const fill={key:'actual-fill',batchKey:hash(batchA),instrumentId:'asset',amount:'20',occurredAt:now,kind:'fill' as const,
    partAllocations:[{partKey,fromNet:'40',toNet:'60'}]}
  const value=projectTransitionBatchFunding({...input,uses:[fill]})
  assert.deepEqual(value.blockers,[]);assert.equal(value.remainingAmount,'40');assert.equal(value.settlementAllocations[0].fromNet,'60')
  assert(projectTransitionBatchFunding({...input,uses:[fill],requests:[{instrumentId:'asset',amount:'41'}]}).blockers.includes('TRANSITION_BATCH_CAPACITY_EXCEEDED'))
  const {partAllocations:_parts,...legacy}=fill
  assert(projectTransitionBatchFunding({...input,uses:[legacy]}).blockers.includes('TRANSITION_FUNDING_HISTORY_REQUIRED'))
  assert(projectTransitionBatchFunding({...input,uses:[{...fill,partAllocations:[{partKey,fromNet:'30',toNet:'50'}]}]}).blockers.includes('TRANSFER_FUNDING_PART_ALREADY_COMMITTED'))
  assert.equal(projectTransitionBatchFunding({...input,uses:[],requests:[{instrumentId:'asset',amount:'60'}]}).remainingAmount,'60')
  assert.deepEqual(projectTransitionBatchFunding({...input,uses:[{...legacy,batchKey:hash(batchB)}]}).blockers,[])
})
check('SB-09-source-funding-accepted-historical-cut-survives-post-debit-cash-without-recreating-money',()=>{
  const origin=transferFundingFixture('0','40'),partKey=origin.claim.parts[0].settlementPartKey
  const historical=confirmedTransitionBatchSettlements({batchRef:batchA,context:origin.sourceContext,obligations:origin.obligations,now}).parts
  const current=structuredClone(origin.sourceContext)
  current.snapshot!.snapshotId='after-debit';current.snapshot!.sourceSetSha256=hash('after-debit');current.snapshotVersion++
  current.snapshot!.cash.availableAmount='60';delete current.transitionFactCoverage;delete current.transitionSettlementContinuations
  const input={...fundingProjectionFixture(),context:current,obligations:origin.obligations,historicalSettlementParts:historical,
    withdrawals:[{key:'debit',partKey,fromNet:'0',toNet:'40'}]}
  const value=projectTransitionBatchFunding(input)
  assert.deepEqual(value.blockers,[]);assert.equal(value.remainingAmount,'60');assert.equal(current.snapshot!.cash.availableAmount,'60')
  assert(projectTransitionBatchFunding({...input,historicalSettlementParts:new Map()}).blockers.includes('TRANSITION_BATCH_SETTLEMENT_REQUIRED'))
  const changed=new Map([...historical].map(([key,row])=>[key,{...row,net:row.net+1n}]))
  assert(projectTransitionBatchFunding({...input,context:origin.sourceContext,historicalSettlementParts:changed}).blockers.includes('TRANSITION_FUNDING_HISTORY_REQUIRED'))
})
check('SB-09-source-funding-per-leg-exact-money-slices-include-fees-without-proportional-attribution',()=>{
  const parts=[{partKey:'first',fromNet:'0',toNet:'4'},{partKey:'second',fromNet:'10',toNet:'20'}]
  const allocations=allocateSourceFundingParts(parts,[{legId:'one',amount:'5'},{legId:'two',amount:'9'}])
  assert.deepEqual(allocations,[{legId:'one',partKey:'first',fromNet:'0',toNet:'4'},
    {legId:'one',partKey:'second',fromNet:'10',toNet:'11'},{legId:'two',partKey:'second',fromNet:'11',toNet:'20'}])
  const first=allocations.filter(row=>row.legId==='one')
  assert.deepEqual(sliceFundingPartIntervals(first,'0','3'),[{partKey:'first',fromNet:'0',toNet:'3'}])
  assert.deepEqual(sliceFundingPartIntervals(first,'3','2'),[{partKey:'first',fromNet:'3',toNet:'4'},{partKey:'second',fromNet:'10',toNet:'11'}])
  assert.deepEqual(sliceFundingPartIntervals(first,'3','0'),[],'a fully cancelled remainder is valid after actual spend')
  assert.deepEqual(sliceFundingPartIntervals(first,'5','0'),[])
  assert.throws(()=>sliceFundingPartIntervals(first,'6','0'),/TRANSITION_FUNDING_ALLOCATION_EXCEEDED/)
  assert.throws(()=>sliceFundingPartIntervals(first,'0','6'),/TRANSITION_FUNDING_ALLOCATION_EXCEEDED/)
  assert.throws(()=>sliceFundingPartIntervals([...first,first[0]],'0','1'),/TRANSITION_FUNDING_ALLOCATION_INVALID/)
})
check('SB-07-credit-first-protects-both-accounts-without-changing-bank-balances',()=>{
  const contexts=transferContexts('100','80'),parts=[transferRecord('credit')]
  for(const [id,expected]of [['source-account',null],['target-account','0']] as Array<[string,string|null]>){
    const ctx=contexts.get(id)!,before=hash(ctx)
    const value=projectTransitionCash({accountId:id,context:ctx,baseUsableAmount:ctx.snapshot!.cash.availableAmount,
      obligations:[],parts,links:[],contexts,now:new Date(now)})
    assert.equal(value.usableAmount,expected);assert.equal(hash(ctx),before)
  }
})
check('SB-07-linked-covered-transfer-does-not-add-money-or-double-subtract',()=>{
  const parts=[transferRecord('debit'),transferRecord('credit')],contexts=transferContexts('20','80')
  const links:TransitionTransferLink[]=[{id:'link',principalId:principal,debitPartKey:parts[0].id,creditPartKey:parts[1].id,
    sourceAccountId:'source-account',targetAccountId:'target-account',intentPlanId:'intent',intentStepId:'transfer',
    sourceSnapshotVersion:1,targetSnapshotVersion:1,confirmedAt:now,
    validation:{availabilityClaimSha256:hash(transitionAvailabilityClaim(parts[1].part,contexts.get('target-account')!)),
      fxClaimSha256:null,sourceCashMaterialSha256:transitionCashMaterialHash(contexts.get('source-account')!)!,
      targetCashMaterialSha256:transitionCashMaterialHash(contexts.get('target-account')!)!}}]
  for(const [id,amount]of [['source-account','20'],['target-account','80']]){
    const ctx=contexts.get(id)!
    assert.equal(projectTransitionCash({accountId:id,context:ctx,baseUsableAmount:ctx.snapshot!.cash.availableAmount,
      obligations:[],parts,links,contexts,now:new Date(now)}).usableAmount,amount)
  }
})
check('SB-07-two-credits-cannot-share-one-protection-offset-twice',()=>{
  const contexts=transferContexts('60','80'),ctx=contexts.get('source-account')!
  const parts=[transferRecord('debit','40'),transferRecord('credit','40','credit-one'),transferRecord('credit','40','credit-two')]
  assert.equal(projectTransitionCash({accountId:'source-account',context:ctx,baseUsableAmount:'60',obligations:[],parts,links:[],contexts,now:new Date(now)}).usableAmount,null)
})
check('SB-07-cash-subfact-not-outer-time-and-version-controls-transfer-coverage',()=>{
  const record=transferRecord('debit'),contexts=transferContexts('20','80'),ctx=contexts.get('source-account')!
  record.cashMaterialSha256=transitionCashMaterialHash(ctx)!
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'included')
  ctx.snapshot!.cash.asOf='2026-11-29T06:00:00Z'
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'unknown')
  ctx.snapshot!.cash.asOf=now;ctx.snapshotVersion++;ctx.snapshot!.snapshotId='s1';ctx.snapshot!.sourceSetSha256=hash('s1')
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'included')
  ctx.snapshot!.cash.sourceRef='different-cash-source'
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'unknown')
})
check('SB-07-excluded-credit-can-bind-an-earlier-cash-subfact',()=>{
  const record=transferRecord('credit'),contexts=transferContexts('100','100'),ctx=contexts.get('target-account')!
  record.part.includedInBalance=false
  ctx.snapshot!.cash.asOf='2026-11-29T06:00:00Z'
  record.cashMaterialSha256=transitionCashMaterialHash(ctx)!
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'excluded')
  assert.equal(projectTransitionCash({accountId:'target-account',context:ctx,baseUsableAmount:'100',
    obligations:[],parts:[record],links:[],contexts,now:new Date(now)}).usableAmount,'100')
  record.part.includedInBalance=true
  assert.equal(transitionTransferCoverage(record,ctx,new Date(now)),'unknown')
})
check('SB-07-foreign-currency-protection-never-subtracts-unconverted-nominal-money',()=>{
  const record=transferRecord('debit'),contexts=transferContexts('700','100'),ctx=contexts.get('source-account')!
  record.part.currency='USD';record.part.includedInBalance=false
  assert.equal(projectTransitionCash({accountId:'source-account',context:ctx,baseUsableAmount:'700',
    obligations:[],parts:[record],links:[],contexts,now:new Date(now)}).usableAmount,null)
})
check('SB-08-external-unsettled-sales-included-excluded-unknown-and-expired',()=>{
  const ctx=context(),contexts=new Map([[accountId,ctx]])
  ctx.snapshot!.cash.availableAmount='130'
  const proof={...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled' as const,withdrawableAmount:null,excludedSettlementIds:[] as string[],
    unsettledSales:[{settlementId:'outside-local-plans',net:'30' as string|null,includedInAvailable:true,source}],
    validUntil:'2026-11-29T08:00:00Z'}
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:proof}
  const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:ctx.snapshot!.cash.availableAmount,
    obligations:[],parts:[],links:[],contexts,now:new Date(now)})
  assert.equal(project().usableAmount,'100')
  proof.unsettledSales[0].includedInAvailable=false;ctx.snapshot!.cash.availableAmount='100'
  proof.excludedSettlementIds=['outside-local-plans'];assert.equal(project().usableAmount,'100')
  proof.unsettledSales[0].includedInAvailable=true;assert.equal(project().usableAmount,null)
  proof.excludedSettlementIds=[];proof.unsettledSales[0].net=null;assert.equal(project().usableAmount,null)
  proof.unsettledSales[0].net='30';proof.validUntil=now;assert.equal(project().usableAmount,null)
  const prior=structuredClone(proof);prior.validUntil='2026-11-29T08:00:00Z'
  ctx.transitionUnresolvedCashProofs=[prior];ctx.transitionFactCoverage!.cashProof=null
  assert.equal(project().usableAmount,null)
})
check('SB-07-transfer-source-correction-preserves-old-record-and-rejects-forks',()=>{
  const old=transferRecord('debit'),corrected=transferRecord('debit','80','new-debit')
  corrected.part.supersedesPartId=old.part.partId;corrected.id=transitionTransferPartKey(corrected.part)
  assert.deepEqual(activeTransitionTransferParts([old,corrected]).map(row=>row.id),[corrected.id])
  const fork=structuredClone(corrected);fork.part.partId='fork';fork.id=transitionTransferPartKey(fork.part)
  assert.throws(()=>activeTransitionTransferParts([old,corrected,fork]),/TRANSFER_SUPERSESSION_CONFLICT/)
  assert.equal(old.part.supersedesPartId,null)
})
check('SB-08-transfer-terms-reject-wrong-net-and-self-transfer',()=>{
  const part=transferRecord('debit').part
  assert(!transferPartSchema.safeParse({...part,fee:'1',net:'80'}).success)
  assert(!transferPartSchema.safeParse({...part,counterpartyAccountId:part.accountId}).success)
})
let fixtureIdentity: unknown = { snapshot, source, events: null, batchA, batchB }

check('SB-01-default-mode-read-does-not-mutate', () => {
  const ctx = context(), before = hash(ctx), output = projectAccountTransition(ctx, null, accountId)
  assert.equal(output.mode, 'transition'); assert.equal(output.source, 'default_not_persisted')
  assert.equal(output.referenceSteps.length, 7); assert.equal(hash(ctx), before)
  assert.equal(output.implementation.selectedStage, null)
})
check('SB-01-known-account-without-context-three-workspaces', () => {
  const output = projectTransitionWorkspaces(principal, new Set([accountId]), [
    { principalId: principal, accountId, accountGroup: 'alipay', currency: 'CNY', source: 'fixed_observation' },
  ], [], new Set([accountId, 'hidden']))
  assert.equal(output.workspaces.length, 3); assert.equal(output.workspaces[0].accounts[0].accountId, accountId)
  assert.equal(output.workspaces[0].accounts[0].factsStatus, 'missing')
  assert.equal(output.workspaces[2].accounts.length, 0); assert(!JSON.stringify(output).includes('hidden'))
})
check('SB-01-hk-group-not-aliased-to-facts-write', () => {
  const output = projectTransitionWorkspaces(principal, new Set([accountId]), [
    { principalId: principal, accountId, accountGroup: 'hk_us', currency: 'USD', source: 'fixed_observation' },
  ], [], new Set([accountId]))
  assert.equal(output.workspaces[2].accounts[0].factsWriteSupported, false)
  assert.equal(output.workspaces[2].accounts[0].factsStatus, 'unsupported_group')
})
check('SB-09-release-strict-no-client-qualification', () => {
  assert(releaseSelectionSchema.safeParse(release).success)
  assert(!releaseSelectionSchema.safeParse({ ...release, approved: true }).success)
  assert(!releaseSelectionSchema.safeParse({ ...release, quantity: '3' }).success)
  assert(!releaseSelectionSchema.safeParse({ ...release, quantity: '-1' }).success)
})
check('SB-11-withdraw-preview-does-not-need-expired-policy', () => {
  assert(transitionPlanPreviewSchema.safeParse({ intent: 'withdraw_unsubmitted', expectedPlanHeadVersion: 2,
    withdrawals: [{ obligationId: 'old', expectedVersion: 4, quantity: '2' }], reason: 'cancel unsubmitted' }).success)
  assert(!transitionPlanDecisionSchema.safeParse({ draftId: 'd', decision: 'withdraw_unsubmitted',
    selectedStepIds: ['wrong'], withdrawals: [{ obligationId: 'old', expectedVersion: 4, quantity: '2' }], reason: 'cancel' }).success)
})
check('SB-11-cycle-and-missing-dependency-rejected', () => {
  const preview = { intent: 'propose', expectedPlanHeadVersion: 0, policyId: 'p', policyVersion: 1, supersedesPlanId: null,
    selection: [{ kind: 'funding_intent', stepId: 'a', targetBudgetKey: 'permanent_portfolio', amount: null,
      currency: 'CNY', dependsOnStepIds: ['a'] }] }
  assert(!transitionPlanPreviewSchema.safeParse(preview).success)
  preview.selection[0].dependsOnStepIds = ['missing']
  assert(!transitionPlanPreviewSchema.safeParse(preview).success)
})
check('SB-08-unsubmitted-coverage-has-no-fake-order-or-event', () => {
  assert(transitionCoverageRowSchema.safeParse({ kind: 'uncovered', obligationId: 'old', legId: 'leg',
    expectedVersion: 1, snapshotId: 's', unsubmittedQuantity: '2', uncoveredOrders: [], uncoveredFillIds: [] }).success)
})
check('SB-08-two-fill-settlement-net-validation', () => {
  const part = { settlementPartId: 'part', fillId: 'fill', quantity: '1', gross: '30', fee: '0.2', tax: '0.1', net: '29.7' }
  assert(settlementPartSchema.safeParse(part).success)
  assert(!settlementPartSchema.safeParse({ ...part, net: '30' }).success)
  assert(transitionCoverageRowSchema.safeParse({ kind: 'included_settlement', obligationId: 'o', legId: 'l',
    expectedVersion: 1, snapshotId: 's', eventId: 'settlement', settlementId: 'bank-settlement',
    parts: [part, { ...part, settlementPartId: 'part2', fillId: 'fill2' }], cashLocation: 'available', source }).success)
})
check('SB-07-old-uncovered-three-leaves-seven', () => {
  const projection = validateTransitionSellRequests(context(), [obligation()], [], [{ nodeKey: residualKey, quantity: '7' }])
  assert.equal(projection.holdings[0].sellableLowerBound, '7')
  assert.throws(() => validateTransitionSellRequests(context(), [obligation()], [], [{ nodeKey: residualKey, quantity: '8' }]))
})
check('SB-07-existing-v1-assignment-is-not-unmanaged-residual',()=>{
  const ctx=context()
  ctx.assignment={sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'synthetic-original-assignment',allocations:[{
    sliceId:'original-slice',holdingId:'h',accountId,basketId:'original-basket',strategyKey:'industry_etf_rotation_cn',
    allocatedQuantity:'8',expectedHoldingVersion:1,sourceRef:'synthetic-original-assignment'}]}
  assert.equal(transitionQuantityNodes(ctx).find(row=>row.kind==='unmanaged_residual')?.quantity,'2')
  assert.throws(()=>validateTransitionSellRequests(ctx,[],[],[{nodeKey:residualKey,quantity:'3'}]))
})
check('SB-07-old-frozen-three-not-subtracted-twice', () => {
  const ctx = context(); ctx.snapshot!.holdings[0].sellableQuantity = '7'; ctx.snapshot!.holdings[0].frozenQuantity = '3'
  const old = obligation({ unsubmittedQuantity: '0', openOrders: [{ orderKey: 'order', quantity: '3' }] })
  const coverage = [{ snapshotId: 'synthetic-s0', holdingId: 'h', orderKey: 'order', deductedQuantity: '3' }]
  assert.equal(validateTransitionSellRequests(ctx, [old], coverage, [{ nodeKey: residualKey, quantity: '7' }]).holdings[0].sellableLowerBound, '7')
})
check('SB-07-frozen-three-late-fill-two-still-seven', () => {
  const ctx = context(); ctx.snapshot!.holdings[0].sellableQuantity = '7'
  const old = obligation({ unsubmittedQuantity: '0', openOrders: [{ orderKey: 'order', quantity: '1' }],
    uncoveredFills: [{ fillId: 'fill', orderKey: 'order', quantity: '2' }] })
  assert.equal(projectTransitionConstraints(ctx, [old], [{ snapshotId: 'synthetic-s0', holdingId: 'h', orderKey: 'order', deductedQuantity: '3' }])
    .holdings[0].sellableLowerBound, '7')
})
check('SB-07-residual-two-cannot-borrow-managed-eight', () => {
  const ctx = context()
  ctx.managedSlices = [{ sliceId: 's', holdingId: 'h', accountId, basketId: 'basket', instanceId: 'instance',
    strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: '8', expectedHoldingVersion: 1,
    sourceRef: source.sourceRef, managedEffectiveFrom: now }]
  assert.throws(() => validateTransitionSellRequests(ctx, [obligation({ unsubmittedQuantity: '2' })], [],
    [{ nodeKey: residualKey, quantity: '2' }]), /TRANSITION_SCOPE_OVERLAP/)
})
check('SB-07-batch-requests-sum-parent-not-each-in-isolation', () => {
  assert.throws(() => validateTransitionSellRequests(context(), [], [], [
    { nodeKey: residualKey, quantity: '6' }, { nodeKey: residualKey, quantity: '6' },
  ]), /TRANSITION_SCOPE_OVERLAP/)
})
check('SB-07-linked-role-not-double-deducted-from-residual', () => {
  const ctx = context()
  ctx.managedSlices = [{ sliceId: 's', holdingId: 'h', accountId, basketId: 'basket', instanceId: 'instance',
    strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: '6', expectedHoldingVersion: 1,
    sourceRef: source.sourceRef, managedEffectiveFrom: now }]
  const row = { holdingId: 'h', expectedHoldingVersion: 1, role: 'core' as const,
    budgetStrategyKey: null, managementState: 'transition' as const, policyRef: null, policySha256: null }
  ctx.roleAllocationSet = { input: { schemaVersion: 'fams.role-allocation.v1', accountId, sourceSnapshotId: 'synthetic-s0',
    expectedRoleVersion: 0, reason: 'synthetic roles', sourceRef: source.sourceRef, sourceSha256: source.sourceSha256,
    rows: [{ ...row, roleId: 'linked', quantity: '4', managedSliceId: 's' },
      { ...row, roleId: 'unlinked', quantity: '2', managedSliceId: null }] }, version: 1, effectiveAt: now, contentHash: 'a'.repeat(64) }
  assert.equal(transitionQuantityNodes(ctx).find(row => row.key === residualKey)!.quantity, '2')
})
check('SB-07-unknown-old-owner-blocks-only-related-holding', () => {
  assert.equal(projectTransitionConstraints(context(), [obligation({ nodeKey: null })], []).holdings[0].sellableLowerBound, null)
})
check('SB-08-cash-guard-deduplicates-economic-part', () => {
  const guard = { key: 'sale30', amount: '30', alreadyExcluded: false, reason: 'pending sale' }
  assert.equal(transitionCashLowerBound('130', [guard, guard]).usableAmount, '100')
  assert.equal(transitionCashLowerBound('100', [{ ...guard, alreadyExcluded: true }]).usableAmount, '100')
  assert.equal(transitionCashLowerBound('130', [guard, { ...guard, amount: '29' }]).usableAmount, null)
})
check('SB-08-credit-first-protects-source-and-destination', () => {
  const guard = { key: 'transfer80', amount: '80', alreadyExcluded: false, reason: 'unmatched transfer' }
  assert.equal(transitionCashLowerBound('100', [guard]).usableAmount, '20')
  assert.equal(transitionCashLowerBound('80', [guard]).usableAmount, '0')
  assert.equal(transitionCashLowerBound('20', [{ ...guard, alreadyExcluded: true }]).usableAmount, '20')
})
check('SB-08-unknown-cost-is-not-zero', () => {
  assert.equal(transitionCashLowerBound('100', [{ key: 'unknown', amount: null, alreadyExcluded: false,
    reason: 'TRANSITION_CASH_PROOF_REQUIRED' }]).usableAmount, null)
})
check('SB-09-funding-family-stable-across-snapshot-evidence-pins', () => {
  const stable = { batchRef: batchA, instanceId: 'instance', strategyReleaseId: 'research-release',
    releaseArtifactSha256: 'a'.repeat(64), planningPurposeId: 'purpose', sourceFamilyId: 'family' }
  const s0 = { ...stable, snapshotVersion: 1, evidenceSha256: 'b'.repeat(64) }
  const s1 = { ...stable, snapshotVersion: 2, evidenceSha256: 'c'.repeat(64) }
  assert.equal(fundingFamilyKey(s0), fundingFamilyKey(s1))
  assert.notEqual(fundingFamilyKey(stable), fundingFamilyKey({ ...stable, batchRef: batchB }))
})
check('SB-09-same-scope-batches-release-selects-B-not-A', () => {
  const input = { principalId: principal, accountId, policyId: 'p', policyVersion: 1, holdingId: 'h',
    scope: { kind: 'unmanaged_residual' as const, quantity: '2' }, ruleId: 'r', selected: batchB, standaloneAllowed: true }
  const batches = [batchA, batchB].map((batchRef, index) => ({ batchRef, policyId: 'p', policyVersion: 1,
    holdingId: 'h', scope: input.scope, ruleId: 'r', purposeId: `purpose${index}` }))
  assert.deepEqual(resolveReleaseFundingBatch(input, batches), batchB)
  assert.throws(() => resolveReleaseFundingBatch({ ...input, selected: undefined }, batches), /TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
  assert.throws(() => resolveReleaseFundingBatch({ ...input, holdingId: 'wrong' }, batches))
  assert.equal(resolveReleaseFundingBatch({ ...input, selected: null }, batches), null)
  assert.throws(() => resolveReleaseFundingBatch({ ...input, selected: null, standaloneAllowed: false }, batches))
})
const eventBase = { obligationId: 'o', legId: 'l', brokerNamespace: 'synthetic-broker', market: 'CN', brokerOrderId: 'order',
  occurredAt: now, recordedAt: now, currency: 'CNY', source }
const events: TransitionEvent[] = [
  transitionEventSchema.parse({ ...eventBase, eventType: 'submitted', eventId: 'submitted', quantity: '5' }),
  transitionEventSchema.parse({ ...eventBase, eventType: 'fill', eventId: 'fill', brokerExecutionId: 'broker-fill',
    quantity: '2', gross: '30', fee: '0', tax: '0', net: '30' }),
  transitionEventSchema.parse({ ...eventBase, eventType: 'cancel', eventId: 'cancel', cancelId: 'broker-cancel', quantity: '3' }),
]
fixtureIdentity = { snapshot, source, events, batchA, batchB }
check('SB-08-same-settlement-id-in-two-namespaces-cannot-share-exclusion-proof',()=>{
  const ctx=context(),contexts=new Map([[accountId,ctx]])
  ctx.snapshot!.cash.availableAmount='130'
  const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'fill-B',brokerNamespace:'broker-B',
    brokerExecutionId:'fill-B',quantity:'2',gross:'30',fee:'0',tax:'0',net:'30'})
  const part={settlementPartId:'part-B',fillId:'fill-B',quantity:'2',gross:'30',fee:'0',tax:'0',net:'30'}
  const settledB=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'settled-B',brokerNamespace:'broker-B',
    settlementId:'shared-S',parts:[part]})
  const settledA=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'settled-A',brokerNamespace:'broker-A',
    settlementId:'shared-S',parts:[{...part,settlementPartId:'part-A',fillId:'fill-A'}]})
  assert.equal(fill.eventType,'fill');if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
  const pending={id:'o',events:[fill,settledA,settledB],includedFillIds:[transitionFillKey(fill)],settledFillIds:[]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  const proof={...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled' as const,withdrawableAmount:null,excludedSettlementIds:['shared-S'],
    unsettledSales:[{settlementId:'shared-S',net:'30',includedInAvailable:false,source}],validUntil:'2026-11-29T08:00:00Z'}
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:proof}
  const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:'130',obligations:[pending],parts:[],links:[],contexts,now:new Date(now)})
  assert.equal(project().usableAmount,null)
  pending.events=[fill,settledB]
  proof.unsettledSales[0].source={...source,sourceSha256:hash('external-bank-A'),rowId:'external-A-only'}
  assert.equal(project().usableAmount,null)
  proof.unsettledSales[0].source=source
  assert.equal(project().usableAmount,'130')
  proof.excludedSettlementIds=[];proof.unsettledSales[0].includedInAvailable=true
  assert.equal(project().usableAmount,'100')
  const included=transitionCoverageRowSchema.parse({kind:'included_fill',obligationId:'o',legId:'l',expectedVersion:1,
    snapshotId:ctx.snapshot!.snapshotId,eventId:fill.eventId,fillId:fill.brokerExecutionId,
    orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'2',gross:'30',fee:'0',tax:'0',net:'30',
    includedInHolding:true,cashLocation:'available',source})
  if(included.kind!=='included_fill')throw Error('SYNTHETIC_FILL_COVERAGE_REQUIRED')
  ctx.transitionFactCoverage!.rows=[included]
  assert.equal(project().usableAmount,'100')
  proof.unsettledSales[0].includedInAvailable=false
  assert.equal(project().usableAmount,null)
  included.cashLocation='not_included'
  assert.equal(project().usableAmount,'130')
  proof.unsettledSales[0].includedInAvailable=true
  assert.equal(project().usableAmount,null)
  ctx.transitionFactCoverage!.rows=[]
  const externalSource={...source,sourceSha256:hash('external-bank-A'),rowId:'external-A-only'}
  settledA.source=externalSource;pending.events=[fill,settledA,settledB]
  proof.unsettledSales=[{settlementId:'shared-S',net:'30',includedInAvailable:false,source:externalSource},
    {settlementId:'shared-S',net:'30',includedInAvailable:true,source}]
  assert.equal(project().usableAmount,'100')
  const prior={...proof,unsettledSales:[{settlementId:'shared-S',net:'30',includedInAvailable:true,source:externalSource}]}
  ctx.transitionUnresolvedCashProofs=[prior]
  pending.events=[fill,settledB];proof.unsettledSales=[{settlementId:'shared-S',net:'30',includedInAvailable:false,source}]
  proof.excludedSettlementIds=['shared-S']
  assert.equal(project().usableAmount,null)
})
check('SB-11-seven-five-two-three-leaves-unsubmitted-two', () => {
  const state = foldTransitionObligation('7', '0', events)
  assert.equal(state.unsubmittedQuantity, '2'); assert.equal(state.openQuantity, '0'); assert.equal(state.closed, false)
  const closed = foldTransitionObligation('7', '2', events, new Set(['broker-fill']), new Set(['broker-fill']))
  assert.equal(closed.closed, true); assert.deepEqual(closed.blockers, [])
})
check('SB-11-fill-first-is-retained-pending-not-fake-submitted', () => {
  const state = foldTransitionObligation('7', '0', [events[1]])
  assert.equal(state.filledQuantity, '2'); assert.equal(state.submittedQuantity, '0')
  assert(state.blockers.includes('TRANSITION_RECONCILIATION_REQUIRED')); assert.equal(state.closed, false)
})
check('SB-11-same-broker-fact-replay-not-second-fill', () => {
  const repeated = { ...events[1], eventId: 'replay', recordedAt: '2026-11-29T08:00:00Z' } as TransitionEvent
  const state = foldTransitionObligation('7', '0', [...events, repeated])
  assert.equal(state.filledQuantity, '2'); assert.equal(state.uncoveredFillQuantity, '2')
})
check('SB-07-conflicting-order-owner-rejected', () => {
  const first = obligation({ unsubmittedQuantity: '0', openOrders: [{ orderKey: 'same', quantity: '2' }] })
  assert.throws(() => projectTransitionConstraints(context(), [first, { ...first, id: 'second', nodeKey: rootKey }], []), /BROKER_ORDER_IDENTITY_CONFLICT/)
})

for(const proofNet of ['30','29'])check('SB-08-null-fill-net-settlement-proof-'+proofNet,()=>{
  const ctx=context(),fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'null-net-fill',
    brokerExecutionId:'null-net-fill',quantity:'2',gross:'30',fee:null,tax:null,net:null})
  if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
  const settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'net-settlement',settlementId:'net-settlement',
    parts:[{settlementPartId:'net-part',fillId:fill.brokerExecutionId,quantity:'2',gross:'30',fee:'0',tax:'0',net:'30'}]})
  const pending={id:'net-obligation',events:[fill,settled],includedFillIds:[transitionFillKey(fill)],
    settledFillIds:[transitionFillKey(fill)]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.snapshot!.cash.availableAmount='130'
  const proof={...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled' as const,withdrawableAmount:'130',excludedSettlementIds:[],
    unsettledSales:[{settlementId:'net-settlement',net:proofNet,includedInAvailable:true,source}],validUntil:'2026-11-29T08:00:00Z'}
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:proof}
  const result=projectTransitionCash({accountId,context:ctx,baseUsableAmount:'130',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)})
  assert.equal(result.usableAmount,proofNet==='30'?'130':null)
  if(proofNet==='30'){
    const ambiguous=transitionEventSchema.parse({...settled,eventId:'other-net-settlement',settlementId:'other-net-settlement'})
    pending.events.push(ambiguous)
    assert.equal(projectTransitionCash({accountId,context:ctx,baseUsableAmount:'130',obligations:[pending],parts:[],links:[],
      contexts:new Map([[accountId,ctx]]),now:new Date(now)}).usableAmount,null)
  }
})

check('SB-08-settlement-cannot-precede-its-fill-inside-one-millisecond',()=>{
  const ctx=context(),early='2026-11-29T06:59:59.0001Z',cashAt='2026-11-29T06:59:59.0005Z',late='2026-11-29T06:59:59.0009Z'
  const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'causal-fill',brokerExecutionId:'causal-fill',
    quantity:'2',gross:'30',fee:'0',tax:'0',net:'30',occurredAt:late})
  if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
  const settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'causal-settlement',settlementId:'causal-settlement',occurredAt:early,
    parts:[{settlementPartId:'causal-part',fillId:fill.brokerExecutionId,quantity:'2',gross:'30',fee:'0',tax:'0',net:'30'}]})
  const pending={id:'causal-obligation',events:[fill,settled],includedFillIds:[transitionFillKey(fill)],settledFillIds:[transitionFillKey(fill)]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.snapshot!.asOf='2026-11-29T06:59:59.0011Z';ctx.snapshot!.cash.availableAmount='130';ctx.snapshot!.cash.asOf=cashAt
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:{
    ...source,asOf:cashAt,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled',withdrawableAmount:'130',excludedSettlementIds:[],
    unsettledSales:[{settlementId:'causal-settlement',net:'30',includedInAvailable:true,source}],validUntil:'2026-11-29T08:00:00Z'}}
  const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:'130',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)})
  assert.equal(project().usableAmount,null)
  fill.occurredAt='2026-11-29T06:59:59.0000Z'
  assert.equal(project().usableAmount,'130')
})
for(const included of [false,true])check('SB-08-unknown-net-physical-exclusion-'+included,()=>{
  const ctx=context(),fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'excluded-unknown-fill',
    brokerExecutionId:'excluded-unknown-fill',quantity:'2',gross:'30',fee:null,tax:null,net:null})
  if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
  const pending={id:'excluded-unknown',events:[fill],includedFillIds:[transitionFillKey(fill)],settledFillIds:[]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[
    transitionCoverageRowSchema.parse({kind:'included_fill',obligationId:pending.id,legId:'l',expectedVersion:1,
      snapshotId:ctx.snapshot!.snapshotId,eventId:fill.eventId,fillId:fill.brokerExecutionId,
      orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'2',gross:'30',fee:null,tax:null,net:null,
      includedInHolding:true,cashLocation:included?'available':'not_included',source})],cashProof:{
    ...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled',withdrawableAmount:'100',excludedSettlementIds:[],
    unsettledSales:[{settlementId:'excluded-unknown',net:null,includedInAvailable:included,source}],validUntil:'2026-11-29T08:00:00Z'}}
  const result=projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)})
  assert.equal(result.usableAmount,included?null:'100')
  const observation=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'excluded-unknown-observation',
    settlementId:'excluded-unknown',parts:[{settlementPartId:'excluded-unknown-part',fillId:fill.brokerExecutionId,
      quantity:'2',gross:'30',fee:null,tax:null,net:null}]})
  pending.events.push(observation)
  const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)})
  assert.equal(project().usableAmount,included?null:'100')
  if(!included&&observation.eventType==='settled'){
    observation.parts[0].gross='31'
    assert.equal(project().usableAmount,null)
    observation.parts[0].gross='30'
    pending.events.push(transitionEventSchema.parse({...observation,eventId:'ambiguous-excluded-observation',settlementId:'ambiguous-excluded'}))
    assert.equal(project().usableAmount,null)
  }
})

for(const localCount of [0,1,2])for(const total of ['30','40'])check('SB-08-excluded-partial-net-sum-'+total+'-local-'+localCount,()=>{
  const ctx=context(),fills=['one','two'].map(id=>transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'sum-'+id,
    brokerExecutionId:'sum-'+id,source:{...source,sourceSha256:hash('sum-'+id),rowId:'sum-'+id},quantity:'2',gross:'30',fee:null,tax:null,net:null}))
  const settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'sum-settled',settlementId:'sum-settled',
    parts:fills.map(fill=>({settlementPartId:fill.eventId,fillId:fill.eventType==='fill'?fill.brokerExecutionId:'invalid',quantity:'2',gross:'30',fee:null,tax:null,net:'20'}))})
  const pending={id:'sum-obligation',events:[...fills.slice(0,localCount),settled],includedFillIds:fills.slice(0,localCount).map(fill=>fill.eventType==='fill'?transitionFillKey(fill):'invalid'),
    settledFillIds:[]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:fills.slice(0,localCount).map(fill=>{
    if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
    return transitionCoverageRowSchema.parse({kind:'included_fill',obligationId:pending.id,legId:'l',expectedVersion:1,
      snapshotId:ctx.snapshot!.snapshotId,eventId:fill.eventId,fillId:fill.brokerExecutionId,orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),
      quantity:'2',gross:'30',fee:null,tax:null,net:null,includedInHolding:true,cashLocation:'not_included',source:fill.source})
  }),cashProof:{...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled',withdrawableAmount:'100',excludedSettlementIds:[],
    unsettledSales:[{settlementId:'sum-settled',net:total,includedInAvailable:false,source}],validUntil:'2026-11-29T08:00:00Z'}}
  assert.equal(projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)}).usableAmount,total==='30'?null:'100')
  assert(fills.every(fill=>fill.eventType==='fill'&&fill.net===null))
})

for(const splitObservations of [false,true])for(const secondNet of ['20','25',null])check(
  'SB-08-settlement-part-cannot-rebind-fill-'+splitObservations+'-'+secondNet,()=>{
  const ctx=context(),settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'identity-S',settlementId:'identity-S',
    parts:[{settlementPartId:'P',fillId:'A',quantity:'2',gross:'30',fee:null,tax:null,net:'20'},
      {settlementPartId:'Q',fillId:'B',quantity:'2',gross:'30',fee:null,tax:null,net:secondNet}]})
  if(settled.eventType!=='settled')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
  const events:TransitionEvent[]=splitObservations?[
    {...settled,parts:[settled.parts[0]]},
    {...settled,eventId:'identity-S-later',parts:[settled.parts[1]]},
  ]:[settled]
  const pending={id:'identity-obligation',events,includedFillIds:[],settledFillIds:[]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:{
    ...source,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:'tradeable_includes_unsettled',withdrawableAmount:'100',excludedSettlementIds:[],
    unsettledSales:[{settlementId:'identity-S',net:secondNet==='25'?'45':'40',includedInAvailable:false,source}],validUntil:'2026-11-29T08:00:00Z'}}
  const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)})
  assert.equal(project().usableAmount,'100')
  assert(transitionSettlementPartsConsistent(events))
  const last=events[events.length-1]
  if(last.eventType!=='settled')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
  last.parts[last.parts.length-1].settlementPartId='P'
  assert.equal(project().usableAmount,null)
  assert(!transitionSettlementPartsConsistent(events))
  if(!splitObservations)assert(!transitionEventSchema.safeParse(last).success)
})

check('SB-08-part-identity-merges-known-fields-before-fill-buckets',()=>{
  const observation=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'part-fields',settlementId:'part-fields',
    parts:[{settlementPartId:'P',fillId:'A',quantity:'2',gross:'30',fee:null,tax:null,net:null}]})
  if(observation.eventType!=='settled')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
  const known=structuredClone(observation);known.eventId='part-fields-known';known.parts[0].net='20'
  assert(transitionSettlementPartsConsistent([observation,known,structuredClone(known)]))
  for(const field of ['quantity','gross','fee','tax','net'] as const){
    const previous=structuredClone(known),conflict=structuredClone(known)
    previous.parts[0][field]='1';conflict.parts[0][field]='2'
    assert(!transitionSettlementPartsConsistent([previous,observation,conflict]))
  }
  const independent=structuredClone(known);independent.parts[0].fillId='B'
  independent.brokerNamespace='independent-broker'
  assert(transitionSettlementPartsConsistent([known,independent]))
  independent.brokerNamespace=known.brokerNamespace;independent.settlementId='independent-settlement'
  assert(transitionSettlementPartsConsistent([known,independent]))
})

for(const dependent of [false,true])check('SB-08-legacy-part-conflict-cash-dependency-'+dependent,()=>{
  const ctx=context(),settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'legacy-S',settlementId:'legacy-S',
    parts:[{settlementPartId:'P',fillId:'A',quantity:'2',gross:'30',fee:null,tax:null,net:'20'},
      {settlementPartId:'Q',fillId:'B',quantity:'2',gross:'30',fee:null,tax:null,net:'25'}]})
  if(settled.eventType!=='settled')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
  settled.parts[1].settlementPartId='P'
  const pending={id:'legacy-bad',events:[settled],includedFillIds:[],settledFillIds:[]} as unknown as Parameters<typeof projectTransitionCash>[0]['obligations'][number]
  ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,rows:[],cashProof:{
    ...source,sourceSha256:hash('independent-bank'),rowId:'independent-bank',
    snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
    availableBasis:dependent?'tradeable_includes_unsettled':'settled_exclusive',withdrawableAmount:'100',
    excludedSettlementIds:dependent?[]:['legacy-S'],
    unsettledSales:dependent?[{settlementId:'legacy-S',net:'45',includedInAvailable:true,source}]:[],validUntil:'2026-11-29T08:00:00Z'}}
  assert.equal(projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
    contexts:new Map([[accountId,ctx]]),now:new Date(now)}).usableAmount,dependent?null:'100')
  assert(!transitionSettlementPartsConsistent(pending.events))
  if(!dependent){
    const proof=ctx.transitionFactCoverage.cashProof!
    const project=()=>projectTransitionCash({accountId,context:ctx,baseUsableAmount:'100',obligations:[pending],parts:[],links:[],
      contexts:new Map([[accountId,ctx]]),now:new Date(now)}).usableAmount
    proof.excludedSettlementIds=[];assert.equal(project(),null)
    proof.excludedSettlementIds=['legacy-S'];proof.validUntil=now;assert.equal(project(),null)
    proof.validUntil='2026-11-29T08:00:00Z';proof.sourceSha256=source.sourceSha256;proof.rowId=source.rowId
    assert.equal(project(),null)
    proof.sourceSha256=hash('independent-bank');proof.rowId='independent-bank';assert.equal(project(),'100')
    const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'legacy-local-fill',brokerExecutionId:'A',
      quantity:'2',gross:'30',fee:'5',tax:'5',net:'20'})
    if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
    pending.events.push(fill)
    for(const cashLocation of ['not_included','inTransit','available'] as const){
      ctx.transitionFactCoverage.rows=[transitionCoverageRowSchema.parse({kind:'included_fill',obligationId:pending.id,legId:'l',expectedVersion:1,
        snapshotId:ctx.snapshot!.snapshotId,eventId:fill.eventId,fillId:'A',orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),
        quantity:'2',gross:'30',fee:'5',tax:'5',net:'20',includedInHolding:true,cashLocation,source})]
      assert.equal(project(),cashLocation==='available'?null:'100')
    }
    pending.settledFillIds=[transitionFillKey(fill)]
    assert.equal(project(),null)
  }
})

check('SB-09-run-funding-resolves-identity-not-current-evidence',()=>{
  const stable={batchRef:{principalId:principal,sourceAccountId:accountId,fundingBatchId:'A'},instanceId:'instance',
    strategyReleaseId:'release',releaseArtifactSha256:hash('artifact'),planningPurposeId:'purpose-A',sourceFamilyId:hash('family')}
  const binding={...stable,id:'binding-A',policyId:'policy',policyVersion:1,familyKey:fundingFamilyKey(stable),createdAt:now,
    seedRunId:'seed',seedRunSha256:hash('seed')}
  const input={principalId:principal,instanceId:'instance',strategyReleaseId:'release',releaseArtifactSha256:hash('artifact'),
    sourceFamilyId:hash('family'),activeBindingIds:['binding-A'],selection:null as {bindingId:string;fundingBatchRef:FundingBatchRef}|null}
  assert.equal(resolveTransitionRunFunding(input,[binding])!.id,binding.id)
  const second={...binding,id:'binding-B',batchRef:{...binding.batchRef,fundingBatchId:'B'},planningPurposeId:'purpose-B'}
  second.familyKey=fundingFamilyKey(second)
  const many={...input,activeBindingIds:[binding.id,second.id]}
  assert.throws(()=>resolveTransitionRunFunding(many,[binding,second]),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
  assert.equal(resolveTransitionRunFunding({...many,selection:{bindingId:binding.id,fundingBatchRef:binding.batchRef}},[binding,second])!.id,binding.id)
  assert.throws(()=>resolveTransitionRunFunding({...many,selection:{bindingId:binding.id,fundingBatchRef:second.batchRef}},[binding,second]),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
  assert.throws(()=>resolveTransitionRunFunding({...input,strategyReleaseId:'changed-release'},[binding]),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
  assert.throws(()=>resolveTransitionRunFunding({...input,releaseArtifactSha256:null},[binding]),/FUNDING_BINDING_SOURCE_REQUIRED/)
  assert.throws(()=>resolveTransitionRunFunding(input,[{...binding,familyKey:hash('forged')}]),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
  assert.equal(resolveTransitionRunFunding({...input,instanceId:'independent'},[binding]),null)
  assert.throws(()=>resolveTransitionRunFunding({...input,activeBindingIds:[],selection:{bindingId:binding.id,fundingBatchRef:binding.batchRef}},[binding]),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
})

if(scope==='transaction'||scope==='directive'||scope==='profit'||scope==='transfer'||scope==='functional'){
  const {makeCandidateFixture}=await import('./verify-two-strategy-decisions.js')
  const {AccountRepository}=await import('../../src/platform/account-context/repository.js')
  const {TwoStrategyApplicationService}=await import('../../src/services/investment-workflow/twoStrategyApplicationService.js')
  const {createPlatformCandidate}=await import('../../src/routes/platformWorkflow.js')
  const {createNormalStdioProxy}=await import('../../src/platform/account-context/normalStdioProxy.js')
  const f=await makeCandidateFixture('transition-policy-transaction','12',undefined,true)
  const account='account-b'
  const asyncCheck=async(id:string,work:()=>Promise<void>)=>{
    if(scope==='functional'&&!id.startsWith('SB-functional-'))return
    if(scope==='directive'&&!id.startsWith('SB-09-directive-'))return
    if(scope==='profit'&&!id.startsWith('SB-09-lot-profit-'))return
    if(scope==='transfer'&&!id.startsWith('SB-09-transfer-funding-'))return
    try{await work();checks.push({id,status:'passed'})}
    catch(error){checks.push({id,status:'failed',error:error instanceof Error?error.stack:String(error)})}
  }
  const seedSource={...source,asOf:f.service.clock().toISOString()}
  const policy=transitionPolicySchema.parse({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,
    templateRefs:[],scope:[{holdingId:'holding-1',roleId:null}],
    releaseRules:[{ruleId:'release-rule',reasonType:'user_selected_release',holdingIds:['holding-1'],maximumQuantity:'2',
      limitPrice:null,minimumNetProfit:null,...seedSource}],
    fundingBatches:['A','B'].map(batchLocalId=>({batchLocalId,sourceAccountId:account,releaseRuleId:'release-rule',
      scope:{kind:'unmanaged_residual',quantity:'2'},purposeId:'purpose-'+batchLocalId,existingBatchRef:null})),
    runFundingBindings:[],targets:[10,30,30,30].map((weightPercent,index)=>({layer:'terminal',budgetKey:'permanent_portfolio',
      bucket:['cash','gold','bond','equity'][index],currency:'CNY',amount:null,priority:null,weightPercent})),
    cashBufferAmount:null,completionTolerance:null,rules:[],effectiveFrom:'2026-11-22T00:00:00Z',
    validUntil:'2026-12-31T00:00:00Z',...seedSource})
  const request=async(action:string,payload:unknown,confirmed=false)=>{
    const ctx=await f.repository.read(f.principal.principalId,account)
    return {schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
      idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
      confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
  }
  const count=async()=>f.client.$queryRawUnsafe<Array<{kind:string;entityId:string;dataJson:string}>>(
    'SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',f.principal.principalId)
  let firstDraft:any,staleDraft:any,confirmation:any,firstPolicy:any,planDraft:any,planResult:any,planCommand:any
  fixtureIdentity = { policy, seedSource, seedContext: await f.repository.read(f.principal.principalId, account) }
  try{
    await asyncCheck('SB-functional-transfer-destination-binding-and-zero-cash-intent',async()=>{
      const q=await makeCandidateFixture('transition-functional-transfer','12',undefined,true)
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const state=await q.repository.read(q.principal.principalId,account)
        return await q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,
          action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:state.snapshotVersion,
          expectedSliceVersion:state.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as any
      }
      try{
        const policyDraft=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
        const confirmed=await send('confirmTransitionPolicy',{draftId:policyDraft.draft.id},true)
        const baseline=await q.repository.read(q.principal.principalId,account)
        const targetBefore=await q.repository.read(q.principal.principalId,'account-a')
        const beforeRead=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId)
        const read=await q.service.getTransition(q.principal,account)
        assert.equal(read.comparison!.rows.length,policy.targets.length)
        assert(read.comparison!.rows.every(row=>row.currentAmount===null&&row.blockers.includes('BUCKET_LOOKTHROUGH_REQUIRED')))
        assert(read.nextActions.every(row=>row.selection?.kind!=='funding_intent'),'a terminal target without an implementation stage is not current funding authority')
        assert(read.referenceSteps.every(row=>!row.blockers.includes('TRANSITION_POLICY_REQUIRED')))
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),baseline)
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId),beforeRead)
        const preview=async(targetAccountId:string|null,targetWorkbench='alipay')=>send('previewTransitionPlan',{
          intent:'propose',expectedPlanHeadVersion:baseline.transitionManagement!.planHeadVersion,
          supersedesPlanId:baseline.transitionManagement!.planHeadId,policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,
          selection:[{kind:'transfer_intent',stepId:'transfer',targetAccountId,targetWorkbench,amount:null,currency:'CNY',dependsOnStepIds:[]}]})
        const decide=(draft:any)=>send('decideTransitionPlan',{draftId:draft.id,decision:'accept_subset',selectedStepIds:['transfer'],
          withdrawals:[],reason:'synthetic target binding control'},true)
        for(const [target,code] of [[null,'TRANSFER_TARGET_ACCOUNT_REQUIRED'],['unbound-account','TRANSFER_TARGET_BINDING_REQUIRED']] as const){
          if(target)(q.principal.accountIds as Set<string>).add(target)
          const pending=await preview(target)
          assert.equal(pending.steps[0].readiness,'conditional',JSON.stringify(pending.steps))
          assert(pending.steps[0].blockers.includes(code))
          const before=await q.repository.read(q.principal.principalId,account)
          await assert.rejects(decide(pending.draft),new RegExp(code))
          assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        }
        await assert.rejects(preview('not-authorized'),/ACCOUNT_MISMATCH/)
        await assert.rejects(preview(account,'tonghuashun'),/TRANSFER_ACCOUNT_CONFLICT/)
        await assert.rejects(preview('account-a','hk_us'),/TRANSFER_WORKBENCH_MISMATCH/)
        const ready=await preview('account-a')
        assert.deepEqual(ready.comparison,read.comparison,'GET and preview share the same versioned comparison')
        assert.equal(ready.steps[0].readiness,'ready',JSON.stringify(ready.steps))
        assert.deepEqual(ready.effects,{bankBalanceChange:'0',holdingQuantityChange:'0',reservedQuantity:'0'})
        const fixed='synthetic-fixed-transfer-target'
        ;(q.principal.accountIds as Set<string>).add(fixed)
        ;(q.sources as PlanningSources).accountBindings=[{principalId:q.principal.principalId,accountId:fixed,
          accountGroup:'alipay',currency:'HKD',source:'fixed_observation',validUntil:Date.parse('2026-12-31T00:00:00Z')}]
        const currencyDraft=await preview(fixed)
        assert.equal(currencyDraft.steps[0].transferTarget.currency,'HKD')
        ;((q.sources as PlanningSources).accountBindings![0] as {currency:string}).currency='USD'
        const beforeCurrencyDrift=await q.repository.read(q.principal.principalId,account)
        await assert.rejects(decide(currencyDraft.draft),/VERSION_CONFLICT/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeCurrencyDrift)
        const refreshed=await preview(fixed)
        assert.equal(refreshed.steps[0].transferTarget.currency,'USD')
        assert.notEqual(refreshed.steps[0].evidenceSha256,currencyDraft.steps[0].evidenceSha256)
        ;(q.sources as PlanningSources).accountBindings=[{principalId:q.principal.principalId,accountId:'account-a',
          accountGroup:'tonghuashun',currency:'CNY',source:'fixed_observation',validUntil:Date.parse('2026-12-31T00:00:00Z')}]
        const conflicted=await preview('account-a')
        assert.equal(conflicted.steps[0].readiness,'conditional')
        assert(conflicted.steps[0].blockers.includes('TRANSFER_TARGET_BINDING_REQUIRED'))
        const beforeDrift=await q.repository.read(q.principal.principalId,account)
        await assert.rejects(decide(ready.draft),/VERSION_CONFLICT/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeDrift)
        ;(q.sources as PlanningSources).accountBindings=[]
        await decide(ready.draft)
        const after=await q.repository.read(q.principal.principalId,account)
        assert.equal(after.transitionManagement!.planHeadVersion,baseline.transitionManagement!.planHeadVersion+1)
        assert.deepEqual(after.snapshot,baseline.snapshot)
        assert.deepEqual(await q.repository.read(q.principal.principalId,'account-a'),targetBefore)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-obligation')).length,0)
      }finally{await q.close()}
    })
    await asyncCheck('SB-functional-accepted-transfer-target-guards-fact-pairing-and-legacy-compatibility',async()=>{
      const q=await makeCandidateFixture('transition-functional-transfer-pair','12',undefined,true)
      const targetAccount='account-a'
      const command=async(accountId:string,action:string,payload:unknown,confirmed=false)=>{
        const state=await q.repository.read(q.principal.principalId,accountId)
        return {schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:state.snapshotVersion,expectedSliceVersion:state.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const send=async(accountId:string,action:string,payload:unknown,confirmed=false)=>q.service.mutate(q.principal,
        await command(accountId,action,payload,confirmed)) as Promise<any>
      const blank=async(accountId:string)=>({snapshot:null,expectedObligationVersions:[],events:[],cashProof:null,transferParts:[],transferLinks:[],
        coverage:{baselineSnapshotVersion:(await q.repository.read(q.principal.principalId,accountId)).snapshotVersion,
          sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}})
      const reconcile=async(accountId:string,payload:unknown)=>{
        const pending=await send(accountId,'previewTransitionReconciliation',payload)
        return send(accountId,'confirmTransitionReconciliation',{draftId:pending.draft.id},true)
      }
      try{
        // Disposable fixture fault controls only; never rewrite a real accepted plan.
        await q.repository.command(q.principal.principalId,await command(targetAccount,'previewFacts',{syntheticCurrencySeed:true}) as any,async(_tx,ctx)=>{
          ctx.snapshot!.currency='USD';return {syntheticCurrencySeed:true}
        })
        const policyDraft=await send(account,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy})
        const acceptedPolicy=await send(account,'confirmTransitionPolicy',{draftId:policyDraft.draft.id},true)
        const preview=await send(account,'previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:0,supersedesPlanId:null,
          policyId:acceptedPolicy.policy.id,policyVersion:acceptedPolicy.policy.version,
          selection:[{kind:'transfer_intent',stepId:'transfer',targetAccountId:targetAccount,targetWorkbench:'alipay',amount:'1',currency:'CNY',dependsOnStepIds:[]}]})
        const accepted=await send(account,'decideTransitionPlan',{draftId:preview.draft.id,decision:'accept_subset',selectedStepIds:['transfer'],withdrawals:[],reason:'synthetic pairing'},true)
        assert.equal(accepted.plan.steps[0].transferTarget.currency,'USD')
        const sourceCut=await q.repository.read(q.principal.principalId,account),targetCut=await q.repository.read(q.principal.principalId,targetAccount)
        const stamp=q.service.clock().toISOString(),fx={baseCurrency:'CNY',quoteCurrency:'USD',rate:'1',asOf:stamp,
          sourceRef:'synthetic-pair-fx',sourceSha256:hash('synthetic-pair-fx'),rowId:'synthetic-pair-fx'}
        q.sources.verifiedArtifacts.set(fx.sourceRef,hash(fx))
        const part=(accountId:string,direction:'debit'|'credit',ctx:AccountContext)=>transferPartSchema.parse({
          transferNamespace:'synthetic-pair-bank',transferRef:'synthetic-pair',partId:direction,direction,principalId:q.principal.principalId,
          accountId,counterpartyAccountId:direction==='debit'?targetAccount:account,currency:ctx.snapshot!.currency,gross:'1',fee:'0',net:'1',
          occurredAt:stamp,asOf:stamp,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,includedInBalance:true,
          withdrawableProofRef:direction==='credit'?'synthetic-pair-available':null,fx,supersedesPartId:null,fundingBatchRef:null,
          sourceRef:'synthetic-pair-'+direction,sourceSha256:hash('synthetic-pair-'+direction),rowId:direction})
        const debit=part(account,'debit',sourceCut),credit=part(targetAccount,'credit',targetCut)
        await reconcile(account,{...await blank(account),transferParts:[debit]})
        await reconcile(targetAccount,{...await blank(targetAccount),transferParts:[credit]})
        q.sources.verifiedArtifacts.set(credit.withdrawableProofRef!,hash(transitionAvailabilityClaim(credit,targetCut)))
        const link={intentPlanId:accepted.plan.id,intentStepId:'transfer',debit,credit,
          expectedSourceSnapshotVersion:sourceCut.snapshotVersion,expectedTargetSnapshotVersion:targetCut.snapshotVersion}
        const stored=await q.repository.entity<any>(q.principal.principalId,account,'transition-plan',accepted.plan.id)
        const replacePin=(pin:unknown)=>q.client.$executeRawUnsafe(
          "UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-plan' AND entityId=?",
          JSON.stringify({...stored,steps:stored.steps.map((step:any)=>({...step,transferTarget:pin}))}),q.principal.principalId,account,stored.id)
        const contexts=await Promise.all([q.repository.read(q.principal.principalId,account),q.repository.read(q.principal.principalId,targetAccount)])
        const protectedBefore=(await q.service.getTransition(q.principal,targetAccount)).sharedCash
        for(const changed of [{...stored.steps[0].transferTarget,currency:'HKD'},
          {...stored.steps[0].transferTarget,accountId:'other'}, {...stored.steps[0].transferTarget,workbench:'tonghuashun'}]){
          await replacePin(changed)
          await assert.rejects(reconcile(account,{...await blank(account),transferLinks:[link]}),/TRANSFER_INTENT_TARGET_CHANGED/)
          assert.deepEqual(await Promise.all([q.repository.read(q.principal.principalId,account),q.repository.read(q.principal.principalId,targetAccount)]),contexts)
          assert.deepEqual((await q.service.getTransition(q.principal,targetAccount)).sharedCash,protectedBefore)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-transfer-link')).length,0)
        }
        await replacePin(undefined)
        const legacy=await send(account,'previewTransitionReconciliation',{...await blank(account),transferLinks:[link]})
        assert(legacy.draft,'historical no-pin intent retains the existing pairing path')
        await replacePin(stored.steps[0].transferTarget)
        await reconcile(account,{...await blank(account),transferLinks:[link]})
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-transfer-link')).length,1)
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,sourceCut.snapshot)
        assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,targetCut.snapshot)
        assert.equal((await q.service.getTransition(q.principal,targetAccount)).sharedCash.usableForTransition,'100')
      }finally{await q.close()}
    })
    await asyncCheck('SB-functional-approved-lookthrough-release-settlement-successor-without-old-plan-rewrite',async()=>{
      const {adoptSyntheticLegacySlices}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-functional-bucket-release','10',undefined,true),account='account-b'
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const state=await q.repository.read(q.principal.principalId,account)
        return await q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,
          action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:state.snapshotVersion,
          expectedSliceVersion:state.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as any
      }
      try{
        await adoptSyntheticLegacySlices(q,account)
        const initial=await q.repository.read(q.principal.principalId,account),instance=Object.values(initial.instances!)[0]
        const allocation=await send('previewAssignment',{sourceSnapshotId:initial.snapshot!.snapshotId,reason:'synthetic transition residual two',
          allocations:initial.assignment!.allocations.map(row=>({...row,instanceId:instance.instanceId,allocatedQuantity:'8',managedEffectiveFrom:initial.snapshot!.asOf}))})
        await send('confirmAssignment',{draftId:allocation.draft.id},true)
        const roleState=await q.repository.read(q.principal.principalId,account),stamp=q.service.clock().toISOString()
        const role=await send('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,sourceSnapshotId:roleState.snapshot!.snapshotId,
          expectedRoleVersion:roleState.roleVersion??0,reason:'synthetic transition budget attribution, not PP activation',sourceRef:seedSource.sourceRef,sourceSha256:seedSource.sourceSha256,
          rows:[{roleId:'synthetic-pp-transition',holdingId:'holding-1',expectedHoldingVersion:roleState.snapshot!.holdings[0].version,
            quantity:'2',role:'core',budgetStrategyKey:'permanent_portfolio',managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null}]})
        await send('confirmRoles',{draftId:role.draft.id},true)
        const publishValuation=async()=>{
          const ctx=await q.repository.read(q.principal.principalId,account),at=ctx.snapshot!.asOf,value=decimal(units(ctx.snapshot!.holdings[0].quantity)*6n)
          const digest=hash(['synthetic-approved-lookthrough-value',ctx.snapshot!.snapshotId,value])
          const draft=await send('previewValuation',{snapshotId:ctx.snapshot!.snapshotId,asOf:at,sourceRef:'synthetic-approved-lookthrough-value',sourceSha256:digest,
            rows:[{holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
              marketValue:value,cnyValue:value,fxSourceRef:null,observedAt:at,publishedAt:at,sourceSha256:digest}]})
          await send('confirmValuation',{draftId:draft.draft.id},true)
        }
        const publishTrustedLookthrough=async()=>{
          const ctx=await q.repository.read(q.principal.principalId,account),holding=ctx.snapshot!.holdings[0]
          const scope={principalId:q.principal.principalId,accountId:account,snapshotHash:hash(ctx.snapshot)}
          // This is an explicitly trusted synthetic source-port value, not research qualification or a real evidence artifact.
          const pp={scope,snapshotId:ctx.snapshot!.snapshotId,asOf:ctx.snapshot!.asOf,validityUntil:q.service.clock().getTime()+3600000,
            valuationSha256:ctx.valuation!.sourceSha256,stageInputSha256:hash(['synthetic-approved-lookthrough',ctx.snapshot!.snapshotId]),
            rows:[{holdingId:holding.holdingId,instrumentId:holding.assetId,version:holding.version,quantity:holding.quantity,basketQuantity:'8',
              sourceSha256:ctx.valuation!.rows[0].sourceSha256,amounts:{cash:'0',gold:ctx.valuation!.rows[0].cnyValue,bond:'0',equity:'0'}}]}
          ;(q.sources as PlanningSources).verifiedPlanning=new Map([['synthetic-approved-lookthrough',{
            scope,pp,useValidUntil:q.service.clock().getTime()+3600000,
          } as unknown as import('../../src/platform/account-context/normalSources.js').VerifiedPlanning]])
        }
        await publishValuation();await publishTrustedLookthrough()
        const policyInput={...policy,selectedStage:'synthetic-transition',scope:[{holdingId:'holding-1',roleId:'synthetic-pp-transition'}],
          fundingBatches:[],targets:[{layer:'implementation',budgetKey:'permanent_portfolio',bucket:'gold',currency:'CNY',amount:null,weightPercent:50,priority:null}]}
        const draft=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:policyInput})
        const confirmed=await send('confirmTransitionPolicy',{draftId:draft.draft.id},true)
        const before=await q.service.getTransition(q.principal,account)
        assert.equal(before.comparison!.rows[0].currentAmount,'12',JSON.stringify(before.comparison!.rows[0]));assert.equal(before.comparison!.rows[0].differenceAmount,'68')
        const current=await q.repository.read(q.principal.principalId,account)
        const evidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account)!)
        evidence.snapshotHash=hash(current.snapshot);evidence.asOf=stamp;evidence.risk.snapshotId=current.snapshot!.snapshotId
        evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,direction:'sell',holdingId:'holding-1',allocationSliceId:null,
          quantity:'1',price:'6',amount:'6',fee:'1'}));evidence.sourceSha256=hash(['synthetic-transition-release',evidence.engineOutput])
        evidence.executionTerms=evidence.executionTerms.map(row=>({...row,feeAmount:'1'}))
        q.sources.evidence.set('synthetic-transition-release',evidence)
        const release=await send('previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:before.planHeadVersion,
          supersedesPlanId:before.planHeadId,policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,selection:[{
            kind:'release',stepId:'synthetic-bucket-release',holdingId:'holding-1',expectedHoldingVersion:current.snapshot!.holdings[0].version,
            scope:{kind:'transition_role',roleId:'synthetic-pp-transition',roleVersion:current.roleVersion,quantity:'1'},ruleId:'release-rule',
            quantity:'1',limitPrice:null,reasonType:'user_selected_release',fundingBatchRef:null}]})
        assert.equal(release.steps[0].readiness,'ready',JSON.stringify(release.steps))
        const accepted=await send('decideTransitionPlan',{draftId:release.draft.id,decision:'accept_subset',selectedStepIds:['synthetic-bucket-release'],
          withdrawals:[],reason:'synthetic actual release then settlement'},true)
        const [obligation]=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
        const oldPlanHash=hash(accepted.plan),base=q.service.clock().getTime()
        const common={obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:'synthetic-release-broker',market:'CN',
          brokerOrderId:'synthetic-release-order',currency:'CNY',recordedAt:new Date(base+3000).toISOString()}
        const event=(id:string,offset:number)=>({eventId:id,occurredAt:new Date(base+offset).toISOString(),
          source:{...seedSource,sourceRef:'synthetic://bucket-release',rowId:id,asOf:new Date(base+offset).toISOString()}})
        const submitted=transitionEventSchema.parse({...common,...event('bucket-submit',1000),eventType:'submitted',quantity:'1'})
        const fill=transitionEventSchema.parse({...common,...event('bucket-fill',2000),eventType:'fill',brokerExecutionId:'bucket-fill',quantity:'1',gross:'6',fee:'1',tax:'0',net:'5'})
        const settled=transitionEventSchema.parse({...common,...event('bucket-settled',3000),eventType:'settled',settlementId:'bucket-settled',
          parts:[{settlementPartId:'bucket-part',fillId:'bucket-fill',quantity:'1',gross:'6',fee:'1',tax:'0',net:'5'}]})
        if(fill.eventType!=='fill'||settled.eventType!=='settled')throw Error('SYNTHETIC_RELEASE_EVENTS_REQUIRED')
        q.setClock(new Date(base+3000))
        const after=structuredClone(current.snapshot!);after.snapshotId='synthetic-released-and-settled';after.sourceSetSha256=hash(after.snapshotId)
        after.asOf=q.service.clock().toISOString();after.recordedAt=after.asOf;after.cash.asOf=after.asOf;after.cash.availableAmount='105'
        after.holdings[0].quantity='9';after.holdings[0].sellableQuantity='9';after.holdings[0].asOf=after.asOf
        const cover={obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:obligation.version,snapshotId:after.snapshotId}
        const payload={snapshot:after,expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:obligation.version}],
          events:[submitted,fill,settled],cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:current.snapshotVersion,
            sourceSetSha256:after.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-release'},
            originalRows:[],externalChanges:[],transitionRows:[{...cover,kind:'included_fill',eventId:fill.eventId,fillId:fill.brokerExecutionId,
              orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'1',gross:'6',fee:'1',tax:'0',net:'5',
              includedInHolding:true,cashLocation:'available',source:fill.source},
              {...cover,kind:'included_settlement',eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,cashLocation:'available',source:settled.source}]}}
        const reconciliation=await send('previewTransitionReconciliation',payload)
        await send('confirmTransitionReconciliation',{draftId:reconciliation.draft.id},true)
        assert.equal((await q.service.getTransition(q.principal,account)).comparison!.rows[0].differenceAmount,null,'old lookthrough cannot describe a new snapshot')
        await publishValuation();await publishTrustedLookthrough()
        const next=await q.service.getTransition(q.principal,account)
        assert.equal(next.comparison!.rows[0].currentAmount,'6');assert.equal(next.comparison!.rows[0].differenceAmount,'73.5')
        assert(next.nextActions.some(row=>row.selection?.kind==='funding_intent'&&row.selection.amount==='73.5'))
        assert.equal(next.current.cash!.availableAmount,'105')
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'transition-plan',accepted.plan.id)),oldPlanHash)
      }finally{await q.close()}
    })
    await asyncCheck('SB-functional-derived-intent-revalidates-valuation-and-keeps-manual-intent',async()=>{
      const {prepareSyntheticTransitionGroup}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-functional-derived','10',undefined,true)
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const state=await q.repository.read(q.principal.principalId,account)
        return await q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,
          action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:state.snapshotVersion,
          expectedSliceVersion:state.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as any
      }
      try{
        await prepareSyntheticTransitionGroup(q)
        const before=await q.repository.read(q.principal.principalId,account),read=await q.service.getTransition(q.principal,account)
        const action=read.nextActions.find(row=>row.selection?.kind==='funding_intent'&&row.selection.targetBudgetKey==='industry_etf_rotation_cn')!
        assert(action.selection?.kind==='funding_intent'&&action.selection.comparisonRef)
        const payload={intent:'propose',expectedPlanHeadVersion:read.planHeadVersion,supersedesPlanId:read.planHeadId,
          policyId:read.policy!.id,policyVersion:read.policy!.version,selection:[action.selection]}
        const preview=await send('previewTransitionPlan',payload)
        assert.equal(preview.steps[0].readiness,'ready')
        const valuation=structuredClone(before.valuation!)
        valuation.sourceSha256=hash('synthetic-new-same-snapshot-value');valuation.sourceRef='synthetic-new-same-snapshot-value'
        valuation.rows[0].marketValue='70';valuation.rows[0].cnyValue='70';valuation.rows[0].sourceSha256=valuation.sourceSha256
        const valuePreview=await send('previewValuation',valuation)
        await send('confirmValuation',{draftId:valuePreview.draft.id},true)
        const afterValue=await q.repository.read(q.principal.principalId,account)
        assert.equal(afterValue.snapshotVersion,before.snapshotVersion)
        await assert.rejects(send('decideTransitionPlan',{draftId:preview.draft.id,decision:'accept_subset',
          selectedStepIds:[action.selection.stepId],withdrawals:[],reason:'synthetic valuation drift'},true),/VERSION_CONFLICT/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),afterValue)
        const refresh=await q.service.getTransition(q.principal,account)
        const next=refresh.nextActions.find(row=>row.selection?.kind==='funding_intent'&&row.selection.targetBudgetKey==='industry_etf_rotation_cn')!
        assert.equal(next.selection?.kind==='funding_intent'?next.selection.amount:null,'30')
        const manual={kind:'funding_intent',stepId:'manual-intent',dependsOnStepIds:[],targetBudgetKey:'industry_etf_rotation_cn',amount:'7',currency:'CNY'}
        const manualPreview=await send('previewTransitionPlan',{...payload,selection:[manual]})
        await send('decideTransitionPlan',{draftId:manualPreview.draft.id,decision:'accept_subset',selectedStepIds:[manual.stepId],
          withdrawals:[],reason:'synthetic explicitly user-defined nonoccupying intent'},true)
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,afterValue.snapshot)
      }finally{await q.close()}
    })
    for(const originalKind of ['strategy','legacy'] as const)await asyncCheck('SB-09-lot-profit-original-HTTP-'+originalKind+'-without-qualified-strategy-and-realized-partial-cost',async()=>{
      const {adoptSyntheticLegacySlices}=await import('./sb-transition-fixture.js')
      const {loadNormalSources}=await import('../../src/platform/account-context/normalSources.js')
      const q=await makeCandidateFixture('transition-profit-http-'+originalKind,'10',undefined,true)
      const token='synthetic-profit-http-token',app=await createPlatformCandidate({application:q.service,grants:new Map([[token,q.principal]])})
      let originalInstanceId:string|undefined
      const request=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
        const state=await q.repository.read(q.principal.principalId,account)
        return {schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:state.snapshotVersion,expectedSliceVersion:state.sliceVersion,
          ...(instanceAction?{instanceId:originalInstanceId,expectedInstancePolicyVersion:state.instances![originalInstanceId!].policyVersion}:{}),
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const post=async(body:unknown)=>app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',
        headers:{authorization:'Bearer '+token,'content-type':'application/json'},payload:JSON.stringify(body)})
      const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
        const response=await post(await request(action,payload,confirmed,instanceAction))
        if(response.statusCode!==200)throw Error(response.json().code??response.body)
        return response.json() as any
      }
      try{
        for(const id of q.principal.accountIds)await adoptSyntheticLegacySlices(q,id)
        const initial=await q.repository.read(q.principal.principalId,account),instance=Object.values(initial.instances!)[0]
        const assignment=await send('previewAssignment',{sourceSnapshotId:initial.snapshot!.snapshotId,reason:'synthetic unmanaged profit2',
          allocations:initial.assignment!.allocations.map(row=>({...row,instanceId:instance.instanceId,allocatedQuantity:'8',managedEffectiveFrom:initial.snapshot!.asOf}))})
        await send('confirmAssignment',{draftId:assignment.draft.id},true);await adoptSyntheticLegacySlices(q,account)
        if(originalKind==='legacy'){
          const assigned=await q.repository.read(q.principal.principalId,account)
          const role=await send('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,
            sourceSnapshotId:assigned.snapshot!.snapshotId,expectedRoleVersion:assigned.roleVersion??0,
            reason:'synthetic managed swing eight with residual two',sourceRef:'synthetic-profit-swing-role',sourceSha256:hash('synthetic-profit-swing-role'),
            rows:[{roleId:'profit-swing-eight',holdingId:'holding-1',expectedHoldingVersion:assigned.snapshot!.holdings[0].version,
              quantity:'8',role:'swing',budgetStrategyKey:instance.strategyKey,managementState:'managed',
              managedSliceId:assigned.assignment!.allocations[0].sliceId,policyRef:null,policySha256:null}]})
          await send('confirmRoles',{draftId:role.draft.id},true)
        }
        const current=await q.repository.read(q.principal.principalId,account),holding=current.snapshot!.holdings[0],asOf=q.service.clock().toISOString()
        const {instanceView}=await import('../../src/platform/account-context/instances.js')
        const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
        const originalInstance=Object.values(current.instances!)[0];originalInstanceId=originalInstance.instanceId
        const oldKey=planningEvidenceKey(instanceView(current,originalInstance)),oldEvidence=structuredClone(q.sources.evidence.get(oldKey)!)
        const oldLeg={...oldEvidence.engineOutput.legs[0],id:'original-managed-sell-eight',direction:'sell' as const,
          holdingId:holding.holdingId,allocationSliceId:current.assignment!.allocations[0].sliceId,quantity:'8',amount:'48'}
        oldEvidence.engineOutput.legs=[oldLeg];oldEvidence.sourceSha256=hash('synthetic-original-managed-sale')
        q.sources.evidence.set(oldKey,oldEvidence)
        const valuation=await send('previewValuation',{snapshotId:current.snapshot!.snapshotId,asOf,
          sourceRef:'synthetic-mixed-profit-valuation',sourceSha256:hash('synthetic-mixed-profit-valuation'),rows:[{
            holdingId:holding.holdingId,expectedHoldingVersion:holding.version,assetId:holding.assetId,market:holding.market,currency:holding.currency,
            marketValue:'60',cnyValue:'60',fxSourceRef:null,observedAt:asOf,publishedAt:asOf,sourceSha256:hash('synthetic-mixed-profit-valuation')}]})
        await send('confirmValuation',{draftId:valuation.draft.id},true)
        const legacyLotRef='synthetic-profit-old-lot',legacyCostRef='synthetic-profit-old-cost'
        if(originalKind==='strategy'){
          const oldStarted=await send('startRun',{strategyKey:originalInstance.strategyKey},false,true)
          let oldRun:any
          for(let attempt=0;attempt<100;attempt++){
            oldRun=(await q.service.getRunV2(q.principal,account,originalInstance.instanceId,oldStarted.runId) as any).run
            if(!['queued','running'].includes(oldRun.status))break
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert.equal(oldRun.status,'succeeded',JSON.stringify(oldRun.blockers))
          await send('decidePlan',{runId:oldRun.id,decision:'accepted'},true,true)
        }else{
          const {legacyManualPlanSchema}=await import('../../src/platform/account-context/coreSwingContracts.js')
          const ref='synthetic-profit-legacy-plan',ruleRef=ref+'-rule',allocationRef=ref+'-exit-cost',ruleSha256=hash(ruleRef)
          for(const item of [ruleRef,legacyCostRef,allocationRef])q.sources.verifiedArtifacts.set(item,hash(item))
          const qualification=q.sources.qualifications.get(oldEvidence.qualificationId)!
          q.sources.qualifications.set(qualification.id,{...qualification,
            allowedCapabilities:[...qualification.allowedCapabilities,'legacy_volatility_overlay:'+ruleSha256]})
          const payload=legacyManualPlanSchema.parse({sourcePlanId:ref,accountId:account,instanceId:originalInstance.instanceId,
            roleId:'profit-swing-eight',holdingId:holding.holdingId,sourceSnapshotHash:hash(current.snapshot),ruleRef,ruleSha256,
            asOf,expiresAt:oldEvidence.expiresAt,coreDirective:'pending',sourceRef:ref,sourceSha256:hash(ref),
            legs:[{...oldLeg,sourceRef:ref+'-leg',sourceLegId:oldLeg.id,parentOrderId:null,lotRef:legacyLotRef}]})
          const lot={holdingId:holding.holdingId,quantity:'10',costAmount:'20',feeAmount:'1',requiredProfitAmount:'2',
            sourceRef:legacyCostRef,sourceSha256:hash(legacyCostRef)}
          const allocation={lotRef:legacyLotRef,quantity:'8',costAmount:'12',buyFeeAmount:'0',requiredProfitAmount:'1',
            sourceRef:allocationRef,sourceSha256:hash(allocationRef)}
          q.service.sources.legacyManualPlans=new Map([[ref,{payload,payloadHash:hash(payload),ownerRef:'synthetic-old-workflow-owner',
            allowedAccounts:[account],allowedInstances:[originalInstance.instanceId],instrumentIds:[holding.assetId],
            sourceSnapshotHash:hash(current.snapshot),roleVersion:current.roleVersion??0,ruleRef,ruleSha256,asOf,expiresAt:payload.expiresAt,
            lots:new Map([[legacyLotRef,lot]]),parentFills:new Map(),exitAllocations:new Map([[oldLeg.id,allocation]])}]])
          const preview=await send('previewCoordinatedPlan',{expectedRoleVersion:current.roleVersion??0,runRefs:[],
            legacyPlanRefs:[{ref,sha256:hash(payload)}],reason:'synthetic genuine legacy eight-share cost allocation'})
          assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination))
          await send('confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,reason:'synthetic accept old volatility source'},true)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'coordinated-plan')).length,1)
        }
        const [originalReservation]=await q.repository.entities<any>(q.principal.principalId,account,'reservation')
        assert.equal(originalReservation.legs[0].quantity,'8')
        if(originalKind==='legacy'){
          assert(originalReservation.parentPlanId)
          assert.equal(originalReservation.legSources[0].pairingEvidence.exitAllocation.costAmount,'12')
        }
        const originalReservationHash=hash(originalReservation),originalSource=originalReservation.legSources?.find((row:any)=>row.legId===originalReservation.legs[0].id)
          ??reservationLotSource(originalReservation,originalReservation.legs[0].id)
        q.sources.qualifications.clear()
        const evidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account)!)
        const sell={...evidence.engineOutput.legs[0],id:'profit-sell-two',holdingId:holding.holdingId,allocationSliceId:null,
          direction:'sell' as const,quantity:'2',price:'6',amount:'12',fee:'0'}
        evidence.engineOutput.legs=[sell];evidence.sourceSha256=hash('synthetic-profit-engine')
        evidence.executionTerms=evidence.executionTerms.map(row=>({...row,feeAmount:'0'}))
        q.sources.evidence.set('synthetic-profit-sell-two',evidence)
        const origin={...source,asOf},rule={...origin,ruleId:'profit-rule',reasonType:'profit_release' as const,
          holdingIds:[holding.holdingId],maximumQuantity:'4',limitPrice:'6',minimumNetProfit:'1'}
        q.sources.verifiedArtifacts.set(origin.sourceRef,origin.sourceSha256)
        const selectedPolicy=transitionPolicySchema.parse({...policy,scope:[{holdingId:holding.holdingId,roleId:null}],releaseRules:[rule],
          fundingBatches:[],runFundingBindings:[],asOf,sourceRef:origin.sourceRef,sourceSha256:origin.sourceSha256})
        const roots=lotProfitFixture().roots.map(root=>({...root,holdingId:holding.holdingId,assetId:holding.assetId,market:holding.market,currency:holding.currency,
          quantity:'10',costAmount:'20',buyFeeAmount:'1',requiredProfitAmount:originalKind==='legacy'?'2':'1',source:origin,
          legacyAliases:originalKind==='legacy'?[{lotRef:legacyLotRef,sourceRef:legacyCostRef,sourceSha256:hash(legacyCostRef)}]:[],
          legAllocations:[{sourceRef:originalSource.sourceRef,sourceSha256:originalSource.sourceSha256,sourceLegId:originalSource.sourceLegId,partIds:['c']}],
          parts:[{partId:'a',fromQuantity:'0',toQuantity:'1',costAmount:'4',buyFeeAmount:'0.5',requiredProfitAmount:'0.5',dividendAmount:'0',dividendBasis:'excluded',ownerScope:{kind:'unmanaged_residual'}},
            {partId:'b',fromQuantity:'1',toQuantity:'2',costAmount:'4',buyFeeAmount:'0.5',requiredProfitAmount:'0.5',dividendAmount:'0',dividendBasis:'excluded',ownerScope:{kind:'unmanaged_residual'}},
            {partId:'c',fromQuantity:'2',toQuantity:'10',costAmount:'12',buyFeeAmount:'0',requiredProfitAmount:originalKind==='legacy'?'1':'0',dividendAmount:'0',dividendBasis:'excluded',
              ownerScope:{kind:'managed_slice',sliceId:current.assignment!.allocations[0].sliceId,roleId:originalKind==='legacy'?'profit-swing-eight':null}}]}))
        const claims=new Map<string,LotProfitClaim>()
        const declaredEvents=new Map<string,string>();let sourceRevision=0
        const refreshSources=()=>{
          const root=`/work/candidate/profit-${originalKind}-fact-source-${++sourceRevision}`,input=root+'/input'
          mkdirSync(input,{recursive:true,mode:0o700})
          const instruments=[...q.sources.instruments.values()].map(({sourceSha256:_sha,...item})=>item)
          const leaf=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-account-fact-source.v1',principalId:q.principal.principalId,accountId:account,
            target:null,effectiveFrom:'2026-11-21T00:00:00Z',effectiveUntil:'2026-12-31T00:00:00Z',instruments,rolePolicyRefs:[],
            transitionPolicyRefs:[{ref:origin.sourceRef,sha256:origin.sourceSha256,purposes:['transition_policy','transition_release_rule']}],
            executionRefs:[...[...claims].map(([ref,claim])=>({ref,sha256:hash(claim)})),...[...declaredEvents].map(([ref,sha256])=>({ref,sha256}))],
            lotProfitClaims:[...claims].map(([ref,claim])=>({ref,claim}))}))
          const bytesSha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
          writeFileSync(input+'/facts.json',leaf,{flag:'wx',mode:0o400})
          const declaration=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:q.principal.principalId,
            userEvidenceRef:'synthetic-profit-fact-contract-not-real-data',allowedAccountIds:[account],allowedActions:['record_facts'],
            issuedAt:'2026-11-21T00:00:00Z',validUntil:'2026-12-31T00:00:00Z',
            inputFiles:[{path:'facts.json',bytes:leaf.length,sha256:bytesSha(leaf),role:'planning_input'}]}))
          writeFileSync(root+'/use.json',declaration,{flag:'wx',mode:0o400})
          const loaded=loadNormalSources({facts:[{root:input,declarationPath:root+'/use.json',declarationBytes:declaration.length,
            declarationSha256:bytesSha(declaration),expectedPrincipalId:q.principal.principalId,expectedAccountIds:[account],requiredUse:'record_facts'}],
            syntheticControl:true},q.service.clock()).planning
          assert.equal(loaded.factSources?.length,1,'actual normal fact loader accepted the exact hash-pinned synthetic source')
          const planningSources:PlanningSources=q.service.sources
          planningSources.factSources=loaded.factSources;planningSources.normalMode=true
        }
        const install=(ref:string,claim:LotProfitClaim)=>{
          claims.set(ref,lotProfitClaimSchema.parse(claim))
          refreshSources()
          return {ref,sha256:hash(claim)}
        }
        const rootKey=lotPhysicalKey(q.principal.principalId,account,roots[0] as LotProfitClaim['roots'][number])
        const makeClaim=(kind:'release'|'directive',targetId:string)=>lotProfitClaimSchema.parse({...lotProfitFixture(),kind,targetId,
          principalId:q.principal.principalId,accountId:account,holdingId:holding.holdingId,assetId:holding.assetId,market:holding.market,currency:holding.currency,
          snapshotId:current.snapshot!.snapshotId,snapshotVersion:current.snapshotVersion,sourceSetSha256:current.snapshot!.sourceSetSha256,
          holdingVersion:holding.version,roleVersion:current.roleVersion??0,sliceVersion:current.sliceVersion,ruleSha256:hash(rule),roots,
          selectedParts:['a','b'].map(partId=>({rootKey,partId})),asOf,
          execution:{evidenceSha256:hash(evidence),legId:sell.id,quantity:'2',price:'6',gross:'12',fee:'0',tax:'0'}})
        const claim=makeClaim('release','profit-A'),claimRef=install('synthetic-profit-A',claim)
        const mode=await q.service.getTransition(q.principal,account)
        const badDirective={directiveId:'profit-exit',holdingId:holding.holdingId,scope:{kind:'unmanaged_residual'},effect:'exit',reasonType:'profit_release',
          ruleRef:rule.ruleId,ruleSha256:hash(rule),...origin,effectiveFrom:selectedPolicy.effectiveFrom,validUntil:selectedPolicy.validUntil,
          releaseCondition:'synthetic explicit revocation',profitEvidence:claimRef}
        // Match the actual source cutoff before testing the wrong-purpose reference.
        badDirective.effectiveFrom=asOf
        await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:mode.modeVersion,expectedTransitionPolicyVersion:mode.policyVersion,
          policy:{...selectedPolicy,directives:[badDirective]}}),/LOT_PROFIT_SCOPE_MISMATCH/)
        const directiveClaim=makeClaim('directive','profit-exit'),directiveRef=install('synthetic-profit-directive',directiveClaim)
        const policyDraft=await send('previewTransitionPolicy',{expectedModeVersion:mode.modeVersion,expectedTransitionPolicyVersion:mode.policyVersion,
          policy:{...selectedPolicy,directives:[{...badDirective,profitEvidence:directiveRef,validUntil:directiveClaim.validUntil}]}})
        const acceptedPolicy=await send('confirmTransitionPolicy',{draftId:policyDraft.draft.id},true)
        assert.equal((await q.service.getTransition(q.principal,account)).directives[0].status,'active')
        const beforeChoices=await q.repository.read(q.principal.principalId,account)
        const choicesResponse=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+account,
          headers:{authorization:'Bearer '+token}})
        assert.equal(choicesResponse.statusCode,200,choicesResponse.body)
        const choice=choicesResponse.json().fundingChoices.find((row:any)=>row.lockedInput?.profitEvidence?.ref===claimRef.ref)
        assert(choice,'current admitted profit evidence is discoverable from the original GET: '+JSON.stringify(choicesResponse.json().fundingChoices))
        assert.equal(choice.status,'ready');assert.equal(choice.lockedInput.stepId,'profit-A')
        assert(Date.parse(choice.validUntil)<=q.service.clock().getTime()+300000,'long-lived cost proof cannot extend quote validity')
        assert.equal(choice.summary.costAmount,'8');assert.equal(choice.summary.buyFeeAmount,'1');assert.equal(choice.summary.netProfitLowerBound,'3')
        assert(!JSON.stringify(choice).includes('acquisitionEventId'),'GET does not expose a second raw cost ledger')
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeChoices,'choices are read-only, not reservations')
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-obligation')).length,0,'directive itself never reserves cost or quantity')
        const selection=(stepId:string,profitEvidence=claimRef)=>({kind:'release',stepId,holdingId:holding.holdingId,expectedHoldingVersion:holding.version,
          scope:{kind:'unmanaged_residual',quantity:'2'},ruleId:rule.ruleId,quantity:'2',limitPrice:'6',reasonType:'profit_release',fundingBatchRef:null,profitEvidence})
        const preview=async(rows:unknown[])=>{
          const state=await q.service.getTransition(q.principal,account)
          return send('previewTransitionPlan',{intent:'propose',policyId:acceptedPolicy.policy.id,policyVersion:acceptedPolicy.policy.version,
            expectedPlanHeadVersion:state.planHeadVersion,supersedesPlanId:state.planHeadId,selection:rows})
        }
        const wrong=await preview([selection('profit-A',{...claimRef,sha256:hash('wrong-cost-claim')})])
        assert.equal(wrong.steps[0].readiness,'blocked');assert(wrong.steps[0].blockers.includes('TRANSITION_LOT_NET_PROFIT_REQUIRED'))
        const wrongTarget=await preview([{...choice.lockedInput,stepId:'ui-generated-wrong-target'}])
        assert(wrongTarget.steps[0].blockers.includes('LOT_PROFIT_SCOPE_MISMATCH'))
        const invalidMapping=structuredClone(claim)
        invalidMapping.roots[0].legAllocations[0].partIds=['a']
        const invalidMappingRef=install('synthetic-profit-wrong-original-allocation',invalidMapping)
        const pendingChoice=(await q.service.getTransition(q.principal,account)).fundingChoices.find(row=>row.id!==choice.id&&row.status==='pending')
        assert(pendingChoice);assert.equal(pendingChoice.lockedInput,null)
        const incorrect=await preview([selection('profit-A',invalidMappingRef)])
        assert.equal(incorrect.steps[0].readiness,'blocked')
        assert(incorrect.steps[0].blockers.includes('LOT_LEG_ALLOCATION_INVALID'),JSON.stringify(incorrect.steps[0]))
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'reservation',originalReservation.id)),originalReservationHash)
        claims.delete(invalidMappingRef.ref);refreshSources()
        const refB=install('synthetic-profit-B',makeClaim('release','profit-B'))
        const group=await preview([selection('profit-A'),selection('profit-B',refB)])
        assert(group.steps.every((row:any)=>row.readiness==='ready'),JSON.stringify(group.steps))
        const groupBefore=await q.repository.read(q.principal.principalId,account)
        await assert.rejects(send('decideTransitionPlan',{draftId:group.draft.id,decision:'accept_subset',selectedStepIds:['profit-A','profit-B'],
          withdrawals:[],reason:'synthetic duplicate lot rejected'},true),/LOT_PART_ALREADY_COMMITTED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),groupBefore)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-obligation')).length,0)
        const ready=await preview([choice.lockedInput]);assert.equal(ready.steps[0].readiness,'ready',JSON.stringify(ready.steps))
        assert.equal(q.sources.qualifications.size,0,'unmanaged profit release is not gated by strategy qualification')
        assert.equal(ready.steps[0].lotProfitProof.netProfit,'3')
        const command=await request('decideTransitionPlan',{draftId:ready.draft.id,decision:'accept_subset',selectedStepIds:['profit-A'],withdrawals:[],reason:'synthetic accepted cost slices'},true)
        const rowsBefore=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId)
        const contextBefore=await q.repository.read(q.principal.principalId,account)
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(q.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(q.client.$executeRawUnsafe as any)(...args),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work({$queryRawUnsafe:<U=unknown>(sql:string,...args:any[])=>tx.$queryRawUnsafe<U>(sql,...args),
            $executeRawUnsafe:(sql:string,...args:any[])=>{if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_LOT_FINAL_AUDIT_FAILURE');return tx.$executeRawUnsafe(sql,...args)}}))}
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(q.principal,command),/SYNTHETIC_LOT_FINAL_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId),rowsBefore)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),contextBefore)
        const accepted=await post(command);assert.equal(accepted.statusCode,200,accepted.body)
        const replay=await post(command);assert.deepEqual(replay.json(),accepted.json())
        const [obligation]=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
        assert.equal(obligation.lotProfitProof?.sha256,claimRef.sha256)
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,current.snapshot)
        const blocked=await preview([selection('profit-B',refB)])
        assert(blocked.steps[0].blockers.includes('LOT_PART_ALREADY_COMMITTED'))
        q.setClock(new Date(Date.parse(asOf)+4000))
        const eventBase={obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:'synthetic-profit-broker',market:holding.market,
          brokerOrderId:'synthetic-profit-order',recordedAt:q.service.clock().toISOString(),currency:holding.currency,
          source:{...origin,asOf:q.service.clock().toISOString()}}
        const eventTime=(index:number)=>new Date(Date.parse(asOf)+index*1000).toISOString()
        const events=[transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'profit-submit',quantity:'2',occurredAt:eventTime(1),
          source:{...eventBase.source,sourceRef:'synthetic-profit-submission'}}),
          transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'profit-fill',brokerExecutionId:'profit-fill-execution',quantity:'1',
            gross:'3',fee:null,tax:null,net:null,occurredAt:eventTime(2),source:{...eventBase.source,sourceRef:'synthetic-profit-fill'}}),
          transitionEventSchema.parse({...eventBase,eventType:'cancel',eventId:'profit-cancel',cancelId:'profit-cancel-event',quantity:'1',occurredAt:eventTime(3),
            source:{...eventBase.source,sourceRef:'synthetic-profit-cancel'}})]
        for(const event of events)declaredEvents.set(event.source.sourceRef,hash(event))
        refreshSources()
        const reconciliation=async(lotExecutionEvidence:unknown[],incoming:unknown[])=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          const [currentObligation]=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
          const draft=await send('previewTransitionReconciliation',{snapshot:null,events:incoming,cashProof:null,transferParts:[],transferLinks:[],
            lotExecutionEvidence,expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:currentObligation.version}],
            coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}})
          return send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        }
        await reconciliation([],events)
        const fill=events[1];if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
        const realized=lotProfitClaimSchema.parse({...claim,kind:'realized',targetId:fill.eventId,parentEvidenceSha256:claimRef.sha256,asOf:q.service.clock().toISOString(),
          selectedParts:[{rootKey,partId:'a'}],realizedFill:{ownerKind:'transition',ownerId:obligation.id,legId:obligation.releaseLegId,
            eventId:fill.eventId,brokerExecutionId:fill.brokerExecutionId,eventSha256:hash(fill)},
          execution:{evidenceSha256:hash(fill),legId:obligation.releaseLegId,quantity:'1',price:null,gross:'3',fee:null,tax:null}})
        const realizedRef=install('synthetic-profit-realized',realized)
        const costOptions=async()=>{
          const response=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+account,
            headers:{authorization:'Bearer '+token}})
          assert.equal(response.statusCode,200,response.body)
          return response.json().realizedCostChoices as any[]
        }
        const entitiesBeforeCostRead=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId)
        const unknownChoice=(await costOptions()).find(row=>row.lockedInput?.ref===realizedRef.ref)
        assert(unknownChoice);assert.equal(unknownChoice.summary.actualNetProfit,null);assert.equal(unknownChoice.summary.fee,null)
        assert.equal(unknownChoice.summary.costAmount,'4');assert.equal(unknownChoice.summary.buyFeeAmount,'0.5')
        assert(!JSON.stringify(unknownChoice).includes('acquisitionEventId'))
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId),entitiesBeforeCostRead,
          'GET validates cost choices in memory only; no draft, proof or financial state is persisted')
        await reconciliation([unknownChoice.lockedInput],[])
        assert(!(await costOptions()).some(row=>row.lockedInput?.ref===realizedRef.ref),'already confirmed cost proof is not a new selectable action')
        const [unknownCost]=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
        assert.equal(unknownCost.realizedLotProofs![0].netProfit,undefined,'unknown fees remain unknown, never zero')
        const unknownHash=hash(unknownCost.realizedLotProofs![0])
        q.setClock(new Date(Date.parse(asOf)+6000))
        const settlement=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'profit-settled',settlementId:'profit-settlement',
          occurredAt:eventTime(5),recordedAt:q.service.clock().toISOString(),source:{...eventBase.source,asOf:q.service.clock().toISOString(),sourceRef:'synthetic-profit-settlement'},
          parts:[{settlementPartId:'profit-settlement-part',fillId:fill.brokerExecutionId,quantity:'1',gross:'3',fee:'0.25',tax:'0.05',net:'2.7'}]})
        declaredEvents.set(settlement.source.sourceRef,hash(settlement));refreshSources()
        await reconciliation([],[settlement])
        const enrich=lotProfitClaimSchema.parse({...realized,asOf:q.service.clock().toISOString(),
          execution:{...realized.execution,fee:'0.25',tax:'0.05'},settlementEvidence:{eventId:settlement.eventId,sha256:hash(settlement)},
          supersedesRealizedSha256:realizedRef.sha256})
        const wrongSettlement=install('synthetic-profit-wrong-settlement',{...enrich,settlementEvidence:{...enrich.settlementEvidence!,sha256:hash('wrong-settlement')}})
        await assert.rejects(reconciliation([{...wrongSettlement,ownerKind:'transition',ownerId:obligation.id,eventId:fill.eventId}],[]),/LOT_REALIZED_SETTLEMENT_REQUIRED/)
        const wrongFees=install('synthetic-profit-wrong-settlement-fees',{...enrich,execution:{...enrich.execution,fee:'0'}})
        await assert.rejects(reconciliation([{...wrongFees,ownerKind:'transition',ownerId:obligation.id,eventId:fill.eventId}],[]),/LOT_REALIZED_SETTLEMENT_REQUIRED/)
        const {supersedesRealizedSha256:_priorRealized,...withoutPredecessor}=enrich
        const missingPredecessor=install('synthetic-profit-missing-predecessor',withoutPredecessor)
        await assert.rejects(reconciliation([{...missingPredecessor,ownerKind:'transition',ownerId:obligation.id,eventId:fill.eventId}],[]),/LOT_REALIZED_ENRICHMENT_CONFLICT/)
        const enrichedRef=install('synthetic-profit-enriched',enrich)
        const availableCosts=await costOptions(),enrichedChoice=availableCosts.find(row=>row.lockedInput?.ref===enrichedRef.ref)
        assert(enrichedChoice);assert.equal(enrichedChoice.summary.actualNetProfit,'-1.8')
        assert(availableCosts.some(row=>row.status==='pending'&&row.lockedInput===null&&row.blockers.includes('LOT_REALIZED_SETTLEMENT_REQUIRED')))
        await reconciliation([enrichedChoice.lockedInput],[])
        await reconciliation([{...enrichedRef,ownerKind:'transition',ownerId:obligation.id,eventId:fill.eventId}],[])
        const [costed]=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
        assert.equal(costed.realizedLotProofs!.length,2,'fee enrichment and replay preserve exactly two immutable receipts')
        assert.equal(hash(costed.realizedLotProofs![0]),unknownHash)
        assert.equal(currentRealizedLotProofs(costed.realizedLotProofs!)[0].netProfit,'-1.8','actual fees and loss retained, never rewritten as planned profit')
        const one=structuredClone(evidence);one.engineOutput.legs=[{...sell,id:'profit-sell-one',quantity:'1',amount:'6'}]
        q.sources.evidence.set('synthetic-profit-sell-one',one)
        const nextClaim=lotProfitClaimSchema.parse({...makeClaim('release','profit-next'),selectedParts:[{rootKey,partId:'b'}],
          execution:{evidenceSha256:hash(one),legId:'profit-sell-one',quantity:'1',price:'6',gross:'6',fee:'0',tax:'0'}})
        const nextRef=install('synthetic-profit-next',nextClaim)
        const next=await preview([{...selection('profit-next',nextRef),quantity:'1',scope:{kind:'unmanaged_residual',quantity:'1'}}])
        assert.equal(next.steps[0].readiness,'ready',JSON.stringify(next.steps));assert.equal(next.steps[0].lotProfitProof.netProfit,'1.5')
        await send('decideTransitionPlan',{draftId:next.draft.id,decision:'accept_subset',selectedStepIds:['profit-next'],withdrawals:[],reason:'synthetic reuse only cancelled cost part'},true)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-obligation')).length,2)
        const usedRef=install('synthetic-profit-used',{...nextClaim,targetId:'profit-used',selectedParts:[{rootKey,partId:'a'}]})
        const used=await preview([{...selection('profit-used',usedRef),quantity:'1',scope:{kind:'unmanaged_residual',quantity:'1'}}])
        assert(used.steps[0].blockers.includes('LOT_PART_ALREADY_COMMITTED'),'executed cost does not return after cancel/reconcile')
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,current.snapshot)
        const immutableProof=hash(costed.lotProfitProof),immutablePolicy=hash(await q.repository.entity(q.principal.principalId,account,'transition-policy',acceptedPolicy.policy.id))
        claims.delete('synthetic-profit-directive');refreshSources()
        assert.equal((await q.service.getTransition(q.principal,account)).directives[0].status,'source_unavailable')
        assert.equal(hash((await q.repository.entity<TransitionObligation>(q.principal.principalId,account,'transition-obligation',obligation.id))!.lotProfitProof),immutableProof)
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'transition-policy',acceptedPolicy.policy.id)),immutablePolicy)
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'reservation',originalReservation.id)),originalReservationHash,
          'new transition acceptance and cost attribution never rewrite the original strategy reservation')
        q.setClock(new Date(Date.parse(asOf)+300001))
        const stale=await preview([{...selection('profit-used',usedRef),quantity:'1',scope:{kind:'unmanaged_residual',quantity:'1'}}])
        assert(stale.steps[0].blockers.includes('STALE_INPUT'),'expired quote cannot be revived by an unexpired cost claim or engine envelope')
      }finally{await app.close();await q.close()}
    })
    for(const scenario of ['pp','etf','etf-external-buy','etf-prepool-paid','etf-attributed-buy','etf-independent-buy','etf-low-balance','etf-low-balance-split'] as const)await asyncCheck('SB-09-transfer-funding-original-HTTP-confirmed-sale-to-immutable-physical-link-'+scenario,async()=>{
      const destination=scenario==='pp'?'pp':'etf'
      const splitContinuity=scenario==='etf-low-balance-split',lowBalance=scenario==='etf-low-balance'||splitContinuity,
        attributedBuy=scenario==='etf-attributed-buy'||lowBalance
      const roleAccount=attributedBuy||scenario==='etf-independent-buy'
      const {adoptSyntheticLegacySlices}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-transfer-origin-http-'+scenario,'10',undefined,true)
      const token='synthetic-transfer-origin-http',restrictedToken=token+'-target-only',grants=new Map([[token,q.principal],
        [restrictedToken,{...q.principal,accountIds:new Set(['account-a'])}]])
      const app=await createPlatformCandidate({application:q.service,grants}),sourceAccount='account-b',targetAccount='account-a'
      const at=q.service.clock().getTime(),time=(seconds:number)=>new Date(at+seconds*1000).toISOString()
      const transferAmount=destination==='etf'?'8':'4',sourceBuy=destination==='etf'?'3':'6'
      const sourceBank=destination==='etf'?'104':'108',targetBank=lowBalance?'8':destination==='etf'?'108':'104'
      const sourceValue=destination==='etf'?'24':'48',targetValue=destination==='etf'?'30':'60'
      const sourceTotal=destination==='etf'?'128':'156',targetTotal=lowBalance?'38':destination==='etf'?'138':'164'
      const request=async(accountId:string,action:string,payload:unknown,confirmed=false,instanceId?:string)=>{
        const ctx=await q.repository.read(q.principal.principalId,accountId)
        return {schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          ...(instanceId?{instanceId,expectedInstancePolicyVersion:ctx.instances![instanceId].policyVersion}:{}),
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const post=(body:unknown,bearer=token)=>app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',
        headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},payload:JSON.stringify(body)})
      const send=async(accountId:string,action:string,payload:unknown,confirmed=false,instanceId?:string)=>{
        const response=await post(await request(accountId,action,payload,confirmed,instanceId))
        if(response.statusCode!==200)throw Error(response.json().code??response.body)
        return response.json() as any
      }
      const base=async(accountId:string)=>({expectedObligationVersions:[],snapshot:null,events:[],cashProof:null,transferParts:[],transferLinks:[],
        coverage:{baselineSnapshotVersion:(await q.repository.read(q.principal.principalId,accountId)).snapshotVersion,sourceSetSha256:null,
          factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}})
      const reconcile=async(accountId:string,payload:unknown)=>{
        const draft=await send(accountId,'previewTransitionReconciliation',payload)
        return send(accountId,'confirmTransitionReconciliation',{draftId:draft.draft.id},true)
      }
      try{
        const prePoolCut=await q.repository.read(q.principal.principalId,targetAccount)
        if(roleAccount){
          const calendar=q.sources.calendars.get('CN')!,calendarSha256=hash('synthetic-external-spend-thirty-minute-window-not-real-market')
          q.sources.calendars.set('CN',{...calendar,validUntil:time(1800),sourceSha256:calendarSha256,
            tradingIntervals:calendar.tradingIntervals.map(row=>({...row,closesAt:time(1800)}))})
          q.sources.verifiedArtifacts.set(calendar.sourceRef,calendarSha256)
          const original=await q.repository.read(q.principal.principalId,targetAccount)
          const sameAccount={...structuredClone(original.snapshot!),accountGroup:'tonghuashun',
            snapshotId:'synthetic-second-ths-account',sourceSetSha256:hash('synthetic-second-ths-account')}
          if(lowBalance)sameAccount.cash.availableAmount='0'
          await q.previewConfirm(targetAccount,'previewFacts','confirmFacts',sameAccount)
          const changed=await q.repository.read(q.principal.principalId,targetAccount)
          await q.previewConfirm(targetAccount,'previewAssignment','confirmAssignment',{...original.assignment!,
            sourceSnapshotId:changed.snapshot!.snapshotId,allocations:original.assignment!.allocations.map(row=>({...row,
              expectedHoldingVersion:changed.snapshot!.holdings.find(holding=>holding.holdingId===row.holdingId)!.version}))})
        }
        if(destination==='etf'){
          const current=await q.repository.read(q.principal.principalId,targetAccount),sourceContext=await q.repository.read(q.principal.principalId,sourceAccount)
          const assignment={...current.assignment!,allocations:current.assignment!.allocations.map(row=>({...row,strategyKey:'industry_etf_rotation_cn'}))}
          await q.previewConfirm(targetAccount,'previewAssignment','confirmAssignment',assignment)
          const {policyHash:_hash,activatedAt:_at,humanReceiptRef:_receipt,...sourceCore}=sourceContext.policy!
          const core={...sourceCore,accountId:targetAccount,policyId:'synthetic-target-etf-policy',policyVersion:2}
          const targetPolicy={...core,policyHash:hash(core),activatedAt:null,humanReceiptRef:null}
          await q.previewConfirm(targetAccount,'previewPolicy','activatePolicy',targetPolicy)
          const original=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===sourceAccount)!)
          const qualification=structuredClone(q.sources.qualifications.get(original.qualificationId)!)
          qualification.id='synthetic-imported-target-etf';qualification.allowedAccounts=[targetAccount]
          q.sources.qualifications.set(qualification.id,qualification)
          original.accountId=targetAccount;original.policyHash=targetPolicy.policyHash;original.snapshotHash=hash(current.snapshot)
          original.engineOutput.inputHash=hash(current.snapshot);original.risk.snapshotId=current.snapshot!.snapshotId
          if(lowBalance)original.engineOutput.legs=original.engineOutput.legs.map(row=>({...row,direction:'sell',quantity:'1',amount:'6',price:'6'}))
          original.qualificationId=qualification.id
          q.sources.evidence.set(`${q.principal.principalId}:${targetAccount}:${targetPolicy.releaseId}`,original)
        }
        for(const id of q.principal.accountIds)await adoptSyntheticLegacySlices(q,id)
        const initial=await q.repository.read(q.principal.principalId,sourceAccount),instance=Object.values(initial.instances!)[0]
        const assignment=await send(sourceAccount,'previewAssignment',{sourceSnapshotId:initial.snapshot!.snapshotId,reason:'synthetic cross-account residual2',
          allocations:initial.assignment!.allocations.map(row=>({...row,instanceId:instance.instanceId,allocatedQuantity:'8',managedEffectiveFrom:initial.snapshot!.asOf}))})
        await send(sourceAccount,'confirmAssignment',{draftId:assignment.draft.id},true);await adoptSyntheticLegacySlices(q,sourceAccount)
        for(const evidence of q.sources.evidence.values())if(evidence.accountId===sourceAccount)
          evidence.engineOutput.legs=[{...evidence.engineOutput.legs[0],direction:'sell',quantity:'2',amount:'12'}]
        const policyInput={...policy,fundingBatches:[{batchLocalId:'cross',sourceAccountId:sourceAccount,releaseRuleId:'release-rule',
          scope:{kind:'unmanaged_residual',quantity:'2'},purposeId:'cross-purpose',existingBatchRef:null}],runFundingBindings:[]}
        if(destination==='etf')policyInput.rules=[{ruleId:'cross-account-shared-six',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',
          minimumCommonTradingDays:0,minimumCalendarDays:0,batchCap:roleAccount?'20':'6',monthCap:null,instrumentCap:null,dailyCap:null,...seedSource}]
        const policyDraft=await send(sourceAccount,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:policyInput})
        const acceptedPolicy=await send(sourceAccount,'confirmTransitionPolicy',{draftId:policyDraft.draft.id},true),batchRef=acceptedPolicy.policy.fundingBatches[0].batchRef
        const release=await send(sourceAccount,'previewTransitionPlan',{intent:'propose',policyId:acceptedPolicy.policy.id,policyVersion:1,
          expectedPlanHeadVersion:0,supersedesPlanId:null,selection:[{kind:'release',stepId:'release-for-transfer',holdingId:'holding-1',expectedHoldingVersion:1,
            scope:{kind:'unmanaged_residual',quantity:'2'},ruleId:'release-rule',quantity:'2',limitPrice:null,reasonType:'user_selected_release',fundingBatchRef:batchRef}]})
        assert.equal(release.steps[0].readiness,'ready',JSON.stringify(release.steps))
        await send(sourceAccount,'decideTransitionPlan',{draftId:release.draft.id,decision:'accept_subset',selectedStepIds:['release-for-transfer'],withdrawals:[],reason:'synthetic sale source'},true)
        const [obligation]=await q.repository.entities<TransitionObligation>(q.principal.principalId,sourceAccount,'transition-obligation')
        q.setClock(new Date(time(3)))
        const eventBase={obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:'synthetic-cross-broker',market:'CN',brokerOrderId:'source-sale',
          recordedAt:time(3),currency:'CNY',source:{...seedSource,asOf:time(3)}}
        const submitted=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'cross-submit',quantity:'2',occurredAt:time(1),
          source:{...eventBase.source,rowId:'cross-submit',sourceRef:'synthetic-cross-submit'}})
        const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'cross-fill',brokerExecutionId:'cross-sale-fill',quantity:'2',gross:'12',fee:'0',tax:'0',net:'12',
          occurredAt:time(2),source:{...eventBase.source,rowId:'cross-fill',sourceRef:'synthetic-cross-fill'}})
        const settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'cross-settled',settlementId:'cross-settlement',occurredAt:time(3),
          parts:[{settlementPartId:'cross-sale-part',fillId:'cross-sale-fill',quantity:'2',gross:'12',fee:'0',tax:'0',net:'12'}],
          source:{...eventBase.source,rowId:'cross-settled',sourceRef:'synthetic-cross-settled'}})
        if(fill.eventType!=='fill'||settled.eventType!=='settled')throw Error('SYNTHETIC_SALE_FACTS_REQUIRED')
        const beforeSale=await q.repository.read(q.principal.principalId,sourceAccount),funded=structuredClone(beforeSale.snapshot!)
        funded.snapshotId='synthetic-cross-funded';funded.sourceSetSha256=hash(funded.snapshotId)
        funded.asOf=time(3);funded.recordedAt=time(3);funded.cash.asOf=time(3);funded.cash.availableAmount='112'
        funded.holdings=funded.holdings.map(row=>({...row,quantity:'8',sellableQuantity:'8',asOf:time(3)}))
        const coverBase={obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:obligation.version,snapshotId:funded.snapshotId}
        await reconcile(sourceAccount,{...await base(sourceAccount),snapshot:funded,events:[submitted,fill,settled],
          expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:obligation.version}],coverage:{
            baselineSnapshotVersion:beforeSale.snapshotVersion,sourceSetSha256:funded.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-cross-source'},originalRows:[],externalChanges:[],
            transitionRows:[{...coverBase,kind:'included_fill',eventId:fill.eventId,fillId:fill.brokerExecutionId,
              orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'2',gross:'12',fee:'0',tax:'0',net:'12',includedInHolding:true,cashLocation:'available',source:fill.source},
            {...coverBase,kind:'included_settlement',eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,cashLocation:'available',source:settled.source}]}})
        const sourceCut=await q.repository.read(q.principal.principalId,sourceAccount)
        const intent=await send(sourceAccount,'previewTransitionPlan',{intent:'propose',policyId:acceptedPolicy.policy.id,policyVersion:1,
          expectedPlanHeadVersion:sourceCut.transitionManagement!.planHeadVersion,supersedesPlanId:sourceCut.transitionManagement!.planHeadId,
          selection:[{kind:'transfer_intent',stepId:'cross-target',dependsOnStepIds:[],targetAccountId:targetAccount,
            targetWorkbench:roleAccount?'tonghuashun':'alipay',amount:'12',currency:'CNY'}]})
        const acceptedIntent=await send(sourceAccount,'decideTransitionPlan',{draftId:intent.draft.id,decision:'accept_subset',selectedStepIds:['cross-target'],withdrawals:[],reason:'synthetic external transfer intent'},true)
        q.setClock(new Date(time(6)))
        const confirmSide=async(accountId:string,kind:'debit'|'credit')=>{
          const old=await q.repository.read(q.principal.principalId,accountId),snapshot=structuredClone(old.snapshot!)
          snapshot.snapshotId='synthetic-cross-'+kind;snapshot.sourceSetSha256=hash(snapshot.snapshotId)
          snapshot.asOf=time(5);snapshot.recordedAt=time(6);snapshot.cash.asOf=time(5);snapshot.cash.availableAmount=kind==='debit'?sourceBank:targetBank
          const part=transferPartSchema.parse({transferNamespace:'synthetic-cross-bank',transferRef:'cross-transfer',partId:kind,direction:kind,
            principalId:q.principal.principalId,accountId,counterpartyAccountId:kind==='debit'?targetAccount:sourceAccount,currency:'CNY',gross:transferAmount,fee:'0',net:transferAmount,
            occurredAt:time(4),snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,
            sourceRef:'synthetic-cross-'+kind,sourceSha256:hash(['cross-side',kind]),rowId:kind,asOf:time(6),includedInBalance:true,
            withdrawableProofRef:kind==='credit'?'synthetic-cross-available':null,fx:null,supersedesPartId:null,fundingBatchRef:batchRef})
          q.service.sources.factSources=[...(q.service.sources.factSources??[]),{principalId:q.principal.principalId,accountId,target:null,
            effectiveFrom:time(0),validUntil:Date.parse(time(1800)),validUntilInstant:time(1800),instruments:[],rolePolicyRefs:[],
            executionRefs:[{ref:part.sourceRef,sha256:hash(part)}],transferPartSources:[part]}]
          const beforeChoice=hash(await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId))
          const sideToken=kind==='credit'&&scenario==='etf-attributed-buy'?restrictedToken:token
          const choiceResponse=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+accountId,
            headers:{authorization:'Bearer '+sideToken}})
          assert.equal(choiceResponse.statusCode,200,choiceResponse.body)
          const selected=choiceResponse.json().transferChoices.find((choice:any)=>choice.lockedInput?.transferParts[0]?.partId===kind
            ||choice.lockedInput?.transferPartSelections?.includes(hash(['transfer-part-source',part])))
          assert.equal(selected?.status,'ready',choiceResponse.body)
          assert.deepEqual(selected.requiredSnapshot,{snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256})
          assert.equal(hash(await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId)),beforeChoice)
          const payload={...await base(accountId),snapshot,transferParts:selected.lockedInput.transferParts,
            ...(selected.lockedInput.transferPartSelections?{transferPartSelections:selected.lockedInput.transferPartSelections}:{}),cashProof:{
            snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,availableBasis:'settled_exclusive' as const,
            withdrawableAmount:snapshot.cash.availableAmount,excludedSettlementIds:[],unsettledSales:[],
            ...seedSource,asOf:time(5),validUntil:'2026-12-01T00:00:00Z'},coverage:{baselineSnapshotVersion:old.snapshotVersion,
            sourceSetSha256:snapshot.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-cross-'+kind},
            originalRows:[],transitionRows:[],externalChanges:[]}}
          if(sideToken===restrictedToken){
            assert(!choiceResponse.body.includes(sourceAccount),'single-side choice hides the counterparty')
            assert.equal(selected.lockedInput.transferParts.length,0)
            assert(!choiceResponse.json().transferChoices.some((row:any)=>row.kind==='transfer_link'))
            const bad=await post(await request(accountId,'previewTransitionReconciliation',{
              ...payload,transferPartSelections:[hash('ungranted-side-source')]}),sideToken)
            assert.equal(bad.statusCode,409,bad.body);assert.equal(bad.json().code,'TRANSFER_PART_SOURCE_REQUIRED')
            assert.equal(hash(await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId)),beforeChoice)
            const preview=await post(await request(accountId,'previewTransitionReconciliation',payload),sideToken)
            assert.equal(preview.statusCode,200,preview.body);assert(!preview.body.includes(sourceAccount),'single-side preview cannot expose the canonical foreign body')
            assert(preview.json().requiredConfirmation)
            const confirmed=await post(await request(accountId,'confirmTransitionReconciliation',{draftId:preview.json().draft.id},true),sideToken)
            assert.equal(confirmed.statusCode,200,confirmed.body);assert(!confirmed.body.includes(sourceAccount))
            const stored=await q.repository.entity<any>(q.principal.principalId,accountId,'transition-transfer-part',transitionTransferPartKey(part))
            assert.deepEqual(stored.part,part,'server retains the original canonical source, not a counterparty=null rewrite')
            const receiptId=confirmed.json().reconciliation.id,first=await q.repository.read(q.principal.principalId,accountId)
            const index=await q.repository.entity<any>(q.principal.principalId,accountId,'transition-source-reconciliation',snapshot.sourceSetSha256)
            assert.equal(index.rowsHash,transitionReconciliationMaterialHash({...payload,transferParts:[part]}))
            const replay=async(raw=false)=>{
              const next={...payload,coverage:{...payload.coverage,baselineSnapshotVersion:first.snapshotVersion},
                ...(raw?{transferParts:[part],transferPartSelections:[]}:{} )}
              const preview=await post(await request(accountId,'previewTransitionReconciliation',next),raw?token:sideToken)
              assert.equal(preview.statusCode,200,preview.body)
              const result=await post(await request(accountId,'confirmTransitionReconciliation',{draftId:preview.json().draft.id},true),raw?token:sideToken)
              assert.equal(result.statusCode,200,result.body);assert.equal(result.json().reconciliation.id,receiptId)
              if(!raw)assert(!result.body.includes(sourceAccount))
              assert.deepEqual((await q.repository.read(q.principal.principalId,accountId)).snapshot,first.snapshot)
              assert.equal((await q.repository.entities(q.principal.principalId,accountId,'transition-reconciliation')).length,1)
            }
            await replay();await replay(true)
            const replaceIndex=(row:unknown)=>q.client.$executeRawUnsafe(
              "UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-source-reconciliation' AND entityId=?",
              JSON.stringify(row),q.principal.principalId,accountId,snapshot.sourceSetSha256)
            const legacy={...index,rowsHash:transitionReconciliationMaterialHash(payload)}
            await replaceIndex(legacy)
            try{
              await replay();await replay(true)
              assert.deepEqual(await q.repository.entity(q.principal.principalId,accountId,'transition-source-reconciliation',snapshot.sourceSetSha256),legacy,
                'legacy compatibility does not rewrite the original index or receipt')
              await replaceIndex({...legacy,reconciliationId:'synthetic-missing-original-receipt'})
              const bad=await post(await request(accountId,'previewTransitionReconciliation',{
                ...payload,coverage:{...payload.coverage,baselineSnapshotVersion:first.snapshotVersion}}),sideToken)
              assert.equal(bad.statusCode,409,bad.body);assert.equal(bad.json().code,'RECONCILIATION_IDENTITY_CONFLICT')
              assert.deepEqual((await q.repository.read(q.principal.principalId,accountId)).snapshot,first.snapshot)
            }finally{await replaceIndex(index)}
            const changed=await post(await request(accountId,'previewTransitionReconciliation',{
              ...payload,transferParts:[{...part,net:'7',gross:'7'}],transferPartSelections:[],
              coverage:{...payload.coverage,baselineSnapshotVersion:first.snapshotVersion}}))
            assert.equal(changed.statusCode,409,changed.body)
            assert.deepEqual((await q.repository.read(q.principal.principalId,accountId)).snapshot,first.snapshot)
          }else await reconcile(accountId,payload)
          return part
        }
        const debit=await confirmSide(sourceAccount,'debit'),credit=await confirmSide(targetAccount,'credit')
        const targetCut=await q.repository.read(q.principal.principalId,targetAccount),sourceCurrent=await q.repository.read(q.principal.principalId,sourceAccount)
        q.sources.verifiedArtifacts.set(credit.withdrawableProofRef!,hash(transitionAvailabilityClaim(credit,targetCut)))
        const claim=transferFundingClaimSchema.parse({schemaVersion:'fams.transfer-funding-origin.v1',principalId:q.principal.principalId,
          sourceAccountId:sourceAccount,targetAccountId:targetAccount,batchRef,policyRootId:acceptedPolicy.policy.id,
          rulesDigest:transitionFundingRulesDigest(policyInput.rules),purposeId:'cross-purpose',intentPlanId:acceptedIntent.plan.id,intentStepId:'cross-target',
          debitPartKey:transitionTransferPartKey(debit),debitPartSha256:hash(debit),creditPartKey:transitionTransferPartKey(credit),creditPartSha256:hash(credit),
          sourceSnapshotPin:transferFundingSnapshotPin(sourceCut),targetSnapshotPin:transferFundingSnapshotPin(targetCut),availableEvidenceAt:targetCut.snapshot!.cash.asOf,
          fxClaimSha256:null,asOf:time(6),validUntil:'2026-12-01T00:00:00Z',parts:[{obligationId:obligation.id,releaseLegId:obligation.releaseLegId,
            settlementPartKey:hash([settled.brokerNamespace,settled.market,settled.settlementId,settled.parts[0].settlementPartId]),
            settlementEvidenceSha256:hash(settled),settlementPartSha256:hash(settled.parts[0]),sourceCurrency:'CNY',targetCurrency:'CNY',
            fromNet:'0',toNet:transferAmount,debitNet:transferAmount,debitFee:'0',creditGross:transferAmount,creditFee:'0',creditNet:transferAmount}]})
        const proof={ref:'synthetic-cross-origin-claim',sha256:hash(claim)}
        q.service.sources.factSources=[{principalId:q.principal.principalId,accountId:sourceAccount,target:null,effectiveFrom:time(0),
          validUntil:Date.parse(claim.validUntil),instruments:[],rolePolicyRefs:[],executionRefs:[proof],transferFundingClaims:[{ref:proof.ref,claim}]}]
        const {instanceView}=await import('../../src/platform/account-context/instances.js')
        const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
        const targetInstance=Object.values(targetCut.instances!)[0],targetView=instanceView(targetCut,targetInstance)
        const targetEvidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===targetAccount)!)
        targetEvidence.snapshotHash=hash(targetView.snapshot);targetEvidence.policyHash=targetInstance.policy.policyHash
        targetEvidence.asOf=time(6);targetEvidence.quotes=targetEvidence.quotes.map(row=>({...row,observedAt:time(6),publishedAt:time(6)}))
        if(destination==='etf'){
          targetEvidence.quotes=targetEvidence.quotes.map(row=>({...row,price:'3',sourceSha256:hash('synthetic-cross-price-three')}))
          targetEvidence.engineOutput.legs=targetEvidence.engineOutput.legs.map(row=>({...row,id:'target-buy-three',direction:'buy',quantity:'1',price:'3',amount:'3'}))
          targetEvidence.sourceSha256=hash('synthetic-target-imported-buy-three')
        }
        targetEvidence.risk.snapshotId=targetView.snapshot!.snapshotId;targetEvidence.engineOutput.inputHash=hash(targetView.snapshot)
        if(targetEvidence.engineOutput.portfolio)targetEvidence.engineOutput.portfolio={accountTotal:'164',
          currentWeights:{cash:104/164*100,equity:60/164*100,gold:0,bond:0}}
        targetEvidence.instanceScope={instanceId:targetInstance.instanceId,basketId:targetInstance.basketId,policyHash:targetInstance.policy.policyHash,
          snapshotHash:hash(targetView.snapshot),assignmentHash:hash(targetView.assignment),basketTotal:targetTotal}
        q.sources.evidence.set(planningEvidenceKey(targetView),targetEvidence)
        const targetValuation=await send(targetAccount,'previewValuation',{snapshotId:targetCut.snapshot!.snapshotId,asOf:time(6),
          sourceRef:'synthetic-target-import-valuation',sourceSha256:hash('synthetic-target-import-valuation'),rows:[{
            holdingId:'holding-1',expectedHoldingVersion:targetCut.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
            marketValue:targetValue,cnyValue:targetValue,fxSourceRef:null,observedAt:time(6),publishedAt:time(6),sourceSha256:hash('synthetic-target-import-valuation')}]})
        await send(targetAccount,'confirmValuation',{draftId:targetValuation.draft.id},true)
        if(destination==='etf'){
          const sourceValuation=await send(sourceAccount,'previewValuation',{snapshotId:sourceCurrent.snapshot!.snapshotId,asOf:time(6),
            sourceRef:'synthetic-cross-source-same-cut',sourceSha256:hash('synthetic-cross-source-same-cut'),rows:[{
              holdingId:'holding-1',expectedHoldingVersion:sourceCurrent.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
              marketValue:sourceValue,cnyValue:sourceValue,fxSourceRef:null,observedAt:time(6),publishedAt:time(6),sourceSha256:hash('synthetic-cross-source-same-cut')}]})
          await send(sourceAccount,'confirmValuation',{draftId:sourceValuation.draft.id},true)
        }
        const link={intentPlanId:acceptedIntent.plan.id,intentStepId:'cross-target',debit,credit,
          expectedSourceSnapshotVersion:sourceCurrent.snapshotVersion,expectedTargetSnapshotVersion:targetCut.snapshotVersion,fundingProof:proof}
        const choosePair=async()=>{
          const originalSources=q.service.sources.factSources!,origin=originalSources.find(row=>row.accountId===sourceAccount&&row.transferFundingClaims?.length)!
          const alias=proof.ref+'-same-body-alias'
          q.service.sources.factSources=[...originalSources,{...origin,executionRefs:[{ref:alias,sha256:proof.sha256}],
            transferFundingClaims:[{ref:alias,claim}]}]
          let response
          try{response=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+sourceAccount,
            headers:{authorization:'Bearer '+token}})}finally{q.service.sources.factSources=originalSources}
          assert.equal(response.statusCode,200,response.body)
          const pair=response.json().transferChoices.find((row:any)=>row.kind==='transfer_link'&&row.status==='ready')
          assert(pair,JSON.stringify({code:'SYNTHETIC_READY_TRANSFER_PAIR_REQUIRED',choices:response.json().transferChoices}));assert.deepEqual(pair.lockedInput.transferLinks,[link])
          return reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:pair.lockedInput.transferLinks})
        }
        if(lowBalance)await choosePair()
        const targetStarted=await send(targetAccount,'startRun',{strategyKey:targetInstance.strategyKey},false,targetInstance.instanceId)
        let targetSeed:any
        for(let attempt=0;attempt<100;attempt++){
          targetSeed=(await q.service.getRunV2(q.principal,targetAccount,targetInstance.instanceId,targetStarted.runId) as any).run
          if(!['queued','running'].includes(targetSeed.status))break
          await new Promise(resolve=>setTimeout(resolve,25))
        }
        assert.equal(targetSeed.status,'succeeded',JSON.stringify(targetSeed.blockers))
        let imported={bindingId:'imported-target-binding',instanceId:targetInstance.instanceId,runId:targetSeed.id,
          runSha256:hash(targetSeed),fundingBatchRef:batchRef,sourcePolicyId:acceptedPolicy.policy.id,purposeId:'cross-purpose'}
        const targetPolicy={...policy,scope:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],rules:[],importedFundingBindings:[imported]}
        const targetPreview={expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:targetPolicy}
        assert.equal(transitionPolicySchema.safeParse(targetPolicy).success,true)
        assert.equal(transitionPolicySchema.safeParse({...targetPolicy,importedFundingBindings:[imported,imported]}).success,false)
        assert.equal(transitionPolicySchema.safeParse({...targetPolicy,importedFundingBindings:[{...imported,capacity:'999'}]}).success,false)
        assert.equal(transitionPolicySchema.safeParse({...targetPolicy,fundingBindingReleases:[{bindingId:imported.bindingId,
          independentPurposeId:'not-both',fundingSourceRef:'x',fundingSourceSha256:hash('x')}]}).success,false)
        const restrictedBinding=await post(await request(targetAccount,'previewTransitionPolicy',targetPreview),restrictedToken)
        assert.equal(restrictedBinding.statusCode,403);assert.equal(restrictedBinding.json().code,'ACCOUNT_MISMATCH')
        if(!lowBalance)await assert.rejects(send(targetAccount,'previewTransitionPolicy',targetPreview),/TRANSITION_FUNDING_BRIDGE_REQUIRED/)
        const missing={...link,fundingProof:{...proof,sha256:hash('wrong-source')}}
        await assert.rejects(reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[missing]}),/TRANSFER_FUNDING_SOURCE_REQUIRED/)
        const restricted=await post(await request(targetAccount,'previewTransitionReconciliation',{...await base(targetAccount),transferLinks:[link]}),restrictedToken)
        assert.equal(restricted.statusCode,403);assert.equal(restricted.json().code,'ACCOUNT_MISMATCH')
        const receipt=await (lowBalance?reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[link]}):choosePair())
        await reconcile(targetAccount,{...await base(targetAccount),transferLinks:[link]})
        const [stored]=await q.repository.entities<TransitionTransferLink>(q.principal.principalId,sourceAccount,'transition-transfer-link')
        assert.equal(stored.fundingBridge!.sourceSha256,proof.sha256);assert.equal(stored.fundingBridge!.fragments[0].sourceGross,transferAmount)
        assert.equal(stored.fundingBridge!.fragments[0].targetNet,transferAmount);assert.equal(receipt.reconciliation.transferLinkIds.length,1)
        assert.equal((await q.repository.entities(q.principal.principalId,sourceAccount,'transition-transfer-link')).length,1)
        assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-transfer-link')).length,0)
        assert.deepEqual((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot,sourceCurrent.snapshot)
        assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,targetCut.snapshot)
        const linkHash=hash(stored)
        const bindingOptions=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
          headers:{authorization:'Bearer '+token}})
        assert.equal(bindingOptions.statusCode,200,bindingOptions.body)
        const bindingChoice=bindingOptions.json().fundingBindingChoices.find((row:any)=>row.kind==='importedFundingBindings'&&row.binding.runId===targetSeed.id)
        assert(bindingChoice,'current run can select its confirmed cross-account funding without typing hashes')
        assert.equal(bindingChoice.binding.runSha256,hash(targetSeed));assert.deepEqual(bindingChoice.binding.fundingBatchRef,batchRef)
        imported=bindingChoice.binding;targetPolicy.importedFundingBindings=[imported]
        await assert.rejects(send(targetAccount,'previewTransitionPolicy',{...targetPreview,policy:{...targetPolicy,
          importedFundingBindings:[{...imported,purposeId:'unrelated-purpose'}]}}),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        const staleTarget=await send(targetAccount,'previewTransitionPolicy',targetPreview)
        assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-funding-binding')).length,0)
        const sourceInstance=Object.values(sourceCurrent.instances!)[0],view=instanceView(sourceCurrent,sourceInstance)
        const fresh=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===sourceAccount)!)
        fresh.snapshotHash=hash(view.snapshot);fresh.policyHash=sourceInstance.policy.policyHash;fresh.sourceSha256=hash('synthetic-source-remaining-six')
        fresh.asOf=time(6);fresh.quotes=fresh.quotes.map(row=>({...row,price:sourceBuy,observedAt:time(6),publishedAt:time(6)}))
        if(destination==='etf')fresh.quotes=fresh.quotes.map(row=>({...row,sourceSha256:hash('synthetic-cross-price-three')}))
        fresh.risk.snapshotId=view.snapshot!.snapshotId;fresh.engineOutput.inputHash=hash(view.snapshot)
        fresh.engineOutput.legs=[{...fresh.engineOutput.legs[0],id:'source-remaining-six',direction:'buy',quantity:'1',price:sourceBuy,amount:sourceBuy,allocationSliceId:null}]
        fresh.instanceScope={instanceId:sourceInstance.instanceId,basketId:sourceInstance.basketId,policyHash:sourceInstance.policy.policyHash,
          snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:sourceTotal}
        q.sources.evidence.set(planningEvidenceKey(view),fresh)
        const valuation=await send(sourceAccount,'previewValuation',{snapshotId:sourceCurrent.snapshot!.snapshotId,asOf:time(6),
          sourceRef:'synthetic-source-remaining-valuation',sourceSha256:hash('synthetic-source-remaining-valuation'),rows:[{
            holdingId:'holding-1',expectedHoldingVersion:sourceCurrent.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
            marketValue:sourceValue,cnyValue:sourceValue,fxSourceRef:null,observedAt:time(6),publishedAt:time(6),sourceSha256:hash('synthetic-source-remaining-valuation')}]})
        await send(sourceAccount,'confirmValuation',{draftId:valuation.draft.id},true)
        const start=async()=>{
          const started=await send(sourceAccount,'startRun',{strategyKey:sourceInstance.strategyKey},false,sourceInstance.instanceId)
          let run:any
          for(let attempt=0;attempt<100;attempt++){
            run=(await q.service.getRunV2(q.principal,sourceAccount,sourceInstance.instanceId,started.runId) as any).run
            if(!['queued','running'].includes(run.status))break
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert.equal(run.status,'succeeded',JSON.stringify(run.blockers));return run
        }
        const seed=await start(),mode=await q.service.getTransition(q.principal,sourceAccount)
        const bound=await send(sourceAccount,'previewTransitionPolicy',{expectedModeVersion:mode.modeVersion,expectedTransitionPolicyVersion:mode.policyVersion,
          policy:{...policyInput,fundingBatches:[{...policyInput.fundingBatches[0],existingBatchRef:batchRef}],
            runFundingBindings:[{bindingId:'remaining-source-binding',batchLocalId:'cross',instanceId:sourceInstance.instanceId,runId:seed.id,runSha256:hash(seed)}]}})
        await send(sourceAccount,'confirmTransitionPolicy',{draftId:bound.draft.id},true)
        await send(sourceAccount,'decidePlan',{runId:seed.id,decision:'accepted'},true,sourceInstance.instanceId)
        const sourceReservation=await q.repository.entity<any>(q.principal.principalId,sourceAccount,'reservation',seed.id)
        assert.deepEqual(sourceReservation.transitionDependencyRef.sourcePartAllocations.map(({partKey:_key,...row}:any)=>row),
          [{legId:'source-remaining-six',fromNet:transferAmount,toNet:destination==='etf'?'11':'10'}])
        const second=await start()
        await assert.rejects(send(sourceAccount,'decidePlan',{runId:second.id,decision:'accepted'},true,sourceInstance.instanceId),/TRANSITION_BATCH_CAPACITY_EXCEEDED/)
        assert.equal((await q.repository.entities(q.principal.principalId,sourceAccount,'reservation')).length,1)
        await send(sourceAccount,'cancelRun',{runId:seed.id},true,sourceInstance.instanceId)
        const third=await start();await send(sourceAccount,'decidePlan',{runId:third.id,decision:'accepted'},true,sourceInstance.instanceId)
        const replacement=await q.repository.entity<any>(q.principal.principalId,sourceAccount,'reservation',third.id)
        assert.equal(replacement.transitionDependencyRef.sourcePartAllocations[0].fromNet,transferAmount,'cancel returns commitment, never the transferred prefix')
        assert.equal(hash(await q.repository.entity(q.principal.principalId,sourceAccount,'transition-transfer-link',stored.id)),linkHash)
        assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank,'transferred amount is not subtracted from bank cash twice')
        await assert.rejects(send(targetAccount,'confirmTransitionPolicy',{draftId:staleTarget.draft.id},true),/VERSION_CONFLICT/)
        const sourcePolicyId=(await q.repository.read(q.principal.principalId,sourceAccount)).transitionManagement!.activePolicyId!
        const selectedImported={...imported,sourcePolicyId},finalTargetPolicy={...targetPolicy,importedFundingBindings:[selectedImported]}
        const targetDraft=await send(targetAccount,'previewTransitionPolicy',{...targetPreview,policy:finalTargetPolicy})
        const targetBefore=await q.repository.read(q.principal.principalId,targetAccount)
        const confirmTarget=await request(targetAccount,'confirmTransitionPolicy',{draftId:targetDraft.draft.id},true)
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(q.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(q.client.$executeRawUnsafe as any)(...args),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work({
            $queryRawUnsafe:<U=unknown>(sql:string,...args:any[])=>tx.$queryRawUnsafe<U>(sql,...args),
            $executeRawUnsafe:(sql:string,...args:any[])=>{if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE');return tx.$executeRawUnsafe(sql,...args)}}))}
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(q.principal,confirmTarget as any),/SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),targetBefore)
        assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-funding-binding')).length,0)
        const targetAccepted=await post(confirmTarget);assert.equal(targetAccepted.statusCode,200,targetAccepted.body)
        const replayTarget=await post(confirmTarget);assert.equal(replayTarget.statusCode,200,replayTarget.body)
        const targetBindings=await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-funding-binding')
        assert.equal(targetBindings.length,1);assert.equal(targetBindings[0].importedSourcePolicyId,sourcePolicyId)
        assert.deepEqual(targetBindings[0].batchRef,batchRef)
        assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-funding-batch')).length,0,'target does not clone the source batch')
        const targetHistory=await q.service.getTransitionHistory(q.principal,targetAccount,'policy',20,null,targetAccepted.json().policy.id) as any
        assert.deepEqual(targetHistory.row.policy.importedFundingBindings,[selectedImported])
        await assert.rejects(send(targetAccount,'previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,
          policy:{...finalTargetPolicy,importedFundingBindings:[{...selectedImported,sourcePolicyId:acceptedPolicy.policy.id}]}}),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        if(destination==='pp'){
          await assert.rejects(send(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId),/TRANSITION_PP_FUNDING_BRIDGE_REQUIRED/)
          assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'reservation')).length,0,'PP purposes are not invented from an external cash transfer')
        }else{
          if(scenario==='etf-external-buy'||scenario==='etf-prepool-paid'){
            const facts:Array<{ref:string;sha256:string}>=[]
            q.service.sources.factSources=[...q.service.sources.factSources!,{principalId:q.principal.principalId,accountId:targetAccount,target:null,
              effectiveFrom:time(0),validUntil:Date.parse(claim.validUntil),instruments:[...q.sources.instruments.values()],
              rolePolicyRefs:[],executionRefs:facts}]
            const register=async(seconds:number)=>{
              const fact={reservationId:null,legId:null,brokerExecutionId:'synthetic-unreserved-buy-'+seconds,eventType:'fill',
                instrumentId:'asset-1',direction:'buy',quantity:'2',grossAmount:'6',feeAmount:'0',occurredAt:time(seconds),
                evidenceRef:'synthetic-included-buy-'+seconds,relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
              facts.push({ref:fact.evidenceRef,sha256:hash(fact)})
              const originalMode=q.service.sources.normalMode
              q.service.sources.normalMode=true
              try{
                const draft=await send(targetAccount,'previewExecution',fact)
                await send(targetAccount,'confirmExecution',{draftId:draft.draft.id},true)
              }finally{q.service.sources.normalMode=originalMode}
              return fact
            }
            const before=await q.repository.read(q.principal.principalId,targetAccount)
            if(scenario==='etf-prepool-paid'){
              const fact=await register((Date.parse(prePoolCut.snapshot!.cash.asOf)-at)/1000)
              const factId=hash([fact.brokerExecutionId,'fill']),storedFact=await q.repository.entity<any>(q.principal.principalId,targetAccount,'execution-fact',factId)
              const rejected=await post(await request(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId))
              assert.equal(rejected.statusCode,409,rejected.body);assert.equal(rejected.json().code,'TRANSITION_FUNDING_HISTORY_REQUIRED')
              const payment={principalId:q.principal.principalId,accountId:targetAccount,currency:'CNY',executionFactId:factId,
                storedFactSha256:hash(storedFact),brokerNamespace:'synthetic-prepool-broker',market:'CN',brokerExecutionId:fact.brokerExecutionId,
                paidAmount:'6',debitedAt:fact.occurredAt,includedSnapshotPin:transferFundingSnapshotPin(prePoolCut)}
              const ref='synthetic-prepool-paid',source={sourceRef:ref,sourceSha256:hash(payment),rowId:'prepool-paid-row',asOf:time(6)}
              const loadPayment=async(body=payment,pendingCount=0)=>{
                const {loadNormalSources}=await import('../../src/platform/account-context/normalSources.js')
                const dir='/work/candidate/prepool-payment-'+randomUUID(),input=dir+'/input'
                mkdirSync(input,{recursive:true,mode:0o700})
                const evidence={ref,source:{...source,sourceSha256:hash(body)},payment:body},sha=(value:Buffer)=>createHash('sha256').update(value).digest('hex')
                const pending=Array.from({length:pendingCount},(_,index)=>{
                  const ref='000-pending-payment-'+index,payment={...body,executionFactId:hash(['missing-payment-fact',index]),brokerExecutionId:'missing-payment-'+index}
                  return {ref,source:{...source,sourceRef:ref,rowId:ref,sourceSha256:hash(payment)},payment}
                })
                const bytes=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-account-fact-source.v1',principalId:q.principal.principalId,
                  accountId:targetAccount,target:null,effectiveFrom:time(-7200),effectiveUntil:claim.validUntil,
                  instruments:[...q.sources.instruments.values()].map(({sourceSha256:_hash,...row})=>row),rolePolicyRefs:[],
                  executionRefs:[...facts,...pending.map(row=>({ref:row.ref,sha256:hash(row.payment)})),{ref,sha256:hash(body)}],externalPaymentSources:[...pending,evidence]}))
                writeFileSync(input+'/facts.json',bytes,{flag:'wx',mode:0o400})
                const use=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:q.principal.principalId,
                  userEvidenceRef:'synthetic-prepool-payment-not-real-account',allowedAccountIds:[targetAccount],allowedActions:['record_facts'],
                  issuedAt:time(-7200),validUntil:claim.validUntil,inputFiles:[{path:'facts.json',bytes:bytes.length,sha256:sha(bytes),role:'planning_input'}]}))
                writeFileSync(dir+'/use.json',use,{flag:'wx',mode:0o400})
                const loaded=loadNormalSources({facts:[{root:input,declarationPath:dir+'/use.json',declarationBytes:use.length,
                  declarationSha256:sha(use),expectedPrincipalId:q.principal.principalId,expectedAccountIds:[targetAccount],requiredUse:'record_facts'}],
                  syntheticControl:true},q.service.clock())
                assert.equal(loaded.planning.factSources?.length,1)
                q.service.sources.factSources=[...q.service.sources.factSources!.filter(row=>row.accountId!==targetAccount),...loaded.planning.factSources!]
              }
              const normal=async<T>(work:()=>Promise<T>)=>{const mode=q.service.sources.normalMode;q.service.sources.normalMode=true
                try{return await work()}finally{q.service.sources.normalMode=mode}}
              await loadPayment({...payment,paidAmount:'7'})
              const payload=async()=>({...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash(payment)}]})
              await assert.rejects(normal(async()=>send(targetAccount,'previewTransitionReconciliation',{
                ...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash({...payment,paidAmount:'7'})}]})),/EXTERNAL_PAYMENT_FACT_MISMATCH/)
              await loadPayment({...payment,includedSnapshotPin:{...payment.includedSnapshotPin,cashMaterialSha256:hash('wrong-cut')}})
              await assert.rejects(normal(async()=>send(targetAccount,'previewTransitionReconciliation',{
                ...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash({...payment,
                  includedSnapshotPin:{...payment.includedSnapshotPin,cashMaterialSha256:hash('wrong-cut')}})}]})),/EXTERNAL_PAYMENT_SNAPSHOT_REQUIRED/)
              const lateCutPayment={...payment,includedSnapshotPin:transferFundingSnapshotPin(targetCut)}
              await loadPayment(lateCutPayment)
              await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash(lateCutPayment)}]}))
              const lateRejected=await post(await request(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId))
              assert.equal(lateRejected.statusCode,409,lateRejected.body)
              assert.equal(lateRejected.json().code,'TRANSITION_FUNDING_HISTORY_REQUIRED','early debit plus a later cash cut is not prepool proof')
              await loadPayment()
              const entityState=async()=>hash(await q.client.$queryRawUnsafe(
                'SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId))
              const beforeChoices=await entityState()
              const options=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+token}}))
              assert.equal(options.statusCode,200,options.body)
              const option=options.json().externalPaymentChoices.find((row:any)=>row.lockedInput?.ref===ref)
              assert.equal(option?.status,'ready',options.body);assert.equal(option.summary.paidAmount,'6')
              assert.equal(await entityState(),beforeChoices,'GET payment choices writes no entities')
              await loadPayment(payment,100)
              const withPending=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+token}}))
              assert.equal(withPending.statusCode,200,withPending.body)
              assert.equal(withPending.json().externalPaymentChoices.filter((row:any)=>row.status==='pending').length,100)
              assert.equal(withPending.json().externalPaymentChoices[0].lockedInput.ref,ref,'payment ready is not hidden by 100 pending rows')
              assert.equal(await entityState(),beforeChoices)
              await loadPayment()
              const beforePreview=hash(await q.repository.read(q.principal.principalId,targetAccount))
              const preview=await normal(async()=>send(targetAccount,'previewTransitionReconciliation',await payload()))
              assert.equal(hash(await q.repository.read(q.principal.principalId,targetAccount)),beforePreview)
              const command=await request(targetAccount,'confirmTransitionReconciliation',{draftId:preview.draft.id},true)
              const beforeFailure=await entityState()
              const auditBroken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
              try{await assert.rejects(normal(()=>auditBroken.mutate(q.principal,command as any)),/SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE/)}
              finally{await auditBroken.close()}
              assert.equal(await entityState(),beforeFailure,'payment inclusion rolls back with the final audit')
              const accepted=await normal(async()=>post(command));assert.equal(accepted.statusCode,200,accepted.body)
              assert.equal(accepted.json().reconciliation.externalPaymentInclusions.length,1)
              assert.equal(accepted.json().reconciliation.externalSpendAttributions,undefined,'payment-only does not invent fund attribution')
              const replay=await normal(async()=>post(command));assert.equal(replay.statusCode,200,replay.body)
              const count=(await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length
              const second=await normal(async()=>reconcile(targetAccount,await payload()))
              assert.equal(second.reused,true)
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,count)
              const afterOptions=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+token}}))
              assert.equal(afterOptions.statusCode,200,afterOptions.body)
              assert(!afterOptions.json().externalPaymentChoices.some((row:any)=>row.lockedInput?.ref===ref),'confirmed payment is not a new action')
              const history=await q.service.getTransitionHistory(q.principal,targetAccount,'reconciliation',20,null,accepted.json().reconciliation.id) as any
              assert.equal(history.row.externalPaymentInclusions[0].payment.paidAmount,'6')
              const sameInstant={...payment,debitedAt:new Date(Date.parse(payment.debitedAt)+8*3600000).toISOString().replace('Z','+08:00')}
              assert.equal(compareTransitionCashInstants(sameInstant.debitedAt,payment.debitedAt),0)
              await loadPayment(sameInstant)
              const equivalent=await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash(sameInstant)}]}))
              assert.equal(equivalent.reused,true,'equivalent offset retains original payment receipt and raw evidence')
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,count)
              await loadPayment({...payment,debitedAt:time(1)})
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalPaymentEvidence:[{ref,sha256:hash({...payment,debitedAt:time(1)})}]})),
                /EXTERNAL_PAYMENT_FACT_MISMATCH|EXTERNAL_PAYMENT_IDENTITY_CONFLICT/,'a genuinely different debit instant remains rejected')
              await loadPayment()
              const noCutReceipt=accepted.json().reconciliation
              const noCutDraft=await q.repository.entity<any>(q.principal.principalId,targetAccount,'draft',noCutReceipt.draftId)
              const {externalChangesSummary:_newSummary,...legacyReceipt}=noCutReceipt
              // Downgrade only a real accepted event-only receipt to the historical persisted shape.
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify(legacyReceipt),q.principal.principalId,targetAccount,noCutReceipt.id)
              await q.client.$executeRawUnsafe("DELETE FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='draft' AND entityId=?",
                q.principal.principalId,targetAccount,noCutReceipt.draftId)
              const oldMaterial=await (q.service as any).externalChangeReceiptUsing(q.principal,targetAccount,noCutReceipt.id,q.client)
              assert.deepEqual(oldMaterial.changes,[],'old no-snapshot receipt cannot have economic coverage changes')
              const legacyState=await q.repository.read(q.principal.principalId,targetAccount)
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify({...legacyReceipt,sourceSnapshotId:'missing-economic-cut'}),q.principal.principalId,targetAccount,noCutReceipt.id)
              await assert.rejects((q.service as any).assertExternalCoverageHistoryUsing(q.principal,targetAccount,q.client,[],[],
                'TRANSITION_FUNDING_HISTORY_REQUIRED'),/TRANSITION_FUNDING_HISTORY_REQUIRED/)
              assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),legacyState)
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify(legacyReceipt),q.principal.principalId,targetAccount,noCutReceipt.id)
              const inclusions=await (q.service as any).confirmedPaymentInclusionsUsing(q.principal,targetAccount,q.client)
              const beforePool=(formedAt:string,rows=inclusions,rules:any[]=[])=>
                (q.service as any).paymentBeforePool(storedFact,rows,formedAt,rules,q.service.clock().toISOString())
              assert.equal(beforePool(time(4)),true)
              assert.equal(beforePool(payment.debitedAt),false,'equal payment/formation boundary is not strictly prepool')
              assert.equal(beforePool(time(4),inclusions.map((row:any)=>({...row,economicCutAt:time(4)}))),false)
              for(const field of ['monthCap','dailyCap','instrumentCap'])
                assert.equal(beforePool(time(4),inclusions,[{...policyInput.rules[0],[field]:'1'}]),false,'payment-only cannot exempt '+field)
              const currentClock=q.service.clock()
              try{
                q.setClock(new Date(currentClock.getTime()+86400000))
                assert.equal((q.service as any).paymentBeforePool(storedFact,inclusions,time(4),
                  [{...policyInput.rules[0],dailyCap:'1',monthCap:'1'}],currentClock.toISOString()),false,
                  'a later wall clock cannot erase usage in the already captured acceptance period')
                assert.equal(beforePool(time(4),inclusions,[{...policyInput.rules[0],dailyCap:'1'}]),true,
                  'proved prepool payment from a prior local day does not block an unrelated daily limit')
                assert.equal(beforePool(time(4),inclusions,[{...policyInput.rules[0],monthCap:'1'}]),false)
                q.setClock(new Date('2026-12-02T03:00:00Z'))
                assert.equal(beforePool(time(4),inclusions,[{...policyInput.rules[0],monthCap:'1',dailyCap:'1'}]),true)
                assert.equal(beforePool(time(4),[],[{...policyInput.rules[0],monthCap:'1'}]),false,'older trade alone still cannot prove actual payment')
                assert.equal(beforePool(time(4),inclusions,[{...policyInput.rules[0],instrumentCap:'1'}]),false)
              }finally{q.setClock(currentClock)}
              assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,before.snapshot)
              assert.equal(hash(await q.repository.entity(q.principal.principalId,targetAccount,'execution-fact',factId)),hash(storedFact))
              q.service.sources.factSources=q.service.sources.factSources!.filter(row=>row.accountId!==targetAccount)
              const permitted=await post(await request(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId))
              assert.equal(permitted.statusCode,200,permitted.body+' historical confirmation survives source withdrawal')
              assert.equal((await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',targetSeed.id)).remainingCash,'3')
              await q.repository.put(q.client,q.principal.principalId,targetAccount,'draft',noCutReceipt.draftId,noCutDraft)
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify(noCutReceipt),q.principal.principalId,targetAccount,noCutReceipt.id)
              return
            }
            await register(3)
            assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,before.snapshot,
              'explicit synthetic already-included historical facts do not apply another economic delta')
            const permitted=await post(await request(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId))
            assert.equal(permitted.statusCode,409,permitted.body)
            assert.equal(permitted.json().code,'TRANSITION_FUNDING_HISTORY_REQUIRED',
              'an early trade timestamp alone is not proof of debit before the pool formed')
            await register(5)
            const newer=await send(targetAccount,'startRun',{strategyKey:targetInstance.strategyKey},false,targetInstance.instanceId)
            let current:any
            for(let attempt=0;attempt<100;attempt++){
              current=(await q.service.getRunV2(q.principal,targetAccount,targetInstance.instanceId,newer.runId) as any).run
              if(!['queued','running'].includes(current.status))break
              await new Promise(resolve=>setTimeout(resolve,25))
            }
            assert.equal(current.status,'succeeded',JSON.stringify(current.blockers))
            const rejected=await post(await request(targetAccount,'decidePlan',{runId:current.id,decision:'accepted'},true,targetInstance.instanceId))
            assert.equal(rejected.statusCode,409,rejected.body);assert.equal(rejected.json().code,'TRANSITION_FUNDING_HISTORY_REQUIRED')
            assert.equal(await q.repository.entity(q.principal.principalId,targetAccount,'reservation',current.id),null)
            assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,before.snapshot)
            assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'execution-fact')).filter(row=>row.reservationId===null).length,2)
            return
          }
          if(roleAccount){
            q.setClock(new Date(time(7)))
            const actualFact={reservationId:null,legId:null,brokerExecutionId:'synthetic-attributed-external-buy',eventType:'fill',
              instrumentId:'asset-1',direction:'buy',quantity:'2',grossAmount:'5.9',feeAmount:'0.1',occurredAt:time(7),
              evidenceRef:'synthetic-attributed-external-fact',relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
            const changed=structuredClone(targetCut.snapshot!)
            changed.snapshotId='synthetic-external-paid-cut';changed.sourceSetSha256=hash(changed.snapshotId)
            changed.asOf=time(7);changed.recordedAt=time(7);changed.cash.asOf=time(7);changed.cash.availableAmount=lowBalance?'2':'102'
            changed.holdings=changed.holdings.map(holding=>({...holding,quantity:'12',sellableQuantity:'12',costAmount:'66',asOf:time(7)}))
            const externalChange={eventId:actualFact.brokerExecutionId,holdingId:'holding-1',kind:'external_trade',
              source:{sourceRef:'synthetic-attributed-external-cover',sourceSha256:hash(actualFact),rowId:'actual-buy-row',asOf:time(7)},
              explanation:'synthetic actual buy2 gross5.90 plus fee0.10 already in the new cash and holdings'}
            const changedReceipt=await reconcile(targetAccount,{...await base(targetAccount),snapshot:changed,coverage:{
              baselineSnapshotVersion:targetCut.snapshotVersion,sourceSetSha256:changed.sourceSetSha256,
              factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-paid-complete'},originalRows:[],transitionRows:[],
              externalChanges:[externalChange]}})
            const paidCut=await q.repository.read(q.principal.principalId,targetAccount)
            assert.equal(paidCut.snapshot!.cash.availableAmount,lowBalance?'2':'102');assert.equal(paidCut.snapshot!.holdings[0].quantity,'12')
            const roleDraft=await send(targetAccount,'previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:targetAccount,
              sourceSnapshotId:paidCut.snapshot!.snapshotId,expectedRoleVersion:paidCut.roleVersion??0,
              reason:'synthetic external buy2 stays transition and shares the ETF budget, without strategy takeover',
              sourceRef:'synthetic-paid-budget-attribution',sourceSha256:hash('synthetic-paid-budget-attribution'),rows:[{
                roleId:'synthetic-paid-transition-two',holdingId:'holding-1',expectedHoldingVersion:paidCut.snapshot!.holdings[0].version,
                quantity:'2',role:'core',budgetStrategyKey:targetInstance.strategyKey,managementState:'transition',managedSliceId:null,
                policyRef:null,policySha256:null}]})
            await send(targetAccount,'confirmRoles',{draftId:roleDraft.draft.id},true)
            q.sources.verifiedArtifacts.set(credit.withdrawableProofRef!,hash(transitionAvailabilityClaim(credit,paidCut)))
            const refreshLink={intentPlanId:link.intentPlanId,
              intentStepId:link.intentStepId,debit,credit,expectedSourceSnapshotVersion:sourceCurrent.snapshotVersion,
              expectedTargetSnapshotVersion:paidCut.snapshotVersion}
            await assert.rejects(reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[refreshLink]}),/TRANSFER_COVERAGE_REQUIRED/)
            assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).transitionTransferCoverage,paidCut.transitionTransferCoverage,
              'a source-side link cannot write target coverage')
            if(lowBalance)await assert.rejects(reconcile(targetAccount,{...await base(targetAccount),transferLinks:[refreshLink]}),/TRANSFER_COVERAGE_REQUIRED/,
              'v1 keeps its original full-credit balance guard')
            else{
            const refreshDraft=await send(targetAccount,'previewTransitionReconciliation',{...await base(targetAccount),transferLinks:[refreshLink]})
            assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).transitionTransferCoverage,paidCut.transitionTransferCoverage,
              'fresh availability preview has no context effect')
            const refreshCommand=await request(targetAccount,'confirmTransitionReconciliation',{draftId:refreshDraft.draft.id},true)
            const refreshReply=await post(refreshCommand);assert.equal(refreshReply.statusCode,200,refreshReply.body)
            const renewed=refreshReply.json() as any
            assert.equal(renewed.reconciliation.transferLinkIds.length,1)
            assert.equal((await q.repository.read(q.principal.principalId,targetAccount)).transitionTransferCoverage?.[0].proofKind,'verified_source_availability')
            const pointerBefore=hash(await q.repository.read(q.principal.principalId,targetAccount))
            const hiddenPointers=[...renewed.reconciliation.transferLinkIds,renewed.reconciliation.payloadSha256]
            for(const path of ['/api/v1/platform-workflow/v2/transition-history?accountId='+targetAccount+'&kind=reconciliation',
              '/api/v1/platform-workflow/v2/transition-history/'+renewed.reconciliation.id+'?accountId='+targetAccount+'&kind=reconciliation']){
              const masked=await app.inject({method:'GET',url:path,headers:{authorization:'Bearer '+restrictedToken}})
              assert.equal(masked.statusCode,200,masked.body);assert.equal(masked.json().redaction.canonicalPayloadAvailable,false)
              for(const pointer of hiddenPointers)assert(!masked.body.includes(pointer),'pointer-only history leaked cross-account dependency')
            }
            const maskedPointerReplay=await post(refreshCommand,restrictedToken)
            assert.equal(maskedPointerReplay.statusCode,200,maskedPointerReplay.body)
            assert.equal(maskedPointerReplay.json().redaction.canonicalPayloadAvailable,false)
            for(const pointer of hiddenPointers)assert(!maskedPointerReplay.body.includes(pointer),'pointer-only cached replay leaked dependency')
            assert.equal(hash(await q.repository.read(q.principal.principalId,targetAccount)),pointerBefore)
            }
            const refs=new Map<string,string>([[actualFact.evidenceRef,hash(actualFact)],[externalChange.source.sourceRef,hash(externalChange)],
              [credit.sourceRef,hash(credit)]])
            let declared:Array<{ref:string;claim:ReturnType<typeof externalSpendClaimSchema.parse>}>=[]
            let independentSources:Array<{ref:string;claim:ReturnType<typeof independentFundingClaimSchema.parse>}>=[]
            let revision=0
            const loadLeaf=async(sourceDeadline=claim.validUntil)=>{
              const {loadNormalSources}=await import('../../src/platform/account-context/normalSources.js')
              const dir='/work/candidate/external-spend-'+scenario+'-'+(++revision),input=dir+'/input'
              mkdirSync(input,{recursive:true,mode:0o700})
              const bytes=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-account-fact-source.v1',principalId:q.principal.principalId,
                accountId:targetAccount,target:null,effectiveFrom:time(0),effectiveUntil:sourceDeadline,
                instruments:[...q.sources.instruments.values()].map(({sourceSha256:_source,...instrument})=>instrument),
                rolePolicyRefs:[],executionRefs:[...refs].map(([ref,sha256])=>({ref,sha256})),
                externalSpendClaims:declared,independentFundingSources:independentSources,transferPartSources:[credit]}))
              writeFileSync(input+'/facts.json',bytes,{flag:'wx',mode:0o400})
              const sha=(value:Buffer)=>createHash('sha256').update(value).digest('hex')
              const use=Buffer.from(JSON.stringify({schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:q.principal.principalId,
                userEvidenceRef:'synthetic-external-spend-not-real-account',allowedAccountIds:[targetAccount],allowedActions:['record_facts'],
                issuedAt:time(0),validUntil:sourceDeadline,inputFiles:[{path:'facts.json',bytes:bytes.length,sha256:sha(bytes),role:'planning_input'}]}))
              writeFileSync(dir+'/use.json',use,{flag:'wx',mode:0o400})
              const loaded=loadNormalSources({facts:[{root:input,declarationPath:dir+'/use.json',declarationBytes:use.length,
                declarationSha256:sha(use),expectedPrincipalId:q.principal.principalId,expectedAccountIds:[targetAccount],requiredUse:'record_facts'}],
                syntheticControl:true},q.service.clock())
              assert.equal(loaded.planning.factSources?.length,1,'strict original loader admits the exact account leaf')
              assert.deepEqual(loaded.planning.factSources![0].transferPartSources,[credit],'normal source does not manufacture or rewrite transfer facts')
              q.service.sources.factSources=[...q.service.sources.factSources!.filter(row=>row.accountId!==targetAccount),...loaded.planning.factSources!]
              for(const [ref,sha256]of refs)q.sources.verifiedArtifacts.set(ref,sha256)
            }
            const normal=async<T>(work:()=>Promise<T>)=>{const mode=q.service.sources.normalMode;q.service.sources.normalMode=true
              try{return await work()}finally{q.service.sources.normalMode=mode}}
            await loadLeaf()
            const factDraft=await normal(()=>send(targetAccount,'previewExecution',actualFact))
            await normal(()=>send(targetAccount,'confirmExecution',{draftId:factDraft.draft.id},true))
            const factId=hash([actualFact.brokerExecutionId,'fill'])
            const storedFact=await q.repository.entity<any>(q.principal.principalId,targetAccount,'execution-fact',factId)
            const makeRun=async(amount:string,independentFundingRef?:{independentPurposeId:string;releaseId:string},requireSucceeded=true,quantity='1')=>{
              const ctx=await q.repository.read(q.principal.principalId,targetAccount),view=instanceView(ctx,ctx.instances![targetInstance.instanceId])
              const price=decimal(units(amount,2)/units(quantity,0),2)
              const current=structuredClone(targetEvidence),marketValue=decimal(units(price,2)*12n,2),observedAt=q.service.clock().toISOString()
              current.asOf=observedAt;current.expiresAt=new Date(q.service.clock().getTime()+600000).toISOString()
              current.sourceSha256=hash([scenario,'current-price',amount,observedAt]);current.snapshotHash=hash(view.snapshot)
              current.quotes=current.quotes.map(row=>({...row,price,sourceSha256:hash([scenario,'quote',amount,observedAt]),observedAt,publishedAt:observedAt}))
              current.engineOutput.legs=current.engineOutput.legs.map(row=>({...row,id:'external-remaining-'+amount,quantity,price,amount}))
              current.engineOutput.inputHash=hash(view.snapshot);current.risk.snapshotId=view.snapshot!.snapshotId
              current.instanceScope={...current.instanceScope!,snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),
                basketTotal:decimal(units(paidCut.snapshot!.cash.availableAmount!,2)+units(price,2)*10n,2)}
              q.sources.evidence.set(planningEvidenceKey(view),current)
              const valuation=await send(targetAccount,'previewValuation',{snapshotId:ctx.snapshot!.snapshotId,asOf:observedAt,
                sourceRef:'synthetic-paid-value-'+amount,sourceSha256:hash(['paid-value',amount]),rows:[{holdingId:'holding-1',
                  expectedHoldingVersion:ctx.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',marketValue,cnyValue:marketValue,
                  fxSourceRef:null,observedAt,publishedAt:observedAt,sourceSha256:hash(['paid-value',amount])}]})
              await send(targetAccount,'confirmValuation',{draftId:valuation.draft.id},true)
              const started=await send(targetAccount,'startRun',{strategyKey:targetInstance.strategyKey,...(independentFundingRef?{independentFundingRef}:{})},false,targetInstance.instanceId)
              let run:any
              for(let attempt=0;attempt<100;attempt++){
                run=(await q.service.getRunV2(q.principal,targetAccount,targetInstance.instanceId,started.runId) as any).run
                if(!['queued','running'].includes(run.status))break
                await new Promise(resolve=>setTimeout(resolve,25))
              }
              if(requireSucceeded)assert.equal(run.status,'succeeded',JSON.stringify(run.blockers));return run
            }
            const decide=async(run:any)=>{
              const ctx=await q.repository.read(q.principal.principalId,targetAccount)
              const preview=await send(targetAccount,'previewCoordinatedPlan',{expectedRoleVersion:ctx.roleVersion??0,
                reason:'synthetic role-aware external-spend funding control',runRefs:[{instanceId:targetInstance.instanceId,runId:run.id}],legacyPlanRefs:[]})
              const accepted=await send(targetAccount,'confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,
                reason:'synthetic role-aware external-spend funding control'},true)
              assert.equal(accepted.parentPlan.childReservationIds.length,1)
              return q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',accepted.parentPlan.childReservationIds[0])
            }
            const expireUnused=async(child:any)=>{
              assert(!child.submittedLegs?.length);assert.equal(Object.keys(child.filledQuantities).length,0)
              q.setClock(new Date(Date.parse(child.expiresAt)+1))
              await send(targetAccount,'expireReservations',{},true)
              assert.equal((await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',child.id)).status,'released')
            }
            if(!lowBalance){
            const unknown=await makeRun('3')
            await assert.rejects(send(targetAccount,'decidePlan',{runId:unknown.id,decision:'accepted'},true,targetInstance.instanceId),/COORDINATED_PLAN_REQUIRED/)
            await assert.rejects(decide(unknown),/TRANSITION_FUNDING_HISTORY_REQUIRED/)
            assert.equal(await q.repository.entity(q.principal.principalId,targetAccount,'reservation',unknown.id),null)
            }
            const payment={principalId:q.principal.principalId,accountId:targetAccount,currency:'CNY',executionFactId:factId,
              storedFactSha256:hash(storedFact),brokerNamespace:'synthetic-external-broker',market:'CN',brokerExecutionId:actualFact.brokerExecutionId,
              paidAmount:'6',debitedAt:time(7),includedSnapshotPin:transferFundingSnapshotPin(paidCut)}
            const independentClaim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',
              principalId:q.principal.principalId,accountId:targetAccount,currency:'CNY',bindingId:targetBindings[0].id,
              bindingSha256:hash(targetBindings[0]),familyKey:targetBindings[0].familyKey,batchRef,independentPurposeId:'synthetic-independent-external',
              economicOrigin:{namespace:'synthetic-bank',id:'independent-eight',sourceRef:paidCut.snapshot!.cash.sourceRef,
                sourceSha256:hash('synthetic-original-eight'),rowId:'original-eight',firstAvailableAt:time(0),initialCapacity:'8'},
              snapshotId:paidCut.snapshot!.snapshotId,sourceSetSha256:paidCut.snapshot!.sourceSetSha256,
              cashMaterialSha256:transitionCashMaterialHash(paidCut),currentBalance:'2',asOf:time(7),validUntil:claim.validUntil,
              excludedBatchRefs:[batchRef],disjointOriginKeys:[],coveredExecutionIds:[factId]})
            const originRef='synthetic-independent-external-origin'
            if(scenario==='etf-independent-buy'){
              independentSources=[{ref:originRef,claim:independentClaim}];refs.set(originRef,hash(independentClaim))
            }
            const fragment=stored.fundingBridge!.fragments[0]
            const attributed=externalSpendClaimSchema.parse({schemaVersion:'fams.external-spend-attribution.v1',principalId:q.principal.principalId,
              accountId:targetAccount,currency:'CNY',fact:{executionFactId:factId,sourceFactSha256:hash(actualFact),storedFactSha256:hash(storedFact),
                brokerNamespace:payment.brokerNamespace,market:'CN',brokerExecutionId:actualFact.brokerExecutionId,instrumentId:'asset-1',
                occurredAt:actualFact.occurredAt,grossAmount:'5.9',feeAmount:'0.1',paidAmount:'6'},
              debit:{source:{sourceRef:'synthetic-paid-debit',sourceSha256:hash(payment),rowId:'paid-six',asOf:time(7)},payment},
              attribution:attributedBuy?{kind:'batch',batchRef,rootPolicyId:acceptedPolicy.policy.id,
                rootRulesDigest:transitionFundingRulesDigest(policyInput.rules),executionLocalPolicyId:targetAccepted.json().policy.id,
                allocations:[{partKey:fragment.key,partSha256:hash(fragment),fromNet:'0',toNet:'6'}]}:
                {kind:'independent',originSource:{ref:originRef,sha256:hash(independentClaim)},originClaim:independentClaim,
                  allocations:[{fromNet:'0',toNet:'6'}]},
              coverageAliases:[{reconciliationId:changedReceipt.reconciliation.id,changeSha256:hash(externalChange)}],asOf:time(7),validUntil:claim.validUntil})
            assert(!externalSpendClaimSchema.safeParse({...attributed,arbitraryAuthority:true}).success)
            assert(!externalSpendClaimSchema.safeParse({...attributed,fact:{...attributed.fact,paidAmount:'5.9'}}).success)
            const precise=structuredClone(attributed)
            precise.fact.occurredAt=time(7).replace('.000Z','.0001Z')
            precise.debit.payment.debitedAt=time(7).replace('.000Z','.0002Z')
            precise.debit.payment.includedSnapshotPin.cashAsOf=time(7).replace('.000Z','.0003Z')
            precise.debit.source.asOf=time(7).replace('.000Z','.0004Z');precise.asOf=time(7).replace('.000Z','.0005Z')
            assert(externalSpendClaimSchema.safeParse(precise).success,'sub-millisecond ordered times remain valid')
            const reversed=structuredClone(precise);reversed.fact.occurredAt=time(7).replace('.000Z','.0009Z')
            assert(!externalSpendClaimSchema.safeParse(reversed).success,'same-millisecond reversed trade/payment must fail schema')
            const earlierSource=structuredClone(precise);earlierSource.debit.source.asOf=time(7).replace('.000Z','.0001Z')
            assert(!externalSpendClaimSchema.safeParse(earlierSource).success,'payment cannot follow its source inside one millisecond')
            const equivalent=structuredClone(precise)
            equivalent.debit.payment.debitedAt=precise.fact.occurredAt.replace('T11:00:07.0001Z','T19:00:07.000100+08:00')
            assert(externalSpendClaimSchema.safeParse(equivalent).success,'equivalent zone/fraction form is not reordered or rewritten')
            const spendOptions=async(bearer=token)=>normal(async()=>{
              const response=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+bearer}})
              assert.equal(response.statusCode,200,response.body)
              return response.json().externalSpendChoices as any[]|undefined
            })
            const invalid=async(tag:string,mutate:(claim:typeof attributed)=>void,expected:RegExp,repairPaymentHash=true)=>{
              const bad=structuredClone(attributed);mutate(bad)
              if(repairPaymentHash)bad.debit.source.sourceSha256=hash(bad.debit.payment)
              assert(externalSpendClaimSchema.safeParse(bad).success,'semantic control must reach the real kernel: '+tag)
              const ref='synthetic-bad-spend-'+tag;refs.set(ref,hash(bad));refs.set(bad.debit.source.sourceRef,hash(bad.debit.payment))
              declared=[{ref,claim:bad}];await loadLeaf()
              const before=await q.repository.read(q.principal.principalId,targetAccount)
              const pending=(await spendOptions())?.find(row=>row.summary.brokerExecutionId===bad.fact.brokerExecutionId)
              assert(pending);assert.equal(pending.status,'pending');assert.equal(pending.lockedInput,null)
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{ref,sha256:hash(bad)}]})),expected)
              assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,before.snapshot)
              assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
                .flatMap(row=>row.externalSpendAttributions??[]).length,0)
              refs.delete(ref)
            }
            await invalid('wrong-fact',bad=>{bad.fact.storedFactSha256=hash('wrong-fact');bad.debit.payment.storedFactSha256=bad.fact.storedFactSha256},/EXTERNAL_SPEND_FACT_MISMATCH/)
            await invalid('wrong-market',bad=>{bad.fact.market='US';bad.debit.payment.market='US'},/EXTERNAL_SPEND_SCOPE_MISMATCH/)
            await invalid('fake-cash-cut',bad=>{bad.debit.payment.includedSnapshotPin.cashMaterialSha256=hash('fake-cash-cut')},/EXTERNAL_SPEND_SNAPSHOT_REQUIRED/)
            await invalid('bad-payment-hash',bad=>{bad.debit.source.sourceSha256=hash('not-the-payment')},/EXTERNAL_SPEND_SOURCE_REQUIRED/,false)
            await invalid('missing-alias',bad=>{bad.coverageAliases![0].changeSha256=hash('nonexistent-row')},/EXTERNAL_SPEND_ALIAS_REQUIRED/)
            await invalid('range-overflow',bad=>{bad.attribution.allocations[0].fromNet='3';bad.attribution.allocations[0].toNet='9'},
              attributedBuy?/EXTERNAL_SPEND_PART_REQUIRED/:/EXTERNAL_SPEND_ORIGIN_REQUIRED/)
            if(scenario==='etf-independent-buy')await invalid('wrong-origin',bad=>{
              if(bad.attribution.kind==='independent')bad.attribution.originSource.sha256=hash('not-the-origin')
            },/EXTERNAL_SPEND_ORIGIN_REQUIRED/)
            if(scenario==='etf-independent-buy'){
              const sameCredit=independentFundingClaimSchema.parse({...independentClaim,economicOrigin:{...independentClaim.economicOrigin,
                sourceRef:credit.sourceRef,sourceSha256:credit.sourceSha256,rowId:credit.rowId}})
              independentSources=[{ref:originRef,claim:sameCredit}];refs.set(originRef,hash(sameCredit))
              await invalid('same-credit-masquerades-as-independent',bad=>{
                if(bad.attribution.kind==='independent'){
                  bad.attribution.originClaim=sameCredit;bad.attribution.originSource.sha256=hash(sameCredit)
                }
              },/TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT/)
              independentSources=[{ref:originRef,claim:independentClaim}];refs.set(originRef,hash(independentClaim))
            }
            const alternate=structuredClone(attributed);alternate.attribution.allocations[0].fromNet='1';alternate.attribution.allocations[0].toNet='7'
            const goodRef='synthetic-precise-external-spend',otherRef='synthetic-conflicting-external-spend'
            refs.set(goodRef,hash(attributed));refs.set(otherRef,hash(alternate));refs.set(attributed.debit.source.sourceRef,hash(payment))
            declared=[{ref:goodRef,claim:attributed},{ref:otherRef,claim:alternate}];await loadLeaf()
            await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{ref:goodRef,sha256:hash(attributed)}]})),/EXTERNAL_SPEND_ATTRIBUTION_CONFLICT/)
            refs.delete(otherRef)
            const evidence={ref:'synthetic-precise-external-spend',sha256:hash(attributed)}
            refs.set(payment.brokerExecutionId+'-not-used',hash('not-authority'))
            refs.set(attributed.debit.source.sourceRef,hash(payment));refs.set(evidence.ref,evidence.sha256);declared=[{ref:evidence.ref,claim:attributed}]
            await loadLeaf()
            if(scenario==='etf-attributed-buy'){
              const historical=(await q.repository.entities<any>(q.principal.principalId,sourceAccount,'reservation'))[0]
              assert(historical?.transitionDependencyRef)
              const unrelatedAccount='synthetic-independent-legacy-account',historicalId='synthetic-legacy-missing-import-parts'
              const incomplete={...historical,id:historicalId,transitionDependencyRef:{...historical.transitionDependencyRef,
                sourcePartAllocations:undefined,importedFunding:undefined}}
              // An incomplete historical fixture must block its own account, not unrelated T.
              const insert=(account:string)=>q.client.$executeRawUnsafe(
                "INSERT INTO PlatformAccountEntity(principalId,accountId,kind,entityId,dataJson) VALUES(?,?,'reservation',?,?)",
                q.principal.principalId,account,historicalId,JSON.stringify(incomplete))
              const remove=(account:string)=>q.client.$executeRawUnsafe(
                "DELETE FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='reservation' AND entityId=?",
                q.principal.principalId,account,historicalId)
              await insert(unrelatedAccount)
              try{
                const independent=await normal<{attributions:any[]}>(()=>(q.service as any).prepareExternalSpendsUsing(q.principal,targetAccount,
                  paidCut,q.client,[evidence]))
                assert.equal(independent.attributions.length,1,'unrelated account missing history cannot block this exact physical attribution')
                await insert(targetAccount)
                try{await assert.rejects(normal(()=>(q.service as any).prepareExternalSpendsUsing(q.principal,targetAccount,paidCut,q.client,[evidence])),
                  /TRANSITION_FUNDING_HISTORY_REQUIRED|EXTERNAL_SPEND_RANGE_CONFLICT/)}finally{await remove(targetAccount)}
              }finally{await remove(unrelatedAccount)}
            }
            if(lowBalance){
              const current=await q.repository.read(q.principal.principalId,targetAccount)
              assert.equal(prePoolCut.snapshot!.cash.availableAmount,'100','original fixture baseline is kept, not a real account')
              assert.equal(targetCut.snapshot!.cash.availableAmount,'8');assert.equal(current.snapshot!.cash.availableAmount,'2')
              const state=await (q.service as any).transitionTransferState(q.principal,q.client)
              await assert.rejects((q.service as any).buildAvailabilityContinuityUsing(q.principal,targetAccount,current,stored,state,q.client,claim.validUntil),
                /TRANSFER_CONTINUITY_BALANCE_REQUIRED/,'bank2 by itself cannot prove that credit8 paid6')
              const pending=await normal<{attributions:any[]}>(()=>(q.service as any).prepareExternalSpendsUsing(q.principal,targetAccount,current,q.client,[evidence]))
              const continuity=await normal<TransferAvailabilityContinuity>(()=>(q.service as any).buildAvailabilityContinuityUsing(q.principal,targetAccount,current,
                stored,state,q.client,claim.validUntil,pending.attributions))
              assert.equal(continuity.originalNet,'8');assert.equal(continuity.includedSpent,'6');assert.equal(continuity.remainingNet,'2')
              assert.equal(continuity.paid.length,1);assert.equal(continuity.paid[0].fromNet,'0');assert.equal(continuity.paid[0].toNet,'6')
              if(splitContinuity)await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[evidence]}))
              const continuityRef='synthetic-credit-eight-paid-six-continuity',continuityProof={ref:continuityRef,sha256:hash(continuity)}
              refs.set(continuityRef,continuityProof.sha256);await loadLeaf()
              const resumedLink={...refreshLink,availabilityContinuityProof:continuityProof}
              const payload=async()=>({...await base(targetAccount),externalSpendEvidence:splitContinuity?[]:[evidence],transferLinks:[resumedLink]})
              const beforeChoices=await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId)
              const options=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+token}}))
              assert.equal(options.statusCode,200,options.body)
              const choice=options.json().transferContinuityChoices.find((row:any)=>row.lockedInput?.transferLink?.availabilityContinuityProof.ref===continuityRef)
              assert(choice,options.body);assert.deepEqual(choice.summary,{originalNet:'8',includedSpent:'6',remainingNet:'2',bankAvailable:'2',currency:'CNY'})
              assert.deepEqual(choice.lockedInput.externalSpendEvidence,splitContinuity?[]:[evidence])
              assert.deepEqual(await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId),beforeChoices,
                'GET continuity option and bundled evidence are read-only')
              const restrictedOptions=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+restrictedToken}}))
              assert.equal(restrictedOptions.statusCode,200,restrictedOptions.body);assert(!restrictedOptions.body.includes(continuityProof.sha256))
              await assert.rejects(normal(async()=>reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[resumedLink]})),
                /TRANSFER_CONTINUITY_SCOPE_REQUIRED/,'a source command cannot write target continuity')
              const restricted=await normal(async()=>post(await request(targetAccount,'previewTransitionReconciliation',await payload()),restrictedToken))
              assert.equal(restricted.statusCode,403,restricted.body)
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[evidence],
                transferLinks:[{...resumedLink,availabilityContinuityProof:{...continuityProof,sha256:hash('wrong-continuity')}}]})),
                /TRANSFER_CONTINUITY_SOURCE_REQUIRED/)
              await loadLeaf(time(20));q.setClock(new Date(time(20)))
              await assert.rejects(normal(async()=>reconcile(targetAccount,await payload())),/EXTERNAL_SPEND_SOURCE_REQUIRED|TRANSFER_CONTINUITY_SOURCE_REQUIRED/)
              q.setClock(new Date(time(7)));await loadLeaf()
              const sourceBefore=hash(await q.repository.read(q.principal.principalId,sourceAccount)),before=await q.repository.read(q.principal.principalId,targetAccount)
              const preview=await normal(async()=>send(targetAccount,'previewTransitionReconciliation',await payload()))
              assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),before,'continuity preview is read-only')
              const confirm=await request(targetAccount,'confirmTransitionReconciliation',{draftId:preview.draft.id},true)
              const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
              try{await assert.rejects(normal(()=>broken.mutate(q.principal,confirm as any)),/SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE/)}finally{await broken.close()}
              assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),before)
              assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
                .flatMap(row=>row.externalSpendAttributions??[]).length,splitContinuity?1:0,'failed audit preserves prior attribution and rolls back this command')
              const accepted=await normal(()=>post(confirm));assert.equal(accepted.statusCode,200,accepted.body)
              assert.equal(accepted.json().reconciliation.transferAvailabilityContinuities[0].claim.remainingNet,'2')
              assert.equal(accepted.json().reconciliation.transferAvailabilityContinuities[0].bankAvailable,'2')
              assert.equal((await q.repository.read(q.principal.principalId,targetAccount)).transitionTransferCoverage?.[0].proofKind,'verified_spend_continuity')
              const [linked]=await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-transfer-link')
              assert.equal(linked.validation.availabilityContinuity.claim.remainingNet,'2')
              assert.equal(hash(linked.fundingBridge),hash(stored.fundingBridge));assert.equal(credit.net,'8')
              assert.equal(hash(await q.repository.entity(q.principal.principalId,sourceAccount,'transition-transfer-link',stored.id)),linkHash)
              assert.equal(hash(await q.repository.read(q.principal.principalId,sourceAccount)),sourceBefore)
              assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,before.snapshot)
              const replay=await normal(()=>post(confirm));assert.deepEqual(replay.json(),accepted.json())
              const count=(await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length
              const same=await normal(async()=>reconcile(targetAccount,await payload()));assert.equal(same.reused,true)
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,count)
              const aliasRef=continuityRef+'-new-ref';refs.set(aliasRef,continuityProof.sha256);await loadLeaf()
              const alias=await normal(async()=>reconcile(targetAccount,{...await payload(),transferLinks:[{
                ...resumedLink,availabilityContinuityProof:{ref:aliasRef,sha256:continuityProof.sha256}}]}))
              assert.equal(alias.reused,true,'same confirmed continuity under a new allowed ref does not replace immutable history')
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,count)
              assert.equal(hash(await q.repository.entity(q.principal.principalId,targetAccount,'transition-transfer-link',linked.id)),hash(linked))
              const afterOptions=await normal(()=>app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
                headers:{authorization:'Bearer '+token}}))
              assert.equal(afterOptions.statusCode,200,afterOptions.body)
              assert(!afterOptions.json().transferContinuityChoices.some((row:any)=>row.lockedInput?.transferLink?.availabilityContinuityProof.ref===continuityRef))
              const two=await makeRun('2',undefined,true,'2'),reservation=await decide(two)
              assert.deepEqual(reservation.transitionDependencyRef.sourcePartAllocations.map(({partKey:_key,legId:_leg,...row}:any)=>row),[{fromNet:'6',toNet:'8'}])
              if(!splitContinuity){
                assert.equal(reservation.legSources[0].roleId,'synthetic-paid-transition-two',
                  'the original transition core signal remains usable without promoting its existing shares')
                const legId=reservation.legs[0].id,fillBrokerId='synthetic-continuity-reservation-paid-one'
                const execution=async(eventType:string,brokerExecutionId:string,extra:Record<string,unknown>={})=>{
                  const fact={reservationId:reservation.id,legId,brokerExecutionId,eventType,instrumentId:'asset-1',direction:'buy',
                    quantity:'1',grossAmount:'0.9',feeAmount:'0.1',occurredAt:q.service.clock().toISOString(),
                    evidenceRef:'synthetic-'+brokerExecutionId,relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false,...extra}
                  const draft=await send(targetAccount,'previewExecution',fact,false,targetInstance.instanceId)
                  const command=await request(targetAccount,'confirmExecution',{draftId:draft.draft.id},true,targetInstance.instanceId)
                  const response=await post(command);assert.equal(response.statusCode,200,response.body)
                  return {command,value:response.json()}
                }
                q.setClock(new Date(time(8)))
                const filled=await execution('fill',fillBrokerId)
                const afterFill=await q.repository.read(q.principal.principalId,targetAccount)
                assert.equal(afterFill.snapshot!.cash.availableAmount,'1','gross0.9 + fee0.1 is deducted once from bank2')
                assert.equal(afterFill.snapshot!.holdings[0].quantity,'13')
                const partial=await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',reservation.id)
                assert.equal(partial.filledQuantities[legId],'1');assert.equal(partial.remainingCash,'1')
                const replayFill=await post(filled.command);assert.deepEqual(replayFill.json(),filled.value)
                assert.equal(hash(await q.repository.read(q.principal.principalId,targetAccount)),hash(afterFill))
                q.setClock(new Date(time(9)))
                await execution('settled','synthetic-continuity-settled-one',{relatedFillId:fillBrokerId})
                q.setClock(new Date(time(10)))
                await execution('cancel','synthetic-continuity-cancel-unfilled-one',{grossAmount:null,feeAmount:null})
                const final=await q.repository.read(q.principal.principalId,targetAccount)
                const closed=await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',reservation.id)
                assert.equal(closed.status,'settled');assert.equal(closed.remainingCash,'0')
                assert.equal(closed.filledQuantities[legId],'1');assert.equal(closed.settledQuantities[legId],'1')
                assert.equal(final.snapshot!.cash.availableAmount,'1','cancel never refunds the already-paid gross/fee')
                assert.equal(final.snapshot!.holdings[0].quantity,'13');assert.equal(final.snapshot!.holdings[0].sellableQuantity,'13')
                assert.equal(final.snapshot!.holdings[0].frozenQuantity,'0')
                assert.equal(final.roleAllocationSet!.input.rows.find(row=>row.roleId==='synthetic-paid-transition-two')!.quantity,'2')
                assert.equal(final.managedSlices!.find(row=>row.instanceId===targetInstance.instanceId)!.allocatedQuantity,'11')
                assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank)
                assert.equal(hash(await q.repository.entity(q.principal.principalId,sourceAccount,'transition-transfer-link',stored.id)),linkHash)
                q.setClock(new Date(time(12)))
                const preciseCut=structuredClone(final.snapshot!),preciseAt=time(11).replace('.000Z','.0009Z')
                preciseCut.snapshotId='synthetic-continuity-forward-cut';preciseCut.sourceSetSha256=hash(preciseCut.snapshotId)
                preciseCut.asOf=preciseAt;preciseCut.recordedAt=time(12);preciseCut.cash.asOf=preciseAt
                await reconcile(targetAccount,{...await base(targetAccount),snapshot:preciseCut,coverage:{
                  baselineSnapshotVersion:final.snapshotVersion,sourceSetSha256:preciseCut.sourceSetSha256,
                  factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-forward-cut'},
                  originalRows:[],transitionRows:[],externalChanges:[]}})
                const afterCut=await q.repository.read(q.principal.principalId,targetAccount)
                const olderCut=structuredClone(afterCut.snapshot!)
                olderCut.snapshotId='synthetic-continuity-backwards-cut';olderCut.sourceSetSha256=hash(olderCut.snapshotId)
                olderCut.asOf=time(11).replace('.000Z','.0001Z');olderCut.cash.asOf=olderCut.asOf
                await assert.rejects(reconcile(targetAccount,{...await base(targetAccount),snapshot:olderCut,coverage:{
                  baselineSnapshotVersion:afterCut.snapshotVersion,sourceSetSha256:olderCut.sourceSetSha256,
                  factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete-backward-cut'},
                  originalRows:[],transitionRows:[],externalChanges:[]}}),/STALE_ACCOUNT_SNAPSHOT|SNAPSHOT_BEFORE_CONFIRMED_FACT/)
                assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),afterCut)
                const {Client}=await import('@modelcontextprotocol/sdk/client/index.js')
                const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
                const address=await app.listen({host:'127.0.0.1',port:0})
                const sdk=new Client({name:'synthetic-sb-complete-transfer',version:'1'})
                const limited=new Client({name:'synthetic-sb-transfer-own-read-only-scope',version:'1'})
                try{
                  await sdk.connect(new StreamableHTTPClientTransport(new URL(address+'/mcp'),{requestInit:{headers:{authorization:'Bearer '+token}}}))
                  await limited.connect(new StreamableHTTPClientTransport(new URL(address+'/mcp'),{requestInit:{headers:{authorization:'Bearer '+restrictedToken}}}))
                  const invoke=async(client:typeof sdk,name:string,args:Record<string,unknown>)=>{
                    const value=await client.callTool({name,arguments:args});assert(!value.isError,JSON.stringify(value));return value.structuredContent as any
                  }
                  const rest=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/context?accountId='+targetAccount,
                    headers:{authorization:'Bearer '+token}})
                  assert.equal(rest.statusCode,200,rest.body)
                  assert.deepEqual(await invoke(sdk,'platform_v2_context',{accountId:targetAccount}),rest.json())
                  const args={accountId:targetAccount,kind:'reconciliation',limit:20,entityId:accepted.json().reconciliation.id}
                  const read=await invoke(sdk,'platform_v2_transition_history',args)
                  assert.equal(read.row.id,accepted.json().reconciliation.id)
                  assert.equal(read.row.transferAvailabilityContinuities[0].claim.includedSpent,'6')
                  const restrictedRest=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition-history/'+args.entityId+'?accountId='+targetAccount
                    +'&kind=reconciliation',headers:{authorization:'Bearer '+restrictedToken}})
                  assert.equal(restrictedRest.statusCode,200,restrictedRest.body)
                  const restricted=await invoke(limited,'platform_v2_transition_history',args)
                  assert.deepEqual(restricted,restrictedRest.json());assert(!JSON.stringify(restricted).includes(continuityProof.sha256))
                  const listArgs={accountId:targetAccount,kind:'reconciliation',limit:20}
                  for(const [client,bearer]of [[sdk,token],[limited,restrictedToken]] as const){
                    const listed=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition-history?accountId='+targetAccount
                      +'&kind=reconciliation&limit=20',headers:{authorization:'Bearer '+bearer}})
                    assert.equal(listed.statusCode,200,listed.body)
                    const sdkList=await invoke(client,'platform_v2_transition_history',listArgs)
                    assert.deepEqual(sdkList,listed.json(),'actual SDK list uses the same current read projection as REST')
                    const restReplay=await post(confirm,bearer),sdkReceipt=await invoke(client,'platform_v2_action',{request:confirm})
                    assert.equal(restReplay.statusCode,200,restReplay.body);assert.deepEqual(sdkReceipt,restReplay.json())
                    if(client===limited)for(const hidden of [sourceAccount,continuityProof.sha256,proof.sha256]){
                      assert(!JSON.stringify(sdkList).includes(hidden),'restricted SDK list leaked source detail')
                      assert(!JSON.stringify(sdkReceipt).includes(hidden),'restricted SDK cached cross-account command leaked source detail')
                    }
                  }
                  const sdkReplay=await invoke(sdk,'platform_v2_action',{request:filled.command})
                  assert.deepEqual(sdkReplay,filled.value,'actual SDK replays the original API command without another economic write')
                  assert.equal(hash(await q.repository.read(q.principal.principalId,targetAccount)),hash(afterCut))
                  assert.deepEqual(await invoke(sdk,'platform_v2_transition_history',args),read,'restoring source read exposes the same immutable receipt')
                }finally{await limited.close();await sdk.close()}
                return
              }
              const three=await makeRun('3',undefined,false)
              if(three.status==='succeeded')await assert.rejects(decide(three),/TRANSITION_BATCH_CAPACITY_EXCEEDED|INSUFFICIENT_UNRESERVED_CASH/)
              else{
                assert.equal(three.status,'blocked_external',JSON.stringify(three.blockers))
                assert(three.blockers.some((code:string)=>['INSTRUMENT_POSITION_LIMIT','INSUFFICIENT_UNRESERVED_CASH'].includes(code)),JSON.stringify(three.blockers))
                assert.equal(await q.repository.entity(q.principal.principalId,targetAccount,'reservation',three.id),null)
              }
              const legId=reservation.legs[0].id,fillId='synthetic-split-covered-reservation-fill'
              const record=async(eventType:string,brokerExecutionId:string,extra:Record<string,unknown>={})=>{
                const fact={reservationId:reservation.id,legId,brokerExecutionId,eventType,instrumentId:'asset-1',direction:'buy',
                  quantity:'1',grossAmount:'0.9',feeAmount:'0.1',occurredAt:q.service.clock().toISOString(),
                  evidenceRef:'synthetic-'+brokerExecutionId,relatedFillId:null,
                  positionEffectPolicy:eventType==='fill'?'record_only':'apply',snapshotIncludesExecution:eventType==='fill',...extra}
                refs.set(fact.evidenceRef,hash(fact));await loadLeaf()
                const draft=await send(targetAccount,'previewExecution',fact,false,targetInstance.instanceId)
                await send(targetAccount,'confirmExecution',{draftId:draft.draft.id},true,targetInstance.instanceId)
                return fact
              }
              q.setClock(new Date(time(8)))
              const beforeIncluded=await q.repository.read(q.principal.principalId,targetAccount)
              assert.equal(beforeIncluded.snapshot!.cash.availableAmount,'2')
              const included={occurredAt:time(8),evidenceRef:'synthetic-'+fillId}
              const next=structuredClone(beforeIncluded.snapshot!)
              next.snapshotId='synthetic-split-included-fill';next.sourceSetSha256=hash(next.snapshotId)
              next.asOf=time(8);next.recordedAt=time(8);next.cash.asOf=time(8);next.cash.availableAmount='1'
              next.holdings=next.holdings.map(row=>({...row,quantity:'13',sellableQuantity:'12',frozenQuantity:'1',asOf:time(8)}))
              const covered=await reconcile(targetAccount,{...await base(targetAccount),snapshot:next,coverage:{
                baselineSnapshotVersion:beforeIncluded.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
                factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-split-covered-full'},
                originalRows:[{reservationId:reservation.id,legId,instanceId:reservation.instanceId,brokerOrderId:fillId,eventId:fillId,
                  coverageKind:'included_fill',coveredGross:'0.9',coveredFee:'0.1',coveredQuantity:'1',
                  occurredAt:included.occurredAt,evidenceRef:included.evidenceRef}],transitionRows:[],externalChanges:[]}})
              const afterIncluded=await q.repository.read(q.principal.principalId,targetAccount)
              assert.equal(afterIncluded.snapshot!.cash.availableAmount,'1','unified coverage never debits an already included fill twice')
              assert.equal(afterIncluded.snapshot!.holdings[0].quantity,'13')
              assert.equal(afterIncluded.snapshot!.holdings[0].sellableQuantity,'12')
              assert.equal(afterIncluded.snapshot!.holdings[0].frozenQuantity,'1')
              assert.equal(afterIncluded.managedSlices!.find(row=>row.instanceId===targetInstance.instanceId)!.allocatedQuantity,'11')
              await record('fill',fillId)
              assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),afterIncluded,
                'the original unified snapshot already recorded this fill; explicit readback is idempotent')
              const partial=await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',reservation.id)
              assert.equal(partial.filledQuantities[legId],'1');assert.equal(partial.remainingCash,'1')
              const currentState=await (q.service as any).transitionTransferState(q.principal,q.client)
              await assert.rejects(normal(()=>(q.service as any).buildAvailabilityContinuityUsing(q.principal,targetAccount,
                afterIncluded,{...linked,creditPartKey:hash('different-credit')},currentState,q.client,claim.validUntil)),
                /TRANSFER_CONTINUITY_SCOPE_REQUIRED/,'another credit cannot borrow this original reservation payment')
              const continued=await normal<TransferAvailabilityContinuity>(()=>(q.service as any).buildAvailabilityContinuityUsing(
                q.principal,targetAccount,afterIncluded,linked,currentState,q.client,claim.validUntil))
              assert.equal(continued.includedSpent,'7');assert.equal(continued.remainingNet,'1')
              assert(continued.paid.some(row=>row.fromNet==='6'&&row.toNet==='7'),'original reservation contributes its own exact paid fragment')
              const continuedRef='synthetic-split-original-fill-continuity',continuedProof={ref:continuedRef,sha256:hash(continued)}
              refs.set(continuedRef,continuedProof.sha256);await loadLeaf()
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),transferLinks:[{
                ...resumedLink,availabilityContinuityProof:continuedProof}]})),/VERSION_CONFLICT/,'the pre-fill target version stays invalid')
              await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),transferLinks:[{
                ...resumedLink,expectedTargetSnapshotVersion:afterIncluded.snapshotVersion,availabilityContinuityProof:continuedProof}]}))
              q.setClock(new Date(time(9)))
              await record('settled','synthetic-split-covered-settled',{relatedFillId:fillId})
              q.setClock(new Date(time(10)))
              await record('cancel','synthetic-split-covered-cancel',{grossAmount:null,feeAmount:null})
              const final=await q.repository.read(q.principal.principalId,targetAccount)
              const closed=await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',reservation.id)
              assert.equal(closed.status,'settled');assert.equal(closed.remainingCash,'0')
              assert.equal(closed.filledQuantities[legId],'1');assert.equal(closed.settledQuantities[legId],'1')
              assert.equal(final.snapshot!.cash.availableAmount,'1');assert.equal(final.snapshot!.holdings[0].quantity,'13')
              assert.equal(final.snapshot!.holdings[0].sellableQuantity,'13');assert.equal(final.snapshot!.holdings[0].frozenQuantity,'0')
              assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank)
              assert.equal(hash(await q.repository.entity(q.principal.principalId,sourceAccount,'transition-transfer-link',stored.id)),linkHash)
              assert(covered.reconciliation.id)
              assert.equal((await q.repository.read(q.principal.principalId,targetAccount)).snapshot!.cash.availableAmount,'1')
              return
            }
            const canonicalReceipt=await q.repository.entity<any>(q.principal.principalId,targetAccount,'transition-reconciliation',changedReceipt.reconciliation.id)
            for(const [tag,patch]of [['wrong-receipt-payload',{payloadSha256:hash('not-the-confirmed-payload')}],
              ['wrong-history-cut',{sourceSnapshotId:'synthetic-nonexistent-history-cut'}]] as const){
              // Intentional corruption in the disposable negative control only.
              // No acceptance is manufactured; the exact original receipt is restored.
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify({...canonicalReceipt,...patch}),q.principal.principalId,targetAccount,canonicalReceipt.id)
              try{await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[evidence]})),
                /EXTERNAL_SPEND_ALIAS_REQUIRED/,tag)}
              finally{await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify(canonicalReceipt),q.principal.principalId,targetAccount,canonicalReceipt.id)}
            }
            const entitiesBeforeChoices=await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId)
            const choice=(await spendOptions())?.find(row=>row.lockedInput?.ref===evidence.ref)
            assert(choice);assert.equal(choice.status,'ready');assert.deepEqual(choice.lockedInput,evidence)
            assert.equal(choice.summary.paidAmount,'6');assert.equal(choice.summary.fundingKind,attributed.attribution.kind)
            assert.deepEqual(await q.client.$queryRawUnsafe('SELECT accountId,kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',q.principal.principalId),entitiesBeforeChoices,
              'GET external-spend choices creates no draft, proof, receipt or financial effect')
            if(scenario==='etf-attributed-buy'){
              const skipped=Array.from({length:100},(_,index)=>{
                const claim=structuredClone(attributed),ref='000-ungranted-'+String(index).padStart(3,'0')
                claim.fact.executionFactId=hash(['synthetic-ungranted-not-a-stored-fact',index]);claim.fact.brokerExecutionId='ungranted-'+index
                claim.debit.payment.executionFactId=claim.fact.executionFactId;claim.debit.payment.brokerExecutionId=claim.fact.brokerExecutionId
                if(claim.attribution.kind==='batch')claim.attribution.batchRef.sourceAccountId='synthetic-ungranted-source-'+index
                assert(externalSpendClaimSchema.safeParse(claim).success)
                refs.set(ref,hash(claim));return {ref,claim}
              })
              declared=[...skipped,{ref:evidence.ref,claim:attributed}];await loadLeaf()
              const afterHidden=await spendOptions()
              assert.equal(afterHidden?.length,1,'100 ungranted rows cannot hide the only visible action')
              assert.equal(afterHidden![0].lockedInput.ref,evidence.ref)
              for(const row of skipped)refs.delete(row.ref)
              const pendingPrefix=skipped.map((row,index)=>{
                const claim=structuredClone(row.claim),ref='000-pending-'+index
                if(claim.attribution.kind==='batch')claim.attribution.batchRef=structuredClone(batchRef)
                refs.set(ref,hash(claim));return {ref,claim}
              })
              declared=[...pendingPrefix,{ref:evidence.ref,claim:attributed}];await loadLeaf()
              const withPending=await spendOptions()
              assert.equal(withPending?.filter(row=>row.status==='pending').length,100)
              assert.equal(withPending?.[0].lockedInput?.ref,evidence.ref,'100 visible pending declarations cannot hide the ready action')
              assert(withPending?.filter(row=>row.status==='pending').every(row=>row.lockedInput===null))
              for(const row of pendingPrefix)refs.delete(row.ref)
              declared=[{ref:evidence.ref,claim:attributed}]
              await loadLeaf(time(20))
              assert.equal((await spendOptions())?.[0].validUntil,time(20),'choice TTL includes its actual source envelope, not only claim expiry')
              q.setClock(new Date(time(20)))
              assert.equal((await spendOptions())?.length,0,'expired source envelope has no ready choice')
              q.setClock(new Date(time(7)));await loadLeaf()
            }
            if(scenario==='etf-attributed-buy'){
              assert(!(await spendOptions(restrictedToken))?.some(row=>row.id===choice.id),'no foreign evidence identity under removed read grant')
              const restricted=await normal(async()=>post(await request(targetAccount,'previewTransitionReconciliation',
                {...await base(targetAccount),externalSpendEvidence:[evidence]}),restrictedToken))
              assert.equal(restricted.statusCode,403,restricted.body)
            }
            await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{...evidence,sha256:hash('wrong-claim')}]})),/EXTERNAL_SPEND_SOURCE_REQUIRED/)
            const unchanged=await q.repository.read(q.principal.principalId,targetAccount)
            const spendDraft=await normal(async()=>send(targetAccount,'previewTransitionReconciliation',{...await base(targetAccount),externalSpendEvidence:[evidence]}))
            assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
              .flatMap(row=>row.externalSpendAttributions??[]).length,0,'preview is not a confirmed spend attribution')
            const costCommand=await request(targetAccount,'confirmTransitionReconciliation',{draftId:spendDraft.draft.id},true)
            const brokenSpend=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
            try{await assert.rejects(brokenSpend.mutate(q.principal,costCommand as any),/SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE/)}finally{await brokenSpend.close()}
            assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
              .flatMap(row=>row.externalSpendAttributions??[]).length,0,'failed final audit rolls back precise attribution')
            const confirmed=await normal(()=>post(costCommand));assert.equal(confirmed.statusCode,200,confirmed.body)
            assert(!(await spendOptions())?.some(row=>row.lockedInput?.ref===evidence.ref),'confirmed attribution is not another selectable financial action')
            const replay=await normal(()=>post(costCommand));assert.deepEqual(replay.json(),confirmed.json())
            const receiptId=confirmed.json().reconciliation.id
            if(scenario==='etf-independent-buy'){
              const renamed=independentFundingClaimSchema.parse({...independentClaim,economicOrigin:{...independentClaim.economicOrigin,
                namespace:'synthetic-renamed-bank',id:'same-physical-row-renamed'}})
              await assert.rejects((q.service as any).assertIndependentPhysicalOriginUsing(q.principal,targetAccount,renamed,q.client),
                /TRANSITION_INDEPENDENT_PHYSICAL_ORIGIN_CONFLICT/,'different origin key cannot rename one already confirmed physical cash row')
            }
            const restricted=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition-history/'+receiptId
              +'?accountId='+targetAccount+'&kind=reconciliation',headers:{authorization:'Bearer '+restrictedToken}})
            assert.equal(restricted.statusCode,200,restricted.body);assert.equal(restricted.json().redaction.canonicalPayloadAvailable,false)
            assert(!restricted.body.includes(evidence.sha256));assert(!restricted.body.includes(sourcePolicyId))
            const restrictedReplay=await post(costCommand,restrictedToken)
            assert.equal(restrictedReplay.statusCode,200,restrictedReplay.body);assert.equal(restrictedReplay.json().redaction.canonicalPayloadAvailable,false)
            assert(!restrictedReplay.body.includes(evidence.sha256));assert(!restrictedReplay.body.includes(sourcePolicyId))
            assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,unchanged.snapshot)
            assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
              .flatMap(row=>row.externalSpendAttributions??[]).length,1)
            const beforeEquivalent=(await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length
            const equivalentReceipt=await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[evidence]}))
            assert.equal(equivalentReceipt.reconciliation.id,receiptId)
            assert.equal(equivalentReceipt.reused,true)
            assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,beforeEquivalent,
              'a new command key for an equivalent attribution returns its old receipt, not a second economic history row')
            if(scenario==='etf-attributed-buy'){
              const original=await q.repository.entity<any>(q.principal.principalId,targetAccount,'transition-reconciliation',receiptId)
              const legacy=structuredClone(original)
              legacy.externalSpendAttributions[0].mappingSha256=(q.service as any).externalSpendMappingHash(attributed,false)
              await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET dataJson=? WHERE principalId=? AND accountId=? AND kind='transition-reconciliation' AND entityId=?",
                JSON.stringify(legacy),q.principal.principalId,targetAccount,receiptId)
              const equivalent=structuredClone(attributed),sameRef=evidence.ref+'-same-time-money'
              equivalent.debit.payment.debitedAt=new Date(Date.parse(equivalent.debit.payment.debitedAt)+8*3600000).toISOString().replace('Z','+08:00')
              assert(!externalSpendClaimSchema.safeParse({...equivalent,debit:{...equivalent.debit,
                payment:{...equivalent.debit.payment,paidAmount:'6.00'}}}).success,
                'the original decimal wire contract rejects trailing zeroes; no new amount format is admitted')
              equivalent.debit.source.sourceRef+='-equivalent';equivalent.debit.source.sourceSha256=hash(equivalent.debit.payment)
              refs.set(equivalent.debit.source.sourceRef,hash(equivalent.debit.payment));refs.set(sameRef,hash(equivalent))
              declared=[{ref:evidence.ref,claim:attributed},{ref:sameRef,claim:equivalent}];await loadLeaf()
              const reused=await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{ref:sameRef,sha256:hash(equivalent)}]}))
              assert.equal(reused.reconciliation.id,receiptId);assert.equal(reused.reused,true)
              assert.deepEqual(await q.repository.entity(q.principal.principalId,targetAccount,'transition-reconciliation',receiptId),legacy,
                'equivalent representation must not rewrite an old raw-mapping receipt')
              assert(!externalSpendClaimSchema.safeParse({...equivalent,debit:{...equivalent.debit,
                payment:{...equivalent.debit.payment,paidAmount:'5.99'}}}).success,'a true one-cent mismatch remains invalid')
              const wrongTime=structuredClone(equivalent);wrongTime.debit.payment.debitedAt=time(6)
              assert(!externalSpendClaimSchema.safeParse(wrongTime).success,'payment cannot precede this actual trade')
              assert.notEqual((q.service as any).externalSpendMapping(wrongTime),(q.service as any).externalSpendMapping(equivalent))
              for(const variation of ['range']){
                const bad=structuredClone(equivalent)
                if(bad.attribution.kind==='batch'){
                  bad.attribution.allocations[0].fromNet='0.01';bad.attribution.allocations[0].toNet='6.01'
                }
                const ref=sameRef+'-'+variation;refs.set(ref,hash(bad));refs.set(bad.debit.source.sourceRef,hash(bad.debit.payment))
                bad.debit.source.sourceSha256=hash(bad.debit.payment);refs.set(ref,hash(bad));declared=[{ref,claim:bad}];await loadLeaf()
                await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{ref,sha256:hash(bad)}]})),
                  /EXTERNAL_PAYMENT_FACT_MISMATCH|EXTERNAL_SPEND_ATTRIBUTION_CONFLICT|SOURCE_IDENTITY_CONFLICT/)
                assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,unchanged.snapshot)
                refs.delete(ref)
              }
              refs.delete(sameRef);refs.delete(equivalent.debit.source.sourceRef);declared=[{ref:evidence.ref,claim:attributed}];await loadLeaf()
            }
            if(scenario==='etf-independent-buy'){
              const bad=structuredClone(attributed)
              if(bad.attribution.kind==='independent')bad.attribution.originSource.sha256=hash('missing-origin-even-for-equivalent-history')
              const ref='synthetic-invalid-refresh';refs.set(ref,hash(bad));declared=[{ref,claim:bad}];await loadLeaf()
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[{ref,sha256:hash(bad)}]})),/EXTERNAL_SPEND_ORIGIN_REQUIRED/)
              refs.delete(ref);declared=[{ref:evidence.ref,claim:attributed}];await loadLeaf()
            }
            // Read-only diagnostic: expose the exact original funding stack before
            // the coordinator intentionally turns it into a public blocker code.
            const diagnoseFunding=async(run:any)=>{
              const ctx=await q.repository.read(q.principal.principalId,targetAccount)
              const original=q.sources.evidence.get(planningEvidenceKey(instanceView(ctx,ctx.instances![targetInstance.instanceId])))!
              try{return await (q.service as any).loadTransitionRunDependencyUsing(q.principal,targetAccount,ctx,run,
                run.advice.legs,original,q.client,await q.repository.entities(q.principal.principalId,targetAccount,'reservation'))}
              catch(error){throw Error('SYNTHETIC_ORIGINAL_FUNDING_TRACE:'+String((error as Error).stack))}
            }
            if(scenario==='etf-attributed-buy'){
              const three=await makeRun('3')
              await assert.rejects(diagnoseFunding(three),/TRANSITION_BATCH_CAPACITY_EXCEEDED/)
              await assert.rejects(decide(three),/TRANSITION_BATCH_CAPACITY_EXCEEDED/)
              const two=await makeRun('2'),reservation=await decide(two)
              assert.deepEqual(reservation.transitionDependencyRef.sourcePartAllocations.map(({partKey:_key,legId:_leg,...row}:any)=>row),
                [{fromNet:'6',toNet:'8'}])
              await expireUnused(reservation)
              declared=[];refs.delete(evidence.ref);await loadLeaf()
              const stillThree=await makeRun('3')
              await assert.rejects(decide(stillThree),/TRANSITION_BATCH_CAPACITY_EXCEEDED/)
              const beforeLate=await q.repository.read(q.principal.principalId,targetAccount),lateSnapshot=structuredClone(beforeLate.snapshot!)
              lateSnapshot.snapshotId='synthetic-late-same-fact-coverage';lateSnapshot.sourceSetSha256=hash(lateSnapshot.snapshotId)
              lateSnapshot.asOf=q.service.clock().toISOString();lateSnapshot.recordedAt=lateSnapshot.asOf
              const lateChange={...structuredClone(externalChange),source:{...externalChange.source,
                sourceRef:'synthetic-late-canonical-alias',rowId:'late-same-fact-row',asOf:lateSnapshot.asOf}}
              const lateReceipt=await reconcile(targetAccount,{...await base(targetAccount),snapshot:lateSnapshot,coverage:{
                baselineSnapshotVersion:beforeLate.snapshotVersion,sourceSetSha256:lateSnapshot.sourceSetSha256,
                factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-late-alias-complete'},
                originalRows:[],transitionRows:[],externalChanges:[lateChange]}})
              const lateClaim=externalSpendClaimSchema.parse({...attributed,asOf:q.service.clock().toISOString(),coverageAliases:[
                ...attributed.coverageAliases!,{reconciliationId:lateReceipt.reconciliation.id,changeSha256:hash(lateChange)}]})
              const lateRef='synthetic-late-existing-spend-alias'
              refs.set(lateRef,hash(lateClaim));refs.set(lateChange.source.sourceRef,hash(lateChange));declared=[{ref:lateRef,claim:lateClaim}];await loadLeaf()
              const lateChoice=(await spendOptions())?.find(row=>row.lockedInput?.ref===lateRef)
              assert(lateChoice);assert.equal(lateChoice.status,'ready');assert(lateChoice.label.includes('已有支出补关联'))
              const economicBefore=await q.repository.read(q.principal.principalId,targetAccount)
              const aliasAdded=await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[lateChoice.lockedInput]}))
              assert.equal(aliasAdded.reconciliation.externalSpendAttributions,undefined)
              assert.equal(aliasAdded.reconciliation.externalSpendAliasContinuations.length,1)
              const folded=await (q.service as any).confirmedExternalSpendsUsing(q.principal,targetAccount,q.client)
              assert.equal(folded.length,1);assert.equal(folded[0].effectiveCoverageAliases.length,2)
              assert.equal((await q.repository.entities<any>(q.principal.principalId,targetAccount,'transition-reconciliation'))
                .flatMap(row=>row.externalSpendAttributions??[]).length,1,'late aliases do not duplicate the actual spend')
              assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,economicBefore.snapshot)
              const beforeLateReplay=(await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length
              const aliasReplayed=await normal(async()=>reconcile(targetAccount,{...await base(targetAccount),externalSpendEvidence:[lateChoice.lockedInput]}))
              assert.equal(aliasReplayed.reused,true);assert(aliasReplayed.reusedReconciliationIds.includes(aliasAdded.reconciliation.id))
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'transition-reconciliation')).length,beforeLateReplay)
              assert.equal((await spendOptions())?.length,0)
            }else{
              const unrelated=await makeRun('3');await diagnoseFunding(unrelated);await expireUnused(await decide(unrelated))
              const mode=await q.service.getTransition(q.principal,targetAccount)
              const release=await send(targetAccount,'previewTransitionPolicy',{expectedModeVersion:mode.modeVersion,
                expectedTransitionPolicyVersion:mode.policyVersion,policy:{...finalTargetPolicy,importedFundingBindings:[],fundingBindingReleases:[{
                  bindingId:targetBindings[0].id,independentPurposeId:independentClaim.independentPurposeId,
                  fundingSourceRef:originRef,fundingSourceSha256:hash(independentClaim)}]}})
              const released=await send(targetAccount,'confirmTransitionPolicy',{draftId:release.draft.id},true)
              assert.equal(released.policy.fundingBindingReleases[0].anchorCapacity,'8','initial8 minus recorded6 is remaining2, not a reset or double subtraction')
              const selected={independentPurposeId:independentClaim.independentPurposeId,releaseId:released.policy.fundingBindingReleases[0].id}
              const two=await makeRun('2',selected);await expireUnused(await decide(two))
              const three=await makeRun('3',selected)
              await assert.rejects(decide(three),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
              const beforeUnknown=await q.repository.read(q.principal.principalId,targetAccount),unknownCut=structuredClone(beforeUnknown.snapshot!)
              unknownCut.snapshotId='synthetic-new-coverage-with-old-cash-cut';unknownCut.sourceSetSha256=hash(unknownCut.snapshotId)
              unknownCut.asOf=q.service.clock().toISOString();unknownCut.recordedAt=unknownCut.asOf
              const sameRawOtherSource={eventId:actualFact.brokerExecutionId,holdingId:'holding-1',kind:'external_trade',
                source:{sourceRef:'synthetic-other-broker-same-raw-id',sourceSha256:hash('synthetic-other-broker-row'),
                  rowId:'other-broker-row',asOf:unknownCut.asOf},
                explanation:'synthetic different physical broker row with a colliding raw ID; no payment or execution fact is attested for this row'}
              const unknownReceipt=await reconcile(targetAccount,{...await base(targetAccount),snapshot:unknownCut,coverage:{
                baselineSnapshotVersion:beforeUnknown.snapshotVersion,sourceSetSha256:unknownCut.sourceSetSha256,
                factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-unknown-coverage-full-facts'},
                originalRows:[],transitionRows:[],externalChanges:[sameRawOtherSource]}})
              const afterUnknown=await q.repository.read(q.principal.principalId,targetAccount)
              const refreshedOrigin=independentFundingClaimSchema.parse({...independentClaim,snapshotId:afterUnknown.snapshot!.snapshotId,
                sourceSetSha256:afterUnknown.snapshot!.sourceSetSha256,cashMaterialSha256:transitionCashMaterialHash(afterUnknown),
                asOf:q.service.clock().toISOString()})
              independentSources=[{ref:originRef,claim:refreshedOrigin}];refs.set(originRef,hash(refreshedOrigin))
              const wrongAlias=structuredClone(attributed)
              wrongAlias.asOf=q.service.clock().toISOString()
              wrongAlias.coverageAliases!.push({reconciliationId:unknownReceipt.reconciliation.id,changeSha256:hash(sameRawOtherSource)})
              const wrongAliasRef='synthetic-same-raw-id-not-the-same-physical-row'
              refs.set(wrongAliasRef,hash(wrongAlias));declared=[{ref:wrongAliasRef,claim:wrongAlias}];await loadLeaf()
              await assert.rejects(normal(async()=>reconcile(targetAccount,{...await base(targetAccount),
                externalSpendEvidence:[{ref:wrongAliasRef,sha256:hash(wrongAlias)}]})),/EXTERNAL_SPEND_ALIAS_REQUIRED/)
              refs.delete(wrongAliasRef);declared=[{ref:evidence.ref,claim:attributed}];await loadLeaf()
              const beforePendingCount=(await q.repository.entities(q.principal.principalId,targetAccount,'reservation')).length
              const pendingTwo=await makeRun('2',selected)
              await assert.rejects(decide(pendingTwo),/TRANSITION_INDEPENDENT_HISTORY_REQUIRED/,
                'coverage-only unknown external spending must protect an otherwise available independent two')
              assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'reservation')).length,beforePendingCount)
              assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,afterUnknown.snapshot)
            }
            assert.equal((await q.repository.read(q.principal.principalId,targetAccount)).snapshot!.cash.availableAmount,'102','attribution and advice never debit the already-reconciled bank balance twice')
            assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank)
            return
          }
          const acceptTarget=await request(targetAccount,'decidePlan',{runId:targetSeed.id,decision:'accepted'},true,targetInstance.instanceId)
          const targetBeforeAccept=await q.repository.read(q.principal.principalId,targetAccount)
          const sourceBeforeAccept=await q.repository.read(q.principal.principalId,sourceAccount)
          const brokenAccept=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.service.sources,'synthetic_control')
          try{await assert.rejects(brokenAccept.mutate(q.principal,acceptTarget as any),/SYNTHETIC_IMPORTED_FINAL_AUDIT_FAILURE/)}finally{await brokenAccept.close()}
          assert.deepEqual(await q.repository.read(q.principal.principalId,targetAccount),targetBeforeAccept)
          assert.deepEqual(await q.repository.read(q.principal.principalId,sourceAccount),sourceBeforeAccept)
          assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'reservation')).length,0)
          const accepted=await post(acceptTarget);assert.equal(accepted.statusCode,200,accepted.body)
          const replay=await post(acceptTarget);assert.equal(replay.statusCode,200,replay.body);assert.deepEqual(replay.json(),accepted.json())
          const importedReservation=await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',targetSeed.id)
          assert.equal(importedReservation.transitionDependencyRef.importedFunding.targetAccountId,targetAccount)
          assert.deepEqual(importedReservation.transitionDependencyRef.sourcePartAllocations.map(({partKey:_key,...row}:any)=>row),
            [{legId:'target-buy-three',fromNet:'0',toNet:'3'}])
          const immutableContext=hash(await q.repository.read(q.principal.principalId,targetAccount))
          const immutableReservation=hash(importedReservation)
          const get=async(path:string,bearer=restrictedToken)=>app.inject({method:'GET',url:path,headers:{authorization:'Bearer '+bearer}})
          const ownQuery='accountId='+targetAccount+'&instanceId='+targetInstance.instanceId
          const paths=['/api/v1/platform-workflow/v2/transition?accountId='+targetAccount,
            '/api/v1/platform-workflow/v2/context?'+ownQuery,
            '/api/v1/platform-workflow/v2/history?'+ownQuery,
            '/api/v1/platform-workflow/v2/history/'+targetSeed.id+'?'+ownQuery,
            '/api/v1/platform-workflow/v2/transition-history?accountId='+targetAccount+'&kind=policy',
            '/api/v1/platform-workflow/v2/transition-history/'+targetAccepted.json().policy.id+'?accountId='+targetAccount+'&kind=policy']
          for(const path of paths){
            const response=await get(path)
            assert.equal(response.statusCode,200,path+': '+response.body)
            for(const foreign of [sourceAccount,proof.sha256,sourcePolicyId])assert(!response.body.includes(foreign),path+' leaked '+foreign)
          }
          for(let retry=0;retry<2;retry++){
            const maskedReplay=await post(acceptTarget,restrictedToken)
            assert.equal(maskedReplay.statusCode,200,maskedReplay.body)
            assert.equal(maskedReplay.json().redaction.canonicalPayloadAvailable,false)
            assert.equal(maskedReplay.json().run.id,targetSeed.id)
            for(const foreign of [sourceAccount,proof.sha256,sourcePolicyId])assert(!maskedReplay.body.includes(foreign),'cached replay leaked '+foreign)
          }
          assert.equal(hash(await q.repository.read(q.principal.principalId,targetAccount)),immutableContext)
          assert.equal(hash(await q.repository.entity(q.principal.principalId,targetAccount,'reservation',targetSeed.id)),immutableReservation)
          const restored=await post(acceptTarget)
          assert.deepEqual(restored.json(),accepted.json(),'restoring read grants returns original immutable receipt, not redacted canonical bytes')
          const ownRead=await get(paths[1]);assert.equal(ownRead.json().context.snapshot.cash.availableAmount,targetBank)
          assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank)
          const startAnother=async()=>{
            const started=await send(targetAccount,'startRun',{strategyKey:targetInstance.strategyKey},false,targetInstance.instanceId)
            let next:any
            for(let attempt=0;attempt<100;attempt++){
              next=(await q.service.getRunV2(q.principal,targetAccount,targetInstance.instanceId,started.runId) as any).run
              if(!['queued','running'].includes(next.status))break
              await new Promise(resolve=>setTimeout(resolve,25))
            }
            assert.equal(next.status,'succeeded',JSON.stringify(next.blockers));return next
          }
          const next=await startAnother()
          await assert.rejects(send(targetAccount,'decidePlan',{runId:next.id,decision:'accepted'},true,targetInstance.instanceId),/TRANSITION_FUNDING_RULE_LIMIT/)
          assert.equal((await q.repository.entities(q.principal.principalId,targetAccount,'reservation')).length,1,'root cap counts source3 plus target3 despite target pool retaining5')
          await send(targetAccount,'cancelRun',{runId:targetSeed.id},true,targetInstance.instanceId)
          await send(targetAccount,'decidePlan',{runId:next.id,decision:'accepted'},true,targetInstance.instanceId)
          const execution=async(eventType:string,brokerExecutionId:string,extra:Record<string,unknown>={})=>{
            const payload={reservationId:next.id,legId:'target-buy-three',brokerExecutionId,eventType,instrumentId:'asset-1',direction:'buy',
              quantity:'1',grossAmount:'3',feeAmount:'0',occurredAt:q.service.clock().toISOString(),evidenceRef:'synthetic-'+brokerExecutionId,
              relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false,...extra}
            const draft=await send(targetAccount,'previewExecution',payload,false,targetInstance.instanceId)
            return send(targetAccount,'confirmExecution',{draftId:draft.draft.id},true,targetInstance.instanceId)
          }
          q.setClock(new Date(time(7)));await execution('fill','synthetic-imported-target-fill')
          q.setClock(new Date(time(8)));await execution('settled','synthetic-imported-target-settled',{relatedFillId:'synthetic-imported-target-fill'})
          const actual=await q.repository.read(q.principal.principalId,targetAccount)
          assert.equal(actual.snapshot!.cash.availableAmount,'105');assert.equal(actual.snapshot!.holdings[0].quantity,'11')
          assert.equal((await q.repository.entity<any>(q.principal.principalId,targetAccount,'reservation',next.id)).status,'settled')
          const actualView=instanceView(actual,actual.instances![targetInstance.instanceId]),actualEvidence=structuredClone(targetEvidence)
          actualEvidence.snapshotHash=hash(actualView.snapshot);actualEvidence.asOf=time(8);actualEvidence.sourceSha256=hash('synthetic-imported-after-actual-fill')
          actualEvidence.quotes=actualEvidence.quotes.map(row=>({...row,observedAt:time(8),publishedAt:time(8)}))
          actualEvidence.engineOutput.inputHash=hash(actualView.snapshot);actualEvidence.risk.snapshotId=actualView.snapshot!.snapshotId
          actualEvidence.instanceScope={...actualEvidence.instanceScope!,snapshotHash:hash(actualView.snapshot),assignmentHash:hash(actualView.assignment)}
          q.sources.evidence.set(planningEvidenceKey(actualView),actualEvidence)
          const valuation=await send(targetAccount,'previewValuation',{snapshotId:actual.snapshot!.snapshotId,asOf:time(8),
            sourceRef:'synthetic-target-after-fill-value',sourceSha256:hash('synthetic-target-after-fill-value'),rows:[{
              holdingId:'holding-1',expectedHoldingVersion:actual.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
              marketValue:'33',cnyValue:'33',fxSourceRef:null,observedAt:time(8),publishedAt:time(8),sourceSha256:hash('synthetic-target-after-fill-value')}]})
          await send(targetAccount,'confirmValuation',{draftId:valuation.draft.id},true)
          const afterActual=await startAnother()
          await assert.rejects(send(targetAccount,'decidePlan',{runId:afterActual.id,decision:'accepted'},true,targetInstance.instanceId),/TRANSITION_FUNDING_RULE_LIMIT/)
          assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,sourceBank,'destination fill never debits the source account twice')
        }
        if(destination==='pp')assert.deepEqual((await q.repository.read(q.principal.principalId,targetAccount)).snapshot,targetBefore.snapshot)
        assert.equal(hash(await q.repository.entity(q.principal.principalId,sourceAccount,'transition-transfer-link',stored.id)),linkHash)
      }finally{await app.close();await q.close()}
    })
    await asyncCheck('SB-09-directive-policy-original-HTTP-conflict-revocation-expiry-and-source-locality',async()=>{
      const {adoptSyntheticLegacySlices}=await import('./sb-transition-fixture.js')
      for(const effect of ['exit','suspend','review_conflict'] as const){
        const q=await makeCandidateFixture('transition-direction-http-'+effect,'10',undefined,true)
        const token='synthetic-directive-http-token',app=await createPlatformCandidate({application:q.service,grants:new Map([[token,q.principal]])})
        let instanceId:string|undefined
        const command=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return {schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
            expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            ...(instanceAction?{instanceId,expectedInstancePolicyVersion:ctx.instances?.[instanceId!]?.policyVersion??0}:{}),
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
        }
        const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
          const response=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer '+token},
            payload:await command(action,payload,confirmed,instanceAction)})
          if(response.statusCode!==200)throw Error(response.json().code??response.body)
          return response.json() as any
        }
        const originalDecision=async(runId:string)=>{
          const response=await app.inject({method:'POST',url:'/api/v1/platform-workflow/actions',headers:{authorization:'Bearer '+token},
            payload:await q.request(account,'decidePlan',{runId,decision:'accepted'},true)})
          if(response.statusCode!==200)throw Error(response.json().code??response.body)
          return response.json() as any
        }
        try{
          const roleRef='synthetic-directive-role-policy',roleSha=hash(roleRef)
          q.sources.verifiedArtifacts.set(roleRef,roleSha)
          for(const id of q.principal.accountIds){
            const instances=await adoptSyntheticLegacySlices(q,id)
            if(id!==account)continue
            instanceId=instances[0].instanceId
            const act=async(action:string,payload:unknown,confirmed=false)=>{
              const current=await q.repository.read(q.principal.principalId,id)
              return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:id,action,payload,payloadSha256:hash(payload),
                idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,expectedSliceVersion:current.sliceVersion,
                confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
            }
            const old=await q.repository.read(q.principal.principalId,id)
            const assignment=await act('previewAssignment',{sourceSnapshotId:old.snapshot!.snapshotId,reason:'synthetic formal8 transition2',
              allocations:old.assignment!.allocations.map(row=>({...row,allocatedQuantity:'8',instanceId:instances[0].instanceId,
                managedEffectiveFrom:old.snapshot!.asOf}))})
            await act('confirmAssignment',{draftId:assignment.draft.id},true)
            await adoptSyntheticLegacySlices(q,id)
            const ctx=await q.repository.read(q.principal.principalId,id),holding=ctx.snapshot!.holdings[0]
            const roleInput={schemaVersion:'fams.role-allocation.v1',accountId:id,sourceSnapshotId:ctx.snapshot!.snapshotId,
              expectedRoleVersion:ctx.roleVersion??0,reason:'synthetic full budget attribution',sourceRef:roleRef,sourceSha256:roleSha,
              rows:[{roleId:'formal-swing',holdingId:holding.holdingId,expectedHoldingVersion:holding.version,quantity:'8',role:'swing',
                budgetStrategyKey:instances[0].strategyKey,managementState:'managed',managedSliceId:'slice-1',policyRef:roleRef,policySha256:roleSha},
              {roleId:'transition-core',holdingId:holding.holdingId,expectedHoldingVersion:holding.version,quantity:'2',role:'core',
                budgetStrategyKey:instances[0].strategyKey,managementState:'transition',managedSliceId:null,policyRef:roleRef,policySha256:roleSha}]}
            const roles=await act('previewRoles',roleInput);await act('confirmRoles',{draftId:roles.draft.id},true)
          }
          const current=await q.repository.read(q.principal.principalId,account),holding=current.snapshot!.holdings[0]
          const valuation=await send('previewValuation',{snapshotId:current.snapshot!.snapshotId,asOf:seedSource.asOf,
            sourceRef:'synthetic-directive-valuation',sourceSha256:hash('synthetic-directive-valuation'),rows:[{
              holdingId:holding.holdingId,expectedHoldingVersion:holding.version,assetId:holding.assetId,market:holding.market,currency:holding.currency,
              marketValue:'60',cnyValue:'60',fxSourceRef:null,observedAt:seedSource.asOf,publishedAt:seedSource.asOf,sourceSha256:hash('synthetic-directive-valuation')}]})
          await send('confirmValuation',{draftId:valuation.draft.id},true)
          const started=await send('startRun',{strategyKey:'industry_etf_rotation_cn'},false,true)
          let run:any
          for(let attempt=0;attempt<100;attempt++){
            run=await q.repository.entity<any>(q.principal.principalId,account,'run',started.runId)
            if(run&&!['queued','running'].includes(run.status))break
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert.equal(run.status,'succeeded',JSON.stringify(run.blockers))
          const coordinate=async()=>{
            const ctx=await q.repository.read(q.principal.principalId,account)
            return send('previewCoordinatedPlan',{expectedRoleVersion:ctx.roleVersion,reason:'synthetic directive control',
              runRefs:[{instanceId,runId:run.id}],legacyPlanRefs:[]})
          }
          const ownershipChange=async()=>{
            const ctx=await q.repository.read(q.principal.principalId,account)
            return send('previewRoles',{...ctx.roleAllocationSet!.input,expectedRoleVersion:ctx.roleVersion,
              reason:'synthetic scope transfer control',rows:ctx.roleAllocationSet!.input.rows.map(row=>row.roleId==='formal-swing'
                ?{...row,quantity:'6'}:{...row,managedSliceId:'slice-1',managementState:'managed'})})
          }
          assert.equal((await coordinate()).coordination.status,'ready')
          const initial=await q.repository.read(q.principal.principalId,account),rule=policy.releaseRules[0]
          const directive=transitionDirectiveSchema.parse({directiveId:'current-exit',holdingId:'holding-1',scope:{kind:'transition_role',roleId:'transition-core'},effect,
            reasonType:rule.reasonType,ruleRef:rule.ruleId,ruleSha256:hash(rule),...seedSource,effectiveFrom:seedSource.asOf,
            validUntil:'2026-11-22T11:01:00Z',releaseCondition:'explicit revocation or expiry'})
          const selected={...structuredClone(policy),scope:[{holdingId:'holding-1',roleId:'transition-core'}],fundingBatches:[],directives:[directive]}
          await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:selected}),/TRANSITION_DIRECTIVE_SOURCE_REQUIRED/)
          q.sources.verifiedArtifacts.set(seedSource.sourceRef,seedSource.sourceSha256)
          const preview=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:selected})
          assert.equal((await q.service.getTransition(q.principal,account)).directives.length,0)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          const confirmation=await command('confirmTransitionPolicy',{draftId:preview.draft.id},true)
          const before=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId)
          const brokenDb:TransactionClient={
            $queryRawUnsafe:(...args:any[])=>(q.client.$queryRawUnsafe as any)(...args),
            $executeRawUnsafe:(...args:any[])=>(q.client.$executeRawUnsafe as any)(...args),
            $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work({
              $queryRawUnsafe:<U=unknown>(sql:string,...args:any[])=>tx.$queryRawUnsafe<U>(sql,...args),
              $executeRawUnsafe:(sql:string,...args:any[])=>{if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_DIRECTIVE_AUDIT_FAILURE');return tx.$executeRawUnsafe(sql,...args)},
            }))}
          const broken=new TwoStrategyApplicationService(new AccountRepository(brokenDb),q.service.clock,q.sources,'synthetic_control')
          try{await assert.rejects(broken.mutate(q.principal,confirmation),/SYNTHETIC_DIRECTIVE_AUDIT_FAILURE/)}finally{await broken.close()}
          assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId),before)
          assert.deepEqual(await q.repository.read(q.principal.principalId,account),initial)
          const confirmedResponse=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer '+token},payload:confirmation})
          assert.equal(confirmedResponse.statusCode,200,confirmedResponse.body)
          const confirmed=confirmedResponse.json() as any,originalHash=hash(confirmed.policy)
          const replay=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer '+token},payload:confirmation})
          assert.deepEqual(replay.json(),confirmed)
          assert.equal((await q.service.getTransition(q.principal,account)).directives[0].status,'active')
          await assert.rejects(ownershipChange(),/TRANSITION_DIRECTIVE_SCOPE_ACTIVE/)
          await assert.rejects(originalDecision(run.id),/V2_REQUIRED_TRANSITION_CONTEXT/)
          const blocked=await coordinate(),expected=effect==='review_conflict'?'TRANSITION_DIRECTION_REVIEW_REQUIRED':'TRANSITION_DIRECTION_CONFLICT'
          assert(blocked.coordination.blockers.includes(expected),JSON.stringify(blocked.coordination.blockers))
          await assert.rejects(send('confirmCoordinatedPlan',{draftId:blocked.draft.id,decision:'accepted',legs:null,reason:'must reject conflict'},true),new RegExp(expected))
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          const omitted=await send('previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,
            policy:{...selected,directives:[]}})
          await send('confirmTransitionPolicy',{draftId:omitted.draft.id},true)
          assert((await coordinate()).coordination.blockers.includes(expected))
          await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:2,expectedTransitionPolicyVersion:2,
            policy:{...selected,directives:[{...directive,releaseCondition:'changed meaning'}]}}),/TRANSITION_DIRECTIVE_IDENTITY_CONFLICT/)
          if(effect==='exit'){
            const revoke=await send('previewTransitionPolicy',{expectedModeVersion:2,expectedTransitionPolicyVersion:2,
              policy:{...selected,directives:[],revokedDirectiveIds:['current-exit']}})
            await send('confirmTransitionPolicy',{draftId:revoke.draft.id},true)
            assert.equal((await q.service.getTransition(q.principal,account)).directives.length,0)
            await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:3,expectedTransitionPolicyVersion:3,policy:selected}),/TRANSITION_DIRECTIVE_IDENTITY_CONFLICT/)
          }else if(effect==='suspend'){
            q.setClock(new Date('2026-11-22T11:01:01Z'))
            assert.equal((await q.service.getTransition(q.principal,account)).directives[0].status,'expired')
          }else{
            q.sources.verifiedArtifacts.delete(seedSource.sourceRef)
            assert.equal((await q.service.getTransition(q.principal,account)).directives[0].status,'source_unavailable')
          }
          const ready=await coordinate();assert.equal(ready.coordination.status,'ready',JSON.stringify(ready.coordination.blockers))
          await ownershipChange()
          await send('confirmCoordinatedPlan',{draftId:ready.draft.id,decision:'accepted',legs:null,reason:'synthetic restored admission'},true)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,1)
          assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'transition-policy',confirmed.policy.id)),originalHash)
          const final=await q.repository.read(q.principal.principalId,account)
          assert.deepEqual(final.snapshot,initial.snapshot);assert.deepEqual(final.assignment,initial.assignment)
          if(effect==='exit'){
            const [reservation]=await q.repository.entities<any>(q.principal.principalId,account,'reservation'),leg=reservation.legs[0]
            q.setClock(new Date(q.service.clock().getTime()+1000))
            const submitted={reservationId:reservation.id,legId:leg.id,brokerExecutionId:'synthetic-post-accept-submit',eventType:'submitted',
              instrumentId:leg.instrumentId,direction:'buy',quantity:null,grossAmount:null,feeAmount:null,occurredAt:q.service.clock().toISOString(),
              evidenceRef:'synthetic-post-accept-submit',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
            const executable=await send('previewExecution',submitted,false,true)
            const state=await q.repository.read(q.principal.principalId,account)
            const added=await send('previewTransitionPolicy',{expectedModeVersion:state.transitionManagement!.modeVersion,
              expectedTransitionPolicyVersion:state.transitionManagement!.transitionPolicyVersion,policy:{...selected,
                directives:[{...directive,directiveId:'post-accept-suspend',effect:'suspend',effectiveFrom:q.service.clock().toISOString(),validUntil:'2026-11-22T11:04:00Z'}]}})
            await send('confirmTransitionPolicy',{draftId:added.draft.id},true)
            assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'reservation',reservation.id)),hash(reservation))
            await assert.rejects(send('confirmExecution',{draftId:executable.draft.id},true,true),/TRANSITION_RECONCILIATION_REQUIRED/)
            await assert.rejects(send('previewExecution',submitted,false,true),/TRANSITION_RECONCILIATION_REQUIRED/)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'execution-fact')).length,0)
            assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,initial.snapshot)
            const cancel=await send('previewExecution',{...submitted,eventType:'cancel',brokerExecutionId:'synthetic-cancel-post-suspend',evidenceRef:'synthetic-cancel-post-suspend'},false,true)
            await send('confirmExecution',{draftId:cancel.draft.id},true,true)
            const cancelled=await q.repository.entity<any>(q.principal.principalId,account,'reservation',reservation.id)
            assert.equal(cancelled.remainingCash,'0');assert(cancelled.cancelledLegs.includes(leg.id))
          }
        }finally{await app.close();await q.close()}
      }
    })
    await asyncCheck('SB-09-independent-release-original-HTTP-spend-cancel-refresh-and-anchor',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const {instanceView}=await import('../../src/platform/account-context/instances.js')
      const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
      for(const initialBalance of ['80','30']){
      const q=await makeCandidateFixture('transition-independent-lifecycle-'+initialBalance,'10',undefined,true)
      let app:Awaited<ReturnType<typeof createPlatformCandidate>>|null=null
      try{
        const seeded=await acceptSyntheticInstance(q,account,'buy',false),token='synthetic-independent-test-token'
        app=await createPlatformCandidate({application:q.service,grants:new Map([[token,q.principal]])})
        const command=async(action:string,payload:unknown,confirmed=false,instance=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return {schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
            expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            ...(instance?{instanceId:seeded.instance.instanceId,expectedInstancePolicyVersion:seeded.instance.policyVersion}:{}),
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
        }
        const send=async(action:string,payload:unknown,confirmed=false,instance=false)=>{
          const response=await app!.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',
            headers:{authorization:'Bearer '+token},payload:await command(action,payload,confirmed,instance)})
          if(response.statusCode!==200)throw Error(response.json().code??response.body)
          return response.json() as any
        }
        const boundPolicy={...structuredClone(policy),runFundingBindings:[{bindingId:'independent-A',instanceId:seeded.instance.instanceId,
          runId:seeded.run.id,runSha256:hash(seeded.run),batchLocalId:'A'}]}
        const original=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:boundPolicy})
        const bound=await send('confirmTransitionPolicy',{draftId:original.draft.id},true)
        const binding=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-binding','independent-A')
        const originalBinding=hash(binding),initialOrigin={namespace:'synthetic-bank',id:'independent-deposit-80',
          sourceRef:'synthetic-original-origin',sourceSha256:hash('synthetic-original-origin'),rowId:'origin-80',
          firstAvailableAt:'2026-11-22T00:00:00Z',initialCapacity:'80'}
        let sourceRef='independent-proof-0',currentClaim:any
        const publish=async(balance=initialBalance,coveredExecutionIds:string[]=[],origin=initialOrigin)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          currentClaim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',
            principalId:q.principal.principalId,accountId:account,currency:'CNY',bindingId:binding.id,bindingSha256:hash(binding),
            familyKey:binding.familyKey,batchRef:binding.batchRef,independentPurposeId:'independent-research-capital',
            economicOrigin:origin,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
            cashMaterialSha256:transitionCashMaterialHash(ctx),currentBalance:balance,asOf:q.service.clock().toISOString(),
            validUntil:'2026-11-22T11:10:00Z',excludedBatchRefs:bound.policy.fundingBatches.map((row:any)=>row.batchRef),
            disjointOriginKeys:[],coveredExecutionIds})
          q.sources.verifiedArtifacts.set(sourceRef,hash(currentClaim))
          ;(q.sources as PlanningSources).factSources=[{principalId:q.principal.principalId,accountId:account,target:null,
            effectiveFrom:'2026-11-22T00:00:00Z',validUntil:Date.parse('2026-11-22T11:10:00Z'),instruments:[],executionRefs:[],rolePolicyRefs:[],
            independentFundingSources:[{ref:sourceRef,claim:currentClaim}]}]
        }
        await publish()
        const releaseInput={...boundPolicy,runFundingBindings:[],fundingBatches:boundPolicy.fundingBatches.map(row=>({...row,
          existingBatchRef:bound.policy.fundingBatches.find((item:any)=>item.batchLocalId===row.batchLocalId).batchRef})),
          fundingBindingReleases:[{bindingId:binding.id,independentPurposeId:'independent-research-capital',
            fundingSourceRef:sourceRef,fundingSourceSha256:hash(currentClaim)}]}
        const before=await q.repository.read(q.principal.principalId,account)
        await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,
          policy:{...releaseInput,fundingBindingReleases:[{...releaseInput.fundingBindingReleases[0],fundingSourceSha256:hash('wrong')}]}}),
          /TRANSITION_INDEPENDENT_SOURCE_REQUIRED/)
        assert.equal(transitionPolicySchema.safeParse({...releaseInput,runFundingBindings:boundPolicy.runFundingBindings}).success,false)
        const preview=await send('previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,policy:releaseInput})
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
        const accepted=await send('confirmTransitionPolicy',{draftId:preview.draft.id},true)
        const release=accepted.policy.fundingBindingReleases[0],selection={releaseId:release.id,independentPurposeId:release.independentPurposeId}
        const after=await q.repository.read(q.principal.principalId,account)
        assert.equal(hash(after.snapshot),hash(before.snapshot));assert.deepEqual(after.transitionManagement!.activeFundingBindingIds,[])
        const sourceRead=await app.inject({url:'/api/v1/platform-workflow/v2/transition?accountId='+account,headers:{authorization:'Bearer '+token}})
        assert.equal(sourceRead.statusCode,200,sourceRead.body)
        assert.deepEqual(sourceRead.json().activeIndependentFundingRefs,[release.id])
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'transition-funding-binding',binding.id)),originalBinding)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
        await assert.rejects(send('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_BATCH_(SETTLEMENT_REQUIRED|CAPACITY_EXCEEDED)/)
        const generate=async(quantity:string)=>{
          const ctx=await q.repository.read(q.principal.principalId,account),instance=ctx.instances![seeded.instance.instanceId]
          const value={snapshotId:ctx.snapshot!.snapshotId,asOf:q.service.clock().toISOString(),sourceRef:'independent-valuation',
            sourceSha256:hash(['independent-valuation',ctx.snapshotVersion]),rows:[{holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,
              assetId:'asset-1',market:'CN',currency:'CNY',marketValue:decimal(units(ctx.snapshot!.holdings[0].quantity)*units('6',2)/units('1'),2),
              cnyValue:decimal(units(ctx.snapshot!.holdings[0].quantity)*units('6',2)/units('1'),2),fxSourceRef:null,
              observedAt:q.service.clock().toISOString(),publishedAt:q.service.clock().toISOString(),sourceSha256:hash('independent-price')} ]}
          const marked=await send('previewValuation',value);await send('confirmValuation',{draftId:marked.draft.id},true)
          const view=instanceView(await q.repository.read(q.principal.principalId,account),instance)
          const evidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account&&row.instanceScope)!)
          evidence.snapshotHash=hash(view.snapshot);evidence.policyHash=instance.policy.policyHash;evidence.asOf=q.service.clock().toISOString()
          evidence.instanceScope={instanceId:instance.instanceId,basketId:instance.basketId,policyHash:instance.policy.policyHash,
            snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:'160'}
          evidence.risk.snapshotId=view.snapshot!.snapshotId
          evidence.engineOutput.inputHash=hash(view.snapshot)
          evidence.engineOutput.legs=evidence.engineOutput.legs.map(row=>({...row,quantity,amount:decimal(units(quantity)*units('6',2)/units('1'),2)}))
          evidence.quotes=evidence.quotes.map(row=>({...row,observedAt:evidence.asOf,publishedAt:evidence.asOf}))
          evidence.sourceSha256=hash({independentControl:evidence.asOf,legs:evidence.engineOutput.legs,snapshot:evidence.snapshotHash})
          q.sources.evidence.set(planningEvidenceKey(view),evidence)
          const started=await send('startRun',{strategyKey:instance.strategyKey,independentFundingRef:selection},false,true)
          for(let index=0;index<100;index++){
            const run=await q.repository.entity<any>(q.principal.principalId,account,'run',started.runId)
            if(run&&!['queued','running'].includes(run.status)){assert.equal(run.status,'succeeded',JSON.stringify(run.blockers));return run}
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          throw Error('SYNTHETIC_INDEPENDENT_RUN_TIMEOUT')
        }
        if(initialBalance==='30'){
          assert.equal(release.anchorCapacity,'30')
          await publish('80')
          const sixty=await generate('10')
          await assert.rejects(send('decidePlan',{runId:sixty.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          continue
        }
        const ninety=await generate('15')
        await assert.rejects(send('previewTransitionPolicy',{expectedModeVersion:2,expectedTransitionPolicyVersion:2,
          policy:{...releaseInput,fundingBindingReleases:[],runFundingBindings:[{bindingId:'independent-as-B-seed',instanceId:ninety.instanceId,
            runId:ninety.id,runSha256:hash(ninety),batchLocalId:'B'}]}}),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        await assert.rejects(send('decidePlan',{runId:ninety.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
        const sixty=await generate('10')
        const acceptance=await command('decidePlan',{runId:sixty.id,decision:'accepted'},true,true)
        const previousRows=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId)
        const previousContext=await q.repository.read(q.principal.principalId,account)
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(q.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(q.client.$executeRawUnsafe as any)(...args),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work({
            $queryRawUnsafe:<U=unknown>(sql:string,...args:any[])=>tx.$queryRawUnsafe<U>(sql,...args),
            $executeRawUnsafe:(sql:string,...args:any[])=>{if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_INDEPENDENT_AUDIT_FAILURE');return tx.$executeRawUnsafe(sql,...args)},
          }))}
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(q.principal,acceptance),/SYNTHETIC_INDEPENDENT_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity WHERE principalId=? ORDER BY kind,entityId',q.principal.principalId),previousRows)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),previousContext)
        const response=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer '+token},payload:acceptance})
        assert.equal(response.statusCode,200,response.body)
        const decided=response.json() as any
        const replay=await app.inject({method:'POST',url:'/api/v1/platform-workflow/v2/actions',headers:{authorization:'Bearer '+token},payload:acceptance})
        assert.equal(replay.statusCode,200,replay.body);assert.deepEqual(replay.json(),decided)
        assert.equal(decided.plan.transitionDependencyRef.kind,'independent')
        assert.equal(decided.plan.transitionDependencyRef.independentFunding.resourceKey,release.resourceKey)
        const thirty=await generate('5')
        await assert.rejects(send('decidePlan',{runId:thirty.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
        sourceRef='independent-proof-alias';await publish()
        await assert.rejects(send('decidePlan',{runId:thirty.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const leg=sixty.advice.legs[0],fillId='independent-actual-fill-30'
        const execution=async(eventType:string,brokerExecutionId:string,extra:Record<string,unknown>)=>{
          const input={reservationId:sixty.id,legId:leg.id,brokerExecutionId,eventType,instrumentId:leg.instrumentId,direction:'buy',
            quantity:null,grossAmount:null,feeAmount:null,occurredAt:q.service.clock().toISOString(),evidenceRef:'independent-'+brokerExecutionId,
            relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false,...extra}
          const draft=await send('previewExecution',input,false,true)
          return send('confirmExecution',{draftId:draft.draft.id},true,true)
        }
        await execution('fill',fillId,{quantity:'5',grossAmount:'30',feeAmount:'0'})
        q.setClock(new Date(q.service.clock().getTime()+1000));await execution('cancel','independent-cancel-unfilled',{})
        q.setClock(new Date(q.service.clock().getTime()+1000));await execution('settled','independent-settled-fill',
          {quantity:'5',grossAmount:'30',feeAmount:'0',relatedFillId:fillId})
        const first=await q.repository.entity<any>(q.principal.principalId,account,'reservation',sixty.id)
        assert.equal(first.status,'settled');assert.equal(first.remainingCash,'0');assert.equal(first.filledQuantities[leg.id],'5')
        sourceRef='independent-after-fill';await publish('50',[hash([fillId,'fill'])])
        const fiftyFour=await generate('9')
        await assert.rejects(send('decidePlan',{runId:fiftyFour.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
        await publish('70',[hash([fillId,'fill'])])
        await assert.rejects(send('decidePlan',{runId:fiftyFour.id,decision:'accepted'},true,true),/TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
        await publish('50',[hash([fillId,'fill'])],{...initialOrigin,initialCapacity:'100'})
        await assert.rejects(generate('8'),/TRANSITION_INDEPENDENT_ANCHOR_CHANGED/)
        await publish('50',[hash([fillId,'fill'])])
        const fortyEight=await generate('8'),final=await send('decidePlan',{runId:fortyEight.id,decision:'accepted'},true,true)
        assert.equal(final.plan.transitionDependencyRef.independentFunding.initialCapacity,'80')
        const second=await q.repository.entity<any>(q.principal.principalId,account,'reservation',fortyEight.id)
        assert.equal(second.remainingCash,'48')
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'transition-funding-binding',binding.id)),originalBinding)
      }finally{await app?.close();await q.close()}
      }
    })
    await asyncCheck('SB-09-multi-instance-common-batch-api-allocation-not-individual-lookthrough',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const {instanceView}=await import('../../src/platform/account-context/instances.js')
      const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
      for(const scenario of ['early-80','late-90','independent-80']){
        const q=await makeCandidateFixture('transition-real-api-group-'+scenario,'10',undefined,true)
        try{
          const seed=await acceptSyntheticInstance(q,account,'buy',false)
          const send=async(action:string,payload:unknown,confirmed=false,instanceId?:string)=>{
            const ctx=await q.repository.read(q.principal.principalId,account)
            return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
              idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
              ...(instanceId?{instanceId,expectedInstancePolicyVersion:ctx.instances?.[instanceId]?.policyVersion??0}:{}),
              confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
          }
          const secondId='synthetic-second-etf-instance'
          const {policyHash:_oldHash,activatedAt:_activated,humanReceiptRef:_receipt,...core}=seed.instance.policy
          const secondCore={...core,policyId:'synthetic-second-policy',policyVersion:1,basketId:'synthetic-second-basket'}
          const secondPolicy={...secondCore,policyHash:hash(secondCore),activatedAt:null,humanReceiptRef:null}
          const configured=await send('previewPolicy',secondPolicy,false,secondId)
          await send('activatePolicy',{draftId:configured.draft.id},true,secondId)
          const beforeRoles=await q.repository.read(q.principal.principalId,account),policyRef='synthetic-common-batch-core-role'
          q.sources.verifiedArtifacts.set(policyRef,hash(policyRef))
          const role=await send('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,
            sourceSnapshotId:beforeRoles.snapshot!.snapshotId,expectedRoleVersion:beforeRoles.roleVersion??0,
            reason:'synthetic two-instance core scope',sourceRef:policyRef,sourceSha256:hash(policyRef),
            rows:[{roleId:'synthetic-common-core',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'10',role:'core',
              budgetStrategyKey:'industry_etf_rotation_cn',managementState:'managed',managedSliceId:'slice-1',policyRef,policySha256:hash(policyRef)}]})
          await send('confirmRoles',{draftId:role.draft.id},true)
          const ctx=await q.repository.read(q.principal.principalId,account)
          const instances=[ctx.instances![seed.instance.instanceId],ctx.instances![secondId]]
          const baseline=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account)!)
          for(const [index,instance]of instances.entries()){
            const view=instanceView(ctx,instance),amount=index===1&&scenario==='early-80'?'35':'45'
            const evidence=structuredClone(baseline)
            evidence.policyHash=instance.policy.policyHash
            evidence.instanceScope={instanceId:instance.instanceId,basketId:instance.basketId,policyHash:instance.policy.policyHash,
              snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment),basketTotal:'160'}
            evidence.quotes=evidence.quotes.map(row=>({...row,price:'5'}))
            evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,id:'same-leg-id-across-instances',
              quantity:amount==='35'?'7':'9',price:'5',amount,sourceRef:'synthetic-group-output-'+index}))
            evidence.sourceSha256=hash({syntheticGroup:scenario,instanceId:instance.instanceId,output:evidence.engineOutput})
            q.sources.evidence.set(planningEvidenceKey(view),evidence)
          }
          const valuation={snapshotId:ctx.snapshot!.snapshotId,asOf:q.service.clock().toISOString(),
            sourceRef:'synthetic-group-lookthrough',sourceSha256:hash('synthetic-group-lookthrough'),rows:[{
              holdingId:'holding-1',expectedHoldingVersion:1,assetId:'asset-1',market:'CN',currency:'CNY',marketValue:'60',cnyValue:'60',fxSourceRef:null,
              observedAt:'2026-11-22T10:15:00Z',publishedAt:'2026-11-22T10:16:00Z',sourceSha256:hash('synthetic-group-lookthrough')}]}
          const marked=await send('previewValuation',valuation);await send('confirmValuation',{draftId:marked.draft.id},true)
          const runs:any[]=[]
          for(const instance of instances){
            const start=await send('startRun',{strategyKey:instance.strategyKey},false,instance.instanceId)
            for(let index=0;index<100;index++){
              const run=await q.repository.entity<any>(q.principal.principalId,account,'run',start.runId)
              if(run&&!['queued','running'].includes(run.status)){assert.equal(run.status,'succeeded',JSON.stringify(run.blockers));runs.push(run);break}
              await new Promise(resolve=>setTimeout(resolve,25))
            }
          }
          assert.equal(runs.length,2)
          const policyInput={...structuredClone(policy),fundingBatches:[policy.fundingBatches[0]],
            runFundingBindings:runs.map((run,index)=>({bindingId:'group-binding-'+index,instanceId:run.instanceId,
              runId:run.id,runSha256:hash(run),batchLocalId:'A'}))}
          const preview=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:policyInput})
          const adopted=await send('confirmTransitionPolicy',{draftId:preview.draft.id},true)
          const batchRef=adopted.policy.fundingBatches[0].batchRef
          if(scenario==='independent-80'){
            const sourceContext=await q.repository.read(q.principal.principalId,account)
            const claims=[]
            for(const [index,instance]of instances.entries()){
              const binding=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-binding','group-binding-'+index)
              const ref='synthetic-group-independent-'+index
              const claim=independentFundingClaimSchema.parse({schemaVersion:'fams.independent-funding-claim.v1',principalId:q.principal.principalId,
                accountId:account,currency:'CNY',bindingId:binding.id,bindingSha256:hash(binding),familyKey:binding.familyKey,
                batchRef,independentPurposeId:'shared-independent-capital',economicOrigin:{namespace:'synthetic-bank',id:'shared-origin-80',
                  sourceRef:'same-physical-deposit',sourceSha256:hash('same-physical-deposit'),rowId:'origin-80',
                  firstAvailableAt:'2026-11-22T00:00:00Z',initialCapacity:'80'},snapshotId:sourceContext.snapshot!.snapshotId,
                sourceSetSha256:sourceContext.snapshot!.sourceSetSha256,cashMaterialSha256:transitionCashMaterialHash(sourceContext),
                currentBalance:'80',asOf:q.service.clock().toISOString(),validUntil:'2026-11-22T11:10:00Z',excludedBatchRefs:[batchRef],
                disjointOriginKeys:[],coveredExecutionIds:[]})
              assert.equal(binding.instanceId,instance.instanceId)
              q.sources.verifiedArtifacts.set(ref,hash(claim));claims.push({ref,claim})
            }
            ;(q.sources as PlanningSources).factSources=[{principalId:q.principal.principalId,accountId:account,target:null,
              effectiveFrom:'2026-11-22T00:00:00Z',validUntil:Date.parse('2026-11-22T11:10:00Z'),instruments:[],executionRefs:[],rolePolicyRefs:[],
              independentFundingSources:claims}]
            const releaseDraft=await send('previewTransitionPolicy',{expectedModeVersion:1,expectedTransitionPolicyVersion:1,
              policy:{...policyInput,runFundingBindings:[],fundingBatches:policyInput.fundingBatches.map(row=>({...row,existingBatchRef:batchRef})),
                fundingBindingReleases:claims.map(({ref,claim})=>({bindingId:claim.bindingId,independentPurposeId:claim.independentPurposeId,
                  fundingSourceRef:ref,fundingSourceSha256:hash(claim)}))}})
            await send('confirmTransitionPolicy',{draftId:releaseDraft.draft.id},true)
            const independentRun=async(instance:typeof instances[number])=>{
              const started=await send('startRun',{strategyKey:instance.strategyKey},false,instance.instanceId)
              for(let attempt=0;attempt<100;attempt++){
                const run=await q.repository.entity<any>(q.principal.principalId,account,'run',started.runId)
                if(run&&!['queued','running'].includes(run.status)){assert.equal(run.status,'succeeded',JSON.stringify(run.blockers));return run}
                await new Promise(resolve=>setTimeout(resolve,25))
              }
              throw Error('SYNTHETIC_GROUP_INDEPENDENT_TIMEOUT')
            }
            const first=await independentRun(instances[0]),second=await independentRun(instances[1])
            assert.equal(first.independentFundingProvenance.resourceKey,second.independentFundingProvenance.resourceKey)
            const request={expectedRoleVersion:sourceContext.roleVersion??0,reason:'synthetic independent resource group',
              runRefs:[{instanceId:first.instanceId,runId:first.id},{instanceId:second.instanceId,runId:second.id}],legacyPlanRefs:[]}
            const blocked=await send('previewCoordinatedPlan',request)
            assert(blocked.coordination.blockers.includes('TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED'),JSON.stringify(blocked.coordination.blockers))
            await assert.rejects(send('confirmCoordinatedPlan',{draftId:blocked.draft.id,decision:'accepted',legs:null,reason:request.reason},true),
              /TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED/)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
            const secondView=instanceView(await q.repository.read(q.principal.principalId,account),instances[1])
            const refreshed=structuredClone(q.sources.evidence.get(planningEvidenceKey(secondView))!)
            refreshed.engineOutput.legs=refreshed.engineOutput.legs.map(leg=>({...leg,quantity:'7',amount:'35'}))
            refreshed.sourceSha256=hash({syntheticIndependentGroup:refreshed.engineOutput})
            q.sources.evidence.set(planningEvidenceKey(secondView),refreshed)
            const smaller=await independentRun(instances[1])
            const ready=await send('previewCoordinatedPlan',{...request,runRefs:[request.runRefs[0],{instanceId:smaller.instanceId,runId:smaller.id}]})
            assert.equal(ready.coordination.status,'ready',JSON.stringify(ready.coordination.blockers))
            const accepted=await send('confirmCoordinatedPlan',{draftId:ready.draft.id,decision:'accepted',legs:null,reason:request.reason},true)
            const children=await q.repository.entities<any>(q.principal.principalId,account,'reservation')
            assert.equal(children.length,2);assert.equal(children.reduce((sum,row)=>sum+units(row.remainingCash,2),0n),units('80',2))
            for(const child of children){
              assert.equal(child.transitionDependencyRef.kind,'independent')
              assert.equal(child.transitionDependencyRef.independentFunding.resourceKey,first.independentFundingProvenance.resourceKey)
              assert.deepEqual(child.transitionDependencyRef.independentFunding,
                accepted.parentPlan.transitionDependencyRefs[child.runId].independentFunding)
            }
            continue
          }
          // The physical origins below are explicitly preconfirmed synthetic history.
          // Policy, runs, coordination and final acceptance are actual candidate API calls.
          const funding=await q.repository.read(q.principal.principalId,account),obligations:TransitionObligation[]=[]
          funding.transitionFactCoverage={snapshotId:funding.snapshot!.snapshotId,sourceSetSha256:funding.snapshot!.sourceSetSha256,
            rows:[],cashProof:null};funding.transitionSettlementContinuations=[]
          for(const [index,amount]of ['80','20'].entries()){
            const obligation=structuredClone(fundingProjectionFixture().obligations[0]),at=index===0?'2026-11-22T10:00:00Z':'2026-11-22T10:30:00Z'
            obligation.id='group-origin-'+index;obligation.releaseLegId='group-origin-leg-'+index;obligation.accountId=account
            obligation.holdingId='holding-1';obligation.assetId='asset-1';obligation.policyId=adopted.policy.id;obligation.fundingBatchRef=batchRef
            obligation.events=obligation.events.map(event=>({...event,obligationId:obligation.id,legId:obligation.releaseLegId,
              eventId:'group-'+index+'-'+event.eventId,brokerOrderId:'group-origin-order-'+index,occurredAt:at,recordedAt:at}))
            const fill=obligation.events.find(event=>event.eventType==='fill')!,settled=obligation.events.find(event=>event.eventType==='settled')!
            assert.equal(fill.eventType,'fill');assert.equal(settled.eventType,'settled')
            fill.brokerExecutionId='group-origin-fill-'+index;fill.gross=amount;fill.fee='0';fill.net=amount
            settled.settlementId='group-origin-settlement-'+index;settled.parts=settled.parts.map(part=>({...part,
              fillId:fill.brokerExecutionId,gross:amount,fee:'0',net:amount}))
            obligation.includedFillIds=[transitionFillKey(fill)];obligation.settledFillIds=[transitionFillKey(fill)]
            const row={kind:'included_settlement' as const,obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:1,
              snapshotId:funding.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,
              cashLocation:'available' as const,source:seedSource}
            funding.transitionFactCoverage.rows.push(row);syntheticAvailableOrigin(funding,row,at);obligations.push(obligation)
          }
          await q.client.$transaction(async tx=>{
            for(const obligation of obligations)await q.repository.put(tx,q.principal.principalId,account,'transition-obligation',obligation.id,obligation)
            await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',JSON.stringify(funding),q.principal.principalId,account)
          })
          const request={expectedRoleVersion:funding.roleVersion??0,reason:'synthetic common batch '+scenario,
            runRefs:[...runs].reverse().map(run=>({instanceId:run.instanceId,runId:run.id})),legacyPlanRefs:[]}
          for(const ref of request.runRefs){
            const single=await send('previewCoordinatedPlan',{...request,runRefs:[ref]})
            assert.equal(single.coordination.status,'ready',JSON.stringify(single.coordination.blockers))
          }
          const before=await q.repository.read(q.principal.principalId,account)
          let group=await send('previewCoordinatedPlan',request)
          if(scenario==='late-90'){
            assert(group.coordination.blockers.includes('TRANSITION_LOOKTHROUGH_REQUIRED'),JSON.stringify(group.coordination.blockers))
            await assert.rejects(send('confirmCoordinatedPlan',{draftId:group.draft.id,decision:'accepted',legs:null,
              reason:request.reason},true),/TRANSITION_LOOKTHROUGH_REQUIRED/)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'coordinated-plan')).length,0)
            assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
            const fresh={...valuation,rows:valuation.rows.map(row=>({...row,observedAt:'2026-11-22T10:45:00Z',publishedAt:'2026-11-22T10:46:00Z'}))}
            const draft=await send('previewValuation',fresh);await send('confirmValuation',{draftId:draft.draft.id},true)
            group=await send('previewCoordinatedPlan',request)
          }
          assert.equal(group.coordination.status,'ready',JSON.stringify(group.coordination.blockers))
          const current=await q.repository.read(q.principal.principalId,account),payload={draftId:group.draft.id,decision:'accepted',legs:null,reason:request.reason}
          const confirmation={schemaVersion:'fams.account-command.v2',accountId:account,action:'confirmCoordinatedPlan',payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,expectedSliceVersion:current.sliceVersion,
            confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}}
          const accepted:any=await q.service.mutate(q.principal,confirmation)
          assert.deepEqual(await q.service.mutate(q.principal,confirmation),accepted)
          const children=await q.repository.entities<any>(q.principal.principalId,account,'reservation')
          assert.equal(children.length,2);assert.equal(new Set(children.map(row=>row.instanceId)).size,2)
          assert.equal(children.reduce((sum,row)=>sum+units(row.remainingCash,2),0n),units(scenario==='early-80'?'80':'90',2))
          const readBack=await q.repository.read(q.principal.principalId,account)
          for(const run of runs){
            const stored=await q.repository.entity<any>(q.principal.principalId,account,'run',run.id)
            const child=children.find(row=>row.runId===run.id&&row.instanceId===run.instanceId)
            assert(child);assert.equal(child.legSources[0].sourceLegId,'same-leg-id-across-instances')
            assert.deepEqual(child.transitionDependencyRef,stored.transitionDependencyRef)
            assert.deepEqual(accepted.parentPlan.transitionDependencyRefs[run.id],stored.transitionDependencyRef)
            assert.equal(child.transitionDependencyRef.legAllocations[0].amount,child.remainingCash)
          }
          const last=[...runs].sort((a,b)=>a.id<b.id?-1:1).at(-1)!,lastChild=children.find(row=>row.runId===last.id)
          const firstChild=children.find(row=>row.runId!==last.id)
          const projection=projectTransitionBatchFunding({batchRef,context:readBack,obligations,rules:[],
            uses:[{key:'earlier-group-allocation',batchKey:hash(batchRef),instrumentId:'asset-1',amount:firstChild.remainingCash,
              occurredAt:q.service.clock().toISOString(),kind:'commitment'}],requests:[{instrumentId:'asset-1',amount:lastChild.remainingCash}],
            calendars:new Map(),now:q.service.clock().toISOString()})
          assert.equal(projection.settlementPartKeys.length,scenario==='early-80'?1:2)
          assert.equal(lastChild.transitionDependencyRef.lookthroughSha256,hash({valuation:readBack.valuation,
            snapshotId:readBack.snapshot!.snapshotId,snapshotHash:hash(readBack.snapshot),cashMaterial:transitionCashMaterialHash(readBack),
            settlementParts:projection.settlementPartKeys}))
          assert.deepEqual(readBack.snapshot,before.snapshot)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'coordinated-plan')).length,1)
          if(scenario==='early-80'){
            const child=children.find(row=>row.instanceId===secondId),leg=child.legs[0]
            q.setClock(new Date(q.service.clock().getTime()+1000))
            const fact={reservationId:child.id,legId:leg.id,brokerExecutionId:'synthetic-second-instance-buy-one',eventType:'fill',
              instrumentId:leg.instrumentId,direction:'buy',quantity:'1',grossAmount:'5',feeAmount:'0',occurredAt:q.service.clock().toISOString(),
              evidenceRef:'synthetic-second-instance-buy-one',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
            const draft=await send('previewExecution',fact,false,secondId)
            await send('confirmExecution',{draftId:draft.draft.id},true,secondId)
            const actual=await q.repository.read(q.principal.principalId,account)
            assert.equal(actual.snapshot!.holdings[0].quantity,'11')
            assert.equal(actual.managedSlices!.find(row=>row.instanceId===secondId)!.allocatedQuantity,'1')
            assert.equal(actual.roleAllocationSet!.input.rows.find(row=>row.roleId==='synthetic-common-core')!.quantity,'10',
              'a second instance actual buy cannot enlarge the first instance signal role')
          }
        }finally{await q.close()}
      }
    })
    await asyncCheck('SB-09-group-allocation-kernel-rechecks-only-actually-funded-part-lookthrough',async()=>{
      const input=fundingProjectionFixture(),original=input.obligations[0]
      const extra=structuredClone(original);extra.id='late-group-part';extra.assetId='asset'
      extra.events=extra.events.map(event=>({...event,obligationId:extra.id,eventId:'late-'+event.eventId,
        occurredAt:'2026-11-26T07:00:00Z',recordedAt:'2026-11-26T07:00:00Z'}))
      const fill=extra.events.find(event=>event.eventType==='fill')!,settled=extra.events.find(event=>event.eventType==='settled')!
      assert.equal(fill.eventType,'fill');assert.equal(settled.eventType,'settled')
      fill.gross='20';fill.fee='0';fill.net='20'
      settled.settlementId='late-group-settlement';settled.parts=settled.parts.map(part=>({...part,gross:'20',fee:'0',net:'20'}))
      extra.includedFillIds=[transitionFillKey(fill)];extra.settledFillIds=[transitionFillKey(fill)]
      input.obligations.push(extra)
      const coverage={kind:'included_settlement' as const,obligationId:extra.id,legId:extra.releaseLegId,expectedVersion:1,
        snapshotId:input.context.snapshot!.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,
        parts:settled.parts,cashLocation:'available' as const,source}
      input.context.transitionFactCoverage!.rows.push(coverage);syntheticAvailableOrigin(input.context,coverage,settled.occurredAt)
      input.context.valuation={snapshotId:input.context.snapshot!.snapshotId,asOf:'2026-11-25T08:00:00Z',
        sourceRef:'synthetic-group-valuation',sourceSha256:hash('synthetic-group-valuation'),rows:[{holdingId:'h',expectedHoldingVersion:1,
          assetId:'asset',market:'CN',currency:'CNY',marketValue:'100',cnyValue:'100',fxSourceRef:null,
          observedAt:'2026-11-25T08:00:00Z',publishedAt:'2026-11-25T08:00:00Z',sourceSha256:hash('synthetic-group-valuation')}]}
      const group=(second:string)=>new Map<string,any>(['b','a'].map(id=>[id,{reference:{kind:'batch',batchRef:batchA,pinDigest:hash(id)},
        budgetInput:{...input,requests:[{instrumentId:'asset',amount:id==='a'?'45':second}]}}]))
      const before=await count()
      assert.throws(()=>(f.service as any).assertTransitionFundingGroup(group('45')),/TRANSITION_LOOKTHROUGH_REQUIRED/)
      assert.doesNotThrow(()=>(f.service as any).assertTransitionFundingGroup(group('35')))
      input.context.valuation.asOf='2026-11-26T08:00:00Z'
      input.context.valuation.rows.forEach(row=>{row.observedAt='2026-11-26T08:00:00Z';row.publishedAt=row.observedAt})
      const ready=group('45');(f.service as any).assertTransitionFundingGroup(ready)
      const allocated=projectTransitionBatchFunding({...input,requests:[{instrumentId:'asset',amount:'45'}],
        uses:[{key:'preceding-a',batchKey:hash(batchA),instrumentId:'asset',amount:'45',occurredAt:now,kind:'commitment'}]})
      assert.equal(allocated.settlementPartKeys.length,2)
      assert.equal(ready.get('b').reference.lookthroughSha256,hash({valuation:input.context.valuation,
        snapshotId:input.context.snapshot!.snapshotId,snapshotHash:hash(input.context.snapshot),
        cashMaterial:transitionCashMaterialHash(input.context),settlementParts:allocated.settlementPartKeys}))
      const ppGroup=(amount:string)=>{
        const values=group(amount)
        for(const [id,row]of values){
          const proof=ppBridgeFixture(input)
          proof.purchases=proof.purchases.map(purchase=>({...purchase,amount:id==='a'?'45':amount}))
          row.ppBridgeInput=proof
        }
        return values
      }
      assert.throws(()=>(f.service as any).assertTransitionFundingGroup(ppGroup('45')),/TRANSITION_PP_FUNDING_ALLOCATION_MISMATCH/)
      const ppReady=ppGroup('35');assert.doesNotThrow(()=>(f.service as any).assertTransitionFundingGroup(ppReady))
      assert.equal(ppReady.get('b').reference.runFundingPartAllocations[0].amount,'35')
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-09-actual-command-chain-settles-80-then-20-without-restarting-or-borrowing-cooling',async()=>{
      const q=await makeCandidateFixture('transition-actual-80-plus-20','12',undefined,true)
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const ctx=await q.repository.read(q.principal.principalId,account)
        return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
          payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,
          expectedSliceVersion:ctx.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
      }
      try{
        const rules=[{ruleId:'one-natural-day',calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',
          minimumCommonTradingDays:null,minimumCalendarDays:1,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...seedSource}]
        const draft=await send('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,
          policy:{...structuredClone(policy),fundingBatches:[policy.fundingBatches[0]],rules}})
        const confirmed=await send('confirmTransitionPolicy',{draftId:draft.draft.id},true)
        const batchRef=confirmed.policy.fundingBatches[0].batchRef
        const releaseAndSettle=async(amount:'80'|'20',prefix:string,oldSettlement?:Extract<TransitionEvent,{eventType:'settled'}>,delayAvailability=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account),at=q.service.clock().toISOString()
          const evidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account)!)
          evidence.snapshotHash=hash(ctx.snapshot);evidence.asOf=at;evidence.expiresAt='2026-12-01T00:00:00Z'
          evidence.risk.snapshotId=ctx.snapshot!.snapshotId
          evidence.quotes=evidence.quotes.map(row=>({...row,price:amount,observedAt:at,publishedAt:at}))
          evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,direction:'sell',holdingId:'holding-1',
            allocationSliceId:null,quantity:'1',price:amount,amount,fee:'0'}))
          evidence.sourceSha256=hash({syntheticManualRelease:prefix,legs:evidence.engineOutput.legs,snapshot:ctx.snapshot!.snapshotId})
          q.sources.evidence.set('synthetic-release-'+prefix,evidence)
          const plan=await send('previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:ctx.transitionManagement!.planHeadVersion,
            policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,supersedesPlanId:ctx.transitionManagement!.planHeadId,
            selection:[{kind:'release',stepId:'release-'+prefix,holdingId:'holding-1',expectedHoldingVersion:ctx.snapshot!.holdings[0].version,
              scope:{kind:'unmanaged_residual',quantity:'1'},quantity:'1',ruleId:'release-rule',limitPrice:null,
              reasonType:'user_selected_release',fundingBatchRef:batchRef}]})
          assert.equal(plan.steps[0].readiness,'ready',JSON.stringify(plan.steps[0].blockers))
          const accepted=await send('decideTransitionPlan',{draftId:plan.draft.id,decision:'accept_subset',
            selectedStepIds:['release-'+prefix],withdrawals:[],reason:'synthetic actual command chain'},true)
          const obligation=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',accepted.plan.obligationIds[0])
          const base=q.service.clock().getTime()
          const sourceFor=(id:string,offset:number)=>({...seedSource,sourceRef:'synthetic://actual-'+prefix,
            rowId:id,asOf:new Date(base+offset).toISOString()})
          const eventBase={obligationId:obligation.id,legId:obligation.releaseLegId,brokerNamespace:'synthetic-actual-broker',
            market:'CN',brokerOrderId:'order-'+prefix,currency:'CNY',recordedAt:new Date(base+30000).toISOString()}
          const submitted=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'submit-'+prefix,quantity:'1',
            occurredAt:new Date(base+10000).toISOString(),source:sourceFor('submit-'+prefix,10000)})
          const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'fill-'+prefix,brokerExecutionId:'fill-'+prefix,
            quantity:'1',gross:amount,fee:'0',tax:'0',net:amount,occurredAt:new Date(base+20000).toISOString(),source:sourceFor('fill-'+prefix,20000)})
          const settled=transitionEventSchema.parse({...eventBase,eventType:'settled',eventId:'settled-'+prefix,settlementId:'settlement-'+prefix,
            occurredAt:new Date(base+25000).toISOString(),source:sourceFor('settled-'+prefix,25000),
            parts:[{settlementPartId:'part-'+prefix,fillId:'fill-'+prefix,quantity:'1',gross:amount,fee:'0',tax:'0',net:amount}]})
          assert.equal(fill.eventType,'fill');assert.equal(settled.eventType,'settled')
          q.setClock(new Date(base+30000))
          const current=await q.repository.read(q.principal.principalId,account),snapshot=structuredClone(current.snapshot!)
          snapshot.snapshotId='actual-'+prefix;snapshot.sourceSetSha256=hash(snapshot.snapshotId)
          snapshot.asOf=q.service.clock().toISOString();snapshot.recordedAt=snapshot.asOf;snapshot.cash.asOf=snapshot.asOf
          snapshot.cash.availableAmount=decimal(units(snapshot.cash.availableAmount!,2)+units(amount,2),2)
          if(delayAvailability)snapshot.cash.inTransitAmount=amount
          snapshot.holdings[0].quantity=decimal(units(snapshot.holdings[0].quantity)-units('1'))
          snapshot.holdings[0].sellableQuantity=snapshot.holdings[0].quantity
          const coverageBase={obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:obligation.version,snapshotId:snapshot.snapshotId}
          const payload={expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:obligation.version}],snapshot,
            events:[submitted,fill,settled],transferParts:[],transferLinks:[],
            cashProof:{snapshotId:snapshot.snapshotId,sourceSetSha256:snapshot.sourceSetSha256,availableBasis:'settled_exclusive',
              withdrawableAmount:delayAvailability?'100':snapshot.cash.availableAmount,excludedSettlementIds:[],
              unsettledSales:delayAvailability?[{settlementId:settled.settlementId,net:amount,includedInAvailable:true,source:settled.source}]
                :oldSettlement?[{settlementId:oldSettlement.settlementId,net:'80',includedInAvailable:true,source:oldSettlement.source}]:[],
              ...sourceFor('cash-'+prefix,30000),validUntil:'2026-12-01T00:00:00Z'},
            coverage:{baselineSnapshotVersion:current.snapshotVersion,sourceSetSha256:snapshot.sourceSetSha256,
              factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-actual-full'},originalRows:[],externalChanges:[],
              transitionRows:[{...coverageBase,kind:'included_fill',eventId:fill.eventId,fillId:fill.brokerExecutionId,
                orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'1',gross:amount,fee:'0',tax:'0',net:amount,
                includedInHolding:true,cashLocation:delayAvailability?'inTransit':'available',source:fill.source},
                {...coverageBase,kind:'included_settlement',eventId:settled.eventId,settlementId:settled.settlementId,
                  parts:settled.parts,cashLocation:delayAvailability?'inTransit':'available',source:settled.source}]}}
          if(delayAvailability||oldSettlement)payload.cashProof.availableBasis='tradeable_includes_unsettled'
          const reconciliation=await send('previewTransitionReconciliation',payload)
          await send('confirmTransitionReconciliation',{draftId:reconciliation.draft.id},true)
          if(delayAvailability){
            q.setClock(new Date(q.service.clock().getTime()+86400000))
            const state=await q.repository.read(q.principal.principalId,account),next=structuredClone(state.snapshot!)
            const obligation=await q.repository.entity<TransitionObligation>(q.principal.principalId,account,'transition-obligation',accepted.plan.obligationIds[0])
            assert(obligation)
            next.snapshotId+='-available';next.sourceSetSha256=hash(next.snapshotId)
            next.asOf=q.service.clock().toISOString();next.recordedAt=next.asOf;next.cash.asOf=next.asOf;next.cash.inTransitAmount='0'
            const value={...payload,snapshot:next,events:[],expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:obligation.version}],
              cashProof:{...payload.cashProof,snapshotId:next.snapshotId,sourceSetSha256:next.sourceSetSha256,availableBasis:'settled_exclusive',
                withdrawableAmount:next.cash.availableAmount,unsettledSales:[],asOf:next.cash.asOf,rowId:'cash-first-available'},
              coverage:{...payload.coverage,baselineSnapshotVersion:state.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
                transitionRows:[{...coverageBase,kind:'included_settlement',expectedVersion:obligation.version,snapshotId:next.snapshotId,
                  eventId:settled.eventId,settlementId:settled.settlementId,parts:settled.parts,cashLocation:'available',source:settled.source}]}}
            const backdated=structuredClone(value)
            backdated.snapshot.cash.asOf=new Date(base+27000).toISOString()
            backdated.cashProof.asOf=backdated.snapshot.cash.asOf
            const beforeBackdated=await q.repository.read(q.principal.principalId,account)
            await assert.rejects(send('previewTransitionReconciliation',backdated),/TRANSITION_AVAILABILITY_CHRONOLOGY_CONFLICT/)
            assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeBackdated)
            const preview=await send('previewTransitionReconciliation',value)
            await send('confirmTransitionReconciliation',{draftId:preview.draft.id},true)
            const current=await q.repository.read(q.principal.principalId,account)
            const projected=projectTransitionBatchFunding({batchRef,context:current,
              obligations:await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation'),rules,uses:[],
              requests:[{instrumentId:'asset-1',amount:'80'}],calendars:new Map(),now:q.service.clock().toISOString()})
            assert.equal(projected.netAmount,'80');assert.equal(projected.eligibleNetAmount,'0')
            assert(projected.blockers.includes('TRANSITION_COOLDOWN_PENDING'),'in-transit time is not available-funds cooling time')
            q.setClock(new Date(q.service.clock().getTime()+1000))
            const contradictorySnapshot=structuredClone(current.snapshot!)
            contradictorySnapshot.snapshotId+='-new-cash';contradictorySnapshot.sourceSetSha256=hash(contradictorySnapshot.snapshotId)
            contradictorySnapshot.asOf=q.service.clock().toISOString();contradictorySnapshot.recordedAt=contradictorySnapshot.asOf
            contradictorySnapshot.cash.asOf=contradictorySnapshot.asOf;contradictorySnapshot.cash.sourceRef='synthetic-forward-new-cash'
            const staleProof={...value,expectedObligationVersions:[],snapshot:contradictorySnapshot,
              coverage:{...value.coverage,baselineSnapshotVersion:current.snapshotVersion,
                sourceSetSha256:contradictorySnapshot.sourceSetSha256,transitionRows:[]},
              cashProof:{...value.cashProof,snapshotId:contradictorySnapshot.snapshotId,sourceSetSha256:contradictorySnapshot.sourceSetSha256,
                availableBasis:'tradeable_includes_unsettled',asOf:snapshot.cash.asOf,
                unsettledSales:[{settlementId:settled.settlementId,net:amount,includedInAvailable:true,source:settled.source}]}}
            const bad=await send('previewTransitionReconciliation',staleProof)
            await send('confirmTransitionReconciliation',{draftId:bad.draft.id},true)
            assert.equal((await q.service.getTransition(q.principal,account)).sharedCash.usableForTransition,null)
            const blocked=projectTransitionBatchFunding({batchRef,context:await q.repository.read(q.principal.principalId,account),
              obligations:await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation'),rules,uses:[],
              requests:[{instrumentId:'asset-1',amount:'80'}],calendars:new Map(),now:q.service.clock().toISOString()})
            assert.equal(blocked.netAmount,'0')
            const restoredContext=await q.repository.read(q.principal.principalId,account)
            const goodSnapshot=structuredClone(contradictorySnapshot)
            goodSnapshot.snapshotId+='-restored';goodSnapshot.sourceSetSha256=hash(goodSnapshot.snapshotId)
            goodSnapshot.holdings=structuredClone(restoredContext.snapshot!.holdings)
            const goodProof={...staleProof,snapshot:goodSnapshot,coverage:{...staleProof.coverage,
              baselineSnapshotVersion:restoredContext.snapshotVersion,sourceSetSha256:goodSnapshot.sourceSetSha256},
              cashProof:{...staleProof.cashProof,snapshotId:goodSnapshot.snapshotId,sourceSetSha256:goodSnapshot.sourceSetSha256,
                asOf:goodSnapshot.cash.asOf}}
            const good=await send('previewTransitionReconciliation',goodProof)
            await send('confirmTransitionReconciliation',{draftId:good.draft.id},true)
            assert.equal((await q.service.getTransition(q.principal,account)).sharedCash.usableForTransition,'180')
          }
          return settled
        }
        const first=await releaseAndSettle('80','first',undefined,true)
        q.setClock(new Date(q.service.clock().getTime()+86400000))
        await releaseAndSettle('20','second',first)
        const ctx=await q.repository.read(q.principal.principalId,account)
        const obligations=await q.repository.entities<TransitionObligation>(q.principal.principalId,account,'transition-obligation')
        const budget={batchRef,context:ctx,obligations,rules,uses:[],requests:[{instrumentId:'asset-1',amount:'80'}],calendars:new Map(),
          now:q.service.clock().toISOString()}
        const result=projectTransitionBatchFunding(budget)
        assert.deepEqual(result.blockers,[]);assert.equal(result.netAmount,'100');assert.equal(result.eligibleNetAmount,'80')
        assert(projectTransitionBatchFunding({...budget,requests:[{instrumentId:'asset-1',amount:'81'}]}).blockers.includes('TRANSITION_COOLDOWN_PENDING'))
        assert.equal(ctx.snapshot!.cash.availableAmount,'200');assert.equal(ctx.snapshot!.holdings[0].quantity,'10')
        assert.equal((await q.service.getTransition(q.principal,account)).sharedCash.usableForTransition,'200')
        assert.equal(obligations.length,2);assert(obligations.every(row=>row.settledFillIds.length===1))
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-event-evidence')).length,6)
      }finally{await q.close()}
    })
    for(const entry of ['original','transition','subset','multi','zero-history','nonzero-history','pre-binding-independent','pre-binding-coordinated','calendars','role-block','rules','rules-alias','rules-reissued','lookthrough-small','lookthrough-large'])await asyncCheck(
      `SB-09-batch-acceptance-${entry}-atomic-consumption`,async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-batch-acceptance-'+entry,'10',undefined,true)
      try{
        if(entry==='pre-binding-independent'||entry==='pre-binding-coordinated'){
          const initial=await q.repository.read(q.principal.principalId,account)
          const priorPolicy={expectedModeVersion:0,expectedTransitionPolicyVersion:0,
            policy:{...structuredClone(policy),fundingBatches:[],selectedStage:'unrelated-prior-transition'}}
          const first=await q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',
            accountId:account,action:'previewTransitionPolicy',payload:priorPolicy,payloadSha256:hash(priorPolicy),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:initial.snapshotVersion,expectedSliceVersion:initial.sliceVersion,confirmation:null}) as any
          const current=await q.repository.read(q.principal.principalId,account)
          await q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action:'confirmTransitionPolicy',
            payload:{draftId:first.draft.id},payloadSha256:hash({draftId:first.draft.id}),idempotencyKey:randomUUID(),
            expectedSnapshotVersion:current.snapshotVersion,expectedSliceVersion:current.sliceVersion,
            confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}})
          const old=await acceptSyntheticInstance(q,account,'buy',entry==='pre-binding-independent')
          let priorId=old.run.id
          if(entry==='pre-binding-coordinated'){
            const state=await q.repository.read(q.principal.principalId,account)
            const policyRef='synthetic-old-coordinated-core',policySha256=hash(policyRef)
            q.sources.verifiedArtifacts.set(policyRef,policySha256)
            const role=await old.command('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,
              sourceSnapshotId:state.snapshot!.snapshotId,expectedRoleVersion:state.roleVersion??0,reason:'synthetic old coordinated source',
              sourceRef:policyRef,sourceSha256:policySha256,rows:[{roleId:'synthetic-old-core',holdingId:'holding-1',
                expectedHoldingVersion:state.snapshot!.holdings[0].version,quantity:'10',role:'core',budgetStrategyKey:'industry_etf_rotation_cn',
                managementState:'managed',managedSliceId:'slice-1',policyRef,policySha256}]})
            await old.command('confirmRoles',{draftId:role.draft.id},true)
            const start=await old.command('startRun',{strategyKey:old.instance.strategyKey},false,true)
            for(let index=0;index<100;index++){
              const run=await q.repository.entity<any>(q.principal.principalId,account,'run',start.runId)
              if(run&&!['queued','running'].includes(run.status)){assert.equal(run.status,'succeeded');old.run=run;break}
              await new Promise(resolve=>setTimeout(resolve,25))
            }
            const context=await q.repository.read(q.principal.principalId,account)
            const preview=await old.command('previewCoordinatedPlan',{expectedRoleVersion:context.roleVersion??0,
              reason:'synthetic independent old coordinated',runRefs:[{instanceId:old.instance.instanceId,runId:old.run.id}],legacyPlanRefs:[]})
            assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination.blockers))
            const accepted=await old.command('confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,
              reason:'synthetic independent old coordinated'},true)
            priorId=accepted.parentPlan.childReservationIds[0]
          }
          const prior=await q.repository.entity<any>(q.principal.principalId,account,'reservation',priorId)
          const leg=prior.legs[0]
          const fillExternalId='synthetic-pre-binding-fill',fillId=hash([fillExternalId,'fill'])
          // Original decision/command receipt is real candidate API output; the already
          // completed fill is explicitly preconfirmed synthetic history, not a user trade.
          await q.repository.put(q.client,q.principal.principalId,account,'reservation',prior.id,{...prior,status:'settled',remainingCash:'0',
            remainingCashByLeg:{[leg.id]:'0'},filledQuantities:{[leg.id]:leg.quantity},settledQuantities:{[leg.id]:leg.quantity},
            appliedFillIds:[fillId]})
          const fill={
            reservationId:prior.id,legId:leg.id,brokerExecutionId:fillExternalId,eventType:'fill',instrumentId:leg.instrumentId,
            direction:'buy',quantity:leg.quantity,grossAmount:leg.amount,feeAmount:leg.fee,occurredAt:seedSource.asOf,
            evidenceRef:'synthetic-preconfirmed-history',relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
          await q.repository.put(q.client,q.principal.principalId,account,'execution-fact',fillId,fill)
          await q.repository.put(q.client,q.principal.principalId,account,'execution-fact',hash(['synthetic-pre-binding-settlement','settled']),{
            ...fill,eventType:'settled',brokerExecutionId:'synthetic-pre-binding-settlement',relatedFillId:fillExternalId})
          await q.repository.put(q.client,q.principal.principalId,account,'settled-fill',fillId,{settlementId:'synthetic-pre-binding-settlement'})
          if(entry==='pre-binding-coordinated'){
            q.setClock(new Date(q.service.clock().getTime()+1))
            for(const [key,evidence]of q.sources.evidence)if(evidence.accountId===account){
              const refreshed=structuredClone(evidence)
              refreshed.asOf=q.service.clock().toISOString()
              refreshed.quotes=refreshed.quotes.map(quote=>({...quote,observedAt:refreshed.asOf,publishedAt:refreshed.asOf}))
              refreshed.sourceSha256=hash({syntheticFreshObservation:refreshed.asOf,evidence:refreshed})
              q.sources.evidence.set(key,refreshed)
            }
          }
        }
        if(entry==='calendars'){
          const original=structuredClone(q.sources.calendars.get('CN')!)
          q.sources.calendars.set('CN',{...original,validUntil:'2026-11-23T00:00:00Z',tradingIntervals:[
            {sessionId:'synthetic-completed-1',opensAt:'2026-11-20T01:30:00Z',closesAt:'2026-11-20T07:00:00Z'},
            {sessionId:'synthetic-completed-2',opensAt:'2026-11-21T01:30:00Z',closesAt:'2026-11-21T07:00:00Z'},
            ...original.tradingIntervals]})
        }
        if(entry==='multi')for(const [key,evidence]of q.sources.evidence)if(evidence.accountId===account){
          const amended=structuredClone(evidence)
          amended.engineOutput.legs=amended.engineOutput.legs.map(leg=>({...leg,quantity:'5',amount:'30'}))
          amended.sourceSha256=hash(amended.engineOutput);q.sources.evidence.set(key,amended)
        }
        if(entry==='lookthrough-large')for(const [key,evidence]of q.sources.evidence)if(evidence.accountId===account){
          const amended=structuredClone(evidence)
          amended.engineOutput.legs=amended.engineOutput.legs.map(leg=>({...leg,quantity:'14',amount:'84'}))
          amended.sourceSha256=hash(amended.engineOutput);q.sources.evidence.set(key,amended)
        }
        const seeded=await acceptSyntheticInstance(q,account,'buy',false)
        const selectedPolicy={...structuredClone(policy),runFundingBindings:[{bindingId:'acceptance-A',instanceId:seeded.instance.instanceId,
          runId:seeded.run.id,runSha256:hash(seeded.run),batchLocalId:'A'}]}
        const ruleBase={calendarId:null,calendarSha256:null,timezone:'Asia/Shanghai',minimumCommonTradingDays:null,
          minimumCalendarDays:null,batchCap:null,monthCap:null,instrumentCap:null,dailyCap:null,...seedSource}
        if(entry.startsWith('rules'))selectedPolicy.rules=[{...ruleBase,ruleId:'monthly-M',monthCap:'100'},
          {...ruleBase,ruleId:'daily-D',dailyCap:'200'}]
        if(entry==='calendars'){
          const calendar=q.sources.calendars.get('CN')!
          selectedPolicy.rules=[{...ruleBase,ruleId:'common-market-days',calendarId:'CN',calendarSha256:calendar.sourceSha256,
            minimumCommonTradingDays:2}]
        }
        const transitionState=await q.repository.read(q.principal.principalId,account)
        const draft=await seeded.command('previewTransitionPolicy',{expectedModeVersion:transitionState.transitionManagement?.modeVersion??0,
          expectedTransitionPolicyVersion:transitionState.transitionManagement?.transitionPolicyVersion??0,policy:selectedPolicy})
        const confirmed=await seeded.command('confirmTransitionPolicy',{draftId:draft.draft.id},true)
        const before=await q.repository.read(q.principal.principalId,account)
        let extraSelections:Array<Record<string,unknown>>=[],secondRun:any
        const previewQualified=()=>seeded.command('previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:0,
          policyId:confirmed.policy.id,policyVersion:confirmed.policy.version,supersedesPlanId:null,
          selection:[{kind:'qualified_run',stepId:'qualified-step',dependsOnStepIds:[],instanceId:seeded.instance.instanceId,
            runId:seeded.run.id,runSha256:hash(seeded.run),bindingId:'acceptance-A',
            fundingBatchRef:confirmed.policy.fundingBatches.find((row:any)=>row.batchLocalId==='A').batchRef},...extraSelections]})
        const reject=async()=>{
          if(entry==='pre-binding-coordinated'){
            const state=await q.repository.read(q.principal.principalId,account)
            const preview=await seeded.command('previewCoordinatedPlan',{expectedRoleVersion:state.roleVersion??0,
              reason:'synthetic no funded capacity yet',runRefs:[{instanceId:seeded.instance.instanceId,runId:seeded.run.id}],legacyPlanRefs:[]})
            assert(preview.coordination.blockers.some((code:string)=>/^TRANSITION_BATCH_/.test(code)),JSON.stringify(preview.coordination.blockers))
            await assert.rejects(seeded.command('confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,
              reason:'synthetic no funded capacity yet'},true),/TRANSITION_BATCH_(SETTLEMENT_REQUIRED|CAPACITY_EXCEEDED)/)
          }else await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),
            /TRANSITION_BATCH_(SETTLEMENT_REQUIRED|CAPACITY_EXCEEDED)/)
          if(entry!=='original'&&entry!=='pre-binding-coordinated'){
            const preview=await previewQualified()
            assert.equal(preview.steps[0].readiness,'blocked')
            assert(preview.steps[0].blockers.some((code:string)=>/^TRANSITION_BATCH_/.test(code)))
          }
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,entry.startsWith('pre-binding-')?1:0)
          assert.equal(await q.repository.entity(q.principal.principalId,account,'plan',seeded.run.id),null)
          assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'run',seeded.run.id),seeded.run)
        }
        await reject()
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        const makeCovered=async(batchRef:FundingBatchRef,policyId=confirmed.policy.id)=>{
          const input=fundingProjectionFixture(),obligation=input.obligations[0]
          obligation.id='preconfirmed-funding';obligation.releaseLegId='preconfirmed-leg';obligation.planId='preconfirmed-transition-plan'
          obligation.accountId=account;obligation.holdingId='holding-1';obligation.assetId='asset-1'
          obligation.policyId=policyId;obligation.ruleId='release-rule';obligation.fundingBatchRef=batchRef
          const at='2026-11-22T10:00:00Z'
          obligation.events=obligation.events.map(event=>({...event,obligationId:obligation.id,legId:obligation.releaseLegId,
            occurredAt:at,recordedAt:at,source:{...seedSource,asOf:at}}))
          const fill=obligation.events.find(row=>row.eventType==='fill')!
          obligation.includedFillIds=[transitionFillKey(fill)];obligation.settledFillIds=[transitionFillKey(fill)]
          const ctx=await q.repository.read(q.principal.principalId,account)
          const row=input.context.transitionFactCoverage!.rows[0]
          if(row.kind!=='included_settlement')throw Error('SYNTHETIC_SETTLEMENT_ROW_REQUIRED')
          ctx.transitionFactCoverage={snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,cashProof:null,
            rows:[{...row,obligationId:obligation.id,legId:obligation.releaseLegId,snapshotId:ctx.snapshot!.snapshotId,
              source:{...seedSource,asOf:at}}]}
          ctx.transitionSettlementContinuations=[]
          syntheticAvailableOrigin(ctx,ctx.transitionFactCoverage.rows[0] as Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,at)
          // A preconfirmed synthetic history fixture, not real reconciliation evidence.
          await q.client.$transaction(async tx=>{
            await q.repository.put(tx,q.principal.principalId,account,'transition-obligation',obligation.id,obligation)
            await tx.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
              JSON.stringify(ctx),q.principal.principalId,account)
          })
        }
        const a=confirmed.policy.fundingBatches.find((row:any)=>row.batchLocalId==='A').batchRef
        const b=confirmed.policy.fundingBatches.find((row:any)=>row.batchLocalId==='B').batchRef
        await makeCovered(b);await reject()
        await makeCovered(a)
        if(entry==='lookthrough-small'||entry==='lookthrough-large'){
          const original=await q.repository.entity<TransitionObligation>(q.principal.principalId,account,'transition-obligation','preconfirmed-funding')
          assert(original)
          const extra=structuredClone(original);extra.id='later-lookthrough-part';extra.releaseLegId='later-lookthrough-leg'
          extra.events=extra.events.map(event=>({...event,obligationId:extra.id,legId:extra.releaseLegId,eventId:'later-'+event.eventId,
            brokerOrderId:'later-order',occurredAt:'2026-11-22T10:30:00Z',recordedAt:'2026-11-22T10:30:00Z',
            source:{...seedSource,rowId:'later-'+event.eventType,sourceSha256:hash('later-'+event.eventType),asOf:'2026-11-22T10:30:00Z'}}))
          const fill=extra.events.find(row=>row.eventType==='fill')!,settlement=extra.events.find(row=>row.eventType==='settled')!
          assert.equal(fill.eventType,'fill');assert.equal(settlement.eventType,'settled')
          fill.brokerExecutionId='later-fill';fill.gross='20';fill.fee='0';fill.net='20'
          settlement.settlementId='later-settlement'
          settlement.parts=settlement.parts.map(part=>({...part,settlementPartId:'later-part',fillId:'later-fill',gross:'20',fee:'0',net:'20'}))
          extra.includedFillIds=[transitionFillKey(fill)];extra.settledFillIds=[transitionFillKey(fill)]
          await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',extra.id,extra)
          const ctx=await q.repository.read(q.principal.principalId,account)
          ctx.transitionFactCoverage!.rows.push({kind:'included_settlement',obligationId:extra.id,legId:extra.releaseLegId,
            expectedVersion:extra.version,snapshotId:ctx.snapshot!.snapshotId,eventId:settlement.eventId,
            settlementId:settlement.settlementId,parts:settlement.parts,cashLocation:'available',source:settlement.source})
          syntheticAvailableOrigin(ctx,ctx.transitionFactCoverage!.rows.at(-1) as Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,settlement.occurredAt)
          await q.client.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
            JSON.stringify(ctx),q.principal.principalId,account)
          const valuation=structuredClone(ctx.valuation!)
          const early={...valuation,rows:valuation.rows.map(row=>({...row,observedAt:'2026-11-22T10:15:00Z',publishedAt:'2026-11-22T10:16:00Z'}))}
          const draft=await seeded.command('previewValuation',early)
          await seeded.command('confirmValuation',{draftId:draft.draft.id},true)
          const projection=await previewQualified()
          if(entry==='lookthrough-large'){
            assert(projection.steps[0].blockers.includes('TRANSITION_LOOKTHROUGH_REQUIRED'))
            await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_LOOKTHROUGH_REQUIRED/)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
            const restored=await seeded.command('previewValuation',valuation)
            await seeded.command('confirmValuation',{draftId:restored.draft.id},true)
          }else assert.equal(projection.steps[0].readiness,'ready',JSON.stringify(projection.steps[0]))
          await seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true)
          const reservation=await q.repository.entity<any>(q.principal.principalId,account,'reservation',seeded.run.id)
          assert.equal(reservation.remainingCash,entry==='lookthrough-large'?'84':'60')
          return
        }
        if(entry==='calendars'){
          const cn=q.sources.calendars.get('CN')!,hk={...structuredClone(cn),market:'HK',sourceRef:'synthetic-hk-calendar',
            sourceSha256:hash('synthetic-hk-calendar'),tradingIntervals:cn.tradingIntervals.slice(1)}
          q.sources.instruments.set('synthetic-hk-asset',{...q.sources.instruments.get('asset-1')!,instrumentId:'synthetic-hk-asset',market:'HK'})
          const prior=await q.repository.entity<TransitionObligation>(q.principal.principalId,account,'transition-obligation','preconfirmed-funding')
          assert(prior)
          const moveSource=async(market:string)=>{
            const next=structuredClone(prior);next.market=market;next.assetId=market==='HK'?'synthetic-hk-asset':'asset-1'
            next.events=next.events.map(event=>({...event,market,occurredAt:'2026-11-19T07:00:00Z',recordedAt:'2026-11-19T07:00:00Z'}))
            const fill=next.events.find(row=>row.eventType==='fill')!
            next.includedFillIds=[transitionFillKey(fill)];next.settledFillIds=[transitionFillKey(fill)]
            await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',next.id,next)
            const ctx=await q.repository.read(q.principal.principalId,account)
            ctx.transitionSettlementContinuations!.forEach(origin=>{if(origin.row.obligationId===next.id)origin.availableAt='2026-11-19T07:00:00Z'})
            await q.client.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
              JSON.stringify(ctx),q.principal.principalId,account)
          }
          await moveSource('HK');q.sources.calendars.set('HK',hk)
          await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_COOLDOWN_PENDING/)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          hk.validUntil=q.service.clock().toISOString()
          await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_COMMON_CALENDAR_REQUIRED/)
          hk.validUntil=cn.validUntil;hk.tradingIntervals=structuredClone(cn.tradingIntervals)
          const preview=await previewQualified()
          assert.equal(preview.steps[0].readiness,'ready',JSON.stringify(preview.steps[0]))
          // A separate unknown-calendar historical part cannot veto the mature CN part.
          await moveSource('CN');q.sources.calendars.delete('HK')
          const extra=structuredClone(prior);extra.id='extra-hk-settlement';extra.market='HK';extra.assetId='synthetic-hk-asset'
          extra.events=extra.events.map(event=>({...event,obligationId:extra.id,eventId:'extra-'+event.eventId,market:'HK',
            occurredAt:'2026-11-19T07:00:00Z',recordedAt:'2026-11-19T07:00:00Z'}))
          const fill=extra.events.find(row=>row.eventType==='fill')!,settlement=extra.events.find(row=>row.eventType==='settled')!
          assert.equal(fill.eventType,'fill');assert.equal(settlement.eventType,'settled')
          fill.gross='20';fill.fee='0';fill.net='20'
          settlement.parts=settlement.parts.map(part=>({...part,gross:'20',fee:'0',net:'20'}))
          extra.includedFillIds=[transitionFillKey(fill)];extra.settledFillIds=[transitionFillKey(fill)]
          await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',extra.id,extra)
          const ctx=await q.repository.read(q.principal.principalId,account)
          ctx.transitionFactCoverage!.rows.push({kind:'included_settlement',obligationId:extra.id,legId:extra.releaseLegId,
            expectedVersion:extra.version,snapshotId:ctx.snapshot!.snapshotId,eventId:settlement.eventId,
            settlementId:settlement.settlementId,parts:settlement.parts,cashLocation:'available',source:seedSource})
          syntheticAvailableOrigin(ctx,ctx.transitionFactCoverage!.rows.at(-1) as Extract<NonNullable<AccountContext['transitionFactCoverage']>['rows'][number],{kind:'included_settlement'}>,settlement.occurredAt)
          await q.client.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
            JSON.stringify(ctx),q.principal.principalId,account)
          const ready=await previewQualified()
          assert.equal(ready.steps[0].readiness,'ready',JSON.stringify(ready.steps[0]))
          await seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,1)
          return
        }
        if(entry==='nonzero-history'){
          const leg=seeded.run.advice.legs[0]
          await q.repository.put(q.client,q.principal.principalId,account,'reservation','old-unknown-funded',{
            id:'old-unknown-funded',runId:'old-unknown-run',instanceId:seeded.instance.instanceId,boundPolicy:seeded.instance.policy,
            status:'released',remainingCash:'0',legs:[leg],submittedLegs:[],filledQuantities:{[leg.id]:'1'},settledQuantities:{},
            cancelledLegs:[],appliedFillIds:['old-unknown-fill'],remainingCashByLeg:{[leg.id]:'0'},createdAt:seedSource.asOf})
          const old=await q.repository.read(q.principal.principalId,account)
          await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_FUNDING_HISTORY_REQUIRED/)
          const preview=await previewQualified()
          assert(preview.steps[0].blockers.includes('TRANSITION_FUNDING_HISTORY_REQUIRED'))
          assert.deepEqual(await q.repository.read(q.principal.principalId,account),old)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,1)
          return
        }
        if(entry==='pre-binding-independent'){
          const preview=await previewQualified()
          assert.equal(preview.steps[0].readiness,'ready',JSON.stringify(preview.steps[0]))
          await seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,2)
          return
        }
        if(entry==='pre-binding-coordinated'){
          const historical=(await q.repository.entities<any>(q.principal.principalId,account,'reservation'))[0]
          assert(historical.parentPlanId)
          const parent=await q.repository.entity<any>(q.principal.principalId,account,'coordinated-plan',historical.parentPlanId)
          const oldHash=hash(parent),state=await q.repository.read(q.principal.principalId,account)
          const payload={expectedRoleVersion:state.roleVersion??0,reason:'synthetic new funded coordinated',
            runRefs:[{instanceId:seeded.instance.instanceId,runId:seeded.run.id}],legacyPlanRefs:[]}
          try{
            await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET kind='synthetic-hidden-parent' WHERE principalId=? AND accountId=? AND kind='coordinated-plan' AND entityId=?",
              q.principal.principalId,account,historical.parentPlanId)
            const missing=await seeded.command('previewCoordinatedPlan',payload)
            assert(missing.coordination.blockers.includes('TRANSITION_FUNDING_HISTORY_REQUIRED'))
            assert.deepEqual(await q.repository.read(q.principal.principalId,account),state)
          }finally{
            await q.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET kind='coordinated-plan' WHERE principalId=? AND accountId=? AND kind='synthetic-hidden-parent' AND entityId=?",
              q.principal.principalId,account,historical.parentPlanId)
          }
          const preview=await seeded.command('previewCoordinatedPlan',payload)
          assert.equal(preview.coordination.status,'ready',JSON.stringify(preview.coordination.blockers))
          await seeded.command('confirmCoordinatedPlan',{draftId:preview.draft.id,decision:'accepted',legs:null,reason:payload.reason},true)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,2)
          assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'coordinated-plan',historical.parentPlanId)),oldHash)
          return
        }
        if(entry.startsWith('rules')){
          const firstRoot=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-batch',hash(a))
          const oldLeg={...seeded.run.advice.legs[0],id:'old-funded-leg',quantity:'70',price:'1',amount:'70',fee:'0'}
          const oldRef={schemaVersion:'fams.transition-dependency.v1',kind:'batch',batchRef:a,bindingId:'acceptance-A',
            familyKey:'synthetic-old-family',rootPolicyId:firstRoot.policyRootId,policyId:confirmed.policy.id,
            policyVersion:confirmed.policy.version,rulesDigest:transitionFundingRulesDigest(selectedPolicy.rules),pinDigest:hash('synthetic-old-pin'),
            legAllocations:[{legId:oldLeg.id,instrumentId:oldLeg.instrumentId,amount:'70'}]}
          await q.repository.put(q.client,q.principal.principalId,account,'reservation','historical-funded',{
            id:'historical-funded',runId:'historical-funded-run',instanceId:seeded.instance.instanceId,boundPolicy:seeded.instance.policy,
            status:'settled',remainingCash:'0',legs:[oldLeg],remainingCashByLeg:{[oldLeg.id]:'0'},filledQuantities:{[oldLeg.id]:'70'},
            settledQuantities:{[oldLeg.id]:'70'},cancelledLegs:[],appliedFillIds:[hash(['historical-buy','fill'])],submittedLegs:[],
            createdAt:'2026-11-22T08:00:00Z',transitionDependencyRef:oldRef})
          await q.repository.put(q.client,q.principal.principalId,account,'execution-fact',hash(['historical-buy','fill']),{
            reservationId:'historical-funded',legId:oldLeg.id,brokerExecutionId:'historical-buy',eventType:'fill',instrumentId:oldLeg.instrumentId,
            direction:'buy',quantity:'70',grossAmount:'70',feeAmount:'0',occurredAt:'2026-11-22T09:00:00Z',evidenceRef:'synthetic-historical-buy',
            relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true})
          const state=await q.repository.read(q.principal.principalId,account)
          const nextPolicy={...structuredClone(selectedPolicy),fundingBatches:[{...selectedPolicy.fundingBatches[1],existingBatchRef:null}],
            runFundingBindings:[{...selectedPolicy.runFundingBindings[0],bindingId:'new-policy-B',batchLocalId:'B'}],
            rules:[{...ruleBase,ruleId:entry!=='rules'?'monthly-M2':'monthly-M',monthCap:'100',
              ...(entry==='rules-reissued'?{sourceSha256:hash('same-authority-republished-file')}: {})},
              {...ruleBase,ruleId:entry!=='rules'?'daily-D2':'daily-D',dailyCap:'250',
                ...(entry==='rules-reissued'?{sourceSha256:hash('same-authority-republished-file')}: {})}]}
          const draft=await seeded.command('previewTransitionPolicy',{expectedModeVersion:state.transitionManagement!.modeVersion,
            expectedTransitionPolicyVersion:state.transitionManagement!.transitionPolicyVersion,policy:nextPolicy})
          const changed=await seeded.command('confirmTransitionPolicy',{draftId:draft.draft.id},true)
          const ref=changed.policy.fundingBatches[0].batchRef
          await makeCovered(ref,changed.policy.id)
          const start=async()=>{
            const value=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey,
              transitionFundingRef:{bindingId:'new-policy-B',fundingBatchRef:ref}},false,true)
            for(let index=0;index<100;index++){
              const run=await q.repository.entity<any>(q.principal.principalId,account,'run',value.runId)
              if(run&&!['queued','running'].includes(run.status)){assert.equal(run.status,'succeeded');return run}
              await new Promise(resolve=>setTimeout(resolve,25))
            }
            throw Error('SYNTHETIC_READY_RUN_TIMEOUT')
          }
          const sixty=await start()
          await assert.rejects(seeded.command('decidePlan',{runId:sixty.id,decision:'accepted'},true,true),/TRANSITION_FUNDING_RULE_LIMIT/)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,1)
          for(const [key,evidence]of q.sources.evidence)if(evidence.accountId===account){
            const next=structuredClone(evidence)
            next.engineOutput.legs=next.engineOutput.legs.map(leg=>({...leg,quantity:'5',amount:'30'}))
            next.sourceSha256=hash(next.engineOutput);q.sources.evidence.set(key,next)
          }
          const thirty=await start()
          await seeded.command('decidePlan',{runId:thirty.id,decision:'accepted'},true,true)
          const reservation=await q.repository.entity<any>(q.principal.principalId,account,'reservation',thirty.id)
          assert.deepEqual(reservation.transitionDependencyRef.batchRef,ref)
          assert.equal(reservation.remainingCash,'30')
          return
        }
        if(entry==='original'){
          const ctx=await q.repository.read(q.principal.principalId,account),valuation=structuredClone(ctx.valuation!)
          const stale={...valuation,rows:valuation.rows.map(row=>({...row,observedAt:'2026-11-22T09:30:00Z',publishedAt:'2026-11-22T09:31:00Z'}))}
          const draft=await seeded.command('previewValuation',stale)
          await seeded.command('confirmValuation',{draftId:draft.draft.id},true)
          await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/TRANSITION_LOOKTHROUGH_REQUIRED/)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          const restored=await seeded.command('previewValuation',valuation)
          await seeded.command('confirmValuation',{draftId:restored.draft.id},true)
        }
        if(entry==='role-block'){
          const ctx=await q.repository.read(q.principal.principalId,account)
          const policyRef='synthetic-core-role-policy',policySha256=hash(policyRef)
          q.sources.verifiedArtifacts.set(policyRef,policySha256)
          const draft=await seeded.command('previewRoles',{schemaVersion:'fams.role-allocation.v1',accountId:account,
            sourceSnapshotId:ctx.snapshot!.snapshotId,expectedRoleVersion:ctx.roleVersion??0,reason:'synthetic current core role',
            sourceRef:policyRef,sourceSha256:policySha256,rows:[{roleId:'synthetic-core-role',holdingId:'holding-1',
              expectedHoldingVersion:ctx.snapshot!.holdings[0].version,quantity:'10',role:'core',budgetStrategyKey:'industry_etf_rotation_cn',
              managementState:'managed',managedSliceId:'slice-1',policyRef,policySha256}]})
          await seeded.command('confirmRoles',{draftId:draft.draft.id},true)
          const refreshed=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true)
          for(let index=0;index<100;index++){
            const run=await q.repository.entity<any>(q.principal.principalId,account,'run',refreshed.runId)
            if(run&&!['queued','running'].includes(run.status)){seeded.run=run;break}
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert.equal(seeded.run.id,refreshed.runId);assert.equal(seeded.run.status,'succeeded')
          await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/COORDINATED_PLAN_REQUIRED/)
          const qualified=await previewQualified()
          assert(qualified.steps[0].blockers.includes('COORDINATED_PLAN_REQUIRED'))
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          const current=await q.repository.read(q.principal.principalId,account)
          const oldLeg=seeded.run.advice.legs[0]
          const expired={id:'synthetic-expired-unsubmitted',runId:'synthetic-expired-run',instanceId:seeded.instance.instanceId,
            boundPolicy:seeded.instance.policy,status:'active',remainingCash:oldLeg.amount,legs:[oldLeg],submittedLegs:[],
            filledQuantities:{},settledQuantities:{},cancelledLegs:[],appliedFillIds:[],remainingCashByLeg:{[oldLeg.id]:oldLeg.amount},
            createdAt:'2026-11-22T09:00:00Z',expiresAt:'2026-11-22T10:00:00Z'}
          await q.repository.put(q.client,q.principal.principalId,account,'reservation',expired.id,expired)
          const coordinated=await seeded.command('previewCoordinatedPlan',{expectedRoleVersion:current.roleVersion??0,
            reason:'synthetic role-aware funding',runRefs:[{instanceId:seeded.instance.instanceId,runId:seeded.run.id}],legacyPlanRefs:[]})
          assert.equal(coordinated.coordination.status,'ready',JSON.stringify(coordinated.coordination.blockers))
          assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'reservation',expired.id),expired)
          const submitted={...expired,submittedLegs:[oldLeg.id]}
          await q.repository.put(q.client,q.principal.principalId,account,'reservation',expired.id,submitted)
          const blocked=await seeded.command('previewCoordinatedPlan',{expectedRoleVersion:current.roleVersion??0,
            reason:'synthetic expired external order stays reserved',runRefs:[{instanceId:seeded.instance.instanceId,runId:seeded.run.id}],legacyPlanRefs:[]})
          assert.notEqual(blocked.coordination.status,'ready')
          await assert.rejects(seeded.command('confirmCoordinatedPlan',{draftId:blocked.draft.id,decision:'accepted',legs:null,
            reason:'synthetic external order cannot expire'},true))
          assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'reservation',expired.id),submitted)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'coordinated-plan')).length,0)
          await q.repository.put(q.client,q.principal.principalId,account,'reservation',expired.id,expired)
          const accepted=await seeded.command('confirmCoordinatedPlan',{draftId:coordinated.draft.id,decision:'accepted',legs:null,
            reason:'synthetic coordinated acceptance'},true)
          const child=await q.repository.entity<any>(q.principal.principalId,account,'reservation',accepted.parentPlan.childReservationIds[0])
          const run=await q.repository.entity<any>(q.principal.principalId,account,'run',seeded.run.id)
          assert.deepEqual(child.transitionDependencyRef,run.transitionDependencyRef)
          assert.deepEqual(accepted.parentPlan.transitionDependencyRefs[seeded.run.id],run.transitionDependencyRef)
          assert.equal(child.transitionDependencyRef.legAllocations.length,1)
          const maintained=await q.repository.entity<any>(q.principal.principalId,account,'reservation',expired.id)
          assert.equal(maintained.status,'released');assert.equal(maintained.remainingCash,'0')
          return
        }
        if(entry==='zero-history')await q.repository.put(q.client,q.principal.principalId,account,'reservation','zero-old-reservation',{
          id:'zero-old-reservation',runId:'zero-old-run',instanceId:seeded.instance.instanceId,boundPolicy:seeded.instance.policy,
          status:'released',remainingCash:'0',legs:seeded.run.advice.legs,submittedLegs:[],filledQuantities:{},settledQuantities:{},
          cancelledLegs:[],appliedFillIds:[],remainingCashByLeg:{[seeded.run.advice.legs[0].id]:'0'},
          createdAt:'2026-11-22T09:00:00Z',expiresAt:'2026-11-22T10:00:00Z',releasedReason:'expired_unsubmitted'})
        if(entry==='subset'||entry==='multi'){
          const started=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true)
          for(let index=0;index<100;index++){
            secondRun=await q.repository.entity<any>(q.principal.principalId,account,'run',started.runId)
            if(secondRun&&!['queued','running'].includes(secondRun.status))break
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert.equal(secondRun.status,'succeeded')
          extraSelections=[{kind:'qualified_run',stepId:'qualified-second',dependsOnStepIds:[],instanceId:seeded.instance.instanceId,
            runId:secondRun.id,runSha256:hash(secondRun),bindingId:'acceptance-A',fundingBatchRef:a}]
          if(entry==='multi'){
            const ctx=await q.repository.read(q.principal.principalId,account)
            const ambiguous=await seeded.command('previewCoordinatedPlan',{expectedRoleVersion:ctx.roleVersion??0,reason:'synthetic ambiguous same-leg sources',
              runRefs:[{instanceId:seeded.instance.instanceId,runId:seeded.run.id},{instanceId:seeded.instance.instanceId,runId:secondRun.id}],legacyPlanRefs:[]})
            assert(ambiguous.coordination.blockers.includes('PLAN_SOURCE_IDENTITY_AMBIGUOUS'))
            assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
            const base=q.service.clock().getTime();let ticks=0
            ;(q.service as any).clock=()=>new Date(base+ticks++)
          }
          if(entry==='subset'){
            const preview=await previewQualified()
            assert(preview.steps.every((step:any)=>step.readiness==='ready'))
            const beforeGroup=await q.repository.read(q.principal.principalId,account)
            await assert.rejects(seeded.command('decideTransitionPlan',{draftId:preview.draft.id,decision:'accept_subset',
              selectedStepIds:['qualified-step','qualified-second'],withdrawals:[],reason:'synthetic over-capacity group'},true),
              /TRANSITION_BATCH_CAPACITY_EXCEEDED/)
            assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeGroup)
            assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
          }
        }
        const current=await q.repository.read(q.principal.principalId,account)
        let payload:unknown={runId:seeded.run.id,decision:'accepted'},action='decidePlan'
        if(entry!=='original'){
          const beforePreview=await q.repository.read(q.principal.principalId,account)
          const preview=await previewQualified()
          assert.equal(preview.steps[0].readiness,'ready',JSON.stringify(preview.steps[0]))
          assert.equal(preview.steps[0].transitionDependencyRef.bindingId,'acceptance-A')
          assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforePreview)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,entry==='zero-history'?1:0)
          payload={draftId:preview.draft.id,decision:'accept_subset',selectedStepIds:entry==='multi'
            ?['qualified-step','qualified-second']:['qualified-step'],withdrawals:[],reason:'synthetic full run'}
          action='decideTransitionPlan'
        }
        const command={schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,expectedSliceVersion:current.sliceVersion,
          ...(entry==='original'?{instanceId:seeded.instance.instanceId,expectedInstancePolicyVersion:seeded.instance.policyVersion}:{}),
          confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}}
        const rows=await q.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',q.principal.principalId)
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(q.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(q.client.$executeRawUnsafe as any)(...args),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work({
            $queryRawUnsafe:<U=unknown>(sql:string,...args:any[])=>tx.$queryRawUnsafe<U>(sql,...args),
            $executeRawUnsafe:(sql:string,...args:any[])=>{
              if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_FUNDING_FINAL_AUDIT_FAILURE')
              return tx.$executeRawUnsafe(sql,...args)
            }}))}
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),q.service.clock,q.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(q.principal,command),/SYNTHETIC_FUNDING_FINAL_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),current)
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',q.principal.principalId),rows)
        const result:any=await q.service.mutate(q.principal,command)
        assert.deepEqual(await q.service.mutate(q.principal,command),result)
        const reservation=await q.repository.entity<any>(q.principal.principalId,account,'reservation',seeded.run.id)
        const originalPlan=await q.repository.entity<any>(q.principal.principalId,account,'plan',seeded.run.id)
        assert.equal(originalPlan.transitionDependencyRef.bindingId,'acceptance-A')
        assert.deepEqual(reservation.transitionDependencyRef.batchRef,a)
        assert.equal(reservation.transitionDependencyRef.rulesDigest,transitionFundingRulesDigest([]))
        const acceptedRun=await q.repository.entity<any>(q.principal.principalId,account,'run',seeded.run.id)
        assert.deepEqual(acceptedRun.transitionDependencyRef,reservation.transitionDependencyRef)
        if(entry!=='original'){
          assert.equal(result.plan.steps[0].transitionDependencyRef.bindingId,'acceptance-A')
          assert.equal((await q.repository.read(q.principal.principalId,account)).transitionManagement?.planHeadVersion,1)
          assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-decision')).length,1)
          if(entry==='multi'){
            const second=await q.repository.entity<any>(q.principal.principalId,account,'run',secondRun.id)
            const secondReservation=await q.repository.entity<any>(q.principal.principalId,account,'reservation',secondRun.id)
            const step=result.plan.steps.find((row:any)=>row.stepId==='qualified-second')
            assert.deepEqual(step.transitionDependencyRef,second.transitionDependencyRef)
            assert.deepEqual(step.transitionDependencyRef,secondReservation.transitionDependencyRef)
            assert.notEqual(step.transitionDependencyRef.pinDigest,step.previewTransitionDependencyRef.pinDigest)
          }
        }
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,before.snapshot)
        await assert.rejects(seeded.command('decidePlan',{runId:seeded.run.id,decision:'accepted'},true,true),/PLAN_ALREADY_DECIDED/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,
          entry==='multi'||entry==='zero-history'?2:1)
      }finally{await q.close()}
    })
    await asyncCheck('SB-09-run-batch-provenance-survives-refresh-and-does-not-pick-an-ambiguous-batch',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-run-funding','10',undefined,true)
      try{
        const seeded=await acceptSyntheticInstance(q,account,'buy',false)
        const policyInput={...structuredClone(policy),runFundingBindings:[{bindingId:'binding-A',instanceId:seeded.instance.instanceId,
          runId:seeded.run.id,runSha256:hash(seeded.run),batchLocalId:'A'}]}
        const preview=await seeded.command('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:policyInput})
        const confirmation=await seeded.command('confirmTransitionPolicy',{draftId:preview.draft.id},true)
        const bindings=await q.repository.entities<any>(q.principal.principalId,account,'transition-funding-binding')
        const binding=bindings.find(row=>row.id==='binding-A')!
        const first=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true)
        const read=await q.service.getRunV2(q.principal,account,seeded.instance.instanceId,first.runId) as any
        assert.equal(read.run.fundingProvenance.bindingId,binding.id)
        assert.equal(read.run.fundingProvenance.familyKey,binding.familyKey)
        assert.equal(read.run.fundingProvenance.predecessorRunId,seeded.run.id)
        assert.deepEqual(read.run.fundingProvenance.batchRef,binding.batchRef)
        assert.equal(hash(await q.repository.entity(q.principal.principalId,account,'run',seeded.run.id)),hash(seeded.run))
        await asyncCheck('SB-09-A-successor-cannot-become-B-seed',async()=>{
          let successor:any
          for(let i=0;i<100;i++){
            successor=await q.repository.entity(q.principal.principalId,account,'run',first.runId)
            if(!['queued','running'].includes(successor.status))break
            await new Promise(resolve=>setTimeout(resolve,25))
          }
          assert(!['queued','running'].includes(successor.status))
          const current=await q.repository.read(q.principal.principalId,account)
          const wrong={...policyInput,fundingBatches:policyInput.fundingBatches.map(batch=>({...batch,
            existingBatchRef:confirmation.policy.fundingBatches.find((row:any)=>row.batchLocalId===batch.batchLocalId).batchRef})),
            runFundingBindings:[{...policyInput.runFundingBindings[0],bindingId:'wrong-B',batchLocalId:'B',runId:successor.id,runSha256:hash(successor)}]}
          const before=await q.repository.entities(q.principal.principalId,account,'transition-funding-binding')
          await assert.rejects(seeded.command('previewTransitionPolicy',{expectedModeVersion:current.transitionManagement!.modeVersion,
            expectedTransitionPolicyVersion:current.transitionManagement!.transitionPolicyVersion,policy:wrong}),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
          assert.deepEqual(await q.repository.entities(q.principal.principalId,account,'transition-funding-binding'),before)
        })
        const old=await q.repository.read(q.principal.principalId,account),next=structuredClone(old.snapshot!)
        next.snapshotId='funding-S1';next.sourceSetSha256=hash(next.snapshotId)
        const facts=await seeded.command('previewFacts',{snapshot:next,reconciliation:{rows:[]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-funding-S1'}})
        await seeded.command('confirmFacts',{draftId:facts.draft.id},true)
        const refreshed=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey,
          transitionFundingRef:{bindingId:binding.id,fundingBatchRef:binding.batchRef}},false,true)
        assert.equal(refreshed.run.fundingProvenance.predecessorRunId,first.runId)
        assert.equal(refreshed.run.fundingProvenance.familyKey,binding.familyKey)
        assert.deepEqual(refreshed.run.fundingProvenance.batchRef,binding.batchRef)
        assert.equal(refreshed.run.sourceSnapshotId,next.snapshotId)
        assert.notEqual(refreshed.run.sourceSnapshotHash,read.run.sourceSnapshotHash)
        assert.equal((await q.service.getRunV2(q.principal,account,seeded.instance.instanceId,first.runId)).stale,true)
        const state=await q.repository.read(q.principal.principalId,account)
        const nextPolicy={...policyInput,fundingBatches:policyInput.fundingBatches.map(batch=>({...batch,
          existingBatchRef:confirmation.policy.fundingBatches.find((row:any)=>row.batchLocalId===batch.batchLocalId).batchRef})),
          runFundingBindings:[{...policyInput.runFundingBindings[0],bindingId:'binding-B',batchLocalId:'B'}]}
        const amended=await seeded.command('previewTransitionPolicy',{expectedModeVersion:state.transitionManagement!.modeVersion,
          expectedTransitionPolicyVersion:state.transitionManagement!.transitionPolicyVersion,policy:nextPolicy})
        await seeded.command('confirmTransitionPolicy',{draftId:amended.draft.id},true)
        const runCount=(await q.repository.entities(q.principal.principalId,account,'run')).length
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey,transitionFundingRef:{bindingId:binding.id,
          fundingBatchRef:{...binding.batchRef,fundingBatchId:'forged'}}},false,true),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey,predecessorRunId:seeded.run.id},false,true))
        assert.equal((await q.repository.entities(q.principal.principalId,account,'run')).length,runCount)
        const other=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-binding','binding-B')
        const selected=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey,
          transitionFundingRef:{bindingId:other.id,fundingBatchRef:other.batchRef}},false,true)
        assert.deepEqual(selected.run.fundingProvenance.batchRef,other.batchRef)
        assert.notEqual(selected.run.fundingProvenance.familyKey,binding.familyKey)
        assert.equal(selected.run.fundingProvenance.predecessorRunId,seeded.run.id)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
      }finally{await q.close()}
    })
    await asyncCheck('SB-09-rejected-seed-keeps-first-S1-successor-and-pins-cannot-change',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-rejected-seed','10',undefined,true)
      try{
        const seeded=await acceptSyntheticInstance(q,account,'buy',false)
        const selectedPolicy={...structuredClone(policy),runFundingBindings:[{bindingId:'rejected-seed-A',instanceId:seeded.instance.instanceId,
          runId:seeded.run.id,runSha256:hash(seeded.run),batchLocalId:'A'}]}
        const preview=await seeded.command('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:selectedPolicy})
        await seeded.command('confirmTransitionPolicy',{draftId:preview.draft.id},true)
        const binding=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-binding','rejected-seed-A')
        assert.equal(binding.seedIdentitySha256,transitionFundingSeedIdentity(q.principal.principalId,account,seeded.run))
        assertTransitionFundingSeedIdentity(q.principal.principalId,account,seeded.run,{...binding,seedIdentitySha256:undefined})
        await seeded.command('decidePlan',{runId:seeded.run.id,decision:'rejected'},true,true)
        const rejected=await q.repository.entity<any>(q.principal.principalId,account,'run',seeded.run.id)
        assert.equal(rejected.decisionStatus,'rejected');assert.notEqual(hash(rejected),binding.seedRunSha256)
        assert.equal(transitionFundingSeedIdentity(q.principal.principalId,account,rejected),binding.seedIdentitySha256)
        assert.throws(()=>assertTransitionFundingSeedIdentity(q.principal.principalId,account,rejected,
          {...binding,seedIdentitySha256:undefined}),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        for(const changed of [{...rejected,sourceSnapshotHash:hash('replaced-seed-pin')},
          {...rejected,boundPolicy:{...rejected.boundPolicy,policyHash:hash('replaced-seed-policy')}},
          {...rejected,contextHash:hash('replaced-context')}])
          assert.throws(()=>assertTransitionFundingSeedIdentity(q.principal.principalId,account,changed,binding),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        assert.throws(()=>assertTransitionFundingSeedIdentity(q.principal.principalId,'foreign-account',rejected,binding),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        const current=await q.repository.read(q.principal.principalId,account),next=structuredClone(current.snapshot!)
        next.snapshotId='rejected-seed-S1';next.sourceSetSha256=hash(next.snapshotId)
        const facts=await seeded.command('previewFacts',{snapshot:next,reconciliation:{rows:[]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-rejected-seed-S1'}})
        await seeded.command('confirmFacts',{draftId:facts.draft.id},true)
        const count=(await q.repository.entities(q.principal.principalId,account,'run')).length
        await q.client.$transaction(tx=>q.repository.put(tx,q.principal.principalId,account,'run',rejected.id,
          {...rejected,sourceSnapshotHash:hash('tampered-seed-S0')}))
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'run')).length,count)
        await q.client.$transaction(tx=>q.repository.put(tx,q.principal.principalId,account,'run',rejected.id,rejected))
        const successor=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true)
        assert.equal(successor.run.fundingProvenance.predecessorRunId,rejected.id)
        assert.equal(successor.run.fundingProvenance.familyKey,binding.familyKey)
        assert.equal(successor.run.sourceSnapshotId,next.snapshotId)
        assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'run',rejected.id),rejected)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'reservation')).length,0)
      }finally{await q.close()}
    })
    await asyncCheck('SB-09-verified-output-refresh-keeps-pinned-release-family',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const q=await makeCandidateFixture('transition-normal-shaped-release','10',undefined,true)
      try{
        const seeded=await acceptSyntheticInstance(q,account,'buy',false)
        const s0=await q.repository.read(q.principal.principalId,account)
        const s0hash=hash(s0.snapshot),sliceHash=seeded.run.sourceSliceHash
        const entries=new Map<string,any>()
        const verified=(snapshotHash:string,output:string)=>({scope:{principalId:q.principal.principalId,accountId:account,
          instanceId:seeded.instance.instanceId,basketId:seeded.instance.basketId,strategyKey:seeded.instance.strategyKey,
          releaseId:seeded.instance.policy.releaseId,policyHash:seeded.instance.policy.policyHash,
          ruleSha256:seeded.instance.policy.constraints.ruleSha256,registrySha256:seeded.instance.policy.constraints.registrySha256,
          snapshotHash,assignmentHash:sliceHash},engineHash:hash(output),releaseArtifactSha256:hash('pinned-release-contract'),
          engineProducerRef:'trusted-producer-v1'})
        const v0=verified(s0hash,'output-S0'),v1=verified(hash('later-cut'),'output-S1')
        entries.set('newer-first',v1);entries.set('seed-second',v0)
        ;(q.sources as any).verifiedPlanning=entries
        const selectedPolicy={...structuredClone(policy),runFundingBindings:[{bindingId:'verified-A',instanceId:seeded.instance.instanceId,
          runId:seeded.run.id,runSha256:hash(seeded.run),batchLocalId:'A'}]}
        const preview=await seeded.command('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy:selectedPolicy})
        await seeded.command('confirmTransitionPolicy',{draftId:preview.draft.id},true)
        const binding=await q.repository.entity<any>(q.principal.principalId,account,'transition-funding-binding','verified-A')
        assert.equal(binding.releaseArtifactSha256,v0.releaseArtifactSha256)
        assert.notEqual(binding.releaseArtifactSha256,v1.engineHash)
        entries.clear()
        const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
        const {instanceView}=await import('../../src/platform/account-context/instances.js')
        const current=await q.repository.read(q.principal.principalId,account),next=structuredClone(current.snapshot!)
        next.snapshotId='verified-family-S1';next.sourceSetSha256=hash(next.snapshotId)
        const facts=await seeded.command('previewFacts',{snapshot:next,reconciliation:{rows:[]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-verified-S1'}})
        await seeded.command('confirmFacts',{draftId:facts.draft.id},true)
        const now=await q.repository.read(q.principal.principalId,account),view=instanceView(now,seeded.instance)
        const updated={...verified(hash(view.snapshot),'different-output-S1'),scope:{...v0.scope,
          snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment)}}
        entries.set(planningEvidenceKey(view),updated)
        const started=await seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true)
        assert.equal(started.run.fundingProvenance.familyKey,binding.familyKey)
        assert.equal(started.run.sourceSnapshotId,next.snapshotId)
        const count=(await q.repository.entities(q.principal.principalId,account,'run')).length
        updated.engineProducerRef='different-producer'
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        updated.engineProducerRef=v0.engineProducerRef;updated.releaseArtifactSha256=hash('changed-release-contract')
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
        delete (updated as any).releaseArtifactSha256
        await assert.rejects(seeded.command('startRun',{strategyKey:seeded.instance.strategyKey},false,true),/FUNDING_BINDING_SOURCE_REQUIRED/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'run')).length,count)
      }finally{await q.close()}
    })
    await asyncCheck('SB-01-transaction-read-default-no-materialization',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),rows=await count()
      const value=await f.service.getTransition(f.principal,account)
      assert.equal(value.mode,'transition');assert.equal(value.source,'default_not_persisted')
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before);assert.deepEqual(await count(),rows)
    })
    await asyncCheck('SB-07-financial-get-uses-one-read-transaction-not-host-queries',async()=>{
      let transactions=0,queries=0
      const guarded:TransactionClient={
        $queryRawUnsafe:async()=>{throw Error('OUTSIDE_READ_SNAPSHOT')},
        $executeRawUnsafe:async()=>{throw Error('READ_ONLY_CONTROL')},
        $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>{transactions++;return f.client.$transaction(tx=>work({
          $queryRawUnsafe:<U=unknown>(query:string,...args:any[])=>{queries++;return tx.$queryRawUnsafe<U>(query,...args)},
          $executeRawUnsafe:async()=>{throw Error('READ_ONLY_CONTROL')},
        }))},
      }
      const repository=new AccountRepository(guarded),reader=new TwoStrategyApplicationService(repository,f.service.clock,f.sources,'synthetic_control')
      try{
        await assert.rejects(repository.read(f.principal.principalId,account),/OUTSIDE_READ_SNAPSHOT/)
        await reader.getTransition(f.principal,account);await reader.getContextV2(f.principal,account)
        assert.equal(transactions,2);assert(queries>4)
      }finally{await reader.close()}
    })
    await asyncCheck('SB-01-policy-preview-inert-batches-not-written',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      const input={expectedModeVersion:0,expectedTransitionPolicyVersion:0,policy}
      firstDraft=await f.service.mutate(f.principal,await request('previewTransitionPolicy',input))
      staleDraft=await f.service.mutate(f.principal,await request('previewTransitionPolicy',input))
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before)
      assert.equal((await count()).filter(row=>row.kind==='transition-funding-batch').length,0)
      assert.equal(firstDraft.after.fundingBatches.length,2)
      assert.notDeepEqual(firstDraft.after.fundingBatches[0].batchRef,firstDraft.after.fundingBatches[1].batchRef)
    })
    await asyncCheck('SB-01-policy-confirm-requires-explicit-confirmation',async()=>{
      const before=await count()
      await assert.rejects(f.service.mutate(f.principal,await request('confirmTransitionPolicy',{draftId:firstDraft.draft.id})),/CONFIRMATION_REQUIRED/)
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-01-policy-confirm-preserves-all-economic-and-strategy-state',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      confirmation=await request('confirmTransitionPolicy',{draftId:firstDraft.draft.id},true)
      firstPolicy=await f.service.mutate(f.principal,confirmation)
      const after=await f.repository.read(f.principal.principalId,account)
      assert.equal(after.transitionManagement?.modeVersion,1);assert.equal(after.transitionManagement?.transitionPolicyVersion,1)
      assert.deepEqual(after.snapshot,before.snapshot);assert.deepEqual(after.policy,before.policy)
      assert.deepEqual(after.assignment,before.assignment);assert.deepEqual(after.instances,before.instances)
      assert.equal((await count()).filter(row=>row.kind==='transition-funding-batch').length,2)
      assert.equal(firstPolicy.policy.fundingBatches.length,2)
    })
    await asyncCheck('SB-01-policy-idempotent-command-does-not-create-second-policy',async()=>{
      const before=await count(),ctx=await f.repository.read(f.principal.principalId,account)
      assert.deepEqual(await f.service.mutate(f.principal,confirmation),firstPolicy)
      assert.deepEqual(await count(),before);assert.deepEqual(await f.repository.read(f.principal.principalId,account),ctx)
    })
    await asyncCheck('SB-01-stale-policy-draft-rejected-with-zero-half-write',async()=>{
      const before=await count()
      await assert.rejects(f.service.mutate(f.principal,await request('confirmTransitionPolicy',{draftId:staleDraft.draft.id},true)),/VERSION_CONFLICT/)
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-09-policy-does-not-accept-client-qualification-or-instance-envelope',async()=>{
      await assert.rejects(f.service.mutate(f.principal,await request('previewTransitionPolicy',{
        expectedModeVersion:1,expectedTransitionPolicyVersion:1,policy:{...policy,formalTradingUnlocked:true}})))
      await assert.rejects(f.service.mutate(f.principal,{...await request('previewTransitionPolicy',{
        expectedModeVersion:1,expectedTransitionPolicyVersion:1,policy}),instanceId:'fake',expectedInstancePolicyVersion:0}))
      await assert.rejects(f.service.mutate({...f.principal,scopes:new Set(['platform:read'])},confirmation),/MCP_SCOPE_REQUIRED/)
    })
    await asyncCheck('SB-01-target-mode-needs-facts-and-completion-proof',async()=>{
      await assert.rejects(f.service.mutate(f.principal,await request('previewTransitionPolicy',{
        expectedModeVersion:1,expectedTransitionPolicyVersion:1,policy:{...policy,mode:'target_operating'}})),/TRANSITION_TARGET_NOT_PROVEN/)
      assert.equal((await f.repository.read(f.principal.principalId,account)).transitionManagement?.mode,'transition')
    })
    await asyncCheck('SB-11-policy-history-and-immutable-batches',async()=>{
      const history=await f.service.getTransitionHistory(f.principal,account,'policy')
      assert.equal(('runs'in history?history.runs:[]).length,1)
      const root=firstDraft.after.fundingBatches[0]
      await assert.rejects(f.repository.command(f.principal.principalId,await request('previewTransitionPolicy',{}) as any,
        tx=>f.repository.put(tx,f.principal.principalId,account,'transition-funding-batch',root.id,{...root,purposeId:'changed'})),/IMMUTABLE_HISTORY_CONFLICT/)
    })
    await asyncCheck('SB-08-policy-final-audit-failure-rolls-back-roots-and-context',async()=>{
      const ctx=await f.repository.read(f.principal.principalId,account)
      const draft:any=await f.service.mutate(f.principal,await request('previewTransitionPolicy',{
        expectedModeVersion:ctx.transitionManagement!.modeVersion,expectedTransitionPolicyVersion:ctx.transitionManagement!.transitionPolicyVersion,policy}))
      const before=await count(),command=await request('confirmTransitionPolicy',{draftId:draft.draft.id},true)
      const wrapped: TransactionClient={
        $queryRawUnsafe:(...args:any[])=>(f.client.$queryRawUnsafe as any)(...args),
        $executeRawUnsafe:(...args:any[])=>(f.client.$executeRawUnsafe as any)(...args),
        $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>f.client.$transaction(tx=>work({$queryRawUnsafe:<U=unknown>(q:string,...args:any[])=>tx.$queryRawUnsafe<U>(q,...args),
          $executeRawUnsafe:(q:string,...args:any[])=>{if(q.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_FINAL_AUDIT_FAILURE');return tx.$executeRawUnsafe(q,...args)}}))}
      const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),f.service.clock,f.sources,'synthetic_control')
      try{await assert.rejects(broken.mutate(f.principal,command),/SYNTHETIC_FINAL_AUDIT_FAILURE/)}finally{await broken.close()}
      assert.deepEqual(await count(),before);assert.deepEqual(await f.repository.read(f.principal.principalId,account),ctx)
    })
    await asyncCheck('SB-12-REST-and-actual-HTTP-SDK-read-same-policy-and-scope',async()=>{
      const token='synthetic-transition-token-0123456789'
      const app=await createPlatformCandidate({application:f.service,grants:new Map([[token,f.principal]])})
      try{
        const base=await app.listen({host:'127.0.0.1',port:0})
        const sdk=await createNormalStdioProxy({base,bearer:token,expectedPrincipalId:f.principal.principalId,
          accounts:[...f.principal.accountIds],write:false})
        const value=await sdk.getTransition(account),direct=await f.service.getTransition(f.principal,account)
        assert.deepEqual(value,direct)
        assert.equal((await sdk.getTransitionWorkspaces()).workspaces.length,3)
        const history=await sdk.getTransitionHistory(account,'policy')
        assert.equal(('runs'in history?history.runs:[]).length,1)
        await assert.rejects(sdk.getTransition('outside-grant'),/ACCOUNT_MISMATCH/)
        await assert.rejects(sdk.mutate(confirmation),/MCP_SCOPE_REQUIRED/)
        const bad=await app.inject({method:'GET',url:'/api/v1/platform-workflow/v2/transition?accountId='+account+'&instanceId=fake',
          headers:{authorization:'Bearer '+token}})
        assert.equal(bad.statusCode,409)
      }finally{await app.close()}
    })
    const currentEvidence=[...f.sources.evidence.values()].find(row=>row.accountId===account)!
    currentEvidence.engineOutput.legs=[1,2].map(quantity=>({...currentEvidence.engineOutput.legs[0],id:'release-'+quantity,
      direction:'sell',quantity:String(quantity),amount:String(quantity*6)}))
    const releaseInput=async(quantity='2',batch:unknown=firstPolicy.policy.fundingBatches[0].batchRef)=>{
      const ctx=await f.repository.read(f.principal.principalId,account)
      return {intent:'propose',expectedPlanHeadVersion:ctx.transitionManagement!.planHeadVersion,
        policyId:firstPolicy.policy.id,policyVersion:firstPolicy.policy.version,supersedesPlanId:ctx.transitionManagement!.planHeadId,
        selection:[{kind:'release',stepId:'release',holdingId:'holding-1',expectedHoldingVersion:1,
          scope:{kind:'unmanaged_residual',quantity},ruleId:'release-rule',quantity,limitPrice:null,
          reasonType:'user_selected_release',...(batch===undefined?{}:{fundingBatchRef:batch})}]}
    }
    const decide=(draft:any,decision='accept_subset',selectedStepIds=['release'],withdrawals:unknown[]=[])=>({
      draftId:draft.draft.id,decision,selectedStepIds,withdrawals,reason:'synthetic-local-choice'})
    await asyncCheck('SB-11-release-preview-reserves-nothing-and-binds-selected-batch',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      planDraft=await f.service.mutate(f.principal,await request('previewTransitionPlan',await releaseInput()))
      assert.equal(planDraft.steps[0].readiness,'ready');assert.deepEqual(planDraft.steps[0].blockers,[])
      assert.deepEqual(planDraft.steps[0].fundingBatchRef,firstPolicy.policy.fundingBatches[0].batchRef)
      assert.equal((await count()).filter(row=>row.kind==='transition-obligation').length,0)
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before)
    })
    await asyncCheck('SB-11-A-B-ambiguous-batch-is-not-first-match',async()=>{
      const payload:any=await releaseInput();delete payload.selection[0].fundingBatchRef
      await assert.rejects(f.service.mutate(f.principal,await request('previewTransitionPlan',payload)),/TRANSITION_FUNDING_SCOPE_UNRESOLVED/)
    })
    await asyncCheck('SB-11-reject-keeps-plan-head-and-economic-state',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      const draft=await f.service.mutate(f.principal,await request('previewTransitionPlan',await releaseInput()))
      await f.service.mutate(f.principal,await request('decideTransitionPlan',decide(draft,'reject',[]),true))
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before)
      await assert.rejects(f.service.mutate(f.principal,await request('decideTransitionPlan',decide(draft),true)),/TRANSITION_DRAFT_ALREADY_DECIDED/)
    })
    await asyncCheck('SB-11-decision-requires-confirmation-no-half-write',async()=>{
      const before=await count()
      await assert.rejects(f.service.mutate(f.principal,await request('decideTransitionPlan',decide(planDraft))),/CONFIRMATION_REQUIRED/)
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-11-release-accept-creates-one-obligation-with-no-financial-posting',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      planCommand=await request('decideTransitionPlan',decide(planDraft),true)
      planResult=await f.service.mutate(f.principal,planCommand)
      const ctx=await f.repository.read(f.principal.principalId,account)
      assert.equal(ctx.transitionManagement!.planHeadVersion,1)
      assert.equal(planResult.plan.obligationIds.length,1)
      assert.deepEqual(ctx.snapshot,before.snapshot);assert.deepEqual(ctx.assignment,before.assignment)
      assert.deepEqual(ctx.instances,before.instances)
      const row=JSON.parse((await count()).find(row=>row.kind==='transition-obligation')!.dataJson)
      assert.equal(row.acceptedQuantity,'2');assert.equal(row.version,1)
      assert(!('instanceId'in row));assert(!('allocationSliceId'in row))
      assert.deepEqual(row.fundingBatchRef,firstPolicy.policy.fundingBatches[0].batchRef)
    })
    await asyncCheck('SB-11-accepted-command-replay-does-not-advance-head',async()=>{
      assert.deepEqual(await f.service.mutate(f.principal,planCommand),planResult)
      assert.equal((await f.repository.read(f.principal.principalId,account)).transitionManagement!.planHeadVersion,1)
      assert.equal((await count()).filter(row=>row.kind==='transition-obligation').length,1)
    })
    await asyncCheck('SB-07-next-plan-cannot-reuse-already-reserved-residual',async()=>{
      const draft:any=await f.service.mutate(f.principal,await request('previewTransitionPlan',await releaseInput()))
      assert.equal(draft.steps[0].readiness,'blocked')
      const before=await count()
      await assert.rejects(f.service.mutate(f.principal,await request('decideTransitionPlan',decide(draft),true)))
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-07-old-ownership-and-fact-wires-cannot-overwrite-transition-obligation',async()=>{
      const {listInstances}=await import('../../src/platform/account-context/instances.js')
      const ctx=await f.repository.read(f.principal.principalId,account),instance=listInstances(ctx,f.principal.principalId,account)[0]
      const allocation={sourceSnapshotId:ctx.snapshot!.snapshotId,reason:'synthetic-attempt-to-steal-residual',
        allocations:ctx.assignment!.allocations.map(row=>({...row,allocatedQuantity:'12',instanceId:instance.instanceId,
          managedEffectiveFrom:ctx.snapshot!.asOf}))}
      await assert.rejects(f.service.mutate(f.principal,await request('previewAssignment',allocation)),/TRANSITION_OBLIGATION_OPEN/)
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),ctx)
      const next=structuredClone(ctx.snapshot!)
      next.snapshotId='synthetic-old-fact-bypass';next.sourceSetSha256=hash('synthetic-old-fact-bypass')
      next.cash.availableAmount='99'
      const draft:any=await f.service.mutate(f.principal,await request('previewFacts',{snapshot:next,reconciliation:{rows:[]},
        coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'}}))
      const rows=await count()
      await assert.rejects(f.service.mutate(f.principal,await request('confirmFacts',{draftId:draft.draft.id},true)),/TRANSITION_RECONCILIATION_REQUIRED/)
      assert.deepEqual(await count(),rows);assert.deepEqual(await f.repository.read(f.principal.principalId,account),ctx)
      await assert.rejects(f.service.mutate(f.principal,await f.request(account,'startRun',{strategyKey:'industry_etf_rotation_cn'})),/V2_REQUIRED_TRANSITION_CONTEXT/)
    })
    await asyncCheck('SB-11-unselected-intent-is-not-implicitly-accepted',async()=>{
      const ctx=await f.repository.read(f.principal.principalId,account)
      const draft:any=await f.service.mutate(f.principal,await request('previewTransitionPlan',{
        intent:'propose',expectedPlanHeadVersion:1,policyId:firstPolicy.policy.id,policyVersion:firstPolicy.policy.version,
        supersedesPlanId:ctx.transitionManagement!.planHeadId,selection:[
          {kind:'funding_intent',stepId:'funding',targetBudgetKey:'industry_etf_rotation_cn',amount:'20',currency:'CNY',dependsOnStepIds:[]},
          {kind:'transfer_intent',stepId:'transfer',targetAccountId:'account-a',targetWorkbench:'alipay',amount:'10',currency:'CNY',dependsOnStepIds:[]}] }))
      const result:any=await f.service.mutate(f.principal,await request('decideTransitionPlan',decide(draft,'accept_subset',['funding']),true))
      assert.deepEqual(result.plan.selectedStepIds,['funding']);assert.deepEqual(result.plan.obligationIds,[])
      assert.deepEqual((await f.repository.read(f.principal.principalId,account)).snapshot,ctx.snapshot)
    })
    await asyncCheck('SB-11-withdrawal-is-dedicated-and-rejects-submitted-quantity',async()=>{
      const row=JSON.parse((await count()).find(row=>row.kind==='transition-obligation')!.dataJson)
      const base={...eventBase,obligationId:row.id,legId:row.releaseLegId,quantity:'1',source:seedSource,
        occurredAt:f.service.clock().toISOString(),recordedAt:f.service.clock().toISOString()}
      await f.repository.command(f.principal.principalId,await request('previewTransitionPlan',{syntheticExternalProgress:true}) as any,async tx=>{
        row.events=[transitionEventSchema.parse({...base,eventType:'submitted',eventId:'submitted-one'})]
        row.version++
        await f.repository.put(tx,f.principal.principalId,account,'transition-obligation',row.id,row)
        return {syntheticExternalProgress:true,obligationId:row.id}
      })
      const ctx=await f.repository.read(f.principal.principalId,account)
      await assert.rejects(f.service.mutate(f.principal,await request('previewTransitionPlan',{
        intent:'withdraw_unsubmitted',expectedPlanHeadVersion:ctx.transitionManagement!.planHeadVersion,
        withdrawals:[{obligationId:row.id,expectedVersion:row.version,quantity:'2'}],reason:'synthetic-withdraw'})),/TRANSITION_WITHDRAWAL_EXCEEDED/)
      const withdrawals=[{obligationId:row.id,expectedVersion:row.version,quantity:'1'}]
      const originalClock=f.service.clock()
      try{
        f.setClock(new Date('2027-01-01T00:00:00Z'))
        const draft=await f.service.mutate(f.principal,await request('previewTransitionPlan',{
          intent:'withdraw_unsubmitted',expectedPlanHeadVersion:ctx.transitionManagement!.planHeadVersion,withdrawals,reason:'synthetic-withdraw'}))
        const result:any=await f.service.mutate(f.principal,await request('decideTransitionPlan',decide(draft,'withdraw_unsubmitted',[],withdrawals),true))
        assert.equal(result.context.transitionManagement.planHeadVersion,ctx.transitionManagement!.planHeadVersion)
        const actual=JSON.parse((await count()).find(item=>item.kind==='transition-obligation')!.dataJson)
        assert.equal(actual.withdrawnQuantity,'1');assert.equal(actual.events[0].quantity,'1')
      }finally{f.setClock(originalClock)}
    })
    let fillEvent:any,reconcilePayload:any,snapshotResult:any
    const currentObligation=async()=>JSON.parse((await count()).find(row=>row.kind==='transition-obligation')!.dataJson)
    const reconciliationInput=async(events:unknown[]=[])=>{
      const ctx=await f.repository.read(f.principal.principalId,account),row=await currentObligation()
      return {expectedObligationVersions:[{obligationId:row.id,expectedVersion:row.version}],snapshot:null,
        coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,
          originalRows:[],transitionRows:[],externalChanges:[]},events,cashProof:null,transferParts:[],transferLinks:[]}
    }
    const reconcile=async(payload:unknown)=>{
      const draft:any=await f.service.mutate(f.principal,await request('previewTransitionReconciliation',payload))
      return f.service.mutate(f.principal,await request('confirmTransitionReconciliation',{draftId:draft.draft.id},true))
    }
    await asyncCheck('SB-08-event-registration-has-zero-financial-posting',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),row=await currentObligation()
      fillEvent=transitionEventSchema.parse({...eventBase,eventId:'actual-fill-one',obligationId:row.id,legId:row.releaseLegId,
        eventType:'fill',brokerExecutionId:'broker-fill-one',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',source:seedSource,
        occurredAt:f.service.clock().toISOString(),recordedAt:f.service.clock().toISOString()})
      const result:any=await reconcile(await reconciliationInput([fillEvent]))
      assert.equal(result.economicEffect,'none')
      const after=await f.repository.read(f.principal.principalId,account)
      assert.deepEqual(after.snapshot,before.snapshot);assert.equal(after.snapshotVersion,before.snapshotVersion)
      const actual=await currentObligation()
      assert.equal(actual.events.filter((row:any)=>row.eventType==='fill').length,1)
      assert.deepEqual(actual.includedFillIds,[])
    })
    await asyncCheck('SB-08-duplicate-economic-fact-keeps-one-fill-and-original-evidence',async()=>{
      const before=await currentObligation(),replay={...fillEvent,eventId:'new-local-event-id',source:{...seedSource,rowId:'another-source-row'}}
      await reconcile(await reconciliationInput([replay]))
      const after=await currentObligation()
      assert.equal(after.events.filter((row:any)=>row.eventType==='fill').length,1)
      assert.equal(after.version,before.version)
      assert.equal((await count()).filter(row=>row.kind==='transition-event-evidence').length,2)
    })
    await asyncCheck('SB-08-conflicting-fill-alias-and-invalid-net-rollback',async()=>{
      const before=await count()
      await assert.rejects(reconcile(await reconciliationInput([{...fillEvent,eventId:'conflict',gross:'7',net:'7'}])),/SOURCE_IDENTITY_CONFLICT/)
      await assert.rejects(reconcile(await reconciliationInput([{...fillEvent,eventId:'bad-net',brokerExecutionId:'different-fill',net:'5',
        source:{...seedSource,rowId:'independent-invalid-net'}}])),/SETTLEMENT_NET_MISMATCH/)
      assert.deepEqual(await count(),before)
    })
    await asyncCheck('SB-08-authoritative-snapshot-consumes-fill-once-preserves-original-slice',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),row=await currentObligation()
      const next=structuredClone(before.snapshot!)
      next.snapshotId='synthetic-after-transition-fill';next.sourceSetSha256=hash('synthetic-after-transition-fill')
      next.holdings[0].quantity='11';next.holdings[0].sellableQuantity='11';next.cash.inTransitAmount='6'
      reconcilePayload={...await reconciliationInput(),snapshot:next,
        coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
          factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],externalChanges:[],
          transitionRows:[{kind:'included_fill',obligationId:row.id,legId:row.releaseLegId,expectedVersion:row.version,
            snapshotId:next.snapshotId,eventId:fillEvent.eventId,fillId:fillEvent.brokerExecutionId,
            orderKey:hash([fillEvent.brokerNamespace,fillEvent.market,fillEvent.brokerOrderId]),quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
            includedInHolding:true,cashLocation:'inTransit',source:seedSource}]}}
      snapshotResult=await reconcile(reconcilePayload)
      const ctx=await f.repository.read(f.principal.principalId,account),actual=await currentObligation()
      assert.equal(ctx.snapshotVersion,before.snapshotVersion+1)
      assert.equal(ctx.snapshot!.holdings[0].quantity,'11');assert.equal(ctx.snapshot!.cash.availableAmount,'100')
      assert.equal(ctx.snapshot!.cash.inTransitAmount,'6')
      assert.equal(ctx.assignment!.allocations[0].allocatedQuantity,'10')
      assert.deepEqual(actual.includedFillIds,[transitionFillKey(fillEvent)]);assert.deepEqual(actual.settledFillIds,[])
      assert.equal(snapshotResult.economicEffect,'snapshot_once')
      assert.equal((await count()).filter(row=>row.kind==='execution-fact').length,0)
    })
    await asyncCheck('SB-12-confirmed-history-content-is-hash-bound-not-current-reconstruction',async()=>{
      const id=snapshotResult.reconciliation.id,draftId=snapshotResult.reconciliation.draftId
      const before=await count(),contextBefore=await f.repository.read(f.principal.principalId,account)
      const detail:any=await f.service.getTransitionHistory(f.principal,account,'reconciliation',20,null,id)
      assert.equal(detail.confirmedInput.status,'verified')
      assert.deepEqual(detail.confirmedInput.payload,reconcilePayload)
      assert.equal(hash(detail.confirmedInput.payload),detail.row.payloadSha256)
      assert.equal(detail.confirmedInput.payload.snapshot.holdings[0].quantity,'11')
      assert.deepEqual(await count(),before);assert.deepEqual(await f.repository.read(f.principal.principalId,account),contextBefore)
      const saved=await f.repository.entity<any>(f.principal.principalId,account,'draft',draftId)
      try{
        await f.repository.put(f.client,f.principal.principalId,account,'draft',draftId,{...saved,payload:{...saved.payload,snapshot:null}})
        const mismatch:any=await f.service.getTransitionHistory(f.principal,account,'reconciliation',20,null,id)
        assert.equal(mismatch.confirmedInput.status,'unavailable');assert.equal(mismatch.confirmedInput.payload,undefined)
        assert.deepEqual(mismatch.row,detail.row)
        await f.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET kind='synthetic-hidden-draft' WHERE principalId=? AND accountId=? AND kind='draft' AND entityId=?",
          f.principal.principalId,account,draftId)
        const missing:any=await f.service.getTransitionHistory(f.principal,account,'reconciliation',20,null,id)
        assert.equal(missing.confirmedInput.reason,'CONFIRMED_INPUT_NOT_RETAINED');assert.equal(missing.confirmedInput.payload,undefined)
      }finally{
        await f.client.$executeRawUnsafe("UPDATE PlatformAccountEntity SET kind='draft' WHERE principalId=? AND accountId=? AND kind='synthetic-hidden-draft' AND entityId=?",
          f.principal.principalId,account,draftId)
        await f.repository.put(f.client,f.principal.principalId,account,'draft',draftId,saved)
      }
      assert.deepEqual(await count(),before)
      await assert.rejects(f.service.getTransitionHistory({...f.principal,accountIds:new Set()},account,'reconciliation',20,null,id),/ACCOUNT_MISMATCH/)
    })
    await asyncCheck('SB-08-same-source-readback-does-not-reapply-or-advance-version',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),row=await currentObligation()
      const replay=structuredClone(reconcilePayload)
      replay.expectedObligationVersions[0].expectedVersion=row.version
      replay.coverage.baselineSnapshotVersion=before.snapshotVersion
      replay.coverage.transitionRows[0].expectedVersion=row.version
      const result:any=await reconcile(replay)
      assert.equal(result.reused,true)
      assert.equal(result.reconciliation.id,snapshotResult.reconciliation.id)
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before)
    })
    await asyncCheck('SB-08-covered-transition-fill-legacy-readback-has-one-economic-identity',async()=>{
      const before=await f.repository.read(f.principal.principalId,account)
      const fact={reservationId:null,legId:null,brokerExecutionId:fillEvent.brokerExecutionId,eventType:'fill',
        instrumentId:before.snapshot!.holdings[0].assetId,direction:'sell',quantity:fillEvent.quantity,
        grossAmount:fillEvent.gross,feeAmount:fillEvent.fee,occurredAt:fillEvent.occurredAt,
        evidenceRef:'synthetic-legacy-transition-alias',relatedFillId:null,positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
      ;(f.sources.verifiedArtifacts as Map<string,string>).set(fact.evidenceRef,hash(fact))
      const renamed={...fact,brokerExecutionId:'renamed-physical-source-fill',evidenceRef:fillEvent.source.sourceRef}
      ;(f.sources.verifiedArtifacts as Map<string,string>).set(renamed.evidenceRef,hash(renamed))
      const renamedDraft:any=await f.service.mutate(f.principal,await request('previewExecution',renamed))
      const renamedResult:any=await f.service.mutate(f.principal,await request('confirmExecution',{draftId:renamedDraft.draft.id},true))
      assert.equal(renamedResult.reused,true)
      assert.equal(renamedResult.fact.event.brokerExecutionId,fillEvent.brokerExecutionId)
      const draft:any=await f.service.mutate(f.principal,await request('previewExecution',fact))
      const result:any=await f.service.mutate(f.principal,await request('confirmExecution',{draftId:draft.draft.id},true))
      assert.equal(result.reused,true);assert.equal(result.fact.event.brokerExecutionId,fillEvent.brokerExecutionId)
      assert.equal((await f.repository.entities(f.principal.principalId,account,'execution-fact')).length,0)
      assert.equal((await f.repository.entities(f.principal.principalId,account,'execution-source-row')).length,0)
      assert.deepEqual((await f.repository.read(f.principal.principalId,account)).snapshot,before.snapshot)
      await assert.rejects(f.service.mutate(f.principal,await request('previewExecution',{
        ...fact,brokerExecutionId:'renamed-broker-id'})),/IDEMPOTENCY_CONFLICT/)
    })
    await asyncCheck('SB-07-role-edit-preserves-summed-obligations-not-just-each-one',async()=>{
      const q=await makeCandidateFixture('transition-aggregate-role-obligations','16',undefined,true)
      try{
        const ctx=await q.repository.read(q.principal.principalId,account),template=await currentObligation()
        for(const suffix of ['one','two'])await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',`aggregate-${suffix}`,{
          ...template,id:`aggregate-${suffix}`,accountId:account,releaseLegId:`aggregate-leg-${suffix}`,version:1,
          acceptedQuantity:'2',withdrawnQuantity:'0',events:[],includedFillIds:[],settledFillIds:[],
          scope:{kind:'unmanaged_residual',quantity:'2'},nodeKey:transitionNodeKey('unmanaged_residual','holding-1')})
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const current=await q.repository.read(q.principal.principalId,account)
          return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
            payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,
            expectedSliceVersion:current.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const roles={schemaVersion:'fams.role-allocation.v1',accountId:account,sourceSnapshotId:ctx.snapshot!.snapshotId,
          expectedRoleVersion:0,reason:'synthetic-aggregate-residual-control',sourceRef:'synthetic-roles',sourceSha256:hash('synthetic-roles'),
          rows:[{roleId:'unlinked',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'3',role:'core',
            budgetStrategyKey:null,managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null}]}
        await assert.rejects(send('previewRoles',roles),/TRANSITION_OBLIGATION_OPEN/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),ctx)
        const fixed=await q.repository.read(q.principal.principalId,account),reduced=structuredClone(fixed.snapshot!)
        reduced.snapshotId='synthetic-aggregate-external-reduction';reduced.sourceSetSha256=hash(reduced.snapshotId)
        reduced.holdings[0].quantity='13';reduced.holdings[0].sellableQuantity='13'
        await assert.rejects(send('previewTransitionReconciliation',{expectedObligationVersions:['one','two'].map(suffix=>({
          obligationId:`aggregate-${suffix}`,expectedVersion:1})),snapshot:reduced,coverage:{baselineSnapshotVersion:fixed.snapshotVersion,
          sourceSetSha256:reduced.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},
          originalRows:[],transitionRows:['one','two'].map(suffix=>({kind:'uncovered',obligationId:`aggregate-${suffix}`,
            legId:`aggregate-leg-${suffix}`,expectedVersion:1,snapshotId:reduced.snapshotId,unsubmittedQuantity:'2',uncoveredOrders:[],uncoveredFillIds:[]})),
          externalChanges:[{eventId:'outside-reduction',holdingId:'holding-1',kind:'corporate_action',source:seedSource,explanation:'synthetic external quantity correction'}]},
          events:[],cashProof:null,transferParts:[],transferLinks:[]}).then(async draft=>send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)),
        /TRANSITION_OBLIGATION_OPEN/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),fixed)
        roles.rows[0].quantity='2'
        const allowed=await send('previewRoles',roles)
        await send('confirmRoles',{draftId:allowed.draft.id},true)
        assert.equal((await q.repository.read(q.principal.principalId,account)).roleAllocationSet!.input.rows[0].quantity,'2')
      }finally{await q.close()}
    })
    await asyncCheck('SB-08-open-role-obligation-allows-unrelated-old-refresh-and-proven-partial-fill',async()=>{
      const q=await makeCandidateFixture('transition-role-fact-refresh','16',undefined,true)
      try{
        const originalClock=q.service.clock().getTime()
        const initial=await q.repository.read(q.principal.principalId,account)
        const metadata=q.sources.instruments.get('asset-1')!
        ;(q.sources.instruments as Map<string,typeof metadata>).set('asset-unrelated',{...metadata,instrumentId:'asset-unrelated',symbol:'000002'})
        initial.snapshot!.holdings.push({...initial.snapshot!.holdings[0],holdingId:'holding-unrelated',assetId:'asset-unrelated',
          symbol:'000002',quantity:'1',sellableQuantity:'1',costAmount:'10'})
        await q.client.$executeRawUnsafe('UPDATE PlatformAccountContext SET dataJson=? WHERE principalId=? AND accountId=?',
          JSON.stringify(initial),q.principal.principalId,account)
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const current=await q.repository.read(q.principal.principalId,account)
          return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
            payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,
            expectedSliceVersion:current.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const roles={schemaVersion:'fams.role-allocation.v1',accountId:account,sourceSnapshotId:initial.snapshot!.snapshotId,
          expectedRoleVersion:0,reason:'synthetic-role-fact-refresh',sourceRef:'synthetic-roles',sourceSha256:hash('synthetic-roles'),
          rows:[{roleId:'unlinked',holdingId:'holding-1',expectedHoldingVersion:1,quantity:'4',role:'core',
            budgetStrategyKey:null,managementState:'transition',managedSliceId:null,policyRef:null,policySha256:null}]}
        const roleDraft=await send('previewRoles',roles);await send('confirmRoles',{draftId:roleDraft.draft.id},true)
        const template=await currentObligation(),id='role-refresh-obligation',legId='role-refresh-leg'
        await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',id,{...template,id,version:1,
          releaseLegId:legId,acceptedQuantity:'2',withdrawnQuantity:'0',events:[],includedFillIds:[],settledFillIds:[],
          scope:{kind:'transition_role',roleId:'unlinked',roleVersion:1,quantity:'2'},nodeKey:transitionNodeKey('role','holding-1','unlinked')})
        const before=await q.repository.read(q.principal.principalId,account)
        const roleHistoryBefore=await q.repository.entities(q.principal.principalId,account,'role-allocation-history')
        const refresh=structuredClone(before.snapshot!)
        refresh.snapshotId='unrelated-cost-refresh';refresh.sourceSetSha256=hash(refresh.snapshotId)
        refresh.holdings[1].costAmount='11'
        q.setClock(new Date(originalClock+7200000))
        const plain={snapshot:refresh,reconciliation:{rows:[]},coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}}
        const oldDraft=await send('previewFacts',plain);await send('confirmFacts',{draftId:oldDraft.draft.id},true)
        const refreshed=await q.repository.read(q.principal.principalId,account)
        assert.equal(refreshed.roleAllocationSet!.input.rows[0].quantity,'4')
        assert.equal(refreshed.roleAllocationSet!.input.rows[0].expectedHoldingVersion,refreshed.snapshot!.holdings[0].version)
        assert.equal(refreshed.roleVersion,before.roleVersion)
        assert.equal(refreshed.roleAllocationSet!.effectiveAt,before.roleAllocationSet!.effectiveAt)
        assert.deepEqual(await q.repository.entities(q.principal.principalId,account,'role-allocation-history'),roleHistoryBefore)
        const reduced=structuredClone(refreshed.snapshot!)
        reduced.snapshotId='role-share-removal-without-coverage';reduced.sourceSetSha256=hash(reduced.snapshotId)
        reduced.holdings[0].quantity='15';reduced.holdings[0].sellableQuantity='15'
        const bad=await send('previewFacts',{...plain,snapshot:reduced})
        await assert.rejects(send('confirmFacts',{draftId:bad.draft.id},true),/TRANSITION_RECONCILIATION_REQUIRED/)
        const reconcile=async(snapshot:typeof refresh,transitionRows:unknown[],incoming:TransitionEvent[]=[])=>{
          const ctx=await q.repository.read(q.principal.principalId,account),row=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',id)
          const payload={expectedObligationVersions:[{obligationId:id,expectedVersion:row.version}],snapshot,events:incoming,
            cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:ctx.snapshotVersion,
              sourceSetSha256:snapshot.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'},
              originalRows:[],transitionRows,externalChanges:[]}}
          const draft=await send('previewTransitionReconciliation',payload)
          return send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        }
        const next=structuredClone(refreshed.snapshot!);next.snapshotId='role-version-only';next.sourceSetSha256=hash(next.snapshotId)
        await reconcile(next,[{kind:'uncovered',obligationId:id,legId,expectedVersion:1,snapshotId:next.snapshotId,
          unsubmittedQuantity:'2',uncoveredOrders:[],uncoveredFillIds:[]}])
        const current=await q.repository.read(q.principal.principalId,account),filled=structuredClone(current.snapshot!)
        q.setClock(new Date(originalClock+10800000))
        filled.snapshotId='role-proven-partial-fill';filled.sourceSetSha256=hash(filled.snapshotId)
        filled.asOf=q.service.clock().toISOString();filled.recordedAt=filled.asOf;filled.cash.asOf=filled.asOf
        filled.holdings[0].quantity='15';filled.holdings[0].sellableQuantity='15';filled.cash.inTransitAmount='6'
        const submitted=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'role-submit',obligationId:id,legId,
          brokerOrderId:'role-order',quantity:'2',source:{...seedSource,asOf:q.service.clock().toISOString()},
          occurredAt:new Date(originalClock+3600000).toISOString(),recordedAt:q.service.clock().toISOString()})
        const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'role-fill',obligationId:id,legId,
          brokerOrderId:'role-order',brokerExecutionId:'role-fill',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
          source:{...seedSource,rowId:'role-fill',asOf:q.service.clock().toISOString()},
          occurredAt:new Date(originalClock+3600000).toISOString(),recordedAt:q.service.clock().toISOString()})
        const row=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',id)
        const orderKey=hash([fill.brokerNamespace,fill.market,fill.brokerOrderId])
        await reconcile(filled,[{kind:'included_fill',obligationId:id,legId,expectedVersion:row.version,snapshotId:filled.snapshotId,
          eventId:fill.eventId,fillId:'role-fill',orderKey,quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
          includedInHolding:true,cashLocation:'inTransit',source:seedSource},
        {kind:'uncovered',obligationId:id,legId,expectedVersion:row.version,snapshotId:filled.snapshotId,
          unsubmittedQuantity:'0',uncoveredOrders:[{orderKey,quantity:'1'}],uncoveredFillIds:[]}],[submitted,fill])
        const result=await q.repository.read(q.principal.principalId,account)
        assert.equal(result.roleAllocationSet!.input.rows[0].quantity,'3')
        assert.equal(result.roleVersion,(before.roleVersion??0)+1)
        assert.equal(result.roleAllocationSet!.effectiveAt,new Date(originalClock+3600000).toISOString())
        const moved={...result.roleAllocationSet!.input,expectedRoleVersion:result.roleVersion??0,
          sourceSnapshotId:result.snapshot!.snapshotId,rows:[{...result.roleAllocationSet!.input.rows[0],roleId:'moved-away'}]}
        await assert.rejects(send('previewRoles',moved),/TRANSITION_OBLIGATION_OPEN/)
        const extraId='zz-precise-role-obligation',extraLeg='zz-precise-role-leg'
        await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',extraId,{...template,id:extraId,version:1,
          releaseLegId:extraLeg,acceptedQuantity:'1',withdrawnQuantity:'0',events:[],includedFillIds:[],settledFillIds:[],
          scope:{kind:'transition_role',roleId:'unlinked',roleVersion:result.roleVersion,quantity:'1'},
          nodeKey:transitionNodeKey('role','holding-1','unlinked')})
        const early=new Date(originalClock+3600000).toISOString().replace('.000Z','.0001Z')
        const late=early.replace('.0001Z','.0009Z'),extraOrder='precise-role-order'
        const extraSubmit=transitionEventSchema.parse({...submitted,obligationId:extraId,legId:extraLeg,eventId:'precise-role-submit',
          brokerOrderId:extraOrder,quantity:'1',source:{...submitted.source,rowId:'precise-role-submit'}})
        const earlyFill=transitionEventSchema.parse({...fill,obligationId:extraId,legId:extraLeg,eventId:'precise-role-early',
          brokerOrderId:extraOrder,brokerExecutionId:'precise-role-early',occurredAt:early,source:{...fill.source,rowId:'precise-role-early'}})
        const lateFill=transitionEventSchema.parse({...fill,eventId:'precise-role-late',brokerExecutionId:'precise-role-late',occurredAt:late,
          source:{...fill.source,rowId:'precise-role-late'}})
        if(earlyFill.eventType!=='fill'||lateFill.eventType!=='fill')throw Error('SYNTHETIC_PRECISE_FILL_REQUIRED')
        const precise=structuredClone(result.snapshot!)
        precise.snapshotId='role-two-distinct-submillisecond-fills';precise.sourceSetSha256=hash(precise.snapshotId)
        precise.holdings[0].quantity='13';precise.holdings[0].sellableQuantity='13';precise.cash.inTransitAmount='18'
        const oldObligation=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',id)
        const events=[lateFill,earlyFill,extraSubmit]
        const precisePayload={expectedObligationVersions:[{obligationId:id,expectedVersion:oldObligation.version},
          {obligationId:extraId,expectedVersion:1}],snapshot:precise,events,cashProof:null,transferParts:[],transferLinks:[],
          coverage:{baselineSnapshotVersion:result.snapshotVersion,sourceSetSha256:precise.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'},originalRows:[],externalChanges:[],
            transitionRows:[lateFill,earlyFill].map(event=>({kind:'included_fill',obligationId:event.obligationId,legId:event.legId,
              expectedVersion:event.obligationId===id?oldObligation.version:1,snapshotId:precise.snapshotId,eventId:event.eventId,
              fillId:event.brokerExecutionId,orderKey:hash([event.brokerNamespace,event.market,event.brokerOrderId]),
              quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',includedInHolding:true,cashLocation:'inTransit',source:event.source}))}}
        const preciseDraft=await send('previewTransitionReconciliation',precisePayload)
        await send('confirmTransitionReconciliation',{draftId:preciseDraft.draft.id},true)
        const histories=await q.repository.entities<any>(q.principal.principalId,account,'role-allocation-history')
        assert.equal(histories.find(row=>compareTransitionCashInstants(row.effectiveAt,early)===0)?.input.rows[0].quantity,'2',
          'the early fill changes only one role share even when its source ID sorts last')
        assert.equal(histories.find(row=>compareTransitionCashInstants(row.effectiveAt,late)===0)?.input.rows[0].quantity,'1')
        assert.equal((await q.repository.read(q.principal.principalId,account)).roleAllocationSet!.input.rows[0].quantity,'1')
      }finally{await q.close()}
    })
    await asyncCheck('SB-08-in-transit-settlement-keeps-cash-protection-until-available',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),row=await currentObligation(),next=structuredClone(before.snapshot!)
      next.snapshotId='synthetic-in-transit-settlement';next.sourceSetSha256=hash(next.snapshotId)
      next.cash.availableAmount='106';next.cash.inTransitAmount='6'
      const parts=[{settlementPartId:'settlement-part',fillId:fillEvent.brokerExecutionId,quantity:'1',gross:'6',fee:'0',tax:'0',net:'6'}]
      const settled={...fillEvent,eventId:'settlement-in-transit',eventType:'settled',settlementId:'bank-settlement',parts}
      delete settled.brokerExecutionId;delete settled.quantity;delete settled.gross;delete settled.fee;delete settled.tax;delete settled.net
      const proof={snapshotId:next.snapshotId,sourceSetSha256:next.sourceSetSha256,availableBasis:'tradeable_includes_unsettled',
        withdrawableAmount:'100',excludedSettlementIds:[] as string[],unsettledSales:[{settlementId:'bank-settlement',net:'6',includedInAvailable:true,source:seedSource}],
        ...seedSource,validUntil:'2026-12-01T00:00:00Z'}
      const payload={...await reconciliationInput([settled]),snapshot:next,cashProof:proof,coverage:{
        baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
        factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],externalChanges:[],
        transitionRows:[{kind:'included_settlement',obligationId:row.id,legId:row.releaseLegId,expectedVersion:row.version,
          snapshotId:next.snapshotId,eventId:settled.eventId,settlementId:settled.settlementId,parts,cashLocation:'inTransit',source:seedSource}]}}
      const rowsBefore=await count()
      const otherPart={...parts[0],fillId:'another-physical-fill',net:null}
      await assert.rejects(reconcile(await reconciliationInput([{...settled,parts:[parts[0],otherPart]}])),/SETTLEMENT_PART_IDENTITY_CONFLICT/)
      await assert.rejects(reconcile(await reconciliationInput([settled,{...settled,eventId:'rebound-part-observation',
        source:{...seedSource,rowId:'rebound-part-observation'},parts:[otherPart]}])),/SETTLEMENT_PART_IDENTITY_CONFLICT/)
      assert.deepEqual(await count(),rowsBefore)
      await reconcile(payload)
      assert.deepEqual((await currentObligation()).settledFillIds,[])
      assert.equal((await f.service.getTransition(f.principal,account)).sharedCash.usableForTransition,'100')
      const updated=await f.repository.read(f.principal.principalId,account),current=await currentObligation()
      const available=structuredClone(payload)
      f.setClock(new Date(f.service.clock().getTime()+1))
      available.snapshot.snapshotId='synthetic-final-available';available.snapshot.sourceSetSha256=hash(available.snapshot.snapshotId)
      available.snapshot.asOf=f.service.clock().toISOString();available.snapshot.recordedAt=available.snapshot.asOf
      available.snapshot.cash.asOf=available.snapshot.asOf
      available.snapshot.holdings=available.snapshot.holdings.map(holding=>({...holding,
        version:updated.snapshot!.holdings.find(row=>row.holdingId===holding.holdingId)!.version}))
      available.snapshot.cash.inTransitAmount='0'
      available.coverage.baselineSnapshotVersion=updated.snapshotVersion;available.coverage.sourceSetSha256=available.snapshot.sourceSetSha256
      available.expectedObligationVersions=[{obligationId:current.id,expectedVersion:current.version}]
      available.coverage.transitionRows[0]={...available.coverage.transitionRows[0],snapshotId:available.snapshot.snapshotId,
        expectedVersion:current.version,cashLocation:'available'}
      available.events=[];available.cashProof={...proof,snapshotId:available.snapshot.snapshotId,sourceSetSha256:available.snapshot.sourceSetSha256,
        availableBasis:'settled_exclusive',withdrawableAmount:'106',unsettledSales:[],excludedSettlementIds:['bank-settlement']}
      const premature=structuredClone(available)
      premature.snapshot.cash.asOf=new Date(Date.parse(settled.occurredAt)-1).toISOString()
      premature.cashProof.asOf=premature.snapshot.cash.asOf
      await assert.rejects(reconcile(premature),/TRANSITION_SETTLEMENT_COVERAGE_MISMATCH/)
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),updated)
      await reconcile(available)
      assert.deepEqual((await currentObligation()).settledFillIds,[transitionFillKey(fillEvent)])
      assert.equal((await f.service.getTransition(f.principal,account)).sharedCash.usableForTransition,'106')
      const finalContext=await f.repository.read(f.principal.principalId,account)
      const conflicting=structuredClone(available)
      conflicting.snapshot.snapshotId='synthetic-settled-proof-conflict'
      conflicting.snapshot.sourceSetSha256=hash(conflicting.snapshot.snapshotId)
      conflicting.snapshot.holdings=structuredClone(finalContext.snapshot!.holdings)
      conflicting.expectedObligationVersions=[]
      conflicting.coverage={...conflicting.coverage,baselineSnapshotVersion:finalContext.snapshotVersion,
        sourceSetSha256:conflicting.snapshot.sourceSetSha256,transitionRows:[]}
      conflicting.cashProof={...proof,snapshotId:conflicting.snapshot.snapshotId,
        sourceSetSha256:conflicting.snapshot.sourceSetSha256,
        unsettledSales:[{settlementId:'bank-settlement',net:'6',includedInAvailable:false,source:seedSource}]}
      await reconcile(conflicting)
      assert.equal((await f.service.getTransition(f.principal,account)).sharedCash.usableForTransition,null)
      const fundingProjection=async()=>projectTransitionBatchFunding({batchRef:(await currentObligation()).fundingBatchRef,
        context:await f.repository.read(f.principal.principalId,account),obligations:[await currentObligation()],rules:[],uses:[],
        requests:[{instrumentId:'asset-1',amount:'6'}],calendars:new Map(),now:f.service.clock().toISOString()})
      assert.equal((await fundingProjection()).netAmount,'0')
      const conflictContext=await f.repository.read(f.principal.principalId,account),consistent=structuredClone(conflicting)
      consistent.snapshot.snapshotId='synthetic-settled-proof-consistent'
      consistent.snapshot.sourceSetSha256=hash(consistent.snapshot.snapshotId)
      consistent.snapshot.holdings=structuredClone(conflictContext.snapshot!.holdings)
      consistent.coverage.baselineSnapshotVersion=conflictContext.snapshotVersion
      consistent.coverage.sourceSetSha256=consistent.snapshot.sourceSetSha256
      consistent.cashProof={...consistent.cashProof,snapshotId:consistent.snapshot.snapshotId,
        sourceSetSha256:consistent.snapshot.sourceSetSha256,asOf:consistent.snapshot.cash.asOf,
        unsettledSales:[{settlementId:'bank-settlement',net:'6',includedInAvailable:true,source:seedSource}]}
      const prematureProof=structuredClone(consistent)
      prematureProof.snapshot.snapshotId='synthetic-settled-premature-proof'
      prematureProof.snapshot.sourceSetSha256=hash(prematureProof.snapshot.snapshotId)
      prematureProof.snapshot.cash.sourceRef='synthetic-new-cash-observation'
      prematureProof.coverage.sourceSetSha256=prematureProof.snapshot.sourceSetSha256
      prematureProof.cashProof.snapshotId=prematureProof.snapshot.snapshotId
      prematureProof.cashProof.sourceSetSha256=prematureProof.snapshot.sourceSetSha256
      prematureProof.cashProof.asOf=new Date(Date.parse(settled.occurredAt)-1).toISOString()
      await reconcile(prematureProof)
      assert.equal((await f.service.getTransition(f.principal,account)).sharedCash.usableForTransition,null)
      assert.equal((await fundingProjection()).netAmount,'0')
      assert.deepEqual((await currentObligation()).settledFillIds,[transitionFillKey(fillEvent)])
      const prematureContext=await f.repository.read(f.principal.principalId,account)
      consistent.snapshot.holdings=structuredClone(prematureContext.snapshot!.holdings)
      consistent.snapshot.cash.sourceRef=prematureProof.snapshot.cash.sourceRef
      consistent.coverage.baselineSnapshotVersion=prematureContext.snapshotVersion
      await reconcile(consistent)
      assert.equal((await f.service.getTransition(f.principal,account)).sharedCash.usableForTransition,'106')
      assert.equal((await fundingProjection()).netAmount,'6')
      // Simulate an older deployed context without the new derived index. Original
      // snapshots/reconciliation receipts remain immutable and must supply the origin.
      await f.repository.command(f.principal.principalId,await request('previewTransitionPlan',{syntheticLegacySettlementIndex:true}) as any,
        async(_tx,ctx)=>{delete ctx.transitionSettlementContinuations;return {syntheticLegacySettlementIndex:true}})
      const afterConsistent=await f.repository.read(f.principal.principalId,account)
      const refresh=structuredClone(afterConsistent.snapshot!)
      refresh.snapshotId='synthetic-settlement-continuity-refresh';refresh.sourceSetSha256=hash(refresh.snapshotId)
      const draft=await f.service.mutate(f.principal,await request('previewFacts',{snapshot:refresh,reconciliation:{rows:[]},
        coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-current-full'}})) as any
      await f.service.mutate(f.principal,await request('confirmFacts',{draftId:draft.draft.id},true))
      assert.equal((await fundingProjection()).netAmount,'6')
      assert.equal((await fundingProjection()).blockers.length,0)
      assert.deepEqual((await currentObligation()).settledFillIds,[transitionFillKey(fillEvent)])
    })
    await asyncCheck('SB-08-unexplained-holding-change-is-not-a-transition-fill',async()=>{
      const before=await f.repository.read(f.principal.principalId,account),row=await currentObligation()
      const wrong=structuredClone(reconcilePayload)
      wrong.snapshot.snapshotId='synthetic-unexplained';wrong.snapshot.sourceSetSha256=hash('synthetic-unexplained')
      wrong.snapshot.holdings[0].quantity='10';wrong.snapshot.holdings[0].sellableQuantity='10'
      wrong.snapshot.holdings[0].version=before.snapshot!.holdings[0].version
      wrong.expectedObligationVersions[0].expectedVersion=row.version
      wrong.coverage.baselineSnapshotVersion=before.snapshotVersion;wrong.coverage.sourceSetSha256=wrong.snapshot.sourceSetSha256
      wrong.coverage.transitionRows=[{kind:'uncovered',obligationId:row.id,legId:row.releaseLegId,expectedVersion:row.version,
        snapshotId:wrong.snapshot.snapshotId,unsubmittedQuantity:'0',uncoveredOrders:[],uncoveredFillIds:[]}]
      await assert.rejects(reconcile(wrong),/UNEXPLAINED_HOLDING_CHANGE/)
      assert.deepEqual(await f.repository.read(f.principal.principalId,account),before)
    })
    await asyncCheck('SB-07-order-key-real-id-and-late-fill-share-one-frozen-quantity',async()=>{
      const q=await makeCandidateFixture('transition-order-identity','13',undefined,true)
      try{
        const before=await q.repository.read(q.principal.principalId,account),template=await currentObligation()
        const submitted=transitionEventSchema.parse({...eventBase,obligationId:'order-obligation',legId:'order-leg',eventId:'order-submitted',
          eventType:'submitted',brokerOrderId:'order-A',quantity:'3',occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString(),
          source:{...seedSource,rowId:'order-submitted'}})
        const old={...template,id:'order-obligation',version:1,accountId:account,releaseLegId:'order-leg',acceptedQuantity:'3',withdrawnQuantity:'0',
          scope:{kind:'unmanaged_residual',quantity:'3'},nodeKey:transitionNodeKey('unmanaged_residual','holding-1'),
          events:[submitted],includedFillIds:[],settledFillIds:[]}
        await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',old.id,old)
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
            payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,
            expectedSliceVersion:ctx.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const next=structuredClone(before.snapshot!)
        next.snapshotId='synthetic-order-identity';next.sourceSetSha256=hash(next.snapshotId)
        next.holdings[0].sellableQuantity='10';next.holdings[0].frozenQuantity='3'
        next.pendingOrders=[{orderId:'order-B',holdingId:'holding-1',direction:'sell',quantity:'3',amount:'18',status:'submitted'}]
        const payload={expectedObligationVersions:[{obligationId:old.id,expectedVersion:1}],snapshot:next,events:[],cashProof:null,
          transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],externalChanges:[],
            transitionRows:[{kind:'open_order',obligationId:old.id,legId:old.releaseLegId,expectedVersion:1,snapshotId:next.snapshotId,
              orderKey:hash([submitted.brokerNamespace,submitted.market,'order-A']),brokerOrderId:'order-B',openQuantity:'3',
              sellableDeductedQuantity:'3',cashFrozenAmount:'0',source:seedSource}]}}
        await assert.rejects(send('previewTransitionReconciliation',payload),/CASH_COVERAGE_ORDER_MISMATCH/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        payload.snapshot.pendingOrders[0].orderId='order-A';payload.coverage.transitionRows[0].brokerOrderId='order-A'
        const good=await send('previewTransitionReconciliation',payload)
        await send('confirmTransitionReconciliation',{draftId:good.draft.id},true)
        const frozenBefore=await q.repository.read(q.principal.principalId,account),sameOrder=structuredClone(frozenBefore.snapshot!)
        sameOrder.snapshotId='unrelated-frozen-refresh';sameOrder.sourceSetSha256=hash(sameOrder.snapshotId)
        sameOrder.holdings[0].costAmount='101'
        const plain=await send('previewFacts',{snapshot:sameOrder,reconciliation:{rows:[]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}})
        await send('confirmFacts',{draftId:plain.draft.id},true)
        const current=await q.repository.read(q.principal.principalId,account)
        const liveConstraints=await (q.service as any).transitionConstraintsUsing(q.principal,account,current,q.client)
        assert.equal(projectTransitionConstraints(current,liveConstraints.quantities,liveConstraints.coverage).holdings[0].sellableLowerBound,'10')
        const changedOrder=structuredClone(current.snapshot!)
        changedOrder.snapshotId='changed-frozen-attribution';changedOrder.sourceSetSha256=hash(changedOrder.snapshotId)
        changedOrder.pendingOrders[0].quantity='2'
        const changedDraft=await send('previewFacts',{snapshot:changedOrder,reconciliation:{rows:[]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}})
        await assert.rejects(send('confirmFacts',{draftId:changedDraft.draft.id},true),/TRANSITION_RECONCILIATION_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),current)
        const initialTime=q.service.clock().getTime()
        q.setClock(new Date(initialTime+2000))
        const fill=transitionEventSchema.parse({...eventBase,obligationId:old.id,legId:old.releaseLegId,eventId:'late-fill-two',eventType:'fill',
          brokerOrderId:'order-A',brokerExecutionId:'late-fill-two',quantity:'2',gross:'12',fee:'0',tax:'0',net:'12',
          occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString(),source:{...seedSource,rowId:'late-fill-two',asOf:q.service.clock().toISOString()}})
        const registered=await send('previewTransitionReconciliation',{expectedObligationVersions:[{obligationId:old.id,expectedVersion:1}],snapshot:null,
          events:[fill],cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:current.snapshotVersion,
            sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}})
        await send('confirmTransitionReconciliation',{draftId:registered.draft.id},true)
        const updated=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',old.id)
        const {transitionObligationQuantity}=await import('../../src/platform/account-context/transitionPlanning.js')
        const projection=projectTransitionConstraints(current,[transitionObligationQuantity(updated)],[{
          snapshotId:current.snapshot!.snapshotId,holdingId:'holding-1',orderKey:payload.coverage.transitionRows[0].orderKey,deductedQuantity:'3'}])
        assert.equal(projection.holdings[0].sellableLowerBound,'10')
        const intermediate=structuredClone(current.snapshot!)
        intermediate.snapshotId='between-observed-and-applied';intermediate.sourceSetSha256=hash(intermediate.snapshotId)
        intermediate.asOf=new Date(initialTime+1000).toISOString();intermediate.recordedAt=q.service.clock().toISOString()
        intermediate.cash.asOf=intermediate.asOf
        const rows=payload.coverage.transitionRows.map(row=>({...row,snapshotId:intermediate.snapshotId,expectedVersion:updated.version}))
        const draft=await send('previewTransitionReconciliation',{expectedObligationVersions:[{obligationId:old.id,expectedVersion:updated.version}],snapshot:intermediate,
          events:[],cashProof:null,transferParts:[],transferLinks:[],coverage:{...payload.coverage,baselineSnapshotVersion:current.snapshotVersion,
            sourceSetSha256:intermediate.sourceSetSha256,transitionRows:[...rows,{kind:'uncovered',obligationId:old.id,legId:old.releaseLegId,
              snapshotId:intermediate.snapshotId,expectedVersion:updated.version,unsubmittedQuantity:'0',uncoveredOrders:[],uncoveredFillIds:[transitionFillKey(fill as Extract<TransitionEvent,{eventType:'fill'}>)]}]}})
        await send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        const middle=await q.repository.read(q.principal.principalId,account),middleOb=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',old.id)
        assert.equal(middle.transitionFactWatermarks!.observedThrough,q.service.clock().toISOString())
        assert.equal(middle.transitionFactWatermarks!.economicAppliedThrough,null)
        const applied=structuredClone(middle.snapshot!)
        applied.snapshotId='after-late-fill-applied';applied.sourceSetSha256=hash(applied.snapshotId)
        applied.asOf=q.service.clock().toISOString();applied.recordedAt=applied.asOf;applied.cash.asOf=applied.asOf;applied.cash.inTransitAmount='12'
        applied.holdings[0].quantity='11';applied.holdings[0].sellableQuantity='10';applied.holdings[0].frozenQuantity='1'
        applied.pendingOrders[0]={...applied.pendingOrders[0],quantity:'1',amount:'6',status:'partial'}
        const included=await send('previewTransitionReconciliation',{expectedObligationVersions:[{obligationId:old.id,expectedVersion:middleOb.version}],snapshot:applied,
          events:[],cashProof:null,transferParts:[],transferLinks:[],coverage:{...payload.coverage,baselineSnapshotVersion:middle.snapshotVersion,
            sourceSetSha256:applied.sourceSetSha256,transitionRows:[{...rows[0],snapshotId:applied.snapshotId,expectedVersion:middleOb.version,
              openQuantity:'1',sellableDeductedQuantity:'1'},
              {kind:'included_fill',obligationId:old.id,legId:old.releaseLegId,snapshotId:applied.snapshotId,expectedVersion:middleOb.version,
                eventId:'late-fill-two',fillId:'late-fill-two',orderKey:rows[0].orderKey,quantity:'2',gross:'12',fee:'0',tax:'0',net:'12',
                includedInHolding:true,cashLocation:'inTransit',source:{...seedSource,rowId:'late-fill-two',asOf:applied.asOf}}]}})
        await send('confirmTransitionReconciliation',{draftId:included.draft.id},true)
        const final=await q.repository.read(q.principal.principalId,account),finalOb=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',old.id)
        assert.equal(final.transitionFactWatermarks!.economicAppliedThrough,q.service.clock().toISOString())
        const backward=structuredClone(final.snapshot!)
        backward.snapshotId='before-applied-watermark';backward.sourceSetSha256=hash(backward.snapshotId);backward.asOf=new Date(initialTime+1500).toISOString()
        backward.cash.asOf=backward.asOf
        await assert.rejects(send('previewTransitionReconciliation',{expectedObligationVersions:[{obligationId:old.id,expectedVersion:finalOb.version}],snapshot:backward,
          events:[],cashProof:null,transferParts:[],transferLinks:[],coverage:{...payload.coverage,baselineSnapshotVersion:final.snapshotVersion,
            sourceSetSha256:backward.sourceSetSha256,transitionRows:[{kind:'uncovered',obligationId:old.id,legId:old.releaseLegId,
              expectedVersion:finalOb.version,snapshotId:backward.snapshotId,unsubmittedQuantity:'0',
              uncoveredOrders:[{orderKey:rows[0].orderKey,quantity:'1'}],uncoveredFillIds:[]}]}}),/SNAPSHOT_BEFORE_CONFIRMED_FACT/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),final)
      }finally{await q.close()}
    })
    await asyncCheck('SB-08-original-buy-and-transition-sell-one-snapshot-with-final-audit-rollback',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const g=await makeCandidateFixture('transition-mixed-transaction','10',undefined,true)
      const cmd=async(action:string,payload:unknown,confirmed=false)=>{
        const ctx=await g.repository.read(g.principal.principalId,account)
        return {schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const act=async(action:string,payload:unknown,confirmed=false)=>g.service.mutate(g.principal,await cmd(action,payload,confirmed)) as Promise<any>
      try{
        await acceptSyntheticInstance(g,account)
        const initial=await g.repository.read(g.principal.principalId,account)
        const originalReservation=(await g.repository.entities<any>(g.principal.principalId,account,'reservation'))[0]
        const observed=structuredClone(initial.snapshot!)
        observed.snapshotId='synthetic-after-external-position';observed.sourceSetSha256=hash('synthetic-after-external-position')
        observed.holdings[0].quantity='12';observed.holdings[0].sellableQuantity='12'
        const observedDraft=await act('previewFacts',{snapshot:observed,
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},
          reconciliation:{rows:[{reservationId:originalReservation.id,legId:originalReservation.legs[0].id,instanceId:originalReservation.instanceId,
            brokerOrderId:'synthetic-uncovered-internal',eventId:'synthetic-uncovered-internal',coverageKind:'uncovered',
            coveredGross:'0',coveredFee:'0',coveredQuantity:'0',occurredAt:observed.asOf,evidenceRef:'synthetic-uncovered-internal'}]}})
        await act('confirmFacts',{draftId:observedDraft.draft.id},true)
        const ctx=await g.repository.read(g.principal.principalId,account)
        const base=[...g.sources.evidence.values()].find(row=>row.accountId===account)!
        g.sources.evidence.set('synthetic-transition-release',{...structuredClone(base),snapshotHash:hash(ctx.snapshot),
          risk:{...base.risk,snapshotId:ctx.snapshot!.snapshotId},engineOutput:{...base.engineOutput,inputHash:hash(ctx.snapshot),
          legs:[{...base.engineOutput.legs[0],id:'transition-release',direction:'sell',quantity:'1',amount:'6'}]}})
        const policyDraft=await act('previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,
          policy:{...policy,fundingBatches:[],releaseRules:[{...policy.releaseRules[0],maximumQuantity:'1'}]}})
        const accepted=await act('confirmTransitionPolicy',{draftId:policyDraft.draft.id},true)
        const plan=await act('previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:0,policyId:accepted.policy.id,
          policyVersion:1,supersedesPlanId:null,selection:[{...release,stepId:'release',holdingId:'holding-1',
            expectedHoldingVersion:ctx.snapshot!.holdings[0].version,scope:{kind:'unmanaged_residual',quantity:'1'},ruleId:'release-rule',quantity:'1'}]})
        assert.equal(plan.steps[0].readiness,'ready')
        const decided=await act('decideTransitionPlan',decide(plan),true)
        const obligation=await g.repository.entity<any>(g.principal.principalId,account,'transition-obligation',decided.plan.obligationIds[0])
        const reservation=(await g.repository.entities<any>(g.principal.principalId,account,'reservation'))[0]
        const before=await g.repository.read(g.principal.principalId,account),next=structuredClone(before.snapshot!)
        next.snapshotId='synthetic-mixed-source';next.sourceSetSha256=hash('synthetic-mixed-source')
        next.holdings[0].quantity='12';next.holdings[0].sellableQuantity='11';next.holdings[0].frozenQuantity='1'
        next.cash.availableAmount='94';next.cash.inTransitAmount='6'
        const event={...eventBase,obligationId:obligation.id,legId:obligation.releaseLegId,source:seedSource,
          occurredAt:g.service.clock().toISOString(),recordedAt:g.service.clock().toISOString()}
        const submitted={...event,eventType:'submitted',eventId:'mixed-submit',quantity:'1'}
        const fill={...event,eventType:'fill',eventId:'mixed-fill',brokerExecutionId:'mixed-broker-fill',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6'}
        const payload={expectedObligationVersions:[{obligationId:obligation.id,expectedVersion:1}],snapshot:next,
          coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},externalChanges:[],
            originalRows:[{reservationId:reservation.id,legId:reservation.legs[0].id,instanceId:reservation.instanceId,
              brokerOrderId:'mixed-original-buy',eventId:'mixed-original-fill',coverageKind:'included_fill',coveredGross:'6',coveredFee:'0',
              coveredQuantity:'1',occurredAt:next.asOf,evidenceRef:'synthetic-original-fill'}],
            transitionRows:[{kind:'included_fill',obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:1,
              snapshotId:next.snapshotId,eventId:fill.eventId,fillId:fill.brokerExecutionId,orderKey:hash([event.brokerNamespace,event.market,event.brokerOrderId]),
              quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',includedInHolding:true,cashLocation:'inTransit',source:seedSource}]},
          events:[submitted,fill],cashProof:null,transferParts:[],transferLinks:[]}
        const draft=await act('previewTransitionReconciliation',payload)
        const confirmation=await cmd('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        const beforeRows=await g.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',g.principal.principalId)
        const wrapped:TransactionClient={
          $queryRawUnsafe:(...args:any[])=>(g.client.$queryRawUnsafe as any)(...args),
          $executeRawUnsafe:(...args:any[])=>(g.client.$executeRawUnsafe as any)(...args),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>g.client.$transaction(tx=>work({
            $queryRawUnsafe:<U=unknown>(q:string,...args:any[])=>tx.$queryRawUnsafe<U>(q,...args),
            $executeRawUnsafe:(q:string,...args:any[])=>{if(q.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_MIXED_AUDIT_FAILURE');return tx.$executeRawUnsafe(q,...args)}}))}
        const broken=new TwoStrategyApplicationService(new AccountRepository(wrapped),g.service.clock,g.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(g.principal,confirmation),/SYNTHETIC_MIXED_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await g.repository.read(g.principal.principalId,account),before)
        assert.deepEqual(await g.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',g.principal.principalId),beforeRows)
        await g.service.mutate(g.principal,confirmation)
        const after=await g.repository.read(g.principal.principalId,account)
        assert.equal(after.snapshotVersion,before.snapshotVersion+1)
        assert.equal(after.snapshot!.holdings[0].quantity,'12')
        assert.equal(after.managedSlices![0].allocatedQuantity,'11')
        assert.equal(after.snapshot!.cash.availableAmount,'94');assert.equal(after.snapshot!.cash.inTransitAmount,'6')
        assert.equal((await g.repository.entity<any>(g.principal.principalId,account,'reservation',reservation.id)).filledQuantities[reservation.legs[0].id],'1')
        assert.deepEqual((await g.repository.entity<any>(g.principal.principalId,account,'transition-obligation',obligation.id)).includedFillIds,[transitionFillKey(fill)])
        assert.equal((await g.repository.entities<any>(g.principal.principalId,account,'execution-fact')).length,1)
        assert.equal(ctx.snapshot!.holdings[0].quantity,'12')
      }finally{await g.close()}
    })
    await asyncCheck('SB-07-single-sided-transfer-two-accounts-and-original-run-cash-guard',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const h=await makeCandidateFixture('transition-transfer-transaction','10',undefined,true)
      const command=async(accountId:string,action:string,payload:unknown,confirmed=false)=>{
        const ctx=await h.repository.read(h.principal.principalId,accountId)
        return {schemaVersion:'fams.account-command.v2',accountId,action,payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}
      }
      const act=async(accountId:string,action:string,payload:unknown,confirmed=false)=>h.service.mutate(h.principal,
        await command(accountId,action,payload,confirmed)) as Promise<any>
      const sourceAccount='account-a',targetAccount='account-b'
      const emptyReconciliation=async(accountId:string)=>({expectedObligationVersions:[],snapshot:null,
        coverage:{baselineSnapshotVersion:(await h.repository.read(h.principal.principalId,accountId)).snapshotVersion,
          sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]},
        events:[],cashProof:null,transferParts:[],transferLinks:[]})
      const confirmReconciliation=async(accountId:string,payload:unknown)=>{
        const draft=await act(accountId,'previewTransitionReconciliation',payload)
        return act(accountId,'confirmTransitionReconciliation',{draftId:draft.draft.id},true)
      }
      try{
        const pending=await acceptSyntheticInstance(h,sourceAccount,'buy',false)
        const policyDraft=await act(sourceAccount,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,
          policy:{...policy,fundingBatches:[],releaseRules:[]}})
        const accepted=await act(sourceAccount,'confirmTransitionPolicy',{draftId:policyDraft.draft.id},true)
        const intent=await act(sourceAccount,'previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:0,
          policyId:accepted.policy.id,policyVersion:1,supersedesPlanId:null,selection:[{kind:'transfer_intent',stepId:'transfer',
            targetAccountId:targetAccount,targetWorkbench:'tonghuashun',amount:'80',currency:'CNY',dependsOnStepIds:[]}]})
        const intentResult=await act(sourceAccount,'decideTransitionPlan',decide(intent,'accept_subset',['transfer']),true)
        const sourceBefore=await h.repository.read(h.principal.principalId,sourceAccount)
        const targetBefore=await h.repository.read(h.principal.principalId,targetAccount)
        const creditSnapshot=structuredClone(targetBefore.snapshot!)
        creditSnapshot.snapshotId='synthetic-credit-first';creditSnapshot.sourceSetSha256=hash('synthetic-credit-first')
        creditSnapshot.cash.availableAmount='180'
        const transferSource={sourceRef:'synthetic-transfer-receipts',sourceSha256:hash('synthetic-transfer-receipts'),
          asOf:h.service.clock().toISOString()}
        const credit=transferPartSchema.parse({...transferSource,transferRef:'paired-transfer',partId:'credit-one',rowId:'credit-one',
          transferNamespace:'synthetic-bank',direction:'credit',principalId:h.principal.principalId,accountId:targetAccount,
          counterpartyAccountId:sourceAccount,currency:'CNY',gross:'80',fee:'0',net:'80',occurredAt:h.service.clock().toISOString(),
          snapshotId:creditSnapshot.snapshotId,sourceSetSha256:creditSnapshot.sourceSetSha256,includedInBalance:true,
          withdrawableProofRef:'synthetic-withdrawable',fx:null,supersedesPartId:null,fundingBatchRef:null})
        const creditInput={...await emptyReconciliation(targetAccount),snapshot:creditSnapshot,transferParts:[credit],
          coverage:{baselineSnapshotVersion:targetBefore.snapshotVersion,sourceSetSha256:creditSnapshot.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],transitionRows:[],
            externalChanges:[{eventId:'named-cash-transfer',holdingId:null,kind:'cash_transfer',source:{...transferSource,rowId:credit.rowId},
              explanation:'synthetic named incoming bank transfer'}]}}
        const pristine=await h.repository.read(h.principal.principalId,targetAccount)
        await assert.rejects(confirmReconciliation(targetAccount,{...creditInput,transferParts:[],coverage:{...creditInput.coverage,
          externalChanges:[{eventId:'named-cash-transfer',holdingId:null,kind:'cash_transfer',source:{...transferSource,rowId:credit.rowId},
            explanation:'synthetic named incoming bank transfer'}]}}),/TRANSFER_PART_REQUIRED/)
        assert.deepEqual(await h.repository.read(h.principal.principalId,targetAccount),pristine)
        await assert.rejects(confirmReconciliation(targetAccount,{...creditInput,snapshot:{...creditSnapshot,
          cash:{...creditSnapshot.cash,asOf:'2026-11-22T10:00:00Z'}}}),/TRANSFER_TIME_MISMATCH/)
        await assert.rejects(confirmReconciliation(targetAccount,{...creditInput,transferParts:[credit,{...credit,partId:'same-row-new-id',
          sourceRef:'synthetic-source-alias'}]}),/SOURCE_IDENTITY_CONFLICT/)
        const restricted={...h.principal,accountIds:new Set([targetAccount])}
        const restrictedDraft:any=await h.service.mutate(restricted,await command(targetAccount,'previewTransitionReconciliation',creditInput))
        const firstReceipt:any=await h.service.mutate(restricted,await command(targetAccount,'confirmTransitionReconciliation',{draftId:restrictedDraft.draft.id},true))
        await assert.rejects(h.service.getTransition(restricted,sourceAccount),/ACCOUNT_MISMATCH/)
        const s1:any=await h.service.getTransition(h.principal,sourceAccount),t1:any=await h.service.getTransition(h.principal,targetAccount)
        assert.equal(s1.sharedCash.availableAmount,'100');assert.equal(s1.sharedCash.usableForTransition,null)
        assert.equal(t1.sharedCash.availableAmount,'180');assert.equal(t1.sharedCash.usableForTransition,'100')
        assert.deepEqual(await h.repository.read(h.principal.principalId,sourceAccount),sourceBefore)
        await assert.rejects(pending.command('decidePlan',{runId:pending.run.id,decision:'accepted'},true,true),/TRANSFER_SOURCE_DEBIT_UNRECONCILED/)
        const targetNow=await h.repository.read(h.principal.principalId,targetAccount)
        const repeated=await confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferParts:[credit]})
        assert.equal(repeated.reconciliation.id,firstReceipt.reconciliation.id)
        assert.deepEqual(await h.repository.read(h.principal.principalId,targetAccount),targetNow)
        assert.equal((await h.repository.entities(h.principal.principalId,targetAccount,'transition-transfer-part')).length,1)
        await assert.rejects(confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferParts:[{
          ...credit,partId:'old-row-new-alias',sourceRef:'other-alias'}]}),/SOURCE_IDENTITY_CONFLICT/)
        for(const correction of [{includedInBalance:false},{gross:'20',net:'20'}]){
          await assert.rejects(confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferParts:[{
            ...credit,...correction,partId:'unsafe-credit-correction',supersedesPartId:credit.partId,
            sourceSha256:hash('new-correction-receipt'),rowId:'correction'}]}),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        }
        const sourceCurrent=await h.repository.read(h.principal.principalId,sourceAccount),debitSnapshot=structuredClone(sourceCurrent.snapshot!)
        debitSnapshot.snapshotId='synthetic-source-debit';debitSnapshot.sourceSetSha256=hash('synthetic-source-debit');debitSnapshot.cash.availableAmount='20'
        h.setClock(new Date(h.service.clock().getTime()+3000))
        debitSnapshot.cash.asOf=new Date(Date.parse(debitSnapshot.asOf)+1000).toISOString()
        const debit=transferPartSchema.parse({...credit,direction:'debit',partId:'debit-one',rowId:'debit-one',accountId:sourceAccount,
          counterpartyAccountId:targetAccount,snapshotId:debitSnapshot.snapshotId,sourceSetSha256:debitSnapshot.sourceSetSha256})
        const futureRecorded=structuredClone(debitSnapshot)
        futureRecorded.snapshotId='source-future-recorded';futureRecorded.sourceSetSha256=hash(futureRecorded.snapshotId)
        futureRecorded.asOf=futureRecorded.cash.asOf
        futureRecorded.recordedAt=new Date(h.service.clock().getTime()+1000).toISOString()
        const futureDebit={...debit,snapshotId:futureRecorded.snapshotId,sourceSetSha256:futureRecorded.sourceSetSha256}
        const beforeFutureSource=await h.repository.read(h.principal.principalId,sourceAccount)
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),snapshot:futureRecorded,
          transferParts:[futureDebit],coverage:{baselineSnapshotVersion:beforeFutureSource.snapshotVersion,
            sourceSetSha256:futureRecorded.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},
            originalRows:[],transitionRows:[],externalChanges:[]}}),/FUTURE_ACCOUNT_FACT/)
        h.setClock(new Date(h.service.clock().getTime()+2000))
        assert.deepEqual(await h.repository.read(h.principal.principalId,sourceAccount),beforeFutureSource)
        assert.equal((await h.repository.entities(h.principal.principalId,sourceAccount,'transition-transfer-part')).length,0)
        assert.equal((await h.service.getTransition(h.principal,targetAccount)).sharedCash.usableForTransition,'100')
        await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),snapshot:debitSnapshot,transferParts:[debit],
          coverage:{baselineSnapshotVersion:sourceCurrent.snapshotVersion,sourceSetSha256:debitSnapshot.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],transitionRows:[],externalChanges:[]}})
        assert.deepEqual(await h.repository.read(h.principal.principalId,targetAccount),targetNow)
        const sourceAfter=await h.repository.read(h.principal.principalId,sourceAccount)
        const link={intentPlanId:intentResult.plan.id,intentStepId:'transfer',debit,credit,
          expectedSourceSnapshotVersion:sourceAfter.snapshotVersion,expectedTargetSnapshotVersion:targetNow.snapshotVersion}
        assert.equal((await h.service.getTransition(h.principal,sourceAccount)).sharedCash.usableForTransition,null)
        ;(h.service.sources.verifiedArtifacts as Map<string,string>).set(credit.withdrawableProofRef!,hash(transitionAvailabilityClaim(credit,targetNow)))
        const invalidLinkError=await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[link]})
          .then(()=>null,error=>error)
        assert.equal((await h.service.getTransition(h.principal,targetAccount)).sharedCash.usableForTransition,'100')
        assert.match(invalidLinkError instanceof Error?invalidLinkError.message:'',/TRANSFER_COVERAGE_REQUIRED/)
        ;(h.service.sources.verifiedArtifacts as Map<string,string>).delete(credit.withdrawableProofRef!)
        const repaired=structuredClone(sourceAfter.snapshot!)
        repaired.snapshotId='qualified-source-cash-repair';repaired.sourceSetSha256=hash(repaired.snapshotId)
        repaired.asOf=h.service.clock().toISOString();repaired.recordedAt=repaired.asOf
        await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),snapshot:repaired,coverage:{
          baselineSnapshotVersion:sourceAfter.snapshotVersion,sourceSetSha256:repaired.sourceSetSha256,
          factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},originalRows:[],transitionRows:[],externalChanges:[]}})
        const repairedSource=await h.repository.read(h.principal.principalId,sourceAccount)
        link.expectedSourceSnapshotVersion=repairedSource.snapshotVersion
        const sourceFacts=structuredClone(repairedSource.snapshot),targetFacts=structuredClone(targetNow.snapshot)
        const sourceBeforeWrong=await h.repository.read(h.principal.principalId,sourceAccount)
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[{
          ...link,credit:{...credit,partId:'unconfirmed-credit'}}]}),/TRANSFER_CONFIRMED_PART_REQUIRED/)
        assert.deepEqual(await h.repository.read(h.principal.principalId,sourceAccount),sourceBeforeWrong)
        const pendingLinkReceipt=await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[link]})
        assert.equal((await h.service.getTransition(h.principal,targetAccount)).sharedCash.usableForTransition,'100')
        ;(h.service.sources.verifiedArtifacts as Map<string,string>).set(credit.withdrawableProofRef!,
          hash(transitionAvailabilityClaim(credit,targetNow)))
        const linkReceipt=await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[link]})
        assert.notEqual(linkReceipt.reconciliation.id,pendingLinkReceipt.reconciliation.id)
        const s2:any=await h.service.getTransition(h.principal,sourceAccount),t2:any=await h.service.getTransition(h.principal,targetAccount)
        assert.equal(s2.sharedCash.usableForTransition,'20');assert.equal(t2.sharedCash.usableForTransition,'180')
        assert.deepEqual((await h.repository.read(h.principal.principalId,sourceAccount)).snapshot,sourceFacts)
        assert.deepEqual((await h.repository.read(h.principal.principalId,targetAccount)).snapshot,targetFacts)
        const counterpartReplay=await confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferLinks:[link]})
        assert.equal(counterpartReplay.reconciliation.id,linkReceipt.reconciliation.id)
        assert.equal((await h.repository.entities(h.principal.principalId,sourceAccount,'transition-transfer-link')).length,2)
        assert.equal((await h.repository.entities(h.principal.principalId,targetAccount,'transition-transfer-link')).length,0)
        const pairContexts=new Map([[sourceAccount,structuredClone(repairedSource)],[targetAccount,structuredClone(targetNow)]])
        const pairParts=[...await h.repository.entities<TransitionTransferRecord>(h.principal.principalId,sourceAccount,'transition-transfer-part'),
          ...await h.repository.entities<TransitionTransferRecord>(h.principal.principalId,targetAccount,'transition-transfer-part')]
        const pairLinks=await h.repository.entities<TransitionTransferLink>(h.principal.principalId,sourceAccount,'transition-transfer-link')
        const pairedCash=()=>projectTransitionCash({accountId:targetAccount,context:pairContexts.get(targetAccount)!,baseUsableAmount:'180',
          obligations:[],parts:pairParts,links:pairLinks,contexts:pairContexts,now:h.service.clock()})
        const originalRecorded=pairContexts.get(sourceAccount)!.snapshot!.recordedAt
        pairContexts.get(sourceAccount)!.snapshot!.recordedAt=new Date(Date.parse(sourceFacts!.cash.asOf)-1).toISOString()
        assert.equal(pairedCash().usableAmount,'100')
        pairContexts.get(sourceAccount)!.snapshot!.recordedAt=originalRecorded
        assert.equal(pairedCash().usableAmount,'180')
        const currentDebit={...debit,snapshotId:sourceFacts!.snapshotId,sourceSetSha256:sourceFacts!.sourceSetSha256}
        const overDebit={...currentDebit,partId:'over-debit',rowId:'over-debit',gross:'1',net:'1'}
        const overCredit={...credit,partId:'over-credit',rowId:'over-credit',gross:'1',net:'1'}
        await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferParts:[overDebit]})
        await confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferParts:[overCredit]})
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[{
          ...link,debit:overDebit,credit:overCredit}]}),/TRANSFER_INTENT_EXCEEDED/)
        const state=(await h.repository.read(h.principal.principalId,sourceAccount)).transitionManagement!
        const split=await act(sourceAccount,'previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:state.planHeadVersion,
          policyId:accepted.policy.id,policyVersion:1,supersedesPlanId:state.planHeadId,selection:[{kind:'transfer_intent',stepId:'split',
            targetAccountId:targetAccount,targetWorkbench:'tonghuashun',amount:'80',currency:'CNY',dependsOnStepIds:[]}]})
        const splitAccepted=await act(sourceAccount,'decideTransitionPlan',decide(split,'accept_subset',['split']),true)
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferLinks:[{
          ...link,intentPlanId:splitAccepted.plan.id,intentStepId:'split'}]}),/TRANSFER_INTENT_CONFLICT/)
        for(const suffix of ['a','b','c']){
          const amount=suffix==='c'?'1':'40'
          const d={...currentDebit,partId:'split-debit-'+suffix,rowId:'split-debit-'+suffix,gross:amount,net:amount,includedInBalance:false}
          const c={...credit,partId:'split-credit-'+suffix,rowId:'split-credit-'+suffix,gross:amount,net:amount,includedInBalance:false,withdrawableProofRef:null}
          await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferParts:[d]})
          await confirmReconciliation(targetAccount,{...await emptyReconciliation(targetAccount),transferParts:[c]})
          const payload={...await emptyReconciliation(sourceAccount),transferLinks:[{...link,intentPlanId:splitAccepted.plan.id,
            intentStepId:'split',debit:d,credit:c}]}
          if(suffix==='c')await assert.rejects(confirmReconciliation(sourceAccount,payload),/TRANSFER_INTENT_EXCEEDED/)
          else await confirmReconciliation(sourceAccount,payload)
        }
        assert.equal((await h.repository.entities(h.principal.principalId,sourceAccount,'transition-transfer-link')).length,4)
        const correctedDebit={...currentDebit,partId:'corrected-debit',rowId:'corrected-debit',supersedesPartId:debit.partId,
          sourceRef:'synthetic-corrected-debit',sourceSha256:hash('synthetic-corrected-debit')}
        const oldRows=await h.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',h.principal.principalId)
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),
          transferParts:[correctedDebit],transferLinks:[link]}),/TRANSFER_SUPERSESSION_CONFLICT/)
        assert.deepEqual(await h.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY accountId,kind,entityId',h.principal.principalId),oldRows)
        const earlier=new Date(Date.parse(debit.asOf)-1000).toISOString()
        await assert.rejects(confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferParts:[{
          ...correctedDebit,asOf:earlier,occurredAt:earlier}]}),/TRANSFER_SUPERSESSION_CONFLICT/)
        await confirmReconciliation(sourceAccount,{...await emptyReconciliation(sourceAccount),transferParts:[correctedDebit]})
        assert.equal((await h.service.getTransition(h.principal,targetAccount)).sharedCash.usableForTransition,'99')
        const correctedLink={...link,debit:correctedDebit}
        const relink=await act(sourceAccount,'previewTransitionReconciliation',{...await emptyReconciliation(sourceAccount),transferLinks:[correctedLink]})
        const confirmation=await command(sourceAccount,'confirmTransitionReconciliation',{draftId:relink.draft.id},true)
        const tables=['PlatformAccountContext','PlatformAccountEntity','PlatformAccountAudit','PlatformAccountCommand']
        const rows=async()=>Promise.all(tables.map(table=>h.client.$queryRawUnsafe(`SELECT * FROM ${table} WHERE principalId=? ORDER BY rowid`,h.principal.principalId)))
        const beforeFailed=await rows()
        const db:TransactionClient={
          $queryRawUnsafe:h.client.$queryRawUnsafe.bind(h.client),$executeRawUnsafe:h.client.$executeRawUnsafe.bind(h.client),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>h.client.$transaction(tx=>work({
            $queryRawUnsafe:tx.$queryRawUnsafe.bind(tx),
            $executeRawUnsafe:(sql:string,...args:any[])=>{if(sql.startsWith('INSERT INTO PlatformAccountAudit'))throw Error('SYNTHETIC_RELINK_AUDIT_FAILURE');return tx.$executeRawUnsafe(sql,...args)},
          })),
        }
        const broken=new TwoStrategyApplicationService(new AccountRepository(db),h.service.clock,h.sources,'synthetic_control')
        try{await assert.rejects(broken.mutate(h.principal,confirmation),/SYNTHETIC_RELINK_AUDIT_FAILURE/)}finally{await broken.close()}
        assert.deepEqual(await rows(),beforeFailed)
        await h.service.mutate(h.principal,confirmation)
        const allLinks=await h.repository.entities<any>(h.principal.principalId,sourceAccount,'transition-transfer-link')
        assert.equal(allLinks.length,5);assert.equal(allLinks[0].supersedesLinkId,allLinks.find(row=>row.reconciliationId===linkReceipt.reconciliation.id)!.id)
        assert.equal((await h.service.getTransition(h.principal,targetAccount)).sharedCash.usableForTransition,'179')
        assert.deepEqual((await h.repository.read(h.principal.principalId,sourceAccount)).snapshot,sourceFacts)
        assert.deepEqual((await h.repository.read(h.principal.principalId,targetAccount)).snapshot,targetFacts)
      }finally{await h.close()}
    })
    await asyncCheck('SB-07-correction-rejects-submillisecond-cash-rewind-before-first-consumption',async()=>{
      const q=await makeCandidateFixture('transition-cash-precise-watermark','10',undefined,true)
      const trusted=new Map(q.sources.verifiedArtifacts)
      const service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,verifiedArtifacts:trusted},'synthetic_control')
      const originalTime=q.service.clock().toISOString()
      q.setClock(new Date(q.service.clock().getTime()+1000))
      const send=async(action:string,payload:unknown,confirmed=false)=>{
        const ctx=await q.repository.read(q.principal.principalId,account)
        return service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
          idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
          confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
      }
      const makeSnapshot=async(id:string,amount:string,cashAt:string)=>{
        const snapshot=structuredClone((await q.repository.read(q.principal.principalId,account)).snapshot!)
        snapshot.snapshotId=id;snapshot.sourceSetSha256=hash(id);snapshot.asOf=q.service.clock().toISOString();snapshot.recordedAt=snapshot.asOf
        snapshot.cash={...snapshot.cash,availableAmount:amount,asOf:cashAt,sourceRef:'precise-bank-source'}
        return snapshot
      }
      const reconcile=async(snapshot:NonNullable<AccountContext['snapshot']>,transferParts:unknown[])=>{
        const ctx=await q.repository.read(q.principal.principalId,account)
        const payload={expectedObligationVersions:[],snapshot,events:[],cashProof:null,transferParts,transferLinks:[],coverage:{
          baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:snapshot.sourceSetSha256,
          factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete'},originalRows:[],transitionRows:[],externalChanges:[]}}
        const draft=await send('previewTransitionReconciliation',payload)
        return send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
      }
      try{
        const bank=await makeSnapshot('precise-original','260',originalTime)
        const original=transferPartSchema.parse({transferRef:'precise-credit',partId:'precise-original',transferNamespace:'synthetic-bank',
          direction:'credit',principalId:q.principal.principalId,accountId:account,counterpartyAccountId:'account-a',currency:'CNY',
          gross:'80',fee:'0',net:'80',occurredAt:originalTime,snapshotId:bank.snapshotId,sourceSetSha256:bank.sourceSetSha256,
          sourceRef:'precise-original',sourceSha256:hash('precise-original'),rowId:'precise-original',asOf:originalTime,
          includedInBalance:true,withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
        await reconcile(bank,[original])
        const beforeFuture=await q.repository.read(q.principal.principalId,account)
        const future=await makeSnapshot('precise-future-cash','260',new Date(q.service.clock().getTime()+86400000).toISOString())
        await assert.rejects(reconcile(future,[]),/FUTURE_ACCOUNT_FACT/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),beforeFuture)
        const early=originalTime.replace(/\.\d+Z$/,'.0001Z'),late=originalTime.replace(/\.\d+Z$/,'.0009Z')
        await reconcile(await makeSnapshot('precise-earlier-read','220',early),[])
        await reconcile(await makeSnapshot('precise-newer-read','300',late),[])
        const before=await q.repository.read(q.principal.principalId,account)
        const parent=(await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part'))[0]
        const rewind=await makeSnapshot('precise-rewind','220',early)
        const corrected=transferPartSchema.parse({...original,partId:'precise-corrected',rowId:'precise-corrected',sourceRef:'precise-correction',
          sourceSha256:hash('precise-correction'),supersedesPartId:original.partId,gross:'40',net:'40',snapshotId:rewind.snapshotId,
          sourceSetSha256:rewind.sourceSetSha256,asOf:q.service.clock().toISOString()})
        trusted.set(corrected.sourceRef,hash(transitionTransferCorrectionClaim(parent,corrected,before,{snapshot:rewind})))
        await assert.rejects(reconcile(rewind,[corrected]),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-transfer-part')).length,1)
        await reconcile(await makeSnapshot('precise-rewound-baseline','300',early),[])
        const rewound=await q.repository.read(q.principal.principalId,account)
        const replayCash=await makeSnapshot('precise-rewind-after-baseline','220',early)
        const replayPart=transferPartSchema.parse({...corrected,snapshotId:replayCash.snapshotId,sourceSetSha256:replayCash.sourceSetSha256})
        trusted.set(replayPart.sourceRef,hash(transitionTransferCorrectionClaim(parent,replayPart,rewound,{snapshot:replayCash})))
        await assert.rejects(reconcile(replayCash,[replayPart]),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),rewound)
        await reconcile(await makeSnapshot('precise-restored-current-baseline','300',late),[])
        let latest=await q.repository.read(q.principal.principalId,account)
        q.setClock(new Date(q.service.clock().getTime()+2000))
        const qualifiedCashAt=new Date(q.service.clock().getTime()-1000).toISOString()
        const cutoff=new Date(q.service.clock().getTime()-2000).toISOString()
        const invalidAfter=await makeSnapshot('cash-after-own-snapshot-cutoff','260',qualifiedCashAt)
        invalidAfter.asOf=cutoff;invalidAfter.recordedAt=cutoff
        const invalidPart=transferPartSchema.parse({...corrected,snapshotId:invalidAfter.snapshotId,
          sourceSetSha256:invalidAfter.sourceSetSha256,asOf:q.service.clock().toISOString()})
        trusted.set(invalidPart.sourceRef,hash(transitionTransferCorrectionClaim(parent,invalidPart,latest,{snapshot:invalidAfter})))
        await assert.rejects(reconcile(invalidAfter,[invalidPart]),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),latest)
        const invalidBefore=await makeSnapshot('anomalous-observed-cash-baseline','300',qualifiedCashAt)
        invalidBefore.asOf=cutoff;invalidBefore.recordedAt=cutoff
        await reconcile(invalidBefore,[])
        const anomalous=await q.repository.read(q.principal.principalId,account)
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,null)
        const forwardTime=qualifiedCashAt.replace(/\.\d+Z$/,'.0001Z')
        const validAfter=await makeSnapshot('valid-after-anomalous-before','260',forwardTime)
        const validPart=transferPartSchema.parse({...invalidPart,snapshotId:validAfter.snapshotId,sourceSetSha256:validAfter.sourceSetSha256})
        trusted.set(validPart.sourceRef,hash(transitionTransferCorrectionClaim(parent,validPart,anomalous,{snapshot:validAfter})))
        await assert.rejects(reconcile(validAfter,[validPart]),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),anomalous)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-transfer-part')).length,1)
        await reconcile(await makeSnapshot('qualified-restored-baseline','300',qualifiedCashAt),[])
        latest=await q.repository.read(q.principal.principalId,account)
        const forward=await makeSnapshot('precise-forward-drop','260',forwardTime)
        const allowed=transferPartSchema.parse({...corrected,snapshotId:forward.snapshotId,sourceSetSha256:forward.sourceSetSha256})
        trusted.set(allowed.sourceRef,hash(transitionTransferCorrectionClaim(parent,allowed,latest,{snapshot:forward})))
        await reconcile(forward,[allowed])
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,'220')
      }finally{await service.close();await q.close()}
    })
    await asyncCheck('SB-07-correction-requires-specific-cash-claim-and-consumes-drop-only-once',async()=>{
      const q=await makeCandidateFixture('transition-correction-cash-proof','10',undefined,true)
      const refs:Array<{ref:string;sha256:string}>=[]
      const service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[{
        principalId:q.principal.principalId,accountId:account,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
        validUntil:Date.parse('2026-12-31T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:refs,
      }]},'synthetic_control')
      try{
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const current=await q.repository.read(q.principal.principalId,account)
          return service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,
            payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:current.snapshotVersion,
            expectedSliceVersion:current.sliceVersion,confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const input=async(snapshot:NonNullable<AccountContext['snapshot']>|null,transferParts:unknown[])=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return {expectedObligationVersions:[],snapshot,events:[],cashProof:null,transferParts,transferLinks:[],coverage:{
            baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:snapshot?.sourceSetSha256??null,
            factCoverage:snapshot?{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}:null,
            originalRows:[],transitionRows:[],externalChanges:[]}}
        }
        const reconcile=async(payload:unknown)=>{
          const draft=await send('previewTransitionReconciliation',payload)
          return send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        }
        const seed=await q.repository.read(q.principal.principalId,account),bank=structuredClone(seed.snapshot!)
        bank.snapshotId='two-credits-bank';bank.sourceSetSha256=hash(bank.snapshotId);bank.cash.availableAmount='260'
        const originals=['one','two'].map(suffix=>transferPartSchema.parse({transferRef:'correction-'+suffix,partId:'credit-'+suffix,
          transferNamespace:'synthetic-bank',direction:'credit',principalId:q.principal.principalId,accountId:account,counterpartyAccountId:'account-a',
          currency:'CNY',gross:'80',fee:'0',net:'80',occurredAt:q.service.clock().toISOString(),snapshotId:bank.snapshotId,
          sourceSetSha256:bank.sourceSetSha256,sourceRef:'credit-'+suffix,sourceSha256:hash('credit-'+suffix),rowId:'credit-'+suffix,
          asOf:q.service.clock().toISOString(),includedInBalance:true,withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null}))
        refs.push(...originals.map(part=>({ref:part.sourceRef,sha256:hash(part)})))
        await reconcile(await input(bank,originals))
        const before=await q.repository.read(q.principal.principalId,account),after=structuredClone(before.snapshot!)
        after.snapshotId='correction-cash-drop-40';after.sourceSetSha256=hash(after.snapshotId);after.cash.availableAmount='220'
        const corrected=originals.map(part=>transferPartSchema.parse({...part,partId:part.partId+'-corrected',rowId:part.rowId+'-corrected',
          sourceRef:part.sourceRef+'-corrected',sourceSha256:hash(part.sourceRef+'-corrected'),supersedesPartId:part.partId,
          gross:'40',net:'40',snapshotId:after.snapshotId,sourceSetSha256:after.sourceSetSha256}))
        refs.push(...corrected.map(part=>({ref:part.sourceRef,sha256:hash(part)})))
        await assert.rejects(reconcile(await input(after,[corrected[0]])),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        const parents=await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part')
        for(const part of corrected){
          const parent=parents.find(row=>row.part.partId===part.supersedesPartId)!
          refs.find(row=>row.ref===part.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(parent,part,before,{snapshot:after}))
        }
        await assert.rejects(reconcile(await input(after,corrected)),/TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-transfer-part')).length,2)
        const result:any=await reconcile(await input(after,[corrected[0]]))
        const current=await q.repository.read(q.principal.principalId,account)
        assert.equal(current.snapshot!.cash.availableAmount,'220')
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,'100')
        const records=await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part')
        assert.equal(records.length,3);assert.equal(records.find(row=>row.part.partId===corrected[0].partId)!.correctionCashProof?.releasedProtection,'40')
        const replay:any=await reconcile(await input(null,[corrected[0]]))
        assert.equal(replay.reused,true);assert.equal(replay.reconciliation.id,result.reconciliation.id)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),current)
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const later=structuredClone(current.snapshot!)
        later.snapshotId='later-independent-cash';later.sourceSetSha256=hash(later.snapshotId)
        later.asOf=q.service.clock().toISOString();later.recordedAt=later.asOf
        later.cash={...later.cash,availableAmount:'300',sourceRef:'independent-later-bank'}
        await reconcile(await input(later,[]))
        const newer=await q.repository.read(q.principal.principalId,account)
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const alias=structuredClone(newer.snapshot!)
        alias.snapshotId='outer-alias-of-consumed-cash';alias.sourceSetSha256=hash(alias.snapshotId)
        alias.asOf=q.service.clock().toISOString();alias.recordedAt=alias.asOf;alias.cash=structuredClone(current.snapshot!.cash)
        const second=transferPartSchema.parse({...corrected[1],snapshotId:alias.snapshotId,sourceSetSha256:alias.sourceSetSha256,
          asOf:q.service.clock().toISOString()})
        const secondParent=parents.find(row=>row.part.partId===second.supersedesPartId)!
        refs.find(row=>row.ref===second.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(secondParent,second,newer,{snapshot:alias}))
        await assert.rejects(reconcile(await input(alias,[second])),/TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED|TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),newer)
        const zoneAlias=structuredClone(alias)
        zoneAlias.snapshotId='timezone-alias-of-consumed-cash';zoneAlias.sourceSetSha256=hash(zoneAlias.snapshotId)
        zoneAlias.cash.asOf=new Date(Date.parse(alias.cash.asOf)+8*3600000).toISOString().slice(0,-1)+'+08:00'
        assert.equal(Date.parse(zoneAlias.cash.asOf),Date.parse(alias.cash.asOf))
        const zoneSecond=transferPartSchema.parse({...second,snapshotId:zoneAlias.snapshotId,sourceSetSha256:zoneAlias.sourceSetSha256})
        refs.find(row=>row.ref===zoneSecond.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(secondParent,zoneSecond,newer,{snapshot:zoneAlias}))
        await assert.rejects(reconcile(await input(zoneAlias,[zoneSecond])),/TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED|TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),newer)
        const changedFields=structuredClone(zoneAlias)
        changedFields.snapshotId='same-reading-different-cash-fields';changedFields.sourceSetSha256=hash(changedFields.snapshotId)
        changedFields.cash.inTransitAmount='1'
        const changedSecond=transferPartSchema.parse({...zoneSecond,snapshotId:changedFields.snapshotId,sourceSetSha256:changedFields.sourceSetSha256})
        refs.find(row=>row.ref===changedSecond.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(secondParent,changedSecond,newer,{snapshot:changedFields}))
        await assert.rejects(reconcile(await input(changedFields,[changedSecond])),/TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),newer)
        refs.find(row=>row.ref===zoneSecond.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(secondParent,zoneSecond,newer,{snapshot:zoneAlias}))
        const firstRecord=records.find(row=>row.part.partId===corrected[0].partId)!,legacy=structuredClone(firstRecord)
        delete legacy.correctionCashProof!.cashSourceKeyVersion
        legacy.correctionCashProof!.cashSourceKey=hash([q.principal.principalId,account,legacy.cashMaterialSha256])
        let missingHistoricalCash=false,legacyReads=0
        const legacyRead=(tx:SqlClient):SqlClient=>({
          $queryRawUnsafe:async<T=unknown>(sql:string,...args:any[]):Promise<T>=>{
            const value=await tx.$queryRawUnsafe<T>(sql,...args)
            if(sql.startsWith('SELECT kind,dataJson FROM PlatformAccountEntity')&&Array.isArray(value))
              return value.map(row=>{
                if(row.kind!=='transition-transfer-part')return row
                const part=JSON.parse(row.dataJson)
                if(part.id!==legacy.id)return row
                legacyReads++
                return {...row,dataJson:JSON.stringify({...part,correctionCashProof:legacy.correctionCashProof,
                  cashMaterialSha256:missingHistoricalCash?hash('synthetic-missing-historical-cash'):legacy.cashMaterialSha256})}
              }) as T
            return value
          },
          $executeRawUnsafe:(sql:string,...args:any[])=>tx.$executeRawUnsafe(sql,...args),
        })
        const legacyDb:TransactionClient={...legacyRead(q.client),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>q.client.$transaction(tx=>work(legacyRead(tx)))}
        const legacyService=new TwoStrategyApplicationService(new AccountRepository(legacyDb),q.service.clock,service.sources,'synthetic_control')
        const previewLegacy=async()=>{
          const payload=await input(zoneAlias,[zoneSecond])
          return legacyService.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,
            action:'previewTransitionReconciliation',payload,payloadSha256:hash(payload),idempotencyKey:randomUUID(),
            expectedSnapshotVersion:newer.snapshotVersion,expectedSliceVersion:newer.sliceVersion,confirmation:null})
        }
        try{
          await assert.rejects(previewLegacy(),/TRANSFER_CORRECTION_CASH_PROOF_ALREADY_CONSUMED/)
          assert(legacyReads>0);legacyReads=0
          missingHistoricalCash=true
          await assert.rejects(previewLegacy(),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
          assert(legacyReads>0)
        }finally{await legacyService.close()}
        assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'transition-transfer-part',firstRecord.id),firstRecord)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),newer)
        const independent=structuredClone(alias)
        independent.snapshotId='independent-new-cash-source';independent.sourceSetSha256=hash(independent.snapshotId)
        independent.cash={...independent.cash,availableAmount:'260',sourceRef:'independent-bank-correction-two',asOf:q.service.clock().toISOString()}
        const allowed=transferPartSchema.parse({...second,snapshotId:independent.snapshotId,sourceSetSha256:independent.sourceSetSha256})
        refs.find(row=>row.ref===allowed.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(parents.find(row=>row.id!==secondParent.id)!,allowed,newer,{snapshot:independent}))
        await assert.rejects(reconcile(await input(independent,[allowed])),/TRANSFER_CORRECTION_CASH_PROOF_REQUIRED/)
        refs.find(row=>row.ref===allowed.sourceRef)!.sha256=hash(transitionTransferCorrectionClaim(secondParent,allowed,newer,{snapshot:independent}))
        await reconcile(await input(independent,[allowed]))
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,'180')
        const anchored=await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part')
        assert.equal(anchored.find(row=>row.part.partId===corrected[0].partId)!.correctionCashProof!.cashSourceCapacity,'40')
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const batchBase=structuredClone((await q.repository.read(q.principal.principalId,account)).snapshot!)
        batchBase.snapshotId='shared-drop-baseline';batchBase.sourceSetSha256=hash(batchBase.snapshotId)
        batchBase.asOf=q.service.clock().toISOString();batchBase.recordedAt=batchBase.asOf
        batchBase.cash={...batchBase.cash,availableAmount:'420',sourceRef:'shared-drop-baseline-bank',asOf:batchBase.asOf}
        const batchParts=['A','B'].map(suffix=>transferPartSchema.parse({...originals[0],transferRef:'shared-drop-'+suffix,
          partId:'shared-drop-'+suffix,rowId:'shared-drop-'+suffix,sourceRef:'shared-drop-'+suffix,sourceSha256:hash('shared-drop-'+suffix),
          snapshotId:batchBase.snapshotId,sourceSetSha256:batchBase.sourceSetSha256,occurredAt:batchBase.asOf,asOf:batchBase.asOf}))
        refs.push(...batchParts.map(part=>({ref:part.sourceRef,sha256:hash(part)})))
        await reconcile(await input(batchBase,batchParts))
        const batchBefore=await q.repository.read(q.principal.principalId,account)
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const batchCash=structuredClone(batchBefore.snapshot!)
        batchCash.snapshotId='shared-real-drop-80';batchCash.sourceSetSha256=hash(batchCash.snapshotId)
        batchCash.asOf=q.service.clock().toISOString();batchCash.recordedAt=batchCash.asOf
        batchCash.cash={...batchCash.cash,availableAmount:'340',sourceRef:'shared-drop-80-bank',asOf:batchCash.asOf}
        const batchParents=await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part')
        const batchCorrections=batchParts.map(part=>transferPartSchema.parse({...part,partId:part.partId+'-corrected',rowId:part.rowId+'-corrected',
          sourceRef:part.sourceRef+'-corrected',sourceSha256:hash(part.sourceRef+'-corrected'),supersedesPartId:part.partId,gross:'40',net:'40',
          snapshotId:batchCash.snapshotId,sourceSetSha256:batchCash.sourceSetSha256,asOf:batchCash.asOf}))
        for(const part of batchCorrections){
          const parent=batchParents.find(row=>row.part.partId===part.supersedesPartId)!
          refs.push({ref:part.sourceRef,sha256:hash(transitionTransferCorrectionClaim(parent,part,batchBefore,{snapshot:batchCash}))})
        }
        await reconcile(await input(batchCash,batchCorrections))
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,'180')
        const batchRecords=(await q.repository.entities<TransitionTransferRecord>(q.principal.principalId,account,'transition-transfer-part'))
          .filter(row=>batchCorrections.some(part=>part.partId===row.part.partId))
        assert.equal(batchRecords.length,2)
        assert(batchRecords.every(row=>row.correctionCashProof?.cashSourceCapacity==='80'&&row.correctionCashProof.releasedProtection==='40'))
      }finally{await service.close();await q.close()}
    })
    await asyncCheck('SB-08-trusted-first-transfer-source-cannot-use-old-snapshot-wire',async()=>{
      const q=await makeCandidateFixture('transition-trusted-first-transfer','10',undefined,true)
      let service:InstanceType<typeof TwoStrategyApplicationService>|null=null
      try{
        const original=await q.repository.read(q.principal.principalId,account),next=structuredClone(original.snapshot!)
        next.snapshotId='trusted-first-credit';next.sourceSetSha256=hash(next.snapshotId);next.cash.availableAmount='180'
        const part=transferPartSchema.parse({transferRef:'trusted-credit',partId:'trusted-credit-row',transferNamespace:'synthetic-bank',direction:'credit',
          principalId:q.principal.principalId,accountId:account,counterpartyAccountId:'account-a',currency:'CNY',gross:'80',fee:'0',net:'80',
          occurredAt:q.service.clock().toISOString(),snapshotId:next.snapshotId,sourceSetSha256:next.sourceSetSha256,
          sourceRef:'trusted-first-credit',sourceSha256:hash('trusted-first-credit'),rowId:'trusted-credit-row',asOf:q.service.clock().toISOString(),
          includedInBalance:true,withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
        service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[{
          principalId:q.principal.principalId,accountId:account,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
          validUntil:Date.parse('2026-11-23T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],
          executionRefs:[{ref:part.sourceRef,sha256:hash(part),factKind:'cash_transfer',snapshotSourceSetSha256:next.sourceSetSha256}],
        },{
          principalId:q.principal.principalId,accountId:account,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
          validUntil:Date.parse('2027-01-01T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:[],
        }]},'synthetic_control')
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return service!.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const unified={expectedObligationVersions:[],snapshot:next,coverage:{baselineSnapshotVersion:original.snapshotVersion,
          sourceSetSha256:next.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'},
          originalRows:[],transitionRows:[],externalChanges:[]},events:[],cashProof:null,transferParts:[] as typeof part[],transferLinks:[]}
        await assert.rejects(send('previewTransitionReconciliation',unified),/TRANSFER_PART_REQUIRED/)
        q.setClock(new Date('2026-11-23T00:00:00Z'))
        const activeService=service
        service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[{
          principalId:q.principal.principalId,accountId:account,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
          validUntil:Date.parse('2027-01-01T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:[],
        }]},'synthetic_control')
        try{
          const old=await send('previewFacts',{snapshot:next,reconciliation:{rows:[]},coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}})
          await assert.rejects(send('confirmFacts',{draftId:old.draft.id},true),/TRANSITION_RECONCILIATION_REQUIRED/)
          await assert.rejects(send('previewTransitionReconciliation',unified),/TRANSFER_PART_REQUIRED/)
          await assert.rejects(send('previewTransitionReconciliation',{...unified,transferParts:[part]}),/TRANSFER_PART_SOURCE_REQUIRED/)
          assert.deepEqual(await q.repository.read(q.principal.principalId,account),original)
        }finally{await service.close();service=activeService}
        const grants=activeService.sources.factSources!
        await service.close()
        service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[
          {...grants[0],effectiveFrom:q.service.clock().toISOString(),validUntil:Date.parse('2027-01-01T00:00:00Z')},grants[1],
        ]},'synthetic_control')
        unified.transferParts=[part]
        const complete=await send('previewTransitionReconciliation',unified)
        await send('confirmTransitionReconciliation',{draftId:complete.draft.id},true)
        assert.equal((await service.getTransition(q.principal,account)).sharedCash.usableForTransition,'100')
        const confirmed=await q.repository.read(q.principal.principalId,account),refresh=structuredClone(confirmed.snapshot!)
        q.setClock(new Date(q.service.clock().getTime()+1000))
        refresh.snapshotId='ordinary-cash-metadata-refresh';refresh.sourceSetSha256=hash(refresh.snapshotId)
        refresh.asOf=q.service.clock().toISOString();refresh.recordedAt=refresh.asOf;refresh.cash.asOf=refresh.asOf
        refresh.cash.sourceRef='ordinary-current-cash'
        const ordinary=await send('previewFacts',{snapshot:refresh,reconciliation:{rows:[]},coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'}})
        await send('confirmFacts',{draftId:ordinary.draft.id},true)
        assert.equal((await q.repository.read(q.principal.principalId,account)).snapshot!.cash.availableAmount,'180')
      }finally{await service?.close();await q.close()}
    })
    await asyncCheck('SB-07-two-connection-read-snapshot-does-not-mix-consumed-reservation-with-old-bank',async()=>{
      const {PrismaClient}=await import('@prisma/client')
      const reader=new PrismaClient({datasources:{db:{url:'file:/work/candidate/transition-read-race.db'}}})
      const writer=new PrismaClient({datasources:{db:{url:'file:/work/candidate/transition-read-race.db'}}})
      let service:InstanceType<typeof TwoStrategyApplicationService>|null=null
      try{
        await reader.$queryRawUnsafe('PRAGMA journal_mode=WAL')
        const store=new AccountRepository(reader),ctx=context()
        await store.initialize()
        await reader.$executeRawUnsafe('INSERT INTO PlatformAccountContext(principalId,accountId,revision,dataJson) VALUES(?,?,?,?)',
          principal,accountId,ctx.revision,JSON.stringify(ctx))
        const reservation={id:'race-reservation',runId:'race-run',status:'active',remainingCash:'80',
          legs:[{id:'race-leg',instrumentId:'asset',holdingId:'h',allocationSliceId:null,direction:'buy',quantity:'10',price:'8',amount:'80',fee:'0',sourceRef:source.sourceRef}],
          remainingCashByLeg:{'race-leg':'80'},filledQuantities:{},settledQuantities:{},cancelledLegs:[],appliedFillIds:[],submittedLegs:[],
          expiresAt:'2026-11-30T07:00:00Z',createdAt:now}
        await store.put(reader,principal,accountId,'reservation',reservation.id,reservation)
        let interleaved=false,committed=false,writerWork:Promise<unknown>|null=null
        const db:TransactionClient={
          $queryRawUnsafe:reader.$queryRawUnsafe.bind(reader),$executeRawUnsafe:reader.$executeRawUnsafe.bind(reader),
          $transaction:<T>(work:(tx:SqlClient)=>Promise<T>)=>reader.$transaction(tx=>work({
            $executeRawUnsafe:tx.$executeRawUnsafe.bind(tx),
            $queryRawUnsafe:async<U=unknown>(query:string,...args:any[])=>{
              const value=await tx.$queryRawUnsafe<U>(query,...args)
              if(!interleaved&&query==='SELECT dataJson FROM PlatformAccountContext WHERE principalId=? AND accountId=?'){
                interleaved=true
                writerWork=writer.$transaction(async changed=>{
                  const next=structuredClone(ctx);next.revision++;next.snapshotVersion++;next.snapshot!.cash.availableAmount='20'
                  await changed.$executeRawUnsafe('UPDATE PlatformAccountContext SET revision=?,dataJson=? WHERE principalId=? AND accountId=?',
                    next.revision,JSON.stringify(next),principal,accountId)
                  await store.put(changed,principal,accountId,'reservation',reservation.id,{...reservation,status:'settled',remainingCash:'0',remainingCashByLeg:{'race-leg':'0'}})
                }).then(value=>{committed=true;return value})
                await new Promise(resolve=>setTimeout(resolve,25))
                assert.equal(committed,false,'current SQLite interactive read transaction must retain its snapshot/write exclusion')
              }
              return value
            },
          })),
        }
        const user={principalId:principal,accountIds:new Set([accountId]),scopes:new Set(['platform:read'])}
        service=new TwoStrategyApplicationService(new AccountRepository(db),()=>new Date(now),undefined,'synthetic_control')
        const old=await service.getTransition(user,accountId)
        assert(interleaved);assert.equal(old.sharedCash.availableAmount,'100');assert.equal(old.sharedCash.reservedAmount,'80')
        assert.equal(old.sharedCash.usableForTransition,'20')
        await writerWork;assert.equal(committed,true)
        const fresh=await service.getTransition(user,accountId)
        assert.equal(fresh.sharedCash.availableAmount,'20');assert.equal(fresh.sharedCash.reservedAmount,'0')
        assert.equal(fresh.sharedCash.usableForTransition,'20')
      }finally{await service?.close();await reader.$disconnect();await writer.$disconnect()}
    })
    await asyncCheck('SB-07-original-decide-accepts-seven-after-covered-freeze-three-not-eight',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
      const {instanceView:projectInstance}=await import('../../src/platform/account-context/instances.js')
      const q=await makeCandidateFixture('transition-original-sell-freeze','10',undefined,true)
      const service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,
        recalculateModified:(_ctx,original,legs)=>({...original,engineOutput:{...original.engineOutput,legs},
          executionTerms:original.executionTerms.map(term=>({...term,feeAmount:legs.find(leg=>leg.instrumentId===term.instrumentId)?.fee??term.feeAmount}))}),
      },'synthetic_control')
      try{
        const pending=await acceptSyntheticInstance(q,account,'sell',false)
        const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            ...(instanceAction?{instanceId:pending.instance.instanceId,expectedInstancePolicyVersion:pending.instance.policyVersion}:{}),
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const leg={...pending.run.advice.legs[0],quantity:'3',amount:'18'}
        await send('decidePlan',{runId:pending.run.id,decision:'modified',legs:[leg]},true,true)
        const before=await q.repository.read(q.principal.principalId,account),next=structuredClone(before.snapshot!)
        next.snapshotId='original-frozen-three';next.sourceSetSha256=hash(next.snapshotId)
        next.holdings[0].sellableQuantity='7';next.holdings[0].frozenQuantity='3'
        next.pendingOrders=[{orderId:'original-sell-order',holdingId:'holding-1',direction:'sell',quantity:'3',amount:'18',status:'submitted'}]
        const facts=await send('previewFacts',{snapshot:next,reconciliation:{rows:[{reservationId:pending.run.id,legId:leg.id,
          instanceId:pending.instance.instanceId,brokerOrderId:'original-sell-order',eventId:'original-sell-submit',coverageKind:'open_order',
          coveredGross:'18',coveredFee:'0',coveredQuantity:'3',occurredAt:next.asOf,evidenceRef:'synthetic-original-frozen'}]},
          coverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'}})
        await send('confirmFacts',{draftId:facts.draft.id},true)
        const current=await q.repository.read(q.principal.principalId,account),view=projectInstance(current,pending.instance)
        const valuation=structuredClone(before.valuation!)
        valuation.snapshotId=current.snapshot!.snapshotId
        valuation.rows=valuation.rows.map(row=>({...row,expectedHoldingVersion:current.snapshot!.holdings.find(h=>h.holdingId===row.holdingId)!.version}))
        const marked=await send('previewValuation',valuation);await send('confirmValuation',{draftId:marked.draft.id},true)
        const key=planningEvidenceKey(view),evidence=structuredClone(q.sources.evidence.get(planningEvidenceKey(projectInstance(before,pending.instance)))!)
        evidence.snapshotHash=hash(view.snapshot);evidence.risk.snapshotId=view.snapshot!.snapshotId;evidence.engineOutput.inputHash=hash(view.snapshot)
        evidence.engineOutput.legs=evidence.engineOutput.legs.map(row=>({...row,quantity:'7',amount:'42'}))
        evidence.sourceSha256=hash('synthetic-seven-after-freeze')
        evidence.instanceScope={...evidence.instanceScope!,snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment)}
        q.sources.evidence.set(key,evidence)
        const started=await send('startRun',{strategyKey:pending.instance.strategyKey},false,true)
        let run:any
        for(let i=0;i<100;i++){
          run=(await service.getRunV2(q.principal,account,pending.instance.instanceId,started.runId)).run
          if(!['queued','running'].includes(run.status))break
          await new Promise(resolve=>setTimeout(resolve,25))
        }
        assert.equal(run.status,'succeeded',JSON.stringify(run.blockers))
        await assert.rejects(send('decidePlan',{runId:run.id,decision:'modified',legs:[{...run.advice.legs[0],quantity:'8',amount:'48'}]},true,true))
        await send('decidePlan',{runId:run.id,decision:'accepted'},true,true)
        const reservations=await q.repository.entities<any>(q.principal.principalId,account,'reservation')
        assert.deepEqual(reservations.map(row=>row.legs[0].quantity).sort(),['3','7'])
      }finally{await service.close();await q.close()}
    })
    await asyncCheck('SB-07-original-buy-reserve-thirty-and-transfer-forty-allow-thirty-not-thirty-one',async()=>{
      const {acceptSyntheticInstance}=await import('./sb-transition-fixture.js')
      const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
      const {instanceView}=await import('../../src/platform/account-context/instances.js')
      const q=await makeCandidateFixture('transition-original-cash-capacity','10',undefined,true)
      const service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,
        recalculateModified:(_ctx,original,legs)=>({...original,engineOutput:{...original.engineOutput,legs},
          executionTerms:original.executionTerms.map(term=>({...term,feeAmount:legs.find(leg=>leg.instrumentId===term.instrumentId)?.fee??term.feeAmount}))}),
      },'synthetic_control')
      try{
        const pending=await acceptSyntheticInstance(q,account,'buy',false)
        const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            ...(instanceAction?{instanceId:pending.instance.instanceId,expectedInstancePolicyVersion:pending.instance.policyVersion}:{}),
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        await send('decidePlan',{runId:pending.run.id,decision:'modified',legs:[{...pending.run.advice.legs[0],quantity:'5',amount:'30'}]},true,true)
        const ctx=await q.repository.read(q.principal.principalId,account)
        const part=transferPartSchema.parse({transferRef:'pending-forty',partId:'pending-forty',transferNamespace:'synthetic-bank',direction:'debit',
          principalId:q.principal.principalId,accountId:account,counterpartyAccountId:null,currency:'CNY',gross:'40',fee:'0',net:'40',
          occurredAt:q.service.clock().toISOString(),snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
          sourceRef:'pending-forty',sourceSha256:hash('pending-forty'),rowId:'pending-forty',asOf:q.service.clock().toISOString(),
          includedInBalance:false,withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
        const transfer=await send('previewTransitionReconciliation',{expectedObligationVersions:[],snapshot:null,coverage:{baselineSnapshotVersion:ctx.snapshotVersion,
          sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]},events:[],cashProof:null,transferParts:[part],transferLinks:[]})
        await send('confirmTransitionReconciliation',{draftId:transfer.draft.id},true)
        const cash=(await service.getTransition(q.principal,account)).sharedCash
        assert.equal(cash.availableAmount,'100');assert.equal(cash.reservedAmount,'30');assert.equal(cash.usableForTransition,'30')
        const view=instanceView(ctx,pending.instance),key=planningEvidenceKey(view),evidence=structuredClone(q.sources.evidence.get(key)!)
        evidence.engineOutput.legs=evidence.engineOutput.legs.map(leg=>({...leg,quantity:'5',amount:'30'}))
        evidence.sourceSha256=hash('synthetic-thirty-cash-after-reserve-and-transfer');q.sources.evidence.set(key,evidence)
        const started=await send('startRun',{strategyKey:pending.instance.strategyKey},false,true)
        let run:any
        for(let i=0;i<100;i++){
          run=(await service.getRunV2(q.principal,account,pending.instance.instanceId,started.runId)).run
          if(!['queued','running'].includes(run.status))break
          await new Promise(resolve=>setTimeout(resolve,25))
        }
        assert.equal(run.status,'succeeded',JSON.stringify(run.blockers))
        await assert.rejects(send('decidePlan',{runId:run.id,decision:'modified',legs:[{...run.advice.legs[0],fee:'1'}]},true,true),/INSUFFICIENT_UNRESERVED_CASH/)
        await send('decidePlan',{runId:run.id,decision:'accepted'},true,true)
        assert.deepEqual((await q.repository.entities<any>(q.principal.principalId,account,'reservation')).map(row=>row.remainingCash).sort(),['30','30'])
        q.setClock(new Date(q.service.clock().getTime()+1000))
        const fact={reservationId:run.id,legId:run.advice.legs[0].id,brokerExecutionId:'original-known-delta-one',eventType:'fill',
          instrumentId:'asset-1',direction:'buy',quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:q.service.clock().toISOString(),
          evidenceRef:'synthetic-original-known-delta',relatedFillId:null,positionEffectPolicy:'apply',snapshotIncludesExecution:false}
        const execution=await send('previewExecution',fact,false,true)
        await send('confirmExecution',{draftId:execution.draft.id},true,true)
        const after=await q.repository.read(q.principal.principalId,account)
        const originalPart=(await q.repository.entities<any>(q.principal.principalId,account,'transition-transfer-part'))[0]
        assert.equal(after.snapshot!.cash.availableAmount,'94')
        assert.equal(transitionTransferCoverage(originalPart,after,q.service.clock()),'excluded')
        assert.equal(after.transitionTransferCoverage![0].proofKind,'verified_legacy_delta')
        const afterCash=(await service.getTransition(q.principal,account)).sharedCash
        assert.equal(afterCash.transitionProtectedAmount,'40');assert.equal(afterCash.usableForTransition,'0')
        assert.deepEqual(afterCash.transitionBlockers,[])
      }finally{await service.close();await q.close()}
    })
    await asyncCheck('SB-08-debit-first-cross-currency-fees-require-current-fx-and-available-proof',async()=>{
      const q=await makeCandidateFixture('transition-transfer-fx-and-fees','10',undefined,true)
      const sourceAccount='account-a',targetAccount='account-b'
      let service:InstanceType<typeof TwoStrategyApplicationService>|null=null
      try{
        for(const [id,currency]of [[sourceAccount,'USD'],[targetAccount,'HKD']] as const){
          await q.repository.command(q.principal.principalId,await q.request(id,'previewFacts',{syntheticCurrencyFixture:true}),async(_tx,ctx)=>{
            ctx.snapshot!.currency=currency;ctx.snapshot!.sourceSetSha256=hash(['synthetic-currency',id,currency])
            ctx.factCoverage!.sourceSetSha256=ctx.snapshot!.sourceSetSha256
            return {syntheticCurrencyFixture:true,currency}
          })
        }
        const refs:{ref:string;sha256:string}[]=[],targetRefs:{ref:string;sha256:string}[]=[]
        const fxSource={principalId:q.principal.principalId,accountId:sourceAccount,target:null,
          effectiveFrom:'2026-11-22T00:00:00Z',validUntil:q.service.clock().getTime()-1,
          instruments:[],rolePolicyRefs:[],executionRefs:[] as typeof refs}
        service=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[
          {principalId:q.principal.principalId,accountId:sourceAccount,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
            validUntil:Date.parse('2026-11-23T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:refs,
            transitionPolicyRefs:[{ref:policy.sourceRef,sha256:policy.sourceSha256,purposes:['transition_policy']}]},
          {principalId:q.principal.principalId,accountId:targetAccount,target:null,effectiveFrom:'2026-11-22T00:00:00Z',
            validUntil:Date.parse('2026-11-23T00:00:00Z'),instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:targetRefs},fxSource,
        ]},'synthetic_control')
        const send=async(id:string,action:string,payload:unknown,confirmed=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,id)
          return service!.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:id,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const base=async(id:string,snap:typeof snapshot|null=null)=>{
          const ctx=await q.repository.read(q.principal.principalId,id)
          return {expectedObligationVersions:[],snapshot:snap,events:[],cashProof:null,transferParts:[] as ReturnType<typeof transferPartSchema.parse>[],
            transferLinks:[] as any[],coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:snap?.sourceSetSha256??null,
              factCoverage:snap?{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'}:null,originalRows:[],transitionRows:[],externalChanges:[]}}
        }
        const reconcile=async(id:string,payload:unknown)=>{
          const draft=await send(id,'previewTransitionReconciliation',payload)
          return send(id,'confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        }
        const proposal=await send(sourceAccount,'previewTransitionPolicy',{expectedModeVersion:0,expectedTransitionPolicyVersion:0,
          policy:{...policy,scope:[],releaseRules:[],targets:[],fundingBatches:[],runFundingBindings:[]}})
        const accepted=await send(sourceAccount,'confirmTransitionPolicy',{draftId:proposal.draft.id},true)
        const intent=await send(sourceAccount,'previewTransitionPlan',{intent:'propose',expectedPlanHeadVersion:0,policyId:accepted.policy.id,
          policyVersion:1,supersedesPlanId:null,selection:[{kind:'transfer_intent',stepId:'fx-transfer',targetAccountId:targetAccount,
            targetWorkbench:'tonghuashun',amount:'100',currency:'USD',dependsOnStepIds:[]}]})
        const plan=await send(sourceAccount,'decideTransitionPlan',decide(intent,'accept_subset',['fx-transfer']),true)
        const sourceBefore=await q.repository.read(q.principal.principalId,sourceAccount),targetBefore=await q.repository.read(q.principal.principalId,targetAccount)
        const debitSnapshot=structuredClone(sourceBefore.snapshot!),creditSnapshot=structuredClone(targetBefore.snapshot!)
        debitSnapshot.snapshotId='fx-debit-bank';debitSnapshot.sourceSetSha256=hash(debitSnapshot.snapshotId);debitSnapshot.cash.availableAmount='18'
        creditSnapshot.snapshotId='fx-credit-bank';creditSnapshot.sourceSetSha256=hash(creditSnapshot.snapshotId);creditSnapshot.cash.availableAmount='720'
        const debit=transferPartSchema.parse({transferRef:'fx-transfer',partId:'fx-debit',transferNamespace:'synthetic-bank',direction:'debit',
          principalId:q.principal.principalId,accountId:sourceAccount,counterpartyAccountId:targetAccount,currency:'USD',gross:'82',fee:'2',net:'80',
          occurredAt:q.service.clock().toISOString(),snapshotId:debitSnapshot.snapshotId,sourceSetSha256:debitSnapshot.sourceSetSha256,
          sourceRef:'fx-debit',sourceSha256:hash('fx-debit'),rowId:'fx-debit',asOf:q.service.clock().toISOString(),includedInBalance:true,
          withdrawableProofRef:null,fx:null,supersedesPartId:null,fundingBatchRef:null})
        const credit=transferPartSchema.parse({...debit,partId:'fx-credit',direction:'credit',accountId:targetAccount,counterpartyAccountId:sourceAccount,
          currency:'HKD',gross:'624',fee:'4',net:'620',snapshotId:creditSnapshot.snapshotId,sourceSetSha256:creditSnapshot.sourceSetSha256,
          sourceRef:'fx-credit',sourceSha256:hash('fx-credit'),rowId:'fx-credit',withdrawableProofRef:'fx-available'})
        refs.push({ref:debit.sourceRef,sha256:hash(debit)});targetRefs.push({ref:credit.sourceRef,sha256:hash(credit)})
        await reconcile(sourceAccount,{...await base(sourceAccount,debitSnapshot),transferParts:[debit]})
        assert.equal((await service.getTransition(q.principal,sourceAccount)).sharedCash.usableForTransition,'18')
        assert.equal((await service.getTransition(q.principal,targetAccount)).sharedCash.usableForTransition,'100')
        await reconcile(targetAccount,{...await base(targetAccount,creditSnapshot),transferParts:[credit]})
        assert.equal((await service.getTransition(q.principal,targetAccount)).sharedCash.usableForTransition,'100')
        const sourceCurrent=await q.repository.read(q.principal.principalId,sourceAccount),targetCurrent=await q.repository.read(q.principal.principalId,targetAccount)
        const link={intentPlanId:plan.plan.id,intentStepId:'fx-transfer',debit,credit,
          expectedSourceSnapshotVersion:sourceCurrent.snapshotVersion,expectedTargetSnapshotVersion:targetCurrent.snapshotVersion}
        await assert.rejects(reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[link]}),/TRANSFER_FX_REQUIRED/)
        const fx={baseCurrency:'USD',quoteCurrency:'HKD',rate:'7.8',sourceRef:'approved-fx',sourceSha256:hash('approved-fx'),rowId:'usd-hkd',asOf:q.service.clock().toISOString()}
        const corrected=transferPartSchema.parse({...debit,partId:'fx-debit-corrected',rowId:'fx-debit-corrected',sourceRef:'fx-debit-corrected',
          sourceSha256:hash('fx-debit-corrected'),fx,supersedesPartId:debit.partId})
        refs.push({ref:corrected.sourceRef,sha256:hash(corrected)});fxSource.executionRefs.push({ref:fx.sourceRef,sha256:hash(fx)})
        await reconcile(sourceAccount,{...await base(sourceAccount),transferParts:[corrected]})
        targetRefs.push({ref:credit.withdrawableProofRef!,sha256:hash(transitionAvailabilityClaim(credit,targetCurrent))})
        await assert.rejects(reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[{...link,debit:corrected}]}),/TRANSFER_FX_REQUIRED/)
        fxSource.validUntil=Date.parse('2026-11-23T00:00:00Z')
        await reconcile(sourceAccount,{...await base(sourceAccount),transferLinks:[{...link,debit:corrected}]})
        assert.equal((await service.getTransition(q.principal,sourceAccount)).sharedCash.usableForTransition,'18')
        assert.equal((await service.getTransition(q.principal,targetAccount)).sharedCash.usableForTransition,'720')
        assert.equal((await q.repository.read(q.principal.principalId,sourceAccount)).snapshot!.cash.availableAmount,'18')
        assert.equal((await q.repository.read(q.principal.principalId,targetAccount)).snapshot!.cash.availableAmount,'720')
      }finally{await service?.close();await q.close()}
    })
    await asyncCheck('SB-08-legacy-first-and-namespace-ambiguous-fill-never-create-a-second-fact',async()=>{
      const q=await makeCandidateFixture('transition-legacy-reverse-and-namespaces','12',undefined,true)
      let legacy:InstanceType<typeof TwoStrategyApplicationService>|null=null
      try{
        const oldFact={reservationId:null,legId:null,brokerExecutionId:'legacy-only-fill',eventType:'fill',instrumentId:'asset-1',direction:'sell',
          quantity:'1',grossAmount:'6',feeAmount:'0',occurredAt:q.service.clock().toISOString(),evidenceRef:'legacy-only-fill',relatedFillId:null,
          positionEffectPolicy:'record_only',snapshotIncludesExecution:true}
        legacy=new TwoStrategyApplicationService(q.repository,q.service.clock,{...q.sources,normalMode:true,factSources:[{
          principalId:q.principal.principalId,accountId:account,target:null,effectiveFrom:'2026-11-22T00:00:00Z',validUntil:Date.parse('2026-11-23T00:00:00Z'),
          instruments:[...q.sources.instruments.values()],rolePolicyRefs:[],executionRefs:[{ref:oldFact.evidenceRef,sha256:hash(oldFact)}],
        }]},'synthetic_control')
        const send=async(service:InstanceType<typeof TwoStrategyApplicationService>,action:string,payload:unknown,confirmed=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const draft=await send(legacy,'previewExecution',oldFact)
        await send(legacy,'confirmExecution',{draftId:draft.draft.id},true)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'execution-fact')).length,1)
        const template=await currentObligation(),newEvents:TransitionEvent[]=[]
        for(const suffix of ['one','two']){
          const id='namespace-'+suffix,legId='namespace-leg-'+suffix
          await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',id,{...template,id,version:1,accountId:account,
            releaseLegId:legId,acceptedQuantity:'1',withdrawnQuantity:'0',scope:{kind:'unmanaged_residual',quantity:'1'},
            nodeKey:transitionNodeKey('unmanaged_residual','holding-1'),events:[],includedFillIds:[],settledFillIds:[]})
          newEvents.push(transitionEventSchema.parse({...eventBase,eventId:'namespace-fill-'+suffix,eventType:'fill',obligationId:id,legId,
            brokerNamespace:'broker-'+suffix,brokerOrderId:'order-'+suffix,brokerExecutionId:'same-external-fill-id',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
            source:{...seedSource,rowId:'namespace-fill-'+suffix},occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString()}))
        }
        const ctx=await q.repository.read(q.principal.principalId,account)
        const payload={expectedObligationVersions:['one','two'].map(suffix=>({obligationId:'namespace-'+suffix,expectedVersion:1})),snapshot:null,
          coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]},
          events:newEvents,cashProof:null,transferParts:[],transferLinks:[]}
        const reverse={...payload,expectedObligationVersions:[payload.expectedObligationVersions[0]],events:[{...newEvents[0],brokerExecutionId:'legacy-only-fill'}]}
        await assert.rejects(send(q.service,'previewTransitionReconciliation',reverse),/EVENT_IDENTITY_AMBIGUOUS/)
        const renamed={...reverse,events:[{...newEvents[0],brokerExecutionId:'corrected-external-id',
          source:{...seedSource,sourceRef:oldFact.evidenceRef,rowId:'same-old-physical-row'}}]}
        await assert.rejects(send(q.service,'previewTransitionReconciliation',renamed),/EVENT_IDENTITY_AMBIGUOUS/)
        await q.client.$executeRawUnsafe("DELETE FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='execution-source-row'",
          q.principal.principalId,account)
        await assert.rejects(send(q.service,'previewTransitionReconciliation',renamed),/EVENT_IDENTITY_AMBIGUOUS/)
        const fresh=await send(q.service,'previewTransitionReconciliation',payload)
        await send(q.service,'confirmTransitionReconciliation',{draftId:fresh.draft.id},true)
        await assert.rejects(send(q.service,'previewExecution',{...oldFact,brokerExecutionId:'same-external-fill-id',evidenceRef:'ambiguous-old-view'}),/EVENT_IDENTITY_AMBIGUOUS/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'execution-fact')).length,1)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-event-evidence')).length,2)
        assert.deepEqual((await q.repository.read(q.principal.principalId,account)).snapshot,ctx.snapshot)
      }finally{await legacy?.close();await q.close()}
    })
    await asyncCheck('SB-08-legacy-part-conflict-does-not-block-unrelated-observation',async()=>{
      const q=await makeCandidateFixture('transition-legacy-part-locality','12',undefined,true)
      try{
        const {adoptSyntheticLegacySlices}=await import('./sb-transition-fixture.js')
        const {instanceView}=await import('../../src/platform/account-context/instances.js')
        const {planningEvidenceKey}=await import('../../src/platform/account-context/industryEtfAdapter.js')
        await adoptSyntheticLegacySlices(q,'account-a')
        const [instance]=await adoptSyntheticLegacySlices(q,account)
        const template=await currentObligation(),at=q.service.clock().toISOString()
        const old=transitionEventSchema.parse({...eventBase,eventId:'legacy-locality-S',obligationId:'H1',legId:'H1-leg',
          brokerOrderId:'legacy-locality-order',eventType:'settled',settlementId:'legacy-locality-S',occurredAt:at,recordedAt:at,
          parts:[{settlementPartId:'P',fillId:'A',quantity:'1',gross:'30',fee:null,tax:null,net:'20'},
            {settlementPartId:'Q',fillId:'B',quantity:'1',gross:'30',fee:null,tax:null,net:'25'}]})
        if(old.eventType!=='settled')throw Error('SYNTHETIC_SETTLEMENT_REQUIRED')
        old.parts[1].settlementPartId='P'
        for(const id of ['H1','H2'])await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',id,
          {...template,id,principalId:q.principal.principalId,accountId:account,version:1,releaseLegId:id+'-leg',acceptedQuantity:'1',withdrawnQuantity:'0',
            events:id==='H1'?[old]:[],includedFillIds:[],settledFillIds:[]})
        const before=await q.repository.read(q.principal.principalId,account),h1=await q.repository.entity(q.principal.principalId,account,'transition-obligation','H1')
        const send=async(action:string,payload:unknown,confirmed=false,instanceAction=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            ...(instanceAction?{instanceId:instance.instanceId,expectedInstancePolicyVersion:instance.policyVersion}:{}),
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const event=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'independent-H2',obligationId:'H2',legId:'H2-leg',
          brokerOrderId:'independent-H2-order',quantity:'1',occurredAt:at,recordedAt:at,source:{...seedSource,rowId:'independent-H2'}})
        const payload={expectedObligationVersions:[{obligationId:'H2',expectedVersion:1}],snapshot:null,events:[event],cashProof:null,
          transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:null,factCoverage:null,
            originalRows:[],transitionRows:[],externalChanges:[]}}
        const draft=await send('previewTransitionReconciliation',payload)
        await send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        const after=await q.repository.read(q.principal.principalId,account)
        const financial=(ctx:AccountContext)=>Object.fromEntries(Object.entries(ctx)
          .filter(([key])=>!['revision','transitionFactWatermarks','transitionManagement'].includes(key)))
        assert.deepEqual(financial(after),financial(before))
        assert.equal(after.revision,before.revision+1)
        assert.equal(after.transitionFactWatermarks!.observedThrough,at)
        assert.equal(after.transitionFactWatermarks!.economicAppliedThrough,before.transitionFactWatermarks?.economicAppliedThrough??null)
        assert.equal(after.transitionManagement!.obligationSetVersion,1)
        assert.equal(after.transitionManagement!.activePolicyId,null)
        assert.deepEqual(await q.repository.entity(q.principal.principalId,account,'transition-obligation','H1'),h1)
        const h2=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation','H2')
        assert.equal(h2.events.length,1);assert.equal(h2.events[0].eventId,event.eventId)
        const conflict={...old,eventId:'new-related-conflict',obligationId:'H2',legId:'H2-leg',brokerOrderId:'independent-H2-order',
          source:{...seedSource,rowId:'new-related-conflict'},parts:[{...old.parts[0],fillId:'C'}]}
        const entities=await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity ORDER BY kind,entityId')
        await assert.rejects(send('previewTransitionReconciliation',{...payload,events:[conflict],expectedObligationVersions:[{obligationId:'H2',expectedVersion:h2.version}]}),/SETTLEMENT_PART_IDENTITY_CONFLICT/)
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT kind,entityId,dataJson FROM PlatformAccountEntity ORDER BY kind,entityId'),entities)
        const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'legacy-coverage-fill-A',obligationId:'H1',legId:'H1-leg',
          brokerOrderId:old.brokerOrderId,brokerExecutionId:'A',quantity:'1',gross:'30',fee:'5',tax:'5',net:'20',occurredAt:at,recordedAt:at,
          source:{...seedSource,rowId:'legacy-coverage-fill-A'}})
        if(fill.eventType!=='fill')throw Error('SYNTHETIC_FILL_REQUIRED')
        const submitted={...event,eventId:'legacy-coverage-order',obligationId:'H1',legId:'H1-leg',brokerOrderId:old.brokerOrderId}
        await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation','H1',
          {...h1 as object,events:[submitted,fill,old],includedFillIds:[],settledFillIds:[]})
        const next=structuredClone(after.snapshot!)
        next.snapshotId='coverage-only-contradiction';next.sourceSetSha256=hash(next.snapshotId)
        next.holdings[0].quantity='11';next.holdings[0].sellableQuantity='11'
        const coverageOnly={...payload,events:[],snapshot:next,expectedObligationVersions:[{obligationId:'H1',expectedVersion:1},{obligationId:'H2',expectedVersion:h2.version}],
          cashProof:{...seedSource,sourceSha256:hash('independent-bank'),rowId:'independent-bank',snapshotId:next.snapshotId,
            sourceSetSha256:next.sourceSetSha256,availableBasis:'settled_exclusive',withdrawableAmount:'100',excludedSettlementIds:[old.settlementId],
            unsettledSales:[],validUntil:'2026-11-23T00:00:00Z'},
          coverage:{...payload.coverage,sourceSetSha256:next.sourceSetSha256,factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-complete'},
            transitionRows:[{kind:'included_fill',obligationId:'H1',legId:'H1-leg',expectedVersion:1,snapshotId:next.snapshotId,
              eventId:fill.eventId,fillId:'A',orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'1',gross:'30',fee:'5',tax:'5',net:'20',
              includedInHolding:true,cashLocation:'available',source:seedSource},
            {kind:'uncovered',obligationId:'H2',legId:'H2-leg',expectedVersion:h2.version,snapshotId:next.snapshotId,
              unsubmittedQuantity:'0',uncoveredOrders:[{orderKey:hash([event.brokerNamespace,event.market,event.brokerOrderId]),quantity:'1'}],uncoveredFillIds:[]}]}}
        const covered=await send('previewTransitionReconciliation',coverageOnly)
        await send('confirmTransitionReconciliation',{draftId:covered.draft.id},true)
        const latest=await q.repository.read(q.principal.principalId,account)
        assert.equal((await q.service.getTransition(q.principal,account)).sharedCash.usableForTransition,null)
        const valuation={snapshotId:latest.snapshot!.snapshotId,asOf:at,sourceRef:'synthetic-valuation',sourceSha256:hash('synthetic-valuation'),rows:[{
          holdingId:'holding-1',expectedHoldingVersion:latest.snapshot!.holdings[0].version,assetId:'asset-1',market:'CN',currency:'CNY',
          marketValue:'60',cnyValue:'60',fxSourceRef:null,observedAt:at,publishedAt:at,sourceSha256:hash('synthetic-valuation')}]}
        const marked=await send('previewValuation',valuation);await send('confirmValuation',{draftId:marked.draft.id},true)
        const current=await q.repository.read(q.principal.principalId,account),view=instanceView(current,instance)
        const evidence=structuredClone([...q.sources.evidence.values()].find(row=>row.accountId===account&&row.instanceScope?.instanceId===instance.instanceId))
        assert(evidence,'SYNTHETIC_INSTANCE_EVIDENCE_REQUIRED')
        evidence.snapshotHash=hash(view.snapshot);evidence.engineOutput.inputHash=evidence.snapshotHash;evidence.risk.snapshotId=view.snapshot!.snapshotId
        evidence.instanceScope={...evidence.instanceScope!,snapshotHash:hash(view.snapshot),assignmentHash:hash(view.assignment)}
        q.sources.evidence.set(planningEvidenceKey(view),evidence)
        const started=await send('startRun',{strategyKey:instance.strategyKey},false,true)
        let run:any
        for(let i=0;i<100;i++){
          run=(await q.service.getRunV2(q.principal,account,instance.instanceId,started.runId)).run
          if(!['queued','running'].includes(run.status))break
          await new Promise(resolve=>setTimeout(resolve,25))
        }
        assert.equal(run.status,'blocked_external',JSON.stringify(run.blockers))
        assert(run.blockers.includes('TRANSITION_CASH_PROOF_REQUIRED'));assert.equal(run.advice,null)
        const reservations=await q.repository.entities(q.principal.principalId,account,'reservation')
        await assert.rejects(send('decidePlan',{runId:run.id,decision:'accepted'},true,true),/PLAN_NOT_ELIGIBLE/)
        assert.deepEqual(await q.repository.entities(q.principal.principalId,account,'reservation'),reservations)
      }finally{await q.close()}
    })
    await asyncCheck('SB-08-distinct-proven-namespaces-may-share-raw-order-and-fill-ids',async()=>{
      const q=await makeCandidateFixture('transition-distinct-order-namespaces','13',undefined,true)
      try{
        const template=await currentObligation(),events:TransitionEvent[]=[]
        for(const suffix of ['A','B']){
          const id='namespace-owner-'+suffix,legId='namespace-leg-'+suffix
          await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation',id,{...template,id,version:1,
            releaseLegId:legId,acceptedQuantity:'1',withdrawnQuantity:'0',events:[],includedFillIds:[],settledFillIds:[],
            scope:{kind:'unmanaged_residual',quantity:'1'},nodeKey:transitionNodeKey('unmanaged_residual','holding-1')})
          const base={...eventBase,obligationId:id,legId,brokerNamespace:'broker-'+suffix,brokerOrderId:'same-order',
            occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString()}
          events.push(transitionEventSchema.parse({...base,eventType:'submitted',eventId:'submitted-'+suffix,quantity:'1',
            source:{...seedSource,rowId:'submitted-'+suffix}}),
          transitionEventSchema.parse({...base,eventType:'fill',eventId:'filled-'+suffix,brokerExecutionId:'same-fill',
            quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',source:{...seedSource,rowId:'filled-'+suffix}}))
        }
        const send=async(action:string,payload:unknown,confirmed=false)=>{
          const ctx=await q.repository.read(q.principal.principalId,account)
          return q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action,payload,payloadSha256:hash(payload),
            idempotencyKey:randomUUID(),expectedSnapshotVersion:ctx.snapshotVersion,expectedSliceVersion:ctx.sliceVersion,
            confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}) as Promise<any>
        }
        const before=await q.repository.read(q.principal.principalId,account)
        const payload={expectedObligationVersions:['A','B'].map(suffix=>({obligationId:'namespace-owner-'+suffix,expectedVersion:1})),
          snapshot:null,events,cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:before.snapshotVersion,
            sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}}
        const registered=await send('previewTransitionReconciliation',payload)
        await send('confirmTransitionReconciliation',{draftId:registered.draft.id},true)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-event-evidence')).length,4)
        const ctx=await q.repository.read(q.principal.principalId,account),next=structuredClone(ctx.snapshot!)
        next.snapshotId='two-namespaces-included';next.sourceSetSha256=hash(next.snapshotId)
        next.holdings[0].quantity='11';next.holdings[0].sellableQuantity='11';next.cash.inTransitAmount='12'
        const coverage=await Promise.all(['A','B'].map(async suffix=>{
          const id='namespace-owner-'+suffix,row=await q.repository.entity<any>(q.principal.principalId,account,'transition-obligation',id)
          const fill=events.find(event=>event.eventId==='filled-'+suffix)!
          return {kind:'included_fill',obligationId:id,legId:'namespace-leg-'+suffix,expectedVersion:row.version,
            snapshotId:next.snapshotId,eventId:fill.eventId,fillId:'same-fill',orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),
            quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',includedInHolding:true,cashLocation:'inTransit',source:seedSource}
        }))
        const merged={...payload,snapshot:next,events:[],expectedObligationVersions:coverage.map(row=>({obligationId:row.obligationId,expectedVersion:row.expectedVersion})),
          coverage:{baselineSnapshotVersion:ctx.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full'},originalRows:[],transitionRows:coverage,externalChanges:[]}}
        const draft=await send('previewTransitionReconciliation',merged)
        await send('confirmTransitionReconciliation',{draftId:draft.draft.id},true)
        assert.equal((await q.repository.read(q.principal.principalId,account)).snapshot!.holdings[0].quantity,'11')
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-event-evidence')).length,4)
      }finally{await q.close()}
    })
    await asyncCheck('SB-07-same-broker-order-cannot-cover-original-and-transition-owners',async()=>{
      const {listInstances}=await import('../../src/platform/account-context/instances.js')
      const q=await makeCandidateFixture('transition-original-new-order-owner','13',undefined,true)
      try{
        const before=await q.repository.read(q.principal.principalId,account),instance=listInstances(before,q.principal.principalId,account)[0]
        const original={id:'original-owner',runId:'original-owner',instanceId:instance.instanceId,status:'submitted',remainingCash:'0',
          legs:[{id:'original-owner-leg',instrumentId:'asset-1',holdingId:'holding-1',allocationSliceId:'slice-1',direction:'sell',quantity:'3',price:'6',amount:'18',fee:'0',sourceRef:seedSource.sourceRef}],
          remainingCashByLeg:{'original-owner-leg':'0'},filledQuantities:{},settledQuantities:{},cancelledLegs:[],appliedFillIds:[],submittedLegs:['original-owner-leg'],
          expiresAt:'2026-12-01T00:00:00Z',createdAt:q.service.clock().toISOString(),boundPolicy:instance.policy,instruments:[...q.sources.instruments.values()]}
        await q.repository.put(q.client,q.principal.principalId,account,'reservation',original.id,original)
        const template=await currentObligation(),submitted=transitionEventSchema.parse({...eventBase,eventType:'submitted',eventId:'new-owner-submit',
          obligationId:'new-owner',legId:'new-owner-leg',brokerOrderId:'shared-real-order',quantity:'3',source:seedSource,
          occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString()})
        await q.repository.put(q.client,q.principal.principalId,account,'transition-obligation','new-owner',{...template,id:'new-owner',version:1,
          accountId:account,releaseLegId:'new-owner-leg',acceptedQuantity:'3',withdrawnQuantity:'0',scope:{kind:'unmanaged_residual',quantity:'3'},
          nodeKey:transitionNodeKey('unmanaged_residual','holding-1'),events:[submitted],includedFillIds:[],settledFillIds:[]})
        const next=structuredClone(before.snapshot!)
        next.snapshotId='double-owner-snapshot';next.sourceSetSha256=hash(next.snapshotId)
        next.holdings[0].frozenQuantity='3';next.holdings[0].sellableQuantity='10'
        next.pendingOrders=[{orderId:'shared-real-order',holdingId:'holding-1',direction:'sell',quantity:'3',amount:'18',status:'submitted'}]
        const payload={expectedObligationVersions:[{obligationId:'new-owner',expectedVersion:1}],snapshot:next,events:[],cashProof:null,transferParts:[],transferLinks:[],
          coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:next.sourceSetSha256,
            factCoverage:{holdingsComplete:true,ordersComplete:true,sourceRef:'synthetic-full-account'},externalChanges:[],
            originalRows:[{reservationId:original.id,legId:original.legs[0].id,instanceId:instance.instanceId,brokerOrderId:'shared-real-order',
              eventId:'original-owner-event',coverageKind:'open_order',coveredGross:'18',coveredFee:'0',coveredQuantity:'3',occurredAt:next.asOf,evidenceRef:'synthetic-original-owner'}],
            transitionRows:[{kind:'open_order',obligationId:'new-owner',legId:'new-owner-leg',expectedVersion:1,snapshotId:next.snapshotId,
              orderKey:hash([submitted.brokerNamespace,submitted.market,'shared-real-order']),brokerOrderId:'shared-real-order',
              openQuantity:'3',sellableDeductedQuantity:'3',cashFrozenAmount:'0',source:seedSource}]}}
        const oldRows=await q.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',q.principal.principalId)
        await assert.rejects(q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,action:'previewTransitionReconciliation',payload,
          payloadSha256:hash(payload),idempotencyKey:randomUUID(),expectedSnapshotVersion:before.snapshotVersion,
          expectedSliceVersion:before.sliceVersion,confirmation:null}),/DUPLICATE_ORDER_COVERAGE/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        assert.deepEqual(await q.client.$queryRawUnsafe('SELECT * FROM PlatformAccountEntity WHERE principalId=? ORDER BY rowid',q.principal.principalId),oldRows)
        const fill=transitionEventSchema.parse({...eventBase,eventType:'fill',eventId:'new-owner-filled',brokerOrderId:'shared-real-order',
          obligationId:'new-owner',legId:'new-owner-leg',brokerExecutionId:'new-owner-execution',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
          source:{...seedSource,rowId:'new-owner-filled'},occurredAt:q.service.clock().toISOString(),recordedAt:q.service.clock().toISOString()})
        const filled=structuredClone(next);filled.pendingOrders=[];filled.holdings[0].quantity='11'
        filled.holdings[0].frozenQuantity='0';filled.holdings[0].sellableQuantity='11'
        const completed={...payload,snapshot:filled,events:[fill],coverage:{...payload.coverage,
          originalRows:[{...payload.coverage.originalRows[0],coverageKind:'included_fill',coveredGross:'6',coveredQuantity:'1'}],
          transitionRows:[{kind:'included_fill',obligationId:'new-owner',legId:'new-owner-leg',expectedVersion:1,snapshotId:filled.snapshotId,
            eventId:fill.eventId,fillId:'new-owner-execution',orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),
            quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',includedInHolding:true,cashLocation:'inTransit',source:seedSource}]}}
        const send=async(body:unknown)=>q.service.mutate(q.principal,{schemaVersion:'fams.account-command.v2',accountId:account,
          action:'previewTransitionReconciliation',payload:body,payloadSha256:hash(body),idempotencyKey:randomUUID(),
          expectedSnapshotVersion:before.snapshotVersion,expectedSliceVersion:before.sliceVersion,confirmation:null})
        await assert.rejects(send(completed),/DUPLICATE_ORDER_COVERAGE/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        const sameExecution={...completed,events:[{...fill,brokerExecutionId:'same-execution'}],coverage:{...completed.coverage,
          originalRows:[{...completed.coverage.originalRows[0],brokerOrderId:'different-original-order',eventId:'same-execution'}],
          transitionRows:[{...completed.coverage.transitionRows[0],fillId:'same-execution'},
            {kind:'uncovered',obligationId:'new-owner',legId:'new-owner-leg',expectedVersion:1,snapshotId:filled.snapshotId,
              unsubmittedQuantity:'0',uncoveredOrders:[{orderKey:hash([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'2'}],uncoveredFillIds:[]}]}}
        await assert.rejects(send(sameExecution),/EVENT_IDENTITY_AMBIGUOUS|EXECUTION_ALREADY_COVERED/)
        assert.deepEqual(await q.repository.read(q.principal.principalId,account),before)
        await q.repository.put(q.client,q.principal.principalId,account,'broker-order-owner',hash('shared-real-order'),
          {brokerOrderId:'shared-real-order',reservationId:original.id,legId:original.legs[0].id,instanceId:instance.instanceId})
        const registered={expectedObligationVersions:[{obligationId:'new-owner',expectedVersion:1}],snapshot:null,events:[fill],
          cashProof:null,transferParts:[],transferLinks:[],coverage:{baselineSnapshotVersion:before.snapshotVersion,sourceSetSha256:null,
            factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}}
        await assert.rejects(send(registered),/BROKER_ORDER_IDENTITY_CONFLICT/)
        assert.equal((await q.repository.entities(q.principal.principalId,account,'transition-event-evidence')).length,0)
      }finally{await q.close()}
    })
  }finally{await f.close()}
}

mkdirSync('/work/results', { recursive: true })
const report = { schemaVersion: 'fams.transition-planning-controls.v1', stageId: 'S-B', scope,
  inputKind: 'synthetic_engineering_controls_only', fixtureSha256: hash(fixtureIdentity),
  checks, passed: checks.filter(row => row.status === 'passed').length, failed: checks.filter(row => row.status === 'failed').length,
  realAccountAcceptance: false, productIntegrationComplete: false, productionActions: false }
writeFileSync(`/work/results/transition-planning-${scope}.json`, JSON.stringify(report, null, 2))
process.stdout.write(JSON.stringify(report, null, 2) + '\n')
if (report.failed) process.exitCode = 1
