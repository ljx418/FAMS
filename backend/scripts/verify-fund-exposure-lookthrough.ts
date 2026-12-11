import assert from 'node:assert/strict'
import { prisma } from '../src/db/prisma.js'
import { allocationPolicyService } from '../src/services/allocation/allocationPolicyService.js'
import {
  calculatePortfolioExposure,
  simulatePostTradeExposure,
  type ExposurePositionInput,
} from '../src/services/allocation/portfolioExposureCalculator.js'
import { alipayOneClickReviewService } from '../src/services/review/alipayOneClickReviewService.js'
import { validateFundExposureSnapshotCandidate } from '../src/services/allocation/fundExposureSnapshotService.js'

const AS_OF = new Date('2026-10-23T13:40:00+08:00')
const USER_ID = process.env.FAMS_ACCEPTANCE_USER_ID || 'default'
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

async function protectedState() {
  const [positions, transactions, orders] = await Promise.all([
    prisma.position.findMany({ where: { userId: USER_ID }, select: { id: true, marketValue: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    prisma.transaction.findMany({ where: { userId: USER_ID }, select: { id: true, status: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    prisma.externalOrderObservation.findMany({ where: { userId: USER_ID }, select: { id: true, status: true, updatedAt: true }, orderBy: { id: 'asc' } }),
  ])
  return JSON.stringify({ positions, transactions, orders })
}

function fixtureSnapshot(overrides: Partial<ExposurePositionInput['snapshot']> = {}): NonNullable<ExposurePositionInput['snapshot']> {
  return {
    id: 'fixture-report', exposureType: 'reported_allocation', reportDate: new Date('2026-06-30T00:00:00.000Z'),
    publishedAt: new Date('2026-07-22T00:00:00.000Z'), sourceProvider: 'fixture', sourceRef: 'fixture://report', sourceHash: 'fixture-hash',
    normalizedStockPct: 10, normalizedBondPct: 90, normalizedGoldPct: 0, rawCashPct: 20,
    uncertaintyPctPoint: 2, policyVersion: 'fams.portfolio-exposure-policy.v1', ...overrides,
  }
}

async function main() {
  const fixture = calculatePortfolioExposure({
    userId: 'fixture', asOf: AS_OF, accountTotal: 100, accountTotalEvidenceRef: 'fixture://account',
    positions: [
      {
        positionId: 'cash', assetId: 'cash', symbol: 'CASH', name: '现金', assetType: 'cash', marketValue: 10,
        directBucket: 'cash', directVector: { cash: 100, gold: 0, bond: 0, equity: 0 }, snapshot: null,
      },
      {
        positionId: 'mixed', assetId: 'mixed', symbol: 'MIXED', name: '偏债混合', assetType: 'fund', marketValue: 90,
        directBucket: 'bond', directVector: null, snapshot: fixtureSnapshot(),
      },
    ],
  })
  assert.equal(fixture.dataQuality.status, 'ready')
  assert.equal(fixture.directAllocation.bond.amount, 90)
  assert.equal(fixture.effectiveExposure.bond.amount, 81)
  assert.equal(fixture.effectiveExposure.equity.amount, 9)
  assert.equal(fixture.effectiveExposure.cash.amount, 10, 'fund internal cash must not become account cash')
  assert.equal(money(Object.values(fixture.effectiveExposure).reduce((sum, item) => sum + item.amount, 0)), 100)

  const postTrade = simulatePostTradeExposure({
    accountTotal: 100,
    currentAmounts: { cash: 10, gold: 0, bond: 81, equity: 9 },
    trades: [
      {
        tradeId: 'sell-mixed', symbol: 'MIXED', side: 'sell', amount: 10,
        exposureVector: { cash: 0, gold: 0, bond: 90, equity: 10 }, availableMarketValue: 90,
      },
      {
        tradeId: 'buy-bond', symbol: 'PURE_BOND', side: 'buy', amount: 10,
        exposureVector: { cash: 0, gold: 0, bond: 100, equity: 0 },
      },
    ],
  })
  assert.equal(postTrade.status, 'ready')
  assert.equal(postTrade.beforeTotal, 100)
  assert.equal(postTrade.afterTotal, 100)
  assert.equal(postTrade.effectiveExposure.cash.amount, 10)
  assert.equal(postTrade.effectiveExposure.bond.amount, 82)
  assert.equal(postTrade.effectiveExposure.equity.amount, 8)

  const lockedTrade = simulatePostTradeExposure({
    accountTotal: 100,
    currentAmounts: { cash: 10, gold: 0, bond: 81, equity: 9 },
    trades: [{
      tradeId: 'locked-mixed', symbol: 'MIXED', side: 'sell', amount: 10,
      exposureVector: { cash: 0, gold: 0, bond: 90, equity: 10 }, availableMarketValue: 90, locked: true,
    }],
  })
  assert.equal(lockedTrade.status, 'blocked')
  assert.ok(lockedTrade.blockers.includes('trade_position_locked:MIXED'))

  const candidateBase = {
    symbol: 'MIXED', exposureType: 'reported_allocation',
    reportDate: new Date('2026-06-30T00:00:00.000Z'), publishedAt: new Date('2026-07-22T00:00:00.000Z'),
    asOf: AS_OF, sourceProvider: 'fixture', sourceRef: 'fixture://report', sourceHash: 'fixture-hash', recognizedRiskPct: 100,
  }
  assert.equal(validateFundExposureSnapshotCandidate(candidateBase), null)
  assert.equal(validateFundExposureSnapshotCandidate({ ...candidateBase, reportDate: new Date('2026-01-01T00:00:00.000Z') }), 'fund_exposure_stale:MIXED')
  assert.equal(validateFundExposureSnapshotCandidate({ ...candidateBase, publishedAt: new Date('2026-10-24T00:00:00.000Z') }), 'fund_exposure_future_report:MIXED')
  assert.equal(validateFundExposureSnapshotCandidate({ ...candidateBase, recognizedRiskPct: 79.99 }), 'fund_exposure_normalization_out_of_range:MIXED')
  assert.equal(validateFundExposureSnapshotCandidate({ ...candidateBase, sourceHash: '' }), 'fund_exposure_untrusted:MIXED')

  const missing = calculatePortfolioExposure({
    userId: 'fixture', asOf: AS_OF, accountTotal: 100,
    positions: [{
      positionId: 'unknown', assetId: 'unknown', symbol: 'UNKNOWN', name: '未知基金', assetType: 'fund', marketValue: 100,
      directBucket: 'bond', directVector: null, snapshot: null,
    }],
  })
  assert.equal(missing.dataQuality.status, 'blocked')
  assert.ok(missing.dataQuality.blockers.includes('fund_exposure_missing:UNKNOWN'))

  const before = await protectedState()
  const plan = await allocationPolicyService.getCurrentPlan(USER_ID, AS_OF)
  assert.equal(plan.schemaVersion, 'fams.alipay-allocation-plan.v4')
  assert.equal(plan.calculationMode, 'economic_exposure_lookthrough')
  assert.equal(plan.rebalanceDecisionBasis, 'effectiveExposure')
  assert.equal(plan.dataQuality.status, 'ready', plan.dataQuality.blockers.join(','))
  assert.ok(plan.portfolioExposureSnapshotId)
  assert.equal(plan.fundExposureInputs.length, 8)
  assert.equal(money(plan.effectiveExposure.cash.amount), money(plan.directAllocation.cash.amount), 'reported fund cash must remain evidence only')
  assert.notEqual(money(plan.effectiveExposure.bond.amount), money(plan.directAllocation.bond.amount), 'mixed funds must change product-bucket exposure')
  assert.equal(money(Object.values(plan.effectiveExposure).reduce((sum, item) => sum + item.amount, 0)), money(plan.accounts[0].currentValue))

  const preflight = await alipayOneClickReviewService.preflight({ userId: USER_ID, portfolioChangedSinceLastCapture: false })
  assert.equal(preflight.currentPortfolio.calculationMode, 'economic_exposure_lookthrough')
  assert.equal(preflight.currentPortfolio.rebalanceDecisionBasis, 'effectiveExposure')
  assert.ok(preflight.currentPortfolio.portfolioExposureSnapshotId)
  assert.ok(!preflight.blockers.includes('alipay_exposure_v4_required'))
  assert.ok(!preflight.blockers.some((item) => item.startsWith('fund_exposure_')))
  const after = await protectedState()
  assert.equal(after, before, 'lookthrough verification must not mutate positions, transactions, or external orders')

  process.stdout.write(`${JSON.stringify({
    status: 'passed',
    schemaVersion: plan.schemaVersion,
    calculationMode: plan.calculationMode,
    rebalanceDecisionBasis: plan.rebalanceDecisionBasis,
    portfolioExposureSnapshotId: plan.portfolioExposureSnapshotId,
    exposureInputHash: plan.exposureInputHash,
    directAllocation: plan.directAllocation,
    effectiveExposure: plan.effectiveExposure,
    fundExposureInputs: plan.fundExposureInputs,
    dataQuality: plan.dataQuality,
    rebalanceRequired: plan.strategyActions.rebalanceRequired,
    preflight: { status: preflight.status, canRun: preflight.canRun, blockers: preflight.blockers },
    protectedTablesUnchanged: true,
  }, null, 2)}\n`)
}

main().finally(() => prisma.$disconnect())

