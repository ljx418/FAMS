import type { PpPurchaseSource } from './ppStageEvidence.js'
import { z } from 'zod'
import { dateTimeSchema, decimalSchema, hashSchema, idSchema, units, type Policy } from './contracts.js'
import { legSchema, type AdviceLeg, type PlanningEvidence } from './industryEtfAdapter.js'

export const budgetStrategyKeys = ['permanent_portfolio', 'qqq_us_index_research', 'industry_etf_rotation_cn',
  'dividend_low_vol_cn', 'equity_leader_policy_cycle_cn'] as const
export type BudgetStrategyKey = typeof budgetStrategyKeys[number]
export const internalBudgetKeys = {
  permanent_portfolio: 'permanent_portfolio', qqq_us_index_research: 'qqq',
  industry_etf_rotation_cn: 'industry_etf_rotation_cn', dividend_low_vol_cn: 'dividend_low_vol',
  equity_leader_policy_cycle_cn: 'a_share_leader_grid',
} as const
export const canonicalBudgetKey = (key: string): BudgetStrategyKey | null =>
  budgetStrategyKeys.find(value => value === key || internalBudgetKeys[value] === key) ?? null

export const versionSchema = z.number().int().safe().nonnegative()
export const sourceFields = { sourceRef: z.string().trim().min(1).max(4096), sourceSha256: hashSchema }
const money = decimalSchema.refine(value => { try { units(value, 2); return true } catch { return false } }, 'INVALID_MONEY')
const signedMoney = z.string().refine(value => {
  try { return value !== '-0' && money.safeParse(value.startsWith('-') ? value.slice(1) : value).success } catch { return false }
}, 'INVALID_SIGNED_MONEY')
const currency = z.enum(['CNY', 'HKD', 'USD'])
const positiveQuantity = decimalSchema.refine(value => { try { return units(value) > 0n } catch { return false } }, 'POSITIVE_QUANTITY_REQUIRED')
const strategy = z.enum(budgetStrategyKeys)
const instanceId = z.union([idSchema, z.string().regex(/^legacy:[a-f0-9]{24}$/)])
const unique = <T>(rows: readonly T[], key: (value: T) => string) => new Set(rows.map(key)).size === rows.length

export const roleAllocationRowSchema = z.object({
  roleId: idSchema, holdingId: idSchema, expectedHoldingVersion: versionSchema.refine(v => v > 0),
  quantity: positiveQuantity, role: z.enum(['core', 'swing']).nullable(), budgetStrategyKey: strategy.nullable(),
  managementState: z.enum(['legacy', 'transition', 'managed', 'paused', 'unassigned']),
  managedSliceId: idSchema.nullable(), policyRef: sourceFields.sourceRef.nullable(), policySha256: hashSchema.nullable(),
}).strict().refine(value => (value.policyRef === null) === (value.policySha256 === null), 'POLICY_SOURCE_PAIR_REQUIRED')
export const roleAllocationSchema = z.object({
  schemaVersion: z.literal('fams.role-allocation.v1'), accountId: idSchema, sourceSnapshotId: idSchema,
  expectedRoleVersion: versionSchema, reason: z.string().trim().min(1).max(4096), ...sourceFields,
  rows: z.array(roleAllocationRowSchema).max(1000),
}).strict().refine(value => unique(value.rows, row => row.roleId), 'DUPLICATE_ROLE_ID')
export type RoleAllocationRow = z.infer<typeof roleAllocationRowSchema>
export type RoleAllocationSet = z.infer<typeof roleAllocationSchema>
export type RoleAllocationState = {
  input: RoleAllocationSet; version: number; effectiveAt: string; contentHash: string
}
export type RoleHistoryEntry = RoleAllocationState & { id: string }

export type AccountDraft = { id: string; kind: string; payload: any; payloadHash: string; contextHash: string;
  instanceId?: string | null; v2?: boolean; roleVersion?: number; seriesVersion?: number }
// The fixed facts of the handed-over legacy volatility source. They are read-only: the
// platform never writes them and it never derives them from a market value.
export const legacyParentFillSchema = z.object({ accountId:idSchema,roleId:idSchema,instrumentId:idSchema,
  direction:z.literal('sell'),quantity:positiveQuantity,...sourceFields }).strict()
export type LegacyParentFill = z.infer<typeof legacyParentFillSchema>
export const legacyLotSchema = z.object({ holdingId:idSchema,quantity:positiveQuantity,costAmount:money,
  feeAmount:money,requiredProfitAmount:money,...sourceFields }).strict()
export type LegacyLot = z.infer<typeof legacyLotSchema>
// The owner-fixed allocation of one source leg inside one lot. The platform verifies it,
// it never computes a share of it.
export const legacyExitAllocationSchema = z.object({lotRef:idSchema,quantity:positiveQuantity,costAmount:money,
  buyFeeAmount:money,requiredProfitAmount:money.refine(value=>units(value,2)>0n),...sourceFields}).strict()
export type LegacyExitAllocation = z.infer<typeof legacyExitAllocationSchema>
export const legacyPairingReferenceSchema = z.object({quantity:positiveQuantity,...sourceFields}).strict()
// The optional metadata of an accepted reservation leg. It records which confirmed
// parent fill and which confirmed lot the leg was paired with, and with which quantity.
export type LegacyPairingEvidence = {
  parentFill?: { parentOrderId: string; quantity: string; sourceRef: string; sourceSha256: string } | null
  lot?: { lotRef: string; quantity: string; sourceRef: string; sourceSha256: string } | null
  exitAllocation?: LegacyExitAllocation | null
}
export type ReservationLegSource = { legId: string; roleId: string | null; sourceLegId: string; sourceRef: string;
  sourceSha256: string; ruleSha256: string | null; parentOrderId: string | null; lotRef: string | null;
  pairingEvidence?: LegacyPairingEvidence }
export type AccountReservation = {
  id: string; runId: string; instanceId?: string; boundPolicy?: Policy;
  status: 'active' | 'submitted' | 'partial' | 'settled' | 'released'; instruments?: PlanningEvidence['instruments'];
  submittedLegs?: string[]; releasedReason?: string; snapshotIncludedFillIds?: string[]; expiresAt?: string | null;
  remainingCash: string; legs: AdviceLeg[]; filledQuantities: Record<string, string>;
  settledQuantities: Record<string, string>; remainingCashByLeg: Record<string, string>;
  cancelledLegs: string[]; appliedFillIds: string[]; createdAt: string;
  ppPurchases?: PpPurchaseSource[];
  parentPlanId?: string; roleVersion?: number; legSources?: ReservationLegSource[]
}

export const legacyLegSchema = legSchema.extend({
  sourceLegId: idSchema, parentOrderId: idSchema.nullable(), lotRef: idSchema.nullable(),
}).strict()
export const legacyManualPlanSchema = z.object({
  sourcePlanId: idSchema, accountId: idSchema, instanceId, roleId: idSchema, holdingId: idSchema,
  sourceSnapshotHash: hashSchema, ruleRef: sourceFields.sourceRef, ruleSha256: hashSchema,
  asOf: dateTimeSchema, expiresAt: dateTimeSchema,
  coreDirective: z.enum(['maintain', 'reduce', 'exit', 'suspend', 'pending']),
  legs: z.array(legacyLegSchema).max(1000), ...sourceFields,
}).strict().refine(value => unique(value.legs, row => row.sourceLegId), 'DUPLICATE_SOURCE_LEG')
export type LegacyManualPlan = z.infer<typeof legacyManualPlanSchema>
export type LegacyManualPlanSource = {
  payload: LegacyManualPlan; payloadHash: string; ownerRef: string;
  allowedAccounts: readonly string[]; allowedInstances: readonly string[]; instrumentIds: readonly string[];
  sourceSnapshotHash: string; roleVersion: number; ruleRef: string; ruleSha256: string;
  asOf: string; expiresAt: string;
  lots: ReadonlyMap<string, LegacyLot>;
  parentFills: ReadonlyMap<string, LegacyParentFill>;
  // The owner-fixed cost, buy fee and net target of every source sell leg, keyed by the
  // source leg id. It is optional: a source without it can never claim a profit pairing.
  exitAllocations?: ReadonlyMap<string, LegacyExitAllocation>
}
export const coordinatedLegSchema = z.object({
  leg: legSchema, roleId: idSchema.nullable(), instanceId, sourceKind: z.enum(['core', 'swing']),
  sourceLegId: idSchema, parentOrderId: idSchema.nullable(), lotRef: idSchema.nullable(), ...sourceFields,
}).strict()
export type CoordinatedLeg = z.infer<typeof coordinatedLegSchema>
export const coordinatedPlanPreviewSchema = z.object({
  expectedRoleVersion: versionSchema, reason: z.string().trim().min(1).max(4096),
  runRefs: z.array(z.object({ instanceId, runId: idSchema }).strict()).max(16),
  legacyPlanRefs: z.array(z.object({ ref: sourceFields.sourceRef, sha256: hashSchema }).strict()).max(16),
}).strict().refine(value => unique(value.runRefs, row => JSON.stringify([row.instanceId, row.runId]))
  && unique(value.legacyPlanRefs, row => row.ref), 'DUPLICATE_PLAN_SOURCE')
export const coordinatedPlanConfirmSchema = z.object({
  draftId: idSchema, decision: z.enum(['accepted', 'rejected', 'modified']),
  legs: z.array(coordinatedLegSchema).max(1000).nullable(), reason: z.string().trim().min(1).max(4096),
}).strict().refine(value => (value.decision === 'modified') === (value.legs !== null), 'MODIFIED_LEGS_REQUIRED')
export type CoordinatedPlanPreview = z.infer<typeof coordinatedPlanPreviewSchema>
export type CoordinationResult = {
  status: 'ready' | 'insufficient' | 'blocked_external'; roleVersion: number;
  sourceIdentities: Array<{ ref: string; sha256: string }>; legs: CoordinatedLeg[];
  blockedLegs: Array<{ candidate: CoordinatedLeg; blockers: string[] }>;
  conflicts: Array<{ code: string; holdingId: string | null; legIds: string[] }>;
  blockers: string[]; executionBoundary: Readonly<{ formalTradingUnlocked: false; autoTradeUnlocked: false;
    canCreateOrder: false; orderCreateAllowed: false; [key: string]: unknown }>
}

const observation = { id: idSchema, timestamp: dateTimeSchema, sequence: versionSchema, currency, ...sourceFields }
const valuation = z.object({ ...observation, kind: z.enum(['pre', 'post']), value: money }).strict()
const externalFlow = z.object({ ...observation, amount: signedMoney, kind: z.enum(['deposit', 'withdrawal']), settled: z.boolean() })
  .strict().refine(value => {
    if (!signedMoney.safeParse(value.amount).success) return false
    return value.kind === 'deposit' ? !value.amount.startsWith('-') && units(value.amount, 2) > 0n
      : value.amount.startsWith('-') && units(value.amount.slice(1), 2) > 0n
  }, 'EXTERNAL_FLOW_SIGN_MISMATCH')
const basketValuation = valuation.extend({ basketId: idSchema, strategyKey: strategy.nullable(),
  roleId: idSchema.nullable(), roleVersion: versionSchema.nullable() }).strict()
const basketFlow = z.object({ ...observation, basketId: idSchema, kind: z.enum(['external', 'transfer']),
  amount: signedMoney, transferId: idSchema.nullable(), direction: z.enum(['in', 'out']).nullable(),
  counterpartyBasketId: idSchema.nullable(), quantity: decimalSchema.nullable(), symbol: idSchema.nullable() }).strict()
const holding = z.object({ ...observation, basketId: idSchema, strategyKey: strategy.nullable(),
  symbol: idSchema, quantity: decimalSchema }).strict()
const attribution = z.object({ id: idSchema, basketId: idSchema, strategyKey: strategy.nullable(),
  effectiveFrom: dateTimeSchema, effectiveTo: dateTimeSchema.nullable(), share: z.number().finite().min(0).max(1),
  ...sourceFields }).strict()
const event = z.object({ id: idSchema, kind: z.enum(['order', 'fill', 'cancel', 'settlement', 'dividend', 'fund_flow', 'attribution']),
  timestamp: dateTimeSchema, sequence: versionSchema, basketId: idSchema.nullable(), strategyKey: strategy.nullable(),
  accounting: z.enum(['record_only', 'booked']), description: z.string().min(1).max(4096), ...sourceFields }).strict()
export const basketBindingSchema = z.object({ basketId: idSchema, roleId: idSchema.nullable(),
  roleVersion: versionSchema.nullable(), holdingId: idSchema.nullable(), strategyKey: strategy.nullable(),
  effectiveFrom: dateTimeSchema, effectiveTo: dateTimeSchema.nullable(), ...sourceFields }).strict()
const endpoint = z.object({ instant: dateTimeSchema, factId: idSchema }).strict().nullable()
export const performanceSeriesSchema = z.object({
  schemaVersion: z.literal('fams.account-performance-series.v1'), seriesId: idSchema, accountId: idSchema, currency,
  sourceSnapshotId: idSchema, sourceRoleVersion: versionSchema.nullable(), expectedSeriesVersion: versionSchema,
  asOf: dateTimeSchema, ...sourceFields,
  coverage: z.object({ valuations: z.enum(['complete', 'partial']), externalFlows: z.enum(['complete', 'partial']),
    attribution: z.enum(['complete', 'partial']), evidenceRef: sourceFields.sourceRef }).strict(),
  endpointMapping: z.object({ start: endpoint, end: endpoint }).strict(),
  valuations: z.array(valuation).max(10000), externalFlows: z.array(externalFlow).max(10000),
  basketValuations: z.array(basketValuation).max(10000), basketFlows: z.array(basketFlow).max(10000),
  holdings: z.array(holding).max(10000), attributions: z.array(attribution).max(10000), events: z.array(event).max(10000),
  basketBindings: z.array(basketBindingSchema).max(10000),
}).strict().refine(value => [value.valuations, value.externalFlows, value.basketValuations, value.basketFlows,
  value.holdings, value.attributions, value.events, value.basketBindings].reduce((n, rows) => n + rows.length, 0) <= 10000, 'SERIES_ROW_LIMIT')
export type PerformanceSeriesPacket = z.infer<typeof performanceSeriesSchema>
export type BasketBinding = z.infer<typeof basketBindingSchema>
export type PerformanceSeriesState = {
  id: string; packet: PerformanceSeriesPacket; version: number; confirmedAt: string; contentHash: string
}
