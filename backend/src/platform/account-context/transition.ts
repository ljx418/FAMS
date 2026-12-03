import { decimal, units, fail, type Snapshot } from './contracts.js'
import { listInstances,validateValuation, type ManagedSlice, type CashCoverage } from './instances.js'
import { hasCompleteFactCoverage, type AccountContext } from './repository.js'
import { projectRoleAllocation } from './roleAllocation.js'
import { canonicalBudgetKey, internalBudgetKeys } from './coreSwingContracts.js'

export const strategyCeilings = Object.freeze({ permanent_portfolio: '400000', qqq: '30000', industry_etf_rotation_cn: '20000', dividend_low_vol: '20000', a_share_leader_grid: '10000' })
export function signedMoney(value: bigint): string { return value < 0n ? `-${decimal(-value, 2)}` : decimal(value, 2) }
export function attributedProfit(endValue: string | null, startValue: string | null, netAllocation: string | null): string | null {
  if (endValue === null || startValue === null || netAllocation === null) return null
  const signed = (v: string) => v.startsWith('-') ? -units(v.slice(1), 2) : units(v, 2)
  return signedMoney(units(endValue, 2) - units(startValue, 2) - signed(netAllocation))
}
export type CashReservation = { id: string; instanceId?: string; status: string; remainingCash: string; remainingCashByLeg?:Record<string,string>;
  boundPolicy?:{strategyKey:string} }
export function sharedCash(snapshot: Snapshot | null, reservations: CashReservation[], selected?: { instanceId: string; capacity: string }, coverage?:CashCoverage) {
  const active = reservations.filter(r => r.status !== 'released' && r.status !== 'settled')
  const reserved = active.reduce((n, r) => n + units(r.remainingCash, 2), 0n)
  const coveredByLeg=new Map<string,bigint>()
  const currentCoverage=coverage?.snapshotId===snapshot?.snapshotId?coverage:undefined
  const addCovered=(reservationId:string,instanceId:string,legId:string,amount:bigint)=>{
    const reservation=active.find(r=>r.id===reservationId&&r.instanceId===instanceId)
    if(!reservation)return
    const key=JSON.stringify([reservationId,legId]),remaining=units(reservation.remainingCashByLeg?.[legId]??'0',2)
    const total=(coveredByLeg.get(key)??0n)+amount
    coveredByLeg.set(key,total<remaining?total:remaining)
  }
  for(const row of currentCoverage?.rows??[])if(row.coverageKind!=='uncovered'&&!currentCoverage!.consumedFillIds.includes(row.eventId))
    addCovered(row.reservationId,row.instanceId,row.legId,units(row.coveredGross,2)+units(row.coveredFee,2))
  for(const row of currentCoverage?.pendingReleases??[])addCovered(row.reservationId,row.instanceId,row.legId,units(row.amount,2))
  const covered=[...coveredByLeg.values()].reduce((sum,value)=>sum+value,0n)
  const instanceReserved = selected ? active.filter(r => r.instanceId === selected.instanceId).reduce((n, r) => n + units(r.remainingCash, 2), 0n) : 0n
  const available = snapshot?.cash.availableAmount === null || !snapshot ? null : units(snapshot.cash.availableAmount, 2)
  const pendingUnknown = snapshot?.pendingOrders.some(r => r.direction === 'buy'&&!currentCoverage?.rows.some(c=>c.coverageKind==='open_order'&&c.brokerOrderId===r.orderId)) ?? false
  const uncovered=reserved>covered?reserved-covered:0n
  const usable = available === null || pendingUnknown ? null : available > uncovered ? available - uncovered : 0n
  const capacity = selected ? units(selected.capacity, 2) : null
  const instanceRemaining = capacity === null ? null : capacity > instanceReserved ? capacity - instanceReserved : 0n
  return { availableAmount: available === null ? null : decimal(available, 2), reservedAmount: decimal(reserved, 2), coveredReservedAmount:decimal(covered,2),
    usableAmount: usable === null ? null : decimal(usable, 2), instanceReservedAmount: decimal(instanceReserved, 2),
    instanceRemainingCapacity: instanceRemaining === null ? null : decimal(instanceRemaining, 2),
    blockers: [...(available === null ? ['CASH_AVAILABLE_UNKNOWN'] : []), ...(pendingUnknown ? ['CASH_COVERAGE_UNKNOWN'] : [])] }
}

export function projectTransition(ctx: AccountContext, principalId: string, accountId: string) {
  const instances = listInstances(ctx, principalId, accountId)
  const slices = ctx.managedSlices ?? []
  const roleProjection = projectRoleAllocation(ctx)
  const strategyAmounts = Object.fromEntries(Object.keys(strategyCeilings).map(k => [k, 0n])) as Record<string, bigint>
  const unknownStrategies = new Set<string>()
  let valuation=ctx.valuation
  try{if(valuation)validateValuation(ctx,valuation,new Date(valuation.asOf))}catch{valuation=null}
  let knownTotal = 0n, unassignedTotal = 0n, residueTotal = 0n
  const holdings = (ctx.snapshot?.holdings ?? []).map(holding => {
    const price = valuation?.rows.find(v => v.holdingId === holding.holdingId && v.expectedHoldingVersion === holding.version)
    const quantity = units(holding.quantity)
    const value = quantity===0n?0n:price?.cnyValue === null || !price ? null : units(price.cnyValue, 2)
    const allocated = slices.filter(s => s.holdingId === holding.holdingId)
    let assignedQty = 0n, assignedValue = 0n
    const rows = allocated.map(slice => {
      const q = units(slice.allocatedQuantity); assignedQty += q
      const amount = value === null ? null : quantity === 0n ? 0n : value * q / quantity
      if (amount !== null) assignedValue += amount
      return { ...slice, cnyValue: amount === null ? null : decimal(amount, 2) }
    })
    if (assignedQty > quantity) fail('SLICE_OVERALLOCATED')
    const covered=roleProjection.holdings.find(row=>row.holdingId===holding.holdingId)
    if(!covered&&quantity>0n)fail('ROLE_COVERAGE_REQUIRED')
    const segments=covered?.segments??[]
    if(segments.reduce((sum,row)=>sum+units(row.quantity),0n)!==quantity)fail('ROLE_COVERAGE_MISMATCH')
    const parents=new Map<string,bigint>()
    const parentKey=(sliceId:string|null)=>JSON.stringify(sliceId===null?['unmanaged']:['managed',sliceId])
    for(const segment of segments){
      const key=parentKey(segment.sliceId)
      parents.set(key,(parents.get(key)??0n)+units(segment.quantity))
    }
    let segmentValue=0n,budgetUnassigned=0n
    const roleAllocations=segments.map(segment=>{
      const parentQuantity=parents.get(parentKey(segment.sliceId))!
      const parentValue=value===null?null:quantity===0n?0n:value*parentQuantity/quantity
      const amount=parentValue===null?null:parentQuantity===0n?0n:parentValue*units(segment.quantity)/parentQuantity
      const canonical=segment.strategyKey===null?null:canonicalBudgetKey(segment.strategyKey)
      if(segment.strategyKey!==null&&!canonical)fail('BUDGET_STRATEGY_UNKNOWN')
      const key=canonical===null?null:internalBudgetKeys[canonical]
      if(amount===null){if(key)unknownStrategies.add(key)}
      else{
        segmentValue+=amount
        if(key)strategyAmounts[key]+=amount
        else budgetUnassigned+=amount
      }
      return {...segment,cnyValue:amount===null?null:decimal(amount,2)}
    })
    const budgetResidue=value===null?null:value-segmentValue
    if(budgetResidue!==null&&budgetResidue<0n)fail('ROLE_VALUE_CONSERVATION')
    const unassigned = value === null ? null : quantity === 0n ? value : value * (quantity - assignedQty) / quantity
    const residue = value === null || unassigned === null ? null : value - assignedValue - unassigned
    if (value !== null) { knownTotal += value; unassignedTotal += unassigned!; residueTotal += residue! }
    return { holdingId: holding.holdingId, symbol: holding.symbol, quantity: holding.quantity, costAmount: holding.costAmount,
      legacyResearchLabels:ctx.managedSlices===undefined?(ctx.assignment?.allocations.filter(slice=>slice.holdingId===holding.holdingId)
        .map(slice=>({strategyKey:slice.strategyKey,status:'legacy_confirmed_research_label',sourceRef:slice.sourceRef}))??[]):[],
      candidate: ctx.candidates?.[holding.holdingId] ?? null, allocations: rows, unallocatedQuantity: decimal(quantity - assignedQty),
      roleAllocations,budgetUnconfirmedQuantity:covered?.unconfirmedBudgetQuantity??'0',
      budgetUnassignedCnyValue:value===null?null:decimal(budgetUnassigned,2),
      budgetRoundingResidueCny:budgetResidue===null?null:decimal(budgetResidue,2),
      cnyValue: value === null ? null : decimal(value, 2), unallocatedCnyValue: unassigned === null ? null : decimal(unassigned, 2),
      roundingResidueCny: residue === null ? null : decimal(residue, 2),
      cumulativeUnrealizedPnl: quantity===0n?'0':value === null || holding.costAmount === null || holding.currency !== 'CNY' ? null : signedMoney(value - units(holding.costAmount, 2)),
      postHandoffPnl: null, performanceStatus: 'insufficient_missing_handoff_valuation_and_flows' }
  })
  return { instances, candidateVersion: ctx.candidateVersion ?? 0, holdings,
    roleVersion:roleProjection.roleVersion,
    budgetMeasurementBasis:ctx.roleAllocationSet?'confirmed_core_swing_and_transition':'managed_slices_and_unassigned_residual',
    budgetUnknownHoldings:roleProjection.holdings.filter(row=>units(row.unconfirmedBudgetQuantity)>0n)
      .map(row=>({holdingId:row.holdingId,quantity:row.unconfirmedBudgetQuantity})),
    unconfirmedBudgetAttribution:roleProjection.unconfirmedBudgetAttribution,
    valuationAsOf: ctx.valuation?.asOf ?? null, knownHoldingsCnyValue: decimal(knownTotal, 2),
    unallocatedCnyValue: decimal(unassignedTotal, 2), roundingResidueCny: decimal(residueTotal, 2),
    riskScope: 'all_account_holdings_and_cash_not_target_capital',
    totalValuationComplete: Boolean(ctx.snapshot) && holdings.every(h => h.cnyValue !== null),
    budgets: Object.entries(strategyCeilings).map(([strategyKey, ceiling]) => {
      const occupied = strategyAmounts[strategyKey], cap = units(ceiling, 2)
      return { strategyKey, ceilingCny: ceiling, knownOccupiedCny: decimal(occupied, 2),
        excessCny: decimal(occupied > cap ? occupied - cap : 0n, 2),
        accountObservedHeadroomCny: unknownStrategies.has(strategyKey)||roleProjection.unconfirmedBudgetAttribution ? null : decimal(cap > occupied ? cap - occupied : 0n, 2),
        localBlockers:[...(unknownStrategies.has(strategyKey)?['GLOBAL_BUDGET_VALUATION_REQUIRED']:[]),
          ...(roleProjection.unconfirmedBudgetAttribution?['UNCONFIRMED_BUDGET_ATTRIBUTION']:[])],
        globalHeadroomCny: null, status: 'account_observation_global_cap_requires_aggregation' }
    }) }
}

export function projectStrategyBudgets(accounts:Array<{accountId:string;context:AccountContext;reservations:CashReservation[]}>,principalId:string,now:Date,requiredAccounts?:ReadonlySet<string>){
  const rows=accounts.map(account=>({...account,projection:projectTransition(account.context,principalId,account.accountId)}))
  const missingCoverage=[...(requiredAccounts??[])].filter(accountId=>{
    const ctx=accounts.find(row=>row.accountId===accountId)?.context
    return !ctx||!hasCompleteFactCoverage(ctx)
  })
  return Object.entries(strategyCeilings).map(([strategyKey,ceilingCny])=>{
    let holdings=0n,pending=0n
    const blockers=new Set<string>()
    if(missingCoverage.length)blockers.add('GLOBAL_ACCOUNT_COVERAGE_REQUIRED')
    for(const {context:ctx,reservations,projection}of rows){
      const budget=projection.budgets.find(row=>row.strategyKey===strategyKey)!
      holdings+=units(budget.knownOccupiedCny,2)
      for(const code of budget.localBlockers)blockers.add(code)
      const budgetHoldings=projection.holdings.filter(holding=>holding.roleAllocations.some(segment=>
        segment.strategyKey!==null&&internalBudgetKeys[canonicalBudgetKey(segment.strategyKey)!]===strategyKey&&units(segment.quantity)>0n))
      if(budgetHoldings.length&&(!ctx.valuation||Date.parse(ctx.valuation.asOf)>now.getTime()
        ||now.getTime()-Date.parse(ctx.valuation.asOf)>86400000))blockers.add('GLOBAL_BUDGET_VALUATION_REQUIRED')
      for(const owned of budgetHoldings){
        const holding=ctx.snapshot?.holdings.find(row=>row.holdingId===owned.holdingId)
        const row=ctx.valuation?.rows.find(item=>item.holdingId===owned.holdingId&&item.expectedHoldingVersion===holding?.version)
        if(!row||[row.observedAt,row.publishedAt].some(at=>Date.parse(at)>now.getTime()||now.getTime()-Date.parse(at)>86400000))
          blockers.add('GLOBAL_BUDGET_VALUATION_REQUIRED')
        if(holding?.currency!=='CNY'&&(!row?.fx||[row.fx.observedAt,row.fx.publishedAt].some(at=>Date.parse(at)>now.getTime()||now.getTime()-Date.parse(at)>86400000)))
          blockers.add('GLOBAL_BUDGET_FX_REQUIRED')
      }
      if(ctx.managedSlices===undefined&&ctx.assignment?.allocations.some(row=>row.strategyKey===strategyKey&&units(row.allocatedQuantity)>0n))
        blockers.add('LEGACY_ASSIGNMENT_RECONCILIATION_REQUIRED')
      for(const reservation of reservations){
        if(['released','settled'].includes(reservation.status))continue
        if(!reservation.boundPolicy){blockers.add('LEGACY_RESERVATION_RECONCILIATION_REQUIRED');continue}
        if(reservation.boundPolicy.strategyKey!==strategyKey||units(reservation.remainingCash,2)===0n)continue
        if(ctx.snapshot?.currency!=='CNY'){blockers.add('GLOBAL_BUDGET_FX_REQUIRED');continue}
        pending+=units(reservation.remainingCash,2)
      }
    }
    const occupied=holdings+pending,cap=units(ceilingCny,2)
    return {strategyKey,ceilingCny,globalKnownHoldingCny:decimal(holdings,2),globalPendingBuyCny:decimal(pending,2),
      globalKnownOccupiedCny:decimal(occupied,2),globalExcessCny:decimal(occupied>cap?occupied-cap:0n,2),
      globalHeadroomCny:blockers.size?null:decimal(cap>occupied?cap-occupied:0n,2),
      globalBlockers:[...blockers].sort(),globalStatus:blockers.size?'insufficient':'complete',
      globalScope:requiredAccounts?'all_configured_principal_accounts':'all_persisted_principal_accounts',
      coverage:{requiredAccounts:requiredAccounts?.size??accounts.length,missingAccounts:missingCoverage.length},computedAt:now.toISOString()}
  })
}

export function validateManagedSlices(ctx: AccountContext, slices: ManagedSlice[], principalId: string, accountId: string) {
  if (!ctx.snapshot) fail('ACCOUNT_INPUT_REQUIRED')
  const ids = new Set<string>(), sums = new Map<string, bigint>()
  for (const slice of slices) {
    if (ids.has(slice.sliceId)) fail('DUPLICATE_SLICE')
    ids.add(slice.sliceId)
    const holding = ctx.snapshot.holdings.find(h => h.holdingId === slice.holdingId)
    const instance = listInstances(ctx, principalId, accountId).find(i => i.instanceId === slice.instanceId && !i.retired)
    if (slice.accountId !== accountId) fail('ACCOUNT_MISMATCH')
    if (!holding || holding.version !== slice.expectedHoldingVersion) fail('VERSION_CONFLICT')
    if (!instance || instance.basketId !== slice.basketId || instance.strategyKey !== slice.strategyKey) fail('INSTANCE_SCOPE_MISMATCH')
    const sum = (sums.get(slice.holdingId) ?? 0n) + units(slice.allocatedQuantity)
    if (sum > units(holding.quantity)) fail('SLICE_OVERALLOCATED')
    sums.set(slice.holdingId, sum)
  }
}
