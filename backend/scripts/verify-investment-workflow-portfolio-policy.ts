import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { prisma } from '../src/db/prisma.js'
import {
  ALIPAY_ALLOCATION_STRATEGY,
  ALIPAY_CONSERVATIVE_TRANSITION_POLICY,
  ALIPAY_PERMANENT_PORTFOLIO_STRATEGY,
  ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION,
  resolveAlipayAllocationStrategy,
} from '../src/services/allocation/alipayAllocationStrategy.js'
import { allocationPolicyService, buildAllocationPlanFromPositions, type AllocationPositionInput } from '../src/services/allocation/allocationPolicyService.js'

const userId = `wf4-portfolio-policy-${Date.now()}`
const beforeNewYear = new Date('2026-12-31T15:59:59.000Z')
const afterNewYear = new Date('2026-12-31T16:00:00.000Z')
const terminalReview = new Date('2028-12-31T16:00:00.000Z')
const beforeEffective = new Date('2026-10-22T15:59:59.000Z')
const policyWeights = { cash: 10, gold: 30, bond: 30, equity: 30 }

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1'
  || process.env.FAMS_PLATFORM_CANDIDATE !== '1'
  || !['file:/work/candidate/test.db', 'file:/work/candidate/legacy-addon.db'].includes(process.env.DATABASE_URL || '')
  || process.env.DATABASE_URL !== `file:${process.env.FAMS_SQLITE_DATABASE_PATH}`) {
  throw new Error('WF4_REQUIRES_DISPOSABLE_SB_SANDBOX')
}

const position = (bucket: '现金' | '黄金' | '债券' | '权益', value: number): AllocationPositionInput => ({
  marketValue: value,
  tags: JSON.stringify([`支付宝·${bucket}`]),
  labels: JSON.stringify(['账户:支付宝', `资产桶:${bucket}`]),
  asset: { type: bucket === '现金' ? 'cash' : 'fund', symbol: `WF4-${bucket}`, name: `WF4 ${bucket}` },
})

const samplePositions = [
  position('现金', 10),
  position('黄金', 15),
  position('债券', 50),
  position('权益', 25),
]

async function protectedCounts() {
  const [positions, transactions] = await Promise.all([
    prisma.position.count(),
    prisma.transaction.count(),
  ])
  return { positions, transactions }
}

async function main() {
  const globalBefore = await protectedCounts()
  assert.equal(ALIPAY_ALLOCATION_STRATEGY.id, 'approved_allocation_v5_balanced_10_30_30_30_2026')
  assert.equal(ALIPAY_ALLOCATION_STRATEGY.effectiveUntil, null)
  assert.deepEqual(ALIPAY_ALLOCATION_STRATEGY.weights, policyWeights)
  const beforeResolution = resolveAlipayAllocationStrategy({}, beforeEffective)
  assert.equal(beforeResolution.status, 'not_yet_effective')
  assert.equal(beforeResolution.manualDraftAllowed, false)
  const beforePlan = buildAllocationPlanFromPositions(samplePositions, { asOf: beforeEffective })
  assert.equal(beforePlan.strategyActions.rebalanceRequired, false)
  assert.deepEqual(beforePlan.strategyActions.triggeredBuckets, [])
  assert.equal(beforePlan.executionBoundary.manualDraftAllowed, false)

  // v5 has no calendar expiry; a historical v4 confirmation must not activate 25% buckets.
  const staleSettings = { alipayAllocationStrategyTransition: {
    schemaVersion: ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION,
    confirmed: true,
    confirmedAt: afterNewYear.toISOString(),
    confirmedBy: 'synthetic-historical-confirmation',
    fromStrategyId: ALIPAY_ALLOCATION_STRATEGY.id,
    toStrategyId: ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id,
  } }
  for (const asOf of [beforeNewYear, afterNewYear, terminalReview]) {
    for (const settings of [{}, staleSettings]) {
      const resolution = resolveAlipayAllocationStrategy(settings, asOf)
      assert.equal(resolution.status, 'active')
      assert.equal(resolution.strategy.id, ALIPAY_ALLOCATION_STRATEGY.id)
      assert.deepEqual(resolution.strategy.weights, policyWeights)
      assert.equal(resolution.confirmationRequired, false)
      assert.equal(resolution.confirmation, null)
      assert.equal(resolution.nextStrategy, null)
      const plan = buildAllocationPlanFromPositions(samplePositions, { asOf, settings })
      assert.equal(plan.strategyContract.id, ALIPAY_ALLOCATION_STRATEGY.id)
      assert.deepEqual(plan.strategyContract.weights, policyWeights)
      assert.equal(plan.strategyTransition.confirmation, null)
      assert.equal(plan.executionBoundary.createsBrokerOrder, false)
      for (const lock of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed'] as const) {
        assert.equal(plan.executionBoundary[lock], false)
      }
    }
  }
  assert.deepEqual(ALIPAY_CONSERVATIVE_TRANSITION_POLICY.stages.map(stage => ({ id: stage.stageId, weights: stage.weights })), [
    { id: 'S0_STABILIZE_CASH', weights: { cash: 10, gold: 15, bond: 47.5, equity: 27.5 } },
    { id: 'S1_CONSERVATIVE_REBUILD', weights: { cash: 10, gold: 20, bond: 42.5, equity: 27.5 } },
    { id: 'S2_DEFENSIVE_BALANCE', weights: { cash: 10, gold: 22.5, bond: 37.5, equity: 30 } },
    { id: 'S3_NEUTRAL_TRANSITION', weights: { cash: 10, gold: 25, bond: 35, equity: 30 } },
    { id: 'S4_APPROACH_TARGET', weights: { cash: 10, gold: 27.5, bond: 32.5, equity: 30 } },
    { id: 'S5_TERMINAL_TARGET', weights: policyWeights },
  ])

  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@local.test`,
      name: 'WF4 portfolio policy contract user',
      passwordHash: 'wf4-contract-no-login',
      settings: JSON.stringify({ syntheticSentinel: 'unchanged-by-refused-transition' }),
    },
  })

  const settingsBefore = (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings
  for (const asOf of [beforeNewYear, afterNewYear, terminalReview]) {
    await assert.rejects(
      () => allocationPolicyService.confirmPermanentPortfolioStrategy({ userId, confirmed: true, confirmedBy: 'wf4-contract', asOf }),
      (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409
        && /持续有效/.test(error.message),
    )
  }
  for (const input of [{ confirmed: false, confirmedBy: 'wf4-contract' }, { confirmed: true, confirmedBy: ' ' }]) {
    await assert.rejects(
      () => allocationPolicyService.confirmPermanentPortfolioStrategy({ userId, ...input, asOf: afterNewYear }),
      (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 400,
    )
  }
  const storedUser = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  assert.equal(storedUser.settings, settingsBefore, 'refused and repeated transitions must not write settings')
  const currentPlan = await allocationPolicyService.getCurrentPlan(userId, afterNewYear)
  assert.equal(currentPlan.strategyContract.id, ALIPAY_ALLOCATION_STRATEGY.id)
  assert.equal(currentPlan.strategyContract.status, 'active')
  assert.deepEqual(currentPlan.strategyContract.weights, policyWeights)

  const globalAfter = await protectedCounts()
  assert.deepEqual(globalAfter, globalBefore, 'WF-4 strategy confirmation must not create positions or transactions')

  const output = {
    schemaVersion: 'fams.investment-workflow.portfolio-policy-audit.v2',
    status: 'passed',
    inputKind: 'synthetic_control',
    policyState: {
      asOf: afterNewYear.toISOString(),
      strategyId: currentPlan.strategyContract.id,
      strategyStatus: currentPlan.strategyContract.status,
      effectiveUntil: ALIPAY_ALLOCATION_STRATEGY.effectiveUntil,
      weights: policyWeights,
    },
    boundaryContract: {
      yearBoundary: afterNewYear.toISOString(),
      beforeEffectiveDraftBlocked: true,
      calendarDoesNotSwitchPolicy: true,
      staleConfirmationIgnored: true,
      obsoleteTransitionRefused: true,
      refusedTransitionSettingsUnchanged: true,
      stagedTargetsPreserved: true,
    },
    protectedTablesUnchanged: globalAfter,
    permissionState: {
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    },
  }
  const evidenceDir = resolve(process.cwd(), '../docs/automation-audits/investment-workflow/WF-4/evidence')
  await mkdir(evidenceDir, { recursive: true })
  await writeFile(resolve(evidenceDir, 'portfolio-policy-transition-audit.json'), JSON.stringify(output, null, 2))
  console.log(JSON.stringify(output, null, 2))
}

main().finally(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
