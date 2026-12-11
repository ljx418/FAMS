import { hash, units, type Snapshot } from './contracts.js'
import {
  legacyManualPlanSchema,
  legacyParentFillSchema, legacyLotSchema, legacyExitAllocationSchema, legacyPairingReferenceSchema,
  type AccountReservation,
  type CoordinatedLeg,
  type LegacyExitAllocation,
  type LegacyManualPlanSource,
  type RoleAllocationRow,
} from './coreSwingContracts.js'
import {
  evaluatePlanning,
  planningEvidenceKey,
  planningEvidenceSchema,
  type AdviceLeg,
  type PlanningEvidence,
  type PlanningSources,
} from './industryEtfAdapter.js'
import { instanceView, listInstances, type StrategyInstance } from './instances.js'
import type { AccountContext } from './repository.js'

// The legacy volatility plan is a read-only source that a named owner handed over.
// This module only adapts and verifies it: it never reads a file, a URL or a live
// database, it never calls research, it never re-anchors a rule and it never grants a
// core position any authority. Every function here is pure.

export const LEGACY_LEG_BLOCK_PREFIX = 'LEGACY_LEG_BLOCKED:'

export type LegacyPlanNormalization = {
  status: 'ready' | 'insufficient' | 'blocked_external'
  sourceIdentity: { ref: string; sha256: string } | null
  legs: CoordinatedLeg[]
  blockers: string[]
  coreDirective: 'maintain' | 'reduce' | 'exit' | 'suspend' | 'pending'
}

export type LegacyNormalizationOptions = {
  ref: string
  sha256: string
  source: LegacyManualPlanSource | undefined
  context: AccountContext
  sources: PlanningSources
  now: Date
  // The cumulative ledger of the fixed facts of the whole account.
  pairing?: LegacyPairingLedger
}

export type LegacyLeg = ReturnType<typeof legacyManualPlanSchema.parse>['legs'][number]

export type LegacyPlanFacts = {
  accountId: string
  roleId: string
  holdingId: string
  roleScoped: boolean
  role: RoleAllocationRow | null
  holding: Snapshot['holdings'][number] | null
  slice: { sliceId: string; holdingId: string; allocatedQuantity: string } | null
  evidence: PlanningEvidence | null
  instance: ReturnType<typeof listInstances>[number] | null
}

// The facts a legacy plan is resolved against: the instance, the swing role, the
// holding, the formal slice and the qualified planning evidence of that instance.
export const legacyPlanFacts = (options: {
  source: LegacyManualPlanSource
  context: AccountContext
  sources: PlanningSources
  now: Date
}): LegacyPlanFacts | null => {
  const { source, context, sources } = options
  const snapshot = context.snapshot
  if (!snapshot) return null
  const payload = source.payload
  const instances = listInstances(context, snapshot.principalId, snapshot.accountId)
  const instance = instances.find(row => row.instanceId === payload.instanceId) ?? null
  const roleScoped = snapshot.accountGroup === 'tonghuashun'
  const roleRows = context.roleAllocationSet?.input.rows ?? []
  const role = roleScoped ? (roleRows.find(row => row.roleId === payload.roleId) ?? null) : null
  const holding = snapshot.holdings.find(row => row.holdingId === payload.holdingId) ?? null
  const planSliceId = roleScoped
    ? (role?.managedSliceId ?? null)
    : (payload.legs.find(leg => leg.direction === 'sell')?.allocationSliceId
      ?? payload.legs[0]?.allocationSliceId ?? null)
  const slice = planSliceId
    ? (context.managedSlices ?? []).find(row => row.sliceId === planSliceId) ?? null
    : null
  let evidence: PlanningEvidence | null = null
  if (instance && !instance.retired) {
    const view = instanceView(context, instance)
    const parsed = planningEvidenceSchema.safeParse(sources.evidence.get(planningEvidenceKey(view)))
    if (parsed.success) evidence = parsed.data
  }
  return {
    accountId: snapshot.accountId,
    roleId: payload.roleId,
    holdingId: payload.holdingId,
    roleScoped,
    role,
    holding,
    slice: slice ? { sliceId: slice.sliceId, holdingId: slice.holdingId, allocatedQuantity: slice.allocatedQuantity } : null,
    evidence,
    instance,
  }
}

export type LegacyLegVerificationInput = {
  source: LegacyManualPlanSource
  legs: readonly LegacyLeg[]
  context: AccountContext
  sources: PlanningSources
  now: Date
  accountId: string
  roleId: string
  holdingId: string
  roleScoped: boolean
  role: RoleAllocationRow | null
  holding: Snapshot['holdings'][number] | null
  slice: { sliceId: string; holdingId: string; allocatedQuantity: string } | null
  evidence: PlanningEvidence | null
  // The cumulative ledger of the fixed facts of the whole account. Without it the
  // per-leg identity checks still run, but no cross-source quantity is accumulated.
  pairing?: LegacyPairingLedger
}

export const approvedStrategyKeys = ['permanent_portfolio', 'industry_etf_rotation_cn'] as const

// A per-leg blocker is encoded in the flat blocker list so that the fixed ABI keeps
// one string array while the coordinator can still tell which leg is unusable.
export const legacyLegBlocker = (sourceLegId: string, code: string): string =>
  `${LEGACY_LEG_BLOCK_PREFIX}${sourceLegId}:${code}`

export const legacyLegBlockerCodes = (blockers: readonly string[], sourceLegId: string): string[] => {
  const prefix = `${LEGACY_LEG_BLOCK_PREFIX}${sourceLegId}:`
  const codes: string[] = []
  for (const blocker of blockers) {
    if (!blocker.startsWith(prefix)) continue
    for (const code of blocker.slice(prefix.length).split('+')) {
      if (code && !codes.includes(code)) codes.push(code)
    }
  }
  return codes
}

const money = (value: string): bigint => units(value, 2)

const decimalPlaces = (value: string): number => {
  const fraction = value.split('.')[1]
  return fraction ? fraction.length : 0
}

// A money amount with at most two decimals, or null when the text is not one.
const legacyMoney = (value: string): bigint | null => {
  try {
    if (typeof value !== 'string' || decimalPlaces(value) > 2) return null
    const parsed = units(value, 2)
    return parsed < 0n ? null : parsed
  } catch {
    return null
  }
}

// A positive quantity, or null when the text is not one.
const legacyQuantity = (value: string): bigint | null => {
  try {
    if (typeof value !== 'string') return null
    const parsed = units(value)
    return parsed > 0n ? parsed : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------
// The cumulative pairing ledger of the fixed legacy facts.
//
// One parent sell fill and one cost lot are economic facts of the account, not of a
// source. They are counted once: the same evidence under two ids is one fact, and two
// facts that contradict each other are refused instead of being resolved by picking the
// larger one. The ledger is pure and it never reads a database.
export type LegacyParentFillFact = {
  key: string
  orderIds: string[]
  sources: string[]
  accountId: string
  roleId: string
  instrumentId: string
  direction: 'sell'
  quantity: string
  sourceRef: string
  sourceSha256: string
}
export type LegacyLotFact = {
  key: string
  lotRefs: string[]
  sources: string[]
  holdingId: string
  quantity: string
  costAmount: string
  feeAmount: string
  requiredProfitAmount: string
  sourceRef: string
  sourceSha256: string
}
export type LegacyLotGroup = {
  lotKey: string
  quantity: bigint
  costAmount: bigint
  buyFeeAmount: bigint
  requiredProfitAmount: bigint
  exceeded: boolean
  mismatched: boolean
}
export type LegacyPairingConflict = { code: string; sources: string[] }
export type LegacyPairingLedger = {
  parentFills: Map<string, LegacyParentFillFact>
  parentFillByOrderId: Map<string, LegacyParentFillFact>
  lots: Map<string, LegacyLotFact>
  lotByRef: Map<string, LegacyLotFact>
  allocations: Map<string, LegacyExitAllocation>
  allocationOwner: Map<string, string>
  lotGroups: Map<string, LegacyLotGroup>
  conflicts: LegacyPairingConflict[]
}

const evidenceKey = (sourceRef: string, sourceSha256: string): string => `${sourceRef}|${sourceSha256}`
const allocationKey = (source: LegacyManualPlanSource, legId: string): string =>
  JSON.stringify([source.payload.sourceRef,source.payload.sourceSha256,legId])

const verified = (artifacts: ReadonlyMap<string, string>, sourceRef: string, sourceSha256: string): boolean =>
  artifacts.get(sourceRef) === sourceSha256

const sameMoney = (left: string, right: string): boolean => {
  const a = legacyMoney(left)
  const b = legacyMoney(right)
  return a !== null && b !== null && a === b
}

const sameQuantity = (left: string, right: string): boolean => {
  const a = legacyQuantity(left)
  const b = legacyQuantity(right)
  return a !== null && b !== null && a === b
}

// The parent fill facts of every account scoped source, keyed by their evidence.
const collectParentFills = (
  sources: ReadonlyMap<string, LegacyManualPlanSource>,
  _accountId: string,
  artifacts: ReadonlyMap<string, string>,
  ledger: LegacyPairingLedger,
): void => {
  const conflict = (code: string, ...refs: string[]): void => {
    const existing = ledger.conflicts.find(item => item.code === code)
    if (existing) { for (const ref of refs) if (!existing.sources.includes(ref)) existing.sources.push(ref); return }
    ledger.conflicts.push({ code, sources: [...new Set(refs.filter(Boolean))] })
  }
  for (const [sourceKey, source] of sources) {
    for (const [orderId, raw] of source.parentFills) {
      const parsed=legacyParentFillSchema.safeParse(raw)
      if(!parsed.success){conflict('LEGACY_PARENT_FILL_EVIDENCE_INVALID',sourceKey);continue}
      const fill=parsed.data
      if (!verified(artifacts, fill.sourceRef, fill.sourceSha256)) {
        conflict('LEGACY_PARENT_FILL_SOURCE_NOT_VERIFIED', sourceKey)
        continue
      }
      if (legacyQuantity(fill.quantity) === null || fill.direction !== 'sell') {
        conflict('LEGACY_PARENT_FILL_EVIDENCE_INVALID', sourceKey)
        continue
      }
      const key = evidenceKey(fill.sourceRef, fill.sourceSha256)
      const known = ledger.parentFills.get(key)
      if (known) {
        // The same evidence under a second id is one economic fact.
        if (known.accountId !== fill.accountId || known.roleId !== fill.roleId
          || known.instrumentId !== fill.instrumentId || !sameQuantity(known.quantity, fill.quantity)) {
          conflict('LEGACY_PARENT_FILL_EVIDENCE_CONFLICT', sourceKey, ...known.sources)
          continue
        }
        if (!known.orderIds.includes(orderId)) known.orderIds.push(orderId)
        if (!known.sources.includes(sourceKey)) known.sources.push(sourceKey)
      } else {
        ledger.parentFills.set(key, { key, orderIds: [orderId], sources: [sourceKey], accountId: fill.accountId,
          roleId: fill.roleId, instrumentId: fill.instrumentId, direction: 'sell', quantity: fill.quantity,
          sourceRef: fill.sourceRef, sourceSha256: fill.sourceSha256 })
      }
      const existing = ledger.parentFillByOrderId.get(orderId)
      if (existing && existing.key !== key) {
        // One order id with two different evidences cannot be distinguished.
        conflict('LEGACY_PARENT_FILL_IDENTITY_CONFLICT', sourceKey, ...existing.sources)
      } else if (!existing) {
        ledger.parentFillByOrderId.set(orderId, ledger.parentFills.get(key)!)
      }
    }
  }
}

// The cost lots of every account scoped source, keyed by their evidence.
const collectLots = (
  sources: ReadonlyMap<string, LegacyManualPlanSource>,
  artifacts: ReadonlyMap<string, string>,
  ledger: LegacyPairingLedger,
): void => {
  const conflict = (code: string, ...refs: string[]): void => {
    const existing = ledger.conflicts.find(item => item.code === code)
    if (existing) { for (const ref of refs) if (!existing.sources.includes(ref)) existing.sources.push(ref); return }
    ledger.conflicts.push({ code, sources: [...new Set(refs.filter(Boolean))] })
  }
  for (const [sourceKey, source] of sources) {
    for (const [lotRef, raw] of source.lots) {
      const parsed=legacyLotSchema.safeParse(raw)
      if(!parsed.success){conflict('LEGACY_LOT_EVIDENCE_INVALID',sourceKey);continue}
      const lot=parsed.data
      if (!verified(artifacts, lot.sourceRef, lot.sourceSha256)) {
        conflict('LEGACY_LOT_SOURCE_NOT_VERIFIED', sourceKey)
        continue
      }
      if (legacyQuantity(lot.quantity) === null || legacyMoney(lot.costAmount) === null
        || legacyMoney(lot.feeAmount) === null || legacyMoney(lot.requiredProfitAmount) === null) {
        conflict('LEGACY_LOT_EVIDENCE_INVALID', sourceKey)
        continue
      }
      const key = evidenceKey(lot.sourceRef, lot.sourceSha256)
      const known = ledger.lots.get(key)
      if (known) {
        if (known.holdingId !== lot.holdingId || !sameQuantity(known.quantity, lot.quantity)
          || !sameMoney(known.costAmount, lot.costAmount) || !sameMoney(known.feeAmount, lot.feeAmount)
          || !sameMoney(known.requiredProfitAmount, lot.requiredProfitAmount)) {
          conflict('LEGACY_LOT_EVIDENCE_CONFLICT', sourceKey, ...known.sources)
          continue
        }
        if (!known.lotRefs.includes(lotRef)) known.lotRefs.push(lotRef)
        if (!known.sources.includes(sourceKey)) known.sources.push(sourceKey)
      } else {
        ledger.lots.set(key, { key, lotRefs: [lotRef], sources: [sourceKey], holdingId: lot.holdingId,
          quantity: lot.quantity, costAmount: lot.costAmount, feeAmount: lot.feeAmount,
          requiredProfitAmount: lot.requiredProfitAmount, sourceRef: lot.sourceRef, sourceSha256: lot.sourceSha256 })
      }
      const existing = ledger.lotByRef.get(lotRef)
      if (existing && existing.key !== key) {
        conflict('LEGACY_LOT_IDENTITY_CONFLICT', sourceKey, ...existing.sources)
      } else if (!existing) {
        ledger.lotByRef.set(lotRef, ledger.lots.get(key)!)
      }
    }
  }
}

// The owner-fixed exit allocations. Two sources that describe the same source leg with a
// different allocation are refused; the platform never picks one of them.
const collectAllocations = (
  sources: ReadonlyMap<string, LegacyManualPlanSource>,
  artifacts: ReadonlyMap<string, string>,
  ledger: LegacyPairingLedger,
): void => {
  const conflict = (code: string, ...refs: string[]): void => {
    const existing = ledger.conflicts.find(item => item.code === code)
    if (existing) { for (const ref of refs) if (!existing.sources.includes(ref)) existing.sources.push(ref); return }
    ledger.conflicts.push({ code, sources: [...new Set(refs.filter(Boolean))] })
  }
  for (const [sourceKey, source] of sources) {
    for (const [sourceLegId, raw] of source.exitAllocations ?? []) {
      const parsed=legacyExitAllocationSchema.safeParse(raw)
      if(!parsed.success){conflict('LEGACY_LOT_ALLOCATION_INVALID',sourceKey);continue}
      const allocation=parsed.data
      if (!verified(artifacts, allocation.sourceRef, allocation.sourceSha256)) {
        conflict('LEGACY_LOT_ALLOCATION_SOURCE_NOT_VERIFIED', sourceKey)
        continue
      }
      if (legacyQuantity(allocation.quantity) === null || legacyMoney(allocation.costAmount) === null
        || legacyMoney(allocation.buyFeeAmount) === null || legacyMoney(allocation.requiredProfitAmount) === null
        || legacyMoney(allocation.requiredProfitAmount) === 0n) {
        conflict('LEGACY_LOT_ALLOCATION_INVALID', sourceKey)
        continue
      }
      const key=allocationKey(source,sourceLegId)
      const known = ledger.allocations.get(key)
      if (known) {
        if (known.lotRef !== allocation.lotRef || !sameQuantity(known.quantity, allocation.quantity)
          || !sameMoney(known.costAmount, allocation.costAmount)
          || !sameMoney(known.buyFeeAmount, allocation.buyFeeAmount)
          || !sameMoney(known.requiredProfitAmount, allocation.requiredProfitAmount)) {
          conflict('LEGACY_EXIT_ALLOCATION_CONFLICT', sourceKey,
            ...(ledger.allocationOwner.get(key) ? [ledger.allocationOwner.get(key)!] : []))
          continue
        }
      } else {
        ledger.allocations.set(key, allocation)
        ledger.allocationOwner.set(key, sourceKey)
      }
    }
  }
}

// The whole fixed allocation of one lot may never exceed the lot, and a fully allocated
// lot must carry exactly the cost, the buy fee and the target of that lot.
const collectLotGroups = (ledger: LegacyPairingLedger): void => {
  const seen=new Map<string,LegacyExitAllocation>()
  for (const allocation of ledger.allocations.values()) {
    const lot = ledger.lotByRef.get(allocation.lotRef)
    if (!lot) continue
    const proof=evidenceKey(allocation.sourceRef,allocation.sourceSha256)
    const prior=seen.get(proof)
    if(prior){
      if(hash(prior)!==hash(allocation)){
        const sources=[...ledger.allocationOwner.values()]
        ledger.conflicts.push({code:'LEGACY_EXIT_ALLOCATION_CONFLICT',sources})
      }
      continue
    }
    seen.set(proof,allocation)
    const group = ledger.lotGroups.get(lot.key) ?? { lotKey: lot.key, quantity: 0n, costAmount: 0n,
      buyFeeAmount: 0n, requiredProfitAmount: 0n, exceeded: false, mismatched: false }
    group.quantity += legacyQuantity(allocation.quantity) ?? 0n
    group.costAmount += legacyMoney(allocation.costAmount) ?? 0n
    group.buyFeeAmount += legacyMoney(allocation.buyFeeAmount) ?? 0n
    group.requiredProfitAmount += legacyMoney(allocation.requiredProfitAmount) ?? 0n
    const lotQuantity = legacyQuantity(lot.quantity) ?? 0n
    const lotCost = legacyMoney(lot.costAmount) ?? 0n
    const lotFee = legacyMoney(lot.feeAmount) ?? 0n
    const lotProfit = legacyMoney(lot.requiredProfitAmount) ?? 0n
    if (group.quantity > lotQuantity || group.costAmount > lotCost
      || group.buyFeeAmount > lotFee || group.requiredProfitAmount > lotProfit) group.exceeded = true
    if (group.quantity === lotQuantity
      && (group.costAmount !== lotCost || group.buyFeeAmount !== lotFee
        || group.requiredProfitAmount !== lotProfit)) group.mismatched = true
    ledger.lotGroups.set(lot.key, group)
  }
}

export const buildLegacyPairingLedger = (options: {
  // Every source of the account, keyed by the ref that the request names it with. The
  // fixed facts of the whole account are counted, not only the requested ones.
  sources: ReadonlyMap<string, LegacyManualPlanSource>
  accountId: string
  verifiedArtifacts: ReadonlyMap<string, string>
}): LegacyPairingLedger => {
  const ledger: LegacyPairingLedger = {
    parentFills: new Map(), parentFillByOrderId: new Map(), lots: new Map(), lotByRef: new Map(),
    allocations: new Map(), allocationOwner: new Map(), lotGroups: new Map(), conflicts: [],
  }
  const scoped = new Map([...options.sources].filter(([, source]) => source.allowedAccounts.includes(options.accountId)
    && source.payload.accountId === options.accountId))
  collectParentFills(scoped, options.accountId, options.verifiedArtifacts, ledger)
  collectLots(scoped, options.verifiedArtifacts, ledger)
  collectAllocations(scoped, options.verifiedArtifacts, ledger)
  collectLotGroups(ledger)
  return ledger
}

// The confirmed consumption of the fixed facts by the reservations that already exist.
// A confirmed fill is never given back by a settlement or a cancellation; an open
// obligation that was released gives its unfilled remainder back.
export type LegacyPairingUsage = {
  parentUsed: Map<string, bigint>
  lotUsed: Map<string, bigint>
  blockers: string[]
}

const reservationConsumption = (reservation: AccountReservation, leg: AdviceLeg): bigint => {
  const filled = units(reservation.filledQuantities[leg.id] ?? '0')
  if (reservation.status === 'released' || reservation.status === 'settled' || reservation.cancelledLegs.includes(leg.id)) return filled
  const remaining = units(leg.quantity) - filled
  return remaining > 0n ? filled + remaining : filled
}

export const legacyReservationPairingUsage = (options: {
  reservations: readonly AccountReservation[]
  ledger: LegacyPairingLedger
  brokerOrderByLeg?: ReadonlyMap<string, string>
}): LegacyPairingUsage => {
  const parentUsed = new Map<string, bigint>()
  const lotUsed = new Map<string, bigint>()
  const blockers: string[] = []
  const counted = new Set<string>()
  for (const reservation of options.reservations) {
    for (const leg of reservation.legs) {
      const brokerOrderId = options.brokerOrderByLeg?.get(`${reservation.id}:${leg.id}`)
      const key = brokerOrderId ? `broker:${brokerOrderId}` : `${reservation.id}:${leg.id}`
      if (counted.has(key)) continue
      counted.add(key)
      const source = reservation.legSources?.find(item => item.legId === leg.id)
      if (!source) continue
      const quantity = reservationConsumption(reservation, leg)
      if (quantity <= 0n) continue
      const meta=source.pairingEvidence
      if (source.parentOrderId) {
        const fact = options.ledger.parentFillByOrderId.get(source.parentOrderId)
        const reference=meta?.parentFill
        const parsed=reference?legacyPairingReferenceSchema.safeParse({quantity:reference.quantity,
          sourceRef:reference.sourceRef,sourceSha256:reference.sourceSha256}):null
        if(reference&&(!parsed?.success||reference.parentOrderId!==source.parentOrderId)){
          if(!blockers.includes('LEGACY_PARENT_FILL_IDENTITY_CONFLICT'))blockers.push('LEGACY_PARENT_FILL_IDENTITY_CONFLICT')
          continue
        }
        const key=reference?evidenceKey(reference.sourceRef,reference.sourceSha256):fact?.key
        const canonical=key?options.ledger.parentFills.get(key):undefined
        if(reference&&((fact&&fact.key!==key)||(canonical&&(!sameQuantity(canonical.quantity,reference.quantity)
          ||canonical.roleId!==source.roleId||canonical.instrumentId!==leg.instrumentId)))){
          if(!blockers.includes('LEGACY_PARENT_FILL_IDENTITY_CONFLICT'))blockers.push('LEGACY_PARENT_FILL_IDENTITY_CONFLICT')
          continue
        }
        if (!key) {
          if (!blockers.includes('LEGACY_PAIRING_EVIDENCE_REQUIRED')) blockers.push('LEGACY_PAIRING_EVIDENCE_REQUIRED')
          continue
        }
        parentUsed.set(key, (parentUsed.get(key) ?? 0n) + quantity)
      }
      if (source.lotRef) {
        const lot = options.ledger.lotByRef.get(source.lotRef)
        const reference=meta?.lot
        const parsed=reference?legacyPairingReferenceSchema.safeParse({quantity:reference.quantity,
          sourceRef:reference.sourceRef,sourceSha256:reference.sourceSha256}):null
        if(reference&&(!parsed?.success||reference.lotRef!==source.lotRef)){
          if(!blockers.includes('LEGACY_LOT_IDENTITY_CONFLICT'))blockers.push('LEGACY_LOT_IDENTITY_CONFLICT')
          continue
        }
        const key=reference?evidenceKey(reference.sourceRef,reference.sourceSha256):lot?.key
        const canonical=key?options.ledger.lots.get(key):undefined
        if(reference&&((lot&&lot.key!==key)||(canonical&&(!sameQuantity(canonical.quantity,reference.quantity)
          ||canonical.holdingId!==leg.holdingId)))){
          if(!blockers.includes('LEGACY_LOT_IDENTITY_CONFLICT'))blockers.push('LEGACY_LOT_IDENTITY_CONFLICT')
          continue
        }
        if (!key) {
          if (!blockers.includes('LEGACY_PAIRING_EVIDENCE_REQUIRED')) blockers.push('LEGACY_PAIRING_EVIDENCE_REQUIRED')
          continue
        }
        lotUsed.set(key, (lotUsed.get(key) ?? 0n) + quantity)
      }
    }
  }
  return { parentUsed, lotUsed, blockers }
}

// The very same nominal-to-cents relation the existing planning kernel uses.
const expectedCents = (quantity: string, price: string, direction: 'buy' | 'sell'): bigint =>
  (units(quantity) * units(price) + (direction === 'buy' ? 99999999999999n : 0n)) / 100000000000000n

const verifyLegShape = (leg: LegacyLeg): string[] => {
  const codes: string[] = []
  try {
    if (units(leg.price) <= 0n) codes.push('LEGACY_PRICE_INVALID')
    if (units(leg.quantity) <= 0n) codes.push('LEGACY_QUANTITY_INVALID')
    if (money(leg.amount) !== expectedCents(leg.quantity, leg.price, leg.direction)) codes.push('LEGACY_AMOUNT_MISMATCH')
    if (money(leg.fee) < 0n) codes.push('LEGACY_FEE_INVALID')
  } catch {
    codes.push('LEGACY_AMOUNT_OR_PRECISION_INVALID')
  }
  return codes
}

const verifyInstrument = (leg: AdviceLeg, evidence: PlanningEvidence, sources: PlanningSources, now: Date): string[] => {
  const codes: string[] = []
  const instrument = evidence.instruments.find(row => row.instrumentId === leg.instrumentId)
  if (!instrument) return ['LEGACY_INSTRUMENT_UNKNOWN']
  const metadata = sources.instruments.get(leg.instrumentId)
  if (!metadata || metadata.sourceSha256 !== instrument.sourceSha256) codes.push('LEGACY_INSTRUMENT_METADATA_REQUIRED')
  else if (metadata.quantityScale !== instrument.quantityScale || metadata.symbol !== instrument.symbol
    || metadata.market !== instrument.market || metadata.lotSize !== instrument.lotSize) codes.push('LEGACY_INSTRUMENT_IDENTITY_MISMATCH')
  else if (!Number.isFinite(Date.parse(metadata.effectiveFrom)) || Date.parse(metadata.effectiveFrom) > now.getTime()
    || (metadata.effectiveUntil !== null && (!Number.isFinite(Date.parse(metadata.effectiveUntil))
      || Date.parse(metadata.effectiveUntil) <= now.getTime()))) codes.push('LEGACY_INSTRUMENT_METADATA_EXPIRED')
  try {
    const quantity = units(leg.quantity, instrument.quantityScale)
    const lot = units(instrument.lotSize, instrument.quantityScale)
    if (quantity <= 0n || lot <= 0n || quantity % lot !== 0n) codes.push('LEGACY_LOT_RULE_VIOLATION')
  } catch {
    codes.push('LEGACY_LOT_RULE_VIOLATION')
  }
  return codes
}

const verifyMarket = (leg: AdviceLeg, evidence: PlanningEvidence, sources: PlanningSources, now: Date): string[] => {
  const codes: string[] = []
  const instrument = evidence.instruments.find(row => row.instrumentId === leg.instrumentId)
  if (!instrument) return codes
  const quote = evidence.quotes.find(row => row.instrumentId === leg.instrumentId)
  const term = evidence.executionTerms.find(row => row.instrumentId === leg.instrumentId)
  if (!quote || !term) return ['LEGACY_MARKET_INPUT_INSUFFICIENT']
  const calendar = sources.calendars.get(instrument.market)
  if (!calendar || !Number.isFinite(Date.parse(calendar.asOf)) || !Number.isFinite(Date.parse(calendar.validUntil))
    || Date.parse(calendar.asOf) > now.getTime() || Date.parse(calendar.validUntil) <= now.getTime()
    || sources.verifiedArtifacts.get(calendar.sourceRef) !== calendar.sourceSha256
    || calendar.latestCompleteSession !== evidence.latestCompleteSession) codes.push('LEGACY_MARKET_CALENDAR_REQUIRED')
  else if (quote.kind === 'quote' && !calendar.tradingIntervals.some(interval =>
    Number.isFinite(Date.parse(interval.opensAt)) && Number.isFinite(Date.parse(interval.closesAt))
    && Date.parse(interval.opensAt) <= now.getTime() && now.getTime() < Date.parse(interval.closesAt))) codes.push('LEGACY_MARKET_CLOSED')
  if (Date.parse(quote.observedAt) > now.getTime() || Date.parse(quote.publishedAt) > now.getTime()
    || (quote.kind === 'quote' ? now.getTime() - Date.parse(quote.observedAt) > 300000
      : quote.sessionId !== evidence.latestCompleteSession)) codes.push('LEGACY_QUOTE_STALE')
  if (term.settlement !== 'known' || term.cooling === 'unknown' || term.feeAmount !== leg.fee) codes.push('LEGACY_EXECUTION_TERMS_REQUIRED')
  try {
    const quoted = units(quote.price)
    const price = units(leg.price)
    const delta = price > quoted ? price - quoted : quoted - price
    if (delta * 10000n > quoted * BigInt(Math.floor(term.maxSlippageBps))) codes.push('LEGACY_PRICE_OUTSIDE_BOUND')
  } catch {
    codes.push('LEGACY_PRICE_OUTSIDE_BOUND')
  }
  return codes
}

// Per-leg verification of one legacy source. The same function verifies the source
// legs and an amended leg set, so an amendment can never skip the pairing, the
// market, the lot or the parent fill rules.
export const verifyLegacyLegs = (input: LegacyLegVerificationInput): Map<string, string[]> => {
  const { source, legs, sources, now, accountId, roleId, holdingId, roleScoped, role, holding, slice, evidence } = input
  const codes = new Map<string, string[]>()
  const add = (sourceLegId: string, code: string): void => {
    const list = codes.get(sourceLegId) ?? []
    if (!list.includes(code)) list.push(code)
    codes.set(sourceLegId, list)
  }
  const ledger = input.pairing
  for (const leg of legs) {
    const local = verifyLegShape(leg)
    if (leg.holdingId !== holdingId) local.push('LEGACY_LEG_HOLDING_MISMATCH')
    if (holding && leg.instrumentId !== holding.assetId) local.push('LEGACY_INSTRUMENT_HOLDING_MISMATCH')
    if (evidence) {
      local.push(...verifyInstrument(leg, evidence, sources, now))
      local.push(...verifyMarket(leg, evidence, sources, now))
    } else {
      local.push('LEGACY_MARKET_INPUT_INSUFFICIENT')
    }
    if (leg.direction === 'sell') {
      if (roleScoped) {
        if (!role?.managedSliceId) local.push('LEGACY_SELL_SLICE_REQUIRED')
        else if (leg.allocationSliceId !== null && leg.allocationSliceId !== role.managedSliceId) local.push('LEGACY_SLICE_MISMATCH')
        if (role?.managedSliceId && slice && units(leg.quantity) > units(slice.allocatedQuantity)) {
          local.push('LEGACY_SLICE_QUANTITY_INSUFFICIENT')
        }
      } else {
        // Without a role scope the leg may only reuse the allocation slice of the
        // already qualified instance of the same account.
        if (!leg.allocationSliceId) local.push('LEGACY_SELL_SLICE_REQUIRED')
        else if (slice && leg.allocationSliceId !== slice.sliceId) local.push('LEGACY_SLICE_MISMATCH')
        else if (slice && units(leg.quantity) > units(slice.allocatedQuantity)) {
          local.push('LEGACY_SLICE_QUANTITY_INSUFFICIENT')
        }
      }
      if (holding) {
        if (holding.sellableQuantity === null || units(leg.quantity) > units(holding.sellableQuantity)) {
          local.push('LEGACY_SELLABLE_QUANTITY_INSUFFICIENT')
        }
      }
      if (role && units(leg.quantity) > units(role.quantity)) local.push('LEGACY_ROLE_QUANTITY_INSUFFICIENT')
      // A sell leg that claims a profit pairing needs a real lot with cost, fee and a
      // target profit. A sell leg without a lot is a risk exit and never claims profit.
      if (leg.lotRef !== null) {
        const lotFact = ledger ? ledger.lotByRef.get(leg.lotRef) : undefined
        const own = source.lots.get(leg.lotRef)
        const lot = lotFact ?? (own ? { holdingId: own.holdingId, quantity: own.quantity, costAmount: own.costAmount,
          feeAmount: own.feeAmount, requiredProfitAmount: own.requiredProfitAmount } : undefined)
        if (!lot) local.push('LEGACY_LOT_EVIDENCE_REQUIRED')
        else {
          if (lot.holdingId !== leg.holdingId) local.push('LEGACY_LOT_HOLDING_MISMATCH')
          if (units(lot.quantity) < units(leg.quantity)) local.push('LEGACY_LOT_QUANTITY_INSUFFICIENT')
          if (decimalPlaces(lot.costAmount) > 2 || decimalPlaces(lot.feeAmount) > 2) local.push('LEGACY_LOT_COST_OR_PROFIT_REQUIRED')
          else {
            try {
              if (money(lot.costAmount) <= 0n || money(lot.feeAmount) < 0n || money(lot.requiredProfitAmount) <= 0n) {
                local.push('LEGACY_LOT_COST_OR_PROFIT_REQUIRED')
              }
            } catch {
              local.push('LEGACY_LOT_COST_OR_PROFIT_REQUIRED')
            }
          }
          // The owner-fixed allocation of this source leg. The platform verifies it and
          // never computes a share of the lot itself.
          const allocation = ledger ? ledger.allocations.get(allocationKey(source,leg.sourceLegId))
            : source.exitAllocations?.get(leg.sourceLegId)
          local.push(...verifyExitAllocation({ allocation, leg, lot, verifiedArtifacts: sources.verifiedArtifacts }))
          const group = ledger && lotFact ? ledger.lotGroups.get(lotFact.key) : undefined
          if (group?.exceeded) local.push('LEGACY_LOT_ALLOCATION_GROUP_EXCEEDS_LOT')
          if (group?.mismatched) local.push('LEGACY_LOT_ALLOCATION_GROUP_MISMATCH')
        }
      }
    } else {
      // A buy inside a legacy swing plan is a re-purchase of an already sold quantity.
      // Without a confirmed parent sell fill it cannot become a buy leg.
      if (leg.parentOrderId === null) local.push('LEGACY_PARENT_FILL_EVIDENCE_REQUIRED')
      else {
        const parent = ledger ? ledger.parentFillByOrderId.get(leg.parentOrderId) : undefined
        const own = source.parentFills.get(leg.parentOrderId)
        const fill = parent ?? own
        if (!fill) local.push('LEGACY_PARENT_FILL_EVIDENCE_REQUIRED')
        else if (fill.accountId !== accountId || fill.roleId !== roleId
          || fill.instrumentId !== leg.instrumentId || fill.direction !== 'sell') {
          local.push('LEGACY_PARENT_FILL_IDENTITY_MISMATCH')
        }
      }
      if (role && role.budgetStrategyKey === null) local.push('LEGACY_BUDGET_ATTRIBUTION_MISSING')
    }
    for (const code of local) add(leg.sourceLegId, code)
  }
  return codes
}

// The owner-fixed allocation of one source leg. The numbers come from the source owner;
// the platform only proves that they exist, that they belong to the lot and that the
// net proceeds of the leg reach the fixed target.
export const verifyExitAllocation = (options: {
  allocation: LegacyExitAllocation | undefined
  leg: LegacyLeg
  lot: { holdingId: string; quantity: string; costAmount: string; feeAmount: string; requiredProfitAmount: string }
  verifiedArtifacts: ReadonlyMap<string, string>
}): string[] => {
  const codes: string[] = []
  const allocation = options.allocation
  if (!allocation) return ['LEGACY_LOT_ALLOCATION_REQUIRED']
  if(!legacyExitAllocationSchema.safeParse(allocation).success)return ['LEGACY_LOT_ALLOCATION_INVALID']
  if (options.verifiedArtifacts.get(allocation.sourceRef) !== allocation.sourceSha256) {
    codes.push('LEGACY_LOT_ALLOCATION_SOURCE_NOT_VERIFIED')
  }
  const quantity = legacyQuantity(allocation.quantity)
  const cost = legacyMoney(allocation.costAmount)
  const buyFee = legacyMoney(allocation.buyFeeAmount)
  const profit = legacyMoney(allocation.requiredProfitAmount)
  if (quantity === null || cost === null || buyFee === null || profit === null || profit === 0n) {
    codes.push('LEGACY_LOT_ALLOCATION_INVALID')
  }
  if (allocation.lotRef !== options.leg.lotRef) codes.push('LEGACY_LOT_ALLOCATION_IDENTITY_MISMATCH')
  if (quantity !== null) {
    const legQuantity = legacyQuantity(options.leg.quantity)
    if (legQuantity === null || legQuantity !== quantity) codes.push('LEGACY_LOT_ALLOCATION_QUANTITY_MISMATCH')
  }
  const lotCost = legacyMoney(options.lot.costAmount)
  const lotFee = legacyMoney(options.lot.feeAmount)
  const lotProfit = legacyMoney(options.lot.requiredProfitAmount)
  if (cost !== null && lotCost !== null && cost > lotCost) codes.push('LEGACY_LOT_ALLOCATION_EXCEEDS_LOT')
  if (buyFee !== null && lotFee !== null && buyFee > lotFee) codes.push('LEGACY_LOT_ALLOCATION_EXCEEDS_LOT')
  if (profit !== null && lotProfit !== null && profit > lotProfit) codes.push('LEGACY_LOT_ALLOCATION_EXCEEDS_LOT')
  if (cost !== null && buyFee !== null && profit !== null) {
    try {
      const net = money(options.leg.amount) - money(options.leg.fee) - cost - buyFee
      if (net < profit) codes.push('LEGACY_PROFIT_TARGET_NOT_MET')
    } catch {
      codes.push('LEGACY_AMOUNT_OR_PRECISION_INVALID')
    }
  }
  return codes
}

export type LegacyOverlayEligibility = {
  evidence: PlanningEvidence | null
  // The source itself is not current: its qualification or its overlay capability is
  // not valid any more.
  sourceBlockers: string[]
  // The account or the instance is not in the state the source needs.
  stateBlockers: string[]
  blockers: string[]
}

// The one eligibility predicate of the legacy overlay. The preview of a plan and the
// confirmation of that plan use this same predicate, so a preview can never claim that
// a plan is confirmable when the confirmation would refuse it. The reasons stay
// distinguishable: a source that is not current is not the same as an account whose
// current state does not satisfy the source.
export const evaluateLegacyOverlay = (options: {
  context: AccountContext
  sources: PlanningSources
  now: Date
  instance: StrategyInstance | null
  ruleSha256: string
}): LegacyOverlayEligibility => {
  const sourceBlockers: string[] = []
  const stateBlockers: string[] = []
  const add = (list: string[], code: string): void => { if (!list.includes(code)) list.push(code) }
  const instance = options.instance
  if (!instance || instance.retired) {
    return { evidence: null, sourceBlockers, stateBlockers, blockers: [...sourceBlockers, ...stateBlockers] }
  }
  const view = instanceView(options.context, instance)
  const parsed = planningEvidenceSchema.safeParse(options.sources.evidence.get(planningEvidenceKey(view)))
  if (!parsed.success) {
    add(sourceBlockers, 'CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED')
    return { evidence: null, sourceBlockers, stateBlockers, blockers: [...sourceBlockers, ...stateBlockers] }
  }
  const evidence = parsed.data
  const evaluation = evaluatePlanning(view, options.sources, options.now)
  if (!evaluation.evidence) add(sourceBlockers, 'CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED')
  for (const code of evaluation.blockers) {
    if (code === 'QUALIFICATION_REQUIRED') add(sourceBlockers, 'LEGACY_OVERLAY_NOT_CURRENT')
    else add(stateBlockers, code)
  }
  const qualification = options.sources.qualifications.get(evidence.qualificationId)
  if (!qualification) add(sourceBlockers, 'LEGACY_OVERLAY_NOT_CURRENT')
  else if (!qualification.allowedCapabilities.includes(`legacy_volatility_overlay:${options.ruleSha256}`)) {
    add(sourceBlockers, 'OVERLAY_QUALIFICATION_REQUIRED')
  }
  return { evidence, sourceBlockers, stateBlockers, blockers: [...sourceBlockers, ...stateBlockers] }
}

export function normalizeLegacyPlan(options: LegacyNormalizationOptions): LegacyPlanNormalization {
  const { ref, sha256, source, context, sources, now } = options
  if (!source) {
    return {
      status: 'blocked_external',
      sourceIdentity: null,
      legs: [],
      blockers: ['LEGACY_SOURCE_NOT_HANDED_OVER'],
      coreDirective: 'pending',
    }
  }

  const globalBlockers: string[] = []
  const addGlobal = (code: string): void => { if (!globalBlockers.includes(code)) globalBlockers.push(code) }

  // --- identity of the handed-over source -------------------------------------------
  let payload: ReturnType<typeof legacyManualPlanSchema.parse> | null = null
  if (sha256 !== source.payloadHash) addGlobal('LEGACY_PAYLOAD_HASH_MISMATCH')
  const parsed = legacyManualPlanSchema.safeParse(source.payload)
  if (!parsed.success) {
    addGlobal('LEGACY_PAYLOAD_SCHEMA_INVALID')
  } else {
    payload = parsed.data
    if (hash(payload) !== source.payloadHash) addGlobal('LEGACY_PAYLOAD_HASH_MISMATCH')
  }

  const snapshot = context.snapshot
  const accountId = snapshot?.accountId ?? null
  const principalId = snapshot?.principalId ?? null

  if (!payload || !snapshot || !accountId || !principalId) {
    if (!snapshot) addGlobal('ACCOUNT_INPUT_REQUIRED')
    return {
      status: 'insufficient',
      sourceIdentity: null,
      legs: [],
      blockers: [...globalBlockers],
      coreDirective: payload?.coreDirective ?? 'pending',
    }
  }

  // --- owner, scope, snapshot, role version, time, rule -------------------------------
  if (typeof source.ownerRef !== 'string' || source.ownerRef.trim().length === 0) addGlobal('LEGACY_OWNER_REF_REQUIRED')
  if (!source.allowedAccounts.includes(accountId)) addGlobal('LEGACY_ACCOUNT_NOT_ALLOWED')
  if (payload.accountId !== accountId) addGlobal('LEGACY_ACCOUNT_MISMATCH')
  if (!source.allowedInstances.includes(payload.instanceId)) addGlobal('LEGACY_INSTANCE_NOT_ALLOWED')
  if (source.sourceSnapshotHash !== payload.sourceSnapshotHash) addGlobal('LEGACY_SOURCE_IDENTITY_MISMATCH')
  if (payload.sourceSnapshotHash !== hash(snapshot)) addGlobal('LEGACY_SNAPSHOT_MISMATCH')
  if (source.roleVersion !== (context.roleVersion ?? 0)) addGlobal('LEGACY_ROLE_VERSION_MISMATCH')
  if (source.asOf !== payload.asOf || source.expiresAt !== payload.expiresAt) addGlobal('LEGACY_SOURCE_IDENTITY_MISMATCH')
  if (source.ruleRef !== payload.ruleRef || source.ruleSha256 !== payload.ruleSha256) addGlobal('LEGACY_SOURCE_IDENTITY_MISMATCH')
  if (Date.parse(payload.asOf) > now.getTime()) addGlobal('LEGACY_PLAN_NOT_YET_ACTIVE')
  if (Date.parse(payload.expiresAt) <= now.getTime()) addGlobal('LEGACY_PLAN_EXPIRED')
  if (sources.verifiedArtifacts.get(payload.ruleRef) !== payload.ruleSha256) addGlobal('LEGACY_RULE_SOURCE_NOT_VERIFIED')
  if (payload.legs.some(leg => !source.instrumentIds.includes(leg.instrumentId))) addGlobal('LEGACY_INSTRUMENT_OUT_OF_SCOPE')

  // --- instance and role identity ----------------------------------------------------
  const instances = listInstances(context, principalId, accountId)
  const instance = instances.find(row => row.instanceId === payload.instanceId)
  if (!instance) addGlobal('LEGACY_INSTANCE_NOT_FOUND')
  else if (instance.retired) addGlobal('LEGACY_INSTANCE_RETIRED')
  if (instance && !(approvedStrategyKeys as readonly string[]).includes(instance.strategyKey)) addGlobal('LEGACY_STRATEGY_NOT_APPROVED')

  const roleRows = context.roleAllocationSet?.input.rows ?? []
  const roleScoped = snapshot.accountGroup === 'tonghuashun'
  if (roleScoped && roleRows.length === 0) addGlobal('LEGACY_ROLE_SET_REQUIRED')
  const role = roleScoped ? (roleRows.find(row => row.roleId === payload.roleId) ?? null) : null
  if (roleScoped) {
    if (!role) addGlobal('LEGACY_ROLE_NOT_FOUND')
    else {
      if (role.role === null) addGlobal('LEGACY_ROLE_NOT_ASSIGNED')
      else if (role.role !== 'swing') addGlobal('LEGACY_ROLE_NOT_SWING')
      if (role.holdingId !== payload.holdingId) addGlobal('LEGACY_ROLE_HOLDING_MISMATCH')
      if (role.managementState === 'paused') addGlobal('LEGACY_ROLE_PAUSED')
    }
  }

  const holding = snapshot.holdings.find(row => row.holdingId === payload.holdingId) ?? null
  if (!holding) addGlobal('LEGACY_HOLDING_NOT_FOUND')
  else if (role && role.expectedHoldingVersion !== holding.version) addGlobal('LEGACY_HOLDING_VERSION_MISMATCH')

  const planSliceId = roleScoped
    ? (role?.managedSliceId ?? null)
    : (payload.legs.find(leg => leg.direction === 'sell')?.allocationSliceId
      ?? payload.legs[0]?.allocationSliceId ?? null)
  const slice = planSliceId
    ? (context.managedSlices ?? []).find(row => row.sliceId === planSliceId) ?? null
    : null
  if (planSliceId && !slice) addGlobal('LEGACY_SLICE_UNKNOWN')

  // --- the qualification chain of the same instance, including the overlay capability -
  // The preview and the confirmation share this one predicate, so a preview can never
  // promise a confirmation that the same predicate would refuse.
  let evidence: PlanningEvidence | null = null
  if (instance && !instance.retired) {
    const overlay = evaluateLegacyOverlay({ context, sources, now, instance, ruleSha256: payload.ruleSha256 })
    evidence = overlay.evidence
    for (const code of overlay.blockers) addGlobal(code)
  }

  // --- per-leg verification ------------------------------------------------------------
  const legCodes = verifyLegacyLegs({
    source, legs: payload.legs, context, sources, now, accountId,
    roleId: payload.roleId, holdingId: payload.holdingId, roleScoped, role, holding, slice, evidence,
    ...(options.pairing ? { pairing: options.pairing } : {}),
  })
  const projected: CoordinatedLeg[] = payload.legs.map(leg => {
    const standard: AdviceLeg = {
      id: leg.id,
      instrumentId: leg.instrumentId,
      holdingId: leg.holdingId,
      allocationSliceId: leg.direction === 'sell' && roleScoped
        ? (role?.managedSliceId ?? leg.allocationSliceId) : leg.allocationSliceId,
      direction: leg.direction,
      quantity: leg.quantity,
      price: leg.price,
      fee: leg.fee,
      amount: leg.amount,
      sourceRef: leg.sourceRef,
    }
    return {
      leg: standard,
      roleId: roleScoped ? payload.roleId : null,
      instanceId: payload.instanceId,
      sourceKind: 'swing',
      sourceLegId: leg.sourceLegId,
      parentOrderId: leg.parentOrderId,
      lotRef: leg.lotRef,
      sourceRef: payload.sourceRef,
      sourceSha256: payload.sourceSha256,
    }
  })

  const blockers = [
    ...globalBlockers,
    ...[...legCodes.entries()].map(([sourceLegId, codes]) => legacyLegBlocker(sourceLegId, codes.join('+'))),
  ]
  const identityMatches = !globalBlockers.includes('LEGACY_PAYLOAD_HASH_MISMATCH')
    && !globalBlockers.includes('LEGACY_PAYLOAD_SCHEMA_INVALID')
  return {
    status: blockers.length ? 'insufficient' : 'ready',
    sourceIdentity: identityMatches ? { ref, sha256 } : null,
    legs: projected,
    blockers,
    coreDirective: payload.coreDirective,
  }
}
