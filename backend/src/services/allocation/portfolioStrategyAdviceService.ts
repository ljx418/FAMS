import { prisma } from '../../db/prisma.js'
import { lookthroughLongHorizonService } from '../portfolio-backtest/lookthroughLongHorizonService.js'
import { managedStrategyConfigService } from '../strategy/managedStrategyConfigService.js'
import { createHash } from 'node:crypto'
import {
  buildConservativeWorkflowStressSet,
  buildDeterministicWorkflowStressScenarios,
  DEFAULT_WORKFLOW_EXECUTION_CONTROLS,
  runWorkflowStressSuite,
  simulateWorkflowStress,
} from '../portfolio-backtest/portfolioWorkflowStressEngine.js'
import { ALIPAY_TRANSITION_BASELINE } from './alipayAllocationStrategy.js'
import {
  buildPortfolioDisasterRiskAssessment,
  evaluateProposedTradeStressGate,
} from './portfolioDisasterRiskPolicy.js'
import {
  applyPriceAwareAmount,
  assertNoFutureObservations,
  evaluatePortfolioDrawdownGate,
  evaluatePriceGate,
  evaluateStrictUnderweightDrift,
  nextWeeklyReviewCandidate,
} from './portfolioPriceAwareExecutionPolicy.js'
import {
  buildPortfolioDecisionKernel,
  type PortfolioWeights,
} from './portfolioDecisionKernel.js'

type Bucket = 'cash' | 'gold' | 'bond' | 'equity'
type Weights = PortfolioWeights

const BUCKETS: Bucket[] = ['cash', 'gold', 'bond', 'equity']
const round = (value: number, digits = 2) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
  try { return value ? JSON.parse(value) as T : fallback } catch { return fallback }
}

const shanghaiDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date())

const addMonths = (isoDate: string, months: number) => {
  const value = new Date(`${isoDate}T00:00:00Z`)
  value.setUTCMonth(value.getUTCMonth() + months)
  return value.toISOString().slice(0, 10)
}

const monthSpan = (startDate: string, endDate: string) => {
  const [startYear, startMonth] = startDate.split('-').map(Number)
  const [endYear, endMonth] = endDate.split('-').map(Number)
  return Math.max(0, (endYear - startYear) * 12 + endMonth - startMonth)
}

const calendarAgeDays = (older: Date, newerIsoDate: string) => Math.max(0, Math.floor(
  (Date.parse(`${newerIsoDate}T00:00:00Z`) - Date.parse(older.toISOString().slice(0, 10))) / 86_400_000,
))

const calendarDaysBetween = (olderIsoDate: string, newerIsoDate: string) => Math.floor(
  (Date.parse(`${newerIsoDate}T00:00:00Z`) - Date.parse(`${olderIsoDate}T00:00:00Z`)) / 86_400_000,
)

type ExecutionExposureEvidence = {
  id: string
  asOf: Date
  createdAt: Date
  positionContributionsJson: string
}

export async function loadExecutionFactReconciliation(userId: string, exposureSnapshot: ExecutionExposureEvidence) {
  const table = await prisma.$queryRawUnsafe<Array<{ present: number }>>(
    `SELECT COUNT(*) AS present FROM sqlite_master WHERE type='table' AND name='PortfolioExecutionBatch'`,
  )
  if (Number(table[0]?.present || 0) === 0) {
    return {
      status: 'no_execution_facts' as const,
      latestExecutionFactAt: null,
      exposureSnapshotAsOf: exposureSnapshot.asOf.toISOString(),
      exposureSnapshotCreatedAt: exposureSnapshot.createdAt.toISOString(),
      batchCount: 0,
      reconciledLegKeys: [] as string[],
      sourceHash: createHash('sha256').update('[]').digest('hex'),
    }
  }
  const batches = await prisma.$queryRawUnsafe<Array<{
    id: string
    planHash: string
    legId: string
    action: string
    symbol: string
    scheduledDate: string
    status: string
    version: number
    stateJson: string
    updatedAt: string
  }>>(
    `SELECT "id","planHash","legId","action","symbol","scheduledDate","status","version","stateJson","updatedAt" FROM "PortfolioExecutionBatch" WHERE "userId"=? ORDER BY "updatedAt" ASC,"id" ASC`,
    userId,
  )
  const outstanding = batches.filter((batch) => !['draft', 'voided', 'recalculation_ready', 'execution_reconciled'].includes(batch.status))
  if (outstanding.length > 0) {
    throw new Error(`portfolio_execution_facts_unreconciled:${outstanding.map((item) => `${item.id}:${item.status}`).join(',')}`)
  }
  const eventTable = await prisma.$queryRawUnsafe<Array<{ present: number }>>(
    `SELECT COUNT(*) AS present FROM sqlite_master WHERE type='table' AND name='PortfolioExecutionEvent'`,
  )
  const eventRows = Number(eventTable[0]?.present || 0) > 0
    ? await prisma.$queryRawUnsafe<Array<{ batchId: string; occurredAt: string; createdAt: string }>>(
      `SELECT event."batchId" AS "batchId",event."occurredAt" AS "occurredAt",event."createdAt" AS "createdAt" FROM "PortfolioExecutionEvent" event JOIN "PortfolioExecutionBatch" batch ON batch."id"=event."batchId" WHERE batch."userId"=? ORDER BY event."occurredAt" ASC,event."sequence" ASC`,
      userId,
    )
    : []
  const latestExecutionFactAt = eventRows.length > 0 ? eventRows[eventRows.length - 1].occurredAt : null
  const latestExecutionRecordedAt = eventRows.reduce<string | null>((latest, event) => (
    !latest || Date.parse(event.createdAt) > Date.parse(latest) ? event.createdAt : latest
  ), null)
  if (latestExecutionFactAt && exposureSnapshot.asOf.getTime() < Date.parse(latestExecutionFactAt)) {
    throw new Error('portfolio_execution_facts_require_fresh_exposure_snapshot')
  }
  const terminalBatches = batches.filter((batch) => ['recalculation_ready', 'execution_reconciled'].includes(batch.status))
  const reconciliationProofs: Array<Record<string, unknown>> = []
  if (terminalBatches.length > 0) {
    const contributions = parseJson<Array<{ positionId?: string; symbol?: string; marketValue?: number }>>(
      exposureSnapshot.positionContributionsJson,
      [],
    )
    const expectedQuantityDelta = new Map<string, number>()
    let expectedCashDelta = 0
    for (const batch of terminalBatches) {
      const state = parseJson<any>(batch.stateJson, {})
      if (!state.actualFill || !Number.isFinite(Number(state.actualFill.quantity))) {
        throw new Error(`portfolio_execution_quantity_reconciliation_missing:${batch.id}`)
      }
      const signedQuantity = batch.action === 'buy' ? Number(state.actualFill.quantity) : -Number(state.actualFill.quantity)
      expectedQuantityDelta.set(batch.symbol, Number(expectedQuantityDelta.get(batch.symbol) || 0) + signedQuantity)
      if (batch.action === 'redeem') {
        if (!state.settlement || !Number.isFinite(Number(state.settlement.netAmount))) {
          throw new Error(`portfolio_execution_cash_reconciliation_missing:${batch.id}`)
        }
        expectedCashDelta += Number(state.settlement.netAmount)
      } else {
        expectedCashDelta -= Number(state.actualFill.grossAmount || 0) + Number(state.actualFill.feeAmount || 0)
      }
    }
    const terminalIds = new Set(terminalBatches.map((batch) => batch.id))
    const terminalEvents = eventRows.filter((event) => terminalIds.has(event.batchId))
    const earliestTerminalAt = terminalEvents[0]?.occurredAt
    const latestTerminalAt = terminalEvents[terminalEvents.length - 1]?.occurredAt
    if (!earliestTerminalAt || !latestTerminalAt) throw new Error('portfolio_execution_reconciliation_event_range_missing')

    const provePositionDelta = async (symbol: string, expectedDelta: number, tolerance: number) => {
      const contribution = contributions.find((item) => item.symbol === symbol)
      if (!contribution?.positionId) throw new Error(`portfolio_execution_position_evidence_missing:${symbol}`)
      const [before, after] = await Promise.all([
        prisma.positionSnapshot.findFirst({
          where: { userId, positionId: contribution.positionId, capturedAt: { lt: new Date(earliestTerminalAt) } },
          orderBy: { capturedAt: 'desc' },
        }),
        prisma.positionSnapshot.findFirst({
          where: {
            userId,
            positionId: contribution.positionId,
            capturedAt: { gte: new Date(latestTerminalAt), lte: exposureSnapshot.asOf },
          },
          orderBy: { capturedAt: 'desc' },
        }),
      ])
      if (!before || !after) throw new Error(`portfolio_execution_position_snapshot_pair_missing:${symbol}`)
      if (contribution.marketValue == null || after.marketValue == null
        || Math.abs(Number(contribution.marketValue) - Number(after.marketValue)) > 0.02) {
        throw new Error(`portfolio_execution_position_snapshot_not_bound_to_exposure:${symbol}`)
      }
      const actualDelta = Number(after.quantity) - Number(before.quantity)
      if (Math.abs(actualDelta - expectedDelta) > tolerance) {
        throw new Error(`portfolio_execution_quantity_reconciliation_mismatch:${symbol}:${expectedDelta}:${actualDelta}`)
      }
      reconciliationProofs.push({
        symbol,
        positionId: contribution.positionId,
        beforeSnapshotId: before.id,
        afterSnapshotId: after.id,
        expectedQuantityDelta: expectedDelta,
        actualQuantityDelta: actualDelta,
      })
    }
    for (const [symbol, expectedDelta] of expectedQuantityDelta) await provePositionDelta(symbol, expectedDelta, 0.000001)
    await provePositionDelta('ALIPAY-YUEBAO', expectedCashDelta, 0.02)
  }
  const canonicalFacts = batches.map((batch) => ({
    id: batch.id,
    planHash: batch.planHash,
    legId: batch.legId,
    action: batch.action,
    symbol: batch.symbol,
    scheduledDate: batch.scheduledDate,
    status: batch.status,
    version: Number(batch.version),
    state: parseJson(batch.stateJson, {}),
    updatedAt: batch.updatedAt,
  }))
  return {
    status: latestExecutionFactAt ? 'covered_by_latest_exposure_snapshot' as const : 'drafts_only' as const,
    latestExecutionFactAt,
    latestExecutionRecordedAt,
    exposureSnapshotAsOf: exposureSnapshot.asOf.toISOString(),
    exposureSnapshotCreatedAt: exposureSnapshot.createdAt.toISOString(),
    batchCount: batches.length,
    reconciledLegKeys: batches
      .filter((batch) => ['recalculation_ready', 'execution_reconciled'].includes(batch.status))
      .map((batch) => `${batch.scheduledDate}|${batch.action}|${batch.symbol}|${batch.legId}`)
      .sort(),
    reconciliationProofs,
    sourceHash: createHash('sha256').update(JSON.stringify(canonicalFacts)).digest('hex'),
  }
}

export const portfolioStrategyAdviceService = {
  async build(userId = 'default') {
    const pinned = await lookthroughLongHorizonService.getDefault(userId)
    const saved = pinned
      ? await lookthroughLongHorizonService.load(pinned.operationId, userId)
      : await lookthroughLongHorizonService.getLatest(userId)
    if (!saved) throw new Error('portfolio_standard_backtest_required')
    const currentResult = saved.study.strategies.find(item => item.strategy.role === 'current')
    const targetResult = saved.study.strategies.find(item => item.strategy.role === 'target')
    if (!currentResult || !targetResult) throw new Error('portfolio_current_or_target_strategy_missing')
    const latestSnapshot = await prisma.portfolioExposureSnapshot.findFirst({
      where: { userId, calculationMode: 'economic_exposure_lookthrough' },
      orderBy: [{ asOf: 'desc' }, { createdAt: 'desc' }],
    })
    if (!latestSnapshot) throw new Error('portfolio_latest_exposure_snapshot_missing')
    const executionFactReconciliation = await loadExecutionFactReconciliation(userId, latestSnapshot)
    const latestQuality = parseJson<{ status?: string }>(latestSnapshot.dataQualityJson, {})
    const latestBlockers = parseJson<string[]>(latestSnapshot.blockerCodesJson, [])
    if (latestQuality.status !== 'ready' || latestBlockers.length > 0) throw new Error('portfolio_latest_exposure_snapshot_not_ready')
    const latestEffective = parseJson<Record<Bucket, { ratioPct?: number }>>(latestSnapshot.effectiveExposureJson, {} as Record<Bucket, { ratioPct?: number }>)
    const latestCurrentWeights = Object.fromEntries(BUCKETS.map((bucket) => [bucket, Number(latestEffective[bucket]?.ratioPct || 0)])) as Weights
    const latestWeightTotal = BUCKETS.reduce((sum, bucket) => sum + latestCurrentWeights[bucket], 0)
    if (Math.abs(latestWeightTotal - 100) > 0.1) throw new Error(`portfolio_latest_exposure_weight_total_invalid:${latestWeightTotal}`)
    const synced = await managedStrategyConfigService.syncPortfolioStudyVersions({
      userId,
      operationId: saved.operation.id,
      snapshotId: latestSnapshot.id,
      sourceHash: latestSnapshot.inputHash,
      currentWeights: latestCurrentWeights,
      targetWeights: targetResult.strategy.weights,
      accountTotal: latestSnapshot.accountTotal,
      asOf: latestSnapshot.asOf.toISOString(),
      rebalance: {
        reviewFrequency: 'weekly_last_common_trading_day',
        driftThresholdPercentagePoints: saved.study.frozenRules.driftThresholdPercentagePoints,
        comparison: 'strictly_greater_than',
        executionTiming: 'next_common_trading_day_close',
      },
    })
    if (!synced.current || !synced.target) throw new Error('portfolio_strategy_versions_missing')
    const currentWeights = synced.current.config.weights as Weights
    const terminalTargetWeights = synced.target.config.weights as Weights
    const accountTotal = Number(synced.current.config.accountTotal || latestSnapshot.accountTotal)
    const today = shanghaiDate()
    const transitionPolicy = synced.target.config.transitionPolicy as any
    if (!transitionPolicy?.stages?.length) throw new Error('portfolio_transition_policy_missing')
    const driftThreshold = Number(saved.study.frozenRules.driftThresholdPercentagePoints)
    const decisionKernel = buildPortfolioDecisionKernel({
      asOfDate: today,
      accountTotal,
      currentWeights,
      terminalTargetWeights,
      stages: transitionPolicy.stages,
      driftThresholdPercentagePoints: driftThreshold,
    })
    const activeStage = decisionKernel.activeStage
    const implementationTargetWeights = decisionKernel.implementationTargetWeights
    const bucketGaps = decisionKernel.bucketDecisions
    const terminalBucketGaps = decisionKernel.bucketDecisions.map((decision) => ({
      bucket: decision.bucket,
      currentWeightPercent: decision.currentWeightPercent,
      targetWeightPercent: decision.terminalTargetWeightPercent,
      gapPercentagePoints: decision.terminalGapPercentagePoints,
      currentAmount: decision.currentAmount,
      targetAmount: decision.terminalTargetAmount,
      gapAmount: round(accountTotal * decision.terminalGapPercentagePoints / 100),
      direction: decision.terminalGapPercentagePoints > 0.0001
        ? 'increase'
        : decision.terminalGapPercentagePoints < -0.0001 ? 'decrease' : 'hold',
      diagnosticOnly: true,
    }))
    const nearTermHorizonEnd = addMonths(today, 4)
    const planningHorizonEnd = String(transitionPolicy.targetCompletionNotBefore)
    const snapshotAgeDays = calendarAgeDays(latestSnapshot.asOf, today)
    const disasterRiskAssessment = buildPortfolioDisasterRiskAssessment({
      asOfDate: today,
      currentWeights,
      targetStrategy: targetResult,
    })
    const analysisRows = await lookthroughLongHorizonService.loadAnalysisRows(saved.operation.id, userId).catch(() => [])
    const futureObservationDetected = analysisRows.some((row) => row.date > today)
    assertNoFutureObservations(today, analysisRows.map((row) => row.date))
    const eligibleAnalysisRows = analysisRows.filter((row) => row.date <= today)
    const mappingQualified = (bucket: 'gold' | 'equity') => saved.study.dataAudit.status === 'passed'
      && saved.study.dataAudit.items.some((item) => item.bucket === bucket && item.status === 'passed')
      && saved.study.proxyContract.some((item) => item.bucket === bucket)
    const priceGates = {
      gold: evaluatePriceGate({
        bucket: 'gold',
        asOfDate: today,
        points: analysisRows.map((row) => ({ date: row.date, value: row.gold })),
        mappingQualified: mappingQualified('gold'),
      }),
      equity: evaluatePriceGate({
        bucket: 'equity',
        asOfDate: today,
        points: analysisRows.map((row) => ({ date: row.date, value: row.equity })),
        mappingQualified: mappingQualified('equity'),
      }),
    }
    let portfolioCurve: Array<{ date: string; portfolioValue: number }> = []
    if (!futureObservationDetected && eligibleAnalysisRows.length >= 2) {
      try {
        portfolioCurve = simulateWorkflowStress({
          scenario: {
            scenarioId: 'current_lookthrough_drawdown_gate',
            displayName: '当前穿透组合回撤门禁',
            dataMode: 'historical_proxy_replay',
            evaluationStartDate: eligibleAnalysisRows[0].date,
            rows: eligibleAnalysisRows,
            assumptions: ['沿用默认长期研究的同源资产桶代理和每周3个百分点再平衡口径。'],
            proxyLimitations: saved.study.conclusion.limitations,
          },
          workflow: {
            workflowId: 'current_lookthrough_drawdown_gate',
            displayName: '当前穿透组合回撤门禁',
            mode: 'stage_only',
            initialWeights: currentWeights,
            stages: [{ stageId: 'current', effectiveDate: eligibleAnalysisRows[0].date, targetWeights: currentWeights }],
            driftThresholdPercentagePoints: driftThreshold,
            feeRate: 0,
            slippageRate: 0,
            events: [],
            executionControls: DEFAULT_WORKFLOW_EXECUTION_CONTROLS,
          },
          initialCapital: accountTotal,
        }).curve.map((point) => ({ date: point.date, portfolioValue: point.portfolioValue }))
      } catch {
        portfolioCurve = []
      }
    }
    const portfolioDrawdownGate = evaluatePortfolioDrawdownGate({
      asOfDate: today,
      curve: portfolioCurve,
      curveBasis: 'historical_proxy_replay',
    })
    const transitionSchedule = Array.isArray(synced.target.config.transitionSchedule) ? synced.target.config.transitionSchedule : []
    const scenarioReview = (() => {
      try {
        const scenarios = buildDeterministicWorkflowStressScenarios()
        const evaluationDates = scenarios[0].rows
          .filter((row) => row.date >= scenarios[0].evaluationStartDate)
          .map((row) => row.date)
        const releaseTotalPercents = transitionSchedule
          .filter((phase: any) => String(phase.eventType) === 'release')
          .map((phase: any) => (Array.isArray(phase.legs) ? phase.legs : [])
            .filter((leg: any) => String(leg.action) === 'redeem'
              && ['009725', '013785'].includes(String(leg.symbol))
              && String(leg.status) !== 'blocked')
            .reduce((sum: number, leg: any) => sum + Number(leg.estimatedAmount || 0), 0) / accountTotal * 100)
          .filter((value: number) => value > 0)
          .slice(0, 5)
        const workflowSet = buildConservativeWorkflowStressSet({
          evaluationDates,
          currentWeights,
          driftThresholdPercentagePoints: driftThreshold,
          releaseTotalPercents,
        })
        const suite = runWorkflowStressSuite({
          scenarios,
          ...workflowSet,
          initialCapital: accountTotal,
        })
        const scenarioSetHash = createHash('sha256').update(JSON.stringify(scenarios)).digest('hex')
        const approvalEvidence = {
          engineSchemaVersion: suite.schemaVersion,
          exposureSnapshotInputHash: latestSnapshot.inputHash,
          currentStrategyConfigHash: synced.current!.configHash,
          targetStrategyConfigHash: synced.target!.configHash,
          sourceOperationId: saved.operation.id,
          sourceHash: saved.study.dataAudit.sourceHash,
          scenarioSetHash,
          parameterContract: suite.parameterContract,
          workflowExecutionContract: {
            baselineWorkflow: workflowSet.baselineWorkflow,
            candidateWorkflow: workflowSet.candidateWorkflow,
            referenceWorkflows: workflowSet.referenceWorkflows,
          },
          promotionAssessment: suite.promotionAssessment,
          aggregate: suite.aggregate,
          completeScenarioResults: suite.scenarios,
        }
        return {
          status: suite.promotionAssessment.status === 'ELIGIBLE_FOR_MANUAL_REVIEW'
            ? 'eligible_for_manual_review'
            : 'candidate_not_approved',
          engine: 'portfolioWorkflowStressEngine',
          engineSchemaVersion: suite.schemaVersion,
          approvalInputHash: createHash('sha256').update(JSON.stringify(approvalEvidence)).digest('hex'),
          scenarioSetHash,
          blockingCodes: suite.promotionAssessment.status === 'ELIGIBLE_FOR_MANUAL_REVIEW'
            ? []
            : ['price_aware_scenario_promotion_gates_not_passed'],
          effect: 'risk_legs_remain_manual_review_required',
          promotionAssessment: suite.promotionAssessment,
          aggregate: suite.aggregate,
          synchronizedStress: suite.scenarios.find((item) => item.scenario.scenarioId === 'synchronized_stress')?.comparison || null,
          researchBoundary: suite.researchBoundary,
        }
      } catch (error) {
        return {
          status: 'evaluation_failed',
          engine: 'portfolioWorkflowStressEngine',
          engineSchemaVersion: null,
          approvalInputHash: null,
          blockingCodes: ['price_aware_scenario_evaluation_failed'],
          effect: 'risk_legs_remain_manual_review_required',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    })()
    const nextReviewDate = nextWeeklyReviewCandidate(today)
    let incrementalGoldCapacityWithoutReview = disasterRiskAssessment.status === 'warning'
      ? Math.max(0, accountTotal * (27 - currentWeights.gold) / 100)
      : disasterRiskAssessment.status === 'danger' || disasterRiskAssessment.status === 'blocked'
        ? 0
        : Number.POSITIVE_INFINITY
    const controls = transitionPolicy.controls
    const riskBatchCap = accountTotal * Number(controls.maxRiskBucketIncreasePerBatchPercent) / 100
    const monthlyRiskCap = accountTotal * Number(controls.maxCombinedGoldEquityIncreasePerCalendarMonthPercent) / 100
    const instrumentBatchCap = accountTotal * Number(controls.maxAnyInstrumentBuyPerBatchPercent) / 100
    const reviewDeploymentCap = accountTotal * Number(controls.maxTotalDeploymentPerReviewPercent) / 100
    const monthlyRiskApproved = new Map<string, number>()
    const simulatedBucketAmounts: Weights = {
      cash: accountTotal * currentWeights.cash / 100,
      gold: accountTotal * currentWeights.gold / 100,
      bond: accountTotal * currentWeights.bond / 100,
      equity: accountTotal * currentWeights.equity / 100,
    }
    const lastRiskAddDate = new Map<'gold' | 'equity', string>([
      ['gold', String(controls.lastKnownRiskBucketIncreaseDate.gold)],
      ['equity', String(controls.lastKnownRiskBucketIncreaseDate.equity)],
    ])
    const phases = transitionSchedule.map((phase: any, phaseIndex: number) => {
      const phaseStage = transitionPolicy.stages.find((stage: any) => stage.stageId === phase.stageId)
      if (!phaseStage) throw new Error(`portfolio_transition_schedule_stage_missing:${String(phase.stageId)}`)
      let phaseApprovedDeployment = 0
      return ({
      phase: phaseIndex + 1,
      scheduledDate: String(phase.scheduledDate || ''),
      stageId: String(phaseStage.stageId),
      stageName: String(phaseStage.name),
      stageTargetWeights: phaseStage.weights,
      eventType: String(phase.eventType || 'review'),
      summary: String(phase.summary || ''),
      legs: (Array.isArray(phase.legs) ? phase.legs : []).map((leg: any, legIndex: number) => {
        const configuredStatus = String(leg.status || 'planned')
        const executionLegKey = `${String(phase.scheduledDate || '')}|${String(leg.action || '')}|${String(leg.symbol || '')}|${phaseIndex + 1}.${legIndex + 1}`
        const wasReconciled = executionFactReconciliation.reconciledLegKeys?.includes(executionLegKey) === true
        const isGoldBuy = String(leg.action || '') === 'buy' && String(leg.symbol || '') === '002611'
        const isEquityBuy = String(leg.action || '') === 'buy' && String(leg.symbol || '') === '022430'
        const isBuy = String(leg.action || '') === 'buy'
        const isRiskBuy = isGoldBuy || isEquityBuy
        const riskBucket: Bucket | null = isGoldBuy ? 'gold' : isEquityBuy ? 'equity' : null
        const targetBucket: Bucket | null = isGoldBuy
          ? 'gold'
          : isEquityBuy
            ? 'equity'
            : isBuy && ['020045', '014086'].includes(String(leg.symbol || ''))
              ? 'bond'
              : null
        const estimatedAmount = leg.estimatedAmount == null ? null : Number(leg.estimatedAmount)
        const isPlannedMixedFundRedemption = String(leg.action || '') === 'redeem'
          && ['009725', '013785'].includes(String(leg.symbol || ''))
          && configuredStatus !== 'blocked'
          && !wasReconciled
          && estimatedAmount != null
        if (isPlannedMixedFundRedemption) {
          const bondRatio = Number(ALIPAY_TRANSITION_BASELINE.mixedFundExposureAssumption.bond) / 100
          const equityRatio = Number(ALIPAY_TRANSITION_BASELINE.mixedFundExposureAssumption.equity) / 100
          simulatedBucketAmounts.cash += Number(estimatedAmount)
          simulatedBucketAmounts.bond = Math.max(0, simulatedBucketAmounts.bond - Number(estimatedAmount) * bondRatio)
          simulatedBucketAmounts.equity = Math.max(0, simulatedBucketAmounts.equity - Number(estimatedAmount) * equityRatio)
        }
        const monthKey = String(phase.scheduledDate || '').slice(0, 7)
        const stageCapacity = targetBucket
          ? Math.max(0, accountTotal * Number(phaseStage.weights[targetBucket]) / 100 - simulatedBucketAmounts[targetBucket])
          : Number.POSITIVE_INFINITY
        const driftEvaluation = targetBucket
          ? evaluateStrictUnderweightDrift({
            currentWeightPercent: simulatedBucketAmounts[targetBucket] / accountTotal * 100,
            targetWeightPercent: Number(phaseStage.weights[targetBucket]),
            thresholdPercentagePoints: driftThreshold,
          })
          : { gapPercentagePoints: 0, triggered: false }
        const targetBucketGapPercentagePoints = driftEvaluation.gapPercentagePoints
        const driftTriggerSatisfied = driftEvaluation.triggered
        const cashCapacity = isBuy
          ? Math.max(0, simulatedBucketAmounts.cash - accountTotal * Number(phaseStage.weights.cash) / 100)
          : Number.POSITIVE_INFINITY
        const reviewCapacity = isBuy ? Math.max(0, reviewDeploymentCap - phaseApprovedDeployment) : Number.POSITIVE_INFINITY
        const monthCapacity = Math.max(0, monthlyRiskCap - Number(monthlyRiskApproved.get(monthKey) || 0))
        const globalGoldCapacity = isGoldBuy ? incrementalGoldCapacityWithoutReview : Number.POSITIVE_INFINITY
        const priorRiskAddDate = riskBucket ? lastRiskAddDate.get(riskBucket) || null : null
        const daysSincePriorRiskAdd = priorRiskAddDate ? calendarDaysBetween(priorRiskAddDate, String(phase.scheduledDate || '')) : Number.POSITIVE_INFINITY
        const intervalSatisfied = daysSincePriorRiskAdd >= Number(controls.minimumDaysBetweenSameRiskBucketAdds)
        const baseApprovedAmount = wasReconciled
          ? 0
          : isBuy && estimatedAmount != null && driftTriggerSatisfied
          ? round(Math.max(0, Math.min(
            estimatedAmount,
            stageCapacity,
            cashCapacity,
            instrumentBatchCap,
            reviewCapacity,
            ...(isRiskBuy ? [intervalSatisfied ? riskBatchCap : 0, monthCapacity, globalGoldCapacity] : []),
          )))
          : String(leg.action || '') === 'redeem' ? estimatedAmount : null
        const scheduledForFutureReview = isRiskBuy && String(phase.scheduledDate || '') > today
        const priceGate = riskBucket ? priceGates[riskBucket] : null
        const overlay = isRiskBuy && baseApprovedAmount != null
          ? applyPriceAwareAmount({
            baseApprovedAmount,
            priceMultiplier: scheduledForFutureReview ? 0 : Number(priceGate?.multiplier || 0),
            portfolioDrawdownMultiplier: Number(portfolioDrawdownGate.multiplier || 0),
          })
          : null
        const tacticalApprovedAmount = overlay ? overlay.finalApprovedAmount : baseApprovedAmount
        const rawProposedTradeStressGate = isBuy && targetBucket && tacticalApprovedAmount != null
          ? evaluateProposedTradeStressGate({
            accountTotal,
            currentBucketAmounts: { ...simulatedBucketAmounts },
            targetBucket,
            proposedAmount: Number(tacticalApprovedAmount),
            stageRiskBudgetWeights: phaseStage.weights,
          })
          : null
        const proposedTradeStressGate = rawProposedTradeStressGate
          ? {
            ...rawProposedTradeStressGate,
            approvalInputHash: createHash('sha256').update(JSON.stringify({
              schemaVersion: 'portfolio.proposed-trade-stress-leg.v1',
              exposureSnapshotInputHash: latestSnapshot.inputHash,
              currentStrategyConfigHash: synced.current!.configHash,
              targetStrategyConfigHash: synced.target!.configHash,
              scenarioReviewApprovalInputHash: scenarioReview.approvalInputHash,
              leg: {
                id: `${phaseIndex + 1}.${legIndex + 1}`,
                scheduledDate: String(phase.scheduledDate || ''),
                action: String(leg.action || ''),
                symbol: String(leg.symbol || ''),
                targetBucket,
                proposedAmount: Number(tacticalApprovedAmount),
              },
              preTradeBucketAmounts: { ...simulatedBucketAmounts },
              stageRiskBudgetWeights: phaseStage.weights,
              result: rawProposedTradeStressGate,
            })).digest('hex'),
          }
          : null
        const implementationApprovedAmount = proposedTradeStressGate
          ? proposedTradeStressGate.approvedAmount
          : tacticalApprovedAmount
        const riskApprovedAmount = isRiskBuy ? implementationApprovedAmount : null
        const manualReviewAmount = isBuy && estimatedAmount != null
          ? round(Math.max(0, estimatedAmount - Number(implementationApprovedAmount || 0)))
          : 0
        if (isBuy && targetBucket && Number(implementationApprovedAmount || 0) > 0) {
          simulatedBucketAmounts[targetBucket] += Number(implementationApprovedAmount || 0)
          simulatedBucketAmounts.cash = Math.max(0, simulatedBucketAmounts.cash - Number(implementationApprovedAmount || 0))
          phaseApprovedDeployment += Number(implementationApprovedAmount || 0)
        }
        if (isRiskBuy && Number(implementationApprovedAmount || 0) > 0 && riskBucket) {
          monthlyRiskApproved.set(monthKey, Number(monthlyRiskApproved.get(monthKey) || 0) + Number(riskApprovedAmount || 0))
          lastRiskAddDate.set(riskBucket, String(phase.scheduledDate || ''))
        }
        if (isGoldBuy && Number.isFinite(incrementalGoldCapacityWithoutReview)) {
          incrementalGoldCapacityWithoutReview = Math.max(0, incrementalGoldCapacityWithoutReview - Number(riskApprovedAmount || 0))
        }
        const baseExecutionStatus = configuredStatus === 'blocked' || configuredStatus === 'review'
          ? configuredStatus
          : String(phase.scheduledDate || '') < today
            ? 'overdue_requires_reconciliation'
            : String(phase.scheduledDate || '') === today
              ? 'due'
              : 'planned'
        const executionStatus = wasReconciled
          ? 'reconciled_from_execution_fact'
          : isGoldBuy && (disasterRiskAssessment.status === 'danger' || disasterRiskAssessment.status === 'blocked')
          ? 'blocked'
          : isBuy && !driftTriggerSatisfied
            ? 'observe'
          : isBuy && proposedTradeStressGate?.status === 'blocked'
            ? 'blocked'
          : scheduledForFutureReview
            ? 'price_evidence_pending'
            : isRiskBuy && (priceGate?.multiplier === 0 || portfolioDrawdownGate.multiplier === 0)
              ? 'blocked'
              : isRiskBuy
                ? 'risk_review_required'
          : isBuy && manualReviewAmount > 0
            ? 'risk_review_required'
            : baseExecutionStatus
        return {
          id: `${phaseIndex + 1}.${legIndex + 1}`,
          scheduledDate: String(phase.scheduledDate || ''),
          phaseSummary: String(phase.summary || ''),
          stageId: String(phaseStage.stageId),
          stageName: String(phaseStage.name),
          eventType: String(phase.eventType || 'review'),
          action: String(leg.action || ''),
          symbol: String(leg.symbol || ''),
          name: String(leg.name || ''),
          quantity: leg.quantity == null ? null : Number(leg.quantity),
          estimatedAmount,
          baseApprovedAmount,
          implementationApprovedAmount,
          riskApprovedAmount,
          manualReviewAmount,
          proposedTradeStressGate,
          priceAwareExecution: isBuy ? {
            appliesToRiskBuy: isRiskBuy,
            inputStatus: !isRiskBuy
              ? 'not_applicable'
              : scheduledForFutureReview
                ? 'future_pending'
                : priceGate?.inputStatus === 'ready' && portfolioDrawdownGate.inputStatus === 'ready'
                  ? 'ready'
                  : 'blocked',
            priceState: isRiskBuy ? priceGate?.state || 'blocked' : 'not_applicable',
            rawApprovedAmountBeforeTacticalOverlay: baseApprovedAmount,
            priceMultiplier: isRiskBuy ? scheduledForFutureReview ? 0 : Number(priceGate?.multiplier || 0) : 1,
            portfolioDrawdownMultiplier: isRiskBuy ? Number(portfolioDrawdownGate.multiplier || 0) : 1,
            finalApprovedAmount: implementationApprovedAmount,
            withheldAmount: baseApprovedAmount == null
              ? 0
              : round(Math.max(0, Number(baseApprovedAmount) - Number(implementationApprovedAmount || 0))),
            blockingCodes: !isRiskBuy
              ? []
              : !driftTriggerSatisfied
                ? ['strict_drift_threshold_not_met']
              : scheduledForFutureReview
                ? ['future_price_evidence_pending']
                : [...new Set([...(priceGate?.blockingCodes || []), ...portfolioDrawdownGate.blockingCodes])],
            reviewCodes: [...new Set([
              ...(isRiskBuy ? scenarioReview.blockingCodes : []),
              ...(proposedTradeStressGate?.blockingCodes || []),
            ])],
            reasons: !isRiskBuy
              ? ['债券或现金腿不使用风险资产价格乘数，但仍受阶段、现金、标的和复核额度上限约束。']
              : !driftTriggerSatisfied
                ? [`该桶低配${round(targetBucketGapPercentagePoints, 4)}个百分点，未严格超过${driftThreshold}个百分点研究带宽，不形成买入金额。`]
              : scheduledForFutureReview
                ? ['未来复核日不得使用今天的价格信号预先批准；届时以不晚于决策日的新鲜周频证据重跑。']
                : [...(priceGate?.reasons || []), ...portfolioDrawdownGate.reasons],
            evaluatedAsOf: today,
            nextReviewDate,
          } : null,
          riskGate: isGoldBuy
            ? disasterRiskAssessment.controls.incrementalGoldAction
            : isEquityBuy
              ? 'stage_gap_and_batch_month_interval_controls_required'
              : 'not_applicable',
          riskControls: isRiskBuy ? {
            maxPerBatchAmount: round(riskBatchCap),
            maxCombinedRiskAddsPerMonthAmount: round(monthlyRiskCap),
            minimumDaysBetweenSameBucketAdds: Number(controls.minimumDaysBetweenSameRiskBucketAdds),
            priorKnownOrPlannedAddDate: priorRiskAddDate,
            daysSincePriorKnownOrPlannedAdd: Number.isFinite(daysSincePriorRiskAdd) ? daysSincePriorRiskAdd : null,
            intervalSatisfied,
            simulatedPostTradeBucketAmount: riskBucket ? round(simulatedBucketAmounts[riskBucket]) : null,
            stageBucketCeilingAmount: riskBucket ? round(accountTotal * Number(phaseStage.weights[riskBucket]) / 100) : null,
          } : null,
          allocationControls: isBuy && targetBucket ? {
            targetBucket,
            targetBucketGapPercentagePoints: round(targetBucketGapPercentagePoints, 4),
            strictDriftThresholdPercentagePoints: driftThreshold,
            driftTriggerSatisfied,
            simulatedPostTradeBucketAmount: round(simulatedBucketAmounts[targetBucket]),
            stageBucketCeilingAmount: round(accountTotal * Number(phaseStage.weights[targetBucket]) / 100),
            simulatedPostTradeCashAmount: round(simulatedBucketAmounts.cash),
            stageCashFloorAmount: round(accountTotal * Number(phaseStage.weights.cash) / 100),
            maxAnyInstrumentBuyAmount: round(instrumentBatchCap),
            maxTotalDeploymentPerReviewAmount: round(reviewDeploymentCap),
            approvedDeploymentThisReviewAmount: round(phaseApprovedDeployment),
          } : null,
          destination: String(leg.destination || ''),
          executionStatus,
          condition: String(leg.condition || ''),
          reason: String(leg.reason || ''),
          amountPrecision: leg.estimatedAmount == null ? 'not_applicable' : 'indicative_recalculate_after_settlement',
        }
      }),
    })})
    const tradeAdvice = phases.flatMap((phase: any) => phase.legs)
    const proposedTradeStressReview = (() => {
      const buyLegs = tradeAdvice.filter((leg: any) => leg.action === 'buy')
      const reviewedLegs = buyLegs.filter((leg: any) => leg.proposedTradeStressGate)
      const evidence = {
        schemaVersion: 'portfolio.proposed-trade-stress-review.v1',
        exposureSnapshotInputHash: latestSnapshot.inputHash,
        currentStrategyConfigHash: synced.current!.configHash,
        targetStrategyConfigHash: synced.target!.configHash,
        scenarioReviewApprovalInputHash: scenarioReview.approvalInputHash,
        legs: reviewedLegs.map((leg: any) => ({
          id: leg.id,
          scheduledDate: leg.scheduledDate,
          symbol: leg.symbol,
          baseApprovedAmount: leg.baseApprovedAmount,
          implementationApprovedAmount: leg.implementationApprovedAmount,
            stressGateApprovalInputHash: leg.proposedTradeStressGate.approvalInputHash,
        })),
      }
      return {
        schemaVersion: 'portfolio.proposed-trade-stress-review.v1',
        status: reviewedLegs.length === buyLegs.length ? 'complete_manual_review_only' : 'incomplete_blocked',
        buyLegCount: buyLegs.length,
        reviewedLegCount: reviewedLegs.length,
        reducedLegCount: reviewedLegs.filter((leg: any) => leg.proposedTradeStressGate.status === 'reduced').length,
        blockedLegCount: reviewedLegs.filter((leg: any) => leg.proposedTradeStressGate.status === 'blocked').length,
        approvalInputHash: createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
        automaticTradingAllowed: false,
      }
    })()
    const nearTermPlan = phases.filter((phase: any) => phase.scheduledDate >= today && phase.scheduledDate <= nearTermHorizonEnd)
    return {
      schemaVersion: 'portfolio.current-advice.v3',
      planningModelVersion: 'all_bucket_cashflow.v2',
      generatedAt: new Date().toISOString(),
      asOfDate: today,
      userId,
      sourceOperationId: saved.operation.id,
      defaultBacktestOperationId: pinned?.operationId || null,
      researchEvidence: {
        operationId: saved.operation.id,
        period: saved.study.period,
        sourceHash: saved.study.dataAudit.sourceHash,
        targetDefinitionCompatible: BUCKETS.every((bucket) => Math.abs(Number(targetResult.strategy.weights[bucket]) - Number(synced.target!.config.weights[bucket])) < 0.0001),
        currentSnapshotSameAsBacktest: latestSnapshot.id === saved.study.currentExposureSnapshot.id,
        backtestSnapshotId: saved.study.currentExposureSnapshot.id,
        adviceSnapshotId: latestSnapshot.id,
        adviceSnapshotInputHash: latestSnapshot.inputHash,
        note: latestSnapshot.id === saved.study.currentExposureSnapshot.id
          ? '交易建议与回测使用同一当前仓位快照。'
          : '交易建议已按最新ready快照重算；长期回测用于验证目标规则，不把旧快照权重当作当前仓位。',
      },
      workflowAssessment: {
        status: 'conditional_manual_guidance_only',
        snapshotDataQuality: latestQuality.status,
        snapshotAsOf: latestSnapshot.asOf.toISOString(),
        snapshotAgeDays,
        blockerCodes: latestBlockers,
        settlementDayRecalculationRequired: true,
        lockAndOpenDateConditionsRequired: true,
        releaseSettlementCoolingOffStateAutomation: 'execution_fact_state_machine_enforced_manual_evidence_required',
        riskBudgetReconciliationAutomation: 'planning_cap_only_actual_orders_require_manual_reconciliation',
        actualAccountHighWatermarkAutomation: 'not_available_research_proxy_is_not_transaction_evidence',
      },
      transactionReadiness: {
        isTransactionGrade: false,
        guidanceLevel: 'conditional_manual_rebalance_plan',
        amountPrecision: 'indicative_recalculate_after_settlement',
        passedGates: [
          'economic_exposure_snapshot_ready',
          ...(snapshotAgeDays <= 3 ? ['snapshot_timestamp_recent_for_planning_only'] : []),
          'target_policy_versioned',
          'allocation_plan_cas_and_operation_persistence_atomic',
          'external_order_creation_disabled',
        ],
        blockingGates: [
          ...(snapshotAgeDays > 3 ? ['fresh_holdings_snapshot_required'] : []),
          'broker_screenshot_and_database_total_must_be_reconciled',
          'pending_transactions_must_be_reconciled',
          'open_shares_and_redemption_fee_must_be_confirmed_on_platform',
          'settlement_evidence_must_be_confirmed',
          ...(executionFactReconciliation.status === 'covered_by_latest_exposure_snapshot'
            ? []
            : ['execution_fact_reconciliation_requires_manual_evidence']),
          'actual_monthly_risk_additions_must_be_reconciled',
          'actual_cashflow_adjusted_account_nav_required_for_transaction_grade_drawdown_gate',
          'settlement_day_total_and_bucket_gaps_must_be_recalculated',
          'formal_trading_human_acceptance_pending',
          'order_creation_gate_locked',
        ],
        preTradeChecks: [
          '确认上一批申购、赎回和分红全部到账，禁止重复下单',
          '重新导入当日九项持仓、现金、在途交易和可赎回份额',
          '用当日总资产计算当前阶段目标额、终局10/30/30/30差距和±3个百分点研究带宽',
          '核对到账后已满5个共同交易日、同桶已间隔20日、当月黄金与权益实盘新增额',
          '核对单标的买入不超过账户3%，同一复核日所有买入合计不超过4%',
          '只执行超出带宽且不受锁定期限制的差额',
          '核对赎回费、申购费、到账日和平台最小交易额',
        ],
      },
      currentStrategyVersion: {
        id: synced.current.id,
        version: synced.current.version,
        status: synced.current.status,
        configHash: synced.current.configHash,
        sourceRef: synced.current.config.sourceRef,
      },
      executionFactReconciliation,
      targetStrategyVersion: {
        id: synced.target.id,
        version: synced.target.version,
        status: synced.target.status,
        configHash: synced.target.configHash,
        sourceRef: synced.target.config.sourceRef,
      },
      account: {
        scope: '支付宝投资账户',
        accountTotal,
        outsideCashIncluded: false,
        cashPolicy: '账户内现金固定目标10%，仅用于组合调仓；账户外储蓄不参与投资。',
      },
      currentWeights,
      targetWeights: implementationTargetWeights,
      decisionKernel,
      implementationTarget: {
        stageId: activeStage.stageId,
        stageName: activeStage.name,
        startDate: activeStage.startDate,
        endDate: activeStage.endDate,
        weights: implementationTargetWeights,
        objective: activeStage.objective,
        estimatedSynchronizedStressLossPercent: activeStage.estimatedSynchronizedStressLossPercent,
      },
      terminalTargetWeights,
      bucketGaps,
      terminalBucketGaps,
      targetInstruments: synced.target.config.instrumentSlices,
      transitionBaseline: ALIPAY_TRANSITION_BASELINE,
      disasterRiskAssessment,
      priceAwareExecutionPolicy: {
        schemaVersion: 'portfolio.price-aware-execution.v3',
        mode: 'research_manual_plan',
        reviewFrequency: 'weekly_last_common_trading_day',
        evaluatedAsOf: today,
        nextReviewDate,
        nextReviewDateStatus: 'calendar_friday_candidate_requires_common_trading_day_confirmation',
        noLookaheadRule: 'only_observations_on_or_before_decision_date_are_eligible',
        missingRiskDataAction: 'freeze_risk_buy',
        priceGates,
        portfolioDrawdownGate,
        evidence: {
          sourceOperationId: saved.operation.id,
          sourceHash: saved.study.dataAudit.sourceHash,
          proxyContract: saved.study.proxyContract.filter((item) => item.bucket === 'gold' || item.bucket === 'equity'),
          portfolioCurveBasis: 'historical_proxy_replay_of_current_lookthrough_weights_not_actual_account_nav',
          analysisRowCount: analysisRows.length,
          futureObservationDetected,
        },
        scenarioReview,
        proposedTradeStressReview,
      },
      transitionPolicy,
      planningHorizon: { startDate: today, endDate: planningHorizonEnd, months: monthSpan(today, planningHorizonEnd) },
      nearTermHorizon: { startDate: today, endDate: nearTermHorizonEnd, months: 4 },
      phases,
      nearTermPlan,
      fourMonthPlan: nearTermPlan,
      tradeAdvice,
      rules: synced.target.config.rebalance,
      explanation: [
        '终局仍为10/30/30/30，但先执行当前保守阶段目标；最早2028-12-31再次人工确认后才完成终局。',
        '009725与013785按份额开放日期分阶段退出；解禁日只赎回，不与风险资产买入合并。',
        '每笔到账并核验后至少间隔5个共同交易日，再按当日穿透总资产和当前阶段目标重算；表内金额只是上限。',
        '黄金与权益单桶单批不超过账户1.5%，两者单月新增合计不超过3%，同一桶两次新增至少间隔20日。',
        '任一标的单批不超过账户3%，同一复核日全部买入合计不超过4%；未使用资金可继续留在现金。',
        '黄金灾年预警为warning时，未获再次确认只补至27%带宽下沿；danger或证据阻断时冻结新增黄金，但不机械卖出现有仓位。',
        '组合回撤门禁当前使用同源资产桶代理回放，只能用于研究缩量；在形成现金流调整后的真实支付宝账户净值高水位前，不具备交易级资格。',
        '确定性极端场景已进入建议审批证据哈希；候选未通过发布线时，风险腿继续保持人工复核，不会自动创建订单。',
        '021634在2027年1月只复核，不在用户再次确认前自动退出。',
      ],
      approval: {
        status: 'policy_confirmed_execution_not_confirmed',
        confirmedBy: 'user',
        confirmedAt: '2026-10-24',
        scope: 'conservative_transition_policy_only',
      },
      executionBoundary: {
        allowedActions: ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
        prohibitedActions: ['ADD', 'REDUCE', 'ORDER_CREATE', 'AUTO_TRADE'],
        createsExternalOrder: false,
      },
      notTradingAdvice: true,
    }
  },
}
