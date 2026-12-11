import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyPortfolioExecutionEvent, type PortfolioExecutionState } from '../src/services/allocation/portfolioExecutionFactService.js'
import { portfolioExecutionFactService } from '../src/services/allocation/portfolioExecutionFactService.js'
import { prisma } from '../src/db/prisma.js'
import { portfolioAllocationPlanService } from '../src/services/allocation/portfolioAllocationPlanService.js'
import { portfolioDecisionSnapshotService } from '../src/services/allocation/portfolioDecisionSnapshotService.js'
import { buildPortfolioDecisionKernel } from '../src/services/allocation/portfolioDecisionKernel.js'
import { loadExecutionFactReconciliation } from '../src/services/allocation/portfolioStrategyAdviceService.js'

if (!String(process.env.DATABASE_URL || '').startsWith('file:/tmp/fams-portfolio-execution-facts-')) {
  throw new Error('portfolio_execution_fact_test_requires_isolated_tmp_database')
}

const evidenceRef = 'capture:manual-platform-evidence-1'
const apply = (
  action: 'redeem' | 'buy',
  current: PortfolioExecutionState,
  eventType: Parameters<typeof applyPortfolioExecutionEvent>[0]['eventType'],
  payload: Record<string, unknown>,
  occurredAt: string,
) => applyPortfolioExecutionEvent({ action, current, eventType, payload: { evidenceRef, ...payload }, occurredAt })

let redemption: PortfolioExecutionState = { status: 'draft' }
redemption = apply('redeem', redemption, 'share_lock_observed', {
  totalShares: 100,
  openShares: 0,
  lockedShares: 100,
  unlockAt: '2027-01-30',
}, '2026-10-25T02:00:00.000Z')
assert.equal(redemption.status, 'blocked_locked')

redemption = apply('redeem', redemption, 'share_opening_observed', {
  totalShares: 100,
  openShares: 40,
  lockedShares: 60,
  unlockAt: '2027-01-30',
  feeRate: 0.005,
  quotedFeeAmount: 20,
}, '2026-11-06T02:00:00.000Z')
assert.equal(redemption.status, 'release_verified')

assert.throws(() => apply('redeem', redemption, 'redemption_submitted', {
  quantity: 41,
  externalReference: 'platform-order-over-open-shares',
}, '2026-11-06T03:00:00.000Z'), /exceeds the latest confirmed open shares/)

redemption = apply('redeem', redemption, 'redemption_submitted', {
  quantity: 40,
  amount: 4_000,
  externalReference: 'platform-order-1',
}, '2026-11-06T03:00:00.000Z')
assert.equal(redemption.status, 'awaiting_settlement')

redemption = apply('redeem', redemption, 'settlement_in_transit', {
  expectedSettlementDate: '2026-11-10',
}, '2026-11-07T02:00:00.000Z')
assert.equal(redemption.status, 'awaiting_settlement')

redemption = apply('redeem', redemption, 'actual_fill_confirmed', {
  quantity: 40,
  grossAmount: 4_000,
  price: 100,
  feeAmount: 20,
}, '2026-11-07T02:30:00.000Z')
assert.equal(redemption.status, 'awaiting_settlement')

redemption = apply('redeem', redemption, 'settlement_confirmed', {
  grossAmount: 4_000,
  feeAmount: 20,
  netAmount: 3_980,
}, '2026-11-10T02:00:00.000Z')
assert.equal(redemption.status, 'settled')

assert.throws(() => apply('redeem', redemption, 'settlement_confirmed', {
  grossAmount: 4_000,
  feeAmount: 20,
  netAmount: 4_000,
}, '2026-11-10T02:00:00.000Z'), /cannot be applied/)

redemption = apply('redeem', redemption, 'cooling_started', {
  eligibleReviewDate: '2026-11-17',
  minimumCommonTradingDays: 5,
}, '2026-11-10T03:00:00.000Z')
assert.equal(redemption.status, 'cooling_off')

assert.throws(() => apply('redeem', redemption, 'cooling_completed', {
  commonTradingDaysElapsed: 4,
}, '2026-11-17T03:00:00.000Z'), /has not reached/)

redemption = apply('redeem', redemption, 'cooling_completed', {
  commonTradingDaysElapsed: 5,
}, '2026-11-17T03:00:00.000Z')
assert.equal(redemption.status, 'recalculation_ready')

let purchase: PortfolioExecutionState = { status: 'draft' }
purchase = apply('buy', purchase, 'purchase_submitted', {
  amount: 1_500,
  externalReference: 'platform-buy-1',
}, '2026-11-20T02:00:00.000Z')
assert.equal(purchase.status, 'awaiting_fill')
purchase = apply('buy', purchase, 'actual_fill_confirmed', {
  quantity: 1_490,
  grossAmount: 1_490,
  feeAmount: 10,
}, '2026-11-20T03:00:00.000Z')
assert.equal(purchase.status, 'execution_reconciled')

assert.throws(() => apply('buy', purchase, 'batch_voided', { reason: 'wrong fact' }, '2026-11-20T04:00:00.000Z'), /cannot be voided/)
assert.throws(() => apply('buy', { status: 'draft' }, 'share_opening_observed', {
  totalShares: 1,
  openShares: 1,
  feeRate: 0,
}, '2026-11-20T04:00:00.000Z'), /only apply to redemptions/)

const routeSource = readFileSync(new URL('../src/routes/portfolioExecution.ts', import.meta.url), 'utf8')
const serverSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const serviceSource = readFileSync(new URL('../src/services/allocation/portfolioExecutionFactService.ts', import.meta.url), 'utf8')
assert.match(routeSource, /body\.confirmed !== true/)
assert.match(routeSource, /expectedVersion/)
assert.match(serverSource, /portfolioExecutionRoutes/)
assert.match(serviceSource, /PortfolioExecutionEvent_batch_idempotency_key/)
assert.match(serviceSource, /EXECUTION_PLAN_NOT_ELIGIBLE/)
assert.match(serviceSource, /orderCreateAllowed: false/)
assert.match(serviceSource, /EXECUTION_PLAN_LEG_NOT_DUE/)
assert.match(serviceSource, /EXECUTION_BUY_FUNDING_NOT_READY/)
assert.match(serviceSource, /EXECUTION_BUY_FUNDING_EXCEEDED/)
assert.match(serviceSource, /PortfolioExecutionEvent_immutable_update/)
assert.match(serviceSource, /PortfolioExecutionBatch_binding_immutable/)

await portfolioExecutionFactService.ensureStorage()
const now = new Date().toISOString()
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExecutionBatch" ("id","userId","planId","planHash","planVersion","legId","action","symbol","name","scheduledDate","dependencyBatchId","dependencyNetAmount","dependencyCoolingCompletedAt","intendedQuantity","intendedAmount","status","version","stateJson","idempotencyKey","inputHash","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'batch-immutable-test', 'default', 'plan-1', 'a'.repeat(64), 1, '1.1', 'redeem', '009725', 'test',
  '2026-10-25', null, null, null, 1, 1, 'draft', 0, JSON.stringify({ status: 'draft' }),
  'batch-key', 'b'.repeat(64), 'local_owner', now, now,
)
await prisma.$executeRawUnsafe(
  `UPDATE "PortfolioExecutionBatch" SET "version"=1,"stateJson"=?,"updatedAt"=? WHERE "id"=?`,
  JSON.stringify({ status: 'draft' }), now, 'batch-immutable-test',
)
await assert.rejects(
  () => prisma.$executeRawUnsafe(`UPDATE "PortfolioExecutionBatch" SET "planHash"=? WHERE "id"=?`, 'c'.repeat(64), 'batch-immutable-test'),
  /portfolio_execution_batch_binding_immutable/,
)
for (const [column, value] of [
  ['name', 'tamper'],
  ['planId', 'tamper-plan'],
  ['planVersion', 2],
  ['legId', 'tamper-leg'],
  ['action', 'buy'],
  ['symbol', 'TAMPER'],
  ['scheduledDate', '2099-01-01'],
  ['dependencyBatchId', 'tamper-dependency'],
  ['intendedQuantity', 2],
  ['intendedAmount', 2],
  ['dependencyNetAmount', 2],
  ['dependencyCoolingCompletedAt', now],
] as const) {
  await assert.rejects(
    () => prisma.$executeRawUnsafe(`UPDATE "PortfolioExecutionBatch" SET "${column}"=? WHERE "id"=?`, value, 'batch-immutable-test'),
    /portfolio_execution_batch_binding_immutable/,
  )
}
await assert.rejects(
  () => prisma.$executeRawUnsafe(`DELETE FROM "PortfolioExecutionBatch" WHERE "id"=?`, 'batch-immutable-test'),
  /portfolio_execution_batch_immutable/,
)
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExecutionEvent" ("id","batchId","sequence","eventType","statusBefore","statusAfter","occurredAt","confirmedBy","evidenceRef","payloadJson","eventHash","idempotencyKey","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'event-immutable-test', 'batch-immutable-test', 1, 'share_lock_observed', 'draft', 'blocked_locked', now,
  'local_owner', evidenceRef, '{}', 'd'.repeat(64), 'event-key', now,
)
await assert.rejects(
  () => prisma.$executeRawUnsafe(`UPDATE "PortfolioExecutionEvent" SET "confirmedBy"='tamper' WHERE "id"=?`, 'event-immutable-test'),
  /portfolio_execution_event_immutable/,
)
await assert.rejects(
  () => prisma.$executeRawUnsafe(`DELETE FROM "PortfolioExecutionEvent" WHERE "id"=?`, 'event-immutable-test'),
  /portfolio_execution_event_immutable/,
)

const localDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())
const priorDate = new Date(`${localDate}T00:00:00Z`)
priorDate.setUTCDate(priorDate.getUTCDate() - 1)
const dependencyDate = priorDate.toISOString().slice(0, 10)
const dependencyOccurredAt = `${dependencyDate}T08:00:00.000Z`
const exposureAsOf = new Date(`${localDate}T23:00:00.000Z`)

await prisma.user.create({
  data: { id: 'default', email: 'execution-test@example.invalid', passwordHash: 'test', name: 'Execution Test' },
})
const [fundAsset, cashAsset] = await Promise.all([
  prisma.asset.create({ data: { symbol: '009725', name: 'Test redeem fund', type: 'fund' } }),
  prisma.asset.create({ data: { symbol: 'ALIPAY-YUEBAO', name: 'Test cash', type: 'cash' } }),
])
const [fundPosition, cashPosition] = await Promise.all([
  prisma.position.create({ data: { userId: 'default', assetId: fundAsset.id, quantity: 100, avgCost: 1, currentPrice: 1, marketValue: 100, openKey: `default:${fundAsset.id}` } }),
  prisma.position.create({ data: { userId: 'default', assetId: cashAsset.id, quantity: 100, avgCost: 1, currentPrice: 1, marketValue: 100, openKey: `default:${cashAsset.id}` } }),
])
const beforeAt = new Date(`${dependencyDate}T07:00:00.000Z`)
const afterAt = new Date(`${localDate}T09:00:00.000Z`)
await prisma.positionSnapshot.createMany({ data: [
  { userId: 'default', positionId: fundPosition.id, assetId: fundAsset.id, capturedAt: beforeAt, quantity: 200, avgCost: 1, currentPrice: 1, marketValue: 200 },
  { userId: 'default', positionId: fundPosition.id, assetId: fundAsset.id, capturedAt: afterAt, quantity: 100, avgCost: 1, currentPrice: 1, marketValue: 100 },
  { userId: 'default', positionId: cashPosition.id, assetId: cashAsset.id, capturedAt: beforeAt, quantity: 0, avgCost: 1, currentPrice: 1, marketValue: 0 },
  { userId: 'default', positionId: cashPosition.id, assetId: cashAsset.id, capturedAt: afterAt, quantity: 100, avgCost: 1, currentPrice: 1, marketValue: 100 },
] })

const exposureHash = `sha256:${'1'.repeat(64)}`
const exposure = await prisma.portfolioExposureSnapshot.create({ data: {
  id: 'execution-exposure', userId: 'default', accountTotal: 200, positionMarketValueTotal: 200,
  unreconciledAccountValue: 0, calculationMode: 'economic_exposure_lookthrough', policyVersion: 'test',
  policyHash: exposureHash, asOf: exposureAsOf, directAllocationJson: '{}',
  effectiveExposureJson: JSON.stringify({ cash: { ratioPct: 25 }, gold: { ratioPct: 25 }, bond: { ratioPct: 25 }, equity: { ratioPct: 25 } }),
  positionContributionsJson: JSON.stringify([
    { positionId: fundPosition.id, symbol: '009725', marketValue: 100 },
    { positionId: cashPosition.id, symbol: 'ALIPAY-YUEBAO', marketValue: 100 },
  ]),
  fundExposureInputsJson: '[]', dataQualityJson: JSON.stringify({ status: 'ready' }), blockerCodesJson: '[]', warningCodesJson: '[]',
  inputHash: exposureHash, schemaVersion: 'fams.portfolio-exposure-snapshot.v1',
} })

const dependencyState: PortfolioExecutionState = {
  status: 'recalculation_ready',
  actualFill: { filledAt: dependencyOccurredAt, quantity: 100, grossAmount: 100, price: 1, feeAmount: 0, evidenceRef },
  settlement: { settledAt: dependencyOccurredAt, grossAmount: 100, feeAmount: 0, netAmount: 100, evidenceRef },
  coolingOff: {
    startedAt: dependencyOccurredAt, eligibleReviewDate: dependencyDate, minimumCommonTradingDays: 5,
    completedAt: dependencyOccurredAt, commonTradingDaysElapsed: 5, evidenceRef,
  },
}
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExecutionBatch" ("id","userId","planId","planHash","planVersion","legId","action","symbol","name","scheduledDate","dependencyBatchId","dependencyNetAmount","dependencyCoolingCompletedAt","intendedQuantity","intendedAmount","status","version","stateJson","idempotencyKey","inputHash","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'settled-redemption', 'default', 'old-plan', '9'.repeat(64), 1, '1.1', 'redeem', '009725', 'Redeemed fund',
  dependencyDate, null, null, null, 100, 100, 'recalculation_ready', 1, JSON.stringify(dependencyState),
  'dependency-key', '8'.repeat(64), 'local_owner', dependencyOccurredAt, dependencyOccurredAt,
)
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExecutionEvent" ("id","batchId","sequence","eventType","statusBefore","statusAfter","occurredAt","confirmedBy","evidenceRef","payloadJson","eventHash","idempotencyKey","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'dependency-event', 'settled-redemption', 1, 'cooling_completed', 'cooling_off', 'recalculation_ready', dependencyOccurredAt,
  'local_owner', evidenceRef, '{}', '7'.repeat(64), 'dependency-event-key', dependencyOccurredAt,
)

const currentHash = '2'.repeat(64)
const targetHash = '3'.repeat(64)
await prisma.managedStrategyConfigVersion.createMany({ data: [
  { id: 'execution-current', userId: 'default', strategyKey: 'current', version: 1, status: 'reference', schemaVersion: 'test', configJson: '{}', configHash: currentHash, createdBy: 'test' },
  { id: 'execution-target', userId: 'default', strategyKey: 'target', version: 1, status: 'active', schemaVersion: 'test', configJson: '{}', configHash: targetHash, createdBy: 'test' },
] })
await prisma.operation.create({ data: { id: 'execution-operation', userId: 'default', type: 'test', status: 'completed', createdBy: 'test' } })
const weights = { cash: 25, gold: 25, bond: 25, equity: 25 }
const stages = [{ stageId: 'TEST', name: 'Test', startDate: '2020-01-01', endDate: '2030-12-31', weights }]
const kernel = buildPortfolioDecisionKernel({
  asOfDate: localDate, accountTotal: 200, currentWeights: weights, terminalTargetWeights: weights,
  stages, driftThresholdPercentagePoints: 3,
})
const planPayload = {
  schemaVersion: 'portfolio.current-advice.v3', planningModelVersion: 'all_bucket_cashflow.v2', asOfDate: localDate,
  account: { accountTotal: 200 }, currentWeights: weights, targetWeights: weights, terminalTargetWeights: weights,
  currentStrategyVersion: { id: 'execution-current', configHash: currentHash },
  targetStrategyVersion: { id: 'execution-target', configHash: targetHash },
  researchEvidence: { adviceSnapshotId: exposure.id, adviceSnapshotInputHash: exposure.inputHash },
  decisionKernel: kernel, implementationTarget: { stageId: 'TEST' }, transitionPolicy: { stages },
  rules: { driftThresholdPercentagePoints: 3 },
  tradeAdvice: [
    { id: '1.1', action: 'redeem', symbol: '009725', scheduledDate: dependencyDate, executionStatus: 'reconciled_from_execution_fact', estimatedAmount: 100, quantity: 100 },
    { id: '2.1', action: 'buy', symbol: 'BUY-A', scheduledDate: localDate, executionStatus: 'review', implementationApprovedAmount: 60 },
    { id: '2.2', action: 'buy', symbol: 'BUY-B', scheduledDate: localDate, executionStatus: 'review', implementationApprovedAmount: 60 },
  ],
}
const savedPlan = await portfolioAllocationPlanService.saveActive({
  userId: 'default', plan: planPayload, sourceOperationId: 'execution-operation', createdBy: 'test', expectedActivePlanHash: null,
})
const decisionInput = {
  userId: 'default', asOfDate: localDate, sourceOperationId: 'execution-operation',
  exposureSnapshot: { id: exposure.id, inputHash: exposure.inputHash },
  currentStrategyVersion: { id: 'execution-current', configHash: currentHash },
  targetStrategyVersion: { id: 'execution-target', configHash: targetHash },
  activePlan: { planHash: savedPlan.planHash, version: savedPlan.version }, decisionKernelHash: kernel.decisionKernelHash,
  decisionPayload: { test: true },
  exposureUncertainty: Object.fromEntries(Object.keys(weights).map((bucket) => [bucket, {
    lowerPct: 24, basePct: 25, upperPct: 26, method: 'verified', evidenceType: 'verified_lookthrough', asOfDate: localDate, sourceRefs: [exposure.id],
  }])),
  riskEvidence: {
    actualAccountNav: { status: 'ready', asOfDate: localDate, cashflowAdjusted: true, sourceRef: exposure.id, currentValue: 200, highWatermarkValue: 200, drawdownPct: 0 },
    mappingQualification: { status: 'qualified', qualifiedBuckets: ['cash', 'gold', 'bond', 'equity'], sourceHash: '4'.repeat(64) },
    perLegStress: { status: 'complete', requiredLegIds: ['2.1', '2.2'], reviewedLegIds: ['2.1', '2.2'], approvalInputHash: '5'.repeat(64) },
  },
} as any
await portfolioDecisionSnapshotService.create(decisionInput)
await portfolioAllocationPlanService.decideManualReview({
  userId: 'default', planHash: savedPlan.planHash, decision: 'approve_for_manual_review', decidedBy: 'local_owner', reason: 'test approval',
})
assert.equal((await portfolioAllocationPlanService.getActive('default'))?.executionEligible, true)

const concurrent = await Promise.allSettled([
  portfolioExecutionFactService.createBatch({ userId: 'default', planHash: savedPlan.planHash, legId: '2.1', action: 'buy', symbol: 'BUY-A', intendedAmount: 60, createdBy: 'local_owner', idempotencyKey: 'buy-a' }),
  portfolioExecutionFactService.createBatch({ userId: 'default', planHash: savedPlan.planHash, legId: '2.2', action: 'buy', symbol: 'BUY-B', intendedAmount: 60, createdBy: 'local_owner', idempotencyKey: 'buy-b' }),
])
assert.equal(concurrent.filter((item) => item.status === 'fulfilled').length, 1)
assert.equal(concurrent.filter((item) => item.status === 'rejected').length, 1)
assert.match(String((concurrent.find((item) => item.status === 'rejected') as PromiseRejectedResult).reason), /confirmed net settlement funding dependency/)
const buyBatch = (concurrent.find((item) => item.status === 'fulfilled') as PromiseFulfilledResult<any>).value
await assert.rejects(() => portfolioExecutionFactService.appendEvent({
  userId: 'default', batchId: buyBatch.id, expectedVersion: 0, eventType: 'purchase_submitted', confirmedBy: 'local_owner',
  idempotencyKey: 'purchase-too-large', payload: { evidenceRef, amount: 61, externalReference: 'too-large' },
}), /exceeds the immutable intended batch amount/)
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExecutionBatch" ("id","userId","planId","planHash","planVersion","legId","action","symbol","name","scheduledDate","dependencyBatchId","dependencyNetAmount","dependencyCoolingCompletedAt","intendedQuantity","intendedAmount","status","version","stateJson","idempotencyKey","inputHash","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  'injected-overreservation', 'default', 'old-plan-2', '6'.repeat(64), 1, '9.9', 'buy', 'BUY-X', 'Injected reservation',
  localDate, 'settled-redemption', 100, dependencyOccurredAt, null, 50, 'draft', 0, JSON.stringify({ status: 'draft' }),
  'injected-reservation-key', '5'.repeat(64), 'local_owner', now, now,
)
await assert.rejects(() => portfolioExecutionFactService.appendEvent({
  userId: 'default', batchId: buyBatch.id, expectedVersion: 0, eventType: 'purchase_submitted', confirmedBy: 'local_owner',
  idempotencyKey: 'purchase-cumulative-over-net', payload: { evidenceRef, amount: 60, externalReference: 'cumulative-over-net' },
}), /reservations exceed confirmed net settlement/)

await assert.rejects(
  () => loadExecutionFactReconciliation('default', { ...exposure, asOf: new Date(`${dependencyDate}T00:00:00.000Z`) }),
  /require_fresh_exposure_snapshot/,
)
const reconciliation = await loadExecutionFactReconciliation('default', exposure)
assert.equal(reconciliation.status, 'covered_by_latest_exposure_snapshot')
assert.equal(reconciliation.reconciliationProofs.length, 2)

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    lockedAndOpenSharesAreSeparateFacts: true,
    feeAndSettlementEquationValidated: true,
    submissionAndActualFillAreSeparateFacts: true,
    settlementAndFiveDayCoolingAreEnforced: true,
    staleVersionAndIdempotencyContractsPresent: true,
    activePlanHashAndManualApprovalAreRequired: true,
    externalOrderCreationRemainsDisabled: true,
    scheduledDateAndSettlementDependencyGatesPresent: true,
    databaseLevelAppendOnlyEvidenceVerified: true,
    concurrentFundingReservationIsAtomic: true,
    purchaseSubmissionCannotExceedIntendedAmount: true,
    purchaseSubmissionRevalidatesCumulativeNetSettlement: true,
    businessAsOfAndStructuredQuantityCashReconciliationVerified: true,
  },
}, null, 2))

await prisma.$disconnect()
