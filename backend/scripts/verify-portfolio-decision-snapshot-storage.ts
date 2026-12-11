import assert from 'node:assert/strict'
import { prisma } from '../src/db/prisma.js'
import {
  portfolioDecisionSnapshotService,
  type CreatePortfolioDecisionSnapshotInput,
} from '../src/services/allocation/portfolioDecisionSnapshotService.js'

const isolatedDatabaseUrl = process.env.DATABASE_URL || ''
if (!isolatedDatabaseUrl.startsWith('file:/tmp/fams-decision-snapshot-')) {
  throw new Error('decision_snapshot_storage_test_requires_isolated_tmp_database')
}

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)
const HASH_C = 'c'.repeat(64)
const HASH_D = 'd'.repeat(64)
const HASH_E = 'e'.repeat(64)

await prisma.$executeRawUnsafe(`CREATE TABLE "PortfolioExposureSnapshot" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"calculationMode" TEXT NOT NULL,"asOf" DATETIME NOT NULL,"createdAt" DATETIME NOT NULL,"inputHash" TEXT NOT NULL)`)
await prisma.$executeRawUnsafe(`CREATE TABLE "ManagedStrategyConfigVersion" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"configHash" TEXT NOT NULL,"status" TEXT NOT NULL)`)
await prisma.$executeRawUnsafe(`CREATE TABLE "PortfolioAllocationPlanVersion" ("userId" TEXT NOT NULL,"status" TEXT NOT NULL,"version" INTEGER NOT NULL,"planHash" TEXT NOT NULL,"planJson" TEXT NOT NULL)`)
await prisma.$executeRawUnsafe(`CREATE TABLE "Operation" ("id" TEXT PRIMARY KEY,"userId" TEXT NOT NULL)`)

const asOf = '2026-10-25'
await prisma.$executeRawUnsafe(
  `INSERT INTO "PortfolioExposureSnapshot" VALUES (?,?,?,?,?,?)`,
  'exposure-1', 'default', 'economic_exposure_lookthrough', `${asOf}T00:00:00.000Z`, `${asOf}T01:00:00.000Z`, `sha256:${HASH_A}`,
)
await prisma.$executeRawUnsafe(`INSERT INTO "ManagedStrategyConfigVersion" VALUES (?,?,?,?)`, 'current-1', 'default', HASH_B, 'reference')
await prisma.$executeRawUnsafe(`INSERT INTO "ManagedStrategyConfigVersion" VALUES (?,?,?,?)`, 'target-1', 'default', HASH_C, 'active')
await prisma.$executeRawUnsafe(`INSERT INTO "PortfolioAllocationPlanVersion" VALUES (?,?,?,?,?)`, 'default', 'active', 7, HASH_D, JSON.stringify({ decisionKernel: { decisionKernelHash: HASH_E } }))
await prisma.$executeRawUnsafe(`INSERT INTO "Operation" VALUES (?,?)`, 'operation-1', 'default')

const input: CreatePortfolioDecisionSnapshotInput = {
  userId: 'default',
  asOfDate: asOf,
  sourceOperationId: 'operation-1',
  exposureSnapshot: { id: 'exposure-1', inputHash: `sha256:${HASH_A}` },
  currentStrategyVersion: { id: 'current-1', configHash: HASH_B },
  targetStrategyVersion: { id: 'target-1', configHash: HASH_C },
  activePlan: { planHash: HASH_D, version: 7 },
  decisionKernelHash: HASH_E,
  decisionPayload: { bucketDecisions: [] },
  exposureUncertainty: {
    cash: { lowerPct: 9, basePct: 10, upperPct: 11, method: 'direct', evidenceType: 'direct_position', asOfDate: asOf, sourceRefs: ['cash'] },
    gold: { lowerPct: 29, basePct: 30, upperPct: 31, method: 'verified', evidenceType: 'verified_lookthrough', asOfDate: asOf, sourceRefs: ['gold'] },
    bond: { lowerPct: 29, basePct: 30, upperPct: 31, method: 'verified', evidenceType: 'verified_lookthrough', asOfDate: asOf, sourceRefs: ['bond'] },
    equity: { lowerPct: 29, basePct: 30, upperPct: 31, method: 'verified', evidenceType: 'verified_lookthrough', asOfDate: asOf, sourceRefs: ['equity'] },
  },
  riskEvidence: {
    actualAccountNav: {
      status: 'ready',
      asOfDate: asOf,
      cashflowAdjusted: true,
      sourceRef: 'nav',
      currentValue: 400_000,
      highWatermarkValue: 420_000,
      drawdownPct: -4.7619,
    },
    mappingQualification: { status: 'qualified', qualifiedBuckets: ['cash', 'gold', 'bond', 'equity'], sourceHash: HASH_A },
    perLegStress: { status: 'complete', requiredLegIds: [], reviewedLegIds: [] },
  },
}

await portfolioDecisionSnapshotService.ensureStorage()
const first = await portfolioDecisionSnapshotService.createUsing(prisma, input)
const second = await portfolioDecisionSnapshotService.createUsing(prisma, input)
assert.equal(first.reused, false)
assert.equal(second.reused, true)
assert.equal(second.id, first.id)
assert.equal(first.integrity.status, 'verified')
assert.equal(first.readinessStatus, 'transaction_grade_candidate')

const latest = await portfolioDecisionSnapshotService.getLatest('default')
assert.equal(latest?.id, first.id)
assert.equal(latest?.integrity.status, 'verified')
const latestForPlan = await portfolioDecisionSnapshotService.getLatestForPlan('default', HASH_D)
assert.equal(latestForPlan?.id, first.id)
assert.equal(latestForPlan?.activePlanHash, HASH_D)

await assert.rejects(
  () => prisma.$executeRawUnsafe(`UPDATE "PortfolioDecisionSnapshot" SET "createdBy"='tamper' WHERE "id"=?`, first.id),
  /portfolio_decision_snapshot_immutable/,
)
await assert.rejects(
  () => prisma.$executeRawUnsafe(`DELETE FROM "PortfolioDecisionSnapshot" WHERE "id"=?`, first.id),
  /portfolio_decision_snapshot_immutable/,
)

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    referencedFactsVerified: true,
    appendOnlyInsert: true,
    idempotentByDecisionHash: true,
    readIntegrityRecalculation: true,
    latestSnapshotResolvedByActivePlanHash: true,
    updateAndDeleteRejectedByDatabase: true,
  },
}, null, 2))

await prisma.$disconnect()
