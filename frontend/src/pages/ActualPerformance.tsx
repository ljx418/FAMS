import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Card, DatePicker, Descriptions, Empty, Input, Space, Spin, Table, Tag, Tooltip } from 'antd'
import {
  ArrowLeftOutlined,
  InfoCircleOutlined,
  LineChartOutlined,
  ReloadOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import ReactECharts from 'echarts-for-react'
import type { ColumnsType } from 'antd/es/table'
import type { EChartsOption } from 'echarts'
import dayjs, { type Dayjs } from 'dayjs'
import { useSearchParams } from 'react-router-dom'
import {
  ActualPerformanceApiFailure,
  actualPerformanceService,
  platformActualPerformanceService,
  type ActualAccountPerformance,
  type ActualContributionRow,
  type ActualEventRow,
  type ActualMetric,
  type ActualPerformanceCapabilities,
} from '../services/actualPerformanceService'
import { useReadOnlyIdentity } from '../services/readOnlySession'
import {
  actualPerformanceCache,
  actualPerformanceScope,
  ScopedPageCache,
  pageCacheKey,
} from '../services/mainlinePageCache'
import { strategyLabel } from '../navigation/strategyContext'
import { PlatformWorkflowError, sbWorkflowService,stampSbObservation,expireSbObservation, type SbBasketBinding, type ScopedSbObservation, type SbRoleLabel } from '../services/platformWorkflowService'

/**
 * The actual account performance page.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 4.1, 5 and 6.
 *
 * The page is the account scorecard of the confirmed account facts: the account result
 * first, the strategy basket on drill down, the holdings and the events inside it.
 *
 * Rules that the page keeps:
 *  - no metric is recomputed here. Every number, every net value point and every
 *    contribution comes from the backend read model;
 *  - a metric without a value shows its status and its reason. It never shows a zero;
 *  - no account is selected silently. The user states the account, the currency and the
 *    interval, and the server decides whether the scope is granted;
 *  - the normal product has no approved account source yet. The page reports that gap
 *    instead of inventing three accounts or a zero return.
 */

type Scope = {
  source: string
  accountId: string
  currency: string
  start: string
  end: string
  basketId: string | null
  strategyKey: string | null
}
type DisplayPerformance=ActualAccountPerformance&{platformBindings?:SbBasketBinding[];platformRoleLabels?:SbRoleLabel[]}

// Use the same cache keys and identity checks, with account eviction confined to platform reads.
const platformPerformanceCache = new ScopedPageCache()

function isPlatformAuthorizationFailure(error: unknown): boolean {
  if (error instanceof PlatformWorkflowError) return error.status === 401 || error.status === 403
  return error instanceof ActualPerformanceApiFailure && (error.status === 401 || error.status === 403 || error.code === 'PRINCIPAL_CHANGED')
}


const METRIC_LABEL: Record<string, string> = {
  periodPnl: '区间盈亏',
  periodReturn: '区间收益率',
  maxDrawdown: '最大回撤',
  netExternalFlow: '净投入资金',
}

const METRIC_HINT: Record<string, string> = {
  periodPnl: '期末价值 − 期初价值 − 期间净外部流入。账户内买卖与策略仓划转不是外部流入。',
  periodReturn: '按资金流截点分段的时间加权收益。缺截点估值时不使用近似法。',
  maxDrawdown: '只在可核实的净值序列覆盖整个区间时给出完整回撤；否则只报告已覆盖部分的观察值。',
  netExternalFlow: '区间内的真实入金减出金。策略仓之间的划转不改变它。',
}

function formatMetricValue(metric: ActualMetric): string {
  if (metric.status !== 'available' || metric.value === null) return '不可计算'
  const value = metric.value
  const digits = Math.abs(value) < 1 && value !== 0 ? 6 : 2
  const text = value.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return metric.unit === 'ratio' ? `${(value * 100).toFixed(4)}%` : `${text} ${metric.unit}`
}

function MetricCard({ name, metric }: { name: string; metric: ActualMetric }) {
  const available = metric.status === 'available' && metric.value !== null
  return (
    <Card
      className="fams-stat-card"
      data-testid="actual-performance-metric"
      data-metric={name}
      data-status={metric.status}
    >
      <div className="fams-caption">
        <Tooltip title={METRIC_HINT[name] ?? ''}>
          <span>{METRIC_LABEL[name] ?? name} <InfoCircleOutlined /></span>
        </Tooltip>
      </div>
      <div
        data-testid="actual-performance-metric-value"
        style={{ fontSize: 24, fontWeight: 700, marginTop: 6, color: available ? 'var(--text-primary)' : 'var(--text-muted)' }}
      >
        {formatMetricValue(metric)}
      </div>
      <div className="fams-caption" style={{ marginTop: 6 }}>
        {available ? `状态：${metric.status}` : `状态：${metric.status}`}
      </div>
      {!available && metric.reason ? (
        <Tooltip title={metric.reason}>
          <div className="fams-caption" style={{ marginTop: 4 }} data-testid="actual-performance-metric-reason">
            <InfoCircleOutlined /> {metric.reason}
          </div>
        </Tooltip>
      ) : null}
    </Card>
  )
}

/** The scope of a page, read out of the query string. The URL is the submitted scope. */
function scopeFromSearch(search: URLSearchParams): Scope {
  return {
    source:search.get('source')??'mainline',
    accountId: search.get('accountId') ?? '',
    currency: search.get('currency') ?? '',
    start: search.get('start') ?? '',
    end: search.get('end') ?? '',
    basketId: search.get('basketId'),
    strategyKey: search.get('strategy'),
  }
}

function rangeFromScope(scope: Scope): [Dayjs | null, Dayjs | null] | null {
  const start = scope.start ? dayjs(scope.start) : null
  const end = scope.end ? dayjs(scope.end) : null
  if (!start || !end) return null
  if (!start.isValid() || !end.isValid()) return null
  return [start, end]
}

const ActualPerformance: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  /**
   * The submitted scope. It lives in the URL, so a reload and the browser history
   * restore exactly the range that was read.
   */
  const urlScope = useMemo(() => scopeFromSearch(searchParams), [searchParams])
  /** The scope the user is editing. It is separate from the scope that was read. */
  const [draft, setDraft] = useState<Scope>(urlScope)
  const [capabilities, setCapabilities] = useState<ActualPerformanceCapabilities | null>(null)
  const [capabilityError, setCapabilityError] = useState<string | null>(null)
  const [capabilityScope,setCapabilityScope]=useState('')
  const [capabilityReload,setCapabilityReload]=useState(0)
  const [platformIdentity,setPlatformIdentity]=useState('')
  const [archiveObservation,setArchiveObservation]=useState<ScopedSbObservation|null>(null)
  useEffect(()=>expireSbObservation(archiveObservation,()=>setArchiveObservation(current=>current===archiveObservation?null:current)),[archiveObservation])
  const [rawPayload, setPayload] = useState<DisplayPerformance | null>(null)
  const [payloadVersion,setPayloadVersion]=useState('')
  /** The scope the payload was read with. */
  const [readScope, setReadScope] = useState<Scope | null>(null)
  /** The session identity that issued the read. */
  const [payloadIdentity, setPayloadIdentity] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ code: string; message: string } | null>(null)
  const [selectedEvent, setSelectedEvent] = useState<ActualEventRow | null>(null)
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(() => rangeFromScope(urlScope))

  const controllerRef = useRef<AbortController | null>(null)
  const requestSequence = useRef(0)
  const mainlineIdentity = useReadOnlyIdentity()
  const liveIdentity = urlScope.source==='platform'?platformIdentity:mainlineIdentity
  const platformCapabilities=urlScope.source==='platform'?capabilities:null
  const platformCapabilityScope=urlScope.source==='platform'?capabilityScope:''
  const activePlatformIdentity=urlScope.source==='platform'?platformIdentity:''
  const platformVersion=urlScope.source==='platform'?JSON.stringify([capabilities?.platformSeriesVersion??0,capabilities?.platformRoleVersion??0]):''
  const platformCheckRef = useRef<AbortController | null>(null)

  const stopPerformanceRead = useCallback(() => {
    const controller = controllerRef.current
    controllerRef.current = null
    requestSequence.current++
    controller?.abort()
    setLoading(false)
  }, [])

  const clearPlatformAuthorization = useCallback((accountId: string) => {
    platformCheckRef.current?.abort()
    stopPerformanceRead()
    if (accountId) {
      const { subject } = actualPerformanceScope({ accountId, currency: '', start: '', end: '' })
      // The first two fields of the existing key are the page subject and account.
      platformPerformanceCache.invalidate(JSON.stringify([subject, accountId]).slice(0, -1) + ',')
    }
    setArchiveObservation(null)
    setCapabilities(null)
    setCapabilityScope('')
    setPlatformIdentity('')
    setPayload(null)
    setPayloadIdentity('')
    setPayloadVersion('')
    setReadScope(null)
    setSelectedEvent(null)
  }, [stopPerformanceRead])

  useLayoutEffect(() => {
    setArchiveObservation(null)
    setPlatformIdentity('')
    if (urlScope.source === 'platform') {
      setError(null)
      setCapabilityError(null)
      setLoading(false)
    }
  }, [urlScope.source, urlScope.accountId])

  const forcePlatformRead=useRef(false)
  const pendingMainlineRead = useRef<{ from: URLSearchParams; query: string } | null>(null)
  const automaticSourceRecovery=useRef(false)
  const cacheKey=useCallback((scope:Scope)=>pageCacheKey({...actualPerformanceScope(scope),
    ...(scope.source==='platform'?{scenario:'platform',version:JSON.stringify([capabilities?.platformSeriesVersion??0,capabilities?.platformRoleVersion??0])}:{})}),
    [capabilities?.platformSeriesVersion,capabilities?.platformRoleVersion])

  /* The draft follows the URL when the route changes, so the browser history restores
     the edited scope together with the read one. */
  useEffect(() => {
    setDraft(urlScope)
    setRange(rangeFromScope(urlScope))
    setSelectedEvent(null)
    automaticSourceRecovery.current=false
  }, [urlScope])

  const { source, accountId } = urlScope
  useLayoutEffect(() => {
    if (source !== 'platform') return
    const controller = new AbortController()
    platformCheckRef.current = controller
    setCapabilityScope('')
    setCapabilityError(null)

    const showCapabilityError = (caught: unknown) => {
      if (controller.signal.aborted) return
      if (isPlatformAuthorizationFailure(caught)) clearPlatformAuthorization(accountId)
      setCapabilityError(caught instanceof Error ? caught.message : '能力状态不可读')
    }

    let checkedIdentity = ''
    const checkIdentity = (identity: string) => {
      if (controller.signal.aborted) return false
      if (checkedIdentity && checkedIdentity !== identity) {
        clearPlatformAuthorization(accountId)
        setCapabilityError('当前主体已变化，请重新读取')
        return false
      }
      checkedIdentity = identity
      setPlatformIdentity(identity)
      return true
    }
    const clearGrant = () => {
      clearPlatformAuthorization(accountId)
      setCapabilityError('该账户不在当前授权范围')
    }

    void platformActualPerformanceService.capabilities(accountId, controller.signal)
      .then(({ identity, payload }) => {
        if (controller.signal.aborted) return
        if (payload.status === 'no_grant') {
          clearGrant()
          setCapabilities(payload)
          return
        }
        if (!checkIdentity(identity)) return
        setCapabilities(payload)
        setCapabilityScope(`platform:${accountId}`)
      }).catch(showCapabilityError)

    if (accountId) {
      // Observe remains independent of context storage. Handle each rejection when it arrives.
      const grant = sbWorkflowService.capabilities(controller.signal).then(result => {
        if (controller.signal.aborted) return null
        if (!result.allowedAccounts.includes(accountId)) {
          clearGrant()
          return null
        }
        if (!checkIdentity(`platform:${result.principalId}`)) return null
        if (!result.observationsEnabled) setArchiveObservation(null)
        return result
      }).catch(caught => {
        showCapabilityError(caught)
        return null
      })
      const observationStartedAt=Date.now()
      const observation = sbWorkflowService.observations(accountId, controller.signal).catch(caught => {
        if (isPlatformAuthorizationFailure(caught)) showCapabilityError(caught)
        return null
      })
      void Promise.all([grant, observation]).then(([allowed, result]) => {
        if (controller.signal.aborted || !allowed) return
        if (result && result.principalId !== allowed.principalId) {
          checkIdentity(`platform:${result.principalId}`)
          return
        }
        if (!allowed.observationsEnabled || (result && result.accountId !== accountId)) {
          setArchiveObservation(null)
          return
        }
        if (result) setArchiveObservation(stampSbObservation(result,observationStartedAt))
      })
    }

    return () => controller.abort()
  }, [source, accountId, capabilityReload, clearPlatformAuthorization])

  useEffect(() => {
    if (source === 'platform') return
    const controller = new AbortController()
    setCapabilityScope('')
    if (source !== 'mainline') {
      setCapabilities(null)
      setCapabilityError('不支持的数据来源')
      return () => controller.abort()
    }
    void actualPerformanceService.capabilities(controller.signal)
      .then((result) => {
        if (controller.signal.aborted || result.identity !== mainlineIdentity) return
        setCapabilities(result.payload)
        setCapabilityScope(`mainline:${accountId}`)
        setCapabilityError(null)
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return
        setCapabilityError(caught instanceof Error ? caught.message : '能力状态不可读')
      })
    return () => controller.abort()
  }, [source, accountId, mainlineIdentity])

  const load = useCallback(async (target: Scope) => {
    if (!target.accountId || !target.currency || !target.start || !target.end) {
      setError({ code: 'INCOMPLETE_SCOPE', message: '请先明确账户、币种与区间；系统不会替你选择账户。' })
      return
    }
    if(!['platform','mainline'].includes(target.source)){
      setError({code:'SOURCE_NOT_SUPPORTED',message:'不支持的数据来源；不会切换到默认账户。'});return
    }
    if(target.source==='platform'&&(platformCapabilityScope!==`platform:${target.accountId}`||!platformCapabilities?.supported)){
      setError({code:'SOURCE_UNAVAILABLE',message:platformCapabilities?.reason??'平台来源尚未就绪'});return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const sequence = requestSequence.current + 1
    requestSequence.current = sequence
    setLoading(true)
    setError(null)
    const recoverPlatformSource=()=>{
      setPayload(null);setReadScope(null)
      if(automaticSourceRecovery.current)return
      automaticSourceRecovery.current=true
      // The recovery is a real re-read. The stale entry of this scope is dropped and
      // the next read is forced, so an old cached payload can never clear the error
      // of an abnormal response. The recovery still happens at most once.
      forcePlatformRead.current=true
      platformPerformanceCache.invalidate(cacheKey(target))
      setCapabilityScope('');setCapabilityReload(value=>value+1)
    }
    try {
      let platformRead:Awaited<ReturnType<typeof platformActualPerformanceService.actual>>|null=null
      let result:Awaited<ReturnType<typeof actualPerformanceService.actual>>
      if(target.source==='platform'){
        platformRead=await platformActualPerformanceService.actual(target,controller.signal);result=platformRead
      }else result=await actualPerformanceService.actual(target, controller.signal)
      if (controller.signal.aborted || requestSequence.current !== sequence) return
      // The payload belongs to the identity that read it and to the scope that was read.
      if (result.identity !== liveIdentity){
        if(target.source==='platform'){
          recoverPlatformSource()
          clearPlatformAuthorization(target.accountId)
          setError({ code: 'PRINCIPAL_CHANGED', message: '当前主体已变化，正在重新核对账户授权' })
        }
        return
      }
      if(platformRead&&(platformRead.seriesVersion!==platformCapabilities?.platformSeriesVersion
        ||platformRead.roleVersion!==platformCapabilities?.platformRoleVersion)){
        platformPerformanceCache.invalidate(cacheKey(target))
        recoverPlatformSource()
        throw new ActualPerformanceApiFailure('SOURCE_CHANGED',409,'账户序列或角色版本已变化，正在重新核对来源')
      }
      const display:DisplayPerformance={...result.payload,
        ...(platformRead?{platformBindings:platformRead.basketBindings,platformRoleLabels:platformRead.roleLabels}:{})}
      setPayload(display)
      setPayloadVersion(target.source==='platform'?platformVersion:'')
      setPayloadIdentity(result.identity)
      setReadScope({ ...target })
      setSelectedEvent(null)
      automaticSourceRecovery.current=false
      const cache = target.source === 'platform' ? platformPerformanceCache : actualPerformanceCache
      cache.write(
        cacheKey(target),
        result.identity,
        display,
        result.receivedAt,
      )
    } catch (caught) {
      if (controller.signal.aborted || requestSequence.current !== sequence) return
      setPayload(null)
      setReadScope(null)
      if (target.source === 'platform' && isPlatformAuthorizationFailure(caught)) {
        clearPlatformAuthorization(target.accountId)
      }
      if (caught instanceof ActualPerformanceApiFailure || (target.source === 'platform' && caught instanceof PlatformWorkflowError)) {
        setError({ code: caught.code, message: caught.message })
      } else {
        setError({ code: 'READ_FAILED', message: caught instanceof Error ? caught.message : '实仓读取失败' })
      }
    } finally {
      if (requestSequence.current === sequence) setLoading(false)
    }
  }, [liveIdentity,platformCapabilities,platformCapabilityScope,platformVersion,cacheKey,clearPlatformAuthorization])

  /**
   * The payload is only shown when it belongs to the scope that is currently submitted
   * and to the live session. Editing the account, the currency or the interval hides the
   * previous result at once.
   */
  const payloadMatches = useMemo(() => {
    if (!rawPayload || !readScope) return false
    if(draft.source!==urlScope.source||readScope.source!==urlScope.source)return false
    if(urlScope.source==='platform'&&capabilityScope!==`platform:${urlScope.accountId}`)return false
    if(urlScope.source==='platform'&&payloadVersion!==platformVersion)return false
    if (draft.accountId !== urlScope.accountId) return false
    if (draft.currency !== urlScope.currency) return false
    if (draft.start !== urlScope.start) return false
    if (draft.end !== urlScope.end) return false
    if (readScope.accountId !== urlScope.accountId) return false
    if (readScope.currency !== urlScope.currency) return false
    if (readScope.start !== urlScope.start) return false
    if (readScope.end !== urlScope.end) return false
    if (readScope.basketId !== urlScope.basketId || readScope.strategyKey !== urlScope.strategyKey) return false
    if (payloadIdentity !== liveIdentity) return false
    return true
  }, [rawPayload, readScope, draft, urlScope, payloadIdentity, liveIdentity,capabilityScope,payloadVersion,platformVersion])

  /**
   * The payload that may be shown. It is empty when the edited scope, the submitted
   * scope and the read scope are not the same, or when the session was replaced.
   */
  const payload = payloadMatches ? rawPayload : null

  /* Retire the previous read at commit, including when this scope needs no network read.
     The cleanup also owns manual reads started while this scope is current. */
  useLayoutEffect(() => {
    const pending = pendingMainlineRead.current
    if (pending && pending.from !== searchParams) {
      pendingMainlineRead.current = null
      if (pending.query === searchParams.toString() && urlScope.source !== 'platform') {
        void load(urlScope)
        return stopPerformanceRead
      }
    }
    if (!urlScope.accountId || !urlScope.currency || !urlScope.start || !urlScope.end) return stopPerformanceRead
    if (urlScope.source === 'platform' && (
      platformCapabilityScope !== `platform:${urlScope.accountId}` || !activePlatformIdentity
      || platformCheckRef.current?.signal.aborted !== false
    )) return stopPerformanceRead
    if(!['platform','mainline'].includes(urlScope.source))return stopPerformanceRead
    const key = cacheKey(urlScope)
    const cache = urlScope.source === 'platform' ? platformPerformanceCache : actualPerformanceCache
    const forceRead = urlScope.source === 'platform' && forcePlatformRead.current
    const cached = forceRead ? null : cache.read<DisplayPerformance>(key, liveIdentity)
    forcePlatformRead.current=false
    if (cached) {
      setPayload(cached.value)
      setPayloadVersion(platformVersion)
      setReadScope({ ...urlScope })
      setPayloadIdentity(liveIdentity)
      setError(null)
      return stopPerformanceRead
    }
    void load(urlScope)
    return stopPerformanceRead
  }, [searchParams,urlScope,liveIdentity,load,cacheKey,platformCapabilityScope,activePlatformIdentity,platformVersion,stopPerformanceRead])

  const applyScope = (next: Scope, readMainline = false) => {
    const params = new URLSearchParams()
    if(next.source!=='mainline')params.set('source',next.source)
    if (next.accountId) params.set('accountId', next.accountId)
    if (next.currency) params.set('currency', next.currency)
    if (next.start) params.set('start', next.start)
    if (next.end) params.set('end', next.end)
    if (next.basketId) params.set('basketId', next.basketId)
    if (next.strategyKey) params.set('strategy', next.strategyKey)
    const query = params.toString()
    if (query === searchParams.toString()) {
      if (readMainline) void load(next)
      return
    }
    if (readMainline) pendingMainlineRead.current = { from: searchParams, query }
    setSearchParams(params)
  }

  const handleRead = () => {
    if (draft.source !== 'platform') {
      applyScope(draft, true)
      return
    }
    applyScope(draft)
    platformCheckRef.current?.abort()
    stopPerformanceRead()
    setPayload(null);setReadScope(null);setCapabilityScope('')
    forcePlatformRead.current=true;automaticSourceRecovery.current=false;setCapabilityReload(value=>value+1)
  }

  const handleRangeChange = (value: [Dayjs | null, Dayjs | null] | null) => {
    setRange(value)
    const next: Scope = {
      ...draft,
      start: value && value[0] ? value[0].format('YYYY-MM-DD') : '',
      end: value && value[1] ? value[1].format('YYYY-MM-DD') : '',
    }
    setDraft(next)
    applyScope(next)
  }

  const chartOption = useMemo<EChartsOption | null>(() => {
    if (!payload) return null
    const points = payload.series.navPoints
    if (points.length === 0) return null
    return {
      animation: false,
      grid: { left: 52, right: 24, top: 24, bottom: 36 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: points.map((point) => point.timestamp) },
      yAxis: { type: 'value', scale: true },
      series: [{
        type: 'line',
        name: '账户实际净值',
        data: points.map((point) => point.value),
        showSymbol: points.length <= 120,
        connectNulls: false,
        lineStyle: { width: 2 },
      }],
    } as EChartsOption
  }, [payload])

  const contributionRows = payload?.contributions ?? []
  const contributionColumns: ColumnsType<ActualContributionRow> = [
    {
      title: '策略仓',
      dataIndex: 'basketId',
      key: 'basketId',
      render: (value: string, row: ActualContributionRow) => (
        <Space direction="vertical" size={2}>
          <span>{row.strategyKey ? strategyLabel(row.strategyKey) : '未分配 / 残项'}</span>
          <span className="fams-caption">{value}</span>
          {payload?.platformBindings?.filter(binding=>binding.basketId===row.basketId).map(binding=><Tooltip
            key={`${binding.roleId??'unassigned'}:${binding.roleVersion??0}`}
            title={`角色 ${binding.roleId??'未归属'} · 版本 ${binding.roleVersion??'无角色'} · ${binding.effectiveFrom} → ${binding.effectiveTo??'持续'}`}>
            <Tag>{binding.holdingId??'账户余项'} · {binding.roleId?'角色份额':'未分角色'}</Tag>
          </Tooltip>)}
          {payload?.platformRoleLabels?.filter(label=>label.basketId===row.basketId).map(label=><Tooltip
            key={`role-${label.roleId??'unassigned'}:${label.roleVersion??0}`}
            title={`角色 ${label.roleId??'未归属'} · 版本 ${label.roleVersion??'无角色'} · 生效 ${label.effectiveFrom} → ${label.effectiveTo??'持续'}`}>
            <Tag color={label.role==='core'?'blue':label.role==='swing'?'gold':'default'}>
              {label.role==='core'?'核心':label.role==='swing'?'波动':'未分角色'}
            </Tag>
          </Tooltip>)}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (value: string, row: ActualContributionRow) => (
        <Tooltip title={row.reason ?? undefined}>
          <Tag color={value === 'available' ? 'green' : 'orange'}>{value}</Tag>
        </Tooltip>
      ),
    },
    {
      title: '期初值',
      dataIndex: 'startValue',
      key: 'startValue',
      render: (value: number | null) => (value === null ? '不可计算' : value.toLocaleString('zh-CN')),
    },
    {
      title: '期末值',
      dataIndex: 'endValue',
      key: 'endValue',
      render: (value: number | null) => (value === null ? '不可计算' : value.toLocaleString('zh-CN')),
    },
    {
      title: '区间盈亏',
      key: 'periodPnl',
      render: (_value: unknown, row: ActualContributionRow) => formatMetricValue(row.periodPnl),
    },
    {
      title: '区间收益率',
      key: 'periodReturn',
      render: (_value: unknown, row: ActualContributionRow) => formatMetricValue(row.periodReturn),
    },
    {
      title: '净外部流',
      dataIndex: 'netExternalFlow',
      key: 'netExternalFlow',
      render: (value: number | null) => (value === null ? '不可计算' : value.toLocaleString('zh-CN')),
    },
  ]

  /** The drill down basket. It lives in the URL, so the browser history restores it. */
  const selectedBasket = urlScope.basketId ?? null
  const selectBasket = useCallback((basketId: string | null) => {
    const params = new URLSearchParams(searchParams)
    if (basketId) {
      params.set('basketId', basketId)
      const row = contributionRows.find(item => item.basketId === basketId)
      if (!row) return
      params.set('strategy', row.strategyKey ?? 'null')
    } else {
      params.delete('basketId')
      params.delete('strategy')
    }
    setSearchParams(params)
  }, [searchParams, setSearchParams, contributionRows])

  const selectedContribution = contributionRows.find((row) => row.basketId === selectedBasket) ?? null

  const sourceReady = capabilities?.supported === true&&capabilityScope===`${urlScope.source}:${urlScope.accountId}`
  const archive = urlScope.source==='platform' && archiveObservation?.accountId===urlScope.accountId
    && archiveObservation.visibilityDeadline>Date.now()
    && platformIdentity===`platform:${archiveObservation.principalId}` ? archiveObservation.observation : null

  return (
    <div className="fams-page" data-testid="actual-performance-page">
      <header style={{ marginBottom: 16 }}>
        <div className="fams-eyebrow"><WalletOutlined /> 仓位策略 / 策略回测 / 实仓绩效</div>
        <h1 className="fams-page-title" style={{ margin: '10px 0 6px' }}>实仓绩效</h1>
        {urlScope.source==='platform'&&<Tag>账户工作区来源</Tag>}
        {urlScope.source==='platform'&&capabilities?.platformInputKind==='synthetic_control'&&<Tag color="orange">合成工程控制</Tag>}
        <p className="fams-body-text" style={{ margin: 0 }}>
          账户真实成绩单：先看账户总绩效，再点进策略仓看持仓与事件。指标由后端按冻结口径计算，页面不重算。
        </p>
      </header>

      {archive && <Alert type="info" showIcon data-testid="sb-archive-observation" style={{ marginBottom: 12 }}
        message="FAMS 已有存档"
        description={<>
          <span>事实时点 {archive.basis.factAt ?? '未知'}</span>
          {archive.basis.recordedAt && <span> · 记录于 {archive.basis.recordedAt}</span>}
          <div>完整实仓绩效仍需结算外部现金流及起止估值。</div>
        </>}
      />}
      {capabilityError ? (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="能力状态不可读" description={capabilityError} data-testid="actual-performance-capability-error" />
      ) : null}

      {capabilities && !sourceReady ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="实仓完整来源尚未获准"
          description={(
            <span>
              {capabilities.reason ?? '本批未获准完整的真实账户事实来源。'}
              {' 缺件：'}
              {capabilities.missing.length > 0 ? capabilities.missing.join('、') : '（未声明）'}
            </span>
          )}
          data-testid="actual-performance-capability-missing"
        />
      ) : null}

      <Card className="fams-card" style={{ marginBottom: 12 }} title={(
        <span className="fams-card-title"><LineChartOutlined /> 读取范围</span>
      )}>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          <label style={{ display: 'block' }}>
            <span className="fams-caption">账户标识</span>
            <Input
              value={draft.accountId}
              data-testid="actual-performance-account"
              placeholder="由服务端授权的账户标识"
              onChange={(event) => setDraft({ ...draft, accountId: event.target.value })}
              onBlur={() => applyScope(draft)}
            />
          </label>
          <label style={{ display: 'block' }}>
            <span className="fams-caption">币种</span>
            <Input
              value={draft.currency}
              data-testid="actual-performance-currency"
              placeholder="例如 CNY"
              onChange={(event) => setDraft({ ...draft, currency: event.target.value })}
              onBlur={() => applyScope(draft)}
            />
          </label>
          <label style={{ display: 'block' }}>
            <span className="fams-caption">区间</span>
            <DatePicker.RangePicker
              value={range}
              style={{ width: '100%' }}
              data-testid="actual-performance-range"
              onChange={(value) => handleRangeChange(value as [Dayjs | null, Dayjs | null] | null)}
            />
          </label>
        </div>
        <div style={{ marginTop: 12 }}>
          <Space>
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              loading={loading}
              data-testid="actual-performance-load"
              onClick={handleRead}
            >
              读取实仓绩效
            </Button>
            {!sourceReady ? <span className="fams-caption">当前服务端没有获准的真实账户来源，读取会被明确拒绝。</span> : null}
          </Space>
        </div>
      </Card>

      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={`实仓读取被拒绝（${error.code}）`}
          description={error.message}
          data-testid="actual-performance-error"
        />
      ) : null}

      {loading && !payload ? (
        <div style={{ padding: '32px 0', textAlign: 'center' }} role="status" aria-live="polite">
          <Spin /> <span className="fams-caption"> 正在读取已确认账户事实…</span>
        </div>
      ) : null}

      {payload ? (
        <div data-testid="actual-performance-result" data-session-identity={payloadIdentity}>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', marginBottom: 12 }}>
            <MetricCard name="periodPnl" metric={payload.series.metrics.periodPnl} />
            <MetricCard name="periodReturn" metric={payload.series.metrics.periodReturn} />
            <MetricCard name="maxDrawdown" metric={payload.series.metrics.maxDrawdown} />
            <MetricCard name="netExternalFlow" metric={payload.series.metrics.netExternalFlow} />
          </div>

          <Card className="fams-card" style={{ marginBottom: 12 }} title={(
            <span className="fams-card-title">来源与覆盖</span>
          )}>
            <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
              <Descriptions.Item label="账户">{payload.scope.accountId}</Descriptions.Item>
              <Descriptions.Item label="币种">{payload.scope.currency}</Descriptions.Item>
              <Descriptions.Item label="时区">{payload.scope.timezone}</Descriptions.Item>
              <Descriptions.Item label="数据截至">{payload.source.asOf}</Descriptions.Item>
              <Descriptions.Item label="来源版本">{payload.source.sourceVersion}</Descriptions.Item>
              <Descriptions.Item label="完整性">{payload.source.completeness.status}</Descriptions.Item>
              <Descriptions.Item label="覆盖区间">{payload.series.coverage.observedStart ?? '未观测'} → {payload.series.coverage.observedEnd ?? '未观测'}</Descriptions.Item>
              <Descriptions.Item label="声明区间">{payload.series.coverage.declaredStart} → {payload.series.coverage.declaredEnd}</Descriptions.Item>
              <Descriptions.Item label="覆盖完整">{payload.series.coverage.complete ? '是' : '否'}</Descriptions.Item>
            </Descriptions>
            <div className="fams-caption" style={{ marginTop: 8 }}>{payload.series.coverage.note}</div>
          </Card>

          <Card className="fams-card" style={{ marginBottom: 12 }} title={(
            <span className="fams-card-title">账户实际净值</span>
          )}>
            {chartOption ? (
              <div data-testid="actual-performance-chart">
                <ReactECharts option={chartOption} style={{ height: 320, width: '100%' }} opts={{ renderer: 'canvas' }} notMerge />
              </div>
            ) : (
              <Empty description="没有可显示的净值点；不插值、不补零、不合成曲线。" data-testid="actual-performance-chart-empty" />
            )}
          </Card>

          <Card className="fams-card" style={{ marginBottom: 12 }} title={(
            <span className="fams-card-title">策略仓贡献</span>
          )}>
            <Table
              rowKey="basketId"
              size="small"
              pagination={false}
              dataSource={contributionRows}
              columns={contributionColumns}
              locale={{ emptyText: '没有可核对的策略仓贡献。' }}
              onRow={(row) => ({
                onClick: () => { selectBasket(row.basketId); setSelectedEvent(null) },
                onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  selectBasket(row.basketId)
                  setSelectedEvent(null)
                },
                tabIndex: 0,
                role: 'button',
                'aria-label': `查看${row.strategyKey ? strategyLabel(row.strategyKey) : '未分配'}策略仓`,
                style: { cursor: 'pointer' },
              })}
              rowClassName={(row) => (row.basketId === selectedBasket ? 'fams-table-row-selected' : '')}
              data-testid="actual-performance-contributions"
            />
            <div className="fams-caption" style={{ marginTop: 10 }} data-testid="actual-performance-reconciliation">
              核对：账户 {payload.reconciliation.accountPeriodPnl ?? '不可计算'} / 贡献合计 {payload.reconciliation.contributionSum ?? '不可计算'} / 差额 {payload.reconciliation.residual ?? '不可计算'}（容差 {payload.reconciliation.tolerance}）· {payload.reconciliation.reason ?? ''}
            </div>
          </Card>

          {selectedContribution ? (
            <Card
              className="fams-card"
              style={{ marginBottom: 12 }}
              title={(
                <Space>
                  <Button size="small" icon={<ArrowLeftOutlined />} data-testid="actual-performance-back" onClick={() => { selectBasket(null); setSelectedEvent(null) }}>
                    返回账户总绩效
                  </Button>
                  <span className="fams-card-title">
                    {selectedContribution.strategyKey ? strategyLabel(selectedContribution.strategyKey) : '未分配 / 残项'} · {selectedContribution.basketId}
                  </span>
                </Space>
              )}
              extra={<span className="fams-caption">{selectedContribution.status}</span>}
            >
              <div className="fams-caption" style={{ marginBottom: 8 }}>
                区间盈亏 {formatMetricValue(selectedContribution.periodPnl)} · 区间收益率 {formatMetricValue(selectedContribution.periodReturn)}
                {selectedContribution.reason ? ` · ${selectedContribution.reason}` : ''}
              </div>

              <h3>持仓</h3>
              <Table
                rowKey="holdingId"
                size="small"
                pagination={false}
                dataSource={selectedContribution.holdings}
                locale={{ emptyText: '该策略仓没有已确认的持仓事实。' }}
                columns={[
                  { title: '标的', dataIndex: 'symbol', key: 'symbol' },
                  { title: '份额', dataIndex: 'quantity', key: 'quantity' },
                  { title: '归属', dataIndex: 'strategyKey', key: 'strategyKey', render: (value: string | null) => (value ? strategyLabel(value) : '未分配') },
                  { title: '时点', dataIndex: 'timestamp', key: 'timestamp' },
                ]}
                data-testid="actual-performance-holdings"
              />

              <h3 style={{ marginTop: 16 }}>事件</h3>
              <Table
                rowKey="eventId"
                size="small"
                pagination={false}
                dataSource={selectedContribution.events}
                locale={{ emptyText: '该策略仓没有已确认的事件。' }}
                onRow={(row) => ({
                  onClick: () => setSelectedEvent(row),
                  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    setSelectedEvent(row)
                  },
                  tabIndex: 0,
                  role: 'button',
                  'aria-label': `查看事件 ${row.eventId}`,
                  style: { cursor: 'pointer' },
                })}
                columns={[
                  { title: '时点', dataIndex: 'timestamp', key: 'timestamp' },
                  { title: '类型', dataIndex: 'kind', key: 'kind' },
                  { title: '入账', dataIndex: 'accounting', key: 'accounting', render: (value: string) => <Tag color={value === 'booked' ? 'blue' : 'default'}>{value === 'booked' ? '计入资产' : '仅记录'}</Tag> },
                  { title: '说明', dataIndex: 'description', key: 'description' },
                ]}
                data-testid="actual-performance-events"
              />

              {selectedEvent ? (
                <div className="fams-caption" style={{ marginTop: 10 }} data-testid="actual-performance-event-detail">
                  <InfoCircleOutlined /> {selectedEvent.eventId} · {selectedEvent.kind} · {selectedEvent.timestamp} · {selectedEvent.description}
                  {selectedEvent.accounting === 'record_only' ? '（该事件只作记录，历史快照已包含它，不再重复入账。）' : ''}
                </div>
              ) : null}
            </Card>
          ) : null}

          {payload.limitations.length > 0 || payload.blockers.length > 0 || payload.notices.length > 0 ? (
            <Card className="fams-card" title={<span className="fams-card-title">限制与说明</span>}>
              {payload.blockers.length > 0 ? (
                <div data-testid="actual-performance-blockers">
                  <strong>阻断码</strong>
                  <ul>{payload.blockers.map((item) => <li key={item} className="fams-caption">{item}</li>)}</ul>
                </div>
              ) : null}
              {payload.limitations.length > 0 ? (
                <div data-testid="actual-performance-limitations">
                  <strong>限制</strong>
                  <ul>{payload.limitations.map((item) => <li key={item} className="fams-caption">{item}</li>)}</ul>
                </div>
              ) : null}
              {payload.notices.length > 0 ? (
                <div data-testid="actual-performance-notices">
                  <strong>说明</strong>
                  <ul>{payload.notices.map((item) => <li key={item} className="fams-caption">{item}</li>)}</ul>
                </div>
              ) : null}
            </Card>
          ) : null}
        </div>
      ) : null}

      {!payload && !loading && !error ? (
        <Empty
          data-testid="actual-performance-empty"
          description="尚未读取任何账户范围。实仓绩效按需读取，不会自动选择账户，也不会自动补造收益。"
        />
      ) : null}
    </div>
  )
}

export default ActualPerformance
