import { decimal, fail, hash, units } from './contracts.js'
import {
  canonicalBudgetKey,
  roleAllocationSchema,
  type AccountReservation,
  type BudgetStrategyKey,
  type RoleAllocationRow,
  type RoleAllocationSet,
  type RoleAllocationState,
  type RoleHistoryEntry,
} from './coreSwingContracts.js'
import type { AdviceLeg } from './industryEtfAdapter.js'
import { listInstances } from './instances.js'
import type { AccountContext } from './repository.js'

// Role allocation is a management fact about existing shares. It never moves money,
// never creates an order and never re-prices a holding. Every function in this module is
// pure: it reads the account context and returns a decision, it never writes it.

export type RoleValidationOptions = {
  // Outstanding obligations created by reservations that are still live.
  reservations?: readonly AccountReservation[]
  // Fixed policy sources that were verified outside this request, keyed by policyRef.
  verifiedPolicies?: ReadonlyMap<string, string>
  // Roles whose historical identity is already fixed by an accepted reservation fact.
  // Only such a role survives a retired instance or a withdrawn policy source; the
  // exemption never reaches a role that has no accepted fact behind it, and it never
  // reaches an ordinary role edit.
  historicalRoleIds?: ReadonlySet<string>
}

export type RoleAllocationSegment = {
  roleId: string | null
  sliceId: string | null
  strategyKey: BudgetStrategyKey | null
  quantity: string
}

export type RoleAllocationHoldingProjection = {
  holdingId: string
  quantity: string
  managedQuantity: string
  roleUnmanagedQuantity: string
  unassignedQuantity: string
  unconfirmedBudgetQuantity: string
  segments: RoleAllocationSegment[]
}

export type RoleAllocationProjection = {
  roleVersion: number
  rows: RoleAllocationRow[]
  unconfirmedBudgetAttribution: boolean
  blockers: string[]
  holdings: RoleAllocationHoldingProjection[]
}

type FormalSlice = {
  sliceId: string
  holdingId: string
  strategyKey: string
  allocatedQuantity: string
  instanceId: string | null
}

const sumOf = (values: readonly string[]): bigint =>
  values.reduce((total, value) => total + units(value), 0n)

// The formal (already confirmed) share layer of an account. It is exactly the managed
// slice set; the legacy assignment view is not a second formal layer and is never
// added on top of it.
const formalSlices = (ctx: AccountContext): FormalSlice[] =>
  (ctx.managedSlices ?? []).map(slice => ({
    sliceId: slice.sliceId,
    holdingId: slice.holdingId,
    strategyKey: slice.strategyKey,
    allocatedQuantity: slice.allocatedQuantity,
    instanceId: slice.instanceId ?? null,
  }))

const sortByRoleId = (rows: readonly RoleAllocationRow[]): RoleAllocationRow[] =>
  [...rows].sort((left, right) => (left.roleId < right.roleId ? -1 : left.roleId > right.roleId ? 1 : 0))

// The economic content of a role set. Request audit metadata (expectedRoleVersion,
// reason) is excluded on purpose: repeating the same economic fact must stay idempotent.
export const roleAllocationContentHash = (input: RoleAllocationSet): string => hash({
  schemaVersion: input.schemaVersion,
  accountId: input.accountId,
  sourceSnapshotId: input.sourceSnapshotId,
  sourceRef: input.sourceRef,
  sourceSha256: input.sourceSha256,
  rows: sortByRoleId(input.rows).map(row => ({
    roleId: row.roleId,
    holdingId: row.holdingId,
    expectedHoldingVersion: row.expectedHoldingVersion,
    quantity: row.quantity,
    role: row.role,
    budgetStrategyKey: row.budgetStrategyKey,
    managementState: row.managementState,
    managedSliceId: row.managedSliceId,
    policyRef: row.policyRef,
    policySha256: row.policySha256,
  })),
})

const parseRoleAllocation = (input: unknown): RoleAllocationSet => {
  const parsed = roleAllocationSchema.safeParse(input)
  if (parsed.success) return parsed.data
  const codes = parsed.error.issues.map(issue => issue.message).join('|')
  throw new Error(`ROLE_SCHEMA_INVALID:${codes}`)
}

// Outstanding quantity of one reservation leg, following the existing reservation
// semantics: the fill ledger already accumulated every confirmed fill, a cancelled leg
// keeps nothing, and a partially filled leg keeps only what is still open.
const outstandingLegQuantity = (reservation: AccountReservation, leg: AdviceLeg): bigint => {
  if (reservation.cancelledLegs.includes(leg.id)) return 0n
  const filled = units(reservation.filledQuantities[leg.id] ?? '0')
  const remaining = units(leg.quantity) - filled
  return remaining > 0n ? remaining : 0n
}

type ReservationObligations = {
  // roleId -> open sell quantity that the role itself must keep
  roleSell: Map<string, bigint>
  // roles that must still exist because a live reservation leg is bound to them
  rolesToKeep: Map<string, string | null>
  // sliceId -> open sell quantity that the slice must keep
  sliceSell: Map<string, bigint>
}

// Live obligations are counted exactly once per (reservation, leg). A leg that carries a
// role binding is counted at role level only; a legacy leg without a role binding is
// located through its allocationSliceId and stays a slice-level obligation. A leg
// without either stays an account-level obligation and is never attributed to a role.
const collectObligations = (reservations: readonly AccountReservation[]): ReservationObligations => {
  const obligations: ReservationObligations = { roleSell: new Map(), rolesToKeep: new Map(), sliceSell: new Map() }
  const counted = new Set<string>()
  for (const reservation of reservations) {
    if (reservation.status === 'released' || reservation.status === 'settled') continue
    for (const leg of reservation.legs) {
      const key = `${reservation.id}:${leg.id}`
      if (counted.has(key)) continue
      counted.add(key)
      const remaining = outstandingLegQuantity(reservation, leg)
      if (remaining === 0n) continue
      const source = reservation.legSources?.find(item => item.legId === leg.id)
      const roleId = source?.roleId ?? null
      if (roleId !== null) {
        obligations.rolesToKeep.set(roleId, leg.holdingId)
        if (leg.direction === 'sell' && remaining > 0n) {
          obligations.roleSell.set(roleId, (obligations.roleSell.get(roleId) ?? 0n) + remaining)
        }
        continue
      }
      if (leg.direction !== 'sell' || remaining === 0n) continue
      const sliceId = leg.allocationSliceId
      if (sliceId !== null) {
        obligations.sliceSell.set(sliceId, (obligations.sliceSell.get(sliceId) ?? 0n) + remaining)
      }
    }
  }
  return obligations
}

const validateReservationObligations = (
  set: RoleAllocationSet,
  sliceById: Map<string, FormalSlice>,
  previousRows: readonly RoleAllocationRow[],
  reservations: readonly AccountReservation[],
): void => {
  const obligations = collectObligations(reservations)
  for (const [roleId, legHoldingId] of obligations.rolesToKeep) {
    const row = set.rows.find(item => item.roleId === roleId)
    if (!row) fail('ROLE_RESERVED_QUANTITY')
    if (legHoldingId !== null && row.holdingId !== legHoldingId) fail('ROLE_RESERVED_QUANTITY')
    const previous = previousRows.find(item => item.roleId === roleId)
    if (previous && row.managedSliceId !== previous.managedSliceId) fail('ROLE_RESERVED_QUANTITY')
    const required = obligations.roleSell.get(roleId) ?? 0n
    if (required > 0n && units(row.quantity) < required) fail('ROLE_RESERVED_QUANTITY')
  }
  for (const [sliceId, required] of obligations.sliceSell) {
    const slice = sliceById.get(sliceId)
    if (!slice) fail('ROLE_RESERVED_QUANTITY')
    if (units(slice.allocatedQuantity) < required) fail('ROLE_RESERVED_QUANTITY')
    // Unbound legacy obligations stay on the formal slice. Its unroled residual
    // remains valid coverage; relabelling roles neither removes nor duplicates it.
  }
}

export const validateRoleAllocation = (
  input: unknown,
  ctx: AccountContext,
  options: RoleValidationOptions = {},
): RoleAllocationSet => {
  const set = parseRoleAllocation(input)
  const snapshot = ctx.snapshot
  if (!snapshot) fail('ACCOUNT_INPUT_REQUIRED')
  if (set.accountId !== snapshot.accountId) fail('ACCOUNT_MISMATCH')
  if (set.sourceSnapshotId !== snapshot.snapshotId) fail('SNAPSHOT_MISMATCH')
  if (set.expectedRoleVersion !== (ctx.roleVersion ?? 0)) fail('ROLE_VERSION_CONFLICT')
  if (snapshot.accountGroup !== 'tonghuashun') fail('ROLE_ACCOUNT_GROUP_NOT_SUPPORTED')

  const holdings = new Map(snapshot.holdings.map(holding => [holding.holdingId, holding]))
  const slices = formalSlices(ctx)
  const sliceById = new Map(slices.map(slice => [slice.sliceId, slice]))
  const instances = listInstances(ctx, snapshot.principalId, snapshot.accountId)
  const instanceById = new Map(instances.map(instance => [instance.instanceId, instance]))

  const formalByHolding = new Map<string, bigint>()
  for (const slice of slices) {
    if (!holdings.has(slice.holdingId)) fail('MANAGED_SLICE_HOLDING_NOT_FOUND')
    formalByHolding.set(slice.holdingId, (formalByHolding.get(slice.holdingId) ?? 0n) + units(slice.allocatedQuantity))
  }
  for (const [holdingId, formal] of formalByHolding) {
    if (formal > units(holdings.get(holdingId)!.quantity)) fail('MANAGED_SLICE_OVERALLOCATED')
  }

  const previousRows = ctx.roleAllocationSet?.input.rows ?? []
  const previousHoldingByRole = new Map(previousRows.map(row => [row.roleId, row.holdingId]))

  const roleByHolding = new Map<string, bigint>()
  const linkedBySlice = new Map<string, bigint>()
  const unlinkedByHolding = new Map<string, bigint>()

  for (const row of set.rows) {
    const holding = holdings.get(row.holdingId)
    if (!holding) fail('HOLDING_NOT_FOUND')
    if (holding.version !== row.expectedHoldingVersion) fail('VERSION_CONFLICT')
    const previousHolding = previousHoldingByRole.get(row.roleId)
    if (previousHolding !== undefined && previousHolding !== row.holdingId) fail('ROLE_ID_REUSED_ACROSS_HOLDING')

    const quantity = units(row.quantity)
    roleByHolding.set(row.holdingId, (roleByHolding.get(row.holdingId) ?? 0n) + quantity)

    if (row.managedSliceId !== null) {
      const slice = sliceById.get(row.managedSliceId)
      if (!slice) fail('ROLE_MANAGED_SLICE_UNKNOWN')
      if (slice.holdingId !== row.holdingId) fail('ROLE_SLICE_HOLDING_MISMATCH')
      const sliceStrategy = canonicalBudgetKey(slice.strategyKey)
      if (sliceStrategy === null || row.budgetStrategyKey !== sliceStrategy) fail('ROLE_BUDGET_STRATEGY_MISMATCH')
      linkedBySlice.set(slice.sliceId, (linkedBySlice.get(slice.sliceId) ?? 0n) + quantity)
    } else {
      unlinkedByHolding.set(row.holdingId, (unlinkedByHolding.get(row.holdingId) ?? 0n) + quantity)
    }

    // A role whose historical identity is already fixed by an accepted reservation
    // fact keeps that identity when the instance was retired or the policy source was
    // withdrawn later. The exemption is per role and never changes a management state.
    const historical = options.historicalRoleIds?.has(row.roleId) ?? false

    if (row.managementState === 'managed') {
      if (row.managedSliceId === null) fail('ROLE_MANAGED_SLICE_REQUIRED')
      const slice = sliceById.get(row.managedSliceId)!
      if (slice.instanceId === null) fail('ROLE_MANAGED_INSTANCE_MISSING')
      const instance = instanceById.get(slice.instanceId)
      if (!instance) fail('ROLE_MANAGED_INSTANCE_MISSING')
      if (instance.retired && !historical) fail('ROLE_MANAGED_INSTANCE_RETIRED')
      if (instance.strategyKey !== slice.strategyKey) fail('ROLE_MANAGED_STRATEGY_MISMATCH')
    }

    if (row.policyRef !== null) {
      const verified = options.verifiedPolicies?.get(row.policyRef)
      if ((verified === undefined || verified !== row.policySha256) && !historical) fail('POLICY_SOURCE_NOT_VERIFIED')
    }
  }

  for (const [sliceId, total] of linkedBySlice) {
    if (total > units(sliceById.get(sliceId)!.allocatedQuantity)) fail('ROLE_SLICE_OVERALLOCATED')
  }
  for (const [holdingId, total] of roleByHolding) {
    if (total > units(holdings.get(holdingId)!.quantity)) fail('ROLE_QUANTITY_EXCEEDED')
  }
  for (const [holdingId, total] of unlinkedByHolding) {
    const formal = formalByHolding.get(holdingId) ?? 0n
    const remainder = units(holdings.get(holdingId)!.quantity) - formal
    if (total > remainder) fail('ROLE_UNMANAGED_OVERALLOCATED')
  }

  validateReservationObligations(set, sliceById, previousRows, options.reservations ?? [])
  return set
}

export const prepareRoleAllocation = (
  input: unknown,
  ctx: AccountContext,
  now: Date,
  options: RoleValidationOptions = {},
): { state: RoleAllocationState; reused: boolean; history: RoleHistoryEntry | null } => {
  const validated = validateRoleAllocation(input, ctx, options)
  const contentHash = roleAllocationContentHash(validated)
  const current = ctx.roleAllocationSet ?? null
  if (current && current.contentHash === contentHash) {
    // Same economic content: no new role version, no new slice version, no new history.
    return { state: current, reused: true, history: null }
  }
  const version = (ctx.roleVersion ?? 0) + 1
  const effectiveAt = now.toISOString()
  const state: RoleAllocationState = { input: validated, version, effectiveAt, contentHash }
  const id = hash(['role-allocation-history', validated.accountId, version, contentHash, effectiveAt])
  const history: RoleHistoryEntry = { ...state, id }
  return { state, reused: false, history }
}

export const projectRoleAllocation = (ctx: AccountContext): RoleAllocationProjection => {
  const stored = ctx.roleAllocationSet?.input.rows ?? []
  const rows: RoleAllocationRow[] = stored.map(row => ({ ...row }))
  const roleVersion = ctx.roleVersion ?? 0
  const blockers = new Set<string>()
  const snapshot = ctx.snapshot
  if (!snapshot) {
    return { roleVersion, rows, unconfirmedBudgetAttribution: false, blockers: ['ACCOUNT_INPUT_REQUIRED'], holdings: [] }
  }
  if (snapshot.accountGroup !== 'tonghuashun') blockers.add('ROLE_ACCOUNT_GROUP_NOT_SUPPORTED')

  const holdings = new Map(snapshot.holdings.map(holding => [holding.holdingId, holding]))
  const slices = formalSlices(ctx)
  const holdingsProjection: RoleAllocationHoldingProjection[] = []
  let unconfirmedBudgetAttribution = false

  for (const holding of snapshot.holdings) {
    const total = units(holding.quantity)
    const holdingSlices = slices.filter(slice => slice.holdingId === holding.holdingId)
    const managedTotal = sumOf(holdingSlices.map(slice => slice.allocatedQuantity))
    if (managedTotal > total) blockers.add('MANAGED_SLICE_OVERALLOCATED')
    const segments: RoleAllocationSegment[] = []

    for (const slice of holdingSlices) {
      const strategyKey = canonicalBudgetKey(slice.strategyKey)
      if (strategyKey === null) blockers.add('ROLE_BUDGET_STRATEGY_UNKNOWN')
      const linked = rows.filter(row => row.holdingId === holding.holdingId && row.managedSliceId === slice.sliceId)
      const linkedTotal = sumOf(linked.map(row => row.quantity))
      if (linkedTotal > units(slice.allocatedQuantity)) blockers.add('ROLE_SLICE_OVERALLOCATED')
      for (const row of linked) {
        if (row.budgetStrategyKey !== strategyKey) blockers.add('ROLE_BUDGET_STRATEGY_MISMATCH')
        segments.push({ roleId: row.roleId, sliceId: slice.sliceId, strategyKey, quantity: row.quantity })
      }
      const sliceRemainder = units(slice.allocatedQuantity) - linkedTotal
      if (sliceRemainder > 0n) {
        segments.push({ roleId: null, sliceId: slice.sliceId, strategyKey, quantity: decimal(sliceRemainder) })
      }
    }

    const holdingRows = rows.filter(row => row.holdingId === holding.holdingId)
    for (const row of holdingRows) {
      if (row.expectedHoldingVersion !== holding.version) blockers.add('ROLE_SET_STALE')
    }
    const unlinked = holdingRows.filter(row => row.managedSliceId === null)
    const unlinkedTotal = sumOf(unlinked.map(row => row.quantity))
    const remainder = total - managedTotal
    if (unlinkedTotal > remainder) blockers.add('ROLE_UNMANAGED_OVERALLOCATED')
    for (const row of unlinked) {
      segments.push({ roleId: row.roleId, sliceId: null, strategyKey: row.budgetStrategyKey, quantity: row.quantity })
    }
    const unassigned = remainder - unlinkedTotal
    if (unassigned > 0n) {
      segments.push({ roleId: null, sliceId: null, strategyKey: null, quantity: decimal(unassigned) })
    }

    // A positive share is confirmed only when a formal managed slice covers it or a role
    // with a non-null budget key covers it. Everything else stays unknown.
    const unconfirmed = segments
      .filter(segment => segment.sliceId === null && segment.strategyKey === null)
      .reduce((total, segment) => total + units(segment.quantity), 0n)
    if (unconfirmed > 0n) unconfirmedBudgetAttribution = true

    holdingsProjection.push({
      holdingId: holding.holdingId,
      quantity: holding.quantity,
      managedQuantity: decimal(managedTotal),
      roleUnmanagedQuantity: decimal(unlinkedTotal),
      unassignedQuantity: decimal(unassigned > 0n ? unassigned : 0n),
      unconfirmedBudgetQuantity: decimal(unconfirmed),
      segments,
    })
  }

  for (const row of rows) {
    if (!holdings.has(row.holdingId)) blockers.add('ROLE_HOLDING_UNKNOWN')
  }
  if (unconfirmedBudgetAttribution) blockers.add('UNCONFIRMED_BUDGET_ATTRIBUTION')

  return {
    roleVersion,
    rows,
    unconfirmedBudgetAttribution,
    blockers: [...blockers].sort(),
    holdings: holdingsProjection,
  }
}
