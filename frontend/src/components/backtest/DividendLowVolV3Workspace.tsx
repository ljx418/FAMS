import { DownloadOutlined, ExperimentOutlined, InfoCircleOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Collapse, Descriptions, Empty, Progress, Segmented, Skeleton, Table, Tag, Timeline } from 'antd'
import axios from 'axios'
import type { EChartsOption } from 'echarts'
import ReactECharts from 'echarts-for-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import type { Dlv3ArtifactEntry, Dlv3MaintenanceCatalog, Dlv3PageState, Dlv3PerformanceArm, Dlv3ReleaseState, Dlv3Study, Dlv3U2Evidence } from '../../types/dividendLowVolV3'
import { DividendLowVolV3BacktestDashboard } from './DividendLowVolV3BacktestDashboard'

const API = '/api/v1/research/dividend-low-vol-v3'
const USER_ID = 'default'
const ARM_STYLE: Record<string, { color: string; lineType: 'solid' | 'dashed' | 'dotted'; label: string }> = {
  U2: { color: '#0B6E69', lineType: 'solid', label: 'U2 冻结研究基线' },
  R0: { color: '#2D5BFF', lineType: 'solid', label: 'R0 纯选股' },
  R1: { color: '#087E8B', lineType: 'dashed', label: 'R1 分阶段建仓' },
  R2: { color: '#C97A16', lineType: 'dotted', label: 'R2 核心/卫星' },
  B0: { color: '#5B6770', lineType: 'dashed', label: 'B0 沪深300全收益' },
  B1: { color: '#7A4EAB', lineType: 'dotted', label: 'B1 红利低波全收益' },
  P0: { color: '#8B95A1', lineType: 'dotted', label: 'P0 512890（仅代理）' },
}

type RenderedSeries = { key: string; label: string; color: string; lineType: 'solid' | 'dashed' | 'dotted' }

function SeriesLegend({ series, testId }: { series: RenderedSeries[]; testId: string }) {
  return <div className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600" aria-label="当前实际渲染曲线图例" data-testid={testId}>
    {series.map((item) => <span key={item.key} data-series-key={item.key} className="inline-flex items-center gap-2">
      <span className="h-1 w-9" style={{ background: item.lineType === 'solid' ? item.color : `repeating-linear-gradient(90deg, ${item.color} 0 7px, transparent 7px ${item.lineType === 'dotted' ? 10 : 12}px)` }} aria-hidden="true" />
      {item.label}
    </span>)}
  </div>
}

const pct = (value: number | null | undefined, digits = 2) => value == null ? '不可计算' : `${(value * 100).toFixed(digits)}%`
const decimal = (value: number | null | undefined, digits = 2) => value == null ? '不可计算' : value.toFixed(digits)
const money = (value: number | null | undefined) => value == null ? '缺失' : `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
const shortHash = (value: string | null | undefined) => value ? `${value.slice(0, 10)}…${value.slice(-8)}` : '缺失'
const feeCny = (fees: Dlv3PerformanceArm['center']['fees']) => (fees.commissionFen + fees.stampDutyFen + fees.slippageFen + fees.dividendTaxFen) / 100

const U2_MECHANISM_ROWS = [
  { key: 'selection', mechanism: 'PIT 选股与排名', long25: '已进入', detail: 'E01–E17 资格/证据、股息低波综合分，按分数降序、证券代码升序确定性排名。', impact: '避免未来数据、当前成分和运行时顺序泄漏。' },
  { key: 'dividend', mechanism: '股息质量与断路器', long25: '已进入', detail: '近 12 月 DPS 较前 12 月削减≥20%、连续两年 CFO/归母净利润<0.8、派息与现金流背离时失败关闭。', impact: '减少“高股息但不可持续”陷阱。' },
  { key: 'budget', mechanism: '集中度与现金防护', long25: '已进入', detail: '单股≤3%、一级行业≤15%、总权益≤60%；剩余是现金，不强行归一化满仓。', impact: '分散个股/行业大跌，代价是长期现金拖累。' },
  { key: 'volatility', mechanism: '波动率自适应降仓', long25: '已进入', detail: '60 交易日年化波动率与 8% 目标比较，权益乘数限于 0.5–1.0。', impact: '高波动时降低风险，不是择时清仓保证。' },
  { key: 'actions', mechanism: '分红与送转', long25: '部分进入', detail: '未复权价格配显式现金分红/送转；LONG25 按除息日即时入账、0% haircut。', impact: '不重复计入分红，但未复制 payDate 应收和持有期红利税。' },
  { key: 'satellite', mechanism: '低买高卖卫星袖套', long25: '未进入', detail: 'Gate 5 已有 70/30 核心—卫星；20 日、2σ Bollinger，%B≤0.05 买、%B≥0.55 卖。', impact: '属执行层能力；当前 LONG25 收益不包含这项交易贡献。' },
  { key: 'lifecycle', mechanism: '分批建仓与基本面退出', long25: '未进入', detail: 'Gate 5 已有 40/70/100 建仓、批次间≥10 交易日；连续两月硬过滤失败退出。', impact: '当前 LONG25 按月度目标直接调整，不能用该曲线证明分批/退出效果。' },
  { key: 'execution', mechanism: '成交时点、税费与滑点', long25: '研究简化', detail: 'LONG25 用有效日未复权收盘与 5bps 聚合换手成本；未纳入下一日 raw open、最低佣金、历史印花税、方向滑点。', impact: '可用于描述性研究，不构成实盘可成交性证明。' },
] as const

function U2MechanismDisclosure() {
  return <Card title="冻结交易机制与长回测边界" extra={<Tag color="gold">U2 LONG25 非实盘许可</Tag>} data-testid="dlv3-mechanism-disclosure">
    <Alert type="info" showIcon message="结论：分红、集中度限制和波动降仓已进入 LONG25；低买高卖卫星机制尚未进入这条绩效曲线。" description="系统已有的执行模块不等于已被当前回测验证；下表以实际调用链为准。" />
    <div className="mt-4 max-w-full overflow-x-auto">
      <Table size="small" pagination={false} rowKey="key" dataSource={[...U2_MECHANISM_ROWS]} scroll={{ x: 1000 }} columns={[
        { title: '机制', dataIndex: 'mechanism', width: 190, render: (value: string) => <strong>{value}</strong> },
        { title: 'U2-LONG25', dataIndex: 'long25', width: 120, render: (value: string) => <Tag color={value === '已进入' ? 'green' : value === '未进入' ? 'volcano' : 'gold'}>{value}</Tag> },
        { title: '冻结规则', dataIndex: 'detail', width: 440 },
        { title: '投资影响 / 限制', dataIndex: 'impact', width: 330 },
      ]} />
    </div>
  </Card>
}

function inferState(status: string | undefined, errorStatus?: number): Dlv3PageState {
  if (errorStatus === 401 || errorStatus === 403) return 'unauthorized'
  if (errorStatus) return 'failed'
  if (!status) return 'empty'
  const normalized = status.toLowerCase()
  if (normalized.includes('partial')) return 'partial'
  if (normalized.includes('blocked')) return 'blocked'
  if (normalized.includes('failed')) return 'failed'
  if (normalized.includes('stale')) return 'stale'
  if (normalized === 'completed' || normalized === 'ready' || normalized === 'accepted') return 'ready'
  return 'failed'
}

const stateAlert: Record<Exclude<Dlv3PageState, 'ready' | 'loading'>, { type: 'info' | 'warning' | 'error'; title: string; detail: string }> = {
  empty: { type: 'info', title: '尚无研究制品', detail: '先在受控研究流程中创建 study；页面不会用演示数据代替。' },
  partial: { type: 'warning', title: '研究只完成了一部分', detail: '成功分片仍可审阅，但失败窗口和缺失项必须同时保留。' },
  blocked: { type: 'warning', title: '研究被数据或合同阻断', detail: '阻断状态不等于通过，也不会生成交易计划。' },
  failed: { type: 'error', title: '研究制品读取失败', detail: '检查后端配置与任务中心；页面已清空上一策略缓存。' },
  stale: { type: 'warning', title: '研究证据已过期', detail: '版本或事实发生变化，需要创建新 generation 后再复核。' },
  unauthorized: { type: 'error', title: '没有访问此研究的权限', detail: '当前用户不可读取 release、study 或 artifact 身份。' },
}

const MetricStrip = ({ arms }: { arms: Dlv3PerformanceArm[] }) => (
  <div className="grid gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 xl:grid-cols-3" data-testid="dlv3-metric-strip">
    {arms.map((item) => {
      const style = ARM_STYLE[item.arm]
      return <article key={item.arm} className="bg-white p-4" aria-label={`${style.label} 核心指标`}>
        <div className="flex items-center justify-between gap-2">
          <strong className="text-slate-950">{style.label}</strong>
          <span className="h-1 w-12" style={{ background: `repeating-linear-gradient(90deg, ${style.color} 0 8px, transparent 8px 12px)` }} aria-hidden="true" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm tabular-nums">
          <div><div className="text-slate-500">总收益</div><div className="text-lg font-semibold text-slate-950">{pct(item.center.metrics.totalReturn)}</div></div>
          <div><div className="text-slate-500">年化</div><div className="text-lg font-semibold text-slate-950">{pct(item.center.metrics.cagr)}</div></div>
          <div><div className="text-slate-500">Sharpe</div><div className="font-semibold text-slate-950">{decimal(item.center.metrics.sharpe, 3)}</div></div>
          <div><div className="text-slate-500">最大回撤</div><div className="font-semibold text-slate-950">{pct(item.center.metrics.maxDrawdown)}</div></div>
          <div><div className="text-slate-500">平均现金</div><div className="font-semibold text-slate-950">{pct(item.center.averageCashWeight)}</div></div>
          <div><div className="text-slate-500">单边换手</div><div className="font-semibold text-slate-950">{decimal(item.center.turnover.oneWayTurnover)}</div></div>
        </div>
      </article>
    })}
  </div>
)

function EquityChart({ arms }: { arms: Dlv3PerformanceArm[] }) {
  const option: EChartsOption = useMemo(() => ({
    animation: false,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { top: 0, data: arms.map((arm) => ARM_STYLE[arm.arm].label), textStyle: { color: '#334155' } },
    grid: { left: 52, right: 22, top: 48, bottom: 38 },
    xAxis: { type: 'category', boundaryGap: false, data: arms[0]?.center.metrics.dailyReturnDates ?? [], axisLabel: { color: '#64748B' } },
    yAxis: { type: 'value', name: '累计收益', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    series: arms.map((arm) => {
      let cumulative = 1
      const values = (arm.center.metrics.dailyReturns ?? []).map((value) => { cumulative *= 1 + value; return (cumulative - 1) * 100 })
      const style = ARM_STYLE[arm.arm]
      return { name: style.label, type: 'line' as const, showSymbol: false, lineStyle: { color: style.color, type: style.lineType, width: 2 }, data: values }
    }),
  }), [arms])
  const summary = arms.map((arm) => `${arm.arm}期末${pct(arm.center.metrics.totalReturn)}`).join('；')
  return <div role="img" aria-label={`R0、R1、R2累计收益曲线。${summary}`}><ReactECharts option={option} style={{ height: 360, width: '100%' }} notMerge /></div>
}

function U2HistoryChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const option: EChartsOption = useMemo(() => ({
    animation: false,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { top: 0, data: ['U2 累计收益', 'U2 回撤'], textStyle: { color: '#334155' } },
    grid: [
      { left: 56, right: 22, top: 48, height: '54%' },
      { left: 56, right: 22, top: '72%', height: '18%' },
    ],
    xAxis: [
      { type: 'category', boundaryGap: false, data: evidence.path.map((row) => row.date), axisLabel: { show: false } },
      { type: 'category', boundaryGap: false, gridIndex: 1, data: evidence.path.map((row) => row.date), axisLabel: { color: '#64748B' } },
    ],
    yAxis: [
      { type: 'value', name: '累计收益', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
      { type: 'value', name: '回撤', gridIndex: 1, max: 0, axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#F1F5F9' } } },
    ],
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1] }, { type: 'slider', xAxisIndex: [0, 1], bottom: 2, height: 18 }],
    series: [
      { name: 'U2 累计收益', type: 'line', showSymbol: false, lineStyle: { color: '#0B6E69', width: 2.4 }, areaStyle: { color: 'rgba(11,110,105,.08)' }, data: evidence.path.map((row) => row.cumulativeReturn * 100) },
      { name: 'U2 回撤', type: 'line', xAxisIndex: 1, yAxisIndex: 1, showSymbol: false, lineStyle: { color: '#B45309', width: 1.6 }, areaStyle: { color: 'rgba(180,83,9,.12)' }, data: evidence.path.map((row) => row.drawdown * 100) },
    ],
  }), [evidence])
  return <div role="img" aria-label={`U2历史累计收益与回撤，年化${pct(evidence.summary.metrics.annualizedReturn)}，最大回撤${pct(evidence.summary.metrics.maxDrawdown)}`}><ReactECharts option={option} style={{ height: 460, width: '100%' }} notMerge /></div>
}

function U2ComparisonChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const actual = useMemo(() => {
    const u2 = {
      id: 'U2' as const, label: ARM_STYLE.U2.label, role: 'research_baseline' as const, proxyOnly: false, sourceSha256: evidence.artifactSha256,
      points: evidence.path.map((row) => ({ date: row.date, cumulativeReturn: row.cumulativeReturn })),
    }
    return [u2, ...evidence.benchmarkSeries].filter((row) => row.points.length > 0)
  }, [evidence])
  const legend = actual.map((row) => ({ key: row.id, ...ARM_STYLE[row.id] }))
  const option: EChartsOption = useMemo(() => ({
    animation: false,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    grid: { left: 56, right: 22, top: 18, bottom: 44 },
    xAxis: { type: 'category', boundaryGap: false, data: actual[0]?.points.map((row) => row.date) ?? [], axisLabel: { color: '#64748B', hideOverlap: true } },
    yAxis: { type: 'value', name: '累计收益', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 2, height: 18 }],
    series: actual.map((row) => ({ name: row.label, type: 'line' as const, showSymbol: false, lineStyle: { color: ARM_STYLE[row.id].color, type: ARM_STYLE[row.id].lineType, width: row.id === 'U2' ? 2.5 : 1.8 }, data: row.points.map((point) => point.cumulativeReturn * 100) })),
  }), [actual])
  return <div data-testid="dlv3-u2-comparison-chart">
    <SeriesLegend series={legend} testId="dlv3-u2-comparison-legend" />
    <div role="img" aria-label={`实际比较曲线：${legend.map((row) => row.label).join('、')}`}><ReactECharts option={option} style={{ height: 390, width: '100%' }} notMerge /></div>
    <p className="mb-0 mt-2 text-xs leading-5 text-slate-500">B0/B1 是正式比较基准（全收益）；P0 仅作代理诊断，是 512890 未复权收盘序列，不参与晋升。</p>
  </div>
}

const METRIC_VIEW = {
  sharpe: { label: '滚动 Sharpe', key: 'sharpe', scale: 1 },
  totalReturn: { label: '滚动收益', key: 'totalReturn', scale: 100 },
  annualizedVolatility: { label: '滚动波动率', key: 'annualizedVolatility', scale: 100 },
} as const

function RollingMetricsChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const [metric, setMetric] = useState<keyof typeof METRIC_VIEW>('sharpe')
  const rows = (evidence.analytics?.rolling ?? []).filter((row) => row.status === 'computed')
  const arms = (['R0', 'R1', 'R2'] as const).filter((arm) => rows.some((row) => row.arm === arm))
  const legend = arms.map((arm) => ({ key: arm, ...ARM_STYLE[arm] }))
  const view = METRIC_VIEW[metric]
  const dates = [...new Set(rows.map((row) => row.endDate))].sort()
  const option: EChartsOption = useMemo(() => ({
    animation: false, tooltip: { trigger: 'axis' }, grid: { left: 56, right: 22, top: 18, bottom: 45 },
    xAxis: { type: 'category', data: dates, axisLabel: { color: '#64748B', hideOverlap: true } },
    yAxis: { type: 'value', name: view.label, axisLabel: { color: '#64748B', formatter: view.scale === 100 ? '{value}%' : '{value}' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 2, height: 18 }],
    series: arms.map((arm) => { const byDate = new Map(rows.filter((row) => row.arm === arm).map((row) => [row.endDate, row.metrics[view.key]])); return { name: ARM_STYLE[arm].label, type: 'line' as const, showSymbol: false, connectNulls: false, lineStyle: { color: ARM_STYLE[arm].color, type: ARM_STYLE[arm].lineType, width: 2 }, data: dates.map((date) => { const value = byDate.get(date); return value == null ? null : value * view.scale }) } }),
  }), [arms, dates, rows, view])
  return <div data-testid="dlv3-rolling-chart">
    <Segmented className="mb-3" value={metric} onChange={(value) => setMetric(value as keyof typeof METRIC_VIEW)} options={Object.entries(METRIC_VIEW).map(([value, item]) => ({ value, label: item.label }))} />
    <SeriesLegend series={legend} testId="dlv3-rolling-legend" />
    <div role="img" aria-label={`${view.label}，实际序列：${legend.map((row) => row.label).join('、')}`}><ReactECharts option={option} style={{ height: 350, width: '100%' }} notMerge /></div>
  </div>
}

function StressChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const dimensions = [...new Set((evidence.analytics?.stress ?? []).map((row) => row.dimension))]
  const [dimension, setDimension] = useState(dimensions[0] ?? '')
  const rows = (evidence.analytics?.stress ?? []).filter((row) => row.dimension === dimension && row.status === 'computed')
  const arms = (['R0', 'R1', 'R2'] as const).filter((arm) => rows.some((row) => row.arm === arm))
  const legend = arms.map((arm) => ({ key: arm, ...ARM_STYLE[arm] }))
  const values = [...new Set(rows.map((row) => String(row.value)))].sort((a, b) => Number(a) - Number(b))
  const option: EChartsOption = useMemo(() => ({
    animation: false, tooltip: { trigger: 'axis' }, grid: { left: 56, right: 22, top: 18, bottom: 42 },
    xAxis: { type: 'category', name: dimension, data: values, axisLabel: { color: '#64748B' } },
    yAxis: { type: 'value', name: '总收益', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    series: arms.map((arm) => { const byValue = new Map(rows.filter((row) => row.arm === arm).map((row) => [String(row.value), row.metrics.totalReturn])); return { name: ARM_STYLE[arm].label, type: 'line' as const, symbol: arm === 'R0' ? 'circle' : arm === 'R1' ? 'rect' : 'diamond', lineStyle: { color: ARM_STYLE[arm].color, type: ARM_STYLE[arm].lineType }, itemStyle: { color: ARM_STYLE[arm].color }, data: values.map((value) => { const observed = byValue.get(value); return observed == null ? null : observed * 100 }) } }),
  }), [arms, dimension, rows, values])
  return <div data-testid="dlv3-stress-chart"><Segmented className="mb-3" value={dimension} onChange={(value) => setDimension(String(value))} options={dimensions.map((value) => ({ value, label: value }))} /><SeriesLegend series={legend} testId="dlv3-stress-legend" /><div role="img" aria-label={`${dimension}压力收益，实际序列：${legend.map((row) => row.label).join('、')}`}><ReactECharts option={option} style={{ height: 330, width: '100%' }} notMerge /></div></div>
}

function RegimeChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const arms = (evidence.analytics?.regime.arms ?? []).filter((row) => row.cells.length > 0)
  const labels = [...new Set(arms.flatMap((row) => row.cells.map((cell) => cell.label)))]
  const legend = arms.map((row) => ({ key: row.arm, ...ARM_STYLE[row.arm] }))
  const option: EChartsOption = useMemo(() => ({
    animation: false, tooltip: { trigger: 'axis' }, grid: { left: 56, right: 22, top: 18, bottom: 58 },
    xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748B', rotate: 24 } },
    yAxis: { type: 'value', name: '状态收益', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    series: arms.map((row) => ({ name: ARM_STYLE[row.arm].label, type: 'bar' as const, itemStyle: { color: ARM_STYLE[row.arm].color, decal: { symbol: row.arm === 'R0' ? 'circle' : row.arm === 'R1' ? 'rect' : 'diamond', dashArrayX: [1, 0], dashArrayY: [3, 4] } }, data: labels.map((label) => (row.cells.find((cell) => cell.label === label)?.totalReturn ?? 0) * 100) })),
  }), [arms, labels])
  return <div data-testid="dlv3-regime-chart"><SeriesLegend series={legend} testId="dlv3-regime-legend" /><div role="img" aria-label={`市场状态收益，实际序列：${legend.map((row) => row.label).join('、')}`}><ReactECharts option={option} style={{ height: 350, width: '100%' }} notMerge /></div><p className="mb-0 text-xs text-slate-500">{evidence.analytics?.regime.rule}；{evidence.analytics?.regime.dayCount ?? 0} 个日标签，样本不足格仍保留。</p></div>
}

function ConcentrationAttributionChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const available = (evidence.analytics?.attribution ?? []).filter((row) => row.symbolContributions.length > 0)
  const [arm, setArm] = useState(available[0]?.arm ?? 'R0')
  const selected = available.find((row) => row.arm === arm)
  const contributions = [...(selected?.symbolContributions ?? [])].sort((a, b) => Math.abs(b.netContributionFen) - Math.abs(a.netContributionFen))
  const centers = (evidence.analytics?.concentration.centers ?? []).filter((row) => row.concentration.concentration != null)
  const legend: RenderedSeries[] = [
    ...(contributions.length ? [{ key: `${arm}-attribution`, label: `${ARM_STYLE[arm].label} 标的净贡献`, color: ARM_STYLE[arm].color, lineType: ARM_STYLE[arm].lineType }] : []),
    ...(centers.length ? [{ key: 'concentration', label: '正贡献集中度', color: '#B45309', lineType: 'dashed' as const }] : []),
  ]
  const option: EChartsOption = useMemo(() => ({
    animation: false, tooltip: { trigger: 'axis' }, grid: [{ left: 62, right: '55%', top: 20, bottom: 45 }, { left: '58%', right: 22, top: 20, bottom: 45 }],
    xAxis: [{ type: 'category', data: contributions.map((row) => row.key), axisLabel: { rotate: 35, color: '#64748B' } }, { type: 'category', gridIndex: 1, data: centers.map((row) => row.arm), axisLabel: { color: '#64748B' } }],
    yAxis: [{ type: 'value', name: '净贡献(元)', axisLabel: { color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } }, { type: 'value', gridIndex: 1, name: '集中度', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } }],
    series: [
      ...(contributions.length ? [{ name: `${ARM_STYLE[arm].label} 标的净贡献`, type: 'bar' as const, itemStyle: { color: ARM_STYLE[arm].color }, data: contributions.map((row) => row.netContributionFen / 100) }] : []),
      ...(centers.length ? [{ name: '正贡献集中度', type: 'bar' as const, xAxisIndex: 1, yAxisIndex: 1, itemStyle: { color: '#B45309', decal: { symbol: 'rect', dashArrayY: [3, 3] } }, data: centers.map((row) => (row.concentration.concentration ?? 0) * 100) }] : []),
    ],
  }), [arm, centers, contributions])
  return <div data-testid="dlv3-concentration-attribution-chart"><Segmented className="mb-3" value={arm} onChange={(value) => setArm(String(value) as 'R0' | 'R1' | 'R2')} options={available.map((row) => ({ value: row.arm, label: row.arm }))} /><SeriesLegend series={legend} testId="dlv3-concentration-attribution-legend" /><div role="img" aria-label={`集中度与归因，实际序列：${legend.map((row) => row.label).join('、')}`}><ReactECharts option={option} style={{ height: 370, width: '100%' }} notMerge /></div></div>
}

// Retained for the strategy workspace's legacy evidence vocabulary and isolated regression
// fixtures; the dedicated backtest route now renders the deeper U2 dashboard below.
void EquityChart
void RollingMetricsChart
void StressChart
void RegimeChart
void ConcentrationAttributionChart

function StartSensitivityChart({ evidence }: { evidence: Dlv3U2Evidence }) {
  const preferred = evidence.startSensitivity['252'] ?? Object.values(evidence.startSensitivity)[0]
  const rows = preferred?.heatmap ?? []
  const option: EChartsOption = useMemo(() => ({
    animation: false,
    tooltip: { trigger: 'axis', valueFormatter: (value) => `${Number(value).toFixed(2)}%` },
    legend: { top: 0, data: ['起点年化', '起点最大回撤'], textStyle: { color: '#334155' } },
    grid: { left: 56, right: 24, top: 48, bottom: 58 },
    xAxis: { type: 'category', data: rows.map((row) => row.startDate), axisLabel: { color: '#64748B', rotate: 35, hideOverlap: true } },
    yAxis: { type: 'value', axisLabel: { formatter: '{value}%', color: '#64748B' }, splitLine: { lineStyle: { color: '#E2E8F0' } } },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 4 }],
    series: [
      { name: '起点年化', type: 'scatter', symbolSize: 7, itemStyle: { color: '#2D5BFF' }, data: rows.map((row) => row.annualizedReturn * 100) },
      { name: '起点最大回撤', type: 'line', showSymbol: false, lineStyle: { color: '#C97A16', type: 'dashed' }, data: rows.map((row) => -row.maxDrawdown * 100) },
    ],
  }), [rows])
  return <div role="img" aria-label={`U2起点敏感性，共${rows.length}个冻结起点`}><ReactECharts option={option} style={{ height: 340, width: '100%' }} notMerge /></div>
}

function ForwardEvidencePlan() {
  return <Card title="前瞻证据与交易资格路线" data-testid="dlv3-forward-evidence-plan">
    <Alert type="info" showIcon message="当前只生成研究目标，不预测明日收盘价" description="月末前预览、正式月末目标和事后实现将按时间顺序追加；空白表示尚未发生，不会填入模拟收益。" />
    <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(280px,.75fr)]">
      <div className="grid gap-3 md:grid-cols-3" aria-label="历史、预测、实现三条证据泳道">
        <section className="border-l-4 border-[#0B6E69] bg-slate-50 p-4"><Tag color="green">已封存</Tag><h3 className="mb-2 mt-3 text-base font-semibold">历史回放</h3><p className="m-0 text-sm leading-6 text-slate-600">U2净值、回撤、起点敏感性、压力和失败门限。用于理解机制，不再调参。</p></section>
        <section className="border-l-4 border-[#2D5BFF] bg-slate-50 p-4"><Tag color="blue">准备中</Tag><h3 className="mb-2 mt-3 text-base font-semibold">事前目标</h3><p className="m-0 text-sm leading-6 text-slate-600">最后已完成交易日预览与正式月末目标分别封存，记录规则、数据截止日和目标仓位。</p></section>
        <section className="border-l-4 border-slate-300 bg-slate-50 p-4"><Tag>等待发生</Tag><h3 className="mb-2 mt-3 text-base font-semibold">事后实现</h3><p className="m-0 text-sm leading-6 text-slate-600">追加成交可行性、组合净值、基准、预测偏差与断路器；不得覆盖原预测。</p></section>
      </div>
      <Timeline items={[
        { color: 'green', children: <><strong>UF0 数据就绪</strong><div className="text-sm text-slate-500">1,504分区、300只成分、隔离shadow基础已验证</div></> },
        { color: 'blue', children: <><strong>月末目标验证</strong><div className="text-sm text-slate-500">当前门限；完成后进入无资金前瞻</div></> },
        { color: 'gray', children: <><strong>UF1 无资金影子</strong><div className="text-sm text-slate-500">至少20个合格交易日，优选40日</div></> },
        { color: 'gray', children: <><strong>UF1-UI 页面验收</strong><div className="text-sm text-slate-500">历史、预测、实现与偏差同页可追溯</div></> },
        { color: 'gray', children: <><strong>微量实仓与全周期回放</strong><div className="text-sm text-slate-500">另行授权，最多目标资本5%</div></> },
      ]} />
    </div>
  </Card>
}

function ArtifactTable({ entries, professional }: { entries: Dlv3ArtifactEntry[]; professional: boolean }) {
  return <div className="max-w-full overflow-x-auto" data-testid="dlv3-artifact-table">
    <Table size="small" pagination={false} rowKey="path" dataSource={entries} scroll={{ x: 760 }} columns={[
      { title: '证据', dataIndex: 'path', width: 230 },
      { title: '大小', dataIndex: 'bytes', width: 100, render: (value: number) => `${(value / 1024).toFixed(1)} KB` },
      ...(professional ? [{ title: 'SHA-256', dataIndex: 'sha256', width: 260, render: (value: string) => <code title={value}>{shortHash(value)}</code> }] : []),
      { title: '下载', dataIndex: 'downloadUrl', width: 110, render: (value: string, row: Dlv3ArtifactEntry) => <Button size="small" icon={<DownloadOutlined />} href={value} download={row.path}>下载</Button> },
    ]} />
  </div>
}

export function DividendLowVolV3Workspace({ view }: { view: 'strategy' | 'backtest' }) {
  const navigate = useNavigate()
  const [pageState, setPageState] = useState<Dlv3PageState>('loading')
  const [study, setStudy] = useState<Dlv3Study | null>(null)
  const [release, setRelease] = useState<Dlv3ReleaseState | null>(null)
  const [maintenance, setMaintenance] = useState<Dlv3MaintenanceCatalog | null>(null)
  const [u2Evidence, setU2Evidence] = useState<Dlv3U2Evidence | null>(null)
  const [artifacts, setArtifacts] = useState<Record<string, any>>({})
  const [professional, setProfessional] = useState(false)
  const [error, setError] = useState('')
  const [legacyWarning, setLegacyWarning] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setPageState('loading'); setError(''); setLegacyWarning(''); setStudy(null); setRelease(null); setMaintenance(null); setU2Evidence(null); setArtifacts({})
      if (view === 'backtest') { if (!cancelled) setPageState('ready'); return }
      try {
        const [maintenanceResponse, u2EvidenceResponse] = await Promise.all([
          axios.get<Dlv3MaintenanceCatalog>(`${API}/maintenance/catalog`, { params: { userId: USER_ID } }),
          axios.get<Dlv3U2Evidence>(`${API}/maintenance/versions/U2/evidence`, { params: { userId: USER_ID } }),
        ])
        if (!cancelled) {
          setMaintenance(maintenanceResponse.data); setU2Evidence(u2EvidenceResponse.data); setPageState('ready')
        }
        const [releaseResult, studiesResult] = await Promise.allSettled([
          axios.get<Dlv3ReleaseState>(`${API}/releases/current`, { params: { userId: USER_ID } }),
          axios.get<{ items: Array<{ studyId: string }> }>(`${API}/studies`, { params: { userId: USER_ID, limit: 20 } }),
        ])
        if (releaseResult.status === 'fulfilled' && !cancelled) setRelease(releaseResult.value.data)
        const studyId = studiesResult.status === 'fulfilled' ? studiesResult.value.data.items[0]?.studyId : undefined
        if (!studyId) {
          if (!cancelled) setLegacyWarning('Gate 7B 机制研究暂不可用；U2 冻结历史证据仍可独立审阅。')
          return
        }
        try {
          const studyResponse = await axios.get<Dlv3Study>(`${API}/studies/${encodeURIComponent(studyId)}`, { params: { userId: USER_ID } })
          const wanted = ['variants.json', 'narrative.json', 'failed-windows.json']
          const byPath = new Map(studyResponse.data.artifactManifest.entries.map((entry) => [entry.path, entry]))
          const resolved = await Promise.all(wanted.map(async (path) => {
            const entry = byPath.get(path)
            if (!entry) throw new Error(`manifest_missing:${path}`)
            const response = await axios.get(entry.downloadUrl)
            return [path, response.data] as const
          }))
          if (!cancelled) {
            setStudy(studyResponse.data); setArtifacts(Object.fromEntries(resolved)); setPageState(inferState(studyResponse.data.status))
          }
        } catch (legacyError) {
          if (!cancelled) setLegacyWarning(`Gate 7B 机制研究读取失败；U2 主证据未受影响。${axios.isAxiosError(legacyError) ? legacyError.response?.data?.message || legacyError.message : String(legacyError)}`)
        }
      } catch (requestError) {
        if (cancelled) return
        const status = axios.isAxiosError(requestError) ? requestError.response?.status : undefined
        setPageState(inferState(undefined, status)); setError(axios.isAxiosError(requestError) ? requestError.response?.data?.message || requestError.message : String(requestError))
      }
    }
    void load(); return () => { cancelled = true }
  }, [view])

  if (pageState === 'loading') return <div className="space-y-4" data-testid="dlv3-loading"><Skeleton active paragraph={{ rows: 8 }} /></div>
  if (pageState !== 'ready' && pageState !== 'partial') {
    const copy = stateAlert[pageState as Exclude<Dlv3PageState, 'ready' | 'loading'>]
    return <Alert type={copy.type} showIcon message={copy.title} description={error || copy.detail} data-testid={`dlv3-state-${pageState}`} />
  }
  if (view === 'backtest') return <main className="min-w-0 space-y-5 text-slate-900" data-testid="dlv3-backtest-workspace">
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-[#12263A] p-5 text-white md:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex gap-2"><Tag color="#0B6E69">U2 research baseline</Tag><Tag>production ineligible</Tag></div><h1 className="mb-2 mt-4 text-2xl font-semibold !text-white md:text-3xl">红利低波策略回测</h1><p className="m-0 max-w-3xl text-sm leading-7 !text-slate-200">按“投资组合策略回测”的布局与图表语法，统一查看测试口径、起点敏感性、持有期分布、仓位轨迹、逐年收益、风险收益和逐股票贡献。</p></div><Button icon={<SafetyCertificateOutlined />} onClick={() => navigate('/strategy-run/dividend-low-vol-v3')}>返回策略版本</Button></div>
    </section>
    <DividendLowVolV3BacktestDashboard />
  </main>
  if (!u2Evidence || !maintenance) return <Empty description="没有可展示的 U2 冻结研究证据" />

  const failed = artifacts['failed-windows.json']?.failed ?? []
  const narrative = artifacts['narrative.json']

  return <main className="min-w-0 space-y-5 text-slate-900" data-testid={`dlv3-${view}-workspace`}>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-[#12263A] text-white">
      <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1.45fr)_minmax(260px,.55fr)] md:p-7">
        <div>
          <div className="flex flex-wrap items-center gap-2"><Tag color="#087E8B">{release?.state ?? 'research_evidence_only'}</Tag><Tag color="#2D5BFF">{study?.artifactGeneration ?? 'U2 sealed evidence'}</Tag><Tag>P0 仅代理，不参与晋升</Tag></div>
          <h1 className="mb-2 mt-4 text-2xl font-semibold tracking-tight !text-white md:text-3xl">红利低波 v3：U2 历史证据与前瞻路线</h1>
          <p className="m-0 max-w-3xl text-sm leading-7 !text-slate-200">U2 是唯一前瞻研究基线。页面把历史回放、事前目标和事后实现分开呈现；Sharpe 与低回撤必须连同换手、现金暴露、压力失败和真实前瞻偏差一起判断。</p>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-3 rounded-xl border border-white/15 bg-white/5 p-4 text-sm">
          <div><dt className="text-slate-300">版本</dt><dd className="m-0 mt-1 font-semibold">{release?.release.version ?? u2Evidence.version.versionId}</dd></div>
          <div><dt className="text-slate-300">数据截至</dt><dd className="m-0 mt-1 font-semibold">2024-09-30</dd></div>
          <div><dt className="text-slate-300">研究日</dt><dd className="m-0 mt-1 font-semibold tabular-nums">{u2Evidence.path.length}</dd></div>
          <div><dt className="text-slate-300">失败窗口</dt><dd className="m-0 mt-1 font-semibold tabular-nums">{failed.length}</dd></div>
        </dl>
      </div>
    </section>

    {pageState === 'partial' ? <Alert type="warning" showIcon message="当前 generation 为 partial" description="失败分片与最差窗口保留在下方；不可标记为绿色完成。" /> : null}
    {legacyWarning ? <Alert type="warning" showIcon message="旧机制研究已降级" description={legacyWarning} data-testid="dlv3-legacy-warning" /> : null}
    <U2MechanismDisclosure />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Segmented value={professional ? 'professional' : 'plain'} onChange={(value) => setProfessional(value === 'professional')} options={[{ label: '普通解读', value: 'plain' }, { label: '专业证据', value: 'professional' }]} />
      <div className="flex flex-wrap gap-2">
        {view === 'strategy' ? <Button type="primary" icon={<ExperimentOutlined />} onClick={() => navigate('/backtest?mode=dividend-low-vol-v3')}>打开深度回测</Button> : <Button icon={<SafetyCertificateOutlined />} onClick={() => navigate('/strategy-run/dividend-low-vol-v3')}>返回策略版本</Button>}
        <Button disabled title="当前 Campaign 禁止订单能力">创建订单（未授权）</Button>
      </div>
    </div>

    {u2Evidence ? <>
      <section className="grid gap-px overflow-hidden border-y border-slate-200 bg-slate-200 sm:grid-cols-2 xl:grid-cols-6" aria-label="U2冻结研究指标">
        {[
          ['年化收益', pct(u2Evidence.summary.metrics.annualizedReturn)],
          ['Sharpe', decimal(u2Evidence.summary.metrics.sharpe, 3)],
          ['最大回撤', pct(u2Evidence.summary.metrics.maxDrawdown)],
          ['平均权益暴露', pct(u2Evidence.summary.averageEquityExposure)],
          ['年化换手', decimal(u2Evidence.summary.annualizedTurnover, 2)],
          ['门限', `${u2Evidence.gates.filter((gate) => gate.pass).length}/${u2Evidence.gates.length}`],
        ].map(([label, value]) => <div key={label} className="bg-white px-4 py-4"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-xl font-semibold tabular-nums text-slate-950">{value}</div></div>)}
      </section>
      <Card title="U2 冻结历史：收益与回撤" extra={<Tag color="gold">research baseline · production ineligible</Tag>}><U2HistoryChart evidence={u2Evidence} /></Card>
      <Card title="U2 与正式基准 / 代理对比" extra={<Tag color="purple">726 个共同交易日 · 不前填</Tag>}><U2ComparisonChart evidence={u2Evidence} /></Card>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,.55fr)]">
        <Card title="起点时间敏感性"><StartSensitivityChart evidence={u2Evidence} /></Card>
        <Card title="稳定性摘要"><div className="space-y-5">
          <div><div className="mb-2 flex justify-between text-sm"><span>正收益起点占比（252日）</span><strong>{pct(u2Evidence.startSensitivity['252']?.positiveShare)}</strong></div><Progress percent={(u2Evidence.startSensitivity['252']?.positiveShare ?? 0) * 100} showInfo={false} strokeColor="#0B6E69" /></div>
          <Descriptions column={1} size="small" items={[
            { key: 'p10', label: '起点年化 P10', children: pct(u2Evidence.startSensitivity['252']?.annualizedReturn.p10) },
            { key: 'worst', label: '最差起点年化', children: pct(u2Evidence.startSensitivity['252']?.annualizedReturn.worst) },
            { key: 'worstDay', label: '最差单日', children: pct(u2Evidence.summary.metrics.worstDay) },
            { key: 'drawdownDates', label: '最大回撤区间', children: `${u2Evidence.summary.metrics.maxDrawdownPeak} → ${u2Evidence.summary.metrics.maxDrawdownTrough}` },
            { key: 'recovery', label: '恢复日', children: u2Evidence.summary.metrics.recoveryDate ?? '尚未恢复' },
            { key: 'hash', label: '证据', children: <code title={u2Evidence.artifactSha256}>{shortHash(u2Evidence.artifactSha256)}</code> },
          ]} />
          <Alert type="warning" showIcon message="两项门限未通过" description="反向压力与资本/换手效率仍是生产晋级阻断项；页面展示不改变研究结论。" />
        </div></Card>
      </div>
    </> : null}

    <ForwardEvidencePlan />

    {study ? <Card title="Gate 7B 机制研究（历史对照）" extra={<span className="text-xs text-slate-500">R0/R1/R2 不是当前 U2 前瞻版本</span>}><SeriesLegend series={study.performance.map((arm) => ({ key: arm.arm, ...ARM_STYLE[arm.arm] }))} testId="dlv3-legacy-mechanism-legend" /><MetricStrip arms={study.performance} /></Card> : null}

    {maintenance ? <Card title="冻结研究版本与生产资格" extra={<Tag color="gold">全部 production_ineligible</Tag>} data-testid="dlv3-maintenance-catalog">
      <Alert type="warning" showIcon message="U2 是唯一前瞻研究基线，不是实盘批准" description="V3 仅作描述比较；X2 是历史证据；X2Q 已在独立资格验证后退役。健康状态不能修改规则、晋升版本或创建订单。" />
      <div className="mt-4 max-w-full overflow-x-auto"><Table size="small" pagination={false} rowKey="versionId" dataSource={maintenance.catalog} scroll={{ x: 980 }} columns={[
        { title: '版本', dataIndex: 'versionId', width: 70, render: (value: string) => <strong>{value}</strong> },
        { title: '角色', dataIndex: 'role', width: 190 },
        { title: '生命周期', dataIndex: 'lifecycle', width: 170, render: (value: string) => <Tag color={value === 'retired_qualification' ? 'red' : 'blue'}>{value}</Tag> },
        { title: '年化', key: 'annualizedReturn', width: 90, render: (_, row) => pct(row.metrics.annualizedReturn) },
        { title: 'Sharpe', key: 'sharpe', width: 90, render: (_, row) => decimal(row.metrics.sharpe, 3) },
        { title: '最大回撤', key: 'maxDrawdown', width: 100, render: (_, row) => pct(row.metrics.maxDrawdown) },
        { title: '失败门限', dataIndex: 'failedGates', width: 260, render: (values: string[]) => values.map((value) => <Tag color="volcano" key={value}>{value}</Tag>) },
        { title: '证据', dataIndex: 'artifactSha256', width: 190, render: (value: string) => <code title={value}>{shortHash(value)}</code> },
      ]} /></div>
    </Card> : null}

    {study && release ? <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="版本与生命周期"><Descriptions column={1} size="small" items={[
          { key: 'release', label: 'Release', children: release.release.releaseId },
          { key: 'status', label: '状态', children: <Tag color="blue">{release.state}</Tag> },
          { key: 'created', label: '创建', children: release.release.createdAt },
          { key: 'protocol', label: '协议', children: <code title={release.release.protocolHash}>{shortHash(release.release.protocolHash)}</code> },
          { key: 'code', label: '代码', children: <code title={release.release.codeHash}>{shortHash(release.release.codeHash)}</code> },
          { key: 'data', label: '数据合同', children: <code title={release.release.dataContractHash}>{shortHash(release.release.dataContractHash)}</code> },
        ]} /><div className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-600"><strong className="text-slate-800">运行历史：</strong>{release.transitions.length ? `${release.transitions.length} 条生命周期转换（当前事件哈希 ${shortHash(release.lastEventHash)}）` : '当前 release 尚无运行态转换；研究 generation 与 release 身份保持分离。'}</div></Card>
        <Card title="当前活动计划与规则"><Alert type="info" showIcon message="开发态只读研究，没有活动交易计划" description="canCreateOrder=false；brokerWriteAllowed=false。Stage 9A 只能生成 forward-shadow/manual-planning，生产激活仍需 Gate 9B。" /><ul className="mt-4 space-y-2 pl-5 text-sm leading-6 text-slate-700"><li>月末选择，下一交易日开盘执行</li><li>40/30/30 分阶段建仓，核心/卫星 70/30</li><li>布林 20 日、2σ，卫星买入阈值 0.05、卖出阈值 0.55</li><li>连续两月基本面失败退出；T+1、整手、停牌/涨跌停、五日过期</li></ul><div className="mt-3 text-sm text-slate-500">下一复核：Gate 8 UI 验收后进入 Stage 9A 开发态影子合同。</div></Card>
      </div>
      <Card title="R0 / R1 / R2 差异"><Table size="small" pagination={false} rowKey="arm" dataSource={study.performance} scroll={{ x: 680 }} columns={[
        { title: '机制', dataIndex: 'arm', width: 80, render: (value: string) => ARM_STYLE[value].label },
        { title: '资本', key: 'capital', width: 120, render: (_, row) => money(row.center.capitalCny) },
        { title: '成交', key: 'fills', width: 80, render: (_, row) => row.center.fills },
        { title: '费用', key: 'fees', width: 110, render: (_, row) => money(feeCny(row.center.fees)) },
        { title: '平均现金', key: 'cash', width: 100, render: (_, row) => pct(row.center.averageCashWeight) },
        { title: '解释', dataIndex: 'arm', width: 260, render: (value: string) => value === 'R0' ? '纯选股与固定权重基线' : value === 'R1' ? '加入分阶段建仓与基本面退出' : '在 R1 上加入核心/卫星择时' },
      ]} /></Card>
    </> : <Alert type="info" showIcon message="机制研究与 release 元数据暂不可用" description="U2 冻结证据、基准和稳定性图表已独立加载；此降级不代表研究通过或生产授权。" />}

    <Collapse items={[{ key: 'limits', label: <span><InfoCircleOutlined /> 结论限制与晋升边界</span>, children: <div className="space-y-2 text-sm leading-6 text-slate-700">{(narrative?.disclosures ?? ['研究结果只用于诊断，不授权生产或订单能力。']).map((line: string) => <p key={line} className="m-0">{line}</p>)}<p className="m-0 font-medium text-amber-800">{narrative?.promotion ?? study?.promotionDecision ?? 'U2 保持 production_ineligible；前瞻与资本门限均未开放。'}</p></div> }]} />
    {professional && study ? <Card title="Artifact manifest 与下载"><div className="mb-3 flex flex-wrap gap-2 text-xs"><Tag>{study.artifactManifest.generation}</Tag><Tag>{study.artifactManifest.entries.length} files</Tag><Tag color="cyan" title={study.artifactManifest.artifactHash}>artifact {shortHash(study.artifactManifest.artifactHash)}</Tag></div><ArtifactTable entries={study.artifactManifest.entries} professional /></Card> : null}
  </main>
}

