import { randomUUID } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import { ensureUser } from '../../utils/user.js'
import { sha256Canonical } from '../formal-release/formalReleaseHash.js'

export type PortfolioDecisionBucket = 'cash' | 'gold' | 'bond' | 'equity'
export type DecisionEvidenceType = 'direct_position' | 'verified_lookthrough' | 'estimated_mapping' | 'missing'

export type ExposureUncertaintyBand = {
  lowerPct: number
  basePct: number
  upperPct: number
  method: string
  evidenceType: DecisionEvidenceType
  asOfDate: string
  sourceRefs: string[]
}

export type PortfolioDecisionRiskEvidence = {
  actualAccountNav: {
    status: 'ready' | 'missing' | 'stale' | 'proxy_only'
    asOfDate?: string | null
    cashflowAdjusted: boolean
    sourceRef?: string | null
    currentValue?: number | null
    highWatermarkValue?: number | null
    drawdownPct?: number | null
  }
  mappingQualification: {
    status: 'qualified' | 'partial' | 'unqualified'
    qualifiedBuckets: PortfolioDecisionBucket[]
    sourceHash?: string | null
  }
  perLegStress: {
    status: 'complete' | 'partial' | 'missing'
    requiredLegIds: string[]
    reviewedLegIds: string[]
    approvalInputHash?: string | null
  }
}

export type CreatePortfolioDecisionSnapshotInput = {
  userId?: string
  asOfDate: string
  sourceOperationId: string
  exposureSnapshot: { id: string; inputHash: string }
  currentStrategyVersion: { id: string; configHash: string }
  targetStrategyVersion: { id: string; configHash: string }
  activePlan: { planHash: string; version: number }
  decisionKernelHash: string
  decisionPayload: unknown
  exposureUncertainty: Record<PortfolioDecisionBucket, ExposureUncertaintyBand>
  riskEvidence: PortfolioDecisionRiskEvidence
  evidenceRefs?: string[]
  blockerCodes?: string[]
  createdBy?: string
  maxEvidenceAgeDays?: number
}

type RawDbClient = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
}

type DecisionSnapshotRow = {
  id: string
  userId: string
  schemaVersion: string
  asOfDate: string
  readinessStatus: string
  decisionJson: string
  decisionHash: string
  evidenceHash: string
  exposureSnapshotId: string
  exposureSnapshotInputHash: string
  currentStrategyVersionId: string
  currentStrategyConfigHash: string
  targetStrategyVersionId: string
  targetStrategyConfigHash: string
  activePlanHash: string
  activePlanVersion: number
  sourceOperationId: string
  blockerCodesJson: string
  createdBy: string
  createdAt: string
}

const SCHEMA_VERSION = 'fams.portfolio-decision-snapshot.v1'
const BUCKETS: PortfolioDecisionBucket[] = ['cash', 'gold', 'bond', 'equity']
const HASH_PATTERN = /^(?:sha256:)?[a-f0-9]{64}$/i
const EVIDENCE_TYPES: DecisionEvidenceType[] = ['direct_position', 'verified_lookthrough', 'estimated_mapping', 'missing']

const uniqueSorted = (values: string[]) => [...new Set(values.map((item) => item.trim()).filter(Boolean))].sort()

const jsonSafe = <T>(label: string, value: T): T => {
  try {
    const encoded = JSON.stringify(value)
    if (encoded == null) throw new Error('not_serializable')
    return JSON.parse(encoded) as T
  } catch {
    throw new Error(`portfolio_decision_snapshot_${label}_not_json_serializable`)
  }
}

const parseIsoDate = (label: string, value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(`portfolio_decision_snapshot_${label}_invalid`)
  }
  return value
}

const evidenceAgeDays = (asOfDate: string, evidenceAsOfDate: string) => Math.floor(
  (Date.parse(`${asOfDate}T00:00:00Z`) - Date.parse(`${evidenceAsOfDate}T00:00:00Z`)) / 86_400_000,
)

const assertHash = (label: string, value: string) => {
  if (!HASH_PATTERN.test(String(value || ''))) throw new Error(`portfolio_decision_snapshot_${label}_hash_invalid`)
}

const assertFinitePercentage = (label: string, value: number) => {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`portfolio_decision_snapshot_${label}_percentage_invalid`)
  }
}

export function evaluatePortfolioDecisionReadiness(input: CreatePortfolioDecisionSnapshotInput) {
  const asOfDate = parseIsoDate('as_of_date', input.asOfDate)
  const maxEvidenceAgeDays = Number.isInteger(input.maxEvidenceAgeDays) && Number(input.maxEvidenceAgeDays) >= 0
    ? Number(input.maxEvidenceAgeDays)
    : 3
  const blockerCodes = [...(input.blockerCodes || [])]
  let lowerTotal = 0
  let baseTotal = 0
  let upperTotal = 0

  for (const bucket of BUCKETS) {
    const band = input.exposureUncertainty?.[bucket]
    if (!band) throw new Error(`portfolio_decision_snapshot_uncertainty_${bucket}_required`)
    assertFinitePercentage(`${bucket}_lower`, band.lowerPct)
    assertFinitePercentage(`${bucket}_base`, band.basePct)
    assertFinitePercentage(`${bucket}_upper`, band.upperPct)
    if (band.lowerPct > band.basePct || band.basePct > band.upperPct) {
      throw new Error(`portfolio_decision_snapshot_uncertainty_${bucket}_ordering_invalid`)
    }
    if (!band.method?.trim()) throw new Error(`portfolio_decision_snapshot_uncertainty_${bucket}_method_required`)
    if (!EVIDENCE_TYPES.includes(band.evidenceType)) throw new Error(`portfolio_decision_snapshot_uncertainty_${bucket}_evidence_type_invalid`)
    if (!Array.isArray(band.sourceRefs)) throw new Error(`portfolio_decision_snapshot_uncertainty_${bucket}_source_refs_invalid`)
    parseIsoDate(`${bucket}_evidence_as_of`, band.asOfDate)
    const ageDays = evidenceAgeDays(asOfDate, band.asOfDate)
    if (ageDays < 0) blockerCodes.push(`future_${bucket}_exposure_evidence`)
    if (ageDays > maxEvidenceAgeDays) blockerCodes.push(`stale_${bucket}_exposure_evidence`)
    if (band.evidenceType === 'estimated_mapping') blockerCodes.push(`estimated_${bucket}_exposure_not_transaction_grade`)
    if (band.evidenceType === 'missing' || band.sourceRefs.length === 0) blockerCodes.push(`missing_${bucket}_exposure_evidence`)
    lowerTotal += band.lowerPct
    baseTotal += band.basePct
    upperTotal += band.upperPct
  }

  if (Math.abs(baseTotal - 100) > 0.1) throw new Error(`portfolio_decision_snapshot_base_weight_total_invalid:${baseTotal}`)
  if (lowerTotal > 100.1 || upperTotal < 99.9) {
    throw new Error(`portfolio_decision_snapshot_uncertainty_envelope_invalid:${lowerTotal}:${upperTotal}`)
  }

  const nav = input.riskEvidence?.actualAccountNav
  if (!nav || nav.status === 'missing') blockerCodes.push('actual_account_nav_missing')
  else if (nav.status === 'stale') blockerCodes.push('actual_account_nav_stale')
  else if (nav.status === 'proxy_only') blockerCodes.push('actual_account_nav_proxy_only')
  if (!nav?.cashflowAdjusted) blockerCodes.push('actual_account_nav_not_cashflow_adjusted')
  if (nav?.status === 'ready' && (!nav.asOfDate || !nav.sourceRef?.trim())) blockerCodes.push('actual_account_nav_evidence_incomplete')
  if (nav?.status === 'ready' && (
    !Number.isFinite(nav.currentValue) || Number(nav.currentValue) <= 0
    || !Number.isFinite(nav.highWatermarkValue) || Number(nav.highWatermarkValue) <= 0
    || !Number.isFinite(nav.drawdownPct)
  )) blockerCodes.push('actual_account_nav_values_incomplete')
  if (nav?.asOfDate) {
    parseIsoDate('account_nav_as_of', nav.asOfDate)
    const ageDays = evidenceAgeDays(asOfDate, nav.asOfDate)
    if (ageDays < 0) blockerCodes.push('future_actual_account_nav_evidence')
    if (ageDays > maxEvidenceAgeDays) blockerCodes.push('actual_account_nav_stale')
  }

  const mapping = input.riskEvidence?.mappingQualification
  if (!mapping || !Array.isArray(mapping.qualifiedBuckets)
    || mapping.status !== 'qualified' || BUCKETS.some((bucket) => !mapping.qualifiedBuckets.includes(bucket))) {
    blockerCodes.push('exposure_mapping_not_fully_qualified')
  }
  if (mapping?.status === 'qualified' && !HASH_PATTERN.test(String(mapping.sourceHash || ''))) {
    blockerCodes.push('exposure_mapping_qualification_hash_missing')
  }

  const stress = input.riskEvidence?.perLegStress
  if (stress && (!Array.isArray(stress.requiredLegIds) || !Array.isArray(stress.reviewedLegIds))) {
    throw new Error('portfolio_decision_snapshot_per_leg_stress_ids_invalid')
  }
  const requiredLegIds = uniqueSorted(stress?.requiredLegIds || [])
  const reviewedLegIds = new Set(uniqueSorted(stress?.reviewedLegIds || []))
  if (!stress || stress.status !== 'complete' || requiredLegIds.some((legId) => !reviewedLegIds.has(legId))) {
    blockerCodes.push('per_leg_stress_evidence_incomplete')
  }
  if (stress?.status === 'complete' && requiredLegIds.length > 0 && !HASH_PATTERN.test(String(stress.approvalInputHash || ''))) {
    blockerCodes.push('per_leg_stress_approval_hash_missing')
  }

  const normalizedBlockers = uniqueSorted(blockerCodes)
  return {
    schemaVersion: 'portfolio.decision-readiness.v1',
    status: normalizedBlockers.length === 0 ? 'transaction_grade_candidate' : 'research_manual_only',
    automaticTradingAllowed: false,
    maxEvidenceAgeDays,
    uncertaintyTotals: {
      lowerPct: Number(lowerTotal.toFixed(6)),
      basePct: Number(baseTotal.toFixed(6)),
      upperPct: Number(upperTotal.toFixed(6)),
    },
    blockerCodes: normalizedBlockers,
  }
}

export function canonicalizePortfolioDecisionSnapshot(input: CreatePortfolioDecisionSnapshotInput) {
  assertHash('exposure_input', input.exposureSnapshot.inputHash)
  assertHash('current_strategy_config', input.currentStrategyVersion.configHash)
  assertHash('target_strategy_config', input.targetStrategyVersion.configHash)
  assertHash('active_plan', input.activePlan.planHash)
  assertHash('decision_kernel', input.decisionKernelHash)
  if (!input.exposureSnapshot.id?.trim()) throw new Error('portfolio_decision_snapshot_exposure_snapshot_id_required')
  if (!input.currentStrategyVersion.id?.trim()) throw new Error('portfolio_decision_snapshot_current_strategy_version_id_required')
  if (!input.targetStrategyVersion.id?.trim()) throw new Error('portfolio_decision_snapshot_target_strategy_version_id_required')
  if (!input.sourceOperationId?.trim()) throw new Error('portfolio_decision_snapshot_source_operation_id_required')
  if (!Number.isInteger(input.activePlan.version) || input.activePlan.version < 1) {
    throw new Error('portfolio_decision_snapshot_active_plan_version_invalid')
  }
  if (input.decisionPayload == null) throw new Error('portfolio_decision_snapshot_decision_payload_required')
  const readiness = evaluatePortfolioDecisionReadiness(input)
  const exposureUncertainty = Object.fromEntries(BUCKETS.map((bucket) => {
    const band = input.exposureUncertainty[bucket]
    return [bucket, { ...band, sourceRefs: uniqueSorted(band.sourceRefs) }]
  })) as Record<PortfolioDecisionBucket, ExposureUncertaintyBand>
  const riskEvidence = {
    actualAccountNav: input.riskEvidence.actualAccountNav,
    mappingQualification: {
      ...input.riskEvidence.mappingQualification,
      qualifiedBuckets: [...input.riskEvidence.mappingQualification.qualifiedBuckets].sort(),
    },
    perLegStress: {
      ...input.riskEvidence.perLegStress,
      requiredLegIds: uniqueSorted(input.riskEvidence.perLegStress.requiredLegIds),
      reviewedLegIds: uniqueSorted(input.riskEvidence.perLegStress.reviewedLegIds),
    },
  }
  const evidenceContract = jsonSafe('evidence_contract', {
    exposureSnapshot: input.exposureSnapshot,
    currentStrategyVersion: input.currentStrategyVersion,
    targetStrategyVersion: input.targetStrategyVersion,
    activePlan: input.activePlan,
    decisionKernelHash: input.decisionKernelHash,
    exposureUncertainty,
    riskEvidence,
    evidenceRefs: uniqueSorted(input.evidenceRefs || []),
  })
  return jsonSafe('canonical_decision', {
    schemaVersion: SCHEMA_VERSION,
    userId: input.userId || 'default',
    asOfDate: input.asOfDate,
    sourceOperationId: input.sourceOperationId,
    evidenceContract,
    evidenceHash: sha256Canonical(evidenceContract),
    decisionPayload: jsonSafe('decision_payload', input.decisionPayload),
    readiness,
    executionBoundary: {
      mode: 'manual_guidance_only',
      allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
      prohibitedActions: ['ORDER_CREATE', 'AUTO_TRADE'],
    },
  })
}

export function portfolioDecisionSnapshotHash(input: CreatePortfolioDecisionSnapshotInput) {
  return sha256Canonical(canonicalizePortfolioDecisionSnapshot(input))
}

const ensureTable = async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioDecisionSnapshot" ("id" TEXT NOT NULL PRIMARY KEY,"userId" TEXT NOT NULL,"schemaVersion" TEXT NOT NULL,"asOfDate" TEXT NOT NULL,"readinessStatus" TEXT NOT NULL,"decisionJson" TEXT NOT NULL,"decisionHash" TEXT NOT NULL,"evidenceHash" TEXT NOT NULL,"exposureSnapshotId" TEXT NOT NULL,"exposureSnapshotInputHash" TEXT NOT NULL,"currentStrategyVersionId" TEXT NOT NULL,"currentStrategyConfigHash" TEXT NOT NULL,"targetStrategyVersionId" TEXT NOT NULL,"targetStrategyConfigHash" TEXT NOT NULL,"activePlanHash" TEXT NOT NULL,"activePlanVersion" INTEGER NOT NULL,"sourceOperationId" TEXT NOT NULL,"blockerCodesJson" TEXT NOT NULL,"createdBy" TEXT NOT NULL,"createdAt" DATETIME NOT NULL)`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioDecisionSnapshot_user_hash_key" ON "PortfolioDecisionSnapshot"("userId","decisionHash")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioDecisionSnapshot_user_created_idx" ON "PortfolioDecisionSnapshot"("userId","createdAt")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioDecisionSnapshot_plan_hash_idx" ON "PortfolioDecisionSnapshot"("userId","activePlanHash")`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioDecisionSnapshot_immutable_update" BEFORE UPDATE ON "PortfolioDecisionSnapshot" BEGIN SELECT RAISE(ABORT, 'portfolio_decision_snapshot_immutable'); END`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioDecisionSnapshot_immutable_delete" BEFORE DELETE ON "PortfolioDecisionSnapshot" BEGIN SELECT RAISE(ABORT, 'portfolio_decision_snapshot_immutable'); END`)
}

const verifyReferencedFacts = async (client: RawDbClient, input: CreatePortfolioDecisionSnapshotInput) => {
  const userId = input.userId || 'default'
  const exposures = await client.$queryRawUnsafe<Array<{ id: string; inputHash: string }>>(
    `SELECT "id","inputHash" FROM "PortfolioExposureSnapshot" WHERE "userId"=? AND "calculationMode"='economic_exposure_lookthrough' ORDER BY "asOf" DESC,"createdAt" DESC LIMIT 1`,
    userId,
  )
  if (!exposures[0] || exposures[0].id !== input.exposureSnapshot.id || exposures[0].inputHash !== input.exposureSnapshot.inputHash) {
    throw new Error('portfolio_decision_snapshot_exposure_not_latest')
  }
  const strategyRows = await client.$queryRawUnsafe<Array<{ id: string; configHash: string; status: string }>>(
    `SELECT "id","configHash","status" FROM "ManagedStrategyConfigVersion" WHERE "id" IN (?,?) AND "userId"=?`,
    input.currentStrategyVersion.id,
    input.targetStrategyVersion.id,
    userId,
  )
  const current = strategyRows.find((row) => row.id === input.currentStrategyVersion.id)
  const target = strategyRows.find((row) => row.id === input.targetStrategyVersion.id)
  if (!current || current.configHash !== input.currentStrategyVersion.configHash) {
    throw new Error('portfolio_decision_snapshot_current_strategy_reference_conflict')
  }
  if (!target || target.configHash !== input.targetStrategyVersion.configHash || target.status !== 'active') {
    throw new Error('portfolio_decision_snapshot_target_strategy_reference_conflict')
  }
  const plans = await client.$queryRawUnsafe<Array<{ planHash: string; version: number; planJson: string }>>(
    `SELECT "planHash","version","planJson" FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "status"='active' AND "planHash"=? AND "version"=? LIMIT 1`,
    userId,
    input.activePlan.planHash,
    input.activePlan.version,
  )
  if (!plans[0] || plans[0].planHash !== input.activePlan.planHash || Number(plans[0].version) !== input.activePlan.version) {
    throw new Error('portfolio_decision_snapshot_active_plan_reference_conflict')
  }
  let activePlanDecisionKernelHash: string | null = null
  try {
    activePlanDecisionKernelHash = JSON.parse(plans[0].planJson)?.decisionKernel?.decisionKernelHash || null
  } catch {
    throw new Error('portfolio_decision_snapshot_active_plan_json_invalid')
  }
  if (!activePlanDecisionKernelHash || activePlanDecisionKernelHash !== input.decisionKernelHash) {
    throw new Error('portfolio_decision_snapshot_decision_kernel_reference_conflict')
  }
  const operations = await client.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT "id" FROM "Operation" WHERE "id"=? AND "userId"=? LIMIT 1`,
    input.sourceOperationId,
    userId,
  )
  if (!operations[0]) throw new Error('portfolio_decision_snapshot_source_operation_reference_conflict')
}

const present = (row: DecisionSnapshotRow) => {
  const decision = JSON.parse(row.decisionJson)
  const recalculatedHash = sha256Canonical(decision)
  const recalculatedEvidenceHash = sha256Canonical(decision.evidenceContract)
  const refsMatch = decision.evidenceContract?.exposureSnapshot?.id === row.exposureSnapshotId
    && decision.evidenceContract?.exposureSnapshot?.inputHash === row.exposureSnapshotInputHash
    && decision.evidenceContract?.currentStrategyVersion?.id === row.currentStrategyVersionId
    && decision.evidenceContract?.currentStrategyVersion?.configHash === row.currentStrategyConfigHash
    && decision.evidenceContract?.targetStrategyVersion?.id === row.targetStrategyVersionId
    && decision.evidenceContract?.targetStrategyVersion?.configHash === row.targetStrategyConfigHash
    && decision.evidenceContract?.activePlan?.planHash === row.activePlanHash
    && Number(decision.evidenceContract?.activePlan?.version) === Number(row.activePlanVersion)
  const blockerCodes = JSON.parse(row.blockerCodesJson || '[]') as string[]
  return {
    id: row.id,
    userId: row.userId,
    schemaVersion: row.schemaVersion,
    asOfDate: row.asOfDate,
    readinessStatus: row.readinessStatus,
    decisionHash: row.decisionHash,
    evidenceHash: row.evidenceHash,
    exposureSnapshotId: row.exposureSnapshotId,
    activePlanHash: row.activePlanHash,
    activePlanVersion: Number(row.activePlanVersion),
    sourceOperationId: row.sourceOperationId,
    blockerCodes,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    integrity: {
      status: recalculatedHash === row.decisionHash && recalculatedEvidenceHash === row.evidenceHash && refsMatch ? 'verified' : 'failed',
      recalculatedHash,
      recalculatedEvidenceHash,
      referenceColumnsMatch: refsMatch,
    },
    decision,
  }
}

const createUsing = async (client: RawDbClient, input: CreatePortfolioDecisionSnapshotInput) => {
  await verifyReferencedFacts(client, input)
  const decision = canonicalizePortfolioDecisionSnapshot(input)
  const decisionHash = sha256Canonical(decision)
  const existing = await client.$queryRawUnsafe<DecisionSnapshotRow[]>(
    `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "userId"=? AND "decisionHash"=? LIMIT 1`,
    input.userId || 'default',
    decisionHash,
  )
  if (existing[0]) return { ...present(existing[0]), reused: true }
  const id = randomUUID()
  const createdAt = new Date().toISOString()
  try {
    await client.$executeRawUnsafe(
      `INSERT INTO "PortfolioDecisionSnapshot" ("id","userId","schemaVersion","asOfDate","readinessStatus","decisionJson","decisionHash","evidenceHash","exposureSnapshotId","exposureSnapshotInputHash","currentStrategyVersionId","currentStrategyConfigHash","targetStrategyVersionId","targetStrategyConfigHash","activePlanHash","activePlanVersion","sourceOperationId","blockerCodesJson","createdBy","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      input.userId || 'default',
      SCHEMA_VERSION,
      input.asOfDate,
      decision.readiness.status,
      JSON.stringify(decision),
      decisionHash,
      decision.evidenceHash,
      input.exposureSnapshot.id,
      input.exposureSnapshot.inputHash,
      input.currentStrategyVersion.id,
      input.currentStrategyVersion.configHash,
      input.targetStrategyVersion.id,
      input.targetStrategyVersion.configHash,
      input.activePlan.planHash,
      input.activePlan.version,
      input.sourceOperationId,
      JSON.stringify(decision.readiness.blockerCodes),
      input.createdBy || 'system',
      createdAt,
    )
  } catch (error) {
    const raced = await client.$queryRawUnsafe<DecisionSnapshotRow[]>(
      `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "userId"=? AND "decisionHash"=? LIMIT 1`,
      input.userId || 'default',
      decisionHash,
    )
    if (!raced[0]) throw error
    return { ...present(raced[0]), reused: true }
  }
  const rows = await client.$queryRawUnsafe<DecisionSnapshotRow[]>(
    `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "id"=?`,
    id,
  )
  return { ...present(rows[0]), reused: false }
}

export const portfolioDecisionSnapshotService = {
  async ensureStorage() {
    await ensureTable()
  },

  async createUsing(client: RawDbClient, input: CreatePortfolioDecisionSnapshotInput) {
    return createUsing(client, input)
  },

  async create(input: CreatePortfolioDecisionSnapshotInput) {
    await ensureUser(prisma, input.userId || 'default')
    await ensureTable()
    return prisma.$transaction((transaction) => createUsing(transaction as RawDbClient, input))
  },

  async getLatest(userId = 'default') {
    await ensureTable()
    const rows = await prisma.$queryRawUnsafe<DecisionSnapshotRow[]>(
      `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "userId"=? ORDER BY "createdAt" DESC LIMIT 1`,
      userId,
    )
    return rows[0] ? present(rows[0]) : null
  },

  async getLatestForPlan(userId = 'default', activePlanHash: string, db?: Pick<RawDbClient, '$queryRawUnsafe'>) {
    if (!db) await ensureTable()
    if (!HASH_PATTERN.test(String(activePlanHash || ''))) {
      throw new Error('portfolio_decision_snapshot_active_plan_hash_invalid')
    }
    const rows = await (db || prisma).$queryRawUnsafe<DecisionSnapshotRow[]>(
      `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "userId"=? AND "activePlanHash"=? ORDER BY "createdAt" DESC LIMIT 1`,
      userId,
      activePlanHash.toLowerCase(),
    )
    return rows[0] ? present(rows[0]) : null
  },

  async getById(id: string, userId = 'default') {
    await ensureTable()
    const rows = await prisma.$queryRawUnsafe<DecisionSnapshotRow[]>(
      `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "id"=? AND "userId"=? LIMIT 1`,
      id,
      userId,
    )
    return rows[0] ? present(rows[0]) : null
  },

  async list(userId = 'default', limit = 20) {
    await ensureTable()
    const rows = await prisma.$queryRawUnsafe<DecisionSnapshotRow[]>(
      `SELECT * FROM "PortfolioDecisionSnapshot" WHERE "userId"=? ORDER BY "createdAt" DESC LIMIT ?`,
      userId,
      Math.min(100, Math.max(1, Math.floor(limit))),
    )
    return rows.map(present)
  },
}
