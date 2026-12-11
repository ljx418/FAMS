import { hash,executionBoundary,units,decimal,compareTransitionCashInstants } from './contracts.js'
import { projectTransition } from './transition.js'
import { projectAccountRisk } from './accountRisk.js'
import { internalBudgetKeys } from './coreSwingContracts.js'
import type { VerifiedPpStage } from './ppStageEvidence.js'
import type { AccountContext } from './repository.js'
import type { FundingBatchRef, TransitionPolicy, TransitionEvent, TransitionScope, TransitionSelection, TransferPart, IndependentFundingClaim,TransitionDirectiveInput,LotProfitClaim,LotPartRef,TransferFundingClaim,TransitionReconciliation } from './transitionContracts.js'
import type { TransferFundingFragment } from './transitionPlanning.js'

export function restrictAccountTransitionOutput<T extends Record<string,unknown>>(value:T,accountIds:ReadonlySet<string>):T{
  const object=(input:unknown):Record<string,unknown>=>input!==null&&typeof input==='object'&&!Array.isArray(input)
    ?input as Record<string,unknown>:{}
  const hidden=(input:unknown):boolean=>{
    if(Array.isArray(input))return input.some(hidden)
    const row=object(input)
    if(object(row.redaction).canonicalPayloadAvailable===false)return true
    for(const key of ['accountId','sourceAccountId','targetAccountId','counterpartyAccountId'])
      if(typeof row[key]==='string'&&!accountIds.has(row[key] as string))return true
    return Object.values(row).some(item=>item!==null&&typeof item==='object'&&hidden(item))
  }
  if(!hidden(value))return value
  const pick=(input:unknown,keys:readonly string[])=>{
    const row=object(input)
    return Object.fromEntries(keys.filter(key=>Object.hasOwn(row,key)&&!(row[key]!==null&&typeof row[key]==='object'))
      .map(key=>[key,row[key]]))
  }
  const local=(input:unknown):Record<string,unknown>=>{
    const row=object(input),out=pick(row,['id','runId','operationId','instanceId','basketId','strategyKey','releaseId','status',
      'decisionStatus','decision','createdAt','completedAt','expiresAt','confirmedAt','recordedAt','version','policyVersion',
      'stepId','quantity','amount','fee','gross','net','currency','acceptedQuantity','withdrawnQuantity','readiness'])
    if(Array.isArray(row.legs))out.legs=row.legs.map(leg=>pick(leg,['id','instrumentId','holdingId','allocationSliceId',
      'direction','quantity','price','amount','fee']))
    if(row.progress)out.progress=pick(row.progress,['phase','completedUnits','totalUnits'])
    if('advice'in row){out.advice=null;out.blockers=['CURRENT_READ_SCOPE_REQUIRED']}
    if(row.policy){
      const policy=object(row.policy)
      out.policy={...pick(policy,['schemaVersion','mode','selectedStage','effectiveFrom','validUntil','cashBufferAmount','completionTolerance']),
        targets:Array.isArray(policy.targets)?policy.targets.map(target=>pick(target,
          ['layer','budgetKey','bucket','currency','amount','priority','weightPercent'])):[]}
    }
    return out
  }
  const result:Record<string,unknown>=pick(value,['schemaVersion','status','inputKind','principalId','accountId','kind',
    'runId','operationId','instanceId','basketId','strategyKey','releaseId','policyVersion','snapshotVersion','sliceVersion',
    'roleVersion','modeVersion','snapshotId','dataAsOf','mode','factsStatus','source','planHeadId','planHeadVersion','obligationSetVersion',
    'stale','pollAfterMs','economicEffect','currency','nextCursor','fundingChoicesEvaluatedAt'])
  for(const key of ['run','plan','policy','row','decision','reconciliation','draft'])if(value[key]!==undefined)
    result[key]=value[key]===null?null:local(value[key])
  for(const key of ['runs','rows','plans','obligations'])if(Array.isArray(value[key]))result[key]=(value[key] as unknown[]).map(local)
  // A foreign dependency closes only that dependency, not independent own-account obligations.
  if(Array.isArray(value.obligations))result.obligations=value.obligations.filter(input=>{
    const row=object(input)
    return row.accountId===value.accountId&&typeof row.accountId==='string'&&accountIds.has(row.accountId)&&!hidden(row)
  })
  const ownFacts=(input:unknown)=>{
    const row=object(input)
    return {...pick(row,['schemaVersion','snapshotId','principalId','accountId','accountGroup','currency','asOf','recordedAt','sourceSetSha256','confirmedInputReceiptRef']),
      cash:pick(row.cash,['availableAmount','frozenAmount','inTransitAmount','asOf','sourceRef']),
      holdings:Array.isArray(row.holdings)?row.holdings.map(holding=>pick(holding,
        ['holdingId','version','assetId','symbol','market','currency','quantity','sellableQuantity','frozenQuantity','costAmount','sourceRef','asOf'])):[],
      pendingOrders:Array.isArray(row.pendingOrders)?row.pendingOrders.map(order=>pick(order,
        ['orderId','assetId','side','quantity','price','amount','status'])):[]}
  }
  if(value.current&&typeof value.accountId==='string'&&accountIds.has(value.accountId))result.current=ownFacts(value.current)
  if(value.context){
    const ctx=object(value.context),snapshot=object(ctx.snapshot)
    const ownSnapshot=typeof snapshot.accountId==='string'&&accountIds.has(snapshot.accountId)
    result.context={...pick(ctx,['revision','snapshotVersion','policyVersion','sliceVersion','roleVersion','candidateVersion']),
      ...(ownSnapshot?{snapshot:ownFacts(snapshot)}:{})}
    for(const key of ['policy','assignment','managedSlices','instances','roleAllocationSet','candidates','factCoverage','transitionManagement'])
      if(ctx[key]&&!hidden(ctx[key]))(result.context as Record<string,unknown>)[key]=ctx[key]
  }
  if(value.sharedCash)result.sharedCash={...pick(value.sharedCash,
    ['availableAmount','reservedAmount','usableAmount','usableForTransition','transitionProtectedAmount','coveredReservedAmount']),
    transitionBlockers:['CURRENT_READ_SCOPE_REQUIRED'],blockers:['CURRENT_READ_SCOPE_REQUIRED']}
  if(value.confirmedInput!==undefined)result.confirmedInput={status:'unavailable',reason:'CURRENT_READ_SCOPE_REQUIRED'}
  for(const key of ['fundingChoices','realizedCostChoices','externalSpendChoices','externalPaymentChoices','transferContinuityChoices','transferChoices'])
    if(Array.isArray(value[key]))result[key]=(value[key] as unknown[]).filter(choice=>!hidden(choice))
  result.executionBoundary=executionBoundary
  result.redaction={status:'source_unavailable',reason:'CURRENT_READ_SCOPE_REQUIRED',canonicalPayloadAvailable:false}
  result.currentManualPlanningEligible=false
  result.blockers=['CURRENT_READ_SCOPE_REQUIRED']
  result.nextActions=[];result.requiredConfirmation=null
  const draft=object(value.draft)
  if(draft.kind==='previewTransitionPlan'&&object(draft.payload).intent==='withdraw_unsubmitted'&&!hidden(draft)){
    result.draft=draft
    if(value.requiredConfirmation&&!hidden(value.requiredConfirmation))result.requiredConfirmation=value.requiredConfirmation
  }
  const reconciliation=object(draft.payload)
  if(draft.kind==='previewTransitionReconciliation'&&!hidden(draft)&&reconciliation.snapshot===null
    &&['transferParts','transferLinks'].every(key=>!Array.isArray(reconciliation[key])||!reconciliation[key].length)
    &&(!Array.isArray(reconciliation.transferPartSelections)
      ||reconciliation.transferPartSelections.every(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)))){
    result.draft=draft
    if(value.requiredConfirmation&&!hidden(value.requiredConfirmation))result.requiredConfirmation=value.requiredConfirmation
  }
  return result as T
}

export type LotAllocationProof={ref:string;sha256:string;claim:LotProfitClaim;parts:LotPartRef[];netProfit?:string}
export type TransitionProfitChoice={id:string;kind:'profit_release';holdingId:string;ruleId:string;label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;
  versions:{snapshotVersion:number;sliceVersion:number;roleVersion:number;policyVersion:number;planHeadVersion:number};
  lockedInput:Extract<TransitionSelection,{kind:'release'}>|null;
  summary:{quantity:string;currency:string;limitPrice:string|null;gross:string;fee:string|null;tax:string|null;
    costAmount:string|null;buyFeeAmount:string|null;dividendAmount:string|null;netProfitLowerBound:string|null}}
export type TransitionRealizedCostChoice={id:string;kind:'realized_cost';holdingId:string;label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;
  versions:{snapshotVersion:number;sliceVersion:number;roleVersion:number;policyVersion:number;planHeadVersion:number;obligationSetVersion:number};
  lockedInput:{ownerKind:'transition'|'reservation';ownerId:string;eventId:string;ref:string;sha256:string}|null;
  summary:{quantity:string;currency:string;gross:string;fee:string|null;tax:string|null;
    costAmount:string|null;buyFeeAmount:string|null;dividendAmount:string|null;actualNetProfit:string|null}}
export type TransitionExternalSpendChoice={id:string;kind:'external_spend';label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;versions:TransitionRealizedCostChoice['versions'];
  lockedInput:{ref:string;sha256:string}|null;
  summary:{instrumentId:string;brokerExecutionId:string;occurredAt:string;paidAmount:string;currency:string;
    fundingKind:'batch'|'independent'}}
export type TransitionExternalPaymentChoice={id:string;kind:'historical_payment';label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;versions:TransitionRealizedCostChoice['versions'];
  lockedInput:{ref:string;sha256:string}|null;
  summary:{instrumentId:string;brokerExecutionId:string;debitedAt:string;includedCashAsOf:string;paidAmount:string;currency:string}}
export type TransitionContinuityChoice={id:string;kind:'transfer_continuity';label:string;
  status:'ready';blockers:string[];validUntil:string;versions:TransitionRealizedCostChoice['versions'];
  lockedInput:{transferLink:TransitionReconciliation['transferLinks'][number];
    externalSpendEvidence:Array<{ref:string;sha256:string}>;externalPaymentEvidence:Array<{ref:string;sha256:string}>};
  summary:{originalNet:string;includedSpent:string;remainingNet:string;bankAvailable:string|null;currency:string}}
export type TransitionTransferChoice={id:string;kind:'transfer_part'|'transfer_link';label:string;
  status:'ready'|'pending';blockers:string[];validUntil:string;versions:TransitionRealizedCostChoice['versions'];
  requiredSnapshot:{snapshotId:string;sourceSetSha256:string}|null;
  lockedInput:{transferParts:TransferPart[];transferLinks:TransitionReconciliation['transferLinks'];transferPartSelections?:string[]}|null;
  summary:{direction:'debit'|'credit'|'pair';amount:string;fee:string|null;currency:string;occurredAt:string;counterpartyAccountId:string|null;
    counterpartyVisibility?:'readable'|'restricted'|'unspecified'}}

export type TransitionManagement = {
  mode: 'transition' | 'target_operating'; modeVersion: number; source: 'explicit'
  transitionPolicyVersion: number; activePolicyId: string | null
  planHeadId: string | null; planHeadVersion: number; obligationSetVersion: number
  dataReadiness: 'missing' | 'partial' | 'confirmed'
  activeFundingBindingIds?: string[]
  activeIndependentFundingRefs?: string[]
}
export type TransitionPolicyRecord = {
  id: string; version: number; policy: TransitionPolicy; payloadSha256: string; confirmedAt: string
  fundingBatches: Array<{ batchLocalId: string; batchRef: FundingBatchRef }>
  retainedFundingBindingIds?: string[]
  fundingBindingReleases?: IndependentFundingRelease[]
  directives?:TransitionDirective[]
  revokedDirectiveIds?:string[]
}
export type TransitionDirective=TransitionDirectiveInput&{principalId:string;accountId:string;policyId:string;policyVersion:number;
  security:{assetId:string;market:string;currency:'CNY'|'USD'|'HKD'};lotProfitProof?:LotAllocationProof}
export type IndependentFundingRelease = {
  id: string; policyId: string; bindingId: string; bindingSha256: string; instanceId: string;
  familyKey: string; independentPurposeId: string; resourceKey: string;
  anchorCapacity: string;
  sourceRef: string; sourceSha256: string; claim: IndependentFundingClaim
}
export type IndependentFundingProvenance = {
  releaseId: string; bindingId: string; familyKey: string; independentPurposeId: string; resourceKey: string
}
export type TransitionFundingBatch = {
  id: string; batchRef: FundingBatchRef; policyRootId: string; sourceAccountId: string
  releaseRuleId: string; scope: TransitionScope; holdingIds: string[]; purposeId: string; createdAt: string
}
export type TransitionFundingBinding = {
  id: string; policyId: string; policyVersion: number; batchRef: FundingBatchRef
  instanceId: string; strategyReleaseId: string; releaseArtifactSha256: string
  planningPurposeId: string; sourceFamilyId: string; familyKey: string; createdAt: string
  seedRunId: string; seedRunSha256: string
  seedIdentitySha256?: string
  importedSourcePolicyId?: string
}
export type TransitionObligation = {
  id: string; version: number; releaseLegId: string; planId: string; policyId: string; policyVersion: number
  ruleId: string; expectedHoldingVersion: number; sourceRef: string; sourceSha256: string
  accountId: string; holdingId: string; assetId: string; market: string; currency: 'CNY' | 'USD' | 'HKD'
  scope: TransitionScope; nodeKey: string; acceptedQuantity: string; withdrawnQuantity: string
  createdAt: string; expiresAt: string; fundingBatchRef: FundingBatchRef | null
  events: TransitionEvent[]; includedFillIds: string[]; settledFillIds: string[]
  lotProfitProof?:LotAllocationProof
  realizedLotProofs?:LotAllocationProof[]
}
export type TransitionPlanStep = {
  stepId: string; selection: TransitionSelection; readiness: 'reference' | 'conditional' | 'ready' | 'blocked'
  blockers: string[]; dependsOnStepIds: string[]; fundingBatchRef: FundingBatchRef | null
  evidenceSha256: string | null
  transitionDependencyRef?: TransitionDependencyRef
  previewTransitionDependencyRef?: TransitionDependencyRef
  lotProfitProof?:LotAllocationProof
  transferTarget?:{accountId:string;workbench:'alipay'|'tonghuashun'|'hk_us';currency:'CNY'|'USD'|'HKD'}
}
export type TransitionStoredPlan = {
  id: string; version: number; supersedesPlanId: string | null; policyId: string; policyVersion: number
  createdAt: string; expiresAt: string; steps: TransitionPlanStep[]; selectedStepIds: string[]
  obligationIds: string[]; dependencyDigest: string
}
export type TransitionRunProvenance = {
  bindingId: string; policyId: string; policyVersion: number; batchRef: FundingBatchRef
  familyKey: string; predecessorRunId: string | null
}
export type TransitionDependencyRef = {
  schemaVersion: 'fams.transition-dependency.v1'; kind: 'batch' | 'independent'
  batchRef: FundingBatchRef; bindingId: string; familyKey: string
  rootPolicyId: string; policyId: string; policyVersion: number; rulesDigest: string; pinDigest: string
  lookthroughSha256?: string
  independentFunding?: IndependentFundingProvenance & { sourceRef: string; sourceSha256: string; initialCapacity: string; firstAvailableAt: string }
  ppFundingBridges?:Array<{fundingKey:string;partKeys:string[];sourceRef:string;sourceSha256:string;
    stageInputSha256:string;ledgerSha256:string;commonSessionsSha256:string;lookthroughSha256:string}>
  runFundingPartAllocations?:Array<{partKey:string;amount:string;availableAt:string;obligationId:string;fromNet?:string;toNet?:string}>
  sourcePartAllocations?:Array<{legId:string;partKey:string;fromNet:string;toNet:string}>
  importedFunding?:{capacityKey:string;sourceAccountId:string;targetAccountId:string;sourcePolicyId:string;
    sourcePolicyVersion:number;targetRulesDigest:string;links:Array<{id:string;sha256:string}>}
  legAllocations: Array<{ legId: string; instrumentId: string; amount: string }>
}
export type TransitionTransferRecord = {
  id:string; part:TransferPart; confirmedSnapshotVersion:number; confirmedAt:string
  cashMaterialSha256?:string; reconciliationId?:string
  correctionCashProof?:{claimSha256:string;cashSourceKey:string;releasedProtection:string;
    cashSourceCapacity?:string;baselineCashMaterialSha256?:string;cashSourceKeyVersion?:'economic-v1'}
}
export type TransitionTransferLink = {
  id:string; principalId:string; debitPartKey:string; creditPartKey:string
  sourceAccountId:string; targetAccountId:string; intentPlanId:string; intentStepId:string
  sourceSnapshotVersion:number; targetSnapshotVersion:number; confirmedAt:string
  supersedesLinkId?:string|null; reconciliationId?:string; reconciliationAccountId?:string
  validation?:{availabilityClaimSha256:string|null;fxClaimSha256:string|null;
    availabilityContinuity?:{ref:string;sha256:string;claim:import('./transitionContracts.js').TransferAvailabilityContinuity};
    sourceCashMaterialSha256:string;targetCashMaterialSha256:string}
  fundingBridge?:{sourceRef:string;sourceSha256:string;claim:TransferFundingClaim;ownerKey:string;
    debitLineageKey:string;creditLineageKey:string;fragments:TransferFundingFragment[]}
}
export type AccountBinding = {
  principalId: string; accountId: string; accountGroup: 'alipay' | 'tonghuashun' | 'hk_us'
  currency: 'CNY' | 'USD' | 'HKD'; source: 'confirmed_snapshot' | 'fixed_observation'
}
export function transitionMode(ctx: AccountContext) {
  const management = ctx.transitionManagement
  return management ? { mode: management.mode, source: management.source, modeVersion: management.modeVersion }
    : { mode: 'transition' as const, source: 'default_not_persisted' as const, modeVersion: 0 }
}

export function projectTransitionWorkspaces(principalId: string, readAccountIds: ReadonlySet<string>,
  bindings: readonly AccountBinding[], accounts: readonly { accountId: string; context: AccountContext }[],
  knownAccountIds: ReadonlySet<string>) {
  const groups = ['alipay', 'tonghuashun', 'hk_us'] as const
  const rows = [...knownAccountIds].filter(accountId => readAccountIds.has(accountId)).sort().map(accountId => {
    const ctx = accounts.find(row => row.accountId === accountId)?.context
    const fixed = bindings.filter(row => row.principalId === principalId && row.accountId === accountId)
    const identities = new Set(fixed.map(row => hash([row.accountGroup, row.currency])))
    if (ctx?.snapshot) identities.add(hash([ctx.snapshot.accountGroup, ctx.snapshot.currency]))
    const selected = ctx?.snapshot ?? fixed[0]
    const conflict = identities.size > 1
    const supported = Boolean(selected && selected.accountGroup !== 'hk_us')
    return { accountId, accountGroup: conflict ? null : selected?.accountGroup ?? null,
      currency: conflict ? null : selected?.currency ?? null,
      ...(ctx ? transitionMode(ctx) : { mode: 'transition' as const, source: 'default_not_persisted' as const, modeVersion: 0 }),
      factsWriteSupported: supported && !conflict,
      factsStatus: conflict ? 'binding_conflict' : selected?.accountGroup === 'hk_us' ? 'unsupported_group' : !ctx?.snapshot ? 'missing'
        : ctx.factCoverage?.holdingsComplete && ctx.factCoverage.ordersComplete
          && ctx.factCoverage.snapshotId === ctx.snapshot.snapshotId
          && ctx.factCoverage.sourceSetSha256 === ctx.snapshot.sourceSetSha256 ? 'confirmed' : 'partial' }
  })
  return { schemaVersion: 'fams.transition-workspaces.v1',
    workspaces: groups.map(workbench => {
      const bound = rows.filter(row => row.accountGroup === workbench)
      return { workbench, accounts: bound, ...(bound.length ? {} : { accountId: null, currency: null,
        mode: 'transition', source: 'default_not_persisted', modeVersion: 0, factsStatus: 'unbound' }) }
    }), unclassifiedAccounts: rows.filter(row => row.accountGroup === null) }
}

export function transitionReferenceSteps(policyConfirmed=false) {
  return [
    { stepId: 'legacy_review', action: 'review', dependsOnStepIds: [], label: '核对存量与可释放范围' },
    { stepId: 'release_review', action: 'review', dependsOnStepIds: ['legacy_review'], label: '核对开放、批次和费用' },
    { stepId: 'release', action: 'sell_or_redeem', dependsOnStepIds: ['release_review'], label: '确认本批释放计划' },
    { stepId: 'settlement', action: 'reconcile', dependsOnStepIds: ['release'], label: '核对真实净到账' },
    { stepId: 'lookthrough', action: 'review', dependsOnStepIds: ['settlement'], label: '更新事实与组合穿透' },
    { stepId: 'cooldown', action: 'review', dependsOnStepIds: ['lookthrough'], label: '核对适用冷静期与批次约束' },
    { stepId: 'funding', action: 'funding_intent', dependsOnStepIds: ['cooldown'], label: '选择资金去向' },
  ].map(row => ({ ...row, readiness: policyConfirmed?'conditional':'reference', decision: 'pending', executionState: 'not_submitted',
    amount: null, blockers: [policyConfirmed?'CURRENT_STEP_CONDITIONS_REQUIRED':'TRANSITION_POLICY_REQUIRED'] }))
}

export function projectTransitionComparison(ctx:AccountContext,policy:TransitionPolicyRecord|null,accountId:string,at:Date,
  stages:readonly VerifiedPpStage[]=[]){
  const risk=projectAccountRisk(ctx,at,true)
  const stale=(value:string|undefined)=>!value||!Number.isFinite(Date.parse(value))||Date.parse(value)>at.getTime()||at.getTime()-Date.parse(value)>86400000
  let projection:ReturnType<typeof projectTransition>|null=null
  try{projection=projectTransition(ctx,ctx.snapshot?.principalId??'',accountId)}catch{/* Unknown attribution stays local to the comparison. */}
  const lookthrough=stages.filter(pp=>ctx.snapshot&&ctx.valuation&&pp.scope.principalId===ctx.snapshot.principalId
    &&pp.scope.accountId===accountId&&pp.scope.snapshotHash===hash(ctx.snapshot)&&pp.snapshotId===ctx.snapshot.snapshotId
    &&compareTransitionCashInstants(pp.asOf,ctx.snapshot.asOf)===0&&compareTransitionCashInstants(pp.asOf,ctx.valuation.asOf)===0
    &&pp.valuationSha256===ctx.valuation.sourceSha256
    &&!stale(pp.asOf)&&at.getTime()<pp.validityUntil
    &&pp.rows.length===ctx.snapshot.holdings.filter(holding=>units(holding.quantity)>0n).length
    &&pp.rows.every(row=>{
      const holding=ctx.snapshot!.holdings.find(holding=>holding.holdingId===row.holdingId)
      const value=ctx.valuation!.rows.find(value=>value.holdingId===row.holdingId)
      return holding&&holding.assetId===row.instrumentId&&holding.version===row.version&&units(holding.quantity)===units(row.quantity)
        &&value?.expectedHoldingVersion===holding.version&&value.sourceSha256===row.sourceSha256&&value.cnyValue!==null
        &&units(value.cnyValue,2)===Object.values(row.amounts).reduce((sum,value)=>sum+units(value,2),0n)
    }))
  const lookthroughDigests=new Set(lookthrough.map(pp=>hash(pp.rows.map(({basketQuantity:_basket,...row})=>row))))
  const rows=(policy?.policy.targets??[]).map((target,index)=>{
    const blockers=new Set<string>()
    if(!ctx.snapshot)blockers.add('ACCOUNT_INPUT_REQUIRED')
    if(risk.blockers.includes('ACCOUNT_FACTS_STALE'))blockers.add('ACCOUNT_FACTS_STALE')
    const key=internalBudgetKeys[target.budgetKey],budget=projection?.budgets.find(row=>row.strategyKey===key)
    const owned=projection?.holdings.filter(holding=>holding.roleAllocations.some(row=>row.strategyKey===target.budgetKey&&units(row.quantity)>0n))??[]
    if(!budget)blockers.add('STRATEGY_ATTRIBUTION_REQUIRED')
    for(const code of budget?.localBlockers??[])blockers.add(code)
    if(risk.blockers.includes('ACCOUNT_COVERAGE_REQUIRED'))blockers.add('ACCOUNT_COVERAGE_REQUIRED')
    for(const holding of owned){
      const value=risk.holdings.find(row=>row.holdingId===holding.holdingId)
      if(!value?.cnyValue)blockers.add('ACCOUNT_HOLDING_VALUE_UNKNOWN')
      const source=ctx.valuation?.rows.find(row=>row.holdingId===holding.holdingId)
      const fact=ctx.snapshot?.holdings.find(row=>row.holdingId===holding.holdingId)
      if(stale(fact?.asOf)||!source||[source.observedAt,source.publishedAt].some(stale))
        blockers.add('ACCOUNT_HOLDING_VALUE_STALE')
      if(fact?.currency!=='CNY'&&!source?.fx)blockers.add('ACCOUNT_HOLDING_FX_REQUIRED')
      if(source?.fx&&[source.fx.observedAt,source.fx.publishedAt].some(stale))
        blockers.add('ACCOUNT_HOLDING_FX_REQUIRED')
    }
    let bucketAmount:string|null=null,bucketSource:string|null=null
    if(target.bucket){
      const pp=lookthrough[0]
      if(target.budgetKey!=='permanent_portfolio'||!pp)blockers.add('BUCKET_LOOKTHROUGH_REQUIRED')
      else if(lookthroughDigests.size!==1)blockers.add('BUCKET_LOOKTHROUGH_CONFLICT')
      else {
        let amount=0n
        for(const holding of owned){
          const row=pp.rows.find(row=>row.holdingId===holding.holdingId)
          const quantity=holding.roleAllocations.filter(row=>row.strategyKey===target.budgetKey)
            .reduce((sum,row)=>sum+units(row.quantity),0n)
          if(!row||units(row.quantity)<=0n||quantity>units(row.quantity)){blockers.add('BUCKET_LOOKTHROUGH_REQUIRED');continue}
          amount+=units(row.amounts[target.bucket],2)*quantity/units(row.quantity)
        }
        bucketAmount=decimal(amount,2)
        bucketSource=hash({rows:pp.rows,stageInputSha256:pp.stageInputSha256,valuationSha256:pp.valuationSha256})
      }
    }
    if(target.currency!=='CNY')blockers.add('TARGET_CURRENCY_CONVERSION_REQUIRED')
    const knownCurrentAmount=target.currency!=='CNY'?null:target.bucket?bucketAmount:budget?.knownOccupiedCny??null
    const currentAmount=blockers.size?null:knownCurrentAmount
    let targetAmount=target.amount
    if(targetAmount===null&&target.weightPercent!==null){
      if(target.currency!=='CNY'||risk.totalAssetsCny===null)blockers.add('COMPLETE_TARGET_DENOMINATOR_REQUIRED')
      else {
        const percentage=decimal(BigInt(Math.round(target.weightPercent*100000000)))
        targetAmount=decimal(units(risk.totalAssetsCny,2)*units(percentage)/10000000000n,2)
      }
    }
    if(targetAmount===null)blockers.add('TARGET_AMOUNT_REQUIRED')
    const comparable=currentAmount!==null&&targetAmount!==null&&target.currency==='CNY'
    const difference=comparable?units(targetAmount!,2)-units(currentAmount!,2):null
    return {id:hash([policy?.id,index,target]).slice(0,24),...target,currentAmount,knownCurrentAmount,targetAmount,
      direction:difference===null?'unknown':difference>0n?'increase':difference<0n?'reduce':'at_target',
      differenceAmount:difference===null?null:decimal(difference<0n?-difference:difference,2),
      status:comparable?'comparable':'insufficient',blockers:[...blockers].sort(),
      currentBasis:'confirmed_strategy_holding_exposure_excludes_unassigned_cash_and_future_proceeds',
      targetBasis:target.amount!==null?'confirmed_policy_amount':'confirmed_policy_weight_of_complete_account_assets',
      source:{snapshotId:ctx.snapshot?.snapshotId??null,sourceSetSha256:ctx.snapshot?.sourceSetSha256??null,
        valuationSha256:ctx.valuation?hash(ctx.valuation):null,valuationAsOf:ctx.valuation?.asOf??null,
        roleVersion:ctx.roleVersion??0,policyId:policy?.id??null,policyVersion:policy?.version??0,
        ...(target.bucket?{lookthroughSha256:bucketSource}:{})}}
  })
  return {schemaVersion:'fams.transition-comparison.v1',scope:'request_account_not_global_strategy_ceiling',
    computedAt:at.toISOString(),snapshotVersion:ctx.snapshotVersion,sliceVersion:ctx.sliceVersion,roleVersion:ctx.roleVersion??0,
    planHeadVersion:ctx.transitionManagement?.planHeadVersion??0,
    knownAccountAssetsCny:risk.knownAssetsCny,accountAssetsCny:risk.totalAssetsCny,accountBlockers:risk.blockers,rows}
}

export function projectAccountTransition(ctx: AccountContext, policy: TransitionPolicyRecord | null, accountId: string,at?:Date,
  stages:readonly VerifiedPpStage[]=[]) {
  const coverage = ctx.factCoverage
  const factsStatus = !ctx.snapshot ? 'missing' : coverage?.holdingsComplete && coverage.ordersComplete
    && coverage.snapshotId === ctx.snapshot.snapshotId && coverage.sourceSetSha256 === ctx.snapshot.sourceSetSha256
    ? 'confirmed' : 'partial'
  return { schemaVersion: 'fams.account-transition.v1', ...transitionMode(ctx), factsStatus,
    accountId, currency: ctx.snapshot?.currency ?? null,
    snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion, roleVersion: ctx.roleVersion ?? 0,
    policyVersion: ctx.transitionManagement?.transitionPolicyVersion ?? 0,
    planHeadId: ctx.transitionManagement?.planHeadId ?? null,
    planHeadVersion: ctx.transitionManagement?.planHeadVersion ?? 0,
    obligationSetVersion: ctx.transitionManagement?.obligationSetVersion ?? 0,
    activeFundingBindingIds: ctx.transitionManagement?.activeFundingBindingIds ?? [],
    activeIndependentFundingRefs: ctx.transitionManagement?.activeIndependentFundingRefs ?? [],
    policy, current: { asOf: ctx.snapshot?.asOf ?? null, sourceSetSha256: ctx.snapshot?.sourceSetSha256 ?? null,
      holdings: ctx.snapshot?.holdings ?? null, cash: ctx.snapshot?.cash ?? null },
    implementation: { selectedStage: policy?.policy.selectedStage ?? null,
      targets: policy?.policy.targets.filter(row => row.layer === 'implementation') ?? [],
      unknownReason: policy?.policy.selectedStage ? null : 'CURRENT_STAGE_NOT_SELECTED' },
    terminal: { targets: policy?.policy.targets.filter(row => row.layer === 'terminal') ?? [],
      source: policy ? 'confirmed_transition_policy' : 'reference_only' },
    referenceSteps: transitionReferenceSteps(!!policy),
    ...(at?{comparison:projectTransitionComparison(ctx,policy,accountId,at,stages)}:{}),
    strategyQualificationGrantedByMode: false }
}
