import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Checkbox, DatePicker, InputNumber, Spin, Tag } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import {
  ResearchApiError,
  researchDividendLowVolV2Api,
  type DividendLowVolInteractiveBacktest,
  type DividendLowVolScheme,
} from '../../services/researchDividendLowVolV2Service'

const { RangePicker } = DatePicker

const COLORS: Record<DividendLowVolScheme, string> = {
  H0: '#38bdf8',
  H1: '#34d399',
  H2: '#fbbf24',
  H3: '#f472b6',
}

const POSITION_COLORS = {
  core: '#38bdf8',
  satellite: '#fbbf24',
  cash: '#64748b',
} as const

const DEFAULT_START_DATE = '2024-01-02'
const DEFAULT_END_DATE = '2026-10-14'
const DEFAULT_CAPITAL = 100_000

type PrimaryView = 'asset' | 'return' | 'position' | 'drawdown'
type SensitivityView = 'return' | 'annualized' | 'drawdown' | 'invested' | 'core' | 'satellite' | 'cash'

const formatMoney = (value: number) => `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const formatPercent = (value: number | null | undefined) => value === null || value === undefined
  ? '--'
  : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`

type PositionChartDatum = {
  value: number
  quantity: number | null
  marketValueCny: number
  symbol: string
  displayName: string
  sleeveLabel: string
}

const positionTooltip = (rawParams: unknown) => {
  const params = (Array.isArray(rawParams) ? rawParams : [rawParams]) as Array<{
    axisValueLabel?: string
    marker?: string
    seriesName?: string
    data?: PositionChartDatum
  }>
  const date = params[0]?.axisValueLabel ?? ''
  const rows = params.map((item) => {
    const data = item.data
    if (!data) return ''
    const quantity = data.quantity === null ? '' : ` · ${data.quantity.toLocaleString('zh-CN')} 份`
    return `${item.marker ?? ''}${item.seriesName ?? data.sleeveLabel}：${data.value.toFixed(2)}% · ${formatMoney(data.marketValueCny)}${quantity}`
  }).filter(Boolean)
  return [`<strong>${date}</strong>`, ...rows].join('<br/>')
}

const baseChart = (showSlider: boolean): Pick<EChartsOption, 'tooltip' | 'legend' | 'grid' | 'dataZoom'> => ({
  tooltip: { trigger: 'axis', confine: true },
  legend: {
    type: 'plain',
    top: 4,
    textStyle: { color: '#475569' },
    selectedMode: true,
  },
  grid: { left: 62, right: 28, top: 52, bottom: showSlider ? 72 : 42 },
  dataZoom: showSlider ? [
    { type: 'inside', start: 0, end: 100 },
    { type: 'slider', start: 0, end: 100, height: 18, bottom: 14, borderColor: '#94a3b8', textStyle: { color: '#64748b' } },
  ] : [{ type: 'inside', start: 0, end: 100 }],
})

const PrimaryChart: React.FC<{
  result: DividendLowVolInteractiveBacktest
  visibleIds: DividendLowVolScheme[]
  view: PrimaryView
  focusedId: DividendLowVolScheme
}> = ({ result, visibleIds, view, focusedId }) => {
  const option = useMemo<EChartsOption>(() => {
    if (view === 'position') {
      const strategy = result.strategies.find((item) => item.strategyId === focusedId) ?? result.strategies[0]
      const points = strategy?.positionCurve ?? []
      const holdingSeries = (sleeve: 'core' | 'satellite' | 'cash') => points.map((point) => {
        const holding = point.holdings.find((item) => item.sleeve === sleeve)
        return {
          value: holding?.weightPct ?? 0,
          quantity: holding?.quantity ?? null,
          marketValueCny: holding?.marketValueCny ?? 0,
          symbol: holding?.symbol ?? '',
          displayName: holding?.displayName ?? '',
          sleeveLabel: holding?.sleeveLabel ?? '',
        } satisfies PositionChartDatum
      })
      return {
        ...baseChart(true),
        backgroundColor: 'transparent',
        tooltip: { trigger: 'axis', confine: true, formatter: positionTooltip },
        legend: {
          type: 'plain',
          top: 4,
          textStyle: { color: '#475569' },
          selectedMode: true,
        },
        grid: { left: 62, right: 28, top: 56, bottom: 72 },
        xAxis: { type: 'category', data: points.map((point) => point.date), boundaryGap: false, axisLabel: { color: '#64748b' } },
        yAxis: { type: 'value', min: 0, max: 100, axisLabel: { color: '#64748b', formatter: '{value}%' }, splitLine: { lineStyle: { color: '#e2e8f0' } } },
        series: [
          {
            name: '512890 核心底仓',
            type: 'line',
            stack: 'total-position',
            showSymbol: false,
            data: holdingSeries('core'),
            lineStyle: { color: POSITION_COLORS.core, width: 1.5 },
            itemStyle: { color: POSITION_COLORS.core },
            areaStyle: { color: POSITION_COLORS.core, opacity: 0.76 },
            emphasis: { focus: 'series' },
          },
          {
            name: '512890 卫星波段',
            type: 'line',
            stack: 'total-position',
            showSymbol: false,
            data: holdingSeries('satellite'),
            lineStyle: { color: POSITION_COLORS.satellite, width: 1.5 },
            itemStyle: { color: POSITION_COLORS.satellite },
            areaStyle: { color: POSITION_COLORS.satellite, opacity: 0.76 },
            emphasis: { focus: 'series' },
          },
          {
            name: 'CNY 人民币现金',
            type: 'line',
            stack: 'total-position',
            showSymbol: false,
            data: holdingSeries('cash'),
            lineStyle: { color: POSITION_COLORS.cash, width: 1.5 },
            itemStyle: { color: POSITION_COLORS.cash },
            areaStyle: { color: POSITION_COLORS.cash, opacity: 0.64 },
            emphasis: { focus: 'series' },
          },
        ],
      }
    }
    const strategySeries = result.strategies
      .filter((strategy) => visibleIds.includes(strategy.strategyId))
      .map((strategy) => ({
        name: strategy.displayName,
        type: 'line' as const,
        showSymbol: false,
        smooth: false,
        data: strategy.equityCurve.map((point) => (
          view === 'asset' ? point.totalEquityCny : view === 'return' ? point.cumulativeReturnPct : point.drawdownPct
        )),
        lineStyle: { color: COLORS[strategy.strategyId], width: 2 },
        itemStyle: { color: COLORS[strategy.strategyId] },
      }))
    const dates = result.strategies[0]?.equityCurve.map((point) => point.date) ?? []
    return {
      ...baseChart(true),
      backgroundColor: 'transparent',
      xAxis: { type: 'category', data: dates, boundaryGap: false, axisLabel: { color: '#64748b' } },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', formatter: view === 'asset' ? (value: number) => `¥${Math.round(value / 1000)}k` : '{value}%' },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
      },
      series: strategySeries,
    }
  }, [focusedId, result, view, visibleIds])

  return <ReactECharts option={option} style={{ height: 430, width: '100%' }} notMerge lazyUpdate />
}

const SensitivityChart: React.FC<{
  result: DividendLowVolInteractiveBacktest
  visibleIds: DividendLowVolScheme[]
  view: SensitivityView
  onSelectStartDate: (startDate: string) => void
}> = ({ result, visibleIds, view, onSelectStartDate }) => {
  const option = useMemo<EChartsOption>(() => {
    const metricValue = (point: DividendLowVolInteractiveBacktest['strategies'][number]['sensitivity'][number]) => {
      if (view === 'return') return point.totalReturnPct
      if (view === 'annualized') return point.annualizedReturnPct
      if (view === 'drawdown') return -point.maxDrawdownPct
      if (view === 'invested') return point.terminalInvestedWeightPct
      if (view === 'core') return point.terminalCoreWeightPct
      if (view === 'satellite') return point.terminalSatelliteWeightPct
      return point.terminalCashWeightPct
    }
    const dates = result.strategies[0]?.sensitivity.map((point) => point.startDate) ?? []
    return {
      ...baseChart(true),
      backgroundColor: 'transparent',
      xAxis: { type: 'category', data: dates, boundaryGap: false, axisLabel: { color: '#64748b' } },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
      },
      series: result.strategies
        .filter((strategy) => visibleIds.includes(strategy.strategyId))
        .map((strategy) => ({
          name: strategy.displayName,
          type: 'line',
          showSymbol: false,
          symbolSize: 7,
          data: strategy.sensitivity.map(metricValue),
          connectNulls: false,
          lineStyle: { color: COLORS[strategy.strategyId], width: 2 },
          itemStyle: { color: COLORS[strategy.strategyId] },
        })),
    }
  }, [result, view, visibleIds])

  return (
    <ReactECharts
      option={option}
      style={{ height: 430, width: '100%' }}
      notMerge
      lazyUpdate
      onEvents={{
        click: (params: { dataIndex?: number }) => {
          const index = params.dataIndex
          const date = typeof index === 'number' ? result.strategies[0]?.sensitivity[index]?.startDate : undefined
          if (date) onSelectStartDate(date)
        },
      }}
    />
  )
}

export const DividendLowVolV2BacktestWorkspace: React.FC = () => {
  const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>([dayjs(DEFAULT_START_DATE), dayjs(DEFAULT_END_DATE)])
  const [observationDate, setObservationDate] = useState<Dayjs>(dayjs(DEFAULT_END_DATE))
  const [initialCapital, setInitialCapital] = useState(DEFAULT_CAPITAL)
  const [result, setResult] = useState<DividendLowVolInteractiveBacktest | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [primaryView, setPrimaryView] = useState<PrimaryView>('position')
  const [sensitivityView, setSensitivityView] = useState<SensitivityView>('drawdown')
  const [visibleIds, setVisibleIds] = useState<DividendLowVolScheme[]>(['H0', 'H1', 'H2', 'H3'])
  const [focusedId, setFocusedId] = useState<DividendLowVolScheme>('H2')

  const runBacktest = useCallback(async (overrides?: { startDate?: string; endDate?: string; observationDate?: string }) => {
    const startDate = overrides?.startDate ?? dateRange[0].format('YYYY-MM-DD')
    const endDate = overrides?.endDate ?? dateRange[1].format('YYYY-MM-DD')
    const snapshotDate = overrides?.observationDate ?? observationDate.format('YYYY-MM-DD')
    const controller = new AbortController()
    setLoading(true)
    setError('')
    try {
      const response = await researchDividendLowVolV2Api.runInteractiveBacktest({
        startDate,
        endDate,
        observationDate: snapshotDate,
        initialCapital,
      }, controller.signal)
      setResult(response)
      setDateRange([dayjs(startDate), dayjs(endDate)])
      setObservationDate(dayjs(snapshotDate))
    } catch (requestError) {
      const message = requestError instanceof ResearchApiError ? requestError.message : '红利低波回测请求失败'
      setError(message)
    } finally {
      setLoading(false)
    }
    return () => controller.abort()
  }, [dateRange, initialCapital, observationDate])

  useEffect(() => {
    void runBacktest()
    // Initial frozen-window load only; later changes require explicit confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadSensitivityStart = (startDate: string) => {
    const endDate = result?.actualPeriod.endDate ?? dateRange[1].format('YYYY-MM-DD')
    const nextObservation = observationDate.format('YYYY-MM-DD') < startDate ? endDate : observationDate.format('YYYY-MM-DD')
    void runBacktest({ startDate, endDate, observationDate: nextObservation })
  }

  const sensitivityShortcuts = useMemo(() => {
    const dates = result?.strategies[0]?.sensitivity.map((point) => point.startDate) ?? []
    return Array.from(new Set([
      dates[0],
      dates[Math.floor(dates.length / 2)],
      dates[Math.max(0, dates.length - 5)],
    ].filter(Boolean))) as string[]
  }, [result])

  return (
    <div className="space-y-4" data-testid="dividend-low-vol-v2-backtest-workspace">
      <section className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 text-lg font-semibold text-white">红利低波策略回测 · 冻结 H0–H3</h2>
          <Tag color="#34d399">只读研究</Tag>
          <Tag color="#38bdf8">真实冻结行情</Tag>
          <Tag color="#fbbf24">不创建订单</Tag>
          {result && <Tag color={result.dataTruthAudit.status === 'passed' ? '#34d399' : '#ef4444'}>SHA-256 {result.dataTruthAudit.status}</Tag>}
        </div>
        <p className="mb-0 mt-2 text-sm leading-6 text-slate-200">
          与“组合回测”使用同一类日期交互、曲线图例、缩放和结果卡片；起止日期只做样本切片，不会改变预冻结策略参数或据此挑选最优方案。
        </p>
        {result && <p className="mb-0 mt-1 text-xs text-slate-400">{result.methodology.summary}</p>}
      </section>

      <section className="rounded-xl border border-white/10 bg-[#0f172a99] p-4" aria-label="红利低波回测参数">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(300px,1.5fr)_minmax(180px,1fr)_minmax(180px,1fr)_auto] xl:items-end">
          <label className="block text-sm text-slate-300">
            <span className="mb-1 block">指定起投日与结束日</span>
            <RangePicker
              className="w-full"
              value={dateRange}
              allowClear={false}
              onChange={(value) => {
                if (!value?.[0] || !value?.[1]) return
                setDateRange([value[0], value[1]])
                if (observationDate.isBefore(value[0]) || observationDate.isAfter(value[1])) setObservationDate(value[1])
              }}
            />
          </label>
          <label className="block text-sm text-slate-300">
            <span className="mb-1 block">仓位切面考察日</span>
            <DatePicker className="w-full" value={observationDate} allowClear={false} onChange={(value) => value && setObservationDate(value)} />
          </label>
          <label className="block text-sm text-slate-300">
            <span className="mb-1 block">初始资金（元）</span>
            <InputNumber className="w-full" min={1_000} max={100_000_000} step={10_000} value={initialCapital} onChange={(value) => setInitialCapital(Number(value || DEFAULT_CAPITAL))} />
          </label>
          <Button type="primary" loading={loading} onClick={() => void runBacktest()}>运行回测</Button>
        </div>
        {result && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
            <span>可用数据：{result.availablePeriod.startDate} 至 {result.availablePeriod.endDate}（{result.availablePeriod.tradingDays}日）</span>
            <span>· 实际回放：{result.actualPeriod.startDate} 至 {result.actualPeriod.endDate}（{result.actualPeriod.tradingDays}日）</span>
            <span>· 考察切面：{result.observation.actualDate}</span>
          </div>
        )}
      </section>

      {error && <Alert type="error" showIcon message="回测未完成" description={error} />}
      {loading && !result && <div className="flex min-h-80 items-center justify-center"><Spin size="large" tip="正在校验冻结数据并运行 H0–H3…" /></div>}

      {result && (
        <div className={loading ? 'pointer-events-none space-y-4 opacity-60' : 'space-y-4'}>
          <section className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="m-0 font-medium text-white">图形选择</h3>
                <p className="mb-0 mt-1 text-xs text-gray-400">复选框控制跨方案曲线；标的仓位图使用下方选中的单一方案。图例仍可单击显示或隐藏曲线。</p>
              </div>
              <Checkbox.Group
                value={visibleIds}
                onChange={(values) => {
                  const next = values.map(String) as DividendLowVolScheme[]
                  setVisibleIds(next)
                  if (!next.includes(focusedId) && next[0]) setFocusedId(next[0])
                }}
                options={result.strategies.map((strategy) => ({ label: strategy.displayName, value: strategy.strategyId }))}
              />
            </div>
          </section>

          <section className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="m-0 font-semibold text-white">图一：指定起投日的资金与标的仓位 / 回撤曲线</h3>
                <p className="mb-0 mt-1 text-xs text-gray-400">默认展示具体标的的 100% 堆叠仓位；面积厚度代表该分仓实际权重，拖动底部滑块或滚轮缩放。</p>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="主曲线指标">
                {([
                  ['asset', '总资产'],
                  ['return', '累计盈亏'],
                  ['position', '标的仓位堆叠'],
                  ['drawdown', '回撤'],
                ] as Array<[PrimaryView, string]>).map(([value, label]) => (
                  <Button key={value} size="small" type={primaryView === value ? 'primary' : 'default'} onClick={() => setPrimaryView(value)}>{label}</Button>
                ))}
              </div>
            </div>
            {primaryView === 'position' && (
              <div className="mb-3 space-y-3">
                <div className="flex flex-wrap gap-1" role="group" aria-label="仓位方案">
                  {result.strategies.filter((strategy) => visibleIds.includes(strategy.strategyId)).map((strategy) => (
                    <Button key={strategy.strategyId} size="small" type={focusedId === strategy.strategyId ? 'primary' : 'text'} onClick={() => setFocusedId(strategy.strategyId)}>{strategy.displayName}</Button>
                  ))}
                </div>
                {result.instruments[0] && (
                  <div className="grid gap-2 rounded-lg border border-sky-400/20 bg-sky-400/5 px-3 py-2 text-xs text-slate-300 md:grid-cols-3" data-testid="dividend-low-vol-instrument-disclosure">
                    <span><span className="text-slate-500">实际交易标的</span><br/><strong className="text-sky-300">{result.instruments[0].symbol} · {result.instruments[0].displayName}</strong></span>
                    <span><span className="text-slate-500">市场 / 数据口径</span><br/>{result.instruments[0].exchange} · {result.instruments[0].sourceLabel}</span>
                    <span><span className="text-slate-500">分仓含义</span><br/>核心与卫星均持有同一只 ETF；现金单独堆叠，不代表第三只证券。</span>
                  </div>
                )}
              </div>
            )}
            <PrimaryChart result={result} visibleIds={visibleIds} view={primaryView} focusedId={focusedId} />
          </section>

          <section className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="m-0 font-semibold text-white">图二：每周起投到结束日的敏感性曲线（仓位 / 回撤）</h3>
                <p className="mb-0 mt-1 text-xs text-gray-400">每周第一个真实交易日为一个起点；点击曲线点可将该日期载入图一。</p>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="敏感性指标">
                {([
                  ['drawdown', '最大回撤'],
                  ['invested', '期末总仓位'],
                  ['core', '期末核心'],
                  ['satellite', '期末卫星'],
                  ['cash', '期末现金'],
                  ['return', '累计收益'],
                  ['annualized', '年化收益'],
                ] as Array<[SensitivityView, string]>).map(([value, label]) => (
                  <Button key={value} size="small" type={sensitivityView === value ? 'primary' : 'default'} onClick={() => setSensitivityView(value)}>{label}</Button>
                ))}
              </div>
            </div>
            <SensitivityChart result={result} visibleIds={visibleIds} view={sensitivityView} onSelectStartDate={loadSensitivityStart} />
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-400">
              <span>键盘可用起点：</span>
              {sensitivityShortcuts.map((date) => <Button key={date} size="small" onClick={() => loadSensitivityStart(date)}>起点 {date}</Button>)}
              <span>共 {result.sensitivityConfig.startPointCount} 个每周起点；少于 {result.sensitivityConfig.minimumTradingDaysForAnnualization} 个交易日的年化值留空。</span>
            </div>
          </section>

          <section className="rounded-xl border border-white/10 bg-[#0f172a99] p-4">
            <div className="mb-3">
              <h3 className="m-0 font-semibold text-white">指定起始日到指定考察日的具体标的仓位切面</h3>
              <p className="mb-0 mt-1 text-xs text-gray-400">请求日 {result.observation.requestedDate}；若非交易日，展示此前最近交易日 {result.observation.actualDate}。核心与卫星列均明确对应实际标的。</p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-[1380px] w-full text-left text-sm">
                <caption className="sr-only">各回测方案在考察日持有的具体证券、数量、市值及权重</caption>
                <thead className="text-xs text-slate-400">
                  <tr className="border-b border-white/10">
                    <th className="px-2 py-2">方案</th><th>总资产</th><th>核心标的</th><th>核心数量</th><th>核心市值 / 权重</th><th>卫星标的</th><th>卫星数量</th><th>卫星市值 / 权重</th><th>现金 / 权重</th><th>总仓位</th>
                  </tr>
                </thead>
                <tbody>
                  {result.strategies.map((strategy) => {
                    const slice = strategy.observationSlice
                    return (
                      <tr key={strategy.strategyId} className="border-b border-white/5 text-slate-200">
                        <td className="px-2 py-3 font-medium" style={{ color: COLORS[strategy.strategyId] }}>{strategy.displayName}</td>
                        <td>{formatMoney(slice.totalEquityCny)}</td>
                        <td><span className="text-sky-300">512890</span><br/><span className="text-xs text-slate-400">红利低波ETF华泰柏瑞</span></td>
                        <td>{slice.coreQuantity.toLocaleString('zh-CN')}</td>
                        <td>{formatMoney(slice.coreValueCny)} / {formatPercent(slice.coreWeightPct)}</td>
                        <td><span className="text-amber-300">512890</span><br/><span className="text-xs text-slate-400">红利低波ETF华泰柏瑞</span></td>
                        <td>{slice.satelliteQuantity.toLocaleString('zh-CN')}</td>
                        <td>{formatMoney(slice.satelliteValueCny)} / {formatPercent(slice.satelliteWeightPct)}</td>
                        <td>{formatMoney(slice.cashCny)} / {formatPercent(slice.cashWeightPct)}</td>
                        <td>{formatPercent(slice.totalInvestedWeightPct)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" aria-label="红利低波绩效摘要">
            {result.strategies.map((strategy) => (
              <article key={strategy.strategyId} className="rounded-xl border border-white/10 bg-[#0f172a99] p-4 text-sm">
                <h3 className="m-0 font-semibold" style={{ color: COLORS[strategy.strategyId] }}>{strategy.displayName}</h3>
                <div className="mt-3 grid grid-cols-2 gap-2 text-slate-300">
                  <span>期末资产</span><span className="text-right">{formatMoney(strategy.metrics.endingEquityCny)}</span>
                  <span>累计收益</span><span className="text-right">{formatPercent(strategy.metrics.totalReturnPct)}</span>
                  <span>年化收益</span><span className="text-right">{formatPercent(strategy.metrics.cagrPct)}</span>
                  <span>最大回撤</span><span className="text-right">-{strategy.metrics.maxDrawdownPct.toFixed(2)}%</span>
                  <span>费用</span><span className="text-right">{formatMoney(strategy.metrics.totalFeesCny)}</span>
                  <span>交易数</span><span className="text-right">{strategy.metrics.tradeCount}</span>
                </div>
              </article>
            ))}
          </section>

          <Alert
            type="warning"
            showIcon
            message="研究边界"
            description={`512890 使用 qfq 总回报代理，无法还原逐笔现金分红、税费与真实零成本回收；H1/H2/H3 在冻结验收中未通过收益增强门槛。本页面没有数据库、券商或订单副作用。数据哈希：${result.dataTruthAudit.inputSha256.slice(0, 16)}…`}
          />
        </div>
      )}
    </div>
  )
}

export default DividendLowVolV2BacktestWorkspace
