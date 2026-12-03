/**
 * LEADER-RESULTS-UI-20261115 — the accepted curve and the date that drives the whole page.
 *
 * The curve shows only values that the sealed read model already prepared:
 * `navFen`, `availableCashFen`, `reservedCashFen`, `heldValueFen`, `coreValueFen`,
 * `tacticalValueFen` and the prepared `drawdownPct`. The browser never recomputes a return, a
 * drawdown, an underwater span or a peak: a value that the packet does not contain is written
 * as "无证据" instead of being derived.
 *
 * The date is the only selection that this component owns, and it is reachable with the
 * keyboard. It comes from `arm.dates`, which exists independently of the curve: an arm whose
 * accepted signals have no NAV curve still offers every accepted date, and the chart area
 * states that the curve is not applicable instead of inventing one.
 *
 * Units: the fen series are plotted in yuan, converted with exact integer arithmetic, and the
 * axis, the tooltip and the day summary all show the same yuan text.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

import type { ResultsArmOverview, ResultsCurvePoint } from '../../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'
import { fenToCnyNumber, formatExactValue } from '../../services/researchResultsService'

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

/** The four curve views of the sealed read model. */
type CurveView = 'nav' | 'cash' | 'position' | 'drawdown'

/** One selectable curve view. */
const CURVE_VIEWS: { key: CurveView; label: string; unit: string }[] = [
  { key: 'nav', label: '净值', unit: '元' },
  { key: 'cash', label: '资金', unit: '元' },
  { key: 'position', label: '仓位', unit: '元' },
  { key: 'drawdown', label: '回撤', unit: '%' },
]

/** The properties of this component. */
export interface ResearchCurvesProps {
  arm: ResultsArmOverview | null
  selectedDate: string | null
  onSelectDate: (date: string) => void
  onOpenEvidence: (evidenceId: string) => void
}

/** One chart series of the sealed read model. */
interface SeriesSpec {
  name: string
  field: keyof ResultsCurvePoint
  color: string
}

/** The series of every curve view. */
const VIEW_SERIES: Record<CurveView, SeriesSpec[]> = {
  nav: [{ name: '净值', field: 'navFen', color: '#1d4ed8' }],
  cash: [
    { name: '可用现金', field: 'availableCashFen', color: '#0369a1' },
    { name: '预约占用现金', field: 'reservedCashFen', color: '#a16207' },
  ],
  position: [
    { name: '持仓市值', field: 'heldValueFen', color: '#1d4ed8' },
    { name: '核心仓市值', field: 'coreValueFen', color: '#047857' },
    { name: '战术仓市值', field: 'tacticalValueFen', color: '#7c3aed' },
  ],
  drawdown: [{ name: '回撤', field: 'drawdownPct', color: '#b91c1c' }],
}

/** The curve panel. */
export function ResearchCurves({ arm, selectedDate, onSelectDate, onOpenEvidence }: ResearchCurvesProps): JSX.Element {
  const [view, setView] = useState<CurveView>('nav')
  const chartHost = useRef<HTMLDivElement | null>(null)
  const chart = useRef<echarts.ECharts | null>(null)

  const curve = useMemo(() => arm?.curve ?? [], [arm])
  const dates = useMemo(() => arm?.dates ?? [], [arm])

  const selectedPoint = useMemo(
    () => curve.find((point) => point.date === selectedDate) ?? null,
    [curve, selectedDate],
  )

  const selectedIndex = useMemo(
    () => (selectedDate === null ? -1 : dates.indexOf(selectedDate)),
    [dates, selectedDate],
  )

  // The chart instance is created once the curve is on screen and disposed when it leaves.
  const hasChart = curve.length > 0
  useEffect(() => {
    if (chartHost.current === null) return
    const instance = echarts.init(chartHost.current, undefined, { renderer: 'canvas' })
    chart.current = instance
    const onClick = (params: { componentType?: string; name?: unknown }): void => {
      if (params.componentType !== 'series') return
      const date = String(params.name ?? '')
      if (date.length > 0) onSelectDate(date)
    }
    instance.on('click', onClick)
    const onResize = (): void => instance.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      instance.off('click', onClick)
      instance.dispose()
      chart.current = null
    }
  }, [onSelectDate, hasChart])

  const option = useMemo(() => {
    const specs = VIEW_SERIES[view]
    const unit = CURVE_VIEWS.find((entry) => entry.key === view)?.unit ?? ''
    const series = specs.map((spec) => ({
      name: spec.name,
      type: 'line' as const,
      showSymbol: false,
      connectNulls: false,
      sampling: 'lttb' as const,
      lineStyle: { width: 1.6, color: spec.color },
      itemStyle: { color: spec.color },
      data: curve.map((point) => {
        const raw = point[spec.field]
        if (typeof raw !== 'number') return [point.date, null]
        // The fen series are plotted in yuan with an exact integer conversion.
        const plotted = unit === '元' ? fenToCnyNumber(raw) : raw
        return [point.date, plotted]
      }),
    }))
    return {
      animation: false,
      grid: { left: 72, right: 24, top: 32, bottom: 56 },
      legend: { show: specs.length > 1, top: 0, textStyle: { fontSize: 12, color: '#334155' } },
      tooltip: {
        trigger: 'axis',
        confine: true,
        formatter: (params: unknown): string => {
          if (!Array.isArray(params) || params.length === 0) return ''
          const first = params[0] as { axisValue?: string }
          const date = String(first.axisValue ?? '')
          const point = curve.find((entry) => entry.date === date)
          if (point === undefined) return date
          const lines = [`<div style="font-weight:600">${date}</div>`]
          for (const spec of specs) {
            const raw = point[spec.field]
            const display = formatExactValue(typeof raw === 'number' ? raw : null, unit === '元' ? 'FEN' : 'PERCENT')
            lines.push(`${spec.name}：${display.text}`)
          }
          return lines.join('<br/>')
        },
      },
      xAxis: {
        type: 'category',
        data: dates.length > 0 ? dates : curve.map((point) => point.date),
        boundaryGap: false,
        axisLabel: { fontSize: 11, color: '#64748b', hideOverlap: true },
        axisLine: { lineStyle: { color: '#dbe3ef' } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        name: unit,
        nameTextStyle: { fontSize: 11, color: '#64748b' },
        axisLabel: { fontSize: 11, color: '#64748b' },
        splitLine: { lineStyle: { color: '#eef3f8' } },
      },
      series,
    }
  }, [curve, dates, view])

  useEffect(() => {
    if (chart.current === null) return
    chart.current.setOption(option, true)
  }, [option])

  const moveDate = (delta: number): void => {
    if (selectedIndex < 0 || dates.length === 0) return
    const next = selectedIndex + delta
    if (next < 0 || next >= dates.length) return
    onSelectDate(dates[next]!)
  }

  const currentUnit = CURVE_VIEWS.find((entry) => entry.key === view)?.unit ?? ''
  const firstSpec = VIEW_SERIES[view][0]
  const firstPoint = curve.length > 0 ? curve[0]! : null
  const firstRaw = firstPoint === null ? null : (firstPoint[firstSpec.field] as number | null | undefined)
  const firstLabel =
    firstRaw === null || firstRaw === undefined
      ? ''
      : formatExactValue(firstRaw, currentUnit === '元' ? 'FEN' : 'PERCENT').text

  if (arm === null) {
    return (
      <section className="rr-panel">
        <div className="rr-panel-head">
          <h2 className="rr-panel-title">曲线与日期</h2>
        </div>
        <div className="rr-empty">尚未选定策略臂，无法读取曲线与日期。</div>
      </section>
    )
  }

  return (
    <section className="rr-panel" data-testid="rr-curves-panel">
      <div className="rr-panel-head">
        <h2 className="rr-panel-title">曲线与日期</h2>
        <span className="rr-panel-note">
          曲线取自已封存的读模型；日期筛选只裁切显示，不重设资本、峰值或水下期限。
        </span>
      </div>

      <div className="rr-section">
        <div className="rr-datebar" role="group" aria-label="交易日选择">
          <label className="rr-field" style={{ flex: '1 1 220px' }}>
            <span className="rr-field-label">交易日（来自该臂的已接受日期，可键盘选择）</span>
            <select
              className="rr-action"
              data-testid="rr-date-select"
              style={{ width: '100%' }}
              value={selectedDate ?? ''}
              disabled={dates.length === 0}
              onChange={(event) => onSelectDate(event.target.value)}
            >
              {dates.length === 0 ? <option value="">该臂没有已接受日期</option> : null}
              {dates.map((date) => (
                <option key={date} value={date}>
                  {date}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="rr-action"
            data-testid="rr-date-prev"
            disabled={selectedIndex <= 0}
            onClick={() => moveDate(-1)}
          >
            前一交易日
          </button>
          <button
            type="button"
            className="rr-action"
            data-testid="rr-date-next"
            disabled={selectedIndex < 0 || selectedIndex >= dates.length - 1}
            onClick={() => moveDate(1)}
          >
            后一交易日
          </button>
          <span className="rr-datebar-current" data-testid="rr-selected-date">
            当前日期：{selectedDate ?? '无'}
          </span>
          <span className="rr-panel-note" data-testid="rr-date-count">
            该臂已接受日期 {dates.length} 个
          </span>
        </div>
      </div>

      {curve.length === 0 ? (
        <div className="rr-section">
          <div className="rr-empty" data-testid="rr-curve-empty">
            不适用：该策略臂没有净值曲线（{arm.summary.find((metric) => metric.key === 'initial_nav_fen')?.note ?? '该分栏不产生经济结果'}）。
            页面不合成曲线，也不伪造净值；该臂的信号与排名仍按上面的日期逐日读取。
          </div>
        </div>
      ) : (
        <div className="rr-section">
          <div className="rr-datebar" role="group" aria-label="曲线口径">
            {CURVE_VIEWS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                className="rr-action"
                data-testid={`rr-curve-view-${entry.key}`}
                aria-pressed={view === entry.key}
                style={
                  view === entry.key
                    ? { borderColor: '#1d4ed8', color: '#1d4ed8', background: '#eff6ff' }
                    : undefined
                }
                onClick={() => setView(entry.key)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <div className="rr-layout" style={{ marginTop: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div
                className="rr-chart"
                ref={chartHost}
                data-testid="rr-chart"
                data-chart-unit={currentUnit}
                data-chart-point-count={curve.length}
                data-chart-first-label={firstLabel}
                data-chart-first-raw={firstRaw === null || firstRaw === undefined ? '' : String(firstRaw)}
                role="img"
                aria-label="已封存的结果曲线"
              />
              <p className="rr-chart-note">
                本包未提供收益率曲线；页面不按初始资本自行计算收益百分比。图中数值全部来自读模型的已准备字段，
                分值按整数商与余数换算为元后作图，轴、提示与右侧摘要显示同一个金额。
              </p>
            </div>

            <div style={{ minWidth: 0 }}>
              <div className="rr-panel" style={{ marginBottom: 12 }}>
                <div className="rr-panel-head">
                  <h3 className="rr-panel-title-sm">所选日期摘要</h3>
                </div>
                <div className="rr-kv" data-testid="rr-day-summary">
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">净值</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.navFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">可用现金</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.availableCashFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">预约占用</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.reservedCashFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">待入账现金</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.pendingCashFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">应收</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.receivablesFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">持仓市值</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.heldValueFen, 'FEN').text}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">回撤</span>
                    {selectedPoint === null ? '无证据' : formatExactValue(selectedPoint.drawdownPct, 'PERCENT').text}
                  </span>
                </div>
                {selectedPoint === null ? (
                  <p className="rr-chart-note" data-testid="rr-day-summary-na">
                    该日期没有可展示的曲线点位（该臂没有净值曲线），因此不显示任何金额。
                  </p>
                ) : (
                  <div className="rr-kv" data-testid="rr-day-refs">
                    <span className="rr-kv-item">
                      <span className="rr-kv-key">该点证据</span>
                      {selectedPoint.sourceRefs.map((ref) => (
                        <button
                          key={ref}
                          type="button"
                          className="rr-link rr-mono"
                          data-testid={`rr-ref-${ref}`}
                          onClick={() => onOpenEvidence(ref)}
                        >
                          {ref}
                        </button>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">水下 episode（原样展示）</h3>
          <span className="rr-panel-note">未修复的 episode 只给出已观察到的下界，不宣称已经修复。</span>
        </div>
        {arm.episodes.length === 0 ? (
          <div className="rr-empty" data-testid="rr-episodes-empty">
            该策略臂没有水下 episode 记录。
          </div>
        ) : (
          <div className="rr-table-wrap">
            <div className="rr-table-caption">水下 episode（{arm.episodes.length} 条，均来自封存读模型）</div>
            <table className="ant-table" data-testid="rr-episodes-table">
              <thead>
                <tr>
                  <th>峰值日</th>
                  <th>首次水下</th>
                  <th>谷底</th>
                  <th>修复日</th>
                  <th>深度(%)</th>
                  <th>水下交易日</th>
                  <th>修复滞后</th>
                  <th>右删失</th>
                </tr>
              </thead>
              <tbody>
                {arm.episodes.map((episode, index) => (
                  <tr key={`${episode.firstUnderwaterDate}-${index}`}>
                    <td className="rr-nowrap">{episode.peakDate ?? '无证据'}</td>
                    <td className="rr-nowrap">{episode.firstUnderwaterDate}</td>
                    <td className="rr-nowrap">{episode.troughDate}</td>
                    <td className="rr-nowrap">{episode.recoveryDate ?? '尚未修复'}</td>
                    <td>
                      {episode.depthPct === null ? (
                        <span className="rr-unknown">无证据</span>
                      ) : (
                        formatExactValue(episode.depthPct, 'PERCENT').text
                      )}
                    </td>
                    <td>{episode.underwaterSessions}</td>
                    <td>{episode.recoveryLagSessions ?? '无证据'}</td>
                    <td>{episode.rightCensored ? '是（尚未修复）' : '否'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
