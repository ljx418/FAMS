import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Alert, Button, Collapse, DatePicker, Empty, Radio, Spin, Tag, Tooltip } from 'antd'
import {
  CalendarOutlined,
  DownloadOutlined,
  ExperimentOutlined,
  FileTextOutlined,
  ReloadOutlined,
  UndoOutlined,
} from '@ant-design/icons'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import dayjs, { type Dayjs } from 'dayjs'
import { colors, fonts } from '../styles/chartTheme'
import { readStrategyParam, strategyLabel, workspaceStrategyReference } from '../navigation/strategyContext'
import {
  readOnlyIdentity,
  readOnlySessionExpired,
  useReadOnlyIdentity,
  type ReadOnlyResult,
} from '../services/readOnlySession'
import {
  researchHistoryCache,
  researchHistoryRecordKey,
  type PageCacheEntry,
} from '../services/mainlinePageCache'
import {
  ResearchHistoryApiFailure,
  researchHistoryService,
  type ResearchHistoryDocumentBlock,
  type ResearchHistoryEvidencePayload,
  type ResearchHistoryEvidenceRef,
  type ResearchHistoryMetric,
  type ResearchHistoryScenario,
  type ResearchHistoryStrategyKey,
} from '../services/researchHistoryService'
import './ResearchHistoryWorkspace.css'

const ACCOUNT_LABEL: Record<string, string> = {
  alipay: '支付宝工作台',
  tonghuashun: '同花顺工作台',
  hk_us: '港美股工作台',
}

const STATUS_LABEL: Record<string, string> = {
  accepted_historical_read_only: '已接受历史（只读）',
  accepted_report_only: '已接受报告（只读）',
  handoff_not_started: '交接未启动',
  not_admitted: '未准入',
}

const STATUS_COLOR: Record<string, string> = {
  accepted_historical_read_only: 'green',
  accepted_report_only: 'blue',
  handoff_not_started: 'orange',
  not_admitted: 'red',
}

const AVAILABILITY_LABEL: Record<string, string> = {
  available: '可读',
  not_available: '未准入',
  invalid_integrity: '完整性失败',
  partial: '部分可读',
}

const OBSERVATION_LABEL: Record<string, string> = {
  full_range: '完整源区间',
  in_range: '区间观察',
  empty_interval: '区间内无源数据点',
  out_of_range: '区间在源范围之外',
  not_applicable: '不适用（无准入序列）',
}

type ResearchReadState<T> = {
  key: string
  identity: string
  phase: 'loading' | 'ready' | 'failed' | 'cancelled'
  entry: PageCacheEntry<T> | null
  cached: boolean
  message: string | null
}

function currentReaderIdentity(): string {
  return readOnlySessionExpired() ? '' : readOnlyIdentity()
}

function useResearchRead<T>(
  key: string | null,
  request: (signal: AbortSignal) => Promise<ReadOnlyResult<T>>,
  identity: string,
  onSuccess?: (payload: T) => void,
) {
  const [state, setState] = useState<ResearchReadState<T> | null>(null)
  const [expiredEntry, setExpiredEntry] = useState<PageCacheEntry<T> | null>(null)
  const active = useRef<AbortController | null>(null)

  const read = useCallback((force: boolean) => {
    if (key === null) return
    active.current?.abort()
    active.current = null
    const session = currentReaderIdentity()
    const cacheKey = (reader: string) => researchHistoryRecordKey(reader, key)
    const prior = session && !onSuccess ? researchHistoryCache.readStale<T>(cacheKey(session), session) : null
    if (prior && !force) {
      setState({ key, identity: session, phase: 'ready', entry: prior, cached: true, message: null })
      return
    }

    const controller = new AbortController()
    active.current = controller
    setState({ key, identity: session, phase: 'loading', entry: prior, cached: Boolean(prior), message: null })
    void request(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (result.identity !== currentReaderIdentity()) {
        throw new ResearchHistoryApiFailure('SESSION_CHANGED', 0, '读取会话已变化，请重试。')
      }
      const entry = onSuccess ? null
        : researchHistoryCache.write(cacheKey(result.identity), result.identity, result.payload, result.receivedAt)
      onSuccess?.(result.payload)
      setState({ key, identity: result.identity, phase: 'ready', entry, cached: false, message: null })
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      const current = currentReaderIdentity()
      const denied = error instanceof ResearchHistoryApiFailure && [401, 403, 404].includes(error.status)
      if (denied && current) researchHistoryCache.invalidate(cacheKey(current))
      const retained = !denied && prior?.sessionKey === current ? prior : null
      setState({
        key,
        identity: current,
        phase: 'failed',
        entry: retained,
        cached: Boolean(retained),
        message: error instanceof Error ? error.message : '读取失败，请重试。',
      })
    }).finally(() => {
      if (active.current === controller) active.current = null
    })
  }, [key, request, onSuccess])

  // Scope changes end the old observation at commit. Session updates alone do not
  // restart an in-flight read, so bootstrap and 401 recovery share the original deadline.
  useLayoutEffect(() => {
    read(false)
    return () => active.current?.abort()
  }, [read])

  const matching = key !== null && state?.key === key ? state : null
  const entry = identity && matching?.entry?.sessionKey === identity ? matching.entry : null
  useEffect(() => {
    if (!entry || entry === expiredEntry || entry.expiresAt <= Date.now()) return
    const timer = setTimeout(() => setExpiredEntry(entry), entry.expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [entry, expiredEntry])

  const sessionChanged = matching && matching.phase !== 'loading' && matching.identity !== identity
  return {
    value: entry?.value ?? null,
    asOf: entry?.asOf ?? null,
    cached: Boolean(entry && matching?.cached),
    stale: Boolean(entry && (entry === expiredEntry || entry.expiresAt <= Date.now())),
    loading: key !== null && (!matching || matching.phase === 'loading'),
    ready: matching?.phase === 'ready' && !sessionChanged,
    cancelled: matching?.phase === 'cancelled' && !sessionChanged,
    error: sessionChanged ? '读取会话已变化，请重试。' : matching?.message ?? null,
    retry: () => read(true),
    cancel: () => {
      if (matching?.phase !== 'loading' || !active.current) return
      active.current.abort()
      active.current = null
      setState({ ...matching, identity, phase: 'cancelled', entry, cached: Boolean(entry), message: '已取消本次查看。' })
    },
  }
}

function requireExpectedResult(matches: boolean): void {
  if (!matches) throw new ResearchHistoryApiFailure('SCOPE_MISMATCH', 0, '返回记录与请求范围不一致，请重试。')
}

function saveEvidence(payload: ResearchHistoryEvidencePayload): void {
  // The attachment endpoint serves this same admitted projection as text/plain.
  const url = URL.createObjectURL(new Blob([payload.text ?? ''], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${payload.evidenceId}.txt`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

type ChartHost = HTMLDivElement & { __famsG1EChartsInstance?: { getOption: () => unknown } }

function HistoricalSeriesChart({ option, identity }: { option: EChartsOption; identity: string }) {
  const hostRef = useRef<ChartHost | null>(null)
  const observerRef = useRef<ResizeObserver | null>(null)
  useEffect(() => () => observerRef.current?.disconnect(), [])
  return (
    <div className="rh-chart" data-testid="research-history-chart" data-chart-context={identity} ref={hostRef} data-render-state="pending">
      <ReactECharts option={option} style={{ height: '300px', width: '100%' }} opts={{ renderer: 'canvas' }} notMerge
        onChartReady={(instance) => {
          const host = hostRef.current
          if (!host) return
          host.__famsG1EChartsInstance = instance as unknown as { getOption: () => unknown }
          host.dataset.renderState = 'ready'
          instance.on('finished', () => { if (host.isConnected) host.dataset.renderState = 'finished' })
          const resize = () => { if (!instance.isDisposed() && host.clientWidth > 0) instance.resize({ width: host.clientWidth }) }
          // Subscribe before the post-initialization render; the library already set the first option.
          observerRef.current = new ResizeObserver(resize)
          observerRef.current.observe(host)
          resize()
        }}
      />
    </div>
  )
}

function formatMetricValue(metric: ResearchHistoryMetric): string {
  if (metric.value === null || metric.value === undefined) return '—'
  if (typeof metric.value === 'string') return metric.value
  if (Number.isInteger(metric.value)) return metric.value.toLocaleString('zh-CN')
  return metric.value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
}

function metricBlockTitle(metric: ResearchHistoryMetric): string {
  return `${metric.label}（${metric.unit}）· 原字段 ${metric.sourceKey}`
}

function DocumentBlocks({ blocks }: { blocks: ResearchHistoryDocumentBlock[] }) {
  return (
    <div className="rh-document">
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          const Heading = `h${Math.min(Math.max(block.level, 2), 6)}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
          return <Heading key={index} className="rh-document-heading">{block.text}</Heading>
        }
        if (block.kind === 'paragraph') return <p key={index} className="rh-document-paragraph">{block.text}</p>
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul'
          return (
            <List key={index} className="rh-document-list">
              {block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
            </List>
          )
        }
        if (block.kind === 'quote') return <blockquote key={index} className="rh-document-quote">{block.text}</blockquote>
        if (block.kind === 'code') return <pre key={index} className="rh-document-code">{block.text}</pre>
        if (block.kind === 'rule') return <hr key={index} className="rh-document-rule" />
        return (
          <div key={index} className="rh-document-table-wrap">
            <table className="rh-document-table">
              <thead>
                <tr>{block.headers.map((header, headerIndex) => <th key={headerIndex}>{header}</th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

function MetricTable({ metrics, caption }: { metrics: ResearchHistoryMetric[]; caption: string }) {
  if (metrics.length === 0) {
    return <div className="rh-caption">该版本没有原源指标字段。</div>
  }
  return (
    <>
      <div className="rh-caption">{caption}</div>
      <table className="rh-metric-table" data-testid="research-history-metrics">
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.key}>
              <th scope="row" title={metricBlockTitle(metric)}>{metric.label}</th>
              <td className="rh-metric-value">{formatMetricValue(metric)}</td>
              <td className="rh-metric-unit">{metric.unit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function buildChartOption(series: {
  valueLabel: string
  points: { date: string; value: number; drawdown: number | null }[]
}): EChartsOption {
  const dates = series.points.map((point) => point.date)
  const values = series.points.map((point) => point.value)
  const drawdowns = series.points.map((point) => point.drawdown)
  // The accepted sources keep their own drawdown sign: the PP curve stores negative
  // drawdowns, the ETF metric stores a positive magnitude. The axis therefore always
  // contains zero and never imposes a direction the source did not use.
  const finite = drawdowns.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const drawdownMin = finite.length > 0 ? Math.min(0, ...finite) : 0
  const drawdownMax = finite.length > 0 ? Math.max(0, ...finite) : 0
  return {
    animation: false,
    grid: [
      { left: '8%', right: '4%', top: 24, height: '58%' },
      { left: '8%', right: '4%', top: '74%', height: '16%' },
    ],
    tooltip: {
      trigger: 'axis',
      confine: true,
      formatter: (params: unknown) => {
        const list = params as { axisValue: string; seriesName: string; value: number; color: string }[]
        if (!Array.isArray(list) || list.length === 0) return ''
        const head = `<div style="font-size:12px;color:${colors.textSecondary}">${list[0].axisValue}</div>`
        const body = list.map((item) => {
          const marker = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${item.color};margin-right:6px"></span>`
          const unit = item.seriesName.includes('回撤') ? '%' : ''
          return `<div>${marker}${item.seriesName}: ${Number(item.value).toLocaleString('zh-CN', { maximumFractionDigits: 4 })}${unit}</div>`
        }).join('')
        return head + body
      },
    },
    legend: {
      show: true,
      top: 0,
      right: 8,
      itemWidth: 16,
      itemHeight: 8,
      textStyle: { color: colors.textSecondary, fontSize: 12, fontFamily: fonts.family },
    },
    xAxis: [
      { type: 'category', data: dates, boundaryGap: false, axisLine: { lineStyle: { color: colors.grid } }, axisTick: { show: false }, axisLabel: { color: colors.textSecondary, fontSize: 11 } },
      { type: 'category', data: dates, gridIndex: 1, boundaryGap: false, axisLine: { lineStyle: { color: colors.grid } }, axisTick: { show: false }, axisLabel: { show: false } },
    ],
    yAxis: [
      { type: 'value', scale: true, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: colors.gridLight } }, axisLabel: { color: colors.textSecondary, fontSize: 11 } },
      { type: 'value', min: drawdownMin, max: drawdownMax === drawdownMin ? drawdownMin + 1 : drawdownMax, gridIndex: 1, axisLine: { show: false }, axisTick: { show: false }, splitLine: { lineStyle: { color: colors.gridLight } }, axisLabel: { color: colors.textSecondary, fontSize: 11, formatter: (value: number) => `${value.toFixed(1)}%` } },
    ],
    series: [
      {
        name: series.valueLabel,
        type: 'line',
        data: values,
        showSymbol: series.points.length === 1,
        symbol: 'circle',
        symbolSize: 8,
        itemStyle: { color: colors.primary },
        smooth: false,
        lineStyle: { color: colors.primary, width: 1.6 },
      },
      {
        name: '回撤（原源符号）',
        type: 'line',
        data: drawdowns,
        xAxisIndex: 1,
        yAxisIndex: 1,
        showSymbol: series.points.length === 1,
        symbol: 'circle',
        symbolSize: 8,
        itemStyle: { color: colors.rising },
        smooth: false,
        lineStyle: { color: colors.rising, width: 1 },
      },
    ],
  } as EChartsOption
}

const ResearchHistoryWorkspace: React.FC<{ initialStrategy?: ResearchHistoryStrategyKey }> = ({ initialStrategy }) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const liveIdentity = useReadOnlyIdentity()
  const identity = readOnlySessionExpired() ? '' : liveIdentity
  const rawStrategy = readStrategyParam(searchParams.toString())
  const strategyReference = workspaceStrategyReference(rawStrategy ?? initialStrategy)
  const fixedConflict = Boolean(initialStrategy && rawStrategy !== null && strategyReference.key !== initialStrategy)
  const strategyKey = fixedConflict ? null : strategyReference.key
  const strategyKnown = strategyKey !== null
  const versionParam = searchParams.get('version') || null
  const scenarioParam = searchParams.get('scenario') || null
  const startParam = searchParams.get('start') || null
  const endParam = searchParams.get('end') || null
  const ambiguous = ['version', 'scenario', 'start', 'end'].some((key) => searchParams.getAll(key).length > 1)
    || ['version', 'scenario'].some((key) => searchParams.get(key) === '')
  const detailKey = strategyKey && !ambiguous
    ? JSON.stringify(['detail', strategyKey, versionParam, scenarioParam, startParam, endParam])
    : null

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key)
      else next.set(key, value)
    }
    setSearchParams(next)
  }

  const selectStrategy = (key: ResearchHistoryStrategyKey) => {
    if (key === strategyKey) return
    if (initialStrategy && key !== initialStrategy) {
      const next = new URLSearchParams({ strategy: key })
      if (startParam && searchParams.getAll('start').length === 1) next.set('start', startParam)
      if (endParam && searchParams.getAll('end').length === 1) next.set('end', endParam)
      navigate(`/strategy-research/history?${next}`)
      return
    }
    updateParams({ strategy: key, version: null, scenario: null })
  }

  const catalogRead = useResearchRead('catalog', researchHistoryService.catalog, identity)
  const catalog = catalogRead.value
  const requestDetail = useCallback(async (signal: AbortSignal) => {
    if (!strategyKey) throw new ResearchHistoryApiFailure('UNKNOWN_STRATEGY', 0, '请从目录选择策略。')
    const result = await researchHistoryService.detail(strategyKey, {
      version: versionParam,
      scenario: scenarioParam,
      start: startParam,
      end: endParam,
    }, signal)
    const payload = result.payload
    const version = payload.versions.find((entry) => entry.versionId === payload.selectedVersionId)
    requireExpectedResult(payload.strategyKey === strategyKey && version?.strategyKey === strategyKey
      && payload.executionEligible === false && version.executionEligible === false
      && (!versionParam || payload.selectedVersionId === versionParam)
      && (!scenarioParam || payload.selectedScenarioId === scenarioParam)
      && payload.observation.requestedStart === startParam
      && payload.observation.requestedEnd === endParam)
    return result
  }, [strategyKey, versionParam, scenarioParam, startParam, endParam])
  const detailRead = useResearchRead(detailKey, requestDetail, identity)
  const detail = detailRead.value

  const selectedVersion = detail?.versions.find((version) => version.versionId === detail.selectedVersionId)
  const evidenceScope = detail ? JSON.stringify([
    identity, detailKey, detail.selectedVersionId, detail.selectedScenarioId,
    selectedVersion?.sourceDigest, selectedVersion?.dependencyDigest,
  ]) : null

  const [evidenceSelection, setEvidenceSelection] = useState<{
    scope: string
    id: string
    download: boolean
  } | null>(null)
  useLayoutEffect(() => {
    setEvidenceSelection(null)
  }, [evidenceScope])
  const selection = evidenceSelection?.scope === evidenceScope ? evidenceSelection : null
  const evidenceRef = detail?.evidence.find((item) => item.evidenceId === selection?.id)
  const evidenceId = evidenceRef?.admitted ? evidenceRef.evidenceId : null
  const evidenceDigest = evidenceRef?.sha256
  const evidenceBytes = evidenceRef?.bytes
  const evidenceKind = evidenceRef?.kind
  const evidenceKey = selection && evidenceId
    ? JSON.stringify(['evidence', selection.scope, evidenceId, evidenceDigest, evidenceBytes, evidenceKind, selection.download])
    : null
  const requestEvidence = useCallback(async (signal: AbortSignal) => {
    if (!strategyKey || !evidenceId) {
      throw new ResearchHistoryApiFailure('EVIDENCE_NOT_ADMITTED', 403, '该证据未准入本次展示清单。')
    }
    const result = await researchHistoryService.evidence(strategyKey, evidenceId, signal)
    const payload = result.payload
    requireExpectedResult(result.identity === identity && payload.strategyKey === strategyKey
      && payload.evidenceId === evidenceId && payload.kind === evidenceKind
      && payload.sha256 === evidenceDigest && payload.bytes === evidenceBytes)
    return result
  }, [strategyKey, evidenceId, evidenceKind, evidenceDigest, evidenceBytes, identity])
  const evidenceRead = useResearchRead(evidenceKey, requestEvidence, identity, selection?.download ? saveEvidence : undefined)
  const evidence = evidenceRead.value
  const openEvidence = (reference: ResearchHistoryEvidenceRef, download = false) => {
    if (!evidenceScope) return
    if (selection?.id === reference.evidenceId && selection.download === download) {
      if (reference.admitted) evidenceRead.retry()
      return
    }
    setEvidenceSelection({ scope: evidenceScope, id: reference.evidenceId, download })
  }

  const selectedScenario: ResearchHistoryScenario | null = useMemo(() => {
    if (detail?.seriesAvailability !== 'available') return null
    if (detail.strategyKey !== 'permanent_portfolio' && detail.strategyKey !== 'industry_etf_rotation_cn') return null
    return detail.scenarios.find((scenario) => scenario.scenarioId === detail.selectedScenarioId) ?? null
  }, [detail])

  const seriesPoints = useMemo(() => {
    if (!selectedScenario) return []
    return selectedScenario.storedCurve.map((point) => ({
      date: point.date,
      value: point.value,
      drawdown: point.drawdown,
    }))
  }, [selectedScenario])

  const chartOption = useMemo(() => {
    if (seriesPoints.length === 0 || !selectedScenario) return null
    return buildChartOption({
      valueLabel: selectedScenario.curveValueKey === 'equity' ? '权益（equity，原源金额单位）' : '净值（netValue）',
      points: seriesPoints,
    })
  }, [seriesPoints, selectedScenario])

  const chartIdentity = JSON.stringify([strategyKey, detail?.selectedVersionId,
    detail?.selectedScenarioId, detail?.observation.requestedStart, detail?.observation.requestedEnd,
    selectedVersion?.sourceDigest])

  // A single ended window is a legal observation window and must survive a reload.
  const dateRangeValue = useMemo<[Dayjs | null, Dayjs | null] | null>(() => {
    const start = startParam ? dayjs(startParam) : null
    const end = endParam ? dayjs(endParam) : null
    if (start && !start.isValid()) return null
    if (end && !end.isValid()) return null
    if (!start && !end) return null
    return [start, end]
  }, [startParam, endParam])

  const handleDateChange = (value: [Dayjs | null, Dayjs | null] | null) => {
    const start = value && value[0] ? value[0] : null
    const end = value && value[1] ? value[1] : null
    updateParams({
      start: start ? start.format('YYYY-MM-DD') : null,
      end: end ? end.format('YYYY-MM-DD') : null,
    })
  }

  const catalogEntries = catalog?.strategies ?? []
  const busy = detailRead.loading
  const primaryRead = detailKey ? detailRead : catalogRead

  return (
    <div className="fams-page rh-page" data-testid="research-history-workspace">
      <header className="rh-header">
        <div>
          <div className="fams-eyebrow"><ExperimentOutlined /> G1 只读研究工作台候选</div>
          <h1 className="fams-page-title rh-title">策略研究历史</h1>
          <p className="fams-body-text rh-subtitle">
            统一目录、具名版本、已接受历史曲线与证据。只读投影：打开历史不会触发研究、模拟、采集或写入。
          </p>
        </div>
        <Tooltip title={detailKey ? '重新载入当前策略详情' : '重新载入目录'}>
          <Button
            icon={<ReloadOutlined />}
            loading={primaryRead.loading}
            aria-label="重新载入"
            data-testid="research-history-reload"
            onClick={primaryRead.retry}
          >重新载入</Button>
        </Tooltip>
      </header>

      <div className="rh-layout">
        <nav className="rh-nav" aria-label="策略目录" data-testid="research-history-strategy-list">
          <div className="rh-section-heading">
            <span>五策略目录</span>
            <span className="rh-caption">{catalogEntries.length || 0} 项</span>
          </div>
          {catalogRead.loading ? (
            <div className="rh-loading" data-testid="research-history-loading"><Spin size="small" /> 正在载入目录…</div>
          ) : null}
          {catalogRead.loading ? <Button size="small" onClick={catalogRead.cancel}>取消目录读取</Button> : null}
          {catalogRead.error ? (
            <Alert
              type={catalogRead.cancelled ? 'info' : 'error'}
              showIcon
              message={catalogRead.cancelled ? '目录读取已取消' : '目录加载失败'}
              description={catalogRead.error}
              action={<Button size="small" onClick={catalogRead.retry}>重试目录</Button>}
              data-testid="research-history-error"
            />
          ) : null}
          {(catalogRead.cached || catalogRead.stale) && catalogRead.asOf !== null ? (
            <div className="rh-caption">目录缓存 · {new Date(catalogRead.asOf).toLocaleString('zh-CN')}</div>
          ) : null}
          {detailKey && !catalogRead.loading && !catalogRead.error ? (
            <Button size="small" onClick={catalogRead.retry}>刷新目录</Button>
          ) : null}
          {catalogEntries.map((entry) => {
            const active = entry.strategyKey === strategyKey
            return (
              <button
                type="button"
                key={entry.strategyKey}
                className={`rh-nav-item${active ? ' rh-nav-item-active' : ''}`}
                data-testid="research-history-strategy-item"
                data-strategy-key={entry.strategyKey}
                data-availability={entry.availabilityStatus}
                aria-current={active ? 'page' : undefined}
                onClick={() => selectStrategy(entry.strategyKey)}
              >
                <span className="rh-nav-item-title">{strategyLabel(entry.strategyKey)}</span>
                <span className="rh-nav-item-meta">
                  <Tag color={STATUS_COLOR[entry.researchStatus] ?? 'default'}>{STATUS_LABEL[entry.researchStatus] ?? entry.researchStatus}</Tag>
                  <span className="rh-caption">{ACCOUNT_LABEL[entry.accountWorkbench] ?? entry.accountWorkbench}</span>
                </span>
                {entry.availabilityStatus !== 'available' ? (
                  <span className="rh-caption rh-nav-item-note">{AVAILABILITY_LABEL[entry.availabilityStatus] ?? entry.availabilityStatus}</span>
                ) : entry.seriesAvailability === 'not_available' ? (
                  <span className="rh-caption rh-nav-item-note">无准入逐点数据</span>
                ) : null}
              </button>
            )
          })}
          {catalog && catalog.inputs.manifestCrossCheck !== 'matched' ? (
            <div className="rh-caption rh-manifest-note" data-testid="research-history-manifest-note">
              输入清单核对：{catalog.inputs.manifestCrossCheck} · {catalog.inputs.manifestNote}
            </div>
          ) : null}
        </nav>

        <main className="rh-detail" data-testid="research-history-detail">
          {strategyReference.raw !== null && !strategyKnown ? (
            <Alert
              type="error"
              showIcon
              message={fixedConflict && strategyReference.known ? '策略与地址冲突' : '未知策略'}
              description={fixedConflict
                ? `该地址固定为 ${strategyLabel(initialStrategy)}。请求的策略为 ${rawStrategy || '空值'}。`
                : `strategy=${strategyReference.raw} 未在五策略目录中登记。`}
              data-testid="research-history-unknown-strategy"
            />
          ) : null}

          {!strategyKnown && strategyReference.raw === null ? (
            <div data-testid="research-history-directory-hint">
              <Empty
                description={(
                  <span>
                    先从左侧的五策略目录选择一个策略，再查看它的版本、场景、曲线与证据。
                    首次进入不会默认打开任何策略。
                  </span>
                )}
              />
            </div>
          ) : null}

          {ambiguous && strategyKnown ? (
            <Alert type="error" showIcon message="历史范围参数无效" description="请提供单一版本、场景和日期区间。"
              action={<Button size="small" onClick={() => updateParams({ version: null, scenario: null, start: null, end: null })}>清除范围</Button>} />
          ) : null}

          {detailRead.loading ? (
            <div className="rh-loading" role="status" aria-live="polite" data-testid="research-history-loading"><Spin size="small" /> {detail ? '正在重新载入，暂显示上次已验证的只读结果…' : '正在载入历史详情…'} <Button size="small" onClick={detailRead.cancel}>取消查看</Button></div>
          ) : null}

          {detailRead.error ? (
            <Alert
              type={detailRead.cancelled ? 'info' : 'error'}
              showIcon
              message={detailRead.cancelled ? '历史详情读取已取消' : '历史详情加载失败'}
              description={detailRead.error}
              action={(
                <>
                  <Button size="small" aria-label="重试" onClick={detailRead.retry} icon={<ReloadOutlined aria-hidden="true" />}>重试</Button>
                  {versionParam || scenarioParam || startParam || endParam ? (
                    <Button size="small" onClick={() => updateParams({ version: null, scenario: null, start: null, end: null })}>清除范围</Button>
                  ) : null}
                </>
              )}
              data-testid="research-history-error"
            />
          ) : null}

          {detail && detailRead.stale ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="历史详情缓存已过期"
              description={`读取时间 ${detailRead.asOf ? new Date(detailRead.asOf).toLocaleString('zh-CN') : '未知'}。点击“重新载入”可刷新这一记录。`}
              data-testid="research-history-stale"
            />
          ) : null}

          {detail && !detailRead.stale && detailRead.asOf ? (
            <div className="rh-caption" style={{ marginBottom: 8 }} data-testid="research-history-asof">
              {detailRead.cached ? '缓存读取时间' : '读取时间'} {new Date(detailRead.asOf).toLocaleString('zh-CN')}
            </div>
          ) : null}

          {detail ? (
            <>
              <section className="rh-section" data-testid="research-history-version">
                <div className="rh-section-heading">
                  <span>{strategyLabel(detail.strategyKey)}</span>
                  <span className="rh-heading-tags">
                    <Tag color={STATUS_COLOR[detail.researchStatus] ?? 'default'}>{STATUS_LABEL[detail.researchStatus] ?? detail.researchStatus}</Tag>
                    <Tag color={detail.availabilityStatus === 'available' ? 'green' : 'orange'}>
                      {AVAILABILITY_LABEL[detail.availabilityStatus] ?? detail.availabilityStatus}
                    </Tag>
                    <Tag>不可执行</Tag>
                  </span>
                </div>
                <dl className="rh-summary">
                  <div><dt>历史方案</dt><dd>{selectedVersion?.displayName}</dd></div>
                  <div><dt>版本</dt><dd className="rh-mono">{selectedVersion?.versionId}</dd></div>
                  <div><dt>时点</dt><dd>{selectedVersion?.asOf ?? '源未声明时点'}</dd></div>
                  <div><dt>源区间</dt><dd>{selectedVersion?.sourcePeriod ? `${selectedVersion.sourcePeriod.start} → ${selectedVersion.sourcePeriod.end}` : '该版本无逐点区间'}</dd></div>
                  <div><dt>接受状态</dt><dd>{selectedVersion?.acceptanceState ?? '源未声明接受状态'}</dd></div>
                </dl>
                <Collapse
                  className="rh-collapse"
                  ghost
                  items={[
                    {
                      key: 'provenance',
                      label: '版本血缘与原码标识（未核 runId、执行资格恒为 false）',
                      children: (
                        <dl className="rh-facts">
                          <div><dt>账户归属</dt><dd>{ACCOUNT_LABEL[detail.accountWorkbench] ?? detail.accountWorkbench}<span className="rh-caption"> · {detail.accountAttribution}</span></dd></div>
                          <div><dt>证据角色</dt><dd>{selectedVersion?.evidenceRole}</dd></div>
                          <div><dt>runId</dt><dd className="rh-mono">{selectedVersion?.runId ?? 'null（原接受研究身份未核实）'}</dd></div>
                          <div><dt>执行资格</dt><dd className="rh-mono">{String(detail.executionEligible)}</dd></div>
                          <div><dt>源摘要</dt><dd className="rh-mono">{selectedVersion?.sourceDigest}</dd></div>
                          <div><dt>准入依赖摘要</dt><dd className="rh-mono">{selectedVersion?.dependencyDigest}</dd></div>
                          <div><dt>原接受manifest</dt><dd className="rh-mono">{String((selectedVersion?.provenance as Record<string, unknown>)?.originalAcceptedManifestSha256 ?? 'null')}</dd></div>
                          <div><dt>原接受收据</dt><dd className="rh-mono">{String((selectedVersion?.provenance as Record<string, unknown>)?.originalAcceptanceReceipt ?? 'null')}</dd></div>
                        </dl>
                      ),
                    },
                  ]}
                />
                {detail.limitations.length > 0 ? (
                  <div className="rh-limits">
                    <span className="rh-section-subtitle">限制</span>
                    <ul>{detail.limitations.map((item) => <li key={item}>{item}</li>)}</ul>
                  </div>
                ) : null}
              </section>

              <section className="rh-section">
                <div className="rh-section-heading">
                  <span>历史场景与观察区间</span>
                  <span className="rh-caption">{OBSERVATION_LABEL[detail.observation.status] ?? detail.observation.status}</span>
                </div>
                <div className="rh-controls">
                  <div className="rh-control rh-control-wide">
                    <span className="rh-control-label" id="rh-scenario-label">场景</span>
                    <Radio.Group
                      className="rh-scenario-group"
                      size="small"
                      optionType="button"
                      buttonStyle="solid"
                      aria-labelledby="rh-scenario-label"
                      data-testid="research-history-scenario-group"
                      value={selectedScenario?.scenarioId ?? ''}
                      disabled={detail.scenarios.length === 0 || busy}
                      onChange={(event) => updateParams({ scenario: String(event.target.value) || null })}
                    >
                      {detail.scenarios.map((scenario) => (
                        <Radio
                          key={scenario.scenarioId}
                          value={scenario.scenarioId}
                          data-testid="research-history-scenario-option"
                          data-scenario-id={scenario.scenarioId}
                        >
                          {scenario.scenarioLabel}（{scenario.curvePointCount} 点）
                        </Radio>
                      ))}
                    </Radio.Group>
                  </div>
                  <label className="rh-control">
                    <span className="rh-control-label"><CalendarOutlined /> 观察区间</span>
                    <span className="rh-date-range" data-testid="research-history-date-range"><DatePicker.RangePicker
                      popupClassName="rh-date-popup"
                      value={dateRangeValue}
                      allowEmpty={[true, true]}
                      disabled={busy}
                      onChange={(value) => handleDateChange(value as [Dayjs | null, Dayjs | null] | null)}
                      placeholder={['开始日期', '结束日期']}
                    /></span>
                  </label>
                  <Tooltip title="清除观察区间，回到完整源区间">
                    <Button
                      icon={<UndoOutlined />}
                      aria-label="清除观察区间"
                      data-testid="research-history-reset-window"
                      disabled={!startParam && !endParam}
                      onClick={() => updateParams({ start: null, end: null })}
                    >清除区间</Button>
                  </Tooltip>
                </div>
                <div className="rh-caption" data-testid="research-history-observation">
                  {detail.observation.notice}
                  {detail.observation.pointCount > 0
                    ? ` 当前显示 ${detail.observation.pointCount} 点（${detail.observation.firstDate} → ${detail.observation.lastDate}）。`
                    : ' 当前无可显示数据点。'}
                </div>
              </section>

              <section className="rh-section">
                <div className="rh-section-heading">
                  <span>原曲线</span>
                  <span className="rh-caption">
                    {selectedScenario ? `${selectedScenario.scenarioLabel} · ${selectedScenario.curvePointCountInWindow}/${selectedScenario.curvePointCount} 点` : '无准入逐点序列'}
                  </span>
                </div>
                {chartOption ? (
                  <HistoricalSeriesChart key={chartIdentity} option={chartOption} identity={chartIdentity} />
                ) : (
                  <div data-testid="research-history-empty">
                    <Empty
                      className="rh-empty"
                      description={
                        detail.seriesAvailability === 'not_available'
                          ? `${detail.availabilityReason ?? '该策略没有准入的逐点数据。'} 不补零、不插值、不合成曲线。`
                          : detail.observation.status === 'not_applicable'
                            ? '该版本没有准入的逐点序列，日期区间不适用。'
                            : '所选区间内没有源数据点。'
                      }
                    />
                  </div>
                )}
              </section>

              <section className="rh-section">
                <Collapse
                  className="rh-collapse"
                  items={[
                    {
                      key: 'metrics',
                      label: `原源指标（${selectedScenario ? selectedScenario.metrics.length : 0} 项，单位沿用原字段定义）`,
                      children: selectedScenario ? (
                        <>
                          <MetricTable metrics={selectedScenario.metrics} caption={`场景「${selectedScenario.scenarioLabel}」· 源状态 ${selectedScenario.sourceStatus}`} />
                          {selectedScenario.validationMetrics.length > 0 ? (
                            <MetricTable metrics={selectedScenario.validationMetrics} caption="原源验证指标" />
                          ) : null}
                          {selectedScenario.warnings.length > 0 ? (
                            <div className="rh-limits">
                              <span className="rh-section-subtitle">源警告</span>
                              <ul>{selectedScenario.warnings.map((item) => <li key={item}>{item}</li>)}</ul>
                            </div>
                          ) : null}
                          {selectedScenario.blockedReasons.length > 0 ? (
                            <div className="rh-limits">
                              <span className="rh-section-subtitle">源阻断原因</span>
                              <ul>{selectedScenario.blockedReasons.map((item) => <li key={item}>{item}</li>)}</ul>
                            </div>
                          ) : null}
                        </>
                      ) : <div className="rh-caption">该策略没有准入的场景指标。</div>,
                    },
                    {
                      key: 'blockers',
                      label: `阻断码（${detail.blockers.length} 项）`,
                      children: (
                        <ul className="rh-blocker-list">
                          {detail.blockers.map((item) => <li key={item} className="rh-mono">{item}</li>)}
                        </ul>
                      ),
                    },
                  ]}
                />
              </section>

              <section className="rh-section">
                <div className="rh-section-heading">
                  <span><FileTextOutlined /> 证据</span>
                  <span className="rh-caption">{detail.evidence.length} 项</span>
                </div>
                <ul className="rh-evidence-list" data-testid="research-history-evidence-list">
                  {detail.evidence.map((item) => (
                    <li
                      key={item.evidenceId}
                      className={`rh-evidence-item${item.admitted ? '' : ' rh-evidence-closed'}${selection?.id === item.evidenceId ? ' rh-evidence-item-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="rh-evidence-button"
                        data-testid="research-history-evidence-open"
                        data-evidence-id={item.evidenceId}
                        data-admitted={String(item.admitted)}
                        onClick={() => openEvidence(item)}
                      >
                        <span className="rh-evidence-title">{item.title}</span>
                        <span className="rh-caption">
                          {item.kind} · {item.sourceName} · {item.admitted ? `${item.bytes ?? '?'} bytes / ${(item.sha256 ?? '').slice(0, 12)}…` : '未准入'}
                        </span>
                      </button>
                      {item.admitted ? (
                        <Tooltip title="以 text/plain 附件下载（不执行原脚本）">
                          <a
                            className="rh-evidence-download"
                            href={researchHistoryService.evidenceDownloadUrl(detail.strategyKey, item.evidenceId)}
                            download
                            onClick={(event) => {
                              event.preventDefault()
                              openEvidence(item, true)
                            }}
                            aria-label={`下载 ${item.title}`}
                          >
                            <DownloadOutlined />
                          </a>
                        </Tooltip>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {selection && evidenceRef && !evidenceRef.admitted ? (
                  <Alert type="warning" showIcon message="证据未准入" description={evidenceRef.admissionNote}
                    data-testid="research-history-evidence-error" />
                ) : null}
                {evidenceRead.error ? (
                  <Alert
                    type={evidenceRead.cancelled ? 'info' : 'warning'}
                    showIcon
                    message={evidenceRead.cancelled ? '证据读取已取消' : '证据不可读'}
                    description={evidenceRead.error}
                    action={<Button size="small" onClick={evidenceRead.retry}>重试证据</Button>}
                    data-testid="research-history-evidence-error"
                  />
                ) : null}
                {evidenceRead.loading ? (
                  <div className="rh-loading" role="status"><Spin size="small" /> 正在载入证据… <Button size="small" onClick={evidenceRead.cancel}>取消查看证据</Button></div>
                ) : null}
                {selection?.download && evidenceRead.ready ? <div role="status">证据已交给浏览器下载。</div> : null}
                {(evidenceRead.cached || evidenceRead.stale) && evidenceRead.asOf !== null ? (
                  <div className="rh-caption">证据缓存 · {new Date(evidenceRead.asOf).toLocaleString('zh-CN')}</div>
                ) : null}
                {evidence ? (
                  <div className="rh-evidence-viewer" data-testid="research-history-evidence-viewer">
                    <div className="rh-evidence-viewer-head">
                      <span className="rh-evidence-viewer-title">{evidence.title}</span>
                      <span className="rh-caption rh-mono">{evidence.sha256.slice(0, 16)}… · {evidence.bytes} bytes</span>
                    </div>
                    {evidence.sanitizationNote ? <div className="rh-caption">{evidence.sanitizationNote}</div> : null}
                    {evidence.document ? (
                      <DocumentBlocks blocks={evidence.document.blocks} />
                    ) : (
                      <pre className="rh-evidence-text">{evidence.text}</pre>
                    )}
                  </div>
                ) : null}
              </section>
            </>
          ) : null}
        </main>
      </div>
    </div>
  )
}

export default ResearchHistoryWorkspace
