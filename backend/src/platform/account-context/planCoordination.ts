import { hash, units, type Policy } from './contracts.js'
import {
  type AccountReservation,
  type CoordinatedLeg,
  type CoordinatedPlanPreview,
  type CoordinationResult,
  type LegacyManualPlanSource,
} from './coreSwingContracts.js'
import {
  evaluatePlanning,
  planningEvidenceKey,
  planningIdentity,
  projectQualifiedAdvice,
  type PlanningEvidence,
  type PlanningSources,
} from './industryEtfAdapter.js'
import { instanceInputHash, instanceView, listInstances } from './instances.js'
import { projectAccountRisk } from './accountRisk.js'
import { projectRoleAllocation } from './roleAllocation.js'
import { projectStrategyBudgets, sharedCash } from './transition.js'
import {
  LEGACY_LEG_BLOCK_PREFIX,
  buildLegacyPairingLedger,
  legacyLegBlockerCodes,
  legacyPlanFacts,
  legacyReservationPairingUsage,
  normalizeLegacyPlan,
  verifyLegacyLegs,
  type LegacyLeg,
  type LegacyPairingLedger,
} from './volatilityAdapter.js'
import type { AccountContext } from './repository.js'

// Unified arbitration of a manual plan. This module is pure: it produces a decision and
// never writes an account, a reservation, a draft or an order. The application owner
// persists the parent plan and the child reservations inside one account transaction.

export type CoordinationRun = {
  id: string
  instanceId?: string
  status: string
  contextHash: string
  planningIdentity: string | null
  expiresAt: string | null
  advice: ReturnType<typeof projectQualifiedAdvice> | null
  boundPolicy?: Policy
  strategyKey?: string
  blockers?: readonly string[]
  completedAt?: string | null
  sourceSnapshotId?: string | null
  sourceSnapshotHash?: string | null
  sourceSliceHash?: string | null
  sourceSnapshotVersion?: number
  sourceSliceVersion?: number
}

export type CoordinationInput = {
  context: AccountContext
  principalId: string
  accountId: string
  request: CoordinatedPlanPreview
  runs: readonly CoordinationRun[]
  sources: PlanningSources
  legacySources: ReadonlyMap<string, LegacyManualPlanSource>
  reservations: readonly AccountReservation[]
  confirmedExecutions?: readonly {brokerExecutionId:string;eventType:string;instrumentId:string;direction:string;
    quantity:string|null;reservationId:string|null;legId:string|null}[]
  budgetAccounts: Array<{ accountId: string; context: AccountContext; reservations: AccountReservation[] }>
  now: Date
  amendedLegs?: CoordinatedLeg[]
}

type Candidate = {
  leg: CoordinatedLeg
  kind: 'core' | 'swing'
  runId: string | null
  roleId: string | null
  instanceId: string
  planRef: string | null
  sourceBlockers: string[]
  legacySource: LegacyManualPlanSource | null
}

const money = (value: string): bigint => units(value, 2)

// The identity of a coordinated leg. Only the economic values of a leg may change; its
// source, its role, its instance, its formal slice, its instrument, its direction and
// its own id are part of the identity and may never be exchanged.
const identityKey = (leg: CoordinatedLeg): string => JSON.stringify([
  leg.sourceKind, leg.sourceLegId, leg.roleId, leg.instanceId, leg.sourceRef, leg.sourceSha256,
  leg.parentOrderId, leg.lotRef, leg.leg.id, leg.leg.instrumentId, leg.leg.holdingId,
  leg.leg.allocationSliceId, leg.leg.direction, leg.leg.sourceRef,
])

const expectedCents = (quantity: string, price: string, direction: 'buy' | 'sell'): bigint =>
  (units(quantity) * units(price) + (direction === 'buy' ? 99999999999999n : 0n)) / 100000000000000n

const legAmountCodes = (leg: CoordinatedLeg): string[] => {
  const codes: string[] = []
  try {
    if (units(leg.leg.price) <= 0n) codes.push('LEG_PRICE_INVALID')
    if (units(leg.leg.quantity) <= 0n) codes.push('LEG_QUANTITY_INVALID')
    if (money(leg.leg.amount) !== expectedCents(leg.leg.quantity, leg.leg.price, leg.leg.direction)) {
      codes.push('LEG_AMOUNT_MISMATCH')
    }
    if (money(leg.leg.fee) < 0n) codes.push('LEG_FEE_INVALID')
  } catch {
    codes.push('LEG_AMOUNT_OR_PRECISION_INVALID')
  }
  return codes
}

// The canonical internal budget key of a confirmed role budget key.
const internalStrategyKey = (key: string): string => {
  switch (key) {
    case 'permanent_portfolio': return 'permanent_portfolio'
    case 'qqq_us_index_research': return 'qqq'
    case 'industry_etf_rotation_cn': return 'industry_etf_rotation_cn'
    case 'dividend_low_vol_cn': return 'dividend_low_vol'
    case 'equity_leader_policy_cycle_cn': return 'a_share_leader_grid'
    default: return key
  }
}

const executionBoundary = Object.freeze({
  formalTradingUnlocked: false,
  autoTradeUnlocked: false,
  canCreateOrder: false,
  orderCreateAllowed: false,
})

export function coordinateManualPlan(options: CoordinationInput): CoordinationResult {
  const {
    context, principalId, accountId, request, runs, sources, legacySources,
    reservations, budgetAccounts, now, amendedLegs,
  } = options

  const blockers: string[] = []
  const conflicts: CoordinationResult['conflicts'] = []
  const blockedLegs: CoordinationResult['blockedLegs'] = []
  const sourceIdentities: Array<{ ref: string; sha256: string }> = []
  const candidates: Candidate[] = []
  const add = (code: string): void => { if (code && !blockers.includes(code)) blockers.push(code) }
  const addIdentity = (ref: string, sha256: string): void => {
    if (!sourceIdentities.some(row => row.ref === ref)) sourceIdentities.push({ ref, sha256 })
  }

  const snapshot = context.snapshot
  if (!snapshot) {
    add('ACCOUNT_INPUT_REQUIRED')
    return {
      status: 'insufficient', roleVersion: context.roleVersion ?? 0, sourceIdentities, legs: [],
      blockedLegs, conflicts, blockers, executionBoundary,
    }
  }
  if (request.expectedRoleVersion !== (context.roleVersion ?? 0)) add('ROLE_VERSION_CONFLICT')

  const roleProjection = projectRoleAllocation(context)
  const roleRows = roleProjection.rows
  const roleById = new Map(roleRows.map(row => [row.roleId, row]))
  const isTonghuashun = snapshot.accountGroup === 'tonghuashun'
  if (isTonghuashun && !context.roleAllocationSet) add('ROLE_SET_REQUIRED')

  // ------------------------------------------------------------------ core candidates
  const evidenceByRun = new Map<string, PlanningEvidence>()
  const viewByRun = new Map<string, AccountContext>()
  const instanceById = new Map(listInstances(context, principalId, accountId).map(row => [row.instanceId, row]))

  for (const ref of request.runRefs) {
    const run = runs.find(row => row.id === ref.runId && row.instanceId === ref.instanceId)
    if (!run) { add('RUN_NOT_FOUND'); continue }
    const instance = instanceById.get(ref.instanceId)
    if (!instance) { add('RUN_INSTANCE_NOT_FOUND'); continue }
    if (instance.retired) { add('RUN_INSTANCE_RETIRED'); continue }
    const view = instanceView(context, instance)
    if (run.status !== 'succeeded') { add('RUN_NOT_SUCCEEDED'); continue }
    if (!run.advice) { add('RUN_ADVICE_MISSING'); continue }
    if (!run.expiresAt || Date.parse(run.expiresAt) <= now.getTime()) { add('RUN_EXPIRED'); continue }
    if (run.contextHash !== instanceInputHash(view)) { add('RUN_CONTEXT_MISMATCH'); continue }
    const evaluation = evaluatePlanning(view, sources, now)
    if (!evaluation.evidence) {
      add('RUN_NOT_QUALIFIED')
      add('CURRENT_MARKET_AND_EXECUTION_INPUTS_REQUIRED')
      continue
    }
    if (evaluation.blockers.length) {
      add('RUN_NOT_QUALIFIED')
      for (const code of evaluation.blockers) add(code)
      continue
    }
    if (run.planningIdentity !== planningIdentity(evaluation.evidence, sources)) { add('PLANNING_INPUT_CHANGED'); continue }
    let projected: ReturnType<typeof projectQualifiedAdvice>
    try {
      projected = projectQualifiedAdvice(view, evaluation.evidence)
    } catch {
      add('RUN_ADVICE_TAMPERED')
      continue
    }
    if (hash(run.advice) !== hash(projected)) { add('RUN_ADVICE_TAMPERED'); continue }
    evidenceByRun.set(run.id, evaluation.evidence)
    viewByRun.set(run.id, view)
    if (run.planningIdentity) addIdentity(`run:${run.id}`, run.planningIdentity)
    for (const leg of projected.legs) {
      const wrapper = {
        leg, roleId: null as string | null, instanceId: ref.instanceId, sourceKind: 'core' as const,
        sourceLegId: leg.id, parentOrderId: null, lotRef: null,
        sourceRef: leg.sourceRef, sourceSha256: evaluation.evidence.sourceSha256,
      }
      const sourceBlockers: string[] = []
      let roleId: string | null = null
      if (isTonghuashun) {
        const coreRows = leg.holdingId === null
          ? [] : roleRows.filter(row => row.holdingId === leg.holdingId && row.role === 'core')
        if (coreRows.length === 0) sourceBlockers.push('CORE_HOLDING_ROLE_UNCONFIRMED')
        else if (coreRows.length > 1) sourceBlockers.push('CORE_ROLE_AMBIGUOUS')
        else {
          roleId = coreRows[0].roleId
          wrapper.roleId = roleId
          if (leg.direction === 'sell') {
            if (!coreRows[0].managedSliceId) sourceBlockers.push('CORE_SELL_SLICE_REQUIRED')
            else if (leg.allocationSliceId !== coreRows[0].managedSliceId) sourceBlockers.push('CORE_SLICE_MISMATCH')
          }
        }
      }
      candidates.push({
        leg: wrapper, kind: 'core', runId: run.id, roleId, instanceId: ref.instanceId,
        planRef: null, sourceBlockers, legacySource: null,
      })
    }
  }

  // --------------------------------------------------------------- legacy swing plans
  // The fixed parent fills and the fixed cost lots are facts of the account, not of one
  // source. They are counted once, across every source and across every reservation
  // that already exists.
  const pairing: LegacyPairingLedger = buildLegacyPairingLedger({
    sources: legacySources, accountId, verifiedArtifacts: sources.verifiedArtifacts,
  })
  // A source that contradicts itself or another source is refused. A source that this
  // plan does not use never blocks an ordinary plan.
  const requestedRefs = new Set(request.legacyPlanRefs.map(ref => ref.ref))
  for (const conflict of pairing.conflicts) {
    if (conflict.sources.some(ref => requestedRefs.has(ref))) add(conflict.code)
  }
  for(const fact of pairing.parentFills.values()){
    if(!fact.sources.some(ref=>requestedRefs.has(ref)))continue
    for(const execution of options.confirmedExecutions??[]){
      if(execution.eventType!=='fill'||!fact.orderIds.includes(execution.brokerExecutionId))continue
      const original=reservations.find(row=>row.id===execution.reservationId)
        ?.legSources?.find(row=>row.legId===execution.legId)
      let matches=false
      try{matches=execution.quantity!==null&&units(execution.quantity)===units(fact.quantity)}catch{}
      if(!matches||execution.direction!=='sell'||execution.instrumentId!==fact.instrumentId
        ||(original?.roleId!==undefined&&original.roleId!==null&&original.roleId!==fact.roleId))
        add('LEGACY_PARENT_FILL_ACCOUNT_FACT_MISMATCH')
    }
  }
  const legacyGlobal = new Map<string, string[]>()
  const legacyIdentity = new Map<string, string>()
  let externalBlocked = false
  for (const ref of request.legacyPlanRefs) {
    const source = legacySources.get(ref.ref)
    const normalized = normalizeLegacyPlan({
      ref: ref.ref, sha256: ref.sha256, source, context, sources, now, pairing,
    })
    if (normalized.status === 'blocked_external') {
      externalBlocked = true
      add('LEGACY_SOURCE_NOT_HANDED_OVER')
      continue
    }
    if (normalized.sourceIdentity) addIdentity(ref.ref, normalized.sourceIdentity.sha256)
    else add('LEGACY_SOURCE_IDENTITY_UNVERIFIED')
    const globalCodes = normalized.blockers.filter(code => !code.startsWith(LEGACY_LEG_BLOCK_PREFIX))
    legacyGlobal.set(ref.ref, globalCodes)
    for (const code of globalCodes) add(code)
    for (const leg of normalized.legs) {
      const key = identityKey(leg)
      const content = hash(leg.leg)
      const previous = legacyIdentity.get(key)
      if (previous !== undefined) {
        // The same source with the same content is one leg; the same source with a
        // different content is a conflict and never a silent second leg.
        if (previous !== content) {
          add('LEGACY_SOURCE_CONTENT_CONFLICT')
          blockedLegs.push({ candidate: leg, blockers: ['LEGACY_SOURCE_CONTENT_CONFLICT'] })
        }
        continue
      }
      legacyIdentity.set(key, content)
      candidates.push({
        leg, kind: 'swing', runId: null, roleId: leg.roleId, instanceId: leg.instanceId,
        planRef: ref.ref,
        // A source level blocker (identity, scope, rule, qualification) blocks every
        // leg of that source, not only the leg that first failed.
        sourceBlockers: [...globalCodes, ...legacyLegBlockerCodes(normalized.blockers, leg.sourceLegId)],
        legacySource: source ?? null,
      })
    }
  }

  // --------------------------------------------------------------- amended leg set
  const candidateByKey = new Map(candidates.map(candidate => [identityKey(candidate.leg), candidate]))
  let finalLegs: CoordinatedLeg[] = candidates.map(candidate => candidate.leg)
  const finalBlockers = new Map<string, string[]>()
  for (const candidate of candidates) {
    if (candidate.sourceBlockers.length) finalBlockers.set(identityKey(candidate.leg), [...candidate.sourceBlockers])
  }
  if (amendedLegs !== undefined) {
    const seen = new Set<string>()
    const amended: CoordinatedLeg[] = []
    for (const leg of amendedLegs) {
      const key = identityKey(leg)
      const candidate = candidateByKey.get(key)
      if (!candidate) { add('MODIFICATION_IDENTITY_VIOLATION'); continue }
      seen.add(key)
      amended.push(leg)
    }
    finalLegs = amended
    finalBlockers.clear()
    // A deleted leg may resolve a conflict, but it never removes a source or
    // qualification blocker that was already recorded.
    for (const leg of finalLegs) {
      const candidate = candidateByKey.get(identityKey(leg))
      if (!candidate) continue
      if (candidate.kind === 'swing') {
        const hard = legacyGlobal.get(candidate.planRef ?? '') ?? []
        if (hard.length) finalBlockers.set(identityKey(leg), [...hard])
        continue
      }
      // The core sell leg keeps the formal slice of its core role. The slice is part
      // of the identity, so the binding is checked again instead of being dropped.
      const hard = candidate.sourceBlockers.filter(code => code !== 'CORE_SLICE_MISMATCH')
      if (leg.leg.direction === 'sell' && isTonghuashun && leg.roleId) {
        const role = roleById.get(leg.roleId)
        if (!role?.managedSliceId) hard.push('CORE_SELL_SLICE_REQUIRED')
        else if (leg.leg.allocationSliceId !== role.managedSliceId) hard.push('CORE_SLICE_MISMATCH')
      }
      if (hard.length) finalBlockers.set(identityKey(leg), [...new Set(hard)])
    }
    // Retained legacy legs are re-verified against the same source rules.
    const amendedLegacy = new Map<LegacyManualPlanSource, Array<{ legacyLeg: LegacyLeg; key: string }>>()
    for (const leg of finalLegs) {
      const key = identityKey(leg)
      const candidate = candidateByKey.get(key)
      if (!candidate || candidate.kind !== 'swing' || !candidate.legacySource) continue
      const list = amendedLegacy.get(candidate.legacySource) ?? []
      list.push({
        legacyLeg: {
          ...leg.leg,
          sourceLegId: leg.sourceLegId,
          parentOrderId: leg.parentOrderId,
          lotRef: leg.lotRef,
        } as LegacyLeg,
        key,
      })
      amendedLegacy.set(candidate.legacySource, list)
    }
    for (const [source, entries] of amendedLegacy) {
      const facts = legacyPlanFacts({ source, context, sources, now })
      if (!facts) { add('LEGACY_SOURCE_NOT_HANDED_OVER'); continue }
      const codes = verifyLegacyLegs({
        source, legs: entries.map(entry => entry.legacyLeg), context, sources, now,
        accountId: facts.accountId, roleId: facts.roleId, holdingId: facts.holdingId,
        roleScoped: facts.roleScoped, role: facts.role, holding: facts.holding,
        slice: facts.slice, evidence: facts.evidence, pairing,
      })
      for (const entry of entries) {
        const list = codes.get(entry.legacyLeg.sourceLegId) ?? []
        if (!list.length) continue
        finalBlockers.set(entry.key, [...(finalBlockers.get(entry.key) ?? []), ...list])
      }
    }
    // Core economics may only change through the original decidePlan recalculation.
    const modifiedByRun = new Map<string, CoordinatedLeg[]>()
    for (const leg of finalLegs) {
      const candidate = candidateByKey.get(identityKey(leg))
      if (!candidate || candidate.kind !== 'core' || !candidate.runId) continue
      const original = candidate.leg.leg
      const changed = original.quantity !== leg.leg.quantity || original.price !== leg.leg.price
        || original.fee !== leg.leg.fee || original.amount !== leg.leg.amount
      if (!changed) continue
      const list = modifiedByRun.get(candidate.runId) ?? []
      list.push(leg)
      modifiedByRun.set(candidate.runId, list)
    }
    for (const [runId, legs] of modifiedByRun) {
      if (!sources.recalculateModified) { add('MODIFICATION_RECALCULATION_REQUIRED'); continue }
      const view = viewByRun.get(runId)
      const evidence = evidenceByRun.get(runId)
      if (!view || !evidence) { add('MODIFICATION_RECALCULATION_REQUIRED'); continue }
      const engineLegs = legs.map(leg => leg.leg)
      let amendedEvidence: PlanningEvidence
      try {
        amendedEvidence = sources.recalculateModified(view, structuredClone(evidence), engineLegs)
      } catch {
        add('MODIFIED_CONTENT_MISMATCH')
        continue
      }
      if (hash(amendedEvidence.engineOutput.legs) !== hash(engineLegs)) { add('MODIFIED_CONTENT_MISMATCH'); continue }
      const amendedSources: PlanningSources = {
        ...sources,
        evidence: new Map(sources.evidence).set(planningEvidenceKey(view), amendedEvidence),
      }
      if (evaluatePlanning(view, amendedSources, now).blockers.length) { add('MODIFIED_PLAN_INVALID'); continue }
      evidenceByRun.set(runId, amendedEvidence)
    }
    for (const leg of finalLegs) {
      const codes = legAmountCodes(leg)
      if (!codes.length) continue
      const key = identityKey(leg)
      finalBlockers.set(key, [...(finalBlockers.get(key) ?? []), ...codes])
    }
  }

  // ------------------------------------------------------------------ sellable limits
  const sliceById = new Map((context.managedSlices ?? []).map(slice => [slice.sliceId, slice]))
  const roleSell = new Map<string, bigint>()
  const sliceSell = new Map<string, bigint>()
  const holdingSell = new Map<string, bigint>()
  for (const leg of finalLegs) {
    if (leg.leg.direction !== 'sell') continue
    if (leg.roleId) roleSell.set(leg.roleId, (roleSell.get(leg.roleId) ?? 0n) + units(leg.leg.quantity))
    if (leg.leg.allocationSliceId) {
      sliceSell.set(leg.leg.allocationSliceId, (sliceSell.get(leg.leg.allocationSliceId) ?? 0n) + units(leg.leg.quantity))
    }
    if (leg.leg.holdingId) {
      holdingSell.set(leg.leg.holdingId, (holdingSell.get(leg.leg.holdingId) ?? 0n) + units(leg.leg.quantity))
    }
  }

  // Outstanding obligations of live reservations count exactly once each. A legacy
  // broker order is one obligation even when two reservations mention it.
  const brokerOrderByLeg = new Map<string, string>()
  for (const row of context.cashCoverage?.rows ?? []) {
    if (row.coverageKind !== 'open_order') continue
    brokerOrderByLeg.set(`${row.reservationId}:${row.legId}`, row.brokerOrderId)
  }

  // ------------------------------------------------- cumulative pairing of the fixed facts
  // The confirmed parent fill and the confirmed cost lot are consumed by every leg of
  // this plan and by every reservation that already exists. The role and the slice
  // totals of an account never replace this check.
  const usage = legacyReservationPairingUsage({ reservations, ledger: pairing, brokerOrderByLeg })
  if(finalLegs.some(leg=>leg.sourceKind==='swing'&&(leg.parentOrderId!==null||leg.lotRef!==null)))
    for (const code of usage.blockers) add(code)
  const parentUsed = new Map(usage.parentUsed)
  const lotUsed = new Map(usage.lotUsed)
  for (const leg of finalLegs) {
    if (leg.sourceKind !== 'swing') continue
    const key = identityKey(leg)
    if (leg.leg.direction === 'buy' && leg.parentOrderId) {
      const fact = pairing.parentFillByOrderId.get(leg.parentOrderId)
      if (!fact) continue
      if (leg.roleId && fact.roleId !== leg.roleId) continue
      if (fact.instrumentId !== leg.leg.instrumentId) continue
      const used = (parentUsed.get(fact.key) ?? 0n) + units(leg.leg.quantity)
      parentUsed.set(fact.key, used)
      if (used > units(fact.quantity)) {
        finalBlockers.set(key, [...(finalBlockers.get(key) ?? []), 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'])
      }
    }
    if (leg.leg.direction === 'sell' && leg.lotRef) {
      const lot = pairing.lotByRef.get(leg.lotRef)
      if (!lot) continue
      const used = (lotUsed.get(lot.key) ?? 0n) + units(leg.leg.quantity)
      lotUsed.set(lot.key, used)
      if (used > units(lot.quantity)) {
        finalBlockers.set(key, [...(finalBlockers.get(key) ?? []), 'LEGACY_LOT_QUANTITY_INSUFFICIENT'])
      }
    }
  }

  const obligationRole = new Map<string, bigint>()
  const obligationSlice = new Map<string, bigint>()
  const obligationHolding = new Map<string, bigint>()
  const counted = new Set<string>()
  for (const reservation of reservations) {
    if (reservation.status === 'released' || reservation.status === 'settled') continue
    for (const leg of reservation.legs) {
      const key = brokerOrderByLeg.get(`${reservation.id}:${leg.id}`) ?? `${reservation.id}:${leg.id}`
      if (counted.has(key)) continue
      counted.add(key)
      if (reservation.cancelledLegs.includes(leg.id)) continue
      const filled = units(reservation.filledQuantities[leg.id] ?? '0')
      const remaining = units(leg.quantity) - filled
      if (remaining <= 0n) continue
      const source = reservation.legSources?.find(item => item.legId === leg.id)
      const roleId = source?.roleId ?? null
      const sliceId = leg.allocationSliceId ?? (roleId ? roleById.get(roleId)?.managedSliceId ?? null : null)
      // One obligation occupies every layer it belongs to, and each layer counts it once.
      if (roleId) obligationRole.set(roleId, (obligationRole.get(roleId) ?? 0n) + remaining)
      if (sliceId) obligationSlice.set(sliceId, (obligationSlice.get(sliceId) ?? 0n) + remaining)
      if (leg.holdingId) obligationHolding.set(leg.holdingId, (obligationHolding.get(leg.holdingId) ?? 0n) + remaining)
    }
  }

  const limitOf = (leg: CoordinatedLeg, kind: 'role' | 'slice' | 'holding'): string | null => {
    if (kind === 'role') {
      const role = leg.roleId ? roleById.get(leg.roleId) : undefined
      if (!role) return null
      const used = (roleSell.get(role.roleId) ?? 0n) + (obligationRole.get(role.roleId) ?? 0n)
      return used > units(role.quantity) ? 'ROLE_QUANTITY_EXCEEDED' : null
    }
    if (kind === 'slice') {
      const sliceId = leg.leg.allocationSliceId
      if (!sliceId) return null
      const slice = sliceById.get(sliceId)
      if (!slice) return 'SLICE_UNKNOWN'
      const used = (sliceSell.get(sliceId) ?? 0n) + (obligationSlice.get(sliceId) ?? 0n)
      return used > units(slice.allocatedQuantity) ? 'SLICE_QUANTITY_EXCEEDED' : null
    }
    const holdingId = leg.leg.holdingId
    if (!holdingId) return null
    const holding = snapshot.holdings.find(row => row.holdingId === holdingId)
    if (!holding) return 'HOLDING_NOT_FOUND'
    if (holding.sellableQuantity === null) return 'SELLABLE_QUANTITY_UNKNOWN'
    const used = (holdingSell.get(holdingId) ?? 0n) + (obligationHolding.get(holdingId) ?? 0n)
    return used > units(holding.sellableQuantity) ? 'SELLABLE_QUANTITY_INSUFFICIENT' : null
  }

  const accepted: CoordinatedLeg[] = []
  const legCodes = new Map<string, string[]>()
  for (const leg of finalLegs) {
    const key = identityKey(leg)
    const codes = [...(finalBlockers.get(key) ?? [])]
    if (leg.leg.direction === 'sell') {
      for (const kind of ['role', 'slice', 'holding'] as const) {
        const code = limitOf(leg, kind)
        if (code && !codes.includes(code)) codes.push(code)
      }
    }
    if (codes.length) {
      legCodes.set(key, codes)
      for (const code of codes) add(code)
      continue
    }
    accepted.push(leg)
  }

  // ------------------------------------------------------------------ core directive
  const directiveByHolding = new Map<string, 'maintain' | 'reduce' | 'exit' | 'suspend' | 'pending'>()
  const coreHoldings = new Set(roleRows.filter(row => row.role === 'core').map(row => row.holdingId))
  for (const leg of finalLegs) {
    if (leg.sourceKind !== 'core' || !leg.leg.holdingId) continue
    const holdingId = leg.leg.holdingId
    const current = directiveByHolding.get(holdingId) ?? 'pending'
    if (leg.leg.direction === 'sell') {
      const role = leg.roleId ? roleById.get(leg.roleId) : undefined
      const sold = roleSell.get(leg.roleId ?? '') ?? 0n
      const directive = role && sold >= units(role.quantity) ? 'exit' : 'reduce'
      if (current === 'pending' || current === 'maintain') directiveByHolding.set(holdingId, directive)
    } else if (current === 'pending') {
      directiveByHolding.set(holdingId, 'maintain')
    }
  }
  // A qualified run whose advice is empty means "no adjustment in this round" for the
  // core holdings of that instance, and only for such a run.
  for (const run of runs) {
    if (run.status !== 'succeeded' || !run.advice || run.advice.legs.length) continue
    if (!evidenceByRun.has(run.id)) continue
    for (const holdingId of coreHoldings) {
      if (!directiveByHolding.has(holdingId)) directiveByHolding.set(holdingId, 'maintain')
    }
  }
  for (const role of roleRows) {
    if (role.role !== 'core' || role.managementState !== 'paused') continue
    directiveByHolding.set(role.holdingId, 'suspend')
  }

  // ------------------------------------------------------------------ role conflicts
  const acceptedAfterConflict: CoordinatedLeg[] = []
  for (const leg of accepted) {
    if (leg.sourceKind !== 'swing' || leg.leg.direction !== 'buy' || !leg.leg.holdingId) {
      acceptedAfterConflict.push(leg)
      continue
    }
    const directive = directiveByHolding.get(leg.leg.holdingId) ?? 'pending'
    if (directive === 'exit' || directive === 'reduce' || directive === 'suspend' || directive === 'pending') {
      const code = directive === 'suspend' ? 'CORE_SUSPEND_VS_SWING_BUY'
        : directive === 'pending' ? 'CORE_DIRECTIVE_PENDING' : 'CORE_SELL_VS_SWING_BUY'
      const coreLegIds = finalLegs
        .filter(row => row.sourceKind === 'core' && row.leg.holdingId === leg.leg.holdingId && row.leg.direction === 'sell')
        .map(row => row.sourceLegId)
      conflicts.push({ code, holdingId: leg.leg.holdingId, legIds: [...coreLegIds, leg.sourceLegId] })
      const key = identityKey(leg)
      legCodes.set(key, [...(legCodes.get(key) ?? []), code])
      add(code)
      continue
    }
    acceptedAfterConflict.push(leg)
  }

  // ------------------------------------------------------------------ cash and budget
  const risk = projectAccountRisk(context, now)
  const cash = sharedCash(context.snapshot, [...reservations], undefined, context.cashCoverage)
  const buyLegs = acceptedAfterConflict.filter(leg => leg.leg.direction === 'buy')
  const requiredCash = buyLegs.reduce((sum, leg) => sum + money(leg.leg.amount) + money(leg.leg.fee), 0n)

  let budgets: ReturnType<typeof projectStrategyBudgets> = []
  let budgetProjectionFailed = false
  try {
    budgets = projectStrategyBudgets(budgetAccounts, principalId, now)
  } catch {
    // The budget projection is the only authority for the five strategy ceilings.
    // If it cannot be computed the plan may not claim new risk.
    budgetProjectionFailed = true
  }
  const budgetByStrategy = new Map(budgets.map(row => [row.strategyKey, row]))
  const requiredByStrategy = new Map<string, bigint>()
  for (const leg of buyLegs) {
    const role = leg.roleId ? roleById.get(leg.roleId) : undefined
    const canonical = role?.budgetStrategyKey
      ?? instanceById.get(leg.instanceId)?.strategyKey
    if (!canonical) continue
    const key = internalStrategyKey(canonical)
    requiredByStrategy.set(key, (requiredByStrategy.get(key) ?? 0n) + money(leg.leg.amount) + money(leg.leg.fee))
  }
  const accountInBudget = budgetAccounts.some(row => row.accountId === accountId)

  const cashBlockers: string[] = []
  if (cash.usableAmount === null) cashBlockers.push('CASH_AVAILABLE_UNKNOWN')
  else if (requiredCash > units(cash.usableAmount, 2)) cashBlockers.push('INSUFFICIENT_UNRESERVED_CASH')
  for (const code of cash.blockers) cashBlockers.push(code)
  for (const [instanceId, instance] of instanceById) {
    const instanceBuys = buyLegs.filter(leg => leg.instanceId === instanceId)
    if (!instanceBuys.length) continue
    const required = instanceBuys.reduce((sum, leg) => sum + money(leg.leg.amount) + money(leg.leg.fee), 0n)
    const capacity = sharedCash(context.snapshot, [...reservations],
      { instanceId, capacity: instance.policy.constraints.cashCapacity }, context.cashCoverage)
    if (capacity.instanceRemainingCapacity === null) cashBlockers.push('INSTANCE_CAPACITY_UNKNOWN')
    else if (required > units(capacity.instanceRemainingCapacity, 2)) cashBlockers.push('INSUFFICIENT_UNRESERVED_CASH')
  }

  const budgetBlockers: string[] = []
  if (budgetProjectionFailed) budgetBlockers.push('BUDGET_PROJECTION_FAILED')
  if (!accountInBudget) budgetBlockers.push('BUDGET_ACCOUNTS_INCOMPLETE')
  if (roleProjection.unconfirmedBudgetAttribution) budgetBlockers.push('UNCONFIRMED_BUDGET_ATTRIBUTION')
  for (const [key, required] of requiredByStrategy) {
    const row = budgetByStrategy.get(key)
    if (!row) { budgetBlockers.push('STRATEGY_BUDGET_UNKNOWN'); continue }
    for (const code of row.globalBlockers) budgetBlockers.push(code)
    if (row.globalHeadroomCny === null) budgetBlockers.push('GLOBAL_BUDGET_HEADROOM_UNKNOWN')
    else if (required > units(row.globalHeadroomCny, 2)) budgetBlockers.push('STRATEGY_TARGET_CAP_EXCEEDED')
  }

  const riskBlockers: string[] = []
  if (risk.status !== 'complete') riskBlockers.push('ACCOUNT_RISK_INPUT_INSUFFICIENT')

  const finalAccepted: CoordinatedLeg[] = []
  for (const leg of acceptedAfterConflict) {
    if (leg.leg.direction !== 'buy') { finalAccepted.push(leg); continue }
    const codes = [...new Set([...cashBlockers, ...budgetBlockers, ...riskBlockers])]
    if (codes.length) {
      const key = identityKey(leg)
      legCodes.set(key, [...(legCodes.get(key) ?? []), ...codes])
      for (const code of codes) add(code)
      continue
    }
    finalAccepted.push(leg)
  }

  for (const [key, codes] of legCodes) {
    const leg = finalLegs.find(row => identityKey(row) === key)
    if (!leg) continue
    blockedLegs.push({ candidate: leg, blockers: [...new Set(codes)] })
  }

  const status: CoordinationResult['status'] = externalBlocked
    ? 'blocked_external'
    : (blockers.length || blockedLegs.length || conflicts.length) ? 'insufficient' : 'ready'

  return {
    status,
    roleVersion: context.roleVersion ?? 0,
    sourceIdentities,
    legs: finalAccepted,
    blockedLegs,
    conflicts,
    blockers,
    executionBoundary,
  }
}
