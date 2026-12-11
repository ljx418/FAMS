import { Alert, Button, Space } from 'antd'
import { useNavigate } from 'react-router-dom'

export const isQQQAppIsolation = () => import.meta.env.VITE_QQQ_APP_ISOLATED === '1'
export const isQQQAppPath = (path: string) => ['/strategy-research/us-index', '/research-development'].includes(path)

export function ResearchScopeNotice() {
  const navigate = useNavigate()
  return <section aria-label="开发研究入口" className="mx-auto max-w-3xl py-8">
    <h1 className="mb-5 text-2xl font-semibold text-slate-950">FAMS 策略研究工作台</h1>
    <Alert showIcon type="info" message="美股指数研究开发验收" description="从主导航的「仓位策略 → 3.2 策略研究 → 美股指数研究」进入。此开发实例不连接资产、仓位、交易或服务控制。" />
    <Space className="mt-6"><Button type="primary" onClick={() => navigate('/strategy-research/us-index')}>打开美股指数研究</Button></Space>
  </section>
}
