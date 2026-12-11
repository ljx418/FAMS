import { LoadingOutlined } from '@ant-design/icons'
import { Button, Modal, Space, Tag } from 'antd'
import { useEffect, useState } from 'react'

type PageLoadNoticeProps = {
  active: boolean
  title: string
  description: string
  cachedAsOf?: string | null
  onRetry?: () => void
}

export function PageLoadNotice({ active, title, description, cachedAsOf, onRetry }: PageLoadNoticeProps) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!active) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), 800)
    return () => window.clearTimeout(timer)
  }, [active])

  return (
    <Modal
      open={visible && active}
      title={<Space><LoadingOutlined className="text-blue-700" /><span>{title}</span></Space>}
      footer={(
        <Space>
          <Button onClick={() => setVisible(false)}>在后台继续</Button>
          {onRetry ? <Button onClick={onRetry}>重新请求</Button> : null}
        </Space>
      )}
      closable
      maskClosable={false}
      onCancel={() => setVisible(false)}
      width={500}
      wrapClassName="fams-page-load-notice-wrap"
    >
      <div className="space-y-3 py-2 text-sm leading-6 text-slate-600">
        <p className="m-0">{description}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Tag color="processing">真实数据请求进行中</Tag>
          {cachedAsOf ? <Tag>缓存截至 {cachedAsOf}</Tag> : <Tag>等待首批数据</Tag>}
        </div>
        <p className="m-0 text-xs text-slate-500">关闭提示不会取消任务；页面会在请求完成后自动更新。请勿重复点击运行按钮。</p>
      </div>
    </Modal>
  )
}

