import { z } from 'zod'
import { idSchema, hash, fail, policySchema, dateTimeSchema, hashSchema, decimalSchema, assignmentSchema, snapshotSchema, units, type Policy, type Snapshot } from './contracts.js'
import type { AccountContext } from './repository.js'
import type { PlanningSources } from './industryEtfAdapter.js'

export const researchKeys = ['permanent_portfolio', 'qqq', 'industry_etf_rotation_cn', 'dividend_low_vol', 'a_share_leader_grid'] as const
export const instanceIdSchema = z.union([idSchema, z.string().regex(/^legacy:[a-f0-9]{24}$/)])
export type StrategyInstance = { instanceId: string; basketId: string; strategyKey: Policy['strategyKey']; policyVersion: number; policy: Policy; retired: boolean }
export const candidateSchema = z.object({
  holdingId: idSchema, expectedHoldingVersion: z.number().int().positive(),
  researchCandidates: z.array(z.enum(researchKeys)).max(5).refine(v => new Set(v).size === v.length, 'DUPLICATE_CANDIDATE'),
  candidateState: z.enum(['candidate', 'pending_validation', 'not_applicable']),
  reason: z.string().trim().min(1).max(2000), sourceLabel: z.string().trim().min(1).max(200),
  securityIdentityStatus: z.enum(['confirmed', 'unverified']),
}).strict()
export const candidatesSchema = z.object({
  expectedCandidateVersion: z.number().int().nonnegative(), rows: z.array(candidateSchema).max(1000),
}).strict().refine(v => new Set(v.rows.map(r => r.holdingId)).size === v.rows.length, 'DUPLICATE_HOLDING')
export type CandidateRecord = z.infer<typeof candidateSchema> & { effectiveAt: string }
export const fxSchema=z.object({
  baseCurrency:z.enum(['USD','HKD']),quoteCurrency:z.literal('CNY'),direction:z.literal('quote_per_base'),
  rate:decimalSchema,observedAt:dateTimeSchema,publishedAt:dateTimeSchema,
  sourceRef:z.string().trim().min(1).max(4096),sourceSha256:hashSchema,
}).strict()
const signedAmountSchema=z.string().refine(value=>{
  try{if(value==='-0')return false;units(value.startsWith('-')?value.slice(1):value,2);return true}catch{return false}
},'INVALID_SIGNED_MONEY')
const ledgerSource={sourceRef:z.string().trim().min(1).max(4096),sourceSha256:hashSchema}
const performanceEndpointSchema=z.object({
  asOf:dateTimeSchema,holdingsValueCny:decimalSchema,attributedCashCny:decimalSchema,...ledgerSource,
}).strict().nullable()
export const performanceLedgerSchema=z.object({
  ledgerId:idSchema,accountId:idSchema,snapshotId:idSchema,asOf:dateTimeSchema,valuationSourceSha256:hashSchema,...ledgerSource,
  cumulative:z.object({realizedPnlCny:signedAmountSchema.nullable(),dividendsCny:decimalSchema.nullable(),
    feesCny:decimalSchema.nullable(),netExternalFlowsCny:signedAmountSchema.nullable()}).strict(),
  intervals:z.array(z.object({
    intervalKey:hashSchema,from:dateTimeSchema,to:dateTimeSchema,
    opening:performanceEndpointSchema,closing:performanceEndpointSchema,
    allAllocationFlowsIncluded:z.boolean(),
    allocationFlows:z.array(z.object({flowId:idSchema,occurredAt:dateTimeSchema,direction:z.enum(['in','out']),
      amountCny:decimalSchema,...ledgerSource}).strict()).max(10000),
    realizedPnlCny:signedAmountSchema.nullable(),dividendsCny:decimalSchema.nullable(),feesCny:decimalSchema.nullable(),
  }).strict()).max(1000),
}).strict().refine(value=>new Set(value.intervals.map(row=>row.intervalKey)).size===value.intervals.length,'DUPLICATE_PERFORMANCE_INTERVAL')
export type PerformanceLedger=z.infer<typeof performanceLedgerSchema>
export const valuationSchema = z.object({
  snapshotId: idSchema, asOf: dateTimeSchema, sourceRef: z.string().trim().min(1).max(4096), sourceSha256: hashSchema,
  rows: z.array(z.object({
    holdingId: idSchema, expectedHoldingVersion: z.number().int().positive(), assetId: idSchema,
    market: idSchema, currency: z.enum(['CNY', 'USD', 'HKD']), marketValue: decimalSchema,
    observedAt: dateTimeSchema, publishedAt: dateTimeSchema, sourceSha256: hashSchema,
    cnyValue: decimalSchema.nullable(), fxSourceRef: z.string().trim().min(1).nullable(),
    fx:fxSchema.nullable().optional(),
  }).strict()),
  ledger:performanceLedgerSchema.nullable().optional(),
  cashFx:fxSchema.nullable().optional(),
}).strict().refine(v => new Set(v.rows.map(r => r.holdingId)).size === v.rows.length, 'DUPLICATE_VALUATION')
export type AccountValuation = z.infer<typeof valuationSchema>
export const managedAssignmentSchema = z.object({
  sourceSnapshotId: idSchema, reason: z.string().trim().min(1).max(4096),
  effectiveAt:dateTimeSchema.optional(),
  allocations: z.array(z.object({
    ...assignmentSchema.innerType().shape.allocations.element.shape,
    instanceId: instanceIdSchema, managedEffectiveFrom: dateTimeSchema,effectiveTo:dateTimeSchema.nullable().optional(),
  }).strict()),
}).strict()
export type ManagedSlice = z.infer<typeof managedAssignmentSchema>['allocations'][number] & {intervalFrom?:string;assignmentVersion?:number}
export const cashCoverageRowSchema = z.object({
  reservationId:idSchema, legId:idSchema, instanceId:instanceIdSchema, brokerOrderId:idSchema,
  eventId:idSchema, coverageKind:z.enum(['open_order','included_fill','uncovered']),
  coveredGross:decimalSchema, coveredFee:decimalSchema, coveredQuantity:decimalSchema,
  occurredAt:dateTimeSchema, evidenceRef:z.string().trim().min(1).max(4096),
}).strict()
export type CashCoverage = { snapshotId:string; asOf:string; rows:z.infer<typeof cashCoverageRowSchema>[]; consumedFillIds:string[];
  pendingReleases?:Array<{reservationId:string;legId:string;instanceId:string;brokerOrderId:string;amount:string;occurredAt:string;evidenceRef:string}> }
export type CoverageOrderOwner=Pick<CashCoverage['rows'][number],'brokerOrderId'|'reservationId'|'legId'|'instanceId'>
export const factCoverageSchema = z.object({holdingsComplete:z.boolean(),ordersComplete:z.boolean(),sourceRef:z.string().trim().min(1).max(4096)}).strict()
export const reconciledFactsSchema = z.object({ snapshot:snapshotSchema, reconciliation:z.object({ rows:z.array(cashCoverageRowSchema) }).strict(), coverage:factCoverageSchema.optional() }).strict()
export function validateCashCoverage(snapshot:Snapshot, rows:CashCoverage['rows'], reservations:Array<{
  id:string; instanceId?:string; status:string; createdAt:string; legs:Array<{id:string;instrumentId:string;direction:string;quantity:string}>;
  remainingCashByLeg:Record<string,string>; filledQuantities:Record<string,string>; cancelledLegs:string[];
}>,previousOwners:ReadonlyMap<string,CoverageOrderOwner>=new Map()) {
  const active=reservations.filter(r=>r.status!=='released'&&r.status!=='settled')
  const seen=new Set<string>(),events=new Set<string>(),orders=new Map<string,string>(),openOrders=new Set<string>()
  const totals=new Map<string,{quantity:bigint;cash:bigint}>()
  for(const row of rows){
    const key=hash([row.reservationId,row.legId])
    if(events.has(row.eventId))fail('DUPLICATE_CASH_COVERAGE')
    seen.add(key);events.add(row.eventId)
    const reservation=active.find(r=>r.id===row.reservationId),leg=reservation?.legs.find(l=>l.id===row.legId)
    if(!reservation||!leg||reservation.instanceId!==row.instanceId)fail('CASH_COVERAGE_SCOPE_MISMATCH')
    if(Date.parse(row.occurredAt)>Date.parse(snapshot.asOf)||Date.parse(row.occurredAt)<Date.parse(reservation.createdAt))fail('CASH_COVERAGE_TIME_MISMATCH')
    const owner=orders.get(row.brokerOrderId)
    if(owner&&owner!==key)fail('DUPLICATE_ORDER_COVERAGE')
    const previous=previousOwners.get(row.brokerOrderId)
    if(row.coverageKind!=='uncovered'&&previous&&(previous.reservationId!==row.reservationId||previous.legId!==row.legId||previous.instanceId!==row.instanceId))fail('BROKER_ORDER_IDENTITY_CONFLICT')
    orders.set(row.brokerOrderId,key)
    const total=totals.get(key)??{quantity:0n,cash:0n}
    total.quantity+=units(row.coveredQuantity);total.cash+=units(row.coveredGross,2)+units(row.coveredFee,2)
    totals.set(key,total)
    if(total.quantity>units(leg.quantity)-units(reservation.filledQuantities[leg.id]??'0'))fail('CASH_COVERAGE_EXCEEDED')
    if(leg.direction==='buy'&&total.cash>units(reservation.remainingCashByLeg[leg.id]??'0',2))fail('CASH_COVERAGE_EXCEEDED')
    if(row.coverageKind==='uncovered'&&[row.coveredGross,row.coveredFee,row.coveredQuantity].some(v=>units(v)!==0n))fail('CASH_COVERAGE_INVALID')
    if(row.coverageKind==='included_fill'&&(units(row.coveredQuantity)<=0n||units(row.coveredGross,2)<=0n))fail('CASH_COVERAGE_INVALID')
    if(row.coverageKind==='open_order'){
      if(openOrders.has(row.brokerOrderId))fail('DUPLICATE_ORDER_COVERAGE')
      openOrders.add(row.brokerOrderId)
      const order=snapshot.pendingOrders.find(o=>o.orderId===row.brokerOrderId)
      const holding=snapshot.holdings.find(h=>h.holdingId===order?.holdingId)
      if(!order||!holding||holding.assetId!==leg.instrumentId||order.direction!==leg.direction
        ||order.amount===null||order.quantity===null||units(order.amount,2)!==units(row.coveredGross,2)+units(row.coveredFee,2)
        ||units(order.quantity)!==units(row.coveredQuantity))fail('CASH_COVERAGE_ORDER_MISMATCH')
    }
  }
  for(const reservation of active)for(const leg of reservation.legs){
    if(!reservation.cancelledLegs.includes(leg.id)&&units(reservation.filledQuantities[leg.id]??'0')<units(leg.quantity)
      &&!seen.has(hash([reservation.id,leg.id])))fail('CASH_COVERAGE_INCOMPLETE')
  }
  for(const order of snapshot.pendingOrders.filter(o=>o.direction==='buy'))
    if(!rows.some(r=>r.coverageKind==='open_order'&&r.brokerOrderId===order.orderId))fail('CASH_COVERAGE_INCOMPLETE')
  const frozenCovered=rows.filter(row=>row.coverageKind==='open_order'
    &&active.find(r=>r.id===row.reservationId)?.legs.find(leg=>leg.id===row.legId)?.direction==='buy')
    .reduce((sum,row)=>sum+units(row.coveredGross,2)+units(row.coveredFee,2),0n)
  if(frozenCovered>0n&&(snapshot.cash.frozenAmount===null||frozenCovered>units(snapshot.cash.frozenAmount,2)))fail('CASH_FROZEN_COVERAGE_MISMATCH')
}

export function legacyInstanceId(principalId: string, accountId: string, policy: Policy): string {
  return `legacy:${hash([principalId, accountId, policy.basketId, policy.strategyKey]).slice(0, 24)}`
}
export function listInstances(ctx: AccountContext, principalId: string, accountId: string): StrategyInstance[] {
  if (ctx.instances) return Object.values(ctx.instances)
  return ctx.policy ? [{ instanceId: legacyInstanceId(principalId, accountId, ctx.policy), basketId: ctx.policy.basketId,
    strategyKey: ctx.policy.strategyKey, policyVersion: ctx.policyVersion, policy: ctx.policy, retired: false }] : []
}
export function bridgeInstances(ctx: AccountContext, principalId: string, accountId: string): void {
  if (!ctx.instances) ctx.instances = Object.fromEntries(listInstances(ctx, principalId, accountId).map(r => [r.instanceId, r]))
}
export function selectInstance(ctx: AccountContext, principalId: string, accountId: string, id?: string): StrategyInstance {
  const rows = listInstances(ctx, principalId, accountId).filter(r => !r.retired)
  if (id !== undefined) {
    instanceIdSchema.parse(id)
    const row = rows.find(r => r.instanceId === id)
    if (!row) fail('INSTANCE_NOT_FOUND')
    return row
  }
  if (rows.length > 1) fail('AMBIGUOUS_INSTANCE')
  if (!rows.length) fail('INSTANCE_NOT_FOUND')
  if (!ctx.policy || rows[0].instanceId !== legacyInstanceId(principalId, accountId, ctx.policy)) fail('INSTANCE_SCOPE_MISMATCH')
  return rows[0]
}

// The old DTO remains a projection, never a second bank account or persisted policy switch.
export function instanceView(ctx: AccountContext, instance: StrategyInstance): AccountContext {
  const ids=ctx.managedSlices?new Set(ctx.managedSlices.filter(s=>s.instanceId===instance.instanceId).map(s=>s.sliceId)):null
  const assignment=ctx.assignment?{...ctx.assignment,allocations:ctx.assignment.allocations.filter(s=>ids?ids.has(s.sliceId):
    instance.instanceId.startsWith('legacy:')&&s.basketId===instance.basketId&&s.strategyKey===instance.strategyKey)}:null
  return { revision: ctx.revision, snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion,
    policyVersion: instance.policyVersion, policy: instance.policy, snapshot: ctx.snapshot, assignment,
    instanceId: instance.instanceId, ...(ctx.cashCoverage?{cashCoverage:ctx.cashCoverage}:{}) }
}
export function instanceInputHash(ctx: AccountContext): string {
  return hash({ instanceId:ctx.instanceId??null,snapshotVersion: ctx.snapshotVersion, sliceVersion: ctx.sliceVersion, snapshot: ctx.snapshot,
    assignment: ctx.assignment, policyVersion: ctx.policyVersion, policy: ctx.policy })
}
export function validateCandidateRows(ctx: AccountContext, payload: z.infer<typeof candidatesSchema>) {
  if (!ctx.snapshot) fail('ACCOUNT_INPUT_REQUIRED')
  if (payload.expectedCandidateVersion !== (ctx.candidateVersion ?? 0)) fail('CANDIDATE_VERSION_CONFLICT')
  for (const row of payload.rows) {
    const holding = ctx.snapshot.holdings.find(h => h.holdingId === row.holdingId)
    if (!holding) fail('HOLDING_NOT_FOUND')
    if (holding.version !== row.expectedHoldingVersion) fail('VERSION_CONFLICT')
    // A user label is not a qualification or a security-master assertion.
    if (row.candidateState === 'not_applicable' && row.researchCandidates.length) fail('CANDIDATE_STATE_CONFLICT')
  }
}
export function validateValuation(ctx: AccountContext, value: AccountValuation, now: Date) {
  if (!ctx.snapshot || value.snapshotId !== ctx.snapshot.snapshotId) fail('SNAPSHOT_MISMATCH')
  if (Date.parse(value.asOf) > now.getTime()) fail('FUTURE_VALUATION')
  if(Date.parse(value.asOf)<Date.parse(ctx.snapshot.asOf))fail('VALUATION_BEFORE_SNAPSHOT')
  if(ctx.valuation?.snapshotId===value.snapshotId&&Date.parse(value.asOf)<Date.parse(ctx.valuation.asOf))fail('STALE_ACCOUNT_VALUATION')
  if(value.cashFx){
    const fx=value.cashFx
    if(fx.baseCurrency!==ctx.snapshot.currency||fx.quoteCurrency!=='CNY'||fx.direction!=='quote_per_base')fail('VALUATION_FX_MISMATCH')
    if(units(fx.rate)===0n)fail('FX_RATE_INVALID')
    if(Date.parse(fx.observedAt)>Date.parse(value.asOf)||Date.parse(fx.publishedAt)>Date.parse(value.asOf))fail('FUTURE_FX')
  }
  for (const row of value.rows) {
    const holding = ctx.snapshot.holdings.find(h => h.holdingId === row.holdingId)
    if (!holding || holding.assetId !== row.assetId || holding.market !== row.market || holding.currency !== row.currency) fail('VALUATION_IDENTITY_MISMATCH')
    if (holding.version !== row.expectedHoldingVersion) fail('VERSION_CONFLICT')
    if (Date.parse(row.observedAt) > Date.parse(value.asOf) || Date.parse(row.publishedAt) > Date.parse(value.asOf)) fail('FUTURE_VALUATION')
    units(row.marketValue,2);if(row.cnyValue!==null)units(row.cnyValue,2)
    if (row.currency === 'CNY' && (row.cnyValue !== row.marketValue||row.fx)) fail('VALUATION_FX_MISMATCH')
    if(row.fx){
      if(row.fx.baseCurrency!==row.currency||row.fx.quoteCurrency!=='CNY'||row.fx.direction!=='quote_per_base'
        ||(row.fxSourceRef!==null&&row.fxSourceRef!==row.fx.sourceRef))fail('VALUATION_FX_MISMATCH')
      if(Date.parse(row.fx.observedAt)>Date.parse(value.asOf)||Date.parse(row.fx.publishedAt)>Date.parse(value.asOf))fail('FUTURE_FX')
      const rate=units(row.fx.rate)
      if(rate===0n)fail('FX_RATE_INVALID')
      if(row.cnyValue!==null&&units(row.cnyValue,2)!==units(row.marketValue,2)*rate/100000000n)fail('VALUATION_FX_MISMATCH')
    }
    if (row.currency !== 'CNY' && row.cnyValue !== null && !row.fx) fail('FX_SOURCE_REQUIRED')
  }
}

// Observation intake does not qualify an instrument or alter the strict planning metadata gate.
export function validateObservationSnapshot(snapshot:Snapshot,sources:PlanningSources,now:Date){
  for(const value of [snapshot.cash.availableAmount,snapshot.cash.frozenAmount,snapshot.cash.inTransitAmount])if(value!==null)units(value,2)
  for(const holding of snapshot.holdings){
    const metadata=sources.instruments.get(holding.assetId)
    if(metadata){
      if(!hashSchema.safeParse(metadata.sourceSha256).success)fail('INSTRUMENT_METADATA_REQUIRED')
      if(metadata.currency!==holding.currency||metadata.market!==holding.market||metadata.symbol!==holding.symbol)fail('INSTRUMENT_IDENTITY_MISMATCH')
      if(!Number.isFinite(Date.parse(metadata.effectiveFrom))||Date.parse(metadata.effectiveFrom)>now.getTime()
        ||(metadata.effectiveUntil!==null&&(!Number.isFinite(Date.parse(metadata.effectiveUntil))||Date.parse(metadata.effectiveUntil)<=now.getTime())))fail('INSTRUMENT_METADATA_EXPIRED')
    }
    for(const quantity of [holding.quantity,holding.sellableQuantity,holding.frozenQuantity])if(quantity!==null)units(quantity,metadata?.quantityScale??8)
    if(holding.costAmount!==null)units(holding.costAmount,2)
  }
}
export function parseInstancePolicy(value: unknown, accountId: string, instance: StrategyInstance | null): Policy {
  const policy = policySchema.parse(value)
  if (policy.accountId !== accountId) fail('ACCOUNT_MISMATCH')
  if (instance && (policy.basketId !== instance.basketId || policy.strategyKey !== instance.strategyKey)) fail('INSTANCE_SCOPE_MISMATCH')
  if (policy.policyVersion !== (instance?.policyVersion ?? 0) + 1) fail('VERSION_CONFLICT')
  const { policyHash, activatedAt: _a, humanReceiptRef: _h, ...core } = policy
  if (hash(core) !== policyHash) fail('POLICY_HASH_MISMATCH')
  return { ...policy, activatedAt: null, humanReceiptRef: null }
}
