import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Card, Col, Empty, Progress, Row, Statistic, Table, Tag, message } from 'antd'
import {
  AlertOutlined,
  BankOutlined,
  BarChartOutlined,
  DollarOutlined,
  InboxOutlined,
  LineChartOutlined,
  PieChartOutlined,
  ReloadOutlined,
  RiseOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import type { ColumnsType } from 'antd/es/table'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import {
  AllocationPieChart,
  GaugeChart,
} from '../components/charts'
import type { AllocationItem } from '../components/charts'

const USER_ID = 'default'
const HISTORY_OPERATION_KEY = `fams:holdings-history-refresh:${USER_ID}`
const HISTORY_SUBMISSION_KEY = `fams:holdings-history-refresh-submission:${USER_ID}`
const HISTORY_OPERATION_PATH = '/api/v1/operations/holdings-history-refresh'
const HISTORY_OPERATION_TYPE = 'holdings_history_refresh'

interface HistoryRefreshItem {
  symbol: string
  name?: string | null
  beforeLastDate?: string | null
  afterLastDate?: string | null
  insertedRows?: number
  status: string
  source?: string | null
  errorCode?: string | null
}

interface HistoryRefreshOperation {
  id: string
  status: string
  progressPct?: number | null
  progressMessage?: string | null
  errorSummary?: string | null
  result?: { items?: HistoryRefreshItem[]; partialSuccess?: boolean } | null
}

const HISTORY_REFRESH_ACTIVE_STATUSES = new Set(['queued', 'pending', 'running', 'cancelling'])
const HISTORY_REFRESH_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  pending: '等待执行',
  running: '刷新中',
  cancelling: '正在取消',
  completed: '已完成检查',
  partial: '部分完成',
  failed: '失败',
  cancelled: '已取消',
}
const HISTORY_ITEM_STATUS_LABELS: Record<string, string> = {
  updated: '已补入新历史',
  refreshed: '已补入新历史',
  skipped_fresh: '已有新鲜历史',
  provider_no_new_close: '暂无新收盘数据',
  unsupported: '暂不支持',
  failed: '刷新失败',
}

const historyDateLabel = (value?: string | null) => value ? value.slice(0, 10) : '无可信历史'

function isHistoryOperationId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/[^A-Za-z0-9._~!$&'()*+,;=:@-]/.test(value)
    && value !== '.' && value !== '..'
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const optionalText = (value: unknown) => value == null || typeof value === 'string'

function isHistoryRefreshOperation(value: unknown, expectedId?: string): value is HistoryRefreshOperation {
  if (!record(value) || !isHistoryOperationId(value.id) || (expectedId !== undefined && value.id !== expectedId)
    || value.userId !== USER_ID || value.type !== HISTORY_OPERATION_TYPE
    || (value.operationId !== undefined && value.operationId !== value.id)
    || (value.operation_id !== undefined && value.operation_id !== value.id)
    || typeof value.status !== 'string' || !Object.prototype.hasOwnProperty.call(HISTORY_REFRESH_STATUS_LABELS, value.status)
    || (value.progressPct != null && (typeof value.progressPct !== 'number' || !Number.isFinite(value.progressPct)
      || value.progressPct < 0 || value.progressPct > 100))
    || !optionalText(value.progressMessage) || !optionalText(value.errorSummary)) return false

  const result = value.result
  if (result == null) return true
  if (!record(result) || (result.userId !== undefined && result.userId !== USER_ID)
    || (result.partialSuccess !== undefined && typeof result.partialSuccess !== 'boolean')) return false
  return result.items === undefined || (Array.isArray(result.items) && result.items.every(item =>
    record(item) && typeof item.symbol === 'string' && item.symbol.length > 0
    && typeof item.status === 'string' && Object.prototype.hasOwnProperty.call(HISTORY_ITEM_STATUS_LABELS, item.status)
    && optionalText(item.name) && optionalText(item.beforeLastDate) && optionalText(item.afterLastDate)
    && optionalText(item.source) && optionalText(item.errorCode)
    && (item.insertedRows === undefined || (typeof item.insertedRows === 'number'
      && Number.isSafeInteger(item.insertedRows) && item.insertedRows >= 0)),
  ))
}

interface PositionRecord {
  id: string
  asset: {
    symbol: string
    name: string
    type: string
    lastUpdated?: string
  }
  quantity: number
  currentPrice?: number
  marketValue?: number
  costBasis?: number
  unrealizedPnl?: number
  unrealizedPnlPercent?: number
  currentWeight?: number
  costWeight?: number
  tags?: string[]
}

interface PositionSummary {
  totalValue: number
  totalCost: number
  totalPnl: number
  totalPnlPercent: number
  positionsCount: number
  cashValue: number
  cashWeight: number
}

const assetTypeLabel: Record<string, string> = {
  stock: '股票',
  fund: '基金',
  bond: '债券',
  gold: '黄金',
  cash: '现金',
  etf: 'ETF',
  crypto: '数字资产',
  reit: 'REIT',
}

const assetTypeColor: Record<string, string> = {
  stock: '#5a6bff',
  fund: '#36cfc9',
  bond: '#94a3b8',
  gold: '#fbbf24',
  cash: '#38bdf8',
  etf: '#818cf8',
  crypto: '#f87171',
  reit: '#a78bfa',
}

const toFiniteNumber = (value?: number | null) => (Number.isFinite(value) ? Number(value) : 0)

const formatWan = (value?: number | null) => {
  const amount = toFiniteNumber(value)
  const absAmount = Math.abs(amount)
  if (absAmount >= 100000000) return `${(amount / 100000000).toFixed(2)} 亿`
  const wan = amount / 10000
  const absWan = Math.abs(wan)
  if (absWan >= 1000) return `${wan.toFixed(0)} 万`
  if (absWan >= 100) return `${wan.toFixed(1)} 万`
  return `${wan.toFixed(2)} 万`
}

const formatStatisticWan = (value?: number | string) => {
  const amount = Number(value || 0) * 10000
  return formatWan(amount).replace(/\s/g, '')
}

const formatPercent = (value?: number | null) => {
  const percent = toFiniteNumber(value)
  const absPercent = Math.abs(percent)
  const digits = absPercent >= 1000 ? 0 : absPercent >= 100 ? 1 : 2
  return `${percent.toFixed(digits)}%`
}

const calculateRiskScore = (summary: PositionSummary, positions: PositionRecord[]) => {
  const maxWeight = positions.reduce((max, item) => Math.max(max, item.currentWeight || 0), 0)
  const concentrationRisk = Math.min(35, maxWeight)
  const lowCashRisk = summary.cashWeight < 5 ? 25 : summary.cashWeight < 10 ? 12 : 0
  const lossRisk = summary.totalPnlPercent < -10 ? 25 : summary.totalPnlPercent < -5 ? 12 : 0
  return Math.min(100, Math.round(30 + concentrationRisk + lowCashRisk + lossRisk))
}

const DashboardStatCard: React.FC<{
  icon: React.ReactNode
  title: string
  value: React.ReactNode
  detail?: React.ReactNode
  tone?: 'blue' | 'amber' | 'emerald' | 'rose' | 'slate'
}> = ({ icon, title, value, detail, tone = 'blue' }) => {
  const toneClass = {
    blue: 'text-blue-600',
    amber: 'text-amber-600',
    emerald: 'text-emerald-600',
    rose: 'text-rose-600',
    slate: 'text-slate-600',
  }[tone]

  return (
    <Card className="fams-stat-card fams-pressable h-full">
      <div className={`fams-stat-icon ${toneClass}`}>{icon}</div>
      <div className="fams-muted text-sm">{title}</div>
      <div className="mt-2 break-words text-2xl font-semibold leading-tight text-slate-950">{value}</div>
      {detail && <div className="fams-muted mt-2 text-sm">{detail}</div>}
    </Card>
  )
}

const Dashboard: React.FC = () => {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [positions, setPositions] = useState<PositionRecord[]>([])
  const [summary, setSummary] = useState<PositionSummary>({
    totalValue: 0,
    totalCost: 0,
    totalPnl: 0,
    totalPnlPercent: 0,
    positionsCount: 0,
    cashValue: 0,
    cashWeight: 0,
  })
  const [activeAlertCount, setActiveAlertCount] = useState(0)
  const [historyOperationId, setHistoryOperationId] = useState<string | null>(() => {
    try {
      const id = window.localStorage.getItem(HISTORY_OPERATION_KEY)
      return isHistoryOperationId(id) ? id : null
    } catch { return null }
  })
  const [historyOperation, setHistoryOperation] = useState<HistoryRefreshOperation | null>(null)
  const [historySubmitting, setHistorySubmitting] = useState(false)
  const [historyRequestError, setHistoryRequestError] = useState<string | null>(null)
  const [historyReadAttempt, setHistoryReadAttempt] = useState(0)
  const historyObserver = useRef<AbortController | null>(null)
  const historyLifetime = useRef<AbortController | null>(null)
  const historyPendingSubmit = useRef(false)
  const historySubmissionKey = useRef<string | null>(null)

  const fetchDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const [positionsResponse, alertsResponse] = await Promise.all([
        axios.get(`/api/v1/positions?userId=${USER_ID}&limit=200`),
        axios.get(`/api/v1/alerts/stats/active-count?userId=${USER_ID}`),
      ])

      setPositions(positionsResponse.data?.data || [])
      setSummary(positionsResponse.data?.summary || {
        totalValue: 0,
        totalCost: 0,
        totalPnl: 0,
        totalPnlPercent: 0,
        positionsCount: 0,
        cashValue: 0,
        cashWeight: 0,
      })
      setActiveAlertCount(alertsResponse.data?.count || 0)
    } catch (error) {
      console.error('Failed to fetch dashboard:', error)
      message.error('获取总览数据失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchDashboard()
  }, [fetchDashboard])

  useEffect(() => {
    const lifetime = new AbortController()
    historyLifetime.current = lifetime
    try {
      const saved = window.localStorage.getItem(HISTORY_OPERATION_KEY)
      if (saved !== null && !isHistoryOperationId(saved)) window.localStorage.removeItem(HISTORY_OPERATION_KEY)
    } catch { /* Storage may be unavailable. */ }
    return () => lifetime.abort()
  }, [])

  useEffect(() => {
    if (!historyOperationId) return undefined
    const observer = new AbortController()
    historyObserver.current = observer
    let pollTimer: ReturnType<typeof setTimeout> | undefined

    const poll = async () => {
      if (observer.signal.aborted) return
      try {
        const { data: operation } = await axios.get<unknown>(
          `${HISTORY_OPERATION_PATH}/${encodeURIComponent(historyOperationId)}`,
          { params: { userId: USER_ID }, signal: observer.signal },
        )
        if (observer.signal.aborted) return
        if (!isHistoryRefreshOperation(operation, historyOperationId)) throw new Error('历史数据刷新任务答复无效')
        setHistoryOperation(operation)
        setHistoryRequestError(null)
        if (HISTORY_REFRESH_ACTIVE_STATUSES.has(operation.status)) {
          pollTimer = setTimeout(poll, 2500)
        }
      } catch (error) {
        if (observer.signal.aborted) return
        if (axios.isAxiosError<unknown>(error) && error.response?.status === 404
          && record(error.response.data) && error.response.data.code === 'NOT_FOUND') {
          try {
            if (window.localStorage.getItem(HISTORY_OPERATION_KEY) === historyOperationId) {
              window.localStorage.removeItem(HISTORY_OPERATION_KEY)
            }
          } catch { /* Storage may be unavailable. */ }
          setHistoryOperationId(null)
          setHistoryOperation(null)
          setHistoryRequestError('原任务已无法读取。原任务未被重新提交。你可以手动发起新任务。')
          return
        }
        setHistoryRequestError('无法读取历史数据刷新结果，请稍后重试。原任务未被重新提交。')
      }
    }

    void poll()
    return () => {
      observer.abort()
      if (historyObserver.current === observer) historyObserver.current = null
      if (pollTimer) clearTimeout(pollTimer)
    }
  }, [historyOperationId, historyReadAttempt])

  const startHistoryRefresh = useCallback(async () => {
    const lifetime = historyLifetime.current
    if (!lifetime || lifetime.signal.aborted || historyPendingSubmit.current) return
    historyPendingSubmit.current = true
    setHistorySubmitting(true)
    setHistoryRequestError(null)
    try {
      let idempotencyKey = historySubmissionKey.current
      try { idempotencyKey ??= window.localStorage.getItem(HISTORY_SUBMISSION_KEY) } catch { /* Storage may be unavailable. */ }
      if (!idempotencyKey || idempotencyKey.length > 200) {
        idempotencyKey = typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
        try { window.localStorage.setItem(HISTORY_SUBMISSION_KEY, idempotencyKey) } catch { /* In-memory submission still works. */ }
      }
      historySubmissionKey.current = idempotencyKey
      const { data: operation } = await axios.post<unknown>(
        HISTORY_OPERATION_PATH,
        { userId: USER_ID, idempotencyKey },
      )
      if (lifetime.signal.aborted) return
      if (!isHistoryRefreshOperation(operation)) throw new Error('历史数据刷新任务答复无效')
      historyObserver.current?.abort()
      try {
        window.localStorage.setItem(HISTORY_OPERATION_KEY, operation.id)
        if (window.localStorage.getItem(HISTORY_SUBMISSION_KEY) === idempotencyKey) {
          window.localStorage.removeItem(HISTORY_SUBMISSION_KEY)
        }
      } catch { /* Polling still works in private mode. */ }
      historySubmissionKey.current = null
      setHistoryOperation(operation)
      setHistoryOperationId(operation.id)
      setHistoryReadAttempt(count => count + 1)
      message.info('已提交当前持仓的历史数据刷新任务')
    } catch {
      if (!lifetime.signal.aborted) setHistoryRequestError('提交历史数据刷新任务失败。请检查服务状态后重试，既有刷新结果仍保留。')
    } finally {
      historyPendingSubmit.current = false
      if (!lifetime.signal.aborted) setHistorySubmitting(false)
    }
  }, [])

  const historyActive = historySubmitting || Boolean(historyOperationId && (!historyOperation || HISTORY_REFRESH_ACTIVE_STATUSES.has(historyOperation.status)))
  const historyItems = historyOperation?.result?.items || []
  const historyNoNewCount = historyItems.filter(item => item.status === 'provider_no_new_close').length

  const allocationData: AllocationItem[] = useMemo(() => {
    const grouped = new Map<string, number>()
    for (const position of positions) {
      const type = position.asset?.type || 'other'
      grouped.set(type, (grouped.get(type) || 0) + (position.marketValue || 0))
    }

    return Array.from(grouped.entries())
      .filter(([, value]) => value > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([type, value]) => ({
        name: assetTypeLabel[type] || type,
        value,
        color: assetTypeColor[type] || '#64748b',
      }))
  }, [positions])

  const topPositions = useMemo(() => (
    [...positions]
      .sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0))
      .slice(0, 50)
  ), [positions])

  const riskScore = useMemo(() => calculateRiskScore(summary, positions), [summary, positions])

  const columns: ColumnsType<PositionRecord> = [
    {
      title: '标的',
      key: 'asset',
      render: (_, record) => (
        <div>
          <div className="break-all font-medium text-slate-950">{record.asset.symbol}</div>
          <div className="break-all text-xs text-slate-500">{record.asset.name}</div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: ['asset', 'type'],
      width: 90,
      render: (type: string) => (
        <Tag color={assetTypeColor[type] || '#64748b'}>{assetTypeLabel[type] || type}</Tag>
      ),
    },
    {
      title: '市值',
      dataIndex: 'marketValue',
      align: 'right',
      render: (value: number) => <span className="text-slate-950">{formatWan(value)}</span>,
    },
    {
      title: '实际仓位',
      dataIndex: 'currentWeight',
      align: 'right',
      render: (value: number) => formatPercent(value),
    },
    {
      title: '盈亏',
      dataIndex: 'unrealizedPnl',
      align: 'right',
      render: (value: number, record) => (
        <span className={`inline-flex max-w-[150px] flex-col items-end leading-5 ${(value || 0) >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
          <span>{formatWan(value)}</span>
          <span>{formatPercent(record.unrealizedPnlPercent)}</span>
        </span>
      ),
    },
  ]

  return (
    <div className="fams-page space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="fams-page-title mb-0">总览</h1>
          <p className="fams-muted mb-0 mt-1 text-sm">
            本页是日常入口。实仓成绩单在
            <a href="/actual-performance" data-testid="dashboard-actual-performance-link">实仓绩效</a>
            ，读取的是同一批已确认账户事实。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon={<LineChartOutlined />}
            data-testid="dashboard-actual-performance"
            onClick={() => navigate('/actual-performance')}
          >
            实仓绩效
          </Button>
          <Button icon={<ReloadOutlined />} onClick={fetchDashboard} loading={loading}>
            刷新总览
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={startHistoryRefresh}
            loading={historySubmitting}
            disabled={historyActive}
            data-testid="dashboard-refresh-history"
            aria-label="刷新当前持仓的历史数据"
          >
            刷新历史数据
          </Button>
        </div>
      </div>

      {(historyOperationId || historySubmitting || historyRequestError) && (
        <Card className="fams-card" title="历史数据刷新" data-testid="dashboard-history-refresh-result">
          <p className="fams-muted mb-3 text-sm">
            仅检查并补齐当前持仓的历史收盘数据；不会刷新持仓市值、修改仓位或触发交易。
            “已完成检查”不代表所有标的都有新价格。
          </p>
          {historyRequestError && (
            <Alert
              type="error"
              showIcon
              message={historyRequestError}
              action={historyOperationId ? <Button size="small" onClick={() => {
                historyObserver.current?.abort()
                setHistoryReadAttempt(count => count + 1)
              }}>重试读取</Button> : undefined}
              className="mb-3"
            />
          )}
          {historySubmitting && !historyOperation && <div role="status" aria-live="polite">正在提交历史数据刷新任务…</div>}
          {historyOperation && (
            <div role="status" aria-live="polite">
              <div className="flex flex-wrap items-center gap-2">
                <Tag color={historyOperation.status === 'failed' ? 'red' : historyOperation.status === 'partial' ? 'orange' : HISTORY_REFRESH_ACTIVE_STATUSES.has(historyOperation.status) ? 'blue' : historyOperation.status === 'completed' ? 'green' : 'default'}>
                  {HISTORY_REFRESH_STATUS_LABELS[historyOperation.status]}
                </Tag>
                <span className="text-sm text-slate-700">{historyOperation.progressMessage || '正在读取任务状态'}</span>
              </div>
              {!historyActive && historyNoNewCount > 0 && (
                <div className="mt-2 text-sm text-amber-700">{historyNoNewCount} 个标的暂无新收盘数据；旧历史不会因此变成新鲜数据。</div>
              )}
              {historyActive && (
                <Progress
                  className="mt-2 max-w-lg"
                  percent={Math.max(0, Math.min(100, historyOperation.progressPct || 0))}
                  size="small"
                  status="active"
                />
              )}
              {historyOperation.errorSummary && (
                <Alert type="error" showIcon message={historyOperation.errorSummary} className="mt-3" />
              )}
              {historyItems.length > 0 && (
                <ul className="mt-3 space-y-2" aria-label="各标的历史数据刷新结果">
                  {historyItems.map((item, index) => (
                    <li key={`${item.symbol}-${index}`} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-950">{item.name || item.symbol}（{item.symbol}）</span>
                        <Tag color={item.status === 'failed' ? 'red' : item.status === 'provider_no_new_close' || item.status === 'unsupported' ? 'orange' : item.status === 'updated' || item.status === 'refreshed' ? 'green' : 'default'}>
                          {HISTORY_ITEM_STATUS_LABELS[item.status] || item.status}
                        </Tag>
                      </div>
                      <div className="fams-muted mt-1 break-words">
                        最近可信日期：{historyDateLabel(item.beforeLastDate)} → {historyDateLabel(item.afterLastDate)}；新增 {item.insertedRows ?? 0} 条
                        {item.source ? `；来源：${item.source}` : ''}
                        {item.errorCode ? `；原因：${item.errorCode}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>
      )}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6} className="flex">
          <DashboardStatCard
            icon={<WalletOutlined />}
            title="总市值"
            value={formatStatisticWan(summary.totalValue / 10000)}
            detail="来自当前本地持仓"
            tone="blue"
          />
        </Col>
        <Col xs={24} sm={12} lg={6} className="flex">
          <DashboardStatCard
            icon={<BankOutlined />}
            title="总成本"
            value={formatStatisticWan(summary.totalCost / 10000)}
            detail="用于估算浮动盈亏"
            tone="amber"
          />
        </Col>
        <Col xs={24} sm={12} lg={6} className="flex">
          <DashboardStatCard
            icon={<RiseOutlined />}
            title="浮动盈亏"
            value={formatStatisticWan(summary.totalPnl / 10000)}
            detail={(
              <>
                收益率 <span className={summary.totalPnlPercent >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                  {formatPercent(summary.totalPnlPercent)}
                </span>
              </>
            )}
            tone={summary.totalPnl >= 0 ? 'emerald' : 'rose'}
          />
        </Col>
        <Col xs={24} sm={12} lg={6} className="flex">
          <Card className="fams-stat-card fams-pressable h-full w-full cursor-pointer" hoverable onClick={() => navigate('/alerts?status=active')}>
            <div className="fams-stat-icon text-rose-600"><AlertOutlined /></div>
            <GaugeChart
              value={riskScore}
              max={100}
              label="风险评分"
              height={126}
              showValue={false}
              showAxisLabel={false}
              unit=""
            />
            <div className="mt-[-2px] text-center">
              <div className="text-2xl font-bold text-amber-600 leading-none">{riskScore}</div>
              <div className="fams-muted mt-2 text-xs">
                {activeAlertCount > 0 ? `${activeAlertCount} 条活跃告警` : '暂无活跃告警'}
              </div>
            </div>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={8} className="flex">
          <Card title={<span className="text-slate-950">现金仓位</span>} className="fams-card fams-pressable h-full w-full">
            <Statistic
              title={<span className="fams-muted">现金市值</span>}
              value={summary.cashValue / 10000}
              formatter={formatStatisticWan}
              valueStyle={{ color: '#2563eb', fontSize: 22, lineHeight: 1.2, wordBreak: 'break-all' }}
            />
            <div className="mt-4">
              <div className="fams-muted mb-2 flex justify-between text-sm">
                <span>现金占比</span>
                <span>{formatPercent(summary.cashWeight)}</span>
              </div>
              <Progress
                percent={Number(Math.min(100, Math.max(0, summary.cashWeight)).toFixed(2))}
                format={() => formatPercent(summary.cashWeight)}
                strokeColor="#2563eb"
                trailColor="#e2e8f0"
              />
            </div>
          </Card>
        </Col>
        <Col xs={24} lg={8} className="flex">
          <Card title={<span className="text-slate-950">持仓数量</span>} className="fams-card fams-pressable h-full w-full">
            <Statistic
              title={<span className="fams-muted">开放仓位</span>}
              value={summary.positionsCount}
              suffix="个"
              valueStyle={{ color: '#2563eb' }}
            />
            <Button className="mt-4" onClick={() => navigate('/positions')}>查看仓位与策略分配</Button>
          </Card>
        </Col>
        <Col xs={24} lg={8} className="flex">
          <Card title={<span className="text-slate-950">告警状态</span>} className="fams-card fams-pressable h-full w-full cursor-pointer" hoverable onClick={() => navigate('/alerts?status=active')}>
            <Statistic
              title={<span className="fams-muted">活跃告警</span>}
              value={activeAlertCount}
              suffix="条"
              valueStyle={{ color: activeAlertCount > 0 ? '#f87171' : '#34d399' }}
            />
            <div className="fams-muted mt-4 text-sm">点击查看触发原因、证据和处理建议。</div>
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12} className="flex">
          <Card title={<span className="text-slate-950"><PieChartOutlined /> 资产类型配置</span>} className="fams-card card-lg h-full w-full">
            {allocationData.length > 0 ? (
              <AllocationPieChart
                data={allocationData}
                type="donut"
                showLegend
                showLabel
                showPercent
                height={350}
              />
            ) : (
              <div className="fams-empty-state">
                <InboxOutlined className="text-3xl text-blue-600" />
                <div>
                  <div className="font-semibold text-slate-950">暂无资产配置数据</div>
                  <div className="fams-muted mt-1 text-sm">去资产管理页下载模板并导入 Excel 后，这里会显示配置图。</div>
                </div>
                <Button type="primary" href="/assets">去导入资产</Button>
              </div>
            )}
          </Card>
        </Col>
        <Col xs={24} lg={12} className="flex">
          <Card title={<span className="text-slate-950"><DollarOutlined /> 主要持仓</span>} className="fams-card card-lg h-full w-full">
            <Table
              columns={columns}
              dataSource={topPositions}
              rowKey="id"
              loading={loading}
              pagination={false}
              size="small"
              scroll={{ x: 620, y: 330 }}
              locale={{
                emptyText: (
                  <Empty
                    description="暂无持仓数据"
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                ),
              }}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24}>
          <Card className="fams-card">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="text-base font-medium text-slate-950">AI标的研究与选股</div>
                <div className="fams-muted mt-1 text-sm">
                  股票分析、板块研究和AI选股已合并到分析建议页，避免总览与分析页结论不一致。
                </div>
              </div>
              <Button type="primary" icon={<BarChartOutlined />} href="/analysis">
                打开分析建议
              </Button>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  )
}

export default Dashboard
