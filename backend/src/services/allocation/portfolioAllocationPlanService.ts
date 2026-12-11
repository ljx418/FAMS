import { createHash, randomUUID } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import { buildPortfolioDecisionKernel } from './portfolioDecisionKernel.js'
import { portfolioDecisionSnapshotService } from './portfolioDecisionSnapshotService.js'

const PLAN_KEY = 'alipay_conservative_staged_10_30_30_30_migration'
const REQUIRED_PLANNING_MODEL_VERSION = 'all_bucket_cashflow.v2'
const DEFAULT_MANUAL_APPROVAL_TTL_HOURS = 24

type RawDbClient = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
}

type SaveActiveInput = {
  userId?: string
  plan: any
  sourceOperationId: string
  createdBy?: string
  expectedActivePlanHash?: string | null
}

type PlanRow = {
  id: string
  userId: string
  planKey: string
  version: number
  status: string
  schemaVersion: string
  planJson: string
  planHash: string
  sourceOperationId: string
  createdBy: string
  createdAt: string
  updatedAt: string
}

type PlanVersionFloorRow = {
  lastKnownVersion: number
  reason?: string
  evidenceHash?: string
  createdAt?: string
  updatedAt?: string
}

type PlanApprovalRow = {
  id: string
  userId: string
  planHash: string
  decision: string
  reason: string
  decidedBy: string
  createdAt: string
  inputHash?: string
}

const shanghaiDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(now)

export function nextPortfolioAllocationPlanVersion(currentMax: number, recoveryFloor: number) {
  const normalizedCurrent = Number.isInteger(currentMax) && currentMax > 0 ? currentMax : 0
  const normalizedFloor = Number.isInteger(recoveryFloor) && recoveryFloor > 0 ? recoveryFloor : 0
  return Math.max(normalizedCurrent, normalizedFloor) + 1
}

export const canonicalizePortfolioAllocationPlan = (plan: any) => ({
  schemaVersion: plan?.schemaVersion,
  planningModelVersion: plan?.planningModelVersion,
  asOfDate: plan?.asOfDate,
  account: plan?.account,
  currentStrategyVersion: plan?.currentStrategyVersion,
  targetStrategyVersion: plan?.targetStrategyVersion,
  researchEvidence: plan?.researchEvidence,
  currentWeights: plan?.currentWeights,
  targetWeights: plan?.targetWeights,
  decisionKernel: plan?.decisionKernel,
  targetInstruments: plan?.targetInstruments,
  implementationTarget: plan?.implementationTarget,
  terminalTargetWeights: plan?.terminalTargetWeights,
  bucketGaps: plan?.bucketGaps,
  terminalBucketGaps: plan?.terminalBucketGaps,
  transitionBaseline: plan?.transitionBaseline,
  transitionPolicy: plan?.transitionPolicy,
  planningHorizon: plan?.planningHorizon,
  nearTermHorizon: plan?.nearTermHorizon,
  phases: plan?.phases,
  nearTermPlan: plan?.nearTermPlan,
  fourMonthPlan: plan?.fourMonthPlan,
  priceAwareExecutionPolicy: plan?.priceAwareExecutionPolicy,
  tradeAdvice: plan?.tradeAdvice,
  disasterRiskAssessment: plan?.disasterRiskAssessment ? {
    ...plan.disasterRiskAssessment,
    generatedAt: undefined,
  } : undefined,
  transactionReadiness: plan?.transactionReadiness,
  workflowAssessment: plan?.workflowAssessment,
  executionFactReconciliation: plan?.executionFactReconciliation,
  approval: plan?.approval,
  explanation: plan?.explanation,
  rules: plan?.rules,
  executionBoundary: plan?.executionBoundary,
})

export const portfolioAllocationPlanHash = (plan: unknown) => createHash('sha256')
  .update(JSON.stringify(canonicalizePortfolioAllocationPlan(plan)))
  .digest('hex')

export function assertPortfolioAllocationPlanCas(expectedActivePlanHash: string | null | undefined, actualActivePlanHash: string | null) {
  if (expectedActivePlanHash !== undefined && actualActivePlanHash !== expectedActivePlanHash) {
    throw new Error(`portfolio_allocation_plan_compare_and_swap_conflict:${expectedActivePlanHash || 'null'}:${actualActivePlanHash || 'null'}`)
  }
}

export function assertPortfolioAllocationPlanApprovalBinding(input: {
  requestedPlanHash: string
  activePlanHash: string | null
  dynamicValidityStatus: string
}) {
  if (!/^[a-f0-9]{64}$/i.test(input.requestedPlanHash)) throw new Error('portfolio_allocation_plan_approval_hash_invalid')
  if (!input.activePlanHash || input.activePlanHash.toLowerCase() !== input.requestedPlanHash.toLowerCase()) {
    throw new Error('portfolio_allocation_plan_approval_active_hash_mismatch')
  }
  if (input.dynamicValidityStatus !== 'ready_for_manual_review') {
    throw new Error(`portfolio_allocation_plan_approval_invalidated:${input.dynamicValidityStatus}`)
  }
}

const present = (row: PlanRow) => {
  const plan = JSON.parse(row.planJson)
  const planningContractCurrent = plan?.planningModelVersion === REQUIRED_PLANNING_MODEL_VERSION
  return {
    id: row.id,
    userId: row.userId,
    planKey: row.planKey,
    version: Number(row.version),
    status: row.status === 'active' && !planningContractCurrent ? 'invalidated_by_planning_contract' : row.status,
    persistedStatus: row.status,
    planningContractCurrent,
    invalidReason: planningContractCurrent ? null : `planning_model_must_equal:${REQUIRED_PLANNING_MODEL_VERSION}`,
    schemaVersion: row.schemaVersion,
    planHash: row.planHash,
    sourceOperationId: row.sourceOperationId,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    plan,
  }
}

async function ensureTable() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioAllocationPlanVersion" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"planKey" TEXT NOT NULL,"version" INTEGER NOT NULL,"status" TEXT NOT NULL,"schemaVersion" TEXT NOT NULL,"planJson" TEXT NOT NULL,"planHash" TEXT NOT NULL,"sourceOperationId" TEXT NOT NULL,"createdBy" TEXT NOT NULL,"createdAt" DATETIME NOT NULL,"updatedAt" DATETIME NOT NULL)`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_userId_planKey_version_key" ON "PortfolioAllocationPlanVersion"("userId","planKey","version")`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_one_active_key" ON "PortfolioAllocationPlanVersion"("userId","planKey") WHERE "status"='active'`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_active_idx" ON "PortfolioAllocationPlanVersion"("userId","planKey","status")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersion_hash_idx" ON "PortfolioAllocationPlanVersion"("userId","planKey","planHash")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioAllocationPlanVersionFloor" ("userId" TEXT NOT NULL,"planKey" TEXT NOT NULL,"lastKnownVersion" INTEGER NOT NULL,"reason" TEXT NOT NULL,"evidenceHash" TEXT NOT NULL,"createdAt" DATETIME NOT NULL,"updatedAt" DATETIME NOT NULL,PRIMARY KEY ("userId","planKey"))`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioAllocationPlanVersionFloorEvent" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"planKey" TEXT NOT NULL,"lastKnownVersion" INTEGER NOT NULL,"reason" TEXT NOT NULL,"evidenceHash" TEXT NOT NULL,"createdAt" DATETIME NOT NULL)`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioAllocationPlanVersionFloorEvent_claim_key" ON "PortfolioAllocationPlanVersionFloorEvent"("userId","planKey","lastKnownVersion","evidenceHash")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioAllocationPlanApprovalEvent" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"planHash" TEXT NOT NULL,"decision" TEXT NOT NULL,"reason" TEXT NOT NULL,"decidedBy" TEXT NOT NULL,"createdAt" DATETIME NOT NULL)`)
  const approvalColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("PortfolioAllocationPlanApprovalEvent")`)
  if (!approvalColumns.some((column) => column.name === 'inputHash')) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "PortfolioAllocationPlanApprovalEvent" ADD COLUMN "inputHash" TEXT NOT NULL DEFAULT ''`)
  }
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioAllocationPlanApprovalEvent_lookup_idx" ON "PortfolioAllocationPlanApprovalEvent"("userId","planHash","createdAt")`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioAllocationPlanApprovalEvent_idempotency_key" ON "PortfolioAllocationPlanApprovalEvent"("userId","planHash","inputHash") WHERE "inputHash"<>''`)
}

async function latestApproval(userId: string, planHash: string,
  db: Pick<RawDbClient, '$queryRawUnsafe'> = prisma, now = new Date()) {
  const rows = await db.$queryRawUnsafe<PlanApprovalRow[]>(
    `SELECT * FROM "PortfolioAllocationPlanApprovalEvent" WHERE "userId"=? AND "planHash"=? ORDER BY "createdAt" DESC,rowid DESC LIMIT 1`,
    userId,
    planHash,
  )
  const row = rows[0]
  const ttlHours = Math.max(1, Number(process.env.PORTFOLIO_MANUAL_APPROVAL_TTL_HOURS || DEFAULT_MANUAL_APPROVAL_TTL_HOURS))
  const expiresAt = row ? new Date(Date.parse(row.createdAt) + ttlHours * 3_600_000).toISOString() : null
  const expired = Boolean(expiresAt && now.getTime() > Date.parse(expiresAt))
  return row ? {
    id: row.id,
    planHash: row.planHash,
    decision: row.decision,
    status: row.decision === 'approve_for_manual_review'
      ? expired ? 'expired' : 'approved_for_manual_review'
      : 'revoked',
    reason: row.reason,
    decidedBy: row.decidedBy,
    createdAt: row.createdAt,
    expiresAt,
    expired,
    createsExternalOrder: false,
  } : null
}

function evaluateDecisionSnapshotFreshness(snapshot: any, asOfDate = shanghaiDate()) {
  const reasons: string[] = []
  const decision = snapshot?.decision || {}
  const readiness = decision.readiness || {}
  const maxEvidenceAgeDays = Number.isInteger(readiness.maxEvidenceAgeDays)
    ? Number(readiness.maxEvidenceAgeDays)
    : 3
  const ageDays = (evidenceDate: string) => Math.floor(
    (Date.parse(`${asOfDate}T00:00:00Z`) - Date.parse(`${evidenceDate}T00:00:00Z`)) / 86_400_000,
  )
  const bands = decision.evidenceContract?.exposureUncertainty || {}
  for (const bucket of ['cash', 'gold', 'bond', 'equity']) {
    const evidenceDate = String(bands?.[bucket]?.asOfDate || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(evidenceDate)) reasons.push(`missing_${bucket}_exposure_evidence_date`)
    else {
      const age = ageDays(evidenceDate)
      if (age < 0) reasons.push(`future_${bucket}_exposure_evidence`)
      if (age > maxEvidenceAgeDays) reasons.push(`stale_${bucket}_exposure_evidence`)
    }
  }
  const navDate = String(decision.evidenceContract?.riskEvidence?.actualAccountNav?.asOfDate || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(navDate)) reasons.push('actual_account_nav_evidence_date_missing')
  else {
    const age = ageDays(navDate)
    if (age < 0) reasons.push('future_actual_account_nav_evidence')
    if (age > maxEvidenceAgeDays) reasons.push('actual_account_nav_stale')
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(snapshot?.asOfDate || ''))
    && ageDays(snapshot.asOfDate) > maxEvidenceAgeDays) reasons.push('decision_snapshot_expired')
  return {
    status: reasons.length === 0 ? 'fresh' as const : 'stale' as const,
    evaluatedAt: new Date().toISOString(),
    asOfDate,
    maxEvidenceAgeDays,
    reasons: [...new Set(reasons)],
  }
}

async function evaluateDynamicValidity(candidate: ReturnType<typeof present>,
  db: Pick<RawDbClient, '$queryRawUnsafe'> = prisma, now = new Date()) {
  const reasons: string[] = []
  const plan = candidate.plan as any
  if (!candidate.planningContractCurrent) reasons.push('planning_contract_changed')
  if (!plan?.decisionKernel?.decisionKernelHash) reasons.push('decision_kernel_missing')
  if (plan?.researchEvidence?.adviceSnapshotId && plan?.researchEvidence?.adviceSnapshotInputHash) {
    const snapshots = await db.$queryRawUnsafe<Array<{ id: string; inputHash: string; dataQualityJson: string; blockerCodesJson: string }>>(
      `SELECT "id","inputHash","dataQualityJson","blockerCodesJson" FROM "PortfolioExposureSnapshot" WHERE "userId"=? AND "calculationMode"='economic_exposure_lookthrough' ORDER BY "asOf" DESC,"createdAt" DESC LIMIT 1`,
      candidate.userId,
    )
    const snapshot = snapshots[0]
    if (!snapshot) reasons.push('latest_exposure_snapshot_missing')
    else {
      if (snapshot.id !== plan.researchEvidence.adviceSnapshotId || snapshot.inputHash !== plan.researchEvidence.adviceSnapshotInputHash) {
        reasons.push('exposure_snapshot_changed')
      }
      try {
        const quality = JSON.parse(snapshot.dataQualityJson || '{}')
        const blockers = JSON.parse(snapshot.blockerCodesJson || '[]')
        if (quality.status !== 'ready' || (Array.isArray(blockers) && blockers.length > 0)) reasons.push('exposure_snapshot_not_ready')
      } catch {
        reasons.push('exposure_snapshot_quality_invalid')
      }
    }
  } else reasons.push('exposure_snapshot_binding_missing')

  const strategyRefs = [plan?.currentStrategyVersion, plan?.targetStrategyVersion].filter(Boolean)
  if (strategyRefs.length !== 2) reasons.push('strategy_version_binding_missing')
  else {
    const rows = await db.$queryRawUnsafe<Array<{ id: string; configHash: string; status: string }>>(
      `SELECT "id","configHash","status" FROM "ManagedStrategyConfigVersion" WHERE "id" IN (?,?)`,
      strategyRefs[0].id,
      strategyRefs[1].id,
    )
    for (const ref of strategyRefs) {
      const row = rows.find((item) => item.id === ref.id)
      if (!row || row.configHash !== ref.configHash) reasons.push(`strategy_version_changed:${String(ref.id || 'unknown')}`)
    }
    const target = rows.find((item) => item.id === plan.targetStrategyVersion?.id)
    if (!target || target.status !== 'active') reasons.push('target_strategy_not_active')
  }

  try {
    const rebuilt = buildPortfolioDecisionKernel({
      asOfDate: shanghaiDate(now),
      accountTotal: Number(plan.account?.accountTotal),
      currentWeights: plan.currentWeights,
      terminalTargetWeights: plan.terminalTargetWeights,
      stages: plan.transitionPolicy?.stages,
      driftThresholdPercentagePoints: Number(plan.rules?.driftThresholdPercentagePoints),
    })
    if (rebuilt.activeStage.stageId !== plan.implementationTarget?.stageId) reasons.push('active_stage_changed')
    if (shanghaiDate(now) === plan.asOfDate && rebuilt.decisionKernelHash !== plan.decisionKernel?.decisionKernelHash) {
      reasons.push('decision_kernel_integrity_mismatch')
    }
  } catch (error) {
    reasons.push(`decision_kernel_rebuild_failed:${error instanceof Error ? error.message : String(error)}`)
  }

  const executionTable = await db.$queryRawUnsafe<Array<{ present: number }>>(
    `SELECT COUNT(*) AS present FROM sqlite_master WHERE type='table' AND name='PortfolioExecutionBatch'`,
  )
  if (Number(executionTable[0]?.present || 0) > 0) {
    const changed = await db.$queryRawUnsafe<Array<{ value: number }>>(
      `SELECT COUNT(*) AS value FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "planHash"=? AND "status" IN ('awaiting_settlement','awaiting_fill','settled','cooling_off','recalculation_ready','execution_reconciled')`,
      candidate.userId,
      candidate.planHash,
    )
    if (Number(changed[0]?.value || 0) > 0) reasons.push('execution_fact_requires_recalculation')
  }

  return {
    status: reasons.length === 0 ? 'ready_for_manual_review' as const : 'invalidated' as const,
    evaluatedAt: now.toISOString(),
    reasons: [...new Set(reasons)],
    createsExternalOrder: false,
  }
}

async function saveActiveUsing(client: RawDbClient, input: SaveActiveInput) {
  const userId = input.userId || 'default'
  const hash = portfolioAllocationPlanHash(input.plan)
  const active = await client.$queryRawUnsafe<PlanRow[]>(
    `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=? AND "status"='active' ORDER BY "version" DESC LIMIT 1`,
    userId,
    PLAN_KEY,
  )
  const activeHash = active[0]?.planHash || null
  assertPortfolioAllocationPlanCas(input.expectedActivePlanHash, activeHash)
  const existing = await client.$queryRawUnsafe<PlanRow[]>(
    `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=? AND "planHash"=? ORDER BY "version" DESC LIMIT 1`,
    userId,
    PLAN_KEY,
    hash,
  )
  if (existing[0]) {
    if (existing[0].status !== 'active') {
      const now = new Date().toISOString()
      await client.$executeRawUnsafe(
        `UPDATE "PortfolioAllocationPlanVersion" SET "status"='superseded',"updatedAt"=? WHERE "userId"=? AND "planKey"=? AND "status"='active'`,
        now,
        userId,
        PLAN_KEY,
      )
      await client.$executeRawUnsafe(
        `UPDATE "PortfolioAllocationPlanVersion" SET "status"='active',"updatedAt"=? WHERE "id"=?`,
        now,
        existing[0].id,
      )
    }
    const current = await client.$queryRawUnsafe<PlanRow[]>(
      `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "id"=?`,
      existing[0].id,
    )
    return { ...present(current[0]), reused: true }
  }
  const versions = await client.$queryRawUnsafe<Array<{ value: number }>>(
    `SELECT COALESCE(MAX("version"),0) AS value FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=?`,
    userId,
    PLAN_KEY,
  )
  const floorRows = await client.$queryRawUnsafe<PlanVersionFloorRow[]>(
    `SELECT "lastKnownVersion" FROM "PortfolioAllocationPlanVersionFloor" WHERE "userId"=? AND "planKey"=? LIMIT 1`,
    userId,
    PLAN_KEY,
  )
  const id = randomUUID()
  const now = new Date().toISOString()
  const version = nextPortfolioAllocationPlanVersion(Number(versions[0]?.value || 0), Number(floorRows[0]?.lastKnownVersion || 0))
  await client.$executeRawUnsafe(
    `UPDATE "PortfolioAllocationPlanVersion" SET "status"='superseded',"updatedAt"=? WHERE "userId"=? AND "planKey"=? AND "status"='active'`,
    now,
    userId,
    PLAN_KEY,
  )
  await client.$executeRawUnsafe(
    `INSERT INTO "PortfolioAllocationPlanVersion" ("id","userId","planKey","version","status","schemaVersion","planJson","planHash","sourceOperationId","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    userId,
    PLAN_KEY,
    version,
    'active',
    'fams.portfolio-allocation-plan.v3',
    JSON.stringify(canonicalizePortfolioAllocationPlan(input.plan)),
    hash,
    input.sourceOperationId,
    input.createdBy || 'system',
    now,
    now,
  )
  const rows = await client.$queryRawUnsafe<PlanRow[]>(
    `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "id"=?`,
    id,
  )
  return { ...present(rows[0]), reused: false }
}

export async function saveAccountDecisionUsing(client: RawDbClient, input: {
  principalId: string; accountId: string; planId: string; value: Record<string, unknown>
}) {
  if (!input.principalId || !input.accountId || !input.planId
      || input.value.accountId !== input.accountId || input.value.principalId !== input.principalId) throw new Error('ACCOUNT_MISMATCH')
  await client.$executeRawUnsafe(
    'INSERT INTO PlatformAccountEntity(principalId,accountId,kind,entityId,dataJson) VALUES(?,?,?,?,?)',
    input.principalId, input.accountId, 'plan', input.planId, JSON.stringify(input.value))
  return input.value
}

export const portfolioAllocationPlanService = {
  async ensureStorage() {
    await ensureTable()
  },

  async saveActiveUsing(client: RawDbClient, input: SaveActiveInput) {
    return saveActiveUsing(client, input)
  },

  async recordRecoveryFloor(input: {
    userId?: string
    lastKnownVersion: number
    reason: string
    evidenceHash: string
  }) {
    if (!Number.isInteger(input.lastKnownVersion) || input.lastKnownVersion < 1) throw new Error('portfolio_allocation_plan_recovery_floor_invalid')
    if (!/^[a-f0-9]{64}$/i.test(input.evidenceHash)) throw new Error('portfolio_allocation_plan_recovery_evidence_hash_invalid')
    if (!input.reason.trim()) throw new Error('portfolio_allocation_plan_recovery_reason_required')
    await ensureTable()
    const userId = input.userId || 'default'
    const reason = input.reason.trim()
    const evidenceHash = input.evidenceHash.toLowerCase()
    const currentRows = await prisma.$queryRawUnsafe<PlanVersionFloorRow[]>(
      `SELECT "lastKnownVersion","reason","evidenceHash","createdAt","updatedAt" FROM "PortfolioAllocationPlanVersionFloor" WHERE "userId"=? AND "planKey"=? LIMIT 1`,
      userId,
      PLAN_KEY,
    )
    const current = currentRows[0]
    if (current && input.lastKnownVersion === Number(current.lastKnownVersion)) {
      if (current.reason !== reason || current.evidenceHash?.toLowerCase() !== evidenceHash) {
        throw new Error('portfolio_allocation_plan_recovery_floor_conflict')
      }
      return { userId, planKey: PLAN_KEY, ...current, reused: true, ignoredLowerClaim: false }
    }
    if (current && input.lastKnownVersion < Number(current.lastKnownVersion)) {
      return { userId, planKey: PLAN_KEY, ...current, reused: true, ignoredLowerClaim: true }
    }
    const now = new Date().toISOString()
    await prisma.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe(
        `INSERT INTO "PortfolioAllocationPlanVersionFloorEvent" ("id","userId","planKey","lastKnownVersion","reason","evidenceHash","createdAt") VALUES (?,?,?,?,?,?,?)`,
        randomUUID(),
        userId,
        PLAN_KEY,
        input.lastKnownVersion,
        reason,
        evidenceHash,
        now,
      )
      await transaction.$executeRawUnsafe(
        `INSERT INTO "PortfolioAllocationPlanVersionFloor" ("userId","planKey","lastKnownVersion","reason","evidenceHash","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?) ON CONFLICT("userId","planKey") DO UPDATE SET "lastKnownVersion"=excluded."lastKnownVersion","reason"=excluded."reason","evidenceHash"=excluded."evidenceHash","updatedAt"=excluded."updatedAt"`,
        userId,
        PLAN_KEY,
        input.lastKnownVersion,
        reason,
        evidenceHash,
        now,
        now,
      )
    })
    const rows = await prisma.$queryRawUnsafe<Array<PlanVersionFloorRow & { reason: string; evidenceHash: string; updatedAt: string }>>(
      `SELECT "lastKnownVersion","reason","evidenceHash","updatedAt" FROM "PortfolioAllocationPlanVersionFloor" WHERE "userId"=? AND "planKey"=?`,
      userId,
      PLAN_KEY,
    )
    return { userId, planKey: PLAN_KEY, ...rows[0], reused: false, ignoredLowerClaim: false }
  },

  async saveActive(input: SaveActiveInput) {
    await ensureTable()
    return prisma.$transaction(async (transaction) => saveActiveUsing(transaction as RawDbClient, input))
  },

  async getActivePlanHash(userId = 'default', db?: Pick<RawDbClient, '$queryRawUnsafe'>) {
    if (!db) await ensureTable()
    const client = db || prisma
    const rows = await client.$queryRawUnsafe<Array<{ planHash: string }>>(
      `SELECT "planHash" FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=? AND "status"='active' ORDER BY "version" DESC LIMIT 1`,
      userId,
      PLAN_KEY,
    )
    return rows[0]?.planHash || null
  },

  async getActive(userId = 'default', options: { db?: Pick<RawDbClient, '$queryRawUnsafe'>; now?: Date } = {}) {
    if (!options.db) await ensureTable()
    const db = options.db || prisma
    const now = options.now || new Date()
    const rows = await db.$queryRawUnsafe<PlanRow[]>(
      `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=? AND "status"='active' ORDER BY "version" DESC LIMIT 1`,
      userId,
      PLAN_KEY,
    )
    if (!rows[0]) return null
    const candidate = present(rows[0])
    const baseDynamicValidity = await evaluateDynamicValidity(candidate, db, now)
    const approval = await latestApproval(userId, candidate.planHash, db, now)
    const decisionSnapshot = await portfolioDecisionSnapshotService.getLatestForPlan(userId, candidate.planHash, db)
    const decisionSnapshotFreshness = decisionSnapshot
      ? evaluateDecisionSnapshotFreshness(decisionSnapshot, shanghaiDate(now))
      : null
    const decision = decisionSnapshot?.decision || {}
    const expectedDecisionKernelHash = candidate.plan?.decisionKernel?.decisionKernelHash || null
    const snapshotDecisionKernelHash = decision.evidenceContract?.decisionKernelHash || null
    const decisionKernelBindingValid = Boolean(
      expectedDecisionKernelHash
      && snapshotDecisionKernelHash
      && expectedDecisionKernelHash === snapshotDecisionKernelHash,
    )
    const decisionBindingReasons = [
      ...baseDynamicValidity.reasons,
      ...(!decisionSnapshot ? ['decision_snapshot_missing_for_active_plan'] : []),
      ...(decisionSnapshot && decisionSnapshot.integrity.status !== 'verified' ? ['decision_snapshot_integrity_failed'] : []),
      ...(decisionSnapshot && !decisionKernelBindingValid ? ['decision_kernel_snapshot_mismatch'] : []),
      ...(decisionSnapshotFreshness?.reasons || []),
      ...(approval?.expired ? ['manual_review_approval_expired'] : []),
    ]
    const dynamicValidity = {
      ...baseDynamicValidity,
      status: decisionBindingReasons.length === 0 ? 'ready_for_manual_review' as const : 'invalidated' as const,
      reasons: [...new Set(decisionBindingReasons)],
    }
    const decisionSnapshotVerified = decisionSnapshot?.integrity.status === 'verified'
      && decisionKernelBindingValid
    return {
      ...candidate,
      status: dynamicValidity.status === 'ready_for_manual_review' ? candidate.status : 'invalidated_dynamic',
      dynamicValidity,
      manualReviewApproval: approval,
      decisionSnapshotBinding: decisionSnapshot ? {
        id: decisionSnapshot.id,
        decisionHash: decisionSnapshot.decisionHash,
        evidenceHash: decisionSnapshot.evidenceHash,
        decisionKernelHash: snapshotDecisionKernelHash,
        expectedDecisionKernelHash,
        decisionKernelBindingValid,
        readinessStatus: decisionSnapshot.readinessStatus,
        integrityStatus: decisionSnapshot.integrity.status,
        blockerCodes: decisionSnapshot.blockerCodes,
        freshness: decisionSnapshotFreshness,
      } : null,
      decisionKernelBindingValid,
      manualReviewEligible: dynamicValidity.status === 'ready_for_manual_review' && decisionSnapshotVerified,
      executionEligible: dynamicValidity.status === 'ready_for_manual_review'
        && approval?.decision === 'approve_for_manual_review'
        && approval.expired !== true
        && decisionSnapshotVerified
        && decisionSnapshotFreshness?.status === 'fresh'
        && decisionSnapshot?.readinessStatus === 'transaction_grade_candidate',
    }
  },

  async decideManualReview(input: {
    userId?: string
    planHash: string
    decision: 'approve_for_manual_review' | 'revoke'
    decidedBy: string
    reason: string
  }) {
    await ensureTable()
    const userId = input.userId || 'default'
    if (!/^[a-f0-9]{64}$/i.test(input.planHash)) throw new Error('portfolio_allocation_plan_approval_hash_invalid')
    if (!input.decidedBy.trim()) throw new Error('portfolio_allocation_plan_approval_actor_required')
    if (input.reason.trim().length < 3) throw new Error('portfolio_allocation_plan_approval_reason_required')
    const active = await this.getActive(userId)
    if (input.decision === 'approve_for_manual_review') {
      assertPortfolioAllocationPlanApprovalBinding({
        requestedPlanHash: input.planHash,
        activePlanHash: active?.planHash || null,
        dynamicValidityStatus: active?.dynamicValidity.status || 'missing',
      })
      if (!active?.manualReviewEligible) throw new Error('portfolio_allocation_plan_approval_decision_snapshot_not_verified')
    } else if (!active || active.planHash.toLowerCase() !== input.planHash.toLowerCase()) {
      throw new Error('portfolio_allocation_plan_approval_active_hash_mismatch')
    }
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    const predecessor = await latestApproval(userId, input.planHash.toLowerCase())
    if (predecessor
      && predecessor.decision === input.decision
      && predecessor.reason === input.reason.trim()
      && predecessor.decidedBy === input.decidedBy.trim()) {
      return predecessor
    }
    const inputHash = createHash('sha256').update(JSON.stringify({
      planHash: input.planHash.toLowerCase(),
      decision: input.decision,
      reason: input.reason.trim(),
      decidedBy: input.decidedBy.trim(),
      predecessorId: predecessor?.id || null,
    })).digest('hex')
    const existing = await prisma.$queryRawUnsafe<PlanApprovalRow[]>(
      `SELECT * FROM "PortfolioAllocationPlanApprovalEvent" WHERE "userId"=? AND "planHash"=? AND "inputHash"=? LIMIT 1`,
      userId,
      input.planHash.toLowerCase(),
      inputHash,
    )
    if (!existing[0]) {
      try {
        await prisma.$executeRawUnsafe(
          `INSERT INTO "PortfolioAllocationPlanApprovalEvent" ("id","userId","planHash","decision","reason","decidedBy","createdAt","inputHash") VALUES (?,?,?,?,?,?,?,?)`,
          id,
          userId,
          input.planHash.toLowerCase(),
          input.decision,
          input.reason.trim(),
          input.decidedBy.trim(),
          createdAt,
          inputHash,
        )
      } catch (error) {
        const raced = await prisma.$queryRawUnsafe<PlanApprovalRow[]>(
          `SELECT * FROM "PortfolioAllocationPlanApprovalEvent" WHERE "userId"=? AND "planHash"=? AND "inputHash"=? LIMIT 1`,
          userId,
          input.planHash.toLowerCase(),
          inputHash,
        )
        if (!raced[0]) throw error
      }
    }
    return latestApproval(userId, input.planHash.toLowerCase())
  },

  async list(userId = 'default', limit = 20) {
    await ensureTable()
    const rows = await prisma.$queryRawUnsafe<PlanRow[]>(
      `SELECT * FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planKey"=? ORDER BY "version" DESC LIMIT ?`,
      userId,
      PLAN_KEY,
      Math.min(100, Math.max(1, limit)),
    )
    return rows.map(present)
  },
}

