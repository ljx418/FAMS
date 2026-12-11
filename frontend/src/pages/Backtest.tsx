import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, App as AntApp, Button, Card, Checkbox, Col, Collapse, DatePicker, Form, Input, InputNumber, Row, Segmented, Select, Spin, Tag } from 'antd'
import axios from 'axios'
import { useLocation, useNavigate, type To } from 'react-router-dom'
import dayjs from 'dayjs'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { HistoryOutlined, PlayCircleOutlined, RobotOutlined } from '@ant-design/icons'
import { ExperienceModeToggle, type ExperienceMode } from '../components/common/ExperienceModeToggle'
import { PortfolioBacktestSummaryCard } from '../components/backtest/PortfolioBacktestSummaryCard'
import { GridReplayPanel } from '../components/backtest/GridReplayPanel'
import { StrategyComparisonExplainer } from '../components/backtest/StrategyComparisonExplainer'
import LongHorizonLookthroughPanel from '../components/backtest/LongHorizonLookthroughPanel'
import { readPageCache, writePageCache } from '../utils/pageCache'
import { observeOperation } from '../services/mainlineOperationObserver'
import { navigationTarget, readWorkspaceContext } from '../navigation/strategyContext'
import { DividendLowVolV3Workspace } from '../components/backtest/DividendLowVolV3Workspace'

// G1 read-only research workspace aliases (new in this stage; they are not historical deep links).
const ResearchHistoryWorkspace = lazy(() => import('./ResearchHistoryWorkspace'))

const { RangePicker } = DatePicker

const formatMoney = (value?: number | null) => `¥${(value || 0).toFixed(2)}`
const formatPercent = (value?: number | null) => `${(value || 0) >= 0 ? '+' : ''}${(value || 0).toFixed(2)}%`
const formatSignedMoney = (value?: number | null) => {
  const amount = value || 0
  return `${amount >= 0 ? '+' : '-'}¥${Math.abs(amount).toFixed(2)}`
}
const getOperationId = (data: any) => data?.operation_id || data?.operationId || data?.id


const DEFAULT_PORTFOLIO_BACKTEST_END_DATE = '2026-08-28'
const CLASSIC_PORTFOLIO_STRATEGY_IDS = [
  'all_weather',
  'permanent_portfolio',
  'china_60_40',
  'china_golden_butterfly',
  'dividend_low_vol_60_40',
]
const RECOMMENDED_PORTFOLIO_STRATEGY_IDS = [
  'dividend_low_vol_basket',
  'current_holdings_buy_and_hold',
  'local_real_data_sample_60_40',
]
const DEFAULT_PORTFOLIO_STRATEGY_IDS = [
  ...CLASSIC_PORTFOLIO_STRATEGY_IDS,
  'current_holdings_buy_and_hold',
]

const askChatBox = (messageText: string) => {
  window.dispatchEvent(new CustomEvent('fams-chat:ask', {
    detail: { message: messageText },
  }))
}

type AdviceSummaryOption = {
  adviceId: string
  generatedAt: string
  summaryText: string
  riskLevel: string
  status: string
  scope: string
  accountIds: string[]
  accountLabels: string[]
  actionCount: number
  executableActionCount: number
  backtestEligible: boolean
}

type PointInTimeSourceOption = {
  sourceId: string
  assetId: string
  symbol: string
  name: string
  strategyVersionId: string
  strategyName: string
  strategySchemaVersion: string
  strategyCreatedAt: string
  planCreatedAt: string
  observedFrom: string | null
  observedThrough: string | null
  supported: boolean
  blockers: string[]
}

type ScenarioComparisonResult = {
  status: 'available' | 'insufficient'
  replayMode: string
  source: { type: string; id: string; snapshotRef?: string; strategyVersionId?: string | null }
  strategy?: { id: string; schemaVersion: string; auditHash: string; configHash: string; createdAt: string; historicalPolicyApplication: boolean }
  inputSnapshot: { snapshotHash: string; startDate: string; endDate: string; observedThrough?: string | null; generatedAt?: string }
  executionAssumptions?: { firstAdviceExecutionDate?: string | null; commissionRate: number; slippageRate: number }
  dataHealth: { status: string; providers: string[]; observedThrough?: string; actualTransactionReconciliation: string; transactionCount?: number }
  scenarios: Array<{
    id: 'follow_advice' | 'hold_without_action' | 'actual_transactions'
    label: string
    curve: Array<{ date: string; equity: number; cumulativeReturnPercent: number; drawdownPercent: number }>
    metrics: { totalReturnPercent: number | null; maxDrawdownPercent: number | null; startValue: number | null; endValue: number | null }
    executedEvents: unknown[]
  }>
  timeSensitivity?: Array<{ startDate: string; offsetTradingDays: number; holdTerminalReturnPercent: number | null }>
  adviceOutcome?: { totalActionCount: number; closedActionCount: number; openActionCountExcludedFromWinRate: number; note: string }
  evidenceRefs: string[]
  blockedReasons: string[]
  warnings?: string[]
  dailyDecisions?: Array<{ decisionDate: string; visibleThrough: string; executedOrderRefs: string[] }>
  permissionState: { formalTradingUnlocked: false; autoTradeUnlocked: false; canCreateOrder: false; orderCreateAllowed: false }
}

const PortfolioCurveChart: React.FC<{ strategies: any[] }> = ({ strategies }) => {
  const completed = strategies.filter((strategy) => Array.isArray(strategy.equityCurve) && strategy.equityCurve.length > 1)
  if (completed.length === 0) {
    return <div className="h-56 flex items-center justify-center text-gray-500">暂无可绘制曲线</div>
  }
  const benchmarkIds = Array.from(new Set(completed.flatMap((strategy) => (
    Object.keys(strategy.equityCurve?.[0]?.benchmark || {})
  )))).slice(0, 2)
  const dates = Array.from(new Set(completed.flatMap((strategy) => strategy.equityCurve.map((point: any) => point.date)))).sort()
  const byDate = (strategy: any, selector: (point: any) => number | null) => {
    const map = new Map((strategy.equityCurve || []).map((point: any) => [point.date, selector(point)]))
    return dates.map((date) => map.get(date) ?? null)
  }
  const benchmarkByDate = (benchmarkId: string) => {
    const map = new Map<string, number>()
    for (const strategy of completed) {
      for (const point of strategy.equityCurve || []) {
        const value = point.benchmark?.[benchmarkId]?.cumulativeReturnPercent
        if (typeof value === 'number' && !map.has(point.date)) map.set(point.date, value)
      }
    }
    return dates.map((date) => map.get(date) ?? null)
  }
  const option: EChartsOption = {
    backgroundColor: 'transparent',
    color: ['#38bdf8', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#94a3b8', '#f97316'],
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#ffffff',
      borderColor: '#cbd5e1',
      textStyle: { color: '#0f172a' },
      valueFormatter: (value) => `${Number(value).toFixed(2)}%`,
    },
    legend: {
      type: 'scroll',
      top: 0,
      textStyle: { color: '#475569' },
    },
    grid: [
      { left: 48, right: 24, top: 48, height: 210 },
      { left: 48, right: 24, top: 304, height: 78 },
    ],
    xAxis: [
      { type: 'category', data: dates, boundaryGap: false, axisLabel: { color: '#475569' }, axisLine: { lineStyle: { color: '#cbd5e1' } } },
      { type: 'category', data: dates, boundaryGap: false, gridIndex: 1, axisLabel: { color: '#475569' }, axisLine: { lineStyle: { color: '#cbd5e1' } } },
    ],
    yAxis: [
      { type: 'value', name: '累计收益', axisLabel: { color: '#475569', formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
      { type: 'value', name: '回撤', gridIndex: 1, axisLabel: { color: '#475569', formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
    ],
    series: [
      ...completed.map((strategy) => ({
        name: strategy.definition?.displayName || strategy.definition?.strategyId,
        type: 'line' as const,
        smooth: true,
        showSymbol: false,
        data: byDate(strategy, (point) => Number(point.cumulativeReturnPercent ?? ((point.netValue - 1) * 100))),
      })),
      ...benchmarkIds.map((benchmarkId) => ({
        name: `基准 ${benchmarkId}`,
        type: 'line' as const,
        smooth: true,
        showSymbol: false,
        lineStyle: { type: 'dashed' as const, width: 1.5 },
        data: benchmarkByDate(benchmarkId),
      })),
      ...completed.slice(0, 5).map((strategy) => ({
        name: `${strategy.definition?.displayName || strategy.definition?.strategyId} 回撤`,
        type: 'line' as const,
        xAxisIndex: 1,
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        areaStyle: { opacity: 0.08 },
        data: byDate(strategy, (point) => Number(point.drawdownPercent ?? 0)),
      })),
    ],
  }

  return (
    <div role="img" aria-label="组合策略累计收益、基准和回撤曲线">
      <ReactECharts option={option} style={{ height: 430, width: '100%' }} notMerge lazyUpdate />
    </div>
  )
}

const ScenarioComparisonChart: React.FC<{ result: ScenarioComparisonResult }> = ({ result }) => {
  const dates = result.scenarios[0]?.curve.map((point) => point.date) || []
  if (dates.length === 0) return <div className="flex h-64 items-center justify-center text-slate-500">当前没有可绘制的共同交易日</div>
  const colors: Record<string, string> = {
    follow_advice: '#2563eb',
    hold_without_action: '#64748b',
    actual_transactions: '#0f9f6e',
  }
  const option: EChartsOption = {
    animation: false,
    color: result.scenarios.map((scenario) => colors[scenario.id]),
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { top: 0, data: result.scenarios.map((scenario) => scenario.label), textStyle: { color: '#334155' } },
    grid: [
      { left: 52, right: 42, top: 52, height: 190 },
      { left: 52, right: 42, top: 286, height: 90 },
    ],
    xAxis: [
      { type: 'category', boundaryGap: false, data: dates, axisLabel: { color: '#64748b' } },
      { type: 'category', boundaryGap: false, data: dates, gridIndex: 1, axisLabel: { color: '#64748b' } },
    ],
    yAxis: [
      { type: 'value', name: '累计收益', axisLabel: { formatter: '{value}%', color: '#64748b' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
      { type: 'value', name: '回撤', gridIndex: 1, axisLabel: { formatter: '{value}%', color: '#64748b' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
    ],
    series: [
      ...result.scenarios.map((scenario) => ({
        name: scenario.label,
        type: 'line' as const,
        showSymbol: false,
        smooth: true,
        lineStyle: { width: scenario.id === 'actual_transactions' ? 3 : 2 },
        data: scenario.curve.map((point) => point.cumulativeReturnPercent),
      })),
      ...result.scenarios.map((scenario) => ({
        name: `${scenario.label}回撤`,
        type: 'line' as const,
        xAxisIndex: 1,
        yAxisIndex: 1,
        showSymbol: false,
        areaStyle: { opacity: 0.08 },
        data: scenario.curve.map((point) => point.drawdownPercent),
      })),
    ],
  }
  return <ReactECharts option={option} style={{ height: 410, width: '100%' }} notMerge lazyUpdate />
}

const FIXED_RULE_COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#f97316', '#94a3b8']

const FixedRulePrimaryChart: React.FC<{
  study: any
  visibleStrategyIds: string[]
  view: 'asset' | 'return' | 'weight'
  focusedStrategyId: string
  showSlider: boolean
}> = ({ study, visibleStrategyIds, view, focusedStrategyId, showSlider }) => {
  const strategies = (study?.strategies || []).filter((strategy: any) => visibleStrategyIds.includes(strategy.strategyId))
  const focused = strategies.find((strategy: any) => strategy.strategyId === focusedStrategyId) || strategies[0]
  if (strategies.length === 0) return <div className="flex h-72 items-center justify-center text-gray-500">请选择至少一个组合</div>

  const option: EChartsOption = view === 'weight' ? {
    backgroundColor: 'transparent',
    animation: false,
    color: FIXED_RULE_COLORS,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { type: 'scroll', top: 0, textStyle: { color: '#94a3b8' } },
    grid: { left: 56, right: 24, top: 52, bottom: 66 },
    dataZoom: showSlider ? [{ type: 'inside' }, { type: 'slider', bottom: 12, height: 22 }] : [{ type: 'inside' }],
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: (focused?.primaryRun?.positionCurve || []).map((point: any) => point.date),
      axisLabel: { color: '#94a3b8' },
    },
    yAxis: { type: 'value', min: 0, max: 100, name: '实际权重', axisLabel: { formatter: '{value}%', color: '#94a3b8' } },
    series: [
      ...((focused?.components || []).filter((component: any) => component.assetClass !== 'cash').map((component: any) => ({
        name: `${component.symbol} ${component.name}`,
        type: 'line' as const,
        stack: 'weights',
        showSymbol: false,
        areaStyle: { opacity: 0.52 },
        data: (focused?.primaryRun?.positionCurve || []).map((point: any) => (
          point.components?.find((item: any) => item.symbol === component.symbol)?.weightPercent ?? 0
        )),
      }))),
      {
        name: '现金',
        type: 'line' as const,
        stack: 'weights',
        showSymbol: false,
        areaStyle: { opacity: 0.52 },
        data: (focused?.primaryRun?.positionCurve || []).map((point: any) => point.cashWeightPercent ?? 0),
      },
    ],
  } : {
    backgroundColor: 'transparent',
    animation: false,
    color: FIXED_RULE_COLORS,
    tooltip: {
      trigger: 'axis',
      valueFormatter: (value) => view === 'asset' ? formatMoney(Number(value)) : `${Number(value).toFixed(2)}%`,
    },
    legend: { type: 'scroll', top: 0, textStyle: { color: '#94a3b8' }, selectedMode: false },
    grid: { left: 70, right: 24, top: 52, bottom: 66 },
    dataZoom: showSlider ? [{ type: 'inside' }, { type: 'slider', bottom: 12, height: 22 }] : [{ type: 'inside' }],
    xAxis: { type: 'time', axisLabel: { color: '#94a3b8' } },
    yAxis: {
      type: 'value',
      name: view === 'asset' ? '总资产（元）' : '累计盈亏',
      axisLabel: { color: '#94a3b8', formatter: view === 'asset' ? '¥{value}' : '{value}%' },
      splitLine: { lineStyle: { color: '#1e293b' } },
    },
    series: strategies.map((strategy: any) => ({
      name: strategy.displayName,
      type: 'line' as const,
      smooth: false,
      showSymbol: false,
      data: (strategy.primaryRun?.equityCurve || []).map((point: any) => [
        point.date,
        view === 'asset' ? point.portfolioValue : point.cumulativeReturnPercent,
      ]),
    })),
  }

  return <ReactECharts option={option} style={{ height: 460, width: '100%' }} notMerge lazyUpdate />
}

const FixedRuleSensitivityChart: React.FC<{
  study: any
  visibleStrategyIds: string[]
  mode: 'strategy' | 'aggregate'
  metric: 'peak' | 'annualized' | 'drawdown'
  onSelectStartDate?: (startDate: string) => void
  showSlider: boolean
}> = ({ study, visibleStrategyIds, mode, metric, onSelectStartDate, showSlider }) => {
  const strategies = (study?.strategies || []).filter((strategy: any) => visibleStrategyIds.includes(strategy.strategyId))
  const starts = Array.from(new Set(strategies.flatMap((strategy: any) => (
    (strategy.sensitivity || []).map((point: any) => point.startDate)
  )))).sort() as string[]
  const aggregate = starts.flatMap((startDate) => {
    const points = strategies.flatMap((strategy: any) => {
      const point = (strategy.sensitivity || []).find((item: any) => item.startDate === startDate)
      return point ? [{ strategyId: strategy.strategyId, point }] : []
    })
    if (points.length === 0) return []
    return [{
      startDate,
      maximumTerminalReturnPercent: Math.max(...points.map(({ point }: any) => point.totalReturnPercent)),
      averageTerminalReturnPercent: points.reduce((sum: number, { point }: any) => sum + point.totalReturnPercent, 0) / points.length,
      worstMaxDrawdownPercent: Math.min(...points.map(({ point }: any) => point.maxDrawdownPercent)),
    }]
  })
  const metricConfig = {
    peak: { key: 'peakReturnPercent', label: '区间最高浮盈' },
    annualized: { key: 'annualizedReturnPercent', label: '年化收益' },
    drawdown: { key: 'maxDrawdownPercent', label: '最大回撤' },
  }[metric]
  const series = mode === 'strategy'
    ? strategies.map((strategy: any) => ({
      name: strategy.displayName,
      type: 'line' as const,
      showSymbol: false,
      connectNulls: false,
      data: (strategy.sensitivity || []).map((point: any) => [point.startDate, point[metricConfig.key]]),
    }))
    : [
      { name: '最高期末收益', key: 'maximumTerminalReturnPercent', color: '#34d399' },
      { name: '平均期末收益', key: 'averageTerminalReturnPercent', color: '#38bdf8' },
      { name: '最差最大回撤', key: 'worstMaxDrawdownPercent', color: '#fb7185' },
    ].map((item) => ({
      name: item.name,
      type: 'line' as const,
      showSymbol: false,
      itemStyle: { color: item.color },
      lineStyle: { color: item.color },
      data: aggregate.map((point: any) => [point.startDate, Number(point[item.key].toFixed(4))]),
    }))
  const option: EChartsOption = {
    backgroundColor: 'transparent',
    animation: false,
    color: FIXED_RULE_COLORS,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { type: 'scroll', top: 0, textStyle: { color: '#94a3b8' }, selectedMode: false },
    grid: { left: 58, right: 24, top: 52, bottom: 66 },
    dataZoom: showSlider ? [{ type: 'inside' }, { type: 'slider', bottom: 12, height: 22 }] : [{ type: 'inside' }],
    xAxis: { type: 'time', axisLabel: { color: '#94a3b8' } },
    yAxis: {
      type: 'value',
      name: mode === 'strategy' ? metricConfig.label : '横截面收益 / 回撤',
      axisLabel: { color: '#94a3b8', formatter: '{value}%' },
      splitLine: { lineStyle: { color: '#1e293b' } },
    },
    series,
  }
  return (
    <ReactECharts
      option={option}
      style={{ height: 430, width: '100%' }}
      notMerge
      lazyUpdate
      onEvents={onSelectStartDate ? {
        click: (params: any) => {
          const startDate = Array.isArray(params?.value) ? String(params.value[0] || '') : ''
          if (startDate) onSelectStartDate(startDate.slice(0, 10))
        },
      } : undefined}
    />
  )
}

const FixedRuleStudyPanel: React.FC<{
  study: any
  userId: string
  onStartDateSelected: (startDate: string) => void
  experienceMode: ExperienceMode
  readOnly: boolean
}> = ({ study, userId, onStartDateSelected, experienceMode, readOnly }) => {
  const { message } = AntApp.useApp()
  const [visibleStrategyIds, setVisibleStrategyIds] = useState<string[]>([])
  const [focusedStrategyId, setFocusedStrategyId] = useState('')
  const [primaryView, setPrimaryView] = useState<'asset' | 'return' | 'weight'>('asset')
  const [sensitivityMode, setSensitivityMode] = useState<'strategy' | 'aggregate'>('strategy')
  const [sensitivityMetric, setSensitivityMetric] = useState<'peak' | 'annualized' | 'drawdown'>('peak')
  const [detailStudy, setDetailStudy] = useState<any | null>(null)
  const [detailStartDate, setDetailStartDate] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const detailCache = useRef(new Map<string, any>())

  useEffect(() => {
    const ids = (study?.strategies || []).map((strategy: any) => strategy.strategyId)
    setVisibleStrategyIds(ids)
    setFocusedStrategyId(ids[0] || '')
    setDetailStudy(null)
    setDetailStartDate(study?.actualPeriod?.startDate || '')
    detailCache.current.clear()
  }, [study?.generatedAt])

  if (!study) return null
  const activeStudy = readOnly ? study : detailStudy || study
  const strategies = study.strategies || []
  const sensitivityDates = (strategies[0]?.sensitivity || []).map((point: any) => point.startDate)
  const sensitivityShortcuts = Array.from(new Set([
    sensitivityDates[0],
    sensitivityDates[Math.floor(sensitivityDates.length / 2)],
    sensitivityDates[Math.max(0, sensitivityDates.length - 5)],
  ].filter(Boolean))) as string[]
  const loadDetail = async (startDate: string) => {
    if (readOnly) return
    onStartDateSelected(startDate)
    if (startDate === study.actualPeriod?.startDate) {
      setDetailStudy(null)
      setDetailStartDate(startDate)
      return
    }
    const cached = detailCache.current.get(startDate)
    if (cached) {
      setDetailStudy(cached)
      setDetailStartDate(startDate)
      return
    }
    setDetailLoading(true)
    try {
      const assumptions = study.executionAssumptions || {}
      const response = await axios.post('/api/v1/portfolio-backtest/fixed-rule-detail', {
        userId,
        portfolioStrategyIds: strategies.map((strategy: any) => strategy.strategyId),
        startDate,
        endDate: study.actualPeriod?.endDate,
        initialCapital: study.initialCapital,
        rebalanceFrequency: 'quarterly',
        dividendMode: 'reinvest',
        feeRate: assumptions.feeRate ?? 0.0003,
        slippageRate: assumptions.slippageRate ?? 0.0005,
        benchmarkIds: ['cash_cny'],
        ruleMode: 'registry_fixed',
        startDateSensitivity: { enabled: false, sampling: 'weekly_first_trading_day', minimumTradingDaysForAnnualization: 20 },
        scenarioAnalysis: {
          enabled: false,
          policyIds: ['quarterly'],
          executionPrice: 'next_open',
          lotSize: assumptions.lotSize ?? 100,
          minCommissionCny: assumptions.minCommissionCny ?? 5,
          cashAnnualRate: assumptions.cashAnnualRate ?? 0.01,
          driftThresholdPercentagePoints: 3,
          validationMonths: 12,
        },
      })
      const detail = response.data?.fixedRuleStudy
      if (!detail) throw new Error('fixed_rule_detail_missing')
      detailCache.current.set(startDate, detail)
      setDetailStudy(detail)
      setDetailStartDate(startDate)
      message.success(`图一已切换到 ${startDate} 起投`)
    } catch (error) {
      console.error('Failed to load fixed rule detail:', error)
      message.error('起投日明细加载失败')
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <div className="space-y-4" data-testid="fixed-rule-study">
      <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-lg font-semibold text-white">固定规则投资组合回测</div>
          <Tag color={study.dataTruthAudit?.status === 'passed' ? '#34d399' : '#ef4444'}>数据真实性 {study.dataTruthAudit?.status}</Tag>
          <Tag color="#38bdf8">初始资金 {formatMoney(study.initialCapital)}</Tag>
          <Tag color="#34d399">规则预先冻结</Tag>
          <Tag color="#34d399">无历史择优</Tag>
        </div>
        <div className="mt-2 text-sm text-slate-200">{study.methodology?.summary}</div>
        <div className="mt-2 text-xs text-slate-400">
          实际共同交易日 {study.actualPeriod?.startDate || '--'} 至 {study.actualPeriod?.endDate || '--'}，共 {study.actualPeriod?.tradingDays || 0} 日{readOnly ? '。' : '；切换起投日时按需计算，不在首次运行中批量生成。'}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-medium text-white">图形选择</div>
            <div className="mt-1 text-xs text-gray-400">控制当前结果曲线；历史结果包含敏感性数据时会同步控制第二张图。</div>
          </div>
          <Checkbox.Group
            value={visibleStrategyIds}
            onChange={(values) => {
              const ids = values.map(String)
              setVisibleStrategyIds(ids)
              if (!ids.includes(focusedStrategyId)) setFocusedStrategyId(ids[0] || '')
            }}
            options={strategies.map((strategy: any) => ({ label: strategy.displayName, value: strategy.strategyId }))}
          />
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-white">历史固定规则起投日曲线</div>
            <div className="mt-1 text-xs text-gray-400">
              {readOnly ? '已保存明细的' : '旧研究契约；不会响应上方25年穿透研究的入场时间进度条。当前'}起点 {readOnly ? study.actualPeriod?.startDate : detailStartDate || activeStudy.actualPeriod?.startDate}，终点 {activeStudy.actualPeriod?.endDate}。
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(['asset', 'return', 'weight'] as const).map((view) => (
              <Button key={view} size="small" type={primaryView === view ? 'primary' : 'default'} onClick={() => setPrimaryView(view)}>
                {view === 'asset' ? '总资产' : view === 'return' ? '累计盈亏' : '实际权重'}
              </Button>
            ))}
            {!readOnly && detailStudy && <Button size="small" onClick={() => void loadDetail(study.actualPeriod?.startDate)}>恢复主起点</Button>}
          </div>
        </div>
        {primaryView === 'weight' && (
          <div className="mb-2 flex flex-wrap gap-1">
            {(activeStudy.strategies || []).filter((strategy: any) => visibleStrategyIds.includes(strategy.strategyId)).map((strategy: any) => (
              <Button key={strategy.strategyId} size="small" type={focusedStrategyId === strategy.strategyId ? 'primary' : 'text'} onClick={() => setFocusedStrategyId(strategy.strategyId)}>{strategy.displayName}</Button>
            ))}
          </div>
        )}
        <div className={detailLoading ? 'pointer-events-none opacity-50' : ''}>
          <FixedRulePrimaryChart study={activeStudy} visibleStrategyIds={visibleStrategyIds} view={primaryView} focusedStrategyId={focusedStrategyId} showSlider={experienceMode === 'expert'} />
        </div>
      </div>

      {sensitivityDates.length > 0 && <div className="rounded-xl border border-white/10 bg-[#0f172a99] p-4" data-testid="fixed-rule-sensitivity">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-white">图二：每周起投到现在的敏感性曲线</div>
            <div className="mt-1 text-xs text-gray-400">{readOnly ? '敏感性曲线可查看，未保存的其他起点明细不可用。' : '点击曲线点可把该起投日带入图一；不足20个交易日不展示年化收益。'}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="small" type={sensitivityMode === 'strategy' ? 'primary' : 'default'} onClick={() => setSensitivityMode('strategy')}>逐策略</Button>
            <Button size="small" type={sensitivityMode === 'aggregate' ? 'primary' : 'default'} onClick={() => setSensitivityMode('aggregate')}>横截面汇总</Button>
            {sensitivityMode === 'strategy' && (['peak', 'annualized', 'drawdown'] as const).map((metric) => (
              <Button key={metric} size="small" type={sensitivityMetric === metric ? 'primary' : 'text'} onClick={() => setSensitivityMetric(metric)}>
                {metric === 'peak' ? '最高浮盈' : metric === 'annualized' ? '年化收益' : '最大回撤'}
              </Button>
            ))}
          </div>
        </div>
        <FixedRuleSensitivityChart study={study} visibleStrategyIds={visibleStrategyIds} mode={sensitivityMode} metric={sensitivityMetric} onSelectStartDate={readOnly ? undefined : (date) => void loadDetail(date)} showSlider={experienceMode === 'expert'} />
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-400" data-testid="sensitivity-start-shortcuts">
          <span>无障碍起点选择：</span>
          {sensitivityShortcuts.map((date) => (
            <Button key={date} size="small" disabled={readOnly} loading={detailLoading && detailStartDate === date} onClick={readOnly ? undefined : () => void loadDetail(date)}>起点 {date}</Button>
          ))}
        </div>
      </div>}

      <div className="grid gap-3 lg:grid-cols-5">
        {(activeStudy.strategies || []).filter((strategy: any) => visibleStrategyIds.includes(strategy.strategyId)).map((strategy: any) => (
          <div key={strategy.strategyId} className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
            <div className="font-medium text-white">{strategy.displayName}</div>
            <div className="mt-1 text-xs text-emerald-300">固定：{strategy.appliedPolicy?.frequency} / {strategy.appliedPolicy?.scenarioId}</div>
            <div className="mt-3 text-gray-300">期末 {formatMoney(strategy.primaryRun?.metrics?.endingValue)}</div>
            <div className={strategy.primaryRun?.metrics?.totalReturnPercent >= 0 ? 'text-red-300' : 'text-emerald-300'}>{formatPercent(strategy.primaryRun?.metrics?.totalReturnPercent)}</div>
            <div className="mt-1 text-xs text-gray-400">最大回撤 {formatPercent(strategy.primaryRun?.metrics?.maxDrawdownPercent)} · 成本 {formatMoney(strategy.primaryRun?.metrics?.totalCostCny)}</div>
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-sky-300">交易记录（{strategy.primaryRun?.trades?.length || 0}）</summary>
              <div className="mt-2 max-h-64 overflow-auto">
                {(strategy.primaryRun?.trades || []).map((trade: any, index: number) => (
                  <div key={`${trade.executionDate}-${trade.symbol}-${index}`} className="border-b border-white/5 py-2 text-xs text-gray-300">
                    <div>{trade.executionDate} · {trade.side} {trade.symbol} · {trade.quantity}份</div>
                    <div className="text-gray-500">{formatMoney(trade.grossAmount)} · 费用 {formatMoney(trade.totalCost)}</div>
                  </div>
                ))}
              </div>
            </details>
          </div>
        ))}
      </div>
    </div>
  )
}

const ClassicPortfolioStudyPanel: React.FC<{ study: any }> = ({ study }) => {
  if (!study) return null
  const preferredCurves = (study.strategies || []).map((strategy: any) => {
    const scenario = (strategy.scenarios || []).find((item: any) => item.scenarioId === strategy.preferredScenarioId)
    return scenario ? {
      definition: { strategyId: strategy.strategyId, displayName: `${strategy.displayName} · ${scenario.scenarioLabel}` },
      equityCurve: scenario.equityCurve,
    } : null
  }).filter(Boolean)

  return (
    <div className="space-y-4" data-testid="classic-portfolio-study">
      <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-lg font-semibold text-white">中国版经典组合 · 三年真实数据研究</div>
          <Tag color={study.dataTruthAudit?.status === 'passed' ? '#34d399' : '#ef4444'}>
            数据真实性 {study.dataTruthAudit?.status || 'unknown'}
          </Tag>
          <Tag color="#38bdf8">10万元</Tag>
          <Tag color="#38bdf8">6种调仓机制</Tag>
          <Tag color="#fbbf24">置信度 {study.conclusion?.confidence || 'insufficient'}</Tag>
        </div>
        <div className="mt-3 text-sm leading-6 text-slate-200">{study.conclusion?.summary}</div>
        <div className="mt-2 text-xs text-slate-400">
          请求区间 {study.requestedPeriod?.startDate} 至 {study.requestedPeriod?.endDate}；实际共同交易日 {study.actualPeriod?.startDate || '--'} 至 {study.actualPeriod?.endDate || '--'}，共 {study.actualPeriod?.tradingDays || 0} 日。
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
          <div className="font-medium text-white">执行口径</div>
          <div className="mt-2 space-y-1 text-gray-300">
            <div>信号：前一交易日收盘后</div>
            <div>成交：下一交易日开盘</div>
            <div>整数手：{study.executionAssumptions?.lotSize}份</div>
            <div>最低佣金：{formatMoney(study.executionAssumptions?.minCommissionCny)}</div>
            <div>现金：固定年化 {formatPercent((study.executionAssumptions?.cashAnnualRate || 0) * 100)}</div>
          </div>
        </div>
        <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm lg:col-span-3">
          <div className="mb-2 font-medium text-white">数据真实性逐标的检查</div>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
            {(study.dataTruthAudit?.items || []).map((item: any) => (
              <div key={item.symbol} className="rounded border border-white/10 bg-black/20 p-2">
                <div className="flex justify-between gap-2 text-white"><span>{item.name}</span><span>{item.symbol}</span></div>
                <div className="mt-1 text-xs text-gray-400">{item.firstDate || '--'} ~ {item.lastDate || '--'}</div>
                <div className="mt-1 flex justify-between text-xs"><span className="text-gray-400">{item.bars}日</span><span className={item.status === 'passed' ? 'text-emerald-300' : 'text-red-300'}>{item.coveragePercent}% · {item.status}</span></div>
                <div className="mt-1 text-[11px] text-gray-500">腾讯未复权核验 {item.crossCheckedBars || 0}日 · 官方分红 {item.distributionEvents || 0}次 · {item.crossCheckStatus}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <PortfolioCurveChart strategies={preferredCurves as any[]} />

      <div className="space-y-4">
        {(study.strategies || []).map((strategy: any) => {
          const preferred = (strategy.scenarios || []).find((item: any) => item.scenarioId === strategy.preferredScenarioId)
          const trades = preferred?.trades || []
          return (
            <div key={strategy.strategyId} className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-base font-semibold text-white">{strategy.displayName}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(strategy.components || []).map((component: any) => (
                      <Tag key={`${strategy.strategyId}-${component.symbol || component.name}`} color={component.assetClass === 'cash' ? '#64748b' : '#38bdf8'}>
                        {component.symbol || '现金'} {component.name} {component.targetWeightPercent}%
                      </Tag>
                    ))}
                  </div>
                </div>
                <div className="text-right text-sm">
                  <Tag color="#34d399">优选：{preferred?.scenarioLabel || '无结论'}</Tag>
                  <div className="mt-2 text-gray-300">下次决策：{strategy.nextDecision?.decisionDate || '无固定日期'}</div>
                  <div className="text-xs text-gray-500">执行：{strategy.nextDecision?.executionDate || '--'} · {strategy.nextDecision?.rule}</div>
                </div>
              </div>
              <div className="mt-3 text-xs leading-5 text-gray-400">{strategy.preferenceReason}</div>

              <div className="mt-3 overflow-x-auto">
                <table className="min-w-[920px] w-full text-left text-xs">
                  <thead className="text-gray-400"><tr className="border-b border-white/10">
                    <th className="px-2 py-2">调仓方案</th><th>三年收益</th><th>年化</th><th>最大回撤</th><th>Sharpe</th><th>后12月收益</th><th>后12月回撤</th><th>换手率</th><th>成本</th><th>动作数</th>
                  </tr></thead>
                  <tbody>
                    {(strategy.scenarios || []).map((scenario: any) => (
                      <tr key={scenario.scenarioId} className={`border-b border-white/5 ${scenario.scenarioId === strategy.preferredScenarioId ? 'bg-emerald-500/10 text-emerald-100' : 'text-gray-300'}`}>
                        <td className="px-2 py-2 font-medium">{scenario.scenarioLabel}</td>
                        <td>{formatPercent(scenario.metrics?.totalReturnPercent)}</td>
                        <td>{formatPercent(scenario.metrics?.annualizedReturnPercent)}</td>
                        <td>{formatPercent(scenario.metrics?.maxDrawdownPercent)}</td>
                        <td>{scenario.metrics?.sharpe?.toFixed(2) ?? '--'}</td>
                        <td>{formatPercent(scenario.validationMetrics?.totalReturnPercent)}</td>
                        <td>{formatPercent(scenario.validationMetrics?.maxDrawdownPercent)}</td>
                        <td>{formatPercent(scenario.metrics?.turnoverRatePercent)}</td>
                        <td>{formatMoney(scenario.metrics?.totalCostCny)}</td>
                        <td>{scenario.metrics?.tradeCount || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <details className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3">
                <summary className="cursor-pointer text-sm font-medium text-white">查看优选频率的完整模拟买卖流水（{trades.length}条）</summary>
                <div className="mt-3 max-h-80 overflow-auto">
                  <table className="min-w-[1050px] w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#111827] text-gray-400"><tr><th>决策日</th><th>执行日</th><th>代码</th><th>方向</th><th>数量</th><th>开盘价</th><th>模拟价</th><th>金额</th><th>费用</th><th>执行后权重</th><th>剩余现金</th></tr></thead>
                    <tbody>
                      {trades.map((trade: any, index: number) => (
                        <tr key={`${trade.executionDate}-${trade.symbol}-${index}`} className="border-b border-white/5 text-gray-300">
                          <td className="py-2">{trade.decisionDate}</td><td>{trade.executionDate}</td><td>{trade.symbol}</td>
                          <td className={trade.side === 'BUY' ? 'text-red-300' : 'text-emerald-300'}>{trade.side === 'BUY' ? '买入' : '卖出'}</td>
                          <td>{trade.quantity}（{trade.lots}手）</td><td>{trade.rawOpenPrice}</td><td>{trade.simulatedPrice}</td>
                          <td>{formatMoney(trade.grossAmount)}</td><td>{formatMoney(trade.totalCost)}</td><td>{trade.postTradeWeightPercent}%</td><td>{formatMoney(trade.cashAfter)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const SAVED_PORTFOLIO_RUN_DEADLINE_MS = 15_000
const SAVED_PORTFOLIO_RUN_MESSAGES = {
  loading: '正在读取已保存的回测',
  restored: '已恢复保存的回测',
  invalid_id: '运行记录 ID 无效',
  not_found: '该运行记录不存在或不在当前用户范围内',
  scope_mismatch: '该运行记录不在当前用户或账户范围内',
  identity_mismatch: '返回的运行记录 ID 与请求不一致',
  failed: '历史回测运行失败',
  run_cancelled: '历史回测运行已中止',
  blocked: '历史回测运行已被阻断',
  incomplete: '历史回测运行未成功完成',
  summary_only: '该运行只保留摘要，缺少可恢复的完整结果',
  timeout: '读取已保存的回测超时（15 秒）',
  wait_cancelled: '已取消本次读取，历史运行状态保持原样',
  read_error: '读取已保存的回测失败',
} as const

type SavedPortfolioRunStatus = keyof typeof SAVED_PORTFOLIO_RUN_MESSAGES

type SavedPortfolioRunMetadata = {
  requestedAt?: string
  completedAt?: string
  reason?: string
}

const SAVED_PORTFOLIO_RUN_PARAMS = new Set(['mode', 'runId', 'userId', 'accountId', 'currency', 'view'])

function savedPortfolioRunScopeError(params: URLSearchParams): string | null {
  if (params.get('mode') !== 'portfolio' || params.getAll('mode').length !== 1) {
    return '指定保存记录时必须提供唯一的 mode=portfolio。'
  }
  let error: string | null = null
  params.forEach((value, name) => {
    if (error) return
    if (!SAVED_PORTFOLIO_RUN_PARAMS.has(name)) error = `保存记录不支持参数 ${name}。`
    else if (params.getAll(name).length !== 1) error = `参数 ${name} 只能指定一次。`
    else if (name === 'userId' && !value.trim()) error = '用户范围不能为空。'
    else if (name === 'accountId' && value !== 'default') error = '保存记录仅支持默认账户。'
    else if (name === 'currency' && value !== 'CNY') error = '保存记录仅支持 CNY。'
  })
  return error
}

function savedRunTime(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || !dayjs(value).isValid()) return undefined
  return dayjs(value).format('YYYY-MM-DD HH:mm:ss Z')
}

const LegacyBacktest: React.FC = () => {
  const { message } = AntApp.useApp()
  const location = useLocation()
  const rawNavigate = useNavigate()
  const navigate = (target: To) => typeof target === 'string'
    ? rawNavigate(navigationTarget(target, readWorkspaceContext(location.search)))
    : rawNavigate(target)
  const query = new URLSearchParams(location.search)
  const requestedWorkspaceMode = query.get('mode')
  const explicitContext = readWorkspaceContext(location.search)
  const explicitRecord = query.get('runId')
  const savedRunId = requestedWorkspaceMode === 'portfolio' ? explicitRecord : null
  const isSavedRun = savedRunId !== null
  const hasExplicitRange = Boolean(explicitContext.start || explicitContext.end || explicitContext.version) || explicitRecord !== null
  const cacheScope = JSON.stringify([explicitContext.accountId, explicitContext.strategyKey,
    explicitContext.version, explicitContext.start, explicitContext.end, explicitRecord])
  const workspaceMode: 'review' | 'portfolio' | 'history' = requestedWorkspaceMode === 'portfolio' || requestedWorkspaceMode === 'history'
    ? requestedWorkspaceMode
    : 'review'
  const [form] = Form.useForm()
  const selectedAdviceId = Form.useWatch('adviceId', form)
  const scenarioSourceType = Form.useWatch('scenarioSourceType', form) || 'advice'
  const scenarioReplayMode = Form.useWatch('replayMode', form) || 'saved_advice_replay'
  const [submitting, setSubmitting] = useState(false)
  const [adviceSummariesLoading, setAdviceSummariesLoading] = useState(false)
  const [adviceSummaries, setAdviceSummaries] = useState<AdviceSummaryOption[]>([])
  const [pointInTimeSourcesLoading, setPointInTimeSourcesLoading] = useState(false)
  const [pointInTimeSources, setPointInTimeSources] = useState<PointInTimeSourceOption[]>([])
  const [loadingResult, setLoadingResult] = useState(false)
  const [loadingAdviceDetail, setLoadingAdviceDetail] = useState(false)
  const [loadingExecutionReview, setLoadingExecutionReview] = useState(false)
  const [backtestOperation, setBacktestOperation] = useState<null | {
    id: string
    /** The real status of the operation. Every terminal state stops the observation. */
    status: string
    progressPct?: number
    progressMessage?: string
    result?: {
      backtestId?: string
      strategyId?: string
      adviceId?: string
      status?: string
      symbols?: string[]
      startDate?: string
      endDate?: string
      initialCapital?: number
    }
    error?: { message?: string }
  }>(null)
  const [latestRun, setLatestRun] = useState<null | {
    backtestId: string
    strategyId: string
    adviceId: string
    status: string
    symbols: string[]
    startDate: string
    endDate: string
    initialCapital: number
  }>(null)
  const [backtestResult, setBacktestResult] = useState<null | {
    id: string
    status: string
    progress?: number
    initialCapital: number
    finalCapital?: number | null
    metrics?: {
      totalReturn?: number | null
      annualizedReturn?: number | null
      maxDrawdown?: number | null
      sharpeRatio?: number | null
      winRate?: number | null
      tradesCount?: number | null
    }
    reviewReport?: {
      kind: 'advice_execution_review'
      version: 'v1'
      adviceId: string
      strategyId: string
      backtestId: string
      generatedAt: string
      windowReview: {
        adviceId: string
        startDate: string
        endDate: string
        executableActions: number
        executedActions: number
        pendingActions: number
        executionRate: number
        buySide: {
          suggestedNotional: number
          executedNotional: number
          simulatedEndValue: number
          executedEndValue: number
          simulatedPnl: number
          executedPnl: number
          simulatedReturnPct: number | null
          executedReturnPct: number | null
        }
        sellSide: {
          suggestedNotional: number
          executedNotional: number
          suggestedCostBasis: number
          executedCostBasis: number
          simulatedRealizedPnl: number
          executedRealizedPnl: number
          simulatedRealizedReturnPct: number | null
          executedRealizedReturnPct: number | null
        }
        notes: string[]
      }
    } | null
    artifactRefs?: string[]
    trades?: Array<{ symbol: string; type: string; quantity: number; price: number }>
  }>(null)
  const [adviceDetail, setAdviceDetail] = useState<null | {
    adviceId: string
    summaryText?: string | null
    generatedAt: string
    scope?: string | null
    riskLevel: string
    executionReview?: {
      executionRate: number
      executableActions: number
      executedActions: number
      pendingActions: number
      suggestedNotional: number
      executedNotional: number
      buySide: {
        suggestedNotional: number
        executedNotional: number
        simulatedCurrentPnl: number
        executedCurrentPnl: number
      }
      sellSide: {
        suggestedNotional: number
        executedNotional: number
      }
      notes: string[]
    } | null
    executionDiagnostics?: {
      evidenceSufficiency: 'sufficient' | 'partial' | 'insufficient' | 'not_applicable'
      suggestedActionCount: number
      executableActionCount: number
      humanDecisionRecordedCount: number
      humanAcceptedCount: number
      marketEvidenceAvailableCount: number
      marketTouchedCount: number
      executionRecordedCount: number
      acceptedExecutionRate: number | null
      reasonBreakdown: Record<string, number>
    } | null
  }>(null)
  const [executionWindowReview, setExecutionWindowReview] = useState<null | {
    adviceId: string
    startDate: string
    endDate: string
    executableActions: number
    executedActions: number
    pendingActions: number
    executionRate: number
    buySide: {
      suggestedNotional: number
      executedNotional: number
      simulatedEndValue: number
      executedEndValue: number
      simulatedPnl: number
      executedPnl: number
      simulatedReturnPct: number | null
      executedReturnPct: number | null
    }
    sellSide: {
      suggestedNotional: number
      executedNotional: number
      suggestedCostBasis: number
      executedCostBasis: number
      simulatedRealizedPnl: number
      executedRealizedPnl: number
      simulatedRealizedReturnPct: number | null
      executedRealizedReturnPct: number | null
    }
    notes: string[]
  } | null>(null)
  const [scenarioComparison, setScenarioComparison] = useState<ScenarioComparisonResult | null>(null)
  const [scenarioComparisonLoading, setScenarioComparisonLoading] = useState(false)
  const [portfolioBacktestLoading, setPortfolioBacktestLoading] = useState(false)
  const [portfolioTemplates, setPortfolioTemplates] = useState<any[]>([])
  const [portfolioAvailableDate, setPortfolioAvailableDate] = useState(DEFAULT_PORTFOLIO_BACKTEST_END_DATE)
  const [portfolioTemplateError, setPortfolioTemplateError] = useState<string | null>(null)
  const [templateReload, setTemplateReload] = useState(0)
  const [templateCacheStale, setTemplateCacheStale] = useState(false)
  const [selectedPortfolioStrategyIds, setSelectedPortfolioStrategyIds] = useState<string[]>([])
  const [portfolioRuntimeHealth, setPortfolioRuntimeHealth] = useState<any | null>(null)
  const [portfolioBacktestResult, setPortfolioBacktestResult] = useState<any | null>(null)
  const [portfolioBacktestOperation, setPortfolioBacktestOperation] = useState<any | null>(null)
  const [portfolioHistory, setPortfolioHistory] = useState<{ userId: string; runs: any[] } | null>(null)
  const portfolioHistoryRequest = useRef(0)
  const [savedRunStatus, setSavedRunStatus] = useState<SavedPortfolioRunStatus>('loading')
  const [savedRunMetadata, setSavedRunMetadata] = useState<SavedPortfolioRunMetadata | null>(null)
  const [savedRunAttempt, setSavedRunAttempt] = useState(0)
  const cancelSavedRun = useRef<(() => void) | null>(null)
  const [portfolioHistoryLoading, setPortfolioHistoryLoading] = useState(false)
  const [portfolioHistoryError, setPortfolioHistoryError] = useState<string | null>(null)
  const [historyCacheStale, setHistoryCacheStale] = useState(false)
  const [portfolioAutoRestoreStatus, setPortfolioAutoRestoreStatus] = useState<'idle' | 'loading' | 'restored' | 'empty' | 'failed'>('idle')
  const portfolioAutoRestoreKey = useRef('')
  const [portfolioManualReview, setPortfolioManualReview] = useState<any | null>(null)
  const [portfolioManualReviewLoading, setPortfolioManualReviewLoading] = useState(false)
  const [portfolioBacktestParams, setPortfolioBacktestParams] = useState({
    userId: workspaceMode === 'review' ? 'default' : (query.get('userId') ?? 'default'),
    gradeMode: 'formal_review',
    startDate: explicitContext.start || '2023-08-29',
    endDate: explicitContext.end || DEFAULT_PORTFOLIO_BACKTEST_END_DATE,
    initialCapital: 100000,
  })
  const [experienceMode, setExperienceMode] = useState<ExperienceMode>(() => (
    window.localStorage.getItem('fams.experienceMode') === 'expert' ? 'expert' : 'plain'
  ))
  const historyUserId = portfolioBacktestParams.userId
  const portfolioRunHistory = portfolioHistory?.userId === historyUserId ? portfolioHistory.runs : []
  const failedPortfolioRuns = portfolioRunHistory.filter((run) => ['failed', 'cancelled', 'canceled', 'blocked'].includes(String(run.status).toLowerCase()))
  const visiblePortfolioRuns = portfolioRunHistory.filter((run) => !['failed', 'cancelled', 'canceled', 'blocked'].includes(String(run.status).toLowerCase()))

  const renderPortfolioHistoryRun = (run: any) => (
    <div key={run.operationId} className="flex flex-col gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 md:flex-row md:items-center md:justify-between">
      <div>
        <div className="font-medium text-slate-900">{dayjs(run.requestedAt).format('YYYY-MM-DD HH:mm')} · {run.status}</div>
        <div className="mt-1 text-xs text-slate-600">{run.startDate || '日期未知'} ~ {run.endDate || '日期未知'} · 初始资金 {formatMoney(run.initialCapital)}</div>
      </div>
      <Button
        icon={<HistoryOutlined />}
        onClick={() => openSavedPortfolioRun(run.operationId)}
        data-testid={`portfolio-history-restore-${run.operationId}`}
      >
        {['completed', 'succeeded'].includes(String(run.status).toLowerCase())
          ? run.resultAvailable === false ? '查看摘要状态' : '恢复结果'
          : '查看运行状态'}
      </Button>
    </div>
  )

  const handleExperienceModeChange = (mode: ExperienceMode) => {
    setExperienceMode(mode)
    window.localStorage.setItem('fams.experienceMode', mode)
  }

  useEffect(() => {
    if (isSavedRun) return
    let cancelled = false
    const fetchTemplates = async () => {
      const cached = readPageCache<any>('backtest.portfolio.templates', 2 * 60_000)
      if (cached) {
        setTemplateCacheStale(!cached.fresh)
        const response = { data: cached.data }
        const templates = response.data?.templates || []
        setPortfolioTemplates(templates)
        const defaults = DEFAULT_PORTFOLIO_STRATEGY_IDS.filter(id => templates.some((template: any) => template.strategyId === id))
        setSelectedPortfolioStrategyIds(previous => previous.length ? previous : defaults)
        setPortfolioRuntimeHealth(response.data?.runtimeHealth || null)
        if (templateReload === 0) return
      }
      try {
        const response = await axios.get('/api/v1/portfolio-backtest/templates')
        if (!cancelled) {
          const templates = response.data?.templates || []
          setPortfolioTemplates(templates)
          setSelectedPortfolioStrategyIds((previous) => {
            if (previous.length > 0) return previous
            const defaults = DEFAULT_PORTFOLIO_STRATEGY_IDS.filter((id) => templates.some((template: any) => template.strategyId === id))
            if (defaults.length === DEFAULT_PORTFOLIO_STRATEGY_IDS.length) return defaults
            const classic = CLASSIC_PORTFOLIO_STRATEGY_IDS.filter((id) => templates.some((template: any) => template.strategyId === id))
            if (classic.length === CLASSIC_PORTFOLIO_STRATEGY_IDS.length) return classic
            const recommended = RECOMMENDED_PORTFOLIO_STRATEGY_IDS.filter((id) => templates.some((template: any) => template.strategyId === id))
            return recommended.length > 0
              ? recommended
              : templates.filter((template: any) => template.strategyId !== 'custom_weight_portfolio').slice(0, 3).map((template: any) => template.strategyId)
          })
          setPortfolioRuntimeHealth(response.data?.runtimeHealth || null)
          if (response.data?.dataObservedThrough && !hasExplicitRange) {
            const observedThrough = String(response.data.dataObservedThrough)
            setPortfolioAvailableDate(observedThrough)
            setPortfolioBacktestParams((previous) => previous.endDate === DEFAULT_PORTFOLIO_BACKTEST_END_DATE ? {
              ...previous,
              startDate: dayjs(observedThrough).subtract(3, 'year').add(1, 'day').format('YYYY-MM-DD'),
              endDate: observedThrough,
            } : previous)
          }
          setPortfolioTemplateError(null)
          setTemplateCacheStale(false)
          writePageCache('backtest.portfolio.templates', response.data)
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to fetch portfolio backtest templates:', error)
          setPortfolioTemplateError('组合模板加载失败，请检查后端服务或稍后重试。')
        }
      }
    }
    void fetchTemplates()
    return () => {
      cancelled = true
    }
  }, [templateReload, isSavedRun])

  const fetchPortfolioHistory = useCallback(async (force = false) => {
    const request = ++portfolioHistoryRequest.current
    setPortfolioHistoryError(null)
    setHistoryCacheStale(false)
    if (!historyUserId.trim()) {
      setPortfolioHistoryLoading(false)
      setPortfolioHistoryError('用户范围不能为空。')
      return
    }
    const historyCacheKey = `backtest.portfolio.history.${historyUserId}.${cacheScope}`
    const cached = readPageCache<any[]>(historyCacheKey, 120_000)
    if (cached) {
      setPortfolioHistory({ userId: historyUserId, runs: cached.data })
      setHistoryCacheStale(!cached.fresh)
    }
    setPortfolioHistoryLoading(!cached)
    if (cached && !force) return
    try {
      const response = await axios.get('/api/v1/portfolio-backtest/runs', {
        params: {
          userId: historyUserId,
          limit: 20,
          _: Date.now(),
        },
        timeout: 15_000,
      })
      if (request !== portfolioHistoryRequest.current) return
      if (response.data?.userId != null && response.data.userId !== historyUserId) throw new Error('portfolio_history_scope_mismatch')
      const runs = Array.isArray(response.data?.runs) ? response.data.runs : []
      setPortfolioHistory({ userId: historyUserId, runs })
      setHistoryCacheStale(false)
      writePageCache(historyCacheKey, runs)
    } catch (error) {
      if (request !== portfolioHistoryRequest.current) return
      if (cached) {
        console.warn('Portfolio run history refresh deferred; retained cached history.', error)
      } else {
        console.error('Failed to fetch portfolio run history:', error)
        setPortfolioHistoryError('策略回测历史加载失败，但已保存结果没有被删除。请重试；若仍失败，请检查后端健康状态。')
      }
    } finally {
      if (request === portfolioHistoryRequest.current) setPortfolioHistoryLoading(false)
    }
  }, [historyUserId, cacheScope])

  useEffect(() => {
    if (isSavedRun) return
    void fetchPortfolioHistory()
    return () => { portfolioHistoryRequest.current += 1 }
  }, [fetchPortfolioHistory, isSavedRun])

  useEffect(() => {
    if (workspaceMode !== 'portfolio' || portfolioTemplates.length === 0 || hasExplicitRange) return
    const defaultIds = DEFAULT_PORTFOLIO_STRATEGY_IDS.filter((id) => portfolioTemplates.some((template) => template.strategyId === id))
    if (defaultIds.length === 0) return
    const restoreKey = `${portfolioBacktestParams.userId}:${defaultIds.slice().sort().join(',')}`
    if (portfolioAutoRestoreKey.current === restoreKey) return
    portfolioAutoRestoreKey.current = restoreKey
    let cancelled = false
    const restore = async () => {
      setPortfolioAutoRestoreStatus('loading')
      try {
        const response = await axios.get('/api/v1/portfolio-backtest/runs/latest-compatible', {
          params: {
            userId: portfolioBacktestParams.userId || 'default',
            strategyIds: defaultIds.join(','),
          },
          timeout: 20_000,
        })
        if (cancelled) return
        if (!response.data?.found || !response.data?.result) {
          setPortfolioAutoRestoreStatus('empty')
          return
        }
        setSelectedPortfolioStrategyIds(defaultIds)
        setPortfolioBacktestOperation({
          operationId: response.data.operationId,
          status: response.data.status,
          artifactRefs: response.data.artifactRefs || [],
        })
        setPortfolioBacktestResult(response.data.result)
        const request = response.data.result.request || {}
        setPortfolioBacktestParams((previous) => ({
          ...previous,
          startDate: request.startDate || previous.startDate,
          endDate: request.endDate || previous.endDate,
          initialCapital: Number(request.initialCapital || previous.initialCapital),
        }))
        setPortfolioAutoRestoreStatus('restored')
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to restore latest compatible portfolio run:', error)
          setPortfolioAutoRestoreStatus('failed')
        }
      }
    }
    void restore()
    return () => { cancelled = true }
  }, [portfolioBacktestParams.userId, portfolioTemplates, workspaceMode, hasExplicitRange])

  useEffect(() => {
    if (isSavedRun) return
    let cancelled = false
    const fetchAdviceSummaries = async () => {
      setAdviceSummariesLoading(true)
      try {
        const response = await axios.get('/api/v1/analysis/advice-summaries', { params: { userId: 'default', limit: 50 } })
        if (!cancelled) {
          const items = Array.isArray(response.data?.items) ? response.data.items : []
          setAdviceSummaries(items)
          if (!form.getFieldValue('adviceId')) {
            const firstEligible = items.find((item: AdviceSummaryOption) => item.backtestEligible)
            if (firstEligible) form.setFieldValue('adviceId', firstEligible.adviceId)
          }
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to fetch advice summaries:', error)
          setAdviceSummaries([])
        }
      } finally {
        if (!cancelled) setAdviceSummariesLoading(false)
      }
    }
    void fetchAdviceSummaries()
    return () => { cancelled = true }
  }, [form, isSavedRun])

  useEffect(() => {
    if (isSavedRun) return
    let cancelled = false
    const fetchSources = async () => {
      setPointInTimeSourcesLoading(true)
      try {
        const response = await axios.get('/api/v1/backtest/scenario-comparison/point-in-time-sources', { params: { userId: 'default' } })
        if (cancelled) return
        const items = Array.isArray(response.data?.sources) ? response.data.sources as PointInTimeSourceOption[] : []
        setPointInTimeSources(items)
        const first = items.find((item) => item.supported && item.blockers.length === 0)
        if (first && !form.getFieldValue('pointInTimeSourceId')) {
          form.setFieldValue('pointInTimeSourceId', first.sourceId)
          if (first.observedFrom && first.observedThrough) form.setFieldValue('range', [dayjs(first.observedFrom), dayjs(first.observedThrough)])
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to fetch point-in-time sources:', error)
          setPointInTimeSources([])
        }
      } finally {
        if (!cancelled) setPointInTimeSourcesLoading(false)
      }
    }
    void fetchSources()
    return () => { cancelled = true }
  }, [form, isSavedRun])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const view = params.get('view')
    if (view !== 'report' || !backtestResult || loadingResult) return

    const timer = window.setTimeout(() => {
      const target = document.getElementById('backtest-review-report')
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 120)

    return () => {
      window.clearTimeout(timer)
    }
  }, [location.search, backtestResult, loadingResult])

  useEffect(() => {
    if (isSavedRun) return
    const params = new URLSearchParams(location.search)
    const adviceId = params.get('adviceId')
    const backtestId = params.get('backtestId')
    const operationId = params.get('operationId')
    if (adviceId) {
      form.setFieldValue('adviceId', adviceId)
    }
    if (operationId) {
      setBacktestOperation((previous) => previous ? { ...previous, id: operationId } : {
        id: operationId,
        status: 'running',
      })
    }
    if (backtestId) {
      setLatestRun((previous) => previous ? { ...previous, backtestId } : {
        backtestId,
        strategyId: '',
        adviceId: adviceId || '',
        status: 'running',
        symbols: [],
        startDate: '',
        endDate: '',
        initialCapital: 100000,
      })
    }
  }, [location.search, form, isSavedRun])

  useEffect(() => {
    if (savedRunId === null) return
    // These path segments would resolve to a different route instead of an exact record.
    if (!savedRunId.trim() || ['.', '..', 'latest-compatible'].includes(savedRunId)) {
      setSavedRunStatus('invalid_id')
      return
    }

    const controller = new AbortController()
    const expiresAt = performance.now() + SAVED_PORTFOLIO_RUN_DEADLINE_MS
    const stop = (status: 'timeout' | 'wait_cancelled') => {
      controller.abort()
      window.clearTimeout(deadline)
      cancelSavedRun.current = null
      setSavedRunStatus(status)
    }
    const deadline = window.setTimeout(() => stop('timeout'), SAVED_PORTFOLIO_RUN_DEADLINE_MS)
    cancelSavedRun.current = () => stop('wait_cancelled')
    const canApplyResponse = () => {
      if (controller.signal.aborted) return false
      if (performance.now() < expiresAt) return true
      stop('timeout')
      return false
    }
    setSavedRunStatus('loading')
    setSavedRunMetadata(null)
    setPortfolioBacktestResult(null)
    setPortfolioBacktestOperation(null)
    setPortfolioManualReview(null)

    const restore = async () => {
      // StrictMode's initial setup/cleanup can retire this attempt before it starts I/O.
      await Promise.resolve()
      if (!canApplyResponse()) return
      try {
        const { data } = await axios.get(`/api/v1/portfolio-backtest/runs/${encodeURIComponent(savedRunId)}`, {
          params: { userId: historyUserId },
          signal: controller.signal,
        })
        if (!canApplyResponse()) return
        if (data?.operationId !== savedRunId) {
          setSavedRunStatus('identity_mismatch')
          return
        }
        const request = data.result?.request
        const userIds = [data.userId, request?.userId]
        const accountIds = [data.accountId, request?.accountId]
        if (userIds.some(id => id != null && id !== historyUserId)
          || accountIds.some(id => id != null && id !== 'default')) {
          setSavedRunStatus('scope_mismatch')
          return
        }

        const reason = [data.reason, data.summaryReason, data.errorSummary, data.result?.reason]
          .find((value): value is string => typeof value === 'string' && Boolean(value.trim()))
        setSavedRunMetadata({
          requestedAt: savedRunTime(data.requestedAt),
          completedAt: savedRunTime(data.completedAt),
          reason,
        })

        switch (String(data.status).toLowerCase()) {
          case 'failed': setSavedRunStatus('failed'); return
          case 'cancelled':
          case 'canceled': setSavedRunStatus('run_cancelled'); return
          case 'blocked': setSavedRunStatus('blocked'); return
          case 'completed':
          case 'succeeded': break
          default: setSavedRunStatus('incomplete'); return
        }

        if (data.resultAvailable === false || !data.result?.runId || !Array.isArray(data.result.strategies)) {
          setSavedRunStatus('summary_only')
          return
        }
        setPortfolioBacktestOperation({ operationId: savedRunId, status: data.status, artifactRefs: data.artifactRefs || [] })
        setPortfolioBacktestResult(data.result)
        const strategyIds = Array.isArray(request?.portfolioStrategyIds)
          ? request.portfolioStrategyIds
          : data.result.strategies.flatMap((item: any) => item?.definition?.strategyId || [])
        setSelectedPortfolioStrategyIds(strategyIds)
        setSavedRunStatus('restored')
      } catch (error) {
        if (!canApplyResponse()) return
        const status = axios.isAxiosError(error) ? error.response?.status : undefined
        setSavedRunStatus(status === 404 ? 'not_found' : status === 403 ? 'scope_mismatch' : 'read_error')
      } finally {
        window.clearTimeout(deadline)
        if (!controller.signal.aborted) cancelSavedRun.current = null
      }
    }
    void restore()

    return () => {
      cancelSavedRun.current = null
      window.clearTimeout(deadline)
      controller.abort()
    }
  }, [savedRunId, historyUserId, savedRunAttempt])

  /**
   * The observation of the running operation.
   *
   * The observer owns the timer, the ten second single read, the two minute total bound
   * and the real abort. The component only reacts to the states it receives.
   */
  useEffect(() => {
    const operationId = backtestOperation?.id
    if (!operationId) return undefined

    const controller = new AbortController()
    const { promise } = observeOperation({
      key: `backtest-operation:${operationId}`,
      signal: controller.signal,
      pollIntervalMs: 2_000,
      // Every terminal state stops the observation. `partial` keeps its own part and its
      // own reason; it is never presented as a complete success.
      initial: backtestOperation,
      read: async (signal) => {
        const response = await axios.get(`/api/v1/operations/${operationId}`, { signal })
        return response.data as { status: string; progressPct?: number; progressMessage?: string; result?: Record<string, unknown>; error?: { message?: string } }
      },
      onProgress: (state) => {
        setBacktestOperation((current) => ({
          ...(current ?? { id: operationId, status: state.status }),
          id: operationId,
          status: state.status,
          progressPct: state.progressPct,
          progressMessage: state.progressMessage,
          result: state.result ?? current?.result,
        }))
        const result = state.result
        if (result?.backtestId) {
          setLatestRun({
            backtestId: String(result.backtestId),
            strategyId: String(result.strategyId ?? ''),
            adviceId: String(result.adviceId ?? ''),
            status: String(result.status ?? state.status),
            symbols: Array.isArray(result.symbols) ? (result.symbols as string[]) : [],
            startDate: String(result.startDate ?? ''),
            endDate: String(result.endDate ?? ''),
            initialCapital: typeof result.initialCapital === 'number' ? result.initialCapital : 100000,
          })
        }
      },
    })
    void promise.then((observation) => {
      if (observation.stopped && observation.reason) {
        setBacktestOperation((current) => (current ? {
          ...current,
          progressMessage: observation.reason ?? current.progressMessage,
        } : current))
      }
    })
    return () => controller.abort()
  }, [backtestOperation?.id])

  useEffect(() => {
    const adviceId = selectedAdviceId || latestRun?.adviceId
    if (!adviceId) {
      setAdviceDetail(null)
      return
    }

    let cancelled = false
    const fetchAdviceDetail = async () => {
      setLoadingAdviceDetail(true)
      try {
        const response = await axios.get(`/api/v1/analysis/advice/${adviceId}`, {
          params: { userId: 'default' },
        })
        if (!cancelled) {
          setAdviceDetail(response.data)
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to fetch advice detail:', error)
          setAdviceDetail(null)
        }
      } finally {
        if (!cancelled) setLoadingAdviceDetail(false)
      }
    }

    void fetchAdviceDetail()
    return () => {
      cancelled = true
    }
  }, [selectedAdviceId, latestRun?.adviceId, location.search])

  useEffect(() => {
    const adviceId = selectedAdviceId || latestRun?.adviceId
    const [start, end] = form.getFieldValue('range') || []
    const startDate = latestRun?.startDate || (start ? start.format('YYYY-MM-DD') : undefined)
    const endDate = latestRun?.endDate || (end ? end.format('YYYY-MM-DD') : undefined)

    if (!adviceId) {
      setExecutionWindowReview(null)
      return
    }

    let cancelled = false
    const fetchExecutionReview = async () => {
      setLoadingExecutionReview(true)
      try {
        const response = await axios.get('/api/v1/backtest/advice-execution-review', {
          params: {
            userId: 'default',
            adviceId,
            startDate,
            endDate,
          },
        })
        if (!cancelled) {
          setExecutionWindowReview(response.data || null)
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to fetch execution review:', error)
          setExecutionWindowReview(null)
        }
      } finally {
        if (!cancelled) setLoadingExecutionReview(false)
      }
    }

    void fetchExecutionReview()
    return () => {
      cancelled = true
    }
  }, [selectedAdviceId, latestRun?.adviceId, latestRun?.startDate, latestRun?.endDate, form])

  /**
   * The observation of the saved result.
   *
   * The result of a new operation id is always read once, even when the previous result
   * was already terminal: a new id never inherits the terminal state of the old one.
   */
  useEffect(() => {
    const backtestId = latestRun?.backtestId
    if (!backtestId) return undefined

    const controller = new AbortController()
    const { promise } = observeOperation({
      key: `backtest-result:${backtestId}`,
      signal: controller.signal,
      pollIntervalMs: 3_000,
      read: async (signal) => {
        const response = await axios.get(`/api/v1/backtest/results/${backtestId}`, { signal })
        return response.data as { status: string; progress?: number }
      },
      onProgress: (state) => {
        setLoadingResult(false)
        setBacktestResult((current) => (current
          ? { ...current, status: state.status, progress: state.progress ?? current.progress }
          : null))
      },
    })
    void promise.then((observation) => {
      if (observation.stopped) setLoadingResult(false)
    })
    return () => controller.abort()
  }, [latestRun?.backtestId])

  const handleRunFromAdvice = async () => {
    try {
      const values = await form.validateFields()
      setSubmitting(true)
      const [start, end] = values.range || []
      const response = await axios.post('/api/v1/operations/run-backtest', {
        userId: 'default',
        adviceId: values.adviceId,
        startDate: start ? start.format('YYYY-MM-DD') : undefined,
        endDate: end ? end.format('YYYY-MM-DD') : undefined,
        initialCapital: values.initialCapital,
      })
      // The previous valid result stays visible and is marked as the result of the
      // previous run. A new task never clears it into "no history".
      setBacktestOperation(response.data)
      message.success(`回测任务已提交：${getOperationId(response.data)}`)
    } catch (error) {
      if ((error as any)?.errorFields) return
      console.error('Failed to run backtest from advice:', error)
      message.error('启动建议回测失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRunScenarioComparison = async () => {
    try {
      const values = await form.validateFields()
      const sourceType = (values.scenarioSourceType || 'advice') as 'advice' | 'grid_plan'
      const replayMode = values.replayMode || 'saved_advice_replay'
      const selectedPointSource = pointInTimeSources.find((item) => item.sourceId === values.pointInTimeSourceId)
      const selectedAdvice = adviceSummaries.find((item) => item.adviceId === values.adviceId)
      let selectedGeneratedAt = sourceType === 'grid_plan'
        ? selectedPointSource?.observedFrom || null
        : selectedAdvice?.generatedAt || (adviceDetail && adviceDetail.adviceId === values.adviceId ? adviceDetail.generatedAt : null)
      if (sourceType === 'advice' && !selectedGeneratedAt) {
        const detailResponse = await axios.get(`/api/v1/analysis/advice/${values.adviceId}`, { params: { userId: 'default' } })
        selectedGeneratedAt = detailResponse.data?.generatedAt || null
      }
      const generatedDate = selectedGeneratedAt ? dayjs(selectedGeneratedAt).format('YYYY-MM-DD') : null
      const [requestedStart, requestedEnd] = values.range || []
      const requestedStartDate = requestedStart?.format('YYYY-MM-DD')
      const startDate = generatedDate && (!requestedStartDate || requestedStartDate < generatedDate)
        ? generatedDate
        : requestedStartDate || generatedDate
      const endDate = requestedEnd?.format('YYYY-MM-DD') || dayjs().format('YYYY-MM-DD')
      if (!startDate) {
        message.warning('历史建议缺少生成日期，无法冻结复盘区间')
        return
      }
      setScenarioComparisonLoading(true)
      setScenarioComparison(null)
      const response = await axios.post('/api/v1/backtest/scenario-comparison', {
        userId: 'default',
        sourceType,
        sourceId: sourceType === 'grid_plan' ? values.pointInTimeSourceId : values.adviceId,
        replayMode,
        startDate,
        endDate,
        initialCapital: Number(values.initialCapital || 100000),
        commissionRate: 0.0003,
        slippageRate: 0.0005,
      })
      setScenarioComparison(response.data)
      if (response.data?.status === 'available') message.success(replayMode === 'point_in_time_simulation' ? '冻结策略逐日模拟已使用真实 OHLC 与成交流水生成' : '三场景复盘已使用真实价格与成交流水生成')
      else message.warning('数据证据不足，系统已保持 insufficient 并列出阻断原因')
    } catch (error) {
      if ((error as any)?.errorFields) return
      console.error('Failed to run scenario comparison:', error)
      message.error((error as any)?.response?.data?.message || '三场景复盘失败')
    } finally {
      setScenarioComparisonLoading(false)
    }
  }

  const handleWorkspaceModeChange = (value: string | number) => {
    const params = isSavedRun ? new URLSearchParams() : new URLSearchParams(location.search)
    params.set('mode', String(value))
    if (isSavedRun && historyUserId !== 'default') params.set('userId', historyUserId)
    navigate({ pathname: '/backtest', search: params.toString() })
  }

  const openSavedPortfolioRun = (operationId: string) => {
    if (operationId === savedRunId || !historyUserId.trim()) return
    const params = new URLSearchParams({ mode: 'portfolio', runId: operationId })
    if (historyUserId !== 'default') params.set('userId', historyUserId)
    navigate({ pathname: '/backtest', search: params.toString() })
  }

  const handleRunPortfolioBacktest = async () => {
    if (selectedPortfolioStrategyIds.length === 0) {
      message.warning('请至少选择一个组合策略')
      return
    }
    if (!portfolioBacktestParams.startDate || !portfolioBacktestParams.endDate) {
      message.warning('请选择回测日期区间')
      return
    }
    if (dayjs(portfolioBacktestParams.endDate).isBefore(dayjs(portfolioBacktestParams.startDate))) {
      message.warning('结束日期不能早于开始日期')
      return
    }
    setPortfolioBacktestLoading(true)
    try {
      const response = await axios.post('/api/v1/portfolio-backtest/run', {
        userId: portfolioBacktestParams.userId || 'default',
        portfolioStrategyIds: selectedPortfolioStrategyIds,
        startDate: portfolioBacktestParams.startDate,
        endDate: portfolioBacktestParams.endDate,
        initialCapital: portfolioBacktestParams.initialCapital,
        rebalanceFrequency: 'quarterly',
        dividendMode: 'reinvest',
        feeRate: 0.0003,
        slippageRate: 0.0005,
        benchmarkIds: ['cash_cny', 'csi300_price_index', 'local_equal_weight_20', 'free_source_total_return'],
        gradeMode: portfolioBacktestParams.gradeMode,
        ruleMode: 'registry_fixed',
        startDateSensitivity: {
          enabled: false,
          sampling: 'weekly_first_trading_day',
          minimumTradingDaysForAnnualization: 20,
        },
        scenarioAnalysis: {
          enabled: false,
          policyIds: ['quarterly'],
          executionPrice: 'next_open',
          lotSize: 100,
          minCommissionCny: 5,
          cashAnnualRate: 0.01,
          driftThresholdPercentagePoints: 3,
          validationMonths: 12,
        },
        executionMode: 'operation',
      })
      setPortfolioBacktestOperation(response.data?.operationId ? response.data : null)
      setPortfolioBacktestResult(response.data?.result || response.data)
      setPortfolioManualReview(null)
      await fetchPortfolioHistory(true)
      message.success(response.data?.result || response.data?.strategies ? '组合策略研究回测已生成结果' : '组合策略研究回测任务已提交')
      window.setTimeout(() => document.getElementById('portfolio-backtest-result')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)
    } catch (error) {
      console.error('Failed to run portfolio backtest:', error)
      const blocked = (error as any)?.response?.data
      if (blocked?.status === 'blocked') {
        setPortfolioBacktestOperation(blocked)
        setPortfolioBacktestResult(null)
        message.error('运行时健康未通过，已阻断持久化组合回测')
      } else {
        const failureMessage = typeof blocked?.error === 'string'
          ? blocked.error
          : blocked?.error?.message || blocked?.message
        message.error(failureMessage || '投资组合策略回测失败，请查看失败任务详情')
      }
    } finally {
      setPortfolioBacktestLoading(false)
    }
  }

  const handleSavePortfolioManualReview = async () => {
    if (isSavedRun) return
    if (!portfolioBacktestResult?.runId) {
      message.warning('当前回测结果缺少 runId，无法记录复核')
      return
    }
    setPortfolioManualReviewLoading(true)
    try {
      const response = await axios.post(`/api/v1/portfolio-backtest/reviews/${encodeURIComponent(portfolioBacktestResult.runId)}`, {
        reviewerId: 'local_reviewer',
        decision: 'approve_for_manual_review',
        notes: '页面人工复核记录：允许进入人工计划草案复核，不释放正式交易动作。',
        blockedReasons: portfolioBacktestResult.readinessSummary?.blockers || portfolioBacktestResult.formalTradingUnlockChecklist?.blockers || [],
        humanReviewChecklist: [
          'review_data_grade',
          'review_model_effectiveness',
          'review_portfolio_risk',
          'review_price_freshness',
          'final_human_confirmation_outside_system',
        ],
      })
      setPortfolioManualReview(response.data)
      message.success('已记录人工计划复核审计；正式交易仍未解锁')
    } catch (error) {
      console.error('Failed to save portfolio manual review:', error)
      message.error('记录人工计划复核失败')
    } finally {
      setPortfolioManualReviewLoading(false)
    }
  }

  const executionComparison = useMemo(() => {
    if (backtestResult?.reviewReport?.windowReview) {
      const report = backtestResult.reviewReport.windowReview
      return {
        simulatedReturnPct: report.buySide.simulatedReturnPct,
        executedReturnPct: report.buySide.executedReturnPct,
        deltaPnl: report.buySide.executedPnl - report.buySide.simulatedPnl,
        review: report,
        display: {
          simulatedPnl: report.buySide.simulatedPnl,
          executedPnl: report.buySide.executedPnl,
          suggestedNotional: report.buySide.suggestedNotional,
          executedNotional: report.buySide.executedNotional,
        },
        sellDisplay: {
          simulatedRealizedReturnPct: report.sellSide.simulatedRealizedReturnPct,
          executedRealizedReturnPct: report.sellSide.executedRealizedReturnPct,
          simulatedRealizedPnl: report.sellSide.simulatedRealizedPnl,
          executedRealizedPnl: report.sellSide.executedRealizedPnl,
          suggestedNotional: report.sellSide.suggestedNotional,
          executedNotional: report.sellSide.executedNotional,
          suggestedCostBasis: report.sellSide.suggestedCostBasis,
          executedCostBasis: report.sellSide.executedCostBasis,
        },
        periodMode: 'persisted' as const,
      }
    }

    if (executionWindowReview) {
      return {
        simulatedReturnPct: executionWindowReview.buySide.simulatedReturnPct,
        executedReturnPct: executionWindowReview.buySide.executedReturnPct,
        deltaPnl: executionWindowReview.buySide.executedPnl - executionWindowReview.buySide.simulatedPnl,
        review: executionWindowReview,
        display: {
          simulatedPnl: executionWindowReview.buySide.simulatedPnl,
          executedPnl: executionWindowReview.buySide.executedPnl,
          suggestedNotional: executionWindowReview.buySide.suggestedNotional,
          executedNotional: executionWindowReview.buySide.executedNotional,
        },
        sellDisplay: {
          simulatedRealizedReturnPct: executionWindowReview.sellSide.simulatedRealizedReturnPct,
          executedRealizedReturnPct: executionWindowReview.sellSide.executedRealizedReturnPct,
          simulatedRealizedPnl: executionWindowReview.sellSide.simulatedRealizedPnl,
          executedRealizedPnl: executionWindowReview.sellSide.executedRealizedPnl,
          suggestedNotional: executionWindowReview.sellSide.suggestedNotional,
          executedNotional: executionWindowReview.sellSide.executedNotional,
          suggestedCostBasis: executionWindowReview.sellSide.suggestedCostBasis,
          executedCostBasis: executionWindowReview.sellSide.executedCostBasis,
        },
        periodMode: 'window' as const,
      }
    }

    if (!adviceDetail?.executionReview) return null

    const review = adviceDetail.executionReview
    const simulatedReturnPct = review.buySide.suggestedNotional > 0
      ? (review.buySide.simulatedCurrentPnl / review.buySide.suggestedNotional) * 100
      : null
    const executedReturnPct = review.buySide.executedNotional > 0
      ? (review.buySide.executedCurrentPnl / review.buySide.executedNotional) * 100
      : null

    return {
      simulatedReturnPct,
      executedReturnPct,
      deltaPnl: review.buySide.executedCurrentPnl - review.buySide.simulatedCurrentPnl,
      review,
      display: {
        simulatedPnl: review.buySide.simulatedCurrentPnl,
        executedPnl: review.buySide.executedCurrentPnl,
        suggestedNotional: review.buySide.suggestedNotional,
        executedNotional: review.buySide.executedNotional,
      },
      sellDisplay: {
        simulatedRealizedReturnPct: null,
        executedRealizedReturnPct: null,
        simulatedRealizedPnl: 0,
        executedRealizedPnl: 0,
        suggestedNotional: review.sellSide.suggestedNotional,
        executedNotional: review.sellSide.executedNotional,
        suggestedCostBasis: 0,
        executedCostBasis: 0,
      },
      periodMode: 'snapshot' as const,
    }
  }, [adviceDetail, executionWindowReview, backtestResult])

  const selectedTemplates = useMemo(() => {
    const map = new Map(portfolioTemplates.map((template) => [template.strategyId, template]))
    return selectedPortfolioStrategyIds.map((id) => map.get(id)).filter(Boolean)
  }, [portfolioTemplates, selectedPortfolioStrategyIds])

  const portfolioDataCutoffDate = useMemo(() => {
    const snapshotDates = [
      portfolioAvailableDate,
      ...portfolioTemplates.map((template) => template.snapshot?.tradeDate),
      ...(portfolioBacktestResult?.strategies || []).map((strategy: any) => strategy.definition?.snapshot?.tradeDate),
    ].filter(Boolean).sort()
    return snapshotDates[snapshotDates.length - 1] || DEFAULT_PORTFOLIO_BACKTEST_END_DATE
  }, [portfolioAvailableDate, portfolioTemplates, portfolioBacktestResult])

  const applyQuickPortfolioRange = (months: number) => {
    const end = dayjs(portfolioDataCutoffDate)
    setPortfolioBacktestParams((previous) => ({
      ...previous,
      startDate: end.subtract(months, 'month').format('YYYY-MM-DD'),
      endDate: end.format('YYYY-MM-DD'),
    }))
  }

  const portfolioGateSummary = useMemo(() => {
    if (!portfolioBacktestResult) {
      return {
        status: '待运行',
        color: '#64748b',
        description: '选择组合策略和时间区间后运行回测；本页只生成研究比较结果。',
      }
    }
    const blockers = portfolioBacktestResult.formalTradingUnlockChecklist?.blockers || portfolioBacktestResult.formalReviewReadiness?.blockers || []
    if (isSavedRun) {
      return {
        status: '该次历史运行的资格与限制',
        color: '#64748b',
        description: blockers.slice(0, 4).join('、'),
      }
    }
    const unlocked = portfolioBacktestResult.formalTradingUnlockChecklist?.formalTradingUnlocked === true
    return {
      status: unlocked ? '正式交易待人工最终确认' : '正式交易未解锁',
      color: unlocked ? '#fbbf24' : '#ef4444',
      description: unlocked
        ? '正式交易前置 gate 已满足；仍需人工最终确认和外部执行治理，本页不会创建订单或自动交易。'
        : `当前只能用于研究比较和计划草案。阻断原因：${blockers.slice(0, 4).join('、') || '人工确认、模型有效性或正式数据审计未完成'}`,
    }
  }, [isSavedRun, portfolioBacktestResult])

  return (
    <div className="space-y-6">
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="m-0 text-2xl font-bold text-slate-950">
          {workspaceMode === 'review' ? '建议复盘' : workspaceMode === 'portfolio' ? '研究回测' : '历史运行'}
        </h1>
        <p className="m-0 mt-1 text-sm text-slate-600">
          {workspaceMode === 'review'
            ? '交易网格建议复盘：同一账户、策略与区间下，建议执行、不执行与实际来源分列。'
            : workspaceMode === 'portfolio'
              ? '组合专属回测：原投资组合策略回测能力与其 URL 保留；它是研究回测的一种适用视图。'
              : '历史运行：原回测与运行记录的只读检索，保留记录身份、失败记录与深链。'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!isSavedRun && <Button icon={<RobotOutlined />} onClick={() => askChatBox('请用普通话解释当前策略回测结果应该怎么看')}>用 ChatBox 解释</Button>}
          <ExperienceModeToggle value={experienceMode} onChange={handleExperienceModeChange} />
        </div>
      </div>
      {workspaceMode === 'portfolio' && <div className="space-y-6" data-testid="portfolio-backtest-workspace">
      {!isSavedRun && <LongHorizonLookthroughPanel />}
      {templateCacheStale ? <Alert type="info" message="模板缓存已过期，仍保留已读取状态" action={<Button size="small" onClick={() => setTemplateReload(value => value + 1)}>刷新模板</Button>} /> : null}
      <Collapse
        data-testid="legacy-fixed-rule-backtest-collapse"
        defaultActiveKey={isSavedRun ? ['legacy-fixed-rule-backtest'] : []}
        items={[{
          key: 'legacy-fixed-rule-backtest',
          label: <div>
            <div className="font-semibold text-slate-900">旧版固定规则组合回测（历史研究）</div>
            <div className="mt-1 text-xs font-normal text-slate-500">{isSavedRun ? '查看该次保存的回测结果。' : '默认折叠，仅用于读取和复核旧研究结果；新版25年穿透研究是当前主流程。'}</div>
          </div>,
          children: (
      <Card
        title={<span className="text-primary">固定规则历史研究档案</span>}
        extra={<Button icon={<HistoryOutlined />} onClick={() => handleWorkspaceModeChange('history')}>打开策略回测历史</Button>}
        className="bg-[#1a1a2e] border-surface-border"
      >
        {isSavedRun && (
          <Alert
            className="mb-4"
            data-testid="saved-portfolio-run-status"
            data-state={savedRunStatus}
            type={savedRunStatus === 'restored' ? 'success' : savedRunStatus === 'loading' ? 'info' : 'warning'}
            showIcon
            message={SAVED_PORTFOLIO_RUN_MESSAGES[savedRunStatus]}
            description={
              <div>
                <div className="break-all">运行 {savedRunId || '（空）'} · 用户 {historyUserId}</div>
                {savedRunMetadata?.requestedAt && <div>请求时间 {savedRunMetadata.requestedAt}</div>}
                {savedRunMetadata?.completedAt && <div>完成时间 {savedRunMetadata.completedAt}</div>}
                {savedRunStatus !== 'restored' && savedRunMetadata && (
                  <div>记录原因 {savedRunMetadata.reason || '保存记录未提供详细原因'}</div>
                )}
                {savedRunStatus === 'restored' && (
                  <div>
                    区间 {portfolioBacktestResult?.request?.startDate || '未知'} ~ {portfolioBacktestResult?.request?.endDate || '未知'} · 初始资金 {typeof portfolioBacktestResult?.request?.initialCapital === 'number' ? formatMoney(portfolioBacktestResult.request.initialCapital) : '未知'}
                  </div>
                )}
              </div>
            }
            action={savedRunStatus === 'loading'
              ? <Button size="small" onClick={() => cancelSavedRun.current?.()}>取消读取</Button>
              : savedRunStatus !== 'restored' && (
                <Button size="small" onClick={() => setSavedRunAttempt(attempt => attempt + 1)}>重试同一记录</Button>
              )}
          />
        )}

        {!isSavedRun && <>
        <Alert className="mb-4" type="warning" showIcon message="旧版持久化运行器已退役" description="本区仅用于读取和复核历史结果，不再启动同步长任务或写入研究数据库。新研究请使用上方25年穿透研究、入场日重跑与独立价格感知候选。" />
        {portfolioAutoRestoreStatus === 'loading' ? (
          <Alert className="mb-4" type="info" showIcon message="正在恢复经典组合 + 当前组合的最近兼容结果" />
        ) : portfolioAutoRestoreStatus === 'restored' ? (
          <Alert className="mb-4" type="success" showIcon message="已展示经典组合 + 当前组合的最近保存结果" description="页面没有自动重跑；可调整区间后手动运行并保存新结果。" />
        ) : portfolioAutoRestoreStatus === 'empty' ? (
          <Alert className="mb-4" type="info" showIcon message="暂无与默认组合完全匹配的历史结果" description="已默认选择经典 5 组和当前持仓；点击运行后会保存首份兼容结果。" />
        ) : portfolioAutoRestoreStatus === 'failed' ? (
          <Alert
            className="mb-4"
            type="error"
            showIcon
            message="最近组合结果加载失败"
            description="保存结果没有被删除。可先打开历史回测重试读取，或刷新页面再次恢复。"
            action={<Button size="small" onClick={() => handleWorkspaceModeChange('history')}>打开历史回测</Button>}
          />
        ) : null}

        <div className="mb-4 rounded-lg border border-white/10 bg-[#0f172a99] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-medium text-white">1. 选择要比较的组合策略</div>
              <div className="text-xs text-gray-400">默认选择经典 5 组 + 当前持仓；进入页面优先恢复完全匹配的最近结果，不会自动重跑。</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="small" onClick={() => setSelectedPortfolioStrategyIds(portfolioTemplates.filter((item) => item.strategyId !== 'custom_weight_portfolio').map((item) => item.strategyId))}>全选</Button>
              <Button size="small" onClick={() => setSelectedPortfolioStrategyIds(CLASSIC_PORTFOLIO_STRATEGY_IDS.filter((id) => portfolioTemplates.some((item) => item.strategyId === id)))}>经典 5 组</Button>
              <Button size="small" onClick={() => setSelectedPortfolioStrategyIds(RECOMMENDED_PORTFOLIO_STRATEGY_IDS.filter((id) => portfolioTemplates.some((item) => item.strategyId === id)))}>推荐 3 组</Button>
              <Button size="small" onClick={() => setSelectedPortfolioStrategyIds(['dividend_low_vol_basket', 'current_holdings_buy_and_hold'].filter((id) => portfolioTemplates.some((item) => item.strategyId === id)))}>红利+当前持仓</Button>
              <Button size="small" onClick={() => setSelectedPortfolioStrategyIds([])}>清空</Button>
            </div>
          </div>
          {portfolioTemplateError && (
            <Alert className="mb-3" type="error" showIcon message={portfolioTemplateError} action={<Button size="small" onClick={() => window.location.reload()}>重试</Button>} />
          )}
          <Checkbox.Group
            data-testid="portfolio-strategy-selector"
            className="w-full"
            value={selectedPortfolioStrategyIds}
            onChange={(values) => setSelectedPortfolioStrategyIds(values.map(String))}
          >
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {portfolioTemplates.map((template) => (
                <label key={template.strategyId} className="block rounded-lg border border-white/10 bg-black/10 p-3 hover:border-sky-400/60">
                  <div className="flex items-start gap-2">
                    <Checkbox value={template.strategyId} disabled={template.strategyId === 'custom_weight_portfolio'} />
                    <div className="min-w-0">
                      <div className="font-medium text-white">{template.displayName}</div>
                      <div className="mt-1 line-clamp-3 text-xs leading-5 text-gray-400">{template.description}</div>
                      {template.strategyId === 'custom_weight_portfolio' && <Tag className="mt-2" color="#64748b">暂未开放输入</Tag>}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </Checkbox.Group>
        </div>

        <div className="grid gap-3 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <div className="mb-1 text-xs text-gray-400">用户</div>
            <Input
              value={portfolioBacktestParams.userId}
              onChange={(event) => setPortfolioBacktestParams((previous) => ({ ...previous, userId: event.target.value }))}
            />
          </div>
          <div>
            <div className="mb-1 text-xs text-gray-400">验收模式</div>
            <Select
              className="w-full"
              value={portfolioBacktestParams.gradeMode}
              onChange={(value) => setPortfolioBacktestParams((previous) => ({ ...previous, gradeMode: value }))}
              options={[
                { value: 'formal_review', label: '正式评审前置' },
                { value: 'research', label: '研究模式' },
              ]}
            />
          </div>
          <div className="lg:col-span-2">
            <div className="mb-1 text-xs text-gray-400">回测区间</div>
            <RangePicker
              className="w-full"
              value={portfolioBacktestParams.startDate && portfolioBacktestParams.endDate
                ? [dayjs(portfolioBacktestParams.startDate), dayjs(portfolioBacktestParams.endDate)]
                : null}
              onChange={(range) => setPortfolioBacktestParams((previous) => ({
                ...previous,
                startDate: range?.[0]?.format('YYYY-MM-DD') || '',
                endDate: range?.[1]?.format('YYYY-MM-DD') || '',
              }))}
            />
            <div className="mt-1 text-[11px] text-gray-500">数据可用截止日：{portfolioDataCutoffDate}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {[
                ['近 6 月', 6],
                ['近 1 年', 12],
                ['近 3 年', 36],
              ].map(([label, months]) => (
                <Button
                  key={String(label)}
                  size="small"
                  onClick={() => applyQuickPortfolioRange(Number(months))}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1 text-xs text-gray-400">初始资金</div>
            <InputNumber
              min={1000}
              step={1000}
              value={portfolioBacktestParams.initialCapital}
              onChange={(value) => setPortfolioBacktestParams((previous) => ({ ...previous, initialCapital: Number(value || 100000) }))}
              style={{ width: '100%' }}
            />
          </div>
          <div className="lg:col-span-6 flex flex-wrap items-end gap-2">
            <Button type="primary" disabled loading={portfolioBacktestLoading} onClick={handleRunPortfolioBacktest}>
              历史运行器已退役
            </Button>
            {portfolioBacktestOperation?.operationId && (
              <Button onClick={() => navigate(`/operations?operationId=${portfolioBacktestOperation.operationId}`)}>
                查看任务产物
              </Button>
            )}
            <Tag color="#64748b">模板 {portfolioTemplates.length}</Tag>
            <Tag color={selectedPortfolioStrategyIds.length > 0 ? '#38bdf8' : '#ef4444'}>已选 {selectedPortfolioStrategyIds.length}</Tag>
            <Tag color="#38bdf8">含收益基准</Tag>
            {portfolioBacktestOperation?.artifactRefs?.length > 0 && (
              <Tag color="#a78bfa">产物 {portfolioBacktestOperation.artifactRefs.length}</Tag>
            )}
            <Select
              allowClear
              showSearch
              loading={portfolioHistoryLoading}
              placeholder="打开已保存回测"
              className="min-w-[280px]"
              optionFilterProp="label"
              onChange={(value) => { if (value != null) openSavedPortfolioRun(String(value)) }}
              options={portfolioRunHistory.filter((run) => run.fixedRuleAvailable).map((run) => ({
                value: run.operationId,
                label: `${dayjs(run.requestedAt).format('MM-DD HH:mm')} · ${run.startDate} · ¥${Number(run.initialCapital || 0).toLocaleString('zh-CN')}`,
              }))}
            />
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-white/10 bg-black/10 p-3 text-xs text-gray-300">
          <div className="mb-2 flex flex-wrap gap-2">
            <Tag color="#38bdf8">将运行 {selectedTemplates.length} 个策略</Tag>
            <Tag color={portfolioBacktestParams.startDate && portfolioBacktestParams.endDate ? '#64748b' : '#ef4444'}>
              区间 {portfolioBacktestParams.startDate || '未选'} ~ {portfolioBacktestParams.endDate || '未选'}
            </Tag>
            <Tag color="#64748b">分红 reinvest</Tag>
            <Tag color="#34d399">固定注册表规则</Tag>
            <Tag color="#64748b">当前经典组合：季度再平衡</Tag>
            <Tag color="#64748b">首次运行优先生成主曲线</Tag>
            <Tag color="#64748b">次日开盘 · 100份整数手</Tag>
            <Tag color="#64748b">费率 0.03% / 最低5元 / 滑点 0.05%</Tag>
          </div>
          <div className="text-gray-400">
            {selectedTemplates.map((template) => template.displayName).join('、') || '尚未选择策略'}
          </div>
        </div>
        {portfolioRuntimeHealth && (
          <div className="mt-4 rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Tag color={portfolioRuntimeHealth.status === 'healthy' ? '#34d399' : '#ef4444'}>
                Runtime {portfolioRuntimeHealth.status}
              </Tag>
              <Tag color={portfolioRuntimeHealth.sqliteHealthy ? '#34d399' : '#ef4444'}>
                SQLite {portfolioRuntimeHealth.sqliteHealthy ? 'healthy' : 'critical'}
              </Tag>
              <Tag color={portfolioRuntimeHealth.decision?.largeBacktestPersistenceAllowed ? '#34d399' : '#fbbf24'}>
                Operation 持久化 {portfolioRuntimeHealth.decision?.largeBacktestPersistenceAllowed ? '允许' : '阻断'}
              </Tag>
            </div>
            <div className="text-gray-300">
              {portfolioRuntimeHealth.decision?.reason || '运行时健康由后端统一闸门判断。'}
            </div>
          </div>
        )}
        {portfolioBacktestOperation?.status === 'blocked' && (
          <div className="mt-4 rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">
            投资组合策略回测任务已被运行时健康检查阻断：
            {(portfolioBacktestOperation.blockedReasons || []).join(', ') || 'runtime health blocked'}。
            当前只能进行非持久化研究或修复数据库健康后重试。
          </div>
        )}
        {portfolioTemplates.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2 text-xs text-gray-400">
            <span>可用模板：</span>
            {portfolioTemplates.map((template) => <Tag key={template.strategyId} color="#64748b">{template.displayName}</Tag>)}
          </div>
        )}
        </>}
        {!isSavedRun && (
          <PortfolioBacktestSummaryCard
            result={portfolioBacktestResult}
            selectedStrategyCount={selectedPortfolioStrategyIds.length}
            selectedStrategyNames={selectedTemplates.map((template: any) => template.displayName || template.strategyId)}
            gateStatus={portfolioGateSummary.status}
            gateDescription={portfolioGateSummary.description}
          />
        )}
        {portfolioBacktestResult && (
          <div id="portfolio-backtest-result" className="mt-5 space-y-4">
            <section className="rounded-lg border border-sky-400/30 bg-sky-500/10 p-4" data-testid="selected-portfolio-results">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><div className="font-semibold text-white">本次所选策略绩效</div><div className="mt-1 text-xs text-slate-300">按运行选择逐项核对；数据不足会保留实际状态，不会从结果中隐藏。</div></div>
                <Tag color={(portfolioBacktestResult.strategies || []).some((item: any) => item.definition?.strategyId === 'current_holdings_buy_and_hold') ? '#34d399' : '#ef4444'}>
                  {isSavedRun ? '该次历史运行的持仓对照' : '当前真实持仓'} {(portfolioBacktestResult.strategies || []).some((item: any) => item.definition?.strategyId === 'current_holdings_buy_and_hold') ? '已返回' : '未返回'}
                </Tag>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {selectedPortfolioStrategyIds.map((strategyId) => {
                  const result = (portfolioBacktestResult.strategies || []).find((item: any) => item.definition?.strategyId === strategyId)
                  const template = portfolioTemplates.find((item: any) => item.strategyId === strategyId)
                  return <div key={strategyId} className={`rounded-md border p-3 ${strategyId === 'current_holdings_buy_and_hold' ? 'border-sky-400 bg-sky-950/30' : 'border-white/10 bg-black/10'}`}>
                    <div className="flex items-center justify-between gap-2"><strong className="text-sm text-white">{result?.definition?.displayName || template?.displayName || strategyId}</strong><Tag color={result ? result.status === 'completed' ? '#34d399' : '#fbbf24' : '#ef4444'}>{result?.status || '未返回'}</Tag></div>
                    <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-slate-300"><span>总收益</span><span className="text-right">{result?.metrics?.totalReturnPercent == null ? '--' : `${Number(result.metrics.totalReturnPercent).toFixed(2)}%`}</span><span>最大回撤</span><span className="text-right">{result?.metrics?.maxDrawdownPercent == null ? '--' : `${Number(result.metrics.maxDrawdownPercent).toFixed(2)}%`}</span><span>曲线点数</span><span className="text-right">{result?.equityCurve?.length || 0}</span></div>
                  </div>
                })}
              </div>
              <div className="mt-4"><PortfolioCurveChart strategies={portfolioBacktestResult.strategies || []} /></div>
            </section>
            <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Tag color={portfolioGateSummary.color}>{portfolioGateSummary.status}</Tag>
                {isSavedRun ? <Tag color="#38bdf8">只读档案</Tag> : <>
                  <Tag color="#38bdf8">允许 RESEARCH / OBSERVE / COMPARE / PLAN_DRAFT</Tag>
                  <Tag color="#ef4444">禁止 ADD / REDUCE / ORDER_CREATE / AUTO_TRADE</Tag>
                </>}
              </div>
              <div className="text-sm text-gray-300">{portfolioGateSummary.description}</div>
            </div>
            <FixedRuleStudyPanel
              study={portfolioBacktestResult.fixedRuleStudy}
              userId={portfolioBacktestParams.userId || 'default'}
              onStartDateSelected={(startDate) => setPortfolioBacktestParams((previous) => ({ ...previous, startDate }))}
              experienceMode={experienceMode}
              readOnly={isSavedRun}
            />
            {!portfolioBacktestResult.fixedRuleStudy && <ClassicPortfolioStudyPanel study={portfolioBacktestResult.classicPortfolioStudy} />}
            {portfolioBacktestResult.readinessSummary && (
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                <div className="mb-2 flex flex-wrap gap-2">
                  <Tag color={portfolioBacktestResult.readinessSummary.researchReady ? '#34d399' : '#ef4444'}>研究 {portfolioBacktestResult.readinessSummary.researchReady ? 'ready' : 'blocked'}</Tag>
                  <Tag color={portfolioBacktestResult.readinessSummary.formalReviewReady ? '#34d399' : '#fbbf24'}>正式评审 {portfolioBacktestResult.readinessSummary.formalReviewReady ? 'ready' : 'blocked'}</Tag>
                  <Tag color={portfolioBacktestResult.readinessSummary.manualDraftReady ? '#34d399' : '#fbbf24'}>{isSavedRun ? '该次历史运行的' : ''}人工计划草案 {portfolioBacktestResult.readinessSummary.manualDraftReady ? 'ready' : 'blocked'}</Tag>
                  <Tag color={portfolioBacktestResult.readinessSummary.formalTradingEligible ? '#34d399' : '#ef4444'}>{isSavedRun ? '该次历史运行的' : ''}正式交易资格 {portfolioBacktestResult.readinessSummary.formalTradingEligible ? '满足' : '不满足'}</Tag>
                  {!isSavedRun && <>
                    <Tag color="#ef4444">formalTradingUnlocked=false</Tag>
                    <Tag color="#ef4444">autoTradeUnlocked=false</Tag>
                  </>}
                </div>
                {!isSavedRun && <div className="text-gray-300">{portfolioBacktestResult.readinessSummary.statusMessage}</div>}
                {(portfolioBacktestResult.readinessSummary.blockers || []).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {portfolioBacktestResult.readinessSummary.blockers.slice(0, 10).map((blocker: string) => <Tag key={blocker} color="#ef4444">{blocker}</Tag>)}
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Tag color="#34d399">{portfolioBacktestResult.schemaVersion}</Tag>
              <Tag color={portfolioBacktestResult.formalReviewReadiness?.ready ? '#34d399' : '#ef4444'}>
                formal-review {portfolioBacktestResult.formalReviewReadiness?.ready ? 'ready' : 'blocked'}
              </Tag>
              <Tag color={portfolioBacktestResult.dataGradeAudit?.status === 'passed' ? '#34d399' : '#fbbf24'}>
                数据等级 {portfolioBacktestResult.dataGradeAudit?.aggregateGrade || 'unknown'}
              </Tag>
              <Tag color={portfolioBacktestResult.modelEffectiveness?.status === 'passed' ? '#34d399' : portfolioBacktestResult.modelEffectiveness?.status === 'failed' ? '#ef4444' : '#fbbf24'}>
                模型有效性 {portfolioBacktestResult.modelEffectiveness?.status || 'unknown'}
              </Tag>
              <Tag color="#ef4444">
                {isSavedRun ? '历史证据' : '正式交易未解锁'}
              </Tag>
              {!isSavedRun && portfolioBacktestResult.allowedActions?.map((action: string) => <Tag key={action} color="#38bdf8">{action}</Tag>)}
              {portfolioBacktestResult.prohibitedActions?.map((action: string) => <Tag key={action} color="#ef4444">禁止 {action}</Tag>)}
              <Tag color={portfolioBacktestResult.notTradingAdvice ? '#fbbf24' : '#ef4444'}>
                {portfolioBacktestResult.notTradingAdvice ? '非交易建议' : '风险：交易建议标记异常'}
              </Tag>
            </div>
            {experienceMode === 'expert' && portfolioBacktestResult.formalReviewReadiness && (
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                <div className="mb-2 flex flex-wrap gap-2">
                  <Tag color={portfolioBacktestResult.formalReviewReadiness.status === 'passed' ? '#34d399' : '#ef4444'}>
                    Formal Review {portfolioBacktestResult.formalReviewReadiness.status}
                  </Tag>
                  <Tag color={portfolioBacktestResult.formalReviewReadiness.tradeConstraintCoverage?.status === 'passed' ? '#34d399' : '#ef4444'}>
                    交易约束 {portfolioBacktestResult.formalReviewReadiness.tradeConstraintCoverage?.coveragePercent ?? 0}%
                  </Tag>
                  <Tag color={portfolioBacktestResult.formalReviewReadiness.dividendReturnCoverage?.status === 'passed' ? '#34d399' : '#ef4444'}>
                    分红覆盖 {portfolioBacktestResult.formalReviewReadiness.dividendReturnCoverage?.coveragePercent ?? 0}%
                  </Tag>
                </div>
                <div className="text-gray-300">
                  Benchmark 状态：{Object.entries(portfolioBacktestResult.formalReviewReadiness.benchmarkStatuses || {}).map(([id, status]) => `${id}=${status}`).join('；') || '--'}
                </div>
                {(portfolioBacktestResult.formalReviewReadiness.blockers || []).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {portfolioBacktestResult.formalReviewReadiness.blockers.map((blocker: string) => <Tag key={blocker} color="#ef4444">{blocker}</Tag>)}
                  </div>
                )}
              </div>
            )}
            {portfolioBacktestResult.formalTradingUnlockChecklist && (
              <div className="rounded-lg border border-red-400/20 bg-red-500/10 p-3 text-sm">
                <div className="mb-2 flex flex-wrap gap-2">
                  <Tag color="#ef4444">{isSavedRun ? '该次历史运行的' : ''}正式交易解锁清单 {portfolioBacktestResult.formalTradingUnlockChecklist.status}</Tag>
                  <Tag color={portfolioBacktestResult.formalTradingUnlockChecklist.modelEffectivenessReviewed ? '#34d399' : '#fbbf24'}>
                    模型复核 {portfolioBacktestResult.formalTradingUnlockChecklist.modelEffectivenessReviewed ? '通过' : '未通过'}
                  </Tag>
                  <Tag color={portfolioBacktestResult.formalTradingUnlockChecklist.tradeConstraintsReviewed ? '#34d399' : '#fbbf24'}>
                    交易约束 {portfolioBacktestResult.formalTradingUnlockChecklist.tradeConstraintsReviewed ? '通过' : '未通过'}
                  </Tag>
                  <Tag color={portfolioBacktestResult.formalTradingUnlockChecklist.humanReviewerConfirmed ? '#34d399' : '#ef4444'}>
                    人工确认 {portfolioBacktestResult.formalTradingUnlockChecklist.humanReviewerConfirmed ? '完成' : '未完成'}
                  </Tag>
                  <Tag color="#ef4444">AUTO_TRADE 禁止</Tag>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(portfolioBacktestResult.formalTradingUnlockChecklist.blockers || []).map((blocker: string) => (
                    <Tag key={blocker} color="#ef4444">{blocker}</Tag>
                  ))}
                </div>
              </div>
            )}
            {experienceMode === 'expert' && (portfolioBacktestResult.executionIsolationAudit || portfolioBacktestResult.releaseGateAudit) && (
              <div className="grid gap-3 lg:grid-cols-2">
                {portfolioBacktestResult.executionIsolationAudit && (
                  <div className="rounded-lg border border-sky-400/20 bg-sky-500/10 p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color="#38bdf8">纸面/沙盒隔离 {portfolioBacktestResult.executionIsolationAudit.status}</Tag>
                      <Tag color={portfolioBacktestResult.executionIsolationAudit.paperTradingReady ? '#34d399' : '#fbbf24'}>
                        纸面复核 {portfolioBacktestResult.executionIsolationAudit.paperTradingReady ? 'ready' : 'blocked'}
                      </Tag>
                      <Tag color="#ef4444">生产适配器 {String(portfolioBacktestResult.executionIsolationAudit.productionAdapterEnabled)}</Tag>
                      <Tag color="#ef4444">真实持仓变更 {String(portfolioBacktestResult.executionIsolationAudit.realPositionMutationAllowed)}</Tag>
                      <Tag color="#ef4444">ORDER_CREATE {String(portfolioBacktestResult.executionIsolationAudit.orderCreateAllowed)}</Tag>
                    </div>
                    <div className="text-gray-300">
                      已生成 {(portfolioBacktestResult.paperOrderIntents || []).length} 条纸面复核意图；这些意图只用于人工检查，不会提交订单或修改真实持仓。
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(portfolioBacktestResult.executionIsolationAudit.blockers || []).slice(0, 8).map((blocker: string) => (
                        <Tag key={blocker} color="#ef4444">{blocker}</Tag>
                      ))}
                    </div>
                  </div>
                )}
                {portfolioBacktestResult.releaseGateAudit && (
                  <div className="rounded-lg border border-red-400/20 bg-red-500/10 p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color="#ef4444">Release Gate {portfolioBacktestResult.releaseGateAudit.status}</Tag>
                      <Tag color="#ef4444">canCreateOrder={String(portfolioBacktestResult.releaseGateAudit.canCreateOrder)}</Tag>
                      <Tag color="#ef4444">formalTradingUnlocked={String(portfolioBacktestResult.releaseGateAudit.formalTradingUnlocked)}</Tag>
                      <Tag color="#ef4444">autoTradeUnlocked={String(portfolioBacktestResult.releaseGateAudit.autoTradeUnlocked)}</Tag>
                    </div>
                    <div className="text-gray-300">
                      {isSavedRun ? '该次历史运行的交易放行检查。' : 'Release Gate 用于列明正式交易放行前的缺口；当前仍是正式交易前置评审，不代表交易已可用。'}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(portfolioBacktestResult.releaseGateAudit.checks || []).slice(0, 9).map((check: any) => (
                        <Tag key={check.id} color={check.status === 'passed' ? '#34d399' : '#ef4444'}>
                          {check.id}:{check.status}
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            {experienceMode === 'expert' && (portfolioBacktestResult.longHorizonDataCoverageAudit
              || portfolioBacktestResult.multiPeriodBacktestResult
              || portfolioBacktestResult.dividendTotalReturnAudit) && (
              <div className="grid gap-3 xl:grid-cols-3">
                {portfolioBacktestResult.longHorizonDataCoverageAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.longHorizonDataCoverageAudit.longHorizonRealDataBacktestReady ? '#34d399' : '#ef4444'}>
                        长周期真实数据 {portfolioBacktestResult.longHorizonDataCoverageAudit.status}
                      </Tag>
                      <Tag color="#ef4444">
                        ready={String(portfolioBacktestResult.longHorizonDataCoverageAudit.longHorizonRealDataBacktestReady)}
                      </Tag>
                    </div>
                    <div className="space-y-1 text-gray-300">
                      {(portfolioBacktestResult.longHorizonDataCoverageAudit.periods || []).map((period: any) => (
                        <div key={period.periodId} className="rounded-md bg-white/5 p-2">
                          <div className="flex justify-between gap-2">
                            <span>{period.label}</span>
                            <span>{period.coveragePercent}% / {period.comparableStrategyCount} 策略</span>
                          </div>
                          <div className="mt-1 text-xs text-gray-500">
                            {period.requestedStartDate} 至 {period.requestedEndDate}，交易日 {period.availableTradingDays}/{period.requiredTradingDays}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {portfolioBacktestResult.multiPeriodBacktestResult && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.multiPeriodBacktestResult.status === 'passed' ? '#34d399' : '#fbbf24'}>
                        多区间回测 {portfolioBacktestResult.multiPeriodBacktestResult.status}
                      </Tag>
                    </div>
                    <div className="space-y-1 text-gray-300">
                      {(portfolioBacktestResult.multiPeriodBacktestResult.periods || []).map((period: any) => (
                        <div key={period.periodId} className="rounded-md bg-white/5 p-2">
                          <div className="flex justify-between gap-2">
                            <span>{period.label}</span>
                            <span>{period.completedStrategyCount}/{period.strategyCount} completed</span>
                          </div>
                          <div className="mt-1 text-xs text-gray-500">
                            {period.requestedStartDate} 至 {period.requestedEndDate}，覆盖率 {period.coveragePercent}%
                          </div>
                          <div className="mt-1 space-y-1 text-xs text-gray-400">
                            {(period.strategySummaries || []).slice(0, 3).map((strategy: any) => (
                              <div key={strategy.strategyId} className="flex justify-between gap-2">
                                <span className="truncate">{strategy.strategyId}</span>
                                <span className="shrink-0">{strategy.totalReturnPercent ?? 'NA'}% / {strategy.equityCurvePoints} 点</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    {(portfolioBacktestResult.multiPeriodBacktestResult.blockers || []).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(portfolioBacktestResult.multiPeriodBacktestResult.blockers || []).slice(0, 5).map((blocker: string) => (
                          <Tag key={blocker} color="#fbbf24">{blocker}</Tag>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {portfolioBacktestResult.dividendTotalReturnAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.dividendTotalReturnAudit.status === 'passed' ? '#34d399' : '#fbbf24'}>
                        分红总回报 {portfolioBacktestResult.dividendTotalReturnAudit.status}
                      </Tag>
                      <Tag color="#38bdf8">{portfolioBacktestResult.dividendTotalReturnAudit.mode}</Tag>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-gray-300">
                      <span>覆盖策略</span><span className="text-right">{portfolioBacktestResult.dividendTotalReturnAudit.coveredStrategyCount}/{portfolioBacktestResult.dividendTotalReturnAudit.strategyCount}</span>
                      <span>覆盖率</span><span className="text-right">{portfolioBacktestResult.dividendTotalReturnAudit.coveragePercent}%</span>
                      <span>分红贡献</span><span className="text-right">{String(portfolioBacktestResult.dividendTotalReturnAudit.dividendContributionAvailable)}</span>
                      <span>成本拖累</span><span className="text-right">{String(portfolioBacktestResult.dividendTotalReturnAudit.costDragAvailable)}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
            {experienceMode === 'expert' && (portfolioBacktestResult.dataGovernanceAudit
              || portfolioBacktestResult.benchmarkQualificationAudit
              || portfolioBacktestResult.formalValidationAudit
              || portfolioBacktestResult.manualSignoffAudit) && (
              <div className="grid gap-3 xl:grid-cols-4">
                {portfolioBacktestResult.dataGovernanceAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.dataGovernanceAudit.status === 'passed' ? '#34d399' : '#ef4444'}>
                        数据治理 {portfolioBacktestResult.dataGovernanceAudit.status}
                      </Tag>
                      <Tag color="#fbbf24">字段 {portfolioBacktestResult.dataGovernanceAudit.items?.length || 0}</Tag>
                    </div>
                    <div className="space-y-1 text-gray-300">
                      {(portfolioBacktestResult.dataGovernanceAudit.items || []).slice(0, 4).map((item: any) => (
                        <div key={item.fieldId} className="rounded border border-white/5 bg-white/[0.03] px-2 py-1">
                          <div className="flex justify-between gap-2">
                            <span>{item.scope}</span>
                            <span>{item.providerClass || 'unknown'}</span>
                          </div>
                          <div className="mt-0.5 flex justify-between gap-2 text-xs text-gray-400">
                            <span>{item.crossCheckStatus}</span>
                            <span>{item.coveragePercent}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {portfolioBacktestResult.benchmarkQualificationAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.benchmarkQualificationAudit.canSupportFormalReview ? '#34d399' : '#ef4444'}>
                        Benchmark 评审 {String(portfolioBacktestResult.benchmarkQualificationAudit.canSupportFormalReview)}
                      </Tag>
                      <Tag color={portfolioBacktestResult.benchmarkQualificationAudit.canSupportFormalTrading ? '#34d399' : '#ef4444'}>
                        正式交易基准 {String(portfolioBacktestResult.benchmarkQualificationAudit.canSupportFormalTrading)}
                      </Tag>
                    </div>
                    <div className="text-gray-300">
                      免费源 total-return：{String(portfolioBacktestResult.benchmarkQualificationAudit.hasFreeSourceTotalReturn)}；官方授权：{String(portfolioBacktestResult.benchmarkQualificationAudit.hasFormalTotalReturn)}
                    </div>
                  </div>
                )}
                {portfolioBacktestResult.formalValidationAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.formalValidationAudit.status === 'passed' ? '#34d399' : portfolioBacktestResult.formalValidationAudit.status === 'failed' ? '#ef4444' : '#fbbf24'}>
                        Formal Validation {portfolioBacktestResult.formalValidationAudit.status}
                      </Tag>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-gray-300">
                      <span>passed</span><span className="text-right">{portfolioBacktestResult.formalValidationAudit.passedStrategies}</span>
                      <span>warning</span><span className="text-right">{portfolioBacktestResult.formalValidationAudit.warningStrategies}</span>
                      <span>insufficient</span><span className="text-right">{portfolioBacktestResult.formalValidationAudit.insufficientStrategies}</span>
                      <span>failed</span><span className="text-right">{portfolioBacktestResult.formalValidationAudit.failedStrategies}</span>
                    </div>
                  </div>
                )}
                {portfolioBacktestResult.manualSignoffAudit && (
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Tag color={portfolioBacktestResult.manualSignoffAudit.allRequiredSignedOff ? '#34d399' : '#ef4444'}>
                        人工签核 {portfolioBacktestResult.manualSignoffAudit.status}
                      </Tag>
                      <Tag color="#ef4444">canCreateOrder={String(portfolioBacktestResult.manualSignoffAudit.canCreateOrder)}</Tag>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(portfolioBacktestResult.manualSignoffAudit.records || []).map((record: any) => (
                        <Tag key={record.role} color={record.status === 'recorded' ? '#34d399' : '#ef4444'}>
                          {record.role}:{record.status}
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            {isSavedRun ? (
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm text-gray-300">历史复核区仅供查看，复核审计写入不可用。</div>
            ) : (
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-3 text-sm">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Tag color="#38bdf8">人工计划复核记录</Tag>
                  <Tag color="#ef4444">不创建订单</Tag>
                  <Tag color="#ef4444">formalTargetWeight 0%</Tag>
                  <Button size="small" loading={portfolioManualReviewLoading} onClick={handleSavePortfolioManualReview}>
                    记录复核审计
                  </Button>
                </div>
                <div className="text-gray-300">
                  该操作只保存人工计划草案复核记录，用于审计追溯；不会生成 ADD、REDUCE、ORDER_CREATE 或 AUTO_TRADE。
                </div>
                {portfolioManualReview && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    <Tag color="#34d399">{portfolioManualReview.status}</Tag>
                    <Tag color="#ef4444">canCreateOrder={String(portfolioManualReview.canCreateOrder)}</Tag>
                    <Tag color="#ef4444">autoTrade={String(portfolioManualReview.autoTradeUnlocked)}</Tag>
                    {(portfolioManualReview.review?.blockedReasons || []).slice(0, 6).map((reason: string) => <Tag key={reason} color="#ef4444">{reason}</Tag>)}
                  </div>
                )}
              </div>
            )}
            <div className="grid gap-3 xl:grid-cols-3">
              {(portfolioBacktestResult.strategies || []).map((strategy: any) => (
                <div key={strategy.definition?.strategyId} className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <div className="font-semibold text-white">{strategy.definition?.displayName || strategy.definition?.strategyId}</div>
                    <Tag color={strategy.status === 'completed' ? '#34d399' : strategy.status === 'partial' ? '#fbbf24' : '#ef4444'}>{strategy.status}</Tag>
                  </div>
                  <StrategyComparisonExplainer strategy={strategy} />
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div className="text-gray-400">总收益</div>
                    <div className="text-right text-white">{formatPercent(strategy.metrics?.totalReturnPercent)}</div>
                    <div className="text-gray-400">价格收益</div>
                    <div className="text-right text-white">{strategy.metrics?.priceOnlyReturnPercent == null ? '--' : formatPercent(strategy.metrics.priceOnlyReturnPercent)}</div>
                    <div className="text-gray-400">年化</div>
                    <div className="text-right text-white">{formatPercent(strategy.metrics?.annualizedReturnPercent)}</div>
                    <div className="text-gray-400">最大回撤</div>
                    <div className="text-right text-white">{formatPercent(strategy.metrics?.maxDrawdownPercent)}</div>
                    <div className="text-gray-400">夏普</div>
                    <div className="text-right text-white">{strategy.metrics?.sharpe == null ? '--' : strategy.metrics.sharpe.toFixed(2)}</div>
                    <div className="text-gray-400">价格覆盖</div>
                    <div className="text-right text-white">{formatPercent(strategy.dataCoverage?.priceCoveragePercent)}</div>
                    <div className="text-gray-400">分红贡献</div>
                    <div className="text-right text-white">{strategy.metrics?.dividendContributionPercent == null ? '--' : formatPercent(strategy.metrics.dividendContributionPercent)}</div>
                    <div className="text-gray-400">成本拖累</div>
                    <div className="text-right text-white">{strategy.metrics?.costDragPercent == null ? '--' : formatPercent(-strategy.metrics.costDragPercent)}</div>
                    <div className="text-gray-400">Benchmark</div>
                    <div className="text-right text-white">{strategy.metrics?.benchmarkReturnPercent == null ? '--' : formatPercent(strategy.metrics.benchmarkReturnPercent)}</div>
                    <div className="text-gray-400">超额收益</div>
                    <div className="text-right text-white">{strategy.metrics?.excessReturnPercent == null ? '--' : formatPercent(strategy.metrics.excessReturnPercent)}</div>
                    <div className="text-gray-400">Formal Review</div>
                    <div className="text-right text-white">{strategy.formalReviewReadiness?.status || '--'}</div>
                    <div className="text-gray-400">数据等级</div>
                    <div className="text-right text-white">{strategy.dataGradeAudit?.aggregateGrade || '--'}</div>
                    <div className="text-gray-400">模型有效性</div>
                    <div className="text-right text-white">{strategy.modelEffectiveness?.status || '--'}</div>
                    <div className="text-gray-400">{isSavedRun ? '该次历史运行的草案' : '草案'}</div>
                    <div className="text-right text-white">{strategy.manualPlanDraft?.status || '--'}</div>
                    <div className="text-gray-400">正式目标仓位</div>
                    <div className="text-right text-white">{strategy.manualPlanDraft?.formalTargetWeightPercent ?? 0}%</div>
                  </div>
                  {strategy.manualPlanDraft && (
                    <div className="mt-3 rounded border border-white/10 bg-black/20 p-2 text-xs text-gray-300">
                      <div className="mb-1 flex flex-wrap gap-1">
                        {!isSavedRun && (strategy.manualPlanDraft.suggestedActionTypes || []).map((action: string) => (
                          <Tag key={action} color="#38bdf8">{action}</Tag>
                        ))}
                        <Tag color="#ef4444">formalTargetWeight 0%</Tag>
                      </div>
                      {(strategy.manualPlanDraft.blockedReasons || []).slice(0, 8).map((reason: string) => (
                        <Tag key={reason} color="#ef4444">{reason}</Tag>
                      ))}
                    </div>
                  )}
                  {strategy.modelEffectiveness?.failureTaxonomy?.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1">
                      {strategy.modelEffectiveness.failureTaxonomy.slice(0, 8).map((reason: string) => <Tag key={reason} color="#fbbf24">{reason}</Tag>)}
                    </div>
                  )}
                  {(strategy.blockedReasons || []).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1">
                      {strategy.blockedReasons.map((reason: string) => <Tag key={reason} color="#ef4444">{reason}</Tag>)}
                    </div>
                  )}
                  {strategy.definition?.snapshot && (
                    <div className="mt-3 rounded border border-white/10 bg-black/20 p-2 text-xs text-gray-300">
                      <div>快照来源：{strategy.definition.snapshot.source}</div>
                      {strategy.definition.snapshot.tradeDate && <div>交易日：{strategy.definition.snapshot.tradeDate}</div>}
                      {strategy.definition.snapshot.selectedCandidateCount != null && (
                        <div>入篮标的：{strategy.definition.snapshot.selectedCandidateCount} / 候选 {strategy.definition.snapshot.candidateCount ?? '--'}</div>
                      )}
                      {strategy.definition?.strategyId === 'dividend_low_vol_basket'
                        && (strategy.definition.snapshot.selectedCandidateCount ?? 0) < 3 && (
                        <div className="mt-1 text-yellow-200">
                          当前红利低波入篮数量低于最小 3 只要求，保持 insufficient，不展示完成曲线。
                        </div>
                      )}
                      {strategy.definition.snapshot.weightPolicy && <div>权重规则：{strategy.definition.snapshot.weightPolicy}</div>}
                      {Array.isArray(strategy.definition.snapshot.evidenceRefs) && (
                        <div>证据引用：{strategy.definition.snapshot.evidenceRefs.length} 条</div>
                      )}
                    </div>
                  )}
                  {(strategy.warnings || []).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1">
                      {strategy.warnings.map((warning: string) => <Tag key={warning} color="#fbbf24">{warning}</Tag>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
          ),
        }]}
      />
      </div>}
      {workspaceMode === 'review' && <div className="space-y-6" data-testid="scenario-review-workspace">
      <GridReplayPanel />
      <Card title={<span className="text-slate-950">选择证据口径并复盘</span>} className="border-slate-200 bg-white">
        <Form form={form} layout="vertical" className="grid gap-4 lg:grid-cols-4">
          <Form.Item name="scenarioSourceType" label="复盘来源" initialValue="advice" className="mb-0">
            <Segmented
              data-testid="scenario-source-type"
              block
              options={[{ label: '历史建议', value: 'advice' }, { label: '冻结网格策略', value: 'grid_plan' }]}
              onChange={(value) => {
                form.setFieldValue('scenarioSourceType', value)
                if (value === 'advice') form.setFieldValue('replayMode', 'saved_advice_replay')
                else form.setFieldValue('replayMode', 'point_in_time_simulation')
                setScenarioComparison(null)
              }}
            />
          </Form.Item>
          <Form.Item name="replayMode" label="计算口径" initialValue="saved_advice_replay" className="mb-0">
            <Select
              data-testid="scenario-replay-mode"
              options={[
                { value: 'saved_advice_replay', label: '保存结果回放', disabled: scenarioSourceType === 'grid_plan' },
                { value: 'point_in_time_simulation', label: '冻结策略逐日模拟', disabled: scenarioSourceType === 'advice' },
              ]}
            />
          </Form.Item>
          {scenarioSourceType === 'advice' ? <Form.Item name="adviceId" label="选择历史建议" rules={[{ required: true, message: '请选择一条历史建议' }]} className="lg:col-span-2 mb-0">
            <Select
              data-testid="advice-replay-source"
              showSearch
              loading={adviceSummariesLoading}
              optionFilterProp="label"
              placeholder="按日期、账户或摘要选择建议"
              notFoundContent={adviceSummariesLoading ? '正在读取历史建议...' : '暂无可用历史建议'}
              options={adviceSummaries.map((advice) => ({
                value: advice.adviceId,
                label: `${dayjs(advice.generatedAt).format('YYYY-MM-DD HH:mm')} · ${advice.accountLabels.join('+') || advice.scope} · ${advice.summaryText} · 可回测动作 ${advice.executableActionCount}`,
                disabled: !advice.backtestEligible,
              }))}
            />
          </Form.Item> : <Form.Item name="pointInTimeSourceId" label="选择冻结策略版本" rules={[{ required: true, message: '请选择冻结策略版本' }]} className="lg:col-span-2 mb-0">
            <Select
              data-testid="point-in-time-source"
              showSearch
              loading={pointInTimeSourcesLoading}
              optionFilterProp="label"
              placeholder="选择带冻结版本的网格计划"
              notFoundContent={pointInTimeSourcesLoading ? '正在读取冻结策略...' : '暂无具备真实 OHLC 的冻结策略'}
              onChange={(value) => {
                const source = pointInTimeSources.find((item) => item.sourceId === value)
                if (source?.observedFrom && source.observedThrough) form.setFieldValue('range', [dayjs(source.observedFrom), dayjs(source.observedThrough)])
                setScenarioComparison(null)
              }}
              options={pointInTimeSources.map((source) => ({
                value: source.sourceId,
                label: `${source.name} ${source.symbol} · ${source.strategyName} · ${source.strategySchemaVersion}`,
                disabled: !source.supported || source.blockers.length > 0,
              }))}
            />
          </Form.Item>}
          <Form.Item name="initialCapital" label="初始资金" initialValue={100000} className="mb-0">
            <InputNumber min={1000} step={1000} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="操作" className="mb-0 flex items-end">
            <div className="flex flex-wrap gap-2">
              <Button data-testid="run-scenario-comparison" type="primary" icon={<PlayCircleOutlined />} onClick={handleRunScenarioComparison} loading={scenarioComparisonLoading}>
                {scenarioReplayMode === 'point_in_time_simulation' ? '运行逐日模拟' : '运行三场景复盘'}
              </Button>
              {experienceMode === 'expert' && scenarioSourceType === 'advice' && (
                <Button onClick={handleRunFromAdvice} loading={submitting}>运行持久化专家回测</Button>
              )}
            </div>
          </Form.Item>
          <Form.Item name="range" label="回测区间" className="lg:col-span-2 mb-0">
            <RangePicker style={{ width: '100%' }} />
          </Form.Item>
          <div className="lg:col-span-2 self-end rounded-md border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600">
            {scenarioSourceType === 'grid_plan'
              ? '逐日模拟每天只读取当日及此前已完成 K 线。若冻结版本晚于回测起点，页面会明确标记为“当前策略回套历史”，不会冒充历史真实建议。'
              : '保存结果回放只复核当时已落盘的建议，不会用后来行情重新生成建议。'}
          </div>
        </Form>

        {latestRun && (
          <div className="mt-4 rounded-lg border border-white/10 bg-[#0f172a99] p-4">
            <div className="flex flex-wrap gap-2 mb-3">
              <Tag color="#34d399">{latestRun.status}</Tag>
              <Tag color="#818cf8">Backtest {latestRun.backtestId.slice(0, 8)}</Tag>
              <Tag color="#a78bfa">Strategy {latestRun.strategyId.slice(0, 8)}</Tag>
              <Tag color="#38bdf8">Advice {latestRun.adviceId.slice(0, 8)}</Tag>
            </div>
            <div className="text-sm text-gray-300">
              标的 {latestRun.symbols.join(', ')} · 区间 {latestRun.startDate} ~ {latestRun.endDate} · 初始资金 {latestRun.initialCapital}
            </div>
          </div>
        )}

        {backtestOperation && !latestRun && (
          <div className="mt-4 rounded-lg border border-white/10 bg-[#0f172a99] p-4">
            <div className="flex flex-wrap gap-2 mb-3">
              <Tag color={backtestOperation.status === 'failed' ? '#f87171' : backtestOperation.status === 'completed' ? '#34d399' : '#818cf8'}>
                {backtestOperation.status}
              </Tag>
              <Tag color="#38bdf8">Operation {backtestOperation.id.slice(0, 8)}</Tag>
              {typeof backtestOperation.progressPct === 'number' && (
                <Tag color="#a78bfa">进度 {backtestOperation.progressPct}%</Tag>
              )}
            </div>
            <div className="text-sm text-gray-300">
              {backtestOperation.status === 'partial'
                ? '任务只完成了一部分；下面的结果只覆盖已完成的部分，原因见任务中心。'
                : backtestOperation.status === 'blocked' || backtestOperation.status === 'expired'
                  ? '任务没有完成；阻断原因见任务中心。'
                  : '正在创建回测任务并接入任务中心。'}
              {backtestOperation.progressMessage ? ` ${backtestOperation.progressMessage}` : ''}
              {backtestOperation.error?.message ? ` 错误：${backtestOperation.error.message}` : ''}
            </div>
          </div>
        )}
      </Card>

      {scenarioComparison && (
        <Card
          data-testid="scenario-comparison-result"
          title={<span className="text-primary">按建议、不执行与实际持仓</span>}
          className="bg-white border-slate-200"
        >
          {scenarioComparison.status === 'insufficient' ? (
            <Alert
              type="warning"
              showIcon
              message="当前证据不足，未生成比较曲线"
              description={scenarioComparison.blockedReasons.join('；') || '缺少共同交易日或真实数据证据。'}
            />
          ) : (
            <div className="space-y-5 text-slate-700">
              <div className="grid gap-3 md:grid-cols-3">
                {scenarioComparison.scenarios.map((scenario) => (
                  <section key={scenario.id} className="rounded-md border border-slate-200 bg-slate-50 p-4">
                    <div className="text-sm font-semibold text-slate-900">{scenario.label}</div>
                    <div className={`mt-2 text-2xl font-semibold ${(scenario.metrics.totalReturnPercent || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {scenario.metrics.totalReturnPercent == null ? '--' : formatPercent(scenario.metrics.totalReturnPercent)}
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      最大回撤 {scenario.metrics.maxDrawdownPercent == null ? '--' : formatPercent(scenario.metrics.maxDrawdownPercent)} · 事件 {scenario.executedEvents.length}
                    </div>
                  </section>
                ))}
              </div>
              <div role="img" aria-label="按建议、不执行建议与实际交易的收益及回撤曲线">
                <ScenarioComparisonChart result={scenarioComparison} />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-md border border-slate-200 p-3 text-sm">
                  <div className="font-semibold text-slate-900">数据可信</div>
                  <div className="mt-1">行情来源：{scenarioComparison.dataHealth.providers.join('、') || '未识别'}</div>
                  <div>观察截止：{scenarioComparison.dataHealth.observedThrough || scenarioComparison.inputSnapshot.observedThrough || '--'}</div>
                  <div>真实成交核对：{scenarioComparison.dataHealth.actualTransactionReconciliation}</div>
                </div>
                <div className="rounded-md border border-slate-200 p-3 text-sm">
                  <div className="font-semibold text-slate-900">回放口径</div>
                  <div className="mt-1">建议下一可交易日：{scenarioComparison.executionAssumptions?.firstAdviceExecutionDate || '无可执行动作'}</div>
                  <div>手续费 {(scenarioComparison.executionAssumptions?.commissionRate || 0) * 100}% · 滑点 {(scenarioComparison.executionAssumptions?.slippageRate || 0) * 100}%</div>
                  <div>未闭环建议不计胜率：{scenarioComparison.adviceOutcome?.openActionCountExcludedFromWinRate ?? 0} 条</div>
                  {scenarioComparison.strategy ? <div>冻结版本：{scenarioComparison.strategy.schemaVersion} · 日决策 {scenarioComparison.dailyDecisions?.length || 0} 个</div> : null}
                </div>
              </div>
              {scenarioComparison.strategy?.historicalPolicyApplication ? (
                <Alert type="warning" showIcon message="当前策略回套历史" description="该冻结策略版本生成时间晚于回测起点。本结果用于检验固定规则在历史数据上的表现，不代表系统在当时已经给出这些建议。" />
              ) : null}
              <Alert type="info" showIcon message="研究结果不会创建订单" description="ADD、REDUCE、ORDER_CREATE、AUTO_TRADE 始终被阻断。实际交易曲线使用本地已确认成交价，三条曲线共享同一冻结快照和日期轴。" />
              <details className="rounded-md border border-slate-200 p-3 text-xs text-slate-500">
                <summary className="cursor-pointer font-medium text-slate-700">查看快照与证据引用</summary>
                <div className="mt-2 break-all">Snapshot SHA-256：{scenarioComparison.inputSnapshot.snapshotHash}</div>
                <div className="mt-2">证据 {scenarioComparison.evidenceRefs.length} 条</div>
              </details>
            </div>
          )}
        </Card>
      )}

      {experienceMode === 'expert' && <>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            id="backtest-review-report"
            title={<span className="text-primary">建议模拟 vs 实际执行</span>}
            extra={adviceDetail?.adviceId ? (
              <Button size="small" type="link" onClick={() => navigate('/operations')}>
                查看任务中心
              </Button>
            ) : undefined}
            className="bg-[#1a1a2e] border-surface-border"
          >
            {loadingAdviceDetail ? (
              <div className="text-gray-400">建议详情加载中...</div>
            ) : !executionComparison ? (
              <div className="text-gray-500">等待 advice 复盘数据</div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Tag color="#a78bfa">Advice {adviceDetail?.adviceId.slice(0, 8)}</Tag>
                  <Tag color="#38bdf8">{adviceDetail?.scope || 'portfolio'}</Tag>
                  <Tag color={adviceDetail?.riskLevel === 'high' ? '#f87171' : adviceDetail?.riskLevel === 'medium' ? '#fbbf24' : '#34d399'}>
                    风险 {adviceDetail?.riskLevel}
                  </Tag>
                  <Tag color={adviceDetail?.executionDiagnostics?.evidenceSufficiency === 'sufficient' ? '#34d399' : '#fbbf24'}>
                    {adviceDetail?.executionDiagnostics?.acceptedExecutionRate == null
                      ? '执行证据不足，暂不计算执行率'
                      : `接受后执行率 ${(adviceDetail.executionDiagnostics.acceptedExecutionRate * 100).toFixed(0)}%`}
                  </Tag>
                  <Tag color={executionComparison.periodMode === 'persisted' ? '#a78bfa' : executionComparison.periodMode === 'window' ? '#38bdf8' : '#64748b'}>
                    {executionComparison.periodMode === 'persisted' ? '持久化报告' : executionComparison.periodMode === 'window' ? '区间口径' : '静态口径'}
                  </Tag>
                </div>

                {adviceDetail?.executionDiagnostics ? (
                  <div className="rounded-lg border border-amber-300/30 bg-amber-950/20 p-4" data-testid="execution-evidence-diagnostics">
                    <div className="font-medium text-amber-100">为什么建议尚未执行</div>
                    <div className="mt-2 grid gap-2 text-sm text-gray-300 sm:grid-cols-3">
                      <span>可回测动作 {adviceDetail.executionDiagnostics.executableActionCount}</span>
                      <span>已记录人工决定 {adviceDetail.executionDiagnostics.humanDecisionRecordedCount}</span>
                      <span>有后续价格证据 {adviceDetail.executionDiagnostics.marketEvidenceAvailableCount}</span>
                      <span>触及建议价 {adviceDetail.executionDiagnostics.marketTouchedCount}</span>
                      <span>已接受 {adviceDetail.executionDiagnostics.humanAcceptedCount}</span>
                      <span>有成交记录 {adviceDetail.executionDiagnostics.executionRecordedCount}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {Object.entries(adviceDetail.executionDiagnostics.reasonBreakdown).map(([reason, count]) => (
                        <Tag key={reason} color="#fbbf24">{reason} × {count}</Tag>
                      ))}
                    </div>
                    <p className="mb-0 mt-3 text-xs leading-5 text-gray-400">这里只解释证据链，不会为了提高执行率自动调整低波动策略参数，也不会创建订单。</p>
                  </div>
                ) : null}

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                    <div className="text-xs text-gray-400 mb-2">建议模拟收益</div>
                    <div className="text-2xl text-white">
                      {executionComparison.simulatedReturnPct === null ? '--' : formatPercent(executionComparison.simulatedReturnPct)}
                    </div>
                    <div
                      className="text-sm mt-2"
                      style={{ color: executionComparison.display.simulatedPnl >= 0 ? '#34d399' : '#f87171' }}
                    >
                      {formatSignedMoney(executionComparison.display.simulatedPnl)}
                    </div>
                    <div className="text-xs text-gray-400 mt-2">
                      建议金额 {formatMoney(executionComparison.display.suggestedNotional)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                    <div className="text-xs text-gray-400 mb-2">实际执行收益</div>
                    <div className="text-2xl text-white">
                      {executionComparison.executedReturnPct === null ? '--' : formatPercent(executionComparison.executedReturnPct)}
                    </div>
                    <div
                      className="text-sm mt-2"
                      style={{ color: executionComparison.display.executedPnl >= 0 ? '#34d399' : '#f87171' }}
                    >
                      {formatSignedMoney(executionComparison.display.executedPnl)}
                    </div>
                    <div className="text-xs text-gray-400 mt-2">
                      已执行金额 {formatMoney(executionComparison.display.executedNotional)}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#111827] p-4">
                  <div className="text-xs text-gray-400 mb-2">执行偏差</div>
                  <div
                    className="text-2xl font-semibold"
                    style={{ color: executionComparison.deltaPnl >= 0 ? '#34d399' : '#f87171' }}
                  >
                    {formatSignedMoney(executionComparison.deltaPnl)}
                  </div>
                  <div className="text-xs text-gray-300 mt-2">
                    含义：实际执行浮盈亏减去建议模拟浮盈亏。正值表示实际执行优于完全按建议买入持有。
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-white/10 bg-[#111827] p-3">
                    <div className="text-xs text-gray-400">可执行动作</div>
                    <div className="text-lg text-white mt-1">{executionComparison.review.executableActions}</div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-[#111827] p-3">
                    <div className="text-xs text-gray-400">已执行动作</div>
                    <div className="text-lg text-white mt-1">{executionComparison.review.executedActions}</div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-[#111827] p-3">
                    <div className="text-xs text-gray-400">待执行动作</div>
                    <div className="text-lg text-white mt-1">{executionComparison.review.pendingActions}</div>
                  </div>
                </div>

                {(executionComparison.sellDisplay.suggestedNotional || executionComparison.sellDisplay.executedNotional) ? (
                  <div className="rounded-lg border border-white/10 bg-[#111827] p-4">
                    <div className="text-xs text-gray-400 mb-3">卖出类已实现收益对比</div>
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                        <div className="text-xs text-gray-400 mb-2">建议模拟卖出</div>
                        <div className="text-2xl text-white">
                          {executionComparison.sellDisplay.simulatedRealizedReturnPct === null
                            ? '--'
                            : formatPercent(executionComparison.sellDisplay.simulatedRealizedReturnPct)}
                        </div>
                        <div
                          className="text-sm mt-2"
                          style={{ color: executionComparison.sellDisplay.simulatedRealizedPnl >= 0 ? '#34d399' : '#f87171' }}
                        >
                          {formatSignedMoney(executionComparison.sellDisplay.simulatedRealizedPnl)}
                        </div>
                        <div className="text-xs text-gray-400 mt-2">
                          卖出金额 {formatMoney(executionComparison.sellDisplay.suggestedNotional)} · 成本 {formatMoney(executionComparison.sellDisplay.suggestedCostBasis)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                        <div className="text-xs text-gray-400 mb-2">实际执行卖出</div>
                        <div className="text-2xl text-white">
                          {executionComparison.sellDisplay.executedRealizedReturnPct === null
                            ? '--'
                            : formatPercent(executionComparison.sellDisplay.executedRealizedReturnPct)}
                        </div>
                        <div
                          className="text-sm mt-2"
                          style={{ color: executionComparison.sellDisplay.executedRealizedPnl >= 0 ? '#34d399' : '#f87171' }}
                        >
                          {formatSignedMoney(executionComparison.sellDisplay.executedRealizedPnl)}
                        </div>
                        <div className="text-xs text-gray-400 mt-2">
                          卖出金额 {formatMoney(executionComparison.sellDisplay.executedNotional)} · 成本 {formatMoney(executionComparison.sellDisplay.executedCostBasis)}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {executionComparison.review.notes.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {executionComparison.review.notes.map((note) => (
                      <Tag key={note} color="#64748b">{note}</Tag>
                    ))}
                  </div>
                )}
                {Array.isArray(backtestResult?.artifactRefs) && backtestResult.artifactRefs.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {backtestResult.artifactRefs.map((ref) => (
                      <Tag key={ref} color="#475569">{ref}</Tag>
                    ))}
                  </div>
                )}
                {loadingExecutionReview && (
                  <div className="text-xs text-gray-400">区间复盘更新中...</div>
                )}
              </div>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title={<span className="text-primary">回测结果对照</span>} className="bg-[#1a1a2e] border-surface-border">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                <div className="text-xs text-gray-400 mb-2">建议回测总收益率</div>
                <div className="text-2xl text-white">
                  {backtestResult?.metrics?.totalReturn === undefined || backtestResult?.metrics?.totalReturn === null
                    ? '--'
                    : formatPercent(backtestResult.metrics.totalReturn)}
                </div>
                <div className="text-xs text-gray-400 mt-2">
                  年化 {backtestResult?.metrics?.annualizedReturn === undefined || backtestResult?.metrics?.annualizedReturn === null
                    ? '--'
                    : formatPercent(backtestResult.metrics.annualizedReturn)}
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0f172a99] p-4">
                <div className="text-xs text-gray-400 mb-2">当前实际执行收益率</div>
                <div className="text-2xl text-white">
                  {executionComparison?.executedReturnPct === null || executionComparison?.executedReturnPct === undefined
                    ? '--'
                    : formatPercent(executionComparison.executedReturnPct)}
                </div>
                <div className="text-xs text-gray-400 mt-2">
                  当前价格静态估算
                </div>
              </div>
            </div>
            <div className="text-xs text-gray-400 mt-4 leading-6">
              回测结果代表“完全按建议快照执行”的模拟表现；实际执行收益优先使用同一回测区间的结束日价格估算，拿不到区间数据时才回退到当前静态估算。当前主要用于快速复盘偏差，不替代正式月度回测报告。
            </div>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <Card title={<span className="text-primary">建议回测交易记录</span>} className="bg-[#1a1a2e] border-surface-border">
            <div className="h-80 overflow-auto rounded-lg border border-white/10 bg-[#0f172a99] p-4">
              {loadingResult ? (
                <div className="h-full flex items-center justify-center text-gray-400">回测结果加载中...</div>
              ) : backtestResult?.trades && backtestResult.trades.length > 0 ? (
                <div className="space-y-3">
                  {backtestResult.trades.slice(0, 12).map((trade, index) => (
                    <div key={`${trade.symbol}-${index}`} className="flex items-center justify-between border-b border-white/10 pb-2 text-sm">
                      <div className="text-white">{trade.symbol}</div>
                      <div className="text-gray-300">{trade.type}</div>
                      <div className="text-gray-300">{trade.quantity}</div>
                      <div className="text-gray-300">{trade.price.toFixed(2)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-gray-500">
                  {backtestResult ? '暂无交易记录；当前接口未返回建议回测权益曲线' : '等待回测结果'}
                </div>
              )}
            </div>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title={<span className="text-primary">回测指标</span>} className="bg-[#1a1a2e] border-surface-border">
            <div className="space-y-4">
              <div className="text-gray-300">年化收益率</div>
              <div className="text-2xl text-success">{backtestResult?.metrics?.annualizedReturn?.toFixed(2) ?? '--'}%</div>
              <div className="text-gray-300">夏普比率</div>
              <div className="text-2xl text-white">{backtestResult?.metrics?.sharpeRatio?.toFixed(2) ?? '--'}</div>
              <div className="text-gray-300">最大回撤</div>
              <div className="text-2xl text-danger">-{backtestResult?.metrics?.maxDrawdown?.toFixed(2) ?? '--'}%</div>
              <div className="text-gray-300">总收益率</div>
              <div className="text-2xl text-white">{backtestResult?.metrics?.totalReturn?.toFixed(2) ?? '--'}%</div>
              <div className="text-gray-300">交易次数</div>
              <div className="text-2xl text-white">{backtestResult?.metrics?.tradesCount ?? '--'}</div>
              <div className="text-gray-300">状态</div>
              <div className="text-lg text-white">{backtestResult?.status || latestRun?.status || '--'} {typeof backtestResult?.progress === 'number' ? `(${backtestResult.progress}%)` : ''}</div>
              <div className="text-gray-300">结果来源</div>
              <div className="text-sm text-white" data-testid="backtest-result-source">
                {latestRun?.backtestId ? `Backtest ${latestRun.backtestId.slice(0, 8)}` : '尚未生成保存结果'}
              </div>
            </div>
          </Card>
        </Col>
      </Row>
      </>}
      </div>}

      {workspaceMode === 'history' && (
        <Card
          title={<span className="text-primary">策略回测历史</span>}
          extra={<Button icon={<HistoryOutlined />} loading={portfolioHistoryLoading} onClick={() => void fetchPortfolioHistory(true)}>刷新历史</Button>}
          className="bg-[#1a1a2e] border-surface-border"
          data-testid="backtest-history-workspace"
        >
          {historyCacheStale ? <div role="status" className="mb-2 text-xs text-slate-600">历史列表缓存已过期；点击刷新历史读取最新记录。</div> : null}
          <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="backtest-archived-history-entry">
            <span className="text-xs text-gray-400">封存历史来源：</span>
            <Button size="small" data-testid="backtest-archived-permanent" onClick={() => navigate('/backtest?mode=permanent-history')}>
              永久组合封存历史
            </Button>
            <Button size="small" data-testid="backtest-archived-industry-etf" onClick={() => navigate('/backtest?mode=industry-etf-history')}>
              行业ETF封存历史
            </Button>
            <Button size="small" data-testid="backtest-archived-catalog" onClick={() => navigate('/strategy-research/history')}>
              策略研究历史目录
            </Button>
            <span className="text-xs text-gray-500">封存历史是另一组已接受来源，不是全库替换。</span>
          </div>
          <div className="space-y-2">
            {portfolioHistoryError ? (
              <Alert
                type="error"
                showIcon
                message="策略回测历史暂时不可用"
                description={portfolioHistoryError}
                action={<Button size="small" onClick={() => void fetchPortfolioHistory(true)}>重新加载</Button>}
              />
            ) : portfolioHistoryLoading && portfolioRunHistory.length === 0 ? (
              <div className="py-10 text-center text-gray-500">正在读取已保存的回测...</div>
            ) : portfolioRunHistory.length === 0 ? (
              <div className="py-10 text-center text-gray-500">当前没有已保存的投资组合回测</div>
            ) : (
              <>
                {visiblePortfolioRuns.map(renderPortfolioHistoryRun)}
                {failedPortfolioRuns.length > 0 ? (
                  <Collapse
                    className="mt-3"
                    data-testid="failed-backtest-history-collapse"
                    items={[{
                      key: 'failed-runs',
                      label: `失败或中止记录（${failedPortfolioRuns.length}）`,
                      children: <div className="space-y-2">{failedPortfolioRuns.map(renderPortfolioHistoryRun)}</div>,
                    }]}
                  />
                ) : null}
              </>
            )}
          </div>
        </Card>
      )}
    </div>
  )
}

/**
 * The four backtest views.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 4 and 4.1.
 *
 * The bare `/backtest` URL no longer quietly starts the advice review. It shows the four
 * views and lets the user choose one. Every view keeps its own meaning and its own old
 * URL: the advice review, the portfolio specific backtest, the actual account
 * performance and the run history are four different kinds of material.
 */
const BacktestViewSelection: React.FC = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const views = [
    {
      key: 'research',
      title: '研究回测',
      description: '冻结假设与历史数据的模拟。含组合专属回测、红利深度回测与已接受封存历史。',
      path: '/backtest?mode=research',
      icon: <PlayCircleOutlined />,
    },
    {
      key: 'review',
      title: '建议复盘',
      description: '已保存建议、模拟执行与实际执行的关联比较。建议执行、不执行、实际分列。',
      path: '/backtest?mode=review',
      icon: <RobotOutlined />,
    },
    {
      key: 'actual',
      title: '实仓绩效',
      description: '已确认账户事实的真实成绩单。默认账户总绩效，可下钻到策略仓、持仓与事件。',
      path: '/actual-performance',
      icon: <HistoryOutlined />,
    },
    {
      key: 'history',
      title: '历史运行',
      description: '原回测与运行记录的只读检索，保留记录身份与失败记录；另有封存历史入口。',
      path: '/backtest?mode=history',
      icon: <HistoryOutlined />,
    },
  ]
  return (
    <div className="space-y-6" data-testid="backtest-view-selection">
      <div>
        <h1 className="m-0 text-2xl font-bold text-slate-950">策略回测</h1>
        <p className="mb-0 mt-2 text-sm text-slate-600">
          研究回测、建议复盘、实仓绩效与历史运行是四类不同的材料。请先选择要看哪一类；系统不会替你默认。
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {views.map((view) => (
          <Card key={view.key} className="bg-white" data-testid="backtest-view-card" data-view={view.key}>
            <div className="flex items-start gap-3">
              <span className="text-lg text-blue-700">{view.icon}</span>
              <div className="min-w-0">
                <div className="text-base font-semibold text-slate-950">{view.title}</div>
                <p className="mb-3 mt-1 text-sm text-slate-600">{view.description}</p>
                <Button type="primary" data-testid="backtest-view-open" data-view={view.key} onClick={() => navigate(navigationTarget(view.path, readWorkspaceContext(location.search)))}>
                  打开{view.title}
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

/**
 * The research backtest view. It keeps the portfolio specific backtest, the dividend
 * depth backtest and the accepted archived history reachable inside one page.
 */
const ResearchBacktestSelection: React.FC = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const entries = [
    { key: 'portfolio', title: '组合专属回测', description: '原投资组合策略回测能力与原 URL 保留。', path: '/backtest?mode=portfolio' },
    { key: 'dividend', title: '红利低波 v3 深度回测', description: '原深度回测模块与其能力限制保留。', path: '/backtest?mode=dividend-low-vol-v3' },
    { key: 'permanent', title: '永久组合封存历史', description: '已接受的永久组合历史，只读。', path: '/backtest?mode=permanent-history' },
    { key: 'industry-etf', title: '行业ETF封存历史', description: '已接受的行业ETF轮动历史，只读。', path: '/backtest?mode=industry-etf-history' },
    { key: 'archive', title: '策略研究历史目录', description: '五策略的统一已接受档案入口。', path: '/strategy-research/history' },
  ]
  return (
    <div className="space-y-6" data-testid="research-backtest-selection">
      <div>
        <h1 className="m-0 text-2xl font-bold text-slate-950">研究回测</h1>
        <p className="mb-0 mt-2 text-sm text-slate-600">
          冻结假设与历史数据的模拟。结果是研究结论，不是当前账户收益，也不是已生效政策。
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {entries.map((entry) => (
          <Card key={entry.key} className="bg-white" data-testid="research-backtest-entry" data-entry={entry.key}>
            <div className="text-base font-semibold text-slate-950">{entry.title}</div>
            <p className="mb-3 mt-1 text-sm text-slate-600">{entry.description}</p>
            <Button type="primary" data-testid="research-backtest-open" data-entry={entry.key} onClick={() => navigate(navigationTarget(entry.path, readWorkspaceContext(location.search)))}>
              打开
            </Button>
          </Card>
        ))}
      </div>
    </div>
  )
}

const Backtest: React.FC = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const requestedMode = params.get('mode')
  if (params.getAll('mode').length > 1) {
    return <Alert type="warning" showIcon message="回测模式只能指定一次" description="地址包含重复或冲突的模式，未打开任何回测工作台。" data-testid="legacy-backtest-scope-unavailable" />
  }
  if (params.has('runId')) {
    const scopeError = savedPortfolioRunScopeError(params)
    if (scopeError) {
      return <Alert type="warning" showIcon message="保存记录的请求范围无效" description={scopeError} data-testid="legacy-backtest-scope-unavailable" />
    }
    const scopeKey = JSON.stringify(['saved-run', params.get('runId'), params.get('userId') ?? 'default'])
    return <LegacyBacktest key={scopeKey} />
  }
  if (requestedMode === null || requestedMode === 'research') {
    // The bare URL no longer starts the advice review by default.
    return requestedMode === 'research' ? <ResearchBacktestSelection /> : <BacktestViewSelection />
  }
  if (requestedMode === 'dividend-low-vol-v3') return <DividendLowVolV3Workspace view="backtest" />
  if (requestedMode === 'permanent-history' || requestedMode === 'industry-etf-history') {
    return (
      <Suspense fallback={<div className="min-h-[50vh] flex items-center justify-center"><Spin size="large" /></div>}>
        <ResearchHistoryWorkspace
          initialStrategy={requestedMode === 'permanent-history' ? 'permanent_portfolio' : 'industry_etf_rotation_cn'}
        />
      </Suspense>
    )
  }
  if (requestedMode != null && !['review', 'portfolio', 'history'].includes(requestedMode)) {
    return <Alert type="error" showIcon message="未知回测模式" description={`mode=${requestedMode} 未注册；系统没有回退到其他策略。`} data-testid="backtest-unknown-mode" />
  }
  if (params.getAll('accountId').some(accountId => accountId !== 'default')
    || params.getAll('currency').some(currency => currency !== 'CNY')
    || params.has('version')) {
    return <Alert type="warning" showIcon message="当前旧回测入口不支持此范围" description="该入口尚不能按指定账户、币种或独立版本读取；未回退读取默认账户。请使用已封存的研究历史或提供具体运行记录。" data-testid="legacy-backtest-scope-unavailable" />
  }
  const userScopes = params.getAll('userId')
  if ((requestedMode === 'portfolio' || requestedMode === 'history')
    && (userScopes.some(userId => !userId.trim()) || userScopes.length > 1)) {
    return <Alert type="warning" showIcon message="旧回测的用户范围或运行记录身份无效" data-testid="legacy-backtest-scope-unavailable" />
  }
  const scopeKey = JSON.stringify(['accountId', 'strategy', 'version', 'start', 'end', 'runId', 'userId'].map(key => params.get(key)))
  return <LegacyBacktest key={scopeKey} />
}

export default Backtest
