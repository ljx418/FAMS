import { fail, hash, units, type Assignment, type Snapshot } from './contracts.js'
import type { AccountContext } from './repository.js'
import type { CandidateRecord, ManagedSlice } from './instances.js'

export type ManagedInterval = ManagedSlice & {
  id:string; intervalFrom:string; effectiveTo:string; assignmentVersion:number;
  sourceSnapshotId:string; closureReason:string
}
export type HoldingArchive = {
  id:string; holding:Snapshot['holdings'][number]; candidate:CandidateRecord|null;
  lastSnapshotId:string; closureSnapshotId:string; closedAt:string;closureSourceSha256:string;closureSnapshotVersion:number;
  lastValuation:NonNullable<AccountContext['valuation']>['rows'][number]|null
}

// Only financial slice fields enter the unchanged allocation kernel.
export function allocationOf(slice:ManagedSlice):Assignment['allocations'][number]{
  return {sliceId:slice.sliceId,holdingId:slice.holdingId,accountId:slice.accountId,basketId:slice.basketId,
    strategyKey:slice.strategyKey,allocatedQuantity:slice.allocatedQuantity,expectedHoldingVersion:slice.expectedHoldingVersion,sourceRef:slice.sourceRef}
}
const sameOwner=(a:ManagedSlice,b:ManagedSlice)=>a.holdingId===b.holdingId&&a.accountId===b.accountId
  &&a.instanceId===b.instanceId&&a.basketId===b.basketId&&a.strategyKey===b.strategyKey
const identity=(slice:ManagedSlice)=>hash([slice.sliceId,slice.holdingId,slice.accountId,slice.instanceId,
  slice.basketId,slice.strategyKey,slice.allocatedQuantity,slice.managedEffectiveFrom])

export function managedIntervalKey(slice:ManagedSlice,defaultVersion:number){
  return hash([slice.accountId,slice.holdingId,slice.sliceId,slice.instanceId,slice.strategyKey,slice.basketId,
    slice.allocatedQuantity,slice.intervalFrom??slice.managedEffectiveFrom,slice.assignmentVersion??defaultVersion])
}

export function requiresManagedQualification(ctx:AccountContext,slice:ManagedSlice){
  const old=ctx.managedSlices?.find(row=>row.sliceId===slice.sliceId)
  return !old||!sameOwner(old,slice)||units(slice.allocatedQuantity)>units(old.allocatedQuantity)
}

export function planManagedReplacement(ctx:AccountContext,submitted:ManagedSlice[],at:string,reason:string,history:ManagedInterval[]=[]){
  if(!ctx.snapshot)fail('ACCOUNT_INPUT_REQUIRED')
  const instant=Date.parse(at)
  if(!Number.isFinite(instant))fail('INVALID_ASSIGNMENT_TIME')
  const old=ctx.managedSlices??[]
  const previous=new Map(old.map(row=>[row.sliceId,row]))
  const active=submitted.filter(row=>units(row.allocatedQuantity)>0n)
  const next=active.map(row=>{
    if(row.effectiveTo)fail('CLOSED_SLICE_NOT_ACTIVE')
    const prior=previous.get(row.sliceId)
    if(prior&&identity(prior)===identity(row))return {...row,effectiveTo:null,
      intervalFrom:prior.intervalFrom??prior.managedEffectiveFrom,assignmentVersion:prior.assignmentVersion??ctx.sliceVersion}
    if(Date.parse(row.managedEffectiveFrom)>instant)fail('FUTURE_ASSIGNMENT')
    const end=Math.max(-Infinity,...history.filter(item=>item.sliceId===row.sliceId).map(item=>Date.parse(item.effectiveTo)))
    if(instant<end)fail('ASSIGNMENT_INTERVAL_OVERLAP')
    if(!prior&&Date.parse(row.managedEffectiveFrom)<instant&&(old.some(item=>item.holdingId===row.holdingId)
      ||history.some(item=>item.holdingId===row.holdingId)))fail('ASSIGNMENT_CANNOT_BACKDATE_NEW_OWNER')
    if(prior&&sameOwner(prior,row)&&prior.managedEffectiveFrom!==row.managedEffectiveFrom)fail('MANAGED_START_IMMUTABLE')
    const from=prior?at:row.managedEffectiveFrom
    if(Date.parse(from)<end)fail('ASSIGNMENT_INTERVAL_OVERLAP')
    if(prior&&!sameOwner(prior,row)&&Date.parse(row.managedEffectiveFrom)<instant)fail('ASSIGNMENT_CANNOT_BACKDATE_NEW_OWNER')
    return {...row,effectiveTo:null,intervalFrom:from,assignmentVersion:ctx.sliceVersion+1}
  })
  const closed:ManagedInterval[]=[]
  for(const row of old){
    const replacement=next.find(item=>item.sliceId===row.sliceId)
    if(replacement&&identity(replacement)===identity(row))continue
    const from=row.intervalFrom??row.managedEffectiveFrom
    if(instant<Date.parse(from))fail('ASSIGNMENT_INTERVAL_OVERLAP')
    const value={...row,intervalFrom:from,effectiveTo:at,assignmentVersion:row.assignmentVersion??ctx.sliceVersion,
      sourceSnapshotId:ctx.snapshot.snapshotId,closureReason:reason}
    closed.push({...value,id:hash(value)})
  }
  return {next,closed}
}

export function validateHoldingContinuity(previous:Snapshot|null,next:Snapshot){
  if(!previous)return
  for(const old of previous.holdings){
    const current=next.holdings.find(row=>row.holdingId===old.holdingId)
    if(!current&&units(old.quantity)>0n)fail('HOLDING_CLOSE_RECONCILIATION_REQUIRED')
    if(current&&(old.assetId!==current.assetId||old.market!==current.market||old.currency!==current.currency))fail('HOLDING_IDENTITY_CHANGED')
  }
}

export function closedHoldingRecords(before:AccountContext,after:AccountContext,occurredAt=after.snapshot?.asOf):HoldingArchive[]{
  if(!before.snapshot||!after.snapshot)return []
  return before.snapshot.holdings.filter(old=>units(old.quantity)>0n
    &&after.snapshot!.holdings.some(row=>row.holdingId===old.holdingId&&units(row.quantity)===0n)).map(holding=>{
    const value={holding:structuredClone(holding),candidate:structuredClone(before.candidates?.[holding.holdingId]??null),
      lastSnapshotId:before.snapshot!.snapshotId,closureSnapshotId:after.snapshot!.snapshotId,closedAt:occurredAt!,
      closureSourceSha256:after.snapshot!.sourceSetSha256,closureSnapshotVersion:after.snapshotVersion,
      lastValuation:structuredClone(before.valuation?.rows.find(row=>row.holdingId===holding.holdingId&&row.expectedHoldingVersion===holding.version)??null)}
    return {...value,id:hash(value)}
  })
}
