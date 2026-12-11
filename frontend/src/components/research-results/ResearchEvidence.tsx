/**
 * LEADER-RESULTS-UI-20261115 — the sources, the gaps and the evidence of one case.
 *
 * The evidence collection belongs to the selected profile and case, never to an arm or to a
 * day: the short evidence id of one case is not reusable in another case. The panel therefore
 * reloads the collection whenever the case changes, clears the open detail before it requests
 * the next one and invalidates the request that is in flight, so the detail of another scope
 * can never stay on screen.
 *
 * Every evidence row can be opened to see the physical source file, its SHA256, the RFC6901
 * pointer or the JSONL record index, the qualification and the observation / availability
 * times. The page never offers a file download and never reads an artifact itself.
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  ResultsArmOverview,
  ResultsCatalog,
  ResultsEvidence,
  ResultsEvidenceResponse,
  ResultsIdentity,
  ResultsProfile,
  ResultsProfileResponse,
} from '../../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'
import {
  classificationText,
  describeError,
  fetchEvidence,
  isAbortedError,
} from '../../services/researchResultsService'

/** The properties of this component. */
export interface ResearchEvidenceProps {
  identity: ResultsIdentity | null
  catalog: ResultsCatalog | null
  profileId: string
  caseId: string | null
  profileResponse: ResultsProfileResponse | null
  arm: ResultsArmOverview | null
  /** The evidence that another panel asked the reader to look at. */
  requestedEvidenceId: string | null
  /** Every object-link click is a fresh selection, even after manual detail navigation. */
  requestedEvidenceNonce: number
}

/** The page size of the evidence collection. It is the maximum the API accepts. */
const PAGE_SIZE = 200

/** The sources, the gaps and the evidence. */
export function ResearchEvidence({
  identity,
  catalog,
  profileId,
  caseId,
  profileResponse,
  arm,
  requestedEvidenceId,
  requestedEvidenceNonce,
}: ResearchEvidenceProps): JSX.Element {
  const [evidence, setEvidence] = useState<ResultsEvidenceResponse | null>(null)
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [detail, setDetail] = useState<ResultsEvidence | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const listSequence = useRef(0)
  const detailSequence = useRef(0)
  const detailController = useRef<AbortController | null>(null)

  // A new case starts again at the first page. The offset itself is NOT reset here, so the
  // reader can walk through the whole collection.
  useEffect(() => {
    setOffset(0)
  }, [identity, profileId, caseId])

  // The list belongs to the selected case. Every transition clears it and invalidates the
  // request that is in flight.
  useEffect(() => {
    const sequence = ++listSequence.current
    setEvidence(null)
    setError(null)
    if (caseId === null) {
      setLoading(false)
      return () => {
        listSequence.current += 1
      }
    }
    const controller = new AbortController()
    setLoading(true)
    fetchEvidence(profileId, caseId, null, offset, PAGE_SIZE, controller.signal, identity)
      .then((response) => {
        if (sequence !== listSequence.current) return
        setEvidence(response)
      })
      .catch((failure: unknown) => {
        if (sequence !== listSequence.current || isAbortedError(failure)) return
        setError(describeError(failure))
      })
      .finally(() => {
        if (sequence !== listSequence.current) return
        setLoading(false)
      })
    return () => {
      controller.abort()
      listSequence.current += 1
    }
  }, [identity, profileId, caseId, offset])

  // The open detail belongs to the case that is on screen. It is cleared before a new request.
  useEffect(() => {
    setDetail(null)
    setDetailError(null)
    detailSequence.current += 1
    detailController.current?.abort()
    detailController.current = null
  }, [profileId, caseId])

  // Another panel can ask the reader to look at one evidence of the current case.
  useEffect(() => {
    if (requestedEvidenceId === null || caseId === null) return
    const sequence = ++detailSequence.current
    detailController.current?.abort()
    const controller = new AbortController()
    detailController.current = controller
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    fetchEvidence(profileId, caseId, requestedEvidenceId, 0, 1, controller.signal, identity)
      .then((response) => {
        if (sequence !== detailSequence.current) return
        setDetail(response.evidence[0] ?? null)
      })
      .catch((failure: unknown) => {
        if (sequence !== detailSequence.current || isAbortedError(failure)) return
        setDetailError(describeError(failure))
      })
      .finally(() => {
        if (sequence !== detailSequence.current) return
        setDetailLoading(false)
      })
    return () => {
      controller.abort()
    }
  }, [identity, profileId, caseId, requestedEvidenceId, requestedEvidenceNonce])

  // The panel never leaves a request behind when it is unmounted.
  useEffect(
    () => () => {
      detailController.current?.abort()
      detailController.current = null
      listSequence.current += 1
      detailSequence.current += 1
    },
    [],
  )

  const openEvidence = (evidenceId: string): void => {
    if (caseId === null) return
    const sequence = ++detailSequence.current
    detailController.current?.abort()
    const controller = new AbortController()
    detailController.current = controller
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    fetchEvidence(profileId, caseId, evidenceId, 0, 1, controller.signal, identity)
      .then((response) => {
        if (sequence !== detailSequence.current) return
        setDetail(response.evidence[0] ?? null)
      })
      .catch((failure: unknown) => {
        if (sequence !== detailSequence.current || isAbortedError(failure)) return
        setDetailError(describeError(failure))
      })
      .finally(() => {
        if (sequence !== detailSequence.current) return
        setDetailLoading(false)
      })
  }

  const evidenceRows = evidence?.evidence ?? []
  const evidenceTotal = evidence?.total ?? 0

  const profileGaps = useMemo<ResultsProfile['gaps']>(
    () => catalog?.profiles.find((entry) => entry.profileId === profileId)?.gaps ?? [],
    [catalog, profileId],
  )

  return (
    <section className="rr-panel" data-testid="rr-evidence-panel">
      <div className="rr-panel-head">
        <h2 className="rr-panel-title">证据与缺口</h2>
        <span className="rr-panel-note">
          证据按分栏与样本归档，不按策略臂或交易日归档；短证据 ID 不跨样本复用。
        </span>
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">来源</h3>
        {catalog === null ? (
          <div className="rr-empty">尚未读取来源清单。</div>
        ) : catalog.sources.length === 0 ? (
          <div className="rr-empty">来源清单为空。</div>
        ) : (
          <div className="rr-table-wrap">
            <div className="rr-table-caption">已接受来源（{catalog.sources.length} 个）</div>
            <table className="ant-table" data-testid="rr-sources-table">
              <thead>
                <tr>
                  <th>sourceId</th>
                  <th>资格</th>
                  <th>收据路径</th>
                  <th>收据 SHA256</th>
                  <th>manifest SHA256</th>
                  <th>SUMS SHA256</th>
                </tr>
              </thead>
              <tbody>
                {catalog.sources.map((source) => (
                  <tr key={source.sourceId}>
                    <td>{source.sourceId}</td>
                    <td>{source.qualification}</td>
                    <td className="rr-mono">{source.receiptPath}</td>
                    <td className="rr-mono">{source.receiptSha256}</td>
                    <td className="rr-mono">{source.manifestSha256}</td>
                    <td className="rr-mono">{source.sumsSha256}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">缺口</h3>
        {profileGaps.length === 0 && (arm?.gaps.length ?? 0) === 0 ? (
          <div className="rr-empty" data-testid="rr-gaps-empty">
            该分栏与该策略臂没有登记的缺口。
          </div>
        ) : (
          <div data-testid="rr-gaps">
            {[...profileGaps, ...(arm?.gaps ?? [])].map((gap, index) => (
              <div
                key={`${gap.id}-${gap.axis}-${index}`}
                className={`rr-gap${gap.status === 'BLOCKED' ? ' rr-gap-blocked' : ''}${
                  gap.status === 'NOT_APPLICABLE' ? ' rr-gap-not-applicable' : ''
                }`}
                data-testid="rr-gap"
                data-gap-status={gap.status}
              >
                <div className="rr-gap-head">
                  <strong>{gap.id}</strong>
                  <span className="rr-tag">{gap.axis}</span>
                  <span className={`rr-tag${gap.status === 'BLOCKED' ? ' rr-tag-block' : ''}`}>{gap.status}</span>
                  {gap.count !== null ? <span className="rr-tag">计数 {gap.count}</span> : null}
                  {gap.denominator !== null ? <span className="rr-tag">分母 {gap.denominator}</span> : null}
                </div>
                <p className="rr-gap-message">{gap.message}</p>
                {gap.sourceRefs.length > 0 ? (
                  <div className="rr-mono" style={{ color: '#64748b', marginTop: 4 }}>
                    证据引用：{gap.sourceRefs.join('、')}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rr-section">
        <div className="rr-panel-head">
          <h3 className="rr-panel-title-sm">证据清单</h3>
          <span className="rr-panel-note">
            {profileId} / {caseId ?? '（未选定样本）'}
          </span>
        </div>
        {error !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-evidence-error">
            读取失败：{error}
          </div>
        ) : caseId === null ? (
          <div className="rr-empty">尚未选定样本，无法读取证据。</div>
        ) : loading && evidence === null ? (
          <div className="rr-empty">正在读取证据…</div>
        ) : evidenceTotal === 0 ? (
          <div className="rr-empty" data-testid="rr-evidence-empty">
            该样本没有证据记录。
          </div>
        ) : (
          <>
            <div className="rr-table-wrap">
              <div className="rr-table-caption">
                证据（当前共 {evidenceTotal} 条，本页 {evidenceRows.length} 条）
              </div>
              <table className="ant-table" data-testid="rr-evidence-table">
                <thead>
                  <tr>
                    <th>证据 ID</th>
                    <th>来源</th>
                    <th>文件</th>
                    <th>格式</th>
                    <th>定位</th>
                    <th>口径</th>
                    <th>观测/可用时间</th>
                  </tr>
                </thead>
                <tbody>
                  {evidenceRows.map((entry) => (
                    <tr key={entry.id} data-testid="rr-evidence-row">
                      <td>
                        <button
                          type="button"
                          className="rr-link"
                          data-testid={`rr-evidence-open-${entry.id}`}
                          onClick={() => {
                            openEvidence(entry.id)
                          }}
                        >
                          {entry.id}
                        </button>
                      </td>
                      <td>{entry.sourceId}</td>
                      <td className="rr-mono">{entry.path}</td>
                      <td>{entry.format}</td>
                      <td className="rr-mono">
                        {entry.pointer === '' ? '（文档根）' : entry.pointer}
                        {entry.recordIndex === null ? '' : ` · 记录 #${entry.recordIndex}`}
                      </td>
                      <td>{classificationText(entry.classification)}</td>
                      <td className="rr-nowrap">
                        {entry.observedAt ?? '无观测时间'} / {entry.availableAt ?? '无可用时间'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rr-paging">
              <span data-testid="rr-evidence-page-label">
                第 {offset + 1} – {offset + evidenceRows.length} 条 / 共 {evidenceTotal} 条
              </span>
              <span className="rr-paging-spacer" />
              <button
                type="button"
                className="rr-action"
                data-testid="rr-evidence-prev"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                上一页
              </button>
              <button
                type="button"
                className="rr-action"
                data-testid="rr-evidence-next"
                disabled={evidence === null || evidence.nextOffset === null}
                onClick={() => setOffset(evidence?.nextOffset ?? offset)}
              >
                下一页
              </button>
            </div>
          </>
        )}

        {detailError !== null ? (
          <div className="rr-empty rr-unknown" data-testid="rr-evidence-detail-error">
            读取证据详情失败：{detailError}
          </div>
        ) : detailLoading ? (
          <div className="rr-empty">正在读取证据详情…</div>
        ) : detail === null ? null : (
          <div className="rr-evidence-detail" data-testid="rr-evidence-detail" data-evidence-id={detail.id}>
            <dl>
              <dt>证据 ID</dt>
              <dd>{detail.id}</dd>
              <dt>来源文件</dt>
              <dd className="rr-mono">
                {detail.sourceId} · {detail.path}
              </dd>
              <dt>文件 SHA256</dt>
              <dd className="rr-mono">{detail.fileSha256}</dd>
              <dt>记录格式</dt>
              <dd>{detail.format}</dd>
              <dt>JSON 指针</dt>
              <dd className="rr-mono">{detail.pointer === '' ? '（文档根）' : detail.pointer}</dd>
              <dt>JSONL 记录号</dt>
              <dd className="rr-mono">
                {detail.recordIndex === null ? '不适用（JSON 文档）' : `0 基记录号 ${detail.recordIndex}`}
              </dd>
              <dt>口径</dt>
              <dd>{classificationText(detail.classification)}</dd>
              <dt>观测时间</dt>
              <dd>{detail.observedAt ?? '源中无观测时间'}</dd>
              <dt>可用时间</dt>
              <dd>{detail.availableAt ?? '源中无可用时间'}</dd>
              <dt>作用</dt>
              <dd>{detail.role}</dd>
              <dt>备注</dt>
              <dd>{detail.note === '' ? '无' : detail.note}</dd>
            </dl>
          </div>
        )}
      </div>

      {profileResponse !== null ? (
        <div className="rr-section">
          <h3 className="rr-panel-title-sm">本次读取的身份</h3>
          <div className="rr-kv">
            <span className="rr-kv-item">
              <span className="rr-kv-key">分栏</span>
              {profileResponse.profile.profileId}
            </span>
            <span className="rr-kv-item">
              <span className="rr-kv-key">样本</span>
              {profileResponse.case.caseId}
            </span>
            <span className="rr-kv-item">
              <span className="rr-kv-key">证据归属</span>
              证据按分栏/样本，不按策略臂或交易日
            </span>
          </div>
        </div>
      ) : null}
    </section>
  )
}
