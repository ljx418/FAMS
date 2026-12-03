/**
 * LEADER-RESULTS-UI-20261115 — the overview of the selected arm.
 *
 * The overview shows the accepted summary metrics of the arm exactly as they are sealed, the
 * passive risk tolerance grid of the same curve, and the runtime permissions of the read-only
 * API. It never derives a new performance figure and never upgrades a qualification.
 */

import type {
  ResultsArmOverview,
  ResultsHealthResponse,
  ResultsIdentity,
  ResultsProfile,
  ResultsProfileResponse,
} from '../../../../backend/src/research/equity-leader-grid-backtest/results-product/contracts'
import {
  classificationText,
  formatExactValue,
  statusText,
} from '../../services/researchResultsService'

/** The properties of this component. */
export interface ResearchOverviewProps {
  identity: ResultsIdentity | null
  health: ResultsHealthResponse | null
  profileResponse: ResultsProfileResponse | null
  arm: ResultsArmOverview | null
  catalogProfile: ResultsProfile | null
  onOpenEvidence: (evidenceId: string) => void
}

/** The permission names of the read-only API. */
const PERMISSION_LABELS: { key: keyof ResultsHealthResponse['permissions']; label: string }[] = [
  { key: 'productionDatabase', label: '生产数据库' },
  { key: 'productionService', label: '生产服务' },
  { key: 'scheduler', label: '定时任务' },
  { key: 'mcp', label: 'MCP' },
  { key: 'orders', label: '订单' },
  { key: 'capital', label: '资金' },
  { key: 'deployment', label: '部署' },
]

/** The overview panel. */
export function ResearchOverview({
  identity,
  health,
  profileResponse,
  arm,
  catalogProfile,
  onOpenEvidence,
}: ResearchOverviewProps): JSX.Element {
  return (
    <section className="rr-panel" data-testid="rr-overview-panel">
      <div className="rr-panel-head">
        <h2 className="rr-panel-title">概览与风险容忍</h2>
        <span className="rr-panel-note">全部数值来自封存读模型；页面只做单位与字面格式化。</span>
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">只读接口的运行身份与权限</h3>
        {identity === null || health === null ? (
          <div className="rr-empty">尚未完成健康探测。</div>
        ) : (
          <>
            <div className="rr-table-wrap">
              <div className="rr-table-caption">封存包身份（所有响应必须与此处一致）</div>
              <table className="ant-table" data-testid="rr-identity-table">
                <thead>
                  <tr>
                    <th>项目</th>
                    <th>值</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>协议版本</td>
                    <td className="rr-mono">{health.schemaVersion}</td>
                  </tr>
                  <tr>
                    <td>总合同 SHA256</td>
                    <td className="rr-mono">{identity.contractSha256}</td>
                  </tr>
                  <tr>
                    <td>共享 Schema SHA256</td>
                    <td className="rr-mono">{identity.schemaSha256}</td>
                  </tr>
                  <tr>
                    <td>输入清单 SHA256</td>
                    <td className="rr-mono">{identity.inputManifestSha256}</td>
                  </tr>
                  <tr>
                    <td>封存包 manifest SHA256</td>
                    <td className="rr-mono">{identity.packetManifestSha256}</td>
                  </tr>
                  <tr>
                    <td>实际构建产物 SHA256</td>
                    <td className="rr-mono">{health.buildSha256 ?? '本次只提供接口，未绑定构建产物'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="rr-table-wrap" style={{ marginTop: 12 }}>
              <div className="rr-table-caption">权限（全部为否）</div>
              <table className="ant-table" data-testid="rr-permissions-table">
                <thead>
                  <tr>
                    <th>权限</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {PERMISSION_LABELS.map((permission) => (
                    <tr key={permission.key}>
                      <td>{permission.label}</td>
                      <td data-testid={`rr-permission-${permission.key}`}>
                        {health.permissions[permission.key] ? '是' : '否'}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>只读接口</td>
                    <td>{health.onlyReadonly ? '是' : '否'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">本臂汇总指标（原样展示）</h3>
        {arm === null ? (
          <div className="rr-empty">尚未选定策略臂。</div>
        ) : arm.summary.length === 0 ? (
          <div className="rr-empty">该策略臂没有汇总指标。</div>
        ) : (
          <div className="rr-table-wrap">
            <div className="rr-table-caption">汇总指标（{arm.summary.length} 项）</div>
            <table className="ant-table" data-testid="rr-summary-table">
              <thead>
                <tr>
                  <th>指标</th>
                  <th>数值</th>
                  <th>单位</th>
                  <th>状态</th>
                  <th>口径</th>
                </tr>
              </thead>
              <tbody>
                {arm.summary.map((metric) => {
                  const display = formatExactValue(metric.value, metric.unit)
                  return (
                    <tr key={metric.key} data-testid={`rr-metric-${metric.key}`}>
                      <td>
                        {metric.label}
                        <div className="rr-mono" style={{ color: '#64748b' }}>
                          {metric.key}
                        </div>
                      </td>
                      <td title={display.title} className={display.known ? 'rr-known-zero' : 'rr-unknown'}>
                        {display.text}
                      </td>
                      <td>{metric.unit}</td>
                      <td>
                        {statusText(metric.status)} · {classificationText(metric.classification)}
                      </td>
                      <td>
                        {metric.note}
                        {metric.sourceRefs.length > 0 ? (
                          <div className="rr-kv">
                            <span className="rr-kv-item">
                              <span className="rr-kv-key">证据</span>
                              {metric.sourceRefs.map((ref) => (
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
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">被动风险容忍九格</h3>
        <p className="rr-chart-note" style={{ marginTop: 0 }}>
          这九格是同一条已接受曲线上的被动标签，不是调整风险政策后的收益回测，也不代表任何收益提升研究已经完成。
        </p>
        {arm === null ? (
          <div className="rr-empty">尚未选定策略臂。</div>
        ) : arm.riskLabels.length === 0 ? (
          <div className="rr-empty" data-testid="rr-risk-empty">
            该策略臂没有被动风险标签记录。
          </div>
        ) : (
          <div className="rr-risk-grid" data-testid="rr-risk-grid">
            {arm.riskLabels.map((label) => (
              <div
                key={`${label.drawdownLimitPpm}-${label.underwaterLimitSessions}`}
                className={`rr-risk-cell${label.label === 'FAIL' ? ' rr-risk-cell-fail' : ''}`}
                data-testid={`rr-risk-cell-${label.drawdownLimitPpm}-${label.underwaterLimitSessions}`}
              >
                <span className="rr-risk-cell-head">
                  回撤容忍 {label.drawdownLimitPpm / 10000}% × 水下 {label.underwaterLimitSessions} 个交易日
                </span>
                <div className="rr-risk-cell-value">
                  {label.label === 'FAIL' ? '未通过' : label.label === 'PASS' ? '通过' : label.label}
                </div>
                <div className="rr-risk-cell-reason">{label.reason}</div>
                <div className="rr-risk-cell-reason">口径：{label.interpretation}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rr-section">
        <h3 className="rr-panel-title-sm">分栏与样本说明</h3>
        {catalogProfile === null || profileResponse === null ? (
          <div className="rr-empty">尚未读取分栏说明。</div>
        ) : (
          <>
            <p className="rr-chart-note" style={{ marginTop: 0 }}>{catalogProfile.description}</p>
            <div className="rr-kv">
              <span className="rr-kv-item">
                <span className="rr-kv-key">分栏</span>
                {catalogProfile.profileId}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">样本</span>
                {profileResponse.case.caseId}（{profileResponse.case.label}）
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">窗口依据</span>
                {profileResponse.case.window.basis}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">可交易标的数</span>
                {catalogProfile.observableCount ?? '无证据'}
              </span>
              <span className="rr-kv-item">
                <span className="rr-kv-key">正式数据/PIT/alpha/前瞻/生产</span>
                {catalogProfile.formalDataReady ? '是' : '否'} /{' '}
                {catalogProfile.pitQualified ? '是' : '否'} / {catalogProfile.alphaQualified ? '是' : '否'} /{' '}
                {catalogProfile.forwardEvidence ? '是' : '否'} / {catalogProfile.productionEligible ? '是' : '否'}
              </span>
            </div>
            {arm !== null && arm.gaps.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                {arm.gaps.map((gap) => (
                  <div
                    key={`${gap.id}-${gap.axis}`}
                    className={`rr-gap${gap.status === 'BLOCKED' ? ' rr-gap-blocked' : ''}${
                      gap.status === 'NOT_APPLICABLE' ? ' rr-gap-not-applicable' : ''
                    }`}
                  >
                    <div className="rr-gap-head">
                      <strong>{gap.id}</strong>
                      <span className="rr-tag">{gap.axis}</span>
                      <span className="rr-tag rr-tag-warn">{gap.status}</span>
                      {gap.count !== null ? <span className="rr-tag">计数 {gap.count}</span> : null}
                      {gap.denominator !== null ? <span className="rr-tag">分母 {gap.denominator}</span> : null}
                    </div>
                    <p className="rr-gap-message">{gap.message}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
