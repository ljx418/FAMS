import { Alert, Descriptions, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  normalizePortfolioExecutionObservability,
  type NormalizedRiskLeg,
  type PortfolioAdviceObservabilitySource,
  type PortfolioBucket,
  type PriceState,
} from '../../utils/portfolioExecutionObservability'

const BUCKET_LABELS: Record<PortfolioBucket, string> = {
  cash: '现金',
  gold: '黄金',
  bond: '债券',
  equity: '权益',
}

const PRICE_STATE_LABELS: Record<PriceState, string> = {
  stable: '稳定',
  mixed: '震荡',
  neutral: '震荡',
  falling: '下跌',
  stress: '压力',
  blocked: '阻断',
  not_applicable: '不适用',
}

const priceStateColor = (state: PriceState) => ({
  stable: 'green',
  mixed: 'blue',
  neutral: 'blue',
  falling: 'gold',
  stress: 'volcano',
  blocked: 'red',
  not_applicable: 'default',
} as const)[state]

const amount = (value: number | null) => value == null
  ? '研究数据不足'
  : `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`

const multiplier = (value: number | null) => value == null ? '—' : `${value.toFixed(2)}×`

const AllocationSlice = ({ title, weights, tone }: {
  title: string
  weights: Record<PortfolioBucket, number | null>
  tone: 'slate' | 'blue' | 'gold'
}) => {
  const toneClass = tone === 'blue'
    ? 'border-blue-200 bg-blue-50'
    : tone === 'gold'
      ? 'border-amber-200 bg-amber-50'
      : 'border-slate-200 bg-slate-50'
  return (
    <div className={`rounded-lg border p-3 ${toneClass}`}>
      <div className="text-xs font-semibold text-slate-700">{title}</div>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(Object.keys(BUCKET_LABELS) as PortfolioBucket[]).map(bucket => (
          <div key={bucket}>
            <div className="text-xs text-slate-500">{BUCKET_LABELS[bucket]}</div>
            <div className="font-semibold tabular-nums text-slate-950">
              {weights[bucket] == null ? '—' : `${Number(weights[bucket]).toFixed(2)}%`}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PortfolioExecutionObservability({ advice }: { advice: PortfolioAdviceObservabilitySource }) {
  const view = normalizePortfolioExecutionObservability(advice)
  const gate = view.policy?.portfolioDrawdownGate
  const scenarioReview = view.policy?.scenarioReview
  const proposedTradeStressReview = view.policy?.proposedTradeStressReview
  const columns: ColumnsType<NormalizedRiskLeg> = [
    { title: '计划日', dataIndex: 'scheduledDate', width: 110, fixed: 'left' },
    {
      title: '风险标的', key: 'instrument', width: 210,
      render: (_, record) => <div><div className="font-medium text-slate-950">{record.name}</div><div className="font-mono text-xs text-slate-500">{record.symbol}</div></div>,
    },
    {
      title: '价格状态', key: 'priceState', width: 120,
      render: (_, record) => record.inputStatus === 'ready'
        ? <Tag color={priceStateColor(record.priceState)}>{PRICE_STATE_LABELS[record.priceState]}</Tag>
        : <Tag color={record.inputStatus === 'future_pending' ? 'blue' : 'red'}>{record.inputStatus === 'future_pending' ? '到期重算' : '研究数据不足'}</Tag>,
    },
    { title: '硬约束原始额', dataIndex: 'rawApprovedAmount', width: 140, render: amount },
    { title: '价格乘数', dataIndex: 'priceMultiplier', width: 105, render: multiplier },
    { title: '回撤乘数', dataIndex: 'drawdownMultiplier', width: 105, render: multiplier },
    {
      title: '逐笔灾年门禁', key: 'stressGate', width: 180,
      render: (_, record) => record.stressGateStatus === 'missing'
        ? <Tag color="red">证据缺失</Tag>
        : <div>
          <Tag color={record.stressGateStatus === 'passed' ? 'green' : record.stressGateStatus === 'reduced' ? 'gold' : 'red'}>
            {record.stressGateStatus === 'passed' ? '通过' : record.stressGateStatus === 'reduced' ? '已缩额' : '已阻断'}
          </Tag>
          {record.stressBindingScenarioId ? <div className="mt-1 font-mono text-xs text-slate-500">{record.stressBindingScenarioId}</div> : null}
          {record.stressWithheldAmount ? <div className="text-xs text-slate-500">压力截留 {amount(record.stressWithheldAmount)}</div> : null}
          {record.stressApprovalInputHash ? <div className="mt-1 break-all font-mono text-[10px] text-slate-400">腿证据 {record.stressApprovalInputHash}</div> : null}
        </div>,
    },
    {
      title: '最终建议额', key: 'final', width: 150,
      render: (_, record) => record.frozenBySafetyFallback
        ? <div><div className="font-semibold tabular-nums text-red-700">¥0</div><div className="text-xs text-red-700">界面安全冻结</div></div>
        : <span className="font-semibold tabular-nums text-slate-950">{amount(record.finalApprovedAmount)}</span>,
    },
    {
      title: '阻断原因', key: 'blocking', width: 310,
      render: (_, record) => <div><div className="text-sm text-slate-700">{record.reasons.join('；') || '无'}</div>{record.blockingCodes.length ? <div className="mt-1 font-mono text-xs text-slate-500">{record.blockingCodes.join(' · ')}</div> : null}</div>,
    },
    { title: '下次复核', dataIndex: 'nextReviewDate', width: 110, render: value => value || '未生成' },
  ]

  return (
    <section className="mt-4" aria-labelledby="price-aware-execution-title" data-testid="price-aware-execution-observability">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 id="price-aware-execution-title" className="mb-0 text-sm font-semibold text-slate-950">长期目标与价格感知执行</h4>
          <div className="mt-1 text-xs text-slate-500">长期目标决定方向；短期价格与组合回撤只缩减本批金额，不提高硬约束上限，也不会自动下单。</div>
        </div>
        <Space wrap>
          <Tag color="blue">每周最后共同交易日复核</Tag>
          <Tag color={view.policyReady ? 'green' : 'red'}>{view.policyReady ? '研究输入已就绪' : '研究数据不足/暂停风险买入'}</Tag>
          <Tag color={view.transactionPolicyReady ? 'green' : 'gold'}>{view.transactionPolicyReady ? '交易级证据完整' : '仅研究，不得下单'}</Tag>
        </Space>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <AllocationSlice title="当前穿透" weights={view.currentWeights} tone="slate" />
        <AllocationSlice title={`当前阶段${view.stageName ? ` · ${view.stageName}` : ''}`} weights={view.stageWeights} tone="blue" />
        <AllocationSlice title="长期目标" weights={view.terminalWeights} tone="gold" />
      </div>

      {!view.policyReady ? (
        <Alert
          className="mt-3"
          type="error"
          showIcon
          message="研究数据不足/暂停风险买入"
          description="该建议没有完整的价格状态或组合回撤证据。界面按失败关闭处理：风险资产最终建议额显示为0；请补齐数据并重新运行工作流，不能沿用旧金额。"
        />
      ) : (
        <Descriptions className="mt-3" bordered size="small" column={{ xs: 1, md: 2, lg: 4 }}>
          <Descriptions.Item label="回撤状态"><Tag color={Number(gate?.multiplier ?? 0) >= 1 ? 'green' : Number(gate?.multiplier ?? 0) > 0 ? 'gold' : 'red'}>{gate?.state || gate?.status || '未标记'}</Tag></Descriptions.Item>
          <Descriptions.Item label="研究代理组合回撤">{gate?.drawdownPercent == null ? '研究数据不足' : `${Number(gate.drawdownPercent).toFixed(2)}%`}</Descriptions.Item>
          <Descriptions.Item label="组合回撤乘数">{multiplier(gate?.multiplier == null ? null : Number(gate.multiplier))}</Descriptions.Item>
          <Descriptions.Item label="下次复核日">{view.policy?.nextReviewDate || '未生成'}</Descriptions.Item>
          <Descriptions.Item label="研究数据截至">{view.policy?.evaluatedAsOf || '未记录'}</Descriptions.Item>
          <Descriptions.Item label="高水位口径">{gate?.curveBasis === 'actual_cashflow_adjusted_account_nav' ? '真实账户现金流调整净值' : '历史代理回放'}</Descriptions.Item>
          <Descriptions.Item label="交易级回撤证据"><Tag color={gate?.executionQualified ? 'green' : 'gold'}>{gate?.executionQualified ? '合格' : '未具备'}</Tag></Descriptions.Item>
          <Descriptions.Item label="运行模式">研究与人工计划；自动交易锁定</Descriptions.Item>
          <Descriptions.Item label="门禁原因" span={2}>{[...(gate?.reasons || []), ...(gate?.blockingCodes || [])].join('；') || '无组合级阻断'}</Descriptions.Item>
        </Descriptions>
      )}
      <div className="mt-2 text-xs text-slate-500">组合回撤来自当前穿透权重在同源资产桶代理上的历史重放，不等于支付宝账户的真实净值或真实持仓成本回撤。</div>

      <Alert
        className="mt-3"
        type={scenarioReview?.status === 'eligible_for_manual_review' ? 'info' : 'warning'}
        showIcon
        message={!scenarioReview
          ? '极端场景证据缺失'
          : scenarioReview.status === 'eligible_for_manual_review'
            ? '极端场景达到人工评审门槛'
            : '极端场景候选未通过发布线'}
        description={(
          <div>
            <div>场景结果已纳入本次建议证据哈希，但只用于研究和人工复核，自动交易始终锁定。</div>
            {(scenarioReview?.promotionAssessment?.gates || []).length > 0 ? (
              <div className="mt-1">
                {(scenarioReview?.promotionAssessment?.gates || []).map((item, index) => (
                  <span key={`${item.gate || 'gate'}-${index}`} className="mr-3 inline-block">
                    {item.gate}: {Number(item.observed ?? 0).toFixed(2)}（要求{item.required || '—'}）{item.passed ? '✓' : '×'}
                  </span>
                ))}
              </div>
            ) : null}
            {scenarioReview?.approvalInputHash ? <div className="mt-1 break-all font-mono text-xs">证据哈希：{scenarioReview.approvalInputHash}</div> : null}
            {proposedTradeStressReview ? (
              <div className="mt-2">
                逐笔压力门禁：{Number(proposedTradeStressReview.reviewedLegCount || 0)}/{Number(proposedTradeStressReview.buyLegCount || 0)}笔已复核，
                缩额{Number(proposedTradeStressReview.reducedLegCount || 0)}笔，阻断{Number(proposedTradeStressReview.blockedLegCount || 0)}笔。
                {proposedTradeStressReview.approvalInputHash ? <div className="break-all font-mono text-xs">逐笔证据哈希：{proposedTradeStressReview.approvalInputHash}</div> : null}
              </div>
            ) : null}
          </div>
        )}
      />

      <div className="mt-3 grid gap-3 md:grid-cols-2" aria-label="当前风险资产价格状态">
        {(['gold', 'equity'] as const).map(bucket => {
          const priceGate = view.policy?.priceGates?.[bucket]
          const gateReady = priceGate?.inputStatus === 'ready'
            && priceGate?.multiplier != null
            && Number.isFinite(Number(priceGate.multiplier))
            && Number(priceGate.multiplier) >= 0
            && Number(priceGate.multiplier) <= 1
          const state = gateReady && ['stable', 'mixed', 'neutral', 'falling', 'stress', 'blocked'].includes(String(priceGate?.state))
            ? priceGate?.state as PriceState
            : 'blocked'
          return (
            <div key={bucket} className={`rounded-lg border p-3 ${gateReady ? 'border-slate-200 bg-slate-50' : 'border-red-200 bg-red-50'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm text-slate-950">{BUCKET_LABELS[bucket]}当前价格状态</strong>
                <Tag color={gateReady ? priceStateColor(state) : 'red'}>{gateReady ? PRICE_STATE_LABELS[state] : '研究数据不足/暂停风险买入'}</Tag>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <div><div className="text-slate-500">价格乘数</div><div className="mt-1 font-semibold tabular-nums">{gateReady ? multiplier(Number(priceGate?.multiplier)) : '0.00×'}</div></div>
                <div><div className="text-slate-500">距52周高点</div><div className="mt-1 font-semibold tabular-nums">{priceGate?.indicators?.drawdownFrom52WeekHighPercent == null ? '—' : `${Number(priceGate.indicators.drawdownFrom52WeekHighPercent).toFixed(2)}%`}</div></div>
                <div><div className="text-slate-500">证据截至</div><div className="mt-1 font-semibold tabular-nums">{priceGate?.evidenceLastDate || '未记录'}</div></div>
              </div>
              {!gateReady ? <div className="mt-2 text-xs text-red-700">{[...(priceGate?.reasons || []), ...(priceGate?.blockingCodes || [])].join('；') || '缺少合格价格证据。'}</div> : null}
            </div>
          )
        })}
      </div>

      <Table
        className="mt-3"
        aria-label="价格感知风险资产建议"
        rowKey="id"
        size="small"
        pagination={false}
        scroll={{ x: 1540, y: 360 }}
        dataSource={view.riskLegs}
        columns={columns}
        locale={{ emptyText: '当前计划没有风险资产买入建议。' }}
      />
      <Alert
        className="mt-3"
        type="warning"
        showIcon
        message="执行边界"
        description="最终建议额仅为本次人工计划的复核上限；未来计划日不会复用今天的信号，缺失或过期数据一律暂停风险买入。页面不会创建、发送或确认任何订单。"
      />
    </section>
  )
}

