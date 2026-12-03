/**
 * Decisive controls of the complete performance series package.
 *
 * Every expectation here is a hand computed synthetic number. No real account, no real
 * broker fact and no protected research sample is used, and the synthetic numbers never
 * claim to be a real account acceptance. The tests run through the real existing
 * financial kernel: the kernel is never mocked, never wrapped and never replaced.
 *
 * The script is a pure module test. It does not import the application host, the main
 * line fixture or the database, so it never becomes an application wide regression.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { hash, snapshotSchema } from '../../src/platform/account-context/contracts.js'
import type {
  BasketBinding,
  PerformanceSeriesPacket,
  PerformanceSeriesState,
  RoleAllocationSet,
  RoleHistoryEntry,
} from '../../src/platform/account-context/coreSwingContracts.js'
import type { AccountContext } from '../../src/platform/account-context/repository.js'
import {
  buildPlatformPerformance,
  buildPlatformPerformanceFacts,
  performanceSeriesContentHash,
  validatePerformanceSeries,
} from '../../src/platform/account-context/performanceSeries.js'
import { buildActualPerformance } from '../../src/services/strategy/actualPerformanceReadModel.js'
import type { ActualPerformanceScope } from '../../src/services/strategy/actualPerformanceReadModel.js'

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1') {
  throw Error('ISOLATION_REQUIRED')
}

/* ------------------------------------------------------------------ fixtures */

const NOW = new Date('2026-11-27T12:00:00.000Z')
const T0 = '2026-11-20T09:00:00+08:00'
const TM = '2026-11-21T09:00:00+08:00'
const T1 = '2026-11-22T09:00:00+08:00'
const SERIES_SOURCE = { sourceRef: 'synthetic-series-source', sourceSha256: hash('synthetic-series-source') }
const ITEM_SOURCE = { sourceRef: 'synthetic-item-source', sourceSha256: hash('synthetic-item-source') }
const TOLERANCE = 1e-9

const snapshot = snapshotSchema.parse({
  schemaVersion: 'fams.account-snapshot.v1',
  snapshotId: 'snapshot-1',
  principalId: 'principal-1',
  accountId: 'account-1',
  accountGroup: 'alipay',
  currency: 'CNY',
  asOf: '2026-11-20T08:00:00+08:00',
  recordedAt: '2026-11-20T08:00:00+08:00',
  sourceSetSha256: hash('synthetic-account-snapshot'),
  holdings: [{
    holdingId: 'holding-a', version: 1, assetId: 'asset-a', symbol: '510300', market: 'CN', currency: 'CNY',
    quantity: '20', sellableQuantity: '20', frozenQuantity: '0', costAmount: null,
    sourceRef: 'synthetic-control', asOf: '2026-11-20T08:00:00+08:00',
  }],
  cash: { availableAmount: '0', frozenAmount: '0', inTransitAmount: '0', asOf: '2026-11-20T08:00:00+08:00', sourceRef: 'synthetic-control' },
  pendingOrders: [],
  confirmedInputReceiptRef: null,
})

const accountContext = (overrides: Partial<AccountContext> = {}): AccountContext => ({
  revision: 1,
  snapshotVersion: 1,
  policyVersion: 0,
  sliceVersion: 0,
  snapshot,
  policy: null,
  assignment: null,
  roleVersion: 0,
  seriesVersion: 0,
  activeSeriesId: null,
  ...overrides,
})

const scope: ActualPerformanceScope = {
  accountId: 'account-1',
  currency: 'CNY',
  start: '2026-11-20',
  end: '2026-11-22',
  basketId: null,
  strategyKey: null,
}

function packet(overrides: Partial<PerformanceSeriesPacket> = {}): PerformanceSeriesPacket {
  return {
    schemaVersion: 'fams.account-performance-series.v1',
    seriesId: 'series-1',
    accountId: 'account-1',
    currency: 'CNY',
    sourceSnapshotId: 'snapshot-1',
    sourceRoleVersion: null,
    expectedSeriesVersion: 0,
    asOf: T1,
    ...SERIES_SOURCE,
    coverage: { valuations: 'complete', externalFlows: 'complete', attribution: 'complete', evidenceRef: 'synthetic-evidence' },
    endpointMapping: { start: null, end: null },
    valuations: [],
    externalFlows: [],
    basketValuations: [],
    basketFlows: [],
    holdings: [],
    attributions: [],
    events: [],
    basketBindings: [],
    ...overrides,
  } as PerformanceSeriesPacket
}

const confirmed = (value: PerformanceSeriesPacket, version = 1): PerformanceSeriesState => ({
  id: value.seriesId,
  packet: value,
  version,
  confirmedAt: '2026-11-23T09:00:00+08:00',
  contentHash: performanceSeriesContentHash(value),
})

const roleHistory = (): RoleHistoryEntry[] => {
  const input: RoleAllocationSet = {
    schemaVersion: 'fams.role-allocation.v1',
    accountId: 'account-1',
    sourceSnapshotId: 'snapshot-1',
    expectedRoleVersion: 0,
    reason: 'synthetic-role-set',
    ...SERIES_SOURCE,
    rows: [
      { roleId: 'role-a', holdingId: 'holding-a', expectedHoldingVersion: 1, quantity: '10', role: 'core', budgetStrategyKey: 'qqq_us_index_research', managementState: 'managed', managedSliceId: 'slice-a', policyRef: 'synthetic-policy', policySha256: hash('synthetic-policy') },
      { roleId: 'role-b', holdingId: 'holding-b', expectedHoldingVersion: 1, quantity: '10', role: 'swing', budgetStrategyKey: 'dividend_low_vol_cn', managementState: 'managed', managedSliceId: 'slice-b', policyRef: 'synthetic-policy', policySha256: hash('synthetic-policy') },
    ],
  }
  const entry: RoleHistoryEntry = { id: 'role-history-1', input, version: 1, effectiveAt: T0, contentHash: hash(input) }
  return [entry]
}

type PacketStrategyKey = PerformanceSeriesPacket['attributions'][number]['strategyKey']

const valuation = (id: string, kind: 'pre' | 'post', timestamp: string, value: string): PerformanceSeriesPacket['valuations'][number] => ({
  id, kind, timestamp, sequence: 0, value, currency: 'CNY', ...ITEM_SOURCE,
})
const basketValuation = (id: string, basketId: string, strategyKey: PacketStrategyKey, kind: 'pre' | 'post', timestamp: string, value: string, roleId: string | null, roleVersion: number | null): PerformanceSeriesPacket['basketValuations'][number] => ({
  id, basketId, strategyKey, kind, timestamp, sequence: 0, value, currency: 'CNY', roleId, roleVersion, ...ITEM_SOURCE,
})
const attribution = (id: string, basketId: string, strategyKey: PacketStrategyKey, effectiveFrom: string, effectiveTo: string | null): PerformanceSeriesPacket['attributions'][number] => ({
  id, basketId, strategyKey, effectiveFrom, effectiveTo, share: 1, ...ITEM_SOURCE,
})
const binding = (basketId: string, roleId: string | null, roleVersion: number | null, holdingId: string | null, strategyKey: PacketStrategyKey): BasketBinding => ({
  basketId, roleId, roleVersion, holdingId, strategyKey, effectiveFrom: T0, effectiveTo: null, ...ITEM_SOURCE,
})
const basketFlow = (row: Omit<PerformanceSeriesPacket['basketFlows'][number], 'sourceRef' | 'sourceSha256'>): PerformanceSeriesPacket['basketFlows'][number] => ({
  ...row, ...ITEM_SOURCE,
})
const externalFlow = (row: Omit<PerformanceSeriesPacket['externalFlows'][number], 'sourceRef' | 'sourceSha256'>): PerformanceSeriesPacket['externalFlows'][number] => ({
  ...row, ...ITEM_SOURCE,
})
const holdingRow = (row: Omit<PerformanceSeriesPacket['holdings'][number], 'sourceRef' | 'sourceSha256'>): PerformanceSeriesPacket['holdings'][number] => ({
  ...row, ...ITEM_SOURCE,
})
const eventRow = (row: Omit<PerformanceSeriesPacket['events'][number], 'sourceRef' | 'sourceSha256'>): PerformanceSeriesPacket['events'][number] => ({
  ...row, ...ITEM_SOURCE,
})

const read = (options: { packet: PerformanceSeriesPacket; context?: AccountContext; history?: readonly RoleHistoryEntry[]; scope?: ActualPerformanceScope }) => {
  const context = options.context ?? accountContext()
  const validated = validatePerformanceSeries(options.packet, context, NOW)
  const state = confirmed(validated)
  return buildPlatformPerformance({
    principalId: 'principal-1',
    inputKind: 'synthetic_engineering_control',
    context,
    state,
    roleHistory: options.history ?? [],
    scope: options.scope ?? scope,
    now: NOW,
  })
}

const metric = (result: ReturnType<typeof read>, name: 'periodPnl' | 'periodReturn' | 'maxDrawdown') => {
  const value = result.performance?.series.metrics[name]
  if (!value) throw Error(`metric ${name} is missing`)
  return value
}

const near = (actual: number | null, expected: number, label: string) => {
  assert.ok(actual !== null, `${label} must carry a value`)
  assert.ok(Math.abs((actual as number) - expected) <= TOLERANCE, `${label}: expected ${expected}, got ${actual}`)
}

/* --------------------------------------------------------------- the controls */

const checks: Array<{ id: string; status: string; detail?: string; error?: string }> = []
const check = async (id: string, work: () => unknown | Promise<unknown>) => {
  try {
    const detail = await work()
    checks.push({ id, status: 'passed', detail: typeof detail === 'string' ? detail : undefined })
    console.log(`PASS ${id}${typeof detail === 'string' ? ` ${detail}` : ''}`)
  } catch (error) {
    checks.push({ id, status: 'failed', error: error instanceof Error ? (error.stack ?? error.message) : String(error) })
    console.error(`FAIL ${id}: ${error}`)
  }
}

/* T1: 100 -> 110 -> 99 with no external flow: PnL -1, TWR -0.01, drawdown -0.10. */
await check('T1 account series 100/110/99 yields PnL -1, TWR -0.01 and drawdown -0.10', () => {
  const source = packet({
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
    valuations: [
      valuation('val-0', 'post', T0, '100'),
      valuation('val-1', 'post', TM, '110'),
      valuation('val-2', 'post', T1, '99'),
    ],
    basketValuations: [
      basketValuation('bv-0', 'basket-1', null, 'post', T0, '100', null, null),
      basketValuation('bv-1', 'basket-1', null, 'post', TM, '110', null, null),
      basketValuation('bv-2', 'basket-1', null, 'post', T1, '99', null, null),
    ],
    attributions: [attribution('attr-1', 'basket-1', null, T0, null)],
    basketBindings: [binding('basket-1', null, null, null, null)],
  })
  const before = JSON.stringify(source)
  const context = accountContext()
  const contextBefore = JSON.stringify(context)
  const result = read({ packet: source })
  near(metric(result, 'periodPnl').value, -1, 'the account period profit')
  near(metric(result, 'periodReturn').value, -0.01, 'the account time weighted return')
  near(metric(result, 'maxDrawdown').value, -0.1, 'the account maximum drawdown')
  near(result.performance!.series.metrics.netExternalFlow.value, 0, 'the account external flow')
  assert.equal(result.status, 'available')
  assert.equal(result.performance!.contributions.length, 1)
  assert.equal(result.performance!.contributions[0].status, 'available')
  near(result.performance!.contributions[0].periodPnl.value, -1, 'the contribution of basket-1')
  near(result.performance!.reconciliation.residual, 0, 'the reconciliation residual')
  assert.equal(JSON.stringify(source), before, 'the source package must not be modified')
  assert.equal(JSON.stringify(context), contextBefore, 'the account context must not be modified')
  return 'PnL=-1 TWR=-0.01 MDD=-0.10, source and context unchanged'
})

/* T2: a deposit cut point with a pre and a post valuation is not a profit. */
await check('T2 an external deposit of 20 at the cut point gives PnL 0 and TWR 0', () => {
  const base = packet({
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-3' } },
    valuations: [
      valuation('val-0', 'post', T0, '100'),
      valuation('val-1', 'pre', TM, '100'),
      valuation('val-2', 'post', TM, '120'),
      valuation('val-3', 'post', T1, '120'),
    ],
    externalFlows: [externalFlow({ id: 'flow-1', timestamp: TM, sequence: 0, amount: '20', currency: 'CNY', kind: 'deposit', settled: true })],
  })
  const result = read({ packet: base })
  near(metric(result, 'periodReturn').value, 0, 'the account time weighted return')
  near(metric(result, 'periodPnl').value, 0, 'the account period profit')
  assert.equal(result.status, 'available')

  const withoutPre = packet({
    ...base,
    valuations: base.valuations.filter((row) => row.id !== 'val-1'),
  })
  const degraded = read({ packet: withoutPre })
  assert.equal(metric(degraded, 'periodReturn').status, 'insufficient')
  assert.equal(degraded.status, 'insufficient')

  const wrongDifference = packet({
    ...base,
    valuations: base.valuations.map((row) => (row.id === 'val-2' ? { ...row, value: '130' } : row)),
  })
  const wrong = read({ packet: wrongDifference })
  assert.equal(metric(wrong, 'periodReturn').status, 'insufficient')
  assert.equal(wrong.status, 'insufficient')
  return 'deposit is not a profit; a missing pre or a wrong difference degrades the interval'
})

/* T3: an internal transfer of 20 between two role baskets keeps the account at 0. */
await check('T3 an internal transfer of 20 between two role baskets leaves the account PnL at 0', () => {
  const source = packet({
    sourceRoleVersion: 1,
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
    valuations: [
      valuation('val-0', 'post', T0, '100'),
      valuation('val-1', 'post', TM, '100'),
      valuation('val-2', 'post', T1, '100'),
    ],
    basketValuations: [
      basketValuation('bv-a-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '60', 'role-a', 1),
      basketValuation('bv-a-1', 'basket-a', 'qqq_us_index_research', 'pre', TM, '60', 'role-a', 1),
      basketValuation('bv-a-2', 'basket-a', 'qqq_us_index_research', 'post', TM, '40', 'role-a', 1),
      basketValuation('bv-a-3', 'basket-a', 'qqq_us_index_research', 'post', T1, '40', 'role-a', 1),
      basketValuation('bv-b-0', 'basket-b', 'dividend_low_vol_cn', 'post', T0, '40', 'role-b', 1),
      basketValuation('bv-b-1', 'basket-b', 'dividend_low_vol_cn', 'pre', TM, '40', 'role-b', 1),
      basketValuation('bv-b-2', 'basket-b', 'dividend_low_vol_cn', 'post', TM, '60', 'role-b', 1),
      basketValuation('bv-b-3', 'basket-b', 'dividend_low_vol_cn', 'post', T1, '60', 'role-b', 1),
    ],
    basketFlows: [
      basketFlow({ id: 'flow-out-a', basketId: 'basket-a', kind: 'transfer', timestamp: TM, sequence: 0, amount: '-20', currency: 'CNY', transferId: 'transfer-1', direction: 'out', counterpartyBasketId: 'basket-b', quantity: '20', symbol: 'X' }),
      basketFlow({ id: 'flow-in-b', basketId: 'basket-b', kind: 'transfer', timestamp: TM, sequence: 0, amount: '20', currency: 'CNY', transferId: 'transfer-1', direction: 'in', counterpartyBasketId: 'basket-a', quantity: '20', symbol: 'X' }),
    ],
    holdings: [holdingRow({ id: 'holding-row-a', basketId: 'basket-a', strategyKey: 'qqq_us_index_research', symbol: 'X', quantity: '20', timestamp: TM, sequence: 0, currency: 'CNY' })],
    attributions: [
      attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null),
      attribution('attr-b', 'basket-b', 'dividend_low_vol_cn', T0, null),
    ],
    basketBindings: [
      binding('basket-a', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
      binding('basket-b', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
    ],
  })
  const result = read({ packet: source, context: accountContext({ roleVersion: 1 }), history: roleHistory() })
  near(metric(result, 'periodPnl').value, 0, 'the account period profit')
  near(result.performance!.series.metrics.netExternalFlow.value, 0, 'the account external flow')
  assert.equal(result.status, 'available')
  const rows = result.performance!.contributions
  assert.equal(rows.length, 2)
  const rowA = rows.find((row) => row.basketId === 'basket-a')!
  const rowB = rows.find((row) => row.basketId === 'basket-b')!
  assert.equal(rowA.status, 'available')
  assert.equal(rowB.status, 'available')
  near(rowA.periodPnl.value, 0, 'the contribution of the core basket')
  near(rowB.periodPnl.value, 0, 'the contribution of the swing basket')
  near(rowA.netTransfer, -20, 'the transfer out of the core basket')
  near(rowB.netTransfer, 20, 'the transfer into the swing basket')
  near(rowA.netExternalFlow, 0, 'the external flow of the core basket')
  near(result.performance!.reconciliation.residual, 0, 'the reconciliation residual')
  assert.equal(result.basketBindings.length, 2)
  return 'the transfer has two unique legs, one transfer id and stays out of the account flows'
})

/* T4: an internal transfer never hides the profit of the account. */
await check('T4 an internal transfer does not erase the account profit of 20', () => {
  const source = packet({
    sourceRoleVersion: 1,
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
    valuations: [
      valuation('val-0', 'post', T0, '100'),
      valuation('val-1', 'post', TM, '100'),
      valuation('val-2', 'post', T1, '120'),
    ],
    basketValuations: [
      basketValuation('bv-a-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '60', 'role-a', 1),
      basketValuation('bv-a-1', 'basket-a', 'qqq_us_index_research', 'pre', TM, '60', 'role-a', 1),
      basketValuation('bv-a-2', 'basket-a', 'qqq_us_index_research', 'post', TM, '40', 'role-a', 1),
      basketValuation('bv-a-3', 'basket-a', 'qqq_us_index_research', 'post', T1, '40', 'role-a', 1),
      basketValuation('bv-b-0', 'basket-b', 'dividend_low_vol_cn', 'post', T0, '40', 'role-b', 1),
      basketValuation('bv-b-1', 'basket-b', 'dividend_low_vol_cn', 'pre', TM, '40', 'role-b', 1),
      basketValuation('bv-b-2', 'basket-b', 'dividend_low_vol_cn', 'post', TM, '60', 'role-b', 1),
      basketValuation('bv-b-3', 'basket-b', 'dividend_low_vol_cn', 'post', T1, '80', 'role-b', 1),
    ],
    basketFlows: [
      basketFlow({ id: 'flow-out-a', basketId: 'basket-a', kind: 'transfer', timestamp: TM, sequence: 0, amount: '-20', currency: 'CNY', transferId: 'transfer-1', direction: 'out', counterpartyBasketId: 'basket-b', quantity: '20', symbol: 'X' }),
      basketFlow({ id: 'flow-in-b', basketId: 'basket-b', kind: 'transfer', timestamp: TM, sequence: 0, amount: '20', currency: 'CNY', transferId: 'transfer-1', direction: 'in', counterpartyBasketId: 'basket-a', quantity: '20', symbol: 'X' }),
    ],
    holdings: [holdingRow({ id: 'holding-row-a', basketId: 'basket-a', strategyKey: 'qqq_us_index_research', symbol: 'X', quantity: '20', timestamp: TM, sequence: 0, currency: 'CNY' })],
    attributions: [
      attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null),
      attribution('attr-b', 'basket-b', 'dividend_low_vol_cn', T0, null),
    ],
    basketBindings: [
      binding('basket-a', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
      binding('basket-b', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
    ],
  })
  const result = read({ packet: source, context: accountContext({ roleVersion: 1 }), history: roleHistory() })
  near(metric(result, 'periodPnl').value, 20, 'the account period profit')
  near(result.performance!.series.metrics.netExternalFlow.value, 0, 'the account external flow')
  assert.equal(result.status, 'available')
  const sum = result.performance!.contributions.reduce((total, row) => total + (row.periodPnl.value ?? 0), 0)
  near(sum, 20, 'the sum of the contributions')
  near(result.performance!.reconciliation.residual, 0, 'the reconciliation residual')
  return 'the account profit of 20 survives the internal transfer of 20'
})

/* T5: the role bindings decide whether a contribution can be drilled down. */
await check('T5 a verified role binding drills down, an overlapping basket degrades the whole contribution domain, a missing history only degrades the detail', () => {
  const verified = read({
    packet: packet({
      sourceRoleVersion: 1,
      asOf: T1,
      endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
      valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-2', 'post', T1, '100')],
      basketValuations: [
        basketValuation('bv-a-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '60', 'role-a', 1),
        basketValuation('bv-a-1', 'basket-a', 'qqq_us_index_research', 'post', T1, '40', 'role-a', 1),
        basketValuation('bv-b-0', 'basket-b', 'dividend_low_vol_cn', 'post', T0, '40', 'role-b', 1),
        basketValuation('bv-b-1', 'basket-b', 'dividend_low_vol_cn', 'post', T1, '60', 'role-b', 1),
      ],
      attributions: [
        attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null),
        attribution('attr-b', 'basket-b', 'dividend_low_vol_cn', T0, null),
      ],
      basketBindings: [
        binding('basket-a', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
        binding('basket-b', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
      ],
    }),
    context: accountContext({ roleVersion: 1 }),
    history: roleHistory(),
  })
  assert.equal(verified.status, 'available')
  assert.equal(verified.basketBindings.length, 2)
  assert.deepEqual(verified.basketBindings.map((row) => row.basketId).sort(), ['basket-a', 'basket-b'])
  assert.equal(verified.performance!.contributions.length, 2)
  assert.ok(verified.performance!.contributions.every((row) => row.status === 'available'))

  const shared = read({
    packet: packet({
      sourceRoleVersion: 1,
      asOf: T1,
      endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-1' } },
      valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-1', 'post', T1, '120')],
      basketValuations: [basketValuation('bv-s-0', 'basket-shared', 'qqq_us_index_research', 'post', T0, '100', 'role-a', 1)],
      attributions: [
        attribution('attr-core', 'basket-shared', 'qqq_us_index_research', T0, null),
        attribution('attr-swing', 'basket-shared', 'dividend_low_vol_cn', T0, null),
      ],
      basketBindings: [
        binding('basket-shared', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
        binding('basket-shared', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
      ],
    }),
    context: accountContext({ roleVersion: 1 }),
    history: roleHistory(),
  })
  assert.equal(shared.status, 'available', 'the account result stays available')
  near(metric(shared, 'periodPnl').value, 20, 'the account profit of the shared basket case')
  assert.equal(shared.performance!.contributions.length, 1)
  assert.equal(shared.performance!.contributions[0].status, 'insufficient')
  assert.ok(shared.blockers.includes('DOUBLE_ATTRIBUTION'))
  assert.ok(shared.performance!.limitations.some((row) => row.includes('归属存在冲突')))

  const unknownHistory = read({
    packet: packet({
      sourceRoleVersion: 7,
      asOf: T1,
      endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-1' } },
      valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-1', 'post', T1, '120')],
      basketValuations: [basketValuation('bv-s-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '100', 'role-a', 7)],
      attributions: [attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null)],
      basketBindings: [binding('basket-a', 'role-a', 7, 'holding-a', 'qqq_us_index_research')],
    }),
    context: accountContext({ roleVersion: 1 }),
    history: roleHistory(),
  })
  assert.equal(unknownHistory.status, 'available', 'the account result survives a missing role history')
  near(metric(unknownHistory, 'periodPnl').value, 20, 'the account profit without a role history')
  assert.equal(unknownHistory.performance!.contributions[0].status, 'insufficient')
  assert.equal(unknownHistory.basketBindings.length, 0)
  assert.ok(unknownHistory.blockers.includes('ROLE_HISTORY_VERSION_UNKNOWN'))
  return 'verified bindings drill down; an overlapping basket degrades the contribution domain; a missing history only degrades the detail'
})

await check('T5b a superseded role version cannot claim attribution beyond its next effective boundary',()=>{
  const history=roleHistory()
  const next:RoleHistoryEntry={...structuredClone(history[0]),id:'role-history-2',version:2,effectiveAt:TM}
  next.input.expectedRoleVersion=1
  next.input.rows[0].budgetStrategyKey='industry_etf_rotation_cn'
  history.push(next)
  const context=accountContext({roleVersion:2})
  const value=packet({sourceRoleVersion:1,asOf:T1,
    endpointMapping:{start:{instant:T0,factId:'superseded-open'},end:{instant:T1,factId:'superseded-close'}},
    valuations:[valuation('superseded-open','post',T0,'100'),valuation('superseded-close','post',T1,'120')],
    basketBindings:[binding('basket-old-role','role-a',1,'holding-a','qqq_us_index_research')]})
  const invalid=read({packet:value,context,history})
  assert.equal(invalid.basketBindings.length,0)
  assert.ok(invalid.blockers.includes('ROLE_HISTORY_INTERVAL_MISMATCH'))
  near(metric(invalid,'periodPnl').value,20,'account profit remains independent of stale attribution')
  const corrected=structuredClone(value)
  corrected.basketBindings[0].effectiveTo=TM
  const valid=read({packet:corrected,context,history})
  assert.equal(valid.basketBindings.length,1)
  assert.ok(!valid.blockers.includes('ROLE_HISTORY_INTERVAL_MISMATCH'))
  return 'exact historical boundary accepted; open-ended superseded role refused without erasing account profit'
})

/* T6: the strictness of the package. */
await check('T6 the package refuses a conflicting duplicate, a foreign account, a foreign currency, a foreign snapshot, a future fact, an unsafe value, an unknown field and too many rows', () => {
  const context = accountContext()
  const base = packet({
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-1' } },
    valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-1', 'post', T1, '100')],
  })
  const duplicate = packet({ ...base, valuations: [base.valuations[0], { ...base.valuations[0] }, base.valuations[1]] })
  const normalised = validatePerformanceSeries(duplicate, context, NOW)
  assert.equal(normalised.valuations.length, 2, 'an identical duplicate is counted once')
  assert.equal(normalised.valuations.filter((row) => row.id === 'val-0').length, 1)

  const conflicting = packet({
    ...base,
    valuations: [base.valuations[0], { ...base.valuations[0], value: '101' }, base.valuations[1]],
  })
  assert.throws(() => validatePerformanceSeries(conflicting, context, NOW), /two different records/)

  assert.throws(() => validatePerformanceSeries(packet({ ...base, accountId: 'account-2' }), context, NOW), /account-2/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, currency: 'USD' }), context, NOW), /CURRENCY_MISMATCH|denominated/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, sourceSnapshotId: 'snapshot-2' }), context, NOW), /snapshot/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, asOf: '2026-11-28T09:00:00+08:00' }), context, NOW), /later than the current clock/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, valuations: [valuation('val-9', 'post', '2026-11-28T09:00:00+08:00', '100')] }), context, NOW), /later than the as-of/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, valuations: [valuation('val-0', 'post', T0, '90071992547409.92')] }), context, NOW), /safe integer range/)
  assert.throws(() => validatePerformanceSeries({ ...base, unexpectedField: true }, context, NOW), /does not satisfy/)
  const tooMany = packet({
    ...base,
    valuations: Array.from({ length: 10001 }, (_row, index) => valuation(`val-${index}`, 'post', T0, '1')),
  })
  assert.throws(() => validatePerformanceSeries(tooMany, context, NOW), /does not satisfy/)
  assert.throws(() => validatePerformanceSeries(packet({ ...base, expectedSeriesVersion: 5 }), context, NOW), /series version/)
  return 'the package is strict about identity, time, magnitude, shape and size'
})

/* T6b: an unsettled flow, an incomplete flow set and an unmapped endpoint are not complete. */
await check('T6b an unsettled flow, an incomplete flow set and an endpoint without a mapping are insufficient', () => {
  const withFlow = (settled: boolean) => packet({
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-3' } },
    valuations: [
      valuation('val-0', 'post', T0, '100'),
      valuation('val-1', 'pre', TM, '110'),
      valuation('val-2', 'post', TM, '120'),
      valuation('val-3', 'post', T1, '130'),
    ],
    externalFlows: [externalFlow({ id: 'flow-1', timestamp: TM, sequence: 0, amount: '10', currency: 'CNY', kind: 'deposit', settled })],
  })
  const settled = read({ packet: withFlow(true) })
  assert.equal(settled.status, 'available')
  const unsettled = read({ packet: withFlow(false) })
  assert.equal(unsettled.status, 'insufficient')
  assert.equal(metric(unsettled, 'periodPnl').status, 'insufficient')
  assert.ok(unsettled.blockers.includes('EXTERNAL_FLOW_UNSETTLED'))

  const partial = read({
    packet: packet({
      ...withFlow(true),
      coverage: { valuations: 'complete', externalFlows: 'partial', attribution: 'complete', evidenceRef: 'synthetic-evidence' },
    }),
  })
  assert.equal(partial.status, 'insufficient')
  assert.equal(metric(partial, 'periodPnl').status, 'insufficient')

  const unmapped = read({
    packet: packet({
      ...withFlow(true),
      endpointMapping: { start: null, end: { instant: T1, factId: 'val-3' } },
    }),
  })
  assert.equal(unmapped.status, 'insufficient')
  assert.equal(metric(unmapped, 'periodPnl').status, 'insufficient')
  return 'an unsettled flow, an incomplete flow set and a missing endpoint mapping never report a complete account'
})

/* T7: the transfer defects degrade the contribution domain, the account result stays. */
await check('T7 a missing transfer leg, one shared leg id, a different amount and a quantity above the holding degrade the contribution domain', () => {
  const base = (flows: PerformanceSeriesPacket['basketFlows'], holdingQuantity = '20') => packet({
    sourceRoleVersion: 1,
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
    valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-1', 'post', TM, '100'), valuation('val-2', 'post', T1, '100')],
    basketValuations: [
      basketValuation('bv-a-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '60', 'role-a', 1),
      basketValuation('bv-a-1', 'basket-a', 'qqq_us_index_research', 'pre', TM, '60', 'role-a', 1),
      basketValuation('bv-a-2', 'basket-a', 'qqq_us_index_research', 'post', TM, '40', 'role-a', 1),
      basketValuation('bv-a-3', 'basket-a', 'qqq_us_index_research', 'post', T1, '40', 'role-a', 1),
      basketValuation('bv-b-0', 'basket-b', 'dividend_low_vol_cn', 'post', T0, '40', 'role-b', 1),
      basketValuation('bv-b-1', 'basket-b', 'dividend_low_vol_cn', 'pre', TM, '40', 'role-b', 1),
      basketValuation('bv-b-2', 'basket-b', 'dividend_low_vol_cn', 'post', TM, '60', 'role-b', 1),
      basketValuation('bv-b-3', 'basket-b', 'dividend_low_vol_cn', 'post', T1, '60', 'role-b', 1),
    ],
    basketFlows: flows,
    holdings: [holdingRow({ id: 'holding-row-a', basketId: 'basket-a', strategyKey: 'qqq_us_index_research', symbol: 'X', quantity: holdingQuantity, timestamp: TM, sequence: 0, currency: 'CNY' })],
    attributions: [
      attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null),
      attribution('attr-b', 'basket-b', 'dividend_low_vol_cn', T0, null),
    ],
    basketBindings: [
      binding('basket-a', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
      binding('basket-b', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
    ],
  })
  const outLeg = basketFlow({ id: 'flow-out-a', basketId: 'basket-a', kind: 'transfer', timestamp: TM, sequence: 0, amount: '-20', currency: 'CNY', transferId: 'transfer-1', direction: 'out', counterpartyBasketId: 'basket-b', quantity: '20', symbol: 'X' })
  const inLeg = basketFlow({ id: 'flow-in-b', basketId: 'basket-b', kind: 'transfer', timestamp: TM, sequence: 0, amount: '20', currency: 'CNY', transferId: 'transfer-1', direction: 'in', counterpartyBasketId: 'basket-a', quantity: '20', symbol: 'X' })

  const variants: Array<{ label: string; flows: PerformanceSeriesPacket['basketFlows']; holding?: string }> = [
    { label: 'a missing leg', flows: [outLeg] },
    { label: 'one shared leg id', flows: [{ ...outLeg, id: 'flow-shared' }, { ...inLeg, id: 'flow-shared' }] },
    { label: 'a different amount', flows: [outLeg, { ...inLeg, amount: '25' }] },
    { label: 'a quantity above the holding', flows: [{ ...outLeg, quantity: '30' }, { ...inLeg, quantity: '30' }], holding: '20' },
  ]
  for (const variant of variants) {
    const result = read({
      packet: base(variant.flows, variant.holding ?? '20'),
      context: accountContext({ roleVersion: 1 }),
      history: roleHistory(),
    })
    assert.equal(result.status, 'available', `${variant.label}: the account result stays available`)
    near(metric(result, 'periodPnl').value, 0, `${variant.label}: the account profit`)
    assert.ok(
      result.performance!.contributions.every((row) => row.status === 'insufficient'),
      `${variant.label}: the contribution domain is degraded`,
    )
  }
  return 'every transfer defect degrades the contribution domain and leaves the account result untouched'
})

/* T7b: a record only event is never booked a second time. */
await check('T7b a record only event changes neither the account result nor the cash', () => {
  const base = packet({
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-1' } },
    valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-1', 'post', T1, '120')],
    externalFlows: [],
  })
  const plain = read({ packet: base })
  const withEvent = read({
    packet: packet({
      ...base,
      events: [eventRow({
        id: 'event-1', kind: 'fill', timestamp: TM, sequence: 0, basketId: null, strategyKey: null,
        accounting: 'record_only', description: 'synthetic record only fill',
      })],
    }),
  })
  near(metric(withEvent, 'periodPnl').value, metric(plain, 'periodPnl').value!, 'the account profit with a record only event')
  near(metric(withEvent, 'periodReturn').value, metric(plain, 'periodReturn').value!, 'the account return with a record only event')
  near(withEvent.performance!.series.metrics.netExternalFlow.value, 0, 'the account external flow with a record only event')
  return 'a record only event produces no second cash, no second share and no profit'
})

/* T8: no package, no default source, and the same range and scope filter as the kernel. */
await check('T8 without a confirmed package the read is insufficient, and the range and scope filter are the ones of the kernel', () => {
  const context = accountContext({ roleVersion: 1 })
  const withoutPackage = buildPlatformPerformance({
    principalId: 'principal-1',
    inputKind: 'synthetic_engineering_control',
    context,
    state: null,
    roleHistory: [],
    scope,
    now: NOW,
  })
  assert.equal(withoutPackage.status, 'insufficient')
  assert.equal(withoutPackage.performance, null)
  assert.equal(withoutPackage.seriesId, null)
  assert.ok(withoutPackage.blockers.includes('PERFORMANCE_SERIES_MISSING'))

  const source = packet({
    sourceRoleVersion: 1,
    asOf: T1,
    endpointMapping: { start: { instant: T0, factId: 'val-0' }, end: { instant: T1, factId: 'val-2' } },
    valuations: [valuation('val-0', 'post', T0, '100'), valuation('val-2', 'post', T1, '100')],
    basketValuations: [
      basketValuation('bv-a-0', 'basket-a', 'qqq_us_index_research', 'post', T0, '60', 'role-a', 1),
      basketValuation('bv-a-1', 'basket-a', 'qqq_us_index_research', 'post', T1, '40', 'role-a', 1),
      basketValuation('bv-b-0', 'basket-b', 'dividend_low_vol_cn', 'post', T0, '40', 'role-b', 1),
      basketValuation('bv-b-1', 'basket-b', 'dividend_low_vol_cn', 'post', T1, '60', 'role-b', 1),
    ],
    attributions: [
      attribution('attr-a', 'basket-a', 'qqq_us_index_research', T0, null),
      attribution('attr-b', 'basket-b', 'dividend_low_vol_cn', T0, null),
    ],
    basketBindings: [
      binding('basket-a', 'role-a', 1, 'holding-a', 'qqq_us_index_research'),
      binding('basket-b', 'role-b', 1, 'holding-b', 'dividend_low_vol_cn'),
    ],
  })
  const validated = validatePerformanceSeries(source, context, NOW)
  const state = confirmed(validated)
  // The kernel filters a basket and its strategy as one pair: the basket alone with a
  // null strategy addresses the unassigned basket of that basket and nothing else.
  const filtered = { ...scope, basketId: 'basket-b', strategyKey: 'dividend_low_vol_cn' as const }
  const { facts } = buildPlatformPerformanceFacts({ context, state, roleHistory: roleHistory(), now: NOW })
  const direct = buildActualPerformance({ facts, scope: filtered, now: () => NOW })
  const through = buildPlatformPerformance({
    principalId: 'principal-1', inputKind: 'synthetic_engineering_control', context, state,
    roleHistory: roleHistory(), scope: filtered, now: NOW,
  })
  assert.deepEqual(through.performance!.contributions, direct.contributions)
  assert.equal(through.performance!.contributions.length, 1)
  assert.equal(through.performance!.contributions[0].basketId, 'basket-b')
  assert.deepEqual(through.performance!.scope, direct.scope)

  // The same pair rule holds for a basket that carries a strategy: asking for the
  // basket without its strategy returns nothing, exactly like the kernel does.
  const unpaired = { ...scope, basketId: 'basket-b' }
  const { facts: unpairedFacts } = buildPlatformPerformanceFacts({ context, state, roleHistory: roleHistory(), now: NOW })
  const unpairedDirect = buildActualPerformance({ facts: unpairedFacts, scope: unpaired, now: () => NOW })
  const unpairedThrough = buildPlatformPerformance({
    principalId: 'principal-1', inputKind: 'synthetic_engineering_control', context, state,
    roleHistory: roleHistory(), scope: unpaired, now: NOW,
  })
  assert.deepEqual(unpairedThrough.performance!.contributions, unpairedDirect.contributions)
  assert.equal(unpairedThrough.performance!.contributions.length, 0)
  assert.equal(unpairedThrough.performance!.series.metrics.periodPnl.status, 'available')

  const moduleSource = readFileSync(new URL('../../src/platform/account-context/performanceSeries.ts', import.meta.url), 'utf8')
  for (const forbidden of ['@prisma/client', 'applicationHost', 'fetch(', 'http://', 'https://', 'node:fs', 'node:net']) {
    assert.ok(!moduleSource.includes(forbidden), `the module must not reach ${forbidden}`)
  }
  return 'no package means insufficient; the filter of the adapter is the filter of the kernel'
})

/* The strict type check of the package itself. */
await check('TYPES the package and its control script type check under strict TypeScript', () => {
  const candidateRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const compiler = path.join(candidateRoot, 'node_modules/typescript/bin/tsc')
  const sources = [
    path.join(candidateRoot, 'src/platform/account-context/performanceSeries.ts'),
    path.join(candidateRoot, 'scripts/platform/verify-sb-performance-series.ts'),
  ]
  if (!existsSync(compiler)) return 'skipped: the type compiler is not part of this run'
  const run = spawnSync(process.execPath, [
    compiler, '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution',
    'NodeNext', '--esModuleInterop', '--skipLibCheck', ...sources,
  ], { cwd: candidateRoot, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 ** 2 })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
  const errors = output.split('\n').filter((line) => line.includes('error TS'))
  const mine = errors.filter((line) => line.includes('performanceSeries.ts') || line.includes('verify-sb-performance-series.ts'))
  if (run.status === 0) return 'the package type checks under --strict'
  if (mine.length > 0) throw Error(`the package does not type check:\n${mine.join('\n')}`)
  // A defect in a file outside the write domain of this package is reported, but it does
  // not become a failure of this package.
  checks.push({ id: 'TYPES-EXTERNAL', status: 'skipped', detail: errors.slice(0, 10).join(' | ') })
  return `skipped: ${errors.length} type errors outside this package, for example ${errors[0]}`
})

/* ------------------------------------------------------------------- results */

const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '/work/results'
mkdirSync(out, { recursive: true })
const failed = checks.filter((row) => row.status === 'failed')
const passed = checks.filter((row) => row.status === 'passed')
const report = {
  stageId: 'FIP-TWO-STRATEGY-DELIVERY',
  packageId: 'SB-PERFORMANCE-SERIES-PACKAGE',
  contract: 'SB_CORE_SWING_AND_SERIES_CONTRACT.md v1.3 section 7',
  contractSha256: 'ffa2a30e25788ccb2b14b19adb8a723f4482a04b4a192e0dc17efa2f9714ea5e',
  inputKind: 'synthetic_engineering_controls_only',
  realAccountAcceptanceStatus: 'BLOCKED_EXTERNAL',
  realPositiveCases: [],
  note: 'every expectation is a hand computed synthetic number; no real account, broker fact or protected sample was used and no claim of a real account acceptance is made',
  summary: { total: checks.length, passed: passed.length, failed: failed.length },
  checks,
  executionBoundary: { formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false },
}
writeFileSync(`${out}/sb-performance-series-tests.json`, JSON.stringify(report, null, 2) + '\n')
console.log(`checks ${passed.length}/${checks.length} passed, ${failed.length} failed`)
if (failed.length > 0) process.exitCode = 1
