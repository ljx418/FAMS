import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { hash, policySchema, snapshotSchema, type Snapshot } from '../../src/platform/account-context/contracts.js'
import {
  prepareRoleAllocation,
  projectRoleAllocation,
  roleAllocationContentHash,
  validateRoleAllocation,
} from '../../src/platform/account-context/roleAllocation.js'
import type { AccountContext } from '../../src/platform/account-context/repository.js'
import type { StrategyInstance } from '../../src/platform/account-context/instances.js'
import type {
  AccountReservation,
  RoleAllocationRow,
  RoleAllocationSet,
} from '../../src/platform/account-context/coreSwingContracts.js'

// Synthetic engineering controls only. Nothing here reads a real account, a business
// database or a research artefact, and nothing here proves a real account outcome.
if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1'
  || process.env.DATABASE_URL !== 'file:/work/candidate/test.db') throw Error('ISOLATION_REQUIRED')

const PRINCIPAL = 'syn-role-principal'
const ACCOUNT = 'syn-role-account'
const SNAPSHOT_ID = 'syn-role-snapshot'
const HOLDING_A = 'syn-holding-a'
const HOLDING_B = 'syn-holding-b'
const HOLDING_C = 'syn-holding-c'
const SOURCE_REF = 'synthetic://roles/source'
const SOURCE_SHA = hash('synthetic-role-source')
const NOW = new Date('2026-11-27T10:00:00.000Z')
const LATER = new Date('2026-11-27T11:00:00.000Z')

const snapshot: Snapshot = snapshotSchema.parse({
  schemaVersion: 'fams.account-snapshot.v1',
  snapshotId: SNAPSHOT_ID,
  principalId: PRINCIPAL,
  accountId: ACCOUNT,
  accountGroup: 'tonghuashun',
  currency: 'CNY',
  asOf: '2026-11-20T00:00:00.000Z',
  recordedAt: '2026-11-20T00:05:00.000Z',
  sourceSetSha256: hash('synthetic-role-snapshot-source'),
  holdings: [
    { holdingId: HOLDING_A, version: 1, assetId: 'syn-asset-a', symbol: '600000', market: 'CN', currency: 'CNY',
      quantity: '1000', sellableQuantity: '1000', frozenQuantity: null, costAmount: '900',
      sourceRef: 'synthetic://snapshot/600000', asOf: '2026-11-20T00:00:00.000Z' },
    { holdingId: HOLDING_B, version: 3, assetId: 'syn-asset-b', symbol: '512880', market: 'CN', currency: 'CNY',
      quantity: '500', sellableQuantity: '500', frozenQuantity: null, costAmount: '450',
      sourceRef: 'synthetic://snapshot/512880', asOf: '2026-11-20T00:00:00.000Z' },
    { holdingId: HOLDING_C, version: 1, assetId: 'syn-asset-c', symbol: '513100', market: 'CN', currency: 'CNY',
      quantity: '200', sellableQuantity: '200', frozenQuantity: null, costAmount: '180',
      sourceRef: 'synthetic://snapshot/513100', asOf: '2026-11-20T00:00:00.000Z' },
  ],
  cash: { availableAmount: '1000', frozenAmount: '0', inTransitAmount: '0',
    asOf: '2026-11-20T00:00:00.000Z', sourceRef: 'synthetic://cash' },
  pendingOrders: [],
  confirmedInputReceiptRef: 'synthetic://receipt/role',
})

const policy = policySchema.parse({
  policyId: 'syn-policy-1', policyVersion: 1, policyHash: hash('synthetic-policy'), accountId: ACCOUNT,
  basketId: 'syn-basket-1', strategyKey: 'industry_etf_rotation_cn', releaseId: 'syn-release-1',
  activeStageId: null,
  constraints: { weights: null, terminalWeights: null, driftThresholdPercentagePoints: 5,
    maxSingleAmount: '1000', maxBatchAmount: '1000', cashCapacity: '1000', maxLossPercent: 20,
    instrumentCaps: [], frequency: 'daily', ruleSha256: hash('synthetic-rule'), registrySha256: null },
  activatedAt: null, humanReceiptRef: null,
})

const instance = (instanceId: string, strategyKey: StrategyInstance['strategyKey'], retired: boolean): StrategyInstance =>
  ({ instanceId, basketId: strategyKey === 'industry_etf_rotation_cn' ? 'syn-basket-1' : 'syn-basket-2',
    strategyKey, policyVersion: 1, policy, retired })

const baseContext = (): AccountContext => ({
  revision: 1, snapshotVersion: 1, policyVersion: 1, sliceVersion: 1,
  snapshot, policy: null, assignment: null,
  instances: {
    'syn-instance-live': instance('syn-instance-live', 'industry_etf_rotation_cn', false),
    'syn-instance-retired': instance('syn-instance-retired', 'industry_etf_rotation_cn', true),
  },
  managedSlices: [
    { sliceId: 'syn-slice-1', holdingId: HOLDING_B, accountId: ACCOUNT, basketId: 'syn-basket-1',
      strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: '400', expectedHoldingVersion: 3,
      sourceRef: 'synthetic://slice/1', instanceId: 'syn-instance-live',
      managedEffectiveFrom: '2026-11-20T00:00:00.000Z' },
    { sliceId: 'syn-slice-retired', holdingId: HOLDING_C, accountId: ACCOUNT, basketId: 'syn-basket-1',
      strategyKey: 'industry_etf_rotation_cn', allocatedQuantity: '100', expectedHoldingVersion: 1,
      sourceRef: 'synthetic://slice/retired', instanceId: 'syn-instance-retired',
      managedEffectiveFrom: '2026-11-20T00:00:00.000Z' },
    { sliceId: 'syn-slice-bad', holdingId: HOLDING_C, accountId: ACCOUNT, basketId: 'syn-basket-1',
      strategyKey: 'permanent_portfolio', allocatedQuantity: '100', expectedHoldingVersion: 1,
      sourceRef: 'synthetic://slice/bad', instanceId: 'syn-instance-live',
      managedEffectiveFrom: '2026-11-20T00:00:00.000Z' },
  ],
  roleVersion: 0,
  roleAllocationSet: null,
})

const roleRow = (over: Partial<RoleAllocationRow> & { roleId: string; holdingId: string; quantity: string }): RoleAllocationRow => ({
  expectedHoldingVersion: 1, role: 'core', budgetStrategyKey: 'permanent_portfolio',
  managementState: 'legacy', managedSliceId: null, policyRef: null, policySha256: null,
  ...over,
})

const roleSet = (rows: RoleAllocationRow[], over: Partial<RoleAllocationSet> = {}): RoleAllocationSet => ({
  schemaVersion: 'fams.role-allocation.v1',
  accountId: ACCOUNT,
  sourceSnapshotId: SNAPSHOT_ID,
  expectedRoleVersion: 0,
  reason: 'synthetic role allocation control',
  sourceRef: SOURCE_REF,
  sourceSha256: SOURCE_SHA,
  rows,
  ...over,
})

const reservation = (over: Partial<AccountReservation> = {}): AccountReservation => ({
  id: 'syn-reservation-1', runId: 'syn-run-1', status: 'active', remainingCash: '0',
  legs: [{ id: 'syn-leg-1', instrumentId: 'syn-asset-a', holdingId: HOLDING_A, allocationSliceId: null,
    direction: 'sell', quantity: '300', price: '10', fee: '0', amount: '3000', sourceRef: 'synthetic://leg/1' }],
  filledQuantities: { 'syn-leg-1': '100' }, settledQuantities: {}, remainingCashByLeg: { 'syn-leg-1': '0' },
  cancelledLegs: [], appliedFillIds: ['syn-fill-1'], createdAt: '2026-11-20T00:00:00.000Z',
  ...over,
})

const roleBoundReservation = (over: Partial<AccountReservation> = {}): AccountReservation => reservation({
  legSources: [{ legId: 'syn-leg-1', roleId: 'r-live', sourceLegId: 'syn-leg-1', sourceRef: 'synthetic://leg/1',
    sourceSha256: hash('synthetic-leg-source'), ruleSha256: null, parentOrderId: null, lotRef: null }],
  ...over,
})

const sliceBoundReservation = (over: Partial<AccountReservation> = {}): AccountReservation => reservation({
  legs: [{ id: 'syn-leg-1', instrumentId: 'syn-asset-b', holdingId: HOLDING_B, allocationSliceId: 'syn-slice-1',
    direction: 'sell', quantity: '250', price: '10', fee: '0', amount: '2500', sourceRef: 'synthetic://leg/1' }],
  filledQuantities: {}, appliedFillIds: [],
  ...over,
})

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

const rejects = (code: string, work: () => unknown) => {
  let thrown: unknown = null
  try { work() } catch (error) { thrown = error }
  assert.notEqual(thrown, null, `expected ${code} to be rejected`)
  const message = thrown instanceof Error ? thrown.message : String(thrown)
  assert.ok(message.startsWith(code), `expected ${code}, received ${message}`)
  return message
}

const holdingOf = (projection: ReturnType<typeof projectRoleAllocation>, holdingId: string) => {
  const row = projection.holdings.find(item => item.holdingId === holdingId)
  assert.ok(row, `missing holding projection ${holdingId}`)
  return row
}

const minimalRows = (): RoleAllocationRow[] => [
  roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', role: 'core',
    budgetStrategyKey: 'permanent_portfolio', managementState: 'legacy' }),
  roleRow({ roleId: 'r-swing', holdingId: HOLDING_A, quantity: '300', role: 'swing',
    budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'legacy' }),
]

try {
  // ---------------------------------------------------------------- positive controls
  await check('P01-minimal-1000-core-600-swing-300-unassigned-100', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet(minimalRows())
    const validated = validateRoleAllocation(set, ctx)
    assert.equal(validated.rows.length, 2)
    // The projection reads the effective (confirmed) role set, not a draft.
    const stored = prepareRoleAllocation(set, ctx, NOW)
    const projection = projectRoleAllocation(
      { ...ctx, roleVersion: stored.state.version, roleAllocationSet: stored.state })
    const holding = holdingOf(projection, HOLDING_A)
    assert.equal(holding.quantity, '1000')
    assert.equal(holding.managedQuantity, '0')
    assert.equal(holding.roleUnmanagedQuantity, '900')
    assert.equal(holding.unassignedQuantity, '100')
    // The 100 unassigned shares are not covered by a formal slice or by a role with a
    // budget key, so they stay an unknown budget attribution.
    assert.equal(holding.unconfirmedBudgetQuantity, '100')
    assert.equal(projection.unconfirmedBudgetAttribution, true)
    assert.ok(projection.blockers.includes('UNCONFIRMED_BUDGET_ATTRIBUTION'))
    assert.deepEqual(holding.segments, [
      { roleId: 'r-core', sliceId: null, strategyKey: 'permanent_portfolio', quantity: '600' },
      { roleId: 'r-swing', sliceId: null, strategyKey: 'industry_etf_rotation_cn', quantity: '300' },
      { roleId: null, sliceId: null, strategyKey: null, quantity: '100' },
    ])
    assert.equal(holding.segments.reduce((sum, segment) => sum + Number(segment.quantity), 0), 1000)
  })

  await check('P02-managed-link-and-unmanaged-difference-set', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '400',
        role: 'core', budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'managed',
        managedSliceId: 'syn-slice-1' }),
      roleRow({ roleId: 'r-rest', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '100',
        role: 'swing', budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'transition' }),
    ])
    validateRoleAllocation(set, ctx)
    const stored = prepareRoleAllocation(set, ctx, NOW)
    const holding = holdingOf(
      projectRoleAllocation({ ...ctx, roleVersion: stored.state.version, roleAllocationSet: stored.state }), HOLDING_B)
    assert.equal(holding.quantity, '500')
    assert.equal(holding.managedQuantity, '400')
    assert.equal(holding.roleUnmanagedQuantity, '100')
    assert.equal(holding.unassignedQuantity, '0')
    assert.equal(holding.unconfirmedBudgetQuantity, '0')
    assert.deepEqual(holding.segments, [
      { roleId: 'r-managed', sliceId: 'syn-slice-1', strategyKey: 'industry_etf_rotation_cn', quantity: '400' },
      { roleId: 'r-rest', sliceId: null, strategyKey: 'industry_etf_rotation_cn', quantity: '100' },
    ])
  })

  await check('P03-same-economic-content-is-idempotent', 'positive', () => {
    const ctx = baseContext()
    const first = prepareRoleAllocation(roleSet(minimalRows()), ctx, NOW)
    assert.equal(first.reused, false)
    assert.equal(first.state.version, 1)
    assert.ok(first.history)
    const after: AccountContext = { ...ctx, roleVersion: first.state.version, roleAllocationSet: first.state }
    const again = prepareRoleAllocation(
      roleSet(minimalRows(), { expectedRoleVersion: 1, reason: 'a different audit reason' }), after, LATER)
    assert.equal(again.reused, true)
    assert.equal(again.history, null)
    assert.equal(again.state.version, 1)
    assert.equal(again.state.effectiveAt, first.state.effectiveAt)
    assert.equal(again.state.contentHash, first.state.contentHash)
  })

  await check('P04-new-content-creates-next-version-and-history', 'positive', () => {
    const ctx = baseContext()
    const first = prepareRoleAllocation(roleSet(minimalRows()), ctx, NOW)
    const after: AccountContext = { ...ctx, roleVersion: first.state.version, roleAllocationSet: first.state }
    const changed = roleSet([...minimalRows(), roleRow({ roleId: 'r-extra', holdingId: HOLDING_A, quantity: '100',
      role: 'swing', budgetStrategyKey: 'dividend_low_vol_cn', managementState: 'legacy' })],
      { expectedRoleVersion: 1 })
    const second = prepareRoleAllocation(changed, after, LATER)
    assert.equal(second.reused, false)
    assert.equal(second.state.version, 2)
    assert.equal(second.state.effectiveAt, LATER.toISOString())
    assert.ok(second.history)
    assert.match(second.history.id, /^[a-f0-9]{64}$/)
    assert.notEqual(second.history.id, first.history!.id)
    const deterministic = prepareRoleAllocation(changed, after, LATER)
    assert.equal(deterministic.history!.id, second.history!.id)
  })

  await check('P05-context-is-never-written-by-validation-prepare-or-project', 'positive', () => {
    const ctx = baseContext()
    const before = hash(ctx)
    const snapshotBefore = JSON.stringify(ctx.snapshot)
    validateRoleAllocation(roleSet(minimalRows()), ctx)
    prepareRoleAllocation(roleSet(minimalRows()), ctx, NOW)
    projectRoleAllocation(ctx)
    assert.equal(hash(ctx), before)
    assert.equal(JSON.stringify(ctx.snapshot), snapshotBefore)
    assert.equal(ctx.snapshot!.cash.availableAmount, '1000')
    assert.equal(ctx.snapshot!.holdings[0].costAmount, '900')
    assert.equal(ctx.roleVersion, 0)
  })

  await check('P06-old-role-id-may-be-reused-on-the-same-holding', 'positive', () => {
    const ctx = baseContext()
    const stored = prepareRoleAllocation(roleSet([
      roleRow({ roleId: 'r-old', holdingId: HOLDING_A, quantity: '600', budgetStrategyKey: 'permanent_portfolio' }),
    ]), ctx, NOW)
    const after: AccountContext = { ...ctx, roleVersion: stored.state.version, roleAllocationSet: stored.state }
    validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-old', holdingId: HOLDING_A, quantity: '400', budgetStrategyKey: 'permanent_portfolio' }),
    ], { expectedRoleVersion: 1 }), after)
  })

  await check('P07-verified-policy-source-is-accepted', 'positive', () => {
    const ctx = baseContext()
    const policySha = hash('synthetic-policy-source')
    const set = roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', budgetStrategyKey: 'permanent_portfolio',
        policyRef: 'syn-policy-ref', policySha256: policySha }),
    ])
    validateRoleAllocation(set, ctx, { verifiedPolicies: new Map([['syn-policy-ref', policySha]]) })
  })

  await check('P08-role-bound-sell-obligation-keeps-the-open-quantity', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet([
      roleRow({ roleId: 'r-live', holdingId: HOLDING_A, quantity: '200', budgetStrategyKey: 'permanent_portfolio' }),
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', role: 'swing',
        budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ])
    // 300 ordered, 100 already filled, so exactly 200 stays open.
    validateRoleAllocation(set, ctx, { reservations: [roleBoundReservation()] })
  })

  await check('P09-slice-bound-legacy-obligation-keeps-the-slice-quantity', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '400',
        budgetStrategyKey: 'industry_etf_rotation_cn', managementState: 'managed', managedSliceId: 'syn-slice-1' }),
    ])
    validateRoleAllocation(set, ctx, { reservations: [sliceBoundReservation()] })
  })

  await check('P10-released-reservation-frees-the-obligation', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet([roleRow({ roleId: 'r-live', holdingId: HOLDING_A, quantity: '100' })])
    validateRoleAllocation(set, ctx, { reservations: [roleBoundReservation({ status: 'released' })] })
  })

  await check('P13-unroled-formal-residual-covers-legacy-sell-without-forced-role-attribution', 'positive', () => {
    const ctx = baseContext()
    const set=roleSet([roleRow({roleId:'r-managed',holdingId:HOLDING_B,expectedHoldingVersion:3,quantity:'100',
      budgetStrategyKey:'industry_etf_rotation_cn',managedSliceId:'syn-slice-1'})])
    validateRoleAllocation(set,ctx,{reservations:[sliceBoundReservation()]})
    const projection=projectRoleAllocation({...ctx,roleAllocationSet:prepareRoleAllocation(set,ctx,NOW).state,roleVersion:1})
    assert.deepEqual(projection.holdings.find(row=>row.holdingId===HOLDING_B)!.segments.map(row=>[row.roleId,row.quantity]),
      [['r-managed','100'],[null,'300'],[null,'100']])
  })

  await check('P14-cancelled-and-fully-filled-legs-do-not-retain-an-active-role', 'positive', () => {
    for(const reservation of [roleBoundReservation({cancelledLegs:['syn-leg-1']}),
      roleBoundReservation({status:'partial',filledQuantities:{'syn-leg-1':'300'}})]){
      validateRoleAllocation(roleSet([]),baseContext(),{reservations:[reservation]})
    }
  })

  await check('P11-budget-null-row-stays-unknown', 'positive', () => {
    const ctx = baseContext()
    const stored = prepareRoleAllocation(roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', role: 'core',
        budgetStrategyKey: 'permanent_portfolio' }),
      roleRow({ roleId: 'r-swing', holdingId: HOLDING_A, quantity: '300', role: 'swing',
        budgetStrategyKey: 'industry_etf_rotation_cn' }),
      roleRow({ roleId: 'r-unknown', holdingId: HOLDING_A, quantity: '100', role: null,
        budgetStrategyKey: null, managementState: 'unassigned' }),
    ]), ctx, NOW)
    const after: AccountContext = { ...ctx, roleVersion: stored.state.version, roleAllocationSet: stored.state }
    const projection = projectRoleAllocation(after)
    const holding = holdingOf(projection, HOLDING_A)
    // Everything else is budget attributed, so only the 100 null-budget shares are unknown.
    assert.equal(holding.unassignedQuantity, '0')
    assert.equal(holding.unconfirmedBudgetQuantity, '100')
    assert.equal(projection.unconfirmedBudgetAttribution, true)
    assert.ok(projection.blockers.includes('UNCONFIRMED_BUDGET_ATTRIBUTION'))
  })

  await check('P12-account-without-roles-still-projects-managed-and-unknown', 'positive', () => {
    const ctx = baseContext()
    const projection = projectRoleAllocation(ctx)
    assert.equal(projection.roleVersion, 0)
    assert.deepEqual(projection.rows, [])
    const holding = holdingOf(projection, HOLDING_B)
    assert.equal(holding.managedQuantity, '400')
    assert.equal(holding.unassignedQuantity, '100')
    assert.equal(holding.unconfirmedBudgetQuantity, '100')
    assert.equal(projection.unconfirmedBudgetAttribution, true)
  })

  // ---------------------------------------------------------------- negative controls
  await check('P15-the-historical-identity-of-an-accepted-reservation-survives-a-retired-instance', 'positive', () => {
    const ctx = baseContext()
    const set = roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_C, quantity: '100', managementState: 'managed',
        managedSliceId: 'syn-slice-retired', budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ])
    const accepted: AccountReservation = {
      id: 'syn-reservation-history', runId: 'syn-run-1', status: 'settled', remainingCash: '0',
      legs: [{ id: 'syn-leg-1', instrumentId: 'syn-asset-c', holdingId: HOLDING_C, allocationSliceId: null,
        direction: 'sell', quantity: '50', price: '10', fee: '0', amount: '500', sourceRef: 'synthetic://leg/1' }],
      filledQuantities: { 'syn-leg-1': '50' }, settledQuantities: { 'syn-leg-1': '50' },
      remainingCashByLeg: { 'syn-leg-1': '0' }, cancelledLegs: [], appliedFillIds: ['syn-fill-1'],
      createdAt: '2026-11-20T00:00:00.000Z',
      legSources: [{ legId: 'syn-leg-1', roleId: 'r-managed', sourceLegId: 'syn-leg-1', sourceRef: 'synthetic://leg/1',
        sourceSha256: hash('synthetic-leg-source'), ruleSha256: null, parentOrderId: null, lotRef: null }],
    }
    // Without the accepted fact the retired instance still blocks the role.
    rejects('ROLE_MANAGED_INSTANCE_RETIRED', () => validateRoleAllocation(set, ctx, { reservations: [accepted] }))
    const validated = validateRoleAllocation(set, ctx, { reservations: [accepted], historicalRoleIds: new Set(['r-managed']) })
    assert.equal(validated.rows.length, 1)
    assert.equal(validated.rows[0].roleId, 'r-managed')
  })

  await check('P16-the-historical-identity-of-an-accepted-reservation-survives-a-withdrawn-policy-source', 'positive', () => {
    const ctx = baseContext()
    const policySha = hash('synthetic-policy-source')
    const set = roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', policyRef: 'syn-policy-ref',
        policySha256: policySha }),
    ])
    const accepted: AccountReservation = {
      id: 'syn-reservation-history', runId: 'syn-run-1', status: 'settled', remainingCash: '0',
      legs: [{ id: 'syn-leg-1', instrumentId: 'syn-asset-a', holdingId: HOLDING_A, allocationSliceId: null,
        direction: 'sell', quantity: '50', price: '10', fee: '0', amount: '500', sourceRef: 'synthetic://leg/1' }],
      filledQuantities: { 'syn-leg-1': '50' }, settledQuantities: { 'syn-leg-1': '50' },
      remainingCashByLeg: { 'syn-leg-1': '0' }, cancelledLegs: [], appliedFillIds: ['syn-fill-1'],
      createdAt: '2026-11-20T00:00:00.000Z',
      legSources: [{ legId: 'syn-leg-1', roleId: 'r-core', sourceLegId: 'syn-leg-1', sourceRef: 'synthetic://leg/1',
        sourceSha256: hash('synthetic-leg-source'), ruleSha256: null, parentOrderId: null, lotRef: null }],
    }
    rejects('POLICY_SOURCE_NOT_VERIFIED', () => validateRoleAllocation(set, ctx, { reservations: [accepted] }))
    const validated = validateRoleAllocation(set, ctx, { reservations: [accepted], historicalRoleIds: new Set(['r-core']) })
    assert.equal(validated.rows.length, 1)
    assert.equal(validated.rows[0].policyRef, 'syn-policy-ref')
  })

  await check('N01-over-allocation-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_QUANTITY_EXCEEDED', () => validateRoleAllocation(roleSet([
      ...minimalRows(),
      roleRow({ roleId: 'r-extra', holdingId: HOLDING_A, quantity: '200', role: 'swing',
        budgetStrategyKey: 'dividend_low_vol_cn' }),
    ]), ctx))
  })

  await check('N02-duplicate-role-id-is-rejected', 'negative', () => {
    const ctx = baseContext()
    const message = rejects('ROLE_SCHEMA_INVALID', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600' }),
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '300', role: 'swing' }),
    ]), ctx))
    assert.ok(message.includes('DUPLICATE_ROLE_ID'), message)
  })

  await check('N03-foreign-account-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ACCOUNT_MISMATCH', () => validateRoleAllocation(
      roleSet(minimalRows(), { accountId: 'syn-other-account' }), ctx))
  })

  await check('N04-foreign-snapshot-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('SNAPSHOT_MISMATCH', () => validateRoleAllocation(
      roleSet(minimalRows(), { sourceSnapshotId: 'syn-other-snapshot' }), ctx))
  })

  await check('N05-stale-holding-version-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('VERSION_CONFLICT', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', expectedHoldingVersion: 2 }),
    ]), ctx))
  })

  await check('N06-non-tonghuashun-account-group-is-rejected', 'negative', () => {
    const ctx = baseContext()
    const alipay: AccountContext = { ...ctx, snapshot: { ...snapshot, accountGroup: 'alipay' } }
    rejects('ROLE_ACCOUNT_GROUP_NOT_SUPPORTED', () => validateRoleAllocation(roleSet(minimalRows()), alipay))
  })

  await check('N07-managed-without-a-formal-slice-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_MANAGED_SLICE_REQUIRED', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_A, quantity: '600', managementState: 'managed' }),
    ]), ctx))
  })

  await check('N08-managed-with-an-unknown-slice-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_MANAGED_SLICE_UNKNOWN', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_A, quantity: '600', managementState: 'managed',
        managedSliceId: 'syn-slice-invented', budgetStrategyKey: 'permanent_portfolio' }),
    ]), ctx))
  })

  await check('N09-managed-on-a-retired-instance-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_MANAGED_INSTANCE_RETIRED', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_C, quantity: '100', managementState: 'managed',
        managedSliceId: 'syn-slice-retired', budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ]), ctx))
  })

  await check('N10-managed-with-a-mismatched-instance-strategy-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_MANAGED_STRATEGY_MISMATCH', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_C, quantity: '100', managementState: 'managed',
        managedSliceId: 'syn-slice-bad', budgetStrategyKey: 'permanent_portfolio' }),
    ]), ctx))
  })

  await check('N11-linked-row-with-the-wrong-budget-key-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_BUDGET_STRATEGY_MISMATCH', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '400',
        managementState: 'managed', managedSliceId: 'syn-slice-1',
        budgetStrategyKey: 'permanent_portfolio' }),
    ]), ctx))
  })

  await check('N12-unlinked-row-may-not-eat-the-formal-quantity', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_UNMANAGED_OVERALLOCATED', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-rest', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '200',
        budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ]), ctx))
  })

  await check('N13-role-and-formal-slice-may-not-be-counted-twice', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_SLICE_OVERALLOCATED', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-managed-1', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '300',
        budgetStrategyKey: 'industry_etf_rotation_cn', managedSliceId: 'syn-slice-1' }),
      roleRow({ roleId: 'r-managed-2', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '300',
        budgetStrategyKey: 'industry_etf_rotation_cn', managedSliceId: 'syn-slice-1' }),
    ]), ctx))
  })

  await check('N14-a-research-candidate-cannot-clear-an-unknown-budget', 'negative', () => {
    const ctx: AccountContext = { ...baseContext(), candidateVersion: 1, candidates: {
      [HOLDING_A]: { holdingId: HOLDING_A, expectedHoldingVersion: 1, researchCandidates: ['qqq'],
        candidateState: 'candidate', reason: 'synthetic candidate', sourceLabel: '600000',
        securityIdentityStatus: 'confirmed', effectiveAt: '2026-11-20T00:00:00.000Z' },
    } }
    const projection = projectRoleAllocation(ctx)
    assert.equal(holdingOf(projection, HOLDING_A).unconfirmedBudgetQuantity, '1000')
    assert.equal(projection.unconfirmedBudgetAttribution, true)
  })

  await check('N15-unverified-policy-source-is-rejected', 'negative', () => {
    const ctx = baseContext()
    const policySha = hash('synthetic-policy-source')
    const set = roleSet([
      roleRow({ roleId: 'r-core', holdingId: HOLDING_A, quantity: '600', policyRef: 'syn-policy-ref',
        policySha256: policySha }),
    ])
    rejects('POLICY_SOURCE_NOT_VERIFIED', () => validateRoleAllocation(set, ctx))
    rejects('POLICY_SOURCE_NOT_VERIFIED', () => validateRoleAllocation(set, ctx,
      { verifiedPolicies: new Map([['syn-policy-ref', hash('a-different-source')]]) }))
  })

  await check('N16-old-role-id-may-not-cross-holdings', 'negative', () => {
    const ctx = baseContext()
    const stored = prepareRoleAllocation(roleSet([
      roleRow({ roleId: 'r-old', holdingId: HOLDING_A, quantity: '600' }),
    ]), ctx, NOW)
    const after: AccountContext = { ...ctx, roleVersion: stored.state.version, roleAllocationSet: stored.state }
    rejects('ROLE_ID_REUSED_ACROSS_HOLDING', () => validateRoleAllocation(roleSet([
      roleRow({ roleId: 'r-old', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '400',
        budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ], { expectedRoleVersion: 1 }), after))
  })

  await check('N17-role-reallocation-may-not-take-an-active-sell-obligation', 'negative', () => {
    const ctx = baseContext()
    const set = roleSet([roleRow({ roleId: 'r-live', holdingId: HOLDING_A, quantity: '100' })])
    rejects('ROLE_RESERVED_QUANTITY', () => validateRoleAllocation(set, ctx,
      { reservations: [roleBoundReservation({ status: 'active' })] }))
  })

  await check('N18-role-reallocation-may-not-take-a-partial-fill-obligation', 'negative', () => {
    const ctx = baseContext()
    const set = roleSet([roleRow({ roleId: 'r-live', holdingId: HOLDING_A, quantity: '150' })])
    // 300 ordered and 100 filled leaves 200 open; 150 is not enough.
    rejects('ROLE_RESERVED_QUANTITY', () => validateRoleAllocation(set, ctx,
      { reservations: [roleBoundReservation({ status: 'partial' })] }))
  })

  await check('N19-role-reallocation-may-not-drop-a-bound-role', 'negative', () => {
    const ctx = baseContext()
    const set = roleSet([roleRow({ roleId: 'r-other', holdingId: HOLDING_A, quantity: '600' })])
    rejects('ROLE_RESERVED_QUANTITY', () => validateRoleAllocation(set, ctx,
      { reservations: [roleBoundReservation()] }))
  })

  await check('N20-slice-bound-legacy-obligation-may-not-be-released', 'negative', () => {
    const ctx = baseContext()
    ctx.managedSlices![0].allocatedQuantity='200'
    const set = roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_B, expectedHoldingVersion: 3, quantity: '100',
        budgetStrategyKey: 'industry_etf_rotation_cn', managedSliceId: 'syn-slice-1' }),
    ])
    rejects('ROLE_RESERVED_QUANTITY', () => validateRoleAllocation(set, ctx,
      { reservations: [sliceBoundReservation()] }))
  })

  await check('N24-open-role-obligation-cannot-be-relinked-to-another-formal-slice', 'negative', () => {
    const ctx=baseContext(),slice=ctx.managedSlices![0]
    ctx.managedSlices=[{...slice,allocatedQuantity:'200'},{...slice,sliceId:'syn-slice-2',allocatedQuantity:'200'}]
    const old=roleSet([roleRow({roleId:'r-live',holdingId:HOLDING_B,expectedHoldingVersion:3,quantity:'200',
      budgetStrategyKey:'industry_etf_rotation_cn',managedSliceId:'syn-slice-1'})])
    ctx.roleAllocationSet=prepareRoleAllocation(old,ctx,NOW).state;ctx.roleVersion=1
    const set={...old,expectedRoleVersion:1,rows:[{...old.rows[0],managedSliceId:'syn-slice-2'}]}
    rejects('ROLE_RESERVED_QUANTITY',()=>validateRoleAllocation(set,ctx,{reservations:[roleBoundReservation({
      legs:[{...reservation().legs[0],holdingId:HOLDING_B,allocationSliceId:'syn-slice-1',instrumentId:'syn-asset-b'}],
    })]}))
  })

  await check('N25-a-role-without-an-accepted-fact-never-receives-the-historical-exemption', 'negative', () => {
    const ctx = baseContext()
    const set = roleSet([
      roleRow({ roleId: 'r-managed', holdingId: HOLDING_C, quantity: '100', managementState: 'managed',
        managedSliceId: 'syn-slice-retired', budgetStrategyKey: 'industry_etf_rotation_cn' }),
    ])
    // The exemption is bound to the role that an accepted reservation already fixed.
    rejects('ROLE_MANAGED_INSTANCE_RETIRED', () => validateRoleAllocation(set, ctx,
      { historicalRoleIds: new Set(['another-role']) }))
    rejects('ROLE_MANAGED_INSTANCE_RETIRED', () => validateRoleAllocation(set, ctx,
      { historicalRoleIds: new Set<string>() }))
    // An ordinary role edit never receives the exemption.
    rejects('ROLE_MANAGED_INSTANCE_RETIRED', () => validateRoleAllocation(set, ctx))
  })

  await check('N21-stale-role-version-is-rejected', 'negative', () => {
    const ctx = baseContext()
    rejects('ROLE_VERSION_CONFLICT', () => validateRoleAllocation(
      roleSet(minimalRows(), { expectedRoleVersion: 5 }), ctx))
  })

  await check('N22-content-hash-ignores-request-audit-metadata', 'negative', () => {
    const ctx = baseContext()
    const base = roleSet(minimalRows())
    const sameEconomy = roleSet(minimalRows(), { expectedRoleVersion: 9, reason: 'another reason',
      sourceRef: SOURCE_REF, sourceSha256: SOURCE_SHA })
    assert.equal(roleAllocationContentHash(base), roleAllocationContentHash(sameEconomy))
    const differentEconomy = roleSet([
      ...minimalRows(),
      roleRow({ roleId: 'r-extra', holdingId: HOLDING_A, quantity: '100', role: 'swing',
        budgetStrategyKey: 'dividend_low_vol_cn' }),
    ])
    assert.notEqual(roleAllocationContentHash(base), roleAllocationContentHash(differentEconomy))
  })

  await check('N23-row-order-does-not-change-the-economic-content', 'negative', () => {
    const ctx = baseContext()
    const forward = roleSet(minimalRows())
    const reversed = roleSet([...minimalRows()].reverse())
    assert.equal(roleAllocationContentHash(forward), roleAllocationContentHash(reversed))
    validateRoleAllocation(reversed, ctx)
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
  writeFileSync('/work/results/sb-roles-summary.json', `${JSON.stringify(summary, null, 2)}\n`)
  console.log(`SB-ROLES-SUMMARY total=${summary.total} positive=${positive.length} negative=${negative.length} passed=${summary.passed} failed=${summary.failed}`)
  if (summary.failed > 0) process.exitCode = 1
}
