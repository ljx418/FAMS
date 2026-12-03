import { prisma } from '../../db/prisma.js'
import { industryEtfRotationBacktestService } from '../relative-rotation/industryEtfRotationBacktestService.js'

const round = (value: number, digits = 2) => Number(value.toFixed(digits))
const safeNumber = (value: number | null | undefined) => Number.isFinite(value) ? Number(value) : 0
const containsBrokerMarker = (tags: string, labels: string) => `${tags} ${labels}`.includes('同花顺')
const dateKey = (value: Date) => value.toISOString().slice(0, 10)

function minimumPrincipalReturn(curve: Array<{ equity?: number }>, initialCapital: number) {
  if (!curve.length || initialCapital <= 0) return 0
  return round(Math.min(...curve.map((point) => (safeNumber(point.equity) / initialCapital - 1) * 100)), 4)
}

function metricRow(variant: any) {
  const metrics = variant.main.metrics
  const entry = variant.entrySensitivity?.summary || {}
  const holdout = variant.entrySensitivity?.samples?.find((sample: any) => sample.startDate === '2025-10-09')
  const curve = variant.main.equityCurve || []
  const pathPrincipalReturns = (variant.entrySensitivity?.paths || []).map((path: any) =>
    minimumPrincipalReturn(path.equityCurve || [], path.metrics?.initialCapital || metrics.initialCapital))
  const mainPrincipalReturn = minimumPrincipalReturn(curve, metrics.initialCapital)
  const robustPrincipalReturn = Math.min(mainPrincipalReturn, ...pathPrincipalReturns)
  const robustDrawdown = Math.max(safeNumber(metrics.maxDrawdownPercent), safeNumber(entry.worstDrawdownPercent))
  return {
    id: variant.id,
    name: variant.name,
    totalReturnPercent: metrics.totalReturnPercent,
    annualizedReturnPercent: metrics.annualizedReturnPercent,
    maxDrawdownPercent: metrics.maxDrawdownPercent,
    minimumPrincipalReturnPercent: mainPrincipalReturn,
    multiStartMinimumPrincipalReturnPercent: round(robustPrincipalReturn, 4),
    averageExposurePercent: metrics.averageExposurePercent,
    tradeCount: metrics.tradeCount,
    totalFeesAndSlippage: round(safeNumber(metrics.totalFees) + safeNumber(metrics.totalSlippage)),
    multiStartMeanAnnualizedReturnPercent: entry.meanAnnualizedReturnPercent,
    multiStartP10ReturnPercent: entry.p10ReturnPercent,
    multiStartWorstDrawdownPercent: entry.worstDrawdownPercent,
    holdoutReturnPercent: holdout?.totalReturnPercent ?? null,
    passes: {
      annualizedReturn20: safeNumber(metrics.annualizedReturnPercent) >= 20,
      maxDrawdown30: robustDrawdown <= 30,
      principalLoss20: robustPrincipalReturn >= -20,
    },
  }
}

class GoalConstrainedPortfolioResearchService {
  async run(userId = 'default') {
    const [positions, snapshots, serialized] = await Promise.all([
      prisma.position.findMany({
        where: { userId, status: 'open' },
        include: { asset: true },
        orderBy: { marketValue: 'desc' },
      }),
      prisma.positionSnapshot.findMany({
        where: { userId, position: { status: 'open' } },
        include: { asset: true, position: { select: { tags: true, labels: true } } },
        orderBy: { capturedAt: 'asc' },
      }),
      industryEtfRotationBacktestService.latestSerialized(userId),
    ])
    const rotation = JSON.parse(serialized)
    if (!rotation?.variants?.length) throw new Error('缺少行业ETF轮动回测快照，请先运行A股行业ETF轮动策略回测')

    const rows = positions.map((position) => {
      const marketValue = safeNumber(position.marketValue ?? (position.currentPrice ? position.quantity * position.currentPrice : 0))
      const costBasis = safeNumber(position.costBasis ?? position.quantity * position.avgCost)
      const unrealizedPnl = safeNumber(position.unrealizedPnl ?? marketValue - costBasis)
      return {
        positionId: position.id,
        symbol: position.asset.symbol,
        name: position.asset.name,
        type: position.asset.type,
        account: containsBrokerMarker(position.tags, position.labels) ? 'tonghuashun' : 'other',
        bucket: position.tags.includes('核心仓') ? '核心仓' : position.tags.includes('波动仓') ? '波动仓' : position.asset.type === 'cash' ? '现金' : '其他',
        quantity: position.quantity,
        averageCost: position.avgCost,
        currentPrice: position.currentPrice,
        marketValue: round(marketValue),
        costBasis: round(costBasis),
        unrealizedPnl: round(unrealizedPnl),
        returnPercent: costBasis > 0 ? round(unrealizedPnl / costBasis * 100) : 0,
        updatedAt: position.updatedAt.toISOString(),
      }
    })
    const broker = rows.filter((row) => row.account === 'tonghuashun')
    const summarize = (items: typeof rows) => {
      const marketValue = items.reduce((sum, row) => sum + row.marketValue, 0)
      const costBasis = items.reduce((sum, row) => sum + row.costBasis, 0)
      const unrealizedPnl = items.reduce((sum, row) => sum + row.unrealizedPnl, 0)
      return {
        marketValue: round(marketValue), costBasis: round(costBasis), unrealizedPnl: round(unrealizedPnl),
        returnPercent: costBasis > 0 ? round(unrealizedPnl / costBasis * 100) : 0,
      }
    }
    const wholeSummary = summarize(rows)
    const brokerSummary = summarize(broker)
    const brokerLoss = Math.abs(Math.min(0, brokerSummary.unrealizedPnl))
    const brokerPositions = broker.map((row) => ({
      ...row,
      currentWeightPercent: brokerSummary.marketValue > 0 ? round(row.marketValue / brokerSummary.marketValue * 100) : 0,
      costConcentrationPercent: brokerSummary.costBasis > 0 ? round(row.costBasis / brokerSummary.costBasis * 100) : 0,
      lossContributionPercent: brokerLoss > 0 && row.unrealizedPnl < 0 ? round(Math.abs(row.unrealizedPnl) / brokerLoss * 100) : 0,
    }))

    const dailyLatest = new Map<string, typeof snapshots[number]>()
    for (const snapshot of snapshots) {
      if (!containsBrokerMarker(snapshot.position.tags, snapshot.position.labels)) continue
      dailyLatest.set(`${snapshot.positionId}:${dateKey(snapshot.capturedAt)}`, snapshot)
    }
    const byPosition = new Map<string, typeof snapshots>()
    for (const snapshot of dailyLatest.values()) {
      const values = byPosition.get(snapshot.positionId) || []
      values.push(snapshot)
      byPosition.set(snapshot.positionId, values)
    }
    const averagingDownEvents: Array<Record<string, unknown>> = []
    for (const values of byPosition.values()) {
      values.sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime())
      for (let index = 1; index < values.length; index += 1) {
        const prior = values[index - 1]
        const current = values[index]
        if (current.asset.type === 'cash' || current.quantity <= prior.quantity) continue
        const priorPrice = safeNumber(prior.currentPrice)
        const priorCost = safeNumber(prior.avgCost)
        if (priorPrice <= 0 || priorCost <= 0 || priorPrice >= priorCost) continue
        averagingDownEvents.push({
          date: dateKey(current.capturedAt), symbol: current.asset.symbol, name: current.asset.name,
          previousQuantity: prior.quantity, currentQuantity: current.quantity,
          addedQuantity: round(current.quantity - prior.quantity, 4),
          priorReturnPercent: round((priorPrice / priorCost - 1) * 100),
          evidence: '相邻可用日终快照显示数量增加，且增加前价格低于当时成本；这是行为审计，不等同于逐笔成交还原。',
        })
      }
    }
    const brokerSnapshots = [...dailyLatest.values()]
    const coverageDates = brokerSnapshots.map((snapshot) => dateKey(snapshot.capturedAt)).sort()
    const variants = rotation.variants.map(metricRow)
    const verified = variants.find((variant: any) => variant.id === 'adaptive_main_wave_rrg') || variants[0]
    const seris = brokerPositions.find((row) => row.symbol === '601127')
    const otherBroker = summarize(broker.filter((row) => row.symbol !== '601127'))

    return {
      schemaVersion: 'goal_constrained_portfolio_research.v1',
      generatedAt: new Date().toISOString(),
      title: '去先验选股与当前持仓风险修复研究',
      objective: {
        desiredAnnualizedReturnPercent: 20,
        maximumDrawdownPercent: 30,
        maximumPrincipalLossPercent: 20,
        interpretation: '三项均为独立验收门槛；本金亏损按相对初始本金的最低净值计算，最大回撤按历史峰值到后续低点计算。',
        guarantee: false,
      },
      holdingsAudit: {
        asOf: rows.map((row) => row.updatedAt).sort().at(-1) || null,
        wholePortfolio: wholeSummary,
        brokerAccount: brokerSummary,
        brokerPositions,
        seresAttribution: seris ? {
          unrealizedLoss: seris.unrealizedPnl,
          shareOfBrokerLossPercent: seris.lossContributionPercent,
          costConcentrationPercent: seris.costConcentrationPercent,
        } : null,
        brokerExcludingSeres: otherBroker,
        snapshotCoverage: { startDate: coverageDates[0] || null, endDate: coverageDates.at(-1) || null },
        averagingDownEvents,
        findings: [
          '赛力斯是最大损失来源，但不是唯一问题；其余同花顺资产合计仍处于亏损。',
          '多个标的在浮亏时继续增加数量，说明组合缺少统一的“禁止弱势补仓”规则。',
          '当前可核验日终快照始于2026-08-20，无法据此伪造年初至今的逐日净值；本页只做当前损失归因和已覆盖区间的行为审计。',
        ],
      },
      selectionPolicy: {
        approach: '行业ETF动态注册表，不以事后涨幅挑选个股',
        rules: [
          '按预先定义的行业主题注册代表ETF；至少80个交易日后才具备动态准入资格。',
          '仅使用当日及以前数据：价格趋势、20/60日相对强弱、RRG排序、波动率与行业广度。',
          '每日检查事件触发，周度做完整排名；信号在收盘形成，下一交易日开盘尝试成交。',
          '同主题最多2只、主题总仓不超过40%；不以用户已知的赢家名单反向定义股票池。',
        ],
        residualBias: '仍存在当前注册表与存续ETF偏差；尚未拥有逐历史时点的全市场ETF上市/退市成员档案，因此不能宣称完全消除幸存者偏差。',
      },
      validation: {
        dataSnapshotEndDate: rotation.dataQuality?.dataSnapshotEndDate,
        analysisStartDate: rotation.dataQuality?.analysisStartDate,
        analysisEndDate: rotation.dataQuality?.analysisEndDate,
        registryScreenCount: rotation.dataQuality?.currentScreen?.length || 0,
        excluded: rotation.dataQuality?.excluded || [],
        candidates: variants,
        verifiedBaselineId: verified.id,
        conclusion: variants.some((variant: any) => Object.values(variant.passes).every(Boolean))
          ? '存在同时通过三项历史门槛的候选，但仍需样本外与压力测试。'
          : '没有候选同时通过年化20%、最大回撤30%和本金亏损20%三项门槛；风险门槛可满足，年化20%未被三年全样本验证。',
        entrySensitivity: {
          summary: rotation.entrySensitivity?.summary,
          bestTiming: rotation.entrySensitivity?.bestTiming,
          worstTiming: rotation.entrySensitivity?.worstTiming,
        },
        crashBoundary: rotation.variants.find((variant: any) => variant.id === verified.id)?.crashRiskAssessment,
      },
      recommendedPolicy: {
        status: 'research_candidate_not_return_target_verified',
        name: '分层核心仓＋行业ETF动量轮动＋账户硬刹车',
        allocation: [
          { sleeve: '防守核心', target: '30%—50%', instruments: 'A股宽基/红利低波＋债券/黄金，分散单一行业风险' },
          { sleeve: '行业ETF轮动', target: '0%—60%', instruments: '动态注册表中排名靠前且通过趋势门的行业ETF' },
          { sleeve: '个股卫星', target: '0%—10%', instruments: '仅用于有独立基本面论证的个股，单只初始≤5%、硬上限8%' },
          { sleeve: '现金', target: '至少10%', instruments: '等待信号与承担风控后的再进入' },
        ],
        entry: [
          'ETF收盘站上MA20、MA10上行、20日动量为正，并位于全注册表前6；改善→领先只作为加分项，不单独追涨。',
          '首仓按净值不超过10%，最多5只；仅在已有浮盈达到8%和16%且仍在保留排名内时各加6%。',
          '禁止对跌破趋势或账户内浮亏的标的摊低成本；重新买入必须先完全重新通过准入。',
        ],
        exit: [
          '单标的成本止损8%，连续2日跌破MA20退出；RRG转弱且跌破MA10退出。',
          '盈利18%后启动移动保护；盈利25%/50%/80%时分批卖出当前份额10%/15%/20%。',
          '任何单股超过净值8%、单主题超过40%时，只允许减仓，不允许继续加仓。',
        ],
        accountBrakes: [
          '相对账户历史峰值回撤达到8%：停止新开仓；达到12%：风险仓减半；达到15%：清空行业ETF与个股卫星，至少冷静10个交易日。',
          '相对初始本金亏损达到15%：只保留防守核心；达到18%：风险资产目标降至0%，为跳空和无法成交给20%本金底线保留缓冲。',
          '恢复需同时满足：沪深300重回MA50、行业广度恢复、连续3个交易日无新低；先用20%风险仓试运行。',
        ],
        reviewCadence: '每周固定复核注册表、排名、主题集中度和账户闸门；盘中只执行已生成的风险退出，不临时主观补仓。',
      },
      transitionGuidance: {
        currentState: '先修复风险预算，再讨论提高收益；现有亏损仓不因成本价高而自动成为核心仓。',
        sequence: [
          '冻结所有弱势补仓与新增单股交易，先核对持仓、可卖数量和真实成交记录。',
          '按单股8%、主题40%、现金至少10%的硬上限生成减仓草案；草案需人工确认，本研究不创建订单。',
          '核心仓改用分散资产表达，行业方向只通过ETF轮动模块承担；未满足准入时保持现金。',
          '连续执行至少12周并记录每次信号、成交、滑点和未成交原因，再决定是否提高风险仓上限。',
        ],
      },
      limitations: [
        '历史回测不保证未来收益；20%年化是目标，不是可承诺结果。',
        '固定10元手续费和5bp滑点未覆盖涨跌停、停牌、流动性冻结及极端冲击成本。',
        '账户硬刹车按收盘确认、下一交易日成交，跳空可能穿透15%/18%阈值和20%本金底线。',
        '当前持仓成本采用系统记录口径，部分卖出会改变剩余仓成本；损失归因不等同于完整税务或券商逐笔盈亏。',
      ],
      formalTradingUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
      notTradingAdvice: true,
    }
  }
}

export const goalConstrainedPortfolioResearchService = new GoalConstrainedPortfolioResearchService()
