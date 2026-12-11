import { decimal,fail,units } from './contracts.js'
import { managedIntervalKey,type ManagedInterval } from './assignmentHistory.js'
import { attributedProfit } from './transition.js'
import type { AccountContext } from './repository.js'
import type { AccountValuation,PerformanceLedger } from './instances.js'

export function managedPerformanceIntervals(ctx:AccountContext,history:ManagedInterval[]){
  return [...history,...(ctx.managedSlices??[])].map(slice=>({
    intervalKey:managedIntervalKey(slice,ctx.sliceVersion),holdingId:slice.holdingId,sliceId:slice.sliceId,
    instanceId:slice.instanceId,strategyKey:slice.strategyKey,basketId:slice.basketId,
    allocatedQuantity:slice.allocatedQuantity,assignmentVersion:slice.assignmentVersion??ctx.sliceVersion,
    from:slice.intervalFrom??slice.managedEffectiveFrom,to:slice.effectiveTo??null,
  }))
}

export function validatePerformanceLedger(ctx:AccountContext,valuation:AccountValuation,ledger:PerformanceLedger,
  history:ManagedInterval[],now:Date){
  if(!ctx.snapshot||ledger.accountId!==ctx.snapshot.accountId)fail('PERFORMANCE_ACCOUNT_MISMATCH')
  if(ledger.snapshotId!==ctx.snapshot.snapshotId||Date.parse(ledger.asOf)!==Date.parse(valuation.asOf)
    ||ledger.valuationSourceSha256!==valuation.sourceSha256)fail('PERFORMANCE_SNAPSHOT_MISMATCH')
  if(Date.parse(ledger.asOf)>now.getTime())fail('FUTURE_PERFORMANCE')
  const intervals=managedPerformanceIntervals(ctx,history),flows=new Set<string>()
  for(const row of ledger.intervals){
    const interval=intervals.find(item=>item.intervalKey===row.intervalKey)
    if(!interval)fail('PERFORMANCE_INTERVAL_UNKNOWN')
    if(Date.parse(row.from)!==Date.parse(interval.from)||Date.parse(row.to)!==Date.parse(interval.to??valuation.asOf)
      ||Date.parse(row.from)>Date.parse(row.to)||Date.parse(row.to)>Date.parse(valuation.asOf))fail('PERFORMANCE_INTERVAL_MISMATCH')
    for(const endpoint of [row.opening,row.closing])if(endpoint){units(endpoint.holdingsValueCny,2);units(endpoint.attributedCashCny,2)}
    if(row.opening&&Date.parse(row.opening.asOf)!==Date.parse(row.from))fail('PERFORMANCE_ENDPOINT_MISMATCH')
    if(row.closing&&Date.parse(row.closing.asOf)!==Date.parse(row.to))fail('PERFORMANCE_ENDPOINT_MISMATCH')
    if(row.closing){
      if(interval.to!==null){
        // Closed versions no longer own assets: exit allocations must explain the transfer out.
        if(units(row.closing.holdingsValueCny,2)!==0n||units(row.closing.attributedCashCny,2)!==0n)fail('CLOSED_PERFORMANCE_BALANCE_NOT_ZERO')
      }else{
        const holding=ctx.snapshot.holdings.find(item=>item.holdingId===interval.holdingId)
        const value=valuation.rows.find(item=>item.holdingId===interval.holdingId&&item.expectedHoldingVersion===holding?.version)
        if(!holding||!value||value.cnyValue===null)fail('PERFORMANCE_CLOSING_VALUATION_REQUIRED')
        const quantity=units(holding.quantity),allocated=units(interval.allocatedQuantity)
        const expected=quantity===0n?0n:units(value.cnyValue,2)*allocated/quantity
        if(units(row.closing.holdingsValueCny,2)!==expected)fail('PERFORMANCE_CLOSING_VALUE_MISMATCH')
      }
    }
    for(const flow of row.allocationFlows){
      if(flows.has(flow.flowId))fail('DUPLICATE_PERFORMANCE_FLOW')
      flows.add(flow.flowId);units(flow.amountCny,2)
      if(Date.parse(flow.occurredAt)<Date.parse(row.from)||Date.parse(flow.occurredAt)>Date.parse(row.to))fail('PERFORMANCE_FLOW_OUTSIDE_INTERVAL')
    }
    for(const amount of [row.dividendsCny,row.feesCny])if(amount!==null)units(amount,2)
  }
  for(const amount of [ledger.cumulative.dividendsCny,ledger.cumulative.feesCny])if(amount!==null)units(amount,2)
  const allocatedCash=ledger.intervals.filter(row=>intervals.find(item=>item.intervalKey===row.intervalKey)?.to===null)
    .reduce((total,row)=>total+(row.closing?units(row.closing.attributedCashCny,2):0n),0n)
  if(ctx.snapshot.currency==='CNY'){
    const cash=[ctx.snapshot.cash.availableAmount,ctx.snapshot.cash.frozenAmount,ctx.snapshot.cash.inTransitAmount]
    if(allocatedCash>0n&&cash.some(value=>value===null))fail('PERFORMANCE_CASH_SOURCE_REQUIRED')
    if(cash.every(value=>value!==null)&&allocatedCash>cash.reduce((sum,value)=>sum+units(value!,2),0n))fail('PERFORMANCE_CASH_OVERALLOCATED')
  }else if(allocatedCash>0n)fail('PERFORMANCE_CASH_FX_REQUIRED')
}

export function performanceProjection(ctx:AccountContext,history:ManagedInterval[],ledgers:PerformanceLedger[]){
  const intervals=managedPerformanceIntervals(ctx,history),value=ctx.valuation
  const liveLedger=value?.ledger??null
  const all=liveLedger?[liveLedger,...ledgers.filter(row=>row.ledgerId!==liveLedger.ledgerId)]:ledgers
  const activeLedger=liveLedger??ledgers.find(ledger=>value&&ledger.snapshotId===ctx.snapshot?.snapshotId
    &&Date.parse(ledger.asOf)===Date.parse(value.asOf)&&ledger.valuationSourceSha256===value.sourceSha256)
  const rows=intervals.map(interval=>{
    const to=interval.to??value?.asOf??null
    // Never assemble a current cash balance from different partial ledgers.
    const sources=interval.to===null?(activeLedger?[activeLedger]:[]):all
    const candidates=sources.flatMap(ledger=>ledger.intervals.filter(row=>row.intervalKey===interval.intervalKey
      &&Date.parse(row.from)===Date.parse(interval.from)&&to!==null&&Date.parse(row.to)===Date.parse(to))
      .map(row=>({row,ledger})))
    // The newest confirmed matching record wins; older evidence is retained but not silently promoted to current.
    const match=candidates[0],row=match?.row
    const current=interval.to!==null||Boolean(value&&match?.ledger.snapshotId===ctx.snapshot?.snapshotId
      &&Date.parse(match.ledger.asOf)===Date.parse(value.asOf)&&match.ledger.valuationSourceSha256===value.sourceSha256)
    const blockers:string[]=[]
    if(!row?.opening)blockers.push('HANDOFF_VALUATION_REQUIRED')
    if(!row?.closing||!current)blockers.push('PERFORMANCE_CLOSING_VALUATION_REQUIRED')
    if(!row?.allAllocationFlowsIncluded)blockers.push('ALLOCATION_FLOW_COVERAGE_REQUIRED')
    if(interval.to!==null&&row?.closing&&(units(row.closing.holdingsValueCny,2)!==0n||units(row.closing.attributedCashCny,2)!==0n))
      blockers.push('SLICE_CLOSURE_RECONCILIATION_REQUIRED')
    let net=0n
    if(row)for(const flow of row.allocationFlows){
      if(Date.parse(flow.occurredAt)===Date.parse(row.from))continue
      net+=(flow.direction==='in'?1n:-1n)*units(flow.amountCny,2)
    }
    const signed=net<0n?`-${decimal(-net,2)}`:decimal(net,2)
    const opening=row?.opening?decimal(units(row.opening.holdingsValueCny,2)+units(row.opening.attributedCashCny,2),2):null
    const closing=row?.closing?decimal(units(row.closing.holdingsValueCny,2)+units(row.closing.attributedCashCny,2),2):null
    const zeroDuration=to!==null&&Date.parse(interval.from)===Date.parse(to)
    const pnl=blockers.length||zeroDuration?null:attributedProfit(closing,opening,signed)
    return {...interval,to,pnlCny:pnl,openingValueCny:opening,closingValueCny:closing,netAllocationCny:row?signed:null,
      realizedPnlCny:row?.realizedPnlCny??null,dividendsCny:row?.dividendsCny??null,feesCny:row?.feesCny??null,
      status:zeroDuration?'not_applicable':blockers.length?'insufficient':'available',blockers,ledgerId:match?.ledger.ledgerId??null,
      sourceRef:match?.ledger.sourceRef??null,sourceSha256:match?.ledger.sourceSha256??null,
      financialEffects:'read_only_contribution_fees_and_dividends_already_in_value'}
  })
  const group=(key:'holdingId'|'instanceId')=>[...new Set(rows.map(row=>row[key]))].map(id=>{
    const selected=rows.filter(row=>row[key]===id&&(row.to===null||Date.parse(row.from)!==Date.parse(row.to)))
    const ready=selected.length>0&&selected.every(row=>row.pnlCny!==null)
    const total=ready?selected.reduce((sum,row)=>sum+(row.pnlCny!.startsWith('-')?-units(row.pnlCny!.slice(1),2):units(row.pnlCny!,2)),0n):null
    return {id,pnlCny:total===null?null:total<0n?`-${decimal(-total,2)}`:decimal(total,2),status:ready?'available':'insufficient'}
  })
  return {asOf:value?.asOf??null,scope:'confirmed_managed_intervals_only_not_account_lifetime',
    intervals:rows,holdings:group('holdingId'),instances:group('instanceId'),
    cumulative:liveLedger?.cumulative??null,cumulativeSourceRef:liveLedger?.sourceRef??null,
    cumulativeHistory:all.map(ledger=>({ledgerId:ledger.ledgerId,asOf:ledger.asOf,sourceRef:ledger.sourceRef,
      sourceSha256:ledger.sourceSha256,cumulative:ledger.cumulative})),
    twr:null,maximumDrawdown:null,seriesStatus:'insufficient_no_complete_flow_cut_valuation_series'}
}

export function performanceFlowIdentity(intervalKey:string,flow:PerformanceLedger['intervals'][number]['allocationFlows'][number]){
  return {intervalKey,...flow}
}
