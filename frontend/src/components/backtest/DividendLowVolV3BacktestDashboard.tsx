import { QuestionCircleOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Descriptions, Drawer, Empty, Modal, Segmented, Slider, Spin, Table, Tag, Timeline, Tooltip } from 'antd'
import axios from 'axios'
import type { EChartsOption } from 'echarts'
import ReactECharts from 'echarts-for-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import type { Dlv3BacktestArm, Dlv3BacktestCohort, Dlv3BacktestDashboard, Dlv3BacktestHolding, Dlv3BacktestStrategy } from '../../types/dividendLowVolV3'

const API = '/api/v1/research/dividend-low-vol-v3'
const STYLE: Record<Dlv3BacktestArm, { color: string; type: 'solid' | 'dashed' | 'dotted'; symbol: string }> = {
  U0: { color: '#2D5BFF', type: 'solid', symbol: 'circle' },
  U1: { color: '#087E8B', type: 'dashed', symbol: 'rect' },
  U2: { color: '#0B6E69', type: 'solid', symbol: 'diamond' },
  U3: { color: '#C97A16', type: 'dotted', symbol: 'triangle' },
}
const pct = (value: number | null | undefined, digits = 2) => value == null ? '—' : `${(value * 100).toFixed(digits)}%`
const money = (value: number) => `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`
const q = (values: number[], p: number) => { const rows = [...values].sort((a, b) => a - b); const x = (rows.length - 1) * p; const lo = Math.floor(x); return rows[lo]! + (x - lo) * ((rows[lo + 1] ?? rows[lo]!) - rows[lo]!) }
const fingerprint = (value: unknown) => { const text = JSON.stringify(value); let hash = 2166136261; for (let index = 0; index < text.length; index += 1) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619) } return `${text.length}:${(hash >>> 0).toString(16).padStart(8, '0')}` }

function ExplainedTitle({ title, children }: { title: string; children: ReactNode }) {
  return <Tooltip title={<div className="max-w-[440px] text-xs leading-5">{children}</div>}><span tabIndex={0} className="inline-flex cursor-help items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{title}<QuestionCircleOutlined className="text-slate-400" /></span></Tooltip>
}
function Guide({ children }: { children: ReactNode }) { return <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600"><strong className="text-slate-800">怎么看：</strong>{children}</div> }
function Legend({ strategies }: { strategies: Dlv3BacktestStrategy[] }) { return <div className="mb-3 flex flex-wrap gap-4 text-xs text-slate-600" aria-label="实际渲染曲线图例">{strategies.map((row) => <span key={row.arm} className="inline-flex items-center gap-2"><span className="h-1 w-9" style={{ background: STYLE[row.arm].type === 'solid' ? STYLE[row.arm].color : `repeating-linear-gradient(90deg,${STYLE[row.arm].color} 0 7px,transparent 7px 11px)` }} />{row.label}</span>)}</div> }

export function DividendLowVolV3BacktestDashboard() {
  const [dashboard, setDashboard] = useState<Dlv3BacktestDashboard | null>(null)
  const [cohort, setCohort] = useState<Dlv3BacktestCohort | null>(null)
  const [entryDate, setEntryDate] = useState('')
  const [loading, setLoading] = useState(true)
  const [cohortLoading, setCohortLoading] = useState(false)
  const [error, setError] = useState('')
  const [detailStrategy, setDetailStrategy] = useState<Dlv3BacktestStrategy | null>(null)
  const [detailSymbol, setDetailSymbol] = useState<string | null>(null)
  const [detailSeries, setDetailSeries] = useState<Array<{ date: string; close: number; normalized: number }> | null>(null)
  const [point, setPoint] = useState<{ arm: Dlv3BacktestArm; date: string; holdings: Dlv3BacktestHolding[]; cash: number; equity: number; reason: string } | null>(null)
  const [pointSymbol, setPointSymbol] = useState<string | null>(null)
  const [pointSeries, setPointSeries] = useState<Array<{ date: string; close: number; normalized: number }> | null>(null)
  const [entryIndex, setEntryIndex] = useState(0)
  const [horizon, setHorizon] = useState(252)
  const [returnHeatMode, setReturnHeatMode] = useState<'year' | '61' | '122'>('122')
  const [riskMode, setRiskMode] = useState<'strategy' | 'instrument'>('strategy')
  const [attributionArm, setAttributionArm] = useState<Dlv3BacktestArm>('U2')

  useEffect(() => { let cancelled = false; void axios.get<Dlv3BacktestDashboard>(`${API}/backtest/dashboard`, { params: { userId: 'default' } }).then(({ data }) => { if (cancelled) return; setDashboard(data); const preferred = data.availableEntryDates.find((date) => date >= '2010-01-01') ?? data.availableEntryDates[0] ?? ''; setEntryDate(preferred) }).catch((cause) => !cancelled && setError(axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause))).finally(() => !cancelled && setLoading(false)); return () => { cancelled = true } }, [])
  useEffect(() => { if (!entryDate) return; let cancelled = false; setCohortLoading(true); void axios.get<Dlv3BacktestCohort>(`${API}/backtest/cohort`, { params: { userId: 'default', entryDate } }).then(({ data }) => { if (!cancelled) setCohort(data) }).catch((cause) => !cancelled && setError(axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause))).finally(() => !cancelled && setCohortLoading(false)); return () => { cancelled = true } }, [entryDate])
  useEffect(() => { if (!detailSymbol) { setDetailSeries(null); return }; let cancelled = false; setDetailSeries(null); void axios.get<{ points: Array<{ date: string; close: number; normalized: number }> }>(`${API}/backtest/instruments/${encodeURIComponent(detailSymbol)}`, { params: { userId: 'default' } }).then(({ data }) => { if (!cancelled) setDetailSeries(data.points) }).catch((cause) => !cancelled && setError(axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause))); return () => { cancelled = true } }, [detailSymbol])
  useEffect(() => { if (!dashboard || !entryDate) return; const next = dashboard.availableEntryDates.indexOf(entryDate); if (next >= 0) setEntryIndex(next) }, [dashboard, entryDate])
  useEffect(() => { if (!point) { setPointSymbol(null); setPointSeries(null); return }; const selected = [...point.holdings].sort((a, b) => b.weight - a.weight)[0]?.symbol ?? null; setPointSymbol(selected) }, [point])
  useEffect(() => { if (!pointSymbol) { setPointSeries(null); return }; let cancelled = false; setPointSeries(null); void axios.get<{ points: Array<{ date: string; close: number; normalized: number }> }>(`${API}/backtest/instruments/${encodeURIComponent(pointSymbol)}`, { params: { userId: 'default' } }).then(({ data }) => { if (!cancelled) setPointSeries(data.points) }).catch((cause) => !cancelled && setError(axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause))); return () => { cancelled = true } }, [pointSymbol])

  const strategies = useMemo(() => dashboard?.strategies ?? [], [dashboard])
  const longStrategy = dashboard?.longHorizon.strategy
  const activeLongStrategy = useMemo(() => {
    const simulation = cohort?.simulations.find((row) => row.arm === 'U2')
    if (!longStrategy || !simulation || !cohort?.analytics) return longStrategy
    const maxDrawdown = simulation.riskSeries.reduce((value, row) => Math.min(value, row.drawdown), 0)
    const negative = simulation.records.map((row) => Math.min(0, row.dailyReturn)); const downside = Math.sqrt(negative.reduce((sum, value) => sum + value * value, 0) / Math.max(1, negative.length)) * Math.sqrt(252)
    const mean = simulation.records.reduce((sum, row) => sum + row.dailyReturn, 0) / Math.max(1, simulation.records.length)
    return { ...longStrategy, label: `U2 冻结研究基线 · ${entryDate} 起投`, summary: { ...longStrategy.summary, metrics: { ...longStrategy.summary.metrics, ...simulation.metrics, sortino: downside > 0 ? mean * 252 / downside : 0, maxDrawdown, calmar: maxDrawdown < 0 ? simulation.metrics.annualizedReturn / Math.abs(maxDrawdown) : 0 }, averageEquityExposure: simulation.records.reduce((sum, row) => sum + row.equityExposure, 0) / Math.max(1, simulation.records.length), annualizedTurnover: simulation.records.reduce((sum, row) => sum + row.oneWayTurnover, 0) * 252 / Math.max(1, simulation.records.length), transactionCost: simulation.records.reduce((sum, row) => sum + row.cost, 0), dividends: simulation.records.reduce((sum, row) => sum + row.dividendCash, 0) }, symbols: [...new Set(simulation.records.flatMap((row) => row.holdings.map((holding) => holding.symbol)))].sort(), curve: simulation.records.map((row) => ({ date: row.date, value: row.value, cumulativeReturn: row.value / cohort.startingCapitalCny - 1, equityExposure: row.equityExposure, cashExposure: row.cashExposure, turnover: row.oneWayTurnover })), riskSeries: simulation.riskSeries, returnBlocks: cohort.analytics.returnBlocks, annualReturns: cohort.analytics.annualReturns, grossContributions: cohort.analytics.grossContributions }
  }, [cohort, entryDate, longStrategy])
  const historyStrategies = activeLongStrategy ? [activeLongStrategy] : strategies
  const attributionStrategies = activeLongStrategy ? [activeLongStrategy] : strategies
  const years = useMemo(() => [...new Set(historyStrategies.flatMap((row) => row.annualReturns.map((item) => item.year)))].sort(), [historyStrategies])
  const longHoldingRows = useMemo(() => (dashboard?.longHorizon.holdingPeriodStarts ?? []).filter((row) => !entryDate || row.startDate >= entryDate), [dashboard, entryDate])
  const heatRows = useMemo(() => longHoldingRows.length ? longHoldingRows.map((row) => ({ arm: 'U2' as const, horizon: row.holdingDays, startDate: row.startDate, anchor: row.endDate, annualizedReturn: row.annualizedReturn, sharpe: row.sharpeZeroRate ?? 0, maxDrawdown: row.maxDrawdown })) : (dashboard?.entryHeatmap ?? []).filter((row) => row.arm === 'U2'), [dashboard, longHoldingRows])
  const entryYears = useMemo(() => [...new Set(heatRows.map((row) => row.startDate.slice(0, 4)))].sort(), [heatRows])
  const heatValues = useMemo(() => entryYears.flatMap((year, x) => [126, 252, 504].map((days, y) => { const rows = heatRows.filter((row) => row.startDate.startsWith(year) && row.horizon === days); return [x, y, rows.length ? rows.reduce((sum, row) => sum + row.annualizedReturn, 0) / rows.length * 100 : null] })), [entryYears, heatRows])
  const distributionRows = useMemo(() => longHoldingRows.length ? longHoldingRows.filter((row) => row.holdingDays === horizon).map((row) => ({ arm: 'U2' as const, horizon: row.holdingDays, startDate: row.startDate, annualizedReturn: row.annualizedReturn, sharpe: row.sharpeZeroRate, maxDrawdown: row.maxDrawdown })) : (dashboard?.rollingDistributions ?? []).filter((row) => row.horizon === horizon && row.annualizedReturn != null), [dashboard, horizon, longHoldingRows])
  const boxArms = useMemo(() => longHoldingRows.length ? ['U2'] as Dlv3BacktestArm[] : ['U0', 'U1', 'U2', 'U3'] as Dlv3BacktestArm[], [longHoldingRows])
  const boxData = useMemo(() => boxArms.map((arm) => { const values = distributionRows.filter((row) => row.arm === arm).map((row) => row.annualizedReturn! * 100); return values.length ? [Math.min(...values), q(values, .25), q(values, .5), q(values, .75), Math.max(...values)] : [0, 0, 0, 0, 0] }), [boxArms, distributionRows])
  const metadata = useMemo(() => new Map((dashboard?.instrumentMetadata ?? []).map((row) => [row.symbol, row])), [dashboard])

  if (loading) return <div className="flex h-80 items-center justify-center gap-3" role="status"><Spin /><span>正在装载封存回测证据</span></div>
  if (error && !dashboard) return <Alert type="error" showIcon message="红利低波回测证据读取失败" description={error} />
  if (!dashboard) return <Empty description="没有可展示的封存回测证据" />

  const matrixColumns = [
    { title: '策略', dataIndex: 'label', width: 180, render: (value: string, row: Dlv3BacktestStrategy) => <><strong>{value}</strong>{row.arm === 'U2' ? <Tag color="green" className="ml-2">基线</Tag> : null}</> },
    { title: '年化', render: (_: unknown, row: Dlv3BacktestStrategy) => pct(row.summary.metrics.annualizedReturn) },
    { title: 'Sharpe', render: (_: unknown, row: Dlv3BacktestStrategy) => row.summary.metrics.sharpe.toFixed(3) },
    { title: '最大回撤', render: (_: unknown, row: Dlv3BacktestStrategy) => pct(row.summary.metrics.maxDrawdown) },
    { title: '平均权益', render: (_: unknown, row: Dlv3BacktestStrategy) => pct(row.summary.averageEquityExposure) },
    { title: '年化换手', render: (_: unknown, row: Dlv3BacktestStrategy) => row.summary.annualizedTurnover.toFixed(2) },
    { title: '门限', render: (_: unknown, row: Dlv3BacktestStrategy) => `${row.passedGates}/${row.totalGates}` },
    { title: '标的数', render: (_: unknown, row: Dlv3BacktestStrategy) => row.symbols.length },
  ]

  function openPoint(row: { date: string; holdings: Dlv3BacktestHolding[]; cashExposure: number; equityExposure: number; reason: string }, arm: Dlv3BacktestArm = 'U2') { setPoint({ arm, date: row.date, holdings: row.holdings.map((holding) => ({ ...holding, name: holding.name || metadata.get(holding.symbol)?.name || '名称待核验', industryName: holding.industryName || metadata.get(holding.symbol)?.industryName || '行业待核验' })), cash: row.cashExposure, equity: row.equityExposure, reason: row.reason }) }
  const openCurvePoint = (params: any, fallbackArm?: Dlv3BacktestArm) => {
    const simulation = fallbackArm ? cohort?.simulations.find((row) => row.arm === fallbackArm) : cohort?.simulations[params.seriesIndex]
    const recordIndex = Number(params.data?.recordIndex ?? params.dataIndex)
    const byDate = typeof params.data?.date === 'string' ? simulation?.records.find((row) => row.date === params.data.date) : undefined
    const row = byDate ?? simulation?.records[recordIndex]
    if (simulation && row) openPoint(row, simulation.arm)
  }
  const cumulativeOption: EChartsOption = { animation: false, tooltip: { trigger: 'axis' }, grid: { left: 55, right: 22, top: 20, bottom: 45 }, xAxis: { type: 'category', data: cohort?.simulations[0]?.records.map((row) => row.date) ?? [] }, yAxis: { type: 'value', name: '累计收益', axisLabel: { formatter: '{value}%' } }, dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: (cohort?.simulations ?? []).map((simulation) => { const first = cohort!.startingCapitalCny; return { name: strategies.find((row) => row.arm === simulation.arm)?.label, type: 'line', showSymbol: false, cursor: 'pointer', emphasis: { focus: 'series', lineStyle: { width: 4 } }, lineStyle: { color: STYLE[simulation.arm].color, type: STYLE[simulation.arm].type, width: simulation.arm === 'U2' ? 2.5 : 1.5 }, ...(simulation.arm === 'U2' ? { markPoint: { symbol: 'diamond', symbolSize: 14, itemStyle: { color: '#C97A16' }, data: simulation.records.flatMap((row, recordIndex) => row.event ? [{ coord: [row.date, (row.value / first - 1) * 100], name: row.reason, date: row.date, recordIndex }] : []) } } : {}), data: simulation.records.map((row, recordIndex) => ({ value: (row.value / first - 1) * 100, date: row.date, recordIndex })) } }) }
  const capitalOption: EChartsOption = { animation: false, tooltip: { trigger: 'axis' }, grid: { left: 66, right: 66, top: 25, bottom: 48 }, xAxis: { type: 'category', data: cohort?.simulations.find((row) => row.arm === 'U2')?.records.map((row) => row.date) ?? [] }, yAxis: [{ type: 'value', name: '资金(万元)', axisLabel: { formatter: (value: number) => `${value}` } }, { type: 'value', name: '仓位', min: 0, max: 100, axisLabel: { formatter: '{value}%' } }], dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: (() => { const rows = cohort?.simulations.find((row) => row.arm === 'U2')?.records ?? []; return [{ name: 'U2 组合资金', type: 'line', showSymbol: false, cursor: 'pointer', emphasis: { focus: 'series', lineStyle: { width: 4 } }, lineStyle: { color: STYLE.U2.color, width: 2.4 }, data: rows.map((row, recordIndex) => ({ value: row.value / 10_000, date: row.date, recordIndex })) }, { name: 'U2 权益仓位', type: 'line', yAxisIndex: 1, showSymbol: false, cursor: 'pointer', emphasis: { focus: 'series', lineStyle: { width: 4 } }, lineStyle: { color: '#C97A16', type: 'dashed' }, markPoint: { symbol: 'diamond', symbolSize: 14, itemStyle: { color: '#C97A16' }, data: rows.flatMap((row, recordIndex) => row.event ? [{ coord: [row.date, row.equityExposure * 100], name: row.reason, date: row.date, recordIndex }] : []) }, data: rows.map((row, recordIndex) => ({ value: row.equityExposure * 100, date: row.date, recordIndex })) }] })() }
  const cohortRisk = cohort?.simulations ?? []
  const sharedRiskOption: EChartsOption = {
    animation: false,
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: { trigger: 'axis' },
    legend: { data: strategies.map((row) => row.arm), top: 0 },
    grid: [{ left: 64, right: 24, top: 45, height: '22%' }, { left: 64, right: 24, top: '38%', height: '22%' }, { left: 64, right: 24, top: '70%', height: '22%' }],
    xAxis: [0, 1, 2].map((index) => ({ type: 'category', gridIndex: index, data: cohortRisk[0]?.riskSeries.map((row) => row.date) ?? [], axisLabel: { show: index === 2, hideOverlap: true }, axisPointer: { show: true } })),
    yAxis: [{ type: 'value', gridIndex: 0, name: '回撤', axisLabel: { formatter: '{value}%' } }, { type: 'value', gridIndex: 1, name: '修复交易日' }, { type: 'value', gridIndex: 2, name: '滚动年化', axisLabel: { formatter: '{value}%' } }],
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1, 2] }, { type: 'slider', xAxisIndex: [0, 1, 2], height: 18, bottom: 0 }],
    series: cohortRisk.flatMap((simulation) => [
      { name: simulation.arm, type: 'line', xAxisIndex: 0, yAxisIndex: 0, showSymbol: false, lineStyle: { color: STYLE[simulation.arm].color, type: STYLE[simulation.arm].type, width: simulation.arm === 'U2' ? 2.3 : 1.3 }, data: simulation.riskSeries.map((row) => row.drawdown * 100) },
      { name: simulation.arm, type: 'line', xAxisIndex: 1, yAxisIndex: 1, showSymbol: false, lineStyle: { color: STYLE[simulation.arm].color, type: STYLE[simulation.arm].type, width: simulation.arm === 'U2' ? 2.3 : 1.3 }, data: simulation.riskSeries.map((row) => row.recoveryTradingDays) },
      { name: simulation.arm, type: 'line', xAxisIndex: 2, yAxisIndex: 2, showSymbol: false, connectNulls: false, lineStyle: { color: STYLE[simulation.arm].color, type: STYLE[simulation.arm].type, width: simulation.arm === 'U2' ? 2.3 : 1.3 }, data: simulation.riskSeries.map((row) => row.rollingAnnualizedReturn == null ? null : row.rollingAnnualizedReturn * 100) },
    ]),
  }
  const blockLabels = returnHeatMode === 'year' ? years : (historyStrategies[0]?.returnBlocks[returnHeatMode] ?? []).map((row) => `${row.from.slice(0, 7)}\n${row.tradingDays}日`)
  const blockHeatData = historyStrategies.flatMap((strategy, y) => returnHeatMode === 'year'
    ? years.map((year, x) => [x, y, (strategy.annualReturns.find((item) => item.year === year)?.return ?? 0) * 100])
    : strategy.returnBlocks[returnHeatMode].map((row, x) => [x, y, row.return * 100]))
  const u2Simulation = cohort?.simulations.find((row) => row.arm === 'U2')
  const sectionFingerprints: Record<number, string> = {
    4: fingerprint({ entryYears, heatValues }),
    5: fingerprint({ horizon, boxArms, boxData, distributionRows }),
    6: fingerprint(u2Simulation?.records.map((row) => [row.date, row.value, row.equityExposure, row.cashExposure, row.oneWayTurnover, row.event]) ?? []),
    7: fingerprint(u2Simulation?.riskSeries ?? []),
    8: fingerprint({ horizon, rows: heatRows.filter((row) => row.horizon === horizon) }),
    9: fingerprint({ returnHeatMode, blockLabels, blockHeatData }),
    10: fingerprint({ metrics: activeLongStrategy?.summary.metrics, instruments: cohort?.analytics?.instrumentRiskReturn ?? [] }),
    11: fingerprint(attributionStrategies.find((row) => row.arm === attributionArm)?.grossContributions ?? []),
  }
  const longHorizon = dashboard.longHorizon ?? { requestedFrom: '2001-01-01', requestedTo: '2026-10-30', status: 'blocked_data' as const, availableCompleteFrom: dashboard.scope.from, availableCompleteTo: dashboard.scope.to, reason: '长期物理数据尚未部署到当前服务进程。' }

  return <div className="space-y-5" data-testid="dlv3-backtest-deep-dashboard">
    <Alert type="info" showIcon message="封存研究证据，不是实盘许可" description={`${dashboard.conclusion.text} U2 长历史截至 ${longHorizon.availableCompleteTo}；策略矩阵的 U0/U1/U2/U3 机制对照仍冻结于 ${dashboard.scope.to}。hold-outReads=${dashboard.scope.holdoutReads}。`} />
    {cohort && !cohort.analytics ? <Alert type="warning" showIcon message="当前后端仍在使用旧版回测接口" description="页面已降级展示封存长历史和基础重放；逐起点的年度收益、分块、逐股票风险与贡献需在后端受控更新后恢复。该状态不会再导致整页空白。" /> : null}

    <div className="sticky top-16 z-30 rounded-lg border border-teal-700/20 bg-white/95 px-4 py-3 shadow-lg shadow-slate-900/10 backdrop-blur" data-testid="dlv3-sticky-entry-timeline">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-xs font-semibold text-slate-500">跨图起投时间控制台</div><div className="text-base font-semibold text-slate-900">{dashboard.availableEntryDates[entryIndex] ?? entryDate}</div></div><div className="flex items-center gap-2"><Tag color="cyan">交易日 {entryIndex + 1}/{dashboard.availableEntryDates.length}</Tag>{cohortLoading ? <Spin size="small" /> : <Tag color="green">重放已同步</Tag>}</div></div>
      <Slider className="mb-0 mt-2" min={0} max={Math.max(0, dashboard.availableEntryDates.length - 1)} value={entryIndex} marks={{ 0: dashboard.availableEntryDates[0]?.slice(0, 7), [Math.max(0, dashboard.availableEntryDates.length - 1)]: dashboard.availableEntryDates[dashboard.availableEntryDates.length - 1]?.slice(0, 7) }} tooltip={{ formatter: (value) => value == null ? '' : dashboard.availableEntryDates[value] }} onChange={(value) => setEntryIndex(value)} onChangeComplete={(value) => setEntryDate(dashboard.availableEntryDates[value] ?? entryDate)} aria-label="指定起投交易日" />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span>拖动或使用方向键选择交易日；松开后统一重放累计收益、资金仓位、风险时序和仓位详情。</span><span data-testid="dlv3-entry-range">可选范围 {dashboard.availableEntryDates[0]} — {dashboard.availableEntryDates[dashboard.availableEntryDates.length - 1]}</span></div>
    </div>

    <Card title={<ExplainedTitle title="1. 测试流程与口径">从输入身份、PIT目标、逐日重放到稳定性和归因，所有步骤使用同一冻结事实边界。</ExplainedTitle>}><Timeline items={dashboard.process.map((row) => ({ color: row.step === 4 ? 'green' : 'blue', children: <><strong>{row.step}. {row.title}</strong><div className="text-sm text-slate-500">{row.detail}</div></> }))} /><Guide>先确认输入与时间边界，再解释收益；任何 hash 漂移或未知交易状态都会失败关闭。</Guide></Card>

    <Card title={<ExplainedTitle title="2. 回测范围与结论">把“物理数据存在”和“冻结策略可重放”分开报告，避免把数据覆盖误写成策略绩效。</ExplainedTitle>}>
      <Descriptions bordered size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[{ key: 'window', label: '完整 U2 重放', children: `${longHorizon.availableCompleteFrom} 至 ${longHorizon.availableCompleteTo}` }, { key: 'days', label: '交易日', children: longHorizon.verifiedReplay?.denominators.tradingDays ?? dashboard.scope.tradingDays }, { key: 'capital', label: '期初资本', children: money(dashboard.scope.startingCapitalCny) }, { key: 'baseline', label: '冻结基线', children: <Tag color="green">{dashboard.conclusion.baseline}</Tag> }, { key: 'holdout', label: 'Hold-out 复用', children: dashboard.scope.holdoutReads }, { key: 'prod', label: '生产资格', children: <Tag color="red">未授权</Tag> }]} />
      <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50" aria-label="长期覆盖分层">
        <div className="grid gap-px bg-slate-200 md:grid-cols-[1fr_4.1fr_0.45fr]">
          <div className="bg-slate-100 p-3"><div className="text-sm font-semibold text-slate-700">2001—2005</div><div className="mt-1 text-xs leading-5 text-slate-500">重建附录阻断<br />不生成绩效</div></div>
          <div className="bg-emerald-50 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm font-semibold text-emerald-900">2006—2026-10-28 官方物理主档</div><Tag color="green">数据已验证</Tag></div><div className="mt-1 text-xs leading-5 text-emerald-800">行情、成分、财务摘要、公司行动和基准完成分段封存；这不自动等于 U2 可重放。</div></div>
          <div className="bg-amber-50 p-3"><div className="text-sm font-semibold text-amber-900">10/29—10/30</div><div className="mt-1 text-xs leading-5 text-amber-800">非严重当前增量</div></div>
        </div>
        <div className="border-t border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-600">
          直接 CFOToNP 覆盖：<strong className="text-slate-900">{pct(longHorizon.cashflowCoverage, 1)}</strong>；同源年度现金流/归母净利润可推导候选覆盖：<strong className="text-slate-900">{pct(longHorizon.cashflowDerivedCandidateCoverage, 1)}</strong>。冻结规则没有全局覆盖率门槛；缺失按标的/决策日失败关闭。
        </div>
      </div>
      <Alert className="mt-3" type={longHorizon.status === 'ready' ? 'info' : 'warning'} showIcon message={longHorizon.status === 'ready' ? '长历史 U2 描述性重放已闭合至 2026-10-28' : '长期 U2 重放尚未闭合'} description={<span>{longHorizon.reason} 不使用 B1、当前成分或空值填充延长策略曲线。<code className="ml-1">{longHorizon.blockerCode}</code></span>} />
      {longHorizon.verifiedReplay ? <div className="mt-3 rounded-lg border border-teal-700/20 bg-teal-50/60 p-3" data-testid="dlv3-long25-multistart-summary">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-teal-950">U2 长历史单向盲视重放</strong><Tag color="cyan">{longHorizon.verifiedReplay.denominators.startCases} 个全程起点 · {longHoldingRows.length} 个定长起点</Tag></div>
        <div className="mt-2 grid gap-2 text-sm text-slate-700 sm:grid-cols-2 lg:grid-cols-4">
          <div>有效区间<br /><strong>{longHorizon.verifiedReplay.from} — {longHorizon.verifiedReplay.through}</strong></div>
          <div>累计 / 年化<br /><strong>{pct(longHorizon.verifiedReplay.totalReturn, 2)} / {pct(longHorizon.verifiedReplay.annualizedReturn, 2)}</strong></div>
          <div>平均权益仓位<br /><strong>{pct(longHorizon.verifiedReplay.averageEquityExposure, 2)}</strong></div>
          <div>守恒残差<br /><strong>{longHorizon.verifiedReplay.conservationResidual.toExponential(2)} CNY</strong></div>
        </div>
        <div className="mt-2 text-xs leading-5 text-slate-600">该结果严格保留长期现金拖累；2006 年前九个决策月继续排除，2025-10..2026-09 仅作为已暴露诊断区间，2026-10-29/30 为非严重当前增量。多起点结果只用于稳定性诊断，不用于重新选择参数。</div>
      </div> : null}
      <Guide>{dashboard.conclusion.text}</Guide>
    </Card>

    <Card title={<ExplainedTitle title="3. 备选策略决策矩阵（冻结短窗口机制对照）">双击策略行或聚焦后按 Enter，查看涉及标的；再双击标的查看单一 raw-close 曲线。</ExplainedTitle>}><Table size="small" pagination={false} rowKey="arm" dataSource={strategies} columns={matrixColumns} scroll={{ x: 900 }} onRow={(row) => ({ tabIndex: 0, className: 'cursor-pointer', onDoubleClick: () => setDetailStrategy(row), onKeyDown: (event) => event.key === 'Enter' && setDetailStrategy(row) })} /><Guide>本矩阵固定为 2021—2024 同分母机制对照，不受长历史起投滑块影响；第 4—11 项使用上方起投日统一重放 U2，避免混用分母。</Guide></Card>

    <div data-testid="dlv3-cross-entry-scope" data-entry-date={entryDate} data-sections="4,5,6,7,8,9,10,11" className="hidden" />
    <div className="grid gap-4 xl:grid-cols-2">
      <Card data-testid="dlv3-entry-section-4" data-fingerprint={sectionFingerprints[4]} title={<ExplainedTitle title="4. 入场年份 × 持有期收益热力图">单元格是 U2 在该入场年份、该完整持有期的平均年化收益。</ExplainedTitle>}><ReactECharts option={{ animation: false, tooltip: { formatter: (params: any) => `${entryYears[params.data[0]]} · ${[126, 252, 504][params.data[1]]}日<br/>年化 ${params.data[2]?.toFixed(2) ?? '—'}%` }, grid: { left: 72, right: 20, top: 20, bottom: 45 }, xAxis: { type: 'category', data: entryYears }, yAxis: { type: 'category', data: ['126日', '252日', '504日'] }, visualMap: { min: -8, max: 18, calculable: true, orient: 'horizontal', left: 'center', bottom: 0, inRange: { color: ['#B91C1C', '#F8FAFC', '#0B6E69'] } }, series: [{ type: 'heatmap', data: heatValues, label: { show: true, formatter: (params: any) => params.data[2] == null ? '—' : `${params.data[2].toFixed(1)}%` } }] }} style={{ height: 360 }} notMerge /><Guide>横向比较起始年份，纵向比较约半年、一年和两年；不要只挑最高格。</Guide></Card>
      <Card data-testid="dlv3-entry-section-5" data-fingerprint={sectionFingerprints[5]} title={<ExplainedTitle title="5. U2 多起点滚动持有期收益分布">箱体展示长历史 U2 的最差、P25、中位数、P75、最好；每个样本均从现金独立建仓。</ExplainedTitle>}><Segmented className="mb-3" value={horizon} onChange={(value) => setHorizon(Number(value))} options={[{ value: 126, label: '126日' }, { value: 252, label: '252日' }, { value: 504, label: '504日' }]} /><ReactECharts option={{ animation: false, tooltip: { trigger: 'item' }, grid: { left: 55, right: 20, top: 20, bottom: 35 }, xAxis: { type: 'category', data: boxArms }, yAxis: { type: 'value', name: '年化收益', axisLabel: { formatter: '{value}%' } }, series: [{ type: 'boxplot', data: boxData, itemStyle: { color: '#D9EEEA', borderColor: '#0B6E69' } }] }} style={{ height: 330 }} notMerge /><Guide>箱体越窄，起点敏感性越低。本图不把短窗口 U0/U1/U3 与长窗口 U2 混为同一分母。</Guide></Card>
    </div>

    <Card data-testid="dlv3-entry-section-6" data-fingerprint={sectionFingerprints[6]} title={<ExplainedTitle title="6. 累计收益 / 指定起投日资金与仓位">起投日通过冻结引擎从现金真实重放；点击 U2 资金/仓位曲线点位查看当日仓位，菱形点是调仓或仓位变化。</ExplainedTitle>}>
      <div className="mb-3 text-sm text-slate-600">当前统一起投日：<Tag color="cyan">{entryDate}</Tag> 使用页面顶部吸顶时间控制台调整。</div>
      {cohortLoading ? <div className="flex h-80 items-center justify-center gap-2"><Spin /><span>正在从现金重放该起点</span></div> : cohort ? <>
        <Legend strategies={strategies.filter((strategy) => cohort.simulations.some((simulation) => simulation.arm === strategy.arm))} /><div data-testid="dlv3-cumulative-curve"><ReactECharts option={cumulativeOption} style={{ height: 380 }} notMerge onEvents={{ click: openCurvePoint, dblclick: openCurvePoint }} /></div>
        <div data-testid="dlv3-capital-position-curve"><ReactECharts option={capitalOption} style={{ height: 380 }} notMerge onEvents={{ click: (params: any) => openCurvePoint(params, 'U2'), dblclick: (params: any) => openCurvePoint(params, 'U2') }} /></div>
        <div className="mt-2 flex max-h-24 flex-wrap gap-2 overflow-auto" aria-label="U2仓位与交易变化点">
          {(cohort.simulations.find((row) => row.arm === 'U2')?.records.filter((row) => row.event) ?? []).map((row) => <button key={row.date} type="button" data-testid="dlv3-position-event" data-has-holdings={row.holdings.length > 0 ? 'true' : 'false'} className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600 hover:border-teal-600 hover:text-teal-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600" onClick={() => openPoint(row)}>{row.date} · {row.reason}</button>)}
        </div>
      </> : <Empty description="该起点没有真实重放结果" />}<Guide>起点改变会重新建仓，不是把完整历史曲线平移；单击或双击任意曲线数据点可打开当日仓位，菱形点是真实换手或目标事件。</Guide>
    </Card>

    <Card data-testid="dlv3-entry-section-7" data-fingerprint={sectionFingerprints[7]} title={<ExplainedTitle title="7. 回撤 / 修复天数 / 滚动年化收益">三图共享日期轴和十字游标；回撤从历史峰值计算，修复天数按交易日累计，年化采用滚动 252 日。</ExplainedTitle>}><Legend strategies={strategies.filter((strategy) => cohortRisk.some((simulation) => simulation.arm === strategy.arm))} /><ReactECharts option={sharedRiskOption} style={{ height: 760 }} notMerge /><Guide>先看回撤深度，再看水下持续时间，最后判断同期滚动年化是否足以补偿风险；样本不足 252 日不填 0。</Guide></Card>

    <Card data-testid="dlv3-entry-section-8" data-fingerprint={sectionFingerprints[8]} title={<ExplainedTitle title="8. 入场时间敏感性">每个点是一条冻结独立起点路径；选择持有期后比较年化收益与最大回撤。</ExplainedTitle>}><Segmented className="mb-3" value={horizon} onChange={(value) => setHorizon(Number(value))} options={[126, 252, 504].map((value) => ({ value, label: `${value}日` }))} /><ReactECharts option={{ animation: false, tooltip: { trigger: 'axis' }, legend: { data: ['U2 年化收益', 'U2 最大回撤'] }, grid: { left: 55, right: 55, top: 42, bottom: 50 }, xAxis: { type: 'category', data: heatRows.filter((row) => row.horizon === horizon).map((row) => row.startDate), axisLabel: { hideOverlap: true } }, yAxis: [{ type: 'value', name: '年化', axisLabel: { formatter: '{value}%' } }, { type: 'value', name: '回撤', axisLabel: { formatter: '{value}%' } }], dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: [{ name: 'U2 年化收益', type: 'line', showSymbol: false, lineStyle: { color: STYLE.U2.color }, data: heatRows.filter((row) => row.horizon === horizon).map((row) => row.annualizedReturn * 100) }, { name: 'U2 最大回撤', type: 'line', yAxisIndex: 1, showSymbol: false, lineStyle: { color: '#B45309', type: 'dashed' }, data: heatRows.filter((row) => row.horizon === horizon).map((row) => row.maxDrawdown * 100) }] }} style={{ height: 370 }} notMerge /><Guide>关注最差起点和连续低迷区，而不是只看全期均值。</Guide></Card>

    <Card data-testid="dlv3-entry-section-9" data-fingerprint={sectionFingerprints[9]} title={<ExplainedTitle title="9. 分块 / 逐年收益热力图">默认每 122 个真实交易日一个色块；61 日近似季度，122 日约为半年，末块显示实际交易日数。</ExplainedTitle>}><Segmented className="mb-3" value={returnHeatMode} onChange={(value) => setReturnHeatMode(value as 'year' | '61' | '122')} options={[{ value: '61', label: '61日（季度）' }, { value: '122', label: '122日（半年）' }, { value: 'year', label: '自然年' }]} /><ReactECharts option={{ animation: false, tooltip: { formatter: (params: any) => `${historyStrategies[params.data[1]]?.label}<br/>${blockLabels[params.data[0]]}：${params.data[2].toFixed(2)}%` }, grid: { left: 110, right: 20, top: 20, bottom: 72 }, xAxis: { type: 'category', data: blockLabels, axisLabel: { rotate: returnHeatMode === 'year' ? 0 : 45 } }, yAxis: { type: 'category', data: historyStrategies.map((row) => row.label) }, visualMap: { min: -10, max: 20, calculable: true, orient: 'horizontal', left: 'center', bottom: 0, inRange: { color: ['#B91C1C', '#F8FAFC', '#0B6E69'] } }, dataZoom: returnHeatMode === 'year' ? [] : [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 30 }], series: [{ type: 'heatmap', data: blockHeatData, label: { show: true, formatter: (params: any) => `${params.data[2].toFixed(1)}%` } }] }} style={{ height: 410 }} notMerge /><Guide>连续红块比单个负收益块更值得关注；这里使用 2006-11 至 2026-10 的 U2 长历史，不与短窗口机制对照混用。</Guide></Card>

    <Card data-testid="dlv3-entry-section-10" data-fingerprint={sectionFingerprints[10]} title={<ExplainedTitle title="10. 风险—收益散点图">策略点和逐股票点分开显示；横轴年化波动、纵轴年化收益、气泡大小反映 Sharpe 绝对值。</ExplainedTitle>}><Segmented className="mb-3" value={riskMode} onChange={(value) => setRiskMode(value as 'strategy' | 'instrument')} options={[{ value: 'strategy', label: '策略' }, { value: 'instrument', label: '逐股票' }]} /><ReactECharts option={{ animation: false, tooltip: { formatter: (params: any) => `${params.data[3]}<br/>年化 ${params.data[1].toFixed(2)}%<br/>波动 ${params.data[0].toFixed(2)}%<br/>Sharpe ${params.data[2].toFixed(2)}` }, grid: { left: 58, right: 20, top: 30, bottom: 45 }, xAxis: { type: 'value', name: '年化波动', axisLabel: { formatter: '{value}%' } }, yAxis: { type: 'value', name: '年化收益', axisLabel: { formatter: '{value}%' } }, series: [{ type: 'scatter', symbolSize: (value: number[]) => Math.max(8, Math.min(30, Math.abs(value[2]) * 12)), label: riskMode === 'strategy' ? { show: true, position: 'top', formatter: (params: any) => String(params.data[3]).split(' ')[0] } : { show: false }, itemStyle: { color: riskMode === 'strategy' ? '#0B6E69' : '#2D5BFF', opacity: .78 }, data: riskMode === 'strategy' ? (activeLongStrategy ? [activeLongStrategy] : strategies).map((row) => [row.summary.metrics.annualizedVolatility * 100, row.summary.metrics.annualizedReturn * 100, row.summary.metrics.sharpe, row.label]) : (cohort?.analytics?.instrumentRiskReturn ?? dashboard.instrumentRiskReturn).map((row) => [row.annualizedVolatility * 100, row.annualizedReturn * 100, row.sharpe, `${metadata.get(row.symbol)?.name ?? '名称待核验'} ${row.symbol}`]) }] }} style={{ height: 390 }} notMerge /><Guide>所有点均从当前起投日重新计算；逐股票视图用于识别组合是否被少数高风险名称驱动。</Guide></Card>

    <Card data-testid="dlv3-entry-section-11" data-fingerprint={sectionFingerprints[11]} title={<ExplainedTitle title="11. 静态策略资产桶累计毛收益贡献">每个柱子是一只股票，拆分价格、现金分红和送转价值；U2 使用长历史归因，其余机制对照保留冻结短窗口。</ExplainedTitle>}><Segmented className="mb-3" value={attributionArm} onChange={(value) => setAttributionArm(value as Dlv3BacktestArm)} options={attributionStrategies.map((row) => ({ value: row.arm, label: row.arm }))} /><ReactECharts option={(() => { const rows = attributionStrategies.find((row) => row.arm === attributionArm)?.grossContributions ?? []; return { animation: false, tooltip: { trigger: 'axis' }, legend: { data: ['价格贡献', '现金分红', '送转价值'] }, grid: { left: 70, right: 20, top: 45, bottom: 80 }, xAxis: { type: 'category', data: rows.map((row) => `${metadata.get(row.symbol)?.name ?? row.symbol}\n${row.symbol}`), axisLabel: { rotate: 45 } }, yAxis: { type: 'value', name: '累计毛贡献(元)' }, dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: [{ name: '价格贡献', type: 'bar', stack: 'gross', itemStyle: { color: STYLE[attributionArm].color }, data: rows.map((row) => row.priceContribution) }, { name: '现金分红', type: 'bar', stack: 'gross', itemStyle: { color: '#C97A16' }, data: rows.map((row) => row.dividendContribution) }, { name: '送转价值', type: 'bar', stack: 'gross', itemStyle: { color: '#7A4EAB' }, data: rows.map((row) => row.stockActionContribution) }] } })()} style={{ height: 430 }} notMerge /><Guide>切换策略后逐股票展示，不把多只股票合并成一个“权益桶”；净收益还需扣交易成本。</Guide></Card>

    <Drawer width={Math.min(880, window.innerWidth)} open={Boolean(detailStrategy)} onClose={() => setDetailStrategy(null)} title={detailStrategy ? `${detailStrategy.label} · 涉及标的` : '策略详情'}>{detailStrategy ? <><Alert type="info" showIcon message={`${detailStrategy.symbols.length} 只历史涉及标的`} description="双击标的或聚焦后按 Enter，查看同一封存 raw-close 的单一价格曲线。" /><Table className="mt-3" size="small" pagination={{ pageSize: 12 }} rowKey={(symbol) => symbol} dataSource={detailStrategy.symbols} columns={[{ title: '证券', render: (symbol: string) => <><strong>{metadata.get(symbol)?.name ?? '名称待核验'}</strong><div><code>{symbol}</code></div></> }, { title: '行业', render: (symbol: string) => metadata.get(symbol)?.industryName ?? '行业待核验' }, { title: '曲线', render: () => '未复权收盘 · 起点=100' }]} onRow={(symbol) => ({ tabIndex: 0, className: 'cursor-pointer', onDoubleClick: () => setDetailSymbol(symbol), onKeyDown: (event) => event.key === 'Enter' && setDetailSymbol(symbol) })} /></> : null}</Drawer>

    <Modal width={Math.min(980, window.innerWidth - 24)} open={Boolean(detailSymbol)} onCancel={() => setDetailSymbol(null)} footer={<Button onClick={() => setDetailSymbol(null)}>关闭</Button>} title={detailSymbol ? `${metadata.get(detailSymbol)?.name ?? '名称待核验'} ${detailSymbol} · 单一标的未复权收盘曲线` : '标的曲线'}>{detailSymbol ? detailSeries ? <ReactECharts option={{ animation: false, tooltip: { trigger: 'axis', formatter: (rows: any) => { const row = Array.isArray(rows) ? rows[0] : rows; const point = detailSeries[row.dataIndex]; return `${point?.date}<br/>收盘 ¥${point?.close.toFixed(2)}<br/>归一 ${point?.normalized.toFixed(2)}` } }, grid: { left: 55, right: 20, top: 20, bottom: 45 }, xAxis: { type: 'category', data: detailSeries.map((row) => row.date) }, yAxis: { type: 'value', name: '归一净值' }, dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: [{ type: 'line', showSymbol: false, lineStyle: { color: '#2D5BFF', width: 2 }, data: detailSeries.map((row) => row.normalized) }] }} style={{ height: 430 }} notMerge /> : <div className="flex h-72 items-center justify-center gap-2"><Spin /><span>正在读取该标的封存曲线</span></div> : null}</Modal>

    <Modal width={Math.min(1180, window.innerWidth - 24)} open={Boolean(point)} onCancel={() => setPoint(null)} footer={<Button onClick={() => setPoint(null)}>关闭</Button>} title={point ? `${point.date} · ${point.arm} 时点仓位拆分` : '时点仓位'}>{point ? <>
      <Descriptions size="small" column={{ xs: 1, sm: 3 }} items={[{ key: 'equity', label: '权益仓位', children: pct(point.equity) }, { key: 'cash', label: '现金', children: pct(point.cash) }, { key: 'reason', label: '原因', children: point.reason }]} />
      {point.holdings.length ? <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.35fr)]">
        <div>
          <ReactECharts
            option={{
              animation: false,
              tooltip: { formatter: (params: any) => `${params.data.name}<br/>组合总权重 ${pct(params.data.value)}${params.data.marketValue == null ? '' : `<br/>市值 ${money(params.data.marketValue)}`}` },
              series: [{
                type: 'pie',
                radius: ['34%', '70%'],
                center: ['50%', '48%'],
                selectedMode: 'single',
                selectedOffset: 10,
                avoidLabelOverlap: true,
                labelLayout: { hideOverlap: true },
                labelLine: { length: 12, length2: 8 },
                label: { formatter: (params: any) => `${params.data.shortName}\n${pct(params.data.value)}` },
                emphasis: { label: { show: true, fontWeight: 'bold' } },
                data: [
                  { name: '现金', shortName: '现金', value: point.cash, symbol: null, itemStyle: { color: '#CBD5E1' }, label: { show: true } },
                  ...point.holdings.map((holding) => ({
                    name: `${holding.name} ${holding.symbol}`,
                    shortName: holding.name,
                    symbol: holding.symbol,
                    value: holding.weight,
                    marketValue: holding.value,
                    selected: holding.symbol === pointSymbol,
                    label: { show: holding.symbol === pointSymbol || holding.weight >= 0.03 },
                  })),
                ],
              }],
            }}
            style={{ height: 390 }}
            notMerge
            onEvents={{ click: (params: any) => { if (params.data.symbol) setPointSymbol(params.data.symbol) } }}
          />
          <div className="mb-2 text-center text-xs leading-5 text-slate-500">饼图按组合总资产计权；小仓位标签收起，完整持仓保留在下方清单。</div>
          <div className="grid gap-2 sm:grid-cols-2" aria-label="可聚焦持仓标的">{[...point.holdings].sort((a, b) => b.weight - a.weight).map((holding) => <button key={holding.symbol} type="button" className={`rounded-md border px-3 py-2 text-left text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${pointSymbol === holding.symbol ? 'border-teal-700 bg-teal-50' : 'border-slate-200 bg-white'}`} onClick={() => setPointSymbol(holding.symbol)}><strong className="block text-sm text-slate-900">{holding.name} · {pct(holding.weight)}</strong><span className="text-slate-500">{holding.symbol} · {holding.industryName}</span></button>)}</div>
        </div>
        <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-3">{(() => { const holding = point.holdings.find((row) => row.symbol === pointSymbol); return holding ? <div className="mb-2"><strong>{holding.name} <code>{holding.symbol}</code></strong><div className="text-sm text-slate-500">{holding.industryName} · {holding.industryCode} · 仓位 {pct(holding.weight)} · 市值 {money(holding.value)}</div></div> : null })()}{pointSeries ? <ReactECharts option={{ animation: false, tooltip: { trigger: 'axis', formatter: (rows: any) => { const row = Array.isArray(rows) ? rows[0] : rows; const item = pointSeries[row.dataIndex]; return `${item?.date}<br/>未复权收盘 ¥${item?.close.toFixed(2)}<br/>归一 ${item?.normalized.toFixed(2)}` } }, grid: { left: 58, right: 18, top: 20, bottom: 48 }, xAxis: { type: 'category', data: pointSeries.map((row) => row.date) }, yAxis: { type: 'value', name: '归一净值' }, dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 2 }], series: [{ type: 'line', showSymbol: false, lineStyle: { color: '#0B6E69', width: 2.4 }, areaStyle: { color: 'rgba(11,110,105,.08)' }, data: pointSeries.map((row) => row.normalized) }] }} style={{ height: 430 }} notMerge /> : <div className="flex h-80 items-center justify-center gap-2"><Spin /><span>正在读取标的价格曲线</span></div>}</div>
      </div> : <Empty description="该时点为全现金，没有股票仓位" />}
    </> : null}</Modal>
  </div>
}
