import { randomUUID } from 'node:crypto'
import { prisma } from '../../db/prisma.js'
import { ensureUser } from '../../utils/user.js'
import { portfolioAllocationPlanService } from './portfolioAllocationPlanService.js'
import { sha256, stableJson } from '../trade-ledger/tradeLedgerService.js'
import { EXECUTION_ACTIONS, applyPortfolioExecutionEvent, finitePositive, requiredText, workflowError,
  type PortfolioExecutionAction, type PortfolioExecutionEventType, type PortfolioExecutionState, type PortfolioExecutionStatus } from './portfolioExecutionState.js'
export { applyPortfolioExecutionEvent } from './portfolioExecutionState.js'
export type { ApplyPortfolioExecutionEventInput, PortfolioExecutionAction, PortfolioExecutionEventType,
  PortfolioExecutionState, PortfolioExecutionStatus } from './portfolioExecutionState.js'


type ExecutionBatchRow = {
  id: string
  userId: string
  planId: string
  planHash: string
  planVersion: number
  legId: string
  action: string
  symbol: string
  name: string
  scheduledDate: string
  dependencyBatchId: string | null
  dependencyNetAmount: number | null
  dependencyCoolingCompletedAt: string | null
  intendedQuantity: number | null
  intendedAmount: number | null
  status: string
  version: number
  stateJson: string
  idempotencyKey: string
  inputHash: string
  createdBy: string
  createdAt: string
  updatedAt: string
}

type ExecutionEventRow = {
  id: string
  batchId: string
  sequence: number
  eventType: string
  statusBefore: string
  statusAfter: string
  occurredAt: string
  confirmedBy: string
  evidenceRef: string
  payloadJson: string
  eventHash: string
  idempotencyKey: string
  createdAt: string
}

type RawDbClient = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>
}

// The backend holds the process-wide SQLite writer lease.  This FIFO critical
// section plus one Prisma transaction is the service-level equivalent of
// BEGIN IMMEDIATE for allocation and insert: no two batch reservations can
// observe the same unreserved settlement balance in this writer process.
let executionBatchWriteTail: Promise<void> = Promise.resolve()

async function withExecutionBatchWriteLock<T>(work: () => Promise<T>): Promise<T> {
  const predecessor = executionBatchWriteTail
  let release!: () => void
  executionBatchWriteTail = new Promise<void>((resolve) => { release = resolve })
  await predecessor
  try { return await work() } finally { release() }
}

function parseJson<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T } catch { return fallback }
}

const shanghaiDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date())

function assertLegIsDue(boundLeg: Record<string, unknown>, action: PortfolioExecutionAction) {
  const scheduledDate = requiredText(boundLeg.scheduledDate, 'scheduledDate').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
    throw workflowError('Plan leg scheduledDate must be an ISO date', 'EXECUTION_PLAN_LEG_DATE_INVALID')
  }
  if (scheduledDate > shanghaiDate()) {
    throw workflowError('Execution batch cannot be created before the plan leg scheduled date', 'EXECUTION_PLAN_LEG_NOT_DUE')
  }
  const status = String(boundLeg.executionStatus || '')
  const allowed = action === 'redeem'
    ? ['due']
    : ['due', 'review', 'risk_review_required']
  if (!allowed.includes(status)) {
    throw workflowError(`Plan leg execution status ${status || 'missing'} is not executable`, 'EXECUTION_PLAN_LEG_STATUS_BLOCKED')
  }
  return scheduledDate
}

async function addColumnIfMissing(table: string, column: string, declaration: string) {
  const columns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${table}")`)
  if (!columns.some((item) => item.name === column)) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${declaration}`)
  }
}

let storageInitialization: Promise<void> | null = null

async function initializeStorage() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioExecutionBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planHash" TEXT NOT NULL,
    "planVersion" INTEGER NOT NULL,
    "legId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scheduledDate" TEXT NOT NULL DEFAULT '',
    "dependencyBatchId" TEXT,
    "dependencyNetAmount" REAL,
    "dependencyCoolingCompletedAt" DATETIME,
    "intendedQuantity" REAL,
    "intendedAmount" REAL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "stateJson" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`)
  await addColumnIfMissing('PortfolioExecutionBatch', 'scheduledDate', `TEXT NOT NULL DEFAULT ''`)
  await addColumnIfMissing('PortfolioExecutionBatch', 'dependencyBatchId', 'TEXT')
  await addColumnIfMissing('PortfolioExecutionBatch', 'dependencyNetAmount', 'REAL')
  await addColumnIfMissing('PortfolioExecutionBatch', 'dependencyCoolingCompletedAt', 'DATETIME')
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioExecutionBatch_user_idempotency_key" ON "PortfolioExecutionBatch"("userId","idempotencyKey")`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioExecutionBatch_plan_leg_key" ON "PortfolioExecutionBatch"("userId","planHash","legId")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioExecutionBatch_user_status_idx" ON "PortfolioExecutionBatch"("userId","status","updatedAt")`)
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PortfolioExecutionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "batchId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "eventType" TEXT NOT NULL,
    "statusBefore" TEXT NOT NULL,
    "statusAfter" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "confirmedBy" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "eventHash" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    FOREIGN KEY ("batchId") REFERENCES "PortfolioExecutionBatch"("id") ON DELETE RESTRICT
  )`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioExecutionEvent_batch_sequence_key" ON "PortfolioExecutionEvent"("batchId","sequence")`)
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioExecutionEvent_batch_idempotency_key" ON "PortfolioExecutionEvent"("batchId","idempotencyKey")`)
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PortfolioExecutionEvent_batch_time_idx" ON "PortfolioExecutionEvent"("batchId","occurredAt")`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioExecutionEvent_immutable_update" BEFORE UPDATE ON "PortfolioExecutionEvent" BEGIN SELECT RAISE(ABORT, 'portfolio_execution_event_immutable'); END`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioExecutionEvent_immutable_delete" BEFORE DELETE ON "PortfolioExecutionEvent" BEGIN SELECT RAISE(ABORT, 'portfolio_execution_event_immutable'); END`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioExecutionBatch_immutable_delete" BEFORE DELETE ON "PortfolioExecutionBatch" BEGIN SELECT RAISE(ABORT, 'portfolio_execution_batch_immutable'); END`)
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "PortfolioExecutionBatch_binding_immutable"`)
  await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "PortfolioExecutionBatch_binding_immutable" BEFORE UPDATE ON "PortfolioExecutionBatch" WHEN NEW."id"<>OLD."id" OR NEW."userId"<>OLD."userId" OR NEW."planId"<>OLD."planId" OR NEW."planHash"<>OLD."planHash" OR NEW."planVersion"<>OLD."planVersion" OR NEW."legId"<>OLD."legId" OR NEW."action"<>OLD."action" OR NEW."symbol"<>OLD."symbol" OR NEW."name"<>OLD."name" OR NEW."scheduledDate"<>OLD."scheduledDate" OR COALESCE(NEW."dependencyBatchId",'')<>COALESCE(OLD."dependencyBatchId",'') OR COALESCE(NEW."dependencyNetAmount",-1)<>COALESCE(OLD."dependencyNetAmount",-1) OR COALESCE(NEW."dependencyCoolingCompletedAt",'')<>COALESCE(OLD."dependencyCoolingCompletedAt",'') OR COALESCE(NEW."intendedQuantity",-1)<>COALESCE(OLD."intendedQuantity",-1) OR COALESCE(NEW."intendedAmount",-1)<>COALESCE(OLD."intendedAmount",-1) OR NEW."idempotencyKey"<>OLD."idempotencyKey" OR NEW."inputHash"<>OLD."inputHash" OR NEW."createdBy"<>OLD."createdBy" OR NEW."createdAt"<>OLD."createdAt" BEGIN SELECT RAISE(ABORT, 'portfolio_execution_batch_binding_immutable'); END`)
}

async function ensureStorage() {
  if (!storageInitialization) {
    storageInitialization = initializeStorage().catch((error) => {
      storageInitialization = null
      throw error
    })
  }
  return storageInitialization
}

function presentEvent(row: ExecutionEventRow) {
  return { ...row, sequence: Number(row.sequence), payload: parseJson(row.payloadJson, {}) }
}

function presentBatch(row: ExecutionBatchRow, events: ExecutionEventRow[] = []) {
  return {
    schemaVersion: 'portfolio.execution-fact-batch.v1',
    id: row.id,
    userId: row.userId,
    planBinding: { planId: row.planId, planHash: row.planHash, planVersion: Number(row.planVersion), legId: row.legId },
    action: row.action,
    symbol: row.symbol,
    name: row.name,
    scheduledDate: row.scheduledDate,
    fundingDependency: row.dependencyBatchId ? {
      batchId: row.dependencyBatchId,
      netAmount: row.dependencyNetAmount == null ? null : Number(row.dependencyNetAmount),
      coolingCompletedAt: row.dependencyCoolingCompletedAt,
      rule: 'settlement_confirmed_plus_five_common_trading_days',
    } : null,
    intendedQuantity: row.intendedQuantity == null ? null : Number(row.intendedQuantity),
    intendedAmount: row.intendedAmount == null ? null : Number(row.intendedAmount),
    status: row.status,
    version: Number(row.version),
    state: parseJson<PortfolioExecutionState>(row.stateJson, { status: 'draft' }),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    events: events.map(presentEvent),
    permissionState: {
      canCreateOrder: false,
      orderCreateAllowed: false,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      factsAreManuallyConfirmed: true,
    },
  }
}

async function loadBatch(client: RawDbClient, userId: string, batchId: string) {
  const rows = await client.$queryRawUnsafe<ExecutionBatchRow[]>(
    `SELECT * FROM "PortfolioExecutionBatch" WHERE "id"=? AND "userId"=? LIMIT 1`,
    batchId,
    userId,
  )
  if (!rows[0]) throw workflowError('Portfolio execution batch not found', 'EXECUTION_BATCH_NOT_FOUND', 404)
  return rows[0]
}

async function assertStoredExecutionAuthorization(client: RawDbClient, activePlan: any, userId: string, planHash: string) {
  const plans = await client.$queryRawUnsafe<Array<{ id: string; version: number }>>(
    `SELECT "id","version" FROM "PortfolioAllocationPlanVersion" WHERE "userId"=? AND "planHash"=? AND "status"='active' LIMIT 1`,
    userId,
    planHash,
  )
  if (!plans[0] || plans[0].id !== activePlan.id || Number(plans[0].version) !== Number(activePlan.version)) {
    throw workflowError('Active allocation plan changed before batch persistence', 'EXECUTION_PLAN_STALE')
  }
  const approvals = await client.$queryRawUnsafe<Array<{ id: string; decision: string }>>(
    `SELECT "id","decision" FROM "PortfolioAllocationPlanApprovalEvent" WHERE "userId"=? AND "planHash"=? ORDER BY "createdAt" DESC,rowid DESC LIMIT 1`,
    userId,
    planHash,
  )
  if (!approvals[0] || approvals[0].id !== activePlan.manualReviewApproval?.id
    || approvals[0].decision !== 'approve_for_manual_review'
    || Date.now() >= Date.parse(String(activePlan.manualReviewApproval?.expiresAt || ''))) {
    throw workflowError('Manual approval changed or expired before batch persistence', 'EXECUTION_PLAN_NOT_ELIGIBLE')
  }
  const snapshots = await client.$queryRawUnsafe<Array<{ id: string; readinessStatus: string }>>(
    `SELECT "id","readinessStatus" FROM "PortfolioDecisionSnapshot" WHERE "userId"=? AND "activePlanHash"=? ORDER BY "createdAt" DESC LIMIT 1`,
    userId,
    planHash,
  )
  if (!snapshots[0] || snapshots[0].id !== activePlan.decisionSnapshotBinding?.id
    || snapshots[0].readinessStatus !== 'transaction_grade_candidate') {
    throw workflowError('Decision snapshot changed or is not transaction grade', 'EXECUTION_PLAN_NOT_ELIGIBLE')
  }
  const exposures = await client.$queryRawUnsafe<Array<{ id: string; inputHash: string }>>(
    `SELECT "id","inputHash" FROM "PortfolioExposureSnapshot" WHERE "userId"=? AND "calculationMode"='economic_exposure_lookthrough' ORDER BY "asOf" DESC,"createdAt" DESC LIMIT 1`,
    userId,
  )
  if (!exposures[0]
    || exposures[0].id !== activePlan.plan?.researchEvidence?.adviceSnapshotId
    || exposures[0].inputHash !== activePlan.plan?.researchEvidence?.adviceSnapshotInputHash) {
    throw workflowError('Exposure evidence changed before batch persistence', 'EXECUTION_PLAN_NOT_ELIGIBLE')
  }
}

export { saveAccountExecutionFactUsing } from '../../platform/account-context/ledgerPersistence.js'

export const portfolioExecutionFactService = {
  ensureStorage,

  async createBatch(input: {
    userId?: string
    planHash: string
    legId: string
    action: PortfolioExecutionAction
    symbol: string
    name?: string
    intendedQuantity?: number | null
    intendedAmount?: number | null
    createdBy: string
    idempotencyKey: string
  }) {
    const userId = input.userId || 'default'
    await ensureUser(prisma, userId)
    await ensureStorage()
    const planHash = requiredText(input.planHash, 'planHash').toLowerCase()
    if (!/^[a-f0-9]{64}$/i.test(planHash)) throw workflowError('planHash must be a SHA-256 value', 'EXECUTION_PLAN_HASH_INVALID', 400)
    return withExecutionBatchWriteLock(async () => {
    const activePlan = await portfolioAllocationPlanService.getActive(userId)
    if (!activePlan || activePlan.planHash !== planHash) {
      throw workflowError('Execution facts must bind to the current active allocation plan hash', 'EXECUTION_PLAN_STALE')
    }
    if (activePlan.persistedStatus !== 'active'
      || activePlan.status !== 'active'
      || activePlan.dynamicValidity?.status !== 'ready_for_manual_review'
      || activePlan.manualReviewApproval?.decision !== 'approve_for_manual_review'
      || activePlan.executionEligible !== true) {
      throw workflowError(
        'The active plan is not dynamically valid and explicitly approved for manual review',
        'EXECUTION_PLAN_NOT_ELIGIBLE',
      )
    }
    return prisma.$transaction(async (transaction) => {
    const tx = transaction as unknown as RawDbClient
    await assertStoredExecutionAuthorization(tx, activePlan, userId, planHash)
    const idempotencyKey = requiredText(input.idempotencyKey, 'idempotencyKey')
    const createdBy = requiredText(input.createdBy, 'createdBy')
    const legId = requiredText(input.legId, 'legId')
    const symbol = requiredText(input.symbol, 'symbol')
    if (!EXECUTION_ACTIONS.includes(input.action)) throw workflowError('Unsupported execution action', 'EXECUTION_FACT_ACTION_INVALID', 400)
    const intendedQuantity = input.intendedQuantity == null ? null : finitePositive(input.intendedQuantity, 'intendedQuantity')
    const intendedAmount = input.intendedAmount == null ? null : finitePositive(input.intendedAmount, 'intendedAmount')
    if (intendedQuantity == null && intendedAmount == null) throw workflowError('intendedQuantity or intendedAmount is required', 'EXECUTION_FACT_INVALID', 400)
    const boundLeg = Array.isArray(activePlan.plan?.tradeAdvice)
      ? activePlan.plan.tradeAdvice.find((leg: Record<string, unknown>) => String(leg.id || '') === legId)
      : null
    if (!boundLeg
      || String(boundLeg.action || '') !== input.action
      || String(boundLeg.symbol || '') !== symbol) {
      throw workflowError('Execution batch leg must match the active plan action and symbol', 'EXECUTION_PLAN_LEG_MISMATCH')
    }
    const scheduledDate = assertLegIsDue(boundLeg, input.action)
    const legQuantity = boundLeg.quantity == null ? null : Number(boundLeg.quantity)
    const legAmount = input.action === 'buy'
      ? Number(boundLeg.implementationApprovedAmount || 0)
      : Number(boundLeg.estimatedAmount || 0)
    if (intendedQuantity != null && legQuantity != null && intendedQuantity > legQuantity + 0.000001) {
      throw workflowError('Intended quantity exceeds the plan leg quantity', 'EXECUTION_PLAN_LEG_LIMIT_EXCEEDED')
    }
    if (intendedAmount != null && intendedAmount > legAmount + 0.02) {
      throw workflowError('Intended amount exceeds the plan-approved leg amount', 'EXECUTION_PLAN_LEG_LIMIT_EXCEEDED')
    }
    if (input.action === 'buy' && intendedAmount == null) {
      throw workflowError('Buy batches require intendedAmount for settlement-bound cash control', 'EXECUTION_BUY_AMOUNT_REQUIRED', 400)
    }
    let dependencyBatch: ExecutionBatchRow | null = null
    let dependencyNetAmount: number | null = null
    let dependencyCoolingCompletedAt: string | null = null
    if (input.action === 'buy') {
      const priorRedemptionLegs = (Array.isArray(activePlan.plan?.tradeAdvice) ? activePlan.plan.tradeAdvice : [])
        .filter((leg: Record<string, unknown>) => String(leg.action || '') === 'redeem'
          && String(leg.scheduledDate || '').slice(0, 10) < scheduledDate)
        .sort((left: Record<string, unknown>, right: Record<string, unknown>) => String(right.scheduledDate || '').localeCompare(String(left.scheduledDate || '')))
      const dependencyLeg = priorRedemptionLegs[0]
      if (!dependencyLeg) {
        throw workflowError('Buy leg has no preceding redemption settlement dependency', 'EXECUTION_BUY_FUNDING_DEPENDENCY_MISSING')
      }
      const dependencyRows = await tx.$queryRawUnsafe<ExecutionBatchRow[]>(
        `SELECT * FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "legId"=? AND "scheduledDate"=? AND "action"='redeem' AND "status"='recalculation_ready' ORDER BY "updatedAt" DESC LIMIT 1`,
        userId,
        String(dependencyLeg.id || ''),
        String(dependencyLeg.scheduledDate || '').slice(0, 10),
      )
      dependencyBatch = dependencyRows[0] || null
      const dependencyState = dependencyBatch
        ? parseJson<PortfolioExecutionState>(dependencyBatch.stateJson, { status: 'draft' })
        : null
      if (!dependencyBatch || dependencyState?.status !== 'recalculation_ready'
        || !dependencyState.settlement || !dependencyState.coolingOff?.completedAt
        || dependencyState.coolingOff.commonTradingDaysElapsed < dependencyState.coolingOff.minimumCommonTradingDays) {
        throw workflowError('Buy leg requires confirmed net settlement and completed five-common-trading-day cooling', 'EXECUTION_BUY_FUNDING_NOT_READY')
      }
      dependencyNetAmount = Number(dependencyState.settlement.netAmount)
      dependencyCoolingCompletedAt = dependencyState.coolingOff.completedAt
      const allocatedRows = await tx.$queryRawUnsafe<Array<{ value: number }>>(
        `SELECT COALESCE(SUM("intendedAmount"),0) AS value FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "dependencyBatchId"=? AND "action"='buy' AND "status"<>'voided'`,
        userId,
        dependencyBatch.id,
      )
      if (Number(allocatedRows[0]?.value || 0) + Number(intendedAmount) > dependencyNetAmount + 0.02) {
        throw workflowError('Buy batches exceed the confirmed net settlement funding dependency', 'EXECUTION_BUY_FUNDING_EXCEEDED')
      }
    }
    const canonicalInput = {
      userId,
      planHash,
      planId: activePlan.id,
      planVersion: activePlan.version,
      legId,
      action: input.action,
      symbol,
      name: String(input.name || ''),
      scheduledDate,
      dependencyBatchId: dependencyBatch?.id || null,
      dependencyNetAmount,
      dependencyCoolingCompletedAt,
      intendedQuantity,
      intendedAmount,
      createdBy,
    }
    const inputHash = sha256(canonicalInput)
    const existing = await tx.$queryRawUnsafe<ExecutionBatchRow[]>(
      `SELECT * FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "idempotencyKey"=? LIMIT 1`,
      userId,
      idempotencyKey,
    )
    if (existing[0]) {
      if (existing[0].inputHash !== inputHash) throw workflowError('Batch idempotency key was reused with different input', 'EXECUTION_BATCH_IDEMPOTENCY_CONFLICT')
      return { ...presentBatch(existing[0]), reused: true }
    }
    const sameLeg = await tx.$queryRawUnsafe<ExecutionBatchRow[]>(
      `SELECT * FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "planHash"=? AND "legId"=? LIMIT 1`,
      userId,
      planHash,
      legId,
    )
    if (sameLeg[0]) {
      if (sameLeg[0].inputHash !== inputHash) throw workflowError('The active plan leg is already bound to a different execution batch input', 'EXECUTION_PLAN_LEG_ALREADY_BOUND')
      return { ...presentBatch(sameLeg[0]), reused: true }
    }
    const id = randomUUID()
    const now = new Date().toISOString()
    const state: PortfolioExecutionState = { status: 'draft' }
    try {
      await tx.$executeRawUnsafe(
        `INSERT INTO "PortfolioExecutionBatch" ("id","userId","planId","planHash","planVersion","legId","action","symbol","name","scheduledDate","dependencyBatchId","dependencyNetAmount","dependencyCoolingCompletedAt","intendedQuantity","intendedAmount","status","version","stateJson","idempotencyKey","inputHash","createdBy","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        userId,
        activePlan.id,
        planHash,
        Number(activePlan.version),
        legId,
        input.action,
        symbol,
        String(input.name || ''),
        scheduledDate,
        dependencyBatch?.id || null,
        dependencyNetAmount,
        dependencyCoolingCompletedAt,
        intendedQuantity,
        intendedAmount,
        state.status,
        0,
        stableJson(state),
        idempotencyKey,
        inputHash,
        createdBy,
        now,
        now,
      )
    } catch (error) {
      const raced = await tx.$queryRawUnsafe<ExecutionBatchRow[]>(
        `SELECT * FROM "PortfolioExecutionBatch" WHERE "userId"=? AND ("idempotencyKey"=? OR ("planHash"=? AND "legId"=?)) ORDER BY "createdAt" ASC LIMIT 1`,
        userId,
        idempotencyKey,
        planHash,
        legId,
      )
      if (!raced[0] || raced[0].inputHash !== inputHash) throw error
      return { ...presentBatch(raced[0]), reused: true }
    }
    return { ...presentBatch(await loadBatch(tx, userId, id)), reused: false }
    })
    })
  },

  async appendEvent(input: {
    userId?: string
    batchId: string
    expectedVersion: number
    eventType: PortfolioExecutionEventType
    occurredAt?: string
    confirmedBy: string
    idempotencyKey: string
    payload: Record<string, unknown>
  }) {
    const userId = input.userId || 'default'
    await ensureStorage()
    const confirmedBy = requiredText(input.confirmedBy, 'confirmedBy')
    const idempotencyKey = requiredText(input.idempotencyKey, 'idempotencyKey')
    if (input.eventType === 'purchase_submitted') {
      const preflightBatch = await loadBatch(prisma as RawDbClient, userId, input.batchId)
      const existing = await prisma.$queryRawUnsafe<ExecutionEventRow[]>(
        `SELECT * FROM "PortfolioExecutionEvent" WHERE "batchId"=? AND "idempotencyKey"=? LIMIT 1`,
        preflightBatch.id,
        idempotencyKey,
      )
      if (!existing[0]) {
        const activePlan = await portfolioAllocationPlanService.getActive(userId)
        if (!activePlan || activePlan.planHash !== preflightBatch.planHash
          || activePlan.status !== 'active' || activePlan.executionEligible !== true) {
          throw workflowError('Purchase submission requires the same fresh, approved active plan', 'EXECUTION_PLAN_NOT_ELIGIBLE')
        }
        if (!preflightBatch.scheduledDate || preflightBatch.scheduledDate > shanghaiDate()) {
          throw workflowError('Purchase submission cannot precede its scheduled date', 'EXECUTION_PLAN_LEG_NOT_DUE')
        }
        if (!preflightBatch.dependencyBatchId) {
          throw workflowError('Purchase submission has no settlement dependency', 'EXECUTION_BUY_FUNDING_DEPENDENCY_MISSING')
        }
        const fundingBatch = await loadBatch(prisma as RawDbClient, userId, preflightBatch.dependencyBatchId)
        const fundingState = parseJson<PortfolioExecutionState>(fundingBatch.stateJson, { status: 'draft' })
        if (fundingState.status !== 'recalculation_ready'
          || !fundingState.settlement || !fundingState.coolingOff?.completedAt
          || fundingState.coolingOff.commonTradingDaysElapsed < fundingState.coolingOff.minimumCommonTradingDays) {
          throw workflowError('Purchase submission requires confirmed settlement and completed cooling', 'EXECUTION_BUY_FUNDING_NOT_READY')
        }
      }
    }
    return prisma.$transaction(async (transaction) => {
      const tx = transaction as unknown as RawDbClient
      const batch = await loadBatch(tx, userId, input.batchId)
      const existing = await tx.$queryRawUnsafe<ExecutionEventRow[]>(
        `SELECT * FROM "PortfolioExecutionEvent" WHERE "batchId"=? AND "idempotencyKey"=? LIMIT 1`,
        batch.id,
        idempotencyKey,
      )
      const occurredAt = input.occurredAt || existing[0]?.occurredAt || new Date().toISOString()
      const eventHash = sha256({ eventType: input.eventType, occurredAt, confirmedBy, payload: input.payload })
      if (existing[0]) {
        if (existing[0].eventHash !== eventHash) throw workflowError('Event idempotency key was reused with different content', 'EXECUTION_EVENT_IDEMPOTENCY_CONFLICT')
        const events = await tx.$queryRawUnsafe<ExecutionEventRow[]>(`SELECT * FROM "PortfolioExecutionEvent" WHERE "batchId"=? ORDER BY "sequence" ASC`, batch.id)
        return { ...presentBatch(batch, events), reused: true }
      }
      if (Number(batch.version) !== Number(input.expectedVersion)) {
        throw workflowError(`Execution batch version changed from ${input.expectedVersion} to ${batch.version}`, 'EXECUTION_BATCH_VERSION_CONFLICT')
      }
      if (input.eventType === 'purchase_submitted') {
        const submittedAmount = finitePositive(input.payload.amount, 'amount')
        if (batch.intendedAmount == null || submittedAmount > Number(batch.intendedAmount) + 0.02) {
          throw workflowError('Purchase submission amount exceeds the immutable intended batch amount', 'EXECUTION_PURCHASE_AMOUNT_EXCEEDED')
        }
        if (!batch.dependencyBatchId || batch.dependencyNetAmount == null) {
          throw workflowError('Purchase submission has no immutable settlement funding dependency', 'EXECUTION_BUY_FUNDING_DEPENDENCY_MISSING')
        }
        const fundingBatch = await loadBatch(tx, userId, batch.dependencyBatchId)
        const fundingState = parseJson<PortfolioExecutionState>(fundingBatch.stateJson, { status: 'draft' })
        if (fundingState.status !== 'recalculation_ready'
          || !fundingState.settlement || !fundingState.coolingOff?.completedAt
          || fundingState.coolingOff.commonTradingDaysElapsed < fundingState.coolingOff.minimumCommonTradingDays
          || Math.abs(Number(fundingState.settlement.netAmount) - Number(batch.dependencyNetAmount)) > 0.02) {
          throw workflowError('Purchase funding dependency changed or is no longer ready', 'EXECUTION_BUY_FUNDING_NOT_READY')
        }
        const reservations = await tx.$queryRawUnsafe<Array<{ value: number }>>(
          `SELECT COALESCE(SUM("intendedAmount"),0) AS value FROM "PortfolioExecutionBatch" WHERE "userId"=? AND "dependencyBatchId"=? AND "action"='buy' AND "status"<>'voided'`,
          userId,
          batch.dependencyBatchId,
        )
        if (Number(reservations[0]?.value || 0) > Number(fundingState.settlement.netAmount) + 0.02) {
          throw workflowError('Purchase reservations exceed confirmed net settlement at submission time', 'EXECUTION_BUY_FUNDING_EXCEEDED')
        }
      }
      const stateBefore = parseJson<PortfolioExecutionState>(batch.stateJson, { status: 'draft' })
      const stateAfter = applyPortfolioExecutionEvent({
        action: batch.action as PortfolioExecutionAction,
        current: stateBefore,
        eventType: input.eventType,
        payload: input.payload,
        occurredAt,
      })
      const sequence = Number(batch.version) + 1
      const now = new Date().toISOString()
      const evidenceRef = requiredText(input.payload.evidenceRef, 'evidenceRef')
      await tx.$executeRawUnsafe(
        `INSERT INTO "PortfolioExecutionEvent" ("id","batchId","sequence","eventType","statusBefore","statusAfter","occurredAt","confirmedBy","evidenceRef","payloadJson","eventHash","idempotencyKey","createdAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        randomUUID(),
        batch.id,
        sequence,
        input.eventType,
        stateBefore.status,
        stateAfter.status,
        occurredAt,
        confirmedBy,
        evidenceRef,
        stableJson(input.payload),
        eventHash,
        idempotencyKey,
        now,
      )
      const changed = await tx.$executeRawUnsafe(
        `UPDATE "PortfolioExecutionBatch" SET "status"=?,"version"=?,"stateJson"=?,"updatedAt"=? WHERE "id"=? AND "userId"=? AND "version"=?`,
        stateAfter.status,
        sequence,
        stableJson(stateAfter),
        now,
        batch.id,
        userId,
        input.expectedVersion,
      )
      if (changed !== 1) throw workflowError('Concurrent execution fact update detected', 'EXECUTION_BATCH_VERSION_CONFLICT')
      const updated = await loadBatch(tx, userId, batch.id)
      const events = await tx.$queryRawUnsafe<ExecutionEventRow[]>(`SELECT * FROM "PortfolioExecutionEvent" WHERE "batchId"=? ORDER BY "sequence" ASC`, batch.id)
      return { ...presentBatch(updated, events), reused: false }
    })
  },

  async getBatch(userId: string, batchId: string) {
    await ensureStorage()
    const batch = await loadBatch(prisma as RawDbClient, userId, batchId)
    const events = await prisma.$queryRawUnsafe<ExecutionEventRow[]>(`SELECT * FROM "PortfolioExecutionEvent" WHERE "batchId"=? ORDER BY "sequence" ASC`, batch.id)
    return presentBatch(batch, events)
  },

  async listBatches(userId: string, options: { planHash?: string; status?: PortfolioExecutionStatus; limit?: number } = {}) {
    await ensureStorage()
    const limit = Math.min(200, Math.max(1, Number(options.limit || 50)))
    const clauses = ['"userId"=?']
    const values: unknown[] = [userId]
    if (options.planHash) { clauses.push('"planHash"=?'); values.push(options.planHash) }
    if (options.status) { clauses.push('"status"=?'); values.push(options.status) }
    const rows = await prisma.$queryRawUnsafe<ExecutionBatchRow[]>(
      `SELECT * FROM "PortfolioExecutionBatch" WHERE ${clauses.join(' AND ')} ORDER BY "updatedAt" DESC LIMIT ?`,
      ...values,
      limit,
    )
    return {
      schemaVersion: 'portfolio.execution-fact-batch-list.v1',
      asOf: new Date().toISOString(),
      batches: rows.map((row) => presentBatch(row)),
      permissionState: { canCreateOrder: false, orderCreateAllowed: false, formalTradingUnlocked: false, autoTradeUnlocked: false },
    }
  },
}
