import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { hash, decimal, policySchema, snapshotSchema, units, type Policy, type Snapshot } from '../../src/platform/account-context/contracts.js'
import {
  legacyManualPlanSchema,
  type AccountReservation,
  type CoordinatedLeg,
  type LegacyExitAllocation,
  type LegacyManualPlanSource,
} from '../../src/platform/account-context/coreSwingContracts.js'
import {
  legSchema,
  planningEvidenceKey,
  planningIdentity,
  projectQualifiedAdvice,
  type PlanningEvidence,
  type PlanningSources,
  type Qualification,
} from '../../src/platform/account-context/industryEtfAdapter.js'
import { instanceInputHash, instanceView, type StrategyInstance } from '../../src/platform/account-context/instances.js'
import { coordinateManualPlan, type CoordinationInput, type CoordinationRun } from '../../src/platform/account-context/planCoordination.js'
import { normalizeLegacyPlan,buildLegacyPairingLedger,legacyReservationPairingUsage } from '../../src/platform/account-context/volatilityAdapter.js'
import type { AccountContext } from '../../src/platform/account-context/repository.js'

// Synthetic engineering controls only. Nothing here reads a real account, a business
// database, a research artefact or the real legacy volatility handover, and nothing
// here proves a real account outcome.
if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1'
  || process.env.DATABASE_URL !== 'file:/work/candidate/test.db') throw Error('ISOLATION_REQUIRED')

const NOW = new Date('2026-11-27T03:00:00.000Z')
const PRINCIPAL = 'syn-coord-principal'
const ACCOUNT = 'syn-coord-account'
const SNAPSHOT_ID = 'syn-coord-snapshot'
const HOLDING_A = 'syn-coord-holding-a'
const HOLDING_B = 'syn-coord-holding-b'
const ASSET_A = 'syn-coord-asset-a'
const ASSET_B = 'syn-coord-asset-b'
const SLICE_A = 'syn-coord-slice-a'
const SLICE_B = 'syn-coord-slice-b'
const ETF_INSTANCE = 'syn-coord-instance-etf'
const ROLE_CORE = 'syn-coord-role-core'
const ROLE_SWING = 'syn-coord-role-swing'
const ROLE_B = 'syn-coord-role-b'
const RUN_ID = 'syn-coord-run-1'
const QUAL_ID = 'syn-coord-qualification-1'
const RELEASE_ID = 'syn-coord-release'
const LEGACY_REF = 'synthetic://legacy/plan-1'
const LEGACY_RULE_REF = 'synthetic://legacy/rule-1'
const LEGACY_RULE_SHA = hash('synthetic-legacy-rule')
const RULE_SHA = hash('synthetic-etf-rule')
const CALENDAR_REF = 'synthetic://calendar/cn'
const CALENDAR_SHA = hash('synthetic-calendar-cn')
const CHECK_REF = 'synthetic://qual/check-1'
const QUAL_FORWARD_REF = 'synthetic://qual/forward-not-applicable'
const QUAL_IMPL_REF = 'synthetic://qual/implementation'
const QUAL_RESEARCH_REF = 'synthetic://qual/research'
const QUAL_HUMAN_REF = 'synthetic://qual/human-acceptance'
const QUAL_PREDICATE_REF = 'synthetic://qual/predicate'
const QUAL_INDEPENDENT_REF = 'synthetic://qual/independent-expectation'
// The fixed, sealed facts of the handed-over source. Their source identity has to hit
// the verified artefacts, exactly like the rule of the plan does.
const LEGACY_LOT_REF = 'synthetic://lot/source'
const LEGACY_LOT_SHA = hash('synthetic-lot-source')
const LEGACY_FILL_REF = 'synthetic://fill/source'
const LEGACY_FILL_SHA = hash('synthetic-fill-source')
const LEGACY_FILL_OTHER_REF = 'synthetic://fill/other'
const LEGACY_FILL_OTHER_SHA = hash('synthetic-fill-other')
const LEGACY_ALLOCATION_REF = 'synthetic://allocation/source'
const LEGACY_ALLOCATION_SHA = hash('synthetic-allocation-source')

const BASE_QUALIFICATION: Qualification = {
  id: QUAL_ID, strategyKey: 'industry_etf_rotation_cn', releaseId: RELEASE_ID,
  ruleSha256: RULE_SHA, registrySha256: null,
  implementationReceiptSha256: hash('qual-implementation'),
  researchReceiptSha256: hash('qual-research'),
  predicateSha256: hash('qual-predicate'),
  allowedAccounts: [ACCOUNT],
  allowedCapabilities: ['manual_plan', `legacy_volatility_overlay:${LEGACY_RULE_SHA}`],
  validFrom: '2026-11-20T00:00:00.000Z', validUntil: '2026-12-20T00:00:00.000Z', status: 'active',
  implementationReceiptRef: QUAL_IMPL_REF, researchReceiptRef: QUAL_RESEARCH_REF,
  forwardRequirement: 'not_applicable', forwardReceiptRef: null, forwardReceiptSha256: null,
  forwardNotApplicableEvidenceRef: QUAL_FORWARD_REF,
  humanResearchAcceptanceRef: QUAL_HUMAN_REF, humanResearchAcceptanceSha256: hash('qual-human'),
  allowedMarkets: ['CN'], predicateRef: QUAL_PREDICATE_REF,
  independentExpectedRef: QUAL_INDEPENDENT_REF, independentExpectedSha256: hash('qual-independent'),
  predicateResult: {
    status: 'passed', formulaRef: QUAL_PREDICATE_REF, requiredCheckIds: ['syn-coord-check-1'],
    checks: [{ id: 'syn-coord-check-1', status: 'passed', evidenceRef: CHECK_REF }],
  },
}

const policy: Policy = policySchema.parse({
  policyId: 'syn-coord-policy', policyVersion: 1, policyHash: hash('synthetic-etf-policy'),
  accountId: ACCOUNT, basketId: 'syn-coord-basket', strategyKey: 'industry_etf_rotation_cn',
  releaseId: RELEASE_ID, activeStageId: null,
  constraints: {
    weights: null, terminalWeights: null, driftThresholdPercentagePoints: 5,
    maxSingleAmount: '1000000', maxBatchAmount: '1000000', cashCapacity: '1000000', maxLossPercent: 50,
    instrumentCaps: [
      { instrumentId: ASSET_A, maxWeightPercent: 100 },
      { instrumentId: ASSET_B, maxWeightPercent: 100 },
    ],
    frequency: 'daily', ruleSha256: RULE_SHA, registrySha256: null,
  },
  activatedAt: '2026-11-20T00:00:00.000Z', humanReceiptRef: 'synthetic://policy/receipt',
})

const instrumentMeta = (instrumentId: string, symbol: string, lotSize: string, sourceSha256: string) => ({
  instrumentId, symbol, assetType: 'ETF' as const, quantityScale: 0, lotSize,
  market: 'CN', currency: 'CNY' as const, sourceSha256,
  effectiveFrom: '2026-11-01T00:00:00.000Z', effectiveUntil: null,
})

const quoteRow = (instrumentId: string, price: string) => ({
  instrumentId, price, kind: 'quote' as const,
  observedAt: '2026-11-27T02:58:00.000Z', publishedAt: '2026-11-27T02:58:00.000Z',
  sessionId: 'syn-coord-session', sourceSha256: hash(`synthetic-quote-${instrumentId}`),
})

const termRow = (instrumentId: string) => ({
  instrumentId, feeAmount: '0', settlement: 'known' as const, cooling: 'known' as const,
  maxSlippageBps: 100, evidenceRef: `synthetic://terms/${instrumentId}`,
})

const engineLeg = (over: Record<string, unknown>) => ({
  id: 'syn-coord-engine-leg', instrumentId: ASSET_A, holdingId: HOLDING_A, allocationSliceId: SLICE_A,
  direction: 'sell' as const, quantity: '300', price: '10.05', fee: '0', amount: '3015',
  sourceRef: 'synthetic://engine/leg-1', ...over,
})

type LegacyLegSpec = {
  id: string
  sourceLegId: string
  direction: 'buy' | 'sell'
  quantity: string
  price: string
  amount: string
  fee?: string
  parentOrderId?: string | null
  lotRef?: string | null
  instrumentId?: string
  holdingId?: string
  allocationSliceId?: string | null
}

const legacyLeg = (spec: LegacyLegSpec) => ({
  id: spec.id, instrumentId: spec.instrumentId ?? ASSET_A, holdingId: spec.holdingId ?? HOLDING_A,
  allocationSliceId: spec.allocationSliceId === undefined ? SLICE_A : spec.allocationSliceId,
  direction: spec.direction, quantity: spec.quantity, price: spec.price,
  fee: spec.fee ?? '0', amount: spec.amount, sourceRef: `synthetic://legacy/${spec.id}`,
  sourceLegId: spec.sourceLegId, parentOrderId: spec.parentOrderId ?? null, lotRef: spec.lotRef ?? null,
})

type WorldOptions = {
  cash?: string
  quantityA?: string
  quantityB?: string
  coreQuantity?: string
  swingQuantity?: string
  sliceBQuantity?: string
  unlinkedRoleQuantity?: string
  coreLegs?: ReturnType<typeof engineLeg>[]
  legacyLegs?: LegacyLegSpec[]
  legacySource?: 'present' | 'missing'
  legacyHash?: 'match' | 'mismatch'
  legacyDirective?: 'maintain' | 'reduce' | 'exit' | 'suspend' | 'pending'
  legacyAsOf?: string
  legacyExpiresAt?: string
  legacyRuleSha?: string
  legacyRuleRef?: string
  legacyAccount?: string
  legacyInstance?: string
  legacyRoleId?: string
  legacyHoldingId?: string
  legacyOwnerRef?: string
  legacySnapshotHash?: string
  legacyPayloadSnapshotHash?: string
  legacyRoleVersion?: number
  legacyInstrumentScope?: string[]
  overlayCapability?: boolean
  roleVersion?: number
  expectRoleVersion?: number
  lots?: Array<{ id: string; holdingId?: string; quantity?: string; costAmount?: string; feeAmount?: string; requiredProfitAmount?: string }>
  parentFills?: Array<{ id: string; accountId?: string; roleId?: string; instrumentId?: string; quantity?: string; sourceRef?: string; sourceSha256?: string }>
  exitAllocations?: Array<{ sourceLegId: string; lotRef?: string; quantity?: string; costAmount?: string
    buyFeeAmount?: string; requiredProfitAmount?: string; sourceRef?: string; sourceSha256?: string }>
  runStatus?: string
  runExpiresAt?: string
  runContextHash?: string
  runAdvice?: unknown
  runPlanningIdentity?: string
  reservations?: AccountReservation[]
  amendedLegs?: CoordinatedLeg[]
  withRun?: boolean
  withLegacy?: boolean
  accountGroup?: 'alipay' | 'tonghuashun'
  withoutRoles?: boolean
  withoutValuation?: boolean
  pendingBuyOrder?: boolean
  legacyAllowedAccounts?: string[]
  cashCoverage?: AccountContext['cashCoverage']
}

const buildWorld = (options: WorldOptions = {}) => {
  const quantityA = options.quantityA ?? '1000'
  const quantityB = options.quantityB ?? '500'
  const coreQuantity = options.coreQuantity ?? '600'
  const swingQuantity = options.swingQuantity ?? '400'
  const sliceBQuantity = options.sliceBQuantity ?? quantityB
  const unlinkedRoleQuantity = options.unlinkedRoleQuantity ?? null
  const priceA = '10'
  const priceB = '8'
  const roleVersion = options.withoutRoles ? 0 : (options.roleVersion ?? 1)
  if (Number(coreQuantity) + Number(swingQuantity) !== Number(quantityA)) {
    throw Error('FIXTURE_ROLE_SPLIT_MUST_COVER_THE_HOLDING')
  }
  if (unlinkedRoleQuantity !== null
    && Number(sliceBQuantity) + Number(unlinkedRoleQuantity) !== Number(quantityB)) {
    throw Error('FIXTURE_HOLDING_B_SPLIT_MUST_COVER_THE_HOLDING')
  }

  const snapshot: Snapshot = snapshotSchema.parse({
    schemaVersion: 'fams.account-snapshot.v1', snapshotId: SNAPSHOT_ID, principalId: PRINCIPAL,
    accountId: ACCOUNT, accountGroup: options.accountGroup ?? 'tonghuashun', currency: 'CNY',
    asOf: '2026-11-27T02:00:00.000Z', recordedAt: '2026-11-27T02:05:00.000Z',
    sourceSetSha256: hash('synthetic-coord-snapshot'),
    holdings: [
      { holdingId: HOLDING_A, version: 1, assetId: ASSET_A, symbol: '600000', market: 'CN', currency: 'CNY',
        quantity: quantityA, sellableQuantity: quantityA, frozenQuantity: '0', costAmount: '9000',
        sourceRef: 'synthetic://snapshot/a', asOf: '2026-11-27T02:00:00.000Z' },
      { holdingId: HOLDING_B, version: 1, assetId: ASSET_B, symbol: '512880', market: 'CN', currency: 'CNY',
        quantity: quantityB, sellableQuantity: quantityB, frozenQuantity: '0', costAmount: '4000',
        sourceRef: 'synthetic://snapshot/b', asOf: '2026-11-27T02:00:00.000Z' },
    ],
    cash: { availableAmount: options.cash ?? '100000', frozenAmount: '0', inTransitAmount: '0',
      asOf: '2026-11-27T02:00:00.000Z', sourceRef: 'synthetic://cash' },
    pendingOrders: options.pendingBuyOrder
      ? [{ orderId: 'syn-coord-order-1', holdingId: HOLDING_A, direction: 'buy', quantity: '100', amount: '1005', status: 'submitted' }]
      : [],
    confirmedInputReceiptRef: 'synthetic://receipt/coord',
  })

  const instance: StrategyInstance = {
    instanceId: ETF_INSTANCE, basketId: 'syn-coord-basket', strategyKey: 'industry_etf_rotation_cn',
    policyVersion: 1, policy, retired: false,
  }

  const context: AccountContext = {
    revision: 5, snapshotVersion: 3, policyVersion: 1, sliceVersion: 2,
    snapshot, policy, assignment: {
      sourceSnapshotId: SNAPSHOT_ID,
      allocations: [
        { sliceId: SLICE_A, holdingId: HOLDING_A, accountId: ACCOUNT, basketId: 'syn-coord-basket',
          strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: quantityA, expectedHoldingVersion: 1,
          sourceRef: 'synthetic://slice/a' },
        { sliceId: SLICE_B, holdingId: HOLDING_B, accountId: ACCOUNT, basketId: 'syn-coord-basket',
          strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: sliceBQuantity, expectedHoldingVersion: 1,
          sourceRef: 'synthetic://slice/b' },
      ],
      reason: 'synthetic coordination assignment',
    },
    instances: { [ETF_INSTANCE]: instance },
    managedSlices: [
      { sliceId: SLICE_A, holdingId: HOLDING_A, accountId: ACCOUNT, basketId: 'syn-coord-basket',
        strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: quantityA, expectedHoldingVersion: 1,
        sourceRef: 'synthetic://slice/a', instanceId: ETF_INSTANCE, managedEffectiveFrom: '2026-11-20T00:00:00.000Z' },
      { sliceId: SLICE_B, holdingId: HOLDING_B, accountId: ACCOUNT, basketId: 'syn-coord-basket',
        strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: sliceBQuantity, expectedHoldingVersion: 1,
        sourceRef: 'synthetic://slice/b', instanceId: ETF_INSTANCE, managedEffectiveFrom: '2026-11-20T00:00:00.000Z' },
    ],
    ...(options.withoutValuation ? {} : { valuation: {
      snapshotId: SNAPSHOT_ID, asOf: '2026-11-27T02:30:00.000Z', sourceRef: 'synthetic://valuation',
      sourceSha256: hash('synthetic-coord-valuation'),
      rows: [
        { holdingId: HOLDING_A, expectedHoldingVersion: 1, assetId: ASSET_A, market: 'CN', currency: 'CNY',
          marketValue: String(Number(quantityA) * Number(priceA)), cnyValue: String(Number(quantityA) * Number(priceA)),
          fxSourceRef: null, observedAt: '2026-11-27T02:29:00.000Z', publishedAt: '2026-11-27T02:29:00.000Z',
          sourceSha256: hash('synthetic-coord-valuation') },
        { holdingId: HOLDING_B, expectedHoldingVersion: 1, assetId: ASSET_B, market: 'CN', currency: 'CNY',
          marketValue: String(Number(quantityB) * Number(priceB)), cnyValue: String(Number(quantityB) * Number(priceB)),
          fxSourceRef: null, observedAt: '2026-11-27T02:29:00.000Z', publishedAt: '2026-11-27T02:29:00.000Z',
          sourceSha256: hash('synthetic-coord-valuation') },
      ],
    } }),
    roleVersion: options.withoutRoles ? 0 : roleVersion,
    roleAllocationSet: options.withoutRoles ? null : {
      input: {
        schemaVersion: 'fams.role-allocation.v1', accountId: ACCOUNT, sourceSnapshotId: SNAPSHOT_ID,
        expectedRoleVersion: roleVersion - 1, reason: 'synthetic role set',
        sourceRef: 'synthetic://roles/source', sourceSha256: hash('synthetic-role-source'),
        rows: [
          { roleId: ROLE_CORE, holdingId: HOLDING_A, expectedHoldingVersion: 1, quantity: coreQuantity,
            role: 'core', budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'managed',
            managedSliceId: SLICE_A, policyRef: null, policySha256: null },
          { roleId: ROLE_SWING, holdingId: HOLDING_A, expectedHoldingVersion: 1, quantity: swingQuantity,
            role: 'swing', budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'managed',
            managedSliceId: SLICE_A, policyRef: null, policySha256: null },
          { roleId: ROLE_B, holdingId: HOLDING_B, expectedHoldingVersion: 1, quantity: sliceBQuantity,
            role: 'swing', budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'managed',
            managedSliceId: SLICE_B, policyRef: null, policySha256: null },
          ...(unlinkedRoleQuantity === null ? [] : [{ roleId: 'syn-coord-role-unlinked', holdingId: HOLDING_B,
            expectedHoldingVersion: 1, quantity: unlinkedRoleQuantity, role: 'swing' as const,
            budgetStrategyKey: null, managementState: 'unassigned' as const, managedSliceId: null,
            policyRef: null, policySha256: null }]),
        ],
      },
      version: roleVersion, effectiveAt: '2026-11-26T00:00:00.000Z', contentHash: hash('synthetic-role-content'),
    },
    ...(options.cashCoverage ? { cashCoverage: options.cashCoverage } : {}),
  }

  const verifiedArtifacts = new Map<string, string>([
    [QUAL_IMPL_REF, hash('qual-implementation')],
    [QUAL_RESEARCH_REF, hash('qual-research')],
    [QUAL_HUMAN_REF, hash('qual-human')],
    [QUAL_PREDICATE_REF, hash('qual-predicate')],
    [QUAL_INDEPENDENT_REF, hash('qual-independent')],
    [CHECK_REF, hash('synthetic-check')],
    [QUAL_FORWARD_REF, hash('synthetic-forward')],
    [CALENDAR_REF, CALENDAR_SHA],
    [LEGACY_RULE_REF, LEGACY_RULE_SHA],
    [LEGACY_LOT_REF, LEGACY_LOT_SHA],
    [LEGACY_FILL_REF, LEGACY_FILL_SHA],
    [LEGACY_FILL_OTHER_REF, LEGACY_FILL_OTHER_SHA],
    [LEGACY_ALLOCATION_REF, LEGACY_ALLOCATION_SHA],
  ])

  const qualification: Qualification = {
    ...BASE_QUALIFICATION,
    allowedCapabilities: options.overlayCapability === false
      ? ['manual_plan'] : BASE_QUALIFICATION.allowedCapabilities,
  }

  const evidenceMap = new Map<string, PlanningEvidence>()
  const sources: PlanningSources = {
    qualifications: new Map([[QUAL_ID, qualification]]),
    evidence: evidenceMap,
    instruments: new Map([
      [ASSET_A, instrumentMeta(ASSET_A, '600000', '1', hash('synthetic-instrument-a'))],
      [ASSET_B, instrumentMeta(ASSET_B, '512880', '100', hash('synthetic-instrument-b'))],
    ]),
    verifiedArtifacts,
    calendars: new Map([['CN', {
      asOf: '2026-11-27T00:00:00.000Z', validUntil: '2026-11-28T00:00:00.000Z', latestCompleteSession: '2026-11-26',
      sourceRef: CALENDAR_REF, sourceSha256: CALENDAR_SHA,
      tradingIntervals: [{ opensAt: '2026-11-27T01:00:00.000Z', closesAt: '2026-11-27T09:00:00.000Z' }],
    }]]),
  }

  const view = instanceView(context, instance)
  const engineLegs = options.coreLegs ?? [engineLeg({})]
  const evidence: PlanningEvidence = {
    instanceScope: { instanceId: ETF_INSTANCE, basketId: 'syn-coord-basket', policyHash: policy.policyHash,
      snapshotHash: hash(snapshot), assignmentHash: hash(view.assignment), basketTotal: '0' },
    accountId: ACCOUNT, snapshotHash: hash(snapshot), policyHash: policy.policyHash,
    strategyKey: 'industry_etf_rotation_cn', releaseId: RELEASE_ID,
    ruleSha256: RULE_SHA, registrySha256: null,
    asOf: '2026-11-27T02:00:00.000Z', expiresAt: '2026-11-27T04:00:00.000Z',
    latestCompleteSession: '2026-11-26', sourceSha256: hash('synthetic-coord-evidence'),
    qualificationId: QUAL_ID,
    instruments: [
      { instrumentId: ASSET_A, symbol: '600000', assetType: 'ETF', quantityScale: 0, lotSize: '1',
        market: 'CN', currency: 'CNY', sourceSha256: hash('synthetic-instrument-a') },
      { instrumentId: ASSET_B, symbol: '512880', assetType: 'ETF', quantityScale: 0, lotSize: '100',
        market: 'CN', currency: 'CNY', sourceSha256: hash('synthetic-instrument-b') },
    ],
    quotes: [quoteRow(ASSET_A, priceA), quoteRow(ASSET_B, priceB)],
    executionTerms: [termRow(ASSET_A), termRow(ASSET_B)],
    risk: { snapshotId: SNAPSHOT_ID, missingDimensions: [], withinLimits: true,
      projectedMaximumLossPercent: 10, evidenceRefs: ['synthetic://risk'] },
    engineOutput: { inputHash: hash(snapshot), ruleSha256: RULE_SHA, registrySha256: null,
      evidenceRef: 'synthetic://engine', legs: engineLegs, portfolio: null },
  }
  evidenceMap.set(planningEvidenceKey(view), evidence)

  const runs: CoordinationRun[] = []
  if (options.withRun !== false) {
    runs.push({
      id: RUN_ID, instanceId: ETF_INSTANCE, status: options.runStatus ?? 'succeeded',
      contextHash: options.runContextHash ?? instanceInputHash(view),
      planningIdentity: options.runPlanningIdentity ?? planningIdentity(evidence, sources),
      expiresAt: options.runExpiresAt ?? '2026-11-27T03:30:00.000Z',
      advice: (options.runAdvice === undefined ? projectQualifiedAdvice(view, evidence) : options.runAdvice) as CoordinationRun['advice'],
      boundPolicy: policy, strategyKey: 'industry_etf_rotation_cn', completedAt: '2026-11-27T02:45:00.000Z',
    })
  }

  const legacyLegs = options.legacyLegs ?? [legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell', quantity: '200', price: '10.05', amount: '2010', lotRef: 'syn-coord-lot-1' })]
  const legacyPayload = legacyManualPlanSchema.parse({
    sourcePlanId: 'syn-coord-plan-1', accountId: options.legacyAccount ?? ACCOUNT,
    instanceId: options.legacyInstance ?? ETF_INSTANCE, roleId: options.legacyRoleId ?? ROLE_SWING,
    holdingId: options.legacyHoldingId ?? HOLDING_A,
    sourceSnapshotHash: options.legacySnapshotHash ?? hash(snapshot),
    ruleRef: options.legacyRuleRef ?? LEGACY_RULE_REF, ruleSha256: options.legacyRuleSha ?? LEGACY_RULE_SHA,
    ...(options.legacyPayloadSnapshotHash ? { sourceSnapshotHash: options.legacyPayloadSnapshotHash } : {}),
    asOf: options.legacyAsOf ?? '2026-11-27T02:00:00.000Z',
    expiresAt: options.legacyExpiresAt ?? '2026-11-27T04:00:00.000Z',
    coreDirective: options.legacyDirective ?? 'exit',
    legs: legacyLegs,
    sourceRef: 'synthetic://legacy/plan-1', sourceSha256: hash('synthetic-legacy-plan-1'),
  })
  const payloadHash = hash(legacyPayload)
  const lotRows = (options.lots ?? [{ id: 'syn-coord-lot-1', holdingId: HOLDING_A, quantity: '200',
    costAmount: '1800', feeAmount: '10', requiredProfitAmount: '100' }]).map(lot => ({
    id: lot.id, holdingId: lot.holdingId ?? HOLDING_A, quantity: lot.quantity ?? '200',
    costAmount: lot.costAmount ?? '1800', feeAmount: lot.feeAmount ?? '10',
    requiredProfitAmount: lot.requiredProfitAmount ?? '100',
  }))
  const lots = new Map(lotRows.map(lot => [lot.id, {
    holdingId: lot.holdingId, quantity: lot.quantity, costAmount: lot.costAmount,
    feeAmount: lot.feeAmount, requiredProfitAmount: lot.requiredProfitAmount,
    sourceRef: LEGACY_LOT_REF, sourceSha256: LEGACY_LOT_SHA,
  }]))
  // The owner-fixed allocation of every sell leg that claims a profit pairing. The
  // synthetic owner fixes it here; the platform only verifies it.
  const exitAllocations = new Map<string, LegacyExitAllocation>()
  if (options.exitAllocations) {
    for (const allocation of options.exitAllocations) {
      exitAllocations.set(allocation.sourceLegId, {
        lotRef: allocation.lotRef ?? '', quantity: allocation.quantity ?? '0',
        costAmount: allocation.costAmount ?? '0', buyFeeAmount: allocation.buyFeeAmount ?? '0',
        requiredProfitAmount: allocation.requiredProfitAmount ?? '0',
        sourceRef: allocation.sourceRef ?? LEGACY_ALLOCATION_REF,
        sourceSha256: allocation.sourceSha256 ?? LEGACY_ALLOCATION_SHA,
      })
    }
  } else {
    for (const leg of legacyLegs) {
      if (!leg.lotRef) continue
      const lot = lots.get(leg.lotRef)
      if (!lot) continue
      const legQuantity = units(leg.quantity)
      const lotQuantity = units(lot.quantity)
      if (legQuantity <= 0n || lotQuantity <= 0n) continue
      const cost = units(lot.costAmount, 2) * legQuantity / lotQuantity
      const buyFee = units(lot.feeAmount, 2) * legQuantity / lotQuantity
      const profit = units(lot.requiredProfitAmount, 2) * legQuantity / lotQuantity
      exitAllocations.set(leg.sourceLegId, {
        lotRef: leg.lotRef, quantity: leg.quantity,
        costAmount: decimal(cost, 2), buyFeeAmount: decimal(buyFee, 2), requiredProfitAmount: decimal(profit, 2),
        sourceRef: LEGACY_ALLOCATION_REF, sourceSha256: LEGACY_ALLOCATION_SHA,
      })
    }
  }
  const legacySource: LegacyManualPlanSource = {
    payload: legacyPayload, payloadHash,
    ownerRef: options.legacyOwnerRef ?? 'synthetic://owner/volatility',
    allowedAccounts: options.legacyAllowedAccounts ?? [ACCOUNT],
    allowedInstances: [ETF_INSTANCE],
    instrumentIds: options.legacyInstrumentScope ?? [ASSET_A, ASSET_B],
    sourceSnapshotHash: options.legacySnapshotHash ?? hash(snapshot),
    roleVersion: options.legacyRoleVersion ?? roleVersion,
    ruleRef: options.legacyRuleRef ?? LEGACY_RULE_REF, ruleSha256: options.legacyRuleSha ?? LEGACY_RULE_SHA,
    asOf: legacyPayload.asOf, expiresAt: legacyPayload.expiresAt,
    lots,
    parentFills: new Map((options.parentFills ?? [{ id: 'syn-coord-parent-1' }]).map(fill => [fill.id, {
      accountId: fill.accountId ?? ACCOUNT, roleId: fill.roleId ?? ROLE_SWING,
      instrumentId: fill.instrumentId ?? ASSET_A, direction: 'sell' as const,
      quantity: fill.quantity ?? '300', sourceRef: LEGACY_FILL_REF, sourceSha256: LEGACY_FILL_SHA,
    }])),
    exitAllocations,
  }
  const legacySources = new Map<string, LegacyManualPlanSource>(
    options.legacySource === 'missing' ? [] : [[LEGACY_REF, legacySource]],
  )

  const request = {
    expectedRoleVersion: options.expectRoleVersion ?? roleVersion,
    reason: 'synthetic coordination control',
    runRefs: options.withRun === false ? [] : [{ instanceId: ETF_INSTANCE, runId: RUN_ID }],
    legacyPlanRefs: options.withLegacy === false ? [] : [{
      ref: LEGACY_REF, sha256: options.legacyHash === 'mismatch' ? hash('synthetic-wrong-hash') : payloadHash,
    }],
  }

  const reservations = options.reservations ?? []
  const input: CoordinationInput = {
    context, principalId: PRINCIPAL, accountId: ACCOUNT, request,
    runs, sources, legacySources, reservations,
    budgetAccounts: [{ accountId: ACCOUNT, context, reservations: [] }],
    now: NOW,
    ...(options.amendedLegs ? { amendedLegs: options.amendedLegs } : {}),
  }
  return { context, sources, runs, legacySources, legacySource, payloadHash, input, view, evidence }
}

const checks: Array<{ id: string; kind: 'positive' | 'negative'; status: string; error?: string }> = []
const check = async (id: string, kind: 'positive' | 'negative', work: () => unknown | Promise<unknown>) => {
  try {
    await work()
    checks.push({ id, kind, status: 'passed' })
    console.log(`PASS ${id}`)
  } catch (error) {
    checks.push({ id, kind, status: 'failed', error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
    console.error(`FAIL ${id}: ${error}`)
  }
}

const has = (codes: readonly string[], code: string): boolean => codes.includes(code)

try {
  // ---------------------------------------------------------------- positive controls
  await check('P01-two-role-candidates-become-one-unified-list', 'positive', () => {
    const world = buildWorld()
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify({ blockers: result.blockers, legs: result.legs }))
    assert.equal(result.legs.length, 2)
    assert.deepEqual(result.legs.map(leg => leg.sourceKind).sort(), ['core', 'swing'])
    assert.deepEqual(result.blockers, [])
    assert.deepEqual(result.blockedLegs, [])
    assert.deepEqual(result.conflicts, [])
    assert.equal(result.sourceIdentities.length, 2)
    assert.equal(result.roleVersion, 1)
    assert.equal(result.executionBoundary.formalTradingUnlocked, false)
    assert.equal(result.executionBoundary.autoTradeUnlocked, false)
    assert.equal(result.executionBoundary.canCreateOrder, false)
    assert.equal(result.executionBoundary.orderCreateAllowed, false)
  })

  await check('P02-standard-leg-projection-keeps-the-original-leg-schema', 'positive', () => {
    const world = buildWorld()
    const result = coordinateManualPlan(world.input)
    const swing = result.legs.find(leg => leg.sourceKind === 'swing')!
    assert.deepEqual(Object.keys(swing.leg).sort(), [
      'allocationSliceId', 'amount', 'direction', 'fee', 'holdingId', 'id', 'instrumentId', 'price', 'quantity', 'sourceRef',
    ])
    assert.equal(legSchema.safeParse(swing.leg).success, true)
    assert.equal(legSchema.safeParse({ ...swing.leg, sourceLegId: 'syn-coord-extra' }).success, false)
    assert.equal(legSchema.safeParse({ ...swing.leg, lotRef: 'syn-coord-extra' }).success, false)
    assert.equal(swing.sourceLegId, 'syn-coord-source-leg-1')
    assert.equal(swing.lotRef, 'syn-coord-lot-1')
  })

  await check('P03-the-coordination-does-not-mutate-its-inputs', 'positive', () => {
    const world = buildWorld()
    const contextBefore = hash(world.input.context)
    const runsBefore = hash(world.input.runs)
    const legacyBefore = hash([...world.input.legacySources].map(([key, value]) => [key, value.payloadHash]))
    const requestBefore = hash(world.input.request)
    coordinateManualPlan(world.input)
    assert.equal(hash(world.input.context), contextBefore)
    assert.equal(hash(world.input.runs), runsBefore)
    assert.equal(hash([...world.input.legacySources].map(([key, value]) => [key, value.payloadHash])), legacyBefore)
    assert.equal(hash(world.input.request), requestBefore)
  })

  await check('P04-a-qualified-empty-advice-means-no-adjustment-in-this-round', 'positive', () => {
    const world = buildWorld({ coreLegs: [] })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.length, 1)
    assert.equal(result.legs[0].sourceKind, 'swing')
  })

  await check('P05-an-account-without-roles-keeps-its-instance-plan', 'positive', () => {
    const world = buildWorld({ accountGroup: 'alipay', withoutRoles: true })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 1)
    assert.equal(result.legs.find(leg => leg.sourceKind === 'core')!.roleId, null)
    assert.equal(result.roleVersion, 0)
  })

  await check('P06-the-same-source-with-the-same-content-counts-once', 'positive', () => {
    const world = buildWorld()
    const sources = new Map(world.legacySources)
    sources.set('synthetic://legacy/plan-2', world.legacySource)
    const result = coordinateManualPlan({
      ...world.input,
      legacySources: sources,
      request: {
        ...world.input.request,
        legacyPlanRefs: [
          { ref: LEGACY_REF, sha256: world.payloadHash },
          { ref: 'synthetic://legacy/plan-2', sha256: world.payloadHash },
        ],
      },
    })
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 1)
    assert.equal(has(result.blockers, 'LEGACY_SOURCE_CONTENT_CONFLICT'), false)
  })

  await check('P07-a-sell-without-a-lot-is-a-risk-exit-and-claims-no-profit', 'positive', () => {
    const world = buildWorld({ legacyLegs: [legacyLeg({
      id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
      quantity: '200', price: '10.05', amount: '2010',
    })] })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 1)
    assert.equal(result.legs.find(leg => leg.sourceKind === 'swing')!.lotRef, null)
  })

  await check('P08-a-risk-reduction-is-not-blocked-by-an-exceeded-strategy-ceiling', 'positive', () => {
    const world = buildWorld({
      quantityA: '1500', coreQuantity: '900', swingQuantity: '600', quantityB: '1250',
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.length, 2)
    assert.equal(has(result.blockers, 'STRATEGY_TARGET_CAP_EXCEEDED'), false)
  })

  await check('P09-a-partial-fill-reduces-the-open-obligation-once', 'positive', () => {
    const reservation: AccountReservation = {
      id: 'syn-coord-reservation-1', runId: 'syn-coord-run-1', instanceId: ETF_INSTANCE, status: 'active',
      remainingCash: '0',
      legs: [{ id: 'syn-coord-reserved-leg', instrumentId: ASSET_A, holdingId: HOLDING_A,
        allocationSliceId: SLICE_A, direction: 'sell', quantity: '500', price: '10.05', fee: '0',
        amount: '5025', sourceRef: 'synthetic://reserved/leg' }],
      filledQuantities: { 'syn-coord-reserved-leg': '100' }, settledQuantities: {}, remainingCashByLeg: {},
      cancelledLegs: [], appliedFillIds: ['syn-coord-fill-1'], createdAt: '2026-11-27T02:10:00.000Z',
      legSources: [{ legId: 'syn-coord-reserved-leg', roleId: ROLE_CORE, sourceLegId: 'syn-coord-reserved-leg',
        sourceRef: 'synthetic://reserved/leg', sourceSha256: hash('synthetic-reserved'), ruleSha256: null,
        parentOrderId: null, lotRef: null }],
    }
    const world = buildWorld({
      coreLegs: [engineLeg({ quantity: '200', amount: '2010' })],
      reservations: [reservation],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    assert.equal(result.legs.length, 2)
  })

  await check('P10-an-amended-core-leg-is-recalculated-by-the-original-path', 'positive', () => {
    const world = buildWorld()
    const first = coordinateManualPlan(world.input)
    const amended = first.legs.map(leg => leg.sourceKind === 'core'
      ? { ...leg, leg: { ...leg.leg, quantity: '200', amount: '2010' } }
      : leg)
    const sources = {
      ...world.sources,
      recalculateModified: (_ctx: AccountContext, original: PlanningEvidence, legs: typeof amended[number]['leg'][]) =>
        ({ ...original, engineOutput: { ...original.engineOutput, legs } }),
    }
    const result = coordinateManualPlan({ ...world.input, sources, amendedLegs: amended })
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    const core = result.legs.find(leg => leg.sourceKind === 'core')!
    assert.equal(core.leg.quantity, '200')
    assert.equal(core.leg.amount, '2010')
  })

  // --------------------------------------------------------------- negative controls
  await check('N01-a-missing-legacy-handover-is-blocked-external', 'negative', () => {
    const world = buildWorld({ legacySource: 'missing' })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'blocked_external')
    assert.equal(has(result.blockers, 'LEGACY_SOURCE_NOT_HANDED_OVER'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 0)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 1)
  })

  await check('N02-the-requested-hash-must-match-the-handed-over-payload', 'negative', () => {
    const world = buildWorld({ legacyHash: 'mismatch' })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_PAYLOAD_HASH_MISMATCH'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 0)
  })

  await check('N03-a-foreign-account-is-refused', 'negative', () => {
    const world = buildWorld({ legacyAccount: 'syn-coord-foreign-account' })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_ACCOUNT_MISMATCH'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 0)
  })

  await check('N04-an-account-outside-the-owner-allowlist-is-refused', 'negative', () => {
    const world = buildWorld({ legacyAllowedAccounts: ['syn-coord-foreign-account'] })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_ACCOUNT_NOT_ALLOWED'), true)
  })

  await check('N05-only-the-swing-role-may-carry-a-legacy-plan', 'negative', () => {
    const core = buildWorld({ legacyRoleId: ROLE_CORE })
    assert.equal(has(coordinateManualPlan(core.input).blockers, 'LEGACY_ROLE_NOT_SWING'), true)
    const unknown = buildWorld({ legacyRoleId: 'syn-coord-role-unknown' })
    assert.equal(has(coordinateManualPlan(unknown.input).blockers, 'LEGACY_ROLE_NOT_FOUND'), true)
  })

  await check('N06-the-plan-must-belong-to-the-current-snapshot', 'negative', () => {
    const world = buildWorld({ legacyPayloadSnapshotHash: hash('synthetic-foreign-snapshot') })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_SNAPSHOT_MISMATCH'), true)
    assert.equal(has(result.blockers, 'LEGACY_SOURCE_IDENTITY_MISMATCH'), true)
  })

  await check('N07-the-plan-must-belong-to-the-current-role-version', 'negative', () => {
    const world = buildWorld({ legacyRoleVersion: 5 })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_ROLE_VERSION_MISMATCH'), true)
  })

  await check('N08-the-rule-source-must-be-verified', 'negative', () => {
    const world = buildWorld({ legacyRuleSha: hash('synthetic-unverified-rule') })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_RULE_SOURCE_NOT_VERIFIED'), true)
  })

  await check('N09-an-expired-plan-is-refused', 'negative', () => {
    const world = buildWorld({ legacyExpiresAt: '2026-11-27T02:30:00.000Z' })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_PLAN_EXPIRED'), true)
  })

  await check('N10-an-instrument-outside-the-owner-scope-is-refused', 'negative', () => {
    const world = buildWorld({ legacyInstrumentScope: [ASSET_B] })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_INSTRUMENT_OUT_OF_SCOPE'), true)
  })

  await check('N11-the-overlay-requires-its-own-qualified-capability', 'negative', () => {
    const world = buildWorld({ overlayCapability: false })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'OVERLAY_QUALIFICATION_REQUIRED'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 0)
  })

  await check('N12-a-core-reduction-and-an-opposite-wave-buy-are-never-netted', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [
        legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
          quantity: '200', price: '10.05', amount: '2010', lotRef: 'syn-coord-lot-1' }),
        legacyLeg({ id: 'syn-coord-legacy-leg-2', sourceLegId: 'syn-coord-source-leg-2', direction: 'buy',
          quantity: '100', price: '9.95', amount: '995', parentOrderId: 'syn-coord-parent-1' }),
      ],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'CORE_SELL_VS_SWING_BUY'), true)
    assert.equal(result.conflicts.length, 1)
    assert.equal(result.conflicts[0].code, 'CORE_SELL_VS_SWING_BUY')
    assert.equal(result.conflicts[0].holdingId, HOLDING_A)
    assert.equal(result.legs.length, 2)
    assert.equal(result.legs.some(leg => leg.leg.quantity === '20'), false)
    assert.equal(result.blockedLegs.length, 1)
    assert.equal(result.blockedLegs[0].candidate.sourceLegId, 'syn-coord-source-leg-2')
  })

  await check('N13-a-legacy-core-directive-grants-no-core-authority', 'negative', () => {
    const world = buildWorld({ withRun: false, legacyDirective: 'exit' })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 0)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 1)
  })

  await check('N14-two-roles-on-one-slice-may-not-over-sell-it', 'negative', () => {
    const world = buildWorld({
      coreLegs: [engineLeg({ quantity: '600', amount: '6030' })],
      legacyLegs: [legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
        quantity: '600', price: '10.05', amount: '6030', lotRef: 'syn-coord-lot-1' })],
      lots: [{ id: 'syn-coord-lot-1', quantity: '600' }],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'SLICE_QUANTITY_EXCEEDED'), true)
    assert.equal(has(result.blockers, 'ROLE_QUANTITY_EXCEEDED'), true)
    assert.equal(result.legs.length, 0)
  })

  await check('N15-an-open-reservation-obligation-is-counted-once', 'negative', () => {
    const reservation: AccountReservation = {
      id: 'syn-coord-reservation-1', runId: 'syn-coord-run-1', instanceId: ETF_INSTANCE, status: 'active',
      remainingCash: '0',
      legs: [{ id: 'syn-coord-reserved-leg', instrumentId: ASSET_A, holdingId: HOLDING_A,
        allocationSliceId: SLICE_A, direction: 'sell', quantity: '400', price: '10.05', fee: '0',
        amount: '4020', sourceRef: 'synthetic://reserved/leg' }],
      filledQuantities: {}, settledQuantities: {}, remainingCashByLeg: {}, cancelledLegs: [],
      appliedFillIds: [], createdAt: '2026-11-27T02:10:00.000Z',
      legSources: [{ legId: 'syn-coord-reserved-leg', roleId: ROLE_CORE, sourceLegId: 'syn-coord-reserved-leg',
        sourceRef: 'synthetic://reserved/leg', sourceSha256: hash('synthetic-reserved'), ruleSha256: null,
        parentOrderId: null, lotRef: null }],
    }
    const world = buildWorld({ coreLegs: [engineLeg({ quantity: '300', amount: '3015' })], reservations: [reservation] })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'ROLE_QUANTITY_EXCEEDED'), true)
  })

  await check('N16-a-repurchase-may-not-exceed-the-confirmed-parent-fill', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [
        legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
          quantity: '200', price: '10.05', amount: '2010', lotRef: 'syn-coord-lot-1' }),
        legacyLeg({ id: 'syn-coord-legacy-leg-2', sourceLegId: 'syn-coord-source-leg-2', direction: 'buy',
          quantity: '300', price: '9.95', amount: '2985', parentOrderId: 'syn-coord-parent-1' }),
        legacyLeg({ id: 'syn-coord-legacy-leg-3', sourceLegId: 'syn-coord-source-leg-3', direction: 'buy',
          quantity: '100', price: '9.95', amount: '995', parentOrderId: 'syn-coord-parent-1' }),
      ],
      parentFills: [{ id: 'syn-coord-parent-1', quantity: '300' }],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceLegId === 'syn-coord-source-leg-3')
    assert.ok(blocked, JSON.stringify(result.blockedLegs.map(row => row.candidate.sourceLegId)))
    assert.equal(has(blocked.blockers, 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'), true)
  })

  await check('N17-a-profit-pairing-needs-cost-fee-and-a-target-profit', 'negative', () => {
    const world = buildWorld({ lots: [{ id: 'syn-coord-lot-1', requiredProfitAmount: '0' }] })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked)
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_COST_OR_PROFIT_REQUIRED'), true)
  })

  await check('N18-a-pairing-without-a-real-lot-is-refused', 'negative', () => {
    const world = buildWorld({ lots: [] })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked)
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_EVIDENCE_REQUIRED'), true)
  })

  await check('N19-two-buys-may-not-each-see-the-same-cash', 'negative', () => {
    const world = buildWorld({
      cash: '100',
      coreLegs: [
        engineLeg({ id: 'syn-coord-engine-leg-1', direction: 'buy', quantity: '60', amount: '603', allocationSliceId: null }),
        engineLeg({ id: 'syn-coord-engine-leg-2', direction: 'buy', quantity: '60', amount: '603', allocationSliceId: null }),
      ],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'INSUFFICIENT_UNRESERVED_CASH'), true)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'buy').length, 0)
    assert.equal(result.legs.length, 1)
    assert.equal(result.blockedLegs.filter(row => row.candidate.leg.direction === 'buy').length, 2)
  })

  await check('N20-an-exceeded-strategy-ceiling-blocks-new-risk', 'negative', () => {
    const world = buildWorld({
      quantityA: '1500', coreQuantity: '900', swingQuantity: '600', quantityB: '1250',
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-1', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'STRATEGY_TARGET_CAP_EXCEEDED'), true)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'buy').length, 0)
  })

  await check('N21-an-unknown-valuation-does-not-release-new-risk', 'negative', () => {
    const world = buildWorld({
      withoutValuation: true,
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-1', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'ACCOUNT_RISK_INPUT_INSUFFICIENT'), true)
    assert.equal(has(result.blockers, 'GLOBAL_BUDGET_VALUATION_REQUIRED'), true)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'buy').length, 0)
  })

  await check('N22-an-unreconciled-open-order-does-not-release-the-budget', 'negative', () => {
    const world = buildWorld({ pendingBuyOrder: true })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'UNRECONCILED_EXECUTION_FACTS'), true)
    assert.equal(has(result.blockers, 'RUN_NOT_QUALIFIED'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 0)
    assert.equal(result.status, 'insufficient')
  })

  await check('N23-an-amendment-may-not-change-the-source-identity', 'negative', () => {
    const world = buildWorld()
    const first = coordinateManualPlan(world.input)
    const amended = first.legs.map(leg => leg.sourceKind === 'swing' ? { ...leg, sourceLegId: 'syn-coord-other-leg' } : leg)
    const result = coordinateManualPlan({ ...world.input, amendedLegs: amended })
    assert.equal(has(result.blockers, 'MODIFICATION_IDENTITY_VIOLATION'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'swing').length, 0)
  })

  await check('N24-an-amended-core-leg-needs-the-original-recalculation', 'negative', () => {
    const world = buildWorld()
    const first = coordinateManualPlan(world.input)
    const amended = first.legs.map(leg => leg.sourceKind === 'core'
      ? { ...leg, leg: { ...leg.leg, quantity: '200', amount: '2010' } }
      : leg)
    const result = coordinateManualPlan({ ...world.input, amendedLegs: amended })
    assert.equal(has(result.blockers, 'MODIFICATION_RECALCULATION_REQUIRED'), true)
  })

  await check('N25-an-out-of-range-price-or-quantity-is-refused', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
        quantity: '200', price: '10.05', amount: '9999', lotRef: 'syn-coord-lot-1' })],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked)
    assert.equal(has(blocked.blockers, 'LEGACY_AMOUNT_MISMATCH'), true)
  })

  await check('N26-a-lot-size-violation-is-refused', 'negative', () => {
    const world = buildWorld({
      legacyHoldingId: HOLDING_B,
      legacyRoleId: ROLE_B,
      legacyLegs: [legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'sell',
        quantity: '50', price: '8.05', amount: '402.5', instrumentId: ASSET_B, holdingId: HOLDING_B,
        allocationSliceId: SLICE_B, lotRef: 'syn-coord-lot-1' })],
      lots: [{ id: 'syn-coord-lot-1', holdingId: HOLDING_B, quantity: '50' }],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify(result.blockers))
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_RULE_VIOLATION'), true)
  })

  await check('N27-a-run-that-is-not-succeeded-is-refused', 'negative', () => {
    const failed = buildWorld({ runStatus: 'failed' })
    assert.equal(has(coordinateManualPlan(failed.input).blockers, 'RUN_NOT_SUCCEEDED'), true)
    const expired = buildWorld({ runExpiresAt: '2026-11-27T02:30:00.000Z' })
    assert.equal(has(coordinateManualPlan(expired.input).blockers, 'RUN_EXPIRED'), true)
  })

  await check('N28-a-tampered-run-advice-is-refused', 'negative', () => {
    const world = buildWorld()
    const runs = world.input.runs.map(run => ({ ...run, advice: { ...run.advice!, legs: [] } }))
    const result = coordinateManualPlan({ ...world.input, runs })
    assert.equal(has(result.blockers, 'RUN_ADVICE_TAMPERED'), true)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 0)
  })

  await check('N29-a-stale-role-version-in-the-request-is-refused', 'negative', () => {
    const world = buildWorld({ expectRoleVersion: 5 })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'ROLE_VERSION_CONFLICT'), true)
  })

  await check('N31-a-pending-core-directive-releases-no-new-risk', 'negative', () => {
    const world = buildWorld({
      withRun: false,
      legacyLegs: [legacyLeg({ id: 'syn-coord-legacy-leg-1', sourceLegId: 'syn-coord-source-leg-1', direction: 'buy',
        quantity: '100', price: '9.95', amount: '995', parentOrderId: 'syn-coord-parent-1' })],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'CORE_DIRECTIVE_PENDING'), true)
    assert.equal(result.conflicts.some(row => row.code === 'CORE_DIRECTIVE_PENDING'), true)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'buy').length, 0)
    assert.equal(result.blockedLegs.some(row => row.candidate.sourceKind === 'swing'), true)
  })

  await check('N32-an-unconfirmed-budget-attribution-blocks-new-risk-only', 'negative', () => {
    const world = buildWorld({
      quantityB: '600', sliceBQuantity: '500', unlinkedRoleQuantity: '100',
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-1', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'UNCONFIRMED_BUDGET_ATTRIBUTION'), true)
    assert.equal(has(result.blockers, 'GLOBAL_BUDGET_HEADROOM_UNKNOWN'), true)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'buy').length, 0)
    assert.equal(result.legs.filter(leg => leg.leg.direction === 'sell').length, 1,
      JSON.stringify({ blockers: result.blockers, blocked: result.blockedLegs.map(row => ({ id: row.candidate.sourceLegId, kind: row.candidate.sourceKind, codes: row.blockers })) }))
  })

  await check('N33-one-legacy-broker-order-is-one-obligation', 'negative', () => {
    const leg = (legId: string) => ({ id: legId, instrumentId: ASSET_A, holdingId: HOLDING_A,
      allocationSliceId: SLICE_A, direction: 'sell' as const, quantity: '400', price: '10.05', fee: '0',
      amount: '4020', sourceRef: `synthetic://reserved/${legId}` })
    const reservation = (id: string, legId: string): AccountReservation => ({
      id, runId: 'syn-coord-run-1', instanceId: ETF_INSTANCE, status: 'active', remainingCash: '0',
      legs: [leg(legId)], filledQuantities: {}, settledQuantities: {}, remainingCashByLeg: {},
      cancelledLegs: [], appliedFillIds: [], createdAt: '2026-11-27T02:10:00.000Z',
      legSources: [{ legId, roleId: ROLE_CORE, sourceLegId: legId, sourceRef: `synthetic://reserved/${legId}`,
        sourceSha256: hash('synthetic-reserved'), ruleSha256: null, parentOrderId: null, lotRef: null }],
    })
    const coverage = {
      snapshotId: SNAPSHOT_ID, asOf: '2026-11-27T02:30:00.000Z', consumedFillIds: [],
      rows: [
        { reservationId: 'syn-coord-reservation-1', legId: 'syn-coord-reserved-leg-1', instanceId: ETF_INSTANCE,
          brokerOrderId: 'syn-coord-broker-order-1', eventId: 'syn-coord-event-1', coverageKind: 'open_order' as const,
          coveredGross: '4020', coveredFee: '0', coveredQuantity: '400', occurredAt: '2026-11-27T02:20:00.000Z',
          evidenceRef: 'synthetic://coverage/1' },
        { reservationId: 'syn-coord-reservation-2', legId: 'syn-coord-reserved-leg-2', instanceId: ETF_INSTANCE,
          brokerOrderId: 'syn-coord-broker-order-1', eventId: 'syn-coord-event-2', coverageKind: 'open_order' as const,
          coveredGross: '4020', coveredFee: '0', coveredQuantity: '400', occurredAt: '2026-11-27T02:20:00.000Z',
          evidenceRef: 'synthetic://coverage/2' },
      ],
    }
    const world = buildWorld({
      coreLegs: [engineLeg({ quantity: '100', amount: '1005' })],
      reservations: [reservation('syn-coord-reservation-1', 'syn-coord-reserved-leg-1'),
        reservation('syn-coord-reservation-2', 'syn-coord-reserved-leg-2')],
      cashCoverage: coverage,
    })
    const result = coordinateManualPlan(world.input)
    // One broker order is one obligation: 400 plus the planned 100 stays inside the role.
    assert.equal(has(result.blockers, 'ROLE_QUANTITY_EXCEEDED'), false)
    assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 1)
  })

  await check('N30-a-buy-for-a-new-instrument-keeps-its-missing-role-visible', 'negative', () => {
    const world = buildWorld({
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-1', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null, holdingId: null })],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'core')
    assert.ok(blocked, JSON.stringify(result.blockers))
    assert.equal(has(blocked.blockers, 'CORE_HOLDING_ROLE_UNCONFIRMED'), true)
    assert.equal(result.status, 'insufficient')
  })

  // --------------------------------------------------- the cumulative pairing controls
  const cloneLegacySource = (world: ReturnType<typeof buildWorld>, input: {
    ref: string
    planId: string
    legs: ReturnType<typeof legacyLeg>[]
    parentFills?: LegacyManualPlanSource['parentFills']
    lots?: LegacyManualPlanSource['lots']
    exitAllocations?: LegacyManualPlanSource['exitAllocations']
  }) => {
    const payload = legacyManualPlanSchema.parse({
      ...world.legacySource.payload, sourcePlanId: input.planId,
      sourceRef: input.ref, sourceSha256: hash(input.ref), legs: input.legs,
    })
    const source: LegacyManualPlanSource = {
      ...world.legacySource, payload, payloadHash: hash(payload), ownerRef: `${input.ref}#owner`,
      ...(input.parentFills ? { parentFills: input.parentFills } : {}),
      ...(input.lots ? { lots: input.lots } : {}),
      ...(input.exitAllocations ? { exitAllocations: input.exitAllocations } : {}),
    }
    return { payload, source }
  }
  // The nominal amount of a leg, computed with exact minor units and never with a
  // floating point multiplication.
  const nominalAmount = (quantity: string, price: string): string => {
    const [whole, fraction = ''] = price.split('.')
    const cents = (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0') || '0')) * BigInt(quantity)
    const rest = cents % 100n
    return rest ? `${cents / 100n}.${String(rest).padStart(2, '0')}` : `${cents / 100n}`
  }
  const buyLeg = (id: string, sourceLegId: string, quantity: string, parentOrderId: string) => legacyLeg({
    id, sourceLegId, direction: 'buy', quantity, price: '9.95',
    amount: nominalAmount(quantity, '9.95'), parentOrderId,
  })
  const sellLeg = (id: string, sourceLegId: string, quantity: string, lotRef: string | null) => legacyLeg({
    id, sourceLegId, direction: 'sell', quantity, price: '10.05',
    amount: nominalAmount(quantity, '10.05'), lotRef,
  })
  const withTwoSources = (world: ReturnType<typeof buildWorld>, second: { source: LegacyManualPlanSource; payload: ReturnType<typeof legacyManualPlanSchema.parse> }) => {
    const legacySources = new Map(world.legacySources)
    legacySources.set(second.payload.sourceRef, second.source)
    return {
      ...world.input,
      legacySources,
      request: {
        ...world.input.request,
        legacyPlanRefs: [
          ...world.input.request.legacyPlanRefs,
          { ref: second.payload.sourceRef, sha256: second.source.payloadHash },
        ],
      },
    }
  }

  await check('P11-a-parent-fill-is-consumed-across-two-sources-of-the-same-account', 'positive', () => {
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const second = cloneLegacySource(world, {
      ref: 'synthetic://legacy/plan-2', planId: 'syn-coord-plan-2',
      legs: [buyLeg('syn-coord-legacy-leg-2', 'syn-coord-source-leg-2', '200', 'syn-coord-parent-1')],
    })
    const result = coordinateManualPlan(withTwoSources(world, second))
    const blocked = result.blockedLegs.find(row => row.candidate.sourceLegId === 'syn-coord-source-leg-2')
    assert.ok(blocked, JSON.stringify({ blockers: result.blockers, legs: result.legs.map(leg => leg.sourceLegId) }))
    assert.equal(has(blocked.blockers, 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'), true)
  })

  await check('P12-a-lot-is-consumed-across-two-sources-of-the-same-account', 'positive', () => {
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
    })
    const second = cloneLegacySource(world, {
      ref: 'synthetic://legacy/plan-2', planId: 'syn-coord-plan-2',
      legs: [sellLeg('syn-coord-legacy-leg-2', 'syn-coord-source-leg-2', '200', 'syn-coord-lot-1')],
    })
    const result = coordinateManualPlan(withTwoSources(world, second))
    const blocked = result.blockedLegs.find(row => row.candidate.sourceLegId === 'syn-coord-source-leg-2')
    assert.ok(blocked, JSON.stringify({ blockers: result.blockers, legs: result.legs.map(leg => leg.sourceLegId) }))
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_QUANTITY_INSUFFICIENT'), true)
    // The role and the slice totals do not replace the batch check.
    assert.equal(has(result.blockers, 'ROLE_QUANTITY_EXCEEDED'), false)
    assert.equal(has(result.blockers, 'SLICE_QUANTITY_EXCEEDED'), false)
  })

  await check('P13-the-same-evidence-under-two-order-ids-is-one-parent-fill', 'positive', () => {
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const aliasFill = { accountId: ACCOUNT, roleId: ROLE_SWING, instrumentId: ASSET_A, direction: 'sell' as const,
      quantity: '300', sourceRef: 'synthetic://fill/source', sourceSha256: hash('synthetic-fill-source') }
    const second = cloneLegacySource(world, {
      ref: 'synthetic://legacy/plan-2', planId: 'syn-coord-plan-2',
      legs: [buyLeg('syn-coord-legacy-leg-2', 'syn-coord-source-leg-2', '200', 'syn-coord-parent-2')],
      parentFills: new Map([['syn-coord-parent-2', aliasFill]]),
    })
    const result = coordinateManualPlan(withTwoSources(world, second))
    const blocked = result.blockedLegs.find(row => row.candidate.sourceLegId === 'syn-coord-source-leg-2')
    assert.ok(blocked, JSON.stringify({ blockers: result.blockers, legs: result.legs.map(leg => leg.sourceLegId) }))
    assert.equal(has(blocked.blockers, 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'), true)
  })

  await check('N34-two-contradicting-facts-for-one-order-id-are-refused', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
    })
    const otherFill = { accountId: ACCOUNT, roleId: ROLE_SWING, instrumentId: ASSET_A, direction: 'sell' as const,
      quantity: '300', sourceRef: LEGACY_FILL_OTHER_REF, sourceSha256: LEGACY_FILL_OTHER_SHA }
    const second = cloneLegacySource(world, {
      ref: 'synthetic://legacy/plan-2', planId: 'syn-coord-plan-2',
      legs: [buyLeg('syn-coord-legacy-leg-2', 'syn-coord-source-leg-2', '200', 'syn-coord-parent-1')],
      parentFills: new Map([['syn-coord-parent-1', otherFill]]),
    })
    const result = coordinateManualPlan(withTwoSources(world, second))
    assert.equal(has(result.blockers, 'LEGACY_PARENT_FILL_IDENTITY_CONFLICT'), true)
    assert.equal(result.status, 'insufficient')
  })

  await check('N35-an-accepted-reservation-already-consumed-the-parent-fill', 'negative', () => {
    const reservation: AccountReservation = {
      id: 'syn-coord-reservation-parent', runId: RUN_ID, instanceId: ETF_INSTANCE, status: 'partial',
      remainingCash: '0',
      legs: [{ id: 'syn-coord-reserved-buy', instrumentId: ASSET_A, holdingId: HOLDING_A,
        allocationSliceId: SLICE_A, direction: 'buy', quantity: '300', price: '9.95', fee: '0',
        amount: '2985', sourceRef: 'synthetic://reserved/buy' }],
      filledQuantities: { 'syn-coord-reserved-buy': '250' }, settledQuantities: {}, remainingCashByLeg: {},
      cancelledLegs: [], appliedFillIds: ['syn-coord-fill-1'], createdAt: '2026-11-27T02:10:00.000Z',
      legSources: [{ legId: 'syn-coord-reserved-buy', roleId: ROLE_SWING, sourceLegId: 'syn-coord-source-leg-1',
        sourceRef: 'synthetic://legacy/plan-1', sourceSha256: hash('synthetic-legacy-plan-1'), ruleSha256: null,
        parentOrderId: 'syn-coord-parent-1', lotRef: null }],
    }
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '100', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
      reservations: [reservation],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify({ blockers: result.blockers, legs: result.legs.map(leg => leg.sourceLegId) }))
    assert.equal(has(blocked.blockers, 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'), true)
  })

  await check('N36-a-released-reservation-keeps-the-quantity-that-was-already-filled', 'negative', () => {
    const reservation: AccountReservation = {
      id: 'syn-coord-reservation-parent', runId: RUN_ID, instanceId: ETF_INSTANCE, status: 'released',
      remainingCash: '0',
      legs: [{ id: 'syn-coord-reserved-buy', instrumentId: ASSET_A, holdingId: HOLDING_A,
        allocationSliceId: SLICE_A, direction: 'buy', quantity: '300', price: '9.95', fee: '0',
        amount: '2985', sourceRef: 'synthetic://reserved/buy' }],
      filledQuantities: { 'syn-coord-reserved-buy': '250' }, settledQuantities: {}, remainingCashByLeg: {},
      cancelledLegs: [], appliedFillIds: ['syn-coord-fill-1'], createdAt: '2026-11-27T02:10:00.000Z',
      releasedReason: 'user_cancelled_unsubmitted',
      legSources: [{ legId: 'syn-coord-reserved-buy', roleId: ROLE_SWING, sourceLegId: 'syn-coord-source-leg-1',
        sourceRef: 'synthetic://legacy/plan-1', sourceSha256: hash('synthetic-legacy-plan-1'), ruleSha256: null,
        parentOrderId: 'syn-coord-parent-1', lotRef: null }],
    }
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '60', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
      reservations: [reservation],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify({ blockers: result.blockers, legs: result.legs.map(leg => leg.sourceLegId) }))
    assert.equal(has(blocked.blockers, 'LEGACY_PARENT_FILL_QUANTITY_EXCEEDED'), true)
  })

  await check('N37-a-reservation-without-a-recoverable-source-proof-blocks-the-plan', 'negative', () => {
    const reservation: AccountReservation = {
      id: 'syn-coord-reservation-parent', runId: RUN_ID, instanceId: ETF_INSTANCE, status: 'active',
      remainingCash: '0',
      legs: [{ id: 'syn-coord-reserved-buy', instrumentId: ASSET_A, holdingId: HOLDING_A,
        allocationSliceId: SLICE_A, direction: 'buy', quantity: '300', price: '9.95', fee: '0',
        amount: '2985', sourceRef: 'synthetic://reserved/buy' }],
      filledQuantities: {}, settledQuantities: {}, remainingCashByLeg: {},
      cancelledLegs: [], appliedFillIds: [], createdAt: '2026-11-27T02:10:00.000Z',
      legSources: [{ legId: 'syn-coord-reserved-buy', roleId: ROLE_SWING, sourceLegId: 'syn-coord-source-leg-1',
        sourceRef: 'synthetic://legacy/plan-1', sourceSha256: hash('synthetic-legacy-plan-1'), ruleSha256: null,
        parentOrderId: 'syn-coord-parent-without-source', lotRef: null }],
    }
    const world = buildWorld({
      legacyLegs: [buyLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '100', 'syn-coord-parent-1')],
      coreLegs: [engineLeg({ id: 'syn-coord-engine-leg-buy', direction: 'buy', quantity: '100',
        amount: '1005', allocationSliceId: null })],
      reservations: [reservation],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(has(result.blockers, 'LEGACY_PAIRING_EVIDENCE_REQUIRED'), true)
    assert.equal(result.status, 'insufficient')
  })

  await check('N38-a-profit-pairing-without-the-fixed-allocation-is-refused', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
      exitAllocations: [],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify(result.blockers))
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_ALLOCATION_REQUIRED'), true)
  })

  await check('N39-a-net-proceeds-below-the-fixed-target-is-refused', 'negative', () => {
    // Hand computed: 2010 - 0 fee - 1900 cost - 10 buy fee = 100 net, but the fixed
    // target of that lot is 200. The pairing does not reach the target.
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
      lots: [{ id: 'syn-coord-lot-1', costAmount: '1900', requiredProfitAmount: '200' }],
    })
    const result = coordinateManualPlan(world.input)
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify(result.blockers))
    assert.equal(has(blocked.blockers, 'LEGACY_PROFIT_TARGET_NOT_MET'), true)
  })

  await check('P14-the-fixed-allocation-reaches-the-fixed-target', 'positive', () => {
    // Hand computed: 2010 - 0 fee - 1800 cost - 10 buy fee = 200 net, and the fixed
    // target of that lot is 100. The pairing reaches the target.
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
    })
    const result = coordinateManualPlan(world.input)
    assert.equal(result.status, 'ready', JSON.stringify(result.blockers))
    const swing = result.legs.find(leg => leg.sourceKind === 'swing')!
    assert.equal(swing.leg.quantity, '200')
  })

  await check('N40-an-amendment-may-not-change-the-slice-the-instrument-the-direction-or-the-leg', 'negative', () => {
    const world = buildWorld()
    const first = coordinateManualPlan(world.input)
    const core = first.legs.find(leg => leg.sourceKind === 'core')!
    const variants: Array<{ label: string; leg: typeof core }> = [
      { label: 'allocationSliceId', leg: { ...core, leg: { ...core.leg, allocationSliceId: SLICE_B } } },
      { label: 'instrumentId', leg: { ...core, leg: { ...core.leg, instrumentId: ASSET_B } } },
      { label: 'direction', leg: { ...core, leg: { ...core.leg, direction: 'buy' } } },
      { label: 'leg.id', leg: { ...core, leg: { ...core.leg, id: 'syn-coord-other-leg-id' } } },
      { label: 'leg.sourceRef', leg: { ...core, leg: { ...core.leg, sourceRef: 'synthetic://engine/forged' } } },
    ]
    for (const variant of variants) {
      const amended = first.legs.map(leg => leg.sourceKind === 'core' ? variant.leg : leg)
      const result = coordinateManualPlan({ ...world.input, amendedLegs: amended })
      assert.equal(has(result.blockers, 'MODIFICATION_IDENTITY_VIOLATION'), true,
        `${variant.label} must not be exchangeable: ${JSON.stringify(result.blockers)}`)
      assert.equal(result.legs.filter(leg => leg.sourceKind === 'core').length, 0)
    }
  })

  await check('P15-an-unrelated-source-never-blocks-an-ordinary-plan', 'positive', () => {
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
    })
    const broken = cloneLegacySource(world, {
      ref: 'synthetic://legacy/broken', planId: 'syn-coord-broken-plan',
      legs: [sellLeg('syn-coord-broken-leg', 'syn-coord-broken-source-leg', '200', 'syn-coord-broken-lot')],
      lots: new Map([['syn-coord-broken-lot', { holdingId: HOLDING_A, quantity: '200', costAmount: '1800',
        feeAmount: '10', requiredProfitAmount: '100', sourceRef: 'synthetic://lot/unverified',
        sourceSha256: hash('synthetic-lot-unverified') }]]),
    })
    const legacySources = new Map(world.legacySources)
    legacySources.set(broken.payload.sourceRef, broken.source)
    // The plan uses the healthy source only. The broken source does not block it.
    const ordinary = coordinateManualPlan({ ...world.input, legacySources })
    assert.equal(ordinary.status, 'ready', JSON.stringify(ordinary.blockers))
    // The plan that uses the broken source is refused with its own reason.
    const brokenPlan = coordinateManualPlan({ ...world.input, legacySources, request: {
      ...world.input.request,
      legacyPlanRefs: [{ ref: broken.payload.sourceRef, sha256: broken.source.payloadHash }],
    } })
    assert.equal(has(brokenPlan.blockers, 'LEGACY_LOT_SOURCE_NOT_VERIFIED'), true, JSON.stringify(brokenPlan.blockers))
  })

  await check('N41-an-amended-source-leg-may-not-change-its-quantity-away-from-the-fixed-allocation', 'negative', () => {
    const world = buildWorld({
      legacyLegs: [sellLeg('syn-coord-legacy-leg-1', 'syn-coord-source-leg-1', '200', 'syn-coord-lot-1')],
    })
    const first = coordinateManualPlan(world.input)
    const swing = first.legs.find(leg => leg.sourceKind === 'swing')!
    const amended = first.legs.map(leg => leg.sourceKind === 'swing'
      ? { ...leg, leg: { ...leg.leg, quantity: '100', amount: '1005' } } : leg)
    const result = coordinateManualPlan({ ...world.input, amendedLegs: amended })
    const blocked = result.blockedLegs.find(row => row.candidate.sourceKind === 'swing')
    assert.ok(blocked, JSON.stringify(result.blockers))
    assert.equal(has(blocked.blockers, 'LEGACY_LOT_ALLOCATION_QUANTITY_MISMATCH'), true)
  })
  await check('N42-source-facts-are-strict-at-runtime-not-only-types', 'negative', () => {
    for(const kind of ['lot','parent','allocation'] as const){
      const world=buildWorld()
      if(kind==='lot'){
        const [key,value]=[...world.legacySource.lots][0]
        ;(world.legacySource.lots as Map<string,any>).set(key,{...value,unexpectedField:true})
      }else if(kind==='parent'){
        const [key,value]=[...world.legacySource.parentFills][0]
        const malformed:any={...value};delete malformed.sourceSha256
        ;(world.legacySource.parentFills as Map<string,any>).set(key,malformed)
      }else{
        const [key,value]=[...world.legacySource.exitAllocations!][0]
        ;(world.legacySource.exitAllocations as Map<string,any>).set(key,{...value,unexpectedField:true})
      }
      const result=coordinateManualPlan(world.input)
      assert.notEqual(result.status,'ready',kind)
      assert.ok(result.blockers.some(code=>/EVIDENCE_INVALID|ALLOCATION_INVALID/.test(code)),JSON.stringify(result.blockers))
    }
  })
  const pairingReservation=(status:AccountReservation['status']='partial'):AccountReservation=>({
    id:'synthetic-persisted-pairing',runId:'synthetic-old-run',instanceId:ETF_INSTANCE,status,remainingCash:'0',
    legs:[{id:'old-buy',instrumentId:ASSET_A,holdingId:HOLDING_A,allocationSliceId:SLICE_A,direction:'buy',
      quantity:'300',price:'9.95',fee:'0',amount:'2985',sourceRef:'synthetic-old-source'}],
    filledQuantities:{'old-buy':'250'},settledQuantities:{},remainingCashByLeg:{},cancelledLegs:[],appliedFillIds:[],
    createdAt:'2026-11-27T02:00:00Z',legSources:[{legId:'old-buy',roleId:ROLE_SWING,sourceLegId:'old-leg',
      sourceRef:'synthetic-old-source',sourceSha256:hash('synthetic-old-source'),ruleSha256:null,
      parentOrderId:'removed-order-id',lotRef:null,pairingEvidence:{parentFill:{parentOrderId:'removed-order-id',quantity:'300',
        sourceRef:'synthetic://fill/source',sourceSha256:hash('synthetic-fill-source')}}}],
  })
  await check('P16-persisted-pairing-proof-survives-source-removal-and-aliases', 'positive', () => {
    const world=buildWorld()
    const ledger=buildLegacyPairingLedger({sources:new Map(),accountId:ACCOUNT,verifiedArtifacts:world.input.sources.verifiedArtifacts})
    const reservation=pairingReservation('settled')
    const usage=legacyReservationPairingUsage({reservations:[reservation],ledger})
    assert.deepEqual(usage.blockers,[])
    assert.deepEqual([...usage.parentUsed.values()],[units('250')],'settlement releases only the unfilled remainder')
    const aliased=buildLegacyPairingLedger({sources:world.legacySources,accountId:ACCOUNT,verifiedArtifacts:world.input.sources.verifiedArtifacts})
    const oldUse=legacyReservationPairingUsage({reservations:[reservation],ledger:aliased})
    assert.deepEqual(oldUse.blockers,[])
    assert.equal([...oldUse.parentUsed.keys()][0],[...aliased.parentFills.keys()][0],'an old id and a current alias share one economic fact')
    const broken=structuredClone(reservation)
    broken.legSources![0].pairingEvidence!.parentFill!.quantity='999'
    assert.ok(legacyReservationPairingUsage({reservations:[broken],ledger:aliased}).blockers.includes('LEGACY_PARENT_FILL_IDENTITY_CONFLICT'))
    delete broken.legSources![0].pairingEvidence
    assert.ok(legacyReservationPairingUsage({reservations:[broken],ledger:aliased}).blockers.includes('LEGACY_PAIRING_EVIDENCE_REQUIRED'))
  })
  await check('P17-unresolved-old-pairing-does-not-block-an-unrelated-core-reduction', 'positive', () => {
    const world=buildWorld()
    const old=pairingReservation('settled');delete old.legSources![0].pairingEvidence
    const result=coordinateManualPlan({...world.input,reservations:[old],request:{...world.input.request,legacyPlanRefs:[]}})
    assert.equal(result.status,'ready',JSON.stringify(result.blockers))
    assert.equal(result.legs.length,1);assert.equal(result.legs[0].sourceKind,'core');assert.equal(result.legs[0].leg.direction,'sell')
  })
  await check('P18-a-local-leg-id-may-repeat-in-two-distinct-fixed-sources', 'positive', () => {
    const world=buildWorld()
    const lot=[...world.legacySource.lots.values()][0]
    const allocation=[...world.legacySource.exitAllocations!.values()][0]
    const lotRef='synthetic-second-lot',proofRef='synthetic-second-lot-proof',allocationRef='synthetic-second-allocation-proof'
    ;(world.input.sources.verifiedArtifacts as Map<string,string>).set(proofRef,hash(proofRef))
    ;(world.input.sources.verifiedArtifacts as Map<string,string>).set(allocationRef,hash(allocationRef))
    const second=cloneLegacySource(world,{ref:'synthetic-second-plan',planId:'synthetic-second-plan',
      legs:[sellLeg('synthetic-second-leg','syn-coord-source-leg-1','200',lotRef)],
      lots:new Map([[lotRef,{...lot,sourceRef:proofRef,sourceSha256:hash(proofRef)}]]),
      exitAllocations:new Map([['syn-coord-source-leg-1',{...allocation,lotRef,sourceRef:allocationRef,sourceSha256:hash(allocationRef)}]])})
    const result=coordinateManualPlan(withTwoSources(world,second))
    assert.equal(result.status,'ready',JSON.stringify(result.blockers))
    assert.equal(result.legs.filter(leg=>leg.sourceKind==='swing').length,2)
  })
  await check('N43-an-existing-account-fill-cannot-contradict-the-sealed-parent', 'negative', () => {
    const world=buildWorld({legacyLegs:[buyLeg('legacy-rebuy','legacy-rebuy-source','100','syn-coord-parent-1')],
      coreLegs:[engineLeg({direction:'buy',quantity:'100',amount:'1005',allocationSliceId:null})]})
    const fact={brokerExecutionId:'syn-coord-parent-1',eventType:'fill',instrumentId:ASSET_A,direction:'sell',
      quantity:'300',reservationId:null,legId:null}
    assert.equal(coordinateManualPlan({...world.input,confirmedExecutions:[fact]}).status,'ready')
    for(const bad of [{...fact,quantity:'299'},{...fact,direction:'buy'},{...fact,instrumentId:ASSET_B}]){
      const result=coordinateManualPlan({...world.input,confirmedExecutions:[bad]})
      assert.notEqual(result.status,'ready')
      assert.ok(result.blockers.includes('LEGACY_PARENT_FILL_ACCOUNT_FACT_MISMATCH'),JSON.stringify(result.blockers))
    }
  })
} finally {
  const positive = checks.filter(item => item.kind === 'positive')
  const negative = checks.filter(item => item.kind === 'negative')
  const summary = {
    inputKind: 'synthetic_engineering_controls_only',
    realAccountForwardProof: false,
    note: 'Synthetic controls only. This file does not prove a real account, deployment or human acceptance.',
    total: checks.length,
    positiveTotal: positive.length,
    negativeTotal: negative.length,
    passed: checks.filter(item => item.status === 'passed').length,
    failed: checks.filter(item => item.status === 'failed').length,
    checks,
  }
  mkdirSync('/work/results', { recursive: true })
  writeFileSync('/work/results/sb-coordination-summary.json', `${JSON.stringify(summary, null, 2)}\n`)
  console.log(`SB-COORDINATION-SUMMARY total=${summary.total} positive=${positive.length} negative=${negative.length} passed=${summary.passed} failed=${summary.failed}`)
  if (summary.failed > 0) process.exitCode = 1
}

