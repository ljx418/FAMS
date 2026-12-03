import { ApartmentOutlined, AuditOutlined, BankOutlined, FundProjectionScreenOutlined, RightOutlined } from '@ant-design/icons'
import { Button, Collapse, Tag } from 'antd'
import { useNavigate } from 'react-router-dom'

const stages = [
  {
    key: 'facts',
    icon: <BankOutlined />,
    title: '录入并确认资产事实',
    detail: '资产管理 → 仓位管理',
    path: '/assets',
    state: '入口',
  },
  {
    key: 'assign',
    icon: <ApartmentOutlined />,
    title: '分配账户、仓位与策略',
    detail: '仓位管理 → 投资政策与策略配置',
    path: '/positions',
    state: '配置',
  },
  {
    key: 'advice',
    icon: <FundProjectionScreenOutlined />,
    title: '运行策略并生成建议',
    detail: '行业 ETF 轮动 / 投资组合策略',
    path: '/relative-rotation',
    state: '建议',
  },
  {
    key: 'governance',
    icon: <AuditOutlined />,
    title: '复盘、留档与风险治理',
    detail: '建议复盘 → 交易记录 → 风险告警',
    path: '/backtest?mode=review',
    state: '审计',
  },
]

export function WorkflowOverview() {
  const navigate = useNavigate()
  return (
    <Collapse
      className="fams-workflow-overview"
      defaultActiveKey={window.localStorage.getItem('fams.dashboard.workflow.open') === 'false' ? [] : ['workflow']}
      onChange={(keys) => window.localStorage.setItem('fams.dashboard.workflow.open', String(keys.includes('workflow')))}
      items={[{
        key: 'workflow',
        label: (
          <div className="flex min-w-0 items-center justify-between gap-3 pr-2">
            <div className="min-w-0">
              <div className="font-semibold text-slate-950">投资工作流</div>
              <div className="mt-0.5 truncate text-xs text-slate-500">资产事实 → 策略分配 → 建议生成 → 复盘治理</div>
            </div>
            <Tag color="blue">4 步</Tag>
          </div>
        ),
        children: (
          <div className="grid gap-3 lg:grid-cols-4">
            {stages.map((stage, index) => (
              <div key={stage.key} className="relative min-w-0">
                <Button
                  block
                  className="fams-workflow-node h-auto min-h-[92px] justify-start whitespace-normal px-4 py-3 text-left"
                  onClick={() => navigate(stage.path)}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700">{stage.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-950">
                      {index + 1}. {stage.title}<Tag className="m-0" bordered={false}>{stage.state}</Tag>
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">{stage.detail}</span>
                  </span>
                  <RightOutlined className="shrink-0 text-slate-400" />
                </Button>
              </div>
            ))}
            <div className="lg:col-span-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
              <span>策略运行只生成建议；成交仍由外部券商/支付宝完成并回填。</span>
              <span className="font-medium text-rose-700">ADD / REDUCE / ORDER_CREATE / AUTO_TRADE 均未开放</span>
            </div>
          </div>
        ),
      }]}
    />
  )
}
