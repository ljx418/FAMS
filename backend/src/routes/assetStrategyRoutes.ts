/**
 * FSI-1 REST surface for the asset strategy catalog, the unified strategy resolver, the
 * real accounts/baskets and the ARC-1 C4 forward shadow run.
 *
 * Mounted under the existing /api/v1/investment-workflow prefix. Every write here touches
 * configuration or the shadow ledger only: no order, no trade, no trading workflow and no
 * real position.
 *
 * Two invariants:
 *
 *   - every effective-strategy answer comes from the ONE resolver in
 *     strategyAssignmentResolver, so REST, MCP, preview, duplicate warnings and the C4
 *     runner cannot disagree;
 *   - when the FSI-1 tables have not been migrated yet, the endpoints that need them
 *     answer 503 with a structured MIGRATION_REQUIRED body instead of throwing P2021.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listAssetStrategies } from '../services/strategy/assetStrategyCatalog.js'
import { assetStrategyAssignmentService, assignmentScopeSchema, upsertAssignmentSchema } from '../services/investment-workflow/assetStrategyAssignmentService.js'
import { c4ForwardShadowRunService, forwardShadowRunSchema, permissionState } from '../services/investment-workflow/c4ForwardShadowRunService.js'
import { c4ForwardVirtualLedgerService, forwardVirtualAdvanceSchema } from '../services/investment-workflow/c4ForwardVirtualLedgerService.js'
import { c4DailyCycleInputSchema, c4ForwardDailyCycleService } from '../services/investment-workflow/c4ForwardDailyCycleService.js'
import { buildTonghuashunWorkflow } from '../services/investment-workflow/tonghuashunWorkflowDescriptor.js'
import { listAccountsAndBaskets, normalizeSymbol } from '../services/investment-workflow/accountScopeResolver.js'
import { findDuplicateExposure, listLegacyAssignments, resolveEffectiveStrategy } from '../services/investment-workflow/strategyAssignmentResolver.js'
import { MigrationRequiredError, MIGRATION_REQUIRED_BODY, detectSchemaReadiness } from '../services/investment-workflow/migrationReadiness.js'
import { operationalReadinessService } from '../services/investment-workflow/operationalReadinessService.js'
import { forwardPerformanceService } from '../services/investment-workflow/forwardPerformanceService.js'
import { formalProviderPreflightService } from '../services/market-data/formalProviderPreflight.js'
import { managedStrategyConfigService } from '../services/strategy/managedStrategyConfigService.js'
import { strategyPerformanceReadModel } from '../services/strategy/strategyPerformanceReadModel.js'

const errorBody = (code: string, message: string, details?: unknown) => ({
  schemaVersion: 'fams.api-error.v1',
  error: { code, message, details: details ?? null },
})

/** Wraps a handler so an unmigrated database produces one structured answer. */
function guard<T>(handler: () => Promise<T>): Promise<T> {
  return handler().catch((error) => {
    if (error instanceof MigrationRequiredError) throw error
    throw error
  })
}

export async function assetStrategyRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { userId?: string } }>('/strategy-performance', async request => strategyPerformanceReadModel.read(request.query.userId || 'default'))
  app.get('/asset-strategy-config/templates', async () => ({ schemaVersion: 'fams.managed-strategy-config-templates.v1', templates: managedStrategyConfigService.templates() }))
  app.get<{ Params: { strategyKey: string }, Querystring: { userId?: string } }>('/asset-strategy-config/:strategyKey/versions', async request => ({ schemaVersion: 'fams.managed-strategy-config-versions.v1', versions: await managedStrategyConfigService.list(request.query.userId || 'default', request.params.strategyKey) }))
  app.post<{ Params: { strategyKey: string } }>('/asset-strategy-config/:strategyKey/drafts', async (request, reply) => {
    const body = (request.body || {}) as any
    try { return reply.code(201).send({ schemaVersion: 'fams.managed-strategy-config-version.v1', version: await managedStrategyConfigService.createDraft({ userId: body.userId || 'default', strategyKey: request.params.strategyKey, config: body.config, createdBy: body.createdBy || 'user', reason: body.reason || '' }) }) }
    catch (error: any) { return reply.code(error.statusCode || 500).send(errorBody(error.message, error.message, error.details)) }
  })
  app.post<{ Params: { strategyKey: string; version: string } }>('/asset-strategy-config/:strategyKey/versions/:version/activate', async (request, reply) => {
    const body = (request.body || {}) as any
    try { return { schemaVersion: 'fams.managed-strategy-config-version.v1', version: await managedStrategyConfigService.activate({ userId: body.userId || 'default', strategyKey: request.params.strategyKey, version: Number(request.params.version), expectedVersion: Number(body.expectedVersion), actor: body.actor || 'user', reason: body.reason || '' }) } }
    catch (error: any) { return reply.code(error.statusCode || 500).send(errorBody(error.message, error.message, error.details)) }
  })
  app.post<{ Params: { strategyKey: string; version: string } }>('/asset-strategy-config/:strategyKey/versions/:version/status', async (request, reply) => {
    const body = (request.body || {}) as any
    try { return { schemaVersion: 'fams.managed-strategy-config-version.v1', version: await managedStrategyConfigService.setStatus({ userId: body.userId || 'default', strategyKey: request.params.strategyKey, version: Number(request.params.version), status: body.status, reason: body.reason || '' }) } }
    catch (error: any) { return reply.code(error.statusCode || 500).send(errorBody(error.message, error.message, error.details)) }
  })
  // 1. strategy catalog — always readable, even before the migration
  app.get('/asset-strategies', async () => ({
    schemaVersion: 'fams.asset-strategy-catalog.v1',
    strategies: listAssetStrategies(),
    permissionState,
  }))

  // 2. the real accounts and baskets this user has, derived from markers and captures
  app.get('/asset-strategy-accounts', async (request) => {
    const query = request.query as { userId?: string }
    const result = await listAccountsAndBaskets(String(query.userId || 'default'))
    return { schemaVersion: 'fams.asset-strategy-accounts.v1', ...result, permissionState }
  })

  // 3. migration readiness, readable at any time
  app.get('/asset-strategy-migration', async () => ({
    schemaVersion: 'fams.asset-strategy-migration.v1',
    ...(await detectSchemaReadiness()),
  }))

  // 4. the single effective strategy of one instrument
  app.get<{ Querystring: Record<string, string | undefined> }>('/asset-strategies/effective', async (request, reply) => {
    const symbol = String(request.query.symbol || '')
    if (!symbol) return reply.code(400).send(errorBody('MISSING_SYMBOL', '缺少 symbol 查询参数。'))
    try {
      const effective = await resolveEffectiveStrategy({
        userId: String(request.query.userId || 'default'),
        accountKey: String(request.query.accountKey || ''),
        basketId: String(request.query.basketId || ''),
        symbol: normalizeSymbol(symbol),
        positionId: request.query.positionId || undefined,
      })
      return { schemaVersion: 'fams.asset-strategy-effective.v1', ...effective, permissionState }
    } catch (error) {
      if (error instanceof MigrationRequiredError) {
        return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      }
      throw error
    }
  })

  // 5. list assignments
  app.get<{ Querystring: Record<string, string | undefined> }>('/asset-strategy-assignments', async (request, reply) => {
    const scope = request.query.scope
    if (scope && !assignmentScopeSchema.safeParse(scope).success) {
      return reply.code(400).send(errorBody('INVALID_SCOPE', `scope 必须是 ${assignmentScopeSchema.options.join(' / ')}。`))
    }
    try {
      return await guard(() => assetStrategyAssignmentService.list(String(request.query.userId || 'default'), scope as any))
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 6. the legacy per-position assignments, adapted into catalog vocabulary
  app.get<{ Querystring: Record<string, string | undefined> }>('/asset-strategy-assignments/legacy', async (request, reply) => {
    try {
      return {
        schemaVersion: 'fams.legacy-position-strategy-assignments.v1',
        assignments: await guard(() => listLegacyAssignments(String(request.query.userId || 'default'))),
        migrationNote: '层级表是真相源；旧 PositionStrategyAssignment 通过适配器参与解析。冲突以 explicit_conflict 显式暴露，不确定归属以 ambiguous_legacy_assignment 阻断，二者都不会被静默覆盖。',
      }
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 7. create or update one assignment at any layer
  app.post('/asset-strategy-assignments', async (request, reply) => {
    const parsed = upsertAssignmentSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_ASSIGNMENT', '策略分配请求体不合法。', parsed.error.flatten()))
    }
    if (!listAssetStrategies().some((entry) => entry.strategyId === parsed.data.strategyId)) {
      return reply.code(400).send(errorBody('UNKNOWN_STRATEGY', `策略 ${parsed.data.strategyId} 不在策略目录中。`))
    }
    try {
      const saved = await guard(() => assetStrategyAssignmentService.upsert(parsed.data))
      return { schemaVersion: 'fams.asset-strategy-assignment-saved.v1', assignment: saved, createsOrder: false, permissionState }
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 8. preview the effective strategy of every instrument in one account
  app.get<{ Querystring: Record<string, string | undefined> }>('/asset-strategy-assignments/preview', async (request, reply) => {
    try {
      const result = await guard(() => assetStrategyAssignmentService.preview(
        String(request.query.userId || 'default'),
        String(request.query.accountKey || ''),
        String(request.query.basketId || ''),
      ))
      return { ...result, permissionState }
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 9. duplicate exposure from real open positions plus both configuration tables
  app.get<{ Querystring: Record<string, string | undefined> }>('/asset-strategy-assignments/duplicate-exposure', async (request, reply) => {
    try {
      return {
        schemaVersion: 'fams.asset-strategy-duplicate-exposure.v1',
        duplicateExposureWarning: await guard(() => findDuplicateExposure(String(request.query.userId || 'default'))),
        autoResolutionApplied: false,
        permissionState,
      }
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 10. run one C4 forward shadow evaluation
  app.post('/c4-forward-shadow/runs', async (request, reply) => {
    const parsed = forwardShadowRunSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_SHADOW_RUN', '前瞻影子运行请求体不合法。', parsed.error.flatten()))
    }
    try {
      const result = await c4ForwardShadowRunService.run(parsed.data)
      const status = result.status === 'rejected' ? 409 : result.status === 'blocked' ? 422 : 200
      return reply.code(status).send(result)
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 11. shadow status
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/status', async (request, reply) => {
    try {
      return await c4ForwardShadowRunService.status(String(request.query.userId || 'default'))
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 12. shadow history
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/history', async (request, reply) => {
    try {
      const limit = Number(request.query.limit || 50)
      return await c4ForwardShadowRunService.history(String(request.query.userId || 'default'), Number.isFinite(limit) ? limit : 50)
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 13. research evidence, real trading dates and migration readiness. Always answers.
  app.get('/c4-forward-shadow/readiness', async () => c4ForwardShadowRunService.readiness())

  // 14. Advance the FSI-2 virtual ledger. This writes only ForwardShadow* audit tables;
  // it never creates a real order, trade, operation or position.
  app.post('/c4-forward-shadow/virtual-ledger/advance', async (request, reply) => {
    const parsed = forwardVirtualAdvanceSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_VIRTUAL_ADVANCE', '虚拟账本推进请求体不合法。', parsed.error.flatten()))
    }
    const advanced = await c4ForwardVirtualLedgerService.advance(parsed.data)
    return reply.code(advanced.status === 'rejected' ? 409 : advanced.status === 'blocked' ? 422 : 200).send(advanced)
  })

  // 15. Read-only virtual NAV/position status.
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/virtual-ledger/status', async (request) => (
    c4ForwardVirtualLedgerService.status(
      String(request.query.userId || 'default'),
      request.query.accountKey,
      request.query.basketId,
    )
  ))

  // 16a. FSI-5A operational readiness: THREE dimensions, never one boolean. Read-only.
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/operational-readiness', async (request) => (
    operationalReadinessService.readiness({
      userId: request.query.userId || 'default',
      accountKey: request.query.accountKey || '同花顺',
      basketId: request.query.basketId ?? '',
      tradeDate: request.query.tradeDate,
    })
  ))

  // 16b. FSI-5A forward performance, split by provenance. Read-only, never annualised early.
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/forward-performance', async (request) => (
    forwardPerformanceService.report({
      userId: request.query.userId || 'default',
      accountKey: request.query.accountKey || '同花顺',
      basketId: request.query.basketId ?? '',
    })
  ))

  // 16c. FSI-5A formal-provider preflight. With no credential it issues ZERO network
  // requests and reports external_credentials_missing; it never falls back to a heuristic.
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/formal-preflight', async (request) => (
    // Read-only inspection. It never performs a provider request.
    formalProviderPreflightService.preflight({
      tradeDate: request.query.tradeDate || new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
    })
  ))

  // 16. 同花顺工作流 descriptor. Display-layer upgrade only.
  app.get('/tonghuashun-workflow', async () => buildTonghuashunWorkflow())

  // 17. FSI-3 daily-cycle readiness. Strictly read-only: it fetches nothing and writes
  //     nothing, so the frontend can disable the trigger with a concrete reason.
  app.get<{ Querystring: Record<string, string | undefined> }>('/c4-forward-shadow/daily-cycle/readiness', async (request, reply) => {
    try {
      return await c4ForwardDailyCycleService.readiness({
        userId: request.query.userId,
        accountKey: request.query.accountKey,
        basketId: request.query.basketId,
        tradeDate: request.query.tradeDate,
      })
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })

  // 18. FSI-3 daily-cycle run. The single orchestrator: bounded refresh -> coverage audit
  //     -> FSI-2 for the previous session -> FSI-1 for today. It writes canonical market
  //     facts, Operation audit rows and ForwardShadow* rows, and nothing else: no order,
  //     no trade, no Position, no Transaction.
  app.post('/c4-forward-shadow/daily-cycle/run', async (request, reply) => {
    const parsed = c4DailyCycleInputSchema.safeParse(request.body ?? {})
    if (!parsed.success) {
      return reply.code(400).send(errorBody('INVALID_DAILY_CYCLE', '日终闭环请求体不合法。', parsed.error.flatten()))
    }
    try {
      // `createdBy` is injected here, in the trusted adapter: the public schema rejects it,
      // so a REST caller can neither forge nor relabel the audit record.
      const result = await c4ForwardDailyCycleService.run(parsed.data, { createdBy: 'user' })
      // `partial` and `already_running` are normal, reportable outcomes, not errors.
      const status = result.stage === 'blocked' ? 422 : result.stage === 'data_refresh_required' || result.stage === 'non_trading_day' ? 409 : 200
      return reply.code(status).send(result)
    } catch (error) {
      if (error instanceof MigrationRequiredError) return reply.code(503).send(MIGRATION_REQUIRED_BODY(error.readiness))
      throw error
    }
  })
}

/** Request body schemas, exported so the contract can be asserted in tests. */
export const assetStrategyAssignmentBodySchema = upsertAssignmentSchema
export const c4ForwardShadowRunBodySchema = forwardShadowRunSchema
export const c4ForwardVirtualAdvanceBodySchema = forwardVirtualAdvanceSchema
export const assignmentScopeEnum = z.enum(['account', 'basket', 'instrument'])
