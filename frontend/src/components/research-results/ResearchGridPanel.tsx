/**
 * LEADER-RESULTS-UI-20261115 — the grid layers, the audit rows, the chain family and the
 * reason breakdown.
 *
 * The panel shows only what the sealed read model contains:
 *
 *   - the grid layer occupancy of the selected day (`grid`, paged, with its real denominator);
 *   - the price × level matrix of that day, built from the same rows, without any new number;
 *   - the audit rows of the selected kind, verbatim, with their own state and reason fields,
 *     filtered to the context that the panel states, or explicitly over the whole window;
 *   - the complete chain family of one selected chain: the parent, every child, every
 *     conditional rebuy and every grandchild, found by reading the complete accepted chain
 *     collection and matching the original relation fields;
 *   - the complete reason distribution of one row kind, obtained by paging through every row,
 *     including the explicit bucket of the rows whose reason the source did not give;
 *   - the cash timeline of the accepted curve, with the reservation and the available cash in
 *     separate columns.
 *
 * The panel never sums gross results, never derives a fee from a gross value, never guesses a
 * relation between two chains and never merges the rows of two different scopes. Every
 * transition clears the previous scope immediately and invalidates the request that is in
 * flight.
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  ResultsArmOverview,
  ResultsAuditRow,
  ResultsGridResponse,
  ResultsIdentity,
  ResultsRowKind,
  ResultsRowsResponse,
} from '../../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'
import {
  describeError,
  fetchGrid,
  fetchRows,
  formatExactValue,
  isAbortedError,
  RESULTS_ROW_KINDS,
  type ResultsRequestFilters,
  type ResultsScopeRequest,
} from '../../services/researchResultsService'

/** The properties of this component. */
export interface ResearchGridPanelProps {
  identity: ResultsIdentity | null
  scope: ResultsScopeRequest | null
  arm: ResultsArmOverview | null
  selectedDate: string | null
  selectedSymbol: string | null
  onSelectSymbol: (symbol: string | null) => void
  selectedChainId: string | null
  onSelectChain: (chainId: string | null) => void
  onOpenEvidence: (evidenceId: string) => void
}

/** The Chinese reading of one row kind. */
const KIND_LABELS: Record<ResultsRowKind, string> = {
  orders: '订单',
  attempts: '撮合尝试',
  fills: '成交',
  chains: '网格链',
  reservations: '现金预约',
  actions: '公司行动',
  events: '账务事件',
}

/** The page size of every collection of this panel. It is the maximum the API accepts. */
const PAGE_SIZE = 200

/** The explicit scope of the audit rows. */
type RowsScopeMode = 'context' | 'all'

/** The state distribution of one complete row collection. */
interface ReasonDistribution {
  kind: ResultsRowKind
  total: number
  withReason: number
  withoutReason: number
  states: { state: string; count: number }[]
  reasons: { reason: string; count: number }[]
}

/** The complete family of one chain, found in the accepted chain collection. */
interface ChainFamily {
  total: number
  self: ResultsAuditRow | null
  parent: ResultsAuditRow | null
  children: ResultsAuditRow[]
  rebuys: ResultsAuditRow[]
  grandchildren: ResultsAuditRow[]
  /** Every conditional rebuy chain of the arm, with the parent it belongs to. */
  armRebuys: ResultsAuditRow[]
}

/** The grid, the order chain and the reason breakdown. */
export function ResearchGridPanel({
  identity,
  scope,
  arm,
  selectedDate,
  selectedSymbol,
  onSelectSymbol,
  selectedChainId,
  onSelectChain,
  onOpenEvidence,
}: ResearchGridPanelProps): JSX.Element {
  const [grid, setGrid] = useState<ResultsGridResponse | null>(null)
  const [gridOffset, setGridOffset] = useState(0)
  const [gridError, setGridError] = useState<string | null>(null)
  const [gridLoading, setGridLoading] = useState(false)

  const [rowKind, setRowKind] = useState<ResultsRowKind>('orders')
  const [rowsScopeMode, setRowsScopeMode] = useState<RowsScopeMode>('context')
  const [rows, setRows] = useState<ResultsRowsResponse | null>(null)
  const [rowsOffset, setRowsOffset] = useState(0)
  const [rowsError, setRowsError] = useState<string | null>(null)
  const [rowsLoading, setRowsLoading] = useState(false)

  const [family, setFamily] = useState<ChainFamily | null>(null)
  const [familyError, setFamilyError] = useState<string | null>(null)
  const [familyLoading, setFamilyLoading] = useState(false)

  const [distribution, setDistribution] = useState<ReasonDistribution | null>(null)
  const [distributionLoading, setDistributionLoading] = useState(false)
  const [distributionError, setDistributionError] = useState<string | null>(null)
  const [distributionCached, setDistributionCached] = useState(false)

  const gridGeneration = useRef(0)
  const rowsGeneration = useRef(0)
  const familyGeneration = useRef(0)
  const distributionGeneration = useRef(0)
  const chainCache = useRef(new Map<string, ResultsAuditRow[]>())
  const distributionCache = useRef(new Map<string, ReasonDistribution>())

  const scopeKey = scope === null ? '' : `${scope.profileId}/${scope.caseId}/${scope.armId}`
  const packetKey = identity?.packetManifestSha256 ?? 'no-packet'

  // The grid filters of the current selection.
  const gridFilters = useMemo<ResultsRequestFilters>(
    () => ({ date: selectedDate, symbol: selectedSymbol, chainId: selectedChainId }),
    [selectedDate, selectedSymbol, selectedChainId],
  )

  // The audit filters of the current selection. The chains are global terminal records whose
  // date is empty, so a date filter would empty them; the panel states that instead of
  // pretending that the chain set is scoped by day.
  const rowsFilters = useMemo<ResultsRequestFilters>(() => {
    if (rowsScopeMode === 'all') return selectedChainId === null ? {} : { chainId: selectedChainId }
    if (rowKind === 'chains') {
      return {
        symbol: selectedSymbol,
        chainId: selectedChainId,
      }
    }
    return {
      date: selectedDate,
      symbol: selectedSymbol,
      chainId: selectedChainId,
    }
  }, [rowsScopeMode, rowKind, selectedDate, selectedSymbol, selectedChainId])

  const filterKey = `${scopeKey}|${rowsScopeMode}|${rowKind}|${selectedDate ?? ''}|${selectedSymbol ?? ''}|${selectedChainId ?? ''}`

  // ---- the grid layers of the selected day.
  useEffect(() => {
    const generation = ++gridGeneration.current
    setGrid(null)
    setGridError(null)
    if (scope === null) {
      setGridLoading(false)
      return () => {
        gridGeneration.current += 1
      }
    }
    const controller = new AbortController()
    setGridLoading(true)
    fetchGrid(scope, gridFilters, gridOffset, PAGE_SIZE, controller.signal, identity)
      .then((response) => {
        if (generation !== gridGeneration.current) return
        setGrid(response)
      })
      .catch((error: unknown) => {
        if (generation !== gridGeneration.current || isAbortedError(error)) return
        setGridError(describeError(error))
      })
      .finally(() => {
        if (generation !== gridGeneration.current) return
        setGridLoading(false)
      })
    return () => {
      controller.abort()
      gridGeneration.current += 1
    }
  }, [scope, gridFilters, gridOffset, identity])

  // A new scope or a new filter starts again at the first page.
  useEffect(() => {
    setGridOffset(0)
  }, [scopeKey, selectedDate, selectedSymbol, selectedChainId])

  // ---- the audit rows of the selected kind.
  useEffect(() => {
    const generation = ++rowsGeneration.current
    setRows(null)
    setRowsError(null)
    if (scope === null) {
      setRowsLoading(false)
      return () => {
        rowsGeneration.current += 1
      }
    }
    const controller = new AbortController()
    setRowsLoading(true)
    fetchRows(scope, rowKind, rowsFilters, rowsOffset, PAGE_SIZE, controller.signal, identity)
      .then((response) => {
        if (generation !== rowsGeneration.current) return
        setRows(response)
      })
      .catch((error: unknown) => {
        if (generation !== rowsGeneration.current || isAbortedError(error)) return
        setRowsError(describeError(error))
      })
      .finally(() => {
        if (generation !== rowsGeneration.current) return
        setRowsLoading(false)
      })
    return () => {
      controller.abort()
      rowsGeneration.current += 1
    }
  }, [scope, rowKind, rowsFilters, rowsOffset, identity])

  // A new scope, a new kind or a new filter starts again at the first page.
  useEffect(() => {
    setRowsOffset(0)
  }, [filterKey])

  // The chain collection follows the explicit scope switch of this panel.
  const chainSymbol = rowsScopeMode === 'all' ? null : selectedSymbol

  // ---- the complete chain family of the selected chain.
  useEffect(() => {
    const generation = ++familyGeneration.current
    setFamily(null)
    setFamilyError(null)
    if (scope === null || selectedChainId === null) {
      setFamilyLoading(false)
      return () => {
        familyGeneration.current += 1
      }
    }
    const cacheKey = `${packetKey}/${scopeKey}/${chainSymbol ?? 'all'}/chains`
    const controller = new AbortController()
    setFamilyLoading(true)

    const readAll = async (): Promise<ResultsAuditRow[]> => {
      const cached = chainCache.current.get(cacheKey)
      if (cached !== undefined) return cached
      const collected: ResultsAuditRow[] = []
      let offset = 0
      for (;;) {
        const page = await fetchRows(
          scope,
          'chains',
          { symbol: chainSymbol },
          offset,
          PAGE_SIZE,
          controller.signal,
          identity,
        )
        collected.push(...page.rows)
        if (page.nextOffset === null) break
        offset = page.nextOffset
      }
      chainCache.current.set(cacheKey, collected)
      return collected
    }

    readAll()
      .then((collected) => {
        if (generation !== familyGeneration.current) return
        const byId = new Map(collected.map((row) => [row.rowId, row]))
        const self = byId.get(selectedChainId) ?? null
        const parentId = self === null ? null : (self.fields['parentChainId'] as string | null)
        const parent = parentId === null ? null : (byId.get(parentId) ?? null)
        const children = collected.filter(
          (row) =>
            row.rowId !== selectedChainId &&
            ((row.fields['parentChainId'] as string | null) === selectedChainId ||
              (row.fields['owningChainId'] as string | null) === selectedChainId ||
              row.parentIds.includes(selectedChainId)),
        )
        const childIds = new Set(children.map((row) => row.rowId))
        const grandchildren = collected.filter(
          (row) =>
            !childIds.has(row.rowId) &&
            row.rowId !== selectedChainId &&
            ((row.fields['parentChainId'] as string | null) !== null &&
              childIds.has(row.fields['parentChainId'] as string)),
        )
        const rebuys = children.filter((row) => row.fields['kind'] === 'conditional_rebuy')
        const armRebuys = collected.filter((row) => row.fields['kind'] === 'conditional_rebuy')
        setFamily({ total: collected.length, self, parent, children, rebuys, grandchildren, armRebuys })
      })
      .catch((error: unknown) => {
        if (generation !== familyGeneration.current || isAbortedError(error)) return
        setFamilyError(describeError(error))
      })
      .finally(() => {
        if (generation !== familyGeneration.current) return
        setFamilyLoading(false)
      })
    return () => {
      controller.abort()
      familyGeneration.current += 1
    }
  }, [scope, selectedChainId, chainSymbol, rowsScopeMode, identity, packetKey, scopeKey])

  // ---- the complete reason distribution of the selected kind.
  useEffect(() => {
    const generation = ++distributionGeneration.current
    setDistributionError(null)
    if (scope === null) {
      setDistribution(null)
      setDistributionLoading(false)
      return () => {
        distributionGeneration.current += 1
      }
    }
    const cacheKey = `${packetKey}/${scopeKey}/${rowKind}`
    const cached = distributionCache.current.get(cacheKey)
    if (cached !== undefined) {
      // A cache hit invalidates the request that is in flight and shows the cached scope.
      distributionGeneration.current += 1
      setDistribution(cached)
      setDistributionCached(true)
      setDistributionLoading(false)
      return () => {
        distributionGeneration.current += 1
      }
    }
    const controller = new AbortController()
    setDistribution(null)
    setDistributionCached(false)
    setDistributionLoading(true)
    const states = new Map<string, number>()
    const reasons = new Map<string, number>()
    let withReason = 0
    let total = 0
    const walk = async (offset: number): Promise<void> => {
      const page = await fetchRows(scope, rowKind, {}, offset, PAGE_SIZE, controller.signal, identity)
      total = page.total
      for (const row of page.rows) {
        const state = row.state ?? '（源中无状态字段）'
        states.set(state, (states.get(state) ?? 0) + 1)
        const reason = row.fields['reason'] ?? row.fields['reasonCode']
        if (typeof reason === 'string') {
          reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
          withReason += 1
        }
      }
      if (page.nextOffset !== null) {
        await walk(page.nextOffset)
      }
    }
    walk(0)
      .then(() => {
        if (generation !== distributionGeneration.current) return
        const result: ReasonDistribution = {
          kind: rowKind,
          total,
          withReason,
          withoutReason: total - withReason,
          states: [...states.entries()].map(([state, count]) => ({ state, count })).sort((a, b) => b.count - a.count),
          reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
        }
        distributionCache.current.set(cacheKey, result)
        setDistribution(result)
      })
      .catch((error: unknown) => {
        if (generation !== distributionGeneration.current || isAbortedError(error)) return
        setDistributionError(describeError(error))
      })
      .finally(() => {
        if (generation !== distributionGeneration.current) return
        setDistributionLoading(false)
      })
    return () => {
      controller.abort()
      distributionGeneration.current += 1
    }
  }, [scope, rowKind, identity, packetKey, scopeKey])

  const gridPoints = grid?.points ?? []
  const gridTotal = grid?.total ?? 0
  const gridNext = grid?.nextOffset ?? null

  const levels = useMemo(() => [...new Set(gridPoints.map((point) => point.level))].sort((a, b) => a - b), [gridPoints])
  const symbols = useMemo(() => [...new Set(gridPoints.map((point) => point.symbol))], [gridPoints])

  const cellOf = useMemo(() => {
    const map = new Map<string, (typeof gridPoints)[number]>()
    for (const point of gridPoints) map.set(`${point.symbol}#${point.level}`, point)
    return map
  }, [gridPoints])

  const cashTimeline = arm?.curve ?? []

  const rowsScopeText =
    rowsScopeMode === 'all'
      ? '全部日期 / 全部标的（明确的全窗范围）'
      : rowKind === 'chains'
        ? `当前标的${selectedSymbol === null ? '（全部）' : ` ${selectedSymbol}`}的全局链集合（链是终结记录，date 为空，按日过滤会排空它们）`
        : `当前交易日${selectedDate === null ? '（无）' : ` ${selectedDate}`}${
            selectedSymbol === null ? '' : ` + 标的 ${selectedSymbol}`
          }`

  return (
    <section className="rr-panel" data-testid="rr-grid-panel">
      <div className="rr-panel-head">
        <h2 className="rr-panel-title">网格与订单链</h2>
        <span className="rr-panel-note">
          {scope === null ? '尚未选定分栏/样本/策略臂。' : `范围：${scope.profileId} / ${scope.caseId} / ${scope.armId}`}
        </span>
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">网格层占用（{selectedDate ?? '全部日期'}）</h3>
          <span className="rr-panel-note">
            毛已实现与毛未实现分列；费用来自该臂的已接受累计口径，页面不对各层毛损益自行求和。
          </span>
        </div>
        {gridError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-grid-error">
            读取失败：{gridError}
          </div>
        ) : gridLoading && grid === null ? (
          <div className="rr-empty">正在读取网格层…</div>
        ) : gridTotal === 0 ? (
          <div className="rr-empty" data-testid="rr-grid-na">
            不适用：该范围在封存读模型中没有网格层记录（对照臂不使用网格机制），不套用另一臂的网格数据。
          </div>
        ) : (
          <>
            <div className="rr-table-wrap">
              <div className="rr-table-caption">
                网格层（当前筛选共 {gridTotal} 点，本页 {gridPoints.length} 点）
              </div>
              <table className="ant-table" data-testid="rr-grid-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>标的</th>
                    <th>层</th>
                    <th>锚定价(分)</th>
                    <th>持有数量</th>
                    <th>持有市值</th>
                    <th>可用买预约</th>
                    <th>毛已实现</th>
                    <th>毛未实现</th>
                    <th>状态</th>
                    <th>链</th>
                    <th>证据</th>
                  </tr>
                </thead>
                <tbody>
                  {gridPoints.map((point) => (
                    <tr key={`${point.date}-${point.symbol}-${point.level}-${point.chainId}`}>
                      <td className="rr-nowrap">{point.date}</td>
                      <td>
                        <button
                          type="button"
                          className="rr-link"
                          data-testid={`rr-grid-symbol-${point.symbol}`}
                          onClick={() => onSelectSymbol(point.symbol)}
                        >
                          {point.symbol}
                        </button>
                      </td>
                      <td>{point.level}</td>
                      <td>{point.anchorPriceFen === null ? '无证据' : point.anchorPriceFen}</td>
                      <td title={String(point.ownedQty)}>{formatExactValue(point.ownedQty, 'SHARES').text}</td>
                      <td>
                        {point.ownedMarketValueFen === null
                          ? '无证据'
                          : formatExactValue(point.ownedMarketValueFen, 'FEN').text}
                      </td>
                      <td>
                        {point.availableBuyReservationFen === null
                          ? '无证据'
                          : formatExactValue(point.availableBuyReservationFen, 'FEN').text}
                      </td>
                      <td title={String(point.realizedGrossPnlFen)}>{formatExactValue(point.realizedGrossPnlFen, 'FEN').text}</td>
                      <td title={String(point.unrealizedGrossPnlFen)}>{formatExactValue(point.unrealizedGrossPnlFen, 'FEN').text}</td>
                      <td>{point.state}</td>
                      <td>
                        <button
                          type="button"
                          className="rr-link rr-mono"
                          data-testid="rr-grid-chain"
                          onClick={() => onSelectChain(point.chainId)}
                        >
                          {point.chainId.slice(0, 12)}…
                        </button>
                      </td>
                      <td>
                        <span className="rr-kv">
                          {point.sourceRefs.map((ref) => (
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rr-paging">
              <span data-testid="rr-grid-page-label">
                第 {gridOffset + 1} – {gridOffset + gridPoints.length} 条 / 共 {gridTotal} 条
              </span>
              <span className="rr-paging-spacer" />
              <button
                type="button"
                className="rr-action"
                data-testid="rr-grid-prev"
                disabled={gridOffset === 0}
                onClick={() => setGridOffset(Math.max(0, gridOffset - PAGE_SIZE))}
              >
                上一页
              </button>
              <button
                type="button"
                className="rr-action"
                data-testid="rr-grid-next"
                disabled={gridNext === null}
                onClick={() => setGridOffset(gridNext ?? gridOffset)}
              >
                下一页
              </button>
            </div>
          </>
        )}
      </div>

      {gridTotal > 0 ? (
        <div className="rr-section">
          <h3 className="rr-panel-title-sm">价格 × 层占用矩阵</h3>
          <div className="rr-table-wrap">
            <div className="rr-table-caption">价格（锚定价·分）与每层占用，取自已封存的网格层行</div>
            <table className="ant-table" data-testid="rr-grid-matrix">
              <thead>
                <tr>
                  <th>标的</th>
                  {levels.map((level) => (
                    <th key={level}>第 {level} 层</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {symbols.map((symbol) => (
                  <tr key={symbol}>
                    <td className="rr-nowrap">{symbol}</td>
                    {levels.map((level) => {
                      const point = cellOf.get(`${symbol}#${level}`)
                      if (point === undefined) {
                        return (
                          <td key={level} className="rr-unknown">
                            该层无占用记录
                          </td>
                        )
                      }
                      return (
                        <td key={level}>
                          价 {point.anchorPriceFen === null ? '无证据' : point.anchorPriceFen}
                          <div className="rr-mono" style={{ color: '#334155' }}>
                            持有 {formatExactValue(point.ownedQty, 'SHARES').text}
                          </div>
                          <div className="rr-mono" style={{ color: '#64748b' }}>
                            预约 {formatExactValue(point.availableBuyReservationFen, 'FEN').text}
                          </div>
                          <div className="rr-mono" style={{ color: '#64748b' }}>
                            {point.state}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">审计原件</h3>
          <span className="rr-panel-note">
            保留全部原始行（含过期、取消与拒绝）；分母是过滤后的完整条数，不以首屏冒充全量。
          </span>
        </div>
        <div className="rr-datebar" role="group" aria-label="审计原件类型">
          {RESULTS_ROW_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className="rr-action"
              data-testid={`rr-rows-kind-${kind}`}
              aria-pressed={rowKind === kind}
              style={
                rowKind === kind ? { borderColor: '#1d4ed8', color: '#1d4ed8', background: '#eff6ff' } : undefined
              }
              onClick={() => setRowKind(kind)}
            >
              {KIND_LABELS[kind]}
            </button>
          ))}
        </div>
        <div className="rr-datebar" role="group" aria-label="审计原件范围" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="rr-action"
            data-testid="rr-rows-scope-context"
            aria-pressed={rowsScopeMode === 'context'}
            style={rowsScopeMode === 'context' ? { borderColor: '#1d4ed8', color: '#1d4ed8', background: '#eff6ff' } : undefined}
            onClick={() => setRowsScopeMode('context')}
          >
            当前上下文
          </button>
          <button
            type="button"
            className="rr-action"
            data-testid="rr-rows-scope-all"
            aria-pressed={rowsScopeMode === 'all'}
            style={rowsScopeMode === 'all' ? { borderColor: '#1d4ed8', color: '#1d4ed8', background: '#eff6ff' } : undefined}
            onClick={() => setRowsScopeMode('all')}
          >
            全部日期 / 全部标的
          </button>
          <span className="rr-panel-note" data-testid="rr-rows-scope-text">
            当前范围：{rowsScopeText}
          </span>
        </div>

        {rowsError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-rows-error">
            读取失败：{rowsError}
          </div>
        ) : rows === null ? (
          <div className="rr-empty">{rowsLoading ? '正在读取审计行…' : '尚无审计行。'}</div>
        ) : rows.total === 0 ? (
          <div className="rr-empty" data-testid="rr-rows-empty">
            该范围没有 {KIND_LABELS[rowKind]} 行。
          </div>
        ) : (
          <>
            <div className="rr-table-wrap" style={{ marginTop: 12 }}>
              <div className="rr-table-caption">
                {KIND_LABELS[rowKind]}（当前筛选共 {rows.total} 行，本页 {rows.rows.length} 行）
                {selectedChainId === null ? '' : ` · 已按链 ${selectedChainId.slice(0, 12)}… 过滤`}
              </div>
              <table className="ant-table" data-testid="rr-rows-table">
                <thead>
                  <tr>
                    <th>行 ID</th>
                    <th>日期</th>
                    <th>标的</th>
                    <th>状态</th>
                    <th>字段</th>
                    <th>证据</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.rows.map((row) => (
                    <tr key={row.rowId} data-testid="rr-rows-row">
                      <td>
                        <button
                          type="button"
                          className="rr-link rr-mono"
                          data-testid="rr-rows-chain"
                          disabled={row.chainId === null}
                          onClick={() => onSelectChain(row.chainId)}
                        >
                          {row.rowId.slice(0, 12)}…
                        </button>
                      </td>
                      <td className="rr-nowrap">{row.date ?? '—'}</td>
                      <td className="rr-nowrap">{row.symbol ?? '—'}</td>
                      <td className="rr-nowrap">{row.state ?? '—'}</td>
                      <td>
                        <div className="rr-kv">
                          {Object.entries(row.fields).map(([key, value]) => (
                            <span className="rr-kv-item" key={key}>
                              <span className="rr-kv-key">{key}</span>
                              {typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)}
                            </span>
                          ))}
                        </div>
                        {row.parentIds.length > 0 ? (
                          <div className="rr-mono" style={{ color: '#64748b' }}>
                            父行 {row.parentIds.length} 条
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <span className="rr-kv">
                          {row.sourceRefs.map((ref) => (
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rr-paging">
              <span data-testid="rr-rows-page-label">
                第 {rowsOffset + 1} – {rowsOffset + rows.rows.length} 条 / 共 {rows.total} 条
              </span>
              <span className="rr-paging-spacer" />
              <button
                type="button"
                className="rr-action"
                data-testid="rr-rows-prev"
                disabled={rowsOffset === 0}
                onClick={() => setRowsOffset(Math.max(0, rowsOffset - PAGE_SIZE))}
              >
                上一页
              </button>
              <button
                type="button"
                className="rr-action"
                data-testid="rr-rows-next"
                disabled={rows.nextOffset === null}
                onClick={() => setRowsOffset(rows.nextOffset ?? rowsOffset)}
              >
                下一页
              </button>
            </div>
          </>
        )}
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">原件原因分布（完整分母）</h3>
          <span className="rr-panel-note">
            逐页读取全部 {KIND_LABELS[rowKind]} 后统计；来源没有给出原因的行单独成桶，不推断停牌、涨跌停或 T+1。
          </span>
        </div>
        {distributionError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-distribution-error">
            读取失败：{distributionError}
          </div>
        ) : distributionLoading ? (
          <div className="rr-empty">正在逐页统计完整分母…</div>
        ) : distribution === null ? (
          <div className="rr-empty">尚无统计。</div>
        ) : (
          <div
            data-testid="rr-reason-distribution"
            data-reason-total={distribution.total}
            data-reason-with={distribution.withReason}
            data-reason-without={distribution.withoutReason}
            data-reason-cached={distributionCached ? 'true' : 'false'}
          >
            <div className="rr-table-wrap">
              <div className="rr-table-caption">
                状态分布（{KIND_LABELS[distribution.kind]}，共 {distribution.total} 条
                {distributionCached ? '，命中本机会话缓存' : ''}）
              </div>
              <table className="ant-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>条数</th>
                  </tr>
                </thead>
                <tbody>
                  {distribution.states.map((entry) => (
                    <tr key={entry.state}>
                      <td>{entry.state}</td>
                      <td>{entry.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rr-table-wrap" style={{ marginTop: 12 }}>
              <div className="rr-table-caption">原件原因（源中给出的 reason / reasonCode）</div>
              <table className="ant-table" data-testid="rr-reason-buckets">
                <thead>
                  <tr>
                    <th>原因</th>
                    <th>条数</th>
                  </tr>
                </thead>
                <tbody>
                  {distribution.reasons.map((entry) => (
                    <tr key={entry.reason}>
                      <td>{entry.reason}</td>
                      <td>{entry.count}</td>
                    </tr>
                  ))}
                  <tr>
                    <td data-testid="rr-reason-missing">来源未给出原因</td>
                    <td data-testid="rr-reason-missing-count">{distribution.withoutReason}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="rr-chart-note" data-testid="rr-reason-complete">
              有原因 {distribution.withReason} + 来源未给出 {distribution.withoutReason} = 总数 {distribution.total}
            </p>
          </div>
        )}
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">父子链</h3>
          <span className="rr-panel-note">
            {selectedChainId === null
              ? '在上方表格或网格层点选一条链，即可查看它的父链、全部子链、再买链与孙链；链集合沿用上方的范围开关。'
              : `当前链：${selectedChainId}（链集合沿用上方的范围开关）`}
          </span>
        </div>
        {selectedChainId === null ? (
          <div className="rr-empty" data-testid="rr-chain-detail-empty">
            尚未选择链。
          </div>
        ) : familyError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-chain-detail-error">
            读取失败：{familyError}
          </div>
        ) : familyLoading ? (
          <div className="rr-empty">正在读取完整链集合…</div>
        ) : family === null ? (
          <div className="rr-empty">尚无链记录。</div>
        ) : (
          <div data-testid="rr-chain-detail">
            <div className="rr-kv" data-testid="rr-chain-family-counts">
              <span className="rr-kv-item">
                <span className="rr-kv-key">该臂链集合</span>
                {family.total} 条
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">父链</span>
                {family.parent === null ? '无（顶层链）' : '1'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">子链</span>
                <span data-testid="rr-chain-child-count">{family.children.length}</span>
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">其中条件再买</span>
                <span data-testid="rr-chain-rebuy-count">{family.rebuys.length}</span>
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">孙链</span>
                <span data-testid="rr-chain-grandchild-count">{family.grandchildren.length}</span>
              </span>
            </div>

            {family.self !== null ? (
              <div className="rr-chain" data-testid="rr-chain-self">
                <div className="rr-chain-head">
                  <span className="rr-tag">当前链</span>
                  <strong>{String(family.self.fields['kind'] ?? '—')}</strong>
                  <span className="rr-tag">层 {String(family.self.fields['gridLevel'] ?? '—')}</span>
                  <span className="rr-tag">代次 {String(family.self.fields['generation'] ?? '—')}</span>
                  <span className="rr-tag">{family.self.state ?? '—'}</span>
                </div>
                <div className="rr-chain-body rr-kv">
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">chainId</span>
                    <span className="rr-mono">{family.self.rowId}</span>
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">owningChainId</span>
                    <span className="rr-mono">{String(family.self.fields['owningChainId'] ?? '无证据')}</span>
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">锚定原始价</span>
                    {String(family.self.fields['anchorRawFen'] ?? '无证据')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">执行已实现</span>
                    {String(family.self.fields['executionRealizedPnlFen'] ?? '无证据')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">持有已实现</span>
                    {String(family.self.fields['ownedRealizedPnlFen'] ?? '无证据')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">批次</span>
                    {String(family.self.fields['memberLotCount'] ?? '无证据')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">证据</span>
                    {family.self.sourceRefs.map((ref) => (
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
              </div>
            ) : null}

            {family.parent !== null ? (
              <div className="rr-chain" data-testid="rr-chain-parent">
                <div className="rr-chain-head">
                  <span className="rr-tag">父链</span>
                  <strong>{String(family.parent.fields['kind'] ?? '—')}</strong>
                  <span className="rr-tag">层 {String(family.parent.fields['gridLevel'] ?? '—')}</span>
                  <span className="rr-tag">{family.parent.state ?? '—'}</span>
                  <button type="button" className="rr-link" onClick={() => onSelectChain(family.parent?.rowId ?? null)}>
                    选中该父链
                  </button>
                </div>
                <div className="rr-chain-body rr-kv">
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">chainId</span>
                    <span className="rr-mono">{family.parent.rowId}</span>
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">锚定原始价</span>
                    {String(family.parent.fields['anchorRawFen'] ?? '无证据')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">持有已实现</span>
                    {String(family.parent.fields['ownedRealizedPnlFen'] ?? '无证据')}
                  </span>
                </div>
              </div>
            ) : null}

            {family.children.length > 0 ? (
              <div className="rr-chain" data-testid="rr-chain-children">
                <div className="rr-chain-head">
                  <strong>全部子链（{family.children.length} 条）</strong>
                  <span className="rr-panel-note">关系取自原始 parentChainId / owningChainId / parentIds 字段</span>
                </div>
                <div className="rr-table-wrap" style={{ marginTop: 8 }}>
                  <div className="rr-table-caption">子链明细</div>
                  <table className="ant-table" data-testid="rr-chain-children-table">
                    <thead>
                      <tr>
                        <th>chainId</th>
                        <th>类型</th>
                        <th>层</th>
                        <th>状态</th>
                        <th>锚定价</th>
                        <th>持有已实现</th>
                      </tr>
                    </thead>
                    <tbody>
                      {family.children.map((child) => (
                        <tr key={child.rowId} data-testid="rr-chain-child-row">
                          <td>
                            <button type="button" className="rr-link rr-mono" onClick={() => onSelectChain(child.rowId)}>
                              {child.rowId.slice(0, 16)}…
                            </button>
                          </td>
                          <td>{String(child.fields['kind'] ?? '—')}</td>
                          <td>{String(child.fields['gridLevel'] ?? '—')}</td>
                          <td>{child.state ?? '—'}</td>
                          <td>{String(child.fields['anchorRawFen'] ?? '无证据')}</td>
                          <td>{String(child.fields['ownedRealizedPnlFen'] ?? '无证据')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {family.grandchildren.length > 0 ? (
              <div className="rr-chain" data-testid="rr-chain-grandchildren">
                <div className="rr-chain-head">
                  <strong>孙链（{family.grandchildren.length} 条）</strong>
                </div>
                <div className="rr-kv" style={{ marginTop: 6 }}>
                  {family.grandchildren.map((child) => (
                    <span className="rr-kv-item" key={child.rowId}>
                      <button type="button" className="rr-link rr-mono" onClick={() => onSelectChain(child.rowId)}>
                        {child.rowId.slice(0, 16)}…
                      </button>
                      {String(child.fields['kind'] ?? '—')}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {family.armRebuys.length > 0 ? (
              <div className="rr-chain" data-testid="rr-chain-arm-rebuys">
                <div className="rr-chain-head">
                  <strong>本臂的条件再买链（{family.armRebuys.length} 条）</strong>
                  <span className="rr-panel-note">
                    条件再买链挂在它自己的父链下；点击链或父链即可继续导航，不推断任何关系。
                  </span>
                </div>
                <div className="rr-table-wrap" style={{ marginTop: 8 }}>
                  <div className="rr-table-caption">条件再买链明细</div>
                  <table className="ant-table" data-testid="rr-chain-rebuy-table">
                    <thead>
                      <tr>
                        <th>链 ID</th>
                        <th>父链</th>
                        <th>层</th>
                        <th>状态</th>
                        <th>锚定价</th>
                      </tr>
                    </thead>
                    <tbody>
                      {family.armRebuys.map((row) => (
                        <tr key={row.rowId} data-testid="rr-chain-rebuy-row">
                          <td>
                            <button type="button" className="rr-link rr-mono" onClick={() => onSelectChain(row.rowId)}>
                              {row.rowId.slice(0, 16)}…
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="rr-link rr-mono"
                              onClick={() => onSelectChain(row.fields['parentChainId'] as string)}
                            >
                              {String(row.fields['parentChainId'] ?? '无证据').slice(0, 16)}…
                            </button>
                          </td>
                          <td>{String(row.fields['gridLevel'] ?? '—')}</td>
                          <td>{row.state ?? '—'}</td>
                          <td>{String(row.fields['anchorRawFen'] ?? '无证据')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">预约与可用现金时间线</h3>
          <span className="rr-panel-note">取自已接受曲线的资金字段，预约与可用分列，不合并成一个数字。</span>
        </div>
        {cashTimeline.length === 0 ? (
          <div className="rr-empty" data-testid="rr-cash-timeline-empty">
            该策略臂没有曲线，因此没有资金时间线。
          </div>
        ) : (
          <div className="rr-table-wrap">
            <div className="rr-table-caption">资金时间线（{cashTimeline.length} 个交易日）</div>
            <table className="ant-table" data-testid="rr-cash-timeline">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>可用现金</th>
                  <th>预约占用</th>
                  <th>待入账</th>
                  <th>应收</th>
                  <th>持仓市值</th>
                </tr>
              </thead>
              <tbody>
                {cashTimeline.map((point) => (
                  <tr key={point.date} style={point.date === selectedDate ? { background: '#eff6ff' } : undefined}>
                    <td className="rr-nowrap">{point.date}</td>
                    <td>{formatExactValue(point.availableCashFen, 'FEN').text}</td>
                    <td>{formatExactValue(point.reservedCashFen, 'FEN').text}</td>
                    <td>{formatExactValue(point.pendingCashFen, 'FEN').text}</td>
                    <td>{formatExactValue(point.receivablesFen, 'FEN').text}</td>
                    <td>{formatExactValue(point.heldValueFen, 'FEN').text}</td>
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
