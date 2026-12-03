import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { prisma } from '../../db/prisma.js'
import { ensureUser } from '../../utils/user.js'
import { assetTrendService, type AssetTrendSnapshot } from '../market-data/assetTrendService.js'
import { holdingsHistoryPreheatService } from '../market-data/holdingsHistoryPreheatService.js'
import { positionAdviceService, type PositionAdviceResult } from '../position/positionAdviceService.js'
import { gridStrategyService, type DowntrendDefensiveConfig, type GridStrategyConfig } from '../strategy/gridStrategyService.js'
import { downtrendReanchorService } from '../strategy/downtrendReanchorService.js'
import { automaticReanchorDecision, AUTOMATIC_REANCHOR_POLICY } from '../strategy/automaticReanchorPolicy.js'
import { valueAssessmentService, type ValueAssessmentFactSet } from '../valuation/valueAssessmentService.js'
import { dailyReviewSynthesisService } from './dailyReviewSynthesisService.js'
import { brokerReviewReconciliationService, type BrokerReviewReconciliationInput } from './brokerReviewReconciliationService.js'
import { portfolioRelativeRotationService } from '../relative-rotation/portfolioRelativeRotationService.js'
import { compileVolatilityPortfolioBudget, finalizeVolatilityDraftSafety } from './volatilityDraftSafetyService.js'
import { withHttpAbortSignal } from '../../utils/httpJson.js'
import { isAlipayPosition } from '../allocation/allocationPolicyService.js'
import { projectReviewReportForPublic, projectTradePrecisionForPublic } from '../allocation/portfolioPublicProjection.js'

export type DailyReviewSession = 'open' | 'pre_close' | 'manual'

export interface StartDailyReviewInput {
  userId: string
  sessionType?: DailyReviewSession
  triggerSource?: 'user' | 'scheduler' | 'agent'
  scheduledFor?: Date
  idempotencyKey?: string
  executionMode?: 'inline' | 'queued'
  requireLlmSuccess?: boolean
  oneClickContext?: Record<string, unknown>
  previousRunId?: string
  brokerWorkflow?: boolean
  brokerReconciliationInput?: Omit<BrokerReviewReconciliationInput, 'userId' | 'sessionType' | 'now'>
}

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  try {
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

const finite = (value: unknown): number | null => {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const stableHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function currentBrokerExternalOrders(symbol: string, reconciliation: any, historical: any[]) {
  if (!reconciliation?.readiness?.ordersFullyReconciled) return historical
  return [...(reconciliation.proposedOrders?.observedOrdinaryOrders || []), ...(reconciliation.proposedOrders?.observedConditionalOrders || [])]
    .filter((order: any) => String(order.symbol) === symbol)
    .map((order: any) => ({ ...order, side: String(order.side).toLowerCase(), limitPrice: Number(order.price), status: String(order.status).toLowerCase() }))
}

export function guardReanchorReplacement(draft: any, observed: any[], reanchored: boolean) {
  if (!reanchored || observed.length === 0) return draft
  return { ...draft, orders: (draft.orders || []).map((order: any) => ({ ...order,
    status: 'dormant', activationStatus: 'dormant', actionability: 'conditional', conflictStatus: 'awaiting_manual_order_replacement',
    triggerCondition: { ...order.triggerCondition, activationStatus: 'dormant', effectiveStatus: 'dormant',
      consumesImmediateCashBeforeFill: false, blocker: 'awaiting_manual_order_replacement',
      blockers: [...new Set([...(order.triggerCondition?.blockers || []), 'awaiting_manual_order_replacement'])] },
  })) }
}

function classifyMaterialChange(current: PositionAdviceResult, previous: any, valuation?: ValueAssessmentFactSet | null) {
  const news = current.factSet.news
  const fundamental = current.factSet.fundamental
  const evidenceStale = current.cache?.status === 'stale'
  const financialRiskScore = valuation?.valuation.financialRiskScore ?? fundamental?.financialRiskScore ?? null
  const hasFundamentalScores = [
    valuation?.valuation.valuationScore,
    valuation?.valuation.qualityScore,
    valuation?.valuation.growthScore,
    financialRiskScore,
    fundamental?.valuationScore,
    fundamental?.qualityScore,
    fundamental?.growthScore,
  ].some((item) => typeof item === 'number' && Number.isFinite(item))
  const evidenceUnavailable = (!news && !fundamental)
    || evidenceStale
    || (current.factSet.position.assetType === 'stock' && valuation?.valuation.status === 'insufficient' && !hasFundamentalScores)
  const currentFacts = {
    valuationStatus: valuation?.valuation.status ?? 'unavailable',
    valuationConclusion: valuation?.valuation.conclusion ?? 'insufficient',
    valuationBand: valuation?.valuation.valuationBand ?? 'unknown',
    valuationScore: valuation?.valuation.valuationScore ?? fundamental?.valuationScore ?? null,
    qualityScore: valuation?.valuation.qualityScore ?? fundamental?.qualityScore ?? null,
    growthScore: valuation?.valuation.growthScore ?? fundamental?.growthScore ?? null,
    financialRiskScore,
    sentimentScore: news?.sentimentScore ?? null,
    eventRiskScore: news?.eventRiskScore ?? null,
    events: (news?.recentEvents || []).slice(0, 5).map((event) => ({
      title: event.title,
      eventType: event.eventType,
      impact: event.impact,
      publishedAt: event.publishedAt,
      evidenceRef: event.evidenceRef,
    })),
  }
  const previousFacts = previous?.fundamentalAndNews?.facts || null
  let level: 'none' | 'watch' | 'material' | 'insufficient' = 'none'
  const reasons: string[] = []
  if (evidenceUnavailable) {
    level = 'insufficient'
    reasons.push(evidenceStale ? '基本面与消息面缓存已过期，已安排后台刷新；本轮禁止据此提高仓位。' : '基本面与消息面证据不足，禁止据此提高仓位。')
  } else if ((news?.eventRiskScore || 0) >= 50
    || (typeof financialRiskScore === 'number' && financialRiskScore < 35)
    || valuation?.valuation.conclusion === 'risk_review') {
    level = 'material'
    reasons.push('事件风险或财务风险达到重大变化复核阈值。')
  } else if (previousFacts && stableHash(previousFacts) !== stableHash(currentFacts)) {
    level = 'watch'
    reasons.push('相较上一轮复盘，基本面或消息面事实摘要发生变化。')
  } else {
    reasons.push(previousFacts ? '未识别出相较上一轮的重大事实变化。' : '本轮作为变化基线，后续将逐轮比较。')
  }
  return {
    level,
    reasons,
    facts: currentFacts,
    evidenceRefs: [...new Set([...(current.factSet.evidenceRefs || []), ...(valuation?.evidenceRefs || [])])],
  }
}

function valuationContext(assessment: ValueAssessmentFactSet | null, assetType: string) {
  if (assetType !== 'stock') {
    return {
      applicability: 'not_applicable',
      status: 'not_applicable',
      conclusion: 'not_applicable',
      valuationBand: 'unknown',
      compositeScore: null,
      confidence: 'insufficient',
      method: 'stock_valuation_not_applicable',
      reasons: ['ETF、基金及其他非个股资产不套用个股估值模型。'],
      risks: [],
      blockedReasons: [],
      evidenceRefs: assessment?.evidenceRefs || [],
      asOf: assessment?.generatedAt || null,
    }
  }
  const value = assessment?.valuation
  return {
    applicability: 'stock_relative_valuation',
    status: value?.status || 'insufficient',
    conclusion: value?.conclusion || 'insufficient',
    valuationBand: value?.valuationBand || 'unknown',
    compositeScore: value?.compositeScore ?? null,
    confidence: value?.confidence || 'insufficient',
    method: value?.method || 'stock_relative_valuation_quality_growth_risk_v1',
    reasons: value?.reasons || ['价值评估证据不足。'],
    risks: value?.risks || [],
    blockedReasons: value?.blockedReasons || ['value_assessment_evidence_insufficient'],
    evidenceRefs: assessment?.evidenceRefs || [],
    asOf: assessment?.generatedAt || null,
  }
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number, code: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(code)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function withAbortableTimeout<T>(work: (signal: AbortSignal) => Promise<T>, timeoutMs: number, code: string): Promise<T> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      withHttpAbortSignal(controller.signal, () => work(controller.signal)),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(code))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function refreshPositionEvidenceIsolated(positionId: string, timeoutMs: number): Promise<PositionAdviceResult> {
  return new Promise((resolve, reject) => {
    const workerUrl = import.meta.url.includes('/src/')
      ? new URL('../../../dist/services/review/positionEvidenceWorker.js', import.meta.url)
      : new URL('./positionEvidenceWorker.js', import.meta.url)
    const worker = new Worker(workerUrl, { workerData: { positionId } })
    const timer = setTimeout(() => {
      void worker.terminate()
      reject(new Error('daily_review_evidence_worker_timeout'))
    }, timeoutMs)
    worker.once('message', (message: { ok: boolean; result?: PositionAdviceResult; error?: string }) => {
      clearTimeout(timer)
      void worker.terminate()
      if (message.ok && message.result) resolve(message.result)
      else reject(new Error(message.error || 'daily_review_evidence_worker_failed'))
    })
    worker.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

function gridChange(previous: any, next: any) {
  if (!previous) return { changed: true, reasons: ['首次生成网格草案。'], previousPlanId: null }
  const previousOrders = Array.isArray(previous.orders) ? previous.orders : []
  const nextOrders = Array.isArray(next.orders) ? next.orders : []
  const previousSignature = previousOrders.map((order: any) => {
    const trigger = parseJson<any>(order.triggerConditionJson, {})
    return [order.side, order.level, order.price, order.quantity, order.status, trigger.effectiveDisposition || null, trigger.blocker || null]
  })
  const nextSignature = nextOrders.map((order: any) => [
    order.side,
    order.level,
    order.price,
    order.quantity,
    order.activationStatus || order.status,
    order.triggerCondition?.effectiveDisposition || null,
    order.triggerCondition?.blocker || null,
  ])
  const changed = previous.mode !== next.mode || stableHash(previousSignature) !== stableHash(nextSignature)
  const reasons = changed
    ? ['价格、生命周期、风险门槛或策略证据变化导致网格草案更新。']
    : ['网格关键价位与数量未发生实质变化。']
  return { changed, reasons, previousPlanId: previous.id }
}

function fallbackGridConfig(assetType: string) {
  if (['stock', 'etf', 'fund'].includes(assetType)) return gridStrategyService.getTemplate('mean_reversion_atr_v1')
  if (['gold', 'bond', 'bond_fund'].includes(assetType)) return gridStrategyService.getTemplate('cost_support_v1')
  return gridStrategyService.getTemplate('observe_only_v1')
}

function brokerObserveOnlyConfig() {
  return gridStrategyService.getTemplate('observe_only_v1')
}

function applyBrokerOrderGates(gridDraft: any, reconciliation: any, symbol: string, currentQuantity: number) {
  if (!reconciliation) return gridDraft
  const draft = structuredClone(gridDraft)
  const blockers = new Set<string>(draft.blockers || [])
  if (draft.mode === 'downtrend_defensive') {
    if (!reconciliation.readiness?.requiredInputsReady) {
      blockers.add('broker_holdings_and_trades_reconciliation_required')
      draft.orders = []
      draft.mode = 'observe_only'
      draft.summary = '观察模式：最新资金持仓和近期成交尚未完成对账。'
    } else if (!reconciliation.readiness?.ordersFullyReconciled) {
      draft.orders = (draft.orders || []).map((order: any) => ({
        ...order,
        conflictStatus: order.activationStatus === 'active' ? 'manual_dedup_required' : order.conflictStatus,
      }))
      blockers.add('ordinary_and_conditional_orders_require_manual_dedup')
    } else if (reconciliation.readiness?.captures?.ordinaryOrders?.explicitZeroConfirmation === true
      && reconciliation.readiness?.captures?.conditionalOrders?.explicitZeroConfirmation === true) {
      draft.orders = (draft.orders || []).map((order: any) => ({
        ...order,
        conflictStatus: order.activationStatus === 'active' ? 'none' : 'not_active',
      }))
    }
    draft.blockers = [...blockers]
    draft.derivation = {
      ...(draft.derivation || {}),
      brokerReconciliationGate: {
        requiredInputsReady: reconciliation.readiness?.requiredInputsReady === true,
        ordersFullyReconciled: reconciliation.readiness?.ordersFullyReconciled === true,
        roleAwareV2GateApplied: true,
      },
    }
    return draft
  }
  const facts = reconciliation.confirmedFacts?.positions?.find((item: any) => item.symbol === symbol)
  const rules = reconciliation.confirmedFacts?.userRules || []
  const hardCapRule = rules.find((item: any) => item.symbol === symbol && item.rule === 'quantity_hard_cap' && item.authority === 'user_confirmed')
  const sleeveRule = rules.find((item: any) => item.symbol === symbol && item.rule === 'core_satellite_capacity' && item.authority === 'user_confirmed')
  const sellable = finite(facts?.sellableQuantity) ?? currentQuantity
  const satellite = finite(sleeveRule?.currentDerived?.satellite)
  const sellCapacity = Math.max(0, Math.min(sellable, satellite ?? sellable))
  const hardCap = finite(hardCapRule?.value)

  if (!reconciliation.readiness?.requiredInputsReady) {
    blockers.add('broker_holdings_and_trades_reconciliation_required')
    draft.orders = []
    draft.mode = 'observe_only'
    draft.summary = '观察模式：最新资金持仓和近期成交尚未完成对账。'
  } else {
    let remainingSell = sellCapacity
    let remainingBuy = hardCap === null ? Number.POSITIVE_INFINITY : Math.max(0, hardCap - currentQuantity)
    draft.orders = (draft.orders || []).flatMap((order: any) => {
      const requested = finite(order.quantity) || 0
      const capacity = order.side === 'sell' ? remainingSell : remainingBuy
      const quantity = Math.max(0, Math.min(requested, capacity))
      if (quantity <= 0) {
        blockers.add(order.side === 'sell' ? 'sellable_or_satellite_capacity_exhausted' : 'quantity_hard_cap_exhausted')
        return []
      }
      if (order.side === 'sell') remainingSell -= quantity
      else remainingBuy -= quantity
      return [{
        ...order,
        quantity,
        amount: Number((Number(order.price) * quantity).toFixed(2)),
        conflictStatus: reconciliation.readiness?.ordersFullyReconciled
          ? order.conflictStatus || 'none'
          : 'manual_dedup_required',
      }]
    })
  }
  draft.blockers = [...blockers]
  draft.derivation = {
    ...(draft.derivation || {}),
    brokerReconciliationGate: {
      requiredInputsReady: reconciliation.readiness?.requiredInputsReady === true,
      ordersFullyReconciled: reconciliation.readiness?.ordersFullyReconciled === true,
      sellableQuantity: sellable,
      satelliteSellCapacity: satellite,
      appliedSellCapacity: sellCapacity,
      quantityHardCap: hardCap,
    },
  }
  return draft
}

function gridAssetType(assetType: string) {
  return assetType === 'bond_fund' ? 'bond' : assetType
}

function gridMarket(exchange: string | null | undefined) {
  if (exchange === 'HK') return 'HK'
  if (exchange === 'US') return 'US'
  return 'CN'
}

function buildDecisionSummary(assetReviews: any[], strategyAssessment: any) {
  const assets = assetReviews.map((item) => {
    const orders = Array.isArray(item.grid?.orders) ? item.grid.orders : []
    const conditionalBuybackOrders = Array.isArray(item.buybackGrid?.orders) ? item.buybackGrid.orders : []
    const actionable = (order: any) => order.actionability
      ? order.actionability === 'actionable'
      : ['active', 'proposed'].includes(order.activationStatus || order.status || 'proposed')
    const buyOrders = orders.filter((order: any) => order.side === 'buy' && actionable(order))
    const sellOrders = orders.filter((order: any) => order.side === 'sell' && actionable(order))
    const action = buyOrders.length > 0 && sellOrders.length > 0
      ? 'manual_two_sided_grid'
      : buyOrders.length > 0
        ? 'manual_buy_grid'
        : sellOrders.length > 0
          ? 'manual_sell_grid'
          : item.fundamentalAndNews?.level === 'material'
            ? 'needs_review'
            : 'observe'
    const priority = item.fundamentalAndNews?.level === 'material'
      || (item.position?.weightPct || 0) > 25
      ? 'high'
      : item.fundamentalAndNews?.level === 'watch'
        || item.grid?.blockers?.length > 0
        ? 'medium'
        : 'normal'
    return {
      assetId: item.assetId,
      symbol: item.symbol,
      name: item.name,
      action,
      priority,
      conclusion: item.grid?.summary || '本轮仅观察。',
      currentPrice: item.trend?.quote?.price ?? null,
      quoteAsOf: item.trend?.quote?.asOf ?? null,
      valuationContext: item.valuationContext,
      gridDerivation: item.grid?.derivation || null,
      strategyFreshness: item.grid?.strategyFreshness || null,
      adjustment: item.grid?.adjustment || { changed: false, reasons: [] },
      blockers: item.grid?.blockers || [],
      orders: orders.map((order: any) => ({
        id: order.id,
        side: order.side,
        level: order.level,
        price: order.price,
        quantity: order.quantity,
        amount: order.amount,
        validUntil: order.validUntil,
        conflictStatus: order.conflictStatus,
        orderRole: order.orderRole || null,
        parentOrderRef: order.parentOrderRef || null,
        activationStatus: order.activationStatus || order.status || 'proposed',
        effectiveStatus: order.effectiveStatus || order.activationStatus || order.status || 'proposed',
        effectiveDisposition: order.effectiveDisposition || null,
        blockers: order.blockers || [],
        distanceAtr: order.distanceAtr ?? null,
        marketableNow: order.marketableNow === true,
        quoteGate: order.quoteGate || null,
        actionability: order.actionability || (actionable(order) ? 'actionable' : 'conditional'),
        pauseRule: order.pauseRule || null,
        rationale: order.rationale,
      })),
      conditionalBuyback: {
        status: item.buybackGrid?.status || 'observe_only',
        summary: item.buybackGrid?.summary || '本轮没有可绑定的父卖单。',
        blockers: item.buybackGrid?.blockers || [],
        derivation: item.buybackGrid?.derivation || null,
        adjustment: item.buybackGrid?.adjustment || { changed: false, reasons: [] },
        orders: conditionalBuybackOrders.map((order: any) => ({
          id: order.id,
          side: order.side,
          level: order.level,
          price: order.price,
          quantity: order.quantity,
          amount: order.amount,
          validUntil: order.validUntil,
          status: order.status,
          conflictStatus: order.conflictStatus,
          actionability: order.actionability || 'conditional_after_parent_fill',
          triggerCondition: parseJson(order.triggerConditionJson, {}),
          rationale: order.rationale,
        })),
      },
      evidenceRefs: [...new Set([
        ...(item.fundamentalAndNews?.evidenceRefs || []),
        ...(item.valuationContext?.evidenceRefs || []),
      ])],
    }
  })
  return {
    schemaVersion: 'fams.daily-review-decision-summary.v1',
    status: strategyAssessment.status,
    headline: strategyAssessment.conclusion,
    highPrioritySymbols: assets.filter((item) => item.priority === 'high').map((item) => item.symbol),
    counts: {
      assets: assets.length,
      buyDrafts: assets.reduce((sum, item) => sum + item.orders.filter((order: any) => order.side === 'buy' && order.actionability === 'actionable').length, 0),
      sellDrafts: assets.reduce((sum, item) => sum + item.orders.filter((order: any) => order.side === 'sell' && order.actionability === 'actionable').length, 0),
      conditionalBuybackDrafts: assets.reduce((sum, item) => sum + item.conditionalBuyback.orders.filter((order: any) => !String(order.actionability || '').startsWith('blocked')).length, 0),
      observeAssets: assets.filter((item) => item.orders.every((order: any) => order.actionability !== 'actionable')).length,
    },
    assets,
    executionMode: 'manual_plan_draft_only',
  }
}

export function buildManualOrderDrafts(assetReviews: any[], reconciliation: any, reanchorCandidates: any[]) {
  const candidatesBySymbol = new Map((reanchorCandidates || []).map((candidate: any) => [String(candidate.symbol), candidate]))
  const retainedOrders = reconciliation?.proposedOrders?.retained || []
  const orderMatches = (order: any, observed: any) => {
    const symbol = String(order.symbol)
    const tolerance = ['159851', '513770'].includes(symbol) ? 0.0005 : 0.005
    return symbol === String(observed.symbol)
      && String(order.side).toLowerCase() === String(observed.side).toLowerCase()
      && Number(order.quantity) === Number(observed.quantity)
      && Math.abs(Number(order.price) - Number(observed.price)) <= tolerance
  }
  const normalizeOrder = (asset: any, order: any) => {
    const row = { symbol: asset.symbol, name: asset.name, ...order }
    const retained = retainedOrders.find((observed: any) => orderMatches(row, observed))
    return retained ? {
      ...row,
      actionability: 'existing_order',
      blockers: Array.from(new Set([...(row.blockers || []), 'existing_order_already_active'])),
      existingOrderId: retained.existingOrderId || null,
      existingOrderKind: retained.orderKind || null,
    } : row
  }
  const orderRows = assetReviews.flatMap((asset: any) => (asset.grid?.orders || []).map((order: any) => normalizeOrder(asset, order)))
  const actionable = (order: any) => order.actionability === 'actionable'
    || (!order.actionability && ['active', 'proposed'].includes(order.activationStatus || order.status || 'proposed'))
  return {
    actionableOrders: orderRows.filter(actionable),
    nonActionableLevels: orderRows.filter((order: any) => !actionable(order)),
    existingOrders: retainedOrders,
    blockedReconciliationCandidates: reconciliation?.proposedOrders?.blocked || [],
    assets: assetReviews.map((asset: any) => {
      const candidate: any = candidatesBySymbol.get(String(asset.symbol))
      const chart = Array.isArray(asset.trend?.chart) ? asset.trend.chart : []
      const completedBars = chart.filter((row: any) => Number.isFinite(Number(row.close))).slice(-30)
      const activeAnchor = asset.grid?.reanchorEvaluation?.anchor || null
      const nextAnchor = candidate?.candidateConfig?.fixedAnchor || null
      const orders = (asset.grid?.orders || []).map((order: any) => {
        const normalized = normalizeOrder(asset, order)
        return { ...normalized, actionable: actionable(normalized) }
      })
      return {
        symbol: asset.symbol,
        name: asset.name,
        thirtyDayAnchor: {
          completedBars: completedBars.length,
          anchorPrice: nextAnchor?.price ?? asset.trend?.quote?.price ?? activeAnchor?.price ?? null,
          latestCompletedDate: completedBars.at(-1)?.date || null,
          quoteAsOf: asset.trend?.quote?.asOf || null,
        },
        recentReanchor: {
          previousAnchorPrice: activeAnchor?.price ?? null,
          previousAnchorAsOf: activeAnchor?.asOf ?? null,
          latestReanchorPrice: nextAnchor?.price ?? activeAnchor?.price ?? null,
          latestReanchorAsOf: nextAnchor?.asOf ?? activeAnchor?.asOf ?? null,
          reasons: candidate?.activation ? [candidate.activation.reason] : candidate?.evaluation?.reasonCodes || [],
          levelDiffs: candidate?.levelDiffs || [],
        },
        buyGrid: orders.filter((order: any) => order.side === 'buy'),
        sellGrid: orders.filter((order: any) => order.side === 'sell'),
      }
    }),
  }
}

class DailyReviewService {
  async startReview(input: StartDailyReviewInput) {
    await ensureUser(prisma, input.userId)
    const sessionType = input.sessionType || 'manual'
    const triggerSource = input.triggerSource || 'user'
    const scheduledFor = input.scheduledFor || null
    const idempotencyKey = input.idempotencyKey || null
    if (idempotencyKey) {
      const existing = await prisma.operation.findUnique({
        where: { type_idempotencyKey: { type: 'daily_portfolio_review', idempotencyKey } },
        include: { dailyReviewRun: true },
      })
      if (existing) {
        if (existing.userId !== input.userId) throw new Error('daily_review_idempotency_key_user_conflict')
        return { operation: existing, review: existing.dailyReviewRun, reused: true }
      }
    }
    const explicitPrevious = input.previousRunId
      ? await prisma.dailyReviewRun.findFirst({ where: { id: input.previousRunId, userId: input.userId } })
      : null
    if (input.previousRunId && !explicitPrevious) throw new Error('daily_review_previous_run_not_found')
    const previous = explicitPrevious || await prisma.dailyReviewRun.findFirst({
      where: { userId: input.userId, status: { in: ['completed', 'partial', 'reanchor_resolved'] } },
      orderBy: { generatedAt: 'desc' },
    })
    const portfolioExposureSnapshotId = input.oneClickContext
      && typeof input.oneClickContext === 'object'
      ? String((input.oneClickContext as any)?.allocation?.plan?.portfolioExposureSnapshotId || '') || null
      : null
    const { operation, review } = await prisma.$transaction(async (tx) => {
      const createdOperation = await tx.operation.create({
        data: {
          userId: input.userId,
          type: 'daily_portfolio_review',
          status: 'queued',
          createdBy: triggerSource,
          idempotencyKey,
          inputJson: JSON.stringify({
            sessionType,
            triggerSource,
            scheduledFor: scheduledFor?.toISOString() || null,
            requireLlmSuccess: input.requireLlmSuccess === true,
            oneClickContext: input.oneClickContext || null,
            previousRunId: input.previousRunId || null,
            brokerWorkflow: input.brokerWorkflow === true,
            brokerReconciliationInput: input.brokerReconciliationInput || null,
          }),
          progressMessage: '等待生成每日持仓复盘',
        },
      })
      const createdReview = await tx.dailyReviewRun.create({
        data: {
          userId: input.userId,
          operationId: createdOperation.id,
          portfolioExposureSnapshotId,
          previousRunId: previous?.id || null,
          sessionType,
          triggerSource,
          scheduledFor,
          status: 'queued',
        },
      })
      return { operation: createdOperation, review: createdReview }
    })
    const execute = () => this.executeReview(review.id).catch((error) => this.markReviewFailed(review.id, error))
    if (input.executionMode === 'queued') queueMicrotask(execute)
    else await execute()
    return {
      operation: await prisma.operation.findUnique({ where: { id: operation.id } }),
      review: await prisma.dailyReviewRun.findUnique({ where: { id: review.id } }),
      reused: false,
    }
  }

  async executeReview(reviewId: string) {
    const review = await prisma.dailyReviewRun.findUnique({
      where: { id: reviewId },
      include: { previousRun: true, operation: true },
    })
    if (!review) throw new Error('Daily review run not found')
    if (['completed', 'partial', 'failed', 'awaiting_reanchor_confirmation', 'reanchor_resolved'].includes(review.status)) {
      return this.getReview(reviewId, review.userId)
    }
    const startedAt = new Date()
    const operationInput = parseJson<any>(review.operation?.inputJson, {})
    const requireLlmSuccess = operationInput.requireLlmSuccess === true
    const oneClickContext = operationInput.oneClickContext && typeof operationInput.oneClickContext === 'object'
      ? operationInput.oneClickContext
      : null
    const singleConfirmationMode = (oneClickContext as any)?.singleConfirmationMode === true
    const brokerWorkflow = operationInput.brokerWorkflow === true
    const reconciliation = brokerWorkflow
      ? await brokerReviewReconciliationService.reconcile({
          userId: review.userId,
          sessionType: review.sessionType as DailyReviewSession,
          ...(operationInput.brokerReconciliationInput || {}),
          idempotencyKey: `daily-review:${review.id}`,
          dailyReviewRunId: review.id,
          now: startedAt,
        })
      : null
    if (review.status === 'running') {
      await prisma.$transaction([
        prisma.gridPlan.deleteMany({ where: { dailyReviewRunId: review.id } }),
        prisma.marketSnapshot.deleteMany({ where: { dailyReviewRunId: review.id } }),
        prisma.positionSnapshot.deleteMany({ where: { dailyReviewRunId: review.id } }),
      ])
    }
    await prisma.$transaction([
      prisma.dailyReviewRun.update({ where: { id: reviewId }, data: { status: 'running', generatedAt: startedAt } }),
      ...(review.operationId ? [prisma.operation.update({
        where: { id: review.operationId },
        data: { status: 'running', startedAt, progressPct: 5, progressMessage: '正在读取持仓、行情与策略证据' },
      })] : []),
    ])

    const loadedPositions = await prisma.position.findMany({
      where: { userId: review.userId, status: 'open' },
      include: { asset: true },
      orderBy: { marketValue: 'desc' },
    })
    const brokerSymbols = new Set((reconciliation?.confirmedFacts?.positions || []).map((item: any) => String(item.symbol)))
    const positions = brokerWorkflow
      ? loadedPositions.filter((position) => brokerSymbols.has(position.asset.symbol)
        || (position.asset.type === 'cash' && !`${position.tags} ${position.labels}`.includes('支付宝')))
      : oneClickContext
        ? loadedPositions.filter(isAlipayPosition)
        : loadedPositions
    const previousReport = parseJson<any>(review.previousRun?.reportJson, {})
    const activeConfigs = await gridStrategyService.getActiveConfigs(review.userId)
    const legacyDowntrendConfigs = (reconciliation?.confirmedFacts?.downtrendGrids || {}) as Record<string, DowntrendDefensiveConfig | undefined>
    const resolvedDowntrendConfigs = brokerWorkflow
      ? await downtrendReanchorService.resolveConfigs(review.userId, legacyDowntrendConfigs)
      : new Map()
    const investablePositions = positions.filter((position) => position.asset.type !== 'cash')
    if (brokerWorkflow && singleConfirmationMode) {
      const positionFingerprint = JSON.stringify(positions.map((position) => ({
        id: position.id, assetId: position.assetId, updatedAt: position.updatedAt.toISOString(),
        tags: position.tags, labels: position.labels,
      })).sort((left, right) => left.id.localeCompare(right.id)))
      const historyPreheat = await holdingsHistoryPreheatService.run({
        userId: review.userId, scope: 'broker', assetIds: investablePositions.map((position) => position.assetId),
      })
      if (review.operationId) await prisma.operation.update({ where: { id: review.operationId }, data: {
        progressPct: 15, progressMessage: '历史行情预热完成，正在复核确认与持仓',
        resultJson: JSON.stringify({ historyPreheat }),
      } })
      const confirmation = (oneClickContext as any)?.singleConfirmation
      const confirmedAt = new Date(String(confirmation?.confirmedAt || ''))
      if (!confirmation || Number.isNaN(confirmedAt.getTime()) || Date.now() - confirmedAt.getTime() > 15 * 60_000) {
        throw new Error('volatility_confirmation_expired_after_preheat')
      }
      const { volatilityWorkflowService } = await import('./volatilityWorkflowService.js')
      const currentConfirmation = await volatilityWorkflowService.reconcile({
        userId: review.userId, sessionType: review.sessionType as DailyReviewSession,
        ...(operationInput.brokerReconciliationInput || {}),
      })
      if (currentConfirmation.confirmationRequest.checkHash !== confirmation.checkHash) {
        throw new Error('volatility_confirmation_hash_changed_after_preheat')
      }
      const refreshedPositions = await prisma.position.findMany({
        where: { userId: review.userId, status: 'open' }, include: { asset: true }, orderBy: { marketValue: 'desc' },
      })
      const refreshedScope = refreshedPositions.filter((position) => brokerSymbols.has(position.asset.symbol)
        || (position.asset.type === 'cash' && !`${position.tags} ${position.labels}`.includes('支付宝')))
      const refreshedFingerprint = JSON.stringify(refreshedScope.map((position) => ({
        id: position.id, assetId: position.assetId, updatedAt: position.updatedAt.toISOString(),
        tags: position.tags, labels: position.labels,
      })).sort((left, right) => left.id.localeCompare(right.id)))
      if (refreshedFingerprint !== positionFingerprint) throw new Error('volatility_holdings_changed_during_preheat')
      if (historyPreheat.items.some((item) => ['failed', 'unsupported', 'provider_no_new_close'].includes(item.status))) {
        throw new Error('volatility_history_preheat_incomplete')
      }
    }
    const assetTimeoutMs = Math.max(5_000, Number(process.env.FAMS_DAILY_REVIEW_ASSET_TIMEOUT_MS || 45_000))
    const trendResults = await Promise.allSettled(investablePositions.map((position) => withAbortableTimeout(
      () => assetTrendService.getSnapshot({ assetId: position.assetId, days: 30, persist: true }),
      assetTimeoutMs,
      `daily_review_trend_timeout:${position.asset.symbol}`,
    )))
    const trendByAsset = new Map<string, AssetTrendSnapshot>()
    const trendErrorByAsset = new Map<string, Error>()
    trendResults.forEach((result, index) => {
      const position = investablePositions[index]
      if (result.status === 'fulfilled') trendByAsset.set(position.assetId, result.value)
      else trendErrorByAsset.set(position.assetId, result.reason instanceof Error ? result.reason : new Error(String(result.reason)))
    })
    const derivedCashBudget = positions.filter((position) => position.asset.type === 'cash')
      .reduce((sum, position) => sum + (position.marketValue ?? position.quantity * (position.currentPrice || 1)), 0)
    const derivedTotalValue = positions.reduce((sum, position) => {
      if (position.asset.type === 'cash') return sum + (position.marketValue ?? position.quantity * (position.currentPrice || 1))
      if (position.valuationBasis === 'market_value_total') return sum + Number(position.marketValue || 0)
      const liveTrend = trendByAsset.get(position.assetId)
      return sum + (liveTrend
        ? position.quantity * liveTrend.quote.price
        : (position.marketValue ?? position.quantity * (position.currentPrice || position.avgCost)))
    }, 0)
    const cashBudget = brokerWorkflow
      ? finite(reconciliation?.confirmedFacts?.account?.availableCash) ?? derivedCashBudget
      : derivedCashBudget
    const totalValue = brokerWorkflow
      ? finite(reconciliation?.confirmedFacts?.account?.totalAssets) ?? derivedTotalValue
      : derivedTotalValue
    const portfolioPricing = {
      basis: 'review_quote_price',
      livePricedAssets: investablePositions.filter((position) => position.valuationBasis !== 'market_value_total' && trendByAsset.has(position.assetId)).map((position) => position.asset.symbol),
      fallbackPricedAssets: investablePositions.filter((position) => !trendByAsset.has(position.assetId)).map((position) => position.asset.symbol),
      marketValueTotalAssets: investablePositions.filter((position) => position.valuationBasis === 'market_value_total').map((position) => position.asset.symbol),
      cashBasis: 'open_cash_position_market_value',
    }
    const gridConfigFor = (position: (typeof positions)[number]) => {
      if (position.valuationBasis === 'market_value_total') return gridStrategyService.getTemplate('observe_only_v1')
      const applicable = activeConfigs.find((item) => item.config.applicableAssetTypes.includes(gridAssetType(position.asset.type) as any)) || null
      return applicable?.config || (brokerWorkflow ? brokerObserveOnlyConfig() : fallbackGridConfig(position.asset.type))
    }
    const confirmedFloorRatio = brokerWorkflow
      ? finite(reconciliation?.confirmedFacts?.cashPolicy?.floor_cash_ratio)
      : null
    const confirmedBrokerCashFloor = confirmedFloorRatio === null ? null : confirmedFloorRatio * 100
    const portfolioCashFloorPercent = confirmedBrokerCashFloor !== null
      ? confirmedBrokerCashFloor
      : investablePositions.length > 0
        ? Math.max(...investablePositions.map((position) => gridConfigFor(position).riskPolicy.cashFloorPercent))
        : 0
    const cashSpendLimit = Math.max(0, cashBudget - totalValue * portfolioCashFloorPercent / 100)
    const confirmedNetBuildBudget = brokerWorkflow
      && reconciliation?.confirmedFacts?.cashPolicy?.status === 'user_confirmed'
      && reconciliation?.confirmedFacts?.cashPolicy?.new_net_position_build_enabled !== false
      ? finite(reconciliation.confirmedFacts.cashPolicy.new_net_position_build_budget)
      : null
    const initialImmediateBuyBudget = confirmedNetBuildBudget === null
      ? cashSpendLimit
      : Math.min(cashSpendLimit, Math.max(0, confirmedNetBuildBudget))
    let remainingImmediateBuyBudget = initialImmediateBuyBudget
    const errors: Array<{ assetId: string; symbol: string; message: string }> = []
    const assetReviews: any[] = []
    const reanchorCandidates: any[] = []
    const automaticReanchors: any[] = []
    const priorAutomaticVersions = brokerWorkflow ? await prisma.strategyVersion.findMany({
      where: { isActive: true, strategy: { userId: review.userId, type: 'grid_downtrend_defensive' } },
      select: { id: true, validationJson: true },
    }) : []
    const previousAutomaticNotifications = priorAutomaticVersions.flatMap(version => {
      const metadata = parseJson<any>(version.validationJson, {}).reanchor
      return metadata?.state === 'auto_activated' && metadata.activation
        ? [{ ...metadata.activation, versionId: version.id, recoveredFromVersion: true }] : []
    })
    const rejectedReanchorSymbols = new Set<string>(Array.isArray((oneClickContext as any)?.reanchorDecisionContext?.rejectedSymbols)
      ? (oneClickContext as any).reanchorDecisionContext.rejectedSymbols.map(String)
      : [])

    for (let index = 0; index < positions.length; index += 1) {
      const position = positions[index]
      if (position.asset.type === 'cash') continue
      try {
        const trend = trendByAsset.get(position.assetId)
        if (!trend) throw trendErrorByAsset.get(position.assetId) || new Error(`daily_review_trend_unavailable:${position.asset.symbol}`)
        let positionAdvice: PositionAdviceResult
        let externalOrders: any[]
        let valueAssessment: ValueAssessmentFactSet | null
        let evidenceMode: 'current_factset' | 'cached_degraded_after_timeout' = 'current_factset'
        let evidenceWarning: string | null = null
        try {
          [positionAdvice, externalOrders, valueAssessment] = await withTimeout(Promise.all([
            brokerWorkflow
              ? positionAdviceService.getPositionAdvice(position.id, {
                  useCache: true,
                  cacheOnly: true,
                  externalAnalysisMode: 'cached',
                  skipBackgroundRefresh: true,
                }).catch(() => refreshPositionEvidenceIsolated(position.id, Math.min(assetTimeoutMs, 12_000)))
              : positionAdviceService.getPositionAdvice(position.id, {
                  useCache: false,
                  externalAnalysisMode: process.env.FAMS_DAILY_REVIEW_EXTERNAL_ANALYSIS_MODE === 'live' ? 'live' : 'cached',
                }),
            prisma.externalOrderObservation.findMany({
              where: { userId: review.userId, assetId: position.assetId, status: { in: ['pending', 'submitted', 'partial', 'open'] } },
              orderBy: { observedAt: 'desc' },
              take: 20,
            }),
            withTimeout(valueAssessmentService.assessPosition(position), 8_000, `daily_review_value_timeout:${position.asset.symbol}`).catch(() => null),
          ]), assetTimeoutMs, `daily_review_asset_timeout:${position.asset.symbol}`)
        } catch (primaryError) {
          evidenceMode = 'cached_degraded_after_timeout'
          evidenceWarning = primaryError instanceof Error ? primaryError.message : String(primaryError)
          ;[positionAdvice, externalOrders, valueAssessment] = await withTimeout(Promise.all([
            positionAdviceService.getPositionAdvice(position.id, {
              useCache: true,
              cacheOnly: true,
              externalAnalysisMode: 'cached',
              skipBackgroundRefresh: true,
            }),
            prisma.externalOrderObservation.findMany({
              where: { userId: review.userId, assetId: position.assetId, status: { in: ['pending', 'submitted', 'partial', 'open'] } },
              orderBy: { observedAt: 'desc' },
              take: 20,
            }),
            withTimeout(valueAssessmentService.assessPosition(position), 8_000, `daily_review_value_timeout:${position.asset.symbol}`).catch(() => null),
          ]), 12_000, `daily_review_cached_fallback_timeout:${position.asset.symbol}`)
        }
        const previousAsset = (previousReport.assets || []).find((item: any) => item.assetId === position.assetId)
        const materialChange = classifyMaterialChange(positionAdvice, previousAsset, valueAssessment)
        const valueContext = valuationContext(valueAssessment, position.asset.type)
        const valueBasedHolding = position.valuationBasis === 'market_value_total'
        const applicable = valueBasedHolding
          ? null
          : activeConfigs.find((item) => item.config.applicableAssetTypes.includes(gridAssetType(position.asset.type) as any)) || null
        const config: GridStrategyConfig = valueBasedHolding
          ? gridStrategyService.getTemplate('observe_only_v1')
          : applicable?.config || (brokerWorkflow ? brokerObserveOnlyConfig() : fallbackGridConfig(position.asset.type))
        const strategySource = applicable
          ? 'active_validated_strategy'
          : brokerWorkflow
            ? 'observe_only_unconfirmed_strategy'
            : config.mode === 'observe_only' ? 'observe_only_fallback' : 'system_research_fallback'
        const indicators = positionAdvice.factSet.technical.indicators || {}
        const support = positionAdvice.factSet.technical.supportResistance.support[0] || null
        const resistance = positionAdvice.factSet.technical.supportResistance.resistance[0] || null
        const marketConfidence = Math.max(
          positionAdvice.factSet.market.confidence,
          trend.quote.fallbackUsed ? 0.4 : trend.dataQuality.status === 'ok' ? 0.8 : 0.6,
        )
        const resolvedDowntrend = brokerWorkflow ? resolvedDowntrendConfigs.get(position.asset.symbol) : undefined
        let downtrendConfig = resolvedDowntrend?.config
        if (brokerWorkflow && reconciliation?.readiness?.ordersFullyReconciled) {
          externalOrders = currentBrokerExternalOrders(position.asset.symbol, reconciliation, externalOrders)
        }
        const atr14 = finite((indicators as any).atr14 ?? (indicators as any).atr)
        const completedGridCycles = reconciliation?.confirmedFacts?.completedGridCycles
        const completedFillCycle = reconciliation?.confirmedFacts?.completedGridCyclesEvidenceAvailable === true && Array.isArray(completedGridCycles)
          ? completedGridCycles.some((cycle: any) => cycle.symbol === position.asset.symbol
            && cycle.completedAt
            && String(cycle.completedAt).slice(0, 10) > String(downtrendConfig?.fixedAnchor.asOf || '').slice(0, 10))
          : null
        const reanchorEvaluation = downtrendConfig?.schemaVersion === 'fams.grid-strategy.v2'
          ? downtrendReanchorService.evaluate({
              symbol: position.asset.symbol,
              assetType: gridAssetType(position.asset.type),
              market: gridMarket(position.asset.exchange),
              config: downtrendConfig,
              latestCompletedDate: trend.latestClose.date,
              latestCompletedClose: trend.latestClose.price,
              livePrice: trend.quote.price,
              atr14,
              chart: trend.chart.map((point) => ({ date: point.date, close: point.close, ma5: point.ma5 })),
              completedFillCycle,
            })
          : null
        const autoDecision = downtrendConfig && resolvedDowntrend ? automaticReanchorDecision({
          userId: review.userId, symbol: position.asset.symbol,
          reconciled: singleConfirmationMode && reconciliation?.readiness?.requiredInputsReady === true && reconciliation?.readiness?.ordersFullyReconciled === true,
          sourceVersionId: resolvedDowntrend.sourceStrategyVersionId, anchor: downtrendConfig.fixedAnchor,
          date: trend.latestClose.date, close: trend.latestClose.price, chart: trend.chart, now: startedAt,
        }) : null
        if (reanchorEvaluation && (reanchorEvaluation.required || autoDecision?.eligible)
          && reconciliation?.readiness?.requiredInputsReady
          && !rejectedReanchorSymbols.has(position.asset.symbol)
          && resolvedDowntrend) {
          const candidate = downtrendReanchorService.buildCandidate({
            config: downtrendConfig,
            evaluation: reanchorEvaluation,
            assetType: gridAssetType(position.asset.type),
            market: gridMarket(position.asset.exchange),
          })
          let persisted = await downtrendReanchorService.createCandidate({
            userId: review.userId,
            reviewId: review.id,
            symbol: position.asset.symbol,
            name: position.asset.name,
            market: gridMarket(position.asset.exchange),
            assetType: gridAssetType(position.asset.type),
            source: resolvedDowntrend.source,
            sourceStrategyVersionId: resolvedDowntrend.sourceStrategyVersionId,
            sourceConfig: downtrendConfig,
            candidateConfig: candidate.config,
            evaluation: reanchorEvaluation,
            levelDiffs: candidate.levelDiffs,
            formula: candidate.formula,
            suggestionOnly: singleConfirmationMode,
          })
          const event = {
            ...persisted,
            symbol: position.asset.symbol,
            name: position.asset.name,
            source: resolvedDowntrend.source,
            activeStrategyVersionId: resolvedDowntrend.sourceStrategyVersionId,
            activeAnchor: downtrendConfig.fixedAnchor,
            latestCompletedClose: trend.latestClose,
            livePrice: trend.quote.price,
            atr14,
          }
          if (autoDecision?.eligible) {
            persisted = await downtrendReanchorService.activateAutomatic({ userId: review.userId, reviewId: review.id,
              versionId: persisted.candidateStrategyVersionId, chart: trend.chart, reconciled: true, now: startedAt })
            downtrendConfig = persisted.candidateConfig
            resolvedDowntrend.config = downtrendConfig
            resolvedDowntrend.sourceStrategyVersionId = persisted.candidateStrategyVersionId
            automaticReanchors.push({ ...event, ...persisted })
          } else reanchorCandidates.push(event)
        }
        const rawGridDraft = downtrendConfig?.schemaVersion === 'fams.grid-strategy.v2'
          ? gridStrategyService.buildDowntrendDefensiveDraft({
              config: downtrendConfig,
              assetType: gridAssetType(position.asset.type),
              market: gridMarket(position.asset.exchange),
              currentQuantity: position.quantity,
              sellableQuantity: finite(reconciliation?.confirmedFacts?.positions?.find((item: any) => item.symbol === position.asset.symbol)?.sellableQuantity) ?? position.quantity,
              currentClose: trend.latestClose?.price ?? null,
              atr14,
              livePrice: trend.quote.price,
              quoteAsOf: trend.quote.asOf,
              quoteAgeSeconds: trend.quote.ageSeconds,
              quoteFresh: trend.quote.freshnessStatus === 'fresh'
                && trend.quote.ageSeconds !== null
                && trend.quote.ageSeconds <= 120,
              cashBudget,
              availablePortfolioBuyBudget: initialImmediateBuyBudget,
              portfolioValue: totalValue,
              externalOrders: externalOrders.map((order) => ({ side: order.side, price: order.limitPrice, status: order.status })),
              ignoreFrozenForCapacity: downtrendConfig?.capacityOverride?.ignoreFrozenForCapacity === true,
              now: startedAt,
            })
          : gridStrategyService.buildGridDraft({
          config,
          assetType: gridAssetType(position.asset.type),
          market: gridMarket(position.asset.exchange),
          currentPrice: trend.quote.price,
          avgCost: position.avgCost,
          quantity: position.quantity,
          cashBudget,
          availablePortfolioBuyBudget: remainingImmediateBuyBudget,
          portfolioValue: totalValue,
          currentMarketValue: valueBasedHolding ? Number(position.marketValue || 0) : position.quantity * trend.quote.price,
          completedBars: trend.indicators.sampleCount,
          confidence: marketConfidence,
          materialChange: materialChange.level,
          valuationStatus: valueContext.status,
          valuationConclusion: valueContext.conclusion,
          ma5: trend.indicators.ma5,
          ma10: trend.indicators.ma10,
          ma30: trend.indicators.ma30,
          atr14,
          support,
          resistance,
          externalOrders: externalOrders.map((order) => ({ side: order.side, price: order.limitPrice, status: order.status })),
          now: startedAt,
        })
        const brokerGatedGridDraft = brokerWorkflow
          ? applyBrokerOrderGates(rawGridDraft, reconciliation, position.asset.symbol, position.quantity)
          : rawGridDraft
        const replacementGated = guardReanchorReplacement(brokerGatedGridDraft, externalOrders,
          automaticReanchors.some(event => event.symbol === position.asset.symbol)
          || previousAutomaticNotifications.some(event => event.versionId === resolvedDowntrend?.sourceStrategyVersionId))
        const gridDraft = finalizeVolatilityDraftSafety(replacementGated, { singleConfirmationMode })
        const previousPlan = await prisma.gridPlan.findFirst({
          where: { userId: review.userId, assetId: position.assetId, mode: { not: 'conditional_buyback' } },
          include: { orders: { orderBy: [{ side: 'asc' }, { level: 'asc' }] } },
          orderBy: { createdAt: 'desc' },
        })
        const change = gridChange(previousPlan, gridDraft)
        const validUntil = gridDraft.constraints.validUntil ? new Date(gridDraft.constraints.validUntil) : null
        const gridPlan = await prisma.gridPlan.create({
          data: {
            userId: review.userId,
            dailyReviewRunId: review.id,
            assetId: position.assetId,
            strategyVersionId: resolvedDowntrend?.sourceStrategyVersionId || applicable?.version.id || null,
            previousPlanId: previousPlan?.id || null,
            mode: gridDraft.mode,
            status: gridDraft.orders.length > 0 ? 'draft' : 'observe_only',
            summary: gridDraft.summary,
            constraintsJson: JSON.stringify({
              ...gridDraft.constraints,
              derivation: gridDraft.derivation,
              sideBlockers: gridDraft.sideBlockers,
            }),
            changeReasonsJson: JSON.stringify(change.reasons),
            evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
            validUntil,
            orders: {
              create: gridDraft.orders.map((order: any) => ({
                side: order.side,
                level: order.level,
                price: order.price,
                quantity: order.quantity,
                amount: order.amount,
                validUntil: order.validUntil ? new Date(order.validUntil) : validUntil,
                triggerConditionJson: JSON.stringify(order.triggerCondition || {}),
                rationale: order.rationale,
                conflictStatus: order.conflictStatus || 'none',
                evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
                status: order.activationStatus || order.status || 'proposed',
                events: {
                  create: {
                    idempotencyKey: `proposed:${review.id}:${order.side}:${order.level}`,
                    eventType: 'proposed',
                    quantity: order.quantity,
                    price: order.price,
                    sourceType: 'system',
                    sourceRef: `daily_review:${review.id}`,
                    evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
                    metadataJson: JSON.stringify({ initialStatus: order.activationStatus || order.status || 'proposed' }),
                    occurredAt: startedAt,
                  },
                },
              })),
            },
          },
          include: { orders: true },
        })
        const immediateBuyPrincipal = gridPlan.orders
          .filter((order) => order.side === 'buy' && ['active', 'proposed'].includes(order.status))
          .reduce((sum, order) => sum + order.amount, 0)
        const immediateCashCommitment = downtrendConfig?.schemaVersion === 'fams.grid-strategy.v2'
          ? immediateBuyPrincipal > 0 ? immediateBuyPrincipal + downtrendConfig.riskPolicy.feeReserve : 0
          : immediateBuyPrincipal
        if (downtrendConfig?.schemaVersion !== 'fams.grid-strategy.v2') {
          remainingImmediateBuyBudget = Math.max(0, remainingImmediateBuyBudget - immediateCashCommitment)
        }

        const previousBuybackPlan = await prisma.gridPlan.findFirst({
          where: { userId: review.userId, assetId: position.assetId, mode: 'conditional_buyback' },
          include: { orders: { orderBy: [{ side: 'asc' }, { level: 'asc' }] } },
          orderBy: { createdAt: 'desc' },
        })
        const buybackDraft = downtrendConfig?.schemaVersion === 'fams.grid-strategy.v2'
          ? {
              mode: 'conditional_buyback' as const,
              status: 'included_in_downtrend_plan' as const,
              orders: [], blockers: [],
              summary: '显式配对单已包含在下跌趋势防御主计划中，不重复生成。',
              constraints: { validUntil: gridDraft.constraints.validUntil, notTradingAdvice: true },
              derivation: { schemaVersion: 'fams.conditional-buyback-derivation.v2', source: 'explicit_downtrend_levels' },
            }
          : gridStrategyService.buildConditionalBuybackDraft({
          parentGridPlanId: gridPlan.id,
          parentSellOrders: gridPlan.orders
            .filter((order) => order.side === 'sell')
            .map((order) => {
              const trigger = parseJson<any>(order.triggerConditionJson, {})
              return { id: order.id, level: order.level, price: order.price, quantity: order.quantity, validUntil: order.validUntil, orderRole: trigger.orderRole, orderRef: trigger.orderRef }
            }),
          spacingAbsolute: Number((gridDraft.derivation as any).spacing?.absoluteAmount || 0),
          assetType: gridAssetType(position.asset.type),
          market: gridMarket(position.asset.exchange),
          now: startedAt,
        })
        const buybackChange = gridChange(previousBuybackPlan, buybackDraft)
        const buybackValidUntil = buybackDraft.constraints.validUntil ? new Date(buybackDraft.constraints.validUntil) : null
        const buybackPlan = await prisma.gridPlan.create({
          data: {
            userId: review.userId,
            dailyReviewRunId: review.id,
            assetId: position.assetId,
            strategyVersionId: resolvedDowntrend?.sourceStrategyVersionId || applicable?.version.id || null,
            previousPlanId: previousBuybackPlan?.id || null,
            mode: buybackDraft.mode,
            status: buybackDraft.status,
            summary: buybackDraft.summary,
            constraintsJson: JSON.stringify({ ...buybackDraft.constraints, derivation: buybackDraft.derivation }),
            changeReasonsJson: JSON.stringify(buybackChange.reasons),
            evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
            validUntil: buybackValidUntil,
            orders: {
              create: buybackDraft.orders.map((order) => ({
                side: order.side,
                level: order.level,
                price: order.price,
                quantity: order.quantity,
                amount: order.amount,
                validUntil: new Date(order.validUntil),
                triggerConditionJson: JSON.stringify(order.triggerCondition),
                rationale: order.rationale,
                conflictStatus: order.conflictStatus,
                evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
                status: order.status,
                events: {
                  create: {
                    idempotencyKey: `proposed:${review.id}:conditional:${order.side}:${order.level}`,
                    eventType: 'proposed',
                    quantity: order.quantity,
                    price: order.price,
                    sourceType: 'system',
                    sourceRef: `daily_review:${review.id}`,
                    evidenceRefsJson: JSON.stringify(materialChange.evidenceRefs),
                    metadataJson: JSON.stringify({ initialStatus: order.status, conditional: true }),
                    occurredAt: startedAt,
                  },
                },
              })),
            },
          },
          include: { orders: true },
        })
        const marketValue = valueBasedHolding ? Number(position.marketValue || 0) : position.quantity * trend.quote.price
        await prisma.$transaction([
          prisma.marketSnapshot.create({
            data: {
              assetId: position.assetId,
              dailyReviewRunId: review.id,
              capturedAt: startedAt,
              price: trend.quote.price,
              currency: trend.currency,
              source: trend.quote.source,
              confidenceScore: marketConfidence,
              dayChangePct: trend.quote.changePercent,
              technicalJson: JSON.stringify({ indicators: trend.indicators, chart: trend.chart, warnings: trend.warnings }),
              valuationJson: JSON.stringify(positionAdvice.factSet.fundamental || {}),
            },
          }),
          prisma.positionSnapshot.create({
            data: {
              userId: review.userId,
              positionId: position.id,
              assetId: position.assetId,
              dailyReviewRunId: review.id,
              capturedAt: startedAt,
              quantity: position.quantity,
              avgCost: position.avgCost,
              currentPrice: valueBasedHolding ? position.currentPrice : trend.quote.price,
              marketValue,
              costBasis: valueBasedHolding ? position.costBasis : position.quantity * position.avgCost,
              valuationBasis: position.valuationBasis,
              sourcePayloadJson: position.sourcePayloadJson,
              actualWeightPct: totalValue > 0 ? marketValue / totalValue * 100 : null,
            },
          }),
        ])
        assetReviews.push({
          assetId: position.assetId,
          symbol: position.asset.symbol,
          name: position.asset.name,
          position: { quantity: position.quantity, avgCost: position.avgCost, marketValue, valuationBasis: position.valuationBasis, weightPct: totalValue > 0 ? marketValue / totalValue * 100 : null },
          trend,
          marketConfidence,
          recommendation: positionAdvice.advice,
          evidenceMode,
          evidenceWarnings: evidenceWarning ? [evidenceWarning] : [],
          fundamentalAndNews: materialChange,
          valuationContext: valueContext,
          grid: {
            id: gridPlan.id,
            strategyVersionId: resolvedDowntrend?.sourceStrategyVersionId || applicable?.version.id || null,
            strategySource: downtrendConfig
              ? resolvedDowntrend?.source === 'active_strategy_version' ? 'active_downtrend_strategy_version' : 'legacy_strategy_state_compatibility'
              : strategySource,
            templateId: downtrendConfig?.templateId || config.templateId,
            mode: gridPlan.mode,
            status: gridPlan.status,
            summary: gridPlan.summary,
            orders: gridPlan.orders.map((order) => {
              const trigger = parseJson<any>(order.triggerConditionJson, {})
              return {
                ...order,
                orderRole: trigger.orderRole || null,
                parentOrderRef: trigger.parentOrderRef || null,
                activationStatus: trigger.activationStatus || order.status,
                effectiveStatus: trigger.effectiveStatus || trigger.activationStatus || order.status,
                effectiveDisposition: trigger.effectiveDisposition || null,
                blockers: trigger.blockers || (trigger.blocker ? [trigger.blocker] : []),
                distanceAtr: trigger.reachability?.distanceAtr ?? null,
                marketableNow: trigger.marketableNow === true,
                quoteGate: trigger.quote || null,
                triggerCondition: trigger,
                pauseRule: trigger.pauseRule || null,
              }
            }),
            constraints: gridDraft.constraints,
            derivation: gridDraft.derivation,
            sideBlockers: gridDraft.sideBlockers,
            blockers: gridDraft.blockers,
            strategyFreshness: downtrendConfig ? {
              status: resolvedDowntrend?.source === 'legacy_strategy_state' ? 'runtime_reconciled' : 'fresh',
              source: resolvedDowntrend?.source || null,
              currentQuantity: position.quantity,
              derivedAllocation: (gridDraft.derivation as any)?.allocation || null,
              candidateAutoActivationAllowed: false,
            } : null,
            reanchorEvaluation,
            adjustment: change,
          },
          buybackGrid: {
            id: buybackPlan.id,
            parentGridPlanId: gridPlan.id,
            strategyVersionId: applicable?.version.id || null,
            strategySource,
            templateId: config.templateId,
            mode: buybackPlan.mode,
            status: buybackPlan.status,
            summary: buybackPlan.summary,
            orders: buybackPlan.orders,
            constraints: buybackDraft.constraints,
            derivation: buybackDraft.derivation,
            blockers: buybackDraft.blockers,
            adjustment: buybackChange,
          },
        })
      } catch (error) {
        errors.push({ assetId: position.assetId, symbol: position.asset.symbol, message: error instanceof Error ? error.message : String(error) })
      }
      if (review.operationId) {
        const progress = positions.length > 0 ? Math.min(85, 10 + Math.round((index + 1) / positions.length * 70)) : 85
        await prisma.operation.update({ where: { id: review.operationId }, data: { progressPct: progress, progressMessage: `已分析 ${index + 1}/${positions.length} 个持仓` } })
      }
    }

    const portfolioBudgetCompilation = compileVolatilityPortfolioBudget(assetReviews, {
      principalLimit: initialImmediateBuyBudget,
      cashSpendLimit,
    })
    assetReviews.splice(0, assetReviews.length, ...portfolioBudgetCompilation.assets)
    remainingImmediateBuyBudget = portfolioBudgetCompilation.summary.remainingPrincipalBudget
    const safetyPersistenceUpdates = assetReviews
      .filter((asset) => asset.grid?.mode === 'downtrend_defensive')
      .flatMap((asset) => {
        asset.grid.derivation = {
          ...(asset.grid.derivation || {}),
          portfolioBudgetCompilation: portfolioBudgetCompilation.summary,
        }
        const planUpdate = prisma.gridPlan.update({
          where: { id: asset.grid.id },
          data: {
            constraintsJson: JSON.stringify({
              ...(asset.grid.constraints || {}),
              derivation: asset.grid.derivation,
              sideBlockers: asset.grid.sideBlockers,
              portfolioBudgetCompilation: portfolioBudgetCompilation.summary,
            }),
          },
        })
        const orderUpdates = (asset.grid.orders || []).map((order: any) => prisma.gridOrderDraft.update({
          where: { id: order.id },
          data: {
            status: order.activationStatus || order.status,
            conflictStatus: order.conflictStatus || 'none',
            triggerConditionJson: JSON.stringify(order.triggerCondition || {}),
          },
        }))
        return [planUpdate, ...orderUpdates]
      })
    if (safetyPersistenceUpdates.length > 0) await prisma.$transaction(safetyPersistenceUpdates)

    const reanchorSuggestionSymbols = new Set<string>(singleConfirmationMode ? reanchorCandidates.map((candidate: any) => String(candidate.symbol)) : [])
    const portfolioReanchorBlocked = reanchorCandidates.length > 0 && !singleConfirmationMode
    if (portfolioReanchorBlocked) {
      for (const asset of assetReviews) {
        asset.grid.status = 'blocked_reanchor'
        asset.grid.blockers = [...new Set([...(asset.grid.blockers || []), 'portfolio_reanchor_confirmation_required'])]
        asset.grid.orders = (asset.grid.orders || []).map((order: any) => ({
          ...order,
          actionability: 'blocked_reanchor',
          conflictStatus: 'portfolio_reanchor_gate',
        }))
        asset.buybackGrid.status = 'blocked_reanchor'
        asset.buybackGrid.blockers = [...new Set([...(asset.buybackGrid.blockers || []), 'portfolio_reanchor_confirmation_required'])]
        asset.buybackGrid.orders = (asset.buybackGrid.orders || []).map((order: any) => ({
          ...order,
          actionability: 'blocked_reanchor',
          conflictStatus: 'portfolio_reanchor_gate',
        }))
      }
      await prisma.$transaction([
        prisma.gridPlan.updateMany({ where: { dailyReviewRunId: review.id }, data: { status: 'blocked_reanchor' } }),
        prisma.gridOrderDraft.updateMany({
          where: { gridPlan: { dailyReviewRunId: review.id } },
          data: { status: 'blocked_reanchor', conflictStatus: 'portfolio_reanchor_gate' },
        }),
      ])
    } else {
      for (const asset of assetReviews) {
        const rejected = rejectedReanchorSymbols.has(asset.symbol)
        const suggested = reanchorSuggestionSymbols.has(asset.symbol)
        if (suggested) {
          asset.grid.status = 'observe_only_reanchor_suggestion'
          asset.grid.blockers = [...new Set([...(asset.grid.blockers || []), 'reanchor_suggestion_not_auto_activated'])]
          asset.grid.orders = (asset.grid.orders || []).map((order: any) => ({ ...order, status: 'dormant', activationStatus: 'dormant', actionability: 'conditional_reanchor_suggestion', conflictStatus: 'reanchor_suggestion' }))
          asset.buybackGrid.status = 'observe_only_reanchor_suggestion'
          asset.buybackGrid.blockers = [...new Set([...(asset.buybackGrid.blockers || []), 'reanchor_suggestion_not_auto_activated'])]
          asset.buybackGrid.orders = (asset.buybackGrid.orders || []).map((order: any) => ({ ...order, status: 'dormant', activationStatus: 'dormant', actionability: 'conditional_reanchor_suggestion', conflictStatus: 'reanchor_suggestion' }))
        } else if (rejected) {
          asset.grid.status = 'observe_only_reanchor_rejected'
          asset.grid.blockers = [...new Set([...(asset.grid.blockers || []), 'reanchor_candidate_rejected_for_this_continuation'])]
          asset.grid.orders = (asset.grid.orders || []).map((order: any) => ({ ...order, actionability: 'blocked_reanchor_rejected' }))
          asset.buybackGrid.status = 'observe_only_reanchor_rejected'
          asset.buybackGrid.blockers = [...new Set([...(asset.buybackGrid.blockers || []), 'reanchor_candidate_rejected_for_this_continuation'])]
          asset.buybackGrid.orders = (asset.buybackGrid.orders || []).map((order: any) => ({ ...order, actionability: 'blocked_reanchor_rejected' }))
        } else {
          asset.grid.orders = (asset.grid.orders || []).map((order: any) => ({
            ...order,
            actionability: (order.activationStatus || order.status) === 'manual_confirmation_required'
              ? 'manual_confirmation_required'
              : ['active', 'proposed'].includes(order.activationStatus || order.status || 'proposed')
                ? 'actionable'
                : 'conditional',
          }))
        }
      }
      if (rejectedReanchorSymbols.size > 0) {
        await prisma.$transaction([
          prisma.gridPlan.updateMany({
            where: { dailyReviewRunId: review.id, asset: { symbol: { in: [...rejectedReanchorSymbols] } } },
            data: { status: 'observe_only_reanchor_rejected' },
          }),
          prisma.gridOrderDraft.updateMany({
            where: { gridPlan: { dailyReviewRunId: review.id, asset: { symbol: { in: [...rejectedReanchorSymbols] } } } },
            data: { status: 'blocked_reanchor_rejected', conflictStatus: 'reanchor_candidate_rejected' },
          }),
        ])
      }
      if (reanchorSuggestionSymbols.size > 0) {
        await prisma.$transaction([
          prisma.gridPlan.updateMany({
            where: { dailyReviewRunId: review.id, asset: { symbol: { in: [...reanchorSuggestionSymbols] } } },
            data: { status: 'observe_only_reanchor_suggestion' },
          }),
          prisma.gridOrderDraft.updateMany({
            where: { gridPlan: { dailyReviewRunId: review.id, asset: { symbol: { in: [...reanchorSuggestionSymbols] } } } },
            data: { status: 'dormant', conflictStatus: 'reanchor_suggestion' },
          }),
        ])
      }
    }

    const reconciliationForReport = (portfolioReanchorBlocked || automaticReanchors.length > 0) && reconciliation
      ? (() => {
          const next = structuredClone(reconciliation)
          const symbols = new Set([...reanchorCandidates, ...automaticReanchors].map((candidate: any) => String(candidate.symbol)))
          const proposed = next.proposedOrders || { retained: [], cancelCandidates: [], addCandidates: [], blocked: [] }
          const staleRetained = (proposed.retained || []).filter((order: any) => symbols.has(String(order.symbol)))
          const staleAdds = (proposed.addCandidates || []).filter((order: any) => symbols.has(String(order.symbol)))
          proposed.retained = (proposed.retained || []).filter((order: any) => !symbols.has(String(order.symbol)))
          proposed.addCandidates = (proposed.addCandidates || []).filter((order: any) => !symbols.has(String(order.symbol)))
          proposed.cancelCandidates = [
            ...(proposed.cancelCandidates || []),
            ...staleRetained.map((order: any) => ({
              ...order,
              reason: 'fixed_anchor_reanchor_required_existing_order_must_be_manually_cancelled_or_replaced',
              sourceStatus: 'stale_auditable_not_copyable',
            })),
          ]
          proposed.blocked = [
            ...(proposed.blocked || []),
            ...staleAdds.map((order: any) => ({
              ...order,
              reason: 'fixed_anchor_reanchor_required_old_proposal_blocked',
              sourceStatus: 'stale_auditable_not_copyable',
            })),
          ]
          next.proposedOrders = proposed
          next.reconciliationDifferences = [
            ...(next.reconciliationDifferences || []),
            {
              scope: 'fixed_anchor_reanchor',
              severity: portfolioReanchorBlocked ? 'blocking' : 'warning',
              symbols: [...symbols],
              message: '固定网格已触发重锚门禁：旧价格仅供审计，现存匹配委托列入人工撤销/替换候选，旧新增方案不得复制。',
              action: portfolioReanchorBlocked ? 'decide_every_reanchor_candidate_then_rerun' : 'review_new_drafts_and_manually_amend_existing_orders',
            },
          ]
          return next
        })()
      : reconciliation

    const latestPoolDate = await prisma.dividendLowVolDaily.findFirst({
      where: { userId: review.userId },
      orderBy: { tradeDate: 'desc' },
      select: { tradeDate: true },
    })
    const poolCandidates = latestPoolDate ? await prisma.dividendLowVolDaily.findMany({
      where: { userId: review.userId, tradeDate: latestPoolDate.tradeDate },
      orderBy: { evidenceAdjustedScore: 'desc' },
      take: 5,
    }) : []
    const candidates = [
      ...assetReviews.map((item) => ({
        symbol: item.symbol,
        name: item.name,
        source: 'holding',
        action: item.recommendation.action,
        confidence: item.recommendation.confidence,
        reason: item.fundamentalAndNews.level === 'material'
          ? '基本面或消息面达到重大变化复核阈值'
          : item.fundamentalAndNews.level === 'insufficient'
            ? '基本面或消息面证据不足'
            : item.grid.blockers.length > 0
              ? `网格受限：${item.grid.blockers.join('、')}`
              : '当前持仓例行关注',
        evidenceStatus: item.fundamentalAndNews.evidenceRefs.length > 0
          ? item.fundamentalAndNews.level === 'insufficient' ? 'partial' : 'available'
          : 'insufficient',
        evidenceRefs: item.fundamentalAndNews.evidenceRefs,
      })),
      ...(brokerWorkflow ? [] : poolCandidates.filter((candidate) => !assetReviews.some((item) => item.symbol === candidate.symbol)).map((candidate) => ({
        evidenceRefs: parseJson<string[]>(candidate.evidenceRefsJson, []),
        blockedReasons: parseJson<string[]>(candidate.blockedReasonsJson, []),
        dataGaps: parseJson<string[]>(candidate.dataGapSummaryJson, []),
        symbol: candidate.symbol,
        name: candidate.name,
        source: 'dividend_low_vol_candidate_pool',
        disposition: candidate.disposition,
        evidenceAdjustedScore: candidate.evidenceAdjustedScore,
        reason: `红利低波候选池：${candidate.disposition}`,
        evidenceStatus: parseJson<string[]>(candidate.evidenceRefsJson, []).length === 0
          ? 'insufficient'
          : parseJson<string[]>(candidate.dataGapSummaryJson, []).length > 0 ? 'partial' : 'available',
      }))),
    ].sort((left: any, right: any) => {
      const rank = (item: any) => item.reason?.includes('重大') ? 0
        : item.reason?.includes('证据不足') ? 1
          : item.reason?.includes('网格受限') ? 2
            : 3
      return rank(left) - rank(right)
    }).slice(0, brokerWorkflow ? 4 : Math.max(5, assetReviews.length))
    const materialAssets = assetReviews.filter((item) => item.fundamentalAndNews.level === 'material')
    const insufficientAssets = assetReviews.filter((item) => item.fundamentalAndNews.level === 'insufficient')
    const evidenceStrategyAssessment = materialAssets.length > 0
      ? {
          status: 'needs_review',
          conclusion: `${materialAssets.length} 个持仓出现重大事实变化，原策略需要人工复核。`,
          reasons: materialAssets.map((item) => `${item.symbol}：${item.fundamentalAndNews.reasons.join('；')}`),
        }
      : insufficientAssets.length > 0
        ? {
            status: 'evidence_insufficient',
            conclusion: `${insufficientAssets.length} 个持仓证据不足，暂不据此调整原策略。`,
            reasons: insufficientAssets.map((item) => `${item.symbol}：基本面或消息面证据不足`),
          }
        : {
            status: 'maintain',
            conclusion: '未识别出足以改变原策略的重大事实，继续按现有研究计划观察。',
            reasons: ['本轮事实变化未达到重大变化阈值。'],
          }
    const strategyAssessment = brokerWorkflow && !reconciliation?.readiness?.requiredInputsReady
      ? {
          status: 'reconciliation_required',
          conclusion: '行情与基本面研究可继续，但最新资金持仓和近期成交尚未完成对账，全部拟单保持阻断。',
          reasons: (reconciliation?.reconciliationDifferences || [])
            .filter((item: any) => item.severity === 'blocking')
            .map((item: any) => item.message),
          evidenceAssessment: evidenceStrategyAssessment,
        }
      : evidenceStrategyAssessment
    const deterministicStatus = errors.length === 0 ? 'completed' : assetReviews.length > 0 ? 'partial' : 'failed'
    const relativeRotation = brokerWorkflow
      ? await (async () => {
          const refresh = await withTimeout(
            portfolioRelativeRotationService.refresh(review.userId),
            Math.max(60_000, assetTimeoutMs * 2),
            'daily_review_relative_rotation_refresh_timeout',
          ).catch((error) => ({
            schemaVersion: 'fams.relative_rotation.portfolio_refresh.v1',
            status: 'partial',
            error: error instanceof Error ? error.message : String(error),
          }))
          const report = await withTimeout(
            portfolioRelativeRotationService.getReport(review.userId, { frequency: 'daily', years: 1, now: startedAt }),
            Math.max(10_000, assetTimeoutMs),
            'daily_review_relative_rotation_timeout',
          )
          return { ...report, refresh }
        })().catch((error) => ({
          schemaVersion: 'fams.relative_rotation.portfolio.v1',
          frequency: 'daily',
          status: 'unavailable',
          groups: [],
          error: error instanceof Error ? error.message : String(error),
        }))
      : null
    const decisionSummary = {
      ...buildDecisionSummary(assetReviews, strategyAssessment),
      ...(oneClickContext ? {
        portfolioActionSummary: {
          account: 'alipay',
          sourceSnapshot: oneClickContext.sourceSnapshot || null,
          allocation: oneClickContext.allocation || null,
          tradeDrafts: oneClickContext.tradeDrafts || [],
          recentLedger: oneClickContext.recentLedger || null,
          relativeRotation: oneClickContext.relativeRotation || null,
          executionBoundary: oneClickContext.executionBoundary || null,
        },
      } : {}),
    }
    if (review.operationId) {
      await prisma.operation.update({
        where: { id: review.operationId },
        data: { progressPct: 90, progressMessage: '正在生成一次性证据汇总' },
      })
    }
    const llmSynthesis = await dailyReviewSynthesisService.synthesize({
      strategyAssessment,
      decisionSummary,
      attentionCandidates: candidates,
      assets: assetReviews,
      portfolioComparison: oneClickContext?.portfolioComparison || null,
    })
    const llmGate = {
      required: requireLlmSuccess,
      passed: llmSynthesis.status === 'available',
      status: llmSynthesis.status,
      source: llmSynthesis.source,
      attemptCount: llmSynthesis.attemptCount,
      failureCode: llmSynthesis.failureCode,
    }
    const llmRequiredFailure = requireLlmSuccess && !llmGate.passed
    const comparisonIncomplete = Boolean(oneClickContext && oneClickContext.portfolioComparison?.status !== 'completed')
    const status = llmRequiredFailure
      ? 'failed'
      : portfolioReanchorBlocked && deterministicStatus !== 'failed'
        ? 'awaiting_reanchor_confirmation'
        : comparisonIncomplete && deterministicStatus === 'completed' ? 'partial' : deterministicStatus
    const finalOneClickContext = oneClickContext ? {
      ...oneClickContext,
      readyForHumanReview: !llmRequiredFailure,
      draftAvailability: llmRequiredFailure ? 'blocked_by_strict_llm_gate' : 'manual_confirmation_required',
      tradeDrafts: Array.isArray(oneClickContext.tradeDrafts)
        ? oneClickContext.tradeDrafts.map((draft: any) => ({
            ...draft,
            currentState: llmRequiredFailure ? 'blocked_by_strict_llm_gate' : draft.currentState,
          }))
        : [],
    } : null
    const completedAt = new Date()
    const downgradedRiskItems: any[] = assetReviews.flatMap((asset: any) => (asset.grid?.orders || []).flatMap((order: any) => {
      const state = order.activationStatus || order.status
      if (['active', 'proposed'].includes(state)) return []
      const blockers = [...new Set([
        ...(Array.isArray(order.triggerCondition?.blockers) ? order.triggerCondition.blockers : []),
        order.triggerCondition?.blocker,
        order.conflictStatus && order.conflictStatus !== 'none' ? order.conflictStatus : null,
      ].filter(Boolean))]
      return [{
        symbol: asset.symbol,
        name: asset.name,
        originalAction: order.side,
        level: order.level,
        price: order.price,
        currentState: state || 'dormant',
        actionable: false,
        reasons: blockers.length > 0 ? blockers : ['non_active_strategy_condition'],
      }]
    }))
    for (const candidate of reanchorCandidates) downgradedRiskItems.push({
      symbol: candidate.symbol,
      name: candidate.name,
      originalAction: 'reanchor',
      level: null,
      price: candidate.latestCompletedClose?.price ?? null,
      currentState: singleConfirmationMode ? 'suggestion_only' : 'awaiting_confirmation',
      actionable: false,
      reasons: [singleConfirmationMode ? 'reanchor_suggestion_not_auto_activated' : 'portfolio_reanchor_confirmation_required'],
    })
    const riskConclusion = {
      status: downgradedRiskItems.length > 0 ? 'attention_required' : 'clear',
      summary: downgradedRiskItems.length > 0
        ? `共有 ${downgradedRiskItems.length} 项风险已降级为不可执行，详见 items；本次不会静默激活。`
        : '无已降级风险项。',
      items: downgradedRiskItems,
    }
    let report = {
      schemaVersion: brokerWorkflow ? 'fams.daily-portfolio-review.v3' : 'fams.daily-portfolio-review.v2',
      reviewId: review.id,
      generatedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      sessionType: review.sessionType,
      triggerSource: review.triggerSource,
      portfolio: {
        totalValue,
        cashBudget,
        positions: positions.length,
        reviewedAssets: assetReviews.length,
        pricing: portfolioPricing,
        immediateBuyBudget: {
          cashFloorPercent: portfolioCashFloorPercent,
          initial: Number(initialImmediateBuyBudget.toFixed(2)),
          used: portfolioBudgetCompilation.summary.activeBuyPrincipal,
          remaining: Number(remainingImmediateBuyBudget.toFixed(2)),
          cashSpendLimit: Number(cashSpendLimit.toFixed(2)),
          feeReserve: portfolioBudgetCompilation.summary.feeReserve,
          immediateCashCommitment: portfolioBudgetCompilation.summary.immediateCashCommitment,
          compilation: portfolioBudgetCompilation.summary,
          conditionalBuybackExcludedUntilParentFill: true,
        },
      },
      strategy: {
        activeStrategyVersionIds: [
          ...activeConfigs.map((item) => item.version.id).filter(id => !automaticReanchors.some(event => event.activation.sourceVersionId === id)),
          ...[...resolvedDowntrendConfigs.values()].flatMap((item: any) => item.sourceStrategyVersionId ? [item.sourceStrategyVersionId] : []),
        ],
        fallback: activeConfigs.length === 0
          ? brokerWorkflow ? ['observe_only_v1'] : ['mean_reversion_atr_v1', 'cost_support_v1']
          : null,
        assessment: strategyAssessment,
      },
      assets: assetReviews,
      manualOrderDrafts: buildManualOrderDrafts(assetReviews, reconciliationForReport, [...reanchorCandidates, ...automaticReanchors]),
      attentionCandidates: candidates,
      decisionSummary,
      riskConclusion,
      reanchorGate: {
        schemaVersion: 'fams.reanchor-gate.v1',
        state: portfolioReanchorBlocked ? 'awaiting_confirmation' : reanchorCandidates.length > 0 ? 'suggestions_only' : automaticReanchors.length > 0 ? 'auto_activated' : 'clear',
        scope: 'portfolio',
        rulesVersion: AUTOMATIC_REANCHOR_POLICY,
        ordersActionable: !portfolioReanchorBlocked && reanchorCandidates.length === 0,
        requiresAdditionalConfirmation: portfolioReanchorBlocked,
        candidateAutoActivationAllowed: singleConfirmationMode && review.userId === 'default',
        automaticReanchors,
        notifications: automaticReanchors.map(event => event.activation),
        previousAutomaticNotifications,
        candidates: reanchorCandidates,
        rejectedSymbols: [...rejectedReanchorSymbols],
      },
      llmSynthesis,
      llmGate,
      oneClickWorkflow: finalOneClickContext,
      reconciliation: reconciliationForReport,
      relativeRotation,
      errors,
      executionBoundary: {
        planDraftOnly: true,
        formalTradingUnlocked: false,
        autoTradeUnlocked: false,
        canCreateOrder: false,
        orderCreateAllowed: false,
      },
      disclaimer: '本结果是研究与人工计划草案，不构成投资建议，不会向券商创建或提交订单。',
    }
    const adviceInput = await prisma.adviceInputSnapshot.create({
      data: {
        userId: review.userId,
        capturedAt: startedAt,
        portfolioSnapshotJson: JSON.stringify(report.portfolio),
        positionSnapshotJson: JSON.stringify(assetReviews.map((item) => item.position)),
        marketSnapshotJson: JSON.stringify(assetReviews.map((item) => ({ assetId: item.assetId, trend: item.trend }))),
        constraintsJson: JSON.stringify(report.executionBoundary),
        promptVersion: brokerWorkflow ? 'daily-portfolio-review.v3' : 'daily-portfolio-review.v2',
      },
    })
    const advice = await prisma.advice.create({
      data: {
        userId: review.userId,
        adviceInputSnapshotId: adviceInput.id,
        generatedAt: startedAt,
        schemaVersion: brokerWorkflow ? 'daily-portfolio-review.v3' : 'daily-portfolio-review.v2',
        summaryText: `${review.sessionType === 'open' ? '开盘后' : review.sessionType === 'pre_close' ? '收盘前' : '手动'}复盘：完成 ${assetReviews.length}/${positions.filter((item) => item.asset.type !== 'cash').length} 个资产分析。`,
        disclaimerText: report.disclaimer,
        inputSnapshotJson: JSON.stringify({ reviewId: review.id, previousRunId: review.previousRunId }),
        recommendationJson: JSON.stringify({ assets: assetReviews.map((item) => ({ assetId: item.assetId, recommendation: item.recommendation, grid: item.grid, buybackGrid: item.buybackGrid })), candidates, oneClickWorkflow: finalOneClickContext }),
        rationaleText: '基于当前持仓、最近30个完整交易日收盘价、MA5/MA10/MA30、已有基本面与消息面证据及已激活策略版本生成。',
        status: llmRequiredFailure || portfolioReanchorBlocked ? 'blocked' : 'proposed',
      },
    })
    const oneClickDrafts = Array.isArray(report.oneClickWorkflow?.tradeDrafts) ? report.oneClickWorkflow.tradeDrafts : []
    if (oneClickDrafts.length > 0) {
      const assetBySymbol = new Map(positions.map((position) => [position.asset.symbol, position.assetId]))
      const adviceActions = await Promise.all(oneClickDrafts.map((draft: any) => prisma.adviceAction.create({
        data: {
          adviceId: advice.id,
          assetId: assetBySymbol.get(String(draft.symbol)) || null,
          actionType: String(draft.action || 'hold'),
          suggestedAmount: Number(draft.firstTrancheAmount) || null,
          confidence: draft.currentState === 'manual_confirmation_required' ? 0.85 : 0.7,
          reason: String(draft.reason || draft.title || ''),
          status: draft.currentState === 'manual_confirmation_required' ? 'proposed' : 'blocked',
        },
      })))
      report = {
        ...report,
        oneClickWorkflow: {
          ...report.oneClickWorkflow,
          tradeDrafts: oneClickDrafts.map((draft: any, index: number) => ({ ...draft, adviceActionId: adviceActions[index]?.id || null })),
        },
      }
      await prisma.advice.update({
        where: { id: advice.id },
        data: {
          recommendationJson: JSON.stringify({
            assets: assetReviews.map((item) => ({ assetId: item.assetId, recommendation: item.recommendation, grid: item.grid, buybackGrid: item.buybackGrid })),
            candidates,
            oneClickWorkflow: report.oneClickWorkflow,
          }),
        },
      })
    }
    await prisma.alert.create({
      data: {
        userId: review.userId,
        type: 'daily_review',
        title: `${review.sessionType === 'open' ? '开盘后' : review.sessionType === 'pre_close' ? '收盘前' : '手动'}持仓复盘已生成`,
        message: llmRequiredFailure
          ? `确定性复盘已保存，但要求的真实 LLM 汇总未通过：${llmSynthesis.failureCode || llmSynthesis.status}。`
          : portfolioReanchorBlocked
            ? `检测到 ${reanchorCandidates.length} 个固定网格需要重锚决定；全部旧拟单保持阻断，确认或拒绝每个候选后续跑。`
          : status === 'completed' ? `已完成 ${assetReviews.length} 个持仓资产复盘。` : `复盘状态为 ${status}，${errors.length} 个资产需要补充数据。`,
        severity: status === 'completed' ? 'info' : 'warning',
        triggeredAt: completedAt,
      },
    })
    await prisma.$transaction([
      prisma.dailyReviewRun.update({
        where: { id: review.id },
        data: {
          adviceId: advice.id,
          status,
          completedAt: portfolioReanchorBlocked ? null : completedAt,
          strategyVersionIdsJson: JSON.stringify([
            ...activeConfigs.map((item) => item.version.id),
            ...[...resolvedDowntrendConfigs.values()].flatMap((item: any) => item.sourceStrategyVersionId ? [item.sourceStrategyVersionId] : []),
          ]),
          reportJson: JSON.stringify(report),
          dataQualityJson: JSON.stringify({ status, deterministicStatus, reviewedAssets: assetReviews.length, failedAssets: errors.length, errors, llmGate }),
        },
      }),
      ...(review.operationId ? [prisma.operation.update({
        where: { id: review.operationId },
        data: {
          status,
          completedAt: portfolioReanchorBlocked ? null : completedAt,
          progressPct: portfolioReanchorBlocked ? 90 : 100,
          progressCurrent: assetReviews.length,
          progressTotal: positions.filter((item) => item.asset.type !== 'cash').length,
          progressMessage: portfolioReanchorBlocked
            ? `检测到 ${reanchorCandidates.length} 个固定网格需要用户逐项确认，整批拟单已暂停`
            : llmRequiredFailure
            ? '确定性复盘已保存，但要求的真实 LLM 汇总未通过'
            : status === 'completed' ? '每日持仓复盘已完成' : `复盘完成，但有 ${errors.length} 个资产数据不足`,
          resultJson: JSON.stringify({ reviewId: review.id, adviceId: advice.id, status, attentionCandidates: candidates, llmGate, reanchorGate: report.reanchorGate, portfolioComparison: finalOneClickContext?.portfolioComparison || null }),
          errorJson: JSON.stringify({ assetErrors: errors, llmGate }),
          errorSummary: llmRequiredFailure
            ? `要求的真实 LLM 汇总未通过：${llmSynthesis.failureCode || llmSynthesis.status}`
            : errors.length > 0 ? errors.map((item) => `${item.symbol}: ${item.message}`).join('; ') : null,
        },
      })] : []),
    ])
    return this.getReview(review.id, review.userId)
  }

  async getReview(reviewId: string, expectedUserId?: string) {
    const review = await prisma.dailyReviewRun.findUnique({
      where: { id: reviewId },
      include: {
        operation: true,
        advice: { include: { actions: { include: { asset: true, execution: true }, orderBy: { createdAt: 'asc' } } } },
        gridPlans: { select: {
          id: true, userId: true, dailyReviewRunId: true, assetId: true, strategyVersionId: true, previousPlanId: true,
          mode: true, status: true, summary: true, constraintsJson: true, changeReasonsJson: true, evidenceRefsJson: true,
          validUntil: true, createdAt: true, updatedAt: true, asset: true,
          orders: { orderBy: [{ side: 'asc' }, { level: 'asc' }] },
        } },
      },
    })
    if (!review) throw new Error('Daily review run not found')
    if (expectedUserId && review.userId !== expectedUserId) throw new Error('Daily review does not belong to the requested user')
    const report = parseJson<Record<string, any>>(review.reportJson, {})
    const transactionGrade = report?.allocation?.plan?.executionDecisionBindingValid === true
      || report?.oneClickWorkflow?.allocation?.plan?.executionDecisionBindingValid === true
    return {
      ...review,
      advice: projectTradePrecisionForPublic(review.advice, transactionGrade),
      gridPlans: projectTradePrecisionForPublic(review.gridPlans, transactionGrade),
      report: projectReviewReportForPublic(report),
      dataQuality: parseJson(review.dataQualityJson, {}),
      strategyVersionIds: parseJson(review.strategyVersionIdsJson, []),
    }
  }

  async getLatest(userId: string, sessionType?: DailyReviewSession) {
    const review = await prisma.dailyReviewRun.findFirst({
      where: { userId, ...(sessionType ? { sessionType } : {}) },
      orderBy: { generatedAt: 'desc' },
      select: { id: true },
    })
    return review ? this.getReview(review.id, userId) : null
  }

  async listReviews(input: {
    userId: string
    sessionType?: DailyReviewSession
    status?: string
    cursor?: string
    limit?: number
  }) {
    const limit = Math.min(50, Math.max(1, Math.floor(input.limit || 20)))
    const rows = await prisma.dailyReviewRun.findMany({
      where: {
        userId: input.userId,
        ...(input.sessionType ? { sessionType: input.sessionType } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
      orderBy: [{ generatedAt: 'desc' }, { id: 'desc' }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: limit + 1,
      include: { _count: { select: { gridPlans: true, marketSnapshots: true, positionSnapshots: true } } },
    })
    const hasMore = rows.length > limit
    const items = rows.slice(0, limit).map((review) => {
      const report = parseJson<any>(review.reportJson, {})
      const dataQuality = parseJson<any>(review.dataQualityJson, {})
      return {
        id: review.id,
        operationId: review.operationId,
        previousRunId: review.previousRunId,
        sessionType: review.sessionType,
        triggerSource: review.triggerSource,
        status: review.status,
        generatedAt: review.generatedAt,
        completedAt: review.completedAt,
        portfolio: report.portfolio || null,
        strategyAssessment: report.strategy?.assessment || null,
        dataQuality,
        counts: review._count,
      }
    })
    return {
      schemaVersion: 'fams.daily-portfolio-review-list.v1',
      items,
      nextCursor: hasMore ? items.at(-1)?.id || null : null,
      hasMore,
    }
  }

  private async markReviewFailed(reviewId: string, error: unknown) {
    const review = await prisma.dailyReviewRun.findUnique({ where: { id: reviewId }, select: { operationId: true } })
    if (!review) return null
    const completedAt = new Date()
    const message = error instanceof Error ? error.message : String(error)
    await prisma.$transaction([
      prisma.dailyReviewRun.update({
        where: { id: reviewId },
        data: { status: 'failed', completedAt, dataQualityJson: JSON.stringify({ status: 'failed', error: message }) },
      }),
      ...(review.operationId ? [prisma.operation.update({
        where: { id: review.operationId },
        data: {
          status: 'failed',
          completedAt,
          progressPct: 100,
          progressMessage: '每日持仓复盘失败',
          errorSummary: message,
          errorJson: JSON.stringify({ message }),
        },
      })] : []),
    ])
    return null
  }

  async recoverInterruptedReviews() {
    const reviews = await prisma.dailyReviewRun.findMany({
      where: { status: { in: ['queued', 'running'] } },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { id: true, operationId: true, status: true },
    })
    for (const review of reviews) queueMicrotask(() => { void this.executeReview(review.id).catch((error) => this.markReviewFailed(review.id, error)) })
    return { recoveredCount: reviews.length, reviewIds: reviews.map((review) => review.id), operationIds: reviews.flatMap((review) => review.operationId ? [review.operationId] : []) }
  }
}

export const dailyReviewService = new DailyReviewService()
