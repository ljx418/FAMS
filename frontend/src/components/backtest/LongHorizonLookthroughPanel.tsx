import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Collapse,
  Empty,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Tag,
  message,
} from 'antd'
import {
  AreaChartOutlined,
  ExperimentOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import { API_BASE } from '../../config/api'
import LongHorizonResearchDashboard from './LongHorizonResearchDashboard'

type Bucket = 'cash' | 'gold' | 'bond' | 'equity'
type Weights = Record<Bucket, number>

type Metrics = {
  initialCapital: number
  endingValue: number
  actualPnlCny: number
  totalReturnPercent: number
  annualizedReturnPercent: number
  maxDrawdownPercent: number
  volatilityPercent: number
  sharpe: number | null
  calmar: number | null
  totalCostCny: number
  turnoverCny: number
  turnoverPercentOfInitialCapital: number
  weeklyCheckCount: number
  rebalanceCount: number
  tradeLegCount: number
}

type Sensitivity = {
  horizonYears: 1 | 3 | 5 | 10 | 15 | 20
  sampleCount: number
  nonOverlappingSampleCount?: number
  annualizedReturnPercent: { minimum: number; p10: number; p25?: number; median: number; p75?: number; p90: number; maximum: number }
  positiveTotalReturnRatePercent: number
  maxDrawdownPercent: { median: number; worst: number }
  worstEntry: { date: string; annualizedReturnPercent: number; maxDrawdownPercent: number }
  bestEntry: { date: string; annualizedReturnPercent: number; maxDrawdownPercent: number }
  samples?: Array<{ entryDate: string; endDate: string; holdingYears: 1 | 3 | 5 | 10 | 15 | 20; endingValue: number; actualPnlCny: number; totalReturnPercent: number; annualizedReturnPercent: number; maxDrawdownPercent: number }>
}

type StrategyResult = {
  strategy: {
    strategyId: string
    displayName: string
    role: 'current' | 'target' | 'comparator'
    weights: Weights
    sourceRef: string
  }
  policyLabel: string
  metrics: Metrics
  costStressMetrics: Metrics
  monthlyCurve: Array<{ date: string; portfolioValue: number; cumulativeReturnPercent: number; drawdownPercent: number }>
  positionSlices: Array<{
    bucket: Bucket
    startTargetWeightPercent: number
    endingWeightPercent: number
    minimumObservedWeightPercent: number
    maximumObservedWeightPercent: number
    proxyTotalReturnPercent: number
  }>
  entrySensitivity: Sensitivity[]
  annualReturns?: Array<{ year: number; returnPercent: number }>
  drawdownEpisodes?: Array<{ peakDate: string; troughDate: string; recoveryDate: string | null; drawdownPercent: number; daysToTrough: number; recoveryDays: number | null; totalDays: number | null }>
  assetAttribution?: Array<{ bucket: Bucket; grossPnlCny: number; contributionPercentOfInitialCapital: number; endingMarketValue: number; endingWeightPercent: number }>
  instruments?: Array<{ symbol: string; name: string; bucket: Bucket | 'multi'; role: string; configuredWeightPercent: number; marketValue?: number; actualSeriesId?: string; backtestMappings: Array<{ bucket: Bucket; exposurePercent: number; seriesId: string }>; note: string }>
}

type Study = {
  schemaVersion: string
  calculationMode: string
  historicalFundLookthroughStatus: string
  generatedAt: string
  status: string
  currentExposureSnapshot: { id: string; asOf: string; inputHash: string; accountTotal: number; dataQualityStatus: string }
  strategyVersions?: {
    current: { id: string; version: number; status: string; configHash: string }
    target: { id: string; version: number; status: string; configHash: string }
  }
  period: { requestedYears: number; requestedStartDate: string; startDate: string; endDate: string; actualYears: number; coveragePercent: number; tradingDays: number }
  frozenRules: {
    reviewFrequency: string
    driftThresholdPercentagePoints: number
    driftComparison: string
    executionTiming: string
    baseCost: { label: string }
    stressCost: { label: string }
  }
  workflowScope: { steps: string[]; included: string[]; excluded: string[] }
  proxyContract: Array<{ bucket: Bucket; symbol: string; name: string; source: string; authorityRef: string; limitation: string }>
  dataAudit: {
    status: string
    sourceHash: string
    alignedGoldMaximumLagDays: number
    alignedFxMaximumLagDays: number
    discardedCalendarDays: number
    warnings: string[]
    blockers: string[]
    items: Array<{ bucket: Bucket; symbol: string; firstDate: string; lastDate: string; observations: number; source: string; status: string }>
  }
  strategies: StrategyResult[]
  workflowComparatorResearch?: {
    comparatorTrack: 'independent_dynamic_workflow'
    strategyId: 'conservative_staged_price_aware_candidate'
    displayName: string
    status: 'CANDIDATE_NOT_APPROVED'
    period: { startDate: string; endDate: string; tradingDays: number; requestedStartDate: string; coveragePercent: number }
    initialWeights: Weights
    terminalWeights: Weights
    baseline: { strategyId: string; displayName: string; policyLabel: string; metrics: any; monthlyCurve: any[]; monthlyWeights: any[] }
    candidate: { strategyId: string; displayName: string; policyLabel: string; metrics: any; costStressMetrics: any; monthlyCurve: any[]; monthlyWeights: any[]; throttleDecisionCount: number; freezeDecisionCount: number }
    comparison: { annualizedReturnDifferencePercentagePoints: number; maxDrawdownImprovementPercentagePoints: number; ulcerIndexImprovement: number; returnSacrificePercentagePoints: number }
    limitations: string[]
  }
  marketSeries?: Array<{ seriesId: string; symbol: string; name: string; identity: string; participatedInBacktest: boolean; source: string; firstDate: string; lastDate: string; observations: number; totalReturnPercent: number; annualizedReturnPercent: number; maxDrawdownPercent: number; monthlyPoints: Array<{ date: string; close: number; normalized: number }>; limitation: string }>
  conclusion: { headline: string; currentVersusTarget: string; limitations: string[] }
  executionBoundary: { allowedActions: string[]; prohibitedActions: string[]; createsExternalOrder: false }
}

type SavedRun = {
  operationId: string
  status: string
  requestedAt: string
  completedAt?: string | null
  createdBy: string
  summary?: {
    sourceHash?: string
    period?: Study['period']
    headline?: string
  } | null
  errorSummary?: string | null
  isDefault?: boolean
}

type CustomStrategy = { strategyId: string; displayName: string; weights: Weights }

const USER_ID = 'default'
const BUCKETS: Bucket[] = ['cash', 'gold', 'bond', 'equity']
const BUCKET_LABELS: Record<Bucket, string> = { cash: '现金', gold: '黄金', bond: '债券', equity: '权益' }

const money = (value: number) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 }).format(value)
const percent = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(new Date(value))
  : '—'

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.message || payload?.technicalMessage || payload?.error || `HTTP ${response.status}`)
  return payload as T
}

function MetricCard({ label, value, note, tone = 'slate' }: { label: string; value: string; note?: string; tone?: 'slate' | 'blue' | 'emerald' | 'amber' }) {
  const classes = {
    slate: 'border-slate-200 bg-white text-slate-950',
    blue: 'border-blue-200 bg-blue-50 text-blue-950',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-950',
    amber: 'border-amber-200 bg-amber-50 text-amber-950',
  }
  return (
    <div className={`rounded-xl border p-3 ${classes[tone]}`}>
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-bold tabular-nums">{value}</div>
      {note ? <div className="mt-1 text-xs leading-5 text-slate-500">{note}</div> : null}
    </div>
  )
}

export default function LongHorizonLookthroughPanel() {
  const [runs, setRuns] = useState<SavedRun[]>([])
  const [selectedId, setSelectedId] = useState<string>()
  const [defaultOperationId, setDefaultOperationId] = useState<string>()
  const [study, setStudy] = useState<Study>()
  const [loading, setLoading] = useState(true)
  const [runLoading, setRunLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [customStrategies, setCustomStrategies] = useState<CustomStrategy[]>([])
  const [draftName, setDraftName] = useState('')
  const [draftWeights, setDraftWeights] = useState<Weights>({ cash: 25, gold: 25, bond: 25, equity: 25 })

  const loadDetail = useCallback(async (operationId: string) => {
    setDetailLoading(true)
    setError(undefined)
    try {
      const detail = await apiJson<{ study: Study }>(`/api/v1/portfolio-backtest/lookthrough-long-horizon/runs/${encodeURIComponent(operationId)}?userId=${USER_ID}`)
      setStudy(detail.study)
      setSelectedId(operationId)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const loadRuns = useCallback(async (preferLatest = false) => {
    setLoading(true)
    setError(undefined)
    try {
      const history = await apiJson<{ runs: SavedRun[]; defaultOperationId?: string | null }>(`/api/v1/portfolio-backtest/lookthrough-long-horizon/runs?userId=${USER_ID}&limit=30`)
      setRuns(history.runs)
      setDefaultOperationId(history.defaultOperationId || undefined)
      const nextId = preferLatest
        ? history.runs.find((item) => item.status === 'completed')?.operationId
        : !selectedId || !history.runs.some((item) => item.operationId === selectedId)
          ? history.defaultOperationId || history.runs.find((item) => item.status === 'completed')?.operationId
          : selectedId
      if (nextId) await loadDetail(nextId)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setLoading(false)
    }
  }, [loadDetail, selectedId])

  useEffect(() => { void loadRuns() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const runStudy = async () => {
    setRunLoading(true)
    setError(undefined)
    try {
      const result = await apiJson<{ operationId: string }>('/api/v1/portfolio-backtest/lookthrough-long-horizon/run', {
        method: 'POST',
        body: JSON.stringify({
          userId: USER_ID,
          requestedYears: 25,
          requestedStartDate: '2001-01-01',
          driftThresholdPercentagePoints: 3,
          additionalStrategies: customStrategies,
          idempotencyKey: `ui:lookthrough-25y:${USER_ID}:${Date.now()}`,
        }),
      })
      await loadRuns(true)
      await loadDetail(result.operationId)
      message.success('长期穿透回测已使用真实代理数据计算并保存')
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setRunLoading(false)
    }
  }

  const pinDefault = async () => {
    if (!selectedId) return
    setDetailLoading(true)
    setError(undefined)
    try {
      await apiJson('/api/v1/portfolio-backtest/lookthrough-long-horizon/default', {
        method: 'PUT',
        body: JSON.stringify({ userId: USER_ID, operationId: selectedId, pinnedBy: 'user' }),
      })
      setDefaultOperationId(selectedId)
      setRuns(currentRuns => currentRuns.map(run => ({ ...run, isDefault: run.operationId === selectedId })))
      message.success('已设为组合回测页面默认结果')
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError))
    } finally {
      setDetailLoading(false)
    }
  }

  const addCustomStrategy = () => {
    const total = Object.values(draftWeights).reduce((sum, value) => sum + Number(value || 0), 0)
    if (!draftName.trim()) return message.error('请先填写策略名称')
    if (Math.abs(total - 100) > 0.0001) return message.error(`四项权重合计必须为100%，当前为${total.toFixed(2)}%`)
    if (customStrategies.length >= 8) return message.error('单次最多添加8个对比策略')
    setCustomStrategies((current) => [...current, {
      strategyId: `user_compare_${Date.now()}`,
      displayName: draftName.trim(),
      weights: { ...draftWeights },
    }])
    setDraftName('')
  }

  const current = study?.strategies.find((item) => item.strategy.role === 'current')
  const target = study?.strategies.find((item) => item.strategy.role === 'target')

  return (
    <section className="space-y-4" aria-labelledby="long-horizon-lookthrough-title">
      <Card className="overflow-hidden border-blue-200 shadow-sm" styles={{ body: { padding: 0 } }}>
        <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 px-5 py-5 text-white md:px-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-4xl">
              <div className="text-xs font-bold tracking-[0.16em] text-cyan-300">3.3 投资组合策略回测 · 标准流程</div>
              <h2 id="long-horizon-lookthrough-title" className="mb-2 mt-1 text-2xl font-bold">近25年资产大类代理穿透回测</h2>
              <p className="m-0 max-w-3xl text-sm leading-6 text-slate-200">当前策略读取最新真实经济暴露快照；目标策略固定为现金/黄金/债券/权益 10/30/30/30，账户外现金不纳入。每周检查偏差，严格超过 3 个百分点后在下一共同交易日执行。</p>
            </div>
            <Button size="large" type="primary" icon={<ExperimentOutlined />} loading={runLoading} onClick={runStudy}>运行并保存</Button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            <Tag color="blue">代理穿透，不伪造基金历史配置</Tag>
            <Tag color="cyan">周检 · 次一交易日执行</Tag>
            <Tag color="gold">3pp 严格越线</Tag>
            <Tag color="green">只研究，不下单</Tag>
            <Tag color="purple">{study ? `${study.strategies.length}组` : '多组'}静态策略同口径对比</Tag>
            <Tag color="magenta">价格感知候选独立对照</Tag>
          </div>
        </div>
      </Card>

      {error ? <Alert type="error" showIcon closable onClose={() => setError(undefined)} message="长期回测未完成" description={error} /> : null}

      <Collapse
        defaultActiveKey={['scope']}
        items={[{
          key: 'scope',
          label: <span className="font-semibold"><SafetyCertificateOutlined className="mr-2 text-blue-700" />测试流程、范围与出门口径</span>,
          children: (
            <div className="space-y-4">
              <ol className="grid list-none gap-2 p-0 sm:grid-cols-2 xl:grid-cols-4">
                {(study?.workflowScope.steps || ['读取最新ready经济暴露快照', '抓取并校验长期代理', '构造无前视共同日历', '每周检查并次日执行', '计算基础/压力绩效', '计算3/5/10年入场敏感性', '保存哈希并展示']).map((step, index) => (
                  <li key={step} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-5 text-slate-700"><span className="mr-2 font-bold text-blue-700">{index + 1}</span>{step}</li>
                ))}
              </ol>
              <div className="grid gap-3 lg:grid-cols-2">
                <Alert type="success" showIcon message="纳入测试" description={(study?.workflowScope.included || ['当前/目标四桶策略', '绩效、入场敏感性、仓位切面', '成本压力']).join('；')} />
                <Alert type="warning" showIcon message="明确不纳入" description={(study?.workflowScope.excluded || ['基金历史逐时点持仓复原', '真实基金费后净值回放', '交易建议与自动下单']).join('；')} />
              </div>
            </div>
          ),
        }]}
      />

      <Card className="border-slate-200 shadow-sm" styles={{ body: { padding: 16 } }}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[260px] flex-1">
            <div className="mb-1 text-xs font-semibold text-slate-500">已持久化运行（打开和刷新不会重算）</div>
            <Select
              className="w-full max-w-4xl"
              loading={loading}
              placeholder="尚无长期穿透回测"
              value={selectedId}
              onChange={(value) => void loadDetail(value)}
              options={runs.filter((item) => item.status === 'completed').map((item) => ({
                value: item.operationId,
                label: `${item.operationId === defaultOperationId ? '【默认】' : ''}${dateTime(item.completedAt || item.requestedAt)} · ${item.summary?.period?.actualYears?.toFixed(2) || '—'}年 · ${item.summary?.headline || '已完成'}`,
              }))}
            />
          </div>
          <Space wrap>
            {selectedId === defaultOperationId ? <Tag color="green">默认显示结果</Tag> : <Button disabled={!selectedId} onClick={() => void pinDefault()}>设为默认结果</Button>}
            <Button icon={<ReloadOutlined />} loading={detailLoading} disabled={!selectedId} onClick={() => selectedId && void loadDetail(selectedId)}>刷新保存结果</Button>
          </Space>
        </div>
      </Card>

      {loading || detailLoading ? (
        <div className="flex min-h-[360px] items-center justify-center rounded-xl border border-slate-200 bg-white"><Spin size="large" /></div>
      ) : !study ? (
        <Card><Empty description="尚无长期穿透回测结果"><Button type="primary" onClick={runStudy}>生成第一份真实数据结果</Button></Empty></Card>
      ) : (
        <>
          <Card className="border-slate-200 shadow-sm" title={<span><AreaChartOutlined className="mr-2 text-blue-700" />本次范围与结论</span>}>
            <Alert type="info" showIcon message={study.conclusion.headline} description={study.conclusion.currentVersusTarget} />
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <MetricCard label="申请 / 实际区间" value={`${study.period.requestedStartDate} / ${study.period.actualYears.toFixed(2)}年`} note={`有效共同样本 ${study.period.startDate} 至 ${study.period.endDate}`} tone="blue" />
              <MetricCard label="真实共同交易日" value={study.period.tradingDays.toLocaleString('zh-CN')} note={`覆盖申请期 ${study.period.coveragePercent.toFixed(2)}%`} />
              <MetricCard label="周度检查次数" value={(target?.metrics.weeklyCheckCount || 0).toLocaleString('zh-CN')} note="每周最后一个共同交易日" />
              <MetricCard label="当前穿透快照" value="ready" note={`${study.currentExposureSnapshot.id.slice(0, 12)}…`} tone="emerald" />
              <MetricCard label="数据快照哈希" value={study.dataAudit.sourceHash.slice(0, 10)} note="历史读取校验，不隐式重算" />
            </div>
            {study.strategyVersions ? <div className="mt-4 flex flex-wrap gap-2"><Tag color="blue">当前快照策略 v{study.strategyVersions.current.version}</Tag><Tag color="gold">目标策略 v{study.strategyVersions.target.version} · active</Tag><Tag>版本与本次回测双向引用</Tag></div> : null}
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            {[current, target].filter(Boolean).map((item) => (
              <Card key={item!.strategy.strategyId} className={item!.strategy.role === 'target' ? 'border-amber-300 shadow-sm' : 'border-blue-200 shadow-sm'} title={<div className="flex flex-wrap items-center gap-2"><span>{item!.strategy.displayName}</span><Tag color={item!.strategy.role === 'target' ? 'gold' : 'blue'}>{item!.strategy.role === 'target' ? '目标' : '当前'}</Tag></div>}>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                  <MetricCard label="模拟期末盈亏" value={money(item!.metrics.actualPnlCny)} tone={item!.metrics.actualPnlCny >= 0 ? 'emerald' : 'amber'} />
                  <MetricCard label="年化收益" value={percent(item!.metrics.annualizedReturnPercent)} />
                  <MetricCard label="最大回撤" value={percent(item!.metrics.maxDrawdownPercent)} tone="amber" />
                  <MetricCard label="总收益" value={percent(item!.metrics.totalReturnPercent)} />
                  <MetricCard label="年化波动" value={percent(item!.metrics.volatilityPercent)} />
                  <MetricCard label="再平衡次数" value={String(item!.metrics.rebalanceCount)} note={`压力成本 ${money(item!.costStressMetrics.totalCostCny)}`} />
                </div>
                <div className="mt-3 text-xs leading-5 text-slate-500">初始本金 {money(item!.metrics.initialCapital)}；期末 {money(item!.metrics.endingValue)}；{item!.policyLabel}</div>
              </Card>
            ))}
          </div>

          <LongHorizonResearchDashboard study={study} operationId={selectedId || ''} />

          <Card title="真实代理与数据覆盖审计" className="border-slate-200 shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-[920px] w-full border-collapse text-left text-sm">
                <thead><tr className="border-b border-slate-200 text-xs text-slate-500"><th className="p-2">资产桶</th><th className="p-2">代理</th><th className="p-2">来源</th><th className="p-2">有效区间</th><th className="p-2">观测数</th><th className="p-2">限制</th></tr></thead>
                <tbody>{study.dataAudit.items.map((item) => {
                  const contract = study.proxyContract.find((proxy) => proxy.bucket === item.bucket)
                  return <tr key={item.bucket} className="border-b border-slate-100 align-top"><td className="p-2 font-medium">{BUCKET_LABELS[item.bucket]}</td><td className="p-2">{item.symbol}</td><td className="p-2">{item.source}</td><td className="p-2 whitespace-nowrap">{item.firstDate}<br />{item.lastDate}</td><td className="p-2 tabular-nums">{item.observations}</td><td className="p-2 max-w-md leading-5 text-slate-600">{contract?.limitation}</td></tr>
                })}</tbody>
              </table>
            </div>
            <Alert className="mt-4" type="warning" showIcon message="结论边界" description={study.dataAudit.warnings.join('；')} />
          </Card>
        </>
      )}

      <Collapse items={[{
        key: 'custom',
        label: <span className="font-semibold"><PlusOutlined className="mr-2 text-blue-700" />后续策略对比入口</span>,
        children: (
          <div className="space-y-4">
            <p className="m-0 text-sm leading-6 text-slate-600">新增策略只定义四桶权重，仍使用同一数据快照、周检规则、3pp 门槛、成本和入场敏感性，避免不同策略偷换测试范围。</p>
            <div className="grid gap-3 md:grid-cols-5">
              <Input className="md:col-span-1" placeholder="策略名称" value={draftName} onChange={(event) => setDraftName(event.target.value)} />
              {BUCKETS.map((bucket) => <InputNumber key={bucket} className="w-full" min={0} max={100} precision={2} addonBefore={BUCKET_LABELS[bucket]} addonAfter="%" value={draftWeights[bucket]} onChange={(value) => setDraftWeights((currentWeights) => ({ ...currentWeights, [bucket]: Number(value || 0) }))} />)}
            </div>
            <Space wrap><Button icon={<PlusOutlined />} onClick={addCustomStrategy}>加入下一次运行</Button><span className="text-xs text-slate-500">当前合计 {Object.values(draftWeights).reduce((sum, value) => sum + value, 0).toFixed(2)}%</span></Space>
            {customStrategies.length > 0 ? <div className="flex flex-wrap gap-2">{customStrategies.map((strategy) => <Tag key={strategy.strategyId} closable onClose={() => setCustomStrategies((items) => items.filter((item) => item.strategyId !== strategy.strategyId))}>{strategy.displayName} · {BUCKETS.map((bucket) => strategy.weights[bucket]).join('/')}</Tag>)}</div> : null}
          </div>
        ),
      }]} />
    </section>
  )
}
