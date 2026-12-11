import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Alert, Button, Card, Drawer, Empty, Input, Modal, Segmented, Select, Slider, Space, Spin, Tag, Tooltip } from 'antd'
import { AimOutlined, AppstoreOutlined, BarChartOutlined, DeleteOutlined, PushpinOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import ReactECharts from 'echarts-for-react'
import { API_BASE } from '../../config/api'

type Bucket = 'cash' | 'gold' | 'bond' | 'equity'
type Horizon = 1 | 3 | 5 | 10 | 15 | 20
type CurvePoint = { date: string; portfolioValue: number; cumulativeReturnPercent: number; drawdownPercent: number }
type WeightPoint = { date: string; weights: Record<Bucket, number> }
type EntrySample = { entryDate: string; endDate: string; holdingYears: Horizon; endingValue: number; actualPnlCny: number; totalReturnPercent: number; annualizedReturnPercent: number; maxDrawdownPercent: number }
type Instrument = { symbol: string; name: string; bucket: Bucket | 'multi'; role: string; configuredWeightPercent: number; marketValue?: number; actualSeriesId?: string; backtestMappings: Array<{ bucket: Bucket; exposurePercent: number; seriesId: string }>; note: string }
type StaticMetrics = Record<string, number | null> & {
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  volatilityPercent: number
  sharpe: number | null
  calmar: number | null
  actualPnlCny: number
  totalCostCny: number
  turnoverPercentOfInitialCapital: number
}
type Strategy = {
  strategy: { strategyId: string; displayName: string; role: 'current' | 'target' | 'comparator'; weights: Record<Bucket, number> }
  metrics: StaticMetrics
  costStressMetrics?: StaticMetrics
  monthlyCurve: CurvePoint[]
  monthlyWeights?: WeightPoint[]
  entrySensitivity: Array<{ horizonYears: Horizon; sampleCount: number; nonOverlappingSampleCount?: number; annualizedReturnPercent: Record<string, number>; maxDrawdownPercent: { median: number; worst: number }; positiveTotalReturnRatePercent: number; samples?: EntrySample[] }>
  annualReturns?: Array<{ year: number; startDate?: string; endDate?: string; returnPercent: number }>
  drawdownEpisodes?: Array<{ peakDate: string; troughDate: string; recoveryDate: string | null; drawdownPercent: number; daysToTrough: number; recoveryDays: number | null; totalDays: number | null }>
  assetAttribution?: Array<{ bucket: Bucket; grossPnlCny: number; contributionPercentOfInitialCapital: number; shareOfTotalPnlPercent?: number; endingMarketValue: number; endingWeightPercent: number }>
  instruments?: Instrument[]
}
type MarketSeries = { seriesId: string; symbol: string; name: string; identity: string; participatedInBacktest: boolean; source: string; firstDate: string; lastDate: string; observations: number; totalReturnPercent: number; annualizedReturnPercent: number; maxDrawdownPercent: number; monthlyPoints: Array<{ date: string; close: number; normalized: number }>; limitation: string }
type WorkflowComparatorMetrics = {
  initialCapital: number
  endingValue: number
  actualPnlCny: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  longestDrawdownDays: number
  ulcerIndex: number
  totalCostCny: number
  rebalanceCount: number
  throttleDecisionCount: number
  freezeDecisionCount: number
  worstRollingReturnPercent?: { twelveMonths: number | null }
}
type WorkflowComparatorResearch = {
  comparatorTrack: 'independent_dynamic_workflow'
  strategyId: 'conservative_staged_price_aware_candidate'
  displayName: string
  status: 'CANDIDATE_NOT_APPROVED'
  period: { startDate: string; endDate: string; tradingDays: number; requestedStartDate: string; coveragePercent: number }
  initialWeights: Record<Bucket, number>
  terminalWeights: Record<Bucket, number>
  baseline: { strategyId: string; displayName: string; policyLabel: string; metrics: WorkflowComparatorMetrics; monthlyCurve: CurvePoint[]; monthlyWeights: WeightPoint[] }
  candidate: { strategyId: string; displayName: string; policyLabel: string; metrics: WorkflowComparatorMetrics; costStressMetrics: WorkflowComparatorMetrics; monthlyCurve: CurvePoint[]; monthlyWeights: WeightPoint[]; throttleDecisionCount: number; freezeDecisionCount: number }
  comparison: { annualizedReturnDifferencePercentagePoints: number; maxDrawdownImprovementPercentagePoints: number; ulcerIndexImprovement: number; returnSacrificePercentagePoints: number }
  robustness?: {
    actualCommonSample: { disclosure: string; actualYears: number; requestedYears: number; coveragePercent: number }
    rollingEntry: { summaryByHorizon: Array<{ horizonYears: number; sampleCount: number; candidateAnnualizedMedianPercent: number | null; candidateAnnualizedWorstPercent: number | null; candidateMaxDrawdownWorstPercent: number | null; drawdownImprovedSamplePercent: number | null; annualizedReturnReducedSamplePercent: number | null }>; overlapWarning: string }
    parameterNeighborhood: { annualizedRangePercent: { minimum: number; maximum: number }; maxDrawdownRangePercent: { minimum: number; maximum: number }; variants: Array<{ variantId: string; changedParameter: string; value: number; annualizedReturnPercent: number; maxDrawdownPercent: number }> }
    costScenarios: Array<{ scenarioId: string; feeRate: number; slippageRate: number; candidateAnnualizedReturnPercent: number; candidateTotalCostCny: number; candidateMaxDrawdownPercent: number }>
    temporalHoldout: { holdoutStartDate: string; baselineMetrics: WorkflowComparatorMetrics; candidateMetrics: WorkflowComparatorMetrics; interpretation: string }
    noLookaheadAudit: { status: 'PASSED' | 'FAILED'; simulationsAudited: number; decisionsAudited: number; tradesAudited: number; evidenceAfterDecisionViolations: number; sameDayOrPriorExecutionViolations: number }
    promotionGates?: Array<{ gate: string; observed: number | null; required: string; unit: 'percentage_points' | 'percent'; passed: boolean }>
    promotionBlockers: string[]
    independentReviewStatus: 'PENDING'
  }
  limitations: string[]
}
type Study = { period: { startDate: string; endDate: string }; strategies: Strategy[]; workflowComparatorResearch?: WorkflowComparatorResearch; marketSeries?: MarketSeries[] }
type CohortSimulation = { strategy: Strategy['strategy']; metrics: Strategy['metrics']; monthlyCurve: CurvePoint[]; monthlyWeights?: WeightPoint[]; annualReturns?: Strategy['annualReturns']; assetAttribution?: Strategy['assetAttribution']; comparisonTrack?: 'independent_dynamic_workflow'; approvalStatus?: 'CANDIDATE_NOT_APPROVED'; initializationMethod?: 'strategy_definition_weights_on_entry' | 'comparator_current_exposure_weights_on_entry' }
type CohortResponse = { operationId: string; requestedEntryDate: string; resolvedEntryDate: string; endDate: string; simulations: CohortSimulation[] }

const BUCKET_LABELS: Record<Bucket, string> = { cash: '现金', gold: '黄金', bond: '债券', equity: '权益' }
const COLORS = ['#1d4ed8', '#d97706', '#0891b2', '#7c3aed', '#dc2626', '#059669', '#475569', '#e11d48', '#0f766e']
const money = (value: number) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 }).format(value || 0)
const percent = (value: number) => `${value > 0 ? '+' : ''}${Number(value || 0).toFixed(2)}%`
const percentagePoints = (value: number) => `${value > 0 ? '+' : ''}${Number(value || 0).toFixed(2)}pp`
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return 0
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return 0
  const position = (sorted.length - 1) * p
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return lower === upper ? sorted[lower] : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}
const rangeStart = (endDate: string, years: number | 'all') => {
  if (years === 'all') return '0000-01-01'
  const date = new Date(`${endDate}T00:00:00Z`)
  date.setUTCFullYear(date.getUTCFullYear() - years)
  return date.toISOString().slice(0, 10)
}
const robustSymmetricBound = (values: number[], floor = 1) => Math.max(floor, Math.ceil(percentile(values.map(Math.abs), .92) * 10) / 10)
const nextAvailableDateIndex = (dates: string[], requestedDate: string) => {
  const next = dates.findIndex((date) => date >= requestedDate)
  return next >= 0 ? next : Math.max(0, dates.length - 1)
}

const PROMOTION_GATE_LABELS: Record<string, string> = {
  common_sample_max_drawdown_improvement_pp: '共同样本最大回撤改善',
  common_sample_ulcer_improvement_percent: '共同样本 Ulcer 改善率',
  common_sample_worst_12m_improvement_pp: '共同样本最差12个月改善',
  common_sample_cagr_sacrifice_pp: '共同样本年化收益牺牲',
  rolling_entry_drawdown_noninferiority_percent: '滚动入场回撤不劣比例',
  parameter_neighborhood_directional_stability_percent: '参数邻域方向稳定比例',
}
const PROMOTION_BLOCKER_LABELS: Record<string, string> = {
  independent_model_review_pending: '独立模型复核未完成',
  actual_cashflow_adjusted_account_nav_validation_missing: '真实现金流调整账户净值验证缺失',
  actual_product_fee_and_execution_validation_missing: '实际产品费率与成交验证缺失',
  rolling_samples_overlap_not_independent: '滚动样本高度重叠，不能视作独立试验',
  no_lookahead_audit_failed: '防前视审计未通过',
}

const RESEARCH_EXPLANATIONS = {
  strategyMatrix: '先比较年化与最大回撤，再看夏普、卡玛、波动、成本和换手。切换成本口径会同步重排本表与风险—收益散点。排名只按所选口径的年化排序，不代表综合最优；双击策略可核对标的、代理和穿透关系。',
  dynamicComparator: '该卡回答价格感知限速或冻结是否改善分阶段迁移路径，不是永久持仓策略排名。必须同时审视滚动入场、参数邻域、成本压力、防前视审计和晋级门；候选未获批准时不能成为交易授权。',
  entryHeatmap: '横轴是入场年份，纵轴是完整持有期，格内是该年逐月入场样本的中位年化收益或最大回撤。悬停可看样本数；空白表示没有完整样本，重叠样本不能当作相互独立的试验。',
  rollingDistribution: '箱体中线是中位年化收益，箱体覆盖P25—P75，须线是当前范围内完整样本的最差和最好值。箱体越高、越窄通常越稳；空白表示没有完整样本，绝不是0%收益。',
  cumulativeCurve: '纵轴是从所选入场日重新建仓后的累计收益率，曲线从0%开始。切换日期会完整重跑而不是裁剪旧曲线；终点只回答最终收益，还必须结合途中回撤。单击曲线点可查看该时点穿透仓位。',
  capitalPosition: '总资产和累计收益比较同一入场日起各策略路径；实际权重展示所选策略每个月末的四桶漂移与再平衡。它与上方入场日期、累计收益和水下回撤共用同一个解析交易日起点。',
  entrySensitivity: '每个点是一条从该月入场并完整持有到期的路径。可切换年化、模拟期末盈亏和最大回撤；点云越分散，策略越依赖入场时机，虚线只是样本中位数而不是收益保证。',
  annualHeatmap: '每格是某策略在一个完整自然年度的收益率。横向看同一策略经历顺逆年份的稳定性，纵向看同一年谁更抗跌；研究起点所在的不完整年度不显示。',
  riskReturn: '纵轴越高表示年化收益越高；横轴为负数最大回撤，越靠右、越接近0风险越小；气泡越小表示波动越低。它与策略矩阵共用成本口径，并排除相同四桶代理别名。',
  drawdown: '0%表示净值创出新高；跌到水下表示相对此前峰值发生亏损。最低点是最大回撤，水下区间的横向长度是恢复时间；它不是相对初始本金的亏损，也不是未来下跌预测。',
  attribution: '该图只使用静态策略基础零成本场景的四桶毛损益，不把成本强行分摊到资产桶，也不混入动态候选或代理别名。占总盈利超过50%表示结果高度依赖该资产的历史路径。',
  instrumentTrend: '默认把实际产品净值和长期回测代理放在共同覆盖期首点归一为100后比较。实线是实际产品净值，虚线是研究代理；代理不能冒充基金费后真实收益。',
} as const

async function apiJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { signal })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.message || payload?.error || `HTTP ${response.status}`)
  return payload as T
}

export default function LongHorizonResearchDashboard({ study, operationId }: { study: Study; operationId: string }) {
  const current = study.strategies.find((item) => item.strategy.role === 'current')
  const target = study.strategies.find((item) => item.strategy.role === 'target')
  const independentCandidateId = study.workflowComparatorResearch?.strategyId
  const defaultIds = [current?.strategy.strategyId, target?.strategy.strategyId, independentCandidateId].filter(Boolean) as string[]
  const duplicateStrategyAliases = useMemo(() => {
    const canonicalByWeights = new Map<string, string>()
    const aliases = new Map<string, string>()
    for (const item of study.strategies) {
      const signature = (['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => Number(item.strategy.weights[bucket]).toFixed(6)).join('|')
      const canonicalId = canonicalByWeights.get(signature)
      if (canonicalId) aliases.set(item.strategy.strategyId, canonicalId)
      else canonicalByWeights.set(signature, item.strategy.strategyId)
    }
    return aliases
  }, [study.strategies])
  const canonicalStaticStrategies = useMemo(() => study.strategies.filter((item) => !duplicateStrategyAliases.has(item.strategy.strategyId)), [study.strategies, duplicateStrategyAliases])
  const canonicalNameById = useMemo(() => new Map(study.strategies.map((item) => [item.strategy.strategyId, item.strategy.displayName])), [study.strategies])
  const defaultStaticIds = [current?.strategy.strategyId, target?.strategy.strategyId].filter(Boolean) as string[]
  const cohortComparisonOptions = [
    ...study.strategies.map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName })),
    ...(study.workflowComparatorResearch ? [{
      value: study.workflowComparatorResearch.strategyId,
      label: `${study.workflowComparatorResearch.displayName}（独立25年候选·未批准）`,
    }] : []),
  ]
  const monthlyDates = useMemo(() => (current?.monthlyCurve || target?.monthlyCurve || []).map((point) => point.date).filter((_, index, values) => index < values.length - 1), [current, target])
  const [selectedStrategyIds, setSelectedStrategyIds] = useState<string[]>(defaultIds)
  const [selectedStaticStrategyIds, setSelectedStaticStrategyIds] = useState<string[]>(defaultStaticIds)
  const [staticMetricCostMode, setStaticMetricCostMode] = useState<'base' | 'stress'>('base')
  const [heatmapStrategyId, setHeatmapStrategyId] = useState(target?.strategy.strategyId || current?.strategy.strategyId || '')
  const [heatmapMetric, setHeatmapMetric] = useState<'annualizedReturnPercent' | 'maxDrawdownPercent'>('annualizedReturnPercent')
  const [researchYears, setResearchYears] = useState<number | 'all'>('all')
  const [sensitivityMetric, setSensitivityMetric] = useState<'annualizedReturnPercent' | 'actualPnlCny' | 'maxDrawdownPercent'>('annualizedReturnPercent')
  const [sensitivityHorizon, setSensitivityHorizon] = useState<Horizon>(5)
  const [sensitivityStrategyId, setSensitivityStrategyId] = useState(target?.strategy.strategyId || current?.strategy.strategyId || '')
  const [entryIndex, setEntryIndex] = useState(Math.max(0, Math.floor(monthlyDates.length * 0.45)))
  const [entryDate, setEntryDate] = useState(monthlyDates[Math.max(0, Math.floor(monthlyDates.length * 0.45))] || study.period.startDate)
  const [cohortDetailView, setCohortDetailView] = useState<'asset' | 'return' | 'weight'>('asset')
  const [cohortWeightStrategyId, setCohortWeightStrategyId] = useState(defaultIds[0] || '')
  const selectedEntryDate = entryDate || study.period.startDate
  const [cohort, setCohort] = useState<CohortResponse>()
  const [cohortError, setCohortError] = useState<string>()
  const [cohortLoading, setCohortLoading] = useState(false)
  const cohortRequestSequence = useRef(0)
  const [curveFamily, setCurveFamily] = useState<CohortResponse[]>([])
  const [selectedPoint, setSelectedPoint] = useState<{ familyDate: string; strategyId: string; date: string }>()
  const [positionModalOpen, setPositionModalOpen] = useState(false)
  const [attributionMetric, setAttributionMetric] = useState<'share' | 'capital' | 'amount'>('share')
  const [attributionStrategyIds, setAttributionStrategyIds] = useState<string[]>(canonicalStaticStrategies.map((item) => item.strategy.strategyId))
  const [detailStrategy, setDetailStrategy] = useState<Strategy>()
  const [detailInstrument, setDetailInstrument] = useState<Instrument>()
  const [workflowComparatorMetric, setWorkflowComparatorMetric] = useState<'return' | 'drawdown'>('return')
  const [instrumentRangeMode, setInstrumentRangeMode] = useState<'overlap' | 'full'>('overlap')

  useEffect(() => {
    setSelectedStrategyIds(defaultIds)
    setSelectedStaticStrategyIds(defaultStaticIds)
    setStaticMetricCostMode('base')
    setHeatmapStrategyId(target?.strategy.strategyId || current?.strategy.strategyId || '')
    setSensitivityStrategyId(target?.strategy.strategyId || current?.strategy.strategyId || '')
    const nextIndex = Math.max(0, Math.floor(monthlyDates.length * 0.45))
    setEntryIndex(nextIndex)
    setEntryDate(monthlyDates[nextIndex] || study.period.startDate)
    setCohortDetailView('asset')
    setCohortWeightStrategyId(defaultIds[0] || '')
    setCurveFamily([])
    setCohort(undefined)
    setCohortError(undefined)
    setSelectedPoint(undefined)
    setPositionModalOpen(false)
    setAttributionStrategyIds(canonicalStaticStrategies.map((item) => item.strategy.strategyId))
  }, [operationId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selectedStrategyIds.includes(cohortWeightStrategyId)) return
    setCohortWeightStrategyId(selectedStrategyIds[0] || '')
  }, [cohortWeightStrategyId, selectedStrategyIds])

  useEffect(() => {
    if (!operationId || !selectedEntryDate || selectedStrategyIds.length === 0) return
    const requestSequence = ++cohortRequestSequence.current
    const expectedStrategyIds = [...selectedStrategyIds].sort()
    const controller = new AbortController()
    setCohort(undefined)
    setSelectedPoint(undefined)
    setCohortLoading(true)
    setCohortError(undefined)
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiJson<CohortResponse>(`/api/v1/portfolio-backtest/lookthrough-long-horizon/runs/${encodeURIComponent(operationId)}/entry-cohort?userId=default&entryDate=${encodeURIComponent(selectedEntryDate)}&strategyIds=${encodeURIComponent(expectedStrategyIds.join(','))}`, controller.signal)
        if (requestSequence !== cohortRequestSequence.current || controller.signal.aborted) return
        const responseStrategyIds = result.simulations.map((item) => item.strategy.strategyId).sort()
        if (result.operationId !== operationId
          || result.requestedEntryDate !== selectedEntryDate
          || responseStrategyIds.join(',') !== expectedStrategyIds.join(',')) {
          throw new Error('返回结果与当前入场日或策略选择不一致，已拒绝展示旧结果。')
        }
        setCohort(result)
      } catch (error) {
        if ((error as Error).name !== 'AbortError' && requestSequence === cohortRequestSequence.current) {
          setCohortError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (!controller.signal.aborted && requestSequence === cohortRequestSequence.current) setCohortLoading(false)
      }
    }, 350)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [operationId, selectedEntryDate, selectedStrategyIds.join(',')])

  const metricsFor = (item: Strategy) => staticMetricCostMode === 'stress' ? item.costStressMetrics || item.metrics : item.metrics
  const ranking = useMemo(() => [...study.strategies].sort((a, b) => Number(metricsFor(b).annualizedReturnPercent) - Number(metricsFor(a).annualizedReturnPercent)), [study.strategies, staticMetricCostMode])
  const selectedHeatmap = study.strategies.find((item) => item.strategy.strategyId === heatmapStrategyId) || target || current
  const visibleFrom = rangeStart(study.period.endDate, researchYears)
  const horizons: Horizon[] = [1, 3, 5, 10, 15, 20]
  const heatmap = useMemo(() => {
    const years = [...new Set((selectedHeatmap?.entrySensitivity || []).flatMap((row) => (row.samples || []).filter((sample) => sample.entryDate >= visibleFrom).map((sample) => sample.entryDate.slice(0, 4))))].sort()
    const data: Array<[number, number, number, number]> = []
    horizons.forEach((horizon, yIndex) => {
      const samples = selectedHeatmap?.entrySensitivity.find((item) => item.horizonYears === horizon)?.samples || []
      years.forEach((year, xIndex) => {
        const values = samples.filter((sample) => sample.entryDate >= visibleFrom && sample.entryDate.startsWith(year)).map((sample) => Number(sample[heatmapMetric]))
        if (values.length) data.push([xIndex, yIndex, Number(median(values).toFixed(3)), values.length])
      })
    })
    return { years, data }
  }, [selectedHeatmap, heatmapMetric, visibleFrom])

  const heatmapOption = useMemo(() => {
    const values = heatmap.data.map((item) => item[2])
    const annualBound = robustSymmetricBound(values)
    const drawdownMin = Math.min(-1, Math.floor((Math.min(...values, -1) - 1) / 5) * 5)
    return {
    animation: false,
    tooltip: { formatter: (params: any) => `${heatmap.years[params.value[0]]}年入场<br/>持有${horizons[params.value[1]]}年<br/>${heatmapMetric === 'annualizedReturnPercent' ? '年化收益率' : '最大回撤'}中位数：${percent(params.value[2])}<br/>完整月度入场样本：${params.value[3]}个` },
    grid: { left: 72, right: 82, top: 28, bottom: 68 },
    xAxis: { type: 'category', data: heatmap.years, name: '入场年份', axisLabel: { rotate: 45 } },
    yAxis: { type: 'category', data: horizons.map((value) => `${value}年`), name: '持有期' },
    visualMap: { dimension: 2, min: heatmapMetric === 'maxDrawdownPercent' ? drawdownMin : -annualBound, max: heatmapMetric === 'maxDrawdownPercent' ? 0 : annualBound, precision: 1, calculable: true, right: 2, top: 'middle', formatter: (value: number) => `${value.toFixed(1)}%`, inRange: { color: ['#991b1b', '#fef3c7', '#047857'] } },
    series: [{ name: '入场热力图', type: 'heatmap', data: heatmap.data, label: { show: true, fontSize: heatmap.years.length > 18 ? 9 : 11, formatter: (params: any) => `${Number(params.value[2]).toFixed(1)}%` }, emphasis: { itemStyle: { shadowBlur: 8, shadowColor: 'rgba(15,23,42,.35)' } } }],
  }}, [heatmap, heatmapMetric])

  const distributionOption = useMemo(() => {
    const strategies = canonicalStaticStrategies.filter((item) => selectedStaticStrategyIds.includes(item.strategy.strategyId))
    const series = strategies.map((strategy, strategyIndex) => ({
      name: strategy.strategy.displayName,
      type: 'boxplot',
      itemStyle: { color: `${COLORS[strategyIndex]}33`, borderColor: COLORS[strategyIndex] },
      data: horizons.map((horizon) => {
        const values = strategy.entrySensitivity.find((item) => item.horizonYears === horizon)?.samples
          ?.filter((sample) => sample.entryDate >= visibleFrom)
          .map((sample) => sample.annualizedReturnPercent) || []
        if (!values.length) return '-'
        return [Math.min(...values), percentile(values, .25), percentile(values, .5), percentile(values, .75), Math.max(...values)].map((value) => Number(value.toFixed(3)))
      }),
    }))
    return { animation: false, tooltip: { trigger: 'item' }, legend: { top: 0 }, grid: { left: 58, right: 22, top: 48, bottom: 42 }, xAxis: { type: 'category', data: horizons.map((value) => `${value}年`), name: '持有期' }, yAxis: { type: 'value', name: '年化收益', axisLabel: { formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } }, series }
  }, [canonicalStaticStrategies, selectedStaticStrategyIds, visibleFrom])

  const distributionMissing = useMemo(() => canonicalStaticStrategies
    .filter((item) => selectedStaticStrategyIds.includes(item.strategy.strategyId))
    .flatMap((item) => horizons.filter((horizon) => !(item.entrySensitivity.find((entry) => entry.horizonYears === horizon)?.samples || []).some((sample) => sample.entryDate >= visibleFrom)).map((horizon) => `${item.strategy.displayName}·${horizon}年`)), [canonicalStaticStrategies, selectedStaticStrategyIds, visibleFrom])
  const hasDistributionSamples = distributionMissing.length < selectedStaticStrategyIds.length * horizons.length

  const annualReturnOption = useMemo(() => {
    const shown = canonicalStaticStrategies.filter((item) => selectedStaticStrategyIds.includes(item.strategy.strategyId))
    const years = [...new Set(shown.flatMap((item) => (item.annualReturns || []).filter((row) => (row.startDate || `${row.year}-01-01`) >= visibleFrom).map((row) => String(row.year))))].sort()
    const data = shown.flatMap((strategy, y) => years.map((year, x) => {
      const value = strategy.annualReturns?.find((row) => String(row.year) === year)?.returnPercent
      return value == null ? null : [x, y, value]
    }).filter(Boolean))
    const values = data.map((item: any) => Number(item[2]))
    const bound = robustSymmetricBound(values, 5)
    return { animation: false, tooltip: { formatter: (params: any) => `${shown[params.value[1]]?.strategy.displayName}<br/>${years[params.value[0]]}：${percent(params.value[2])}` }, grid: { left: 170, right: 78, top: 24, bottom: 62 }, xAxis: { type: 'category', data: years, name: '收益年份', axisLabel: { rotate: 50 } }, yAxis: { type: 'category', data: shown.map((item) => item.strategy.displayName), name: '策略' }, visualMap: { dimension: 2, min: -bound, max: bound, precision: 1, calculable: true, right: 0, top: 'middle', formatter: (value: number) => `${value.toFixed(1)}%`, inRange: { color: ['#991b1b', '#fff7ed', '#047857'] } }, series: [{ type: 'heatmap', data, label: { show: true, fontSize: years.length > 18 ? 9 : 11, formatter: (params: any) => `${Number(params.value[2]).toFixed(1)}%` } }] }
  }, [canonicalStaticStrategies, selectedStaticStrategyIds, visibleFrom])

  const riskReturnOption = useMemo(() => ({
    animation: false,
    tooltip: { formatter: (params: any) => `${params.data[3]}<br/>年化 ${percent(params.data[1])}<br/>最大回撤 ${percent(params.data[0])}<br/>年化波动 ${percent(params.data[2])}` },
    grid: { left: 62, right: 26, top: 26, bottom: 48 },
    xAxis: { type: 'value', name: '最大回撤（%）', splitLine: { lineStyle: { color: '#e2e8f0' } } },
    yAxis: { type: 'value', name: '年化收益（%）', splitLine: { lineStyle: { color: '#e2e8f0' } } },
    series: [{ type: 'scatter', symbolSize: (data: any) => Math.max(12, Math.min(42, 10 + Number(data[2]) * .8)), data: ranking.filter((item) => !duplicateStrategyAliases.has(item.strategy.strategyId)).map((item, index) => { const metrics = metricsFor(item); return [Number(metrics.maxDrawdownPercent), Number(metrics.annualizedReturnPercent), Number(metrics.volatilityPercent), item.strategy.displayName, index, item.strategy.role] }), itemStyle: { color: (params: any) => itemColor(params.data[5], params.data[4]) }, label: { show: true, formatter: (params: any) => ['current', 'target'].includes(params.data[5]) ? String(params.data[3]).slice(0, 12) : '', position: 'top', fontSize: 10 } }],
  }), [ranking, duplicateStrategyAliases, staticMetricCostMode])

  const workflowComparatorOption = useMemo(() => {
    const comparison = study.workflowComparatorResearch
    if (!comparison) return {}
    const metricKey = workflowComparatorMetric === 'return' ? 'cumulativeReturnPercent' : 'drawdownPercent'
    return {
      animation: false,
      color: ['#64748b', '#7c3aed'],
      tooltip: { trigger: 'axis', valueFormatter: (value: number) => `${Number(value).toFixed(2)}%` },
      legend: { top: 0 },
      grid: { left: 62, right: 22, top: 52, bottom: 64 },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, height: 18, bottom: 10 }],
      xAxis: { type: 'time', min: comparison.period.startDate, max: comparison.period.endDate },
      yAxis: {
        type: 'value',
        name: workflowComparatorMetric === 'return' ? '累计收益' : '水下回撤',
        max: workflowComparatorMetric === 'drawdown' ? 0 : undefined,
        axisLabel: { formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
      },
      series: [comparison.baseline, comparison.candidate].map((item, index) => ({
        id: item.strategyId,
        name: item.displayName,
        type: 'line',
        showSymbol: false,
        areaStyle: workflowComparatorMetric === 'drawdown' ? { opacity: index === 0 ? .05 : .1 } : undefined,
        lineStyle: { width: index === 0 ? 2 : 2.8, type: index === 0 ? 'dashed' : 'solid' },
        data: item.monthlyCurve.map((point) => [point.date, point[metricKey]]),
      })),
    }
  }, [study.workflowComparatorResearch, workflowComparatorMetric])

  const familyToRender = useMemo(() => {
    if (!cohort) return curveFamily
    return [...curveFamily.filter((item) => item.resolvedEntryDate !== cohort.resolvedEntryDate), cohort].slice(-7)
  }, [curveFamily, cohort])
  useEffect(() => {
    if (!cohort?.simulations.length) return
    setSelectedPoint({
      familyDate: cohort.resolvedEntryDate,
      strategyId: cohort.simulations[0].strategy.strategyId,
      date: cohort.simulations[0].monthlyCurve[cohort.simulations[0].monthlyCurve.length - 1]?.date || cohort.resolvedEntryDate,
    })
  }, [cohort])
  const cohortOption = useMemo(() => {
    const series = familyToRender.flatMap((family, familyIndex) => family.simulations.map((simulation, strategyIndex) => {
      const focused = selectedPoint?.familyDate === family.resolvedEntryDate && selectedPoint.strategyId === simulation.strategy.strategyId
      const focusedCurvePoint = focused ? simulation.monthlyCurve.find((point) => point.date === selectedPoint.date) : undefined
      return {
      id: `${family.resolvedEntryDate}|${simulation.strategy.strategyId}`,
      name: `${family.resolvedEntryDate} · ${simulation.strategy.displayName}`,
      type: 'line',
      showSymbol: true,
      symbol: 'circle',
      symbolSize: 10,
      itemStyle: { opacity: 0 },
      emphasis: { focus: 'series', itemStyle: { opacity: 1 }, lineStyle: { width: 4 } },
      smooth: false,
      lineStyle: { width: familyIndex === familyToRender.length - 1 ? 2.8 : 1.5, opacity: familyIndex === familyToRender.length - 1 ? 1 : .52, type: strategyIndex % 2 ? 'dashed' : 'solid' },
      data: simulation.monthlyCurve.map((point) => [point.date, point.cumulativeReturnPercent]),
      markPoint: { silent: true, symbolSize: 38, data: [
        ...(simulation.monthlyCurve.length ? [{ name: '入场起点', coord: [simulation.monthlyCurve[0].date, simulation.monthlyCurve[0].cumulativeReturnPercent], label: { formatter: '起' } }] : []),
        ...(focusedCurvePoint ? [{ name: '当前选中', coord: [focusedCurvePoint.date, focusedCurvePoint.cumulativeReturnPercent], symbol: 'pin', symbolSize: 54, itemStyle: { color: '#dc2626' }, label: { formatter: '选中', color: '#fff', fontSize: 10 } }] : []),
      ] },
    }}))
    return { animation: false, color: COLORS, tooltip: { trigger: 'axis', valueFormatter: (value: number) => `${Number(value).toFixed(2)}%` }, legend: { type: 'scroll', top: 0 }, grid: { left: 58, right: 20, top: 58, bottom: 72 }, dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, height: 22, bottom: 16 }], xAxis: { type: 'time', min: 'dataMin', max: 'dataMax' }, yAxis: { type: 'value', name: '从各入场日起累计收益', axisLabel: { formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } }, series }
  }, [familyToRender, selectedPoint])

  const focusedCohortSimulation = useMemo(() => (
    cohort?.simulations.find((item) => item.strategy.strategyId === cohortWeightStrategyId)
      || cohort?.simulations[0]
  ), [cohort, cohortWeightStrategyId])
  const cohortCapitalPositionOption = useMemo(() => {
    if (!cohort?.simulations.length) return {}
    if (cohortDetailView === 'weight') {
      const points = focusedCohortSimulation?.monthlyWeights || []
      return {
        animation: false,
        color: ['#64748b', '#d97706', '#2563eb', '#dc2626'],
        tooltip: { trigger: 'axis', valueFormatter: (value: number) => `${Number(value).toFixed(2)}%` },
        legend: { top: 0 },
        grid: { left: 62, right: 20, top: 52, bottom: 66 },
        dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, height: 20, bottom: 12 }],
        xAxis: { type: 'time', min: cohort.resolvedEntryDate, max: cohort.endDate },
        yAxis: { type: 'value', min: 0, max: 100, name: '实际资产桶权重', axisLabel: { formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
        series: (['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => ({
          id: `${focusedCohortSimulation?.strategy.strategyId || ''}|${bucket}`,
          name: BUCKET_LABELS[bucket],
          type: 'line',
          stack: 'cohort-weights',
          showSymbol: false,
          areaStyle: { opacity: .5 },
          data: points.map((point) => [point.date, point.weights[bucket]]),
        })),
      }
    }
    return {
      animation: false,
      color: COLORS,
      tooltip: {
        trigger: 'axis',
        valueFormatter: (value: number) => cohortDetailView === 'asset'
          ? money(Number(value))
          : `${Number(value).toFixed(2)}%`,
      },
      legend: { type: 'scroll', top: 0 },
      grid: { left: 72, right: 20, top: 52, bottom: 66 },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, height: 20, bottom: 12 }],
      xAxis: { type: 'time', min: cohort.resolvedEntryDate, max: cohort.endDate },
      yAxis: {
        type: 'value',
        name: cohortDetailView === 'asset' ? '总资产（元）' : '累计收益',
        axisLabel: { formatter: cohortDetailView === 'asset' ? (value: number) => `${Math.round(value / 10_000)}万` : '{value}%' },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
      },
      series: cohort.simulations.map((simulation) => ({
        id: simulation.strategy.strategyId,
        name: simulation.strategy.displayName,
        type: 'line',
        showSymbol: false,
        data: simulation.monthlyCurve.map((point) => [
          point.date,
          cohortDetailView === 'asset' ? point.portfolioValue : point.cumulativeReturnPercent,
        ]),
      })),
    }
  }, [cohort, cohortDetailView, focusedCohortSimulation])

  const drawdownOption = useMemo(() => ({
    animation: false,
    color: COLORS,
    tooltip: { trigger: 'axis', valueFormatter: (value: number) => `${Number(value).toFixed(2)}%` },
    legend: { top: 0 },
    grid: { left: 58, right: 20, top: 48, bottom: 42 },
    xAxis: { type: 'time' },
    yAxis: { type: 'value', name: '水下回撤', max: 0, axisLabel: { formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
    series: (cohort?.simulations || []).map((item) => ({ name: item.strategy.displayName, type: 'line', showSymbol: false, areaStyle: { opacity: .08 }, data: item.monthlyCurve.map((point) => [point.date, point.drawdownPercent]) })),
  }), [cohort])

  const attributionOption = useMemo(() => {
    const shown = study.strategies.filter((item) => attributionStrategyIds.includes(item.strategy.strategyId))
    const buckets: Bucket[] = ['cash', 'gold', 'bond', 'equity']
    const metricLabel = attributionMetric === 'share' ? '占组合累计盈利' : attributionMetric === 'capital' ? '占期初本金贡献率' : '累计毛贡献'
    return {
      animation: false,
      color: ['#64748b', '#d97706', '#2563eb', '#dc2626'],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: any[]) => {
          const rows = params.map((param) => `${param.marker}${param.seriesName}：${attributionMetric === 'amount' ? money(Number(param.data.value)) : percent(Number(param.data.value))}（毛损益 ${money(Number(param.data.grossPnlCny))}；占期初本金 ${percent(Number(param.data.capitalRate))}）`)
          const totalRate = params.reduce((sum, param) => sum + Number(param.data.share || 0), 0)
          const totalAmount = params.reduce((sum, param) => sum + Number(param.data.grossPnlCny || 0), 0)
          return `${params[0]?.axisValue || ''}<br/>${rows.join('<br/>')}<br/><b>四桶占总盈利合计：${percent(totalRate)} / 毛损益 ${money(totalAmount)}</b>`
        },
      },
      legend: { top: 0 },
      grid: { left: 190, right: 28, top: 52, bottom: 42 },
      xAxis: { type: 'value', name: `${metricLabel}${attributionMetric === 'amount' ? '（元）' : '（%）'}`, axisLabel: { formatter: attributionMetric === 'amount' ? (value: number) => `${Math.round(value / 10000)}万` : '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
      yAxis: { type: 'category', data: shown.map((item) => item.strategy.displayName) },
      series: buckets.map((bucket) => ({
        name: BUCKET_LABELS[bucket],
        type: 'bar',
        stack: 'asset-contribution',
        emphasis: { focus: 'series' },
        label: { show: attributionMetric !== 'amount', position: 'inside', formatter: (params: any) => Math.abs(Number(params.data.value)) >= 2 ? `${Number(params.data.value).toFixed(1)}%` : '' },
        data: shown.map((item) => {
          const row = item.assetAttribution?.find((entry) => entry.bucket === bucket)
          const share = Number.isFinite(Number(row?.shareOfTotalPnlPercent))
            ? Number(row?.shareOfTotalPnlPercent)
            : Math.abs(Number(item.metrics.actualPnlCny || 0)) > .0001
              ? Number(row?.grossPnlCny || 0) / Number(item.metrics.actualPnlCny) * 100
              : 0
          const value = attributionMetric === 'share' ? share : attributionMetric === 'capital' ? row?.contributionPercentOfInitialCapital || 0 : row?.grossPnlCny || 0
          return { value, share, capitalRate: row?.contributionPercentOfInitialCapital || 0, grossPnlCny: row?.grossPnlCny || 0 }
        }),
      })),
    }
  }, [study.strategies, attributionStrategyIds, attributionMetric])

  const sensitivityOption = useMemo(() => {
    const strategy = study.strategies.find((item) => item.strategy.strategyId === sensitivityStrategyId)
    const samples = strategy?.entrySensitivity.find((item) => item.horizonYears === sensitivityHorizon)?.samples?.filter((sample) => sample.entryDate >= visibleFrom) || []
    const metricLabel = sensitivityMetric === 'actualPnlCny' ? '模拟期末盈亏（元）' : sensitivityMetric === 'maxDrawdownPercent' ? '最大回撤（%）' : '年化收益（%）'
    return {
      animation: false,
      tooltip: { formatter: (params: any) => `${params.data[4]}<br/>入场 ${params.data[0]} · 到期 ${params.data[5]}<br/>年化 ${percent(params.data[2])}<br/>盈亏 ${money(params.data[3])}<br/>最大回撤 ${percent(params.data[6])}` },
      grid: { left: 72, right: 24, top: 24, bottom: 58 },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, height: 18, bottom: 8 }],
      xAxis: { type: 'time', name: '入场日' },
      yAxis: { type: 'value', name: metricLabel, axisLabel: { formatter: sensitivityMetric === 'actualPnlCny' ? (value: number) => `${Math.round(value / 10000)}万` : '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
      series: [{ type: 'scatter', symbolSize: 8, data: samples.map((sample) => [sample.entryDate, Number(sample[sensitivityMetric]), sample.annualizedReturnPercent, sample.actualPnlCny, strategy?.strategy.displayName, sample.endDate, sample.maxDrawdownPercent]), itemStyle: { color: (params: any) => Number(params.data[1]) >= 0 ? '#047857' : '#b91c1c', opacity: .78 }, markLine: samples.length ? { silent: true, lineStyle: { type: 'dashed', color: '#64748b' }, data: [{ yAxis: median(samples.map((sample) => Number(sample[sensitivityMetric]))), name: '中位数' }] } : undefined }],
    }
  }, [study.strategies, sensitivityStrategyId, sensitivityHorizon, sensitivityMetric, visibleFrom])

  const selectedPosition = useMemo(() => {
    if (!selectedPoint) return undefined
    const family = familyToRender.find((item) => item.resolvedEntryDate === selectedPoint.familyDate)
    const simulation = family?.simulations.find((item) => item.strategy.strategyId === selectedPoint.strategyId)
    const weightPoint = [...(simulation?.monthlyWeights || [])].reverse().find((item) => item.date <= selectedPoint.date)
    const strategy = study.strategies.find((item) => item.strategy.strategyId === selectedPoint.strategyId)
    const candidateProxyInstruments = simulation?.comparisonTrack === 'independent_dynamic_workflow'
      ? (['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => {
        const proxy = study.strategies.flatMap((item) => item.instruments || []).find((instrument) => (
          instrument.role === 'backtest_proxy'
          && instrument.backtestMappings.some((mapping) => mapping.bucket === bucket && mapping.exposurePercent === 100)
        ))
        return proxy ? { ...proxy, configuredWeightPercent: simulation.strategy.weights[bucket] } : undefined
      }).filter(Boolean) as Instrument[]
      : []
    const instruments = strategy?.instruments || candidateProxyInstruments
    if (!family || !simulation || !weightPoint || !instruments.length) return undefined
    const raw = instruments.map((instrument) => {
      const adjusted = instrument.backtestMappings.reduce((sum, mapping) => {
        const targetBucket = Math.max(.0001, simulation.strategy.weights[mapping.bucket])
        return sum + instrument.configuredWeightPercent * (mapping.exposurePercent / 100) * (weightPoint.weights[mapping.bucket] / targetBucket)
      }, 0)
      return { instrument, adjusted }
    })
    const total = raw.reduce((sum, item) => sum + item.adjusted, 0)
    return { family, simulation, weightPoint, instruments: raw.map((item) => ({ ...item.instrument, estimatedWeight: total > 0 ? item.adjusted / total * 100 : 0 })) }
  }, [selectedPoint, familyToRender, study.strategies])
  const positionOption = useMemo(() => ({
    animation: false,
    color: ['#64748b', '#d97706', '#2563eb', '#dc2626'],
    tooltip: { trigger: 'item', formatter: '{b}：{c}%（{d}%）' },
    legend: { orient: 'vertical', right: 0, top: 'middle' },
    series: [{ type: 'pie', radius: ['42%', '72%'], center: ['40%', '50%'], label: { formatter: '{b}\n{c}%' }, data: (['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => ({ name: BUCKET_LABELS[bucket], value: Number(selectedPosition?.weightPoint.weights[bucket]?.toFixed(2) || 0) })) }],
  }), [selectedPosition])

  const instrumentSeries = useMemo(() => {
    if (!detailInstrument) return []
    const ids = [detailInstrument.actualSeriesId, ...detailInstrument.backtestMappings.map((item) => item.seriesId)].filter(Boolean)
    return [...new Set(ids)].map((id) => study.marketSeries?.find((series) => series.seriesId === id)).filter(Boolean) as MarketSeries[]
  }, [detailInstrument, study.marketSeries])
  useEffect(() => setInstrumentRangeMode('overlap'), [detailInstrument])
  const instrumentComparison = useMemo(() => {
    if (instrumentRangeMode === 'full' || instrumentSeries.length < 2) {
      return { status: 'full' as const, startDate: null, endDate: null, series: instrumentSeries }
    }
    const orderedStarts = instrumentSeries.map((series) => series.firstDate).sort()
    const startDate = orderedStarts[orderedStarts.length - 1] || ''
    const endDate = instrumentSeries.map((series) => series.lastDate).sort()[0] || ''
    const aligned = instrumentSeries.map((series) => {
      const monthlyPoints = series.monthlyPoints.filter((point) => point.date >= startDate && point.date <= endDate)
      const base = Number(monthlyPoints[0]?.normalized || 0)
      return {
        ...series,
        monthlyPoints: base > 0
          ? monthlyPoints.map((point) => ({ ...point, normalized: Number(point.normalized) / base * 100 }))
          : [],
      }
    })
    const comparable = startDate <= endDate && aligned.every((series) => series.monthlyPoints.length >= 2)
    return comparable
      ? { status: 'overlap' as const, startDate, endDate, series: aligned }
      : { status: 'unavailable' as const, startDate, endDate, series: [] as MarketSeries[] }
  }, [instrumentRangeMode, instrumentSeries])
  const instrumentOption = useMemo(() => ({
    animation: false,
    color: ['#1d4ed8', '#d97706', '#0891b2', '#7c3aed'],
    tooltip: { trigger: 'axis', valueFormatter: (value: number) => Number(value).toFixed(2) },
    legend: { top: 0 },
    grid: { left: 58, right: 20, top: 52, bottom: 62 },
    dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 12 }],
    xAxis: { type: 'time' },
    yAxis: { type: 'value', name: '区间首点=100' },
    series: instrumentComparison.series.map((series) => ({ name: `${series.identity === 'actual_product_nav' ? '实际净值' : '回测代理'} · ${series.name}`, type: 'line', showSymbol: false, data: series.monthlyPoints.map((point) => [point.date, point.normalized]), lineStyle: { width: series.identity === 'actual_product_nav' ? 3 : 1.8, type: series.identity === 'actual_product_nav' ? 'solid' : 'dashed' } })),
  }), [instrumentComparison])

  return (
    <div className="space-y-4" data-testid="long-horizon-research-dashboard">
      <Card title={<ExplainedTitle title={<span><BarChartOutlined className="mr-2 text-blue-700" />策略决策矩阵</span>} explanation={RESEARCH_EXPLANATIONS.strategyMatrix} />} extra={<Space wrap><Segmented size="small" value={staticMetricCostMode} onChange={setStaticMetricCostMode} options={[{ label: '基础零成本', value: 'base' }, { label: '成本压力', value: 'stress' }]} /><Tag>双击策略查看标的</Tag></Space>}>
        <div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="p-2">排名</th><th>策略</th><th>四桶仓位</th><th>年化</th><th>最大回撤</th><th>波动</th><th>夏普</th><th>卡玛</th><th>模拟期末盈亏</th><th>总成本</th><th>换手/期初本金</th></tr></thead><tbody>{ranking.map((item, index) => {
          const metrics = metricsFor(item)
          const aliasOf = duplicateStrategyAliases.get(item.strategy.strategyId)
          return <tr key={item.strategy.strategyId} tabIndex={0} onDoubleClick={() => setDetailStrategy(item)} onKeyDown={(event) => event.key === 'Enter' && setDetailStrategy(item)} className="cursor-pointer border-b border-slate-100 hover:bg-blue-50 focus:bg-blue-50"><td className="p-2 font-bold text-slate-500">{aliasOf ? '别名' : `#${ranking.slice(0, index + 1).filter((row) => !duplicateStrategyAliases.has(row.strategy.strategyId)).length}`}</td><td className="py-2 font-semibold">{item.strategy.displayName} {item.strategy.role !== 'comparator' ? <Tag color={item.strategy.role === 'target' ? 'gold' : 'blue'}>{item.strategy.role === 'target' ? '目标' : '当前'}</Tag> : null}{aliasOf ? <Tag color="orange">与“{canonicalNameById.get(aliasOf)}”同四桶代理</Tag> : null}</td><td>{(['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => item.strategy.weights[bucket].toFixed(1)).join('/')}</td><td>{percent(Number(metrics.annualizedReturnPercent))}</td><td className="text-amber-700">{percent(Number(metrics.maxDrawdownPercent))}</td><td>{percent(Number(metrics.volatilityPercent))}</td><td>{Number(metrics.sharpe || 0).toFixed(2)}</td><td>{Number(metrics.calmar || 0).toFixed(2)}</td><td>{money(Number(metrics.actualPnlCny))}</td><td>{money(Number(metrics.totalCostCny))}</td><td>{percent(Number(metrics.turnoverPercentOfInitialCapital))}</td></tr>
        })}</tbody></table></div>
        {duplicateStrategyAliases.size ? <Alert className="mt-3" type="warning" showIcon message="同四桶权重、同长期代理的策略只算一份独立证据" description="别名行保留用于解释历史研究名称，但不编号、不进入风险—收益散点和静态分布选择；否则完全重合的结果会被误读为两次独立验证。" /> : null}
        <ChartGuide>{RESEARCH_EXPLANATIONS.strategyMatrix}</ChartGuide>
      </Card>

      {study.workflowComparatorResearch ? <Card
        title={<ExplainedTitle title={<span><AimOutlined className="mr-2 text-purple-700" />独立动态工作流对照 · 价格感知分阶段候选</span>} explanation={RESEARCH_EXPLANATIONS.dynamicComparator} />}
        extra={<Space wrap><Tag color="purple">独立比较策略</Tag><Tag color="red">候选未批准</Tag></Space>}
        data-testid="price-aware-workflow-comparator"
      >
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message="动态迁移政策与静态四桶策略分轨展示，不混入上方年化排名"
          description={`同一代理数据期 ${study.workflowComparatorResearch.period.startDate} 至 ${study.workflowComparatorResearch.period.endDate}；从当前穿透 ${(['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => study.workflowComparatorResearch!.initialWeights[bucket].toFixed(1)).join('/')} 迁移至 10/30/30/30。`}
        />
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(340px,1fr)]">
          <div>
            <div className="mb-2 flex justify-end"><Segmented size="small" value={workflowComparatorMetric} onChange={setWorkflowComparatorMetric} options={[{ label: '累计收益', value: 'return' }, { label: '最大回撤', value: 'drawdown' }]} /></div>
            <ReactECharts key={`workflow-${workflowComparatorMetric}`} option={workflowComparatorOption} style={{ height: 360 }} notMerge />
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-[540px] w-full text-sm">
              <thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="p-2">策略臂</th><th>年化</th><th>最大回撤</th><th>Ulcer</th><th>期末盈亏</th><th>限速/冻结</th></tr></thead>
              <tbody>{[study.workflowComparatorResearch.baseline, study.workflowComparatorResearch.candidate].map((item) => <tr key={item.strategyId} className="border-b"><td className="p-2 font-semibold">{item.displayName}</td><td>{percent(item.metrics.annualizedReturnPercent)}</td><td className="text-amber-700">{percent(item.metrics.maxDrawdownPercent)}</td><td>{item.metrics.ulcerIndex.toFixed(2)}</td><td>{money(item.metrics.actualPnlCny)}</td><td>{item.metrics.throttleDecisionCount}/{item.metrics.freezeDecisionCount}</td></tr>)}</tbody>
            </table>
            <div className="space-y-2 p-3 text-xs leading-5 text-slate-600">
              <div>候选相对基线：年化 {percentagePoints(study.workflowComparatorResearch.comparison.annualizedReturnDifferencePercentagePoints)}；最大回撤改善 {percentagePoints(study.workflowComparatorResearch.comparison.maxDrawdownImprovementPercentagePoints)}；Ulcer 指数改善 {study.workflowComparatorResearch.comparison.ulcerIndexImprovement.toFixed(2)}。</div>
              <div>成本压力后候选：年化 {percent(study.workflowComparatorResearch.candidate.costStressMetrics.annualizedReturnPercent)}；总成本 {money(study.workflowComparatorResearch.candidate.costStressMetrics.totalCostCny)}。</div>
            </div>
          </div>
        </div>
        {study.workflowComparatorResearch.robustness ? <div className="mt-4 space-y-3 rounded-xl border border-purple-100 bg-purple-50/40 p-3" data-testid="price-aware-robustness">
          <Alert
            type="info"
            showIcon
            message="稳健性审查使用真实共同样本，不补造25年历史"
            description={study.workflowComparatorResearch.robustness.actualCommonSample.disclosure}
          />
          <div className="grid gap-3 xl:grid-cols-2">
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <div className="border-b p-2 text-sm font-semibold">年度滚动入场</div>
              <table className="min-w-[620px] w-full text-xs"><thead><tr className="border-b bg-slate-50 text-left text-slate-500"><th className="p-2">持有期</th><th>样本</th><th>候选年化中位</th><th>候选最差年化</th><th>最差回撤</th><th>回撤改善比例</th><th>收益牺牲比例</th></tr></thead><tbody>{study.workflowComparatorResearch.robustness.rollingEntry.summaryByHorizon.map((item) => <tr key={item.horizonYears} className="border-b"><td className="p-2">{item.horizonYears}年</td><td>{item.sampleCount}</td><td>{item.candidateAnnualizedMedianPercent == null ? '—' : percent(item.candidateAnnualizedMedianPercent)}</td><td>{item.candidateAnnualizedWorstPercent == null ? '—' : percent(item.candidateAnnualizedWorstPercent)}</td><td>{item.candidateMaxDrawdownWorstPercent == null ? '—' : percent(item.candidateMaxDrawdownWorstPercent)}</td><td>{item.drawdownImprovedSamplePercent == null ? '—' : `${item.drawdownImprovedSamplePercent.toFixed(1)}%`}</td><td>{item.annualizedReturnReducedSamplePercent == null ? '—' : `${item.annualizedReturnReducedSamplePercent.toFixed(1)}%`}</td></tr>)}</tbody></table>
              <div className="p-2 text-xs text-slate-500">{study.workflowComparatorResearch.robustness.rollingEntry.overlapWarning}</div>
            </div>
            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-600">
              <div className="text-sm font-semibold text-slate-900">参数、成本与留出样本</div>
              <div>单因素参数邻域：年化 {percent(study.workflowComparatorResearch.robustness.parameterNeighborhood.annualizedRangePercent.minimum)} 至 {percent(study.workflowComparatorResearch.robustness.parameterNeighborhood.annualizedRangePercent.maximum)}；最大回撤 {percent(study.workflowComparatorResearch.robustness.parameterNeighborhood.maxDrawdownRangePercent.minimum)} 至 {percent(study.workflowComparatorResearch.robustness.parameterNeighborhood.maxDrawdownRangePercent.maximum)}。</div>
              <div>后30%冻结规则留出样本（{study.workflowComparatorResearch.robustness.temporalHoldout.holdoutStartDate}起）：基线年化 {percent(study.workflowComparatorResearch.robustness.temporalHoldout.baselineMetrics.annualizedReturnPercent)}，候选年化 {percent(study.workflowComparatorResearch.robustness.temporalHoldout.candidateMetrics.annualizedReturnPercent)}；候选回撤 {percent(study.workflowComparatorResearch.robustness.temporalHoldout.candidateMetrics.maxDrawdownPercent)}。</div>
              <div>成本扰动：{study.workflowComparatorResearch.robustness.costScenarios.map((item) => `${item.scenarioId} 年化${item.candidateAnnualizedReturnPercent.toFixed(2)}%/成本${money(item.candidateTotalCostCny)}`).join('；')}。</div>
              <div>防前视审计：<Tag color={study.workflowComparatorResearch.robustness.noLookaheadAudit.status === 'PASSED' ? 'green' : 'red'}>{study.workflowComparatorResearch.robustness.noLookaheadAudit.status}</Tag>，覆盖 {study.workflowComparatorResearch.robustness.noLookaheadAudit.simulationsAudited} 次模拟、{study.workflowComparatorResearch.robustness.noLookaheadAudit.decisionsAudited} 个决策、{study.workflowComparatorResearch.robustness.noLookaheadAudit.tradesAudited} 笔模拟交易。</div>
              <div className="text-red-700">仍阻断晋级：{study.workflowComparatorResearch.robustness.promotionBlockers.map((blocker) => blocker.startsWith('promotion_gate_failed:') ? `量化门未通过：${PROMOTION_GATE_LABELS[blocker.slice('promotion_gate_failed:'.length)] || blocker}` : PROMOTION_BLOCKER_LABELS[blocker] || blocker).join('；')}</div>
            </div>
          </div>
          {study.workflowComparatorResearch.robustness.promotionGates?.length ? <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <div className="border-b p-2 text-sm font-semibold">量化晋级门（通过不等于获准交易）</div>
            <table className="min-w-[720px] w-full text-xs"><thead><tr className="border-b bg-slate-50 text-left text-slate-500"><th className="p-2">门槛</th><th>观测值</th><th>要求</th><th>结果</th></tr></thead><tbody>{study.workflowComparatorResearch.robustness.promotionGates.map((gate) => <tr key={gate.gate} className="border-b"><td className="p-2 font-medium">{PROMOTION_GATE_LABELS[gate.gate] || gate.gate}</td><td>{gate.observed == null ? '无可用样本' : gate.unit === 'percentage_points' ? percentagePoints(gate.observed) : percent(gate.observed)}</td><td>{gate.required}{gate.unit === 'percentage_points' ? 'pp' : '%'}</td><td><Tag color={gate.passed ? 'green' : 'red'}>{gate.passed ? '通过' : '未通过'}</Tag></td></tr>)}</tbody></table>
          </div> : <Alert type="warning" showIcon message="该历史保存结果尚未记录量化晋级门" description="重新运行后会把每个门槛、观测值和通过状态写入保存结果；候选在此之前仍保持未批准。" />}
        </div> : null}
        <ChartGuide>{RESEARCH_EXPLANATIONS.dynamicComparator}</ChartGuide>
        <div className="mt-2 text-xs leading-5 text-slate-500">限制：{study.workflowComparatorResearch.limitations.join('；')}</div>
      </Card> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="xl:col-span-2" title={<ExplainedTitle title={<span><AppstoreOutlined className="mr-2 text-blue-700" />入场年份 × 持有期收益热力图</span>} explanation={RESEARCH_EXPLANATIONS.entryHeatmap} />}>
          <div className="mb-2 grid gap-2 md:grid-cols-3">
            <label className="text-xs font-semibold text-slate-500">静态策略<Select className="mt-1 w-full" size="small" value={heatmapStrategyId} onChange={setHeatmapStrategyId} options={canonicalStaticStrategies.map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName }))} /></label>
            <label className="text-xs font-semibold text-slate-500">滚动样本范围<Select className="mt-1 w-full" size="small" value={researchYears} onChange={setResearchYears} options={[{ value: 'all', label: '全部可用历史' }, { value: 20, label: '近20年' }, { value: 15, label: '近15年' }, { value: 10, label: '近10年' }, { value: 5, label: '近5年' }]} /></label>
            <label className="text-xs font-semibold text-slate-500">指标<Segmented className="mt-1 block" size="small" value={heatmapMetric} onChange={setHeatmapMetric} options={[{ label: '年化收益', value: 'annualizedReturnPercent' }, { label: '最大回撤', value: 'maxDrawdownPercent' }]} /></label>
          </div>
          <div className="mb-1 text-xs text-blue-800">当前显示：{selectedHeatmap?.strategy.displayName} · {researchYears === 'all' ? `${study.period.startDate}起全部历史` : `近${researchYears}年`} · {heatmapMetric === 'annualizedReturnPercent' ? '年化收益率' : '最大回撤率'}（格内为收益/回撤百分比，不是样本 N）</div>
          <Alert className="mb-2" type="info" showIcon message="本范围同步作用于入场热力图、滚动收益分布、入场敏感性和逐年收益热力图" description="策略总排名、动态工作流对照和资产桶累计贡献仍明确使用完整共同研究期，避免把不同区间结果混成同一排名。" />
          {heatmap.data.length ? <ReactECharts key={`${heatmapStrategyId}-${researchYears}-${heatmapMetric}`} option={heatmapOption} style={{ height: 390 }} notMerge /> : <Empty description="该研究范围没有完整持有期样本" />}
          <ChartGuide>{RESEARCH_EXPLANATIONS.entryHeatmap}</ChartGuide>
        </Card>
        <Card className="xl:col-span-2" title={<ExplainedTitle title="滚动持有期收益分布（所选静态策略）" explanation={RESEARCH_EXPLANATIONS.rollingDistribution} />}>
          <label className="mb-2 block text-xs font-semibold text-slate-500">同时控制本箱线图与下方逐年收益热力图<Select mode="multiple" maxTagCount="responsive" className="mt-1 w-full" value={selectedStaticStrategyIds} onChange={(values) => values.length && setSelectedStaticStrategyIds(values)} options={canonicalStaticStrategies.map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName }))} /></label>
          {distributionMissing.length ? <Alert className="mb-2" type="info" showIcon message="空样本保持空白，不再伪装成0%" description={`当前范围缺少完整持有期：${distributionMissing.slice(0, 8).join('、')}${distributionMissing.length > 8 ? ` 等${distributionMissing.length}项` : ''}。`} /> : null}
          {hasDistributionSamples ? <ReactECharts key={`distribution-${researchYears}-${selectedStaticStrategyIds.join('-')}`} option={distributionOption} style={{ height: 430 }} notMerge /> : <Empty description="所选范围没有任何完整持有期样本" />}
          <ChartGuide>{RESEARCH_EXPLANATIONS.rollingDistribution}</ChartGuide>
        </Card>
      </div>

      <Card
        title={<ExplainedTitle title={<span><AimOutlined className="mr-2 text-blue-700" />累计收益曲线 · 自定义入场日与时点仓位穿透</span>} explanation={RESEARCH_EXPLANATIONS.cumulativeCurve} />}
        data-testid="entry-cohort-explorer"
        data-operation-id={operationId}
        data-requested-entry-date={selectedEntryDate}
        data-resolved-entry-date={cohort?.resolvedEntryDate || ''}
        data-cohort-loading={cohortLoading ? 'true' : 'false'}
      >
        <div className="grid gap-3 lg:grid-cols-[minmax(240px,1fr)_minmax(260px,2fr)]">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <label className="block text-xs font-semibold text-slate-600">比较策略</label>
            <Select mode="multiple" maxTagCount="responsive" className="w-full" value={selectedStrategyIds} onChange={(values) => values.length && setSelectedStrategyIds(values)} options={cohortComparisonOptions} />
            {independentCandidateId && selectedStrategyIds.includes(independentCandidateId) ? <Alert type="warning" showIcon message="已纳入独立价格感知候选" description="该曲线按所选入场日独立重跑，并与当前/目标策略同屏比较；状态仍为 CANDIDATE_NOT_APPROVED，不代表目标策略或交易授权。" /> : null}
            <label className="block text-xs font-semibold text-slate-600">精确入场日（自动落到下一共同交易日）</label>
            <Input type="date" value={selectedEntryDate} min={study.period.startDate} max={study.period.endDate} onChange={(event) => { const targetDate = event.target.value; if (!targetDate || !monthlyDates.length) return; setEntryIndex(nextAvailableDateIndex(monthlyDates, targetDate)); setEntryDate(targetDate) }} />
            <div className="text-sm font-bold text-blue-800" aria-live="polite">请求入场：{selectedEntryDate}{cohortLoading ? ' → 正在重跑…' : cohort ? ` → 实际共同交易日：${cohort.resolvedEntryDate}` : ''}</div>
            <Slider ariaLabelForHandle="入场月份进度条" min={0} max={Math.max(0, monthlyDates.length - 1)} value={entryIndex} onChange={(value) => { const next = Number(value); setEntryIndex(next); setEntryDate(monthlyDates[next] || study.period.startDate) }} tooltip={{ formatter: (value) => monthlyDates[Number(value || 0)] }} />
            <Space wrap><Button icon={<PushpinOutlined />} disabled={!cohort || cohortLoading} onClick={() => cohort && setCurveFamily((items) => [...items.filter((item) => item.resolvedEntryDate !== cohort.resolvedEntryDate), cohort].slice(-6))}>加入曲线族</Button><Button icon={<DeleteOutlined />} disabled={!curveFamily.length} onClick={() => setCurveFamily([])}>清空</Button></Space>
            <div className="text-xs leading-5 text-slate-500">滑块或日期输入每次都会从该入场日完整重跑；静态策略按各自定义权重初始化，独立价格感知候选按当前穿透权重初始化。入场前历史只预热价格指标，不计入收益；不是截取、平移或复用 2001 年曲线。最多固定 6 个入场时点。</div>
          </div>
          <div data-testid="cohort-curve-chart">{cohortError ? <Alert type="warning" showIcon message="该保存结果不支持入场日重跑" description={cohortError} /> : cohortLoading ? <ChartLoading label={`正在按 ${selectedEntryDate} 重新初始化全部所选策略`} /> : cohort?.simulations.length ? <ReactECharts key={`${cohort.requestedEntryDate}-${selectedStrategyIds.join('-')}-${familyToRender.map((item) => item.resolvedEntryDate).join('-')}`} option={cohortOption} onEvents={{ click: (params: any) => { const [familyDate, strategyId] = String(params.seriesId || '').split('|'); const date = String(params.value?.[0] || ''); if (familyDate && strategyId && date) { setSelectedPoint({ familyDate, strategyId, date }); setPositionModalOpen(true) } } }} style={{ height: 410 }} notMerge /> : <Empty description="当前入场日没有可展示的策略路径" />}</div>
        </div>
        <Alert className="mt-3" type="info" showIcon message="单击折线上的任意月末点：聚焦该点并弹出仓位；再双击弹窗内标的：打开单标的历史曲线" description={<Space wrap>{selectedPoint ? <span>当前焦点：{selectedPoint.date}；红色“选中”图钉标记当前时点。</span> : <span>尚未选择曲线时点。</span>}{selectedPosition ? <Button size="small" onClick={() => setPositionModalOpen(true)}>打开当前焦点仓位</Button> : null}</Space>} />
        <ChartGuide>{RESEARCH_EXPLANATIONS.cumulativeCurve}</ChartGuide>

        <section
          className="mt-5 border-t border-slate-200 pt-4"
          data-testid="cohort-capital-position-curve"
          data-requested-entry-date={selectedEntryDate}
          data-resolved-entry-date={cohort?.resolvedEntryDate || ''}
        >
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <ExplainedTitle title="指定起投日的资金与仓位曲线" explanation={RESEARCH_EXPLANATIONS.capitalPosition} />
              <div className="mt-1 text-xs leading-5 text-slate-500">
                与上方入场日期和进度条共用同一次完整重跑结果；当前请求 {selectedEntryDate}
                {cohort ? `，实际从 ${cohort.resolvedEntryDate} 开始` : ''}。
              </div>
            </div>
            <Space wrap>
              <Segmented
                size="small"
                value={cohortDetailView}
                onChange={setCohortDetailView}
                options={[
                  { value: 'asset', label: '总资产' },
                  { value: 'return', label: '累计收益' },
                  { value: 'weight', label: '实际权重' },
                ]}
              />
              {cohortDetailView === 'weight' ? <Select
                size="small"
                className="min-w-[220px]"
                value={focusedCohortSimulation?.strategy.strategyId}
                onChange={setCohortWeightStrategyId}
                options={(cohort?.simulations || []).map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName }))}
              /> : null}
            </Space>
          </div>
          {cohortError ? (
            <Alert type="warning" showIcon message="当前入场日无法生成资金与仓位曲线" description={cohortError} />
          ) : cohortLoading ? (
            <ChartLoading label={`正在重算 ${selectedEntryDate} 的资金与仓位曲线`} />
          ) : cohort?.simulations.length ? (
            <ReactECharts
              key={`capital-position-${cohort.resolvedEntryDate}-${cohortDetailView}-${focusedCohortSimulation?.strategy.strategyId || ''}`}
              option={cohortCapitalPositionOption}
              style={{ height: 410 }}
              notMerge
              onEvents={{
                click: (params: any) => {
                  if (!cohort) return
                  const strategyId = cohortDetailView === 'weight'
                    ? focusedCohortSimulation?.strategy.strategyId
                    : String(params.seriesId || '')
                  const date = String(params.value?.[0] || '')
                  if (!strategyId || !date) return
                  setSelectedPoint({ familyDate: cohort.resolvedEntryDate, strategyId, date })
                  setPositionModalOpen(true)
                },
              }}
            />
          ) : <Empty description="当前入场日没有资金与仓位轨迹" />}
          <ChartGuide>{RESEARCH_EXPLANATIONS.capitalPosition}</ChartGuide>
        </section>
      </Card>

      <Card title={<ExplainedTitle title="入场时间敏感性 · 收益 / 盈亏 / 最大回撤图" explanation={RESEARCH_EXPLANATIONS.entrySensitivity} />}>
        <div className="mb-3 grid gap-2 md:grid-cols-3">
          <label className="text-xs font-semibold text-slate-500">策略<Select className="mt-1 w-full" value={sensitivityStrategyId} onChange={setSensitivityStrategyId} options={study.strategies.map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName }))} /></label>
          <label className="text-xs font-semibold text-slate-500">完整持有期<Select className="mt-1 w-full" value={sensitivityHorizon} onChange={setSensitivityHorizon} options={horizons.map((value) => ({ value, label: `${value}年` }))} /></label>
          <label className="text-xs font-semibold text-slate-500">纵轴指标<Segmented className="mt-1 block" value={sensitivityMetric} onChange={setSensitivityMetric} options={[{ label: '年化', value: 'annualizedReturnPercent' }, { label: '盈亏', value: 'actualPnlCny' }, { label: '回撤', value: 'maxDrawdownPercent' }]} /></label>
        </div>
        <ReactECharts key={`${sensitivityStrategyId}-${sensitivityHorizon}-${sensitivityMetric}-${researchYears}`} option={sensitivityOption} style={{ height: 390 }} notMerge />
        <ChartGuide>{RESEARCH_EXPLANATIONS.entrySensitivity}</ChartGuide>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="xl:col-span-2" title={<ExplainedTitle title="逐年收益热力图（所选静态策略）" explanation={RESEARCH_EXPLANATIONS.annualHeatmap} />}><ReactECharts key={`annual-${researchYears}-${selectedStaticStrategyIds.join('-')}`} option={annualReturnOption} style={{ height: 360 }} notMerge /><ChartGuide>{RESEARCH_EXPLANATIONS.annualHeatmap}</ChartGuide></Card>
        <Card title={<ExplainedTitle title={`风险—收益散点图（${staticMetricCostMode === 'stress' ? '成本压力' : '基础零成本'}；气泡大小=波动）`} explanation={RESEARCH_EXPLANATIONS.riskReturn} />}><ReactECharts option={riskReturnOption} style={{ height: 330 }} notMerge /><ChartGuide>{RESEARCH_EXPLANATIONS.riskReturn}</ChartGuide></Card>
        <Card title={<ExplainedTitle title="回撤水下曲线（所选策略 / 当前入场日）" explanation={RESEARCH_EXPLANATIONS.drawdown} />}>{cohortError ? <Alert type="warning" showIcon message="当前入场日无法生成回撤曲线" description={cohortError} /> : cohortLoading ? <ChartLoading compact label="正在重算当前入场日的回撤路径" /> : cohort?.simulations.length ? <ReactECharts key={`dd-${cohort.resolvedEntryDate}-${selectedStrategyIds.join('-')}`} option={drawdownOption} style={{ height: 330 }} notMerge /> : <Empty description="当前入场日没有回撤路径" />}<ChartGuide>{RESEARCH_EXPLANATIONS.drawdown}</ChartGuide></Card>
        <Card className="xl:col-span-2" title={<ExplainedTitle title="静态策略资产桶累计毛收益贡献（基础零成本 · 完整研究期）" explanation={RESEARCH_EXPLANATIONS.attribution} />} data-testid="all-strategy-asset-attribution">
          <div className="mb-3 grid gap-2 lg:grid-cols-[minmax(280px,1fr)_auto]">
            <label className="text-xs font-semibold text-slate-500">纳入比较的静态策略<Select mode="multiple" maxTagCount="responsive" className="mt-1 w-full" value={attributionStrategyIds} onChange={(values) => values.length && setAttributionStrategyIds(values)} options={canonicalStaticStrategies.map((item) => ({ value: item.strategy.strategyId, label: item.strategy.displayName }))} /></label>
            <label className="text-xs font-semibold text-slate-500">统计口径<Segmented className="mt-1 block" value={attributionMetric} onChange={setAttributionMetric} options={[{ label: '占总盈利', value: 'share' }, { label: '占期初本金', value: 'capital' }, { label: '贡献金额', value: 'amount' }]} /></label>
          </div>
          <ReactECharts key={`attr-${attributionMetric}-${attributionStrategyIds.join('-')}`} option={attributionOption} style={{ height: Math.max(390, attributionStrategyIds.length * 44 + 110) }} notMerge />
          <ChartGuide>{RESEARCH_EXPLANATIONS.attribution}</ChartGuide>
        </Card>
      </div>

      <Modal
        width={Math.min(1080, window.innerWidth - 24)}
        open={positionModalOpen && Boolean(selectedPosition)}
        onCancel={() => setPositionModalOpen(false)}
        footer={null}
        title={selectedPosition ? `${selectedPosition.simulation.strategy.displayName} · ${selectedPosition.weightPoint.date} 时点仓位` : '时点仓位'}
      >
        {selectedPosition ? <div className="space-y-3" data-testid="point-in-time-position-modal">
          <Alert type="info" showIcon message="双击任一标的，打开该标的在考察期内的实际净值/回测代理折线图" description={`曲线入场日 ${selectedPosition.family.resolvedEntryDate}；当前聚焦月末 ${selectedPosition.weightPoint.date}。`} />
          <div className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)]">
            <div className="rounded-xl border border-slate-200"><ReactECharts option={positionOption} style={{ height: 310 }} notMerge /></div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-[720px] w-full text-sm"><thead><tr className="border-b bg-slate-50 text-left text-xs text-slate-500"><th className="p-2">标的代码</th><th>名称</th><th>时点估算比例</th><th>穿透资产桶</th><th>策略角色</th></tr></thead><tbody>{[...selectedPosition.instruments].sort((a, b) => b.estimatedWeight - a.estimatedWeight).map((item) => <tr key={`${item.role}:${item.symbol}`} tabIndex={0} onDoubleClick={() => { setPositionModalOpen(false); setDetailInstrument(item) }} onKeyDown={(event) => { if (event.key === 'Enter') { setPositionModalOpen(false); setDetailInstrument(item) } }} className="cursor-pointer border-b hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"><td className="p-2 font-mono">{item.symbol}</td><td className="font-semibold">{item.name}</td><td className="font-semibold">{item.estimatedWeight.toFixed(2)}%</td><td>{item.backtestMappings.map((mapping) => `${BUCKET_LABELS[mapping.bucket]} ${mapping.exposurePercent.toFixed(0)}%`).join('；')}</td><td>{item.role}</td></tr>)}</tbody></table>
              <div className="p-2 text-xs leading-5 text-slate-500">时点标的比例由月末四桶模拟权重按策略穿透映射反推；不伪造基金历史逐时点持仓。双击或聚焦后按 Enter 均可进入标的曲线。</div>
            </div>
          </div>
        </div> : <Empty description="该保存结果没有可用的月末仓位轨迹" />}
      </Modal>

      <Drawer width={Math.min(880, window.innerWidth)} open={Boolean(detailStrategy)} onClose={() => setDetailStrategy(undefined)} title={detailStrategy ? `${detailStrategy.strategy.displayName} · 策略详情` : '策略详情'}>
        {detailStrategy ? <div className="space-y-4">
          <Alert type="info" showIcon message={`现金/黄金/债券/权益 = ${(['cash', 'gold', 'bond', 'equity'] as Bucket[]).map((bucket) => detailStrategy.strategy.weights[bucket].toFixed(2)).join('/')}%`} description="双击具体标的，查看考察期内实际净值与回测代理趋势。" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[['年化收益', metricsFor(detailStrategy).annualizedReturnPercent], ['最大回撤', metricsFor(detailStrategy).maxDrawdownPercent], ['年化波动', metricsFor(detailStrategy).volatilityPercent], ['模拟期末盈亏', metricsFor(detailStrategy).actualPnlCny]].map(([label, value]) => <div key={String(label)} className="rounded-xl border p-3"><div className="text-xs text-slate-500">{label} · {staticMetricCostMode === 'stress' ? '成本压力' : '基础'}</div><div className="mt-1 text-lg font-bold">{label === '模拟期末盈亏' ? money(Number(value)) : percent(Number(value))}</div></div>)}</div>
          <div className="overflow-x-auto"><table className="min-w-[720px] w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="p-2">标的</th><th>角色</th><th>策略权重</th><th>资产桶映射</th><th>实际市值</th><th>说明</th></tr></thead><tbody>{(detailStrategy.instruments || []).map((item) => <tr key={`${item.role}:${item.symbol}`} tabIndex={0} onDoubleClick={() => setDetailInstrument(item)} onKeyDown={(event) => event.key === 'Enter' && setDetailInstrument(item)} className="cursor-pointer border-b hover:bg-blue-50 focus:bg-blue-50"><td className="p-2 font-semibold">{item.name}<div className="text-xs text-slate-500">{item.symbol}</div></td><td>{item.role}</td><td>{item.configuredWeightPercent.toFixed(2)}%</td><td>{item.backtestMappings.map((mapping) => `${BUCKET_LABELS[mapping.bucket]} ${mapping.exposurePercent.toFixed(1)}%`).join('；')}</td><td>{item.marketValue == null ? '—' : money(item.marketValue)}</td><td className="max-w-xs text-xs leading-5 text-slate-500">{item.note}</td></tr>)}</tbody></table></div>
        </div> : null}
      </Drawer>

      <Modal width={Math.min(980, window.innerWidth - 24)} open={Boolean(detailInstrument)} onCancel={() => setDetailInstrument(undefined)} footer={null} title={<ExplainedTitle title={detailInstrument ? `${detailInstrument.name}（${detailInstrument.symbol}）· 随时间变动折线图` : '标的趋势'} explanation={RESEARCH_EXPLANATIONS.instrumentTrend} />}>
        {instrumentSeries.length ? <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs leading-5 text-slate-500">实际净值与回测代理默认只比较共同覆盖期，并在共同起点重新归一为100。</div>
            <Segmented size="small" value={instrumentRangeMode} onChange={setInstrumentRangeMode} options={[{ value: 'overlap', label: '共同覆盖期' }, { value: 'full', label: '各自完整历史' }]} />
          </div>
          {instrumentComparison.status === 'unavailable'
            ? <Alert type="warning" showIcon message="这些序列没有足够的共同覆盖期" description="请切换到“各自完整历史”查看；不同起点的归一曲线不能直接用于判断同期谁更优。" />
            : <>
              {instrumentComparison.status === 'overlap' ? <Alert type="info" showIcon message={`共同比较期：${instrumentComparison.startDate} 至 ${instrumentComparison.endDate}`} description="图中每条曲线都在该共同区间的首个有效观测重新归一为100；下方统计卡仍保留各序列完整历史指标并标明各自日期。" /> : <Alert type="warning" showIcon message="当前显示各序列完整历史" description="各曲线起止日可能不同且分别归一，不应把不同历史窗口的终点高度直接解释为同期优劣。" />}
              <ReactECharts key={`instrument-${instrumentRangeMode}-${detailInstrument?.symbol || ''}`} option={instrumentOption} style={{ height: 430 }} notMerge />
              <ChartGuide>{RESEARCH_EXPLANATIONS.instrumentTrend}</ChartGuide>
            </>}
          <div className="grid gap-2 md:grid-cols-2">{instrumentSeries.map((series) => <div key={series.seriesId} className="rounded-lg border p-3 text-sm"><div className="font-semibold">{series.identity === 'actual_product_nav' ? '实际产品净值' : '长期回测代理'} · {series.name}</div><div className="mt-1 text-xs leading-5 text-slate-500">完整序列 {series.firstDate} 至 {series.lastDate} · {series.observations} 个观测 · 累计 {percent(series.totalReturnPercent)} · 年化 {percent(series.annualizedReturnPercent)} · 最大回撤 {percent(series.maxDrawdownPercent)}</div><div className="mt-1 text-xs text-amber-700">{series.limitation}</div></div>)}</div>
        </div> : <Empty description="本地尚无该产品的有效净值序列；可查看其资产桶代理，但不能伪造产品历史。" />}
      </Modal>
    </div>
  )
}

function itemColor(role: string | undefined, index: number) {
  if (role === 'current') return '#1d4ed8'
  if (role === 'target') return '#d97706'
  return COLORS[index % COLORS.length]
}

function ExplainedTitle({ title, explanation }: { title: ReactNode; explanation: ReactNode }) {
  return <Tooltip title={<div className="max-w-[460px] text-xs leading-5">{explanation}</div>} placement="topLeft" trigger={['hover', 'focus']}>
    <span
      className="inline-flex cursor-help items-center gap-1.5 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      tabIndex={0}
      aria-label={`查看“${typeof title === 'string' ? title : '当前图表'}”解释`}
      data-testid="chart-title-help"
    >
      <span>{title}</span>
      <QuestionCircleOutlined className="text-slate-400" aria-hidden="true" />
    </span>
  </Tooltip>
}

function ChartGuide({ children }: { children: any }) {
  return <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600"><span className="font-semibold text-slate-800">怎么看：</span>{children}</div>
}

function ChartLoading({ label, compact = false }: { label: string; compact?: boolean }) {
  return <div className={`flex items-center justify-center gap-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-600 ${compact ? 'h-[250px]' : 'h-[410px]'}`} role="status" aria-live="polite"><Spin size="small" /><span>{label}</span></div>
}
