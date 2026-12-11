import 'dotenv/config'
import { databaseConfig, initializePrisma, prisma } from '../src/db/prisma.js'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'
import { portfolioAllocationPlanService } from '../src/services/allocation/portfolioAllocationPlanService.js'
import { alipayResearchWorkflowService } from '../src/services/review/alipayResearchWorkflowService.js'
import { managedStrategyConfigService } from '../src/services/strategy/managedStrategyConfigService.js'

if (!process.argv.includes('--execute')) {
  throw new Error('Refusing to write without --execute. Stop the FAMS backend, then run this command in an exclusive maintenance window.')
}
if (databaseConfig.kind !== 'sqlite' || !databaseConfig.sqlitePath) {
  throw new Error('Portfolio workflow recovery currently requires the configured SQLite database.')
}

const orphanEvidenceHash = 'f778a5a2f5569860cc772a3aff453f95221c1f345eaf02a97bf8aefd99d02379'
const strategyKey = 'defensive_permanent_portfolio'
const lock = await acquireSqliteWriterLock(databaseConfig.sqlitePath, { allowStaleRecovery: false })
try {
  await initializePrisma()
  const planRecoveryFloor = await portfolioAllocationPlanService.recordRecoveryFloor({
    userId: 'default',
    lastKnownVersion: 3,
    reason: 'Recovered database lost the physical pages containing allocation plan versions 1-3; version 3 is proven by preserved orphan OperationTask evidence.',
    evidenceHash: orphanEvidenceHash,
  })
  const strategyRecoveryFloor = await managedStrategyConfigService.recordRecoveryFloor({
    userId: 'default',
    strategyKey,
    lastKnownVersion: 5,
    reason: 'Preserved orphan workflow evidence proves the pre-loss current strategy was v4 and target strategy was v5; regenerated v3/v4 rows are collision records and cannot be reused.',
    evidenceHash: orphanEvidenceHash,
  })
  const collisionRows = await prisma.managedStrategyConfigVersion.findMany({
    where: {
      userId: 'default',
      strategyKey,
      version: { in: [3, 4] },
    },
    select: { id: true, version: true, createdAt: true, status: true },
    orderBy: { version: 'asc' },
  })
  if (collisionRows.length !== 2
    || collisionRows.some((row) => row.createdAt.toISOString() < '2026-10-24T17:24:57.000Z')) {
    throw new Error('managed_strategy_recovery_collision_rows_do_not_match_incident_evidence')
  }
  const result = await alipayResearchWorkflowService.runComparison({
    userId: 'default',
    createdBy: 'system',
    idempotencyKey: 'portfolio-db-recovery-regeneration:2026-10-25:v2',
  })
  const saved = await alipayResearchWorkflowService.loadStudy(result.operation.id, 'default')
  if (!saved.tradeAdvice?.savedPlan || Number(saved.tradeAdvice.savedPlan.version) !== 5) {
    throw new Error('portfolio_workflow_recovery_did_not_preserve_version_continuity')
  }
  if (saved.operation.status !== 'completed') throw new Error('portfolio_workflow_recovery_operation_not_completed')
  const tasks = await prisma.operationTask.findMany({ where: { operationId: saved.operation.id }, orderBy: { taskType: 'asc' } })
  if (tasks.length !== 4 || tasks.some((task) => task.status !== 'completed')) {
    throw new Error('portfolio_workflow_recovery_tasks_not_completed')
  }
  if (Number(saved.tradeAdvice.currentStrategyVersion?.version) !== 6
    || Number(saved.tradeAdvice.targetStrategyVersion?.version) !== 7
    || saved.tradeAdvice.targetStrategyVersion?.status !== 'active') {
    throw new Error('managed_strategy_recovery_version_continuity_failed')
  }
  const planRows = await prisma.$queryRawUnsafe<Array<{ version: number; status: string; sourceOperationId: string }>>(
    `SELECT "version","status","sourceOperationId" FROM "PortfolioAllocationPlanVersion" WHERE "id"=? LIMIT 1`,
    saved.tradeAdvice.savedPlan.id,
  )
  const planRow = planRows[0]
  if (!planRow || planRow.version !== 5 || planRow.status !== 'active' || planRow.sourceOperationId !== saved.operation.id) {
    throw new Error('portfolio_workflow_recovery_plan_audit_link_failed')
  }
  const readiness = saved.tradeAdvice.transactionReadiness
  const prohibitedActions = new Set<string>(saved.tradeAdvice.executionBoundary?.prohibitedActions || [])
  if (readiness?.isTransactionGrade !== false
    || readiness?.guidanceLevel !== 'conditional_manual_rebalance_plan'
    || saved.tradeAdvice.executionBoundary?.createsExternalOrder !== false
    || !prohibitedActions.has('ORDER_CREATE')
    || !prohibitedActions.has('AUTO_TRADE')) {
    throw new Error('portfolio_workflow_recovery_execution_boundary_unlocked')
  }
  if (await prisma.adviceExecution.count() !== 0) throw new Error('portfolio_workflow_recovery_created_advice_execution')
  await prisma.managedStrategyConfigVersion.updateMany({
    where: { id: { in: collisionRows.map((row) => row.id) } },
    data: {
      status: 'invalidated_recovery_version_collision',
      reason: `Invalidated after database recovery; versions 3/4 collide with evidence-proven pre-loss namespace through v5 (${orphanEvidenceHash}).`,
      updatedAt: new Date(),
    },
  })
  console.log(JSON.stringify({
    schemaVersion: 'fams.portfolio-workflow-database-recovery.v2',
    status: 'completed',
    operationId: result.operation.id,
    operationStatus: result.operation.status,
    reused: result.reused,
    planRecoveryFloor,
    strategyRecoveryFloor,
    invalidatedCollisionVersions: collisionRows.map((row) => row.version),
    completedTaskCount: tasks.length,
    savedPlan: saved.tradeAdvice.savedPlan,
    currentStrategyVersion: saved.tradeAdvice.currentStrategyVersion,
    targetStrategyVersion: saved.tradeAdvice.targetStrategyVersion,
    transactionReadiness: saved.tradeAdvice.transactionReadiness,
  }, null, 2))
} finally {
  await prisma.$disconnect().catch(() => undefined)
  await lock.release()
}
