import { AuditOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Empty, Spin, Table, Tag } from 'antd'
import axios from 'axios'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

type StrategyEntry = {
  strategyId: string
  displayName: string
  lifecycle: string
  runnable: boolean
  historicalValidation: string
  forwardValidation: string
  blockingReasons?: string[]
}

const routeByStrategy: Record<string, string> = {
  defensive_permanent_portfolio: '/strategy-run/portfolio',
  industry_etf_rotation: '/relative-rotation',
  dividend_low_vol_dynamic: '/dividend-low-vol',
  a_share_industry_leader_c4_shadow: '/strategy-research/equity-grid',
  hk_us_portfolio: '/strategy-research/hk-us',
}

export default function StrategyPromotion() {
  const navigate = useNavigate()
  const [strategies, setStrategies] = useState<StrategyEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await axios.get('/api/v1/investment-workflow/asset-strategies')
      setStrategies(response.data?.strategies || [])
    } catch (requestError) {
      setError(axios.isAxiosError(requestError) ? requestError.response?.data?.error || requestError.message : '策略资格读取失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  const summary = useMemo(() => ({
    runnable: strategies.filter(item => item.runnable).length,
    blocked: strategies.filter(item => !item.runnable).length,
  }), [strategies])

  return (
    <div className="fams-page space-y-5" data-testid="strategy-promotion-page">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="fams-eyebrow"><AuditOutlined /> 资格治理</div>
          <h1 className="fams-page-title mb-0 mt-2">策略晋升复核</h1>
          <p className="fams-body-text mb-0 mt-2">集中核对历史验证、前向验证和阻断原因。复核通过只改变策略生命周期，不会解锁订单或自动交易。</p>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新资格</Button>
      </header>

      <Alert
        showIcon
        type="info"
        message={`当前 ${summary.runnable} 项可进入建议运行，${summary.blocked} 项仍在研究或待补证据`}
        description="先在策略研究形成候选，再在策略回测验证，最后由本页核对资格；未满足门槛的策略不会出现在交易级运行入口。"
      />

      <Card className="fams-card" title="策略资格清单">
        <Spin spinning={loading}>
          {error ? <Alert type="error" showIcon message="无法读取策略资格" description={error} action={<Button onClick={() => void load()}>重试</Button>} /> : (
            <Table
              rowKey="strategyId"
              dataSource={strategies}
              pagination={false}
              scroll={{ x: 920 }}
              locale={{ emptyText: <Empty description="尚无策略目录" /> }}
              columns={[
                { title: '策略', key: 'strategy', render: (_, row) => <div><div className="font-medium text-slate-950">{row.displayName}</div><div className="fams-caption font-mono">{row.strategyId}</div></div> },
                { title: '生命周期', dataIndex: 'lifecycle', render: value => <Tag>{value}</Tag> },
                { title: '历史验证', dataIndex: 'historicalValidation' },
                { title: '前向验证', dataIndex: 'forwardValidation' },
                { title: '运行资格', dataIndex: 'runnable', render: value => <Tag color={value ? 'success' : 'warning'}>{value ? '可运行' : '未晋升'}</Tag> },
                { title: '阻断原因', dataIndex: 'blockingReasons', render: value => Array.isArray(value) && value.length ? value.join('；') : '无' },
                { title: '查看', key: 'action', fixed: 'right' as const, render: (_, row) => <Button size="small" onClick={() => navigate(routeByStrategy[row.strategyId] || '/analysis')}>打开详情</Button> },
              ]}
            />
          )}
        </Spin>
      </Card>
    </div>
  )
}
