import { decimal, fail, hash, units } from './contracts.js'
import type { AccountContext } from './repository.js'
import type { FundingBatchRef, TransitionEvent, TransitionScope, TransitionReconciliation, TransferPart, TransitionPolicy, IndependentFundingClaim,PpFundingBridgeClaim,LotRoot,LotPartRef,LotProfitClaim,TransferFundingClaim } from './transitionContracts.js'
import {transitionCashInstant,compareTransitionCashInstants} from './contracts.js'
export {transitionCashInstant,compareTransitionCashInstants} from './contracts.js'
import type { TransitionObligation, TransitionTransferRecord, TransitionTransferLink, TransitionFundingBinding,TransitionFundingBatch,TransitionDependencyRef,TransitionDirective,TransitionPolicyRecord,LotAllocationProof } from './accountTransition.js'
import type { VerifiedPpFundingMetadata } from './normalSources.js'
import type { AccountReservation } from './coreSwingContracts.js'

// Preserve every source receipt while counting one current cost allocation per fill.
export function currentRealizedLotProofs(history:readonly LotAllocationProof[]){
  const current=new Map<string,LotAllocationProof>()
  for(const proof of history){
    const claim=proof.claim,fill=claim.realizedFill
    if(claim.kind!=='realized'||!fill||proof.sha256!==hash(claim)||hash(proof.parts)!==hash(claim.selectedParts))
      fail('LOT_REALIZED_HISTORY_INVALID')
    const key=hash([fill.ownerKind,fill.ownerId,fill.eventId]),prior=current.get(key)
    if(!prior){
      if(claim.supersedesRealizedSha256)fail('LOT_REALIZED_PREDECESSOR_REQUIRED')
    }else{
      if(claim.supersedesRealizedSha256!==prior.sha256||!claim.settlementEvidence
        ||prior.netProfit!==undefined||proof.netProfit===undefined
        ||hash(fill)!==hash(prior.claim.realizedFill)||hash(proof.parts)!==hash(prior.parts)
        ||claim.parentEvidenceSha256!==prior.claim.parentEvidenceSha256
        ||units(claim.execution.quantity)!==units(prior.claim.execution.quantity)
        ||units(claim.execution.gross,2)!==units(prior.claim.execution.gross,2)
        ||claim.execution.fee===null||claim.execution.tax===null
        ||prior.claim.execution.fee!==null&&units(claim.execution.fee,2)!==units(prior.claim.execution.fee,2)
        ||prior.claim.execution.tax!==null&&units(claim.execution.tax,2)!==units(prior.claim.execution.tax,2))
        fail('LOT_REALIZED_ENRICHMENT_CONFLICT')
    }
    current.set(key,proof)
  }
  return [...current.values()]
}

export const reservationLotSource=(reservation:AccountReservation,legId:string)=>({
  sourceRef:`fams-reservation:${reservation.id}`,
  sourceSha256:hash([reservation.id,reservation.runId,reservation.instanceId??null,reservation.boundPolicy?.policyHash??null,
    reservation.createdAt,reservation.legs]),sourceLegId:legId,roleId:null,lotRef:null,
})
export const lotPhysicalKey=(principalId:string,accountId:string,root:LotRoot)=>hash([
  principalId,accountId,root.acquisitionNamespace,root.acquisitionEventId,root.componentId,root.assetId,root.market,root.currency,
])
export const lotCostMaterial=(root:LotRoot)=>({
  holdingId:root.holdingId,quantity:decimal(units(root.quantity)),costAmount:decimal(units(root.costAmount,2),2),
  buyFeeAmount:decimal(units(root.buyFeeAmount,2),2),requiredProfitAmount:decimal(units(root.requiredProfitAmount,2),2),
  parts:root.parts.map(part=>({partId:part.partId,fromQuantity:decimal(units(part.fromQuantity)),toQuantity:decimal(units(part.toQuantity)),
    costAmount:decimal(units(part.costAmount,2),2),buyFeeAmount:decimal(units(part.buyFeeAmount,2),2),
    requiredProfitAmount:decimal(units(part.requiredProfitAmount,2),2)})).sort((a,b)=>a.partId.localeCompare(b.partId)),
})
export type LotCostPart={rootKey:string;partId:string;holdingId:string;assetId:string;market:string;currency:LotRoot['currency'];
  fromQuantity:string;toQuantity:string;quantity:string;costAmount:string;buyFeeAmount:string;requiredProfitAmount:string;
  dividendAmount:string;dividendBasis:LotRoot['parts'][number]['dividendBasis'];ownerScope:LotRoot['parts'][number]['ownerScope'];
  costMaterialSha256:string}
export function compileLotCatalog(principalId:string,accountId:string,roots:readonly LotRoot[]){
  const byRoot=new Map<string,LotRoot>(),parts=new Map<string,LotCostPart>(),aliases=new Map<string,string>()
  const purchaseRows=new Map<string,string>(),legacySources=new Map<string,string>()
  const legAllocations=new Map<string,LotPartRef[]>()
  for(const root of roots){
    const rootKey=lotPhysicalKey(principalId,accountId,root),prior=byRoot.get(rootKey)
    if(prior)fail('LOT_PHYSICAL_IDENTITY_CONFLICT')
    byRoot.set(rootKey,root)
    const purchaseRow=hash([root.source.sourceSha256,root.source.rowId]),purchaseOwner=purchaseRows.get(purchaseRow)
    if(purchaseOwner&&purchaseOwner!==rootKey)fail('LOT_PURCHASE_ALIAS_CONFLICT')
    purchaseRows.set(purchaseRow,rootKey)
    const ordered=[...root.parts].sort((a,b)=>units(a.fromQuantity)<units(b.fromQuantity)?-1:units(a.fromQuantity)>units(b.fromQuantity)?1:0)
    let end=0n,cost=0n,buyFee=0n,profit=0n
    const ids=new Set<string>()
    for(const part of ordered){
      const from=units(part.fromQuantity),to=units(part.toQuantity)
      if(ids.has(part.partId)||from!==end||to<=from||to>units(root.quantity))fail('LOT_PARTITION_INVALID')
      if(part.dividendBasis!=='additional'&&units(part.dividendAmount,2)!==0n)fail('LOT_DIVIDEND_DOUBLE_COUNT')
      ids.add(part.partId);end=to;cost+=units(part.costAmount,2);buyFee+=units(part.buyFeeAmount,2);profit+=units(part.requiredProfitAmount,2)
      parts.set(hash([rootKey,part.partId]),{...part,rootKey,holdingId:root.holdingId,assetId:root.assetId,market:root.market,
        currency:root.currency,quantity:decimal(to-from),costMaterialSha256:hash(lotCostMaterial(root))})
    }
    if(end!==units(root.quantity)||cost!==units(root.costAmount,2)||buyFee!==units(root.buyFeeAmount,2)
      ||profit!==units(root.requiredProfitAmount,2))fail('LOT_COST_CONSERVATION_FAILED')
    for(const alias of root.legacyAliases){
      const key=hash([alias.lotRef,alias.sourceRef,alias.sourceSha256])
      if(aliases.has(key))fail('LOT_LEGACY_ALIAS_CONFLICT')
      aliases.set(key,rootKey)
      const sourceKey=hash([alias.sourceRef,alias.sourceSha256]),sourceOwner=legacySources.get(sourceKey)
      if(sourceOwner&&sourceOwner!==rootKey)fail('LOT_LEGACY_ALIAS_CONFLICT')
      legacySources.set(sourceKey,rootKey)
    }
    for(const allocation of root.legAllocations){
      if(new Set(allocation.partIds).size!==allocation.partIds.length||allocation.partIds.some(id=>!ids.has(id)))fail('LOT_LEG_ALLOCATION_INVALID')
      const key=hash([allocation.sourceRef,allocation.sourceSha256,allocation.sourceLegId])
      const refs=allocation.partIds.map(partId=>({rootKey,partId})),previous=legAllocations.get(key)??[]
      if(previous.some(ref=>refs.some(next=>ref.rootKey===next.rootKey&&ref.partId===next.partId)))fail('LOT_LEG_ALLOCATION_INVALID')
      legAllocations.set(key,[...previous,...refs])
    }
  }
  return {roots:byRoot,parts,aliases,legAllocations,purchaseRows,legacySources}
}
export function selectLotParts(catalog:ReturnType<typeof compileLotCatalog>,refs:readonly LotPartRef[]){
  const keys=new Set<string>()
  return refs.map(ref=>{
    const key=hash([ref.rootKey,ref.partId]),part=catalog.parts.get(key)
    if(!part||keys.has(key))fail('LOT_PART_REFERENCE_INVALID')
    keys.add(key);return part
  })
}
export type LotProfitRequest={kind:'release'|'directive';targetId:string;holdingId:string;scope:LotProfitClaim['scope'];
  quantity:string;ruleSha256:string;minimumNetProfit:string|null;evidenceSha256:string;legId:string;
  price:string|null;gross:string;fee:string}
export function validateLotProfitClaim(ctx:AccountContext,claim:LotProfitClaim,request:LotProfitRequest,at:string){
  const holding=ctx.snapshot?.holdings.find(row=>row.holdingId===request.holdingId)
  if(!holding||claim.principalId!==ctx.snapshot!.principalId||claim.accountId!==ctx.snapshot!.accountId
    ||claim.holdingId!==holding.holdingId||claim.assetId!==holding.assetId||claim.market!==holding.market||claim.currency!==holding.currency
    ||claim.snapshotId!==ctx.snapshot!.snapshotId||claim.snapshotVersion!==ctx.snapshotVersion||claim.sourceSetSha256!==ctx.snapshot!.sourceSetSha256
    ||claim.holdingVersion!==holding.version||claim.roleVersion!==(ctx.roleVersion??0)||claim.sliceVersion!==ctx.sliceVersion
    ||claim.kind!==request.kind||claim.targetId!==request.targetId||claim.ruleSha256!==request.ruleSha256
    ||hash(claim.scope)!==hash(request.scope))fail('LOT_PROFIT_SCOPE_MISMATCH')
  if(compareTransitionCashInstants(claim.asOf,at)>0||compareTransitionCashInstants(claim.validUntil,at)<=0
    ||compareTransitionCashInstants(claim.asOf,ctx.snapshot!.asOf)<0)fail('LOT_PROFIT_SOURCE_EXPIRED')
  const catalog=compileLotCatalog(claim.principalId,claim.accountId,claim.roots),parts=selectLotParts(catalog,claim.selectedParts)
  if(claim.roots.some(root=>compareTransitionCashInstants(root.source.asOf,claim.asOf)>0))fail('LOT_PROFIT_SOURCE_EXPIRED')
  const disjointKeys=new Set<string>()
  for(const alias of claim.disjointLegacyLots){
    const key=hash([alias.lotRef,alias.sourceRef,alias.sourceSha256])
    if(disjointKeys.has(key)||catalog.aliases.has(key))fail('LOT_LEGACY_ALIAS_CONFLICT')
    disjointKeys.add(key)
  }
  if(parts.some(part=>part.holdingId!==holding.holdingId||part.assetId!==holding.assetId||part.market!==holding.market
    ||part.currency!==holding.currency||hash(part.ownerScope)!==hash(request.scope)))fail('LOT_PROFIT_SCOPE_MISMATCH')
  if(parts.reduce((sum,part)=>sum+units(part.quantity),0n)!==units(request.quantity)
    ||units(claim.execution.quantity)!==units(request.quantity))fail('LOT_PROFIT_QUANTITY_MISMATCH')
  const execution=claim.execution
  if(execution.evidenceSha256!==request.evidenceSha256||execution.legId!==request.legId
    ||units(execution.gross,2)!==units(request.gross,2)||execution.fee===null||units(execution.fee,2)!==units(request.fee,2))
    fail('LOT_PROFIT_EXECUTION_MISMATCH')
  if(execution.tax===null)fail('LOT_PROFIT_TAX_REQUIRED')
  if(request.price===null||execution.price===null||units(request.price)<=0n||units(execution.price)!==units(request.price))
    fail('LOT_PROFIT_PRICE_FLOOR_REQUIRED')
  if(units(request.gross,2)!==units(request.quantity)*units(request.price)/100000000000000n)fail('LOT_PROFIT_GROSS_MISMATCH')
  if(request.minimumNetProfit===null)fail('LOT_PROFIT_THRESHOLD_REQUIRED')
  let cost=0n,buyFee=0n,dividend=0n,required=0n
  for(const part of parts){cost+=units(part.costAmount,2);buyFee+=units(part.buyFeeAmount,2)
    required+=units(part.requiredProfitAmount,2);if(part.dividendBasis==='additional')dividend+=units(part.dividendAmount,2)}
  const netProfit=units(request.gross,2)-units(execution.fee,2)-units(execution.tax,2)-cost-buyFee+dividend
  if(netProfit<units(request.minimumNetProfit,2)||netProfit<required)fail('LOT_PROFIT_THRESHOLD_NOT_MET')
  return {catalog,parts,netProfit:decimal(netProfit,2),costAmount:decimal(cost,2),buyFeeAmount:decimal(buyFee,2),
    dividendAmount:decimal(dividend,2),requiredProfitAmount:decimal(required,2)}
}
export type LotAllocationUse={ownerId:string;proof:LotProfitClaim;parts:LotPartRef[]}
export function validateSharedLotParts(principalId:string,accountId:string,uses:readonly LotAllocationUse[]){
  const materials=new Map<string,string>(),partOwners=new Map<string,string>(),aliases=new Map<string,string>()
  const purchaseRows=new Map<string,string>(),legacySources=new Map<string,string>()
  for(const use of uses){
    if(use.proof.principalId!==principalId||use.proof.accountId!==accountId)fail('LOT_PROFIT_SCOPE_MISMATCH')
    const catalog=compileLotCatalog(principalId,accountId,use.proof.roots)
    for(const [sourceMap,targetMap,error]of [[catalog.purchaseRows,purchaseRows,'LOT_PURCHASE_ALIAS_CONFLICT'],
      [catalog.legacySources,legacySources,'LOT_LEGACY_ALIAS_CONFLICT']] as const)for(const [key,rootKey]of sourceMap){
      const prior=targetMap.get(key)
      if(prior&&prior!==rootKey)fail(error)
      targetMap.set(key,rootKey)
    }
    for(const [rootKey,root]of catalog.roots){
      const material=hash(lotCostMaterial(root)),prior=materials.get(rootKey)
      if(prior&&prior!==material)fail('LOT_COST_IDENTITY_CHANGED')
      materials.set(rootKey,material)
    }
    for(const [alias,rootKey]of catalog.aliases){
      const prior=aliases.get(alias)
      if(prior&&prior!==rootKey)fail('LOT_LEGACY_ALIAS_CONFLICT')
      aliases.set(alias,rootKey)
    }
    for(const part of selectLotParts(catalog,use.parts)){
      const key=hash([part.rootKey,part.partId]),prior=partOwners.get(key)
      if(prior&&prior!==use.ownerId)fail('LOT_PART_ALREADY_COMMITTED')
      partOwners.set(key,use.ownerId)
    }
  }
  return {rootCount:materials.size,consumedOrCommittedPartCount:partOwners.size,
    digest:hash([...partOwners].sort(([a],[b])=>a.localeCompare(b)))}
}
// Without exact allocation of a partial fill, its original cost portions stay
// protected. Closing an order is not evidence that its purchase cost is unused.
export function heldLotParts(proof:LotProfitClaim,parts:readonly LotPartRef[],filledQuantity:string,activeQuantity:string,
  realized:readonly {eventId:string;quantity:string;parts:LotPartRef[]}[]=[]){
  const filled=units(filledQuantity),active=units(activeQuantity)
  if(filled===0n&&realized.length)fail('LOT_REALIZED_QUANTITY_CONFLICT')
  if(filled===0n&&active===0n)return []
  const catalog=compileLotCatalog(proof.principalId,proof.accountId,proof.roots),original=selectLotParts(catalog,parts)
  const total=original.reduce((sum,part)=>sum+units(part.quantity),0n)
  if(filled<0n||active<0n||filled+active>total)fail('LOT_CONSUMPTION_QUANTITY_CONFLICT')
  if(filled===0n||!realized.length)return [...parts]
  const originalKeys=new Set(parts.map(part=>hash(part))),used=new Set<string>(),events=new Set<string>()
  let assigned=0n
  for(const row of realized){
    if(events.has(row.eventId))fail('LOT_REALIZED_EVENT_CONFLICT')
    events.add(row.eventId)
    const selected=selectLotParts(catalog,row.parts)
    if(selected.reduce((sum,part)=>sum+units(part.quantity),0n)!==units(row.quantity))fail('LOT_REALIZED_QUANTITY_CONFLICT')
    for(const part of row.parts){
      const key=hash(part)
      if(!originalKeys.has(key)||used.has(key))fail('LOT_REALIZED_PART_CONFLICT')
      used.add(key)
    }
    assigned+=units(row.quantity)
  }
  if(assigned>filled)fail('LOT_REALIZED_QUANTITY_CONFLICT')
  if(assigned!==filled||active>0n)return [...parts]
  return parts.filter(part=>used.has(hash(part)))
}

export function foldTransitionDirectives(records:readonly TransitionPolicyRecord[]){
  const active=new Map<string,TransitionDirective>(),known=new Map<string,TransitionDirective>(),revoked=new Set<string>()
  for(const record of [...records].sort((a,b)=>a.version-b.version||a.id.localeCompare(b.id))){
    for(const id of record.revokedDirectiveIds??[]){
      if(!known.has(id))fail('TRANSITION_DIRECTIVE_NOT_FOUND')
      active.delete(id);revoked.add(id)
    }
    for(const row of record.directives??[]){
      const previous=known.get(row.directiveId)
      if(revoked.has(row.directiveId)||previous&&hash(previous)!==hash(row))fail('TRANSITION_DIRECTIVE_IDENTITY_CONFLICT')
      known.set(row.directiveId,row);active.set(row.directiveId,row)
    }
  }
  return {active:[...active.values()].sort((a,b)=>a.directiveId.localeCompare(b.directiveId)),known,revoked}
}

export type TransitionDirectionCandidate={legId:string;instrumentId:string;market:string|null;currency:string|null;
  holdingId:string|null;roleId:string|null;sliceId:string|null;parentHoldingId:string|null;parentRoleId:string|null;
  parentExpected:boolean;parentResidual:boolean;independentPurposeProven:boolean}
export function transitionDirectionBlockers(ctx:AccountContext,directives:readonly TransitionDirective[],
  candidate:TransitionDirectionCandidate){
  const matching=directives.filter(row=>row.security.assetId===candidate.instrumentId
    &&(candidate.market===null||row.security.market===candidate.market)
    &&(candidate.currency===null||row.security.currency===candidate.currency))
  if(!matching.length)return []
  const unresolved=()=>['TRANSITION_DIRECTION_SCOPE_UNRESOLVED']
  if(candidate.market===null||candidate.currency===null)return unresolved()
  const holdings=ctx.snapshot?.holdings??[],roles=ctx.roleAllocationSet?.input.rows??[]
  const slices=ctx.managedSlices??ctx.assignment?.allocations??[]
  const role=candidate.roleId?roles.find(row=>row.roleId===candidate.roleId):null
  const parentRole=candidate.parentRoleId?roles.find(row=>row.roleId===candidate.parentRoleId):null
  const slice=candidate.sliceId?slices.find(row=>row.sliceId===candidate.sliceId):null
  if(candidate.roleId&&!role||candidate.parentRoleId&&!parentRole||candidate.sliceId&&!slice
    ||candidate.parentExpected&&!candidate.parentHoldingId&&!candidate.parentRoleId)return unresolved()
  const ids=[candidate.holdingId,role?.holdingId,slice?.holdingId,candidate.parentHoldingId,parentRole?.holdingId].filter((id):id is string=>!!id)
  if(new Set(ids).size>1||candidate.parentRoleId&&candidate.roleId&&candidate.parentRoleId!==candidate.roleId)return unresolved()
  if(candidate.parentResidual&&candidate.parentRoleId||candidate.parentExpected&&!parentRole&&(role||slice))return unresolved()
  const holdingId=ids[0],holding=holdingId?holdings.find(row=>row.holdingId===holdingId):null
  if(holdingId&&(!holding||holding.assetId!==candidate.instrumentId||holding.market!==candidate.market
    ||holding.currency!==candidate.currency))return unresolved()
  if(role?.managedSliceId&&candidate.sliceId&&role.managedSliceId!==candidate.sliceId)return unresolved()
  const formalSlice=candidate.sliceId??role?.managedSliceId
  if(formalSlice&&candidate.parentExpected&&(!parentRole||parentRole.managedSliceId!==formalSlice))return unresolved()
  // A verified formal slice cannot be controlled by an unmanaged directive. A parent
  // identity must agree first; an arbitrary slice label must not override that identity.
  if(slice||role?.managedSliceId||parentRole?.managedSliceId)return []
  if(candidate.independentPurposeProven&&!candidate.parentExpected&&!holdingId)return []
  if(!holdingId)return unresolved()
  for(const directive of matching.filter(row=>row.holdingId===holdingId)){
    const selectedRole=parentRole??role
    if(candidate.parentResidual&&directive.scope.kind==='transition_role')continue
    if(directive.scope.kind==='transition_role'&&selectedRole&&selectedRole.roleId!==directive.scope.roleId)continue
    if(directive.scope.kind==='unmanaged_residual'&&selectedRole)continue
    return [directive.effect==='review_conflict'?'TRANSITION_DIRECTION_REVIEW_REQUIRED':'TRANSITION_DIRECTION_CONFLICT']
  }
  return []
}

export type TransitionPpBridgeInput={principalId:string;accountId:string;batchRef:FundingBatchRef;
  metadata:VerifiedPpFundingMetadata;obligations:readonly TransitionObligation[];
  claims:readonly {ref:string;sha256:string;claim:PpFundingBridgeClaim}[];
  purchases:readonly {legId:string;fundingKey:string;amount:string}[];
  priorMappings:readonly {fundingKey:string;partKeys:readonly string[];batchKey:string}[];now:string}
export function prepareTransitionPpBridges(input:TransitionPpBridgeInput){
  const frame=input.metadata,batchKey=hash(input.batchRef),byKey=new Map<string,{ref:string;sha256:string;claim:PpFundingBridgeClaim}>()
  const sourcePartCalendars=new Map<string,VerifiedPpFundingMetadata['redemptions'][number]['calendar']>()
  const active=input.claims.filter(({claim,sha256})=>hash(claim)===sha256&&claim.principalId===input.principalId&&claim.accountId===input.accountId
    &&compareTransitionCashInstants(claim.asOf,input.now)<=0&&compareTransitionCashInstants(claim.validUntil,input.now)>0)
  for(const fundingKey of new Set(input.purchases.map(row=>row.fundingKey))){
    const redemption=frame.redemptions.find(row=>row.identity.fundingKey===fundingKey)
    if(!redemption)fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
    const candidates=active.filter(({claim})=>hash(claim.batchRef)===batchKey&&claim.ppScopeSha256===frame.scopeSha256
      &&claim.stageInputSha256===frame.stageInputSha256&&claim.ledgerSha256===frame.ledgerSha256
      &&claim.commonSessionsSha256===frame.commonSessionsSha256&&claim.lookthroughSha256===frame.lookthroughSha256
      &&compareTransitionCashInstants(claim.asOf,frame.asOf)>=0&&hash(claim.redemption)===hash(redemption.identity))
    if(!candidates.length)fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
    if(new Set(candidates.map(({claim})=>hash(claim.parts))).size!==1)fail('TRANSITION_PP_FUNDING_BRIDGE_CONFLICT')
    const selected=[...candidates].sort((a,b)=>a.ref.localeCompare(b.ref))[0]
    if(new Set(selected.claim.parts.map(row=>row.partKey)).size!==selected.claim.parts.length)fail('TRANSITION_PP_FUNDING_BRIDGE_CONFLICT')
    let gross=0n,fee=0n,net=0n,latest:string|null=null
    for(const mapped of selected.claim.parts){
      const obligation=input.obligations.find(row=>row.id===mapped.obligationId)
      const event=obligation?.events.find(row=>row.eventType==='settled'&&row.eventId===mapped.settlementEventId)
      if(!obligation?.fundingBatchRef||hash(obligation.fundingBatchRef)!==batchKey||obligation.assetId!==redemption.identity.instrumentId
        ||obligation.market!==redemption.sourceMarket||obligation.currency!=='CNY'||!event||event.eventType!=='settled'
        ||event.currency!=='CNY'||hash(event)!==mapped.settlementEventSha256)fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
      const part=event.parts.find(row=>hash([event.brokerNamespace,event.market,event.settlementId,row.settlementPartId])===mapped.partKey)
      if(!part||part.fee===null||part.tax===null||part.net===null||hash(part)!==mapped.partSha256)
        fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
      gross+=units(part.gross,2);fee+=units(part.fee,2)+units(part.tax,2);net+=units(part.net,2)
      if(!latest||compareTransitionCashInstants(event.occurredAt,latest)>0)latest=event.occurredAt
      const prior=sourcePartCalendars.get(mapped.partKey)
      if(prior&&hash(prior)!==hash(redemption.calendar))fail('TRANSITION_PP_FUNDING_BRIDGE_CONFLICT')
      sourcePartCalendars.set(mapped.partKey,redemption.calendar)
    }
    if(!latest||compareTransitionCashInstants(latest,redemption.settledAt)!==0
      ||gross!==units(redemption.gross,2)||fee!==units(redemption.fee,2)||net!==units(redemption.net,2))
      fail('TRANSITION_PP_FUNDING_BRIDGE_REQUIRED')
    const partKeys=selected.claim.parts.map(row=>row.partKey)
    for(const prior of [...input.priorMappings,...active.map(({claim})=>({fundingKey:claim.redemption.fundingKey,
      partKeys:claim.parts.map(row=>row.partKey),batchKey:hash(claim.batchRef)}))]){
      if(prior.fundingKey===fundingKey&&(prior.batchKey!==batchKey
        ||hash([...prior.partKeys].sort())!==hash([...partKeys].sort()))
        ||prior.fundingKey!==fundingKey&&prior.partKeys.some(key=>partKeys.includes(key)))
        fail('TRANSITION_PP_FUNDING_BRIDGE_CONFLICT')
    }
    byKey.set(fundingKey,selected)
  }
  return {byKey,sourcePartCalendars}
}
export function validateTransitionPpAllocation(input:TransitionPpBridgeInput,projection:ReturnType<typeof projectTransitionBatchFunding>){
  if(projection.blockers.length)fail(projection.blockers[0])
  const prepared=prepareTransitionPpBridges(input)
  if(compareTransitionCashInstants(input.metadata.asOf,projection.settledAt??input.now)<=0)
    fail('TRANSITION_PP_LOOKTHROUGH_REQUIRED')
  const result:NonNullable<TransitionDependencyRef['ppFundingBridges']>=[]
  for(const [fundingKey,source]of prepared.byKey){
    const keys=source.claim.parts.map(row=>row.partKey)
    const amount=projection.settlementAllocations.filter(row=>keys.includes(row.partKey))
      .reduce((sum,row)=>sum+units(row.amount,2),0n)
    const requested=input.purchases.filter(row=>row.fundingKey===fundingKey).reduce((sum,row)=>sum+units(row.amount,2),0n)
    if(amount!==requested)fail('TRANSITION_PP_FUNDING_ALLOCATION_MISMATCH')
    result.push({fundingKey,partKeys:keys.sort(),sourceRef:source.ref,sourceSha256:source.sha256,
      stageInputSha256:input.metadata.stageInputSha256,ledgerSha256:input.metadata.ledgerSha256,
      commonSessionsSha256:input.metadata.commonSessionsSha256,lookthroughSha256:input.metadata.lookthroughSha256})
  }
  if(projection.settlementPartKeys.some(key=>!result.some(row=>row.partKeys.includes(key))))
    fail('TRANSITION_PP_FUNDING_ALLOCATION_MISMATCH')
  return result.sort((a,b)=>a.fundingKey.localeCompare(b.fundingKey))
}

export const independentFundingOriginKey=(claim:IndependentFundingClaim)=>hash([
  'independent-funding-origin.v1',claim.principalId,claim.accountId,claim.currency,
  claim.economicOrigin.namespace,claim.economicOrigin.id,
])
export function projectIndependentFundingCapacity(input:{initialCapacity:string;currentBalance:string;spent:string;
  uncoveredSpent:string;commitments:string;sharedAvailable:string;requested:string}){
  const values=Object.fromEntries(Object.entries(input).map(([key,value])=>[key,units(value,2)]))
  if(Object.values(values).some(value=>value<0n)||values.uncoveredSpent>values.spent)fail('TRANSITION_INDEPENDENT_HISTORY_REQUIRED')
  const limits=[values.initialCapacity-values.spent-values.commitments,
    values.currentBalance-values.uncoveredSpent-values.commitments,values.sharedAvailable]
  const raw=limits.reduce((a,b)=>a<b?a:b),available=raw<0n?0n:raw
  return {availableAmount:decimal(available,2),requiredAmount:input.requested,
    blockers:values.requested>available?['TRANSITION_INDEPENDENT_CAPACITY_EXCEEDED']:[]}
}

export type QuantityNode = {
  key: string; holdingId: string; parentKey: string | null; quantity: string
  kind: 'holding' | 'managed_slice' | 'role' | 'unmanaged_residual'; referenceId: string
}
export const transitionNodeKey = (kind: QuantityNode['kind'], holdingId: string, referenceId = holdingId) =>
  hash([kind, holdingId, referenceId])

export function transitionQuantityNodes(ctx: AccountContext): QuantityNode[] {
  const nodes: QuantityNode[] = []
  for (const holding of ctx.snapshot?.holdings ?? []) {
    const holdingKey = transitionNodeKey('holding', holding.holdingId)
    nodes.push({ key: holdingKey, holdingId: holding.holdingId, parentKey: null,
      quantity: holding.quantity, kind: 'holding', referenceId: holding.holdingId })
    const slices = (ctx.managedSlices ?? ctx.assignment?.allocations ?? []).filter(row => row.holdingId === holding.holdingId)
    const roles = (ctx.roleAllocationSet?.input.rows ?? []).filter(row => row.holdingId === holding.holdingId)
    let managed = 0n, unlinked = 0n
    for (const slice of slices) {
      const quantity = units(slice.allocatedQuantity)
      managed += quantity
      nodes.push({ key: transitionNodeKey('managed_slice', holding.holdingId, slice.sliceId), holdingId: holding.holdingId,
        parentKey: holdingKey, quantity: slice.allocatedQuantity, kind: 'managed_slice', referenceId: slice.sliceId })
    }
    const linked = new Map<string, bigint>()
    for (const role of roles) {
      if (role.managedSliceId === null) unlinked += units(role.quantity)
      else {
        if (!slices.some(row => row.sliceId === role.managedSliceId)) fail('ROLE_MANAGED_SLICE_UNKNOWN')
        linked.set(role.managedSliceId, (linked.get(role.managedSliceId) ?? 0n) + units(role.quantity))
      }
      nodes.push({ key: transitionNodeKey('role', holding.holdingId, role.roleId), holdingId: holding.holdingId,
        parentKey: role.managedSliceId === null ? holdingKey
          : transitionNodeKey('managed_slice', holding.holdingId, role.managedSliceId),
        quantity: role.quantity, kind: 'role', referenceId: role.roleId })
    }
    for (const slice of slices) if ((linked.get(slice.sliceId) ?? 0n) > units(slice.allocatedQuantity)) fail('ROLE_SLICE_OVERALLOCATED')
    if (managed + unlinked > units(holding.quantity)) fail('ROLE_UNMANAGED_OVERALLOCATED')
    nodes.push({ key: transitionNodeKey('unmanaged_residual', holding.holdingId), holdingId: holding.holdingId,
      parentKey: holdingKey, quantity: decimal(units(holding.quantity) - managed - unlinked),
      kind: 'unmanaged_residual', referenceId: holding.holdingId })
  }
  if (new Set(nodes.map(row => row.key)).size !== nodes.length) fail('TRANSITION_SCOPE_OVERLAP')
  return nodes
}

export function releaseScopeNode(ctx: AccountContext, holdingId: string, scope: TransitionScope): string {
  if (scope.kind === 'unmanaged_residual') return transitionNodeKey('unmanaged_residual', holdingId)
  if (scope.roleVersion !== (ctx.roleVersion ?? 0)) fail('ROLE_VERSION_CONFLICT')
  const row = ctx.roleAllocationSet?.input.rows.find(role => role.roleId === scope.roleId && role.holdingId === holdingId)
  if (!row || row.managedSliceId !== null || !['legacy', 'transition'].includes(row.managementState))
    fail('TRANSITION_SCOPE_OVERLAP')
  return transitionNodeKey('role', holdingId, scope.roleId)
}

// Both legacy reservations and new transition obligations are normalized by the
// application inside its writer transaction. This is a projection, not a second ledger.
export type QuantityObligation = {
  id: string; holdingId: string; nodeKey: string | null; unsubmittedQuantity: string
  openOrders: Array<{ orderKey: string; quantity: string }>
  uncoveredFills: Array<{ fillId: string; orderKey: string; quantity: string }>
}
export type SellableCoverage = {
  snapshotId: string; holdingId: string; orderKey: string; deductedQuantity: string
}
export const transitionFillKey=(event:Pick<Extract<TransitionEvent,{eventType:'fill'}>,'brokerNamespace'|'market'|'brokerExecutionId'>)=>
  hash(['fill',event.brokerNamespace,event.market,event.brokerExecutionId])
export function transitionFillCovered(event:Extract<TransitionEvent,{eventType:'fill'}>,ids:ReadonlySet<string>,events:readonly TransitionEvent[]){
  if(ids.has(transitionFillKey(event)))return true
  if(!ids.has(event.brokerExecutionId))return false
  // Historical bare IDs are usable only when the namespace is uniquely known.
  const candidates=new Set(events.filter(row=>row.eventType==='fill'&&row.brokerExecutionId===event.brokerExecutionId)
    .map(row=>row.eventType==='fill'?transitionFillKey(row):''))
  return candidates.size===1
}
export function transitionObligationQuantity(row: TransitionObligation): QuantityObligation {
  const progress = foldTransitionObligation(row.acceptedQuantity, row.withdrawnQuantity, row.events,
    new Set(row.includedFillIds), new Set(row.settledFillIds))
  const seen = new Set<string>(), orders = new Map<string, bigint>()
  const uncoveredFills: QuantityObligation['uncoveredFills'] = []
  for (const event of row.events) {
    const identity = hash([event.brokerNamespace, event.market, event.eventType,
      event.eventType === 'fill' ? event.brokerExecutionId : event.eventType === 'cancel' ? event.cancelId
        : event.eventType === 'settled' ? event.settlementId : event.brokerOrderId])
    if (seen.has(identity)) continue
    seen.add(identity)
    const orderKey = hash([event.brokerNamespace, event.market, event.brokerOrderId])
    if (event.eventType !== 'settled') orders.set(orderKey, (orders.get(orderKey) ?? 0n)
      + (event.eventType === 'submitted' ? units(event.quantity) : -units(event.quantity)))
    if (event.eventType === 'fill' && !transitionFillCovered(event,new Set(row.includedFillIds),row.events))
      uncoveredFills.push({ fillId: transitionFillKey(event), orderKey, quantity: event.quantity })
  }
  return { id: row.id, holdingId: row.holdingId, nodeKey: row.nodeKey,
    unsubmittedQuantity: progress.unsubmittedQuantity,
    openOrders: [...orders].filter(([,quantity]) => quantity > 0n).map(([orderKey,quantity]) => ({orderKey,quantity:decimal(quantity)})),
    uncoveredFills }
}
export function projectTransitionConstraints(ctx: AccountContext, obligations: readonly QuantityObligation[], coverage: readonly SellableCoverage[]) {
  const nodes = transitionQuantityNodes(ctx), byKey = new Map(nodes.map(row => [row.key, row]))
  const occupied = new Map<string, bigint>(), holdingUncovered = new Map<string, bigint>()
  const unknownHoldings = new Set<string>(), owners = new Map<string, string>(), fills = new Set<string>()
  const frozen = new Map<string, bigint>(), ids = new Set<string>()
  for (const row of coverage) {
    if (row.snapshotId !== ctx.snapshot?.snapshotId) fail('CASH_COVERAGE_TIME_MISMATCH')
    const key = hash([row.holdingId, row.orderKey]), amount = units(row.deductedQuantity)
    if (frozen.has(key) && frozen.get(key) !== amount) fail('BROKER_ORDER_IDENTITY_CONFLICT')
    frozen.set(key, amount)
  }
  for (const obligation of obligations) {
    if (ids.has(obligation.id)) fail('DUPLICATE_TRANSITION_OBLIGATION')
    ids.add(obligation.id)
    const byOrder = new Map<string, bigint>()
    for (const row of [...obligation.openOrders, ...obligation.uncoveredFills]) {
      const ownerKey = hash([obligation.holdingId, row.orderKey])
      if (owners.has(ownerKey) && owners.get(ownerKey) !== obligation.id) fail('BROKER_ORDER_IDENTITY_CONFLICT')
      owners.set(ownerKey, obligation.id)
      if ('fillId' in row) {
        const key = hash([obligation.holdingId, row.fillId])
        if (fills.has(key)) fail('DUPLICATE_TRANSITION_EVENT')
        fills.add(key)
      }
      byOrder.set(row.orderKey, (byOrder.get(row.orderKey) ?? 0n) + units(row.quantity))
    }
    let book = units(obligation.unsubmittedQuantity), uncovered = book
    for (const [order, amount] of byOrder) {
      book += amount
      const covered = frozen.get(hash([obligation.holdingId, order])) ?? 0n
      uncovered += amount > covered ? amount - covered : 0n
    }
    holdingUncovered.set(obligation.holdingId, (holdingUncovered.get(obligation.holdingId) ?? 0n) + uncovered)
    let node = obligation.nodeKey === null ? undefined : byKey.get(obligation.nodeKey)
    if (!node || node.holdingId !== obligation.holdingId) { unknownHoldings.add(obligation.holdingId); continue }
    const visited = new Set<string>()
    while (node) {
      if (visited.has(node.key)) fail('TRANSITION_SCOPE_OVERLAP')
      visited.add(node.key)
      occupied.set(node.key, (occupied.get(node.key) ?? 0n) + book)
      node = node.parentKey === null ? undefined : byKey.get(node.parentKey)
    }
  }
  const holdings = (ctx.snapshot?.holdings ?? []).map(holding => {
    const blockers = unknownHoldings.has(holding.holdingId) ? ['TRANSITION_SCOPE_UNRESOLVED'] : []
    if (holding.sellableQuantity === null) blockers.push('SELLABLE_QUANTITY_UNKNOWN')
    const available = holding.sellableQuantity === null ? null : units(holding.sellableQuantity)
    const uncovered = holdingUncovered.get(holding.holdingId) ?? 0n
    return { holdingId: holding.holdingId, blockers, sellableLowerBound: blockers.length || available === null ? null
      : decimal(available > uncovered ? available - uncovered : 0n) }
  })
  return {
    holdings,
    nodes: nodes.map(node => {
      const used = occupied.get(node.key) ?? 0n, quantity = units(node.quantity)
      return { ...node, occupiedQuantity: decimal(used), bookFree: decimal(quantity > used ? quantity - used : 0n) }
    }),
  }
}

export function validateTransitionSellRequests(ctx: AccountContext, obligations: readonly QuantityObligation[], coverage: readonly SellableCoverage[],
  requests: readonly { nodeKey: string; quantity: string }[]) {
  const projection = projectTransitionConstraints(ctx, obligations, coverage)
  const nodes = new Map(projection.nodes.map(row => [row.key, row])), totals = new Map<string, bigint>()
  for (const request of requests) {
    if (units(request.quantity) <= 0n) fail('POSITIVE_QUANTITY_REQUIRED')
    let node = nodes.get(request.nodeKey)
    if (!node) fail('TRANSITION_SCOPE_OVERLAP')
    while (node) {
      const total = (totals.get(node.key) ?? 0n) + units(request.quantity)
      totals.set(node.key, total)
      if (total > units(node.bookFree)) fail('TRANSITION_SCOPE_OVERLAP')
      if (node.kind === 'holding') {
        const lower = projection.holdings.find(row => row.holdingId === node!.holdingId)!.sellableLowerBound
        if (lower === null) fail('TRANSITION_SCOPE_UNRESOLVED')
        if (total > units(lower)) fail('EXECUTION_SELLABLE_LIMIT')
      }
      node = node.parentKey === null ? undefined : nodes.get(node.parentKey)
    }
  }
  return projection
}

export type CashGuard = { key: string; amount: string | null; alreadyExcluded: boolean; reason: string }
export function transitionCashLowerBound(baseUsableAmount: string | null, guards: readonly CashGuard[]) {
  const parts = new Map<string, { amount: bigint; alreadyExcluded: boolean }>(), blockers = new Set<string>()
  for (const guard of guards) {
    if (guard.amount === null) { blockers.add(guard.reason); continue }
    const amount = units(guard.amount, 2), previous = parts.get(guard.key)
    if (previous && (previous.amount !== amount || previous.alreadyExcluded !== guard.alreadyExcluded)) {
      blockers.add('TRANSITION_CASH_PROOF_REQUIRED'); continue
    }
    parts.set(guard.key, { amount, alreadyExcluded: guard.alreadyExcluded })
  }
  const protectedAmount = [...parts.values()].reduce((sum, part) => sum + (part.alreadyExcluded ? 0n : part.amount), 0n)
  if (baseUsableAmount === null) blockers.add('CASH_AVAILABLE_UNKNOWN')
  const base = baseUsableAmount === null ? 0n : units(baseUsableAmount, 2)
  return { protectedAmount: decimal(protectedAmount, 2), usableAmount: blockers.size ? null
    : decimal(base > protectedAmount ? base - protectedAmount : 0n, 2), blockers: [...blockers].sort() }
}

export function fundingFamilyKey(input: { batchRef: FundingBatchRef; instanceId: string;
  strategyReleaseId: string; releaseArtifactSha256: string; planningPurposeId: string; sourceFamilyId: string }) {
  return hash({ batchRef: input.batchRef, instanceId: input.instanceId, strategyReleaseId: input.strategyReleaseId,
    releaseArtifactSha256: input.releaseArtifactSha256, planningPurposeId: input.planningPurposeId, sourceFamilyId: input.sourceFamilyId })
}

export const transitionFundingRulesDigest=(rules:TransitionPolicy['rules'])=>
  hash([...rules].sort((a,b)=>a.ruleId.localeCompare(b.ruleId)))
export const transitionFundingRuleKeys=(rules:TransitionPolicy['rules'])=>[...new Set(rules.flatMap(rule=>[
  `id:${rule.ruleId}`,`source:${hash([rule.sourceSha256,rule.rowId])}`,
  `authority-row:${hash([rule.sourceRef,rule.rowId])}`]))].sort()
export const transitionFundingRulesOverlap=(left:TransitionPolicy['rules'],right:TransitionPolicy['rules'])=>{
  const keys=new Set(transitionFundingRuleKeys(left))
  return transitionFundingRuleKeys(right).some(key=>keys.has(key))
}
export type FundingPartInterval={partKey:string;fromNet:string;toNet:string}
export type TransitionFundingUse = { key:string; batchKey:string; instrumentId:string; amount:string;
  occurredAt:string; kind:'commitment'|'fill'; ruleIds?:readonly string[];ruleResourceKeys?:readonly string[];
  partAllocations?:readonly FundingPartInterval[];candidate?:boolean;capacityKey?:string;accountId?:string;
  localRuleIds?:readonly string[];localRuleResourceKeys?:readonly string[] }
export type ConfirmedFundingSettlementPart={net:bigint;at:string;batchKey:string;sourceObligationId:string;releaseLegId:string;
  settlementEvidenceSha256:string;settlementPartSha256:string;availableAt?:string}

export function sliceFundingPartIntervals(parts:readonly FundingPartInterval[],offset:string,amount:string){
  let skip=units(offset,2),remaining=units(amount,2)
  if(skip<0n||remaining<0n)fail('TRANSITION_FUNDING_ALLOCATION_INVALID')
  const result:FundingPartInterval[]=[],seen:FundingPartInterval[]=[]
  for(const part of parts){
    const start=units(part.fromNet,2),end=units(part.toNet,2)
    if(start<0n||end<=start||seen.some(row=>row.partKey===part.partKey
      &&units(row.fromNet,2)<end&&start<units(row.toNet,2)))fail('TRANSITION_FUNDING_ALLOCATION_INVALID')
    seen.push(part)
    const width=end-start
    if(skip>=width){skip-=width;continue}
    if(remaining===0n){skip=0n;continue}
    const from=start+skip,available=end-from,take=remaining<available?remaining:available
    result.push({partKey:part.partKey,fromNet:decimal(from,2),toNet:decimal(from+take,2)})
    remaining-=take;skip=0n
  }
  if(skip>0n||remaining>0n)fail('TRANSITION_FUNDING_ALLOCATION_EXCEEDED')
  return result
}

export function allocateSourceFundingParts(parts:readonly FundingPartInterval[],legs:readonly {legId:string;amount:string}[]){
  if(new Set(legs.map(row=>row.legId)).size!==legs.length)fail('TRANSITION_FUNDING_ALLOCATION_INVALID')
  const allocations:Array<FundingPartInterval&{legId:string}>=[]
  let used=0n
  for(const leg of legs){
    const selected=sliceFundingPartIntervals(parts,decimal(used,2),leg.amount)
    allocations.push(...selected.map(row=>({...row,legId:leg.legId})));used+=units(leg.amount,2)
  }
  if(parts.reduce((sum,row)=>sum+units(row.toNet,2)-units(row.fromNet,2),0n)!==used)
    fail('TRANSITION_FUNDING_ALLOCATION_EXCEEDED')
  return allocations
}
type FundingCalendar={sourceSha256:string;asOf:string;validUntil:string;
  tradingIntervals:readonly {opensAt:string;closesAt:string}[]}
export const fundingLocalDate=(at:string,timezone:string)=>{
  const fields=new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(new Date(at))
  return ['year','month','day'].map(type=>fields.find(row=>row.type===type)!.value).join('-')
}

export function transitionLastInTransitAt(contexts:readonly AccountContext[],obligation:TransitionObligation,
  settlement:Extract<TransitionEvent,{eventType:'settled'}>){
  let latest:string|null=null
  for(const context of contexts){
    const coverage=context.transitionFactCoverage,snapshot=context.snapshot
    if(!snapshot||coverage?.snapshotId!==snapshot.snapshotId||coverage.sourceSetSha256!==snapshot.sourceSetSha256)continue
    const inTransit=coverage.rows.some(row=>{
      if(row.obligationId!==obligation.id||!('cashLocation'in row)||row.cashLocation!=='inTransit')return false
      if(row.kind==='included_settlement')return row.eventId===settlement.eventId&&row.settlementId===settlement.settlementId
      if(row.kind!=='included_fill')return false
      return obligation.events.some(fill=>fill.eventType==='fill'&&fill.eventId===row.eventId
        &&fill.brokerExecutionId===row.fillId&&fill.brokerNamespace===settlement.brokerNamespace&&fill.market===settlement.market
        &&settlement.parts.some(part=>part.fillId===fill.brokerExecutionId))
    })
    if(inTransit&&(!latest||compareTransitionCashInstants(snapshot.cash.asOf,latest)>0))latest=snapshot.cash.asOf
  }
  return latest
}

// This projects original confirmed facts/commitments; it never creates a funding balance.
export function confirmedTransitionBatchSettlements(input:{batchRef:FundingBatchRef;context:AccountContext;
  obligations:readonly TransitionObligation[];now:string;historicalSettlementParts?:ReadonlyMap<string,ConfirmedFundingSettlementPart>}){
  const blockers=new Set<string>(),batchKey=hash(input.batchRef),ctx=input.context
  const parts=new Map<string,ConfirmedFundingSettlementPart>()
  const physicalOwners=new Map<string,Set<string>>()
  for(const obligation of input.obligations)for(const event of obligation.events)if(event.eventType==='settled')
    for(const part of event.parts){
      const key=hash([event.brokerNamespace,event.market,event.settlementId,part.settlementPartId])
      const owners=physicalOwners.get(key)??new Set<string>()
      owners.add(hash([obligation.id,obligation.fundingBatchRef,part.fillId]));physicalOwners.set(key,owners)
    }
  const coverage=ctx.transitionFactCoverage
  if(!ctx.snapshot||(!coverage||coverage.snapshotId!==ctx.snapshot.snapshotId||coverage.sourceSetSha256!==ctx.snapshot.sourceSetSha256)
    &&!input.historicalSettlementParts?.size)
    blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED')
  const coverageRows=[...(coverage?.rows??[])]
  for(const continuation of ctx.transitionSettlementContinuations??[]){
    if(continuation.cashMaterialSha256!==transitionCashMaterialHash(ctx))continue
    const row=continuation.row
    if(!coverageRows.some(prior=>prior.kind==='included_settlement'&&prior.obligationId===row.obligationId
      &&prior.eventId===row.eventId&&prior.settlementId===row.settlementId))coverageRows.push(row)
  }
  for(const row of coverageRows){
    if(row.kind!=='included_settlement'||row.cashLocation!=='available')continue
    const obligation=input.obligations.find(item=>item.id===row.obligationId&&item.releaseLegId===row.legId)
    if(!obligation?.fundingBatchRef||hash(obligation.fundingBatchRef)!==batchKey)continue
    const event=obligation.events.find(item=>item.eventType==='settled'&&item.eventId===row.eventId)
    if(!event||event.eventType!=='settled'||event.settlementId!==row.settlementId||hash(event.parts)!==hash(row.parts)
      ||event.currency!==ctx.snapshot?.currency||compareTransitionCashInstants(event.occurredAt,input.now)>0
      ||compareTransitionCashInstants(event.occurredAt,ctx.snapshot!.cash.asOf)>0){blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED');continue}
    const origin=(ctx.transitionSettlementContinuations??[]).find(item=>item.cashMaterialSha256===transitionCashMaterialHash(ctx)
      &&item.row.obligationId===row.obligationId&&item.row.eventId===row.eventId&&item.row.settlementId===row.settlementId
      &&hash(item.row.parts)===hash(row.parts))
    const availableAt=origin?.availableAt??ctx.snapshot!.cash.asOf
    if(compareTransitionCashInstants(availableAt,event.occurredAt)<0
      ||compareTransitionCashInstants(availableAt,ctx.snapshot!.cash.asOf)>0||compareTransitionCashInstants(availableAt,input.now)>0){
      blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED');continue
    }
    for(const part of event.parts){
      const fill=obligation.events.find(item=>item.eventType==='fill'&&item.brokerNamespace===event.brokerNamespace
        &&item.market===event.market&&item.brokerExecutionId===part.fillId)
      const key=hash([event.brokerNamespace,event.market,event.settlementId,part.settlementPartId])
      if(!fill||fill.eventType!=='fill'||fill.quantity!==part.quantity||fill.gross!==part.gross
        ||part.fee===null||part.tax===null||part.net===null
        ||units(part.gross,2)-units(part.fee,2)-units(part.tax,2)!==units(part.net,2)
        ||fill.fee!==null&&fill.fee!==part.fee||fill.tax!==null&&fill.tax!==part.tax||fill.net!==null&&fill.net!==part.net
        ||compareTransitionCashInstants(fill.occurredAt,event.occurredAt)>0
        ||!transitionFillCovered(fill,new Set(obligation.includedFillIds),obligation.events)
        ||!transitionFillCovered(fill,new Set(obligation.settledFillIds),obligation.events)
        ||parts.has(key)||(physicalOwners.get(key)?.size??0)!==1){blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED');continue}
      parts.set(key,{net:units(part.net,2),at:availableAt,batchKey,sourceObligationId:obligation.id,releaseLegId:obligation.releaseLegId,
        settlementEvidenceSha256:hash(event),settlementPartSha256:hash(part)})
    }
  }
  for(const [key,part]of input.historicalSettlementParts??[]){
    const current=parts.get(key)
    if(part.batchKey!==batchKey||part.net<0n||compareTransitionCashInstants(part.at,input.now)>0
      ||current&&(current.net!==part.net||current.sourceObligationId!==part.sourceObligationId
        ||current.releaseLegId!==part.releaseLegId||current.settlementEvidenceSha256!==part.settlementEvidenceSha256
        ||current.settlementPartSha256!==part.settlementPartSha256)){
      blockers.add('TRANSITION_FUNDING_HISTORY_REQUIRED');continue
    }
    parts.set(key,current&&compareTransitionCashInstants(current.at,part.at)<0?current:part)
  }
  if(!parts.size)blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED')
  return {parts,blockers}
}

export type TransitionFundingProjectionInput={batchRef:FundingBatchRef;rules:TransitionPolicy['rules'];uses:readonly TransitionFundingUse[];
  requests:readonly {instrumentId:string;amount:string}[];calendars:ReadonlyMap<string,FundingCalendar>;
  requiredCalendars?:readonly FundingCalendar[];
  sourceCalendars?:ReadonlyMap<string,FundingCalendar|null>;sourcePartCalendars?:ReadonlyMap<string,FundingCalendar>;
  capacityKey?:string;
  eligiblePartKeys?:ReadonlySet<string>;
  additionalRuleScopes?:readonly {rules:TransitionPolicy['rules'];uses:readonly TransitionFundingUse[];clock:'available'}[];
  withdrawals?:readonly (FundingPartInterval&{key:string})[];now:string}
export function projectTransitionBatchFunding(input:TransitionFundingProjectionInput&{context:AccountContext;
  obligations:readonly TransitionObligation[];
  historicalSettlementParts?:ReadonlyMap<string,ConfirmedFundingSettlementPart>;
}){
  const {parts,blockers}=confirmedTransitionBatchSettlements(input)
  return projectConfirmedTransitionFunding(input,parts,blockers)
}

// Parts come from original confirmed settlements or an already validated physical bridge.
export function projectConfirmedTransitionFunding(input:TransitionFundingProjectionInput,
  parts:ReadonlyMap<string,ConfirmedFundingSettlementPart>,initialBlockers:ReadonlySet<string>=new Set()){
  const blockers=new Set(initialBlockers),batchKey=hash(input.batchRef),capacityKey=input.capacityKey??batchKey
  if(!parts.size)blockers.add('TRANSITION_BATCH_SETTLEMENT_REQUIRED')
  for(const part of parts.values())if(part.net<0n||part.batchKey!==batchKey
    ||compareTransitionCashInstants(part.at,part.availableAt??part.at)>0)
    blockers.add('TRANSITION_FUNDING_HISTORY_REQUIRED')
  const net=[...parts.values()].reduce((sum,row)=>sum+row.net,0n)
  const eligible=new Set([...parts].filter(([key,part])=>(!input.eligiblePartKeys||input.eligiblePartKeys.has(key))
    &&compareTransitionCashInstants(part.availableAt??part.at,input.now)<=0).map(([key])=>key))
  let missingSourceCalendar=false
  const uses=new Map<string,TransitionFundingUse>()
  for(const use of input.uses){
    if(uses.has(use.key)||compareTransitionCashInstants(use.occurredAt,input.now)>0)blockers.add('TRANSITION_FUNDING_HISTORY_REQUIRED')
    uses.set(use.key,use)
  }
  const sum=(rows:readonly {amount:string}[])=>rows.reduce((value,row)=>value+units(row.amount,2),0n)
  const allBatchUses=[...uses.values()].filter(row=>row.batchKey===batchKey)
  const batchUses=allBatchUses.filter(row=>(row.capacityKey??row.batchKey)===capacityKey),requests=sum(input.requests),used=sum(batchUses)
  const withdrawals=new Map<string,FundingPartInterval&{key:string}>()
  for(const row of input.withdrawals??[]){
    const prior=withdrawals.get(row.key)
    if(prior&&hash(prior)!==hash(row))blockers.add('TRANSFER_FUNDING_IDENTITY_CHANGED')
    withdrawals.set(row.key,row)
  }
  const ranges=new Map<string,Array<{from:bigint;to:bigint}>>()
  const addRange=(row:FundingPartInterval)=>{
    const part=parts.get(row.partKey),from=units(row.fromNet,2),to=units(row.toNet,2),prior=ranges.get(row.partKey)??[]
    if(!part||from<0n||to<=from||to>part.net){blockers.add('TRANSITION_FUNDING_HISTORY_REQUIRED');return}
    if(prior.some(item=>item.from<to&&from<item.to))blockers.add('TRANSFER_FUNDING_PART_ALREADY_COMMITTED')
    prior.push({from,to});ranges.set(row.partKey,prior)
  }
  for(const row of withdrawals.values())addRange(row)
  const withdrawn=[...withdrawals.values()].reduce((sum,row)=>{
    const amount=units(row.toNet,2)-units(row.fromNet,2);return sum+(amount>0n?amount:0n)
  },0n)
  const physical=withdrawals.size>0||batchUses.filter(row=>!row.candidate&&units(row.amount,2)>0n).every(row=>row.partAllocations!==undefined)
  if(physical)for(const row of batchUses.filter(row=>!row.candidate&&units(row.amount,2)>0n)){
    if(!row.partAllocations||row.partAllocations.reduce((sum,part)=>sum+units(part.toNet,2)-units(part.fromNet,2),0n)!==units(row.amount,2)){
      blockers.add('TRANSITION_FUNDING_HISTORY_REQUIRED');continue
    }
    for(const part of row.partAllocations)addRange(part)
  }
  const availableNet=net>withdrawn?net-withdrawn:0n
  let remaining=availableNet>used?availableNet-used:0n
  if(withdrawn>net||used>availableNet||requests>remaining)blockers.add('TRANSITION_BATCH_CAPACITY_EXCEEDED')
  const ruleScopes=[{rules:input.rules,uses:[...uses.values()],clock:'source' as const},...(input.additionalRuleScopes??[])]
  for(const scope of ruleScopes)for(const rule of scope.rules){
    if(compareTransitionCashInstants(rule.asOf,input.now)>0)blockers.add('TRANSITION_RULE_SOURCE_REQUIRED')
    let today:string
    try{today=fundingLocalDate(input.now,rule.timezone)}
    catch{blockers.add('TRANSITION_CALENDAR_REQUIRED');continue}
    let calendars:FundingCalendar[]=[]
    if((rule.minimumCommonTradingDays??0)>0){
      const named=rule.calendarId?input.calendars.get(rule.calendarId):undefined
      calendars=named?[named,...(input.requiredCalendars??[])]:[]
      if(!named||!rule.calendarSha256||named.sourceSha256!==rule.calendarSha256
        ||calendars.some(calendar=>compareTransitionCashInstants(calendar.asOf,input.now)>0
          ||compareTransitionCashInstants(calendar.validUntil,input.now)<=0)){
        blockers.add('TRANSITION_CALENDAR_REQUIRED');eligible.clear();calendars=[]
      }
    }
    // Each confirmed part keeps its own settlement clock. A later arrival cannot
    // restart old money's cooling period or lend that old clock to new money.
    for(const key of eligible){
      const part=parts.get(key)!,origin=scope.clock==='available'?(part.availableAt??part.at):part.at
      const day=fundingLocalDate(origin,rule.timezone)
      if((Date.parse(today+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000<(rule.minimumCalendarDays??0)){
        eligible.delete(key);continue
      }
      if(calendars.length){
        const source=input.sourcePartCalendars?.get(key)??input.sourceCalendars?.get(part.sourceObligationId)
        if(input.sourceCalendars&&(!source||compareTransitionCashInstants(source.asOf,input.now)>0
          ||compareTransitionCashInstants(source.validUntil,input.now)<=0)){
          missingSourceCalendar=true;eligible.delete(key);continue
        }
        const partCalendars=source?[...calendars,source]:calendars
        const completed=partCalendars.map(calendar=>new Set(calendar.tradingIntervals.filter(row=>compareTransitionCashInstants(row.opensAt,origin)>0
          &&compareTransitionCashInstants(row.closesAt,input.now)<=0&&compareTransitionCashInstants(row.closesAt,row.opensAt)>0)
          .map(row=>fundingLocalDate(row.closesAt,rule.timezone))))
        const sessions=[...completed[0]].filter(day=>completed.every(days=>days.has(day)))
        if(sessions.length<(rule.minimumCommonTradingDays??0))eligible.delete(key)
      }
    }
    const applyLimit=(limit:string|null,spent:bigint,requested:bigint,global=true)=>{
      if(limit===null)return
      const free=units(limit,2)>spent?units(limit,2)-spent:0n
      if(spent>units(limit,2)||requested>free)blockers.add('TRANSITION_FUNDING_RULE_LIMIT')
      if(global&&free<remaining)remaining=free
    }
    applyLimit(rule.batchCap,sum(scope.uses.filter(row=>row.batchKey===batchKey)),requests)
    const resourceKeys=transitionFundingRuleKeys([rule])
    const ruleUses=scope.uses.filter(row=>{
      const keys=scope.clock==='available'&&(row.localRuleResourceKeys!==undefined||row.ruleResourceKeys!==undefined)
        ?[...(row.ruleResourceKeys??[]),...(row.localRuleResourceKeys??[])]:row.ruleResourceKeys
      const ids=scope.clock==='available'&&(row.localRuleIds!==undefined||row.ruleIds!==undefined)
        ?[...(row.ruleIds??[]),...(row.localRuleIds??[])]:row.ruleIds
      return keys?resourceKeys.some(key=>keys.includes(key)):ids===undefined||ids.includes(rule.ruleId)
    })
    const samePeriod=(use:TransitionFundingUse,period:'day'|'month')=>use.kind==='commitment'
      ||(period==='day'?fundingLocalDate(use.occurredAt,rule.timezone)===today:
        fundingLocalDate(use.occurredAt,rule.timezone).slice(0,7)===today.slice(0,7))
    applyLimit(rule.monthCap,sum(ruleUses.filter(row=>samePeriod(row,'month'))),requests)
    applyLimit(rule.dailyCap,sum(ruleUses.filter(row=>samePeriod(row,'day'))),requests)
    for(const instrumentId of new Set(input.requests.map(row=>row.instrumentId)))
      applyLimit(rule.instrumentCap,sum(ruleUses.filter(row=>row.instrumentId===instrumentId)),
        sum(input.requests.filter(row=>row.instrumentId===instrumentId)),false)
  }
  const freeIntervals=(key:string)=>{
    const result:Array<{from:bigint;to:bigint}>=[];let cursor=0n
    for(const range of [...(ranges.get(key)??[])].sort((a,b)=>a.from<b.from?-1:a.from>b.from?1:0)){
      if(range.from>cursor)result.push({from:cursor,to:range.from})
      if(range.to>cursor)cursor=range.to
    }
    if(cursor<parts.get(key)!.net)result.push({from:cursor,to:parts.get(key)!.net})
    return result
  }
  const eligibleRaw=[...eligible].reduce((sum,key)=>sum+parts.get(key)!.net
    -[...withdrawals.values()].filter(row=>row.partKey===key).reduce((amount,row)=>amount+units(row.toNet,2)-units(row.fromNet,2),0n),0n)
  const eligibleNet=eligibleRaw>0n?eligibleRaw:0n
  const physicalFree=[...eligible].reduce((sum,key)=>sum+freeIntervals(key).reduce((amount,row)=>amount+row.to-row.from,0n),0n)
    -batchUses.filter(row=>row.candidate).reduce((sum,row)=>sum+units(row.amount,2),0n)
  const matureRaw=physical?physicalFree:eligibleNet-used,matureRemaining=matureRaw>0n?matureRaw:0n
  if(matureRemaining<remaining)remaining=matureRemaining
  if(missingSourceCalendar&&(used>eligibleNet||requests>matureRemaining))blockers.add('TRANSITION_COMMON_CALENDAR_REQUIRED')
  if(eligible.size<parts.size&&(requests>matureRemaining||(!physical&&used>eligibleNet)))blockers.add(input.eligiblePartKeys
    &&[...parts.keys()].some(key=>!input.eligiblePartKeys!.has(key))?'TRANSFER_FUNDING_AVAILABILITY_REQUIRED':'TRANSITION_COOLDOWN_PENDING')
  const allocated:string[]=[],settlementAllocations:Array<{partKey:string;amount:string;availableAt:string;obligationId:string;fromNet:string;toNet:string}>=[]
  let historical=used,requested=requests
  const ordered=[...eligible].sort((a,b)=>compareTransitionCashInstants(parts.get(a)!.at,parts.get(b)!.at)||a.localeCompare(b))
  if(physical){
    for(const candidate of batchUses.filter(row=>row.candidate)){
      let need=units(candidate.amount,2)
      for(const key of ordered)for(const free of freeIntervals(key))if(need>0n){
        const take=need<free.to-free.from?need:free.to-free.from
        addRange({partKey:key,fromNet:decimal(free.from,2),toNet:decimal(free.from+take,2)});need-=take
      }
      if(need>0n)blockers.add('TRANSITION_BATCH_CAPACITY_EXCEEDED')
    }
    for(const key of ordered)for(const free of freeIntervals(key))if(requested>0n){
      const part=parts.get(key)!,amount=requested<free.to-free.from?requested:free.to-free.from
      if(!allocated.includes(key))allocated.push(key);requested-=amount
      settlementAllocations.push({partKey:key,amount:decimal(amount,2),availableAt:part.availableAt??part.at,obligationId:part.sourceObligationId,
        fromNet:decimal(free.from,2),toNet:decimal(free.from+amount,2)})
    }
  }else for(const key of ordered){
    const part=parts.get(key)!,consumed=historical<part.net?historical:part.net;historical-=consumed
    const free=part.net-consumed
    if(requested>0n&&free>0n){
      const amount=requested<free?requested:free;allocated.push(key);requested-=amount
      settlementAllocations.push({partKey:key,amount:decimal(amount,2),availableAt:part.availableAt??part.at,obligationId:part.sourceObligationId,
        fromNet:decimal(consumed,2),toNet:decimal(consumed+amount,2)})
    }
  }
  if(requested>0n&&!blockers.size)blockers.add('TRANSITION_BATCH_CAPACITY_EXCEEDED')
  const settledAt=allocated.map(key=>parts.get(key)!.availableAt??parts.get(key)!.at).sort((a,b)=>compareTransitionCashInstants(b,a))[0]??null
  return {blockers:[...blockers].sort(),netAmount:decimal(net,2),transferredOutAmount:decimal(withdrawn,2),
    eligibleNetAmount:decimal(eligibleNet,2),remainingAmount:decimal(remaining,2),settledAt,
    settlementPartKeys:allocated.sort(),settlementAllocations: settlementAllocations.sort((a,b)=>a.partKey.localeCompare(b.partKey)),
    rulesDigest:transitionFundingRulesDigest(input.rules)}
}

export const transferFundingSnapshotPin=(ctx:AccountContext)=>{
  if(!ctx.snapshot||!transitionCashMaterialHash(ctx))fail('TRANSFER_FUNDING_SNAPSHOT_REQUIRED')
  return {snapshotId:ctx.snapshot.snapshotId,snapshotVersion:ctx.snapshotVersion,sourceSetSha256:ctx.snapshot.sourceSetSha256,
    cashMaterialSha256:transitionCashMaterialHash(ctx)!,cashAsOf:ctx.snapshot.cash.asOf}
}
export type TransferFundingFragment={key:string;sourceResourceKey:string;sourcePartKey:string;obligationId:string;
  fromNet:string;toNet:string;sourceGross:string;targetGross:string;targetFee:string;targetNet:string;
  sourceCurrency:TransferPart['currency'];targetCurrency:TransferPart['currency'];sourceAvailableAt:string;targetAvailableAt:string}

// Both contexts are exact confirmed cuts, not synthetic cash reconstructed from the transfer amount.
export function validateTransferFundingOrigin(input:{claim:TransferFundingClaim;sourceContext:AccountContext;targetContext:AccountContext;
  obligations:readonly TransitionObligation[];debit:TransitionTransferRecord;credit:TransitionTransferRecord;
  root:TransitionFundingBatch;rootRules:TransitionPolicy['rules'];debitLineageKey:string;creditLineageKey:string;now:string}){
  const {claim,debit,credit}=input,d=debit.part,c=credit.part
  if(claim.principalId!==d.principalId||claim.principalId!==c.principalId||claim.sourceAccountId!==d.accountId
    ||claim.targetAccountId!==c.accountId||claim.sourceAccountId===claim.targetAccountId
    ||d.direction!=='debit'||c.direction!=='credit'||d.counterpartyAccountId!==c.accountId||c.counterpartyAccountId!==d.accountId
    ||d.transferNamespace!==c.transferNamespace||d.transferRef!==c.transferRef
    ||claim.debitPartKey!==debit.id||claim.creditPartKey!==credit.id
    ||claim.debitPartSha256!==hash(d)||claim.creditPartSha256!==hash(c)
    ||debit.id!==transitionTransferPartKey(d)||credit.id!==transitionTransferPartKey(c)
    ||hash(claim.batchRef)!==hash(input.root.batchRef)||hash(d.fundingBatchRef)!==hash(claim.batchRef)
    ||hash(c.fundingBatchRef)!==hash(claim.batchRef)||claim.batchRef.principalId!==claim.principalId
    ||claim.batchRef.sourceAccountId!==d.accountId||input.root.sourceAccountId!==d.accountId
    ||claim.policyRootId!==input.root.policyRootId||claim.purposeId!==input.root.purposeId
    ||claim.rulesDigest!==transitionFundingRulesDigest(input.rootRules))fail('TRANSFER_FUNDING_SCOPE_MISMATCH')
  if(compareTransitionCashInstants(claim.asOf,input.now)>0||compareTransitionCashInstants(claim.validUntil,input.now)<=0)
    fail('TRANSFER_FUNDING_SOURCE_EXPIRED')
  if(hash(transferFundingSnapshotPin(input.sourceContext))!==hash(claim.sourceSnapshotPin)
    ||hash(transferFundingSnapshotPin(input.targetContext))!==hash(claim.targetSnapshotPin)
    ||input.sourceContext.snapshot!.accountId!==d.accountId||input.targetContext.snapshot!.accountId!==c.accountId
    ||input.sourceContext.snapshot!.principalId!==claim.principalId||input.targetContext.snapshot!.principalId!==claim.principalId
    ||input.sourceContext.snapshot!.currency!==d.currency||input.targetContext.snapshot!.currency!==c.currency)
    fail('TRANSFER_FUNDING_SNAPSHOT_REQUIRED')
  if(compareTransitionCashInstants(claim.sourceSnapshotPin.cashAsOf,d.occurredAt)>0
    ||compareTransitionCashInstants(claim.targetSnapshotPin.cashAsOf,c.occurredAt)<0
    ||compareTransitionCashInstants(claim.availableEvidenceAt,claim.targetSnapshotPin.cashAsOf)!==0
    ||compareTransitionCashInstants(claim.asOf,d.asOf)<0||compareTransitionCashInstants(claim.asOf,c.asOf)<0
    ||compareTransitionCashInstants(claim.asOf,claim.availableEvidenceAt)<0)fail('TRANSFER_FUNDING_CAUSALITY_REQUIRED')
  if(d.fee===null||c.fee===null||units(d.gross,2)!==units(d.net,2)+units(d.fee,2)
    ||units(c.gross,2)!==units(c.net,2)+units(c.fee,2))fail('TRANSFER_FUNDING_FEES_REQUIRED')
  const fx=d.fx??c.fx
  if(d.currency===c.currency){
    if(claim.fxClaimSha256!==null||units(d.net,2)!==units(c.gross,2))fail('TRANSFER_FUNDING_FX_REQUIRED')
  }else if(!fx||claim.fxClaimSha256!==hash(fx)||d.fx&&c.fx&&hash(d.fx)!==hash(c.fx)
    ||fx.baseCurrency!==d.currency||fx.quoteCurrency!==c.currency
    ||compareTransitionCashInstants(fx.asOf,d.occurredAt)>0||compareTransitionCashInstants(fx.asOf,c.occurredAt)>0
    ||units(d.net,2)*units(fx.rate)/100000000n!==units(c.gross,2))fail('TRANSFER_FUNDING_FX_REQUIRED')
  const {parts,blockers}=confirmedTransitionBatchSettlements({batchRef:claim.batchRef,context:input.sourceContext,
    obligations:input.obligations,now:input.now})
  if(blockers.size)fail([...blockers].sort()[0])
  const fragments:TransferFundingFragment[]=[]
  let debitNet=0n,debitFee=0n,creditGross=0n,creditFee=0n,creditNet=0n
  for(const row of claim.parts){
    const part=parts.get(row.settlementPartKey),from=units(row.fromNet,2),to=units(row.toNet,2)
    if(!part||part.sourceObligationId!==row.obligationId||part.releaseLegId!==row.releaseLegId
      ||part.settlementEvidenceSha256!==row.settlementEvidenceSha256||part.settlementPartSha256!==row.settlementPartSha256
      ||to<=from||to>part.net||from<0n||to-from!==units(row.debitNet,2)+units(row.debitFee,2)
      ||row.sourceCurrency!==d.currency||row.targetCurrency!==c.currency)fail('TRANSFER_FUNDING_PART_REQUIRED')
    if(compareTransitionCashInstants(part.at,d.occurredAt)>0)fail('TRANSFER_FUNDING_CAUSALITY_REQUIRED')
    if(units(row.creditGross,2)!==units(row.creditFee,2)+units(row.creditNet,2))fail('TRANSFER_FUNDING_AMOUNT_MISMATCH')
    if(d.currency===c.currency?units(row.debitNet,2)!==units(row.creditGross,2)
      :units(row.debitNet,2)*units(fx!.rate)/100000000n!==units(row.creditGross,2))fail('TRANSFER_FUNDING_FX_REQUIRED')
    debitNet+=units(row.debitNet,2);debitFee+=units(row.debitFee,2)
    creditGross+=units(row.creditGross,2);creditFee+=units(row.creditFee,2);creditNet+=units(row.creditNet,2)
    const sourceResourceKey=hash([claim.principalId,claim.sourceAccountId,row.settlementPartKey])
    fragments.push({key:hash([claim.principalId,claim.targetAccountId,input.debitLineageKey,input.creditLineageKey,
      sourceResourceKey,decimal(from,2),decimal(to,2)]),sourceResourceKey,sourcePartKey:row.settlementPartKey,
      obligationId:row.obligationId,fromNet:decimal(from,2),toNet:decimal(to,2),sourceGross:decimal(to-from,2),
      targetGross:decimal(units(row.creditGross,2),2),targetFee:decimal(units(row.creditFee,2),2),targetNet:decimal(units(row.creditNet,2),2),
      sourceCurrency:row.sourceCurrency,targetCurrency:row.targetCurrency,sourceAvailableAt:part.at,targetAvailableAt:claim.availableEvidenceAt})
  }
  if(debitNet!==units(d.net,2)||debitFee!==units(d.fee,2)||creditGross!==units(c.gross,2)
    ||creditFee!==units(c.fee,2)||creditNet!==units(c.net,2))fail('TRANSFER_FUNDING_AMOUNT_MISMATCH')
  validateTransferFundingFragments([{ownerKey:hash([input.debitLineageKey,input.creditLineageKey]),fragments}])
  return fragments.sort((a,b)=>a.key.localeCompare(b.key))
}

export function validateTransferFundingFragments(bridges:readonly {ownerKey:string;fragments:readonly TransferFundingFragment[]}[]){
  const all:Array<{ownerKey:string;fragment:TransferFundingFragment}>=[],seen=new Map<string,string>()
  for(const bridge of bridges)for(const fragment of bridge.fragments){
    const key=hash([bridge.ownerKey,fragment.key]),material=hash(fragment),prior=seen.get(key)
    if(prior){if(prior!==material)fail('TRANSFER_FUNDING_IDENTITY_CHANGED');continue}
    seen.set(key,material)
    if(units(fragment.toNet,2)<=units(fragment.fromNet,2)||units(fragment.toNet,2)-units(fragment.fromNet,2)!==units(fragment.sourceGross,2)
      ||units(fragment.targetGross,2)!==units(fragment.targetFee,2)+units(fragment.targetNet,2))fail('TRANSFER_FUNDING_AMOUNT_MISMATCH')
    for(const item of all)if(item.fragment.sourceResourceKey===fragment.sourceResourceKey
      &&units(item.fragment.fromNet,2)<units(fragment.toNet,2)&&units(fragment.fromNet,2)<units(item.fragment.toNet,2))
      fail('TRANSFER_FUNDING_PART_ALREADY_COMMITTED')
    all.push({ownerKey:bridge.ownerKey,fragment})
  }
  return all
}

export function resolveTransitionRunFunding(input:{principalId:string;instanceId:string;strategyReleaseId:string;
  releaseArtifactSha256:string|null;sourceFamilyId:string|null;activeBindingIds:readonly string[];
  selection:{bindingId:string;fundingBatchRef:FundingBatchRef}|null},bindings:readonly TransitionFundingBinding[]){
  const active=bindings.filter(row=>input.activeBindingIds.includes(row.id))
  if(input.activeBindingIds.some(id=>!active.some(row=>row.id===id)))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
  const related=active.filter(row=>row.instanceId===input.instanceId)
  if(!related.length){
    if(input.selection)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    return null
  }
  if(!input.releaseArtifactSha256||!input.sourceFamilyId)fail('FUNDING_BINDING_SOURCE_REQUIRED')
  const candidates=related.filter(row=>row.strategyReleaseId===input.strategyReleaseId
    &&row.releaseArtifactSha256===input.releaseArtifactSha256&&row.sourceFamilyId===input.sourceFamilyId
    &&row.batchRef.principalId===input.principalId&&row.familyKey===fundingFamilyKey(row))
  const selected=input.selection?candidates.filter(row=>row.id===input.selection!.bindingId
    &&hash(row.batchRef)===hash(input.selection!.fundingBatchRef)):candidates
  if(selected.length!==1)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
  return selected[0]
}

export function assertTransitionFundingPredecessor(run:{instanceId?:string;boundPolicy?:{releaseId:string};
  fundingProvenance?:{batchRef:FundingBatchRef;familyKey:string}},binding:TransitionFundingBinding){
  if(run.instanceId!==binding.instanceId||run.boundPolicy?.releaseId!==binding.strategyReleaseId
    ||run.fundingProvenance&&(hash(run.fundingProvenance.batchRef)!==hash(binding.batchRef)
      ||run.fundingProvenance.familyKey!==binding.familyKey))fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
}

type FundingSeedRun = {
  id:string;operationId:string;strategyKey:string;contextHash:string;createdAt:string
  instanceId?:string;basketId?:string;releaseId?:string;boundPolicy?:{releaseId:string}
  sourceSnapshotId?:string|null;sourceSnapshotHash?:string|null;sourceSliceHash?:string|null
  sourceSnapshotVersion?:number;sourceSliceVersion?:number;sourceDataAsOf?:string|null
  fundingProvenance?:{batchRef:FundingBatchRef;familyKey:string}
}
// Confirmation retains the full run hash; continuity pins only immutable run inputs.
export function transitionFundingSeedIdentity(principalId:string,accountId:string,run:FundingSeedRun){
  return hash({principalId,accountId,id:run.id,operationId:run.operationId,strategyKey:run.strategyKey,
    contextHash:run.contextHash,createdAt:run.createdAt,instanceId:run.instanceId??null,basketId:run.basketId??null,
    releaseId:run.releaseId??null,boundPolicy:run.boundPolicy??null,sourceSnapshotId:run.sourceSnapshotId??null,
    sourceSnapshotHash:run.sourceSnapshotHash??null,sourceSliceHash:run.sourceSliceHash??null,
    sourceSnapshotVersion:run.sourceSnapshotVersion??null,sourceSliceVersion:run.sourceSliceVersion??null,
    sourceDataAsOf:run.sourceDataAsOf??null})
}
export function assertTransitionFundingSeedIdentity(principalId:string,accountId:string,run:FundingSeedRun,
  binding:TransitionFundingBinding){
  if(run.id!==binding.seedRunId)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
  assertTransitionFundingPredecessor(run,binding)
  const matches=binding.seedIdentitySha256
    ?transitionFundingSeedIdentity(principalId,accountId,run)===binding.seedIdentitySha256
    :hash(run)===binding.seedRunSha256
  if(!matches)fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
}

export type ReleaseFundingBatch = {
  batchRef: FundingBatchRef; policyId: string; policyVersion: number; holdingId: string
  scope: TransitionScope; ruleId: string; purposeId: string
}
export function resolveReleaseFundingBatch(input: { principalId: string; accountId: string; policyId: string;
  policyVersion: number; holdingId: string; scope: TransitionScope; ruleId: string;
  selected: FundingBatchRef | null | undefined; standaloneAllowed: boolean }, batches: readonly ReleaseFundingBatch[]) {
  if (input.selected === null) {
    if (!input.standaloneAllowed) fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    return null
  }
  const candidates = batches.filter(batch => batch.batchRef.principalId === input.principalId
    && batch.batchRef.sourceAccountId === input.accountId && batch.policyId === input.policyId
    && batch.policyVersion === input.policyVersion && batch.holdingId === input.holdingId && batch.ruleId === input.ruleId
    && batch.scope.kind === input.scope.kind && units(input.scope.quantity) <= units(batch.scope.quantity)
    && (batch.scope.kind !== 'transition_role' || input.scope.kind === 'transition_role' && batch.scope.roleId === input.scope.roleId))
  if (input.selected === undefined) {
    if (candidates.length !== 1) fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
    return candidates[0].batchRef
  }
  const match = candidates.find(batch => hash(batch.batchRef) === hash(input.selected))
  if (!match) fail('TRANSITION_FUNDING_SCOPE_UNRESOLVED')
  return match.batchRef
}

export function foldTransitionObligation(acceptedQuantity: string, withdrawnQuantity: string, events: readonly TransitionEvent[],
  coveredFillIds: ReadonlySet<string> = new Set(), settledFillIds: ReadonlySet<string> = new Set()) {
  const accepted = units(acceptedQuantity), withdrawn = units(withdrawnQuantity)
  const orders = new Map<string, { submitted: bigint; filled: bigint; cancelled: bigint }>()
  const anomalies = new Set<string>(), seen = new Map<string, string>()
  const fills: Array<Extract<TransitionEvent, { eventType: 'fill' }>> = []
  const sorted = [...events].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.eventId.localeCompare(b.eventId))
  for (const event of sorted) {
    const identity = hash([event.brokerNamespace, event.market, event.eventType,
      event.eventType === 'fill' ? event.brokerExecutionId : event.eventType === 'settled' ? event.settlementId
        : event.eventType === 'cancel' ? event.cancelId : event.brokerOrderId])
    const contentHash = hash({ ...event, eventId: null, recordedAt: null })
    if (seen.has(identity)) { if (seen.get(identity) !== contentHash) fail('SOURCE_IDENTITY_CONFLICT'); continue }
    seen.set(identity, contentHash)
    const key = hash([event.brokerNamespace, event.market, event.brokerOrderId])
    const order = orders.get(key) ?? { submitted: 0n, filled: 0n, cancelled: 0n }
    if (event.eventType === 'submitted') order.submitted += units(event.quantity)
    if (event.eventType === 'fill') { order.filled += units(event.quantity); fills.push(event) }
    if (event.eventType === 'cancel') order.cancelled += units(event.quantity)
    orders.set(key, order)
  }
  let submitted = 0n, filled = 0n, cancelled = 0n, pendingQuantity = 0n
  for (const order of orders.values()) {
    submitted += order.submitted; filled += order.filled; cancelled += order.cancelled
    if (order.filled + order.cancelled > order.submitted) anomalies.add('TRANSITION_RECONCILIATION_REQUIRED')
    pendingQuantity += order.submitted > order.filled + order.cancelled ? order.submitted - order.filled - order.cancelled : 0n
  }
  if (submitted + withdrawn > accepted) anomalies.add('TRANSITION_OBLIGATION_EXCEEDED')
  const unsubmitted = accepted > submitted + withdrawn ? accepted - submitted - withdrawn : 0n
  const uncovered = fills.filter(event => !transitionFillCovered(event,coveredFillIds,events))
  const unsettled = fills.filter(event => !transitionFillCovered(event,settledFillIds,events))
  return { acceptedQuantity, withdrawnQuantity, submittedQuantity: decimal(submitted), filledQuantity: decimal(filled),
    cancelledQuantity: decimal(cancelled), unsubmittedQuantity: decimal(unsubmitted), openQuantity: decimal(pendingQuantity),
    uncoveredFillQuantity: decimal(uncovered.reduce((sum, event) => sum + units(event.quantity), 0n)),
    closed: !anomalies.size && unsubmitted === 0n && pendingQuantity === 0n && !uncovered.length && !unsettled.length,
    blockers: [...anomalies].sort() }
}

export function transitionEventIdentity(principalId: string, accountId: string, event: TransitionEvent) {
  return hash([principalId,accountId,event.brokerNamespace,event.market,event.eventType,
    event.eventType==='fill'?event.brokerExecutionId:event.eventType==='cancel'?event.cancelId
      :event.eventType==='settled'?event.settlementId:event.brokerOrderId])
}

export function transitionEventEconomicHash(event: TransitionEvent) {
  const {eventId:_eventId,recordedAt:_recordedAt,source:_source,...economic}=event
  return hash(economic)
}

export function transitionReconciliationMaterialHash(payload: TransitionReconciliation) {
  const {baselineSnapshotVersion:_baseline,...coverage}=payload.coverage
  return hash({coverage:{...coverage,transitionRows:coverage.transitionRows.map(({expectedVersion:_version,...row})=>row)},
    events:payload.events.map(transitionEventEconomicHash),cashProof:payload.cashProof,
    transferParts:payload.transferParts,transferLinks:payload.transferLinks.map(({expectedSourceSnapshotVersion:_source,
      expectedTargetSnapshotVersion:_target,...link})=>link)})
}

export const transitionTransferPartKey=(part:TransferPart)=>hash([part.principalId,part.transferNamespace,
  part.transferRef,part.direction,part.partId,part.accountId])
export const transitionCashMaterialHash=(ctx:Pick<AccountContext,'snapshot'>)=>ctx.snapshot?hash({currency:ctx.snapshot.currency,cash:ctx.snapshot.cash}):null
export function transitionCashFactEligible(snapshot:NonNullable<AccountContext['snapshot']>,at:string){
  return compareTransitionCashInstants(snapshot.cash.asOf,snapshot.asOf)<=0
    &&compareTransitionCashInstants(snapshot.cash.asOf,snapshot.recordedAt)<=0
    &&compareTransitionCashInstants(snapshot.cash.asOf,at)<=0
    &&compareTransitionCashInstants(snapshot.asOf,at)<=0
    &&compareTransitionCashInstants(snapshot.recordedAt,at)<=0
}
export function transitionCashConsumptionKey(ctx:Pick<AccountContext,'snapshot'>){
  if(!ctx.snapshot)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
  const {principalId,accountId,currency,cash}=ctx.snapshot
  // Evidence keeps its original bytes; consumption groups equivalent clock representations.
  return hash(['cash-consumption-v1',principalId,accountId,currency,cash.sourceRef,
    transitionCashInstant(cash.asOf)])
}
export const transitionCashProofRowKey=(row:NonNullable<TransitionReconciliation['cashProof']>['unsettledSales'][number])=>
  hash([row.settlementId,row.source.sourceSha256,row.source.rowId])
export function transitionTransferCorrectionClaim(parent:TransitionTransferRecord,part:TransferPart,before:AccountContext,
  after:Pick<AccountContext,'snapshot'>){
  if(!before.snapshot||!after.snapshot)fail('TRANSFER_CORRECTION_CASH_PROOF_REQUIRED')
  return {schemaVersion:'fams.transfer-correction-cash.v1',parentPartKey:parent.id,parentPartSha256:hash(parent.part),
    correctedPartSha256:hash(part),principalId:part.principalId,accountId:part.accountId,
    baselineSnapshotId:before.snapshot.snapshotId,baselineSourceSetSha256:before.snapshot.sourceSetSha256,
    snapshotId:after.snapshot.snapshotId,sourceSetSha256:after.snapshot.sourceSetSha256,
    beforeCash:{currency:before.snapshot.currency,...before.snapshot.cash},afterCash:{currency:after.snapshot.currency,...after.snapshot.cash}}
}
export function transitionTransferCoverage(record:TransitionTransferRecord,ctx:AccountContext|undefined,at:Date):'included'|'excluded'|'unknown'{
  if(!ctx?.snapshot||!transitionCashFactEligible(ctx.snapshot,at.toISOString())
    ||ctx.snapshot.currency!==record.part.currency||ctx.snapshotVersion<record.confirmedSnapshotVersion)return 'unknown'
  const canInclude=compareTransitionCashInstants(ctx.snapshot.cash.asOf,record.part.occurredAt)>=0
  const material=transitionCashMaterialHash(ctx)
  const inherited=ctx.transitionTransferCoverage?.find(row=>row.partKey===record.id&&row.snapshotId===ctx.snapshot!.snapshotId
    &&row.sourceSetSha256===ctx.snapshot!.sourceSetSha256&&row.cashMaterialSha256===material)
  if(inherited)return inherited.included?canInclude?'included':'unknown':'excluded'
  const exact=ctx.snapshot.snapshotId===record.part.snapshotId&&ctx.snapshot.sourceSetSha256===record.part.sourceSetSha256
  if(exact||record.cashMaterialSha256&&record.cashMaterialSha256===material)
    return record.part.includedInBalance?canInclude?'included':'unknown':'excluded'
  return 'unknown'
}
export const transitionAvailabilityClaim=(part:TransferPart,ctx:AccountContext)=>({
  schemaVersion:'fams.transfer-availability.v1',principalId:part.principalId,accountId:part.accountId,
  transferNamespace:part.transferNamespace,transferRef:part.transferRef,partId:part.partId,currency:part.currency,
  amount:part.net,snapshotId:ctx.snapshot!.snapshotId,sourceSetSha256:ctx.snapshot!.sourceSetSha256,
  cashAsOf:ctx.snapshot!.cash.asOf,status:'available',sourceRef:part.withdrawableProofRef,
})

export function activeTransitionTransferParts(records:readonly TransitionTransferRecord[]) {
  const byId=new Map(records.map(row=>[row.id,row])),superseded=new Set<string>()
  for(const record of records){
    const previous=record.part.supersedesPartId
    if(previous===null)continue
    const candidates=records.filter(row=>row.part.partId===previous&&row.part.principalId===record.part.principalId
      &&row.part.accountId===record.part.accountId&&row.part.direction===record.part.direction
      &&row.part.transferNamespace===record.part.transferNamespace&&row.part.transferRef===record.part.transferRef)
    if(candidates.length!==1||candidates[0].id===record.id)fail('TRANSFER_SUPERSESSION_CONFLICT')
    if(superseded.has(candidates[0].id))fail('TRANSFER_SUPERSESSION_CONFLICT')
    superseded.add(candidates[0].id)
    const visited=new Set([record.id]);let next=candidates[0]
    while(next){
      if(visited.has(next.id))fail('TRANSFER_SUPERSESSION_CONFLICT')
      visited.add(next.id)
      if(next.part.supersedesPartId===null)break
      const parent=records.find(row=>row.part.partId===next.part.supersedesPartId&&row.part.accountId===next.part.accountId
        &&row.part.direction===next.part.direction&&row.part.transferNamespace===next.part.transferNamespace&&row.part.transferRef===next.part.transferRef)
      if(!parent)fail('TRANSFER_SUPERSESSION_CONFLICT')
      next=byId.get(parent.id)!
    }
  }
  return records.filter(row=>!superseded.has(row.id))
}

const transitionSettlementKey=(event:Pick<TransitionEvent,'brokerNamespace'|'market'>,settlementId:string)=>
  hash([event.brokerNamespace,event.market,settlementId])
export function transitionSettlementPartConflicts(events:readonly TransitionEvent[]):Set<string> {
  const conflicts=new Set<string>()
  const identities=new Map<string,{owner:string;quantity:bigint;gross:bigint;fee:bigint|null;tax:bigint|null;net:bigint|null}>()
  for(const event of events){
    if(event.eventType!=='settled')continue
    const seen=new Set<string>()
    for(const part of event.parts){
      const key=hash([event.brokerNamespace,event.market,event.settlementId,part.settlementPartId])
      const settlement=transitionSettlementKey(event,event.settlementId)
      if(seen.has(key))conflicts.add(settlement)
      seen.add(key)
      const current={owner:hash([part.fillId,event.currency,event.brokerOrderId]),quantity:units(part.quantity),gross:units(part.gross,2),
        fee:part.fee===null?null:units(part.fee,2),tax:part.tax===null?null:units(part.tax,2),net:part.net===null?null:units(part.net,2)}
      const previous=identities.get(key)
      if(previous){
        if(previous.owner!==current.owner||previous.quantity!==current.quantity||previous.gross!==current.gross)conflicts.add(settlement)
        for(const field of ['fee','tax','net'] as const){
          if(previous[field]!==null&&current[field]!==null&&previous[field]!==current[field])conflicts.add(settlement)
          if(current[field]===null)current[field]=previous[field]
        }
      }
      identities.set(key,current)
    }
  }
  return conflicts
}
export function transitionSettlementPartsConsistent(events:readonly TransitionEvent[],incoming?:readonly TransitionEvent[]):boolean {
  const conflicts=transitionSettlementPartConflicts(events)
  if(!incoming)return conflicts.size===0
  return !events.some(event=>event.eventType==='settled'&&conflicts.has(transitionSettlementKey(event,event.settlementId))
    &&incoming.some(next=>next.brokerNamespace===event.brokerNamespace&&next.market===event.market
      &&(next.eventType==='settled'&&next.settlementId===event.settlementId||next.brokerOrderId===event.brokerOrderId
        ||next.eventType==='fill'&&event.parts.some(part=>part.fillId===next.brokerExecutionId))))
}

export function projectTransitionCash(input:{accountId:string;context:AccountContext;baseUsableAmount:string|null;
  obligations:readonly TransitionObligation[];parts:readonly TransitionTransferRecord[];links:readonly TransitionTransferLink[];
  contexts:ReadonlyMap<string,AccountContext>;now:Date}) {
  const guards:CashGuard[]=[],ctx=input.context,parts=activeTransitionTransferParts(input.parts)
  if(ctx.snapshot&&!transitionCashFactEligible(ctx.snapshot,input.now.toISOString()))
    guards.push({key:'cash-fact-time',amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
  const byKey=new Map(parts.map(row=>[row.id,row]))
  const covered=(record:TransitionTransferRecord)=>transitionTransferCoverage(record,input.contexts.get(record.part.accountId),input.now)
  const supersededLinks=new Set(input.links.flatMap(link=>link.supersedesLinkId?[link.supersedesLinkId]:[]))
  const completedLinks=input.links.filter(link=>{
    if(supersededLinks.has(link.id))return false
    const debit=byKey.get(link.debitPartKey),credit=byKey.get(link.creditPartKey)
    if(!debit||!credit||covered(debit)!=='included'||covered(credit)!=='included'||!link.validation?.availabilityClaimSha256)return false
    const target=input.contexts.get(credit.part.accountId)!
    return link.validation.targetCashMaterialSha256===transitionCashMaterialHash(target)
      ||Boolean(target.transitionTransferCoverage?.some(row=>row.partKey===credit.id
        &&['verified_legacy_delta','verified_source_availability','verified_spend_continuity'].includes(row.proofKind)
        &&row.cashMaterialSha256===transitionCashMaterialHash(target)))
  })
  for(const record of parts){
    const part=record.part
    if(part.accountId===input.accountId){
      if(part.currency!==ctx.snapshot?.currency){
        guards.push({key:record.id,amount:null,alreadyExcluded:false,reason:'ACCOUNT_CURRENCY_MISMATCH'})
        continue
      }
      if(part.direction==='debit')guards.push({key:record.id,amount:part.gross,
        alreadyExcluded:covered(record)==='included',reason:'TRANSFER_DEBIT_UNRECONCILED'})
      else if(!completedLinks.some(link=>link.creditPartKey===record.id))guards.push({key:record.id,amount:part.net,
        alreadyExcluded:covered(record)==='excluded',reason:'TRANSFER_CREDIT_UNRECONCILED'})
    }else if(part.direction==='credit'&&part.counterpartyAccountId===input.accountId
      &&!input.links.some(link=>link.creditPartKey===record.id&&byKey.has(link.debitPartKey))){
      // A credit receipt does not prove its source-side gross, fees or conversion.
      // Only a named, validated pair can avoid an unknown source-side protection.
      guards.push({key:hash(['unmatched-credit-at-source',record.id]),amount:null,
        alreadyExcluded:false,reason:'TRANSFER_SOURCE_DEBIT_UNRECONCILED'})
    }
  }
  const sameSource=(a:{sourceSha256:string;rowId:string},b:{sourceSha256:string;rowId:string})=>
    a.sourceSha256===b.sourceSha256&&a.rowId===b.rowId
  const settlementKey=transitionSettlementKey
  const proofOwners=(row:NonNullable<TransitionReconciliation['cashProof']>['unsettledSales'][number])=>{
    const owners=new Set<string>()
    for(const obligation of input.obligations)for(const event of obligation.events){
      if(event.eventType==='settled'&&event.settlementId===row.settlementId&&sameSource(event.source,row.source))
        owners.add(settlementKey(event,row.settlementId))
      if(event.eventType==='fill'&&sameSource(event.source,row.source)){
        const settlements=obligation.events.filter(item=>item.eventType==='settled'&&item.brokerNamespace===event.brokerNamespace
          &&item.market===event.market&&item.parts.some(part=>part.fillId===event.brokerExecutionId))
        if(!settlements.length||settlements.some(item=>item.eventType==='settled'&&item.settlementId===row.settlementId))
          owners.add(settlementKey(event,row.settlementId))
      }
    }
    return owners
  }
  const coverage=ctx.transitionFactCoverage,proof=coverage?.cashProof
  const proofValid=Boolean(proof&&ctx.snapshot&&proof.snapshotId===ctx.snapshot.snapshotId
    &&proof.sourceSetSha256===ctx.snapshot.sourceSetSha256&&compareTransitionCashInstants(proof.asOf,ctx.snapshot.cash.asOf)<=0
    &&compareTransitionCashInstants(proof.validUntil,input.now.toISOString())>0)
  const proofRows=proofValid?proof!.unsettledSales:[],matchedNet=new Map<string,Map<string,bigint>>()
  const proofCausal=(row:NonNullable<typeof proof>['unsettledSales'][number])=>!row.includedInAvailable
    ||input.obligations.every(obligation=>obligation.events.every(event=>{
      if(event.eventType==='settled'&&event.settlementId===row.settlementId&&sameSource(event.source,row.source)){
        const origins=(ctx.transitionSettlementContinuations??[]).filter(origin=>origin.row.obligationId===obligation.id
          &&origin.row.eventId===event.eventId&&origin.row.settlementId===event.settlementId)
        return compareTransitionCashInstants(event.occurredAt,proof!.asOf)<=0
          &&origins.every(origin=>origin.availableAt!==undefined&&compareTransitionCashInstants(origin.availableAt,proof!.asOf)<=0)
      }
      if(event.eventType==='fill'&&(sameSource(event.source,row.source)||obligation.events.some(settlement=>
        settlement.eventType==='settled'&&settlement.settlementId===row.settlementId&&sameSource(settlement.source,row.source)
        &&settlement.brokerNamespace===event.brokerNamespace&&settlement.market===event.market
        &&settlement.parts.some(part=>part.fillId===event.brokerExecutionId))))
        return compareTransitionCashInstants(event.occurredAt,proof!.asOf)<=0
      return true
    }))
  const observations=input.obligations.flatMap(row=>row.events).filter((event):event is Extract<TransitionEvent,{eventType:'settled'}>=>event.eventType==='settled')
  const independentConflicts=new Set<string>()
  for(const identity of transitionSettlementPartConflicts(observations)){
    const related=observations.filter(event=>settlementKey(event,event.settlementId)===identity)
    const independent=proofValid&&proof!.availableBasis==='settled_exclusive'
      &&related.every(event=>proof!.excludedSettlementIds.includes(event.settlementId)
        &&!sameSource(proof!,event.source)&&!proofRows.some(row=>row.settlementId===event.settlementId))
    if(independent)independentConflicts.add(identity)
    else guards.push({key:hash(['settlement-part-identity',identity]),amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
  }
  const settledNet=new Map<string,Map<string,bigint>>()
  const observedPartNets=new Map<string,Map<string,Map<string,bigint>>>()
  for(const row of proofRows){
    const owners=proofOwners(row),rowKey=transitionCashProofRowKey(row)
    if(owners.size!==1)continue
    const fills=new Map<string,Map<string,bigint>>()
    for(const obligation of input.obligations)for(const event of obligation.events){
      if(event.eventType!=='settled'||event.settlementId!==row.settlementId||!owners.has(settlementKey(event,row.settlementId)))continue
      for(const part of event.parts){
        if(part.net===null)continue
        const fillKey=hash([event.brokerNamespace,event.market,part.fillId]),parts=fills.get(fillKey)??new Map<string,bigint>()
        const identity=hash([event.settlementId,part.settlementPartId]),amount=units(part.net,2)
        if(parts.has(identity)&&parts.get(identity)!==amount)
          guards.push({key:hash(['observed-part-conflict',rowKey,fillKey,identity]),amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
        else parts.set(identity,amount)
        fills.set(fillKey,parts)
      }
    }
    observedPartNets.set(rowKey,fills)
  }
  if(proof&&!proofValid&&proof.unsettledSales.length)guards.push({key:hash(['expired-cash-proof',proof.snapshotId]),amount:null,
    alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
  const excluded=new Set(proofValid?proof!.excludedSettlementIds:[])
  for(const row of proofRows){
    const conflict=!proofCausal(row)||proofOwners(row).size>1||excluded.has(row.settlementId)&&row.includedInAvailable
      ||proof!.availableBasis==='settled_exclusive'&&row.includedInAvailable
    guards.push({key:hash(['settlement',transitionCashProofRowKey(row)]),amount:conflict?null:row.includedInAvailable?row.net:'0',
      alreadyExcluded:!conflict&&!row.includedInAvailable,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
  }
  for(const old of ctx.transitionUnresolvedCashProofs??[])for(const row of old.unsettledSales){
    const current=proofRows.find(item=>transitionCashProofRowKey(item)===transitionCashProofRowKey(row))
    const resolved=proofValid&&proofOwners(row).size<=1&&(!current||proofCausal(current))&&(proof!.availableBasis==='settled_exclusive'
      ||current&&(current.net===row.net||!current.includedInAvailable))
    if(!resolved)guards.push({key:hash(['unresolved-prior-settlement',transitionCashProofRowKey(row)]),amount:null,
      alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
  }
  for(const obligation of input.obligations){
    const seen=new Set<string>()
    for(const event of obligation.events){
      if(event.eventType!=='fill')continue
      const isSettled=transitionFillCovered(event,new Set(obligation.settledFillIds),obligation.events)
      const key=transitionEventIdentity('',input.accountId,event)
      const cashFillKey=hash([event.brokerNamespace,event.market,event.brokerExecutionId])
      if(seen.has(key))continue
      seen.add(key)
      const settlements=obligation.events.filter(row=>row.eventType==='settled'&&row.brokerNamespace===event.brokerNamespace
        &&row.market===event.market&&row.parts.some(part=>part.fillId===event.brokerExecutionId))
      const currentRows=coverage&&coverage.snapshotId===ctx.snapshot?.snapshotId?coverage.rows:[]
      const fillCoverage=currentRows.find(row=>row.kind==='included_fill'
        &&row.obligationId===obligation.id&&row.eventId===event.eventId)
      const declaresAvailable=isSettled||fillCoverage?.kind==='included_fill'&&fillCoverage.cashLocation==='available'
        ||currentRows.some(row=>row.kind==='included_settlement'&&row.obligationId===obligation.id&&row.cashLocation==='available'
          &&row.parts.some(part=>part.fillId===event.brokerExecutionId)
          &&settlements.some(settlement=>settlement.eventType==='settled'&&settlement.settlementId===row.settlementId))
      if(declaresAvailable&&settlements.some(row=>row.eventType==='settled'&&independentConflicts.has(settlementKey(row,row.settlementId)))){
        guards.push({key,amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'});continue
      }
      if(settlements.some(row=>compareTransitionCashInstants(row.occurredAt,event.occurredAt)<0)
        ||isSettled&&ctx.snapshot&&(compareTransitionCashInstants(event.occurredAt,ctx.snapshot.cash.asOf)>0
          ||settlements.some(row=>compareTransitionCashInstants(row.occurredAt,ctx.snapshot!.cash.asOf)>0))){
        guards.push({key,amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'});continue
      }
      const matching=proofRows.filter(row=>{
        const owners=proofOwners(row)
        return owners.size===1&&owners.has(settlementKey(event,row.settlementId))
          &&(settlements.some(settlement=>settlement.eventType==='settled'&&settlement.settlementId===row.settlementId
            &&sameSource(settlement.source,row.source))||sameSource(event.source,row.source))
      })
      if(matching.length>1){guards.push({key,amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'});continue}
      if(matching.length){
        if(isSettled&&!matching[0].includedInAvailable||fillCoverage?.kind==='included_fill'&&(
          fillCoverage.cashLocation==='available'&&!matching[0].includedInAvailable
          ||fillCoverage.cashLocation==='not_included'&&matching[0].includedInAvailable)){
          guards.push({key,amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'});continue
        }
        const candidates=settlements.filter(row=>row.eventType==='settled'&&row.settlementId===matching[0].settlementId)
          .flatMap(row=>row.eventType==='settled'?row.parts.filter(part=>part.fillId===event.brokerExecutionId):[])
        const knownParts=candidates.filter(part=>part.quantity===event.quantity&&part.gross===event.gross
          &&part.fee!==null&&part.tax!==null&&part.net!==null)
        const effectiveNet=knownParts.length===1&&candidates.length===1?knownParts[0].net:event.net
        const compatibleParts=candidates.every(part=>part.quantity===event.quantity&&part.gross===event.gross
          &&(part.fee===null||event.fee===null||part.fee===event.fee)
          &&(part.tax===null||event.tax===null||part.tax===event.tax)
          &&(part.net===null||event.net===null||part.net===event.net)
          &&(part.net===null||matching[0].net===null||units(part.net,2)<=units(matching[0].net,2)))
        if(effectiveNet===null&&!matching[0].includedInAvailable&&!isSettled
          &&settlements.length<=1&&candidates.length<=1&&compatibleParts){
          const observedNet=candidates[0]?.net??event.net
          if(observedNet!==null){
            const rowKey=transitionCashProofRowKey(matching[0]),values=matchedNet.get(rowKey)??new Map<string,bigint>()
            values.set(cashFillKey,units(observedNet,2));matchedNet.set(rowKey,values)
          }
          continue
        }
        if(effectiveNet===null||settlements.length>1||candidates.length>1||candidates.length&&knownParts.length!==1
          ||event.net!==null&&effectiveNet!==event.net
          ||knownParts.length===1&&(event.fee!==null&&event.fee!==knownParts[0].fee||event.tax!==null&&event.tax!==knownParts[0].tax)){
          guards.push({key,amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'});continue
        }
        if(effectiveNet!==null){
          const rowKey=transitionCashProofRowKey(matching[0]),values=matchedNet.get(rowKey)??new Map<string,bigint>()
          values.set(cashFillKey,units(effectiveNet,2));matchedNet.set(rowKey,values)
          if(isSettled){const settled=settledNet.get(rowKey)??new Map<string,bigint>();settled.set(cashFillKey,units(effectiveNet,2));settledNet.set(rowKey,settled)}
        }
        continue
      }
      if(isSettled)continue
      const claimsIncluded=fillCoverage?.kind==='included_fill'&&fillCoverage.cashLocation==='available'
      const alreadyExcluded=Boolean(proofValid&&proof!.availableBasis==='settled_exclusive'&&!claimsIncluded)
      const known=proofValid&&proof!.availableBasis!=='unknown'&&event.fee!==null&&event.tax!==null&&event.net!==null
      guards.push({key,amount:alreadyExcluded?'0':known&&!proofRows.length&&!claimsIncluded?event.net:null,alreadyExcluded,
        reason:'TRANSITION_CASH_PROOF_REQUIRED'})
    }
  }
  for(const row of proofRows){
    const rowKey=transitionCashProofRowKey(row),local=matchedNet.get(rowKey),observed=observedPartNets.get(rowKey)
    const fillKeys=new Set([...(local?.keys()??[]),...(observed?.keys()??[])])
    let known=0n
    for(const fillKey of fillKeys){
      const localNet=local?.get(fillKey)??0n
      const partsNet=[...(observed?.get(fillKey)?.values()??[])].reduce((sum,value)=>sum+value,0n)
      known+=partsNet>localNet?partsNet:localNet
    }
    if(row.net!==null&&known>units(row.net,2))guards.push({key:hash(['inconsistent-settlement',rowKey]),
      amount:null,alreadyExcluded:false,reason:'TRANSITION_CASH_PROOF_REQUIRED'})
    const settled=[...(settledNet.get(rowKey)?.values()??[])].reduce((sum,value)=>sum+value,0n)
    const guard=guards.find(item=>item.key===hash(['settlement',rowKey]))
    if(guard&&guard.amount!==null&&row.includedInAvailable&&row.net!==null&&settled<=units(row.net,2))
      guard.amount=decimal(units(row.net,2)-settled,2)
  }
  return {...transitionCashLowerBound(input.baseUsableAmount,guards),guards}
}

export function mergeTransitionEvents(obligation: TransitionObligation, incoming: readonly TransitionEvent[], now: Date) {
  if(!transitionSettlementPartsConsistent([...obligation.events,...incoming],incoming))fail('SETTLEMENT_PART_IDENTITY_CONFLICT')
  const result=structuredClone(obligation),existing=new Map<string,TransitionEvent>()
  for(const event of result.events)existing.set(transitionEventIdentity('',result.accountId,event),event)
  for(const event of incoming){
    if(event.obligationId!==result.id||event.legId!==result.releaseLegId||event.currency!==result.currency
      ||event.market!==result.market)fail('TRANSITION_EVENT_SCOPE_MISMATCH')
    if(compareTransitionCashInstants(event.recordedAt,now.toISOString())>0||compareTransitionCashInstants(event.occurredAt,now.toISOString())>0
      ||compareTransitionCashInstants(event.occurredAt,event.recordedAt)>0)fail('FUTURE_ACCOUNT_FACT')
    if(event.eventType==='fill'&&event.fee!==null&&event.tax!==null&&event.net!==null
      &&units(event.gross,2)-units(event.fee,2)-units(event.tax,2)!==units(event.net,2))fail('SETTLEMENT_NET_MISMATCH')
    const key=transitionEventIdentity('',result.accountId,event),previous=existing.get(key)
    if(previous){if(transitionEventEconomicHash(previous)!==transitionEventEconomicHash(event))fail('SOURCE_IDENTITY_CONFLICT');continue}
    if(result.events.some(row=>row.eventId===event.eventId))fail('SOURCE_IDENTITY_CONFLICT')
    result.events.push(structuredClone(event));existing.set(key,event)
  }
  // Impossible or late order sequences are retained, not converted into authorization.
  // The projection keeps the affected quantity protected until reconciliation.
  const progress=foldTransitionObligation(result.acceptedQuantity,result.withdrawnQuantity,result.events,
    new Set(result.includedFillIds),new Set(result.settledFillIds))
  return {obligation:result,changed:hash(result.events)!==hash(obligation.events),progress}
}
