import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  List,
  Modal,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd'
import type { TableColumnsType } from 'antd'
import {
  CheckCircleOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons'
import {
  ResearchApiError,
  researchDividendLowVolV2Api,
  type FixedWindowMetric,
  type OverlayDecision,
  type ResearchArtifact,
  type ResearchRun,
  type ResearchSpec,
} from '../services/researchDividendLowVolV2Service'

const { Title, Paragraph, Text } = Typography

function pct(value: number, digits = 3) {
  return `${value.toFixed(digits)}%`
}

function pp(value: number, digits = 3) {
  return `${value.toFixed(digits)} pp`
}

function money(value: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 }).format(value)
}

const fixedColumns: TableColumnsType<FixedWindowMetric> = [
  { title: '方案', dataIndex: 'scheme', fixed: 'left' as const, width: 72 },
  { title: '核心/卫星', render: (_: unknown, row: FixedWindowMetric) => `${Math.round(row.coreRatio * 100)}/${Math.round((1 - row.coreRatio) * 100)}`, width: 100 },
  { title: '期末资产', dataIndex: 'endingEquityCny', render: money, width: 130 },
  { title: '总回报', dataIndex: 'totalReturnPct', render: (value: number) => pct(value), width: 100 },
  { title: 'CAGR', dataIndex: 'cagrPct', render: (value: number) => pct(value), width: 95 },
  { title: '最大回撤', dataIndex: 'maxDrawdownPct', render: (value: number) => pct(value), width: 105 },
  { title: '年化波动', dataIndex: 'annualizedVolatilityPct', render: (value: number) => pct(value), width: 105 },
  { title: 'Sharpe', dataIndex: 'sharpe', render: (value: number | null) => value === null ? '—' : value.toFixed(3), width: 90 },
  { title: 'Sortino', dataIndex: 'sortino', render: (value: number | null) => value === null ? '—' : value.toFixed(3), width: 90 },
  { title: 'Calmar', dataIndex: 'calmar', render: (value: number | null) => value === null ? '—' : value.toFixed(3), width: 90 },
  { title: '交易数', dataIndex: 'tradeCount', width: 80 },
  { title: '手续费', dataIndex: 'totalFeesCny', render: money, width: 115 },
]

const decisionColumns: TableColumnsType<OverlayDecision> = [
  { title: '方案', dataIndex: 'scheme', fixed: 'left' as const, width: 72 },
  { title: '胜过 H0', render: (_: unknown, row: OverlayDecision) => `${row.beatH0Count}/${row.evaluationWindowCount}`, width: 95 },
  { title: '胜率', dataIndex: 'beatRatePct', render: (value: number) => pct(value), width: 85 },
  { title: '中位超额', dataIndex: 'medianExcessTotalReturnPctPoints', render: (value: number) => pp(value), width: 110 },
  { title: '回撤改善', dataIndex: 'medianMaxDrawdownImprovementPctPoints', render: (value: number) => pp(value), width: 110 },
  { title: 'CAGR 让渡', dataIndex: 'medianCagrGiveUpPctPoints', render: (value: number) => pp(value), width: 110 },
  { title: '年化换手', dataIndex: 'medianAnnualizedTurnoverPct', render: (value: number) => pct(value), width: 110 },
  { title: '收益增强', render: (_: unknown, row: OverlayDecision) => <Tag color={row.earningsEnhanced.pass ? 'success' : 'error'}>{row.earningsEnhanced.pass ? '通过' : '未通过'}</Tag>, width: 100 },
  { title: '风险控制', render: (_: unknown, row: OverlayDecision) => <Tag color={row.riskControlled.pass ? 'success' : 'warning'}>{row.riskControlled.pass ? '通过' : 'FAIL-CLOSED'}</Tag>, width: 115 },
]

const runStatusColor: Record<ResearchRun['status'], string> = {
  queued: 'default',
  running: 'processing',
  completed: 'success',
  failed: 'error',
}

export default function ResearchDividendLowVolV2() {
  const [spec, setSpec] = useState<ResearchSpec | null>(null)
  const [runs, setRuns] = useState<ResearchRun[]>([])
  const [activeRun, setActiveRun] = useState<ResearchRun | null>(null)
  const [artifacts, setArtifacts] = useState<ResearchArtifact[]>([])
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verification, setVerification] = useState<{ verified: boolean; checkedArtifactCount: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [artifactPreview, setArtifactPreview] = useState<{ title: string; content: string } | null>(null)

  const refreshRuns = useCallback(async (signal?: AbortSignal) => {
    const result = await researchDividendLowVolV2Api.listRuns(signal)
    setRuns(result.runs)
    return result.runs
  }, [])

  const loadArtifacts = useCallback(async (jobId: string, signal?: AbortSignal) => {
    const result = await researchDividendLowVolV2Api.listArtifacts(jobId, signal)
    setArtifacts(result.artifacts)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      researchDividendLowVolV2Api.getSpec(controller.signal),
      researchDividendLowVolV2Api.listRuns(controller.signal),
    ]).then(([loadedSpec, runList]) => {
      setSpec(loadedSpec)
      setRuns(runList.runs)
      const latest = runList.runs[0]
      if (latest) {
        setActiveRun(latest)
        if (latest.status === 'completed') void loadArtifacts(latest.jobId, controller.signal)
      }
    }).catch((caught: unknown) => {
      if ((caught as Error).name !== 'AbortError') setError(caught instanceof Error ? caught.message : '研究证据加载失败')
    }).finally(() => setLoading(false))
    return () => controller.abort()
  }, [loadArtifacts])

  useEffect(() => {
    if (!activeRun || (activeRun.status !== 'queued' && activeRun.status !== 'running')) return
    const controller = new AbortController()
    let timer: number | undefined
    const poll = async () => {
      try {
        const next = await researchDividendLowVolV2Api.getRun(activeRun.jobId, controller.signal)
        setActiveRun(next)
        if (next.status === 'queued' || next.status === 'running') {
          timer = window.setTimeout(() => void poll(), 1500)
          return
        }
        await refreshRuns(controller.signal)
        if (next.status === 'completed') await loadArtifacts(next.jobId, controller.signal)
      } catch (caught) {
        if ((caught as Error).name !== 'AbortError') setError(caught instanceof Error ? caught.message : '轮询研究作业失败')
      }
    }
    timer = window.setTimeout(() => void poll(), 600)
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [activeRun, loadArtifacts, refreshRuns])

  const startRun = async () => {
    setStarting(true)
    setError(null)
    setVerification(null)
    setArtifacts([])
    try {
      const job = await researchDividendLowVolV2Api.startRun()
      setActiveRun(job)
      setRuns((current) => [job, ...current.filter((item) => item.jobId !== job.jobId)])
    } catch (caught) {
      const message = caught instanceof ResearchApiError && caught.code === 'BUSY'
        ? '已有隔离回测正在运行，请等待其完成。'
        : caught instanceof Error ? caught.message : '启动隔离回测失败'
      setError(message)
    } finally {
      setStarting(false)
    }
  }

  const selectRun = async (run: ResearchRun) => {
    setActiveRun(run)
    setArtifacts([])
    setVerification(null)
    if (run.status === 'completed') {
      try {
        await loadArtifacts(run.jobId)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : '产物列表加载失败')
      }
    }
  }

  const verify = async () => {
    if (!activeRun) return
    setVerifying(true)
    setError(null)
    try {
      const result = await researchDividendLowVolV2Api.verifyArtifacts(activeRun.jobId)
      setVerification({ verified: result.verified, checkedArtifactCount: result.checkedArtifactCount })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '产物校验失败')
    } finally {
      setVerifying(false)
    }
  }

  const previewArtifact = async (artifact: ResearchArtifact) => {
    if (!activeRun) return
    setError(null)
    try {
      const result = await researchDividendLowVolV2Api.getArtifact(activeRun.jobId, artifact.artifactId)
      setArtifactPreview({
        title: artifact.fileName,
        content: typeof result.content === 'string' ? result.content : JSON.stringify(result.content, null, 2),
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '产物读取失败')
    }
  }

  const runBusy = activeRun?.status === 'queued' || activeRun?.status === 'running'
  const boundaryText = useMemo(() => '不解锁正式交易 · 不自动交易 · 不创建订单 · 不写数据库 · 不调用券商 API', [])

  if (loading) {
    return <div className="flex min-h-[50vh] items-center justify-center" aria-live="polite"><Spin size="large" tip="加载冻结研究证据" /></div>
  }

  if (!spec) {
    return <Alert type="error" showIcon message="无法加载红利低波验证证据" description={error || '请确认只读研究服务可用。'} />
  }

  return (
    <main className="mx-auto max-w-[1500px] space-y-5" aria-labelledby="dividend-low-vol-v2-title">
      <section className="rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-6 text-white shadow-lg md:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-4xl">
            <Tag color="gold">Stage 4: pass_with_gates</Tag>
            <Title id="dividend-low-vol-v2-title" level={1} className="!mb-2 !mt-4 !text-white">红利低波验证</Title>
            <Paragraph className="!mb-3 !text-base !leading-7 !text-slate-200">
              这是冻结研究的只读产品入口。H1/H2/H3 在预冻结 holdout 和 final-test 中均未通过；当前证据不能支持“收益增强”或“零成本持有已验证”的承诺。
            </Paragraph>
            <Text className="!text-slate-300"><SafetyCertificateOutlined className="mr-2" />{boundaryText}</Text>
          </div>
          <Button
            type="primary"
            size="large"
            icon={<ExperimentOutlined />}
            loading={starting}
            disabled={runBusy}
            onClick={() => void startRun()}
            aria-label="启动冻结 Stage 4 隔离回测"
          >
            {runBusy ? '隔离回测运行中' : '启动隔离回测'}
          </Button>
        </div>
      </section>

      {error && <Alert type="error" showIcon closable onClose={() => setError(null)} message="研究服务错误" description={error} role="alert" />}

      <Alert
        type="warning"
        showIcon
        message="证据结论：所有波动方案均未通过"
        description="收益增强路线的胜率与中位超额未达标；风险控制路线因缺少预注册数值换手上限而 fail-closed。不要只挑选表现较好的切片或参数。"
      />

      <Card title="固定窗：完整历史与最近五年（全部 H0-H3）">
        <Title level={4}>完整可得历史</Title>
        <Table<FixedWindowMetric> rowKey={(row) => `full-${row.scheme}`} size="small" pagination={false} columns={fixedColumns} dataSource={spec.fixedWindows.fullHistory} scroll={{ x: 1250 }} />
        <Title level={4} className="!mt-6">最近五年</Title>
        <Table<FixedWindowMetric> rowKey={(row) => `recent-${row.scheme}`} size="small" pagination={false} columns={fixedColumns} dataSource={spec.fixedWindows.recentFiveYear} scroll={{ x: 1250 }} />
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="预冻结非重叠 holdout（5 窗）">
          <Paragraph>收益增强门槛：胜过 H0 的窗口比例 ≥ 60%，且中位净超额 &gt; 0。</Paragraph>
          <Table<OverlayDecision> rowKey="scheme" size="small" pagination={false} columns={decisionColumns} dataSource={spec.mechanicalAcceptance.primaryHoldout.decisions} scroll={{ x: 980 }} />
        </Card>
        <Card title="final-test 年度窗（3 窗）">
          <Paragraph>2024、2025、2026 partial 单独判定；2022–2023 validation 不冒充 final test。</Paragraph>
          <Table<OverlayDecision> rowKey="scheme" size="small" pagination={false} columns={decisionColumns} dataSource={spec.mechanicalAcceptance.finalTestAnnualWindows.decisions} scroll={{ x: 980 }} />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="数据源与指数语义">
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="512890">腾讯 qfq 总回报代理；不是 raw 价格 + 现金分红实收账本</Descriptions.Item>
            <Descriptions.Item label="H00300">官方沪深 300 全收益指数；仅作背景，不可直接交易</Descriptions.Item>
            <Descriptions.Item label="H20269">官方中证红利低波动全收益指数；总回报比较使用它</Descriptions.Item>
            <Descriptions.Item label="H30269">官方中证红利低波动价格指数；不得称为全收益指数</Descriptions.Item>
          </Descriptions>
        </Card>
        <Card title="复权、费用与成交口径">
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="初始资金">100,000 元</Descriptions.Item>
            <Descriptions.Item label="费用">每笔 max(10 元, 成交额 × 0.0005)</Descriptions.Item>
            <Descriptions.Item label="税费">ETF 无印花税；不得套用 A 股股票税费</Descriptions.Item>
            <Descriptions.Item label="成交">收盘后信号，下一交易日开盘；100 份整手</Descriptions.Item>
            <Descriptions.Item label="期末">不强制平仓</Descriptions.Item>
          </Descriptions>
        </Card>
      </div>

      <Card title="资本回收三口径">
        <div className="grid gap-4 md:grid-cols-3">
          <Alert type="info" showIcon message="交易降本 / internal recovery" description="已实现交易净盈亏可观察；卖出返还的本金绝不计入成本回收。现金股息部分仍不可观察。" />
          <Alert type="warning" showIcon message="现金股息 / cash distributed recovery" description="not_observable：qfq 已嵌入分配，缺少逐笔金额、除权日、支付日与税费事件。" />
          <Alert type="error" showIcon message="经济回本 / zero-cost target" description="blocked：缺少完整现金股息与资本回收事件，不能宣称剩余核心仓已实现零成本。" />
        </div>
      </Card>

      <Card title="限制、失效风险与可证伪条件">
        <List
          size="small"
          dataSource={[
            ...spec.blockers.map((item) => `${item.id}: ${item.status} — ${item.effect}`),
            'qfq 历史可能因供应商复权修订而变化；同模式第二数据源仍缺失。',
            'ETF 与指数存在跟踪差、价差和市场冲击；官方指数收益不是可执行收益。',
            '新预注册、非重叠样本若同时达到 ≥60% 胜率与正中位净超额，将证伪当前收益增强拒绝结论。',
            '风险控制若要通过，必须先冻结数值化换手上限，并同时满足回撤改善 ≥2pp、CAGR 让渡 ≤0.5pp。',
          ]}
          renderItem={(item) => <List.Item><Text>{item}</Text></List.Item>}
        />
      </Card>

      <Card
        title="隔离回测作业与产物"
        extra={<Button icon={<ReloadOutlined />} onClick={() => void refreshRuns()} aria-label="刷新作业列表">刷新</Button>}
      >
        {runs.length === 0 ? <Empty description="尚无隔离回测作业" /> : (
          <div className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
            <List
              bordered
              dataSource={runs}
              renderItem={(run) => (
                <List.Item
                  className={activeRun?.jobId === run.jobId ? 'bg-blue-50' : ''}
                  actions={[<Button key="select" type="link" onClick={() => void selectRun(run)}>查看</Button>]}
                >
                  <List.Item.Meta
                    title={<Space><Tag color={runStatusColor[run.status]}>{run.status}</Tag><Text code>{run.jobId.slice(0, 22)}…</Text></Space>}
                    description={new Date(run.createdAt).toLocaleString('zh-CN')}
                  />
                </List.Item>
              )}
            />
            <section aria-live="polite">
              {!activeRun ? <Empty description="请选择作业" /> : (
                <Space direction="vertical" size="middle" className="w-full">
                  <Descriptions size="small" bordered column={1}>
                    <Descriptions.Item label="jobId"><Text code copyable>{activeRun.jobId}</Text></Descriptions.Item>
                    <Descriptions.Item label="状态"><Tag color={runStatusColor[activeRun.status]}>{activeRun.status}</Tag></Descriptions.Item>
                    <Descriptions.Item label="失败原因">{activeRun.failure ? `${activeRun.failure.code}: ${activeRun.failure.message}` : '—'}</Descriptions.Item>
                  </Descriptions>
                  {activeRun.status === 'completed' && (
                    <Button icon={<CheckCircleOutlined />} loading={verifying} onClick={() => void verify()}>验证全部 SHA-256</Button>
                  )}
                  {verification && <Alert type={verification.verified ? 'success' : 'error'} showIcon message={verification.verified ? `校验通过：${verification.checkedArtifactCount} 项` : '校验失败'} />}
                  {activeRun.status === 'completed' && artifacts.length === 0 ? <Empty description="产物列表为空" /> : (
                    <List
                      size="small"
                      bordered
                      dataSource={artifacts}
                      renderItem={(artifact) => (
                        <List.Item actions={[<Button key="preview" icon={<FileSearchOutlined />} type="link" onClick={() => void previewArtifact(artifact)}>读取</Button>]}> 
                          <List.Item.Meta title={artifact.fileName} description={`${artifact.sizeBytes.toLocaleString()} bytes · SHA-256 ${artifact.sha256.slice(0, 16)}…`} />
                        </List.Item>
                      )}
                    />
                  )}
                </Space>
              )}
            </section>
          </div>
        )}
      </Card>

      <Modal open={artifactPreview !== null} title={artifactPreview?.title} width="min(1000px, 92vw)" footer={null} onCancel={() => setArtifactPreview(null)}>
        <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 text-xs text-slate-100" tabIndex={0}>{artifactPreview?.content}</pre>
      </Modal>
    </main>
  )
}
