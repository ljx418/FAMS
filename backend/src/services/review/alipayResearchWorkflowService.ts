import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { prisma } from '../../db/prisma.js'
import { ensureUser } from '../../utils/user.js'
import { ALIPAY_ALLOCATION_STRATEGY } from '../allocation/alipayAllocationStrategy.js'
import { isAlipayPosition } from '../allocation/allocationPolicyService.js'
import { portfolioAllocationPlanService } from '../allocation/portfolioAllocationPlanService.js'
import {
  portfolioDecisionSnapshotService,
  type PortfolioDecisionBucket,
} from '../allocation/portfolioDecisionSnapshotService.js'
import { portfolioStrategyAdviceService } from '../allocation/portfolioStrategyAdviceService.js'
import { holdingsHistoryPreheatService, type HistoryPreheatItem } from '../market-data/holdingsHistoryPreheatService.js'
import { isHistoryDecisionUsable } from '../market-data/completedSessionFreshness.js'
import {
  alipayPortfolioComparisonService,
  type AlipayPortfolioComparisonStudy,
  type AlipayPortfolioWindowComparison,
} from '../portfolio-backtest/alipayPortfolioComparisonService.js'

export const ALIPAY_RESEARCH_WORKFLOW_KEY = 'alipay_complete_research'
export const ALIPAY_RESEARCH_PROFILE_VERSION = '1.6.0'
export const ALIPAY_COMPARISON_OPERATION_TYPE = 'alipay_portfolio_comparison_run'

const WORKFLOW_CONTRACT = {
  schemaVersion: 'fams.analysis-workflow-contract.v1',
  workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY,
  profileVersion: ALIPAY_RESEARCH_PROFILE_VERSION,
  title: '支付宝完整分析＋持仓组合对比',
  actualAllocationContract: {
    id: ALIPAY_ALLOCATION_STRATEGY.id,
    role: 'manual_plan_draft',
    weights: ALIPAY_ALLOCATION_STRATEGY.weights,
    effectiveFrom: ALIPAY_ALLOCATION_STRATEGY.effectiveFrom,
    effectiveUntil: ALIPAY_ALLOCATION_STRATEGY.effectiveUntil,
  },
  researchComparisonContract: {
    id: 'alipay_research_10_30_30_30_v2',
    role: 'research_comparison_only',
    weights: ALIPAY_ALLOCATION_STRATEGY.weights,
    driftThresholdPercentagePoints: 3,
  },
  steps: [
    'snapshot_preflight',
    'market_ma_rrg_refresh',
    'position_and_history_constraints',
    'actual_allocation_draft',
    'portfolio_comparison',
    'long_horizon_evidence_compatibility',
    'strategy_version_sync',
    'trade_advice',
    'disaster_risk_gate',
    'price_aware_execution_gate',
    'allocation_plan_version',
    'immutable_decision_snapshot',
    'execution_fact_reconciliation_gate',
    'strict_llm_synthesis',
    'persist_and_present',
  ],
  executionBoundary: {
    allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
    prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
    createsExternalOrder: false,
  },
} as const

type StoredPayload = {
  encoding: 'gzip+base64'
  sha256: string
  uncompressedBytes: number
  compressedBytes: number
  data: string
}

type SnapshotAuthorization = {
  status?: 'active' | 'revoked'
  captureId?: string
  authorizedAt?: string
  expiresAt?: string
  revokedAt?: string
  reason?: string
}

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  try { return value ? JSON.parse(value) as T : fallback } catch { return fallback }
}

const HISTORY_ONLY_RUN_SCHEMA = 'portfolio.alipay_comparison.saved_run.v4'
const ADVICE_BLOCKER = 'alipay_history_preheat_incomplete'
const HISTORICAL_INPUT_INSUFFICIENT = 'alipay_comparison_historical_input_insufficient'
const HISTORY_ONLY_SCOPE_CHANGED = 'alipay_holdings_changed_before_history_save'
const HISTORY_ONLY_SAVE_CONFLICT = 'alipay_history_only_operation_compare_and_swap_conflict'

const ADVICE_BLOCKING_REASONS = new Set([
  'calendar_unverified', 'stale', 'source_not_yet_published', 'source_failed',
  'future_observation', 'future_daily_bar_evidence', 'intraday_daily_bar', 'daily_bar_completion_unverified',
])

// Preheat can report caught exceptions in errorCode. Only recognized source/availability
// failures qualify here. Scope, identity, authorization, and unknown failures stop the run.
const HISTORY_SOURCE_FAILURES = new Set([
  'source_failed', 'asset_type_unsupported', 'asset_market_unsupported',
  'stock_history_provider_empty', 'stock_history_adjustment_unverified', 'stock_history_gap_exceeds_bounded_fetch',
  'provider_rows_missing', 'provider_total_count_invalid', 'provider_total_count_changed',
  'provider_page_limit_exceeded', 'provider_page_index_mismatch', 'provider_page_incomplete',
  'provider_page_duplicate_date', 'provider_date_out_of_bounds', 'provider_page_overlap_or_gap',
  'provider_invalid_nav', 'provider_duplicate_date_conflict', 'curl request failed',
])

function adviceBlocker(item: HistoryPreheatItem) {
  if (item.errorCode && !HISTORY_SOURCE_FAILURES.has(item.errorCode)
    && !/^curl: \((?:5|6|7|18|28|35|52|55|56)\)/.test(item.errorCode)) {
    if (item.errorCode === 'holding_scope_changed_before_write' || item.errorCode === 'holding_scope_changed_inside_transaction') {
      throw new Error('alipay_holdings_changed_during_history_preheat')
    }
    throw new Error('alipay_history_preheat_input_unverified')
  }
  if (isHistoryDecisionUsable(item)) return []
  if (!ADVICE_BLOCKING_REASONS.has(item.freshnessStatus)) throw new Error('alipay_history_preheat_input_unverified')
  return [{
    assetId: item.assetId,
    symbol: item.symbol,
    name: item.name,
    freshnessStatus: item.freshnessStatus,
    reason: item.blockingReason && ADVICE_BLOCKING_REASONS.has(item.blockingReason)
      ? item.blockingReason : item.freshnessStatus,
    requiredSessionDate: item.requiredSessionDate,
    observedSessionDate: item.observedSessionDate,
  }]
}

export type CurrentAdviceReadiness = {
  status: 'blocked'
  currentAdviceReady: false
  code: typeof ADVICE_BLOCKER
  historicalThrough: string
  preheatObservedAt: string
  blockers: ReturnType<typeof adviceBlocker>
}

function readComparisonResult(resultJson: string | null | undefined) {
  const result = parseJson<any>(resultJson, {})
  return {
    result,
    currentAdviceReadiness: result?.schemaVersion === HISTORY_ONLY_RUN_SCHEMA
      ? (result.currentAdviceReadiness as CurrentAdviceReadiness | undefined) ?? null : null,
  }
}

const DECISION_BUCKETS: PortfolioDecisionBucket[] = ['cash', 'gold', 'bond', 'equity']

function buildDecisionSnapshotInput(input: {
  userId: string
  operationId: string
  createdBy: string
  advice: any
  savedPlan: any
  exposureSnapshot: {
    id: string
    inputHash: string
    policyHash: string
    asOf: Date
    effectiveExposureJson: string
    fundExposureInputsJson: string
    blockerCodesJson: string
  }
}) {
  const effective = parseJson<Record<PortfolioDecisionBucket, {
    ratioPct?: number
    lowerPct?: number
    upperPct?: number
  }>>(input.exposureSnapshot.effectiveExposureJson, {} as any)
  const fundInputs = parseJson<Array<{ sourceRef?: string; snapshotId?: string }>>(input.exposureSnapshot.fundExposureInputsJson, [])
  const exposureAsOf = input.exposureSnapshot.asOf.toISOString().slice(0, 10)
  const sharedRefs = [
    `portfolio-exposure:${input.exposureSnapshot.id}`,
    ...fundInputs.flatMap((item) => [item.sourceRef, item.snapshotId]).filter((item): item is string => Boolean(item)),
  ]
  const exposureUncertainty = Object.fromEntries(DECISION_BUCKETS.map((bucket) => {
    const row = effective[bucket] || {}
    const basePct = Number(row.ratioPct || 0)
    const lowerPct = Number.isFinite(Number(row.lowerPct)) ? Number(row.lowerPct) : basePct
    const upperPct = Number.isFinite(Number(row.upperPct)) ? Number(row.upperPct) : basePct
    const estimated = Math.abs(lowerPct - basePct) > 0.000001 || Math.abs(upperPct - basePct) > 0.000001
    return [bucket, {
      lowerPct,
      basePct,
      upperPct,
      method: estimated ? 'portfolio_exposure_lookthrough_uncertainty_interval' : 'direct_or_point_exposure',
      evidenceType: estimated ? 'estimated_mapping' as const : 'direct_position' as const,
      asOfDate: exposureAsOf,
      sourceRefs: sharedRefs,
    }]
  })) as any
  const buyLegs = (input.advice.tradeAdvice || []).filter((leg: any) => leg.action === 'buy')
  const reviewedLegs = buyLegs.filter((leg: any) => leg.proposedTradeStressGate?.approvalInputHash)
  const snapshotBlockers = parseJson<string[]>(input.exposureSnapshot.blockerCodesJson, [])
  const mappingQualifiedBuckets = DECISION_BUCKETS.filter((bucket) => exposureUncertainty[bucket].evidenceType !== 'missing')
  return {
    userId: input.userId,
    asOfDate: input.advice.asOfDate,
    sourceOperationId: input.operationId,
    exposureSnapshot: { id: input.exposureSnapshot.id, inputHash: input.exposureSnapshot.inputHash },
    currentStrategyVersion: {
      id: input.advice.currentStrategyVersion.id,
      configHash: input.advice.currentStrategyVersion.configHash,
    },
    targetStrategyVersion: {
      id: input.advice.targetStrategyVersion.id,
      configHash: input.advice.targetStrategyVersion.configHash,
    },
    activePlan: { planHash: input.savedPlan.planHash, version: input.savedPlan.version },
    decisionKernelHash: input.advice.decisionKernel.decisionKernelHash,
    decisionPayload: {
      schemaVersion: 'portfolio.decision-payload.v1',
      implementationTarget: input.advice.implementationTarget,
      terminalTargetWeights: input.advice.terminalTargetWeights,
      bucketDecisions: input.advice.decisionKernel.bucketDecisions,
      tradeAdvice: input.advice.tradeAdvice,
      disasterRiskAssessment: input.advice.disasterRiskAssessment,
      priceAwareExecutionPolicy: input.advice.priceAwareExecutionPolicy,
      executionBoundary: input.advice.executionBoundary,
    },
    exposureUncertainty,
    riskEvidence: {
      actualAccountNav: {
        status: 'proxy_only' as const,
        asOfDate: input.advice.asOfDate,
        cashflowAdjusted: false,
        sourceRef: `operation:${input.operationId}:historical_proxy_replay`,
        currentValue: input.advice.account?.accountTotal || null,
        highWatermarkValue: null,
        drawdownPct: null,
      },
      mappingQualification: {
        status: mappingQualifiedBuckets.length === DECISION_BUCKETS.length ? 'partial' as const : 'unqualified' as const,
        qualifiedBuckets: mappingQualifiedBuckets,
        sourceHash: input.exposureSnapshot.policyHash || input.exposureSnapshot.inputHash,
      },
      perLegStress: {
        status: reviewedLegs.length === buyLegs.length ? 'complete' as const : 'partial' as const,
        requiredLegIds: buyLegs.map((leg: any) => String(leg.id)),
        reviewedLegIds: reviewedLegs.map((leg: any) => String(leg.id)),
        approvalInputHash: input.advice.priceAwareExecutionPolicy?.proposedTradeStressReview?.approvalInputHash || null,
      },
    },
    evidenceRefs: [
      `operation:${input.operationId}`,
      `allocation-plan:${input.savedPlan.planHash}`,
      `exposure-snapshot:${input.exposureSnapshot.id}`,
      `strategy-version:${input.advice.currentStrategyVersion.id}`,
      `strategy-version:${input.advice.targetStrategyVersion.id}`,
    ],
    blockerCodes: snapshotBlockers,
    createdBy: input.createdBy,
  }
}

const contractHash = () => createHash('sha256').update(JSON.stringify(WORKFLOW_CONTRACT)).digest('hex')

function encodeStudy(study: AlipayPortfolioComparisonStudy): StoredPayload {
  const plain = Buffer.from(JSON.stringify(study), 'utf8')
  const compressed = gzipSync(plain, { level: 9 })
  return {
    encoding: 'gzip+base64',
    sha256: createHash('sha256').update(plain).digest('hex'),
    uncompressedBytes: plain.byteLength,
    compressedBytes: compressed.byteLength,
    data: compressed.toString('base64'),
  }
}

function decodeStudy(payload: StoredPayload): AlipayPortfolioComparisonStudy {
  if (payload?.encoding !== 'gzip+base64' || !payload.data || !payload.sha256) throw new Error('comparison_payload_missing')
  const plain = gunzipSync(Buffer.from(payload.data, 'base64'))
  const actualHash = createHash('sha256').update(plain).digest('hex')
  if (actualHash !== payload.sha256) throw new Error('comparison_payload_checksum_mismatch')
  return JSON.parse(plain.toString('utf8')) as AlipayPortfolioComparisonStudy
}

function studySummary(study: AlipayPortfolioComparisonStudy) {
  const main = study.strategies.find((item) => item.strategyId === 'approved_10_30_30_30_drift3')
  return {
    schemaVersion: 'portfolio.alipay_comparison.saved_summary.v1',
    calculationMode: study.calculationMode,
    rebalanceDecisionBasis: study.rebalanceDecisionBasis,
    lookthroughStatus: study.lookthroughStatus,
    status: study.status,
    generatedAt: study.generatedAt,
    sourceHash: study.sourceSnapshot.sourceHash,
    period: study.period,
    snapshot: {
      capturedAt: study.snapshot.capturedAt,
      initialCapital: study.snapshot.initialCapital,
      positionCount: study.snapshot.positionCount,
    },
    strategyCount: study.strategies.length,
    completedStrategyCount: study.strategies.filter((item) => item.status === 'completed').length,
    mainMetrics: main?.metrics || null,
    headline: study.conclusion.headline,
    confidence: study.conclusion.confidence,
    dataStatus: study.dataAudit.status,
    allowedActions: study.allowedActions,
    prohibitedActions: study.prohibitedActions,
    notTradingAdvice: true,
  }
}

class AlipayResearchWorkflowService {
  getContract() {
    return { contract: WORKFLOW_CONTRACT, contractHash: contractHash() }
  }

  async ensureProfile(userId = 'default') {
    await ensureUser(prisma, userId)
    const expectedHash = contractHash()
    const previousProfile = await prisma.analysisWorkflowProfile.findFirst({
      where: { userId, workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY, isActive: true },
      orderBy: { updatedAt: 'desc' },
    })
    const profile = await prisma.analysisWorkflowProfile.upsert({
      where: {
        userId_workflowKey_profileVersion: {
          userId,
          workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY,
          profileVersion: ALIPAY_RESEARCH_PROFILE_VERSION,
        },
      },
      create: {
        userId,
        workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY,
        profileVersion: ALIPAY_RESEARCH_PROFILE_VERSION,
        contractHash: expectedHash,
        contractJson: JSON.stringify(WORKFLOW_CONTRACT),
        isActive: true,
        schedulerEnabled: previousProfile?.schedulerEnabled ?? false,
        timezone: previousProfile?.timezone || 'Asia/Shanghai',
        scheduleSlotsJson: previousProfile?.scheduleSlotsJson || JSON.stringify(['09:40', '14:40']),
        snapshotAuthorizationJson: previousProfile?.snapshotAuthorizationJson || '{}',
        lastRunAt: previousProfile?.lastRunAt || null,
      },
      update: { isActive: true },
    })
    if (profile.contractHash !== expectedHash || profile.contractJson !== JSON.stringify(WORKFLOW_CONTRACT)) {
      throw new Error('analysis_workflow_contract_version_collision')
    }
    await prisma.analysisWorkflowProfile.updateMany({
      where: { userId, workflowKey: ALIPAY_RESEARCH_WORKFLOW_KEY, id: { not: profile.id }, isActive: true },
      data: { isActive: false },
    })
    return profile
  }

  async getConfig(userId = 'default') {
    const profile = await this.ensureProfile(userId)
    const authorization = parseJson<SnapshotAuthorization>(profile.snapshotAuthorizationJson, {})
    const authorizationStatus = await this.checkSnapshotAuthorization(userId, new Date(), profile)
    return {
      schemaVersion: 'fams.alipay-research-workflow-config.v1',
      workflowKey: profile.workflowKey,
      profileVersion: profile.profileVersion,
      contractHash: profile.contractHash,
      contract: WORKFLOW_CONTRACT,
      scheduler: {
        enabled: profile.schedulerEnabled,
        timezone: profile.timezone,
        slots: parseJson<string[]>(profile.scheduleSlotsJson, ['09:40', '14:40']),
        catchUpMinutes: 15,
      },
      snapshotAuthorization: { ...authorization, ...authorizationStatus },
      lastRunAt: profile.lastRunAt?.toISOString() || null,
      executionBoundary: WORKFLOW_CONTRACT.executionBoundary,
    }
  }

  async updateConfig(input: { userId?: string; schedulerEnabled?: boolean; slots?: string[] }) {
    const userId = input.userId || 'default'
    const profile = await this.ensureProfile(userId)
    const slots = input.slots ?? parseJson<string[]>(profile.scheduleSlotsJson, ['09:40', '14:40'])
    const normalizedSlots = [...new Set(slots.map(String))].sort()
    if (normalizedSlots.length < 1 || normalizedSlots.length > 2 || normalizedSlots.some((slot) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot))) {
      throw new Error('analysis_workflow_schedule_slots_invalid')
    }
    await prisma.analysisWorkflowProfile.update({
      where: { id: profile.id },
      data: {
        schedulerEnabled: input.schedulerEnabled ?? profile.schedulerEnabled,
        scheduleSlotsJson: JSON.stringify(normalizedSlots),
      },
    })
    return this.getConfig(userId)
  }

  async authorizeSnapshot(input: { userId?: string; captureId?: string }) {
    const userId = input.userId || 'default'
    const profile = await this.ensureProfile(userId)
    const capture = await prisma.screenshotCapture.findFirst({
      where: { userId, documentType: 'fund_portfolio', status: { in: ['confirmed', 'partially_confirmed'] } },
      orderBy: [{ confirmedAt: 'desc' }, { createdAt: 'desc' }],
    })
    if (!capture) throw new Error('confirmed_alipay_portfolio_capture_required')
    if (input.captureId && input.captureId !== capture.id) throw new Error('snapshot_authorization_capture_is_not_latest')
    const authorizedAt = new Date()
    const expiresAt = new Date(authorizedAt.getTime() + 7 * 24 * 60 * 60 * 1000)
    const authorization: SnapshotAuthorization = {
      status: 'active',
      captureId: capture.id,
      authorizedAt: authorizedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    }
    await prisma.analysisWorkflowProfile.update({
      where: { id: profile.id },
      data: { snapshotAuthorizationJson: JSON.stringify(authorization) },
    })
    return this.getConfig(userId)
  }

  async revokeSnapshot(input: { userId?: string; reason?: string }) {
    const userId = input.userId || 'default'
    const profile = await this.ensureProfile(userId)
    const previous = parseJson<SnapshotAuthorization>(profile.snapshotAuthorizationJson, {})
    await prisma.analysisWorkflowProfile.update({
      where: { id: profile.id },
      data: {
        snapshotAuthorizationJson: JSON.stringify({
          ...previous,
          status: 'revoked',
          revokedAt: new Date().toISOString(),
          reason: String(input.reason || 'portfolio_changed').slice(0, 120),
        } satisfies SnapshotAuthorization),
      },
    })
    return this.getConfig(userId)
  }

  async checkSnapshotAuthorization(userId: string, now = new Date(), providedProfile?: Awaited<ReturnType<AlipayResearchWorkflowService['ensureProfile']>>) {
    const profile = providedProfile || await this.ensureProfile(userId)
    const authorization = parseJson<SnapshotAuthorization>(profile.snapshotAuthorizationJson, {})
    const latest = await prisma.screenshotCapture.findFirst({
      where: { userId, documentType: 'fund_portfolio', status: { in: ['confirmed', 'partially_confirmed'] } },
      orderBy: [{ confirmedAt: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    })
    const blockers: string[] = []
    if (authorization.status !== 'active') {
      blockers.push('snapshot_reuse_not_authorized')
    } else {
      if (!authorization.expiresAt || Date.parse(authorization.expiresAt) <= now.getTime()) blockers.push('snapshot_reuse_authorization_expired')
      if (!latest || authorization.captureId !== latest.id) blockers.push('snapshot_reuse_capture_changed')
    }
    return {
      valid: blockers.length === 0,
      blockers: [...new Set(blockers)],
      latestCaptureId: latest?.id || null,
    }
  }

  async runComparison(input: {
    userId?: string
    createdBy?: 'user' | 'scheduler' | 'system' | 'agent'
    idempotencyKey?: string
    parentOperationId?: string
  } = {}) {
    const userId = input.userId || 'default'
    if (input.parentOperationId && !await prisma.operation.findFirst({
      where: { id: input.parentOperationId, userId }, select: { id: true },
    })) throw new Error('comparison_parent_operation_user_mismatch')
    const profile = await this.ensureProfile(userId)
    const reuseOperation = (existing: NonNullable<Awaited<ReturnType<typeof prisma.operation.findUnique>>>) => {
      if (existing.userId !== userId) throw new Error('comparison_idempotency_key_user_conflict')
      const { result, currentAdviceReadiness } = readComparisonResult(existing.resultJson)
      return { operation: existing, summary: result?.summary || null, currentAdviceReadiness, reused: true }
    }
    if (input.idempotencyKey) {
      const existing = await prisma.operation.findUnique({
        where: { type_idempotencyKey: { type: ALIPAY_COMPARISON_OPERATION_TYPE, idempotencyKey: input.idempotencyKey } },
      })
      if (existing) return reuseOperation(existing)
    }
    const createOperation = () => prisma.operation.create({
        data: {
          userId,
          parentOperationId: input.parentOperationId || null,
          type: ALIPAY_COMPARISON_OPERATION_TYPE,
          status: 'queued',
          createdBy: input.createdBy || 'user',
          idempotencyKey: input.idempotencyKey || null,
          inputJson: JSON.stringify({
            schemaVersion: 'portfolio.alipay_comparison.saved_request.v1',
            workflowKey: profile.workflowKey,
            profileVersion: profile.profileVersion,
            contractHash: profile.contractHash,
            requestedAt: new Date().toISOString(),
          }),
          progressPct: 0,
          progressMessage: '等待读取持仓与行情快照',
          tasks: {
            create: [
              { name: '读取持仓和行情', taskType: 'snapshot', status: 'queued', idempotencyKey: 'snapshot' },
              { name: '运行十组组合比较', taskType: 'backtest', status: 'queued', idempotencyKey: 'backtest' },
              { name: '同步策略版本并生成交易建议', taskType: 'advice', status: 'queued', idempotencyKey: 'advice' },
              { name: '压缩并保存研究证据', taskType: 'persist', status: 'queued', idempotencyKey: 'persist' },
            ],
          },
        },
        include: { tasks: true },
      })
    let operation: Awaited<ReturnType<typeof createOperation>>
    try {
      operation = await createOperation()
    } catch (error) {
      if (input.idempotencyKey) {
        const raced = await prisma.operation.findUnique({
          where: { type_idempotencyKey: { type: ALIPAY_COMPARISON_OPERATION_TYPE, idempotencyKey: input.idempotencyKey } },
        })
        if (raced) return reuseOperation(raced)
      }
      throw error
    }
    const taskByType = new Map(operation.tasks.map((task) => [task.taskType, task]))
    const startTask = async (type: string) => {
      const task = taskByType.get(type)
      if (task) await prisma.operationTask.update({ where: { id: task.id }, data: { status: 'running', startedAt: new Date() } })
    }
    const completeTask = async (type: string, metrics: Record<string, unknown> = {}) => {
      const task = taskByType.get(type)
      if (task) await prisma.operationTask.update({ where: { id: task.id }, data: { status: 'completed', completedAt: new Date(), successCount: 1, metricsJson: JSON.stringify(metrics) } })
    }
    let historyOnly = false
    try {
      const startedAt = new Date()
      await prisma.operation.update({ where: { id: operation.id }, data: { status: 'running', startedAt, progressPct: 5, progressMessage: '正在读取持仓与行情快照' } })
      const captureScope = async (db: Pick<typeof prisma, 'position'> = prisma) => {
        const holdings = await db.position.findMany({
          where: { userId, status: 'open' }, include: { asset: true }, orderBy: { id: 'asc' },
        })
        return holdings.filter((position) => position.userId === userId && isAlipayPosition(position))
      }
      const scopeVersion = (scope: Awaited<ReturnType<typeof captureScope>>) => JSON.stringify(
        scope.map(({ id, assetId, updatedAt, tags, labels }) => ({ id, assetId, updatedAt, tags, labels })),
      )
      const historyScopeIdentity = (scope: Awaited<ReturnType<typeof captureScope>>) => JSON.stringify(
        scope.map(({ id, assetId, updatedAt, tags, labels, quantity, marketValue, currentPrice, asset }) => ({
          id, assetId, updatedAt, tags, labels, quantity, marketValue, currentPrice,
          symbol: asset.symbol, name: asset.name, type: asset.type, exchange: asset.exchange,
          fallbackPrice: marketValue == null && !currentPrice ? asset.lastPrice : null,
        })),
      )
      const beforeScope = await captureScope()
      if (beforeScope.length === 0) throw new Error('alipay_history_preheat_scope_empty')
      const historyPreheat = await holdingsHistoryPreheatService.run({ userId, scope: 'alipay' })
      const afterPreheatScope = await captureScope()
      if (scopeVersion(afterPreheatScope) !== scopeVersion(beforeScope)) throw new Error('alipay_holdings_changed_during_history_preheat')
      if (historyPreheat.items.length === 0) throw new Error('alipay_history_preheat_scope_empty')
      const blockers = historyPreheat.items.flatMap(adviceBlocker)
      historyOnly = blockers.length > 0
      if (historyOnly) {
        const expectedAssets = new Map(beforeScope.filter((position) => position.asset.type !== 'cash')
          .map(({ assetId, asset }) => [assetId, asset]))
        const distinctAssets = new Set(historyPreheat.items.map((item) => item.assetId))
        if (historyPreheat.userId !== userId || historyPreheat.scope !== 'alipay'
          || distinctAssets.size !== historyPreheat.items.length || expectedAssets.size !== distinctAssets.size
          || historyPreheat.items.some((item) => {
            const asset = expectedAssets.get(item.assetId)
            return !asset || asset.symbol !== item.symbol || asset.name !== item.name
          })) throw new Error('alipay_history_preheat_scope_invalid')
        if (historyScopeIdentity(afterPreheatScope) !== historyScopeIdentity(beforeScope)) {
          throw new Error('alipay_holdings_changed_during_history_preheat')
        }
      } else {
        await prisma.operation.update({ where: { id: operation.id }, data: { resultJson: JSON.stringify({ historyPreheat }) } })
      }
      await startTask('snapshot')
      const study = await alipayPortfolioComparisonService.run(userId, {
        targetBucketWeights: { ...ALIPAY_ALLOCATION_STRATEGY.weights },
        targetStrategyId: 'approved_10_30_30_30_drift3',
        targetDisplayName: '目标10/30/30/30组合',
      })
      await completeTask('snapshot', { sourceHash: study.sourceSnapshot.sourceHash, tradingDays: study.period.tradingDays })
      await startTask('backtest')
      const historicalThrough = study.period.endDate
      if (historyOnly) {
        if (study.userId !== userId || study.accountId !== 'alipay' || study.snapshot.positionCount !== beforeScope.length) {
          throw new Error(HISTORY_ONLY_SCOPE_CHANGED)
        }
        if (study.status !== 'completed' || study.dataAudit.status !== 'passed' || !historicalThrough) {
          throw new Error(HISTORICAL_INPUT_INSUFFICIENT)
        }
      }
      await prisma.operation.update({ where: { id: operation.id }, data: { progressPct: 65, progressMessage: '十组组合比较已完成，正在校验结果' } })
      await completeTask('backtest', { strategyCount: study.strategies.length, status: study.status })
      if (historyOnly && historicalThrough) {
        const currentAdviceReadiness: CurrentAdviceReadiness = {
          status: 'blocked',
          currentAdviceReady: false,
          code: ADVICE_BLOCKER,
          historicalThrough,
          preheatObservedAt: historyPreheat.generatedAt,
          blockers,
        }
        const summary = { ...studySummary(study), currentAdviceReadiness }
        const payload = encodeStudy(study)
        const artifacts = {
          '01_workflow_contract.json': { ...WORKFLOW_CONTRACT, contractHash: profile.contractHash },
          '02_run_summary.json': summary,
          '03_compressed_study.json': payload,
        }
        const completedAt = new Date()
        await startTask('persist')
        await prisma.$transaction(async (transaction) => {
          const user = await transaction.user.findUnique({ where: { id: userId }, select: { id: true } })
          if (user?.id !== userId || historyScopeIdentity(await captureScope(transaction)) !== historyScopeIdentity(beforeScope)) {
            throw new Error(HISTORY_ONLY_SCOPE_CHANGED)
          }
          const saved = await transaction.operation.updateMany({
            where: { id: operation.id, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE, status: 'running', cancelRequested: false },
            data: {
              status: 'partial', completedAt, progressPct: 100,
              progressCurrent: study.strategies.filter((item) => item.status === 'completed').length,
              progressTotal: study.strategies.length,
              progressMessage: '历史组合比较已保存，当前建议因行情就绪不足未执行',
              resultJson: JSON.stringify({
                schemaVersion: HISTORY_ONLY_RUN_SCHEMA,
                summary,
                payload,
                currentAdviceReadiness,
                tradeAdvice: null,
                artifacts,
                executionBoundary: { ...WORKFLOW_CONTRACT.executionBoundary, allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE'] },
              }),
              artifactRefsJson: JSON.stringify(Object.keys(artifacts).map((name) => `operation_artifact:${operation.id}:${name}`)),
            },
          })
          if (saved.count !== 1) throw new Error(HISTORY_ONLY_SAVE_CONFLICT)
          await transaction.analysisWorkflowProfile.update({ where: { id: profile.id, userId }, data: { lastRunAt: completedAt } })
          await transaction.operationTask.update({
            where: { id: taskByType.get('advice')!.id },
            data: { status: 'partial', completedAt, successCount: 0, metricsJson: JSON.stringify(currentAdviceReadiness) },
          })
          await transaction.operationTask.update({
            where: { id: taskByType.get('persist')!.id },
            data: { status: 'completed', completedAt, successCount: 1,
              metricsJson: JSON.stringify({ compressedBytes: payload.compressedBytes, sha256: payload.sha256 }) },
          })
        })
        const savedOperation = await prisma.operation.findUnique({ where: { id: operation.id, userId } })
        if (!savedOperation) throw new Error('alipay_portfolio_comparison_run_not_found_after_save')
        return { operation: savedOperation, summary, currentAdviceReadiness, reused: false }
      }
      await startTask('advice')
      await prisma.operation.update({ where: { id: operation.id }, data: { progressPct: 78, progressMessage: '正在同步当前/目标策略版本并生成分阶段交易建议' } })
      const rawTradeAdvice = await portfolioStrategyAdviceService.build(userId)
      const expectedActivePlanHash = await portfolioAllocationPlanService.getActivePlanHash(userId)
      await portfolioAllocationPlanService.ensureStorage()
      await portfolioDecisionSnapshotService.ensureStorage()
      await startTask('persist')
      const payload = encodeStudy(study)
      const summary = studySummary(study)
      const completedAt = new Date()
      let tradeAdvice: any = null
      await prisma.$transaction(async (transaction) => {
        await holdingsHistoryPreheatService.revalidateDecision({ userId, scope: 'alipay', items: historyPreheat.items,
          db: transaction as any })
        const latestSnapshot = await transaction.portfolioExposureSnapshot.findFirst({
          where: { userId, calculationMode: 'economic_exposure_lookthrough' },
          orderBy: [{ asOf: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            inputHash: true,
            policyHash: true,
            asOf: true,
            effectiveExposureJson: true,
            fundExposureInputsJson: true,
            blockerCodesJson: true,
          },
        })
        if (!latestSnapshot
          || latestSnapshot.id !== rawTradeAdvice.researchEvidence.adviceSnapshotId
          || latestSnapshot.inputHash !== rawTradeAdvice.researchEvidence.adviceSnapshotInputHash) {
          throw new Error('portfolio_allocation_plan_snapshot_compare_and_swap_conflict')
        }
        const strategyVersions = await transaction.managedStrategyConfigVersion.findMany({
          where: { id: { in: [rawTradeAdvice.currentStrategyVersion.id, rawTradeAdvice.targetStrategyVersion.id] } },
          select: { id: true, configHash: true, status: true },
        })
        const currentVersion = strategyVersions.find((item) => item.id === rawTradeAdvice.currentStrategyVersion.id)
        const targetVersion = strategyVersions.find((item) => item.id === rawTradeAdvice.targetStrategyVersion.id)
        if (!currentVersion || currentVersion.configHash !== rawTradeAdvice.currentStrategyVersion.configHash
          || !targetVersion || targetVersion.configHash !== rawTradeAdvice.targetStrategyVersion.configHash
          || targetVersion.status !== 'active') {
          throw new Error('portfolio_allocation_plan_strategy_compare_and_swap_conflict')
        }
        const savedPlan = await portfolioAllocationPlanService.saveActiveUsing(transaction as any, {
          userId,
          plan: rawTradeAdvice,
          sourceOperationId: operation.id,
          createdBy: input.createdBy || 'user',
          expectedActivePlanHash,
        })
        const decisionSnapshot = await portfolioDecisionSnapshotService.createUsing(transaction as any, buildDecisionSnapshotInput({
          userId,
          operationId: operation.id,
          createdBy: input.createdBy || 'user',
          advice: rawTradeAdvice,
          savedPlan,
          exposureSnapshot: latestSnapshot,
        }))
        tradeAdvice = {
          ...rawTradeAdvice,
          savedPlan: {
            id: savedPlan.id,
            planKey: savedPlan.planKey,
            version: savedPlan.version,
            status: savedPlan.status,
            planHash: savedPlan.planHash,
            reused: savedPlan.reused,
          },
          decisionSnapshot: {
            id: decisionSnapshot.id,
            decisionHash: decisionSnapshot.decisionHash,
            evidenceHash: decisionSnapshot.evidenceHash,
            readinessStatus: decisionSnapshot.readinessStatus,
            blockerCodes: decisionSnapshot.blockerCodes,
            integrity: decisionSnapshot.integrity,
            reused: decisionSnapshot.reused,
          },
        }
        const artifacts = {
          '01_workflow_contract.json': { ...WORKFLOW_CONTRACT, contractHash: profile.contractHash },
          '02_run_summary.json': summary,
          '03_compressed_study.json': payload,
          '04_trade_advice.json': tradeAdvice,
          '05_allocation_plan_version.json': tradeAdvice.savedPlan,
          '06_decision_snapshot.json': tradeAdvice.decisionSnapshot,
        }
        const artifactRefs = Object.keys(artifacts).map((name) => `operation_artifact:${operation.id}:${name}`)
        const resultJson = JSON.stringify({
          schemaVersion: 'portfolio.alipay_comparison.saved_run.v3',
          historyPreheat,
          summary,
          payload,
          tradeAdvice,
          artifacts,
          executionBoundary: WORKFLOW_CONTRACT.executionBoundary,
        })
        await transaction.operation.update({
          where: { id: operation.id },
          data: {
            status: study.status === 'completed' ? 'completed' : 'partial',
            completedAt,
            progressPct: 100,
            progressCurrent: study.strategies.filter((item) => item.status === 'completed').length,
            progressTotal: study.strategies.length,
            progressMessage: study.status === 'completed' ? '组合对比已持久化' : '组合对比已保存，但数据证据不足',
            resultJson,
            artifactRefsJson: JSON.stringify(artifactRefs),
          },
        })
        await transaction.analysisWorkflowProfile.update({ where: { id: profile.id }, data: { lastRunAt: completedAt } })
        const adviceTask = taskByType.get('advice')
        if (adviceTask) {
          await transaction.operationTask.update({
            where: { id: adviceTask.id },
            data: {
              status: 'completed',
              completedAt,
              successCount: 1,
              metricsJson: JSON.stringify({
                currentStrategyVersion: tradeAdvice.currentStrategyVersion.version,
                targetStrategyVersion: tradeAdvice.targetStrategyVersion.version,
                tradeLegCount: tradeAdvice.tradeAdvice.length,
                allocationPlanVersion: tradeAdvice.savedPlan.version,
                disasterRiskStatus: tradeAdvice.disasterRiskAssessment.status,
              }),
            },
          })
        }
        const persistTask = taskByType.get('persist')
        if (persistTask) {
          await transaction.operationTask.update({
            where: { id: persistTask.id },
            data: {
              status: 'completed',
              completedAt,
              successCount: 1,
              metricsJson: JSON.stringify({ compressedBytes: payload.compressedBytes, sha256: payload.sha256 }),
            },
          })
        }
      })
      const savedOperation = await prisma.operation.findUnique({ where: { id: operation.id } })
      if (!savedOperation) throw new Error('alipay_portfolio_comparison_run_not_found_after_save')
      return {
        operation: savedOperation,
        summary,
        currentAdviceReadiness: null,
        reused: false,
      }
    } catch (error) {
      const completedAt = new Date()
      const detail = error instanceof Error ? error.message : String(error)
      const message = historyOnly && ![
        HISTORICAL_INPUT_INSUFFICIENT, HISTORY_ONLY_SCOPE_CHANGED, HISTORY_ONLY_SAVE_CONFLICT,
        'alipay_history_preheat_scope_invalid', 'alipay_holdings_changed_during_history_preheat',
      ].includes(detail) ? 'alipay_history_only_comparison_failed' : detail
      const errorJson = JSON.stringify({ message })
      const operationFailure = {
        status: 'failed', completedAt, progressPct: 100, progressMessage: '组合对比运行失败', errorSummary: message, errorJson,
      }
      const taskFailure = {
        where: { operationId: operation.id, status: { in: ['queued', 'running'] } },
        data: { status: 'failed', completedAt, failureCount: 1, errorJson },
      }
      if (historyOnly) {
        await prisma.$transaction(async (transaction) => {
          const failed = await transaction.operation.updateMany({
            where: { id: operation.id, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE, status: 'running' },
            data: operationFailure,
          })
          if (failed.count === 1) await transaction.operationTask.updateMany(taskFailure)
        })
      } else {
        await prisma.$transaction([
          prisma.operation.update({ where: { id: operation.id }, data: operationFailure }),
          prisma.operationTask.updateMany(taskFailure),
        ])
      }
      if (message !== detail) throw new Error(message, { cause: error })
      throw error
    }
  }

  async linkParent(operationId: string, parentOperationId: string, userId: string) {
    const parent = await prisma.operation.findFirst({ where: { id: parentOperationId, userId }, select: { id: true } })
    if (!parent) throw new Error('comparison_parent_operation_user_mismatch')
    return prisma.operation.updateMany({
      where: { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE, parentOperationId: null },
      data: { parentOperationId },
    })
  }

  async loadStudy(operationId: string, userId = 'default') {
    const operation = await prisma.operation.findFirst({ where: { id: operationId, userId, type: ALIPAY_COMPARISON_OPERATION_TYPE } })
    if (!operation) throw new Error('alipay_portfolio_comparison_run_not_found')
    const { result, currentAdviceReadiness } = readComparisonResult(operation.resultJson)
    return {
      operation,
      study: decodeStudy(result?.payload as StoredPayload),
      summary: result?.summary || null,
      currentAdviceReadiness,
      tradeAdvice: result?.schemaVersion === HISTORY_ONLY_RUN_SCHEMA
        ? null : result?.tradeAdvice || result?.artifacts?.['04_trade_advice.json'] || null,
    }
  }

  async getLatest(userId = 'default') {
    const operation = await prisma.operation.findFirst({
      where: { userId, type: ALIPAY_COMPARISON_OPERATION_TYPE, status: { in: ['completed', 'partial'] } },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    })
    return operation ? this.loadStudy(operation.id, userId) : null
  }

  async listRuns(userId = 'default', limit = 20) {
    const operations = await prisma.operation.findMany({
      where: { userId, type: ALIPAY_COMPARISON_OPERATION_TYPE },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(100, Math.max(1, limit)),
      select: { id: true, parentOperationId: true, status: true, requestedAt: true, completedAt: true, createdBy: true, resultJson: true, errorSummary: true },
    })
    return {
      schemaVersion: 'portfolio.alipay_comparison.run_history.v1',
      userId,
      runs: operations.map((operation) => {
        const { result, currentAdviceReadiness } = readComparisonResult(operation.resultJson)
        return {
          operationId: operation.id,
          parentOperationId: operation.parentOperationId,
          status: operation.status,
          requestedAt: operation.requestedAt,
          completedAt: operation.completedAt,
          createdBy: operation.createdBy,
          summary: result?.summary || null,
          currentAdviceReadiness,
          errorSummary: operation.errorSummary,
        }
      }),
      notTradingAdvice: true,
    }
  }

  async runWindow(input: { userId?: string; operationId: string; startDate: string; endDate: string }): Promise<AlipayPortfolioWindowComparison> {
    const { study } = await this.loadStudy(input.operationId, input.userId || 'default')
    return alipayPortfolioComparisonService.runWindow(study, input.startDate, input.endDate)
  }
}

export const alipayResearchWorkflowService = new AlipayResearchWorkflowService()
