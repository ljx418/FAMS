import { prisma } from '../../db/prisma.js'
import type { Prisma } from '@prisma/client'
import { ensureUser } from '../../utils/user.js'
import { analysisService } from '../analysis/analysisService.js'
import { ALIPAY_ALLOCATION_STRATEGY, resolveAlipayAllocationStrategy } from '../allocation/alipayAllocationStrategy.js'
import { allocationPolicyService, classifyAlipayBucket, isAlipayPosition } from '../allocation/allocationPolicyService.js'
import { validateFundExposureSnapshotCandidate } from '../allocation/fundExposureSnapshotService.js'
import { PORTFOLIO_EXPOSURE_POLICY_HASH } from '../allocation/portfolioExposureCalculator.js'
import { portfolioAllocationPlanHash, portfolioAllocationPlanService } from '../allocation/portfolioAllocationPlanService.js'
import { portfolioDecisionSnapshotService } from '../allocation/portfolioDecisionSnapshotService.js'
import { dailyReviewSynthesisService, getDailyReviewLlmReadiness } from './dailyReviewSynthesisService.js'
import { dailyReviewService, type DailyReviewSession } from './dailyReviewService.js'
import { alipayResearchWorkflowService } from './alipayResearchWorkflowService.js'
import { holdingsHistoryPreheatService } from '../market-data/holdingsHistoryPreheatService.js'
import { isHistoryDecisionUsable } from '../market-data/completedSessionFreshness.js'
import { portfolioRelativeRotationService } from '../relative-rotation/portfolioRelativeRotationService.js'
import { gridStrategyService } from '../strategy/gridStrategyService.js'

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  try {
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

const retryReviewInclude = { operation: true, advice: true } as const
type RetryReview = Prisma.DailyReviewRunGetPayload<{ include: typeof retryReviewInclude }>
type RetryDb = Prisma.TransactionClient
type RetryFailure = 'inputs_changed' | 'confirmation_expired' | 'confirmation_required'
  | 'retry_conflict' | 'retry_unavailable' | 'review_not_found' | 'market_data_not_ready'

class RetryError extends Error {
  readonly statusCode: number

  constructor(readonly code: RetryFailure, cause?: unknown) {
    super(code, { cause })
    this.statusCode = code === 'review_not_found' ? 404 : code === 'retry_unavailable' ? 503
      : code === 'market_data_not_ready' ? 422 : 409
  }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const orderedIds = (ids: string[]) => [...ids].sort()

function assertRetryInput(condition: unknown): asserts condition {
  if (!condition) throw new RetryError('inputs_changed')
}

function checkRunConfirmation(context: any, now: Date) {
  const confirmation = context.singleConfirmation
  if (context.singleConfirmationMode !== true && confirmation == null) return
  if (!confirmation || typeof confirmation.confirmedBy !== 'string' || !confirmation.confirmedBy.trim()
    || typeof confirmation.checkHash !== 'string' || !confirmation.checkHash.trim()) {
    throw new RetryError('confirmation_required')
  }
  const confirmedAt = Date.parse(confirmation.confirmedAt)
  if (!Number.isFinite(confirmedAt) || confirmedAt > now.getTime() || now.getTime() - confirmedAt > 15 * 60_000) {
    throw new RetryError('confirmation_expired')
  }
}

const retryDefaults = {
  db: prisma,
  now: () => new Date(),
  synthesize: (input: Parameters<typeof dailyReviewSynthesisService.synthesize>[0]) => dailyReviewSynthesisService.synthesize(input),
  llmReady: () => getDailyReviewLlmReadiness().enabled,
  revalidateHistory: (input: Parameters<typeof holdingsHistoryPreheatService.revalidateDecision>[0]) =>
    holdingsHistoryPreheatService.revalidateDecision(input),
  readBenchmark: (db: RetryDb, now: Date) => portfolioRelativeRotationService.getAllocationBenchmarkProofUsing(db, now),
  getReview: (reviewId: string, userId: string) => dailyReviewService.getReview(reviewId, userId),
}

export class AlipayOneClickReviewService {
  private readonly retry: typeof retryDefaults

  constructor(retry: Partial<typeof retryDefaults> = {}) {
    this.retry = { ...retryDefaults, ...retry }
  }

  private async ensureAdviceActions(db: RetryDb, adviceId: string, report: any) {
    const drafts = report.oneClickWorkflow.tradeDrafts
    assertRetryInput(Array.isArray(drafts))
    if (drafts.length === 0) return report
    const [assets, existingActions] = await Promise.all([
      db.asset.findMany({ where: { symbol: { in: drafts.map((draft: any) => String(draft.symbol)) } } }),
      db.adviceAction.findMany({ where: { adviceId }, include: { execution: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    ])
    const assetBySymbol = new Map(assets.map((asset) => [asset.symbol, asset.id]))
    const boundIds = new Set<string>()
    const boundDrafts = []
    for (const draft of drafts) {
      const assetId = assetBySymbol.get(String(draft.symbol)) || null
      const actionType = String(draft.action || 'hold')
      const reason = String(draft.reason || draft.title || '')
      const matches = (action: typeof existingActions[number]) =>
        !boundIds.has(action.id) && action.assetId === assetId && action.actionType === actionType
      const bound = existingActions.find((action) => action.id === draft.adviceActionId)
      if (bound) assertRetryInput(matches(bound))
      assertRetryInput(!existingActions.some((action) => !boundIds.has(action.id)
        && action.actionType === actionType && action.reason === reason
        && action.assetId === null && assetId !== null))
      const existing = existingActions.find((action) => action.id === draft.adviceActionId && matches(action))
        || existingActions.find((action) => matches(action) && (assetId !== null || action.reason === reason))
      const status = report.oneClickWorkflow.readyForHumanReview === true && draft.currentState === 'manual_confirmation_required'
        ? 'proposed' : 'blocked'
      const suggestedAmount = Number(draft.firstTrancheAmount) || null
      let actionId: string
      if (existing) {
        actionId = existing.id
        if (!existing.execution && !existing.executedAt && ['proposed', 'blocked'].includes(existing.status)
          && (existing.status !== status || existing.suggestedAmount !== suggestedAmount)) {
          await db.adviceAction.update({ where: { id: actionId }, data: { status, suggestedAmount } })
        }
      } else {
        const action = await db.adviceAction.create({ data: {
          adviceId, assetId, actionType, suggestedAmount, reason, status,
          confidence: status === 'proposed' ? 0.85 : 0.7,
        } })
        actionId = action.id
      }
      boundIds.add(actionId)
      boundDrafts.push({ ...draft, adviceActionId: actionId })
    }
    return {
      ...report,
      oneClickWorkflow: { ...report.oneClickWorkflow, tradeDrafts: boundDrafts },
    }
  }

  private async readRetryAccount(db: RetryDb, review: RetryReview, context: any, report: any, now: Date) {
    const { sourceSnapshot, currentPortfolio } = context
    assertRetryInput(sourceSnapshot?.captureId && currentPortfolio?.portfolioExposureSnapshotId
      && currentPortfolio.exposureInputHash && review.portfolioExposureSnapshotId === currentPortfolio.portfolioExposureSnapshotId)
    const [user, capture, openPositions, exposure, ledger, gridVersions] = await Promise.all([
      db.user.findUnique({ where: { id: review.userId }, select: { settings: true } }),
      db.screenshotCapture.findFirst({
        where: { userId: review.userId, documentType: 'fund_portfolio', status: { in: ['confirmed', 'partially_confirmed'] } },
        select: { id: true, confirmedAt: true, capturedAt: true, status: true, confirmedBy: true, sha256: true,
          rows: { where: { status: 'confirmed' }, orderBy: { rowIndex: 'asc' },
            select: { id: true, assetId: true, rowType: true, rowIndex: true, fieldsJson: true, updatedAt: true } } },
        orderBy: [{ confirmedAt: 'desc' }, { createdAt: 'desc' }],
      }),
      db.position.findMany({ where: { userId: review.userId, status: 'open' }, orderBy: { id: 'asc' }, include: {
        asset: { select: { symbol: true, name: true, type: true, exchange: true, currency: true } },
      } }),
      db.portfolioExposureSnapshot.findFirst({
        where: { id: currentPortfolio.portfolioExposureSnapshotId, userId: review.userId },
      }),
      db.externalFundLedgerEntry.findMany({
        where: { userId: review.userId, accountId: 'alipay' }, include: { asset: { select: { symbol: true } } },
        orderBy: [{ executedAt: 'desc' }, { createdAt: 'desc' }], take: 100,
      }),
      db.strategyVersion.findMany({
        where: { isActive: true, strategy: { userId: review.userId, isActive: true, type: { startsWith: 'grid_' } } },
        select: { id: true, versionBundleJson: true, auditHash: true, activatedAt: true }, orderBy: { id: 'asc' },
      }),
    ])
    assertRetryInput(user && capture && capture.id === sourceSnapshot.captureId
      && (capture.confirmedAt?.toISOString() || null) === sourceSnapshot.confirmedAt
      && (capture.capturedAt?.toISOString() || null) === sourceSnapshot.capturedAt
      && capture.rows.every((row) => row.updatedAt <= review.generatedAt))
    const account = capture.rows.find((row) => row.rowType === 'account_summary')
    const accountFields = parseJson<Record<string, any>>(account?.fieldsJson, {})
    const holdingRows = capture.rows.filter((row) => row.rowType === 'holding')
    const holdingTotal = holdingRows.reduce((sum, row) => sum + (Number(parseJson<any>(row.fieldsJson, {}).marketValue) || 0), 0)
    const statedTotal = Number(accountFields.totalAssets)
    const availableCash = Number(accountFields.availableCash)
    assertRetryInput(account && holdingRows.length > 0 && holdingRows.length === sourceSnapshot.holdingRows
      && (accountFields.asOfDate || null) === sourceSnapshot.asOfDate
      && money(holdingTotal) === sourceSnapshot.holdingTotal
      && (Number.isFinite(availableCash) ? money(availableCash) : null) === sourceSnapshot.availableCash
      && Number.isFinite(statedTotal) && money(statedTotal) === sourceSnapshot.statedTotal
      && sourceSnapshot.reconciliation === 'exact'
      && Math.abs(money(statedTotal - money(holdingTotal + (Number.isFinite(availableCash) ? availableCash : 0)))) <= 0.01)

    const positions = openPositions.filter(isAlipayPosition)
    const currentTotal = money(positions.reduce((sum, position) => sum + Number(position.marketValue || 0), 0))
    const cashBudget = money(positions.filter((position) => position.asset.type === 'cash')
      .reduce((sum, position) => sum + (position.marketValue ?? position.quantity * (position.currentPrice || 1)), 0))
    assertRetryInput(currentTotal === currentPortfolio.alipayValue && Math.abs(money(currentTotal - statedTotal)) <= 0.01
      && Number.isFinite(report.portfolio?.cashBudget) && cashBudget === money(report.portfolio.cashBudget))

    assertRetryInput(exposure?.positionSnapshotRef === `screenshot-capture:${capture.id}`
      && exposure.inputHash === currentPortfolio.exposureInputHash
      && exposure.policyHash === PORTFOLIO_EXPOSURE_POLICY_HASH
      && exposure.calculationMode === 'economic_exposure_lookthrough'
      && parseJson<any>(exposure.dataQualityJson, {}).status === 'ready')
    const contributions = parseJson<any>(exposure.positionContributionsJson, null)
    assertRetryInput(Array.isArray(contributions) && contributions.length === positions.length)
    const byPosition = new Map(contributions.map((entry) => [entry?.positionId, entry]))
    const fundInputs = parseJson<any>(exposure.fundExposureInputsJson, null)
    assertRetryInput(Array.isArray(fundInputs))
    const byFundSnapshot = new Map(fundInputs.map((entry) => [entry?.snapshotId, entry]))
    const fundFacts = []
    for (const position of positions) {
      const contribution = byPosition.get(position.id)
      assertRetryInput(contribution && contribution.assetId === position.assetId
        && contribution.marketValue === money(Number(position.marketValue || 0))
        && contribution.directBucket === classifyAlipayBucket(position)
        && (position.asset.type !== 'cash' || position.updatedAt <= review.generatedAt))
      if (!contribution.fundExposureSnapshotId) continue
      const original = byFundSnapshot.get(contribution.fundExposureSnapshotId)
      const fund = await db.fundExposureSnapshot.findFirst({
        where: { assetId: position.assetId, publishedAt: { lte: now }, reportDate: { lte: now } },
        orderBy: [{ reportDate: 'desc' }, { createdAt: 'desc' }],
      })
      assertRetryInput(original && fund && fund.id === original.snapshotId && fund.sourceHash === original.sourceHash
        && !validateFundExposureSnapshotCandidate({ ...fund, symbol: position.asset.symbol, asOf: now }))
      fundFacts.push(fund)
    }

    const strategy = resolveAlipayAllocationStrategy(parseJson(user.settings, {}), now)
    const activeGridVersions = gridVersions.filter((version) =>
      gridStrategyService.validateConfig(parseJson(version.versionBundleJson, {})).valid)
    const originalGridIds = parseJson<string[] | null>(review.strategyVersionIdsJson, null)
    assertRetryInput(strategy.status === 'active' && Array.isArray(originalGridIds)
      && same(orderedIds(originalGridIds), activeGridVersions.map((version) => version.id)))
    const ledgerEntries = ledger.slice(0, 20).map((entry) => ({
      id: entry.id, symbol: entry.asset?.symbol || null, entryType: entry.entryType, amount: entry.amount,
      shares: entry.shares, status: entry.status, executedAt: entry.executedAt.toISOString(),
    }))
    assertRetryInput(context.recentLedger?.entryCount === ledger.length
      && context.recentLedger.pendingCount === ledger.filter((entry) => entry.status === 'pending').length
      && context.recentLedger.latestExecutedAt === (ledger[0]?.executedAt.toISOString() || null)
      && same(context.recentLedger.entries, ledgerEntries))
    return JSON.stringify({ capture, positions, exposure, fundFacts, strategy, activeGridVersions, ledger })
  }

  private async readRetryPlan(db: RetryDb, review: RetryReview, context: any, now: Date) {
    const expected = context.currentPortfolio
    const original = context.allocation?.plan?.activeMigrationPlan
    assertRetryInput(expected.activeMigrationPlanStatus === 'active' && expected.activeMigrationPlanHash
      && original?.planHash === expected.activeMigrationPlanHash
      && original.dynamicValidity?.status === 'ready_for_manual_review'
      && expected.decisionSnapshotId && expected.decisionSnapshotHash)
    // Reuse the normal plan's complete dynamic rules on this same transaction,
    // without storage initialization, cache reads or a second hand-written validator.
    const active = await portfolioAllocationPlanService.getActive(review.userId, { db, now })
    const binding = active?.decisionSnapshotBinding
    const approval = active?.manualReviewApproval || null
    const previousApproval = original.manualReviewApproval || null
    if (approval?.expired) throw new RetryError('confirmation_expired')
    assertRetryInput(active && binding)
    assertRetryInput(active.status === 'active' && active.dynamicValidity.status === 'ready_for_manual_review'
      && active.planHash === expected.activeMigrationPlanHash
      && portfolioAllocationPlanHash(active.plan) === active.planHash
      && active.plan?.researchEvidence?.adviceSnapshotId === expected.portfolioExposureSnapshotId
      && active.plan.researchEvidence.adviceSnapshotInputHash === expected.exposureInputHash
      && binding.id === expected.decisionSnapshotId
      && binding.decisionHash === expected.decisionSnapshotHash
      && binding.readinessStatus === expected.decisionSnapshotReadiness)
    assertRetryInput((approval?.id || null) === (previousApproval?.id || null)
      && (approval?.decision || null) === (previousApproval?.decision || null))
    return JSON.stringify({ planHash: active.planHash, version: active.version, plan: active.plan, approval,
      decisionSnapshotId: binding.id,
      decisionHash: binding.decisionHash })
  }

  private async validateRetryInputs(db: RetryDb, review: RetryReview, context: any, report: any) {
    const now = this.retry.now()
    checkRunConfirmation(context, now)
    const historyItems = context.historyPreheat?.items
    const originalBenchmark = context.relativeRotation?.benchmark?.completedSessionProof
    assertRetryInput(Array.isArray(historyItems) && historyItems.length > 0)
    if (!historyItems.every(isHistoryDecisionUsable) || !isHistoryDecisionUsable(originalBenchmark)) {
      throw new RetryError('market_data_not_ready')
    }
    const accountIdentity = await this.readRetryAccount(db, review, context, report, now)
    const planIdentity = await this.readRetryPlan(db, review, context, now)
    const marketCheckAt = this.retry.now()
    try {
      await this.retry.revalidateHistory({ userId: review.userId, scope: 'alipay', items: historyItems, now: marketCheckAt, db })
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('holdings_history_decision_')) {
        if (['calendar_unverified', 'stale', 'source_not_yet_published', 'source_failed', 'intraday_daily_bar',
          'daily_bar_completion_unverified', 'future_daily_bar_evidence']
          .some((reason) => error.message.endsWith(`:${reason}`))) {
          throw new RetryError('market_data_not_ready', error)
        }
        throw new RetryError('inputs_changed', error)
      }
      throw error
    }
    const benchmark = await this.retry.readBenchmark(db, marketCheckAt)
    if (!isHistoryDecisionUsable(benchmark)) throw new RetryError('market_data_not_ready')
    assertRetryInput(benchmark.inputIdentityHash === originalBenchmark.inputIdentityHash)
    checkRunConfirmation(context, this.retry.now())
    return JSON.stringify([accountIdentity, planIdentity])
  }

  async preflight(input: { userId: string; portfolioChangedSinceLastCapture?: boolean }) {
    const userId = input.userId || 'default'
    await ensureUser(prisma, userId)
    const [captures, latestRuns, positions, allocationPlan, activeMigrationPlan, latestDecisionSnapshot] = await Promise.all([
      prisma.screenshotCapture.findMany({
        where: {
          userId,
          documentType: 'fund_portfolio',
          status: { in: ['confirmed', 'partially_confirmed'] },
        },
        include: { rows: { orderBy: { rowIndex: 'asc' } } },
        orderBy: [{ confirmedAt: 'desc' }, { createdAt: 'desc' }],
        take: 5,
      }),
      prisma.dailyReviewRun.findMany({
        where: { userId, status: { in: ['completed', 'partial', 'failed'] } },
        include: { operation: true },
        orderBy: { generatedAt: 'desc' },
        take: 20,
      }),
      prisma.position.findMany({ where: { userId, status: 'open' }, include: { asset: true } }),
      allocationPolicyService.getCurrentPlan(userId),
      portfolioAllocationPlanService.getActive(userId),
      portfolioDecisionSnapshotService.getLatest(userId),
    ])
    const blockers: string[] = []
    const warnings: string[] = []
    if (typeof input.portfolioChangedSinceLastCapture !== 'boolean') blockers.push('portfolio_change_declaration_required')
    const latestCapture = captures[0] || null
    if (!latestCapture) blockers.push('confirmed_alipay_portfolio_capture_required')

    const latestOneClickRun = latestRuns.find((run) => {
      const operationInput = parseJson<any>(run.operation?.inputJson, {})
      return Boolean(operationInput.oneClickContext)
    }) || null
    if (input.portfolioChangedSinceLastCapture === true && latestCapture && latestOneClickRun) {
      const captureTime = latestCapture.confirmedAt || latestCapture.createdAt
      if (captureTime <= latestOneClickRun.generatedAt) blockers.push('new_alipay_portfolio_capture_required')
    }

    let sourceSnapshot: Record<string, unknown> | null = null
    if (latestCapture) {
      const visibleRows = latestCapture.rows.filter((row) => row.status === 'confirmed')
      const accountRow = visibleRows.find((row) => row.rowType === 'account_summary')
      const accountFields = parseJson<Record<string, any>>(accountRow?.fieldsJson, {})
      const holdingRows = visibleRows.filter((row) => row.rowType === 'holding')
      const holdingTotal = holdingRows.reduce((sum, row) => {
        const fields = parseJson<Record<string, any>>(row.fieldsJson, {})
        return sum + (Number(fields.marketValue) || 0)
      }, 0)
      const availableCash = Number(accountFields.availableCash)
      const statedTotal = Number(accountFields.totalAssets)
      const calculatedTotal = money(holdingTotal + (Number.isFinite(availableCash) ? availableCash : 0))
      const variance = Number.isFinite(statedTotal) ? money(statedTotal - calculatedTotal) : null
      if (!accountRow) blockers.push('alipay_account_summary_required')
      if (holdingRows.length === 0) blockers.push('alipay_holding_rows_required')
      if (variance === null || Math.abs(variance) > 0.01) blockers.push('alipay_capture_reconciliation_failed')
      sourceSnapshot = {
        captureId: latestCapture.id,
        confirmedAt: latestCapture.confirmedAt?.toISOString() || null,
        capturedAt: latestCapture.capturedAt?.toISOString() || null,
        asOfDate: accountFields.asOfDate || null,
        holdingRows: holdingRows.length,
        holdingTotal: money(holdingTotal),
        availableCash: Number.isFinite(availableCash) ? money(availableCash) : null,
        statedTotal: Number.isFinite(statedTotal) ? money(statedTotal) : null,
        calculatedTotal,
        variance,
        reconciliation: variance !== null && Math.abs(variance) <= 0.01 ? 'exact' : 'failed',
      }
    }

    const currentAlipayValue = money(positions
      .filter((position: any) => {
        const markers = `${position.tags} ${position.labels}`
        return markers.includes('账户:支付宝') || markers.includes('支付宝·')
      })
      .reduce((sum, position) => sum + Number(position.marketValue || 0), 0))
    const capturedTotal = Number(sourceSnapshot?.statedTotal)
    const positionVariance = sourceSnapshot && Number.isFinite(capturedTotal) ? money(currentAlipayValue - capturedTotal) : null
    if (positionVariance !== null && Math.abs(positionVariance) > 0.01) blockers.push('alipay_positions_do_not_match_capture')
    if (allocationPlan.schemaVersion !== 'fams.alipay-allocation-plan.v4'
      || allocationPlan.calculationMode !== 'economic_exposure_lookthrough'
      || allocationPlan.rebalanceDecisionBasis !== 'effectiveExposure') {
      blockers.push('alipay_exposure_v4_required')
    }
    if (allocationPlan.classification.status !== 'complete') blockers.push('alipay_allocation_classification_incomplete')
    if (allocationPlan.dataQuality?.status !== 'ready') {
      blockers.push(...(allocationPlan.dataQuality?.blockers || ['alipay_exposure_data_not_ready']))
    }
    if (allocationPlan.strategyContract.status !== 'active') blockers.push(`alipay_allocation_strategy_${allocationPlan.strategyContract.status}`)
    const decisionSnapshot = activeMigrationPlan && latestDecisionSnapshot?.activePlanHash === activeMigrationPlan.planHash
      ? latestDecisionSnapshot
      : null
    if (!activeMigrationPlan) blockers.push('portfolio_active_migration_plan_required')
    else if (activeMigrationPlan.dynamicValidity?.status !== 'ready_for_manual_review') {
      blockers.push(...(activeMigrationPlan.dynamicValidity?.reasons || ['portfolio_active_migration_plan_invalidated']))
    }
    if (!decisionSnapshot) blockers.push('portfolio_decision_snapshot_required_for_active_plan')
    else {
      if (decisionSnapshot.integrity.status !== 'verified') blockers.push('portfolio_decision_snapshot_integrity_failed')
      const planDecisionKernelHash = activeMigrationPlan?.plan?.decisionKernel?.decisionKernelHash || null
      const snapshotDecisionKernelHash = decisionSnapshot.decision?.evidenceContract?.decisionKernelHash || null
      if (!planDecisionKernelHash || snapshotDecisionKernelHash !== planDecisionKernelHash) {
        blockers.push('portfolio_decision_kernel_snapshot_mismatch')
      }
      if (decisionSnapshot.readinessStatus !== 'transaction_grade_candidate') {
        warnings.push(`组合决策快照当前为${decisionSnapshot.readinessStatus}；仅允许研究与人工计划，不得直接执行。`)
      }
    }

    const llm = getDailyReviewLlmReadiness()
    if (!llm.enabled) blockers.push('strict_llm_unavailable')
    const duplicateBlockers = [...new Set(blockers)]
    if (latestCapture && latestOneClickRun && input.portfolioChangedSinceLastCapture === false) {
      warnings.push('本轮复用最近一次已确认持仓截图；请确认自该截图后没有买卖、分红再投或转账。')
    }
    return {
      schemaVersion: 'fams.alipay-one-click-preflight.v1',
      status: duplicateBlockers.length === 0 ? 'ready' : 'blocked',
      canRun: duplicateBlockers.length === 0,
      portfolioChangedSinceLastCapture: input.portfolioChangedSinceLastCapture ?? null,
      blockers: duplicateBlockers,
      warnings,
      sourceSnapshot,
      currentPortfolio: {
        alipayValue: currentAlipayValue,
        captureVariance: positionVariance,
        classificationStatus: allocationPlan.classification.status,
        unknownSymbols: allocationPlan.classification.unknownAlipaySymbols,
        calculationMode: allocationPlan.calculationMode,
        rebalanceDecisionBasis: allocationPlan.rebalanceDecisionBasis,
        portfolioExposureSnapshotId: allocationPlan.portfolioExposureSnapshotId,
        exposureInputHash: allocationPlan.exposureInputHash,
        activeMigrationPlanHash: activeMigrationPlan?.planHash || null,
        activeMigrationPlanStatus: activeMigrationPlan?.status || 'missing',
        decisionSnapshotId: decisionSnapshot?.id || null,
        decisionSnapshotHash: decisionSnapshot?.decisionHash || null,
        decisionSnapshotReadiness: decisionSnapshot?.readinessStatus || 'missing',
      },
      llm,
      previousOneClickReview: latestOneClickRun ? {
        reviewId: latestOneClickRun.id,
        status: latestOneClickRun.status,
        generatedAt: latestOneClickRun.generatedAt.toISOString(),
      } : null,
    }
  }

  async start(input: {
    userId: string
    sessionType?: DailyReviewSession
    portfolioChangedSinceLastCapture?: boolean
    idempotencyKey?: string
    triggerSource?: 'user' | 'scheduler'
  }) {
    const preflight = await this.preflight(input)
    if (!preflight.canRun) return { started: false as const, preflight }
    const historyPreheat = await holdingsHistoryPreheatService.run({ userId: input.userId, scope: 'alipay' })
    const historyFailures = historyPreheat.items.filter((item) => !isHistoryDecisionUsable(item))
    const historyBlockers = historyFailures.map((item) =>
      `holdings_history_${item.symbol}_${item.blockingReason || item.freshnessStatus}`)
    if (historyPreheat.items.length === 0) historyBlockers.push('holdings_history_scope_empty')
    const verifiedPreflight = await this.preflight(input)
    if (!verifiedPreflight.canRun || JSON.stringify(verifiedPreflight.sourceSnapshot) !== JSON.stringify(preflight.sourceSnapshot)
      || JSON.stringify(verifiedPreflight.currentPortfolio) !== JSON.stringify(preflight.currentPortfolio)
      || historyBlockers.length > 0) {
      return {
        started: false as const,
        preflight: {
          ...verifiedPreflight, status: 'blocked', canRun: false,
          blockers: [...verifiedPreflight.blockers,
            ...historyBlockers,
            ...(JSON.stringify(verifiedPreflight.sourceSnapshot) !== JSON.stringify(preflight.sourceSnapshot)
              || JSON.stringify(verifiedPreflight.currentPortfolio) !== JSON.stringify(preflight.currentPortfolio)
              ? ['holdings_or_decision_context_changed_during_preheat'] : [])],
        },
        historyPreheat,
      }
    }
    const context = await analysisService.getAlipayOneClickContext(input.userId, { refreshRrg: true })
    const allocationItems = context.relativeRotation.items || []
    const itemBlockers = allocationItems
      .filter((item: any) => !item.formulaSufficient || !['fresh', 'delayed'].includes(item.freshness))
      .map((item: any) => `rrg_data_not_ready:${item.symbol}`)
    const benchmarkLag = Number(context.relativeRotation.benchmark?.freshnessLag)
    const benchmarkProof = context.relativeRotation.benchmark?.completedSessionProof
    const dataBlockers = [
      ...itemBlockers,
      ...(!isHistoryDecisionUsable(benchmarkProof) ? ['rrg_benchmark_completed_session_unverified'] : []),
      ...(!Number.isFinite(benchmarkLag) || benchmarkLag >= 2 ? ['rrg_benchmark_not_ready'] : []),
    ]
    if (dataBlockers.length > 0) {
      return {
        started: false as const,
        preflight: {
          ...preflight,
          status: 'blocked',
          canRun: false,
          blockers: [...preflight.blockers, ...dataBlockers],
        },
        context,
      }
    }
    const oneClickContext = {
      ...context,
      historyPreheat,
      sourceSnapshot: preflight.sourceSnapshot,
      currentPortfolio: preflight.currentPortfolio,
      preflight: {
        status: preflight.status,
        warnings: preflight.warnings,
        portfolioChangedSinceLastCapture: preflight.portfolioChangedSinceLastCapture,
      },
    }
    let comparison: Awaited<ReturnType<typeof alipayResearchWorkflowService.runComparison>> | null = null
    let comparisonFailure: string | null = null
    try {
      comparison = await alipayResearchWorkflowService.runComparison({
        userId: input.userId,
        createdBy: input.triggerSource || 'user',
        idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:portfolio-comparison` : undefined,
      })
    } catch (error) {
      comparisonFailure = error instanceof Error ? error.message : String(error)
    }
    const completeContext = {
      ...oneClickContext,
      workflowContract: alipayResearchWorkflowService.getContract(),
      portfolioComparison: comparison ? {
        operationId: comparison.operation.id,
        status: comparison.operation.status,
        summary: comparison.summary,
        actualAllocationContract: ALIPAY_ALLOCATION_STRATEGY.id,
        researchComparisonContract: 'alipay_research_10_30_30_30_v2',
      } : {
        operationId: null,
        status: 'failed',
        summary: null,
        failureCode: comparisonFailure || 'portfolio_comparison_unavailable',
        actualAllocationContract: ALIPAY_ALLOCATION_STRATEGY.id,
        researchComparisonContract: 'alipay_research_10_30_30_30_v2',
      },
    }
    try {
      await holdingsHistoryPreheatService.revalidateDecision({ userId: input.userId, scope: 'alipay', items: historyPreheat.items })
    } catch (error) {
      return { started: false as const, preflight: { ...verifiedPreflight, status: 'blocked', canRun: false,
        blockers: [...verifiedPreflight.blockers, error instanceof Error ? error.message : 'holdings_history_decision_stale'] },
        historyPreheat }
    }
    const result = await dailyReviewService.startReview({
      userId: input.userId,
      sessionType: input.sessionType || 'manual',
      triggerSource: input.triggerSource || 'user',
      executionMode: 'inline',
      requireLlmSuccess: true,
      idempotencyKey: input.idempotencyKey,
      oneClickContext: completeContext,
    })
    if (result.review?.id && context.allocation.plan.portfolioExposureSnapshotId
      && result.review.portfolioExposureSnapshotId !== context.allocation.plan.portfolioExposureSnapshotId) {
      throw new Error('portfolio_exposure_snapshot_link_mismatch')
    }
    if (comparison?.operation.id && result.operation?.id) {
      await alipayResearchWorkflowService.linkParent(comparison.operation.id, result.operation.id, input.userId)
    }
    return { started: true as const, preflight, context: completeContext, comparison, ...result }
  }

  async retryLlm(input: { userId: string; reviewId: string }) {
    try {
      return await this.retryLlmForReview(input)
    } catch (error) {
      if (error instanceof RetryError) throw error
      const code = (error as { code?: string } | null)?.code
      if (code === 'P2034' || code === 'P1008' || code === 'P2028') throw new RetryError('retry_conflict', error)
      // Keep unexpected diagnostics in local server logs. The route exposes a fixed reason.
      console.error('alipay_one_click_retry_failed', error)
      throw new RetryError('retry_unavailable')
    }
  }

  private async retryLlmForReview(input: { userId: string; reviewId: string }) {
    const { db } = this.retry
    const review = await db.dailyReviewRun.findFirst({
      where: { id: input.reviewId, userId: input.userId }, include: retryReviewInclude,
    })
    if (!review) throw new RetryError('review_not_found')
    const report = parseJson<any>(review.reportJson, {})
    const operationInput = parseJson<any>(review.operation?.inputJson, {})
    const context = operationInput.oneClickContext
    const { advice, operation } = review
    assertRetryInput(report.oneClickWorkflow && context?.schemaVersion === 'fams.alipay-one-click-context.v1'
      && context.preflight?.status === 'ready'
      && typeof context.preflight.portfolioChangedSinceLastCapture === 'boolean'
      && advice?.userId === input.userId && operation?.userId === input.userId
      && operation.type === 'daily_portfolio_review' && operationInput.requireLlmSuccess === true
      && !operation.cancelRequested && operation.status === review.status
      && ['failed', 'partial', 'completed'].includes(review.status)
      && Array.isArray(report.oneClickWorkflow.tradeDrafts) && Array.isArray(context.tradeDrafts))

    if (review.status !== 'failed') {
      const actionIds = report.oneClickWorkflow.tradeDrafts.map((draft: any) => draft.adviceActionId)
      if (actionIds.every((id: unknown) => typeof id === 'string' && id.length > 0)
        && new Set(actionIds).size === actionIds.length
        && await db.adviceAction.count({ where: { adviceId: advice.id, id: { in: actionIds } } }) === actionIds.length) {
        return this.retry.getReview(review.id, input.userId)
      }
    }

    let synthesis: Awaited<ReturnType<typeof dailyReviewSynthesisService.synthesize>> | null = null
    let originalIdentity: string | null = null
    if (review.status === 'failed') {
      assertRetryInput(report.llmGate?.required === true && report.llmGate.passed === false)
      if (!this.retry.llmReady()) throw new RetryError('retry_unavailable')
      originalIdentity = await db.$transaction((tx) => this.validateRetryInputs(tx, review, context, report))
      synthesis = await this.retry.synthesize({
        strategyAssessment: report.strategy?.assessment,
        decisionSummary: report.decisionSummary,
        attentionCandidates: report.attentionCandidates,
        assets: report.assets,
      })
    }

    await db.$transaction(async (tx) => {
      // On SQLite the first operation acquires the write transaction. The CAS
      // reserves this exact predecessor and rolls back if any later check fails.
      const writeVersion = new Date(Math.max(this.retry.now().getTime(), review.updatedAt.getTime() + 1))
      const reserved = await tx.dailyReviewRun.updateMany({
        where: {
          id: review.id, userId: input.userId, status: review.status, reportJson: review.reportJson,
          dataQualityJson: review.dataQualityJson, updatedAt: review.updatedAt, operationId: operation.id,
          adviceId: advice.id, strategyVersionIdsJson: review.strategyVersionIdsJson,
          portfolioExposureSnapshotId: review.portfolioExposureSnapshotId,
        },
        data: { updatedAt: writeVersion },
      })
      if (reserved.count !== 1) throw new RetryError('retry_conflict')
      const [sameOperation, sameAdvice] = await Promise.all([
        tx.operation.count({ where: { id: operation.id, userId: input.userId, status: operation.status,
          inputJson: operation.inputJson, resultJson: operation.resultJson, updatedAt: operation.updatedAt,
          cancelRequested: false } }),
        tx.advice.count({ where: { id: advice.id, userId: input.userId, status: advice.status,
          recommendationJson: advice.recommendationJson, updatedAt: advice.updatedAt } }),
      ])
      if (sameOperation !== 1 || sameAdvice !== 1) throw new RetryError('retry_conflict')
      const finalIdentity = await this.validateRetryInputs(tx, review, context, report)
      if (originalIdentity !== null && finalIdentity !== originalIdentity) throw new RetryError('inputs_changed')

      const recommendation = parseJson<any>(advice.recommendationJson, {})
      if (!synthesis) {
        const nextReport = await this.ensureAdviceActions(tx, advice.id, report)
        await tx.dailyReviewRun.update({ where: { id: review.id },
          data: { reportJson: JSON.stringify(nextReport), updatedAt: writeVersion } })
        await tx.advice.update({ where: { id: advice.id }, data: {
          recommendationJson: JSON.stringify({ ...recommendation, oneClickWorkflow: nextReport.oneClickWorkflow }),
        } })
        checkRunConfirmation(context, this.retry.now())
        return
      }

      const passed = synthesis.status === 'available'
      const completedStatus = Array.isArray(report.errors) && report.errors.length > 0 ? 'partial' : 'completed'
      const nextStatus = passed ? completedStatus : 'failed'
      const completedAt = this.retry.now()
      const llmGate = {
        required: true, passed, status: synthesis.status, source: synthesis.source,
        attemptCount: synthesis.attemptCount, failureCode: synthesis.failureCode,
      }
      const nextReport = await this.ensureAdviceActions(tx, advice.id, {
        ...report,
        completedAt: completedAt.toISOString(),
        llmSynthesis: synthesis,
        llmGate,
        oneClickWorkflow: {
          ...report.oneClickWorkflow,
          readyForHumanReview: passed,
          draftAvailability: passed ? 'manual_confirmation_required' : 'blocked_by_strict_llm_gate',
          tradeDrafts: passed ? context.tradeDrafts : report.oneClickWorkflow.tradeDrafts,
        },
      })
      const previousDataQuality = parseJson<any>(review.dataQualityJson, {})
      const dataQuality = {
        ...previousDataQuality,
        status: nextStatus,
        llmGate,
        llmRetryAt: completedAt.toISOString(),
        llmRetryHistory: [
          ...(Array.isArray(previousDataQuality.llmRetryHistory) ? previousDataQuality.llmRetryHistory : []),
          { retriedAt: completedAt.toISOString(), previousGate: report.llmGate, resultGate: llmGate },
        ].slice(-10),
      }
      await tx.dailyReviewRun.update({ where: { id: review.id }, data: {
        status: nextStatus, completedAt, reportJson: JSON.stringify(nextReport), dataQualityJson: JSON.stringify(dataQuality),
        updatedAt: writeVersion,
      } })
      await tx.advice.update({ where: { id: advice.id }, data: {
        status: passed ? 'proposed' : 'blocked',
        recommendationJson: JSON.stringify({ ...recommendation, oneClickWorkflow: nextReport.oneClickWorkflow }),
      } })
      await tx.operation.update({ where: { id: operation.id }, data: {
        status: nextStatus, completedAt, progressPct: 100,
        resultJson: JSON.stringify({ ...parseJson(operation.resultJson, {}), status: nextStatus, llmGate }),
        errorJson: JSON.stringify({ ...parseJson(operation.errorJson, {}), llmGate }),
        progressMessage: passed ? '严格 LLM 重试通过，复盘可人工核对' : '严格 LLM 重试未通过',
        errorSummary: passed ? null : '要求的真实 LLM 汇总未通过',
      } })
      checkRunConfirmation(context, this.retry.now())
    })
    return this.retry.getReview(review.id, input.userId)
  }

  async decideDraft(input: {
    userId: string
    reviewId: string
    actionId: string
    decision: 'accepted' | 'rejected' | 'modified'
    overrideAmount?: number
    notes?: string
  }) {
    const decision = String(input.decision || '') as 'accepted' | 'rejected' | 'modified'
    if (!['accepted', 'rejected', 'modified'].includes(decision)) throw new Error('decision must be accepted, rejected, or modified')
    const review = await prisma.dailyReviewRun.findUnique({
      where: { id: input.reviewId },
      include: { advice: { include: { actions: { include: { execution: true } } } } },
    })
    if (!review || review.userId !== input.userId) throw new Error('One-click review not found')
    const report = parseJson<any>(review.reportJson, {})
    const drafts = Array.isArray(report.oneClickWorkflow?.tradeDrafts) ? report.oneClickWorkflow.tradeDrafts : []
    if (!report.oneClickWorkflow || report.oneClickWorkflow.readyForHumanReview !== true) throw new Error('One-click drafts are not ready for human review')
    if (!review.advice || !review.advice.actions.some((action) => action.id === input.actionId)) throw new Error('Advice action does not belong to this review')
    const draft = drafts.find((item: any) => item.adviceActionId === input.actionId)
    if (!draft) throw new Error('One-click draft not found')
    const blocked = draft.currentState !== 'manual_confirmation_required'
    if (blocked && decision !== 'rejected') throw new Error('Blocked draft can only be rejected until its prerequisites are resolved')
    const overrideAmount = Number(input.overrideAmount)
    if (decision === 'modified') {
      if (!Number.isFinite(overrideAmount) || overrideAmount <= 0) throw new Error('overrideAmount must be positive for a modified decision')
      if (overrideAmount > Number(draft.fullAmount || 0)) throw new Error('overrideAmount cannot exceed the full adjustment amount')
    }
    const notes = String(input.notes || '').trim().slice(0, 500)
    const decidedAt = new Date()
    const plannedAmount = decision === 'rejected'
      ? null
      : money(decision === 'modified' ? overrideAmount : Number(draft.firstTrancheAmount || 0))
    const decisionEvidence = {
      decision,
      plannedAmount,
      originalSuggestedAmount: money(Number(draft.firstTrancheAmount || 0)),
      decisionScope: 'plan_draft_only',
      createsExternalOrder: false,
      positionMutation: false,
    }
    const nextDrafts = drafts.map((item: any) => item.adviceActionId === input.actionId
      ? { ...item, humanDecision: { ...decisionEvidence, notes: notes || null, decidedAt: decidedAt.toISOString() } }
      : item)
    const decisionByActionId = new Map(review.advice.actions.map((action) => [action.id, action.execution?.decision || null]))
    decisionByActionId.set(input.actionId, decision)
    const decidableDrafts = nextDrafts.filter((item: any) => item.currentState === 'manual_confirmation_required')
    const allDecidableResolved = decidableDrafts.length > 0 && decidableDrafts.every((item: any) => decisionByActionId.has(item.adviceActionId) && decisionByActionId.get(item.adviceActionId))
    const anyAccepted = decidableDrafts.some((item: any) => ['accepted', 'modified'].includes(String(decisionByActionId.get(item.adviceActionId) || '')))
    const adviceStatus = allDecidableResolved ? (anyAccepted ? 'accepted' : 'rejected') : 'proposed'
    const nextReport = {
      ...report,
      oneClickWorkflow: {
        ...report.oneClickWorkflow,
        tradeDrafts: nextDrafts,
        humanDecisionSummary: {
          resolved: nextDrafts.filter((item: any) => Boolean(item.humanDecision)).length,
          total: nextDrafts.length,
          allDecidableResolved,
          updatedAt: decidedAt.toISOString(),
        },
      },
    }
    await prisma.$transaction([
      prisma.adviceExecution.upsert({
        where: { adviceActionId: input.actionId },
        create: {
          adviceActionId: input.actionId,
          decision,
          overrideJson: JSON.stringify(decisionEvidence),
          executedAt: null,
          notes: notes || '人工计划草案决定；未发生交易。',
        },
        update: {
          decision,
          overrideJson: JSON.stringify(decisionEvidence),
          executedAt: null,
          notes: notes || '人工计划草案决定；未发生交易。',
        },
      }),
      prisma.adviceAction.update({
        where: { id: input.actionId },
        data: { status: decision === 'rejected' ? 'rejected' : 'accepted', executedAt: null },
      }),
      prisma.advice.update({ where: { id: review.advice.id }, data: { status: adviceStatus } }),
      prisma.dailyReviewRun.update({ where: { id: review.id }, data: { reportJson: JSON.stringify(nextReport) } }),
    ])
    return dailyReviewService.getReview(review.id, input.userId)
  }
}

export const alipayOneClickReviewService = new AlipayOneClickReviewService()
