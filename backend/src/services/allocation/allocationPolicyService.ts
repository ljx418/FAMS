import { prisma } from '../../db/prisma.js'
import { ensureUser } from '../../utils/user.js'
import { fundExposureSnapshotService } from './fundExposureSnapshotService.js'
import { calculatePortfolioExposure, type ExposureBucketKey } from './portfolioExposureCalculator.js'
import {
  ALIPAY_ALLOCATION_STRATEGY,
  ALIPAY_PERMANENT_PORTFOLIO_STRATEGY,
  ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION,
  resolveAlipayAllocationStrategy,
} from './alipayAllocationStrategy.js'

export type AllocationBucketKey = 'cash' | 'gold' | 'bond' | 'equity'

export type AllocationPositionInput = {
  marketValue: number | null
  tags: string
  labels: string
  asset: { type: string; symbol: string; name: string }
}

export type AllocationBucketStatus = {
  key: AllocationBucketKey | 'core' | 'volatility' | 'trading_cash'
  tag: string
  label: string
  targetRatio: number
  targetValue: number
  currentValue: number
  currentRatio: number
  gapValue: number
  deviationPctPoint: number
  triggered: boolean
  triggerReason: string
  lowerPct?: number
  upperPct?: number
  lowerAmount?: number
  upperAmount?: number
}

const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const roundRatio = (value: number) => Math.round((value + Number.EPSILON) * 10000) / 10000

const parseStrings = (value: string) => {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export function isAlipayPosition(position: AllocationPositionInput) {
  return parseStrings(position.labels).includes('账户:支付宝')
    || parseStrings(position.tags).some((tag) => tag.startsWith('支付宝·'))
}

export function classifyAlipayBucket(position: AllocationPositionInput): AllocationBucketKey | null {
  if (!isAlipayPosition(position)) return null
  const markers = [...parseStrings(position.tags), ...parseStrings(position.labels)]
  if (markers.some((value) => value.includes('资产桶:黄金') || value === '支付宝·黄金')) return 'gold'
  if (markers.some((value) => value.includes('资产桶:债券') || value === '支付宝·债券')) return 'bond'
  if (markers.some((value) => value.includes('资产桶:现金') || value === '支付宝·现金') || position.asset.type === 'cash') return 'cash'
  if (markers.some((value) => value.includes('资产桶:权益') || value === '支付宝·权益')) return 'equity'
  return null
}

type AlipayStrategyContract = typeof ALIPAY_ALLOCATION_STRATEGY | typeof ALIPAY_PERMANENT_PORTFOLIO_STRATEGY

const buildAlipayDefinitions = (strategy: AlipayStrategyContract): Array<{
  key: AllocationBucketKey
  tag: string
  label: string
  targetRatio: number
}> => [
  { key: 'cash', tag: '支付宝·现金', label: '现金/存款', targetRatio: strategy.weights.cash },
  { key: 'gold', tag: '支付宝·黄金', label: '黄金', targetRatio: strategy.weights.gold },
  { key: 'bond', tag: '支付宝·债券', label: strategy.id === ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id ? '长期债券' : '债券', targetRatio: strategy.weights.bond },
  { key: 'equity', tag: '支付宝·权益', label: strategy.id === ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id ? '股票' : '权益（红利低波+A500）', targetRatio: strategy.weights.equity },
]

const brokerDefinitions = [
  { key: 'core' as const, tag: '同花顺·核心仓', label: '核心仓', targetRatio: 50 },
  { key: 'volatility' as const, tag: '同花顺·波动仓', label: '波动仓上限', targetRatio: 25 },
  { key: 'trading_cash' as const, tag: '同花顺·交易现金', label: '交易现金下限', targetRatio: 25 },
]

function allocateTargets(total: number, ratios: number[]) {
  const cents = Math.round(total * 100)
  const raw = ratios.map((ratio) => cents * ratio / 100)
  const floor = raw.map(Math.floor)
  let remainder = cents - floor.reduce((sum, value) => sum + value, 0)
  const order = raw.map((value, index) => ({ index, fraction: value - floor[index] }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index)
  for (const item of order) {
    if (remainder <= 0) break
    floor[item.index] += 1
    remainder -= 1
  }
  return floor.map((value) => value / 100)
}

function buildStatuses(
  total: number,
  definitions: Array<{ key: any; tag: string; label: string; targetRatio: number }>,
  currentByTag: Map<string, number>,
  thresholdPctPoint: number | null,
) {
  const targets = allocateTargets(total, definitions.map((item) => item.targetRatio))
  return definitions.map((definition, index): AllocationBucketStatus => {
    const currentValue = roundMoney(currentByTag.get(definition.tag) || 0)
    const currentRatio = total > 0 ? currentValue / total * 100 : 0
    const deviationPctPoint = currentRatio - definition.targetRatio
    const triggered = thresholdPctPoint !== null && Math.abs(deviationPctPoint) > thresholdPctPoint
    return {
      ...definition,
      targetValue: targets[index],
      currentValue,
      currentRatio: roundRatio(currentRatio),
      gapValue: roundMoney(targets[index] - currentValue),
      deviationPctPoint: roundRatio(deviationPctPoint),
      triggered,
      triggerReason: thresholdPctPoint === null
        ? '同花顺子层保持既有目标，本阶段不应用支付宝3个百分点门槛。'
        : triggered
          ? `绝对偏离 ${Math.abs(deviationPctPoint).toFixed(2)} 个百分点，大于 ${thresholdPctPoint}。`
          : `绝对偏离 ${Math.abs(deviationPctPoint).toFixed(2)} 个百分点，不大于 ${thresholdPctPoint}。`,
    }
  })
}

export function buildAllocationPlanFromPositions(
  positions: AllocationPositionInput[],
  metadata: {
    approvedAt?: string
    capturedAt?: string
    previousPlan?: Record<string, unknown> | null
    settings?: Record<string, unknown>
    asOf?: Date
  } = {},
) {
  const strategyResolution = resolveAlipayAllocationStrategy(metadata.settings || {}, metadata.asOf || new Date())
  const alipayStrategy = strategyResolution.strategy
  const alipayDefinitions = buildAlipayDefinitions(alipayStrategy)
  const currentByTag = new Map<string, number>()
  const currentBySymbol = new Map<string, number>()
  const unknownAlipay: string[] = []
  for (const position of positions) {
    const marketValue = Number(position.marketValue || 0)
    currentBySymbol.set(position.asset.symbol, (currentBySymbol.get(position.asset.symbol) || 0) + marketValue)
    const tags = parseStrings(position.tags)
    for (const tag of tags) currentByTag.set(tag, (currentByTag.get(tag) || 0) + marketValue)
    if (isAlipayPosition(position) && !classifyAlipayBucket(position)) unknownAlipay.push(position.asset.symbol)
  }
  const alipayTotal = alipayDefinitions.reduce((sum, item) => sum + (currentByTag.get(item.tag) || 0), 0)
  const brokerTotal = brokerDefinitions.reduce((sum, item) => sum + (currentByTag.get(item.tag) || 0), 0)
  const alipayBuckets = buildStatuses(
    alipayTotal,
    alipayDefinitions,
    currentByTag,
    strategyResolution.manualDraftAllowed ? 3 : null,
  ).map((bucket) => strategyResolution.manualDraftAllowed ? bucket : {
    ...bucket,
    triggered: false,
    triggerReason: strategyResolution.confirmationRequired
      ? '当前目标策略已到期；确认后续策略前停止生成新的再平衡草案。'
      : '当前策略尚未生效，不生成新的再平衡草案。',
  })
  const brokerBuckets = buildStatuses(brokerTotal, brokerDefinitions, currentByTag, null)
  const bucketByKey = new Map(alipayBuckets.map((bucket) => [bucket.key, bucket]))
  const rebalanceRequired = strategyResolution.manualDraftAllowed && alipayBuckets.some((bucket) => bucket.triggered)
  const finalEquityValue = (bucketByKey.get('equity')?.targetValue || 0) / 2
  const equityExits = rebalanceRequired
    ? ['013597', '021634'].map((symbol) => ({
        symbol,
        amount: roundMoney(currentBySymbol.get(symbol) || 0),
        reason: symbol === '013597' ? '退出行业集中基金' : '退出港股QDII',
      })).filter((item) => item.amount > 0)
    : []
  const approvedAt = metadata.approvedAt || new Date().toISOString()
  const capturedAt = metadata.capturedAt || new Date().toISOString()
  return {
    schemaVersion: 'fams.approved-allocation-plan.v3',
    calculationMode: 'product_bucket_legacy' as const,
    rebalanceDecisionBasis: 'directAllocation' as const,
    name: `${alipayStrategy.name}＋同花顺核心/波动/现金`,
    status: strategyResolution.confirmationRequired ? 'confirmation_required' as const : 'approved' as const,
    approvedAt,
    capturedAt,
    generatedAt: new Date().toISOString(),
    totalAssetValue: roundMoney(alipayTotal + brokerTotal),
    currency: 'CNY',
    scope: 'alipay_only' as const,
    strategyContract: {
      ...alipayStrategy,
      status: strategyResolution.status,
    },
    strategyTransition: {
      confirmationRequired: strategyResolution.confirmationRequired,
      manualDraftAllowed: strategyResolution.manualDraftAllowed,
      confirmation: strategyResolution.confirmation,
      nextStrategy: strategyResolution.nextStrategy,
      transitionAfter: ALIPAY_ALLOCATION_STRATEGY.effectiveUntil,
      userMessage: strategyResolution.confirmationRequired
        ? '当前目标策略已到期。确认后续策略后才会恢复草案；确认不是下单授权。'
        : strategyResolution.status === 'permanent_active'
          ? '永久组合研究模板已由用户一次确认启用。'
          : ALIPAY_ALLOCATION_STRATEGY.effectiveUntil
            ? `当前使用${ALIPAY_ALLOCATION_STRATEGY.name}，有效至 ${ALIPAY_ALLOCATION_STRATEGY.effectiveUntil}。`
            : `当前使用${ALIPAY_ALLOCATION_STRATEGY.name}，持续有效，账户外现金不计入调仓基数。`,
    },
    rebalancePolicy: {
      accountId: 'alipay',
      method: 'absolute_percentage_point_deviation' as const,
      thresholdPctPoint: 3,
      comparison: 'strictly_greater_than' as const,
      targetOnTrigger: 'full_target' as const,
      pacing: 'rrg_conditioned_four_quarters' as const,
      confirmationMode: 'confirmed_then_ledger' as const,
    },
    accounts: [
      {
        id: 'alipay', name: '支付宝', strategy: alipayStrategy.label,
        currentValue: roundMoney(alipayTotal),
        description: '长期配置账户；偏离目标严格大于3个百分点时生成复核草案。',
        buckets: alipayBuckets,
      },
      {
        id: 'tonghuashun', name: '同花顺', strategy: '核心仓＋波动仓＋交易现金',
        currentValue: roundMoney(brokerTotal),
        description: '保持核心仓50%、波动仓上限25%、交易现金下限25%的既有子层管理。',
        buckets: brokerBuckets,
      },
    ],
    strategyActions: {
      rebalanceRequired,
      triggeredBuckets: alipayBuckets.filter((bucket) => bucket.triggered).map((bucket) => bucket.key),
      bondReductionTarget: rebalanceRequired ? roundMoney(Math.max(0, -(bucketByKey.get('bond')?.gapValue || 0))) : 0,
      goldIncreaseTarget: rebalanceRequired ? roundMoney(Math.max(0, bucketByKey.get('gold')?.gapValue || 0)) : 0,
      equityNetIncreaseTarget: rebalanceRequired ? roundMoney(Math.max(0, bucketByKey.get('equity')?.gapValue || 0)) : 0,
      cashIncreaseTarget: rebalanceRequired ? roundMoney(Math.max(0, bucketByKey.get('cash')?.gapValue || 0)) : 0,
      equityExits,
      equityBuys: (rebalanceRequired ? [
        {
          symbol: '007467',
          amount: roundMoney(Math.max(0, finalEquityValue - (currentBySymbol.get('007467') || 0))),
          finalTargetValue: roundMoney(finalEquityValue),
        },
        {
          symbol: '022430',
          amount: roundMoney(Math.max(0, finalEquityValue - (currentBySymbol.get('022430') || 0))),
          finalTargetValue: roundMoney(finalEquityValue),
        },
      ] : []).filter((item) => item.amount > 0),
      bondSourcePolicy: 'redeemable_lowest_cost_first_from_009725_013785_preserve_014086',
      trancheRatios: [0.25, 0.25, 0.25, 0.25],
    },
    classification: {
      status: unknownAlipay.length === 0 ? 'complete' : 'blocked',
      unknownAlipaySymbols: unknownAlipay,
    },
    sourceReconciliation: metadata.previousPlan && (metadata.previousPlan as any).sourceReconciliation
      ? (metadata.previousPlan as any).sourceReconciliation
      : null,
    executionBoundary: {
      createsBrokerOrder: false,
      humanConfirmationRequired: true,
      manualDraftAllowed: strategyResolution.manualDraftAllowed,
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
      note: strategyResolution.confirmationRequired
        ? '策略到期且尚未确认切换，当前不生成新草案；确认只启用研究模板，不创建订单。'
        : '仓位缺口和分批交易仅形成待确认本地草案；不自动创建或发送支付宝/券商订单。',
    },
  }
}

class AllocationPolicyService {
  private async getConfirmedAccountTotal(userId: string) {
    const capture = await prisma.screenshotCapture.findFirst({
      where: {
        userId,
        documentType: 'fund_portfolio',
        status: { in: ['confirmed', 'partially_confirmed'] },
      },
      include: { rows: { orderBy: { rowIndex: 'asc' } } },
      orderBy: [{ confirmedAt: 'desc' }, { createdAt: 'desc' }],
    })
    if (!capture) return { total: null, evidenceRef: null, reconciliation: null }
    const rows = capture.rows.filter((row) => row.status === 'confirmed')
    const parse = (value: string) => {
      try { return JSON.parse(value || '{}') as Record<string, any> } catch { return {} }
    }
    const account = rows.find((row) => row.rowType === 'account_summary')
    const fields = parse(account?.fieldsJson || '{}')
    const statedTotal = Number(fields.totalAssets)
    const availableCash = Number(fields.availableCash)
    const holdingTotal = rows.filter((row) => row.rowType === 'holding').reduce((sum, row) => sum + (Number(parse(row.fieldsJson).marketValue) || 0), 0)
    const calculatedTotal = roundMoney(holdingTotal + (Number.isFinite(availableCash) ? availableCash : 0))
    const variance = Number.isFinite(statedTotal) ? roundMoney(statedTotal - calculatedTotal) : null
    const exact = variance !== null && Math.abs(variance) <= 0.01
    return {
      total: exact ? roundMoney(statedTotal) : null,
      evidenceRef: `screenshot-capture:${capture.id}`,
      reconciliation: {
        status: exact ? 'exact' : 'failed',
        captureId: capture.id,
        accountHeadlineValue: Number.isFinite(statedTotal) ? roundMoney(statedTotal) : null,
        positionRowsValue: calculatedTotal,
        variance,
        tolerance: 0.01,
        note: exact ? '已确认截图的账户总额、持仓行与可用现金精确对账。' : '已确认截图未通过账户总额对账，穿透金额草案被阻断。',
      },
    }
  }

  private buildLookthroughPlan(params: {
    legacyPlan: ReturnType<typeof buildAllocationPlanFromPositions>
    exposure: ReturnType<typeof calculatePortfolioExposure>
    portfolioExposureSnapshotId: string
    positions: AllocationPositionInput[]
  }) {
    const { legacyPlan, exposure } = params
    const strategy = legacyPlan.strategyContract
    const definitions = buildAlipayDefinitions(strategy as AlipayStrategyContract)
    const targets = allocateTargets(exposure.accountTotal, definitions.map((item) => item.targetRatio))
    const effective = exposure.effectiveExposure
    const alipayBuckets = definitions.map((definition, index): AllocationBucketStatus => {
      const row = effective[definition.key as ExposureBucketKey]
      const targetRatio = definition.targetRatio
      const targetValue = targets[index]
      const deviation = row.ratioPct - targetRatio
      const intervalAbove = row.lowerPct > targetRatio + 3
      const intervalBelow = row.upperPct < targetRatio - 3
      const triggered = exposure.dataQuality.status === 'ready'
        && legacyPlan.strategyTransition.manualDraftAllowed
        && (intervalAbove || intervalBelow)
      const pointBeyond = Math.abs(deviation) > 3
      return {
        ...definition,
        targetValue,
        currentValue: row.amount,
        currentRatio: row.ratioPct,
        gapValue: roundMoney(targetValue - row.amount),
        deviationPctPoint: roundRatio(deviation),
        triggered,
        triggerReason: exposure.dataQuality.status !== 'ready'
          ? `穿透数据未就绪：${exposure.dataQuality.blockers.join('、')}`
          : triggered
            ? `穿透区间 ${row.lowerPct.toFixed(2)}%～${row.upperPct.toFixed(2)}% 整体越过目标±3个百分点。`
            : pointBeyond
              ? `点估计偏离超过3个百分点，但穿透区间 ${row.lowerPct.toFixed(2)}%～${row.upperPct.toFixed(2)}% 跨越门槛，仅复核、不生成金额。`
              : `穿透区间 ${row.lowerPct.toFixed(2)}%～${row.upperPct.toFixed(2)}% 未整体越过目标±3个百分点。`,
        lowerPct: row.lowerPct,
        upperPct: row.upperPct,
        lowerAmount: row.lowerAmount,
        upperAmount: row.upperAmount,
      } as AllocationBucketStatus
    })
    const broker = legacyPlan.accounts.find((account) => account.id === 'tonghuashun')!
    const byKey = new Map(alipayBuckets.map((bucket) => [bucket.key, bucket]))
    const rebalanceRequired = exposure.dataQuality.status === 'ready' && alipayBuckets.some((bucket) => bucket.triggered)
    const currentBySymbol = new Map<string, number>()
    for (const position of params.positions) currentBySymbol.set(position.asset.symbol, (currentBySymbol.get(position.asset.symbol) || 0) + Number(position.marketValue || 0))
    let remainingEquityExit = Math.max(0, -(byKey.get('equity')?.gapValue || 0))
    const equityExits = rebalanceRequired ? ['013597', '021634'].flatMap((symbol) => {
      const held = currentBySymbol.get(symbol) || 0
      const amount = roundMoney(Math.min(held, remainingEquityExit))
      remainingEquityExit = roundMoney(Math.max(0, remainingEquityExit - amount))
      return amount > 0 ? [{ symbol, amount, reason: symbol === '013597' ? '退出行业集中基金' : '退出港股QDII' }] : []
    }) : []
    const equityIncrease = rebalanceRequired ? Math.max(0, byKey.get('equity')?.gapValue || 0) : 0
    const equityBuys = equityIncrease > 0 ? ['007467', '022430'].map((symbol) => ({
      symbol,
      amount: roundMoney(equityIncrease / 2),
      finalTargetValue: roundMoney((currentBySymbol.get(symbol) || 0) + equityIncrease / 2),
    })) : []
    return {
      ...legacyPlan,
      schemaVersion: 'fams.alipay-allocation-plan.v4',
      calculationMode: exposure.calculationMode,
      rebalanceDecisionBasis: exposure.rebalanceDecisionBasis,
      generatedAt: new Date().toISOString(),
      capturedAt: exposure.asOf,
      totalAssetValue: roundMoney(exposure.accountTotal + broker.currentValue),
      portfolioExposureSnapshotId: params.portfolioExposureSnapshotId,
      exposureInputHash: exposure.inputHash,
      directAllocation: exposure.directAllocation,
      effectiveExposure: exposure.effectiveExposure,
      positionContributions: exposure.positionContributions,
      fundExposureInputs: exposure.fundExposureInputs,
      dataQuality: exposure.dataQuality,
      exposurePolicy: exposure.exposurePolicy,
      accounts: [{
        ...legacyPlan.accounts.find((account) => account.id === 'alipay')!,
        currentValue: exposure.accountTotal,
        description: '经济暴露穿透口径；只有不确定区间整体越过目标±3个百分点时才生成复核草案。',
        buckets: alipayBuckets,
      }, broker],
      strategyActions: {
        ...legacyPlan.strategyActions,
        rebalanceRequired,
        triggeredBuckets: alipayBuckets.filter((bucket) => bucket.triggered).map((bucket) => bucket.key),
        bondReductionTarget: rebalanceRequired ? roundMoney(Math.max(0, -(byKey.get('bond')?.gapValue || 0))) : 0,
        goldIncreaseTarget: rebalanceRequired ? roundMoney(Math.max(0, byKey.get('gold')?.gapValue || 0)) : 0,
        equityNetIncreaseTarget: rebalanceRequired ? roundMoney(equityIncrease) : 0,
        cashIncreaseTarget: rebalanceRequired ? roundMoney(Math.max(0, byKey.get('cash')?.gapValue || 0)) : 0,
        equityExits,
        equityBuys,
      },
      classification: {
        status: exposure.dataQuality.status === 'ready' ? 'complete' as const : 'blocked' as const,
        unknownAlipaySymbols: exposure.dataQuality.blockers.filter((item) => item.startsWith('fund_exposure_')).map((item) => item.split(':')[1]).filter(Boolean),
      },
    }
  }

  async getCurrentPlan(userId: string, asOf = new Date()) {
    const user = await ensureUser(prisma, userId)
    const [positions, accountTotal] = await Promise.all([
      prisma.position.findMany({ where: { userId, status: 'open' }, include: { asset: true } }),
      this.getConfirmedAccountTotal(userId),
    ])
    let settings: Record<string, any> = {}
    try { settings = JSON.parse(user.settings || '{}') } catch { settings = {} }
    const stored = settings.approvedAllocationPlan as Record<string, any> | undefined
    const legacyPlan = buildAllocationPlanFromPositions(positions, {
      approvedAt: ['fams.approved-allocation-plan.v2', 'fams.approved-allocation-plan.v3', 'fams.alipay-allocation-plan.v4'].includes(String(stored?.schemaVersion || '')) ? stored?.approvedAt : undefined,
      capturedAt: ['fams.approved-allocation-plan.v2', 'fams.approved-allocation-plan.v3', 'fams.alipay-allocation-plan.v4'].includes(String(stored?.schemaVersion || '')) ? stored?.capturedAt : undefined,
      previousPlan: stored || null,
      settings,
      asOf,
    })
    const exposurePositions = await fundExposureSnapshotService.preparePositionInputs(positions, asOf)
    const exposure = calculatePortfolioExposure({
      userId,
      positions: exposurePositions,
      accountTotal: accountTotal.total,
      asOf,
      accountTotalEvidenceRef: accountTotal.evidenceRef,
    })
    const snapshot = await prisma.portfolioExposureSnapshot.upsert({
      where: { userId_inputHash: { userId, inputHash: exposure.inputHash } },
      create: {
        userId,
        positionSnapshotRef: accountTotal.evidenceRef,
        accountTotal: exposure.accountTotal,
        positionMarketValueTotal: exposure.positionMarketValueTotal,
        unreconciledAccountValue: exposure.unreconciledAccountValue,
        calculationMode: exposure.calculationMode,
        policyVersion: exposure.exposurePolicy.version,
        policyHash: exposure.exposurePolicy.hash,
        asOf,
        directAllocationJson: JSON.stringify(exposure.directAllocation),
        effectiveExposureJson: JSON.stringify(exposure.effectiveExposure),
        positionContributionsJson: JSON.stringify(exposure.positionContributions),
        fundExposureInputsJson: JSON.stringify(exposure.fundExposureInputs),
        dataQualityJson: JSON.stringify(exposure.dataQuality),
        blockerCodesJson: JSON.stringify(exposure.dataQuality.blockers),
        warningCodesJson: JSON.stringify(exposure.dataQuality.warnings),
        inputHash: exposure.inputHash,
        schemaVersion: exposure.schemaVersion,
      },
      update: {},
    })
    return {
      ...this.buildLookthroughPlan({ legacyPlan, exposure, portfolioExposureSnapshotId: snapshot.id, positions }),
      sourceReconciliation: accountTotal.reconciliation,
    }
  }

  async confirmPermanentPortfolioStrategy(input: {
    userId: string
    confirmed: boolean
    confirmedBy: string
    asOf?: Date
  }) {
    if (input.confirmed !== true || !input.confirmedBy.trim()) {
      const error = new Error('必须明确确认并填写确认人') as Error & { statusCode?: number }
      error.statusCode = 400
      throw error
    }
    const asOf = input.asOf || new Date()
    const user = await ensureUser(prisma, input.userId)
    let settings: Record<string, any> = {}
    try { settings = JSON.parse(user.settings || '{}') } catch { settings = {} }
    const resolution = resolveAlipayAllocationStrategy(settings, asOf)
    if (resolution.status === 'permanent_active') return this.getCurrentPlan(input.userId, asOf)
    if (!resolution.confirmationRequired) {
      const error = new Error(ALIPAY_ALLOCATION_STRATEGY.effectiveUntil
        ? `当前目标策略在 ${ALIPAY_ALLOCATION_STRATEGY.effectiveUntil} 前仍有效，不能提前切换`
        : '当前10/30/30/30目标策略持续有效，未经新的明确确认不切换策略') as Error & { statusCode?: number }
      error.statusCode = 409
      throw error
    }
    const confirmation = {
      schemaVersion: ALIPAY_STRATEGY_TRANSITION_SCHEMA_VERSION,
      confirmed: true as const,
      confirmedAt: asOf.toISOString(),
      confirmedBy: input.confirmedBy.trim(),
      fromStrategyId: ALIPAY_ALLOCATION_STRATEGY.id,
      toStrategyId: ALIPAY_PERMANENT_PORTFOLIO_STRATEGY.id,
    }
    await prisma.user.update({
      where: { id: input.userId },
      data: { settings: JSON.stringify({ ...settings, alipayAllocationStrategyTransition: confirmation }) },
    })
    return this.getCurrentPlan(input.userId, asOf)
  }

  async applyApprovedPlan(userId: string, capturedAt = new Date()) {
    const user = await ensureUser(prisma, userId)
    let settings: Record<string, any> = {}
    try { settings = JSON.parse(user.settings || '{}') } catch { settings = {} }
    const previousPlan = settings.approvedAllocationPlan || null
    const plan = await this.getCurrentPlan(userId, capturedAt)
    if (!plan.strategyTransition.manualDraftAllowed) {
      const error = new Error(plan.strategyTransition.userMessage) as Error & { statusCode?: number }
      error.statusCode = 409
      throw error
    }
    if (plan.classification.status !== 'complete') throw new Error(`Alipay exposure lookthrough incomplete: ${plan.dataQuality.blockers.join(',')}`)
    const positionTargets = Object.fromEntries(plan.accounts.flatMap((account) => account.buckets).map((bucket) => [
      bucket.tag,
      { targetValue: bucket.targetValue / 10_000, setAt: plan.approvedAt, source: plan.strategyContract.id },
    ]))
    const history = Array.isArray(settings.approvedAllocationPlanHistory) ? settings.approvedAllocationPlanHistory : []
    await prisma.user.update({
      where: { id: userId },
      data: {
        settings: JSON.stringify({
          ...settings,
          approvedAllocationPlanHistory: previousPlan ? [...history, previousPlan].slice(-10) : history,
          approvedAllocationPlan: plan,
          positionTargets,
        }),
      },
    })
    return plan
  }
}

export const allocationPolicyService = new AllocationPolicyService()
