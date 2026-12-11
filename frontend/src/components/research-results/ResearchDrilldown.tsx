/**
 * LEADER-RESULTS-UI-20261115 — the holdings, the signal and the instrument of one day.
 *
 * Everything in this panel belongs to ONE scope: the selected profile, the selected case, the
 * selected arm and the selected trading day. The panel never keeps the records of an earlier
 * scope on screen: every transition clears the data immediately and invalidates the
 * generation of the request that is in flight, so a late or failed new read can never be
 * mistaken for the content of the new scope.
 *
 * The panel never invents a holding, a ranking or a target: a field that the sealed read model
 * does not contain is written as "无证据" with the reason of the source. Every inspected object
 * can be traced to the evidence of the selected case.
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  ResultsInstrumentResponse,
  ResultsIdentity,
  ResultsSessionResponse,
} from '../../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'
import {
  describeError,
  fetchInstrument,
  fetchSession,
  formatExactValue,
  isAbortedError,
  type ResultsScopeRequest,
} from '../../services/researchResultsService'

/** The properties of this component. */
export interface ResearchDrilldownProps {
  identity: ResultsIdentity | null
  scope: ResultsScopeRequest | null
  dates: string[]
  selectedDate: string | null
  onSelectDate: (date: string) => void
  selectedSymbol: string | null
  onSelectSymbol: (symbol: string | null) => void
  selectedChainId: string | null
  onSelectChain: (chainId: string | null) => void
  onOpenEvidence: (evidenceId: string) => void
  onOpenChains: () => void
}

/** The holdings and the signal panel. */
export function ResearchDrilldown({
  identity,
  scope,
  dates,
  selectedDate,
  onSelectDate,
  selectedSymbol,
  onSelectSymbol,
  selectedChainId,
  onSelectChain,
  onOpenEvidence,
  onOpenChains,
}: ResearchDrilldownProps): JSX.Element {
  const [session, setSession] = useState<ResultsSessionResponse | null>(null)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [sessionLoading, setSessionLoading] = useState(false)
  const [instrument, setInstrument] = useState<ResultsInstrumentResponse | null>(null)
  const [instrumentError, setInstrumentError] = useState<string | null>(null)
  const [instrumentLoading, setInstrumentLoading] = useState(false)
  const sessionGeneration = useRef(0)
  const instrumentGeneration = useRef(0)

  // Every transition, including a null scope, invalidates the generation of the request that is
  // in flight and clears the records of the previous scope before the new read starts.
  useEffect(() => {
    const generation = ++sessionGeneration.current
    setSession(null)
    setSessionError(null)
    if (scope === null || selectedDate === null) {
      setSessionLoading(false)
      return () => {
        sessionGeneration.current += 1
      }
    }
    const controller = new AbortController()
    setSessionLoading(true)
    fetchSession(scope, selectedDate, controller.signal, identity)
      .then((response) => {
        if (generation !== sessionGeneration.current) return
        setSession(response)
      })
      .catch((error: unknown) => {
        if (generation !== sessionGeneration.current || isAbortedError(error)) return
        setSessionError(describeError(error))
      })
      .finally(() => {
        if (generation !== sessionGeneration.current) return
        setSessionLoading(false)
      })
    return () => {
      controller.abort()
      sessionGeneration.current += 1
    }
  }, [scope, selectedDate, identity])

  useEffect(() => {
    const generation = ++instrumentGeneration.current
    setInstrument(null)
    setInstrumentError(null)
    if (scope === null || selectedSymbol === null) {
      setInstrumentLoading(false)
      return () => {
        instrumentGeneration.current += 1
      }
    }
    const controller = new AbortController()
    setInstrumentLoading(true)
    fetchInstrument(scope, selectedSymbol, controller.signal, identity)
      .then((response) => {
        if (generation !== instrumentGeneration.current) return
        setInstrument(response)
      })
      .catch((error: unknown) => {
        if (generation !== instrumentGeneration.current || isAbortedError(error)) return
        setInstrumentError(describeError(error))
      })
      .finally(() => {
        if (generation !== instrumentGeneration.current) return
        setInstrumentLoading(false)
      })
    return () => {
      controller.abort()
      instrumentGeneration.current += 1
    }
  }, [scope, selectedSymbol, identity])

  const sessionHoldings = session?.session.holdings ?? []
  const signal = session?.session.signal ?? null
  const targets = session?.session.targets ?? []

  const groupRanks = signal?.groupRanks ?? []
  const stockRanks = signal?.stockRanks ?? []
  const selectedSymbols = signal?.selectedSymbols ?? []
  const heldSymbols = signal?.heldSymbols ?? []

  const prices = useMemo(() => instrument?.instrument.prices ?? [], [instrument])

  const evidenceChips = (refs: string[]): JSX.Element => (
    <span className="rr-kv">
      {refs.map((ref) => (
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
  )

  return (
    <section className="rr-panel" data-testid="rr-drilldown-panel">
      <div className="rr-panel-head">
        <h2 className="rr-panel-title">持仓与选股</h2>
        <span className="rr-panel-note">
          {scope === null ? '尚未选定分栏/样本/策略臂。' : `范围：${scope.profileId} / ${scope.caseId} / ${scope.armId}`}
        </span>
      </div>

      <div className="rr-section">
        <div className="rr-datebar" role="group" aria-label="交易日选择">
          <label className="rr-field" style={{ flex: '1 1 220px' }}>
            <span className="rr-field-label">交易日（与曲线共用同一个选择）</span>
            <select
              className="rr-action"
              data-testid="rr-date-select-drilldown"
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
          <span className="rr-datebar-current" data-testid="rr-drilldown-date">
            当前日期：{selectedDate ?? '无'}
          </span>
        </div>
      </div>

      {sessionLoading ? (
        <div className="rr-empty" data-testid="rr-session-loading">
          正在读取该交易日的持仓与信号…
        </div>
      ) : null}

      {sessionError !== null ? (
        <div className="rr-empty rr-unknown" data-testid="rr-session-error">
          读取失败：{sessionError}（未显示任何其它日期的记录）
        </div>
      ) : null}

      {selectedDate === null ? (
        <div className="rr-empty" data-testid="rr-session-empty">
          该策略臂没有可选择的交易日，因此没有当日持仓与信号。
        </div>
      ) : null}

      {session !== null ? (
        <>
          <div className="rr-section">
            <div className="rr-panel-head">
              <h3 className="rr-panel-title-sm">当日持仓</h3>
              <span className="rr-panel-note">
                该日关联的审计行：订单 {session.relatedRowCounts.orders}、尝试 {session.relatedRowCounts.attempts}、
                成交 {session.relatedRowCounts.fills}、链 {session.relatedRowCounts.chains}、
                预约 {session.relatedRowCounts.reservations}、行动 {session.relatedRowCounts.actions}、
                事件 {session.relatedRowCounts.events}
              </span>
            </div>
            {sessionHoldings.length === 0 ? (
              <div className="rr-empty" data-testid="rr-holdings-empty">
                该交易日没有持仓行记录（不是零持仓的推断，而是源中没有持仓行）。
              </div>
            ) : (
              <div className="rr-table-wrap">
                <div className="rr-table-caption">持仓（{sessionHoldings.length} 行，来自封存读模型）</div>
                <table className="ant-table" data-testid="rr-holdings-table">
                  <thead>
                    <tr>
                      <th>标的</th>
                      <th>经济数量</th>
                      <th>可交易数量</th>
                      <th>待上市数量</th>
                      <th>市值</th>
                      <th>成本</th>
                      <th>口径</th>
                      <th>证据</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionHoldings.map((holding) => (
                      <tr key={holding.symbol}>
                        <td>
                          <button
                            type="button"
                            className="rr-link"
                            data-testid={`rr-holding-symbol-${holding.symbol}`}
                            onClick={() => onSelectSymbol(holding.symbol)}
                          >
                            {holding.symbol}
                          </button>
                        </td>
                        <td
                          title={String(holding.economicQty)}
                          data-testid={`rr-holding-qty-${holding.symbol}`}
                        >
                          {formatExactValue(holding.economicQty, 'SHARES').text}
                        </td>
                        <td title={String(holding.tradableQty)}>{formatExactValue(holding.tradableQty, 'SHARES').text}</td>
                        <td title={String(holding.pendingListingQty)}>
                          {formatExactValue(holding.pendingListingQty, 'SHARES').text}
                        </td>
                        <td title={String(holding.marketValueFen)}>{formatExactValue(holding.marketValueFen, 'FEN').text}</td>
                        <td title={String(holding.basisFen)}>{formatExactValue(holding.basisFen, 'FEN').text}</td>
                        <td>
                          {holding.derivations.length > 0 ? '原字段加总（accepted-field-sum.v1）' : '直接取值'}
                        </td>
                        <td>{evidenceChips(holding.sourceRefs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rr-section">
            <div className="rr-panel-head">
              <h3 className="rr-panel-title-sm">当日信号</h3>
              <span className="rr-panel-note">来源：{evidenceChips(signal?.sourceRefs ?? [])}</span>
            </div>
            {signal === null ? (
              <div className="rr-empty" data-testid="rr-signal-empty">
                该交易日没有信号记录。
              </div>
            ) : (
              <>
                <div className="rr-kv" data-testid="rr-signal-kv">
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">regime</span>
                    <span data-testid="rr-signal-regime">{signal.regime}</span>
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">breadth20</span>
                    {signal.breadth20 === null ? '无证据' : signal.breadth20}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">breadth60</span>
                    {signal.breadth60 === null ? '无证据' : signal.breadth60}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">目标仓位</span>
                    {signal.targetExposure === null ? '无证据' : signal.targetExposure}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">已持有</span>
                    {heldSymbols.length === 0 ? '源中为空' : heldSymbols.join('、')}
                  </span>
                  <span className="rr-kv-item">
                    <span className="rr-kv-key">已选</span>
                    {selectedSymbols.length === 0 ? '源中为空' : selectedSymbols.join('、')}
                  </span>
                </div>

                <div style={{ marginTop: 12 }}>
                  <h4 className="rr-panel-title-sm">行业分组排名（原样）</h4>
                  {groupRanks.length === 0 ? (
                    <div className="rr-empty" data-testid="rr-group-ranks-empty">
                      该日没有行业分组排名记录；页面不从代码推断行业，也不合成排名。
                    </div>
                  ) : (
                    <div className="rr-table-wrap">
                      <div className="rr-table-caption">行业分组排名（{groupRanks.length} 行）</div>
                      <table className="ant-table" data-testid="rr-group-ranks-table">
                        <thead>
                          <tr>
                            <th>分组</th>
                            <th>groupId</th>
                            <th>score</th>
                            <th>baseScore</th>
                            <th>overheatAdjustment</th>
                            <th>eligible</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupRanks.map((rank) => (
                            <tr key={rank.id}>
                              <td>{rank.id}</td>
                              <td className="rr-mono">{rank.groupId ?? '无证据'}</td>
                              <td>{rank.score === null ? '无证据' : rank.score}</td>
                              <td>{rank.baseScore === null ? '无证据' : rank.baseScore}</td>
                              <td>{rank.overheatAdjustment === null ? '无证据' : rank.overheatAdjustment}</td>
                              <td>{rank.eligible === null ? '无证据' : rank.eligible ? '是' : '否'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 12 }}>
                  <h4 className="rr-panel-title-sm">个股排名（原样）</h4>
                  {stockRanks.length === 0 ? (
                    <div className="rr-empty" data-testid="rr-stock-ranks-empty">
                      该日没有个股排名记录。
                    </div>
                  ) : (
                    <div className="rr-table-wrap">
                      <div className="rr-table-caption">个股排名（{stockRanks.length} 行）</div>
                      <table className="ant-table" data-testid="rr-stock-ranks-table">
                        <thead>
                          <tr>
                            <th>标的</th>
                            <th>groupId</th>
                            <th>score</th>
                            <th>baseScore</th>
                            <th>overheatAdjustment</th>
                            <th>eligible</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stockRanks.map((rank) => (
                            <tr key={rank.id}>
                              <td>
                                <button type="button" className="rr-link" onClick={() => onSelectSymbol(rank.id)}>
                                  {rank.id}
                                </button>
                              </td>
                              <td className="rr-mono">{rank.groupId ?? '无证据'}</td>
                              <td>{rank.score === null ? '无证据' : rank.score}</td>
                              <td>{rank.baseScore === null ? '无证据' : rank.baseScore}</td>
                              <td>{rank.overheatAdjustment === null ? '无证据' : rank.overheatAdjustment}</td>
                              <td>{rank.eligible === null ? '无证据' : rank.eligible ? '是' : '否'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="rr-section">
            <h3 className="rr-panel-title-sm">当日目标</h3>
            {targets.length === 0 ? (
              <div className="rr-empty" data-testid="rr-targets-empty">
                该交易日没有目标记录。
              </div>
            ) : (
              <div className="rr-table-wrap">
                <div className="rr-table-caption">目标（{targets.length} 行）</div>
                <table className="ant-table" data-testid="rr-targets-table">
                  <thead>
                    <tr>
                      <th>标的</th>
                      <th>权重</th>
                      <th>当前数量</th>
                      <th>目标数量</th>
                      <th>差额</th>
                      <th>原因</th>
                      <th>证据</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targets.map((target) => (
                      <tr key={target.symbol}>
                        <td>
                          <button type="button" className="rr-link" onClick={() => onSelectSymbol(target.symbol)}>
                            {target.symbol}
                          </button>
                        </td>
                        <td>{target.weight === null ? '无证据' : target.weight}</td>
                        <td title={String(target.currentQty)}>{formatExactValue(target.currentQty, 'SHARES').text}</td>
                        <td title={String(target.targetQty)}>{formatExactValue(target.targetQty, 'SHARES').text}</td>
                        <td title={String(target.deltaQty)}>{formatExactValue(target.deltaQty, 'SHARES').text}</td>
                        <td>{target.reason ?? '源中无原因字段'}</td>
                        <td>{evidenceChips(target.sourceRefs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">标的明细</h3>
          <span className="rr-panel-note">
            {selectedSymbol === null ? '在上方表格点击一个标的可查看它的价格与链计数。' : `当前标的：${selectedSymbol}`}
          </span>
        </div>
        {selectedSymbol === null ? (
          <div className="rr-empty" data-testid="rr-instrument-empty">
            尚未选择标的。
          </div>
        ) : instrumentError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-instrument-error">
            读取失败：{instrumentError}
          </div>
        ) : instrumentLoading ? (
          <div className="rr-empty">正在读取标的…</div>
        ) : instrument === null ? (
          <div className="rr-empty">尚无标的记录。</div>
        ) : (
          <>
            <div className="rr-kv" data-testid="rr-instrument-kv">
              <span className="rr-kv-item">
                <span className="rr-kv-key">标的</span>
                <span data-testid="rr-instrument-symbol">{instrument.instrument.symbol}</span>
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">名称</span>
                {instrument.instrument.name ?? '名称未收录'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">名称口径</span>
                {instrument.instrument.nameQualification === 'CURRENT_PROVIDER_LABEL'
                  ? '当前提供商标签（非历史PIT名称）'
                  : '不在输入内'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">行业分组</span>
                {instrument.instrument.groupId ?? '无证据（源未提供，不推断）'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">名称观测时间</span>
                {instrument.instrument.nameObservedAt ?? '无证据'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">链数量</span>
                {instrument.chainCount}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">网格点数量</span>
                {instrument.gridPointCount}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">证据</span>
                {evidenceChips(instrument.instrument.sourceRefs)}
              </span>
            </div>
            <div className="rr-table-wrap" style={{ marginTop: 12 }}>
              <div className="rr-table-caption">
                价格序列（{prices.length} 行；rawCloseFen 为原始收盘价，qfqClose 为前复权价，两者单位不同，不合成同一价格）
              </div>
              <table className="ant-table" data-testid="rr-prices-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>rawCloseFen（原始收盘·分）</th>
                    <th>qfqClose（前复权）</th>
                    <th>是否陈旧</th>
                  </tr>
                </thead>
                <tbody>
                  {prices.map((price) => (
                    <tr key={price.date}>
                      <td className="rr-nowrap">{price.date}</td>
                      <td>{price.rawCloseFen === null ? '无证据' : price.rawCloseFen}</td>
                      <td>{price.qfqClose === null ? '无证据' : price.qfqClose}</td>
                      <td>{price.stale === null ? '无证据' : price.stale ? '是' : '否'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">当前链</h3>
          <span className="rr-panel-note">
            {selectedChainId === null
              ? '在「网格与订单链」中点选一条链，可查看它的完整父子链与再买链。'
              : `当前链：${selectedChainId}`}
          </span>
        </div>
        {selectedChainId === null ? (
          <div className="rr-empty" data-testid="rr-chain-empty">
            尚未选择链。
          </div>
        ) : (
          <div className="rr-kv">
            <span className="rr-kv-item">
              <span className="rr-kv-key">链 ID</span>
              <span className="rr-mono">{selectedChainId}</span>
            </span>
          </div>
        )}
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="rr-action" data-testid="rr-open-chains" onClick={onOpenChains}>
            在「网格与订单链」中查看完整父子链
          </button>
          <button
            type="button"
            className="rr-action"
            data-testid="rr-clear-chain"
            onClick={() => onSelectChain(null)}
            disabled={selectedChainId === null}
          >
            清除链筛选
          </button>
        </div>
      </div>
    </section>
  )
}
