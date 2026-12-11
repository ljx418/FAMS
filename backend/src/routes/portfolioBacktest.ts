import { FastifyInstance } from 'fastify'
import { prisma } from '../db/prisma.js'
import { portfolioBacktestEngine } from '../services/portfolio-backtest/portfolioBacktestEngine.js'
import { portfolioBacktestInputBuilder } from '../services/portfolio-backtest/portfolioBacktestInputBuilder.js'
import { portfolioBacktestReviewService } from '../services/portfolio-backtest/portfolioBacktestReviewService.js'
import { portfolioStrategyRegistry } from '../services/portfolio-backtest/portfolioStrategyRegistry.js'
import { portfolioFixedRuleStudyService } from '../services/portfolio-backtest/portfolioFixedRuleStudyService.js'
import { renderAlipayPortfolioComparisonHtml } from '../services/portfolio-backtest/alipayPortfolioComparisonHtml.js'
import { alipayResearchWorkflowService } from '../services/review/alipayResearchWorkflowService.js'
import {
  lookthroughLongHorizonService,
  type LookthroughAdditionalStrategyInput,
} from '../services/portfolio-backtest/lookthroughLongHorizonService.js'
import { runtimeHealthService } from '../services/runtime/runtimeHealthService.js'
import { portfolioAllocationPlanService } from '../services/allocation/portfolioAllocationPlanService.js'
import { portfolioDecisionSnapshotService } from '../services/allocation/portfolioDecisionSnapshotService.js'
import { ensureUser } from '../utils/user.js'
import { projectAllocationPlanForPublic, projectTradePrecisionForPublic } from '../services/allocation/portfolioPublicProjection.js'

const READ_CACHE_TTL_MS = Math.max(5_000, Math.min(5 * 60_000, Number(process.env.FAMS_PORTFOLIO_READ_CACHE_TTL_MS || 60_000)))

type ReadCacheEntry<T> = { expiresAt: number; value: T }
const readCache = new Map<string, ReadCacheEntry<unknown>>()
const ENTRY_COHORT_CACHE_TTL_MS = Math.max(5_000, Math.min(5 * 60_000, Number(process.env.FAMS_ENTRY_COHORT_CACHE_TTL_MS || 60_000)))
const ENTRY_COHORT_CACHE_MAX = Math.max(4, Math.min(256, Number(process.env.FAMS_ENTRY_COHORT_CACHE_MAX || 64)))
const ENTRY_COHORT_MAX_CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.FAMS_ENTRY_COHORT_MAX_CONCURRENCY || 2)))
const entryCohortCache = new Map<string, ReadCacheEntry<unknown>>()
const entryCohortInFlight = new Map<string, Promise<unknown>>()
let entryCohortActive = 0

class EntryCohortBusyError extends Error {}

async function loadEntryCohort<T>(key: string, loader: () => Promise<T>): Promise<{ value: T; cacheStatus: string }> {
  const now = Date.now()
  const cached = entryCohortCache.get(key) as ReadCacheEntry<T> | undefined
  if (cached && cached.expiresAt > now) {
    entryCohortCache.delete(key)
    entryCohortCache.set(key, cached)
    return { value: cached.value, cacheStatus: 'HIT' }
  }
  if (cached) entryCohortCache.delete(key)
  const pending = entryCohortInFlight.get(key) as Promise<T> | undefined
  if (pending) return { value: await pending, cacheStatus: 'COALESCED' }
  if (entryCohortActive >= ENTRY_COHORT_MAX_CONCURRENCY) throw new EntryCohortBusyError('entry_cohort_concurrency_limit')
  entryCohortActive += 1
  const promise = Promise.resolve().then(loader)
  entryCohortInFlight.set(key, promise)
  try {
    const value = await promise
    entryCohortCache.set(key, { value, expiresAt: Date.now() + ENTRY_COHORT_CACHE_TTL_MS })
    while (entryCohortCache.size > ENTRY_COHORT_CACHE_MAX) {
      const oldest = entryCohortCache.keys().next().value
      if (oldest === undefined) break
      entryCohortCache.delete(oldest)
    }
    return { value, cacheStatus: 'MISS' }
  } finally {
    entryCohortActive -= 1
    entryCohortInFlight.delete(key)
  }
}

async function readThroughCache<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = readCache.get(key) as ReadCacheEntry<T> | undefined
  if (cached && cached.expiresAt > Date.now()) return cached.value
  const value = await loader()
  readCache.set(key, { expiresAt: Date.now() + READ_CACHE_TTL_MS, value })
  return value
}

function invalidatePortfolioRunCache(userId: string) {
  for (const key of readCache.keys()) {
    if (key.startsWith(`runs:${userId}:`) || key.startsWith(`latest:${userId}:`)) readCache.delete(key)
  }
}

function extractPortfolioBacktestResult(parsed: Record<string, any>) {
  const artifact = parsed.artifacts?.['03_backtest_results.json']
  if (artifact?.result) return artifact.result
  if (artifact?.runId && Array.isArray(artifact?.strategies)) return artifact
  if (parsed?.result?.runId && Array.isArray(parsed?.result?.strategies)) return parsed.result
  if (parsed?.runId && Array.isArray(parsed?.strategies)) return parsed
  return null
}

const ALIPAY_HISTORY_BLOCKING_REASONS = new Set([
  'calendar_unverified', 'stale', 'source_not_yet_published', 'source_failed', 'future_observation',
  'intraday_daily_bar', 'daily_bar_completion_unverified', 'future_daily_bar_evidence',
])

export function mapAlipayComparisonReadinessError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const historyPrefix = 'alipay_history_preheat_incomplete:'
  if (message.startsWith(historyPrefix)) {
    const raw = message.slice(historyPrefix.length).split(',')
    const blockers = raw.length > 0 && raw.length <= 32 ? raw.map((entry) => {
      const match = entry.match(/^([A-Za-z0-9.^_-]{1,32}):([a-z_]{1,40})$/)
      return match && ALIPAY_HISTORY_BLOCKING_REASONS.has(match[2])
        ? { symbol: match[1], reason: match[2] } : null
    }) : []
    if (blockers.length === raw.length && blockers.every((item) => item !== null)) {
      return { code: 'alipay_history_not_ready', message: '部分持仓缺少可验证的最新收盘或净值，交易建议未生成。',
        blockers: blockers as Array<{ symbol: string; reason: string }>,
        retryable: blockers.every((item) => item?.reason !== 'calendar_unverified'
          && item?.reason !== 'future_observation' && item?.reason !== 'future_daily_bar_evidence') }
    }
  }
  if (message === 'alipay_history_preheat_scope_empty') {
    return { code: 'alipay_history_scope_empty', message: '未找到可核对的持仓行情，交易建议未生成。',
      blockers: [], retryable: false }
  }
  if (message.startsWith('holdings_history_decision_stale:')
    || ['alipay_holdings_changed_before_history_save', 'alipay_holdings_changed_during_history_preheat',
      'alipay_history_only_operation_compare_and_swap_conflict'].includes(message)
    || message === 'portfolio_allocation_plan_snapshot_compare_and_swap_conflict'
    || message === 'portfolio_allocation_plan_strategy_compare_and_swap_conflict') {
    return { code: 'alipay_decision_inputs_changed', message: '持仓、行情或策略输入已改变，请重新核对后运行；原交易建议未保存。',
      blockers: [], retryable: false }
  }
  if (message === 'alipay_comparison_historical_input_insufficient' || message.includes('common_trading_days_insufficient')) {
    return { code: 'alipay_history_sample_insufficient', message: '可用历史行情不足，组合建议未生成。请先补齐行情后重试。',
      blockers: [], retryable: true }
  }
  return { code: 'portfolio_suggestion_generation_failed', message: '组合建议未生成，失败任务已经留档，可在任务中心查看具体原因。',
    blockers: [], retryable: true }
}

export async function portfolioBacktestRoutes(app: FastifyInstance) {
  app.post('/lookthrough-long-horizon/run', async (request, reply) => {
    const body = (request.body || {}) as {
      userId?: string
      requestedYears?: number
      requestedStartDate?: string
      driftThresholdPercentagePoints?: number
      additionalStrategies?: LookthroughAdditionalStrategyInput[]
      idempotencyKey?: string
    }
    const userId = typeof body.userId === 'string' && body.userId.trim() ? body.userId.trim() : 'default'
    try {
      const result = await lookthroughLongHorizonService.runAndPersist({
        userId,
        requestedYears: body.requestedYears,
        requestedStartDate: typeof body.requestedStartDate === 'string' ? body.requestedStartDate : undefined,
        driftThresholdPercentagePoints: body.driftThresholdPercentagePoints,
        additionalStrategies: Array.isArray(body.additionalStrategies) ? body.additionalStrategies : [],
        idempotencyKey: typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim() ? body.idempotencyKey.trim() : undefined,
        createdBy: 'user',
      })
      return {
        schemaVersion: 'portfolio.lookthrough_long_horizon.run_submission.v1',
        operationId: result.operation.id,
        status: result.operation.status,
        reused: result.reused,
        summary: result.summary,
        allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE'],
        prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
      }
    } catch (error) {
      const technicalMessage = error instanceof Error ? error.message : String(error)
      request.log.error({ err: error, userId }, 'Long-horizon lookthrough backtest failed')
      return reply.status(422).send({
        schemaVersion: 'portfolio.lookthrough_long_horizon.error.v1',
        error: 'lookthrough_long_horizon_run_failed',
        message: technicalMessage.includes('coverage_insufficient')
          ? '长期真实代理的共同样本覆盖不足90%，系统没有补造行情。'
          : technicalMessage.includes('snapshot')
            ? '当前缺少可用的经济暴露穿透快照，请先运行仓位工作流。'
            : '长期穿透研究未完成，失败记录已保存。',
        technicalMessage,
        retryable: true,
        notTradingAdvice: true,
      })
    }
  })

  app.get('/lookthrough-long-horizon/runs', async (request) => {
    const query = (request.query || {}) as { userId?: string; limit?: string }
    return lookthroughLongHorizonService.list(
      typeof query.userId === 'string' && query.userId.trim() ? query.userId.trim() : 'default',
      Number.parseInt(String(query.limit || '20'), 10) || 20,
    )
  })

  app.get('/lookthrough-long-horizon/default', async (request) => {
    const query = (request.query || {}) as { userId?: string }
    const userId = typeof query.userId === 'string' && query.userId.trim() ? query.userId.trim() : 'default'
    return {
      schemaVersion: 'portfolio.lookthrough_long_horizon.default_run.v1',
      defaultRun: await lookthroughLongHorizonService.getDefault(userId),
    }
  })

  app.put('/lookthrough-long-horizon/default', async (request, reply) => {
    const body = (request.body || {}) as { userId?: string; operationId?: string; pinnedBy?: string }
    const userId = typeof body.userId === 'string' && body.userId.trim() ? body.userId.trim() : 'default'
    if (!body.operationId?.trim()) return reply.status(400).send({ error: 'operationId_required', retryable: false })
    try {
      return {
        schemaVersion: 'portfolio.lookthrough_long_horizon.default_run.v1',
        defaultRun: await lookthroughLongHorizonService.setDefault({
          userId,
          operationId: body.operationId.trim(),
          pinnedBy: typeof body.pinnedBy === 'string' && body.pinnedBy.trim() ? body.pinnedBy.trim() : 'user',
        }),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return reply.status(message.includes('not_found') ? 404 : 409).send({ error: message, retryable: false })
    }
  })

  app.get('/lookthrough-long-horizon/runs/:operationId/entry-cohort', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const query = (request.query || {}) as { userId?: string; strategyIds?: string; entryDate?: string }
    if (!query.entryDate?.trim()) return reply.status(400).send({ error: 'entryDate_required', retryable: false })
    try {
      const userId = query.userId || 'default'
      const strategyIds = String(query.strategyIds || '').split(',').map((item) => item.trim()).filter(Boolean).sort()
      const entryDate = query.entryDate.trim()
      const loaded = await loadEntryCohort(`${userId}:${operationId}:${entryDate}:${strategyIds.join(',')}`, () => (
        lookthroughLongHorizonService.runEntryCohort({ operationId, userId, entryDate, strategyIds })
      ))
      reply.header('X-FAMS-Entry-Cohort-Cache', loaded.cacheStatus)
      return loaded.value
    } catch (error) {
      if (error instanceof EntryCohortBusyError) {
        return reply.header('Retry-After', '2').status(429).send({
          error: 'lookthrough_entry_cohort_busy',
          retryable: true,
          retryAfterSeconds: 2,
        })
      }
      const message = error instanceof Error ? error.message : String(error)
      const status = message.includes('not_found') ? 404 : message.includes('invalid') || message.includes('out_of_range') || message.includes('unavailable') ? 422 : 409
      return reply.status(status).send({ error: message, retryable: false })
    }
  })

  app.get('/lookthrough-long-horizon/runs/:operationId', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const query = (request.query || {}) as { userId?: string }
    try {
      const saved = await lookthroughLongHorizonService.load(operationId, query.userId || 'default')
      return {
        schemaVersion: 'portfolio.lookthrough_long_horizon.saved_run_detail.v1',
        operationId: saved.operation.id,
        status: saved.operation.status,
        summary: saved.summary,
        study: saved.study,
        notTradingAdvice: true,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return reply.status(message.includes('not_found') ? 404 : 409).send({ error: message, retryable: false })
    }
  })

  app.post('/alipay-comparison/run', async (request, reply) => {
    const body = (request.body || {}) as { userId?: string; idempotencyKey?: string }
    const userId = typeof body.userId === 'string' && body.userId.trim() ? body.userId.trim() : 'default'
    try {
      const result = await alipayResearchWorkflowService.runComparison({
        userId,
        createdBy: 'user',
        idempotencyKey: typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim() ? body.idempotencyKey.trim() : undefined,
      })
      return {
        schemaVersion: 'portfolio.alipay_comparison.run_submission.v1',
        operationId: result.operation.id,
        status: result.operation.status,
        reused: result.reused,
        summary: result.summary,
        currentAdviceReadiness: result.currentAdviceReadiness,
        reportUrl: `/api/v1/portfolio-backtest/alipay-comparison/runs/${encodeURIComponent(result.operation.id)}/report?userId=${encodeURIComponent(userId)}`,
        allowedActions: result.currentAdviceReadiness
          ? ['RESEARCH', 'OBSERVE', 'COMPARE'] : ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
        prohibitedActions: ['ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
      }
    } catch (error) {
      const readiness = mapAlipayComparisonReadinessError(error)
      request.log.error({ err: error, userId }, 'Portfolio suggestion workflow failed')
      return reply.status(422).send({
        schemaVersion: 'portfolio.alipay_comparison.run_error.v1',
        error: 'portfolio_suggestion_generation_failed',
        message: readiness.message,
        failureCode: readiness.code,
        readinessBlockers: readiness.blockers,
        technicalMessage: readiness.code,
        retryable: readiness.retryable,
        tradeAdviceAvailable: false,
        notTradingAdvice: true,
      })
    }
  })

  app.get('/alipay-comparison/report', async (request, reply) => {
    const query = (request.query || {}) as { userId?: string; operationId?: string }
    const userId = typeof query.userId === 'string' && query.userId.trim() ? query.userId.trim() : 'default'
    const saved = query.operationId
      ? await alipayResearchWorkflowService.loadStudy(query.operationId, userId).catch(() => null)
      : await alipayResearchWorkflowService.getLatest(userId)
    if (!saved) return reply.status(404).type('text/html; charset=utf-8').send('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>尚无持久化回测</title><body><h1>尚无持久化回测</h1><p>请返回持仓组合对比页面，点击“运行完整分析”。</p></body></html>')
    return reply
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(renderAlipayPortfolioComparisonHtml(saved.study, {
        operationId: saved.operation.id, currentAdviceReadiness: saved.currentAdviceReadiness,
      }))
  })

  app.get('/alipay-comparison/runs', async (request) => {
    const query = (request.query || {}) as { userId?: string; limit?: string }
    return alipayResearchWorkflowService.listRuns(
      typeof query.userId === 'string' && query.userId.trim() ? query.userId.trim() : 'default',
      Number.parseInt(String(query.limit || '20'), 10) || 20,
    )
  })

  app.get('/alipay-comparison/active-plan', async (request, reply) => {
    const query = (request.query || {}) as { userId?: string }
    const userId = typeof query.userId === 'string' && query.userId.trim() ? query.userId.trim() : 'default'
    const plan = await portfolioAllocationPlanService.getActive(userId)
    if (!plan) return reply.status(404).send({ error: 'portfolio_allocation_active_plan_not_found', retryable: false })
    const decisionSnapshot = await portfolioDecisionSnapshotService.getLatestForPlan(userId, plan.planHash)
    const decisionSnapshotId = decisionSnapshot?.id || null
    const decisionKernelHash = plan.plan?.decisionKernel?.decisionKernelHash || null
    const snapshotDecisionKernelHash = decisionSnapshot?.decision?.evidenceContract?.decisionKernelHash || null
    const decisionKernelBindingValid = Boolean(
      decisionKernelHash
      && snapshotDecisionKernelHash
      && decisionKernelHash === snapshotDecisionKernelHash
      && plan.decisionKernelBindingValid === true,
    )
    const decisionBindingValid = Boolean(
      plan.dynamicValidity?.status === 'ready_for_manual_review'
      && decisionSnapshot?.integrity.status === 'verified'
      && decisionKernelBindingValid,
    )
    const executionEligible = Boolean(
      decisionBindingValid
      && plan.executionEligible === true
      && decisionSnapshot?.readinessStatus === 'transaction_grade_candidate',
    )
    return {
      schemaVersion: 'portfolio.allocation-plan.active.v1',
      plan: projectAllocationPlanForPublic(plan, executionEligible),
      decisionSnapshot: projectTradePrecisionForPublic(decisionSnapshot, executionEligible),
      decisionSnapshotId,
      decisionKernelHash,
      decisionKernelBindingValid,
      decisionBindingValid,
      executionEligible,
      decisionSnapshotStatus: decisionSnapshot
        ? decisionSnapshot.integrity.status === 'verified' ? decisionSnapshot.readinessStatus : 'integrity_failed'
        : 'missing_for_active_plan',
      allowedActions: [
        'READ',
        'REVIEW',
        'RUN_NEW_VERSION',
        ...(decisionBindingValid ? ['APPROVE_FOR_MANUAL_REVIEW'] : []),
      ],
      prohibitedActions: ['ORDER_CREATE', 'AUTO_TRADE'],
      notTradingAdvice: true,
    }
  })

  app.post('/alipay-comparison/active-plan/manual-review-decision', async (request, reply) => {
    const body = (request.body || {}) as {
      userId?: string
      planHash?: string
      decision?: 'approve_for_manual_review' | 'revoke'
      decidedBy?: string
      reason?: string
    }
    if (!body.planHash || !body.decision || !['approve_for_manual_review', 'revoke'].includes(body.decision)) {
      return reply.status(400).send({ error: 'planHash_and_valid_decision_required', retryable: false })
    }
    if (body.userId && body.userId !== 'default') {
      return reply.status(403).send({ error: 'local_single_user_principal_required', retryable: false })
    }
    try {
      const approval = await portfolioAllocationPlanService.decideManualReview({
        userId: 'default',
        planHash: body.planHash,
        decision: body.decision,
        decidedBy: 'local_owner',
        reason: body.reason || '',
      })
      return {
        schemaVersion: 'portfolio.allocation-plan.manual-review-decision.v1',
        approval,
        executionBoundary: {
          createsExternalOrder: false,
          orderCreateAllowed: false,
          automaticTradingAllowed: false,
        },
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return reply.status(message.includes('required') || message.includes('hash_invalid') ? 400 : 409).send({
        error: message,
        retryable: message.includes('invalidated'),
      })
    }
  })

  app.get('/alipay-comparison/runs/:operationId', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const query = (request.query || {}) as { userId?: string }
    try {
      const saved = await alipayResearchWorkflowService.loadStudy(operationId, query.userId || 'default')
      return {
        schemaVersion: 'portfolio.alipay_comparison.saved_run_detail.v1',
        operationId: saved.operation.id,
        status: saved.operation.status,
        summary: saved.summary,
        currentAdviceReadiness: saved.currentAdviceReadiness,
        study: saved.study,
        // Saved Operation artifacts are immutable research evidence, not a
        // current execution authority.  This unauthenticated local read
        // endpoint must therefore never re-publish the exact historical
        // quantities/amounts stored in the internal artifact.  A current,
        // transaction-grade decision must be obtained through the active-plan
        // authority chain instead of inferred from a saved run.
        tradeAdvice: projectTradePrecisionForPublic(saved.tradeAdvice, false),
        amountDisclosure: 'withheld_saved_research_artifact',
        precisionRedacted: true,
        allowedActions: ['READ', 'REVIEW', 'COMPARE'],
        prohibitedActions: ['ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return reply.status(message.includes('not_found') ? 404 : 409).send({ error: message, retryable: false })
    }
  })

  app.get('/alipay-comparison/runs/:operationId/report', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const query = (request.query || {}) as { userId?: string }
    try {
      const saved = await alipayResearchWorkflowService.loadStudy(operationId, query.userId || 'default')
      return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8')
        .send(renderAlipayPortfolioComparisonHtml(saved.study, {
          operationId: saved.operation.id, currentAdviceReadiness: saved.currentAdviceReadiness,
        }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return reply.status(message.includes('not_found') ? 404 : 409).send({ error: message, retryable: false })
    }
  })

  app.post('/alipay-comparison/runs/:operationId/window', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const body = (request.body || {}) as { userId?: string; startDate?: string; endDate?: string }
    if (!body.startDate || !body.endDate) return reply.status(400).send({ error: 'startDate_and_endDate_required', retryable: false })
    try {
      return await alipayResearchWorkflowService.runWindow({
        operationId,
        userId: body.userId || 'default',
        startDate: body.startDate,
        endDate: body.endDate,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = message.includes('not_found') ? 404 : message.startsWith('window_') ? 422 : 409
      return reply.status(status).send({ error: message, retryable: false })
    }
  })

  app.get('/templates', async () => {
    return readThroughCache('templates', async () => {
      const [runtimeHealth, marketDataCutoff] = await Promise.all([
        runtimeHealthService.check({ prisma, lightweight: true }),
        prisma.marketDataCoverage.aggregate({
          where: { timeframe: '1d', lastTradeDate: { lte: new Date() } },
          _max: { lastTradeDate: true, updatedAt: true },
        }),
      ])
      return {
        schemaVersion: 'portfolio.strategy_backtest.templates.v1',
        generatedAt: new Date().toISOString(),
        cacheTtlMs: READ_CACHE_TTL_MS,
        templates: portfolioStrategyRegistry.listPresetTemplates(),
        allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
        prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
        dataObservedThrough: marketDataCutoff._max.lastTradeDate?.toISOString().slice(0, 10) || null,
        dataUpdatedAt: marketDataCutoff._max.updatedAt?.toISOString() || null,
        runtimeHealth: {
          status: runtimeHealth.status,
          sqliteHealthy: runtimeHealth.sqliteHealthy,
          decision: runtimeHealth.decision,
        },
      }
    })
  })

  app.post('/run', async (request, reply) => {
    const body = request.body as Record<string, unknown>
    if (body?.executionMode === 'operation') {
      return reply.status(410).send({
        schemaVersion: 'portfolio.strategy_backtest.legacy_operation_retired.v1',
        status: 'retired',
        error: 'legacy_synchronous_operation_retired',
        message: '旧版固定规则持久化运行器已退役；请使用25年穿透研究与入场日重跑流程。',
        migrationTarget: '/api/v1/portfolio-backtest/lookthrough-long-horizon/run',
        allowedActions: ['READ_SAVED_RESULT', 'RESEARCH', 'OBSERVE', 'COMPARE'],
        prohibitedActions: ['LEGACY_OPERATION_RUN', 'ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
      })
    }
    const runtimeHealth = await runtimeHealthService.check({
      prisma,
      lightweight: body?.executionMode !== 'operation',
    })
    if (body?.executionMode === 'operation' && runtimeHealth.decision.largeBacktestPersistenceAllowed !== true) {
      return reply.status(503).send({
        schemaVersion: 'portfolio.strategy_backtest.operation_submission_blocked.v1',
        status: 'blocked',
        blockedReasons: ['runtime_health_blocks_operation_persistence'],
        runtimeHealth: {
          status: runtimeHealth.status,
          sqliteHealthy: runtimeHealth.sqliteHealthy,
          decision: runtimeHealth.decision,
        },
        allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
        prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        notTradingAdvice: true,
      })
    }
    const input = await portfolioBacktestInputBuilder.build({
      ...(body || {}),
      userId: typeof body?.userId === 'string' ? body.userId : 'default',
    } as any)
    input.runtimeHealth = {
      status: runtimeHealth.status,
      sqliteHealthy: runtimeHealth.sqliteHealthy,
      decision: runtimeHealth.decision,
    }
    const result = await portfolioBacktestEngine.run(input)
    if (body?.executionMode === 'operation') {
      await ensureUser(prisma, input.request.userId)
      const generatedAt = new Date()
      const artifacts = {
        '01_request_and_strategy_definitions.json': {
          schemaVersion: 'portfolio.backtest.request_and_strategy_definitions.v1',
          generatedAt: generatedAt.toISOString(),
          request: input.request,
          strategies: input.strategies,
          allowedActions: result.allowedActions,
          prohibitedActions: result.prohibitedActions,
          runtimeHealth: result.runtimeHealth,
          notTradingAdvice: true,
        },
        '02_input_data_coverage.json': {
          schemaVersion: 'portfolio.backtest.input_data_coverage.v1',
          generatedAt: generatedAt.toISOString(),
          runtimeHealth: result.runtimeHealth,
          inputDataQuality: input.dataQuality,
          strategyCoverage: result.strategies.map((strategy) => ({
            strategyId: strategy.definition.strategyId,
            status: strategy.status,
            dataCoverage: strategy.dataCoverage,
            blockedReasons: strategy.blockedReasons,
            warnings: strategy.warnings,
            evidenceRefs: strategy.evidenceRefs,
          })),
        },
        '03_backtest_results.json': {
          schemaVersion: 'portfolio.backtest.results.v1',
          generatedAt: generatedAt.toISOString(),
          result,
        },
        '04_benchmark_comparison.json': {
          schemaVersion: 'portfolio.backtest.benchmark_comparison.v1',
          generatedAt: generatedAt.toISOString(),
          benchmarkIds: input.request.benchmarkIds,
          comparisons: result.strategies.map((strategy) => ({
            strategyId: strategy.definition.strategyId,
            benchmarkReturnPercent: strategy.metrics.benchmarkReturnPercent,
            excessReturnPercent: strategy.metrics.excessReturnPercent,
            benchmarkCoveragePercent: strategy.dataCoverage.benchmarkCoveragePercent,
            warnings: strategy.warnings.filter((warning) => warning.includes('benchmark')),
          })),
        },
        '05_frontend_user_path.json': {
          schemaVersion: 'portfolio.backtest.frontend_user_path.v1',
          generatedAt: generatedAt.toISOString(),
          expectedPath: [
            '打开策略回测页',
            '选择组合模板',
            '设置区间和参数',
            '运行组合回测',
            '查看多组合曲线、指标、benchmark、缺口和非交易提示',
            '进入任务中心查看 artifact',
          ],
          notTradingAdvice: true,
        },
        '06_trade_gate_contract.json': {
          schemaVersion: 'portfolio.backtest.trade_gate_contract.v1',
          generatedAt: generatedAt.toISOString(),
          allowedActions: result.allowedActions,
          prohibitedActions: result.prohibitedActions,
          readinessSummary: result.readinessSummary,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          formalTradingUnlockChecklist: result.formalTradingUnlockChecklist,
          runtimeHealth: result.runtimeHealth,
          notTradingAdvice: true,
        },
        '07_formal_review_readiness.json': {
          schemaVersion: 'portfolio.backtest.formal_review_readiness.v1',
          generatedAt: generatedAt.toISOString(),
          gradeMode: input.request.gradeMode || 'research',
          readinessSummary: result.readinessSummary,
          formalReviewReadiness: result.formalReviewReadiness,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
          prohibitedActions: result.prohibitedActions,
        },
        '08_data_grade_audit.json': {
          schemaVersion: 'portfolio.backtest.data_grade_audit.v1',
          generatedAt: generatedAt.toISOString(),
          aggregate: result.dataGradeAudit,
          strategies: result.strategies.map((strategy) => ({
            strategyId: strategy.definition.strategyId,
            displayName: strategy.definition.displayName,
            dataGradeAudit: strategy.dataGradeAudit,
          })),
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
        },
        '09_model_effectiveness_audit.json': {
          schemaVersion: 'portfolio.backtest.model_effectiveness_audit.v1',
          generatedAt: generatedAt.toISOString(),
          aggregate: result.modelEffectiveness,
          strategies: result.strategies.map((strategy) => ({
            strategyId: strategy.definition.strategyId,
            displayName: strategy.definition.displayName,
            modelEffectiveness: strategy.modelEffectiveness,
          })),
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
        },
        '10_manual_plan_draft_audit.json': {
          schemaVersion: 'portfolio.backtest.manual_plan_draft_audit.v1',
          generatedAt: generatedAt.toISOString(),
          manualPlanDrafts: result.manualPlanDrafts,
          policy: {
            allowedActions: result.allowedActions,
            prohibitedActions: result.prohibitedActions,
            formalTargetWeightPercent: 0,
          },
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
        },
        '11_formal_trading_unlock_checklist.json': {
          schemaVersion: 'portfolio.backtest.formal_trading_unlock_checklist.v1',
          generatedAt: generatedAt.toISOString(),
          formalTradingUnlockChecklist: result.formalTradingUnlockChecklist,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
        },
        '13_execution_isolation_audit.json': {
          schemaVersion: 'portfolio.backtest.execution_isolation_audit.v1',
          generatedAt: generatedAt.toISOString(),
          executionIsolationAudit: result.executionIsolationAudit,
          paperOrderIntents: result.paperOrderIntents,
          productionAdapterEnabled: false,
          realPositionMutationAllowed: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          notTradingAdvice: true,
        },
        '14_release_gate_audit.json': {
          schemaVersion: 'portfolio.backtest.formal_trading_release_gate_audit.v1',
          generatedAt: generatedAt.toISOString(),
          releaseGateAudit: result.releaseGateAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '15_data_governance_audit.json': {
          schemaVersion: 'portfolio.backtest.release_data_governance_audit.v1',
          generatedAt: generatedAt.toISOString(),
          dataGovernanceAudit: result.dataGovernanceAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '16_benchmark_qualification_audit.json': {
          schemaVersion: 'portfolio.backtest.benchmark_qualification_audit.v1',
          generatedAt: generatedAt.toISOString(),
          benchmarkQualificationAudit: result.benchmarkQualificationAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '17_formal_validation_audit.json': {
          schemaVersion: 'portfolio.backtest.formal_validation_audit.v1',
          generatedAt: generatedAt.toISOString(),
          formalValidationAudit: result.formalValidationAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '18_manual_signoff_audit.json': {
          schemaVersion: 'portfolio.backtest.manual_signoff_audit.v1',
          generatedAt: generatedAt.toISOString(),
          manualSignoffAudit: result.manualSignoffAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '19_long_horizon_data_coverage_audit.json': {
          schemaVersion: 'portfolio.backtest.long_horizon_data_coverage_audit.v1',
          generatedAt: generatedAt.toISOString(),
          longHorizonDataCoverageAudit: result.longHorizonDataCoverageAudit,
          longHorizonRealDataBacktestReady: result.longHorizonDataCoverageAudit?.longHorizonRealDataBacktestReady === true,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '20_multi_period_backtest_result.json': {
          schemaVersion: 'portfolio.backtest.multi_period_backtest_result.v1',
          generatedAt: generatedAt.toISOString(),
          multiPeriodBacktestResult: result.multiPeriodBacktestResult,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '21_dividend_total_return_audit.json': {
          schemaVersion: 'portfolio.backtest.dividend_total_return_audit.v1',
          generatedAt: generatedAt.toISOString(),
          dividendTotalReturnAudit: result.dividendTotalReturnAudit,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '22_classic_portfolio_three_year_study.json': {
          schemaVersion: 'portfolio.backtest.classic_portfolio_three_year_study.v1',
          generatedAt: generatedAt.toISOString(),
          classicPortfolioStudy: result.classicPortfolioStudy,
          formalTradingUnlocked: false,
          autoTradeUnlocked: false,
          orderCreateAllowed: false,
          canCreateOrder: false,
          notTradingAdvice: true,
        },
        '23_fixed_rule_primary_run.json': {
          schemaVersion: 'portfolio.backtest.fixed_rule_primary_run.v1',
          generatedAt: generatedAt.toISOString(),
          requestedPeriod: result.fixedRuleStudy?.requestedPeriod || null,
          actualPeriod: result.fixedRuleStudy?.actualPeriod || null,
          initialCapital: result.fixedRuleStudy?.initialCapital || input.request.initialCapital,
          ruleMode: result.fixedRuleStudy?.ruleMode || null,
          executionAssumptions: result.fixedRuleStudy?.executionAssumptions || null,
          methodology: result.fixedRuleStudy?.methodology || null,
          strategies: (result.fixedRuleStudy?.strategies || []).map((strategy) => ({
            strategyId: strategy.strategyId,
            displayName: strategy.displayName,
            strategyVersion: strategy.strategyVersion,
            components: strategy.components,
            appliedPolicy: strategy.appliedPolicy,
            primaryRun: strategy.primaryRun,
          })),
          notTradingAdvice: true,
        },
        '24_fixed_rule_trade_ledger.json': {
          schemaVersion: 'portfolio.backtest.fixed_rule_trade_ledger.v1',
          generatedAt: generatedAt.toISOString(),
          strategies: (result.fixedRuleStudy?.strategies || []).map((strategy) => ({
            strategyId: strategy.strategyId,
            displayName: strategy.displayName,
            appliedPolicy: strategy.appliedPolicy,
            trades: strategy.primaryRun.trades,
          })),
          notTradingAdvice: true,
        },
        '25_start_date_sensitivity.json': {
          schemaVersion: 'portfolio.backtest.start_date_sensitivity.v1',
          generatedAt: generatedAt.toISOString(),
          config: result.fixedRuleStudy?.sensitivityConfig || null,
          strategies: (result.fixedRuleStudy?.strategies || []).map((strategy) => ({
            strategyId: strategy.strategyId,
            displayName: strategy.displayName,
            appliedPolicy: strategy.appliedPolicy,
            sensitivity: strategy.sensitivity,
          })),
          aggregateSensitivity: result.fixedRuleStudy?.aggregateSensitivity || [],
          methodology: result.fixedRuleStudy?.methodology || null,
          notTradingAdvice: true,
        },
      }
      const operation = await prisma.operation.create({
        data: {
          userId: input.request.userId,
          type: 'portfolio_backtest_run',
          status: 'completed',
          requestedAt: generatedAt,
          startedAt: generatedAt,
          completedAt: generatedAt,
          progressPct: 100,
          progressCurrent: 100,
          progressTotal: 100,
          progressMessage: '组合策略回测已完成',
          createdBy: 'user',
          inputJson: JSON.stringify(input.request),
          resultJson: JSON.stringify({
            schemaVersion: 'portfolio.backtest.operation_result.v1',
            generatedAt: generatedAt.toISOString(),
            status: 'completed',
            runId: result.runId,
            strategyCount: result.strategies.length,
            completedStrategyCount: result.strategies.filter((strategy) => strategy.status === 'completed').length,
            partialStrategyCount: result.strategies.filter((strategy) => strategy.status === 'partial').length,
            insufficientStrategyCount: result.strategies.filter((strategy) => strategy.status === 'insufficient').length,
            allowedActions: result.allowedActions,
            prohibitedActions: result.prohibitedActions,
            readinessSummary: result.readinessSummary,
            runtimeHealth: result.runtimeHealth,
            notTradingAdvice: true,
            artifacts,
          }),
          artifactRefsJson: JSON.stringify(Object.keys(artifacts).map((filename) => `operation_artifact:__OPERATION_ID__:${filename}`)),
        },
      })
      const artifactRefs = Object.keys(artifacts).map((filename) => `operation_artifact:${operation.id}:${filename}`)
      await prisma.operation.update({
        where: { id: operation.id },
        data: { artifactRefsJson: JSON.stringify(artifactRefs) },
      })
      invalidatePortfolioRunCache(input.request.userId)
      return {
        schemaVersion: 'portfolio.strategy_backtest.operation_submission.v1',
        operationId: operation.id,
        status: 'completed',
        result,
        artifactRefs,
        allowedActions: result.allowedActions,
        prohibitedActions: result.prohibitedActions,
        runtimeHealth: result.runtimeHealth,
        notTradingAdvice: true,
      }
    }
    return result
  })

  app.post('/fixed-rule-detail', async (request, reply) => {
    const body = request.body as Record<string, unknown>
    const runtimeHealth = await runtimeHealthService.check({ prisma, lightweight: true })
    if (!runtimeHealth.sqliteHealthy) {
      return reply.status(503).send({
        schemaVersion: 'portfolio.fixed_rule_detail.blocked.v1',
        status: 'blocked',
        blockedReasons: ['sqlite_health_check_failed'],
        notTradingAdvice: true,
      })
    }
    const input = await portfolioBacktestInputBuilder.build({
      ...(body || {}),
      userId: typeof body?.userId === 'string' ? body.userId : 'default',
      ruleMode: 'registry_fixed',
      scenarioAnalysis: {
        ...((body?.scenarioAnalysis as Record<string, unknown>) || {}),
        enabled: false,
      },
      startDateSensitivity: {
        enabled: false,
        sampling: 'weekly_first_trading_day',
        minimumTradingDaysForAnnualization: 20,
      },
    } as any)
    const fixedRuleStudy = await portfolioFixedRuleStudyService.run(input)
    return {
      schemaVersion: 'portfolio.fixed_rule_detail.v1',
      generatedAt: new Date().toISOString(),
      fixedRuleStudy,
      allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
      prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
      notTradingAdvice: true,
    }
  })

  app.get('/runs', async (request) => {
    const query = request.query as { userId?: string; limit?: string }
    const userId = String(query.userId || 'default')
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(query.limit || '20'), 10) || 20))
    return readThroughCache(`runs:${userId}:${limit}`, async () => {
      const operations = await prisma.operation.findMany({
        where: { userId, type: 'portfolio_backtest_run' },
        orderBy: { requestedAt: 'desc' },
        take: limit,
        select: {
          id: true,
          status: true,
          requestedAt: true,
          completedAt: true,
          inputJson: true,
          artifactRefsJson: true,
          resultJson: true,
        },
      })
      const parse = <T,>(value: string, fallback: T): T => {
        try { return JSON.parse(value) as T } catch { return fallback }
      }
      return {
        schemaVersion: 'portfolio.strategy_backtest.run_history.v1',
        generatedAt: new Date().toISOString(),
        cacheTtlMs: READ_CACHE_TTL_MS,
        userId,
        runs: operations.map((operation) => {
          const input = parse<Record<string, any>>(operation.inputJson, {})
          const artifactRefs = parse<string[]>(operation.artifactRefsJson, [])
          const stored = parse<Record<string, any>>(operation.resultJson, {})
          const fixedRuleAvailable = artifactRefs.some((ref) => ref.endsWith(':23_fixed_rule_primary_run.json'))
          return {
            operationId: operation.id,
            status: operation.status,
            requestedAt: operation.requestedAt,
            completedAt: operation.completedAt,
            strategyIds: input.portfolioStrategyIds || [],
            startDate: input.startDate || null,
            endDate: input.endDate || null,
            initialCapital: input.initialCapital || null,
            ruleMode: input.ruleMode || 'request_override',
            fixedRuleAvailable,
            resultAvailable: Boolean(extractPortfolioBacktestResult(stored)),
            artifactRefs,
          }
        }),
        notTradingAdvice: true,
      }
    })
  })

  app.get('/runs/latest-compatible', async (request) => {
    const query = request.query as { userId?: string; strategyIds?: string }
    const userId = String(query.userId || 'default')
    const requestedStrategyIds = Array.from(new Set(String(query.strategyIds || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)))
      .sort()
    if (requestedStrategyIds.length === 0) {
      return {
        schemaVersion: 'portfolio.strategy_backtest.latest_compatible.v1',
        found: false,
        reason: 'strategy_ids_required',
        notTradingAdvice: true,
      }
    }
    return readThroughCache(`latest:${userId}:${requestedStrategyIds.join(',')}`, async () => {
      const candidates = await prisma.operation.findMany({
        where: { userId, type: 'portfolio_backtest_run', status: { in: ['completed', 'succeeded'] } },
        orderBy: { requestedAt: 'desc' },
        take: 50,
        select: {
          id: true,
          status: true,
          requestedAt: true,
          completedAt: true,
          inputJson: true,
          artifactRefsJson: true,
        },
      })
      for (const candidate of candidates) {
        let input: Record<string, any> = {}
        try { input = JSON.parse(candidate.inputJson || '{}') } catch { input = {} }
        const storedStrategyIds = Array.from(new Set((Array.isArray(input.portfolioStrategyIds) ? input.portfolioStrategyIds : []).map(String))).sort()
        if (storedStrategyIds.length !== requestedStrategyIds.length || storedStrategyIds.some((id, index) => id !== requestedStrategyIds[index])) continue
        const operation = await prisma.operation.findUnique({ where: { id: candidate.id }, select: { resultJson: true } })
        let stored: Record<string, any> = {}
        try { stored = JSON.parse(operation?.resultJson || '{}') } catch { stored = {} }
        const result = extractPortfolioBacktestResult(stored)
        if (!result) continue
        return {
          schemaVersion: 'portfolio.strategy_backtest.latest_compatible.v1',
          generatedAt: new Date().toISOString(),
          cacheTtlMs: READ_CACHE_TTL_MS,
          found: true,
          operationId: candidate.id,
          status: candidate.status,
          requestedAt: candidate.requestedAt,
          completedAt: candidate.completedAt,
          strategyIds: storedStrategyIds,
          result,
          artifactRefs: JSON.parse(candidate.artifactRefsJson || '[]'),
          allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
          prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
          notTradingAdvice: true,
        }
      }
      return {
        schemaVersion: 'portfolio.strategy_backtest.latest_compatible.v1',
        generatedAt: new Date().toISOString(),
        cacheTtlMs: READ_CACHE_TTL_MS,
        found: false,
        reason: 'no_compatible_saved_run',
        requestedStrategyIds,
        notTradingAdvice: true,
      }
    })
  })

  app.get('/runs/:operationId', async (request, reply) => {
    const { operationId } = request.params as { operationId: string }
    const query = request.query as { userId?: string }
    const operation = await prisma.operation.findFirst({
      where: {
        id: operationId,
        type: 'portfolio_backtest_run',
        ...(query.userId ? { userId: String(query.userId) } : {}),
      },
    })
    if (!operation) return reply.status(404).send({ error: 'portfolio_backtest_run_not_found' })
    let parsed: Record<string, any> = {}
    try { parsed = JSON.parse(operation.resultJson) } catch { parsed = {} }
    const result = extractPortfolioBacktestResult(parsed)
    return {
      schemaVersion: 'portfolio.strategy_backtest.saved_run.v1',
      operationId: operation.id,
      status: operation.status,
      requestedAt: operation.requestedAt,
      completedAt: operation.completedAt,
      result,
      resultAvailable: Boolean(result),
      artifactRefs: JSON.parse(operation.artifactRefsJson || '[]'),
      notTradingAdvice: true,
    }
  })

  app.get('/reviews/:runId', async (request) => {
    const { runId } = request.params as { runId: string }
    return portfolioBacktestReviewService.getReview(runId)
  })

  app.post('/reviews/:runId', async (request, reply) => {
    const { runId } = request.params as { runId: string }
    const body = request.body as {
      reviewerId?: string
      role?: 'data' | 'model' | 'risk' | 'compliance' | 'final_release'
      decision?: string
      notes?: string
      blockedReasons?: string[]
      humanReviewChecklist?: string[]
    }
    if (!body?.reviewerId) {
      return reply.status(400).send({ error: 'reviewerId is required' })
    }
    if (!['approve_for_manual_review', 'request_changes', 'reject'].includes(String(body.decision))) {
      return reply.status(400).send({ error: 'decision must be approve_for_manual_review, request_changes, or reject' })
    }
    return portfolioBacktestReviewService.saveReview({
      runId,
      reviewerId: body.reviewerId,
      role: body.role,
      decision: body.decision as any,
      notes: body.notes,
      blockedReasons: body.blockedReasons,
      humanReviewChecklist: body.humanReviewChecklist,
    })
  })
}
