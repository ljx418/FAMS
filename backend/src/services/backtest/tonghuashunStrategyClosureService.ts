import { readFile, readdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prisma } from '../../db/prisma.js'
import { volatilityGridResearchService } from './volatilityGridResearchService.js'

const here = dirname(fileURLToPath(import.meta.url))
const auditRoot = resolve(here, '../../../data/gpt-audit/dividend-low-vol')
const rotationSummaryPath = resolve(here, '../../../data/backtest-cache/industry-etf-default-summary.json')
const authorizedHighVolatilitySymbols = ['513770', '159851', '600276', '601127'] as const
const authorizedDividendLowVolSymbols = ['000651', '601318'] as const
const round = (value: number, digits = 2) => Number(value.toFixed(digits))
const numberOrNull = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : null
const parseJson = <T>(value: string, fallback: T): T => {
  try { return JSON.parse(value) as T } catch { return fallback }
}
const isBrokerPosition = (tags: string, labels: string) => `${tags} ${labels}`.includes('同花顺')

async function latestDividendAudit() {
  try {
    const folders = (await readdir(auditRoot, { withFileTypes: true }))
      .filter((item) => item.isDirectory()).map((item) => item.name).sort().reverse()
    for (const folder of folders) {
      try {
        const [rollingText, validationText] = await Promise.all([
          readFile(resolve(auditRoot, folder, '31_rolling_strategy_backtest_3y.json'), 'utf8'),
          readFile(resolve(auditRoot, folder, '15_v2_research_validation.json'), 'utf8'),
        ])
        const rolling = JSON.parse(rollingText)
        const validation = JSON.parse(validationText)
        return { folder, rolling, validation }
      } catch { /* try the previous complete package */ }
    }
  } catch { /* handled by the explicit unavailable result below */ }
  return null
}

async function readRotationSnapshot() {
  try {
    return JSON.parse(await readFile(rotationSummaryPath, 'utf8'))
  } catch {
    return null
  }
}

function bestDiagnosticCandidate(candidates: any[]) {
  if (!candidates.length) return null
  return [...candidates].sort((left, right) => {
    const leftScore = (left.passed ? 10000 : 0) + (left.walkForwardPassRatioPercent || 0) + (left.excessReturnPercent || 0)
    const rightScore = (right.passed ? 10000 : 0) + (right.walkForwardPassRatioPercent || 0) + (right.excessReturnPercent || 0)
    return rightScore - leftScore
  })[0]
}

class TonghuashunStrategyClosureService {
  async run(userId = 'default') {
    const [positions, dividendAudit, rotation, volatilityResearch] = await Promise.all([
      prisma.position.findMany({
        where: { userId, status: 'open' },
        include: {
          asset: true,
          strategyAssignment: true,
          volatilityBacktests: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { marketValue: 'desc' },
      }),
      latestDividendAudit(),
      readRotationSnapshot(),
      volatilityGridResearchService.run(),
    ])
    const brokerPositions = positions.filter((position) => isBrokerPosition(position.tags, position.labels))
    const latestVolatility = brokerPositions
      .filter((position) => authorizedHighVolatilitySymbols.includes(position.asset.symbol as typeof authorizedHighVolatilitySymbols[number]) && position.volatilityBacktests.length > 0)
      .map((position) => {
        const run = position.volatilityBacktests[0]
        const candidates = parseJson<any[]>(run.candidatesJson, [])
        const diagnostic = bestDiagnosticCandidate(candidates)
        return {
          symbol: position.asset.symbol,
          name: position.asset.name,
          status: run.status,
          strategyVersion: run.strategyVersion,
          sampleDays: run.sampleDays,
          historyStart: run.historyStart?.toISOString().slice(0, 10) || null,
          historyEnd: run.historyEnd?.toISOString().slice(0, 10) || null,
          recommendedRatioPercent: round(run.recommendedRatio * 100),
          diagnostic: diagnostic ? {
            ratioPercent: round((diagnostic.ratio || 0) * 100),
            profile: diagnostic.profile,
            totalReturnPercent: numberOrNull(diagnostic.totalReturnPercent),
            buyHoldReturnPercent: numberOrNull(diagnostic.buyHoldReturnPercent),
            excessReturnPercent: numberOrNull(diagnostic.excessReturnPercent),
            maxDrawdownPercent: numberOrNull(diagnostic.maxDrawdownPercent),
            buyHoldMaxDrawdownPercent: numberOrNull(diagnostic.buyHoldMaxDrawdownPercent),
            validationExcessReturnPercent: numberOrNull(diagnostic.validationExcessReturnPercent),
            outOfSampleExcessReturnPercent: numberOrNull(diagnostic.outOfSampleExcessReturnPercent),
            walkForwardPassRatioPercent: numberOrNull(diagnostic.walkForwardPassRatioPercent),
            tradeCount: diagnostic.tradeCount || 0,
            passed: diagnostic.passed === true,
          } : null,
          blockers: parseJson<string[]>(run.blockersJson, []),
          completedAt: run.completedAt?.toISOString() || null,
        }
      })

    const rotationBaseline = rotation?.variant
    const rotationMetrics = rotationBaseline?.metrics
    const rotationSensitivity = rotationBaseline?.sensitivity
    const rolling = dividendAudit?.rolling?.rollingStrategyBacktest
    const dividendValidation = dividendAudit?.validation?.v2ResearchValidation
    const volatilityBaseline = volatilityResearch.variants.find((item: any) => item.id === 'v3_atr_100')
    const volatilityCandidate = volatilityResearch.variants.find((item: any) => item.id === 'v3_core_risk_gate')
    const allocationResearch = volatilityResearch.allocationAndSelectionResearch
    const allocationSelected = allocationResearch?.candidates?.find((item: any) => item.id === allocationResearch.selectedCandidateId)

    const totalMarketValue = brokerPositions.reduce((sum, position) => sum + Number(position.marketValue || 0), 0)
    const assignments = brokerPositions.map((position) => ({
      positionId: position.id,
      symbol: position.asset.symbol,
      name: position.asset.name,
      type: position.asset.type,
      marketValue: round(Number(position.marketValue || 0)),
      currentWeightPercent: totalMarketValue > 0 ? round(Number(position.marketValue || 0) / totalMarketValue * 100) : 0,
      currentFamily: position.strategyAssignment?.strategyFamily || 'unclassified',
      confirmationStatus: position.strategyAssignment?.status || 'unclassified',
      mappingIssue: position.strategyAssignment?.strategyFamily === 'rotation_volatility'
        ? '旧模型把高波动网格与行业ETF轮动混为一类，需人工重新确认唯一归属'
        : null,
    }))

    const volatilityPassed = latestVolatility.filter((item) => item.status === 'passed').length
    const volatilityCovered = latestVolatility.length
    const dividendMaxDays = rolling?.window?.maxEffectiveTradingDays || 0
    const rotationAvailable = Boolean(rotationMetrics)
    return {
      schemaVersion: 'fams.tonghuashun-strategy-closure.v1',
      generatedAt: new Date().toISOString(),
      title: '同花顺三策略闭环研究',
      accountMap: [
        { account: '同花顺', scope: '高波动网格、红利低波、行业ETF轮动', status: '优先闭环' },
        { account: '支付宝', scope: '投资组合策略', status: '已有独立工作流' },
        { account: '美股账户', scope: '尚未研究', status: '不得复用A股参数' },
        { account: '银行现金', scope: '流动性与风险缓冲', status: '单独核算' },
      ],
      portfolioBoundary: {
        allocationStatus: 'pending_user_confirmation',
        note: '三类资金的目标比例、上下限和同花顺总损失预算尚未确认，因此不输出伪造的账户级年化或最大回撤。页面压力计算仅为可调情景，不是回测。',
        formalTradingUnlocked: false,
        autoTradeAllowed: false,
        orderCreateAllowed: false,
      },
      authorization: {
        confirmedAt: '2026-10-12',
        confirmedBy: 'user_authorization_2026-10-12',
        highVolatilityGridSymbols: [...authorizedHighVolatilitySymbols],
        dividendLowVolSymbols: [...authorizedDividendLowVolSymbols],
        industryEtfRotation: { activated: false, fundedPositionCount: 0 },
        plannedTransition: { symbol: '159851', from: 'high_volatility_grid', to: 'industry_etf_rotation', status: 'intent_only_waiting_for_user_trigger' },
      },
      volatilityWorkflowBaseline: {
        strategyVersion: 'volatility_swing.v1',
        role: '同花顺高波动资金的待修正研究基线；不是行业ETF轮动策略，也不是已验证实盘策略。',
        operatingFlow: [
          '导入并核对同花顺持仓、成交和委托，先解决重复成交、资金和持仓不一致。',
          '刷新日线行情，计算EMA20、ATR14、RSI14及前一周已形成的RRG状态。',
          '保留60%—90%静态核心仓，仅用10%—40%资金作为波动仓；每次交易波动仓的25%。',
          '信号在当日收盘形成，回测按下一交易日开盘成交并计入费用、滑点和卖出税。',
          '只生成可达性、资金、持仓与T+1检查后的人工计划草案；不自动下单。',
        ],
        entryRules: [
          '收盘价≤EMA20−0.75×ATR14，且RSI14≤45。',
          '保守档要求RRG处于改善/领先；向右运行给满权重，否则减半。严格档只接受向右的改善/领先。',
          '波动仓仍有现金时才允许买入；单次使用波动仓目标规模的25%。',
        ],
        exitRules: [
          '至少持有5个交易日后，价格≥EMA20+0.75×ATR、RSI≥65或持有达到20日时卖出一个分档。',
          '价格≤波动仓平均成本−2×ATR时触发止损。',
        ],
        validationRules: [
          '60%训练、20%验证、20%锁定测试；候选参数只能根据训练和验证选择。',
          '验证超额收益必须为正，验证回撤不得比持有基准差超过2个百分点。',
          '3个滚动窗口至少60%通过，锁定测试超额为正，且测试回撤不得比持有基准差超过2个百分点。',
        ],
        costAssumptions: '费率0.03%、滑点0.05%、卖出税0.05%；未完整模拟连续涨跌停、停牌和流动性冻结。',
      },
      holdings: {
        count: brokerPositions.length,
        marketValue: round(totalMarketValue),
        assignments,
        legacyMixedAssignmentCount: assignments.filter((item) => item.mappingIssue).length,
      },
      sleeves: [
        {
          id: 'high_volatility_grid',
          name: '高波动、高弹性个股/ETF',
          baseline: 'volatility_swing.v1',
          status: volatilityPassed > 0 ? 'partial' : 'failed',
          evidenceLabel: volatilityCovered > 0 ? `${volatilityCovered}个当前标的已回测，${volatilityPassed}个通过` : '无可用回测',
          performance: {
            coveredAssets: volatilityCovered,
            passedAssets: volatilityPassed,
            baseline: volatilityBaseline?.portfolio?.metrics || null,
            coreRiskCandidate: volatilityCandidate?.portfolio?.metrics || null,
            coreRiskEntrySensitivity: volatilityResearch.coreRiskEntrySensitivity?.summary || null,
            coreRiskAcceptance: volatilityResearch.coreRiskGateAcceptance || null,
            allocationAndGridV5: allocationResearch ? {
              status: allocationResearch.status,
              selectedCandidateId: allocationResearch.selectedCandidateId,
              selectedCandidateName: allocationResearch.selectedCandidateName,
              validation: allocationSelected?.validation?.metrics || null,
              retrospectiveHoldout: allocationSelected?.retrospectiveHoldout?.metrics || null,
              holdoutCostStress20Bps: allocationResearch.holdoutCostStress20Bps,
              validationGates: allocationResearch.validationGates,
              assetSuitability: allocationResearch.assetSuitability,
            } : null,
          },
          diagnosis: `V3-B固定50%核心仓，三年收益${volatilityBaseline?.portfolio?.metrics?.totalReturnPercent ?? '—'}%、最大回撤${volatilityBaseline?.portfolio?.metrics?.maxDrawdownPercent ?? '—'}%。V5用50/25/25时序切分研究仓位与网格；验证段选中${allocationResearch?.selectedCandidateName || '—'}，但留出段收益${allocationSelected?.retrospectiveHoldout?.metrics?.totalReturnPercent ?? '—'}%，20bp压力收益${allocationResearch?.holdoutCostStress20Bps?.totalReturnPercent ?? '—'}%，没有通过全部研究门。`,
          failureScenarios: ['单边下跌或价格中枢永久下移', '跳空/跌停导致止损无法按模型价格成交', '波动率收缩导致网格机会不足', '核心仓过大掩盖波动仓收益', 'RRG门在震荡期反复开关'],
          nextGate: '补齐历史成交额后冻结V5候选；只有前瞻纸面验证绝对收益为正、最大回撤不超过30%、本金期末亏损不超过20%、20bp成本压力通过，才允许晋升。',
          details: latestVolatility,
        },
        {
          id: 'dividend_low_vol',
          name: '红利低波个股/ETF',
          baseline: 'dividend_low_vol_leader_v2_research',
          status: rolling?.status === 'passed' ? 'passed' : 'insufficient',
          evidenceLabel: rolling ? `选股研究${dividendValidation?.status === 'research_candidate_passed' ? '通过' : '未通过'}；三年交易回测${rolling.status === 'passed' ? '通过' : '不足'}` : '审计包不可用',
          performance: {
            requestedTradingDays: rolling?.window?.requestedTradingDays || 756,
            minimumTradingDays: rolling?.window?.minRequiredTradingDays || 605,
            effectiveTradingDays: dividendMaxDays,
            tradeCount: (rolling?.strategyResults || []).reduce((sum: number, item: any) => sum + (item.sample?.tradeCount || 0), 0),
            annualizedReturnPercent: null,
            maxDrawdownPercent: null,
          },
          diagnosis: '当前“选得出候选”不等于“交易策略有效”。有效历史仅160日、交易0笔，不能给出三年绩效。',
          failureScenarios: ['高股息陷阱与分红削减', '盈利或经营现金流恶化', '利率快速上行导致估值重定价', '金融/能源等行业集中', '除权、税费或分红再投资口径错误'],
          nextGate: '补齐至少605个有效交易日、现金分红与复权路径、可比较基准，并产生至少10笔可执行滚动交易。',
          details: (rolling?.strategyResults || []).map((item: any) => ({ strategyId: item.strategyId, label: item.label, status: item.status, blockers: item.insufficientItems || [] })),
          auditPackage: dividendAudit?.folder || null,
        },
        {
          id: 'industry_etf_rotation',
          name: '行业ETF轮动',
          baseline: 'adaptive_main_wave_rrg（V1.0）',
          status: rotationAvailable ? 'inactive' : 'unavailable',
          evidenceLabel: rotationAvailable ? '已有三年历史研究，但当前0仓位、策略未激活' : '回测快照不可用',
          performance: rotationAvailable ? {
            startDate: rotationMetrics.startDate,
            endDate: rotationMetrics.endDate,
            totalReturnPercent: numberOrNull(rotationMetrics.totalReturnPercent),
            annualizedReturnPercent: numberOrNull(rotationMetrics.annualizedReturnPercent),
            maxDrawdownPercent: numberOrNull(rotationMetrics.maxDrawdownPercent),
            averageExposurePercent: numberOrNull(rotationMetrics.averageExposurePercent),
            tradeCount: rotationMetrics.tradeCount || 0,
            multiStartMeanAnnualizedReturnPercent: numberOrNull(rotationSensitivity?.meanAnnualizedReturnPercent),
            multiStartWorstDrawdownPercent: numberOrNull(rotationSensitivity?.worstDrawdownPercent),
          } : {},
          diagnosis: '这是三类中证据最完整的一类，但仍存在震荡反复、主题相关性、注册表存续偏差及缺少真实30%级股灾样本等风险。',
          failureScenarios: ['无趋势震荡造成反复换仓', '多个行业主题同时转弱', '信号滞后错过急涨或急跌', '新上市ETF历史不足', '当前存续注册表带来的幸存者偏差'],
          nextGate: '保持V1.0不变作为对照，补做历史时点注册表、相关主题合并限额和极端流动性压力，不用它替代另外两类策略。',
          details: [],
        },
      ],
      accountFailureScenarios: [
        { name: '相关性突升', trigger: '高波动、红利和行业ETF同时下跌', control: '统一账户损失预算与风险降档，禁止把同一现金分配给多个策略' },
        { name: '持仓错分/重复归属', trigger: '旧 rotation_volatility 同时代表网格与轮动', control: '迁移为三个独立策略族并由用户确认唯一归属' },
        { name: '数据看似完整但不可交易', trigger: '停牌、涨跌停、分红复权或成交成本缺失', control: '数据就绪门失败即停止绩效计算，不以0或前值补齐' },
        { name: '策略版本漂移', trigger: '参数改变但沿用旧回测结论', control: '版本、参数、数据截止日绑定；变化后旧结论自动失效' },
      ],
      researchSequence: [
        '已完成：迁移旧 rotation_volatility 归属；高波动4只、红利低波2只已由用户确认，行业ETF轮动0仓位未激活。',
        'P0：冻结V3-R03参数，不再在同一三年样本微调；进入前瞻纸面验证并补充市场级风险门。',
        'P0：补齐红利低波三年总回报数据，达到至少605日、10笔交易和可比较基准。',
        'P1：对三类策略做统一成本、滚动起点、参数邻域、市场状态和20%/30%/50%冲击测试。',
        'P1：用户确认资金比例区间、现金下限和同花顺总损失预算后，才能生成账户级组合回测。',
      ],
      notTradingAdvice: true,
    }
  }
}

export const tonghuashunStrategyClosureService = new TonghuashunStrategyClosureService()
